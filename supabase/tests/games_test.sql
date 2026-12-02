-- Games rules (migration 0014). Runs in a transaction, rolled back.
--   docker exec -i supabase_db_comptabality_test psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q < supabase/tests/games_test.sql

begin;

create or replace function pg_temp.as_user(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), true);
  execute 'set local role authenticated';
end $$;

create or replace function pg_temp.as_admin() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  execute 'reset role';
end $$;

create or replace function pg_temp.check_eq(label text, got anyelement, want anyelement) returns void language plpgsql as $$
begin
  if got is distinct from want then
    raise exception 'FAIL %: got %, want %', label, got, want;
  end if;
  raise notice 'PASS %', label;
end $$;

-- Expects the statement to fail with a message containing expect. A statement that succeeds is a FAIL.
-- The error is captured in a variable first, so the FAIL message itself can never match.
create or replace function pg_temp.check_error(label text, stmt text, expect text) returns void language plpgsql as $$
declare
  v_msg text;
begin
  begin
    execute stmt;
  exception when others then
    v_msg := sqlerrm;
  end;
  if v_msg is null then
    raise exception 'FAIL %: expected an error containing [%], but the statement succeeded', label, expect;
  end if;
  if v_msg not like '%' || expect || '%' then
    raise exception 'FAIL %: got error [%], wanted [%]', label, v_msg, expect;
  end if;
  raise notice 'PASS %', label;
end $$;

-- A complete answers object for the given cards, every card set to one value.
create or replace function pg_temp.answers_json(p_cards text[], p_value text) returns jsonb language sql as $$
  select coalesce(jsonb_object_agg(x, p_value), '{}'::jsonb) from unnest(p_cards) x;
$$;

do $t$
declare
  a        uuid := '88888888-8888-8888-8888-888888888888';  -- Maya, host
  b        uuid := '99999999-9999-9999-9999-999999999999';  -- Sam, partner
  c        uuid := 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1';  -- Eve, stranger
  v_res    jsonb;
  v_res2   jsonb;
  v_g      jsonb;
  v_code   text;
  v_conn   uuid;
  v_r1     uuid;
  v_cards1 text[];
  v_cards  text[];
  v_seen   text[];
  v_prev   text[];
  v_r11    uuid;
  v_r11_ids text[];
  v_r12    uuid;
  v_r12_ids text[];
  i        int;
  v_res_s  jsonb;
begin
  -- ---- users and profiles ----
  perform pg_temp.as_admin();
  insert into auth.users (id) values (a), (b), (c) on conflict do nothing;
  insert into public.profiles (user_id, display_name, gender) values
    (a, 'Maya', 'female'), (b, 'Sam', 'male'), (c, 'Eve', 'female')
  on conflict do nothing;

  -- ---- connection: Maya invites, Sam accepts ----
  perform pg_temp.as_user(a);
  v_res  := public.create_connection(null);
  v_conn := (v_res->>'id')::uuid;
  v_code := v_res->>'code';

  perform pg_temp.as_user(b);
  perform public.accept_connection(v_code);

  -- ---- consent is required before a start ----
  perform pg_temp.as_user(a);
  perform pg_temp.check_error('games: start refused before the caller confirms 18+ (adult_not_confirmed)',
    format('select public.start_game_round(%L, %L)', v_conn, 'intimate'), 'adult_not_confirmed');

  perform public.confirm_adult();
  perform pg_temp.check_error('games: start refused while the partner has not confirmed 18+ (partner_not_confirmed)',
    format('select public.start_game_round(%L, %L)', v_conn, 'intimate'), 'partner_not_confirmed');

  perform pg_temp.as_user(b);
  perform public.confirm_adult();

  -- ---- a stranger cannot start, read, submit or end a round ----
  perform pg_temp.as_user(c);
  perform public.confirm_adult();
  perform pg_temp.check_error('games: stranger cannot start a round (not_member)',
    format('select public.start_game_round(%L, %L)', v_conn, 'intimate'), 'not_member');

  -- ---- bad game is refused ----
  perform pg_temp.as_user(a);
  perform pg_temp.check_error('games: unknown game is refused (bad_game)',
    format('select public.start_game_round(%L, %L)', v_conn, 'truth_or_dare'), 'bad_game');

  -- ---- round 1: start, card shape, second start returns the open round ----
  v_res    := public.start_game_round(v_conn, 'intimate');
  v_r1     := (v_res->>'round_id')::uuid;
  v_cards1 := array(select jsonb_array_elements_text(v_res->'card_ids'));

  perform pg_temp.check_eq('games: round 1 is round_no 1', (v_res->>'round_no')::int, 1);
  perform pg_temp.check_eq('games: round 1 has 10 card ids', cardinality(v_cards1), 10);
  perform pg_temp.check_eq('games: round 1 card ids are intimate ids only',
    (select count(*)::int from unnest(v_cards1) x where x ~ '^in-[0-9]{3}$'), 10);
  perform pg_temp.check_eq('games: start returns only round_id, round_no and card_ids (no text)',
    (select count(*)::int from jsonb_object_keys(v_res)), 3);

  v_res2 := public.start_game_round(v_conn, 'intimate');
  perform pg_temp.check_eq('games: second start returns the open round, not a new one',
    v_res2->>'round_id', v_res->>'round_id');

  perform pg_temp.check_eq('games: list_open_rounds shows the open round',
    (select count(*)::int from public.list_open_rounds(v_conn)), 1);

  -- ---- answer rules ----
  perform pg_temp.check_error('games: bad answer value is refused (bad_answer)',
    format('select public.submit_game_answers(%L, %L::jsonb)', v_r1,
      pg_temp.answers_json(v_cards1, 'banana')::text), 'bad_answer');
  perform pg_temp.check_error('games: a round missing a card is refused (missing_card)',
    format('select public.submit_game_answers(%L, %L::jsonb)', v_r1,
      pg_temp.answers_json(v_cards1[1:9], 'yes')::text), 'missing_card');
  perform pg_temp.check_error('games: an answer for a card outside the round is refused (unknown_card)',
    format('select public.submit_game_answers(%L, %L::jsonb)', v_r1,
      (pg_temp.answers_json(v_cards1, 'yes') || '{"in-999": "yes"}'::jsonb)::text), 'unknown_card');

  -- ---- Maya submits; partner answers stay hidden until both submit ----
  v_res_s := public.submit_game_answers(v_r1, pg_temp.answers_json(v_cards1, 'yes'));
  perform pg_temp.check_eq('games: first submit leaves the round open', v_res_s->>'status', 'open');

  perform pg_temp.check_error('games: a second submit by the same person is refused (already_submitted)',
    format('select public.submit_game_answers(%L, %L::jsonb)', v_r1,
      pg_temp.answers_json(v_cards1, 'no')::text), 'already_submitted');

  v_g := public.get_game_round(v_r1);
  perform pg_temp.check_eq('games: Maya sees her own submitted flag', (v_g->'me'->>'submitted')::boolean, true);
  perform pg_temp.check_eq('games: Maya sees her own answers',
    v_g->'me'->'answers'->>v_cards1[1], 'yes');
  perform pg_temp.check_eq('games: partner answers NULL before Sam submits (Maya view)',
    coalesce(v_g->'partner'->'answers', 'null'::jsonb), 'null'::jsonb);
  perform pg_temp.check_eq('games: partner submitted is false before Sam submits (Maya view)',
    (v_g->'partner'->>'submitted')::boolean, false);
  perform pg_temp.check_eq('games: round is open before both submit', v_g->>'status', 'open');

  -- ---- Sam sees that Maya submitted, but not her answers ----
  perform pg_temp.as_user(b);
  v_g := public.get_game_round(v_r1);
  perform pg_temp.check_eq('games: partner submitted is true once Maya submits (Sam view)',
    (v_g->'partner'->>'submitted')::boolean, true);
  perform pg_temp.check_eq('games: partner answers NULL while not revealed (Sam view)',
    coalesce(v_g->'partner'->'answers', 'null'::jsonb), 'null'::jsonb);

  -- ---- Sam submits; the round reveals ----
  v_res_s := public.submit_game_answers(v_r1, pg_temp.answers_json(v_cards1, 'maybe'));
  perform pg_temp.check_eq('games: second submit reveals the round', v_res_s->>'status', 'revealed');

  v_g := public.get_game_round(v_r1);
  perform pg_temp.check_eq('games: Sam sees the revealed status', v_g->>'status', 'revealed');
  perform pg_temp.check_eq('games: Sam sees Maya answers once revealed',
    v_g->'partner'->'answers'->>v_cards1[1], 'yes');

  perform pg_temp.as_user(a);
  v_g := public.get_game_round(v_r1);
  perform pg_temp.check_eq('games: Maya sees Sam answers once revealed',
    v_g->'partner'->'answers'->>v_cards1[1], 'maybe');

  -- ---- a stranger cannot read or submit the round ----
  perform pg_temp.as_user(c);
  perform pg_temp.check_error('games: stranger cannot read a round (not_member)',
    format('select public.get_game_round(%L)', v_r1), 'not_member');
  perform pg_temp.check_error('games: stranger cannot submit to a round (not_member)',
    format('select public.submit_game_answers(%L, %L::jsonb)', v_r1,
      pg_temp.answers_json(v_cards1, 'yes')::text), 'not_member');
  perform pg_temp.check_error('games: stranger cannot end a round (not_member)',
    format('select public.end_game_round(%L)', v_r1), 'not_member');
  perform pg_temp.check_eq('games: stranger list_open_rounds is empty',
    (select count(*)::int from public.list_open_rounds(v_conn)), 0);

  -- ---- direct table access is refused for clients ----
  perform pg_temp.as_user(a);
  perform pg_temp.check_error('games: clients cannot read game_rounds directly (permission denied)',
    'select count(*) from public.game_rounds', 'permission denied');
  perform pg_temp.check_error('games: clients cannot read game_answers directly (permission denied)',
    'select count(*) from public.game_answers', 'permission denied');

  -- ---- Maya ends round 1 (stop control) ----
  perform public.end_game_round(v_r1);
  v_g := public.get_game_round(v_r1);
  perform pg_temp.check_eq('games: end_game_round sets status ended', v_g->>'status', 'ended');
  perform pg_temp.check_error('games: a submit to an ended round is refused (round_ended)',
    format('select public.submit_game_answers(%L, %L::jsonb)', v_r1,
      pg_temp.answers_json(v_cards1, 'yes')::text), 'round_ended');

  -- ---- rounds 2 to 10 use fresh cards; the first cycle covers all 100 intimate cards ----
  v_seen := v_cards1;
  v_prev := v_cards1;
  for i in 2..10 loop
    if i % 2 = 0 then perform pg_temp.as_user(a); else perform pg_temp.as_user(b); end if;

    v_res   := public.start_game_round(v_conn, 'intimate');
    v_cards := array(select jsonb_array_elements_text(v_res->'card_ids'));
    perform pg_temp.check_eq(format('games: round %s is round_no %s', i, i),
      (v_res->>'round_no')::int, i);

    if i = 2 then
      perform pg_temp.check_eq('games: list_open_rounds shows round 2 only',
        (select count(*)::int from public.list_open_rounds(v_conn)), 1);
    end if;

    v_seen := v_seen || v_cards;
    v_prev := v_cards;

    -- Either member may end the round.
    perform public.end_game_round((v_res->>'round_id')::uuid);
  end loop;

  perform pg_temp.check_eq('games: first cycle used 100 distinct cards (no repeats)',
    (select count(distinct x)::int from unnest(v_seen) x), 100);
  perform pg_temp.check_eq('games: first cycle used 100 card slots in total',
    cardinality(v_seen), 100);

  -- ---- pool reset: round 11 starts a new cycle and avoids round 10's cards ----
  perform pg_temp.as_user(a);
  v_res    := public.start_game_round(v_conn, 'intimate');
  v_r11    := (v_res->>'round_id')::uuid;
  v_r11_ids := array(select jsonb_array_elements_text(v_res->'card_ids'));
  perform pg_temp.check_eq('games: pool reset: round 11 is round_no 11', (v_res->>'round_no')::int, 11);
  perform pg_temp.check_eq('games: pool reset: round 11 has 10 card ids', cardinality(v_r11_ids), 10);
  perform pg_temp.check_eq('games: pool reset: round 11 avoids the previous round cards (overlap 0)',
    (select count(*)::int from unnest(v_r11_ids) x where x = any(v_prev)), 0);
  perform pg_temp.check_eq('games: pool reset: round 11 card ids are valid intimate ids',
    (select count(*)::int from unnest(v_r11_ids) x where x ~ '^in-[0-9]{3}$'), 10);

  perform pg_temp.as_user(c);
  perform pg_temp.check_error('games: stranger cannot end round 11 (not_member)',
    format('select public.end_game_round(%L)', v_r11), 'not_member');
  perform pg_temp.as_user(a);
  perform public.end_game_round(v_r11);

  -- ---- round 12 comes from the new cycle and avoids round 11's cards ----
  perform pg_temp.as_user(b);
  v_res    := public.start_game_round(v_conn, 'intimate');
  v_r12    := (v_res->>'round_id')::uuid;
  v_r12_ids := array(select jsonb_array_elements_text(v_res->'card_ids'));
  perform pg_temp.check_eq('games: after reset: round 12 is round_no 12', (v_res->>'round_no')::int, 12);
  perform pg_temp.check_eq('games: after reset: round 12 avoids round 11 cards (overlap 0)',
    (select count(*)::int from unnest(v_r12_ids) x where x = any(v_r11_ids)), 0);

  -- ---- the other game has its own rounds and pool ----
  v_res := public.start_game_round(v_conn, 'never_have_i_ever');
  perform pg_temp.check_eq('games: never_have_i_ever round 1 is round_no 1 (own counter)',
    (v_res->>'round_no')::int, 1);
  perform pg_temp.check_eq('games: never_have_i_ever round 1 has 10 nh ids',
    (select count(*)::int from jsonb_array_elements_text(v_res->'card_ids') x where x ~ '^nh-[0-9]{3}$'), 10);

  -- ---- Sam (either member) ends round 12, and round 12 is no longer open ----
  perform public.end_game_round(v_r12);
  perform pg_temp.check_eq('games: ended round 12 leaves the open list; only the never-have-i-ever round stays open',
    (select count(*)::int from public.list_open_rounds(v_conn)
      where id = v_r12 or game <> 'never_have_i_ever'), 0);

  -- ---- consent rows exist for both partners (checked as the owner) ----
  perform pg_temp.as_admin();
  perform pg_temp.check_eq('games: consent rows exist for both partners',
    (select count(*)::int from public.game_consent where user_id in (a, b)), 2);
end $t$;

rollback;

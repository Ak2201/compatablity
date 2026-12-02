-- Turn-based rounds (migration 0017). Runs in a transaction, rolled back.
--   docker exec -i supabase_db_comptabality_test psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q < supabase/tests/games_turns_test.sql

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

do $t$
declare
  a      uuid := '61616161-6161-6161-6161-616161616161';  -- host
  b      uuid := '62626262-6262-6262-6262-626262626262';  -- partner
  s      uuid := '63636363-6363-6363-6363-636363636363';  -- stranger, confirmed
  v_res  jsonb;
  v_code text;
  v_conn uuid;
  v_rnd  uuid;
  v_cards text[];
  v_g    jsonb;
  v_i    int;
  v_st   text;
begin
  perform pg_temp.as_admin();
  insert into auth.users (id) values (a), (b), (s) on conflict do nothing;
  insert into public.profiles (user_id, display_name, gender) values
    (a, 'Hana', 'female'), (b, 'Jay', 'male'), (s, 'Stan', 'male')
  on conflict do nothing;

  perform pg_temp.as_user(a);
  v_res  := public.create_connection(null);
  v_conn := (v_res->>'id')::uuid;
  v_code := v_res->>'code';
  perform public.confirm_adult();

  perform pg_temp.as_user(b);
  perform public.accept_connection(v_code);
  perform public.confirm_adult();

  perform pg_temp.as_user(a);
  v_g     := public.start_game_round(v_conn, 'intimate');
  v_rnd   := (v_g->>'round_id')::uuid;
  v_cards := array(select jsonb_array_elements_text(v_g->'card_ids'));

  -- ---- order: the partner cannot go first ----
  perform pg_temp.as_user(b);
  perform pg_temp.check_error('turn: partner cannot answer before the host (not_your_turn)',
    format('select public.answer_game_card(%L, %L, %L)', v_rnd, v_cards[1], 'yes'), 'not_your_turn');

  -- ---- only the current card can be answered ----
  perform pg_temp.as_user(a);
  perform pg_temp.check_error('turn: a card that is not current is refused (not_current_card)',
    format('select public.answer_game_card(%L, %L, %L)', v_rnd, v_cards[2], 'yes'), 'not_current_card');
  perform pg_temp.check_error('turn: a bad value is refused (bad_answer)',
    format('select public.answer_game_card(%L, %L, %L)', v_rnd, v_cards[1], 'banana'), 'bad_answer');

  -- ---- privacy: the host's answer is hidden from the partner until the partner answers ----
  perform public.answer_game_card(v_rnd, v_cards[1], 'maybe');
  perform pg_temp.check_error('turn: host cannot answer the same card twice (already_submitted)',
    format('select public.answer_game_card(%L, %L, %L)', v_rnd, v_cards[1], 'yes'), 'already_submitted');

  perform pg_temp.as_user(b);
  v_g := public.get_game_round(v_rnd);
  perform pg_temp.check_eq('turn: partner is told it is their turn after the host answers', (v_g->>'my_turn')::boolean, true);
  perform pg_temp.check_eq('privacy: partner cannot see the host answer before answering',
    v_g->'cards'->0->>'partner', null::text);

  -- ---- partner answers: the card reveals to both and the round moves on ----
  perform public.answer_game_card(v_rnd, v_cards[1], 'no');
  v_g := public.get_game_round(v_rnd);
  perform pg_temp.check_eq('turn: round moves to card 2 after both answered', (v_g->>'current_index')::int, 1);
  perform pg_temp.check_eq('results: card 1 shows the host answer to the partner once both answered',
    v_g->'cards'->0->>'partner', 'maybe');

  -- ---- finish all ten cards: the round reveals ----
  perform pg_temp.as_user(a);
  for v_i in 2..10 loop
    perform public.answer_game_card(v_rnd, v_cards[v_i], 'yes');
    perform pg_temp.as_user(b);
    perform public.answer_game_card(v_rnd, v_cards[v_i], 'no');
    perform pg_temp.as_user(a);
  end loop;

  perform pg_temp.as_admin();
  select status into v_st from public.game_rounds where id = v_rnd;
  perform pg_temp.check_eq('turn: the round is revealed after the 10th card', v_st, 'revealed');

  perform pg_temp.as_user(b);
  v_g := public.get_game_round(v_rnd);
  perform pg_temp.check_eq('results: every card shows both answers at the end',
    (select count(*)::int from jsonb_array_elements(v_g->'cards') c where c->>'partner' is not null), 10);

  -- ---- a stranger cannot answer or read ----
  perform pg_temp.as_user(s);
  perform public.confirm_adult();
  perform pg_temp.check_error('stranger: cannot read a round (not_member)',
    format('select public.get_game_round(%L)', v_rnd), 'not_member');
  perform pg_temp.check_error('stranger: cannot answer (not_member)',
    format('select public.answer_game_card(%L, %L, %L)', v_rnd, v_cards[1], 'yes'), 'not_member');
end
$t$;

rollback;

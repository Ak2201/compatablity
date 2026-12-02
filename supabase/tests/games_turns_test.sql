-- Free-order rounds (migrations 0017 to 0019). Runs in a transaction, rolled back.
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

  -- ---- any order: the partner may answer first ----
  perform pg_temp.as_user(b);
  perform public.answer_game_card(v_rnd, v_cards[1], 'a');
  perform pg_temp.check_eq('order: partner can answer first', 1, 1);

  -- ---- privacy: the host cannot see the partner's answer until the host answers that card ----
  perform pg_temp.as_user(a);
  v_g := public.get_game_round(v_rnd);
  perform pg_temp.check_eq('privacy: host sees no partner answer before answering card 1',
    v_g->'cards'->0->>'partner', null::text);

  -- ---- host answers card 1 out of sequence too (card 5 first) ----
  perform public.answer_game_card(v_rnd, v_cards[1], 'a');
  perform public.answer_game_card(v_rnd, v_cards[5], 'b');
  v_g := public.get_game_round(v_rnd);
  perform pg_temp.check_eq('reveal: card 1 shows the partner answer once the host answers it',
    v_g->'cards'->0->>'partner', 'a');
  perform pg_temp.check_eq('reveal: card 5 is not revealed yet (partner has not answered it)',
    (v_g->'cards'->4->>'revealed')::boolean, false);

  -- ---- only cards in this round, valid values, no double answers ----
  perform pg_temp.check_error('card: a card that is not in the round is refused (not_in_round)',
    format('select public.answer_game_card(%L, %L, %L)', v_rnd, 'in-999', 'a'), 'not_in_round');
  perform pg_temp.check_error('value: an old value is refused (bad_answer)',
    format('select public.answer_game_card(%L, %L, %L)', v_rnd, v_cards[2], 'yes'), 'bad_answer');
  perform pg_temp.check_error('value: a skip is refused for intimate cards (bad_answer)',
    format('select public.answer_game_card(%L, %L, %L)', v_rnd, v_cards[2], 'skip'), 'bad_answer');
  perform pg_temp.check_error('answer: the same card twice is refused (already_submitted)',
    format('select public.answer_game_card(%L, %L, %L)', v_rnd, v_cards[5], 'a'), 'already_submitted');

  -- ---- everyone answers every card, in any order: the round reveals at the end ----
  perform pg_temp.as_user(b);
  for v_i in 2..10 loop
    perform public.answer_game_card(v_rnd, v_cards[v_i], 'b');
  end loop;
  perform pg_temp.as_user(a);
  for v_i in 1..10 loop
    if v_i <> 1 and v_i <> 5 then perform public.answer_game_card(v_rnd, v_cards[v_i], 'a'); end if;
  end loop;
  perform pg_temp.as_admin();
  select status into v_st from public.game_rounds where id = v_rnd;
  perform pg_temp.check_eq('reveal: the round is revealed once every card is answered by both', v_st, 'revealed');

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
    format('select public.answer_game_card(%L, %L, %L)', v_rnd, v_cards[1], 'a'), 'not_member');
end
$t$;

rollback;

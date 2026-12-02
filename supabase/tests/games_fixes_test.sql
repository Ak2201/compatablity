-- Regression tests for the games review fixes (migration 0015). Runs in a transaction, rolled back.
--   docker exec -i supabase_db_comptabality_test psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q < supabase/tests/games_fixes_test.sql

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

create or replace function pg_temp.answers_json(p_cards text[], p_value text) returns jsonb language sql as $$
  select coalesce(jsonb_object_agg(x, p_value), '{}'::jsonb) from unnest(p_cards) x;
$$;

do $t$
declare
  a      uuid := '88888888-8888-8888-8888-888888888888';  -- Maya, host
  b      uuid := '99999999-9999-9999-9999-999999999999';  -- Sam, leaves
  d      uuid := 'd1d1d1d1-d1d1-d1d1-d1d1-d1d1d1d1d1d1';  -- Dev, newcomer, not 18+ confirmed
  e      uuid := 'e1e1e1e1-e1e1-e1e1-e1e1-e1e1e1e1e1e1';  -- Eli, newcomer, confirmed
  v_res  jsonb;
  v_code text;
  v_conn uuid;
  v_r1   uuid;
  v_r1s  text;
  v_cards text[];
  v_r2   uuid;
  v_st   text;
  v_g    jsonb;
begin
  -- ---- users, profiles, connection: Maya invites, Sam accepts, both confirm 18+ ----
  perform pg_temp.as_admin();
  insert into auth.users (id) values (a), (b), (d), (e) on conflict do nothing;
  insert into public.profiles (user_id, display_name, gender) values
    (a, 'Maya', 'female'), (b, 'Sam', 'male'), (d, 'Dev', 'male'), (e, 'Eli', 'female')
  on conflict do nothing;

  perform pg_temp.as_user(a);
  v_res  := public.create_connection(null);
  v_conn := (v_res->>'id')::uuid;
  v_code := v_res->>'code';
  perform public.confirm_adult();

  perform pg_temp.as_user(b);
  perform public.accept_connection(v_code);
  perform public.confirm_adult();

  -- ---- Maya starts an intimate round with Sam; the round is open ----
  perform pg_temp.as_user(a);
  v_g     := public.start_game_round(v_conn, 'intimate');
  v_r1    := (v_g->>'round_id')::uuid;
  v_cards := array(select jsonb_array_elements_text(v_g->'card_ids'));

  -- Maya answers her side (so a stale answer would matter if it were counted).
  perform public.submit_game_answers(v_r1, pg_temp.answers_json(v_cards, 'no'));

  -- ---- finding 1a: Sam leaves. The open round must end, not survive for the next person ----
  perform pg_temp.as_user(b);
  perform public.delete_my_data();

  perform pg_temp.as_admin();
  select status into v_r1s from public.game_rounds where id = v_r1;
  perform pg_temp.check_eq('seat change: open round ends when a member leaves', v_r1s, 'ended');

  -- ---- finding 2: Dev (not 18+ confirmed) takes the empty seat ----
  perform pg_temp.as_user(d);
  perform public.accept_connection(v_code);

  -- Dev is a member but has not confirmed: reads and submits are refused, with no round content.
  perform pg_temp.check_error('consent: unconfirmed member cannot read a round',
    format('select public.get_game_round(%L)', v_r1), 'adult_not_confirmed');
  perform pg_temp.check_error('consent: unconfirmed member cannot submit',
    format('select public.submit_game_answers(%L, %L::jsonb)', v_r1, '{}'), 'adult_not_confirmed');

  v_g := (select jsonb_agg(r) from public.list_open_rounds(v_conn) r);
  perform pg_temp.check_eq('consent: unconfirmed member sees no open rounds', v_g, null::jsonb);

  -- ---- finding 1b: a stale row from Sam cannot reveal a round Dev joins ----
  -- Maya and Dev now start a fresh round with both confirmed. Dev confirms first.
  perform public.confirm_adult();
  perform pg_temp.as_user(a);
  v_g     := public.start_game_round(v_conn, 'intimate');
  v_r2    := (v_g->>'round_id')::uuid;
  v_cards := array(select jsonb_array_elements_text(v_g->'card_ids'));

  perform public.submit_game_answers(v_r2, pg_temp.answers_json(v_cards, 'maybe'));

  perform pg_temp.as_user(d);
  v_g := public.get_game_round(v_r2);
  perform pg_temp.check_eq('reveal: Dev sees no partner answers before Dev submits', v_g->'partner'->>'answers', null::text);
  perform pg_temp.check_eq('reveal: round still open before both current members submit', v_g->>'status', 'open');

  -- Dev submits: both current members (Maya and Dev) have answered, so it reveals.
  perform public.submit_game_answers(v_r2, pg_temp.answers_json(v_cards, 'yes'));
  perform pg_temp.as_admin();
  select status into v_st from public.game_rounds where id = v_r2;
  perform pg_temp.as_user(d);
  perform pg_temp.check_eq('reveal: revealed once both current members answered', v_st, 'revealed');

  -- ---- finding 1c: nothing is written after a reveal ----
  perform pg_temp.check_error('closed: no submit after reveal (round_closed)',
    format('select public.submit_game_answers(%L, %L::jsonb)', v_r2, '{}'), 'round_closed');

  -- ---- a newcomer who was never in the round cannot read its answers ----
  perform pg_temp.as_user(e);
  perform public.confirm_adult();
  perform pg_temp.check_error('stranger: confirmed non-member cannot read a round',
    format('select public.get_game_round(%L)', v_r2), 'not_member');
end
$t$;

rollback;

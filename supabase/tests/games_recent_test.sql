-- Recent rounds and consent status (migration 0016). Runs in a transaction, rolled back.
--   docker exec -i supabase_db_comptabality_test psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q < supabase/tests/games_recent_test.sql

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

do $t$
declare
  a      uuid := '51515151-5151-5151-5151-515151515151';  -- host, confirmed
  b      uuid := '52525252-5252-5252-5252-525252525252';  -- partner, confirmed
  n      uuid := '53535353-5353-5353-5353-535353535353';  -- partner's stranger-to-connection, not confirmed
  s      uuid := '54545454-5454-5454-5454-545454545454';  -- stranger, confirmed
  v_res  jsonb;
  v_code text;
  v_conn uuid;
  v_rnd  uuid;
  v_cnt  int;
begin
  perform pg_temp.as_admin();
  insert into auth.users (id) values (a), (b), (n), (s) on conflict do nothing;
  insert into public.profiles (user_id, display_name, gender) values
    (a, 'Ola', 'female'), (b, 'Ben', 'male'), (n, 'Nia', 'female'), (s, 'Sid', 'male')
  on conflict do nothing;

  perform pg_temp.as_user(a);
  v_res  := public.create_connection(null);
  v_conn := (v_res->>'id')::uuid;
  v_code := v_res->>'code';
  perform public.confirm_adult();
  perform pg_temp.check_eq('consent: host sees own confirmation', public.get_game_consent(), true);

  perform pg_temp.as_user(n);
  perform pg_temp.check_eq('consent: unconfirmed user sees false', public.get_game_consent(), false);

  perform pg_temp.as_user(b);
  perform public.accept_connection(v_code);
  perform public.confirm_adult();

  -- a round exists (started by the host, partner confirmed)
  perform pg_temp.as_user(a);
  v_rnd := (public.start_game_round(v_conn, 'intimate')->>'round_id')::uuid;

  -- confirmed member sees it
  perform pg_temp.as_user(b);
  select count(*) into v_cnt from public.list_recent_rounds(v_conn);
  perform pg_temp.check_eq('recent: confirmed member sees the round', v_cnt, 1);

  -- even after the round ends, it is still listed (so it can be reopened)
  perform public.end_game_round(v_rnd);
  select count(*) into v_cnt from public.list_recent_rounds(v_conn);
  perform pg_temp.check_eq('recent: an ended round is still listed', v_cnt, 1);

  -- a stranger sees nothing
  perform pg_temp.as_user(s);
  select count(*) into v_cnt from public.list_recent_rounds(v_conn);
  perform pg_temp.check_eq('recent: stranger sees no rounds', v_cnt, 0);

  -- an unconfirmed user who is not a member sees nothing either
  perform pg_temp.as_user(n);
  select count(*) into v_cnt from public.list_recent_rounds(v_conn);
  perform pg_temp.check_eq('recent: unconfirmed non-member sees no rounds', v_cnt, 0);
end
$t$;

rollback;

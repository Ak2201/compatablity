-- Recent rounds and consent status for the Play screen. Run after 0015_games_fixes.sql. Idempotent.
--
-- 1. get_game_consent(): true when the caller has confirmed 18+. Lets the app skip the gate after a reload.
-- 2. list_recent_rounds(p_connection): the latest rounds for a connection (open, revealed or ended), so a
--    revealed round can be opened again. Same rules as list_open_rounds: accepted members with 18+
--    confirmation only. Anyone else gets no rows.
-- Nothing here changes stored data.

create or replace function public.get_game_consent()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null
     and exists (select 1 from public.game_consent where user_id = auth.uid());
$$;

create or replace function public.list_recent_rounds(p_connection uuid)
returns setof public.game_rounds
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;

  if not exists (
    select 1 from public.connections c
     where c.id = p_connection
       and c.user_b is not null
       and auth.uid() in (c.user_a, c.user_b)
  ) then
    return;
  end if;

  if not exists (select 1 from public.game_consent where user_id = auth.uid()) then
    return;
  end if;

  return query
    select * from public.game_rounds
     where connection_id = p_connection
     order by created_at desc, round_no desc
     limit 12;
end;
$$;

revoke execute on function public.get_game_consent()         from public, anon;
revoke execute on function public.list_recent_rounds(uuid)   from public, anon;
grant  execute on function public.get_game_consent()         to authenticated;
grant  execute on function public.list_recent_rounds(uuid)   to authenticated;

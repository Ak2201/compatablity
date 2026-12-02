-- Fixes from the games review. Run after 0014_games.sql. Idempotent.
--
-- 1. A round belongs to the two people who started it. When a seat changes (someone leaves, or a new
--    person accepts), any open round on that connection ends, so a newcomer never sees the answers
--    from a round they did not start.
-- 2. Reveal counts only the connection's current members. A stale answer row from someone who has left
--    can no longer trigger a reveal.
-- 3. Submit refuses a round that is not open, so nothing is written after a reveal.
-- 4. get_game_round, submit_game_answers and list_open_rounds check the caller's 18+ confirmation, after
--    the membership check (so strangers still learn nothing about consent).

-- ---------- 1. end open rounds when a seat changes ----------

create or replace function public.end_game_rounds_on_seat_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.user_a is distinct from old.user_a or new.user_b is distinct from old.user_b then
    update public.game_rounds
       set status = 'ended'
     where connection_id = new.id and status = 'open';
  end if;
  return new;
end;
$$;

drop trigger if exists connections_end_games_on_seat_change on public.connections;
create trigger connections_end_games_on_seat_change
  after update of user_a, user_b on public.connections
  for each row execute function public.end_game_rounds_on_seat_change();

-- ---------- 4a. submit: consent, open-only, reveal on current members ----------

create or replace function public.submit_game_answers(p_round uuid, p_answers jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  rd        public.game_rounds%rowtype;
  c         public.connections%rowtype;
  v_allowed text[];
  v_members int;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;

  -- Row lock on the round: two submits at once are serialised, so the reveal check sees both.
  select * into rd from public.game_rounds where id = p_round for update;
  if not found then raise exception 'not_member'; end if;

  select * into c from public.connections where id = rd.connection_id;
  if not found or c.user_b is null
     or (c.user_a <> auth.uid() and c.user_b <> auth.uid()) then
    raise exception 'not_member';
  end if;

  if not exists (select 1 from public.game_consent where user_id = auth.uid()) then
    raise exception 'adult_not_confirmed';
  end if;

  if rd.status = 'ended' then raise exception 'round_ended'; end if;
  if rd.status <> 'open' then raise exception 'round_closed'; end if;

  if exists (select 1 from public.game_answers where round_id = p_round and user_id = auth.uid()) then
    raise exception 'already_submitted';
  end if;

  if p_answers is null or jsonb_typeof(p_answers) <> 'object' or octet_length(p_answers::text) > 4000 then
    raise exception 'bad_answers';
  end if;

  -- Every card id in the round must be answered, and nothing else.
  if exists (select 1 from jsonb_object_keys(p_answers) k where not (k = any(rd.card_ids))) then
    raise exception 'unknown_card';
  end if;
  if exists (select 1 from unnest(rd.card_ids) cid where not (p_answers ? cid)) then
    raise exception 'missing_card';
  end if;

  v_allowed := case rd.game
    when 'intimate' then array['yes', 'maybe', 'no', 'skip']
    else array['have', 'never', 'skip']
  end;
  if exists (
    select 1 from jsonb_each(p_answers) e
     where jsonb_typeof(e.value) <> 'string' or not ((e.value #>> '{}') = any(v_allowed))
  ) then
    raise exception 'bad_answer';
  end if;

  insert into public.game_answers (round_id, user_id, answers)
  values (p_round, auth.uid(), p_answers);

  -- Reveal only when both CURRENT members have answered. Stale rows from people who left do not count.
  select count(*) into v_members
    from public.game_answers a
   where a.round_id = p_round
     and a.user_id in (c.user_a, c.user_b);
  if v_members >= 2 then
    update public.game_rounds set status = 'revealed' where id = p_round and status = 'open';
  end if;

  return jsonb_build_object('status', (select g.status from public.game_rounds g where g.id = p_round));
end;
$$;

-- ---------- 4b. read: consent check after membership ----------

create or replace function public.get_game_round(p_round uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  rd        public.game_rounds%rowtype;
  c         public.connections%rowtype;
  v_partner uuid;
  me_row    public.game_answers%rowtype;
  pt_row    public.game_answers%rowtype;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;

  select * into rd from public.game_rounds where id = p_round;
  if not found then raise exception 'not_member'; end if;

  select * into c from public.connections where id = rd.connection_id;
  if not found or c.user_b is null
     or (c.user_a <> auth.uid() and c.user_b <> auth.uid()) then
    raise exception 'not_member';
  end if;

  if not exists (select 1 from public.game_consent where user_id = auth.uid()) then
    raise exception 'adult_not_confirmed';
  end if;

  v_partner := case when c.user_a = auth.uid() then c.user_b else c.user_a end;

  select * into me_row from public.game_answers where round_id = p_round and user_id = auth.uid();
  select * into pt_row from public.game_answers where round_id = p_round and user_id = v_partner;

  return jsonb_build_object(
    'round_id', rd.id,
    'game', rd.game,
    'round_no', rd.round_no,
    'card_ids', to_jsonb(rd.card_ids),
    'status', rd.status,
    'me', jsonb_build_object(
      'submitted', me_row.round_id is not null,
      'answers', me_row.answers
    ),
    'partner', jsonb_build_object(
      'submitted', pt_row.round_id is not null,
      'answers', case when rd.status = 'revealed' then pt_row.answers else null end
    )
  );
end;
$$;

-- ---------- 4c. open rounds: consent check after membership ----------

create or replace function public.list_open_rounds(p_connection uuid)
returns setof public.game_rounds
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;

  -- Anyone who is not an accepted member gets no rows.
  if not exists (
    select 1 from public.connections c
     where c.id = p_connection
       and c.user_b is not null
       and auth.uid() in (c.user_a, c.user_b)
  ) then
    return;
  end if;

  -- A member who has not confirmed 18+ gets no rows either.
  if not exists (select 1 from public.game_consent where user_id = auth.uid()) then
    return;
  end if;

  return query
    select * from public.game_rounds
     where connection_id = p_connection and status = 'open'
     order by round_no desc;
end;
$$;

-- Grants are unchanged from 0014 (create or replace keeps them). Re-stated for clarity.
revoke execute on function public.submit_game_answers(uuid, jsonb)  from public, anon;
revoke execute on function public.get_game_round(uuid)              from public, anon;
revoke execute on function public.list_open_rounds(uuid)            from public, anon;
grant  execute on function public.submit_game_answers(uuid, jsonb) to authenticated;
grant  execute on function public.get_game_round(uuid)             to authenticated;
grant  execute on function public.list_open_rounds(uuid)           to authenticated;

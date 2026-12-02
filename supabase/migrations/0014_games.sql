-- Games: two connected partners play short question rounds together (intimate and never-have-i-ever).
-- Run after 0013_wellbeing_bank.sql. Idempotent.
--
-- Card text lives only in the client bank (public/js/games/). The server holds card ids and answers only.
-- Clients get no table access at all: every read and write goes through the security definer RPCs below.
-- Partner answers are returned only once a round is revealed (both members have submitted).

-- ---------- tables ----------

-- Adults who have confirmed 18+. Required from both partners before a round can start.
create table if not exists public.game_consent (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  confirmed_at timestamptz not null default now()
);

create table if not exists public.game_rounds (
  id            uuid primary key default gen_random_uuid(),
  connection_id uuid not null references public.connections(id) on delete cascade,
  game          text not null check (game in ('intimate', 'never_have_i_ever')),
  round_no      int not null check (round_no >= 1),
  card_ids      text[] not null check (cardinality(card_ids) between 1 and 10),
  status        text not null default 'open' check (status in ('open', 'revealed', 'ended')),
  created_at    timestamptz not null default now()
);

create index if not exists game_rounds_conn_idx on public.game_rounds (connection_id, game, round_no);
-- At most one open round per connection and game. A second start returns the open round instead.
create unique index if not exists game_rounds_one_open
  on public.game_rounds (connection_id, game) where status = 'open';

create table if not exists public.game_answers (
  round_id     uuid not null references public.game_rounds(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  answers      jsonb not null
               check (jsonb_typeof(answers) = 'object' and octet_length(answers::text) <= 4000),
  submitted_at timestamptz not null default now(),
  primary key (round_id, user_id)
);

-- ---------- row level security ----------
-- Enabled with no policies: anon and authenticated get nothing directly. Only the RPCs (owned by the
-- table owner, security definer) can read or write these rows.

alter table public.game_consent enable row level security;
alter table public.game_rounds  enable row level security;
alter table public.game_answers enable row level security;

-- ---------- grants on tables ----------

revoke all on public.game_consent from anon, authenticated;
revoke all on public.game_rounds  from anon, authenticated;
revoke all on public.game_answers from anon, authenticated;

-- ---------- helper: the card id pool for each game (ids only, never text) ----------

create or replace function public.game_card_ids(p_game text)
returns text[]
language sql
immutable
set search_path = public
as $$
  select case p_game
    when 'intimate' then array(select 'in-' || lpad(n::text, 3, '0') from generate_series(1, 100) n)
    when 'never_have_i_ever' then array(select 'nh-' || lpad(n::text, 3, '0') from generate_series(1, 50) n)
    else '{}'::text[]
  end;
$$;

-- ---------- RPC: confirm you are 18 or over (you, only) ----------

create or replace function public.confirm_adult()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;

  insert into public.game_consent (user_id, confirmed_at)
  values (auth.uid(), now())
  on conflict (user_id) do update set confirmed_at = excluded.confirmed_at;
end;
$$;

-- ---------- RPC: start a round (or return the open one) ----------
-- Pool rule: a game's cards are cycled. A round draws 10 ids not yet used in this connection and game.
-- When fewer than 10 remain, a new cycle starts: the pool is the full set minus the previous round's cards
-- (where that leaves at least 10), otherwise the full set. The current cycle is rebuilt from the stored
-- rounds in round order, applying the same rule, so no extra state is kept.

create or replace function public.start_game_round(p_connection uuid, p_game text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c          public.connections%rowtype;
  v_partner  uuid;
  v_open     public.game_rounds%rowtype;
  v_full     text[];
  v_used     text[] := '{}';
  v_last     text[] := '{}';
  v_pool     text[];
  v_pick     text[];
  v_round_no int;
  v_id       uuid;
  r          record;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if p_game not in ('intimate', 'never_have_i_ever') then raise exception 'bad_game'; end if;

  -- Lock the connection row so two starts at once cannot both open a round.
  select * into c from public.connections where id = p_connection for update;
  if not found or c.user_b is null
     or (c.user_a <> auth.uid() and c.user_b <> auth.uid()) then
    raise exception 'not_member';
  end if;
  v_partner := case when c.user_a = auth.uid() then c.user_b else c.user_a end;

  if not exists (select 1 from public.game_consent where user_id = auth.uid()) then
    raise exception 'adult_not_confirmed';
  end if;
  if not exists (select 1 from public.game_consent where user_id = v_partner) then
    raise exception 'partner_not_confirmed';
  end if;

  -- An open round for this connection and game is resumed, never duplicated.
  select * into v_open from public.game_rounds
   where connection_id = p_connection and game = p_game and status = 'open'
   order by round_no desc limit 1;
  if found then
    return jsonb_build_object('round_id', v_open.id, 'round_no', v_open.round_no,
                              'card_ids', to_jsonb(v_open.card_ids));
  end if;

  -- Rebuild the current cycle from the stored rounds.
  v_full := public.game_card_ids(p_game);
  for r in
    select g.round_no, g.card_ids from public.game_rounds g
     where g.connection_id = p_connection and g.game = p_game
     order by g.round_no
  loop
    if cardinality(array(select unnest(v_full) except select unnest(v_used))) < 10 then
      v_used := '{}';
    end if;
    v_used := v_used || r.card_ids;
    v_last := r.card_ids;
  end loop;

  v_pool := array(select unnest(v_full) except select unnest(v_used));
  if cardinality(v_pool) < 10 then
    v_pool := array(select unnest(v_full) except select unnest(v_last));
    if cardinality(v_pool) < 10 then v_pool := v_full; end if;
  end if;

  select coalesce(array_agg(x), '{}'::text[]) into v_pick
    from (select x from unnest(v_pool) x order by random() limit 10) s;

  select coalesce(max(g.round_no), 0) + 1 into v_round_no
    from public.game_rounds g
   where g.connection_id = p_connection and g.game = p_game;

  insert into public.game_rounds (connection_id, game, round_no, card_ids, status)
  values (p_connection, p_game, v_round_no, v_pick, 'open')
  returning id into v_id;

  return jsonb_build_object('round_id', v_id, 'round_no', v_round_no, 'card_ids', to_jsonb(v_pick));
end;
$$;

-- ---------- RPC: submit your answers for every card in a round ----------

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
  v_count   int;
  v_status  text;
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

  if rd.status = 'ended' then raise exception 'round_ended'; end if;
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

  select count(*) into v_count from public.game_answers where round_id = p_round;
  if v_count >= 2 then
    update public.game_rounds set status = 'revealed' where id = p_round and status = 'open';
  end if;

  select g.status into v_status from public.game_rounds g where g.id = p_round;
  return jsonb_build_object('status', v_status);
end;
$$;

-- ---------- RPC: read a round (card ids, your answers, and the partner's only once revealed) ----------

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

-- ---------- RPC: end a round (either member; the stop or safe-word control) ----------

create or replace function public.end_game_round(p_round uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  rd public.game_rounds%rowtype;
  c  public.connections%rowtype;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;

  select * into rd from public.game_rounds where id = p_round for update;
  if not found then raise exception 'not_member'; end if;

  select * into c from public.connections where id = rd.connection_id;
  if not found or c.user_b is null
     or (c.user_a <> auth.uid() and c.user_b <> auth.uid()) then
    raise exception 'not_member';
  end if;

  update public.game_rounds set status = 'ended' where id = p_round and status <> 'ended';
end;
$$;

-- ---------- RPC: open rounds for a connection (so the UI can resume) ----------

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
     where c.id = p_connection and c.user_b is not null
       and (c.user_a = auth.uid() or c.user_b = auth.uid())
  ) then
    return;
  end if;

  return query
  select r.* from public.game_rounds r
   where r.connection_id = p_connection and r.status = 'open'
   order by r.created_at desc;
end;
$$;

-- ---------- grants on functions ----------

revoke execute on function public.game_card_ids(text)                    from public, anon, authenticated;
revoke execute on function public.confirm_adult()                        from public, anon;
revoke execute on function public.start_game_round(uuid, text)           from public, anon;
revoke execute on function public.submit_game_answers(uuid, jsonb)       from public, anon;
revoke execute on function public.get_game_round(uuid)                   from public, anon;
revoke execute on function public.end_game_round(uuid)                   from public, anon;
revoke execute on function public.list_open_rounds(uuid)                 from public, anon;

grant execute on function public.confirm_adult()                         to authenticated;
grant execute on function public.start_game_round(uuid, text)            to authenticated;
grant execute on function public.submit_game_answers(uuid, jsonb)        to authenticated;
grant execute on function public.get_game_round(uuid)                    to authenticated;
grant execute on function public.end_game_round(uuid)                    to authenticated;
grant execute on function public.list_open_rounds(uuid)                  to authenticated;

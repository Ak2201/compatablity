-- Turn-based rounds. Run after 0016_games_recent.sql. Idempotent.
--
-- A round still has 10 cards, but people answer one card at a time, in order:
--   * the host (user_a) answers the current card first;
--   * then the partner (user_b) answers the same card;
--   * the card is revealed to both only when both have answered; then the round moves to the next card.
-- After the 10th card the round is 'revealed', and both people see the results page.
-- Either member can end the round (end_game_round, unchanged).
--
-- Old rounds (answered in one go under 0014/0015) keep working: get_game_round reads their answers too.
-- Privacy rules are unchanged: members only, 18+ confirmation, and nothing visible to the partner before
-- both have answered that card.

-- ---------- state ----------

alter table public.game_rounds add column if not exists current_index int not null default 0;

create table if not exists public.game_turns (
  round_id    uuid not null references public.game_rounds(id) on delete cascade,
  card_id     text not null,
  user_id     uuid not null references auth.users(id) on delete cascade,
  value       text not null,
  answered_at timestamptz not null default now(),
  primary key (round_id, card_id, user_id)
);

alter table public.game_turns enable row level security;
revoke all on public.game_turns from anon, authenticated;

-- ---------- helper: the caller's and partner's answers to one card, the card the round is on ----------

-- ---------- RPC: answer the current card ----------

create or replace function public.answer_game_card(p_round uuid, p_card text, p_value text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  rd        public.game_rounds%rowtype;
  c         public.connections%rowtype;
  v_allowed text[];
  v_current text;
  v_host_ok boolean;
  v_both    int;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;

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

  v_current := rd.card_ids[rd.current_index + 1];
  if p_card is distinct from v_current then raise exception 'not_current_card'; end if;

  v_allowed := case rd.game
    when 'intimate' then array['yes', 'maybe', 'no', 'skip']
    else array['have', 'never', 'skip']
  end;
  if p_value is null or not (p_value = any(v_allowed)) then raise exception 'bad_answer'; end if;

  if exists (select 1 from public.game_turns
              where round_id = p_round and card_id = p_card and user_id = auth.uid()) then
    raise exception 'already_submitted';
  end if;

  -- The partner answers only after the host has answered this card.
  if auth.uid() = c.user_b then
    select exists (select 1 from public.game_turns
                    where round_id = p_round and card_id = p_card and user_id = c.user_a)
      into v_host_ok;
    if not v_host_ok then raise exception 'not_your_turn'; end if;
  end if;

  insert into public.game_turns (round_id, card_id, user_id, value)
  values (p_round, p_card, auth.uid(), p_value);

  select count(*) into v_both
    from public.game_turns
   where round_id = p_round and card_id = p_card and user_id in (c.user_a, c.user_b);

  if v_both >= 2 then
    update public.game_rounds
       set current_index = current_index + 1
     where id = p_round;
    if rd.current_index + 1 >= array_length(rd.card_ids, 1) then
      update public.game_rounds set status = 'revealed' where id = p_round;
    end if;
  end if;

  return (select jsonb_build_object('status', g.status, 'current_index', g.current_index)
            from public.game_rounds g where g.id = p_round);
end;
$$;

-- ---------- RPC: read a round (cards so far, your turn, and the partner's answer only once both answered) ----------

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
  v_is_host boolean;
  v_cards   jsonb;
  v_me_done int;
  v_pt_done int;
  v_host_answered boolean;
  v_me_answered   boolean;
  v_cur     text;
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

  v_is_host := c.user_a = auth.uid();
  v_partner := case when v_is_host then c.user_b else c.user_a end;

  -- Legacy answer bags (rounds answered in one go before 0017).
  select * into me_row from public.game_answers where round_id = p_round and user_id = auth.uid();
  select * into pt_row from public.game_answers where round_id = p_round and user_id = v_partner;

  -- One entry per card. Partner's answer is returned only when both of us have answered that card.
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', cid,
           'mine', coalesce(mt.value, me_row.answers ->> cid),
           'partner', case when coalesce(mt.value, me_row.answers ->> cid) is not null
                             then coalesce(pt.value, pt_row.answers ->> cid) else null end,
           'revealed', coalesce(mt.value, me_row.answers ->> cid) is not null
                       and coalesce(pt.value, pt_row.answers ->> cid) is not null
         ) order by idx), '[]'::jsonb)
    into v_cards
    from unnest(rd.card_ids) with ordinality as x(cid, idx)
    left join public.game_turns mt on mt.round_id = p_round and mt.card_id = x.cid and mt.user_id = auth.uid()
    left join public.game_turns pt on pt.round_id = p_round and pt.card_id = x.cid and pt.user_id = v_partner;

  v_cur := rd.card_ids[rd.current_index + 1];
  select exists (select 1 from public.game_turns
                  where round_id = p_round and card_id = v_cur and user_id = auth.uid()) into v_me_answered;
  select exists (select 1 from public.game_turns
                  where round_id = p_round and card_id = v_cur and user_id = c.user_a) into v_host_answered;

  select count(*) into v_me_done
    from public.game_turns where round_id = p_round and user_id = auth.uid();
  select count(*) into v_pt_done
    from public.game_turns where round_id = p_round and user_id = v_partner;

  return jsonb_build_object(
    'round_id', rd.id,
    'game', rd.game,
    'round_no', rd.round_no,
    'card_ids', to_jsonb(rd.card_ids),
    'status', rd.status,
    'current_index', rd.current_index,
    'cards', v_cards,
    -- It is my turn when the round is open, I have not answered this card, and (I am the host or the host has answered).
    'my_turn', rd.status = 'open' and not v_me_answered and (v_is_host or v_host_answered),
    'me', jsonb_build_object(
      'submitted', me_row.round_id is not null or v_me_done >= array_length(rd.card_ids, 1),
      'answers', me_row.answers
    ),
    'partner', jsonb_build_object(
      'submitted', pt_row.round_id is not null or v_pt_done >= array_length(rd.card_ids, 1),
      'answers', case when rd.status = 'revealed' then pt_row.answers else null end
    )
  );
end;
$$;

-- ---------- grants ----------

revoke execute on function public.answer_game_card(uuid, text, text) from public, anon;
revoke execute on function public.get_game_round(uuid)               from public, anon;
grant  execute on function public.answer_game_card(uuid, text, text) to authenticated;
grant  execute on function public.get_game_round(uuid)               to authenticated;

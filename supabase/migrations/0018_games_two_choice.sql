-- Intimate cards are two-choice now (no skip). Run after 0017_games_turns.sql. Idempotent.
--
-- Intimate answers are 'a' (the first option on the card) or 'b' (the second). Yes/maybe/no/skip are no longer
-- valid for the intimate game. Never Have I Ever is unchanged. Only answer_game_card's allowed-value line changes.
-- Rounds answered before this change keep their stored values.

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
    when 'intimate' then array['a', 'b']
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

revoke execute on function public.answer_game_card(uuid, text, text) from public, anon;
grant  execute on function public.answer_game_card(uuid, text, text) to authenticated;

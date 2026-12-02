-- Both partners can answer any card, in any order. Run after 0018_games_two_choice.sql. Idempotent.
--
-- * No turn order: the host and the partner each answer whichever cards they like.
-- * A card is revealed to both only after BOTH people have answered it. Before that, a person sees only their own answer.
-- * The round is 'revealed' once all of its cards are answered by both people.
-- * Either member can still end the round (end_game_round, unchanged).
-- Old rounds keep working: get_game_round still reads answers stored by 0014 and 0015.

-- ---------- RPC: answer any card in the round ----------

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
  v_done    int;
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

  if not (p_card = any(rd.card_ids)) then raise exception 'not_in_round'; end if;

  v_allowed := case rd.game
    when 'intimate' then array['a', 'b']
    else array['have', 'never', 'skip']
  end;
  if p_value is null or not (p_value = any(v_allowed)) then raise exception 'bad_answer'; end if;

  if exists (select 1 from public.game_turns
              where round_id = p_round and card_id = p_card and user_id = auth.uid()) then
    raise exception 'already_submitted';
  end if;

  insert into public.game_turns (round_id, card_id, user_id, value)
  values (p_round, p_card, auth.uid(), p_value);

  -- Cards that both current members have answered.
  select count(*) into v_done
    from (
      select card_id
        from public.game_turns
       where round_id = p_round and user_id in (c.user_a, c.user_b)
       group by card_id
      having count(distinct user_id) = 2
    ) both_answered;

  if v_done >= array_length(rd.card_ids, 1) then
    update public.game_rounds set status = 'revealed' where id = p_round and status = 'open';
  end if;

  return (select jsonb_build_object('status', g.status, 'answered_by_both', v_done)
            from public.game_rounds g where g.id = p_round);
end;
$$;

-- ---------- RPC: read a round ----------
-- Each card shows my answer, and the partner's answer only once both of us have answered that card.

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
  v_revealed int;
  v_total   int;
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
  v_total   := array_length(rd.card_ids, 1);

  -- Legacy answer bags (rounds answered in one go, before 0017).
  select * into me_row from public.game_answers where round_id = p_round and user_id = auth.uid();
  select * into pt_row from public.game_answers where round_id = p_round and user_id = v_partner;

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

  select count(*) into v_me_done
    from public.game_turns where round_id = p_round and user_id = auth.uid();
  select count(*) into v_pt_done
    from public.game_turns where round_id = p_round and user_id = v_partner;
  select count(*) into v_revealed
    from jsonb_array_elements(v_cards) e where (e->>'revealed')::boolean;

  return jsonb_build_object(
    'round_id', rd.id,
    'game', rd.game,
    'round_no', rd.round_no,
    'card_ids', to_jsonb(rd.card_ids),
    'status', rd.status,
    'current_index', v_revealed,
    'cards', v_cards,
    -- My turn means: the round is open and I still have a card to answer.
    'my_turn', rd.status = 'open' and (me_row.round_id is null) and v_me_done < v_total,
    'me', jsonb_build_object(
      'submitted', me_row.round_id is not null or v_me_done >= v_total,
      'answers', me_row.answers
    ),
    'partner', jsonb_build_object(
      'submitted', pt_row.round_id is not null or v_pt_done >= v_total,
      'answers', case when rd.status = 'revealed' then pt_row.answers else null end
    )
  );
end;
$$;

revoke execute on function public.answer_game_card(uuid, text, text) from public, anon;
revoke execute on function public.get_game_round(uuid)               from public, anon;
grant  execute on function public.answer_game_card(uuid, text, text) to authenticated;
grant  execute on function public.get_game_round(uuid)               to authenticated;

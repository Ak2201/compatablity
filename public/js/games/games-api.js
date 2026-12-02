// Calls to the game database functions (RPCs), plus the realtime ping that tells the partner to refetch.
// Only ids and the 'changed' signal travel over realtime. Answers and card text never do.
// Same error style as session.js: every call throws the Supabase error when there is one.
import { supabase } from '../supabase.js';

// Adults-only confirmation for the signed-in person. Idempotent.
export async function confirmAdult() {
  const { error } = await supabase.rpc('confirm_adult');
  if (error) throw error;
}

// Opens a round, or returns the round already open for this connection and game.
// Returns { round_id, round_no, card_ids }.
export async function startGameRound(connectionId, game) {
  const { data, error } = await supabase.rpc('start_game_round', { p_connection: connectionId, p_game: game });
  if (error) throw error;
  return data;
}

// answers maps every card id in the round to a value from the game's values list.
// Returns { status }.
// Answers the current card. The server checks whose turn it is and that the card is current.
export async function answerGameCard(roundId, cardId, value) {
  const { data, error } = await supabase.rpc('answer_game_card', { p_round: roundId, p_card: cardId, p_value: value });
  if (error) throw error;
  return data;
}

export async function submitGameAnswers(roundId, answers) {
  const { data, error } = await supabase.rpc('submit_game_answers', { p_round: roundId, p_answers: answers });
  if (error) throw error;
  return data;
}

// Returns { round_id, game, round_no, card_ids, status, me: {submitted, answers}, partner: {submitted, answers} }.
// partner.answers is null until the round is revealed.
export async function getGameRound(roundId) {
  const { data, error } = await supabase.rpc('get_game_round', { p_round: roundId });
  if (error) throw error;
  return data;
}

// Stops the round for both people (the safe-word control).
export async function endGameRound(roundId) {
  const { error } = await supabase.rpc('end_game_round', { p_round: roundId });
  if (error) throw error;
}

// Open rounds in this connection, so the screen can resume. Rows carry id, game, round_no, status, card_ids.
export async function listOpenRounds(connectionId) {
  const { data, error } = await supabase.rpc('list_open_rounds', { p_connection: connectionId });
  if (error) throw error;
  return data || [];
}

// The latest rounds for a connection (open, revealed or ended), newest first.
export async function listRecentRounds(connectionId) {
  const { data, error } = await supabase.rpc('list_recent_rounds', { p_connection: connectionId });
  if (error) throw error;
  return data || [];
}

// True when the signed-in person has already confirmed 18+ (survives a reload).
export async function getGameConsent() {
  const { data, error } = await supabase.rpc('get_game_consent');
  if (error) throw error;
  return data === true;
}

/* ---------- realtime: one active game channel at a time ---------- */
let active = null;   // { connectionId, channel }

// Listens on game:<connectionId> for 'changed'. onChanged(roundId) runs when the partner acted.
// Calling it again replaces the previous channel.
export function watchGame(connectionId, onChanged) {
  unwatchGame();
  let joined = false;
  const channel = supabase
    .channel(`game:${connectionId}`, { config: { broadcast: { self: false } } })
    .on('broadcast', { event: 'changed' }, ({ payload }) => onChanged?.(payload?.round_id ?? null))
    .subscribe((status) => {
      // After a dropped connection the channel rejoins; a 'changed' message may have been missed, so refetch.
      if (status !== 'SUBSCRIBED') return;
      if (joined) onChanged?.(null);
      joined = true;
    });
  active = { connectionId: String(connectionId), channel };
}

export function unwatchGame() {
  if (!active) return;
  try { supabase.removeChannel(active.channel); } catch { /* channel already gone */ }
  active = null;
}

// Tells the partner to refetch. Sends only the round id.
export async function announceChanged(roundId) {
  if (!active) return;
  try {
    await active.channel.send({ type: 'broadcast', event: 'changed', payload: { round_id: roundId } });
  } catch (err) {
    console.error(err);   // the partner still sees the change on their next refresh
  }
}

/* ---------- invites: a partner hears about a new round, wherever they are in the app ---------- */
// One channel per accepted connection, named invite:<connectionId>. The starter sends 'invite' with
// { round_id, game, from } (no answers). Each person's app listens on every accepted connection.
const inviteChannels = new Map();   // connection id -> channel

// Keeps one listener per accepted connection and removes the rest. onInvite(payload, connectionId) runs
// when a partner starts a round.
export function syncInvites(connections, onInvite) {
  const wanted = new Set(connections.map((c) => String(c.id)));
  for (const [id, ch] of inviteChannels) {
    if (!wanted.has(id)) {
      try { supabase.removeChannel(ch); } catch { /* already gone */ }
      inviteChannels.delete(id);
    }
  }
  for (const c of connections) {
    const id = String(c.id);
    if (inviteChannels.has(id)) continue;
    const channel = supabase
      .channel(`invite:${id}`, { config: { broadcast: { self: false } } })
      .on('broadcast', { event: 'invite' }, ({ payload }) => onInvite?.(payload || {}, id))
      .subscribe();
    inviteChannels.set(id, channel);
  }
}

// Tells the partner that a round has started. Sends only the round id, the game and the starter's first name.
export async function sendInvite(connectionId, payload) {
  const channel = inviteChannels.get(String(connectionId));
  if (!channel) return;
  try {
    await channel.send({ type: 'broadcast', event: 'invite', payload });
  } catch (err) {
    console.error(err);   // the partner still sees the round in their Play list
  }
}

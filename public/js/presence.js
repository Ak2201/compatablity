// Online status between two people, using Supabase Realtime presence. No database table is involved.
// One channel per accepted connection. A person is online when the other person's key is on that channel.
//
// Privacy: only a timestamp is tracked, never a name or answer. Turning sharing off stops this device
// announcing itself (the other person then sees you offline), but you still see theirs.
// Channel names come from the connection code, so they are only as private as that code.
import { supabase } from './supabase.js';

const channels = new Map();   // connection id -> channel
const online = new Map();     // connection id -> boolean
let share = true;

// Keeps one channel per connection in `connections` (accepted ones only), removes the rest.
// onChange(id, isOnline) fires when a partner's status changes.
export function syncPresence(uid, connections, onChange, { shareMe = true } = {}) {
  share = shareMe !== false;
  const wanted = new Set(connections.map((c) => String(c.id)));
  for (const [id, ch] of channels) {
    if (!wanted.has(id)) {
      supabase.removeChannel(ch);
      channels.delete(id);
      online.delete(id);
    }
  }
  for (const c of connections) {
    const id = String(c.id);
    if (channels.has(id)) continue;
    const ch = supabase.channel(`presence:conn:${c.code || id}`, { config: { presence: { key: uid } } });
    const refresh = () => {
      const state = ch.presenceState();
      const now = Object.keys(state).some((k) => k !== uid);
      const was = online.get(id) === true;
      online.set(id, now);
      if (was !== now) onChange?.(id, now);
    };
    ch.on('presence', { event: 'sync' }, refresh)
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED' && share) await ch.track({ at: Date.now() });
      });
    channels.set(id, ch);
  }
}

// Announces or hides this device on every open channel.
export async function setSharePresence(on) {
  share = !!on;
  for (const ch of channels.values()) {
    if (share) await ch.track({ at: Date.now() });
    else await ch.untrack();
  }
}

export const isOnline = (id) => online.get(String(id)) === true;

export function stopPresence() {
  for (const ch of channels.values()) supabase.removeChannel(ch);
  channels.clear();
  online.clear();
}

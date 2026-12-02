// Game registry and the pure card picker for the couples Play tab.
// No network, no storage. The server picks the real rounds; pickRound mirrors its rules so they can be tested.
import { INTIMATE_CARDS } from './cards-intimate.js';
import { NHIE_CARDS } from './cards-nhie.js';

export const GAMES = {
  intimate: {
    title: 'Intimate',
    kind: 'adults',
    cards: INTIMATE_CARDS,
    // Each card has two choices, stored as 'a' (options[0]) or 'b' (options[1]). No skip.
    values: ['a', 'b'],
    labels: { a: 'Option A', b: 'Option B' },
  },
  never_have_i_ever: {
    title: 'Never have I ever',
    kind: 'party',
    cards: NHIE_CARDS,
    values: ['have', 'never', 'skip'],
    labels: { have: 'I have', never: 'I never', skip: 'Skip' },
  },
};

const shuffle = (list, rng) => {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

// Returns n distinct card ids from cardIds.
// - Ids in usedIds are skipped while enough fresh ids remain.
// - When fewer than n fresh ids remain, the leftovers come first, then the pool resets: the rest are drawn
//   from the full pool, leaving out the most recent round (the last n entries of usedIds, oldest first)
//   where possible.
// - When n is more than the whole pool, every card id is returned once, in random order.
// Pure: the only randomness comes from rng (defaults to Math.random).
export function pickRound(cardIds, usedIds = [], n = 10, rng = Math.random) {
  const pool = [...new Set(cardIds)];
  if (n <= 0 || pool.length === 0) return [];
  if (n >= pool.length) return shuffle(pool, rng);

  const used = new Set(usedIds);
  const fresh = shuffle(pool.filter((id) => !used.has(id)), rng);
  if (fresh.length >= n) return fresh.slice(0, n);

  const picked = fresh;
  const taken = new Set(picked);
  const lastRound = new Set(usedIds.slice(-n));
  const reset = shuffle(pool.filter((id) => !taken.has(id) && !lastRound.has(id)), rng);
  const rest = shuffle(pool.filter((id) => !taken.has(id) && lastRound.has(id)), rng);
  return [...picked, ...reset, ...rest].slice(0, n);
}

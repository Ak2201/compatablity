import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// Same loader as the other dev tests: public/ files load as ES modules for the test run only.
register('data:text/javascript,' + encodeURIComponent(`
export async function load(url, context, next) {
  if (url.includes('/public/js/') && url.endsWith('.js')) {
    const r = await next(url, { ...context, format: 'module' });
    return { ...r, format: 'module' };
  }
  return next(url, context);
}`));

const { pickRound, GAMES } = await import('../public/js/games/games.js');

// Seeded generator so every run draws the same cards.
function rngFrom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ids = (n, prefix = 'c') => Array.from({ length: n }, (_, i) => `${prefix}-${String(i + 1).padStart(3, '0')}`);

test('returns 10 distinct ids drawn from the pool', () => {
  const pool = ids(100);
  const out = pickRound(pool, [], 10, rngFrom(1));
  assert.equal(out.length, 10);
  assert.equal(new Set(out).size, 10);
  for (const id of out) assert.ok(pool.includes(id), `${id} is not in the pool`);
});

test('never returns used ids while enough remain', () => {
  const pool = ids(100);
  const used = pool.slice(0, 60);              // 40 fresh remain, more than 10
  for (let seed = 1; seed <= 50; seed += 1) {
    const out = pickRound(pool, used, 10, rngFrom(seed));
    assert.equal(out.length, 10);
    for (const id of out) assert.ok(!used.includes(id), `seed ${seed} returned used id ${id}`);
  }
});

test('exactly 10 fresh ids remaining: all of them are used, none are reused', () => {
  const pool = ids(30);
  const used = pool.slice(0, 20);
  const out = pickRound(pool, used, 10, rngFrom(7));
  assert.deepEqual([...out].sort(), [...pool.slice(20)].sort());
});

test('resets when fewer than 10 remain: leftovers come first, the rest come from the pool', () => {
  const pool = ids(20);
  const used = pool.slice(0, 15);              // 5 fresh left (ids 16 to 20)
  const out = pickRound(pool, used, 10, rngFrom(3));
  assert.equal(out.length, 10);
  assert.equal(new Set(out).size, 10);
  for (const id of pool.slice(15)) assert.ok(out.includes(id), `fresh leftover ${id} must be included`);
});

test('reset leaves out the previous round where possible', () => {
  const pool = ids(20);
  // usedIds oldest first: the last 10 entries are the previous round (ids 6 to 15).
  const used = pool.slice(0, 15);
  const previous = new Set(used.slice(-10));
  // Fresh: ids 16 to 20 (5). Outside the previous round and not fresh: ids 1 to 5 (5). Those make up the reset.
  const out = pickRound(pool, used, 10, rngFrom(11));
  assert.deepEqual([...out].sort(), [...pool.slice(15), ...pool.slice(0, 5)].sort());
  for (const id of out) assert.ok(!previous.has(id), `${id} is from the previous round`);
});

test('reset still returns 10 distinct ids when the previous round covers the rest of the pool', () => {
  const pool = ids(12);
  const used = pool.slice(0, 11);              // 1 fresh; previous round can only be partly avoided
  const out = pickRound(pool, used, 10, rngFrom(5));
  assert.equal(out.length, 10);
  assert.equal(new Set(out).size, 10);
  assert.ok(out.includes(pool[11]), 'the fresh id comes first');
});

test('returns all cards, once each, when n exceeds the pool', () => {
  const pool = ids(4);
  const out = pickRound(pool, [], 10, rngFrom(9));
  assert.deepEqual([...out].sort(), [...pool].sort());
  assert.equal(new Set(out).size, out.length);
});

test('returns all when n exceeds the pool even if everything is used', () => {
  const pool = ids(4);
  const out = pickRound(pool, pool, 10, rngFrom(9));
  assert.deepEqual([...out].sort(), [...pool].sort());
});

test('empty pool or n of zero returns an empty list', () => {
  assert.deepEqual(pickRound([], [], 10, rngFrom(1)), []);
  assert.deepEqual(pickRound(ids(20), [], 0, rngFrom(1)), []);
});

test('is pure: same seed gives the same result and inputs are not changed', () => {
  const pool = ids(50);
  const used = pool.slice(0, 45);
  const usedCopy = [...used];
  const poolCopy = [...pool];
  const a = pickRound(pool, used, 10, rngFrom(42));
  const b = pickRound(pool, used, 10, rngFrom(42));
  assert.deepEqual(a, b);
  assert.deepEqual(used, usedCopy);
  assert.deepEqual(pool, poolCopy);
});

test('default n is 10', () => {
  assert.equal(pickRound(ids(100), [], undefined, rngFrom(2)).length, 10);
});

test('game registry: every value has a label and each bank has unique ids', () => {
  for (const [key, game] of Object.entries(GAMES)) {
    for (const v of game.values) assert.ok(game.labels[v], `${key} needs a label for ${v}`);
    const cardIds = game.cards.map((c) => c.id);
    assert.equal(new Set(cardIds).size, cardIds.length, `${key} card ids must be unique`);
  }
  assert.deepEqual(GAMES.intimate.values, ['yes', 'maybe', 'no', 'skip']);
  assert.deepEqual(GAMES.never_have_i_ever.values, ['have', 'never', 'skip']);
});

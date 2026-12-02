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

const { INTIMATE_CARDS } = await import('../public/js/games/cards-intimate.js');

test('intimate bank has exactly 100 cards', () => {
  assert.equal(INTIMATE_CARDS.length, 100);
});

test('intimate card ids are unique and run in-001 to in-100 in order', () => {
  const ids = INTIMATE_CARDS.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length, 'ids must be unique');
  const expected = Array.from({ length: 100 }, (_, i) => `in-${String(i + 1).padStart(3, '0')}`);
  assert.deepEqual(ids, expected);
});

test('every intimate card has non-empty text', () => {
  for (const card of INTIMATE_CARDS) {
    assert.equal(typeof card.text, 'string', `${card.id} text must be a string`);
    assert.ok(card.text.trim().length > 0, `${card.id} text must not be empty`);
  }
});

test('every intimate card is marked adultsOnly', () => {
  for (const card of INTIMATE_CARDS) {
    assert.equal(card.adultsOnly, true, `${card.id} must have adultsOnly: true`);
  }
});

test('every intimate card is a short question under 20 words', () => {
  for (const card of INTIMATE_CARDS) {
    const words = card.text.trim().split(/\s+/).length;
    assert.ok(words < 20, `${card.id} has ${words} words`);
    assert.ok(card.text.trim().endsWith('?'), `${card.id} should be a question`);
  }
});

test('every intimate card has exactly two distinct, non-empty options', () => {
  for (const card of INTIMATE_CARDS) {
    assert.ok(Array.isArray(card.options), `${card.id} must have options`);
    assert.equal(card.options.length, 2, `${card.id} must have exactly two options`);
    assert.ok(card.options.every((o) => typeof o === 'string' && o.trim().length > 0), `${card.id} options must be non-empty`);
    assert.notEqual(card.options[0], card.options[1], `${card.id} options must differ`);
  }
});

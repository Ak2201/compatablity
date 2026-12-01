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

const { computeReport } = await import('../public/js/psychology.js');
const { QUESTIONS, DIMENSIONS, validateQuestions } = await import('../public/js/questions.js');
const { FRIEND_QUESTIONS } = await import('../public/js/friend-questions.js');
const { INTIMATE_QUESTIONS, INTIMATE_DIMENSIONS, INTIMATE_RESPONSE } = await import('../public/js/intimate-questions.js');

const INTIMATE_IDS = new Set(INTIMATE_QUESTIONS.map((q) => q.id));
const RESPONSE_VALUES = INTIMATE_RESPONSE.map((o) => o.value);

// Answers for a couple, with one entry per item.
function pair(mineFn, theirsFn = mineFn) {
  const mine = {};
  const theirs = {};
  for (const q of QUESTIONS) {
    const a = mineFn(q);
    const b = theirsFn(q);
    if (a !== undefined) mine[q.id] = a;
    if (b !== undefined) theirs[q.id] = b;
  }
  return { mine, theirs };
}

// Looks up one item's status in the report.
function statusOf(report, id) {
  for (const area of report.areas) {
    const item = area.items.find((i) => i.id === id);
    if (item) return item.status;
  }
  return undefined;
}

test('the bank is valid and only in the couple questions', () => {
  assert.ok(validateQuestions(QUESTIONS) > 0);
  assert.ok(INTIMATE_QUESTIONS.length >= 50, 'the intimate section is substantial');
  for (const q of INTIMATE_QUESTIONS) {
    assert.ok(q.id.startsWith('in.'), `id prefix: ${q.id}`);
    assert.ok(DIMENSIONS[q.dimension], `dimension exists: ${q.id}`);
    assert.equal(DIMENSIONS[q.dimension].rule, 'intimate', `rule: ${q.id}`);
    if (q.type === 'choice') {
      assert.ok(q.options.some((o) => o.value === 'skip'), `prefer-not-to-say option: ${q.id}`);
    }
  }
  for (const q of FRIEND_QUESTIONS) {
    assert.ok(!INTIMATE_IDS.has(q.id), 'friendship bank has no intimate items');
  }
  for (const key of Object.keys(INTIMATE_DIMENSIONS)) {
    assert.ok(DIMENSIONS[key], `intimate dimension is registered: ${key}`);
  }
});

test('the response scale keeps the same values the scoring reads', () => {
  assert.deepEqual(
    RESPONSE_VALUES.slice().sort(),
    ['like', 'limit', 'love', 'maybe', 'no', 'skip'],
  );
});

test('intimate answers do not change the overall couple score', () => {
  const base = pair(() => undefined);
  const withLove = pair((q) => (INTIMATE_IDS.has(q.id) ? 'love' : undefined));
  const withNo = pair((q) => (INTIMATE_IDS.has(q.id) ? 'no' : undefined));
  const a = computeReport(base.mine, base.theirs).overall?.score ?? null;
  const b = computeReport(withLove.mine, withLove.theirs).overall?.score ?? null;
  const c = computeReport(withNo.mine, withNo.theirs).overall?.score ?? null;
  assert.equal(a, b);
  assert.equal(a, c);
});

test('each response pair maps to the right status', () => {
  const id = 'in.touch.kiss_long';
  const cases = [
    ['love', 'love', 'shared'],
    ['like', 'love', 'shared'],
    ['maybe', 'like', 'explore'],
    ['maybe', 'maybe', 'explore'],
    ['no', 'love', 'talk'],
    ['no', 'maybe', 'talk'],
    ['no', 'no', 'avoid'],
    ['limit', 'love', 'limit'],
    ['love', 'limit', 'limit'],
    ['limit', 'limit', 'avoid'],
  ];
  for (const [mineValue, theirsValue, expected] of cases) {
    const { mine, theirs } = pair(
      (q) => (q.id === id ? mineValue : undefined),
      (q) => (q.id === id ? theirsValue : undefined),
    );
    const report = computeReport(mine, theirs);
    assert.equal(statusOf(report, id), expected, `${mineValue} vs ${theirsValue}`);
  }
});

test('prefer not to say is never scored and never shown', () => {
  const id = 'in.oral.deep';
  const { mine, theirs } = pair(
    (q) => (q.id === id ? 'skip' : undefined),
    (q) => (q.id === id ? 'love' : undefined),
  );
  const report = computeReport(mine, theirs);
  assert.equal(statusOf(report, id), undefined);
});

test('a hard limit on one side raises a caution flag on the reveal', () => {
  const id = 'in.kink.ties';
  const { mine, theirs } = pair(
    (q) => (q.id === id ? 'limit' : undefined),
    (q) => (q.id === id ? 'like' : undefined),
  );
  const report = computeReport(mine, theirs);
  const area = report.areas.find((a) => a.dimension === 'in_kink');
  assert.ok(area.flags.some((f) => f.level === 'caution' && /hard limit/i.test(f.text)));
});

test('categorical preferences show a difference as exploring, not as a fault', () => {
  const id = 'in.desire.spontaneous';
  const { mine, theirs } = pair(
    (q) => (q.id === id ? 'spontaneous' : undefined),
    (q) => (q.id === id ? 'planned' : undefined),
  );
  assert.equal(statusOf(computeReport(mine, theirs), id), 'explore');
});

test('random answers never throw', () => {
  let seed = 7;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  for (let round = 0; round < 25; round += 1) {
    const { mine, theirs } = pair((q) => {
      if (q.type === 'text') return 'an answer';
      if (q.type === 'likert' || q.type === 'scale') return 1 + Math.floor(rand() * 5);
      if (q.type === 'dealbreaker') return rand() < 0.5 ? 'yes' : 'no';
      const opts = q.options || [];
      return opts[Math.floor(rand() * opts.length)].value;
    });
    const report = computeReport(mine, theirs);
    assert.ok(report.areas.length > 0);
    assert.ok(report.areas.every((a) => Array.isArray(a.items)));
  }
});

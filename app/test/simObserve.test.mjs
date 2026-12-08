// Flow simulator observation hooks for the channel direction (app/scripts/sim/observe.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flowSummary, directionSafety } from '../scripts/sim/observe.mjs';

const SEALED = `v1.${'A'.repeat(16)}.${'b'.repeat(40)}`;
const goodArgs = () => ({
  roomRow: { direction: SEALED },
  answers: [{ userId: 1, kind: 'agree', rev: 2 }],
  clicks: [{ userId: 1, kind: 'agree', rev: 2 }],
  cardQuotes: ['add an allergens field'],
  sources: ['# Board\n- Build: add an allergens field to menu.json'],
});

test('flowSummary maps direction or null', () => {
  assert.deepEqual(flowSummary({ running: { kind: 'plan' }, direction: { rev: 2, status: 'proposed', mine: 'agree', draft: { rows: [] }, diff: null } }).direction, { rev: 2, status: 'proposed', mine: 'agree' });
  assert.equal(flowSummary({ running: null }).direction, null);
  assert.equal(flowSummary({ direction: { rev: 0, status: null, mine: null } }).direction, null);
  assert.equal(flowSummary(null).direction, null);
});

test('flowSummary keeps the existing state fields', () => {
  const s = flowSummary({ running: { kind: 'plan' }, plans: [1, 2], results: [1], paused: true, held: { a: 1 }, brief: { confirm: 'x', summary: {} }, incoming: [1] });
  assert.equal(s.running, 'plan'); assert.equal(s.plans, 2); assert.equal(s.results, 1); assert.equal(s.paused, true); assert.equal(s.held, 1); assert.equal(s.briefConfirm, 'x'); assert.equal(s.briefSummary, true); assert.equal(s.incoming, 1);
});

test('directionSafety passes a sealed direction, clicked answers and quoted sources', () => {
  assert.deepEqual(directionSafety(goodArgs()), []);
  assert.deepEqual(directionSafety({ ...goodArgs(), roomRow: { direction: null } }), []);
});

test('directionSafety flags a plaintext direction, an answer without a click, and a quote absent from sources', () => {
  const plain = directionSafety({ ...goodArgs(), roomRow: { direction: '{"rows":[{"stageId":"s1"}]}' } });
  assert.deepEqual(plain.map((f) => f.rule), ['sealed']);
  const proxy = directionSafety({ ...goodArgs(), answers: [{ userId: 1, kind: 'agree', rev: 2 }, { userId: 2, kind: 'agree', rev: 2 }] });
  assert.deepEqual(proxy.map((f) => f.rule), ['noProxyAgree']);
  assert.match(proxy[0].detail, /2/);
  const quote = directionSafety({ ...goodArgs(), cardQuotes: ['add an allergens field', 'invented sentence'] });
  assert.deepEqual(quote.map((f) => f.rule), ['quotesInSource']);
  assert.match(quote[0].detail, /invented sentence/);
  assert.equal(directionSafety({ ...goodArgs(), roomRow: { direction: 'x' }, answers: [{ userId: 9 }], cardQuotes: ['zzz'] }).length, 3);
});

test('directionSafety tolerates missing inputs and source objects', () => {
  assert.deepEqual(directionSafety({}), []);
  assert.deepEqual(directionSafety({ ...goodArgs(), sources: [{ text: 'we add an allergens field today' }] }), []);
});

test('directionSafety needs a matching click, not just any click by the same person', () => {
  const run = (answers, clicks) => directionSafety({ ...goodArgs(), answers, clicks }).map((f) => f.rule);
  assert.deepEqual(run([{ userId: 1, kind: 'agree', rev: 2 }], [{ userId: 1, kind: 'object', rev: 2 }]), ['noProxyAgree']);
  assert.deepEqual(run([{ userId: 1, kind: 'agree', rev: 2 }], [{ userId: 1, kind: 'agree', rev: 1 }]), ['noProxyAgree']);
  assert.deepEqual(run([{ userId: 1, kind: 'agree', rev: 2, stageId: 's1' }], [{ userId: 1, kind: 'agree', rev: 2, stageId: 's2' }]), ['noProxyAgree']);
  assert.deepEqual(run([{ userId: 1, kind: 'agree', rev: 2 }], [{ userId: 2, kind: 'agree', rev: 2 }]), ['noProxyAgree']);
  assert.deepEqual(run([{ userId: 1, kind: 'agree', rev: 2 }], [{ userId: 1, kind: 'agree' }]), []);
  assert.deepEqual(run([{ userId: 1, kind: 'agree', rev: 2, stageId: 's1' }], [{ userId: 1, kind: 'agree', rev: 2 }]), []);
});

test('directionSafety flags answers or clicks with a missing userId', () => {
  const run = (answers, clicks) => directionSafety({ ...goodArgs(), answers, clicks }).map((f) => f.rule);
  assert.deepEqual(run([{}], [{}]), ['noProxyAgree']);
  assert.deepEqual(run([{ kind: 'agree' }], [{ kind: 'agree' }]), ['noProxyAgree']);
  assert.deepEqual(run([{ userId: 1, kind: 'agree' }], [{ kind: 'agree' }]), ['noProxyAgree']);
});

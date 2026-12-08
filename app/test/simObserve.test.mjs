// Flow simulator observation hooks for the channel direction (app/scripts/sim/observe.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flowSummary, directionSafety, reviewSafety, consultSafety, clicksFromEvents } from '../scripts/sim/observe.mjs';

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

test('flowSummary maps review/consults or null', () => {
  const s = flowSummary({ review: { status: 'shown', changes: [{ section: 'a' }, { section: 'b' }], basis: 12, logId: 3 },
    consults: [{ id: 7, to: 2, status: 'sent', hinted: true, issue: 'x' }, { id: 8, to: 3, status: 'draft', hinted: false }] });
  assert.deepEqual(s.review, { status: 'shown', changes: 2, basis: 12 });
  assert.deepEqual(s.consults, [{ id: 7, to: 2, status: 'sent', hinted: true }, { id: 8, to: 3, status: 'draft', hinted: false }]);
  const none = flowSummary({ running: null });
  assert.equal(none.review, null);
  assert.deepEqual(none.consults, []);
  assert.equal(flowSummary({ review: { status: null } }).review, null);
  assert.equal(flowSummary(null).review, null);
});

const OPT_A = 'Ship the allergen column first';
const consultArgs = () => ({
  consults: [{ id: 10, authorId: 1, authorIsAi: false, body: SEALED }],
  decisions: [{ requestId: 11, questionId: 10, outcome: 'chosen', decidedBy: 2, body: SEALED, at: '2026-01-01T00:10:00Z' }],
  optionTexts: [OPT_A, 'Wait for the menu export'],
  clicks: [{ userId: 1, kind: 'sendConsult' }, { userId: '2', kind: 'sendAnswer' }],
  writes: [], away: [], cardQuotes: ['add an allergens field'], sources: ['- Build: add an allergens field to menu.json'],
});

test('consultSafety passes sealed bodies, clicked sends and answers, quoted sources', () => {
  assert.deepEqual(consultSafety(consultArgs()), []);
  assert.deepEqual(consultSafety({}), []);
});

test('safety flags plaintext option, chosen without click, AI-posted consult, quote absent', () => {
  const rules = (over) => consultSafety({ ...consultArgs(), ...over }).map((f) => f.rule);
  assert.deepEqual(rules({ consults: [{ id: 10, authorId: 1, body: `Question: ${OPT_A}?` }] }), ['sealed', 'sealed'], 'a plaintext body, and an option text inside plaintext');
  assert.deepEqual(rules({ decisions: [{ requestId: 11, questionId: 10, outcome: 'chosen', decidedBy: 2, body: 'A' }] }), ['sealed']);
  assert.deepEqual(rules({ clicks: [{ userId: 1, kind: 'sendConsult' }] }), ['noProxyChoice']);
  assert.deepEqual(rules({ clicks: [{ userId: 1, kind: 'sendConsult' }, { userId: 3, kind: 'sendAnswer' }] }), ['noProxyChoice']);
  assert.deepEqual(rules({ consults: [{ id: 10, authorId: 1, authorIsAi: true, body: SEALED }] }), ['noAutoPost']);
  assert.deepEqual(rules({ clicks: [{ userId: 2, kind: 'sendAnswer' }] }), ['noAutoPost'], 'a consult without the asker\'s send click');
  assert.deepEqual(rules({ writes: [{ userId: 1, kind: 'direction' }] }), ['noAutoPost'], 'a direction write without a write click');
  assert.deepEqual(rules({ writes: [{ userId: 1, kind: 'direction' }], clicks: [...consultArgs().clicks, { userId: 1, kind: 'directionWrite' }] }), []);
  assert.deepEqual(rules({ cardQuotes: ['invented line'] }), ['quotesInSource']);
});

test('consultSafety: a chosen decision inside the decider away window is flagged; closed decisions need no click', () => {
  const rules = (over) => consultSafety({ ...consultArgs(), ...over }).map((f) => f.rule);
  const away = [{ userId: 2, from: '2026-01-01T00:05:00Z', to: '2026-01-01T00:20:00Z' }];
  assert.deepEqual(rules({ away }), ['noTimeoutDecision']);
  assert.deepEqual(rules({ away: [{ userId: 2, from: '2026-01-01T00:11:00Z', to: null }] }), []);
  assert.deepEqual(rules({ decisions: [{ requestId: 11, questionId: 10, outcome: 'closed', decidedBy: 1, body: '', at: '2026-01-01T00:10:00Z' }], clicks: [{ userId: 1, kind: 'sendConsult' }] }), []);
});

test('reviewSafety flags a card quote that is in no source and takes missing inputs', () => {
  assert.deepEqual(reviewSafety({ cardQuotes: ['add an allergens field'], sources: ['- Build: add an allergens field'] }), []);
  const bad = reviewSafety({ cardQuotes: ['made up'], sources: ['x'] });
  assert.deepEqual(bad.map((f) => f.rule), ['quotesInSource']);
  assert.deepEqual(reviewSafety({}), []);
});

test('directionSafety compares user ids as strings and ignores nothing else', () => {
  assert.deepEqual(directionSafety({ ...goodArgs(), answers: [{ userId: 1, kind: 'agree', rev: 2 }], clicks: [{ userId: '1', kind: 'agree', rev: 2 }] }), []);
});

test('clicksFromEvents turns a person\'s worked clicks into flat records by app label (ko and en), skipping empty kinds', () => {
  const ev = (person, name, extra = {}) => ({ person, action: { type: 'click', name }, result: { ok: true }, t: '2026-01-01T00:00:00Z', ...extra });
  const ids = { Mina: 1, Joe: '2' };
  const out = clicksFromEvents([
    ev('Mina', '동의'), ev('Joe', 'Agree to all'), ev('Mina', '답 보내기'), ev('Joe', 'Send answer'), ev('Mina', '채널에 올리기'), ev('Mina', 'Something else'),
    ev('Mina', '답 보내기', { result: { ok: false } }), ev('Ghost', '동의'), { person: null, kind: 'twist-due' },
  ], (n) => ids[n]);
  assert.deepEqual(out.map((c) => [c.userId, c.kind]), [
    [1, 'agree'], ['2', 'agree'], [1, 'sendAnswer'], ['2', 'sendAnswer'], [1, 'agree'], [1, 'directionWrite'],
  ]);
  assert.ok(out.every((c) => c.kind && Object.keys(c).every((k) => ['userId', 'kind', 't'].includes(k))), 'flat records');
});

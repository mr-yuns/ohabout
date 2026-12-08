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
// Author 1 drafted consult (local id 'L1', server question 10), clicked the card's send, and decider 2 answered by clicking send answer.
const consultArgs = () => ({
  consults: [{ id: 10, authorId: 1, authorIsAi: false, body: SEALED, meta: '{"needsDecision":true,"consult":{"v":1,"n":2}}', createdAt: '2026-01-01T00:01:00Z' }],
  decisions: [{ requestId: 11, questionId: 10, outcome: 'chosen', decidedBy: 2, body: SEALED, at: '2026-01-01T00:10:00Z' }],
  requests: [{ id: 11, body: SEALED, meta: '{"questionId":10,"consult":true}' }],
  snapshots: [{ body: SEALED }],
  optionTexts: [OPT_A, 'Wait for the menu export', 'Yes'],
  clicks: [{ userId: 1, kind: 'sendConsult', t: '2026-01-01T00:01:02Z', card: 'consultCard' }, { userId: '2', kind: 'sendAnswer', t: '2026-01-01T00:10:00Z' }],
  states: [
    { userId: 1, t: '2026-01-01T00:00:30Z', consults: [{ id: 'L1', status: 'draft', messageId: null }] },
    { userId: 1, t: '2026-01-01T00:01:03Z', consults: [{ id: 'L1', status: 'sent', messageId: 10 }] },
  ],
  direction: null, away: [], cardQuotes: ['add an allergens field'], sources: ['- Build: add an allergens field to menu.json'],
});

test('consultSafety passes sealed bodies, a click paired to each consult, clicked answers and quoted sources', () => {
  assert.deepEqual(consultSafety(consultArgs()), []);
  assert.deepEqual(consultSafety({}), []);
});

test('safety flags plaintext option, chosen without click, AI-posted consult, quote absent', () => {
  const rules = (over) => consultSafety({ ...consultArgs(), ...over }).map((f) => f.rule);
  assert.deepEqual(rules({ consults: [{ ...consultArgs().consults[0], body: `Question: ${OPT_A}?` }] }), ['sealed', 'sealed']);
  assert.deepEqual(rules({ decisions: [{ requestId: 11, questionId: 10, outcome: 'chosen', decidedBy: 2, body: 'A' }] }), ['sealed']);
  assert.deepEqual(rules({ clicks: consultArgs().clicks.filter((c) => c.kind !== 'sendAnswer') }), ['noProxyChoice']);
  assert.deepEqual(rules({ consults: [{ ...consultArgs().consults[0], authorIsAi: true }] }), ['noAutoPost']);
  assert.deepEqual(rules({ cardQuotes: ['invented line'] }), ['quotesInSource']);
});

test('C1: each consult needs its own click inside the consult card, just before it first shows as sent, after a draft state', () => {
  const rules = (over) => consultSafety({ ...consultArgs(), ...over }).map((f) => f.rule);
  const click = consultArgs().clicks[0];
  assert.deepEqual(rules({ clicks: [{ ...click, card: null }, consultArgs().clicks[1]] }), ['noAutoPost'], 'a composer send click does not count');
  assert.deepEqual(rules({ clicks: [{ ...click, t: '2026-01-01T00:00:10Z' }, consultArgs().clicks[1]] }), ['noAutoPost'], 'a click before the previous state line');
  assert.deepEqual(rules({ clicks: [{ ...click, t: '2026-01-01T00:05:00Z' }, consultArgs().clicks[1]] }), ['noAutoPost'], 'a click after it already showed as sent');
  assert.deepEqual(rules({ states: [consultArgs().states[1]] }), ['noAutoPost'], 'never seen as a draft');
  assert.deepEqual(rules({ states: [consultArgs().states[0]] }), ['noAutoPost'], 'never seen as sent');
  assert.deepEqual(rules({ clicks: [{ ...click, t: '2026-01-01T00:20:00Z' }, consultArgs().clicks[1]] }), ['noAutoPost'], 'far from the message time');
  // One click pays for one consult.
  const two = { consults: [...consultArgs().consults, { ...consultArgs().consults[0], id: 12, createdAt: '2026-01-01T00:01:01Z' }],
    states: [...consultArgs().states, { userId: 1, t: '2026-01-01T00:00:40Z', consults: [{ id: 'L1', status: 'draft' }, { id: 'L2', status: 'draft' }] }, { userId: 1, t: '2026-01-01T00:01:04Z', consults: [{ id: 'L1', status: 'sent', messageId: 10 }, { id: 'L2', status: 'sent', messageId: 12 }] }] };
  const f = consultSafety({ ...consultArgs(), ...two }).filter((x) => x.rule === 'noAutoPost');
  assert.equal(f.length, 1);
  assert.match(f[0].detail, /12/, 'the finding names the unpaired consult');
});

test('I1: a re-ask is paired with its own reask click in the reask area, with no draft needed', () => {
  const base = consultArgs();
  const args = { ...base,
    clicks: [{ userId: 1, kind: 'reaskConsult', t: '2026-01-01T00:01:02Z', card: 'consultReask' }, base.clicks[1]],
    states: [{ userId: 1, t: '2026-01-01T00:00:30Z', consults: [{ id: 'L0', status: 'sent', messageId: 9 }] }, { userId: 1, t: '2026-01-01T00:01:03Z', consults: [{ id: 'L2', status: 'sent', messageId: 10, reaskedFrom: 'L0' }] }] };
  assert.deepEqual(consultSafety(args), []);
  assert.deepEqual(consultSafety({ ...args, clicks: [{ ...args.clicks[0], card: 'consultCard' }, base.clicks[1]] }).map((f) => f.rule), ['noAutoPost']);
});

test('N1: a state row taken right after the click that still shows the draft does not hide the click', () => {
  const base = consultArgs();
  const states = [base.states[0], { userId: 1, t: '2026-01-01T00:01:02.4Z', consults: [{ id: 'L1', status: 'draft', messageId: null }] }, base.states[1]];
  assert.deepEqual(consultSafety({ ...base, states }), []);
  // The click must still be after the first draft row and inside the card.
  assert.deepEqual(consultSafety({ ...base, states, clicks: [{ ...base.clicks[0], t: '2026-01-01T00:00:10Z' }, base.clicks[1]] }).map((f) => f.rule), ['noAutoPost']);
});

// The server keeps only the latest direction author (rooms.direction_by/direction_at), so revisions are matched to write clicks across all
// people by count and order: each click is used once, so a per-author proxy write is only caught for the latest revision.
test('N2: direction revisions need one write click each, from anyone; the latest writer must be a clicker near the stored time', () => {
  const rules = (direction, clicks) => consultSafety({ ...consultArgs(), direction, clicks: [...consultArgs().clicks, ...clicks] }).map((f) => f.rule);
  const w = (userId, t) => ({ userId, kind: 'directionWrite', t });
  const at = '2026-01-01T00:03:00Z';
  assert.deepEqual(rules({ rev: 2, by: 2, at }, [w(1, '2026-01-01T00:02:00Z'), w(2, '2026-01-01T00:03:01Z')]), [], 'two people wrote consecutive revisions');
  assert.deepEqual(rules({ rev: 2, by: 2, at }, [w(1, '2026-01-01T00:03:00Z')]), ['noAutoPost', 'noAutoPost'], 'one click for two revisions, and the stored writer never clicked');
  assert.deepEqual(rules({ rev: 3, by: 1, at }, [w(1, '2026-01-01T00:01:00Z'), w(2, '2026-01-01T00:02:00Z')]), ['noAutoPost', 'noAutoPost'].slice(0, 2), 'one revision has no click anywhere');
  assert.deepEqual(rules({ rev: 1, by: 2, at }, [w(1, '2026-01-01T00:03:00Z')]), ['noAutoPost'], 'the stored writer did not click');
  assert.deepEqual(rules({ rev: 1, by: 1, at }, [w(1, '2026-01-01T00:03:20Z')]), [], 'click written a little after the server time');
  assert.deepEqual(rules({ rev: 1, by: 1, at }, [w(1, '2026-01-01T00:20:00Z')]), ['noAutoPost'], 'a click far from the stored time');
});

test('I4: option text of any length (4+ chars) is looked for in every body, request, snapshot and meta the server keeps', () => {
  const base = consultArgs();
  const rules = (over) => consultSafety({ ...base, ...over }).map((f) => f.rule);
  assert.deepEqual(rules({ optionTexts: ['환불 진행'], requests: [{ id: 11, body: SEALED, meta: '{"note":"환불 진행"}' }] }), ['sealed']);
  assert.deepEqual(rules({ optionTexts: ['환불 진행'], requests: [{ id: 11, body: '환불 진행해요', meta: '{}' }] }).sort(), ['sealed', 'sealed']);
  assert.deepEqual(rules({ optionTexts: ['환불 진행'], snapshots: [{ body: '환불 진행' }] }).sort(), ['sealed', 'sealed']);
  assert.deepEqual(rules({ optionTexts: ['환불 진행'], consults: [{ ...base.consults[0], meta: '{"x":"환불 진행"}' }] }), ['sealed']);
  assert.deepEqual(rules({ optionTexts: ['ab', 'Yes'] }), [], 'under 4 characters is not searched');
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
    ev('Mina', '보내기', { card: 'consultCard' }), ev('Mina', '보내기'), ev('Mina', '보내기', { card: 'consultReask' }),
    ev('Mina', '다른 사람에게 다시 묻기', { card: 'consultReask' }), ev('Mina', 'Ask someone else', { card: 'consultCard' }),
    ev('Mina', '봇이 다시 정리하기'),
  ], (n) => ids[n]);
  assert.deepEqual(out.map((c) => [c.userId, c.kind]), [
    [1, 'agree'], ['2', 'agree'], [1, 'sendAnswer'], ['2', 'sendAnswer'], [1, 'agree'], [1, 'directionWrite'], [1, 'sendConsult'], [1, 'reaskConsult'],
  ]);
  assert.ok(out.every((c) => c.kind && Object.keys(c).every((k) => ['userId', 'kind', 't', 'card'].includes(k))), 'flat records');
});

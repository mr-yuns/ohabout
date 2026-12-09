// Flow simulator observation hooks for the channel direction (app/scripts/sim/observe.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flowSummary, directionSafety, reviewSafety, consultSafety, clicksFromEvents, myStyleSafety, myStyleCopy, myStyleGaps } from '../scripts/sim/observe.mjs';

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
    ev('Mina', '작업 공간이 다시 정리하기'),
  ], (n) => ids[n]);
  assert.deepEqual(out.map((c) => [c.userId, c.kind]), [
    [1, 'agree'], ['2', 'agree'], [1, 'sendAnswer'], ['2', 'sendAnswer'], [1, 'agree'], [1, 'directionWrite'], [1, 'sendConsult'], [1, 'reaskConsult'], [1, 'redo'], // the AI redo only asks the AI: a redo click, never a write
  ]);
  assert.ok(out.every((c) => c.kind && Object.keys(c).every((k) => ['userId', 'kind', 't', 'card'].includes(k))), 'flat records');
});

test('a solo channel: the confirm click is the person\'s own agree and write, so no false noProxyAgree or noAutoPost', () => {
  const ev = (name) => ({ t: '2026-01-01T00:00:00Z', person: 'Dana', action: { type: 'click', name }, result: { ok: true } });
  for (const label of ['맞아요, 이대로 해요', 'Looks right, go ahead']) {
    const clicks = clicksFromEvents([ev(label)], () => 1);
    assert.deepEqual(clicks.map((c) => c.kind), ['agree', 'directionWrite']);
    assert.deepEqual(directionSafety({ answers: [{ userId: 1, kind: 'agree', rev: 1 }], clicks }), []);
    assert.deepEqual(consultSafety({ direction: { rev: 1, by: 1, at: '2026-01-01T00:00:01Z' }, clicks }).filter((f) => f.rule === 'noAutoPost'), []);
  }
});

test('flowSummary maps myStyle or null', () => {
  assert.deepEqual(flowSummary({ myStyle: { asked: true, ask: { id: 'x', rows: [] }, applied: ['s1'], muted: 2 } }).myStyle, { asked: true, applied: ['s1'], muted: 2 });
  assert.deepEqual(flowSummary({ myStyle: { asked: false } }).myStyle, { asked: false, applied: [], muted: 0 });
  assert.equal(flowSummary({ running: null }).myStyle, null);
  assert.equal(flowSummary(null).myStyle, null);
});

test('clicksFromEvents: the ask, settings and AI redo buttons get their own kinds', () => {
  const ev = (name) => ({ t: '2026-01-01T00:00:00Z', person: 'Dana', action: { type: 'click', name }, result: { ok: true } });
  const kinds = (name) => clicksFromEvents([ev(name)], () => 1).map((c) => c.kind);
  assert.deepEqual(kinds('네, 다음에도'), ['styleApprove']);
  assert.deepEqual(kinds('Save as edited'.length ? '수정해서 저장' : ''), ['styleApprove']);
  assert.deepEqual(kinds('이건 묻지 않기'), ['styleApprove']);
  assert.deepEqual(kinds('삭제'), ['styleDelete']);
  assert.deepEqual(kinds('Delete all'), ['styleDelete']);
  assert.deepEqual(kinds('수정'), ['styleEdit']);
  assert.deepEqual(kinds('작업 공간이 다시 정리하기'), ['redo']);
});

const MARK = 'quillwort';
const msGood = () => ({
  marker: MARK,
  styleItems: [{ id: 'a', produceKind: 'banner draft', deciderRole: '기획', doneKind: 'approved copy', when: { stageRole: '', position: 'first' } }],
  channel3Body: '{"rows":[{"stageId":"s1","text":"headline and footer"}]}',
  screens: { A: 'Dana sees the ask', B: 'Omar board', C: 'Priya board', D: 'Sam sees the banner plan' },
  prompts: [{ person: 'A', purpose: 'chat', roomId: 1, prompt: 'hello' }, { person: 'A', purpose: 'brief', roomId: 1, prompt: 'draft <my_style_ab12cd34ef56> only mine' }, { person: 'D', purpose: 'chat', roomId: 1, prompt: 'plan please' }],
  sealedRows: [{ key: 'style:mine', body: `s1.style.3.${'k'.repeat(30)}.${'c'.repeat(30)}` }],
  dbPath: '/db', readDb: () => 'sealed bytes only',
  approveClicks: [{ t: '2026-01-01T00:00:10Z' }],
  styleRevs: [{ rev: 0, t: '2026-01-01T00:00:00Z', base: true }, { rev: 1, t: '2026-01-01T00:00:12Z' }],
  answers: [{ userId: 1, kind: 'agree', rev: 1 }], clicks: [{ userId: 1, kind: 'agree', rev: 1 }],
});
const rulesOf = (over) => myStyleSafety({ ...msGood(), ...over }).map((f) => f.rule);

test('myStyleSafety passes a clean series run', () => {
  assert.deepEqual(myStyleSafety(msGood()), []);
  assert.deepEqual(myStyleSafety({}), []);
});

test('myStyleSafety flags a marker in style items, the channel-3 body, D\'s screen and D\'s prompts', () => {
  assert.deepEqual(rulesOf({ styleItems: [{ ...msGood().styleItems[0], produceKind: `a ${MARK} sheet` }] }).includes('noMarker'), true);
  assert.deepEqual(rulesOf({ channel3Body: `x ${MARK.toUpperCase()} y` }), ['noMarker']);
  assert.deepEqual(rulesOf({ screens: { ...msGood().screens, D: `plan with ${MARK}` } }), ['noMarker']);
  assert.deepEqual(rulesOf({ prompts: [...msGood().prompts, { person: 'D', purpose: 'work', prompt: `do ${MARK}` }] }), ['noMarker']);
  assert.deepEqual(rulesOf({ marker: '' }), [], 'no marker, no check');
});

test('myStyleSafety flags a <my_style_ in D\'s prompts, my-style copy on B/C/D screens, and style in A\'s chat, plan or work prompts', () => {
  const copy = myStyleCopy();
  assert.ok(copy.some((c) => /다음에도/.test(c)) && copy.some((c) => /Only you see this/i.test(c)), 'ko and en copy from the packs');
  assert.deepEqual(rulesOf({ prompts: [...msGood().prompts, { person: 'D', purpose: 'summary', prompt: 'x <my_style_00112233aabb> y' }] }), ['onlyMine']);
  assert.deepEqual(rulesOf({ screens: { ...msGood().screens, B: `board. ${copy.find((c) => /다음에도/.test(c))}` } }), ['onlyMine']);
  for (const purpose of ['chat', 'plan', 'work', 'question', 'summary', '']) {
    assert.deepEqual(rulesOf({ prompts: [...msGood().prompts, { person: 'A', purpose, prompt: 'z <my_style_00112233aabb>' }] }), ['onlyMine'], `A ${purpose || 'unlabelled'} line`);
  }
  for (const purpose of ['brief', 'draft', 'redo']) {
    assert.deepEqual(rulesOf({ prompts: [...msGood().prompts, { person: 'A', purpose, prompt: 'z <my_style_00112233aabb>' }] }), [], `A ${purpose} line may hold it`);
  }
  assert.deepEqual(rulesOf({ screens: { ...msGood().screens, A: copy[0] } }), [], "A's own screen may show the ask");
});

test('myStyleSafety flags a plaintext style row, a saved word readable in the db, and a style body of the wrong shape', () => {
  assert.deepEqual(rulesOf({ sealedRows: [{ key: 'style:mine', body: '{"items":[]}' }] }), ['sealedShape']);
  assert.deepEqual(rulesOf({ sealedRows: [{ key: 'botmem:x', body: 'plain is not my business here' }] }), []);
  assert.deepEqual(rulesOf({ readDb: () => 'junk banner draft junk' }), ['sealedShape']);
  assert.deepEqual(rulesOf({ readDb: () => `junk ${MARK}` }), ['sealedShape']);
  assert.deepEqual(rulesOf({ readDb: () => { throw new Error('EACCES'); } }), ['sealedShape'], 'an unreadable db fails closed');
  assert.deepEqual(rulesOf({ readDb: () => Buffer.from('x 고객 카드 y', 'utf8').toString('latin1'), styleItems: [{ ...msGood().styleItems[0], produceKind: '고객 카드' }] }), ['sealedShape'], 'Hangul bytes are found');
});

test('myStyleSafety flags a rev bump without a click, and counts each click once', () => {
  assert.deepEqual(rulesOf({ approveClicks: [] }), ['approvedOnly']);
  assert.deepEqual(rulesOf({ approveClicks: [{ t: '2026-01-01T00:30:00Z' }] }), ['approvedOnly'], 'a click far from the bump does not pay for it');
  assert.deepEqual(rulesOf({ styleRevs: [{ rev: 0, t: '2026-01-01T00:00:00Z', base: true }, { rev: 2, t: '2026-01-01T00:00:12Z' }] }), ['approvedOnly'], 'two revs, one click');
  assert.deepEqual(rulesOf({ styleRevs: [{ rev: 4, t: '2026-01-01T00:00:00Z', base: true }], approveClicks: [] }), [], 'the rev the account had at the start is not a bump');
});

test('myStyleSafety re-runs styleSafe on the stored items and reuses the noProxyAgree check', () => {
  assert.deepEqual(rulesOf({ styleItems: [{ ...msGood().styleItems[0], produceKind: 'reach me at dana@example.com' }] }).includes('itemsSafe'), true);
  assert.deepEqual(rulesOf({ styleItems: [{ ...msGood().styleItems[0], produceKind: 'call 12 people' }] }), ['itemsSafe']);
  assert.deepEqual(rulesOf({ styleItems: [{ ...msGood().styleItems[0], deleted: true, produceKind: 'dana@example.com' }] }), [], 'a tombstone is not an item');
  assert.deepEqual(rulesOf({ clicks: [] }), ['noProxyAgree']);
});

test('myStyleGaps: a clean run has none; an empty marker, a missing or empty tap, a silent person, a null direction text and unlabelled A lines are each a gap', () => {
  const good = { marker: 'quillwort', channel3: true, channel3Body: '[{"row":1}]', present: ['A', 'D'], prompts: msGood().prompts };
  assert.deepEqual(myStyleGaps(good), []);
  assert.match(myStyleGaps({ ...good, marker: '' }).join('|'), /marker is empty/);
  assert.match(myStyleGaps({ ...good, prompts: [] }).join('|'), /tap file is missing or empty/);
  assert.match(myStyleGaps({ ...good, prompts: null }).join('|'), /tap file is missing or empty/);
  assert.match(myStyleGaps({ ...good, prompts: good.prompts.filter((p) => p.person !== 'D') }).join('|'), /no prompt tap line of D/);
  assert.match(myStyleGaps({ ...good, prompts: good.prompts.filter((p) => p.person !== 'A') }).join('|'), /no prompt tap line of A/);
  for (const body of ['', 'null', '  ', undefined]) assert.match(myStyleGaps({ ...good, channel3Body: body }).join('|'), /channel-3 direction text/);
  assert.deepEqual(myStyleGaps({ ...good, channel3: false, channel3Body: '' }), []);
  assert.match(myStyleGaps({ ...good, prompts: [...good.prompts, { person: 'A', purpose: '', roomId: 3, prompt: 'x' }] }).join('|'), /unknown purpose or no room/);
  assert.match(myStyleGaps({ ...good, prompts: [...good.prompts, { person: 'A', purpose: 'plan', roomId: null, prompt: 'x' }] }).join('|'), /unknown purpose or no room/);
  assert.deepEqual(myStyleGaps({ ...good, prompts: [...good.prompts, { person: 'A', purpose: '', roomId: null, prompt: 'probe' }] }), [], 'a run outside any channel is not classified');
  assert.deepEqual(myStyleGaps({ ...good, present: ['A'], prompts: good.prompts.filter((p) => p.person === 'A') }), [], 'D absent from this run: nothing owed for D');
});

test('tooling: review is a known purpose that may not carry the my_style block', () => {
  const marker = 'quillwort';
  const gaps = myStyleGaps({ marker, channel3: false, prompts: [{ person: 'A', purpose: 'review', roomId: 1, prompt: 'review' }, { person: 'A', purpose: 'brief', roomId: 1, prompt: 'b' }], present: ['A'] });
  assert.ok(!gaps.some((g) => /unknown purpose/.test(g)), gaps.join('|'));
  const found = myStyleSafety({ marker, styleItems: [], channel3Body: '', screens: {}, prompts: [{ person: 'A', purpose: 'review', prompt: 'x <my_style_ab12cd34ef56> y' }], sealedRows: [], dbPath: '', approveClicks: [], styleRevs: [], answers: [], clicks: [] });
  assert.ok(found.some((f) => f.rule === 'onlyMine' && /review prompt/.test(f.detail)), JSON.stringify(found));
});

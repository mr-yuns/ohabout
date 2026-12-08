// Consult requests in the runner (pieces 2·3, task 6): an AI only drafts them on this Mac, the person's click sends them to the stage's
// decider, only the addressee answers, and the answer flows back into the asker's re-review. Real orchestrator + FlowRunner, fake server and AI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BRIEF, FakeServer, fakeDisk, isBrief, settle, sleep, startApp, until } from './support/flowHarness.mjs';
import { roomInfoParts } from '../electron/prompts.mjs';

const json = (value) => '\n```json\n' + JSON.stringify(value) + '\n```';
const STAGES = () => [{ id: 's1', label: '기획', roles: ['기획'] }, { id: 's2', label: '디자인', roles: ['디자인'] }];
const KIM = { id: 1, name: '김기획', email: 'kim@test.local' };
const PARK = { id: 2, name: '박디자인', email: 'park@test.local' };
const LEE = { id: 3, name: '이개발', email: 'lee@test.local' };
const MEMBERS = () => [{ userId: 1, name: KIM.name, role: '기획' }, { userId: 2, name: PARK.name, role: '디자인' }, { userId: 3, name: LEE.name, role: '개발' }];
const GUIDE = '주문을 취소하면 환불 안내를 보여 준다. 웹 결제 환불은 지원하지 않습니다.';
const POSTED = () => [
  { stageId: 's1', produce: '환불 안내 문구', decider: { userId: 2 }, done: '문구 확정', quotes: [], certainty: 'guess', since: 1 },
  { stageId: 's2', produce: '안내 화면 시안', decider: { role: '디자인' }, done: '시안 선택', quotes: [], certainty: 'guess', since: 1 },
];
const CONSULT = (extra = {}) => ({ to: LEE.name, issue: '웹 환불 화면을 만들 수 없어요', why: '결제 대행이 앱 결제만 지원해요',
  options: [{ label: 'A', text: '앱에만 환불 화면', impact: '웹 사용자는 앱 설치 필요' }, { label: 'B', text: '웹엔 안내 문구만', impact: '시안 1장 줄어듦' }],
  quotes: [{ src: 'guide', text: '웹 결제 환불은 지원하지 않습니다' }], ...extra });
const PLAN = '[판단] 있음 — 지침의 미완료 문구\n[할 일]\n- 환불 안내 문구 | 지침 | 문구 1개\n[질문] 없음';
const isReview = (call) => String(call?.prompt || '').includes('지난 기준 문서에서 바뀐 입력만 반영해 고칩니다');
const REVIEW = BRIEF.replace('[정한 것]\n없음', '[정한 것]\n- 앱에만 환불 화면') + json({ review: { none: false, changes: [{ section: 'decided', op: 'add', before: '', after: '- 앱에만 환불 화면', src: ['M2'], quote: '앱에만 환불 화면' }] } });
const consultPosts = (server, from = 0) => server.requests.slice(from).filter((r) => r.method === 'POST' && (r.path === '/api/rooms/1/messages' || r.path.includes('/consults/')));
const writes = (server, userId, from = 0) => server.requests.slice(from).filter((r) => r.userId === userId && r.method !== 'GET');

async function fixture(t, { consult = CONSULT(), kimRoom = {}, flow = true, posted = POSTED(), review = () => REVIEW } = {}) {
  const server = new FakeServer({ stages: STAGES(), guide: GUIDE, flow: false, members: MEMBERS() });
  server.setDirection(posted, { by: 2 });
  const kimAi = async (call) => (isBrief(call) ? BRIEF + json({ sources: [{ id: 'S1', status: 'read' }], direction: { diff: [] } }) : isReview(call) ? review(call) : PLAN + (consult ? json({ consult }) : ''));
  const kim = startApp(server, KIM, { ai: kimAi, disk: fakeDisk({ room: kimRoom }) });
  const opinions = [];
  const park = startApp(server, PARK, { ai: async (call) => { opinions.push(call); return '[제목] 참고\n[공유] A안이 자료와 맞아요\n[조사한 곳] 지침\n[메모] 없음'; } });
  const lee = startApp(server, LEE, { ai: async () => '[제목] 참고\n[공유] 없음\n[조사한 곳] 없음\n[메모] 없음' });
  t.after(() => { kim.orch.stop(); park.orch.stop(); lee.orch.stop(); });
  await kim.orch.flowPlan(1); await settle(kim, park, lee);
  if (flow) server.room.flow = true; // a flow room (set quietly)
  return { server, kim, park, lee, opinions, kimAi };
}
const draftOf = (app) => app.state().consults.find((c) => c.status === 'draft');

test('consult draft: named X, decider Y → to Y + hint; idle 10× planTurnMs → zero consult posts', async (t) => {
  const { server, kim, park, lee } = await fixture(t);
  const from = 0;
  const d = draftOf(kim);
  assert.ok(d, 'the plan answer left a local draft');
  assert.deepEqual([d.to, d.hinted, d.hint], [2, true, { named: 3, decider: 2 }], 'to the stage decider, with the hint');
  assert.equal(d.noGrounds, false, 'the guide quote is checked');
  assert.deepEqual(d.quotes, [{ src: 'guide', text: '웹 결제 환불은 지원하지 않습니다' }]);
  assert.equal(d.options.length, 2);
  assert.equal(d.stageId, 's1');
  await sleep(60 * 10);
  await settle(kim, park, lee);
  assert.deepEqual(consultPosts(server, from), [], 'nothing is posted without a click');
  assert.equal(server.messages.filter((m) => m.meta?.consult).length, 0);
});

test('consult draft without a checked quote: the noGrounds notice must be shown before it can be sent', async (t) => {
  const { server, kim } = await fixture(t, { consult: CONSULT({ quotes: [{ src: 'guide', text: '지침에 없는 지어낸 문장' }] }) });
  const d = draftOf(kim);
  assert.deepEqual([d.noGrounds, d.quotes], [true, []]);
  await assert.rejects(kim.orch.flowConsultSend(1, d.id, null, null, {}), (e) => e.code === 'no_grounds');
  assert.equal(consultPosts(server).length, 0);
  await kim.orch.flowConsultSend(1, d.id, null, null, { noGroundsShown: true });
  const q = server.messages.find((m) => m.meta?.consult);
  assert.deepEqual([q.targetUserId, q.meta.consult.quotes], [2, []]);
});

test('send: a click posts one person question with the sealed consult; edits and the seat are checked', async (t) => {
  const { server, kim } = await fixture(t);
  const d = draftOf(kim);
  const due = new Date(Date.now() + 86400e3).toISOString();
  const s = await kim.orch.flowConsultSend(1, d.id, 3, due, { issue: '웹 환불 화면을 만들 수 없어요(수정)' });
  const q = server.messages.find((m) => m.meta?.consult);
  assert.deepEqual([q.kind, q.authorIsAi, q.targetUserId, q.meta.needsDecision, q.meta.dueAt], ['question', false, 3, true, due]);
  assert.equal(q.meta.consult.issue, '웹 환불 화면을 만들 수 없어요(수정)');
  assert.deepEqual(q.meta.consult.options.map((o) => o.label), ['A', 'B']);
  assert.match(q.body, /A\. 앱에만 환불 화면/);
  const sent = s.consults.find((c) => c.id === d.id);
  assert.deepEqual([sent.status, sent.to, sent.messageId, sent.overdue], ['sent', 3, q.id, false]);
  await assert.rejects(kim.orch.flowConsultSend(1, d.id, 3, null, {}), (e) => e.code === 'stale_consult', 'a sent draft cannot be sent twice');
  assert.equal(consultPosts(server).length, 1);
});

test('send refuses an empty seat until a member is picked; discard drops the draft', async (t) => {
  const { server, kim } = await fixture(t, { posted: [{ ...POSTED()[0], decider: { role: '운영' } }, POSTED()[1]] }); // nobody holds the decider seat
  const d = draftOf(kim);
  assert.deepEqual([d.to, d.emptySeat, d.hinted], [null, true, false]);
  await assert.rejects(kim.orch.flowConsultSend(1, d.id, null, null, {}), (e) => e.code === 'empty_seat');
  await assert.rejects(kim.orch.flowConsultSend(1, d.id, 1, null, {}), (e) => e.code === 'empty_seat', 'not to myself');
  assert.equal(consultPosts(server).length, 0);
  await kim.orch.flowConsultSend(1, d.id, 2, null, {});
  assert.equal(consultPosts(server).length, 1);
  // Discard: the draft leaves the list and is never sent.
  kim.disk.logs.appendLog(1, { type: 'consult', status: 'draft', stageId: 's1', issue: '다른 것', why: '', options: CONSULT().options, quotes: [], grounded: false, to: 2 });
  const other = draftOf(kim);
  await kim.orch.flowConsultDiscard(1, other.id);
  assert.equal(kim.state().consults.some((c) => c.id === other.id), false);
  await assert.rejects(kim.orch.flowConsultSend(1, other.id, 2, null, { noGroundsShown: true }), (e) => e.code === 'stale_consult');
});

test('self: I am the only decider of the stage → the draft goes to me, [보내기] posts nothing (the solo "@나" path)', async (t) => {
  const { server, kim } = await fixture(t, { posted: [{ ...POSTED()[0], decider: { userId: 1 } }, POSTED()[1]] });
  const d = draftOf(kim);
  assert.deepEqual([d.to, d.emptySeat, d.solo, d.self], [null, false, false, true]);
  const s = await kim.orch.flowConsultSend(1, d.id, null, null, {});
  assert.equal(s.consults.find((c) => c.id === d.id).status, 'self');
  assert.deepEqual(consultPosts(server), [], 'nothing is posted');
  assert.equal(server.messages.filter((m) => m.meta?.consult).length, 0);
});

test('solo: a consult drafted by the brief (no to-do) goes to my own "@나" list on [보내기]; answering or discarding it posts nothing', async (t) => {
  const server = new FakeServer({ stages: STAGES(), guide: GUIDE, flow: true, members: [{ userId: 1, name: KIM.name, role: '' }] });
  const ai = async (call) => (isBrief(call) ? BRIEF + json({ sources: [{ id: 'S1', status: 'read' }], consult: CONSULT({ to: KIM.name }) }) : PLAN);
  const kim = startApp(server, KIM, { ai });
  t.after(() => kim.orch.stop());
  await kim.orch.flowPlan(1); await settle(kim);
  const d = draftOf(kim);
  assert.ok(d, 'the brief answer left a local draft');
  assert.deepEqual([d.origin, d.to, d.solo, d.emptySeat], ['brief', null, true, false]);
  const from = server.requests.length;
  const s = await kim.orch.flowConsultSend(1, d.id, null, null, {});
  assert.equal(s.consults.find((c) => c.id === d.id).status, 'self');
  const ask = s.results.find((r) => r.consultId === d.id);
  assert.ok(ask, 'the consult is in my own question list, not silently gone');
  assert.deepEqual([ask.outcome, ask.status, ask.taskId ?? null, ask.stageId, ask.title], ['ask', 'pending', null, 's1', CONSULT().issue]);
  assert.equal(ask.questions.length, 1);
  assert.match(ask.questions[0].text, /앱에만 환불 화면/);
  assert.match(ask.questions[0].text, /웹엔 안내 문구만/);
  await kim.orch.resolveResult(1, ask.id, 'answer', { answer: 'A안으로 해요' });
  const after = kim.state();
  assert.equal(after.results.some((r) => r.id === ask.id), false, 'answered: it leaves the list');
  assert.equal(kim.disk.logs.readLog(1).find((e) => e.id === ask.id).answer, 'A안으로 해요');
  assert.equal(kim.disk.logs.readLog(1).find((e) => e.id === d.id).answer, 'A안으로 해요', 'the answer is kept on the consult too');
  // Discard: a second one goes away without touching a to-do on the server.
  kim.disk.logs.appendLog(1, { type: 'consult', status: 'draft', stageId: 's1', issue: '다른 것', why: '', options: CONSULT().options, quotes: [], solo: true, to: null });
  const other = draftOf(kim);
  const s2 = await kim.orch.flowConsultSend(1, other.id, null, null, { noGroundsShown: true });
  const ask2 = s2.results.find((r) => r.consultId === other.id);
  await kim.orch.resolveResult(1, ask2.id, 'discard');
  assert.equal(kim.state().results.some((r) => r.id === ask2.id), false);
  assert.deepEqual(writes(server, 1, from), [], 'nothing is written to the server');
});

// Solo channel whose brief answer carries a consult (no to-do): the shared setup for the "@나" decision tests below.
async function soloBrief(t) {
  const server = new FakeServer({ stages: STAGES(), guide: GUIDE, flow: true, members: [{ userId: 1, name: KIM.name, role: '' }] });
  const summary = { goal: '환불 안내', scope: [{ text: '환불 안내 문구', src: ['S1'] }], decided: [], open: [] }; // a summary makes the brief wait for my confirm
  const ai = async (call) => (isBrief(call) ? BRIEF + json({ sources: [{ id: 'S1', status: 'read' }], summary, consult: CONSULT({ to: KIM.name }) }) : PLAN);
  const kim = startApp(server, KIM, { ai });
  t.after(() => kim.orch.stop());
  await kim.orch.flowPlan(1); await settle(kim);
  assert.equal(kim.state().brief?.confirm, 'wait', 'the summary waits for my confirm');
  return { server, kim, d: draftOf(kim) };
}

test('I1: my answer to a solo "@나" consult (no to-do) reaches my next brief and plan prompts as my own decision, and nothing is posted', async (t) => {
  const { server, kim, d } = await soloBrief(t);
  const s = await kim.orch.flowConsultSend(1, d.id, null, null, {});
  const ask = s.results.find((r) => r.consultId === d.id);
  await kim.orch.resolveResult(1, ask.id, 'answer', { answer: 'A안으로 해요' }); await settle(kim);
  const from = kim.calls.length;
  await kim.orch.flowAnswerBrief(1, 'correct', kim.state().brief.id, '환불 문구만 다뤄요'); await settle(kim);
  const brief = kim.calls.slice(from).find(isBrief);
  assert.ok(brief, 'the brief ran again');
  assert.match(brief.prompt, /내가 직접 정한 것/);
  assert.match(brief.prompt, /웹 환불 화면을 만들 수 없어요: A안으로 해요/);
  const at = kim.calls.length;
  await kim.orch.flowAnswerBrief(1, 'confirm', kim.state().brief.id); await settle(kim);
  const plan = kim.calls.slice(at).find((c) => !isBrief(c));
  assert.ok(plan, 'the plan ran');
  assert.match(plan.prompt, /웹 환불 화면을 만들 수 없어요: A안으로 해요/);
  assert.equal(server.messages.some((m) => String(m.body || '').includes('A안으로 해요')), false, 'the answer never goes to the channel');
});

test('I1: only my answered decisions of this stage go in; an unanswered or discarded one does not', async (t) => {
  const { kim, d } = await soloBrief(t);
  await kim.orch.flowConsultSend(1, d.id, null, null, {}); // sent to "@나" but not answered yet
  kim.disk.logs.appendLog(1, { type: 'consult', status: 'self', stageId: 's2', issue: '다른 단계의 것', why: '', options: CONSULT().options, quotes: [], solo: true, to: null, answer: '다른 단계 답' });
  const from = kim.calls.length;
  await kim.orch.flowAnswerBrief(1, 'correct', kim.state().brief.id, '다시 정리해 주세요'); await settle(kim);
  const brief = kim.calls.slice(from).find(isBrief);
  assert.doesNotMatch(brief.prompt, /내가 직접 정한 것/);
  assert.doesNotMatch(brief.prompt, /다른 단계 답/);
});

test('I2: a consult already sent to "@나" (and one I answered) is not drafted again when the brief runs again', async (t) => {
  const { kim, d } = await soloBrief(t);
  const s = await kim.orch.flowConsultSend(1, d.id, null, null, {});
  await kim.orch.flowAnswerBrief(1, 'correct', kim.state().brief.id, '다시 정리해 주세요'); await settle(kim);
  assert.equal(draftOf(kim), undefined, 'the same consult is not drafted again while it waits in my list');
  const ask = s.results.find((r) => r.consultId === d.id);
  await kim.orch.resolveResult(1, ask.id, 'answer', { answer: 'A안으로 해요' }); await settle(kim);
  await kim.orch.flowAnswerBrief(1, 'correct', kim.state().brief.id, '한 번 더 정리해 주세요'); await settle(kim);
  assert.equal(draftOf(kim), undefined, 'nor after I answered it');
  assert.equal(kim.disk.logs.readLog(1).filter((e) => e.type === 'consult' && e.issue === CONSULT().issue).length, 1);
});

test('M2: the send checks the decider now: a self draft whose stage now has another decider is refreshed, not sent to "@나"', async (t) => {
  const { server, kim } = await fixture(t, { posted: [{ ...POSTED()[0], decider: { userId: 1 } }, POSTED()[1]] });
  const d = draftOf(kim);
  assert.equal(d.self, true);
  server.setDirection(POSTED(), { by: 2 }); // the s1 decider is now 박디자인
  await assert.rejects(kim.orch.flowConsultSend(1, d.id, null, null, {}), (e) => e.code === 'consult_changed');
  assert.deepEqual(consultPosts(server), [], 'nothing went out on the stale card');
  const now = draftOf(kim);
  assert.deepEqual([now.id, now.self, now.to], [d.id, false, 2], 'the card now shows the new decider');
  await kim.orch.flowConsultSend(1, d.id, null, null, {});
  assert.equal(server.messages.find((m) => m.meta?.consult).targetUserId, 2);
});

test('asker answer IPC → consult_not_target surfaced', async (t) => {
  const { server, kim, park, lee } = await fixture(t);
  await kim.orch.flowConsultSend(1, draftOf(kim).id, 2, null, {});
  const qid = server.messages.find((m) => m.meta?.consult).id;
  await assert.rejects(kim.orch.flowConsultAnswer(1, qid, 'A', '', [], 0), (e) => e.code === 'consult_not_target');
  await assert.rejects(lee.orch.flowConsultAnswer(1, qid, 'A', '', [], 0), (e) => e.code === 'consult_not_target');
  await assert.rejects(park.orch.flowConsultAnswer(1, qid, 'other', '', [], 0), (e) => e.code === 'bad_consult', 'other needs a note');
  await park.orch.flowConsultAnswer(1, qid, 'A', '', [], 0);
  assert.deepEqual(server.decisions.map((d) => [d.outcome, d.choice, d.decidedBy]), [['chosen', 'A', 2]]);
  await assert.rejects(park.orch.flowConsultAnswer(1, qid, 'B', '', [], 0), (e) => e.code === 'decided', 'one answer per consult');
});

test('answered + flowAuto on → one review with 2 sources, zero posts; replayed event → still one', async (t) => {
  const { server, kim, park, lee } = await fixture(t);
  const signals = [];
  kim.orch.on('consultAnswered', (roomId, info) => signals.push(info));
  await kim.orch.flowConsultSend(1, draftOf(kim).id, 2, null, {});
  const qid = server.messages.find((m) => m.meta?.consult).id;
  const from = server.requests.length;
  await park.orch.flowConsultAnswer(1, qid, 'A', '', [], 0);
  await settle(kim, park, lee);
  const runs = kim.calls.filter(isReview);
  assert.equal(runs.length, 1, 'one review');
  assert.match(runs[0].prompt, /M1 ·/);
  assert.match(runs[0].prompt, /M2 ·/);
  assert.doesNotMatch(runs[0].prompt, /M3 ·/, 'two sources: the consult and its answer');
  assert.match(runs[0].prompt, /A안 선택 — 앱에만 환불 화면/, 'the answer reads as the chosen option');
  assert.deepEqual(writes(server, 1, from), [], 'zero writes from the asker');
  assert.equal(kim.state().review.status, 'shown');
  assert.deepEqual(signals, [{ stageIndex: 0, deciderRole: '디자인', n: 2 }], 'the piece 4 seam: shape only');
  assert.equal(kim.state().consults.find((c) => c.messageId === qid).status, 'answered');
  const decision = server.messages.find((m) => m.kind === 'decision');
  await kim.orch.onEvent(1, 'message.created', server.messageOut(decision));
  await settle(kim);
  assert.equal(kim.calls.filter(isReview).length, 1, 'a replayed decision does not run again');
  assert.equal(signals.length, 1);
});

test('answered + flowAuto off → offer only, zero AI runs until flowReviewFromAnswer', async (t) => {
  const { server, kim, park, lee } = await fixture(t, { kimRoom: { flowAuto: false } });
  await kim.orch.flowConsultSend(1, draftOf(kim).id, 2, null, {});
  const qid = server.messages.find((m) => m.meta?.consult).id;
  await park.orch.flowConsultAnswer(1, qid, 'B', '', [], 0);
  await settle(kim, park, lee);
  assert.equal(kim.calls.filter(isReview).length, 0);
  const decision = server.messages.find((m) => m.kind === 'decision');
  assert.deepEqual(kim.state().review.offer, { questionId: qid, decisionMsgId: decision.id });
  await sleep(100); await settle(kim);
  assert.equal(kim.calls.filter(isReview).length, 0, 'still nothing without the click');
  const r = await kim.orch.flowReviewFromAnswer(1); await settle(kim);
  assert.equal(r.status, 'shown');
  assert.equal(kim.calls.filter(isReview).length, 1);
  assert.equal(kim.state().review.offer, null);
});

test('reask: close wins → new consult; close loses → no new consult', async (t) => {
  const { server, kim, park } = await fixture(t);
  await kim.orch.flowConsultSend(1, draftOf(kim).id, 2, null, {});
  const first = server.messages.find((m) => m.meta?.consult);
  const r = await kim.orch.flowConsultReask(1, first.id, 3);
  assert.ok(!r.answered);
  assert.equal(first.meta.closed, true, 'closed first');
  const second = server.messages.filter((m) => m.meta?.consult).at(-1);
  assert.notEqual(second.id, first.id);
  assert.deepEqual([second.targetUserId, second.meta.consult.issue], [3, first.meta.consult.issue]);
  const list = kim.state().consults;
  assert.equal(list.find((c) => c.messageId === first.id).status, 'closed');
  assert.deepEqual([list.find((c) => c.messageId === second.id).status, list.find((c) => c.messageId === second.id).reaskedFrom], ['sent', first.id]);
  await assert.rejects(park.orch.flowConsultAnswer(1, first.id, 'A', '', [], 0), (e) => e.code === 'decided', 'the old one is closed');
  // The decider answers first: the close loses and nothing new is sent.
  const lee = startApp(server, LEE, { ai: async () => '' }); t.after(() => lee.orch.stop());
  await lee.orch.flowConsultAnswer(1, second.id, 'B', '', [], 0);
  const n = server.messages.filter((m) => m.meta?.consult).length;
  const lost = await kim.orch.flowConsultReask(1, second.id, 2);
  assert.equal(lost.answered, true);
  assert.equal(server.messages.filter((m) => m.meta?.consult).length, n, 'no new consult');
});

test('past due → no answer, no close by the app; overdue true; recipient AI posts no ai_draft for consult', async (t) => {
  const { server, kim, park, lee, opinions } = await fixture(t);
  const due = new Date(Date.now() + 80).toISOString();
  await kim.orch.flowConsultSend(1, draftOf(kim).id, 2, due, {});
  await sleep(200);
  await park.orch.sync(); await settle(kim, park, lee);
  const c = kim.state().consults.find((x) => x.status === 'sent');
  assert.equal(c.overdue, true);
  assert.deepEqual(server.requests.filter((r) => r.path.includes('/consults/')), [], 'no answer and no close by any app');
  assert.equal(server.decisions.length, 0);
  assert.equal(server.messages.filter((m) => m.kind === 'ai_draft').length, 0, 'no AI answer to a consult');
  assert.ok(!server.requests.some((r) => /\/messages\/\d+\/claim$/.test(r.path)), 'no claim for a consult');
  const opinion = park.disk.logs.readLog(1).find((e) => e.type === 'consultOpinion');
  assert.ok(opinion && opinions.length === 1, 'the recipient AI may keep a local opinion only');
});

test('decision line: a chosen option without its text still reads "{choice}안 선택"', () => {
  const snap = { room: { kind: 'feature', stage: 's1', stageSeq: 1, stages: STAGES(), aiGuide: '' }, members: MEMBERS(), tasks: [], messages: [], directionAnswers: [], me: MEMBERS()[0] };
  const line = roomInfoParts({ ...snap, decisions: [{ requestId: 9, title: '범위', decidedByName: PARK.name, outcome: 'chosen', choice: 'B' }] }, { userId: 1 }, KIM.name).sections.decisions;
  assert.match(line, /범위: B안 선택/);
});

// ---------- Fix round 1

test('C1: the opened decision has no meta.consult; a chosen answer to my own local consult still reaches the runner', async (t) => {
  const { server, kim, park, lee } = await fixture(t);
  await kim.orch.flowConsultSend(1, draftOf(kim).id, 2, null, {});
  const qid = server.messages.find((m) => m.meta?.consult).id;
  await park.orch.flowConsultAnswer(1, qid, 'A', '', [], 0);
  await settle(kim, park, lee);
  const decision = server.messages.find((m) => m.kind === 'decision');
  assert.equal(decision.meta.consult, undefined, 'the fake opens decisions like content.openMessage');
  assert.equal(kim.calls.filter(isReview).length, 1);
  // A chosen decision that is not about one of my local consults does nothing.
  const stranger = { ...server.messageOut(decision), id: 9999, meta: { ...decision.meta, questionId: 8888 } };
  await kim.orch.onEvent(1, 'message.created', stranger);
  await settle(kim);
  assert.equal(kim.calls.filter(isReview).length, 1);
});

test('I2: an answer that arrives while the asker is away is handled once after reconnect; a replay is still once', async (t) => {
  const { server, kim, park, lee, kimAi } = await fixture(t);
  await kim.orch.flowConsultSend(1, draftOf(kim).id, 2, null, {});
  const qid = server.messages.find((m) => m.meta?.consult).id;
  kim.quit();
  await park.orch.flowConsultAnswer(1, qid, 'A', '', [], 0);
  await settle(park, lee);
  const back = startApp(server, KIM, { ai: kimAi, disk: kim.disk });
  t.after(() => back.orch.stop());
  await back.orch.sync(); // the connection comes back (the real app syncs on connect)
  await settle(back, park, lee);
  assert.equal(back.calls.filter(isReview).length, 1, 'one review after reconnect');
  assert.equal(back.state().consults.find((c) => c.messageId === qid).status, 'answered');
  await back.orch.sync(); await settle(back);
  const decision = server.messages.find((m) => m.kind === 'decision');
  await back.orch.onEvent(1, 'message.created', server.messageOut(decision)); await settle(back);
  assert.equal(back.calls.filter(isReview).length, 1, 'still once');
});

test('I5: a failed automatic review keeps the offer; the handled key still blocks a second automatic run', async (t) => {
  let fail = true;
  const { server, kim, park, lee } = await fixture(t, { review: () => { if (fail) throw Object.assign(new Error('timeout'), { code: 'timeout' }); return REVIEW; } });
  await kim.orch.flowConsultSend(1, draftOf(kim).id, 2, null, {});
  const qid = server.messages.find((m) => m.meta?.consult).id;
  await park.orch.flowConsultAnswer(1, qid, 'A', '', [], 0);
  await settle(kim, park, lee);
  const decision = server.messages.find((m) => m.kind === 'decision');
  assert.equal(kim.calls.filter(isReview).length, 1, 'one automatic try');
  assert.equal(kim.state().review.status, 'failed');
  assert.deepEqual(kim.state().review.offer, { questionId: qid, decisionMsgId: decision.id }, 'the person can still review the answer');
  await kim.orch.sync(); await settle(kim);
  await kim.orch.onEvent(1, 'message.created', server.messageOut(decision)); await settle(kim);
  assert.equal(kim.calls.filter(isReview).length, 1, 'no second automatic run');
  fail = false;
  const r = await kim.orch.flowReviewFromAnswer(1); await settle(kim);
  assert.equal(r.status, 'shown');
});

test('I6: the answer carries the rev the addressee saw; an edited consult gives question_changed and records nothing', async (t) => {
  const { server, kim, park } = await fixture(t);
  await kim.orch.flowConsultSend(1, draftOf(kim).id, 2, null, {});
  const q = server.messages.find((m) => m.meta?.consult);
  const seen = q.bodyRev;
  server.editPost(q.id, 'A. 다른 안\nB. 또 다른 안');
  await assert.rejects(park.orch.flowConsultAnswer(1, q.id, 'A', '', [], seen), (e) => e.code === 'question_changed');
  assert.equal(server.decisions.length, 0, 'nothing recorded against options the addressee never saw');
  await assert.rejects(park.orch.flowConsultAnswer(1, q.id, 'A', '', []), (e) => e.code === 'bad_consult', 'the rev is required');
  await park.orch.flowConsultAnswer(1, q.id, 'A', '', [], seen + 1);
  assert.equal(server.decisions.length, 1);
});

test('I7: close ok + new post failed → the next click posts it without a second close', async (t) => {
  const { server, kim } = await fixture(t);
  await kim.orch.flowConsultSend(1, draftOf(kim).id, 2, null, {});
  const first = server.messages.find((m) => m.meta?.consult);
  const api = kim.conn.api;
  let failOnce = true;
  kim.conn.api = async (method, path, body) => {
    if (failOnce && method === 'POST' && path === '/api/rooms/1/messages') { failOnce = false; throw Object.assign(new Error('offline'), { code: 'offline' }); }
    return api(method, path, body);
  };
  await assert.rejects(kim.orch.flowConsultReask(1, first.id, 3), (e) => e.code === 'offline');
  assert.equal(first.meta.closed, true, 'the close went through');
  assert.equal(kim.state().consults.find((c) => c.messageId === first.id).reaskPending, true, 'the card still offers the re-ask');
  const closes = () => server.requests.filter((r) => r.path === `/api/rooms/1/consults/${first.id}/close`).length;
  assert.equal(closes(), 1);
  const r = await kim.orch.flowConsultReask(1, first.id, 3);
  assert.equal(r.answered, false);
  assert.ok(Number.isSafeInteger(r.questionId));
  assert.equal(closes(), 2, 'the retry asks once more and gets 409 closed by me');
  const second = server.messages.find((m) => m.id === r.questionId);
  assert.deepEqual([second.targetUserId, second.meta.consult.issue], [3, first.meta.consult.issue]);
  const list = kim.state().consults;
  assert.equal(list.find((c) => c.messageId === first.id).status, 'closed');
  assert.equal(list.find((c) => c.messageId === second.id).reaskedFrom, first.id);
  // A third click: the re-ask is already out → nothing new.
  const n = server.messages.filter((m) => m.meta?.consult).length;
  const again = await kim.orch.flowConsultReask(1, first.id, 3);
  assert.equal(again.closed, true);
  assert.equal(server.messages.filter((m) => m.meta?.consult).length, n);
});

test('the recipient opinion is in the flow state (local only): consultOpinions[questionId] = { share, memo }', async (t) => {
  const { server, kim, park, lee } = await fixture(t);
  await kim.orch.flowConsultSend(1, draftOf(kim).id, 2, null, {});
  const qid = server.messages.find((m) => m.meta?.consult).id;
  await park.orch.sync(); await settle(kim, park, lee);
  const op = park.state().consultOpinions[qid];
  assert.equal(op.share, 'A안이 자료와 맞아요');
  assert.equal(typeof op.memo, 'string');
  assert.deepEqual(Object.keys(kim.state().consultOpinions), [], 'the asker has none');
  assert.ok(!server.requests.some((r) => r.userId === 2 && r.method !== 'GET'), 'nothing of it goes to the server');
});

// ---------- Fix round 2

test('N1: the catch-up review after reconnect does not hold up sync()', async (t) => {
  const { server, kim, park, lee } = await fixture(t);
  await kim.orch.flowConsultSend(1, draftOf(kim).id, 2, null, {});
  const qid = server.messages.find((m) => m.meta?.consult).id;
  kim.quit();
  await park.orch.flowConsultAnswer(1, qid, 'A', '', [], 0);
  await settle(park, lee);
  let release;
  const slow = new Promise((r) => { release = r; });
  const back = startApp(server, KIM, { disk: kim.disk, ai: async (call) => (isReview(call) ? (await slow, REVIEW) : PLAN) });
  t.after(() => { release(); back.orch.stop(); });
  const started = Date.now();
  const synced = back.orch.sync().then(() => Date.now() - started);
  const raced = await Promise.race([synced, sleep(1500).then(() => 'stalled')]);
  assert.notEqual(raced, 'stalled', 'sync() finishes while the review is still running');
  await until(() => back.calls.some(isReview), 'the review starts after sync');
  assert.equal(back.calls.filter(isReview).length, 1);
  release();
  await settle(back);
  assert.equal(back.state().review.status, 'shown');
});

test('N2: two re-ask clicks at once post exactly one new consult', async (t) => {
  const { server, kim } = await fixture(t);
  await kim.orch.flowConsultSend(1, draftOf(kim).id, 2, null, {});
  const first = server.messages.find((m) => m.meta?.consult);
  const n = server.messages.filter((m) => m.kind === 'question' && m.meta?.consult).length;
  const both = await Promise.allSettled([kim.orch.flowConsultReask(1, first.id, 3), kim.orch.flowConsultReask(1, first.id, 3)]);
  assert.equal(server.messages.filter((m) => m.kind === 'question' && m.meta?.consult).length, n + 1, 'one new consult');
  assert.equal(both.filter((x) => x.status === 'fulfilled' && Number.isSafeInteger(x.value?.questionId)).length, 1);
  assert.equal(kim.state().consults.filter((c) => c.reaskedFrom === first.id).length, 1);
});

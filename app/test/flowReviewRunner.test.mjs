// Re-review from picked messages (pieces 2·3, task 6): the runner rewrites the current brief from the picked messages only, on this Mac.
// Real orchestrator + FlowRunner, fake server and AI. Nothing here posts: review and accept make zero server writes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BRIEF, FakeServer, fakeDisk, isBrief, settle, startApp } from './support/flowHarness.mjs';

const json = (value) => '\n```json\n' + JSON.stringify(value) + '\n```';
const STAGES = () => [{ id: 's1', label: '기획', roles: ['기획'] }, { id: 's2', label: '디자인', roles: ['디자인'] }];
const KIM = { id: 1, name: '김기획', email: 'kim@test.local' };
const PARK = { id: 2, name: '박디자인', email: 'park@test.local' };
const GUIDE = '주문을 취소하면 환불 안내를 보여 준다.';
const CHANNEL_LINK = 'https://docs.example.test/channel.md';
const NEW_LINK = 'https://wiki.example.test/refund-v2.md';
const PLAN = '[판단] 있음 — 지침의 미완료 문구\n[할 일]\n- 환불 안내 문구 | 지침 | 문구 1개\n[질문] 없음';
const isReview = (call) => String(call?.prompt || '').includes('지난 기준 문서에서 바뀐 입력만 반영해 고칩니다');
const reviews = (app) => app.calls.filter(isReview);
const briefs = (app) => app.calls.filter(isBrief);
const plans = (app) => app.calls.filter((c) => !isBrief(c) && !isReview(c) && c.mode !== 'summary');
const writes = (server, userId, from = 0) => server.requests.slice(from).filter((r) => r.userId === userId && r.method !== 'GET');
const reviewed = (lines) => BRIEF.replace('[정한 것]\n없음', `[정한 것]\n${lines}`);
const ADDED = '- 환불은 앱에서만 받아요';
const reviewAnswer = ({ text = reviewed(ADDED), changes = [{ section: 'decided', op: 'add', before: '', after: ADDED, src: ['M1'], quote: '환불은 앱에서만 받아요' }], none = false } = {}) =>
  text + json({ summary: { goal: '환불 안내', scope: [], decided: [], open: [] }, review: { none, changes } });

async function fixture(t, { review = () => reviewAnswer(), link = CHANNEL_LINK } = {}) {
  const server = new FakeServer({ stages: STAGES(), guide: GUIDE, link, flow: false, members: [{ userId: 1, name: KIM.name, role: '기획' }, { userId: 2, name: PARK.name, role: '디자인' }] });
  const reads = [];
  const readDocument = async (url) => { reads.push(url); return { url, text: `${url} 본문: 웹 결제 환불은 지원하지 않습니다. 다른 문장도 있어요.` }; };
  const kim = startApp(server, KIM, { readDocument, ai: async (call) => (isBrief(call) ? BRIEF + json({ sources: [{ id: 'S1', status: 'read' }] }) : isReview(call) ? review(call) : PLAN) });
  t.after(() => kim.orch.stop());
  await kim.orch.flowPlan(1); await settle(kim);
  assert.ok(kim.disk.store.room(1).brief?.logId, 'the brief is there');
  server.room.flow = true; // a flow room (set quietly: the auto flow is not part of these checks)
  return { server, kim, reads };
}

test('review: one click → one AI run; readDocument calls === new links; channel link not read', async (t) => {
  const { server, kim, reads } = await fixture(t);
  const m1 = server.humanPost(2, `환불은 앱에서만 받아요. 자세한 건 ${NEW_LINK} 와 ${CHANNEL_LINK} 를 봐요.`).messages[0];
  reads.length = 0;
  const before = kim.calls.length;
  const r = await kim.orch.flowReview(1, [m1.id]); await settle(kim);
  assert.equal(r.status, 'shown');
  assert.equal(kim.calls.length - before, 1, 'one AI run');
  assert.deepEqual(reads, [NEW_LINK], 'only the new link is read; the channel link is not');
  const prompt = reviews(kim)[0].prompt;
  assert.match(prompt, /M1/);
  assert.match(prompt, /환불은 앱에서만 받아요/);
  assert.match(prompt, /refund-v2\.md 본문/);
  const s = kim.state().review;
  assert.equal(s.status, 'shown');
  assert.equal(s.logId, r.logId);
  assert.equal(s.basis, kim.disk.store.room(1).brief.logId, 'compared against the current brief');
  assert.deepEqual(s.changes.map((c) => [c.section, c.op, c.after, c.certainty, c.quotes.map((q) => q.src)]), [['decided', 'add', ADDED, 'firm', ['M1']]]);
  const task = kim.disk.logs.readLog(1).find((e) => e.type === 'task' && e.flow === 'review');
  assert.equal(task.streamId[0], 'r');
  assert.equal(task.by, 'person');
  assert.ok(task.reviewFp);
});

test('review: same picks+rev → reused, AI calls unchanged', async (t) => {
  const { server, kim } = await fixture(t);
  const m1 = server.humanPost(2, '환불은 앱에서만 받아요.').messages[0];
  const first = await kim.orch.flowReview(1, [m1.id]); await settle(kim);
  const n = kim.calls.length;
  const again = await kim.orch.flowReview(1, [m1.id]); await settle(kim);
  assert.deepEqual([again.status, again.logId], ['reused', first.logId]);
  assert.equal(kim.calls.length, n, 'no second AI run');
  assert.equal(kim.state().review.status, 'reused');
});

test('review: edited pick → new run with server text; screen copy differs → M quote dropped, guess', async (t) => {
  const quote = '환불은 앱에서만 받아요'; // the AI quotes the copy it saw before the edit
  const { server, kim } = await fixture(t, { review: () => reviewAnswer({ changes: [{ section: 'decided', op: 'add', before: '', after: ADDED, src: ['M1'], quote }] }) });
  const m1 = server.humanPost(2, '환불은 앱에서만 받아요.').messages[0];
  await kim.orch.flowReview(1, [m1.id]); await settle(kim);
  server.editPost(m1.id, '환불은 웹과 앱 모두에서 받아요.');
  const n = reviews(kim).length;
  const r = await kim.orch.flowReview(1, [m1.id]); await settle(kim);
  assert.equal(r.status, 'shown');
  assert.equal(reviews(kim).length, n + 1, 'a new run for the new revision');
  const prompt = reviews(kim).at(-1).prompt;
  assert.match(prompt, /환불은 웹과 앱 모두에서 받아요/, 'the server text goes in');
  assert.doesNotMatch(prompt, /환불은 앱에서만 받아요\./, 'the old copy does not');
  const change = kim.state().review.changes[0];
  assert.deepEqual([change.quotes.length, change.certainty], [0, 'guess'], 'a quote not in the server original is dropped');
});

test('review: deleted pick → not a source; nothing changed → status none, brief mark untouched', async (t) => {
  const { server, kim } = await fixture(t, { review: () => reviewAnswer({ text: BRIEF, changes: [], none: true }) });
  const m1 = server.humanPost(2, '지운 글의 비밀 같은 문장').messages[0];
  const m2 = server.humanPost(2, '그냥 인사예요').messages[0];
  server.deletePost(m1.id);
  const mark = structuredClone(kim.disk.store.room(1).brief);
  const r = await kim.orch.flowReview(1, [m1.id, m2.id]); await settle(kim);
  assert.equal(r.status, 'none');
  assert.doesNotMatch(reviews(kim)[0].prompt, /지운 글의 비밀/);
  assert.match(reviews(kim)[0].prompt, /M1/);
  assert.doesNotMatch(reviews(kim)[0].prompt, /M2 ·/, 'one source only');
  assert.deepEqual(kim.disk.store.room(1).brief, mark, 'the brief mark is untouched');
  assert.equal(kim.state().review.status, 'none');
  // Every pick deleted: nothing to review, no AI run.
  server.deletePost(m2.id);
  const n = kim.calls.length;
  const none = await kim.orch.flowReview(1, [m1.id, m2.id]); await settle(kim);
  assert.equal(none.status, 'none');
  assert.equal(kim.calls.length, n);
});

test('review + accept make zero POST/PUT/PATCH', async (t) => {
  const { server, kim } = await fixture(t);
  const m1 = server.humanPost(2, `환불은 앱에서만 받아요. ${NEW_LINK}`).messages[0];
  const from = server.requests.length;
  const r = await kim.orch.flowReview(1, [m1.id]); await settle(kim);
  await kim.orch.flowReviewAccept(1, r.logId); await settle(kim);
  assert.deepEqual(writes(server, 1, from), [], 'no server write from review or accept');
});

test('accept: ensureBrief reuses review entry (no brief run); plan once; vanished ground → reviewStale', async (t) => {
  // The review rewrites the gap line the approved task stood on ("환불 안내 화면" is gone; the plan still has a gap to stand on).
  const text = BRIEF.replace('[빈칸]\n- 환불 안내 화면', '[빈칸]\n- 환불 안내').replace('[정한 것]\n없음', `[정한 것]\n${ADDED}`);
  const { server, kim } = await fixture(t, { review: () => reviewAnswer({ text }) });
  const approved = kim.disk.logs.appendLog(1, { type: 'plan', status: 'approved', stageId: 's1', items: [{ title: '환불 안내 화면 만들기', sourceQuote: '환불 안내 화면' }, { title: '문구', sourceQuote: '주문 취소 시 환불 안내' }] });
  const m1 = server.humanPost(2, '환불은 앱에서만 받아요.').messages[0];
  const r = await kim.orch.flowReview(1, [m1.id]); await settle(kim);
  const nBriefs = briefs(kim).length;
  const nPlans = plans(kim).length;
  const pending = kim.state().plans.map((p) => p.id);
  await kim.orch.flowReviewAccept(1, r.logId); await settle(kim);
  assert.equal(briefs(kim).length, nBriefs, 'no brief run: the review entry is reused');
  assert.equal(plans(kim).length, nPlans + 1, 'one plan');
  assert.match(plans(kim).at(-1).prompt, /환불은 앱에서만 받아요/, 'the plan reads the reviewed brief');
  const s = kim.state();
  assert.equal(s.brief.id, r.logId);
  assert.equal(s.brief.confirm, 'ok');
  assert.ok(!s.plans.some((p) => pending.includes(p.id)), 'the old proposal card gives way to the new one');
  const items = kim.disk.logs.readLog(1).find((e) => e.id === approved.id).items;
  assert.deepEqual(items.map((i) => !!i.reviewStale), [true, false], 'marked, never dropped');
  assert.deepEqual(s.review.staleTasks, ['환불 안내 화면 만들기']);
  assert.equal(s.review.status, 'accepted');
  assert.equal(server.tasks.length, 0);
});

test('review entry has no unquoted doc/pick sentence', async (t) => {
  const { server, kim } = await fixture(t);
  const m1 = server.humanPost(2, `환불은 앱에서만 받아요. 이 문장은 인용하지 않았어요. ${NEW_LINK}`).messages[0];
  const r = await kim.orch.flowReview(1, [m1.id]); await settle(kim);
  const entry = kim.disk.logs.readLog(1).find((e) => e.id === r.logId);
  const stored = JSON.stringify(entry.sourceTexts);
  assert.match(stored, /환불은 앱에서만 받아요/, 'the checked quote is kept');
  assert.doesNotMatch(stored, /이 문장은 인용하지 않았어요/, 'not the rest of the pick');
  assert.doesNotMatch(stored, /다른 문장도 있어요/, 'not the rest of the new document');
  assert.deepEqual(entry.picks, [{ id: m1.id, rev: 0 }]);
  assert.ok(entry.basis && entry.reviewFp && entry.review);
});

test('review needs a flow room with a brief', async (t) => {
  const server = new FakeServer({ stages: STAGES(), guide: GUIDE, flow: true, members: [{ userId: 1, name: KIM.name, role: '기획' }, { userId: 2, name: PARK.name, role: '디자인' }] });
  const kim = startApp(server, KIM, { disk: fakeDisk({ room: { flowAuto: false } }), ai: async () => PLAN });
  t.after(() => kim.orch.stop());
  const m1 = server.humanPost(2, '환불은 앱에서만 받아요.').messages[0];
  await assert.rejects(kim.orch.flowReview(1, [m1.id]), (e) => e.code === 'no_brief');
  assert.equal(kim.calls.length, 0);
});

// ---------- Fix round 1

test('I3: a dismissed review does not block its picks after another review was accepted', async (t) => {
  const { server, kim } = await fixture(t);
  const m5 = server.humanPost(2, '환불은 앱에서만 받아요. 첫 번째 글이에요.').messages[0];
  const m7 = server.humanPost(2, '환불은 앱에서만 받아요. 두 번째 글이에요.').messages[0];
  const r1 = await kim.orch.flowReview(1, [m5.id]); await settle(kim);
  assert.equal(r1.status, 'shown');
  kim.orch.flowReviewDismiss(1);
  const again = await kim.orch.flowReview(1, [m5.id]); await settle(kim);
  assert.deepEqual([again.status, again.logId], ['reused', r1.logId], 'same input on the same brief: the stored card, no run');
  const r2 = await kim.orch.flowReview(1, [m7.id]); await settle(kim);
  await kim.orch.flowReviewAccept(1, r2.logId); await settle(kim);
  const n = reviews(kim).length;
  const r3 = await kim.orch.flowReview(1, [m5.id]); await settle(kim);
  assert.notEqual(r3.status, 'alreadyIn', 'm5 never made it into the accepted brief');
  assert.equal(reviews(kim).length, n + 1, 'it is reviewed again');
  const r4 = await kim.orch.flowReview(1, [m7.id]); await settle(kim);
  assert.equal(r4.status, 'alreadyIn', 'm7 is in the accepted brief');
});

test('I4: a proposal pick never makes a sure direction difference or a stored ground; a plain message does', async (t) => {
  const diff = (quote) => json({ direction: { diff: [{ stageId: 's1', field: 'decider', says: '디자인 팀이 정해요', quote }] } });
  let quote = '';
  const { server, kim } = await fixture(t, { review: () => reviewAnswer() + diff(quote) });
  server.setDirection([{ stageId: 's1', produce: '환불 안내 문구', decider: { userId: 1 }, done: '문구 확정', quotes: [], certainty: 'guess', since: 1 }], { by: 1 });
  const asked = server.humanPost(2, '결정은 디자인 팀이 할까요?').messages[0]; // a proposal (ends in a question): tentative
  quote = '결정은 디자인 팀이 할까요';
  const r1 = await kim.orch.flowReview(1, [asked.id]); await settle(kim);
  assert.equal(r1.status, 'shown');
  assert.deepEqual(kim.state().review.directionDiff.map((d) => d.certainty), ['guess'], 'a proposal is tentative');
  const e1 = kim.disk.logs.readLog(1).find((e) => e.id === r1.logId);
  assert.ok(!e1.sourceTexts.some((x) => x.url === `message:${asked.id}`), 'no stored ground from a proposal');
  const said = server.humanPost(2, '결정은 디자인 팀이 해요.').messages[0];
  quote = '결정은 디자인 팀이 해요';
  const r2 = await kim.orch.flowReview(1, [said.id]); await settle(kim);
  assert.deepEqual(kim.state().review.directionDiff.map((d) => d.certainty), ['sure'], 'a plain message grounds it');
  const e2 = kim.disk.logs.readLog(1).find((e) => e.id === r2.logId);
  assert.ok(e2.sourceTexts.some((x) => x.url === `message:${said.id}` && x.text.includes('결정은 디자인 팀이 해요')));
});

test('tooling: a review run reaches the runners (and so the dev prompt tap) with purpose review, not brief', async (t) => {
  const { server, kim } = await fixture(t);
  const seen = [];
  for (const k of ['claude', 'codex']) {
    const run = kim.orch.runners[k];
    kim.orch.runners[k] = async (o) => { seen.push({ purpose: o.purpose, roomId: o.roomId, review: isReview(o) }); return run(o); };
  }
  const m1 = server.humanPost(2, '환불은 앱에서만 받아요.').messages[0];
  await kim.orch.flowReview(1, [m1.id]); await settle(kim);
  const runs = seen.filter((x) => x.review);
  assert.equal(runs.length, 1);
  assert.deepEqual(runs[0], { purpose: 'review', roomId: 1, review: true });
  assert.ok(seen.filter((x) => !x.review).every((x) => x.purpose !== 'review'), 'other runs keep their own purpose');
});

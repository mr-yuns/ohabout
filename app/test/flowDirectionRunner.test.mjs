// Channel direction in the runner (piece 1, task 5): the brief run drafts it, only a person's click posts or answers it,
// a later member's brief compares against it, and the agreed signal fires once per rev. Real orchestrator + FlowRunner, fake server and AI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BRIEF, FakeServer, fakeMyStyle, isBrief, settle, sleep, startApp } from './support/flowHarness.mjs';
import { addItems } from '../core/myStyle.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const json = (value) => '\n```json\n' + JSON.stringify(value) + '\n```';
const STAGES = () => [{ id: 's1', label: '기획', roles: ['기획'] }, { id: 's2', label: '디자인', roles: ['디자인'] }];
const KIM = { id: 1, name: '김기획', email: 'kim@test.local' };
const PARK = { id: 2, name: '박디자인', email: 'park@test.local' };
const GUIDE = '주문을 취소하면 환불 안내를 보여 준다. 시안은 디자인이 고른다.';
const SUMMARY = { goal: '환불 안내를 보여 준다', scope: [{ text: '취소 화면', src: ['S1'] }], decided: [], open: [] };
const DRAFT = { rows: [
  { stageId: 's1', produce: '환불 안내 문구', decider: '기획', done: '문구 확정', quotes: [{ src: 'guide', text: '주문을 취소하면 환불 안내를 보여 준다' }], certainty: 'sure' },
  { stageId: 's2', produce: '안내 화면 시안', decider: '디자인', done: '시안 선택', quotes: [{ src: 'guide', text: '지침에 없는 지어낸 문장' }], certainty: 'sure' },
] };
// A posted direction (rows as the app seals them: checked quotes, since).
const POSTED = () => [
  { stageId: 's1', produce: '환불 안내 문구', decider: { role: '기획' }, done: '문구 확정', quotes: [{ src: 'guide', text: '주문을 취소하면 환불 안내를 보여 준다' }], certainty: 'sure', since: 1 },
  { stageId: 's2', produce: '안내 화면 시안', decider: { role: '디자인' }, done: '시안 선택', quotes: [], certainty: 'guess', since: 1 },
];
const PLAN = '[판단] 있음 — 지침의 미완료 문구\n[할 일]\n- 환불 안내 문구 | 지침 | 문구 1개\n[질문] 없음';
const briefWith = (extra) => () => BRIEF + json({ sources: [{ id: 'S1', status: 'read' }], summary: SUMMARY, ...extra });
const plans = (app) => app.calls.filter((c) => !isBrief(c) && c.mode !== 'summary');
const briefs = (app) => app.calls.filter(isBrief);
const puts = (server) => server.requests.filter((r) => r.method === 'PUT' && r.path === '/api/rooms/1/direction');
const answerPosts = (server) => server.requests.filter((r) => r.method === 'POST' && r.path === '/api/rooms/1/direction/answers');

function fixture(t, { members = [{ userId: 1, name: KIM.name, role: '기획' }, { userId: 2, name: PARK.name, role: '디자인' }], brief = briefWith({ direction: DRAFT }), flow = false, ai = null } = {}) {
  const server = new FakeServer({ stages: STAGES(), guide: GUIDE, flow, members });
  const make = (user, b = brief) => {
    const app = startApp(server, user, { ai: ai || (async (call) => (isBrief(call) ? b(call) : PLAN)) });
    t.after(() => app.orch.stop());
    return app;
  };
  return { server, make };
}

test('first turn: one brief run produces the draft; no extra AI call', async (t) => {
  const { server, make } = fixture(t);
  const kim = make(KIM);
  await kim.orch.flowPlan(1); await settle(kim);
  assert.equal(briefs(kim).length, 1);
  assert.equal(kim.calls.length, 1, 'the draft comes from the same brief run');
  assert.match(briefs(kim)[0].prompt, /direction\.rows/);
  const s = kim.state();
  assert.deepEqual([s.brief.confirm, s.direction.rev, s.direction.status, s.direction.mine], ['wait', 0, null, null]);
  assert.ok(kim.reviews.some((r) => r.kind === 'brief'));
  const rows = s.direction.draft.rows;
  assert.deepEqual(rows.map((r) => [r.stageId, r.quotes.length, r.certainty]), [['s1', 1, 'sure'], ['s2', 0, 'guess']], 'a quote not in the source is dropped');
  assert.deepEqual(rows[0].decider, { role: '기획' });
  assert.equal(s.brief.draft.rows.length, 2);
  assert.equal(s.brief.solo, false);
  const entry = kim.disk.logs.readLog(1).find((e) => e.type === 'brief');
  assert.equal(entry.direction.rows.length, 2, 'the draft stays in the private log');
  assert.equal(puts(server).length, 0);
  assert.equal(server.room.directionRev, 0);
});

test('no click → server gets zero PUT and zero answers, even after 10× planTurnMs', async (t) => {
  const { server, make } = fixture(t, { flow: true });
  const kim = make(KIM);
  const park = make(PARK);
  await Promise.all([kim.orch.sync(), park.orch.sync()]);
  await settle(kim, park);
  await sleep(60 * 10);
  await settle(kim, park);
  assert.equal(briefs(kim).length, 1);
  assert.ok(kim.state().direction.draft, 'the draft waits for a click');
  assert.equal(puts(server).length, 0);
  assert.equal(answerPosts(server).length, 0);
  assert.deepEqual([server.room.directionRev, server.directionAnswers.length], [0, 0]);
});

test('post click → PUT baseRev 0 + poster agree-all, then plan', async (t) => {
  const { server, make } = fixture(t);
  const kim = make(KIM);
  await kim.orch.flowPlan(1); await settle(kim);
  assert.equal(plans(kim).length, 0, 'the draft waits before planning');
  const draftId = kim.state().direction.draft.id;
  const r = await kim.orch.flowDirectionPost(1, draftId); await settle(kim);
  assert.ok('incoming' in r, 'a flow state comes back');
  assert.deepEqual(server.directionPuts.map((p) => p.baseRev), [0]);
  const sealed = server.directionPuts[0].direction;
  assert.deepEqual(sealed.rows.map((x) => x.since), [1, 1]);
  assert.equal(sealed.solo, false);
  assert.deepEqual(server.directionAnswers.map((a) => [a.userId, a.rev, a.rows]), [[1, 1, { s1: 'agree', s2: 'agree' }]]);
  assert.equal(plans(kim).length, 1);
  const s = kim.state();
  assert.deepEqual([s.brief.confirm, s.direction.rev, s.direction.status, s.direction.mine, s.direction.draft], ['ok', 1, 'proposed', 'agreed', null]);
  await assert.rejects(kim.orch.flowDirectionPost(1, draftId), (e) => e.code === 'direction_stale', 'a posted draft cannot be posted twice');
  assert.equal(puts(server).length, 1);
});

test('solo: one confirm click → PUT solo + agree-all + plan; IPC calls === 1', async (t) => {
  const { server, make } = fixture(t, { members: [{ userId: 1, name: KIM.name, role: '기획' }] });
  const kim = make(KIM);
  const signals = [];
  kim.orch.on('directionAgreed', (roomId, info) => signals.push(info));
  await kim.orch.flowPlan(1); await settle(kim);
  const s = kim.state();
  assert.deepEqual([s.brief.solo, s.brief.confirm, s.direction.draft.solo], [true, 'wait', true]);
  const before = server.requests.length;
  await kim.orch.flowAnswerBrief(1, 'confirm', s.brief.id); // the one click
  await settle(kim);
  const sent = server.requests.slice(before);
  assert.equal(sent.filter((x) => x.method === 'PUT').length, 1);
  assert.equal(sent.filter((x) => x.path === '/api/rooms/1/direction/answers').length, 1);
  assert.deepEqual([server.room.directionRev, server.room.direction.solo], [1, true]);
  assert.deepEqual(server.directionAnswers.map((a) => a.rows), [{ s1: 'agree', s2: 'agree' }]);
  assert.equal(plans(kim).length, 1);
  assert.deepEqual([kim.state().direction.status, kim.state().brief.confirm], ['solo', 'ok']);
  assert.deepEqual(signals, [{ rev: 1, rows: [{ stage: 0, produce: '환불 안내 문구', deciderRole: '기획', done: '문구 확정' }, { stage: 1, produce: '안내 화면 시안', deciderRole: '디자인', done: '시안 선택' }] }], 'a solo direction counts as agreed once (piece 4 learns from it)');
  await kim.orch.flow.checkOnce(1); await settle(kim);
  assert.equal(signals.length, 1, 'once per rev');
});

test('solo confirm after someone else posted: the draft is dropped and the plan goes on with the posted direction', async (t) => {
  // The posted direction is already known (event) → the confirm skips the draft.
  const { server, make } = fixture(t, { members: [{ userId: 1, name: KIM.name, role: '기획' }] });
  const kim = make(KIM);
  await kim.orch.flowPlan(1); await settle(kim);
  server.setDirection(POSTED(), { by: 1 });
  await settle(kim);
  assert.equal(kim.state().direction.draft, null, 'the posted version is shown, not the old draft');
  await kim.orch.flowAnswerBrief(1, 'confirm', kim.state().brief.id); await settle(kim);
  assert.deepEqual([kim.state().brief.confirm, plans(kim).length, server.directionPuts.length, server.directionAnswers.length], ['ok', 1, 0, 0]);
  assert.match(plans(kim)[0].prompt, /환불 안내 문구/, 'the plan reads the posted direction');
  // The PUT itself loses (409) → no error, the draft is dropped, the plan goes on; nothing is written.
  const other = fixture(t, { members: [{ userId: 1, name: KIM.name, role: '기획' }] });
  const kim2 = other.make(KIM);
  await kim2.orch.flowPlan(1); await settle(kim2);
  const handle = other.server.handle.bind(other.server);
  other.server.handle = (user, method, path, b) => {
    if (method === 'PUT' && path === '/api/rooms/1/direction' && !other.server.room.directionRev) {
      Object.assign(other.server.room, { direction: { rev: 1, basis: null, rows: POSTED(), ai: true, solo: true, by: 1 }, directionRev: 1, directionBy: 1 }); // posted from another device a moment earlier
    }
    return handle(user, method, path, b);
  };
  await kim2.orch.flowAnswerBrief(1, 'confirm', kim2.state().brief.id); await settle(kim2);
  assert.deepEqual([kim2.state().brief.confirm, plans(kim2).length, other.server.directionPuts.length, other.server.directionAnswers.length], ['ok', 1, 0, 0]);
  assert.equal(kim2.disk.logs.readLog(1).find((e) => e.type === 'brief').directionDropped, true);
  assert.deepEqual([kim2.state().direction.draft, kim2.state().direction.rev], [null, 1]);
});

test('second member: brief carries direction, diff [] → no confirm wait; diff non-empty → wait with diff', async (t) => {
  for (const [diff, waits] of [[[], false], [[{ stageId: 's2', field: 'done', says: '시안은 디자인이 고른다', quote: '시안은 디자인이 고른다' }, { stageId: 's2', field: 'produce', says: '지어낸 것', quote: '원문에 없는 인용' }], true]]) {
    const { server, make } = fixture(t, { brief: briefWith({ direction: { diff } }) });
    server.setDirection(POSTED(), { by: 1 });
    server.room.stage = 's2';
    const park = make(PARK);
    await park.orch.flowPlan(1); await settle(park);
    assert.equal(briefs(park).length, 1);
    const prompt = briefs(park)[0].prompt;
    assert.match(prompt, /방향을 다시 만들지 않습니다/);
    assert.ok(!prompt.includes('direction.rows'), 'no new draft when a direction exists');
    const s = park.state();
    assert.equal(s.direction.draft, null);
    if (!waits) {
      assert.equal(s.brief.confirm, 'ok', 'nothing differs: no confirm wait');
      assert.deepEqual(s.brief.diff, []);
      assert.equal(plans(park).length, 1);
    } else {
      assert.equal(s.brief.confirm, 'wait');
      assert.equal(plans(park).length, 0);
      assert.deepEqual(s.brief.diff.map((d) => [d.field, d.quote, d.certainty]), [['done', '시안은 디자인이 고른다', 'sure'], ['produce', '', 'guess']], 'unverified diff quotes are cleared');
      assert.deepEqual(s.direction.diff, s.brief.diff);
    }
    assert.equal(puts(server).length, 0);
    assert.equal(server.room.planRevision, 0);
  }
});

test('direction JSON missing → today\'s confirm wait', async (t) => {
  const { server, make } = fixture(t, { brief: briefWith({}) });
  const kim = make(KIM);
  await kim.orch.flowPlan(1); await settle(kim);
  const s = kim.state();
  assert.deepEqual([s.brief.confirm, s.direction.draft, s.brief.draft], ['wait', null, undefined]);
  assert.equal(plans(kim).length, 0);
  // A direction exists but the answer has no diff: same as today (summary → wait).
  const other = fixture(t, { brief: briefWith({}) });
  other.server.setDirection(POSTED(), { by: 1 });
  const kim2 = other.make(KIM);
  await kim2.orch.flowPlan(1); await settle(kim2);
  assert.deepEqual([kim2.state().brief.confirm, kim2.state().brief.diff], ['wait', null]);
  assert.equal(puts(server).length + puts(other.server).length, 0);
});

test('an old server sends direction.changed (whole room): the runner still takes it', async (t) => {
  const { server, make } = fixture(t);
  const kim = make(KIM);
  const park = make(PARK);
  await kim.orch.flowPlan(1); await settle(kim, park);
  const send = server.broadcast.bind(server);
  server.broadcast = (event, data) => send(event === 'direction.updated' ? 'direction.changed' : event, data);
  const seen = [];
  const on = park.orch.flow.directionChanged.bind(park.orch.flow);
  park.orch.flow.directionChanged = (roomId, data, opt) => { if (opt?.event) seen.push(data?.room?.directionRev); return on(roomId, data, opt); };
  await kim.orch.flowDirectionPost(1, kim.state().direction.draft.id); await settle(kim, park);
  assert.ok(seen.length > 0 && seen.every((rev) => rev === 1), JSON.stringify(seen));
});

test('two drafts race → the loser sees the posted version; the old draft cannot be posted over it', async (t) => {
  const { server, make } = fixture(t, { members: [{ userId: 1, name: KIM.name, role: '기획' }, { userId: 2, name: PARK.name, role: '기획' }] });
  const kim = make(KIM);
  const park = make(PARK);
  await kim.orch.flowPlan(1); await park.orch.flowPlan(1); await settle(kim, park);
  const kd = kim.state().direction.draft.id;
  const pd = park.state().direction.draft.id;
  // The PUT loses (409): the winner posted a moment before, and the event has not arrived yet.
  const send = server.broadcast.bind(server);
  let held = true;
  server.broadcast = (event, data) => (held && event === 'direction.updated' ? null : send(event, data));
  await kim.orch.flowDirectionPost(1, kd);
  const lost = await park.orch.flowDirectionPost(1, pd);
  assert.equal(lost.stale, true);
  assert.deepEqual([lost.current.rev, lost.current.direction.by], [1, 1]);
  held = false;
  await settle(kim, park);
  assert.equal(puts(server).length, 2);
  assert.deepEqual([server.room.directionRev, server.room.directionBy, server.directionPuts.length], [1, 1, 1], 'no overwrite');
  assert.deepEqual(server.directionAnswers.map((a) => a.userId), [1], 'the loser did not answer');
  // The card now shows the posted version, not the old draft; the brief keeps its own confirm.
  const s = park.state();
  assert.deepEqual([s.direction.rev, s.direction.draft, s.brief.draft, s.brief.confirm], [1, null, undefined, 'wait']);
  await assert.rejects(park.orch.flowDirectionPropose(1, pd, 1), (e) => e.code === 'direction_stale', 'an old draft needs an explicit revise first');
  await assert.rejects(park.orch.flowDirectionPost(1, pd), (e) => e.code === 'direction_stale');
  assert.equal(puts(server).length, 2);
  await park.orch.flowAnswerBrief(1, 'confirm', s.brief.id); await settle(kim, park);
  assert.deepEqual([puts(server).length, plans(park).length, park.state().brief.confirm], [2, 1, 'ok']);
});

test('a draft made alone follows the members now: solo → two shows [채널에 올리기], two → solo shows the one confirm', async (t) => {
  const { server, make } = fixture(t, { members: [{ userId: 1, name: KIM.name, role: '기획' }] });
  const kim = make(KIM);
  await kim.orch.flowPlan(1); await settle(kim);
  assert.deepEqual([kim.state().direction.draft.solo, kim.state().brief.solo], [true, true]);
  server.members.push({ userId: 2, name: PARK.name, role: '디자인' });
  await kim.orch.flow.checkOnce(1); await settle(kim);
  assert.deepEqual([kim.state().direction.draft.solo, kim.state().brief.solo], [undefined, false], 'two people: the draft is postable');
  const other = fixture(t);
  const kim2 = other.make(KIM);
  await kim2.orch.flowPlan(1); await settle(kim2);
  assert.deepEqual([kim2.state().direction.draft.solo, kim2.state().brief.solo], [undefined, false]);
  other.server.members.splice(1);
  await kim2.orch.flow.checkOnce(1); await settle(kim2);
  assert.deepEqual([kim2.state().direction.draft.solo, kim2.state().brief.solo], [true, true], 'alone now: only the confirm card offers it');
});

test('locked direction → no draft, no PUT', async (t) => {
  const { server, make } = fixture(t);
  Object.assign(server.room, { directionRev: 1, direction: null, directionLocked: 'waiting', directionBy: 2 });
  const kim = make(KIM);
  await kim.orch.flowPlan(1); await settle(kim);
  const prompt = briefs(kim)[0].prompt;
  assert.ok(!prompt.includes('direction.rows') && !prompt.includes('방향을 다시 만들지 않습니다'));
  const s = kim.state();
  assert.deepEqual([s.direction.locked, s.direction.draft, s.brief.confirm], ['waiting', null, 'wait']);
  assert.equal(kim.disk.logs.readLog(1).find((e) => e.type === 'brief').direction, undefined);
  await assert.rejects(kim.orch.flowDirectionPost(1, s.brief.id));
  assert.equal(puts(server).length, 0);
});

test('AI revise with a fabricated quote → quote dropped, row guess', async (t) => {
  let asked = '';
  const { server, make } = fixture(t, {
    ai: async (call) => {
      if (isBrief(call)) return BRIEF;
      if (call.mode === 'summary') { asked = call.prompt; return json({ row: { produce: '화면 시안 2안', decider: '디자인', done: '한 안 선택', quotes: [{ src: 'guide', text: '디자인이 마음대로 정한다' }], certainty: 'sure' } }); }
      return PLAN;
    },
  });
  server.setDirection(POSTED(), { by: 1 });
  const kim = make(KIM);
  await settle(kim);
  const r = await kim.orch.flowDirectionRevise(1, 's2', null, '시안을 두 안으로 해 주세요');
  assert.ok('incoming' in r);
  assert.match(asked, /시안을 두 안으로 해 주세요/);
  let draft = kim.state().direction.draft;
  assert.deepEqual(draft.rows.map((x) => x.stageId), ['s1', 's2']);
  assert.deepEqual([draft.rows[1].produce, draft.rows[1].quotes, draft.rows[1].certainty], ['화면 시안 2안', [], 'guess']);
  assert.equal(puts(server).length, 0, 'a revision is a local draft');
  // A person's edit: no quotes, sure.
  await kim.orch.flowDirectionRevise(1, 's1', { produce: '환불 안내 문구 2종', done: '문구 확정' }, '');
  draft = kim.state().direction.draft;
  assert.deepEqual([draft.rows[0].produce, draft.rows[0].quotes, draft.rows[0].certainty], ['환불 안내 문구 2종', [], 'sure']);
  assert.equal(draft.rows[1].produce, '화면 시안 2안', 'revisions stack on the draft');
  await kim.orch.flowDirectionPropose(1, draft.id, 1); await settle(kim);
  assert.deepEqual(server.directionPuts.map((p) => p.baseRev), [1]);
  const rows = server.room.direction.rows;
  assert.deepEqual(rows.map((x) => [x.since, x.certainty]), [[2, 'sure'], [2, 'guess']]);
  assert.equal(kim.state().direction.draft, null);
  // Discard drops a draft without posting.
  await kim.orch.flowDirectionRevise(1, 's1', { produce: '다른 문구', done: '' }, '');
  assert.ok(kim.state().direction.draft);
  await kim.orch.flowDirectionDiscard(1);
  assert.equal(kim.state().direction.draft, null);
  assert.equal(puts(server).length, 1);
});

test('a revision of one row keeps the other rows\' since and quotes', async (t) => {
  const { server, make } = fixture(t, { brief: briefWith({}) });
  server.setDirection(POSTED(), { by: 2 });
  const kim = make(KIM);
  await settle(kim);
  await kim.orch.flowDirectionRevise(1, 's2', { produce: '화면 시안 3안', done: '한 안 선택' }, '');
  await kim.orch.flowDirectionPropose(1, kim.state().direction.draft.id, 1);
  const rows = server.room.direction.rows;
  assert.deepEqual(rows[0], POSTED()[0], 'an unchanged row is not re-checked and keeps since');
  assert.deepEqual([rows[1].since, rows[1].certainty], [2, 'sure']);
});

test('direction change does not re-run the brief', async (t) => {
  const { server, make } = fixture(t);
  const kim = make(KIM);
  const park = make(PARK);
  await kim.orch.flowPlan(1); await settle(kim, park);
  await kim.orch.flowDirectionPost(1, kim.state().direction.draft.id); await settle(kim, park);
  const before = briefs(kim).length;
  await park.orch.flowDirectionAnswer(1, 1, { s2: 'agree' }, ''); await settle(kim, park);
  await kim.orch.flowDirectionRevise(1, 's1', { produce: '환불 안내 문구 2종', done: '문구 확정' }, '');
  await kim.orch.flowDirectionPropose(1, kim.state().direction.draft.id, 1); await settle(kim, park);
  await kim.orch.flow.checkOnce(1); await settle(kim, park);
  assert.equal(briefs(kim).length, before);
  assert.equal(server.room.planRevision, 0, 'a direction change never bumps plan_revision');
  assert.ok(kim.state().brief, 'the brief mark is kept');
});

test('directionAgreed fires once per rev with shape only', async (t) => {
  const { server, make } = fixture(t);
  const kim = make(KIM);
  const park = make(PARK);
  const signals = { 1: [], 2: [] };
  kim.orch.on('directionAgreed', (roomId, info) => signals[1].push(info));
  park.orch.on('directionAgreed', (roomId, info) => signals[2].push(info));
  await kim.orch.flowPlan(1); await settle(kim, park);
  await kim.orch.flowDirectionPost(1, kim.state().direction.draft.id); await settle(kim, park);
  assert.deepEqual(signals[1], [], 'the poster alone is not agreement');
  assert.equal(server.directionLines.length, 0);
  const r = await park.orch.flowDirectionAnswer(1, 1, { s2: 'agree' }, ''); await settle(kim, park);
  assert.ok('incoming' in r);
  assert.equal(server.directionLines.length, 1, 'agreedNow writes the agreed line');
  for (const id of [1, 2]) {
    assert.equal(signals[id].length, 1);
    assert.deepEqual(signals[id][0], { rev: 1, rows: [{ stage: 0, produce: '환불 안내 문구', deciderRole: '기획', done: '문구 확정' }, { stage: 1, produce: '안내 화면 시안', deciderRole: '디자인', done: '시안 선택' }] });
  }
  await park.orch.flowDirectionAnswer(1, 1, { s2: 'agree' }, ''); await settle(kim, park);
  assert.deepEqual([signals[1].length, signals[2].length, server.directionLines.length], [1, 1, 1], 'once per rev');
  assert.deepEqual([kim.state().direction.status, park.state().direction.mine], ['agreed', 'agreed']);
});

test('an objection on a row I decide raises a local notice; answers need a note and never a stale rev', async (t) => {
  const { server, make } = fixture(t);
  const kim = make(KIM);
  const park = make(PARK);
  await kim.orch.flowPlan(1); await settle(kim, park);
  await kim.orch.flowDirectionPost(1, kim.state().direction.draft.id); await settle(kim, park);
  await assert.rejects(park.orch.flowDirectionAnswer(1, 1, { s1: 'object' }, ''), (e) => e.code === 'bad_direction');
  await assert.rejects(park.orch.flowDirectionAnswer(1, 1, {}, ''), (e) => e.code === 'bad_direction');
  assert.equal(answerPosts(server).length, 1, 'bad answers are not sent');
  const stale = await park.orch.flowDirectionAnswer(1, 7, { s2: 'agree' }, '');
  assert.equal(stale.stale, true);
  await park.orch.flowDirectionAnswer(1, 1, { s1: 'object' }, '범위가 달라요'); await settle(kim, park);
  assert.ok(kim.notices.some((n) => n.includes('범위가 달라요') && n.includes(PARK.name)), 'the decider hears about it');
  assert.ok(!park.notices.some((n) => n.includes('범위가 달라요')));
  assert.equal(kim.state().direction.status, 'proposed', 'only named people count for a row; the notice still reaches the decider');
});

test('an agree that completes agreement stores only the answered row, writes the line once, and a later role change does not agree for anyone', async (t) => {
  for (const n of [2, 13]) {
    const stages = Array.from({ length: n }, (_, i) => ({ id: `s${i + 1}`, label: `단계${i + 1}`, roles: [i === 1 ? '디자인' : '기획'] }));
    const server = new FakeServer({ stages, guide: GUIDE, flow: false, members: [{ userId: 1, name: KIM.name, role: '기획' }, { userId: 2, name: PARK.name, role: '디자인' }] });
    const rows = stages.slice(0, 12).map((st) => ({ stageId: st.id, produce: `${st.label} 산출물`, decider: { role: st.roles[0] }, done: '확정', quotes: [], certainty: 'guess', since: 1 }));
    server.setDirection(rows, { by: 1 });
    const kim = startApp(server, KIM, { ai: async () => PLAN });
    const park = startApp(server, PARK, { ai: async () => PLAN });
    t.after(() => { kim.orch.stop(); park.orch.stop(); });
    await settle(kim, park);
    await kim.orch.flowDirectionAnswer(1, 1, Object.fromEntries(rows.map((r) => [r.stageId, 'agree'])), ''); await settle(kim, park);
    assert.equal(server.directionLines.length, 0, `${n}: one person is not agreement`);
    await park.orch.flowDirectionAnswer(1, 1, { s2: 'agree' }, ''); await settle(kim, park);
    assert.deepEqual(server.directionAnswers.find((a) => a.userId === 2).rows, { s2: 'agree' }, `${n}: only the row park answered is stored`);
    assert.equal(server.directionLines.length, 1, `${n}: the agreed line is written once`);
    assert.equal(kim.state().direction.status, 'agreed');
    // park now also holds the 기획 role: the rows park never answered do not count as park's agreement.
    server.members.find((m) => m.userId === 2).role = '기획';
    await kim.orch.flow.checkOnce(1); await settle(kim, park);
    assert.equal(kim.state().direction.status, 'proposed', `${n}: no agreement on park's behalf`);
    assert.equal(server.directionLines.length, 1);
  }
});

test('a new rev that changes only row B keeps row A agreed and asks again only for B', async (t) => {
  const { server, make } = fixture(t);
  server.setDirection(POSTED(), { by: 1 });
  const kim = make(KIM);
  const park = make(PARK);
  await settle(kim, park);
  await kim.orch.flowDirectionAnswer(1, 1, { s1: 'agree' }, '');
  await park.orch.flowDirectionAnswer(1, 1, { s2: 'agree' }, ''); await settle(kim, park);
  assert.equal(kim.state().direction.status, 'agreed');
  server.setDirection([POSTED()[0], { ...POSTED()[1], produce: '화면 시안 3안', since: 2 }], { by: 1 });
  await settle(kim, park);
  const rowsOf = (app) => app.orch.flow.statusOf(app.orch.flow.dirs.get(1)).rows.map((r) => [r.stageId, r.status]);
  assert.deepEqual(rowsOf(kim), [['s1', 'agreed'], ['s2', 'proposed']]);
  assert.deepEqual([kim.state().direction.rev, kim.state().direction.status, kim.state().direction.mine, park.state().direction.mine], [2, 'proposed', 'agreed', 'wait']);
  // A later member reads the same from the snapshot.
  const lee = make({ id: 1, name: KIM.name, email: 'kim2@test.local' });
  await lee.orch.flow.checkOnce(1); await settle(lee);
  assert.deepEqual(rowsOf(lee), [['s1', 'agreed'], ['s2', 'proposed']]);
});

test('switching an objection back to agree clears the old reason', async (t) => {
  const { server, make } = fixture(t);
  server.setDirection(POSTED(), { by: 1 });
  const park = make(PARK);
  await settle(park);
  await park.orch.flowDirectionAnswer(1, 1, { s1: 'object', s2: 'agree' }, '범위가 달라요'); await settle(park);
  assert.equal(server.directionAnswers[0].note, '범위가 달라요');
  await park.orch.flowDirectionAnswer(1, 1, { s1: 'agree' }, ''); await settle(park);
  assert.deepEqual([server.directionAnswers[0].rows, server.directionAnswers[0].note], [{ s1: 'agree', s2: 'agree' }, ''], 'no stale reason stays on the server');
});

test('personal is [] when learning is off or no item matches', async (t) => {
  const item = (stageRole) => ({ when: { stageRole, position: 'any' }, produceKind: '문구 초안', deciderRole: '기획', doneKind: '한 안 확정' });
  const draftWith = async ({ items = null, learn = true } = {}) => {
    const { server, make } = fixture(t);
    const style = items ? fakeMyStyle(server, KIM) : null;
    if (style) {
      await style.update((doc) => addItems(doc, items, { by: 'learned', now: Date.now() }).doc);
      if (!learn) await style.edit({ op: 'learn', on: false });
    }
    const kim = style ? startApp(server, KIM, { ai: async (call) => (isBrief(call) ? briefWith({ direction: DRAFT })(call) : PLAN), myStyle: style }) : make(KIM);
    t.after(() => kim.orch.stop());
    await kim.orch.flowPlan(1); await settle(kim);
    const prompt = briefs(kim)[0].prompt;
    assert.ok(!prompt.includes('내가 예전에 정한 방식'));
    return (prompt.match(/<my_style_/g) || []).length;
  };
  assert.equal(await draftWith(), 0, 'no my-style store');
  assert.equal(await draftWith({ items: [item('기획')], learn: false }), 0, 'learning off');
  assert.equal(await draftWith({ items: [item('백엔드')] }), 0, 'no item fits any stage');
  assert.equal(await draftWith({ items: [item('기획')] }), 1, 'a fitting item with learning on is offered');
});

test('the direction IPC channel is open in main and preload', () => {
  assert.match(read('../electron/main.mjs'), /handle\('flow:direction', \(roomId, action, payload\) => \{/);
  assert.match(read('../electron/preload.cjs'), /flowDirection: \(roomId, action, payload[^)]*\) => call\('flow:direction', roomId, action, payload/);
  assert.match(read('../electron/main.mjs'), /openRoom: \(room\) => content\.openRoom\(room\)/);
});

test('I1: posting a revision keeps the poster\'s own standing objection; only changed rows and rows without one are recorded as agree', async (t) => {
  // s1 and s3 need both people, s2 only the poster (기획). Park agrees s1 and s3; Kim objects to s3, then edits s2 and posts.
  const stages = [{ id: 's1', label: '기획', roles: ['기획', '디자인'] }, { id: 's2', label: '정리', roles: ['기획'] }, { id: 's3', label: '검토', roles: ['기획', '디자인'] }];
  const rows = [
    { stageId: 's1', produce: '환불 안내 문구', decider: { role: '기획' }, done: '문구 확정', quotes: [], certainty: 'guess', since: 1 },
    { stageId: 's2', produce: '정리 문서', decider: { role: '기획' }, done: '문서 확정', quotes: [], certainty: 'guess', since: 1 },
    { stageId: 's3', produce: '검토 결과', decider: { role: '디자인' }, done: '검토 끝', quotes: [], certainty: 'guess', since: 1 },
  ];
  const server = new FakeServer({ stages, guide: GUIDE, flow: false, members: [{ userId: 1, name: KIM.name, role: '기획' }, { userId: 2, name: PARK.name, role: '디자인' }] });
  server.setDirection(rows, { by: 2 });
  const make = (user) => { const app = startApp(server, user, { ai: async (call) => (isBrief(call) ? BRIEF : PLAN) }); t.after(() => app.orch.stop()); return app; };
  const kim = make(KIM);
  const park = make(PARK);
  await settle(kim, park);
  await park.orch.flowDirectionAnswer(1, 1, { s1: 'agree', s3: 'agree' }, ''); await settle(kim, park);
  await kim.orch.flowDirectionAnswer(1, 1, { s1: 'agree', s2: 'agree', s3: 'object' }, '검토 기준이 빠졌어요'); await settle(kim, park);
  await kim.orch.flowDirectionRevise(1, 's2', { produce: '정리 문서 2종', done: '문서 확정' }, '');
  await kim.orch.flowDirectionPropose(1, kim.state().direction.draft.id, 1); await settle(kim, park);
  assert.equal(server.room.directionRev, 2);
  assert.deepEqual(server.room.direction.rows.map((r) => r.since), [1, 2, 1], 'only s2 changed');
  assert.deepEqual(server.directionAnswers.filter((a) => a.userId === 1 && a.rev === 2).map((a) => a.rows), [{ s1: 'agree', s2: 'agree' }], 'row 3 is never recorded as the poster\'s agree');
  assert.equal(server.directionLines.length, 0, 'no "everyone agreed" line');
  assert.equal(kim.state().direction.status, 'split', 'the objection on row 3 still stands');
  assert.equal(park.state().direction.status, 'split');
});

test('M3: after a 409 the cached answers are not trusted; agreedNow is worked out on a fresh read', async (t) => {
  // s1 needs only Kim (기획); s2 needs both. Park agreed s2 on rev 1, then (events held from Kim) revises s1 to rev 2 and objects to s2.
  const stages = [{ id: 's1', label: '기획', roles: ['기획'] }, { id: 's2', label: '디자인', roles: ['기획', '디자인'] }];
  const rows = [
    { stageId: 's1', produce: '환불 안내 문구', decider: { role: '기획' }, done: '문구 확정', quotes: [], certainty: 'guess', since: 1 },
    { stageId: 's2', produce: '안내 화면 시안', decider: { role: '디자인' }, done: '시안 선택', quotes: [], certainty: 'guess', since: 1 },
  ];
  const server = new FakeServer({ stages, guide: GUIDE, flow: false, members: [{ userId: 1, name: KIM.name, role: '기획' }, { userId: 2, name: PARK.name, role: '디자인' }] });
  server.setDirection(rows, { by: 1 });
  const make = (user) => { const app = startApp(server, user, { ai: async (call) => (isBrief(call) ? BRIEF : PLAN) }); t.after(() => app.orch.stop()); return app; };
  const kim = make(KIM);
  const park = make(PARK);
  await settle(kim, park);
  await park.orch.flowDirectionAnswer(1, 1, { s2: 'agree' }, ''); await settle(kim, park);
  await kim.orch.flowDirectionAnswer(1, 1, { s1: 'agree' }, ''); await settle(kim, park); // Kim's cache now holds rev 1 with its members and answers
  const send = server.broadcast.bind(server);
  let held = true;
  server.broadcast = (event, data) => (held ? null : send(event, data)); // nothing reaches Kim meanwhile
  await park.orch.flowDirectionRevise(1, 's1', { produce: '환불 안내 문구 2종', done: '문구 확정' }, '');
  await park.orch.flowDirectionPropose(1, park.state().direction.draft.id, 1);
  await park.orch.flowDirectionAnswer(1, 2, { s2: 'object' }, '시안이 하나 더 필요해요');
  const bodies = [];
  const handle = server.handle.bind(server);
  server.handle = (user, method, path, b) => { if (method === 'POST' && path === '/api/rooms/1/direction/answers') bodies.push({ userId: user.id, b }); return handle(user, method, path, b); };
  const lost = await kim.orch.flowDirectionAnswer(1, 1, { s2: 'agree' }, '');
  assert.equal(lost.stale, true, 'Kim answered the old rev: 409');
  await kim.orch.flowDirectionAnswer(1, 2, { s1: 'agree', s2: 'agree' }, '');
  const last = bodies.at(-1);
  assert.deepEqual([last.userId, last.b.rev], [1, 2]);
  assert.equal(last.b.agreedNow, undefined, 'Park still objects to s2 on rev 2: not agreed now');
  assert.equal(server.directionLines.length, 0, 'no "everyone agreed" line from the stale cache');
  held = false;
  await settle(kim, park);
  assert.equal(kim.state().direction.status, 'split');
});

test('M4: a person\'s own row edit drops a kind or doneKind the edit made stale', async (t) => {
  const { server, make } = fixture(t, { brief: briefWith({}) });
  server.setDirection(POSTED().map((r) => ({ ...r, kind: '안내 문구', doneKind: '문구 확정' })), { by: 2 });
  const kim = make(KIM);
  await settle(kim);
  await kim.orch.flowDirectionRevise(1, 's1', { produce: '환불 안내 화면', done: '문구 확정' }, '');
  let row = kim.state().direction.draft.rows.find((r) => r.stageId === 's1');
  assert.equal(row.kind, undefined, 'produce changed: the old kind no longer describes it');
  assert.equal(row.doneKind, '문구 확정', 'done unchanged: its kind still fits');
  await kim.orch.flowDirectionRevise(1, 's2', { produce: '안내 화면 시안', done: '두 안 중 선택' }, '');
  row = kim.state().direction.draft.rows.find((r) => r.stageId === 's2');
  assert.deepEqual([row.kind, row.doneKind], ['안내 문구', undefined]);
  await kim.orch.flowDirectionPropose(1, kim.state().direction.draft.id, 1); await settle(kim);
  const sealed = server.room.direction.rows;
  assert.deepEqual(sealed.map((r) => [r.kind, r.doneKind]), [[undefined, '문구 확정'], ['안내 문구', undefined]], 'the posted direction carries no stale kind');
});

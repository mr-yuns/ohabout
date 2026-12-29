// "My style" in the runner (piece 4, task 6): learn only from my own agreed rows after an agreement, ask once on this Mac, and apply saved
// items only to my own first direction draft and my own AI redo of a row. Real orchestrator + FlowRunner + MyStyle, fake server and AI.
// Made-up names and texts only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BRIEF, FakeSealed, FakeServer, fakeMyStyle, isBrief, settle, sleep, startApp, until } from './support/flowHarness.mjs';
import { addItems } from '../core/myStyle.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const json = (value) => '\n```json\n' + JSON.stringify(value) + '\n```';
const STAGES = () => [{ id: 's1', label: '기획', roles: ['기획'] }, { id: 's2', label: '디자인', roles: ['디자인'] }];
const KIM = { id: 1, name: '김기획', email: 'kim@test.local' };
const PARK = { id: 2, name: '박디자인', email: 'park@test.local' };
const CHOI = { id: 4, name: '최시안', email: 'choi@test.local' };
const LEE = { id: 3, name: '이개발', email: 'lee@test.local' }; // another account on the same Mac
const TWO = (other = PARK) => [{ userId: 1, name: KIM.name, role: '기획' }, { userId: other.id, name: other.name, role: '디자인' }];
const GUIDE = '주문을 취소하면 환불 안내를 보여 준다. 시안은 디자인이 고른다.';
const SUMMARY = { goal: '환불 안내를 보여 준다', scope: [{ text: '취소 화면', src: ['S1'] }], decided: [], open: [] };
const PLAN = '[판단] 있음 — 지침의 미완료 문구\n[할 일]\n- 환불 안내 문구 | 지침 | 문구 1개\n[질문] 없음';
const DONE = '[상태] 완료\n[결과] 문구를 정했어요.\n[질문] 없음\n[메모] 고친 파일 없음';
// A posted direction with row kinds (as the app seals them).
const ROWS = () => [
  { stageId: 's1', produce: '환불 안내 문구', kind: '문구 초안', decider: { role: '기획' }, done: '문구 확정', doneKind: '한 안 확정', quotes: [], certainty: 'guess', since: 1 },
  { stageId: 's2', produce: '안내 화면 시안', kind: '화면 시안', decider: { role: '디자인' }, done: '시안 선택', doneKind: '한 안 선택', quotes: [], certainty: 'guess', since: 1 },
];
const ITEM_S1 = { when: { stageRole: '기획', position: 'first' }, produceKind: '문구 초안', deciderRole: '기획', doneKind: '한 안 확정' };
const ITEM_S2 = { when: { stageRole: '디자인', position: 'last' }, produceKind: '화면 시안', deciderRole: '디자인', doneKind: '한 안 선택' };
const FENCE = /<my_style_/g;
const fences = (text) => (String(text || '').match(FENCE) || []).length;
const briefs = (app) => app.calls.filter(isBrief);
const isRevise = (call) => String(call?.prompt || '').startsWith('Rewrite one row of this channel');
// style ids the my_style block offered, by stage
const offered = (prompt) => Object.fromEntries([...String(prompt).matchAll(/^- (s\d) · [^\n]* · style: ([A-Za-z0-9_-]+)$/gm)].map((m) => [m[1], m[2]]));

// The brief answer: a draft whose rows say which style they followed (style ids read from the prompt; 'fake' stands for a made-up id).
const draftAnswer = ({ s1 = null, s2 = null } = {}) => (call) => {
  const ids = offered(call.prompt);
  const pick = (v, stage) => (v === 'mine' ? ids[stage] || '' : v || undefined);
  return BRIEF + json({ sources: [{ id: 'S1', status: 'read' }], summary: SUMMARY, direction: { rows: [
    { stageId: 's1', produce: '환불 안내 문구', kind: '문구 초안', decider: '기획', done: '문구 확정', doneKind: '한 안 확정', quotes: [], certainty: 'guess', ...(pick(s1, 's1') ? { style: pick(s1, 's1') } : {}) },
    { stageId: 's2', produce: '안내 화면 시안', kind: '화면 시안', decider: '디자인', done: '시안 선택', doneKind: '한 안 선택', quotes: [], certainty: 'habit', ...(pick(s2, 's2') ? { style: pick(s2, 's2') } : {}) },
  ] } });
};
const script = ({ brief = draftAnswer(), revise = null } = {}) => async (call) => {
  if (isBrief(call)) return brief(call);
  if (isRevise(call)) return revise ? revise(call) : json({ row: { produce: '다시 쓴 줄', decider: '디자인', done: '시안 선택', quotes: [], certainty: 'guess' } });
  if (call.mode === 'chat') return DONE;
  return PLAN;
};

// One server's per-person sealed table, shared by every channel of a test; each person's "my style" is one MyStyle on their Mac.
function account(t) {
  const sealed = new FakeSealed();
  const home = new FakeServer({ stages: STAGES(), members: TWO(), sealed, roomId: 99 });
  const style = (user) => fakeMyStyle(home, user);
  return { sealed, home, style, kimPuts: () => sealed.puts.filter((p) => p.userId === KIM.id).length };
}
function channel(t, acc, { roomId, members = TWO(), flow = false, guide = GUIDE, ai = script(), stages = STAGES() }) {
  const server = new FakeServer({ stages, guide, flow, members, roomId, sealed: acc.sealed });
  const make = (user, myStyle = null, a = ai) => {
    const app = startApp(server, user, { ai: a, ...(myStyle ? { myStyle } : {}) });
    t.after(() => app.orch.stop());
    return app;
  };
  return { server, make };
}
// Park posts ROWS; Kim agrees to both rows (his click), Park to his own row → agreed.
async function agreeIn(t, acc, roomId, kimStyle, { rows = ROWS(), kimAnswers = { s1: 'agree', s2: 'agree' }, parkAnswers = { s2: 'agree' }, stages } = {}) {
  const { server, make } = channel(t, acc, { roomId, ...(stages ? { stages } : {}) });
  server.setDirection(rows, { by: PARK.id });
  const kim = make(KIM, kimStyle);
  const park = make(PARK);
  await settle(kim, park);
  await Promise.all([kim.orch.flow.checkOnce(roomId), park.orch.flow.checkOnce(roomId)]); await settle(kim, park); // both know the members
  if (kimAnswers) await kim.orch.flowDirectionAnswer(roomId, server.room.directionRev, kimAnswers, '');
  if (parkAnswers) await park.orch.flowDirectionAnswer(roomId, server.room.directionRev, parkAnswers, '');
  await settle(kim, park);
  return { server, kim, park, make };
}
// Saved items, as after an approve click on an earlier ask.
async function saved(style, items = [ITEM_S1, ITEM_S2]) {
  await style.update((doc) => addItems(doc, items, { by: 'learned', now: Date.now() }).doc);
  return Object.fromEntries(style.activeItems().map((x) => [x.when.stageRole, x.id]));
}

test('channel1 agree + channel2 agree (distinct rooms) → ask in room 2 state only; zero style:mine PUT before a click', async (t) => {
  const acc = account(t);
  const kimStyle = acc.style(KIM);
  assert.equal(kimStyle.known, false, 'a cold store: the runner loads it before the first count');
  const one = await agreeIn(t, acc, 1, kimStyle);
  assert.deepEqual(kimStyle.observed.map((o) => [o.roomId, o.rev, o.rows.length]), [[1, 1, 2]], 'the first agreement is counted (not dropped on a cold store)');
  assert.equal(one.kim.state().myStyle.ask, null);
  const two = await agreeIn(t, acc, 2, kimStyle);
  const s = two.kim.state().myStyle;
  assert.equal(s.asked, true);
  assert.deepEqual(s.ask.rows.map((r) => r.item.produceKind).sort(), ['문구 초안', '화면 시안']);
  assert.deepEqual(Object.keys(s.ask).sort(), ['id', 'rows'], 'no room, rev or context on the screen');
  assert.deepEqual([s.applied, s.muted], [[], 0]);
  assert.equal(one.kim.state().myStyle.ask, null, 'the ask is in room 2 only');
  assert.equal(one.kim.state().myStyle.asked, false);
  assert.equal(two.park.state().myStyle, null, 'another member has no my-style state');
  assert.ok(two.kim.flows.some((f) => f.myStyle?.ask?.id === s.ask.id), 'the flow state with the ask went to the screen');
  assert.equal(acc.kimPuts(), 0, 'no style:mine PUT before a click');
  assert.equal(acc.sealed.puts.length, 0);
  // the dedup signature carries the ask id: the ask going away re-sends the state once
  const flow = two.kim.orch.flow;
  flow.report(2);
  const n = two.kim.flows.length;
  kimStyle.asks.delete(2);
  flow.report(2);
  assert.equal(two.kim.flows.length, n + 1);
  assert.equal(two.kim.flows.at(-1).myStyle.ask, null);
  flow.report(2);
  assert.equal(two.kim.flows.length, n + 1, 'same state → not sent again');
});

test('same room agreed at rev 1 and rev 2 → no ask', async (t) => {
  const acc = account(t);
  const kimStyle = acc.style(KIM);
  const { server, kim, park } = await agreeIn(t, acc, 1, kimStyle);
  server.setDirection([ROWS()[0], { ...ROWS()[1], produce: '안내 화면 시안 두 안', since: 2 }], { by: PARK.id });
  await settle(kim, park);
  await kim.orch.flowDirectionAnswer(1, 2, { s1: 'agree', s2: 'agree' }, '');
  await park.orch.flowDirectionAnswer(1, 2, { s2: 'agree' }, '');
  await settle(kim, park);
  assert.deepEqual(kimStyle.observed.map((o) => [o.roomId, o.rev]), [[1, 1], [1, 2]]);
  assert.equal(kim.state().myStyle.ask, null, 'one channel is one channel, however many revs');
  assert.equal(acc.kimPuts(), 0);
});

test('other member\'s agree on my row does not count; stage advance does not count', async (t) => {
  const acc = account(t);
  const kimStyle = acc.style(KIM);
  // Both stages and rows are 디자인's: Park's agree alone makes the direction agreed (the same row shapes Kim would learn); Kim never answered.
  const stages = () => [{ id: 's1', label: '기획', roles: ['디자인'] }, { id: 's2', label: '디자인', roles: ['디자인'] }];
  const parkRows = () => ROWS().map((r) => ({ ...r, decider: { role: '디자인' } }));
  const one = await agreeIn(t, acc, 1, kimStyle, { stages: stages(), rows: parkRows(), kimAnswers: null, parkAnswers: { s1: 'agree', s2: 'agree' } });
  assert.equal(one.kim.state().direction.status, 'agreed');
  const two = await agreeIn(t, acc, 2, kimStyle, { stages: stages(), rows: parkRows(), kimAnswers: null, parkAnswers: { s1: 'agree', s2: 'agree' } });
  assert.deepEqual(kimStyle.observed.map((o) => [o.roomId, o.rows.length]), [[1, 0], [2, 0]], 'Kim\'s runner heard both agreements, with no row of his to count');
  assert.equal(two.kim.state().myStyle.ask, null);
  const count = kimStyle.observed.length;
  two.server.enter('s2');
  await settle(two.kim, two.park);
  assert.equal(kimStyle.observed.length, count, 'a stage advance is not an agreement');
  assert.equal(two.kim.state().myStyle.ask, null);
  assert.equal(acc.kimPuts(), 0);
});

test('ask save → channel3 first draft brief contains exactly one <my_style_ fence; brief AI call count unchanged', async (t) => {
  const acc = account(t);
  const kimStyle = acc.style(KIM);
  await agreeIn(t, acc, 1, kimStyle);
  const two = await agreeIn(t, acc, 2, kimStyle);
  const ask = two.kim.state().myStyle.ask;
  assert.equal(acc.kimPuts(), 0);
  assert.deepEqual(await kimStyle.answer({ roomId: 2, askId: ask.id, choice: 'save', rows: ask.rows.map((r) => ({ fp: r.fp })) }), { ok: true }); // the click
  assert.equal(acc.kimPuts(), 1);
  await settle(two.kim);
  assert.equal(two.kim.state().myStyle.ask, null);
  // channel 3 (Kim + Choi): Kim's first draft carries the saved items in one fence; the same single brief run
  const three = channel(t, acc, { roomId: 3, members: TWO(CHOI), ai: script({ brief: draftAnswer({ s1: 'mine', s2: 'mine' }) }) });
  const kim = three.make(KIM, kimStyle);
  await kim.orch.flowPlan(3); await settle(kim);
  assert.equal(briefs(kim).length, 1);
  assert.equal(kim.calls.length, 1, 'no extra AI call for my style');
  assert.equal(fences(briefs(kim)[0].prompt), 1);
  assert.deepEqual(Object.keys(offered(briefs(kim)[0].prompt)).sort(), ['s1', 's2']);
  const s = kim.state();
  assert.deepEqual(s.direction.draft.rows.map((r) => r.certainty), ['habit', 'habit']);
  assert.deepEqual(s.myStyle.applied, ['s1', 's2']);
  assert.equal(acc.kimPuts(), 1, 'drafting writes nothing to style:mine');
  // the same channel without saved items is also one brief run
  const bare = channel(t, account(t), { roomId: 3, members: TWO(CHOI) });
  const kim0 = bare.make(KIM, account(t).style(KIM));
  await kim0.orch.flowPlan(3); await settle(kim0);
  assert.deepEqual([kim0.calls.length, fences(briefs(kim0)[0].prompt)], [1, 0]);
});

test('channel3 second member\'s brief, plan, work and chat prompts contain no <my_style_', async (t) => {
  const acc = account(t);
  const kimStyle = acc.style(KIM);
  const choiStyle = acc.style(CHOI);
  await saved(kimStyle);
  await saved(choiStyle);
  const three = channel(t, acc, { roomId: 3, members: TWO(CHOI), ai: script({ brief: draftAnswer({ s1: 'mine', s2: 'mine' }) }) });
  const kim = three.make(KIM, kimStyle);
  await kim.orch.flowPlan(3); await settle(kim);
  assert.equal(fences(briefs(kim)[0].prompt), 1, 'my own first draft has it');
  await kim.orch.flowDirectionPost(3, kim.state().direction.draft.id); await settle(kim); // the click
  const plan = kim.state().plans[0];
  assert.ok(plan, 'Kim\'s plan ran after the post');
  await kim.orch.resolvePlan(3, plan.id, 'approve', { items: plan.items }); await settle(kim);
  await kim.orch.flowStart(3, three.server.tasks[0].id); await settle(kim); // the [시작] click → a work (chat) run
  three.server.room.stage = 's2';
  const choi = three.make(CHOI, choiStyle, script({ brief: () => BRIEF + json({ sources: [{ id: 'S1', status: 'read' }], summary: SUMMARY, direction: { diff: [] } }) }));
  await choi.orch.flowPlan(3); await settle(choi, kim);
  assert.equal(briefs(choi).length, 1);
  assert.match(briefs(choi)[0].prompt, /방향을 다시 만들지 않습니다/, 'the second member compares against the posted direction');
  const kimOthers = kim.calls.filter((c) => c !== briefs(kim)[0]);
  assert.ok(kimOthers.some((c) => c.mode === 'chat'), 'a work (chat) run happened');
  assert.ok(choi.calls.some((c) => !isBrief(c)), 'Choi\'s plan ran');
  for (const c of [...kimOthers, ...choi.calls]) assert.equal(fences(c.prompt) + fences(c.system), 0, `no my_style in ${c.mode}`);
});

test('fabricated style id in AI answer → no habit; matching → habit; posted body has certainty habit and no style id', async (t) => {
  const acc = account(t);
  const kimStyle = acc.style(KIM);
  const ids = await saved(kimStyle);
  const ch = channel(t, acc, { roomId: 5, ai: script({ brief: draftAnswer({ s1: 'fake_id_000', s2: 'mine' }) }) });
  const kim = ch.make(KIM, kimStyle);
  await kim.orch.flowPlan(5); await settle(kim);
  const rows = kim.state().direction.draft.rows;
  assert.deepEqual(rows.map((r) => [r.stageId, r.certainty]), [['s1', 'guess'], ['s2', 'habit']]);
  assert.ok(rows.every((r) => !('style' in r)), 'the AI style ids never ride in the draft rows');
  const entry = kim.disk.logs.readLog(5).find((e) => e.type === 'brief');
  assert.ok(!JSON.stringify(entry.direction).includes('"style"'), 'nor in the stored draft');
  assert.deepEqual(kim.state().myStyle.applied, ['s2']);
  await kim.orch.flowDirectionPost(5, kim.state().direction.draft.id); await settle(kim);
  const body = JSON.stringify(ch.server.directionPuts[0].direction);
  assert.deepEqual(ch.server.directionPuts[0].direction.rows.map((r) => r.certainty), ['guess', 'habit']);
  assert.ok(!body.includes('"style"') && !body.includes(ids['디자인']) && !body.includes('fake_id_000'), 'no style id in the posted body');
});

test('solo channel with habit rows → still one confirm click; no answers without the click', async (t) => {
  const acc = account(t);
  const kimStyle = acc.style(KIM);
  await saved(kimStyle);
  const ch = channel(t, acc, { roomId: 6, members: [{ userId: 1, name: KIM.name, role: '기획' }], ai: script({ brief: draftAnswer({ s1: 'mine', s2: 'mine' }) }) });
  const kim = ch.make(KIM, kimStyle);
  await kim.orch.flowPlan(6); await settle(kim);
  await sleep(200); await settle(kim);
  const s = kim.state();
  assert.deepEqual(s.direction.draft.rows.map((r) => r.certainty), ['habit', 'habit']);
  assert.deepEqual([ch.server.directionPuts.length, ch.server.directionAnswers.length, s.brief.confirm], [0, 0, 'wait'], 'nothing is agreed without the click');
  await kim.orch.flowAnswerBrief(6, 'confirm', s.brief.id); await settle(kim); // the one click
  assert.deepEqual([ch.server.directionPuts.length, ch.server.directionAnswers.length], [1, 1]);
  assert.equal(kim.state().direction.status, 'solo');
});

test('learn off → personal [] and no observe count', async (t) => {
  const acc = account(t);
  const kimStyle = acc.style(KIM);
  await saved(kimStyle);
  await kimStyle.edit({ op: 'learn', on: false }); // the settings click
  const ch = channel(t, acc, { roomId: 7, ai: script({ brief: draftAnswer({ s1: 'mine', s2: 'mine' }) }) });
  const kim = ch.make(KIM, kimStyle);
  await kim.orch.flowPlan(7); await settle(kim);
  assert.equal(fences(briefs(kim)[0].prompt), 0);
  assert.deepEqual(kim.state().myStyle.applied, []);
  assert.ok(kim.state().direction.draft.rows.every((r) => r.certainty !== 'habit'));
  const puts = acc.kimPuts();
  await agreeIn(t, acc, 1, kimStyle);
  const two = await agreeIn(t, acc, 2, kimStyle);
  assert.equal(two.kim.state().myStyle.ask, null);
  assert.deepEqual(Object.keys(kimStyle.candidates.data?.fps || {}), [], 'nothing counted');
  assert.equal(acc.kimPuts(), puts);
});

test('reviseDirection instruction carries only that stage\'s personal', async (t) => {
  const acc = account(t);
  const kimStyle = acc.style(KIM);
  const ids = await saved(kimStyle);
  const revise = (call) => json({ row: { produce: '안내 화면 시안 두 안', kind: '화면 시안', decider: '디자인', done: '시안 선택', doneKind: '한 안 선택', quotes: [], certainty: 'guess', style: offered(call.prompt).s2 || 'none' } });
  const ch = channel(t, acc, { roomId: 8, ai: script({ revise }) });
  ch.server.setDirection(ROWS(), { by: PARK.id });
  const kim = ch.make(KIM, kimStyle);
  await settle(kim);
  await kim.orch.flowDirectionRevise(8, 's2', null, '시안을 두 안으로 해 주세요'); await settle(kim);
  const prompt = kim.calls.find(isRevise).prompt;
  assert.equal(fences(prompt), 1);
  assert.deepEqual(offered(prompt), { s2: ids['디자인'] }, 'only the redone stage');
  assert.ok(!prompt.includes(ids['기획']));
  assert.match(prompt, /"kind"/);
  assert.match(prompt, /"doneKind"/);
  const row = kim.state().direction.draft.rows.find((r) => r.stageId === 's2');
  assert.deepEqual([row.certainty, row.kind, row.doneKind, 'style' in row], ['habit', '화면 시안', '한 안 선택', false]);
  assert.equal(acc.kimPuts(), 1, 'only the setup save');
});

test('a saved item that fails styleSafe is never offered (pickPersonal gets only safe items)', async (t) => {
  const acc = account(t);
  const kimStyle = acc.style(KIM);
  const at = new Date().toISOString();
  // e.g. written by an old app on another device: a number in the kind
  await kimStyle.update((doc) => ({ ...doc, items: [...doc.items, { id: 'unsafe_item_1', v: 1, when: { stageRole: '기획', position: 'first' }, produceKind: '3안 비교', deciderRole: '기획', doneKind: '', seen: 1, by: 'edited', createdAt: at, updatedAt: at }] }));
  assert.equal(kimStyle.activeItems().length, 1, 'the stored doc holds it');
  const ch = channel(t, acc, { roomId: 9 });
  const kim = ch.make(KIM, kimStyle);
  await kim.orch.flowPlan(9); await settle(kim);
  const prompt = briefs(kim)[0].prompt;
  assert.equal(fences(prompt), 0);
  assert.ok(!prompt.includes('3안 비교'));
});

test('directionAgreed is learned from; consultAnswered is subscribed but counts nothing in this version', async (t) => {
  const acc = account(t);
  const kimStyle = acc.style(KIM);
  const ch = channel(t, acc, { roomId: 10 });
  const kim = ch.make(KIM, kimStyle);
  assert.ok(kim.orch.listenerCount('directionAgreed') >= 1);
  assert.ok(kim.orch.listenerCount('consultAnswered') >= 1);
  kim.orch.emit('consultAnswered', 10, { stageIndex: 1, deciderRole: '디자인', n: 2 });
  await settle(kim);
  assert.deepEqual(kimStyle.observed, []);
  assert.equal(acc.kimPuts(), 0);
});

test('main: styleFields refuses an unknown position; wipeLiveAccount clears the my-style counts', () => {
  const src = read('../electron/main.mjs');
  const block = /const styleFields = \(f\) => \{[\s\S]*?\n\};\n/.exec(src)?.[0];
  assert.ok(block, 'styleFields is in main.mjs');
  const refused = new Error('unknownRequest');
  const styleFields = new Function('cleanText', 'localError', 't', 'MY_STYLE_POSITIONS', `${block}\nreturn styleFields;`)(
    (v) => String(v ?? ''), () => refused, (k) => k, ['first', 'middle', 'last', 'any']);
  const f = (position) => ({ when: { stageRole: '기획', ...(position === undefined ? {} : { position }) }, produceKind: '문구 초안', deciderRole: '기획', doneKind: '한 안 확정' });
  assert.throws(() => styleFields(f('top')), (e) => e === refused);
  assert.throws(() => styleFields(f('')), (e) => e === refused);
  assert.equal(styleFields(f('last')).when.position, 'last');
  assert.ok(!('position' in styleFields(f(undefined)).when), 'no position given keeps the item\'s own');
  const wipe = /async function wipeLiveAccount\([^\n]*\) \{[\s\S]*?\n\}\n/.exec(src)?.[0] || '';
  assert.match(wipe, /wipeMyStyleLocal\(myStyle\)/); // which clears the counts (and the open ask): see the wipeMyStyleLocal test
});

test('flowBrief: the habit comment in directionDraft is Korean like the rest of the file', () => {
  const line = read('../electron/flowBrief.mjs').split('\n').find((l) => l.includes("certainty: r.certainty === 'habit' ? 'guess'"));
  assert.ok(line);
  const comment = line.slice(line.indexOf('//'));
  assert.match(comment, /[가-힣]/);
  assert.ok(!/only the app marks/.test(comment));
});

// ---------- Fix round 1: account switches and "delete my data on this Mac"

test('an account switch while the first count is still loading counts nothing into the next account (real reset path, device copy, count file)', async (t) => {
  const acc = account(t);
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-mystyle-run-'));
  const ms = fakeMyStyle(acc.home, KIM, { dir });
  // the next account on this Mac (B) already has its own device copy
  ms.signIn(LEE);
  await saved(ms, [ITEM_S1]);
  ms.reset();
  ms.signIn(KIM);
  assert.equal(ms.known, false, 'A starts cold: the first agreement waits for a load');
  const { server, make } = channel(t, acc, { roomId: 1 });
  server.setDirection(ROWS(), { by: PARK.id });
  const kim = make(KIM, ms);
  const park = make(PARK);
  await settle(kim, park);
  await Promise.all([kim.orch.flow.checkOnce(1), park.orch.flow.checkOnce(1)]); await settle(kim, park);
  let release;
  ms.gate = new Promise((r) => { release = r; });
  const calls = ms.calls;
  await kim.orch.flowDirectionAnswer(1, 1, { s1: 'agree', s2: 'agree' }, '');
  await park.orch.flowDirectionAnswer(1, 1, { s2: 'agree' }, '');
  await until(() => ms.calls > calls, 'the first load is in flight');
  // A signs out and B signs in on this Mac before that load comes back (main.mjs forgetLocal → myStyle.reset(), then orchestrator.setUser)
  ms.reset();
  kim.orch.setUser(null);
  ms.signIn(LEE);
  kim.orch.setUser({ ...LEE });
  ms.gate = null;
  release();
  await settle(kim, park);
  assert.deepEqual(ms.observed, [], "A's agreed rows are not counted into B");
  assert.equal(ms.askFor(1), null);
  assert.deepEqual(Object.keys(ms.candidates.data?.fps || {}), []);
  assert.equal(existsSync(join(dir, 'scope', String(LEE.id), 'style-candidates.bin')), false, "no count file for B from A's channel");
});

test('delete my data on this Mac drops the counts, the open ask and its context (main.mjs wipeMyStyleLocal)', async (t) => {
  const src = read('../electron/main.mjs');
  const block = /\nfunction wipeMyStyleLocal\(ms\) \{[\s\S]*?\n\}\n/.exec(src)?.[0];
  assert.ok(block, 'wipeMyStyleLocal is in main.mjs');
  assert.match(/async function wipeLiveAccount\([^\n]*\) \{[\s\S]*?\n\}\n/.exec(src)?.[0] || '', /wipeMyStyleLocal\(myStyle\)/);
  const wipe = new Function(`${block}\nreturn wipeMyStyleLocal;`)();
  const acc = account(t);
  const kimStyle = acc.style(KIM);
  await agreeIn(t, acc, 1, kimStyle);
  const two = await agreeIn(t, acc, 2, kimStyle);
  assert.ok(kimStyle.askFor(2));
  const told = [];
  kimStyle.listeners.add((roomId) => told.push(roomId));
  wipe(kimStyle);
  assert.equal(kimStyle.askFor(2), null);
  assert.equal(kimStyle.asks.size, 0, 'the ask and its safety context are gone');
  assert.deepEqual(Object.keys(kimStyle.candidates.data?.fps || {}), []);
  assert.deepEqual(told, [2], 'the channel screen is told');
  await settle(two.kim);
  assert.equal(two.kim.state().myStyle.ask, null);
  const three = await agreeIn(t, acc, 3, kimStyle);
  assert.equal(three.kim.state().myStyle.ask, null, 'counting starts from zero again');
  assert.equal(acc.kimPuts(), 0);
});

test("an account switch on this Mac drops the last account's direction drafts, agreed revs and habit marks", async (t) => {
  const acc = account(t);
  const kimStyle = acc.style(KIM);
  await saved(kimStyle);
  const revise = (call) => json({ row: { produce: '안내 화면 시안 두 안', kind: '화면 시안', decider: '디자인', done: '시안 선택', doneKind: '한 안 선택', quotes: [], certainty: 'guess', style: offered(call.prompt).s2 || 'none' } });
  const ch = channel(t, acc, { roomId: 8, members: [...TWO(), { userId: LEE.id, name: LEE.name, role: '기획' }], ai: script({ revise }) });
  ch.server.setDirection(ROWS(), { by: PARK.id });
  const kim = ch.make(KIM, kimStyle);
  await settle(kim);
  await kim.orch.flowDirectionRevise(8, 's2', null, '시안을 두 안으로 해 주세요'); await settle(kim);
  assert.ok(kim.state().direction.draft, "A's unposted draft");
  assert.deepEqual(kim.state().myStyle.applied, ['s2']);
  kimStyle.reset();
  kim.orch.setUser(null);
  kimStyle.signIn(LEE);
  kim.orch.setUser({ ...LEE });
  const flow = kim.orch.flow;
  assert.deepEqual([flow.dirs.size, flow.drafts.size, flow.agreedRevs.size, flow.applied.size], [0, 0, 0, 0]);
  let s = kim.state();
  assert.deepEqual([s.direction.draft, s.direction.rev, s.myStyle.applied], [null, 0, []]);
  await flow.checkOnce(8); await settle(kim);
  s = kim.state();
  assert.equal(s.direction.rev, 1, 'B reads the posted direction');
  assert.equal(s.direction.draft, null, "never A's unposted draft");
  // leaving a room drops its habit marks too
  flow.applied.set(8, ['s2']);
  flow.dropRoom(8);
  assert.equal(flow.applied.has(8), false);
});

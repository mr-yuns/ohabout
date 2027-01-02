// WP8 폰의 작업 흐름·질문·작업 공간 ⋯ 메뉴(remoteAi.mjs ws.flow*·room.questionMarks·ws.menu 등)와 확인 카드 재료(remoteWork.mjs slimChecks).
// 요청마다: 값 확인 → 참여 확인(기록 읽기) → Mac 과 같은 길(deps). 그사이 바뀐 카드는 처리하지 않고 changed + 새 작업 공간 알림. 동의는 Mac SENDS 와 같게.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as e2ee from '../core/e2ee.mjs';
import { openSigned as openFromSelf, sealSigned as sealToSelf, remoteAiScope } from '../core/remote.mjs';
import { RemoteAi, REMOTE_OPS, publicWorkspace } from '../electron/remoteAi.mjs';
import { slimChecks } from '../electron/remoteWork.mjs';

const pair = e2ee.generateKeyPair();
const ME = { userId: 3, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
const PHONE = 'b'.repeat(24);

const LOG = [
  { id: 'p1', type: 'plan', status: 'pending', held: ['API 가 정해지면'], items: [{ title: 'Write tests' }] },
  { id: 'p2', type: 'plan', status: 'approved', items: [] },
  { id: 'r1', type: 'result', status: 'pending', taskId: 5, outcome: 'ask', title: 'Pick API' },
  { id: 'r2', type: 'result', status: 'pending', outcome: 'done', title: 'Docs' },
  { id: 'a1', type: 'answer', status: 'pending', questionId: 9, title: 'About API', share: 'Use v2', reviewDraft: { share: 'Use v3' } },
  { id: 'b1', type: 'brief', stageLabel: 'Build', text: 'Brief', summary: { goal: 'Ship', scope: [], decided: [], open: [] }, sources: [{ id: 'S1', url: 'https://x.test', path: '/secret' }], sourceTexts: [{ text: 'SECRET TEXT' }] },
];

function setup({ deps: extra = {}, log = LOG, consent = true, approvals = true } = {}) {
  const sent = [];
  const calls = [];
  const rec = (name, ret) => async (...a) => { calls.push([name, ...a]); return typeof ret === 'function' ? ret(...a) : ret; };
  const deps = {
    aiProvider: () => 'claude',
    aiConsents: async () => ({ grants: consent ? [{ provider: 'claude', version: 1, scope: 'workspace', roomId: 1 }] : [] }),
    info: async () => ({ device: 'MacBook', ais: [{ id: 'claude', ok: true }], folders: [], defaultFolder: '' }),
    roomLog: async () => log,
    wsInfo: async () => publicWorkspace({ has: true, available: true, folder: '/Users/me/shop' }),
    flowChecks: rec('flowChecks', () => ({ plans: [LOG[0]], results: [LOG[2], LOG[3]], answers: [{ id: 'a1' }], assigned: [{ id: 4, title: 'Fix', revision: 2 }, { id: -1 }], brief: { id: 'b1', confirm: 'wait' } })),
    flowPlan: rec('flowPlan', {}), flowResult: rec('flowResult', {}), flowAnswerPlan: rec('flowAnswerPlan', {}), flowReplan: rec('flowReplan', {}),
    flowAssigned: rec('flowAssigned', (roomId, taskId) => { if (taskId === 7) throw Object.assign(new Error('x'), { code: 'task_changed' }); }),
    consultReask: rec('consultReask', { answered: true, junk: 1 }),
    questionMarks: rec('questionMarks', { pending: [1, -2, 'x'], failed: [3], queued: [], autoFrom: 10, canInvestigate: true, opinions: { 9: { share: 'AI says', memo: 'why' }, bad: { share: 'no' } }, reasks: [12] }),
    questionRetry: rec('questionRetry', true), questionCancel: rec('questionCancel', false),
    wsMenu: rec('wsMenu', { ai: 'claude', session: { has: true, name: 'Task', busy: false }, folder: true, continueHere: true, extras: ['/Users/me/docs', 5], autoAnswer: null, autoAnswerOn: true, autoAnswerDefault: true, reviewBeforeShare: false, switchBlock: '' }),
    wsRename: rec('wsRename', (roomId, name) => ({ name })), wsNewSession: rec('wsNewSession', true), wsAutoAnswer: rec('wsAutoAnswer', {}), wsReview: rec('wsReview', {}),
    wsExtraFolders: rec('wsExtraFolders', {}), wsClearLog: rec('wsClearLog', {}),
    wsExport: rec('wsExport', { name: 'task.md', body: '# Task\nhello' }),
    ...extra,
  };
  const timers = { set: (fn) => ({ fn }), clear: () => {} };
  const r = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, prefs: () => ({ remoteAi: true, remoteApprovals: approvals }), deps, timers, log: { info() {}, warn() {}, error() {} } });
  const ask = async (op, args) => {
    const { id, body } = sealToSelf({ op, args: { consentProvider: 'claude', ...args } }, ME, { dir: 'p2m' });
    await r.onMessage({ type: 'remote', id, fromSid: PHONE, body });
    return id;
  };
  const open = (m) => openFromSelf(m.body, ME, { id: m.id, dir: 'm2p' }).value;
  const resultOf = (id) => sent.map((m) => open(m)).find((x) => x.t === 'result' && x.re === id);
  const events = (ev) => sent.map((m) => open(m)).filter((x) => x.t === 'event' && x.ev === ev);
  const run = async (op, args) => resultOf(await ask(op, args));
  return { r, run, events, calls };
}

test('새 요청은 REMOTE_OPS 에 있고, info 가 기능 표시(flowChecks·qMarks·wsMenu·wsMemory)를 줘요. 옛 Mac(길 없음)은 표시하지 않아요', async () => {
  for (const op of ['ws.flowChecks', 'ws.flowPlan', 'ws.flowResult', 'ws.flowAssigned', 'ws.flowAnswerPlan', 'ws.flowReplan', 'ws.consultReask', 'room.questionMarks', 'room.retryQuestion', 'room.cancelQuestion', 'ws.menu', 'ws.rename', 'ws.newSession', 'ws.export', 'ws.autoAnswer', 'ws.review', 'ws.extraFolders', 'ws.clearLog', 'ws.memory']) assert.ok(REMOTE_OPS.includes(op), op);
  const on = (await setup({ deps: { wsMemory: async () => '' } }).run('info', {})).value;
  assert.deepEqual([on.flowChecks, on.qMarks, on.wsMenu, on.wsMemory], [true, true, true, true]);
  const off = (await setup({ deps: { flowChecks: undefined, questionMarks: undefined, wsMenu: undefined } }).run('info', {})).value;
  assert.deepEqual([off.flowChecks, off.qMarks, off.wsMenu, off.wsMemory], [undefined, undefined, undefined, undefined]);
});

test('동의 범위: 할 일을 이어 하는 답·조건 답·다시 판단·다시 조사만 작업 공간 동의(Mac SENDS 와 같음), 나머지는 동의 없이', () => {
  assert.equal(remoteAiScope('ws.flowAnswerPlan', {}), 'workspace');
  assert.equal(remoteAiScope('ws.flowReplan', {}), 'workspace');
  assert.equal(remoteAiScope('room.retryQuestion', {}), 'workspace');
  assert.equal(remoteAiScope('ws.flowResult', { action: 'answer' }), 'workspace');
  assert.equal(remoteAiScope('ws.flowResult', { action: 'answer', task: false }), null);
  for (const op of ['ws.flowResult', 'ws.flowPlan', 'ws.flowAssigned', 'ws.flowChecks', 'room.cancelQuestion', 'ws.menu', 'ws.clearLog', 'ws.extraFolders']) assert.equal(remoteAiScope(op, { action: 'share' }), null, op);
});

test('slimChecks: 카드가 그리는 칸만, 질문 답은 Mac 에서 고치던 글과 표, 기준 문서는 확인 대기일 때 자료 원문·경로 없이', () => {
  const c = slimChecks({ plans: [LOG[0]], results: [{ ...LOG[2], consultId: 'c1' }], answers: [{ id: 'a1' }], assigned: [{ id: 4, title: 'Fix', revision: 2 }, { id: 0 }], consults: [{ id: 'c1', issue: 'API', options: [{ label: 'A', text: 'v2' }] }, { id: 'c2' }], brief: { id: 'b1', confirm: 'wait' }, planFailed: 'st1' }, { log: LOG });
  assert.deepEqual(c.plans.map((p) => [p.id, p.held]), [['p1', ['API 가 정해지면']]]);
  assert.equal(c.answers[0].share, 'Use v3');
  assert.ok(c.answers[0].base);
  assert.deepEqual(c.assigned.map((a) => a.id), [4]);
  assert.deepEqual(c.consults.map((x) => x.id), ['c1']);
  assert.equal(c.brief.id, 'b1');
  assert.doesNotMatch(JSON.stringify(c), /SECRET|\/secret/);
  assert.equal(slimChecks({ brief: { id: 'b1', confirm: '' } }, { log: LOG }).brief, null);
});

test('ws.flowChecks: 참여 확인 뒤 줄인 카드 재료', async () => {
  const s = setup();
  const res = await s.run('ws.flowChecks', { roomId: 1 });
  assert.ok(res.ok, JSON.stringify(res));
  assert.deepEqual(res.value.checks.results.map((x) => x.id), ['r1', 'r2']);
  assert.deepEqual(s.calls[0], ['flowChecks', 1]);
});

test('ws.flowPlan·ws.flowResult: 값 확인, 이미 처리된 카드는 changed + 작업 공간 알림, 할 일 잇는 답을 task:false 로 보내면 동의를 다시', async () => {
  const s = setup();
  await s.run('ws.flowChecks', { roomId: 1 }); // 카드를 읽은 폰(이 방을 보는 중)
  assert.equal((await s.run('ws.flowPlan', { roomId: 1, entryId: 'p1', action: 'nuke' })).error.code, 'bad_request');
  assert.equal((await s.run('ws.flowPlan', { roomId: 1, entryId: 'p1', action: 'approve' })).error.code, 'bad_request');
  const stale = await s.run('ws.flowPlan', { roomId: 1, entryId: 'p2', action: 'decline' });
  assert.equal(stale.error.code, 'changed');
  assert.ok(s.events('ws').length, '새 작업 공간 알림');
  assert.ok((await s.run('ws.flowPlan', { roomId: 1, entryId: 'p1', action: 'approve', items: [{ title: 'Write tests', note: '' }], questions: [] })).ok);
  assert.equal(s.calls.at(-1)[0], 'flowPlan');
  assert.ok((await s.run('ws.flowResult', { roomId: 1, entryId: 'r2', action: 'share', share: 'Done' })).ok);
  assert.equal((await s.run('ws.flowResult', { roomId: 1, entryId: 'r1', action: 'answer', answer: 'v2', task: false })).error.code, 'consent_required');
  assert.equal((await s.run('ws.flowResult', { roomId: 1, entryId: 'r1', action: 'answer', answer: '' })).error.code, 'bad_request');
  const none = await setup({ consent: false }).run('ws.flowResult', { roomId: 1, entryId: 'r1', action: 'answer', answer: 'v2', task: true });
  assert.equal(none.error.code, 'consent_required');
});

test('ws.flowAssigned·ws.flowAnswerPlan·ws.flowReplan·ws.consultReask: 번호·글 확인, 바뀐 할 일은 changed, 답은 필요한 것만', async () => {
  const s = setup();
  assert.equal((await s.run('ws.flowAssigned', { roomId: 1, taskId: 0, action: 'approve' })).error.code, 'bad_request');
  assert.equal((await s.run('ws.flowAssigned', { roomId: 1, taskId: 7, action: 'decline', expectedRevision: 1 })).error.code, 'changed');
  assert.ok((await s.run('ws.flowAssigned', { roomId: 1, taskId: 4, action: 'approve', title: 'Fix', expectedRevision: 2 })).ok);
  assert.deepEqual(s.calls.at(-1), ['flowAssigned', 1, 4, 'approve', { title: 'Fix', note: '', expectedRevision: 2 }]);
  assert.equal((await s.run('ws.flowAnswerPlan', { roomId: 1, entryId: 'p1', condition: '다른 조건', answer: 'yes' })).error.code, 'changed');
  assert.ok((await s.run('ws.flowAnswerPlan', { roomId: 1, entryId: 'p1', condition: 'API 가 정해지면', answer: 'v2' })).ok);
  assert.equal((await s.run('ws.flowReplan', { roomId: 1, fresh: 'yes' })).error.code, 'bad_request');
  assert.ok((await s.run('ws.flowReplan', { roomId: 1, fresh: true })).ok);
  assert.deepEqual(s.calls.at(-1), ['flowReplan', 1, true]);
  assert.equal((await s.run('ws.consultReask', { roomId: 1, questionId: 9, to: 'x' })).error.code, 'bad_request');
  assert.deepEqual((await s.run('ws.consultReask', { roomId: 1, questionId: 9, to: 4 })).value, { answered: true });
});

test('room.questionMarks·retryQuestion·cancelQuestion: 번호만 걸러 싣고, AI 의견은 줄여서, 다시 조사·취소는 Mac 과 같은 길', async () => {
  const s = setup();
  const m = (await s.run('room.questionMarks', { roomId: 1 })).value;
  assert.deepEqual([m.pending, m.failed, m.autoFrom, m.canInvestigate, m.reasks], [[1], [3], 10, true, [12]]);
  assert.deepEqual(m.opinions, [{ questionId: 9, share: 'AI says', memo: 'why' }]);
  assert.equal((await s.run('room.retryQuestion', { roomId: 1, questionId: -1 })).error.code, 'bad_request');
  assert.deepEqual((await s.run('room.retryQuestion', { roomId: 1, questionId: 9, unanswered: true })).value, { ok: true });
  assert.deepEqual(s.calls.at(-1), ['questionRetry', 1, 9, true]);
  assert.deepEqual((await s.run('room.cancelQuestion', { roomId: 1, questionId: 9 })).value, { ok: false });
});

test('작업 공간 ⋯ 메뉴: 지금 값은 줄여서(추가 폴더는 이름·경로), 이름·자동 조사·공유 전 확인·추가 폴더 값 확인, 내보내기는 조각으로', async () => {
  const s = setup();
  const menu = (await s.run('ws.menu', { roomId: 1 })).value;
  assert.deepEqual(menu.extras, [{ path: '/Users/me/docs', name: 'docs' }]);
  assert.deepEqual([menu.continueHere, menu.autoAnswerDefault, menu.autoAnswerOn], [true, true, true]);
  assert.equal((await s.run('ws.rename', { roomId: 1, name: '  ' })).error.code, 'bad_request');
  assert.deepEqual((await s.run('ws.rename', { roomId: 1, name: 'New' })).value, { name: 'New' });
  assert.equal((await s.run('ws.autoAnswer', { roomId: 1, value: 'on' })).error.code, 'bad_request');
  assert.ok((await s.run('ws.autoAnswer', { roomId: 1, value: null })).ok);
  assert.deepEqual(s.calls.find((c) => c[0] === 'wsAutoAnswer'), ['wsAutoAnswer', 1, null]);
  assert.equal((await s.run('ws.review', { roomId: 1 })).error.code, 'bad_request');
  assert.ok((await s.run('ws.review', { roomId: 1, on: false })).ok);
  assert.equal((await s.run('ws.extraFolders', { roomId: 1, add: '/a', remove: '/b' })).error.code, 'bad_request');
  assert.equal((await s.run('ws.extraFolders', { roomId: 1 })).error.code, 'bad_request');
  assert.equal((await s.run('ws.extraFolders', { roomId: 1, add: '/Users/me/ask' })).error.code, 'need_confirm', '더하기는 폰이 Mac 과 같은 글로 물어 받은 동의(widen)와 함께만');
  assert.equal((await s.run('ws.extraFolders', { roomId: 1, add: '/Users/me/ask', widen: 'yes' })).error.code, 'bad_request');
  assert.ok((await s.run('ws.extraFolders', { roomId: 1, add: '/Users/me/ask', widen: true })).ok);
  assert.deepEqual(s.calls.find((c) => c[0] === 'wsExtraFolders'), ['wsExtraFolders', 1, { add: '/Users/me/ask' }]);
  assert.ok((await s.run('ws.clearLog', { roomId: 1 })).ok);
  const part = (await s.run('ws.export', { roomId: 1 })).value;
  assert.equal(part.name, 'task.md');
  assert.equal(Buffer.from(part.data, 'base64').toString('utf8'), '# Task\nhello');
  assert.equal((await s.run('ws.export', { roomId: 1, part: 1 })).error.code, 'bad_request');
  assert.equal((await s.run('ws.menu', { roomId: 0 })).error.code, 'bad_request');
});

test('넓히는 바꾸기(공유 전 확인 끄기·추가 폴더 더하기)는 폰 승인이 켜진 Mac 에서 폰 확인(widen)과 함께만, 맡긴 일이 있는 기록 삭제도 승인이 켜진 Mac 에서만', async () => {
  const menu = (reviewBeforeShare) => ({ deps: { wsMenu: async () => ({ ai: 'claude', session: { has: true }, folder: true, extras: [], reviewBeforeShare }) } });
  const on = setup(menu(true));
  assert.equal((await on.run('ws.review', { roomId: 1, on: false })).error.code, 'need_confirm');
  assert.ok((await on.run('ws.review', { roomId: 1, on: false, widen: true })).ok);
  assert.ok((await on.run('ws.review', { roomId: 1, on: true })).ok, '켜기는 확인 없이');
  assert.ok((await setup(menu(false)).run('ws.review', { roomId: 1, on: false })).ok, '이미 꺼져 있으면 넓히는 것이 아님');
  const off = setup({ ...menu(true), approvals: false });
  for (const [op, args] of [['ws.review', { on: false, widen: true }], ['ws.extraFolders', { add: '/Users/me/ask', widen: true }]]) {
    const res = await off.run(op, { roomId: 1, ...args });
    assert.deepEqual([res.error?.code, res.error?.key], ['approvals_off', 'main.remoteAi.widenMacOnly'], op);
  }
  assert.ok((await off.run('ws.review', { roomId: 1, on: true })).ok);
  assert.ok((await off.run('ws.extraFolders', { roomId: 1, remove: '/Users/me/docs' })).ok, '빼기는 그대로');
  assert.ok((await off.run('ws.clearLog', { roomId: 1 })).ok, '맡긴 일이 없으면 승인과 상관없음');
  const task = setup({ approvals: false, log: [...LOG, { id: 't1', type: 'aitask', status: 'ready' }] });
  assert.equal((await task.run('ws.clearLog', { roomId: 1 })).error.code, 'approvals_off', '맡긴 일의 작업용 폴더는 휴지통 없이 지워져요');
  assert.deepEqual([off.calls.filter((c) => c[0] === 'wsReview').length, task.calls.filter((c) => c[0] === 'wsClearLog').length], [1, 0]);
});

test('내보내기 조각: 처음 쪽에서 한 번만 바꿔 들고(지문 같음), 계정이 바뀌면(reset) 비우고, 20개를 넘으면 오래된 것부터', async () => {
  const s = setup({ deps: { wsExport: async () => ({ name: 'task.md', body: 'x'.repeat(300 * 1024) }) } });
  const p0 = (await s.run('ws.export', { roomId: 1 })).value;
  const p1 = (await s.run('ws.export', { roomId: 1, part: 1 })).value;
  assert.equal(p0.rev, p1.rev);
  assert.ok(p0.parts > 1);
  s.r.reset();
  assert.equal((await s.run('ws.export', { roomId: 1, part: 1 })).error.code, 'changed', '앞 계정의 글은 남지 않아요');
  for (let i = 1; i <= 25; i++) s.r.kept.set(`k${i}`, { at: Date.now() });
  await s.run('ws.export', { roomId: 1 });
  assert.ok(s.r.kept.size <= 20);
});

test('나간 방이면 어느 요청도 Mac 길에 닿지 않아요', async () => {
  const s = setup({ deps: { roomGone: () => true } });
  for (const [op, args] of [['ws.flowChecks', {}], ['ws.menu', {}], ['ws.clearLog', {}], ['room.questionMarks', {}], ['ws.flowReplan', {}]]) {
    const res = await s.run(op, { roomId: 1, ...args });
    assert.equal(res.ok, false, op);
  }
  assert.deepEqual(s.calls, []);
});

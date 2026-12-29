// 앞 일이 끝나기를 기다리는 [시작]의 줄: 차례가 와서 서버 답·확인 카드를 기다리는 사이에 거둔 할 일은 다시 서지도 시작하지도 않아요.
//   거두는 길마다([시작 취소]·[멈추기]·보내기 허용 철회·연결 끊기·여러 단계 끄기·채널에서 빠짐·계정 바꾸기) 같은 자리(서버 답)에서 겹치게 해 봐요.
// 방 서버와 플랫폼 실행부만 가짜이고 조정부·흐름 실행부·작업 공간은 실제 코드예요.
import { test as once } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bothAuto, FakeServer, fakeDisk, settle, until } from './support/flowHarness.mjs';
import { QueueKeep } from '../electron/queueKeep.mjs';
import { Workspaces } from '../electron/workspace.mjs';
import { CHAT_PLATFORM_IDS } from '../electron/agentPlatforms.mjs';
import { workGrants } from '../electron/sendConsent.mjs';
import { flowStartRow, queuedStarts, startHeld } from '../core/flowStart.mjs';

const test = bothAuto(once); // 새 채널은 자동 진행이 꺼져 있어, 모두 두 상태로 봐요
const { Orchestrator } = await import('../electron/orchestrator.mjs');
const ME = { id: 1, name: '김담당', email: 'me@test.local' };
const DONE = '[상태] 완료\n[결과] 끝냈어요.\n[넘길 내용] 없음\n[질문] 없음\n[증거] 없음\n[메모] 없음';
const NAMES = { 10: '로그인 버그 고치기', 12: '안내 글 쓰기', 13: '셋째 할 일' };
const nap = (ms) => new Promise((r) => setTimeout(r, ms));

/** 내 할 일 셋(10·12·13)이 있는 채널과 작업 공간을 연 Mac(opened 가 false 면 아직 열지 않음). wide: 남의 글이 섞여 확인 카드가 뜨는 채널 */
// before(요청, 몇 번째): 플랫폼이 보내기 전(세션을 여는 중)에 하는 일
// asking: 켜자마자 확인 카드가 떠 답을 기다림(가라앉기를 기다리지 않음)
// after(요청, 몇 번째): 보낸 뒤에 하는 일(조각을 내거나 실패)
// ai: 채널의 내 AI
// from: 앱을 껐다 켬(같은 서버·저장소·작업 공간에 새 조정부를 붙임) · first: 켜자마자(채널을 읽기 전) 하는 일
async function setup({ wide = false, answer = async () => 'deny', opened = true, from = null, consentOff = null, first = null, before = null, after = null, asking = false, ai = 'kiro' } = {}) {
  const stages = [{ id: 's1', label: '개발', roles: [] }, { id: 's2', label: '검토', roles: [] }];
  const server = from?.server || new FakeServer({ stages, members: [{ userId: 1, name: ME.name, ai }, { userId: 2, name: '박동료', ai: 'kiro' }], guide: '로그인 화면을 고친다.', createdBy: 1 });
  if (!from) for (const id of [10, 12, 13]) server.tasks.push({ id, roomId: 1, stageId: 's1', ownerId: 1, ownerName: ME.name, createdBy: 1, title: NAMES[id], note: '', status: 'todo', byAi: false, questionId: null, order: id, doneAt: null, stageSeq: 1, revision: 1 });
  const base = from?.base || realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-flowline-')));
  const dir = join(base, 'ref'); mkdirSync(dir, { recursive: true });
  const disk = from?.disk || fakeDisk({ folder: dir, room: { flowAuto: true, aiOptions: { [ai]: { approval: wide ? 'bypassPermissions' : 'acceptEdits' } } } });
  const ran = []; const cards = []; let hold = null; let asked = 0;
  const runner = async (o) => {
    if (o.mode && o.mode !== 'chat') return { text: '[할 일]\n없음\n[질문]\n없음', sessionId: null, threadId: null, parts: [] };
    o.onSession?.('S1', false);
    await before?.(o, ++asked, orch);
    ran.push(o.prompt);
    o.onSession?.('S1');
    await after?.(o, ran.length);
    await Promise.race([hold, hold && new Promise((_, no) => { o.signal?.addEventListener('abort', () => no(new Error('aborted'))); })]);
    return { text: DONE, sessionId: 'S1', threadId: 'S1', parts: [], refs: [] };
  };
  const orch = new Orchestrator({
    connection: server.connect(ME), deviceId: 'dev-1', liveDelay: 5, flowDelay: 1,
    askApproval: async (req) => { if (req.kind !== 'flowForeign') return 'deny'; cards.push(req); return answer(req); },
    deps: { store: disk.store, logs: disk.logs, workspaces: new Workspaces({ root: () => join(base, 'app', 'workspaces'), server: () => 'http://test.local', userId: () => 1 }), claudeUserMode: () => '', ownAccess: { codex: async () => ({}) },
      sessionApi: { claudeTitle: async () => '', claudeRename: async () => {}, codexName: async () => {} }, runners: { claude: runner, codex: runner, acp: runner }, askReadyTest: () => ({ ready: 'ok', reason: '', assist: false }) },
  });
  if (consentOff) orch.consentOff = consentOff;
  mkdirSync(join(base, 'keep'), { recursive: true });
  const keep = orch.queueKeep = new QueueKeep({ dir: () => join(base, 'keep'), seal: (b) => b, open: (b) => b }); // 줄 보관(main.mjs)
  keep.load();
  orch.setUser(ME);
  orch.setAiAvailability(Object.fromEntries(CHAT_PLATFORM_IDS.map((id) => [id, { available: true, connected: true }])));
  orch.localAgentAllowed = () => true;
  server.attach(1, orch);
  server.member(1).online = true;
  if (opened && !from) await orch.openWorkspace(1);
  const early = first?.(orch);
  await orch.sync(); await early;
  const calm = () => settle({ orch, approving: new Set() });
  if (!asking) await calm();
  // [시작]이 채널을 다시 읽는 답을 잡아 둠
  const api = orch.conn.api.bind(orch.conn);
  let gate = null;
  orch.conn.api = async (method, path, body) => { const r = await api(method, path, body); if (gate && method === 'GET' && path === '/api/rooms/1' && orch.flow.starting.has(1)) await gate; return r; };
  const shut = () => { let open; gate = new Promise((r) => { open = r; }); return () => { gate = null; open(); }; };
  const run = () => { let end; hold = new Promise((r) => { end = r; }); return () => { hold = null; end(); }; };
  const flow = orch.flow;
  const line = () => (flow.queued.get(1) || []).map((x) => x.taskId);
  const screen = () => queuedStarts(orch.flowState(1)).map((x) => x.taskId);
  const did = (id) => ran.filter((p) => p.includes(`#${id} `) || p.includes(NAMES[id])).length;
  return { server, base, disk, orch, keep, flow, ran, cards, calm, shut, run, line, screen, did, done: () => { gate = null; hold = null; orch.stop(); rmSync(base, { recursive: true, force: true }); } };
}
/** 10 을 끝내고 12·13 이 줄에 선 채 그 결과의 확인을 기다림 */
async function waiting(o) {
  const x = await setup(o);
  const end = x.run();
  await x.orch.flowStart(1, 10);
  await until(() => x.ran.length === 1 || x.cards.length, '10 이 도는 중');
  await x.orch.flowStart(1, 12); await x.orch.flowStart(1, 13);
  end();
  await until(() => !x.flow.active.has(1), '10 이 끝남'); await x.calm();
  return x;
}
const approve = (x) => x.orch.resolveResult(1, x.orch.flowState(1).results[0].id, 'approve', {});

const offKiro = (x) => x.orch.withdraw({ grants: [], off: workGrants('kiro', { roomId: 1 }) });
const WAYS = {
  '[멈추기]': (x) => x.orch.flowStop(1),
  '작업 공간의 [멈추기]': (x) => x.orch.cancel(1),
  '보내기 허용 철회': offKiro,
  '연결 끊기': (x) => x.orch.disconnectPlatform('kiro'),
  '여러 단계 끄기': (x) => { x.flow.stagesOff(1); x.flow.offRooms.delete(1); }, // 바로 다시 켜도 기다리던 것은 돌아오지 않음
  '채널에서 빠짐': (x) => x.orch.revokeRoomAccess(1),
  '계정 바꾸기': (x) => { x.orch.setUser(null); x.orch.setUser(ME); },
};

for (const [how, off] of Object.entries(WAYS)) {
  test(`줄의 할 일을 시작하려고 서버 답을 기다리는 사이의 ${how}: 줄도 비고 시작하지 않음`, async () => {
    for (const ready of [true, false]) { // 앞 일의 결과를 확인했을 때(바로 시작할 참)·아직일 때(도로 기다릴 참)
      const x = await waiting();
      try {
        const open = x.shut();
        if (ready) await approve(x); else x.flow.schedule(1);
        await until(() => x.flow.starting.has(1), '시작하려는 중');
        assert.deepEqual([x.line(), x.screen()], [[12, 13], [12, 13]], '시작이 정해질 때까지 줄에 남음');
        off(x);
        assert.deepEqual([x.line(), x.screen()], [[], []], '화면과 줄이 함께 빔');
        assert.ok(!x.disk.store.room(1).flow?.line?.length, '앱을 다시 켜도 돌아오지 않음');
        open(); await nap(120);
        if (!ready && x.orch.flowState(1).results.length) await approve(x).catch(() => {});
        await nap(120); await x.calm();
        assert.deepEqual([x.line(), x.did(12), x.did(13)], [[], 0, 0], ready ? '결과를 확인한 뒤' : '결과를 확인하기 전');
        assert.equal(x.flow.starting.has(1), false);
      } finally { x.done(); }
    }
  });
  test(`줄에 서지 않은 [시작]이 서버 답을 기다리는 사이의 ${how}: 시작하지 않음`, async () => {
    const x = await setup();
    try {
      const open = x.shut();
      const started = x.orch.flowStart(1, 12).then((r) => (r.cancelled ? 'cancelled' : 'started'), (e) => e.code);
      await until(() => x.flow.starting.has(1), '시작하려는 중');
      off(x); open();
      assert.ok(['cancelled', 'session_changed'].includes(await started), await started);
      await nap(80); await x.calm();
      assert.deepEqual([x.line(), x.ran.length], [[], 0]);
    } finally { x.done(); }
  });
}

test('[시작 취소]는 서버 답을 기다리는 사이에도 그 할 일만 거두고 다음 것은 이어서 함', async () => {
  for (const ready of [true, false]) {
    const x = await waiting();
    try {
      const open = x.shut();
      if (ready) await approve(x); else x.flow.schedule(1);
      await until(() => x.flow.starting.has(1), '시작하려는 중');
      assert.deepEqual(queuedStarts(x.orch.flowUnqueue(1, 12)).map((q) => q.taskId), [13]);
      open(); await nap(60);
      if (!ready) { assert.deepEqual([x.line(), x.screen()], [[13], [13]]); await approve(x); }
      await until(() => x.did(13) === 1 && !x.flow.active.has(1), '셋째 할 일이 돎'); await x.calm();
      assert.equal(x.did(12), 0, '거둔 것은 시작하지 않음');
    } finally { x.done(); }
  }
});

test('거둔 뒤 같은 할 일을 다시 [시작]하면 새로 줄에 서서 한 번만 함', async () => {
  const x = await waiting();
  try {
    x.orch.flowUnqueue(1, 13);
    const open = x.shut();
    await approve(x);
    await until(() => x.flow.starting.has(1), '시작하려는 중');
    x.orch.flowUnqueue(1, 12);
    assert.deepEqual(queuedStarts(await x.orch.flowStart(1, 12)).map((q) => q.taskId), [12]);
    open();
    await until(() => x.did(12) === 1 && !x.flow.active.has(1), '한 번 돎'); await x.calm(); await nap(60);
    assert.deepEqual([x.line(), x.did(12)], [[], 1]);
  } finally { x.done(); }
});

test('확인 카드가 떠 있는 사이 [시작 취소]·[멈추기]: 카드를 거두고, 떠 있는 동안에는 기다리는 줄이 아니라 답을 받는 중으로 보임', async () => {
  for (const off of [(x) => x.orch.flowUnqueue(1, 12), (x) => x.orch.flowStop(1)]) {
    const x = await setup({ wide: true, answer: (req) => (x.cards.length === 1 ? 'run' : new Promise((ok) => { req.signal.addEventListener('abort', () => ok('deny')); })) });
    try {
      x.orch.flow.foreignTurn = async () => 'members';
      const end = x.run();
      await x.orch.flowStart(1, 10);
      await until(() => x.ran.length === 1, '10 이 도는 중');
      await x.orch.flowStart(1, 12);
      end(); await until(() => !x.flow.active.has(1)); await x.calm();
      await approve(x);
      await until(() => x.flow.cards.get(1)?.taskId === 12, '12 의 확인 카드');
      assert.deepEqual([x.orch.flowState(1).confirming, x.screen()], [12, []]);
      off(x);
      await until(() => !x.flow.cards.has(1) && !x.flow.starting.has(1), '카드를 거둠'); await nap(60);
      assert.deepEqual([x.line(), x.did(12)], [[], 0]);
    } finally { x.done(); }
  }
});

test('줄의 할 일을 시작하려는 사이 더한 지시: 이번 차례에 담기거나 이어서 해 잃지 않음', async () => {
  const x = await waiting();
  try {
    x.orch.flowUnqueue(1, 13);
    const open = x.shut();
    await approve(x);
    await until(() => x.flow.starting.has(1), '시작하려는 중');
    assert.equal((await x.orch.flowNote(1, 12, '짧게 써 주세요')).how, 'queued');
    assert.deepEqual(x.line(), [12], '한 번만 섬');
    open();
    await until(() => x.ran.some((p) => p.includes('짧게 써 주세요')) && !x.flow.active.has(1), '지시가 담김'); await x.calm();
    assert.deepEqual(x.line(), []);
  } finally { x.done(); }
});

test('둘째로 선 할 일의 [지시 더하기]도 기다린다고 답함', async () => {
  const x = await setup();
  const end = x.run();
  try {
    await x.orch.flowStart(1, 10);
    await until(() => x.ran.length === 1, '10 이 도는 중');
    await x.orch.flowStart(1, 12);
    assert.equal((await x.orch.flowNote(1, 13, '짧게')).how, 'queued');
  } finally { end(); x.done(); }
});

for (const [when, opened] of [['채널을 읽는', true], ['작업 공간을 여는', false]]) {
  test(`줄에 서지 않은 [시작]이 ${when} 사이 더한 지시: 그 차례에 담겼으면 같은 일을 다시 하지 않음`, async () => {
    const x = await setup({ opened });
    try {
      let open = x.shut();
      if (!opened) { // 작업 공간을 만드는 동안 멈춰 둠
        open(); const make = x.orch.workspaces.open.bind(x.orch.workspaces); let go; const wait = new Promise((r) => { go = r; });
        x.orch.workspaces.open = async (...a) => { x.opening = true; await wait; return make(...a); }; open = go;
      }
      const going = x.orch.flowStart(1, 12);
      await until(() => x.flow.starting.has(1) && (opened || x.opening), '시작하려는 중');
      assert.equal((await x.orch.flowNote(1, 12, '짧게 써 주세요')).how, 'queued');
      await x.orch.flowStart(1, 13); // 다른 할 일은 줄에 그대로 섬
      open(); await going;
      await until(() => x.ran.length >= 1 && !x.flow.active.has(1), '끝남'); await nap(200); await x.calm();
      assert.deepEqual([x.ran.length, x.ran.filter((p) => p.includes('짧게 써 주세요')).length, x.line(), x.screen()], [1, 1, [13], [13]]);
      assert.equal(x.orch.flowState(1).results.length, 1, '첫 결과가 접히지 않고 확인을 기다림');
    } finally { x.done(); }
  });
}

test('줄에 서지 않은 [시작]의 차례에 담기지 못한 늦은 지시: 줄에 남아 이어서 한 번 함', async () => {
  const x = await setup();
  try {
    let go; const wait = new Promise((r) => { go = r; }); let at = false;
    const foreign = x.flow.foreignTurn.bind(x.flow);
    x.flow.foreignTurn = async (...a) => { at = true; await wait; return foreign(...a); }; // 담을 지시를 정한 뒤, 시작이 정해지기 전
    const going = x.orch.flowStart(1, 12);
    await until(() => at);
    await x.orch.flowNote(1, 12, '짧게 써 주세요');
    go(); await going;
    await until(() => x.ran.length === 2 && !x.flow.active.has(1), '지시를 이어서 함'); await nap(150); await x.calm();
    assert.deepEqual([x.ran.map((p) => p.includes('짧게 써 주세요')), x.line()], [[false, true], []]);
  } finally { x.done(); }
});

test('다른 할 일의 결과가 확인을 기다릴 때 누른 [시작]은 돌려보내지 않고 줄에 서서, 확인하면 시작함. 자기 결과가 남은 할 일은 서지 않음', async () => {
  const x = await setup();
  try {
    await x.orch.flowStart(1, 10);
    await until(() => x.ran.length === 1 && !x.flow.active.has(1), '10 이 끝남'); await x.calm();
    await assert.rejects(x.orch.flowStart(1, 10), { code: 'pending' });
    assert.deepEqual([x.line(), x.screen()], [[], []], '같은 일을 다시 걸지 않음');
    assert.deepEqual(queuedStarts(await x.orch.flowStart(1, 12)).map((q) => q.taskId), [12]);
    assert.equal((await x.orch.flowNote(1, 13, '짧게 써 주세요')).how, 'queued');
    await x.orch.flowStart(1, 12); // 다시 눌러도 제자리
    await x.calm(); await nap(60);
    assert.deepEqual([x.line(), x.screen(), x.did(12), x.did(13)], [[12, 13], [12, 13], 0, 0]);
    await approve(x);
    await until(() => x.did(12) === 1 && !x.flow.active.has(1), '12 가 이어서 돎'); await x.calm();
    assert.deepEqual([x.line(), x.did(13)], [[13], 0], '13 은 12 의 결과를 기다림');
    await approve(x);
    await until(() => x.ran.some((p) => p.includes('짧게 써 주세요')), '더한 지시가 담겨 돎');
  } finally { x.done(); }
});

// ---------- 앱을 껐다 켬(S2A-49)

/** 앱을 끄고 다시 켬. 끄는 길은 실제와 같아요(stopForQuit → stop). change: 꺼져 있는 사이 바뀐 것 */
async function restart(x, { change = () => {}, ...o } = {}) {
  x.keep.hold();
  await x.orch.stopForQuit(500);
  x.orch.stop();
  await change(x);
  return setup({ ...o, from: x });
}
const held = (x) => (x.orch.flowState(1).lineHeld || []).map((h) => [h.taskId, h.why]);

test('차례를 기다리던 할 일은 앱을 껐다 켜도 이어 기다리다가, 앞의 결과를 확인하면 건 차례대로 시작함', async () => {
  const x = await restart(await waiting());
  try {
    assert.deepEqual([x.screen(), held(x), x.ran.length], [[12, 13], [], 0], '줄이 그대로 보이고 확인하기 전에는 시작하지 않음');
    await approve(x);
    await until(() => x.did(12) === 1 && !x.flow.active.has(1), '12 가 이어서 돎'); await x.calm();
    assert.deepEqual([x.screen(), x.did(13)], [[13], 0]);
    await approve(x);
    await until(() => x.did(13) === 1 && !x.flow.active.has(1), '13 이 이어서 돎'); await x.calm();
    assert.deepEqual([x.screen(), x.disk.store.room(1).flow.line], [[], undefined]);
  } finally { x.done(); }
});

test('결과를 확인하자마자 끈 앱: 다시 켜면 사람이 누르지 않아도 다음 할 일이 시작함', async () => {
  const old = await waiting();
  old.orch.closing = true; // 끄는 중에는 새로 시작하지 않아요
  await approve(old); await nap(60);
  assert.deepEqual([old.line(), old.did(12)], [[12, 13], 0]);
  const x = await restart(old);
  try {
    await until(() => x.did(12) === 1 && !x.flow.active.has(1), '12 가 돎'); await x.calm();
    assert.deepEqual([x.screen(), x.did(13), held(x)], [[13], 0, []]);
  } finally { x.done(); }
});

const setTask = (x, id, patch) => { Object.assign(x.server.tasks.find((q) => q.id === id), patch); };
const DIFFERS = {
  '승인 방식이 바뀜': ['mode', { change: (x) => x.disk.store.setRoom(1, { aiOptions: { kiro: { approval: 'bypassPermissions' } } }) }],
  '플랫폼이 바뀜': ['platform', { change: (x) => { const w = x.orch.workspaces; w.save(1, { platform: 'gemini' }, 'test'); } }],
  '보내기 허용을 거둠': ['consent', { consentOff: async (grants) => grants }],
  '그사이 사람이 할 일을 고침': ['changed', { change: (x) => setTask(x, 12, { title: '안내 글 쓰기(고침)', revision: 2 }) }],
  '그사이 사람이 시작함': ['changed', { change: (x) => setTask(x, 12, { status: 'doing', revision: 2 }) }],
  '작업 공간을 닫음': ['failed', { change: (x) => x.orch.workspaces.close(1, { confirm: async () => true }) }],
};
for (const [how, [why, o]] of Object.entries(DIFFERS)) {
  test(`꺼져 있는 사이 ${how}: 혼자 시작하지 않고 까닭과 [시작]을 남김`, async () => {
    const x = await restart(await waiting(), o);
    try {
      if (why !== 'failed') { assert.deepEqual(x.screen(), [12, 13]); await approve(x); } // 작업 공간이 없으면 확인을 기다릴 것 없이 바로
      await until(() => held(x).length, '까닭을 남김'); await nap(150); await x.calm();
      assert.deepEqual([held(x)[0], x.did(12), x.screen().includes(12)], [[12, why], 0, false]);
      if (why !== 'changed') return;
      await until(() => x.did(13) === 1 && !x.flow.active.has(1), '그대로인 뒤의 할 일은 이어서 함'); await x.calm();
      await approve(x); await x.calm();
      await x.orch.flowStart(1, 12);
      await until(() => x.ran.length === 2, '[시작]을 누르면 함');
      assert.deepEqual(held(x), [], '까닭이 사라짐');
    } finally { x.done(); }
  });
}

test('하던 할 일이 앱을 끄며 끊김: 뒤의 것은 혼자 시작하지 않고 까닭과 [시작]을 남김. 끄기를 그만둬도 같음', async () => {
  for (const back of [false, true]) {
    let x = await setup();
    const end = x.run();
    await x.orch.flowStart(1, 10);
    await until(() => x.ran.length === 1, '10 이 도는 중');
    await x.orch.flowStart(1, 12); await x.orch.flowStart(1, 13);
    if (back) { await x.orch.stopForQuit(500); end(); x.orch.resumeAfterQuit(); } else x = await restart(x);
    try {
      await nap(120); await x.calm();
      assert.deepEqual([held(x), x.screen(), x.did(12) + x.did(13)], [[[12, 'cut'], [13, 'cut']], [], 0], back ? '그만둠' : '다시 켬');
      x.orch.flowUnqueue(1, 13);
      await x.orch.flowStart(1, 12);
      await until(() => x.did(12) === 1, '[시작]을 누르면 함');
      assert.deepEqual(held(x).filter(([id]) => id === 12), []);
    } finally { x.done(); }
  }
});

test('로그아웃했다 다시 로그인한 뒤에 건 할 일도 저장돼, 앱을 껐다 켜면 이어 기다림', async () => {
  const old = await setup();
  old.orch.setUser(null); old.orch.setUser(ME);
  await old.orch.sync();
  await old.orch.flowStart(1, 10);
  await until(() => old.ran.length === 1 && !old.flow.active.has(1), '10 이 끝남'); await old.calm();
  await old.orch.flowStart(1, 12);
  const x = await restart(old);
  try { assert.deepEqual(x.screen(), [12]); } finally { x.done(); }
});

test('로그아웃하거나 계정을 바꾸면 저장한 줄도 지워, 다음에 켠 어느 계정도 이어받지 않음', async () => {
  for (const off of [(o) => o.setUser(null), (o) => o.setUser({ id: 2, name: '박동료', email: 'b@test.local' })]) {
    const old = await waiting();
    off(old.orch);
    assert.deepEqual([old.line(), old.disk.store.room(1).flow.line], [[], undefined]);
    old.orch.setUser(null);
    const x = await setup({ from: old });
    try {
      await approve(x); await nap(120); await x.calm();
      assert.deepEqual([x.screen(), held(x), x.ran.length], [[], [], 0]);
    } finally { x.done(); }
  }
});

/** 다른 채널의 일이 실행 자리를 모두 쓰는 중으로. → 자리를 비움 */
function busySlots(x) {
  const free = [];
  let quit = false;
  for (let i = x.orch.limits().concurrent; i > 0; i--) void x.orch.workSlots.run(() => (quit ? null : new Promise((r) => { free.push(r); }))).catch(() => {});
  return (off = false) => { quit = off; for (const go of free.splice(0)) go(); };
}
const kept = (x) => (x.disk.store.room(1).flow?.line || []).map((q) => q.taskId);

test('실행 자리를 기다리던 할 일은 끄기를 그만두면(업데이트 실패) 그대로 이어서 하고, 화면과 저장한 줄이 어긋나지 않음', async () => {
  for (const late of [false, true]) { // late: 끄기를 그만둔 뒤에야 자리가 비어 정리됨
    const x = await setup();
    try {
      const free = busySlots(x);
      await x.orch.flowStart(1, 10); await x.orch.flowStart(1, 12); await nap(30);
      assert.deepEqual([x.flow.active.get(1).taskId, x.screen(), kept(x)], [10, [12], [10, 12]]);
      const quit = x.orch.stopForQuit(late ? 50 : 500);
      if (!late) free(true);
      await quit;
      if (!late) assert.deepEqual([x.screen(), kept(x)], [[10, 12], [10, 12]], '실행되지 못한 것은 줄의 맨 앞으로');
      x.orch.resumeAfterQuit();
      if (late) free();
      await until(() => x.did(10) === 1 && !x.flow.active.has(1), '사람이 다시 누르지 않아도 10 이 돎'); await x.calm();
      assert.deepEqual([x.screen(), kept(x), held(x), x.did(12)], [[12], [12], [], 0]);
      await approve(x);
      await until(() => x.did(12) === 1 && !x.flow.active.has(1), '12 도 이어서 돎'); await x.calm();
      assert.deepEqual([x.did(10), x.screen(), kept(x)], [1, [], []]);
    } finally { x.done(); }
  }
});

test('끄는 중이거나 실행 자리를 기다리는 중에 거둔 할 일은 저장한 줄에서도 빠져, 다음에 켠 앱이 시작하지 않음', async () => {
  for (const back of [(x) => x.orch.flowStop(1), (x) => { x.orch.closing = true; x.orch.flowUnqueue(1, 12); x.orch.flowStop(1); }]) {
    const old = await setup();
    const free = busySlots(old);
    await old.orch.flowStart(1, 10); await old.orch.flowStart(1, 12); await nap(30);
    back(old);
    assert.deepEqual(kept(old), []);
    const x = await restart(old); free(true);
    try { await nap(120); await x.calm(); assert.deepEqual([x.ran.length, x.screen()], [0, []]); } finally { x.done(); }
  }
});

test('다시 켜자마자(채널을 읽기 전) 다른 할 일을 [시작]해도 걸어 둔 줄이 남음', async () => {
  const old = await waiting();
  await approve(old); old.orch.closing = true; await nap(30);
  old.orch.closing = false;
  const base = old.disk.store.room(1).flow; // 10 을 확인했고 12·13 을 시작하기 전에 꺼진 모양
  old.disk.store.setRoom(1, { flow: { ...base, doing: undefined, line: [12, 13].map((taskId) => ({ taskId, title: NAMES[taskId], rev: 1 })) } });
  old.orch.stop(); const line = old.disk.store.room(1).flow.line;
  assert.equal(line.length, 2);
  old.server.tasks.push({ ...old.server.tasks[2], id: 14, title: '넷째 할 일', order: 14 });
  const x = await setup({ from: old, first: (orch) => orch.flowStart(1, 14).catch(() => {}) });
  try {
    await nap(80); await x.calm();
    const all = [...x.screen(), ...held(x).map(([id]) => id), x.flow.active.get(1)?.taskId, ...x.orch.flowState(1).results.map((r) => r.taskId)];
    assert.ok(all.includes(12) && all.includes(13), JSON.stringify(all));
  } finally { x.done(); }
});

test('바뀐 것이 없으면 "바뀌었다"고 하지 않음: 채널을 다시 읽기 전에 건 새 할 일·하다가 끊겨 다시 건 할 일은 이어서 하고, 건 때의 방식을 적기 전에 꺼졌으면 시작하지 못했다고만 함', async () => {
  // 채널을 읽은 뒤에 고친 할 일을 바로 걺(이 Mac 이 아는 판은 옛것), 이미 하는 중으로 적힌 할 일을 걺
  const old = await setup();
  const end = old.run();
  await old.orch.flowStart(1, 10); await until(() => old.ran.length === 1, '10 이 도는 중');
  setTask(old, 12, { note: '덧붙임', revision: 5 }); setTask(old, 13, { status: 'doing', revision: 3 });
  await old.orch.flowStart(1, 12); await old.orch.flowStart(1, 13); await nap(30);
  end(); await until(() => !old.flow.active.has(1), '10 이 끝남'); await old.calm();
  const x = await restart(old);
  try {
    await approve(x); await until(() => x.did(12) === 1 && !x.flow.active.has(1), '12 가 돎'); await x.calm();
    await approve(x); await until(() => x.did(13) === 1 && !x.flow.active.has(1), '13 이 돎'); await x.calm();
    assert.deepEqual(held(x), []);
  } finally { x.done(); }
  const dead = await setup();
  const stop = dead.run();
  await dead.orch.flowStart(1, 10); await until(() => dead.ran.length === 1, '10 이 도는 중');
  const access = dead.orch.flowAccess.bind(dead.orch); let go;
  dead.orch.flowAccess = async (...a) => { await new Promise((done) => { go = done; }); return access(...a); }; // 방식을 읽는 사이 앱이 죽음
  void dead.orch.flowStart(1, 12); await nap(30); stop(); await until(() => !dead.flow.active.has(1), '10 이 끝남'); await nap(60);
  const left = structuredClone(dead.disk.store.room(1).flow);
  dead.orch.stop(); go(); dead.disk.store.setRoom(1, { flow: left });
  const y = await setup({ from: dead });
  try { await approve(y); await until(() => held(y).length, '까닭을 남김'); assert.deepEqual([held(y), y.did(12)], [[[12, 'failed']], 0]); } finally { y.done(); }
});

test('[지시 더하기]로 줄에 선 지시는 앱을 껐다 켜도 이어져, 확인할 결과가 있는 할 일도 그 지시로 한 번 더 함', async () => {
  const old = await setup();
  await old.orch.flowStart(1, 10); await until(() => old.ran.length === 1 && !old.flow.active.has(1), '10 이 끝남'); await old.calm();
  old.flow.active.set(1, { kind: 'plan', stageId: 's1' }); // 할 일을 살펴보는 중
  assert.equal((await old.orch.flowNote(1, 10, '글자를 키워 줘')).how, 'queued');
  old.flow.active.delete(1);
  const x = await restart(old);
  try {
    await until(() => x.ran.length === 1 && !x.flow.active.has(1), '지시를 담아 다시 함'); await x.calm();
    assert.ok(x.ran[0].includes('글자를 키워 줘'));
    assert.deepEqual([x.screen(), held(x), x.orch.flowState(1).results.map((r) => r.taskId)], [[], [], [10]]);
  } finally { x.done(); }
});

test('하는 중에 더한 지시와 보내기 전에 끊긴 지시는 앱이 갑자기 꺼져도 다음 [시작]에 담김', async () => {
  const old = await setup();
  old.run();
  await old.orch.flowStart(1, 10); await until(() => old.ran.length === 1, '10 이 도는 중');
  assert.equal((await old.orch.flowNote(1, 10, '글자를 키워 줘')).how, 'queued');
  const disk = structuredClone(old.disk.store.room(1).flow);
  old.orch.stop(); old.disk.store.setRoom(1, { flow: disk }); // 그 순간의 파일
  const x = await setup({ from: old });
  try {
    await x.orch.flowStart(1, 10); await until(() => x.ran.length === 1, '다시 [시작]');
    assert.ok(x.ran[0].includes('글자를 키워 줘'));
  } finally { x.done(); }
});

test('이미 끝난 할 일의 차례가 오면 어느 할 일인지 말함', async () => {
  const x = await waiting();
  try {
    const said = []; x.orch.on('notice', (_r, text) => said.push(text));
    setTask(x, 12, { status: 'done', revision: 2 });
    await approve(x); await until(() => x.did(13) === 1, '다음 것은 이어서 함');
    assert.ok(said.includes(`「${NAMES[12]}」 할 일은 이미 끝났어요.`), JSON.stringify(said));
  } finally { x.done(); }
});

// ---------- 지시의 주인은 한 곳(carried): 에이전트에게 정말 보낼 때 비로소 빠져요
const NOTE = '글자를 키워 줘';
const notesIn = (disk, id = 10) => (disk.store.room(1).flow?.carried?.[id] || []).map((x) => x.text);
/** 갑자기 죽음: 그 순간의 파일(snap, 없으면 지금)로 앱을 새로 켬 */
async function die(old, o = {}, snap = structuredClone(old.disk.store.room(1).flow)) {
  old.keep.dir = () => ''; // 죽은 앱은 멈추며 줄 보관을 고쳐 쓰지 못해요
  old.orch.stop(); old.disk.store.setRoom(1, { flow: snap });
  return setup({ ...o, from: old });
}
/** 다시 [시작]하면 그 지시가 한 번만 담기는지 */
async function carriesOnce(x, note = NOTE) {
  try {
    if (!x.ran.length && !x.flow.active.has(1) && !x.flow.starting.has(1)) await x.orch.flowStart(1, 10); // 줄에 남은 것은 다시 켜면 이어서 함
    await until(() => x.ran.some((p) => p.includes(note)), '지시가 담김'); await until(() => !x.flow.active.has(1)); await x.calm();
    assert.deepEqual([x.ran.map((p) => p.split(note).length - 1).filter(Boolean), notesIn(x.disk)], [[1], []]);
    assert.equal(x.disk.logs.readLog(1).filter((e) => e.type === 'me' && e.text === note).length, 1, '내 줄은 하나');
  } finally { x.done(); }
}
const aborted = (o) => new Promise((_, no) => { o.signal.addEventListener('abort', () => no(new Error('aborted'))); });
const gateOnce = (o, n, orch) => { if (n > 1) return; orch.acpWide.set('1:kiro', true); throw Object.assign(new Error('묻지 않고 실행해요'), { friendly: true, code: 'flow_gate', acpWide: true, notSent: true }); };
const waitCard = (req) => new Promise((ok) => { req.signal.addEventListener('abort', () => ok('deny')); });

test('보내기 전에 멈춰 확인 카드로 다시 거는 사이 앱이 죽거나, 끄거나, 로그아웃해도 지시가 남아 다음 [시작]에 한 번 담김', async () => {
  for (const how of ['죽음', '끄기', '로그아웃']) {
    let ask = waitCard;
    const old = await setup({ before: gateOnce, answer: (r) => ask(r) });
    old.flow.foreignTurn = async () => 'members'; // 남의 글이 섞인 차례
    await old.orch.flowNote(1, 10, NOTE);
    await until(() => old.flow.cards.has(1), `${how}: 카드`);
    assert.deepEqual([notesIn(old.disk), kept(old)], [[NOTE], [10]], '카드가 떠 있는 동안에도 파일에 있음');
    if (how === '로그아웃') {
      old.orch.setUser(null); await nap(30); old.orch.setUser(ME); ask = async () => 'run'; await old.orch.sync();
      await carriesOnce(old);
    } else await carriesOnce(how === '죽음' ? await die(old) : await restart(old));
  }
});

test('처음 뜬 확인 카드에 답하기 전에 앱이 죽어도 그 [시작]과 지시가 남고, 카드에서 [취소]하면 둘 다 거둠', async () => {
  const o = { wide: true, answer: waitCard };
  const open = async () => { const x = await setup(o); x.flow.foreignTurn = async () => 'members'; const r = x.orch.flowNote(1, 10, NOTE); await until(() => x.flow.cards.has(1), '카드'); return [x, r]; };
  const [old] = await open();
  assert.deepEqual([old.screen(), old.orch.flowState(1).confirming, kept(old), notesIn(old.disk)], [[], 10, [10], [NOTE]]);
  await carriesOnce(await die(old, { answer: async () => 'run' }));
  const [x, r] = await open();
  try {
    x.flow.cards.get(1).abort.abort();
    assert.equal((await r).how, 'cancelled');
    await nap(40);
    assert.deepEqual([kept(x), notesIn(x.disk), x.ran.length], [[], [], 0], '적은 글은 입력칸에 그대로 남으니 두 곳에 두지 않음');
  } finally { x.done(); }
});

test('[시작]을 준비하는 사이 같은 할 일을 또 누르면, 됐다고 답하기 전에 저장해 앱이 죽어도 남음. 그사이 더한 지시는 따로 서서 카드를 [취소]해도 남음', async () => {
  const old = await setup();
  old.shut();
  void old.orch.flowStart(1, 10).catch(() => {});
  await until(() => old.flow.starting.has(1));
  assert.deepEqual(kept(old), []);
  await old.orch.flowStart(1, 10);
  assert.deepEqual([kept(old), old.screen()], [[10], []]);
  const x = await die(old);
  try { await until(() => held(x).length, '까닭과 [시작]이 남음'); assert.deepEqual(held(x), [[10, 'failed']], '건 때의 상태를 적기 전에 꺼짐'); } finally { x.done(); }

  let said = 'deny';
  const y = await setup({ wide: true, answer: async () => said });
  try {
    y.flow.foreignTurn = async () => 'members';
    const open = y.shut();
    const first = y.orch.flowStart(1, 10);
    await until(() => y.flow.starting.has(1));
    await y.orch.flowStart(1, 10);
    assert.equal((await y.orch.flowNote(1, 10, NOTE)).how, 'queued');
    y.flow.runQueued = () => {}; // 취소한 바로 뒤를 봄
    open();
    assert.equal((await first).cancelled, true);
    assert.deepEqual([kept(y), notesIn(y.disk)], [[10], [NOTE]]);
    delete y.flow.runQueued; said = 'run'; y.flow.schedule(1);
    await until(() => y.ran.some((p) => p.includes(NOTE)), '더한 지시로 이어서 함');
  } finally { y.done(); }
});

test('실행 자리를 기다리는 사이 로그아웃하거나, 멈춘 뒤 앱이 죽어도 지시가 남음', async () => {
  const a = await setup(); const freeA = busySlots(a);
  await a.orch.flowNote(1, 10, NOTE); await nap(20);
  a.orch.setUser(null); freeA(); await nap(20); a.orch.setUser(ME); await a.orch.sync();
  await carriesOnce(a);
  const b = await setup(); const freeB = busySlots(b);
  await b.orch.flowNote(1, 10, NOTE); await nap(20);
  b.orch.flowStop(1); await nap(20);
  assert.deepEqual([notesIn(b.disk), kept(b)], [[NOTE], []], '멈추면 줄에서는 빠지고 지시는 남음');
  freeB(true);
  await carriesOnce(await die(b));
});

test('에이전트가 세션을 여는 중(아직 보내지 않음)에 멈추거나 꺼도 지시가 남고, 보낸 뒤에 멈추면 다시 담지 않음', async () => {
  for (const how of ['멈추기', '끄기', '보낸 뒤 멈추기']) {
    const old = await setup({ before: how === '보낸 뒤 멈추기' ? null : aborted });
    if (how === '보낸 뒤 멈추기') old.run();
    await old.orch.flowNote(1, 10, NOTE);
    await until(() => (how === '보낸 뒤 멈추기' ? old.ran.length === 1 : old.flow.active.get(1)?.started), how); await nap(20);
    if (how !== '끄기') { old.orch.flowStop(1); await until(() => !old.flow.active.has(1), '멈춤'); }
    if (how === '보낸 뒤 멈추기') { assert.deepEqual(notesIn(old.disk), []); old.done(); continue; }
    if (how === '멈추기') assert.deepEqual([notesIn(old.disk), old.ran.length], [[NOTE], 0]);
    await carriesOnce(await (how === '끄기' ? restart(old) : die(old)));
  }
});

test('보내기 전에 멈춘 차례를 정리하는 사이 [멈추기]를 누르면 다시 서거나 카드가 뜨지 않음', async () => {
  const x = await setup({ before: gateOnce });
  try {
    const failed = x.flow.workFailed.bind(x.flow); let go;
    x.flow.workFailed = async (...a) => { await new Promise((r) => { go = r; }); return failed(...a); };
    await x.orch.flowNote(1, 10, NOTE);
    await until(() => go, '정리하는 중');
    x.orch.flowStop(1); go();
    await until(() => !x.flow.active.has(1)); await nap(60);
    assert.deepEqual([x.line(), x.cards.length, x.ran.length, notesIn(x.disk)], [[], 0, 0, [NOTE]]);
  } finally { x.done(); }
});

test('저장 하나하나의 바로 뒤에 죽어 봐도 받은 지시가 사라지거나 두 번 담기지 않음', async () => {
  let cases = 0;
  for (let k = 1; k < 40; k++) {
    const old = await setup(); const { setRoom } = old.disk.store;
    let n = 0, snap = null, ran = 0;
    old.disk.store.setRoom = (id, p) => { const r = setRoom(id, p); if (p.flow && ++n === k) { snap = structuredClone(r.flow); ran = old.ran.length; } return r; };
    await old.orch.flowNote(1, 10, NOTE); await until(() => old.ran.length === 1 && !old.flow.active.has(1), '한 번 함'); await old.calm();
    old.disk.store.setRoom = setRoom;
    if (!snap) { old.done(); break; }
    const has = !!snap.carried?.[10], file = JSON.stringify(snap);
    old.orch.stop();
    const x = await die(old, {}, snap);
    try {
      if (!ran) assert.ok(has, `${k}번째 저장: 보내기 전에는 늘 파일에 있음 ${file}`);
      for (const e of x.orch.flowState(1).results) await x.orch.resolveResult(1, e.id, 'discard', {}).catch(() => {});
      await nap(30);
      if (!x.ran.length && x.server.tasks[0].status !== 'done') await x.orch.flowStart(1, 10).catch(() => {});
      await until(() => !x.flow.active.has(1) && !x.flow.starting.has(1)); await x.calm();
      if (has) assert.deepEqual([x.ran.map((p) => p.split(NOTE).length - 1).filter(Boolean), notesIn(x.disk)], [[1], []], `${k}번째 저장 뒤 ${file}`);
      else assert.ok(!x.ran.some((p) => p.includes(NOTE)), `${k}번째 저장 뒤: 이미 보낸 지시`);
      cases += 1;
    } finally { x.done(); }
  }
  assert.ok(cases >= 3, `저장 ${cases}번`);
});

test('지시가 여럿이어도 앞의 것을 버리지 않고 모두 담고, 다 합쳐 한도를 넘을 때만 받지 않고 알림', async () => {
  const x = await setup();
  try {
    const free = busySlots(x);
    const all = Array.from({ length: 8 }, (_, i) => `지시${i + 1}번`);
    for (const text of all) await x.orch.flowNote(1, 10, text);
    assert.deepEqual(notesIn(x.disk), all);
    const long = '가'.repeat(4000);
    for (let i = 0; i < 4; i++) await x.orch.flowNote(1, 10, long);
    await assert.rejects(x.orch.flowNote(1, 10, long), (e) => e.friendly && e.code === 'bad_note');
    assert.equal(notesIn(x.disk).length, 12, '받은 것은 그대로');
    free(); await until(() => x.ran.length === 2 && !x.flow.active.has(1), '첫 지시의 차례와 그 뒤 차례'); await x.calm();
    const sent = x.ran.join('\n');
    for (const text of all) assert.equal(sent.split(text).length - 1, 1, text);
    assert.equal(sent.split(long).length - 1, 4, '프롬프트에서도 자르지 않음');
  } finally { x.done(); }
});

test('일하는 중에 끼워 넣으려다 그 차례가 먼저 끝나면, 지시를 새 차례로 이어서 함', async () => {
  const x = await setup();
  try {
    const end = x.run();
    await x.orch.flowStart(1, 10); await until(() => x.ran.length === 1);
    let no; x.orch.steer = () => new Promise((r) => { no = () => r({ ok: false }); });
    const noted = x.orch.flowNote(1, 10, NOTE);
    end(); await until(() => !x.flow.active.has(1), '먼저 끝남'); await x.calm();
    no(); assert.notEqual((await noted).how, 'cancelled');
    await until(() => x.ran.some((p) => p.includes(NOTE)), '이어서 함');
  } finally { x.done(); }
});

test('줄의 할 일을 시작하지 못하면 까닭을 먼저 남기고 줄에서 빼, 그사이 앱이 죽어도 말없이 사라지지 않음', async () => {
  const x = await waiting();
  try {
    const order = [], { setRoom } = x.disk.store;
    x.orch.on('notice', () => order.push('알림'));
    x.disk.store.setRoom = (id, p) => { const before = kept(x), res = setRoom(id, p); if (before.includes(12) && !kept(x).includes(12)) order.push('줄에서 뺌'); return res; };
    const api = x.orch.conn.api;
    x.orch.conn.api = async (...a) => { if (x.flow.starting.get(1)?.taskId === 12) throw Object.assign(new Error('인터넷 연결을 확인해 주세요.'), { friendly: true, code: 'offline' }); return api(...a); };
    await approve(x);
    await until(() => order.length >= 2, '시작하지 못함');
    assert.deepEqual(order.slice(0, 2), ['알림', '줄에서 뺌']);
  } finally { x.done(); }
});

test('다시 켠 뒤 채널을 읽기 전에 누른 [멈추기]도 저장한 줄을 거둠', async () => {
  const old = await waiting();
  const x = await restart(old, { first: (orch) => { assert.equal(orch.flowStop(1), true); } });
  try { await approve(x).catch(() => {}); await nap(80); await x.calm(); assert.deepEqual([kept(x), x.screen(), x.ran.length], [[], [], 0]); } finally { x.done(); }
});

test('줄에 서 있는 할 일에 바로 건 [지시 더하기]가 실패해도, 앞서 건 [시작]은 줄에 남아 차례가 오면 함', async () => {
  const x = await waiting();
  try {
    await approve(x); await until(() => x.did(12) === 1 && !x.flow.active.has(1)); await x.calm();
    assert.deepEqual(kept(x), [13]);
    const api = x.orch.conn.api; let off = true;
    x.orch.conn.api = async (...a) => { if (off && x.flow.starting.get(1)?.taskId === 13) throw Object.assign(new Error('인터넷 연결을 확인해 주세요.'), { friendly: true, code: 'offline' }); return api(...a); };
    const run = x.flow.runQueued; x.flow.runQueued = () => {}; // 실패한 바로 뒤를 봄
    await assert.rejects(x.orch.flowNote(1, 13, NOTE), (e) => e.code === 'offline');
    assert.deepEqual([kept(x), notesIn(x.disk, 13)], [[13], []], '지시는 받지 않았다고 답함');
    off = false; x.flow.runQueued = run;
    await approve(x); await until(() => x.did(13) === 1, '이어서 함');
  } finally { x.done(); }
});

test('거의 함께 두 번 누른 [시작]: 됐다고 답한 둘째는 첫째가 실패해도 줄에 남아 이어서 하고, 한 번만 누른 것은 실패하면 남지 않음', async () => {
  for (const twice of [true, false]) {
    const x = await setup();
    try {
      let off = true, go; const wait = new Promise((r) => { go = r; }), api = x.orch.conn.api;
      x.orch.conn.api = async (...a) => { if (off && x.flow.starting.has(1) && a[0] === 'GET') { await wait; throw Object.assign(new Error('인터넷 연결을 확인해 주세요.'), { friendly: true, code: 'offline' }); } return api(...a); };
      const first = x.orch.flowStart(1, 10).then(() => '', (e) => e.code);
      await until(() => x.flow.starting.has(1));
      if (twice) await x.orch.flowStart(1, 10);
      const run = x.flow.runQueued; x.flow.runQueued = () => {}; // 실패한 바로 뒤를 봄
      go(); assert.equal(await first, 'offline');
      assert.deepEqual(kept(x), twice ? [10] : []);
      off = false; x.flow.runQueued = run; x.flow.schedule(1);
      if (twice) await until(() => x.did(10) === 1, '이어서 함'); else { await nap(60); assert.equal(x.ran.length, 0); }
    } finally { x.done(); }
  }
});

// ---------- 할 수 없게 된 할 일의 지시·답하지 않은 카드·남은 지시의 말
const LOST = '더한 지시를 실행하지 못했어요.', LEFT = '더한 지시는 다시 시작할 때 함께 보내요.';
const heard = (x) => { const said = []; x.orch.on('notice', (_r, text) => said.push(String(text))); return said; };
const lostRows = (x) => x.disk.logs.readLog(1).filter((e) => e.type === 'session' && String(e.text).startsWith(LOST.slice(0, -1))).map((e) => e.text);
const GONE = {
  '남에게 넘어감': (x, id) => setTask(x, id, { ownerId: 2, ownerName: '박동료', revision: 9, ownerAt: new Date().toISOString() }),
  '안 함으로 바뀜': (x, id) => setTask(x, id, { status: 'dropped', revision: 9 }),
  '지워짐': (x, id) => { x.server.tasks.splice(x.server.tasks.findIndex((q) => q.id === id), 1); },
};
for (const [how, gone] of Object.entries(GONE)) {
  test(`더한 지시가 남은 할 일이 ${how}: 적은 글을 기록에 남기고 한 번만 알림(도는 중·줄에 섬·자리를 기다리는 중)`, async () => {
    for (const where of ['도는 중', '줄에 섬', '자리를 기다리는 중']) {
      const x = await setup(), said = heard(x);
      try {
        const free = where === '자리를 기다리는 중' ? busySlots(x) : null, end = free ? null : x.run();
        if (!free) { await x.orch.flowStart(1, where === '도는 중' ? 10 : 12); await until(() => x.ran.length === 1, '도는 중'); }
        await x.orch.flowNote(1, 10, NOTE);
        gone(x, 10); await x.orch.sync(); await nap(30);
        if (free) free(); else { assert.deepEqual([said, notesIn(x.disk)], [[LOST], []], `${where}: 도는 일을 기다리지 않고 바로 알림`); end(); }
        await until(() => !x.flow.active.has(1), '끝남'); await x.calm();
        for (let i = 0; i < 2 && x.orch.flowState(1).results.length; i++) { await approve(x).catch(() => {}); await nap(40); await x.calm(); }
        assert.deepEqual([said, lostRows(x), notesIn(x.disk), kept(x)], [[LOST], [`${LOST.slice(0, -1)}: ${NOTE}`], [], []], where);
        assert.ok(!x.ran.some((p) => p.includes(NOTE)), `${where}: 실행하지 못했다고 한 것은 보내지 않음`);
      } finally { x.done(); }
    }
  });
}

test('지시가 남은 할 일 여럿이 함께 넘어가도 알림은 하나이고, 기록에는 할 일마다 남음', async () => {
  const x = await setup(), said = heard(x);
  try {
    const end = x.run();
    await x.orch.flowStart(1, 10); await until(() => x.ran.length === 1, '도는 중');
    for (const id of [10, 12, 13]) await x.orch.flowNote(1, id, `${id}번 지시`);
    for (const id of [10, 12, 13]) GONE['남에게 넘어감'](x, id);
    await x.orch.sync(); await nap(30); end();
    await until(() => !x.flow.active.has(1), '끝남'); await nap(60); await x.calm();
    assert.deepEqual([said, lostRows(x).length], [[LOST], 3]);
  } finally { x.done(); }
});

test('멈춘 뒤 남은 지시도 단계가 넘어가 다시 시작할 수 없게 되면, 남았다고 하지 않고 실행하지 못했다고 알림', async () => {
  const x = await setup();
  try {
    x.run(); await x.orch.flowStart(1, 10); await until(() => x.ran.length === 1, '도는 중');
    await x.orch.flowNote(1, 12, NOTE); x.orch.flowStop(1); await until(() => !x.flow.active.has(1)); await x.calm();
    assert.deepEqual(x.orch.flowState(1).noted, [12]);
    const said = heard(x);
    x.server.enter('s2'); await x.orch.sync(); await nap(30);
    assert.deepEqual([said, lostRows(x).length, notesIn(x.disk, 12), x.orch.flowState(1).noted], [[LOST], 1, [], []]);
  } finally { x.done(); }
});

test('확인 카드가 뜬 사이 할 일이 넘어갔다 돌아와도, 실행하지 못했다고 알린 지시는 보내지 않음', async () => {
  let answer; const x = await setup({ wide: true, answer: () => new Promise((ok) => { answer = ok; }) }), said = heard(x);
  try {
    x.flow.foreignTurn = async () => 'members';
    const free = x.run(); x.flow.active.set(1, { kind: 'plan', stageId: 's1' });
    await x.orch.flowNote(1, 10, NOTE); x.flow.active.delete(1); free(); x.flow.runQueued(1);
    await until(() => answer, '카드');
    const task = x.server.tasks.find((q) => q.id === 10);
    x.flow.tidyNotes(1, x.server.tasks.filter((q) => q !== task), { stage: { id: 's1' } }, 1); // 넘어간 동안 읽은 채널
    assert.deepEqual([said, notesIn(x.disk)], [[LOST], []]);
    answer('run'); await until(() => x.ran.length === 1 && !x.flow.active.has(1), '돎');
    assert.ok(!x.ran[0].includes(NOTE));
  } finally { x.done(); }
});

test('답하지 않은 확인 카드의 할 일은, 다시 켰을 때 카드가 필요 없어졌어도 혼자 시작하지 않고 까닭과 [시작]을 남김. 적지 않은 앞 판의 줄도 같음', async () => {
  for (const [how, off, why] of [['끔', restart, 'card'], ['죽음', die, 'card'], ['앞 판의 줄', (old, o) => { const snap = structuredClone(old.disk.store.room(1).flow); for (const q of snap.line) delete q.card; return die(old, o, snap); }, 'failed']]) {
    const old = await setup({ wide: true, answer: waitCard });
    old.flow.foreignTurn = async () => 'members';
    void old.orch.flowStart(1, 10).catch(() => {});
    await until(() => old.flow.cards.has(1), '카드'); await nap(30);
    const x = await off(old, { first: (orch) => { orch.flowForeignKind = () => ''; } }); // 꺼진 사이 링크를 지움
    try {
      await until(() => held(x).length || x.ran.length, '정해짐'); await nap(60); await x.calm();
      assert.deepEqual([held(x), x.ran.length, x.cards.length, kept(x)], [[[10, why]], 0, 0, []], how);
      if (why === 'card') assert.equal(startHeld(x.orch.flowState(1), 10).why, '확인 카드에 답하지 않아 시작하지 않았어요.');
      await x.orch.flowStart(1, 10);
      await until(() => x.ran.length === 1, '[시작]을 누르면 함');
      assert.deepEqual(held(x), []);
    } finally { x.done(); }
  }
});

test('에이전트의 설정 때문에 뜬 카드도 답하지 않았으면, 다시 켠 뒤 그 설정이 풀려도 혼자 시작하지 않음', async () => {
  const old = await setup({ before: gateOnce, answer: waitCard });
  old.flow.foreignTurn = async () => 'members';
  await old.orch.flowStart(1, 10); await until(() => old.flow.cards.has(1), '카드'); await nap(30);
  const x = await restart(old);
  try { await until(() => held(x).length || x.ran.length, '정해짐'); await nap(60); assert.deepEqual([held(x), x.ran.length], [[[10, 'card']], 0]); } finally { x.done(); }
});

test('더한 지시가 많이 모였으면 무엇이 문제인지 말하고, 도는 차례에 바로 넣을 수 있으면 막지 않음', async () => {
  const x = await setup();
  try {
    const end = x.run();
    await x.orch.flowStart(1, 10); await until(() => x.ran.length === 1, '도는 중');
    for (let i = 0; i < 4; i++) await x.orch.flowNote(1, 10, '가'.repeat(3999));
    await x.orch.flowNote(1, 10, '나'.repeat(3990));
    await assert.rejects(x.orch.flowNote(1, 10, '버튼 색을 파랑으로'), { code: 'bad_note', message: '더한 지시가 많이 모였어요. 앞의 지시가 끝난 뒤 다시 보내 주세요.' });
    x.orch.steer = async () => ({ ok: true });
    assert.equal((await x.orch.flowNote(1, 10, '버튼 색을 파랑으로')).how, 'steered');
    assert.equal(notesIn(x.disk).length, 5);
    end();
  } finally { x.done(); }
});

test('[멈추기] 뒤 정리하는 중에 더한 지시는 이어서 한다고 하지 않고, 다시 시작할 때 보낸다고 그 할 일 줄에서만 말함', async () => {
  for (const late of [false, true]) { // late: 끼워 넣는 답을 기다리는 사이 멈추고 정리까지 끝남
    const x = await setup(), said = heard(x);
    try {
      x.run(); await x.orch.flowStart(1, 10); await until(() => x.ran.length === 1, '도는 중');
      let no; if (late) x.orch.steer = () => new Promise((ok) => { no = () => ok({ ok: false }); });
      let p; if (late) { p = x.orch.flowNote(1, 10, NOTE); await until(() => no); }
      x.orch.flowStop(1);
      if (late) { await until(() => !x.flow.active.has(1), '정리함'); no(); } else p = x.orch.flowNote(1, 10, NOTE);
      assert.equal((await p).how, 'left');
      await until(() => !x.flow.active.has(1), '정리함'); await nap(30);
      assert.deepEqual([said, notesIn(x.disk), startHeld(x.orch.flowState(1), 10)], [[], [NOTE], { why: LEFT }]);
    } finally { x.done(); }
  }
});

test('끼워 넣는 답을 기다리는 사이 같은 할 일의 다음 차례가 시작돼도 지시가 말없이 사라지지 않음', async () => {
  const x = await setup();
  try {
    const end = x.run();
    await x.orch.flowStart(1, 10); await until(() => x.ran.length === 1, '도는 중');
    await x.orch.flowNote(1, 10, '먼저 더한 지시');
    let no; const steer = x.orch.steer; x.orch.steer = () => new Promise((ok) => { no = () => ok({ ok: false }); });
    const p = x.orch.flowNote(1, 10, NOTE); await until(() => no);
    end(); const again = x.run(); await until(() => x.ran.length === 2, '다음 차례');
    x.orch.steer = steer; no();
    assert.equal((await p).how, 'queued');
    again(); await until(() => x.ran.length === 3, '그 지시로 이어서 함');
    assert.deepEqual(x.ran.map((q) => q.split(NOTE).length - 1), [0, 0, 1]);
  } finally { x.done(); }
});

test('[시작 취소]·[멈추기]·보내기 허용 철회 뒤 남은 지시는 그 할 일의 줄에 보이고, 다시 [시작]하면 사라짐', async () => {
  for (const [how, off] of [['시작 취소', (x) => x.orch.flowUnqueue(1, 12)], ['멈추기', (x) => x.orch.flowStop(1)], ['철회', offKiro]]) {
    const x = await setup();
    try {
      const end = x.run();
      await x.orch.flowStart(1, 10); await until(() => x.ran.length === 1, '도는 중');
      await x.orch.flowNote(1, 12, NOTE);
      assert.deepEqual([x.orch.flowState(1).noted, startHeld(x.orch.flowState(1), 12)], [[], null], '기다리는 동안에는 기다린다는 말만');
      off(x); await nap(30); end(); await until(() => !x.flow.active.has(1)); await x.calm();
      const flow = x.orch.flowState(1);
      assert.deepEqual([flow.noted, startHeld(flow, 12), startHeld(flow, 13)], [[12], { why: LEFT }, null], how);
      for (const e of flow.results) await x.orch.resolveResult(1, e.id, 'approve', {});
      await x.orch.flowStart(1, 12); await until(() => x.did(12) === 1, '다시 시작'); await x.calm();
      assert.deepEqual([x.orch.flowState(1).noted, x.ran.at(-1).includes(NOTE)], [[], true]);
    } finally { x.done(); }
  }
});

test('이어받은 확인 카드가 뜬 채 앱을 꺼도 끌 때마다 알리지 않고, 사람이 [취소]하면 남은 지시를 그 할 일 줄에서만 말함', async () => {
  const wide = { wide: true, asking: true, answer: waitCard, first: (orch) => { orch.flow.foreignTurn = async () => 'members'; } };
  let x = await setup(wide); x.flow.foreignTurn = async () => 'members';
  void x.orch.flowNote(1, 10, NOTE).catch(() => {}); await until(() => x.flow.cards.has(1), '카드'); await nap(30);
  for (let i = 0; i < 2; i++) {
    x = await restart(x, wide); await until(() => x.flow.cards.has(1), '이어받은 카드');
    const said = heard(x); await x.orch.stopForQuit(300); x.orch.stop(); await nap(40);
    assert.deepEqual(said, []); x = await setup({ ...wide, from: x }); await until(() => x.flow.cards.has(1), '다시 카드');
  }
  try { const said = heard(x); x.flow.cards.get(1).abort.abort(); await nap(60); assert.deepEqual([said, notesIn(x.disk), startHeld(x.orch.flowState(1), 10)], [[], [NOTE], { why: LEFT }]); } finally { x.done(); }
});

test('사용 한도에 걸린 차례의 지시: 에이전트가 아무것도 하지 않았으면 다음 [시작]에 한 번 더 담고, 조금이라도 했으면 두 번 보내지 않음', async () => {
  for (const did of [null, { id: 'n1', kind: 'notice', tone: 'error', text: '한도' }, { id: 't1', kind: 'text', text: '살펴볼게요' }, { id: 'c1', kind: 'tool', tool: 'read', label: '읽기', status: 'done' }]) {
    const x = await setup({ after: async (o, n) => { if (n > 1) return; if (did) o.onPart(did); throw Object.assign(new Error('한도'), { friendly: true, code: 'ai_limit', resetAt: Date.now() - 60e3 }); } });
    try {
      await x.orch.flowNote(1, 10, NOTE); await until(() => x.ran.length === 1 && !x.flow.active.has(1), '한도에 걸림'); await nap(30);
      const again = !did || did.kind === 'notice';
      assert.deepEqual([notesIn(x.disk), x.orch.flowState(1).noted], again ? [[NOTE], [10]] : [[], []], did?.kind);
      x.flow.pauses.clear(); x.flow.setLocal(1, { paused: null });
      await x.orch.flowStart(1, 10); await until(() => x.ran.length === 2, '다시 시작');
      assert.equal(x.ran[1].includes(NOTE), again, did?.kind);
      assert.equal(x.disk.logs.readLog(1).filter((e) => e.type === 'me' && e.text === NOTE).length, 1, '내 줄은 하나');
    } finally { x.done(); }
  }
});

// ---------- 멈춘 뒤 남은 지시(자동 진행을 꺼 둔 채널도 같음)
const OVER = { ...GONE, '직접 끝냄': (x, id) => setTask(x, id, { status: 'done', revision: 9 }), '단계가 넘어감': (x) => x.server.enter('s2') };
for (const [how, over] of Object.entries(OVER)) test(`[멈추기] 뒤 남은 지시, 할 일이 ${how}: 실행하지 못했다고 한 번 알리고, 그 줄에 "다시 시작할 때"가 남지 않음`, async () => {
  const x = await setup(), said = heard(x);
  try {
    const shown = []; x.orch.on('flow', (_r, state) => shown.push(state));
    x.run(); await x.orch.flowStart(1, 10); await until(() => x.ran.length === 1, '도는 중');
    await x.orch.flowNote(1, 10, NOTE); x.orch.flowStop(1); await until(() => !x.flow.active.has(1)); await x.calm();
    assert.deepEqual([said, startHeld(x.orch.flowState(1), 10)], [[], { why: LEFT }]);
    const row = flowStartRow(shown.at(-1)); assert.deepEqual([row.taskId, row.sub, row.buttons], [10, LEFT, ['note', 'start']], '작업 공간의 시작 줄에도');
    over(x, 10); x.server.tasksChanged(); await nap(40); await x.calm();
    assert.deepEqual([said, lostRows(x).length, notesIn(x.disk), startHeld(x.orch.flowState(1), 10)], [[LOST], 1, [], null]);
    assert.equal(startHeld(shown.at(-1), 10), null, '화면에도 다시 그리게 알림');
  } finally { x.done(); }
});

test('지시만 남긴 채 앱을 끈 사이 할 일이 넘어갔으면, 다시 켤 때 채널을 열지 않아도 실행하지 못했다고 한 번 알림', async () => {
  const old = await setup();
  old.run(); await old.orch.flowStart(1, 10); await until(() => old.ran.length === 1, '도는 중');
  await old.orch.flowNote(1, 10, NOTE); old.orch.flowStop(1); await until(() => !old.flow.active.has(1)); await old.calm();
  const said = [], x = await restart(old, { change: (o) => GONE['남에게 넘어감'](o, 10), first: (orch) => { orch.on('notice', (_r, text) => said.push(text)); } });
  try { assert.deepEqual([said.filter((q) => q === LOST).length, lostRows(x).length, notesIn(x.disk), x.orch.flowState(1).noted], [1, 1, [], []]); } finally { x.done(); }
});

test('도는 중 할 일이 넘어간 뒤 그 차례가 실패·멈춤으로 끝나도 "다시 시작할 때 보내요"라고 하지 않음', async () => {
  for (const how of ['실패', '멈춤']) {
    let fail; const x = await setup({ after: () => (how === '실패' ? new Promise((_, no) => { fail = () => no(Object.assign(new Error('연결이 끊겼어요'), { friendly: true })); }) : null) }), said = heard(x);
    try {
      x.run(); await x.orch.flowStart(1, 10); await until(() => x.ran.length === 1, '도는 중');
      await x.orch.flowNote(1, 10, NOTE); GONE['남에게 넘어감'](x, 10); x.server.tasksChanged(); await nap(30);
      if (fail) fail(); else x.orch.flowStop(1);
      await until(() => !x.flow.active.has(1), '끝남'); await x.calm();
      assert.deepEqual([said.filter((q) => q === LOST).length, said.includes(LEFT), lostRows(x).length, x.orch.flowState(1).noted], [1, false, 1, []], how);
    } finally { x.done(); }
  }
});

test('보관한 채널의 남은 지시는 지우지 않고 보이지만 않다가, 보관을 해제하면 다시 보임', async () => {
  const x = await setup(), said = heard(x);
  try {
    x.run(); await x.orch.flowStart(1, 10); await until(() => x.ran.length === 1, '도는 중');
    await x.orch.flowNote(1, 10, NOTE); x.orch.flowStop(1); await until(() => !x.flow.active.has(1)); await x.calm();
    for (const [archived, noted] of [[true, []], [false, [10]]]) {
      x.server.room.archived = archived; x.server.broadcast('room.changed', x.server.room); await nap(40); await x.calm();
      assert.deepEqual([x.orch.flowState(1).noted, notesIn(x.disk), said], [noted, [NOTE], []]);
    }
  } finally { x.done(); }
});

test('시작했지만 아직 보내지 않은 사이 동의를 거두면, 다시 허용해도 앞서 누른 [시작]은 이어지지 않음', async () => {
  for (const at of ['채널 읽기', '진행 중으로 바꾸기', '참고 문서 읽기']) {
    const off = []; const x = await setup({ consentOff: async () => [...off] });
    let go, hit = false; const wait = new Promise((ok) => { go = ok; });
    const stand = async (here) => { if (here && !hit && x.flow.active.get(1)?.started) { hit = true; await wait; } };
    const api = x.orch.conn.api; x.orch.conn.api = async (method, path, body) => { const r = await api(method, path, body); await stand(at === '채널 읽기' ? method === 'GET' && path === '/api/rooms/1' : at === '진행 중으로 바꾸기' && method === 'PATCH'); return r; };
    if (at === '참고 문서 읽기') { x.server.room.link = 'https://example.com/a'; x.orch.readDocument = async (url) => { await stand(true); return { url, title: '문서', text: '문서' }; }; }
    try {
      await x.orch.flowStart(1, 10); await until(() => hit, at);
      const grants = workGrants('kiro', { roomId: 1 }); off.push(...grants); offKiro(x); await nap(10);
      off.length = 0; x.orch.withdraw({ grants, off: [] }); go();
      await until(() => !x.flow.active.has(1), '멈춤'); await x.calm();
      assert.deepEqual([x.ran.length, x.server.tasks.find((q) => q.id === 10).status], [0, 'todo'], at);
      await x.orch.flowStart(1, 10); await until(() => x.ran.length === 1, '사람이 다시 누르면 시작');
    } finally { x.done(); }
  }
});

test('줄에서 차례가 와 뜬 확인 카드를 둔 채 앱을 꺼도 바로 꺼지고, 그 [시작]은 줄에 남음', async () => {
  let x = await setup({ wide: true, answer: waitCard }); x.flow.foreignTurn = async () => 'members';
  const free = x.run(); x.flow.active.set(1, { kind: 'plan', stageId: 's1' });
  await x.orch.flowStart(1, 12); x.flow.active.delete(1); free(); x.flow.runQueued(1);
  await until(() => x.flow.cards.has(1), '카드'); await nap(20);
  const from = Date.now(); await x.orch.stopForQuit(4000);
  try { assert.ok(Date.now() - from < 1500, `${Date.now() - from}ms`); assert.deepEqual(kept(x), [12]); } finally { x.done(); }
});

// ---------- 도는 차례에 끼워 넣은 지시(실제 orch.steer): 다시 보낼 말은 보류 줄 한 곳에만 남고 할 일에는 담지 않아요(정함 196). 두 곳에 남으면 [시작]과 [보내기]로 두 번 가요
const MORE = '버튼 색을 파랑으로', NEXT = '아이콘은 그대로 둬';
/** 첫 차례가 통로를 열고 end({ fate, did, limit }) 까지 도는 플랫폼. fate: 끼워 넣은 말의 끝('' 이면 알리지 않음, 말마다 다르면 배열), did: 그 뒤에 한 일이 있는지 */
function channel({ tells = true, ai = 'claude' } = {}) {
  const c = { fates: [], gate: null };
  c.opts = { ai, after: async (q, n) => {
    if (n > 1) return;
    q.onSteer({ tells, send: async (_text, _id, { onFate }) => { c.fates.push(onFate); await c.gate; return true; } });
    const { fate = '', did = false, limit = true } = await new Promise((ok, no) => { c.end = ok; q.signal.addEventListener('abort', () => no(new Error('aborted'))); });
    c.fates.forEach((tell, i) => { const f = Array.isArray(fate) ? fate[i] : fate; if (f) tell(f); });
    if (did) q.onPart({ id: 't1', kind: 'text', text: '살펴볼게요' });
    q.onSteer(null);
    if (limit) throw Object.assign(new Error('한도'), { friendly: true, code: 'ai_limit', resetAt: Date.now() - 60e3 });
  } };
  return c;
}
const lined = (x) => (x.orch.waiting.get(1) || []).map((q) => `${q.held ? '‖' : ''}${q.text}`);
const myRows = (x, text) => x.disk.logs.readLog(1).filter((e) => e.type === 'me' && e.text === text).length;
const goes = (x, text) => x.ran.map((p) => p.split(text).length - 1);
const steering = async (c) => { const x = await setup(c.opts); await x.orch.flowNote(1, 10, NOTE); await until(() => c.end && x.orch.steers.has(1), '도는 중'); return x; };
const ended = async (x) => { await until(() => !x.flow.active.has(1), '끝남'); await nap(30); };
/** 다시 [시작]하고 끝난 뒤 보류된 말을 차례대로 [보내기] */
async function goOn(x, from = x.ran.length) {
  x.flow.pauses.clear(); x.flow.setLocal(1, { paused: null });
  await x.orch.flowStart(1, 10); await until(() => x.ran.length > from, '다시 시작'); await ended(x); await x.calm();
  for (let n = x.ran.length, left; (left = (x.orch.waiting.get(1) || [])[0]); n += 1) { x.orch.queueAction(1, left.id, 'send'); await until(() => x.ran.length > n, '보냄'); await x.calm(); }
}

for (const ai of ['claude', 'codex']) test(`${ai}: 끼워 넣은 지시를 읽지 못했거나 한도로 아무것도 못 했으면 보류 줄에만 남아 한 번 더 가고, 읽고 일했으면 다시 가지 않음. 내 줄은 늘 하나`, async () => {
  const cases = [];
  for (const limit of [true, false]) for (const did of [false, true]) for (const fate of ['unread', 'unknown', 'read', '']) if (limit || !did) cases.push({ limit, did, fate });
  cases.push({ tells: false, limit: true, did: false }, { tells: false, limit: true, did: true }, { tells: false, limit: false }); // 읽었는지 알려 주지 않는 통로: 넣은 때 읽은 것
  for (const { tells = true, ...how } of cases) {
    const c = channel({ ai, tells }), x = await steering(c), at = JSON.stringify({ tells, ...how });
    try {
      assert.equal((await x.orch.flowNote(1, 10, MORE)).how, 'steered');
      c.end(how); await ended(x);
      const read = !tells || how.fate === 'read', again = read ? !!how.limit && !how.did : true;
      assert.deepEqual([notesIn(x.disk), lined(x), myRows(x, MORE)], [how.limit && !how.did ? [NOTE] : [], again ? [`‖${MORE}`] : [], again ? 0 : 1], at);
      if (how.limit) await goOn(x); else for (const q of x.orch.waiting.get(1) || []) { x.orch.queueAction(1, q.id, 'send'); await until(() => x.ran.length === 2, '보냄'); await x.calm(); }
      assert.deepEqual(goes(x, MORE), how.limit ? again ? [0, 0, 1] : [0, 0] : again ? [0, 1] : [0], at);
      assert.deepEqual([myRows(x, MORE), myRows(x, NOTE), lined(x), notesIn(x.disk), x.keep.take()], [1, 1, [], [], []], at);
    } finally { x.done(); }
  }
});

test('넣었다는 답이 그 차례가 한도로 끝난 뒤에 와도 보류 줄 한 곳에만 남음', async () => {
  for (const fate of ['unread', 'unknown', 'read', '']) {
    const c = channel(), x = await steering(c);
    try {
      let open; c.gate = new Promise((ok) => { open = ok; });
      const sent = x.orch.flowNote(1, 10, MORE); await until(() => c.fates.length, '넣는 중');
      c.end({ fate }); await ended(x); open();
      assert.equal((await sent).how, 'steered', fate); await nap(30);
      assert.deepEqual([notesIn(x.disk), lined(x), myRows(x, MORE)], [[NOTE], [`‖${MORE}`], 0], fate);
      await goOn(x);
      assert.deepEqual([goes(x, MORE), myRows(x, MORE), lined(x)], [[0, 0, 1], 1, []], fate);
    } finally { x.done(); }
  }
});

test('읽은 말과 읽지 않은 말이 섞인 채 한도로 아무것도 못 했으면 보낸 차례대로 보류됨', async () => {
  const c = channel(), x = await steering(c);
  try {
    await x.orch.flowNote(1, 10, MORE); await x.orch.flowNote(1, 10, NEXT);
    c.end({ fate: ['read', 'unread'] }); await ended(x);
    assert.deepEqual([lined(x), myRows(x, MORE), myRows(x, NEXT)], [[`‖${MORE}`, `‖${NEXT}`], 0, 0]);
    await goOn(x);
    assert.deepEqual([goes(x, MORE), goes(x, NEXT)], [[0, 0, 1, 0], [0, 0, 0, 1]]);
  } finally { x.done(); }
});

test('받았다는 답보다 읽음이 먼저 온 지시도 한도로 아무것도 못 했으면 보낸 차례대로 보류됨', async () => {
  const c = channel({ ai: 'codex' }), x = await steering(c);
  try {
    let open; c.gate = new Promise((ok) => { open = ok; });
    const sent = x.orch.flowNote(1, 10, MORE); await until(() => c.fates.length, '넣는 중');
    c.fates[0]('read'); open(); await sent;
    await x.orch.flowNote(1, 10, NEXT);
    c.end({ fate: ['', 'unread'] }); await ended(x);
    assert.deepEqual(lined(x), [`‖${MORE}`, `‖${NEXT}`]);
  } finally { x.done(); }
});

test('읽었던 지시를 돌려놓을 때 기록의 줄보다 줄 보관에 먼저 남김(그 사이 앱이 꺼져도 글이 남음)', async () => {
  const c = channel(), x = await steering(c);
  try {
    await x.orch.flowNote(1, 10, MORE);
    const file = join(x.base, 'keep', 'queue.bin'), unsay = x.orch.wordUnsay.bind(x.orch), kept = [];
    x.orch.wordUnsay = (word) => { kept.push(existsSync(file) && readFileSync(file, 'utf8').includes(MORE)); return unsay(word); };
    c.end({ fate: 'read' }); await ended(x);
    assert.deepEqual(kept, [true]);
  } finally { x.done(); }
});

const BREAKS = {
  '채널을 보관했다 해제함': async (x) => { for (const archived of [true, false]) { x.server.room.archived = archived; x.server.broadcast('room.changed', x.server.room); await nap(60); } return x; },
  '앱을 껐다 켬': (x) => restart(x),
  '앱이 갑자기 꺼짐': async (x) => { x.keep.flush(); return die(x); },
  '채널에서 나감': async (x) => { x.orch.dropRoom(1); await nap(30); return x; },
};
for (const [how, cut] of Object.entries(BREAKS)) for (const fate of ['unread', 'unknown', 'read', '']) for (const early of [true, false]) {
  test(`끼워 넣은 지시(${fate || '알리지 않음'})가 ${early ? '아직 정해지기 전에' : '한도로 돌아온 뒤'} ${how}: 한 곳에만 남아 한 번만 감`, async () => {
    const c = channel(), old = await steering(c); let x = old;
    try {
      await x.orch.flowNote(1, 10, MORE);
      if (!early) { c.end({ fate }); await ended(x); }
      const was = x.ran.length;
      x = await cut(x);
      if (early && x === old) { c.end({ fate }); await ended(x); }
      const where = [lined(x), x.keep.take().map((q) => q.text), notesIn(x.disk).filter((q) => q === MORE)];
      if (how === '채널에서 나감') { assert.deepEqual(where, [[], [], []]); return; }
      assert.deepEqual(where, x === old ? [[`‖${MORE}`], [], []] : [[], [MORE], []], '보류 줄이나 입력칸 한 곳');
      if (x === old) assert.equal(myRows(x, MORE), 0);
      await goOn(x, x === old ? was : 0);
      assert.equal(goes(x, MORE).reduce((a, b) => a + b, 0), x === old ? 1 : 0, '입력칸의 글은 저절로 가지 않음');
      assert.equal(myRows(x, NOTE), 1);
    } finally { x.done(); }
  });
}

test('사용 한도로 멈춘 채 앱을 다시 켜도, 풀리는 때가 오면 걸어 둔 줄이 이어서 시작함', async () => {
  const old = await waiting(); old.orch.closing = true; await approve(old); await nap(60); // 결과를 확인하자마자 끔
  const x = await restart(old, { change: (o) => o.disk.store.setRoom(1, { flow: { ...o.disk.store.room(1).flow, paused: { until: Date.now() + 500, when: '' } } }) });
  try {
    await nap(150); assert.deepEqual([x.line(), x.did(12)], [[12, 13], 0], '풀리기 전에는 시작하지 않음');
    await until(() => x.did(12) === 1 && !x.flow.active.has(1), '한도가 풀려 12 가 이어서 돎'); await x.calm();
    assert.deepEqual([x.screen(), x.did(13)], [[13], 0]);
  } finally { x.done(); }
});

test('끼워 넣는 답을 기다리는 사이 채널에서 나가면, 지운 자료를 다시 만들지도 남았다고 하지도 않음', async () => {
  const x = await setup(), said = heard(x);
  try {
    x.run(); await x.orch.flowStart(1, 10); await until(() => x.ran.length === 1, '도는 중');
    let no; x.orch.steer = () => new Promise((ok) => { no = () => ok({ ok: false }); });
    const p = assert.rejects(x.orch.flowNote(1, 10, NOTE), { code: 'session_changed' }); await until(() => no);
    x.orch.dropRoom(1); no(); await p; await nap(30);
    assert.deepEqual([said.includes(LEFT), notesIn(x.disk)], [false, []]);
  } finally { x.done(); }
});

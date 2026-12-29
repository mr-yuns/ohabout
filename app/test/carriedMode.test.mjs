// 채널로 가져온 작업의 좁은 승인 방식은 그 작업에만(결정 112): 떠나거나 새로 시작하면 채널은 원래 방식으로, 사람이 칩에서 고른 값이 먼저,
// 가져온 작업은 어느 순간에도(앱을 다시 켜도) 두 곳 가운데 좁은 쪽보다 넓게 돌지 않음. 채널을 지워도 방식을 옮김. 실제 AI 를 부르지 않아요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeServer, fakeDisk, until } from './support/flowHarness.mjs';
import { SoloStore } from '../electron/soloStore.mjs';
import { soloKey } from '../electron/soloScope.mjs';
import { AgentChats } from '../electron/agentChats.mjs';
import { Workspaces } from '../electron/workspace.mjs';
import { purgeRoom, sweepWorkspaces } from '../electron/roomPurge.mjs';
import { CHAT_PLATFORM_IDS } from '../electron/agentPlatforms.mjs';
import { prefsWithAiOptions, rememberedAfterSave, storedAiOptions } from '../electron/aiOptions.mjs';
import { claudeOptions } from '../electron/ai/claude.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const me = { id: 1, name: '윤시험', email: 'me@test.local' };
const home = mkdtempSync(join(tmpdir(), 'carried-'));
after(() => rmSync(home, { recursive: true, force: true }));
let seq = 0;
const ACP_SETTINGS = [{ id: 'mode', category: 'mode', name: 'Mode', options: [{ value: 'default', name: 'Default' }, { value: 'plan', name: 'Plan' }, { value: 'yolo', name: 'YOLO', description: 'Auto-approves all tools' }] }];

/** 앱 하나. was 를 주면 같은 자료로 다시 켬 */
function open(t, { ai, prefs = {}, room = {}, was = null }) {
  const dir = was?.dir || join(home, `t${++seq}`), work = join(dir, 'work');
  mkdirSync(work, { recursive: true });
  const store = new SoloStore(join(dir, 'solo-meta'));
  store.setScope('http://test.local', me.id);
  const disk = was?.disk || fakeDisk({ folder: work, room });
  const x = { dir, work, store, disk, prefs: was?.prefs || prefs, runs: [], events: [] };
  x.workspaces = new Workspaces({ root: () => join(dir, 'ws'), server: () => 'http://test.local', userId: () => me.id });
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai }], flow: false, title: '주문' });
  const run = async (o) => { x.runs.push(o); o.onSession?.(o.sessionId || o.threadId || 'new-1'); return { text: '답', sessionId: o.sessionId || 'new-1', threadId: o.threadId || 'new-1', parts: [], ...(x.modes ? { modes: x.modes } : {}) }; };
  x.orch = new Orchestrator({
    connection: server.connect(me), deviceId: 'd1', liveDelay: 5, undoDir: join(dir, 'undo'), askApproval: async () => 'deny',
    deps: {
      store: disk.store, logs: disk.logs, workspaces: x.workspaces, claudeUserMode: () => '', codexOwn: async () => 'auto', ownAccess: { codex: async () => ({}) }, localAgentAllowed: () => true, acpSettings: () => ({ settings: ACP_SETTINGS }),
      runners: { claude: run, codex: run, acp: run }, codexApi: { terminals: async () => [], running: () => [], clean: async () => ({ ended: [], all: true }) },
      sessionApi: { claudeTitle: async () => '', claudeRename: async () => {}, codexName: async () => {} },
      solo: { store, chats: new AgentChats(join(dir, 'chats')), api: { listClaude: async () => [], listCodex: async () => [], claudeElsewhere: async () => [] }, home: dir, confirm: async () => ({ ok: true }) },
    },
  });
  x.orch.on('error', () => {});
  x.orch.on('options', (...a) => x.events.push(a));
  x.orch.prefs = () => x.prefs;
  x.orch.checkConsent = async () => {};
  x.orch.setUser(me);
  x.orch.setAiAvailability(Object.fromEntries(CHAT_PLATFORM_IDS.map((id) => [id, { available: true, connected: true, login: 'local' }])));
  x.orch.roomAi.set(1, ai);
  server.attach(me.id, x.orch);
  t.after(() => x.orch.stop());
  x.again = () => { x.orch.stop(); return open(t, { ai, was: x }); };
  x.put = (id, options) => { store.put(soloKey(ai, id), { ai, sessionId: id, cwd: work, submitted: true, options }); return soloKey(ai, id); };
  x.desk = () => x.workspaces.open(1, { folder: work, platform: ai, title: '주문' });
  x.adopt = async (id) => x.orch.adoptSession(1, { ai, sessionId: id, folder: work, own: await x.orch.ownModeOf(ai, work) });
  x.channel = () => x.orch.pickedOptions(1, ai);
  x.home = (id) => x.orch.pickedOptions(x.orch.solo.keyFor(ai, id), ai);
  return x;
}
const settle = () => new Promise((r) => setTimeout(r, 20));
const mode = (o, k) => (k === 'config' ? o.config?.mode || '' : o[k] || '');
const opt = (k, v) => (k === 'config' ? { config: { mode: v } } : { [k]: v });

const CASES = [['claude', 'permission', 'plan', 'auto', 'acceptEdits'], ['claude', 'permission', 'default', 'auto', 'plan'], ['codex', 'approval', 'read-only', 'auto', 'full-access'], ['codex', 'collab', 'plan', '', ''], ['cursor', 'approval', '', 'acceptEdits', 'bypassPermissions'], ['cursor', 'config', 'plan', 'yolo', 'default']];
for (const [ai, k, narrow, wide, other] of CASES) {
  for (const set of ['기억한 값', '채널에서 고른 값']) test(`${ai} ${k} ${narrow || '매번 묻기'}: 가져온 작업에만 좁고, 새 작업·다음에 가져온 작업·그 작업이 돌아간 뒤에는 번지지 않음(${set})`, async (t) => {
    const x = open(t, { ai, ...(set === '기억한 값' ? { prefs: { aiOptions: { [ai]: opt(k, wide) } } } : { room: { aiOptions: { [ai]: { model: 'm', ...opt(k, wide) } } } }) });
    await x.desk();
    const before = structuredClone(x.disk.store.room(1).aiOptions);
    x.put('a', opt(k, narrow)); x.put('b', opt(k, wide));
    await x.adopt('a');
    assert.equal(mode(x.channel(), k), narrow, '가져온 작업은 좁은 채로');
    await x.orch.chat(1, '이어서 해 줘');
    assert.equal(k === 'approval' && ai === 'cursor' ? x.runs.at(-1).approval : mode(ai === 'cursor' ? x.runs.at(-1) : x.runs.at(-1).aiOptions, k), narrow, '실제로도 좁게 돎');
    x.orch.newSession(1, ai);
    assert.equal(mode(x.channel(), k), wide, '채널의 새 작업은 원래 방식');
    assert.deepEqual([x.disk.store.room(1).aiOptions || {}, x.disk.store.room(1).modeBefore], [before || {}, undefined], '남은 흔적 없음');
    assert.deepEqual(x.events.at(-1), [1, ai], '칩을 다시 읽게 알림');
    await x.adopt('a');
    await x.adopt('b'); // 바로 바꿔 가져옴
    assert.equal(mode(x.channel(), k), wide);
    x.orch.newSession(1, ai);
    await settle();
    assert.deepEqual([mode(x.home('a'), k), mode(x.home('b'), k)], [narrow, wide]);
  });

  test(`${ai} ${k} ${narrow || '매번 묻기'}: 다시 켜도 좁고, 닫으면 돌아옴. 칩에서 고른 값은 채널의 것`, async (t) => {
    let x = open(t, { ai, prefs: { aiOptions: { [ai]: opt(k, wide) } } });
    await x.desk();
    x.put('a', opt(k, narrow));
    await x.adopt('a');
    x = x.again();
    assert.equal(mode(x.channel(), k), narrow, '다시 켠 뒤');
    x.orch.pickRoomOptions(1, ai, { ...x.channel(), model: 'other' }); // 모델만 바꿈
    assert.equal((await x.orch.closeWorkspace(1, { confirm: async () => true })).closed, true);
    assert.deepEqual([mode(x.channel(), k), x.channel().model], [wide, 'other'], '닫으면 원래 방식, 고른 모델은 그대로');
    if (other === narrow) return;
    await x.desk();
    await x.adopt('a');
    x.orch.pickRoomOptions(1, ai, { ...x.channel(), ...opt(k, other) });
    x.orch.newSession(1, ai);
    assert.equal(mode(x.channel(), k), other, '사이에 사람이 고른 값');
  });
}

// S2A-82: 자리에 방식이 적혀 있지 않으면 기억한 값(다른 작업에서 마지막으로 고른 것)을 따라 말없이 넓어졌음
const LATER = [['claude', 'permission', 'default', 'auto'], ['claude', 'permission', '', 'acceptEdits'], ['codex', 'approval', 'read-only', 'auto'], ['codex', 'approval', '', 'auto'], ['cursor', 'approval', '', 'acceptEdits'], ['cursor', 'config', 'plan', 'default'], ['cursor', 'config', '', 'plan']];
const ran = (x, ai, k) => { const run = x.runs.at(-1); return ai !== 'cursor' ? mode(run.aiOptions, k) : k === 'approval' ? run.approval || '' : mode(run, k); };
for (const [ai, k, first, later] of LATER) {
  const name = `${ai} ${k} ${first || '고르지 않음'}`, remember = (x, v) => { x.prefs = prefsWithAiOptions({}, ai, { model: 'm2', ...opt(k, v) }); }; // 다른 새 작업에서 고름
  const start = (t) => open(t, { ai, prefs: first ? { aiOptions: { [ai]: opt(k, first) } } : {} });

  test(`${name}: 채널로 가져온 작업은 다른 작업에서 ${later} 를 골라도 그대로이고, 이 채널에서 고를 때만 바뀜`, async (t) => {
    let x = start(t);
    await x.desk();
    x.put('a', opt(k, first));
    await x.adopt('a'); // 채널이 따르던 값과 같음
    remember(x, later);
    assert.deepEqual([mode(x.channel(), k), x.channel().model], [first, 'm2'], '방식만 적어 둠');
    x = x.again();
    for (let i = 0; i < 2; i += 1) { await x.orch.chat(1, '이어서'); assert.equal(ran(x, ai, k), first, '실제로도'); }
    // 모델만 바꾼 저장이 다음 새 작업의 시작 값(방식)을 되돌리지 않음
    const picked = { ...x.channel(), model: 'm3' };
    x.orch.pickRoomOptions(1, ai, picked);
    assert.equal(mode({ ...storedAiOptions(x.prefs, ai), ...x.orch.ownPicks(1, ai, picked) }, k), later);
    x.orch.newSession(1, ai);
    assert.deepEqual([mode(x.channel(), k), x.disk.store.room(1).modeBefore], [later, undefined], '고른 적 없는 채널의 새 작업은 기억한 값으로');
    await settle();
    assert.equal(mode(x.home('a'), k), first, '돌아온 작업');
    await x.adopt('a');
    const [pick, rest] = mode(x.channel(), k) === later ? [first, later] : [later, first];
    x.orch.pickRoomOptions(1, ai, { ...x.channel(), ...opt(k, pick) });
    assert.equal(mode(x.channel(), k), pick);
    x.orch.newSession(1, ai);
    remember(x, rest);
    assert.equal(mode(x.channel(), k), pick, '채널에서 고른 것은 채널의 것');
  });

  test(`${name}: 다른 앱에서 만들어 홈에서 이어 쓰는 작업도, 채널을 떠난 작업도 다른 작업에서 고른 값을 따라가지 않음`, async (t) => {
    const x = start(t);
    await x.desk();
    const key = x.put('outside', undefined); // 방식을 고른 적 없는 작업
    const say = async () => x.orch.solo.chat(await x.orch.solo.prepare(key), '말');
    await say();
    remember(x, later);
    await say();
    assert.deepEqual([mode(x.home('outside'), k), ran(x, ai, k)], [first, first], '홈에서 이어 쓰는 작업');
    remember(x, first);
    x.put('gone', undefined);
    await x.adopt('gone');
    x.orch.newSession(1, ai);
    await settle();
    remember(x, later);
    assert.equal(mode(x.home('gone'), k), first, '채널을 떠난 작업');
  });
}

test('다른 앱에서 쓰던 Claude 작업을 가져와도: 이어 여는 실행마다 채널의 승인 방식을 또렷이 넘겨, 작업에 남은 방식이 되살아나지 않음', async (t) => {
  for (const [pick, want] of [['', 'default'], ['default', 'default'], ['plan', 'plan'], ['acceptEdits', 'acceptEdits']]) {
    const x = open(t, { ai: 'claude' });
    await x.desk();
    await x.adopt('outside'); // 이 앱에 기록이 없는 작업
    if (pick) x.orch.pickRoomOptions(1, 'claude', { permission: pick });
    for (const n of [1, 2]) {
      await x.orch.chat(1, '이어서 해 줘');
      const run = x.runs.at(-1);
      assert.deepEqual([x.runs.length, run.sessionId], [n, 'outside']);
      const o = claudeOptions({ mode: 'chat', cwd: x.work, system: '', env: {}, sessionId: run.sessionId, aiOptions: run.aiOptions, userMode: run.userMode });
      assert.deepEqual([o.resume, o.permissionMode, o.allowDangerouslySkipPermissions], ['outside', want, undefined], `${pick || '고르지 않음'} ${n}번째`);
    }
  }
});

test('세션 칸을 바꾸는 어느 순간에 꺼져도, 그때 이어질 작업이 제 방식과 채널 방식 가운데 좁은 쪽보다 넓지 않음', async (t) => {
  const RANK = ['plan', 'default', 'acceptEdits', 'auto', 'bypassPermissions'];
  const x = open(t, { ai: 'claude', room: { aiOptions: { claude: { permission: 'auto' } } } });
  await x.desk();
  const own = { a: 'plan', b: 'auto', c: 'default', d: 'bypassPermissions' };
  for (const [id, m] of Object.entries(own)) x.put(id, { permission: m });
  const look = () => {
    const sid = x.workspaces.session(1, 'claude').id;
    if (sid) assert.ok(RANK.indexOf(x.channel().permission) <= Math.min(RANK.indexOf(own[sid]), RANK.indexOf('auto')), `${sid}: ${x.channel().permission}`);
  };
  const { setRoom } = x.disk.store, set = x.workspaces.setSession.bind(x.workspaces);
  x.disk.store.setRoom = (...a) => { const r = setRoom(...a); look(); return r; };
  x.workspaces.setSession = (...a) => { const r = set(...a); look(); return r; };
  for (const id of ['a', 'b', 'c', 'd', 'a', 'c', 'b', 'a', 'd']) { await x.adopt(id); look(); if (id === 'c') x.orch.newSession(1, 'claude'); }
});

test('계획 승인에서 고른 방식과 에이전트가 바꾼 모드도 가져온 작업에만(좁혀 두지 않은 채널에서는 전처럼 채널에 남음)', async (t) => {
  const c = open(t, { ai: 'claude', room: { aiOptions: { claude: { permission: 'default' } } } });
  await c.desk(); c.put('a', { permission: 'plan' });
  await c.adopt('a');
  c.orch.keepPermission(1, 'auto');
  assert.equal(c.channel().permission, 'auto');
  c.orch.newSession(1, 'claude');
  assert.equal(c.channel().permission, 'default');
  c.orch.keepPermission(1, 'acceptEdits');
  c.orch.newSession(1, 'claude');
  assert.equal(c.channel().permission, 'acceptEdits');
  const x = open(t, { ai: 'codex', room: { aiOptions: { codex: { approval: 'read-only' } } } });
  await x.desk(); x.put('a', { approval: 'auto', collab: 'plan' });
  await x.adopt('a');
  assert.deepEqual([x.channel().approval, x.channel().collab], ['read-only', 'plan']);
  x.orch.keepCodexMode(1, { approval: 'auto' });
  assert.deepEqual([x.channel().approval, x.channel().collab], ['auto', '']);
  x.orch.newSession(1, 'codex');
  assert.deepEqual(x.disk.store.room(1).aiOptions.codex, { approval: 'read-only' });
  const g = open(t, { ai: 'cursor', room: { aiOptions: { cursor: { config: { mode: 'yolo' } } } } });
  await g.desk(); g.put('a', { config: { mode: 'plan' } });
  await g.adopt('a');
  g.modes = { mode: 'default' };
  await g.orch.chat(1, '진행해 줘');
  assert.equal(g.channel().config.mode, 'default');
  g.orch.newSession(1, 'cursor');
  assert.equal(g.channel().config.mode, 'yolo');
});

test('가져온 작업이 있는 채널에서 모델만 바꿔도, 좁은 방식이 다음 새 작업의 시작 값으로 기억되지 않음', async (t) => {
  const x = open(t, { ai: 'claude', prefs: { aiOptions: { claude: { permission: 'auto' } } } });
  await x.desk(); x.put('a', { permission: 'plan' });
  await x.adopt('a');
  const remember = (options) => { x.orch.pickRoomOptions(1, 'claude', options); x.prefs = prefsWithAiOptions(x.prefs, 'claude', rememberedAfterSave(x.prefs, 'claude', { ...storedAiOptions(x.prefs, 'claude'), ...x.orch.ownPicks(1, 'claude', options) })); }; // main.mjs 와 같은 차례
  remember({ ...x.channel(), model: 'haiku' });
  assert.deepEqual([storedAiOptions(x.prefs, 'claude').permission, storedAiOptions(x.prefs, 'claude').model], ['auto', 'haiku']);
  remember({ ...x.channel(), permission: 'acceptEdits' });
  assert.equal(storedAiOptions(x.prefs, 'claude').permission, 'acceptEdits', '고른 것은 기억');
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /else orchestrator\.pickRoomOptions\(scope\.roomId, ai, options\);/);
  assert.match(main, /if \(scope\?\.roomId\) picked = orchestrator\.ownPicks\(scope\.roomId, ai, picked\);/);
  assert.match(main, /orchestrator\.on\('options', \(scope, ai\) => \{ send\('ai:options', \{ ai, \.\.\.\(isSolo\(scope\) \? \{ key: scope \} : \{ roomId: scope \}\) \}\);/);
});

const purge = (x) => purgeRoom(1, { orchestrator: x.orch, approvals: new Map(), chats: { flush() {}, clearRoom() {} }, search: { clearRoom() {} }, bookmarks: { dropRoom() {} }, logs: { dropLog() {} }, aiFiles: { clearRoom() {} }, solo: x.store,
  store: { dropRoom: (id) => x.disk.store.setRoom(id, Object.fromEntries(Object.keys(x.disk.store.room(id)).map((k) => [k, undefined]))) } });
const ENDS = {
  닫기: (x) => x.orch.closeWorkspace(1, { confirm: async () => true }),
  '나감·빠짐': (x) => x.orch.retireWorkspace(1),
  삭제: async (x) => { await purge(x); await x.orch.retireWorkspace(1); },
  '남이 지움·워크스페이스가 없어짐': (x) => sweepWorkspaces({ joined: [], rooms: x.workspaces.rooms(), check: async () => 'gone', retire: (id) => x.orch.retireWorkspace(id) }),
};
for (const [end, go] of Object.entries(ENDS)) test(`채널이 사라져도 채널에서 좁혀 둔 방식은 그 작업에 남음: ${end}`, async (t) => {
  for (const [ai, k, narrow, wide, widest] of [['claude', 'permission', 'default', 'auto', 'bypassPermissions'], ['codex', 'approval', 'read-only', 'auto', 'full-access'], ['cursor', 'approval', '', 'acceptEdits', 'bypassPermissions']]) {
    const x = open(t, { ai, prefs: { aiOptions: { [ai]: opt(k, wide) } }, room: { aiOptions: { [ai]: opt(k, narrow) } } });
    await x.desk();
    x.put('a', opt(k, widest));
    await x.adopt('a');
    await go(x);
    await settle();
    assert.equal(mode(x.home('a'), k), narrow, ai);
    assert.equal(x.workspaces.has(1), false);
  }
});

test('지운 채널의 차례가 끝나지 않아 작업 공간을 바로 정리하지 못해도 방식은 먼저 옮기고, 나중에 정리해도 그대로', async (t) => {
  const x = open(t, { ai: 'claude', prefs: { aiOptions: { claude: { permission: 'auto' } } }, room: { aiOptions: { claude: { permission: 'default' } } } });
  await x.desk(); x.put('a', { permission: 'auto' });
  await x.adopt('a');
  void purge(x); // 정리(retireWorkspace)까지 가지 못하고 꺼져도
  await until(() => x.home('a').permission === 'default');
  x.orch.running.set(1, { label: '일하는 중' });
  assert.deepEqual(await x.orch.retireWorkspace(1, { waitMs: 0 }), { skipped: true });
  x.orch.running.delete(1);
  await x.orch.retireWorkspace(1);
  await settle();
  assert.equal(x.home('a').permission, 'default');
});

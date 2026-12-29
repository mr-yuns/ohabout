// [끝내고 가져오기]를 실물 조정부(Orchestrator·Workspaces·가짜 ACP 에이전트)로 돌려요: 가져오지 못하게 됐으면 지금 작업 공간을 지우지 않고,
// 끊기는 백그라운드 작업이 있으면 창이 말해요. main 의 ai:adoptSession 은 소스를 그대로 떼어 써요(adoptFlow.test.mjs 와 같은 손). git 없는 폴더(direct)만.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onFakeTime } from './support/fakeTime.mjs';
import { FakeServer, fakeDisk } from './support/flowHarness.mjs';
import { SoloStore } from '../electron/soloStore.mjs';
import { AgentChats } from '../electron/agentChats.mjs';
import { AcpPool } from '../electron/ai/acp.mjs';
import { Workspaces } from '../electron/workspace.mjs';
import { Orchestrator } from '../electron/orchestrator.mjs';
import { isAcpPlatform } from '../electron/agentPlatforms.mjs';
import { createI18n, setLocale } from '../core/i18n/index.mjs';
import { thisRoom, roomKind } from '../core/roomTerms.mjs';
import { askedRepeats, workspaceCloseText, workspaceTakeoverText } from '../electron/dialogText.mjs';
import { splitConfirmTitle } from '../src/lib/confirmText.js';
import { deleteRoomAsk, stopsLine, withStops } from '../src/lib/roomExit.js';
import { RoomStates } from '../electron/notifyRules.mjs';

setLocale('ko');
const { t } = createI18n('ko');
const ME = { id: 1, name: '윤시험', email: 'me@test.local' };
const FAKE = fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url));
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

/** onAsk(s, 몇 번째 창, 창) → 그 창의 답 */
async function start(tt, { onAsk = () => true, owner = null } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'adopt-close-')));
  const old = join(base, 'old'), folder = join(base, 'shop');
  mkdirSync(old); mkdirSync(folder); writeFileSync(join(old, 'a.txt'), 'a\n'); writeFileSync(join(folder, 'b.txt'), 'b\n');
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: ME.id, name: ME.name, ai: 'cursor' }], flow: false, title: '로그인' });
  const disk = fakeDisk({ folder: old, room: {} });
  disk.store.rooms = () => [[1, disk.store.room(1)]];
  const workspaces = new Workspaces({ root: () => join(base, 'app', 'workspaces'), server: () => 'http://test.local', userId: () => ME.id });
  const store = new SoloStore(join(base, 'solo-meta'));
  store.setScope('http://test.local', ME.id);
  const pool = new AcpPool({ spawnAgent: (_a, cwd) => spawn(process.execPath, [FAKE], { cwd, env: { ...process.env, FAKE_ACP_PLAIN: '1', FAKE_ACP_LOG: join(base, 'agent.jsonl') }, stdio: ['pipe', 'pipe', 'pipe'] }) });
  const api = { listClaude: async () => [], claudeInfo: async () => null, claudeMessages: async () => [], listCodex: async () => [], codexThread: async () => null, codexTurns: async () => ({ turns: [], cursor: null }), claudeElsewhere: async () => [] };
  const conn = server.connect(ME);
  const orch = new Orchestrator({ connection: conn, askApproval: async () => 'once', deviceId: 'd1', liveDelay: 5, stuckGraceMs: 80, undoDir: join(base, 'undo'),
    deps: { store: disk.store, logs: disk.logs, workspaces,
      runners: { acp: (o) => pool.run(o), acpClose: (k) => pool.close(k), acpOpen: () => pool.open(), acpList: (o) => pool.listSessions(o), acpRead: (o) => pool.readSession(o) },
      solo: { store, api, chats: new AgentChats(join(base, 'agent-chats')), home: base, confirm: async () => ({ ok: true }), roomTitle: () => '' } } });
  tt.after(() => { pool.closeAll(); orch.stop(); rmSync(base, { recursive: true, force: true }); });
  orch.on('error', () => {});
  orch.setUser(ME);
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true }, cursor: { available: true, login: 'local', connected: true } });
  orch.localAgentAllowed = () => true;
  orch.roomAi.set(1, 'cursor');
  server.attach(ME.id, orch);
  await orch.openChannelWorkspace(1, {});
  const key = await orch.solo.create('cursor', folder);
  await orch.solo.chat(await orch.solo.prepare(key), '로그인 버그 고쳐 줘');
  if (owner) orch.workspaceOwner = async () => owner;
  const asked = [];
  const s = { orch, conn, workspaces, pool, key, sid: store.get(key).sessionId, asked, folder, old };
  const confirmBox = async (box) => { asked.push(box); return { ok: (await onAsk(s, asked.length, box)) === true }; };
  const deps = { t, thisRoom, roomKind, askedRepeats, workspaceCloseText, isAcpPlatform, orchestrator: orch, needUser() {}, roomNo: Number, adoptAi: (x) => x, soloNo: (x) => x,
    localError: (m) => new Error(m), workspaces, store: disk.store, folderRiskReal: () => ({ level: 'ok' }), folderWarnText: () => '', folderMcpServers: () => ({}), folderServersText: () => '',
    roomStates: new Map([[1, { kind: 'channel' }]]), stopsLine, confirmStops: () => async () => true, wsTakeover: async (o) => (await confirmBox(workspaceTakeoverText(o))).ok, roomLocal: () => ({}), confirmBox, conn, send() {} };
  const body = `${read('electron/main.mjs').split("handle('ai:adoptSession'")[1].split('\n});\n')[0]}\n});`;
  let run;
  new Function('handle', ...Object.keys(deps), `handle('ai:adoptSession'${body}`)((name, fn) => { run = fn; }, ...Object.values(deps));
  s.run = () => run(1, 'cursor', key, false, true).then(() => null, (e) => e);
  s.same = (why) => { assert.equal(workspaces.get(1)?.folder, old, why); assert.notEqual(orch.chatLocal(1)['acpSession:cursor'], s.sid, why); };
  s.moved = () => { assert.equal(workspaces.get(1)?.folder, folder); assert.equal(orch.chatLocal(1)['acpSession:cursor'], s.sid); };
  return s;
}

test('끝내고 가져오기: 한 번 묻고, 끊기는 것이 없으면 멈춘다는 말도 없음', async (tt) => {
  const s = await start(tt);
  assert.equal(await s.run(), null);
  s.moved();
  assert.equal(s.asked.length, 1);
  assert.doesNotMatch(s.asked[0].message, /멈춰요/);
});

test('창을 읽는 동안 연결이 끊기거나, 채널이 보관되거나, 가져올 작업이 일하기 시작하면 지우지 않음', async (tt) => {
  const cases = {
    '연결 끊김': (s) => { s.conn.connected = false; },
    '채널 보관': (s) => { const get = s.conn.api.bind(s.conn); s.conn.api = async (...a) => { const r = await get(...a); return a[1] === '/api/rooms/1?limit=1' ? { ...r, room: { ...r.room, archived: true } } : r; }; },
    '일 시작': (s) => { s.orch.inUse.set(`cursor:${s.sid}`, s.key); },
  };
  for (const [name, change] of Object.entries(cases)) {
    const s = await start(tt, { onAsk: (x) => { change(x); return true; } });
    assert.ok(await s.run(), name);
    s.same(name);
    assert.equal(s.workspaces.isBusy(1), false, `${name}: 잠금도 풀림`);
  }
});

test('지운 바로 뒤에 연결이 끊겨도 이어서 열리고 가져옴', async (tt) => {
  const s = await start(tt);
  const remove = s.orch.workspaceMemory.remove.bind(s.orch.workspaceMemory);
  s.orch.workspaceMemory.remove = async (rec) => { const r = await remove(rec); s.conn.connected = false; return r; };
  assert.equal(await s.run(), null);
  s.moved();
});

test('다른 Mac 에 열려 있는지 모르면 끝내기 전에 묻고, 어느 창을 취소해도 그대로. 그래도 열겠다고 했으면 다시 묻지 않음', async (tt) => {
  for (const no of [1, 2]) {
    const s = await start(tt, { owner: { unknown: true }, onAsk: (_x, n) => n !== no });
    assert.equal((await s.run()).code, 'cancelled');
    assert.equal(s.asked.length, no);
    assert.match(s.asked[0].message, /^그래도 이 Mac에서 열까요\?/);
    s.same(`${no}번째 창 취소`);
  }
  const s = await start(tt, { owner: { unknown: true } });
  assert.equal(await s.run(), null);
  assert.equal(s.asked.length, 2, '끝낸 뒤에 또 묻지 않음');
  s.moved();
  const seen = [];
  const other = await start(tt, { owner: { device: 'mac-b', name: '집 Mac', rev: 3, at: '' } });
  other.orch.workspaceTakeover = (id, x) => seen.push([id, x.device]);
  assert.equal(await other.run(), null);
  assert.deepEqual(seen, [[1, 'mac-b']], '확인받은 넘겨받기는 새 작업 공간에 적음');
});

test('끊기는 백그라운드 작업이 있으면 창이 그 수를 말함: 지금 작업 공간의 Codex 명령, 가져올 ACP 작업이 뒤에서 돌리던 것', async (tt) => {
  const s = await start(tt);
  s.orch.termBoards.set(1, [{ id: 'c1', kind: 'terminal', state: 'running' }, { id: 'c2', kind: 'terminal', state: 'done' }]);
  s.pool.map.get(s.key).a.back.set('b1', { ids: [] });
  assert.equal(await s.run(), null);
  assert.match(s.asked[0].message, /\n백그라운드 작업 2개가 멈춰요\./);
});

test('stopsIn: 플랫폼마다 같은 셈이고, 차례 안에서 보이는 일과 끝난 일은 세지 않음', async (tt) => {
  const { orch } = await start(tt);
  assert.deepEqual(await orch.stopsIn([1]), { jobs: 0, repeats: 0 });
  const board = [{ id: 'a', kind: 'agent', state: 'running' }, { id: 'b', kind: 'shell', state: 'waiting' }, { id: 'c', kind: 'shell', state: 'running', fg: true }, { id: 'd', kind: 'shell', state: 'failed' }, { id: 'r', kind: 'repeat', state: 'running' }];
  Object.assign(orch.claudeLive, { board: (x) => (x === 1 ? board : []), repeats: (x) => (x === 1 ? 1 : 0) });
  assert.deepEqual(await orch.stopsIn([1]), { jobs: 2, repeats: 1 }, 'Claude');
  orch.runners.acpOpen = () => [['room:1', 'kiro', true, { jobs: 1, repeats: 2 }], ['room:2', 'kiro', true, { jobs: 5, repeats: 0 }]];
  assert.deepEqual(await orch.stopsIn([1]), { jobs: 3, repeats: 3 }, 'ACP 는 그 채널의 것만');
  Object.assign(orch.claudeLive, { board: () => [], repeats: () => 0 });
  orch.runners.acpOpen = () => [];
  let left = ['th-1'];
  orch.codexApi = { ...orch.codexApi, running: () => left, owners: () => [orch.codexBy(1)] };
  orch.terminals = async () => null;
  assert.deepEqual(await orch.stopsIn([1]), { jobs: 1, repeats: 0 }, 'Codex: 읽지 못했으면 명령이 남았을 수 있는 대화를 셈');
  orch.terminals = async () => { left = []; return []; };
  assert.deepEqual(await orch.stopsIn([1]), { jobs: 0, repeats: 0 }, 'Codex: 읽어 보니 다 끝났으면 없음');
});

/** 값과, 흉내 시계로 걸린 시간(ms) */
const timed = (work) => onFakeTime(async () => { const at = Date.now(), got = await work(); return [got, Date.now() - at]; });
/** 채널 n 개에 답이 끝난 뒤에도 도는 Codex 명령을 하나씩 */
const codexIn = (orch, n) => { orch.codexApi = { ...orch.codexApi, running: () => Array.from({ length: n }, (_, i) => `th-${i + 1}`), owners: (tid) => [orch.codexBy(Number(tid.slice(3)))] }; };

test('stopsIn: Codex 가 답하지 않아도 채널 수와 상관없이 한 번의 한도 안에 답함', async (tt) => {
  const { orch } = await start(tt);
  codexIn(orch, 6);
  orch.terminals = () => new Promise(() => {});
  const [got, ms] = await timed(() => orch.stopsIn([1, 2, 3, 4, 5, 6]));
  assert.deepEqual(got, { jobs: 6, repeats: 0 });
  assert.ok(ms >= 1500 && ms <= 1520, `${ms}ms`);
});

test('stopsIn: 명령을 읽지 못해도 도는 보조 에이전트와 명령을 따로 셈', async (tt) => {
  const { orch } = await start(tt);
  codexIn(orch, 1);
  orch.terminals = async () => null;
  orch.codexLate = { board: () => [{ id: 'k', kind: 'agent', state: 'running' }], close: async () => {}, closeAll() {} };
  assert.deepEqual(await orch.stopsIn([1]), { jobs: 2, repeats: 0 });
  orch.termBoards.set(1, [{ id: 'c1', kind: 'terminal', state: 'running' }]);
  assert.deepEqual(await orch.stopsIn([1]), { jobs: 2, repeats: 0 }, '이미 보이는 명령은 두 번 세지 않음');
});

test('워크스페이스를 떠날 때: 화면의 목록에 없는 채널도 Mac 이 찾아 세고, 다른 워크스페이스와 옮겨 이어지는 1:1 대화는 빼요', async (tt) => {
  const { orch, conn } = await start(tt);
  const asked = [];
  const rows = [{ id: 77, spaceId: 9 }, { id: 78, spaceId: 9, archived: true }, { id: 2, spaceId: 4 }, { id: 80, spaceId: 9, dm: { userId: 3, spaceIds: [9, 4] } }, { id: 81, spaceId: 9, dm: { userId: 5, spaceIds: [9] } }];
  const get = conn.api.bind(conn);
  conn.api = async (...a) => { const ids = /^\/api\/rooms\?ids=([\d,]+)$/.exec(a[1]); if (!ids) return get(...a); asked.push(a[1]); return { rooms: rows.filter((r) => ids[1].split(',').includes(String(r.id))) }; };
  assert.deepEqual(await orch.spaceStops(9), { jobs: 0, repeats: 0 });
  assert.deepEqual(asked, [], '도는 일이 없으면 서버에 묻지 않음');
  orch.runners.acpOpen = () => [['room:77', 'kiro', true, { jobs: 1, repeats: 2 }], ['room:2', 'kiro', true, { jobs: 5, repeats: 0 }], ['room:80', 'kiro', true, { jobs: 7, repeats: 0 }], ['solo:cursor:h', 'cursor', true, { jobs: 9, repeats: 0 }], ['room:90', 'kiro', false, { jobs: 0, repeats: 0 }]];
  orch.termBoards.set(78, [{ id: 'c1', kind: 'terminal', state: 'running' }]);
  Object.assign(orch.claudeLive, { openScopes: () => [81], board: (x) => (x === 81 ? [{ id: 'a', kind: 'agent', state: 'running' }] : []), repeats: () => 0 });
  assert.deepEqual(await orch.spaceStops(9), { jobs: 3, repeats: 2 });
  assert.deepEqual(await orch.spaceStops(4), { jobs: 5, repeats: 0 });
  assert.equal(asked.length, 2, '한 번에 한 번씩만 물음');
});

test('워크스페이스를 떠날 때: 서버가 답하지 않으면 이 Mac 이 아는 채널로 세고, 모두 한 번의 한도 안에', async (tt) => {
  const { orch, conn } = await start(tt);
  conn.api = () => new Promise(() => {});
  codexIn(orch, 3);
  orch.terminals = () => new Promise(() => {});
  const known = new Map([[1, { spaceId: 9 }], [2, { spaceId: 4 }], [3, { spaceId: 9, dm: true }]]);
  const [got, ms] = await timed(() => orch.spaceStops(9, (id) => known.get(id)));
  assert.deepEqual(got, { jobs: 1, repeats: 0 });
  assert.ok(ms >= 1500 && ms <= 1520, `${ms}ms`);
  conn.api = async () => { throw new Error('offline'); };
  orch.terminals = async () => null;
  assert.deepEqual(await orch.spaceStops(9, (id) => known.get(id)), { jobs: 1, repeats: 0 });
});

test('작업 공간을 끝내지 않고 옮길 때도 끊기는 백그라운드 작업을 먼저 말하고, 취소하면 그대로 돎', async (tt) => {
  for (const ok of [true, false]) {
    const s = await start(tt, { onAsk: () => ok });
    s.workspaces.save(1, { folder: s.folder });
    s.pool.map.get(s.key).a.back.set('b1', { ids: [] });
    const e = await s.run();
    assert.equal(s.asked.length, 1);
    assert.match(s.asked[0].message, /^‘[^’]+’ 작업을 이 채널의 작업 공간으로 옮길까요\? 백그라운드 작업 1개가 멈춰요\.$/);
    assert.equal(s.asked[0].approve, '옮기기');
    if (ok) { assert.equal(e, null); s.moved(); continue; }
    assert.equal(e.code, 'cancelled');
    assert.ok(s.pool.map.has(s.key), '그 작업은 계속 열려 있음');
    assert.notEqual(s.orch.chatLocal(1)['acpSession:cursor'], s.sid);
  }
  const quiet = await start(tt);
  quiet.workspaces.save(1, { folder: quiet.folder });
  assert.equal(await quiet.run(), null);
  assert.doesNotMatch(quiet.asked[0].message, /멈춰요|멈추고/, '끊기는 것이 없으면 옮길지만 물음');
});

test('옮길 때 끊기는 것의 수: 받는 채널이 쓰던 같은 플랫폼의 것도 세고, 그대로 이어 도는 다른 플랫폼의 것은 빼요', async (tt) => {
  const { orch } = await start(tt);
  Object.assign(orch.claudeLive, { board: (x) => (x === 1 ? [{ id: 'a', kind: 'shell', state: 'running' }] : []), repeats: (x) => (x === 1 ? 2 : 0) });
  orch.termBoards.set(1, [{ id: 'c1', kind: 'terminal', state: 'running' }, { id: 'c2', kind: 'terminal', state: 'running' }]);
  orch.runners.acpOpen = () => [['room:1', 'kiro', true, { jobs: 3, repeats: 1 }], ['solo:kiro:k', 'kiro', true, { jobs: 4, repeats: 0 }]];
  const ws = orch.workspaces.get(1).folder;
  assert.deepEqual(await orch.moveCuts(1, 'claude', 'solo:claude:k', { folder: ws }), { jobs: 1, repeats: 0 }, 'Claude 의 되풀이는 따로 물음');
  assert.deepEqual(await orch.moveCuts(1, 'codex', 'solo:codex:k', { folder: ws, sessionId: 't9' }), { jobs: 2, repeats: 0 });
  assert.deepEqual(await orch.moveCuts(1, 'kiro', 'solo:kiro:k', { folder: ws }), { jobs: 7, repeats: 1 });
});

test('창의 말: 가져올 작업의 이름과 삭제되는 것이 갈리고, 두 언어 모두 줄 수가 늘지 않음', (tt) => {
  tt.after(() => setLocale('ko'));
  const adopt = { name: '왜 안 돼? 로그인', note: '작업 폴더가 ‘shop’ 폴더로 바뀌고, 내용이 답으로 공유될 수 있어요.' };
  const { message } = workspaceCloseText({ mode: 'direct' }, { adopt });
  assert.equal(message, `지금 작업 공간을 끝내고 ‘왜 안 돼? 로그인’ 작업을 가져올까요?\n지금 작업 공간의 메모와 이어 가던 내용이 삭제돼요. 폴더와 파일은 남아요.\n${adopt.note}`);
  assert.equal(splitConfirmTitle(message).q, message.split('\n')[0], '이름에 물음표가 있어도 제목이 잘리지 않음');
  assert.match(workspaceCloseText({ mode: 'direct' }, { adopt: { name: '가'.repeat(80), note: '' } }).message, /^지금 작업 공간을 끝내고 ‘가{39}…’ 작업을/);
  setLocale('en');
  assert.equal(workspaceCloseText({ mode: 'worktree', stops: { jobs: 1, repeats: 0 } }, { adopt: { name: 'Fix login', note: '' } }).message,
    'End the current work area and import "Fix login"?\nThe folder and notes of the current work area are deleted. The original repository isn\'t changed.\n1 background task will stop.');
});

test('나가기·삭제 창: 끊기는 것이 있을 때만 한 줄을 잇고, 떠나는 자리마다 같은 부품과 같은 셈을 씀', () => {
  assert.equal(withStops(deleteRoomAsk('기획'), { jobs: 0, repeats: 0 }), deleteRoomAsk('기획'));
  assert.equal(withStops(deleteRoomAsk('기획'), null), deleteRoomAsk('기획'));
  assert.equal(withStops(deleteRoomAsk('기획'), { jobs: 2, repeats: 1 }), `${deleteRoomAsk('기획')} 백그라운드 작업 2개와 되풀이 1개가 멈춰요.`);
  assert.equal(stopsLine({ jobs: 0, repeats: 1 }), '되풀이 1개가 멈춰요.');
  const app = read('src/App.jsx'), space = read('src/dialogs/SpaceDialogs.jsx');
  assert.match(app, /<ExitConfirm rooms=\{overlay\.roomId \|\| snap\.room\.id\} title=\{leaveRoomAsk\(/);
  assert.match(app, /<ExitConfirm key=\{overlay\.last \? 'last' : 'ask'\} rooms=\{overlay\.roomId\} title=\{deleteRoomAsk\(/);
  for (const k of ['askLeave', 'askDelete', 'askAgain']) assert.ok(space.includes(`<ExitConfirm space={space.id} title={t('space.dlg.${k}'`), k);
  assert.doesNotMatch(app, /<SpaceSettingsDialog[^\n]+ rooms=/, '화면이 받은 채널 목록으로 세지 않음(아직 받지 않은 채널이 빠짐)');
  assert.match(read('electron/main.mjs'), /handle\('ai:spaceStops', async \(id\) => \{ needUser\(\); return orchestrator\.spaceStops\(idNo\(id, 'workspaceNo'\), \(roomId\) => roomStates\.get\(roomId\)\); \}\);/);
});

test('이 Mac 이 아는 채널 상태에 워크스페이스가 함께 있음', () => {
  const states = new RoomStates();
  states.replace([{ id: 1, spaceId: 9, title: '기획' }, { id: 2, title: '옛 서버' }]);
  assert.deepEqual([states.get(1).spaceId, states.get(2).spaceId], [9, null]);
});

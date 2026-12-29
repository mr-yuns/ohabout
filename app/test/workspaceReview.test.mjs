// 3a-1 코드·보안 검토 고침의 조정부·메인 쪽 시험(docs/features.md "작업 공간"):
//   이어 가기는 한 번만(옮긴 뒤 닫고 다시 열면 보통 열기), 옮길 세션이 없으면 carry 를 믿지 않음, 닫기는 늘 확인·확인하는 동안 차례가 시작되지 않음,
//   작업 폴더가 없으면 실행 전에 안내, 봇 호출은 작업 공간(personalRun)을 쓰지 않음, channels() 가 방 상태·작업 공간 세션을 모두 묶음,
//   닫기 확인 창 글·단추, 서버 동기화(꺼짐·맞추기), 작업 공간은 [작업 공간 열기]로만 생김(암묵적 열기 없음), 문구.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getLocale, setLocale, t } from '../core/i18n/index.mjs';
import { FakeServer, fakeDisk } from './support/flowHarness.mjs';
import { sessionSlot } from '../electron/aiSession.mjs';
import { Workspaces } from '../electron/workspace.mjs';
import { WorkspaceSync, workspaceShown } from '../electron/workspaceSync.mjs';
import { workspaceCloseText, workspaceTakeoverText, leftoversDiscardAllText } from '../electron/dialogText.mjs';
import { directedPrefill, takePrefill } from '../src/lib/quoteFlow.js';
import { addConfirm } from '../src/lib/confirmQueue.js';
import { confirmAction } from '../src/lib/confirmText.js';
import { WS_ROOM_TEXT, WS_TEXT, openButtons, headNotes } from '../core/workspaceText.mjs';
import { CHAT_PLATFORM_IDS } from '../electron/agentPlatforms.mjs';
import { sealAtRest } from '../core/sealed.mjs';
import * as e2ee from '../core/e2ee.mjs';
import { josa, cantUseText } from '../src/lib/format.js';
import { AGENT_PLATFORMS } from '../electron/agentPlatforms.mjs';
import { RemoteAi, publicWorkspace } from '../electron/remoteAi.mjs';
import { openSigned as openFromSelf, sealSigned as sealToSelf } from '../core/remote.mjs';
import { accessVerdict, sweepWorkspaces } from '../electron/roomPurge.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const me = { id: 1, name: '윤시험', email: 'me@test.local' };
const g = (cwd, ...args) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8', timeout: 20000 }).trim();

function harness({ ai = 'kiro', room = {}, git = false, guide = '' } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-wsrev-')));
  const folder = join(base, 'ref');
  mkdirSync(folder);
  if (git) { g(folder, 'init', '-q', '-b', 'main'); writeFileSync(join(folder, 'a.txt'), 'a\n'); g(folder, 'add', '.'); g(folder, 'commit', '-qm', 'i'); }
  const calls = [];
  const runner = async (o) => { calls.push({ sessionId: o.sessionId, threadId: o.threadId, cwd: o.cwd }); o.onSession?.(o.sessionId || `${ai}-new`); return { text: '했어요.', sessionId: o.sessionId || `${ai}-new`, threadId: o.threadId || 'codex-new', parts: [] }; };
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai }], flow: false, title: '로그인', guide });
  const disk = fakeDisk({ folder, room });
  const workspaces = new Workspaces({ root: () => join(base, 'app', 'workspaces'), server: () => 'http://test.local', userId: () => me.id });
  const orch = new Orchestrator({ connection: server.connect(me), askApproval: async () => 'deny', deviceId: 'd1', liveDelay: 5, deps: { codexOwn: async () => '', store: disk.store, logs: disk.logs, workspaces, ownAccess: { codex: async () => ({}) }, sessionApi: { codexName: async () => {} }, runners: { claude: runner, codex: runner, acp: runner } } });
  orch.setUser(me);
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true }, kiro: { available: true } });
  orch.localAgentAllowed = () => true;
  return { base, folder, calls, disk, workspaces, orch, done: () => rmSync(base, { recursive: true, force: true }) };
}

test('이어 가기는 한 번만: 옮긴 뒤 닫고 다시 열면 보통 [작업 공간 열기]만, 옛 세션을 또 옮기지 않음(옛 칸은 흐름 작업용으로 남음)', async () => {
  const h = harness({ ai: 'kiro', room: { 'acpSession:kiro': 'old-1' } });
  try {
    const info0 = h.orch.workspaceInfo(1);
    assert.equal(info0.carry, true);
    assert.deepEqual(openButtons(info0).map((b) => b.label), [WS_TEXT.carryButton, WS_TEXT.freshButton], '이어 가기(주)와 새 작업 공간 열기(보조)');
    const rec = await h.orch.openWorkspace(1, { carry: true });
    assert.equal(rec.sessions.kiro.id, 'old-1');
    assert.ok(h.disk.store.room(1).wsCarried, '옮김 표시');
    assert.equal(h.disk.store.room(1)['acpSession:kiro'], 'old-1', '옛 칸은 남음');
    assert.equal((await h.orch.closeWorkspace(1, { confirm: async () => true })).closed, true);
    const info1 = h.orch.workspaceInfo(1);
    assert.equal(info1.carry, false);
    assert.deepEqual(openButtons(info1).map((b) => b.label), [WS_TEXT.openButton]);
    const again = await h.orch.openWorkspace(1, { carry: true }); // 옛 폰·IPC 가 carry 를 보내도 다시 옮기지 않음
    assert.deepEqual(again.sessions, {});
    assert.equal(again.migrated, undefined);
  } finally { h.done(); }
});

test('옮길 세션이 없으면 carry 를 믿지 않고 보통 열기(git 폴더면 worktree)', async () => {
  const h = harness({ ai: 'kiro', git: true });
  try {
    assert.equal(h.orch.workspaceInfo(1).carry, false);
    const rec = await h.orch.openWorkspace(1, { carry: true });
    assert.equal(rec.mode, 'worktree');
    assert.equal(h.disk.store.room(1).wsCarried, undefined);
    assert.ok(h.disk.logs.readLog(1).some((e) => e.text === WS_TEXT.openedBranch(rec.branch)), '연 것은 기록 줄이 보여 줘요');
  } finally { h.done(); }
});

test('닫기는 늘 확인: 확인하지 않으면 그대로, 확인 창이 떠 있는 동안 차례가 시작되지 않음, 차례가 도는 중이면 닫지 않음', async () => {
  const h = harness({ ai: 'kiro' });
  try {
    await h.orch.openWorkspace(1);
    assert.equal((await h.orch.closeWorkspace(1)).closed, false, '확인 함수가 없으면 닫지 않음');
    assert.equal((await h.orch.closeWorkspace(1, { confirm: async () => false })).cancelled, true);
    assert.equal(h.workspaces.has(1), true);
    let release;
    let seen = null;
    const closing = h.orch.closeWorkspace(1, { confirm: (check) => { seen = check; return new Promise((r) => { release = r; }); } });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(seen.mode, 'direct');
    await assert.rejects(h.orch.runAi(1, '지금 해 줘', { mode: 'chat' }), (e) => e.code === 'ws_busy');
    assert.equal(h.calls.length, 0);
    release(true);
    assert.equal((await closing).closed, true);
    // 도는 중이면 닫지 않음
    await h.orch.openWorkspace(1);
    h.orch.running.set(1, { label: 'x' });
    await assert.rejects(h.orch.closeWorkspace(1, { confirm: async () => true }), /일하는 중/);
    h.orch.running.delete(1);
  } finally { h.done(); }
});

test('작업 폴더가 없어지면 실행 전에 안내(실행부를 부르지 않음)', async () => {
  const h = harness({ ai: 'kiro', git: true });
  try {
    const rec = await h.orch.openWorkspace(1);
    rmSync(rec.cwd, { recursive: true, force: true });
    await assert.rejects(h.orch.runAi(1, '해 줘', { mode: 'chat' }), (e) => e.code === 'ws_missing' && e.message === WS_TEXT.missing);
    assert.equal(h.calls.length, 0);
    assert.equal(h.orch.workspaceInfo(1).missing, true);
  } finally { h.done(); }
});

test('봇 호출 경로(요약 모드·기록 없음)는 작업 공간을 쓰지 않아요: 작업 공간이 없어도 돌고, 만들지 않고, 작업 기억을 건드리지 않음(모든 플랫폼)', async () => {
  for (const ai of ['claude', 'kiro', 'codex']) {
    const h = harness({ ai });
    try {
      let touched = 0;
      h.orch.workspaceMemory.prepare = async () => { touched += 1; throw new Error('쓰면 안 됨'); };
      const r = await h.orch.runAi(1, '정리해 줘', { mode: 'summary', noRecord: true });
      assert.equal(r.text, '했어요.', ai);
      assert.equal(h.workspaces.has(1), false, ai);
      assert.equal(touched, 0, ai);
      assert.deepEqual(readdirSync(h.base), ['ref'], `${ai}: 앱 폴더를 만들지 않음`);
    } finally { h.done(); }
  }
  // 봇 차례(answerMention → botTurn)가 부르는 runAi 는 모든 플랫폼에서 summary·noRecord(작업 공간 차례가 아님)
  const src = readFileSync(new URL('../electron/orchestrator.mjs', import.meta.url), 'utf8');
  const botRun = /const run = async \(\{ prompt \}\) => \{[\s\S]*?this\.runAi\(roomId, (?:prompt|send), \{ ([^}]*) \}\)/.exec(src);
  assert.ok(botRun, '봇 차례 실행 자리');
  assert.match(botRun[1], /mode: 'summary'/);
  assert.match(botRun[1], /noRecord: true/);
  assert.ok(CHAT_PLATFORM_IDS.length > 3);
});

test('channels()(3a-2): 작업 공간 세션과 아직 옮기지 않은 옛 방 세션은 묶고, 옮긴 방의 옛 칸·예전 흐름 작업 Codex 칸은 묶지 않아요(ACP 포함)', async () => {
  const h = harness({ ai: 'kiro', room: { [sessionSlot('claude')]: 'claude-room', codexWorkThreadId: 'work-1', 'acpSession:kiro': 'kiro-room' } });
  try {
    h.disk.store.rooms = () => [[1, h.disk.store.room(1)]]; // 이 Mac 의 방 상태 목록(store.rooms)
    // 옮기기 전: 옛 방 세션은 [작업 공간 열기로 이어 가기]가 이어 갈 것이라 묶음
    let ch = h.orch.solo.channels();
    for (const k of ['claude:claude-room', 'kiro:kiro-room']) assert.equal(ch.get(k)?.roomId, 1, k);
    assert.equal(ch.has('codex:work-1'), false, '예전 흐름 작업 칸은 더 쓰지 않음');
    // 이어 가기로 옮긴 뒤: 같은 세션이 작업 공간 쪽에서 묶이고, 옛 칸만 남은 세션은 묶지 않음
    await h.orch.openWorkspace(1, { carry: true });
    h.workspaces.setSession(1, 'kiro', { id: 'kiro-ws' });
    ch = h.orch.solo.channels();
    for (const k of ['claude:claude-room', 'kiro:kiro-ws']) assert.equal(ch.get(k)?.roomId, 1, k);
    assert.equal(ch.has('kiro:kiro-room'), false, '옮긴 방의 옛 칸(작업 공간 세션이 바뀐 뒤)은 묶지 않음');
  } finally { h.done(); }
});

test('끝내기 확인 창 글: 지워지는 것과 남는 것 한 줄, 저장하지 않아 잃는 것이 있을 때만 그 줄, 단추는 [작업 공간 끝내기]·[취소]', () => {
  const clean = workspaceCloseText({ mode: 'worktree', dirty: 0, ahead: 0, branch: 'ohabout/r1-x' });
  assert.equal(clean.message, '작업 공간을 끝낼까요?\n지금 작업 공간의 폴더와 메모가 삭제돼요. 원래 저장소는 그대로예요.', '잃는 것이 없으면 되돌릴 수 없다고 겁주지 않아요');
  assert.deepEqual([clean.approve, clean.danger, clean.buttons], ['작업 공간 끝내기', true, ['작업 공간 끝내기', '취소']]);
  const dirty = workspaceCloseText({ mode: 'worktree', dirty: 7, files: ['a.js', 'b.js', 'c.js', 'd.js', 'e.js', 'f.js'], ignored: 2, ignoredNames: ['node_modules/', '.env'], ahead: 2, branch: 'ohabout/r1-login' });
  assert.match(dirty.message, /저장\(커밋\)하지 않은 변경 7개도 삭제돼요: a\.js, b\.js, c\.js, d\.js, e\.js 외/);
  assert.match(dirty.message, /저장소에 넣지 않는 파일도 삭제돼요: node_modules\/, \.env/);
  assert.match(dirty.message, /커밋 2개는 ohabout\/r1-login 브랜치에 남아요\./);
  assert.match(dirty.message, /\n되돌릴 수 없어요\.$/);
  const direct = workspaceCloseText({ mode: 'direct', folder: '/Users/me/notes' });
  assert.equal(direct.message, '작업 공간을 끝낼까요?\n지금 작업 공간의 메모와 이어 가던 내용이 삭제돼요. 폴더와 파일은 남아요.');
  assert.equal(workspaceCloseText({ mode: 'direct', kept: true }).message, '작업 공간을 끝낼까요?\n지금 작업 공간의 메모가 삭제돼요. 폴더와 파일은 남고, 하던 작업은 에이전트 화면에 남아요.');
  assert.equal(workspaceCloseText({ mode: 'direct', kept: true }, { leftover: true }).message, workspaceCloseText({ mode: 'direct' }, { leftover: true }).message);
  assert.match(workspaceCloseText({ mode: 'worktree', linkChanged: true, unknown: true }).message, /\n저장하지 않은 변경이 있는지 확인하지 못했어요\.\n되돌릴 수 없어요\.$/);
  assert.match(workspaceCloseText({ mode: 'worktree', missing: true }).message, /\n지금 작업 공간의 메모와/, '폴더가 이미 없으면 폴더를 지운다고 하지 않아요');
  assert.match(workspaceCloseText({ mode: 'worktree', dirty: 1, files: [`src/${'a'.repeat(80)}.js`] }).message, /src\/a+…/, '긴 이름은 줄임표');
  // 화면 확인 창은 메인이 정한 단추 이름을 그대로 씀(질문 동사로 정하면 "확인"이 됨)
  assert.equal(confirmAction(clean.message).label, '확인');
  const [req] = addConfirm([], { id: 'q', message: clean.message, approve: clean.approve, danger: true });
  assert.deepEqual([req.approve, req.danger], ['작업 공간 끝내기', true]);
  const host = readFileSync(new URL('../src/ConfirmHost.jsx', import.meta.url), 'utf8');
  assert.match(host, /if \(own && req\.approve\) Object\.assign\(own, \{ label: req\.approve, danger: req\.danger === true \}\);/);
});

test('서버 동기화: 서버가 작업 공간을 모르면 올리지 않고, 시작 때 맞추기는 이 Mac 이 올린 줄만 지움', async () => {
  const pair = e2ee.generateKeyPair();
  const meKey = { userId: 7, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
  const sent = [];
  const off = new WorkspaceSync({ api: async (...a) => { sent.push(a); return {}; }, me: () => meKey, record: () => ({ mode: 'direct' }), enabled: () => false });
  assert.equal(await off.push(3), 'skip');
  off.schedule(3);
  assert.deepEqual(await off.reconcile([3]), { put: 0, deleted: 0 });
  assert.equal(sent.length, 0);
  const row = (roomId, device) => ({ roomId, rev: 1, state: 'working', sealed: sealAtRest(workspaceShown({ mode: 'direct' }, { device }), meKey, { key: `ws:${roomId}`, rev: 1 }) });
  const calls = [];
  const api = async (method, path) => {
    calls.push(`${method} ${path}`);
    if (path === '/api/me/workspaces') return { rows: [row(3, 'mac-a'), row(4, 'mac-a'), row(5, 'mac-b'), { roomId: 6, rev: 1, sealed: 'garbage' }] };
    if (method === 'GET') return { exists: true, rev: 1 };
    return { rev: 2 };
  };
  const sync = new WorkspaceSync({ api, me: () => meKey, record: (id) => (id === 3 ? { mode: 'direct', state: 'idle' } : null), enabled: () => true, device: () => 'mac-a' });
  const r = await sync.reconcile([3]);
  assert.deepEqual(r, { put: 1, deleted: 1 });
  assert.ok(calls.includes('PUT /api/rooms/3/workspace'));
  assert.ok(calls.includes('DELETE /api/rooms/4/workspace'), '이 Mac 이 올렸고 이 Mac 에 없는 줄');
  assert.ok(!calls.includes('DELETE /api/rooms/5/workspace'), '다른 Mac 의 줄은 그대로');
  assert.ok(!calls.includes('DELETE /api/rooms/6/workspace'), '열지 못하는 줄은 그대로');
  // 대화가 없어진 뒤 남긴 작업 폴더(orphan)는 올리지 않고, 나간 대화(404 no_room)는 조용히 건너뜀
  let warned = 0;
  const gone = new WorkspaceSync({ api: async () => { throw Object.assign(new Error('없음'), { status: 404, code: 'no_room' }); }, me: () => meKey, record: (id) => (id === 8 ? { mode: 'worktree', orphan: 'x' } : null), enabled: () => true, warn: () => { warned += 1; } });
  assert.equal(await gone.push(8), 'skip');
  assert.equal(await gone.push(9), 'skip');
  assert.equal(warned, 0);
});

test('작업 공간은 [작업 공간 열기]로만 생겨요: 폰(옛 폰의 room.ask 포함) 요청은 작업 공간이 없으면 열지 않고, 옛 폰이 읽는 오류 결과로 답해요', async () => {
  const h = harness({ ai: 'kiro', room: { 'acpSession:kiro': 'old-1' } });
  try {
    const chats = [];
    h.orch.chat = (...a) => { chats.push(a); return true; };
    let attached = 0;
    const attach = () => { attached += 1; return null; };
    // RemoteAi 를 거친 실제 결과(옛 폰은 이 글을 그대로 보여요)
    const pair = e2ee.generateKeyPair();
    const ME = { userId: 3, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
    const sent = [];
    const r = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, prefs: () => ({ remoteAi: true, remoteApprovals: true }), timers: { set: (fn) => ({ fn }), clear: () => {} },
      deps: { aiProvider: () => 'claude', aiConsents: async () => ({ grants: [{ provider: 'claude', scope: 'workspace', roomId: 1, version: 1 }] }), roomAsk: async (roomId, text) => h.orch.askFromPhone(roomId, text, attach) }, log: { info() {}, warn() {}, error() {} } });
    const ask = async (args) => { const { id, body } = sealToSelf({ op: 'room.ask', args: { ...args, consentProvider: 'claude' } }, ME, { dir: 'p2m' }); await r.onMessage({ type: 'remote', id, fromSid: 'a'.repeat(24), body }); return sent.map((m) => openFromSelf(m.body, ME, { id: m.id, dir: 'm2p' }).value).find((x) => x.t === 'result' && x.re === id); };
    const res = await ask({ roomId: 1, text: '이어서 해 줘' });
    assert.equal(res.ok, false);
    assert.deepEqual([res.error.code, res.error.message], ['no_workspace', WS_TEXT.openFirst]);
    assert.equal(h.workspaces.has(1), false, '옛 세션이 있어도 저절로 열지 않음');
    assert.deepEqual([chats.length, attached], [0, 0], '요청·첨부를 받지 않음');
    await h.orch.openWorkspace(1);
    assert.equal((await ask({ roomId: 1, text: '이어서 해 줘' })).ok, true);
    assert.deepEqual([chats.length, attached, chats[0][1]], [1, 1, '이어서 해 줘']);
  } finally { h.done(); }
});

test('방 정리 길(재검토 R5·R6): 들어갈 수 없다는 분명한 답(404 no_room·403 private_room)일 때만, 끊김·그 밖의 답·계정 바뀜이면 정리하지 않아요', async () => {
  const e = (status, code) => Object.assign(new Error(code), { status, code });
  // 열어 둔 방 다시 확인(noteLeftRoom 으로 이어지는 길)
  assert.equal(accessVerdict(e(404, 'no_room')), 'lost');
  assert.equal(accessVerdict(e(403, 'private_room')), 'lost');
  for (const x of [e(404, 'not_found'), e(403, 'forbidden'), e(500, 'server'), e(0, 'network'), null]) assert.equal(accessVerdict(x), 'keep', JSON.stringify(x));
  assert.equal(accessVerdict(e(404, 'no_room'), { connected: false }), 'keep', '끊긴 동안');
  assert.equal(accessVerdict(e(404, 'no_room'), { current: false }), 'keep', '그사이 계정·회차가 바뀜');
  // 시작 때(방 목록) 정리
  const retired = [];
  let scope = 'a';
  const answers = { 2: 'gone', 3: 'member', 4: 'unknown', 5: 'gone', 6: 'gone' };
  const done = await sweepWorkspaces({ joined: [1], rooms: [1, 2, 3, 4, 5, 6], isOrphan: (id) => id === 5, sameScope: () => scope === 'a',
    check: async (id) => { if (id === 6) scope = 'b'; if (id === 4) throw new Error('끊김'); return answers[id]; }, retire: async (id) => { retired.push(id); } });
  assert.deepEqual(done, [2]);
  assert.deepEqual(retired, [2], '목록에 있음(1)·구성원(3)·모름(4)·이미 남김(5)·확인하는 사이 계정이 바뀜(6)은 정리하지 않음');
});

test('두 Mac(재검토 R3): 서버 줄이 다른 Mac 의 것이면 덮지도 지우지도 않고, 그 Mac 이름과 함께 열기를 거절·패널에 알림', async () => {
  const pair = e2ee.generateKeyPair();
  const meKey = { userId: 7, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
  const rowOf = (device, deviceName, rev = 1) => ({ exists: true, rev, state: 'idle', sealed: sealAtRest(workspaceShown({ mode: 'worktree' }, { device, deviceName }), meKey, { key: 'ws:3', rev }) });
  let row = rowOf('mac-b', '윤의 MacBook Air');
  const calls = [];
  const api = async (method, path) => { calls.push(method); if (method === 'GET') return row; return { rev: 2 }; };
  const seen = [];
  const local = { mode: 'worktree', state: 'idle' };
  const macA = new WorkspaceSync({ api, me: () => meKey, record: () => local, enabled: () => true, device: () => 'mac-a', deviceName: () => '회사 iMac', onElsewhere: (id, o) => seen.push([id, o]) });
  assert.deepEqual(await macA.owner(3), { name: '윤의 MacBook Air', device: 'mac-b', at: '', rev: 1 });
  assert.equal(await macA.push(3), 'other');
  assert.deepEqual(seen, [[3, { name: '윤의 MacBook Air', device: 'mac-b', at: '', rev: 1 }]]);
  assert.ok(!calls.includes('PUT') && !calls.includes('DELETE'), '다른 Mac 의 줄은 덮지 않음');
  const gone = new WorkspaceSync({ api, me: () => meKey, record: () => null, enabled: () => true, device: () => 'mac-a' });
  assert.equal(await gone.push(3), 'other');
  assert.ok(!calls.includes('DELETE'), '다른 Mac 의 줄은 지우지 않음');
  // 이 Mac 의 줄·이름 없는 옛 줄·줄 없음이면 평소처럼
  row = rowOf('mac-a', '회사 iMac');
  assert.equal(await macA.owner(3), null);
  assert.equal(await macA.push(3), 'put');
  local.elsewhere = { name: '윤의 MacBook Air' };
  row = rowOf('mac-a', '회사 iMac');
  assert.equal(await macA.push(3), 'put');
  assert.deepEqual(seen.at(-1), [3, null], '다시 올라가면 알림 줄을 지움');
  row = { exists: false, rev: 0 };
  assert.equal(await macA.owner(3), null);
  // 열기: 다른 Mac 에 열려 있으면 거절(이름을 모르면 이름 없이), 오프라인(확인 못 함)이면 열림
  const h = harness({ ai: 'kiro' });
  try {
    h.orch.workspaceOwner = async () => ({ name: '윤의 MacBook Air' });
    await assert.rejects(h.orch.openWorkspace(1), (err) => err.code === 'ws_elsewhere' && err.message === WS_TEXT.otherMacPhone('윤의 MacBook Air'));
    h.orch.workspaceOwner = async () => ({ name: '' });
    await assert.rejects(h.orch.openWorkspace(1), (err) => err.message === WS_TEXT.otherMacPhone(''));
    assert.equal(h.workspaces.has(1), false);
    h.orch.workspaceOwner = async () => { throw new Error('오프라인'); };
    await h.orch.openWorkspace(1);
    h.workspaces.save(1, { elsewhere: { name: '윤의 MacBook Air' } });
    const info = h.orch.workspaceInfo(1);
    assert.equal(info.elsewhere, '윤의 MacBook Air');
    assert.deepEqual(headNotes(publicWorkspace(info), false).map((n) => n.text), [WS_ROOM_TEXT.alsoOther('윤의 MacBook Air', false)], 'Mac·폰 같은 알림 줄');
    assert.match(headNotes(publicWorkspace(info), true)[0].text, /^이 다이렉트 메시지의 작업 공간이 다른 Mac\(윤의 MacBook Air\)에도 열려 있어요/, '방 종류로');
  } finally { h.done(); }
  assert.equal(WS_TEXT.otherMac(''), '작업 공간이 다른 Mac에 열려 있어요. 그 Mac에서 끝낸 뒤 열어 주세요.');
});

test('조사(재검토 R4): 플랫폼 이름·흔한 영문 낱말·약어·숫자·한글이 읽는 소리대로', () => {
  const want = {
    'Claude Code': '를', Codex: '를', Cursor: '를', 'GitHub Copilot': '을', 'Gemini CLI': '를', Antigravity: '를', Grok: '을', OpenCode: '를', 'OpenCode 2': '를',
    'Qwen Code': '를', 'Kimi Code': '를', Droid: '를', Kiro: '를', Goose: '를', Auggie: '를', Cline: '을', Kilocode: '를', Hermes: '를', Devin: '을', CodeBuddy: '를',
    'MiMo Code': '를', OMP: '를', Amp: '를', Aider: '를', Charm: '을', Continue: '를', 'Prime Agent': '를', OpenClaw: '를',
    GitHub: '를', Hub: '를', Club: '을', Mac: '을', Slack: '을', Web: '을', Job: '을', Google: '을', Chrome: '을', URL: '을', 가능: '을', 파일: '을', 돌림판: '을', 가위바위보: '를', 7: '을', 2: '를', 3: '을',
  };
  for (const [w, j] of Object.entries(want)) assert.equal(josa(w, '을', '를'), j, w);
  for (const p of AGENT_PLATFORMS) assert.ok(['을', '를'].includes(josa(p.label, '을', '를')), p.label);
  // 으로·로: ㄹ 받침(영문 l, 숫자 1·7·8)이면 로
  assert.deepEqual(['URL', 'Google', 'Cline', 'Mac', '파일', '가능', '1', '7', '3', 'Kiro'].map((w) => josa(w, '으로', '로')), ['로', '로', '으로', '으로', '로', '으로', '로', '로', '으로', '로']);
  assert.equal(josa('#$%', '을', '를'), '을', '판단이 서지 않으면 예전처럼 받침 있음');
  // 화면 글: 쓸 수 없는 플랫폼 안내(Room.jsx)
  assert.equal(cantUseText('Kiro', 'ws'), '이 Mac에서 Kiro를 사용할 수 없어 지금은 작업 공간에 물을 수 없어요.');
  assert.equal(cantUseText('', 'bot'), '이 Mac에서 봇 플랫폼을 사용할 수 없어 내 봇이 질문에 답하지 않아요.');
});

test('문구: 조사를 괄호로 두지 않고, 이름 뒤에 조사를 붙이지 않으며, 채팅방 문구에 "AI" 가 없어요', () => {
  assert.equal(WS_TEXT.hidden(['GEMINI.md']), '원래 저장소에서 숨긴 파일: ‘GEMINI.md’');
  assert.equal(WS_TEXT.closedKept('ohabout/r1-x'), '작업 공간을 끝냈어요. 커밋이 있어 브랜치는 남겨 뒀어요: ohabout/r1-x');
  assert.equal(WS_TEXT.openedBranch('ohabout/r1-x'), '작업 공간을 열었어요: ohabout/r1-x');
  assert.ok(!WS_TEXT.carryHelp.includes('같은 대화를 이어 가요'), '이어 가기 두 줄이 같은 말을 되풀이하지 않음');
  for (const [k, v] of Object.entries(WS_TEXT)) {
    const t = typeof v === 'function' ? v(['x']) : v;
    assert.doesNotMatch(t, /\(를\)|\(을\)|\(이\)|\(가\)|\(은\)|\(는\)/, k);
    assert.doesNotMatch(t, /\bAI\b/, k);
    assert.match(t, /요[.:]?|[^.]$/, k);
  }
  assert.deepEqual(headNotes({ missing: true, linkChanged: true, hidden: ['A.md'] }).map((n) => n.warn), [true, false]);
});

// ---------- 넘겨받기(재검토 N1): 다른 Mac 의 서버 줄은 Mac 의 확인 창을 거친 한 길로만 덮어요
// 서버 흉내: 방 하나의 작업 공간 줄(GET·PUT·DELETE, 판 번호)
function fakeRows() {
  const rows = new Map();
  const calls = [];
  const api = async (method, path, body) => {
    const id = Number(/\/rooms\/(\d+)\//.exec(path)?.[1]);
    calls.push(`${method} ${id}`);
    const cur = rows.get(id);
    if (method === 'GET') return cur ? { exists: true, ...cur } : { exists: false, rev: 0 };
    if (method === 'PUT') {
      if ((cur?.rev || 0) !== body.baseRev) throw Object.assign(new Error('stale'), { status: 409, code: 'stale', detail: cur ? { exists: true, ...cur } : { exists: false, rev: 0 } });
      rows.set(id, { rev: body.baseRev + 1, sealed: body.sealed, state: body.state, updatedAt: '2026-11-28T09:00:00.000Z' });
      return { rev: body.baseRev + 1 };
    }
    if (method === 'DELETE') { rows.delete(id); return { deleted: true }; }
    return {};
  };
  return { rows, calls, api };
}

test('넘겨받기: 확인 창을 거친 열기만 다른 Mac 의 줄을 한 번 덮고, 넘겨받은 뒤 옛 Mac 이 다시 붙거나 닫아도 새 줄을 덮거나 지우지 않아요', async () => {
  const pair = e2ee.generateKeyPair();
  const meKey = { userId: 7, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
  const srv = fakeRows();
  const recA = { mode: 'worktree', state: 'idle' };
  let recB = null;
  const notes = { a: [], b: [] };
  const macA = new WorkspaceSync({ api: srv.api, me: () => meKey, record: () => recA, enabled: () => true, device: () => 'dev-a', deviceName: () => '옛 MacBook', onElsewhere: (id, o) => notes.a.push(o) });
  const macB = new WorkspaceSync({ api: srv.api, me: () => meKey, record: () => recB, enabled: () => true, device: () => 'dev-b', deviceName: () => '새 iMac', onElsewhere: (id, o) => notes.b.push(o) });
  assert.equal(await macA.push(3), 'put');
  const owner = await macB.owner(3);
  assert.deepEqual([owner.name, owner.device, owner.at], ['옛 MacBook', 'dev-a', '2026-11-28T09:00:00.000Z']);
  // 확인 없이 열린 레코드(오프라인에서 열었다 다시 붙음 등)는 덮지 않음
  recB = { mode: 'worktree', state: 'idle' };
  assert.equal(await macB.push(3), 'other');
  macB.allowTakeover(3, { ...owner, device: 'dev-x' }); // 다른 기기를 가리킨 표시로는 덮지 않음
  assert.equal(await macB.push(3), 'other');
  // 확인 창을 거친 넘겨받기: 확인 창에서 본 그 줄(기기·판·때)일 때 한 번 덮음
  macB.allowTakeover(3, owner);
  assert.equal(await macB.push(3), 'put');
  assert.equal((await macA.owner(3)).name, '새 iMac');
  // 표시는 한 번만: 그 뒤 옛 Mac 이 덮어도(실제로는 막힘) 다시 덮지 않음
  assert.equal(macB.takeovers.has(3), false);
  // 옛 Mac 이 다시 붙음: 덮지 않고 알림 줄만
  const before = srv.rows.get(3).rev;
  assert.equal(await macA.push(3), 'other');
  assert.deepEqual(notes.a.at(-1), { name: '새 iMac', device: 'dev-b', at: '2026-11-28T09:00:00.000Z', rev: srv.rows.get(3).rev });
  assert.equal(srv.rows.get(3).rev, before);
  // 옛 Mac 에서 닫음(레코드 없음): 새 줄을 지우지 않음
  const macAClosed = new WorkspaceSync({ api: srv.api, me: () => meKey, record: () => null, enabled: () => true, device: () => 'dev-a' });
  assert.equal(await macAClosed.push(3), 'other');
  assert.ok(srv.rows.has(3));
  // 같은 Mac 을 다시 깔아 deviceId 가 바뀐 경우도 같은 확인으로 넘겨받음(이름은 같게 보임)
  const reinstall = new WorkspaceSync({ api: srv.api, me: () => meKey, record: () => recB, enabled: () => true, device: () => 'dev-b2', deviceName: () => '새 iMac' });
  assert.deepEqual((await reinstall.owner(3)).name, '새 iMac');
  assert.equal(await reinstall.push(3), 'other');
  reinstall.allowTakeover(3, await reinstall.owner(3));
  assert.equal(await reinstall.push(3), 'put');
});

test('넘겨받기 승인은 레코드에 남아, 오프라인으로 PUT 이 실패하고 오래 지나 다시 붙어도 그 Mac 의 줄만 덮고 성공하면 지워요(3a-2 C1)', async () => {
  const pair = e2ee.generateKeyPair();
  const meKey = { userId: 7, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
  const srv = fakeRows();
  const macA = new WorkspaceSync({ api: srv.api, me: () => meKey, record: () => ({ mode: 'worktree', state: 'idle' }), enabled: () => true, device: () => 'dev-a', deviceName: () => '옛 MacBook' });
  assert.equal(await macA.push(3), 'put');
  // 새 Mac 의 레코드(파일에 저장되는 것처럼 save 로 바뀜)
  let rec = { mode: 'worktree', state: 'idle' };
  const saves = [];
  const save = (id, patch) => { saves.push([id, patch]); rec = Object.fromEntries(Object.entries({ ...rec, ...patch }).filter(([, v]) => v !== undefined)); return rec; };
  let offline = true;
  const api = async (method, path, body) => { if (offline) throw Object.assign(new Error('offline'), { status: 0 }); return srv.api(method, path, body); };
  const notes = [];
  const macB = new WorkspaceSync({ api, me: () => meKey, record: () => rec, save, enabled: () => true, device: () => 'dev-b', deviceName: () => '새 iMac', onElsewhere: (id, o) => notes.push(o) });
  // 확인 창에서 본 서버 줄(다시 붙기 전 마지막으로 본 것)
  const seen = await new WorkspaceSync({ api: srv.api, me: () => meKey, record: () => null, enabled: () => true, device: () => 'dev-b' }).owner(3);
  macB.allowTakeover(3, seen);
  assert.deepEqual([rec.takeover?.device, rec.takeover?.rev, rec.takeover?.seenAt], ['dev-a', seen.rev, seen.at], '승인 사실과 본 줄을 레코드에 저장');
  assert.equal(macB.takeovers.has(3), false, '메모리가 아니라 레코드에');
  assert.equal(await macB.push(3), 'skip', '오프라인: PUT 실패');
  assert.equal(rec.takeover?.device, 'dev-a', '실패하면 그대로 남음');
  // 앱을 다시 켠 것처럼 새 WorkspaceSync(메모리 없음) + 10분 넘게 지난 뒤 다시 붙음: 레코드의 승인으로 덮음
  offline = false;
  const realNow = Date.now;
  Date.now = () => realNow() + 60 * 60e3;
  try {
    const again = new WorkspaceSync({ api, me: () => meKey, record: () => rec, save, enabled: () => true, device: () => 'dev-b', deviceName: () => '새 iMac', onElsewhere: (id, o) => notes.push(o) });
    assert.equal(await again.push(3), 'put');
    assert.equal(rec.takeover, undefined, 'PUT 이 성공하면 승인을 지움');
    assert.equal((await macA.owner(3)).name, '새 iMac');
    assert.deepEqual(notes.filter(Boolean), [], '알림 줄이 남지 않음');
    // 다른 Mac(dev-c)의 줄로 바뀌면 남은 승인이 있어도 덮지 않음(그 Mac 의 줄에 한해서)
    const macC = new WorkspaceSync({ api: srv.api, me: () => meKey, record: () => ({ mode: 'worktree', state: 'idle' }), enabled: () => true, device: () => 'dev-c', deviceName: () => '셋째 Mac' });
    macC.allowTakeover(3, await macC.owner(3));
    assert.equal(await macC.push(3), 'put');
    rec = { ...rec, takeover: { device: 'dev-a', rev: 1, seenAt: '2026-11-28T09:00:00.000Z', at: new Date(Date.now()).toISOString() } };
    assert.equal(await again.push(3), 'other');
    assert.equal(notes.at(-1).name, '셋째 Mac');
    assert.equal(rec.takeover, undefined, '맞지 않는 승인은 지워 다시 확인하게 함');
  } finally { Date.now = realNow; }
});

test('넘겨받기 승인은 확인 창에서 본 줄이 그대로일 때만 써요: 그 Mac 이 그사이 다시 올렸거나 7일이 지나면 덮지 않고 승인을 지워 다시 확인(3a-2 C1)', async () => {
  const { TAKEOVER_MS } = await import('../electron/workspaceSync.mjs');
  const pair = e2ee.generateKeyPair();
  const meKey = { userId: 7, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
  for (const how of ['changed', 'expired']) {
    const srv = fakeRows();
    const macA = new WorkspaceSync({ api: srv.api, me: () => meKey, record: () => ({ mode: 'worktree', state: 'idle' }), enabled: () => true, device: () => 'dev-a', deviceName: () => '옛 MacBook' });
    assert.equal(await macA.push(3), 'put');
    let rec = { mode: 'worktree', state: 'idle' };
    const save = (id, patch) => { rec = Object.fromEntries(Object.entries({ ...rec, ...patch }).filter(([, v]) => v !== undefined)); return rec; };
    const notes = [];
    const macB = new WorkspaceSync({ api: srv.api, me: () => meKey, record: () => rec, save, enabled: () => true, device: () => 'dev-b', deviceName: () => '새 iMac', onElsewhere: (id, o) => notes.push(o) });
    macB.allowTakeover(3, await macB.owner(3));
    const realNow = Date.now;
    try {
      if (how === 'changed') assert.equal(await macA.push(3), 'put', '옛 Mac 이 그사이 다시 올림(판이 바뀜)');
      else Date.now = () => realNow() + TAKEOVER_MS + 60e3;
      const before = srv.rows.get(3).rev;
      assert.equal(await macB.push(3), 'other', how);
      assert.equal(srv.rows.get(3).rev, before, `${how}: 덮지 않음`);
      assert.equal(rec.takeover, undefined, `${how}: 승인을 지움(다시 확인)`);
      assert.equal(notes.at(-1)?.device, 'dev-a', `${how}: 다른 Mac 에 열려 있다고 알림`);
    } finally { Date.now = realNow; }
  }
  assert.equal(TAKEOVER_MS, 7 * 24 * 3600e3);
});

test('넘겨받기 열기: Mac 의 확인 창에서만, 취소하면 열지 않고 잠금이 풀리며, 폰·확인 창 없는 길은 안내 오류(Mac 에서 넘겨받기)', async () => {
  const other = { name: '옛 MacBook', device: 'dev-a', at: '2026-11-28T09:00:00.000Z' };
  const h = harness({ ai: 'kiro' });
  try {
    const taken = [];
    h.orch.workspaceOwner = async () => other;
    h.orch.workspaceTakeover = (id, o) => taken.push([id, o.device]);
    // 폰(ws.open) 길: confirmTakeover 가 없어 열지 않음
    await assert.rejects(h.orch.openWorkspace(1, { carry: true }), (e) => e.code === 'ws_elsewhere' && e.message === WS_TEXT.otherMacPhone('옛 MacBook'));
    assert.match(WS_TEXT.otherMacPhone(''), /사용할 Mac에서 \[작업 공간 열기\]를 눌러 주세요/);
    // 확인 창이 떠 있는 동안 잠김, 취소하면 열지 않고 풀림
    let seen = null, busyDuring = null;
    const no = await h.orch.openWorkspace(1, { confirmTakeover: async (o) => { seen = o; busyDuring = h.workspaces.isBusy(1); return false; } });
    assert.equal(no, null);
    assert.deepEqual([seen, busyDuring, h.workspaces.isBusy(1), h.workspaces.has(1), taken.length], [other, true, false, false, 0]);
    // 확인 창이 오류로 끝나도 잠금은 풀림
    await assert.rejects(h.orch.openWorkspace(1, { confirmTakeover: async () => { throw new Error('창이 닫힘'); } }), /창이 닫힘/);
    assert.equal(h.workspaces.isBusy(1), false);
    // "참"이 아닌 답(문자열 등)은 승인이 아님
    assert.equal(await h.orch.openWorkspace(1, { confirmTakeover: async () => 'yes' }), null);
    // 승인: 이 Mac 에서 열고 넘겨받기 표시를 한 번 남김
    const rec = await h.orch.openWorkspace(1, { confirmTakeover: async () => true });
    assert.ok(rec);
    assert.deepEqual(taken, [[1, 'dev-a']]);
  } finally { h.done(); }
  // 서버를 확인하지 못함: 같은 작업 공간은 앱을 켠 동안 한 번만 물어요. 취소했거나 계정이 바뀌면 다시 물어요(검토 낮음 10)
  const h3 = harness({ ai: 'kiro' });
  try {
    let asked = 0, answer = false;
    h3.orch.workspaceOwner = async () => ({ unknown: true });
    const open = () => h3.orch.openWorkspace(1, { confirmTakeover: async () => { asked += 1; return answer; } });
    assert.equal(await open(), null);
    answer = true;
    assert.ok(await open());
    assert.equal(asked, 2, '취소한 뒤에는 다시 물어요');
    await h3.orch.closeWorkspace(1, { confirm: async () => true });
    assert.equal(h3.workspaces.has(1), false);
    assert.ok(await open());
    assert.equal(asked, 2, '한 번 열겠다고 한 작업 공간은 다시 묻지 않아요');
    await h3.orch.closeWorkspace(1, { confirm: async () => true });
    h3.orch.workspaceOwner = async () => other;
    assert.ok(await open());
    assert.equal(asked, 3, '다른 Mac 에 열려 있는 것을 확인하면 그래도 물어요');
  } finally { h3.done(); }
  // 확인 창 글·단추
  const t = workspaceTakeoverText(other);
  assert.match(t.message, /^다른 Mac에 열려 있는 작업 공간을 이 Mac에서 열까요\?\n열려 있는 Mac: 옛 MacBook\n마지막으로 쓴 때: .+\n그 Mac의 작업 폴더와 작업 기억은 옮겨 오지 않고 그 Mac에 남아요\.$/);
  assert.deepEqual([t.approve, t.buttons], ['이 Mac에서 열기', ['이 Mac에서 열기', '취소']]);
  assert.doesNotMatch(workspaceTakeoverText({}).message, /열려 있는 Mac:|마지막으로 쓴 때/, '모르면 생략');
  assert.match(workspaceTakeoverText({ unknown: true }).message, /^그래도 이 Mac에서 열까요\?\n.*확인하지 못했어요/, 'MR-19');
  // 폰(RemoteAi ws.open)은 넘겨받기 표시를 보내도 확인 창 없이는 열리지 않음
  const h2 = harness({ ai: 'kiro' });
  try {
    h2.orch.workspaceOwner = async () => other;
    const pair = e2ee.generateKeyPair();
    const ME = { userId: 3, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
    const sent = [];
    const r = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, prefs: () => ({ remoteAi: true, remoteApprovals: true }), timers: { set: (fn) => ({ fn }), clear: () => {} },
      deps: { aiProvider: () => 'kiro', aiConsents: async () => ({ grants: [{ provider: 'kiro', scope: 'workspace', roomId: 1, version: 1 }] }), wsOpen: async (roomId, carry) => { await h2.orch.openWorkspace(roomId, { carry: carry === true }); return publicWorkspace(h2.orch.workspaceInfo(roomId)); } }, log: { info() {}, warn() {}, error() {} } });
    const { id, body } = sealToSelf({ op: 'ws.open', args: { consentProvider: 'kiro', roomId: 1, carry: true, takeover: true, confirmTakeover: true } }, ME, { dir: 'p2m' });
    await r.onMessage({ type: 'remote', id, fromSid: 'a'.repeat(24), body });
    const res = sent.map((m) => openFromSelf(m.body, ME, { id: m.id, dir: 'm2p' }).value).find((x) => x.t === 'result' && x.re === id);
    assert.equal(res.ok, false);
    assert.equal(res.error.message, WS_TEXT.otherMacPhone('옛 MacBook'));
    assert.equal(h2.workspaces.has(1), false);
  } finally { h2.done(); }
});

test('남은 작업 폴더: 크기를 세고(링크는 따라가지 않음), 2개 이상이면 모두 지우기 확인 창에 개수와 되돌릴 수 없음을 적어요', async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-left-')));
  try {
    const ws = new Workspaces({ root: () => join(base, 'ws'), server: () => 's', userId: () => 1 });
    const home = ws.dirOf(4);
    mkdirSync(join(home, 'repo', 'node_modules'), { recursive: true });
    writeFileSync(join(home, 'repo', 'node_modules', 'a.js'), Buffer.alloc(3000));
    writeFileSync(join(home, 'repo', 'b.txt'), Buffer.alloc(1000));
    assert.deepEqual(await ws.leftoverSize(4), { bytes: 4000 });
    assert.equal((await ws.leftoverSize(4, { limit: 1 })).more, true);
    const t = leftoversDiscardAllText(3);
    assert.match(t.message, /^남은 작업 폴더 3개를 모두 삭제할까요\?\n/);
    assert.match(t.message, /되돌릴 수 없어요/);
    assert.deepEqual([t.approve, t.danger], ['모두 삭제', true]);
  } finally { rmSync(base, { recursive: true, force: true }); }
});


test('opening a channel with materials only offers the first turn; the explicit button sends it once', async () => {
  const h = harness({ ai: 'codex', guide: 'Review a published policy against the supported engine.' });
  try {
    assert.equal(h.orch.workspaceInfo(1).has, false);
    assert.equal(h.calls.length, 0);
    h.orch.on('error', () => {});
    h.orch.askApproval = async card => { assert.equal(card.kind, 'flowForeign'); return 'ask'; };
    const originalChat = h.orch.chat.bind(h.orch);
    const chats = [];
    let firstTurn;
    h.orch.chat = (...args) => { chats.push(args); return (firstTurn = originalChat(...args)); };
    const [opened, joined] = await Promise.all([h.orch.openChannelWorkspace(1), h.orch.openChannelWorkspace(1)]);
    assert.equal(joined.id, opened.id);
    await new Promise(resolve => setImmediate(resolve));
    // Opening alone sends nothing: the work area waits for the button.
    assert.equal(chats.length, 0);
    assert.equal(h.calls.length, 0);
    assert.equal(h.orch.workspaceInfo(1).collaborationStart, 'offered');
    assert.equal(publicWorkspace(h.orch.workspaceInfo(1)).collaborationStart, 'offered');
    assert.equal(h.orch.workspaceInfo(1).canContinueChannelWork, undefined);
    assert.equal((await h.orch.openChannelWorkspace(1)).id, opened.id);
    assert.equal(chats.length, 0, 'reopening does not send it either');
    let left = 1;
    h.orch.claudeLive.repeats = () => left;
    h.orch.claudeLive.stopRepeats = () => { left = 0; };
    await assert.rejects(h.orch.continueChannelWork(1), { code: 'repeats_left' });
    await h.orch.continueChannelWork(1, { confirmRepeats: async () => false });
    assert.deepEqual([chats.length, left, h.orch.workspaceInfo(1).collaborationStart], [0, 1, 'offered'], 'repeats are never stopped without a yes');
    const confirmRepeats = async () => true;
    await Promise.all([h.orch.continueChannelWork(1, { confirmRepeats }), h.orch.continueChannelWork(1, { confirmRepeats })]);
    assert.equal(left, 0);
    await firstTurn;
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(chats.length, 1);
    assert.equal(chats[0][1], t('workspace.collaboration.firstRequest'));
    assert.equal(chats[0][7], 'workspace-open');
    assert.equal(h.calls.length, 1, JSON.stringify(h.disk.logs.readLog(1)));
    assert.equal(h.orch.workspaceInfo(1).collaborationStart, 'done');
    assert.equal(publicWorkspace(h.orch.workspaceInfo(1)).collaborationStart, 'done');
    assert.equal(h.disk.logs.readLog(1).filter(e => e.type === 'me' && e.via === 'workspace-open').length, 1);
    assert.ok(h.workspaces.session(1, 'codex').id);
    assert.equal((await h.orch.openChannelWorkspace(1)).id, opened.id);
    await h.orch.continueChannelWork(1);
    assert.equal(h.calls.length, 1);
  } finally { h.orch.stop(); h.done(); }
});

test('my own request may go first: it withdraws the offered first turn and sends only my words', async () => {
  const h = harness({ ai: 'codex', guide: 'Review a published policy against the supported engine.' });
  try {
    h.orch.on('error', () => {});
    h.orch.askApproval = async () => 'ask';
    const seen = [];
    h.orch.on('workspace', roomId => seen.push(roomId));
    await h.orch.openChannelWorkspace(1);
    assert.equal(h.orch.workspaceInfo(1).collaborationStart, 'offered');
    await h.orch.chat(1, 'Check the build first');
    assert.equal(h.calls.length, 1);
    assert.equal(h.orch.workspaceInfo(1).collaborationStart, undefined, 'the button is gone');
    assert.equal(h.workspaces.get(1).collaborationStart, 'directed');
    assert.ok(seen.includes(1), 'the screen is told to read the work area again');
    await h.orch.continueChannelWork(1);
    assert.equal(h.calls.length, 1, 'a late button press after my request does nothing');
    const requests = h.disk.logs.readLog(1).filter(e => e.type === 'me');
    assert.deepEqual(requests.map(e => [e.text, e.via]), [['Check the build first', undefined]]);
  } finally { h.orch.stop(); h.done(); }
});

test('a request that cannot start (the work folder is gone) keeps the offered first turn', async () => {
  const h = harness({ ai: 'codex', guide: 'policy', git: true });
  try {
    h.orch.on('error', () => {});
    h.orch.askApproval = async () => 'ask';
    const opened = await h.orch.openChannelWorkspace(1);
    assert.equal(h.orch.workspaceInfo(1).collaborationStart, 'offered');
    rmSync(opened.cwd, { recursive: true, force: true });
    await assert.rejects(h.orch.runAi(1, 'Check the build first', { mode: 'chat' }), (e) => e.code === 'ws_missing');
    assert.equal(h.calls.length, 0);
    assert.equal(h.workspaces.get(1).collaborationStart, 'offered', 'the failed turn did not take the button away');
    assert.equal(h.orch.workspaceInfo(1).collaborationStart, 'offered');
    // 바쁠 때(열거나 닫는 중)도 같아요
    mkdirSync(opened.cwd, { recursive: true });
    const busy = h.workspaces.isBusy;
    h.workspaces.isBusy = () => true;
    await assert.rejects(h.orch.runAi(1, 'Check the build first', { mode: 'chat' }), (e) => e.code === 'ws_busy');
    h.workspaces.isBusy = busy;
    assert.equal(h.workspaces.get(1).collaborationStart, 'offered');
  } finally { h.orch.stop(); h.done(); }
});

test('selected messages wait for explicit open and send only the composed request', async () => {
  const h = harness({ ai: 'codex', guide: 'policy' });
  try {
    const selection = { roomId: 1, nonce: 'picked', quotes: [
      { id: 5, authorId: 1, author: 'River', kind: 'chat', at: '2026-01-01T00:00:00Z', text: 'Policy update' },
    ] };
    assert.equal(takePrefill(selection, { roomId: 1, ready: false }), null);
    assert.equal(h.orch.workspaceInfo(1).has, false);
    const opened = await h.orch.openChannelWorkspace(1, { skipFirst: directedPrefill(selection, 1) });
    assert.equal(opened.collaborationStart, 'directed');
    const draft = takePrefill(selection, { roomId: 1, ready: true });
    assert.equal(h.calls.length, 0);
    await h.orch.chat(1, 'Summarize this', null, null, draft.quotes);
    assert.equal((await h.orch.openChannelWorkspace(1)).id, opened.id);
    assert.equal(h.calls.length, 1);
    const requests = h.disk.logs.readLog(1).filter(e => e.type === 'me');
    assert.deepEqual(requests.map(e => [e.text, e.quotes]), [['Summarize this', selection.quotes]]);
  } finally { h.orch.stop(); h.done(); }
});

test('a closed panel, internal open, an empty room or an explicitly directed request never queues generic work', async () => {
  for (const [guide, options] of [['policy', {}], ['', { firstWork: true }], ['policy', { firstWork: true, skipFirst: true }]]) {
    const h = harness({ guide });
    try {
      h.orch.workspaceInfo(1);
      const rec = await h.orch.openWorkspace(1, options);
      await h.orch.openChannelWorkspace(1);
      assert.equal(rec.collaborationStart, options.skipFirst ? 'directed' : undefined);
      assert.equal(h.calls.length, 0);
    } finally { h.orch.stop(); h.done(); }
  }
});

test('first-turn failure remains actionable across restart and retries only once on explicit action', async () => {
  const h = harness({ guide: 'policy' });
  let finish;
  let calls = 0;
  h.orch.chat = () => { calls++; return calls === 1 ? Promise.reject(new Error('offline')) : new Promise(resolve => { finish = resolve; }); };
  try {
    await h.orch.openChannelWorkspace(1);
    assert.equal(calls, 0);
    await h.orch.continueChannelWork(1);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(h.orch.workspaceInfo(1).collaborationStart, 'failed');
    h.workspaces.save(1, { collaborationStart: 'running' }); // interrupted process
    assert.equal(h.orch.workspaceInfo(1).collaborationStart, 'failed');
    assert.equal(calls, 1);
    await Promise.all([h.orch.openChannelWorkspace(1), h.orch.openChannelWorkspace(1)]);
    assert.equal(calls, 2);
    assert.equal(h.orch.workspaceInfo(1).collaborationStart, 'running');
    finish(true);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(h.orch.workspaceInfo(1).collaborationStart, 'done');
  } finally { h.orch.stop(); h.done(); }
});


test('choosing an existing session opens its real folder even for Git and carries the existing conversation into the first turn', async () => {
  const h = harness({ ai: 'codex', git: true, guide: 'Review the policy draft.' });
  h.orch.on('error', () => {});
  h.orch.askApproval = async () => 'ask';
  try {
    const ws = await h.orch.openChannelWorkspace(1, { adopt: { ai: 'codex', folder: h.folder } });
    assert.equal(ws.mode, 'direct');
    assert.equal(h.calls.length, 0, 'the session must be attached before it receives work');
    const sid = '1ec22109-1983-4bbe-a978-f6c39654989b';
    h.orch.adoptSession(1, { ai: 'codex', sessionId: sid, name: 'Policy', folder: h.folder, entries: [{ type: 'ai', text: 'Existing review result' }] });
    assert.equal(h.workspaces.session(1,'codex').id, sid);
    h.orch.continueFirstWork(1, ws);
    await h.orch.queues.get(1);
    assert.equal(h.calls.length, 0, 'opening with an existing task waits for the button too');
    assert.equal(h.orch.workspaceInfo(1).collaborationStart, 'offered');
    await h.orch.continueChannelWork(1);
    await h.orch.queues.get(1);
    assert.equal(h.calls.length, 1);
    assert.equal(h.calls[0].threadId, sid);
    assert.ok(h.disk.logs.readLog(1).some(row => row.via === 'workspace-open' && row.text === t('workspace.collaboration.continueRequest')));
    h.orch.continueFirstWork(1, ws);
    await h.orch.continueChannelWork(1);
    await h.orch.queues.get(1);
    assert.equal(h.calls.length, 1);
    assert.ok(h.disk.logs.readLog(1).some(row => row.adopted && row.text === 'Existing review result'));
  } finally { h.orch.stop(); h.done(); }
});

test('completion of an old workspace request cannot update a replacement record', async () => {
  const h = harness({ guide: 'policy' });
  let finish;
  h.orch.chat = () => new Promise(resolve => { finish = resolve; });
  try {
    const ws = await h.orch.openChannelWorkspace(1);
    await h.orch.continueChannelWork(1);
    h.workspaces.save(1, { id: ws.id + '-new', collaborationStart: 'directed' });
    finish(true);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(h.workspaces.get(1).collaborationStart, 'directed');
  } finally { h.orch.stop(); h.done(); }
});

test('a connected platform can be picked for just this unopened work area', async () => {
  const h = harness({ ai: 'none' });
  try {
    h.orch.setAiAvailability({ codex: { available: true, connected: true }, claude: { available: false, connected: false } });
    const info = h.orch.workspaceInfo(1);
    assert.equal(info.has, false);
    assert.ok(info.platforms.some(p => p.id === 'codex' && p.ok));
    assert.equal(h.calls.length, 0);
    await assert.rejects(h.orch.openChannelWorkspace(1, { openingPlatform: 'claude' }), e => e.code === 'not_ready');
    assert.equal(h.workspaces.has(1), false);
    const opened = await h.orch.openChannelWorkspace(1, { openingPlatform: 'codex' });
    assert.equal(opened.platform, 'codex');
    assert.equal(h.orch.workspaceInfo(1).platform, 'codex');
    assert.equal(h.disk.store.get('prefs').defaultWorkspaceAi, undefined);
  } finally { h.done(); }
});

test('a legacy work area continues its existing platform session only on an explicit request', async () => {
  const h = harness({ai: 'codex', guide: 'Check the current policy and continue the existing review.'});
  try {
    const original = await h.orch.openWorkspace(1);
    h.workspaces.setSession(1, 'codex', { id: 'codex-saved-session' });
    h.disk.logs.appendLog(1, { type: 'me', text: 'Existing research notes' });
    h.orch.on('error', () => {});
    await h.orch.openChannelWorkspace(1);
    assert.equal(h.orch.workspaceInfo(1).canContinueChannelWork, true);
    assert.equal(h.calls.length, 0);
    h.orch.askApproval = async () => 'ask';
    const chat = h.orch.chat.bind(h.orch);
    let work;
    h.orch.chat = (...args) => (work = chat(...args));
    await Promise.all([h.orch.continueChannelWork(1), h.orch.continueChannelWork(1)]);
    await work;
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(h.workspaces.get(1).id, original.id);
    assert.equal(h.orch.workspaceInfo(1).canContinueChannelWork, undefined);
    assert.equal(h.orch.workspaceInfo(1).collaborationStart, 'done');
    assert.equal(h.calls.length, 1);
    assert.equal(h.calls[0].threadId, 'codex-saved-session');
    assert.ok(h.disk.logs.readLog(1).some(entry => entry.text === 'Existing research notes'));
    assert.ok(h.disk.logs.readLog(1).some(entry => entry.via === 'workspace-open' && entry.text === t('workspace.collaboration.continueRequest')));
    await h.orch.continueChannelWork(1);
    assert.equal(h.calls.length, 1);
  } finally { h.done(); }
});

test('legacy work does not start after membership is lost while reading the channel', async () => {
  const h = harness({guide: 'Review the source.'});
  try {
    await h.orch.openWorkspace(1);
    const read = h.orch.conn.api.bind(h.orch.conn);
    h.orch.conn.api = async (...args) => {
      const result = await read(...args);
      h.orch.memberships.set(1, { revoked: true });
      return result;
    };
    await assert.rejects(h.orch.continueChannelWork(1));
    assert.equal(h.workspaces.get(1).collaborationStart, undefined);
    assert.equal(h.calls.length, 0);
  } finally { h.done(); }
});


test('declining the continued turn preserves old work and allows a later explicit retry', async () => {
  const h = harness({ ai: 'codex', guide: 'Review the shared policy.', room: { aiOptions: { codex: { approval: 'full-access' } } } });
  try {
    const ws = await h.orch.openWorkspace(1);
    h.workspaces.setSession(1, 'codex', { id: 'prior-thread' });
    h.orch.on('error', () => {});
    let firstTurn;
    const chat = h.orch.chat.bind(h.orch);
    h.orch.chat = (...args) => (firstTurn = chat(...args));
    h.orch.askApproval = async () => 'deny';
    await h.orch.continueChannelWork(1);
    await assert.rejects(firstTurn, { code: 'flow_gate_cancel' });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(h.orch.workspaceInfo(1).collaborationStart, 'failed');
    assert.equal(h.calls.length, 0);
    assert.equal(h.workspaces.session(1, 'codex').id, 'prior-thread');
    h.orch.askApproval = async () => 'ask';
    await h.orch.openChannelWorkspace(1);
    await firstTurn;
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(h.workspaces.get(1).id, ws.id);
    assert.equal(h.orch.workspaceInfo(1).collaborationStart, 'done');
    assert.equal(h.calls[0].threadId, 'prior-thread');
  } finally { h.done(); }
});

test('opening through a folder alias describes the real workspace in the active language', async () => {
  const h = harness({ ai: 'codex' });
  const lang = getLocale();
  try {
    setLocale('en');
    const alias = join(h.base, 'same-folder');
    symlinkSync(h.folder, alias, 'dir');
    await h.orch.openChannelWorkspace(1, { adopt: { ai: 'codex', folder: alias } });
    const ws = h.orch.workspaceInfo(1);
    assert.equal(ws.folder, realpathSync.native(h.folder));
    assert.equal(ws.configuredFolderAlias, alias);
    assert.equal(h.disk.logs.readLog(1).at(-1).text, t('workspace.core.ws.openedDirect'));
    h.disk.store.setRoom(1, { folder: h.base });
    assert.equal(h.orch.workspaceInfo(1).configuredFolderAlias, undefined);
  } finally { setLocale(lang); h.done(); }
});

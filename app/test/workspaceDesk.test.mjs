// 서비스 봇 v2 PR 7(개념 B): 채널 작업 공간 세션을 에이전트 탭에서 이어 가기.
//   - 목록(soloRunner.channels): 작업 공간 레코드의 세션은 workspace 표시 → 세션 정보가 막지 않음(옛 방 세션 칸은 지금처럼 채널로 보냄)
//   - 에이전트 탭이 보낸 요청(via 'desk')과 채널 패널이 보낸 요청이 같은 범위(채널 번호)로 줄을 서서 같은 세션·같은 작업 폴더·같은 일지로 돌아요
//   - 두 곳에서 함께 보내면 하나만 돌고 다른 하나는 대기 줄(via 표시)에서 기다려요
//   - 화면: 목록 줄을 누르면 탭으로 열림, 탭 머리 줄·터미널 단추·플랫폼이 다를 때 바꾸기, "에이전트 탭에서 보냄" 표시
// 방 서버·플랫폼 실행부만 가짜이고, 조정부·작업 공간(Workspaces)·작업 기억·git 은 실제예요(workspaceSwitch.test.mjs 와 같은 틀).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { readKoSource as readFileSync } from './koSource.mjs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FakeServer, fakeDisk, until } from './support/flowHarness.mjs';
import { Workspaces } from '../electron/workspace.mjs';
import { SoloStore } from '../electron/soloStore.mjs';
import { soloKey } from '../electron/soloScope.mjs';
import { CHAT_PLATFORM_IDS } from '../electron/agentPlatforms.mjs';
import { AiLive } from '../electron/aiLive.mjs';
import { sessionNote } from '../src/lib/soloList.js';
import { WS_DESK_TEXT } from '../core/workspaceText.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const ME = { id: 1, name: '윤시험', email: 'me@test.local' };
const g = (cwd, ...args) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8', timeout: 20000 }).trim();
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const SIDS = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'];
const OLD = '99999999-9999-4999-8999-999999999999'; // 작업 공간이 없는 방(2)의 옛 세션 칸

function harness() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-desk-')));
  const folder = join(base, 'ref');
  mkdirSync(folder);
  g(folder, 'init', '-q', '-b', 'main');
  writeFileSync(join(folder, 'a.txt'), 'a\n');
  g(folder, 'add', '.');
  g(folder, 'commit', '-qm', 'i');
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: ME.id, name: ME.name, ai: 'claude' }], flow: false, title: '로그인' });
  const disk = fakeDisk({ folder });
  disk.store.setRoom(2, { claudeSessionId: OLD });
  disk.store.rooms = () => [1, 2].map((id) => [id, disk.store.room(id)]);
  const workspaces = new Workspaces({ root: () => join(base, 'app', 'workspaces'), server: () => 'http://test.local', userId: () => ME.id });
  const h = { base, folder, disk, workspaces, calls: [], hold: null, n: 0, platformSessions: [] };
  const runner = async (o) => {
    const sid0 = o.sessionId || o.threadId || '';
    h.calls.push({ sid0, cwd: o.cwd, prompt: o.prompt, codex: 'threadId' in o });
    if (h.hold) await h.hold;
    const sid = sid0 || SIDS[h.n];
    h.n += 1;
    o.onSession?.(sid);
    if (!h.platformSessions.some((s) => s.sessionId === sid)) h.platformSessions.push({ sessionId: sid, summary: '로그인 화면', cwd: o.cwd, lastModified: h.n });
    writeFileSync(join(o.cwd, `f${h.n}.txt`), 'x\n');
    return { text: `답 ${h.n}`, sessionId: sid, threadId: sid, parts: [{ kind: 'diff', path: `f${h.n}.txt` }], refs: [] };
  };
  const store = new SoloStore(join(base, 'solo-meta'));
  store.setScope('http://test.local', ME.id);
  const api = {
    listClaude: async () => h.platformSessions, claudeInfo: async (id) => h.platformSessions.find((s) => s.sessionId === id) || null, claudeMessages: async () => [],
    listCodex: async () => [], codexThread: async () => null, codexTurns: async () => ({ turns: [], cursor: null }), claudeElsewhere: async () => [],
  };
  const orch = new Orchestrator({
    connection: server.connect(ME), deviceId: 'dev-1', liveDelay: 5, flowDelay: 1, askApproval: async () => 'deny',
    deps: { codexOwn: async () => '', store: disk.store, logs: disk.logs, workspaces, claudeUserMode: () => '', sessionApi: { claudeTitle: async () => '', claudeRename: async () => {}, codexName: async () => {} },
      runners: { claude: runner, codex: runner }, solo: { store, api, home: base, roomTitle: (id) => (id === 1 ? '로그인' : '옛 방') } },
  });
  orch.on('error', () => {});
  orch.setUser(ME);
  orch.dms.set(1, false);
  orch.dms.set(2, false);
  orch.setAiAvailability(Object.fromEntries(CHAT_PLATFORM_IDS.map((id) => [id, { available: true, connected: true, login: 'local' }])));
  orch.localAgentAllowed = () => true;
  orch.roomAi.set(1, 'claude');
  server.attach(ME.id, orch);
  Object.assign(h, { orch, solo: orch.solo, log: () => disk.logs.readLog(1), journal: () => workspaces.readJournal(1), done: () => { orch.stop(); rmSync(base, { recursive: true, force: true }); } });
  return h;
}

// 첫 시험보다 먼저 준비해요: 시험 사이에서 기다리면 앞의 시험이 끝난 것을 파일의 끝으로 볼 때가 있어요
const tmp = mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-wsdesk-'));
writeFileSync(path.join(tmp, 'entry.jsx'), `export { default as WorkspaceTab, deskTermBlock } from '${new URL('../src/components/WorkspaceTab.jsx', import.meta.url).pathname}';\nexport { TerminalContext } from '${new URL('../src/components/TerminalWorkspace.jsx', import.meta.url).pathname}';\n`);
await build({ entryPoints: [path.join(tmp, 'entry.jsx')], outfile: path.join(tmp, 'out.mjs'), bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' }, logLevel: 'silent' });
const { WorkspaceTab, deskTermBlock, TerminalContext } = await import(pathToFileURL(path.join(tmp, 'out.mjs')).href);
rmSync(tmp, { recursive: true, force: true });

test('목록·세션 정보: 작업 공간 세션은 workspace 표시로 막지 않고, 옛 방 세션 칸은 지금처럼 채널로 보내요', async () => {
  const h = harness();
  try {
    await h.orch.openWorkspace(1);
    await h.orch.chat(1, '로그인 화면 고쳐 줘');
    const sid = SIDS[0];
    const ch = h.solo.channels();
    assert.deepEqual(ch.get(`claude:${sid}`), { roomId: 1, title: '로그인', dm: false, workspace: true });
    assert.deepEqual(ch.get(`claude:${OLD}`), { roomId: 2, title: '옛 방', dm: false }, '작업 공간이 없는 방의 옛 칸은 workspace 없음');
    const rows = (await h.solo.list({ force: true })).rows;
    assert.equal(rows.find((r) => r.id === sid).channel.workspace, true, '목록 줄에도 실림(화면이 탭으로 염)');
    const info = await h.solo.info(soloKey('claude', sid));
    assert.equal(info.blocked, '', '막지 않음');
    assert.equal(info.channel.workspace, true);
    // 줄 도움말: 채널의 작업 공간 / 옛 칸은 그 작업 공간에서 사용 중
    assert.match(sessionNote({ channel: ch.get(`claude:${sid}`) }), /채널의 작업 공간이에요\.$/);
    assert.match(sessionNote({ channel: ch.get(`claude:${OLD}`) }), /작업 공간에서 사용 중이에요\.$/);
  } finally { h.done(); }
});

test('채널 패널과 에이전트 탭을 번갈아 보내도 한 세션·한 작업 폴더·한 일지, 탭 요청은 via desk', async () => {
  const h = harness();
  try {
    await h.orch.openWorkspace(1);
    const cwd = h.workspaces.get(1).cwd;
    await h.orch.chat(1, '패널에서 첫 요청');
    await h.orch.chat(1, '탭에서 이어서', null, null, [], '', null, 'desk');
    await h.orch.chat(1, '다시 패널에서');
    assert.deepEqual(h.calls.map((c) => c.sid0), ['', SIDS[0], SIDS[0]], '첫 차례가 만든 세션을 두 화면이 이어 씀');
    assert.ok(h.calls.every((c) => c.cwd === cwd), '같은 작업 폴더(worktree)');
    const mine = h.log().filter((e) => e.type === 'me');
    assert.deepEqual(mine.map((e) => [e.text, e.via || '']), [['패널에서 첫 요청', ''], ['탭에서 이어서', 'desk'], ['다시 패널에서', '']]);
    const turns = h.journal().filter((e) => e.kind === 'turn');
    assert.deepEqual(turns.map((e) => e.request), ['패널에서 첫 요청', '탭에서 이어서', '다시 패널에서'], '차례는 작업 공간 일지에 차례대로');
    // 작업 기억 진입 파일(Claude: 저장소 밖 상위 폴더 CLAUDE.md)도 같은 것
    assert.equal(h.workspaces.get(1).platform, 'claude');
  } finally { h.done(); }
});

test('두 곳에서 함께 보내면 하나만 돌고, 다른 하나는 대기 줄(에이전트 탭 표시)에서 기다렸다 같은 세션으로 돌아요', async () => {
  const h = harness();
  try {
    await h.orch.openWorkspace(1);
    await h.orch.chat(1, '처음');
    let release;
    h.hold = new Promise((r) => { release = r; });
    const queues = [];
    h.orch.on('live', (key, p) => { if (key === 1 && p?.queue) queues.push(p.queue); });
    const a = h.orch.chat(1, '패널에서 긴 일');
    await until(() => h.calls.length === 2);
    const b = h.orch.chat(1, '탭에서 동시에', null, null, [], '', null, 'desk');
    await until(() => queues.some((q) => q.some((x) => x.via === 'desk')));
    assert.equal(h.calls.length, 2, '탭 요청은 앞의 일이 끝나기를 기다림');
    assert.ok(h.orch.running.has(1));
    const waiting = queues.at(-1).find((x) => x.via === 'desk');
    assert.equal(waiting.text, '탭에서 동시에');
    release();
    h.hold = null;
    await Promise.all([a, b]);
    assert.equal(h.calls.length, 3);
    assert.deepEqual(h.calls.map((c) => c.sid0), ['', SIDS[0], SIDS[0]]);
    assert.deepEqual(h.log().filter((e) => e.type === 'me').map((e) => e.text), ['처음', '패널에서 긴 일', '탭에서 동시에']);
  } finally { h.done(); }
});

test('누른 작업의 플랫폼으로 바꾸고(탭의 [○○로 바꾸기]) 탭에서 보내면 그사이 한 일을 일지로 넘겨요', async () => {
  const h = harness();
  try {
    await h.orch.openWorkspace(1);
    await h.orch.chat(1, '클로드로 로그인 고쳐 줘');
    const r = await h.orch.wsSetPlatform(1, 'codex');
    assert.deepEqual([r.changed, r.from, r.to, r.count], [true, 'claude', 'codex', 1]);
    await h.orch.chat(1, '탭에서 코덱스로 이어서', null, null, [], '', null, 'desk');
    const last = h.calls.at(-1);
    assert.equal(last.codex, true, 'Codex 실행부');
    assert.equal(last.cwd, h.workspaces.get(1).cwd, '같은 작업 폴더');
    assert.ok(last.prompt.includes('[그사이 한 일]') && last.prompt.includes('클로드로 로그인 고쳐 줘'), 'Claude 가 한 일을 받음');
    assert.deepEqual(h.journal().map((e) => e.kind).filter((k) => k !== 'note'), ['turn', 'switch', 'turn']);
  } finally { h.done(); }
});

test('되풀이가 남아 있으면 플랫폼을 바꾸기 전에 묻고, 묻지 못하거나 취소하거나 그사이 막히면 되풀이도 플랫폼도 그대로예요', async () => {
  const h = harness();
  try {
    await h.orch.openWorkspace(1);
    let left = 2;
    h.orch.claudeLive.repeats = () => left;
    h.orch.claudeLive.stopRepeats = () => { left = 0; };
    const now = () => [left, h.orch.workspaceAi(1)];
    await assert.rejects(h.orch.wsSetPlatform(1, 'codex'), { code: 'repeats_left' });
    assert.equal((await h.orch.wsSetPlatform(1, 'codex', { confirmRepeats: async (n) => { assert.equal(n, 2); return false; } })).cancelled, true);
    await assert.rejects(h.orch.wsSetPlatform(1, 'codex', { confirmRepeats: async () => { h.orch.wsBusy.add(1); return true; } }), { code: 'ws_busy' });
    h.orch.wsBusy.delete(1);
    assert.deepEqual(now(), [2, 'claude']);
    assert.equal((await h.orch.wsSetPlatform(1, 'codex', { confirmRepeats: async () => true })).changed, true);
    assert.deepEqual(now(), [0, 'codex']);
  } finally { h.done(); }
});

test('다른 사람의 글이 섞인 일을 넘길 평소 대화만 되풀이를 묻고, 명령이나 섞이지 않은 대화는 묻지 않아요', async () => {
  const h = harness();
  try {
    await h.orch.openWorkspace(1);
    await h.orch.chat(1, '클로드로 시작');
    const id = h.workspaces.get(1).id;
    assert.ok(id);
    h.orch.claudeLive.repeats = () => 1;
    const asked = [];
    const ask = async (n) => { asked.push(n); return false; };
    assert.equal(typeof await h.orch.askChatRepeats(1, ask), 'function');
    h.workspaces.journal(1, { kind: 'turn', platform: 'codex', by: 'me', request: '팀 글로 정리', result: '정리함', foreign: 'members' });
    assert.equal(h.orch.workspaceDeltaKind(1, 'claude'), 'members');
    assert.equal(typeof await h.orch.askChatRepeats(1, ask, { command: true }), 'function');
    assert.deepEqual(asked, []);
    assert.equal(await h.orch.askChatRepeats(1, ask), null);
    await assert.rejects(h.orch.askChatRepeats(1), { code: 'repeats_left' });
    assert.deepEqual(asked, [1]);
  } finally { h.done(); }
});

test('대기 줄 공개 모양(aiLive.queue)에 via 가 실림', () => {
  const sent = [];
  const live = new AiLive((roomId, p) => sent.push([roomId, p]));
  live.setQueue(1, [{ id: 'a', kind: 'chat', label: 'x', text: '탭', files: [], held: false, via: 'desk' }, { id: 'b', kind: 'chat', label: 'x', text: '패널', files: [], held: false, via: 'evil' }]);
  assert.deepEqual(live.queue(1).map((q) => q.via), ['desk', undefined]);
});

test('IPC·화면 연결: ai:chat 의 via, 목록 줄 누르기·끌어 놓기, 탭 그리기, 대화 줄 표시', () => {
  const main = read('electron/main.mjs');
  assert.match(main, /orchestrator\.chat\(roomId, body, attach, command, quotes, op, target, opts\?\.via === 'desk' \? 'desk' : '', null, '', stopRepeats, '', null, null, opts\?\.now === true\)/);
  const home = read('src/components/Home.jsx');
  assert.match(home, /const pick = \(r, how = null\) => r\.channel && !r\.channel\.workspace \? onOpenAi\(r\.channel\.roomId\) : openListed\(r, \(\) => open\(r, how\)\);/);
  assert.match(home, /if \(!r \|\| \(r\.channel && !r\.channel\.workspace\)\) return false;/);
  assert.match(home, /rows\.find\(r => r\.key === tab\.id\)\?\.channel\?\.workspace \? workspaceTab\(/);
  assert.match(home, /if \(info\?\.channel\?\.workspace && renderWorkspace\) return renderWorkspace\(info\.channel\);/);
  assert.match(read('src/App.jsx'), /roomActivity=\{activity\} roomApprovals=\{windowRequests\.filter\(\(a\) => typeof a\.roomId === 'number'\)\}/);
  assert.match(read('src/lib/aiBackend.js'), /room\.aiChat\(roomId, text, fileIds, \{ \.\.\.\(opts \|\| \{\}\), via: 'desk' \}\)/);
  const chat = read('src/components/AiChat.jsx');
  assert.match(chat, /\{e\.via === 'desk' && <div className="ai-me-note">\{deskSent\(\)\}<\/div>\}/);
  assert.match(chat, /q\.via === 'desk' \? ` · \$\{deskSent\(\)\}` : ''/);
});

// 탭 부품(JSX)은 esbuild 로 묶어 가져와요(serviceBotFollowups.test.mjs 와 같은 방식). 처음 그리기만 봐요(효과·IPC 없이).

test('탭 머리 줄: 어느 채널의 작업 공간인지, [채널로 이동]·[터미널로 보기], 터미널을 열 수 없는 까닭', () => {
  const desk = { open: async () => {}, tabs: [], panes: [] };
  // 처음 그리기는 IPC 를 부르지 않아요(효과에서만). 통로 묶음을 만들 window.room 만 둬요.
  globalThis.window = { room: new Proxy({}, { get: () => () => Promise.resolve(null) }) };
  const html = renderToStaticMarkup(React.createElement(TerminalContext.Provider, { value: desk },
    React.createElement(WorkspaceTab, { skey: soloKey('claude', SIDS[0]), channel: { roomId: 1, title: '로그인', dm: false, workspace: true }, sessionAi: 'claude', draftKey: 'k', onOpenAi() {}, onToast() {} })));
  assert.match(html, /‘로그인’ 채널의 작업 공간/);
  assert.match(html, /aria-label="채널로 이동"/);
  assert.match(html, /aria-label="터미널로 보기"[^>]*data-view-toggle="terminal"/);
  // ⋯ 메뉴: 에이전트 탭·채널 작업 공간 패널과 같은 보기 방식(간단히·자세히) 구획을 맨 위에(2026-12-16 소유자)
  assert.match(html, /aria-label="더 보기"[^>]*aria-haspopup="menu"/);
  assert.match(read('src/components/WorkspaceTab.jsx'), /<Menu anchor=\{menu\}[^\n]*>\n\s*<ViewMenuItems close=\{\(\) => setMenu\(null\)\} onToast=\{onToast\} \/>/);
  assert.equal(deskTermBlock({ ai: 'claude', has: true, working: false }), '');
  assert.equal(deskTermBlock({ ai: 'claude', has: false, working: false }), WS_DESK_TEXT.termNeedFirst);
  assert.equal(deskTermBlock({ ai: 'codex', has: true, working: true }), WS_DESK_TEXT.termBusy);
  assert.equal(deskTermBlock({ ai: 'kiro', has: true, working: false }), '이 에이전트는 지원하지 않아요.');
  for (const has of [true, false]) assert.equal(deskTermBlock({ ai: 'claude', has, working: false, off: '보관' }), '보관'); // 보관한 방은 물은 적이 없어도 보관한 까닭
  // 문구: 잡담을 읽지 않는다는 규칙, 플랫폼이 다를 때
  assert.equal(WS_DESK_TEXT.readRule({ dm: false }), '채널의 메시지는 자동으로 읽지 않아요.');
  assert.equal(WS_DESK_TEXT.otherPlatform('Codex'), '이 작업 공간은 지금 Codex로 일해요.');
});

test('터미널([터미널로 보기])이 세션을 쥔 동안 패널·탭에서 보내면 터미널이 쓴다고 알려요', async () => {
  const h = harness();
  try {
    await h.orch.openWorkspace(1);
    await h.orch.chat(1, '처음');
    const sid = SIDS[0];
    h.orch.releaseSession(1, 'claude', sid);
    assert.equal(h.orch.useSession('terminal:tab-1', 'claude', sid), true, '터미널이 쥠(main.mjs 의 holder 이름)');
    const errors = [];
    h.orch.on('error', (roomId, e) => errors.push(e.message));
    const before = h.calls.length;
    await h.orch.chat(1, '패널에서 보내 봄');
    await h.orch.chat(1, '탭에서 보내 봄', null, null, [], '', null, 'desk');
    assert.equal(h.calls.length, before, '플랫폼을 부르지 않음');
    assert.deepEqual(errors, ['터미널을 끝내면 여기서 이어 보낼 수 있어요.', '터미널을 끝내면 여기서 이어 보낼 수 있어요.']);
    assert.match(h.log().filter((e) => e.type === 'error').at(-1).text, /터미널을 끝내면 여기서 이어 보낼 수 있어요/, '대화 기록 오류 줄(폰도 이 줄을 받아요)');
    h.orch.releaseSession('terminal:tab-1', 'claude', sid);
    await h.orch.chat(1, '터미널 끝낸 뒤', null, null, [], '', null, 'desk');
    assert.equal(h.calls.at(-1).sid0, sid, '끝낸 뒤 같은 세션으로 이어 감');
    // 터미널이 아닌 다른 범위가 쥐면 옛 문구 그대로
    h.orch.releaseSession(1, 'claude', sid);
    h.orch.useSession('solo:claude:x', 'claude', sid);
    await h.orch.chat(1, '또');
    assert.match(errors.at(-1), /에이전트 화면에서 이 작업을 사용하고 있어요/);
  } finally { h.done(); }
});

test('에이전트 탭의 홈 세션 줄도 터미널이 쥐면 터미널 문구(soloRunner)', () => {
  const src = read('electron/soloRunner.mjs');
  assert.equal((src.match(/isTerminalScope\((?:user0|other|user)\) \? TERMINAL_BUSY/g) || []).length, 3);
});

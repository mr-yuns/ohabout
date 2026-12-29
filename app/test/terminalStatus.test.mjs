// 화면: 터미널로 연 에이전트의 상태(OSC 7501)를 탭·홈 목록 줄·레일 배지에 대화와 같은 네 가지로 그리기
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyTerminalStatus, pickStatus, pruneTerminals, resumeTerminalStatus, seeTerminals, terminalTabStatus, waitingTerminals } from '../src/lib/terminalStatus.js';

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const st = (state, extra = {}) => ({ state, at: 1, ...extra });

test('상태 반영: 메인이 보낸 것을 탭마다 두고, null(셸 프롬프트·종료)이면 지움, 모르는 값은 무시', () => {
  let m = {};
  m = applyTerminalStatus(m, { id: 't1', status: st('working'), phase: 'working', agent: 'Claude Code' });
  assert.deepEqual(m.t1, { status: st('working'), phase: 'working', agent: 'Claude Code', seen: false });
  assert.equal(applyTerminalStatus(m, { id: '', status: st('done'), phase: 'done' }), m);
  m = applyTerminalStatus(m, { id: 't1', status: null, phase: '' });
  assert.deepEqual(m, {});
  assert.equal(applyTerminalStatus(m, { id: 't9', status: null, phase: '' }), m, '지울 것이 없으면 같은 객체');
});

test('표시: 내 차례(까닭과 CLI 글) · 일하는 중 · 멈춤 · 끝남(본 뒤에는 없음), 상태가 없으면 아무것도 없음', () => {
  assert.deepEqual(terminalTabStatus(null), { state: '', tip: '' });
  const wait = { status: st('blocked', { kind: 'permission', msg: '명령 실행 승인' }), phase: 'waiting', agent: 'Aider', seen: false };
  assert.deepEqual(terminalTabStatus(wait), { state: 'turn', tip: '승인을 기다려요 · 명령 실행 승인' });
  assert.equal(terminalTabStatus({ ...wait, status: st('blocked', { kind: 'auth' }) }).tip, '로그인이 필요해요');
  assert.deepEqual(terminalTabStatus({ status: st('working', { title: '테스트 실행' }), phase: 'working' }), { state: 'busy', tip: '일하는 중 · 테스트 실행' });
  assert.equal(terminalTabStatus({ status: st('error'), phase: 'failed' }).state, 'failed');
  const done = { status: st('done'), phase: 'done', seen: false };
  assert.equal(terminalTabStatus(done).state, 'done');
  assert.equal(terminalTabStatus({ ...done, seen: true }).state, '');
});

test('끝남은 그 탭을 보면 지우고, 닫힌 탭의 상태는 버림', () => {
  const m = { a: { status: st('done'), phase: 'done', seen: false }, b: { status: st('working'), phase: 'working', seen: false } };
  const seen = seeTerminals(m, ['a', 'b']);
  assert.equal(seen.a.seen, true);
  assert.equal(seen.b, m.b);
  assert.equal(seeTerminals(seen, ['a']), seen, '이미 본 것은 그대로');
  assert.deepEqual(Object.keys(pruneTerminals(m, ['b'])), ['b']);
  assert.equal(pruneTerminals(m, ['a', 'b']), m);
});

test('이어 열기 터미널의 상태는 그 홈 세션 키로, 레일 배지는 내 차례 터미널을 더함(이미 센 세션은 빼고)', () => {
  const tabs = [
    { id: 't1', kind: 'terminal', mode: 'resume', resumeKey: 'solo:claude:s1' },
    { id: 't2', kind: 'terminal', mode: 'agent', agent: 'aider' },
    { id: 't3', kind: 'ended', mode: 'resume', resumeKey: 'solo:claude:s2' },
  ];
  const m = { t1: { status: st('blocked'), phase: 'waiting' }, t2: { status: st('blocked'), phase: 'waiting' }, t3: { status: st('working'), phase: 'working' } };
  const by = resumeTerminalStatus(tabs, m);
  assert.deepEqual([...by.keys()], ['solo:claude:s1']);
  assert.equal(waitingTerminals(tabs, m), 2);
  assert.equal(waitingTerminals(tabs, m, new Map([['solo:claude:s1', 'approval']])), 1);
  assert.equal(pickStatus({ state: 'done', tip: '' }, { state: 'turn', tip: 'x' }).state, 'turn');
  assert.equal(pickStatus({ state: 'busy', tip: 'a' }, { state: 'failed', tip: 'b' }).tip, 'a');
});

test('화면 연결: App 이 상태를 들고 레일 배지에 더하며, 작업 공간·탭·목록 줄이 같은 표시를 씀', () => {
  const app = src('src/App.jsx');
  assert.match(app, /const \[termStatus, setTermStatus\] = useTerminalStatus\(\);/);
  assert.match(app, /termStatus=\{termStatus\} onTermStatus=\{setTermStatus\}/);
  // 막대 에이전트 배지 = 답을 기다리는 작업(lib/waitCounts.js agentTasks: 작업 + 입력을 기다리는 터미널, U-008)
  assert.match(app, /const agentTaskCount = waitCounts\(\{ agentRequests: soloRequests, waitingTerminals: waitingTerminals\(desk\.tabs, termStatus, waitingKeys\) \}\)\.agentTasks;/);
  assert.match(app, /agentTurns=\{agentTaskCount\}/);
  const ws = src('src/components/TerminalWorkspace.jsx');
  assert.match(ws, /window\.room\.onTerminalStatus\?\.\(\(p\) => setMap\(\(cur\) => applyTerminalStatus\(cur, p\)\)\)/);
  assert.match(ws, /window\.room\.terminalStatuses\?\.\(\)/);
  assert.match(ws, /window\.room\.onOpenTerminal\?\.\(\(\{ id \} = \{\}\) => \{/);
  assert.match(ws, /onTermStatus\(\(cur\) => seeTerminals\(cur, ids\)\);/);
  const desk = src('src/components/SessionDesk.jsx');
  assert.match(desk, /: tab\.kind === 'terminal' \? terminalTabStatus\(termStatus\[tab\.id\]\) :/);
  const home = src('src/components/Home.jsx');
  assert.match(home, /pickStatus\(sessionStatus\(\{ wait, busy: !!row\.busy, failed, unread: !!row\.unreadReply, limit: row\.limitWait \|\| null, bg: row\.busy \|\| !rowFailed\(row\) \? row\.bgTasks \|\| 0 : 0, working: busy, queued \}\), terminalTabStatus\(term\)\)/);
  assert.match(home, /resumeTerminalStatus\(desk\.tabs, desk\.termStatus \|\| \{\}\)/);
});

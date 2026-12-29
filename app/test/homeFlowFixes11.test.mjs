// 홈·세션 탭·터미널·진행 흐름 결함 수정 11차: 단계 편집기 취소·채널 터미널 안내·끝난 터미널 다시 열기·⌘⇧T·포커스·승인 전 할 일·단축키 문구·접근성 이름·좁은 칸 ⌘D
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync as rawFile } from 'node:fs';
import { readKoSource as readFileSync } from './koSource.mjs';
import { followStageSnap, snapshotStages, stageKeysStale } from '../src/lib/stages.js';
import { initialDesk, sessionDesk } from '../src/lib/sessionDesk.js';
import { SESSION_SHORTCUTS, sessionKey } from '../src/lib/sessionKeys.js';
import { deskCompact, deskGeometry } from '../src/lib/sessionGeometry.js';

const src = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const between = (text, from, to) => { const at = text.indexOf(from); assert.ok(at >= 0, from); return text.slice(at, text.indexOf(to, at + from.length)); };

test('0. 단계 편집 중 밖에서 목록이 통째로 바뀌면 [취소]가 되돌아갈 목록도 새 목록이 된다', () => {
  const mine = [{ id: 'a', label: '기획' }, { id: 'b', label: '개발' }];
  const theirs = [{ id: 'a', label: '기획' }, { id: 'b', label: '개발' }, { id: 'c', label: 'QA', roles: ['QA'] }];
  const snap = snapshotStages(mine);
  // 다른 사람이 단계를 바꿔 밖에서 새 목록이 들어옴(stale): 취소 기준이 새 목록으로
  const stale = stageKeysStale(2, theirs, mine);
  assert.equal(stale, true);
  const next = followStageSnap(snap, stale, theirs);
  assert.deepEqual(next, theirs);
  assert.notEqual(next, theirs); // 따로 떠 둔 사본(이후 고침과 섞이지 않게)
  assert.notEqual(next[2].roles, theirs[2].roles);
  // 내가 고친 것을 그대로 돌려받으면(stale 아님) 처음 기억한 목록을 그대로 둠
  assert.equal(followStageSnap(snap, stageKeysStale(2, mine, mine), mine), snap);
  // 편집기가 닫혀 있어 기억한 목록이 없으면 그대로 없음
  assert.equal(followStageSnap(null, true, theirs), null);
  const editor = src('src/components/StageEditor.jsx');
  assert.match(editor, /snap\.current = followStageSnap\(snap\.current, stale \|\| external, value\);/);
  assert.match(editor, /onClick=\{\(\) => \{ if \(snap\.current\) put\(snap\.current\); close\(\); \}\}>\{?취소/);
});

test('1. 대화 접근을 잃어 닫힌 터미널: 메인이 까닭과 대화 이름을 보내고, 화면은 알리고 끝난 탭으로 남긴다', () => {
  const main = src('electron/main.mjs');
  const closeWin = between(main, 'function closeRoomWindow(roomId) {', '\n}\n');
  assert.match(closeWin, /const roomName = stripBidi\(search\.rooms\.get\(roomId\)\?\.title \|\| ''\)\.slice\(0, 200\);/);
  assert.match(closeWin, /const dm = orchestrator\.roomDm\(roomId\);/);
  assert.match(closeWin, /closeTerminal\(entry, \{ reason: 'room_access', roomName, dm \}\)/);
  assert.match(main, /entry\.owner\.send\('terminal:removed', \{ id: entry\.id, \.\.\.\(reason \? \{ reason, roomName, dm \} : \{\}\) \}\);/);
  const ws = src('src/components/TerminalWorkspace.jsx');
  const removed = between(ws, 'window.room.onTerminalRemoved(', '}), [dispatch, onToast]);');
  assert.match(removed, /reason === 'room_access' && !closing\.current\.has\(id\)/);
  assert.match(removed, /'\{where\} 접근할 수 없어 터미널을 닫았어요\.'/);
  assert.match(rawFile(new URL('../src/components/TerminalWorkspace.jsx', import.meta.url), 'utf8'), /t\('session\.term\.roomGone', \{ where: roomPlace\(dm, roomName, '에'\), title: roomName, kind: roomKind\(dm\) \}\)/);
  assert.match(removed, /dispatch\(\{ type: 'end', id, note: text \}\);\n\s*onToast\(text, null, 'note'\);/);
  assert.match(src('src/components/SessionDesk.jsx'), /\{tab\.note \|\| '이 탭의 \{label\} 프로세스가 끝났어요\.'\}/);

  // 끝난 탭으로 바꿈: 같은 자리·같은 id, 다시 열 수 있는 정보와 까닭을 남김
  let desk = sessionDesk(initialDesk(), { type: 'open', tab: { id: 't1', kind: 'terminal', label: '셸', mode: 'shell', scope: 5, cwd: '/x' } });
  desk = sessionDesk(desk, { type: 'open', tab: { id: 'solo:claude:s1', kind: 'chat' } });
  const ended = sessionDesk(desk, { type: 'end', id: 't1', note: '‘개발’ 채널에 접근할 수 없어 터미널을 닫았어요.' });
  assert.deepEqual(ended.tabs[0], { id: 't1', kind: 'ended', mode: 'shell', label: '셸', scope: 5, note: '‘개발’ 채널에 접근할 수 없어 터미널을 닫았어요.' });
  assert.deepEqual(ended.panes, desk.panes);
  // 터미널이 아닌 탭·없는 탭은 그대로
  assert.equal(sessionDesk(desk, { type: 'end', id: 'solo:claude:s1' }), desk);
  assert.equal(sessionDesk(desk, { type: 'end', id: 'none' }), desk);
});

test('2. 끝난 터미널의 "새 … 열기"는 같은 폴더(fromTab)로 열고 메인에 남은 앞 터미널을 정리한다', () => {
  const ws = src('src/components/TerminalWorkspace.jsx');
  // 터미널로 여는 에이전트(mode 'agent')가 생겨, 다시 열 때 같은 에이전트를 넘기는 인자가 끝에 붙었어요.
  assert.match(ws, /reopen: tab => open\(tab\.scope, tab\.mode, tab\.kind === 'terminal' \? tab\.id : null, state\.panes\.indexOf\(tab\.id\), tab, tab\.mode === 'agent' \? \{ agent: tab\.agent \} : null\),/);
  assert.match(ws, /dispatch\(\{ type: 'replace', id: replacedId, tab: liveTab \}\);\n(\s*\/\/.*\n)?\s*if \(ended\?\.kind === 'terminal'\) window\.room\.terminalClose\(ended\.id\)\.catch\(\(\) => \{\}\);/);
  // 메인: 앞 터미널이 있으면 그 폴더를 씀
  assert.match(src('electron/main.mjs'), /if \(previous && mode !== 'resume' && typeof scope !== 'number'\) \{\n\s*cwd = previous\.launch\.cwd;/);
  const view = src('src/components/TerminalView.jsx');
  assert.doesNotMatch(view, /출력은 남겨 둔 채/);
  assert.match(view, /같은 폴더로 새 터미널을 엽니다\(이 탭을 새 터미널로 바꾸므로 앞 출력은 남지 않음\)/);
});

test('3. ⌘⇧T: 보관한 대화만 건너뛰고, 폴더 문제는 그대로 열며, 대화에 묶인 대화는 목록처럼 대화로 간다', () => {
  const ws = src('src/components/TerminalWorkspace.jsx');
  const reopen = between(ws, 'const reopenOne = async (skip) => {', '\n  };\n');
  assert.doesNotMatch(reopen, /if \(info\.blocked/); // 폴더 문제로는 막지 않음
  assert.match(reopen, /if \(got\?\.archived\) continue;\n\s*record = last; info = got;\n\s*break;/);
  assert.match(reopen, /if \(info\.channel && !info\.channel\.workspace\) \{ dispatch\(\{ type: 'close', id: record\.tab\.id, forget: true \}\); onOpenAi\?\.\(info\.channel\.roomId\); return false; \}/);
  assert.match(reopen, /dispatch\(\{ type: 'restoreClosed', record \}\);/);
  // 목록에서 누를 때와 같은 경로(옛 방 세션 → 채널의 작업 공간 창, 작업 공간 세션은 탭으로 다시 엶: 서비스 봇 v2 PR 7)
  assert.match(src('src/components/Home.jsx'), /const pick = \(r, how = null\) => r\.channel && !r\.channel\.workspace \? onOpenAi\(r\.channel\.roomId\) : openListed\(r, \(\) => open\(r, how\)\);/);
  assert.match(src('src/App.jsx'), /<TerminalWorkspace [^>]*onOpenAi=\{openAi\}/);
});

test('4. 할 일 추가 뒤 입력칸이 다시 켜진 다음에 포커스를 돌려준다', () => {
  const flow = src('src/components/FlowPanel.jsx');
  const add = between(flow, 'function AddTask(', '\n  return (');
  assert.match(add, /useEffect\(\(\) => \{\n\s*if \(busy \|\| !refocus\.current\) return;\n\s*refocus\.current = false;[\s\S]*?if \(now && now !== document\.body && !ref\.current\?\.closest\('\.flow-add'\)\?\.contains\(now\)\) return;\n\s*ref\.current\?\.focus\(\);\n\s*\}, \[busy\]\);/);
  assert.match(add, /\} finally \{\n\s*refocus\.current = true;\n\s*setBusy\(false\);\n\s*\}/);
  assert.doesNotMatch(add, /setBusy\(false\);\n\s*ref\.current\?\.focus\(\);/);
});

test('5. 키보드로 누른 단추가 사라져도 포커스를 잃지 않는다', () => {
  const flow = src('src/components/FlowPanel.jsx');
  const move = between(flow, '  function move(to, draft) {', '\n  const start = ');
  assert.match(move, /const stageBox = rowButton\.current\?\.closest\('\.flow-stage'\);/);
  assert.match(move, /setHandoffDraft\(null\);\n\s*requestAnimationFrame\(/); // 성공한 뒤에만
  assert.match(move, /stageBox\.querySelector\(`\[data-task-row="\$\{task\.id\}"\]`\)/);
  assert.match(move, /row && !row\.closest\('details:not\(\[open\]\)'\) \? row : stageBox\.querySelector\('\.flow-stage-head'\)/);
  const editor = src('src/components/StageEditor.jsx');
  assert.match(editor, /const focus = \(list, i\) => requestAnimationFrame\(\(\) => list\.current\[i\]\?\.focus\(\)\);/);
  assert.match(editor, /return focus\(live \? handles : inputs, Math\.min\(i, value\.length - 2\)\);/);
  assert.match(editor, /const close = \(\) => \{[^\n]*requestAnimationFrame\(\(\) => foldButton\.current\?\.focus\(\)\); \};/);
  assert.match(editor, /<button type="button" ref=\{foldButton\} className="btn sm" [^\n]*>고치기<\/button>/);
  // 내 AI 칸·대화 머리의 터미널 바로가기(TerminalLauncher)는 꼭 필요한 메뉴만 두기로 하면서 없앴습니다.
});

test('6. 승인 전 분담 요청 할 일은 펼쳐도 상태 단추와 [인계하고 완료]가 없고, [돌려보내기]·"승인 대기"는 남는다', () => {
  const flow = src('src/components/FlowPanel.jsx');
  // 주 단추 하나만 보이고 나머지는 ⋯ 에(2026-12-23 확정 시안 04). 승인 전 조건은 줄마다 그대로
  assert.match(flow, /const closed = \['done', 'dropped'\]\.includes\(task\.status\);/);
  assert.match(flow, /\.\.\.\(!unapproved && \(!closed \|\| task\.byAi\) \? statusMoves\(task\)\.filter\(\(m\) => m\.to !== 'done'\)\.map\(\(m\) => <MenuItem /);
  assert.match(flow, /\{closed && !unapproved && !task\.byAi && statusMoves\(task\)\.map\(\(m\) => <button /);
  assert.match(flow, /!running && !unapproved && !closed && <MenuItem key="handoff"[^\n]*hint=[^\n]*<\/MenuItem>/);
  assert.match(flow, /declinable && <MenuItem key="decline" disabled=\{busy\} onClick=\{act\(\(\) => setDeclining\(true\)\)\}>돌려보내기<\/MenuItem>/);
  assert.match(flow, /\{unapproved && <p className="hint">승인 대기<\/p>\}/);
  assert.match(flow, /const checkable = !task\.byAi && actable && !running && !unapproved && !editing &&/); // 줄 앞 완료 동그라미도 같은 조건
});

test('7. ⌘⌥Enter 안내는 실제 동작(분할 해제)을 말한다', () => {
  assert.equal(sessionKey({ code: 'Enter', metaKey: true, altKey: true, shiftKey: false, ctrlKey: false }), 'unsplit');
  const line = SESSION_SHORTCUTS.find(([keys]) => keys === '⌘⌥↵');
  assert.equal(line[1], '분할 해제(현재 칸만 남기기)');
});

test('8. 담당자·분담할 사람 단추의 읽는 이름에 지금 고른 사람이 들어간다', () => {
  const flow = src('src/components/FlowPanel.jsx');
  assert.match(flow, /aria-label=\{`\$\{label\}: \$\{shown\}`\}/);
  assert.match(flow, /aria-label="분담할 사람: \{name\}"/);
  assert.match(rawFile(new URL('../src/components/FlowPanel.jsx', import.meta.url), 'utf8'), /t\('flow\.panel\.add\.assignee', \{ name: teammate\?\.name \|\| \(missing \? t\('flow\.panel\.add\.chooseAgain'\) : t\('flow\.panel\.me'\)\) \}\)/);
  assert.doesNotMatch(flow, /aria-label="분담할 사람"/);
});

test('9. 좁은 칸에서는 ⌘D 도 메뉴처럼 좌우 분할을 하지 않고 위아래로 나눈다', () => {
  assert.equal(deskCompact(539), true);
  assert.equal(deskCompact(540), false);
  // deskGeometry 의 기본값도 같은 기준
  const desk = { tabs: [{ id: 'a' }, { id: 'b' }], panes: ['a', 'b'], activePane: 0, direction: 'columns', ratio: 0.5 };
  const narrow = deskGeometry(desk, 500, 800);
  assert.equal(narrow.panes[0].x, narrow.panes[1].x); // 위아래로 보임
  const ws = src('src/components/TerminalWorkspace.jsx');
  assert.match(ws, /const direction = splitThatFits\(asked === 'columns' && box && deskCompact\(roomFor\(box\)\.width\) \? 'rows' : asked, /);
  assert.match(ws, /command === 'rows' \|\| command === 'columns'\) \{\n\s*if \(splitDesk\(command\)\) focusDeskInput\(\);/);
  const sessionDeskView = src('src/components/SessionDesk.jsx');
  assert.match(sessionDeskView, /const compact = deskCompact\(contentSize\.width\);/);
  assert.match(sessionDeskView, /<MenuItem hint="⌘D" disabled=\{!canCols\}/);
});

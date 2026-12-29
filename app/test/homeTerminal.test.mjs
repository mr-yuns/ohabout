// 홈(대화 목록·대화 화면)과 터미널: 확인용 앱에서 재현한 결함을 다시 들이지 않게 지킵니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readKoSource } from './koSource.mjs';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');
const home = read('src/components/Home.jsx');
const desk = read('src/components/SessionDesk.jsx');
const term = read('src/components/TerminalView.jsx');

test('에이전트 목록 줄 강조가 대화 칸 목록(양옆 6px)과 같은 자리(스크롤 막대 자리를 늘 비움)', () => {
  assert.match(read('src/home.css'), /\.solo-rows \{ flex: 1; min-height: 0; overflow-y: auto; scrollbar-gutter: stable; padding: 0 0 8px 6px;/);
  assert.match(read('src/home.css'), /\.solo-rows::-webkit-scrollbar \{ width: 6px; \}/);
  assert.match(read('src/styles.css'), /\.room-list \{ flex: 1; overflow-y: auto; padding: 0 6px 8px;/);
});

test('머리 줄의 선택 요청은 한 번만, 좁은 창의 자동 닫힘은 접기 설정으로 저장하지 않음', () => {
  assert.match(home, /if \(pickReq\?\.key\) \{ setPicking\([^;]*\); onPickUsed\?\.\(\); \}/);
  assert.match(home, /onPickUsed=\{\(\) => setPickReq\(null\)\}/);
  // 넓은 창의 여닫기는 대화 화면과 같은 값 하나(App 의 listOpenPref·onListOpenPref)에 저장하고 따릅니다.
  assert.match(home, /const setListOpen = \(v\) => \{ if \(inSlot && narrowRef\.current\) \{ onListFloat\?\.\(v\); return; \} if \(!narrowRef\.current\) onListOpenPref\?\.\(v\); setListOpenState\(v\); \};/);
  assert.match(home, /if \(wasNarrow\.current && !narrow\) setListOpenState\(listOpenPref\);/);
  assert.match(home, /useEffect\(\(\) => \{ if \(!narrowRef\.current\) setListOpenState\(listOpenPref\); \}, \[listOpenPref\]\);/);
  assert.match(home, /useListMotion\(listOpen, !narrow && !floated\.current && \(active \|\| \(!!listSlot && listShown\)\)\)/);
  assert.doesNotMatch(home, /home:listOpen|readListOpen|writeListOpen/);
  const app = readKoSource(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /listOpenPref=\{!sideHidden\} onListOpenPref=\{setListShown\} active=\{!!homeShown\}/);
  // 막대 단추는 둘째 칸 목록만 바꾸고, 접혀 있으면 펼침(한 작업 공간: 오른쪽 작업 공간·포커스는 그대로)
  assert.match(app, /actWork\(\{ type: 'list', list: next \}\);\n\s+if \(sideHidden && !tight && expand && next !== 'home'\) toggleSidebar\(\);/);
});

test('목록에서 이름을 바꾸다 다른 곳을 누르면 포커스를 목록 줄로 되돌리지 않음', () => {
  assert.match(home, /onBlur=\{\(\) => finish\(true, true\)\}/);
  assert.match(home, /rename: async \(row, value, \{ blur = false \} = \{\}\) => \{\n      setRenaming\(''\);\n      if \(!blur\) focusRow\(row\.key\);/);
});

test('내용 검색(⌘K 로 옮김, 2026-12-21): 새 결과가 올 때까지 앞 결과를 이어 쓰고, 목록 선택은 늘 범위로 정리', () => {
  const pal = readKoSource(new URL('../src/dialogs/SearchPalette.jsx', import.meta.url), 'utf8');
  assert.match(pal, /query\.startsWith\(content\.q\) \|\| content\.q\.startsWith\(query\) \? content\.hits : null;/);
  assert.doesNotMatch(home, /contentMix/);
  assert.match(home, /const picked = useMemo\(\(\) => pickedRows\(picking, rows, scope, \(r\) => canPick\(r\.key\)\), \[picking, rows, scope, canPick\]\);/);
  assert.match(home, /onManage\(action, picked, \{ after: \(\) => setPicking\(null\), pick: picking, scope \}\)/);
});

test('대화 화면: 이름 고치기는 다른 대화로 바뀔 때만 닫고, 밀려난 기록도 이어 읽으며, 닫은 탭의 검색 이동은 지움', () => {
  assert.match(home, /useEffect\(\(\) => \{ setEdit\(null\); \}, \[skey\]\);/);
  assert.match(home, /const hit = memo\.history\.get\(skey\) \|\| \(histRef\.current\?\.skey === skey \? histRef\.current : null\);/);
  assert.match(home, /const cur = memo\.history\.get\(skey\) \|\| \(histRef\.current\?\.skey === skey \? histRef\.current : null\);/);
  assert.match(home, /if \(jump && !desk\.tabs\.some\(\(t\) => t\.id === jump\.key\)\) setJump\(null\);/);
});

test('새 대화·갈래의 줄이 나중에 생겨도 그 줄로 스크롤, 일부만 지워져도 지워진 대화의 탭은 닫음', () => {
  assert.match(home, /if \(i === undefined \|\| !box\.current\) return;\n    lastSel\.current = sel;/);
  assert.match(home, /await load\(\);\n          const left = new Set\(\(memo\.list\?\.rows \|\| \[\]\)\.map\(\(r\) => r\.key\)\);/);
});

test('새 작업: 목록 거르기가 전체면 칩 줄의 첫 플랫폼으로, 플랫폼이면 그 플랫폼으로 오른쪽 칸에 바로 시작 화면(모델은 시작 화면에서 고름)', () => {
  assert.match(home, /async function newChat\(_anchor, only = '', \{ pick = false, chooseFolder = false, from = '', closeFrom = false \} = \{\}\) \{\n    const filter = typeof only === 'string' && only \? only : memo\.historyFilter;\n    const plan = quickStartPlan\(check, filter, stripOrder\(agentChoices\(check\), readStripHidden\(\)\)\);/);
  assert.doesNotMatch(home, /<Modal title="새 작업"/);
  assert.match(read('src/lib/homeAi.js'), /room\.soloNew\(ai, folder, model\)/);
  assert.doesNotMatch(desk, /Claude Code 터미널|Codex 터미널|셸로 열기/);
});

test('분할한 칸에서는 그 칸의 폭으로 대화 정보 칸을 붙일지 겹칠지 정함', () => {
  assert.match(desk, /renderChat\(tab, focused, paneInfo\?\.width \|\| 0, shown\)/); // 넷째 값: 칸이 화면에 보이는지(보이면 새 답변 읽음, test/readVisible.test.mjs)
  assert.match(home, /infoMode=\{paneW \? infoPaneMode\(paneW, 0, sideOf\(tab\.id\)\) : infoPaneMode\(bodyW, listOpen && !narrow && !inSlot \? listWidth : 0, sideOf\(tab\.id\)\)\}/);
});

test('터미널: 쓰는 중에 끝나면 탭에 종료됨·같은 자리에서 새로 열기, 바탕의 자투리도 터미널 색, 탭을 닫으면 입력으로 포커스', () => {
  assert.match(term, /setEnded\(true\);\n      exitedRef\.current\?\.\(id\);/);
  assert.match(term, /\{ended && onReopen && <button type="button" className="btn sm terminal-reopen" data-terminal-reopen onClick=\{onReopen\}>/);
  assert.match(desk, /\(tab\.kind === 'terminal' && exited\.has\(tab\.id\)\) \|\| \(tab\.kind === 'ended' && resumeRow\(tab\)\) \? '\{label\} · 종료됨'/);
  assert.match(desk, /onExited=\{markExited\} onReopen=\{\(\) => desk\.reopen\(tab\)\}/);
  // × 단추와 탭의 Delete 가 같은 닫기(닫은 뒤 입력으로 포커스)를 씀
  assert.match(desk, /const closeTab = id => Promise\.resolve\(desk\.close\(id\)\)\.then\(focusDeskInput\);/);
  assert.match(desk, /onClick=\{\(\) => closeTab\(tab\.id\)\}/);
  assert.match(read('src/terminal.css'), /\.terminal-surface \.xterm \.xterm-viewport \{ background-color: #15171a; \}/);
});

// 연결한 모델 새 대화의 이름 바꾸기 확인은 그 모델을 없애며 뺐어요(아래 soloRunner 검사).
test('찾기의 이전·다음 단추는 같은 꺾쇠 모양', () => {
  assert.match(read('src/lib/icons.jsx'), /ChevronUp: \(p\) => <I sw=\{1\.8\} \{\.\.\.p\} d="M6 15l6-6 6 6" \/>/);
  assert.match(read('src/components/TerminalFind.jsx'), /<Icon\.ChevronUp size=\{14\} \/>/);
  assert.match(read('src/components/AiChat.jsx'), /onClick=\{\(\) => moveFind\(-1\)\}><Icon\.ChevronUp size=\{14\} \/>/);
});

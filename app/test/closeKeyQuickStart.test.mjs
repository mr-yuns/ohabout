// ⌘W(닫을 탭이 없으면 창 닫기), 에이전트 목록의 '새 대화'(거르기로 고른 플랫폼이면 창 없이 바로 시작·빈 대화에서 폴더 바꾸기),
// 두 목록 맨 아래의 같은 에이전트 연결 카드(AgentFoot)를 봅니다(순수 함수 + 소스 확인).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSoloSession, isLastAiStorageKey, newTaskTarget, quickStartFolder, quickStartPlan } from '../src/lib/homeAi.js';
import { CHAT_TAB_SHORTCUTS, SESSION_SHORTCUTS } from '../src/lib/sessionKeys.js';
import { sessionKeys } from '../src/lib/draftKey.js';
import { closeKeyAction } from '../src/lib/closeKey.js';
import { chatDesk, initialChatDesk } from '../src/lib/chatDesk.js';
import { initialDesk, sessionDesk } from '../src/lib/sessionDesk.js';
import { readKoSource } from './koSource.mjs';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');
const home = read('src/components/Home.jsx');
const term = read('src/components/TerminalWorkspace.jsx');
const side = read('src/components/Sidebar.jsx');

// ---------- ⌘W

test('⌘W 판단(closeKeyAction): 떠 있는 창이 있으면 아무것도 안 함, 탭·빈 칸·창 순', () => {
  const chat = (...rooms) => rooms.reduce((s, room) => chatDesk(s, { type: 'open', room }), initialChatDesk());
  const desk = (n) => Array.from({ length: n }, (_, i) => i).reduce((s, i) => sessionDesk(s, { type: 'open', tab: { id: `solo:claude:new-${i}`, kind: 'chat' } }), initialDesk());
  for (const overlay of [true, false]) {
    const want = (v) => (overlay ? 'blocked' : v);
    // 대화 화면: 탭 있음 → 탭, 탭 없음 → 창, 분할한 빈 칸 → 칸, 탭은 있는데 고른 탭이 없음 → 아무것도
    assert.equal(closeKeyAction({ overlay, chat: chat(1, 2) }), want('tab'));
    assert.equal(closeKeyAction({ overlay, chat: initialChatDesk() }), want('window'));
    assert.equal(closeKeyAction({ overlay, chat: chatDesk(chat(1), { type: 'split', direction: 'rows' }) }), want('pane'));
    assert.equal(closeKeyAction({ overlay, chat: chatDesk(chat(1, 2), { type: 'deselect' }) }), 'blocked');
    // 에이전트 화면: 탭 있음 → 탭, 탭 없음 → 창, 빈 칸 → 칸
    assert.equal(closeKeyAction({ overlay, desk: desk(1) }), want('tab'));
    assert.equal(closeKeyAction({ overlay, desk: initialDesk() }), want('window'));
    assert.equal(closeKeyAction({ overlay, desk: sessionDesk(desk(1), { type: 'split', direction: 'rows' }) }), want('pane'));
    // 별도 창의 대화·탭이 없는 다른 화면 → 창
    assert.equal(closeKeyAction({ overlay }), want('window'));
    // 두 책상이 함께 보이는 중: 닫을 것이 없으면 창 대신 그 책상을 접음(탭·칸은 그대로)
    assert.equal(closeKeyAction({ overlay, chat: initialChatDesk(), work: true }), want('collapse'));
    assert.equal(closeKeyAction({ overlay, desk: initialDesk(), work: true }), want('collapse'));
    assert.equal(closeKeyAction({ overlay, desk: desk(1), work: true }), want('tab'));
  }
});

test('⌘W: 대화 화면에서 닫을 대화 탭이 없으면 에이전트 화면의 탭이 남아 있어도 창을 닫음(떠 있는 창이 있으면 막음)', () => {
  assert.match(term, /if \(!visible\) \{\n      if \(command === 'close'\) \{ if \(closeKeyAction\(\{ overlay: closeBlocked \}\) === 'window'\) void window\.room\.closeWindow\(\); return true; \}\n      return false;\n    \}/);
  assert.doesNotMatch(term, /command === 'close' && !state\.tabs\.length/);
  // 대화 화면(App 의 runChat)이 먼저 받고, 'window' 일 때만 false 로 넘김. 떠 있는 창(그려지지 않는 중 포함)은 overlay 로 막음
  assert.match(term, /if \(!visible && onChatCommand\?\.\(command\)\) return true;/);
  const app = read('src/App.jsx');
  // 두 책상이 함께 보이는 중(한 작업 공간)이면 창 대신 포커스 책상을 접음
  assert.match(app, /const action = closeKeyAction\(\{ overlay: !!overlay, chat: !config\.windowRoomId && mainView === 'chat' && !coversDesks\(list\) \? chatDesk : null, work: view\.show === 'both' \}\);/);
  assert.match(app, /return action !== 'window';/);
  assert.match(app, /visible=\{!!homeShown\} covered=\{!config\.windowRoomId && coversDesks\(list\)\} closeBlocked=\{!!overlay\}/);
  // 홈·서비스 봇 화면이 가린 동안은 보이지 않는 탭·책상을 건드리지 않고 창을 닫음(대화 화면·에이전트 탭보다 먼저 봄)
  const covered = term.indexOf("if (command === 'close' && covered) { if (!closeBlocked) void window.room.closeWindow(); return true; }");
  assert.ok(covered > 0 && covered < term.indexOf('onChatCommand?.(command)'));
  // 에이전트 화면은 같은 함수로(탭이 없으면 창)
  assert.match(term, /const target = closeKeyAction\(\{ overlay: closeBlocked, desk: state, work: !!onCollapse \}\);\n      if \(target === 'collapse'\) onCollapse\(\);\n      else if \(target === 'window'\) void window\.room\.closeWindow\(\);/);
  // 메인은 창을 직접 닫지 않고 화면에 묻습니다(창 닫기는 window 'close' 의 남은 것 확인을 거침)
  const main = read('electron/main.mjs');
  // 화면의 window.close() 는 창의 'close' 를 거치지 않아 적던 것이 묻지도 저장되지도 않고 닫혀요
  assert.doesNotMatch(term, /window\.close\(\)/);
  assert.match(main, /handle\('window:close', \(e\) => \{ BrowserWindow\.fromWebContents\(e\.sender\)\?\.close\(\); \}, \{ sender: true \}\);/);
  assert.match(main, /contents\.send\('menu:command', 'closeSessionTab'\);/);
  assert.match(read('electron/menuTemplate.mjs'), /\{ label: '탭 또는 창 닫기', accelerator: 'Command\+W'/);
  assert.match(main, /app\.on\('activate', \(\) => showPrimaryWindow\(\)\);/);
});

test('⌘W 단축키 안내: 대화 탭·에이전트 탭 모두 "탭이 없으면 창 닫기"', () => {
  assert.deepEqual(CHAT_TAB_SHORTCUTS.find(([k]) => k === '⌘W'), ['⌘W', '현재 작업 탭 닫기 · 탭이 없으면 창 닫기']);
  assert.deepEqual(SESSION_SHORTCUTS.find(([k]) => k === '⌘W'), ['⌘W', '현재 탭 닫기 · 탭이 없으면 창 닫기']);
});

// ---------- 새 대화 바로 시작

const check = {
  claude: { connected: true, available: true, login: 'ok' },
  codex: { connected: true, available: true, login: 'needed' },
  cursor: { connected: true, available: false, login: 'local' },
  copilot: { connected: true, available: true, login: 'local' },
  aider: { connected: true, available: true, login: 'local' },
};

test('바로 시작 판단: 거르기가 전체면 목록 칩 줄의 첫 플랫폼으로 열고 고르기를 펼침, 플랫폼을 골라 두면 그 플랫폼으로 바로', () => {
  const chat = (ai, native, pick, note = '') => ({ start: 'chat', ai, native, pick, note });
  assert.deepEqual(quickStartPlan(check, '', ['copilot', 'claude']), chat('copilot', false, true), "'전체'면 칩 줄의 첫 플랫폼, 플랫폼 고르기를 펼침");
  assert.deepEqual(quickStartPlan(check, '', ['codex', 'claude']), chat('claude', true, true), '로그인이 필요한 칩은 건너뜀');
  assert.deepEqual(quickStartPlan(check, '', []), chat('claude', true, true), '칩 차례를 모르면 쓸 수 있는 첫 대화 에이전트');
  assert.equal(quickStartPlan(null, '').start, '', '연결을 확인하는 중이면 열지 않음');
  assert.match(quickStartPlan(null, '').note, /확인/);
  assert.deepEqual(quickStartPlan(check, 'copilot', ['claude']), chat('copilot', false, false), '거르기를 골랐으면 그 에이전트가 먼저, 고르기는 펼치지 않음');
});

test('새 작업 시작 화면: 보내기 전 새 탭만, 최근 폴더·바로 하기 단추, 보낸 뒤에는 보통 작업 화면', async () => {
  const { readFileSync } = await import('node:fs');
  const home = readKoSource(new URL('../src/components/Home.jsx', import.meta.url), 'utf8');
  const chat = readKoSource(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8');
  assert.match(home, /const startPage = folderFree && !hist\?\.error && entries\.length === 0 && chatBlank;/);
  assert.match(home, /solo-chat ai-panel\$\{startPage \? ' is-start' : ''\}/);
  assert.match(home, /<h2>무엇을 맡길까요\?<\/h2>/);
  assert.match(home, /<div className="ai-start-ways">/);
  assert.match(home, /최근 작업 이어 하기/);
  assert.match(home, /<h3>최근 폴더<\/h3>/);
  assert.match(chat, /\{blank && start && <div className="ai-start-slot">\{start\}<\/div>\}/, '입력칸 아래에 놓는 자리');
  // 입력칸 위 밖에는 작업 폴더 칩만, 플랫폼·모델·승인 방식은 입력칸 안의 칩(2026-12-15)
  assert.match(chat, /\{blank && startTop && <div className="ai-start-top">\{startTop\}<\/div>\}/, '입력칸 위의 폴더 칩 줄');
  assert.doesNotMatch(chat, /optsEl/);
  // 칩을 입력칸 밖으로 옮기는 portal 은 없어요. portal 은 하는 중 줄 아래 자리로 지금 하는 일 목록을 보내는 것 하나뿐(대화 안 맥락을 그대로 쓰려고)
  assert.deepEqual([(chat.match(/createPortal\(/g) || []).length, (chat.match(/createPortal\(<div className="turn-now">[^\n]*<\/div>, nowSlot\)/g) || []).length], [1, 1], '하는 중 목록 하나뿐');
});

test('바로 시작 판단: 쓸 수 있는 플랫폼은 그대로, 쓸 수 없으면 까닭을 알리고 첫 플랫폼으로 열어 고르기를 펼침, 하나도 없으면 열지 않음', () => {
  assert.deepEqual(quickStartPlan(check, 'claude'), { start: 'chat', ai: 'claude', native: true, pick: false, note: '' });
  assert.deepEqual(quickStartPlan(check, 'copilot'), { start: 'chat', ai: 'copilot', native: false, pick: false, note: '' }); // ACP: 모델 없이
  assert.deepEqual(quickStartPlan(check, 'aider'), { start: 'terminal', ai: 'aider', native: false, pick: false, note: '' }); // 터미널로 여는 에이전트
  const login = quickStartPlan(check, 'codex', ['claude']);
  assert.equal(login.ai, 'claude');
  assert.equal(login.pick, true);
  assert.match(login.note, /^Codex: 로그인 필요$/);
  assert.equal(quickStartPlan(check, 'cursor').note, 'Cursor: 설치 필요');
  const gone = quickStartPlan(check, 'gemini');
  assert.equal(gone.pick, true);
  assert.match(gone.note, /연결되어 있지 않아요/);
  const none = quickStartPlan({ codex: { connected: true, available: true, login: 'needed' } }, '');
  assert.equal(none.start, '');
  assert.match(none.note, /^Codex: 로그인 필요$/);
  assert.deepEqual(quickStartPlan({ aider: { connected: true, available: true, login: 'local' } }, ''), { start: 'terminal', ai: 'aider', native: false, pick: false, note: '' }, '대화 에이전트가 없으면 터미널 에이전트');
});

test('바로 시작 폴더: 기본 작업 폴더 → 가장 최근 폴더 → 폴더 선택 창(창의 [대화 시작]과 같은 인자)', () => {
  assert.deepEqual(quickStartFolder('/w/default', ['/w/a']), {});
  assert.deepEqual(quickStartFolder('', ['/w/a', '/w/b']), { selectedFolder: '/w/a' });
  assert.deepEqual(quickStartFolder('', []), { chooseFolder: true });
  assert.deepEqual(quickStartFolder('', undefined), { chooseFolder: true });
  // startPlatform 은 고르기 창을 취소하면(폴더 없음) 아무것도 열지 않음
  assert.match(home, /if \(!folder\) \{\n        if \(!chooseFolder\) \{ show\(\); desk\.openNew\(ai\); \}\n        return;/);
});

test('새 작업은 모델 목록을 읽어 기다리지 않고 바로 엶(MA5a-22): 모델은 메인이 마지막으로 고른 값으로', () => {
  const start = home.slice(home.indexOf('async function startPlatform('), home.indexOf('// 최근 작업 폴더에서 빼기'));
  assert.doesNotMatch(start, /aiInfo/);
});

test('새 대화 만들기는 한 함수: ACP 는 모델을 넘기지 않음', () => {
  const calls = [];
  const room = { soloNew: (...a) => { calls.push(a); return 'k'; } };
  createSoloSession(room, 'claude', '', 'opus');
  createSoloSession(room, 'copilot', '/w', 'x');
  assert.deepEqual(calls, [['claude', '', 'opus'], ['copilot', '/w']]);
  assert.match(home, /session = createSoloSession\(window\.room, ai, chooseFolder \|\| selectedFolder \? launchFolder : ''\);/);
});

test('Home: 모든 새 대화 입구가 newChat 으로, 플랫폼을 쓸 수 없을 때만 까닭을 알리고 그 플랫폼을 고른 창', () => {
  assert.match(home, /if \(plan\.note\) onToast\(plan\.note, null, 'note'\);\n    if \(!plan\.start\) \{\n      if \(check\) onSettings\?\.\(\);\n      return undefined;\n    \}/);
  // 새 작업 창(모달)은 없음: 오른쪽 칸의 시작 화면에서 플랫폼·모델·폴더·입력칸을 고름
  assert.doesNotMatch(home, /<Modal|function NewSession|setNewAt/);
  // 폴더 때문에는 창을 띄우지 않음: 기본 → 최근(새 대화 창의 folders 와 같은 출처) → 폴더 선택 창
  assert.match(home, /const where = chooseFolder \? \{ chooseFolder: true \} : quickStartFolder\(await window\.room\.defaultWorkFolder\(\)\.catch\(\(\) => ''\), memo\.list\?\.folders \|\| data\?\.folders\);/);
  assert.match(home, /if \(plan\.start === 'terminal'\) return await startTerminal\(plan\.ai, where\);/);
  assert.match(home, /const key = await startPlatform\(plan\.ai, \{ \.\.\.where, quick: true, carry: carryFrom\(from\) \}\);\n      if \(key && pick\) setAiPick/);
  assert.doesNotMatch(home, /기본 작업 폴더가 없어요/);
  // 새 작업 입구: 목록 위 주 단추(onNew)·⌘⇧N(homeNewRef)·빈 칸의 입력칸 모양(onNewChat) 모두 newChat
  for (const entry of ['onNew={newChat}', 'homeNewRef.current = () => { void newChat(); }', 'onNewChat={(el) => newChat(el)}']) assert.ok(home.includes(entry), entry);
  // 쓸 수 없는 폴더의 [다른 폴더에서 새 작업]은 폴더 선택 창부터(기본 폴더로 바로 시작하지 않음)
  assert.match(home, /onNewAt=\{\(ai, from = tab\.id, chooseFolder = true\) => newChat\(null, ai, \{ chooseFolder, from, closeFrom: !chooseFolder \}\)\}/);
  // '새 작업' 단추는 글자만, 갈 곳(누르면 열리는 에이전트)과 ⌘⇧N 은 말풍선
  assert.match(home, /<Tip text=\{newTarget \? '[^']*' : '새 작업'\} kbd="⌘⇧N" className="solo-new2-tip">/);
  assert.match(home, /<Icon\.Edit size=\{15\} \/><b>새 작업<\/b>\n\s+<\/button>\}/);
  assert.match(home, /const newTarget = newTaskTarget\(check, agent, stripOrder\(chips, hidden\)\);/);
});

test('빈 새 대화: 첫 요청 전에는 머리 줄의 폴더를 눌러 바꾸고, 보낸 뒤에는 바꿀 수 없다고 알림', () => {
  assert.match(home, /const folderFree = !!info && !started && !working && !info\.channel && !info\.locked;/);
  assert.match(home, /\{folder\.path && \(folderFree && !folderBlock/);
  assert.match(home, /aria-label="작업 폴더 \{name\} 바꾸기" aria-haspopup="menu"/);
  assert.match(home, /작업을 시작한 뒤에는 폴더를 바꿀 수 없어요/);
  // 같은 탭 자리에서 그 폴더의 새 대화로, 입력칸에서 고른 모델은 이어 받음
  assert.match(home, /const model = acp \? '' : \(\(await window\.room\.aiInfo\(ai, false, api\.scope\)/);
  assert.match(home, /const key = await createSoloSession\(window\.room, ai, picked, model\);/);
  assert.match(read('src/home.css'), /^button\.solo-folder-in \{ height: var\(--h-chip\); padding: 0 var\(--sp-1\);/m);
});

// ---------- 목록 맨 아래 에이전트 연결 카드는 없앰(연결 상태는 설정 › 에이전트 연결 한 곳, 2026-12 점검 Mac 홈 002)

test('대화 목록·에이전트 목록 맨 아래에 에이전트 연결 카드가 없어요', () => {
  for (const src of [side, home]) assert.doesNotMatch(src, /AgentFoot|side-foot/);
  assert.doesNotMatch(home, /solo-agent-connect/);
  assert.doesNotMatch(read('src/App.jsx'), /onAgentSettings/);
  assert.doesNotMatch(read('src/shell.css'), /\.side-foot/);
  // '작업 N개 · 사용 한도' 바닥 줄도 없앰(작업 수는 고른 칩에, 사용 한도는 위 막대 알약에, 2026-12-15 소유자 결정)
  assert.doesNotMatch(home, /solo-foot-row|<AgentLimits \/>|listSummary\(/);
  assert.doesNotMatch(read('src/shell.css'), /\.solo-foot-row|\.agent-limits/);
});

test('빈 새 대화의 폴더 바꾸기: 쓰던 글·선택한 메시지·붙인 이름·붙인 파일은 새 대화로, 예약 작업이 있으면 막고 까닭, 두 번 누름·닫힌 화면은 무시', () => {
  assert.match(home, /if \(movingRef\.current\) return;/);
  assert.match(home, /const folderBlock = info\?\.routine \? '되풀이가 있는 작업은 폴더를 바꿀 수 없어요\./);
  assert.match(home, /if \(info\?\.custom && info\.name\) await window\.room\.soloRename\(key, info\.name\)/);
  assert.match(home, /await carryAiDraft\(draftKey, draftKeyOf\(key\), skey, key\);\n      onSwitched\(key, true\);/);
  assert.match(home, /if \(key === skey \|\| !mounted\.current\) return;/);
  assert.match(home, /aria-busy=\{moving \|\| undefined\} disabled=\{moving\}/);
});

test('바로 시작: 도는 동안 다시 누르면 받지 않고, 누른 뒤 탭을 바꿔도 만든 대화를 엶', () => {
  assert.match(home, /if \(quickStarting\.current\) return undefined;\n    quickStarting\.current = true;\n    \+\+platformRequest\.current;/);
  assert.match(home, /return key;\n    \} finally \{\n      quickStarting\.current = false;/);
  assert.match(home, /const current = \(\) => startStillCurrent\(\{ sameRequest: request === platformRequest\.current, quick, wasHidden, visible: liveDesk\.current\.visible,/);
});

test('[새 작업] 단추의 도착은 바로 시작할 에이전트와 늘 같음', () => {
  assert.equal(newTaskTarget(check, '', ['copilot']), 'copilot', "'전체'면 칩 줄의 첫 플랫폼(누르면 바로 그 플랫폼으로 열림)");
  assert.equal(newTaskTarget(check, 'copilot'), 'copilot', '거르기를 골랐으면 그 에이전트');
  assert.equal(newTaskTarget(check, 'aider'), 'aider', '터미널 에이전트도 그대로');
  assert.equal(newTaskTarget(check, 'codex', ['copilot']), 'copilot', '고른 에이전트를 쓸 수 없으면 열리는 곳은 첫 플랫폼');
  assert.equal(newTaskTarget(null, 'claude'), '', '연결을 확인하는 중이면 없음');
  for (const filter of ['', 'copilot', 'aider', 'codex']) {
    const plan = quickStartPlan(check, filter);
    assert.equal(newTaskTarget(check, filter), plan.start ? plan.ai : '');
  }
});

test('예전 마지막 에이전트 기억(계정마다)은 로그아웃 때 지움', () => {
  const keys = ['home:lastAi', 'home:lastAi:https://a:1'];
  assert.ok(keys.every(isLastAiStorageKey));
  assert.deepEqual(sessionKeys([...keys, 'theme']).sort(), keys.sort(), '로그아웃 정리 대상');
});

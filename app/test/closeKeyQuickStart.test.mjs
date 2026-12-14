// ⌘W(닫을 탭이 없으면 창 닫기), 에이전트 목록의 '새 대화'(거르기로 고른 플랫폼이면 창 없이 바로 시작·빈 대화에서 폴더 바꾸기),
// 두 목록 맨 아래의 같은 에이전트 연결 카드(AgentFoot)를 봅니다(순수 함수 + 소스 확인).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSoloSession, isLastAiStorageKey, newSessionModel, newSessionModels, newTaskTarget, quickStartFolder, quickStartPlan, readLastAi, writeLastAi } from '../src/lib/homeAi.js';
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
  assert.match(term, /if \(!visible\) \{\n      if \(command === 'close'\) \{ if \(closeKeyAction\(\{ overlay: closeBlocked \}\) === 'window'\) window\.close\(\); return true; \}\n      return false;\n    \}/);
  assert.doesNotMatch(term, /command === 'close' && !state\.tabs\.length/);
  // 대화 화면(App 의 runChat)이 먼저 받고, 'window' 일 때만 false 로 넘김. 떠 있는 창(그려지지 않는 중 포함)은 overlay 로 막음
  assert.match(term, /if \(!visible && onChatCommand\?\.\(command\)\) return true;/);
  const app = read('src/App.jsx');
  // 두 책상이 함께 보이는 중(한 작업 공간)이면 창 대신 포커스 책상을 접음
  assert.match(app, /const action = closeKeyAction\(\{ overlay: !!overlay, chat: !config\.windowRoomId && mainView === 'chat' && !coversDesks\(list\) \? chatDesk : null, work: view\.show === 'both' \}\);/);
  assert.match(app, /return action !== 'window';/);
  assert.match(app, /visible=\{!!homeShown\} closeBlocked=\{!!overlay\}/);
  // 에이전트 화면은 같은 함수로(탭이 없으면 창)
  assert.match(term, /const target = closeKeyAction\(\{ overlay: closeBlocked, desk: state, work: !!onCollapse \}\);\n      if \(target === 'collapse'\) onCollapse\(\);\n      else if \(target === 'window'\) window\.close\(\);/);
  // 메인은 창을 직접 닫지 않고 화면에 묻습니다(창 닫기는 window 'close' 의 남은 것 확인을 거침)
  const main = read('electron/main.mjs');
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

test('바로 시작 판단: 거르기가 전체면 늘 새 작업 창(마지막에 쓴 에이전트가 있어도), 플랫폼을 골라 두면 그 플랫폼으로 바로', () => {
  assert.deepEqual(quickStartPlan(check, '', 'claude'), { dialog: true, note: '' }, "'전체'에서는 늘 고르는 창");
  assert.deepEqual(quickStartPlan(check, '', 'aider'), { dialog: true, note: '' }, "'전체'에서는 터미널 에이전트를 바로 시작하지 않고 고르는 창");
  assert.deepEqual(quickStartPlan(check, '', 'codex'), { dialog: true, note: '' }, '로그인이 필요한 에이전트는 바로 시작하지 않고 고르는 창');
  assert.deepEqual(quickStartPlan(check, '', 'gemini'), { dialog: true, note: '' }, '연결이 없는 에이전트도 같게');
  assert.deepEqual(quickStartPlan(null, '', 'claude'), { dialog: true, note: '' }, '연결을 확인하는 중이면 창');
  assert.deepEqual(quickStartPlan(check, 'copilot', 'claude'), { start: 'chat', ai: 'copilot', native: false }, '거르기를 골랐으면 그 에이전트가 먼저');
});

test('새 작업 시작 화면: 보내기 전 새 탭만, 최근 폴더·바로 하기 카드, 보낸 뒤에는 보통 작업 화면', async () => {
  const { readFileSync } = await import('node:fs');
  const home = readKoSource(new URL('../src/components/Home.jsx', import.meta.url), 'utf8');
  const chat = readKoSource(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8');
  assert.match(home, /const startPage = folderFree && !hist\?\.error && entries\.length === 0 && chatBlank;/);
  assert.match(home, /solo-chat ai-panel\$\{startPage \? ' is-start' : ''\}/);
  assert.match(home, /<h2>무엇을 맡길까요\?<\/h2>/);
  assert.match(home, /최근 폴더에서 이어 하기/);
  assert.match(home, /<h3>최근 폴더<\/h3>/);
  assert.match(chat, /\{blank && start && <div ref=\{startRef\} className="ai-start-slot">\{start\}<\/div>\}/, '입력칸 아래에 놓는 자리');
  assert.match(chat, /createPortal\(React\.cloneElement\(meter, \{ middle: null \}\), optsEl\)/, '모델·승인 방식 칩은 입력칸 밖 칩 줄로');
});

test('바로 시작 판단: 전체 에이전트·확인 중이면 창, 쓸 수 없으면 까닭과 함께 창, 쓸 수 있으면 그 플랫폼으로 바로', () => {
  assert.deepEqual(quickStartPlan(check, ''), { dialog: true, note: '' });
  assert.deepEqual(quickStartPlan(null, 'claude'), { dialog: true, note: '' });
  assert.deepEqual(quickStartPlan(check, 'claude'), { start: 'chat', ai: 'claude', native: true });
  assert.deepEqual(quickStartPlan(check, 'copilot'), { start: 'chat', ai: 'copilot', native: false }); // ACP: 모델 없이
  assert.deepEqual(quickStartPlan(check, 'aider'), { start: 'terminal', ai: 'aider', native: false }); // 터미널로 여는 에이전트
  const login = quickStartPlan(check, 'codex');
  assert.equal(login.dialog, true);
  assert.match(login.note, /^Codex: 로그인 필요$/);
  assert.deepEqual(quickStartPlan(check, 'cursor'), { dialog: true, note: 'Cursor: 설치 필요' });
  const gone = quickStartPlan(check, 'gemini');
  assert.equal(gone.dialog, true);
  assert.match(gone.note, /연결되어 있지 않아요/);
});

test('바로 시작 폴더: 기본 작업 폴더 → 가장 최근 폴더 → 폴더 선택 창(창의 [대화 시작]과 같은 인자)', () => {
  assert.deepEqual(quickStartFolder('/w/default', ['/w/a']), {});
  assert.deepEqual(quickStartFolder('', ['/w/a', '/w/b']), { selectedFolder: '/w/a' });
  assert.deepEqual(quickStartFolder('', []), { chooseFolder: true });
  assert.deepEqual(quickStartFolder('', undefined), { chooseFolder: true });
  // startPlatform 은 고르기 창을 취소하면(폴더 없음) 아무것도 열지 않음
  assert.match(home, /if \(!folder\) \{\n        if \(!chooseFolder\) \{ show\(\); desk\.openNew\(ai\); \}\n        return;/);
});

test('시작 모델: 설정의 기본 모델이 이 Mac 목록에 있을 때만, 목록은 새 대화 창과 같음', () => {
  const models = newSessionModels(['default', 'opus', { id: 'sonnet', displayName: 'Sonnet' }]);
  assert.deepEqual(models.map((m) => m.id).sort(), ['opus', 'sonnet']);
  assert.equal(newSessionModel({ model: 'sonnet', models: ['opus', 'sonnet'] }), 'sonnet');
  assert.equal(newSessionModel({ model: 'gone', models: ['opus'] }), '');
  assert.equal(newSessionModel(null), '');
});

test('새 대화 만들기는 한 함수: ACP 는 모델을 넘기지 않음', () => {
  const calls = [];
  const room = { soloNew: (...a) => { calls.push(a); return 'k'; } };
  createSoloSession(room, 'claude', '', 'opus');
  createSoloSession(room, 'copilot', '/w', 'x');
  assert.deepEqual(calls, [['claude', '', 'opus'], ['copilot', '/w']]);
  assert.match(home, /session = createSoloSession\(window\.room, ai, chooseFolder \|\| selectedFolder \? launchFolder : '', model\);/);
  assert.match(home, /const fallback = catalog && catalog\.ai === ai \? newSessionModel\(catalog, models\) : '';/);
});

test('Home: 모든 새 대화 입구가 newChat 으로, 플랫폼을 쓸 수 없을 때만 까닭을 알리고 그 플랫폼을 고른 창', () => {
  assert.match(home, /if \(plan\.dialog\) \{\n      if \(plan\.note\) onToast\(plan\.note\);\n      setNewAt\(\{ ai: filter \}\);/);
  // 폴더 때문에는 창을 띄우지 않음: 기본 → 최근(새 대화 창의 folders 와 같은 출처) → 폴더 선택 창
  assert.match(home, /const where = quickStartFolder\(await window\.room\.defaultWorkFolder\(\)\.catch\(\(\) => ''\), memo\.list\?\.folders \|\| data\?\.folders\);/);
  assert.match(home, /if \(plan\.start === 'terminal'\) return await startTerminal\(plan\.ai, where\);/);
  assert.match(home, /return await startPlatform\(plan\.ai, \{ \.\.\.where, model, quick: true \}\);/);
  assert.doesNotMatch(home, /기본 작업 폴더가 없어요/);
  assert.match(home, /preferredAi=\{newAt\.ai \|\| defaultAi\}/);
  // 새 작업 입구는 목록 위 주 단추(onNew)·⌘⇧N(homeNewRef) 하나(U-043): 오른쪽 빈 칸·탭 줄 + 에는 새 작업 단추가 없음
  for (const entry of ['onNew={newChat}', 'homeNewRef.current = () => { void newChat(); }']) assert.ok(home.includes(entry), entry);
  assert.ok(!home.includes('onNewChat='));
  // 쓸 수 없는 폴더의 [다른 폴더에서 새 대화]는 늘 창(기본 폴더로 바로 시작하지 않음)
  assert.match(home, /onNewAt=\{\(\) => setNewAt\(\{ ai: '' \}\)\}/);
  // '새 작업' 단추에는 갈 곳(고른 에이전트, 없으면 마지막에 쓴 것)
  assert.match(home, /<b>새 작업<\/b><span className="solo-new2-to">/);
  assert.match(home, /const newTarget = newTaskTarget\(check, agent, lastAi\);/);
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

// ---------- 두 목록의 같은 에이전트 연결 카드

test('에이전트 연결 카드: 대화 목록과 에이전트 목록이 같은 부품(AgentFoot.jsx)을 씀', () => {
  const foot = read('src/components/AgentFoot.jsx');
  assert.match(foot, /^export default function AgentFoot\(\{ onOpen \}\)/m);
  assert.match(foot, /LOCAL_AGENTS\.filter\(\(a\) => check\[a\.id\]\?\.connected\)/);
  for (const src of [side, home]) assert.match(src, /^import AgentFoot from '\.\/AgentFoot\.jsx';$/m);
  assert.doesNotMatch(side, /function AgentFoot/);
  assert.match(side, /<AgentFoot onOpen=\{onAgentSettings\} \/>/);
  assert.match(home, /<AgentFoot onOpen=\{onSettings\} \/>/);
  // 예전 '에이전트 연결' 줄은 없앰(같은 일을 카드가 함). 대화 수 줄은 카드 위에 그대로
  assert.doesNotMatch(home, /solo-agent-connect/);
  assert.ok(home.indexOf('className="solo-list-foot"') < home.indexOf('<AgentFoot onOpen={onSettings} />'));
});

test('빈 새 대화의 폴더 바꾸기: 쓰던 글·선택한 메시지·붙인 이름은 새 대화로, 붙인 파일·예약 작업이 있으면 막고 까닭, 두 번 누름·닫힌 화면은 무시', () => {
  assert.match(home, /if \(movingRef\.current\) return;/);
  assert.match(home, /if \(aiDraftFileCount\(draftKey\)\) \{ onToast\('첨부를 뺀 뒤 폴더를 바꿀 수 있어요\./);
  assert.match(home, /const folderBlock = info\?\.routine \? '예약 실행이 있는 작업은 폴더를 바꿀 수 없어요\./);
  assert.match(home, /if \(info\?\.custom && info\.name\) await window\.room\.soloRename\(key, info\.name\)/);
  assert.match(home, /moveAiDraft\(draftKey, draftKeyOf\(key\)\);\n      onSwitched\(key, true\);/);
  assert.match(home, /if \(key === skey \|\| !mounted\.current\) return;/);
  assert.match(home, /aria-busy=\{moving \|\| undefined\} disabled=\{moving\}/);
  assert.match(read('src/components/AiChat.jsx'), /export const aiDraftFileCount = \(key\) => \(draftFiles\.get\(key\) \|\| \[\]\)\.length;/);
});

test('바로 시작: 도는 동안 다시 누르면 받지 않고, 누른 뒤 탭을 바꿔도 만든 대화를 엶', () => {
  assert.match(home, /if \(quickStarting\.current\) return undefined;\n    quickStarting\.current = true;\n    \+\+platformRequest\.current;/);
  assert.match(home, /return await startPlatform\(plan\.ai, \{ \.\.\.where, model, quick: true \}\);\n    \} finally \{\n      quickStarting\.current = false;/);
  assert.match(home, /const current = \(\) => startStillCurrent\(\{ sameRequest: request === platformRequest\.current, quick, wasHidden, visible: liveDesk\.current\.visible,/);
});

test('[새 작업] 단추의 도착은 바로 시작할 에이전트와 늘 같음(창을 띄울 거면 비움 → "에이전트 선택")', () => {
  assert.equal(newTaskTarget(check, '', 'claude'), '', "'전체'면 마지막에 쓴 것이 있어도 창(에이전트 선택)");
  assert.equal(newTaskTarget(check, 'copilot', 'claude'), 'copilot', '거르기를 골랐으면 그 에이전트');
  assert.equal(newTaskTarget(check, '', ''), '', '마지막에 쓴 것이 없으면 창');
  assert.equal(newTaskTarget(check, '', 'aider'), '', "'전체'에서 마지막이 터미널 에이전트면 창");
  assert.equal(newTaskTarget(check, '', 'codex'), '', '로그인이 필요하면 창');
  assert.equal(newTaskTarget(check, 'codex', 'claude'), '', '고른 에이전트를 쓸 수 없으면 창');
  assert.equal(newTaskTarget(null, 'claude', 'claude'), '', '연결을 확인하는 중이면 창');
  for (const [filter, last] of [['', 'claude'], ['copilot', ''], ['', 'aider'], ['codex', 'claude']]) {
    const plan = quickStartPlan(check, filter, last);
    assert.equal(newTaskTarget(check, filter, last), plan.start ? plan.ai : '');
  }
});

test('마지막에 쓴 에이전트는 계정마다 따로, 로그아웃 때 지움', () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  writeLastAi('claude', storage, 'https://a:1');
  writeLastAi('codex', storage, 'https://a:2');
  assert.equal(readLastAi(storage, 'https://a:1'), 'claude');
  assert.equal(readLastAi(storage, 'https://a:2'), 'codex');
  assert.equal(readLastAi(storage, 'https://a:3'), '');
  assert.ok([...store.keys()].every(isLastAiStorageKey));
  assert.deepEqual(sessionKeys([...store.keys(), 'theme']).sort(), [...store.keys()].sort(), '로그아웃 정리 대상');
});

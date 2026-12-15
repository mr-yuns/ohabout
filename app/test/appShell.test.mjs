// 앱 틀(바탕과 카드 두 겹·대화 색 타일·유리 면, src/shell.css)과 그 틀을 쓰는 부품의 규칙
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readKoSource } from './koSource.mjs';
import { createI18n } from '../core/i18n/index.mjs';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');
const css = read('src/shell.css').replace(/\/\*[\s\S]*?\*\//g, '');
const styles = read('src/styles.css');

test('shell.css 는 interact.css 뒤, loading.css 앞에 불러 같은 부품의 옛 정의를 이김', () => {
  const main = read('src/main.jsx');
  const at = (f) => main.indexOf(`import './${f}'`);
  assert.ok(at('interact.css') > 0 && at('shell.css') > at('interact.css') && at('loading.css') > at('shell.css'));
});

test('창 바탕·유리 면 토큰은 밝은·어두운 화면 모두 theme/tokens.css 에 정의(오로라 바탕색 + 빛 덩어리 네 개, 2026-12 글라스 개편)', () => {
  const tokens = read('src/theme/tokens.css');
  const dark = tokens.slice(tokens.indexOf(':root[data-theme="dark"] {'));
  const light = tokens.slice(0, tokens.indexOf(':root[data-theme="dark"] {'));
  assert.match(light, /--tray: #e7ebf2;/);
  assert.match(dark, /--tray: #0b0d12;/);
  for (const t of ['--tray-img', '--glass', '--edge']) {
    assert.match(light, new RegExp(`${t}: `), t);
    assert.match(dark, new RegExp(`${t}: `), `${t} 어두운 값`);
  }
  assert.match(light, /--tray-img: var\(--aurora-img\);/);
  assert.match(light, /--aurora-img: radial-gradient\(.*radial-gradient\(.*radial-gradient\(.*radial-gradient\(/);
  // 색 토큰은 styles.css 에 남지 않음
  assert.doesNotMatch(styles, /--tray:|--glass:/);
});

test('막대·대화 목록은 바탕 위에 선 없이, 칸 하나(본문 + 옆 칸)는 창 가장자리·칸 사이 8px 떨어진 둥근 카드 하나', () => {
  assert.match(css, /\.app \{ background: var\(--tray-img\), var\(--tray\); \}/);
  assert.match(css, /\.rail::before \{ content: ''; position: absolute; z-index: -1; inset: 0 8px 8px 16px; border-radius: var\(--r-chrome\);/); // 떠 있는 유리 막대 면
  assert.match(css, /\.sidebar \{ background: transparent; border-right: 0; \}/);
  assert.match(css, /--gap-card: 8px;/);
  assert.match(css, /--r-in: calc\(var\(--r-panel\) - 1px\);/);
  // 칸: 바깥 8px 여백 + 테두리 1px 안쪽에서 내용이 시작, 카드 틀(테두리·바탕·그림자)은 뒤에 깔린 ::after 하나
  assert.match(css, /\.desk-canvas > \.chat-pane \{ background: transparent; isolation: isolate; padding: 1px calc\(var\(--gap-card\) \+ 1px\) calc\(var\(--gap-card\) \+ 1px\) 1px; display: grid;/);
  assert.match(css, /\.desk-canvas > \.chat-pane::after \{ content: ''; position: absolute; z-index: -1; inset: 0 var\(--gap-card\) var\(--gap-card\) 0; background: var\(--bg\); border: 1px solid var\(--line\); border-radius: var\(--r-panel\); box-shadow: var\(--shadow-card\);/);
  // 본문 카드·옆 칸 카드가 따로 있지 않음: 옆 칸은 테두리·둥글기·그림자·틈 없이 왼쪽 선 하나
  assert.doesNotMatch(css, /\.chat-pane-main \{ background: var\(--bg\); border: 1px solid/);
  assert.match(css, /\.chat-pane > \.pane, \.app\.popout > \.pane \{ background: var\(--bg\); border: 0; border-left: 1px solid var\(--line\); border-radius: 0; box-shadow: none; \}/);
  assert.match(css, /\.chat-pane > \.pane:not\(\.float\) \{ grid-row: 2; margin: 0; \}/);
  // 끌어서 옆 칸 너비를 바꾸는 손잡이는 본문과 옆 칸 사이 세로 선 위(선 가운데 8px)
  assert.match(css, /> \.pane > \.split-handle\.right \{ left: -5px; width: 8px; \}/);
  // 맨 위 칸 위 8px 띠는 위 막대(창을 끄는 자리)가 맡고, 별도 창은 카드 위 8px 띠가 끄는 자리
  assert.match(read('src/components/TopBar.jsx'), /className="topbar drag"/);
  assert.match(css, /\.app\.popout::before \{[^}]*-webkit-app-region: drag;/);
  // 신호등은 위 막대 가운데(y=31)에 맞춤
  assert.match(read('electron/main.mjs'), /trafficLightPosition: trafficLights\(process\.getSystemVersion\?\.\(\)\)\.position/); // 자리와 크기는 trafficLights.mjs(OS 버전마다 다름)
  assert.match(css, /\.list-toggle \{ top: calc\(var\(--top-h\) \+ var\(--note-h\) \+ 5px\); left: calc\(var\(--rail-col\) \+ var\(--side-w\) - 40px\); \}/); // 위 막대 아래 제목 줄 가운데
  assert.match(css, /\.app\.popout \.room-header \{ padding-left: calc\(var\(--lights-end\) \+ 4px\); \}/); // 별도 창: 머리 줄 내용은 신호등 끝에서 4px 뒤부터(카드가 8px 안쪽)
  // 창 바탕은 화면이 칠함: 창 뒤 비침(vibrancy)은 기본 끔(설정 › 화면 스위치를 켠 때만, test/windowVibrancy.test.mjs), 처음 그릴 때 번쩍이지 않게 바탕색을 미리 깖
  assert.doesNotMatch(read('electron/main.mjs'), /^\s*vibrancy: 'sidebar'/m);
  assert.match(read('electron/main.mjs'), /\.\.\.\(vibrancyOn\(\) \? \{ vibrancy: 'sidebar' \} : \{\}\)/);
  assert.match(read('electron/main.mjs'), /backgroundColor: windowBackground\(\)/);
  assert.match(read('electron/main.mjs'), /nativeTheme\.shouldUseDarkColors \? WINDOW_BG_DARK : WINDOW_BG_LIGHT/);
});

test('실행 중 밝기가 바뀌면 모든 창의 바탕색(backgroundColor)도 현재 밝기의 --tray 색으로 바꿈', () => {
  const main = read('electron/main.mjs');
  assert.match(main, /nativeTheme\.on\('updated', vibrancyChanged\);/);
  assert.match(main, /function applyVibrancy\(\) \{\s*\n\s*for \(const w of BrowserWindow\.getAllWindows\(\)\) \{[\s\S]*?w\.setBackgroundColor\(windowBackground\(\)\);/); // 모든 창의 바탕색(켬이면 투명, 끔이면 현재 밝기의 --tray)
  assert.match(main, /const WINDOW_BG_LIGHT = '#eceff3';/);
  assert.match(main, /const WINDOW_BG_DARK = '#14110f';/);
});

test('대화 색 타일: 이름 첫 글자, 색은 아바타와 같은 tone(대화 번호), 둥글기는 크기의 30%. 목록·탭·머리 줄·검색이 같이 씀', () => {
  const ui = read('src/ui.jsx');
  assert.match(ui, /export function RoomTile\(\{ id, title, size = 20 \}\) \{\n\s+return <span className=\{`room-tile \$\{toneOf\(id\)\}`\} style=\{\{ width: size, height: size, borderRadius: Math\.round\(size \* 0\.3\)/);
  assert.match(read('src/components/ChatDesk.jsx'), /: <RoomTile id=\{room\} title=\{name\} size=\{16\} \/>\}/);
  assert.doesNotMatch(read('src/components/ChatDesk.jsx'), /aria-hidden="true">#<\/span>/);
  const room = read('src/components/Room.jsx');
  assert.match(room, /<RoomTile id=\{room\.id\} title=\{room\.title\} size=\{30\} \/>/);
  assert.match(readFileSync(new URL('../src/components/Room.jsx', import.meta.url), 'utf8'), /tNow\('chat\.room\.headSub', \{ n: active\.length, bots, desc: room\.description \|\| '' \}\)/);
  assert.equal(createI18n('ko').t('chat.room.headSub', { n: 3, bots: 2, desc: '소개' }), '구성원 3명 · 봇 2 · 소개');
  assert.equal(createI18n('ko').t('chat.room.headSub', { n: 3, bots: 0, desc: '' }), '구성원 3명');
  assert.match(read('src/dialogs/SearchPalette.jsx'), /<RoomTile id=\{r\.id\} title=\{r\.title\} size=\{26\} \/>/);
});

test('가입 승인 창: 기다리는 사람을 그 자리에서 승인·거절(설정과 같은 요청), 거절과 회사 관리자 후보 승인은 한 번 물음', () => {
  const rail = read('src/components/Rail.jsx');
  const fn = rail.slice(rail.indexOf('function ApprovalButton'), rail.indexOf('function OnlineButton'));
  assert.match(fn, /window\.room\.api\('GET', '\/api\/admin\/users'\)/);
  assert.match(fn, /window\.room\.api\('GET', '\/api\/org\/pending'\)/);
  assert.match(fn, /window\.room\.orgReview\(u\.id, status === 'active' \? 'active' : 'rejected'\)/);
  assert.match(fn, /window\.room\.api\('POST', `\/api\/admin\/users\/\$\{u\.id\}`, \{ status: status === 'active' \? 'active' : 'disabled' \}\)/);
  assert.match(fn, /setAsk\(\{ u, status: 'reject', title: '\{name\} 님의 가입 신청을 거절할까요\?' \}\)/);
  assert.match(fn, /u\.orgAdminCandidate\n\s+\? <button[^\n]+setAsk\(\{ u, status: 'active'/);
  assert.match(fn, /<Confirm title=\{ask\.title\}/);
  assert.match(fn, /onChanged\?\.\(\);/); // 막대 배지 수를 다시 읽음
  assert.match(read('src/App.jsx'), /onPendingChanged=\{\(\) => \{ loadRooms\(\)\.catch\(\(\) => \{\}\); loadOrg\(\); \}\}/);
  // 관리 화면으로 가는 줄은 그대로
  assert.match(fn, /onClick=\{\(\) => open\(onPending\)\}>사용자 관리 열기/);
  assert.match(fn, /onClick=\{\(\) => open\(onOrg\)\}>회사 설정 열기/);
});

test('접속 중인 사람 창: 한 번 누르면 프로필·두 번 누르면 메시지(그대로)에 [메시지] 단추를 더함', () => {
  const rail = read('src/components/Rail.jsx');
  assert.match(rail, /onClick=\{\(\) => gate\.current\.click\(u\.id\)\}/);
  assert.match(rail, /className="btn sm online-dm" aria-label="\{name\} 님에게 메시지" onClick=\{\(\) => \{ setAnchor\(null\); onDm\(u\.id\); \}\}>메시지<\/button>/);
});

test('떠 있는 면(메뉴·말풍선·도구 막대·검색)은 유리 면 한 규칙(알림 줄은 가운데 위 진한 알약, ui/toast.css)', () => {
  assert.match(css, /\.tip, \.msg-actions, \.palette \{\n\s+background: var\(--glass\);\n\s+-webkit-backdrop-filter: blur\(22px\) saturate\(1\.5\); backdrop-filter: blur\(22px\) saturate\(1\.5\);\n\s+border: 1px solid var\(--line-strong\);\n\s+box-shadow: var\(--shadow-menu\), inset 0 1px 0 var\(--edge\);/);
});

test('검색(⌘K): 고른 줄 표시가 미끄러지고, 아래 동작 줄은 ↵ 로 일어나는 일만(없는 "다른 동작"은 두지 않음)', () => {
  const pal = read('src/dialogs/SearchPalette.jsx');
  assert.match(pal, /useSlideThumb\(listRef, \{ item: '\.palette-item\.on', variant: 'pal' \}\);/);
  assert.match(pal, /const actionOf = \(it, t\) => \(it\.type === 'ask' \? 'AI에게 묻기' : it\.type === 'act' \? '실행' : it\.type === 'room' \? \(it\.r\.dm \? '다이렉트 메시지 열기' : '채널 열기'\) : it\.m\.threadId \? '스레드에서 보기' : '메시지로 이동'\);/);
  assert.match(pal, /<span className="palette-act"><b>\{actionOf\(items\[pick\], t\)\}<\/b><Kbd keys="↵" \/><\/span>/);
  assert.doesNotMatch(pal, /다른 동작/);
  assert.match(css, /\.palette-list:has\(> \.slide-thumb\.on\) > \.palette-item\.on \{ background: transparent; \}/);
});

test('입력칸: 보내기는 쓸 수 있을 때 강조색, 글쇠 안내는 넉넉할 때만', () => {
  assert.match(css, /\.send\.ready \{ background: var\(--accent\); border-color: transparent; color: var\(--on-accent\); \}/);
  assert.match(css, /@container composer \(max-width: 640px\) \{ \.composer-keys \{ display: none; \} \}/);
  assert.match(read('src/components/Composer.jsx'), /<span className="composer-keys" aria-hidden="true"><Kbd keys="↵" \/>보내기<Kbd keys="⇧↵" \/>줄바꿈<\/span>/);
});

test('탭은 알약(높이 30): 고른 탭 바탕이 미끄러지고, 분할에서는 포커스 칸의 고른 탭만 강조색', () => {
  // 채팅·에이전트 두 책상의 탭 줄은 같은 모양(알약)
  assert.match(css, /:is\(\.chat-tabs, \.desk-tabs\) \.desk-tab-group \{ height: 30px; border-bottom: 0; border-radius: var\(--r-ctl\);/);
  assert.match(css, /:is\(\.chat-tabs, \.desk-tabs\) > \.slide-thumb\.pill \{ background: var\(--chip\); border-radius: var\(--r-ctl\); \}/);
  assert.match(css, /:is\(\.chat-pane\.focused \.chat-tabs, \.session-desk\.focused \.desk-tabs\) > \.slide-thumb\.pill \{ background: var\(--accent-soft\); \}/);
});

test('목록 너비 손잡이는 평소 선을 그리지 않고 가리킬 때만 보여요', () => {
  const css = readKoSource(new URL('../src/shell.css', import.meta.url), 'utf8');
  assert.match(css, /:is\(\.sidebar, \.solo-list\) > \.split-handle::after \{ background: transparent; \}/);
  assert.match(css, /:is\(\.sidebar, \.solo-list\) > \.split-handle:is\(:hover, :focus-visible, \.dragging\)::after \{ background: var\(--accent\); \}/);
});

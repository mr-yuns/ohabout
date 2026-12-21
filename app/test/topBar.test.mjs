// 위 막대: 두 칸의 자리(lib/topBar.js)와 조립(components/TopBar.jsx)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { topBarCols, paletteBox, PALETTE_TOP, TB_CMD_MIN, TB_CMD_MAX, TB_BELL } from '../src/lib/topBar.js';
import { SIDEBAR_W, RAIL_W, TOP_H } from '../src/lib/layout.js';
import { canPair } from '../src/lib/workspace.js';
import { readKoSource } from './koSource.mjs';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');

test('칸 자리(1176 창): 워크스페이스 칸 96~304, 입력창 자리 312~1114 가운데 검색 알약 393~1033(640), 종 칸 1122~1168', () => {
  const c = topBarCols(SIDEBAR_W, 1176);
  assert.deepEqual(c, { wsLeft: 96, wsWidth: 208, cmdLeft: 393, cmdWidth: 640, bellLeft: 1122, bellWidth: 46 });
  const slot = [RAIL_W + SIDEBAR_W, c.bellLeft - 8]; // 입력창 자리: 본문 카드 왼쪽 ~ 종 칸 왼쪽 − 8
  assert.equal(c.cmdLeft - slot[0], slot[1] - (c.cmdLeft + c.cmdWidth)); // 알약은 그 자리 가운데
  assert.equal(c.cmdWidth, TB_CMD_MAX);
  assert.equal(c.bellLeft + c.bellWidth, 1176 - 8); // 종 칸 오른쪽 끝 = 창 오른쪽 여백 8 = 본문 카드 오른쪽 끝
  assert.equal(c.bellWidth, TB_BELL); // 종 칸은 높이 46 과 같은 정사각형
});

test('목록을 넓히면 따라가고(344 → 96~412 | 420), 접히거나 없는 화면도 같은 너비라서 그 값 그대로', () => {
  const c = topBarCols(344, 1176);
  assert.deepEqual([c.wsLeft, c.wsLeft + c.wsWidth, c.cmdLeft, c.cmdWidth], [96, 412, 447, 640]); // 자리 420~1114 가운데
});

test('최소 창(960)과 아주 좁은 창: 입력창 칸이 240 아래로 줄지 않게 워크스페이스 칸을 줄임', () => {
  const narrow = topBarCols(SIDEBAR_W, 960);
  assert.equal(narrow.wsWidth, 208);
  assert.deepEqual([narrow.cmdLeft, narrow.cmdWidth], [312, 586]); // 자리가 640 보다 좁으면 알약이 자리를 꽉 채움
  assert.ok(narrow.cmdWidth >= TB_CMD_MIN);
  const wide = topBarCols(420, 700);
  assert.equal(wide.cmdWidth, TB_CMD_MIN);
  assert.equal(wide.cmdLeft + wide.cmdWidth, wide.bellLeft - 8);
  assert.equal(wide.bellLeft + wide.bellWidth, 700 - 8);
  assert.ok(topBarCols(220, 300).wsWidth >= 120); // 워크스페이스 칸은 최소 너비 아래로 줄지 않음
});

test('조립: 위 막대는 창 끄는 영역, 워크스페이스 칸(SpaceSwitcher) + 입력창 칸(⌘K 찾기 창) + 종 칸(알림 판), 별도 창에는 없음', () => {
  const bar = read('src/components/TopBar.jsx');
  assert.match(bar, /<header className="topbar drag" aria-label="위 막대" style=\{\{ '--tb-ws': `\$\{cols\.wsWidth\}px` \}\}>/);
  assert.match(bar, /<SpaceSwitcher \{\.\.\.space\} \/>/);
  assert.match(bar, /무엇이든 묻거나 검색/);
  assert.match(bar, /<Kbd keys="⌘K" \/>/);
  assert.match(bar, /<AlertsBell count=\{alertsCount\} alerts=\{alerts\} onOpen=\{onAlertsOpen\} \/>/); // 입력창 칸 오른쪽
  assert.ok(bar.indexOf('tb-cmd') < bar.indexOf('<AlertsBell'));
  const app = read('src/App.jsx');
  assert.match(app, /\{!config\.windowRoomId && <ErrorBoundary where="topbar" className="sidebar-error"><TopBar sideW=\{sideColW\} winW=\{winW\} onSearch=\{\(\) => setOverlay\(\{ type: 'search' \}\)\}/);
  const sw = read('src/components/SpaceSwitcher.jsx');
  assert.match(sw, /className=\{`space-switch tb-ws glass chrome\$\{anchor \? ' open' : ''\}`\} aria-haspopup="menu" aria-expanded=\{!!anchor\}/);
  assert.match(sw, /<Icon\.Down size=\{14\} \/>/);
  const css = read('src/shell.css');
  assert.match(css, /\.tb-ws \{ flex: none; width: var\(--tb-ws\);/);
  assert.match(css, /\.tb-ws, \.tb-cmd \{ height: 46px;/);
  assert.ok(css.includes(`.tb-cmd { flex: 0 1 ${TB_CMD_MAX}px; margin-inline: auto; }`), '검색 알약 최대 너비·가운데가 lib/topBar.js TB_CMD_MAX 와 같아야 찾기 창이 알약 자리에서 열려요');
  assert.match(css, /\.topbar \{ position: absolute; top: 0; left: 0; right: 0;[^}]*padding: 8px 8px 0 96px; \}/);
  assert.match(css, /\.app \{ box-sizing: border-box; padding-top: calc\(var\(--top-h\) \+ var\(--note-h\)\); \}/);
  assert.match(css, /\.app\.popout \{ isolation: isolate; padding: calc\(var\(--gap-card\) \+ 1px\); \}/); // 별도 창은 이 padding 이 이겨 위 막대 자리가 없음
  assert.match(css, /\.app\.popout \.home-workarea \.session-desk \{ margin-top: var\(--gap-card\); \}/);
});

test('칸이 놓이는 높이는 위 막대 자리를 뺀 값: 창 높이 820 에서는 상하 배치를 허용하지 않음', () => {
  const winH = 820;
  assert.equal(canPair('rows', 1000, winH), true); // 위 막대 자리를 빼지 않으면 잘못 허용됨
  assert.equal(canPair('rows', 1000, winH - TOP_H), false);
  assert.equal(canPair('rows', 1000, 862 - TOP_H), true); // 칸 높이가 800 이 되는 창 높이부터
  const app = read('src/App.jsx');
  assert.match(app, /setAppH\(Math\.round\(entries\[0\]\?\.contentRect\.height \?\? 0\)\)/);
  assert.match(app, /const workH = appH \|\| winH - TOP_H;/);
});

test('찾기 창 자리: 검색 알약의 왼쪽·위에서 이어 펼치고 너비는 알약 너비 그대로(큰 창에서도)', () => {
  const c = topBarCols(SIDEBAR_W, 1176);
  assert.deepEqual(paletteBox(c.cmdLeft, c.cmdWidth), { left: 393, top: PALETTE_TOP, width: 640 });
  assert.equal(PALETTE_TOP, 8);
  const full = topBarCols(SIDEBAR_W, 2558); // 전체 화면: 알약은 640 그대로 가운데, 찾기 창도 그 자리·폭
  assert.equal(full.cmdWidth, TB_CMD_MAX);
  assert.deepEqual(paletteBox(full.cmdLeft, full.cmdWidth), { left: full.cmdLeft, top: 8, width: TB_CMD_MAX });
  const drag = topBarCols(344, 1176); // 목록을 끌어 넓히면 찾기 창도 따라 움직임
  assert.equal(paletteBox(drag.cmdLeft, drag.cmdWidth).left, 447);
  const narrow = topBarCols(420, 700);
  assert.equal(paletteBox(narrow.cmdLeft, narrow.cmdWidth).width, TB_CMD_MIN);
});

test('사용 한도 알약(종 바로 왼쪽)이 보이면 그 너비 + 8 만큼 입력창 자리가 줄고 검색 알약은 줄어든 자리 가운데', () => {
  const c = topBarCols(SIDEBAR_W, 1176, 84);
  assert.equal(c.bellLeft, 1122, '종 자리는 그대로');
  const slot = [96 + c.wsWidth + 8, c.bellLeft - 8 - 84 - 8];
  assert.equal(c.cmdLeft - slot[0], slot[1] - (c.cmdLeft + c.cmdWidth));
  assert.deepEqual(topBarCols(SIDEBAR_W, 1176, 0), topBarCols(SIDEBAR_W, 1176), '알약이 없으면 예전 값');
  const narrow = topBarCols(SIDEBAR_W, 960, 84);
  assert.ok(narrow.cmdWidth >= TB_CMD_MIN, '좁은 창에서도 입력창은 240 아래로 줄지 않음');
  assert.equal(narrow.cmdLeft + narrow.cmdWidth, narrow.bellLeft - 8 - 84 - 8);
  const bar = read('src/components/TopBar.jsx');
  assert.ok(bar.indexOf('<UsagePill platform={defaultAi} />') > bar.indexOf('tb-cmd') && bar.indexOf('<UsagePill platform={defaultAi} />') < bar.indexOf('<AlertsBell'), '입력창 칸과 종 사이');
  assert.match(read('src/dialogs/SearchPalette.jsx'), /topBarCols\(sideW, winW, document\.querySelector\('\.topbar \.tb-usage'\)\?\.offsetWidth \|\| 0\)/);
});

test('찾기 창 조립: 입력창 칸 자리에서 펼침·AI 줄은 askAvailable 이 참일 때만·할 수 있는 일은 맨 아래·App 은 칸 정보와 동작만 넘김', () => {
  const pal = read('src/dialogs/SearchPalette.jsx');
  assert.match(pal, /paletteBox\(c\.cmdLeft, c\.cmdWidth\)/);
  assert.match(pal, /const askMode = global && onAsk \? askState\(askStatus\) : 'off';/);
  assert.match(pal, /const asks = askMode === 'on'/);
  assert.match(pal, /placeholder=\{threadScope \? '이 스레드에서 원문 또는 답글 검색' : inRoom \? '메시지 검색' : inAgents \? '작업 이름이나 작업 기록으로 검색' : '무엇이든 묻거나 검색'\}/);
  assert.ok(pal.indexOf('>할 수 있는 일<') > pal.indexOf('{hits.map('), '할 수 있는 일 묶음이 메시지 묶음 뒤에 와요');
  const avail = read('src/lib/askAvailable.js');
  assert.match(avail, /export const askState = \(status\) => \(!status \|\| status\.enabled === false \? 'off' : !status\.agent \? 'noagent' : status\.ready === 'check' \? 'check' : status\.ready === 'blocked' \? 'blocked' : 'on'\);/); // 연결한 에이전트가 있고 설정이 켜져 있고 확인을 통과했을 때만 줄이 보임
  assert.match(pal, /askMode === 'check'[^\n]*onSafety/, '안전 실행 확인이 필요하면 설정 › 봇으로 안내');
  assert.match(pal, /askMode === 'blocked'/, '묻지 않고 도구를 쓰면 쓰지 않는다고 안내');
  const app = read('src/App.jsx');
  assert.match(app, /<SearchPalette [^\n]*onOpen=\{openSearchResult\}\n\s+sideW=\{config\.windowRoomId \? 0 : sideColW\} winW=\{winW\} onAction=\{searchActions\} onAsk=\{config\.windowRoomId \? null : openAsk\} onAgents=\{[^\n]*\}\n\s+onAgent=\{[^\n]*\}\n\s+bots=\{[^\n]*\} \/>\}/);
  assert.match(read('src/shell.css'), /\.overlay\.top\.pinned > \.palette \{ position: absolute;/);
});

test('알림 판: 종 단추(위 막대 맨 오른쪽) 아래에 오른쪽 끝 맞춤·너비 400·창 높이 70% 이내, 알림 목록 전체를 안쪽 스크롤로 보이고 줄을 누르면 닫힘, 따로 여는 알림 목록 화면 없음(r2)', () => {
  const bell = read('src/components/AlertsBell.jsx');
  assert.match(bell, /export const ALERTS_W = 400;/);
  assert.match(bell, /className=\{`tb-bell glass chrome\$\{anchor \? ' open' : ''\}`\} aria-label=\{named\} aria-describedby=\{id\} aria-haspopup="dialog" aria-expanded=\{!!anchor\}/);
  assert.match(bell, /const named = count > 0 \? '알림 · 처리할 알림 \{n\}' : '알림';/);
  assert.match(bell, /right: Math\.round\(window\.innerWidth - fresh\.right\)/); // 오른쪽 끝 = 종 오른쪽 끝
  assert.match(bell, /top: Math\.round\(fresh\.bottom \+ ALERTS_GAP\)/);
  assert.match(bell, /<AlertsList \{\.\.\.list\} \/>/);
  assert.match(bell, /onTurn: close\(alerts\.onTurn\), onThread: close\(alerts\.onThread\), onAgent: close\(alerts\.onAgent\), onSvcAsk: close\(alerts\.onSvcAsk\)/);
  assert.doesNotMatch(bell, /모두 보기|onAll|alerts-foot/);
  // 머리: 모두 읽음(한 곳, U-016) · 거르기 아이콘 하나(안 읽은 것만 켜고 끄기, 메뉴 없음). 읽음 표시는 스레드(방 서버 읽음 API)와 에이전트 새 답변(soloReadReply)에 이어져 있음
  // 끊긴 동안은 흐림 + 말풍선(U-017)
  assert.match(bell, /label="모두 읽음으로 표시" title=\{alerts\.offline && readable \? '연결되면 할 수 있어요\.' : undefined\} disabled=\{!readable \|\| busy\} aria-disabled=\{\(alerts\.offline && readable\) \|\| undefined\} busy=\{busy\}/);
  assert.match(bell, /label="안 읽은 것만" aria-pressed=\{unreadOnly\}/);
  assert.match(read('src/components/AlertsList.jsx'), /const turnRows = unreadOnly \? \[\] : \(turn\?\.mine \|\| \[\]\);/);
  const appSrc = read('src/App.jsx');
  assert.match(appSrc, /readThread: \(t\) => api\('POST', `\/api\/rooms\/\$\{t\.roomId\}\/threads\/\$\{t\.threadId\}\/read`, \{ lastId: t\.lastId \}\)/);
  assert.match(appSrc, /readAgent: \(r\) => window\.room\.soloReadReply\(r\.key, r\.unreadReply\)/);
  assert.match(appSrc, /onReadAll: readAllAlertsNow, readingAll/);
  assert.match(bell, /useEscape\(/);
  assert.match(bell, /useFocusTrap\(ref, false\)/); // 마우스로 열어도 첫 단추로 포커스, Tab 은 판 안에서만
  assert.doesNotMatch(bell, /<Menu\b|filterBtn/);
  const css = read('src/shell.css');
  assert.match(css, /\.alerts-pop \{[^}]*max-height: 70vh;/);
  assert.match(css, /\.alerts-scroll \{[^}]*overflow-y: auto;/); // 판 안에서 모든 알림을 스크롤로
  assert.doesNotMatch(css, /\.alerts-foot|\.alerts-all/);
  assert.match(css, /\.tb-bell \{[^}]*width: 46px; height: 46px;/);
  const app = read('src/App.jsx');
  assert.match(app, /alerts=\{alertsProps\} alertsCount=\{alertsTotal\}/);
  assert.match(app, /const alertsTotal = alertsCount\(\{ turn: turns\.count,/); // 종 배지
  // 알림 목록 화면(둘째 칸 'alerts')은 없어요: 목록 축에도, 사이드바에도, 빈 칸 안내에도
  assert.doesNotMatch(app, /onAlertsAll|showList\('alerts'\)|list === 'alerts'|alertsPick|alertsNothingOpen/);
  assert.doesNotMatch(read('src/components/Sidebar.jsx'), /AlertsList|'alerts'/);
  assert.doesNotMatch(read('src/lib/workspace.js'), /export const LISTS = \[[^\]]*'alerts'/);
});

test('찾기 창 할 수 있는 일: ACTIONS 의 키와 App 의 searchActions 가 짝이고, 키캡은 실제 메뉴 단축키와 같음(⌘N·⌘⇧N·⌘,·⌘⇧L)', () => {
  const pal = read('src/dialogs/SearchPalette.jsx');
  const ids = [...pal.matchAll(/action\('(\w+)', Icon\.\w+(?:, '([^']+)')?\)/g)];
  assert.deepEqual(ids.map((m) => m[1]), ['newRoom', 'newTask', 'dm', 'theme', 'settings', 'browseChannels', 'bookmarks', 'connectAgent']);
  const app = read('src/App.jsx');
  const block = app.slice(app.indexOf('const searchActions = {'), app.indexOf('function openSearchResult'));
  for (const [, id] of ids) assert.match(block, new RegExp(`\\b${id}:`), `searchActions.${id}`);
  const menu = read('electron/menuTemplate.mjs');
  const accel = { '⌘N': 'CmdOrCtrl+N', '⌘⇧N': 'CmdOrCtrl+Shift+N', '⌘,': 'CmdOrCtrl+,', '⌘⇧L': 'CmdOrCtrl+Shift+L' };
  for (const [, , keys] of ids) if (keys) assert.ok(menu.includes(`accelerator: '${accel[keys]}'`), keys);
  assert.match(menu, /accelerator: 'CmdOrCtrl\+Shift\+N', click: command\('newTask'\)/);
  assert.match(menu, /accelerator: 'CmdOrCtrl\+Shift\+L', click: command\('theme'\)/);
  assert.equal(menu.match(/accelerator: 'CmdOrCtrl\+Shift\+[NL]'/g).length, 2); // 다른 단축키와 겹치지 않음
  assert.match(app, /if \(cmd === 'newTask'\) newTaskRef\.current\?\.\(\);/);
  assert.match(app, /if \(cmd === 'theme'\) toggleLookRef\.current\?\.\(\);/);
});

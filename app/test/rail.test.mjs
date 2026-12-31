// 왼쪽 막대(Rail): 순서와 작업(홈) 보임 규칙
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fallbackRoomId } from '../src/lib/roomNav.js';
import { cleanPrefs } from '../electron/ipcGuard.mjs';
import { RAIL_W, SIDEBAR_W, TOP_H } from '../src/lib/layout.js';
import { readKoSource } from './koSource.mjs';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');

test('막대 순서: 홈 · 채널 · 다이렉트 메시지 · 에이전트 · 서비스 봇 / (업데이트) · (가입 신청) · 접속 중인 사람 · 화면 모양 · 내 프로필, 워크스페이스·검색 단추 없음, BETA 표시 없음', () => {
  const rail = read('src/components/Rail.jsx');
  assert.deepEqual(JSON.parse(/RAIL_ITEMS = (\[[^\]]*\])/.exec(rail)[1].replaceAll("'", '"')), ['home', 'channel', 'dm', 'agent', 'svcbot', 'tools', 'update', 'approval', 'online', 'theme', 'me']);
  // 목록 단추는 둘째 칸 목록(lib/workspace.js LISTS)과 같은 차례·이름·아이콘
  const lists = rail.slice(rail.indexOf('export const RAIL_LISTS'), rail.indexOf('export default function Rail'));
  const at = ["list: 'home', get label() { return '홈'; }, Glyph: Icon.Home", "list: 'channel', get label() { return '채널'; }, Glyph: Icon.Channels", "list: 'dm', get label() { return '다이렉트 메시지'; }, Glyph: Icon.Dm", "list: 'agent', get label() { return '에이전트'; }, Glyph: Icon.Bot, shortcut: '⌘⇧H'", "list: 'svcbot', get label() { return '서비스 봇'; }, Glyph: Icon.ServiceBot, shortcut: '⌘⇧B'", "list: 'tools', get label() { return '도구'; }, Glyph: Icon.Puzzle, shortcut: '⌘⇧M'"].map((t) => lists.indexOf(t));
  assert.ok(at.every((i, k) => i > 0 && (k === 0 || i > at[k - 1])), `목록 단추 순서 ${at}`);
  assert.doesNotMatch(rail, /ActivityButton|label="활동"|label="채팅"/);
  const order = ['RAIL_LISTS.filter', '<UpdateButton', '<ApprovalButton', '<OnlineButton', '<ThemeButton', '<AccountButton'].map((t) => rail.indexOf(t, rail.indexOf('export default function Rail')));
  assert.ok(order.every((i, k) => i > 0 && (k === 0 || i > order[k - 1])), `순서 ${order}`);
  assert.ok(!/BETA|labsWork|작업 \(베타\)/.test(rail));
  assert.doesNotMatch(rail, /SpaceSwitcher|rail-sep|label="검색"|rail-space"|rail-top/); // 워크스페이스·검색은 위 막대(TopBar)로
  // 알림(종) 단추는 막대에 없음(위 막대 맨 오른쪽 AlertsBell, test/topBar.test.mjs)
  assert.doesNotMatch(rail, /list: 'alerts'|Icon\.Bell|countDot|turnCount/);
  assert.match(rail, /countName=\{k === 'svcbot' \? '확인 필요' : ''\} dot=\{k === 'svcbot' && !!svcBots\?\.running\}/);
  assert.match(rail, /const named = badge > 0 && !counted \? \(countName \? `\$\{label\} · \$\{countName\} \$\{count\}` : `\$\{label\} \$\{count\}`\) : label;/);
  assert.match(rail, /<Tip text=\{label\}/);
  // 에이전트 단추에는 내 차례인 세션 수를 주황 배지로 더했습니다(세션 상태 네 가지 통일, docs/design/screens/agents-home.md "세션 상태").
  // 채널·다이렉트 메시지 = 그 종류의 안 읽은 수(lib/navLists.js railCounts). 홈은 배지 없음: 나를 기다리는 일은 위 막대의 종이 알려요
  assert.match(rail, /const badgeOf = \(k\) => \(k === 'agent' \? agentTurns : k === 'svcbot' \? svcBots\?\.asks \|\| 0 : counts\[k\] \|\| 0\);/);
  // 2026-12 글라스 개편 배지 두 종류: 에이전트·서비스 봇은 빨간 숫자(나를 부름·내 답 대기), 채널·다이렉트 메시지는 새 글 회색 점(수는 화면 읽기 이름에만)
  assert.match(rail, /active=\{list === k\} badge=\{badgeOf\(k\)\} quiet=\{k === 'channel' \|\| k === 'dm'\}/);
  assert.match(rail, /\{badge > 0 && quiet && <NewDot corner \/>\}/);
  assert.match(rail, /<Tip text=\{label\} kbd=\{shortcut\} side="right" className="rail-tip dock-item">/);
  // 서비스 봇 단추는 서버가 서비스 봇을 켠 계정(svcBots)에서만 보여요
  assert.match(rail, /RAIL_LISTS\.filter\(\(\{ list: k \}\) => k !== 'svcbot' \|\| svcBots\)/);
  // 목록 단추마다 늘 같은 처리 함수(막대 단추 memo): 누르면 마지막 onList 를 그 목록으로 불러요.
  assert.match(rail, /const pickList = useStableCallback\(\(k\) => onList\?\.\(k\)\);/);
  assert.match(rail, /\[k, \(\) => pickList\(k\)\]/);
  assert.match(rail, /onClick=\{listClicks\[k\]\}/);
  assert.match(rail, /<ApprovalButton user=\{user\} pendingUsers=\{pendingUsers\} orgPending=\{orgPending\}/);
});

test('실험실은 없음: 설정에 실험실 섹션·labsWork 가 없고 설정 키로도 받지 않음', () => {
  assert.deepEqual(cleanPrefs({ labsWork: true }), {});
  assert.doesNotMatch(read('src/dialogs/Settings.jsx'), /실험실|labsWork/);
  assert.doesNotMatch(read('electron/main.mjs'), /labsWork/);
  assert.throws(() => read('src/lib/labs.js'));
  assert.ok(!/Flask/.test(read('src/lib/icons.jsx')));
});

test('작업(홈)과 대화 보기를 따로 기억: 대화 단추는 목록과(열 대화가 없으면) 안내를, 작업 단추는 홈을 보임', () => {
  const app = read('src/App.jsx');
  assert.match(app, /const \[mainView, setMainView\] = useState\('chat'\);/); // 로그인 후 대화부터 시작
  assert.match(app, /useEffect\(\(\) => \{ if \(currentId\) setMainView\('chat'\); \}, \[currentId\]\);/);
  assert.match(app, /const homeShown = \(!snap && !currentId && !config\.windowRoomId && mainView === 'work'\) \|\| \(config\.windowRoomId && popoutDesk\);/);
  // goHome(작업 단추·⌘⇧H): 작업을 보는 동안 지금 대화는 없음(currentId 는 대화 보기에서만 포커스 칸의 대화). 대화 탭·분할은 그대로 남김
  assert.match(app, /const currentId = viewedRoom\(\{ popout: !!config\.windowRoomId, popoutRoom, list, mainView, chatRoom \}\);/);
  assert.match(app, /setMainView\('work'\); \/\/ 대화 화면의 탭·분할은 그대로 두었다가[^\n]*\n\s*\}, \[config\.windowRoomId\]\);/);
  // 막대의 다섯 단추(한 작업 공간): 둘째 칸 목록만 바꾸고 오른쪽 작업 공간·포커스는 그대로(채팅을 저절로 열지 않음)
  const showList = app.slice(app.indexOf('function showList(next'), app.indexOf('showAgentListRef.current = showAgentList;'));
  assert.match(showList, /actWork\(\{ type: 'list', list: next \}\)/);
  assert.match(showList, /const showAgentList = \(\) => showList\('agent'\);/);
  assert.doesNotMatch(showList, /openRoom|goHome/);
  // 포커스는 보이는 책상이 비어 있을 때 그 구역의 빈 책상으로만 옮겨요(MX-001, lib/workspace.js focusForList 를 쓰는 railPress)
  assert.deepEqual(showList.match(/[^\n]*setMainView[^\n]*/g), ['    if (focus !== mainView) setMainView(focus);']);
  assert.match(app, /onList=\{railList\}/);
  assert.match(app, /const railList = \(next\) => \{[\s\S]{0,900}showList\(next, false\);/);
  assert.match(app, /if \(cmd === 'home'\) showAgentListRef\.current\?\.\(\);/);
  // 대화 보기인데 열린 대화가 없으면: 목록(사이드바)은 그대로, 오른쪽에 왼쪽 목록에 맞는 안내와 단추 하나(U-018, lib/emptyPane.js)
  assert.match(app, /\) : \(!homeShown && !currentId && !config\.windowRoomId \? \(/);
  assert.match(app, /: '열어 둔 것이 없어요';/);
  // 말씨 기준(docs/glossary.md): '고르다' → '선택'
  assert.match(app, /pickChannel: '왼쪽 목록에서 채널을 선택해 보세요\.', pickDm: '왼쪽 목록에서 다이렉트 메시지를 선택해 보세요\.'/);
  assert.match(app, /onClick: \(\) => setOverlay\(\{ type: dm \? 'dm' : 'new' \}\) \};/); // 가운데 빈 화면은 Empty 하나(primary 단추)
  assert.match(app, /return <Empty icon=\{<Icon\.Chat size=\{22\} \/>\} title=\{title\}/);
  assert.match(app, /\{tNow\(dm \? 'nav\.newDm' : 'nav\.newChannel'\)\}<\/>, onClick: /);
  assert.match(app, /const listToggle = !config\.windowRoomId \? \(\(\) => \{/); // 둘째 칸 접기·펼치기 단추 하나(대화·에이전트 보기 공통, 별도 창 제외)
  assert.ok(!/labsKnown|labsWorkOn|labsWork/.test(app));
  assert.match(app, /const chromeW = config\.windowRoomId \? 0 : RAIL_W \+ \(sideClosed \|\| homeShown \? 0 : sideColW\)/); // 작업을 보는 동안 둘째 칸은 숨김
  // 닫히는 움직임 동안(sideMotion 'closing')에는 목록을 그려 두었다가 끝나면 지움. 둘째 칸이 에이전트 목록이 아닐 때(홈·채널·다이렉트 메시지·알림은 한 요소)
  assert.match(app, /\{!config\.windowRoomId && \(!sideClosed \|\| floating \|\| sideMotion === 'closing'\) && list !== 'agent' && list !== 'svcbot' && list !== 'tools' && !boardOn && <ErrorBoundary where="sidebar" className="sidebar-error"><Sidebar list=\{list\}/); // 홈은 둘째 칸 대신 대시보드(test/homeBoard.test.mjs)
  // 에이전트 목록이면 그 자리에 Home 이 portal 로 목록을 그림
  // 늘 그려 두고 채팅 목록을 보는 동안은 숨김(목록을 오가도 에이전트 목록의 스크롤·선택이 남음)
  assert.match(app, /\{!config\.windowRoomId && <div className="sidebar list-slot" hidden=\{list !== 'agent' \|\| undefined\} data-list=\{list === 'agent' && \(!sideClosed \|\| floating\) \? 'open' : 'closed'\} data-float=\{\(floating && list === 'agent'\) \|\| undefined\} ref=\{setListSlot\} \/>\}/);
  // 막대의 고른 표시 = 지금 보이는 목록. 숫자는 쪽으로 받는 중(설계 H4c)이면 서버 수(live), 아니면 목록으로 셈
  assert.match(app, /<Rail [^\n]*\n\s+list=\{list\} counts=\{liveCounts \? \{ channel: liveCounts\.channel, dm: liveCounts\.dm \} : railCounts\(rooms\)\}/);
  assert.match(app, /\{!config\.windowRoomId && <ErrorBoundary where="rail"/); // 별도 창에는 막대가 없음
  const rooms = [{ id: 4, joined: false }, { id: 5, joined: true, archived: true }, { id: 6, joined: true }, { id: 7, joined: true }];
  assert.equal(fallbackRoomId(rooms, ['7', '6']), 7);
  assert.equal(fallbackRoomId(rooms, [null, '5', '4']), 6);
  assert.equal(fallbackRoomId([{ id: 1, joined: false }], ['1']), null);
});

test('막대: 항목마다 이름표(aria-label)와 말풍선, 사이드바를 접어도 막대는 남음', () => {
  const rail = read('src/components/Rail.jsx');
  assert.doesNotMatch(rail, /label="검색"/); // 검색은 위 막대 입력창 칸
  for (const label of ['홈', '채널', '다이렉트 메시지', '에이전트']) assert.match(rail, new RegExp(`get label\\(\\) \\{ return '${label}'; \\}`));
  assert.match(rail, /label=\{count == null \? '현재 접속자' : '현재 접속자 \{n\}명'\}/); // 받기 전에는 숫자 없이
  assert.doesNotMatch(rail, /<RailButton label="설정"/); // 설정은 프로필 메뉴 안으로
  assert.match(rail, /get label\(\) \{ return '에이전트'; \}, Glyph: Icon\.Bot/); // 공간 타일(전체 공간 = 겹친 판)과 헷갈리지 않게 다른 아이콘
  assert.match(rail, /aria-label=\{named\}/);
  assert.match(rail, /<Tip text=\{label\} kbd=\{shortcut\}/);
  assert.match(rail, /className="rail drag"/);
  // 프로필 메뉴: 이름 줄 · 설정…(⌘,, 맨 위 묶음 첫 줄) · 의견 보내기 · 계정 바꾸기 · 계정 추가 · 로그아웃(프로필·릴리스 노트는 설정 안에)
  const acct = rail.slice(rail.indexOf('function AccountButton'), rail.indexOf('function UpdateButton') > 0 ? rail.length : rail.length);
  for (const item of ['의견 보내기', '>설정…', '계정 바꾸기', '계정 추가', '로그아웃']) assert.ok(acct.includes(item), item);
  assert.ok(acct.indexOf('>설정…') < acct.indexOf('>의견 보내기')); // 설정이 첫 줄
  assert.ok(!rail.includes('개선 요청 보내기') && !rail.includes('>릴리스 노트<') && !rail.includes('>프로필<'));
  assert.match(read('src/App.jsx'), /RAIL_W \+ \(sideClosed \|\| homeShown \? 0 : sideColW\)/); // 작업 화면은 자기 목록이 있어 두 번째 칸을 숨김
  assert.equal(RAIL_W, 76);
  assert.equal(TOP_H, 62);
  // 막대 칸 너비·위 막대 높이는 CSS(--rail-col·--top-h)와 같은 값, 단추 40px 동그라미, 첫 단추는 위 막대 아래에서 시작
  const css = read('src/styles.css');
  assert.match(read('src/shell.css'), new RegExp(`:root \\{ --top-h: ${TOP_H}px; --rail-col: ${RAIL_W}px; \\}`));
  assert.match(css, /\.rail \{ position: relative; isolation: isolate; width: var\(--rail-col\);/);
  assert.match(css, /\.rail-btn \{ position: relative; width: 40px; height: 40px;/);
  assert.doesNotMatch(css, /\.space-switch\.compact|\.rail-top/);
  // 막대 그림은 보이는 크기가 14~15px 로 같게 따로 키우고, 선 굵기는 모두 1.2px(railIcon)
  assert.match(rail, /const railIcon = \(size = 18\) => \(\{ size, sw: 28\.8 \/ size \}\);/);
  assert.match(rail, /<Glyph \{\.\.\.railIcon\(size\)\} \/>/);
  assert.equal(SIDEBAR_W, 236);
});

test('둘째 칸(홈·채널·다이렉트 메시지·알림): 머리는 목록 이름(홈은 워크스페이스 이름)·새로 만들기·정렬과 보기, 검색 칸 없음(⌘K 는 위 막대), 맨 아래 에이전트 연결 카드', () => {
  const side = read('src/components/Sidebar.jsx');
  // 머리는 에이전트 목록과 같은 부품(ListHead): 제목 자리 + 오른쪽 단추 자리
  assert.match(side, /<ListHead title=\{headTitle\} label=\{list === 'home' \? '홈' : listTitle\(t, list\)\} tip=\{list === 'home' \? space\?\.name : undefined\} from=\{swapFrom\}>/);
  assert.match(side, /const listTitle = \(t, list\) => t\(`nav\.lists\.\$\{list\}`\);/);
  assert.match(read('src/components/ListHead.jsx'), /<h2 className="side-title" aria-label=\{label\}>/);
  assert.match(side, /space\.isDefault \? '전체 워크스페이스' : space\.name/);
  assert.doesNotMatch(side, /<SpaceSwitcher/);
  // 오른쪽 단추: 새로 만들기(홈은 연필 메뉴: 새 채널·새 다이렉트 메시지, 채널·다이렉트 메시지 목록은 머리의 +: 시안 nav.ch·nav.dm) 뒤에 ⋯ 하나.
  // ⋯ 이 맨 오른쪽이라 목록을 바꿔도 제자리.
  assert.match(side, /\{list === 'home' && <IconButton label="새로 만들기" aria-haspopup="menu"[^\n]*<Icon\.Compose size=\{15\} \/><\/IconButton>\}/);
  assert.match(side, /\{list === 'channel' && <IconButton label="새 채널" shortcut="⌘N"[^\n]*onClick=\{onNew\}><Icon\.Plus size=\{15\} \/><\/IconButton>\}/);
  assert.match(side, /\{list === 'dm' && <IconButton label="새 다이렉트 메시지" onClick=\{onNewDm\}><Icon\.Plus size=\{15\} \/><\/IconButton>\}/);
  assert.doesNotMatch(side, /onAdd=\{onNewDm\}|addLabel="새 채널"/); // 묶음 머리의 +는 워크스페이스 묶음에만
  assert.match(side, /<Icon\.Plus size=\{15\} \/><\/IconButton>\}\n\s+\{moreButton\}\n\s+<\/ListHead>/);
  assert.doesNotMatch(side, /<IconButton label="채널 둘러보기"/);
  // 검색 칸·막대의 검색 단추는 없어요: ⌘K 는 위 막대 입력창 칸(components/TopBar.jsx)이 열어요
  assert.doesNotMatch(side, /<ListFind|onSearch/);
  assert.match(read('src/components/TopBar.jsx'), /<button type="button" className="tb-cmd glass chrome" aria-label="검색" aria-keyshortcuts="Meta\+K" onClick=\{onSearch\}>/);
  // 목록을 접어도 막대 칸 너비는 그대로(신호등은 위 막대 줄), 접기 단추는 열렸을 때 목록 머리 오른쪽 끝·접혔을 때 막대 바로 뒤
  assert.match(read('src/shell.css'), /^html \{ --lights-start: 16px; --lights-end: 68px; \}/m); // 앱 본체가 :root 로 실제 값을 덮어씀
  assert.doesNotMatch(read('src/shell.css'), /--rail-wide/);
  assert.match(read('src/shell.css'), /\n\.list-toggle \{ top: calc\(var\(--top-h\) \+ 9px\); left: calc\(var\(--rail-col\) \+ 10px\); \}/); // 접으면 막대 바로 뒤, 탭 줄 가운데
  assert.match(read('src/shell.css'), /\.app\.popout \.room-header \{ padding-left: calc\(var\(--lights-end\) \+ 4px\); \}/);
  assert.match(read('src/shell.css'), /\.app\.side-hidden \.chat-pane\[data-corner\] \.chat-tabbar \{ padding-left: 42px; \}/);
  assert.match(read('src/shell.css'), /\.solo-body:is\(\.list-closed, \.narrow\) \.session-desk-toolbar \{ padding-left: 42px; \}/);
  // 바로 가기(내 차례·스레드·북마크)는 홈에 두지 않아요. 북마크는 알림 목록에서 빠지고 ⌘K '북마크'로(U-016)
  assert.doesNotMatch(side, /side-jumps/);
  assert.doesNotMatch(read('src/components/AlertsList.jsx'), /<span className="room-title">북마크<\/span>/);
  assert.doesNotMatch(side, /AgentFoot/, '목록 맨 아래 연결 카드 없음(설정 › 에이전트 연결 한 곳)');
  assert.doesNotMatch(side, /className="room-row side-new"/);
  assert.match(side, /<GroupRows kind=\{groupKind\} groups=\{shownGroups\}/);
  assert.ok(!side.includes('GroupChips') && !side.includes('chat-chip'));
  for (const gone of ['side-actions', 'people-row', 'AccountMenu', 'side-action']) assert.ok(!side.includes(gone), gone);
  for (const label of ['즐겨찾기', '안 읽은 것', '에이전트가 기다려요', '최근에 본 것', 'label="채널"', 'label="다이렉트 메시지"', '보관한 채널']) assert.ok(side.includes(label), label);
  // 채널 줄은 채널 아이콘 대신 색 타일, 다이렉트 메시지는 상대 아바타 + 접속 점(채널 아이콘(네 칸)은 막대와 새로 만들기 메뉴의 '새 채널'에만)
  assert.match(side, /<RoomTile id=\{r\.id\} title=\{r\.title\} size=\{18\} \/>/);
  assert.equal((side.match(/Icon\.Channels/g) || []).length, 1);
  assert.ok(!side.includes('Icon.Hash'));
});

test('막대 단추 메뉴(현재 접속자·내 계정 등)는 단추 오른쪽 옆에 열려 아이콘을 덮지 않고, 워크스페이스 메뉴는 위 막대 칸 아래로 펼침', () => {
  const ui = read('src/ui.jsx');
  assert.match(ui, /if \(side === 'right' && r\.right \+ 8 \+ box\.width <= window\.innerWidth - 8\) \{/);
  assert.match(ui, /const want = up \? r\.bottom - box\.height : r\.top;/);
  assert.match(ui, /setStyle\(\{ left: r\.right \+ 8, top,/);
  const rail = read('src/components/Rail.jsx');
  // 막대의 작은 창은 모두 같은 모양(유리 면 .rpop, shell.css)
  assert.match(rail, /<Menu anchor=\{anchor\} up side="right" keyNav onClose=\{close\} width=\{276\} label="계정 메뉴" className="rpop">/);
  assert.match(rail, /<Menu anchor=\{anchor\} up side="right" keyNav onClose=\{close\} width=\{276\} reflow=\{[^\n]+\} label="현재 접속자" className="rpop">/);
  assert.match(read('src/components/SpaceSwitcher.jsx'), /<Menu anchor=\{anchor\} onClose=\{close\} width=\{280\}>/);
  assert.doesNotMatch(read('src/components/SpaceSwitcher.jsx'), /side="right"/);
});

test('막대의 화면 모양 단추: 현재 접속자와 내 계정 사이, 누르면 밝기·강조색을 바로 고르는 창(설정 › 화면과 같은 부품·같은 저장), 내 메뉴에는 화면 모양 없음', () => {
  const rail = readKoSource(new URL('../src/components/Rail.jsx', import.meta.url), 'utf8');
  const app = readKoSource(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const settings = readKoSource(new URL('../src/dialogs/Settings.jsx', import.meta.url), 'utf8');
  const order = ['<OnlineButton ', '<ThemeButton ', '<AccountButton '].map((k) => rail.indexOf(k));
  assert.ok(order.every((i) => i > 0) && order[0] < order[1] && order[1] < order[2]);
  // 설정 › 화면과 같은 세 칸(시스템·밝게·어둡게, 미끄러지는 알약), 강조색, 맨 아래 "설정 › 화면 열기"
  assert.match(rail, /<LiquidSeg block value=\{theme\.mode\} onChange=\{\(m\) => setTheme\(\{ mode: m \}\)\} options=\{THEME_MODE_OPTIONS\}/);
  assert.match(rail, /<AccentPicker value=\{theme\.accent\} custom=\{theme\.custom\} onChange=\{setTheme\} \/>/);
  assert.match(rail, /\{shown === 'dark' \? <Icon\.Moon size=\{18\} \/> : <Icon\.Sun size=\{18\} \/>\}/); // 밝을 땐 해, 어두울 땐 달
  assert.match(rail, /mq\.addEventListener\('change', on\)/); // Mac 밝기 변경을 따라감
  assert.match(rail, /shortcut="⌘⇧L" className="rail-theme"/); // 밝게·어둡게 바꾸기 단축키는 말풍선에
  assert.match(rail, /onClick=\{\(\) => \{ setAnchor\(null\); onOpenLook\?\.\(\); \}\}>설정 › 화면 열기<\/MenuItem>/);
  // 내 메뉴(내 프로필 단추)에는 화면 모양이 없어요. 이름 줄 = 내 프로필 창
  const account = rail.slice(rail.indexOf('function AccountButton'), rail.indexOf('function UpdateButton'));
  assert.doesNotMatch(account, /theme|THEME_MODE_OPTIONS|lookOpen|⌘⇧L/);
  assert.match(rail, /<AccountButton user=\{user\} offline=\{offline\} onSettings=/);
  assert.match(rail, /className="prow prow-btn" title="내 프로필"/);
  assert.match(rail, /onClick=\{go\(\(\) => openProfile\(\{ userId: user\.id, person: me \}\)\)\}/);
  assert.match(app, /onOpenLook=\{\(\) => setOverlay\(\{ type: 'settings', tab: 'appearance' \}\)\}/);
  assert.match(app, /theme=\{prefs\.theme\} onTheme=\{\(theme\) => savePrefs\(\{ theme \}\)\}/);
  assert.match(settings, /import \{ ACCENT_OPTIONS, AccentPicker, THEME_MODE_OPTIONS, TINT_OPTIONS, useTheme \} from '\.\.\/components\/ThemePicker\.jsx';/);
  // ⌘⇧L 은 막대 단추와 따로 그대로(App 의 메뉴 명령)
  assert.match(app, /밝게·어둡게 바꾸기\(⌘⇧L·찾기 창\)/);
});

// 크게 보기(200%)·작은 모니터처럼 창이 낮으면 막대 단추가 창보다 길어요. 화면 틀은 굴러가지 않으니(.app 의 clip) 막대가 스스로 줄고 굴러가야 맨 아래 단추(내 계정)에도 닿아요.
test('막대: 창이 낮아 단추가 다 들어가지 않으면 묶음이 줄어 그 안에서 굴러가고, 단추 자리와 배지·초점 선은 그대로', () => {
  const css = read('src/styles.css');
  const rule = (sel) => { const at = css.indexOf(`\n${sel} {`); return at < 0 ? {} : Object.fromEntries(css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at)).split(';').map((d) => d.trim()).filter(Boolean).map((d) => { const i = d.indexOf(':'); return [d.slice(0, i), d.slice(i + 1).trim()]; })); };
  const sides = (v = '0') => { const [a, b = a, c = a, d = b] = v.split(' ').map((x) => parseFloat(x)); return { top: a, right: b, bottom: c, left: d }; };
  const [rail, both, first, last, spacer] = ['.rail', '.rail > .rail-group', '.rail > .rail-group:first-child', '.rail > .rail-group:last-child', '.rail-spacer'].map(rule);
  assert.equal(both.overflow, 'hidden auto');
  assert.equal(both['scrollbar-width'], 'none'); // 굴림 막대를 늘 보이게 둔 Mac 에서도 단추가 밀리지 않게
  const [grow1, shrink1] = first.flex.split(' ').map(Number);
  const [grow2, shrink2] = last.flex.split(' ').map(Number);
  assert.deepEqual([grow1, grow2], [0, 0]); // 넉넉하면 내용 높이 그대로(사이는 .rail-spacer 가 채움)
  assert.ok(shrink2 > 0 && shrink1 >= shrink2 * 10000, '위 묶음이 먼저 줄고 아래 묶음은 그래도 모자랄 때만');
  // 여백만큼 도로 빼서 단추 자리는 그대로, 굴림 칸이 자르는 가장자리는 막대 칸 끝까지
  const outer = sides(rail.padding);
  for (const g of [{ ...both }, { ...both, ...last }]) {
    const pad = sides(g.padding);
    const out = sides(g.margin);
    if (g['padding-top']) { pad.top = parseFloat(g['padding-top']); out.top = parseFloat(g['margin-top']); }
    for (const k of ['top', 'right', 'bottom', 'left']) assert.equal(pad[k] + out[k], 0, k);
    assert.deepEqual([pad.left, pad.right], [outer.left, outer.right]);
    assert.ok(pad.top >= 9 && pad.bottom >= 9, '1.2배로 커진 단추(위아래 4)와 초점 선(3)이 잘리지 않게');
  }
  // 가장 작은 창(높이 640)을 두 단계 더 크게 봐도 두 묶음이 막대 안에 들고, 위 묶음도 단추 하나보다는 커요
  const min = parseFloat(both['min-height']);
  const pads = sides(both.padding);
  assert.ok(min - pads.top - pads.bottom > 40);
  const need = outer.top + (min - pads.top - pads.bottom) + parseFloat(spacer['min-height']) + (min - parseFloat(last['padding-top']) - pads.bottom) + outer.bottom;
  for (const zoom of [1.2 ** 4, 1.2 ** 5]) assert.ok(need <= 640 / zoom - TOP_H, `${zoom}배: ${need} > ${640 / zoom - TOP_H}`);
});

test('업데이트 화면(로그인 전 틀 .au-boot): 창이 낮아 카드가 넘치면 그 화면이 굴러가 단추에 닿는다', () => {
  assert.match(read('src/styles.css'), /#root \{ overflow: clip; \}/); // 바깥 틀은 굴러가지 않아요
  assert.match(read('src/auth.css'), /\n\.auth\.au-boot \{ position: relative; overflow: hidden auto;/);
  assert.match(read('src/components/UpdateNeed.jsx'), /className="auth au-boot drag"/);
});

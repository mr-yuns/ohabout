// Mac 셸·홈·막대·알림 화면 정리(WP1, U-013~U-027): 소스에서 연결이 지켜지는지 봐요. 계산은 각 lib 시험에서.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');

test('U-013: 홈 보드·알림 목록(종 판·알림 목록 화면)·내 차례·북마크·스레드 창이 맨 위 당기기로 새로 읽어요', () => {
  for (const file of ['components/HomeBoard.jsx', 'components/AlertsList.jsx', 'dialogs/MyTurnDialog.jsx', 'dialogs/BookmarksDialog.jsx', 'dialogs/ThreadsDialog.jsx']) {
    const s = src(file);
    assert.match(s, /usePullRefresh\(/, `${file}: 당기기 훅`);
    assert.match(s, /<PullRefresh pull=\{pull\} \/>/, `${file}: 당기기 표시`);
  }
  const app = src('App.jsx');
  assert.match(app, /const refreshAlerts = \(\) => Promise\.all\(\[pullTurn\(\), alertThreads\.refresh\(\), reloadAgentUnread\(\)/);
  assert.match(app, /const refreshHome = \(\) => Promise\.all\(\[loadRooms\(undefined, true\), pullTurn\(\)/);
  assert.match(app, /onRefresh: refreshAlerts/);
  assert.match(app, /onStat=\{boardStat\} onRefresh=\{refreshHome\}/);
  assert.match(app, /<MyTurnDialog [^\n]*onRefresh=\{pullTurn\}/);
  // 홈을 당기면 내 메모도 같이 다시 읽어요
  assert.match(src('components/HomeMemo.jsx'), /addEventListener\(HOME_REFRESH_EVENT, later\)/);
});

test('U-027: 홈 보드의 방 목록 실패는 안 읽은 메시지 카드의 한 줄 하나(FailRow, 2026-12-23)', () => {
  const s = src('components/HomeBoard.jsx');
  assert.match(s, /if \(failedRooms\) return <div className="board-fail"><FailRow onRetry=\{onRetryRooms\} \/><\/div>;/);
  assert.doesNotMatch(s, /ErrorLine/);
  assert.match(src('App.jsx'), /<HomeBoard [^\n]*onRetryRooms=\{retryRooms\}/);
  assert.match(src('App.jsx'), /<HomeMemo [^\n]*quiet=\{roomsLoad === 'failed' && !rooms\.length\}/, '홈에서 알리는 곳은 하나');
});

test('U-014: 홈에는 안 읽은 것만(채널·다이렉트 메시지 전체 카드 없음), 에이전트 카드는 안쪽 스크롤 없이 최근 5개, 방 줄 우클릭·⋯ = 방 동작 목록', () => {
  const s = src('components/HomeBoard.jsx');
  assert.doesNotMatch(s, /BoardSection id="channel"/);
  assert.doesNotMatch(s, /BoardSection id="dm"/);
  assert.match(s, /BoardSection id="unread"/);
  assert.match(s, /className="board-card board-list board-fixed"/);
  assert.match(s, /max: Math\.max\(0, BOARD_MAX - terms\.length\)/);
  assert.match(s, /onContextMenu=\{canMenu \? \(e\) => \{ e\.preventDefault\(\); setMenu\(/);
  assert.match(s, /<RoomMenu anchor=\{menu\} info=\{r\} user=\{user\}/);
  assert.match(src('homeBoard.css'), /\.board-list\.board-fixed \{ max-height: none; overflow: visible; \}/);
  assert.match(src('App.jsx'), /onList=\{showList\} user=\{user\} onRoomAction=\{roomAction\}/);
});

test('U-015: 홈·종에는 결정 단추가 없고 한 줄 요약 + 그 자리로, 홈 카드는 창 없이 그 자리로 바로, 수는 waitCounts 한 곳', () => {
  const list = src('components/AlertsList.jsx');
  assert.doesNotMatch(list, /ExtAskRow/);
  assert.match(list, /onOpen=\{\(\) => \{ onSeeAsk\?\.\(extAskKey\(a\)\); onSvcExt\?\.\(a\); \}\}/);
  const app = src('App.jsx');
  assert.match(app, /if \(key === 'wait'\) return agentWaiting\.length \? openAgentWaiting\(agentWaiting\[0\]\) : svcWaits \? openSvc\(\{[^;]+\}\) : showList\('agent'\);/);
  assert.match(app, /onSvcExt: \(a\) => openSvc\(\{ botId: a\.botId, tab: 'home' \}\)/);
  assert.doesNotMatch(app, /queueKind/, '서비스 봇 화면의 모아 보기 목록은 없어요(r3)');
  assert.doesNotMatch(app, /onSvcExtAct: svcExtAct/);
  assert.doesNotMatch(app, /turnWaits/, '알림 판 머리 아래 내역 줄 없음(숫자는 머리 하나)');
  const dlg = src('dialogs/MyTurnDialog.jsx');
  assert.match(dlg, /<Modal title=\{t\('chat\.turn\.title'\)\}/);
  assert.doesNotMatch(dlg, /\bonly\b|ONLY|asksOnly/, '홈 카드가 걸러 여는 창은 없어요');
  const board = src('components/HomeBoard.jsx');
  assert.match(board, /card\('wait', t\('home\.board\.cardWait'\), waitN, waitCardSub\(waits\)/);
  assert.match(board, /card\('ask', t\('home\.board\.cardAsk'\), askN, stats\.askSub/); // 어디서 온 질문인지(채널 이름, 2026-12-23 확정 시안 01)
  assert.doesNotMatch(src('components/AlertsBell.jsx'), /waitTotalLabel|waitBreakdown|alerts-turn/);
  assert.doesNotMatch(src('components/AlertsList.jsx'), /turnCount/, '묶음 제목에도 수 없음');
});

test('U-016: 알림 판의 모두 읽음은 머리 ✓✓ 하나, 거르기는 Filter 아이콘 하나로 안 읽은 것만 켜고 끄기(메뉴 없음), 북마크 줄 없음(⌘K 북마크), 실패는 판 안에 하나', () => {
  const bell = src('components/AlertsBell.jsx');
  assert.equal((bell.match(/onReadAll\?\.\(\)/g) || []).length, 1, '모두 읽음 동작은 한 곳');
  assert.match(bell, /<Icon\.Filter size=\{15\} \/>/);
  assert.doesNotMatch(bell, /<Icon\.Sort /);
  assert.match(bell, /<IconButton label=\{t\('alerts\.bell\.unreadOnly'\)\} aria-pressed=\{unreadOnly\} active=\{unreadOnly\} onClick=\{\(\) => setUnreadOnly\(\(v\) => !v\)\}>/);
  assert.doesNotMatch(bell, /<Menu\b/);
  const list = src('components/AlertsList.jsx');
  assert.doesNotMatch(list, /onBookmarks|bookmarkCount/);
  assert.doesNotMatch(src('App.jsx'), /bookmarkCount: bookmarkRefs\.length/);
  // 읽기 실패는 판 안에 하나: 보일 것이 하나도 없으면 가운데, 있으면 위에 한 줄. 누르면 실패한 것을 함께 다시 읽음.
  assert.doesNotMatch(list, /ErrorLine|alerts-error/);
  assert.match(list, /const retry = \(\) => Promise\.all\(\[turnFailed && onTurnRetry\?\.\(\), threads\.error && threads\.retry\(\)\]\);/);
  assert.match(list, /\{failed && !loading && \(nothing \? <LoadFail onRetry=\{retry\} \/> : <FailRow later=\{!turnFailed \|\| !!turn\} onRetry=\{retry\} \/>\)\}/);
  const pal = src('dialogs/SearchPalette.jsx');
  assert.match(pal, /action\('bookmarks', Icon\.Bookmark\)/);
  assert.match(pal, /const LABEL_OF = \{ bookmarks: 'nav\.list\.bookmarks' \};/);
  assert.match(src('App.jsx'), /bookmarks: \(\) => openCover\('bookmarks'\)/);
});

test('U-017: 홈 보드·서비스 봇 화면도 연결 안내는 앱 맨 위 띠 한 곳, 끊긴 동안 서버 단추는 흐림 + 말풍선, 다시 붙으면 보이는 칸을 새로 읽어요', () => {
  const app = src('App.jsx');
  assert.match(app, /const shellStripsOn = boardOn \|\| \(svc\.enabled && list === 'svcbot'\);/);
  assert.match(app, /const stripAt = shellStripsOn \? 'shell' : stripPlace\(\{/);
  assert.match(app, /const shellStrips = stripAt === 'shell' && topStrip \? topStrip : null;/, '연결 띠는 칸마다 두지 않고 앱 맨 위 안내 띠 하나');
  assert.equal((app.match(/strips=\{shellStrips\}/g) || []).length, 2, '홈 보드·서비스 봇 화면');
  assert.match(app, /else if \(connected && connWasDown\.current\) \{ connWasDown\.current = false; refreshVisible\(\{ silent: true \}\); \}/);
  assert.match(app, /offline: !connected,/);
  assert.match(src('components/HomeBoard.jsx'), /\{strips && <div className="shell-strips">\{strips\}<\/div>\}/);
  assert.match(src('components/ServiceBots.jsx'), /\{strips && <div className="shell-strips">\{strips\}<\/div>\}/);
  for (const file of ['components/AlertsBell.jsx', 'components/AlertsList.jsx', 'components/HomeMemo.jsx']) assert.match(src(file), /t\('misc\.conn\.needed'\)/, file);
  // 끊김 띠에는 단추가 없고, 앱 전체의 실패일 때만 글자 단추 [다시 시도] 하나
  assert.equal((src('components/AppNotice.jsx').match(/<button /g) || []).length, 1);
});

test('U-018: 빈 오른쪽 칸은 왼쪽 목록에 맞는 안내와 단추 하나(목록이 비면 비었다고)', async () => {
  const { emptyPane } = await import('../src/lib/emptyPane.js');
  const ch = { id: 1, title: 'a' };
  const dm = { id: 2, title: 'b', dm: { userId: 3 } };
  assert.deepEqual(emptyPane({ list: 'channel', rooms: [] }), { kind: 'noChannels', action: 'new', hint: '', unfold: false });
  assert.deepEqual(emptyPane({ list: 'channel', rooms: [dm, { ...ch, archived: true }] }), { kind: 'noChannels', action: 'new', hint: '', unfold: false });
  assert.deepEqual(emptyPane({ list: 'channel', rooms: [ch] }), { kind: 'pick', action: 'new', hint: 'pickChannel', unfold: false });
  assert.deepEqual(emptyPane({ list: 'dm', rooms: [ch] }), { kind: 'noDms', action: 'dm', hint: '', unfold: false });
  assert.deepEqual(emptyPane({ list: 'dm', rooms: [dm] }), { kind: 'pick', action: 'dm', hint: 'pickDm', unfold: false });
  assert.deepEqual(emptyPane({ list: 'channel', rooms: [], roomsLoad: 'loading' }), { kind: 'pick', action: 'new', hint: 'pickChannel', unfold: false }, '받기 전에는 비었다고 하지 않음');
  // MF-02: 다이렉트 메시지 목록이면 다이렉트 메시지만 말하고, 목록을 접어 두었으면 '목록을 펼쳐' + [목록 펼치기]
  assert.deepEqual(emptyPane({ list: 'channel', rooms: [ch], listHidden: true }), { kind: 'pick', action: 'new', hint: 'unfoldChannel', unfold: true });
  assert.deepEqual(emptyPane({ list: 'dm', rooms: [dm], listHidden: true }), { kind: 'pick', action: 'dm', hint: 'unfoldDm', unfold: true });
  assert.deepEqual(emptyPane({ list: 'dm', rooms: [], listHidden: true }), { kind: 'noDms', action: 'dm', hint: '', unfold: false }, '빈 목록은 펼치라고 하지 않음');
  const app = src('App.jsx');
  assert.match(app, /const pane = emptyPane\(\{ list, rooms: spaceRooms, roomsLoad, listHidden: sideClosed \}\);/);
  assert.match(app, /const secondary = pane\.unfold \? \{ label: <><Icon\.SidebarLeft size=\{14\} \/>\{tNow\('nav\.app\.listUnfold'\)\}<\/>, onClick: toggleList \} : undefined;/);
  assert.match(app, /onNewDm=\{\(\) => setOverlay\(\{ type: 'dm' \}\)\} listHidden=\{sideClosed\} onListUnfold=\{toggleList\}\n/);
  assert.match(src('components/ChatDesk.jsx'), /desc=\{listHidden \? t\('chat\.desk\.blankHintHidden'\) : t\('chat\.desk\.blankHint'\)\}/);
  // 채팅 책상의 빈 칸도 '목록을 펼쳐' 안내면 같은 [목록 펼치기] 단추(같은 아이콘·글·동작), 새 채널·새 다이렉트 메시지 단추는 그대로
  assert.match(src('components/ChatDesk.jsx'), /listHidden && onListUnfold \? \{ label: <><Icon\.SidebarLeft size=\{14\} \/>\{t\('nav\.app\.listUnfold'\)\}<\/>, onClick: onListUnfold \} : null\]\} \/>/);
  assert.match(src('ui.jsx'), /const acts = \[btn\(primary, ' primary'\), \.\.\.\[\]\.concat\(secondary \|\| \[\]\)\.map\(\(b\) => btn\(b, ''\)\)\]\.filter\(Boolean\);/);
  assert.doesNotMatch(src('lib/emptyPane.js'), /alerts/, '알림 목록 화면이 없어 알림용 빈 칸 안내도 없음(r2)');
  assert.doesNotMatch(app, /tNow\('room\.dlg\.newTitle'\)\}<\/button>\s*<button type="button" className="btn" onClick=\{\(\) => setOverlay\(\{ type: 'dm' \}\)\}/, '단추 두 벌 없음');
});

test('U-019: 시작 목록은 이미 이룬 항목(채널·구성원 2명 이상·봇을 부른 글)을 체크하고, 넷이 다 차면 접고, 막대를 가리지 않아요', async () => {
  const { startAchieved, startListPatch } = await import('../src/lib/startList.js');
  assert.deepEqual(startAchieved({ rooms: [] }), []);
  assert.deepEqual(startAchieved({ rooms: [{ id: 1, dm: { userId: 2 }, memberCount: 2 }] }), [], '다이렉트 메시지는 채널이 아님');
  assert.deepEqual(startAchieved({ rooms: [{ id: 1, memberCount: 1 }] }), [0]);
  assert.deepEqual(startAchieved({ rooms: [{ id: 1, memberCount: 3, last: { authorIsAi: true } }] }), [0, 1, 2]);
  assert.deepEqual(startAchieved({ rooms: [{ id: 1, memberCount: 3, last: { authorIsAi: true, svcName: 'x' } }] }), [0, 1], '서비스 봇 글은 봇 부르기가 아님');
  assert.deepEqual(startAchieved({ rooms: [{ id: 1 }], messages: [{ authorId: 7, meta: { aiMentions: ['a'] } }], userId: 7 }), [0, 2]);
  assert.equal(startListPatch({ done: [0, 1], closed: false }, [0, 1]), null, '바뀐 것이 없으면 쓰지 않음');
  assert.deepEqual(startListPatch({ done: [3], folded: false }, [0, 1]), { done: [3, 0, 1], folded: false });
  assert.deepEqual(startListPatch({ done: [3], folded: false }, [0, 1, 2]), { done: [3, 0, 1, 2], folded: true }, '다 차면 접힘');
  const app = src('App.jsx');
  assert.match(app, /const fresh = startAchieved\(\{ rooms, messages: snap\?\.messages \|\| \[\], userId \}\)\.filter\(\(i\) => !seen\.includes\(i\)\);/, '항목마다 한 번만(이룬 때)');
  assert.doesNotMatch(app.slice(app.indexOf('<StartList '), app.indexOf('</ErrorBoundary>', app.indexOf('<StartList '))), /setTimeout|markDone/, '[해 보기]를 누른 것만으로 체크하지 않음(MA1-18)');
  assert.match(src('onboarding.css'), /\.board-start \{ display: flex;/, '떠 있는 판이 아니라 홈 맨 위 카드');
});

test('U-020: 북마크를 넣으면 알림 줄의 [보기]로 북마크 창, 메뉴에서 해제하면 [되돌리기], 두 메시지 자리가 같은 함수', () => {
  const app = src('App.jsx');
  assert.equal((app.match(/onBookmark=\{snap\.me \? \(m, on\) => bookmarkMsg\(snap\.room\.id, m, on\) : undefined\}/g) || []).length, 2);
  assert.match(app, /if \(on\) notify\(tNow\('chat\.bookmarks\.added'\), null, 'info', \{ run: \(\) => openCover\('bookmarks'\), label: tNow\('nav\.app\.view'\) \}\);/);
  assert.match(app, /else notify\(tNow\('chat\.bookmarks\.removed'\), null, 'info', \{ run: \(\) => window\.room\.bookmarkSet\(roomId, m\.id, true\)[^\n]*label: tNow\('chat\.msg\.sendUndo'\) \}\);/, '메뉴가 닫히면 해제된 것이 보이지 않아 알림');
  assert.doesNotMatch(src('dialogs/BookmarksDialog.jsx'), /chat\.bookmarks\.removed/, '목록에서는 줄이 사라져 조용히');
});

test('U-021: 접속 중 목록에서 사람을 누르면 그 사람의 이름·직함을 프로필 창에 함께 넘겨요', () => {
  const rail = src('components/Rail.jsx');
  assert.match(rail, /openProfile\(\{ userId: id, person: u \? \{ name: u\.name, title: u\.title, email: u\.email, statusText: u\.statusText \} : null \}\)/);
  assert.match(rail, /usersRef\.current = list;/);
});

test('U-022: 막대 말풍선은 오른쪽, 가입 신청 이름에 수, 읽어 주는 이름에 수는 한 번만', async () => {
  const { tipPlace } = await import('../src/lib/tip.js');
  const anchor = { left: 20, right: 60, top: 100, bottom: 140 };
  assert.deepEqual(tipPlace(anchor, { width: 80, height: 30 }, { width: 1000, height: 800 }, 6, 8, 'right'), { left: 66, top: 105, above: false });
  assert.deepEqual(tipPlace(anchor, { width: 80, height: 30 }, { width: 1000, height: 800 }), { left: 20, top: 146, above: false }, '기본은 아래 그대로');
  assert.equal(tipPlace({ left: 900, right: 990, top: 100, bottom: 140 }, { width: 80, height: 30 }, { width: 1000, height: 800 }, 6, 8, 'right').top, 146, '오른쪽에 자리가 없으면 아래로');
  const rail = src('components/Rail.jsx');
  assert.match(rail, /<Tip text=\{label\} kbd=\{shortcut\} side="right" className="rail-tip dock-item">/);
  assert.match(rail, /const named = badge > 0 && !counted \?/);
  assert.match(rail, /<RailButton label=\{label\} counted badge=\{count\} className="rail-attn"/);
  assert.match(rail, /<RailButton label=\{count == null \? t\('nav\.rail\.onlineMenu'\) : t\('nav\.rail\.online', \{ n: count \}\)\} counted badge=\{count \?\? 0\}/);
  assert.match(src('../core/i18n/ko/nav.mjs'), /approvalsLabel: '가입 신청 \{n\}',/);
});

test('U-023: 내 메뉴에 내 프로필, 화면 모양은 다시 막대 단추로(r2: 내 메뉴에는 화면 모양 없음)', () => {
  const rail = src('components/Rail.jsx');
  assert.match(rail, /function ThemeButton/);
  assert.match(rail, /'theme', 'me'/);
  assert.match(rail, /t\('nav\.rail\.myProfile'\)/);
  assert.doesNotMatch(rail, /nav\.rail\.look|lookOpen|mi-chev/);
  assert.doesNotMatch(src('App.jsx'), /onProfile=\{\(\) => setOverlay\(\{ type: 'settings', tab: 'account', focusProfile: true \}\)\}/);
});

test('U-024: ⌘K 는 채널이 없으면 없는 채널 이름이 든 예시 대신 처음 할 일(새 채널·에이전트 연결·설정 열기), 있으면 예시에 실제 채널 이름', () => {
  const pal = src('dialogs/SearchPalette.jsx');
  assert.match(pal, /const FIRST_ACTIONS = \['newRoom', 'connectAgent', 'settings'\];/);
  assert.match(pal, /const asks = askMode === 'on' \? \(query \? \[query\] : fresh \? \[\] : examples\(\)\) : \[\];/);
  assert.match(pal, /ex\[1\] = t\('nav\.search\.exRoom', \{ name: firstChannel\.title \}\);/);
  assert.match(pal, /FIRST_ACTIONS\.filter\(\(id\) => id !== 'connectAgent' \|\| askMode !== 'noagent'\)/, '에이전트 연결 줄이 이미 있으면 두 번 보이지 않게');
  assert.match(src('App.jsx'), /connectAgent: \(\) => setOverlay\(\{ type: 'settings', tab: 'ai' \}\),/);
});

test('U-026: 워크스페이스 메뉴는 이름 ⌄ 와 우클릭이 같고, 새 워크스페이스 하나(창 안에서 어디 아래), 나가기·삭제는 설정 창의 확인으로', () => {
  const sw = src('components/SpaceSwitcher.jsx');
  assert.match(sw, /onContextMenu=\{\(e\) => \{ e\.preventDefault\(\); setAnchor\(e\.currentTarget\); \}\}/);
  assert.doesNotMatch(sw, /createSub|subSpaceParent/);
  assert.equal((sw.match(/t\('nav\.space\.create'\)/g) || []).length, 1);
  const app = src('App.jsx');
  assert.match(app, /onLeave=\{\(\) => setOverlay\(\{ type: 'spaceSettings', spaceId: space\?\.id, ask: 'leave' \}\)\}/);
  assert.match(app, /initialAsk=\{overlay\.ask \|\| null\}/);
  assert.match(app, /parentId=\{overlay\.parentId\} pickParent/);
  const dlg = src('dialogs/SpaceDialogs.jsx');
  assert.match(dlg, /const \[ask, setAsk\] = useState\(initialAsk \? \{ type: initialAsk \} : null\);/);
  assert.match(dlg, /const parentChoices = pickParent \? newSpaceParents\(spaces, user\) : \[\];/);
});

test('시작 목록은 홈 맨 위 한 줄 카드(다 끝내기 전까지): 떠 있는 판 없이, 머리 줄을 누르면 카드 안에서 펼치고 접어요', () => {
  const app = src('App.jsx');
  assert.match(app, /const startListLeft = startListShown && \(setupMac\.list\.done\?\.length \|\| 0\) < START_COUNT;/);
  assert.match(app, /const startCard = setupResume && !approval \? \(\s*<ResumeCard [\s\S]{0,700}\) : startListLeft && !approval \? \(\s*<StartList done=\{setupMac\.list\.done\} folded=\{!!setupMac\.list\.folded\}/);
  assert.match(app, /start=\{startCard\} \/><\/ErrorBoundary>\}/);
  assert.doesNotMatch(app, /startPeek/);
  assert.equal((app.match(/<StartList /g) || []).length, 1);
  const board = src('components/HomeBoard.jsx');
  assert.ok(board.indexOf('{start}') < board.indexOf('<div className="board-stats">'), '숫자 카드 위');
  const ob = src('components/Onboarding.jsx') + src('components/OnboardingCards.jsx'); // 시작 목록 카드는 OnboardingCards.jsx(홈에서 바로 그려요)
  assert.match(ob, /<button type="button" className="ob-chtoggle" aria-expanded=\{!folded\} onClick=\{onFold\}>/);
  assert.doesNotMatch(ob, /ob-float|ob-chdone|ob-chbar/);
});

test('홈 줄 ⋯ 가 보일 때는 시각·안 읽은 수를 숨겨 그 위에 겹쳐 그리지 않아요', () => {
  assert.match(src('homeBoard.css'), /\.board-row-wrap:hover :is\(\.board-when, \.board-count\), \.board-row-wrap\.menu-open :is\(\.board-when, \.board-count\)[^{]*\{ visibility: hidden; \}/);
});

test('설정 화면의 당겨서 새로고침 표시는 머리(타일·제목·설명) 아래에 와요(실패는 안내 띠)', () => {
  const css = src('settingsPage.css');
  assert.match(css, /\.page\.settings :is\(\.set-body, \.set-pane\) > \.pull-refresh \{ order: 1; \}/);
  assert.match(css, /\.page\.settings :is\(\.set-body, \.set-pane\) > :not\(h2, \.set-sub, \.set-tile, \.pull-refresh\) \{ order: 2; \}/);
  assert.doesNotMatch(css, /pull-refresh-error/, '실패 줄은 앱 맨 위 안내 띠');
});

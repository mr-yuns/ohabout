// 2026-12 폰 개편(Claude·Codex 모바일 앱처럼 깔끔하게): 글자 단계·칩·시트·큰 제목 아래 한 줄(B0).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const css = read('../src/mobile.css');
const root = /:root \{([\s\S]*?)\n\}/.exec(css)[1];
const rem = (name) => Number(new RegExp(`--${name}: ([.0-9]+)rem;`).exec(root)?.[1]);

test('B0 글자 단계: 본문 16 · 보조 14 · 캡션 12(이보다 작은 글자 없음) · 큰 제목 30', () => {
  assert.equal(rem('fs-body'), 1);
  assert.equal(rem('fs-sub'), 0.875);
  assert.equal(rem('fs-caption'), 0.75);
  assert.equal(rem('fs-hero'), 1.875);
  for (const [, v] of root.matchAll(/--fs-[a-z0-9-]+: ([.0-9]+)rem;/g)) assert.ok(Number(v) >= 0.75, `${v}rem 은 12 보다 작아요`);
});

test('B0 칩: 거르기 칩 32(누르는 자리 44), 상태 칩은 24(--h-tag), 칩 줄은 상자 없이', () => {
  assert.match(root, /--h-chip: 32px;/);
  assert.match(root, /--h-tag: 24px;/);
  assert.match(css, /\.chat-chip \{[^}]*height: var\(--h-chip\);/);
  assert.match(css, /\.chat-chip::after \{ content: ''; position: absolute; inset: -6px -2px; \}/);
  assert.doesNotMatch(/\.chat-chips \{[^}]*\}/.exec(css)[0], /background|box-shadow/);
  assert.match(css, /\n\.chip \{[^}]*height: var\(--h-tag\);/);
});

test('B0 시트 한 모양: 줄 높이 48, ✕ 는 full 시트에서만 보임, 묶음 사이 가는 선', () => {
  const parts = read('../src/ui/parts.jsx');
  assert.match(parts, /export function Sheet\(\{ open, onClose, title, titleLead = null, children, head, onPull = null, replace = false, full = false \}\)/);
  // 2026-12 움직임 2차: 다 올라온 시트는 settled(움직임을 뗌, motion.css)
  assert.match(parts, /className=\{`sheet\$\{full \? ' full' : ''\}\$\{settled \? ' settled' : ''\}`\}/);
  assert.match(css, /\.sheet-item \{[^}]*min-height: max\(var\(--row-1\), var\(--tap\)\);/);
  assert.match(root, /--row-1: 48px; --row-2: 64px; --row-face: 68px;/);
  assert.match(css, /\.sheet-group \+ \.sheet-group \{/);
});

test('B0 큰 제목 아래 한 줄(sub)은 하나만', () => {
  const tab = read('../src/ui/tabParts.jsx');
  assert.match(tab, /export function BigTitle\(\{ title, sub = null \}\)/);
  assert.match(tab, /<div className="big-sub">\{sub\}<\/div>/);
  assert.match(css, /\.big-sub-btn \{[^}]*min-height: var\(--tap\);/);
});

test('B5 방 머리: 제목(누르면 정보) + 둘째 줄(구성원 · 단계) + ⋯, 단계 칩·봇 칩은 머리에 없음', () => {
  const room = read('../src/ui/RoomScreen.jsx');
  const head = room.slice(room.indexOf('<Header'), room.indexOf('<BotSetupSheet'));
  assert.doesNotMatch(head, /BotHeadChip|stage-chip/);
  assert.doesNotMatch(room, /className="btn sm room-chip stage-chip"/);
  assert.match(room, /\[t\('room\.members\.head', \{ n: roster\.lite \? roster\.total : snap\.members\?\.length \|\| 0 \}\), stageName\]\.filter\(Boolean\)\.join\(' · '\)/);
  assert.match(room, /stage=\{stageNow \? \{ name: stageName, open: \(\) => setStageOpen\(true\) \} : null\}/);
  assert.doesNotMatch(room.slice(room.indexOf("title={t('room.dlg.stages')}")), /room\.dlg\.settingsTitle/, '단계 시트의 채널 설정 줄은 정보 화면에 있어 뺐어요');
  assert.match(read('../src/ui/RoomDetails.jsx'), /title=\{t\('room\.dlg\.stages'\)\} value=\{stage\.name\}/);
});

test('B5 대화 칸은 상자 없이, 판정 카드는 세 단추 + [메모 남기기], 내 글 고치기는 입력칸 자리에서', () => {
  const room = read('../src/ui/room.css');
  assert.match(room, /\.room-screen > \.msg-area \{ margin: 0; \}/);
  assert.doesNotMatch(/\.room-screen > \.msg-area \{[^}]*\}/.exec(room)[0], /background|border/);
  const msg = read('../src/ui/Message.jsx');
  assert.doesNotMatch(msg, /decide-lead|mobile\.message\.waitMine/);
  assert.match(msg, /\{noting \? <textarea className="decide-note"/);
  const screen = read('../src/ui/RoomScreen.jsx');
  assert.match(screen, /\{messageChange && !pick \? \(\n\s*<MobileMessageEdit /);
  assert.match(screen, /<div style=\{\{ display: pick \|\| messageChange \? 'none' : 'contents' \}\}>/);
  assert.match(read('../src/ui/MobileMessageEdit.jsx'), /<div className="composer composer-edit">/);
  assert.doesNotMatch(screen, /<LoadFailed \/>/, '방을 못 읽으면 앱 위 안내 띠 + 당기기만');
});

test('B5 길게 누르기 시트: 미리보기 상자 없이 반응 줄 → 아이콘 단추 셋 → 나머지 줄, 인용 답장은 밀기(화면 읽기용 숨은 줄)', () => {
  const screen = read('../src/ui/RoomScreen.jsx');
  assert.match(screen, /const MSG_QUICK = \['thread', 'copy', 'askBot'\];/);
  assert.doesNotMatch(screen, /className="sheet-msg"/);
  assert.match(screen, /\{quote \? <span className="sr-only"><button type="button" onClick=\{\(\) => run\('reply'\)\}>/);
  const bar = screen.indexOf('className="react-bar"'), quick = screen.indexOf('className="msg-quick"'), rest = screen.indexOf('{rest.map(');
  assert.ok(bar > 0 && bar < quick && quick < rest);
});

test('B2 탭 머리: 종은 홈에만, 워크스페이스 고르개는 홈 큰 제목 아래 한 줄, 홈 찾기는 머리 🔍', () => {
  const home = read('../src/ui/Home.jsx');
  assert.match(home, /<BigHead title=\{t\('nav\.lists\.home'\)\} right=\{<><IconButton icon="Search" label=\{t\('mobile\.search\.placeholder'\)\} onClick=\{\(\) => setSearching\(true\)\} \/><NoticeBell c=\{c\} \/><\/>\} \/>/);
  // 같은 줄 오른쪽에 현재 접속자(OnlineLine, 지금 워크스페이스 기준)
  assert.match(home, /<BigTitle title=\{t\('nav\.lists\.home'\)\} sub=\{<><SpaceSwitcher c=\{c\} \/><OnlineLine c=\{c\} active=\{active\} pullRef=\{onlinePull\} \/><\/>\} \/>/);
  assert.doesNotMatch(home, /className="m-find"/);
  for (const f of ['Chats.jsx', 'HomeAi.jsx', 'Tabs.jsx', 'BrowseChannels.jsx']) {
    const src = read(`../src/ui/${f}`);
    assert.doesNotMatch(src, /<NoticeBell|SpaceSwitch|bell=/, f);
  }
  assert.doesNotMatch(read('../src/ui/BrowseChannels.jsx'), /room\.browse\.workspace|<select/);
  assert.match(read('../src/ui/Workspace.jsx'), /<button type="button" className="big-sub-btn" aria-haspopup="dialog"/);
});

test('B3 폰 홈(D3): 숫자 카드는 이름·숫자만, 채널 · DM · 에이전트 섹션, 안 읽은 것·서비스 봇 섹션 없음, 내 메모는 맨 아래 한 줄 → 메모 화면', () => {
  const home = read('../src/ui/Home.jsx');
  assert.doesNotMatch(home, /HOME_ORDER|HomeSvcSection|<HomeMemo|import HomeMemo|t\('nav\.home\.unread'\)/);
  assert.doesNotMatch(home, /home-stat-c[^\n]*<Icon\.Right/, '카드에 › 없음');
  assert.match(home, /<NavRow icon="Edit" tone="t4" title=\{t\('home\.memo\.title'\)\} onClick=\{\(\) => c\.go\('memos'\)\} \/>/);
  assert.match(read('../src/ui/routes.jsx'), /memos: \(p, c\) => <MemoScreen c=\{c\} \/>/);
  const homeCss = read('../src/ui/home.css');
  assert.doesNotMatch(homeCss, /home-stat-two|\.home-stat-c > span|\.home-stat-c small svg/);
});

test('B4 목록 줄: 그룹 칩 [×]·목록 아래 전체 보기 줄 없음, 새 채널은 두 단계, 프로필은 동그란 아이콘 단추', () => {
  const groups = read('../src/ui/ChatGroups.jsx');
  assert.doesNotMatch(groups, /chat-chip-x|onClear/);
  assert.doesNotMatch(read('../src/ui/Chats.jsx'), /group-all-row/);
  const pick = read('../src/ui/PeoplePick.jsx');
  assert.match(pick, /if \(step === 'people'\) \{/);
  assert.match(pick, /onClick=\{\(\) => \{ haptic\('tap'\); setStep\('details'\); \}\}>\{t\('onboarding\.next'\)\}<\/button>/);
  assert.match(pick, /<div className="screen" data-step-back>\s*<Header title=\{t\('nav\.newChannel'\)\} onBack=\{\(\) => setStep\('people'\)\} \/>/);
  // ② 단계: 이름 칸 + 접힌 설정 더 보기 안에 공개 범위·방식
  const second = pick.slice(pick.indexOf('data-step-back>'));
  assert.ok(second.indexOf('room.dlg.channelName') < second.indexOf('<details className="more-settings">'));
  assert.ok(second.indexOf('<details className="more-settings">') < second.indexOf("t('room.dlg.visibility')"));
  assert.match(read('../src/ui/MobileApp.jsx'), /document\.querySelectorAll\('\.screen\[data-step-back\] \.bar-back'\)/);
  const profile = read('../src/ui/Profile.jsx');
  assert.match(profile, /\{inThatDm \? null : <Busy className="pf-act"/);
  assert.doesNotMatch(profile, /pf-go|pf-fav/);
});

test('B6b 채널 설정: 줄 목록 → 작은 화면, 저장 규칙 하나(머리 [저장] · 스위치는 바로), 입장 인사·매크로는 화면 하나', () => {
  const src = read('../src/ui/RoomSettings.jsx');
  const parts = read('../src/ui/parts.jsx');
  // 작은 화면은 FormScreen 하나: 머리 오른쪽 [저장], 고친 것이 있으면 뒤로 갈 때 버릴지 묻기, 볼 수만 있으면 [저장] 없음
  assert.match(parts, /export function FormScreen\(/);
  assert.match(parts, /right=\{readOnly \? null : <Busy className="btn text bar-save" disabled=\{!edited \|\| blocked\} onClick=\{save\}>/);
  assert.match(parts, /onBack=\{\(\) => \(edited && !readOnly \? setLeaveAsk\(true\) : onClose\(\)\)\}/);
  for (const page of ['NamePage', 'VisibilityPage', 'StagesPage', 'GuidePage']) assert.match(src, new RegExp(`function ${page}\\([^)]*\\) \\{[\\s\\S]*?<FormScreen `), page);
  assert.match(src, /const PAGES = \{ name: NamePage, visibility: VisibilityPage, stages: StagesPage, guide: GuidePage \};/);
  // 첫 화면: 줄 목록(긴 양식·화면 아래 [저장]·범위 설명 없음)
  assert.doesNotMatch(src, /dock-action|dock-hint|<RoomBotSection/);
  for (const row of ["go\\('name'\\)", "go\\('visibility'\\)", "go\\('stages'\\)", "go\\('guide'\\)", "go\\('bot'\\)"]) assert.match(src, new RegExp(`<NavRow [^>]*onClick=\\{\\(\\) => ${row}\\} />`), row);
  // 스위치는 바로 저장(그 값만 보내고 실패하면 되돌림)
  assert.match(src, /await c\.room\.api\('PATCH', `\/api\/rooms\/\$\{roomId\}`, \{ \[key\]: value \}\);/);
  assert.match(src, /setOn\(\(s\) => \(\{ \.\.\.s, \[key\]: !value \}\)\)/);
  // 입장 인사·매크로: 글은 머리 [저장] 하나(칸마다 [저장] 없음), "바로 저장돼요" 표시 없음
  const bot = read('../src/ui/RoomBotSettings.jsx');
  assert.match(bot, /<FormScreen open=\{open\} title=\{t\('room\.bot\.title'\)\} readOnly=\{!canEdit\} edited=\{edited\} onSave=\{save\} onClose=\{onClose\}>/);
  assert.doesNotMatch(bot, /function BotName|rs-bot-foot|rs-auto/);
  assert.equal((bot.match(/t\('common\.save'\)/g) || []).length, 1, '매크로 시트의 [저장] 하나만');
  assert.doesNotMatch(read('../src/ui/roomSettings.css'), /\.rs-auto|\.rs-consent|\.rs-bot-foot/);
});

test('B7 에이전트 탭: 큰 제목 + Mac 한 줄(시트에 한도) + 연필 · 거르기 아이콘, 칩 줄·한도 줄·가운데 상자 없음', async () => {
  const home = read('../src/ui/HomeAi.jsx');
  assert.match(home, /<BigTitle title=\{t\('nav\.lists\.agent'\)\} sub=\{<MacLine /);
  assert.match(home, /<IconButton icon="Filter" label=\{t\('mobile\.aiHome\.viewTitle'\)\}/);
  assert.doesNotMatch(home, /MacChip|MacConnection|LimitStrip|task-filters|className="task-sort"|starter|Icon\.Plus/);
  // 거르기 시트: 에이전트 · 정렬, 줄마다 설명 없음
  const sheet = home.slice(home.indexOf('<Sheet open={viewOpen}'), home.indexOf('</Sheet>', home.indexOf('<Sheet open={viewOpen}')));
  assert.doesNotMatch(sheet, /Hint/);
  // 새 작업: 화면을 채우는 입력 + 칩 줄
  assert.match(home, /<Sheet full open=\{open\}/);
  assert.match(home, /className="task-picks"/);
  const parts = read('../src/ui/AiParts.jsx');
  assert.doesNotMatch(parts, /function MacEmpty|function MacChip|useLongPress/);
  // 작업 ⋯: 읽음·고정·보관은 목록에만
  const { taskScreenItems } = await import('../src/ui/rowActions.js');
  const ids = taskScreenItems({ key: 'claude:k1', ai: 'claude', name: 'x', unread: 1 }).filter((x) => !x.sep).map((x) => x.id);
  assert.ok(ids.length > 0);
  for (const id of ['read', 'pin', 'archive']) assert.ok(!ids.includes(id), id);
  // 변경 사항: 범위는 고르개 하나, 설명 줄 없음
  const review = read('../src/ui/Review.jsx');
  assert.doesNotMatch(review, /readOnlyPhone|tapHint|rv-seg/);
});

test('B9 찾기·알림·작업 공간 시트·답 동작: 최근 검색 먼저, 칩은 글을 친 뒤, 승인 한 줄 + 시간 순 한 목록, 숫자·설명 없는 워크스페이스 줄', () => {
  const search = read('../src/ui/Search.jsx');
  assert.ok(search.indexOf('<RecentSearches') < search.indexOf('{note ? ('), '최근 검색이 안내 줄보다 위');
  assert.match(search, /const showFilters = state === 'on' && \(!!query \|\| filtered\);/);
  assert.doesNotMatch(search, /askExamples|nav\.search\.actions/);
  const act = read('../src/ui/Activity.jsx');
  assert.match(act, /\]\.sort\(\(a, b\) => b\.at - a\.at\);/);
  assert.doesNotMatch(act, /TurnEntry|mobile\.activity\.(threads|agents|approvalsFooter)/);
  const ws = read('../src/ui/Workspace.jsx');
  assert.doesNotMatch(ws, /ws-count|allSub|memberCount/);
  const ask = read('../src/ui/Ask.jsx');
  assert.match(ask, /<IconButton icon="Share" size=\{20\} label=\{shareLabel\('channel', t\)\}/);
  assert.match(ask, /<IconButton icon="Bot" size=\{20\} label=\{t\('ai\.ask\.toTask'\)\}/);
  // 대화를 못 읽으면 본문 상자 대신 앱 맨 위 안내 띠
  const parts = read('../src/ui/AiParts.jsx');
  assert.match(parts, /useScreenFail\(s\.problem && !offline \? s\.problem : '', s\.load\);/);
  assert.doesNotMatch(parts, /<ErrorState/);
});

test('B9 로그인: 칸은 카드 없이 화면 폭, 서버에 닿지 못하면 맨 위 안내 띠(↻), 저장한 계정은 밀어서 빼기', () => {
  const src = read('../src/ui/Auth.jsx');
  const css = read('../src/ui/authm.css');
  assert.doesNotMatch(src, /as="form"/);
  assert.doesNotMatch(css, /\.m-card\.form|\.m-card \.hint|\.m-savedx|\.m-retry/);
  // 서버에 닿지 못함: 칸 아래 빨간 줄·[다시 시도] 대신 앱 안과 같은 띠(AppNotice) + ↻ 는 지금 칸 값으로 다시 보내기
  assert.match(src, /<Scr notice=\{far \? <AppNotice notice=\{\{ kind: 'conn', tone: 'warn', text: far\.text \}\} onRefresh=\{far\.retry\} icon=\{<Icon\.Refresh size=\{16\} \/>\} \/> : null\}>/);
  assert.match(src, /onFar\(unreachable \? \{ text: errorText\(err\), retry: \(\) => again\.current\(\{ preventDefault\(\) \{\} \}\) \} : null\);/);
  assert.doesNotMatch(src, /setRetry|onRetry=\{retry/);
  assert.match(src, /function Err\(\{ children, id \}\)/);
  assert.match(css, /\.m-auth > \.app-notice \{[^}]*min-height: calc\(40px \+ var\(--top\)\);/);
  // 저장한 계정: › · × 없이, 줄 누르기 = 그 계정으로, 왼쪽 밀기(가득 밀기도) = 빼기 묻기
  assert.match(src, /const FORGET = \[\{ id: 'forget', icon: 'Trash', tone: 'neutral', label: 'mobile\.auth\.forget' \}\];/);
  assert.match(src, /<SwipeRow key=\{a\.key\} id=\{`account:\$\{a\.key\}`\} className="m-savedrow saved-account" trail=\{FORGET\} onAct=\{\(\) => setForgetting\(a\)\}/);
  assert.doesNotMatch(src, /m-savedx|className="chev"/);
});

test('AI 답마다 작은 복사 아이콘(소유자 결정): 에이전트 대화의 모든 답, AI에게 묻기의 모든 답(공유·작업 아이콘은 그 옆 그대로)', () => {
  const parts = read('../src/ui/AiParts.jsx');
  assert.match(parts, /const copyRow = \(text\) => \(text \? <div className="ai-actions"><IconButton icon="Copy" size=\{18\} label=\{t\('ai\.task\.copy'\)\}/);
  assert.equal((parts.match(/\{copyRow\(e\.(text|said)\)\}/g) || []).length, 2, '답 카드와 멈춘 답 카드');
  assert.doesNotMatch(parts, /lastReply/);
  const ask = read('../src/ui/Ask.jsx');
  assert.match(ask, /<IconButton icon="Copy" size=\{20\} label=\{t\('ai\.task\.copy'\)\} onClick=\{\(\) => onCopy\(turn\)\} \/>\n\s*<IconButton icon="Share"/);
});

test('워크스페이스 줄(소유자 결정): 안 읽은 것이 있으면 작은 점 하나, 수는 없음', () => {
  const ws = read('../src/ui/Workspace.jsx');
  assert.match(ws, /\{n > 0 \? <NewDot className="ws-dot" \/> : null\}/);
  assert.doesNotMatch(ws, /ws-count|n > 99/);
});

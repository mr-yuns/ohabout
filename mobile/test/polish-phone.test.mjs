// 폰 상용 출시 전 다듬기(2026-12-12 점검 PX-xxx·B-xxx): 뒤로 단추·직접 답하기·실패 알림·알림 자리·설정 묶음·누르는 칸 크기 등을 지켜요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readAllAlerts, readAllNotice } from '@app/lib/readAlerts.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const css = () => [read('src/mobile.css'), ...['room', 'home', 'tasks', 'review', 'svcMessage', 'reportsBlocks', 'ladder', 'games', 'marble', 'settingsm', 'settingsFinal', 'conversations', 'activity', 'search', 'roomDetails', 'authm', 'setupm', 'ask', 'workspaceSheet', 'chatsFidelity', 'peoplePickFinal', 'settingsAccount', 'motion', 'entry'].map((n) => read(`src/ui/${n}.css`))].join('\n');

test('PX-001 안드로이드 뒤로 단추: 사진·파일 보기 닫기 단추에 data-close, 없으면 Escape 로 닫음', async () => {
  assert.match(read('src/ui/FileViewer.jsx'), /<IconButton icon="Close" label=\{t\('common\.close'\)\} close onClick=\{onClose\} \/>/);
  assert.match(read('src/ui/ImageViewer.jsx'), /className="iv-close" close onClick=\{close\}/);
  assert.match(read('src/ui/parts.jsx'), /data-close=\{close \|\| undefined\}/);
  assert.match(read('src/ui/MobileApp.jsx'), /if \(modal\) \{ closeModal\(modal\); return; \}/);
  const { closeModal } = await import('../src/ui/backTargets.js');
  let clicked = 0;
  assert.equal(closeModal({ querySelector: () => ({ click: () => { clicked++; } }) }), 'button');
  assert.equal(clicked, 1);
  const sent = [];
  globalThis.KeyboardEvent ??= class { constructor(type, o) { this.type = type; Object.assign(this, o); } };
  assert.equal(closeModal({ querySelector: () => null, dispatchEvent: (e) => sent.push(e.key) }), 'escape');
  assert.deepEqual(sent, ['Escape']);
});

test('PX-002 스레드 안 [직접 답하기]는 입력칸에 초점(빈 함수가 아님)', () => {
  const src = read('src/ui/RoomScreen.jsx');
  assert.match(src, /if \(threadId && String\(x\.id\) === String\(threadId\)\) setFocusTick\(\(n\) => n \+ 1\);/);
  assert.match(src, /autoFocus=\{focusTick\}/);
});

test('PX-003 실패 알림은 bad 톤 하나(error 로 불러도 빨강·경고 아이콘)', () => {
  for (const f of ['RoomScreen', 'Message', 'Me', 'BotMemory']) assert.doesNotMatch(read(`src/ui/${f}.jsx`), /toast\??\.?\([^)]*\), 'error'\)/, f);
  assert.match(read('src/ui/parts.jsx'), /tone: tone === 'error' \? 'bad' : tone/);
});

test('PX-004 알림 줄은 위쪽 머리줄을 덮지 않게 그 아래 가운데에 떠요(2026-12-15 소유자 결정: 아래 대신 가운데 위, Mac 과 같은 모양)', () => {
  const css = read('src/mobile.css');
  assert.match(css, /--toast-top: calc\(var\(--top\) \+ var\(--note-h\) \+ var\(--bar-row\) \+ var\(--sp-2\)\);/, '상태 막대·안내 띠·머리줄 아래');
  const rule = /\n\.toast \{[^}]*\}/.exec(css)[0];
  assert.doesNotMatch(rule, /bottom:|top:/, '자리는 @app/ui/toast.css 한 곳');
  assert.match(read('../app/src/ui/toast.css'), /top: var\(--toast-top, 62px\); bottom: auto;/);
});

test('PX-005 설정 › 에이전트 연결은 설정 공통 묶음(Section) 안 줄', () => {
  const page = read('src/ui/AgentConnections.jsx');
  assert.equal((page.match(/<Section className="agent-conn-sec"/g) || []).length, 1);
  assert.match(read('src/mobile.css'), /\.section-body > \.agent-conn-row \{[^}]*padding: 8px 16px; \}/);
});

test('B-004·PR-08 보관한 채널: 미리 받아 0개면 줄을 숨기고, 실패하면 펼친 자리에 한 줄', () => {
  const src = read('src/ui/Chats.jsx');
  assert.match(src, /\.then\(\(r\) => setArchived\(r\.rooms \|\| \[\]\), \(\) => setArchived\('failed'\)\)/);
  assert.match(src, /joined\.length && \(archived === 'failed' \|\| archivedShown\?\.length\)/);
  assert.match(src, /<Fold open=\{archivedOpen\}>\s*\{archived === 'failed' && archivedOpen \? <FailRow beside=\{!!archivedShown\?\.length\} onRetry=\{loadArchived\} \/> : null\}/, '누르면 다시 받는 한 줄');
  assert.doesNotMatch(src, /setArchived\(null\)/, '다시 받는 동안 줄이 사라지지 않음');
  assert.doesNotMatch(src, /catch\(\(\) => setArchived\(\[\]\)\)/, '실패를 빈 목록으로 삼키지 않음');
});

test('B-005·B-006·B-007 저장 계정 빼기는 묻고, 작업 공간 알림·연결 안 됨 로그아웃 실패는 알림 줄', () => {
  const auth = read('src/ui/Auth.jsx');
  assert.match(auth, /setForgetting\(a\)/);
  assert.match(auth, /auth\.saved\.removeAsk/);
  const ws = read('src/ui/WorkspaceScreen.jsx');
  assert.doesNotMatch(ws, /catch \{ \/\* 다음에 다시 보임 \*\/ \}/);
  assert.match(ws, /remote\.ws\.noticeClose\(roomId\) : remote\.ws\.memoryOk\(roomId, mark\)\);[\s\S]{0,170}\n\s*else setOpen\(false\);[\s\S]{0,60}catch \(e\) \{ toast\?\.\(errorText\(e\), 'bad'\); \}/, '실패하면 시트를 닫지 않고 까닭을 알림');
  // 연결 안 됨 화면의 [로그아웃]은 확인 시트를 거치고(저장한 정보를 지우므로), 실패하면 알림 줄
  assert.match(read('src/ui/MobileApp.jsx'), /onLogout=\{\(\) => room\.logout\(\)\.then\(\(\) => setPhase\('auth'\)\)\} onError=\{\(e\) => toast\(errorText\(e\), 'bad'\)\}/);
  assert.match(auth, /onError=\{\(e\) => \{ setAskOut\(false\); onError\?\.\(e\); \}\}/);
});

test('PX-012 작은 누르는 칸은 44pt(보이는 크기는 두고 ::after 로 넓힘)', () => {
  const all = css();
  for (const sel of ['.chat-chip', '.picked-chip', '.who-btn', '.toast-action', '.inline-error .link-btn', '.ap-more', '.game-fair']) {
    assert.ok(all.includes(`${sel},`) || all.includes(`${sel})`), sel);
  }
  assert.match(all, /width: max\(100%, 44px\); height: max\(100%, 44px\)/);
  assert.match(all, /\.seg button, \.ai-todo-head, \.mac-row \{ min-height: var\(--tap\); \}/);
  for (const [f, re] of [['home', /memo-save \{[^}]*min-height: 36px/], ['room', /bot-line \.btn\.sm \{[^}]*min-height: 32px/], ['room', /handoff-actions \.btn\.sm \{ min-height: 34px/], ['tasks', /task-mac \.mac-chip \{ min-height: 36px/], ['review', /rv-line \{[^}]*1\.8rem/], ['reportsBlocks', /rep-open \{[^}]*30px/], ['ladder', /min-height: 32px/], ['games', /game-person \{ min-height: 36px/]]) {
    assert.doesNotMatch(read(`src/ui/${f}.css`), re, f);
  }
});

test('PX-008 접힌 머리줄은 불투명 판(뒤 글이 제목과 겹치지 않게, 흰 바탕에서 비치지 않게)', () => {
  const m = read('src/mobile.css');
  // 2026-12 움직임 2차: 판은 머리줄 뒤 한 겹(::before)에 두고 스크롤한 만큼(--collapse) 짙어져요. 다 접히면 같은 불투명 판.
  assert.match(m, /\.tab-top::before \{ [^}]*background: var\(--glass-strong-solid\); border-bottom: \.5px solid var\(--sep\); opacity: var\(--collapse\);/);
  assert.doesNotMatch(m, /\.tab-top\.collapsed \{ background: var\(--bar-bg-grouped\); \}/);
});

test('PX-013 설정 하위 화면: 첫 화면 묶음 머리글, 빈 상태 한 모양, 신고·차단 좌우 16', () => {
  const me = read('src/ui/Me.jsx');
  // 봇과 에이전트 묶음 맨 위는 Mac 연결(흐름 2.9: Mac 이 없어도 늘 보임), 그다음 내 봇
  assert.match(me, /<Section title=\{t\('settings\.group\.agents'\)\}>\s*<NavRow icon="Laptop"[^\n]*onGo\('settings\.mac'\)\} \/>\s*<NavRow icon="Bot"/);
  assert.match(me, /\{company \|\| user\.isAdmin \? <Section title=\{t\('settings\.group\.admin'\)\}>\s*\{\/\*[^\n]*\*\/\}\s*<NavRow icon="Building"/);
  assert.doesNotMatch(me, /<Empty /);
  const rb = read('src/ui/ReportsBlocks.jsx');
  assert.doesNotMatch(rb, /<Empty /);
  assert.equal((rb.match(/<p className="section-empty">/g) || []).length, 2);
  assert.match(read('src/ui/reportsBlocks.css'), /\.reports-wrap \{[^}]*padding-left: 0; padding-right: 0;/);
});

test('PX-014·PX-015·PX-016·PX-018: 한도 이름 열 고정, 채널 정보 머리글은 카드 밖·설명은 접기, 글자 단추 색, 안내 카드 간격', () => {
  // 에이전트 탭의 한도 줄은 뺐어요(B7: 큰 제목 아래 Mac 줄의 시트에서 봐요)
  assert.doesNotMatch(read('src/ui/tasks.css'), /limit-strip/);
  // 봇 줄과 그 설명 접기는 채널 정보에서 머리글의 내 봇 시트로 옮겼어요(2026-12-13, ui/BotSetup.jsx). 시트의 긴 설명은 줄 아래 작은 글·부르기 시트 안 설명.
  const rd = read('src/ui/RoomDetails.jsx');
  assert.doesNotMatch(rd, /HelpFold|mobile\.details\.botHelp/);
  assert.doesNotMatch(read('src/ui/roomDetails.css'), /\.room-details-bot\b/);
  assert.match(read('src/ui/search.css'), /\.room-find \.ms-cancel \{ color: var\(--ink\); \}/);
  // 신고 카드는 파란 '자세히' 글 대신 카드 전체 누르기(꺾쇠만, B8)
  assert.doesNotMatch(read('src/ui/reportsBlocks.css'), /\.rep-open\b/);
});

test('PX-017 묻기 안내는 펼침, PX-019 찾기 결과 얼굴은 프로필 색·봇 얼굴', () => {
  const ask = read('src/ui/Ask.jsx');
  assert.match(ask, /<HelpFold className="ak-more"[\s\S]{0,100}ai\.ask\.noticeMore/);
  const s = read('src/ui/Search.jsx');
  assert.match(s, /<Avatar id=\{h\.authorId \|\| 0\} name=\{h\.authorName\} tone=\{h\.authorIsAi \? undefined : toneOfPerson\(h\)\} ai=\{!!h\.authorIsAi\}/);
});

test('PX-021·PX-022·PX-025: 미리보기 줄바꿈, 알림 승인 묶음 이름, 반응 이름 번역', async () => {
  assert.match(read('src/mobile.css'), /\.room-preview \{ word-break: keep-all; \}/);
  assert.match(read('src/ui/Search.jsx'), /plainPreview\(h\.preview\)\.replace\(\/\\s\+\/g, ' '\)/);
  const act = read('src/ui/Activity.jsx');
  // 알림 화면의 승인은 한 줄 요약(B9): 배지·홈 카드와 같은 수와 말 + 첫 요청의 내용, 누르면 목록(하나면 그 승인 시트)
  assert.match(act, /<span className="note-title">\{t\('mobile\.approvals\.waitTasks', \{ n: waitingTotal\(approvalRows\) \}\)\}<\/span>/);
  assert.match(act, /if \(approvalRows\.length === 1\) approvals\.open\(approvalRows\[0\]\.id\); else c\.go\('approvals'\);/);
  assert.match(act, /<PlatformIcon id=\{approvalRows\[0\]\.ai\}/, 'D12: 요약 줄에도 플랫폼 아이콘');
  const { createI18n } = await import('../../app/core/i18n/index.mjs');
  const ko = createI18n('ko').t; const en = createI18n('en').t;
  assert.equal(ko('mobile.approvals.waitTasks', { n: 2 }), '답을 기다리는 작업 2개');
  const room = read('src/ui/RoomScreen.jsx');
  assert.doesNotMatch(room, /EMOJI_NAMES/, '한국어 검색어 표를 화면 읽기 이름으로 쓰지 않음');
  for (const id of ['thumbsUp', 'check', 'eyes', 'pray', 'heart', 'smile', 'party', 'thinking']) assert.doesNotMatch(en(`mobile.room.quickEmoji.${id}`), /[가-힣]/, id);
});

test('PX-050·PX-037 머리 ⋯ 의 나에게 온 질문: 판정도 셈, 여는 화면의 제목이 같은 말', async () => {
  const root = read('src/ui/ListRoot.jsx');
  assert.match(root, /const asked = \(c\.turn\?\.list\?\.decisions\?\.length \|\| 0\) \+ \(c\.turn\?\.list\?\.questions\?\.length \|\| 0\);/);
  assert.match(root, /label: 'home\.board\.cardAsk', n: asked \|\| undefined, run: \(\) => c\.go\('questions'\)/);
  const notices = read('src/ui/Notices.jsx');
  assert.match(notices, /question: \{ title: 'home\.board\.cardAsk'/);
  assert.match(notices, /const items = question \? \[\.\.\.c\.turn\.list\.decisions\.map\(\(x\) => \(\{ \.\.\.x, needsDecision: true \}\)\), \.\.\.c\.turn\.list\.questions\] : c\.turn\.list\.decisions;/, '여는 목록도 판정과 질문을 함께');
  const { createI18n } = await import('../../app/core/i18n/index.mjs');
  assert.equal(createI18n('en').t('home.board.cardWait'), 'Waiting on you');
});

test('P2 다듬기: 고정 색·화면 분절·안전 실행 상태·저장 까닭·띄어쓰기·생각 줄·승인 대기·아바타·가입 단계·돌아가기·새 채널·프로필', async () => {
  const { createI18n } = await import('../../app/core/i18n/index.mjs');
  const ko = createI18n('ko').t;
  assert.doesNotMatch(read('src/ui/svcMessage.css'), /rgba\(/, 'PX-031 서비스 봇 글 고정 색 없음');
  assert.doesNotMatch(read('src/ui/setupm.css'), /#e9e8e3|#1f1f1d|#3a3935|conic-gradient/, 'PX-031·PX-048 처음 설정 미리보기·무지개는 한 벌 변수');
  assert.match(read('src/ui/setupm.css'), /\.m-modes \.m-pv \{[^}]*inset 0 0 0 1px var\(--line-strong\)/);
  assert.equal((read('src/ui/Me.jsx').match(/<Section className="seg-section"/g) || []).length, 4, 'PX-034: 밝기·글자 크기·사진 화질·색 입히기(보기 방식은 설정 › 에이전트)');
  const me = read('src/ui/Me.jsx');
  assert.match(me, /const ISO_TONE = \{ ok: 'ok', stale: 'warn', failed: 'bad' \};/, 'PX-035');
  assert.match(me, /t\('settings\.isolation\.missingN'/, '설치하지 않은 에이전트는 한 줄로 접어요');
  assert.equal((me.match(/className="page-actions-hint"/g) || []).length, 0, 'PX-036 → B8: 바꾼 것이 없으면 단추만 흐리게(까닭 줄 없음)');
  assert.match(read('src/ui/AiSteps.jsx'), /think-title">\{`· \$\{p\.title\}`\}/, 'PX-039');
  const auth = read('src/ui/Auth.jsx');
  assert.doesNotMatch(read('src/ui/authm.css'), /\.m-center \.m-person \.avatar \{[^}]*var\(--r-card\)/, 'PX-041');
  assert.match(auth, /const total = needCode (\|\| step === 2 )?\? 2 : 1;/, 'PX-042 · U-066 가입은 정보 → 코드 두 단계');
  assert.doesNotMatch(auth, /m-coderow">[\s\S]{0,300}auth\.changeEmail[\s\S]{0,40}<\/div>/, 'PX-043 이메일 바꾸기는 카드 밖');
  assert.match(auth, /addingBack \? t\('nav\.rail\.addAccount'\)/, 'PX-046');
  assert.doesNotMatch(read('src/mobile.css'), /\.pick-li \{[^}]*border-bottom/, 'PX-045');
  assert.match(read('src/ui/Profile.jsx'), /<Section className="pf-danger">\s*\{person\.kick \? [^\n]*\n\s*\{canReport \? <NavRow danger chevron=\{false\} title=\{t\('account\.profileCard\.report'\)\}/, 'DP-37: 신고는 위 동그란 단추가 아니라 맨 아래 빨간 줄');
  assert.doesNotMatch(read('src/ui/WorkspaceScreen.jsx'), /macOffTitle/, 'PX-051 → U-123: Mac 꺼짐은 위 띠 하나와 흐린 입력칸으로만');
});

test('PR-01·PR-10 채널 정보 시트: 북마크 줄, 채널·다이렉트 메시지 나가기(Mac 과 같은 요청·확인 글)', async () => {
  const src = read('src/ui/RoomDetails.jsx');
  assert.match(src, /<NavRow key="bookmarks" title=\{t\('chat\.bookmarks\.title'\)\} onClick=\{onBookmarks\} \/>/);
  assert.match(src, /onBookmarks=\{onBookmarks && info \? \(\) => onBookmarks\(roomId\) : null\}/);
  assert.match(src, /`\/api\/rooms\/\$\{roomId\}\/\$\{exit === 'leaveDm' \? 'clear' : 'leave'\}`/);
  assert.match(src, /leaveRoomAsk\(info\?\.title/);
  assert.match(src, /exit === 'leave' \|\| exit === 'leaveDm'/, '혼자 남은 채널(삭제)은 Mac 에서');
  assert.match(read('src/ui/routes.jsx'), /onLeft=\{\(\) => c\.closeRoom\(p\.roomId\)\}/);
  const { roomExitAction } = await import('../../app/src/lib/roomExit.js');
  assert.equal(roomExitAction({ joined: true, dm: true }), 'leaveDm');
  assert.equal(roomExitAction({ joined: true, memberCount: 3 }), 'leave');
});

test('PR-03 최근 검색: 5개까지, 새것이 앞, 같은 말은 한 번, 하나 지우기·모두 지우기', async () => {
  const { addRecent, clearRecent, readRecent, removeRecent, RECENT_MAX } = await import('../src/ui/recentSearch.js');
  const mem = new Map();
  const st = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  for (const q of ['a', 'b', 'c', 'd', 'e', 'f']) addRecent(1, q, st);
  assert.deepEqual(readRecent(1, st), ['f', 'e', 'd', 'c', 'b']);
  assert.equal(RECENT_MAX, 5);
  assert.deepEqual(addRecent(1, ' C ', st), ['C', 'f', 'e', 'd', 'b']);
  assert.deepEqual(removeRecent(1, 'f', st), ['C', 'e', 'd', 'b']);
  assert.deepEqual(readRecent(2, st), [], '계정마다 따로');
  assert.deepEqual(clearRecent(1, st), []);
  assert.deepEqual(readRecent(1, { getItem: () => { throw new Error('x'); } }), []);
  const src = read('src/ui/Search.jsx');
  assert.match(src, /\{idle \? <RecentSearches /);
  assert.match(src, /if \(!recent\.length\) return null;/);
  // 찾기 화면은 홈의 찾기 하나(B9: 채널·DM 탭의 찾기 칸은 목록 거르기)
  assert.equal((src.match(/<RecentSearches uid=\{uid\}/g) || []).length, 1);
});

test('PR-04 알림 화면 머리 [모두 읽음]: 스레드·에이전트 새 답변만 읽음으로(Mac 과 같은 readAlerts)', () => {
  const src = read('src/ui/Activity.jsx');
  // 머리 ✓✓ 는 이름·말풍선이 있는 단추(U-107): 길게 누르면 이름을 알려요, 읽을 것이 없으면 흐리게(aria-disabled)
  assert.match(src, /<ReadAllButton disabled=\{!readable \|\| readingAll\} onRead=\{readAll\} toast=\{c\.toast\} \/>/);
  assert.match(src, /const label = t\('nav\.sort\.readAll'\);/);
  assert.match(src, /readThread: \(th\) => c\.room\.api\('POST', `\/api\/rooms\/\$\{th\.roomId\}\/threads\/\$\{th\.threadId\}\/read`, \{ lastId: th\.lastId \}\)/);
  assert.match(src, /readAgent: \(r\) => c\.room\.remote\?\.solo\?\.read\(r\.key\)/);
});

test('알림 화면 [모두 읽음]: 읽은 줄이 빠진 목록을 받은 다음에 단추가 풀리고, 꺼진 아이콘 단추는 어느 머리줄에서나 흐림', async () => {
  const src = read('src/ui/Activity.jsx');
  const i = src.indexOf('  const readAll = async () => {'); const j = src.indexOf('  const right = ', i);
  assert.ok(i > 0 && j > i);
  const seen = []; let listed;
  const marked = []; const c = { seeAsk: (keys) => marked.push(...keys), room: { api: async (m, path) => { seen.push(path); } }, toast: (x) => seen.push(x), refreshAll() {}, loadThreads: () => new Promise((ok) => { listed = ok; }) };
  const readAll = new Function('readingAll', 'setReadingAll', 'readAllAlerts', 'readAllNotice', 'toRead', 'c', `${src.slice(i, j)}\nreturn readAll;`)(
    false, (v) => seen.push(v), readAllAlerts, readAllNotice, { turn: { mine: [{ type: 'question', messageId: 4, createdAt: 'T1' }] }, askSeen: [], threads: { items: [{ roomId: 1, threadId: 2, lastId: 9 }] }, agents: [] }, c);
  const done = readAll();
  await new Promise((go) => { setTimeout(go, 5); });
  assert.deepEqual(seen, [true, '/api/rooms/1/threads/2/read'], '목록을 받는 동안은 아직 처리 중');
  assert.deepEqual(marked, ['turn:question4:T1'], '내 차례도 읽음으로');
  listed(); await done;
  assert.deepEqual(seen, [true, '/api/rooms/1/threads/2/read', false]);
  assert.match(read('src/mobile.css'), /\.icon-btn:disabled, \.icon-btn\[aria-disabled="true"\] \{ opacity: \.45; \}/);
  assert.doesNotMatch(read('src/ui/activity.css'), /icon-btn\[aria-disabled/, '한 화면의 머리줄에만 두면 밀어 넣은 화면에서 빠져요');
});

test('PR-07 설정: 작업 공간 규칙 보기(Mac rules 요청)·가입 신청(사용자 관리 줄의 숫자 배지 → 사용자 관리의 가입 신청 묶음으로, D9)', () => {
  const me = read('src/ui/Me.jsx');
  assert.match(me, /room\?\.remote \|\| user\.isAdmin \? <NavRow icon="Sparkle" tone="mono" title=\{t\('settings\.nav\.rules'\)\} onClick=\{\(\) => onGo\('settings\.rules'\)\} \/>/);
  // U-076: 가입 승인 줄은 따로 두지 않고 사용자 관리 줄 배지로(Mac 과 같은 입구 하나)
  assert.doesNotMatch(me, /title=\{t\('nav\.rail\.approvals'\)\}/);
  assert.match(me, /badge=\{waiting\} onClick=\{\(\) => onGo\('settings\.users'\)\}/); // 수는 signup-count.test.mjs
  assert.match(me, /export function RulesPage\(/);
  // Mac 켜짐은 설정 › Mac 연결과 같은 출처(useMacs), 목록엔 켜져 있는데 답이 없으면 그 자리 한 줄, 누르면 다시(점검 P59)
  assert.match(me, /function RulesLive\(\{ remote, onBack, extra = null \}\) \{\n  const \{ t \} = useT\(\);\n  const \{ mac \} = useMacs\(remote\);/);
  assert.match(me, /e\?\.code === 'offline' \|\| e\?\.code === 'timeout' \? \{ text: t\('mobile\.me\.rulesMacNoAnswer'\), retry: true \}/);
  assert.match(me, /problem\.retry \? <NotLoadedRow text=\{problem\.text\} onRetry=\{onRetry\} \/> : <ErrorLine className="section-empty" text=\{problem\.text\} \/>/, '다시 할 수 없는 까닭(옛 Mac 등)은 글만');
  assert.match(read('src/ui/routes.jsx'), /'settings\.rules': \(p, c\) => <RulesPage room=\{c\.room\} admin=\{c\.user\?\.isAdmin === true\} toast=\{c\.toast\} onBack=\{c\.back\} \/>/);
  // 질문 조사 때 채널 최근 메시지 참고 허용(앱 관리자)은 작업 공간 규칙의 관리 묶음에서(Mac 설정 › 작업 공간과 같은 자리)
  assert.match(me, /function ContextAllowedSection\(/);
  assert.match(me, /room\.api\('PATCH', '\/api\/admin\/settings', \{ questionContextAllowed: v \}\)/);
  assert.doesNotMatch(read('src/ui/OrgAdmin.jsx'), /questionContextAllowed/);
  assert.match(read('src/bridge/remote.js'), /rules\(\) \{\n    return this\.request\('rules'\);/);
  assert.match(read('../app/electron/remoteAi.mjs'), /export const REMOTE_OPS = \['info', 'limits', 'rules',/);
});

test('PR-06 입력창 도구 줄 › 문장 다듬기(Mac 입력칸과 같은 자리): Mac 에 room.rewrite 로 맡기고 미리 본 뒤 바꾸기, 글이 없으면 안내, Mac 이 꺼져 있으면 흐린 줄', () => {
  const src = read('src/ui/Composer.jsx');
  assert.match(src, /<PolishAction remote=\{room\.remote\} onClick=\{openPolish\} \/>/, '문장 다듬기는 [+] 시트 안(B5)');
  assert.match(src, /if \(!text\.trim\(\)\) \{ toast\?\.\(t\('composer\.polishNoBody'\), 'info'\); return; \}/);
  assert.match(src, /<SheetAction icon="Wand" off=\{mac && !off \? '' : t\(macWhy\(remote\)\)\} onClick=\{onClick\}>\{t\('composer\.polish'\)\}/);
  assert.match(src, /room\.remote\.room\.rewrite\(roomId, source, style\)/);
  assert.match(src, /rewriteSourceMatches\(draft\.snapshot\(\)\.text, polish\.source\)/);
  assert.match(read('src/bridge/remote.js'), /rewrite: \(roomId, text, style\) => this\.request\('room\.rewrite', \{ roomId, text, style \}\)/);
  const mac = read('../app/electron/remoteAi.mjs');
  assert.match(mac, /'room\.ask', 'room\.rewrite',/);
  assert.match(mac, /case 'room\.rewrite': \{/);
});

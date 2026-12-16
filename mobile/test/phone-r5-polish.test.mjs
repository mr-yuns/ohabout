// 2026-12 r5 마지막 화면 점검(흰 바탕 위 흰 판): 묻히거나 비쳐 보이는 판, 아이콘이 없는 줄의 나눔선 어긋남, 두 겹 선,
// 일찍 접히거나 잘리는 글, 빈 첫 화면, 칸 안 여백을 다시 넣지 않도록 지키는 검사예요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ko, en } from './support/dict.mjs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const css = read('../src/mobile.css');

test('아래 탭 막대와 접힌 머리줄은 불투명 판: 뒤 줄 글이 비쳐 읽히지 않음', () => {
  const bar = /\n\.tabbar \{([^}]*)\}/.exec(css)?.[1] || '';
  assert.match(bar, /background: linear-gradient\(160deg, var\(--sheen\), transparent 42%\), var\(--glass-strong-solid\);/);
  assert.doesNotMatch(bar, /backdrop-filter/, '흐림 유리 아님');
  // 2026-12 움직임 2차: 판은 머리줄 뒤 한 겹(::before)에 두고 스크롤한 만큼(--collapse) 짙어져요. 다 접히면 같은 불투명 판.
  assert.match(css, /\.tab-top::before \{ [^}]*background: var\(--glass-strong-solid\); border-bottom: \.5px solid var\(--sep\); opacity: var\(--collapse\);/);
});

test('당겨서 새로 고침 칸(.pull)이 맨 앞에 있어도 첫 묶음이 머리줄에 붙지 않음', () => {
  assert.match(css, /\.scroll\.grouped > :is\(\.section:first-child, \.pull:first-child \+ \.section\) \{ margin-top: 6px; \}/);
  assert.match(read('../src/ui/settingsm.css'), /> :is\(\.section:first-child, \.pull:first-child \+ \.section\), [^{]*\{ margin-top: 22px; \}/);
  assert.match(read('../src/ui/settingsFinal.css'), /:is\(\.section:first-child, \.pull:first-child \+ \.section\):not\(:has\(\.section-title\)\) \{ margin-top: 12px; \}/);
});

test('설정 카드 나눔선은 아래 줄 글이 시작하는 자리부터(아이콘 줄 58 · 글만 있는 줄 16)', () => {
  assert.match(css, /\.section-body > :is\(\.nav-row, \.switch-row, \.profile-card\) \+ :is\(\.nav-row, \.switch-row\)::before \{[^}]*left: 58px;[^}]*\.5px solid var\(--sep\)/);
  assert.match(css, /\+ :is\(\.nav-row, \.switch-row\):not\(:has\(> \.nav-icon, > \.nav-lead, > \.avatar\)\)::before \{ left: 16px; \}/);
  assert.doesNotMatch(read('../src/ui/settingsm.css'), /::before \{ left: 54px; \}/, '설정 안쪽 화면만 다른 자리 없음');
  // 채널 정보 카드도 같은 규칙(끝까지 긋는 1px 선 없음)
  const rd = read('../src/ui/roomDetails.css');
  assert.doesNotMatch(rd, /\.room-details-prefs[^{]*\{ border-top: 1px solid var\(--line\); \}/);
  assert.match(rd, /\.room-details-prefs > :is\(\.switch-row, \.nav-row\) \+ :is\(\.switch-row, \.nav-row\)::before \{[^}]*left: 58px;[^}]*\.5px solid var\(--sep\)/);
  assert.match(rd, /:not\(:has\(> \.nav-icon, > \.nav-lead, > \.avatar\)\)::before \{ left: 16px; \}/);
  // 아바타 없는 넓은 고르기 줄(새 그룹 채널 목록)도 글 자리부터
  assert.match(css, /\.rows\.pick-rows > \.pick-li \+ \.pick-li:has\(> \.pick-body\.wide\):not\(:has\(\.avatar\)\)::before \{ left: var\(--gut\); \}/);
});

test('채널 정보: 공개 범위는 제목 + 오른쪽 값, 나가기·삭제는 아이콘 없이 가운데 빨간 줄(로그아웃과 같은 모양)', () => {
  const src = read('../src/ui/RoomDetails.jsx');
  assert.match(src, /title=\{t\('room\.dlg\.visibility'\)\} value=\{t\(info\.visibility === 'public' \? 'room\.dlg\.visPublic' : 'room\.dlg\.visPrivate'\)\}/);
  for (const m of src.matchAll(/<NavRow danger[^>]*>/g)) assert.doesNotMatch(m[0], /icon=/, m[0]);
  for (const m of read('../src/ui/Me.jsx').matchAll(/<NavRow[^>]*\bdanger\b[^>]*>/g)) assert.doesNotMatch(m[0], /icon=/, m[0]);
});

test('빈 화면 설명: 따옴표·괄호 뒤 조사(를·은…)가 홀로 다음 줄로 가지 않음(glueParticles)', async () => {
  const parts = read('../src/ui/parts.jsx');
  assert.match(parts, /const text = glueParticles\(children \|\| desc\);/);
  const glue = (s) => s.replace(/([’”')\]」』])(?=[가-힣])/gu, '$1⁠');
  assert.match(parts, /export const glueParticles = \(text\) => \(typeof text === 'string' \? text\.replace\(\/\(\[\\u2019\\u201D'\)\\\]\\u300D\\u300F\]\)\(\?=\[\\uAC00-\\uD7A3\]\)\/gu, '\$1\\u2060'\) : text\);/);
  assert.equal(glue('‘A’를'), '‘A’⁠를');
  assert.equal(glue('(qty)을'), '(qty)⁠을');
  assert.equal(glue('(qty) 을'), '(qty) 을', '띄어 쓴 곳은 그대로');
  // 작업 목록 제목에도
  assert.match(read('../src/ui/HomeAi.jsx'), /<strong>\{glueParticles\(name\)\}<\/strong>/);
  assert.match(read('../src/ui/tasks.css'), /\.task-text strong \{[^}]*text-wrap: pretty;/);
});

test('긴 줄 제목·안내는 고르게 접힘(한 낱말만 다음 줄로 가지 않게)', () => {
  assert.match(css, /\.nav-title \{ font-size: var\(--fs-lg\); letter-spacing: -\.01em; text-wrap: balance; \}/);
  assert.match(css, /\n\.nav-sub \{ text-wrap: pretty; \}/);
  const auth = read('../src/ui/authm.css');
  assert.match(auth, /\.m-auth \.lead \{[^}]*text-wrap: balance; \}/);
  assert.match(auth, /\.m-note \{[^}]*text-wrap: pretty; \}/);
});

test('에이전트 탭 Mac 기다림 안내는 화면 좌우 여백 안에서 고르게 접힘', () => {
  assert.match(read('../src/ui/MacWaitNotice.jsx'), /className="sheet-note mac-wait"/);
  assert.match(css, /\.mac-wait \{ padding-inline: calc\(var\(--gut\) \+ var\(--left\)\) calc\(var\(--gut\) \+ var\(--right\)\); text-wrap: balance; \}/);
});

test('내 봇 시트: 플랫폼 목록을 읽는 동안 선이 두 줄로 겹치지 않음', () => {
  assert.match(read('../src/ui/BotSetup.jsx'), /\{!archived && \(!usesAi \|\| Array\.isArray\(ais\)\) \? <hr className="bs-sep" \/> : null\}/);
});

test('초대 시트 사람 카드는 흰 판 + 가는 선(회색 채움은 고른 줄처럼 보였음)', () => {
  const rd = read('../src/ui/roomDetails.css');
  assert.match(rd, /\.sheet:has\(\.invite-head\) \.pick-rows \{[^}]*background: var\(--surface\); border: 1px solid var\(--rim\);/);
  assert.doesNotMatch(rd, /\.sheet:has\(\.invite-head\) \.pick-rows \{[^}]*var\(--chip\)/);
});

test('로그인 전 화면: 안내 띠는 두 줄까지 보이고, 저장된 계정 목록은 칸 이름과 같은 왼쪽 선·아래 칸과 띄움', () => {
  assert.match(css, /:is\(\.app, \.m-auth\) > \.app-notice \.app-notice-text \{ white-space: normal; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;/);
  const auth = read('../src/ui/authm.css');
  assert.match(auth, /\.m-savedttl \{ margin: 16px 0 8px;/);
  assert.match(auth, /\.saved-accounts \{ margin-bottom: 16px; \}/);
  assert.match(auth, /\.m-savedrow \+ \.m-savedrow::before \{[^}]*left: 64px;[^}]*\.5px solid var\(--sep\)/);
  // 비밀번호 강도 막대의 빈 칸은 흰 바탕에서 보이는 회색
  assert.match(auth, /\.au-meter i \{[^}]*background: var\(--field-line\); opacity: \.35; \}/);
  assert.match(auth, /\.au-meter\[data-s="4"\] i\) \{ opacity: 1; \}/);
  assert.match(read('../src/ui/Auth.jsx'), /const total = needCode \|\| step === 2 \? 2 : 1;/);
});

test('찾기 첫 화면이 비지 않음: 최근 검색·안내가 없으면 할 수 있는 일 한 줄', () => {
  const src = read('../src/ui/Search.jsx');
  assert.match(src, /\{!query && !filtered && !recent\.length && !note \? <p className="room-search-note ms-idle"><span className="room-search-hint"><Icon\.Info size=\{14\} \/>\{t\('mobile\.search\.idle'\)\}<\/span><\/p> : null\}/);
  assert.match(ko('mobile.search.idle'), /[\uAC00-\uD7A3]/);
  assert.equal(en('mobile.search.idle'), 'Find channels and messages, or ask AI.');
  assert.match(read('../src/ui/search.css'), /\.search-screen \.ms-idle \{ margin: 16px calc\(var\(--gut\) \+ var\(--right\)\) 8px calc\(var\(--gut\) \+ var\(--left\)\); \}/);
});

test('새 작업 칸·한도 줄·승인 카드 넘기기 자리', () => {
  const tasks = read('../src/ui/tasks.css');
  assert.match(tasks, /\.task-compose:focus \{ border: 0; box-shadow: none; \}/, '테두리 없는 칸에 고리 없음');
  assert.match(tasks, /\.limit-note\.task-limit \{ padding-inline: 0; \}/, '한도 줄 왼쪽 끝이 칸 글과 같은 선');
  assert.match(tasks, /\.ai-dock \.ap-card-head \.ai-dock-step \{ margin-inline: -8px; \}/, '‹ 1\/2 › 가 제목 옆 한 줄에');
});

test('설정: 불러오는 중 스피너와 글 사이 8, 빈 안전 실행 안내가 설명 접기보다 먼저, 별칭 줄도 색 타일', () => {
  assert.match(css, /\.section-empty:has\(> \.spin:first-child\) \{ display: flex; align-items: center; gap: 8px; \}/);
  const me = read('../src/ui/Me.jsx');
  assert.ok(me.indexOf("t('mobile.me.isoEmpty')") < me.indexOf("title={t('mobile.me.safeHelp')}"), '빈 안내 → 설명 접기 순서');
});

test('알림 화면 ‹ 자리, 채널 목록 개수 세로선, 워크스페이스 시트 카드, 값 칸 폭, 문단 끝 줄', () => {
  assert.match(read('../src/ui/activity.css'), /\.tab-top:has\(> \.toolbar-lead > \.bar-back\) \{ padding-left: calc\(4px \+ var\(--left\)\); \}/, '쌓이는 화면 머리(.bar)와 같은 ‹ 자리');
  assert.match(read('../src/ui/activity.css'), /\.activity-work-open strong \{[^}]*text-wrap: balance; \}/);
  assert.match(read('../src/ui/chatsFidelity.css'), /\.chats-screen \.home-group h2 \.home-group-n \{ margin-right: 12px; \}/);
  const ws = read('../src/ui/workspaceSheet.css');
  assert.match(ws, /\.ws-group \{[^}]*background: var\(--surface\); border: 1px solid var\(--rim\);/);
  assert.match(ws, /\.ws-people \{[^}]*background: var\(--surface\); border: 1px solid var\(--rim\);/);
  assert.match(ws, /\.ws-group \.ws-item \+ \.ws-item::before \{[^}]*left: 60px;/, '나눔선은 이름 글 시작(16 + 32 + 12)부터');
  assert.match(css, /\.nav-value \{[^}]*max-width: 62%; text-align: right; text-wrap: balance;/);
  assert.match(css, /\n:where\(p\) \{ text-wrap: pretty; \}/);
  assert.match(read('../src/ui/settingsFinal.css'), /\.text-size-preview-line \{[^}]*text-wrap: pretty; \}/);
});

test('사람 고르기 상자·줄 나눔선, 채널 글의 플랫폼 이름 줄, 어두운 화면 투명 입력칸', () => {
  assert.match(css, /\.pick-box \{[^}]*background: var\(--surface\); border: 1px solid var\(--rim\); \}/, '흰 바탕 위 흰 상자에 가는 선');
  assert.match(css, /\.rows\.pick-rows > \.pick-li \+ \.pick-li::before \{ left: calc\(var\(--gut\) \+ 2\.85rem \+ 12px\); \}/, '선은 이름 글 시작부터');
  const room = read('../src/ui/room.css');
  assert.match(room, /\.room-screen \.msg-role\.msg-platform \{ display: inline-flex; align-items: baseline; gap: 4px; \}/, '이름과 시각이 같은 글 기준선');
  assert.match(room, /\.room-screen \.msg-role\.msg-platform::after \{ margin-left: 2px; \}/, '이름 뒤 · 앞 간격');
  // 칩 안 select·새 작업 칸은 어두운 화면에서도 투명(칩 위 어긋난 회색 상자, 칸 끝에 붙은 글 없음)
  assert.match(css, /:root\[data-theme="dark"\] :is\(\.sheet, \.section-body, \.ap-card\) :is\(input:not\(\[type="checkbox"\]\):not\(\[type="radio"\]\):not\(\[type="range"\]\), textarea, select\):not\(:is\(\.task-compose, \.chat-chip, \.task-pick, \.rv-select, \.search, \.ms-field, \.composer, \.memo-field, \.accent-pick\) \*, \.task-compose\) \{ background-color: var\(--chip\); \}/);
  const chip = read('../src/ui/aiChip.css');
  assert.match(chip, /\.bs-note:has\(> \.spin:first-child\) \{ gap: var\(--sp-3\); \}/, '불러오는 중 글이 위 줄 이름과 같은 선');
  assert.match(chip, /\.bs-note > \.spin\.md:first-child \{ margin-inline: 2px; \}/, '스피너가 아이콘 칸 가운데');
});

test('작업 화면: 기다림 시계·할 일 줄이 생각함·작업 줄과 같은 세로선, 알림 줄은 채널 머리 알약 아래', () => {
  assert.match(css, /\.ai-wait-row \{[^}]*padding: 0 4px 0 0;/, '시계 왼쪽 안 여백 없음');
  assert.match(css, /\.ai-todo-strip \{[^}]*padding: 0 calc\(var\(--gut\) \+ var\(--right\)\) 0 calc\(var\(--gut\) \+ var\(--left\)\);/, '할 일 줄 좌우는 화면 여백');
  assert.match(css, /:root:has\(\.layer\.top \.room-screen\) \{ --toast-top: calc\(var\(--top\) \+ var\(--note-h\) \+ var\(--bar-row\) \+ 32px\); \}/, '알림 줄이 두 줄 머리 알약을 덮지 않음');
});

test('채널 안 검색 결과: 찾기 칸과 같은 좌우 선, 한 겹 0.5px 선, @이름이 끊기지 않음', () => {
  const search = read('../src/ui/search.css');
  assert.match(search, /\.room-find-card \{ margin: 8px calc\(var\(--gut\) \+ var\(--right\)\) 8px calc\(var\(--gut\) \+ var\(--left\)\);/);
  assert.match(search, /\.room-find \.room-search-hits li \+ li::before \{[^}]*left: 16px; border-top: \.5px solid var\(--sep\);/);
  assert.match(search, /\.room-find \.room-search-hits button \{ padding: 12px 16px; border-top: 0; \}/, '단추 위 선과 겹치지 않음');
  assert.doesNotMatch(search, /\.room-find \.room-search-hits li \+ li \{ border-top: 1px/);
  assert.match(search, /\.room-find \.room-search-hits button span \{ word-break: keep-all; text-wrap: pretty; \}/);
});

test('흰 바탕 위 카드: 사람 고르기 카드·신고 카드에 가는 선, 신고 거르기 아이콘이 보임', () => {
  const pick = read('../src/ui/peoplePickFinal.css');
  assert.match(pick, /\.pick-card \{[^}]*background: var\(--surface\); border: 1px solid var\(--rim\);/);
  assert.match(pick, /\.pick-card-note \{ margin: 0; padding: 12px calc\(var\(--gut\) \+ 16px\);/, '카드 아래 안내는 카드 안 글과 같은 선');
  const rep = read('../src/ui/reportsBlocks.css');
  assert.match(rep, /\.rep-filter \.icon-btn > svg \{ display: block; \}/, 'Mac CSS 의 .rep-filter svg 숨김을 되돌림');
  assert.match(rep, /button\.rep-card \{[^}]*border: 1px solid var\(--rim\);/);
});

test('시트 안 묶음·사용 한도, 검토 파일 줄, 받은 의견 종류 칩', () => {
  assert.match(css, /\n\.sheet \.section \{ margin-inline: 0; \}/, '시트 안 카드는 시트 여백에 바로');
  const tasks = read('../src/ui/tasks.css');
  assert.match(tasks, /\.section-body > \.limit-group \{[^}]*border: 0;/, '카드 안 카드 없음');
  assert.match(tasks, /\.section-body > \.limit-group \+ \.limit-group::before \{[^}]*left: 16px; border-top: \.5px solid var\(--sep\);/);
  assert.match(read('../src/ui/review.css'), /\.rv-file \{[^}]*padding: 8px 0;/, '파일 이름이 "파일 N개"와 같은 선');
  assert.match(read('../src/ui/orgAdmin.css'), /\.fa-kind \{ flex: none; min-width: 4\.5rem; justify-content: center; \}/, '종류 칩 폭이 같아 제목이 한 선에서 시작');
});

test('기기·차단 목록 줄 사이 선은 이름 글 자리부터, 검색 결과 @이름은 한 덩어리', async () => {
  const set = read('../src/ui/settingsm.css');
  assert.match(set, /\.device-row \+ \.device-row::before \{[^}]*left: calc\(16px \+ 2\.3rem \+ 12px\); border-top: \.5px solid var\(--sep\);/);
  assert.doesNotMatch(set, /\.device-row \+ \.device-row \{ border-top/);
  assert.match(read('../src/ui/reportsBlocks.css'), /\.block-li \+ \.block-li::before \{[^}]*left: 60px;/);
  const src = read('../src/ui/RoomMessageSearch.jsx');
  assert.match(src, /const glueAt = \(part\) => part\.replace\(\/@\(\?=\\S\)\/g, '@\\u2060'\);/);
});

// Mac 틀 정리(2026-12 점검 3차: 막대·위 막대·알림·찾기·목록·에이전트·작업·작업 공간). 소스 확인 위주.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('의견 보내기 창: 아래 안내는 한 줄(누가 보는지 + 함께 보내는 정보)', () => {
  const dlg = read('src/dialogs/FeedbackDialog.jsx');
  assert.match(dlg, /<p><Icon\.Info size=\{14\} \/>\{\[t\('chat\.feedback\.adminSees'\), envNote\(env\)\]\.filter\(Boolean\)\.join\(' '\)\}<\/p>/);
  assert.doesNotMatch(dlg, /fb-indent/);
});

test('막대: 서비스 봇 아이콘은 에이전트(로봇 얼굴)와 다른 모양(둥근 네모 안 번개)', () => {
  const icons = read('src/lib/icons.jsx');
  const svc = icons.slice(icons.indexOf('  ServiceBot:'), icons.indexOf('\n', icons.indexOf('  ServiceBot:')));
  const bot = icons.slice(icons.indexOf('  Bot:'), icons.indexOf('\n', icons.indexOf('  Bot:')));
  assert.match(svc, /<rect x="3\.5" y="3\.5" width="17" height="17" rx="5" \/>/);
  assert.doesNotMatch(svc, /h\.01/, '로봇 눈 없음');
  assert.match(bot, /h\.01/);
});

test('찾기 창: 거르기 칩은 입력하거나 거르는 중일 때만, 보낸 사람은 줄을 눌러 고름', () => {
  const pal = read('src/dialogs/SearchPalette.jsx');
  assert.match(pal, /\{!threadScope && !inAgents && \(q\.trim\(\) \|\| filtered \|\| picking\) && \(/);
  assert.match(pal, /onPick=\{\(u\) => \{ setPerson\(\{ id: u\.id, name: u\.name \}\); setPicking\(false\);/);
  assert.doesNotMatch(pal, /t\('ui\.select'\)/);
  // 줄 전체 고르기는 채널 초대와 같은 UserSearch onPick(RoomDialogs.jsx)
  assert.match(read('src/dialogs/RoomDialogs.jsx'), /<button type="button" className="user-pick" aria-pressed=\{picked === u\.id\} onClick=\{\(\) => onPick\(u\)\}>/);
});

test('채널·다이렉트 메시지 목록 머리: 밖에는 +와 ⋯ 하나, 둘러보기·정렬·모두 읽음은 ⋯ 안', () => {
  const side = read('src/components/Sidebar.jsx');
  const head = side.slice(side.indexOf('<ListHead '), side.indexOf('</ListHead>'));
  assert.equal((head.match(/<IconButton /g) || []).length, 3, '홈 연필 · 채널 + · 다이렉트 메시지 +');
  assert.match(head, /\{moreButton\}/);
  const menu = side.slice(side.indexOf('<Menu anchor={moreMenu}'), side.indexOf('</Menu>', side.indexOf('<Menu anchor={moreMenu}')));
  assert.match(menu, /list === 'channel' && onBrowse && <><MenuItem icon=\{<Icon\.Globe size=\{16\} \/>\}/);
  assert.match(menu, /ROOM_SORTS\.map/);
  assert.match(menu, /t\('nav\.sort\.readAll'\)/);
});

test('새 그룹 창: 위 설명 없이 이름 칸만(입력칸 예시로 충분)', () => {
  assert.match(read('src/dialogs/ChatGroupDialog.jsx'), /<Modal title=\{title\} onClose=\{onClose\}/);
  assert.doesNotMatch(read('src/dialogs/ChatGroupDialog.jsx'), /\.desc`\)/);
});

test('그룹 칩 줄: 긴 이름은 칩 안 줄임표, 고른 칩은 보이게 밀기', () => {
  const side = read('src/components/Sidebar.jsx');
  assert.match(side, /<span className="c-gname">\{g\.name\}<\/span>/);
  assert.match(side, /querySelector\('\.c-gchip\.on'\)\?\.scrollIntoView\?\.\(\{ block: 'nearest', inline: 'nearest' \}\)/);
  assert.match(read('src/chatFidelity.css'), /\.c-gname \{ max-width: 112px; overflow: hidden; text-overflow: ellipsis; \}/);
});

test('작업 줄 메뉴: 못 하는 항목은 빼고 "지원하지 않아요" 줄은 없음', async () => {
  const { sessionMenuItems, unsupportedText } = await import('../src/lib/soloList.js');
  const m = sessionMenuItems({ key: 'solo:cursor:s1', ai: 'cursor', has: true }, { resume: { ok: true } });
  const ids = m.items.filter((x) => !x.sep).map((x) => x.id);
  for (const k of ['fork', 'open', 'copy']) assert.ok(!ids.includes(k), k);
  assert.ok(!m.notes.includes(unsupportedText()));
});

test('에이전트 목록: 작업이 없거나 에이전트가 없으면 칩 줄([전체]·격자)을 숨김', () => {
  const home = read('src/components/Home.jsx');
  assert.match(home, /const stripShown = rows\.length > 0 && chips\.length > 0;/);
  assert.match(home, /\{stripShown && \(\n\s+<div className="solo-strip" role="group"/);
  assert.match(home, /\}, \[stripChips\.length, agent, stripShown\]\);/);
});

test('작업 탭 줄: 칸 나누기와 ⋯ 두 단추, 닫은 탭 다시 열기·이동·단축키는 ⋯ 안', () => {
  const desk = read('src/components/SessionDesk.jsx');
  const bar = desk.slice(desk.indexOf('<HiddenDesk work={work} own="agent" />'), desk.indexOf('{moreMenu && desk.visible'));
  assert.equal((bar.match(/<IconButton /g) || []).length, 2);
  assert.match(bar, /label=\{t\('session\.desk\.tabMore'\)\}/);
  assert.doesNotMatch(bar, /Icon\.(Undo|Compass|Keyboard)/);
});

test('워크스페이스 설정: 마지막 관리자 안내는 [나가기]를 눌렀을 때만(나갈 수 없는 규칙은 그대로)', () => {
  const dlg = read('src/dialogs/SpaceDialogs.jsx');
  assert.match(dlg, /onClick=\{\(\) => \(lastAdmin \? setLeaveBlocked\(true\) : setAsk\(\{ type: 'leave' \}\)\)\}/);
  assert.match(dlg, /\{!space\.isDefault && lastAdmin && leaveBlocked && <p className="hint" id="space-last-admin" role="alert">/);
  assert.match(dlg, /ask\?\.type === 'leave' && lastAdmin\)\) setAsk\(null\)/);
});

test('홈: 빈 칸은 설명 한 줄, 빈 칸의 [모두 보기]는 숨김', () => {
  const board = read('src/components/HomeBoard.jsx');
  assert.match(board, /link=\{agentItems\.length \|\| terms\.length \? t\('home\.board\.viewAll'\) : ''\}/);
  assert.match(board, /link=\{unread\.length > BOARD_SHOWN \?/);
  assert.match(read('core/i18n/ko/home.mjs'), /empty: '아직 메모가 없어요\.',/);
});

test('스레드·북마크: 가운데 창 대신 채팅 책상 자리를 덮는 화면(별도 창만 창), 채널을 열거나 목록을 바꾸면 닫힘', () => {
  const app = read('src/App.jsx');
  assert.match(app, /onThreads: \(\) => openCover\('threads'\), onBookmarks: \(\) => openCover\('bookmarks'\)/);
  assert.match(app, /if \(config\.windowRoomId\) \{ setOverlay\(\{ type: kind \}\); return; \}/);
  assert.match(app, /setOverlay\(null\);\n    setChatCover\(null\);/);
  assert.match(app, /if \(next !== list\) setChatCover\(null\);/);
  assert.match(app, /cover=\{chatCoverEl\} \/>/);
  assert.match(app, /<BookmarksDialog modal onClose=\{close\}/);
  const desk = read('src/components/ChatDesk.jsx');
  assert.match(desk, /\{cover && <div className="chat-desk-cover">\{cover\}<\/div>\}/);
  assert.match(desk, /inert=\{cover \? true : undefined\}/);
  const page = read('src/components/ListPage.jsx');
  assert.match(page, /if \(modal\) return <Modal title=\{title\} size="lg" onClose=\{onClose\}>\{children\}<\/Modal>;/);
  assert.match(page, /useEscape\(onClose, !modal\);/);
  for (const f of ['src/dialogs/BookmarksDialog.jsx', 'src/dialogs/ThreadsDialog.jsx']) {
    assert.match(read(f), /<ListPage title=\{t\('chat\.(bookmarks|threads)\.title'\)\} modal=\{modal\} onClose=\{onClose\}>/);
    assert.doesNotMatch(read(f), /\.desc'\)/);
  }
  assert.match(read('src/chatDesk.css'), /\.chat-desk-cover \{ position: absolute; z-index: 40;/);
});

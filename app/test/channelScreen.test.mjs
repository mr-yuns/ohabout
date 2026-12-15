// Mac 채널·다이렉트 메시지 화면 정리(WP2, U-028~U-040)를 그려 보고 원본을 읽어 확인해요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = (rel) => fs.readFileSync(path.join(here, '../src', rel), 'utf8');
const dir = fs.mkdtempSync(path.join(here, '.tmp-channel-screen-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
async function load(rel, name) {
  const out = path.join(dir, `${name}.mjs`);
  await build({ entryPoints: [path.join(here, '../src', rel)], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
  return import(pathToFileURL(out).href);
}

const { default: Message } = await load('components/Message.jsx', 'message');
const me = { id: 3, name: '나' };
const members = [{ userId: 3, name: '나' }, { userId: 8, name: '박밥' }];
const ctx = { user: me, members, names: ['나', '박밥'], canPost: true, roomId: 7, onPickStart: () => {}, onThread: () => {}, onReply: () => {} };
const msg = (over = {}) => ({ id: 51, roomId: 7, kind: 'chat', authorId: 8, authorName: '박밥', body: '안녕하세요', createdAt: '2026-12-14T09:00:00Z', reactions: [], ...over });
const render = (m, extra = {}) => renderToStaticMarkup(React.createElement(Message, { m, stamp: true, ctx: { ...ctx, ...extra } }));

test('U-033: 수정한 뒤 삭제한 메시지에는 "수정됨"이 보이지 않아요', () => {
  const edited = render(msg({ editedAt: '2026-12-14T09:01:00Z' }));
  assert.match(edited, /msg-edited/, '고친 글에는 보임');
  const gone = render(msg({ editedAt: '2026-12-14T09:01:00Z', deleted: true, body: '' }));
  assert.doesNotMatch(gone, /msg-edited/);
  assert.match(src('components/Message.jsx'), /m\.editedAt && !m\.deleted && !svcMeta/);
});

test('U-032: 내 글의 호버 줄은 말풍선 칸 안(말풍선 바로 위), 남의 글은 줄 오른쪽', () => {
  const mine = render(msg({ authorId: 3, authorName: '나' }));
  const main = mine.indexOf('class="msg-main"');
  const bar = mine.indexOf('class="msg-actions"');
  const face = mine.indexOf('class="msg-face"');
  assert.ok(main > 0 && bar > main && bar < face, '내 글: .msg-main 안, 내 아바타 칸보다 앞');
  const theirs = render(msg());
  assert.ok(theirs.indexOf('class="msg-actions"') > theirs.lastIndexOf('class="msg-main"'), '남의 글: 말풍선 칸 뒤(줄 오른쪽 위)');
  const css = src('chatFidelity.css');
  assert.match(css, /\.msg\.mine > \.msg-main > \.msg-actions \{[^}]*left: min\(0px, calc\(100% - 148px\)\)/);
  // 오른쪽 클릭 메뉴가 떠 있는 동안은 호버 줄을 숨겨요
  assert.match(src('components/Message.jsx'), /\$\{actMenu\?\.at \? ' ctx-open' : ''\}/);
  assert.match(css, /\.msg\.ctx-open \.msg-actions[^{]*\{ opacity: 0; pointer-events: none; \}/);
});

test('U-032 + D8: 오른쪽 클릭은 목록 전체, 호버 ⋯ 는 호버 줄에 없는 것만, 5분 지난 수정은 숨김', () => {
  const s = src('components/Message.jsx');
  assert.doesNotMatch(s, /acts\.all\b/);
  assert.match(s, /\.\.\.\(actMenu\.full \? acts\.list : acts\.more\)\]/);
  assert.doesNotMatch(s, /editExpired/);
  // 메뉴는 목록의 구분선을 그대로 그려요(흐린 항목·까닭 줄은 없음)
  const menu = s.slice(s.indexOf('function ActionMenu('), s.indexOf('// 판정 기한 표시'));
  assert.match(menu, /a\.sep/);
  assert.doesNotMatch(menu, /mi-why|a\.disabled/);
});

test('U-029: 머리의 ☆·🔕 는 표시만, 🔖·↗ 단추 없음(새 창은 목록 줄 메뉴에서만, r2), 좁으면 찾기·이름 바꾸기만 ⋯ 로 접힘', async () => {
  const room = src('components/Room.jsx');
  const header = room.slice(room.indexOf('export function RoomHeader('), room.indexOf('// 머리 줄 제목 아래 한 줄'));
  assert.match(header, /<span className="head-meta fav" role="img" title=\{t\('chat\.room\.favoriteMark'\)\}[^>]*><Icon\.Star size=\{14\} filled \/><\/span>/);
  assert.match(header, /<span className="head-meta" role="img" title=\{t\('chat\.room\.muted'\)\}/);
  assert.doesNotMatch(header, /Icon\.Bookmark|onShowBookmarks|chat\.room\.popout/);
  assert.doesNotMatch(header, /onNewWindow|onPopout/);
  assert.match(header, /!fit\.search && onSearch && \{/);
  assert.match(header, /!fit\.rename && canRename && \{/);
  assert.doesNotMatch(header, /fit\.(chips|people)/);
  assert.match(src('chatFidelity.css'), /\.room-nrow \.head-meta \{ cursor: default; \}/);
  const { headerFit } = await import('../src/lib/layout.js');
  assert.equal(headerFit(650).stageLabel, false);
  assert.equal(headerFit(650).botName, 'full', "'내 봇'을 남겨요");
});

test('U-030 + r3: 머리에 얼굴 묶음 없음(구성원은 옆 칸, 수는 부제), 정보 칸 작업 흐름은 상태 한 줄 + 채널 설정 링크', () => {
  const room = src('components/Room.jsx');
  assert.doesNotMatch(room, /avatar-stack|headBots/);
  assert.doesNotMatch(room, /MembersMenu|aria-expanded=\{!!people\}/);
  const flow = src('components/FlowPanel.jsx');
  const stages = flow.slice(flow.indexOf('export function FlowStages('));
  assert.doesNotMatch(stages, /<FlowSwitch /);
  assert.match(stages, /t\(room\.flow \? 'flow\.panel\.flowIsOn' : 'flow\.panel\.flowIsOff'\)/);
  assert.match(src('components/InfoPanel.jsx'), /onSettings=\{\(\) => setView\(\{ name: 'settings' \}\)\}/);
});

test('U-031 + r3: 공지 줄은 줄 누르기 하나(⌄), 펼친 칸은 [메시지로 이동] + (쓸 수 있으면) [공지 내리기], 숨기기 없음', () => {
  const room = src('components/Room.jsx');
  const bar = room.slice(room.indexOf('function NoticeBar('), room.indexOf('function Banner('));
  assert.doesNotMatch(bar, /notice-toggle|chat\.room\.open'/);
  assert.match(bar, /className="notice-chev"/);
  const actions = bar.slice(bar.indexOf('<div className="notice-actions">'), bar.indexOf('</div>', bar.indexOf('<div className="notice-actions">')));
  assert.match(actions, /chat\.room\.toMessage/);
  assert.match(actions, /\{canPost && <button type="button" className="btn text sm" onClick=\{\(\) => quiet\(onUnpin\(cur\)\)\}>\{t\('chat\.room\.unpin'\)\}<\/button>\}/);
  assert.doesNotMatch(bar, /hideNotice|noticeMore|onFold|<Menu /);
  assert.match(src('chatFidelity.css'), /\.notice-row, \.notice-inner, \.flow-bar-in \{ max-width: none; margin: 0;/);
});

test('U-034: 연결을 기다리는 채널은 뼈대만(끊김·실패는 앱 맨 위 안내 띠 하나), 입력칸에는 끊김 안내 없음, 머리 오른쪽 빈 칸 없음', async () => {
  const { RoomSkeleton } = await load('components/Room.jsx', 'room');
  const props = { roomId: 7, title: '점심방', room: { id: 7, title: '점심방', dm: false }, still: true };
  const waiting = renderToStaticMarkup(React.createElement(RoomSkeleton, { ...props, offline: true }));
  assert.doesNotMatch(waiting, /skel-tools/);
  assert.match(waiting, /<div class="skel-composer" aria-hidden="true"><\/div>/);
  assert.doesNotMatch(waiting, /연결되면/);
  const loading = renderToStaticMarkup(React.createElement(RoomSkeleton, props));
  assert.match(loading, /skel-tools/);
  const app = src('App.jsx');
  assert.match(app, /offline=\{waitHere && !!roomWait\.waiting\}/);
  assert.doesNotMatch(app, /skel-wait|onClick=\{retryRoom\}/, '열지 못한 채널의 [다시 시도] 없음');
  assert.match(app, /useScreenFail\(roomFailText, retryRoom\)/, '열지 못한 채널은 안내 띠(↻ = 다시 읽기)');
  assert.doesNotMatch(src('components/Composer.jsx'), /composer\.ph\.offline/, '불러온 방의 입력칸 자리 글도 끊김 안내 없음');
});

test('U-028: 목록·둘러보기·정보 칸은 맨 위 당기기, 채널 대화·스레드는 최신 끝(아래) 당기기 + ⌘R 등록부', () => {
  const side = src('components/Sidebar.jsx');
  assert.match(side, /usePullRefresh\(async \(\) => \{ await onRefreshRooms\(\); \}, \{ scrollRef: listRef, staleMs: 0, disabled: !onRefreshRooms \|\| loadingRows \}\)/);
  assert.match(side, /<PullRefresh pull=\{pull\} \/>\n\s*\{body\}/);
  const app = src('App.jsx');
  assert.match(app, /onRefreshRooms=\{\(\) => Promise\.all\(\[loadRooms\(\), loadSpaces\(\)\]\)\}/);
  assert.match(app, /<InfoPanel snap=\{snap\} user=\{user\} prefs=\{prefs\} onReload=\{\(\) => reloadHere\(snap\.room\.id\)\}/);
  const browse = src('dialogs/RoomDialogs.jsx');
  assert.match(browse, /<PullRefresh pull=\{pull\} \/>\n\s*<ul ref=\{listRef\} className="user-list browse-list"/);
  // 다시 읽는 동안 보이던 목록을 지우지 않아요(setResult(null) 없이 받은 뒤에 바꿈)
  assert.match(browse, /const r = await window\.room\.api\('GET', `\/api\/spaces\/\$\{spaceId\}\/public-rooms`\);\n\s*setResult\(\{ rooms: r\.rooms \|\| \[\] \}\);/);
  const info = src('components/InfoPanel.jsx');
  assert.match(info, /<div className="panel-scroll" ref=\{scroll\}>\n\s*<PullRefresh pull=\{pull\} \/>/);
  assert.match(info, /refresh=\{refreshNonce\}/);
  const room = src('components/Room.jsx');
  assert.match(room, /usePullRefresh\(async \(\) => \{ await onReloadRoom\(\); \}, \{ scrollRef: thread, edge: 'bottom', staleMs: 0, disabled: !onReloadRoom \|\| !!snap\.hasNewer \|\| !!pick \}\)/);
  assert.match(room, /\}\)\}\n\s*<PullRefresh pull=\{pull\} \/>\n\s*<\/div>\n\s*<\/div>/, '대화 목록 맨 끝');
  const tp = src('components/ThreadPanel.jsx');
  assert.match(tp, /usePullRefresh\(async \(\) => \{ await onPage\?\.\('refresh'\); \}, \{ scrollRef: scroll, edge: 'bottom'/);
  assert.match(tp, /<PullRefresh pull=\{pull\} \/>\n\s*<\/div>/);
});

test('U-038: 그룹 칩 ⋯(오른쪽 클릭과 같은 메뉴)·넘치면 끝 흐림·채널 0개면 칩 줄 숨김·빈 목록은 둘러보기만·스레드·북마크 줄·모두 읽음은 머리 ⋯', () => {
  const side = src('components/Sidebar.jsx');
  const rows = side.slice(side.indexOf('function GroupRows('), side.indexOf('function QuickRows('));
  assert.match(rows, /className="c-gmore" aria-label=\{t\('chat\.desk\.groupMore', \{ name: g\.name \}\)\}/);
  assert.match(rows, /setMenu\(open \? null : \{ id: g\.id, anchor: e\.currentTarget \}\)/);
  assert.match(rows, /onContextMenu=\{\(e\) => \{ e\.preventDefault\(\); setMenu\(\{ id: g\.id, anchor: e\.currentTarget \}\); \}\}/);
  assert.match(rows, /data-fade=\{fade \|\| undefined\}/);
  const css = src('chatFidelity.css');
  assert.match(css, /\.c-groups\[data-fade="end"\] \{[^}]*mask-image/);
  assert.match(css, /\.c-gchip\.on svg \{ color: var\(--sub\); fill: none; \}/);
  assert.match(side, /const groupRows = ofKind\.length > 0 && /);
  assert.doesNotMatch(side, /className="btn sm primary" onClick=\{onNew\}/);
  assert.doesNotMatch(side, /className="btn sm primary" onClick=\{onNewDm\}/);
  assert.match(side, /quick\.onBookmarks && \(/);
  // 정렬 메뉴는 정렬만, 모두 읽음은 목록 머리 ⋯
  const sort = side.slice(side.indexOf('const sortButton = ('), side.indexOf('const moreButton'));
  assert.doesNotMatch(sort, /footer=|readAll/);
  assert.match(side, /<Menu anchor=\{moreMenu\}[^\n]*\n\s*<MenuItem icon=\{<Icon\.CheckAll size=\{16\} \/>\} disabled=\{!unreadIds\.length\}/);
});

test('U-039: 목록에서 그냥 누르면 미리보기 탭 하나를 바꿔 쓰고, 두 번 누르기·⌘클릭·글 보내기·끌어 놓기는 고정', async () => {
  const { chatDesk, initialChatDesk, chatPreviewRoom } = await import('../src/lib/chatDesk.js');
  let s = initialChatDesk();
  for (const room of [1, 2, 3, 4, 5, 6]) s = chatDesk(s, { type: 'open', room, preview: true });
  assert.deepEqual(s.panes.p1.tabs, [6], '여섯 번 눌러도 탭은 하나');
  assert.equal(chatPreviewRoom(s), 6);
  s = chatDesk(s, { type: 'pin', room: 6 });
  assert.equal(chatPreviewRoom(s), null);
  s = chatDesk(s, { type: 'open', room: 7, preview: true });
  s = chatDesk(s, { type: 'open', room: 8, preview: true });
  assert.deepEqual(s.panes.p1.tabs, [6, 8], '고정 탭은 남고 미리보기 자리만 바뀜');
  // ⌘클릭(pin): 새로 열면 고정 탭, 미리보기 탭이면 고정
  s = chatDesk(s, { type: 'open', room: 9, pin: true });
  assert.deepEqual(s.panes.p1.tabs, [6, 8, 9]);
  assert.equal(chatPreviewRoom(s), 8);
  s = chatDesk(s, { type: 'open', room: 8, pin: true });
  assert.equal(chatPreviewRoom(s), null);
  // 다른 길(알림·찾기)로 열면 지금처럼 고정 탭, 이미 열린 미리보기 탭은 그대로
  s = chatDesk(s, { type: 'open', room: 10, preview: true });
  s = chatDesk(s, { type: 'open', room: 11 });
  assert.deepEqual(s.panes.p1.tabs, [6, 8, 9, 10, 11]);
  assert.equal(chatPreviewRoom(s), 10);
  s = chatDesk(s, { type: 'open', room: 10 });
  assert.equal(chatPreviewRoom(s), 10);
  // 미리보기 탭을 닫으면 표시도 사라짐
  s = chatDesk(s, { type: 'close', room: 10 });
  assert.equal(chatPreviewRoom(s), null);
  // 끌어 놓은 대화는 고정
  s = chatDesk(s, { type: 'open', room: 12, preview: true });
  s = chatDesk(s, { type: 'drop', room: 12, target: { pane: 0, zone: 'right' } });
  assert.equal(chatPreviewRoom(s, 'p1'), null);
  assert.equal(Object.values(s.panes).some((p) => p.preview != null), false);
  // 화면 연결
  const app = src('App.jsx');
  assert.match(app, /onSelect=\{\(id, how\) => openRoom\(id, undefined, undefined, false, how\?\.pin \? 'pin' : 'preview'\)\}/);
  assert.match(app, /chatAct\.current\(\{ type: 'open', room: id, preview: tab === 'preview', pin: tab === 'pin' \}\)/);
  assert.equal((app.match(/chatAct\.current\(\{ type: 'pin', room: roomId \}\)/g) || []).length, 2, '본문·스레드 글 보내기');
  const side = src('components/Sidebar.jsx');
  assert.match(side, /onClick=\{\(e\) => onSelect\(r\.id, \{ pin: e\.metaKey \|\| e\.ctrlKey \}\)\}/);
  assert.match(side, /onDoubleClick=\{\(\) => onSelect\(r\.id, \{ pin: true \}\)\} onAuxClick=/);
  const desk = src('components/ChatDesk.jsx');
  assert.match(desk, /onDoubleClick=\{previewTab \? \(\) => act\(\{ type: 'pin', room \}\) : undefined\}/);
  assert.match(src('chatDesk.css'), /\.chat-tab\.preview \.desk-tab-name \{ font-style: italic; \}/);
});

test('U-040: 정보 칸 투표·게임 머리의 새 게임은 입력칸과 같은 게임 창', () => {
  const info = src('components/InfoPanel.jsx');
  assert.match(info, /<FoldHead id="info-activities" label=\{t\('room\.info\.collection'\)\} open=\{open\} onToggle=\{onToggle\} summary=\{summary\} action=\{newGame\} \/>/);
  assert.match(info, /const newGame = canPost && <button type="button" className="h3-action" onClick=\{\(\) => setGameOpen\('pick'\)\}>/);
  assert.match(info, /<GamePicker roomId=\{roomId\} dm=\{!!dm\}/);
  assert.match(info, /<GameSetupDialog roomId=\{roomId\} type=\{gameOpen\}/);
  assert.match(info, /<LadderDialog roomId=\{roomId\}/);
  assert.match(info, /canPost=\{!room\.archived && !room\.dmUnavailable\}/);
  assert.match(src('components/Composer.jsx'), /<GamePicker roomId=\{roomId\} dm=\{dm\}/, '같은 창(Game.jsx GamePicker)');
});

test('U-036: 새 채널·새 다이렉트 메시지 창: 꺼진 까닭은 단추 옆, 이름 칸 (필수) 표시, 사람 목록은 낮게', () => {
  const d = src('dialogs/RoomDialogs.jsx');
  assert.match(d, /<span className="foot-reason foot-why" id="room-new-why" role="status">\{blockReason\}<\/span>/);
  assert.match(d, /<span className="foot-reason foot-why" id="room-dm-why" role="status">\{t\('room\.dlg\.whyDisabled\.pickPerson'\)\}<\/span>/);
  assert.match(d, /label=\{invite\.length > 0 \? t\('room\.dlg\.channelName'\) : <>\{t\('room\.dlg\.channelName'\)\}<span className="optional">\{t\('room\.dlg\.required'\)\}<\/span><\/>\}/);
  // 칸 순서: 사람 → 이름 → 공개 범위 → 진행 방식 → … → 설정 더 보기
  const order = ['room.dlg.withWho', 'room.dlg.channelName', 'room.dlg.visibility', 'room.dlg.how', 'room.dlg.moreSettings'].map((k) => d.indexOf(`t('${k}')`, d.indexOf('export function NewRoomDialog')));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.match(src('chatFidelity.css'), /\.foot-reason\.foot-why \{ margin-left: auto;/);
  assert.match(src('chatFidelity.css'), /\.pick-list\.compact \{ max-height: 188px; \}/);
});

test('U-037: 프로필 창: 신고·차단은 발판 왼쪽 ⋯, 이름을 찾는 동안 뼈대, 실패면 중립 한 줄 + 안내 띠', async () => {
  const { default: ProfileDialog } = await load('dialogs/ProfileDialog.jsx', 'profile');
  const base = { person: { userId: 8, name: '박밥', email: 'bob@example.com' }, lines: [{ key: 'email', label: '이메일', value: 'bob@example.com', copy: true }], presence: '', online: false, action: 'dm', favorite: false,
    onToggleFavorite() {}, onDm() {}, onClose() {}, onReport() {}, canBlock: true };
  const html = renderToStaticMarkup(React.createElement(ProfileDialog, base));
  assert.doesNotMatch(html, /danger-text|btn text danger/, '본문에 신고·차단 단추 없음');
  assert.match(html, /class="[^"]*profile-more[^"]*"[^>]*aria-label="사람 동작 더 보기"/);
  assert.ok(html.indexOf('profile-more') < html.indexOf('즐겨찾는 사람에 추가') && html.indexOf('즐겨찾는 사람에 추가') < html.indexOf('메시지 보내기'), '⋯ 왼쪽, 오른쪽에 즐겨찾기·메시지 보내기');
  assert.match(html, /<button type="button" class="icon-btn profile-fav" aria-label="즐겨찾는 사람에 추가" aria-pressed="false">/, '즐겨찾기는 글 단추가 아니라 ☆ 아이콘 하나');
  const loading = renderToStaticMarkup(React.createElement(ProfileDialog, { ...base, person: { userId: 8, name: '' }, lines: [], load: 'loading' }));
  assert.match(loading, /profile-sk-name/);
  assert.doesNotMatch(loading, /이름을 알 수 없어요/);
  const failed = renderToStaticMarkup(React.createElement(ProfileDialog, { ...base, person: { userId: 8, name: '' }, lines: [], load: 'failed', onRetry() {} }));
  assert.match(failed, /아직 불러오지 못했어요\./, '창 안은 중립 한 줄');
  assert.doesNotMatch(failed, /다시 시도|role="alert"/, '까닭과 ↻ 는 앱 맨 위 안내 띠');
  assert.match(src('dialogs/ProfileDialog.jsx'), /useScreenFail\(load === 'failed' \? t\('account\.profileCard\.loadFailed'\) : '', onRetry\)/);
  const s = src('dialogs/ProfileDialog.jsx');
  // 차단·차단 해제는 지금처럼 확인을 받은 뒤
  assert.match(s, /\{asking && <Confirm title=\{blocked \? t\('misc\.block\.askUnblock'/);
  assert.match(s, /run: \(\) => setAsking\(true\)/);
  assert.match(src('components/Rail.jsx'), /openProfile\(\{ userId: id, person: u \? \{ name: u\.name, title: u\.title, email: u\.email[^}]*\} : null \}\)/);
});

test('U-029: 목록 줄 ⋯·우클릭에 새 창에서 열기(머리 ↗ 를 옮김), App 은 같은 창 열기로', () => {
  assert.match(src('components/Sidebar.jsx'), /onNewWindow=\{r\.joined \? \(id\) => onRoomAction\(id, 'newWindow'\) : null\}/);
  assert.match(src('App.jsx'), /if \(type === 'newWindow'\) return window\.room\.openRoomWindow\(id\)\.catch\(\(e\) => notify\(e\.message, null, 'error'\)\);/);
});

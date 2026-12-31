import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { readKoSource } from './koSource.mjs';
import { chatActiveRoom, chatCloseTarget, chatDesk, chatDropPreview, chatDropZone, chatGeometry, chatLeaves, chatPaneOf, chatRooms, initialChatDesk, restoreClosedChat, captureClosedChat } from '../src/lib/chatDesk.js';
import { chatDeskStorageKey, isChatDeskStorageKey, readChatDesk, savedChatDesk, writeChatDesk } from '../src/lib/chatDeskStorage.js';
import { reduceChatDesk } from '../src/lib/useChatDesk.js';
import { sessionKeys } from '../src/lib/draftKey.js';
import { createRoomCache } from '../src/lib/roomCache.js';
import { sessionDropZone } from '../src/lib/sessionDrop.js';

const act = (state, type, data = {}) => chatDesk(state, { type, ...data });
const open = (state, ...rooms) => rooms.reduce((s, room) => act(s, 'open', { room }), state);
const panes = s => chatLeaves(s).map(pid => s.panes[pid].tabs);
const memory = () => {
  const data = new Map();
  return { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)), removeItem: k => data.delete(k), data };
};

test('대화를 열면 포커스 칸의 탭으로 열리고, 이미 열린 대화는 그 칸·탭으로 옮겨 간다', () => {
  let s = open(initialChatDesk(), 1, 2, 3);
  assert.deepEqual(panes(s), [[1, 2, 3]]);
  assert.equal(chatActiveRoom(s), 3);
  s = act(s, 'split', { direction: 'columns' });
  // 작업 화면과 같게: 지금 칸은 보이던 대화를 두고, 새 칸에 이 칸의 다른 탭(가장 뒤)을 옮겨 보이며 포커스가 새 칸으로 감
  assert.deepEqual(panes(s), [[1, 3], [2]]);
  assert.equal(chatActiveRoom(s), 2);
  s = open(s, 4);
  assert.deepEqual(panes(s), [[1, 3], [2, 4]]);
  s = open(s, 1); // 다른 칸에 열린 대화: 새 탭을 만들지 않고 그 칸으로 포커스
  assert.deepEqual(panes(s), [[1, 3], [2, 4]]);
  assert.equal(s.focus, chatLeaves(s)[0]);
  assert.equal(chatActiveRoom(s), 1);
  assert.equal(act(s, 'open', { room: 1 }), s); // 같은 선택이면 그대로
  assert.equal(act(s, 'open', { room: 0 }), s); // 잘못된 대화 번호
  assert.equal(act(s, 'open', { room: '1' }), s);
});

test('탭을 닫으면 오른쪽(없으면 왼쪽) 탭이 보이고, 칸의 마지막 탭을 닫으면 그 칸이 사라진다', () => {
  let s = act(open(initialChatDesk(), 1, 2, 3), 'select', { room: 2 });
  s = act(s, 'close', { room: 2 });
  assert.deepEqual(panes(s), [[1, 3]]);
  assert.equal(chatActiveRoom(s), 3);
  s = act(s, 'close', { room: 3 });
  assert.equal(chatActiveRoom(s), 1);
  s = act(s, 'split', { direction: 'rows' }); // 탭이 하나뿐이면 새 칸은 빈 칸
  assert.deepEqual(panes(s), [[1], []]);
  assert.equal(chatCloseTarget(s), 'pane');
  s = act(open(s, 5), 'close', { room: 5 }); // 빈 칸에 열었다 닫으면 그 칸이 사라지고 포커스는 이웃 칸
  assert.deepEqual(panes(s), [[1]]);
  assert.equal(chatActiveRoom(s), 1);
  s = act(s, 'close', { room: 1 }); // 하나뿐인 칸은 빈 칸으로 남음
  assert.deepEqual(panes(s), [[]]);
  assert.equal(chatCloseTarget(s), 'window');
});

test('가장자리에 놓으면 그 방향으로 칸을 나누고, 가운데에 놓으면 그 칸으로 옮긴다', () => {
  let s = open(initialChatDesk(), 1, 2, 3);
  s = act(s, 'drop', { room: 2, target: { pane: 0, zone: 'right' } });
  assert.deepEqual(panes(s), [[1, 3], [2]]);
  assert.equal(s.layout.direction, 'columns');
  assert.equal(chatActiveRoom(s), 2);
  s = act(s, 'drop', { room: 7, target: { pane: 0, zone: 'top' } }); // 목록에서 끌어온 대화
  assert.deepEqual(panes(s), [[7], [1, 3], [2]]);
  assert.equal(s.layout.first.direction, 'rows');
  s = act(s, 'drop', { room: 7, target: { pane: 2, zone: 'center' } }); // 탭 하나뿐인 칸에서 옮기면 그 칸이 사라짐
  assert.deepEqual(panes(s), [[1, 3], [2, 7]]);
  assert.equal(chatActiveRoom(s), 7);
  s = act(s, 'drop', { room: 1, target: { pane: 1, zone: 'center', index: 0 } }); // 탭 줄의 자리까지
  assert.deepEqual(panes(s), [[3], [1, 2, 7]]);
  s = act(s, 'drop', { room: 7, target: { pane: 1, zone: 'center', index: 0 } }); // 같은 칸 안에서 순서 바꾸기
  assert.deepEqual(panes(s), [[3], [7, 1, 2]]);
  assert.equal(act(s, 'drop', { room: 7, target: { pane: 9, zone: 'left' } }), s); // 없는 칸
  assert.equal(act(s, 'drop', { room: 7, target: { pane: 0, zone: 'middle' } }), s);
});

test('하나뿐인 탭을 자기 칸 가장자리에 놓으면 이웃 칸과 자리·방향을 바꾸고, 나눌 수 없으면 그대로', () => {
  let s = act(open(initialChatDesk(), 1, 2), 'split', { direction: 'columns' }); // [[2],[1]]
  const [left, right] = chatLeaves(s);
  s = act(s, 'drop', { room: 1, target: { pane: 1, zone: 'top' } });
  assert.equal(s.layout.direction, 'rows');
  assert.deepEqual(chatLeaves(s), [right, left]);
  const single = open(initialChatDesk(), 1);
  assert.equal(act(single, 'drop', { room: 1, target: { pane: 0, zone: 'left' } }), single);
  assert.equal(chatDropPreview(single, 1, { pane: 0, zone: 'left' }, 800, 600), null); // 바뀌는 것이 없으면 미리보기도 없음
});

test('끌어 놓기 미리보기는 실제로 놓을 때의 칸 사각형을 쓰고, 칸 계산은 작업 화면과 같다', () => {
  const s = open(initialChatDesk(), 1, 2);
  const rect = chatDropPreview(s, 1, { pane: 0, zone: 'left' }, 1000, 600);
  assert.equal(rect.x, 0);
  assert.ok(rect.width < 520 && rect.width > 480);
  assert.equal(rect.height, 600);
  // 좁은 칸(540 미만)은 위·아래에만 놓기(sessionDropZone 그대로)
  assert.equal(sessionDropZone(500, 600, 10, 300, true), 'center');
  const split = act(s, 'split', { direction: 'columns' });
  const g = chatGeometry(split, 1000, 600);
  assert.equal(g.panes.length, 2);
  assert.equal(g.dividers.length, 1);
  assert.ok(g.panes[0].width >= 250 && g.panes[1].width >= 250);
  // 최소 크기보다 좁으면 캔버스가 넓어져 스크롤(작업 화면과 같은 한계)
  let many = split;
  for (let i = 0; i < 4; i++) many = act(many, 'split', { direction: 'columns' });
  assert.ok(chatGeometry(many, 1000, 600).width > 1000);
});

test('분할 해제·칸 닫기는 다른 칸의 탭을 남은 칸에 이어 붙이고, 크기·방향을 바꾼다', () => {
  let s = act(open(initialChatDesk(), 1, 2, 3), 'split', { direction: 'columns' });
  s = act(s, 'resize', { ratio: 0.9 });
  assert.equal(s.layout.ratio, 0.77); // 작업 화면과 같은 한계
  assert.equal(act(s, 'resize', { ratio: 0.77 }), s);
  s = act(s, 'orient', { direction: 'rows' });
  assert.equal(s.layout.direction, 'rows');
  const unsplit = act(s, 'unsplit');
  assert.deepEqual(panes(unsplit), [[2, 1, 3]]);
  assert.equal(chatActiveRoom(unsplit), 2);
  const closed = act(s, 'closePane');
  assert.deepEqual(panes(closed), [[1, 3, 2]]);
  assert.equal(chatActiveRoom(closed), 3);
});

test('볼 수 없게 된 대화는 모든 칸에서 닫고, 비게 된 칸은 없앤다', () => {
  let s = act(open(initialChatDesk(), 1, 2, 3), 'split', { direction: 'columns' });
  s = open(s, 4);
  s = act(s, 'prune', { keep: id => id !== 2 && id !== 4 });
  assert.deepEqual(panes(s), [[1, 3]]);
  assert.equal(act(s, 'prune', { keep: () => true }), s);
  assert.deepEqual(chatRooms(s), [1, 3]);
});

test('탭을 고르지 않은 칸(워크스페이스 바꿈)과 ⌘W 대상', () => {
  let s = act(open(initialChatDesk(), 1, 2), 'deselect');
  assert.equal(chatActiveRoom(s), null);
  assert.deepEqual(panes(s), [[1, 2]]);
  assert.equal(chatCloseTarget(s), 'none'); // 탭은 있지만 보이는 대화가 없으면 창을 닫지 않음
  s = act(s, 'select', { room: 2 });
  assert.equal(chatCloseTarget(s), 'tab');
});

test('닫은 탭 다시 열기는 원래 칸의 원래 자리에, 칸이 없으면 포커스 칸에 연다', () => {
  let s = act(open(initialChatDesk(), 1, 2, 3), 'split', { direction: 'columns' }); // [[1,3],[2]]
  const right = chatLeaves(s)[1];
  let state = { key: 'k', desk: s, closed: [] };
  state = reduceChatDesk(state, { key: 'k', action: { type: 'close', room: 1, remember: true } });
  assert.deepEqual(panes(state.desk), [[3], [2]]);
  assert.equal(state.closed.length, 1);
  state = reduceChatDesk(state, { key: 'k', action: { type: 'restoreClosed' } });
  assert.deepEqual(panes(state.desk), [[1, 3], [2]]);
  assert.equal(chatActiveRoom(state.desk), 1);
  assert.equal(state.closed.length, 0);
  // 칸이 사라졌으면 포커스 칸에
  const record = captureClosedChat(s, 2);
  const gone = act(act(s, 'close', { room: 2 }), 'focus', { pane: chatLeaves(s)[0] });
  assert.equal(gone.panes[right], undefined);
  assert.deepEqual(panes(restoreClosedChat(gone, record)), [[1, 3, 2]]);
  // 다른 계정의 동작은 받지 않고, 다시 열린 대화는 목록에서 빠짐
  assert.equal(reduceChatDesk(state, { key: 'other', action: { type: 'open', room: 9 } }), state);
  state = reduceChatDesk(state, { key: 'k', action: { type: 'close', room: 3, remember: true } });
  state = reduceChatDesk(state, { key: 'k', action: { type: 'open', room: 3 } });
  assert.equal(state.closed.length, 0);
  const same = reduceChatDesk(state, { key: 'k', action: { type: 'prune', keep: () => true } });
  assert.equal(same, state); // 바뀌는 것이 없으면 같은 상태(정리 효과가 다시 그리지 않게)
});

test('저장한 배치를 계정마다 복원하고, 손상·중복·없는 칸은 바로잡는다', () => {
  const store = memory();
  const key = chatDeskStorageKey('https://ohabout.example', 7);
  assert.ok(isChatDeskStorageKey(key));
  assert.equal(chatDeskStorageKey('', 7), '');
  let s = act(open(initialChatDesk(), 1, 2, 3), 'split', { direction: 'rows' });
  writeChatDesk(key, s, store);
  assert.deepEqual(readChatDesk(key, store), s);
  writeChatDesk(key, initialChatDesk(), store); // 빈 배치는 지움
  assert.equal(store.data.has(key), false);
  store.setItem(key, '{broken');
  assert.deepEqual(readChatDesk(key, store), initialChatDesk());
  // 같은 대화가 두 칸에 · 없는 칸을 가리키는 잎 · 잘못된 번호
  const fixed = savedChatDesk({
    layout: { direction: 'columns', ratio: 2, first: 'p1', second: { direction: 'rows', ratio: 0.5, first: 'p2', second: 'p9' } },
    panes: { p1: { tabs: [1, 2, 'x', -3], active: 5 }, p2: { tabs: [2, 4], active: 4 }, bad: { tabs: [8] } },
    focus: 'p9', seq: 1,
  });
  assert.deepEqual(fixed.panes, { p1: { tabs: [1, 2], active: 1 }, p2: { tabs: [4], active: 4 } });
  assert.deepEqual(chatLeaves(fixed), ['p1', 'p2']);
  assert.equal(fixed.layout.ratio, 0.77);
  assert.equal(fixed.focus, 'p1');
  assert.ok(fixed.seq >= 2);
  assert.deepEqual(savedChatDesk({ layout: [1, 2], panes: {} }), initialChatDesk());
  // 로그아웃하면 이 Mac 에 남기지 않음
  assert.deepEqual(sessionKeys([key, 'other']), [key]);
});

test('방 캐시는 다른 칸에 미리 보이는 방을 오래 안 봤어도 버리지 않는다', () => {
  const cache = createRoomCache(2);
  cache.put(1, { snap: { room: { id: 1 } } });
  cache.hold([1]);
  cache.put(2, { snap: { room: { id: 2 } } });
  cache.put(3, { snap: { room: { id: 3 } } });
  assert.deepEqual(cache.ids().sort(), [1, 3]);
  cache.hold([]);
  cache.put(4, { snap: { room: { id: 4 } } });
  assert.deepEqual(cache.ids(), [3, 4]);
});

test('대화 화면은 작업 화면의 분할 트리·칸 계산·끌어 놓기 훅을 그대로 쓰고, 포커스 칸만 실제 대화를 그린다', () => {
  const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const lib = read('src/lib/chatDesk.js');
  assert.match(lib, /from '\.\/sessionTree\.js'/);
  assert.match(lib, /from '\.\/sessionGeometry\.js'/);
  const desk = read('src/components/ChatDesk.jsx');
  assert.match(desk, /useSessionDrag\(\{\n\s+rootRef: appRef, desk: dragDesk, zone: '\[data-chat-drop-zone\]', geometry: chatGeometry, mins: minsOf, preview: dropPreview, zoneOf: chatDropZone, anyTabBar: true,/);
  assert.match(desk, /if \(focused\) return live;/);
  assert.match(desk, /<ChatPreview key=\{pane\.active\}/);
  assert.match(read('src/components/Sidebar.jsx'), /data-drag-source="list" data-drag-id=\{r\.id\}/);
  const app = read('src/App.jsx');
  // ⌘1~9 는 채널 보기에서도 포커스 칸의 n번째 탭(작업 화면과 같음)
  assert.match(app.slice(app.indexOf('function runChat'), app.indexOf('const chatRows')), /if \(\/\^tab\[1-9\]\$\/\.test\(command\)\) \{\n\s+const room = pane\.tabs\[Number\(command\.slice\(3\)\) - 1\];/);
  assert.match(read('src/components/TerminalWorkspace.jsx'), /if \(!visible && onChatCommand\?\.\(command\)\) return true;\n\s+if \(command === 'reopen'\)/);
});

test('미리보기 칸은 대화 캐시를 읽기 전용으로 그리고, 글은 누를 수 없다', () => {
  const css = readFileSync(new URL('../src/chatDesk.css', import.meta.url), 'utf8');
  assert.match(css, /\.chat-preview \.thread-inner \{ pointer-events: none; \}/);
  const src = readFileSync(new URL('../src/components/ChatPreview.jsx', import.meta.url), 'utf8');
  // 글 카드는 실제 대화와 같은 값으로 그리되(높이가 같게) 누르는 함수는 자리만 채움, 입력칸은 실제와 같은 모양(ComposerShell, inert)
  assert.match(src, /onOpenTask: NONE, onToast: NONE,/);
  assert.match(src, /\{canPost && <ComposerShell /);
  assert.doesNotMatch(src, /chat\.preview\.tap/);
  assert.equal(chatPaneOf(open(initialChatDesk(), 4), 4), 'p1');
});

test('배포 전 점검: 작업 화면의 워크스페이스 바꾸기·보관한 대화·마지막 탭 뒤 ⌘⇧T·캐시 비우기·옆 칸 없음', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  // 작업을 보는 중에는 setCurrentId(null) 이 포커스 칸을 비우지 않음(대화로 돌아오면 마지막 대화)
  assert.match(app, /if \(id == null\) \{ if \(mainViewRef\.current === 'chat'\) chatAct\.current\(\{ type: 'deselect' \}\); return; \}/);
  // 보관 목록을 펼치지 않았으면 보관한 대화 번호를 한 번 받아 둔 뒤에 정리(받기 전에는 정리하지 않음)
  assert.match(app, /api\('GET', '\/api\/rooms\?archived=1'\)\.then\(\(a\) => \{\n\s+if \(gen !== sessionGen\.current\) return;\n\s+archivedIds\.current = /);
  assert.match(app, /keep: \(id\) => listed\.has\(id\) \|\| archivedKnown\.has\(id\) \|\| id === currentRef\.current/);
  // 마지막 탭을 닫은 뒤의 ⌘⇧T 는 대화 탭을 먼저 다시 엶
  const run = app.slice(app.indexOf('function runChat'), app.indexOf('const chatRows'));
  assert.ok(run.indexOf("command === 'reopen' && chatCanReopen") < run.indexOf('if (!chatTabCount(chatDesk) && leaves.length === 1) return false;'));
  // 옆 칸이 없으면 ⌘⌥ 방향키를 받지 않음
  assert.match(run, /leaves\.length < 2 \|\| !viewport\) return false;/);
  assert.match(run, /if \(to === from \|\| \(swap && pane\.active == null\)\) return false;/);
  // 캐시를 비우면(열쇠 바뀜·내 자료 삭제) 미리보기를 다시 받고, 내 자료 삭제는 배치도 지움
  assert.equal((app.match(/roomCache\.current\.clear\(\);[^\n]*\n\s+setPreviewTick\(\(n\) => n \+ 1\)/g) || []).length, 2);
  assert.match(app, /dispatchChat\(\{ type: 'reset' \}\);/);
  // 미리보기를 받지 못하면 2초·5초·15초 뒤에 다시, 그 뒤에는 칸 가운데 짧은 글 + [다시 시도](2026-12-23)
  assert.match(app, /const PREVIEW_RETRY = \[2000, 5000, 15000\];/);
  assert.match(readKoSource(new URL('../src/components/ChatDesk.jsx', import.meta.url), 'utf8'), /<LoadFail key=\{pane\.active\} onRetry=\{\(\) => onRetryPreview\(pane\.active\)\} \/>/);
  // 탭 고르기로 바뀐 방은 openRoom 과 같게 앞 방의 글 표시·할 일을 버림
  assert.match(app, /if \(openedVia\.current !== currentId && currentId != null\) \{\n\s+setFocus\(null\);\n\s+pendingThread\.current = null;/);
});

test('탭 제목: 대화·에이전트 탭 모두 한 줄로 줄이고("…"), 전체 이름은 말풍선(title)과 단추 글자로', () => {
  const css = readFileSync(new URL('../src/home.css', import.meta.url), 'utf8');
  assert.match(css, /\.desk-tab-group \.desk-tab-name \{ flex: 0 1 auto; min-width: 0; line-height: var\(--lh-tight\); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;/);
  assert.match(css, /\.desk-tab-group \{ flex: none; max-width: 224px;/);
  const chat = readKoSource(new URL('../src/components/ChatDesk.jsx', import.meta.url), 'utf8');
  const desk = readFileSync(new URL('../src/components/SessionDesk.jsx', import.meta.url), 'utf8');
  assert.match(chat, /title=\{\[unread \? `\$\{name\} · \$\{unreadText\}` : name, focused && i < 9 \? `⌘\$\{i \+ 1\}` : ''\]\.filter\(Boolean\)\.join\(' · '\)\}/);
  assert.match(chat, /<span className="desk-tab-name">\{name\}<\/span>/);
  assert.match(desk, /title=\{\[name\(tab\), /);
  assert.match(desk, /<span className="desk-tab-name">\{name\(tab\)\}<\/span>/);
});

test('탭 줄: 두 화면 같은 40px·여백, 빈 곳은 창 끌기(두 번 누르면 확대), 탭·단추만 누르는 자리', () => {
  const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  const home = readFileSync(new URL('../src/home.css', import.meta.url), 'utf8');
  const chat = readFileSync(new URL('../src/chatDesk.css', import.meta.url), 'utf8');
  assert.match(styles, /--tab-h: 44px;/);
  assert.match(chat, /\.chat-tabbar \{[^}]*height: var\(--tab-h\); padding: 0 8px 0 0;/);
  // 탭 줄 바탕은 본문과 같은 토큰(--bg, 막대·목록의 회색 면과 나뉨). 지금 탭은 밑줄로, 탭 줄 아래는 옅은 선
  assert.match(chat, /\.chat-tabbar \{[^}]*box-shadow: inset 0 -1px 0 var\(--line-soft\); background: var\(--bg\); \}/); // 구분선은 안쪽 그림자: 지금 탭(40px)이 본문과 틈 없이 이어짐
  assert.match(home, /\.session-desk-toolbar \{[^}]*background: var\(--bg\); -webkit-app-region: drag; \}/);
  assert.doesNotMatch(chat + home, /\.(chat-tabbar|session-desk-toolbar) \{[^}]*--side-bg/);
  assert.match(home, /\.desk-tab-group\.current \{ border-bottom-color: var\(--accent\); background: var\(--surface\);/);
  assert.match(home, /\.session-desk-toolbar \{[^}]*height: var\(--tab-h\); gap: 4px; padding: 0 8px 0 0;[^}]*-webkit-app-region: drag; \}/);
  assert.match(chat, /\.chat-pane\[data-top\] :is\(\.chat-tabbar, \.chat-tabs\) \{ -webkit-app-region: drag; \}/);
  assert.match(chat, /\.chat-tabbar button, \.chat-tabs \.desk-tab-group \{ -webkit-app-region: no-drag; \}/);
  assert.match(home, /\.desk-tabs \{ -webkit-app-region: drag; \}\n\.session-desk-toolbar button, \.desk-tabs \.desk-tab-group \{ -webkit-app-region: no-drag; \}/);
  assert.match(home, /\.desk-tabs \{[^}]*scrollbar-width: none; \}/);
  // 고른 탭 위의 알약(.slide-thumb)은 탭 줄의 drag 를 물려받으면 고른 탭(과 ×)을 창 끌기로 덮어 실제 마우스로 눌리지 않아요.
  // 표시의 바탕 규칙은 Mac·폰 공용 ui/slide.css 에 있어요.
  const slide = readFileSync(new URL('../src/ui/slide.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(slide, /\.slide-thumb \{[^}]*-webkit-app-region: no-drag;/);
  // 머리 줄의 끌기 영역 위에 뜨는 층(알림 줄·메뉴·창·핀볼 창)도 끌기에서 빼야 실제 마우스로 눌려요.
  assert.match(styles, /\.toast, \.menu, \.overlay, \.page, \.marble-win, [^{]*\{ -webkit-app-region: no-drag; \}/);
});

test('막대와 옆 칸: 막대는 위 막대 아래에서 시작하는 떠 있는 유리 면(칸 76, 목록을 접어도 같은 너비), 옆 칸은 바탕 위', () => {
  const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  const home = readFileSync(new URL('../src/home.css', import.meta.url), 'utf8');
  assert.match(styles, /\.rail \{ position: relative; isolation: isolate; width: var\(--rail-col\); flex: none; display: flex; flex-direction: column; align-items: center; box-sizing: border-box; padding: 9px 8px 14px 16px; \}/);
  assert.doesNotMatch(styles.match(/\.rail \{[^}]*\}/)[0], /border-right/);
  // 막대·목록 바탕은 불투명(밝게 #eef0f3, 어둡게 흑연 #1b1e25), 그 사이 선은 글자색 9~10%. 값은 theme/tokens.css 에만 있음(2026-12 글라스 개편)
  const tokens = readFileSync(new URL('../src/theme/tokens.css', import.meta.url), 'utf8');
  assert.match(tokens, /--side-bg: #eef0f3;\n\s+--side-line: rgba\(20,28,48,\.09\);/);
  assert.match(tokens, /--side-bg: #1b1e25;\n\s+--side-line: rgba\(238,240,243,\.1\);/);
  assert.match(tokens, /--bg: #14171d;/);
  assert.doesNotMatch(styles + home, /sidebar-glass/);
  // 목록이 없거나 접히거나 닫히는 중이어도 막대 칸은 같은 너비·같은 면(목록 유무로 막대 바탕·너비를 바꾸는 규칙이 없음)
  assert.doesNotMatch(styles + readFileSync(new URL('../src/shell.css', import.meta.url), 'utf8'), /\)\) > \.rail/);
  assert.doesNotMatch(styles.match(/\.rail \{[^}]*\}/)[0], /transition/);
  // 지금 화면 표시는 강조색 채움 하나(.slide-thumb.tile), 열린 메뉴의 단추는 중립 동그라미
  assert.match(styles, /\.rail-btn\.on \{ background: var\(--rail-on\); color: var\(--ink\); \}/);
  assert.match(readFileSync(new URL('../src/interact.css', import.meta.url), 'utf8'), /\.slide-thumb\.tile \{ background: var\(--accent\); box-shadow: var\(--shadow-thumb\); border-radius: var\(--r-chrome\); \}/);
  assert.match(styles, /\.sidebar \{ position: relative; z-index: 1; width: var\(--side-w\);[^}]*background: var\(--side-bg\); border-right: 1px solid var\(--line-soft\); \}/);
  assert.match(home, /\.solo-list \{ position: relative; width: var\(--side-w\);[^}]*border-right: 1px solid var\(--line-soft\); background: var\(--side-bg\); \}/);
  // 에이전트 목록 자리는 본문 바탕을 비워 막대·대화 목록과 같은 창 바탕 위에 놓임
  assert.match(home, /\.main\.home\.solo:has\(> \.solo-body:not\(\.list-closed\):not\(\.narrow\)\) \{ background: linear-gradient\(to right, transparent var\(--side-w\), var\(--bg\) var\(--side-w\)\); \}/);
});

test('빈 칸에 놓기: 열린 대화가 없는 빈 화면·비어 있는 칸은 가장자리에 놓아도 그 칸에 엶(미리보기도 같은 자리)', () => {
  const empty = initialChatDesk();
  for (const zone of ['left', 'right', 'top', 'bottom', 'center']) assert.equal(chatDropZone(empty, 0, zone), 'center');
  assert.equal(chatDropZone(empty, 0, null), null); // 칸 밖
  const next = chatDesk(empty, { type: 'drop', room: 5, target: { pane: 0, zone: chatDropZone(empty, 0, 'left') } });
  assert.deepEqual(next.panes.p1, { tabs: [5], active: 5 });
  assert.equal(chatLeaves(next).length, 1);
  assert.deepEqual(chatDropPreview(empty, 5, { pane: 0, zone: 'center' }, 800, 600), { x: 0, y: 0, width: 800, height: 600, path: '' });
  // 탭이 있는 칸은 예전처럼 가장자리에 놓으면 나눔
  const one = open(initialChatDesk(), 1);
  assert.equal(chatDropZone(one, 0, 'left'), 'left');
  // 나눈 뒤 비어 있는 칸도 그 칸에 엶(빈 칸을 남기며 다시 나누지 않게)
  const split = act(one, 'split', { direction: 'columns' }); // [[1],[]]
  assert.equal(chatDropZone(split, 1, 'right'), 'center');
  assert.equal(chatDropZone(split, 0, 'right'), 'right');
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  // 대화 보기면 열린 대화가 없어도 탭·분할 화면(놓을 곳)을 그리고, 빈 칸은 탭 줄 없이 App 의 안내를 보임
  assert.match(app, /const chatShown = !config\.windowRoomId && mainView === 'chat' && !!user;/);
  const desk = readKoSource(new URL('../src/components/ChatDesk.jsx', import.meta.url), 'utf8');
  assert.match(desk, /const blank = !split && !pane\.tabs\.length;/);
  assert.match(desk, /if \(blank\) return live;/);
  assert.match(desk, /\{!blank && <div className="chat-tabbar">/);
  assert.match(readFileSync(new URL('../src/lib/useSessionDrag.js', import.meta.url), 'utf8'), /const asked = latest\.current\.zoneOf\(desk, pane, sessionDropZone\(/);
});

test('칸 하나 = 카드 하나: 탭 줄이 카드 위를 가로로 다 쓰고, 그 아래 [본문 | 옆 칸]이 세로 선 하나로만 나뉨(요소는 그대로, CSS grid)', () => {
  const shell = readFileSync(new URL('../src/shell.css', import.meta.url), 'utf8');
  const desk = readKoSource(new URL('../src/components/ChatDesk.jsx', import.meta.url), 'utf8');
  // 요소 자리는 그대로: 탭 줄과 본문은 .chat-pane-main 안, 옆 칸은 그 형제(실제 채팅·옆 칸이 다시 만들어지지 않게)
  assert.match(desk, /<div className="chat-pane-main">[\s\S]*\{!blank && <div className="chat-tabbar">[\s\S]*<div className="chat-pane-body">[\s\S]*<\/div>\n\s+<\/div>\n\s+\{paneSides\(pid, focused, inner\)\}/);
  // 칸은 grid(1줄: 탭 줄, 2줄: 본문·옆 칸들), 탭 줄이 있으면 .chat-pane-main 은 풀려(display: contents) 탭 줄·본문이 칸의 grid 에 바로 놓임
  assert.match(shell, /\.desk-canvas > \.chat-pane \{[^}]*display: grid; grid-template-columns: minmax\(0, 1fr\) repeat\(4, auto\); grid-template-rows: auto minmax\(0, 1fr\); \}/);
  assert.match(shell, /\.chat-pane > \.chat-pane-main:has\(> \.chat-tabbar\) \{ display: contents; \}/);
  // 탭 줄 너비 = 칸 전체(모든 열), 분할 단추도 칸 오른쪽 끝
  assert.match(shell, /\.chat-pane > \.chat-pane-main > \.chat-tabbar \{ grid-row: 1; grid-column: 1 \/ -1; min-width: 0; \}/);
  assert.match(shell, /\.chat-pane > \.chat-pane-main:has\(> \.chat-tabbar\) > \.chat-pane-body \{ grid-row: 2; grid-column: 1;/);
  // 옆 칸은 탭 줄 아래(2줄)에서 시작해 채널 머리 줄과 같은 줄: 첫 줄 높이도 머리 줄(--head-h)과 같음
  assert.match(shell, /\.chat-pane > \.pane:not\(\.float\) \{ grid-row: 2; margin: 0; \}/);
  assert.match(shell, /:is\(\.chat-pane, \.app\.popout\) > \.pane > \.compact-pane-switch \{ height: var\(--head-h\);/);
  // [작업 공간 | 채널 정보]의 고른 칸은 묶음 바탕에서 네 둘레 모두 3 안쪽: 바탕과 여백이 같은 --tk-* 를 쓰고, 어디서도 여백이나 바탕 자리를 따로 적지 않아요
  const track = shell.match(/\n\.compact-pane-switch \{([^}]*)\}/)[1];
  assert.match(track, /padding: calc\(var\(--tk-t\) \+ 3px\) calc\(var\(--tk-r\) \+ 3px\) calc\(var\(--tk-b\) \+ 3px\) calc\(var\(--tk-l\) \+ 3px\);/);
  assert.match(shell, /\.compact-pane-switch::before \{[^}]*inset: var\(--tk-t\) var\(--tk-r\) var\(--tk-b\) var\(--tk-l\);/);
  for (const file of ['src/shell.css', 'src/chatFidelity.css']) {
    const rules = [...readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]*\.compact-pane-switch(?:::before)?)\s*\{([^}]*)\}/g)].filter(([, sel]) => !/^\s*\.compact-pane-switch(?:::before)?$/.test(sel.split('}').at(-1)));
    assert.ok(rules.length, file);
    for (const [, sel, body] of rules) assert.doesNotMatch(body, /(?:^|[;\s])(?:padding|padding-[a-z]+|top|right|bottom|left|inset):/, `${file} ${sel.trim()}`);
  }
  assert.match(shell, /:is\(\.chat-pane, \.app\.popout\) > \.pane-thread > \.thread-panel > \.panel-head \{ height: var\(--head-h\);/);
  // 옆 칸의 따로 된 모서리·그림자·틈은 없음(카드 아래 모서리에 닿는 것만 안쪽 둥글기)
  assert.doesNotMatch(shell, /> \.pane:not\(\.float\) \{ margin-left: var\(--gap-card\); \}/);
  assert.match(shell, /\.chat-pane > \.pane:not\(\.float\):not\(\.pane-ai\.left\), \.chat-pane > \.pane:not\(\.float\):not\(\.pane-ai\.left\) > \.side-panel \{ border-bottom-right-radius: var\(--r-in\); \}/);
  // 겹쳐 뜨는 옆 칸도 그 칸의 카드 안, 탭 줄 아래에서
  assert.match(shell, /\.chat-pane > \.pane\.float \{ top: calc\(1px \+ var\(--tab-h\)\); right: calc\(var\(--gap-card\) \+ 1px\); bottom: calc\(var\(--gap-card\) \+ 1px\);/);
  assert.match(shell, /\.chat-pane:not\(\[data-top\]\) > \.pane\.float \{ top: calc\(1px \+ var\(--tab-h\)\); \}/);
  assert.match(readFileSync(new URL('../src/workspace-layout.css', import.meta.url), 'utf8'), /calc\(var\(--pane-w, 100%\) - var\(--gap-card, 8px\) - 1px - var\(--float-w, 0px\)\)/);
});

test('배치 계산은 카드 안 너비: 칸 너비에서 칸 오른쪽 8 + 카드 테두리 2 를 빼고(별도 창은 9 × 2), 칸 기준으로 나란히 놓은 본문 360·옆 칸 260 이상', async () => {
  const { PANE_GAPS, POPOUT_GAPS, CHAT_MIN, PANE_SIDE_MIN, CHAT_COMPACT_MIN, PANEL_COMPACT_MIN, chatPaneMin, computeLayout, paneArea } = await import('../src/lib/layout.js');
  assert.equal(PANE_GAPS, 8 + 2);
  assert.equal(POPOUT_GAPS, 2 * (8 + 1));
  assert.equal(chatPaneMin({ side: true }), CHAT_MIN + PANE_SIDE_MIN + PANE_GAPS);
  // 칸 너비 w 에서 본문 실제 너비 = w - 10 - 옆 칸 너비(옆 칸 왼쪽 선 1 은 옆 칸 너비 안)
  for (let w = 300; w <= 1400; w += 3) {
    for (const squeeze of [true, false]) {
      const l = computeLayout({ width: paneArea(w, 0, 0, PANE_GAPS), sidebar: 0, ai: true, aiWidth: 372, squeeze });
      // 칸 기준(squeeze false)은 본문·옆 칸을 줄이지 않아요(2026-12: 240·180 으로 눌러 단추가 넘치던 것). 한 책상은 예전처럼 240·180 까지 함께 줄임
      if (l.aiMode === 'dock' && !squeeze) assert.ok(w - PANE_GAPS - l.aiWidth >= CHAT_MIN && l.aiWidth >= PANE_SIDE_MIN, `${w}: ${w - PANE_GAPS - l.aiWidth}|${l.aiWidth}`);
      if (l.aiMode === 'dock' && squeeze && w >= CHAT_COMPACT_MIN + PANEL_COMPACT_MIN + PANE_GAPS) assert.ok(w - PANE_GAPS - l.aiWidth >= CHAT_COMPACT_MIN && l.aiWidth >= PANEL_COMPACT_MIN, `${w} 한 책상`);
      if (!squeeze) assert.equal(l.aiMode === 'dock', w >= chatPaneMin({ side: true }), `칸 ${w}: 칸 최소 너비부터 나란히`);
    }
  }
  // 채팅 책상은 칸 너비에서 같은 만큼 뺀 너비로 미리보기 칸의 옆 칸을 정하고, App 은 같은 함수(paneArea)로 뺌
  const desk = readKoSource(new URL('../src/components/ChatDesk.jsx', import.meta.url), 'utf8');
  assert.match(desk, /const inner = Math\.max\(0, rect\.width - PANE_GAPS\);/);
  assert.match(desk, /\{paneBody\(pid, focused, blank, inner\)\}/);
  assert.match(desk, /\{paneSides\(pid, focused, inner\)\}/);
});

test('별도 창도 [본문 | 옆 칸]이 카드 하나(창 안쪽 틀 하나, 옆 칸은 왼쪽 선만)', () => {
  const shell = readFileSync(new URL('../src/shell.css', import.meta.url), 'utf8');
  assert.match(shell, /\.app\.popout \{ isolation: isolate; padding: calc\(var\(--gap-card\) \+ 1px\); padding-top: calc\(var\(--gap-card\) \+ 1px \+ var\(--note-h\)\); \}/);
  assert.match(shell, /\.app\.popout::after \{ content: ''; position: absolute; z-index: -1; inset: calc\(var\(--gap-card\) \+ var\(--note-h\)\) var\(--gap-card\) var\(--gap-card\); background: var\(--bg\); border: 1px solid var\(--line\); border-radius: var\(--r-card\); box-shadow: var\(--shadow-card\);/);
  assert.match(shell, /\.app\.popout:has\(> \.pane:not\(\.float\):not\(\.pane-ai\.left\)\) > :is\(\.main, \.skel-host\) \{ border-top-right-radius: 0; border-bottom-right-radius: 0; \}/);
  assert.match(shell, /\.app\.popout > \.pane:not\(\.float\) \{ margin: 0; \}/);
});

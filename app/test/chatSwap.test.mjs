// 채팅 칸끼리 자리 바꾸기(MSP-02): 본문 가운데 = 바꾸기, 탭 줄 = 그 칸의 탭으로 넣기. 에이전트 책상과 같은 뜻이고, 어떤 대화도 탭 뒤로 가려지지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chatActionGrows, chatDesk, chatDropPreview, chatDropZone, chatGeometry, chatLeaves, initialChatDesk } from '../src/lib/chatDesk.js';
import { deskDropZone, sessionDesk } from '../src/lib/sessionDesk.js';
import { neighborPane } from '../src/lib/sessionGeometry.js';
import { loadAllLocales, setLocale, t as tNow } from '../core/i18n/index.mjs';

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const act = (s, type, x = {}) => chatDesk(s, { type, ...x });
const open = (s, room, x = {}) => act(s, 'open', { room, ...x });
const view = (s) => chatLeaves(s).map((pid) => `${pid === s.focus ? '>' : ''}${s.panes[pid].tabs.map((r) => (r === s.panes[pid].active ? `*${r}` : r)).join(' ')}`);
// [1 | 2]: 둘째에 포커스
const two = () => act(open(initialChatDesk(), 1), 'drop', { room: 2, target: { pane: 0, zone: 'right' } });

test('두 칸: 본문 가운데에 놓으면 서로 자리를 바꾸고 포커스는 옮긴 대화를 따라감', () => {
  const s = two();
  assert.deepEqual(view(s), ['*1', '>*2']);
  assert.equal(chatDropZone(s, 0, 'center', 2), 'swap');
  const next = act(s, 'drop', { room: 2, target: { pane: 0, zone: 'swap' } });
  assert.deepEqual(view(next), ['>*2', '*1']);
  assert.deepEqual(next.layout, s.layout); // 나눈 모양·비율은 그대로
  assert.deepEqual(chatDropPreview(s, 2, { pane: 0, zone: 'swap' }, 1000, 600), chatGeometry(next, 1000, 600).panes[0]);
  assert.deepEqual(view(act(next, 'swap', { pane: chatLeaves(next)[1] })), ['*1', '>*2']); // 단축키·메뉴: 지금 보이는 대화를 고른 칸과. 두 번이면 제자리
});

test('탭이 여러 개인 칸: 보이던 두 대화만 서로의 탭 자리로, 뒤에 있던 탭은 그 칸에 남음', () => {
  let s = two();
  s = act(s, 'drop', { room: 3, target: { pane: 0, zone: 'center', index: 0 } }); // [*3 1 | 2]
  s = act(s, 'select', { room: 1, pane: chatLeaves(s)[0] });
  s = act(s, 'drop', { room: 4, target: { pane: 1, zone: 'center' } }); // [3 *1 | 2 *4]
  assert.deepEqual(view(s), ['3 *1', '>2 *4']);
  const next = act(s, 'swap', { pane: chatLeaves(s)[0] });
  assert.deepEqual(view(next), ['>3 *4', '2 *1']);
});

test('바꿀 짝이 없으면 탭으로 넣기: 뒤에 있던 탭·아직 안 연 대화·자기 칸, 빈 칸은 그 칸에 놓기', () => {
  let s = act(two(), 'drop', { room: 3, target: { pane: 1, zone: 'center' } }); // [*1 | 2 *3]
  assert.equal(chatDropZone(s, 0, 'center', 2), 'join'); // 뒤에 있던 탭
  assert.equal(chatDropZone(s, 0, 'center', 9), 'join'); // 목록에서 끌어 온 새 대화
  assert.equal(chatDropZone(s, 0, 'center', 3), 'swap');
  assert.equal(chatDropZone(s, 1, 'center', 3), 'center'); // 자기 칸
  assert.equal(chatDropZone(s, 0, 'left', 3), 'left'); // 가장자리는 그대로 나누기
  assert.deepEqual(view(act(s, 'drop', { room: 2, target: { pane: 0, zone: 'join' } })), ['>1 *2', '*3']);
  // 탭 줄(차례 index)에 놓기는 예전처럼 그 칸의 탭
  assert.deepEqual(view(act(s, 'drop', { room: 3, target: { pane: 0, zone: 'center', index: 0 } })), ['>*3 1', '*2']);
  s = act(s, 'split', { direction: 'columns' }); // 뒤 탭(2)이 새 칸으로
  s = act(act(s, 'split', { direction: 'columns' }), 'focus', { pane: chatLeaves(s)[0] });
  const blank = chatLeaves(s).findIndex((pid) => !s.panes[pid].tabs.length);
  assert.ok(blank >= 0);
  assert.equal(chatDropZone(s, blank, 'center', 1), 'center');
  // 단축키로 빈 칸과 바꾸기: 나눈 모양은 그대로, 빈 칸이 원래 자리로
  const before = view(s);
  const next = act(s, 'swap', { pane: chatLeaves(s)[blank] });
  assert.equal(chatLeaves(next).length, chatLeaves(s).length);
  assert.equal(view(next)[blank], '>*1');
  assert.equal(view(next)[0], '');
  assert.equal(before[0], '>*1');
});

test('미리보기 탭도 바꾸면 고정 탭이 되고, 남은 칸의 미리보기 표시는 그대로', () => {
  let s = act(open(initialChatDesk(), 1, { preview: true }), 'drop', { room: 2, target: { pane: 0, zone: 'right' } });
  assert.equal(s.panes[chatLeaves(s)[0]].preview, 1);
  const next = act(s, 'swap', { pane: chatLeaves(s)[0] });
  assert.deepEqual(view(next), ['>*2', '*1']);
  assert.ok(chatLeaves(next).every((pid) => next.panes[pid].preview == null));
  s = two();
  assert.equal(act(s, 'swap', { pane: s.focus }), s); // 자기 칸
  assert.equal(act(initialChatDesk(), 'swap', { pane: 'p9' }).seq, 1);
});

test('에이전트 책상: 가운데 놓기는 그대로 서로 바꾸기이고, 미리 보기 글만 바꾸기로 구분', () => {
  let s = { tabs: [], panes: [null], activePane: 0, direction: 'columns', ratio: 0.5 };
  s = sessionDesk(s, { type: 'open', tab: { id: 'a', kind: 'chat' } });
  s = sessionDesk(sessionDesk(s, { type: 'split', direction: 'columns' }), { type: 'open', tab: { id: 'b', kind: 'chat' }, pane: 1 });
  assert.equal(deskDropZone(s, 0, 'center', 'b'), 'swap');
  assert.equal(deskDropZone(s, 1, 'center', 'b'), 'center');
  assert.equal(deskDropZone(s, 0, 'center', 'z'), 'center');
  assert.equal(deskDropZone(s, 0, 'top', 'b'), 'top');
  assert.deepEqual(sessionDesk(s, { type: 'drop', id: 'b', source: 'tab', target: { pane: 0, zone: 'swap' } }).panes, ['b', 'a']);
});

test('에이전트 책상 셋 이상: 제 탭을 제 칸 가장자리에 놓아도 빈 칸이 생기지 않음(MSP-09)', () => {
  let s = { tabs: [], panes: [null], activePane: 0, direction: 'columns', ratio: 0.5 };
  for (const [i, id] of ['a', 'b', 'c'].entries()) {
    s = sessionDesk(s, { type: 'open', tab: { id, kind: 'chat' }, pane: i });
    if (i < 2) s = sessionDesk(s, { type: 'split', direction: 'columns' });
  }
  for (const zone of ['left', 'top', 'bottom', 'right']) assert.deepEqual(sessionDesk(s, { type: 'drop', id: 'a', source: 'tab', target: { pane: 0, zone } }).panes, ['a', 'b', 'c'], zone);
  // 뒤에 있던 탭이 있으면 예전처럼 그 탭과 나눔
  const more = sessionDesk(sessionDesk(s, { type: 'open', tab: { id: 'd', kind: 'chat' }, pane: 1 }), { type: 'focus', pane: 0 });
  assert.equal(sessionDesk(more, { type: 'drop', id: 'a', source: 'tab', target: { pane: 0, zone: 'top' } }).panes.length, 4);
});

test('옆 칸 고르기(메뉴): 오른쪽 → 왼쪽 → 아래 → 위 차례로 맞닿은 칸과 그 방향', () => {
  const cols = chatGeometry(two(), 1000, 600).panes;
  assert.deepEqual(neighborPane(cols, 0), { pane: 1, direction: 'right' });
  assert.deepEqual(neighborPane(cols, 1), { pane: 0, direction: 'left' });
  const rows = chatGeometry(act(open(initialChatDesk(), 1), 'drop', { room: 2, target: { pane: 0, zone: 'bottom' } }), 1000, 600).panes;
  assert.deepEqual(neighborPane(rows, 0), { pane: 1, direction: 'down' });
  assert.deepEqual(neighborPane(rows, 1), { pane: 0, direction: 'up' });
  assert.equal(neighborPane(cols.slice(0, 1), 0), null);
});

test('화면 연결: 단축키·두 책상의 메뉴·미리 보기 글(한국어·영어)', async () => {
  await loadAllLocales();
  const app = src('src/App.jsx');
  assert.match(app, /if \(swap\) dispatchChat\(\{ type: 'swap', pane: leaves\[to\] \}\);/);
  for (const [f, key] of [['ChatDesk', /t\('chat\.desk\.swap'\)/], ['SessionDesk', /t\('session\.desk\.swap'\)/]]) {
    const s = src(`src/components/${f}.jsx`);
    assert.match(s, /neighborPane\(geometry\.panes, /, f);
    assert.match(s, key, f);
  }
  assert.match(src('src/lib/useSessionDrag.js'), /tTable\('misc\.drag', \['left', 'right', 'top', 'bottom', 'center', 'join', 'swap'\]\)/);
  for (const [lang, join, swap] of [['ko', '이 칸의 탭으로 넣기', '이 칸과 자리 바꾸기'], ['en', 'Add as a tab in this pane', 'Swap with this pane']]) {
    setLocale(lang);
    assert.equal(tNow('misc.drag.join'), join);
    assert.equal(tNow('misc.drag.swap'), swap);
    assert.equal(tNow('chat.desk.swap'), tNow('session.desk.swap'));
    assert.equal(tNow('chat.desk.joinNext'), lang === 'ko' ? '옆 칸에 탭으로 넣기' : 'Add as a tab in adjacent pane');
    assert.equal(tNow('chat.desk.joinNext'), tNow('session.desk.joinNext'));
  }
  setLocale('ko');
});

test('⌘D 를 이어 누르면 다른 칸에 남은 뒤 탭을 새 칸에 보이고, 하나도 없을 때만 빈 칸(MSP-08)', () => {
  let s = open(open(open(open(initialChatDesk(), 1), 2), 3), 4); // [1 2 3 *4]
  s = act(s, 'split', { direction: 'columns' });
  assert.deepEqual(view(s), ['1 2 *4', '>*3']);
  s = act(s, 'split', { direction: 'columns' }); // 새 칸(3 하나)에서 이어 누름
  assert.deepEqual(view(s), ['1 *4', '*3', '>*2']);
  s = act(s, 'split', { direction: 'rows' });
  assert.deepEqual(view(s), ['*4', '*3', '*2', '>*1']);
  s = act(s, 'split', { direction: 'rows' });
  assert.deepEqual(view(s), ['*4', '*3', '*2', '*1', '>']);
  // 이 칸에 뒤 탭이 있으면 이 칸 것이 먼저, 없으면 가까운 칸 것이 먼저
  let near = act(open(open(initialChatDesk(), 1), 2), 'drop', { room: 5, target: { pane: 0, zone: 'right' } }); // [1 *2 | 5]
  near = act(open(near, 6), 'drop', { room: 7, target: { pane: 1, zone: 'right' } }); // [1 *2 | 5 *6 | 7]
  assert.deepEqual(view(act(near, 'split', { direction: 'columns' })), ['1 *2', '*6', '*7', '>*5']);
});

test('옆 칸에 탭으로 넣기(메뉴): 두 책상 모두 그 칸에 이 탭을 보이고, 원래 있던 것은 탭으로 남음', () => {
  assert.deepEqual(view(act(two(), 'drop', { room: 2, target: { pane: 0, zone: 'join' } })), ['>1 *2']);
  let s = sessionDesk(sessionDesk({ tabs: [], panes: [null], activePane: 0, direction: 'columns', ratio: 0.5 }, { type: 'open', tab: { id: 'a', kind: 'chat' } }), { type: 'split', direction: 'columns' });
  s = sessionDesk(s, { type: 'open', tab: { id: 'b', kind: 'chat' }, pane: 1 });
  s = sessionDesk(sessionDesk(s, { type: 'split', direction: 'rows' }), { type: 'open', tab: { id: 'c', kind: 'chat' }, pane: 2 }); // [a | b / c]
  const joined = sessionDesk(s, { type: 'drop', id: 'c', source: 'tab', target: { pane: 0, zone: 'join' } });
  assert.deepEqual([joined.panes, joined.activePane, joined.tabs.map((x) => x.id)], [['c', 'b'], 0, ['a', 'b', 'c']]);
  const back = sessionDesk(s, { type: 'drop', id: 'a', source: 'tab', target: { pane: 1, zone: 'join' } });
  assert.deepEqual([back.panes, back.activePane], [['a', 'c'], 0]);
  // 메뉴 줄: 단축키 표시 없이 자리 바꾸기 바로 아래
  for (const [f, key] of [['ChatDesk', 'chat'], ['SessionDesk', 'session']]) {
    assert.match(src(`src/components/${f}.jsx`), new RegExp(`t\\('${key}\\.desk\\.swap'\\)\\}</MenuItem>\\}\\n\\s*\\{swapWith && <MenuItem onClick=[^\\n]*zone: 'join'[^\\n]*t\\('${key}\\.desk\\.joinNext'\\)`), f);
  }
});

test('에이전트 책상 한 칸·탭 하나: 제 가장자리에 놓아도 빈 칸이 생기지 않음(채팅 책상과 같게)', () => {
  const one = sessionDesk({ tabs: [], panes: [null], activePane: 0, direction: 'columns', ratio: 0.5 }, { type: 'open', tab: { id: 'a', kind: 'chat' } });
  for (const zone of ['left', 'top', 'bottom', 'right']) assert.equal(sessionDesk(one, { type: 'drop', id: 'a', source: 'tab', target: { pane: 0, zone } }), one, zone);
  const solo = open(initialChatDesk(), 1);
  for (const zone of ['left', 'top', 'bottom', 'right']) assert.equal(act(solo, 'drop', { room: 1, target: { pane: 0, zone } }), solo, zone);
});

test('창은 칸이 늘 때만 넓힘: 이미 있는 칸 사이로 옮기기만 하면 그대로', () => {
  const s = two();
  assert.equal(chatActionGrows(s, { type: 'drop', room: 2, target: { pane: 0, zone: 'left' } }), false);
  assert.equal(chatActionGrows(s, { type: 'drop', room: 9, target: { pane: 0, zone: 'left' } }), true);
  assert.equal(chatActionGrows(s, { type: 'split', direction: 'columns' }), true);
  assert.match(src('src/App.jsx'), /if \(paneCount > paneCountWas\.current\) askRoom\(\); paneCountWas\.current = paneCount;/);
});

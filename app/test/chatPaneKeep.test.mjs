// 칸이 저절로 비지 않게(MSP-01·03·06·07): 빈 칸에서 분할 해제, 옆 칸의 보관한 채널, 워크스페이스를 바꿨다 돌아오기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { archiveAsk, chatActiveRoom, chatDesk, chatLeaves, initialChatDesk } from '../src/lib/chatDesk.js';
import { createRoomCache } from '../src/lib/roomCache.js';
import { initialDesk, sessionDesk } from '../src/lib/sessionDesk.js';

const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
const act = (s, type, x = {}) => chatDesk(s, { type, ...x });
const open = (s, ...rooms) => rooms.reduce((d, room) => act(d, 'open', { room }), s);
const view = (s) => chatLeaves(s).map((pid) => `${pid === s.focus ? '>' : ''}${s.panes[pid].tabs.map((r) => (r === s.panes[pid].active ? `*${r}` : r)).join(' ')}`);

test('빈 칸에서 분할 해제하면 보던 대화가 그대로 보임(MSP-01)', () => {
  for (const direction of ['columns', 'rows']) {
    const s = act(open(initialChatDesk(), 1), 'split', { direction });
    assert.deepEqual(view(s), ['*1', '>']);
    assert.deepEqual(view(act(s, 'unsplit')), ['>*1'], direction);
  }
  // 세 칸: 맞닿은 칸(칸 닫기로 포커스가 갈 칸)에 보이던 대화
  let s = act(open(initialChatDesk(), 1), 'drop', { room: 2, target: { pane: 0, zone: 'right' } });
  s = act(s, 'split', { direction: 'rows' });
  assert.deepEqual(view(s), ['*1', '*2', '>']);
  assert.deepEqual(view(act(s, 'unsplit')), ['>1 *2']);
  // 보이는 대화가 있는 칸은 예전 그대로
  assert.deepEqual(view(act(act(s, 'focus', { pane: chatLeaves(s)[0] }), 'unsplit')), ['>*1 2']);
});

test('에이전트도 같음: 빈 칸에서 분할 해제하면 첫 칸이 아니라 바로 옆에서 보던 작업이 남음', () => {
  const desk = (d, type, x = {}) => sessionDesk(d, { type, ...x });
  let d = desk(initialDesk(), 'open', { tab: { id: 'solo:claude:a', kind: 'chat' } });
  d = desk(d, 'open', { tab: { id: 'solo:claude:b', kind: 'chat' } });
  d = desk(d, 'drop', { id: 'solo:claude:b', source: 'tab', target: { pane: 0, zone: 'right' } });
  assert.deepEqual(d.panes, ['solo:claude:a', 'solo:claude:b']);
  for (const direction of ['columns', 'rows']) {
    const s = desk(d, 'split', { direction });
    assert.deepEqual([s.panes, s.activePane], [['solo:claude:a', 'solo:claude:b', null], 2]);
    assert.deepEqual(desk(s, 'unsplit').panes, ['solo:claude:b'], direction);
  }
  // 옆 칸도 비었으면 보이는 작업 하나, 보이는 작업이 있는 칸은 예전 그대로
  const wide = desk(desk(d, 'split', { direction: 'rows' }), 'split', { direction: 'rows' });
  assert.deepEqual(wide.panes.slice(2), [null, null]);
  assert.ok(desk(wide, 'unsplit').panes[0]);
  assert.deepEqual(desk(desk(wide, 'focus', { pane: 0 }), 'unsplit').panes, ['solo:claude:a']);
});

test('옆 칸에 보이는 방은 목록에서 빠져도(보관) 캐시에서 버리지 않고, 버려 막힌 방도 다시 보일 때 받음(MSP-03)', () => {
  const cache = createRoomCache(5);
  for (const id of [1, 2, 3]) cache.put(id, { snap: { room: { id } } });
  cache.hold([2]);
  cache.keep((id) => id === 1);
  assert.deepEqual(cache.ids().sort(), [1, 2]);
  cache.put(3, { snap: { room: { id: 3 } } });
  assert.equal(cache.has(3), false); // 화면에 없는 빠진 방은 예전처럼 막음
  cache.hold([]);
  cache.keep((id) => id === 1);
  assert.deepEqual(cache.ids(), [1]);
  // 미리 보기가 받기 전에 막힌 것을 풂
  const from = app.indexOf('previewLoads.current.add(id);');
  assert.match(app.slice(from, from + 300), /previewLoads\.current\.add\(id\);\n\s+cache\.allow\(id\);/);
});

test('보관했는지 모르는 방은 보관 목록을 다시 받아 확인한 뒤에만 탭을 닫음(MSP-07)', () => {
  const none = { ids: new Set(), asked: new Set() };
  assert.deepEqual(archiveAsk([5], null, null), [5]); // 아직 받지 않음
  assert.deepEqual(archiveAsk([5], null, { ids: new Set([5]), asked: new Set() }), []); // 보관한 방으로 앎
  assert.deepEqual(archiveAsk([5, 6], [{ id: 5 }], none), [6]); // 펼친 보관함에 있는 방
  assert.deepEqual(archiveAsk([6], null, { ids: new Set(), asked: new Set([6]) }), []); // 물었는데 보관한 방이 아님: 정리해도 됨
  assert.match(app, /const ask = archiveAsk\(missing, archived, known\);/);
});

test('워크스페이스를 바꿨다 돌아오면 비워 둔 칸에 보던 대화가 다시 보임(MSP-06)', () => {
  let s = act(open(initialChatDesk(), 1), 'drop', { room: 2, target: { pane: 0, zone: 'right' } });
  s = act(s, 'focus', { pane: chatLeaves(s)[0] });
  const away = act(s, 'space', { clear: true, back: null });
  assert.equal(chatActiveRoom(away), null);
  assert.deepEqual(view(away), ['>1', '*2']);
  assert.deepEqual(view(act(away, 'space', { clear: false, back: 1 })), ['>*1', '*2']);
  // 그사이 이 칸에서 다른 워크스페이스의 대화(9)를 열었어도
  const other = open(away, 9);
  assert.deepEqual(view(act(other, 'space', { clear: true, back: 1 })), ['>*1 9', '*2']);
  // 그사이 다른 칸을 눌러 돌아왔으면 포커스는 그 칸, 비웠던 칸만 되살림
  const clicked = act(away, 'focus', { pane: chatLeaves(s)[1] });
  assert.deepEqual(view(act(clicked, 'space', { clear: false, back: 1 })), ['*1', '>*2']);
  // 닫은 탭·이미 보이는 칸은 건드리지 않음
  assert.equal(act(s, 'space', { clear: false, back: 1 }), s);
  assert.equal(act(s, 'space', { clear: false, back: 77 }), s);
  assert.match(app, /chatAct\.current\(\{ type: 'space', clear: [^\n]*, back: leftTabs\.current\.get\(sp\.id\) \?\? null \}\);/);
});

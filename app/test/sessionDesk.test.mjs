import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deskCloseTarget, initialDesk, sessionDesk } from '../src/lib/sessionDesk.js';
import { approvalPlacement } from '../src/lib/aiParts.js';
import { sessionDropZone } from '../src/lib/sessionDrop.js';

const action = (state, type, data = {}) => sessionDesk(state, { type, ...data });
const open = (state, id, kind = 'chat', pane) => action(state, 'open', { tab: { id, kind }, pane });

test('⌘W 한 번은 현재 탭, 빈 분할 칸, 빈 홈 창 중 한 곳만 닫는다', () => {
  let desk = open(initialDesk(), '업무');
  assert.equal(deskCloseTarget(desk), 'tab');
  desk = action(desk, 'split', { direction: 'rows' });
  assert.equal(deskCloseTarget(desk), 'pane');
  desk = action(desk, 'closePane');
  assert.equal(deskCloseTarget(desk), 'tab');
  desk = action(desk, 'close', { id: '업무' });
  assert.equal(deskCloseTarget(desk), 'window');
  assert.equal(deskCloseTarget(action(desk, 'split', { direction: 'columns' })), 'window');
});

test('세션 탭 개수와 화면 분할은 독립적이며 한 세션을 한 칸에서만 표시', () => {
  let s = open(open(open(initialDesk(), '질문'), 'Claude', 'terminal'), 'Codex', 'terminal');
  assert.deepEqual(s.panes, ['Codex']);
  s = action(s, 'split', { direction: 'columns' });
  assert.deepEqual(s.panes, ['Codex', 'Claude']);
  s = action(s, 'select', { id: 'Codex' });
  assert.equal(s.activePane, 0);
  s = action(s, 'select', { id: '질문' });
  assert.deepEqual(s.panes, ['질문', 'Claude']);
  s = action(s, 'split', { direction: 'rows' });
  assert.deepEqual(s.panes, ['질문', 'Codex', 'Claude']);
  s = action(s, 'unsplit');
  assert.deepEqual(s.panes, ['Codex']);
  assert.equal(s.tabs.length, 3);
});

test('첫 질문 전 채팅 탭 이름을 바꾸면 탭 메타가 바뀐다', () => {
  const id = 'solo:llm:fresh';
  const s = action(open(initialDesk(), id), 'renameChat', { id, name: '빈 연결한 모델 QA' });
  assert.equal(s.tabs[0].name, '빈 연결한 모델 QA');
  assert.equal(s.panes[0], id);
});

test('분할 요청 당시의 빈 칸에 비동기 터미널을 열고 닫을 때 다른 칸의 세션을 유지', () => {
  let s = action(open(initialDesk(), '첫 대화'), 'split', { direction: 'columns' });
  assert.deepEqual(s.panes, ['첫 대화', null]);
  s = action(s, 'focus', { pane: 0 });
  s = open(s, '셸', 'terminal', 1);
  assert.deepEqual(s.panes, ['첫 대화', '셸']);
  s = action(s, 'close', { id: '셸' });
  assert.deepEqual(s.panes, ['첫 대화']);
  assert.equal(s.activePane, 0);
  s = action(s, 'close', { id: '첫 대화' });
  assert.deepEqual(s, initialDesk());
});

test('열린 다른 탭을 대체하거나 여러 창에서 같은 세션을 다시 열어도 중복 탭이 생기지 않음', () => {
  let s = open(open(initialDesk(), 'a'), 'b');
  s = action(s, 'split', { direction: 'rows' });
  s = action(s, 'replace', { id: 'a', tab: { id: 'b', kind: 'chat' } });
  assert.deepEqual(s.tabs.map(t => t.id), ['b']);
  assert.deepEqual(s.panes, ['b']);
  assert.equal(open(s, 'b').tabs.length, 1);
  assert.deepEqual(action(s, 'reset'), initialDesk());
});

test('두 칸에 보이는 세션의 승인은 각자 대화에 남고 숨겨진 세션 요청만 상단에 표시', () => {
  const approvals = ['a','b','c'].map((roomId,i) => ({ roomId, id:i + 1 }));
  assert.deepEqual(approvalPlacement(approvals, { currentId: 'a', aiShown: true, visibleScopes: ['a','b'] }), { modal:null, banner:[approvals[2]] });
});

test('새 탭을 채우면 그 자리가 실제 세션이 되고 다른 빈 탭과 분할은 유지', () => {
  let s = open(initialDesk(), '원래 대화');
  s = action(s, 'split', { direction: 'columns' });
  s = open(s, '첫 빈 탭', 'new');
  s = open(s, '둘째 빈 탭', 'new');
  s = action(s, 'open', { tab: { id: '셸', kind: 'terminal' }, pane: 1, replaceBlank: '첫 빈 탭' });
  assert.deepEqual(s.tabs.map(t => t.id), ['원래 대화','셸','둘째 빈 탭']);
  assert.deepEqual(s.panes, ['원래 대화','둘째 빈 탭']);
  s = open(s, '두 번째 대화');
  assert.deepEqual(s.panes, ['원래 대화','두 번째 대화']);
  assert.equal(s.tabs.length,3);
});

test('빈 탭의 플랫폼을 바꿔도 같은 칸을 재사용하고 같은 플랫폼을 다시 고르면 중복 탭을 만들지 않는다', () => {
  let s = action(initialDesk(), 'open', { tab: { id: 'pick:one', kind: 'new', ai: 'claude' } });
  s = action(s, 'platformStart', { id: 'unused', ai: 'codex' });
  assert.deepEqual(s.tabs, [{ id: 'pick:one', kind: 'new', ai: 'codex' }]);
  assert.deepEqual(s.panes, ['pick:one']);
  assert.equal(action(s, 'platformStart', { id: 'unused', ai: 'codex' }), s);
  s = action(s, 'split', { direction: 'columns' });
  s = action(s, 'platformStart', { id: 'pick:two', ai: 'codex' });
  assert.deepEqual(s.panes, ['pick:one', 'pick:two']);
  s = open(s, '터미널', 'terminal');
  s = action(s, 'platformStart', { id: 'pick:three', ai: 'claude' });
  s = open(s, '터미널', 'terminal');
  // 다시 보이지 않는 시작 탭을 사용하려면 먼저 그 탭에서 다른 탭을 선택합니다.
  s = action(s, 'platformStart', { id: 'pick:four', ai: 'claude' });
  s = action(s, 'select', { id: '터미널' });
  const restored = action(s, 'platformStart', { id: 'unused', ai: 'claude' });
  assert.deepEqual(restored.panes, ['pick:one', 'pick:four']);
  assert.equal(restored.tabs.length, s.tabs.length);
  assert.equal(open(restored, '일반 새 탭', 'new').tabs.length, restored.tabs.length + 1);
});

test('분할 크기는 23%~77% 범위로 고정하고 잘못된 값은 기본값을 유지', () => {
  let s = open(open(initialDesk(), 'a'), 'b');
  s = action(s, 'split', { direction: 'columns' });
  s = action(s, 'resize', { ratio: 0.1 });
  assert.equal(s.ratio, 0.23);
  s = action(s, 'resize', { ratio: 0.9 });
  assert.equal(s.ratio, 0.77);
  s = action(s, 'resize', { ratio: Number.NaN });
  assert.equal(s.ratio, 0.5);
});

test('탭을 가운데나 가장자리에 놓아도 탭 순서와 프로세스 탭을 보존한다', () => {
  let s = open(open(initialDesk(), 'solo:claude:a'), '셸', 'terminal');
  s = action(s, 'drop', { source: 'tab', id: 'solo:claude:a', target: { zone: 'right', pane: 0 } });
  assert.deepEqual(s.panes, ['셸', 'solo:claude:a']);
  assert.equal(s.direction, 'columns');
  assert.deepEqual(s.tabs.map(tab => tab.id), ['solo:claude:a', '셸']);
  s = action(s, 'drop', { source: 'tab', id: '셸', target: { zone: 'center', pane: 1 } });
  assert.deepEqual(s.panes, ['solo:claude:a', '셸']);
  assert.equal(s.tabs.find(tab => tab.id === '셸').kind, 'terminal');
});

test('세션 목록에서 새 대화를 가장자리에 놓으면 중복 없이 새 탭을 만든다', () => {
  const s = action(initialDesk(), 'drop', { source: 'list', id: 'solo:codex:session-1', target: { zone: 'bottom', pane: 0 } });
  assert.deepEqual(s.panes, [null, 'solo:codex:session-1']);
  assert.deepEqual(s.tabs, [{ id: 'solo:codex:session-1', kind: 'chat' }]);
  assert.equal(s.direction, 'rows');
});

test('선택한 탭을 끌면 다른 열린 탭과 나란히 놓이고, 첫 칸에 놓으면 두 탭이 교환된다', () => {
  const single = open(open(initialDesk(), 'a'), 'b');
  const right = action(single, 'drop', { source: 'tab', id: 'b', target: { zone: 'right', pane: 0 } });
  assert.deepEqual(right.panes, ['a', 'b']);
  assert.equal(right.activePane, 1);
  const swapped = action(right, 'drop', { source: 'tab', id: 'b', target: { zone: 'center', pane: 0 } });
  assert.deepEqual(swapped.panes, ['b', 'a']);
  assert.equal(swapped.activePane, 0);
  assert.equal(swapped.tabs, single.tabs);
  assert.equal(action(single, 'drop', { source: 'tab', id: '닫힌 탭', target: { zone: 'left', pane: 0 } }), single);
  assert.equal(action(single, 'drop', { source: 'list', id: '외부 파일', target: { zone: 'center', pane: 0 } }), single);
});

test('가운데 이동 규칙은 키보드 세션 교환과 빈 칸 이동에도 재사용된다', () => {
  let s = open(open(initialDesk(), 'a'), 'b');
  s = action(s, 'drop', { source: 'tab', id: 'b', target: { zone: 'right', pane: 0 } });
  // 현재 칸의 세션을 반대 칸으로 옮기면 두 칸이 교환된다.
  s = action(s, 'drop', { source: 'tab', id: 'a', target: { zone: 'center', pane: 1 } });
  assert.deepEqual(s.panes, ['b', 'a']);
  assert.equal(s.activePane, 1);
  // 대상이 빈 칸이면 원래 자리를 비우고 세션만 이동한다.
  s = action(s, 'split', { direction: 'rows' });
  s = action(s, 'drop', { source: 'tab', id: 'a', target: { zone: 'center', pane: 2 } });
  assert.deepEqual(s.panes, ['b', null, 'a']);
  assert.equal(s.activePane, 2);
});

test('포인터는 본문 바깥에서 무시되고 좁은 화면에서는 위·아래·가운데만 제안한다', () => {
  assert.equal(sessionDropZone(1000, 600, -2, 30), null);
  assert.equal(sessionDropZone(1000, 600, 20, 30, true), 'top');
  assert.equal(sessionDropZone(1000, 600, 490, 280, true), 'center');
  assert.equal(sessionDropZone(240, 140, 239, 80), 'right');
  assert.equal(sessionDropZone(240, 140, 140, 130, true), 'bottom');
});

test('분할 트리에 없는 칸으로 드롭하면 기존 상태를 유지한다', () => {
  const state = {
    tabs: ['a', 'b', 'c', 'd'].map(id => ({ id, kind: 'chat' })),
    panes: ['a', null, null, null],
    activePane: 0,
    direction: 'columns',
    ratio: 0.5,
  };
  assert.equal(sessionDesk(state, {
    type: 'drop',
    id: 'a',
    source: 'tab',
    target: { pane: 2, zone: 'left' },
  }), state);
});

test('중첩 분할은 DFS 칸 순서와 각 부모의 방향·비율을 유지한다', () => {
  let s = open(open(open(initialDesk(), 'a'), 'b'), 'c');
  s = action(s, 'split', { direction: 'columns' });
  s = action(s, 'split', { direction: 'rows' });
  assert.ok(s.layout);
  s = action({ ...s, layout: { direction: 'columns', ratio: 0.6, first: 'a', second: { direction: 'rows', ratio: 0.4, first: 'b', second: 'c' } } }, 'orient', { direction: 'columns', path: '1' });
  assert.deepEqual(s.panes, ['a', 'b', 'c']);
  assert.equal(s.layout.second.direction, 'columns');
  s = action(s, 'resize', { path: '1', ratio: 0.31 });
  assert.equal(s.layout.second.ratio, 0.31);
  const closed = action(s, 'closePane', { pane: 2 });
  assert.deepEqual(closed.panes, ['a', 'b']);
  assert.equal(closed.layout, undefined);
});

test('중첩 트리에서 숨긴 세션을 가장자리에 놓고 가운데로 옮겨도 중복이 없다', () => {
  const state = { ...open(open(open(initialDesk(), 'a'), 'b'), 'c'), layout: { direction: 'columns', ratio: 0.5, first: 'a', second: { direction: 'rows', ratio: 0.5, first: 'b', second: null } }, panes: ['a', 'b', null], activePane: 1 };
  const dropped = action(state, 'drop', { source: 'list', id: 'solo:claude:new-session', target: { zone: 'bottom', pane: 1 } });
  assert.deepEqual(dropped.panes, ['a', 'b', 'solo:claude:new-session', null]);
  const moved = action(dropped, 'drop', { source: 'tab', id: 'a', target: { zone: 'center', pane: 2 } });
  assert.equal(new Set(moved.panes.filter(Boolean)).size, moved.panes.filter(Boolean).length);
  assert.equal(moved.tabs.filter(t => t.id === 'a').length, 1);
});

test('열린 셸과 빈칸을 함께 둔 네 칸에서 비동기 교체·이동·닫기는 다른 빈칸을 없애지 않는다', () => {
  let s = open(initialDesk(), '셸', 'terminal');
  s = action(s, 'split', { direction: 'columns' });
  s = action(s, 'split', { direction: 'rows' });
  s = action(s, 'focus', { pane: 0 });
  s = action(s, 'split', { direction: 'rows' });
  assert.deepEqual(s.panes, ['셸',null,null,null]);
  s = open(s, '선택창', 'new', 2);
  s = action(s, 'focus', { pane: 3 });
  s = action(s, 'replace', { id:'선택창', tab:{kind:'terminal', id:'다른 셸'} });
  assert.deepEqual(s.panes, ['셸',null,'다른 셸',null]);
  assert.equal(s.activePane,3);
  s = action(s, 'closePane');
  assert.deepEqual(s.panes, ['셸',null,'다른 셸']);
  const moved = action(s, 'drop', {source:'tab', id:'다른 셸', target:{pane:0,zone:'top'}});
  assert.deepEqual(moved.panes, ['다른 셸','셸',null]);
  assert.equal(moved.activePane,0);
  assert.equal(moved.tabs,s.tabs);
});

test('탭 순서를 바꿔도 분할 칸과 활성 세션은 그대로다', () => {
  let s = open(initialDesk(), 'a');
  s = action(s, 'split', { direction: 'columns' });
  s = open(s, 'b', 'chat', 1);
  s = action(s, 'split', { direction: 'rows' });
  s = open(s, 'c', 'chat', 2);
  const before = [...s.panes];
  s = action(s, 'focus', { pane: 1 });
  s = action(s, 'reorder', { id: 'c', to: 0 });
  assert.deepEqual(s.tabs.map(tab => tab.id), ['c', 'a', 'b']);
  assert.deepEqual(s.panes, before);
  assert.equal(s.activePane, 1);
  s = action(s, 'reorder', { id: 'c', to: 2 });
  assert.deepEqual(s.tabs.map(tab => tab.id), ['a', 'b', 'c']);
});

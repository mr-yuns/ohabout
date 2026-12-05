import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SVC_MAX_PANES, initialSvcDesk, readSvcDesk, savedSvcDesk, svcActiveBot, svcBots, svcDesk, svcDeskStorageKey, svcDropPreview, svcDropZone, svcLeaves, svcPaneOf, writeSvcDesk, isSvcDeskStorageKey } from '../src/lib/svcDesk.js';
import { chatDeskStorageKey, isChatDeskStorageKey } from '../src/lib/chatDeskStorage.js';
import { sessionKeys } from '../src/lib/draftKey.js';

const act = (state, type, data = {}) => svcDesk(state, { type, ...data });
const open = (state, ...bots) => bots.reduce((s, room) => act(s, 'open', { room }), state);
const panes = (s) => svcLeaves(s).map((pid) => s.panes[pid].tabs);
const memory = () => {
  const data = new Map();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k), data };
};

test('봇을 열면 탭이 되고, 같은 봇은 한 칸에만 열린다', () => {
  let s = open(initialSvcDesk(), 1, 2, 3);
  assert.deepEqual(panes(s), [[1, 2, 3]]);
  assert.equal(svcActiveBot(s), 3);
  s = act(s, 'drop', { room: 1, target: { pane: 0, zone: 'right' } });
  assert.deepEqual(panes(s), [[2, 3], [1]]);
  s = act(s, 'drop', { room: 1, target: { pane: 0, zone: 'center' } });
  assert.deepEqual(panes(s), [[2, 3, 1]], '같은 봇을 다른 칸 가운데에 놓으면 옮겨 가고 빈 칸은 없어진다');
});

test('가장자리에 놓으면 그 쪽에 새 칸이 생긴다(왼쪽·오른쪽 = 좌우, 위·아래 = 상하)', () => {
  const base = open(initialSvcDesk(), 1, 2);
  const left = act(base, 'drop', { room: 1, target: { pane: 0, zone: 'left' } });
  assert.deepEqual(panes(left), [[1], [2]]);
  assert.equal(left.layout.direction, 'columns');
  const bottom = act(base, 'drop', { room: 2, target: { pane: 0, zone: 'bottom' } });
  assert.deepEqual(panes(bottom), [[1], [2]]);
  assert.equal(bottom.layout.direction, 'rows');
});

test('칸은 최대 3개: 넘게 놓으면 놓은 칸의 탭으로 열리고, 나누기 메뉴도 막힌다', () => {
  assert.equal(SVC_MAX_PANES, 3);
  let s = open(initialSvcDesk(), 1, 2, 3, 4);
  s = act(s, 'drop', { room: 1, target: { pane: 0, zone: 'right' } });
  s = act(s, 'drop', { room: 2, target: { pane: 1, zone: 'right' } });
  assert.equal(svcLeaves(s).length, 3);
  assert.equal(svcDropZone(s, 0, 'right'), 'center');
  assert.equal(svcDropZone(s, 0, 'center'), 'center');
  const four = act(s, 'drop', { room: 4, target: { pane: 0, zone: 'left' } });
  assert.equal(svcLeaves(four).length, 3);
  assert.ok(svcPaneOf(four, 4), '놓은 봇은 어느 칸에든 열린다');
  assert.equal(act(s, 'split', { direction: 'columns' }), s);
});

test('탭을 모두 닫으면 칸이 없어지고 하나뿐인 칸은 빈 칸으로 남는다', () => {
  let s = open(initialSvcDesk(), 1, 2);
  s = act(s, 'drop', { room: 2, target: { pane: 0, zone: 'right' } });
  s = act(s, 'close', { room: 2 });
  assert.deepEqual(panes(s), [[1]]);
  s = act(s, 'close', { room: 1 });
  assert.deepEqual(panes(s), [[]]);
  assert.equal(svcActiveBot(s), null);
});

test('놓을 자리 미리보기: 바뀌는 것이 없으면 null, 있으면 놓일 칸의 사각형', () => {
  const s = open(initialSvcDesk(), 1, 2);
  const rect = svcDropPreview(s, 1, { pane: 0, zone: 'right' }, 900, 600);
  assert.ok(rect && rect.x > 0 && rect.width < 900, '오른쪽 칸');
  assert.equal(svcDropPreview(s, 2, { pane: 0, zone: 'center' }, 900, 600), null);
});

test('저장: 계정마다 다른 키, 손상·3칸 넘는 값은 처음 배치로', () => {
  const key = svcDeskStorageKey('https://ohabout.example', 7);
  assert.ok(isSvcDeskStorageKey(key));
  assert.ok(!isChatDeskStorageKey(key) && !isSvcDeskStorageKey(chatDeskStorageKey('https://ohabout.example', 7)), '대화 화면 배치와 섞이지 않는다');
  assert.equal(svcDeskStorageKey('', 7), '');
  const storage = memory();
  let s = open(initialSvcDesk(), 5, 6);
  s = act(s, 'drop', { room: 6, target: { pane: 0, zone: 'right' } });
  writeSvcDesk(key, s, storage);
  assert.deepEqual(panes(readSvcDesk(key, storage)), [[5], [6]]);
  storage.setItem(key, '{깨진 값');
  assert.deepEqual(panes(readSvcDesk(key, storage)), [[]]);
  const four = { layout: { direction: 'columns', ratio: 0.5, first: { direction: 'columns', ratio: 0.5, first: 'p1', second: 'p2' }, second: { direction: 'columns', ratio: 0.5, first: 'p3', second: 'p4' } }, panes: { p1: { tabs: [1] }, p2: { tabs: [2] }, p3: { tabs: [3] }, p4: { tabs: [4] } }, focus: 'p1', seq: 4 };
  assert.deepEqual(panes(savedSvcDesk(four)), [[]]);
  assert.deepEqual(svcBots(savedSvcDesk(JSON.parse(JSON.stringify(s)))).sort(), [5, 6]);
});

test('계정 자료를 지울 때 서비스 봇 배치도 지운다', () => {
  const key = svcDeskStorageKey('https://ohabout.example', 7);
  assert.ok(sessionKeys([key, 'theme']).includes(key));
});

test('끌어 놓기: 에이전트 목록 줄(고정한 줄 포함)도 탭 줄에 놓으면 그 자리의 탭으로 열린다', async () => {
  const { readFileSync } = await import('node:fs');
  const drag = readFileSync(new URL('../src/lib/useSessionDrag.js', import.meta.url), 'utf8');
  const home = readFileSync(new URL('../src/components/Home.jsx', import.meta.url), 'utf8');
  assert.match(drag, /source\.dataset\.dragSource === 'list' \? root\.querySelector\(listBar\)/);
  assert.match(home, /listBar: '\.session-desk-toolbar \[data-tab-drop-zone\]'/);
  assert.match(home, /if \(source !== 'list'\) \{ desk\.reorder\(id, to\); return; \}/);
  // 고정한 줄도 끌 수 있다: 줄의 끌기 출발점은 고정 여부와 상관없이 목록 줄
  assert.match(home, /data-drag-source=\{pick \|\| \(row\.channel && !row\.channel\.workspace\) \? undefined : 'list'\}/);
  const svc = readFileSync(new URL('../src/components/ServiceBots.jsx', import.meta.url), 'utf8');
  assert.match(svc, /data-drag-source="list" data-drag-id=\{b\.id\} data-drag-kind="svcbot"/);
});

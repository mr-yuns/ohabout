// 끊긴 채 화면을 다시 불러와도 열어 둔 탭과 머리가 이름을 잃지 않음: 이 Mac 이 이미 아는 방의 이름만 메인에 물어 보임(room:names).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { joinedIn, whenListed, knownRooms, RoomStates } from '../electron/notifyRules.mjs';
import { useKnownRooms } from '../src/lib/useKnownRooms.js';
import { mountMini } from './support/miniDom.mjs';

const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { default: ChatDesk } = await server.ssrLoadModule('/src/components/ChatDesk.jsx');
const h = React.createElement;

test('메인: 방 목록에서 본 이름을 먼저, 없으면 찾기 색인의 이름을. 모르는 방·틀린 번호는 빠지고 종류를 모르면 말하지 않음', () => {
  const states = new RoomStates();
  states.replace([{ id: 1, title: '배포', joined: true }, { id: 2, title: '김하나', kind: 'dm', dm: { userId: 21, active: true }, joined: true }]);
  const index = { rooms: new Map([[1, { title: '옛 이름' }], [3, { title: '점심방' }], [4, { title: '박세찬' }], [5, { title: '' }], [6, { title: '모름' }]]), kinds: new Map([[3, false], [4, true]]) };
  assert.deepEqual(knownRooms([1, 2, 3, 4, 5, 6, 7, -1, '1', null], states, index), [
    { id: 1, title: '배포', dm: null }, { id: 2, title: '김하나', dm: { userId: 21 } },
    { id: 3, title: '점심방', dm: null }, { id: 4, title: '박세찬', dm: {} }, { id: 6, title: '모름' },
  ]);
  assert.deepEqual([knownRooms(null, states, index), knownRooms(Array.from({ length: 300 }, () => 1), states, index).length], [[], 100]);
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /handle\('room:names', async \(ids\) => \{\n  needUser\(\);\n  const epoch = orchestrator\.epoch;\n  await search\.ready;\n  return epoch === orchestrator\.epoch \? knownRooms\(ids, roomStates, search\) : \[\];\n\}\);/, '로그인한 계정의 것만, 기다리는 사이 계정이 바뀌면 주지 않음');
});

/** useKnownRooms 를 그대로 쓰는 화면 */
async function screen(t, ask) {
  const m = await mountMini(t, act);
  const View = ({ userId, ids, rooms }) => { const of = useKnownRooms(userId, ids, rooms, ask); return h('p', null, ids.map((id) => rooms.find((r) => r.id === id)?.title || of(id)?.title || '?').join(' ')); };
  return async (userId, ids, rooms) => { await m.render(h(View, { userId, ids, rooms })); await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); return m.container.textContent; };
}
const names = { 1: '배포', 2: '김하나', 3: '점심방' };
test('화면: 목록에 없는 방만 한 번 묻고, 목록이 오면 그것을 따르며, 탭을 더 열면 그것만큼 다시 물음', async (t) => {
  const asked = []; const show = await screen(t, async (ids) => { asked.push(ids); return ids.filter((id) => names[id]).map((id) => ({ id, title: names[id] })); });
  assert.equal(await show(7, [1, 2, 9, null], []), '배포 김하나 ? ?');
  assert.equal(await show(7, [1, 2, 9, null], []), '배포 김하나 ? ?');
  assert.deepEqual(asked, [[1, 2, 9]]);
  assert.equal(await show(7, [1, 2], [{ id: 1, title: '새 이름' }, { id: 2, title: '김하나' }]), '새 이름 김하나');
  assert.equal(asked.length, 1, '목록이 오면 더 묻지 않음');
  assert.equal(await show(7, [1, 3], [{ id: 1, title: '새 이름' }]), '새 이름 점심방');
  assert.deepEqual(asked.at(-1), [3]);
});
test('화면: 로그인하지 않았으면 묻지 않고, 계정이 바뀌면 앞 계정의 이름을 보이지 않으며, 답을 받지 못해도 그대로 둠', async (t) => {
  const asked = []; let who = { 1: '앞 계정의 방' };
  const show = await screen(t, async (ids) => { asked.push(ids); if (!who) throw new Error('offline'); return ids.filter((id) => who[id]).map((id) => ({ id, title: who[id] })); });
  assert.equal(await show(null, [1], []), '?');
  assert.equal(asked.length, 0);
  assert.equal(await show(7, [1], []), '앞 계정의 방');
  who = null;
  assert.equal(await show(8, [1], []), '?');
  assert.equal(asked.length, 2);
});

const desk = { layout: 'p1', panes: { p1: { tabs: [1, 2, 3], active: 1 } }, focus: 'p1', seq: 1 };
const draw = (props) => renderToStaticMarkup(h(ChatDesk, { desk, rows: [], currentId: 1, visible: true, act() {}, user: { id: 9 }, entryOf: () => null, sidesOf: () => ({}), minsOf: () => ({}), previewPanels: () => null, live: h('i', null, '본문'), ...props }));
const tabs = (html) => [...html.matchAll(/<span class="desk-tab-name">([^<]*)</g)].map((x) => x[1]);
test('탭: 목록도 방 내용도 없으면 이 Mac 이 아는 이름과 얼굴로. 목록이 오면 목록의 것이 먼저', () => {
  const known = { 1: { id: 1, title: '배포', dm: null }, 2: { id: 2, title: '김하나', dm: { userId: 21 } } };
  const html = draw({ knownOf: (id) => known[id] || null });
  assert.deepEqual(tabs(html), ['배포', '김하나', '이름 없음']);
  assert.equal((html.match(/room-tile/g) || []).length, 2, '채널과 모르는 방은 타일');
  assert.equal((html.match(/class="avatar xs/g) || []).length, 1, '다이렉트 메시지는 상대의 얼굴');
  assert.deepEqual(tabs(draw({ knownOf: (id) => known[id] || null, rows: [{ id: 1, title: '새 이름' }] })), ['새 이름', '김하나', '이름 없음']);
});
test('머리: 아직 열지 못한 대화의 뼈대도 같은 이름을 씀', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /const skelRow = rooms\.find\(\(r\) => r\.id === currentId\) \|\| \(archived \|\| \[\]\)\.find\(\(r\) => r\.id === currentId\) \|\| knownOf\(currentId\);/);
  assert.match(app, /const knownOf = useKnownRooms\(user && `\$\{config\.serverUrl\}\|\$\{user\.id\}`, \[\.\.\.chatRooms\(chatDesk\), currentId\], rooms, \(ids\) => window\.room\.roomNames\?\.\(ids\)\);/);
  assert.match(app, /<ChatDesk behind=\{floating\} [^\n]* knownOf=\{knownOf\} /);
});

test('로그인 직후 찾기 색인이 비어 있어도 화면이 받은 채널이면 그 채널의 모델 설정을 읽어요', async () => {
  const { aiOptionScope } = await import('../electron/ipcGuard.mjs');
  const index = { rooms: new Map() };
  const states = new RoomStates();
  const rooms = joinedIn(index, states);
  const read = (roomId) => aiOptionScope('claude', { roomId }, { get: () => null }, rooms);
  assert.throws(() => read(3));
  states.replace([{ id: 3, title: '기획', joined: true }, { id: 4, title: '공개', joined: false }]);
  assert.deepEqual(read(3), { roomId: 3 });
  assert.throws(() => read(4), '들어가지 않은 공개 채널은 그대로 막음');
  index.rooms = new Map([[5, { title: '색인' }]]); // 색인은 목록을 받으면 새 Map 으로 바뀌어요
  assert.deepEqual(read(5), { roomId: 5 });
  states.merge([], [3]);
  assert.throws(() => read(3), '나간 채널');
});

test('로그인 직후 채널 목록이 아직 없으면 올 때까지만 기다리고, 목록이 있으면 바로 돌아와요', async () => {
  const states = new RoomStates();
  const index = { rooms: new Map() };
  setTimeout(() => { index.rooms = new Map([[3, { title: '기획' }]]); }, 15);
  await whenListed(index, states, 3, { ms: 5 });
  assert.equal(joinedIn(index, states).has(3), true);
  await whenListed(index, states, 9, { tries: 1e6, ms: 1000 }); // 목록이 있는데 없는 채널이면 기다리지 않음
  await whenListed({ rooms: new Map() }, states, 9, { tries: 3, ms: 1 }); // 끝내 안 오면 그만둠
});

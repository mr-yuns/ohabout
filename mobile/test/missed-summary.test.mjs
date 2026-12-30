// 채널의 "안 읽은 메시지 N개 · 요약"(ui/MissedChip.jsx): Mac 의 띠와 같은 조건에서 뜨고, 허용을 물은 뒤 내 Mac 에 요약을 맡기고 작업 공간을 열어요
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, phone, quietRoom } from './support/screen.mjs';

const noop = () => {};
const { default: RoomScreen } = await load('ui/RoomScreen.jsx');
await load('ui/Game.jsx');
const quiet = { on: () => noop, off: noop };
let nextRoom = 70;

async function world(t, { unread = 34, ai = 'claude', mac = { sid: 'a'.repeat(24), device: 'MacBook', online: true }, consent = true, dm = null, archived = false, summarize = async () => ({ count: 34, held: 0 }) } = {}) {
  const s = await phone(t), me = { id: 1, name: '나' }, id = (nextRoom += 1);
  const info = { id, title: '배포 준비', kind: dm ? 'dm' : 'chat', spaceId: 1, memberCount: 2, dm, archived };
  const m = (n) => ({ id: n, roomId: id, kind: 'chat', authorId: 5, authorName: '이동료', body: `글 ${n}`, createdAt: '2026-12-20T00:00:00Z' });
  const out = { room: info, me: { userId: 1, ai, lastReadId: 3 }, members: [{ userId: 1, name: '나', ai }, { userId: 5, name: '이동료' }], messages: [m(3), m(4), m(40)], firstUnreadId: 4, unreadCount: unread, pins: [], tasks: [], hasMore: false, hasNewer: false };
  const calls = [], consents = [], said = [], opened = [];
  const remote = { mac, macs: mac ? [mac] : [], macGen: 1, info: async () => ({ ais: [] }), botOptions: async () => ({}), solo: {}, room: { summarize: async (...a) => { calls.push(a); return summarize(...a); } }, ...quiet };
  const room = quietRoom({ epoch: 1, user: me, ...quiet, api: async (method, path) => (new RegExp(`^/api/rooms/${id}\\?`).test(path) ? out : {}), content: { deletedFiles: new Set(), ...quiet }, vault: { roomState: () => 'ready', ...quiet }, remote,
    requestAiConsent: async (g) => { consents.push(g); return consent === 'unknown' ? undefined : consent; } });
  const show = async () => {
    await s.open(RoomScreen, { key: Math.random(), room, roomId: id, me, turn: { list: null, questions: new Set(), decisions: new Set() }, active: true, titleHint: '배포 준비', app: { user: me, rooms: [info] },
      toast: (x) => said.push(x), onBack: noop, onAskAi: (...a) => opened.push(a) });
    for (let i = 0; i < 6; i += 1) await s.settle();
  };
  await show();
  const chip = () => s.all('.missed-chip')[0];
  const tap = async (el) => { await s.run(() => { void s.propsOf(el).onClick({ preventDefault() {} }); }); for (let i = 0; i < 5; i += 1) await s.settle(); };
  return { s, id, chip, tap, show, calls, consents, said, opened, close: () => s.all('button').find((b) => b.getAttribute('aria-label') === '요약 안내 닫기') };
}

test('누르면 봇에 보내기를 확인하고, 읽은 곳 뒤를 요약해 작업 공간을 열어요', async (t) => {
  const v = await world(t, { summarize: async () => ({ count: 30, held: 4 }) });
  assert.match(v.chip().textContent, /안 읽은 메시지 34개.*요약/);
  await v.tap(v.chip());
  assert.deepEqual(v.consents, [[{ provider: 'claude', scope: 'bot', roomId: v.id }]]);
  assert.deepEqual(v.calls, [[v.id, 3]]);
  assert.equal(v.opened.length, 1);
  assert.match(v.said[0], /4개는 빼고/);
  assert.equal(v.chip(), undefined);
  await v.show(); assert.equal(v.chip(), undefined, '요약한 곳까지는 다시 권하지 않음');
});

test('취소하면 아무것도 보내지 않고 그대로, 실패하면 까닭을 말하고 그대로', async (t) => {
  await t.test('취소', async (t2) => { const v = await world(t2, { consent: false }); await v.tap(v.chip()); assert.deepEqual([v.calls, v.opened, v.said], [[], [], []]); assert.ok(v.chip()); });
  await t.test('물을 수 없음', async (t2) => { const v = await world(t2, { consent: 'unknown' }); await v.tap(v.chip()); assert.deepEqual(v.calls, []); assert.equal(v.said.length, 1); });
  await t.test('실패', async (t2) => { const v = await world(t2, { summarize: async () => { throw new Error('로그인이 필요해요'); } }); await v.tap(v.chip()); assert.deepEqual([v.said, v.opened], [['로그인이 필요해요'], []]); assert.ok(v.chip()); });
});

test('닫으면 그 글까지는 다시 뜨지 않아요', async (t) => {
  const v = await world(t);
  await v.tap(v.close()); assert.equal(v.chip(), undefined);
  await v.show(); assert.equal(v.chip(), undefined);
});

for (const [name, o] of [['조금만 안 읽음', { unread: 9 }], ['봇을 쓰지 않음', { ai: 'none' }], ['켜진 Mac 이 없음', { mac: null }], ['다이렉트 메시지', { dm: { userId: 5, name: '이동료' } }], ['보관한 채널', { archived: true }]]) {
  test(`권하지 않아요: ${name}`, async (t) => { assert.equal((await world(t, o)).chip(), undefined); });
}

test('기다리는 사이 채널을 나갔으면 작업 공간을 열지 않아요', async (t) => {
  let give; const v = await world(t, { summarize: () => new Promise((r) => { give = r; }) });
  await v.tap(v.chip()); assert.equal(v.opened.length, 0);
  await v.show(); await v.s.run(() => give({ count: 1, held: 0 })); await v.s.settle();
  assert.equal(v.opened.length, 0);
});

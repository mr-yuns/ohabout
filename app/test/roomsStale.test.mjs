// 받아 둔 방 목록은 보이는데 새로 읽지 못함(검토 3번): Mac 도 폰처럼 목록 끝의 한 줄로 말하고 스스로 다시 읽어요. 바로 말하지 않고 두 번 더 읽어 보고도 안 될 때만요(D-24).
import { after, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React, { act } from 'react';
import { createServer } from 'vite';
import { mountMini } from './support/miniDom.mjs';

const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { default: Sidebar } = await server.ssrLoadModule('/src/components/Sidebar.jsx');
const { default: HomeBoard } = await server.ssrLoadModule('/src/components/HomeBoard.jsx');
const { AGAIN_MS, resetFails } = await server.ssrLoadModule('/src/lib/appNotice.js');
const h = React.createElement;
const rooms = [{ id: 1, title: '배포', joined: true, unread: 2, last: { body: '올렸어요', createdAt: '2026-12-01T01:00:00Z' } }, { id: 2, title: '이동료', joined: true, dm: { userId: 2 }, unread: 0 }];

async function show(t, C, props) {
  resetFails();
  const m = await mountMini(t, act);
  globalThis.window.room = new Proxy({}, { get: (_, name) => (String(name).startsWith('on') ? () => () => {} : async () => ({})) });
  globalThis.window.matchMedia ||= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  globalThis.requestAnimationFrame ||= () => 0;
  globalThis.cancelAnimationFrame ||= () => {};
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => { mock.timers.reset(); resetFails(); });
  t.mock.method(Math, 'random', () => 0.5); // 사이를 흩뜨리지 않게
  const pass = (ms) => act(async () => { mock.timers.tick(ms); for (let i = 0; i < 5; i += 1) await Promise.resolve(); mock.timers.tick(200); });
  let reads = 0;
  const all = { user: { id: 1, name: '나' }, rooms, online: new Set(), roomsLoad: 'ready', onRetryRooms: async () => { reads += 1; }, ...props };
  await m.render(h(C, { ...all, roomsStale: true }));
  return { text: () => m.container.textContent, pass, reads: () => reads, fresh: () => m.render(h(C, { ...all, roomsStale: false })), close: () => m.render(null) };
}

const PLACES = [['채널 목록', Sidebar, { list: 'channel' }], ['다이렉트 메시지 목록', Sidebar, { list: 'dm' }], ['홈 판의 안 읽은 메시지', HomeBoard, {}]];
// 참여한 채널이 하나도 없던 사람: 처음 초대된 때 목록을 읽지 못하면 "참여한 채널이 없어요"인 채로 멈춰 있었어요
for (const [name, C, props] of [...PLACES, ...PLACES.map(([n, c, p]) => [`${n}(비어 있던 목록)`, c, { ...p, rooms: [] }])]) {
  test(`${name}: 보이던 목록은 그대로, 두 번 더 읽어 보고도 안 되면 끝에 한 줄, 읽히면 사라짐`, async (t) => {
    const page = await show(t, C, props);
    assert.doesNotMatch(page.text(), /불러오지 못했어요/, '바로 말하지 않음');
    await page.pass(AGAIN_MS[0]);
    await page.pass(AGAIN_MS[1]);
    assert.equal(page.reads(), 2);
    assert.match(page.text(), /불러오지 못했어요/);
    await page.pass(AGAIN_MS[2]);
    assert.equal(page.reads(), 3, '말한 뒤에도 계속 읽어 봄');
    await page.fresh();
    assert.doesNotMatch(page.text(), /불러오지 못했어요/);
    await page.close();
  });
}

for (const [name, C, props] of PLACES) {
  test(`${name}: 처음부터 받지 못했으면 그 실패만 말해요(아래 한 줄이 겹치지 않게)`, async (t) => {
    const page = await show(t, C, { ...props, rooms: [], roomsLoad: 'failed' });
    for (const ms of AGAIN_MS) await page.pass(ms);
    const told = page.text().split('불러오지 못했어요').length;
    assert.ok(told > 1);
    await page.fresh();
    assert.equal(page.text().split('불러오지 못했어요').length, told, page.text());
    await page.close();
  });
}

test('App: 목록이 보이지 않는 동안(에이전트 목록·접어 둔 목록)에는 말없이 다시 읽어요', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /useQuietRetry\(roomsStale && !boardOn && [^\n]*list === 'agent'[^\n]*loadRooms\(undefined, true\)/);
});

test('App: 읽지 못하면 켜고, 읽히거나 계정이 바뀌면 꺼요', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /setRoomsStale\(true\); \}/);
  assert.equal(app.match(/setRoomsStale\(false\)/g).length, 2);
  assert.equal(app.match(/ roomsStale=\{roomsStale\} /g).length, 2, '사이드바와 홈 판');
});

test('IPC: 서버가 준 상태 번호를 화면까지 넘김(권한 없음·지워짐에 다시 시도를 붙이지 않게, lib/failure.js settled)', async () => {
  assert.match(readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8'), /e\.status >= 100 && e\.status < 600 \? \{ status: e\.status \} : \{\}/);
  assert.match(readFileSync(new URL('../src/main.jsx', import.meta.url), 'utf8'), /if \(r\.error\.status\) e\.status = r\.error\.status;/);
  const { settled } = await server.ssrLoadModule('/src/lib/failure.js');
  for (const e of [{ status: 403, code: 'forbidden' }, { status: 404, code: 'no_room' }, { status: 401, code: 'unauthorized' }, { denied: true }]) assert.equal(settled(e), true, JSON.stringify(e));
  for (const e of [null, new Error('fetch failed'), { status: 503, code: 'server_busy' }, { status: 429, code: 'rate_limited' }]) assert.equal(settled(e), false, String(e?.code));
});

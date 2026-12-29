// 앱 아이콘 배지(src/bridge/badge.js, GitHub #5): 서버의 안 읽은 수로 맞추기, 잇따른 요청 모으기, 로그아웃·계정 전환 때 0,
// 읽은 방의 알림 지우기, 웹·Android 에서는 아무것도 하지 않음. 폰 다리(session.js)와 알림 수신(push.js)에 이어진 것도 봅니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BadgeSync, BADGE_PATH } from '../src/bridge/badge.js';
import { PushFlow } from '../src/bridge/push.js';
import { MobileRoom } from '../src/bridge/session.js';
import { N, fakeServer, fakeSockets, memoryBackends, memoryPrefs, memorySecure, tick } from './support/fakes.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function fakeBadgePlugin() {
  const calls = [];
  return {
    calls,
    counts: () => calls.filter((c) => c[0] === 'setCount').map((c) => c[1]),
    setCount: async ({ count }) => { calls.push(['setCount', count]); },
    clearThread: async ({ threadId }) => { calls.push(['clearThread', threadId]); },
  };
}
// 부를 때마다 n 을 돌려주는 가짜 요청 통로(answer 로 수를 바꿈, hold 로 답을 붙잡아 둠)
function fakeApi(n = 0) {
  const api = async (method, path) => {
    api.calls.push([method, path]);
    if (api.hold) await api.hold;
    return { n: api.n };
  };
  api.calls = [];
  api.n = n;
  api.hold = null;
  return api;
}

test('start 하면 서버의 수(GET /api/me/badge)로 배지를 맞춥니다', async () => {
  const plugin = fakeBadgePlugin();
  const badge = new BadgeSync({ plugin, enabled: true, delay: 10 });
  const api = fakeApi(3);
  badge.start(api);
  await sleep(30);
  assert.deepEqual(api.calls, [['GET', BADGE_PATH]]);
  assert.deepEqual(plugin.counts(), [3]);
  assert.equal(badge.count, 3);
});

test('잇따라 sync 해도 delay 안에서는 한 번만 묻고, 묻는 중에 또 부르면 끝난 뒤 한 번 더 묻습니다', async () => {
  const plugin = fakeBadgePlugin();
  const badge = new BadgeSync({ plugin, enabled: true, delay: 20 });
  const api = fakeApi(2);
  badge.start(api);
  badge.sync();
  badge.sync();
  await sleep(5);
  badge.sync();
  await sleep(40);
  assert.equal(api.calls.length, 1, '모아서 한 번');
  assert.deepEqual(plugin.counts(), [2]);
  // 묻는 중(답이 늦음)에 읽음이 또 오면, 끝난 뒤 새 수로 한 번 더
  let release;
  api.hold = new Promise((r) => { release = r; });
  badge.sync();
  await sleep(30);
  assert.equal(api.calls.length, 2);
  badge.sync();
  await sleep(30);
  assert.equal(api.calls.length, 2, '묻는 중에는 새로 묻지 않음');
  api.n = 0;
  api.hold = null;
  release();
  await sleep(50);
  assert.equal(api.calls.length, 3);
  assert.deepEqual(plugin.counts(), [2, 0, 0]);
});

test('로그아웃(stop)하면 0 으로 두고, 늦게 온 이전 계정의 답은 버립니다. 다른 계정으로 start 하면 그 계정의 수로', async () => {
  const plugin = fakeBadgePlugin();
  const badge = new BadgeSync({ plugin, enabled: true, delay: 5 });
  const first = fakeApi(4);
  let release;
  first.hold = new Promise((r) => { release = r; });
  badge.start(first);
  await sleep(20);
  await badge.stop();
  assert.deepEqual(plugin.counts(), [0]);
  release();
  await sleep(10);
  assert.deepEqual(plugin.counts(), [0], '이전 계정의 늦은 답(4)은 쓰지 않음');
  // 기다리던 sync 도 stop 이 버림
  const second = fakeApi(7);
  badge.start(second);
  await badge.stop();
  await sleep(20);
  assert.equal(second.calls.length, 0);
  // 다음 계정
  const third = fakeApi(1);
  badge.start(third);
  await sleep(20);
  assert.deepEqual(plugin.counts(), [0, 0, 1]);
});

test('이전 배지 쓰기가 진행 중이면 완료된 뒤에 0을 써서 로그아웃 뒤 숫자가 남지 않습니다', async () => {
  let began, release;
  const starting = new Promise((resolve) => { began = resolve; });
  const writing = new Promise((resolve) => { release = resolve; });
  const written = [];
  const plugin = { setCount: async ({ count }) => {
    if (count === 7) { began(); await writing; }
    written.push(count);
  } };
  const badge = new BadgeSync({ plugin, enabled: true, delay: 0 });
  badge.start(fakeApi(7));
  await starting;
  const stopped = badge.stop();
  release();
  await stopped;
  assert.deepEqual(written, [7, 0]);
});

test('서버에 닿지 않거나 모양이 틀린 답이면 배지를 바꾸지 않습니다', async () => {
  const plugin = fakeBadgePlugin();
  const badge = new BadgeSync({ plugin, enabled: true, delay: 5 });
  badge.start(async () => { throw new TypeError('fetch failed'); });
  await sleep(20);
  badge.start(async () => ({ n: -1 }));
  await sleep(20);
  badge.start(async () => ({ n: 'x' }));
  await sleep(20);
  assert.deepEqual(plugin.counts(), []);
});

test('읽은 방과 본 서비스 봇의 알림을 알림 센터에서 지웁니다(thread-id room-<번호>·svc-<번호>)', async () => {
  const plugin = fakeBadgePlugin();
  const badge = new BadgeSync({ plugin, enabled: true });
  badge.clearRoom(12);
  badge.clearRoom('x');
  badge.clearRoom(0);
  badge.clearBot(7);
  badge.clearBot('');
  await tick();
  assert.deepEqual(plugin.calls, [['clearThread', 'room-12'], ['clearThread', 'svc-7']]);
});

test('웹·Android(플러그인 없음, 꺼짐)에서는 묻지도 바꾸지도 않습니다', async () => {
  const api = fakeApi(5);
  const off = new BadgeSync({ plugin: null, enabled: false, delay: 1 });
  off.start(api);
  off.clearRoom(3);
  await off.stop();
  await sleep(10);
  assert.equal(api.calls.length, 0);
  const plugin = fakeBadgePlugin();
  const disabled = new BadgeSync({ plugin, enabled: false, delay: 1 });
  disabled.start(api);
  await disabled.stop();
  await sleep(10);
  assert.equal(api.calls.length, 0);
  assert.deepEqual(plugin.calls, []);
});

test('앱이 앞에 있을 때 알림이 오면 onReceive 를 부릅니다', async () => {
  const listeners = {};
  const plugin = { addListener: async (name, fn) => { (listeners[name] ||= []).push(fn); return { remove() {} }; } };
  let got = 0;
  const flow = new PushFlow({ plugin, platform: 'ios', enabled: true, onReceive: () => { got += 1; } });
  await flow.listen();
  listeners.pushNotificationReceived.forEach((fn) => fn({ data: { roomId: '1' } }));
  assert.equal(got, 1);
});

test('폰 다리: 로그인하면 맞추고, 방을 읽으면 다시 맞추며 그 방의 알림을 지우고, 앞에 오거나 다른 기기에서 읽으면 다시, 로그아웃하면 0', async () => {
  const server = fakeServer();
  await server.addUser('a@example.com', 'correct-horse-1');
  const sockets = fakeSockets();
  const backends = memoryBackends();
  const calls = [];
  const badge = { start: (api) => { calls.push('start'); badge.api = api; }, stop: async () => { calls.push('stop'); }, sync: () => calls.push('sync'), clearRoom: (id) => calls.push(`clear:${id}`) };
  const room = new MobileRoom({
    secure: memorySecure(), prefs: memoryPrefs(), badge, openBackend: (n) => backends.open(n), dropBackend: (n) => backends.drop(n),
    deviceName: () => '시험 iPhone', fetch: server.fetch, WebSocket: sockets.FakeSocket, kdf: { N, minN: N },
  });
  await room.login('a@example.com', 'correct-horse-1');
  assert.deepEqual(calls, ['start']);
  // 배지 요청은 방 내용 계층을 거치지 않고 로그인 토큰으로 바로 감
  assert.deepEqual(await badge.api('GET', BADGE_PATH), { n: 0 });
  assert.ok(server.calls.some((c) => c.method === 'GET' && c.path === BADGE_PATH && c.token));
  calls.length = 0;
  // 방 읽음: 성공하면 다시 맞추고 그 방의 알림을 지움. 스레드 읽음·실패한 요청은 그대로
  await room.api('POST', '/api/rooms/5/read', { lastId: 9 });
  assert.deepEqual(calls, ['sync', 'clear:5']);
  calls.length = 0;
  await room.api('POST', '/api/rooms/5/threads/7/read', { lastId: 9 }).catch(() => {});
  await room.api('POST', '/api/rooms/5/leave', {}).catch(() => {});
  assert.deepEqual(calls, []);
  // 앞에 옴
  calls.length = 0;
  room.foreground();
  assert.deepEqual(calls, ['sync']);
  // 다른 기기에서 읽음·새 알림
  calls.length = 0;
  room.conn.emit('message', { type: 'read', roomId: 5, lastId: 10 });
  room.conn.emit('message', { type: 'event', event: 'message.created', roomId: 5 });
  assert.deepEqual(calls, ['sync', 'sync']);
  // 로그아웃
  calls.length = 0;
  await room.logout();
  assert.deepEqual(calls, ['stop']);
});

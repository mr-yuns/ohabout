// 연결 층(app/core/connection.mjs)의 요청 아끼기와 끊긴 연결 알아채기:
// 같은 GET 이 오가는 중이면 합치기, 목록 응답의 ETag 로 다시 묻고 304 면 받아 둔 본문 쓰기, 오래 실패하면 간격 늘리기, 확인 신호에 답이 없으면 다시 붙기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Connection } from '../core/connection.mjs';

function fakeServer() {
  const calls = [];
  const state = { body: { rooms: [{ id: 1, title: 'a' }] }, etag: '"v1"', fail: 0 };
  const fetch = async (url, init) => {
    const path = url.replace('http://server.test', '');
    calls.push({ path, method: init.method, inm: init.headers['If-None-Match'] || '' });
    await new Promise((r) => setTimeout(r, 5));
    if (state.fail > 0) { state.fail -= 1; throw new TypeError('fetch failed'); }
    if (state.etag && init.headers['If-None-Match'] === state.etag) return new Response(null, { status: 304, headers: { ETag: state.etag } });
    return new Response(JSON.stringify(state.body), { status: 200, headers: { 'Content-Type': 'application/json', ...(state.etag ? { ETag: state.etag } : {}) } });
  };
  const conn = new Connection({ fetch });
  conn.configure({ serverUrl: 'http://server.test', token: 'tok' });
  return { conn, calls, state };
}

test('같은 GET 이 오가는 중이면 한 번만 보내고, 받는 쪽마다 따로 사본을 받음', async () => {
  const { conn, calls } = fakeServer();
  const [a, b, c] = await Promise.all([conn.api('GET', '/api/rooms'), conn.api('GET', '/api/rooms'), conn.api('GET', '/api/rooms')]);
  assert.equal(calls.length, 1);
  assert.deepEqual(a, b);
  assert.deepEqual(b, c);
  a.rooms[0].title = 'changed';
  assert.equal(b.rooms[0].title, 'a');
  assert.equal(c.rooms[0].title, 'a');
  // 다른 경로, 끝난 뒤의 요청, 쓰기 요청, signal 을 준 요청은 합치지 않음
  await Promise.all([conn.api('GET', '/api/rooms'), conn.api('GET', '/api/spaces')]);
  assert.equal(calls.length, 3);
  await Promise.all([conn.api('POST', '/api/rooms', {}), conn.api('POST', '/api/rooms', {})]);
  assert.equal(calls.filter((x) => x.method === 'POST').length, 2);
  const ac = new AbortController();
  await Promise.all([conn.api('GET', '/api/me', undefined, { signal: ac.signal }), conn.api('GET', '/api/me', undefined, { signal: ac.signal })]);
  assert.equal(calls.filter((x) => x.path === '/api/me').length, 2);
});

test('목록 GET: 받아 둔 ETag 로 묻고 304 면 받아 둔 본문을, 바뀌면 새 본문을 씀', async () => {
  const { conn, calls, state } = fakeServer();
  const first = await conn.api('GET', '/api/rooms');
  assert.equal(calls[0].inm, '');
  first.rooms.push({ id: 99 }); // 받은 쪽이 고쳐도 받아 둔 본문은 그대로
  const second = await conn.api('GET', '/api/rooms');
  assert.equal(calls[1].inm, '"v1"');
  assert.deepEqual(second, { rooms: [{ id: 1, title: 'a' }] });
  Object.assign(state, { body: { rooms: [] }, etag: '"v2"' });
  assert.deepEqual(await conn.api('GET', '/api/rooms'), { rooms: [] });
  assert.equal(calls[2].inm, '"v1"');
  await conn.api('GET', '/api/rooms');
  assert.equal(calls[3].inm, '"v2"');
  // 목록이 아닌 경로는 묻지 않음
  await conn.api('GET', '/api/rooms/5');
  await conn.api('GET', '/api/rooms/5');
  assert.deepEqual(calls.slice(4).map((x) => x.inm), ['', '']);
  // 토큰이 바뀌면(다른 계정) 받아 둔 것을 버림
  conn.configure({ token: 'other' });
  await conn.api('GET', '/api/rooms');
  assert.equal(calls.at(-1).inm, '');
});

test('목록 GET: ETag 를 주지 않는 옛 서버에는 묻지 않고, 보내다 끊기면 묻지 않고 다시 보냄', async () => {
  const { conn, calls, state } = fakeServer();
  state.etag = '';
  await conn.api('GET', '/api/rooms');
  await conn.api('GET', '/api/rooms');
  assert.deepEqual(calls.map((x) => x.inm), ['', '']);
  state.etag = '"v3"';
  await conn.api('GET', '/api/rooms');
  state.fail = 1;
  assert.deepEqual(await conn.api('GET', '/api/rooms'), state.body);
  assert.deepEqual(calls.slice(3).map((x) => x.inm), ['"v3"', '']);
});

test('다시 붙기 간격: 오래 못 붙으면 약 15초, 더 오래면 약 30초(흩뜨림 포함)', () => {
  const c = new Connection({ random: () => 0.5 });
  const out = [];
  for (let i = 0; i < 26; i++) out.push(c.scheduleRetry());
  clearTimeout(c.retryTimer);
  assert.deepEqual(out.slice(0, 8), [500, 1000, 2000, 4000, 5000, 5000, 5000, 5000]);
  assert.deepEqual(out.slice(10, 14), [5000, 5000, 15000, 15000]);
  assert.deepEqual(out.slice(23), [15000, 30000, 30000]);
  // 사람이 다시 연결하면(reconnectNow) 처음 간격부터
  c.token = 'tok';
  c.closedByUs = false;
  c.connect = () => {};
  c.reconnectNow();
  assert.equal(c.scheduleRetry(), 500);
  clearTimeout(c.retryTimer);
});

test('확인 신호에 다음 박자까지 답이 없으면 소켓을 버리고 다시 붙음(답이 오면 그대로)', async () => {
  const sockets = [];
  class FakeSocket extends EventTarget {
    constructor(url) { super(); this.url = url; this.readyState = 0; this.sent = []; sockets.push(this); setTimeout(() => { this.readyState = 1; this.dispatchEvent(new Event('open')); }, 1); }
    send(data) {
      const msg = JSON.parse(data);
      this.sent.push(msg.type);
      const reply = (m) => setTimeout(() => { const e = new Event('message'); e.data = JSON.stringify(m); this.dispatchEvent(e); }, 1);
      if (msg.type === 'auth') reply({ type: 'hello' });
      if (msg.type === 'ping' && this.answer) reply({ type: 'pong' });
    }
    close() { this.readyState = 3; }
  }
  const conn = new Connection({ beatMs: 40, quietMs: 10_000, WebSocket: FakeSocket });
  conn.request = async () => ({ ok: true, wsAuth: 'message', wsBeat: true });
  conn.configure({ serverUrl: 'http://server.test', token: 'tok' });
  const status = [];
  conn.on('status', (s) => status.push(s));
  try {
    conn.connect();
    const until = async (fn) => { for (let i = 0; i < 200 && !fn(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(fn()); };
    await until(() => conn.connected);
    sockets[0].answer = true;
    await new Promise((r) => setTimeout(r, 250));
    assert.equal(sockets.length, 1, '답하는 동안은 그대로');
    assert.ok(sockets[0].sent.filter((t) => t === 'ping').length >= 3);
    sockets[0].answer = false; // 닫힘 신호 없이 조용히 끊김
    await until(() => sockets.length === 2 && conn.connected);
    assert.deepEqual(status, ['connected', 'disconnected', 'connected']);
  } finally {
    conn.disconnect();
  }
});

// 연결 층(app/core/connection.mjs)의 요청 아끼기와 끊긴 연결 알아채기:
// 같은 GET 이 오가는 중이면 합치기, 목록 응답의 ETag 로 다시 묻고 304 면 받아 둔 본문 쓰기, 오래 실패하면 간격 늘리기, 확인 신호에 답이 없으면 다시 붙기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Connection } from '../core/connection.mjs';
import { setLocale, getLocale } from '../core/i18n/index.mjs';
import { until } from './support/until.mjs';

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

// 느린 서버: 요청이 도착한 순간의 상태를 답해요(보낸 뒤 바뀐 것은 그 답에 없음).
function slowServer() {
  const calls = [];
  const state = { title: 'old' };
  const fetch = async (url, init) => {
    const path = url.replace('http://server.test', '');
    const snapshot = init.method === 'GET' ? state.title : null;
    calls.push({ path, method: init.method, lang: init.headers['Accept-Language'], signal: init.signal });
    await new Promise((r) => setTimeout(r, 30));
    if (init.method !== 'GET') state.title = JSON.parse(init.body).title;
    return new Response(JSON.stringify({ title: snapshot ?? 'ok' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const conn = new Connection({ fetch });
  conn.configure({ serverUrl: 'http://server.test', token: 'tok' });
  return { conn, calls, state };
}

test('쓰기 요청 뒤에 다시 읽으면 그 앞에 떠난 GET 과 합치지 않고 새 내용을 받음', async () => {
  const { conn, calls } = slowServer();
  const before = conn.api('GET', '/api/rooms/5'); // 바꾸기 전에 떠남
  await conn.api('PATCH', '/api/rooms/5', { title: 'new' });
  // 앞의 GET 은 아직 오가는 중일 수 있지만(같은 주소) 새로 보내야 함
  const after = await conn.api('GET', '/api/rooms/5');
  assert.equal(after.title, 'new');
  assert.equal((await before).title, 'old');
  assert.equal(calls.filter((c) => c.method === 'GET').length, 2);
  // 쓰기 요청이 오가는 동안 떠난 GET 도 쓰기가 끝난 뒤의 GET 과 합치지 않음
  const writing = conn.api('PATCH', '/api/rooms/5', { title: 'newer' });
  const during = conn.api('GET', '/api/rooms/5');
  await writing;
  const later = await conn.api('GET', '/api/rooms/5');
  assert.equal(later.title, 'newer');
  await during;
});

test('소켓 알림을 받은 뒤 다시 읽으면 알림 전에 떠난 GET 과 합치지 않음', async () => {
  const { conn, calls, state } = slowServer();
  const before = conn.api('GET', '/api/rooms');
  await new Promise((r) => setTimeout(r, 5));
  state.title = 'changed'; // 다른 사람이 바꿈 → 서버가 소켓으로 알림
  conn.gen++; // 소켓 message 처리기가 하는 일(아래 시험에서 실제 소켓으로 확인)
  const after = await conn.api('GET', '/api/rooms');
  assert.equal(after.title, 'changed');
  assert.equal((await before).title, 'old');
  assert.equal(calls.length, 2);
  // 같은 세대 안에서는 여전히 합침
  await Promise.all([conn.api('GET', '/api/rooms'), conn.api('GET', '/api/rooms')]);
  assert.equal(calls.length, 3);
});

test('언어가 바뀌었거나 기다리는 시간이 다르면 합치지 않음', async () => {
  const { conn, calls } = slowServer();
  const was = getLocale();
  try {
    setLocale('ko');
    const ko = conn.api('GET', '/api/rooms');
    setLocale('en');
    const en = conn.api('GET', '/api/rooms');
    await Promise.all([ko, en]);
    assert.deepEqual(calls.map((c) => c.lang), ['ko', 'en']);
    // 짧게 기다리는 쪽은 긴 요청에 얹히지 않음(부른 쪽마다 정한 시간)
    await Promise.all([conn.api('GET', '/api/me', undefined, { timeout: 20000 }), conn.api('GET', '/api/me', undefined, { timeout: 3000 })]);
    assert.equal(calls.filter((c) => c.path === '/api/me').length, 2);
  } finally {
    setLocale(was);
  }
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
  // 사람이 만져 한 번 더 붙어 봐도(reconnectNow) 늘어난 간격은 그대로, 앱이 앞에 오면(fresh) 처음 간격부터
  c.token = 'tok';
  c.closedByUs = false;
  c.connect = () => {};
  c.reconnectNow();
  assert.equal(c.scheduleRetry(), 30000);
  c.reconnectNow({ fresh: true });
  assert.equal(c.scheduleRetry(), 500);
  clearTimeout(c.retryTimer);
});

function fakeSockets() {
  const sockets = [];
  class FakeSocket extends EventTarget {
    constructor(url) { super(); this.url = url; this.readyState = 0; this.sent = []; this.answer = true; this.skip = 0; sockets.push(this); setTimeout(() => { this.readyState = 1; this.dispatchEvent(new Event('open')); }, 1); }
    push(m) { const e = new Event('message'); e.data = JSON.stringify(m); this.dispatchEvent(e); }
    send(data) {
      const msg = JSON.parse(data);
      this.sent.push(msg.type);
      if (msg.type === 'auth') setTimeout(() => this.push({ type: 'hello' }), 1);
      if (msg.type === 'ping' && this.answer) {
        if (this.skip > 0) this.skip -= 1; // 이 확인 신호의 답만 늦음(버려짐)
        else setTimeout(() => this.push({ type: 'pong' }), 1);
      }
    }
    close() { this.readyState = 3; }
  }
  return { sockets, FakeSocket };
}

test('확인 신호 두 번에 연달아 답이 없으면 소켓을 버리고 다시 붙음(한 번 늦은 답으로는 끊지 않음)', async () => {
  const { sockets, FakeSocket } = fakeSockets();
  const conn = new Connection({ beatMs: 40, quietMs: 10_000, WebSocket: FakeSocket });
  conn.request = async () => ({ ok: true, wsAuth: 'message', wsBeat: true });
  conn.configure({ serverUrl: 'http://server.test', token: 'tok' });
  const status = [];
  conn.on('status', (s) => status.push(s));
  try {
    conn.connect();
    await until(() => conn.connected);
    await new Promise((r) => setTimeout(r, 250));
    assert.equal(sockets.length, 1, '답하는 동안은 그대로');
    assert.ok(sockets[0].sent.filter((t) => t === 'ping').length >= 3);
    sockets[0].skip = 1; // 한 번만 답이 없음
    await new Promise((r) => setTimeout(r, 250));
    assert.equal(sockets.length, 1, '한 번 늦은 답으로는 끊지 않음');
    sockets[0].answer = false; // 닫힘 신호 없이 조용히 끊김
    const pings = sockets[0].sent.filter((t) => t === 'ping').length;
    await until(() => sockets.length === 2 && conn.connected);
    assert.equal(sockets[0].sent.filter((t) => t === 'ping').length - pings, 2, '답 없는 확인 신호 두 번 뒤에 버림');
    assert.deepEqual(status, ['connected', 'disconnected', 'connected']);
  } finally {
    conn.disconnect();
  }
});

test('지난 박자 안에 무엇이든 받았으면 확인 신호를 보내지 않음, 받은 알림은 GET 합치기 세대를 올림', async () => {
  const { sockets, FakeSocket } = fakeSockets();
  const conn = new Connection({ beatMs: 40, quietMs: 10_000, WebSocket: FakeSocket });
  conn.request = async () => ({ ok: true, wsAuth: 'message', wsBeat: true });
  conn.configure({ serverUrl: 'http://server.test', token: 'tok' });
  try {
    conn.connect();
    await until(() => conn.connected);
    const busy = setInterval(() => sockets[0].push({ type: 'event', event: 'x' }), 10);
    const gen = conn.gen;
    await new Promise((r) => setTimeout(r, 300));
    clearInterval(busy);
    assert.equal(sockets[0].sent.filter((t) => t === 'ping').length, 0, '받는 것이 많으면 보내지 않음');
    assert.ok(conn.gen > gen);
    const pongGen = conn.gen;
    await until(() => sockets[0].sent.filter((t) => t === 'ping').length >= 2); // 조용해지면 다시 보냄
    assert.equal(conn.gen, pongGen, 'pong 은 세대를 올리지 않음');
    assert.equal(sockets.length, 1);
  } finally {
    conn.disconnect();
  }
});

test('겹친 GET: 먼저 보낸 요청의 늦은 200 이 새 칸을 덮지 않고, 304 에는 그 요청이 물은 판의 본문을 돌려줌', async () => {
  // GET 마다 차례대로 정한 답: 늦게 오는 옛 200(A), 빠른 새 200(P), 새 ETag 로 물어 304 를 받는 요청(B)
  const script = [
    { delay: 100, status: 200, etag: '"old"', title: 'old' },
    { delay: 5, status: 200, etag: '"new"', title: 'new' },
    { delay: 150, status: 304, etag: '"new"' },
    { delay: 5, status: 304, etag: '"new"' },
  ];
  const asked = [];
  const fetch = async (url, init) => {
    if (init.method !== 'GET') return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    const step = script[asked.length];
    asked.push(init.headers['If-None-Match'] || '');
    await new Promise((r) => setTimeout(r, step.delay));
    if (step.status === 304) return new Response(null, { status: 304, headers: { ETag: step.etag } });
    return new Response(JSON.stringify({ rooms: [{ id: 1, title: step.title }] }), { status: 200, headers: { 'Content-Type': 'application/json', ETag: step.etag } });
  };
  const conn = new Connection({ fetch });
  conn.configure({ serverUrl: 'http://server.test', token: 'tok' });
  const a = conn.api('GET', '/api/rooms');
  await conn.api('POST', '/api/rooms/1/read', {}); // 세대를 올려 A 와 합치지 않게
  const p = await conn.api('GET', '/api/rooms');
  assert.equal(p.rooms[0].title, 'new');
  const b = conn.api('GET', '/api/rooms');
  assert.equal((await a).rooms[0].title, 'old'); // A 는 자기 답을 받되
  assert.equal((await b).rooms[0].title, 'new'); // B 의 304 는 B 가 물은 "new" 판의 본문
  assert.deepEqual(asked, ['', '', '"new"']);
  const c = await conn.api('GET', '/api/rooms'); // 칸에는 여전히 새 판이 남아 있음(A 의 늦은 200 이 덮지 않음)
  assert.equal(asked.at(-1), '"new"');
  assert.ok(c);
});

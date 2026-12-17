// 인증 전 소켓 자리(접속 주소마다 pendingSocketsPerIp): 자리가 꽉 찼을 때 새 연결을 바로 1013 으로 닫지 않고
// authWaitMs 까지 줄을 세웠다가 자리가 나는 대로 들임(회사 NAT 뒤 앱 여러 개가 한꺼번에 다시 붙을 때).
// 인증하지 않고 시간을 넘긴 소켓이 나온 주소는 한동안 줄을 세우지 않아 예전과 같이 자리 수만큼만 붙잡힘.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createRoomServer, strikeBook } from '../src/server.js';
import { appClient, PROTO, PROTO_HEADER } from './support/client.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function fixture(t, options = {}) {
  const server = createRoomServer({ rateLimit: false, ...options });
  let closed = false;
  const close = async () => { if (closed) return; closed = true; await server.close(); server.db.close(); };
  t.after(close);
  await new Promise((resolve) => server.server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.server.address().port;
  const app = appClient(async (method, route, payload, token) => {
    const response = await fetch(origin + route, {
      method,
      headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    return { status: response.status, ...await response.json() };
  });
  const email = 'preauth@example.com';
  const password = 'ohabout-preauth-local-2026';
  const signed = await app('POST', '/api/signup', { email, name: 'preauth', password });
  server.db.prepare("UPDATE users SET status = 'active' WHERE id = ?").run(signed.user.id);
  const { token } = await app('POST', '/api/login', { email, password });
  // auth: true 면 열리자마자 인증(앱과 같음), false 면 인증하지 않고 붙잡고만 있음
  const socket = ({ auth = true } = {}) => {
    const ws = new WebSocket(origin.replace('http', 'ws') + '/ws');
    const s = { ws, openedAt: 0, hello: false, startedAt: Date.now() };
    s.closed = new Promise((resolve) => ws.on('close', (code) => { s.closedAt = Date.now(); resolve(code); }));
    ws.on('error', () => {});
    ws.on('open', () => {
      s.openedAt = Date.now();
      if (auth) ws.send(JSON.stringify({ type: 'auth', token, proto: PROTO }));
    });
    ws.on('message', (raw) => { if (JSON.parse(raw).type === 'hello') s.hello = true; });
    s.auth = () => ws.send(JSON.stringify({ type: 'auth', token, proto: PROTO }));
    return s;
  };
  const until = async (fn, ms = 3000) => {
    const end = Date.now() + ms;
    while (!fn()) { if (Date.now() > end) return false; await wait(10); }
    return true;
  };
  return { server, socket, until, close };
}

test('한 주소에서 자리보다 많은 앱이 한꺼번에 붙어도 줄을 서서 모두 붙음(1013 없음)', async (t) => {
  const f = await fixture(t, { authWaitMs: 2000, limits: { pendingSocketsPerIp: 2, socketsPerUser: 100 } });
  const socks = Array.from({ length: 30 }, () => f.socket());
  assert.ok(await f.until(() => socks.every((s) => s.hello)), `hello ${socks.filter((s) => s.hello).length}/30`);
  for (const s of socks) s.ws.close();
  const codes = await Promise.all(socks.map((s) => s.closed));
  assert.ok(codes.every((c) => c !== 1013 && c !== 4400), JSON.stringify(codes));
});

test('줄에서 authWaitMs 안에 자리가 나지 않으면 1013, 인증하지 않은 소켓은 4400', async (t) => {
  // 벌점 한 번에 줄을 돌려보내는 설정(기본 3번)으로, 자리를 붙잡은 소켓이 시간을 넘겨도 줄의 연결이 들어오지 못하게 함
  const f = await fixture(t, { authWaitMs: 300, limits: { pendingSocketsPerIp: 1, preAuthStrikes: 1 } });
  const idle = f.socket({ auth: false });
  assert.ok(await f.until(() => idle.openedAt));
  const queued = f.socket();
  assert.equal(await queued.closed, 1013);
  assert.equal(queued.hello, false);
  assert.ok(queued.closedAt - queued.startedAt < 1500, `기다린 시간 ${queued.closedAt - queued.startedAt}ms`);
  assert.equal(await idle.closed, 4400);
});

test('인증하면 자리가 바로 비어 줄의 다음 연결이 들어옴, 줄이 꽉 차면 바로 1013', async (t) => {
  const f = await fixture(t, { authWaitMs: 3000, limits: { pendingSocketsPerIp: 1, queuedSocketsPerIp: 1 } });
  const first = f.socket({ auth: false });
  assert.ok(await f.until(() => first.openedAt));
  const second = f.socket(); // 줄에 섬
  await wait(50);
  assert.equal(second.openedAt, 0); // 아직 WebSocket 으로 바뀌지 않음
  const third = f.socket(); // 줄도 꽉 참
  assert.equal(await third.closed, 1013);
  assert.ok(third.closedAt - third.startedAt < 1000);
  first.auth();
  assert.ok(await f.until(() => first.hello && second.hello));
  first.ws.close();
  second.ws.close();
});

test('줄에서 기다리다 끊은 연결은 줄에서 빠짐', async (t) => {
  const f = await fixture(t, { authWaitMs: 3000, limits: { pendingSocketsPerIp: 1, queuedSocketsPerIp: 1 } });
  const first = f.socket({ auth: false });
  assert.ok(await f.until(() => first.openedAt));
  const gone = f.socket();
  await wait(50);
  gone.ws.terminate();
  await gone.closed;
  await wait(50);
  const next = f.socket(); // 빠진 자리에 줄을 설 수 있음(꽉 찼다면 바로 1013)
  await wait(100);
  assert.equal(next.closedAt, undefined);
  first.auth();
  assert.ok(await f.until(() => next.hello));
  first.ws.close();
  next.ws.close();
});

test('인증하지 않고 시간을 넘긴 소켓이 자주 나온 주소는 줄을 세우지 않음(자리 수만큼만 붙잡힘)', async (t) => {
  const f = await fixture(t, { authWaitMs: 200, limits: { pendingSocketsPerIp: 2, preAuthStrikes: 2 } });
  // 인증하지 않는 연결을 쏟아부음: 처음 둘은 자리, 나머지는 줄. 첫 벌점 뒤 빈자리에 줄의 하나가 더 들어오고(벌점 2번이 되기 전),
  // 벌점 2번이 되면 줄의 나머지는 모두 1013(자리 수 + 벌점 횟수 - 1 개만 붙잡힘)
  const flood = Array.from({ length: 8 }, () => f.socket({ auth: false }));
  const codes = await Promise.all(flood.map((s) => s.closed));
  assert.deepEqual(codes.filter((c) => c === 4400).length, 3, JSON.stringify(codes));
  assert.ok(codes.every((c) => c === 4400 || c === 1013), JSON.stringify(codes));
  // 이제 이 주소는 자리가 차면 줄을 세우지 않고 바로 1013(예전과 같음)
  const holders = [f.socket({ auth: false }), f.socket({ auth: false })];
  assert.ok(await f.until(() => holders.every((s) => s.openedAt)));
  const extra = f.socket();
  assert.equal(await extra.closed, 1013);
  assert.ok(extra.closedAt - extra.startedAt < 150, `바로 닫히지 않음: ${extra.closedAt - extra.startedAt}ms`);
  await Promise.all(holders.map((s) => s.closed));
});

test('줄에 연결이 남아 있어도 서버를 바로 닫을 수 있음', async (t) => {
  const f = await fixture(t, { authWaitMs: 5000, limits: { pendingSocketsPerIp: 1 } });
  const first = f.socket({ auth: false });
  assert.ok(await f.until(() => first.openedAt));
  const queued = [f.socket(), f.socket()];
  await wait(50);
  const t0 = Date.now();
  await f.close();
  assert.ok(Date.now() - t0 < 2000, `닫기 ${Date.now() - t0}ms`);
  await Promise.all([first, ...queued].map((s) => s.closed));
});

test('오래 머문 소켓 하나로는 그 주소의 줄을 막지 않음(같은 NAT 뒤 다른 앱은 계속 줄을 섬)', async (t) => {
  const f = await fixture(t, { authWaitMs: 200, limits: { pendingSocketsPerIp: 1, socketsPerUser: 100 } });
  const lingering = f.socket({ auth: false });
  assert.equal(await lingering.closed, 4400); // 한 번 시간을 넘김
  const holder = f.socket({ auth: false });
  assert.ok(await f.until(() => holder.openedAt));
  const queued = f.socket(); // 자리가 꽉 찼지만 줄을 섬(벌을 받지 않음)
  await wait(50);
  assert.equal(queued.closedAt, undefined, '바로 1013 으로 닫지 않음');
  holder.auth();
  assert.ok(await f.until(() => holder.hello && queued.hello));
  holder.ws.close();
  queued.ws.close();
});

test('벌점 장부: 시간 안에 정한 횟수가 되면 벌, 시간이 지나면 다시 셈, 주소 수는 상한까지만', () => {
  let clock = 1000;
  const book = strikeBook({ strikes: 3, windowMs: 100, penaltyMs: 500, cap: 3, now: () => clock });
  assert.equal(book.strike('a'), false);
  assert.equal(book.strike('a'), false);
  assert.equal(book.struck('a'), false);
  assert.equal(book.strike('a'), true);
  assert.equal(book.struck('a'), true);
  clock += 499;
  assert.equal(book.struck('a'), true);
  clock += 1;
  assert.equal(book.struck('a'), false, '벌이 끝남');
  assert.equal(book.has('a'), false, '끝난 벌은 잊음');
  // 세는 시간이 지나면 처음부터
  book.strike('b'); book.strike('b');
  clock += 101;
  assert.equal(book.strike('b'), false);
  assert.equal(book.strike('b'), false);
  assert.equal(book.strike('b'), true);
  // 상한: 가장 오래 바뀌지 않은 주소부터 잊음(최근에 센 주소는 남음)
  book.strike('c'); book.strike('d'); book.strike('b');
  book.strike('e');
  assert.equal(book.size, 3);
  assert.equal(book.has('c'), false);
  assert.ok(book.has('b') && book.has('d') && book.has('e'));
  for (let i = 0; i < 100; i += 1) book.strike(`x${i}`);
  assert.equal(book.size, 3);
});

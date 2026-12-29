// 접속 알림 묶음 나눠 보내기(설계 H3b, P9): 한꺼번에 바뀐 사람이 presenceFlushMax 보다 많으면 한 차례에 그만큼씩 나눠 보내요.
// 프레임 수·받은 사람·마지막 값이 맞는지, 나눠 보내는 사이에 같은 사람이 또 바뀌거나 받는 소켓이 닫혀도 괜찮은지 봐요.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { appClient } from './support/client.js';
import { createRoomServer } from '../src/server.js';

const BATCH_MS = 300;
const MAX = 2; // 한 차례에 담는 사람 수(서버 기본 100 을 시험용으로 줄임)
const N = 9; // 한꺼번에 바뀌는 사람 수(MAX 보다 많게)
let srv, base, call, raw;
before(async () => {
  srv = createRoomServer({ rateLimit: false, backupDir: '', presenceAwayMs: 0, presencePerMin: 1000, presenceBatchMs: BATCH_MS, presenceFlushMax: MAX });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  call = appClient(raw);
});
after(() => srv.close());

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const open = (token) => new Promise((resolve) => {
  const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
  s.batches = [];
  s.on('message', (m) => { const msg = JSON.parse(m); if (msg.type === 'presence.batch') s.batches.push(msg.items); if (msg.type === 'hello') resolve(s); });
  s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: 3, presenceBatch: true })));
});
const pong = (s) => new Promise((resolve) => {
  const on = (m) => { if (JSON.parse(m).type === 'pong') { s.off('message', on); resolve(); } };
  s.on('message', on);
  s.send(JSON.stringify({ type: 'ping' }));
});
const flushed = () => wait(BATCH_MS + 250);

let admin = null;
let n = 0;
async function person(name) {
  n += 1;
  const email = `owner@split${n}.example.com`;
  const r = await call('POST', '/api/signup', { email, name, password: 'password-test-1' });
  if (admin) assert.equal((await raw('PATCH', `/api/admin/users/${r.user.id}`, { status: 'active' }, admin)).status, 200);
  const token = (await call('POST', '/api/login', { email, password: 'password-test-1' })).token;
  admin ||= token;
  return { id: r.user.id, token };
}
const lastValues = (frames) => {
  const out = new Map();
  for (const items of frames) for (const x of items) out.set(x.userId, x.online);
  return out;
};

test('한꺼번에 바뀐 사람이 많으면 나눠 보내고, 그사이 또 바뀌거나 받는 소켓이 닫혀도 마지막 값이 맞음', async () => {
  const watcherA = await person('보는이');
  const watcherB = await person('닫는이');
  const people = [];
  for (let i = 0; i < N; i += 1) people.push(await person(`사람${i}`));
  const a = await open(watcherA.token);
  const b = await open(watcherB.token);
  await Promise.all([pong(a), pong(b)]);
  await flushed();
  a.batches.length = 0;
  b.batches.length = 0;

  // (1) N명이 한꺼번에 붙음: ceil(N/MAX) 프레임, 한 프레임에 MAX 명까지, N명이 한 번씩, 모두 접속 중
  const socks = await Promise.all(people.map((p) => open(p.token)));
  await Promise.all(socks.map(pong));
  await flushed();
  for (const s of [a, b]) {
    assert.equal(s.batches.length, Math.ceil(N / MAX), '나눠 보낸 프레임 수');
    assert.ok(s.batches.every((items) => items.length <= MAX), '한 프레임에 MAX 명까지');
    const ids = s.batches.flat().map((x) => x.userId);
    assert.deepEqual([...ids].sort((x, y) => x - y), people.map((p) => p.id).sort((x, y) => x - y), '받은 사람 = 바뀐 사람, 한 번씩');
    assert.ok(s.batches.flat().every((x) => x.online === true));
  }

  // (2) N명이 한꺼번에 자리를 비움. A 가 나눠 보낸 첫 프레임을 받는 순간 사람0 이 돌아오고, B 는 닫힘.
  a.batches.length = 0;
  b.batches.length = 0;
  let reacted = false;
  a.on('message', (m) => {
    if (reacted || JSON.parse(m).type !== 'presence.batch') return;
    reacted = true;
    socks[0].send(JSON.stringify({ type: 'presence', away: false }));
    b.terminate();
  });
  for (const s of socks) s.send(JSON.stringify({ type: 'presence', away: true }));
  await flushed();
  await flushed();
  assert.ok(reacted);
  const last = lastValues(a.batches);
  assert.equal(last.size, N + 1, '모두의 바뀜을 받음(닫힌 B 의 접속 안 함 포함)');
  assert.equal(last.get(watcherB.id), false, 'B 는 소켓이 닫혀 접속 안 함');
  assert.equal(last.get(people[0].id), true, '나눠 보내는 사이에 다시 바뀐 사람은 마지막 값(접속 중)');
  for (const p of people.slice(1)) assert.equal(last.get(p.id), false);
  assert.ok(a.batches.every((items) => items.length <= MAX));
  assert.ok(a.batches.length >= Math.ceil(N / MAX), '나눠 보냄');
  assert.ok(b.batches.length < a.batches.length, '닫힌 소켓에는 닫힌 뒤로 보내지 않음(나머지 차례는 A 에게만)');

  // (3) 그 뒤에도 묶음이 계속 나감(나눠 보내던 차례가 막히지 않음)
  a.batches.length = 0;
  socks[1].send(JSON.stringify({ type: 'presence', away: false }));
  await flushed();
  assert.deepEqual(a.batches.flat().map((x) => [x.userId, x.online]), [[people[1].id, true]]);
  for (const s of [a, ...socks]) s.close();
});

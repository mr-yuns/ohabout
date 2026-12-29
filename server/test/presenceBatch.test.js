// 접속 알림 묶음(설계 H3b): 인증에 presenceBatch 를 실은 앱은 접속 알림을 presenceBatchMs 동안 모아 { type: 'presence.batch', items } 한 번으로 받아요.
// 알리지 않은 옛 앱은 예전 presence 사건을 하나씩 바로 받고(모양 그대로), 받는 사람의 범위(함께 쓰는 공간·본인·숨김)는 둘이 같아요.
// 묶음의 범위는 내보낼 때 다시 골라요: 그사이 공간에서 빠진 사람에게 옛 사건이 늦게 가지 않아요.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { StatementSync } from 'node:sqlite';
import WebSocket from 'ws';
import { appClient } from './support/client.js';
import { createRoomServer } from '../src/server.js';

const AWAY_MS = 40; // 접속 안 함을 미루는 시간(시험용으로 줄임)
const BATCH_MS = 250; // 묶음 간격(서버 기본 1초를 시험용으로 줄임)
let srv, base, call, raw;
before(async () => {
  srv = createRoomServer({ rateLimit: false, backupDir: '', presenceAwayMs: AWAY_MS, presencePerMin: 1000, presenceBatchMs: BATCH_MS });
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
const open = (token, extra = {}) => new Promise((resolve) => {
  const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
  s.events = [];
  s.frames = [];
  s.on('message', (m) => { s.frames.push(String(m)); const msg = JSON.parse(m); s.events.push(msg); if (msg.type === 'hello') resolve(s); });
  s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: 3, ...extra })));
});
const batchOpen = (token, extra = {}) => open(token, { ...extra, presenceBatch: true });
const pong = (s) => new Promise((resolve) => {
  const on = (m) => { if (JSON.parse(m).type === 'pong') { s.off('message', on); resolve(); } };
  s.on('message', on);
  s.send(JSON.stringify({ type: 'ping' }));
});
const flushed = () => wait(BATCH_MS + 120);

let admin = null;
let n = 0;
async function person(name) {
  n += 1;
  const email = `owner@batch${n}.example.com`;
  const r = await call('POST', '/api/signup', { email, name, password: 'password-test-1' });
  if (admin) assert.equal((await raw('PATCH', `/api/admin/users/${r.user.id}`, { status: 'active' }, admin)).status, 200);
  const token = (await call('POST', '/api/login', { email, password: 'password-test-1' })).token;
  admin ||= token;
  return { id: r.user.id, token };
}
const singles = (s, who) => s.events.filter((e) => e.type === 'presence' && e.userId === who.id);
const batches = (s) => s.events.filter((e) => e.type === 'presence.batch');
const batched = (s, who) => batches(s).flatMap((b) => b.items).filter((x) => x.userId === who.id);

test('묶음을 받는 앱은 모아서 한 번에, 옛 앱은 예전 사건을 바로: 받는 값은 같고 type 만 빠짐', async () => {
  const other = await person('가동료');
  const me = await person('나주인');
  const newApp = await batchOpen(other.token); // 묶음을 받는 기기가 먼저 붙음(본인 접속도 묶음으로)
  const oldApp = await open(other.token);
  await Promise.all([pong(oldApp), pong(newApp)]);
  const mac = await batchOpen(me.token);
  await pong(mac);
  await Promise.all([pong(oldApp), pong(newApp)]);
  assert.equal(singles(oldApp, me).length, 1, '옛 앱은 바로 받음');
  assert.equal(batched(newApp, me).length, 0, '묶음은 아직 오지 않음');
  assert.equal(singles(newApp, me).length, 0, '묶음을 받는 앱에는 하나씩 오지 않음');
  await flushed();
  assert.equal(batches(newApp).length, 1, '본인 접속(붙을 때)과 나주인 접속이 한 묶음');
  const { type, ...single } = singles(oldApp, me)[0];
  assert.equal(type, 'presence');
  assert.deepEqual(batched(newApp, me), [single], '묶음의 값 = 옛 사건에서 type 만 뺀 값');
  assert.deepEqual(batched(newApp, other).map((x) => x.online), [true], '본인 접속도 묶음으로 받음');
  // 옛 앱이 받는 바이트는 예전 모양 그대로(칸 순서 포함)
  const frame = oldApp.frames.find((f) => f.includes('"presence"') && f.includes(me.id));
  assert.equal(frame, JSON.stringify({ type: 'presence', userId: me.id, name: '나주인', online: true, spaceIds: single.spaceIds, listed: true }));
  // 본인의 다른 기기(묶음)도 받음
  assert.deepEqual(batched(mac, me).map((x) => x.online), [true]);
  for (const s of [oldApp, newApp, mac]) s.close();
});

test('창 안에서 같은 사람이 여러 번 바뀌면 마지막 값 하나, 여러 사람은 한 묶음에 마지막으로 바뀐 순서로', async () => {
  const watcher = await person('다보는이');
  const a = await person('라가');
  const b = await person('마나');
  const w = await batchOpen(watcher.token);
  const old = await open(watcher.token);
  const sa = await open(a.token);
  const sb = await open(b.token);
  await Promise.all([pong(sa), pong(sb)]);
  await flushed();
  const start = batches(w).length;
  const oldStart = old.events.length;
  // a: 접속 안 함 → 다시 접속 중(창 안에서). b: 그 사이 접속 안 함
  sa.send(JSON.stringify({ type: 'presence', away: true }));
  await pong(sa);
  await wait(AWAY_MS + 40);
  sb.send(JSON.stringify({ type: 'presence', away: true }));
  await pong(sb);
  await wait(AWAY_MS + 40);
  sa.send(JSON.stringify({ type: 'presence', away: false }));
  await pong(sa);
  await pong(old);
  const oldSeen = old.events.slice(oldStart).filter((e) => e.type === 'presence').map((e) => [e.userId, e.online]);
  assert.deepEqual(oldSeen, [[a.id, false], [b.id, false], [a.id, true]], '옛 앱은 하나씩 모두 받음');
  await flushed();
  const got = batches(w).slice(start);
  assert.equal(got.length, 1, '한 묶음');
  assert.deepEqual(got[0].items.map((x) => [x.userId, x.online]), [[b.id, false], [a.id, true]], '사람마다 마지막 값, 마지막으로 바뀐 순서');
  // 묶음이 비면 보내지 않음
  const count = w.events.length;
  await flushed();
  assert.equal(w.events.length, count);
  for (const s of [w, old, sa, sb]) s.close();
});

test('작업 흐름 지원 알림(flowApp)도 묶음으로 가고, 접속 값과 합쳐짐', async () => {
  const watcher = await person('바보는이');
  const me = await person('사흐름');
  const w = await batchOpen(watcher.token);
  await pong(w);
  const mac = await open(me.token);
  await pong(mac);
  mac.send(JSON.stringify({ type: 'flow_capable' }));
  await pong(mac);
  await flushed();
  assert.deepEqual(batched(w, me).map((x) => [x.online, x.flowApp]), [[true, true]]);
  for (const s of [w, mac]) s.close();
});

test('범위: 공간을 함께 쓰지 않는 사람은 묶음에도 없고, 내보내기 전에 공간에서 빠지면 그 사건은 가지 않음', async () => {
  const outsider = await person('아바깥');
  const domain = 'corp-batch.example.com';
  const ownerSignup = await call('POST', '/api/signup', { email: `owner@${domain}`, name: '자대표', password: 'password-test-1' });
  assert.equal((await raw('PATCH', `/api/admin/users/${ownerSignup.user.id}`, { status: 'active' }, admin)).status, 200);
  const owner = { id: ownerSignup.user.id, token: (await call('POST', '/api/login', { email: `owner@${domain}`, password: 'password-test-1' })).token };
  assert.equal((await call('PUT', '/api/org/home', { name: 'Corp' }, owner.token)).status, 200);
  const staffSignup = await call('POST', '/api/signup', { email: `staff@${domain}`, name: '차직원', password: 'password-test-1' });
  assert.equal((await call('PATCH', `/api/org/users/${staffSignup.user.id}`, { status: 'active' }, owner.token)).status, 200);
  const staff = { id: staffSignup.user.id, token: (await call('POST', '/api/login', { email: `staff@${domain}`, password: 'password-test-1' })).token };
  assert.equal((await raw('PATCH', `/api/org/users/${staff.id}/scope`, { companyOnly: true }, owner.token)).status, 200);

  const outSock = await batchOpen(outsider.token);
  const ownerSock = await batchOpen(owner.token);
  const staffSock = await open(staff.token);
  await pong(staffSock);
  await flushed();
  assert.deepEqual(batched(ownerSock, staff).map((x) => x.online), [true], '같은 회사 사람은 받음');
  assert.deepEqual(batched(outSock, staff), [], '공간을 함께 쓰지 않는 사람은 받지 않음');

  // 전체 워크스페이스에 열면 받음(spaceIds 는 함께 쓰는 공간만)
  assert.equal((await raw('PATCH', `/api/org/users/${staff.id}/scope`, { companyOnly: false }, owner.token)).status, 200);
  staffSock.send(JSON.stringify({ type: 'presence', away: true }));
  await pong(staffSock);
  await wait(AWAY_MS + 40);
  await flushed();
  const allSpace = (await call('GET', '/api/spaces', undefined, outsider.token)).spaces.find((s) => s.isDefault).id;
  assert.deepEqual(batched(outSock, staff), [true, false].map((online) => ({ userId: staff.id, name: '차직원', online, spaceIds: [allSpace], listed: true })), '열린 순간의 접속 중과 그 뒤의 바뀜');

  // 사건이 모인 뒤, 내보내기 전에 다시 회사 전용으로 묶으면 바깥 사람에게는 가지 않음(회사 사람은 받음). 바깥 사람은 함께 쓰는 곳이 없어졌다는 꺼짐만 받음
  const outBefore = batched(outSock, staff).length;
  staffSock.send(JSON.stringify({ type: 'presence', away: false }));
  await pong(staffSock);
  assert.equal((await raw('PATCH', `/api/org/users/${staff.id}/scope`, { companyOnly: true }, owner.token)).status, 200);
  await flushed();
  assert.deepEqual(batched(outSock, staff).slice(outBefore).map((x) => [x.online, x.spaceIds]), [[false, []]], '빠진 뒤의 접속 중은 묶음에 없음');
  assert.equal(batched(ownerSock, staff).at(-1).online, true);
  for (const s of [outSock, ownerSock, staffSock]) s.close();
});

test('꺼진 알림이 모이는 사이 함께 쓰는 곳이 없어져도 접속 중으로 굳지 않음: 묶음을 받는 앱에만 꺼짐을 알리고, 사람은 받는 사람 수와 상관없이 한 번만 읽음', async (t) => {
  const domain = 'corp-gap.example.com';
  const ownerSignup = await call('POST', '/api/signup', { email: `owner@${domain}`, name: '카대표', password: 'password-test-1' });
  await raw('PATCH', `/api/admin/users/${ownerSignup.user.id}`, { status: 'active' }, admin);
  const owner = (await call('POST', '/api/login', { email: `owner@${domain}`, password: 'password-test-1' })).token;
  await call('PUT', '/api/org/home', { name: 'Gap' }, owner);
  const { user } = await call('POST', '/api/signup', { email: `staff@${domain}`, name: '타직원', password: 'password-test-1' });
  await call('PATCH', `/api/org/users/${user.id}`, { status: 'active' }, owner);
  const staff = { id: user.id, token: (await call('POST', '/api/login', { email: `staff@${domain}`, password: 'password-test-1' })).token };
  const scope = async (companyOnly) => assert.equal((await raw('PATCH', `/api/org/users/${staff.id}/scope`, { companyOnly }, owner)).status, 200);
  await scope(false);
  const others = [], socks = [];
  for (let i = 0; i < 8; i += 1) others.push(await person(`바깥${i}`));
  for (const p of others) socks.push(await batchOpen(p.token));
  const old = await open(others[0].token);
  let staffSock = await open(staff.token);
  t.after(() => { for (const s of [...socks, old, staffSock]) s.close(); });
  await pong(staffSock);
  await flushed();
  assert.deepEqual(socks.map((s) => batched(s, staff).at(-1)?.online), socks.map(() => true));
  // 앱을 끄고(옛 앱은 바로 앎) 묶음이 나가기 전에 빠짐
  staffSock.close();
  for (let i = 0; i < 100 && singles(old, staff).at(-1)?.online !== false; i += 1) await wait(5);
  const told = singles(old, staff).length;
  assert.equal(batched(socks[1], staff).at(-1).online, true, '묶음은 아직');
  await scope(true);
  await flushed();
  assert.deepEqual(socks.map((s) => batched(s, staff).at(-1).online), socks.map(() => false));
  assert.equal(singles(old, staff).length, told, '이미 아는 옛 앱에는 다시 보내지 않음');
  // 떨어진 뒤에 켜면 아무에게도 가지 않음
  const had = socks.map((s) => batched(s, staff).length);
  staffSock = await open(staff.token);
  await pong(staffSock);
  await flushed();
  assert.deepEqual(socks.map((s) => batched(s, staff).length), had);
  await scope(false);
  await flushed();
  assert.deepEqual(socks.map((s) => batched(s, staff).at(-1).online), socks.map(() => true));
  // 여덟에게 알려도 빠진 사람은 여덟 번 읽지 않음
  const { get } = StatementSync.prototype;
  let reads = 0;
  StatementSync.prototype.get = function (...args) { if (args[0] === staff.id && this.sourceSQL === 'SELECT * FROM users WHERE id = ?') reads += 1; return get.apply(this, args); };
  t.after(() => { StatementSync.prototype.get = get; });
  await scope(true);
  const inRequest = reads;
  await flushed();
  assert.deepEqual(socks.map((s) => batched(s, staff).at(-1).online), socks.map(() => false));
  t.diagnostic(`읽은 수 ${inRequest}`);
  assert.ok(reads < 8, `읽은 수 ${reads}`);
});

test('서버를 닫으면 모아 둔 묶음은 버리고 타이머도 남지 않음', async () => {
  const s2 = createRoomServer({ rateLimit: false, backupDir: '', presenceAwayMs: 0, presenceBatchMs: 60e3 });
  await new Promise((r) => s2.server.listen(0, '127.0.0.1', r));
  const b2 = `http://127.0.0.1:${s2.server.address().port}`;
  const raw2 = async (method, path, body, token) => {
    const res = await fetch(b2 + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  const c2 = appClient(raw2);
  const r = await c2('POST', '/api/signup', { email: 'owner@close-batch.example.com', name: '카닫기', password: 'password-test-1' });
  const token = (await c2('POST', '/api/login', { email: 'owner@close-batch.example.com', password: 'password-test-1' })).token;
  assert.ok(r.user.id);
  const sock = await new Promise((resolve) => {
    const s = new WebSocket(`${b2.replace('http', 'ws')}/ws`);
    s.on('message', (m) => { if (JSON.parse(m).type === 'hello') resolve(s); });
    s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: 3, presenceBatch: true })));
  });
  await new Promise((resolve) => { sock.once('message', resolve); sock.send(JSON.stringify({ type: 'ping' })); });
  await s2.close(); // 60초 타이머가 남으면 시험 프로세스가 끝나지 않거나 닫힌 DB 를 건드림
  sock.terminate();
});

test('묶음은 그 소켓이 붙은 뒤에 바뀐 사람만 담음(예전처럼, 그 전 상태는 접속자 목록으로)', async () => {
  const a = await person('앞사람');
  const b = await person('뒷사람');
  const watcher = await batchOpen(b.token); // 묶음을 켜 둠(모으기 시작)
  await pong(watcher);
  await flushed();
  const early = await batchOpen(a.token); // 앞사람이 먼저 붙음(묶음이 아직 나가지 않음)
  await pong(early);
  const late = await batchOpen(b.token); // 같은 묶음 간격 안에 뒷사람의 둘째 기기가 붙음
  await pong(late);
  await flushed();
  assert.deepEqual(batched(watcher, a).map((x) => x.online), [true], '먼저 붙어 있던 소켓은 받음');
  assert.deepEqual(batched(late, a), [], '앞사람이 바뀐 뒤에 붙은 소켓에는 담지 않음');
  // 그 뒤에 바뀌면 둘 다 받음
  early.send(JSON.stringify({ type: 'presence', away: true }));
  await wait(AWAY_MS + 60);
  await flushed();
  assert.equal(batched(watcher, a).at(-1).online, false);
  assert.equal(batched(late, a).at(-1)?.online, false, '붙은 뒤의 바뀜은 받음');
  for (const s of [watcher, early, late]) s.close();
});

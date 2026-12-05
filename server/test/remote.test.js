// 원격 내 AI 중계(docs/remote-ai.md): 같은 사용자의 폰 ↔ Mac 사이에서만, 방향대로, 크기·속도·대기열 상한 안에서 잠긴 body 를 넘기고,
// 서버는 body 를 저장하거나 기록에 남기지 않으며, 폰에 내 Mac 이 켜져 있는지(mac_status) 알립니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { appClient, PROTO } from './support/client.js';
import { createRoomServer } from '../src/server.js';

async function setup(names, limits = {}) {
  const srv = createRoomServer({ rateLimit: false, limits });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    return { status: res.status, ...(text ? JSON.parse(text) : {}) };
  };
  const call = appClient(raw);
  const P = {};
  let first = null;
  for (const [key, name] of names) {
    const made = await call('POST', '/api/signup', { email: `${key}@example.com`, name, password: 'password-test-1' });
    if (first) await call('POST', `/api/admin/users/${made.user.id}`, { status: 'active', orgAdmin: false }, P[first].token);
    P[key] = { id: made.user.id, token: first ? null : (await call('POST', '/api/login', { email: `${key}@example.com`, password: 'password-test-1', device: 'admin-setup' })).token };
    first ||= key;
  }
  const login = async (key, client = 'mac', device = '') => (await call('POST', '/api/login', { email: `${key}@example.com`, password: 'password-test-1', ...(client === 'mobile' ? { client, device } : device ? { device } : {}) })).token;
  return { srv, db: srv.db, base, call, raw, P, login, stop: () => srv.close() };
}
function socket(base, token, hello = {}) {
  return new Promise((resolve, reject) => {
    const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
    const got = [];
    s.closed = new Promise((r) => s.on('close', (code) => r(code)));
    s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: PROTO, ...hello })));
    s.on('message', (raw) => {
      const m = JSON.parse(raw);
      got.push(m);
      if (m.type === 'hello') setTimeout(() => resolve({ s, got, of: (type) => got.filter((x) => x.type === type) }), 40);
    });
    s.on('error', reject);
  });
}
const until = async (fn, ms = 3000) => { const t = Date.now(); while (!(await fn())) { if (Date.now() - t > ms) throw new Error('시간 안에 일어나지 않았어요'); await new Promise((r) => setTimeout(r, 15)); } };
const settle = (ms = 80) => new Promise((r) => setTimeout(r, ms));
const send = (c, m) => c.s.send(JSON.stringify({ type: 'remote', ...m }));
const ID = (n) => `msg-${String(n).padStart(6, '0')}`;
const sidOf = (db, device) => db.prepare('SELECT sid FROM sessions WHERE device = ?').get(device).sid;

test('같은 사용자만: 폰 → 그 사용자의 Mac, Mac → 그 사용자의 폰. 다른 사람·같은 종류 기기에는 넘기지 않음', async () => {
  const t = await setup([['a', '가온'], ['b', '나래']]);
  try {
    const mac = await socket(t.base, await t.login('a', 'mac', 'MacBook'));
    const phone = await socket(t.base, await t.login('a', 'mobile', 'iPhone'));
    const phone2 = await socket(t.base, await t.login('a', 'mobile', 'Galaxy'));
    const other = await socket(t.base, await t.login('b', 'mac', 'B Mac'));
    const otherPhone = await socket(t.base, await t.login('b', 'mobile', 'B phone'));
    send(phone, { id: ID(1), body: 'sealed-request-1' });
    await until(() => mac.of('remote').length === 1);
    const got = mac.of('remote')[0];
    assert.deepEqual(got, { type: 'remote', id: ID(1), fromSid: sidOf(t.db, 'iPhone'), body: 'sealed-request-1' });
    assert.match(got.fromSid, /^[0-9a-f]{24}$/);
    // Mac → 폰(지정 없음): 그 사용자의 모든 폰
    send(mac, { id: ID(2), body: 'sealed-event-2' });
    await until(() => phone.of('remote').length === 1 && phone2.of('remote').length === 1);
    assert.equal(phone.of('remote')[0].fromSid, sidOf(t.db, 'MacBook'));
    // Mac → 폰 하나(toSid)
    send(mac, { id: ID(3), toSid: sidOf(t.db, 'Galaxy'), body: 'only-galaxy' });
    await until(() => phone2.of('remote').length === 2);
    await settle();
    assert.equal(phone.of('remote').length, 1, '지정하지 않은 폰은 받지 않음');
    // 폰 → 다른 사람의 Mac 세션 번호를 지정해도 넘기지 않음(내 Mac 이 아님)
    send(phone, { id: ID(4), toSid: sidOf(t.db, 'B Mac'), body: 'to-someone-else' });
    await until(() => phone.of('remote_error').length === 1);
    assert.deepEqual(phone.of('remote_error')[0], { type: 'remote_error', id: ID(4), code: 'offline' });
    await settle();
    for (const c of [other, otherPhone]) assert.equal(c.of('remote').length, 0, '다른 사람은 아무것도 받지 않음');
    assert.equal(phone2.of('remote').filter((m) => m.id === ID(1)).length, 0, '폰 → 폰으로는 넘기지 않음');
    assert.equal(mac.of('remote').filter((m) => m.id === ID(2)).length, 0, 'Mac 이 보낸 것은 Mac 으로 돌아오지 않음');
    for (const c of [mac, phone, phone2, other, otherPhone]) c.s.close();
  } finally { await t.stop(); }
});

test('폰 → Mac: Mac 이 여러 대면 지정한 Mac, 지정이 없으면 가장 최근에 입력이 있던 Mac 한 대에만', async () => {
  const t = await setup([['a', '가온']]);
  try {
    const m1 = await socket(t.base, await t.login('a', 'mac', 'Mac One'));
    const m2 = await socket(t.base, await t.login('a', 'mac', 'Mac Two'));
    const phone = await socket(t.base, await t.login('a', 'mobile', 'iPhone'));
    m1.s.send(JSON.stringify({ type: 'active' }));
    await settle(40);
    send(phone, { id: ID(1), body: 'x' });
    await until(() => m1.of('remote').length === 1);
    await settle();
    assert.equal(m2.of('remote').length, 0);
    send(phone, { id: ID(2), toSid: sidOf(t.db, 'Mac Two'), body: 'y' });
    await until(() => m2.of('remote').length === 1);
    assert.equal(m1.of('remote').length, 1);
    for (const c of [m1, m2, phone]) c.s.close();
  } finally { await t.stop(); }
});

test('모양·크기·속도: 틀린 번호·빈 body·틀린 toSid 는 bad_request, 큰 body 는 too_big, 1초 상한과 10초 양 상한은 rate_limited', async () => {
  const t = await setup([['a', '가온']], { remotePerSecond: 5, remoteBodyMax: 2000, remoteBytesPer10s: 6000 });
  try {
    const mac = await socket(t.base, await t.login('a', 'mac', 'MacBook'));
    const phone = await socket(t.base, await t.login('a', 'mobile', 'iPhone'));
    send(phone, { id: 'bad id', body: 'x' });
    send(phone, { id: ID(1), body: '' });
    send(phone, { id: ID(2), body: 'x', toSid: 'zz' });
    send(phone, { id: ID(3), body: 'x'.repeat(2001) });
    await until(() => phone.of('remote_error').length === 4);
    assert.deepEqual(phone.of('remote_error').map((e) => [e.id, e.code]), [[null, 'bad_request'], [ID(1), 'bad_request'], [ID(2), 'bad_request'], [ID(3), 'too_big']]);
    await settle(1100);
    for (let i = 10; i < 17; i++) send(phone, { id: ID(i), body: 'ok' });
    await until(() => phone.of('remote_error').length === 6);
    assert.deepEqual(phone.of('remote_error').slice(4).map((e) => e.code), ['rate_limited', 'rate_limited']);
    assert.equal(mac.of('remote').length, 5);
    // 10초 양: 2000자 세 번이면 6000자를 넘음(1초 상한은 넘지 않게 천천히)
    await settle(1100);
    send(phone, { id: ID(20), body: 'a'.repeat(2000) });
    send(phone, { id: ID(21), body: 'b'.repeat(2000) });
    send(phone, { id: ID(22), body: 'c'.repeat(2000) });
    await until(() => phone.of('remote_error').length === 7);
    assert.deepEqual(phone.of('remote_error')[6], { type: 'remote_error', id: ID(22), code: 'rate_limited' });
    for (const c of [mac, phone]) c.s.close();
  } finally { await t.stop(); }
});

test('대기열: 받는 Mac 이 읽지 않아 못 보낸 양이 상한을 넘으면 busy 로 돌려주고 더 쌓지 않음', async () => {
  const t = await setup([['a', '가온']], { remotePerSecond: 10000, remoteBytesPer10s: 1e9, remoteQueueBytes: 64 * 1024 });
  try {
    const mac = await socket(t.base, await t.login('a', 'mac', 'MacBook'));
    const phone = await socket(t.base, await t.login('a', 'mobile', 'iPhone'));
    mac.s._socket.pause(); // Mac 이 읽지 않음 → 서버 쪽에 못 보낸 양이 쌓임
    const body = 'q'.repeat(200 * 1024);
    for (let i = 0; i < 200 && !phone.of('remote_error').length; i++) {
      send(phone, { id: ID(i), body });
      await settle(10);
    }
    await until(() => phone.of('remote_error').some((e) => e.code === 'busy'), 5000);
    mac.s.terminate();
    phone.s.close();
  } finally { await t.stop(); }
});

test('저장·기록 없음: 넘긴 body 는 DB 어디에도, 서버 기록(콘솔)에도 남지 않음', async () => {
  const t = await setup([['a', '가온']]);
  const lines = [];
  const keep = { log: console.log, error: console.error, warn: console.warn };
  console.log = (...a) => { lines.push(a.join(' ')); };
  console.error = (...a) => { lines.push(a.join(' ')); };
  console.warn = (...a) => { lines.push(a.join(' ')); };
  try {
    const mac = await socket(t.base, await t.login('a', 'mac', 'MacBook'));
    const phone = await socket(t.base, await t.login('a', 'mobile', 'iPhone'));
    const marker = 'MARKER-remote-body-7f3a';
    send(phone, { id: ID(1), body: `${marker}-p2m` });
    send(mac, { id: ID(2), body: `${marker}-m2p` });
    send(phone, { id: ID(3), body: `${marker}-too-big`.padEnd(256 * 1024 + 100, 'x') });
    await until(() => mac.of('remote').length === 1 && phone.of('remote').length === 1);
    await settle(150);
    const tables = t.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name);
    for (const name of tables) {
      const rows = t.db.prepare(`SELECT * FROM "${name}"`).all();
      assert.ok(!JSON.stringify(rows).includes(marker), `${name} 표에 body 가 남음`);
    }
    assert.ok(!lines.some((l) => l.includes(marker)), '서버 기록에 body 가 남음');
    assert.deepEqual(phone.of('remote_error').map((e) => [e.id, e.code]), [[ID(3), 'too_big']]);
    // 원격 메시지가 아닌 소켓 메시지는 예전처럼 64KB 를 넘으면 버림(연결은 유지)
    phone.s.send(JSON.stringify({ type: 'typing', roomId: 1, pad: 'p'.repeat(70 * 1024) }));
    await settle();
    assert.equal(phone.s.readyState, 1);
    for (const c of [mac, phone]) c.s.close();
  } finally {
    Object.assign(console, keep);
    await t.stop();
  }
});

test('mac_status: 폰이 붙을 때 한 번, Mac 이 붙거나 끊길 때마다 그 사용자의 폰에만. 세션 번호는 토큰과 무관한 sid', async () => {
  const t = await setup([['a', '가온'], ['b', '나래']]);
  try {
    const macToken = await t.login('a', 'mac', 'MacBook');
    const phone = await socket(t.base, await t.login('a', 'mobile', 'iPhone'));
    const otherPhone = await socket(t.base, await t.login('b', 'mobile', 'B phone'));
    const first = phone.of('mac_status')[0];
    assert.ok(first, '붙을 때 한 번 받음');
    const row = first.macs.find((m) => m.device === 'MacBook');
    assert.deepEqual({ ...row, lastSeen: !!row.lastSeen }, { sid: sidOf(t.db, 'MacBook'), device: 'MacBook', online: false, lastSeen: true });
    assert.ok(!first.macs.some((m) => m.device === 'iPhone'), '폰 세션은 목록에 없음');
    const mac = await socket(t.base, macToken);
    await until(() => phone.of('mac_status').length === 2);
    assert.equal(phone.of('mac_status')[1].macs.find((m) => m.device === 'MacBook').online, true);
    mac.s.send(JSON.stringify({ type: 'active' }));
    mac.s.close();
    await until(() => phone.of('mac_status').length === 3);
    assert.equal(phone.of('mac_status')[2].macs.find((m) => m.device === 'MacBook').online, false);
    assert.equal(otherPhone.of('mac_status').length, 1, '다른 사람의 폰에는 내 Mac 상태를 알리지 않음');
    assert.ok(!otherPhone.of('mac_status')[0].macs.some((m) => m.device === 'MacBook'));
    const text = JSON.stringify(phone.got);
    for (const s of t.db.prepare('SELECT token FROM sessions').all()) assert.ok(!text.includes(s.token.replace(/^sha256:/, '')), '토큰 해시를 알리지 않음');
    for (const c of [phone, otherPhone]) c.s.close();
  } finally { await t.stop(); }
});

test('인증 전 첫 메시지는 작아야 함: 4KB 를 넘으면 닫음(큰 프레임 상한은 인증한 원격 메시지용)', async () => {
  const t = await setup([['a', '가온']]);
  try {
    const token = await t.login('a');
    const s = new WebSocket(`${t.base.replace('http', 'ws')}/ws`);
    const closed = new Promise((r) => s.on('close', (code) => r(code)));
    s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: PROTO, pad: 'x'.repeat(5000) })));
    assert.equal(await closed, 4400);
  } finally { await t.stop(); }
});

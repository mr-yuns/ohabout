// 내 메모(홈 대시보드, app/core/memos.mjs) 방 서버 시험: 본인 것만 읽고 쓰기(남의 번호는 404, 목록에도 없음), 잠긴 글의 모양·판 번호 확인,
// 판이 다르면 409 stale(지금 값 함께), 고정은 판을 올리지 않음, 수 상한, memo.changed 는 내 연결에만, 계정을 지우면 메모도 지움.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createRoomServer } from '../src/server.js';
import { appClient, openSocket } from './support/client.js';

let srv, base, raw, call;
const T = {};
const sockets = [];
const ID = (n) => `memo${String(n).padStart(18, '0')}`; // 22자
const sealed = (rev, tail = 'x') => `s1.memo.${rev}.a.b.c.d.e.f.${tail}`; // 앞머리·조각 수만 서버가 봐요(글은 앱이 잠근 값)

before(async () => {
  srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const j = await res.json();
    return { status: res.status, ...j, ...(j.error ? { code: j.error.code, detail: j.error.detail } : {}) };
  };
  call = appClient(raw);
  for (const k of ['me', 'peer']) await call('POST', '/api/signup', { email: `${k}@example.com`, name: k, password: `password-${k}-1` });
  T.me = (await call('POST', '/api/login', { email: 'me@example.com', password: 'password-me-1' })).token;
  const peer = (await call('GET', '/api/admin/users', null, T.me)).users.find((u) => u.email === 'peer@example.com');
  assert.equal((await call('POST', `/api/admin/users/${peer.id}`, { status: 'active' }, T.me)).status, 200);
  T.peer = (await call('POST', '/api/login', { email: 'peer@example.com', password: 'password-peer-1' })).token;
});
after(() => { for (const s of sockets) s.close(); srv.close(); });

test('서비스 봇이 꺼져 있어도 메모를 지원하는 서버는 본인 응답에 기능을 알린다', async () => {
  const { user } = await raw('GET', '/api/me', null, T.me);
  assert.equal(user.features.memos, true);
  assert.equal(user.features.serviceBots, undefined);
});

test('만들기·읽기·고치기·고정·지우기: 고정 먼저·새것부터, 고치면 판이 오르고 고정은 판을 그대로', async () => {
  const a = await raw('POST', '/api/me/memos', { id: ID(1), sealed: sealed(1, 'one') }, T.me);
  assert.equal(a.status, 200);
  assert.equal(a.memo.rev, 1);
  assert.equal(a.memo.pinned, false);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await raw('POST', '/api/me/memos', { id: ID(2), sealed: sealed(1, 'two'), pinned: true }, T.me)).status, 200);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await raw('POST', '/api/me/memos', { id: ID(3), sealed: sealed(1, 'three') }, T.me)).status, 200);
  let list = (await raw('GET', '/api/me/memos', null, T.me)).memos;
  assert.deepEqual(list.map((m) => m.id), [ID(2), ID(3), ID(1)], '고정 먼저, 그다음 새것부터');
  const e = await raw('PATCH', `/api/me/memos/${ID(1)}`, { baseRev: 1, sealed: sealed(2, 'one2') }, T.me);
  assert.equal(e.status, 200);
  assert.equal(e.memo.rev, 2);
  assert.equal(e.memo.sealed, sealed(2, 'one2'));
  const p = await raw('PATCH', `/api/me/memos/${ID(1)}`, { pinned: true }, T.me);
  assert.equal(p.memo.pinned, true);
  assert.equal(p.memo.rev, 2, '고정은 판을 올리지 않음');
  assert.equal((await raw('DELETE', `/api/me/memos/${ID(3)}`, null, T.me)).deleted, true);
  list = (await raw('GET', '/api/me/memos', null, T.me)).memos;
  assert.deepEqual(list.map((m) => m.id), [ID(2), ID(1)]);
  assert.ok(list.every((m) => m.sealed.startsWith('s1.memo.')), '서버는 잠긴 글만 돌려줘요');
});

test('남의 메모: 목록에 없고, 고치기·고정·지우기는 404(있는지 알리지 않음), 같은 번호로 만들 수도 없음', async () => {
  assert.deepEqual((await raw('GET', '/api/me/memos', null, T.peer)).memos, []);
  for (const body of [{ baseRev: 2, sealed: sealed(3) }, { pinned: false }]) {
    const r = await raw('PATCH', `/api/me/memos/${ID(1)}`, body, T.peer);
    assert.equal(r.status, 404);
    assert.equal(r.code, 'no_memo');
  }
  assert.equal((await raw('DELETE', `/api/me/memos/${ID(1)}`, null, T.peer)).status, 404);
  assert.equal((await raw('PATCH', `/api/me/memos/${ID(99)}`, { pinned: true }, T.peer)).status, 404, '없는 번호도 같은 답');
  const taken = await raw('POST', '/api/me/memos', { id: ID(1), sealed: sealed(1) }, T.peer);
  assert.equal(taken.status, 409);
  // 내 메모는 그대로
  const mine = (await raw('GET', '/api/me/memos', null, T.me)).memos.find((m) => m.id === ID(1));
  assert.equal(mine.rev, 2);
  assert.equal(mine.sealed, sealed(2, 'one2'));
  // 로그인하지 않으면 읽을 수 없음
  assert.equal((await raw('GET', '/api/me/memos')).status, 401);
});

test('모양 확인: 번호 22자, 잠긴 글은 s1.memo.<판> 10조각·상한 안, 판이 다르면 409 stale 과 지금 값', async () => {
  const bad = async (body) => (await raw('POST', '/api/me/memos', body, T.me)).code;
  assert.equal(await bad({ id: 'short', sealed: sealed(1) }), 'bad_memo_id');
  assert.equal(await bad({ id: ID(10), sealed: '그냥 글' }), 'bad_sealed', '잠그지 않은 글은 받지 않음');
  assert.equal(await bad({ id: ID(10), sealed: sealed(2) }), 'bad_sealed', '새 메모는 판 1');
  assert.equal(await bad({ id: ID(10), sealed: 's1.botmem.1.a.b.c.d.e.f.g' }), 'bad_sealed', '다른 종류의 잠긴 값');
  assert.equal(await bad({ id: ID(10), sealed: `${sealed(1)}${'x'.repeat(64 * 1024)}` }), 'bad_sealed', '상한');
  const stale = await raw('PATCH', `/api/me/memos/${ID(1)}`, { baseRev: 1, sealed: sealed(2) }, T.me);
  assert.equal(stale.status, 409);
  assert.equal(stale.code, 'stale');
  assert.equal(stale.detail?.rev ?? stale.rev, 2, '지금 값을 함께');
  assert.equal((await raw('PATCH', `/api/me/memos/${ID(1)}`, { baseRev: 2, sealed: sealed(2) }, T.me)).code, 'bad_sealed', '새 판은 baseRev + 1');
  assert.equal((await raw('PATCH', `/api/me/memos/${ID(1)}`, {}, T.me)).code, 'bad_request');
});

test('memo.changed 는 내 연결(다른 기기 포함)에만, 내용 없이 번호만', async () => {
  const mine = await openSocket(WebSocket, base, T.me);
  const other = await openSocket(WebSocket, base, T.peer);
  sockets.push(mine, other);
  await raw('PATCH', `/api/me/memos/${ID(2)}`, { pinned: false }, T.me);
  await new Promise((r) => setTimeout(r, 50));
  const ev = mine.events.filter((e) => e.type === 'memo.changed');
  assert.deepEqual(ev.at(-1), { type: 'memo.changed', id: ID(2) });
  assert.ok(!other.events.some((e) => e.type === 'memo.changed'));
});

test('수 상한: 한 사람 1,000개까지', async () => {
  const have = (await raw('GET', '/api/me/memos', null, T.peer)).memos.length;
  for (let i = have; i < 1000; i++) assert.equal((await raw('POST', '/api/me/memos', { id: `peer${String(i).padStart(18, '0')}`, sealed: sealed(1) }, T.peer)).status, 200);
  const over = await raw('POST', '/api/me/memos', { id: `peer${'x'.repeat(18)}`, sealed: sealed(1) }, T.peer);
  assert.equal(over.status, 409);
  assert.equal(over.code, 'too_many');
  assert.equal((await raw('GET', '/api/me/memos', null, T.peer)).memos.length, 1000);
});

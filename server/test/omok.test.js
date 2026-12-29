// 대화방 게임 4단계 오목의 서버 흐름: 도전 대기 → [도전]·[수락](정원이 차면 들어온 사람의 salt 로 바로 시작, 흑은 서버 뽑기)
// → 번갈아 두기(차례 번호로 겹친 수 막기) → 무르기·시간 초과·기권·다섯 줄 → 공개된 씨앗으로 다시 계산. 상대 지정·1:1·구경꾼 실시간.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { appClient } from './support/client.js';
import { createRoomServer } from '../src/server.js';
import { verifyFairness, seedHashOf, newSalt } from '../src/games/index.mjs';

let srv, base;
const T = {};
const ID = {};
const call = appClient(rawCall);
async function rawCall(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json()) };
}
const ws = (token) => new Promise((resolve) => {
  const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
  s.events = [];
  s.on('message', (raw) => {
    const m = JSON.parse(raw);
    s.events.push(m);
    if (m.type === 'hello') resolve(s);
  });
  s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: 3 })));
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com', dbPath: join(mkdtempSync(join(tmpdir(), 'ohabout-omok-')), 'room.db') });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  await call('POST', '/api/signup', { email: 'plan@example.com', name: '정기획', password: 'password-test-1' });
  for (const [email, name] of [['back@example.com', '윤백엔드'], ['pub@example.com', '한퍼블']]) await call('POST', '/api/signup', { email, name, password: 'password-test-2' });
  T.plan = (await call('POST', '/api/login', { email: 'plan@example.com', password: 'password-test-1' })).token;
  // 가입 승인은 games.test.js 와 같은 길(회사 관리자를 세우고 그 관리자가 승인)
  for (const u of (await call('GET', '/api/admin/users', null, T.plan)).users.filter((u) => u.status === 'pending')) {
    if (u.email === 'back@example.com') await call('POST', `/api/admin/users/${u.id}`, { status: 'active', orgAdmin: true }, T.plan);
  }
  for (const k of ['back', 'pub']) T[k] = (await call('POST', '/api/login', { email: `${k}@example.com`, password: 'password-test-2' })).token;
  const pub = (await call('GET', '/api/admin/users', null, T.plan)).users.find((u) => u.email === 'pub@example.com');
  await rawCall('PATCH', `/api/org/users/${pub.id}`, { status: 'active', spaceKeys: [] }, T.back);
  T.pub = (await call('POST', '/api/login', { email: 'pub@example.com', password: 'password-test-2' })).token;
  for (const u of (await call('GET', '/api/users?q=', null, T.plan)).users) ID[u.email.split('@')[0]] = u.id;
  T.room = (await call('POST', '/api/rooms', { title: '오목', visibility: 'private', invite: [{ userId: ID.back }, { userId: ID.pub }] }, T.plan)).room.id;
});
after(() => srv.close?.());

const R = (room = T.room) => `/api/rooms/${room}`;
const open = (token, game, room) => call('POST', `${R(room)}/messages`, { kind: 'chat', body: '', game }, token);
const act = (token, gid, path, body = {}, room) => call('POST', `${R(room)}/games/${gid}/${path}`, body, token);
const look = (token, gid, room) => call('GET', `${R(room)}/games/${gid}`, null, token);
const tokenOf = (id) => T[Object.keys(ID).find((k) => ID[k] === id)];
const place = (g, x, y, room) => act(tokenOf(g.state.turn === 'b' ? g.state.black : g.state.white), g.id, 'move', { turnSeq: g.turnSeq, kind: 'place', data: { x, y } }, room);
const pullDeadline = async (gid) => {
  srv.db.prepare('UPDATE games SET deadline_at = ? WHERE message_id = ?').run(new Date(Date.now() + 60).toISOString(), gid);
  srv.restoreGameTimers();
  await wait(250);
};

test('오목: 누구나 도전 → [도전] 하면 바로 시작(흑 뽑기), 번갈아 두기, 겹친 수는 409, 다섯 줄로 끝·확인됨, 구경꾼도 실시간', async () => {
  const watcher = await ws(T.pub);
  const made = await open(T.plan, { type: 'omok', title: '점심 내기', config: {} });
  const m = made.messages[0];
  assert.deepEqual(m.meta.game, { type: 'omok', title: '점심 내기' });
  assert.equal(m.body, '⚫ 오목: 점심 내기');
  assert.equal(m.game.status, 'open');
  assert.deepEqual(m.game.config, { opponent: null });
  assert.deepEqual(m.game.players.map((p) => p.userId), [ID.plan]);
  // 두 번째 사람의 [도전]은 salt 가 있어야(정원이 차면 바로 시작)
  assert.equal((await act(T.back, m.id, 'join')).error.code, 'bad_salt');
  let g = (await act(T.back, m.id, 'join', { salt: newSalt() })).game;
  assert.equal(g.status, 'running');
  assert.equal(g.phase, 'play');
  assert.deepEqual([g.state.black, g.state.white].sort(), [ID.plan, ID.back].sort());
  assert.deepEqual(g.waiting, [g.state.black]);
  assert.ok(Date.parse(g.deadline) - Date.now() > 55000);
  assert.equal((await act(T.pub, m.id, 'join', { salt: newSalt() })).error.code, 'game_started');
  // 백이 먼저 두면 막힘, 구경꾼은 둘 수 없음
  const white = tokenOf(g.state.white);
  assert.equal((await act(white, m.id, 'move', { turnSeq: g.turnSeq, kind: 'place', data: { x: 7, y: 7 } })).error.code, 'bad_move');
  assert.equal((await act(T.pub, m.id, 'move', { turnSeq: g.turnSeq, kind: 'place', data: { x: 7, y: 7 } })).error.code, 'bad_move');
  // 같은 차례 번호로 겹쳐 보낸 두 수: 하나만 들어가고 다른 하나는 409 stale_turn
  const black = tokenOf(g.state.black);
  const both = await Promise.all([
    act(black, m.id, 'move', { turnSeq: g.turnSeq, kind: 'place', data: { x: 7, y: 7 } }),
    act(black, m.id, 'move', { turnSeq: g.turnSeq, kind: 'place', data: { x: 8, y: 8 } }),
  ]);
  assert.equal(both.filter((r) => r.game).length, 1);
  assert.equal(both.filter((r) => r.error?.code === 'stale_turn').length, 1);
  g = both.find((r) => r.game).game;
  assert.equal(g.state.stones.length, 1);
  // 같은 clientId 는 한 번만
  const once = { turnSeq: g.turnSeq, kind: 'place', data: { x: 0, y: 0 }, clientId: 'omok-once-1' };
  g = (await act(white, m.id, 'move', once)).game;
  const again = await act(white, m.id, 'move', once);
  assert.equal(again.repeated, true);
  assert.equal(again.game.state.stones.length, 2);
  // 흑 다섯 줄(첫 수 자리에서 가로로)
  const [bx, by] = g.state.stones[0];
  for (let i = 1; i <= 4; i++) {
    g = (await place(g, bx + i, by)).game;
    if (i < 4) g = (await place(g, i, 0)).game;
  }
  assert.equal(g.status, 'ended');
  assert.equal(g.result.reason, 'five');
  assert.equal(g.result.color, 'b');
  assert.equal(g.result.winner, g.state.black);
  assert.equal(g.result.count, 9);
  assert.equal(seedHashOf(g.seed), g.seedHash);
  assert.equal(verifyFairness(g).status, 'verified');
  assert.equal(verifyFairness({ ...g, result: { ...g.result, winner: g.state.white } }).status, 'mismatch');
  await wait(80);
  const seen = watcher.events.filter((e) => e.event === 'game.updated' && e.data.id === m.id);
  assert.ok(seen.length >= 10, `구경꾼도 수마다 받아요(${seen.length})`);
  assert.equal(seen.at(-1).data.status, 'ended');
  watcher.close();
});

test('오목: 상대 지정이면 그 사람만 [수락], 나 자신·구성원 아닌 사람은 상대로 못 골라요, 1:1 대화도 돼요', async () => {
  assert.equal((await open(T.plan, { type: 'omok', config: { opponent: ID.plan } })).error.code, 'bad_game');
  assert.equal((await open(T.plan, { type: 'omok', config: { opponent: 999999 } })).error.code, 'bad_game');
  assert.equal((await open(T.plan, { type: 'omok', config: { opponent: 'x' } })).error.code, 'bad_game');
  const m = (await open(T.plan, { type: 'omok', config: { opponent: ID.pub } })).messages[0];
  assert.deepEqual(m.game.config, { opponent: ID.pub });
  assert.equal((await act(T.back, m.id, 'join', { salt: newSalt() })).error.code, 'not_invited');
  const g = (await act(T.pub, m.id, 'join', { salt: newSalt() })).game;
  assert.equal(g.status, 'running');
  // 나감 = 상대 승
  const left = (await act(T.pub, m.id, 'leave')).game;
  assert.equal(left.status, 'ended');
  assert.equal(left.result.reason, 'leave');
  assert.equal(left.result.winner, ID.plan);
  assert.equal(verifyFairness(left).status, 'verified');
  // 1:1 대화
  const dm = (await call('POST', '/api/dm', { userId: ID.back }, T.plan)).room.id;
  const d = (await open(T.plan, { type: 'omok', config: { opponent: ID.back } }, dm)).messages[0];
  assert.equal(d.game.status, 'open');
  const dg = (await act(T.back, d.id, 'join', { salt: newSalt() }, dm)).game;
  assert.equal(dg.status, 'running');
  assert.equal((await act(T.plan, d.id, 'cancel', {}, dm)).game.status, 'cancelled');
});

test('오목: 무르기(요청 → 받기·거절), 시간 초과 3번이면 짐, 기권(내 차례가 아니어도)', async () => {
  const m = (await open(T.back, { type: 'omok', config: { opponent: ID.plan } })).messages[0];
  let g = (await act(T.plan, m.id, 'join', { salt: newSalt() })).game;
  const B = tokenOf(g.state.black);
  const W = tokenOf(g.state.white);
  g = (await place(g, 7, 7)).game;
  // 흑의 무르기 요청 → 백 차례가 '답하기'로, 30초
  g = (await act(B, m.id, 'move', { turnSeq: g.turnSeq, kind: 'undo' })).game;
  assert.equal(g.phase, 'undo');
  assert.deepEqual(g.waiting, [g.state.white]);
  assert.ok(Date.parse(g.deadline) - Date.now() < 31000);
  assert.equal((await act(W, m.id, 'move', { turnSeq: g.turnSeq, kind: 'place', data: { x: 1, y: 1 } })).error.code, 'bad_move');
  g = (await act(W, m.id, 'move', { turnSeq: g.turnSeq, kind: 'undo-answer', data: { accept: true } })).game;
  assert.equal(g.state.stones.length, 0);
  assert.equal(g.state.turn, 'b');
  assert.equal((await act(B, m.id, 'move', { turnSeq: g.turnSeq, kind: 'undo' })).error.code, 'bad_move', '방금 둔 수가 없어요');
  // 시간 초과: 흑이 세 번 넘기면 짐(사이에 백이 둠)
  await pullDeadline(m.id);
  g = (await look(T.plan, m.id)).game;
  assert.deepEqual(g.state.timeouts, { b: 1, w: 0 });
  assert.equal(g.state.turn, 'w');
  g = (await place(g, 0, 0)).game;
  await pullDeadline(m.id);
  g = (await look(T.plan, m.id)).game;
  g = (await place(g, 0, 1)).game;
  await pullDeadline(m.id);
  g = (await look(T.plan, m.id)).game;
  assert.equal(g.status, 'ended');
  assert.equal(g.result.reason, 'timeout');
  assert.equal(g.result.winner, g.state.white);
  assert.equal(verifyFairness(g).status, 'verified');
  // 기권: 내 차례가 아니어도
  const k = (await open(T.back, { type: 'omok', config: {} })).messages[0];
  let kg = (await act(T.pub, k.id, 'join', { salt: newSalt() })).game;
  const waiter = tokenOf(kg.state.white);
  kg = (await act(waiter, k.id, 'move', { turnSeq: kg.turnSeq, kind: 'resign' })).game;
  assert.equal(kg.status, 'ended');
  assert.equal(kg.result.reason, 'resign');
  assert.equal(kg.result.winner, kg.state.black);
  assert.equal(verifyFairness(kg).status, 'verified');
});

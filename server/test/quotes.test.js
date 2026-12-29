// 고른 글을 붙인 질문(docs/e2ee-design.md 8절 "고른 글을 붙인 질문", docs/features.md "글 고르기"):
//   · 고른 글은 질문 본문과 한 덩어리로 잠겨, 서버의 DB·실시간 이벤트·요청과 응답 어디에도 평문이 없습니다.
//   · 받는 사람의 앱은 질문을 풀어 고른 글(meta.quotes)과 꼬리를 뗀 본문을 봅니다.
//   · 구성원 목록에는 그 사람이 방에 들어온 시작점(fromId)이 실려, 앱이 "들어오기 전 글"을 알려 줄 수 있습니다. 1:1 대화에는 싣지 않습니다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import WebSocket from 'ws';
import { appClient, fileTransport, PROTO } from './support/client.js';
import { quoteOf } from './support/quotes.mjs';
import { createRoomServer } from '../src/server.js';

let srv, base, dir;
const wire = [];
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ohabout-quotes-'));
  srv = createRoomServer({ dbPath: join(dir, 'rooms.db'), rateLimit: false, backupDir: '' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
});
after(async () => {
  for (const s of sockets) s.close();
  await srv.close();
  rmSync(dir, { recursive: true, force: true });
});

async function rawCall(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (token) wire.push(JSON.stringify(body ?? null), text);
  return { status: res.status, ...JSON.parse(text) };
}
const call = appClient(rawCall, { files: fileTransport(() => base) });
const wait = (ms = 80) => new Promise((r) => setTimeout(r, ms));
const sockets = [];
const ws = (token) => new Promise((resolve) => {
  const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
  s.raw = [];
  sockets.push(s);
  s.on('message', (data) => { s.raw.push(String(data)); if (JSON.parse(data).type === 'hello') resolve(s); });
  s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: Number(PROTO) })));
});
function diskBytes() {
  srv.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const out = [];
  const walk = (path) => {
    for (const name of readdirSync(path)) {
      const full = join(path, name);
      if (statSync(full).isDirectory()) walk(full);
      else out.push(readFileSync(full));
    }
  };
  walk(dir);
  return Buffer.concat(out);
}

const P = {};
const T = {};
const SECRET = { first: '인수 대상 가나다상사의 가격은 삼백억', second: '계약 해지는 다음 달 말까지 비밀로', question: '이 두 글 기준으로 발표해도 되나요' };

test('준비: 세 사람, 가온·나래가 만든 방에 나중에 다솜이 들어옴', async () => {
  for (const [key, name] of [['a', '가온'], ['b', '나래'], ['c', '다솜']]) {
    await call('POST', '/api/signup', { email: `${key}@example.com`, name, password: 'password-test-1' });
    if (key !== 'a') {
      const id = (await call('GET', '/api/admin/users', null, P.a.token)).users.find((u) => u.email === `${key}@example.com`).id;
      if (key === 'b') await call('POST', `/api/admin/users/${id}`, { status: 'active', orgAdmin: true }, P.a.token);
      else await rawCall('PATCH', `/api/org/users/${id}`, { status: 'active', spaceKeys: [] }, P.b.token);
    }
    const out = await call('POST', '/api/login', { email: `${key}@example.com`, password: 'password-test-1' });
    P[key] = { id: out.user.id, token: out.token };
  }
  T.room = (await call('POST', '/api/rooms', { title: '협의 방', visibility: 'private', role: '기획', ai: 'claude', invite: [{ userId: P.b.id }] }, P.a.token)).room.id;
  await call('POST', `/api/rooms/${T.room}/join`, { role: '개발', ai: 'claude' }, P.b.token);
  T.first = (await call('POST', `/api/rooms/${T.room}/messages`, { body: SECRET.first }, P.a.token)).messages[0];
  T.second = (await call('POST', `/api/rooms/${T.room}/messages`, { body: SECRET.second }, P.b.token)).messages[0];
  // 이전 대화 보이기를 끈 방: 다솜은 들어온 뒤의 글부터 봄(고른 글의 "들어오기 전 글" 경고가 쓰이는 경우)
  assert.equal((await call('PATCH', `/api/rooms/${T.room}`, { historyVisible: false }, P.a.token)).room.historyVisible, false);
  assert.equal((await call('POST', `/api/rooms/${T.room}/members`, { userId: P.c.id }, P.a.token)).status, 200);
  await call('POST', `/api/rooms/${T.room}/join`, { role: 'QA', ai: 'none' }, P.c.token);
  T.dm = (await call('POST', '/api/dm', { userId: P.b.id }, P.a.token)).room.id;
});

test('구성원 목록의 시작점: 처음부터 있던 사람은 0, 이전 대화 보이기를 끈 방에 나중에 들어온 사람은 들어올 때의 마지막 글 번호. 1:1 대화에는 없음', async () => {
  const { members } = await call('GET', `/api/rooms/${T.room}`, null, P.a.token);
  const of = (id) => members.find((m) => m.userId === id);
  assert.equal(of(P.a.id).fromId, 0);
  assert.equal(of(P.b.id).fromId, 0);
  assert.ok(of(P.c.id).fromId >= T.second.id, JSON.stringify(of(P.c.id)));
  // 다솜에게도 같은 값이 보임(구성원 누구나 "누가 언제 들어왔는지"는 안내 줄로도 앎)
  assert.equal((await call('GET', `/api/rooms/${T.room}`, null, P.c.token)).members.find((m) => m.userId === P.c.id).fromId, of(P.c.id).fromId);
  const dm = await call('GET', `/api/rooms/${T.dm}`, null, P.a.token);
  assert.ok(dm.members.every((m) => !('fromId' in m)));
});

test('인용 원문 일괄 조회는 권한 있는 번호만 요청 순서로 반환하고 접근 가능한 메시지 수를 노출하지 않음', async () => {
  const later = (await call('POST', '/api/rooms/' + T.room + '/messages', { body: '나중에 쓴 원문' }, P.a.token)).messages[0];
  const response = await call('GET', '/api/rooms/' + T.room + '/quote-originals?ids=' + later.id + ',' + T.first.id + ',' + later.id + ',999999', null, P.b.token);
  assert.deepEqual(response.messages.map((m) => m.id), [later.id, T.first.id]);
  assert.equal(response.messages.find((m) => m.id === later.id).body, later.body);
  // 나중에 들어온 구성원은 들어오기 전의 두 원문을 어떤 방식으로도 열 수 없습니다.
  const late = await call('GET', '/api/rooms/' + T.room + '/quote-originals?ids=' + T.first.id + ',' + T.second.id + ',' + later.id, null, P.c.token);
  assert.deepEqual(late.messages.map((m) => m.id), [later.id]);
  assert.deepEqual((await call('GET', '/api/rooms/' + T.room + '/quote-originals?ids=', null, P.b.token)).messages, []);
  assert.equal((await call('GET', '/api/rooms/' + T.room + '/quote-originals?ids=' + T.first.id + ',x', null, P.b.token)).error.code, 'bad_ids');
  assert.equal((await call('GET', '/api/rooms/' + T.room + '/quote-originals?ids=' + Array.from({ length: 51 }, () => T.first.id).join(','), null, P.b.token)).error.code, 'too_many_ids');
  srv.db.prepare('UPDATE messages SET deleted = 1, body = ? WHERE id = ?').run('', later.id);
  const deleted = await call('GET', '/api/rooms/' + T.room + '/quote-originals?ids=' + later.id, null, P.b.token);
  assert.deepEqual([deleted.messages.length, deleted.messages[0].deleted, deleted.messages[0].body], [1, true, '']);
  const prefix = `/api/rooms/${T.room}/quote-originals?ids=`;
  const unavailable = await call('GET', prefix + T.first.id, null, P.c.token);
  assert.deepEqual(unavailable.messages, []);
  const reply = (await call('POST', `/api/rooms/${T.room}/messages`,
    {kind:'chat',body:'늦게 달았지만 이전 원문에 속한 답글',threadId:T.first.id}, P.b.token)).messages[0];
  assert.deepEqual((await call('GET', prefix + reply.id, null, P.c.token)).messages, []);
  assert.equal((await call('GET', prefix + reply.id, null, P.a.token)).messages[0].threadId,T.first.id);
  const foreign = (await call('POST', `/api/rooms/${T.dm}/messages`, {kind:'chat',body:'DM 전용'},P.a.token)).messages[0];
  assert.deepEqual((await call('GET', prefix + foreign.id, null, P.b.token)).messages, []);
  const denied = await call('GET', `/api/rooms/${T.dm}/quote-originals?ids=${foreign.id}`, null, P.c.token);
  assert.ok([403,404].includes(denied.status));
  assert.equal(denied.messages,undefined);
});

test('고른 글을 붙인 질문: DB·이벤트·요청과 응답에 평문이 없고, 받는 사람은 고른 글과 본문을 풂', async () => {
  const sb = await ws(P.b.token);
  const sc = await ws(P.c.token);
  await wait();
  const quotes = [quoteOf(T.first), quoteOf(T.second)];
  const out = await call('POST', `/api/rooms/${T.room}/messages`, { kind: 'question', body: SECRET.question, targetUserId: P.b.id, quotes, meta: { needsDecision: false } }, P.a.token);
  T.question = out.messages[0];
  assert.equal(T.question.body, SECRET.question);
  assert.deepEqual(T.question.meta.quotes.map((q) => q.id), [T.first.id, T.second.id]);
  await wait(150);
  // 서버가 아는 것은 글 종류와 대상뿐(평문 meta 에도 고른 글이 없음)
  const row = srv.db.prepare('SELECT * FROM messages WHERE id = ?').get(T.question.id);
  assert.equal(row.kind, 'question');
  assert.ok(!JSON.stringify(row).includes('quotes'));
  const disk = diskBytes();
  const events = [...sb.raw, ...sc.raw].filter((t) => t.includes(`"id":${T.question.id}`) || t.includes(`"messageId":${T.question.id}`)).join('\n');
  assert.ok(events.includes('"message.created"'), '질문 이벤트를 받았어야 함');
  const traffic = wire.slice(wire.findIndex((x) => x.includes('"kind":"question"'))).join('\n');
  for (const [name, text] of Object.entries(SECRET)) {
    if (name !== 'question') assert.ok(!traffic.includes(text), `질문 요청·응답에 고른 글 평문: ${name}`);
    assert.ok(!events.includes(text), `실시간 이벤트에 평문: ${name}`);
  }
  assert.ok(!disk.includes(Buffer.from(SECRET.question)), 'DB 에 질문 평문');
  // 원래 글과 질문(고른 글 포함) 모두 잠긴 값으로만 디스크에 있음
  assert.ok(!disk.includes(Buffer.from(SECRET.first)) && !disk.includes(Buffer.from(SECRET.second)), 'DB 에 고른 글 평문');
  // 받는 사람(나래)과 나중에 들어온 다솜 모두 질문을 풀어 고른 글을 봄
  for (const who of ['b', 'c']) {
    const { message } = await call('GET', `/api/rooms/${T.room}/messages/${T.question.id}`, null, P[who].token);
    assert.equal(message.body, SECRET.question, who);
    assert.deepEqual(message.meta.quotes.map((q) => [q.author, q.text]), [['가온', SECRET.first], ['나래', SECRET.second]], who);
  }
  // 다솜은 원래 글은 받지 못함(들어오기 전 글) — 앱이 올리기 전에 경고한 까닭
  assert.equal((await call('GET', `/api/rooms/${T.room}/messages/${T.first.id}`, null, P.c.token)).status, 404);
});

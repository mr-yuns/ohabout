// "이 방의 AI를 정했음"(members.ai_chosen)을 서버가 구성원 줄에 둡니다.
//   · 본인이 방에 들어가거나 역할·AI 를 저장하면(POST /api/rooms/:id/join) 1. 방을 만든 사람도 1. 초대로 들어온 줄은 0.
//   · 한 번 올라가면 내려가지 않습니다. 앱이 chosen: false 를 보내면(기본 AI를 아직 고르지 않음) 올리지 않습니다.
//   · 본인 줄에만 aiChosen 으로 실어 줍니다(방 내용의 me, 구성원 목록의 내 줄). 남의 줄에는 없습니다.
//   · 열을 처음 더하는 DB 에서는 역할이나 AI 가 있는 줄만 1 로 채웁니다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { appClient, PROTO, ACK } from './support/client.js';
import { createRoomServer } from '../src/server.js';

let srv, base, dir;
const start = async () => {
  srv = createRoomServer({ dbPath: join(dir, 'rooms.db'), rateLimit: false, backupDir: '' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
};
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ohabout-aichosen-'));
  await start();
});
after(async () => {
  await srv.close();
  rmSync(dir, { recursive: true, force: true });
});

async function rawCall(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, 'X-Room-Ack': ACK, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...JSON.parse(await res.text()) };
}
const call = appClient(rawCall);
const P = {};
const chosen = (room, who) => srv.db.prepare('SELECT ai_chosen FROM members WHERE room_id = ? AND user_id = ?').get(room, P[who].id).ai_chosen;
const me = async (room, who) => (await call('GET', `/api/rooms/${room}`, null, P[who].token)).me;

test('준비: 세 사람', async () => {
  for (const [key, name] of [['a', '가온'], ['b', '나래'], ['c', '다솜']]) {
    await call('POST', '/api/signup', { email: `${key}@acme.example`, name, password: 'password-test-1' });
    if (key === 'b') { const users = await call('GET', '/api/admin/users', null, P.a.token); await call('POST', `/api/admin/users/${users.users.find((u) => u.email === `${key}@acme.example`).id}`, { status: 'active', orgAdmin: true }, P.a.token); }
    if (key === 'c') { const users = await call('GET', '/api/admin/users', null, P.a.token); await rawCall('PATCH', `/api/org/users/${users.users.find((u) => u.email === `${key}@acme.example`).id}`, { status: 'active', spaceKeys: [] }, P.b.token); }
    const out = await call('POST', '/api/login', { email: `${key}@acme.example`, password: 'password-test-1' });
    P[key] = { id: out.user.id, token: out.token };
  }
});

test('만든 사람은 정한 것, 초대받은 줄은 아직 아님, 본인이 저장하면 정한 것', async () => {
  const snap = await call('POST', '/api/rooms', { title: '정했음 시험', visibility: 'private', ai: 'none', invite: [{ userId: P.b.id }, { userId: P.c.id }] }, P.a.token);
  const room = snap.room.id;
  assert.equal(snap.me.aiChosen, true); // 만든 사람: '안 씀'이어도 정한 것
  assert.deepEqual([chosen(room, 'a'), chosen(room, 'b'), chosen(room, 'c')], [1, 0, 0]);
  assert.equal((await me(room, 'b')).aiChosen, false);
  // 본인 줄에만 실림(남의 줄에는 필드가 없음)
  const members = (await call('GET', `/api/rooms/${room}`, null, P.b.token)).members;
  assert.equal(members.find((m) => m.userId === P.b.id).aiChosen, false);
  assert.equal('aiChosen' in members.find((m) => m.userId === P.a.id), false);
  // 일부러 '안 씀'으로 저장해도 정한 것. 다른 Mac(같은 계정의 다른 로그인)에서 읽어도 같음
  assert.equal((await call('POST', `/api/rooms/${room}/join`, { role: '', ai: 'none' }, P.b.token)).me.aiChosen, true);
  const again = await call('POST', '/api/login', { email: 'b@acme.example', password: 'password-test-1' });
  assert.equal((await call('GET', `/api/rooms/${room}`, null, again.token)).me.aiChosen, true);
  // 앱이 조용히 기본 AI로 맞추는 요청(같은 join)도 정한 것으로 올림
  assert.equal((await call('POST', `/api/rooms/${room}/join`, { role: '', ai: 'claude' }, P.c.token)).me.aiChosen, true);
});

test('chosen: false(기본 AI를 아직 고르지 않은 앱)는 올리지 않고, 한 번 올라간 값은 내리지 않음', async () => {
  const snap = await call('POST', '/api/rooms', { title: '아직 고르지 않음', visibility: 'public', ai: 'none', chosen: false }, P.a.token);
  const room = snap.room.id;
  assert.equal(snap.me.aiChosen, false);
  assert.equal((await call('POST', `/api/rooms/${room}/join`, { role: '', ai: 'none', chosen: false }, P.b.token)).me.aiChosen, false);
  assert.equal((await call('POST', `/api/rooms/${room}/join`, { role: '백엔드', ai: 'codex' }, P.b.token)).me.aiChosen, true);
  assert.equal((await call('POST', `/api/rooms/${room}/join`, { role: '백엔드', ai: 'none', chosen: false }, P.b.token)).me.aiChosen, true);
  // 나갔다 다시 초대받으면 새 줄이라 아직 정하지 않은 것
  await call('POST', `/api/rooms/${room}/leave`, {}, P.b.token);
  await call('POST', `/api/rooms/${room}/members`, { userId: P.b.id }, P.a.token);
  assert.equal(chosen(room, 'b'), 0);
});

test('onlyIfUnchosen: 늦은 기본 AI 요청은 명시 선택을 덮지 않고, 미선택 초대 역할은 보존함', async () => {
  const snap = await call('POST', '/api/rooms', { title: '조건부 기본 AI', visibility: 'private', ai: 'none', invite: [{ userId: P.b.id, role: '기획' }] }, P.a.token);
  const room = snap.room.id;
  const invited = await me(room, 'b');
  assert.deepEqual({ role: invited.role, ai: invited.ai, aiChosen: invited.aiChosen }, { role: '기획', ai: 'none', aiChosen: false });
  const applied = await call('POST', `/api/rooms/${room}/join`, { role: '', ai: 'codex', onlyIfUnchosen: true }, P.b.token);
  assert.deepEqual({ role: applied.me.role, ai: applied.me.ai, aiChosen: applied.me.aiChosen }, { role: '기획', ai: 'codex', aiChosen: true });
  const explicit = await call('POST', `/api/rooms/${room}/join`, { role: '검토', ai: 'none' }, P.b.token);
  assert.deepEqual({ role: explicit.me.role, ai: explicit.me.ai, aiChosen: explicit.me.aiChosen }, { role: '검토', ai: 'none', aiChosen: true });
  const stale = await call('POST', `/api/rooms/${room}/join`, { role: '', ai: 'claude', onlyIfUnchosen: true }, P.b.token);
  assert.deepEqual({ role: stale.me.role, ai: stale.me.ai, aiChosen: stale.me.aiChosen }, { role: '검토', ai: 'none', aiChosen: true });
});

test('열을 처음 더하는 DB: 역할이나 AI 가 있는 줄만 정한 것으로 채움', async () => {
  const room = (await call('POST', '/api/rooms', { title: '옛 자료', visibility: 'private', ai: 'none', invite: [{ userId: P.b.id }, { userId: P.c.id }] }, P.a.token)).room.id;
  await srv.close();
  // 옛 서버의 DB 를 흉내 냅니다: 열을 없애고 줄의 값만 남깁니다.
  const db = new DatabaseSync(join(dir, 'rooms.db'));
  db.exec('ALTER TABLE members DROP COLUMN ai_chosen');
  db.prepare("UPDATE members SET ai = 'none', role = '' WHERE room_id = ?").run(room);
  db.prepare("UPDATE members SET ai = 'codex' WHERE room_id = ? AND user_id = ?").run(room, P.b.id);
  db.prepare("UPDATE members SET role = '기획' WHERE room_id = ? AND user_id = ?").run(room, P.c.id);
  db.close();
  await start();
  assert.deepEqual([chosen(room, 'a'), chosen(room, 'b'), chosen(room, 'c')], [0, 1, 1]);
  // 다시 띄워도(열이 이미 있음) 값을 다시 채우지 않음
  srv.db.prepare('UPDATE members SET ai_chosen = 0 WHERE room_id = ? AND user_id = ?').run(room, P.b.id);
  await srv.close();
  await start();
  assert.equal(chosen(room, 'b'), 0);
});

test('방 목록에도 내 줄의 "정했음"을 실어, 앱이 작업 흐름 채널을 열지 않고도 기본 AI 로 맞출지 정함(정한 뒤에는 true)', async () => {
  const snap = await call('POST', '/api/rooms', { title: '목록 정했음', kind: 'feature', ai: 'claude', invite: [{ userId: P.b.id, role: 'QA' }] }, P.a.token);
  const room = snap.room.id;
  const row = async (who) => (await call('GET', '/api/rooms', null, P[who].token)).rooms.find((r) => r.id === room);
  assert.deepEqual([(await row('a')).myAiChosen, (await row('b')).myAiChosen, (await row('b')).myAi, (await row('b')).flow], [true, false, 'none', true]);
  // 앱이 기본 AI 로 맞춤(onlyIfUnchosen·chosen:false): 역할은 초대 때의 것을 그대로 두고, 사람이 고른 것이 아니라 정했음은 올리지 않음
  await call('POST', `/api/rooms/${room}/join`, { role: '', ai: 'codex', onlyIfUnchosen: true, chosen: false }, P.b.token);
  assert.deepEqual([(await row('b')).myAiChosen, (await row('b')).myAi, (await row('b')).myRole], [false, 'codex', 'QA']);
  // 이미 정했으면 다시 맞추는 요청은 아무것도 바꾸지 않음
  await call('POST', `/api/rooms/${room}/join`, { role: '', ai: 'claude', onlyIfUnchosen: true }, P.b.token);
  assert.equal((await row('b')).myAi, 'codex');
});

// API 키로 연결한 LLM 을 없앴습니다. 옛 앱이 'llm'·'internal' 을 보내도 거절하지 않고 '안 씀'으로 저장하고, 서버를 다시 켜면 옛 저장값도 바꿉니다.
test('없앤 LLM: 옛 앱이 보낸 llm·internal 은 none 으로 저장하고, 서버를 다시 켜면 옛 저장값도 바꾼다', async () => {
  const snap = await call('POST', '/api/rooms', { title: '옛 LLM 이름', visibility: 'private', ai: 'internal', invite: [{ userId: P.b.id }] }, P.a.token);
  const room = snap.room.id;
  const aiOf = (who) => srv.db.prepare('SELECT ai FROM members WHERE room_id = ? AND user_id = ?').get(room, P[who].id).ai;
  assert.equal(aiOf('a'), 'none');
  assert.equal((await call('POST', `/api/rooms/${room}/join`, { role: '', ai: 'internal' }, P.b.token)).me.ai, 'none');
  assert.equal((await call('POST', `/api/rooms/${room}/join`, { role: '', ai: 'llm' }, P.b.token)).me.ai, 'none');
  srv.db.prepare("UPDATE members SET ai = 'llm' WHERE room_id = ? AND user_id = ?").run(room, P.b.id);
  await srv.close();
  await start();
  assert.equal(aiOf('b'), 'none');
});

// 채널의 내 AI 는 Claude·Codex 만이 아니라 대화로 쓰는 모든 플랫폼이에요. 서버는 플랫폼 목록을 두지 않고 id 형식만 봐요(옛 앱의 claude·codex 도 그대로).
test('모든 플랫폼 id(형식이 맞으면)를 같은 규칙으로 받고, 형식이 틀린 이름은 거절함', async () => {
  const snap = await call('POST', '/api/rooms', { title: '플랫폼 동등성', visibility: 'private', ai: 'kiro', invite: [{ userId: P.b.id }] }, P.a.token);
  const room = snap.room.id;
  assert.equal(snap.me.ai, 'kiro', '만들 때도 ACP 플랫폼을 받음');
  for (const ai of ['claude', 'codex', 'antigravity', 'qwen-code', 'mimo-code', 'opencode2', 'new-agent-2027', 'none']) {
    assert.equal((await call('POST', `/api/rooms/${room}/join`, { role: '', ai }, P.b.token)).me.ai, ai, ai);
  }
  for (const ai of ['Kiro', '../x', 'a b', '-kiro', '9agent', 'x'.repeat(41), '', 42, null, 'constructor', 'prototype', '__proto__', 'tostring', 'valueof']) {
    const r = await rawCall('POST', `/api/rooms/${room}/join`, { role: '', ai }, P.b.token);
    assert.equal(r.status, 400, String(ai));
    assert.equal(r.error?.code ?? r.code, 'bad_ai', String(ai));
  }
  // 방을 만들 때 형식이 틀린 이름은 '안 씀'으로(예전 규칙과 같음)
  assert.equal((await call('POST', '/api/rooms', { title: '틀린 이름', visibility: 'private', ai: 'Bad Name' }, P.a.token)).me.ai, 'none');
});

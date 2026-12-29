// 채널의 단계별 방향(docs: piece 1): 방 열쇠로 잠긴 값 하나(PUT)와 구성원별 답(POST answers).
// 서버는 잠긴 값과 판 번호·답 값(agree·change·object)만 압니다. 판 번호가 맞을 때만 바뀌고(409 stale), 답은 부른 사람 것만 쓰입니다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { appClient, fileTransport } from './support/client.js';
import { createRoomServer } from '../src/server.js';
import { eraseAccountData } from '../src/db.js';

let srv, base;
const T = {};
const ID = {};
const PEOPLE = [['plan', '김기획', '기획'], ['design', '박디자인', '디자인'], ['back', '윤백엔드', '백엔드'], ['out', '외부인', '']];
before(async () => {
  srv = createRoomServer({ rateLimit: false });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  await call('POST', '/api/signup', { email: 'admin@example.com', name: '관리자', password: 'password-test-1' });
  T.admin = (await call('POST', '/api/login', { email: 'admin@example.com', password: 'password-test-1' })).token;
  for (const [key, name] of PEOPLE) {
    const email = `${key}@example.com`;
    const { user } = await call('POST', '/api/signup', { email, name, password: 'password-test-2' });
    const approved = key === 'plan'
      ? await call('POST', `/api/admin/users/${user.id}`, { status: 'active' }, T.admin)
      : await rawCall('PATCH', `/api/org/users/${user.id}`, { status: 'active' }, T.plan);
    assert.equal(approved.status, 200, approved.error?.message);
    T[key] = (await call('POST', '/api/login', { email, password: 'password-test-2' })).token;
  }
  for (const u of (await call('GET', '/api/users?q=', null, T.admin)).users) ID[u.email.split('@')[0]] = u.id;
});
after(() => srv.close());

const call = appClient(rawCall, { files: fileTransport(() => base) });
async function rawCall(method, path, body, token, at = base) {
  const res = await fetch(at + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json()) };
}
const ws = (token, viewing) => new Promise((resolve) => {
  const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
  s.events = [];
  s.on('message', (raw) => {
    const m = JSON.parse(raw);
    s.events.push(m);
    if (m.type === 'hello') { if (viewing) s.send(JSON.stringify({ type: 'view', roomId: viewing })); resolve(s); }
  });
  s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: 3 })));
});
const wait = (ms = 80) => new Promise((r) => setTimeout(r, ms));
// 단계 이름을 자유롭게 정한 방(담당 역할 없음). 만든 사람은 김기획, 박디자인·윤백엔드가 함께 있음.
const FREE = ['기획 검토', '기술 검토', '기획 확정', '디자인 작업', 'BE 작업', 'E2E 테스트'];
async function freeRoom(title, stages = FREE.map((label) => ({ label }))) {
  const made = await call('POST', '/api/rooms', { title, kind: 'feature', visibility: 'private', stages }, T.plan);
  assert.equal(made.status, 200);
  const id = made.room.id;
  await call('POST', `/api/rooms/${id}/join`, { role: '기획', ai: 'claude' }, T.plan);
  for (const [k, , role] of PEOPLE.slice(1, 3)) assert.equal((await call('POST', `/api/rooms/${id}/members`, { userId: ID[k], role }, T.plan)).status, 200);
  return { id, stages: made.room.stages };
}

const snap = (id, token) => call('GET', `/api/rooms/${id}`, null, token);
const sealed = (tag) => `v1.${'A'.repeat(15)}${tag}.${'B'.repeat(40)}`;
const keyOf = (id) => srv.db.prepare('SELECT key_version AS k FROM rooms WHERE id = ?').get(id).k;
const put = (room, body, token, extra = {}) => rawCall('PUT', `/api/rooms/${room.id}/direction`, { baseRev: 0, body, keyVersion: keyOf(room.id), ...extra }, token);
const answer = (room, token, extra = {}) => rawCall('POST', `/api/rooms/${room.id}/direction/answers`, { rev: 1, rows: {}, ...extra }, token);
const lines = (room) => srv.db.prepare("SELECT meta FROM messages WHERE room_id = ? AND kind = 'system'").all(room.id).map((r) => JSON.parse(r.meta)).filter((m) => m.event === 'direction');
const rowOf = (room) => srv.db.prepare('SELECT * FROM rooms WHERE id = ?').get(room.id);

test('direction: member PUT v1 stores sealed body only', async () => {
  const room = await freeRoom('방향 올리기');
  assert.equal((await snap(room.id, T.plan)).room.directionRev, 0);
  const sock = await ws(T.design, room.id);
  const before = rowOf(room).plan_revision;
  const r = await put(room, sealed('a'), T.design);
  assert.equal(r.status, 200, JSON.stringify(r.error));
  assert.deepEqual([r.room.directionRev, r.room.directionBy, r.room.direction, r.answers], [1, ID.design, sealed('a'), []]);
  const row = rowOf(room);
  assert.match(row.direction, /^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,}$/);
  assert.deepEqual([row.direction_rev, row.direction_by, row.plan_revision], [1, ID.design, before]);
  assert.ok(row.direction_at);
  assert.deepEqual(lines(room), [{ event: 'direction', state: 'proposed', rev: 1 }]);
  await wait();
  const ev = sock.events.filter((e) => e.event === 'direction.updated');
  assert.equal(ev.length, 1);
  assert.equal(ev[0].data.room.directionRev, 1);
  // 이벤트에는 방향 필드와 답만 실립니다(방 전체가 아님). REST 응답은 방 전체를 그대로 돌려줌
  assert.deepEqual(Object.keys(ev[0].data.room).sort(), ['direction', 'directionAt', 'directionBy', 'directionKey', 'directionRev', 'id']);
  assert.deepEqual(Object.keys(ev[0].data).sort(), ['answers', 'room']);
  assert.ok(r.room.title && r.room.stages);
  // 판 1 위에 판 2: 고침으로 남고 잠긴 값만 바뀜
  const two = await put(room, sealed('b'), T.back, { baseRev: 1 });
  assert.equal(two.status, 200);
  assert.deepEqual([two.room.directionRev, two.room.directionBy], [2, ID.back]);
  assert.deepEqual(lines(room).map((m) => [m.state, m.rev]), [['proposed', 1], ['changed', 2]]);
  assert.equal(rowOf(room).plan_revision, before);
  const s = await snap(room.id, T.plan);
  const rawSnap = await rawCall('GET', `/api/rooms/${room.id}`, null, T.plan);
  assert.deepEqual([rawSnap.room.directionRev, rawSnap.room.direction, rawSnap.directionAnswers, s.directionAnswers], [2, sealed('b'), [], []]);
  sock.close();
});

test('direction: two PUT with baseRev 0, one wins', async () => {
  const room = await freeRoom('방향 경쟁');
  const res = await Promise.all([put(room, sealed('c'), T.plan), put(room, sealed('d'), T.design)]);
  assert.deepEqual(res.map((r) => r.status).sort(), [200, 409]);
  const win = res.find((r) => r.status === 200);
  const lose = res.find((r) => r.status === 409);
  assert.equal(lose.error.code, 'stale');
  assert.equal(lose.error.detail.directionRev, 1);
  assert.equal(lose.error.detail.direction, win.room.direction);
  assert.equal(lose.error.detail.directionBy, win.room.directionBy);
  assert.equal(rowOf(room).direction_rev, 1);
  // 지나간 판 번호도 같음
  const old = await put(room, sealed('e'), T.back);
  assert.deepEqual([old.status, old.error.code, old.error.detail.directionRev], [409, 'stale', 1]);
});

test('direction: plaintext body is rejected', async () => {
  const room = await freeRoom('방향 평문');
  const r = await put(room, '{"rows":[]}', T.plan);
  assert.deepEqual([r.status, r.error.code], [400, 'not_sealed']);
  assert.equal((await put(room, sealed('f'), T.plan, { keyVersion: 99 })).error.code, 'key_stale');
  assert.equal((await put(room, sealed('f').padEnd(70000, 'B'), T.plan)).error.code, 'too_long');
  assert.equal((await put(room, sealed('f'), T.plan, { baseRev: 'x' })).error.code, 'bad_direction');
  assert.equal(rowOf(room).direction_rev, 0);
});

test('direction: non-member 403, DM/non-feature 400, archived requireWritable', async () => {
  const room = await freeRoom('방향 권한');
  const out = await put(room, sealed('g'), T.out);
  assert.ok([403, 404].includes(out.status), out.status);
  assert.equal(rowOf(room).direction_rev, 0);
  assert.equal((await answer(room, T.out)).status === 200, false);
  // 기능 개발 방이 아님
  const chat = await call('POST', '/api/rooms', { title: '그냥 방', kind: 'chat', visibility: 'private' }, T.plan);
  await call('POST', `/api/rooms/${chat.room.id}/join`, { role: '기획', ai: 'claude' }, T.plan);
  const nf = await put(chat.room, sealed('h'), T.plan);
  assert.deepEqual([nf.status, nf.error.code], [400, 'no_stages']);
  // 보관된 방
  await put(room, sealed('i'), T.plan);
  assert.equal((await call('PATCH', `/api/rooms/${room.id}`, { archived: true }, T.plan)).status, 200);
  const ar = await put(room, sealed('j'), T.plan, { baseRev: 1 });
  assert.deepEqual([ar.status, ar.error.code], [409, 'archived']);
  const aa = await answer(room, T.design, { rows: {} });
  assert.deepEqual([aa.status, aa.error.code], [409, 'archived']);
});

test('answers: stale rev 409; unknown stage id or value 400; object without note 400; answers are written only for the caller', async () => {
  const room = await freeRoom('방향 답');
  assert.equal((await answer(room, T.plan)).error.code, 'stale'); // 아직 방향이 없음
  await put(room, sealed('k'), T.plan);
  const [a, b] = room.stages;
  assert.equal((await answer(room, T.plan, { rev: 2 })).error.code, 'stale');
  const stale = await answer(room, T.plan, { rev: 0 });
  assert.deepEqual([stale.status, stale.error.detail.directionRev], [409, 1]);
  for (const rows of [{ nope: 'agree' }, { [a.id]: 'maybe' }, [a.id], null, 'agree', Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`s${i}`, 'agree']))]) {
    const bad = await answer(room, T.plan, { rows });
    assert.deepEqual([bad.status, bad.error.code], [400, 'bad_direction'], JSON.stringify(rows));
  }
  for (const v of ['object', 'change']) assert.equal((await answer(room, T.plan, { rows: { [a.id]: v } })).error.code, 'bad_direction');
  assert.equal((await answer(room, T.plan, { rows: { [a.id]: 'object' }, note: '평문 말' })).error.code, 'not_sealed');
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM direction_answers WHERE room_id = ?').get(room.id).n, 0);
  // 합쳐서 저장: 같은 판의 내 이전 답 위에 더함. userId 를 보내도 부른 사람 것만 쓰임
  const sock = await ws(T.plan, room.id);
  const one = await answer(room, T.design, { rows: { [a.id]: 'agree' }, userId: ID.plan });
  assert.equal(one.status, 200, JSON.stringify(one.error));
  const two = await answer(room, T.design, { rows: { [b.id]: 'object' }, note: sealed('n'), noteKey: keyOf(room.id) });
  assert.equal(two.status, 200, JSON.stringify(two.error));
  assert.deepEqual(two.answers.map((x) => [x.userId, x.rev, x.rows, x.note, x.noteKey]), [[ID.design, 1, { [a.id]: 'agree', [b.id]: 'object' }, sealed('n'), keyOf(room.id)]]);
  assert.deepEqual(srv.db.prepare('SELECT user_id FROM direction_answers WHERE room_id = ?').all(room.id).map((r) => r.user_id), [ID.design]);
  await wait();
  assert.equal(sock.events.filter((e) => e.event === 'direction.updated').length, 2); // 소켓을 연 뒤의 성공한 답 둘
  assert.deepEqual((await snap(room.id, T.back)).directionAnswers.map((x) => x.userId), [ID.design]);
  // 이번 요청에 말이 없으면 change 는 안 됨(예전 말은 셈하지 않음)
  assert.equal((await answer(room, T.design, { rows: { [a.id]: 'change' } })).error.code, 'bad_direction');
  assert.equal((await answer(room, T.design, { rows: { [a.id]: 'change' }, ...{ note: sealed('u'), noteKey: keyOf(room.id) } })).status, 200);
  // 새 판이 올라와도 이전 판의 답은 그대로 보임(바뀌지 않은 줄의 동의는 앱이 줄의 since 로 이어 셈)
  await put(room, sealed('l'), T.plan, { baseRev: 1 });
  assert.deepEqual((await snap(room.id, T.back)).directionAnswers.map((x) => [x.userId, x.rev, x.rows]), [[ID.design, 1, { [a.id]: 'change', [b.id]: 'object' }]]);
  sock.close();
});

test('answers: a new rev keeps each member\'s earlier-rev answers, newest first, capped per member', async () => {
  const room = await freeRoom('방향 지난 답');
  await put(room, sealed('v'), T.plan);
  const [a, b] = room.stages;
  const all = Object.fromEntries(room.stages.map((s) => [s.id, 'agree']));
  for (const t of [T.plan, T.design, T.back]) assert.equal((await answer(room, t, { rows: all })).status, 200);
  // 2판: 줄 B 만 바뀜. 1판의 답이 그대로 내려가야 A 의 동의가 이어짐
  await put(room, sealed('w'), T.plan, { baseRev: 1 });
  const two = await answer(room, T.design, { rev: 2, rows: { [b.id]: 'agree' } });
  assert.equal(two.status, 200, JSON.stringify(two.error));
  const seen = (await snap(room.id, T.back)).directionAnswers;
  assert.deepEqual(seen.map((x) => [x.userId, x.rev]), [[ID.design, 2], ...[ID.plan, ID.design, ID.back].map((u) => [u, 1])], 'newest rev first');
  assert.deepEqual(seen.find((x) => x.userId === ID.plan).rows, all);
  assert.deepEqual(two.answers.map((x) => x.rev), seen.map((x) => x.rev), 'the answers response carries the same records');
  // 한 사람당 최근 20판까지만
  for (let rev = 2; rev <= 22; rev++) {
    if (rev > 2) assert.equal((await put(room, sealed('x'), T.plan, { baseRev: rev - 1 })).status, 200);
    assert.equal((await answer(room, T.plan, { rev, rows: { [a.id]: 'agree' } })).status, 200);
  }
  const capped = (await snap(room.id, T.back)).directionAnswers.filter((x) => x.userId === ID.plan).map((x) => x.rev);
  assert.deepEqual(capped, Array.from({ length: 20 }, (_, i) => 22 - i));
});

test('answers: agreedNow writes one agreed line per rev from the rows the caller actually answered', async () => {
  const room = await freeRoom('방향 동의 줄');
  await put(room, sealed('m'), T.plan);
  const [a, b] = room.stages;
  const all = Object.fromEntries(room.stages.map((s) => [s.id, 'agree']));
  const agreed = () => lines(room).filter((m) => m.state === 'agreed');
  const count = () => srv.db.prepare('SELECT COUNT(*) AS n FROM direction_answers WHERE room_id = ?').get(room.id).n;
  // 이번 요청에 change·object 가 있거나, 합친 답에 남아 있거나, agreedNow 가 없으면 줄 없음(답은 저장됨)
  const obj = await answer(room, T.design, { rows: { [a.id]: 'agree', [b.id]: 'object' }, note: sealed('n'), noteKey: keyOf(room.id), agreedNow: true });
  assert.equal(obj.status, 200, JSON.stringify(obj.error));
  assert.equal((await answer(room, T.design, { rows: { [a.id]: 'agree' }, agreedNow: true })).status, 200); // b 의 object 가 남아 있음
  assert.equal((await answer(room, T.back, { rows: { [a.id]: 'change' }, note: sealed('c'), noteKey: keyOf(room.id), agreedNow: true })).status, 200);
  assert.equal((await answer(room, T.plan, { rows: { [a.id]: 'agree' } })).status, 200);
  assert.deepEqual(agreed(), []);
  assert.equal(count(), 3);
  // 클라이언트가 agreedNow 를 보내도 서버가 직접 셈: back 의 change 가 남아 있어 줄 없음(예전에는 이때 줄이 남았음)
  assert.equal((await answer(room, T.plan, { rows: { [a.id]: 'agree' }, agreedNow: true })).status, 200);
  assert.deepEqual(agreed(), []);
  // 다음 판: 담당 역할이 없는 단계는 정할 사람이 잠긴 본문에만 있어, 반대·바꿈이 없고 동의가 있으면 보내는 앱의 agreedNow 를 따라 한 번
  await put(room, sealed('o'), T.plan, { baseRev: 1 });
  const agree2 = (t) => answer(room, t, { rev: 2, rows: { [a.id]: 'agree' }, agreedNow: true });
  assert.equal((await agree2(T.plan)).status, 200);
  assert.deepEqual(agreed(), [{ event: 'direction', state: 'agreed', rev: 2, agreed: 2 }]);
  assert.equal((await agree2(T.design)).status, 200);
  assert.equal((await agree2(T.back)).status, 200);
  assert.deepEqual(JSON.parse(srv.db.prepare('SELECT rows FROM direction_answers WHERE room_id = ? AND user_id = ? AND rev = 2').get(room.id, ID.plan).rows), { [a.id]: 'agree' });
  assert.equal((await answer(room, T.plan, { rev: 2, rows: all, agreedNow: true })).status, 200);
  assert.deepEqual(agreed().map((m) => m.rev), [2], 'once per rev');
  // 힌트 없이는 줄 없음, 동의 없는 답(빈 rows)도 줄 없음
  await put(room, sealed('p'), T.plan, { baseRev: 2 });
  for (const t of [T.plan, T.design, T.back]) await answer(room, t, { rev: 3, rows: { [b.id]: 'agree' } });
  assert.deepEqual(agreed().map((m) => m.rev), [2]);
  await put(room, sealed('q'), T.plan, { baseRev: 3 });
  await answer(room, T.plan, { rev: 4, rows: {}, agreedNow: true });
  assert.deepEqual(agreed().map((m) => m.rev), [2]);
  assert.equal(JSON.stringify(lines(room)).includes('agree"'), false);
});

test('answers: a stage with assignees needs every assignee before the agreed line', async () => {
  const room = await freeRoom('담당 단계 동의', [{ label: '디자인', roles: ['디자인'] }, { label: '개발', roles: ['기획', '백엔드'] }]);
  await put(room, sealed('m'), T.plan);
  const [, dev] = room.stages;
  const agreed = () => lines(room).filter((m) => m.state === 'agreed');
  // 개발 단계의 담당자는 기획·백엔드: 기획 혼자 동의하고 agreedNow 를 보내도 줄 없음
  assert.equal((await answer(room, T.plan, { rows: { [dev.id]: 'agree' }, agreedNow: true })).status, 200);
  assert.deepEqual(agreed(), []);
  assert.equal((await answer(room, T.back, { rows: { [dev.id]: 'agree' }, agreedNow: true })).status, 200);
  assert.deepEqual(agreed().map((m) => m.rev), [1]);
});

test('answers: an earlier agree on an unchanged stage still counts after a new rev', async () => {
  const room = await freeRoom('앞 판 동의 잇기', [{ label: '디자인', roles: ['디자인'] }, { label: '개발', roles: ['기획', '백엔드'] }]);
  await put(room, sealed('m'), T.plan);
  const [, dev] = room.stages;
  const agreed = () => lines(room).filter((m) => m.state === 'agreed');
  // 1판: 기획이 개발에 동의, 백엔드는 아직. 디자인이 다른 줄만 고쳐 2판.
  assert.equal((await answer(room, T.plan, { rows: { [dev.id]: 'agree' }, agreedNow: true })).status, 200);
  assert.equal((await put(room, sealed('n'), T.design, { baseRev: 1 })).status, 200);
  // 2판: 백엔드가 개발에 동의 → 기획의 1판 동의를 이어 세어 줄이 남음
  assert.equal((await answer(room, T.back, { rev: 2, rows: { [dev.id]: 'agree' }, agreedNow: true })).status, 200);
  assert.deepEqual(agreed().map((m) => m.rev), [2]);
  // 3판: 지금 판에 change 가 있으면 앞 판 동의가 있어도 줄 없음
  assert.equal((await put(room, sealed('o'), T.design, { baseRev: 2 })).status, 200);
  assert.equal((await answer(room, T.design, { rev: 3, rows: { [room.stages[0].id]: 'change' }, note: sealed('c'), noteKey: keyOf(room.id) })).status, 200);
  assert.equal((await answer(room, T.back, { rev: 3, rows: { [dev.id]: 'agree' }, agreedNow: true })).status, 200);
  assert.deepEqual(agreed().map((m) => m.rev), [2]);
});

test('direction: a new PUT prunes answers older than the exported window', async () => {
  const room = await freeRoom('방향 오래된 답');
  await put(room, sealed('a'), T.plan);
  const [a] = room.stages;
  const revs = () => srv.db.prepare('SELECT DISTINCT rev FROM direction_answers WHERE room_id = ? ORDER BY rev').all(room.id).map((r) => r.rev);
  for (let rev = 1; rev <= 22; rev++) {
    if (rev > 1) assert.equal((await put(room, sealed('x'), T.plan, { baseRev: rev - 1 })).status, 200);
    assert.equal((await answer(room, T.design, { rev, rows: { [a.id]: 'agree' } })).status, 200);
  }
  // 지금 판 22: 22 - 20 = 2 이하는 지워지고 3..22 만 남음
  assert.deepEqual(revs(), Array.from({ length: 20 }, (_, i) => i + 3));
});

test('answers: notes need this request\'s own note, can be cleared; empty rows, unknown stages and cleared direction', async () => {
  const room = await freeRoom('방향 말');
  await put(room, sealed('s'), T.plan);
  const [a, b] = room.stages;
  const k = keyOf(room.id);
  const n = (t) => ({ note: sealed(t), noteKey: k });
  assert.equal((await answer(room, T.design, { rows: { [a.id]: 'object' }, ...n('t') })).status, 200);
  // 예전 말이 있어도 이번 요청에 change·object 가 있으면 새 말이 필요함
  assert.equal((await answer(room, T.design, { rows: { [b.id]: 'change' } })).error.code, 'bad_direction');
  // 말만 지우기: 남은 줄에 object 가 있으면 안 됨
  assert.equal((await answer(room, T.design, { rows: { [b.id]: 'agree' }, note: '' })).error.code, 'bad_direction');
  // 그 줄을 agree 로 바꾸며 말을 지움
  const cleared = await answer(room, T.design, { rows: { [a.id]: 'agree' }, note: '' });
  assert.equal(cleared.status, 200, JSON.stringify(cleared.error));
  assert.deepEqual(cleared.answers.map((x) => [x.rows[a.id], x.note, x.noteKey]), [['agree', '', 0]]);
  // 빈 rows
  assert.equal((await answer(room, T.design, { rows: {} })).error.code, 'bad_direction');
  // 지워진 방향(계정 삭제로 비워짐)에는 답 못 함
  srv.db.prepare("UPDATE rooms SET direction = '', direction_key = 0, direction_by = NULL WHERE id = ?").run(room.id);
  const gone = await answer(room, T.plan, { rows: { [a.id]: 'agree' } });
  assert.deepEqual([gone.status, gone.error.code], [409, 'stale']);
});

test('leave / room delete / account delete remove answers', async () => {
  const room = await freeRoom('방향 정리');
  await put(room, sealed('p'), T.plan);
  const [a] = room.stages;
  for (const t of [T.plan, T.design, T.back]) assert.equal((await answer(room, t, { rows: { [a.id]: 'agree' } })).status, 200);
  const count = () => srv.db.prepare('SELECT user_id FROM direction_answers WHERE room_id = ? ORDER BY user_id').all(room.id).map((r) => r.user_id);
  assert.deepEqual(count(), [ID.plan, ID.design, ID.back].sort((x, y) => x - y));
  // 나가면 그 사람의 답만 사라짐
  assert.equal((await call('POST', `/api/rooms/${room.id}/leave`, {}, T.back)).status, 200);
  assert.deepEqual(count(), [ID.plan, ID.design].sort((x, y) => x - y));
  // 계정 삭제: 그 사람의 답과, 그 사람이 올린 방향
  const mine = await freeRoom('방향 계정');
  await put(mine, sealed('q'), T.design);
  await answer(mine, T.design, { rows: { [mine.stages[0].id]: 'agree' } });
  assert.equal(eraseAccountData(srv.db, ID.design, new Date().toISOString(), Buffer.alloc(32, 7)) !== undefined, true);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM direction_answers WHERE user_id = ?').get(ID.design).n, 0);
  const after = rowOf(mine);
  assert.deepEqual([after.direction, after.direction_by, after.direction_rev], ['', null, 1]);
  // 방 삭제: 구성원이 나 혼자일 때 DELETE
  const solo = await call('POST', '/api/rooms', { title: '혼자 방', kind: 'feature', visibility: 'private', stages: FREE.map((label) => ({ label })) }, T.plan);
  await call('POST', `/api/rooms/${solo.room.id}/join`, { role: '기획', ai: 'claude' }, T.plan);
  await put(solo.room, sealed('r'), T.plan);
  await answer(solo.room, T.plan, { rows: { [solo.room.stages[0].id]: 'agree' } });
  assert.equal((await call('DELETE', `/api/rooms/${solo.room.id}`, null, T.plan)).status, 200);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM direction_answers WHERE room_id = ?').get(solo.room.id).n, 0);
});

test('migration: an old DB without direction columns opens and defaults to rev 0', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dir-'));
  const path = join(dir, 'old.db');
  const first = createRoomServer({ rateLimit: false, dbPath: path });
  await first.close();
  first.db.close();
  const raw = new DatabaseSync(path);
  for (const c of ['direction', 'direction_key', 'direction_rev', 'direction_by', 'direction_at']) raw.exec(`ALTER TABLE rooms DROP COLUMN ${c}`);
  raw.exec('DROP TABLE direction_answers');
  raw.close();
  const again = createRoomServer({ rateLimit: false, dbPath: path });
  try {
    const cols = again.db.prepare('PRAGMA table_info(rooms)').all().map((c) => c.name);
    for (const c of ['direction', 'direction_key', 'direction_rev', 'direction_by', 'direction_at']) assert.ok(cols.includes(c), c);
    assert.equal(again.db.prepare('SELECT COUNT(*) AS n FROM direction_answers').get().n, 0);
  } finally { await again.close(); again.db.close(); }
});

// 같은 역할이 여럿인 단계의 맡기와 나눠 맡기(docs/flow-design.md 3절 "맡기"): 남에게 맡긴 할 일의 권한, 잠근 사람(createdBy)과
// 잠긴 내용의 맡을 사람 확인, 맞바꾸기 막기, "내 차례", 맡겼다는 알림, 예전 DB·예전 행.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { appClient, fileTransport } from './support/client.js';
import { createRoomServer } from '../src/server.js';

let srv, base;
const T = {};
const ID = {};
const PEOPLE = [['plan', '김기획', '기획'], ['yun', '윤백엔드', '백엔드'], ['jung', '정백엔드', '백엔드'], ['front', '이프론트', '프론트']];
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
  const text = await res.text();
  assert.ok(text, `${method} ${path} 응답 본문이 비었어요 (HTTP ${res.status})`);
  return { status: res.status, ...JSON.parse(text) };
}
// capable: 작업 흐름을 지원하는 앱(flow_capable 을 알림). false 면 예전 앱.
const ws = (token, { capable = true } = {}) => new Promise((resolve) => {
  const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
  s.events = [];
  s.on('message', (raw) => {
    const m = JSON.parse(raw);
    s.events.push(m);
    if (m.type === 'hello') { if (capable) s.send(JSON.stringify({ type: 'flow_capable' })); setTimeout(() => resolve(s), 30); }
  });
  s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: 3 })));
});
const wait = (ms = 80) => new Promise((r) => setTimeout(r, ms));
const ROLE = Object.fromEntries(PEOPLE.map(([k, , role]) => [k, role]));
// BE 작업 → FE 작업 → 완료. 만든 사람은 김기획.
async function beRoom(title) {
  const made = await call('POST', '/api/rooms', { title, kind: 'feature', visibility: 'private', stages: [{ label: 'BE 작업' }, { label: 'FE 작업' }, { label: '완료' }] }, T.plan);
  assert.equal(made.status, 200);
  const id = made.room.id;
  assert.equal((await call('POST', `/api/rooms/${id}/join`, { role: ROLE.plan, ai: 'claude' }, T.plan)).status, 200);
  for (const k of ['yun', 'jung', 'front']) assert.equal((await call('POST', `/api/rooms/${id}/members`, { userId: ID[k], role: ROLE[k] }, T.plan)).status, 200);
  const sid = (label) => made.room.stages.find((s) => s.label === label).id;
  return { id, be: sid('BE 작업'), fe: sid('FE 작업') };
}
const tasksOf = async (room, token = T.plan) => (await call('GET', `/api/rooms/${room.id}/tasks`, null, token)).tasks;

test('나눠 맡기: 지금 단계에서 같은 역할 구성원에게만, 그 역할을 맡은 사람(아직 없으면 나)만. 맡은 사람에게 알림', async () => {
  const room = await beRoom('나눠 맡는 방');
  const add = (token, items) => call('POST', `/api/rooms/${room.id}/tasks`, { items }, token);
  const sock = await ws(T.jung);
  assert.equal((await add(T.yun, [{ stageId: room.be, title: '프론트에게', ownerId: ID.front }])).error.code, 'bad_owner', '다른 역할');
  assert.equal((await add(T.yun, [{ stageId: room.fe, title: '다음 단계', ownerId: ID.jung }])).error.code, 'bad_owner', '지금 단계가 아님');
  assert.equal((await add(T.plan, [{ stageId: room.be, title: '담당자가 아님', ownerId: ID.jung }])).error.code, 'bad_owner', '같은 역할 묶음이 아님');
  const r = await add(T.yun, [{ stageId: room.be, title: '주문 목록 API', byAi: true }, { stageId: room.be, title: '주문 취소 API', note: '2절', byAi: true, ownerId: ID.jung }]);
  assert.equal(r.status, 200);
  const cancel = r.tasks.find((t) => t.title === '주문 취소 API');
  assert.deepEqual([cancel.ownerId, cancel.ownerName, cancel.createdBy, cancel.note], [ID.jung, '정백엔드', ID.yun, '2절']);
  assert.deepEqual(r.tasks.find((t) => t.title === '주문 목록 API').createdBy, ID.yun);
  // 다른 구성원의 앱도 풀어 봄(잠근 사람 = createdBy, 잠긴 내용의 맡을 사람 = ownerId)
  assert.deepEqual((await tasksOf(room, T.front)).map((t) => [t.title, t.locked || '']), [['주문 목록 API', ''], ['주문 취소 API', '']]);
  // 맡은 사람에게 알림(제목은 서버가 모름)
  await wait();
  const note = sock.events.find((e) => e.type === 'notify' && e.kind === 'assign');
  assert.deepEqual([note.roomId, note.taskId, note.from, 'title' in note], [room.id, cancel.id, '윤백엔드', false]);
  // 맡은 사람이 있으면 다른 사람은 나눠 맡기지 못함(혼자 할 일을 올리는 것은 됨)
  assert.equal((await add(T.jung, [{ stageId: room.be, title: '윤에게', ownerId: ID.yun }])).error.code, 'not_claimer');
  assert.equal((await add(T.jung, [{ stageId: room.be, title: '함께하기' }])).status, 200);
  // 맡겨진 사람은 자기 할 일처럼 상태를 바꿈. 맡긴 사람은 고치지 못함
  assert.equal((await call('PATCH', `/api/rooms/${room.id}/tasks/${cancel.id}`, { status: 'doing' }, T.jung)).status, 200);
  assert.equal((await call('PATCH', `/api/rooms/${room.id}/tasks/${cancel.id}`, { status: 'done' }, T.yun)).error.code, 'not_task_owner');
  // 맡겨진 사람이 제목을 고치면 그 사람이 다시 잠그고 올린 사람이 됨
  const edited = (await call('PATCH', `/api/rooms/${room.id}/tasks/${cancel.id}`, { title: '주문 취소 API(사유 포함)' }, T.jung)).tasks.find((t) => t.id === cancel.id);
  assert.deepEqual([edited.title, edited.createdBy, edited.ownerId, edited.locked], ['주문 취소 API(사유 포함)', ID.jung, ID.jung, undefined]);
  sock.close();
  // 예전 앱(접속해 있지만 작업 흐름을 지원하지 않음)을 쓰는 사람에게는 분담을 요청하지 않음(승인·거절을 할 수 없음)
  await wait();
  const old = await ws(T.jung, { capable: false });
  assert.equal((await add(T.yun, [{ stageId: room.be, title: '예전 앱에게', ownerId: ID.jung }])).error.code, 'old_app');
  old.close();
  await wait();
});

test('분담할 사람 바꾸기: 돌려보내기(올린 사람에게, 다시 잠그지 않음)·넘겨받기(같은 역할이 가져옴)는 시작 전 할 일만', async () => {
  const room = await beRoom('맡기를 바꾸는 방');
  const [mine, given] = (await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: room.be, title: '목록 API' }, { stageId: room.be, title: '취소 API', ownerId: ID.jung }] }, T.yun)).tasks;
  const patch = (id, body, token) => call('PATCH', `/api/rooms/${room.id}/tasks/${id}`, body, token);
  // 돌려보내기: 요청받은 사람이 올린 사람에게 되돌림. 다시 잠그지 않아(body 없이) 올린 사람이 그대로이고 모두가 풀어 봄. 올린 사람에게 알림 한 줄
  const sock = await ws(T.yun);
  const rows = srv.db.prepare('SELECT body FROM tasks WHERE id = ?').get(given.id).body;
  let r = await patch(given.id, { ownerId: ID.yun }, T.jung);
  let t = r.tasks.find((x) => x.id === given.id);
  assert.deepEqual([t.ownerId, t.createdBy, t.title, t.locked], [ID.yun, ID.yun, '취소 API', undefined]);
  assert.equal(srv.db.prepare('SELECT body FROM tasks WHERE id = ?').get(given.id).body, rows, '잠긴 내용은 그대로');
  assert.equal((await tasksOf(room, T.front)).find((x) => x.id === given.id).locked, undefined);
  await wait();
  const note = sock.events.find((e) => e.type === 'notify' && e.kind === 'returned');
  assert.deepEqual([note.taskId, note.from], [given.id, '정백엔드']);
  sock.close();
  // body 없이 바꿀 수 있는 것은 돌려보내기뿐(분담 요청·넘겨받기는 다시 잠근 내용이 필요)
  assert.equal((await rawCall('PATCH', `/api/rooms/${room.id}/tasks/${given.id}`, { ownerId: ID.jung }, T.jung)).error.code, 'bad_owner');
  // 맡겨진 사람이 아닌 사람이 남에게 넘기지 못함. 같은 역할이 아니면 가져오지 못함
  assert.equal((await patch(given.id, { ownerId: ID.jung }, T.plan)).error.code, 'bad_owner');
  assert.equal((await patch(given.id, { ownerId: ID.front }, T.front)).error.code, 'bad_owner');
  // 내가 맡기: 같은 역할이 시작 전 할 일을 가져옴
  r = await patch(mine.id, { ownerId: ID.jung }, T.jung);
  t = r.tasks.find((x) => x.id === mine.id);
  assert.deepEqual([t.ownerId, t.createdBy, t.title], [ID.jung, ID.jung, '목록 API']);
  // 시작한 할 일은 바꾸지 못함
  assert.equal((await patch(mine.id, { status: 'doing' }, T.jung)).status, 200);
  assert.equal((await patch(mine.id, { ownerId: ID.yun }, T.yun)).error.code, 'task_started');
  // 맡을 사람을 바꾸면서 다시 잠근 내용을 보내지 않으면 받지 않음(받는 앱이 잠긴 내용으로 맡은 사람을 확인하므로)
  assert.equal((await rawCall('PATCH', `/api/rooms/${room.id}/tasks/${given.id}`, { ownerId: ID.jung }, T.yun)).error.code, 'bad_owner');
  // 지난 단계의 할 일은 바꾸지 못함
  await call('POST', `/api/rooms/${room.id}/stage/advance`, { from: room.be, force: true }, T.yun);
  assert.equal((await patch(given.id, { ownerId: ID.jung }, T.yun)).error.code, 'task_started');
});

test('맞바꾸기 막기: 서버가 맡은 사람이나 올린 사람을 바꿔 치면 앱이 열지 않음. 예전 행(created_by 없음)은 맡은 사람이 올린 사람', async () => {
  const room = await beRoom('맞바꾸는 방');
  const [own, given] = (await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: room.be, title: '혼자 할 일' }, { stageId: room.be, title: '맡긴 일', ownerId: ID.jung }] }, T.yun)).tasks;
  const row = (id) => ({ ...srv.db.prepare('SELECT owner_id, created_by FROM tasks WHERE id = ?').get(id) });
  assert.deepEqual(row(given.id), { owner_id: ID.jung, created_by: ID.yun });
  const look = async (id) => (await tasksOf(room)).find((t) => t.id === id);
  // 맡긴 일의 맡은 사람을 다른 사람으로(서버가 바꿔 침): 잠긴 내용의 맡을 사람과 달라 열지 않음
  srv.db.prepare('UPDATE tasks SET owner_id = ? WHERE id = ?').run(ID.front, given.id);
  assert.equal((await look(given.id)).locked, 'failed');
  // 올린 사람을 맡은 사람으로 바꿔 쳐도(잠근 사람이 다름) 열지 않음
  srv.db.prepare('UPDATE tasks SET owner_id = ?, created_by = ? WHERE id = ?').run(ID.jung, ID.jung, given.id);
  assert.equal((await look(given.id)).locked, 'failed');
  srv.db.prepare('UPDATE tasks SET created_by = ? WHERE id = ?').run(ID.yun, given.id);
  assert.equal((await look(given.id)).title, '맡긴 일');
  // 혼자 할 일을 남에게 맡긴 것처럼 바꿔 치면(맡은 사람만 바꿈) 열지 않음
  srv.db.prepare('UPDATE tasks SET owner_id = ? WHERE id = ?').run(ID.jung, own.id);
  assert.equal((await look(own.id)).locked, 'failed');
  srv.db.prepare('UPDATE tasks SET owner_id = ? WHERE id = ?').run(ID.yun, own.id);
  // 예전 행: created_by 가 비어 있으면 맡은 사람이 올린 사람
  srv.db.prepare('UPDATE tasks SET created_by = NULL WHERE id = ?').run(own.id);
  const old = await look(own.id);
  assert.deepEqual([old.createdBy, old.title, old.locked], [ID.yun, '혼자 할 일', undefined]);
});

test('내 차례·넘기기: 같은 역할의 다른 사람이 맡으면 그 사람의 "내 차례"에서 빠지고, 나눠 맡은 사람은 끝나지 않은 할 일이 있는 동안 남음', async () => {
  const room = await beRoom('내 차례 방');
  await call('PATCH', `/api/rooms/${room.id}`, { flow: true }, T.plan);
  const turn = async (token) => (await call('GET', '/api/my-turn', null, token)).stages.filter((x) => x.roomId === room.id).length;
  assert.deepEqual([await turn(T.yun), await turn(T.jung)], [1, 1]);
  const [a] = (await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: room.be, title: '목록 API' }] }, T.yun)).tasks;
  assert.deepEqual([await turn(T.yun), await turn(T.jung)], [1, 0], '맡은 사람이 있으면 같은 역할의 다른 사람은 응답한 것으로 봄');
  const given = (await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: room.be, title: '취소 API', ownerId: ID.jung }] }, T.yun)).tasks.find((t) => t.title === '취소 API');
  assert.equal(await turn(T.jung), 1, '맡겨진 할 일이 있으면 내 차례');
  // 둘 다 끝나야 넘김(끝나지 않은 할 일)
  await call('PATCH', `/api/rooms/${room.id}/tasks/${a.id}`, { status: 'done' }, T.yun);
  assert.equal((await call('POST', `/api/rooms/${room.id}/stage/advance`, { from: room.be }, T.yun)).error.code, 'open_tasks');
  await call('PATCH', `/api/rooms/${room.id}/tasks/${given.id}`, { status: 'done' }, T.jung);
  assert.deepEqual([await turn(T.yun), await turn(T.jung)], [0, 0]);
  assert.equal((await call('POST', `/api/rooms/${room.id}/stage/advance`, { from: room.be }, T.yun)).room.stage, room.fe);
});

test('예전 DB: tasks 에 created_by 열이 없으면 열을 더하고, 예전 행은 맡은 사람이 올린 사람', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'room-claim-'));
  const path = join(dir, 'rooms.db');
  const open = async () => {
    const s = createRoomServer({ dbPath: path, rateLimit: false, backupDir: '' });
    t.after(async () => {
      if (s.server.listening) await s.close();
      if (s.db.isOpen) s.db.close();
    });
    await new Promise((r) => s.server.listen(0, '127.0.0.1', r));
    return s;
  };
  let s = await open();
  let at = `http://127.0.0.1:${s.server.address().port}`;
  await call('POST', '/api/signup', { email: 'old@example.com', name: '옛사람', password: 'password-test-1' }, null, at);
  let token = (await call('POST', '/api/login', { email: 'old@example.com', password: 'password-test-1' }, null, at)).token;
  const made = await call('POST', '/api/rooms', { title: '옛 방', kind: 'feature', visibility: 'private' }, token, at);
  await call('POST', `/api/rooms/${made.room.id}/join`, { role: '기획', ai: 'claude' }, token, at);
  await call('POST', `/api/rooms/${made.room.id}/tasks`, { items: [{ stageId: made.room.stages[0].id, title: '옛 할 일' }] }, token, at);
  await s.close();
  try { s.db.close(); } catch {}
  const old = new DatabaseSync(path);
  old.exec('ALTER TABLE tasks DROP COLUMN created_by');
  old.exec('ALTER TABLE tasks DROP COLUMN revision');
  old.close();
  s = await open();
  at = `http://127.0.0.1:${s.server.address().port}`;
  assert.ok(s.db.prepare('PRAGMA table_info(tasks)').all().some((c) => c.name === 'created_by'));
  token = (await call('POST', '/api/login', { email: 'old@example.com', password: 'password-test-1' }, null, at)).token;
  const [restored] = (await call('GET', `/api/rooms/${made.room.id}/tasks`, null, token, at)).tasks;
  assert.deepEqual([restored.title, restored.createdBy === restored.ownerId, restored.locked, restored.revision], ['옛 할 일', true, undefined, 0]);
  await s.close();
});

test('검토 뒤: 거두기(body 없이 내 할 일로)·요청한 사람의 "안 함"·담당을 넘긴 사람에게는 돌려보내기 금지·넘겨받기는 담당자가 시작 전일 때만·되돌리기에 body 금지', async () => {
  const room = await beRoom('검토 뒤 방');
  const add = (token, items) => call('POST', `/api/rooms/${room.id}/tasks`, { items }, token);
  const patch = (id, body, token) => call('PATCH', `/api/rooms/${room.id}/tasks/${id}`, body, token);
  const [, given, other] = (await add(T.yun, [{ stageId: room.be, title: '목록 API' }, { stageId: room.be, title: '취소 API', ownerId: ID.jung }, { stageId: room.be, title: '환불 API', ownerId: ID.jung }])).tasks;
  // 되돌리기(올린 사람에게)에는 내용을 바꿔 보낼 수 없음
  assert.equal((await rawCall('PATCH', `/api/rooms/${room.id}/tasks/${given.id}`, { ownerId: ID.yun, body: 'v1.x', keyVersion: 1 }, T.jung)).error.code, 'bad_owner');
  // 거두기: 올린 사람이 승인 전 요청을 내 할 일로(다시 잠그지 않음, 모두가 풀어 봄)
  let t = (await patch(given.id, { ownerId: ID.yun }, T.yun)).tasks.find((x) => x.id === given.id);
  assert.deepEqual([t.ownerId, t.createdBy, t.title, t.locked], [ID.yun, ID.yun, '취소 API', undefined]);
  // 요청한 사람은 승인 전 요청을 "안 함"으로 바꿀 수 있음(다른 사람은 못 함)
  assert.equal((await patch(other.id, { status: 'dropped' }, T.front)).error.code, 'not_task_owner');
  assert.equal((await patch(other.id, { status: 'dropped' }, T.yun)).tasks.find((x) => x.id === other.id).status, 'dropped');
  // 넘겨받기: 담당자가 이번 방문에 일을 시작했으면 받지 않음
  assert.equal((await patch(given.id, { status: 'doing' }, T.yun)).status, 200);
  const [, rest] = (await add(T.yun, [{ stageId: room.be, title: '로그 API' }, { stageId: room.be, title: '알림 API' }])).tasks.slice(-2);
  assert.equal((await patch(rest.id, { ownerId: ID.jung }, T.jung)).error.code, 'task_started');
  // 담당을 넘긴(할 일 없음을 남긴) 사람에게는 돌려보낼 수 없음
  const room2 = await beRoom('넘긴 방');
  const [asked] = (await call('POST', `/api/rooms/${room2.id}/tasks`, { items: [{ stageId: room2.be, title: '남은 일', ownerId: ID.jung }] }, T.yun)).tasks;
  assert.equal((await call('POST', `/api/rooms/${room2.id}/stage/pass`, { stageId: room2.be }, T.yun)).status, 200);
  const r = await call('PATCH', `/api/rooms/${room2.id}/tasks/${asked.id}`, { ownerId: ID.yun }, T.jung);
  assert.deepEqual([r.error.code, r.error.message], ['creator_passed', '윤백엔드 님이 담당을 넘겨서 돌려보낼 수 없어요.']);
});

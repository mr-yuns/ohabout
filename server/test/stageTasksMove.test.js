// 단계를 고치거나 꺼도 할 일을 잃지 않기(QA MA4a-02·PA4-02, D-25): 할 일이 있는 단계는 삭제를 거절하고, 통째로 바꿀 때만 앞 단계로, 이미 없어진 단계를 가리키는 할 일은 서버가 켜질 때 스스로,
// 자유 논의로 바꿨다 돌아오면(진행 단계를 껐다 켜면) 끄기 전의 단계·지금 단계·담당자·할 일 제안 값 그대로.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { appClient, fileTransport } from './support/client.js';
import { createRoomServer } from '../src/server.js';
import { settleStrayTasks } from '../src/db.js';
import { removedStageTargets } from '../src/stages.js';

let srv, base;
const T = {};
const ID = {};
const PEOPLE = [['plan', '김기획'], ['design', '박디자인'], ['back', '윤백엔드'], ['front', '이프론트'], ['out', '외부인']];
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
const ws = (token, viewing, at = base) => new Promise((resolve) => {
  const s = new WebSocket(`${at.replace('http', 'ws')}/ws`);
  s.events = [];
  s.on('message', (raw) => {
    const m = JSON.parse(raw);
    s.events.push(m);
    if (m.type === 'hello') { if (viewing) s.send(JSON.stringify({ type: 'view', roomId: viewing })); resolve(s); }
  });
  s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: 3 })));
});
const wait = (ms = 80) => new Promise((r) => setTimeout(r, ms));
const ROLE = { plan: '기획', design: '디자인', back: '백엔드', front: '프론트' };
// 이 시험들이 쓰는 7단계(예전 내장 기본값). 담당 역할은 이름으로 정한 기본값이 들어갑니다. 내장 기본값은 stages.test.js 가 봅니다.
const SEVEN = ['기획', '디자인', '퍼블리싱', 'BE 작업', 'FE 작업', '검증', '완료'].map((label) => ({ label }));
// 기능 개발 방을 만들고(만든 사람: 김기획) 고른 사람들을 역할과 함께 넣습니다.
async function featureRoom(title, who = ['design', 'back'], extra = {}) {
  const made = await call('POST', '/api/rooms', { title, kind: 'feature', visibility: 'private', stages: SEVEN, ...extra }, T.plan);
  assert.equal(made.status, 200);
  const id = made.room.id;
  assert.equal((await call('POST', `/api/rooms/${id}/join`, { role: ROLE.plan, ai: 'claude' }, T.plan)).status, 200);
  for (const k of who) assert.equal((await call('POST', `/api/rooms/${id}/members`, { userId: ID[k], role: ROLE[k] }, T.plan)).status, 200);
  return { id, stages: made.room.stages };
}
const stageId = (room, label) => room.stages.find((s) => s.label === label).id;
const snap = (id, token) => call('GET', `/api/rooms/${id}`, null, token);


const rowsOf = (id) => srv.db.prepare('SELECT id, stage_id, stage_seq, status, revision, sort FROM tasks WHERE room_id = ? ORDER BY sort, id').all(id);
const roomRow = (id) => srv.db.prepare('SELECT stage, stage_seq, stage_left, flow, flow_left, kind FROM rooms WHERE id = ?').get(id);
const lost = (id) => { const known = new Set(JSON.parse(srv.db.prepare('SELECT stages FROM rooms WHERE id = ?').get(id).stages).map((s) => s.id)); return rowsOf(id).filter((t) => !known.has(t.stage_id)).length; };
const keep = (room, ...drop) => room.stages.filter((s) => !drop.includes(s.label)).map((s) => ({ id: s.id, label: s.label, roles: s.roles }));
// 'BE 작업' 단계로 옮기고, 윤백엔드의 할 일 셋(시작 전·하는 중·끝남)을 올려요
async function workingRoom(title) {
  const room = await featureRoom(title);
  const be = stageId(room, 'BE 작업');
  assert.equal((await call('PATCH', `/api/rooms/${room.id}`, { stage: be }, T.plan)).status, 200);
  const { tasks } = await call('POST', `/api/rooms/${room.id}/tasks`, { items: ['가', '나', '다'].map((title) => ({ stageId: be, title, note: '' })) }, T.back);
  assert.equal((await call('PATCH', `/api/rooms/${room.id}/tasks/${tasks[1].id}`, { status: 'doing' }, T.back)).status, 200);
  assert.equal((await call('PATCH', `/api/rooms/${room.id}/tasks/${tasks[2].id}`, { status: 'done' }, T.back)).status, 200);
  return { room, be, ids: tasks.map((t) => t.id) };
}

test('옮길 자리: 바로 앞의 남은 단계, 없으면 첫 단계', () => {
  const old = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.deepEqual([...removedStageTargets(old, [{ id: 'a' }, { id: 'n' }])], [['b', 'a'], ['c', 'a']]);
  assert.deepEqual([...removedStageTargets(old, [{ id: 'b' }, { id: 'c' }])], [['a', 'b']]);
  assert.deepEqual([...removedStageTargets(old, old)], [], '없어지지 않은 단계는 옮기지 않음');
});

const list = (room) => room.stages.map((s) => ({ id: s.id, label: s.label, roles: s.roles }));
const frozen = (id) => [rowsOf(id), roomRow(id), srv.db.prepare('SELECT stages, updated_at, plan_revision FROM rooms WHERE id = ?').get(id), srv.db.prepare('SELECT COUNT(*) AS n FROM messages WHERE room_id = ?').get(id).n];

test('할 일이 있는 단계의 삭제는 거절하고 아무것도 바꾸지 않음: 끝난 할 일만 있어도, 앞으로 할 단계도, 함께 보낸 다른 값도(옛 앱의 요청 포함)', async () => {
  const { room, be, ids } = await workingRoom('삭제 거절');
  const path = `/api/rooms/${room.id}`;
  const qa = stageId(room, '검증');
  await call('POST', `${path}/tasks`, { items: [{ stageId: qa, title: '라', note: '' }] }, T.plan);
  const before = frozen(room.id);
  const sock = await ws(T.back, room.id);
  // 1.0.97 의 설정 창은 바뀐 칸을 한 번에 보내요: 단계 목록과 함께 이름·설명도
  for (const body of [{ stages: keep(room, 'BE 작업') }, { stages: keep(room, '검증'), title: '바꾼 이름' }, { stages: keep(room, 'BE 작업', '검증'), stagesReplace: false }, { stages: [{ label: '새로' }, { label: '하기' }] }]) {
    const r = await call('PATCH', path, body, T.plan);
    assert.deepEqual([r.status, r.error.code, r.error.message], [409, 'stage_has_tasks', '할 일이 있는 단계는 삭제할 수 없어요.']);
    assert.equal(r.error.detail.stages.length, 7, '지금 목록을 함께 돌려줘 화면이 되돌릴 수 있음');
    assert.deepEqual(r.error.detail.busy, [be, qa].filter((id) => !body.stages.some((s) => s.id === id)));
  }
  assert.deepEqual(frozen(room.id), before);
  await wait();
  assert.equal(sock.events.filter((e) => /changed/.test(e.event || e.type)).length, 0, '다른 사람에게 아무것도 가지 않음');
  sock.close();
  // 셋을 모두 '안 함'으로 두면 막지 않고, 그 할 일은 앞 단계로 함께 옮겨요
  for (const id of ids) assert.equal((await call('PATCH', `${path}/tasks/${id}`, { status: 'dropped' }, T.back)).status, 200);
  const cut = await call('PATCH', path, { stages: keep(room, 'BE 작업') }, T.plan);
  assert.deepEqual([cut.status, cut.movedTasks, cut.room.stage], [200, 3, stageId(room, '퍼블리싱')]);
  assert.equal(lost(room.id), 0);
  assert.equal((await call('PATCH', path, { stages: keep(room, 'BE 작업'), stagesReplace: 'yes' }, T.plan)).error.code, 'bad_setting');
});

test('통째로 바꾸는 요청(stagesReplace)은 할 일과 지금 단계가 함께 바로 앞 단계로 가고, 없어진 단계를 가리키는 할 일이 남지 않음', async () => {
  const { room, ids } = await workingRoom('통째로 바꾸기');
  const before = rowsOf(room.id);
  const sock = await ws(T.back, room.id);
  const r = await call('PATCH', `/api/rooms/${room.id}`, { stages: keep(room, 'BE 작업'), stagesReplace: true }, T.plan);
  assert.equal(r.status, 200);
  assert.equal(r.movedTasks, 3);
  const pub = stageId(room, '퍼블리싱');
  assert.equal(r.room.stage, pub);
  assert.equal(lost(room.id), 0);
  const seq = roomRow(room.id).stage_seq;
  const after = rowsOf(room.id);
  assert.deepEqual(after.map((t) => [t.id, t.stage_id, t.status]), [[ids[0], pub, 'todo'], [ids[1], pub, 'doing'], [ids[2], pub, 'done']]);
  assert.deepEqual(after.map((t) => t.revision), before.map((t) => t.revision), '내용이 그대로라 판 번호도 그대로');
  assert.deepEqual(after.map((t) => t.stage_seq), [seq, seq, before[2].stage_seq], '끝나지 않은 할 일은 이번 방문의 할 일');
  await wait();
  const ev = sock.events.filter((e) => e.event === 'tasks.changed');
  assert.equal(ev.length, 1);
  assert.ok(ev[0].data.every((t) => t.stageId === pub));
  sock.close();
  // 하는 중이던 할 일은 옮긴 뒤에도 그대로 끝낼 수 있음, 내용도 풀림
  const done = await call('PATCH', `/api/rooms/${room.id}/tasks/${ids[1]}`, { status: 'done', expectedRevision: before[1].revision }, T.back);
  assert.equal(done.status, 200);
  assert.deepEqual((await snap(room.id, T.plan)).tasks.map((t) => [t.title, t.locked]), [['가', undefined], ['나', undefined], ['다', undefined]]);
  // 이름이 하나도 같지 않은 묶음으로 바꾸면 첫 단계로
  const all = await call('PATCH', `/api/rooms/${room.id}`, { stages: [{ label: '접수' }, { label: '마무리' }], stagesReplace: true }, T.plan);
  assert.deepEqual([all.movedTasks, all.room.stage, lost(room.id)], [3, all.room.stages[0].id, 0]);
});

test('두 사람이 함께 고치기: 보고 있던 목록이 달라졌으면 덮어쓰지 않고 지금 목록을 돌려줌, 응답을 받지 못해 다시 보낸 요청은 그대로 통과', async () => {
  const { room } = await workingRoom('함께 고치기');
  const path = `/api/rooms/${room.id}`;
  const seen = list(room);
  const added = await call('PATCH', path, { stages: [...seen, { label: '출시' }], expectedStages: seen }, T.back);
  assert.equal(added.status, 200);
  const renamed = seen.map((s, i) => (i ? s : { ...s, label: '기획 정리' }));
  const late = await call('PATCH', path, { stages: renamed, expectedStages: seen }, T.plan);
  assert.deepEqual([late.status, late.error.code, late.error.detail.stages.map((s) => s.label).at(-1)], [409, 'stages_changed', '출시']);
  assert.equal((await snap(room.id, T.plan)).room.stages.length, 8, '앞사람이 더한 단계가 남음');
  const base = list({ stages: late.error.detail.stages });
  const mine = base.map((s, i) => (i ? s : { ...s, label: '기획 정리' }));
  assert.equal((await call('PATCH', path, { stages: mine, expectedStages: base }, T.plan)).status, 200);
  assert.equal((await call('PATCH', path, { stages: mine, expectedStages: base }, T.plan)).status, 200, '같은 요청이 다시 와도 다툼이 아님');
  assert.deepEqual((await snap(room.id, T.back)).room.stages.map((s) => s.label), ['기획 정리', ...seen.slice(1).map((s) => s.label), '출시']);
  // 역할만 바뀌어도, 차례만 바뀌어도 달라진 것. 모양이 틀린 값도 거절
  for (const other of [mine.map((s, i) => (i ? s : { ...s, roles: [] })), [...mine].reverse(), 'x', null]) {
    assert.equal((await call('PATCH', path, { stages: [...mine, { label: '회고' }], expectedStages: other }, T.plan)).error.code, 'stages_changed');
  }
  // expectedStages 를 모르는 옛 앱의 요청은 전처럼
  assert.equal((await call('PATCH', path, { stages: [...mine, { label: '회고' }] }, T.plan)).status, 200);
});

test('삭제를 되돌리면 같은 단계로 돌아옴(이끈 사람의 기록과 방향 줄이 이어짐). 이 서버의 모양이 아닌 id 는 새 id', async () => {
  const room = await featureRoom('삭제 되돌리기');
  const path = `/api/rooms/${room.id}`;
  const [first, second] = room.stages;
  await call('POST', `${path}/stage/assignment`, { stageId: first.id, stageSeq: roomRow(room.id).stage_seq, revision: 0, action: 'nominate', targetId: ID.back }, T.plan);
  assert.equal((await call('POST', `${path}/stage/assignment`, { stageId: first.id, stageSeq: roomRow(room.id).stage_seq, revision: 1, action: 'fresh' }, T.back)).status, 200);
  await call('PATCH', path, { stage: second.id }, T.plan);
  const led = (await snap(room.id, T.plan)).room;
  assert.equal(led.stages[0].pastOwnerId, ID.back);
  const cut = (await call('PATCH', path, { stages: keep(room, first.label) }, T.plan)).room;
  assert.equal(cut.stages.length, 6);
  const back = (await call('PATCH', path, { stages: list(led), expectedStages: list(cut) }, T.plan)).room;
  assert.deepEqual(back.stages, led.stages);
  // 담당도 넘긴 기록도 없던 단계도 같은 id 로(그 단계의 방향 줄이 이어지게)
  const quiet = led.stages.at(-1);
  const without = (await call('PATCH', path, { stages: list(led).slice(0, -1), expectedStages: list(led) }, T.plan)).room;
  assert.equal((await call('PATCH', path, { stages: list(led), expectedStages: list(without) }, T.plan)).room.stages.at(-1).id, quiet.id);
  for (const id of ['x1', 's12', 'S0000000000', '../plan', 's0123456789a']) {
    const odd = (await call('PATCH', path, { stages: [...list(led), { id, label: '모르는 단계' }] }, T.plan)).room.stages.at(-1);
    assert.notEqual(odd.id, id);
    await call('PATCH', path, { stages: list(led) }, T.plan);
  }
});

test('앱이 정한 번호로 새 단계를 더한 요청은 응답을 잃고 다시 보내도 겹침이 아니고 단계도 하나. 이미 있는 번호를 두 번 쓰면 거절', async () => {
  const room = await featureRoom('다시 보내기');
  const path = `/api/rooms/${room.id}`;
  const body = { stages: [...list(room), { id: 'sabcdef0123', label: '회고', roles: [] }], expectedStages: list(room) };
  const first = await call('PATCH', path, body, T.plan);
  assert.equal(first.status, 200);
  assert.equal(first.room.stages.at(-1).id, 'sabcdef0123');
  const again = await call('PATCH', path, body, T.plan);
  assert.equal(again.status, 200);
  assert.deepEqual(again.room.stages, first.room.stages);
  assert.equal((await call('PATCH', path, { stages: [...list(room), { id: list(room)[0].id, label: '또' }] }, T.plan)).status, 400);
});

test('이미 없어진 단계를 가리키는 할 일(예전 서버의 흔적): 서버가 켜질 때 스스로 옮김. 끝나지 않은 것은 지금 단계로, 끝난 것은 바로 앞 단계로', async () => {
  const { room, be, ids } = await workingRoom('예전 흔적');
  const other = await workingRoom('흔적 없음');
  const off = await workingRoom('꺼진 방의 흔적');
  await call('PATCH', `/api/rooms/${off.room.id}`, { kind: 'discussion' }, T.plan);
  for (const r of [{ room, ids }, off]) srv.db.prepare("UPDATE tasks SET stage_id = 's9962', stage_seq = 0 WHERE room_id = ?").run(r.room.id);
  const untouched = rowsOf(other.room.id);
  assert.equal(settleStrayTasks(srv.db), 6);
  const pub = stageId(room, '퍼블리싱');
  const seq = roomRow(room.id).stage_seq;
  assert.deepEqual(rowsOf(room.id).map((t) => [t.id, t.stage_id, t.status, t.stage_seq]).sort((a, b) => a[0] - b[0]), [[ids[0], be, 'todo', seq], [ids[1], be, 'doing', seq], [ids[2], pub, 'done', 0]]);
  assert.deepEqual(rowsOf(off.room.id).map((t) => t.stage_id).sort(), [off.be, off.be, stageId(off.room, '퍼블리싱')].sort(), '꺼진 방은 떠난 단계로');
  assert.deepEqual(rowsOf(other.room.id), untouched);
  assert.equal(settleStrayTasks(srv.db), 0, '다시 켜도 옮길 것이 없음');
  assert.deepEqual((await snap(room.id, T.design)).tasks.map((t) => [t.title, t.locked]).sort(), [['가', undefined], ['나', undefined], ['다', undefined]], '내용도 그대로 풀림');
});

test('"단계로 진행"으로 바꾼 직후 저장: 종류와 단계 목록을 한 번에 보내도 종류만 먼저 간 것과 같고, 순서가 바뀌어 도착해도 고친 단계가 남음', async () => {
  for (const early of [true, false]) {
    const made = await call('POST', '/api/rooms', { title: '논의 방', kind: 'discussion', visibility: 'private' }, T.plan);
    const id = made.room.id;
    const path = `/api/rooms/${id}`;
    const seen = (await snap(id, T.plan)).room.stages;
    const next = [...seen.slice(0, 2).map((s, i) => ({ id: s.id, label: i ? '고친 이름' : s.label, roles: s.roles })), { label: '새 단계' }];
    if (early) assert.equal((await call('PATCH', path, { kind: 'feature' }, T.plan)).status, 200);
    const saved = await call('PATCH', path, { kind: 'feature', stages: next }, T.plan);
    assert.equal(saved.status, 200, saved.error?.message);
    const late = await call('PATCH', path, { kind: 'feature' }, T.plan);
    assert.deepEqual([late.room.kind, late.room.stages.map((s) => s.label), late.room.stage], ['feature', [seen[0].label, '고친 이름', '새 단계'], seen[0].id]);
  }
});

// 단계마다 할 일·담당자가 있고 할 일 제안(작업 흐름)이 켜진 방. 윤백엔드가 BE 작업을 맡고, 박디자인을 다음 담당자로 부른 상태
async function fullRoom(title) {
  const made = await workingRoom(title);
  const path = `/api/rooms/${made.room.id}`;
  assert.equal((await call('PATCH', path, { flow: true }, T.plan)).status, 200);
  let row = roomRow(made.room.id);
  const at = (revision) => ({ stageId: made.be, stageSeq: row.stage_seq, revision });
  assert.equal((await call('POST', `${path}/stage/assignment`, { ...at(0), action: 'nominate', targetId: ID.back }, T.plan)).status, 200);
  assert.equal((await call('POST', `${path}/stage/assignment`, { ...at(1), action: 'fresh' }, T.back)).status, 200);
  assert.equal((await call('POST', `${path}/stage/assignment`, { ...at(2), action: 'nominate', targetId: ID.design, suggest: 'handoff' }, T.back)).status, 200);
  row = roomRow(made.room.id);
  return { ...made, path, seq: row.stage_seq };
}
const nowStage = (room) => room.stages.find((s) => s.id === room.stage);

test('진행 단계를 껐다 켜면 단계·지금 단계·방문·담당자·할 일 제안·할 일이 끄기 전 그대로', async () => {
  const { room, be, path, seq } = await fullRoom('껐다 켜기');
  const before = (await snap(room.id, T.plan)).room;
  const tasks = rowsOf(room.id);
  const off = await call('PATCH', path, { kind: 'discussion' }, T.plan);
  assert.deepEqual([off.status, off.room.kind, off.room.stage, off.room.flow, off.room.flowLeft], [200, 'discussion', null, false, true]);
  assert.ok(off.room.stages.every((s) => !s.assignment), '꺼져 있는 동안에는 담당자를 보이지 않음');
  assert.deepEqual(rowsOf(room.id), tasks);
  const on = await call('PATCH', path, { kind: 'feature' }, T.design);
  assert.deepEqual([on.room.stage, on.room.flow, roomRow(room.id).stage_seq], [be, true, seq], '맨 앞 단계가 아니라 떠난 단계, 할 일 제안도 켜진 채');
  assert.deepEqual(on.room.stages, before.stages, '이름·역할·담당자·부른 사람까지 같음');
  assert.deepEqual([on.room.planRevision, on.room.flowLeft], [before.planRevision, undefined], '확인을 기다리던 제안을 그대로 승인할 수 있음');
  assert.deepEqual([nowStage(on.room).assignment.ownerId, nowStage(on.room).assignment.nextId, nowStage(on.room).assignment.suggest], [ID.back, ID.design, 'handoff']);
  assert.deepEqual([roomRow(room.id).stage_left, roomRow(room.id).flow_left], [null, null]);
  assert.deepEqual(rowsOf(room.id), tasks);
  // 부른 사람은 돌아온 뒤에도 그대로 받을 수 있음
  const taken = await call('POST', `${path}/stage/assignment`, { stageId: be, stageSeq: seq, revision: nowStage(on.room).assignment.revision, action: 'handoff' }, T.design);
  assert.equal(nowStage(taken.room).assignment.ownerId, ID.design);
});

test('할 일 제안을 꺼 둔 채 껐다 켜면 꺼진 채로, 끄면서 함께 끈 것도 꺼진 채로', async () => {
  const { room, path } = await fullRoom('제안 끔');
  await call('PATCH', path, { flow: false }, T.plan);
  await call('PATCH', path, { kind: 'discussion' }, T.plan);
  assert.equal((await call('PATCH', path, { kind: 'feature' }, T.plan)).room.flow, false);
  await call('PATCH', path, { flow: true }, T.plan);
  await call('PATCH', path, { kind: 'discussion', flow: false }, T.plan);
  assert.equal((await call('PATCH', path, { kind: 'feature' }, T.plan)).room.flow, false);
  assert.equal(lost(room.id), 0);
});

test('앱 둘이 번갈아 바꿔도 처음 끌 때의 값이 남음(같은 요청이 다시 오거나 늦게 와도)', async () => {
  const { room, be, path, seq } = await fullRoom('번갈아');
  const before = (await snap(room.id, T.plan)).room.stages;
  for (const [t, kind] of [[T.plan, 'discussion'], [T.back, 'discussion'], [T.back, 'feature'], [T.plan, 'feature'], [T.back, 'discussion'], [T.plan, 'discussion'], [T.plan, 'feature']]) {
    assert.equal((await call('PATCH', path, { kind }, t)).status, 200);
  }
  const r = (await snap(room.id, T.design)).room;
  assert.deepEqual([r.kind, r.stage, r.flow, roomRow(room.id).stage_seq], ['feature', be, true, seq]);
  assert.deepEqual(r.stages, before);
  // 켠 사람이 할 일 제안을 끈 뒤, 다른 앱이 늦게 "켜기"를 다시 보내도 켜지지 않음
  await call('PATCH', path, { flow: false }, T.plan);
  assert.equal((await call('PATCH', path, { kind: 'feature' }, T.back)).room.flow, false);
});

test('꺼져 있는 동안 나간 사람은 담당자로 돌아오지 않고, 남은 사람의 것은 그대로', async () => {
  const { room, be, path } = await fullRoom('나간 사람');
  const other = await fullRoom('부른 사람이 나감');
  for (const p of [path, other.path]) assert.equal((await call('PATCH', p, { kind: 'discussion' }, T.plan)).status, 200);
  assert.equal((await call('POST', `${path}/leave`, {}, T.back)).status, 200);
  assert.equal((await call('POST', `${other.path}/leave`, {}, T.design)).status, 200);
  const on = (await call('PATCH', path, { kind: 'feature' }, T.plan)).room;
  assert.deepEqual([on.stage, on.flow, nowStage(on).assignment.ownerId, nowStage(on).assignment.nextId], [be, true, null, null], '담당자도, 그 사람이 부른 것도 없음');
  const kept = (await call('PATCH', other.path, { kind: 'feature' }, T.plan)).room;
  assert.deepEqual([nowStage(kept).assignment.ownerId, nowStage(kept).assignment.nextId], [ID.back, null]);
  // 다시 들어와도 되살아나지 않음
  assert.equal((await call('POST', `${path}/members`, { userId: ID.back, role: ROLE.back }, T.plan)).status, 200);
  assert.equal(nowStage((await snap(room.id, T.plan)).room).assignment.ownerId, null);
});

test('꺼져 있는 동안에는 할 일을 올리거나 바꾸거나 끝낼 수 없음', async () => {
  const { room, be, ids, path, seq } = await fullRoom('꺼진 동안');
  await call('PATCH', path, { kind: 'discussion' }, T.plan);
  const rows = rowsOf(room.id);
  for (const r of [
    await call('POST', `${path}/tasks`, { items: [{ stageId: be, title: '라', note: '', byAi: true }] }, T.back),
    await call('PATCH', `${path}/tasks/${ids[0]}`, { status: 'doing' }, T.back),
    await rawCall('POST', `${path}/plans/approve`, { clientId: 'plan-off-00000001', expectedStageId: be, expectedStageSeq: seq, expectedPlanRevision: 0, items: [], questions: [] }, T.back),
    await rawCall('POST', `${path}/tasks/${ids[1]}/complete`, { clientId: 'done-off-00000001', body: 'x' }, T.back),
  ]) assert.deepEqual([r.status, r.error?.code], [400, 'no_stages']);
  assert.deepEqual(rowsOf(room.id), rows);
});

test('옛 앱(1.0.97): 종류만 보내도 되돌아오고, 단계나 지금 단계를 함께 보내면 그 값을 씀', async () => {
  // 설정 창은 바뀐 칸만 보내요: 켤 때 { kind }, 단계를 고쳤으면 { kind, stages }, 할 일 제안 스위치를 건드렸으면 flow 도
  const a = await fullRoom('옛 앱 단계');
  await call('PATCH', a.path, { kind: 'discussion' }, T.plan);
  const cut = await call('PATCH', a.path, { kind: 'feature', stages: keep(a.room, 'BE 작업') }, T.plan);
  assert.deepEqual([cut.error?.code, roomRow(a.room.id).kind], ['stage_has_tasks', 'discussion'], '할 일이 있는 단계를 뺀 목록은 켜면서 보내도 거절');
  const next = [...keep(a.room, '검증'), { label: '출시' }];
  const edited = (await call('PATCH', a.path, { kind: 'feature', stages: next }, T.plan)).room;
  assert.deepEqual(edited.stages.map((s) => s.label), next.map((s) => s.label));
  assert.deepEqual([edited.stage, edited.flow, nowStage(edited).assignment.ownerId], [a.be, true, ID.back]);
  assert.equal(lost(a.room.id), 0);
  const b = await fullRoom('옛 앱 지금 단계');
  await call('PATCH', b.path, { kind: 'discussion' }, T.plan);
  const picked = (await call('PATCH', b.path, { kind: 'feature', stage: stageId(b.room, '검증'), flow: false }, T.plan)).room;
  assert.deepEqual([nowStage(picked).label, picked.flow, nowStage(picked).assignment], ['검증', false, undefined]);
  assert.equal(picked.stages.find((s) => s.id === b.be).pastOwnerId, ID.back, '떠난 단계의 담당자는 지난 담당자로');
});

test('꺼져 있는 동안 떠난 단계를 통째로 바꿔 없애면 할 일이 옮겨 간 단계에서 이어 가고, 그 단계의 담당자로 옮기지 않음', async () => {
  const { room, path } = await fullRoom('꺼진 동안 단계 지움');
  await call('PATCH', path, { kind: 'discussion' }, T.plan);
  assert.equal((await call('PATCH', path, { stages: keep(room, 'BE 작업') }, T.plan)).error.code, 'stage_has_tasks', '꺼져 있어도 삭제는 같은 규칙');
  const cut = await call('PATCH', path, { stages: keep(room, 'BE 작업'), stagesReplace: true }, T.plan);
  assert.equal(cut.movedTasks, 3);
  const back = (await call('PATCH', path, { kind: 'feature' }, T.plan)).room;
  assert.deepEqual([back.stage, back.flow, nowStage(back).assignment], [stageId(room, '퍼블리싱'), true, undefined]);
  assert.equal(lost(room.id), 0);
});

test('예전 서버에서 이미 꺼진 채널과 처음부터 자유 논의인 채널은 켜면 첫 단계, 할 일 제안은 꺼진 채', async () => {
  const made = (await call('POST', '/api/rooms', { title: '처음부터', kind: 'discussion', visibility: 'private' }, T.plan)).room;
  const on = (await call('PATCH', `/api/rooms/${made.id}`, { kind: 'feature' }, T.plan)).room;
  assert.deepEqual([on.stage, on.flow], [on.stages[0].id, false]);
  const { room, path } = await fullRoom('예전에 꺼짐');
  await call('PATCH', path, { kind: 'discussion' }, T.plan);
  srv.db.prepare('UPDATE rooms SET stage_left = NULL, flow_left = NULL WHERE id = ?').run(room.id);
  srv.db.prepare('DELETE FROM stage_assignments WHERE room_id = ?').run(room.id);
  const old = (await call('PATCH', path, { kind: 'feature' }, T.plan)).room;
  assert.deepEqual([old.stage, old.flow], [old.stages[0].id, false]);
});

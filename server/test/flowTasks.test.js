// 작업 흐름 시험(docs/flow-design.md): 단계의 담당 역할, 할 일(잠가 올리고 풀어 받기·권한), 내 AI의 흐름 상태,
// 단계 넘기기(권한·겹침·끝나지 않은 할 일·마지막 단계·안내 줄·알림), "내 차례가 된 단계", 방을 나가면 할 일 정리, 예전 DB.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { appClient, fileTransport } from './support/client.js';
import { createRoomServer } from '../src/server.js';
import { normalizeStages, StagesError } from '../src/stages.js';
import { canActOnStage, defaultStageRoles, stageAssignees, stageMovedText, stageUnassigned, withStageRoles } from '../src/stageRoles.mjs';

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
const SECRET = '결제 취소 화면 시안 정리';

test('담당 역할: 이름으로 기본값, 검사(0~5개·1~20자·중복 제거·보이지 않는 글자), 주지 않으면 지금 값 유지', () => {
  const made = normalizeStages([{ label: '기획' }, { label: 'be 작업' }, { label: 'FE 작업' }, { label: '검증' }, { label: '완료' }, { label: '개발', roles: [' 백엔드 ', '프​론트', '백엔드', 'QA', 'qa'] }]);
  assert.deepEqual(made.map((s) => s.roles), [['기획'], ['백엔드'], ['프론트'], ['QA'], [], ['백엔드', '프론트', 'QA']]);
  // 이름을 바꾸며 roles 를 주지 않으면(예전 앱) 저장된 값을 그대로 두고, 빈 목록을 주면 담당 없음으로 저장
  const again = normalizeStages([{ id: made[5].id, label: '구현' }, { id: made[0].id, label: '기획', roles: [] }], made);
  assert.deepEqual(again.map((s) => s.roles), [['백엔드', '프론트', 'QA'], []]);
  for (const roles of ['백엔드', [1], [''], ['​'], ['가'.repeat(21)], ['a', 'b', 'c', 'd', 'e', 'f']]) {
    assert.throws(() => normalizeStages([{ label: '가', roles }, { label: '나' }]), StagesError, JSON.stringify(roles));
  }
  assert.deepEqual(normalizeStages([{ label: '가', roles: ['가'.repeat(20), 'a', 'b', 'c', 'd'] }, { label: '나' }])[0].roles.length, 5);
  assert.deepEqual(defaultStageRoles(' 퍼블리싱 '), ['퍼블리싱']);
  assert.deepEqual(withStageRoles([{ id: 'x', label: '디자인' }, { id: 'y', label: '디자인', roles: [] }]).map((s) => s.roles), [['디자인'], []]);
});

test('단계 담당자: 역할이 맞는 구성원(빈칸·대소문자 무시, 중지된 계정 제외), 없으면 담당 없음이라 구성원 누구나', () => {
  const members = [{ userId: 1, role: ' qa ' }, { userId: 2, role: 'QA', disabled: true }, { userId: 3, role: '백엔드' }, { userId: 4, role: '' }];
  assert.deepEqual(stageAssignees({ label: '검증' }, members), [1]);
  assert.deepEqual(stageAssignees({ label: '개발', roles: ['백엔드', 'qa'] }, members), [1, 3]);
  assert.equal(stageUnassigned({ label: '완료' }, members), true);
  assert.equal(stageUnassigned({ label: '디자인' }, members), true); // 담당 역할은 있지만 맞는 구성원이 없음
  assert.equal(canActOnStage({ label: '검증' }, members, 1), true);
  assert.equal(canActOnStage({ label: '검증' }, members, 3), false);
  assert.equal(canActOnStage({ label: '디자인' }, members, 3), true);
  assert.equal(canActOnStage({ label: '디자인' }, members, 9), false); // 구성원이 아님
  assert.equal(stageMovedText('디자인'), '진행 단계를 ‘디자인’으로 넘겼어요.');
  assert.equal(stageMovedText('검증'), '진행 단계를 ‘검증’으로 넘겼어요.');
  assert.equal(stageMovedText('완료'), '진행 단계를 ‘완료’로 넘겼어요.');
  assert.equal(stageMovedText('QA'), '진행 단계를 ‘QA’(으)로 넘겼어요.');
});

test('방과 공간의 응답: 단계마다 roles, 방을 고칠 때·공간 기본값에도 지나감', async () => {
  const room = await featureRoom('역할 방', []);
  assert.deepEqual(room.stages.map((s) => s.roles), [['기획'], ['디자인'], ['퍼블리싱'], ['백엔드'], ['프론트'], ['QA'], []]);
  const [p, d] = room.stages;
  const r = await call('PATCH', `/api/rooms/${room.id}`, { stages: [{ id: p.id, label: '기획' }, { id: d.id, label: '개발', roles: ['백엔드', '프론트'] }, { label: '검증' }] }, T.plan);
  assert.deepEqual(r.room.stages.map((s) => [s.label, s.roles]), [['기획', ['기획']], ['개발', ['백엔드', '프론트']], ['검증', ['QA']]]);
  assert.equal((await call('PATCH', `/api/rooms/${room.id}`, { stages: [{ id: p.id, label: '기획', roles: ['가'.repeat(21)] }, { id: d.id, label: '개발' }] }, T.plan)).error.code, 'bad_stages');
  // 공간의 "새 방의 기본 진행 단계"
  const space = (await call('GET', '/api/spaces', null, T.admin)).spaces[0];
  assert.deepEqual(space.defaultStages.map((s) => s.roles), [['기획', '백엔드'], ['디자인', '퍼블리싱', '백엔드'], ['프론트'], ['프론트', '백엔드'], ['기획', '디자인', '프론트', '백엔드']]);
  const set = await call('PATCH', `/api/spaces/${space.id}`, { defaultStages: [{ label: '설계', roles: ['기획', '디자인'] }, { label: '개발' }, { label: '완료' }] }, T.admin);
  assert.equal(set.status, 200);
  const made = await call('POST', '/api/rooms', { title: '공간 기본값 방', kind: 'feature', visibility: 'public' }, T.plan);
  assert.deepEqual(made.room.stages.map((s) => [s.label, s.roles]), [['설계', ['기획', '디자인']], ['개발', []], ['완료', []]]);
  assert.equal((await call('PATCH', `/api/spaces/${space.id}`, { defaultStages: null }, T.admin)).status, 200);
});

test('할 일: 잠가 올리고 풀어 받음. 서버의 DB·응답·이벤트에는 평문이 없음', async () => {
  const room = await featureRoom('할 일 방');
  const design = stageId(room, '디자인');
  const sock = await ws(T.back, room.id);
  const r = await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: design, title: `  ${SECRET}  `, note: '기획 3절 기준', byAi: true }, { stageId: design, title: '버튼 상태 정의' }] }, T.design);
  assert.equal(r.status, 200);
  assert.equal(r.tasks.length, 2);
  const [t1, t2] = r.tasks;
  assert.deepEqual([t1.title, t1.note, t1.status, t1.byAi, t1.ownerId, t1.ownerName, t1.stageId, t1.questionId, t1.doneAt], [SECRET, '기획 3절 기준', 'todo', true, ID.design, '박디자인', design, null, null]);
  assert.deepEqual([t2.title, t2.note, t2.byAi, t2.order > t1.order], ['버튼 상태 정의', '', false, true]);
  assert.equal('body' in t1, false);
  // 서버에 남은 값과 서버가 보낸 값(앱이 풀기 전)
  const rows = srv.db.prepare('SELECT * FROM tasks WHERE room_id = ?').all(room.id);
  assert.ok(rows.every((x) => /^v1\./.test(x.body) && x.key_version >= 1));
  const rawSnap = await rawCall('GET', `/api/rooms/${room.id}`, null, T.back);
  assert.equal(rawSnap.tasks.length, 2);
  await wait();
  const ev = sock.events.filter((e) => e.event === 'tasks.changed');
  assert.equal(ev.length, 1);
  for (const text of [JSON.stringify(rows), JSON.stringify(rawSnap), JSON.stringify(ev)]) {
    assert.equal(text.includes('시안'), false);
    assert.equal(text.includes('기획 3절'), false);
  }
  // 방을 통째로 읽는 응답과 목록 응답
  assert.deepEqual((await snap(room.id, T.back)).tasks.map((t) => t.title), [SECRET, '버튼 상태 정의']);
  // 받은 앱이 이벤트를 풀면 평문
  assert.equal(call.content(T.back).openEvent(ev[0]).data[0].title, SECRET);
  assert.deepEqual((await call('GET', `/api/rooms/${room.id}/tasks`, null, T.plan)).tasks.map((t) => t.title), [SECRET, '버튼 상태 정의']);
  // 잠그지 않은 값은 서버가 받지 않음
  assert.equal((await rawCall('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: design, body: '평문 제목' }], keyVersion: 1 }, T.design)).error.code, 'not_sealed');
  assert.equal((await rawCall('PATCH', `/api/rooms/${room.id}/tasks/${t1.id}`, { body: '평문', keyVersion: 1 }, T.design)).error.code, 'not_sealed');
  // 지난 열쇠 번호로 잠근 값은 돌려보냄
  const sealed = rows[0].body;
  assert.equal((await rawCall('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: design, body: sealed }], keyVersion: 99 }, T.design)).error.code, 'key_stale');
  // 다른 사람의 할 일과 잠긴 값을 맞바꾸면(서버가 바꿔치기) 앱이 열지 않음
  const mine = await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: design, title: '백엔드가 올린 일' }] }, T.back);
  const backRow = srv.db.prepare('SELECT body FROM tasks WHERE id = ?').get(mine.tasks[2].id);
  srv.db.prepare('UPDATE tasks SET body = ? WHERE id = ?').run(backRow.body, t2.id);
  const swapped = (await call('GET', `/api/rooms/${room.id}/tasks`, null, T.plan)).tasks.find((t) => t.id === t2.id);
  assert.deepEqual([swapped.title, swapped.locked], ['', 'failed']);
  sock.close();
});

test('할 일 고치기: 맡은 사람만. 제목·메모는 다시 잠그고, 상태·순서·기다리는 질문은 서버가 아는 값', async () => {
  const room = await featureRoom('고치는 방');
  const design = stageId(room, '디자인');
  const [t1] = (await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: design, title: '시안 정리', note: '처음 메모' }] }, T.design)).tasks;
  const patch = (body, token = T.design, id = t1.id) => call('PATCH', `/api/rooms/${room.id}/tasks/${id}`, body, token);
  // 넘길 내용(다음 담당자가 이어서 일할 수 있게 적은 전체 내용, 4,000자)도 제목·메모와 한 덩어리로 잠김. 서버에는 평문이 남지 않음
  const HANDOFF = `## 취소 사유 명세\n- 라디오 4개, 기타는 50자\n${'가나다라마바사아자차'.repeat(395)}`;
  const withHandoff = (await patch({ handoff: HANDOFF })).tasks.find((t) => t.id === t1.id);
  assert.deepEqual([withHandoff.title, withHandoff.note, withHandoff.handoff.length, withHandoff.handoff.startsWith('## 취소 사유 명세')], ['시안 정리', '처음 메모', 3980, true]);
  const stored = srv.db.prepare('SELECT body FROM tasks WHERE id = ?').get(t1.id).body;
  assert.ok(/^v1\./.test(stored) && !stored.includes('취소 사유') && stored.length < 40000);
  assert.equal((await call('GET', `/api/rooms/${room.id}/tasks`, null, T.back)).tasks.find((t) => t.id === t1.id).handoff, HANDOFF); // 다른 구성원의 앱이 풀어 봄
  assert.equal((await patch({ handoff: 'x'.repeat(5000) })).tasks.find((t) => t.id === t1.id).handoff.length, 4000); // 넘으면 앱이 자름
  // 메모만 고쳐도 넘길 내용은 남고, 빈 값으로 지울 수 있음
  assert.equal((await patch({ note: '처음 메모' })).tasks.find((t) => t.id === t1.id).handoff.length, 4000);
  assert.equal((await patch({ handoff: '' })).tasks.find((t) => t.id === t1.id).handoff, '');
  // 잠근 값이 한도를 넘으면 서버가 받지 않음
  assert.equal((await rawCall('PATCH', `/api/rooms/${room.id}/tasks/${t1.id}`, { body: `v1.${'A'.repeat(40001)}`, keyVersion: 1 }, T.design)).error != null, true);
  // 메모만 고쳐도 제목이 남음(한 덩어리라 앱이 합쳐 다시 잠금)
  let r = await patch({ status: 'doing', note: '절반쯤 했어요' });
  assert.deepEqual([r.tasks[0].title, r.tasks[0].note, r.tasks[0].status], ['시안 정리', '절반쯤 했어요', 'doing']);
  r = await patch({ title: '시안 정리(모바일 포함)' });
  assert.deepEqual([r.tasks[0].title, r.tasks[0].note], ['시안 정리(모바일 포함)', '절반쯤 했어요']);
  assert.equal((await patch({ title: '   ' })).error.code, 'bad_title');
  // 답 기다림: 이 방의 질문만
  const question = await call('POST', `/api/rooms/${room.id}/messages`, { kind: 'question', body: '취소 사유는 몇 개까지인가요?', targetUserId: ID.plan }, T.design);
  assert.equal(question.status, 200);
  const qid = question.messages ? question.messages[0].id : question.message.id;
  r = await patch({ status: 'waiting', questionId: qid });
  assert.deepEqual([r.tasks[0].status, r.tasks[0].questionId], ['waiting', qid]);
  assert.equal((await patch({ status: 'waiting', questionId: 999999 })).error.code, 'bad_question');
  // 끝내면 끝난 때가 남고 기다리던 질문은 지워짐. 다시 열면 끝난 때도 지워짐
  r = await patch({ status: 'done', note: '시안 주소: 방 산출물 참고', order: 7 });
  assert.deepEqual([r.tasks[0].status, r.tasks[0].questionId, r.tasks[0].order, !!r.tasks[0].doneAt, r.tasks[0].note], ['done', null, 7, true, '시안 주소: 방 산출물 참고']);
  r = await patch({ status: 'todo' });
  assert.equal(r.tasks[0].doneAt, null);
  assert.equal((await patch({ status: 'paused' })).error.code, 'bad_status');
  assert.equal((await patch({ order: -1 })).error.code, 'bad_order');
  assert.equal((await patch({ status: 'done' }, T.design, 999999)).error.code, 'no_task');
  // 다른 구성원은 못 고침. 방을 만든 사람·관리자는 "안 함"으로만 바꿀 수 있음
  assert.equal((await patch({ status: 'done' }, T.back)).error.code, 'not_task_owner');
  assert.equal((await patch({ status: 'done' }, T.plan)).error.code, 'not_task_owner');
  assert.equal((await patch({ status: 'dropped', note: '몰래 메모' }, T.plan)).error.code, 'not_task_owner');
  assert.equal((await patch({ status: 'dropped' }, T.back)).error.code, 'not_task_owner');
  r = await patch({ status: 'dropped' }, T.plan);
  assert.deepEqual([r.tasks[0].status, r.tasks[0].title], ['dropped', '시안 정리(모바일 포함)']);
  // 두 화면이 같은 버전을 읽고 고치면 먼저 저장한 쪽만 반영되고, 늦은 쪽은 최신 상태를 다시 읽게 합니다.
  const revision = (await call('GET', `/api/rooms/${room.id}/tasks`, null, T.design)).tasks.find((t) => t.id === t1.id).revision;
  assert.equal(Number.isSafeInteger(revision), true);
  const won = await rawCall('PATCH', `/api/rooms/${room.id}/tasks/${t1.id}`, { status: 'todo', expectedRevision: revision }, T.design);
  assert.equal(won.status, 200);
  const nextRevision = won.tasks.find((t) => t.id === t1.id).revision;
  assert.equal(nextRevision, revision + 1);
  const stale = await rawCall('PATCH', `/api/rooms/${room.id}/tasks/${t1.id}`, { status: 'done', expectedRevision: revision }, T.design);
  assert.equal(stale.error.code, 'task_changed');
  assert.equal(stale.error.detail.revision, nextRevision);
  assert.equal((await rawCall('PATCH', `/api/rooms/${room.id}/tasks/${t1.id}`, { status: 'done', expectedRevision: String(nextRevision) }, T.design)).error.code, 'bad_revision');
  // 담당자와 방 만든 관리자(안 함 권한)가 같은 판을 고칠 때 하나만 이기고, 늦은 변경은 충돌로 끝납니다.
  const [raceTask] = (await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: design, title: '동시 수정', ownerId: ID.design }] }, T.design)).tasks.filter((t) => t.title === '동시 수정');
  const raceRevision = raceTask.revision;
  const [ownerChange, managerDrop] = await Promise.all([
    rawCall('PATCH', `/api/rooms/${room.id}/tasks/${raceTask.id}`, { status: 'doing', expectedRevision: raceRevision }, T.design),
    rawCall('PATCH', `/api/rooms/${room.id}/tasks/${raceTask.id}`, { status: 'dropped', expectedRevision: raceRevision }, T.plan),
  ]);
  const raceResults = [ownerChange, managerDrop];
  assert.equal(raceResults.filter((r) => r.status === 200).length, 1);
  assert.equal(raceResults.filter((r) => r.error?.code === 'task_changed').length, 1);
  assert.equal(raceResults.find((r) => r.error)?.error.message, '할 일이 바뀌었어요. 최신 내용을 확인해 주세요.');
  const raceRow = (await call('GET', `/api/rooms/${room.id}/tasks`, null, T.design)).tasks.find((t) => t.id === raceTask.id);
  assert.equal(raceRow.revision, raceRevision + 1);
  assert.ok(['doing', 'dropped'].includes(raceRow.status));
  // 다른 방의 할 일 번호로는 못 고침
  const other = await featureRoom('다른 방');
  assert.equal((await call('PATCH', `/api/rooms/${other.id}/tasks/${t1.id}`, { status: 'done' }, T.design)).error.code, 'no_task');
});

test('할 일 권한: 비구성원·나간 사람·다른 공간 사람·보관된 방·1:1 대화·자유 논의 방, 한 단계 50개', async () => {
  const room = await featureRoom('권한 방');
  const design = stageId(room, '디자인');
  const post = (token, items = [{ stageId: design, title: '할 일' }], id = room.id) => call('POST', `/api/rooms/${id}/tasks`, { items }, token);
  assert.equal((await post(T.front)).status, 404); // 비공개 방의 비구성원
  assert.equal((await call('GET', `/api/rooms/${room.id}/tasks`, null, T.front)).status, 404);
  assert.equal((await post(T.design, [{ stageId: 'nope', title: '할 일' }])).error.code, 'bad_stage');
  assert.equal((await post(T.design, [])).error.code, 'bad_items');
  assert.equal((await post(T.design, [{ stageId: design, title: '' }])).error.code, 'bad_title');
  // 구성원이 아닌 사람(옛 앱이 공개로 만든 방 포함): 할 일을 올리지도 보지도 못함
  const open = await featureRoom('공개 방', ['design'], { visibility: 'public' });
  const openDesign = stageId(open, '디자인');
  assert.equal((await post(T.design, [{ stageId: openDesign, title: '공개 방의 일' }], open.id)).status, 200);
  assert.equal((await post(T.front, [{ stageId: openDesign, title: '끼어들기' }], open.id)).error.code, 'no_room');
  assert.equal((await call('GET', `/api/rooms/${open.id}/tasks`, null, T.front)).error.code, 'no_room');
  assert.deepEqual((await call('GET', `/api/rooms/${open.id}/tasks`, null, T.design)).tasks.map((t) => t.title), ['공개 방의 일']);
  // 나간 사람: 올리지도 고치지도 못함
  const mine = (await post(T.back)).tasks.find((t) => t.ownerId === ID.back);
  assert.equal((await call('POST', `/api/rooms/${room.id}/leave`, {}, T.back)).status, 200);
  assert.equal((await post(T.back)).status, 404);
  assert.equal((await call('PATCH', `/api/rooms/${room.id}/tasks/${mine.id}`, { status: 'done' }, T.back)).status, 404);
  // 한 단계 50개(안 함은 세지 않음)
  const many = (n) => Array.from({ length: n }, (_, i) => ({ stageId: design, title: `일 ${i}` }));
  assert.equal((await post(T.design, many(21))).error.code, 'bad_items');
  assert.equal((await post(T.design, many(20))).status, 200);
  assert.equal((await post(T.design, many(20))).status, 200);
  const full = await post(T.design, many(10));
  assert.equal(full.tasks.filter((t) => t.stageId === design && t.status !== 'dropped').length, 50);
  assert.equal((await post(T.design)).error.code, 'too_many_tasks');
  const last = full.tasks.at(-1);
  assert.equal((await call('PATCH', `/api/rooms/${room.id}/tasks/${last.id}`, { status: 'dropped' }, T.design)).status, 200);
  assert.equal((await post(T.design)).status, 200);
  // 보관된 방
  assert.equal((await call('PATCH', `/api/rooms/${room.id}`, { archived: true }, T.plan)).status, 200);
  assert.equal((await post(T.design)).error.code, 'archived');
  assert.equal((await call('PATCH', `/api/rooms/${room.id}/tasks/${last.id}`, { status: 'todo' }, T.design)).error.code, 'archived');
  assert.equal((await call('POST', `/api/rooms/${room.id}/stage/advance`, { from: room.stages[0].id }, T.plan)).error.code, 'archived');
  // 1:1 대화와 자유 논의 방에는 할 일·단계 넘기기가 없음
  const dm = await call('POST', '/api/dm', { userId: ID.design }, T.plan);
  assert.equal((await post(T.plan, [{ stageId: 'x', title: '할 일' }], dm.room.id)).error.code, 'dm_room');
  assert.equal((await call('POST', `/api/rooms/${dm.room.id}/stage/advance`, { from: 'x' }, T.plan)).error.code, 'dm_room');
  assert.deepEqual((await snap(dm.room.id, T.plan)).tasks, []);
  const talk = await call('POST', '/api/rooms', { title: '논의 방', kind: 'discussion', visibility: 'public' }, T.plan);
  await call('POST', `/api/rooms/${talk.room.id}/join`, { role: '기획', ai: 'claude' }, T.plan);
  assert.equal((await post(T.plan, [{ stageId: talk.room.stages[0].id, title: '할 일' }], talk.room.id)).error.code, 'no_stages');
  assert.equal((await call('POST', `/api/rooms/${talk.room.id}/stage/advance`, { from: talk.room.stages[0].id }, T.plan)).error.code, 'no_stages');
});

test('긴 한국어 인계와 결과가 있는 할 일을 다시 열어도 작업 기준을 보존하고 질문을 올릴 수 있다', async () => {
  const room = await featureRoom('QA 재작업', ['design']);
  const path = `/api/rooms/${room.id}`;
  const criteria = '가'.repeat(2000), summary = '결'.repeat(2000), handoff = '인'.repeat(4000);
  const added = await call('POST', path + '/tasks', { items: [{ stageId: stageId(room, '기획'), title: '출'.repeat(200), note: criteria }] }, T.plan);
  const id = added.tasks[0].id, taskPath = `${path}/tasks/${id}`;
  const change = async status => {
    const response = await call('PATCH', taskPath, { status }, T.plan);
    assert.equal(response.status, 200);
    return response.tasks.find(t => t.id === id);
  };
  const first = await change('doing');
  const complete = await call('POST', taskPath + '/complete', {
    clientId: 'qa-first-summary', task: { note: summary, handoff, expectedRevision: first.revision }, message: { body: '첫 결과 승인' },
  }, T.plan);
  assert.equal(complete.status, 200);
  const reopened = await change('todo');
  assert.deepEqual([reopened.note, reopened.approvedResult, reopened.handoff], [criteria, summary, handoff]);
  const again = await change('doing');
  const reason = '질'.repeat(2000);
  const waiting = await call('POST', taskPath + '/wait', {
    clientId: 'qa-wait-on-reopen', task: { expectedRevision: again.revision, waitReason: reason }, question: { to: ID.design, text: '제주도 확인할까요?' },
  }, T.plan);
  assert.equal(waiting.status, 200, waiting.error?.code);
  const result = (await call('GET', path + '/tasks', null, T.design)).tasks.find(t => t.id === id);
  assert.deepEqual([result.note, result.approvedResult, result.handoff, result.waitReason], [criteria, summary, handoff, reason]);
});

test('AI 완료 API는 할 일과 공개 결과를 한 번에 저장하고 전송 번호로 재시도한다', async () => {
  const room = await featureRoom('완료 원자성', ['design']);
  const stage = stageId(room, '기획');
  const add = await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: stage, title: '완료할 일' }] }, T.plan);
  const task = add.tasks.find((item) => item.title === '완료할 일');
  const started = await call('PATCH', `/api/rooms/${room.id}/tasks/${task.id}`, { status: 'doing', expectedRevision: task.revision }, T.plan);
  const current = started.tasks.find((item) => item.id === task.id);
  const keyVersion = 1;
  const sealed = (tail) => `v1.${'a'.repeat(16)}.${String(tail).padEnd(22, 'b').slice(0, 22)}`;
  const input = {
    clientId: 'complete-atomic-001',
    task: { body: sealed('task-body'), keyVersion, expectedRevision: current.revision },
    message: { body: sealed('message-body'), keyVersion },
  };
  const path = `/api/rooms/${room.id}/tasks/${task.id}/complete`;
  const invalidOwner = await rawCall('POST', path, input, T.design);
  assert.equal(invalidOwner.error.code, 'not_task_owner');
  assert.equal((await rawCall('POST', path, input, T.out)).error.code, 'no_room');
  assert.equal((await rawCall('POST', path, { ...input, task: { ...input.task, expectedRevision: task.revision } }, T.plan)).error.code, 'task_changed');
  const first = await rawCall('POST', path, input, T.plan);
  assert.equal(first.status, 200, JSON.stringify(first));
  assert.equal(first.messages.length, 1);
  assert.equal(first.messages[0].kind, 'ai_note');
  const forged = await rawCall('POST', `/api/rooms/${room.id}/messages`, { kind: 'ai_note', asAi: true, body: sealed('forged'), keyVersion, meta: { shared: true, completedTaskId: task.id } }, T.plan);
  assert.equal(forged.status, 200);
  assert.equal(JSON.parse(srv.db.prepare('SELECT meta FROM messages WHERE id = ?').get(forged.messages[0].id).meta).completedTaskId, undefined);
  const done = (await call('GET', `/api/rooms/${room.id}/tasks`, null, T.plan)).tasks.find((item) => item.id === task.id);
  assert.equal(done.status, 'done');
  assert.equal(done.revision, current.revision + 1);
  const retry = await rawCall('POST', `/api/rooms/${room.id}/tasks/${task.id}/complete`, { ...input, task: { ...input.task, body: sealed('changed') }, message: { ...input.message, body: sealed('changed') } }, T.plan);
  assert.equal(retry.status, 200);
  assert.equal(retry.repeated, true);
  assert.equal(retry.messages[0].id, first.messages[0].id);
  assert.equal((await call('GET', `/api/rooms/${room.id}/tasks`, null, T.plan)).tasks.find((item) => item.id === task.id).status, 'done');
  const second = (await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: stage, title: '다른 일' }] }, T.plan)).tasks.find((item) => item.title === '다른 일');
  const secondStarted = await call('PATCH', `/api/rooms/${room.id}/tasks/${second.id}`, { status: 'doing', expectedRevision: second.revision }, T.plan);
  const badReuse = await rawCall('POST', `/api/rooms/${room.id}/tasks/${second.id}/complete`, { ...input, task: { ...input.task, expectedRevision: secondStarted.tasks.find((item) => item.id === second.id).revision } }, T.plan);
  assert.equal(badReuse.error.code, 'post_unavailable');
  const third = (await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: stage, title: '실패할 일' }] }, T.plan)).tasks.find((item) => item.title === '실패할 일');
  const thirdStarted = await call('PATCH', `/api/rooms/${room.id}/tasks/${third.id}`, { status: 'doing', expectedRevision: third.revision }, T.plan);
  const malformed = await rawCall('POST', `/api/rooms/${room.id}/tasks/${third.id}/complete`, { ...input, clientId: 'complete-atomic-002', task: { ...input.task, expectedRevision: thirdStarted.tasks.find((item) => item.id === third.id).revision }, message: { body: 'not-encrypted', keyVersion: current.keyVersion } }, T.plan);
  assert.equal(malformed.error.code, 'not_sealed');
  const rolledBack = (await call('GET', `/api/rooms/${room.id}/tasks`, null, T.plan)).tasks.find((item) => item.id === third.id);
  assert.deepEqual([rolledBack.status, rolledBack.revision], ['doing', thirdStarted.tasks.find(item => item.id === third.id).revision]);
  assert.deepEqual((await rawCall('GET', `/api/rooms/${room.id}/messages/sent/complete-atomic-002`, null, T.plan)).messages, []);
});

test('AI 제안 승인은 번호로 재시도하고 지침이 바뀐 제안은 만료한다', async () => {
  const room = await featureRoom('제안 원자성', ['design']);
  const stage = stageId(room, '기획');
  const sealed = (value) => `v1.${'a'.repeat(16)}.${String(value).replace(/[^A-Za-z0-9_-]/g, 'x').padEnd(24, 'b').slice(0, 24)}`;
  const input = {
    clientId: 'plan-approve-atomic',
    expectedStageId: stage,
    expectedStageSeq: (await call('GET', `/api/rooms/${room.id}`, null, T.plan)).room.stageSeq,
    expectedPlanRevision: (await call('GET', `/api/rooms/${room.id}`, null, T.plan)).room.planRevision,
    keyVersion: 1,
    items: [{ stageId: stage, body: sealed('계획 할 일'), byAi: true }],
    questions: [],
  };
  const path = `/api/rooms/${room.id}/plans/approve`;
  const first = await rawCall('POST', path, input, T.plan);
  assert.equal(first.status, 200, JSON.stringify(first));
  assert.deepEqual(first.receipt, { tasks: 1, questions: 0, reused: 0 });
  const retry = await rawCall('POST', path, { ...input, items: [{ ...input.items[0], body: sealed('다른 글') }] }, T.plan);
  assert.equal(retry.repeated, true);
  assert.deepEqual(retry.receipt, first.receipt);
  assert.equal((await call('GET', `/api/rooms/${room.id}/tasks`, null, T.plan)).tasks.filter(t => t.stageId === stage).length, 1);
  const changed = await call('PATCH', `/api/rooms/${room.id}`, { link: 'https://example.com', linkKey: 1 }, T.plan);
  assert.equal(changed.status, 200);
  const stale = await rawCall('POST', path, { ...input, clientId: 'plan-approve-stale' }, T.plan);
  assert.equal(stale.error.code, 'guide_changed');
  assert.equal((await rawCall('GET', `/api/rooms/${room.id}/plans/sent/${input.clientId}`, null, T.design)).receipt, null);
});

test('현재 단계 담당자가 아닌 구성원은 AI 제안을 승인할 수 없다', async () => {
  const room = await featureRoom('담당자 승인 권한', ['design']);
  const stage = stageId(room, '기획');
  const current = await call('GET', `/api/rooms/${room.id}`, null, T.plan);
  const body = {
    clientId: 'plan-approve-not-assignee',
    expectedStageId: stage,
    expectedStageSeq: current.room.stageSeq,
    expectedPlanRevision: current.room.planRevision,
    items: [{ stageId: stage, title: '기획 담당 작업' }],
    questions: [],
  };
  const denied = await call('POST', `/api/rooms/${room.id}/plans/approve`, body, T.design);
  assert.equal(denied.status, 403);
  assert.equal(denied.error.code, 'not_assignee');
  assert.equal((await call('GET', `/api/rooms/${room.id}/tasks`, null, T.plan)).tasks.length, 0);
});

test('담당 역할이나 구성원 변경은 진행 중인 AI 제안을 만료시킨다', async () => {
  const room = await featureRoom('역할 변경 제안', []);
  const stage = stageId(room, '기획');
  const before = await call('GET', `/api/rooms/${room.id}`, null, T.plan);
  const input = {
    clientId: 'plan-approve-role-change', expectedStageId: stage,
    expectedStageSeq: before.room.stageSeq, expectedPlanRevision: before.room.planRevision,
    items: [{ stageId: stage, title: '기획 검토' }], questions: [],
  };
  const invited = await call('POST', `/api/rooms/${room.id}/members`, { userId: ID.design, role: '기획' }, T.plan);
  assert.equal(invited.status, 200);
  const stale = await call('POST', `/api/rooms/${room.id}/plans/approve`, input, T.plan);
  assert.equal(stale.status, 409);
  assert.equal(stale.error.code, 'guide_changed');
  assert.equal((await call('GET', `/api/rooms/${room.id}/tasks`, null, T.plan)).tasks.length, 0);
});

test('진행 단계의 역할 목록이 바뀌면 기존 AI 제안은 승인할 수 없다', async () => {
  const room = await featureRoom('단계 역할 변경 제안', []);
  const stage = stageId(room, '기획');
  const before = await call('GET', `/api/rooms/${room.id}`, null, T.plan);
  const input = {
    clientId: 'plan-approve-stage-role-change', expectedStageId: stage,
    expectedStageSeq: before.room.stageSeq, expectedPlanRevision: before.room.planRevision,
    items: [{ stageId: stage, title: '역할 변경 전 계획' }], questions: [],
  };
  const changedStages = before.room.stages.map(item => item.id === stage ? { ...item, roles: ['백엔드'] } : item);
  assert.equal((await call('PATCH', `/api/rooms/${room.id}`, { stages: changedStages }, T.plan)).status, 200);
  const stale = await call('POST', `/api/rooms/${room.id}/plans/approve`, input, T.plan);
  assert.equal(stale.status, 409);
  assert.equal(stale.error.code, 'guide_changed');
});

test('서로 다른 승인 번호의 동시 승인은 담당자별 할 일 기준으로 한 번만 등록한다', async () => {
  const room = await featureRoom('동시 승인 기준', []);
  const stage = stageId(room, '기획');
  const current = await call('GET', `/api/rooms/${room.id}`, null, T.plan);
  const base = {
    expectedStageId: stage, expectedStageSeq: current.room.stageSeq,
    expectedPlanRevision: current.room.planRevision, expectedOwnerTaskHeads: { [ID.plan]: 0 }, keyVersion: 1,
    items: [{ stageId: stage, body: `v1.${'a'.repeat(16)}.${'b'.repeat(24)}` }], questions: [],
  };
  const first = await rawCall('POST', `/api/rooms/${room.id}/plans/approve`, { ...base, clientId: 'plan-device-a' }, T.plan);
  const second = await rawCall('POST', `/api/rooms/${room.id}/plans/approve`, { ...base, clientId: 'plan-device-b' }, T.plan);
  assert.equal([first, second].filter(result => result.status === 200).length, 1, JSON.stringify([first, second]));
  assert.equal([first, second].find(result => result.status === 409)?.error.code, 'tasks_changed');
  assert.equal((await call('GET', `/api/rooms/${room.id}/tasks`, null, T.plan)).tasks.length, 1);
  const replay = await rawCall('POST', `/api/rooms/${room.id}/plans/approve`, { ...base, clientId: 'plan-device-a' }, T.plan);
  assert.equal(replay.repeated, true);
});

test('제안 묶음의 끝 질문이 유효하지 않으면 할 일·앞 질문·실시간 알림을 모두 취소한다', async () => {
  const room = await featureRoom('제안 승인 경합', ['design','back']);
  const stage = stageId(room, '기획');
  const path = `/api/rooms/${room.id}`;
  const snap = await call('GET', path, null, T.plan);
  const version = { expectedStageId:stage, expectedStageSeq:snap.room.stageSeq, expectedPlanRevision:snap.room.planRevision };
  const post = body => call('POST', path + '/plans/approve', body, T.plan);
  const task = {stageId:stage, title:'검수표 검토', note:'기준 3개 대조'};
  const question = {to:ID.design,text:'검수 담당자를 알려 주세요.'};
  const receipt = id => rawCall('GET', path + '/plans/sent/' + id, null, T.plan);
  const sock = await ws(T.design, room.id);
  try {
    const clientId = 'plan-approve-partial';
    const failed = await post({...version, clientId, items:[task], questions:[question,{to:ID.out,text:'채널 구성원이 아닌 대상'}]});
    assert.equal(failed.error.code, 'bad_target');
    assert.equal((await receipt(clientId)).receipt, null);
    await wait();
    assert.equal((await call('GET', path+'/tasks', null, T.plan)).tasks.length, 0);
    assert.equal(sock.events.filter(e=>e.event==='tasks.changed'||e.kind==='question'||e.data?.kind==='question').length, 0);
    const body = {...version, clientId, items:[task], questions:[question]};
    const results = await Promise.all(Array.from({length:5}, () => post(body)));
    assert.deepEqual(results.map(r=>r.status), Array(5).fill(200));
    assert.equal(results.filter(r=>r.repeated).length, 4);
    const received = await call('GET',path+'?latest=1',null,T.design);
    const qs = received.messages.filter(m=>m.kind==='question');
    assert.deepEqual(received.tasks.map(t=>[t.title,t.note,t.byAi]), [[task.title,task.note,true]]);
    assert.deepEqual(qs.map(q=>q.body),[question.text]);
    await wait();
    assert.equal(sock.events.filter(e=>e.type==='notify' && e.kind==='question').length,1);
    assert.equal(received.room.planRevision, version.expectedPlanRevision);
    const existing = {to:ID.design,existingId:qs[0].id};
    const reused = await post({...version,clientId:'plan-only-question',items:[],questions:[existing]});
    assert.deepEqual(reused.receipt, {tasks:0,questions:0,reused:1});
    const forbidden = await rawCall('GET',path+'/plans/sent/'+clientId,null,T.out);
    assert.equal(forbidden.error.code,'no_room');
    const incomplete = await rawCall('POST',path+'/plans/approve',{clientId:'missing-stage-values',items:[],questions:[existing],expectedPlanRevision:version.expectedPlanRevision},T.plan);
    assert.equal(incomplete.error.code,'stage_changed');
    await call('PATCH',path,{aiGuide:'새로운 검토 기준'},T.plan);
    assert.equal((await post({...body,clientId:'new-but-stale-plan'})).error.code,'guide_changed');
    assert.deepEqual((await receipt(clientId)).receipt, {tasks:1,questions:1,reused:0});
  } finally { sock.terminate(); }
});

test('할 일 대기와 질문은 함께 저장되고 재시도·기존 질문 재사용·삭제 후에도 한 번만 처리된다', async () => {
  const room = await featureRoom('일정 조율', ['design', 'back']);
  const path = `/api/rooms/${room.id}`;
  const tasks = (await call('POST', path + '/tasks', { items:['날짜 정하기','시간 정하기','다음 일정'].map(title => ({stageId:room.stages[0].id, title, note:'기존 완료 기준'})) }, T.plan)).tasks;
  for (const task of tasks) await call('PATCH', path + '/tasks/' + task.id, {status:'doing',expectedRevision:task.revision}, T.plan);
  const [one,two,three] = (await call('GET', path+'/tasks',null,T.plan)).tasks;
  const endpoint = t => path + '/tasks/' + t.id + '/wait';
  const input = { clientId:'wait-test-2026', task:{expectedRevision:one.revision,waitReason:'배포일 확인 중'},
    question:{to:ID.design,text:'배포일은 언제인가요?'} };
  const questionCount = () => srv.db.prepare("SELECT count(*) n FROM messages WHERE room_id=? AND kind='question'").get(room.id).n;
  const stored = id => srv.db.prepare('SELECT revision,status,question_id FROM tasks WHERE id=?').get(id);
  const missing = await rawCall('POST', endpoint(one), {clientId:input.clientId,task:{expectedRevision:one.revision,body:'잘못된 암호문',keyVersion:1},
    question:{targetUserId:ID.design, body:'v1.'+'a'.repeat(16)+'.'+'b'.repeat(22),keyVersion:1}}, T.plan);
  assert.equal(missing.error.code, 'not_sealed');
  assert.equal(questionCount(), 0);
  assert.equal(stored(one.id).status, 'doing');
  assert.deepEqual((await call('GET', endpoint(one)+'/'+input.clientId,null,T.plan)).messages, []);
  assert.equal((await rawCall('POST', endpoint(one), input, T.back)).error.code, 'not_task_owner');
  const first = await call('POST', endpoint(one), input, T.plan);
  assert.equal(first.status, 200, JSON.stringify(first));
  const waiting = (await call('GET', path + '/tasks', null, T.design)).tasks.find(t => t.id === one.id);
  assert.deepEqual([waiting.note, waiting.waitReason], ['기존 완료 기준', '배포일 확인 중']);
  const question = first.messages[0];
  assert.deepEqual([question.body,question.kind,question.targetUserId,question.authorIsAi], [input.question.text,'question',ID.design,true]);
  assert.deepEqual({...stored(one.id)}, {revision:one.revision+1,status:'waiting',question_id:question.id});
  const repeat = await rawCall('POST', endpoint(one), {clientId:input.clientId}, T.plan);
  assert.equal(repeat.repeated,true);
  assert.equal(repeat.messages[0].id,question.id);
  assert.equal((await call('GET',endpoint(one)+'/'+input.clientId,null,T.plan)).messages[0].body,input.question.text);
  assert.equal((await rawCall('GET',endpoint(one)+'/'+input.clientId,null,T.back)).error.code,'not_task_owner');
  const reuse = {...input,task:{expectedRevision:two.revision},question:{to:ID.design,existingId:question.id}};
  assert.equal((await call('POST',endpoint(two),reuse,T.plan)).messages[0].id,question.id);
  assert.equal(questionCount(),1);
  assert.equal(stored(two.id).question_id,question.id);
  await call('POST',path+'/messages/'+question.id+'/close',{},T.design);
  assert.equal((await call('POST',endpoint(three),{...reuse,task:{expectedRevision:three.revision}},T.plan)).error.code,'question_unavailable');
  srv.db.prepare('DELETE FROM messages WHERE id=?').run(question.id);
  assert.equal((await rawCall('GET',endpoint(two)+'/'+input.clientId,null,T.plan)).error.code,'post_unavailable');
  assert.equal((await rawCall('POST',endpoint(two),{clientId:input.clientId},T.plan)).error.code,'post_unavailable');
  assert.equal(questionCount(),0);
});

test('나중에 들어온 구성원도 할 일을 풀어 봄(열쇠가 바뀐 뒤에 올린 것도)', async () => {
  const room = await featureRoom('나중에 들어오는 방');
  const design = stageId(room, '디자인');
  await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: design, title: '처음 올린 일', note: '들어오기 전 메모' }] }, T.design);
  // 한 사람이 나가 방 열쇠가 바뀐 뒤에 하나 더
  await call('POST', `/api/rooms/${room.id}/leave`, {}, T.back);
  assert.equal((await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: design, title: '열쇠가 바뀐 뒤의 일' }] }, T.design)).status, 200);
  assert.equal(new Set(srv.db.prepare('SELECT key_version FROM tasks WHERE room_id = ?').all(room.id).map((x) => x.key_version)).size, 2);
  await call.syncAll(); // 초대하는 사람의 앱이 새 열쇠까지 받아 둔 뒤에 초대(초대할 때 지난 번호의 열쇠까지 함께 건넴)
  assert.equal((await call('POST', `/api/rooms/${room.id}/members`, { userId: ID.front, role: '프론트' }, T.plan)).status, 200);
  await call.syncAll();
  const seen = (await snap(room.id, T.front)).tasks;
  assert.deepEqual(seen.map((t) => [t.title, t.note, t.locked]), [['처음 올린 일', '들어오기 전 메모', undefined], ['열쇠가 바뀐 뒤의 일', '', undefined]]);
  // 들어오기 전의 글은 받지 않지만 할 일은 방의 상태라 봄
  assert.equal(seen.length, 2);
});

test('방을 나가거나 공간에서 빠지면 그 사람의 끝나지 않은 할 일은 "안 함"이 됨(끝난 것은 그대로)', async () => {
  const room = await featureRoom('나가는 방');
  const design = stageId(room, '디자인');
  const made = (await call('POST', `/api/rooms/${room.id}/tasks`, { items: ['끝낸 일', '하던 일', '기다리는 일', '남은 일'].map((title) => ({ stageId: design, title })) }, T.back)).tasks;
  for (const [i, status] of [[0, 'done'], [1, 'doing'], [2, 'waiting']]) await call('PATCH', `/api/rooms/${room.id}/tasks/${made[i].id}`, { status }, T.back);
  await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: design, title: '디자인의 일' }] }, T.design);
  const sock = await ws(T.design, room.id);
  assert.equal((await call('POST', `/api/rooms/${room.id}/leave`, {}, T.back)).status, 200);
  await wait();
  const after = (await snap(room.id, T.design)).tasks;
  assert.deepEqual(after.map((t) => [t.title, t.status]), [['끝낸 일', 'done'], ['하던 일', 'dropped'], ['기다리는 일', 'dropped'], ['남은 일', 'dropped'], ['디자인의 일', 'todo']]);
  assert.equal(sock.events.filter((e) => e.event === 'tasks.changed').length, 1);
  sock.close();
  // 공간에서 빠질 때도 같음
  const space = await call('POST', '/api/spaces', { name: '흐름 공간' }, T.plan);
  const sid = space.space.id;
  assert.equal((await call('POST', `/api/spaces/${sid}/members`, { userId: ID.design }, T.plan)).status, 200);
  const inSpace = await call('POST', '/api/rooms', { title: '공간의 방', kind: 'feature', visibility: 'public', spaceId: sid }, T.plan);
  const rid = inSpace.room.id;
  await call('POST', `/api/rooms/${rid}/join`, { role: '기획', ai: 'claude' }, T.plan);
  await call('POST', `/api/rooms/${rid}/join`, { role: '디자인', ai: 'claude' }, T.design);
  await call.syncAll();
  assert.equal((await call('POST', `/api/rooms/${rid}/tasks`, { items: [{ stageId: inSpace.room.stages[1].id, title: '공간에서 빠질 사람의 일' }] }, T.design)).status, 200);
  assert.equal((await call('DELETE', `/api/spaces/${sid}/members/${ID.design}`, null, T.plan)).status, 200);
  assert.deepEqual((await call('GET', `/api/rooms/${rid}/tasks`, null, T.plan)).tasks.map((t) => t.status), ['dropped']);
});

test('내 AI의 흐름 상태: 아는 값만 받아 구성원 줄에 싣고 알림, 접속이 끊기면 지움', async () => {
  const room = await featureRoom('흐름 상태 방');
  const design = stageId(room, '디자인');
  const [task] = (await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: design, title: '시안 정리' }] }, T.design)).tasks;
  const other = await featureRoom('다른 흐름 방');
  const [foreign] = (await call('POST', `/api/rooms/${other.id}/tasks`, { items: [{ stageId: other.stages[1].id, title: '다른 방의 일' }] }, T.design)).tasks;
  const watcher = await ws(T.plan, room.id);
  const app = await ws(T.design);
  const flows = () => watcher.events.filter((e) => e.event === 'member.flow').map(({ data: { flowAuto, flowAt, ...rest } }) => rest);
  const autos = () => watcher.events.filter((e) => e.event === 'member.flow').map((e) => e.data.flowAuto);
  const memberOf = async () => (await snap(room.id, T.plan)).members.find((m) => m.userId === ID.design);
  assert.deepEqual([(await memberOf()).flow, (await memberOf()).flowTaskId], ['', null]);
  app.send(JSON.stringify({ type: 'flow_status', roomId: room.id, flow: 'working', taskId: task.id }));
  await wait();
  assert.deepEqual(flows(), [{ userId: ID.design, flow: 'working', flowTaskId: task.id }]);
  assert.deepEqual([(await memberOf()).flow, (await memberOf()).flowTaskId], ['working', task.id]);
  // 모르는 값은 버리고, 다른 방의 할 일 번호는 싣지 않음. 같은 값을 다시 보내면 알리지 않음
  app.send(JSON.stringify({ type: 'flow_status', roomId: room.id, flow: 'hacking', taskId: task.id }));
  app.send(JSON.stringify({ type: 'flow_status', roomId: room.id, flow: 'working', taskId: task.id }));
  await wait();
  assert.equal(flows().length, 1);
  await wait(1000); // 방마다 1초에 2번까지 바로 알림
  app.send(JSON.stringify({ type: 'flow_status', roomId: room.id, flow: 'result_review', taskId: foreign.id }));
  await wait();
  assert.deepEqual(flows().at(-1), { userId: ID.design, flow: 'result_review', flowTaskId: null });
  // 구성원이 아닌 방에는 알릴 수 없음
  const outsider = await ws(T.front);
  outsider.send(JSON.stringify({ type: 'flow_status', roomId: room.id, flow: 'planning' }));
  await wait();
  assert.equal(flows().some((f) => f.userId === ID.front), false);
  outsider.close();
  // 빈 값은 지우기
  await wait(1000);
  app.send(JSON.stringify({ type: 'flow_status', roomId: room.id, flow: '' }));
  await wait();
  assert.deepEqual(flows().at(-1), { userId: ID.design, flow: '', flowTaskId: null });
  app.send(JSON.stringify({ type: 'flow_status', roomId: room.id, flow: 'planning' }));
  await wait();
  assert.equal((await memberOf()).flow, 'planning');
  // 그 상태가 시작된 때(flowAt)도 실림: 다른 구성원의 진행 줄에 경과 시간을 보이는 데 씀
  assert.ok(Math.abs(Date.parse((await memberOf()).flowAt) - Date.now()) < 5000);
  // 방을 연 채 있는 다른 구성원은 member.flow 이벤트로 받으므로, 이벤트에도 같은 flowAt 이 실림(같은 상태·할 일을 다시 알려도 시작된 때는 그대로)
  const flowAtEvent = () => watcher.events.filter((e) => e.event === 'member.flow').at(-1).data;
  assert.deepEqual([flowAtEvent().flow, flowAtEvent().flowAt], ['planning', (await memberOf()).flowAt]);
  const startedAt = (await memberOf()).flowAt;
  await wait(20);
  app.send(JSON.stringify({ type: 'flow_status', roomId: room.id, flow: 'planning' }));
  await wait();
  assert.equal((await memberOf()).flowAt, startedAt);
  // "내 AI 참여" 값(on·off·unset)을 함께 알리면 구성원 줄에 실리고, 값만 바뀌어도 알림. 모르는 값은 버림
  assert.deepEqual([(await memberOf()).flowAuto, autos().at(-1)], ['', '']);
  await wait(1000);
  app.send(JSON.stringify({ type: 'flow_status', roomId: room.id, flow: 'planning', auto: 'off' }));
  await wait();
  assert.deepEqual([(await memberOf()).flowAuto, autos().at(-1)], ['off', 'off']);
  app.send(JSON.stringify({ type: 'flow_status', roomId: room.id, flow: 'planning', auto: 'always' }));
  await wait();
  assert.equal((await memberOf()).flowAuto, 'off');
  // 같은 계정으로 켠 앱이 둘이고 값이 다르면: 하나라도 켜 두었으면 켜짐
  const second = await ws(T.design);
  second.send(JSON.stringify({ type: 'flow_status', roomId: room.id, flow: '', auto: 'on' }));
  await wait();
  assert.equal((await memberOf()).flowAuto, 'on');
  second.close();
  await wait(150);
  assert.equal((await memberOf()).flowAuto, 'off');
  // 접속이 끊기면 지워지고 방에 알림
  app.close();
  await wait(150);
  assert.deepEqual(flows().at(-1), { userId: ID.design, flow: '', flowTaskId: null });
  assert.deepEqual([(await memberOf()).flow, (await memberOf()).flowTaskId, (await memberOf()).flowAuto], ['', null, '']);
  watcher.close();
});

test('단계 넘기기: 담당자만, from 이 다르면 409, 끝나지 않은 할 일이 있으면 open_tasks(force 로 넘김), 마지막 단계는 400. 안내 줄과 다음 담당자 알림', async () => {
  const room = await featureRoom('넘기는 방', ['design', 'back', 'front']);
  const [plan, design, pub] = room.stages;
  const advance = (body, token) => call('POST', `/api/rooms/${room.id}/stage/advance`, body, token);
  const designSock = await ws(T.design, room.id);
  const backSock = await ws(T.back);
  // 기획 단계: 담당자는 김기획
  assert.equal((await advance({ from: plan.id }, T.design)).error.code, 'not_assignee');
  assert.equal((await advance({ from: plan.id }, T.out)).status, 404); // 방을 볼 수 없는 사람
  assert.equal((await advance({ from: design.id }, T.plan)).error.code, 'stage_changed');
  assert.equal((await advance({}, T.plan)).error.code, 'stage_changed');
  const [task] = (await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: plan.id, title: '기획 다듬기' }] }, T.plan)).tasks;
  const blocked = await advance({ from: plan.id }, T.plan);
  assert.deepEqual([blocked.status, blocked.error.code, blocked.error.detail], [409, 'open_tasks', { open: 1 }]);
  await call('PATCH', `/api/rooms/${room.id}/tasks/${task.id}`, { status: 'done' }, T.plan);
  designSock.events.length = 0;
  const moved = await advance({ from: plan.id }, T.plan);
  assert.deepEqual([moved.status, moved.room.stage], [200, design.id]);
  await wait();
  // 방에 남는 안내 한 줄(평문, 내용 없는 사실만)과 방 정보 이벤트
  const line = designSock.events.find((e) => e.event === 'message.created')?.data;
  assert.deepEqual([line.kind, line.authorId, line.body, line.meta], ['system', ID.plan, '진행 단계를 ‘디자인’으로 넘겼어요.', { event: 'stage', from: { id: plan.id, label: '기획' }, to: { id: design.id, label: '디자인' }, by: ID.plan }]);
  assert.equal(designSock.events.find((e) => e.event === 'room.changed').data.stage, design.id);
  // 다음 단계 담당자(박디자인)에게만 "내 차례" 알림
  const turn = designSock.events.filter((e) => e.type === 'notify' && e.kind === 'turn');
  assert.deepEqual(turn.map((n) => [n.roomId, n.roomTitle, n.stageId, n.stageLabel, n.from, n.messageId]), [[room.id, '넘기는 방', design.id, '디자인', '김기획', line.id]]);
  assert.equal(backSock.events.some((e) => e.type === 'notify' && e.kind === 'turn'), false);
  // 같은 요청을 두 번 보내도(두 화면에서 동시에 승인) 한 번만 넘어감
  assert.equal((await advance({ from: plan.id }, T.plan)).error.code, 'stage_changed');
  // 디자인 단계: 끝나지 않은 할 일이 있어도 force 면 넘김(할 일은 그대로 남음)
  await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: design.id, title: '남겨 둘 일' }] }, T.design);
  assert.equal((await advance({ from: design.id }, T.plan)).error.code, 'not_assignee');
  assert.equal((await advance({ from: design.id }, T.design)).error.code, 'open_tasks');
  assert.equal((await advance({ from: design.id, force: 'yes' }, T.design)).error.code, 'open_tasks'); // true 만 받음
  assert.equal((await advance({ from: design.id, force: true }, T.design)).room.stage, pub.id);
  assert.equal((await snap(room.id, T.design)).tasks.find((t) => t.title === '남겨 둘 일').status, 'todo');
  // 퍼블리싱 단계: 담당 없음(맞는 구성원이 없음)이라 구성원 누구나 넘김. 알림은 다음 담당자(윤백엔드)에게
  assert.equal((await advance({ from: pub.id }, T.front)).status, 200);
  await wait();
  assert.equal(backSock.events.filter((e) => e.type === 'notify' && e.kind === 'turn').length, 1);
  // 끝까지 넘기면 마지막 단계에서는 400
  let cur = (await snap(room.id, T.plan)).room;
  const who = { 'BE 작업': T.back, 'FE 작업': T.front, 검증: T.plan };
  while (cur.stage !== cur.stages.at(-1).id) {
    const label = cur.stages.find((s) => s.id === cur.stage).label;
    cur = (await advance({ from: cur.stage }, who[label])).room;
  }
  assert.equal((await advance({ from: cur.stage }, T.plan)).error.code, 'last_stage');
  // 넘긴 사람 자신이 다음 단계의 담당자이면 자기에게는 알리지 않음
  designSock.close();
  backSock.close();
});

test('손으로 단계를 바꿔도 같은 안내 줄과 알림. 단계가 그대로면 남기지 않음', async () => {
  const room = await featureRoom('손으로 바꾸는 방');
  const [plan, design, , be] = room.stages;
  const sock = await ws(T.back, room.id);
  assert.equal((await call('PATCH', `/api/rooms/${room.id}`, { stage: be.id }, T.design)).room.stage, be.id);
  await wait();
  const line = sock.events.find((e) => e.event === 'message.created')?.data;
  assert.deepEqual([line.kind, line.authorId, line.meta.event, line.meta.from.label, line.meta.to.label], ['system', ID.design, 'stage', '기획', 'BE 작업']);
  assert.deepEqual(sock.events.filter((e) => e.type === 'notify' && e.kind === 'turn').map((n) => [n.stageLabel, n.from]), [['BE 작업', '박디자인']]);
  sock.events.length = 0;
  // 같은 단계로 다시 고르거나 이름만 바꾸면 줄을 남기지 않음
  await call('PATCH', `/api/rooms/${room.id}`, { stage: be.id }, T.design);
  await call('PATCH', `/api/rooms/${room.id}`, { title: '손으로 바꾸는 방 2' }, T.plan);
  await wait();
  assert.equal(sock.events.some((e) => e.event === 'message.created'), false);
  // 내가 다음 담당자이면 나에게는 알리지 않음
  await call('PATCH', `/api/rooms/${room.id}`, { stage: plan.id }, T.design);
  await call('PATCH', `/api/rooms/${room.id}`, { stage: be.id }, T.back);
  await wait();
  assert.equal(sock.events.some((e) => e.type === 'notify' && e.kind === 'turn'), false);
  // 지금 단계를 목록에서 지워 앞 단계로 옮겨질 때도 한 줄
  sock.events.length = 0;
  const kept = (await snap(room.id, T.plan)).room.stages.filter((s) => s.id !== be.id).map((s) => ({ id: s.id, label: s.label }));
  const r = await call('PATCH', `/api/rooms/${room.id}`, { stages: kept }, T.plan);
  await wait();
  const moved = sock.events.find((e) => e.event === 'message.created')?.data;
  assert.deepEqual([moved.meta.from.label, moved.meta.to.id], ['BE 작업', r.room.stage]);
  assert.notEqual(r.room.stage, be.id);
  assert.ok(design);
  sock.close();
});

test('내 차례: 내가 지금 단계의 담당자이고 끝나지 않은 할 일이 있거나 아직 할 일이 없는 방. 기존 항목의 모양은 그대로', async () => {
  const room = await featureRoom('차례 방');
  const [plan, design] = room.stages;
  const mine = async (token) => (await call('GET', '/api/my-turn', null, token)).stages.filter((s) => s.roomId === room.id);
  const whole = await call('GET', '/api/my-turn', null, T.plan);
  // games: 대화방 게임에서 내 행동을 기다리는 목록이 새로 붙었어요(games.js turnsFor). 기존 항목의 모양은 그대로예요.
  assert.deepEqual(Object.keys(whole).filter((k) => k !== 'status').sort(), ['advances', 'decisions', 'games', 'now', 'questions', 'stages', 'waiting']);
  // 기획 단계: 아직 할 일이 없음 → 김기획의 차례
  const first = await mine(T.plan);
  assert.equal(first.length, 1);
  const { updatedAt, spaceName, spaceId, ...rest } = first[0];
  assert.deepEqual(rest, { type: 'stage', roomId: room.id, roomTitle: '차례 방', stageId: plan.id, stageLabel: '기획', stageIndex: 0, tasks: 0, openTasks: 0, myOpenTasks: 0 });
  assert.ok(updatedAt && spaceName && spaceId);
  assert.deepEqual(await mine(T.design), []);
  // 할 일을 올리면 수가 따라옴. 다 끝내면 차례에서 빠짐(넘기는 일만 남음)
  const [a] = (await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: plan.id, title: '기획 다듬기' }, { stageId: plan.id, title: '안 할 일' }] }, T.plan)).tasks;
  assert.deepEqual((await mine(T.plan)).map((s) => [s.tasks, s.openTasks, s.myOpenTasks]), [[2, 2, 2]]);
  const all = (await snap(room.id, T.plan)).tasks;
  await call('PATCH', `/api/rooms/${room.id}/tasks/${all[1].id}`, { status: 'dropped' }, T.plan);
  await call('PATCH', `/api/rooms/${room.id}/tasks/${a.id}`, { status: 'done' }, T.plan);
  assert.deepEqual(await mine(T.plan), []);
  // 넘기면 다음 담당자의 차례
  await call('POST', `/api/rooms/${room.id}/stage/advance`, { from: plan.id }, T.plan);
  assert.deepEqual((await mine(T.design)).map((s) => [s.stageId, s.stageLabel, s.stageIndex]), [[design.id, '디자인', 1]]);
  assert.deepEqual(await mine(T.plan), []);
  assert.deepEqual(await mine(T.back), []);
  // 담당 역할의 구성원이 없는 단계(퍼블리싱)는 구성원 모두가 응답할 사람(AI가 판단하는 단계)
  await call('POST', `/api/rooms/${room.id}/stage/advance`, { from: design.id, force: true }, T.design);
  for (const k of ['plan', 'design', 'back']) assert.deepEqual((await mine(T[k])).map((x) => [x.stageLabel, x.judged]), [['퍼블리싱', true]]);
  // 보관된 방은 넣지 않음
  await call('PATCH', `/api/rooms/${room.id}`, { stage: plan.id }, T.plan);
  assert.equal((await mine(T.plan)).length, 1); // 되돌아온 단계는 새로 시작: 예전에 끝낸 할 일은 응답으로 세지 않음
  await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: plan.id, title: '기획 보완' }] }, T.plan);
  assert.equal((await mine(T.plan)).length, 1);
  await call('PATCH', `/api/rooms/${room.id}`, { archived: true }, T.plan);
  assert.deepEqual(await mine(T.plan), []);
});

test('예전 DB: 할 일 표가 없고 단계에 담당 역할이 저장되지 않은 DB 를 열면 표가 생기고 기본 담당 역할이 채워짐(DB 의 단계 값은 그대로)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'room-flow-'));
  const path = join(dir, 'rooms.db');
  const open = async () => {
    const s = createRoomServer({ dbPath: path, rateLimit: false });
    await new Promise((r) => s.server.listen(0, '127.0.0.1', r));
    return s;
  };
  let s = await open();
  let at = `http://127.0.0.1:${s.server.address().port}`;
  await call('POST', '/api/signup', { email: 'old@example.com', name: '옛사람', password: 'password-test-1' }, null, at);
  let token = (await call('POST', '/api/login', { email: 'old@example.com', password: 'password-test-1' }, null, at)).token;
  const made = await call('POST', '/api/rooms', { title: '옛 방', kind: 'feature', visibility: 'private', stages: SEVEN }, token, at);
  await call('POST', `/api/rooms/${made.room.id}/join`, { role: '기획', ai: 'claude' }, token, at);
  const rid = made.room.id;
  await s.close();
  try { s.db.close(); } catch {}
  // 작업 흐름을 넣기 전의 모양으로 되돌림: tasks 표가 없고, 단계 항목에 roles 가 없음
  const old = new DatabaseSync(path);
  old.exec('DROP TABLE tasks');
  const bare = JSON.stringify(made.room.stages.map(({ id, label }) => ({ id, label })));
  old.prepare('UPDATE rooms SET stages = ? WHERE id = ?').run(bare, rid);
  old.close();
  s = await open();
  at = `http://127.0.0.1:${s.server.address().port}`;
  token = (await call('POST', '/api/login', { email: 'old@example.com', password: 'password-test-1' }, null, at)).token;
  const got = await call('GET', `/api/rooms/${rid}`, null, token, at);
  assert.deepEqual(got.tasks, []);
  assert.deepEqual(got.room.stages.map((x) => x.roles), [['기획'], ['디자인'], ['퍼블리싱'], ['백엔드'], ['프론트'], ['QA'], []]);
  assert.deepEqual(got.room.stages.map((x) => x.id), made.room.stages.map((x) => x.id));
  assert.equal(s.db.prepare('SELECT stages FROM rooms WHERE id = ?').get(rid).stages, bare); // 읽을 때만 채우고 DB 는 고치지 않음
  const added = await call('POST', `/api/rooms/${rid}/tasks`, { items: [{ stageId: got.room.stages[0].id, title: '옛 방의 첫 할 일' }] }, token, at);
  assert.deepEqual(added.tasks.map((t) => t.title), ['옛 방의 첫 할 일']);
  assert.equal((await call('POST', `/api/rooms/${rid}/stage/advance`, { from: got.room.stages[0].id, force: true }, token, at)).room.stage, got.room.stages[1].id);
  // 디자인 역할의 구성원이 없으니 구성원 모두(혼자)가 응답할 사람
  assert.deepEqual((await call('GET', '/api/my-turn', null, token, at)).stages.map((x) => [x.stageLabel, x.judged]), [['디자인', true]]);
  await s.close();
});

test('같은 단계에 다시 들어온 뒤 지난 방문에서 제안한 할 일·할 일 없음 표시는 거절', async () => {
  const room = await featureRoom('단계 재방문', []);
  const path = `/api/rooms/${room.id}`;
  const { stage, stageSeq } = (await snap(room.id, T.plan)).room;
  assert.equal((await call('PATCH', path, { stage: room.stages[1].id }, T.plan)).status, 200);
  assert.equal((await call('PATCH', path, { stage }, T.plan)).status, 200);
  const stale = { expectedStageId: stage, expectedStageSeq: stageSeq };
  const task = await rawCall('POST', `${path}/tasks`, { ...stale, items: [{ stageId: stage }] }, T.plan);
  const pass = await rawCall('POST', `${path}/stage/pass`, { ...stale, stageId: stage }, T.plan);
  assert.equal(task.status, 409);
  assert.equal(pass.status, 409);
  assert.equal(task.error.code, 'stage_changed');
  assert.equal(pass.error.code, 'stage_changed');
  const now = await snap(room.id, T.plan);
  assert.deepEqual(now.tasks, []);
  assert.deepEqual(now.passes, []);
});

test('승인과 동시에 팀 답변이 바뀌면 오래된 완료 요청 전체를 거부하고 이미 게시한 영수증은 재사용한다',async()=>{
  const room=await featureRoom('업무 인계 검토',['design']);
  const path='/api/rooms/'+room.id;
  const made=await call('POST',path+'/tasks',{items:[{stageId:stageId(room,'기획'),title:'공지 발행',note:'미리 알림'}]},T.plan);
  const task=made.tasks[0];
  const started=await call('PATCH',path+'/tasks/'+task.id,{status:'doing',expectedRevision:task.revision},T.plan);
  const revision=started.tasks.find(t=>t.id===task.id).revision;
  const question=(await call('POST',path+'/messages',{kind:'question',body:'고지 기한은?',targetUserId:ID.design},T.plan)).messages[0];
  const reply=body=>call('POST',path+'/messages',{kind:'chat',threadId:question.id,body},T.design);
  await reply('이틀 전');
  const version=async()=>(await call('GET',path+'/question-activity?ids='+question.id,null,T.plan)).answerVersion;
  const stale=await version();assert.match(stale,/^[0-9a-f]{64}$/);
  await reply('정정: 사흘 전');
  const base={clientId:'cross-role-answer-approval',task:{note:'고객 공지',handoff:'고객 공지 최종본',expectedRevision:revision},message:{body:'공지 문안 검토 완료'}};
  const complete=v=>call('POST',path+'/tasks/'+task.id+'/complete',{...base,answerGuard:{ids:[question.id],version:v}},T.plan);
  assert.equal((await complete(stale)).error.code,'answer_changed');
  assert.equal((await call('GET',path+'/tasks',null,T.design)).tasks.find(t=>t.id===task.id).status,'doing');
  const approved=await complete(await version());
  assert.equal(approved.status,200);
  await reply('다음 배포에서 확인');
  const retried=await rawCall('POST',path+'/tasks/'+task.id+'/complete',{...base,answerGuard:{ids:[question.id],version:stale}},T.plan);
  assert.equal(retried.repeated,true);
  assert.equal(retried.messages[0].id,approved.messages[0].id);
});

test('[시작] 대기(start_wait, 3a-2): 아는 값으로 받아 구성원 줄에 싣고, 내 할 일이면 내게만 한 번 알림(flow_start), 기능 표시', async () => {
  const room = await featureRoom('시작 대기 방');
  const design = stageId(room, '디자인');
  const [task] = (await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: design, title: '시안 정리' }] }, T.design)).tasks;
  const other = (await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: design, title: '기획의 일', ownerId: ID.plan }] }, T.plan)).tasks.find((t) => t.ownerId === ID.plan);
  assert.ok(other && other.id !== task.id, '기획의 할 일');
  const me = await call('GET', '/api/me', null, T.design);
  assert.equal(me.features?.flowStart ?? me.user?.features?.flowStart, true, '새 앱이 start_wait 을 보내도 되는지 아는 표시');
  const watcher = await ws(T.plan, room.id);
  const app = await ws(T.design);
  const phone = await ws(T.design);
  const notified = (s) => s.events.filter((e) => e.type === 'notify' && e.kind === 'flow_start');
  app.send(JSON.stringify({ type: 'flow_status', roomId: room.id, flow: 'start_wait', taskId: task.id }));
  await wait();
  const member = (await snap(room.id, T.plan)).members.find((m) => m.userId === ID.design);
  assert.deepEqual([member.flow, member.flowTaskId], ['start_wait', task.id]);
  assert.ok(watcher.events.some((e) => e.event === 'member.flow' && e.data.flow === 'start_wait'), '다른 구성원도 [시작]을 기다리는 것을 봄');
  assert.equal(notified(phone).length, 1, '내 다른 기기(폰)에 한 번');
  assert.equal(notified(watcher).length, 0, '다른 사람에게는 알리지 않음');
  assert.equal(notified(phone)[0].roomId, room.id);
  // 같은 할 일로 다시 알려도 또 알리지 않음
  await wait(1000);
  app.send(JSON.stringify({ type: 'flow_status', roomId: room.id, flow: 'start_wait', taskId: task.id }));
  await wait();
  assert.equal(notified(phone).length, 1);
  // 상태가 오가거나(working → start_wait) 앱이 다시 연결해도 같은 할 일은 다시 알리지 않음(서버가 사람·방·할 일마다 기억)
  await wait(1000);
  app.send(JSON.stringify({ type: 'flow_status', roomId: room.id, flow: 'working', taskId: task.id }));
  await wait(1000);
  app.send(JSON.stringify({ type: 'flow_status', roomId: room.id, flow: 'start_wait', taskId: task.id }));
  await wait();
  app.close();
  await wait(300);
  const again = await ws(T.design);
  again.send(JSON.stringify({ type: 'flow_status', roomId: room.id, flow: 'start_wait', taskId: task.id }));
  await wait();
  assert.equal(notified(phone).length, 1, '같은 할 일은 한 번만');
  // 남의 할 일 번호로는 [시작] 대기를 받지 않음(구성원 줄에 싣지도, 알리지도 않음)
  await wait(1000);
  again.send(JSON.stringify({ type: 'flow_status', roomId: room.id, flow: 'start_wait', taskId: other.id }));
  await wait(1100);
  assert.equal(notified(phone).length, 1);
  const after = (await snap(room.id, T.plan)).members.find((m) => m.userId === ID.design);
  assert.deepEqual([after.flow, after.flowTaskId], ['', null], '남의 할 일로는 시작 대기가 되지 않음');
  // 할 일 번호가 없어도 받지 않음
  again.send(JSON.stringify({ type: 'flow_status', roomId: room.id, flow: 'start_wait', taskId: task.id }));
  await wait(1100);
  again.send(JSON.stringify({ type: 'flow_status', roomId: room.id, flow: 'start_wait' }));
  await wait(1100);
  assert.equal((await snap(room.id, T.plan)).members.find((m) => m.userId === ID.design).flow, '');
  for (const s of [watcher, phone, again]) s.close();
});

test('다른 사람이 있었던 적(othersEver, 3a-2 2차): 혼자 만든 방은 거짓, 다른 구성원이 들어오면 참이고 나가도 참으로 남음, [시작] 대기 알림 기억은 서버 하나 안에', async () => {
  const room = await featureRoom('혼자 쓰는 방', []);
  assert.equal((await snap(room.id, T.plan)).room.othersEver, false, '처음부터 혼자');
  const shared = await featureRoom('같이 쓰는 방', ['design']);
  assert.equal((await snap(shared.id, T.plan)).room.othersEver, true, '다른 구성원');
  assert.equal((await snap(shared.id, T.design)).room.othersEver, true, '남이 만든 방');
  // 다른 구성원이 나가도(지금은 나 혼자) 있었던 적은 남아요(들어옴·나감 기록의 글쓴이)
  const left = await featureRoom('나간 사람이 있는 방', ['back']);
  await call('POST', `/api/rooms/${left.id}/leave`, {}, T.back);
  const after = await snap(left.id, T.plan);
  assert.deepEqual([after.members.filter((m) => !m.disabled).length, after.room.othersEver], [1, true]);
  // 알림 기억(startPushed)은 모듈 전역이 아니라 createRoomServer 안에 있어요(서버를 여럿 띄워도 섞이지 않게)
  const src = (await import('node:fs')).readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  const factory = src.indexOf('export function createRoomServer(');
  assert.ok(factory > 0 && src.indexOf('const startPushed = new Map()') > factory, '서버 안에 둠');
});

test('[시작] 대기 폰 알림은 도착의 뜻(arrival)마다 한 번(3a-2 3차): 상태 바꾸기·제목 고치기로는 되풀이하지 않고 뜻이 바뀌면 알림, 담당이 바뀐 때(ownerAt)를 할 일에 실어요', async () => {
  const room = await featureRoom('도착의 뜻 방');
  const design = stageId(room, '디자인');
  const [task] = (await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: design, title: '시안 정리' }] }, T.design)).tasks;
  assert.equal(task.ownerAt, task.createdAt, '처음에는 만든 때');
  const app = await ws(T.design);
  const phone = await ws(T.design);
  const notified = () => phone.events.filter((e) => e.type === 'notify' && e.kind === 'flow_start').length;
  const send = async (arrival) => { app.send(JSON.stringify({ type: 'flow_status', roomId: room.id, flow: 'start_wait', taskId: task.id, ...(arrival ? { arrival } : {}) })); await wait(1100); };
  await send('n1:1');
  assert.equal(notified(), 1);
  // 내 Mac 이 상태를 바꾸고(판이 오름) 다시 [시작] 대기가 돼도 같은 뜻이면 알리지 않음
  const started = await call('PATCH', `/api/rooms/${room.id}/tasks/${task.id}`, { status: 'doing', expectedRevision: task.revision }, T.design);
  await call('PATCH', `/api/rooms/${room.id}/tasks/${task.id}`, { status: 'todo', expectedRevision: started.tasks.find((t) => t.id === task.id).revision }, T.design);
  app.send(JSON.stringify({ type: 'flow_status', roomId: room.id, flow: 'working', taskId: task.id }));
  await wait(1100);
  await send('n1:1');
  assert.equal(notified(), 1, '같은 뜻');
  await send('a42');
  assert.equal(notified(), 2, '뜻이 바뀐 새 도착(두 번째 답 등)');
  // 담당이 바뀌면 그 순간을 적어요(트리거): 고치는 길마다 따로 적지 않고, updated_at 을 바꾸지 않는 UPDATE 여도 옛 시각이 아님(4차)
  const before = Date.now();
  srv.db.prepare('UPDATE tasks SET owner_id = ? WHERE id = ?').run(ID.plan, task.id);
  const at = srv.db.prepare('SELECT owner_at, updated_at FROM tasks WHERE id = ?').get(task.id);
  assert.match(at.owner_at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/, 'updateTask 의 now() 와 같은 꼴(ISO·밀리초·Z)');
  assert.match(at.updated_at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  assert.ok(Date.parse(at.owner_at) >= before - 1000 && Date.parse(at.owner_at) <= Date.now() + 1000, '그 순간');
  assert.notEqual(at.owner_at, at.updated_at, 'updated_at 에 기대지 않음');
  srv.db.prepare('UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?').run('todo', '2030-01-02T00:00:00.000Z', task.id);
  assert.equal(srv.db.prepare('SELECT owner_at FROM tasks WHERE id = ?').get(task.id).owner_at, at.owner_at, '담당이 바뀐 때만');
  for (const x of [app, phone]) x.close();
});

test('[시작] 대기 폰 알림의 arrival 은 믿지 않아요(4차 S2): 꼴이 틀리면 빈 값(할 일마다 한 번), arrival 만 바꿔 되풀이해도 사람마다 한 시간 상한, 한 사람이 기록을 채워도 남의 기록은 남음', async () => {
  const room = await featureRoom('푸시 상한 방');
  const design = stageId(room, '디자인');
  const [mine] = (await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: design, title: '시안 정리' }] }, T.design)).tasks;
  const theirs = (await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: design, title: '기획의 일', ownerId: ID.plan }] }, T.plan)).tasks.find((t) => t.ownerId === ID.plan);
  const [app, phone, planApp, planPhone] = [await ws(T.design), await ws(T.design), await ws(T.plan), await ws(T.plan)];
  const pushes = (s) => s.events.filter((e) => e.type === 'notify' && e.kind === 'flow_start').length;
  const send = (s, taskId, arrival) => s.send(JSON.stringify({ type: 'flow_status', roomId: room.id, flow: 'start_wait', taskId, ...(arrival !== undefined ? { arrival } : {}) }));
  try {
    // 다른 사람(기획)의 기록 하나
    send(planApp, theirs.id, 'n2026-12-01T00:00:00.000Z:1');
    await wait();
    assert.equal(pushes(planPhone), 1);
    // 꼴이 틀린 값은 빈 값: 처음 한 번만, 값을 바꿔도 같은 할 일은 다시 알리지 않음
    for (const bad of ['x1', 'n<script>:1', 'a'.repeat(30), 'a12 ', 'r-1', 42]) send(app, mine.id, bad);
    await wait();
    assert.equal(pushes(phone), 1, '꼴이 틀린 값은 할 일마다 한 번');
    // arrival 만 바꿔 되풀이: 사람마다 한 시간에 30번까지
    // (같은 서버의 앞 시험이 이 사람에게 보낸 것도 한 시간 창에 들어 있어 정확한 수 대신 상한과 멈춤을 봐요)
    for (let i = 1; i <= 60; i++) send(app, mine.id, `a${i}`);
    await wait(500);
    const capped = pushes(phone);
    assert.ok(capped > 1 && capped <= 30, `상한 ${capped}`);
    for (let i = 61; i <= 70; i++) send(app, mine.id, `a${i}`);
    await wait(300);
    assert.equal(pushes(phone), capped, '상한에 닿으면 더 보내지 않음');
    // 남의 기록은 밀려나지 않음: 같은 뜻을 다시 보내도 기획에게 다시 알리지 않음
    send(planApp, theirs.id, 'n2026-12-01T00:00:00.000Z:1');
    await wait();
    assert.equal(pushes(planPhone), 1, '남의 "이미 보냄" 기록이 남음');
    // 앱이 실제로 만드는 꼴은 받음(다른 사람은 상한과 따로)
    send(planApp, theirs.id, 'a7');
    send(planApp, theirs.id, 'r1796131422404');
    await wait();
    assert.equal(pushes(planPhone), 3);
  } finally { for (const x of [app, phone, planApp, planPhone]) x.close(); }
});

test('담당 바뀐 시각 트리거(4차): 개발·시험 DB 에 남은 옛 정의(task_owner_at, updated_at 에 기댐)는 지우고, 정의가 다른 새 이름의 트리거도 다시 만들어요', async () => {
  const { openDb } = await import('../src/db.js');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'owner-trigger-'));
  try {
    const file = join(dir, 'rooms.db');
    let db = openDb(file);
    db.exec('DROP TRIGGER IF EXISTS task_owner_at_v2');
    db.exec('CREATE TRIGGER task_owner_at AFTER UPDATE OF owner_id ON tasks WHEN NEW.owner_id IS NOT OLD.owner_id BEGIN UPDATE tasks SET owner_at = NEW.updated_at WHERE id = NEW.id; END');
    db.exec("CREATE TRIGGER task_owner_at_v2 AFTER UPDATE OF owner_id ON tasks BEGIN UPDATE tasks SET owner_at = NEW.updated_at WHERE id = NEW.id; END");
    db.close();
    db = openDb(file);
    const triggers = db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'task_owner_at%'").all();
    assert.deepEqual(triggers.map((t) => t.name), ['task_owner_at_v2'], '옛 이름은 지움');
    assert.match(triggers[0].sql, /strftime\('%Y-%m-%dT%H:%M:%fZ', 'now'\)/, '다른 정의는 다시 만듦');
    assert.doesNotMatch(triggers[0].sql, /NEW\.updated_at/);
    db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

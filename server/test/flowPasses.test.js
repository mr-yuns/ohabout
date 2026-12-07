// "AI가 판단하는 단계"(담당 역할을 정하지 않은 단계)의 "이 단계에서 할 일 없음" 표시(docs/flow-design.md):
// 잠가 올리고 풀어 받기, 권한(구성원·지금 단계·담당 역할 없는 단계), 할 일을 올리면 지워짐, 방을 나가면 지워짐, 내 차례·알림, 예전 DB.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { appClient, fileTransport } from './support/client.js';
import { createRoomServer } from '../src/server.js';
import { advanceState, advanceTurn, stageMode, stageOpen, stageResponders } from '../src/stageRoles.mjs';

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
const pass = (room, stageId, token, extra = {}) => call('POST', `/api/rooms/${room.id}/stage/pass`, { stageId, ...extra }, token);

test('규칙: 응답할 사람은 담당자들, 없으면(담당 역할 없음·그 역할의 구성원 없음) 구성원 모두 = AI가 판단하는 단계. 흐름을 닫는 마지막 단계는 뺌', () => {
  const members = [{ userId: 1, role: '기획' }, { userId: 2, role: '디자인' }, { userId: 3, role: '디자인', disabled: true }];
  assert.equal(stageOpen({ label: '기획 확정' }), true);
  assert.equal(stageOpen({ label: '디자인', roles: [] }), true); // 빈 목록을 저장하면 정하지 않은 것
  assert.deepEqual([stageMode({ label: '디자인' }, members), stageResponders({ label: '디자인' }, members)], ['assigned', [2]]);
  assert.deepEqual([stageMode({ label: '기획 확정' }, members), stageResponders({ label: '기획 확정' }, members)], ['judged', [1, 2]]);
  assert.deepEqual([stageMode({ label: '검증', roles: ['QA'] }, members), stageResponders({ label: '검증', roles: ['QA'] }, members)], ['judged', [1, 2]]); // 그 역할의 구성원이 없음
  assert.equal(stageMode({ label: 'E2E 테스트' }, members, true), 'judged');
  assert.deepEqual([stageMode({ label: '완료' }, members, true), stageResponders({ label: ' Done ' }, members, true)], ['closing', []]);
  assert.equal(stageMode({ label: '완료' }, members, false), 'judged'); // 마지막이 아니면 판단함
});

test('넘기기 조건(advanceState): 끝나지 않은 할 일이 없고, 응답할 사람이 모두 응답했거나 5분이 지났을 때. 다시 들어온 단계는 새로 셈', () => {
  const stages = [{ id: 'a', label: '기술 검토', roles: [] }, { id: 'b', label: '디자인', roles: ['디자인'] }, { id: 'c', label: '완료', roles: [] }];
  const t0 = Date.parse('2026-11-14T00:00:00Z');
  const members = [
    { userId: 1, role: '기획', ai: 'claude', aiStatus: 'online' }, { userId: 2, role: '디자인', ai: 'claude', aiStatus: 'online' },
    { userId: 3, role: '백엔드', ai: 'none', aiStatus: 'offline' }, { userId: 4, role: 'QA', ai: 'claude', aiStatus: 'offline' }, { userId: 5, role: '디자인', ai: 'claude', aiStatus: 'online', disabled: true },
  ];
  const room = (stage = 'a', seq = 3) => ({ stage, stages, stageSeq: seq, stageAt: new Date(t0).toISOString() });
  const at = (o, min = 1) => advanceState({ room: room(), members, tasks: [], passes: [], now: t0 + min * 60e3, ...o });
  const task = (ownerId, status, stageSeq = 3, stageId = 'a') => ({ stageId, ownerId, status, stageSeq });
  const pass = (userId, stageSeq = 3, stageId = 'a') => ({ stageId, userId, stageSeq });
  // 응답한 사람이 없으면 묻지 않음. 한 사람이 응답하면: AI가 켜져 있는 응답할 사람(2)을 5분까지 기다림. AI를 쓰지 않는 3, 앱이 꺼진 4, 중지된 5는 기다리지 않음
  assert.deepEqual([at({}).ready, at({}).waiting], [false, []]);
  assert.deepEqual([at({ passes: [pass(1)] }).waiting, at({ passes: [pass(1)] }).until], [[2], t0 + 5 * 60e3]);
  // 제안을 확인하는 중(plan_review)인 응답할 사람은 여는 시간(30분)까지 기다림(그 사람의 일이 빠진 채 넘어가지 않게). 그 뒤에는 묻되 누구를 기다렸는지 알림
  const reviewing = (min) => advanceState({ room: room(), members: members.map((m) => (m.userId === 2 ? { ...m, flow: 'plan_review' } : m)), tasks: [], passes: [pass(1)], now: t0 + min * 60e3 });
  assert.deepEqual([reviewing(6).ready, reviewing(6).waiting, reviewing(6).until, reviewing(29).ready], [false, [2], t0 + 30 * 60e3, false]);
  assert.deepEqual([reviewing(31).ready, reviewing(31).reviewing, reviewing(31).askIds, reviewing(31).since], [true, [2], [1], t0 + 30 * 60e3]);
  // 담당자가 둘인 단계(역할이 다른 두 담당자)도 같음: 한 사람이 끝냈어도 다른 담당자가 제안을 확인하는 중이면 30분까지 기다림
  const twoRoles = stages.map((s) => (s.id === 'b' ? { ...s, roles: ['디자인', '기획'] } : s));
  const pair = members.map((m) => (m.userId === 2 ? { ...m, flow: 'plan_review' } : m));
  const duo = (min, ms = pair) => advanceState({ room: { ...room('b'), stages: twoRoles }, members: ms, tasks: [task(1, 'done', 3, 'b')], passes: [], now: t0 + min * 60e3 });
  assert.deepEqual([duo(6).ready, duo(6).waiting, duo(31).ready, duo(31).reviewing], [false, [2], true, [2]]);
  // 같은 역할 둘(맡기): 먼저 할 일을 올린 사람이 맡아, 다른 사람은 제안을 확인하는 중이어도 기다리지 않음
  const same = pair.map((m) => (m.userId === 1 ? { ...m, role: '디자인' } : m));
  assert.deepEqual([duo(1, same).ready, duo(1, same).waiting, duo(1, same).askIds], [true, [], [1]]);
  // "내 AI 참여"를 끄거나 아직 정하지 않은 사람은 AI로 응답할 사람이 아니라 기다리지 않음
  for (const flowAuto of ['off', 'unset']) assert.equal(at({ passes: [pass(1)], members: members.map((m) => (m.userId === 2 ? { ...m, flowAuto } : m)) }).ready, true, flowAuto);
  assert.deepEqual(at({ passes: [pass(1)], members: members.map((m) => (m.userId === 2 ? { ...m, flowAuto: 'on' } : m)) }).waiting, [2]);
  const all = at({ passes: [pass(1), pass(2)] });
  assert.deepEqual([all.ready, all.empty, all.askIds, all.to.label], [true, true, [1, 2], '디자인']);
  // 끝낸 할 일이 있으면 그 일을 맡았던 사람에게만
  const done = at({ tasks: [task(1, 'done')], passes: [pass(2)] });
  assert.deepEqual([done.ready, done.empty, done.askIds], [true, false, [1]]);
  assert.equal(at({ tasks: [task(1, 'done'), task(2, 'todo')] }).ready, false); // 끝나지 않은 할 일
  assert.equal(at({ tasks: [task(1, 'done'), task(5, 'doing')], passes: [pass(2)] }).ready, true); // 중지된 계정의 할 일은 막지 않음
  // 5분이 지나면 응답 없는 사람을 기다리지 않고 응답한 사람에게 물음. 일하는 중인 사람은 계속 기다림
  assert.deepEqual([at({ passes: [pass(1)] }, 6).ready, at({ passes: [pass(1)] }, 6).askIds], [true, [1]]);
  const busy = (flow) => members.map((m) => (m.userId === 2 ? { ...m, flow } : m));
  for (const flow of ['planning', 'working', 'result_review']) assert.deepEqual([at({ passes: [pass(1)], members: busy(flow) }, 60).ready, at({ passes: [pass(1)], members: busy(flow) }, 60).waiting], [false, [2]], flow);
  // 제안 확인 대기(plan_review)는 30분까지만 기다림(사람이 자리를 비웠을 수 있음)
  assert.deepEqual([at({ passes: [pass(1)], members: busy('plan_review') }, 1).waiting, at({ passes: [pass(1)], members: busy('plan_review') }, 6).ready, at({ passes: [pass(1)], members: busy('plan_review') }, 31).ready], [[2], false, true]);
  // 흐름을 지원하지 않는 앱(예전 앱)을 쓰는 사람은 AI가 켜져 있어도 기다리지 않음
  const oldApp = members.map((m) => (m.userId === 2 ? { ...m, flowApp: false } : m));
  assert.deepEqual([at({ passes: [pass(1)], members: oldApp }).ready, at({ passes: [pass(1)], members: oldApp }).askIds], [true, [1]]);
  // 응답한 사람이 없을 때 넘길 권한을 구성원 모두에게 여는 조건(다른 응답자를 기다리는 5분과는 따로):
  //  - 접속해 있는 응답할 사람이 있으면 30분 뒤, 아무도 접속해 있지 않으면(앱 꺼짐·예전 앱) 5분 뒤
  //  - 응답할 사람이 흐름을 타고 있으면(제안 확인 대기 포함) 열지 않음
  assert.deepEqual([at({}, 6).open, at({}, 6).opening, at({}, 6).until, at({}, 29).open, at({}, 31).open], [false, true, t0 + 30 * 60e3, false, true]);
  const away = members.map((m) => ({ ...m, online: false }));
  assert.deepEqual([at({ members: away }, 4).open, at({ members: away }, 4).until, at({ members: away }, 6).open, at({ members: away }, 6).ready, at({ members: away }, 6).askIds], [false, t0 + 5 * 60e3, true, false, [1, 2, 3, 4]]);
  const oldApps = members.map((m) => ({ ...m, flowApp: false }));
  assert.equal(at({ members: oldApps }, 6).open, true); // 모두 예전 앱
  const guided = advanceState({ room: { ...room('b'), guide: true }, members: away, tasks: [], passes: [], now: t0 + 6 * 60e3 });
  // 첫 단계는 열리기는 하지만 스스로 묻지 않음(막 만든 방은 아직 설정 중일 수 있음. 진행 줄의 [넘기기]만)
  assert.deepEqual((({ ready, open }) => [ready, open])(advanceState({ room: { ...room(), guide: true }, members: away, tasks: [], passes: [], now: t0 + 6 * 60e3 })), [false, true]);
  assert.deepEqual([guided.ready, guided.unanswered, guided.empty, guided.since], [true, true, true, t0 + 5 * 60e3]); // 스스로 묻는 것은 기획이 있는 방뿐
  assert.equal(advanceState({ room: { ...room('b'), guide: true }, members: away, tasks: [task(3, 'todo', 3, 'b')], passes: [], now: t0 + 6 * 60e3 }).ready, false); // 끝나지 않은 할 일이 있으면 묻지 않음
  // 담당 단계의 담당자(2)가 제안을 확인하지 않은 채(plan_review) 5분·30분·몇 시간이 지나도 다른 구성원에게 열지 않음
  for (const flow of ['planning', 'plan_review', 'working', 'result_review']) {
    for (const min of [6, 31, 600]) {
      const st = advanceState({ room: { ...room('b'), guide: true }, members: busy(flow), tasks: [], passes: [], now: t0 + min * 60e3 });
      assert.deepEqual([st.ready, st.open, st.waiting, st.until], [false, false, [2], 0], `${flow} ${min}분`);
    }
  }
  // 담당자가 접속해 있지만 아무것도 하지 않으면 30분 뒤, 담당자의 앱이 꺼져 있으면 5분 뒤에 열림. 묻는 순서는 담당자 먼저
  const bRoom = { ...room('b'), guide: true };
  assert.deepEqual([6, 31].map((min) => advanceState({ room: bRoom, members, tasks: [], passes: [], now: t0 + min * 60e3 }).open), [false, true]);
  assert.deepEqual(advanceState({ room: bRoom, members, tasks: [], passes: [], now: t0 + 31 * 60e3 }).askIds, [2, 1, 3, 4]);
  assert.deepEqual([4, 6].map((min) => advanceState({ room: bRoom, members: members.map((m) => (m.userId === 2 ? { ...m, online: false } : m)), tasks: [], passes: [], now: t0 + min * 60e3 }).open), [false, true]);
  // 물을 수 있는 사람이 모두 꺼져 있거나 예전 앱이면(창을 띄울 곳이 없음) 구성원 누구나 넘길 수 있게 엶
  assert.deepEqual([at({ passes: [pass(1), pass(2)] }).open, at({ passes: [pass(1), pass(2)], members: away }).open, at({ passes: [pass(1), pass(2)], members: oldApps }).open], [false, true, true]);
  // 손으로 "할 일 없음"을 표시한(제안을 거절한) 직후 30초는 미룸
  const manual = (sec) => advanceState({ room: room(), members, tasks: [], passes: [{ ...pass(1), byAi: false, createdAt: new Date(t0 + 60e3).toISOString() }, { ...pass(2), byAi: true }], now: t0 + 60e3 + sec * 1e3 });
  assert.deepEqual([manual(10).ready, manual(10).until, manual(31).ready], [false, t0 + 90e3, true]);
  // 누구에게 물을 차례인지: 마지막으로 할 일을 끝낸 사람부터, 2분 안에 답하지 않으면 다음 사람. 앱이 꺼졌거나 예전 앱인 사람은 건너뜀
  const two = at({ tasks: [{ ...task(1, 'done'), doneAt: new Date(t0 + 10e3).toISOString() }, { ...task(2, 'done'), doneAt: new Date(t0 + 30e3).toISOString() }] });
  assert.deepEqual([two.askIds, two.since], [[2, 1], t0 + 30e3]);
  const turn = (sec, who = members) => advanceTurn(two, { members: who, now: t0 + 30e3 + sec * 1e3 });
  // 한 바퀴만 돎: 물을 사람 수만큼 돌면 창은 더 띄우지 않음(over)
  assert.deepEqual([turn(0), turn(119).asker, turn(121).asker, turn(241)], [{ asker: 2, until: t0 + 150e3, over: false }, 2, 1, { asker: null, until: 0, over: true }]);
  assert.deepEqual(turn(0, members.map((m) => (m.userId === 2 ? { ...m, online: false } : m))), { asker: 1, until: t0 + 150e3, over: false });
  assert.equal(turn(0, members.map((m) => (m.userId === 2 ? { ...m, flowApp: false } : m))).asker, 1);
  assert.deepEqual(turn(0, away), { asker: null, until: 0, over: true }); // 접속해 있는 사람이 없으면 아무에게도 띄우지 않음
  assert.deepEqual(advanceTurn(at({}), { members }), { asker: null, until: 0, over: false });
  // 다시 들어온 단계: 예전 방문의 표시·끝낸 할 일은 세지 않음
  assert.equal(at({ passes: [pass(1, 2), pass(2, 2)], tasks: [task(1, 'done', 2)] }).ready, false);
  assert.deepEqual(at({ passes: [pass(1), pass(2)], tasks: [task(1, 'done', 2)] }).empty, true);
  // 담당 단계: 담당자(2)만 응답할 사람이고 넘길 수 있음. 마지막 단계는 넘기지 않음
  const b = (o) => advanceState({ room: room('b'), members, tasks: [], passes: [], now: t0 + 60e3, ...o });
  assert.deepEqual([b({}).ready, b({}).opening], [false, true]);
  assert.deepEqual(b({ passes: [pass(2, 3, 'b')] }).askIds, [2]);
  assert.deepEqual(b({ tasks: [task(2, 'done', 3, 'b')] }).askIds, [2]);
  assert.equal(advanceState({ room: room('c'), members, tasks: [], passes: [pass(1, 3, 'c')], now: t0 }).ready, false);
});

test('할 일 없음 표시: 이유를 잠가 올리고 풀어 받음. 방 응답·이벤트에 실리고 서버에는 평문이 없음', async () => {
  const room = await freeRoom('표시 방');
  const [review] = room.stages;
  assert.deepEqual(room.stages.map((s) => s.roles), [[], [], [], [], ['백엔드'], []]); // 이름이 기본 표에 있는 단계(BE 작업)만 기본 담당 역할이 붙음
  const sock = await ws(T.plan, room.id);
  const r = await pass(room, review.id, T.design, { note: '  검토할 화면이 아직\n없어요  ', byAi: true });
  assert.equal(r.status, 200);
  const { createdAt, ...one } = r.passes[0];
  assert.deepEqual(one, { roomId: room.id, stageId: review.id, stageSeq: 1, userId: ID.design, userName: '박디자인', byAi: true, note: '검토할 화면이 아직 없어요' });
  assert.ok(createdAt);
  // 서버에 남은 값과 서버가 보낸 값(앱이 풀기 전)에는 이유가 없음
  const rows = srv.db.prepare('SELECT * FROM stage_passes WHERE room_id = ?').all(room.id);
  const rawSnap = await rawCall('GET', `/api/rooms/${room.id}`, null, T.back);
  await wait();
  const ev = sock.events.filter((e) => e.event === 'passes.changed');
  assert.equal(ev.length, 1);
  for (const text of [JSON.stringify(rows), JSON.stringify(rawSnap.passes), JSON.stringify(ev)]) assert.equal(text.includes('검토할'), false);
  assert.ok(/^v1\./.test(rows[0].body));
  // 다른 구성원이 방을 읽거나 이벤트를 풀면 보임
  assert.deepEqual((await snap(room.id, T.back)).passes.map((p) => [p.userId, p.note, p.byAi]), [[ID.design, '검토할 화면이 아직 없어요', true]]);
  assert.equal(call.content(T.plan).openEvent(ev[0]).data[0].note, '검토할 화면이 아직 없어요');
  // 다시 표시하면 그 사람의 표시 하나가 바뀜(손으로 한 표시는 byAi 가 아님). 이유는 200자
  await pass(room, review.id, T.design, { note: '가'.repeat(300) });
  const again = (await snap(room.id, T.plan)).passes;
  assert.deepEqual([again.length, again[0].byAi, again[0].note.length], [1, false, 200]);
  // 잠그지 않은 값, 지난 열쇠 번호는 받지 않음
  assert.equal((await rawCall('POST', `/api/rooms/${room.id}/stage/pass`, { stageId: review.id, body: '평문 이유', keyVersion: 1 }, T.back)).error.code, 'not_sealed');
  assert.equal((await rawCall('POST', `/api/rooms/${room.id}/stage/pass`, { stageId: review.id, body: rows[0].body, keyVersion: 99 }, T.back)).error.code, 'key_stale');
  // 다른 사람의 표시와 잠긴 값을 맞바꾸면(서버가 바꿔치기) 앱이 열지 않음
  await pass(room, review.id, T.back, { note: '백엔드의 이유' });
  const backBody = srv.db.prepare('SELECT body FROM stage_passes WHERE room_id = ? AND user_id = ?').get(room.id, ID.back).body;
  srv.db.prepare('UPDATE stage_passes SET body = ? WHERE room_id = ? AND user_id = ?').run(backBody, room.id, ID.design);
  const swapped = (await snap(room.id, T.plan)).passes.find((p) => p.userId === ID.design);
  assert.deepEqual([swapped.note, swapped.locked], ['', 'failed']);
  sock.close();
});

test('표시의 권한: 방 구성원이, 지금 단계에(담당 역할을 정한 단계에도). 이번 방문에서 올린 내 할 일이 있으면 안 됨', async () => {
  const room = await freeRoom('권한 방', [{ label: '기획 검토' }, { label: '디자인', roles: ['디자인'] }, { label: '완료' }]);
  const [review, design] = room.stages;
  assert.ok([403, 404].includes((await pass(room, review.id, T.out)).status)); // 비공개 방의 비구성원
  assert.equal((await pass(room, design.id, T.plan)).error.code, 'stage_changed'); // 지금 단계가 아님
  assert.equal((await pass(room, 'nope', T.plan)).error.code, 'stage_changed');
  assert.equal((await pass(room, undefined, T.plan)).error.code, 'stage_changed');
  // 내 할 일이 있으면 "할 일 없음"을 남길 수 없음. '안 함'으로 바꾸면 됨
  const [task] = (await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: review.id, title: '검토 의견 쓰기' }] }, T.plan)).tasks;
  assert.equal((await pass(room, review.id, T.plan)).error.code, 'has_tasks');
  await call('PATCH', `/api/rooms/${room.id}/tasks/${task.id}`, { status: 'dropped' }, T.plan);
  assert.equal((await pass(room, review.id, T.plan)).status, 200);
  // 담당 역할이 정해진 단계에도 남길 수 있음(담당자의 AI가 할 일을 못 찾았을 때). 지난 단계의 표시는 기록으로 남고, 방문 번호가 함께 옴
  await call('POST', `/api/rooms/${room.id}/stage/advance`, { from: review.id }, T.plan);
  assert.equal((await pass(room, design.id, T.design)).status, 200);
  assert.deepEqual((await snap(room.id, T.plan)).passes.map((p) => [p.stageId, p.stageSeq]), [[review.id, 1], [design.id, 2]]);
  assert.deepEqual([(await snap(room.id, T.plan)).room.stageSeq, typeof (await snap(room.id, T.plan)).room.stageAt], [2, 'string']);
  // 기능 개발 방이 아니거나 보관된 방
  const talk = await call('POST', '/api/rooms', { title: '자유 논의', kind: 'discussion', visibility: 'private' }, T.plan);
  await call('POST', `/api/rooms/${talk.room.id}/join`, { role: '기획', ai: 'claude' }, T.plan);
  assert.equal((await call('POST', `/api/rooms/${talk.room.id}/stage/pass`, { stageId: 'x' }, T.plan)).error.code, 'no_stages');
  await call('PATCH', `/api/rooms/${room.id}`, { stage: review.id }, T.plan);
  await call('PATCH', `/api/rooms/${room.id}`, { archived: true }, T.plan);
  assert.equal((await pass(room, review.id, T.design)).error.code, 'archived');
  assert.equal((await call('POST', `/api/rooms/${room.id}/stage/pass/cancel`, { stageId: review.id }, T.plan)).error.code, 'archived');
});

test('역할을 바꾸면 이전 역할의 할 일 없음 표시를 새 판단에 재사용하지 않음', async () => {
  const room = await freeRoom('역할 변경 판정', [{ label: '기술 검토' }, { label: '완료' }]);
  const [review] = room.stages;
  const before = await snap(room.id, T.plan);
  assert.equal((await pass(room, review.id, T.plan, { note: '기존 역할에서는 할 일이 없음' })).status, 200);
  assert.equal((await snap(room.id, T.plan)).passes.length, 1);

  const changed = await call('POST', `/api/rooms/${room.id}/join`, { role: '백엔드', ai: 'claude' }, T.plan);
  assert.equal(changed.status, 200);
  const after = await snap(room.id, T.plan);
  assert.equal(after.passes.length, 0);
  assert.equal(after.room.planRevision, before.room.planRevision + 1);
});

test('표시가 지워질 때: 내가 취소하거나, 그 단계에 할 일을 올리거나, 방을 나가면', async () => {
  const room = await freeRoom('지워지는 방');
  const [review, tech] = room.stages;
  for (const k of ['plan', 'design', 'back']) assert.equal((await pass(room, review.id, T[k], { note: `${k} 없음` })).status, 200);
  const who = async () => (await snap(room.id, T.plan)).passes.map((p) => p.userId).sort();
  assert.deepEqual(await who(), [ID.plan, ID.design, ID.back].sort());
  const sock = await ws(T.plan, room.id);
  // 취소: 내 것만. 없는 것을 취소해도 그대로
  assert.deepEqual((await call('POST', `/api/rooms/${room.id}/stage/pass/cancel`, { stageId: review.id }, T.back)).passes.map((p) => p.userId).sort(), [ID.plan, ID.design].sort());
  assert.equal((await call('POST', `/api/rooms/${room.id}/stage/pass/cancel`, { stageId: review.id }, T.back)).status, 200);
  // 다른 단계에 올린 할 일은 표시를 지우지 않고, 그 단계에 올리면 지워짐
  await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: tech.id, title: '다음 단계의 일' }] }, T.design);
  assert.deepEqual(await who(), [ID.plan, ID.design].sort());
  await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: review.id, title: '검토 의견 쓰기' }] }, T.design);
  assert.deepEqual(await who(), [ID.plan]);
  await wait();
  assert.equal(sock.events.filter((e) => e.event === 'passes.changed').length, 2);
  // 방을 나가면 그 사람의 표시가 지워짐
  await pass(room, review.id, T.back);
  assert.equal((await call('POST', `/api/rooms/${room.id}/leave`, {}, T.back)).status, 200);
  assert.deepEqual(await who(), [ID.plan]);
  sock.close();
});

test('내 차례와 알림: AI가 판단하는 단계는 아직 응답하지 않았거나 끝나지 않은 내 할 일이 있는 구성원의 차례', async () => {
  const room = await freeRoom('판단 차례 방', [{ label: '기획 검토' }, { label: '기획 확정' }, { label: '완료' }]);
  const [review, fix, end] = room.stages;
  const mine = async (k) => (await call('GET', '/api/my-turn', null, T[k])).stages.filter((s) => s.roomId === room.id).map((s) => [s.stageLabel, s.judged, s.myOpenTasks]);
  for (const k of ['plan', 'design', 'back']) assert.deepEqual(await mine(k), [['기획 검토', true, 0]]);
  assert.deepEqual(await mine('out'), []);
  // 할 일 없음으로 응답하면 빠지고, 할 일을 올린 사람은 끝낼 때까지 남음
  await pass(room, review.id, T.design);
  assert.deepEqual(await mine('design'), []);
  const [task] = (await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: review.id, title: '기획 검토 의견' }] }, T.plan)).tasks;
  assert.deepEqual(await mine('plan'), [['기획 검토', true, 1]]);
  await call('PATCH', `/api/rooms/${room.id}/tasks/${task.id}`, { status: 'done' }, T.plan);
  assert.deepEqual(await mine('plan'), []);
  assert.deepEqual(await mine('back'), [['기획 검토', true, 0]]); // 아직 응답하지 않음
  // 단계가 넘어가면 응답할 사람에게 "내 차례" 알림: 판단하는 단계는 그 방에서 AI를 쓰는 구성원에게만(넘긴 사람은 빼고)
  await call('POST', `/api/rooms/${room.id}/join`, { role: '디자인', ai: 'claude' }, T.design);
  const socks = { design: await ws(T.design), back: await ws(T.back), plan: await ws(T.plan) };
  assert.equal((await call('POST', `/api/rooms/${room.id}/stage/advance`, { from: review.id }, T.plan)).room.stage, fix.id); // 구성원 누구나 넘길 수 있음
  await wait();
  const turns = (k) => socks[k].events.filter((e) => e.type === 'notify' && e.kind === 'turn').map((e) => e.stageLabel);
  assert.deepEqual([turns('design'), turns('back'), turns('plan')], [['기획 확정'], [], []]);
  for (const k of ['plan', 'design', 'back']) assert.deepEqual(await mine(k), [['기획 확정', true, 0]]);
  // 흐름을 닫는 이름의 마지막 단계("완료")는 누구의 차례도 아니고 알리지도 않음
  await call('POST', `/api/rooms/${room.id}/stage/advance`, { from: fix.id }, T.design);
  await wait();
  assert.equal((await snap(room.id, T.plan)).room.stage, end.id);
  for (const k of ['plan', 'design', 'back']) assert.deepEqual(await mine(k), []);
  assert.deepEqual([turns('design'), turns('back'), turns('plan')], [['기획 확정'], [], []]);
  for (const s of Object.values(socks)) s.close();
});

test('예전 DB: 표시 표가 없는 DB 를 열면 표가 생기고 방 응답에 빈 목록이 실림', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'room-pass-'));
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
  const made = await call('POST', '/api/rooms', { title: '옛 방', kind: 'feature', visibility: 'private', stages: [{ label: '기술 검토' }, { label: '완료' }] }, token, at);
  await call('POST', `/api/rooms/${made.room.id}/join`, { role: '기획', ai: 'claude' }, token, at);
  const rid = made.room.id;
  await s.close();
  try { s.db.close(); } catch {}
  const old = new DatabaseSync(path);
  old.exec('DROP TABLE stage_passes');
  old.close();
  s = await open();
  at = `http://127.0.0.1:${s.server.address().port}`;
  token = (await call('POST', '/api/login', { email: 'old@example.com', password: 'password-test-1' }, null, at)).token;
  assert.deepEqual((await call('GET', `/api/rooms/${rid}`, null, token, at)).passes, []);
  const r = await call('POST', `/api/rooms/${rid}/stage/pass`, { stageId: made.room.stages[0].id, note: '옛 방의 표시' }, token, at);
  assert.deepEqual(r.passes.map((p) => p.note), ['옛 방의 표시']);
  await s.close();
});

test('작업 흐름은 방마다 켬: 새 기능 개발 방은 켜진 채로, 끈 방은 내 차례·알림이 없고 손으로는 쓸 수 있음. 켜면 안내 한 줄과 새 방문', async () => {
  const on = await freeRoom('켠 방');
  assert.deepEqual([(await snap(on.id, T.plan)).room.flow, (await snap(on.id, T.plan)).room.stageSeq], [true, 1]);
  const made = await call('POST', '/api/rooms', { title: '끈 방', kind: 'feature', visibility: 'private', flow: false, stages: [{ label: '기획 검토' }, { label: '기획 확정' }, { label: '완료' }] }, T.plan);
  const id = made.room.id;
  await call('POST', `/api/rooms/${id}/join`, { role: '기획', ai: 'claude' }, T.plan);
  await call('POST', `/api/rooms/${id}/members`, { userId: ID.design, role: '디자인' }, T.plan);
  await call('POST', `/api/rooms/${id}/join`, { role: '디자인', ai: 'claude' }, T.design);
  assert.equal(made.room.flow, false);
  assert.equal((await call('POST', '/api/rooms', { title: '값이 틀린 방', kind: 'feature', visibility: 'private', flow: 'yes' }, T.plan)).error.code, 'bad_flow');
  const turn = async (k) => { const r = await call('GET', '/api/my-turn', null, T[k]); return [r.stages.filter((x) => x.roomId === id).length, r.advances.filter((x) => x.roomId === id && !x.pending).length]; };
  assert.deepEqual([await turn('plan'), await turn('design')], [[0, 0], [0, 0]]);
  // 꺼진 방에서도 손으로 할 일을 적고, 표시하고, 넘길 수 있음. 알림은 가지 않음
  const sock = await ws(T.design);
  const [first, second] = made.room.stages;
  const [t] = (await call('POST', `/api/rooms/${id}/tasks`, { items: [{ stageId: first.id, title: '손으로 한 검토' }] }, T.plan)).tasks;
  await call('PATCH', `/api/rooms/${id}/tasks/${t.id}`, { status: 'done' }, T.plan);
  assert.equal((await call('POST', `/api/rooms/${id}/stage/advance`, { from: first.id }, T.plan)).room.stage, second.id);
  await wait();
  assert.equal(sock.events.filter((e) => e.type === 'notify' && e.kind === 'turn').length, 0);
  assert.deepEqual(await turn('design'), [0, 0]);
  // 켜기: 방 구성원이면 누구나. 방에 안내 한 줄이 남음
  const before = (await snap(id, T.plan)).room;
  assert.equal((await call('PATCH', `/api/rooms/${id}`, { flow: 'on' }, T.design)).error.code, 'bad_flow');
  const turned = await call('PATCH', `/api/rooms/${id}`, { flow: true }, T.design);
  assert.deepEqual([turned.room.flow, turned.room.stageSeq, turned.room.stageAt > before.stageAt], [true, before.stageSeq, true]); // 기다리는 시간만 지금부터 다시 셈
  const note = (await snap(id, T.plan)).messages.at(-1);
  assert.deepEqual([note.kind, note.body, note.meta.event, note.meta.on, note.authorId], ['system', '작업 흐름을 켰어요.', 'flow', true, ID.design]);
  assert.deepEqual([await turn('plan'), await turn('design')], [[1, 0], [1, 0]]);
  assert.equal((await call('GET', '/api/rooms', null, T.plan)).rooms.find((r) => r.id === id).flow, true);
  // 끄면 다시 조용해짐
  await call('PATCH', `/api/rooms/${id}`, { flow: false }, T.plan);
  assert.deepEqual(await turn('plan'), [0, 0]);
  sock.close();
});

test('다시 들어온 단계는 새로 시작: 예전 표시·예전 할 일은 응답으로 세지 않고, 이번 방문의 할 일에만 번호가 붙음', async () => {
  const room = await freeRoom('되돌린 방', [{ label: '기획 검토' }, { label: '기술 검토' }, { label: '완료' }]);
  const [review, tech] = room.stages;
  const mine = async (k) => (await call('GET', '/api/my-turn', null, T[k])).stages.filter((s) => s.roomId === room.id).length;
  const [t] = (await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: review.id, title: '첫 방문의 일' }, { stageId: tech.id, title: '미리 적은 뒤 단계의 일' }] }, T.plan)).tasks;
  assert.deepEqual((await snap(room.id, T.plan)).tasks.map((x) => x.stageSeq), [1, 0]); // 지금 단계에 올린 것만 이번 방문
  await call('PATCH', `/api/rooms/${room.id}/tasks/${t.id}`, { status: 'done' }, T.plan);
  await pass(room, review.id, T.design);
  assert.deepEqual([await mine('plan'), await mine('design')], [0, 0]);
  await call('POST', `/api/rooms/${room.id}/stage/advance`, { from: review.id, force: true }, T.plan);
  await call('PATCH', `/api/rooms/${room.id}`, { stage: review.id }, T.plan); // 앞 단계로 되돌림
  const back = await snap(room.id, T.plan);
  assert.equal(back.room.stageSeq, 3);
  assert.deepEqual([await mine('plan'), await mine('design')], [1, 1], '예전 응답은 세지 않아 다시 내 차례');
  // 예전에 끝낸 할 일이 있어도 다시 "할 일 없음"을 표시할 수 있고, 표시에는 이번 방문 번호가 붙음
  const again = await pass(room, review.id, T.plan);
  assert.equal(again.status, 200);
  assert.deepEqual(again.passes.map((p) => [p.userId, p.stageSeq]).sort(), [[ID.plan, 3], [ID.design, 1]].sort());
  assert.equal(await mine('plan'), 0);
});

test('넘길 차례(my-turn 의 advances)·알림 줄이기·중지된 계정의 할 일·기다리는 질문은 내가 올린 것만', async () => {
  const room = await freeRoom('넘길 방', [{ label: '기획 검토' }, { label: '디자인', roles: ['디자인'] }, { label: '검증', roles: ['QA'] }, { label: '완료' }]);
  const [review, design, verify] = room.stages;
  for (const k of ['design', 'back']) await call('POST', `/api/rooms/${room.id}/join`, { role: k === 'design' ? '디자인' : '백엔드', ai: 'claude' }, T[k]);
  const advNow = async (k) => (await call('GET', '/api/my-turn', null, T[k])).advances.filter((x) => x.roomId === room.id);
  // 방을 만든 직후 2분 동안은 첫 단계의 넘길 차례를 알리지 않음(다른 구성원이 들어와 설정할 시간). 그 뒤에는 알림
  await call('POST', `/api/rooms/${room.id}/stage/pass`, { stageId: review.id, byAi: true }, T.plan);
  assert.deepEqual((await advNow('plan')).map((x) => [!!x.pending, Date.parse(x.until) - Date.now() > 100e3 && Date.parse(x.until) - Date.now() <= 120e3]), [[true, true]]);
  srv.db.prepare('UPDATE rooms SET created_at = ? WHERE id = ?').run(new Date(Date.now() - 3 * 60e3).toISOString(), room.id);
  assert.deepEqual((await advNow('plan')).map((x) => !!x.pending), [false]);
  await call('POST', `/api/rooms/${room.id}/stage/pass/cancel`, { stageId: review.id }, T.plan);
  const adv = async (k) => (await call('GET', '/api/my-turn', null, T[k])).advances.filter((x) => x.roomId === room.id && !x.pending).map((x) => [x.stageLabel, x.nextLabel, x.empty]);
  // 모두 "할 일 없음"(AI가 꺼져 있는 구성원은 기다리지 않음: 시험에서는 아무도 AI 상태를 알리지 않아 모두 offline)
  assert.deepEqual(await adv('plan'), []);
  // 손으로 표시한 직후 30초는 미룸: 그동안은 "기다리는 중"(pending, until)으로만 실림
  await pass(room, review.id, T.plan);
  const waitingRow = (await call('GET', '/api/my-turn', null, T.plan)).advances.find((x) => x.roomId === room.id);
  assert.deepEqual([waitingRow.pending, typeof waitingRow.until, await adv('plan')], [true, 'string', []]);
  await pass(room, review.id, T.plan, { byAi: true });
  // 물을 수 있는 사람(김기획)이 접속해 있지 않으면 창을 띄울 곳이 없으니 구성원 모두의 "넘길 차례"
  assert.deepEqual([await adv('plan'), await adv('design')], [[['기획 검토', '디자인', true]], [['기획 검토', '디자인', true]]]);
  // 김기획이 새 앱으로 접속하면 응답한 사람에게만
  const planApp = await ws(T.plan);
  planApp.send(JSON.stringify({ type: 'flow_capable' }));
  await wait();
  assert.deepEqual([await adv('plan'), await adv('design')], [[['기획 검토', '디자인', true]], []]);
  planApp.close();
  await wait();
  // 끝나지 않은 할 일이 있으면 넘길 차례가 아님. 그 사람의 계정이 중지되면 그 할 일은 막지 않음
  const [t] = (await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: review.id, title: '백엔드가 하다 만 일' }] }, T.back)).tasks;
  assert.deepEqual(await adv('plan'), []);
  assert.equal((await call('POST', `/api/rooms/${room.id}/stage/advance`, { from: review.id }, T.plan)).error.code, 'open_tasks');
  assert.equal((await call('POST', `/api/admin/users/${ID.back}`, { status: 'disabled' }, T.admin)).status, 200);
  assert.deepEqual(await adv('plan'), [['기획 검토', '디자인', true]]);
  // 기다리는 질문: 이 방의 질문이면 걸 수 있음(다른 담당자가 같은 것을 이미 물었으면 그 질문의 답을 함께 기다림). 없는 글·질문이 아닌 글은 안 됨
  const mineTask = (await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: design.id, title: '김기획이 미리 적은 일' }] }, T.plan)).tasks.find((x) => x.title === '김기획이 미리 적은 일');
  const theirs = (await call('POST', `/api/rooms/${room.id}/messages`, { kind: 'question', targetUserId: ID.plan, body: '남이 올린 질문' }, T.design)).messages[0];
  const own = (await call('POST', `/api/rooms/${room.id}/messages`, { kind: 'question', targetUserId: ID.design, body: '내가 올린 질문' }, T.plan)).messages[0];
  assert.equal((await call('PATCH', `/api/rooms/${room.id}/tasks/${mineTask.id}`, { status: 'waiting', questionId: theirs.id }, T.plan)).tasks.find((x) => x.id === mineTask.id).questionId, theirs.id);
  assert.equal((await call('PATCH', `/api/rooms/${room.id}/tasks/${mineTask.id}`, { status: 'waiting', questionId: 99999999 }, T.plan)).error.code, 'bad_question');
  assert.equal((await call('PATCH', `/api/rooms/${room.id}/tasks/${mineTask.id}`, { status: 'waiting', questionId: own.id }, T.plan)).tasks.find((x) => x.id === mineTask.id).questionId, own.id);
  // "내 차례" 알림: 담당 단계는 담당자에게만, 알림을 끈 방이면 보내지 않고, 같은 방은 2분 안에 한 번만
  const socks = { design: await ws(T.design), plan: await ws(T.plan) };
  const turns = (k) => socks[k].events.filter((e) => e.type === 'notify' && e.kind === 'turn').map((e) => e.stageLabel);
  await call('POST', `/api/rooms/${room.id}/stage/advance`, { from: review.id }, T.plan);
  await wait();
  assert.deepEqual([turns('design'), turns('plan')], [['디자인'], []]);
  await call('PATCH', `/api/rooms/${room.id}`, { stage: review.id }, T.plan);
  await call('PATCH', `/api/rooms/${room.id}`, { stage: design.id }, T.plan);
  await wait();
  assert.deepEqual(turns('design'), ['디자인', '기획 검토'], '같은 방·같은 단계의 알림은 2분 안에 한 번만(되돌아간 단계는 따로 알림)');
  // 그 역할의 구성원이 없는 단계(검증)는 AI를 쓰는 구성원 모두에게. 알림을 끈 사람은 빼고
  await call('PATCH', `/api/rooms/${room.id}/prefs`, { muted: true }, T.plan);
  await call('POST', `/api/rooms/${room.id}/stage/advance`, { from: design.id, force: true }, T.design);
  await wait();
  assert.deepEqual([turns('plan'), (await snap(room.id, T.plan)).room.stage], [[], verify.id]);
  await call('POST', `/api/admin/users/${ID.back}`, { status: 'active', orgAdmin: false }, T.admin);
  T.back = (await call('POST', '/api/login', { email: 'back@example.com', password: 'password-test-2' })).token; // 중지되며 끊긴 로그인을 다시
  for (const s of Object.values(socks)) s.close();
});

test('예전 DB: 작업 흐름 열이 없던 DB 의 방은 흐름이 꺼진 채로 열리고, 할 일·표시의 방문 번호는 0', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'room-flowoff-'));
  const path = join(dir, 'rooms.db');
  const open = async () => {
    const s = createRoomServer({ dbPath: path, rateLimit: false });
    await new Promise((r) => s.server.listen(0, '127.0.0.1', r));
    return s;
  };
  let s = await open();
  let at = `http://127.0.0.1:${s.server.address().port}`;
  await call('POST', '/api/signup', { email: 'old2@example.com', name: '옛사람', password: 'password-test-1' }, null, at);
  let token = (await call('POST', '/api/login', { email: 'old2@example.com', password: 'password-test-1' }, null, at)).token;
  const made = await call('POST', '/api/rooms', { title: '옛 방', kind: 'feature', visibility: 'private', stages: [{ label: '기술 검토' }, { label: '완료' }] }, token, at);
  const rid = made.room.id;
  await call('POST', `/api/rooms/${rid}/join`, { role: '기획', ai: 'claude' }, token, at);
  await call('POST', `/api/rooms/${rid}/tasks`, { items: [{ stageId: made.room.stages[0].id, title: '예전 할 일' }] }, token, at);
  await s.close();
  try { s.db.close(); } catch {}
  const old = new DatabaseSync(path);
  for (const col of ['flow', 'stage_at', 'stage_seq']) old.exec(`ALTER TABLE rooms DROP COLUMN ${col}`);
  old.exec('ALTER TABLE tasks DROP COLUMN stage_seq');
  old.exec('ALTER TABLE stage_passes DROP COLUMN stage_seq');
  old.close();
  s = await open();
  at = `http://127.0.0.1:${s.server.address().port}`;
  token = (await call('POST', '/api/login', { email: 'old2@example.com', password: 'password-test-1' }, null, at)).token;
  const got = await call('GET', `/api/rooms/${rid}`, null, token, at);
  assert.deepEqual([got.room.flow, got.room.stageSeq, got.room.stageAt, got.tasks.map((t) => [t.title, t.stageSeq])], [false, 0, null, [['예전 할 일', 0]]]);
  const turn = await call('GET', '/api/my-turn', null, token, at);
  assert.deepEqual([turn.stages, turn.advances], [[], []]);
  // 켜면 그때부터 움직임
  assert.equal((await call('PATCH', `/api/rooms/${rid}`, { flow: true }, token, at)).room.flow, true);
  assert.equal((await call('GET', '/api/my-turn', null, token, at)).stages.length, 1); // 끝나지 않은 내 할 일이 있어 내 차례
  await s.close();
});

test('흐름을 지원하지 않는 앱·응답 없는 담당자·다시 연 할 일·방 응답의 서버 시각', async () => {
  const room = await freeRoom('멈추지 않는 방', [{ label: '디자인', roles: ['디자인'] }, { label: '퍼블리싱', roles: ['퍼블리싱'] }, { label: '검증' }, { label: '완료' }]);
  const [design, pub, verify] = room.stages;
  await call('POST', `/api/rooms/${room.id}/join`, { role: '디자인', ai: 'claude' }, T.design);
  // 앱이 흐름을 지원하는지: flow_capable 을 알린 앱만 flowApp 이 참(예전 앱은 AI 상태만 알림)
  const oldApp = await ws(T.design);
  oldApp.send(JSON.stringify({ type: 'ai_status', roomId: room.id, status: 'online' }));
  await wait();
  const who = async () => (await snap(room.id, T.plan)).members.find((m) => m.userId === ID.design);
  assert.deepEqual([(await who()).aiStatus, (await who()).flowApp, (await who()).online], ['online', false, true]);
  const s1 = await snap(room.id, T.plan);
  assert.ok(Math.abs(Date.parse(s1.now) - Date.now()) < 5000 && typeof (await call('GET', '/api/my-turn', null, T.plan)).now === 'string');
  // 담당자(박디자인)가 응답하지 않아도 5분 전에는 담당자만 넘길 수 있음
  assert.equal((await call('POST', `/api/rooms/${room.id}/stage/advance`, { from: design.id }, T.plan)).error.code, 'not_assignee');
  // 5분이 지나도 응답한 담당자가 없으면 구성원 누구나 넘길 수 있음(넘길 차례에도 실림: 기획이 있는 방)
  const past = (min) => srv.db.prepare('UPDATE rooms SET stage_at = ? WHERE id = ?').run(new Date(Date.now() - min * 60e3).toISOString(), room.id);
  past(6);
  const adv = async (k) => (await call('GET', '/api/my-turn', null, T[k])).advances.filter((x) => x.roomId === room.id && !x.pending).map((x) => [x.stageLabel, x.unanswered]);
  assert.deepEqual(await adv('plan'), []); // 기획이 없는 방은 스스로 묻지 않음
  await call('PATCH', `/api/rooms/${room.id}`, { aiGuide: '검증 기준을 정한다.' }, T.plan);
  past(6);
  assert.deepEqual([await adv('plan'), await adv('back')], [[], []]); // 첫 단계는 넘길 권한만 열고 "넘길 차례"로 알리지는 않음
  assert.equal((await call('POST', `/api/rooms/${room.id}/stage/advance`, { from: design.id }, T.back)).room.stage, pub.id);
  // 새 앱이 연결되면 flowApp 이 참
  const newApp = await ws(T.design);
  newApp.send(JSON.stringify({ type: 'flow_capable' }));
  await wait();
  assert.equal((await who()).flowApp, true);
  // 다시 연 할 일: 앞선 방문에 올린 할 일을 이번 방문에 다시 끝내면 이번 방문의 응답
  await call('PATCH', `/api/rooms/${room.id}`, { stage: verify.id }, T.plan);
  const [t] = (await call('POST', `/api/rooms/${room.id}/tasks`, { items: [{ stageId: verify.id, title: '검증 기준 정리' }] }, T.plan)).tasks.filter((x) => x.title === '검증 기준 정리');
  await call('PATCH', `/api/rooms/${room.id}/tasks/${t.id}`, { status: 'done' }, T.plan);
  await call('PATCH', `/api/rooms/${room.id}`, { stage: pub.id }, T.plan);
  await call('PATCH', `/api/rooms/${room.id}`, { stage: verify.id }, T.plan);
  const seq = (await snap(room.id, T.plan)).room.stageSeq;
  const mine = async () => (await call('GET', '/api/my-turn', null, T.plan)).stages.filter((x) => x.roomId === room.id).length;
  assert.deepEqual([t.stageSeq < seq, await mine()], [true, 1]); // 예전 방문의 완료 할 일은 응답이 아님
  await call('PATCH', `/api/rooms/${room.id}/tasks/${t.id}`, { note: '메모만 고침' }, T.plan);
  assert.equal((await snap(room.id, T.plan)).tasks.find((x) => x.id === t.id).stageSeq, t.stageSeq); // 상태를 바꾸지 않으면 그대로
  await call('PATCH', `/api/rooms/${room.id}/tasks/${t.id}`, { status: 'todo' }, T.plan); // 다시 열기
  await call('PATCH', `/api/rooms/${room.id}/tasks/${t.id}`, { status: 'done' }, T.plan);
  assert.deepEqual([(await snap(room.id, T.plan)).tasks.find((x) => x.id === t.id).stageSeq, await mine()], [seq, 0]);
  // 흐름을 끄면 방에 안내 한 줄
  await call('PATCH', `/api/rooms/${room.id}`, { flow: false }, T.plan);
  const note = (await snap(room.id, T.plan)).messages.at(-1);
  assert.deepEqual([note.kind, note.body, note.meta.event, note.meta.on, note.authorName], ['system', '작업 흐름을 껐어요.', 'flow', false, '김기획']);
  oldApp.close();
  newApp.close();
});

test('"내 차례" 알림의 2분 간격은 단계마다 따로: 금방 넘어간 다음 단계의 알림은 빠지지 않음', async () => {
  const room = await freeRoom('잇달아 넘기는 방', [{ label: '기획 검토' }, { label: '기술 검토' }, { label: '기획 확정' }, { label: '완료' }]);
  await call('POST', `/api/rooms/${room.id}/join`, { role: '디자인', ai: 'claude' }, T.design);
  const sock = await ws(T.design);
  for (const st of room.stages.slice(0, 2)) await call('POST', `/api/rooms/${room.id}/stage/advance`, { from: st.id, force: true }, T.plan);
  await wait();
  assert.deepEqual(sock.events.filter((e) => e.type === 'notify' && e.kind === 'turn').map((e) => e.stageLabel), ['기술 검토', '기획 확정']);
  sock.close();
});

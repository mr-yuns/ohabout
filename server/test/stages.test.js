// 방마다 진행 단계 시험: 방 만들 때 정하기, 고치기·검증 거절, 현재 단계 삭제 시 이동, 공간 기본값과 권한, 기존 방 옮기기
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { appClient, e2ee, fileTransport, TEST_KDF_N } from './support/client.js';
import { createRoomServer } from '../src/server.js';

const BUILTIN = ['기획(기술검토 포함)', '디자인 결정', '프론트 전달', '구현', '검증·확정']; // 내장 기본값(기능 개발)
let srv, base;
const T = {};
const ID = {};
const S = {};
before(async () => {
  srv = createRoomServer({ rateLimit: false });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  // 플랫폼 관리자, 회사 관리자(공간 관리자가 될 사람), 회사 구성원, 외부인
  await call('POST', '/api/signup', { email: 'admin@gmail.com', name: '플랫폼 관리자', password: 'password-test-1' });
  for (const [email, name] of [['back@example.com', '회사 관리자'], ['peer@example.com', '회사 구성원'], ['out@gmail.com', '외부인']]) await call('POST', '/api/signup', { email, name, password: 'password-test-2' });
  T.admin = (await call('POST', '/api/login', { email: 'admin@gmail.com', password: 'password-test-1' })).token;
  for (const u of (await call('GET', '/api/admin/users', null, T.admin)).users.filter((u) => u.status === 'pending')) await call('POST', `/api/admin/users/${u.id}`, { status: 'active', orgAdmin: u.email === 'back@example.com' }, T.admin);
  for (const k of ['back', 'pub', 'out']) T[k] = (await call('POST', '/api/login', { email: k === 'back' || k === 'pub' ? `${k === 'back' ? 'back' : 'peer'}@example.com` : `${k}@gmail.com`, password: 'password-test-2' })).token;
  for (const u of (await call('GET', '/api/users?q=', null, T.admin)).users) ID[u.email.split('@')[0]] = u.id;
  const peerPending = (await call('GET', '/api/org/pending', null, T.back)).users.find((u) => u.email === 'peer@example.com');
  const peerApproval = peerPending ? await rawCall('PATCH', `/api/org/users/${peerPending.id}`, { status: 'active', spaceKeys: [] }, T.back) : null;
  const peer = (await call('GET', '/api/org', null, T.back)).members.find((u) => u.email === 'peer@example.com');
  if (peer) ID.pub = peer.id;
  T.pub = (await call('POST', '/api/login', { email: 'peer@example.com', password: 'password-test-2' })).token;
  S.all = (await call('GET', '/api/spaces', null, T.admin)).spaces[0].id;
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
const labels = (room) => room.stages.map((s) => s.label);
const L = (...names) => names.map((label) => ({ label }));
const mk = (body, token = T.admin) => call('POST', '/api/rooms', { visibility: 'private', ...body }, token);
const snapOf = async (id, token = T.admin) => (await call('GET', `/api/rooms/${id}`, null, token)).room;

test('방을 만들 때: 주지 않으면 내장 기본값, 주면 검사해서 저장하고 id 는 서버가 만듦. 1:1 대화에는 단계가 없음', async () => {
  const a = await mk({ title: '기본값 방', kind: 'feature' });
  assert.equal(a.status, 200);
  assert.deepEqual(labels(a.room), BUILTIN);
  assert.deepEqual(a.room.stages.map((s) => s.roles), [['기획', '백엔드'], ['디자인', '퍼블리싱', '백엔드'], ['프론트'], ['프론트', '백엔드'], ['기획', '디자인', '프론트', '백엔드']]);
  assert.equal(a.room.stage, a.room.stages[0].id);
  assert.equal(new Set(a.room.stages.map((s) => s.id)).size, 5);
  // 직접 정한 목록(받은 id 는 믿지 않고 새로 붙임)
  const b = await mk({ title: '직접 정한 방', kind: 'feature', stages: [{ id: 'plan', label: '  기획  ' }, { label: '개발' }, { label: '배포' }] });
  assert.deepEqual(labels(b.room), ['기획', '개발', '배포']);
  assert.ok(b.room.stages.every((s) => /^s[0-9a-f]{10}$/.test(s.id)));
  assert.equal(b.room.stage, b.room.stages[0].id);
  assert.deepEqual(labels(await snapOf(b.room.id)), ['기획', '개발', '배포']); // 다시 읽어도 같음
  // 자유 논의는 현재 단계가 없지만 목록은 갖고 있음(나중에 기능 개발로 바꿀 때 씀)
  const c = await mk({ title: '논의 방', kind: 'discussion', stages: L('가', '나') });
  assert.equal(c.room.stage, null);
  assert.deepEqual(labels(c.room), ['가', '나']);
  // 방 목록과 서버가 저장한 모양
  assert.equal(srv.db.prepare('SELECT stages FROM rooms WHERE id = ?').get(b.room.id).stages, JSON.stringify(b.room.stages));
  // 1:1 대화
  const dm = await call('POST', '/api/dm', { userId: ID.pub }, T.back);
  assert.equal(dm.status, 200);
  assert.equal(dm.room.stage, null);
  assert.deepEqual(dm.room.stages, []);
  assert.equal(srv.db.prepare('SELECT stages FROM rooms WHERE id = ?').get(dm.room.id).stages, null);
  assert.notEqual((await call('PATCH', `/api/rooms/${dm.room.id}`, { stages: L('가', '나') }, T.back)).status, 200);
});

test('방을 만들 때 잘못된 단계 목록은 거절하고 방을 만들지 않음', async () => {
  const before = srv.db.prepare('SELECT COUNT(*) AS n FROM rooms').get().n;
  const cases = {
    '1개': L('하나'),
    '13개': L(...Array.from({ length: 13 }, (_, i) => `단계${i}`)),
    '빈 이름': L('가', '  '),
    '21자': L('가', '나'.repeat(21)),
    '중복': L('가', '가'),
    '대소문자만 다른 중복': L('Dev', 'dev'),
    '공백만 다른 중복': L('BE 작업', 'be  작업'),
    '목록 아님': '기획,디자인',
    '이름이 글이 아님': [{ label: 1 }, { label: '나' }],
    '항목이 객체가 아님': ['가', '나'],
    '비어 있는 목록': [],
  };
  for (const [name, stages] of Object.entries(cases)) {
    const r = await mk({ title: `거절 ${name}`, kind: 'feature', stages });
    assert.equal(r.status, 400, name);
    assert.equal(r.error.code, 'bad_stages', name);
  }
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM rooms').get().n, before);
  // 경계: 2개·12개·20자는 통과
  assert.equal((await mk({ title: '경계 최소', stages: L('가', '나') })).status, 200);
  assert.equal((await mk({ title: '경계 최대', stages: L(...Array.from({ length: 12 }, (_, i) => `단계${i}`)) })).status, 200);
  assert.equal((await mk({ title: '경계 20자', stages: L('가'.repeat(20), '나') })).status, 200);
});

test('방 설정에서 고치기: 이름을 바꿔도 id 유지, 추가·순서·삭제, 현재 단계 삭제 시 앞 단계로 이동', async () => {
  const sBack = await ws(T.back);
  const made = await mk({ title: '고칠 방', kind: 'feature', stages: L('기획', '디자인', '개발', '검증') }, T.back);
  const rid = made.room.id;
  await call('PATCH', `/api/rooms/${rid}`, { role: '백엔드' }, T.back);
  const [p, d, v, q] = made.room.stages;
  sBack.events.length = 0;
  sBack.send(JSON.stringify({ type: 'view', roomId: rid }));
  await wait();
  // 현재 단계를 '개발'로
  assert.equal((await call('PATCH', `/api/rooms/${rid}`, { stage: v.id }, T.back)).room.stage, v.id);
  // 이름 바꾸기(id 그대로) + 새 단계 추가(id 없음) + 순서 바꾸기. 현재 단계는 그대로여야 함
  const r1 = await call('PATCH', `/api/rooms/${rid}`, { stages: [{ id: d.id, label: 'UX' }, { id: p.id, label: '기획' }, { id: v.id, label: '개발' }, { label: '리뷰' }, { id: q.id, label: '검증' }] }, T.back);
  assert.equal(r1.status, 200);
  assert.deepEqual(labels(r1.room), ['UX', '기획', '개발', '리뷰', '검증']);
  assert.deepEqual(r1.room.stages.filter((s) => s.id).map((s) => s.id).slice(0, 3), [d.id, p.id, v.id]);
  assert.equal(r1.room.stages[4].id, q.id);
  assert.ok(![p.id, d.id, v.id, q.id].includes(r1.room.stages[3].id)); // 새 id
  assert.equal(r1.room.stage, v.id);
  // 현재 단계('개발')를 지우면 그 앞(지우기 전 목록에서 바로 앞이던 '기획')으로, 앞에 남은 것이 없으면 첫 단계로
  const r2 = await call('PATCH', `/api/rooms/${rid}`, { stages: r1.room.stages.filter((s) => s.id !== v.id) }, T.back);
  assert.deepEqual(labels(r2.room), ['UX', '기획', '리뷰', '검증']);
  assert.equal(r2.room.stage, p.id); // 예전 목록(UX·기획·개발·리뷰·검증)에서 개발 바로 앞은 기획
  await call('PATCH', `/api/rooms/${rid}`, { stage: p.id }, T.back);
  const r3 = await call('PATCH', `/api/rooms/${rid}`, { stages: r2.room.stages.filter((s) => s.id !== p.id && s.id !== d.id) }, T.back);
  assert.deepEqual(labels(r3.room), ['리뷰', '검증']);
  assert.equal(r3.room.stage, r3.room.stages[0].id); // 앞에 남은 것이 없으면 첫 단계
  // 현재 단계와 목록을 함께 보내면 바뀐 목록 안의 id 로 정함
  const r4 = await call('PATCH', `/api/rooms/${rid}`, { stages: [...r3.room.stages, { label: '완료' }], stage: q.id }, T.back);
  assert.equal(r4.room.stage, q.id);
  // 방을 보고 있던 다른 사람에게 방 변경 이벤트로 목록과 현재 단계가 감
  await wait();
  const ev = sBack.events.filter((e) => e.event === 'room.changed').at(-1);
  assert.deepEqual(ev.data.stages.map((s) => s.label), ['리뷰', '검증', '완료']);
  assert.equal(ev.data.stage, q.id);
  sBack.close();
});

test('방 단계 고치기 검증: 없는 단계·잘못된 목록 거절, 권한(구성원만, 1:1 불가), 보관된 방, 다른 공간 사람', async () => {
  const made = await mk({ title: '검증 방', kind: 'feature', stages: L('가', '나', '다'), invite: [{ userId: ID.pub }] }, T.back);
  const rid = made.room.id;
  const [a, b] = made.room.stages;
  const after = async () => labels(await snapOf(rid, T.back));
  // 없는 단계 id·다른 방의 단계 id·글이 아닌 값
  const other = (await mk({ title: '다른 방', kind: 'feature', stages: L('가', '나') })).room.stages[0].id;
  for (const stage of ['plan', other, 'nope', 7, { id: a.id }, '']) {
    const r = await call('PATCH', `/api/rooms/${rid}`, { stage }, T.back);
    assert.equal(r.status, 400, JSON.stringify(stage));
    assert.equal(r.error.code, 'bad_stage');
  }
  assert.equal((await snapOf(rid, T.back)).stage, a.id);
  // 잘못된 목록: 거절하면 아무것도 바뀌지 않음
  for (const stages of [L('하나'), L('가', '가'), L('가', ''), L('가', 'x'.repeat(21)), 'x', null, [{ id: a.id, label: '가' }, { id: a.id, label: '나' }]]) {
    const r = await call('PATCH', `/api/rooms/${rid}`, { title: '바뀌면 안 됨', stages }, T.back);
    assert.equal(r.status, 400, JSON.stringify(stages));
    assert.equal(r.error.code, 'bad_stages');
  }
  assert.deepEqual(await after(), ['가', '나', '다']);
  assert.equal((await snapOf(rid, T.back)).title, '검증 방');
  // 모르는 id 는 받아들이지 않고 새로 붙임(다른 방의 id 를 가져다 쓸 수 없음)
  const r = await call('PATCH', `/api/rooms/${rid}`, { stages: [{ id: other, label: '가' }, { id: b.id, label: '나' }] }, T.back);
  assert.equal(r.status, 200);
  assert.notEqual(r.room.stages[0].id, other);
  assert.equal(r.room.stages[1].id, b.id);
  // 방 참여자가 아닌 공개 방 구경꾼은 못 고침(방 제목과 같은 권한)
  assert.notEqual((await call('PATCH', `/api/rooms/${rid}`, { stages: L('가', '나') }, T.out)).status, 200);
  assert.notEqual((await call('PATCH', `/api/rooms/${rid}`, { stage: b.id }, T.out)).status, 200);
  // 초대받은 구성원은 고칠 수 있음(방 만든 사람이 아니어도)
  assert.equal((await call('PATCH', `/api/rooms/${rid}`, { stages: L('가', '나', '라') }, T.pub)).status, 200);
  // 보관된 방은 고칠 수 없음
  await call('PATCH', `/api/rooms/${rid}`, { archived: true }, T.back);
  assert.equal((await call('PATCH', `/api/rooms/${rid}`, { stages: L('가', '나') }, T.back)).status, 409);
  // 종류를 자유 논의로 바꾸면 현재 단계는 비고 목록은 남음, 다시 기능 개발로 바꾸면 첫 단계
  const room2 = (await mk({ title: '종류 방', kind: 'feature', stages: L('가', '나') })).room;
  const dis = await call('PATCH', `/api/rooms/${room2.id}`, { kind: 'discussion' }, T.admin);
  assert.equal(dis.room.stage, null);
  assert.deepEqual(labels(dis.room), ['가', '나']);
  const feat = await call('PATCH', `/api/rooms/${room2.id}`, { kind: 'feature' }, T.admin);
  assert.equal(feat.room.stage, room2.stages[0].id);
});

test('공간 기본값: 서버 관리자·공간 관리자만 고치고, 새 방에만 적용되며, 없으면 내장 기본값', async () => {
  const sp = (await call('POST', '/api/spaces', { name: '플랫폼팀' }, T.back)).space;
  S.team = sp.id;
  assert.deepEqual(sp.defaultStages.map((s) => s.label), BUILTIN);
  assert.equal(sp.stagesCustom, false);
  assert.equal(sp.canStages, true);
  await call('POST', `/api/spaces/${S.team}/members`, { userId: ID.pub }, T.back);
  await call('PATCH', `/api/spaces/${S.team}/members/${ID.back}`, { isAdmin: true }, T.back);
  const find = async (token, id) => (await call('GET', '/api/spaces', null, token)).spaces.find((s) => s.id === id);
  assert.equal((await find(T.back, S.team)).canStages, true);
  assert.equal((await find(T.pub, S.team)).canStages, false);
  // 예전 방은 기본값이 바뀌어도 그대로
  const old = (await mk({ title: '기본값 바꾸기 전 방', kind: 'feature', spaceId: S.team }, T.back)).room;
  assert.deepEqual(labels(old), BUILTIN);

  // 공간 관리자가 고침 → 구성원에게 공간 변경 알림
  const sPub = await ws(T.pub);
  const set = await call('PATCH', `/api/spaces/${S.team}`, { defaultStages: [{ label: '기획' }, { label: '개발' }, { label: '배포' }] }, T.back);
  assert.equal(set.status, 200);
  assert.deepEqual(set.space.defaultStages.map((s) => s.label), ['기획', '개발', '배포']);
  assert.equal(set.space.stagesCustom, true);
  await wait();
  assert.ok(sPub.events.some((e) => e.type === 'spaces.changed' && e.spaceId === S.team));
  sPub.close();
  assert.deepEqual((await find(T.pub, S.team)).defaultStages.map((s) => s.label), ['기획', '개발', '배포']); // 구성원도 볼 수 있음
  assert.equal((await find(T.pub, S.team)).stagesCustom, true);
  // 새 방은 공간 기본값, 직접 정하면 그 값, 이미 있던 방은 그대로
  assert.deepEqual(labels((await mk({ title: '새 방 A', kind: 'feature', spaceId: S.team }, T.back)).room), ['기획', '개발', '배포']);
  assert.deepEqual(labels((await mk({ title: '새 방 B', kind: 'feature', spaceId: S.team, stages: L('X', 'Y') }, T.back)).room), ['X', 'Y']);
  assert.deepEqual(labels(await snapOf(old.id, T.back)), BUILTIN);
  // 전체 공간은 영향 없음
  assert.deepEqual(labels((await mk({ title: '전체 공간 새 방', kind: 'feature' })).room), BUILTIN);

  // 권한: 일반 구성원·비구성원은 못 고침(비구성원에게는 공간이 있는지도 알려 주지 않음)
  assert.equal((await call('PATCH', `/api/spaces/${S.team}`, { defaultStages: L('가', '나') }, T.pub)).error.code, 'not_space_admin');
  assert.equal((await call('PATCH', `/api/spaces/${S.team}`, { defaultStages: L('가', '나') }, T.out)).status, 404);
  assert.deepEqual((await find(T.back, S.team)).defaultStages.map((s) => s.label), ['기획', '개발', '배포']);
  // 단계가 잘못됐으면 한 번에 보낸 이름도 바뀌지 않습니다.
  for (const v of [L('하나'), L('가', '가'), L('가', 'x'.repeat(21)), 'x', L(...Array.from({ length: 13 }, (_, i) => `단계${i}`))]) {
    assert.equal((await call('PATCH', `/api/spaces/${S.team}`, { defaultStages: v }, T.back)).error.code, 'bad_stages');
  }
  assert.equal((await call('PATCH', `/api/spaces/${S.team}`, { name: '새 이름', defaultStages: L('한 단계') }, T.back)).error.code, 'bad_stages');
  assert.equal((await find(T.back, S.team)).name, '플랫폼팀');
  // 이름·설명만 고쳐도 기본 단계는 그대로
  await call('PATCH', `/api/spaces/${S.team}`, { description: '설명 변경' }, T.back);
  assert.equal((await find(T.back, S.team)).stagesCustom, true);
  // null 이면 내장 기본값으로 되돌림
  const reset = await call('PATCH', `/api/spaces/${S.team}`, { defaultStages: null }, T.back);
  assert.deepEqual(reset.space.defaultStages.map((s) => s.label), BUILTIN);
  assert.equal(reset.space.stagesCustom, false);

  // 전체 공간: 서버 관리자만(이름·설명은 여전히 못 고침)
  assert.equal((await find(T.admin, S.all)).canStages, true);
  assert.equal((await find(T.back, S.all)).canStages, false);
  assert.equal((await call('PATCH', `/api/spaces/${S.all}`, { defaultStages: L('가', '나') }, T.back)).error.code, 'not_space_admin');
  assert.equal((await call('PATCH', `/api/spaces/${S.all}`, { name: '다른 이름' }, T.admin)).error.code, 'default_space');
  const all = await call('PATCH', `/api/spaces/${S.all}`, { defaultStages: L('접수', '처리', '종료') }, T.admin);
  assert.equal(all.status, 200);
  assert.deepEqual(labels(await mk({ title: '전체 새 방 2', kind: 'feature' }).then((r) => r.room)), ['접수', '처리', '종료']);
  // 공간 안 방에는 영향 없음, 지우면 다시 내장 기본값
  assert.equal((await call('PATCH', `/api/spaces/${S.all}`, { defaultStages: null }, T.admin)).status, 200);
  assert.deepEqual(labels((await mk({ title: '전체 새 방 3', kind: 'feature' })).room), BUILTIN);
});

test('두 관리자의 설정 저장은 수정한 항목만 비교하며, 충돌한 요청 전체를 보류한다', async () => {
  const initial = (await call('POST', '/api/spaces', { name: '동시 수정 QA', description: '원래 설명' }, T.back)).space;
  assert.equal(initial.supportsSettingsPatch, true);
  const path = `/api/spaces/${initial.id}`;
  await call('POST', path + '/members', { userId: ID.pub, isAdmin: true }, T.back);
  const patch = (token, body) => call('PATCH', path, body, token);
  assert.equal((await patch(T.back, { description: '첫 관리자의 설명', expected: { description: initial.description } })).status, 200);
  const changed = await patch(T.back, {
    name: '새 팀 이름', defaultStages: L('정리', '확인'),
    expected: { name: initial.name, defaultStages: initial.defaultStages },
  });
  assert.equal(changed.status, 200);
  assert.equal(changed.space.description, '첫 관리자의 설명');
  assert.deepEqual(changed.space.defaultStages.map(s => s.label), ['정리', '확인']);
  const stale = await patch(T.back, { description: '저장되면 안 됨', defaultStages: null,
    expected: { description: '첫 관리자의 설명', defaultStages: initial.defaultStages } });
  assert.equal(stale.status, 409);
  assert.equal(stale.error.code, 'space_settings_changed');
  assert.deepEqual(stale.error.detail.space.defaultStages, changed.space.defaultStages);
  const retry = await patch(T.back, { name: '새 팀 이름', defaultStages: L('정리', '확인'),
    expected: { name: initial.name, defaultStages: initial.defaultStages } });
  assert.deepEqual(retry.space.defaultStages, changed.space.defaultStages, '같은 저장 재전송에서 단계 ID도 유지');
  assert.equal(retry.space.description, '첫 관리자의 설명');
  const resolved = await patch(T.back, { description: '확인 후 저장', defaultStages: null,
    expected: { description: retry.space.description, defaultStages: retry.space.defaultStages } });
  assert.equal(resolved.space.description, '확인 후 저장');
  assert.equal(resolved.space.stagesCustom, false);
  assert.equal((await patch(T.out, { name: '권한 없음', expected: {name: '예전 값'} })).status, 404);
  assert.equal((await patch(T.back, { name:'형식 오류', expected:{} })).status, 400);
  assert.equal((await call('PATCH', `/api/spaces/${S.all}`, { name:'전체 이름', defaultStages:null }, T.admin)).error.code, 'default_space');
});

test('다른 공간 사람은 방 단계를 못 고침', async () => {
  const room = (await mk({ title: '플랫폼 방', kind: 'feature', spaceId: S.team }, T.back)).room;
  assert.equal((await call('PATCH', `/api/rooms/${room.id}`, { stages: L('가', '나') }, T.out)).status, 404);
  assert.equal((await call('PATCH', `/api/rooms/${room.id}`, { stage: room.stages[1].id }, T.out)).status, 404);
  assert.equal((await snapOf(room.id, T.back)).stage, room.stages[0].id);
});

test('기존 방 옮기기: 단계 목록이 없던 DB 를 열면 예전 5단계가 방의 목록이 되고 현재 단계가 유지됨', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'room-stages-'));
  const path = join(dir, 'rooms.db');
  const old = new DatabaseSync(path);
  // 진행 단계 목록이 들어가기 전 모양(rooms.stages, spaces.default_stages 가 없음). 팀 공간은 이미 있는 DB.
  old.exec(`
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO meta VALUES ('schema_version', '2');
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, title TEXT NOT NULL DEFAULT '',
      login_hash TEXT NOT NULL, kdf_salt TEXT NOT NULL, kdf_n INTEGER NOT NULL, public_key TEXT NOT NULL, enc_private_key TEXT NOT NULL, sign_public_key TEXT NOT NULL, enc_sign_key TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', is_admin INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL,
      must_change INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE rooms (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'discussion',
      visibility TEXT NOT NULL DEFAULT 'public', stage TEXT, archived INTEGER NOT NULL DEFAULT 0, created_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, dm_key TEXT);
    CREATE TABLE members (room_id INTEGER NOT NULL REFERENCES rooms(id), user_id INTEGER NOT NULL REFERENCES users(id), role TEXT NOT NULL DEFAULT '',
      ai TEXT NOT NULL DEFAULT 'none', ai_status TEXT NOT NULL DEFAULT 'offline', last_read_id INTEGER NOT NULL DEFAULT 0, joined_at TEXT NOT NULL,
      PRIMARY KEY (room_id, user_id));
    CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, room_id INTEGER NOT NULL REFERENCES rooms(id), kind TEXT NOT NULL,
      author_id INTEGER NOT NULL REFERENCES users(id), author_is_ai INTEGER NOT NULL DEFAULT 0, author_role TEXT, target_user_id INTEGER, parent_id INTEGER,
      body TEXT NOT NULL, meta TEXT NOT NULL DEFAULT '{}', deleted INTEGER NOT NULL DEFAULT 0, edited_at TEXT, created_at TEXT NOT NULL);
  `);
  const t = '2026-01-01T00:00:00.000Z';
  const up = (await e2ee.passwordBundle('password-test-1', { N: TEST_KDF_N })).upload;
  old.prepare('INSERT INTO users (email, name, login_hash, kdf_salt, kdf_n, public_key, enc_private_key, sign_public_key, enc_sign_key, status, is_admin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('a@example.com', '가', `sha256:${crypto.createHash('sha256').update(up.loginKey).digest('hex')}`, up.kdfSalt, up.kdfN, up.publicKey, up.encPrivateKey, up.signPublicKey, up.encSignKey, 'active', 1, t);
  old.prepare('INSERT INTO users (email, name, login_hash, kdf_salt, kdf_n, public_key, enc_private_key, sign_public_key, enc_sign_key, status, is_admin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('b@example.com', '나', `sha256:${crypto.createHash('sha256').update(up.loginKey).digest('hex')}`, up.kdfSalt, up.kdfN, up.publicKey, up.encPrivateKey, up.signPublicKey, up.encSignKey, 'active', 0, t);
  old.exec(`
    INSERT INTO rooms (title, kind, visibility, stage, created_by, created_at, updated_at) VALUES ('빌드 중인 방', 'feature', 'public', 'build', 1, '${t}', '${t}');
    INSERT INTO rooms (title, kind, visibility, stage, created_by, created_at, updated_at) VALUES ('검증 중인 방', 'feature', 'public', 'verify', 1, '${t}', '${t}');
    INSERT INTO rooms (title, kind, visibility, created_by, created_at, updated_at) VALUES ('논의 방', 'discussion', 'public', 1, '${t}', '${t}');
    INSERT INTO rooms (title, kind, visibility, created_by, created_at, updated_at, dm_key) VALUES ('', 'dm', 'private', 1, '${t}', '${t}', '1:2');
    INSERT INTO members (room_id, user_id, joined_at) VALUES (1, 1, '${t}'), (2, 1, '${t}'), (3, 1, '${t}'), (4, 1, '${t}'), (4, 2, '${t}');
  `);
  old.close();
  const open = async () => {
    const s = createRoomServer({ dbPath: path, rateLimit: false });
    await new Promise((r) => s.server.listen(0, '127.0.0.1', r));
    return s;
  };
  const LEGACY = [['plan', '기획'], ['design', '디자인 결정'], ['handoff', '프론트 전달'], ['build', '구현'], ['verify', '검증·확정']];
  let s = await open();
  let at = `http://127.0.0.1:${s.server.address().port}`;
  const a = (await call('POST', '/api/login', { email: 'a@example.com', password: 'password-test-1' }, null, at)).token;
  const room = async (id) => (await call('GET', `/api/rooms/${id}`, null, a, at)).room;
  for (const [id, stage] of [[1, 'build'], [2, 'verify']]) {
    const r = await room(id);
    assert.deepEqual(r.stages.map((x) => [x.id, x.label]), LEGACY);
    assert.equal(r.stage, stage); // 현재 단계가 그대로
  }
  assert.deepEqual((await room(3)).stages.map((x) => x.id), LEGACY.map((x) => x[0])); // 논의 방도 목록은 받음(나중에 기능 개발로 바꿀 때)
  assert.equal((await room(3)).stage, null);
  assert.deepEqual((await room(4)).stages, []); // 1:1 대화
  assert.equal(s.db.prepare('SELECT stages FROM rooms WHERE id = 4').get().stages, null);
  // 옮긴 방의 단계도 고칠 수 있음: 예전 id 로 이름만 바꾸면 현재 단계 유지
  const r = await call('PATCH', '/api/rooms/1', { stages: [{ id: 'plan', label: '기획' }, { id: 'build', label: '개발' }, { label: '배포' }] }, a, at);
  assert.equal(r.room.stage, 'build');
  assert.deepEqual(r.room.stages.map((x) => x.id).slice(0, 2), ['plan', 'build']);
  // 옮긴 공간의 기본값은 내장 기본값
  assert.deepEqual((await call('GET', '/api/spaces', null, a, at)).spaces[0].defaultStages.map((x) => x.label), BUILTIN);
  await s.close();
  // 다시 열어도 방이 바뀌지 않음(이미 고친 목록을 예전 5단계로 되돌리지 않음)
  s = await open();
  at = `http://127.0.0.1:${s.server.address().port}`;
  const a2 = (await call('POST', '/api/login', { email: 'a@example.com', password: 'password-test-1' }, null, at)).token;
  assert.deepEqual((await call('GET', '/api/rooms/1', null, a2, at)).room.stages.map((x) => x.label), ['기획', '개발', '배포']);
  assert.deepEqual((await call('GET', '/api/rooms/2', null, a2, at)).room.stages.map((x) => x.label), LEGACY.map((x) => x[1]));
  await s.close();
});

// G011 검토에서 나온 문제를 고친 뒤의 시험: 볼 수 없게 된 사람에게 가던 알림, 감사 기록, 임시 비밀번호 만료,
// 가입 승인 끄기 조건·가입 횟수 제한, 중지된 공간 관리자, 승인 대기 계정 재설정, 옛 앱 호환, 참여자 없는 방, spaceId 검사
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { appClient } from './support/client.js';
import { createRoomServer } from '../src/server.js';

let srv, base;
const T = {};
const ID = {};
const S = {};
const NEW_APP = { 'X-Room-Proto': '3' }; // 앱이 요청마다 보내는 통신 판 번호(3: 종단간 암호화를 아는 앱)

// 앱이 하듯 비밀번호를 로그인용 값으로 바꿔 보냅니다(support/client.js).
const request = appClient(rawRequest, { at: 1 });
async function rawRequest(at, method, path, body, token, headers = NEW_APP) {
  const res = await fetch(at + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json()) };
}
const call = (method, path, body, token) => request(base, method, path, body, token);
// 종단간 암호화 전의 옛 앱: 0.3.0 까지는 헤더가 없고, 0.4.0 은 통신 판 번호 2 를 보냅니다. 비밀번호도 그대로 보냅니다.
const oldCall = (method, path, body, token, proto) => rawRequest(base, method, path, body, token, proto ? { 'X-Room-Proto': proto } : {});
const ws = (token, { viewing = null } = {}) => new Promise((resolve) => {
  // 앱처럼 주소에 토큰을 싣지 않고 붙은 뒤 첫 메시지로 인증합니다(주소에 토큰을 실은 연결은 서버가 받지 않음). hello 가 오면 연결된 것입니다.
  const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
  s.events = [];
  s.on('message', (raw) => {
    const m = JSON.parse(raw);
    s.events.push(m);
    if (m.type === 'hello') { if (viewing) s.send(JSON.stringify({ type: 'view', roomId: viewing })); resolve(s); }
  });
  s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: 3 })));
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const audit = async () => (await call('GET', '/api/admin/audit', null, T.admin)).entries;
const notifies = (s) => s.events.filter((e) => e.type === 'notify');
const listen = async (port = 0) => { await new Promise((r) => srv.server.listen(port, r)); };

before(async () => {
  srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com,gmail.com,authority.example.com' });
  await listen();
  base = `http://127.0.0.1:${srv.server.address().port}`;
  // 관리자·둘째관리자(서버 관리자), 윤백엔드, 한퍼블, 외부인
  await call('POST', '/api/signup', { email: 'admin@gmail.com', name: '플랫폼 관리자', password: 'password-test-1' });
  for (const [email, name] of [['back@example.com', '회사 관리자'], ['adm2@example.com', '둘째 플랫폼 관리자'], ['pub@example.com', '한퍼블'], ['out@example.com', '외부인']]) {
    await call('POST', '/api/signup', { email, name, password: 'password-test-2' });
  }
  const publicSignup = await call('POST', '/api/signup', { email: 'public@gmail.com', name: '공개 시험 계정', password: 'password-test-3' });
  T.admin = (await call('POST', '/api/login', { email: 'admin@gmail.com', password: 'password-test-1' })).token;
  const company = (await call('GET', '/api/admin/users', null, T.admin)).users.find((u) => u.email === 'back@example.com');
  const approved = await call('POST', `/api/admin/users/${company.id}`, { status: 'active', orgAdmin: true }, T.admin);
  assert.equal(approved.status, 200, JSON.stringify(approved));
  const publicApproval = await call('POST', `/api/admin/users/${publicSignup.user.id}`, { status: 'active' }, T.admin);
  assert.equal(publicApproval.status, 200, JSON.stringify(publicApproval));
  for (const u of (await call('GET', '/api/admin/users', null, T.admin)).users.filter((u) => u.status === 'pending')) {
    srv.db.prepare("UPDATE users SET status = 'active', approval_by = '' WHERE id = ?").run(u.id);
  }
  for (const k of ['adm2', 'back', 'pub', 'out']) T[k] = (await call('POST', '/api/login', { email: `${k}@example.com`, password: 'password-test-2' })).token;
  T.public = (await call('POST', '/api/login', { email: 'public@gmail.com', password: 'password-test-3' })).token;
  for (const u of (await call('GET', '/api/admin/users', null, T.admin)).users) ID[u.email.split('@')[0]] = u.id;
  assert.ok(ID.adm2, JSON.stringify(Object.keys(ID)));
  S.all = (await call('GET', '/api/spaces', null, T.admin)).spaces[0].id;
});
after(() => srv.close());

// 질문 → 질문받은 사람의 AI 가 답 → 판정. 질문한 사람에게 answer·decision 알림이 가는 흐름입니다.
async function answerAndDecide(roomId, questionId, title, token = T.back) {
  const draft = await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'ai_draft', asAi: true, parentId: questionId, body: `${title} 본문`, meta: { title } }, token);
  assert.equal(draft.status, 200, JSON.stringify(draft));
  const request = draft.messages.find((m) => m.kind === 'decision_request');
  const decided = await call('POST', `/api/rooms/${roomId}/decisions`, { requestId: request.id, outcome: 'approve' }, token);
  assert.equal(decided.status, 200);
  await wait(80);
}
const ask = async (roomId, token, body, targetUserId = ID.back) => {
  const response = await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'question', targetUserId, body, meta: { needsDecision: true } }, token);
  assert.equal(response.status, 200, JSON.stringify(response));
  return response.messages[0];
};

test('H1 알림: 공간에서 빠졌거나 방에서 나간 사람에게는 그 방의 답·판정 알림이 가지 않음', async () => {
  const sp = (await call('POST', '/api/spaces', { name: '플랫폼팀' }, T.back)).space;
  assert.ok(sp, JSON.stringify(await call('GET', '/api/org', null, T.back)));
  S.team = sp.id;
  await call('POST', `/api/spaces/${sp.id}/members`, { userId: ID.pub, isAdmin: true }, T.back);
  await call('POST', `/api/spaces/${sp.id}/members`, { userId: ID.out }, T.back);
  const room = (await call('POST', '/api/rooms', { title: '비밀 설계방', visibility: 'private', spaceId: sp.id, ai: 'claude', invite: [{ userId: ID.back }, { userId: ID.pub }, { userId: ID.out }] }, T.back)).room;
  await call('POST', `/api/rooms/${room.id}/join`, { ai: 'claude' }, T.back);
  await call('POST', `/api/rooms/${room.id}/join`, { ai: 'none' }, T.pub);
  await call('POST', `/api/rooms/${room.id}/join`, { ai: 'claude' }, T.out);
  const [sBack, sPub, sOut] = [await ws(T.back, { viewing: room.id }), await ws(T.pub), await ws(T.out)];

  // 기준: 방에 그대로 있는 사람은 답·판정 알림을 받음
  const q0 = await ask(room.id, T.out, '남아 있는 사람의 질문');
  await answerAndDecide(room.id, q0.id, '남은 사람에게 가는 답');
  assert.deepEqual(notifies(sOut).filter((e) => e.roomId === room.id).map((e) => e.kind).sort(), ['answer', 'decision']);

  // 질문한 뒤 공간에서 빠진 사람
  const q1 = await ask(room.id, T.out, '결제 모듈 구조 알려 주세요', ID.back);
  const removedBack = await call('DELETE', `/api/spaces/${sp.id}/members/${ID.back}`, null, T.pub);
  assert.equal(removedBack.status, 200, JSON.stringify(removedBack));
  await wait(40);
  sBack.events.length = 0;
  const blockedAnswer = await call('POST', `/api/rooms/${room.id}/messages`, { kind: 'ai_draft', asAi: true, parentId: q1.id, body: '비밀 제목: 결제 키 위치와 구조 본문', meta: { title: '비밀 제목' } }, T.out);
  assert.equal(blockedAnswer.status, 403);
  assert.equal((await call('GET', `/api/rooms/${room.id}`, null, T.back)).status, 404);
  assert.deepEqual(sBack.events.filter((e) => e.type === 'notify' || e.roomId === room.id), []);
  assert.ok(!JSON.stringify(sBack.events).includes('비밀'));

  // 제거된 계정은 채널에 더 이상 접근할 수 없고 방 알림도 받지 않음
  assert.deepEqual(sBack.events.filter((e) => e.type === 'notify' || e.roomId === room.id), []);
  await call('POST', `/api/spaces/${sp.id}/members`, { userId: ID.back }, T.pub);
  for (const s of [sBack, sPub, sOut]) s.close();
});

test('M2 감사 기록: 앱 운영 작업을 기록하고 회사 공간의 이름과 내부 작업은 앱 관리자에게 공개하지 않음', async (context) => {
  await call('POST', `/api/admin/users/${ID.adm2}`, { isAdmin: true }, T.admin);
  const security = await call('POST', '/api/signup', { email: 'security@authority.example.com', name: '보안회사 대표', password: 'password-test-8' });
  const securityApproval = await call('POST', `/api/admin/users/${security.user.id}`, { status: 'active', orgAdmin: true }, T.admin);
  assert.equal(securityApproval.status, 200, JSON.stringify(securityApproval));
  const securityToken = (await call('POST', '/api/login', { email: 'security@authority.example.com', password: 'password-test-8' })).token;
  const target = await call('POST', '/api/signup', { email: 'target@authority.example.com', name: '둘째관리자', password: 'password-test-8' });
  assert.equal((await rawRequest(base, 'PATCH', `/api/org/users/${target.user.id}`, { status: 'active' }, securityToken)).status, 200);
  T.adm2 = (await call('POST', '/api/login', { email: 'target@authority.example.com', password: 'password-test-8' })).token;
  ID.adm2 = target.user.id;
  assert.equal((await call('POST', `/api/admin/users/${ID.adm2}`, { isAdmin: true }, T.admin)).status, 200);
  const sp = (await call('POST', '/api/spaces', { name: '보안팀' }, securityToken)).space;
  const room = (await call('POST', '/api/rooms', { title: '보안팀 공개방', spaceId: sp.id }, securityToken)).room;
  const [sAdmin, sAdm2] = [await ws(T.admin), await ws(T.adm2)];
  context.after(() => { sAdmin.close(); sAdm2.close(); });
  assert.equal((await call('GET', `/api/rooms/${room.id}`, null, T.adm2)).status, 404);

  // 구성원이 아닌 서버 관리자는 스스로 들어갈 수도, 남을 넣을 수도 없음(공간의 대화는 구성원만 읽음). 아무 흔적도 남지 않음
  const before = (await audit()).length;
  const selfJoin = await call('POST', `/api/spaces/${sp.id}/members`, { userId: ID.adm2 }, T.adm2);
  assert.deepEqual([selfJoin.status, selfJoin.error.code], [404, 'no_space']);
  assert.equal((await call('POST', `/api/spaces/${sp.id}/members`, { userId: ID.out }, T.adm2)).error.code, 'no_space');
  assert.equal((await call('GET', `/api/rooms/${room.id}`, null, T.adm2)).status, 404);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM space_members WHERE space_id = ? AND user_id IN (?, ?)').get(sp.id, ID.adm2, ID.out).n, 0);
  await wait(60);
  assert.ok(!notifies(sAdmin).some((e) => e.kind === 'space_admin_joined'));
  assert.equal((await audit()).length, before);
  // 회사 대표가 추가하면 공간과 구성원 알림이 도착합니다.
  assert.equal((await call('POST', `/api/spaces/${sp.id}/members`, { userId: ID.adm2, isAdmin: true }, securityToken)).status, 200);
  // 공간에 들어와도 방은 초대받아야 봄(공간 관리자·서버 관리자여도 같음)
  assert.equal((await call('GET', `/api/rooms/${room.id}`, null, T.adm2)).error.code, 'no_room');
  assert.equal((await rawRequest(base, 'POST', `/api/rooms/${room.id}/join`, { ai: 'none' }, T.adm2)).error.code, 'invite_only');
  await wait(60);
  assert.deepEqual(notifies(sAdm2).filter((e) => e.kind === 'space_added').map((e) => [e.spaceId, e.from]), [[sp.id, '보안회사 대표']]);
  const joinedAt = (await audit())[0].id;
  await call('POST', `/api/spaces/${sp.id}/members`, { userId: ID.adm2 }, securityToken);
  assert.equal((await call('DELETE', `/api/spaces/${sp.id}/members/${ID.adm2}`, null, T.adm2)).status, 200);
  assert.equal((await call('POST', `/api/spaces/${sp.id}/delete`, { confirm: true }, securityToken)).status, 200);
  assert.equal((await call('POST', `/api/spaces/${sp.id}/restore`, {}, securityToken)).status, 200);
  assert.ok(srv.db.prepare("SELECT 1 AS found FROM audit WHERE action = 'space.delete' AND space_id = ?").get(sp.id)?.found);
  assert.ok((await audit()).every(entry => entry.spaceId !== sp.id));
  // 사용자 중지·다시 사용, 관리자 지정·해제, 비밀번호 재설정, 가입 승인 설정
  await call('POST', `/api/admin/users/${ID.out}`, { status: 'disabled' }, T.admin);
  await call('POST', `/api/admin/users/${ID.out}`, { status: 'active', orgAdmin: false }, T.admin);
  await call('POST', `/api/admin/users/${ID.out}`, { status: 'active', orgAdmin: false }, T.admin); // 바뀐 것이 없으면 남기지 않음
  await call('POST', `/api/admin/users/${ID.out}`, { isAdmin: true }, T.admin);
  await call('POST', `/api/admin/users/${ID.out}`, { isAdmin: false }, T.admin);
  assert.equal((await call('POST', `/api/admin/users/${ID.out}/reset-password`, {}, T.admin)).status, 403);
  await call('POST', `/api/admin/users/${ID.public}/reset-password`, {}, T.admin);
  await call('PATCH', '/api/admin/settings', { signupApproval: false }, T.admin);
  await call('POST', '/api/signup', { email: 'auto@gmail.com', name: '바로가입', password: 'password-test-9' });
  await call('PATCH', '/api/admin/settings', { signupApproval: true }, T.admin);
  await call('PATCH', '/api/admin/settings', { signupApproval: true }, T.admin); // 그대로면 남기지 않음
  const mine = (await audit()).filter((a) => a.id > joinedAt).reverse();
  assert.deepEqual(mine.map((a) => [a.action, a.actorName, a.targetName]), [
    ['user.disable', '플랫폼 관리자', '외부인'], ['user.enable', '플랫폼 관리자', '외부인'], ['user.admin_grant', '플랫폼 관리자', '외부인'], ['user.admin_revoke', '플랫폼 관리자', '외부인'],
    ['user.reset_password', '플랫폼 관리자', '공개 시험 계정'], ['settings.approval_off', '플랫폼 관리자', ''], ['signup.auto', '바로가입', ''], ['settings.approval_on', '플랫폼 관리자', ''],
  ]);
  assert.ok(mine.every((a) => a.text && a.at));
  assert.match(mine.find((a) => a.action === 'signup.auto').text, /auto@gmail\.com.*승인 없이 가입/);
  assert.match(mine.find((a) => a.action === 'user.reset_password').text, /관리자 님이 공개 시험 계정 님의 비밀번호를 재설정했어요/);

  // 서버 관리자만 봄. 개수 제한
  assert.equal((await call('GET', '/api/admin/audit', null, T.back)).status, 403);
  assert.equal((await call('GET', '/api/admin/audit?limit=3', null, T.admin)).entries.length, 3);
  // 서비스 이용 정지로 끊긴 세션만 새로 연결합니다.
  const returned = await call('POST', '/api/login', { email: 'out@example.com', password: 'password-test-2' });
  assert.equal(returned.status, 200, returned.error?.message);
  T.out = returned.token;
});

test('M2 임시 비밀번호: 24시간 뒤 만료되고, 새 비밀번호를 정하는 화면이 누가·언제 재설정했는지 알 수 있음', async () => {
  const t0 = Date.now();
  const publicUser = (await call('GET', '/api/admin/users', null, T.admin)).users.find((u) => u.email === 'public@gmail.com');
  assert.ok(publicUser, '공개 시험 계정 조회');
  const reset = await call('POST', `/api/admin/users/${publicUser.id}/reset-password`, {}, T.admin);
  assert.ok(Math.abs(new Date(reset.expiresAt).getTime() - (t0 + 24 * 3600e3)) < 5000);
  // 임시 비밀번호로 로그인: 새 비밀번호를 정하라는 안내와 함께 누가·언제 재설정했는지
  const first = await call('POST', '/api/login', { email: 'public@gmail.com', password: reset.tempPassword });
  assert.equal(first.error.code, 'must_change');
  assert.equal(first.error.detail.resetBy, '플랫폼 관리자');
  assert.ok(Math.abs(new Date(first.error.detail.resetAt).getTime() - t0) < 5000);
  assert.equal(first.error.detail.expiresAt, reset.expiresAt);
  // 임시 비밀번호를 모르면 재설정 정보도 알려 주지 않음
  const wrong = await call('POST', '/api/login', { email: 'public@gmail.com', password: 'guess-guess' });
  assert.equal(wrong.error.code, 'bad_login');
  assert.equal(wrong.error.detail, undefined);

  // 24시간이 지나면 로그인도, 새 비밀번호 정하기도 거절
  srv.db.prepare('UPDATE users SET reset_at = ? WHERE id = ?').run(new Date(Date.now() - 24 * 3600e3 - 1000).toISOString(), publicUser.id);
  const late = await call('POST', '/api/login', { email: 'public@gmail.com', password: reset.tempPassword });
  assert.equal(late.status, 403);
  assert.equal(late.error.code, 'reset_expired');
  assert.match(late.error.message, /24시간/);
  assert.equal((await call('POST', '/api/password/reset-finish', { email: 'public@gmail.com', tempPassword: reset.tempPassword, newPassword: 'newpassword9' })).error.code, 'reset_expired');
  // 만료 직전(23시간 59분)은 아직 됨
  srv.db.prepare('UPDATE users SET reset_at = ? WHERE id = ?').run(new Date(Date.now() - 24 * 3600e3 + 60e3).toISOString(), publicUser.id);
  assert.equal((await call('POST', '/api/login', { email: 'public@gmail.com', password: reset.tempPassword })).error.code, 'must_change');
  // 다시 재설정하면 새 임시 비밀번호로 새 비밀번호를 정하고 들어옴. 예전 임시 비밀번호는 못 씀
  const again = await call('POST', `/api/admin/users/${publicUser.id}/reset-password`, {}, T.admin);
  assert.equal((await call('POST', '/api/password/reset-finish', { email: 'public@gmail.com', tempPassword: reset.tempPassword, newPassword: 'newpassword9' })).error.code, 'bad_login');
  const done = await call('POST', '/api/password/reset-finish', { email: 'public@gmail.com', tempPassword: again.tempPassword, newPassword: 'newpassword9' });
  assert.ok(done.token);
  T.public = done.token;
  assert.equal(done.user.mustChange, false);
  T.public = done.token;
  assert.ok((await call('POST', '/api/login', { email: 'public@gmail.com', password: 'newpassword9' })).token);
});

test('M2 임시 비밀번호: 만료 시각이 생기기 전에 재설정된 계정은 서버를 올린 때부터 24시간을 줌', async () => {
  const dbPath = join(mkdtempSync(join(tmpdir(), 'room-reset-')), 'rooms.db');
  let s = createRoomServer({ dbPath, rateLimit: false });
  await new Promise((r) => s.server.listen(0, '127.0.0.1', r));
  await request(`http://127.0.0.1:${s.server.address().port}`, 'POST', '/api/signup', { email: 'a@example.com', name: '가', password: 'password-test-1' });
  s.db.prepare('UPDATE users SET must_change = 1, reset_at = NULL, reset_by = NULL').run(); // 예전 서버에서 재설정된 모양
  await s.close();
  s.db.close();
  s = createRoomServer({ dbPath, rateLimit: false });
  const row = s.db.prepare('SELECT must_change, reset_at FROM users WHERE id = 1').get();
  assert.equal(row.must_change, 1);
  assert.ok(Math.abs(Date.now() - new Date(row.reset_at).getTime()) < 5000);
  await new Promise((r) => s.server.listen(0, '127.0.0.1', r));
  const r = await request(`http://127.0.0.1:${s.server.address().port}`, 'POST', '/api/login', { email: 'a@example.com', password: 'password-test-1' });
  assert.equal(r.error.code, 'must_change'); // 바로 만료되지 않음
  assert.equal(r.error.detail.resetBy, ''); // 누가 했는지는 남아 있지 않음
  await s.close();
});

test('L2 승인 대기·중지 계정은 비밀번호를 재설정할 수 없고, 승인되면 자기 비밀번호로 들어옴', async () => {
  await call('POST', '/api/signup', { email: 'wait@gmail.com', name: '대기자', password: 'password-test-3' });
  const waitId = (await call('GET', '/api/admin/users', null, T.admin)).users.find((u) => u.email === 'wait@gmail.com').id;
  const r = await call('POST', `/api/admin/users/${waitId}/reset-password`, {}, T.admin);
  assert.equal(r.status, 400);
  assert.equal(r.error.code, 'not_active');
  assert.match(r.error.message, /승인 대기/);
  assert.equal(r.tempPassword, undefined);
  // 대기 계정이 새 비밀번호 정하기를 불러도 "중지된 계정"이 아니라 승인 대기로 안내
  assert.equal((await call('POST', '/api/password/reset-finish', { email: 'wait@gmail.com', tempPassword: 'password-test-3', newPassword: 'newpassword11' })).error.code, 'pending');
  await call('POST', `/api/admin/users/${waitId}`, { status: 'active', orgAdmin: false }, T.admin);
  assert.ok((await call('POST', '/api/login', { email: 'wait@gmail.com', password: 'password-test-3' })).token);
  // 중지된 계정도 재설정하지 않음
  await call('POST', `/api/admin/users/${waitId}`, { status: 'disabled' }, T.admin);
  const d = await call('POST', `/api/admin/users/${waitId}/reset-password`, {}, T.admin);
  assert.equal(d.error.code, 'not_active');
  assert.match(d.error.message, /중지/);
});

test('M3 가입 승인: 회사 메일 도메인을 정하지 않은 서버는 승인을 끌 수 없음', async () => {
  const s = createRoomServer({ rateLimit: false });
  await new Promise((r) => s.server.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${s.server.address().port}`;
  await request(at, 'POST', '/api/signup', { email: 'admin@any.test', name: '관리자', password: 'password-test-1' });
  const admin = (await request(at, 'POST', '/api/login', { email: 'admin@any.test', password: 'password-test-1' })).token;
  const off = await request(at, 'PATCH', '/api/admin/settings', { signupApproval: false }, admin);
  assert.equal(off.status, 400);
  assert.equal(off.error.code, 'no_domain');
  assert.equal((await request(at, 'GET', '/api/health')).signupApproval, true);
  assert.equal((await request(at, 'PATCH', '/api/admin/settings', { signupApproval: true }, admin)).settings.signupApproval, true);
  // 예전 서버에서 이미 꺼 둔 값이 남아 있어도 켜진 것으로 봄
  s.db.prepare("INSERT INTO meta (key, value) VALUES ('signup_approval', '0') ON CONFLICT(key) DO UPDATE SET value = '0'").run();
  assert.equal((await request(at, 'GET', '/api/health')).signupApproval, true);
  assert.equal((await request(at, 'GET', '/api/admin/settings', null, admin)).settings.signupApproval, true);
  assert.equal((await request(at, 'POST', '/api/signup', { email: 'who@any.test', name: '누구', password: 'password-test-2' })).user.status, 'pending');
  assert.ok((await (await fetch(`${at}/`)).text()).length > 0);
  await s.close();
});

test('M3 가입 횟수 제한: 접속 주소(IP)마다 1시간에 5번, 넘으면 안내와 함께 거절', async () => {
  const s = createRoomServer({ rateLimit: true, trustProxy: true, allowedDomain: 'corp.example' });
  await new Promise((r) => s.server.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${s.server.address().port}`;
  const signup = (n, ip = '10.0.0.7', email = `u${n}@corp.example`) => request(at, 'POST', '/api/signup', { email, name: `사람${n}`, password: 'password-test-1' }, null, { ...NEW_APP, 'X-Forwarded-For': ip });
  assert.equal((await signup(1)).status, 200);
  assert.equal((await signup(2)).status, 200);
  assert.equal((await signup(2)).error.code, 'exists'); // 이미 가입한 메일인지 묻는 것도 셈(3번째)
  // 형식이 틀려 돌려보낸 요청은 세지 않음
  for (const email of ['not-mail', 'x@other.example']) assert.equal((await signup(0, '10.0.0.7', email)).status, 400);
  // 짧은 비밀번호는 앱이 서버에 보내기 전에 돌려보내고, 열쇠 값의 모양이 틀린 요청은 서버가 세지 않고 돌려보냄
  assert.equal((await request(at, 'POST', '/api/signup', { email: 'short@corp.example', name: '짧음', password: '1234' }, null, { ...NEW_APP, 'X-Forwarded-For': '10.0.0.7' })).error.code, 'weak_password');
  assert.equal((await rawRequest(at, 'POST', '/api/signup', { email: 'short@corp.example', name: '짧음', kdfSalt: 'x', kdfN: 16384, loginKey: 'y', publicKey: 'z', encPrivateKey: 'w' }, null, { ...NEW_APP, 'X-Forwarded-For': '10.0.0.7' })).error.code, 'bad_account_keys');
  assert.equal((await signup(4)).status, 200);
  assert.equal((await signup(5)).status, 200);
  const over = await signup(6);
  assert.equal(over.status, 429);
  assert.equal(over.error.code, 'signup_limited');
  assert.match(over.error.message, /1시간에 5번까지/);
  assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM users WHERE email = 'u6@corp.example'").get().n, 0);
  // 다른 접속 주소는 따로 셈
  assert.equal((await signup(7, '10.0.0.8')).status, 200);
  // 로그인은 이 제한과 관계없음
  assert.ok((await request(at, 'POST', '/api/login', { email: 'u1@corp.example', password: 'password-test-1' }, null, { ...NEW_APP, 'X-Forwarded-For': '10.0.0.7' })).token);
  await s.close();
});

test('L1 중지된 공간 관리자: 쓸 수 있는 관리자가 남아 있으면 관리자 해제도, 빼기도 됨', async () => {
  const peer = await call('POST', '/api/signup', { email: 'peer@example.com', name: '운영 동료', password: 'password-test-2' });
  assert.equal((await rawRequest(base, 'PATCH', `/api/org/users/${peer.user.id}`, { status: 'active' }, T.back)).status, 200);
  ID.peer = peer.user.id;
  T.peer = (await call('POST', '/api/login', { email: 'peer@example.com', password: 'password-test-2' })).token;
  const sp = (await call('POST', '/api/spaces', { name: '운영팀' }, T.back)).space;
  await call('POST', `/api/spaces/${sp.id}/members`, { userId: ID.peer, isAdmin: true }, T.back);
  await call('POST', `/api/spaces/${sp.id}/members`, { userId: ID.peer }, T.back);
  await call('POST', `/api/spaces/${sp.id}/members`, { userId: ID.out }, T.back);
  await call('POST', `/api/admin/users/${ID.peer}`, { status: 'disabled' }, T.admin);
  // 관리할 수 있는 사람의 목록에는 중지된 계정도 보임(일반 구성원에게는 안 보임)
  const forAdmin = (await call('GET', `/api/spaces/${sp.id}/members`, null, T.back)).members;
  assert.deepEqual(forAdmin.find((m) => m.id === ID.peer) && [forAdmin.find((m) => m.id === ID.peer).disabled, forAdmin.find((m) => m.id === ID.peer).spaceAdmin], [true, true]);
  assert.ok(!(await call('GET', `/api/spaces/${sp.id}/members`, null, T.out)).members.some((m) => m.id === ID.peer));
  // 관리자 해제 → 다시 지정(DB) → 빼기
  assert.equal((await call('PATCH', `/api/spaces/${sp.id}/members/${ID.peer}`, { isAdmin: false }, T.back)).status, 200);
  srv.db.prepare('UPDATE space_members SET is_admin = 1 WHERE space_id = ? AND user_id = ?').run(sp.id, ID.peer);
  assert.equal((await call('DELETE', `/api/spaces/${sp.id}/members/${ID.peer}`, null, T.back)).status, 200);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM space_members WHERE space_id = ? AND user_id = ?').get(sp.id, ID.peer).n, 0);
  // 쓸 수 있는 마지막 관리자는 여전히 보호됨
  assert.equal((await call('PATCH', `/api/spaces/${sp.id}/members/${ID.back}`, { isAdmin: false }, T.back)).error.code, 'last_space_admin');
  assert.equal((await call('DELETE', `/api/spaces/${sp.id}/members/${ID.back}`, null, T.back)).error.code, 'last_space_admin');
  await call('POST', `/api/admin/users/${ID.out}`, { status: 'active', orgAdmin: false }, T.admin);
  T.out = (await call('POST', '/api/login', { email: 'out@example.com', password: 'password-test-2' })).token;
});

test('L4 옛 앱(종단간 암호화 전): 요청과 소켓을 받지 않고 업데이트를 알림, 새 버전이 있는지는 계속 알려 줌', async () => {
  const room = (await call('POST', '/api/rooms', { title: '옛 앱 방', visibility: 'public', spaceId: S.team, invite: [{ userId: ID.out }] }, T.pub)).room;
  await call('POST', `/api/rooms/${room.id}/join`, { ai: 'claude' }, T.pub);
  await call('POST', `/api/rooms/${room.id}/join`, { ai: 'claude' }, T.out);
  const post = (token, body, extra = {}) => call('POST', `/api/rooms/${room.id}/messages`, { kind: 'chat', body, ...extra }, token);
  const rootResponse = await post(T.pub, '한퍼블의 원글');
  assert.equal(rootResponse.status, 200, JSON.stringify(rootResponse));
  const root = rootResponse.messages[0];
  const sNew = await ws(T.pub);
  // 옛 앱의 소켓(통신 판 번호 없음, 2)은 로그인이 맞아도 받지 않고 4401 로 닫음(로그인 화면으로 가서 업데이트 안내를 받게)
  for (const query of ['', '&proto=2']) {
    const closed = await new Promise((resolve) => {
      const s = new WebSocket(`${base.replace('http', 'ws')}/ws?token=${T.pub}${query}`);
      s.on('close', (code, reason) => resolve([code, String(reason)]));
    });
    assert.deepEqual(closed, [4401, 'update_required']);
  }
  const reply = (await post(T.out, '관리자의 댓글', { threadId: root.id })).messages[0];
  const plain = (await post(T.out, '관리자의 본문 글')).messages[0];
  await wait(80);
  // 지금 앱: 방 목록의 안 읽음은 본문 1 + 댓글 1, 댓글도 이벤트와 알림으로 옴
  const unread = async () => (await call('GET', '/api/rooms', null, T.pub)).rooms.find((r) => r.id === room.id).unread;
  assert.equal(await unread(), 2);
  assert.deepEqual(sNew.events.filter((e) => e.event === 'message.created').map((e) => e.data.id), [reply.id, plain.id]);
  assert.ok(notifies(sNew).some((e) => e.kind === 'thread' && e.threadId === root.id));
  // 옛 앱의 요청은 로그인돼 있어도, 로그인·가입이어도 받지 않고 업데이트를 알림(헤더 없음 = 0.3.0, 2 = 0.4.0)
  for (const proto of [null, '2']) {
    for (const [method, path, body, token] of [
      ['GET', '/api/rooms', null, T.pub], ['POST', `/api/rooms/${room.id}/read`, { lastId: plain.id }, T.pub], ['GET', '/api/me', null, T.pub],
      ['POST', '/api/login', { email: 'pub@gmail.com', password: 'password-test-2' }, null], ['POST', '/api/signup', { email: 'old@gmail.com', name: '옛앱', password: 'password-test-2' }, null],
    ]) {
      const r = await oldCall(method, path, body, token, proto);
      assert.equal(r.status, 426, `${proto} ${path}`);
      assert.equal(r.error.code, 'update_required');
      assert.match(r.error.message, /업데이트해야/);
    }
    // 새 버전이 있는지는 계속 물을 수 있음(/api/health)
    assert.equal((await oldCall('GET', '/api/health', null, null, proto)).ok, true);
  }
  assert.equal(await unread(), 2); // 옛 앱의 읽음 요청은 반영되지 않음
  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM users WHERE email = 'old@gmail.com'").get().n, 0);
  // 통신 판 번호는 맞는데 비밀번호를 그대로 보낸 요청도 받지 않음(서버는 비밀번호를 받지 않음)
  for (const [method, path, body, token] of [
    ['POST', '/api/login', { email: 'pub@gmail.com', password: 'password-test-2' }, null], ['POST', '/api/signup', { email: 'old@gmail.com', name: '옛앱', password: 'password-test-2' }, null],
    ['PATCH', '/api/me', { currentPassword: 'password-test-2', newPassword: 'password-test-3' }, T.pub], ['POST', '/api/password/reset-finish', { email: 'pub@gmail.com', tempPassword: 'a', newPassword: 'b' }, null],
  ]) assert.equal((await rawRequest(base, method, path, body, token)).error.code, 'update_required', path);
  sNew.close();
});

test('L5 구성원이 없는 방(혼자 있던 사람이 공간에서 빠져 보관됨): 지우지 않고, 만든 사람(공간에 다시 들어온 뒤)이나 서버 관리자가 다시 열 수 있음', async () => {
  const sp = (await call('POST', '/api/spaces', { name: '기획팀' }, T.back)).space;
  await call('POST', `/api/spaces/${sp.id}/members`, { userId: ID.pub, isAdmin: true }, T.back);
  const room = (await call('POST', '/api/rooms', { title: '혼자 쓰던 방', visibility: 'private', spaceId: sp.id }, T.back)).room;
  await call('POST', `/api/rooms/${room.id}/messages`, { kind: 'chat', body: '혼자 적어 둔 메모' }, T.back);
  const orphans = async (token) => (await call('GET', `/api/spaces/${sp.id}/orphan-rooms`, null, token));
  assert.equal((await orphans(T.admin)).status, 404);

  // 만든 사람이 공간에서 빠지면 방은 보관된 채 구성원 없이 남음(글과 그 사람 몫의 열쇠 줄도 그대로: 다시 열었을 때 방의 상태를 풀 수 있게)
  const removedOwner = await call('DELETE', `/api/spaces/${sp.id}/members/${ID.back}`, null, T.back);
  assert.equal(removedOwner.status, 200, JSON.stringify(removedOwner));
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM members WHERE room_id = ?').get(room.id).n, 0);
  assert.equal(srv.db.prepare('SELECT archived FROM rooms WHERE id = ?').get(room.id).archived, 1);
  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM messages WHERE room_id = ? AND kind = 'chat'").get(room.id).n, 1);
  assert.ok(srv.db.prepare('SELECT COUNT(*) AS n FROM room_keys WHERE room_id = ? AND user_id = ?').get(room.id, ID.back).n >= 1);
  // 서버를 켤 때의 정리도 보관된 방은 건드리지 않음
  assert.deepEqual(srv.purgeEmpty(), { rooms: 0, messages: 0, failed: 0 });
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM rooms WHERE id = ?').get(room.id).n, 1);
  // 초대 전용이어도 이 길(다시 열기)만은 초대 없이 들어감. 스스로 들어가기(join)는 여전히 안 됨
  assert.equal((await rawRequest(base, 'POST', `/api/rooms/${room.id}/join`, { ai: 'none' }, T.admin)).error.code, 'invite_only');
  // 서버 관리자(그 공간 구성원)는 목록에서 봄. 다른 구성원·공간 밖의 사람·공간 밖의 서버 관리자는 못 봄
  // 회사 공간의 다른 관리자도 만든 사람의 보관 방은 보지 못함
  assert.deepEqual((await orphans(T.pub)).rooms, []);
  assert.deepEqual((await orphans(T.back)).rooms.map((r) => r.id), [room.id]);
  assert.equal((await orphans(T.adm2)).status, 404);
  const reopenedByCompany = await call('POST', `/api/rooms/${room.id}/reopen`, {}, T.pub);
  assert.equal(reopenedByCompany.status, 200, JSON.stringify({ response: reopenedByCompany, members: srv.db.prepare('SELECT * FROM members WHERE room_id = ?').all(room.id) }));
  // 다음 단계에서 만든 사람 복구 경로도 검증할 수 있도록 회사 관리자의 재개를 다시 보관 상태로 돌림
  srv.db.prepare('DELETE FROM members WHERE room_id = ?').run(room.id);
  srv.db.prepare('UPDATE rooms SET archived = 1 WHERE id = ?').run(room.id);
  for (const k of ['back', 'adm2']) assert.equal((await call('POST', `/api/rooms/${room.id}/reopen`, {}, T[k])).status, 404);

  // 만든 사람이 공간에 다시 들어오면 스스로 다시 엶: 참여자가 되고 보관이 풀림.
  // 서버가 대화를 보관하고 이 방은 이전 대화 보이기가 켜져 있으므로(기본), 전에 쓴 글이 그대로 보임
  assert.equal((await call('POST', `/api/spaces/${sp.id}/members`, { userId: ID.back }, T.pub)).status, 200);
  assert.deepEqual((await orphans(T.back)).rooms.map((r) => [r.id, r.title, r.createdByName, r.archived]), [[room.id, '혼자 쓰던 방', '회사 관리자', true]]);
  const before = (await audit()).length;
  const snap = await call('POST', `/api/rooms/${room.id}/reopen`, {}, T.back);
  assert.equal(snap.status, 200);
  assert.equal(snap.room.archived, false);
  assert.equal(snap.me.userId, ID.back);
  assert.deepEqual(snap.messages.filter((m) => m.kind === 'chat').map((m) => m.body), ['혼자 적어 둔 메모']);
  assert.equal(srv.db.prepare('SELECT from_id FROM members WHERE room_id = ? AND user_id = ?').get(room.id, ID.back).from_id, 0);
  assert.equal(snap.unreadCount, 0); // 이전 글이 안 읽은 글로 쏟아지지 않음
  assert.equal((await call('POST', `/api/rooms/${room.id}/messages`, { kind: 'chat', body: '다시 연 뒤의 메모' }, T.back)).status, 200);
  assert.deepEqual((await call('GET', `/api/rooms/${room.id}`, null, T.back)).messages.map((m) => m.body), ['혼자 적어 둔 메모', '채널에서 나갔어요.', '채널에 들어왔어요.', '채널에 들어왔어요.', '다시 연 뒤의 메모']);
  const reopenedRooms = await call('GET', '/api/rooms', null, T.back);
  assert.equal(reopenedRooms.status, 200, JSON.stringify(reopenedRooms));
  assert.ok(reopenedRooms.rooms.some((r) => r.id === room.id));
  assert.equal((await audit()).length, before); // 자기 방을 다시 연 것은 감사 기록에 남기지 않음
  assert.equal((await orphans(T.admin)).status, 404);
  // 참여자가 있는 방은 서버 관리자도 이 길로 못 들어감(구성원이 아닌 사람에게는 없는 방과 같은 응답). 구성원 본인이 부르면 has_members
  assert.deepEqual([(await call('POST', `/api/rooms/${room.id}/reopen`, {}, T.admin)).error.code, (await call('POST', '/api/rooms/999999/reopen', {}, T.admin)).error.code], ['no_room', 'no_room']);
  assert.equal((await call('POST', `/api/rooms/${room.id}/reopen`, {}, T.back)).error.code, 'has_members');
  assert.equal((await call('GET', `/api/rooms/${room.id}`, null, T.admin)).status, 404);

  // 다시 빠진 뒤 회사 관리자가 엶: 회사 내부 관리 권한으로 처리하고 앱 관리자는 접근하지 못함
  await call('DELETE', `/api/spaces/${sp.id}/members/${ID.back}`, null, T.back);
  const opened = await call('POST', `/api/rooms/${room.id}/reopen`, {}, T.pub);
  assert.equal(opened.status, 200);
  assert.equal(opened.me.userId, ID.pub);
  // 1:1 대화·구성원이 있는 방은 대상이 아님
  const dm = await call('POST', '/api/dm', { userId: ID.back }, T.pub);
  assert.equal(dm.status, 200, JSON.stringify(dm));
  assert.equal((await call('POST', `/api/rooms/${dm.room.id}/reopen`, {}, T.pub)).status, 404);

  // 다시 쓸 수 있는 상태가 되었고, 다음 회귀 시험을 위해 만든 사람을 복귀시킴
  assert.equal((await call('POST', `/api/spaces/${sp.id}/members`, { userId: ID.back }, T.pub)).status, 200);
});

test('L6 방 만들기: spaceId 가 숫자가 아니거나 없는 공간이면 400, 값을 주지 않을 때만 전체 공간', async () => {
  const count = () => srv.db.prepare('SELECT COUNT(*) AS n FROM rooms').get().n;
  const n = count();
  for (const spaceId of ['abc', '12abc', '', 0, -1, 1.5, true, {}, [S.all], 999999, '999999']) {
    const r = await call('POST', '/api/rooms', { title: '잘못된 공간', spaceId }, T.back);
    assert.equal(r.status, 400, JSON.stringify(spaceId));
    assert.equal(r.error.code, 'bad_space');
  }
  assert.equal(count(), n); // 조용히 전체 공간에 만들어지지 않음
  // 값을 주지 않거나(예전 앱) null 이면 전체 공간, 숫자나 숫자 글자면 그 공간
  assert.equal((await call('POST', '/api/rooms', { title: '공간 없이' }, T.admin)).room.spaceId, S.all);
  assert.equal((await call('POST', '/api/rooms', { title: '공간 null', spaceId: null }, T.admin)).room.spaceId, S.all);
  assert.equal((await call('POST', '/api/rooms', { title: '숫자', spaceId: S.team }, T.back)).room.spaceId, S.team);
  assert.equal((await call('POST', '/api/rooms', { title: '숫자 글자', spaceId: String(S.team) }, T.back)).room.spaceId, S.team);
});

test('L7 보관 권한(canArchive): 앱 관리자는 회사 공간을 만들 수 없고 회사 관리자가 소유한다', async () => {
  assert.equal((await call('POST', '/api/spaces', { name: '앱 관리자가 만들 수 없는 회사 공간' }, T.admin)).status, 403);
  // 일반 구성원(공간·서버 관리자가 아님): 이 시험에서 새로 가입해 승인
  const signed = await call('POST', '/api/signup', { email: 'plain@example.com', name: '보통구성원', password: 'password-test-2' });
  assert.equal((await rawRequest(base, 'PATCH', `/api/org/users/${signed.user.id}`, { status: 'active' }, T.back)).status, 200);
  ID.plain = signed.user.id;
  T.plain = (await call('POST', '/api/login', { email: 'plain@example.com', password: 'password-test-2' })).token;
  const sp = (await call('POST', '/api/spaces', { name: '보관권한팀' }, T.back)).space;
  for (const k of ['pub', 'plain']) await call('POST', `/api/spaces/${sp.id}/members`, { userId: ID[k] }, T.back);
  await call('PATCH', `/api/spaces/${sp.id}/members/${ID.pub}`, { isAdmin: true }, T.back);
  const room = (await call('POST', '/api/rooms', { title: '운영 채널', visibility: 'private', spaceId: sp.id, invite: [{ userId: ID.pub }, { userId: ID.plain }] }, T.back)).room;
  for (const k of ['pub', 'plain']) await call('POST', `/api/rooms/${room.id}/join`, { ai: 'none' }, T[k]);
  const row = async (k, archived = false) => (await call('GET', `/api/rooms${archived ? '?archived=1' : ''}`, null, T[k])).rooms.find((r) => r.id === room.id);
  const snapOf = async (k) => (await call('GET', `/api/rooms/${room.id}`, null, T[k])).canArchive;

  // 만든 사람이 공간에 있으면: 만든 사람만 true(공간 관리자·일반 구성원은 false)
  assert.deepEqual([(await row('back')).canArchive, (await row('pub')).canArchive, (await row('plain')).canArchive], [true, false, false]);
  assert.deepEqual([await snapOf('back'), await snapOf('pub'), await snapOf('plain')], [true, false, false]);

  // 만든 사람이 공간에서 빠지면: 그 공간의 관리자가 true, 일반 구성원은 그대로 false
  assert.equal((await call('DELETE', `/api/spaces/${sp.id}/members/${ID.back}`, null, T.back)).status, 200);
  assert.deepEqual([(await row('pub')).canArchive, (await row('plain')).canArchive], [true, false]);
  assert.deepEqual([await snapOf('pub'), await snapOf('plain')], [true, false]);
  // 판정이 서버의 실제 허용과 같음: 일반 구성원은 거절, 공간 관리자는 보관과 해제가 됨. 보관된 목록 줄에도 실림
  assert.equal((await call('PATCH', `/api/rooms/${room.id}`, { archived: true }, T.plain)).error.code, 'not_owner');
  assert.equal((await call('PATCH', `/api/rooms/${room.id}`, { archived: true }, T.pub)).status, 200);
  assert.equal((await row('pub', true)).canArchive, true);
  assert.equal((await row('plain', true)).canArchive, false);
  assert.equal((await call('PATCH', `/api/rooms/${room.id}`, { archived: false }, T.pub)).status, 200);

  // 1:1 대화는 보관하지 않으므로 false
  const dm = await call('POST', '/api/dm', { userId: ID.plain }, T.pub);
  assert.equal((await call('GET', '/api/rooms', null, T.pub)).rooms.find((r) => r.id === dm.room.id).canArchive, false);
  assert.equal((await call('GET', `/api/rooms/${dm.room.id}`, null, T.pub)).canArchive, false);
});

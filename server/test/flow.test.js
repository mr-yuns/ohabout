import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { appClient, fileTransport } from './support/client.js';
import { createRoomServer } from '../src/server.js';

let srv, base;
const T = {};
before(async () => {
  srv = createRoomServer({ rateLimit: false, presenceAwayMs: 0, presencePerMin: 1000 });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
});
after(() => srv.close());

// 앱이 하듯 비밀번호를 로그인용 값으로 바꿔 보냅니다(support/client.js).
const call = appClient(rawCall, { files: fileTransport(() => base) });
async function rawCall(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json()) };
}
const ws = (token) => new Promise((resolve) => {
  // 앱처럼 주소에 토큰을 싣지 않고 붙은 뒤 첫 메시지로 인증합니다(주소에 토큰을 실은 연결은 서버가 받지 않음). hello 가 오면 연결된 것입니다.
  const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
  s.events = [];
  s.on('message', (raw) => { const m = JSON.parse(raw); s.events.push(m); if (m.type === 'hello') resolve(s); });
  s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: 3 })));
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// 이미 받은 이벤트와 혼동하지 않도록 이번 동작에서 새로 도착하는 메시지만 기다립니다.
const waitEvent = (socket, match, timeout = 2000) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => { socket.off('message', onMessage); reject(new Error('소켓 이벤트를 기다리다 시간 초과')); }, timeout);
  const onMessage = (raw) => {
    const event = JSON.parse(raw);
    if (!match(event)) return;
    clearTimeout(timer);
    socket.off('message', onMessage);
    resolve(event);
  };
  socket.on('message', onMessage);
});
function waitPong(socket) {
  const pong = waitEvent(socket, (event) => event.type === 'pong');
  socket.send(JSON.stringify({ type: 'ping' }));
  return pong;
}

test('가입·승인·관리자', async () => {
  const a = await call('POST', '/api/signup', { email: 'plan@example.com', name: '정기획', password: 'password-test-1', title: '기획자' });
  assert.equal(a.user.isAdmin, true);
  const lead = { email: 'lead@example.com', name: '회사 대표', password: 'company-test-approval' };
  const company = await call('POST', '/api/signup', lead);
  for (const [email, name] of [['back@example.com', '윤백엔드'], ['pub@example.com', '한퍼블'], ['out@example.com', '외부인']]) {
    const r = await call('POST', '/api/signup', { email, name, password: 'password-test-2' });
    assert.equal(r.user.status, 'pending');
  }
  assert.equal((await call('POST', '/api/login', { email: 'back@example.com', password: 'password-test-2' })).code ?? (await call('POST', '/api/login', { email: 'back@example.com', password: 'password-test-2' })).error.code, 'pending');
  T.plan = (await call('POST', '/api/login', { email: 'plan@example.com', password: 'password-test-1' })).token;
  const all = (await call('GET', '/api/admin/users', null, T.plan)).users;
  const userId = (key) => all.find((user) => user.email === `${key}@example.com`).id;
  assert.equal((await call('POST', `/api/admin/users/${company.user.id}`, { status: 'active' }, T.plan)).status, 200);
  T.org = (await call('POST', '/api/login', lead)).token;
  for (const key of ['back', 'pub', 'out']) assert.equal((await rawCall('PATCH', `/api/org/users/${userId(key)}`, { status: 'active' }, T.org)).status, 200);
  T.back = (await call('POST', '/api/login', { email: 'back@example.com', password: 'password-test-2' })).token;
  T.pub = (await call('POST', '/api/login', { email: 'pub@example.com', password: 'password-test-2' })).token;
  T.out = (await call('POST', '/api/login', { email: 'out@example.com', password: 'password-test-2' })).token;
  T.ids = Object.fromEntries((await call('GET', '/api/users?q=', null, T.plan)).users.map((u) => [u.email.split('@')[0], u.id]));
  assert.equal((await call('POST', `/api/admin/users/${T.ids.plan}`, { isAdmin: false }, T.plan)).status, 400); // 마지막 관리자
  assert.equal((await call('GET', '/api/admin/users', null, T.back)).status, 403);
});

test('누구와도 협의: 사람에게 질문 → AI 초안 → (판정 필요 시) 판정', async () => {
  const snap = await call('POST', '/api/rooms', { title: 'Health Check', kind: 'feature', visibility: 'public', role: '기획', ai: 'codex' }, T.plan);
  const roomId = snap.room.id;
  T.room = roomId;
  assert.deepEqual(snap.room.stages.map((x) => x.label), ['기획(기술검토 포함)', '디자인 결정', '프론트 전달', '구현', '검증·확정']); // 내장 기본값(기능 개발)
  assert.equal(snap.room.stage, snap.room.stages[0].id);
  await call('POST', `/api/rooms/${roomId}/join`, { role: '백엔드', ai: 'claude' }, T.back);
  await call('POST', `/api/rooms/${roomId}/join`, { role: '퍼블리싱', ai: 'claude' }, T.pub);

  const sb = await ws(T.back);
  const sp = await ws(T.plan);

  // 판정이 필요한 기술 질문
  const q1 = (await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'question', targetUserId: T.ids.back, asAi: true, body: '@윤백엔드 발송 이력 조회가 가능한가요?', meta: { needsDecision: true } }, T.plan)).messages[0];
  assert.equal(q1.meta.hop, 1);
  assert.deepEqual(q1.meta.mentions, [T.ids.back]);
  assert.equal((await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'ai_draft', asAi: true, parentId: q1.id, body: 'x' }, T.pub)).status, 403);
  const d1 = await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'ai_draft', asAi: true, parentId: q1.id, body: '조회 API를 추가하면 가능합니다.', meta: { title: '발송 이력 조회', sources: 'a.js' } }, T.back);
  assert.equal(d1.messages.length, 2);
  const req = d1.messages[1];
  assert.equal(req.kind, 'decision_request');
  assert.equal(req.targetUserId, T.ids.back);

  // 열린 질문 목록(AI 실행부가 밀린 질문을 찾을 때 씀)
  assert.equal((await call('GET', `/api/rooms/${roomId}/open-questions`, null, T.back)).questions.length, 0);

  // 판정 권한: 요청받은 사람만
  assert.equal((await call('POST', `/api/rooms/${roomId}/decisions`, { requestId: req.id, outcome: 'approve' }, T.pub)).status, 403);
  const dec = await call('POST', `/api/rooms/${roomId}/decisions`, { requestId: req.id, outcome: 'conditional', note: '일부 채널만' }, T.back);
  assert.equal(dec.decision.outcome, 'conditional');
  assert.equal(dec.message.targetUserId, T.ids.plan);

  // 판정 없이 답만 받는 질문(기획 → 퍼블리싱)
  const q2 = (await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'question', targetUserId: T.ids.pub, body: '빈 상태 문구 어디에 두나요?' }, T.plan)).messages[0];
  assert.equal((await call('GET', `/api/rooms/${roomId}/open-questions`, null, T.pub)).questions.length, 1);
  const d2 = await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'ai_draft', asAi: true, parentId: q2.id, body: '공용 NoData 아래 캡션입니다.' }, T.pub);
  assert.equal(d2.messages.length, 1);

  await wait(80);
  assert.ok(sb.events.some((e) => e.type === 'notify' && e.kind === 'question'));
  assert.ok(sb.events.some((e) => e.type === 'notify' && e.kind === 'mention'));
  assert.ok(sp.events.some((e) => e.type === 'notify' && e.kind === 'decision'));
  assert.ok(sp.events.some((e) => e.type === 'notify' && e.kind === 'answer'));
  sb.close();
  sp.close();
});

test('읽음 표시·수정·삭제·검색', async () => {
  const roomId = T.room;
  const list = (await call('GET', '/api/rooms', null, T.pub)).rooms.find((r) => r.id === roomId);
  assert.ok(list.unread > 0);
  const snap = await call('GET', `/api/rooms/${roomId}`, null, T.pub);
  await call('POST', `/api/rooms/${roomId}/read`, { lastId: snap.messages.at(-1).id }, T.pub);
  assert.equal((await call('GET', '/api/rooms', null, T.pub)).rooms.find((r) => r.id === roomId).unread, 0);

  const m = (await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'chat', body: '오타 있는 글' }, T.pub)).messages[0];
  assert.equal((await call('PATCH', `/api/rooms/${roomId}/messages/${m.id}`, { body: '고친 글' }, T.back)).status, 403);
  assert.equal((await call('PATCH', `/api/rooms/${roomId}/messages/${m.id}`, { body: '고친 글' }, T.pub)).message.body, '고친 글');
  assert.equal((await call('DELETE', `/api/rooms/${roomId}/messages/${m.id}`, null, T.pub)).message.deleted, true);

  // 서버에는 글 찾기가 없습니다(본문을 읽을 수 없음). 찾기는 앱이 받아 푼 글에서 합니다.
  assert.equal((await call('GET', `/api/search?q=${encodeURIComponent('발송 이력')}`, null, T.pub)).status, 404);
});

test('비공개 방·초대·나가기·보관', async () => {
  const snap = await call('POST', '/api/rooms', { title: '비공개 협의', visibility: 'private', role: '기획', ai: 'none', invite: [{ userId: T.ids.pub, role: '퍼블리싱' }] }, T.plan);
  const roomId = snap.room.id;
  assert.equal((await call('GET', `/api/rooms/${roomId}`, null, T.out)).status, 404);
  assert.ok(!(await call('GET', '/api/rooms', null, T.out)).rooms.some((r) => r.id === roomId));
  assert.equal((await call('GET', `/api/rooms/${roomId}`, null, T.pub)).status, 200);
  await call('POST', `/api/rooms/${roomId}/members`, { userId: T.ids.out, role: 'QA' }, T.pub);
  assert.equal((await call('GET', `/api/rooms/${roomId}`, null, T.out)).status, 200);
  await call('POST', `/api/rooms/${roomId}/leave`, null, T.out);
  assert.equal((await call('GET', `/api/rooms/${roomId}`, null, T.out)).status, 404);
  await call('PATCH', `/api/rooms/${roomId}`, { archived: true }, T.plan);
  assert.ok(!(await call('GET', '/api/rooms', null, T.plan)).rooms.some((r) => r.id === roomId));
  assert.ok((await call('GET', '/api/rooms?archived=1', null, T.plan)).rooms.some((r) => r.id === roomId));
});

test('AI끼리 이어지는 질문 상한과 산출물', async () => {
  const roomId = T.room;
  let parentId = null;
  await call('POST', `/api/rooms/${roomId}/messages`, { body: '사람이 쓴 글(여기부터 다시 셈)' }, T.plan);
  for (let i = 1; i <= 3; i++) {
    const r = await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'question', targetUserId: T.ids.back, asAi: true, parentId, body: `질문 ${i}` }, T.plan);
    parentId = r.messages[0].id;
  }
  assert.equal((await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'question', targetUserId: T.ids.back, asAi: true, parentId, body: '질문 4' }, T.plan)).status, 429);
  const a = await call('POST', `/api/rooms/${roomId}/artifacts`, { kind: '기획 md', title: 'HealthCheck.md', url: 'https://example.com/a.md', status: 'draft' }, T.plan);
  assert.equal(a.artifacts.length, 1);
  assert.equal((await call('POST', `/api/rooms/${roomId}/artifacts`, { kind: 'x', title: 'y', url: 'javascript:alert(1)' }, T.plan)).status, 400);
  const id = a.artifacts[0].id;
  assert.equal((await call('POST', `/api/rooms/${roomId}/artifacts`, { id, kind: '기획 md', title: 'HealthCheck.md', status: 'confirmed' }, T.plan)).artifacts[0].status, 'confirmed');
  assert.equal((await call('DELETE', `/api/rooms/${roomId}/artifacts/${id}`, null, T.plan)).artifacts.length, 0);
});

test('검토 반영: 보관 방 쓰기 막기·공개 범위와 보관은 만든 사람·관리자만 바꿈·다시 답하면 이전 요청 닫기', async () => {
  const roomId = T.room;
  // 공개 범위는 이름처럼 채널 구성원이 바꿔요. 보관은 만든 사람만
  const priv = await call('POST', '/api/rooms', { title: '권한 시험', visibility: 'private', role: '기획', ai: 'none', invite: [{ userId: T.ids.back, role: '백엔드' }] }, T.plan);
  // 공개 범위는 이름·설명처럼 채널 구성원이면 바꿔요(공개 채널, publicChannels.test.js). 틀린 값은 거절
  // 초대받은 구성원은 공개 범위를 바꿀 수 없고(2026-12-13 소유자 결정), 만든 사람은 바꿈
  assert.equal((await call('PATCH', `/api/rooms/${priv.room.id}`, { visibility: 'public' }, T.back)).error.code, 'not_owner');
  assert.equal((await call('PATCH', `/api/rooms/${priv.room.id}`, { visibility: 'public' }, T.plan)).room.visibility, 'public');
  assert.equal((await call('PATCH', `/api/rooms/${priv.room.id}`, { visibility: 'everyone' }, T.plan)).error.code, 'bad_visibility');
  assert.equal((await call('PATCH', `/api/rooms/${priv.room.id}`, { visibility: 'private', title: '권한 시험 2' }, T.plan)).room.visibility, 'private');
  assert.equal((await call('PATCH', `/api/rooms/${priv.room.id}`, { archived: true }, T.back)).error.code, 'not_owner');
  assert.equal((await call('PATCH', `/api/rooms/${priv.room.id}`, { archived: true }, T.plan)).status, 200);
  assert.equal((await call('POST', `/api/rooms/${priv.room.id}/messages`, { kind: 'chat', body: '보관된 방에 쓰기' }, T.plan)).status, 409);

  // 다시 쓴 답이 오면 이전 판정 요청은 닫힘
  const q = (await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'question', targetUserId: T.ids.back, body: '다시 답 시험', meta: { needsDecision: true } }, T.plan)).messages[0];
  const first = (await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'ai_draft', asAi: true, parentId: q.id, body: '첫 답' }, T.back)).messages[1];
  await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'redraft', parentId: first.id, body: '더 봐 주세요' }, T.back);
  const second = (await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'ai_draft', asAi: true, parentId: q.id, body: '고친 답', meta: { redraft: true } }, T.back)).messages[1];
  const snap = await call('GET', `/api/rooms/${roomId}`, null, T.back);
  const openIds = snap.openRequests.map((r) => r.id);
  assert.ok(!openIds.includes(first.id));
  assert.ok(openIds.includes(second.id));
  assert.equal((await call('POST', `/api/rooms/${roomId}/decisions`, { requestId: first.id, outcome: 'approve' }, T.back)).status, 409);
  assert.equal((await call('GET', `/api/rooms/${roomId}/messages/${q.id}`, null, T.back)).message.id, q.id);
});

test('검토 반영: 방의 글·이벤트는 구성원에게만 가고, 구성원이 아닌 사람은 보겠다고 해도 받지 못함', async () => {
  const roomId = T.room;
  const outsider = await ws(T.out);
  await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'chat', body: '안 보는 사람에게는 안 감' }, T.plan);
  await wait(60);
  assert.ok(!outsider.events.some((e) => e.event === 'message.created'));
  outsider.send(JSON.stringify({ type: 'view', roomId }));
  await wait(30);
  // 구성원이 아닌 사람: 보기 구독을 보내도 글·입력 중 표시·방의 어떤 이벤트도 받지 못하고, 방을 읽을 수도 없음
  const typer = await ws(T.plan);
  typer.send(JSON.stringify({ type: 'view', roomId }));
  await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'chat', body: '보겠다고 해도 안 감' }, T.plan);
  typer.send(JSON.stringify({ type: 'typing', roomId }));
  await wait(60);
  assert.deepEqual(outsider.events.filter((e) => e.roomId === roomId), []);
  assert.equal((await call('GET', `/api/rooms/${roomId}`, null, T.out)).error.code, 'no_room');
  typer.close();
  // 이전 대화 보이기를 끈 방에서 구성원이 초대하면 그 뒤의 글부터 받음
  srv.db.prepare('UPDATE rooms SET history_visible = 0 WHERE id = ?').run(roomId);
  assert.equal((await call('POST', `/api/rooms/${roomId}/members`, { userId: T.ids.out }, T.plan)).status, 200);
  await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'chat', body: '들어온 뒤에는 감' }, T.plan);
  await wait(60);
  assert.equal(outsider.events.filter((e) => e.event === 'message.created').length, 1);
  assert.deepEqual((await call('GET', `/api/rooms/${roomId}`, null, T.out)).messages.filter((m) => m.kind !== 'system').map((m) => m.body), ['들어온 뒤에는 감']);
  assert.equal((await call('POST', `/api/rooms/${roomId}/leave`, {}, T.out)).status, 200);
  outsider.close();
});

test('검토 반영: 비밀번호를 바꾸면 다른 세션은 끊김', async () => {
  const other = (await call('POST', '/api/login', { email: 'back@example.com', password: 'password-test-2', client: 'mobile' })).token;
  const cur = (await call('POST', '/api/login', { email: 'back@example.com', password: 'password-test-2' })).token;
  const { user: before } = await call('GET', '/api/me', null, cur);
  const registration = await rawCall('POST', '/api/me/push', { platform: 'ios', token: 'a3'.repeat(32) }, other);
  assert.equal(registration.status, 200, registration.error?.message);
  const pushCount = () => srv.db.prepare('SELECT COUNT(*) AS n FROM push_devices WHERE user_id = ?').get(before.id).n;
  assert.equal(pushCount(), 1);
  const refused = await call('PATCH', '/api/me', {
    name: '저장되지 않아야 하는 이름', statusText: '저장되지 않아야 하는 상태',
    currentPassword: 'incorrect-current-password', newPassword: 'password-test-3',
  }, cur);
  assert.equal(refused.error.code, 'bad_password');
  const { user: unchanged } = await call('GET', '/api/me', null, cur);
  assert.equal(unchanged.name, before.name);
  assert.equal(unchanged.statusText, before.statusText);
  assert.equal((await call('GET', '/api/me', null, other)).status, 200);
  assert.equal(pushCount(), 1);

  const updated = await call('PATCH', '/api/me', {
    name: before.name, statusText: '정상 변경 뒤 저장한 상태',
    currentPassword: 'password-test-2', newPassword: 'password-test-3',
  }, cur);
  assert.equal(updated.status, 200);
  assert.equal(updated.user.statusText, '정상 변경 뒤 저장한 상태');
  assert.equal((await call('GET', '/api/me', null, other)).status, 401);
  assert.equal(pushCount(), 0);
  assert.equal((await call('GET', '/api/me', null, cur)).status, 200);
  assert.equal((await call('POST', '/api/login', { email: 'back@example.com', password: 'password-test-2' })).status, 401);
  assert.equal((await call('POST', '/api/login', { email: 'back@example.com', password: 'password-test-3' })).status, 200);
});

test('2차 검토: 잘못된 요청으로 서버가 죽지 않음', async () => {
  const net = await import('node:net');
  const port = srv.server.address().port;
  await new Promise((resolve) => {
    const c = net.connect(port, '127.0.0.1', () => { c.write('GET // HTTP/1.1\r\nHost: x\r\n\r\n'); });
    c.on('data', () => c.end());
    c.on('close', resolve);
    c.on('error', resolve);
  });
  const bad = await ws(T.back2 || T.plan);
  bad.send('null');
  bad.send('"x"');
  await wait(50);
  bad.close();
  assert.equal((await call('GET', '/api/health')).ok, true);
});

test('2차 검토: 보관된 방·나간 방에서는 내 글도 못 고침, 열린 질문은 닫을 수 있음', async () => {
  const snap = await call('POST', '/api/rooms', { title: '수정 권한 시험', visibility: 'private', role: '기획', ai: 'none', invite: [{ userId: T.ids.out, role: 'QA' }] }, T.plan);
  const roomId = snap.room.id;
  const outTok = (await call('POST', '/api/login', { email: 'out@example.com', password: 'password-test-2' })).token;
  T.out = outTok || T.out;
  const mine = (await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'chat', body: '내 글' }, T.plan)).messages[0];
  const q1 = (await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'question', targetUserId: T.ids.plan, body: '닫을 질문' }, T.out)).messages?.[0];
  if (q1) {
    assert.equal((await call('GET', `/api/rooms/${roomId}/open-questions`, null, T.plan)).questions.length, 1);
    assert.equal((await call('POST', `/api/rooms/${roomId}/messages/${q1.id}/close`, null, T.out)).status, 403);
    assert.equal((await call('POST', `/api/rooms/${roomId}/messages/${q1.id}/close`, null, T.plan)).status, 200);
    assert.equal((await call('GET', `/api/rooms/${roomId}/open-questions`, null, T.plan)).questions.length, 0);
    // 답장으로 답한 질문도 열린 질문에서 빠짐
    const q2 = (await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'question', targetUserId: T.ids.plan, body: '답장으로 답할 질문' }, T.out)).messages[0];
    await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'chat', body: '직접 답합니다', meta: { replyTo: q2.id } }, T.plan);
    assert.equal((await call('GET', `/api/rooms/${roomId}/open-questions`, null, T.plan)).questions.length, 0);
  }
  await call('PATCH', `/api/rooms/${roomId}`, { archived: true }, T.plan);
  assert.equal((await call('PATCH', `/api/rooms/${roomId}/messages/${mine.id}`, { body: '보관 뒤 수정' }, T.plan)).status, 409);
  assert.equal((await call('DELETE', `/api/rooms/${roomId}/messages/${mine.id}`, null, T.plan)).status, 409);
  assert.equal((await call('POST', `/api/rooms/${roomId}/members`, { userId: T.ids.back }, T.plan)).status, 409);
});

test('2차 검토: AI 를 나중에 켜면 그 전 질문은 맡지 않음', async () => {
  const snap = await call('POST', '/api/rooms', { title: 'AI 켜기 시험', visibility: 'public', role: '기획', ai: 'none' }, T.plan);
  const roomId = snap.room.id;
  const backTok = (await call('POST', '/api/login', { email: 'back@example.com', password: 'password-test-3' })).token;
  await call('POST', `/api/rooms/${roomId}/join`, { role: '백엔드', ai: 'claude' }, backTok);
  await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'question', targetUserId: T.ids.plan, body: 'AI 켜기 전 질문' }, backTok);
  await call('POST', `/api/rooms/${roomId}/join`, { role: '기획', ai: 'codex' }, T.plan);
  assert.equal((await call('GET', `/api/rooms/${roomId}/open-questions`, null, T.plan)).questions.length, 0);
  await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'question', targetUserId: T.ids.plan, body: 'AI 켠 뒤 질문' }, backTok);
  assert.equal((await call('GET', `/api/rooms/${roomId}/open-questions`, null, T.plan)).questions.length, 1);
});

// 시험마다 새 사용자를 만들어 씁니다(앞 시험의 토큰 상태에 기대지 않게).
async function newUser(tag, name) {
  const email = `${tag}@example.com`;
  const r = await call('POST', '/api/signup', { email, name, password: 'password-test-9' });
  const approved = await rawCall('PATCH', `/api/org/users/${r.user.id}`, { status: 'active' }, T.org);
  assert.equal(approved.status, 200, approved.error?.message);
  const session = await call('POST', '/api/login', { email, password: 'password-test-9' });
  assert.ok(session.token, session.error?.message);
  return { id: r.user.id, name, token: session.token };
}

test('3차 점검: 한 질문에는 한 기기만 답함(맡기·중복 답 거절)', async () => {
  const a = await newUser('c1', '가질문');
  const b = await newUser('c2', '나답변');
  const roomId = (await call('POST', '/api/rooms', { title: '맡기 시험', visibility: 'public', ai: 'none' }, a.token)).room.id;
  await call('POST', `/api/rooms/${roomId}/join`, { role: '백엔드', ai: 'claude' }, b.token);
  const qn = (await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'question', targetUserId: b.id, body: '가능한가요?', meta: { needsDecision: true } }, a.token)).messages[0];
  assert.equal((await call('POST', `/api/rooms/${roomId}/messages/${qn.id}/claim`, { device: 'mac-1' }, b.token)).ok, true);
  assert.equal((await call('POST', `/api/rooms/${roomId}/messages/${qn.id}/claim`, { device: 'mac-1' }, b.token)).ok, true); // 같은 기기는 다시 맡을 수 있음
  assert.equal((await call('POST', `/api/rooms/${roomId}/messages/${qn.id}/claim`, { device: 'mac-2' }, b.token)).error.code, 'claimed');
  assert.equal((await call('POST', `/api/rooms/${roomId}/messages/${qn.id}/claim`, { device: 'mac-1' }, a.token)).status, 403); // 질문받은 사람만
  // 맡은 기기가 놓으면 다른 기기가 맡을 수 있음
  await call('POST', `/api/rooms/${roomId}/messages/${qn.id}/claim`, { device: 'mac-1', release: true }, b.token);
  assert.equal((await call('POST', `/api/rooms/${roomId}/messages/${qn.id}/claim`, { device: 'mac-2' }, b.token)).ok, true);
  const first = await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'ai_draft', asAi: true, parentId: qn.id, body: '가능합니다.' }, b.token);
  assert.equal(first.messages.length, 2);
  const second = await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'ai_draft', asAi: true, parentId: qn.id, body: '가능합니다(두 번째 기기).' }, b.token);
  assert.equal(second.error.code, 'answered');
  assert.equal((await call('POST', `/api/rooms/${roomId}/messages/${qn.id}/claim`, { device: 'mac-3' }, b.token)).error.code, 'answered');
  // 다시 조사한 답은 받음
  assert.equal((await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'ai_draft', asAi: true, parentId: qn.id, body: '다시 본 답', meta: { redraft: true } }, b.token)).status, 200);
  // 지운 질문에는 답을 올릴 수 없음
  const q2 = (await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'question', targetUserId: b.id, body: '지울 질문' }, a.token)).messages[0];
  await call('DELETE', `/api/rooms/${roomId}/messages/${q2.id}`, null, a.token);
  assert.equal((await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'ai_draft', asAi: true, parentId: q2.id, body: '답' }, b.token)).error.code, 'question_deleted');
});

test('3차 점검: 글자 수 한도는 자르지 않고 거절, 멘션은 고른 사람만', async () => {
  const a = await newUser('m1', '김민수');
  const b = await newUser('m2', '김민수');
  const c = await newUser('m3', '김민');
  const d = await newUser('m4', '최쓴이');
  const roomId = (await call('POST', '/api/rooms', { title: '멘션 시험', visibility: 'public', ai: 'none' }, d.token)).room.id;
  for (const u of [a, b, c]) await call('POST', `/api/rooms/${roomId}/join`, { role: '', ai: 'none' }, u.token);
  const long = await call('POST', `/api/rooms/${roomId}/messages`, { body: '가'.repeat(20001) }, d.token);
  assert.equal(long.error.code, 'too_long');
  assert.equal((await call('POST', `/api/rooms/${roomId}/messages`, { body: '가'.repeat(20000) }, d.token)).messages[0].body.length, 20000);
  // 앱이 고른 사람을 보내면 그 사람만
  const picked = (await call('POST', `/api/rooms/${roomId}/messages`, { body: '@김민수 확인 부탁드려요', mentions: [a.id] }, d.token)).messages[0];
  assert.deepEqual(picked.meta.mentions, [a.id]);
  // 고른 사람 정보가 없으면 같은 이름 모두, 그러나 이름이 앞부분만 같은 사람은 아님
  const plain = (await call('POST', `/api/rooms/${roomId}/messages`, { body: '@김민수 확인 부탁드려요' }, d.token)).messages[0];
  assert.deepEqual(plain.meta.mentions.sort(), [a.id, b.id].sort());
  assert.deepEqual((await call('POST', `/api/rooms/${roomId}/messages`, { body: '@김민 님' }, d.token)).messages[0].meta.mentions, [c.id]);
  // 고치면 부른 사람도 다시 정함
  const edited = (await call('PATCH', `/api/rooms/${roomId}/messages/${picked.id}`, { body: '부른 사람 없음' }, d.token)).message;
  assert.equal(edited.meta.mentions, undefined);
  // 사용 중지된 사람에게는 질문할 수 없고, 참여자 목록에 표시됨
  await call('POST', `/api/admin/users/${c.id}`, { status: 'disabled' }, T.plan);
  assert.equal((await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'question', targetUserId: c.id, body: '질문' }, d.token)).error.code, 'target_disabled');
  assert.equal((await call('GET', `/api/rooms/${roomId}`, null, d.token)).members.find((m) => m.userId === c.id).disabled, true);
});

test('3차 점검: 나가면 내 판정 요청이 닫히고, 마지막 사람은 비공개 방을 못 나감', async () => {
  const a = await newUser('l1', '가질문');
  const b = await newUser('l2', '나답변');
  const roomId = (await call('POST', '/api/rooms', { title: '나가기 시험', visibility: 'private', ai: 'none', invite: [{ userId: b.id }] }, a.token)).room.id;
  await call('POST', `/api/rooms/${roomId}/join`, { role: '', ai: 'claude' }, b.token);
  const qn = (await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'question', targetUserId: b.id, body: '가능?', meta: { needsDecision: true } }, a.token)).messages[0];
  const req = (await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'ai_draft', asAi: true, parentId: qn.id, body: '가능' }, b.token)).messages[1];
  assert.equal((await call('GET', '/api/rooms', null, b.token)).rooms.find((r) => r.id === roomId).openRequests, 1);
  await call('POST', `/api/rooms/${roomId}/leave`, null, b.token);
  const snap = await call('GET', `/api/rooms/${roomId}`, null, a.token);
  assert.equal(snap.openRequests.length, 0);
  assert.equal(snap.messages.find((m) => m.id === req.id).decision.outcome, 'closed');
  assert.equal(snap.decisions.length, 0); // 닫힌 요청은 판정 기록에 넣지 않음
  // 마지막 구성원은 나갈 수 없고(보관해도 같음), 삭제로만 방을 없앱니다(test/roomDelete.test.js).
  assert.equal((await call('POST', `/api/rooms/${roomId}/leave`, null, a.token)).error.code, 'last_member');
  await call('PATCH', `/api/rooms/${roomId}`, { archived: true }, a.token);
  assert.equal((await call('POST', `/api/rooms/${roomId}/leave`, null, a.token)).error.code, 'last_member');
  assert.equal((await call('DELETE', `/api/rooms/${roomId}`, null, a.token)).deleted, true);
  assert.equal((await call('GET', `/api/rooms/${roomId}`, null, a.token)).error.code, 'no_room');
});

test('3차 점검: 오래된 메시지로 바로 가기·읽지 않은 곳부터 열기·앞뒤 쪽 읽기', async () => {
  const a = await newUser('p1', '가쓴이');
  const b = await newUser('p2', '나읽는이');
  const roomId = (await call('POST', '/api/rooms', { title: '쪽 시험', visibility: 'public', ai: 'none' }, a.token)).room.id;
  srv.db.prepare('UPDATE rooms SET history_visible = 0 WHERE id = ?').run(roomId); // 들어왔다는 안내 줄이 쪽 계산에 섞이지 않게(들어온 뒤의 글부터)
  await call('POST', `/api/rooms/${roomId}/join`, { role: '', ai: 'none' }, b.token);
  const ids = [];
  for (let i = 0; i < 400; i++) ids.push(srv.db.prepare("INSERT INTO messages (room_id, kind, author_id, body, created_at) VALUES (?, 'chat', ?, ?, ?)").run(roomId, a.id, `글 ${i}`, new Date().toISOString()).lastInsertRowid);
  // 읽지 않은 글이 최신 한 쪽보다 앞에서 시작하면 그 글 앞뒤부터
  const opened = await call('GET', `/api/rooms/${roomId}`, null, b.token);
  assert.equal(opened.firstUnreadId, Number(ids[0]));
  assert.equal(opened.messages[0].id, Number(ids[0]));
  assert.equal(opened.hasNewer, true);
  // 뒤쪽 더 읽기는 메시지만
  const next = await call('GET', `/api/rooms/${roomId}?after=${opened.messages.at(-1).id}`, null, b.token);
  assert.equal(next.messages[0].id, opened.messages.at(-1).id + 1);
  assert.equal(next.members, undefined);
  // 아주 오래된 메시지 앞뒤
  const mid = Number(ids[150]);
  const around = await call('GET', `/api/rooms/${roomId}?around=${mid}`, null, a.token);
  assert.ok(around.messages.some((m) => m.id === mid));
  assert.equal(around.hasMore, true);
  assert.equal(around.hasNewer, true);
  // 다 읽으면 최신 쪽으로 열림
  await call('POST', `/api/rooms/${roomId}/read`, { lastId: Number(ids.at(-1)) }, b.token);
  const latest = await call('GET', `/api/rooms/${roomId}`, null, b.token);
  assert.equal(latest.firstUnreadId, null);
  assert.equal(latest.messages.at(-1).id, Number(ids.at(-1)));
  assert.equal(latest.hasNewer, false);
});

test('3차 점검: 이벤트는 필요한 화면에만(입력 중·진행은 보는 사람만, 읽음은 내 다른 앱에도, 목록은 한 줄만)', async () => {
  const a = await newUser('e1', '가쓴이');
  const b = await newUser('e2', '나참여');
  const c = await newUser('e3', '다구경');
  const roomId = (await call('POST', '/api/rooms', { title: '이벤트 시험', visibility: 'public', ai: 'none' }, a.token)).room.id;
  await call('POST', `/api/rooms/${roomId}/join`, { role: '', ai: 'claude' }, b.token);
  const sa = await ws(a.token);
  const sb1 = await ws(b.token);
  const sb2 = await ws(b.token);
  const sc = await ws(c.token);
  sa.send(JSON.stringify({ type: 'view', roomId }));
  await waitPong(sa);
  // 입력 중: 방을 보고 있는 화면만 받음
  sb1.send(JSON.stringify({ type: 'typing', roomId }));
  await waitEvent(sa, (e) => e.event === 'typing' && e.roomId === roomId);
  await waitPong(sb2);
  assert.ok(!sb2.events.some((e) => e.event === 'typing'));
  // AI 상태: 앱 두 개 가운데 하나라도 조사 중이면 조사 중
  sb1.send(JSON.stringify({ type: 'ai_status', roomId, status: 'busy' }));
  sb2.send(JSON.stringify({ type: 'ai_status', roomId, status: 'online' }));
  await waitEvent(sa, (e) => e.event === 'member.status' && e.roomId === roomId && e.data?.aiStatus === 'busy');
  assert.equal((await call('GET', `/api/rooms/${roomId}`, null, a.token)).members.find((m) => m.userId === b.id).aiStatus, 'busy');
  sb1.close();
  await waitEvent(sa, (e) => e.event === 'member.status' && e.roomId === roomId && e.data?.aiStatus === 'online');
  assert.equal((await call('GET', `/api/rooms/${roomId}`, null, a.token)).members.find((m) => m.userId === b.id).aiStatus, 'online');
  // 긴 글: 잠긴 글은 자를 수 없어, 보고 있지 않은 화면에도 잠긴 글 전체가 갑니다. 받은 앱이 풀면 전문이 나옵니다.
  const seenEvent = waitEvent(sa, (e) => e.event === 'message.created' && e.roomId === roomId);
  const liteEvent = waitEvent(sb2, (e) => e.event === 'message.created' && e.roomId === roomId);
  await call('POST', `/api/rooms/${roomId}/messages`, { body: '나'.repeat(1000) }, b.token);
  const [seen, lite] = await Promise.all([seenEvent, liteEvent]);
  assert.equal(lite.data.truncated, undefined);
  assert.equal(lite.data.body, seen.data.body);
  assert.ok(!seen.data.body.includes('나나'));
  assert.equal(call.content(a.token).openEvent(seen).data.body.length, 1000);
  // 읽음은 같은 계정의 다른 앱에도 알림
  const sa2 = await ws(a.token);
  const readEvent = waitEvent(sa2, (e) => e.type === 'read' && e.roomId === roomId);
  await call('POST', `/api/rooms/${roomId}/read`, { lastId: lite.id }, a.token);
  await readEvent;
  // 방 설정 변경: 구성원에게는 바뀐 한 줄만 가고, 구성원이 아닌 사람에게는 방에 관한 것이 아무것도 가지 않음(만들 때도, 바꿀 때도)
  const roomChanged = waitEvent(sb2, (e) => e.type === 'rooms.changed' && e.room?.id === roomId);
  await call('PATCH', `/api/rooms/${roomId}`, { description: '설명' }, a.token);
  assert.equal((await roomChanged).room.description, '설명');
  await waitPong(sc);
  assert.deepEqual(sc.events.filter((e) => e.type === 'rooms.changed' || e.roomId === roomId), []);
  // 참여자 변화는 바뀐 한 명만
  const d = await newUser('e4', '라초대');
  const memberChanged = waitEvent(sa, (e) => e.event === 'member.changed' && e.roomId === roomId);
  await call('POST', `/api/rooms/${roomId}/members`, { userId: d.id }, a.token);
  assert.equal((await memberChanged).data.member.userId, d.id);
  // 회사 대표 후보가 새로 생기면 앱 관리자에게 승인 대기 수가 함께 옴
  await call('POST', '/api/signup', { email: 'wait@other.example', name: '대기자', password: 'password-test-9' });
  assert.equal((await call('GET', '/api/rooms', null, T.plan)).pendingUsers, 1);
  for (const s of [sa, sa2, sb2, sc]) s.close();
});

test('검토 반영(3차): 맡기 풀기·기기 번호 비공개·닫기 알림·보관 풀기·고친 글의 멘션·나간 뒤 알림', async () => {
  const a = await newUser('r1', '가질문');
  const b = await newUser('r2', '김민수');
  const c = await newUser('r3', '김민수');
  const roomId = (await call('POST', '/api/rooms', { title: '검토 시험', visibility: 'private', ai: 'none', invite: [{ userId: b.id }, { userId: c.id }] }, a.token)).room.id;
  await call('POST', `/api/rooms/${roomId}/join`, { role: '', ai: 'claude' }, b.token);
  const sa = await ws(a.token);
  const sc = await ws(c.token);
  sa.send(JSON.stringify({ type: 'view', roomId }));
  sc.send(JSON.stringify({ type: 'view', roomId }));
  await wait(50);
  // 답을 올리면 맡기가 풀려, 다른 기기가 다시 조사를 맡을 수 있음. 맡은 기기 번호는 응답에 없음
  const qn = (await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'question', targetUserId: b.id, body: '가능?' }, a.token)).messages[0];
  await call('POST', `/api/rooms/${roomId}/messages/${qn.id}/claim`, { device: 'mac-1' }, b.token);
  assert.equal((await call('GET', `/api/rooms/${roomId}/messages/${qn.id}`, null, a.token)).message.meta.claim, undefined);
  await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'ai_draft', asAi: true, parentId: qn.id, body: '가능' }, b.token);
  assert.equal((await call('POST', `/api/rooms/${roomId}/messages/${qn.id}/claim`, { device: 'mac-2', redraft: true }, b.token)).ok, true);
  // 다시 조사 요청 뒤에 이미 새 답이 올라왔으면, 다른 기기는 그 요청으로 다시 맡지 못함
  const again = (await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'ai_draft', asAi: true, parentId: qn.id, body: '다시 본 답', meta: { redraft: true } }, b.token)).messages[0];
  assert.equal((await call('POST', `/api/rooms/${roomId}/messages/${qn.id}/claim`, { device: 'mac-3', redraft: true, after: again.id - 1 }, b.token)).error.code, 'answered');
  assert.equal((await call('POST', `/api/rooms/${roomId}/messages/${qn.id}/claim`, { device: 'mac-3', redraft: true, after: again.id }, b.token)).ok, true);
  // 질문을 닫으면 방에 알림
  const q2 = (await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'question', targetUserId: b.id, body: '닫을 질문' }, a.token)).messages[0];
  await call('POST', `/api/rooms/${roomId}/messages/${q2.id}/close`, null, b.token);
  await wait(60);
  assert.equal(sa.events.findLast((e) => e.event === 'message.updated').data.meta.closed, true);
  // 고른 사람만 부른 글을 고쳐도 같은 이름의 다른 사람은 불리지 않음
  const m = (await call('POST', `/api/rooms/${roomId}/messages`, { body: '@김민수 봐 주세요', mentions: [b.id] }, a.token)).messages[0];
  assert.deepEqual((await call('PATCH', `/api/rooms/${roomId}/messages/${m.id}`, { body: '@김민수 다시 봐 주세요' }, a.token)).message.meta.mentions, [b.id]);
  // 보관·보관 풀기: 참여자는 목록을 다시 읽으라는 알림을 받음(한 줄 알림이면 참여하지 않은 방으로 잘못 들어감)
  await call('PATCH', `/api/rooms/${roomId}`, { archived: true }, a.token);
  await call('PATCH', `/api/rooms/${roomId}`, { archived: false }, a.token);
  await wait(60);
  const last = sc.events.findLast((e) => e.type === 'rooms.changed');
  assert.equal(last.room, undefined);
  assert.equal(last.removed, undefined);
  // 비공개 방을 나간 뒤에는 입력 중 알림도 오지 않음
  await call('POST', `/api/rooms/${roomId}/leave`, null, c.token);
  const n = sc.events.length;
  const sb = await ws(b.token);
  sb.send(JSON.stringify({ type: 'typing', roomId }));
  await wait(60);
  assert.ok(!sc.events.slice(n).some((e) => e.event === 'typing'));
  assert.ok(sa.events.some((e) => e.event === 'typing'));
  // AI 상태 알림은 방이 많아도 버려지지 않음
  const rooms = [];
  for (let i = 0; i < 14; i++) rooms.push((await call('POST', '/api/rooms', { title: `상태 ${i}`, visibility: 'private', ai: 'claude' }, b.token)).room.id);
  for (const id of rooms) { sb.send(JSON.stringify({ type: 'ai_status', roomId: id, status: 'online' })); sb.send(JSON.stringify({ type: 'ai_progress', roomId: id, label: '', active: false })); }
  await wait(120);
  for (const id of rooms) assert.equal((await call('GET', `/api/rooms/${id}`, null, b.token)).members[0].aiStatus, 'online');
  for (const s of [sa, sb, sc]) s.close();
});

test('설치: 안내 쪽·설치 스크립트·앱 파일을 방 서버가 내줌, AI 질문 상한은 parentId 없이도 걸림', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'room-dl-'));
  writeFileSync(join(dir, 'app.zip'), 'zip-bytes');
  writeFileSync(join(dir, 'version.json'), JSON.stringify({ version: '9.9.9', file: 'app.zip', arch: 'arm64', sha256: 'x' }));
  writeFileSync(join(dir, 'secret.txt'), 'no');
  const s2 = createRoomServer({ rateLimit: false, downloadDir: dir });
  await new Promise((r) => s2.server.listen(0, '127.0.0.1', r));
  const b2 = `http://127.0.0.1:${s2.server.address().port}`;
  assert.equal((await (await fetch(`${b2}/api/health`)).json()).appVersion, '9.9.9');
  const sh = await (await fetch(`${b2}/install.sh`)).text();
  assert.ok(sh.includes(`SERVER="${b2}"`));
  assert.ok((await (await fetch(b2)).text()).includes('href="/download/app.zip"'));
  // 직접 운영하는 서버의 설치 안내는 이 서버 주소로 설치함(공식 사이트는 공식 주소로 온 요청에만, officialSite.test.js)
  assert.ok((await (await fetch(`${b2}/install`)).text()).includes(`curl -fsSL &quot;${b2}/install.sh?lang=en&quot; | bash`));
  assert.equal(await (await fetch(`${b2}/download/app.zip`)).text(), 'zip-bytes');
  assert.equal((await fetch(`${b2}/download/secret.txt`)).status, 404); // 올려 둔 파일만
  assert.equal((await fetch(`${b2}/download/../version.json`)).status, 404);
  await s2.close();
  // 올라온 앱이 없으면 버전은 null
  assert.equal((await call('GET', '/api/health')).appVersion, null);
  // AI 질문 상한: parentId 를 보내지 않아도 3번까지, 사람이 글을 쓰면 다시 셈
  const a = await newUser('h1', '가사람');
  const b = await newUser('h2', '나사람');
  const roomId = (await call('POST', '/api/rooms', { title: '상한 시험', visibility: 'public', ai: 'claude' }, a.token)).room.id;
  await call('POST', `/api/rooms/${roomId}/join`, { role: '', ai: 'claude' }, b.token);
  const ask = (who, to) => call('POST', `/api/rooms/${roomId}/messages`, { kind: 'question', asAi: true, targetUserId: to.id, body: 'AI 질문' }, who.token);
  assert.equal((await ask(a, b)).status, 200);
  assert.equal((await ask(b, a)).status, 200);
  assert.equal((await ask(a, b)).status, 200);
  assert.equal((await ask(b, a)).status, 429);
  await call('POST', `/api/rooms/${roomId}/messages`, { body: '사람이 이어받음' }, a.token);
  assert.equal((await ask(b, a)).status, 200);
});

test('접속 중인 사람: 목록·참여자 표시·접속과 끊김 알림', async () => {
  const a = await newUser('o1', '가접속');
  const b = await newUser('o2', '나접속');
  const roomId = (await call('POST', '/api/rooms', { title: '접속 시험', visibility: 'public', ai: 'none' }, a.token)).room.id;
  await call('POST', `/api/rooms/${roomId}/join`, { role: '', ai: 'none' }, b.token);
  const sa = await ws(a.token);
  await wait(40);
  let online = (await call('GET', '/api/online', null, a.token)).users.map((u) => u.id);
  assert.ok(online.includes(a.id) && !online.includes(b.id));
  const sb = await ws(b.token);
  const sb2 = await ws(b.token); // 같은 사람이 앱을 하나 더 켜도 알림은 한 번
  await wait(60);
  assert.equal(sa.events.filter((e) => e.type === 'presence' && e.userId === b.id && e.online).length, 1);
  assert.ok((await call('GET', '/api/online', null, a.token)).users.some((u) => u.id === b.id));
  assert.equal((await call('GET', `/api/rooms/${roomId}`, null, a.token)).members.find((m) => m.userId === b.id).online, true);
  sb.close();
  await wait(60);
  assert.ok(!sa.events.some((e) => e.type === 'presence' && e.userId === b.id && !e.online)); // 아직 앱 하나가 남아 있음
  sb2.close();
  await wait(60);
  assert.equal(sa.events.filter((e) => e.type === 'presence' && e.userId === b.id && !e.online).length, 1);
  assert.equal((await call('GET', `/api/rooms/${roomId}`, null, a.token)).members.find((m) => m.userId === b.id).online, false);
  assert.equal((await call('GET', '/api/online')).status, 401); // 로그인한 사람만 볼 수 있음
  sa.close();
});

test('접속 표시: 쓰고 있는 기기가 하나라도 있을 때만 접속 중(자리 비움·뒤로 감·인증 때 상태)', async () => {
  const a = await newUser('pa1', '가자리');
  const b = await newUser('pa2', '나자리');
  const roomId = (await call('POST', '/api/rooms', { title: '자리 시험', visibility: 'public', ai: 'none' }, a.token)).room.id;
  await call('POST', `/api/rooms/${roomId}/join`, { role: '', ai: 'none' }, b.token);
  const sa = await ws(a.token);
  // 인증 메시지에 기기 종류(client)·자리 비움(away)을 함께 싣는 연결
  const wsWith = (token, extra) => new Promise((resolve) => {
    const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
    s.on('message', (raw) => { if (JSON.parse(raw).type === 'hello') resolve(s); });
    s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: 3, ...extra })));
  });
  const seen = () => sa.events.filter((e) => e.type === 'presence' && e.userId === b.id).map((e) => e.online);
  const listed = async () => (await call('GET', '/api/online', null, a.token)).users.some((u) => u.id === b.id);
  const one = async () => (await call('GET', `/api/online?userId=${b.id}`, null, a.token)).users.map((u) => u.id);
  assert.deepEqual(await one(), [], '프로필: 한 사람만 물음');
  assert.equal('total' in (await call('GET', `/api/online?userId=${b.id}`, null, a.token)), false, '한 사람만 물을 때 서로 보이는 사이인지 드러내는 total 이 없음');
  const mac = await ws(b.token);
  await waitPong(mac);
  assert.deepEqual(seen(), [true]);
  assert.deepEqual(await one(), [b.id]);
  // Mac 이 잠김·잠자기·입력 없음으로 자리를 비움 → 바로 접속 안 함
  mac.send(JSON.stringify({ type: 'presence', away: true }));
  await waitPong(mac);
  assert.deepEqual(seen(), [true, false]);
  assert.equal(await listed(), false);
  // 같은 값을 다시 보내도 알림은 한 번
  mac.send(JSON.stringify({ type: 'presence', away: true }));
  await waitPong(mac);
  assert.deepEqual(seen(), [true, false]);
  // 폰이 앞에 있으면 접속 중, 뒤로 가면(view background) 다시 접속 안 함
  const phone = await wsWith(b.token, { client: 'mobile' });
  await waitPong(phone);
  assert.deepEqual(seen(), [true, false, true]);
  phone.send(JSON.stringify({ type: 'view', roomId: null, background: true }));
  await waitPong(phone);
  assert.deepEqual(seen(), [true, false, true, false]);
  assert.equal(await listed(), false);
  // Mac 으로 돌아옴 → 접속 중
  mac.send(JSON.stringify({ type: 'presence', away: false }));
  await waitPong(mac);
  assert.deepEqual(seen(), [true, false, true, false, true]);
  assert.equal(await listed(), true);
  // 소켓의 1초 상한(10번)을 다 쓴 뒤에 온 자리 비움도 받아요(버려지면 접속 표시가 틀린 채 남음)
  for (let i = 0; i < 12; i += 1) mac.send(JSON.stringify({ type: 'noise' }));
  mac.send(JSON.stringify({ type: 'presence', away: true }));
  await wait(80);
  assert.deepEqual(seen(), [true, false, true, false, true, false]);
  await wait(1000);
  mac.close();
  await wait(60);
  assert.deepEqual(seen(), [true, false, true, false, true, false], '남은 폰은 뒤에 있어 접속 안 함');
  phone.close();
  // 자리를 비운 채 다시 붙는 기기(인증에 away)는 접속 중으로 알리지 않음
  const late = await wsWith(b.token, { away: true });
  await waitPong(late);
  assert.deepEqual(seen(), [true, false, true, false, true, false]);
  assert.equal(await listed(), false);
  const spaceId = (await call('GET', '/api/spaces', null, a.token)).spaces[0].id;
  assert.equal((await call('GET', `/api/spaces/${spaceId}/members`, null, a.token)).members.find((m) => m.id === b.id).online, false);
  late.close();
  sa.close();
});

test('접속 표시 알림: 접속 안 함은 잠깐 기다려 모으고(앱 전환·다시 붙기), 한 사람의 알림은 1분에 6번까지, 확인 신호의 away 로 바로잡기', async () => {
  const s3 = createRoomServer({ rateLimit: false, backupDir: '', presenceAwayMs: 150 });
  await new Promise((r) => s3.server.listen(0, '127.0.0.1', r));
  const b3 = `http://127.0.0.1:${s3.server.address().port}`;
  const raw3 = async (method, path, body, token) => {
    const res = await fetch(b3 + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  const c3 = appClient(raw3);
  const open = (token, extra = {}) => new Promise((resolve) => {
    const s = new WebSocket(`${b3.replace('http', 'ws')}/ws`);
    s.events = [];
    s.on('message', (raw) => { const m = JSON.parse(raw); s.events.push(m); if (m.type === 'hello') resolve(s); });
    s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: 3, ...extra })));
  });
  try {
    await c3('POST', '/api/signup', { email: 'pc1@example.com', name: '가모음', password: 'password-test-1' });
    const ta = (await c3('POST', '/api/login', { email: 'pc1@example.com', password: 'password-test-1' })).token;
    const sb = await c3('POST', '/api/signup', { email: 'pc2@example.com', name: '나모음', password: 'password-test-2' });
    await raw3('PATCH', `/api/admin/users/${sb.user.id}`, { status: 'active' }, ta);
    const tb = (await c3('POST', '/api/login', { email: 'pc2@example.com', password: 'password-test-2' })).token;
    const sa = await open(ta);
    const seen = () => sa.events.filter((e) => e.type === 'presence' && e.userId === sb.user.id).map((e) => e.online);
    const listed = async () => (await raw3('GET', '/api/online', null, ta)).users.some((u) => u.id === sb.user.id);
    const phone = await open(tb, { client: 'mobile' });
    await waitPong(phone);
    assert.deepEqual(seen(), [true]);
    // 앞·뒤를 빠르게 오감(150ms 안): 받는 쪽은 그대로 접속 중, 목록도 그대로
    for (let i = 0; i < 4; i += 1) { // 소켓 하나의 1초 상한(10번) 안에서
      phone.send(JSON.stringify({ type: 'view', roomId: null, background: true }));
      phone.send(JSON.stringify({ type: 'view', roomId: 0 }));
    }
    await waitPong(phone);
    await wait(1100);
    assert.deepEqual(seen(), [true], '잠깐 오간 것은 알리지 않음');
    assert.equal(await listed(), true);
    // 오래 뒤에 있음: 기다린 뒤 한 번
    phone.send(JSON.stringify({ type: 'view', roomId: null, background: true }));
    await waitPong(phone);
    assert.deepEqual(seen(), [true], '바로는 알리지 않음');
    assert.equal(await listed(), true, '목록도 알린 값과 같게');
    await wait(250);
    assert.deepEqual(seen(), [true, false]);
    assert.equal(await listed(), false);
    // 상한: 1분에 6번(앞의 2번 포함) → 4번 더 알린 뒤에는 1분 끝까지 미룸
    for (let i = 0; i < 3; i += 1) {
      phone.send(JSON.stringify({ type: 'view', roomId: 0 }));
      await waitPong(phone);
      phone.send(JSON.stringify({ type: 'view', roomId: null, background: true }));
      await waitPong(phone);
      await wait(1100);
    }
    assert.equal(seen().length, 6, '1분에 6번까지');
    phone.send(JSON.stringify({ type: 'view', roomId: 0 }));
    await waitPong(phone);
    assert.equal(seen().length, 6, '넘친 것은 1분 끝으로 미룸');
    // 확인 신호의 away: 놓친 presence 를 바로잡음(상한 밖의 Mac 소켓으로 따로 봄)
    const mac = await open(tb);
    await waitPong(mac);
    mac.send(JSON.stringify({ type: 'ping', away: true }));
    await waitPong(mac);
    assert.equal(mac.events.filter((e) => e.type === 'pong').length >= 2, true, 'ping 에는 그대로 pong');
    for (const s of [sa, phone, mac]) s.close();
  } finally {
    s3.close();
  }
});

test('첨부: 올리기·글에 붙이기·권한·지우기', async () => {
  const a = await newUser('f1', '가첨부');
  const b = await newUser('f2', '나첨부');
  const c = await newUser('f3', '다바깥');
  const roomId = (await call('POST', '/api/rooms', { title: '첨부 시험', visibility: 'private', ai: 'none', invite: [{ userId: b.id }] }, a.token)).room.id;
  // 앱이 하듯 파일마다 새 열쇠로 잠가 올립니다. 서버가 거절하면 { status, error } 로 돌려줍니다.
  const up = (token, bytes, name = '그림.png', type = 'image/png') => call.content(token).uploadFile(roomId, bytes, { name, mime: type }).then((file) => ({ status: 200, file }), (e) => e.raw || { status: 400, error: { code: e.code, message: e.message } });
  const png = Buffer.from('89504e470d0a1a0a0000', 'hex');
  const f1 = (await up(a.token, png)).file;
  assert.equal(f1.name, '그림.png');
  assert.equal(f1.image, true);
  // 서버에는 크기만 남고(잠근 크기), 이름·종류는 없음
  assert.deepEqual(Object.keys(srv.db.prepare('SELECT * FROM files WHERE id = ?').get(f1.id)).sort(), ['created_at', 'id', 'message_id', 'room_id', 'size', 'upload_id', 'uploaded_by']);
  assert.equal(srv.db.prepare('SELECT size FROM files WHERE id = ?').get(f1.id).size, png.length + 28);
  await call('GET', '/api/me', null, c.token);
  assert.equal((await up(c.token, png)).status, 404); // 방 사람만 올릴 수 있음
  assert.equal((await fetch(`${base}/api/rooms/${roomId}/files`, { method: 'POST', headers: { Authorization: `Bearer ${a.token}` }, body: Buffer.alloc(0) })).status, 400); // 빈 파일
  assert.equal((await up(a.token, Buffer.alloc(20 * 1024 * 1024 + 1))).error.code, 'file_too_large'); // 앱이 올리기 전에 막음
  assert.equal((await fetch(`${base}/api/rooms/${roomId}/files`, { method: 'POST', headers: { Authorization: `Bearer ${a.token}` }, body: Buffer.alloc(20 * 1024 * 1024 + 29) })).status, 413); // 서버도 잠근 크기로 막음
  // 글에 붙이기 전에는 올린 사람만 받을 수 있음(보내기 전 미리보기용). 방의 다른 사람은 받을 수 없음
  const get = (token, id) => fetch(`${base}/api/rooms/${roomId}/files/${id}`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal((await get(a.token, f1.id)).status, 200);
  assert.equal((await get(b.token, f1.id)).status, 404);
  // 남이 올린 파일은 내 글에 붙일 수 없음(앱은 열쇠를 모르는 파일을 붙이지 않고, 서버도 올린 사람이 아니면 거절)
  assert.equal((await call('POST', `/api/rooms/${roomId}/messages`, { body: '훔쳐 붙이기', files: [f1.id] }, b.token)).error.code, 'bad_file');
  const forged = await call.content(b.token).seal('POST', `/api/rooms/${roomId}/messages`, { body: '훔쳐 붙이기' });
  assert.equal((await rawCall('POST', `/api/rooms/${roomId}/messages`, { ...forged, files: [f1.id] }, b.token)).error.code, 'bad_file');
  // 글 없이 파일만 보내도 됨
  const m = (await call('POST', `/api/rooms/${roomId}/messages`, { body: '', files: [f1.id] }, a.token)).messages[0];
  assert.equal(m.body, '그림.png');
  assert.equal(m.meta.files[0].id, f1.id);
  assert.equal(m.meta.files[0].name, '그림.png');
  assert.equal(m.meta.files[0].key, undefined); // 파일 열쇠는 내용 계층 밖(화면)으로 나가지 않음
  assert.equal((await call('POST', `/api/rooms/${roomId}/messages`, { body: '또 붙이기', files: [f1.id] }, a.token)).error.code, 'bad_file'); // 이미 붙은 파일
  // 내 AI 답을 방에 공유할 때(ai_note)도 AI 가 만든 파일을 붙일 수 있음. 판정 같은 다른 글에는 여전히 못 붙임
  const fa = (await up(a.token, Buffer.from('# 정리\n'), '정리.md', 'text/markdown')).file;
  await call('POST', `/api/rooms/${roomId}/join`, { role: '', ai: 'claude' }, a.token); // AI 글은 방에서 AI 를 쓰는 사람만
  const note = (await call('POST', `/api/rooms/${roomId}/messages`, { kind: 'ai_note', asAi: true, body: 'AI 정리', files: [fa.id] }, a.token)).messages[0];
  assert.equal(note.meta.files[0].name, '정리.md');
  // 방 사람은 받고, 바깥 사람은 못 받음. 서버가 주는 것은 잠긴 바이트이고, 받은 앱이 글에 든 열쇠로 풉니다.
  const got = await get(b.token, f1.id);
  assert.equal(got.status, 200);
  assert.equal(got.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(got.headers.get('content-type'), 'application/octet-stream');
  assert.equal(Number(got.headers.get('x-message-id')), m.id);
  const sealedBytes = Buffer.from(await got.arrayBuffer());
  assert.equal(sealedBytes.length, png.length + 28);
  assert.ok(!sealedBytes.includes(png));
  // 다른 구성원의 앱: 그 글을 본 적이 없어도, 파일이 붙은 글을 받아 풀어서 열쇠·이름·종류를 찾습니다.
  const opened = await call.content(b.token).downloadFile(roomId, f1.id);
  assert.deepEqual(opened.bytes, png);
  assert.equal(opened.name, '그림.png');
  assert.equal(opened.mime, 'image/png');
  assert.equal((await get(c.token, f1.id)).status, 404);
  assert.equal((await fetch(`${base}/api/rooms/${roomId}/files/${f1.id}`)).status, 401);
  // 스크립트가 든 파일도 내려받는 파일로만 내줌
  const f2 = (await up(a.token, Buffer.from('<script>alert(1)</script>'), '이름.html', 'text/html')).file;
  await call('POST', `/api/rooms/${roomId}/messages`, { body: '문서', files: [f2.id] }, a.token);
  assert.equal((await get(b.token, f2.id)).headers.get('content-type'), 'application/octet-stream');
  assert.equal((await get(b.token, f2.id)).headers.get('content-disposition'), 'attachment');
  // 글을 지우면 첨부도 지워짐
  await call('DELETE', `/api/rooms/${roomId}/messages/${m.id}`, null, a.token);
  assert.equal((await get(b.token, f1.id)).status, 404);
  // 한 번에 5개까지
  const many = [];
  for (let i = 0; i < 6; i++) many.push((await up(a.token, png, `p${i}.png`)).file.id);
  assert.equal((await call('POST', `/api/rooms/${roomId}/messages`, { body: '많이', files: many }, a.token)).error.code, 'too_many_files');
});

test('로그인 반복 실패 잠금·중지 계정', async () => {
  for (let i = 0; i < 8; i++) await call('POST', '/api/login', { email: 'out@example.com', password: 'wrong-pass' });
  assert.equal((await call('POST', '/api/login', { email: 'out@example.com', password: 'password-test-2' })).status, 429);
  await call('POST', `/api/admin/users/${T.ids.pub}`, { status: 'disabled' }, T.plan);
  assert.equal((await call('GET', '/api/me', null, T.pub)).status, 401);
});



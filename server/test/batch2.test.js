// 승인된 이슈 묶음 2(2026-11-12)의 서버 쪽 확인. 앱 쪽은 app/test/batch2.test.mjs 에 있습니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { appClient, PROTO } from './support/client.js';
import { createRoomServer } from '../src/server.js';

// 서버 하나와 사람들(첫 사람이 관리자).
async function setup(names, serverOptions = {}) {
  const srv = createRoomServer({ rateLimit: false, ...serverOptions });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  const call = appClient(raw);
  const P = {};
  let first = null;
  let companyAdminToken = null;
  for (const [key, name] of names) {
    const made = await call('POST', '/api/signup', { email: `${key}@example.com`, name, password: 'password-test-1' });
    srv.db.prepare("UPDATE users SET status = 'active' WHERE id = ?").run(made.user.id);
    if (first) await raw('PATCH', `/api/org/users/${made.user.id}`, { status: 'active', spaceKeys: [] }, companyAdminToken);
    const out = await call('POST', '/api/login', { email: `${key}@example.com`, password: 'password-test-1' });
    P[key] = { id: out.user.id, token: out.token };
    if (!first) { first = key; srv.db.prepare('UPDATE users SET org_admin = 1 WHERE id = ?').run(P[key].id); companyAdminToken = P[key].token; }
  }
  srv.db.prepare("UPDATE users SET status = 'active' WHERE status = 'pending'").run();
  await call.syncAll();
  return { srv, db: srv.db, base, call, P, stop: () => srv.close() };
}
// 소켓을 열고(첫 메시지로 인증) 받은 것을 모읍니다.
function socket(base, token) {
  return new Promise((resolve, reject) => {
    const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
    const got = [];
    s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: PROTO })));
    s.on('message', (raw) => { const m = JSON.parse(raw); got.push(m); if (m.type === 'hello') resolve({ s, got }); });
    s.on('error', reject);
  });
}
const settle = (ms = 150) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 4000) => { const t = Date.now(); while (!(await fn())) { if (Date.now() - t > ms) throw new Error('시간 안에 일어나지 않았어요'); await new Promise((r) => setTimeout(r, 25)); } };
const notifies = (sock, kind) => sock.got.filter((m) => m.type === 'notify' && m.kind === kind);

test('#19 스레드 댓글 알림: 원글을 쓴 사람에게는 "내 글"(own) 표시가 붙고, 댓글만 단 사람에게는 붙지 않으며, 원글 뒤에 다시 들어온 사람은 받지 못함', async () => {
  const t = await setup([['a', '가온'], ['b', '나래'], ['c', '다온']]);
  const { call, P } = t;
  try {
    const room = (await call('POST', '/api/rooms', { title: '공개', visibility: 'public', role: '', ai: 'none', invite: [{ userId: P.b.id }, { userId: P.c.id }] }, P.a.token)).room.id;
    await call.syncAll();
    await call('PATCH', `/api/rooms/${room}/prefs`, { muted: true }, P.a.token);
    const root = (await call('POST', `/api/rooms/${room}/messages`, { body: '가온의 원글' }, P.a.token)).messages[0];
    await call('POST', `/api/rooms/${room}/messages`, { body: '나래의 댓글', threadId: root.id }, P.b.token);
    const sa = await socket(t.base, P.a.token);
    const sb = await socket(t.base, P.b.token);
    const reply = (await call('POST', `/api/rooms/${room}/messages`, { body: '다온의 댓글', threadId: root.id }, P.c.token)).messages[0];
    await settle();
    // 원글을 쓴 가온: own 과 (알림을 껐으므로) muted 가 함께 옴. 댓글만 단 나래: own 없음.
    assert.deepEqual(notifies(sa, 'thread').map((m) => [m.messageId, m.own, m.muted]), [[reply.id, true, true]]);
    assert.deepEqual(notifies(sb, 'thread').map((m) => [m.messageId, m.own]), [[reply.id, undefined]]);
    // 이전 대화 보이기를 끈 방에서 가온이 나갔다가 다시 들어오면 그 원글은 "들어오기 전의 글"이 됨 → 그 스레드의 새 댓글 알림을 받지 못함
    t.db.prepare('UPDATE rooms SET history_visible = 0 WHERE id = ?').run(room);
    await call('POST', `/api/rooms/${room}/leave`, {}, P.a.token);
    await call('POST', `/api/rooms/${room}/join`, { ai: 'none' }, P.a.token);
    await call.syncAll();
    sa.got.length = 0;
    await call('POST', `/api/rooms/${room}/messages`, { body: '다온의 둘째 댓글', threadId: root.id }, P.c.token);
    await settle();
    assert.deepEqual(notifies(sa, 'thread'), []);
    assert.ok(!sa.got.some((m) => m.type === 'event' && m.event === 'message.created'));
    sa.s.close();
    sb.s.close();
  } finally { await t.stop(); }
});

test('#20 AI 가 꺼짐인 까닭: 앱이 켜져 있고 폴더를 고르지 않았으면 그 까닭(aiWhy)이 구성원 정보와 상태 이벤트에 실리고, 준비되거나 앱이 꺼지면 사라짐', async () => {
  const t = await setup([['a', '가온'], ['b', '나래']]);
  const { call, P } = t;
  try {
    const room = (await call('POST', '/api/rooms', { title: '검토', visibility: 'private', role: '', ai: 'none', invite: [{ userId: P.b.id }] }, P.a.token)).room.id;
    await call.syncAll();
    await call('POST', `/api/rooms/${room}/join`, { ai: 'claude' }, P.b.token);
    const memberB = async () => (await call('GET', `/api/rooms/${room}`, undefined, P.a.token)).members.find((m) => m.userId === P.b.id);
    assert.deepEqual([(await memberB()).aiStatus, (await memberB()).aiWhy], ['offline', undefined]); // 앱이 꺼져 있음
    const sa = await socket(t.base, P.a.token);
    sa.s.send(JSON.stringify({ type: 'view', roomId: room }));
    const sb = await socket(t.base, P.b.token);
    const status = () => sa.got.filter((m) => m.type === 'event' && m.event === 'member.status' && m.data.userId === P.b.id).map((m) => [m.data.aiStatus, m.data.aiWhy]);
    // 나래의 앱: 켜져 있지만 폴더를 고르지 않음
    sb.s.send(JSON.stringify({ type: 'ai_status', roomId: room, status: 'offline', why: 'folder' }));
    await settle();
    assert.deepEqual(status().pop(), ['offline', 'folder']); // 상태(꺼짐)는 그대로여도 까닭이 생기면 알림
    assert.equal((await memberB()).aiWhy, 'folder');
    // 모르는 까닭은 받지 않음(임의 글자를 방에 뿌릴 수 없게)
    sb.s.send(JSON.stringify({ type: 'ai_status', roomId: room, status: 'offline', why: '<b>아무 글</b>' }));
    await until(async () => (await memberB()).aiWhy === undefined); // (상태 알림은 방마다 1초에 2번까지라, 넘친 것은 1초 끝에 반영됨)
    // 폴더를 골라 준비되면 까닭이 사라짐
    sb.s.send(JSON.stringify({ type: 'ai_status', roomId: room, status: 'offline', why: 'ai' }));
    await until(() => String(status().pop()) === 'offline,ai');
    sb.s.send(JSON.stringify({ type: 'ai_status', roomId: room, status: 'online' }));
    await until(() => status().pop()?.[0] === 'online');
    assert.deepEqual(status().pop(), ['online', undefined]);
    assert.deepEqual([(await memberB()).aiStatus, (await memberB()).aiWhy], ['online', undefined]);
    // 준비됐지만 남의 질문에 AI를 바로 쓰지 않는 앱('manual'): 상태(준비됨)는 그대로여도 알리고, 바로 쓰게 바꾸면 사라짐
    sb.s.send(JSON.stringify({ type: 'ai_status', roomId: room, status: 'online', why: 'manual' }));
    await until(() => String(status().pop()) === 'online,manual');
    assert.deepEqual([(await memberB()).aiStatus, (await memberB()).aiWhy], ['online', 'manual']);
    // 같은 계정의 다른 앱이 바로 조사하면 그 앱이 맡으므로 알리지 않음
    const sb2 = await socket(t.base, P.b.token);
    sb2.s.send(JSON.stringify({ type: 'ai_status', roomId: room, status: 'online' }));
    await until(async () => (await memberB()).aiWhy === undefined);
    sb2.s.close();
    await until(async () => (await memberB()).aiWhy === 'manual');
    // 누른 질문 하나만 조사하는 중(busy + manual)에도 그대로 알림(조사하지 않는 다른 질문이 "조사 중"으로 보이지 않게). 바로 조사하는 앱의 busy 는 알리지 않음
    sb.s.send(JSON.stringify({ type: 'ai_status', roomId: room, status: 'busy', why: 'manual' }));
    await until(async () => (await memberB()).aiStatus === 'busy');
    assert.equal((await memberB()).aiWhy, 'manual');
    sb.s.send(JSON.stringify({ type: 'ai_status', roomId: room, status: 'busy' }));
    await until(async () => (await memberB()).aiWhy === undefined);
    assert.equal((await memberB()).aiStatus, 'busy');
    sb.s.send(JSON.stringify({ type: 'ai_status', roomId: room, status: 'online' }));
    await until(async () => (await memberB()).aiStatus === 'online');
    // 진행 알림에 지금 조사하는 질문 번호를 실어 줌(숫자만 받고, 없으면 싣지 않음)
    const progress = () => sa.got.filter((m) => m.type === 'event' && m.event === 'ai.progress' && m.data.userId === P.b.id).map((m) => [m.data.active, m.data.questionId]);
    sb.s.send(JSON.stringify({ type: 'ai_progress', roomId: room, label: '질문을 조사하고 있어요', active: true, questionId: 41 }));
    await until(() => String(progress().pop()) === 'true,41');
    sb.s.send(JSON.stringify({ type: 'ai_progress', roomId: room, label: '요약하고 있어요', active: true, questionId: '<b>' }));
    await until(() => progress().length > 1 && progress().pop()[0] === true && progress().pop()[1] === undefined);
    sb.s.send(JSON.stringify({ type: 'ai_progress', roomId: room, label: '', active: false }));
    await until(() => progress().pop()[0] === false);
    // 없앤 연결한 모델(llm)의 자동 조사 동의 까닭(project_auto)은 받지 않습니다(옛 앱이 보내도 까닭 없이 둠).
    const newer = await socket(t.base, P.b.token);
    newer.s.send(JSON.stringify({ type: 'ai_status', roomId: room, status: 'online', why: 'project_auto' }));
    await new Promise((r) => setTimeout(r, 100));
    assert.equal((await memberB()).aiWhy, undefined);
    newer.s.close();
    // 앱을 끄면 꺼짐이고 까닭은 없음("앱이 꺼져 있어요")
    sb.s.send(JSON.stringify({ type: 'ai_status', roomId: room, status: 'offline', why: 'folder' }));
    await until(async () => (await memberB()).aiWhy === 'folder');
    sb.s.close();
    await until(async () => (await memberB()).aiWhy === undefined);
    assert.deepEqual([(await memberB()).aiStatus, (await memberB()).aiWhy], ['offline', undefined]);
    sa.s.close();
  } finally { await t.stop(); }
});

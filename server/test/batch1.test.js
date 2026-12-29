// 승인된 이슈 묶음(2026-11-12)의 서버 쪽 확인. 앱 쪽은 app/test/batch1.test.mjs 에 있습니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { appClient, PROTO } from './support/client.js';
import { createRoomServer } from '../src/server.js';
import { until } from './support/until.mjs';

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

test('#6 연결 확인: 앱이 ping 을 보내면 pong 으로 답하고, /api/health 가 그것을 알림(wsBeat)', async () => {
  const t = await setup([['a', '가온']]);
  try {
    const health = await (await fetch(`${t.base}/api/health`)).json();
    assert.equal(health.wsBeat, true);
    const { s, got } = await socket(t.base, t.P.a.token);
    s.send(JSON.stringify({ type: 'ping' }));
    await until(() => got.some((m) => m.type === 'pong'));
    // 다른 메시지로 1초 상한(10번)을 다 쓴 순간에도 확인 신호에는 답함(버리면 앱이 살아 있는 연결을 끊음)
    for (let i = 0; i < 12; i += 1) s.send(JSON.stringify({ type: 'active' }));
    const before = got.filter((m) => m.type === 'pong').length;
    s.send(JSON.stringify({ type: 'ping' }));
    await until(() => got.filter((m) => m.type === 'pong').length === before + 1);
    // 확인 신호만 쏟아부으면 1초에 5번까지만 답함
    for (let i = 0; i < 20; i += 1) s.send(JSON.stringify({ type: 'ping' }));
    await settle(200);
    assert.ok(got.filter((m) => m.type === 'pong').length - before - 1 <= 5);
    s.close();
  } finally { await t.stop(); }
});

test('오래된 질문의 답도 question-activity에서 찾고 수신자 경계를 지킨다', async () => {
  const t = await setup([['a', '가온'], ['b', '나래'], ['c', '다온'], ['d', '라온']]);
  const { call, P } = t;
  try {
    const room = (await call('POST', '/api/rooms', { title: '오래된 질문', visibility: 'private', ai: 'none', invite: [{ userId: P.b.id }, { userId: P.c.id }] }, P.a.token)).room.id;
    await call.syncAll();
    const q1 = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'question', body: '오래된 질문 하나', targetUserId: P.b.id }, P.a.token)).messages[0];
    const q2 = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'question', body: '오래된 질문 둘', targetUserId: P.b.id }, P.a.token)).messages[0];
    const q3 = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'question', body: '오래된 질문 셋', targetUserId: P.c.id }, P.a.token)).messages[0];
    for (let i = 0; i < 620; i += 1) await call('POST', `/api/rooms/${room}/messages`, { body: `관련 없는 글 ${i}` }, P.a.token);
    const a1 = (await call('POST', `/api/rooms/${room}/messages`, { body: '나중에 확인한 답 하나', threadId: q1.id }, P.b.token)).messages[0];
    const a2 = (await call('POST', `/api/rooms/${room}/messages`, { body: '나중에 확인한 답 둘', meta: { replyTo: q2.id } }, P.b.token)).messages[0];
    assert.ok([q1.id, q2.id, q3.id].every((id) => Number.isSafeInteger(id)), JSON.stringify([q1, q2, q3]));
    const wrong = (await call('POST', `/api/rooms/${room}/messages`, { body: '수신자가 아닌 사람의 글', threadId: q1.id }, P.c.token)).messages[0];
    await call('POST', `/api/rooms/${room}/messages`, { body: '첫 질문 수신자가 셋째 질문에 남긴 말', threadId: q3.id }, P.b.token);
    const removed = (await call('POST', `/api/rooms/${room}/messages`, {body: '철회한 답', threadId: q3.id}, P.c.token)).messages[0];
    await call('DELETE', `/api/rooms/${room}/messages/${removed.id}`, undefined, P.c.token);
    const page = await call('GET', `/api/rooms/${room}/question-activity?ids=${q1.id},${q2.id},${q3.id}&limit=1`, undefined, P.a.token);
    assert.equal(page.status, 200, JSON.stringify(page));
    assert.deepEqual(page.questions.map((q) => q.id), [q1.id, q2.id, q3.id]);
    assert.deepEqual(page.messages.map((m) => m.id), [a2.id]);
    assert.equal(page.hasMore, true, JSON.stringify(page));
    const older = await call('GET', `/api/rooms/${room}/question-activity?ids=${q1.id},${q2.id},${q3.id}&before=${a2.id}&limit=10`, undefined, P.a.token);
    assert.deepEqual(older.messages.map((m) => m.id), [a1.id]);
    assert.deepEqual((await call('GET', `/api/rooms/${room}/question-activity?ids=${q1.id}&limit=80`, undefined, P.c.token)).messages.map(m => m.id), [a1.id]);
    assert.equal((await call('GET', `/api/rooms/${room}/question-activity?ids=${q1.id}&limit=80`, undefined, P.d.token)).error.code, 'no_room');
    assert.equal((await call('GET', `/api/rooms/${room}/question-activity?ids=${q1.id},bad`, undefined, P.a.token)).error.code, 'bad_ids');
    assert.equal(wrong.kind, 'chat');
    await call('PATCH', `/api/rooms/${room}`, { historyVisible: false }, P.a.token);
    await call('POST', `/api/rooms/${room}/members`, { userId: P.d.id }, P.a.token);
    assert.deepEqual((await call('GET', `/api/rooms/${room}/question-activity?ids=${q1.id}`, null, P.d.token)).questions, []);
  } finally { await t.stop(); }
});

test('채널 답장은 원글을 읽을 수 있을 때 게시하며 작성자에게 한 번 알린다', async () => {
  const t = await setup([['a','가온'], ['b','나래'], ['c','다온']]);
  const { call, P } = t;
  let author, member;
  try {
    const room = (await call('POST', '/api/rooms', { title: '채널 답장', invite: [{userId:P.b.id}, {userId:P.c.id}] }, P.a.token)).room.id;
    const path = `/api/rooms/${room}/messages`;
    const root = (await call('POST', path, {body:'초기 일정'}, P.a.token)).messages[0];
    author = await socket(t.base, P.a.token);
    member = await socket(t.base, P.c.token);
    const send = { body:'일정 확인', meta:{replyTo:root.id}, clientId:'test-channel-reply-21' };
    const reply = (await call('POST', path, send, P.b.token)).messages[0];
    assert.equal(reply.threadId, null);
    assert.equal(reply.meta.replyTo, root.id);
    assert.equal((await call('POST', path, send, P.b.token)).repeated, true);
    const event = sock => sock.got.find(e => e.event === 'message.created' && e.data.id === reply.id);
    await until(() => member.got.length && event(member) && author.got.some(e => e.type === 'notify' && e.messageId === reply.id));
    assert.deepEqual(author.got.filter(e => e.type === 'notify' && e.messageId === reply.id).map(e => e.kind), ['reply']);
    assert.equal(event(author).data.replyToMe, true);
    assert.equal(event(member).data.replyToMe, undefined);
    const other = (await call('POST', '/api/rooms', { title:'다른 채널' }, P.b.token)).room.id;
    assert.equal((await call('POST', `/api/rooms/${other}/messages`, {body:'다른 곳',meta:send.meta}, P.b.token)).error.code, 'reply_unavailable');
    await call('DELETE', path + '/' + root.id, null, P.a.token);
    assert.equal((await call('POST', path, { body:'늦은 답장', meta:send.meta }, P.b.token)).error.code, 'reply_unavailable');
  } finally {
    author?.s.terminate();
    member?.s.terminate();
    await t.stop();
  }
});

test('#72 판정 필요 질문에 받은 사람이 AI 없이 직접 답해도 판정 요청이 생기고, 판정하면 질문한 사람에게 전달됨', async () => {
  const t = await setup([['a', '가온'], ['b', '나래'], ['c', '다온']]);
  const { call, P } = t;
  try {
    const room = (await call('POST', '/api/rooms', { title: '검토', visibility: 'private', role: '', ai: 'none', invite: [{ userId: P.b.id }, { userId: P.c.id }] }, P.a.token)).room.id;
    await call.syncAll();
    const asked = await call('POST', `/api/rooms/${room}/messages`, { kind: 'question', body: '이번 주에 배포해도 될까요?', targetUserIds: [P.b.id, P.c.id], meta: { needsDecision: true } }, P.a.token);
    const qid = asked.messages[0].id;
    // 나래가 스레드 댓글로 직접 답함 → 나래에게 판정 요청
    const replied = await call('POST', `/api/rooms/${room}/messages`, { body: '가능해요. 금요일 오전에 해요.', threadId: qid }, P.b.token);
    assert.deepEqual(replied.messages.map((m) => m.kind), ['chat', 'decision_request']);
    const request = replied.messages[1];
    assert.equal(request.targetUserId, P.b.id);
    assert.equal(request.meta.questionId, qid);
    assert.equal(request.meta.direct, true);
    assert.equal(request.meta.title, '가능해요. 금요일 오전에 해요.');
    assert.equal(request.threadId, null); // 방 본문에 보임
    // 내 차례: 나래는 판정할 일 1건, 가온은 나래의 판정과 다온의 답을 기다림
    const turnB = await call('GET', '/api/my-turn', undefined, P.b.token);
    assert.equal(turnB.decisions.length, 1);
    const turnA = await call('GET', '/api/my-turn', undefined, P.a.token);
    assert.deepEqual(turnA.waiting[0].waitingFor.map((w) => [w.userId, w.what]).sort(), [[P.b.id, 'decision'], [P.c.id, 'answer']].sort());
    // 판정 전에 같은 사람이 답을 더 달면 열린 요청은 여전히 하나이고 새 답을 가리킴(자세한 것은 아래 '검토 2' 시험)
    const again = await call('POST', `/api/rooms/${room}/messages`, { body: '덧붙여요.', threadId: qid }, P.b.token);
    assert.deepEqual(again.messages.map((m) => m.kind), ['chat', 'decision_request']);
    assert.equal((await call('GET', '/api/my-turn', undefined, P.b.token)).decisions.length, 1);
    request.id = again.messages[1].id;
    // 받은 사람이 아닌 사람(질문한 사람)의 댓글에는 요청이 생기지 않음
    const mine = await call('POST', `/api/rooms/${room}/messages`, { body: '고마워요.', threadId: qid }, P.a.token);
    assert.deepEqual(mine.messages.map((m) => m.kind), ['chat']);
    // 다온은 답장(replyTo)으로 직접 답함 → 다온에게도 요청
    const quoted = await call('POST', `/api/rooms/${room}/messages`, { body: '조건이 있어요.', meta: { replyTo: qid } }, P.c.token);
    assert.deepEqual(quoted.messages.map((m) => m.kind), ['chat', 'decision_request']);
    // 판정하면 질문한 사람에게 결과가 가고, 기다리는 목록에서 빠짐
    const done = await call('POST', `/api/rooms/${room}/decisions`, { requestId: request.id, outcome: 'approve', note: '' }, P.b.token);
    assert.equal(done.decision.outcome, 'approve');
    const after = await call('GET', '/api/my-turn', undefined, P.a.token);
    assert.deepEqual(after.waiting[0].waitingFor.map((w) => [w.userId, w.what]), [[P.c.id, 'decision']]);
    // 판정이 필요 없는 질문에는 직접 답해도 요청이 생기지 않음
    const plain = await call('POST', `/api/rooms/${room}/messages`, { kind: 'question', body: '점심 뭐 먹어요?', targetUserId: P.b.id }, P.a.token);
    const plainReply = await call('POST', `/api/rooms/${room}/messages`, { body: '국수요.', threadId: plain.messages[0].id }, P.b.token);
    assert.deepEqual(plainReply.messages.map((m) => m.kind), ['chat']);
  } finally { await t.stop(); }
});

test('#73 반응·고정 변화는 그 방을 보고 있지 않은(앞에 있지 않은) 앱에도 가고, 들어오기 전 글은 빼며, 구성원이 아닌 사람에게는 가지 않음', async () => {
  const t = await setup([['a', '가온'], ['b', '나래'], ['c', '다온'], ['d', '라온']]);
  const { call, P } = t;
  try {
    // 가온·나래가 구성원. 다온은 나중에 초대받아 들어오고, 라온은 구성원이 아님(보기 구독을 보내도 받지 못함).
    const room = (await call('POST', '/api/rooms', { title: '공개', visibility: 'public', role: '', ai: 'none', invite: [{ userId: P.b.id }] }, P.a.token)).room.id;
    await call.syncAll();
    const old = (await call('POST', `/api/rooms/${room}/messages`, { body: '다온이 들어오기 전 글' }, P.a.token)).messages[0];
    t.db.prepare('UPDATE rooms SET history_visible = 0 WHERE id = ?').run(room); // 이전 대화 보이기를 끈 방(들어온 뒤의 글부터)
    await call('POST', `/api/rooms/${room}/join`, { ai: 'none' }, P.c.token);
    await call.syncAll();
    const fresh = (await call('POST', `/api/rooms/${room}/messages`, { body: '다온이 들어온 뒤 글' }, P.a.token)).messages[0];
    const sb = await socket(t.base, P.b.token); // view 를 보내지 않음: 방을 앞에 띄우지 않은 앱
    const sc = await socket(t.base, P.c.token);
    const sd = await socket(t.base, P.d.token);
    sd.s.send(JSON.stringify({ type: 'view', roomId: room })); // 구성원이 아닌 사람의 보기 구독: 서버가 받아 주지 않음
    await settle();
    const events = (sock, event) => sock.got.filter((m) => m.type === 'event' && m.event === event);

    // 반응: 보고 있지 않아도 그 글을 받을 수 있는 구성원에게 감
    await call('POST', `/api/rooms/${room}/messages/${old.id}/reactions`, { emoji: '👍' }, P.a.token);
    await until(() => events(sb, 'message.reactions').length === 1);
    assert.equal(events(sb, 'message.reactions')[0].data.messageId, old.id);
    await settle();
    assert.equal(events(sc, 'message.reactions').length, 0); // 들어오기 전 글의 반응은 받지 않음
    assert.equal(events(sd, 'message.reactions').length, 0); // 참여하지 않은 사람은 글에 관한 것을 받지 않음
    await call('POST', `/api/rooms/${room}/messages/${fresh.id}/reactions`, { emoji: '✅' }, P.b.token);
    await until(() => events(sc, 'message.reactions').length === 1);
    assert.equal(events(sc, 'message.reactions')[0].data.messageId, fresh.id);

    // 고정: 보고 있지 않은 구성원에게도 가되, 사람마다 받을 수 있는 글만 추려서 감
    await call('POST', `/api/rooms/${room}/messages/${old.id}/pin`, { on: true }, P.a.token);
    await call('POST', `/api/rooms/${room}/messages/${fresh.id}/pin`, { on: true }, P.a.token);
    await until(() => events(sb, 'pins.changed').length === 2 && events(sc, 'pins.changed').length === 2);
    assert.deepEqual(events(sb, 'pins.changed')[1].data.map((p) => p.messageId).sort(), [old.id, fresh.id].sort());
    assert.deepEqual(events(sc, 'pins.changed')[1].data.map((p) => p.messageId), [fresh.id]);
    // 공지로 올린 글을 고치면 새 글이 공지로도 감(고정하지 않은 글은 그대로)
    await call('PATCH', `/api/rooms/${room}/messages/${fresh.id}`, { body: '고친 공지' }, P.a.token);
    await until(() => events(sb, 'pins.changed').length === 3 && events(sc, 'pins.changed').length === 3);
    assert.equal(events(sc, 'pins.changed')[2].data[0].body, events(sc, 'message.updated').at(-1).data.body);
    // 구성원이 아닌 사람은 그 방을 보겠다고 해도 고정 변화를 받지 않음(빈 목록조차 가지 않음)
    await settle();
    assert.equal(events(sd, 'pins.changed').length, 0);
    assert.equal(sd.got.filter((m) => m.roomId === room).length, 0);
    for (const x of [sb, sc, sd]) x.s.close();
  } finally { await t.stop(); }
});

test('#86 방에 들어오거나 나가면 방 안에 안내 줄이 남음(서버가 만드는 평문 system 글, 내용 없는 사실만)', async () => {
  const t = await setup([['a', '가온'], ['b', '나래'], ['c', '다온']]);
  const { call, P, db } = t;
  try {
    const room = (await call('POST', '/api/rooms', { title: '공개', visibility: 'public', role: '', ai: 'none', invite: [{ userId: P.b.id }] }, P.a.token)).room.id;
    await call.syncAll();
    const lines = async (token) => (await call('GET', `/api/rooms/${room}`, undefined, token)).messages.filter((m) => m.kind === 'system').map((m) => [m.authorName, m.meta.event, m.body]);
    assert.deepEqual(await lines(P.a.token), []); // 방을 만들 때 함께 들어온 사람은 줄을 남기지 않음
    await call('POST', `/api/rooms/${room}/messages`, { body: '다온이 들어오기 전 글' }, P.a.token);
    db.prepare('UPDATE rooms SET history_visible = 0 WHERE id = ?').run(room); // 이전 대화 보이기를 끈 방(들어온 뒤의 글부터)
    const sa = await socket(t.base, P.a.token);
    // 다온이 초대받아 들어옴(시험 앱이 구성원의 초대 뒤에 역할·AI 를 정함)
    await call('POST', `/api/rooms/${room}/join`, { ai: 'none' }, P.c.token);
    await call.syncAll();
    assert.deepEqual(await lines(P.a.token), [['다온', 'member_join', '채널에 들어왔어요.']]);
    // 들어온 사람이 받는 글은 그대로 들어온 뒤의 글부터(자기가 들어왔다는 줄도 그 앞이라 받지 않음)
    assert.deepEqual((await call('GET', `/api/rooms/${room}`, undefined, P.c.token)).messages, []);
    // 실시간으로도 남은 사람에게 감
    await until(() => sa.got.some((m) => m.event === 'message.created' && m.data.kind === 'system' && m.data.meta.event === 'member_join'));
    // AI·역할만 바꾸는 것은 들어온 것이 아님
    await call('POST', `/api/rooms/${room}/join`, { ai: 'none', role: '검토' }, P.c.token);
    assert.equal((await lines(P.a.token)).length, 1);
    // 나래가 나감
    await call('POST', `/api/rooms/${room}/leave`, {}, P.b.token);
    assert.deepEqual((await lines(P.a.token))[1], ['나래', 'member_leave', '채널에서 나갔어요.']);
    // 서버에 남는 것은 평문 사실 한 줄(열쇠 번호 0), 안 읽은 글로 세지 않음
    const rows = db.prepare("SELECT body, key_version FROM messages WHERE room_id = ? AND kind = 'system' ORDER BY id").all(room);
    assert.deepEqual(rows.map((r) => [r.body, r.key_version]), [['채널에 들어왔어요.', 0], ['채널에서 나갔어요.', 0]]);
    const list = (await call('GET', '/api/rooms', undefined, P.a.token)).rooms.find((r) => r.id === room);
    assert.equal(list.unread, 0);
    // 초대로 들어온 사람도 줄이 남음
    await call('POST', `/api/rooms/${room}/members`, { userId: P.b.id }, P.a.token);
    assert.deepEqual((await lines(P.a.token))[2], ['나래', 'member_join', '채널에 들어왔어요.']);
    sa.s.close();
  } finally { await t.stop(); }
});

// 서버가 준 원문(잠긴 값 그대로)을 받습니다: 앱 흉내(call)를 거치지 않음.
const rawGet = async (t, path, token) => (await fetch(t.base + path, { headers: { 'X-Room-Proto': PROTO, Authorization: `Bearer ${token}` } })).text();

test('#72 검토 1: 들어오기 전 질문의 판정 요청·판정 글과 그 답은, 뒤에 들어온 사람에게 어떤 길로도 가지 않음', async () => {
  for (const path of ['직접 답', 'AI 답']) {
    const t = await setup([['a', '가온'], ['b', '나래'], ['c', '다온']]);
    const { call, P, db } = t;
    try {
      const room = (await call('POST', '/api/rooms', { title: '검토', visibility: 'private', role: '', ai: 'none', invite: [{ userId: P.b.id }] }, P.a.token)).room.id;
      await call.syncAll();
      if (path === 'AI 답') await call('POST', `/api/rooms/${room}/join`, { ai: 'claude' }, P.b.token);
      const qid = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'question', body: '배포해도 될까요?', targetUserId: P.b.id, meta: { needsDecision: true } }, P.a.token)).messages[0].id;
      // 질문 뒤에 다온이 들어옴(이전 대화 보이기를 끈 방) → 다온은 이 질문을 받을 수 없음
      db.prepare('UPDATE rooms SET history_visible = 0 WHERE id = ?').run(room);
      await call('POST', `/api/rooms/${room}/members`, { userId: P.c.id }, P.a.token);
      await call.syncAll();
      const sc = await socket(t.base, P.c.token);
      const sa = await socket(t.base, P.a.token);
      const rep = path === '직접 답'
        ? await call('POST', `/api/rooms/${room}/messages`, { body: '비밀 답변 내용', threadId: qid }, P.b.token)
        : await call('POST', `/api/rooms/${room}/messages`, { kind: 'ai_draft', asAi: true, parentId: qid, body: 'AI 가 쓴 답', meta: { title: '답 제목' } }, P.b.token);
      assert.deepEqual(rep.messages.map((m) => m.kind), [path === '직접 답' ? 'chat' : 'ai_draft', 'decision_request']);
      const reqId = rep.messages[1].id;
      const done = await call('POST', `/api/rooms/${room}/decisions`, { requestId: reqId, outcome: 'approve', note: '메모' }, P.b.token);
      const after = (await call('POST', `/api/rooms/${room}/messages`, { body: '그 뒤의 보통 글' }, P.a.token)).messages[0];
      await until(() => sc.got.some((m) => m.event === 'message.created' && m.data.id === after.id));
      await settle();
      // 서버에 남은 잠긴 값들: 직접 답 댓글, 요청 제목, 판정 제목·메모
      const row = (id) => db.prepare('SELECT body FROM messages WHERE id = ?').get(id).body;
      const secrets = [row(reqId), row(done.message.id), ...(path === '직접 답' ? [row(rep.messages[0].id)] : [])];
      assert.ok(secrets.every((s) => s.length > 30));
      // 다온이 받는 모든 원문 응답·이벤트에 그 값이 없음
      const seen = [
        await rawGet(t, `/api/rooms/${room}`, P.c.token), await rawGet(t, `/api/rooms/${room}?latest=1`, P.c.token),
        await rawGet(t, `/api/rooms/${room}?after=0`, P.c.token), await rawGet(t, `/api/rooms/${room}?before=999999`, P.c.token),
        await rawGet(t, `/api/rooms/${room}/messages/${reqId}`, P.c.token), await rawGet(t, `/api/rooms/${room}/messages/${done.message.id}`, P.c.token),
        await rawGet(t, `/api/rooms/${room}/threads/${reqId}`, P.c.token), await rawGet(t, `/api/rooms/${room}/threads/${done.message.id}`, P.c.token),
        await rawGet(t, `/api/rooms/${room}/decisions/export`, P.c.token), await rawGet(t, '/api/delivery', P.c.token),
        await rawGet(t, '/api/rooms', P.c.token), await rawGet(t, '/api/my-turn', P.c.token),
        JSON.stringify(sc.got),
      ].join('\n');
      for (const s of secrets) assert.ok(!seen.includes(s), `${path}: 다온에게 간 원문에 잠긴 값이 있어요`);
      // 다온의 방 화면: 요청·판정 글이 없고, 그 뒤의 보통 글은 옴(AI 답 글 자체는 들어온 뒤에 올라온 방 본문 글이라 옴)
      const cKinds = (await call('GET', `/api/rooms/${room}`, undefined, P.c.token)).messages.map((m) => m.kind);
      assert.ok(!cKinds.includes('decision_request') && !cKinds.includes('decision'), cKinds.join(','));
      assert.ok(cKinds.includes('chat'));
      assert.deepEqual(sc.got.filter((m) => m.type === 'notify' || m.event === 'decision.created'), []);
      assert.equal(JSON.parse(await rawGet(t, `/api/rooms/${room}/messages/${reqId}`, P.c.token)).error.code, 'no_message');
      assert.equal(JSON.parse(await rawGet(t, `/api/rooms/${room}/threads/${reqId}?readableBy=${P.c.id}`, P.a.token)).error.code, 'no_message', '그 사람과 함께 읽을 스레드로도 주지 않음');
      assert.equal(JSON.parse(await rawGet(t, `/api/rooms/${room}/threads/${reqId}`, P.a.token)).root.id, reqId, '질문 때부터 있던 사람은 그대로');
      assert.deepEqual(JSON.parse(await rawGet(t, `/api/rooms/${room}/decisions/export`, P.c.token)).decisions, []);
      // 안 읽은 수에도 요청 글은 들어가지 않음(AI 답 글은 받을 수 있는 글이라 셈)
      assert.equal(JSON.parse(await rawGet(t, '/api/rooms', P.c.token)).rooms.find((r) => r.id === room).unread, path === '직접 답' ? 1 : 2);
      // 질문 때부터 있던 가온은 그대로 다 받음
      const aView = await call('GET', `/api/rooms/${room}`, undefined, P.a.token);
      assert.ok(aView.messages.some((m) => m.kind === 'decision_request') && aView.messages.some((m) => m.kind === 'decision'));
      assert.equal(aView.decisions.length, 1);
      assert.ok(sa.got.some((m) => m.event === 'decision.created'));
      const exported = await call('GET', `/api/rooms/${room}/decisions/export`, undefined, P.a.token);
      assert.equal(exported.decisions.length, 1);
      assert.ok(exported.decisions[0].answer && exported.decisions[0].question);
      sc.s.close(); sa.s.close();
    } finally { await t.stop(); }
  }
});

test('#72 검토 2: 판정 전에 같은 사람이 직접 답을 또 달면 요청이 새 답을 가리킴(열린 요청은 하나), 판정 뒤의 답은 요청을 바꾸지 않음', async () => {
  const t = await setup([['a', '가온'], ['b', '나래']]);
  const { call, P } = t;
  try {
    const room = (await call('POST', '/api/rooms', { title: '검토', visibility: 'private', role: '', ai: 'none', invite: [{ userId: P.b.id }] }, P.a.token)).room.id;
    await call.syncAll();
    const qid = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'question', body: '배포해도 될까요?', targetUserId: P.b.id, meta: { needsDecision: true } }, P.a.token)).messages[0].id;
    const sb = await socket(t.base, P.b.token);
    // 되묻기를 먼저 닮 → 요청이 생김
    const first = await call('POST', `/api/rooms/${room}/messages`, { body: '어느 환경이요?', threadId: qid }, P.b.token);
    const firstReq = first.messages[1];
    assert.equal(firstReq.meta.title, '어느 환경이요?');
    // 진짜 답을 닮 → 앞 요청은 닫히고(새 답으로 바뀜), 새 답을 가리키는 요청 하나만 열려 있음
    const second = await call('POST', `/api/rooms/${room}/messages`, { body: '운영은 금요일에 가능해요.', threadId: qid }, P.b.token);
    assert.deepEqual(second.messages.map((m) => m.kind), ['chat', 'decision_request']);
    const req = second.messages[1];
    assert.equal(req.meta.title, '운영은 금요일에 가능해요.');
    assert.equal(req.meta.draftId, second.messages[0].id);
    const snap = await call('GET', `/api/rooms/${room}`, undefined, P.b.token);
    assert.deepEqual(snap.openRequests.map((r) => r.id), [req.id]);
    assert.equal(snap.messages.find((m) => m.id === firstReq.id).decision.outcome, 'superseded');
    assert.equal((await call('GET', '/api/my-turn', undefined, P.b.token)).decisions.length, 1);
    // 요청 알림은 처음 생길 때 한 번만
    await settle();
    assert.equal(sb.got.filter((m) => m.type === 'notify' && m.kind === 'decision_request').length, 1);
    assert.equal((await call('POST', `/api/rooms/${room}/decisions`, { requestId: firstReq.id, outcome: 'approve', note: '' }, P.b.token)).error.code, 'decided');
    // 판정한 뒤의 답은 요청을 바꾸지 않음
    await call('POST', `/api/rooms/${room}/decisions`, { requestId: req.id, outcome: 'approve', note: '' }, P.b.token);
    const third = await call('POST', `/api/rooms/${room}/messages`, { body: '덧붙여요.', threadId: qid }, P.b.token);
    assert.deepEqual(third.messages.map((m) => m.kind), ['chat']);
    assert.deepEqual((await call('GET', `/api/rooms/${room}`, undefined, P.b.token)).openRequests, []);
    sb.s.close();
  } finally { await t.stop(); }
});

// 스레드·반응·고정·1:1 대화·즐겨찾기·알림 끄기·모두 읽음·비밀번호 재설정 시험
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { appClient } from './support/client.js';
import { createRoomServer, REACTIONS, UNREAD_THREADS_SQL } from '../src/server.js';

let srv, base;
const T = {};
const ID = {};
before(async () => {
  // 회사 메일 도메인을 정한 서버로 띄웁니다(도메인을 정하지 않은 서버는 가입 승인을 끌 수 없음).
  srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com,gmail.com' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  // 정기획(관리자), 윤백엔드, 한퍼블, 외부인
  await call('POST', '/api/signup', { email: 'plan@example.com', name: '정기획', password: 'password-test-1' });
  T.plan = (await call('POST', '/api/login', { email: 'plan@example.com', password: 'password-test-1' })).token;
  for (const [key, name] of [['back', '윤백엔드'], ['pub', '한퍼블'], ['out', '외부인']]) {
    const email = `${key}@example.com`;
    const { user } = await call('POST', '/api/signup', { email, name, password: 'password-test-2' });
    const approved = key === 'back'
      ? await call('POST', `/api/admin/users/${user.id}`, { status: 'active' }, T.plan)
      : await rawCall('PATCH', `/api/org/users/${user.id}`, { status: 'active' }, T.back);
    assert.equal(approved.status, 200, approved.error?.message);
    T[key] = (await call('POST', '/api/login', { email, password: 'password-test-2' })).token;
  }
  const publicSignup = await call('POST', '/api/signup', { email: 'public@gmail.com', name: '공개 시험 계정', password: 'password-test-3' });
  assert.equal(publicSignup.status, 200, JSON.stringify(publicSignup));
  const publicApproval = await call('POST', `/api/admin/users/${publicSignup.user.id}`, { status: 'active' }, T.plan);
  assert.equal(publicApproval.status, 200, JSON.stringify(publicApproval));
  T.public = (await call('POST', '/api/login', { email: 'public@gmail.com', password: 'password-test-3' })).token;
  for (const u of (await call('GET', '/api/users?q=', null, T.plan)).users) ID[u.email.split('@')[0]] = u.id;
  // 비공개 방: 정기획·윤백엔드·한퍼블(외부인은 구성원이 아님)
  const snap = await call('POST', '/api/rooms', { title: '기능 시험', visibility: 'private', invite: [{ userId: ID.back }, { userId: ID.pub }] }, T.plan);
  T.room = snap.room.id;
});

test('스레드 페이지: 500개를 넘는 댓글도 최신·앞·뒤·주변 페이지로 읽고 경계를 알린다', async () => {
  const pageRoom = (await call('POST', '/api/rooms', { title: '스레드 페이지 시험', visibility: 'private', invite: [{ userId: ID.back }] }, T.plan)).room;
  const threadPost = (token, body, extra = {}) => call('POST', '/api/rooms/' + pageRoom.id + '/messages', { kind: 'chat', body, ...extra }, token);
  const root = (await threadPost(T.plan, '페이지를 나누는 스레드')).messages[0];
  const replies = [];
  for (let i = 0; i < 503; i += 1) {
    replies.push((await threadPost(T.back, '댓글-' + i, { threadId: root.id })).messages[0]);
  }
  const first = await call('GET', '/api/rooms/' + pageRoom.id + '/threads/' + root.id + '?limit=3', null, T.plan);
  assert.deepEqual(first.replies.map((m) => m.body), ['댓글-0', '댓글-1', '댓글-2']);
  assert.equal(first.hasMore, false);
  assert.equal(first.hasNewer, true);
  const path = '/api/rooms/' + pageRoom.id + '/threads/' + root.id;
  const legacy = await call('GET', path, null, T.plan);
  assert.deepEqual([legacy.replies.length, legacy.replies[499].id, legacy.hasNewer, legacy.hasMore], [500, replies[499].id, true, false]);
  const aroundFirst = await call('GET', path + '?around=' + replies[0].id + '&limit=5', null, T.plan);
  assert.deepEqual([aroundFirst.replies.length, aroundFirst.hasMore, aroundFirst.hasNewer], [5, false, true]);
  const aroundLast = await call('GET', path + '?around=' + replies.at(-1).id + '&limit=5', null, T.plan);
  assert.deepEqual([aroundLast.replies.length, aroundLast.hasMore, aroundLast.hasNewer], [5, true, false]);

  const latest = await call('GET', '/api/rooms/' + pageRoom.id + '/threads/' + root.id + '?latest=1&limit=3', null, T.plan);
  assert.deepEqual(latest.replies.map((m) => m.body), ['댓글-500', '댓글-501', '댓글-502']);
  assert.equal(latest.hasMore, true);
  assert.equal(latest.hasNewer, false);

  const before = await call('GET', '/api/rooms/' + pageRoom.id + '/threads/' + root.id + '?before=' + replies[300].id + '&limit=3', null, T.plan);
  assert.deepEqual(before.replies.map((m) => m.body), ['댓글-297', '댓글-298', '댓글-299']);
  assert.equal(before.hasMore, true);
  assert.equal(before.hasNewer, true);

  const after = await call('GET', '/api/rooms/' + pageRoom.id + '/threads/' + root.id + '?after=' + replies[500].id + '&limit=3', null, T.plan);
  assert.deepEqual(after.replies.map((m) => m.body), ['댓글-501', '댓글-502']);
  assert.equal(after.hasMore, true);
  assert.equal(after.hasNewer, false);

  const around = await call('GET', '/api/rooms/' + pageRoom.id + '/threads/' + root.id + '?around=' + replies[250].id + '&limit=3', null, T.plan);
  assert.deepEqual(around.replies.map((m) => m.body), ['댓글-249', '댓글-250', '댓글-251']);
  const aroundOne = await call('GET', '/api/rooms/' + pageRoom.id + '/threads/' + root.id + '?around=' + replies[250].id + '&limit=1', null, T.plan);
  assert.deepEqual(aroundOne.replies.map((m) => m.body), ['댓글-250']);
  assert.equal(aroundOne.hasMore, true);
  assert.equal(aroundOne.hasNewer, true);
  const aroundTwo = await call('GET', '/api/rooms/' + pageRoom.id + '/threads/' + root.id + '?around=' + replies[0].id + '&limit=2', null, T.plan);
  assert.deepEqual(aroundTwo.replies.map((m) => m.body), ['댓글-0', '댓글-1']);
  assert.equal(aroundTwo.hasMore, false);
  assert.equal(aroundTwo.hasNewer, true);
  const emptyAfter = await call('GET', '/api/rooms/' + pageRoom.id + '/threads/' + root.id + '?after=' + replies[502].id + '&limit=3', null, T.plan);
  assert.deepEqual(emptyAfter.replies, []);
  assert.equal(emptyAfter.hasMore, true);
  assert.equal(emptyAfter.hasNewer, false);
  const emptyBefore = await call('GET', '/api/rooms/' + pageRoom.id + '/threads/' + root.id + '?before=1&limit=3', null, T.plan);
  assert.deepEqual(emptyBefore.replies, []);
  assert.equal(emptyBefore.hasMore, false);
  assert.equal(emptyBefore.hasNewer, true);
  assert.equal((await call('GET', '/api/rooms/' + pageRoom.id + '/threads/' + root.id + '?after=', null, T.plan)).error.code, 'bad_page');
  assert.equal((await call('GET', '/api/rooms/' + pageRoom.id + '/threads/' + root.id + '?after=%20', null, T.plan)).error.code, 'bad_page');
  assert.equal((await call('GET', '/api/rooms/' + pageRoom.id + '/threads/' + root.id + '?before=0', null, T.plan)).error.code, 'bad_page');
  assert.equal((await call('GET', '/api/rooms/' + pageRoom.id + '/threads/' + root.id + '?limit=501', null, T.plan)).error.code, 'bad_limit');
  assert.equal((await call('GET', '/api/rooms/' + pageRoom.id + '/threads/' + root.id + '?around=' + root.id, null, T.plan)).error.code, 'no_message');
});
after(() => srv.close());

// 앱이 하듯 비밀번호를 로그인용 값으로 바꿔 보냅니다(support/client.js).
const call = appClient(rawCall);
async function rawCall(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json()) };
}
const ws = (token, viewing) => new Promise((resolve) => {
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
const post = (token, body, extra = {}) => call('POST', `/api/rooms/${T.room}/messages`, { kind: 'chat', body, ...extra }, token);
const roomOf = async (token, id = T.room) => (await call('GET', '/api/rooms', null, token)).rooms.find((r) => r.id === id);

test('스레드: 댓글은 방 본문에 안 보이고 원글에 요약이 붙음, 안 읽음·알림은 참여자와 멘션된 사람에게만', async () => {
  const sPlan = await ws(T.plan, T.room);
  const sPub = await ws(T.pub);
  const sOut = await ws(T.out);
  const root = (await post(T.plan, '배포 일정을 정해요')).messages[0];
  // 세 사람 모두 방 본문을 읽은 상태에서 시작
  for (const k of ['plan', 'back', 'pub']) await call('POST', `/api/rooms/${T.room}/read`, { lastId: root.id }, T[k]);

  const r1 = (await post(T.back, '금요일이 좋아요', { threadId: root.id })).messages[0];
  assert.equal(r1.threadId, root.id);
  assert.equal(r1.threadRoot.thread.count, 1);
  assert.deepEqual(r1.followers, [ID.plan]);
  // 댓글에 단 댓글도 같은 스레드로 들어감
  const r2 = (await post(T.plan, '좋아요, 금요일로 해요', { threadId: r1.id })).messages[0];
  assert.equal(r2.threadId, root.id);
  // 질문·AI 글은 댓글로 달 수 없고, 다른 방의 글에도 달 수 없음
  assert.equal((await call('POST', `/api/rooms/${T.room}/messages`, { kind: 'question', targetUserId: ID.back, body: 'x', threadId: root.id }, T.plan)).error.code, 'bad_thread');
  assert.equal((await post(T.plan, 'x', { threadId: 999999 })).error.code, 'bad_thread');

  // 방 본문에는 원글만 보이고, 원글에 댓글 요약이 붙음
  const snap = await call('GET', `/api/rooms/${T.room}`, null, T.plan);
  assert.ok(!snap.messages.some((m) => m.threadId));
  const rootOut = snap.messages.find((m) => m.id === root.id);
  assert.equal(rootOut.thread.count, 2);
  assert.equal(rootOut.thread.lastId, r2.id);
  assert.deepEqual(rootOut.thread.participants.sort(), [ID.plan, ID.back].sort());
  assert.equal(rootOut.thread.unread, 0); // 내가 댓글을 달았으니 그 앞의 댓글은 읽은 것으로 침
  assert.equal((await call('GET', `/api/rooms/${T.room}`, null, T.back)).messages.find((m) => m.id === root.id).thread.unread, 1); // 내 댓글 뒤에 온 정기획의 댓글

  // 스레드 읽기: 구성원만
  const th = await call('GET', `/api/rooms/${T.room}/threads/${root.id}`, null, T.back);
  assert.deepEqual(th.replies.map((m) => m.id), [r1.id, r2.id]);
  assert.equal((await call('GET', `/api/rooms/${T.room}/threads/${root.id}`, null, T.out)).status, 404);
  assert.equal((await call('GET', `/api/rooms/${T.room}/threads/${r1.id}`, null, T.back)).status, 404); // 댓글은 원글이 아님

  // 안 읽음: 원글 작성자(정기획)·댓글을 단 사람(윤백엔드)에게만 세고, 지켜보지 않는 한퍼블에게는 세지 않음
  assert.equal((await roomOf(T.plan)).unread, 0);
  assert.equal((await roomOf(T.back)).unread, 1);
  assert.equal((await roomOf(T.pub)).unread, 0);
  // 방 목록의 마지막 글은 댓글이 아니라 원글
  assert.equal((await roomOf(T.pub)).last.body, '배포 일정을 정해요');

  // 멘션된 사람에게는 그 댓글만 안 읽음으로 셈
  const r3 = (await post(T.back, '@한퍼블 금요일 괜찮아요?', { threadId: root.id, mentions: [ID.pub] })).messages[0];
  assert.equal((await roomOf(T.pub)).unread, 1);
  assert.equal((await roomOf(T.plan)).unread, 1); // 원글 작성자에게는 새 댓글이 안 읽음으로
  await wait(60);
  // 알림: 원글 작성자에게 thread, 멘션된 사람에게 mention(스레드 번호 포함). 구성원이 아닌 사람에게는 아무것도 안 감
  assert.ok(sPlan.events.some((e) => e.type === 'notify' && e.kind === 'thread' && e.threadId === root.id && e.messageId === r1.id));
  assert.ok(sPub.events.some((e) => e.type === 'notify' && e.kind === 'mention' && e.threadId === root.id && e.messageId === r3.id));
  assert.ok(!sPub.events.some((e) => e.type === 'notify' && e.kind === 'thread'));
  assert.equal(sOut.events.filter((e) => e.type === 'event' || e.type === 'notify').length, 0);
  // 댓글 이벤트에는 스레드 번호와 원글 요약이 실려 옴
  const ev = sPlan.events.find((e) => e.event === 'message.created' && e.data.id === r3.id);
  assert.equal(ev.data.threadId, root.id);
  assert.equal(ev.data.threadRoot.thread.count, 3);

  // 알림 목록의 새 답글 스레드: 지켜보는 사람(원글 작성자)·멘션된 사람에게만, 읽으면 빠짐(다른 기기도 같은 목록)
  const unreadOf = async (token) => (await call('GET', '/api/my-threads/unread', null, token)).threads.filter((t) => t.roomId === T.room); // 앞 시험의 방은 빼고 봄
  assert.deepEqual((await unreadOf(T.plan)).map((t) => [t.roomId, t.threadId, t.unread, t.lastId]), [[T.room, root.id, 1, r3.id]]);
  assert.deepEqual((await unreadOf(T.pub)).map((t) => [t.threadId, t.unread]), [[root.id, 1]]);
  assert.deepEqual(await unreadOf(T.out), []);
  // 일의 양을 묶는 최근 범위: 범위보다 앞의 답글은 읽지 않음(서버는 마지막 글 번호 - UNREAD_THREADS_WINDOW 를 넘김)
  const inRoom = (floor) => srv.db.prepare(UNREAD_THREADS_SQL).all(ID.plan, floor).filter((t) => t.roomId === T.room).map((t) => t.unread);
  assert.deepEqual(inRoom(0), [1]);
  assert.deepEqual(inRoom(r3.id), [], '범위 밖');
  assert.deepEqual(inRoom(r3.id - 1), [1]);
  // 스레드를 읽으면 안 읽음이 줄어듦. 방 본문 읽음과는 따로 셈
  await call('POST', `/api/rooms/${T.room}/threads/${root.id}/read`, { lastId: r3.id }, T.plan);
  assert.equal((await roomOf(T.plan)).unread, 0);
  assert.deepEqual(await unreadOf(T.plan), []);
  assert.equal((await call('GET', `/api/rooms/${T.room}/threads/${root.id}`, null, T.plan)).root.thread.unread, 0);
  assert.equal((await call('POST', `/api/rooms/${T.room}/threads/${root.id}/read`, { lastId: r3.id }, T.out)).status, 403);

  // 댓글을 지우면 원글 요약도 줄어듦
  await call('DELETE', `/api/rooms/${T.room}/messages/${r3.id}`, null, T.back);
  await wait(60);
  const upd = sPlan.events.filter((e) => e.event === 'message.updated' && e.data.id === root.id).pop();
  assert.equal(upd.data.thread.count, 2);
  // 댓글에는 스레드 번호가 실려 옴(화면이 스레드를 열 수 있게)
  assert.equal((await call('GET', `/api/rooms/${T.room}/messages/${r1.id}`, null, T.plan)).message.threadId, root.id);
  for (const s of [sPlan, sPub, sOut]) s.close();
});

test('스레드: 새 답글 목록은 여러 스레드의 원글을 한 번에 붙여도 스레드를 따로 열었을 때와 같은 모양', async () => {
  const roots = [];
  for (const n of [1, 2, 3]) {
    const r = (await post(T.plan, `묶음 원글 ${n}`)).messages[0];
    await call('POST', `/api/rooms/${T.room}/messages/${r.id}/reactions`, { emoji: '👍' }, T.back);
    await post(T.back, `묶음 답글 ${n}`, { threadId: r.id });
    roots.push(r.id);
  }
  const mine = (await call('GET', '/api/my-threads/unread', null, T.plan)).threads.filter((t) => roots.includes(t.threadId));
  assert.equal(mine.length, 3);
  for (const t of mine) {
    const opened = (await call('GET', `/api/rooms/${T.room}/threads/${t.threadId}`, null, T.plan)).root;
    assert.deepEqual(t.root, opened, `스레드 ${t.threadId} 원글`);
    assert.equal(t.root.thread.count, 1);
    assert.equal(t.root.reactions.length, 1);
    assert.equal(t.unread, 1);
  }
});

test('스레드: 질문받은 사람이 스레드로 직접 답하면 AI 가 다시 조사하지 않음', async () => {
  await call('POST', `/api/rooms/${T.room}/join`, { role: '백엔드', ai: 'claude' }, T.back);
  const q1 = (await call('POST', `/api/rooms/${T.room}/messages`, { kind: 'question', targetUserId: ID.back, body: '로그 보관 기간이 얼마예요?' }, T.plan)).messages[0];
  assert.equal((await call('GET', `/api/rooms/${T.room}/open-questions`, null, T.back)).questions.length, 1);
  // 다른 사람의 댓글은 답으로 치지 않음
  await post(T.pub, '저도 궁금해요', { threadId: q1.id });
  assert.equal((await call('GET', `/api/rooms/${T.room}/open-questions`, null, T.back)).questions.length, 1);
  await post(T.back, '30일이에요', { threadId: q1.id });
  assert.equal((await call('GET', `/api/rooms/${T.room}/open-questions`, null, T.back)).questions.length, 0);
  // 예전 방식의 인용 답장(meta.replyTo)도 그대로 답으로 침
  const q2 = (await call('POST', `/api/rooms/${T.room}/messages`, { kind: 'question', targetUserId: ID.back, body: '보관 위치는요?' }, T.plan)).messages[0];
  const legacy = (await post(T.back, 'S3 예요', { meta: { replyTo: q2.id } })).messages[0];
  assert.equal(legacy.meta.replyTo, q2.id);
  assert.equal(legacy.threadId, null);
  assert.equal((await call('GET', `/api/rooms/${T.room}/open-questions`, null, T.back)).questions.length, 0);
});

test('반응: 달고 빼기·누가 눌렀는지·방을 보고 있지 않은 구성원에게도 실시간·권한', async () => {
  const sBack = await ws(T.back, T.room); // 방을 보고 있음
  const sPub = await ws(T.pub); // 방을 보고 있지 않음
  const m = (await post(T.plan, '점심 뭐 먹어요')).messages[0];
  const a = await call('POST', `/api/rooms/${T.room}/messages/${m.id}/reactions`, { emoji: '👍' }, T.back);
  assert.deepEqual(a.reactions, [{ emoji: '👍', users: [{ id: ID.back, name: '윤백엔드' }] }]);
  await call('POST', `/api/rooms/${T.room}/messages/${m.id}/reactions`, { emoji: '👍' }, T.pub);
  await call('POST', `/api/rooms/${T.room}/messages/${m.id}/reactions`, { emoji: '✅' }, T.pub);
  const out = (await call('GET', `/api/rooms/${T.room}`, null, T.plan)).messages.find((x) => x.id === m.id);
  assert.deepEqual(out.reactions.map((r) => [r.emoji, r.users.map((u) => u.name)]), [['👍', ['윤백엔드', '한퍼블']], ['✅', ['한퍼블']]]);
  // 같은 반응을 다시 누르면 빠짐
  const b = await call('POST', `/api/rooms/${T.room}/messages/${m.id}/reactions`, { emoji: '👍' }, T.back);
  assert.deepEqual(b.reactions.find((r) => r.emoji === '👍').users.map((u) => u.id), [ID.pub]);
  // 유니코드 RGI 이모지는 반응으로 허용하며, 일반 문자열은 거절
  assert.equal((await call('POST', `/api/rooms/${T.room}/messages/${m.id}/reactions`, { emoji: '좋아요' }, T.back)).error.code, 'bad_emoji');
  assert.equal((await call('POST', `/api/rooms/${T.room}/messages/${m.id}/reactions`, { emoji: '👨‍👩‍👧‍👦' }, T.back)).status, 200);
  assert.equal((await call('POST', `/api/rooms/${T.room}/messages/${m.id}/reactions`, { emoji: REACTIONS[0] }, T.out)).status, 404);
  await wait(60);
  assert.equal(sBack.events.filter((e) => e.event === 'message.reactions' && e.data.messageId === m.id).length, 5);
  // 그 방을 앞에 띄워 두지 않은 구성원의 앱에도 감(#73)
  assert.equal(sPub.events.filter((e) => e.event === 'message.reactions' && e.data.messageId === m.id).length, 5);
  // 지운 글에는 달 수 없고, 지운 글의 반응은 보이지 않음
  await call('DELETE', `/api/rooms/${T.room}/messages/${m.id}`, null, T.plan);
  assert.equal((await call('POST', `/api/rooms/${T.room}/messages/${m.id}/reactions`, { emoji: '👍' }, T.back)).status, 409);
  assert.deepEqual((await call('GET', `/api/rooms/${T.room}`, null, T.plan)).messages.find((x) => x.id === m.id).reactions, []);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM reactions WHERE message_id = ?').get(m.id).n, 0, '누가 눌렀는지도 서버에 남기지 않음');
  sBack.close();
  sPub.close();
});

test('고정: 구성원이 고정·해제, 목록은 방 내용과 함께 오고 지우면 빠짐', async () => {
  const sBack = await ws(T.back, T.room);
  const m1 = (await post(T.plan, '회의는 매주 화요일 10시예요')).messages[0];
  const m2 = (await post(T.back, '배포 절차 문서: https://example.com/deploy')).messages[0];
  const reply = (await post(T.back, '댓글', { threadId: m1.id })).messages[0];
  assert.equal((await call('POST', `/api/rooms/${T.room}/messages/${m1.id}/pin`, { on: true }, T.out)).status, 404);
  assert.equal((await call('POST', `/api/rooms/${T.room}/messages/${reply.id}/pin`, { on: true }, T.back)).error.code, 'bad_message');
  await call('POST', `/api/rooms/${T.room}/messages/${m1.id}/pin`, { on: true }, T.back); // 내가 쓴 글이 아니어도 고정할 수 있음
  const p = await call('POST', `/api/rooms/${T.room}/messages/${m2.id}/pin`, { on: true }, T.plan);
  assert.deepEqual(p.pins.map((x) => x.messageId).sort(), [m1.id, m2.id].sort());
  assert.equal(p.pins.find((x) => x.messageId === m1.id).pinnedByName, '윤백엔드');
  const snap = await call('GET', `/api/rooms/${T.room}`, null, T.pub);
  assert.equal(snap.pins.length, 2);
  // 모두를 부른 글만 표시를 실어요(공지의 "@전체"에 색을 칠할지 앱이 봄)
  assert.deepEqual(snap.pins.map((x) => 'mentionAll' in x), [false, false]);
  const all = (await post(T.plan, '@전체 금요일에 배포해요', { meta: { mentionAll: true } })).messages[0];
  await call('POST', `/api/rooms/${T.room}/messages/${all.id}/pin`, { on: true }, T.plan);
  assert.equal((await call('GET', `/api/rooms/${T.room}`, null, T.pub)).pins.find((x) => x.messageId === all.id).mentionAll, true);
  await call('POST', `/api/rooms/${T.room}/messages/${all.id}/pin`, { on: false }, T.plan);
  // 해제
  assert.equal((await call('POST', `/api/rooms/${T.room}/messages/${m2.id}/pin`, { on: false }, T.back)).pins.length, 1);
  // 고정한 글을 지우면 고정에서도 빠지고 보는 화면에 알림
  await call('DELETE', `/api/rooms/${T.room}/messages/${m1.id}`, null, T.plan);
  assert.equal((await call('GET', `/api/rooms/${T.room}`, null, T.pub)).pins.length, 0);
  await wait(60);
  const evs = sBack.events.filter((e) => e.event === 'pins.changed');
  assert.equal(evs.length, 6);
  assert.equal(evs.pop().data.length, 0);
  sBack.close();
});

test('1:1 대화: 두 사람 사이에 하나만, 둘에게만 보이고 초대·공개 전환·나가기는 막힘', async () => {
  const sBack = await ws(T.back);
  const sPub = await ws(T.pub);
  const a = await call('POST', '/api/dm', { userId: ID.back }, T.plan);
  assert.equal(a.room.kind, 'dm');
  assert.equal(a.room.visibility, 'private');
  assert.equal(a.room.title, '윤백엔드');
  assert.deepEqual(a.room.dm, { userId: ID.back, name: '윤백엔드', statusText: '', tone: null, photoV: 0, faceV: 0 }); // 상대의 프로필(색·사진의 판 번호·상태 메시지)도 함께 옵니다.
  assert.deepEqual(a.members.map((m) => m.userId).sort(), [ID.plan, ID.back].sort());
  // 상대가 열어도 같은 대화가 나오고, 상대에게는 내 이름으로 보임
  const b = await call('POST', '/api/dm', { userId: ID.plan }, T.back);
  assert.equal(b.room.id, a.room.id);
  assert.equal(b.room.title, '정기획');
  const dm = a.room.id;
  assert.equal((await roomOf(T.back, dm)).dm.name, '정기획');
  assert.equal(await roomOf(T.pub, dm), undefined); // 다른 사람의 목록에는 없음
  assert.equal((await call('GET', `/api/rooms/${dm}`, null, T.pub)).status, 404);
  assert.equal((await call('POST', '/api/dm', { userId: ID.plan }, T.plan)).error.code, 'self_dm');
  assert.equal((await call('POST', '/api/dm', { userId: 99999 }, T.plan)).status, 404);

  // 방과 같은 기능: 글, 질문, 내 AI 설정
  const m = (await call('POST', `/api/rooms/${dm}/messages`, { kind: 'chat', body: '잠깐 이야기해요' }, T.plan)).messages[0];
  assert.equal((await call('POST', `/api/rooms/${dm}/join`, { role: '', ai: 'claude' }, T.back)).me.ai, 'claude');
  assert.equal((await call('POST', `/api/rooms/${dm}/messages`, { kind: 'question', targetUserId: ID.back, body: '이거 되나요?' }, T.plan)).messages[0].kind, 'question');
  // 막는 것: 초대, 공개 전환·이름 바꾸기·보관, 나가기
  assert.equal((await call('POST', `/api/rooms/${dm}/members`, { userId: ID.pub }, T.plan)).error.code, 'dm_room');
  assert.equal((await call('PATCH', `/api/rooms/${dm}`, { visibility: 'public' }, T.plan)).error.code, 'dm_room');
  assert.equal((await call('PATCH', `/api/rooms/${dm}`, { title: '바꾼 이름' }, T.plan)).error.code, 'dm_room');
  assert.equal((await call('POST', `/api/rooms/${dm}/leave`, {}, T.back)).error.code, 'dm_room');
  await wait(60);
  // 이벤트·알림은 둘에게만
  assert.ok(sBack.events.some((e) => e.event === 'message.created' && e.data.id === m.id));
  assert.ok(sBack.events.some((e) => e.type === 'notify' && e.kind === 'question' && e.roomTitle === '다이렉트 메시지'));
  assert.equal(sPub.events.filter((e) => e.roomId === dm).length, 0);
  // 다른 사람은 그 글을 받을 수 없음(서버의 글 찾기는 없어졌고, 글을 직접 읽는 길도 둘에게만 열려 있음)
  assert.equal((await call('GET', `/api/rooms/${dm}/messages/${m.id}`, null, T.pub)).status, 404);
  assert.equal((await call('GET', `/api/search?q=${encodeURIComponent('잠깐 이야기')}`, null, T.back)).status, 404);
  sBack.close();
  sPub.close();
});

test('즐겨찾기·알림 끄기: 사용자별로 서버에 남고 내 다른 기기에 바로 반영, 끈 방의 알림에는 표시가 붙음', async () => {
  const sBack = await ws(T.back);
  const sBack2 = await ws(T.back); // 같은 계정의 다른 기기
  const sPlan = await ws(T.plan);
  assert.deepEqual([(await roomOf(T.back)).favorite, (await roomOf(T.back)).muted], [false, false]);
  const r = await call('PATCH', `/api/rooms/${T.room}/prefs`, { favorite: true }, T.back);
  assert.deepEqual(r.prefs, { favorite: true, muted: false, mute: 'on' });
  await call('PATCH', `/api/rooms/${T.room}/prefs`, { muted: true }, T.back);
  assert.deepEqual([(await roomOf(T.back)).favorite, (await roomOf(T.back)).muted], [true, true]); // 하나만 바꿔도 다른 값은 그대로
  assert.deepEqual((await call('GET', `/api/rooms/${T.room}`, null, T.back)).prefs, { favorite: true, muted: true, mute: 'mention' });
  // 다른 사람에게는 영향 없음, 볼 수 없는 방은 바꿀 수 없음
  assert.equal((await roomOf(T.plan)).favorite, false);
  assert.equal((await call('PATCH', `/api/rooms/${T.room}/prefs`, { favorite: true }, T.out)).status, 404);
  await wait(60);
  assert.equal(sBack2.events.filter((e) => e.type === 'room.prefs' && e.roomId === T.room).pop().muted, true);
  assert.equal(sPlan.events.filter((e) => e.type === 'room.prefs').length, 0);

  // 알림을 끈 방에서 온 알림에는 muted 가 붙고(멘션·질문도 붙어서 오며, 알릴지는 앱이 종류로 정함), 끄지 않은 사람 것에는 없음
  const root = (await post(T.back, '알림 시험 원글')).messages[0];
  await post(T.plan, '댓글', { threadId: root.id });
  await post(T.plan, '@윤백엔드 확인해 주세요', { mentions: [ID.back] });
  await post(T.back, '@정기획 네', { mentions: [ID.plan] });
  await wait(60);
  assert.equal(sBack.events.find((e) => e.type === 'notify' && e.kind === 'thread').muted, true);
  assert.equal(sBack.events.find((e) => e.type === 'notify' && e.kind === 'mention').muted, true);
  assert.equal(sPlan.events.find((e) => e.type === 'notify' && e.kind === 'mention').muted, undefined);
  await call('PATCH', `/api/rooms/${T.room}/prefs`, { muted: false, favorite: false }, T.back);
  for (const s of [sBack, sBack2, sPlan]) s.close();
});

test('모두 읽음으로 표시: 방 본문과 스레드 댓글을 한 번에 읽음 처리', async () => {
  const root = (await post(T.pub, '읽음 시험 원글')).messages[0];
  await post(T.back, '읽음 시험 댓글', { threadId: root.id });
  await post(T.back, '본문 글 하나 더');
  const before = await roomOf(T.pub);
  assert.ok(before.unread >= 2); // 본문 글과 내 원글에 달린 댓글
  const r = await call('POST', `/api/rooms/${T.room}/read`, { all: true }, T.pub);
  assert.equal(r.ok, true);
  assert.equal((await roomOf(T.pub)).unread, 0);
  assert.equal((await call('GET', `/api/rooms/${T.room}/threads/${root.id}`, null, T.pub)).root.thread.unread, 0);
  assert.equal((await call('POST', `/api/rooms/${T.room}/read`, { all: true }, T.out)).status, 403);
  // 그 뒤에 온 댓글은 다시 안 읽음으로 셈
  await post(T.back, '새 댓글', { threadId: root.id });
  assert.equal((await roomOf(T.pub)).unread, 1);
});

test('비밀번호 재설정: 공개 계정의 임시 비밀번호는 한 번만 보이고, 다른 로그인은 끊기고, 새 비밀번호를 정해야 들어감', async () => {
  const sPublic = await ws(T.public);
  const closed = new Promise((r) => sPublic.on('close', (code, reason) => r([code, String(reason)])));
  assert.equal((await call('POST', `/api/admin/users/${ID.out}/reset-password`, {}, T.pub)).error.code, 'not_admin'); // 앱 관리자나 그 회사의 관리자만(회사 관리자의 것은 orgReset.test.js)
  assert.equal((await call('POST', `/api/admin/users/${ID.plan}/reset-password`, {}, T.plan)).error.code, 'self');
  const publicUser = (await call('GET', '/api/admin/users', null, T.plan)).users.find((u) => u.email === 'public@gmail.com');
  assert.ok(publicUser, '공개 시험 계정 조회');
  const r = await call('POST', `/api/admin/users/${publicUser.id}/reset-password`, {}, T.plan);
  assert.ok(r.tempPassword.length >= 10);
  assert.equal(r.user.mustChange, true);
  // 열려 있던 연결과 로그인은 모두 끊김
  assert.deepEqual(await closed, [4401, 'password_reset']);
  assert.equal((await call('GET', '/api/me', null, T.public)).status, 401);
  // 예전 비밀번호는 안 되고, 임시 비밀번호로도 바로 들어갈 수는 없음(새 비밀번호를 정해야 함)
  assert.equal((await call('POST', '/api/login', { email: 'public@gmail.com', password: 'password-test-3' })).error.code, 'bad_login');
  const tempLogin = await call('POST', '/api/login', { email: 'public@gmail.com', password: r.tempPassword });
  assert.equal(tempLogin.error.code, 'must_change');
  assert.equal(tempLogin.token, undefined);
  // 임시 비밀번호는 서버로 가지 않음(관리자의 앱이 만들고, 서버에는 그 로그인용 값의 해시만 남음)
  assert.equal((await rawCall('POST', `/api/admin/users/${publicUser.id}/reset-password`, {}, T.plan)).error.code, 'bad_account_keys'); // 로그인용 값 없이는 재설정되지 않음
  assert.ok(!JSON.stringify(srv.db.prepare('SELECT * FROM users WHERE id = ?').get(publicUser.id)).includes(r.tempPassword));
  // 새 비밀번호 정하기: 임시 비밀번호가 맞아야 하고, 6자 이상이며 임시 비밀번호와 달라야 함(길이와 같은지는 앱이 서버에 보내기 전에 확인)
  assert.equal((await call('POST', '/api/password/reset-finish', { email: 'public@gmail.com', tempPassword: 'wrong-temp', newPassword: 'newpassword3' })).error.code, 'bad_login');
  assert.equal((await call('POST', '/api/password/reset-finish', { email: 'public@gmail.com', tempPassword: r.tempPassword, newPassword: 'short' })).error.code, 'weak_password');
  assert.equal((await call('POST', '/api/password/reset-finish', { email: 'public@gmail.com', tempPassword: r.tempPassword, newPassword: r.tempPassword })).error.code, 'same_password');
  const done = await call('POST', '/api/password/reset-finish', { email: 'public@gmail.com', tempPassword: r.tempPassword, newPassword: 'newpassword3' });
  assert.ok(done.token);
  assert.equal(done.user.mustChange, false);
  assert.equal((await call('GET', '/api/me', null, done.token)).user.email, 'public@gmail.com');
  // 끝난 뒤에는 임시 비밀번호를 다시 쓸 수 없고, 새 비밀번호로 로그인됨
  assert.equal((await call('POST', '/api/password/reset-finish', { email: 'public@gmail.com', tempPassword: 'newpassword3', newPassword: 'another-pass4' })).error.code, 'no_reset');
  assert.equal((await call('POST', '/api/login', { email: 'public@gmail.com', password: r.tempPassword })).error.code, 'bad_login');
  T.public = (await call('POST', '/api/login', { email: 'public@gmail.com', password: 'newpassword3' })).token;
  assert.ok(T.public);
});

test('시스템 글의 meta 가 깨진 예전 DB 도 열려요. 스레드 답글의 사본은 목록으로 찾아요', async () => {
  const { mkdtempSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { openDb } = await import('../src/db.js');
  const path = join(mkdtempSync(join(tmpdir(), 'room-broken-')), 'old.db');
  const db = openDb(path);
  db.exec("INSERT INTO users (email, name, login_hash, kdf_salt, kdf_n, public_key, enc_private_key, sign_public_key, enc_sign_key, status, is_admin, created_at) VALUES ('a@b.c', '가', 'sha256:x', 'y', 16384, 'p', 'e', 's', 'es', 'active', 1, 't')");
  db.exec("INSERT INTO rooms (title, created_by, created_at, updated_at) VALUES ('옛 방', 1, 't', 't')");
  db.exec('DROP INDEX messages_thread_copies'); // 1.0.97 의 DB 에는 없음
  db.exec("INSERT INTO messages (room_id, kind, author_id, body, meta, created_at) VALUES (1, 'system', 1, '', 'x', 't')");
  db.close();
  const again = openDb(path);
  const plan = again.prepare("EXPLAIN QUERY PLAN SELECT * FROM messages WHERE kind = 'chat' AND deleted = 0 AND json_extract(meta, '$.fromThreadReply') = ? AND json_extract(meta, '$.fromThreadReply') IS NOT NULL").all(1);
  assert.match(plan.map((x) => x.detail).join(), /messages_thread_copies/);
  again.close();
});

test('예전 DB 를 열어도 새 열이 채워지고 기존 글은 그대로', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { mkdtempSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { openDb } = await import('../src/db.js');
  const path = join(mkdtempSync(join(tmpdir(), 'room-old-')), 'old.db');
  const db = openDb(path);
  db.exec("INSERT INTO users (email, name, login_hash, kdf_salt, kdf_n, public_key, enc_private_key, sign_public_key, enc_sign_key, status, is_admin, created_at) VALUES ('a@b.c', '가', 'sha256:x', 'y', 16384, 'p', 'e', 's', 'es', 'active', 1, 't')");
  db.exec("INSERT INTO rooms (title, created_by, created_at, updated_at) VALUES ('옛 방', 1, 't', 't')");
  db.exec("INSERT INTO messages (room_id, kind, author_id, body, created_at) VALUES (1, 'chat', 1, '옛 글', 't')");
  // 새 열을 지워 예전 모양으로 되돌린 뒤 다시 엽니다.
  db.exec("DROP TRIGGER thread_people_on_reply; DROP TRIGGER thread_people_on_edit; DROP TABLE thread_people; DELETE FROM meta WHERE key = 'thread_people_1'");
  db.exec('DROP TRIGGER message_people_on_add; DROP TRIGGER message_people_on_edit; DROP TABLE message_people');
  db.exec('DROP TRIGGER rooms_latest_on_message; DROP INDEX messages_question_activity; DROP INDEX messages_thread; DROP INDEX messages_replies; DROP INDEX messages_thread_authors; DROP INDEX rooms_dm; ALTER TABLE messages DROP COLUMN thread_id; ALTER TABLE rooms DROP COLUMN dm_key; ALTER TABLE users DROP COLUMN must_change; ALTER TABLE members DROP COLUMN thread_floor; DROP TABLE reactions; DROP TABLE pins; DROP TABLE room_prefs; DROP TABLE thread_reads;');
  db.close();
  const again = openDb(path);
  const row = again.prepare('SELECT body, thread_id FROM messages WHERE id = 1').get();
  assert.deepEqual({ ...row }, { body: '옛 글', thread_id: null });
  assert.equal(again.prepare('SELECT must_change FROM users WHERE id = 1').get().must_change, 0);
  assert.equal(again.prepare('SELECT dm_key FROM rooms WHERE id = 1').get().dm_key, null);
  assert.equal(new DatabaseSync(path).prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name IN ('reactions', 'pins', 'room_prefs', 'thread_reads', 'thread_people', 'message_people')").get().n, 6);
  again.close();
});

test('가입 승인 켜기/끄기: 관리자만 전역 설정을 바꾸고 회사 가입은 승인 대기를 유지한다', async t => {
  const sPlan = await ws(T.plan);
  t.after(() => sPlan.close());
  // 기본: 승인 필요. 로그인 전에도 /api/health 로 알 수 있음
  assert.equal((await call('GET', '/api/health')).signupApproval, true);
  assert.deepEqual((await call('GET', '/api/admin/settings', null, T.plan)).settings, { signupApproval: true, questionContextAllowed: true, allowedDomain: 'example.com,gmail.com', publicMode: false, pendingUsers: 0, publicMailAuto: false, publicMailAutoAvailable: false });
  const waitUser = await call('POST', '/api/signup', { email: 'wait@gmail.com', name: '기다림', password: 'password-test-5' });
  assert.equal(waitUser.user.status, 'pending');
  // 관리자만 보고 바꿀 수 있음, 값은 참·거짓만
  assert.equal((await call('GET', '/api/admin/settings', null, T.back)).status, 403);
  assert.equal((await call('PATCH', '/api/admin/settings', { signupApproval: false }, T.back)).status, 403);
  assert.equal((await call('PATCH', '/api/admin/settings', { signupApproval: 'no' }, T.plan)).error.code, 'bad_setting');
  assert.equal((await call('GET', '/api/health')).signupApproval, true);

  // 끄기: DB 의 meta 표에 남고, 기다리던 신청은 그대로 승인 대기
  const off = await call('PATCH', '/api/admin/settings', { signupApproval: false }, T.plan);
  assert.deepEqual(off.settings, { signupApproval: false, questionContextAllowed: true, allowedDomain: 'example.com,gmail.com', publicMode: false, pendingUsers: 1, publicMailAuto: false, publicMailAutoAvailable: false });
  assert.equal(srv.db.prepare("SELECT value FROM meta WHERE key = 'signup_approval'").get().value, '0');
  assert.equal((await call('GET', '/api/health')).signupApproval, false);
  assert.equal((await call('POST', '/api/login', { email: 'wait@gmail.com', password: 'password-test-5' })).error.code, 'pending');
  // 전역을 꺼도 회사 가입은 대기합니다.
  const quick = await call('POST', '/api/signup', { email: 'quick@gmail.com', name: '바로', password: 'password-test-6' });
  assert.equal(quick.status, 200, JSON.stringify(quick));
  assert.equal(quick.user.status, 'active');
  assert.equal(quick.user.approvalBy, null);
  assert.equal(quick.user.isAdmin, false);
  assert.ok((await call('POST', '/api/login', { email: 'quick@gmail.com', password: 'password-test-6' })).token);
  await wait(60);
  // 승인 상태는 API와 로그인 응답으로 대조합니다. 알림 수신 여부는 별도 푸시 시험에서 다룹니다.
  // 기다리던 신청은 관리자가 직접 승인
  const waitId = (await call('GET', '/api/admin/users', null, T.plan)).users.find((u) => u.email === 'wait@gmail.com').id;
  const approvalResult = await call('POST', `/api/admin/users/${waitId}`, { status: 'active', orgAdmin: false }, T.plan);
  assert.equal(approvalResult.status, 200, JSON.stringify(approvalResult));
  const waitLogin = await call('POST', '/api/login', { email: 'wait@gmail.com', password: 'password-test-5' });
  assert.equal(waitLogin.status, 200, JSON.stringify(waitLogin));

  // 다시 켜면 예전처럼 승인 대기
  assert.equal((await call('PATCH', '/api/admin/settings', { signupApproval: true }, T.plan)).settings.signupApproval, true);
  assert.equal((await call('POST', '/api/signup', { email: 'again@example.com', name: '다시', password: 'password-test-7' })).user.status, 'pending');
  sPlan.close();
});

test('가입 승인 끄기: 메일 도메인 제한은 그대로 적용, 설정은 서버를 다시 켜도 남음', async () => {
  const { mkdtempSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(join(tmpdir(), 'room-approval-'));
  const dbPath = join(dir, 'rooms.db');
  // 설치 안내 쪽은 올라온 앱이 있을 때만 설치 순서를 보여 주므로, 시험용 앱 파일을 둡니다.
  const { writeFileSync } = await import('node:fs');
  writeFileSync(join(dir, 'app.zip'), 'zip');
  writeFileSync(join(dir, 'version.json'), JSON.stringify({ version: '9.9.9', file: 'app.zip', arch: 'arm64', sha256: 'x' }));
  const KO = { headers: { 'accept-language': 'ko' } }; // 설치 안내는 브라우저 언어를 따라요(없으면 영어)
  const start = async () => {
    const s = createRoomServer({ dbPath, allowedDomain: 'corp.example', rateLimit: false, downloadDir: dir });
    await new Promise((r) => s.server.listen(0, '127.0.0.1', r));
    return s;
  };
  const req = appClient(async (s, method, path, body, token) => {
    const res = await fetch(`http://127.0.0.1:${s.server.address().port}${path}`, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  }, { at: 1 });
  let s = await start();
  assert.ok((await (await fetch(`http://127.0.0.1:${s.server.address().port}/install`, KO)).text()).includes('승인 대기가 표시되면 승인 후 로그인해요.'));
  await req(s, 'POST', '/api/signup', { email: 'admin@corp.example', name: '관리자', password: 'password-test-1' });
  const admin = (await req(s, 'POST', '/api/login', { email: 'admin@corp.example', password: 'password-test-1' })).token;
  assert.equal((await req(s, 'PATCH', '/api/admin/settings', { signupApproval: false }, admin)).settings.allowedDomain, 'corp.example');
  await s.close();
  s = await start(); // 다시 켜도 꺼진 채로
  assert.equal((await req(s, 'GET', '/api/health')).signupApproval, false);
  assert.equal((await req(s, 'POST', '/api/signup', { email: 'someone@other.example', name: '바깥', password: 'password-test-2' })).error.code, 'bad_domain');
  assert.equal((await req(s, 'POST', '/api/signup', { email: 'mate@corp.example', name: '동료', password: 'password-test-2' })).user.status, 'pending');
  // 설치 안내 쪽의 문구도 상태를 따름
  const html = await (await fetch(`http://127.0.0.1:${s.server.address().port}/install`, KO)).text();
  assert.ok(html.includes('회사 계정에는 회사 관리자가 정한 가입 정책이 적용돼요.'));
  assert.ok(html.includes('개인 계정은 가입한 뒤 바로 로그인할 수 있어요.'));
  await s.close();
});

test('프로필: 상태 메시지·아바타 색·사진을 저장하고, 구성원 목록에는 사진의 판 번호만 실림', async () => {
  const png = `data:image/png;base64,${Buffer.from('not-a-real-image-but-valid-base64').toString('base64')}`;
  const saved = await call('PATCH', '/api/me', { statusText: '  회의 중  ', tone: 3, photo: png }, T.back);
  assert.equal(saved.status, 200);
  assert.deepEqual([saved.user.statusText, saved.user.tone, saved.user.photoV > 0, saved.user.name], ['회의 중', 3, true, '윤백엔드']);
  assert.equal(saved.user.photo, undefined); // 사진 자체는 사람 정보에 싣지 않습니다.
  // 같은 방의 다른 사람이 보는 구성원 목록과 사진
  const member = (await call('GET', `/api/rooms/${T.room}`, null, T.plan)).members.find((m) => m.userId === ID.back);
  assert.deepEqual([member.statusText, member.tone, member.photoV, member.photo], ['회의 중', 3, saved.user.photoV, undefined]);
  assert.equal((await call('GET', `/api/users/${ID.back}/photo`, null, T.plan)).photo, png);
  assert.equal((await call('GET', `/api/users/${ID.back}/photo`, null, null)).status, 401);
  // 이름만 바꾸면 프로필은 그대로이고, 같은 사진을 다시 올리면 판 번호가 오르지 않습니다.
  const renamed = await call('PATCH', '/api/me', { name: '윤백엔드', photo: png }, T.back);
  assert.deepEqual([renamed.user.statusText, renamed.user.tone, renamed.user.photoV], ['회의 중', 3, saved.user.photoV]);
  // 쓸 수 없는 값은 거절하고 저장된 값을 바꾸지 않습니다.
  assert.equal((await call('PATCH', '/api/me', { tone: 9 }, T.back)).error.code, 'bad_tone');
  for (const tone of [true, '3', [2], '']) assert.equal((await call('PATCH', '/api/me', { tone }, T.back)).error.code, 'bad_tone'); // 숫자가 아닌 값을 색으로 바꿔 받지 않습니다.
  assert.equal((await call('PATCH', '/api/me', { statusText: ['a', 'b'] }, T.back)).error.code, 'bad_status');
  assert.equal((await call('PATCH', '/api/me', { photo: [png] }, T.back)).error.code, 'bad_photo');
  // 보이지 않는 글자(글자 방향을 뒤집는 문자, 줄바꿈)는 상태 메시지에서 뺍니다.
  assert.equal((await call('PATCH', '/api/me', { statusText: '회의\n중\u202E' }, T.back)).user.statusText, '회의 중');
  assert.equal((await call('PATCH', '/api/me', { photo: 'data:image/svg+xml;base64,PHN2Zz4=' }, T.back)).error.code, 'bad_photo');
  assert.equal((await call('PATCH', '/api/me', { photo: `data:image/png;base64,${'A'.repeat(60001)}` }, T.back)).error.code, 'bad_photo');
  assert.equal((await call('GET', `/api/users/${ID.back}/photo`, null, T.plan)).photo, png);
  // 사진을 지우고 색을 자동으로 돌립니다.
  const cleared = await call('PATCH', '/api/me', { photo: '', tone: null, statusText: '' }, T.back);
  assert.deepEqual([cleared.user.statusText, cleared.user.tone, cleared.user.photoV], ['', null, 0]);
  assert.equal((await call('GET', `/api/users/${ID.back}/photo`, null, T.plan)).photo, '');
  // 지웠다가 다른 사진을 올리면 예전 판 번호를 다시 쓰지 않습니다(다른 사람의 앱이 번호로 기억해 둔 예전 사진을 보이지 않게).
  const png2 = `data:image/png;base64,${Buffer.from('another-photo').toString('base64')}`;
  const again = await call('PATCH', '/api/me', { photo: png2 }, T.back);
  assert.ok(again.user.photoV > saved.user.photoV + 1); // 지울 때도 올라서
  const seen = (await call('GET', `/api/rooms/${T.room}`, null, T.plan)).members.find((m) => m.userId === ID.back);
  assert.equal(seen.photoV, again.user.photoV);
  await call('PATCH', '/api/me', { photo: '' }, T.back);
});

test('방의 최근 대화 참고: 기본 꺼짐, 방을 만든 사람과 관리자만 켜고 끄며(AI 지침보다 좁게), 켜고 끌 때 방에 한 줄 남고, 서버 관리자가 막을 수 있음', async () => {
  const s = await ws(T.pub, T.room);
  const before = await call('GET', `/api/rooms/${T.room}`, null, T.plan);
  assert.deepEqual([before.room.questionContext, before.room.questionContextAllowed], [false, true]);
  // 일반 구성원은 AI 지침은 고칠 수 있어도 이 설정은 바꿀 수 없고, 글자가 아닌 참·거짓 값만 받습니다.
  const asMember = await call('GET', `/api/rooms/${T.room}`, null, T.back);
  assert.deepEqual([asMember.canEditGuide, asMember.canEditContext], [true, false]);
  assert.equal((await call('PATCH', `/api/rooms/${T.room}`, { questionContext: true }, T.back)).error.code, 'not_owner');
  assert.equal((await call('PATCH', `/api/rooms/${T.room}`, { questionContext: 'yes' }, T.plan)).error.code, 'bad_setting');
  // 방을 만든 사람이 켜면 방 정보에 반영되고, 방의 모두에게 안내 줄과 방 변경이 갑니다.
  const on = await call('PATCH', `/api/rooms/${T.room}`, { questionContext: true }, T.plan);
  assert.equal(on.room.questionContext, true);
  await wait(150);
  const line = s.events.find((e) => e.event === 'message.created' && e.data?.meta?.event === 'question_context');
  assert.ok(line, '켰다는 안내 줄이 방에 남아야 합니다');
  assert.deepEqual([line.data.kind, line.data.meta.on], ['system', true]);
  assert.match(line.data.body, /최근 메시지 참고를 켰어요/);
  assert.ok(s.events.some((e) => e.event === 'room.changed' && e.data?.questionContext === true));
  // 이 값을 모르는 예전 앱이 방 이름만 바꿔도 켜짐이 그대로 남습니다.
  assert.equal((await call('PATCH', `/api/rooms/${T.room}`, { title: '기능 시험' }, T.plan)).room.questionContext, true);
  // 서버 관리자가 막으면 방에서 켜 둔 값이 있어도 꺼짐으로 보이고, 새로 켤 수 없습니다.
  assert.equal((await call('PATCH', '/api/admin/settings', { questionContextAllowed: false }, T.plan)).settings.questionContextAllowed, false);
  await wait(150);
  // 막으면 켜 두었던 방이 꺼지고, 방에 안내 줄이 남고, 보고 있는 사람의 화면도 바로 꺼짐으로 바뀝니다.
  assert.ok(s.events.some((e) => e.event === 'room.changed' && e.data?.questionContext === false && e.data?.questionContextAllowed === false));
  const adminLine = s.events.find((e) => e.event === 'message.created' && e.data?.meta?.event === 'question_context' && e.data?.meta?.by === 'admin');
  assert.ok(adminLine, '관리자가 막아 꺼졌다는 안내 줄이 방에 남아야 합니다');
  assert.equal(adminLine.data.meta.on, false);
  const blocked = await call('GET', `/api/rooms/${T.room}`, null, T.back);
  assert.deepEqual([blocked.room.questionContext, blocked.room.questionContextAllowed], [false, false]);
  assert.equal((await call('PATCH', '/api/admin/settings', { questionContextAllowed: 'no' }, T.plan)).error.code, 'bad_setting');
  assert.equal((await call('PATCH', '/api/admin/settings', { questionContextAllowed: false }, T.back)).status, 403);
  // 다시 허용해도 방은 저절로 켜지지 않습니다. 방에서 다시 켜야 합니다.
  await call('PATCH', '/api/admin/settings', { questionContextAllowed: true }, T.plan);
  assert.equal((await call('GET', `/api/rooms/${T.room}`, null, T.back)).room.questionContext, false);
  assert.equal((await call('PATCH', `/api/rooms/${T.room}`, { questionContext: true }, T.plan)).room.questionContext, true);
  // 끄면 안내 줄이 한 번 더 남고, 같은 값을 다시 보내면 줄이 늘지 않습니다(켬·관리자 차단·켬·끔 네 줄).
  await call('PATCH', `/api/rooms/${T.room}`, { questionContext: false }, T.plan);
  await call('PATCH', `/api/rooms/${T.room}`, { questionContext: false }, T.plan);
  await wait(150);
  assert.equal(s.events.filter((e) => e.event === 'message.created' && e.data?.meta?.event === 'question_context').length, 4);
  // 1:1 대화는 방 설정을 바꿀 수 없고 늘 꺼짐입니다.
  const dm = await call('POST', '/api/dm', { userId: ID.pub }, T.plan);
  assert.equal(dm.room.questionContext, false);
  assert.equal((await call('PATCH', `/api/rooms/${dm.room.id}`, { questionContext: true }, T.plan)).status, 400);
  s.close();
});

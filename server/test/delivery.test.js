// 서버 보관에서의 전달 확인(옛 앱 호환)과 "들어오기 전 글"(docs/e2ee-design.md 0절, docs/e2ee-design.md 0절).
//   · 서버는 잠긴 글과 첨부를 방이 삭제될 때까지 갖고 있습니다. 옛 앱(0.5.48 까지)은 받은 글을 이 Mac 의 보관소에 넣고
//     "받았다"고 알렸는데(POST /api/delivery/ack, 따라잡기 GET /api/delivery), 새 서버는 그 호출을 오류 없이 받아 주기만 하고 아무것도 지우지 않습니다.
//   · "이전 대화 보이기"를 끈 방에 새로 들어온 사람에게는 들어오기 전의 글을 어떤 길로도 주지 않습니다(줄도 내용도). 방의 상태(판정 기록·산출물·AI 지침)는 줍니다.
//     켜진 방(기본)과 설정을 바꿨을 때의 동작은 history.test.js 에서 봅니다.
// 시험의 앱 흉내(support/client.js)는 옛 앱의 내용 계층(support/content-old-app.mjs)과 로그인마다의 보관소로, 옛 앱처럼 content.drain() 으로 받은 글을 넣고 알립니다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import WebSocket from 'ws';
import { appClient, fileTransport, openSocket, PROTO, ACK } from './support/client.js';
import { Content as OldAppContent } from './support/content-old-app.mjs';
import { createRoomServer } from '../src/server.js';

const DAY = 864e5;
let srv, base, dir;
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ohabout-delivery-'));
  srv = createRoomServer({ dbPath: join(dir, 'rooms.db'), rateLimit: false, backupDir: '' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
});
after(async () => {
  await srv.close();
  rmSync(dir, { recursive: true, force: true });
});

async function rawCall(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, 'X-Room-Ack': ACK, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...JSON.parse(await res.text()) };
}
const call = appClient(rawCall, { files: fileTransport(() => base), store: true, Content: OldAppContent });
// 새 기기(보관소 없음)의 새 앱: 서버가 주는 잠긴 값을 풀어서만 봅니다.
const newDevice = appClient(rawCall, { files: fileTransport(() => base) });
const filesOnDisk = () => {
  const out = [];
  const walk = (p) => { for (const n of readdirSync(p)) { const f = join(p, n); if (statSync(f).isDirectory()) walk(f); else out.push(f); } };
  walk(join(dir, 'files'));
  return out;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// 서버 DB 에 있는 잠긴 내용과, 그 글을 받았다고 알린 사람들
const held = (id) => srv.db.prepare('SELECT body FROM messages WHERE id = ?').get(id).body;
const receipts = (id) => srv.db.prepare('SELECT user_id FROM receipts WHERE message_id = ? ORDER BY user_id').all(id).map((r) => r.user_id);
// 옛 앱이 하던 일: 서버가 갖고 있는 글을 끝까지 받아 보관소에 넣고 알림
const receive = (who) => call.content(P[who].token).drain();
const post = async (roomId, who, body, extra = {}) => {
  const out = await call('POST', `/api/rooms/${roomId}/messages`, { body, ...extra }, P[who].token);
  assert.ok(out.messages, JSON.stringify(out));
  return out.messages[0];
};
const bodyFor = async (who, roomId, id) => (await call('GET', `/api/rooms/${roomId}/messages/${id}`, null, P[who].token)).message;

const P = {};
const T = {};

test('준비: 네 사람, 세 사람이 있는 비공개 방', async () => {
  for (const [key, name] of [['a', '가온'], ['b', '나래'], ['c', '다솜'], ['d', '라온'], ['e', '마루']]) {
    await call('POST', '/api/signup', { email: `${key}@example.com`, name, password: 'password-test-1' });
    if (key !== 'a') {
      const id = (await call('GET', '/api/admin/users', null, P.a.token)).users.find((u) => u.email === `${key}@example.com`).id;
      if (key === 'b') await call('POST', `/api/admin/users/${id}`, { status: 'active', orgAdmin: true }, P.a.token);
      else await rawCall('PATCH', `/api/org/users/${id}`, { status: 'active', spaceKeys: [] }, P.b.token);
    }
    const out = await call('POST', '/api/login', { email: `${key}@example.com`, password: 'password-test-1' });
    P[key] = { id: out.user.id, token: out.token };
  }
  T.room = (await call('POST', '/api/rooms', { title: '전달 확인 방', visibility: 'private', role: '기획', ai: 'claude', invite: [{ userId: P.b.id }, { userId: P.c.id }] }, P.a.token)).room.id;
  for (const k of ['b', 'c']) await call('POST', `/api/rooms/${T.room}/join`, { role: '개발', ai: 'claude' }, P[k].token);
  await call.syncAll();
});

test('모두 받았다고 알려도 지우지 않음: 본문과 첨부가 서버에 남고, 옛 앱의 따라잡기는 끝남', async () => {
  const file = await call.content(P.a.token).uploadFile(T.room, Buffer.from('첨부 내용'), { name: '자료.txt', mime: 'text/plain' });
  const m = await post(T.room, 'a', '모두가 받을 글', { files: [file.id] });
  T.first = m.id;
  T.firstFile = file.id;
  assert.equal(filesOnDisk().length, 1);
  for (const k of ['a', 'b', 'c']) assert.equal(await receive(k), 1);
  // 세 사람 모두의 확인이 적혔지만 본문·첨부는 그대로. "내용이 지워진 글" 표시도 없음
  assert.deepEqual(receipts(m.id), [P.a.id, P.b.id, P.c.id]);
  assert.ok(held(m.id).startsWith('v1.'));
  assert.equal(filesOnDisk().length, 1);
  srv.purge();
  assert.ok(held(m.id));
  assert.equal(filesOnDisk().length, 1);
  const raw = (await rawCall('GET', `/api/rooms/${T.room}/messages/${m.id}`, null, P.b.token)).message;
  assert.deepEqual([raw.body.startsWith('v1.'), raw.purged, raw.authorId, raw.kind], [true, undefined, P.a.id, 'chat']);
  // 옛 앱의 따라잡기: 받았다고 알린 글은 다시 오지 않아 끝남(오류 없음)
  for (const k of ['a', 'b', 'c']) {
    const out = await rawCall('GET', '/api/delivery', null, P[k].token);
    assert.deepEqual([out.status, out.messages, out.more], [200, [], false]);
  }
  // 서버에서 그 파일을 계속 받을 수 있음
  const res = await fetch(`${base}/api/rooms/${T.room}/files/${T.firstFile}`, { headers: { 'X-Room-Proto': PROTO, Authorization: `Bearer ${P.b.token}` } });
  assert.equal(res.status, 200);
});

test('새 기기: 빈 보관소로 다시 로그인해도 모두가 확인한 글과 첨부가 서버에서 와 풀림', async () => {
  const { token } = await newDevice('POST', '/api/login', { email: 'c@example.com', password: 'password-test-1' });
  const m = (await newDevice('GET', `/api/rooms/${T.room}/messages/${T.first}`, null, token)).message;
  assert.deepEqual([m.body, m.locked, m.meta.files.map((f) => f.name)], ['모두가 받을 글', undefined, ['자료.txt']]);
  const got = await newDevice.content(token).downloadFile(T.room, T.firstFile);
  assert.deepEqual([got.bytes.toString(), got.name], ['첨부 내용', '자료.txt']);
  const snap = await newDevice('GET', `/api/rooms/${T.room}`, null, token);
  assert.equal(snap.messages.find((x) => x.id === T.first).body, '모두가 받을 글');
});

test('옛 앱의 확인 규칙은 그대로: 스레드 댓글, 고친 글, 판이 다른 확인 — 어느 경우에도 내용은 남음', async () => {
  const root = await post(T.room, 'a', '원글');
  const reply = await post(T.room, 'b', '댓글', { threadId: root.id });
  // 나래의 앱이 원글만 받았다고 알림: 댓글은 그대로 전달 대상
  assert.equal((await rawCall('POST', '/api/delivery/ack', { items: [[root.id, 0]] }, P.b.token)).confirmed, 1);
  assert.deepEqual((await rawCall('GET', '/api/delivery', null, P.b.token)).messages.map((m) => m.id), [reply.id]);
  // 스레드를 열어 보지 않아도 따라잡기가 댓글까지 받음
  for (const k of ['a', 'b', 'c']) await receive(k);
  assert.ok(held(root.id) && held(reply.id));
  assert.deepEqual((await rawCall('GET', '/api/delivery', null, P.b.token)).messages, []);
  assert.equal(call.store(P.c.token).get(T.room, reply.id).text, '댓글');

  // 고친 글: 앞 판을 받았다는 확인은 버리고, 고친 내용이 옛 앱의 따라잡기에 다시 옴
  const m = await post(T.room, 'a', '고치기 전');
  await receive('a');
  await receive('b');
  assert.equal((await call('PATCH', `/api/rooms/${T.room}/messages/${m.id}`, { body: '고친 뒤' }, P.a.token)).message.body, '고친 뒤');
  assert.deepEqual(receipts(m.id), []);
  const rev = srv.db.prepare('SELECT body_rev FROM messages WHERE id = ?').get(m.id).body_rev;
  assert.equal(rev, 1);
  // 앞 판(0)을 받았다는 확인, 아직 없는 판, 모양이 맞지 않는 값은 모두 버림
  for (const items of [[[m.id, 0]], [[m.id, 2]], [[m.id]], [[String(m.id), 1]], [[m.id, 1.5]], [[-1, 0]], [[999999, 0]], [null], ['x']]) {
    assert.equal((await rawCall('POST', '/api/delivery/ack', { items }, P.c.token)).confirmed, 0, JSON.stringify(items));
  }
  assert.equal((await rawCall('POST', '/api/delivery/ack', { items: 'x' }, P.c.token)).status, 400);
  assert.deepEqual(receipts(m.id), []);
  assert.ok(held(m.id));
  // 고친 내용이 다시 전달 대상이 됨(보낸 사람 포함)
  for (const k of ['a', 'b', 'c']) assert.deepEqual((await rawCall('GET', '/api/delivery', null, P[k].token)).messages.map((x) => [x.id, x.bodyRev]), [[m.id, 1]]);
  for (const k of ['a', 'b', 'c']) await receive(k);
  assert.ok(held(m.id));
  for (const k of ['a', 'b', 'c']) assert.equal((await bodyFor(k, T.room, m.id)).body, '고친 뒤');
});

test('남의 몫을 대신 확인할 수 없음: 확인은 로그인한 본인 몫으로만 적히고, 구성원이 아닌 사람의 확인은 버림', async () => {
  const m = await post(T.room, 'a', '대신 확인 못 함');
  // 나래가 다솜의 번호를 적어 보내도 나래 몫으로만 적힘
  assert.equal((await rawCall('POST', '/api/delivery/ack', { items: [[m.id, 0]], userId: P.c.id, user: P.c.id, for: [P.a.id, P.c.id] }, P.b.token)).confirmed, 1);
  assert.equal((await rawCall('POST', '/api/delivery/ack', { items: [[m.id, 0, P.c.id], [m.id, 0]] }, P.b.token)).confirmed, 2);
  assert.deepEqual(receipts(m.id), [P.b.id]);
  // 방에 없는 사람(라온)과 로그인하지 않은 요청
  assert.equal((await rawCall('POST', '/api/delivery/ack', { items: [[m.id, 0]] }, P.d.token)).confirmed, 0);
  assert.equal((await rawCall('POST', '/api/delivery/ack', { items: [[m.id, 0]] })).status, 401);
  assert.deepEqual((await rawCall('GET', '/api/delivery', null, P.d.token)).messages, []);
  assert.deepEqual(receipts(m.id), [P.b.id]);
  assert.ok(held(m.id));
  T.waiting = m.id;
});

test('받았다고 알리지 않는 앱이 있어도, 오래 지나도 남음: 받지 못한 앱도 서버에서 받아 봄', async () => {
  const store = call.store(P.c.token);
  store.persistent = false; // 보관소를 디스크에 둘 수 없는 옛 앱은 알리지 않음
  assert.equal(await receive('c'), 0);
  store.persistent = true;
  await receive('a');
  await bodyFor('b', T.room, T.waiting);
  assert.deepEqual(receipts(T.waiting), [P.a.id, P.b.id]);
  // 예전에는 보관 기한(30일)이 지나면 지웠습니다. 이제는 글을 40일 전 것으로 만들고 정리를 돌려도 남음
  srv.db.prepare('UPDATE messages SET created_at = ? WHERE id = ?').run(new Date(Date.now() - 40 * DAY).toISOString(), T.waiting);
  srv.purge();
  assert.ok(held(T.waiting));
  assert.deepEqual([(await bodyFor('c', T.room, T.waiting)).body, (await bodyFor('b', T.room, T.waiting)).body], ['대신 확인 못 함', '대신 확인 못 함']);
});

test('본문이 비어 있는 옛 글(배포 전에 서버가 지운 글): 받아 둔 Mac 에서만 보이고, 글쓴이가 고치면 다시 서버에 실림', async () => {
  // 서버 보관으로 바꾸기 전에 내용이 지워진 줄을 흉내 냅니다(본문만 비움).
  srv.db.prepare("UPDATE messages SET body = '' WHERE id = ?").run(T.first);
  const raw = (await rawCall('GET', `/api/rooms/${T.room}/messages/${T.first}`, null, P.b.token)).message;
  assert.deepEqual([raw.body, raw.purged], ['', true]);
  // 받아 둔 앱에는 보관소의 내용으로 보이고, 받아 둔 것이 없는 새 기기에는 "없는 글"(화면에 그리지 않음)
  assert.equal((await bodyFor('b', T.room, T.first)).body, '모두가 받을 글');
  const { token } = await newDevice('POST', '/api/login', { email: 'b@example.com', password: 'password-test-1' });
  assert.equal((await newDevice('GET', `/api/rooms/${T.room}/messages/${T.first}`, null, token)).message.locked, 'gone');
  // 글쓴이의 앱이 이 Mac 의 내용으로 다시 잠가 올리면 서버에 다시 실려 새 기기에도 보임
  const edited = await call('PATCH', `/api/rooms/${T.room}/messages/${T.first}`, { body: '지워진 뒤에 고친 글' }, P.a.token);
  assert.equal(edited.message.body, '지워진 뒤에 고친 글');
  assert.ok(held(T.first));
  assert.deepEqual((await rawCall('GET', '/api/delivery', null, P.b.token)).messages.map((x) => [x.id, x.bodyRev]), [[T.first, 1]]);
  for (const k of ['a', 'b', 'c']) await receive(k);
  assert.ok(held(T.first));
  const again = (await newDevice('GET', `/api/rooms/${T.room}/messages/${T.first}`, null, token)).message;
  assert.deepEqual([again.body, again.meta.files.map((f) => f.name)], ['지워진 뒤에 고친 글', ['자료.txt']]);
});

test('방에서 나가거나 계정이 중지돼도 지우지 않음', async () => {
  const room = (await call('POST', '/api/rooms', { title: '빠지는 방', visibility: 'private', ai: 'none', invite: [{ userId: P.b.id }, { userId: P.c.id }, { userId: P.e.id }] }, P.a.token)).room.id;
  for (const k of ['b', 'c', 'e']) await call('POST', `/api/rooms/${room}/join`, { ai: 'none' }, P[k].token);
  await call.syncAll();
  const m = await post(room, 'a', '나가도 남는 글');
  await receive('a');
  await receive('b');
  // 다솜이 방에서 나가고 마루의 계정이 중지됨: 예전에는 남은 받을 사람이 모두 받았으므로 바로 지웠음
  assert.equal((await call('POST', `/api/rooms/${room}/leave`, {}, P.c.token)).ok, true);
  await call('POST', `/api/admin/users/${P.e.id}`, { status: 'disabled' }, P.a.token);
  srv.purge();
  assert.ok(held(m.id));
  await call('POST', `/api/admin/users/${P.e.id}`, { status: 'active', orgAdmin: false }, P.a.token);
  P.e.token = (await call('POST', '/api/login', { email: 'e@example.com', password: 'password-test-1' })).token;
  await call.syncAll();
  // 중지돼 있던 마루가 돌아와 그 글을 받음
  assert.equal((await bodyFor('e', room, m.id)).body, '나가도 남는 글');
  assert.equal((await call('POST', `/api/rooms/${room}/leave`, {}, P.e.token)).ok, true);
  assert.ok(held(m.id));
  assert.equal((await bodyFor('b', room, m.id)).body, '나가도 남는 글');
});

test('모두 확인한 뒤에도 글과 방의 상태가 그대로: 반응·고정·읽음 위치·댓글 수, 판정 기록·산출물·AI 지침', async () => {
  const roomId = (await call('POST', '/api/rooms', { title: '상태가 남는 방', visibility: 'private', role: '기획', ai: 'claude', invite: [{ userId: P.b.id }] }, P.a.token)).room.id;
  await call('POST', `/api/rooms/${roomId}/join`, { role: '개발', ai: 'claude' }, P.b.token);
  await call.syncAll();
  const room = `/api/rooms/${roomId}`;
  const m = await post(roomId, 'a', '고정하고 반응 단 글');
  await post(roomId, 'b', '댓글 하나', { threadId: m.id });
  await call('POST', `${room}/messages/${m.id}/reactions`, { emoji: '👍' }, P.b.token);
  await call('POST', `${room}/messages/${m.id}/pin`, { on: true }, P.b.token);
  const question = (await call('POST', `${room}/messages`, { kind: 'question', body: '질문입니다', targetUserId: P.b.id, meta: { needsDecision: true } }, P.a.token)).messages[0];
  const [, request] = (await call('POST', `${room}/messages`, { kind: 'ai_draft', asAi: true, parentId: question.id, body: '답입니다', meta: { title: '답 제목' } }, P.b.token)).messages;
  await call('POST', `${room}/decisions`, { requestId: request.id, outcome: 'conditional', note: '승인 메모' }, P.b.token);
  await call('POST', `${room}/artifacts`, { kind: '문서', title: '설계서', url: 'https://example.com/doc' }, P.a.token);
  await call('PATCH', room, { aiGuide: '이 방의 지침' }, P.a.token);
  await call('POST', `${room}/read`, { lastId: m.id }, P.b.token);
  await receive('a');
  await receive('b');
  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM messages WHERE room_id = ? AND kind != 'system' AND body = ''").get(roomId).n, 0);
  // 서버가 주는 값 그대로: 줄, 반응, 댓글 수, 고정, 읽음 위치
  const raw = await rawCall('GET', room, null, P.b.token);
  const row = raw.messages.find((x) => x.id === m.id);
  assert.deepEqual([row.purged, row.reactions.map((r) => r.emoji), row.thread.count, raw.pins.map((p) => p.messageId)], [undefined, ['👍'], 1, [m.id]]);
  assert.ok(raw.me.lastReadId >= m.id);
  assert.ok(raw.messages.some((x) => x.kind === 'system' && x.body));
  // 방의 상태와 글 모두 잠긴 채 남아 앱이 풀어 봄
  const snap = await call('GET', room, null, P.b.token);
  assert.equal(snap.room.aiGuide, '이 방의 지침');
  assert.deepEqual(snap.decisions.map((d) => [d.title, d.note]), [['답 제목', '승인 메모']]);
  assert.deepEqual(snap.artifacts.map((x) => x.title), ['설계서']);
  assert.equal(snap.messages.find((x) => x.id === m.id).body, '고정하고 반응 단 글');
  assert.equal(snap.pins[0].body, '고정하고 반응 단 글');
  assert.equal(snap.pins[0].full, '고정하고 반응 단 글'); // 펼쳤을 때 보여 줄 원문(줄바꿈 그대로)
  T.stateRoom = roomId;
});

test('이전 대화 보이기를 끈 방: 새 구성원은 들어오기 전 글을 어떤 길로도 받지 못함', async () => {
  // 가온·나래가 쓰던 비공개 방: 글, 첨부, 스레드, 고정, 질문·AI 답·판정, AI 지침
  const roomId = (await call('POST', '/api/rooms', { title: '들어오기 전 방', visibility: 'private', role: '기획', ai: 'claude', invite: [{ userId: P.b.id }] }, P.a.token)).room.id;
  await call('POST', `/api/rooms/${roomId}/join`, { role: '개발', ai: 'claude' }, P.b.token);
  await call.syncAll();
  const room = `/api/rooms/${roomId}`;
  const file = await call.content(P.a.token).uploadFile(roomId, Buffer.from('들어오기 전 첨부'), { name: '비밀.txt', mime: 'text/plain' });
  const old = await post(roomId, 'a', '들어오기 전의 글', { files: [file.id] });
  const oldReply = await post(roomId, 'b', '들어오기 전의 댓글', { threadId: old.id });
  await call('POST', `${room}/messages/${old.id}/pin`, { on: true }, P.a.token);
  const question = (await call('POST', `${room}/messages`, { kind: 'question', body: '들어오기 전의 질문', targetUserId: P.b.id, meta: { needsDecision: true } }, P.a.token)).messages[0];
  const [draft, request] = (await call('POST', `${room}/messages`, { kind: 'ai_draft', asAi: true, parentId: question.id, body: '들어오기 전의 답', meta: { title: '답 제목' } }, P.b.token)).messages;
  await call('POST', `${room}/decisions`, { requestId: request.id, outcome: 'conditional', note: '승인 메모' }, P.b.token);
  const open = (await call('POST', `${room}/messages`, { kind: 'question', body: '판정을 기다리는 질문', targetUserId: P.b.id, meta: { needsDecision: true } }, P.a.token)).messages[0];
  await call('POST', `${room}/messages`, { kind: 'ai_draft', asAi: true, parentId: open.id, body: '판정을 기다리는 답', meta: { title: '열린 요청' } }, P.b.token);
  await call('PATCH', room, { aiGuide: '이 방의 지침' }, P.a.token);
  const before = srv.db.prepare('SELECT id, kind, body FROM messages WHERE room_id = ?').all(roomId);
  // 판정 글의 잠긴 값은 판정 기록(방의 상태, 새 구성원에게도 줌)과 같은 값이라 견주는 데서 뺍니다.
  const sealed = before.filter((m) => m.body.startsWith('v1.') && m.kind !== 'decision').map((m) => m.body);
  assert.ok(sealed.length >= 7);
  const lastOld = Math.max(...before.map((m) => m.id));

  // 이전 대화 보이기를 끔(만든 사람이 방 설정에서). 끈 사실은 안내 줄로 남음
  const off = await call('PATCH', room, { historyVisible: false }, P.a.token);
  assert.equal(off.room.historyVisible, false);
  // 라온을 초대(초대한 앱이 방 열쇠를 건넴). 초대받은 뒤에 글이 하나 더 올라옴
  const sd = await openSocket(WebSocket, base, P.d.token);
  assert.equal((await call('POST', `${room}/members`, { userId: P.d.id, role: '디자인' }, P.a.token)).status, 200);
  await call('POST', `${room}/join`, { role: '디자인', ai: 'claude' }, P.d.token);
  await call.syncAll();
  const fresh = await post(roomId, 'a', '들어온 뒤의 글');
  // 들어오기 전의 글을 고치거나 거기에 댓글·반응이 달려도 새 구성원에게 가지 않음
  await call('PATCH', `${room}/messages/${old.id}`, { body: '들어오기 전의 글(고침) @라온' }, P.a.token);
  await post(roomId, 'b', '옛 글에 단 새 댓글', { threadId: old.id });
  await call('POST', `${room}/messages/${old.id}/pin`, { on: false }, P.a.token);
  await call('POST', `${room}/messages/${old.id}/pin`, { on: true }, P.a.token);
  await wait(80);
  const leaked = (text) => [...sealed, ...srv.db.prepare("SELECT body FROM messages WHERE room_id = ? AND id <= ? AND body != '' AND kind NOT IN ('decision', 'system')").all(roomId, lastOld).map((m) => m.body)].some((b) => text.includes(b));
  const oldIds = new Set(before.map((m) => m.id));

  // 서버가 라온에게 주는 값 그대로(rawCall)를 길마다 봅니다. 들어오기 전 글의 줄도, 잠긴 내용도, 첨부 번호도 없어야 함
  const seen = [];
  const get = async (path) => { const out = await rawCall('GET', path, null, P.d.token); seen.push(JSON.stringify(out)); return out; };
  const snap = await get(room);
  assert.deepEqual(snap.messages.map((m) => m.id).filter((id) => id <= lastOld), []);
  assert.ok(snap.messages.some((m) => m.id === fresh.id));
  assert.deepEqual([snap.pins, snap.openRequests, snap.firstUnreadId === null || snap.firstUnreadId > lastOld], [[], [], true]);
  assert.equal(snap.unreadCount, 1); // 들어온 뒤의 글 하나(옛 글에 달린 새 댓글은 스레드라 방 본문의 수에 들지 않음)
  for (const path of [`${room}?before=${fresh.id}`, `${room}?before=${old.id + 1}`, `${room}?after=0`, `${room}?around=${old.id}`, `${room}?latest=1`]) {
    const win = await get(path);
    assert.deepEqual((win.messages || []).filter((m) => oldIds.has(m.id)), [], path);
    assert.ok(!win.hasMore, path);
  }
  // 글 하나·스레드·첨부: 없는 것으로 답함
  for (const id of [old.id, oldReply.id, question.id, draft.id, request.id]) assert.equal((await get(`${room}/messages/${id}`)).status, 404);
  assert.equal((await get(`${room}/threads/${old.id}`)).status, 404);
  const fileRes = await fetch(`${base}${room}/files/${file.id}`, { headers: { 'X-Room-Proto': PROTO, Authorization: `Bearer ${P.d.token}` } });
  assert.equal(fileRes.status, 404);
  assert.equal((await fetch(`${base}${room}/files/${file.id}`, { headers: { 'X-Room-Proto': PROTO, Authorization: `Bearer ${P.b.token}` } })).status, 200);
  // 방 목록의 마지막 글·안 읽은 수, 내 차례, 열린 질문, 전달할 글
  const mine = (await get('/api/rooms')).rooms.find((r) => r.id === roomId);
  assert.deepEqual([mine.last.id, mine.unread, mine.openRequests], [fresh.id, 1, 0]);
  const turn = await get('/api/my-turn');
  assert.deepEqual([...turn.decisions, ...turn.questions, ...turn.waiting].filter((x) => x.roomId === roomId), []);
  assert.deepEqual((await get(`${room}/open-questions`)).questions, []);
  assert.deepEqual((await get('/api/delivery')).messages.map((m) => m.id).filter((id) => id <= lastOld), []);
  // 결정 내보내기: 판정 기록(방의 상태)은 오고, 함께 실리던 옛 질문·AI 답은 오지 않음
  const exported = await get(`${room}/decisions/export`);
  assert.deepEqual(exported.decisions.map((d) => [d.outcome, d.question, d.answer]), [['conditional', null, null]]);
  // 들어오기 전 글에는 반응·고정·댓글·받았다는 확인을 할 수 없음
  assert.equal((await rawCall('POST', `${room}/messages/${old.id}/reactions`, { emoji: '👍' }, P.d.token)).status, 404);
  assert.equal((await rawCall('POST', `${room}/messages/${old.id}/pin`, { on: false }, P.d.token)).status, 404);
  assert.equal((await call('POST', `${room}/messages`, { body: '옛 글에 댓글', threadId: old.id }, P.d.token)).error.code, 'bad_thread');
  assert.equal((await rawCall('POST', '/api/delivery/ack', { items: before.map((m) => [m.id, 0]).concat([[old.id, 1]]) }, P.d.token)).confirmed, 0);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM receipts WHERE user_id = ?').get(P.d.id).n, 0);
  // 실시간: 들어온 뒤의 글만 오고, 옛 글을 고친 것·옛 글의 댓글·옛 글이 든 고정 목록·옛 글에서 부른 알림은 오지 않음
  const events = sd.events.filter((e) => e.roomId === roomId);
  assert.deepEqual(events.filter((e) => ['message.created', 'message.updated'].includes(e.event)).map((e) => [e.event, e.data.id]), [['message.created', fresh.id]]);
  assert.deepEqual(sd.events.filter((e) => e.type === 'notify' && e.kind === 'mention'), []);
  seen.push(JSON.stringify(sd.events));
  for (const text of seen) {
    assert.ok(!leaked(text), '들어오기 전 글의 잠긴 내용이 새 구성원에게 갔어요');
    assert.ok(!text.includes(file.id), '들어오기 전 글의 첨부 번호가 새 구성원에게 갔어요');
  }
  // 방의 상태는 새 구성원에게도 보임(초대한 앱이 건넨 열쇠로 풂). 들어온 뒤의 글도 보임
  const opened = await call('GET', room, null, P.d.token);
  assert.equal(opened.room.aiGuide, '이 방의 지침');
  assert.deepEqual(opened.decisions.map((d) => [d.title, d.note]), [['답 제목', '승인 메모']]);
  assert.deepEqual(opened.messages.filter((m) => m.kind !== 'system').map((m) => m.body), ['들어온 뒤의 글']);

  // 옛 앱들이 모두 받았다고 알려도 들어오기 전 글·들어온 뒤 글 모두 서버에 남음
  for (const k of ['a', 'b', 'd']) await receive(k);
  assert.ok(held(question.id));
  assert.ok(held(fresh.id));
  sd.close();
  Object.assign(T, { joinRoom: roomId, lastOld, fresh: fresh.id });
});

test('이전 대화 보이기를 끈 방: 나갔다 다시 들어오면 다시 들어온 때부터(나가 있던 동안의 글과 나가기 전의 글을 서버가 주지 않음)', async () => {
  const room = `/api/rooms/${T.joinRoom}`;
  const mine = await post(T.joinRoom, 'd', '나가기 전에 쓴 글');
  assert.equal((await call('POST', `${room}/leave`, {}, P.d.token)).ok, true);
  const away = await post(T.joinRoom, 'a', '나가 있던 동안의 글');
  assert.equal((await call('POST', `${room}/members`, { userId: P.d.id }, P.a.token)).status, 200);
  await call('POST', `${room}/join`, { ai: 'none' }, P.d.token);
  await call.syncAll();
  const back = await post(T.joinRoom, 'a', '다시 들어온 뒤의 글');
  const raw = await rawCall('GET', room, null, P.d.token);
  assert.deepEqual(raw.messages.map((m) => m.id), [back.id]);
  for (const id of [T.fresh, mine.id, away.id]) assert.equal((await rawCall('GET', `${room}/messages/${id}`, null, P.d.token)).status, 404);
  // 내가 쓴 글이어도 다시 들어오기 전의 것은 고칠 수 없음(서버가 그 글을 주지 않으므로)
  assert.equal((await rawCall('PATCH', `${room}/messages/${mine.id}`, { body: 'v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', keyVersion: 1 }, P.d.token)).status, 404);
});

test('초대 전용: 구성원이 아닌 사람은 방도 글도 받지 못하고 스스로 들어갈 수 없으며, 이전 대화 보이기를 끈 방은 초대받으면 그 뒤의 글부터 받음', async () => {
  const roomId = (await call('POST', '/api/rooms', { title: '초대 전용 방', ai: 'none' }, P.a.token)).room.id;
  const room = `/api/rooms/${roomId}`;
  const file = await call.content(P.a.token).uploadFile(roomId, Buffer.from('초대 전 첨부'), { name: '첨부.txt', mime: 'text/plain' });
  const old = await post(roomId, 'a', '초대받기 전의 글', { files: [file.id] });
  await call('POST', `${room}/messages/${old.id}/pin`, { on: true }, P.a.token);
  const sb = await openSocket(WebSocket, base, P.b.token);
  sb.send(JSON.stringify({ type: 'view', roomId }));
  await wait(30);
  // 구성원이 아닌 사람: 방 내용·방 정보를 주는 길이 모두 막혀 있고(404 no_room), 방 목록에도 없음
  const refused = [room, `${room}?before=999999`, `${room}/messages/${old.id}`, `${room}/threads/${old.id}`, `${room}/tasks`, `${room}/open-questions`, `${room}/decisions/export`, `${room}/keys/members`];
  // 없는 방과 같은 응답: 방을 읽는 길은 404 no_room, 구성원만 쓰는 길(open-questions)은 없는 방에도 주는 403 not_member
  for (const path of refused) assert.deepEqual([path, (await rawCall('GET', path, null, P.b.token)).status], [path, path.endsWith('/open-questions') ? 403 : 404]);
  assert.equal((await fetch(`${base}${room}/files/${file.id}`, { headers: { 'X-Room-Proto': PROTO, Authorization: `Bearer ${P.b.token}` } })).status, 404);
  assert.equal((await rawCall('GET', '/api/rooms', null, P.b.token)).rooms.some((r) => r.id === roomId), false);
  assert.equal((await rawCall('GET', '/api/keys', null, P.b.token)).rooms.some((r) => r.roomId === roomId), false);
  // 스스로 들어갈 수 없음(초대 전용)
  const self = await rawCall('POST', `${room}/join`, { ai: 'none' }, P.b.token);
  assert.deepEqual([self.status, self.error.code, self.error.message], [403, 'invite_only', '초대받은 사람만 들어올 수 있어요.']);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM members WHERE room_id = ? AND user_id = ?').get(roomId, P.b.id).n, 0);
  for (const [method, path, body] of [['POST', `${room}/messages`, { body: 'v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', keyVersion: 1 }], ['POST', `${room}/read`, { lastReadId: old.id }], ['POST', `${room}/members`, { userId: P.c.id }], ['PATCH', room, { title: '바꿈' }]]) {
    assert.equal((await rawCall(method, path, body, P.b.token)).status, path.endsWith('/read') ? 403 : 404, `${method} ${path}`);
  }
  // 보기 구독도 받아 주지 않음: 새 글·고정·입력 중 표시가 하나도 오지 않음
  await post(roomId, 'a', '구성원이 아닐 때 올라온 글');
  await call('POST', `${room}/messages/${old.id}/pin`, { on: false }, P.a.token);
  await call('POST', `${room}/messages/${old.id}/pin`, { on: true }, P.a.token);
  const sa = await openSocket(WebSocket, base, P.a.token);
  sa.send(JSON.stringify({ type: 'view', roomId }));
  sa.send(JSON.stringify({ type: 'typing', roomId }));
  await wait(60);
  assert.deepEqual(sb.events.filter((e) => e.roomId === roomId || e.room?.id === roomId), []);
  await receive('a');
  assert.ok(held(old.id));
  // 이전 대화 보이기를 끈 방: 구성원이 초대하면 그 뒤의 글부터 받음(초대받기 전의 글·첨부는 그대로 받지 못함)
  srv.db.prepare('UPDATE rooms SET history_visible = 0 WHERE id = ?').run(roomId);
  assert.equal((await call('POST', `${room}/members`, { userId: P.b.id }, P.a.token)).status, 200);
  await call.syncAll();
  assert.equal((await rawCall('GET', '/api/rooms', null, P.b.token)).rooms.some((r) => r.id === roomId), true);
  const fresh = await post(roomId, 'a', '초대받은 뒤의 글');
  await wait(60);
  assert.deepEqual(sb.events.filter((e) => e.event === 'message.created' && e.data.kind !== 'system').map((e) => e.data.id), [fresh.id]);
  assert.deepEqual((await rawCall('GET', room, null, P.b.token)).messages.filter((m) => m.kind !== 'system').map((m) => m.id), [fresh.id]);
  assert.equal((await call('GET', room, null, P.b.token)).messages.find((m) => m.id === fresh.id).body, '초대받은 뒤의 글');
  assert.equal((await rawCall('GET', `${room}/messages/${old.id}`, null, P.b.token)).status, 404);
  assert.equal((await fetch(`${base}${room}/files/${file.id}`, { headers: { 'X-Room-Proto': PROTO, Authorization: `Bearer ${P.b.token}` } })).status, 404);
  // 초대받은 사람은 역할·AI 를 정하는 join 을 그대로 쓸 수 있음
  assert.equal((await rawCall('POST', `${room}/join`, { ai: 'none', role: '검토' }, P.b.token)).me.role, '검토');
  // 나가면 다시 볼 수 없음: 방·목록·보기 구독·새 글 모두
  assert.equal((await call('POST', `${room}/leave`, {}, P.b.token)).ok, true);
  await wait(30);
  const before = sb.events.length;
  sb.send(JSON.stringify({ type: 'view', roomId }));
  await post(roomId, 'a', '나간 뒤의 글');
  await call('POST', `${room}/messages/${old.id}/pin`, { on: false }, P.a.token);
  sa.send(JSON.stringify({ type: 'typing', roomId }));
  await wait(60);
  assert.deepEqual(sb.events.slice(before).filter((e) => e.roomId === roomId), []);
  assert.equal((await rawCall('GET', room, null, P.b.token)).error.code, 'no_room');
  assert.equal((await rawCall('GET', '/api/rooms', null, P.b.token)).rooms.some((r) => r.id === roomId), false);
  assert.equal((await rawCall('POST', `${room}/join`, { ai: 'none' }, P.b.token)).error.code, 'invite_only');
  sb.close();
  sa.close();
});

test('헤더가 없는 옛 앱의 확인도 받음: X-Room-Ack 을 보지 않고, 확인만으로는 아무것도 지워지지 않음', async () => {
  const m = await post(T.room, 'a', '헤더 없는 확인');
  const plain = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...JSON.parse(await res.text()) };
  };
  for (const k of ['a', 'b', 'c']) {
    const out = await plain('POST', '/api/delivery/ack', { items: [[m.id, 0]] }, P[k].token);
    assert.deepEqual([out.status, out.ok, out.confirmed], [200, true, 1]);
  }
  assert.ok(held(m.id));
  assert.equal((await plain('GET', '/api/delivery', null, P.a.token)).status, 200);
});

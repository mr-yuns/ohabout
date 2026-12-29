// 어느 기기에서든, 나중에 초대된 사람도 이전 대화를 봄(docs/e2ee-design.md 0절). 앱과 같은 암호 코드(support/)로 실제로 잠그고 풉니다.
//   · 새 기기: 빈 보관소·이 Mac 의 열쇠 기억 없이 로그인해도 여러 번호의 방 열쇠에 걸친 글과 첨부가 모두 풀립니다.
//   · 이전 대화 보이기(rooms.history_visible, 기본 켬): 켜진 방에 초대받으면 첫 글부터, 꺼진 방은 들어온 뒤의 글부터. 초대 때의 설정이 그 사람에게 굳습니다.
//   · 나간 사람: 나간 뒤의 글을 풀 수 없고 서버가 줄도 열쇠도 주지 않습니다. 다시 초대하면 설정대로 봅니다.
//   · 열쇠 건네기: 정상 초대는 묻지 않고 되고, 서버 DB 로 끼워 넣은 구성원(믿는 구성원이 서명해 건넨 줄이 없음)에게는 열쇠가 저절로 가지 않습니다.
//   · 비밀번호 재설정 뒤: 다른 구성원이 승인하기 전에는 한 글도 풀리지 않고, 승인하면 전체가 풀립니다.
//   · 전환 중인 옛 공개 방(공간 열쇠로 잠긴 지난 번호 + 구성원별 새 번호)에서도 새 기기·새 구성원이 전체를 봅니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { appClient, e2ee, fileTransport, PROTO } from './support/client.js';
import { createRoomServer } from '../src/server.js';

const PASSWORD = 'password-test-1';
const CHAT = 'msg.chat';

async function world() {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-history-'));
  const w = { dir, srv: null, base: '' };
  w.raw = async (method, path, body, token) => {
    const res = await fetch(w.base + path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, ...JSON.parse(await res.text()) };
  };
  w.start = async () => {
    w.srv = createRoomServer({ dbPath: join(dir, 'rooms.db'), rateLimit: false, backupDir: '' });
    await new Promise((r) => w.srv.server.listen(0, '127.0.0.1', r));
    w.base = `http://127.0.0.1:${w.srv.server.address().port}`;
  };
  w.restart = async () => { await w.srv.close(); await w.start(); };
  // 앱 흉내 한 벌(= 사람마다 쓰던 Mac 한 대씩). mac: false 면 로그인할 때마다 새 Mac(이 Mac 의 열쇠 기억 없음), store 가 없으면 빈 보관소입니다.
  w.app = (options = {}) => { const app = appClient(w.raw, { files: fileTransport(() => w.base), ...options }); app.db = w.db; app.raw = w.raw; return app; };
  w.stop = async () => { await w.srv.close(); rmSync(dir, { recursive: true, force: true }); };
  w.db = (sql, ...args) => w.srv.db.prepare(sql).all(...args);
  await w.start();
  return w;
}
async function signUp(call, names, publicResetAccount = false) {
  const P = {};
  let company;
  for (const [key, name] of names) {
    const email = publicResetAccount && key === 'b' ? 'b@gmail.com' : `${key}@example.com`;
    const { user } = await call('POST', '/api/signup', { email, name, password: PASSWORD });
    const first = Object.values(P)[0];
    if (first) {
      const approval = company && email.endsWith('@example.com')
        ? await call.raw('PATCH', `/api/org/users/${user.id}`, { status: 'active' }, company)
        : await call('POST', `/api/admin/users/${user.id}`, { status: 'active' }, first.token);
      assert.equal(approval.status, 200, approval.error?.message);
    }
    const out = await call('POST', '/api/login', { email, password: PASSWORD });
    if (out.user.orgAdmin) company = out.token;
    P[key] = { id: out.user.id, token: out.token };
  }
  if (publicResetAccount) await call('GET', '/api/users?q=b%40gmail.com', null, P.a.token);
  await call.syncAll();
  return P;
}
const logIn = async (call, key, password = PASSWORD) => { const out = await call('POST', '/api/login', { email: `${key}@example.com`, password }); return { id: out.user.id, token: out.token }; };
const say = async (call, room, who, body, extra = {}) => {
  const out = await call('POST', `/api/rooms/${room}/messages`, { body, ...extra }, who.token);
  assert.equal(out.status, 200, JSON.stringify(out.error));
  return out.messages[0];
};
// 그 사람의 앱이 방을 열어 풀어 본 글(안내 글 제외): [본문, 잠김 표시]
const view = async (call, room, who) => (await call('GET', `/api/rooms/${room}`, null, who.token)).messages.filter((m) => m.kind !== 'system').map((m) => (m.locked ? `[${m.locked}]` : m.body));
const invite = async (call, room, by, target) => {
  const out = await call('POST', `/api/rooms/${room}/members`, { userId: target.id }, by.token);
  assert.equal(out.status, 200, JSON.stringify(out.error));
  await call.syncAll();
};
const version = (w, room) => w.db('SELECT key_version AS v, key_stale AS stale FROM rooms WHERE id = ?', room)[0];
const rowsOf = (w, room, userId) => w.db('SELECT version FROM room_keys WHERE room_id = ? AND user_id = ? ORDER BY version', room, userId).map((r) => r.version);
const fromId = (w, room, userId) => w.db('SELECT from_id AS f FROM members WHERE room_id = ? AND user_id = ?', room, userId)[0]?.f;

// 열쇠 번호가 세 번 바뀐 방: 1번의 글(첨부 포함) → 구성원이 나감 → 2번의 글 → 또 나감 → 3번의 글
async function threeVersions(publicResetAccount = false) {
  const w = await world();
  const call = w.app();
  const P = await signUp(call, [['a', '가온'], ['b', '나래'], ['c', '다솜'], ['d', '라온'], ['e', '마루'], ['f', '바다'], ['g', '사랑'], ['x', '하늘']], publicResetAccount);
  const room = (await call('POST', '/api/rooms', { title: '기록 방', ai: 'none', invite: [{ userId: P.b.id }, { userId: P.x.id }] }, P.a.token)).room.id;
  await call.syncAll();
  const file = await call.content(P.a.token).uploadFile(room, Buffer.from('첫 열쇠 때의 첨부'), { name: '기록.txt', mime: 'text/plain' });
  const m1 = await say(call, room, P.a, '첫 번째 열쇠의 글', { files: [file.id] });
  await call('POST', `/api/rooms/${room}/leave`, {}, P.x.token);
  const m2 = await say(call, room, P.b, '두 번째 열쇠의 글');
  await invite(call, room, P.a, P.x);
  await call('POST', `/api/rooms/${room}/leave`, {}, P.x.token);
  const m3 = await say(call, room, P.a, '세 번째 열쇠의 글');
  assert.deepEqual(w.db('SELECT key_version AS v FROM messages WHERE id IN (?, ?, ?) ORDER BY id', m1.id, m2.id, m3.id).map((r) => r.v), [1, 2, 3]);
  return { w, call, P, room, file, m1, m2, m3, ALL: ['첫 번째 열쇠의 글', '두 번째 열쇠의 글', '세 번째 열쇠의 글'] };
}

test('새 기기: 빈 보관소와 새 Mac 으로 로그인해도 1·2·3번 열쇠에 걸친 글과 첨부가 모두 풀림', async () => {
  const { w, room, file, ALL } = await threeVersions();
  try {
    const mac2 = w.app({ mac: false }); // 보관소 없음, 이 Mac 의 열쇠 기억 없음
    const b = await logIn(mac2, 'b');
    assert.deepEqual(await view(mac2, room, b), ALL);
    assert.deepEqual(rowsOf(w, room, b.id), [1, 2, 3]); // 내 몫의 줄은 사람별·번호별로 서버에 있어 어느 기기든 같음
    const got = await mac2.content(b.token).downloadFile(room, file.id);
    assert.deepEqual([got.bytes.toString(), got.name], ['첫 열쇠 때의 첨부', '기록.txt']);
    assert.deepEqual(mac2.asks, []);
    // 서버가 가진 것은 잠긴 값뿐
    const raw = JSON.stringify(await w.raw('GET', `/api/rooms/${room}`, null, b.token));
    for (const text of ALL) assert.ok(!raw.includes(text));
  } finally { await w.stop(); }
});

test('방 창의 limit: 1~120 사이로 한 쪽의 글 수를 정하고, 범위 밖은 400', async () => {
  const { w, P, room, m1, m3 } = await threeVersions();
  try {
    const two = await w.raw('GET', `/api/rooms/${room}?latest=1&limit=2`, null, P.a.token);
    assert.deepEqual([two.messages.length, two.hasMore, two.messages.at(-1).id], [2, true, m3.id]);
    const older = await w.raw('GET', `/api/rooms/${room}?before=${two.messages[0].id}&limit=1`, null, P.a.token);
    assert.deepEqual([older.messages.length, older.hasMore], [1, true]);
    const newer = await w.raw('GET', `/api/rooms/${room}?after=0&limit=1`, null, P.a.token);
    assert.deepEqual([newer.messages.map((m) => m.id), newer.hasNewer], [[m1.id], true]);
    // 둘레 읽기도 limit 을 넘지 않음: 1 이면 그 글 하나, 2 면 앞 하나와 그 글
    const one = await w.raw('GET', `/api/rooms/${room}?around=${m3.id}&limit=1`, null, P.a.token);
    assert.deepEqual([one.messages.map((m) => m.id), one.hasMore, one.hasNewer], [[m3.id], true, false]);
    const pair = await w.raw('GET', `/api/rooms/${room}?around=${m3.id}&limit=2`, null, P.a.token);
    assert.deepEqual([pair.messages.length, pair.messages.at(-1).id], [2, m3.id]);
    assert.equal((await w.raw('GET', `/api/rooms/${room}?around=${m1.id}&limit=120`, null, P.a.token)).messages.some((m) => m.id === m1.id), true);
    assert.equal((await w.raw('GET', `/api/rooms/${room}?limit=120`, null, P.a.token)).status, 200);
    for (const bad of ['0', '121', '-1', '1.5', 'abc', '']) assert.deepEqual([bad, (await w.raw('GET', `/api/rooms/${room}?limit=${bad}`, null, P.a.token)).error?.code], [bad, 'bad_limit']);
  } finally { await w.stop(); }
});

test('이전 대화 보이기 켬(기본): 열쇠가 두 번 바뀐 방에 초대받은 사람이 첫 글부터 풀고, 안 읽은 글로 쏟아지지 않으며, 묻는 창도 뜨지 않음', async () => {
  const { w, call, P, room, file, m1, ALL } = await threeVersions();
  try {
    assert.equal((await call('GET', `/api/rooms/${room}`, null, P.a.token)).room.historyVisible, true);
    await invite(call, room, P.a, P.c);
    assert.equal(fromId(w, room, P.c.id), 0);
    const snap = await call('GET', `/api/rooms/${room}`, null, P.c.token);
    assert.deepEqual(snap.messages.filter((m) => m.kind !== 'system').map((m) => m.body), ALL);
    assert.deepEqual([snap.unreadCount, snap.firstUnreadId], [0, null]);
    assert.deepEqual(rowsOf(w, room, P.c.id), [1, 2, 3]); // 초대한 앱이 지난 번호까지 건넴
    assert.equal((await call.content(P.c.token).downloadFile(room, file.id)).bytes.toString(), '첫 열쇠 때의 첨부');
    assert.equal((await call('GET', `/api/rooms/${room}/messages/${m1.id}`, null, P.c.token)).message.body, '첫 번째 열쇠의 글');
    assert.equal((await call('GET', '/api/rooms', null, P.c.token)).rooms.find((r) => r.id === room).unread, 0);
    assert.deepEqual(call.asks, []);
    // 초대한 뒤의 글은 안 읽은 글로 셈
    await say(call, room, P.a, '초대한 뒤의 글');
    assert.equal((await call('GET', '/api/rooms', null, P.c.token)).rooms.find((r) => r.id === room).unread, 1);
  } finally { await w.stop(); }
});

test('초대한 앱이 지난 번호를 다 싣지 못해도: 서명해 건넨 줄이 증거가 되어 다른 구성원의 앱이 묻지 않고 채움', async () => {
  const { w, call, P, room, ALL } = await threeVersions();
  try {
    // 나래의 앱이 1번 열쇠를 갖지 못한 채(서버의 나래 몫 1번 줄과 메모리의 열쇠를 지워 흉내) 다솜을 초대: 2·3번만 실림
    w.srv.db.prepare('DELETE FROM room_keys WHERE room_id = ? AND user_id = ? AND version = 1').run(room, P.b.id);
    call.keys(P.b.token).roomKeys.get(room).delete(1);
    const out = await call('POST', `/api/rooms/${room}/members`, { userId: P.c.id }, P.b.token);
    assert.equal(out.status, 200);
    assert.deepEqual(rowsOf(w, room, P.c.id), [2, 3]);
    // 다솜의 앱이 빠진 1번을 요청 → 가온의 앱이 건넴(다솜에게는 나래가 서명한 줄이 있고, 가온은 나래를 열쇠를 가진 사람으로 확인해 둠)
    await call.syncAll();
    assert.deepEqual(rowsOf(w, room, P.c.id), [1, 2, 3]);
    assert.deepEqual(call.asks, []);
    assert.deepEqual(await view(call, room, P.c), ALL);
  } finally { await w.stop(); }
});

test('서버 DB 로 끼워 넣은 구성원: 서명해 건넨 줄이 없어 다른 구성원의 앱이 묻고, 승인 전에는 열쇠가 한 줄도 가지 않음', async () => {
  const { w, call, P, room, m1, ALL } = await threeVersions();
  try {
    // 서버 DB 에 쓸 수 있는 사람이 사랑(g)을 이 방의 구성원으로 끼워 넣음(처음 글부터 보이게). 사랑의 열쇠 묶음은 전체 공간을 함께 써서 모두가 이미 기억함
    w.srv.db.prepare("INSERT INTO members (room_id, user_id, role, ai, ai_status, last_read_id, joined_at, from_id, thread_floor, ai_chosen) VALUES (?, ?, '', 'none', 'offline', 0, ?, 0, 0, 0)").run(room, P.g.id, new Date().toISOString());
    await w.restart(); // 서버가 그 사람을 구성원으로 알려 줌
    const apps = w.app();
    const a = await logIn(apps, 'a');
    const b = await logIn(apps, 'b');
    const g = await logIn(apps, 'g');
    for (let i = 0; i < 3; i += 1) await apps.syncAll();
    // 가온·나래의 화면에 물음이 뜨고(처음 건네는 사람), 사랑에게는 열쇠 줄이 없음
    const asks = apps.asks.filter((x) => x.type === 'grant' && x.kind === 'room' && x.targetId === room && x.userId === g.id);
    assert.ok(asks.length >= 1 && asks.every((x) => x.reason === 'new' && [a.token, b.token].includes(x.token)), JSON.stringify(apps.asks));
    assert.deepEqual(rowsOf(w, room, g.id), []);
    // 서버는 구성원이라 잠긴 글을 주지만, 사랑의 앱은 한 글도 풀지 못함
    assert.deepEqual(await view(apps, room, g), ['[waiting]', '[waiting]', '[waiting]']);
    const sealed = w.db('SELECT body, key_version AS v FROM messages WHERE id = ?', m1.id)[0];
    assert.throws(() => apps.keys(g.token).decryptForRoom(room, CHAT, sealed.v, sealed.body));
    // 사람이 거절하면 그대로이고, 같은 열쇠로는 다시 묻지 않음
    for (const x of asks) apps.keys(x.token).answer(x.id, 'deny');
    const before = apps.asks.length;
    for (let i = 0; i < 2; i += 1) await apps.syncAll();
    assert.deepEqual(rowsOf(w, room, g.id), []);
    assert.equal(apps.asks.filter((x) => x.token === a.token).length, asks.filter((x) => x.token === a.token).length);
    assert.ok(apps.asks.length <= before + 1);
    // 끼워 넣은 계정은 새 열쇠를 스스로 만들어 방을 막을 수도 없음(앞 번호와 이어지는 증거가 없음)
    w.srv.db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(room);
    const vault = apps.vault(g.token);
    const wrapped = e2ee.sealKey(e2ee.newKey(), vault.publicKey, e2ee.keyContext.room(room, 4));
    const sig = e2ee.sign(vault.signKey, e2ee.grantMessage.user({ kind: 'room', targetId: room, version: 4, userId: g.id, publicKey: vault.publicKey, by: g.id, prev: 0, proof: '', wrapped }));
    const forced = await w.raw('POST', `/api/rooms/${room}/keys`, { version: 4, keys: [{ userId: g.id, wrapped, sig, prev: 0, proof: '' }] }, g.token);
    assert.deepEqual([forced.status, forced.error.code], [400, 'bad_keys']);
    assert.equal(version(w, room).v, 3);
    // 열쇠를 가진 구성원의 앱이 새 번호를 만들고, 그 열쇠도 끼워 넣은 계정용으로는 잠기지 않음
    await say(apps, room, a, '끼워 넣은 뒤에 쓴 글');
    assert.equal(version(w, room).v, 4);
    assert.deepEqual(rowsOf(w, room, g.id), []);
    assert.deepEqual(await view(apps, room, b), [...ALL, '끼워 넣은 뒤에 쓴 글']);
  } finally { await w.stop(); }
});

test('열쇠 없이 초대된 사람(초대한 앱이 열쇠를 싣지 못함): 다른 구성원이 화면에서 승인하면 지난 번호까지 받아 전체를 풂', async () => {
  const { w, call, P, room, ALL } = await threeVersions();
  try {
    // 초대 요청만 서버에 감(열쇠 없음). 서버는 구성원으로 넣고, 그 사람의 앱이 열쇠를 요청함
    assert.equal((await w.raw('POST', `/api/rooms/${room}/members`, { userId: P.c.id }, P.a.token)).status, 200);
    await call.syncAll();
    assert.deepEqual(rowsOf(w, room, P.c.id), []);
    assert.deepEqual(await view(call, room, P.c), ['[waiting]', '[waiting]', '[waiting]']);
    const ask = call.asks.find((x) => x.type === 'grant' && x.targetId === room && x.userId === P.c.id);
    assert.equal(ask.reason, 'new');
    call.keys(ask.token).answer(ask.id, 'grant');
    await call.syncAll();
    assert.deepEqual(rowsOf(w, room, P.c.id), [1, 2, 3]);
    assert.deepEqual(await view(call, room, P.c), ALL);
  } finally { await w.stop(); }
});

test('이전 대화 보이기 끔과 굳힘: 바꾸는 권한, 안내 글, 끈 동안 들어온 사람은 나중에 켜도 못 보고 켠 동안 들어온 사람은 나중에 꺼도 계속 봄', async () => {
  const { w, call, P, room, file, m1, m3, ALL } = await threeVersions();
  try {
    const path = `/api/rooms/${room}`;
    // 방을 만든 사람과 관리자만 바꿈(나래는 구성원이지만 만든 사람이 아님). 값은 불리언만
    assert.deepEqual([(await call('PATCH', path, { historyVisible: false }, P.b.token)).error.code, (await call('PATCH', path, { historyVisible: 'no' }, P.a.token)).error.code], ['not_owner', 'bad_setting']);
    assert.equal((await call('GET', path, null, P.b.token)).canEditContext, false);
    const off = await call('PATCH', path, { historyVisible: false }, P.a.token);
    assert.equal(off.room.historyVisible, false);
    const note = w.db("SELECT body, meta FROM messages WHERE room_id = ? AND kind = 'system' ORDER BY id DESC LIMIT 1", room)[0];
    assert.deepEqual([note.body, JSON.parse(note.meta)], ['새 구성원에게 이전 메시지 보이기를 껐어요.', { event: 'history_visible', on: false }]);
    // 같은 값으로 다시 보내면 안내 글을 또 남기지 않음
    await call('PATCH', path, { historyVisible: false }, P.a.token);
    assert.equal(w.db("SELECT COUNT(*) AS n FROM messages WHERE room_id = ? AND json_extract(meta, '$.event') = 'history_visible'", room)[0].n, 1);
    // 1:1 대화에는 설정이 없음
    const dm = (await call('POST', '/api/dm', { userId: P.b.id }, P.a.token)).room;
    assert.equal(dm.historyVisible, false);
    assert.equal((await call('PATCH', `/api/rooms/${dm.id}`, { historyVisible: true }, P.a.token)).status, 400);

    // 끈 동안 초대받은 다솜: 들어온 뒤의 글만. 방 창·글 하나·스레드·첨부 모두 이전 글은 없는 것으로 답함
    await invite(call, room, P.a, P.c);
    const lastOld = w.db('SELECT MAX(id) AS id FROM messages WHERE room_id = ?', room)[0].id;
    assert.equal(fromId(w, room, P.c.id), lastOld);
    await say(call, room, P.a, '다솜이 들어온 뒤의 글');
    assert.deepEqual(await view(call, room, P.c), ['다솜이 들어온 뒤의 글']);
    for (const q of ['', '?latest=1', `?before=${m3.id + 1}`, '?after=0', `?around=${m1.id}`, '?limit=5']) {
      const win = await w.raw('GET', `${path}${q}`, null, P.c.token);
      assert.deepEqual((win.messages || []).filter((m) => m.id <= lastOld), [], q);
    }
    assert.equal((await w.raw('GET', `${path}/messages/${m1.id}`, null, P.c.token)).status, 404);
    assert.equal((await w.raw('GET', `${path}/threads/${m1.id}`, null, P.c.token)).status, 404);
    assert.equal((await fetch(`${w.base}${path}/files/${file.id}`, { headers: { 'X-Room-Proto': PROTO, Authorization: `Bearer ${P.c.token}` } })).status, 404);
    // 다시 켬: 다솜은 여전히 들어온 뒤의 글만(초대 때의 설정이 굳음)
    assert.equal((await call('PATCH', path, { historyVisible: true }, P.a.token)).room.historyVisible, true);
    assert.equal(fromId(w, room, P.c.id), lastOld);
    assert.deepEqual(await view(call, room, P.c), ['다솜이 들어온 뒤의 글']);
    // 켠 동안 초대받은 라온: 첫 글부터. 다시 꺼도 계속 봄
    await invite(call, room, P.a, P.d);
    assert.deepEqual(await view(call, room, P.d), [...ALL, '다솜이 들어온 뒤의 글']);
    await call('PATCH', path, { historyVisible: false }, P.a.token);
    assert.equal(fromId(w, room, P.d.id), 0);
    assert.deepEqual(await view(call, room, P.d), [...ALL, '다솜이 들어온 뒤의 글']);
    // 꺼진 방의 새 구성원도 지난 번호의 열쇠는 받음(방의 상태를 푸는 데 씀). 이전 글은 서버가 주지 않는 것으로 막음(문서에 적은 한계)
    assert.deepEqual(rowsOf(w, room, P.c.id), [1, 2, 3]);
  } finally { await w.stop(); }
});

test('들어오기 전에 사람이 쓴 글이 있었는지(hiddenBefore)를 본인에게 알려 준다: 안내 줄만 있던 채널과 지운 글만 있던 채널은 빈 채널이다', async () => {
  const w = await world();
  try {
    const call = w.app(), P = await signUp(call, [['a', '가온'], ['b', '나래'], ['c', '다솜'], ['d', '라온']]);
    const room = (await call('POST', '/api/rooms', { title: '조용한 채널' }, P.a.token)).room.id;
    await call('PATCH', `/api/rooms/${room}`, { historyVisible: false }, P.a.token); // 안내 줄이 남음
    const before = async (who) => { const { me, messages } = await w.raw('GET', `/api/rooms/${room}`, null, who.token); return [me.hiddenBefore, me.lastReadId > 0, messages.filter((m) => m.kind !== 'system').length]; };
    await invite(call, room, P.a, P.b);
    assert.deepEqual(await before(P.b), [false, true, 0]);
    const message = await say(call, room, P.a, '지울 글');
    await invite(call, room, P.a, P.c);
    assert.deepEqual([await before(P.c), await before(P.b)], [[true, true, 0], [false, true, 1]]);
    assert.equal((await call('DELETE', `/api/rooms/${room}/messages/${message.id}`, null, P.a.token)).status, 200);
    assert.deepEqual((await before(P.c))[0], false);
    await say(call, room, P.a, '남는 글');
    await call('PATCH', `/api/rooms/${room}`, { historyVisible: true }, P.a.token);
    await invite(call, room, P.a, P.d);
    assert.equal((await before(P.d))[0], false, '처음부터 보는 사람');
  } finally { await w.stop(); }
});

test('나간 사람: 나간 뒤의 글을 풀 수 없고 서버가 줄·첨부·열쇠를 주지 않음. 다시 초대하면 설정대로(켬: 나가 있던 동안의 글까지, 끔: 다시 들어온 뒤부터)', async () => {
  const { w, call, P, room, file, m1, ALL } = await threeVersions();
  try {
    const path = `/api/rooms/${room}`;
    await invite(call, room, P.a, P.c);
    assert.deepEqual(await view(call, room, P.c), ALL);
    // 다솜이 알고 있던 모든 방 열쇠(나가기 전의 1·2·3번)
    const known = new Map([...call.keys(P.c.token).roomKeys.get(room)].map(([v, key]) => [v, Buffer.from(key)]));
    assert.deepEqual([...known.keys()].sort(), [1, 2, 3]);
    assert.equal((await call('POST', `${path}/leave`, {}, P.c.token)).ok, true);
    const away = await say(call, room, P.a, '다솜이 나가 있던 동안의 글');
    // 서버: 구성원이 아닌 사람에게는 방·글·첨부·열쇠가 없음. 그 사람 몫의 열쇠 줄도 지움
    assert.equal((await w.raw('GET', path, null, P.c.token)).error.code, 'no_room');
    for (const id of [m1.id, away.id]) assert.equal((await w.raw('GET', `${path}/messages/${id}`, null, P.c.token)).status, 404);
    assert.equal((await fetch(`${w.base}${path}/files/${file.id}`, { headers: { 'X-Room-Proto': PROTO, Authorization: `Bearer ${P.c.token}` } })).status, 404);
    assert.equal((await w.raw('GET', '/api/keys', null, P.c.token)).rooms.some((r) => r.roomId === room), false);
    assert.deepEqual(rowsOf(w, room, P.c.id), []);
    // 나간 뒤의 글은 새 번호(4번)로 잠겨, 다솜이 알던 어느 열쇠로도 풀리지 않음(서버 DB 를 읽을 수 있어도)
    const sealed = w.db('SELECT body, key_version AS v FROM messages WHERE id = ?', away.id)[0];
    assert.equal(sealed.v, 4);
    for (const [, key] of known) assert.throws(() => e2ee.decryptText(key, sealed.body, { roomId: room, kind: CHAT, keyVersion: sealed.v }));
    // 나가기 전의 글은 서버에 그대로 있고 남은 사람은 계속 봄
    assert.deepEqual(await view(call, room, P.a), [...ALL, '다솜이 나가 있던 동안의 글']);

    // 다시 초대(켬): 나가 있던 동안의 글까지 봄. 정상 재초대는 초대한 사람의 새 서명 줄이 증거라 아무에게도 묻지 않음
    await invite(call, room, P.a, P.c);
    assert.deepEqual(await view(call, room, P.c), [...ALL, '다솜이 나가 있던 동안의 글']);
    assert.deepEqual(call.asks, []);
    // 다시 들어온 뒤 누가 나가 열쇠가 바뀌어도(나래의 앱이 새 번호를 만듦) 다시 초대받은 다솜용으로 잠김: 묻지 않음
    await invite(call, room, P.a, P.d);
    await call('POST', `${path}/leave`, {}, P.d.token);
    await say(call, room, P.b, '라온이 다녀간 뒤의 글');
    assert.deepEqual(await view(call, room, P.c), [...ALL, '다솜이 나가 있던 동안의 글', '라온이 다녀간 뒤의 글']);
    assert.deepEqual(call.asks, []);
    await call('DELETE', `${path}/messages/${w.db("SELECT MAX(id) AS id FROM messages WHERE room_id = ? AND kind = 'chat'", room)[0].id}`, null, P.b.token);
    // 끄고, 나갔다가 다시 초대: 다시 들어온 뒤의 글부터
    await call('PATCH', path, { historyVisible: false }, P.a.token);
    assert.equal((await call('POST', `${path}/leave`, {}, P.c.token)).ok, true);
    await say(call, room, P.a, '두 번째로 나가 있던 동안의 글');
    await invite(call, room, P.a, P.c);
    await say(call, room, P.a, '다시 들어온 뒤의 글');
    assert.deepEqual(await view(call, room, P.c), ['다시 들어온 뒤의 글']);
  } finally { await w.stop(); }
});

test('임시 비밀번호와 인증번호로 다시 정한 사람: 구성원의 앱이 접속하면 묻지 않고 지난 글까지 모두 다시 봄', async () => {
  const { w, call, P, room } = await threeVersions(true);
  try {
    const reset = await call('POST', `/api/admin/users/${P.b.id}/reset-password`, {}, P.a.token);
    assert.equal(reset.status, 200);
    const mac2 = w.app({ mac: false });
    const done = await mac2('POST', '/api/password/reset-finish', { email: 'b@gmail.com', tempPassword: reset.tempPassword, newPassword: 'new-password-test-2' });
    const b = { id: done.user.id, token: done.token };
    assert.deepEqual(rowsOf(w, room, b.id), []); // 예전 공개 열쇠로 잠긴 줄은 서버가 지움
    call.asks.length = 0;
    for (let i = 0; i < 2; i += 1) { await call.syncAll(); await mac2.syncAll(); }
    assert.deepEqual(await view(mac2, room, b), ['첫 번째 열쇠의 글', '두 번째 열쇠의 글', '세 번째 열쇠의 글']);
    assert.ok([1, 2, 3].every((v) => rowsOf(w, room, b.id).includes(v)));
    assert.deepEqual(call.asks, []);
  } finally { await w.stop(); }
});

test('전환 중인 옛 공개 방(공간 열쇠로 잠긴 1번 + 구성원별 2번): 새 기기와 새 구성원이 전환 전의 글부터 모두 봄', async () => {
  const w = await world();
  try {
    const call = w.app({ approve: 'grant' }); // 전환 뒤 첫 열쇠를 만든 앱은 다른 구성원의 요청을 화면에 묻습니다. 사람이 확인해 건넨 것으로 둡니다.
    const P = await signUp(call, [['a', '가온'], ['b', '나래'], ['c', '다솜']]);
    const room = (await call('POST', '/api/rooms', { title: '옛 공개 방', ai: 'none', invite: [{ userId: P.b.id }] }, P.a.token)).room.id;
    await call.syncAll();
    await say(call, room, P.a, '전환 전의 글');
    // 예전 서버가 남긴 공개 방의 모양으로 되돌림: 방 열쇠 1번은 공간 열쇠로 잠근 줄 하나(받는 사람 0)뿐
    const vault = call.keys(P.a.token);
    const { space_id: spaceId } = w.db('SELECT space_id FROM rooms WHERE id = ?', room)[0];
    const spaceKeyVersion = Math.max(...vault.spaceKeys.get(spaceId).keys());
    const wrapped = e2ee.wrapKey(vault.roomKeys.get(room).get(1), vault.spaceKeys.get(spaceId).get(spaceKeyVersion), e2ee.keyContext.roomBySpace(room, 1, spaceId, spaceKeyVersion));
    const sig = e2ee.sign(call.vault(P.a.token).signKey, e2ee.grantMessage.shared({ roomId: room, version: 1, spaceId, spaceKeyVersion, by: P.a.id, prev: 0, proof: '', wrapped }));
    w.srv.db.prepare('DELETE FROM room_keys WHERE room_id = ?').run(room);
    w.srv.db.prepare("INSERT INTO room_keys (room_id, version, user_id, space_key_version, wrapped, created_by, sig, prev, proof, created_at) VALUES (?, 1, 0, ?, ?, ?, ?, 0, '', ?)").run(room, spaceKeyVersion, wrapped, P.a.id, sig, new Date().toISOString());
    w.srv.db.prepare("UPDATE rooms SET visibility = 'public', key_stale = 0 WHERE id = ?").run(room);
    await w.restart(); // 새 서버: 초대 전용으로 바꾸고 "열쇠를 바꿔야 함"
    assert.deepEqual({ ...version(w, room) }, { v: 1, stale: 1 });

    const apps = w.app({ approve: 'grant' });
    const a = await logIn(apps, 'a');
    const b = await logIn(apps, 'b');
    await say(apps, room, a, '전환 뒤의 글'); // 가온의 앱이 구성원별 2번 열쇠를 만듦
    for (let i = 0; i < 2; i += 1) await apps.syncAll();
    assert.equal(version(w, room).v, 2);
    assert.deepEqual(w.db('SELECT version, user_id AS u FROM room_keys WHERE room_id = ? AND version = 1', room).map((r) => r.u), [0]);
    // 새 기기의 나래: 1번은 공간 열쇠로 잠긴 줄로, 2번은 자기 몫의 줄로 풂
    const mac2 = w.app({ mac: false });
    const b2 = await logIn(mac2, 'b');
    assert.deepEqual(await view(mac2, room, b2), ['전환 전의 글', '전환 뒤의 글']);
    // 새 구성원 다솜(이전 대화 보이기 켬): 초대한 앱이 공간 열쇠로 풀어 둔 1번까지 구성원별 줄로 건넴
    const c = await logIn(apps, 'c');
    await invite(apps, room, a, c);
    assert.deepEqual(rowsOf(w, room, c.id), [1, 2]);
    assert.deepEqual(await view(apps, room, c), ['전환 전의 글', '전환 뒤의 글']);
    // 다솜의 새 기기에서도 같음
    const mac3 = w.app({ mac: false });
    const c2 = await logIn(mac3, 'c');
    assert.deepEqual(await view(mac3, room, c2), ['전환 전의 글', '전환 뒤의 글']);
    void b;
  } finally { await w.stop(); }
});

test('한 번짜리 열기: 서버 보관 전에 "들어온 뒤부터"로 들어와 있던 구성원에게 이전 대화를 엶(1:1 대화 제외, 안 읽은 수는 그대로, 다시 하지 않음)', async () => {
  const w = await world();
  try {
    const call = w.app();
    const P = await signUp(call, [['a', '가온'], ['b', '나래'], ['c', '다솜']]);
    const room = (await call('POST', '/api/rooms', { title: '예전 방', ai: 'none', invite: [{ userId: P.b.id }] }, P.a.token)).room.id;
    await call.syncAll();
    await say(call, room, P.a, '다솜이 들어오기 전의 글');
    // 예전 서버처럼: 다솜은 들어올 때의 마지막 글 번호가 시작점
    w.srv.db.prepare('UPDATE rooms SET history_visible = 0 WHERE id = ?').run(room);
    await invite(call, room, P.a, P.c);
    w.srv.db.prepare('UPDATE rooms SET history_visible = 1 WHERE id = ?').run(room);
    const joinedAt = fromId(w, room, P.c.id);
    assert.ok(joinedAt > 0);
    assert.deepEqual(await view(call, room, P.c), []);
    // 1:1 대화: 나래가 "대화 나가기"로 시작점을 올려 둠
    const dm = (await call('POST', '/api/dm', { userId: P.b.id }, P.a.token)).room.id;
    await call.syncAll();
    await say(call, dm, P.a, '지운 1:1 글');
    await call('POST', `/api/rooms/${dm}/clear`, {}, P.b.token);
    const cleared = fromId(w, dm, P.b.id);
    assert.ok(cleared > 0);
    // 이 판으로 처음 켜는 서버(표시가 없음)
    w.srv.db.prepare("DELETE FROM meta WHERE key = 'history_open_1'").run();
    await w.restart();
    assert.equal(fromId(w, room, P.c.id), 0);
    assert.equal(fromId(w, dm, P.b.id), cleared);
    assert.equal(w.db("SELECT value FROM meta WHERE key = 'history_open_1'")[0].value, '1');
    const apps = w.app();
    const c = await logIn(apps, 'c');
    const snap = await apps('GET', `/api/rooms/${room}`, null, c.token);
    assert.deepEqual(snap.messages.filter((m) => m.kind !== 'system').map((m) => m.body), ['다솜이 들어오기 전의 글']);
    assert.equal(snap.unreadCount, 0);
    const b = await logIn(apps, 'b');
    assert.deepEqual(await view(apps, dm, b), []);
    // 그 뒤에 꺼진 방으로 들어온 사람의 시작점은 다음에 켤 때 건드리지 않음
    w.srv.db.prepare('UPDATE members SET from_id = ? WHERE room_id = ? AND user_id = ?').run(joinedAt, room, P.c.id);
    await w.restart();
    assert.equal(fromId(w, room, P.c.id), joinedAt);
  } finally { await w.stop(); }
});

// 보안 검토 H2: 나간 구성원의 서명 열쇠와 서버 DB 쓰기를 함께 쓰는 두 길. 어느 쪽도 사람의 승인 없이 열쇠가 가지 않아야 합니다.
test('나간 구성원이 서명한 줄은 증거가 되지 못함: 그 서명으로 끼워 넣은 계정에게 열쇠가 저절로 가지 않고, 사람이 거절하면 끝까지 안 감', async () => {
  const w = await world();
  try {
    const call = w.app();
    const P = await signUp(call, [['a', '가온'], ['b', '나래'], ['g', '사랑'], ['x', '하늘']]);
    const room = (await call('POST', '/api/rooms', { title: '기록 방', ai: 'none', invite: [{ userId: P.b.id }, { userId: P.x.id }] }, P.a.token)).room.id;
    await call.syncAll();
    await say(call, room, P.a, '1번 열쇠의 글(하늘이 있을 때)');
    const xVault = call.vault(P.x.token); // 하늘의 서명 열쇠(본인이 가진 것)
    await call('POST', `/api/rooms/${room}/leave`, {}, P.x.token);
    await say(call, room, P.b, '2번 열쇠의 글(하늘이 나간 뒤)');
    await call.syncAll(); // 가온·나래의 앱이 하늘이 나간 것을 봄
    // 공격: 나간 하늘의 서명 열쇠로 사랑에게 "건넨 줄"을 만들어(없는 번호 9) DB 에 넣고 사랑을 구성원으로 끼움
    const gPub = w.db('SELECT public_key AS k FROM users WHERE id = ?', P.g.id)[0].k;
    const wrapped = e2ee.sealKey(e2ee.newKey(), gPub, e2ee.keyContext.room(room, 9));
    const sig = e2ee.sign(xVault.signKey, e2ee.grantMessage.user({ kind: 'room', targetId: room, version: 9, userId: P.g.id, publicKey: gPub, by: P.x.id, prev: 0, proof: '', wrapped }));
    const at = new Date().toISOString();
    w.srv.db.prepare("INSERT INTO members (room_id, user_id, role, ai, ai_status, last_read_id, joined_at, from_id, thread_floor, ai_chosen) VALUES (?, ?, '', 'none', 'offline', 0, ?, 0, 0, 0)").run(room, P.g.id, at);
    w.srv.db.prepare('INSERT INTO room_keys (room_id, version, user_id, space_key_version, wrapped, created_by, sig, prev, proof, created_at) VALUES (?, ?, ?, NULL, ?, ?, ?, 0, ?, ?)').run(room, 9, P.g.id, wrapped, P.x.id, sig, '', at);
    // 하늘도 다시 구성원으로 끼워 둠(서명자가 "지금 구성원"으로 보이게)
    w.srv.db.prepare("INSERT INTO members (room_id, user_id, role, ai, ai_status, last_read_id, joined_at, from_id, thread_floor, ai_chosen) VALUES (?, ?, '', 'none', 'offline', 0, ?, 0, 0, 0)").run(room, P.x.id, at);
    await w.restart();
    const apps = w.app(); // 물음에 아무도 답하지 않음
    const a = await logIn(apps, 'a');
    const b = await logIn(apps, 'b');
    const g = await logIn(w.app({ auto: false }), 'g'); // 고친 클라이언트: 증거 줄을 "쓸 수 없는 줄"로 신고하지 않고 요청만 냄
    assert.equal((await w.raw('POST', '/api/keys/requests', { kind: 'room', targetId: room }, g.token)).pending, true);
    for (let i = 0; i < 4; i += 1) await apps.syncAll();
    const asks = () => apps.asks.filter((q) => q.type === 'grant' && q.kind === 'room' && q.targetId === room && q.userId === g.id);
    assert.ok(asks().length >= 1 && asks().every((q) => q.reason === 'new'));
    assert.deepEqual(w.db('SELECT version, created_by AS by FROM room_keys WHERE room_id = ? AND user_id = ? ORDER BY version', room, g.id).map((r) => [r.version, r.by]), [[9, P.x.id]]); // 공격자가 넣은 줄뿐
    // 사람이 거절: 다시 맞춰도, 방 열쇠가 바뀌어도 가지 않음
    for (const q of asks()) apps.keys(q.token).answer(q.id, 'deny');
    w.srv.db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(room);
    for (let i = 0; i < 4; i += 1) await apps.syncAll();
    await say(apps, room, a, '3번 열쇠의 글');
    for (let i = 0; i < 2; i += 1) await apps.syncAll();
    const got = w.db('SELECT version, created_by AS by FROM room_keys WHERE room_id = ? AND user_id IN (?, ?) ORDER BY version', room, g.id, P.x.id);
    assert.deepEqual(got.map((r) => [r.version, r.by]), [[9, P.x.id]]);
    void b;
  } finally { await w.stop(); }
});

test('나간 사람을 초대 없이 다시 구성원으로 끼워도: 나가기 전 번호도, 그 뒤에 바뀐 번호도 물음 없이 가지 않음(나간 것을 보지 못한 앱 포함)', async () => {
  const w = await world();
  try {
    const call = w.app();
    const P = await signUp(call, [['a', '가온'], ['b', '나래'], ['x', '하늘']]);
    const room = (await call('POST', '/api/rooms', { title: '기록 방', ai: 'none', invite: [{ userId: P.b.id }, { userId: P.x.id }] }, P.a.token)).room.id;
    await call.syncAll();
    await say(call, room, P.a, '1번 열쇠의 글(하늘이 있을 때)');
    await call('POST', `/api/rooms/${room}/leave`, {}, P.x.token);
    await say(call, room, P.b, '2번 열쇠의 글(하늘이 나간 뒤)'); // 나래의 앱만 하늘이 나간 것을 봄. 가온의 앱은 보지 못함
    assert.deepEqual(rowsOf(w, room, P.x.id), []);
    w.srv.db.prepare("INSERT INTO members (room_id, user_id, role, ai, ai_status, last_read_id, joined_at, from_id, thread_floor, ai_chosen) VALUES (?, ?, '', 'none', 'offline', 0, ?, 0, 0, 0)").run(room, P.x.id, new Date().toISOString());
    await w.restart();
    const apps = w.app();
    const a = await logIn(apps, 'a');
    await logIn(apps, 'b');
    const x = await logIn(apps, 'x');
    for (let i = 0; i < 3; i += 1) await apps.syncAll();
    assert.deepEqual(rowsOf(w, room, x.id), []);
    assert.ok(apps.asks.some((q) => q.type === 'grant' && q.userId === x.id && q.reason === 'new'));
    // 방 열쇠를 바꿔야 한다고 표시해도 새 번호가 하늘용으로 잠기지 않음
    w.srv.db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(room);
    for (let i = 0; i < 4; i += 1) await apps.syncAll();
    await say(apps, room, a, '3번 열쇠의 글');
    assert.equal(version(w, room).v, 3);
    assert.deepEqual(rowsOf(w, room, x.id), []);
    assert.deepEqual(await view(apps, room, x), ['[waiting]', '[waiting]', '[waiting]']);
  } finally { await w.stop(); }
});

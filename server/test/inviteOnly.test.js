// 초대 전용 방·구성원이 없는 방 지우기·방 열쇠 구조 통일(docs/features.md "여러 사람이 함께 쓸 때", docs/e2ee-design.md 2·4절).
//   · 방은 초대받은 사람만 들어옵니다. 스스로 들어가기(join)와 구성원이 아닌 방 읽기는 delivery·flow·fixes 시험에서 봅니다.
//   · 모두 나가서 구성원이 0명이 된, 보관되지 않은 방(예전에 남은 공개 방)은 서버를 켤 때 한 번 지웁니다(ROOM_PURGE_EMPTY=0 으로 끔).
//     보관된 방(공간에서 빠져 혼자 있던 방), 1:1 대화, 구성원이 있는 방은 지우지 않습니다. 구성원이 있는 방의 글·첨부·판정은 어떤 길로도 지워지지 않습니다.
//   · 공개 방 구조(방 열쇠를 공간 열쇠로 잠금)는 없습니다. 예전에 공개로 만든 방은 서버를 켤 때 초대 전용으로 바뀌고 "열쇠를 바꿔야 함"이 되어,
//     구성원의 앱이 구성원마다 잠근 새 열쇠를 만듭니다. 그 뒤로는 방에서 나간 사람이 가진 어떤 열쇠로도 새 글을 풀 수 없습니다(실제 암호 연산으로 확인).
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { appClient, e2ee, fileTransport, PROTO, ACK } from './support/client.js';
import { KeyVault as OldAppVault } from './support/keys-old-app.mjs';
import { configFromEnv, createRoomServer } from '../src/server.js';

const CHAT = 'msg.chat';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const activeWorlds = new Set();
afterEach(async () => {
  for (const w of activeWorlds) await w.stop();
});

// 서버 하나를 띄우고(같은 폴더로 다시 띄울 수 있음), 그 서버에 붙는 앱 흉내를 만듭니다.
async function world(prefix = 'ohabout-invite-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const w = { dir, srv: null, base: '', failKeys: 0, failed: 0 };
  w.raw = async (method, path, body, token) => {
    // 방 열쇠 올리기를 일부러 실패시킵니다(끊김 흉내): failKeys 번까지 500.
    if (method === 'POST' && /^\/api\/rooms\/\d+\/keys$/.test(path) && w.failKeys > 0) { w.failKeys -= 1; w.failed += 1; return { status: 500, error: { code: 'test_failure', message: '일부러 낸 실패' } }; }
    const res = await fetch(w.base + path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, 'X-Room-Ack': ACK, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    assert.ok(text, `${method} ${path} 응답 본문이 비었어요 (HTTP ${res.status})`);
    return { status: res.status, ...JSON.parse(text) };
  };
  w.start = async (options = {}) => {
    w.srv = createRoomServer({ dbPath: join(dir, 'rooms.db'), rateLimit: false, backupDir: '', ...options });
    await new Promise((r) => w.srv.server.listen(0, '127.0.0.1', r));
    w.base = `http://127.0.0.1:${w.srv.server.address().port}`;
    return w.srv;
  };
  const close = async () => {
    if (w.srv?.server.listening) await w.srv.close();
    if (w.srv?.db.isOpen) w.srv.db.close();
  };
  w.restart = async (options = {}) => { await close(); return w.start(options); };
  // 앱 흉내: 전환 뒤 먼저 새 열쇠를 만든 앱은 다른 구성원에게 그 방의 열쇠를 건넨 적이 없어(공간 열쇠로 잠긴 줄뿐, 서명해 건넨 줄 없음)
  // 그 구성원의 열쇠 요청을 화면에 묻습니다. 여기서는 사람이 확인해 건네준 것으로 둡니다(묻는지 자체는 history.test.js·app/test/trust.test.mjs 에서 봄).
  w.app = (options = {}) => appClient(w.raw, { files: fileTransport(() => w.base), approve: 'grant', ...options });
  w.stop = async () => { await close(); rmSync(dir, { recursive: true, force: true }); activeWorlds.delete(w); };
  w.count = (sql, ...args) => w.srv.db.prepare(`SELECT COUNT(*) AS n FROM ${sql}`).get(...args).n;
  activeWorlds.add(w);
  await w.start();
  return w;
}
const PASSWORD = 'password-test-1';
// 사람들을 가입시키고 로그인합니다(첫 사람이 서버 관리자). 돌려주는 값: { a: { id, token }, … }
async function signUp(w, call, names) {
  const P = {};
  let orgKey = null;
  for (const [key, name] of names) {
    await call('POST', '/api/signup', { email: `${key}@example.com`, name, password: PASSWORD });
    const first = Object.values(P)[0];
    if (first) {
      const id = (await call('GET', '/api/admin/users', null, first.token)).users.find((u) => u.email === `${key}@example.com`).id;
      if (!orgKey) {
        await call('POST', `/api/admin/users/${id}`, { status: 'active', orgAdmin: true }, first.token);
        orgKey = key;
      } else {
        const approved = await w.raw('PATCH', `/api/org/users/${id}`, { status: 'active' }, P[orgKey].token);
        assert.equal(approved.status, 200, JSON.stringify(approved));
      }
    }
    const out = await call('POST', '/api/login', { email: `${key}@example.com`, password: PASSWORD });
    P[key] = { id: out.user.id, token: out.token };
  }
  await call.syncAll();
  return P;
}
const logIn = async (call, key) => {
  const out = await call('POST', '/api/login', { email: `${key}@example.com`, password: PASSWORD });
  assert.equal(out.status, 200, `로그인 실패 · ${out.error?.code || '오류 코드 없음'}`);
  assert.ok(Number.isInteger(out.user?.id), '로그인 성공 응답에 사용자 번호가 있어야 합니다.');
  return { id: out.user.id, token: out.token };
};
const say = async (call, room, who, body) => {
  const out = await call('POST', `/api/rooms/${room}/messages`, { body }, who.token);
  assert.equal(out.status, 200, JSON.stringify(out.error));
  return out.messages[0];
};
const texts = async (call, room, who) => (await call('GET', `/api/rooms/${room}`, null, who.token)).messages.filter((m) => m.kind === 'chat').map((m) => m.body);
const stored = (w, id) => w.srv.db.prepare('SELECT body, key_version AS keyVersion FROM messages WHERE id = ?').get(id);
const roomState = (w, room) => w.srv.db.prepare('SELECT visibility, key_stale AS stale, key_version AS version FROM rooms WHERE id = ?').get(room);
const keyRows = (w, room) => w.srv.db.prepare('SELECT version, user_id AS userId, space_key_version AS spaceKeyVersion, wrapped, created_by AS by FROM room_keys WHERE room_id = ? ORDER BY version, user_id').all(room);
const tryOpen = (fn) => { try { return fn(); } catch { return null; } };

// 예전 서버가 남긴 "공개 방"의 모양으로 되돌립니다: 방 열쇠(1번)는 공간 열쇠로 잠근 줄 하나(받는 사람 0)뿐이고, 구성원마다의 줄은 없으며, visibility 는 'public'.
// 잠그는 값과 서명은 예전 앱이 하던 것과 같은 암호 연산으로 만듭니다(spaceKey 를 주면 그 열쇠로 잠급니다: 아무도 모르는 공간 열쇠로 잠긴 줄을 만들 때).
function makeLegacyPublic(w, call, room, by, { spaceKey = null } = {}) {
  const vault = call.keys(by.token);
  const { space_id: spaceId } = w.srv.db.prepare('SELECT space_id FROM rooms WHERE id = ?').get(room);
  const roomKey = vault.roomKeys.get(room).get(1);
  const spaceKeyVersion = Math.max(...vault.spaceKeys.get(spaceId).keys());
  const wrapped = e2ee.wrapKey(roomKey, spaceKey || vault.spaceKeys.get(spaceId).get(spaceKeyVersion), e2ee.keyContext.roomBySpace(room, 1, spaceId, spaceKeyVersion));
  const sig = e2ee.sign(call.vault(by.token).signKey, e2ee.grantMessage.shared({ roomId: room, version: 1, spaceId, spaceKeyVersion, by: by.id, prev: 0, proof: '', wrapped }));
  assert.equal(roomState(w, room).version, 1);
  w.srv.db.prepare('DELETE FROM room_keys WHERE room_id = ?').run(room);
  w.srv.db.prepare("INSERT INTO room_keys (room_id, version, user_id, space_key_version, wrapped, created_by, sig, prev, proof, created_at) VALUES (?, 1, 0, ?, ?, ?, ?, 0, '', ?)").run(room, spaceKeyVersion, wrapped, by.id, sig, new Date().toISOString());
  w.srv.db.prepare("UPDATE rooms SET visibility = 'public', key_stale = 0 WHERE id = ?").run(room);
  return { spaceId, spaceKeyVersion, roomKey: Buffer.from(roomKey) };
}
// 세 사람(가온·나래·다솜)이 있는 옛 공개 방을 만들고, 새 서버로 다시 띄웁니다. 돌려주는 값의 P 는 다시 띄우기 전의 로그인(토큰은 그대로 유효).
async function legacyWorld(names = [['a', '가온'], ['b', '나래'], ['c', '다솜']]) {
  const w = await world();
  const call = w.app();
  const P = await signUp(w, call, names);
  const [first, ...rest] = Object.values(P);
  const room = (await call('POST', '/api/rooms', { title: '옛 공개 방', ai: 'none', invite: rest.map((p) => ({ userId: p.id })) }, first.token)).room.id;
  await call.syncAll();
  const old = await say(call, room, first, '전환 전의 글');
  const legacy = makeLegacyPublic(w, call, room, first);
  await w.restart();
  return { w, P, room, old, legacy };
}

test('옛 공개 방: 서버를 켜면 초대 전용으로 바뀌고, 구성원의 앱이 구성원마다 잠근 새 열쇠를 만들기 전에는 옛 열쇠로 쓴 새 글을 받지 않음', async () => {
  const { w, P, room, legacy } = await legacyWorld();
  try {
    // 켜진 직후: 초대 전용 + "열쇠를 바꿔야 함". 공간 열쇠로 잠긴 지난 줄은 읽는 데 쓰도록 그대로
    assert.deepEqual({ ...roomState(w, room) }, { visibility: 'private', stale: 1, version: 1 });
    assert.deepEqual(keyRows(w, room).map((k) => [k.version, k.userId]), [[1, 0]]);
    // 아직 전환되지 않은 방에 옛 열쇠(공간 구성원이면 누구나 풀 수 있는 1번)로 잠근 글은 받지 않음(옛 앱·새 앱 모두 같은 거절: 열쇠를 바꾼 뒤 다시 보냄)
    const body = e2ee.encryptText(legacy.roomKey, JSON.stringify({ text: '옛 열쇠로 쓴 글' }), { roomId: room, kind: CHAT, keyVersion: 1 });
    const refused = await w.raw('POST', `/api/rooms/${room}/messages`, { body, keyVersion: 1 }, P.a.token);
    assert.deepEqual([refused.status, refused.error.code], [409, 'key_stale']);
    // 다시 켜도 한 번 바뀐 방은 그대로(되풀이해 "바꿔야 함"으로 만들지 않음)
    const call = w.app();
    const a = await logIn(call, 'a'); // 가온의 앱이 접속 → 구성원마다 잠근 새 열쇠(2번)를 만듦
    assert.deepEqual({ ...roomState(w, room) }, { visibility: 'private', stale: 0, version: 2 });
    await w.restart();
    assert.deepEqual({ ...roomState(w, room) }, { visibility: 'private', stale: 0, version: 2 });
    // 새 열쇠는 구성원마다의 줄뿐(공간 열쇠로 잠근 줄은 1번에만)
    assert.ok(keyRows(w, room).filter((k) => k.version === 2).every((k) => k.userId > 0 && k.spaceKeyVersion === null));
    assert.ok(keyRows(w, room).some((k) => k.version === 2 && k.userId === a.id));
  } finally { await w.stop(); }
});

test('나간 사람의 열쇠: 옛 공개 방에서 한 사람이 나간 뒤 남은 사람이 쓴 글은, 나간 사람이 가진 모든 열쇠(공간 열쇠 포함)와 서버의 모든 열쇠 줄로도 풀리지 않음', async () => {
  const { w, room, old } = await legacyWorld();
  try {
    const call = w.app();
    // 세 사람의 앱이 접속: 한 앱이 새 열쇠(2번)를 만들고 나머지는 열쇠 요청으로 받음.
    // 새 열쇠를 만든 앱은 그 두 사람에게 이 방의 열쇠를 건넨 적이 없으므로(서명해 건넨 줄이 없음) 화면에 묻고, 사람이 확인해 건넴
    const c = await logIn(call, 'c');
    const a = await logIn(call, 'a');
    const b = await logIn(call, 'b');
    await call.syncAll();
    assert.ok(call.asks.length >= 1 && call.asks.every((x) => x.type === 'grant' && x.reason === 'new' && x.kind === 'room' && x.targetId === room), JSON.stringify(call.asks.map((x) => [x.type, x.reason])));
    assert.equal(roomState(w, room).version, 2);
    // 전환 전의 글은 세 사람 모두 그대로 읽음(공간 열쇠로 잠긴 1번 줄을 읽기 전용으로 씀)
    for (const who of [a, b, c]) assert.deepEqual(await texts(call, room, who), ['전환 전의 글']);
    const before = await say(call, room, a, '다솜이 나가기 전의 글');
    for (const who of [b, c]) assert.deepEqual(await texts(call, room, who), ['전환 전의 글', '다솜이 나가기 전의 글']);
    assert.equal(stored(w, before.id).keyVersion, 2);

    // 다솜이 가진 모든 열쇠를 모아 둠(나가도 버리지 않고 몰래 가지고 있다고 봄): 개인 열쇠, 모든 공간 열쇠, 이 방의 모든 방 열쇠
    const vaultC = call.keys(c.token);
    const mine = {
      privateKey: Buffer.from(call.vault(c.token).privateKey),
      spaceKeys: [...vaultC.spaceKeys].flatMap(([spaceId, keys]) => [...keys].map(([version, key]) => ({ spaceId, version, key: Buffer.from(key) }))),
      roomKeys: [...vaultC.roomKeys.get(room)].map(([version, key]) => ({ version, key: Buffer.from(key) })),
    };
    assert.deepEqual(mine.roomKeys.map((k) => k.version), [1, 2]);
    assert.ok(mine.spaceKeys.length >= 1);

    // 다솜이 나감 → 남은 사람이 새 글을 씀(앱이 "열쇠가 바뀌었어요"를 받고 새 열쇠로 다시 잠가 보냄)
    assert.equal((await call('POST', `/api/rooms/${room}/leave`, {}, c.token)).ok, true);
    assert.deepEqual([roomState(w, room).stale, w.count('room_keys WHERE room_id = ? AND user_id = ?', room, c.id)], [1, 0]); // 나간 사람 몫의 열쇠 줄은 서버에서 지움
    const after = await say(call, room, a, '다솜이 나간 뒤의 글');
    await call.syncAll();
    const sealed = stored(w, after.id);
    assert.equal(sealed.keyVersion, 3);
    assert.ok(!sealed.body.includes('나간 뒤'));
    const about = { roomId: room, kind: CHAT, keyVersion: 3 };
    // 남은 사람(나래)은 자기 열쇠로 풂: 풀기 시도가 실제로 되는 연산임을 확인
    assert.deepEqual(await texts(call, room, b), ['전환 전의 글', '다솜이 나가기 전의 글', '다솜이 나간 뒤의 글']);
    assert.match(e2ee.decryptText(call.keys(b.token).roomKeys.get(room).get(3), sealed.body, about), /다솜이 나간 뒤의 글/);
    // 견줌: 나가기 전의 글은 다솜이 가진 2번 열쇠로 풀림
    assert.match(e2ee.decryptText(mine.roomKeys.find((k) => k.version === 2).key, stored(w, before.id).body, { roomId: room, kind: CHAT, keyVersion: 2 }), /나가기 전의 글/);

    // (1) 다솜이 가진 열쇠를 그대로 글에 대 봄: 방 열쇠·공간 열쇠·개인 열쇠 어느 것으로도, 어느 번호라고 우겨도 풀리지 않음
    const held = [...mine.roomKeys.map((k) => k.key), ...mine.spaceKeys.map((k) => k.key), mine.privateKey];
    for (const key of held) for (const keyVersion of [1, 2, 3]) assert.equal(tryOpen(() => e2ee.decryptText(key, sealed.body, { roomId: room, kind: CHAT, keyVersion })), null);
    // (2) 서버 DB 의 이 방 열쇠 줄을 모두 손에 넣었다고 봄: 다솜의 개인 열쇠와 모든 공간 열쇠로 풀어 봄 → 풀리는 것은 1번(공간 열쇠로 잠긴 옛 줄)뿐이고 3번은 하나도 풀리지 않음
    const rows = keyRows(w, room);
    assert.ok(rows.some((k) => k.version === 3) && rows.every((k) => k.userId !== c.id));
    const opened = [];
    for (const row of rows) {
      const personal = tryOpen(() => e2ee.openKey(row.wrapped, mine.privateKey, e2ee.keyContext.room(room, row.version)));
      if (personal) opened.push({ version: row.version, key: personal });
      for (const sk of mine.spaceKeys) {
        for (const spaceKeyVersion of new Set([sk.version, row.spaceKeyVersion || sk.version])) {
          const viaSpace = tryOpen(() => e2ee.unwrapKey(row.wrapped, sk.key, e2ee.keyContext.roomBySpace(room, row.version, sk.spaceId, spaceKeyVersion)));
          if (viaSpace) opened.push({ version: row.version, key: viaSpace });
        }
      }
    }
    assert.deepEqual([...new Set(opened.map((k) => k.version))], [1]);
    for (const k of opened) assert.equal(tryOpen(() => e2ee.decryptText(k.key, sealed.body, about)), null);
    // (3) 서버에 물어도 받을 길이 없음: 열쇠 목록·받을 사람 목록·열쇠 요청·방·전달 대기 글
    const listed = await w.raw('GET', '/api/keys', null, c.token);
    assert.equal(listed.rooms.some((r) => r.roomId === room), false);
    assert.ok(!JSON.stringify(listed).includes(rows.find((k) => k.version === 3).wrapped));
    assert.equal((await w.raw('GET', `/api/rooms/${room}/keys/members`, null, c.token)).status, 404);
    assert.deepEqual([(await w.raw('POST', '/api/keys/requests', { kind: 'room', targetId: room }, c.token)).status, w.count("key_requests WHERE kind = 'room' AND target_id = ?", room)], [404, 0]);
    assert.equal((await w.raw('GET', `/api/rooms/${room}`, null, c.token)).error.code, 'no_room');
    assert.equal((await w.raw('GET', '/api/delivery?after=0', null, c.token)).messages.some((m) => m.id === after.id), false);
    // 다솜의 앱도 더는 이 방의 열쇠를 들고 있지 않음(다시 맞추면 메모리에서 지움)
    await vaultC.sync();
    assert.equal(vaultC.roomKeys.has(room), false);
    // 전환 전의 글(1번)은 나가기 전에 이미 읽은 글이라 대상이 아님: 서버에 남아 있는 동안은 옛 열쇠로 잠겨 있음(문서에 적은 한계)
    assert.equal(stored(w, old.id).keyVersion, 1);
  } finally { await w.stop(); }
});

test('전환 경쟁: 두 구성원의 앱이 동시에 접속해도 새 열쇠는 한 번만 만들어지고, 진 쪽은 그 열쇠를 받아 읽고 씀', async () => {
  const { w, room } = await legacyWorld([['a', '가온'], ['b', '나래']]);
  try {
    const call = w.app();
    const [a, b] = await Promise.all([logIn(call, 'a'), logIn(call, 'b')]); // 두 앱이 같은 때에 열쇠를 맞춤
    await call.syncAll();
    assert.deepEqual({ ...roomState(w, room) }, { visibility: 'private', stale: 0, version: 2 });
    const made = keyRows(w, room).filter((k) => k.version === 2);
    assert.equal(new Set(made.map((k) => k.by)).size <= 2, true);
    assert.deepEqual(made.map((k) => k.userId).sort(), [a.id, b.id].sort());
    // 두 앱이 가진 2번 열쇠가 같은 값(둘이 서로 다른 열쇠를 만들어 갈라지지 않음)
    assert.deepEqual(call.keys(a.token).roomKeys.get(room).get(2), call.keys(b.token).roomKeys.get(room).get(2));
    // 진 쪽이 받은 거절은 "다른 앱이 먼저 했어요"뿐(그 밖의 문제 없음)
    assert.deepEqual(call.problems.filter((e) => !['key_conflict', 'key_current'].includes(e?.code)), []);
    await say(call, room, a, '가온의 새 글');
    await say(call, room, b, '나래의 새 글');
    for (const who of [a, b]) assert.deepEqual(await texts(call, room, who), ['전환 전의 글', '가온의 새 글', '나래의 새 글']);
    assert.equal(roomState(w, room).version, 2);
  } finally { await w.stop(); }
});

test('전환 실패 뒤 다시: 새 열쇠 올리기가 끊겨도 방은 "바꿔야 함"으로 남고, 다음에 글을 보낼 때 다시 해서 글을 잃지 않음', async () => {
  const { w, room } = await legacyWorld([['a', '가온'], ['b', '나래']]);
  try {
    const call = w.app();
    w.failKeys = 1; // 처음 한 번의 열쇠 올리기가 실패
    const a = await logIn(call, 'a');
    assert.equal(w.failed, 1);
    assert.deepEqual({ ...roomState(w, room) }, { visibility: 'private', stale: 1, version: 1 }); // 반쯤 된 상태가 남지 않음
    assert.equal(call.problems.some((e) => e?.code === 'test_failure'), true);
    // 글을 보내면 앱이 열쇠를 다시 맞춰 새 열쇠를 만든 뒤 그 열쇠로 잠가 보냄
    const m = await say(call, room, a, '다시 해서 보낸 글');
    assert.equal(stored(w, m.id).keyVersion, 2);
    assert.equal(roomState(w, room).stale, 0);
    const b = await logIn(call, 'b');
    await call.syncAll();
    assert.deepEqual(await texts(call, room, b), ['전환 전의 글', '다시 해서 보낸 글']);
  } finally { await w.stop(); }
});

test('옛 앱과 섞여 있을 때: 업데이트하지 않은 앱이 먼저 접속해도(또는 나중에 접속해도) 전환된 방을 그대로 읽고 씀', async () => {
  for (const first of ['옛 앱', '새 앱']) {
    const { w, room } = await legacyWorld([['a', '가온'], ['b', '나래']]);
    try {
      const oldApp = w.app({ Vault: OldAppVault }); // 가온: 업데이트하지 않은 앱(공개 방 구조를 아는 옛 열쇠 코드)
      const newApp = w.app(); // 나래: 새 앱
      const sync = async () => { for (let i = 0; i < 2; i += 1) { await oldApp.syncAll(); await newApp.syncAll(); } };
      let a;
      let b;
      if (first === '옛 앱') { a = await logIn(oldApp, 'a'); b = await logIn(newApp, 'b'); } else { b = await logIn(newApp, 'b'); a = await logIn(oldApp, 'a'); }
      await sync();
      // 먼저 접속한 앱이 새 열쇠를 만듦: 옛 앱이어도 서버가 초대 전용 방이라고 알려 주므로 구성원마다 잠근 열쇠를 올림(공간 열쇠로 잠근 줄을 새로 만들지 않음)
      const made = keyRows(w, room).filter((k) => k.version === 2);
      assert.deepEqual([...new Set(made.map((k) => k.by))], [first === '옛 앱' ? a.id : b.id], first);
      assert.deepEqual([made.map((k) => k.userId).sort(), made.every((k) => k.spaceKeyVersion === null)], [[a.id, b.id].sort(), true], first);
      await say(oldApp, room, a, '옛 앱이 쓴 글');
      await say(newApp, room, b, '새 앱이 쓴 글');
      assert.deepEqual(await texts(oldApp, room, a), ['전환 전의 글', '옛 앱이 쓴 글', '새 앱이 쓴 글'], first);
      assert.deepEqual(await texts(newApp, room, b), ['전환 전의 글', '옛 앱이 쓴 글', '새 앱이 쓴 글'], first);
      assert.deepEqual([...oldApp.problems, ...newApp.problems].filter((e) => !['key_conflict', 'key_current'].includes(e?.code)), [], first);
      // 옛 앱이 공개로 방을 만들어도 초대 전용 방이 되고, 초대한 사람과 구성원마다 잠근 열쇠로 읽고 씀
      const made2 = await oldApp('POST', '/api/rooms', { title: '옛 앱이 만든 공개 방', visibility: 'public', ai: 'none', invite: [{ userId: b.id }] }, a.token);
      assert.equal(made2.room.visibility, 'private');
      await sync();
      await say(oldApp, made2.room.id, a, '옛 앱의 새 방 글');
      assert.deepEqual(await texts(newApp, made2.room.id, b), ['옛 앱의 새 방 글'], first);
      assert.ok(keyRows(w, made2.room.id).every((k) => k.userId > 0));
      // 옛 앱이 부르던 것들: 둘러보기에 쓰던 방 목록에는 내 방만, 스스로 들어가기는 안내와 함께 거절, 공개로 바꾸기도 거절, 구성원 없는 방 목록은 빈 목록
      const lonely = (await newApp('POST', '/api/rooms', { title: '나래만 있는 방', ai: 'none' }, b.token)).room.id;
      assert.equal((await w.raw('GET', '/api/rooms', null, a.token)).rooms.some((r) => r.id === lonely || r.joined === false), false);
      const self = await w.raw('POST', `/api/rooms/${lonely}/join`, { ai: 'none' }, a.token);
      assert.deepEqual([self.status, self.error.code, self.error.message], [403, 'invite_only', '초대받은 사람만 들어올 수 있어요.']);
      assert.equal((await w.raw('PATCH', `/api/rooms/${room}`, { visibility: 'public' }, a.token)).error.code, 'invite_only');
      assert.deepEqual((await w.raw('GET', `/api/spaces/${w.srv.db.prepare('SELECT space_id FROM rooms WHERE id = ?').get(room).space_id}/orphan-rooms`, null, a.token)).rooms, []);
    } finally { await w.stop(); }
  }
});

test('혼자 있는 옛 공개 방에서 공간 열쇠로 잠긴 줄을 풀 수 없으면: 건네줄 사람이 없으므로 내 앱이 새 열쇠를 만들어 계속 씀', async () => {
  const w = await world();
  try {
    const call = w.app();
    const P = await signUp(w, call, [['a', '가온'], ['b', '나래']]);
    const solo = (await call('POST', '/api/rooms', { title: '혼자 쓰던 공개 방', ai: 'none' }, P.a.token)).room.id;
    const pair = (await call('POST', '/api/rooms', { title: '둘이 쓰던 공개 방', ai: 'none', invite: [{ userId: P.b.id }] }, P.a.token)).room.id;
    await call.syncAll();
    // 아무도 갖고 있지 않은 공간 열쇠로 잠긴 줄(예전 공간 열쇠를 모두 잃은 경우)
    for (const room of [solo, pair]) makeLegacyPublic(w, call, room, P.a, { spaceKey: e2ee.newKey() });
    await w.restart();
    // 혼자 있는 방: 다른 사람 몫의 줄이 없는 것으로 봄 → 내 앱이 새 열쇠를 만듦. 다른 구성원이 있는 방: 그 사람이 풀 수 있을지 모르므로 맡김
    assert.equal((await w.raw('GET', `/api/rooms/${solo}/keys/members`, null, P.a.token)).heldByOthers, false);
    assert.equal((await w.raw('GET', `/api/rooms/${pair}/keys/members`, null, P.a.token)).heldByOthers, true);
    const fresh = w.app();
    const a = await logIn(fresh, 'a');
    assert.deepEqual({ ...roomState(w, solo) }, { visibility: 'private', stale: 0, version: 2 });
    await say(fresh, solo, a, '새 열쇠로 이어 쓴 글');
    assert.deepEqual(await texts(fresh, solo, a), ['새 열쇠로 이어 쓴 글']);
  } finally { await w.stop(); }
});

test('서버를 켤 때의 정리: 모두 나가 구성원이 없는 보관되지 않은 방만 방·글·열쇠·첨부까지 지우고 감사 기록에 방 번호·공간만 남김. 보관된 방·1:1 대화·구성원이 있는 방은 그대로. ROOM_PURGE_EMPTY=0 이면 지우지 않음', async () => {
  const w = await world('ohabout-purge-');
  const lines = [];
  const log = console.log;
  try {
    const call = w.app();
    const P = await signUp(w, call, [['a', '가온'], ['b', '나래'], ['c', '다솜']]);
    const mk = async (title, extra = {}) => (await call('POST', '/api/rooms', { title, ai: 'none', ...extra }, P.a.token)).room.id;
    const empty = await mk('비밀 제목: 아무도 없는 옛 공개 방');
    const orphan = await mk('비밀 제목: 보관된 채 남은 방');
    const kept = await mk('구성원이 있는 방', { invite: [{ userId: P.b.id }] });
    const dm = (await call('POST', '/api/dm', { userId: P.b.id }, P.a.token)).room.id;
    const emptyDm = (await call('POST', '/api/dm', { userId: P.c.id }, P.a.token)).room.id;
    assert.notEqual(dm, emptyDm);
    await call.syncAll();
    const file = await call.content(P.a.token).uploadFile(empty, Buffer.from('지워질 첨부'), { name: 'a.txt', mime: 'text/plain' });
    await call('POST', `/api/rooms/${empty}/messages`, { body: '지워질 글 1', files: [file.id] }, P.a.token);
    for (const [room, body] of [[empty, '지워질 글 2'], [orphan, '보관된 방의 글'], [kept, '남는 글'], [dm, '남는 1:1 글'], [emptyDm, '구성원 줄이 없는 1:1 글']]) await say(call, room, P.a, body);
    const filesDir = join(w.dir, 'files', String(empty));
    assert.ok(existsSync(filesDir) && readdirSync(filesDir).length === 1);
    // 예전 서버가 남긴 모양: 모두 나가 구성원이 0명인 공개 방, 혼자 있던 사람이 공간에서 빠져 보관된 방, (있을 수 없지만) 구성원 줄이 없는 1:1 대화
    w.srv.db.prepare('DELETE FROM members WHERE room_id IN (?, ?, ?)').run(empty, orphan, emptyDm);
    w.srv.db.prepare("UPDATE rooms SET visibility = 'public' WHERE id = ?").run(empty);
    w.srv.db.prepare('UPDATE rooms SET archived = 1 WHERE id = ?').run(orphan);
    const messages = w.count('messages WHERE room_id = ?', empty);
    assert.ok(messages >= 2);
    const total = () => [w.count('users'), w.count('rooms'), w.count('messages')];
    const before = total();
    // 배포 스크립트가 세는 값(deploy.sh 의 COUNT_JS): 정리로 방·글이 줄어도 줄지 않은 것으로 나와야 배포가 되돌려지지 않음
    const countJs = /^COUNT_JS="(.*)"$/m.exec(readFileSync(new URL('../deploy.sh', import.meta.url), 'utf8'))[1];
    const deployCount = () => execFileSync(process.execPath, ['--no-warnings', '-e', countJs], { env: { ...process.env, ROOM_DB: join(w.dir, 'rooms.db') }, encoding: 'utf8' }).trim();
    const countedBefore = deployCount();
    assert.equal(countedBefore, before.join(' '));
    // 배포 스크립트가 배포 전후에 세는 값(PURGE_JS): 정리 대상 방·그 글 수·공개 방 수·지운 방 누계·정리 켜짐
    const purgeJs = /^PURGE_JS="(.*)"$/m.exec(readFileSync(new URL('../deploy.sh', import.meta.url), 'utf8'))[1];
    const deployPurge = (ROOM_PURGE_EMPTY = '') => execFileSync(process.execPath, ['--no-warnings', '-e', purgeJs], { env: { ...process.env, ROOM_PURGE_EMPTY, ROOM_DB: join(w.dir, 'rooms.db') }, encoding: 'utf8' }).trim();
    assert.equal(deployPurge(), `1 ${messages} 1 0 1`);
    const audits = () => w.srv.db.prepare("SELECT actor_id, actor_name, space_id, detail FROM audit WHERE action = 'room.purge_empty' ORDER BY id").all().map((r) => ({ ...r }));

    // 끄기 변수: 그대로 둠(방·글 줄·첨부 폴더·감사 기록·지운 방 누계 모두)
    await w.restart({ purgeEmptyRooms: false });
    assert.deepEqual(total(), before);
    assert.equal(w.count('rooms WHERE id = ?', empty), 1);
    assert.equal(existsSync(filesDir), true);
    assert.deepEqual(audits(), []);
    assert.equal(deployPurge('0'), `1 ${messages} 0 0 0`); // 옛 공개 방은 켤 때 초대 전용으로 바뀜(전환 대상 0), 지운 방 누계는 그대로

    // 기본값: 켤 때 한 번 지움. 서버 기록에는 개수와 글 수 합계만(방 번호·제목 없음)
    console.log = (line) => lines.push(String(line));
    await w.restart();
    console.log = log;
    for (const table of ['rooms WHERE id = ?', 'messages WHERE room_id = ?', 'room_keys WHERE room_id = ?', 'files WHERE room_id = ?', 'room_prefs WHERE room_id = ?']) assert.equal(w.count(table, empty), 0, table);
    assert.equal(existsSync(filesDir), false);
    const logged = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((l) => l?.msg === 'empty_rooms_purged');
    assert.deepEqual(logged.map(({ level, rooms, messages: n, failed, ...rest }) => [level, rooms, n, failed, Object.keys(rest).sort()]), [['info', 1, messages, 0, ['msg', 't']]]);
    assert.ok(!lines.join('\n').includes('비밀 제목'));
    // 감사 기록: 행위자 없이(시스템) 방 번호와 공간만. 제목은 어디에도 남지 않음
    const spaceOf = w.srv.db.prepare('SELECT space_id FROM rooms WHERE id = ?').get(kept).space_id;
    assert.deepEqual(audits(), [{ actor_id: null, actor_name: '', space_id: spaceOf, detail: String(empty) }]);
    assert.equal(w.count("audit WHERE detail LIKE '%비밀 제목%' OR target_name LIKE '%비밀 제목%'"), 0);
    assert.equal(deployPurge(), '0 0 0 1 1'); // 지운 방 누계가 배포 전 대상 수(1)만큼 늘어남
    // 보관된 방은 구성원이 0명이어도 그대로(글과 열쇠 줄까지), 구성원이 있는 방과 1:1 대화(구성원 줄이 없는 것 포함)도 그대로
    assert.deepEqual([w.count('rooms WHERE id = ? AND archived = 1', orphan), w.count("messages WHERE room_id = ? AND kind = 'chat'", orphan), w.count('room_keys WHERE room_id = ?', orphan) > 0], [1, 1, true]);
    assert.equal(w.count('rooms WHERE id IN (?, ?, ?)', kept, dm, emptyDm), 3);
    assert.equal(w.count("messages WHERE room_id = ? AND kind = 'chat'", emptyDm), 1);
    assert.deepEqual(total(), [before[0], before[1] - 1, before[2] - messages]);
    assert.equal(deployCount(), countedBefore);
    const again = w.app();
    const a = await logIn(again, 'a');
    const shown = (await again('GET', '/api/admin/audit', null, a.token)).entries.filter((x) => x.action === 'room.purge_empty');
    assert.deepEqual(shown.map((x) => [x.actorId, x.detail, x.text]), [[null, String(empty), `서버를 켤 때 ‘${shown[0]?.spaceName}’ 워크스페이스의 구성원이 없는 채널(채널 번호 ${empty})을 정리했어요.`]]);
    assert.deepEqual(await texts(again, kept, a), ['남는 글']);
    assert.deepEqual(await texts(again, dm, a), ['남는 1:1 글']);
    // 보관된 0명 방은 만든 사람이 다시 열 수 있음(지워지지 않았으므로)
    const space = w.srv.db.prepare('SELECT space_id FROM rooms WHERE id = ?').get(orphan).space_id;
    assert.deepEqual((await again('GET', `/api/spaces/${space}/orphan-rooms`, null, a.token)).rooms.map((r) => r.id), [orphan]);
    // 다시 켜도 더 지울 것이 없음
    await w.restart();
    assert.deepEqual(total(), [before[0], before[1] - 1, before[2] - messages]);
    assert.equal(audits().length, 1);
  } finally {
    console.log = log;
    await w.stop();
  }
});

test('구성원이 있는 옛 공개 방: 열쇠 전환·켤 때의 정리·배포의 건수 확인을 거쳐도 글·첨부·판정이 그대로이고 기존 구성원이 모두 읽음', async () => {
  const w = await world('ohabout-keep-');
  try {
    const call = w.app();
    const P = await signUp(w, call, [['a', '가온'], ['b', '나래']]);
    const room = (await call('POST', '/api/rooms', { title: '쓰고 있는 옛 공개 방', ai: 'none', invite: [{ userId: P.b.id }] }, P.a.token)).room.id;
    await call.syncAll();
    await call('POST', `/api/rooms/${room}/join`, { ai: 'claude', role: '백엔드' }, P.b.token);
    const file = await call.content(P.a.token).uploadFile(room, Buffer.from('남아야 하는 첨부'), { name: '기획.txt', mime: 'text/plain' });
    await call('POST', `/api/rooms/${room}/messages`, { body: '첨부가 있는 글', files: [file.id] }, P.a.token);
    const q = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'question', targetUserId: P.b.id, body: '배포해도 될까요?', meta: { needsDecision: true } }, P.a.token)).messages[0];
    const draft = await call('POST', `/api/rooms/${room}/messages`, { kind: 'ai_draft', asAi: true, parentId: q.id, body: '배포해도 돼요' }, P.b.token);
    const request = draft.messages.find((m) => m.kind === 'decision_request');
    assert.equal((await call('POST', `/api/rooms/${room}/decisions`, { requestId: request.id, outcome: 'approve', note: '진행하세요' }, P.b.token)).decision.outcome, 'approve');
    const TABLES = ['messages', 'files', 'decisions', 'members'];
    const rows = () => Object.fromEntries(TABLES.map((t) => [t, w.count(`${t} WHERE room_id = ?`, room)]));
    const bodies = () => w.srv.db.prepare('SELECT id, body, key_version FROM messages WHERE room_id = ? ORDER BY id').all(room).map((m) => [m.id, m.body, m.key_version]);
    const before = { rows: rows(), bodies: bodies() };
    assert.ok(before.rows.messages >= 4 && before.rows.files === 1 && before.rows.decisions >= 1 && before.rows.members === 2);
    const countJs = /^COUNT_JS="(.*)"$/m.exec(readFileSync(new URL('../deploy.sh', import.meta.url), 'utf8'))[1];
    const deployCount = () => execFileSync(process.execPath, ['--no-warnings', '-e', countJs], { env: { ...process.env, ROOM_DB: join(w.dir, 'rooms.db') }, encoding: 'utf8' }).trim();
    const counted = deployCount();
    const disk = join(w.dir, 'files', String(room));
    const onDisk = readdirSync(disk);

    // 예전 공개 방 모양으로 만든 뒤 새 서버로 켬(전환 + 켤 때의 정리)
    makeLegacyPublic(w, call, room, P.a);
    await w.restart();
    assert.deepEqual({ ...roomState(w, room) }, { visibility: 'private', stale: 1, version: 1 });
    assert.deepEqual(rows(), before.rows);
    assert.deepEqual(bodies(), before.bodies); // 잠긴 글 한 줄도 바뀌지 않음
    assert.deepEqual(readdirSync(disk), onDisk);
    assert.equal(deployCount(), counted); // 배포 스크립트의 "사람·방·글 수가 줄지 않았는지" 확인을 그대로 통과

    // 두 구성원의 앱이 접속해 새 열쇠로 바꾼 뒤에도, 전환 전의 글·첨부·판정을 둘 다 그대로 읽고 이어서 씀
    const app = w.app();
    const a = await logIn(app, 'a');
    const b = await logIn(app, 'b');
    await app.syncAll();
    assert.equal(roomState(w, room).version, 2);
    for (const who of [a, b]) {
      const snap = await app('GET', `/api/rooms/${room}`, null, who.token);
      assert.deepEqual(snap.messages.filter((m) => ['chat', 'question', 'ai_draft'].includes(m.kind)).map((m) => m.body), ['첨부가 있는 글', '배포해도 될까요?', '배포해도 돼요']);
      assert.deepEqual(snap.decisions.map((d) => [d.outcome, d.note]), [['approve', '진행하세요']]);
      assert.equal(snap.members.length, 2);
      assert.equal(Buffer.from((await app.content(who.token).downloadFile(room, file.id)).bytes).toString(), '남아야 하는 첨부');
    }
    await say(app, room, b, '전환 뒤에 이어 쓴 글');
    assert.equal((await texts(app, room, a)).at(-1), '전환 뒤에 이어 쓴 글');
    assert.deepEqual(bodies().slice(0, before.bodies.length), before.bodies);
    assert.deepEqual({ ...rows(), messages: before.rows.messages }, before.rows);
    // 한 번 더 켜도(다음 배포) 그대로
    await w.restart();
    assert.deepEqual(bodies().slice(0, before.bodies.length), before.bodies);
    assert.equal(deployCount().split(' ')[1], counted.split(' ')[1]);
  } finally { await w.stop(); }
});

test('ROOM_PURGE_EMPTY: 0·1 만 받고, 적지 않으면 켜짐', () => {
  const env = (extra) => ({ ROOM_DB: ':memory:', ...extra });
  assert.equal(configFromEnv(env({})).options.purgeEmptyRooms, true);
  assert.equal(configFromEnv(env({ ROOM_PURGE_EMPTY: '1' })).options.purgeEmptyRooms, true);
  assert.equal(configFromEnv(env({ ROOM_PURGE_EMPTY: '0' })).options.purgeEmptyRooms, false);
  assert.throws(() => configFromEnv(env({ ROOM_PURGE_EMPTY: 'no' })), /ROOM_PURGE_EMPTY/);
});

// 삭제 SQL 이 실패하게 만듭니다: 그 방의 rooms 줄을 지우려 하면 중단(트랜잭션 전체가 되돌려짐).
const blockDelete = (w, room) => w.srv.db.exec(`CREATE TRIGGER block_delete_${room} BEFORE DELETE ON rooms WHEN OLD.id = ${room} BEGIN SELECT RAISE(ABORT, 'blocked for test'); END`);
const unblockDelete = (w, room) => w.srv.db.exec(`DROP TRIGGER block_delete_${room}`);
// 첨부가 하나 붙은 글이 있는 방을 만듭니다.
async function roomWithFile(call, who, title) {
  const room = (await call('POST', '/api/rooms', { title, ai: 'none' }, who.token)).room.id;
  await call.syncAll();
  const file = await call.content(who.token).uploadFile(room, Buffer.from(`첨부: ${title}`), { name: 'a.txt', mime: 'text/plain' });
  assert.equal((await call('POST', `/api/rooms/${room}/messages`, { body: `글: ${title}`, files: [file.id] }, who.token)).status, 200);
  return room;
}
const captureLogs = () => {
  const lines = [];
  const saved = [console.log, console.error];
  console.log = (line) => lines.push(String(line));
  console.error = (line) => lines.push(String(line));
  return { lines, parsed: () => lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean), restore: () => { [console.log, console.error] = saved; } };
};

test('켤 때의 정리는 방마다 따로: 한 방의 삭제가 실패하면 그 방은 줄도 첨부도 그대로 남고(파일만 사라지지 않음), 다른 방은 그대로 지워짐', async () => {
  const w = await world('ohabout-purge-fail-');
  const logs = captureLogs();
  try {
    const call = w.app();
    const P = await signUp(w, call, [['a', '가온']]);
    const stuck = await roomWithFile(call, P.a, '비밀 제목: 삭제가 실패하는 방');
    const gone = await roomWithFile(call, P.a, '비밀 제목: 지워지는 방');
    const later = await roomWithFile(call, P.a, '비밀 제목: 뒤에 있는 방');
    w.srv.db.prepare('DELETE FROM members WHERE room_id IN (?, ?, ?)').run(stuck, gone, later);
    const dirOf = (room) => join(w.dir, 'files', String(room));
    const rowsOf = (room) => ['rooms WHERE id = ?', 'messages WHERE room_id = ?', 'files WHERE room_id = ?', 'room_keys WHERE room_id = ?'].map((t) => w.count(t, room));
    const before = rowsOf(stuck);
    const meta = () => Number(w.srv.db.prepare("SELECT value FROM meta WHERE key = 'deleted_rooms'").get()?.value || 0);
    blockDelete(w, stuck);

    const out = w.srv.purgeEmpty();
    assert.deepEqual([out.rooms, out.failed], [2, 1]);
    // 실패한 방: DB 가 되돌려졌고 첨부도 디스크에 그대로. 감사 기록·지운 방 누계에도 들어가지 않음
    assert.deepEqual(rowsOf(stuck), before);
    assert.equal(readdirSync(dirOf(stuck)).length, 1);
    // 다른 방(실패한 방의 앞뒤 차례): 줄과 첨부 모두 지워짐
    for (const room of [gone, later]) {
      assert.deepEqual(rowsOf(room), [0, 0, 0, 0]);
      assert.equal(existsSync(dirOf(room)), false);
    }
    assert.equal(meta(), 2);
    assert.deepEqual(w.srv.db.prepare("SELECT detail FROM audit WHERE action = 'room.purge_empty' ORDER BY id").all().map((r) => r.detail), [String(gone), String(later)]);
    // 기록: 실패는 방 번호·제목 없이, 합계에는 실패 수
    const failed = logs.parsed().filter((l) => l.msg === 'empty_room_purge_failed');
    assert.deepEqual(failed.map((l) => [l.level, Object.keys(l).sort()]), [['error', ['err', 'level', 'msg', 't']]]);
    assert.deepEqual(logs.parsed().filter((l) => l.msg === 'empty_rooms_purged').map(({ rooms, messages, failed: f }) => [rooms, messages > 0, f]), [[2, true, 1]]);
    assert.ok(!logs.lines.join('\n').includes('비밀 제목'));

    // 원인이 없어진 뒤 다시 켜면 남은 방도 지워짐
    unblockDelete(w, stuck);
    await w.restart();
    assert.deepEqual(rowsOf(stuck), [0, 0, 0, 0]);
    assert.equal(existsSync(dirOf(stuck)), false);
    assert.equal(meta(), 3);
  } finally {
    logs.restore();
    await w.stop();
  }
});

test('방 삭제(DELETE /api/rooms/:id): 삭제 SQL 이 실패하면 방·글·첨부가 모두 그대로이고, 커밋된 뒤에만 첨부를 지움. 첨부를 지우지 못해도 삭제는 성공으로 답하고 기록만 남김', async () => {
  const w = await world('ohabout-delete-fail-');
  const logs = captureLogs();
  const filesRoot = join(w.dir, 'files');
  try {
    const call = w.app();
    const P = await signUp(w, call, [['a', '가온']]);
    const room = await roomWithFile(call, P.a, '삭제가 실패하는 방');
    const dir = join(filesRoot, String(room));
    const rows = () => ['rooms WHERE id = ?', 'messages WHERE room_id = ?', 'files WHERE room_id = ?', 'members WHERE room_id = ?'].map((t) => w.count(t, room));
    const before = rows();
    const names = readdirSync(dir);
    assert.equal(names.length, 1);

    // (가) DB 삭제가 실패: 요청은 실패, 방과 글·첨부 줄·디스크의 첨부·감사 기록이 모두 그대로
    blockDelete(w, room);
    const refused = await w.raw('DELETE', `/api/rooms/${room}`, null, P.a.token);
    assert.ok(refused.status >= 500, JSON.stringify(refused));
    assert.deepEqual(rows(), before);
    assert.deepEqual(readdirSync(dir), names);
    assert.equal(w.count("audit WHERE action = 'room.delete'"), 0);
    assert.equal((await call('GET', `/api/rooms/${room}`, null, P.a.token)).status, 200);
    assert.equal(Buffer.from((await call.content(P.a.token).downloadFile(room, names[0])).bytes).toString(), '첨부: 삭제가 실패하는 방');
    unblockDelete(w, room);

    // (나) DB 삭제는 됐는데 첨부를 지우지 못함(폴더에 쓸 수 없음): 삭제는 성공으로 답하고 기록만 남김
    if (process.getuid?.() !== 0) {
      chmodSync(dir, 0o555);
      const ok = await w.raw('DELETE', `/api/rooms/${room}`, null, P.a.token);
      chmodSync(dir, 0o755);
      assert.deepEqual([ok.status, ok.deleted], [200, true]);
      assert.deepEqual(rows(), [0, 0, 0, 0]);
      assert.equal(w.count("audit WHERE action = 'room.delete'"), 1);
      assert.deepEqual(readdirSync(dir), names); // 지우지 못한 첨부는 남음
      const failed = logs.parsed().filter((l) => l.msg === 'room_files_remove_failed');
      assert.deepEqual(failed.map((l) => [l.level, l.failed > 0, Object.keys(l).sort()]), [['error', true, ['err', 'failed', 'level', 'msg', 't']]]);
    }

    // (다) 보통의 삭제: 커밋 뒤 첨부와 폴더가 지워짐
    const second = await roomWithFile(call, P.a, '지워지는 방');
    const dir2 = join(filesRoot, String(second));
    assert.equal(readdirSync(dir2).length, 1);
    assert.equal((await w.raw('DELETE', `/api/rooms/${second}`, null, P.a.token)).status, 200);
    assert.equal(existsSync(dir2), false);
    assert.equal(w.count('rooms WHERE id = ?', second), 0);
  } finally {
    logs.restore();
    for (const d of existsSync(filesRoot) ? readdirSync(filesRoot) : []) { try { chmodSync(join(filesRoot, d), 0o755); } catch {} }
    await w.stop();
  }
});

test('나가기가 아닌 길로 구성원이 0명이 되는 경우(계정 사용 중지·공간에서 빠짐)는 방을 지우지 않음: 혼자 있던 방은 보관된 채 남음', async () => {
  const w = await world();
  try {
    const call = w.app();
    const P = await signUp(w, call, [['a', '가온'], ['b', '나래']]);
    const space = (await call('POST', '/api/spaces', { name: '팀' }, P.b.token)).space.id;
    await call('POST', `/api/spaces/${space}/members`, { userId: P.a.id, isAdmin: true }, P.b.token);
    await call.syncAll();
    const solo = (await call('POST', '/api/rooms', { title: '나래 혼자 쓰는 방', ai: 'none', spaceId: space }, P.b.token)).room.id;
    const both = (await call('POST', '/api/rooms', { title: '둘이 쓰는 방', ai: 'none', spaceId: space, invite: [{ userId: P.a.id }] }, P.b.token)).room.id;
    await call.syncAll();
    await say(call, solo, P.b, '혼자 쓴 글');
    await say(call, both, P.b, '둘이 본 글');
    const kept = () => [w.count('rooms WHERE id = ?', solo), w.count("messages WHERE room_id = ? AND kind = 'chat'", solo), w.count('room_keys WHERE room_id = ?', solo) > 0];
    // 계정 사용 중지(되돌릴 수 있는 조치): 구성원 줄이 그대로라 0명이 되지 않음 → 방과 글이 남음(켤 때의 정리도 건드리지 않음)
    await call('POST', `/api/admin/users/${P.b.id}`, { status: 'disabled' }, P.a.token);
    await w.restart();
    assert.deepEqual([...kept(), w.count('members WHERE room_id = ?', solo)], [1, 1, true, 1]);
    await call('POST', `/api/admin/users/${P.b.id}`, { status: 'active' }, P.a.token);
    P.b = await logIn(call, 'b');
    // 공간에서 빠짐: 혼자 있던 방은 구성원 없이 보관된 채 남고(글·열쇠 줄 그대로), 다른 구성원이 있는 방은 그 사람만 빠짐. 켤 때의 정리도 보관된 방은 두고 감
    assert.equal((await call('DELETE', `/api/spaces/${space}/members/${P.b.id}`, null, P.a.token)).status, 200);
    assert.deepEqual([...kept(), w.count('members WHERE room_id = ?', solo), w.srv.db.prepare('SELECT archived FROM rooms WHERE id = ?').get(solo).archived], [1, 1, true, 0, 1]);
    assert.deepEqual([w.count('rooms WHERE id = ?', both), w.count('members WHERE room_id = ?', both), w.count('room_keys WHERE room_id = ? AND user_id = ?', both, P.b.id)], [1, 1, 0]);
    await w.restart();
    P.a = await logIn(call, 'a');
    assert.deepEqual(kept(), [1, 1, true]);
    assert.equal(w.srv.db.prepare("SELECT value FROM meta WHERE key = 'deleted_rooms'").get(), undefined);
    assert.deepEqual(await texts(call, both, P.a), ['둘이 본 글']);
  } finally { await w.stop(); }
});

test('한 번만 하는 채팅 자료 초기화(2026-11-17): 계정·로그인·전체 워크스페이스는 남기고 채널·메시지·첨부·팀 워크스페이스를 지우며, 다시 켜도 되풀이하지 않음', async () => {
  const w = await world();
  try {
    await w.restart({ resetChat: true });
    // 새로 만든 DB(계정 없음)는 표시만 남기고 지우지 않습니다.
    assert.equal(w.srv.db.prepare("SELECT value FROM meta WHERE key = 'reset_chat_20261117'").get().value, 'new_db');
    const call = w.app();
    const P = await signUp(w, call, [['a', '가온'], ['b', '나래']]);
    const room = (await call('POST', '/api/rooms', { title: '지울 채널', ai: 'none', invite: [{ userId: P.b.id }] }, P.a.token)).room.id;
    await call.syncAll();
    await say(call, room, P.a, '지워질 메시지');
    const team = (await call('POST', '/api/spaces', { name: '팀 워크스페이스' }, P.b.token));
    assert.equal(team.status, 200, JSON.stringify(team.error));
    const fileDir = join(w.dir, 'files', String(room));
    execFileSync('mkdir', ['-p', fileDir]);
    execFileSync('touch', [join(fileDir, 'x')]);
    const usersBefore = w.count('users');
    const sessionsBefore = w.count('sessions');
    // 운영 DB 처럼: 표시가 없는 채로 계정이 있는 DB 를 다시 엽니다.
    w.srv.db.prepare("DELETE FROM meta WHERE key = 'reset_chat_20261117'").run();
    await w.restart({ resetChat: true });
    for (const table of ['rooms', 'messages', 'members', 'room_keys', 'files', 'key_requests']) assert.equal(w.count(table), 0, table);
    assert.equal(w.count('users'), usersBefore);
    assert.equal(w.count('sessions'), sessionsBefore);
    assert.equal(w.count('spaces'), 1);
    assert.equal(w.count('spaces WHERE is_default = 1'), 1);
    assert.equal(w.count('space_members'), usersBefore);
    assert.equal(existsSync(fileDir), false);
    const meta = (k) => Number(w.srv.db.prepare('SELECT value FROM meta WHERE key = ?').get(k)?.value || 0);
    assert.equal(meta('reset_rooms'), 1);
    assert.ok(meta('reset_messages') >= 1);
    // 로그인한 채로 그대로 씁니다: 새 채널을 만들고 메시지를 보냄
    const fresh = w.app();
    const a = await logIn(fresh, 'a');
    const again = (await fresh('POST', '/api/rooms', { title: '새 채널', ai: 'none', invite: [{ userId: P.b.id }] }, a.token)).room.id;
    await fresh.syncAll();
    await say(fresh, again, a, '초기화 뒤 첫 메시지');
    assert.deepEqual(await texts(fresh, again, a), ['초기화 뒤 첫 메시지']);
    // 다시 켜도 되풀이하지 않습니다.
    await w.restart({ resetChat: true });
    assert.equal(w.count('rooms'), 1);
  } finally {
    await w.stop();
  }
});

test('채팅 자료 초기화는 ROOM_RESET_CHAT=20261117 일 때만 켜짐(시험·개발 DB 는 그대로)', () => {
  const env = (extra) => ({ ROOM_DB: ':memory:', ...extra });
  assert.equal(configFromEnv(env({})).options.resetChat, false);
  assert.equal(configFromEnv(env({ ROOM_RESET_CHAT: '1' })).options.resetChat, false);
  assert.equal(configFromEnv(env({ ROOM_RESET_CHAT: '20261117' })).options.resetChat, true);
});

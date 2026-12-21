// 재검토 지적 반영 확인(서버와 앱 흉내를 함께). 앱의 열쇠 계층만 따로 보는 시험은 app/test/trustStoreRecovery.test.mjs 에 있습니다.
//   높음 1  열쇠 기억을 지우거나 옛 값으로 되돌린 뒤 앱을 다시 켜면 끼워 넣은 열쇠가 받아들여지던 것
//   중간 1  재설정된 사람의 열쇠를 기억한 적 없는 구성원에게 약한 확인 창이 뜨던 것
//   중간 2  서버가 이 Mac 에 받아 둔 내용을 남의 글로 보이게 하거나, 덮어쓰거나, 지우게 하던 것
//   중간 3  서버가 지운 내용이 백업 사본에 남던 것
//   중간 4  열쇠 쌍이 바뀌어도 방 열쇠가 그대로이던 것
// 공격자는 서버 관리자 계정과 DB 를 직접 고치는 손(srv.db)을 함께 가집니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { appClient, e2ee, fileTransport, PROTO, ACK } from './support/client.js';
import { createRoomServer } from '../src/server.js';

// 서버 하나와 사람들(첫 사람이 관리자). 사람마다 "쓰던 Mac" 한 대가 있어, 다시 로그인하면 앱을 다시 켠 것과 같습니다.
async function setup(names, clientOptions = {}, serverOptions = {}, publicResetAccount = false) {
  const srv = createRoomServer({ rateLimit: false, ...serverOptions });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, 'X-Room-Ack': ACK, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  const call = appClient(raw, { files: fileTransport(() => base), ...clientOptions });
  const P = {};
  let admin;
  let company;
  const emailOf = (key) => publicResetAccount && key === 'b' ? 'b@gmail.com' : `${key}@example.com`;
  for (const [key, name] of names) {
    const email = emailOf(key);
    const made = await call('POST', '/api/signup', { email, name, password: 'password-test-1' });
    if (admin) {
      const approved = company && email.endsWith('@example.com')
        ? await raw('PATCH', `/api/org/users/${made.user.id}`, { status: 'active' }, company)
        : await call('POST', `/api/admin/users/${made.user.id}`, { status: 'active' }, admin);
      assert.equal(approved.status, 200, approved.error?.message);
    }
    const out = await call('POST', '/api/login', { email, password: 'password-test-1' });
    assert.equal(out.status, 200, out.error?.message);
    P[key] = { id: out.user.id, token: out.token };
    admin ||= out.token;
    if (out.user.orgAdmin) company ||= out.token;
  }
  if (publicResetAccount) for (const [key, person] of Object.entries(P)) {
    if (key === 'b') continue;
    await call('GET', '/api/users?q=b%40gmail.com', null, person.token);
    await call('GET', `/api/users?q=${encodeURIComponent(emailOf(key))}`, null, P.b.token);
  }
  await call.syncAll();
  const login = async (key, password = 'password-test-1') => { const out = await call('POST', '/api/login', { email: emailOf(key), password }); return { id: out.user.id, token: out.token }; };
  return { srv, db: srv.db, call, P, login };
}
const chats = (snap) => (snap.messages || []).filter((m) => m.kind === 'chat').map((m) => `${m.authorName}: ${m.body}${m.locked ? ` [${m.locked}]` : ''}`);
const now = () => new Date().toISOString();

// DB 에 쓸 수 있는 사람이, 방의 구성원 줄에 잠깐 끼어 자기가 아는 열쇠(evil)를 피해자용으로 다음 번호에 넣습니다(이음 증거 없음, 관리자의 올바른 서명).
function plant({ db, call, P }, room, victim, evil) {
  const cur = db.prepare('SELECT key_version AS v FROM rooms WHERE id = ?').get(room).v;
  const admin = call.vault(P.admin.token);
  const pub = db.prepare('SELECT public_key FROM users WHERE id = ?').get(victim.id).public_key;
  const wrapped = e2ee.sealKey(evil, pub, e2ee.keyContext.room(room, cur + 1));
  const sig = e2ee.sign(admin.signKey, e2ee.grantMessage.user({ kind: 'room', targetId: room, version: cur + 1, userId: victim.id, publicKey: pub, by: P.admin.id, prev: 0, proof: '', wrapped }));
  db.prepare('INSERT INTO members (room_id, user_id, joined_at, from_id) VALUES (?, ?, ?, 999999)').run(room, P.admin.id, now());
  db.prepare('INSERT INTO room_keys (room_id, version, user_id, space_key_version, wrapped, created_by, sig, prev, proof, created_at) VALUES (?, ?, ?, NULL, ?, ?, ?, 0, ?, ?)').run(room, cur + 1, victim.id, wrapped, P.admin.id, sig, '', now());
  db.prepare('UPDATE rooms SET key_version = ? WHERE id = ?').run(cur + 1, room);
  return cur + 1;
}
const opensWith = (db, key, room, messageId) => {
  const row = db.prepare('SELECT body, key_version FROM messages WHERE id = ?').get(messageId);
  try { e2ee.decryptText(key, row.body, { roomId: room, kind: 'msg.chat', keyVersion: row.key_version }); return true; } catch { return false; }
};

for (const mode of ['지움', '옛 값으로 되돌림']) {
  test(`높음 1: 서버의 열쇠 기억을 ${mode} → 같은 Mac 에서 앱을 다시 켜도 끼워 넣은 열쇠를 받지 않고, 멈춰서 알림`, async () => {
    const t = await setup([['admin', '관리자'], ['b', '나래'], ['c', '다온']]);
    const { db, call, P } = t;
    const old = db.prepare('SELECT version, blob FROM key_trust WHERE user_id = ?').get(P.c.id); // 방이 생기기 전의 기억(백업 사본에 있는 옛 값)
    const room = (await call('POST', '/api/rooms', { title: '비공개', visibility: 'private', role: '', ai: 'none', invite: [{ userId: P.c.id }] }, P.b.token)).room.id;
    await call('POST', `/api/rooms/${room}/messages`, { body: '끼워 넣기 전 글' }, P.b.token);
    await call('POST', `/api/rooms/${room}/messages`, { body: '다온의 글' }, P.c.token);
    await call.syncAll();
    const evil = Buffer.alloc(32, 7);
    if (mode === '지움') db.prepare('DELETE FROM key_trust WHERE user_id = ?').run(P.c.id);
    else {
      assert.ok(db.prepare('SELECT version FROM key_trust WHERE user_id = ?').get(P.c.id).version > old.version);
      db.prepare('UPDATE key_trust SET version = ?, blob = ? WHERE user_id = ?').run(old.version, old.blob, P.c.id);
    }
    const planted = plant(t, room, P.c, evil);
    // 다온이 앱을 다시 켬(같은 Mac: 이 Mac 에 둔 열쇠 기억의 사본이 남아 있음)
    const c2 = await t.login('c');
    db.prepare('DELETE FROM members WHERE room_id = ? AND user_id = ?').run(room, P.admin.id);
    // 고치기 전: 서버에 기억이 없으면 조용히 빈 기억으로 시작해, 끼워 넣은 열쇠를 "처음 받는 열쇠"로 받아 이후 글이 그 열쇠로 잠겼음
    assert.deepEqual(call.broken.filter((x) => x.token === c2.token).map((x) => [x.reason, x.local]), [[mode === '지움' ? 'missing' : 'rollback', true]]);
    const vault = call.keys(c2.token);
    assert.equal(vault.roomKeys.size + vault.spaceKeys.size, 0); // 사람이 정하기 전에는 아무 열쇠도 받지 않음
    const refused = await call('POST', `/api/rooms/${room}/messages`, { body: '다시 켠 뒤 다온이 쓴 비밀 글' }, c2.token);
    assert.equal(refused.error.code, 'key_waiting');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM messages WHERE room_id = ? AND key_version = ?').get(room, planted).n, 0);
    // 사람이 "이 Mac 의 기억으로 이어 가기"를 고름: 서버 값으로 덮지 않고 이 Mac 의 기억을 씀. 끼워 넣은 열쇠는 앞 번호와 이어지지 않아 여전히 받지 않음
    assert.equal(vault.resetTrust(), true);
    await call.syncAll();
    assert.ok(vault.roomKeys.get(room).has(planted - 1));
    assert.ok(![...vault.roomKeys.get(room).values()].some((k) => k.equals(evil)));
    assert.ok(Object.keys(vault.trust.acc[`r:${room}`]).includes(String(planted - 1))); // 받아들였던 열쇠의 기억이 그대로
    // 끼워 넣은 번호는 버려지고 새 번호의 열쇠(앞 번호와 이어진 것)로 글을 씀: DB 값만으로는 풀리지 않음
    const sent = await call('POST', `/api/rooms/${room}/messages`, { body: '이어 간 뒤 다온이 쓴 비밀 글' }, c2.token);
    assert.equal(opensWith(db, evil, room, sent.messages[0].id), false);
    assert.ok(db.prepare('SELECT key_version AS v FROM messages WHERE id = ?').get(sent.messages[0].id).v > planted);
    // 이 Mac 의 기억이 서버에 다시 올라가 있음
    const again = db.prepare('SELECT version, blob FROM key_trust WHERE user_id = ?').get(P.c.id);
    assert.ok(e2ee.openTrust(call.vault(c2.token).privateKey, P.c.id, again.version, again.blob).acc[`r:${room}`]);
    await t.srv.close();
  });
}

test('높음 1: 처음 받는 공간·방이어도 가장 낮은 번호 한 줄만 이음 없이 받고, 이어지지 않는 뒤 번호는 받지 않음', async () => {
  const t = await setup([['admin', '관리자'], ['b', '나래'], ['c', '다온']]);
  const { db, call, P } = t;
  // 다온이 아직 열어 본 적 없는 방: 나래가 초대하며 1번 열쇠를 건넴. 다온의 앱이 받기 전에 공격자가 2번을 이음 없이 끼워 넣음
  const room = (await call('POST', '/api/rooms', { title: '비공개', visibility: 'private', role: '', ai: 'none', invite: [{ userId: P.c.id }] }, P.b.token)).room.id;
  const evil = Buffer.alloc(32, 7);
  const planted = plant(t, room, P.c, evil);
  await call.keys(P.c.token).sync();
  const have = call.keys(P.c.token).roomKeys.get(room);
  assert.deepEqual([...have.keys()], [1]); // 고치기 전: 처음 받는 방이면 이어지지 않는 번호도 모두 받았음
  assert.ok(!have.get(1).equals(evil) && !have.has(planted));
  assert.equal(call.keys(P.c.token).roomState(room), 'waiting'); // 서버가 말하는 지금 번호(끼워 넣은 것)는 믿을 수 없어 쓰지 않음
  await t.srv.close();
});

test('중간 1: 열쇠를 주고받은 적 없는 구성원에게도 서명 열쇠 변경을 알리고 수동 확인만으로 건네지 않음', async (context) => {
  const t = await setup([['admin', '관리자'], ['u', '가온'], ['b', '나래'], ['c', '다온']], {}, {}, true);
  context.after(() => t.srv.close());
  const { call, P } = t;
  // 가온이 만든 방: 열쇠는 모두 가온이 건넴. 다온은 나래와 열쇠를 직접 주고받은 적이 없음
  const room = (await call('POST', '/api/rooms', { title: '비공개', visibility: 'private', role: '', ai: 'none', invite: [{ userId: P.b.id }, { userId: P.c.id }] }, P.u.token)).room.id;
  await call('POST', `/api/rooms/${room}/messages`, { body: '가온의 비밀 글' }, P.u.token);
  await call.syncAll();
  // 그래도 다온의 앱은 함께 있는 구성원 모두의 열쇠를 기억해 둠(설계 H6 P8: 직접 주고받지 않은 사람은 열쇠 기억이 아니라 지문 기록에, 맞는 열쇠 묶음은 이 기기에)
  const before = t.db.prepare('SELECT public_key, sign_public_key FROM users WHERE id = ?').get(P.b.id);
  const vaultC = call.keys(P.c.token);
  assert.equal(vaultC.trust.users[P.b.id], undefined);
  assert.equal(vaultC.pins.fp[P.b.id], e2ee.sha256Hex(`ohabout/pin|${before.public_key}|${before.sign_public_key}`).slice(0, 32));
  assert.equal(vaultC.rememberedSigningKey(P.b.id), before.sign_public_key);
  // 관리자가 재설정으로 나래가 됨
  const reset = await call('POST', `/api/admin/users/${P.b.id}/reset-password`, {}, P.admin.token);
  assert.equal(reset.status, 200);
  const asB = await call('POST', '/api/password/reset-finish', { email: 'b@gmail.com', tempPassword: reset.tempPassword, newPassword: 'attacker-chosen-pw-9' });
  call.asks.length = 0;
  await call.syncAll();
  // 고치기 전: 다온에게는 "처음 받는 요청"(재설정 경고 없음) 창이 떴음
  const mine = call.asks.filter((a) => a.token === P.c.token && a.userId === P.b.id);
  assert.deepEqual([...new Set(mine.map((a) => `${a.type}/${a.reason}`))], ['grant/changed']);
  assert.deepEqual(call.keys(P.c.token).changedUsers(), [{ userId: P.b.id, name: '나래' }]);
  // 확인 창의 지문은 요청한 사람이 지금 내놓은 열쇠의 것: 진짜 나래의 설정 화면에 보이던 값과 다르고, 지금 나래 계정을 쥔 사람의 화면 값과 같음
  const ask = mine.find((a) => a.kind === 'room');
  assert.equal(ask.fingerprint, call.keys(asB.token).myFingerprint());
  assert.notEqual(ask.fingerprint, e2ee.bundleFingerprint(before.public_key, before.sign_public_key));
  assert.match(ask.fingerprint, /^\d{5}( \d{5}){5}$/);
  // 가온의 창: 가온은 나래에게 이 방과 전체 공간의 열쇠를 건넨 적이 있음 → 이 방을 승인하면 함께 다시 건네게 되는 다른 곳이 몇 개인지 나옴
  const uAsk = call.asks.find((a) => a.token === P.u.token && a.userId === P.b.id && a.kind === 'room');
  assert.equal(uAsk.others, 0); // 전체 공간 열쇠는 관리자가 건넸음(가온이 건넨 것은 이 방뿐)
  const adminAsk = call.asks.find((a) => a.token === P.admin.token && a.userId === P.b.id && a.kind === 'space');
  assert.equal(adminAsk.others, 0);
  // 일반 승인만으로는 서명 열쇠 교체를 검증하지 못합니다.
  call.keys(P.c.token).answer(ask.id, 'grant');
  await call.syncAll();
  assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM room_keys WHERE room_id = ? AND user_id = ?').get(room, P.b.id).n, 0);
  assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM space_keys WHERE user_id = ?').get(P.b.id).n, 0);
});

test('중간 2: 서버가 이 Mac 에 받아 둔 글을 남의 글로 보이게 하거나, 다른 글로 덮거나, "지움" 표시만으로 지우게 할 수 없음', async () => {
  const t = await setup([['admin', '관리자'], ['b', '나래'], ['c', '다온']], { store: true });
  const { db, call, P } = t;
  const room = (await call('POST', '/api/rooms', { title: '비공개', visibility: 'private', role: '', ai: 'none', invite: [{ userId: P.c.id }] }, P.b.token)).room.id;
  const m1 = (await call('POST', `/api/rooms/${room}/messages`, { body: '나래가 쓴 첫 글' }, P.b.token)).messages[0].id;
  const m2 = (await call('POST', `/api/rooms/${room}/messages`, { body: '다온이 쓴 글' }, P.c.token)).messages[0].id;
  const view = async () => chats(await call('GET', `/api/rooms/${room}`, null, P.c.token));
  const store = call.store(P.c.token);
  assert.deepEqual(await view(), ['나래: 나래가 쓴 첫 글', '다온: 다온이 쓴 글']); // 방을 읽으며 이 Mac 의 보관소에 받아 둠
  // 서버 보관으로 바꾸기 전에 내용이 지워진 옛 글을 흉내 냅니다(본문이 비어 있는 줄). 이런 글은 받아 둔 내용으로 보입니다.
  db.prepare("UPDATE messages SET body = '' WHERE room_id = ? AND kind != 'system'").run(room);
  assert.deepEqual(await view(), ['나래: 나래가 쓴 첫 글', '다온: 다온이 쓴 글']);
  // (1) 내용이 지워진 글의 글쓴이 줄을 바꿈. 고치기 전: 나래의 글이 다온이 쓴 것으로 보였음
  db.prepare('UPDATE messages SET author_id = ? WHERE id = ?').run(P.c.id, m1);
  assert.deepEqual(await view(), ['다온:  [gone]', '다온: 다온이 쓴 글']);
  db.prepare('UPDATE messages SET author_id = ? WHERE id = ?').run(P.b.id, m1);
  assert.deepEqual(await view(), ['나래: 나래가 쓴 첫 글', '다온: 다온이 쓴 글']);
  // (2) 나래의 다른 글의 잠긴 본문을, 이미 받아 둔 옛 글 자리에 넣음. 고치기 전: 다온의 보관소가 덮였음
  const m3 = (await call('POST', `/api/rooms/${room}/messages`, { body: '나래가 나중에 쓴 다른 글' }, P.b.token)).messages[0].id;
  const other = db.prepare('SELECT body, key_version FROM messages WHERE id = ?').get(m3);
  db.prepare('UPDATE messages SET body = ?, key_version = ? WHERE id = ?').run(other.body, other.key_version, m1);
  assert.equal((await view())[0], '나래:  [failed]'); // 받아 둔 글과 다른 글이 같은 자리에 옴: 열 수 없는 글
  assert.equal(store.get(room, m1).text, '나래가 쓴 첫 글'); // 받아 둔 내용은 그대로
  db.prepare("UPDATE messages SET body = '' WHERE id = ?").run(m1);
  // 글쓴이가 고친 글(같은 글 식별자, 고친 횟수 +1)은 받아 둔 것을 바꿈
  await call('PATCH', `/api/rooms/${room}/messages/${m3}`, { body: '나래가 고친 글' }, P.b.token);
  await call('GET', `/api/rooms/${room}`, null, P.c.token);
  assert.deepEqual([store.get(room, m3).text, store.get(room, m3).rev], ['나래가 고친 글', 1]);
  // (3) 서버가 글을 "지움"으로만 표시. 고치기 전: 다온의 Mac 에 받아 둔 내용도 지워졌음
  db.prepare('UPDATE messages SET deleted = 1 WHERE id = ?').run(m2);
  const shown = (await call('GET', `/api/rooms/${room}`, null, P.c.token)).messages.find((m) => m.id === m2);
  assert.deepEqual([shown.deleted, shown.body], [true, '']); // 화면에는 지운 메시지로 보이지만
  assert.equal(store.get(room, m2).text, '다온이 쓴 글'); // 이 Mac 의 내용은 남음
  // 남이 만든 서명을 붙여도 마찬가지(글쓴이의 서명 열쇠로 확인되지 않음)
  const forged = e2ee.sign(call.vault(P.admin.token).signKey, e2ee.deleteMessage({ roomId: room, messageId: m2, mid: store.get(room, m2).mid }));
  db.prepare('UPDATE messages SET delete_sig = ? WHERE id = ?').run(forged, m2);
  await call('GET', `/api/rooms/${room}`, null, P.c.token);
  assert.equal(store.get(room, m2).text, '다온이 쓴 글');
  // 글쓴이 본인이 앱에서 지우면: 앱이 [방, 글, 글 식별자]에 서명해 올리고, 받는 앱이 그 서명을 확인한 뒤 자기 Mac 에서도 지움
  assert.equal(call.store(P.b.token).get(room, m3).text, '나래가 고친 글');
  const removed = await call('DELETE', `/api/rooms/${room}/messages/${m3}`, null, P.b.token);
  assert.equal(removed.message.deleted, true);
  assert.match(db.prepare('SELECT delete_sig FROM messages WHERE id = ?').get(m3).delete_sig, /^[\w-]{86}$/);
  assert.equal(call.store(P.b.token).get(room, m3), null); // 지운 사람의 Mac
  await call('GET', `/api/rooms/${room}`, null, P.c.token);
  assert.equal(store.get(room, m3), null); // 받은 사람의 Mac
  await t.srv.close();
});

test('중간 3(서버 보관으로 뒤집음): 매일 만드는 DB 사본에 글의 잠긴 본문이 그대로 들어가고 평문은 없음, 첨부도 백업 폴더로 복사', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-backup-'));
  const t = await setup([['admin', '관리자'], ['b', '나래']], {}, { dbPath: join(dir, 'rooms.db'), backupDir: join(dir, 'backups') });
  const { db, call, P, srv } = t;
  const room = (await call('POST', '/api/rooms', { title: '사본 시험 방', visibility: 'private', role: '', ai: 'none', invite: [{ userId: P.b.id }] }, P.admin.token)).room.id;
  const attached = await call.content(P.admin.token).uploadFile(room, Buffer.from('사본에 들어갈 첨부'), { name: '사본.txt', mime: 'text/plain' });
  await call('POST', `/api/rooms/${room}/messages`, { body: '사본에 잠긴 채 들어갈 글', files: [attached.id] }, P.admin.token);
  await call('PATCH', `/api/rooms/${room}`, { aiGuide: '방 지침' }, P.admin.token); // 안내 글(평문)과 잠긴 지침이 생김
  const live = db.prepare("SELECT body FROM messages WHERE room_id = ? AND kind = 'chat'").get(room).body;
  assert.match(live, /^v1\./);
  if (existsSync(join(dir, 'backups'))) for (const n of readdirSync(join(dir, 'backups'))) assert.ok(n === 'files' || /^rooms-\d{4}-\d{2}-\d{2}\.db$/.test(n), n);
  const file = await srv.backupNow('2026-01-02');
  const copy = new DatabaseSync(file);
  // 서버가 대화의 원본이므로 사본으로 되돌려도 대화가 남아야 합니다: 잠긴 본문이 그대로 있고 무결성 확인도 통과
  assert.deepEqual(copy.prepare("SELECT kind, body FROM messages WHERE room_id = ? ORDER BY id").all(room).map((m) => [m.kind, m.body]), [['chat', live], ['system', '봇 지침을 바꿨어요.']]);
  assert.equal(copy.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  const copy2Version = copy.prepare("SELECT key_version FROM messages WHERE room_id = ? AND kind = 'chat'").get(room).key_version;
  copy.close();
  // 사본 어디에도 평문은 없음(글, 첨부의 내용·이름, 지침)
  const bytes = readFileSync(file);
  for (const plain of ['사본에 잠긴 채 들어갈 글', '사본에 들어갈 첨부', '사본.txt', '방 지침']) assert.ok(!bytes.includes(Buffer.from(plain)), plain);
  // 사본의 잠긴 본문은 방 열쇠로 풀림(앱과 같은 암호 코드)
  const keyVersion = copy2Version;
  assert.equal(JSON.parse(call.keys(P.admin.token).decryptForRoom(room, 'msg.chat', keyVersion, live)).text, '사본에 잠긴 채 들어갈 글');
  // 첨부: 백업 폴더의 files/<방>/<파일 번호> 에 서버의 잠긴 바이트 그대로
  const saved = join(dir, 'backups', 'files', String(room), attached.id);
  assert.ok(readFileSync(saved).equals(readFileSync(join(dir, 'files', String(room), attached.id))));
  assert.ok(!readFileSync(saved).includes(Buffer.from('사본에 들어갈 첨부')));
  const again = new DatabaseSync(file);
  // 사본의 쓸모(계정·방·구성원·열쇠·방의 상태를 되살림)는 그대로
  assert.equal(again.prepare('SELECT COUNT(*) AS n FROM users').get().n, 2);
  assert.ok(again.prepare('SELECT COUNT(*) AS n FROM room_keys WHERE room_id = ?').get(room).n >= 2);
  assert.match(again.prepare('SELECT ai_guide FROM rooms WHERE id = ?').get(room).ai_guide, /^v1\./);
  assert.equal(again.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  again.close();
  // 서버의 원본은 그대로(받을 사람이 받을 때까지 내용을 갖고 있음)
  assert.equal(db.prepare("SELECT body FROM messages WHERE room_id = ? AND kind = 'chat'").get(room).body, live);
  await srv.close();
});

test('중간 4: 재설정으로 열쇠 쌍이 바뀌면 그 사람이 있던 공간·방은 다음 글부터 새 번호의 열쇠를 씀(재설정한 사람의 앱이 만들지는 않음)', async (context) => {
  const t = await setup([['admin', '관리자'], ['b', '나래'], ['c', '다온']], {}, {}, true);
  context.after(() => t.srv.close());
  const { db, call, P } = t;
  const room = (await call('POST', '/api/rooms', { title: '비공개', visibility: 'private', role: '', ai: 'none', invite: [{ userId: P.c.id }] }, P.b.token)).room.id;
  const other = (await call('POST', '/api/rooms', { title: '나래가 없는 방', visibility: 'private', role: '', ai: 'none', invite: [{ userId: P.c.id }] }, P.admin.token)).room.id;
  const first = (await call('POST', `/api/rooms/${room}/messages`, { body: '재설정 전 글' }, P.c.token)).messages[0].id;
  const oldKey = Buffer.from(call.keys(P.c.token).roomKeys.get(room).get(1)); // 나래의 예전 개인 열쇠로 알 수 있던 방 열쇠
  const state = () => ({ room: db.prepare('SELECT key_version AS v, key_stale AS s FROM rooms WHERE id = ?').get(room), other: db.prepare('SELECT key_version AS v, key_stale AS s FROM rooms WHERE id = ?').get(other), space: db.prepare('SELECT key_version AS v, key_stale AS s FROM spaces WHERE is_default = 1').get() });
  assert.deepEqual([state().room.s, state().space.s], [0, 0]);
  const reset = await call('POST', `/api/admin/users/${P.b.id}/reset-password`, {}, P.admin.token);
  assert.equal(reset.status, 200);
  assert.deepEqual([state().room.s, state().space.s], [0, 0]); // 재설정만 한 때에는 아직 그대로(새 비밀번호를 정할 때 열쇠 쌍이 바뀜)
  const b2 = await call('POST', '/api/password/reset-finish', { email: 'b@gmail.com', tempPassword: reset.tempPassword, newPassword: 'new-password-test-2' });
  // 고치기 전: 아무 표시도 없어, 예전 열쇠로 알 수 있던 방 열쇠가 계속 쓰였음
  assert.deepEqual([state().room.s, state().space.s, state().other.s], [1, 1, 0]);
  // 재설정한 사람의 앱은 열쇠가 하나도 없으므로 새 열쇠를 스스로 만들지 않음(만들면 앞 번호와 이어지지 않아 다른 구성원이 받지 않음)
  await call.keys(b2.token).sync();
  assert.equal(state().room.v, 1);
  // 열쇠를 가진 다온의 앱이 새 번호를 만들고, 다음 글은 그 열쇠로 잠김: 예전 방 열쇠로는 풀리지 않음
  const sent = (await call('POST', `/api/rooms/${room}/messages`, { body: '재설정 뒤 글' }, P.c.token)).messages[0].id;
  assert.deepEqual([state().room.v, state().room.s], [2, 0]);
  assert.deepEqual([opensWith(db, oldKey, room, first), opensWith(db, oldKey, room, sent)], [true, false]);
  // 새 번호는 열쇠가 바뀐 나래용으로는 잠기지 않음(사람이 승인한 뒤에 건넴)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM room_keys WHERE room_id = ? AND user_id = ?').get(room, P.b.id).n, 0);
});

// 세 번째 재검토에서 나온 변형: 서버 저장을 계속 실패하게 만든 뒤 서버의 기억을 지워도 멈춥니다(지금은 사본의 확인한 번호가 0 으로 내려가지 않음).
// DB 에 쓸 수 있는 사람이 피해자의 열쇠 기억 저장을 계속 실패하게 만들면(트리거), 앱은 서버에 올리지 못한 채 이 Mac 의 사본에 "서버 순서 번호 0"을 적습니다.
// 고치기 전에는 그 뒤 서버의 기억을 지워 두면, 다시 켠 앱이 "번호 0 인 사본 + 서버에 기억 없음"을 처음 쓰는 것으로 보고 사본의 내용(받아들인 열쇠)을
// 견주지 않아, 끼워 넣은 열쇠를 처음 받는 열쇠로 받았고 그 뒤의 글이 공격자가 아는 열쇠로 잠겼습니다.
test('높음 1(변형): 이 Mac 사본의 순서 번호가 0 이어도 내용이 있으면, 서버의 빈 열쇠 기억을 받아들이지 않고 멈춤', async () => {
  const t = await setup([['admin', '관리자'], ['b', '나래'], ['c', '다온']]);
  const { db, call, P } = t;
  const room = (await call('POST', '/api/rooms', { title: '비공개', visibility: 'private', role: '', ai: 'none', invite: [{ userId: P.c.id }] }, P.b.token)).room.id;
  await call('POST', `/api/rooms/${room}/messages`, { body: '끼워 넣기 전 글' }, P.b.token);
  await call('POST', `/api/rooms/${room}/messages`, { body: '다온의 글' }, P.c.token);
  await call.syncAll();
  assert.ok(call.macs.get(P.c.id).version > 0);
  // 공격자(DB 쓰기만): 다온의 열쇠 기억 저장을 막는 트리거를 걸고 서버의 기억을 지움. 다온의 앱은 켜진 채 평소처럼 맞추다 저장에 실패함
  db.exec(`CREATE TRIGGER t1 BEFORE INSERT ON key_trust WHEN NEW.user_id = ${P.c.id} BEGIN SELECT RAISE(ABORT, 'x'); END;
           CREATE TRIGGER t2 BEFORE UPDATE ON key_trust WHEN NEW.user_id = ${P.c.id} BEGIN SELECT RAISE(ABORT, 'x'); END;`);
  db.prepare('DELETE FROM key_trust WHERE user_id = ?').run(P.c.id);
  const quiet = console.error;
  console.error = () => {}; // 서버가 저장 실패(일부러 낸 DB 오류)를 로그에 남기는 것을 시험 출력에서 가립니다.
  try {
    await call.keys(P.c.token).sync().catch(() => {});
    await call('POST', `/api/rooms/${room}/messages`, { body: '트리거가 걸린 뒤 다온의 글' }, P.c.token);
  } finally {
    console.error = quiet;
  }
  // 이 Mac 의 사본: 받아들인 방 열쇠의 기억이 들어 있고, 올리지 못한 변경(pending)이 있음.
  // 고치기 전에는 여기서 순서 번호가 0 으로 덮어써졌습니다. 지금은 이 Mac 이 서버에 올라간 것을 확인한 번호를 그대로 둡니다.
  const kept = call.macs.get(P.c.id);
  assert.ok(kept.version > 0);
  assert.equal(kept.pending, true);
  assert.ok(Object.keys(kept.trust.acc[`r:${room}`] || {}).length > 0);
  // 끼워 넣기: 다온 몫의 진짜 줄을 지우고, 공격자가 아는 열쇠를 다음 번호로 넣음. 사본이 적혔으니 트리거는 치움(서버의 기억은 여전히 없음)
  const evil = Buffer.alloc(32, 7);
  db.prepare('DELETE FROM room_keys WHERE room_id = ? AND user_id = ?').run(room, P.c.id);
  const planted = plant(t, room, P.c, evil);
  db.exec('DROP TRIGGER t1; DROP TRIGGER t2;');
  // 다온이 앱을 다시 켬(같은 Mac: 사본이 남아 있음)
  const c2 = await t.login('c');
  db.prepare('DELETE FROM members WHERE room_id = ? AND user_id = ?').run(room, P.admin.id);
  // 고치기 전: 멈춤 알림 없이 끼워 넣은 열쇠를 받아, 아래 글이 그 열쇠로 잠겨 DB 값만으로 풀렸음
  assert.deepEqual(call.broken.filter((x) => x.token === c2.token).map((x) => [x.reason, x.local]), [['missing', true]]);
  const vault = call.keys(c2.token);
  assert.equal(vault.roomKeys.size + vault.spaceKeys.size, 0); // 사람이 정하기 전에는 아무 열쇠도 받지 않음
  const refused = await call('POST', `/api/rooms/${room}/messages`, { body: '다시 켠 뒤 다온이 쓴 비밀 글' }, c2.token);
  assert.equal(refused.error.code, 'key_waiting');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM messages WHERE room_id = ? AND key_version = ?').get(room, planted).n, 0);
  // 사람이 "이 Mac 의 기억으로 이어 가기"를 골라도 끼워 넣은 열쇠는 받지 않고, 그 뒤의 글은 DB 값만으로 풀리지 않음
  assert.equal(vault.resetTrust(), true);
  await call.syncAll();
  assert.ok(![...(vault.roomKeys.get(room)?.values() || [])].some((k) => k.equals(evil)));
  const sent = await call('POST', `/api/rooms/${room}/messages`, { body: '이어 간 뒤 다온이 쓴 비밀 글' }, c2.token);
  if (sent.messages) assert.equal(opensWith(db, evil, room, sent.messages[0].id), false);
  else assert.equal(sent.error.code, 'key_waiting'); // 다온 몫의 줄이 지워져 다른 구성원에게서 다시 받아야 하는 동안에는 쓰지 못함
  await t.srv.close();
});

// 요청을 처리하다 DB 오류가 나면, 본문을 다 받은 요청에는 500 과 안내 문구로 바로 답합니다(내부 오류 내용은 싣지 않음).
// 고치기 전에는 본문을 다 읽은 요청도 "상대가 끊은 연결"로 보고 답하지 않아, 앱이 연결이 끊길 때까지 기다렸습니다.
test('낮음: DB 오류가 나면 본문을 다 받은 요청에 500 으로 바로 답하고, 내부 오류 내용은 알려 주지 않음', async () => {
  const t = await setup([['admin', '관리자'], ['b', '나래']]);
  const { db, call, P } = t;
  const base = `http://127.0.0.1:${t.srv.server.address().port}`;
  const room = (await call('POST', '/api/rooms', { title: '방', visibility: 'private', role: '', ai: 'none', invite: [{ userId: P.b.id }] }, P.admin.token)).room.id;
  await call.syncAll();
  db.exec("CREATE TRIGGER boom BEFORE UPDATE ON room_prefs BEGIN SELECT RAISE(ABORT, 'secret-internal-detail'); END; CREATE TRIGGER boom2 BEFORE INSERT ON room_prefs BEGIN SELECT RAISE(ABORT, 'secret-internal-detail'); END;");
  const quiet = console.error;
  const logged = [];
  console.error = (...a) => logged.push(a);
  try {
    // 본문이 있는 요청(PATCH): 3초 안에 답이 와야 합니다(고치기 전에는 답이 오지 않아 여기서 시간 초과).
    const res = await fetch(`${base}/api/rooms/${room}/prefs`, { method: 'PATCH', signal: AbortSignal.timeout(3000), headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, Authorization: `Bearer ${P.b.token}` }, body: JSON.stringify({ favorite: true }) });
    assert.equal(res.status, 500);
    const text = await res.text();
    assert.deepEqual(JSON.parse(text), { error: { code: 'server_error', message: '요청을 처리하지 못했어요. 잠시 뒤 다시 시도해 주세요.' } });
    assert.ok(!/secret-internal-detail|SQLITE|constraint/i.test(text));
    assert.equal(logged.length, 1); // 서버 로그에는 남깁니다(운영자가 원인을 볼 수 있게).
    // 본문이 없는 요청(GET)과, 오류가 아닌 다음 요청은 평소처럼 답합니다.
    db.exec('DROP TRIGGER boom; DROP TRIGGER boom2;');
    const ok = await fetch(`${base}/api/rooms/${room}/prefs`, { method: 'PATCH', signal: AbortSignal.timeout(3000), headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, Authorization: `Bearer ${P.b.token}` }, body: JSON.stringify({ favorite: true }) });
    assert.equal(ok.status, 200);
  } finally {
    console.error = quiet;
    await t.srv.close();
  }
});

// 화면 확인에서 나온 것: "○○ 님의 열쇠가 바뀌었어요. 확인하기 전에는…" 알림은 떴는데 확인할 곳이 없었습니다.
// 다른 구성원이 먼저 건네줘 요청이 사라지면 내 확인 창도 거둬지는데, 그 사람의 바뀐 열쇠는 내 앱이 아직 확인하지 않은 채로 남기 때문입니다.
test('열쇠가 바뀐 구성원: 여러 구성원이 수동 승인해도 미검증 키는 요청 목록에 남고 건네지 않음', async (context) => {
  const t = await setup([['admin', '관리자'], ['u', '가온'], ['b', '나래'], ['c', '다온']], {}, {}, true);
  context.after(() => t.srv.close());
  const { call, P } = t;
  const room = (await call('POST', '/api/rooms', { title: '비공개', visibility: 'private', role: '', ai: 'none', invite: [{ userId: P.b.id }, { userId: P.c.id }] }, P.u.token)).room.id;
  await call('POST', `/api/rooms/${room}/messages`, { body: '가온의 글' }, P.u.token);
  await call.syncAll();
  const reset = await call('POST', `/api/admin/users/${P.b.id}/reset-password`, {}, P.admin.token);
  assert.equal(reset.status, 200);
  const b2 = await call('POST', '/api/password/reset-finish', { email: 'b@gmail.com', tempPassword: reset.tempPassword, newPassword: 'new-password-9!' });
  call.asks.length = 0;
  await call.syncAll();
  const c = call.keys(P.c.token);
  const view = () => c.pendingAsks().map((a) => `${a.type}/${a.reason}/${a.kind || '-'}`).sort();
  // 나래의 요청이 떠 있는 동안: 다온에게는 그 요청의 확인만 보임(같은 열쇠를 두 줄로 묻지 않음)
  assert.deepEqual(view(), ['grant/changed/room', 'grant/changed/space']);
  // 가온과 관리자가 승인해도 서명된 기기 증명이 없으면 요청이 남습니다.
  for (const [who, kind] of [[P.u, 'room'], [P.admin, 'space']]) {
    const ask = call.asks.find((a) => a.token === who.token && a.userId === P.b.id && a.kind === kind);
    call.keys(who.token).answer(ask.id, 'grant');
  }
  await call.syncAll();
  await call.syncAll();
  assert.ok(t.db.prepare('SELECT COUNT(*) AS n FROM key_requests WHERE user_id = ?').get(P.b.id).n > 0);
  assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM room_keys WHERE room_id = ? AND user_id = ?').get(room, P.b.id).n, 0);
  assert.deepEqual(c.changedUsers(), [{ userId: P.b.id, name: '나래' }]);
  assert.deepEqual(view(), ['grant/changed/room', 'grant/changed/space']);
  assert.equal(call.keys(b2.token).roomState(room), 'waiting');
});

test('열쇠가 바뀐 구성원: 받아들이지 않기로 답하면 같은 열쇠로는 다시 목록에 올리지 않음', async (context) => {
  const t = await setup([['admin', '관리자'], ['b', '나래'], ['c', '다온']], {}, {}, true);
  context.after(() => t.srv.close());
  const { call, P } = t;
  call.approve = (ask, token) => (token === P.admin.token ? 'grant' : null); // 관리자의 앱만 바로 건네줌
  const reset = await call('POST', `/api/admin/users/${P.b.id}/reset-password`, {}, P.admin.token);
  assert.equal(reset.status, 200);
  await call('POST', '/api/password/reset-finish', { email: 'b@gmail.com', tempPassword: reset.tempPassword, newPassword: 'new-password-9!' });
  await call.syncAll();
  await call.syncAll();
  const c = call.keys(P.c.token);
  const seen = c.pendingAsks().find((a) => a.userId === P.b.id && a.reason === 'changed');
  assert.ok(seen);
  c.answer(seen.id, 'deny');
  await call.syncAll();
  const remembered = c.pendingAsks().find((a) => a.type === 'trust' && a.userId === P.b.id);
  assert.ok(remembered);
  assert.equal(c.answer(remembered.id, 'deny'), true);
  await call.syncAll();
  assert.deepEqual(c.pendingAsks(), []);
  // 앱을 다시 켜도(같은 Mac) 같은 열쇠로는 다시 묻지 않음. 아직 받아들이지 않았다는 것은 그대로
  const c2 = call.keys((await t.login('c')).token);
  await call.syncAll();
  assert.deepEqual(c2.pendingAsks(), []);
  assert.deepEqual(c2.changedUsers(), [{ userId: P.b.id, name: '나래' }]);
});

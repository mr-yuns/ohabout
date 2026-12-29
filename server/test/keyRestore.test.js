// 비밀번호를 다시 정한 사람의 표시(keyRestore.js, 소유자 결정 D-17·D-20): 앱은 이 표시로 묻지 않고 다시 건넬지 정해요(app/test/keyRestore.test.mjs).
// 여기서는 서버가 맡은 것만 봐요: 표시와 그 범위, 임시 비밀번호의 인증번호, 거절로 막는 하루, 본인에게만 가는 메일과 폰 알림, 예전에 들어와 본인인지 모르는 사람.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createKeyRestore } from '../src/keyRestore.js';
import { createRoomServer } from '../src/server.js';
import { appClient, e2ee, PROTO_HEADER, TEST_KDF_N } from './support/client.js';

const OLD = 'old-restore-test-fixture', NEXT = 'new-restore-test-fixture';
const bundle = (password = NEXT) => e2ee.passwordBundle(password, { N: TEST_KDF_N });

async function setup(t, options = {}) {
  const dbPath = join(mkdtempSync(join(tmpdir(), 'ohabout-restore-')), 'room.db');
  const mails = [];
  let time = Date.now(), srv, origin;
  const boot = async () => {
    srv = createRoomServer({ dbPath, signupCode: false, rateLimit: false, publicEmailDomains: ['example.com'], clock: () => time, accountRecoveryEnabled: true, mailer: { send: async (mail) => mails.push(mail) }, ...options });
    await new Promise((resolve) => srv.server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${srv.server.address().port}`;
  };
  await boot();
  const stop = async () => { await srv.close(); srv.db.close(); };
  t.after(stop);
  const raw = async (method, path, body, token) => {
    const res = await fetch(origin + path, { method, headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, ...await res.json() };
  };
  const call = appClient(raw);
  const people = {};
  const login = async (key, password = OLD) => (people[key].token = (await call('POST', '/api/login', { email: `${key}@example.com`, password, client: 'mac' })).token);
  for (const key of ['boss', 'owner', 'mate', 'third']) {
    const { user } = await call('POST', '/api/signup', { email: `${key}@example.com`, password: OLD, name: key });
    if (key !== 'boss') await call('POST', `/api/admin/users/${user.id}`, { status: 'active' }, people.boss.token);
    people[key] = { id: user.id, email: user.email };
    await login(key);
  }
  await call.syncAll();
  const code = (key) => mails.filter((m) => m.to === people[key].email).at(-1).subject.match(/[0-9]{8}$/)[0];
  const start = (key) => raw('POST', '/api/password/recovery/start', { email: people[key].email });
  const byMail = async (key) => {
    await start(key);
    const keys = await bundle();
    const out = await raw('POST', '/api/password/recovery/finish', { email: people[key].email, code: code(key), ...keys.upload });
    assert.equal(out.status, 200, JSON.stringify(out.error));
    people[key].token = out.token;
    return keys;
  };
  // 번호가 살아 있을 때 쓰던 기기에서 거절해요. extra 에 지금 비밀번호의 값(currentLoginKey)을 넣어요.
  const reject = async (key, extra = {}) => {
    time += 61e3;
    await start(key);
    const out = await raw('POST', '/api/me/key-replacement-reject', extra, people[key].token);
    return out.status === 200 ? 200 : [out.status, out.error.code];
  };
  const finish = async (key) => {
    const { upload } = await bundle();
    const out = await raw('POST', '/api/password/recovery/finish', { email: people[key].email, code: code(key), ...upload });
    return out.status === 200 ? out : [out.status, out.error.code, out.error.detail];
  };
  // 번호 걸음에서 번호만 먼저 확인해요.
  const check = async (key, value) => { const out = await raw('POST', '/api/password/recovery/check', { email: people[key].email, code: value }); return out.status === 200 ? 200 : [out.status, out.error.code, out.error.detail?.until]; };
  const tempFor = async (key) => (await call('POST', `/api/admin/users/${people[key].id}/reset-password`, {}, people.boss.token)).tempPassword;
  const loginKey = async (key, password) => (await e2ee.derivePasswordKeys(password, (await raw('POST', '/api/prelogin', { email: people[key].email })).kdfSalt, TEST_KDF_N)).loginKey;
  // 임시 비밀번호로 새 비밀번호를 정해요. 번호를 주지 않으면 번호를 보낼 줄 모르는 옛 앱이에요.
  const byTemp = async (key, tempPassword, withCode) => {
    const { upload } = await bundle();
    const out = await raw('POST', '/api/password/reset-finish', { email: people[key].email, tempLoginKey: await loginKey(key, tempPassword), ...(withCode === undefined ? {} : { code: withCode }), ...upload });
    if (out.token) people[key].token = out.token;
    return out.status === 200 ? 200 : [out.status, out.error.code, out.error.message];
  };
  // 이 표시가 생기기 전에 임시 비밀번호만으로 들어와 로그인해 있는 사람을 만들어요(지금은 생기지 않는 상태).
  const doubt = async (key) => {
    const temp = await tempFor(key);
    time += 61e3;
    await start(key);
    assert.equal(await byTemp(key, temp, code(key)), 200);
    srv.db.exec("DELETE FROM key_restores; DELETE FROM meta WHERE key = 'key_restore_backfill'");
    srv.keyRestore.backfill();
  };
  const room = async (key, title, others) => (await call('POST', '/api/rooms', { title, invite: others.map((o) => ({ userId: people[o].id })) }, people[key].token)).room.id;
  // 다른 사람의 앱이 이 사람에 대해 받는 표시 / 요청에 붙는 표시 / 본인이 받는 표시
  const seen = async (viewer, key) => (await raw('GET', `/api/keys/people?ids=${people[key].id}`, undefined, people[viewer].token)).people[0]?.restore;
  const ask = async (viewer, key, roomId) => {
    await raw('POST', '/api/keys/requests', { kind: 'room', targetId: roomId }, people[key].token);
    const all = (await raw('GET', '/api/keys?people=0', undefined, people[viewer].token)).requests;
    return all.find((r) => r.kind === 'room' && r.targetId === roomId && r.userId === people[key].id);
  };
  const own = async (key) => (await raw('GET', '/api/keys?people=0', undefined, people[key].token)).restore;
  return {
    get db() { return srv.db; }, get origin() { return origin; }, raw, call, people, mails, login, start, code, check, byMail, reject, finish, tempFor, loginKey, byTemp, doubt, room, seen, ask, own,
    later: (ms) => { time += ms; }, restart: async () => { await stop(); await boot(); },
  };
}
const HOUR = 3600e3;

test('이메일로 다시 정하면 전에 있던 채널의 요청에만 표시가 붙고, 그때도 받지 못했던 번호는 따로 알린다', async (t) => {
  const s = await setup(t);
  const both = await s.room('owner', '같이', ['mate', 'third']), other = await s.room('mate', '따로', ['third']);
  await s.call.syncAll();
  assert.equal(await s.seen('mate', 'owner'), undefined, '바뀐 적 없으면 표시가 없음');
  await s.byMail('owner');
  assert.deepEqual([await s.seen('mate', 'owner'), await s.own('owner')], [{ how: 'mail' }, { how: 'mail' }]);
  const request = await s.ask('mate', 'owner', both);
  assert.deepEqual([request.restore, request.restoreHere, request.restoreSkip], [{ how: 'mail' }, true, undefined]);
  // 서버가 나중에 끼워 넣은 곳에는 붙지 않아요.
  s.db.prepare("INSERT INTO members (room_id, user_id, role, ai, last_read_id, joined_at) VALUES (?, ?, '', 'none', 0, ?)").run(other, s.people.owner.id, new Date().toISOString());
  assert.equal((await s.ask('mate', 'owner', other)).restoreHere, undefined);
  // 나갔다가 다시 들어온 사람도 새로 들어온 사람이에요.
  await s.raw('POST', `/api/rooms/${both}/leave`, {}, s.people.owner.token);
  s.later(1000);
  s.db.prepare("INSERT INTO members (room_id, user_id, role, ai, last_read_id, joined_at) VALUES (?, ?, '', 'none', 0, ?)").run(both, s.people.owner.id, '2099-01-01T00:00:00.000Z');
  assert.equal((await s.ask('mate', 'owner', both)).restoreHere, undefined);
  // 옛 경로(옛 앱)의 people 에는 새 칸이 없어요.
  assert.equal('restore' in (await s.raw('GET', '/api/keys', undefined, s.people.mate.token)).people[s.people.owner.id], false);
});

test('열쇠를 받은 적 없는 번호는 다시 정한 뒤에도 저절로 건네지 않게 알린다', async (t) => {
  const s = await setup(t);
  const id = await s.room('owner', '번호', ['mate']);
  await s.call.syncAll();
  // 한 번호를 받지 못한 채로 있던 것처럼: 방의 번호를 하나 늘리고 mate 의 것만 넣어요.
  s.db.prepare('INSERT INTO room_keys (room_id, version, user_id, space_key_version, wrapped, created_by, sig, created_at) SELECT room_id, 2, user_id, space_key_version, wrapped, created_by, sig, created_at FROM room_keys WHERE room_id = ? AND user_id = ? AND version = 1').run(id, s.people.mate.id);
  await s.byMail('owner');
  assert.deepEqual((await s.ask('mate', 'owner', id)).restoreSkip, [2]);
  // 또 다시 정해도 그 번호는 그대로 빠져 있고, 그사이 생긴 번호는 함께 있는 동안의 것이라 빼지 않아요.
  s.db.prepare('INSERT INTO room_keys (room_id, version, user_id, space_key_version, wrapped, created_by, sig, created_at) SELECT room_id, 3, user_id, space_key_version, wrapped, created_by, sig, created_at FROM room_keys WHERE room_id = ? AND user_id = ? AND version = 1').run(id, s.people.mate.id);
  s.later(61e3);
  await s.byMail('owner');
  const again = await s.ask('mate', 'owner', id);
  assert.deepEqual([again.restoreHere, again.restoreSkip, again.missing], [true, [2], [1, 2, 3]]);
});

test('쓰던 기기에서 거절하면 그때부터 하루 동안 번호로는 다시 정할 수 없고, 맞는 번호를 낸 사람에게만 언제까지인지 알린다', async (t) => {
  const s = await setup(t);
  const before = s.people.owner.token, at = Date.now();
  assert.equal(await s.reject('owner'), 200);
  await s.restart(); // 서버를 다시 켜도 남아요
  s.later(20 * HOUR);
  await s.start('owner');
  const mail = s.mails.at(-1);
  assert.match(mail.text, /거절해서 .*까지는 이 번호만으로는 비밀번호를 새로 정할 수 없어요/, '번호는 보내고, 언제부터 되는지 함께 적음');
  assert.match(mail.html, /거절해서/);
  const wrong = await s.raw('POST', '/api/password/recovery/finish', { email: s.people.owner.email, code: '00000000', ...(await bundle()).upload });
  assert.equal(wrong.error.code, 'bad_recovery_code', '번호가 틀리면 막혔다는 것을 드러내지 않음');
  assert.equal((await s.check('owner', '00000000'))[1], 'bad_recovery_code');
  const early = await s.check('owner', s.code('owner'));
  const [status, reason, detail] = await s.finish('owner');
  assert.deepEqual(early, [403, 'recovery_rejected', detail.until], '비밀번호를 정하기 전에 번호 걸음에서 이미 알림');
  assert.deepEqual([status, reason], [403, 'recovery_rejected']);
  assert.ok(Math.abs(Date.parse(detail.until) - at - 61e3 - 24 * HOUR) < 60e3, detail.until);
  // 하루가 지나면 본인이 실수로 거절했더라도 바로 다시 정하고, 이메일로 확인된 사람이 돼요.
  s.later(4 * HOUR);
  await s.byMail('owner');
  assert.doesNotMatch(s.mails.filter((m) => /[0-9]{8}$/.test(m.subject)).at(-1).text, /거절/);
  assert.deepEqual(await s.own('owner'), { how: 'mail' });
  assert.equal(s.db.prepare('SELECT recovery_rejected_at AS x FROM users WHERE id = ?').get(s.people.owner.id).x, null);
  await s.restart();
  assert.equal((await s.raw('GET', '/api/me', undefined, before)).status, 401);
});

test('막힌 하루에 관리자가 임시 비밀번호를 만들면 그 비밀번호로 마치는 길만 열리고, 이메일만으로 마치는 길은 그대로 막혀 있다', async (t) => {
  const s = await setup(t), rejected = () => s.db.prepare('SELECT recovery_rejected_at AS x FROM users WHERE id = ?').get(s.people.owner.id).x;
  assert.equal(await s.reject('owner'), 200); // 침입한 사람이 주인을 막으려고 거절해도 같아요
  const at = rejected();
  s.later(1000);
  const temp = await s.tempFor('owner');
  assert.equal(rejected(), at, '거절한 때는 지우지 않아요');
  s.later(61e3);
  await s.start('owner');
  assert.match(s.mails.at(-1).text, /거절해서 .*까지는 이 번호만으로는/, '임시 비밀번호가 있어도 본인 메일에는 똑같이 적어요. 그 비밀번호와 함께면 되니 번호만으로는 안 된다고만 해요');
  const code = s.code('owner');
  assert.deepEqual((await s.finish('owner')).slice(0, 2), [403, 'recovery_rejected']);
  assert.equal((await s.check('owner', code))[1], 'recovery_rejected');
  assert.equal((await s.byTemp('owner', temp, '00000000'))[1], 'bad_recovery_code');
  assert.equal(await s.byTemp('owner', temp, code), 200);
  assert.equal(rejected(), null, '새로 정했으면 처음부터');
});

test('임시 비밀번호를 만든 뒤에 거절한 것이면 그 비밀번호로 마치는 길도 하루 동안 막힌다', async (t) => {
  const s = await setup(t), temp = await s.tempFor('owner');
  s.later(61e3);
  s.db.prepare('UPDATE users SET recovery_rejected_at = ? WHERE id = ?').run(new Date(Date.now() + 61e3).toISOString(), s.people.owner.id);
  await s.start('owner');
  assert.match(s.mails.at(-1).text, /거절해서/);
  assert.deepEqual((await s.byTemp('owner', temp, s.code('owner'))).slice(0, 2), [403, 'recovery_rejected']);
});

test('막힌 동안에도 쓰던 기기에서 승인하면 바로 다시 정하고, 7일 안에 또 거절하려면 지금 비밀번호가 있어야 한다', async (t) => {
  const s = await setup(t);
  assert.equal(await s.reject('owner'), 200);
  const when = () => s.db.prepare('SELECT recovery_rejected_at AS x FROM users WHERE id = ?').get(s.people.owner.id).x;
  const first = when();
  // 기기를 훔친 사람이 되풀이해 거절해요: 시간도 늘지 않고, 주인이 받은 번호도 그대로 쓸 수 있어요.
  s.later(10 * HOUR);
  assert.deepEqual(await s.reject('owner'), [403, 'password_required']);
  assert.deepEqual(await s.reject('owner', { currentLoginKey: await s.loginKey('owner', 'not-my-password') }), [400, 'bad_password']);
  assert.equal(when(), first);
  const keys = await bundle();
  const request = await s.raw('POST', '/api/password/recovery/device-request', { email: s.people.owner.email, code: s.code('owner'), publicKey: keys.upload.publicKey, signPublicKey: keys.upload.signPublicKey, device: 'New Mac' });
  const { serverId } = await s.raw('GET', '/api/health');
  const fact = { serverId, userId: s.people.owner.id, publicKey: keys.upload.publicKey, signPublicKey: keys.upload.signPublicKey, expiresAt: request.expiresAt, requestId: request.requestId };
  const proof = { ...fact, signature: e2ee.sign(s.call.vault(s.people.owner.token).signKey, e2ee.replacementProofText(fact)) };
  assert.equal((await s.raw('POST', '/api/me/key-replacement-proof', proof, s.people.owner.token)).status, 200);
  const done = await s.raw('POST', '/api/password/recovery/finish', { email: s.people.owner.email, code: s.code('owner'), replacementProof: proof, ...keys.upload });
  assert.equal(done.status, 200, JSON.stringify(done.error));
  // 지금 비밀번호를 넣으면 7일 안에도 거절할 수 있어요.
  assert.equal(await s.reject('mate'), 200);
  s.later(30 * HOUR);
  assert.equal(await s.reject('mate', { currentLoginKey: await s.loginKey('mate', OLD) }), 200);
  assert.deepEqual((await s.finish('mate')).slice(0, 2), [400, 'bad_recovery_code'], '거절한 번호는 끝남');
  s.later(8 * 24 * HOUR);
  assert.equal(await s.reject('mate'), 200, '7일이 지나면 비밀번호 없이');
});

test('거절은 잇달아 두 번까지고 마지막 거절에서 7일이 지나야 다시 센다: 비밀번호를 아는 사람이 되풀이해도 주인은 두 번째 거절의 하루 뒤에 들어온다', async (t) => {
  const s = await setup(t);
  assert.equal(await s.reject('owner'), 200);
  // 비밀번호를 아는 사람이 앱 안에서 비밀번호까지 바꿔요. 횟수는 그대로고, 주인에게는 메일이 가요.
  s.later(HOUR);
  s.mails.length = 0;
  const thief = 'thief-password-1', me = s.call.vault(s.people.owner.token), set = await e2ee.passwordBundle(thief, { privateKey: me.privateKey, signKey: me.signKey, N: TEST_KDF_N });
  const changed = await s.raw('PATCH', '/api/me', { ...set.upload, currentLoginKey: await s.loginKey('owner', OLD) }, s.people.owner.token);
  assert.equal(changed.status, 200, JSON.stringify(changed.error));
  assert.deepEqual(s.mails.map((m) => [m.to, m.subject]), [[s.people.owner.email, 'Oh! About 비밀번호가 바뀌었어요']], '본인에게만 한 통');
  assert.match(s.mails[0].text, /직접 바꾼 것이 아니면/);
  const pw = async () => ({ currentLoginKey: await s.loginKey('owner', thief) });
  s.later(22 * HOUR);
  assert.deepEqual(await s.reject('owner'), [403, 'password_required']);
  assert.equal(await s.reject('owner', await pw()), 200, '두 번째는 그때부터 다시 하루');
  s.later(23 * HOUR);
  await s.start('owner');
  assert.deepEqual((await s.finish('owner')).slice(0, 2), [403, 'recovery_rejected']);
  // 세 번째부터는 비밀번호가 맞아도 받지 않고, 막는 시간도 받은 번호도 그대로예요.
  assert.deepEqual(await s.reject('owner', await pw()), [403, 'reject_limit']);
  assert.deepEqual(await s.reject('owner'), [403, 'reject_limit']);
  await s.restart();
  s.later(HOUR);
  assert.deepEqual(await s.reject('owner', await pw()), [403, 'reject_limit']);
  assert.equal((await s.finish('owner')).status, 200, '주인은 이틀 안에 들어와요');
  // 7일의 끝에서 두 번째를 쓰고 바로 새로 세는 길은 없어요: 7일은 처음이 아니라 마지막 거절부터 세요.
  assert.equal(await s.reject('mate'), 200);
  s.later(7 * 24 * HOUR - HOUR);
  const mine = async () => ({ currentLoginKey: await s.loginKey('mate', OLD) });
  assert.equal(await s.reject('mate', await mine()), 200);
  s.later(23 * HOUR);
  assert.deepEqual(await s.reject('mate', await mine()), [403, 'reject_limit']);
  s.later(HOUR);
  await s.start('mate');
  assert.deepEqual(await s.reject('mate', await mine()), [403, 'reject_limit']);
  s.later(6 * 24 * HOUR);
  assert.equal(await s.reject('mate'), 200, '마지막 거절에서 7일 뒤에는 처음부터');
});

test('번호를 넣는 칸이 없는 옛 앱에서 맞는 임시 비밀번호로 여러 번 눌러도 잠기지 않고, 틀린 임시 비밀번호는 그대로 센다', async (t) => {
  const s = await setup(t), temp = await s.tempFor('owner');
  for (let i = 0; i < 12; i++) assert.deepEqual((await s.byTemp('owner', temp)).slice(0, 2), [400, 'reset_code_required']);
  s.later(61e3);
  await s.start('owner');
  assert.equal(await s.byTemp('owner', temp, s.code('owner')), 200);
  const other = await s.tempFor('mate'), seen = new Set();
  for (let i = 0; i < 12; i++) seen.add((await s.byTemp('mate', other.replace(/.$/, (c) => (c === 'a' ? 'b' : 'a'))))[1]);
  assert.deepEqual([...seen], ['bad_login', 'locked']);
  assert.equal((await s.byTemp('mate', other))[1], 'locked');
});

test('다시 정한 것은 본인에게만 알린다: 다른 구성원의 채널에는 줄도 새 글도 생기지 않고, 본인은 메일과 폰 알림을 한 번씩 받는다', async (t) => {
  const pushed = [];
  const s = await setup(t, { push: { ios: { send: async (m) => { pushed.push(m); return { ok: true }; } }, android: null } });
  const both = await s.room('owner', '같이', ['mate']);
  await s.call('POST', `/api/rooms/${both}/messages`, { body: '글' }, s.people.owner.token);
  await s.call.syncAll();
  await s.raw('POST', `/api/rooms/${both}/read`, { all: true }, s.people.mate.token);
  const row = async () => (await s.raw('GET', '/api/rooms', undefined, s.people.mate.token)).rooms.find((r) => r.id === both);
  const count = () => s.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n;
  const was = [await row(), count()];
  const phone = async (key, n) => {
    const { token } = await s.call('POST', '/api/login', { email: s.people[key].email, password: OLD, client: 'mobile' });
    const out = await s.raw('POST', '/api/me/push', { platform: 'ios', token: n.repeat(64), lang: 'ko' }, token);
    assert.equal(out.status, 200, JSON.stringify(out.error));
  };
  await phone('owner', 'a');
  await phone('mate', 'b');
  pushed.length = 0;
  s.mails.length = 0;
  await s.byMail('owner');
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(pushed.map((p) => [p.token[0], p.body]), [['a', '비밀번호를 새로 정해 로그아웃됐어요. 본인이 아니면 이메일 계정부터 확인해 주세요']]);
  assert.deepEqual(s.mails.map((m) => [m.to, m.subject.replace(/[0-9]{8}/, 'N')]), [['owner@example.com', 'Oh! About 비밀번호 재설정 인증번호 N'], ['owner@example.com', 'Oh! About 비밀번호를 재설정했어요']]);
  assert.deepEqual([await row(), count()], was);
  // 관리자가 임시 비밀번호를 만들어 로그아웃될 때도 본인의 폰에 한 번
  pushed.length = 0;
  await s.tempFor('mate');
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(pushed.map((p) => [p.token[0], p.body]), [['b', '관리자가 임시 비밀번호를 만들어 로그아웃됐어요. 부탁한 적이 없으면 운영자에게 알려 주세요']]);
});

test('[본인 확인하기]처럼 로그인한 채 비밀번호를 새로 정한 폰에는 로그아웃 알림이 가지 않고, 본인의 다른 폰에만 간다. 번호는 그 계정의 이메일로만 간다', async (t) => {
  const pushed = [];
  const s = await setup(t, { push: { ios: { send: async (m) => { pushed.push(m.token[0]); return { ok: true }; } }, android: null } });
  const phone = async (n) => {
    const { token } = await s.call('POST', '/api/login', { email: s.people.owner.email, password: OLD, client: 'mobile', install: n.repeat(32) });
    assert.equal((await s.raw('POST', '/api/me/push', { platform: 'ios', token: n.repeat(64), lang: 'ko' }, token)).status, 200);
    return token;
  };
  const here = await phone('a');
  await phone('b');
  s.mails.length = 0;
  // 로그인한 요청이어도, 본문에 다른 이메일을 섞어 보내도 그 계정에 등록된 이메일로만 번호가 가요.
  assert.equal((await s.raw('POST', '/api/password/recovery/start', { email: s.people.owner.email, to: 'other@example.com' }, here)).status, 200);
  assert.deepEqual(s.mails.map((m) => m.to), [s.people.owner.email]);
  const { upload } = await bundle();
  const code = s.mails[0].subject.match(/[0-9]{8}$/)[0];
  const out = await s.raw('POST', '/api/password/recovery/finish', { email: s.people.owner.email, code, ...upload, client: 'mobile', install: 'a'.repeat(32) });
  assert.equal(out.status, 200, JSON.stringify(out.error));
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(pushed, ['b']);
});

test('임시 비밀번호는 인증번호가 맞아야 새 비밀번호를 정할 수 있고, 만들었을 때와 정했을 때 본인에게 메일이 간다', async (t) => {
  const s = await setup(t);
  const id = await s.room('owner', '같이', ['mate']);
  await s.call.syncAll();
  s.mails.length = 0;
  const temp = await s.tempFor('owner');
  // 번호를 보낼 줄 모르는 옛 앱: 무엇을 하면 되는지 알려 줘요.
  assert.deepEqual(await s.byTemp('owner', temp), [400, 'reset_code_required', '앱을 업데이트하거나 ‘비밀번호를 잊었나요?’에서 이메일로 다시 정해 주세요.']);
  assert.equal((await s.byTemp('owner', temp, '12345678'))[1], 'bad_recovery_code');
  assert.equal((await s.byTemp('owner', 'not-the-temp', undefined))[1], 'bad_login', '임시 비밀번호가 틀리면 번호 이야기를 하지 않음');
  // 관리자가 자기 열쇠로 스스로 승인하는 증거를 붙여도 번호 없이는 안 돼요.
  assert.equal(s.db.prepare('SELECT must_change AS n FROM users WHERE id = ?').get(s.people.owner.id).n, 1);
  await s.start('owner');
  assert.equal(await s.byTemp('owner', temp, s.code('owner')), 200);
  assert.deepEqual(s.mails.map((m) => [m.to, m.subject.replace(/[0-9]{8}/, 'N')]), [
    ['owner@example.com', 'Oh! About 임시 비밀번호가 만들어졌어요'], ['owner@example.com', 'Oh! About 비밀번호 재설정 인증번호 N'], ['owner@example.com', 'Oh! About 비밀번호를 재설정했어요'],
  ]);
  // 이메일 재설정과 똑같이 전에 있던 채널이 다시 열려요.
  assert.deepEqual([await s.seen('mate', 'owner'), await s.own('owner'), (await s.ask('mate', 'owner', id)).restoreHere], [{ how: 'mail' }, { how: 'mail' }, true]);
});

test('번호만 먼저 확인할 수 있다: 확인해도 번호는 그대로 남고, 틀린 횟수는 마칠 때의 것과 함께 다섯 번까지만 센다', async (t) => {
  const s = await setup(t);
  assert.deepEqual(await s.check('owner', '12345678'), [400, 'bad_recovery_code', undefined], '받은 번호가 없음');
  assert.deepEqual((await s.raw('POST', '/api/password/recovery/check', { email: 'nobody@example.com', code: '12345678' })).error.code, 'bad_recovery_code', '계정이 있는지 드러내지 않음');
  const temp = await s.tempFor('owner');
  await s.start('owner');
  const good = s.code('owner'), bad = good === '00000000' ? '00000001' : '00000000';
  for (const value of [undefined, '', '1234', bad]) assert.equal((await s.check('owner', value))[1], 'bad_recovery_code', String(value));
  assert.deepEqual([await s.check('owner', good), await s.check('owner', good), await s.byTemp('owner', temp, good)], [200, 200, 200]);
  assert.equal((await s.check('owner', good))[1], 'bad_recovery_code', '쓴 번호는 끝남');
  s.later(61e3);
  await s.start('mate');
  for (let i = 0; i < 5; i += 1) await s.check('mate', bad);
  assert.equal((await s.check('mate', s.code('mate')))[1], 'bad_recovery_code');
  assert.equal((await s.finish('mate'))[1], 'bad_recovery_code');
});

test('이메일을 보내지 않는 서버는 임시 비밀번호로 들어올 때의 번호를 로그에 남기고, 관리 화면에는 주지 않는다', async (t) => {
  const s = await setup(t, { accountRecoveryEnabled: false, mailer: { transport: 'log', send: async () => assert.fail('메일을 보내지 않음') } });
  const lines = [], real = console.error;
  console.error = (line) => lines.push(String(line));
  t.after(() => { console.error = real; });
  const codes = () => lines.filter((l) => l.includes('"reset_code"')).map((l) => JSON.parse(l));
  assert.equal((await s.raw('GET', '/api/health')).resetCode, 'operator');
  // 재설정 중이 아닌 사람에게는 번호가 생기지 않고, 답은 같아요.
  const idle = await s.start('mate');
  const temp = await s.call('POST', `/api/admin/users/${s.people.owner.id}/reset-password`, {}, s.people.boss.token);
  const asked = await s.start('owner');
  assert.deepEqual(idle, asked);
  assert.deepEqual(codes().map((l) => [l.email, /^[0-9]{8}$/.test(l.code), l.minutes]), [['owner@example.com', true, 10]]);
  assert.equal(JSON.stringify(temp).includes(codes()[0].code), false);
  assert.match((await s.byTemp('owner', temp.tempPassword))[2], /^앱을 업데이트한 뒤/);
  assert.equal(await s.check('owner', codes()[0].code), 200);
  assert.equal(await s.byTemp('owner', temp.tempPassword, codes()[0].code), 200);
  assert.deepEqual(await s.own('owner'), { how: 'mail' });
  // 이메일로 스스로 다시 정하는 길은 여전히 없어요.
  assert.equal((await s.raw('POST', '/api/password/recovery/finish', { email: s.people.mate.email, code: '12345678', ...(await bundle()).upload })).status, 404);
});

test('이 표시가 생기기 전에 다시 정한 사람: 이메일로 정한 사람은 mail, 임시 비밀번호로 정한 사람은 ask 로 한 번만 정한다', async (t) => {
  const s = await setup(t);
  await s.room('owner', '같이', ['mate', 'third']);
  await s.call.syncAll();
  s.later(1000);
  await s.byMail('owner');
  const temp = await s.tempFor('third');
  await s.start('third');
  assert.equal(await s.byTemp('third', temp, s.code('third')), 200);
  await s.tempFor('mate'); // 받기만 하고 아직 정하지 않음
  const at = () => s.db.prepare('SELECT keys_seq FROM users WHERE id = ?').get(s.people.owner.id).keys_seq;
  const was = at();
  s.db.exec("DELETE FROM key_restores; DELETE FROM meta WHERE key = 'key_restore_backfill'");
  await s.restart();
  assert.deepEqual([await s.seen('boss', 'owner'), await s.seen('boss', 'third'), await s.seen('boss', 'mate')], [{ how: 'mail' }, { how: 'ask' }, undefined]);
  assert.ok(at() > was, '켜져 있던 앱도 다시 읽게');
  // 줄의 값만 바꿔 적은 표시는 쓰지 않아요.
  s.db.prepare("UPDATE key_restores SET how = 'mail' WHERE user_id = ?").run(s.people.third.id);
  assert.equal(await s.seen('boss', 'third'), undefined);
  // 한 번만 해요: 다시 켜도 되풀이하지 않아요.
  s.db.exec('DELETE FROM key_restores');
  await s.restart();
  assert.equal(await s.seen('boss', 'owner'), undefined);
});

test('일부만 다시 열린 사람(some)은 그때 닫혀 있던 곳만 막힌다: 옛 앱이 건네거나 새 열쇠·초대에 실어도 두지 않고, 열린 곳은 새 열쇠까지 받는다', async (t) => {
  const s = await setup(t);
  const open = await s.room('owner', '열린 곳', ['mate', 'third']), closed = await s.room('owner', '닫힌 곳', ['mate', 'third']), part = await s.room('owner', '일부만 받은 곳', ['mate', 'third']);
  await s.call.syncAll();
  const { id } = s.people.owner, mate = s.people.mate, roomKeys = s.call.keys(mate.token).roomKeys, mine = s.call.vault(mate.token);
  const known = new Map([open, closed, part].map((room) => [room, [null, roomKeys.get(room).get(1)]]));
  await s.doubt('owner');
  const target = () => s.db.prepare('SELECT public_key FROM users WHERE id = ?').get(id).public_key;
  const row = (room, version, userId, publicKey, key, link = { prev: 0, proof: '' }) => {
    const wrapped = e2ee.sealKey(key, publicKey, e2ee.keyContext.room(room, version));
    return { version, userId, wrapped, ...link, sig: e2ee.sign(mine.signKey, e2ee.grantMessage.user({ kind: 'room', targetId: room, version, userId, publicKey, by: mine.userId, prev: link.prev, proof: link.proof, wrapped })) };
  };
  // 표시를 모르는 옛 앱처럼 서버에 바로 올려요: 건네기와, 새 열쇠를 만들며 함께 올리기
  const give = async (room, version) => (await s.raw('POST', '/api/keys/grants', { kind: 'room', targetId: room, userId: id, keys: [row(room, version, id, target(), known.get(room)[version])] }, mate.token)).added;
  const renew = async (room) => {
    const keys = known.get(room), version = keys.length, key = e2ee.newKey(), link = { prev: version - 1, proof: e2ee.chainProof(keys[version - 1], { kind: 'room', targetId: room, version, prev: version - 1 }, key) };
    s.db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(room);
    const out = await s.raw('POST', `/api/rooms/${room}/keys`, { version, keys: [row(room, version, mate.id, mine.publicKey, key, link), row(room, version, id, target(), key, link)] }, mate.token);
    assert.equal(out.status, 200, JSON.stringify(out.error));
    keys.push(key);
  };
  const has = (room) => s.db.prepare('SELECT version FROM room_keys WHERE room_id = ? AND user_id = ? ORDER BY version').all(room, id).map((r) => r.version);
  // 이 표시가 생기기 전: 구성원이 하나는 다시 열어 줬고, 하나는 새 열쇠만 받았어요.
  s.db.exec('DELETE FROM key_restores');
  await give(open, 1);
  await renew(part);
  s.db.exec("DELETE FROM meta WHERE key = 'key_restore_backfill'");
  await s.restart();
  const marked = () => JSON.parse(s.db.prepare("SELECT targets FROM key_restores WHERE user_id = ? AND how = 'some'").get(id).targets).filter(([kind]) => kind === 'room').map(([, room, , versions]) => [room, versions]);
  assert.deepEqual(marked(), [[closed, []], [part, [1]]]);
  assert.deepEqual([await s.own('owner'), await s.seen('mate', 'owner')], [{ how: 'some' }, undefined], '본인에게만 줌');
  assert.deepEqual([await give(closed, 1), await give(part, 1)], [0, 0]);
  for (const room of [open, closed, part]) await renew(room);
  assert.deepEqual([has(open), has(closed), has(part)], [[1, 2], [], [2, 3]]);
  // 요청: 본인에게는 막혔다고, 다른 구성원에게는 보이지 않게
  const wait = async (room) => (await s.raw('POST', '/api/keys/requests', { kind: 'room', targetId: room }, s.people.owner.token));
  assert.deepEqual([(await wait(closed)).review, (await wait(open)).pending, await s.ask('mate', 'owner', closed), await s.ask('mate', 'owner', part)], [true, false, undefined, undefined]);
  const waiting = (await s.raw('GET', '/api/keys?people=0', undefined, s.people.owner.token)).waiting.filter((w) => w.kind === 'room');
  assert.deepEqual(waiting.find((w) => w.targetId === closed), { kind: 'room', targetId: closed, review: true });
  // 가진 구성원의 앱이 모두 지나갔다는 것은 그렇게 된 때 한 번만 본인에게 알려요: 앱은 되풀이해 말하고, 받은 앱은 다시 맞춰요.
  const heard = [], socket = new WebSocket(`${s.origin.replace('http', 'ws')}/ws`);
  t.after(() => socket.close());
  await new Promise((resolve) => {
    socket.onopen = () => socket.send(JSON.stringify({ type: 'auth', token: s.people.owner.token, proto: 3 }));
    socket.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.type === 'hello') resolve(); if (m.type === 'keys.changed') heard.push([m.kind, m.targetId]); };
  });
  for (let i = 0; i < 3; i += 1) assert.equal((await s.raw('POST', '/api/keys/requests/review', { kind: 'room', targetId: part, userId: id, passed: true }, mate.token)).status, 200);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(heard, [['room', part]]);
  // 나갔다가 열쇠를 실은 초대로 다시 들어와도 닫혀 있어요.
  assert.equal((await s.raw('POST', `/api/rooms/${closed}/leave`, {}, s.people.owner.token)).status, 200);
  s.later(1000);
  const back = await s.raw('POST', `/api/rooms/${closed}/members`, { userId: id, keys: [1, 2].map((v) => row(closed, v, id, target(), known.get(closed)[v])) }, mate.token);
  assert.deepEqual([back.status, has(closed), await give(closed, 2), (await wait(closed)).review], [200, [], 0, true]);
  // 새 기기 요청은 여느 사람처럼 보여요(열린 곳을 쓰던 사람이라 승인·거절할 수 있어요).
  s.later(61e3);
  await s.start('owner');
  const next = (await bundle()).upload;
  await s.raw('POST', '/api/password/recovery/device-request', { email: s.people.owner.email, code: s.code('owner'), publicKey: next.publicKey, signPublicKey: next.signPublicKey, device: 'New Mac' });
  assert.equal((await s.raw('GET', '/api/me/key-replacement-requests', undefined, s.people.owner.token)).requests.length, 1);
  // 이메일로 다시 정하면 닫혔던 곳까지 묻지 않고 열려요.
  s.later(61e3);
  await s.byMail('owner');
  for (const room of [open, closed, part]) {
    const request = await s.ask('mate', 'owner', room);
    assert.deepEqual([request.restoreHere, request.restoreSkip, request.restore], [true, undefined, { how: 'mail' }]);
  }
});

test('한 번만 하는 정리가 한 사람에게서 실패하면 나머지는 정해 두고, 다음에 켜질 때 그 사람만 다시 정한다', async (t) => {
  const s = await setup(t);
  await s.room('owner', '같이', ['mate', 'third']);
  await s.call.syncAll();
  s.later(1000);
  for (const key of ['owner', 'third']) {
    const temp = await s.tempFor(key);
    await s.start(key);
    assert.equal(await s.byTemp(key, temp, s.code(key)), 200);
  }
  s.db.exec("DELETE FROM key_restores; DELETE FROM meta WHERE key = 'key_restore_backfill'");
  const bad = [], marks = () => s.db.prepare('SELECT user_id AS id, at FROM key_restores ORDER BY user_id').all().map((r) => ({ ...r }));
  const flag = () => s.db.prepare("SELECT 1 AS x FROM meta WHERE key = 'key_restore_backfill'").get()?.x;
  let broken = true; // 첫 사람(owner)을 적으려는 순간 한 번 실패
  const now = () => { if (broken) { broken = false; throw new Error('쓰지 못함'); } return new Date().toISOString(); };
  const restore = createKeyRestore({ db: s.db, proofKey: 'test-proof-key', now, missing: () => [], onError: (e, id) => bad.push([id, e.message]) });
  restore.backfill();
  assert.deepEqual([marks().map((m) => m.id), flag(), bad], [[s.people.third.id], undefined, [[s.people.owner.id, '쓰지 못함']]]);
  const [first] = marks();
  restore.backfill();
  assert.deepEqual([marks().map((m) => m.id), flag()], [[s.people.owner.id, s.people.third.id], 1]);
  assert.deepEqual(marks().find((m) => m.id === first.id), first, '이미 정한 사람은 그대로');
});

test('앞 열쇠로 건넨 마지막 번호가 적혀 있지 않은 표시는 앞 열쇠를 붙이지 않는 것으로 읽는다', async (t) => {
  const s = await setup(t), proofKey = 'test-proof-key', id = await s.room('owner', '같이', ['mate']);
  await s.call.syncAll();
  const user = s.db.prepare('SELECT * FROM users WHERE id = ?').get(s.people.owner.id), pair = { publicKey: 'new-public', signPublicKey: 'new-sign' };
  const restore = createKeyRestore({ db: s.db, proofKey, now: () => new Date().toISOString(), missing: () => [] });
  restore.record(user, pair);
  s.db.prepare('UPDATE users SET public_key = ?, sign_public_key = ? WHERE id = ?').run(pair.publicKey, pair.signPublicKey, user.id);
  const grant = { created_by: user.id, room_id: id, version: 1 }, before = { publicKey: user.public_key, signPublicKey: user.sign_public_key };
  assert.deepEqual([restore.signedBefore('room', grant), restore.signedBefore('room', { ...grant, version: 2 })], [before, null]);
  const r = s.db.prepare('SELECT * FROM key_restores WHERE user_id = ?').get(user.id), text = JSON.stringify(before);
  const proof = createHmac('sha256', proofKey).update(JSON.stringify(['ohabout/key-restore/v1', r.how, user.id, user.email, r.public_key, r.sign_public_key, r.targets, text, r.at])).digest('hex');
  s.db.prepare('UPDATE key_restores SET before = ?, proof = ? WHERE user_id = ?').run(text, proof, user.id);
  assert.deepEqual([restore.out(s.db.prepare('SELECT * FROM users WHERE id = ?').get(user.id)), restore.signedBefore('room', grant)], [{ restore: { how: 'mail' } }, null]);
});

test('임시 비밀번호를 두 번 받은 사람은 마지막 것을 아직 쓰지 않았어도 본인인지 모르는 사람이다', async (t) => {
  const s = await setup(t);
  await s.doubt('owner');
  await s.tempFor('owner');
  s.db.exec("DELETE FROM key_restores; DELETE FROM meta WHERE key = 'key_restore_backfill'");
  await s.restart();
  assert.deepEqual(await s.seen('boss', 'owner'), { how: 'ask' });
});

test('본인인지 모르는 사람(ask)에게는 옛 앱이 올려도 열쇠를 두지 않고, 그 요청은 남에게 보이지 않으며, 그 기기는 새 기기를 승인도 거절도 못 한다', async (t) => {
  const s = await setup(t);
  const id = await s.room('owner', '같이', ['mate', 'third']);
  await s.call.syncAll();
  await s.doubt('owner');
  assert.deepEqual([await s.seen('mate', 'owner'), await s.own('owner')], [{ how: 'ask' }, { how: 'ask' }]);
  assert.equal(await s.ask('mate', 'owner', id), undefined, '요청이 있어도 다른 구성원의 앱에는 가지 않음');
  assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM key_requests WHERE kind = 'room' AND target_id = ? AND user_id = ?").get(id, s.people.owner.id).n, 1, '확인되면 이어지게 남아 있음');
  // 표시를 모르는 옛 앱이 직접 건네거나(초대·요청) 새 열쇠를 만들며 그 사람 몫을 올려도 서버가 두지 않아요.
  const mine = s.call.vault(s.people.mate.token), roomKey = s.call.keys(s.people.mate.token).roomKeys.get(id).get(1);
  const target = s.db.prepare('SELECT public_key FROM users WHERE id = ?').get(s.people.owner.id).public_key;
  const rowFor = (version, userId, publicKey, key, link = { prev: 0, proof: '' }) => {
    const wrapped = e2ee.sealKey(key, publicKey, e2ee.keyContext.room(id, version));
    return { version, wrapped, ...link, sig: e2ee.sign(mine.signKey, e2ee.grantMessage.user({ kind: 'room', targetId: id, version, userId, publicKey, by: mine.userId, prev: link.prev, proof: link.proof, wrapped })) };
  };
  const rows = () => s.db.prepare('SELECT COUNT(*) AS n FROM room_keys WHERE room_id = ? AND user_id = ?').get(id, s.people.owner.id).n;
  assert.equal((await s.raw('POST', '/api/keys/grants', { kind: 'room', targetId: id, userId: s.people.owner.id, keys: [rowFor(1, s.people.owner.id, target, roomKey)] }, s.people.mate.token)).status, 200);
  assert.equal(rows(), 0);
  const key = e2ee.newKey(), link = { prev: 1, proof: e2ee.chainProof(roomKey, { kind: 'room', targetId: id, version: 2, prev: 1 }, key) };
  const both = [[s.people.mate.id, mine.publicKey], [s.people.owner.id, target]].map(([userId, publicKey]) => ({ userId, ...rowFor(2, userId, publicKey, key, link) }));
  assert.equal((await s.raw('POST', `/api/rooms/${id}/keys`, { version: 2, keys: both }, s.people.mate.token)).status, 200);
  assert.equal(rows(), 0);
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM room_keys WHERE room_id = ? AND version = 2').get(id).n, 1);
  // 새 기기 요청은 보이지 않고, 승인도 거절도 하지 못해요. 본인이 이메일로 다시 정하는 것을 막지 못해요.
  s.later(61e3);
  await s.start('owner');
  const keys = await bundle();
  const request = await s.raw('POST', '/api/password/recovery/device-request', { email: s.people.owner.email, code: s.code('owner'), publicKey: keys.upload.publicKey, signPublicKey: keys.upload.signPublicKey, device: 'New Mac' });
  assert.deepEqual((await s.raw('GET', '/api/me/key-replacement-requests', undefined, s.people.owner.token)).requests, []);
  const { serverId } = await s.raw('GET', '/api/health');
  const fact = { serverId, userId: s.people.owner.id, publicKey: keys.upload.publicKey, signPublicKey: keys.upload.signPublicKey, expiresAt: request.expiresAt, requestId: request.requestId };
  const proof = { ...fact, signature: e2ee.sign(s.call.vault((await s.login('owner', NEXT), s.people.owner.token)).signKey, e2ee.replacementProofText(fact)) };
  const approve = await s.raw('POST', '/api/me/key-replacement-proof', proof, s.people.owner.token);
  assert.deepEqual([approve.status, approve.error?.code], [403, 'identity_unconfirmed']);
  const reject = await s.raw('POST', '/api/me/key-replacement-reject', {}, s.people.owner.token);
  assert.deepEqual([reject.status, reject.error?.code], [403, 'identity_unconfirmed']);
  // 그 기기의 서명으로 스스로 만든 증거를 이메일 재설정에 붙여도 받지 않아요.
  const { requestId, ...detached } = fact;
  const forged = await s.raw('POST', '/api/password/recovery/finish', { email: s.people.owner.email, code: s.code('owner'), replacementProof: { ...detached, signature: e2ee.sign(s.call.vault(s.people.owner.token).signKey, e2ee.replacementProofText(detached)) }, ...keys.upload });
  assert.deepEqual([forged.status, forged.error?.code], [403, 'identity_unconfirmed']);
  // 이메일로 다시 정하면 그사이 들어간 채널까지 모두 '전에 있던 곳'이 돼요.
  const later = await s.room('mate', '그사이 만든 채널', ['owner']);
  s.later(61e3);
  await s.byMail('owner');
  assert.deepEqual([(await s.ask('mate', 'owner', id)).restoreHere, (await s.ask('mate', 'owner', later)).restoreHere], [true, true]);
});

test('못 연다는 표시는 받은 사람이 자기 줄에만 남기고 답은 누가 만든 줄이든 같으며, 이메일로 확인하지 않은 만든 사람에게만 방과 지난 시간을 준다', async (t) => {
  const s = await setup(t);
  await s.doubt('owner');
  await s.login('owner', NEXT);
  await s.call.syncAll();
  const id = await s.room('owner', '새 채널', ['mate', 'third']), plain = await s.room('mate', '여느 채널', ['third']);
  const put = async (key, roomId, unopened, kind = 'room') => (await s.raw('POST', '/api/keys/requests', { kind, targetId: roomId, unopened }, s.people[key].token)).status;
  const lean = async (key) => s.raw('GET', '/api/keys?people=0', undefined, s.people[key].token);
  const marks = () => s.db.prepare('SELECT room_id AS room, user_id AS user FROM room_keys WHERE unopened_at IS NOT NULL ORDER BY user_id').all().map((r) => [r.room, r.user]);
  s.db.exec('UPDATE room_keys SET unopened_at = NULL'); // 시험의 앱이 방을 만드는 사이 스스로 알린 것
  // 받은 사람은 자기 줄에서만 그 표시를 봐요(열었을 때 지우려고). 구성원 목록이나 다른 사람의 줄에는 없어요.
  const row = async (key, roomId = id) => (await lean(key)).rooms.find((r) => r.roomId === roomId).keys.map((k) => k.unopened);
  // 구성원이 아닌 방과 이상한 값은 받지 않아요.
  assert.deepEqual([await put('boss', id, true), await put('mate', id, 'yes'), marks()], [404, 200, []]);
  // 거짓으로 알려도 만든 사람이 확인되지 않은 사람인지 알 수 없게, 여느 사람이 만든 줄에도 똑같이 적혀요. 여느 만든 사람에게는 알리지 않아요.
  assert.deepEqual([await put('third', plain, true), await put('third', id, true), await row('third', plain), await row('third')], [200, 200, [true], [true]]);
  assert.deepEqual([(await lean('mate')).unopened, (await lean('owner')).unopened.map((r) => r.roomId)], [[], [id]]);
  assert.deepEqual([await put('third', plain, false), await put('third', id, false), marks(), (await lean('owner')).unopened], [200, 200, [], []]);
  assert.equal(await put('mate', id, true), 200);
  s.later(5000);
  assert.equal(await put('mate', id, true), 200);
  assert.deepEqual(marks(), [[id, s.people.mate.id]]);
  const [mark, ...more] = (await lean('owner')).unopened;
  assert.deepEqual([Object.keys(mark), mark.roomId, more], [['roomId', 'ago'], id, []]);
  assert.ok(mark.ago >= 0 && mark.ago < 60e3);
  assert.deepEqual([(await lean('mate')).unopened, (await lean('third')).unopened], [[], []]);
  assert.deepEqual([await row('mate'), await row('third')], [[true], [undefined]]);
  assert.doesNotMatch(JSON.stringify(await s.raw('GET', `/api/rooms/${id}/keys/members?evidence=1`, undefined, s.people.third.token)), /unopened/);
  // 옛 자료: 이 칸이 없던 때의 표로 되돌려도 다시 켜면 그대로 열리고, 있던 줄은 남아요.
  const before = s.db.prepare('SELECT COUNT(*) AS n FROM room_keys').get().n;
  s.db.exec('DROP INDEX room_keys_unopened; ALTER TABLE room_keys DROP COLUMN unopened_at');
  await s.restart();
  assert.deepEqual([s.db.prepare('SELECT COUNT(*) AS n FROM room_keys').get().n, marks(), await put('mate', id, true), marks().length], [before, [], 200, 1]);
  assert.equal(await put('mate', id, false), 200);
  assert.deepEqual([marks(), (await lean('owner')).unopened], [[], []]);
  // 못 여는 사람이 나가거나, 만든 사람이 이메일로 확인하면 더 알리지 않아요.
  await put('mate', id, true);
  await put('third', id, true);
  assert.equal((await s.raw('POST', `/api/rooms/${id}/leave`, {}, s.people.third.token)).status, 200);
  assert.equal((await lean('owner')).unopened.length, 1);
  s.later(61e3);
  await s.byMail('owner');
  assert.deepEqual((await lean('owner')).unopened, []);
});

test('가입 증명은 이메일로 다시 정했거나 다시 쓰게 한 사람에게만 "마친 것"으로 다시 발급한다: 본인인지 모르는 사람과 승인받은 적 없는 사람에게는 발급하지 않는다', async (t) => {
  const s = await setup(t), { people } = s, boss = people.boss.token;
  const grant = (key) => s.db.prepare('SELECT * FROM signup_default_grants WHERE user_id = ?').get(people[key].id);
  const now = (key) => s.db.prepare('SELECT public_key AS k, sign_public_key AS s FROM users WHERE id = ?').get(people[key].id);
  // 'done': 지금 열쇠로 마친 것, 'revoked': 폐기된 채
  const state = (key) => { const g = grant(key), u = now(key); return g.revoked_at && g.done_at === g.revoked_at ? (g.public_key === u.k && g.sign_public_key === u.s ? 'done' : 'done, 옛 열쇠') : g.revoked_at ? 'revoked' : 'open'; };
  const put = (key, row) => s.db.prepare('UPDATE signup_default_grants SET public_key = ?, sign_public_key = ?, proof = ?, revoked_at = ?, done_at = NULL WHERE user_id = ?').run(row.public_key, row.sign_public_key, row.proof, new Date().toISOString(), people[key].id);
  const toggle = async (key) => { for (const status of ['disabled', 'active']) assert.equal((await s.call('POST', `/api/admin/users/${people[key].id}`, { status }, boss)).status, 200); };
  const first = Object.fromEntries(['owner', 'mate', 'third'].map((key) => [key, grant(key)]));

  // 이메일로 다시 정함 / 임시 비밀번호와 이메일 번호로 정함 / 중지했다 다시 씀
  await s.byMail('owner');
  const temp = await s.tempFor('mate');
  assert.equal(state('mate'), 'revoked', '임시 비밀번호를 만든 때부터 새로 정할 때까지');
  s.later(61e3);
  await s.start('mate');
  assert.equal(await s.byTemp('mate', temp, s.code('mate')), 200);
  assert.equal((await s.call('POST', `/api/admin/users/${people.third.id}`, { status: 'disabled' }, boss)).status, 200);
  assert.equal(state('third'), 'revoked', '중지된 동안');
  assert.equal((await s.call('POST', `/api/admin/users/${people.third.id}`, { status: 'active' }, boss)).status, 200);
  assert.deepEqual(['owner', 'mate', 'third'].map(state), ['done', 'done', 'done']);
  assert.notEqual(grant('owner').proof, first.owner.proof);

  // 이 서버로 올리기 전에 그렇게 된 사람: 켤 때 한 번 발급하고, 다시 켜도 때가 바뀌지 않음
  put('owner', first.owner); put('third', first.third);
  await s.restart();
  assert.deepEqual([state('owner'), state('third')], ['done', 'done']);
  const at = grant('owner').done_at;
  await s.restart();
  assert.equal(grant('owner').done_at, at);

  // 본인인지 모르는 사람(ask): 켤 때도, 중지했다 다시 써도 발급하지 않음. 이메일로 확인하면 발급함
  s.later(61e3);
  await s.doubt('mate');
  put('mate', first.mate);
  assert.deepEqual(await s.own('mate'), { how: 'ask' });
  await s.restart();
  assert.equal(state('mate'), 'revoked');
  await toggle('mate');
  assert.equal(state('mate'), 'revoked');
  s.later(61e3);
  await s.byMail('mate');
  assert.equal(state('mate'), 'done');

  // 승인받은 증명이 아니거나(값을 고침) 다른 사람의 것이면 어느 길로도 발급하지 않음
  for (const row of [{ ...first.third, proof: 'a'.repeat(64) }, first.owner]) {
    put('third', row);
    await toggle('third');
    await s.restart();
    s.later(61e3);
    await s.byMail('third');
    assert.equal(state('third'), 'revoked');
  }
  // 거절당한 신청자를 관리자가 쓰게 한 때도 승인의 증명은 없음
  const { user } = await s.call('POST', '/api/signup', { email: 'late@example.com', password: OLD, name: 'late' });
  people.late = { id: user.id, email: user.email };
  await toggle('late');
  assert.equal(state('late'), 'revoked');
});

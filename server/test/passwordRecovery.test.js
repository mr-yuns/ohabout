import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import WebSocket from 'ws';
import { createPasswordRecovery } from '../src/passwordRecovery.js';
import { configFromEnv, createRoomServer } from '../src/server.js';
import { appClient, e2ee, openSocket, PROTO_HEADER, TEST_KDF_N } from './support/client.js';

const START = '/api/password/recovery/start';
const FINISH = '/api/password/recovery/finish';
const oldPassword = 'old-recovery-test-fixture';
const newPassword = 'new-recovery-test-fixture';

async function setup(t, options = {}) {
  const sent = [];
  let time = Date.now();
  const srv = createRoomServer({ signupCode: false, publicEmailDomains: ['example.com'], clock: () => time, accountRecoveryEnabled: true,
    mailer: { send: async (mail) => sent.push(mail) }, ...options,
  });
  await new Promise((resolve) => srv.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${srv.server.address().port}`;
  t.after(async () => { await srv.close(); srv.db.close(); });
  const raw = async (method, path, body, token) => {
    const response = await fetch(origin + path, {
      method,
      headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, ...await response.json() };
  };
  const call = appClient(raw);
  const signup = (email) => call('POST', '/api/signup', { email, password: oldPassword, name: email.split('@')[0] });
  const login = (email, password = oldPassword, client = 'mac') => call('POST', '/api/login', { email, password, client });
  const { user } = await signup('owner@example.com');
  const owner = await login(user.email);
  const member = async (email, status = 'active') => {
    const result = await signup(email);
    assert.equal(result.status, 200);
    if (status !== 'pending') assert.equal((await call('POST', `/api/admin/users/${result.user.id}`, { status }, owner.token)).status, 200);
    return result.user;
  };
  const latestCode = (email) => sent.filter((item) => item.to === email).at(-1)?.subject.match(/\b[0-9]{8}$/)?.[0];
  const values = (password = newPassword) => e2ee.passwordBundle(password, { N: TEST_KDF_N }).then((keys) => keys.upload);
  return { srv, origin, raw, call, owner, member, login, sent, latestCode, values, advance(ms) { time += ms; } };
}

test('복구 번호 요청과 실패는 가입·승인·중지 상태를 응답으로 드러내지 않고 복구 가능한 계정으로만 메일을 보낸다', async (t) => {
  const { raw, member, owner, sent, latestCode, values } = await setup(t);
  await member('pending@example.com', 'pending');
  await member('disabled@example.com', 'disabled');
  const health = await raw('GET', '/api/health');
  assert.equal(health.accountRecovery, true);
  const mail = await raw('POST', START, { email: owner.user.email.toUpperCase() });
  assert.deepEqual(mail, { status: 200, ok: true, expiresInSec: 600 });
  for (const email of ['none@example.com', 'pending@example.com', 'disabled@example.com', owner.user.email]) {
    assert.deepEqual(await raw('POST', START, { email }), mail);
  }
  assert.deepEqual(sent.map((item) => item.to), [owner.user.email]);
  const code = latestCode(owner.user.email);
  assert.match(code, /^\d{8}$/);
  assert.ok(!JSON.stringify(mail).includes(code));
  const upload = await values();
  const unknown = await raw('POST', FINISH, { email: 'none@example.com', code, ...upload });
  const wrong = await raw('POST', FINISH, { email: owner.user.email, code: code === '00000000' ? '11111111' : '00000000', ...upload });
  assert.deepEqual(wrong, unknown);
  assert.equal(wrong.error?.code, 'bad_recovery_code');
});

test('정확한 복구 번호는 한 번만 받으며 이전 비밀번호·세션·푸시·실시간 접속을 회수한다', async (t) => {
  const { srv, origin, raw, member, login, owner, latestCode, values } = await setup(t);
  const user = await member('recover@example.com');
  const mac = await login(user.email);
  const phone = await login(user.email, oldPassword, 'mobile');
  const socket = await openSocket(WebSocket, origin, phone.token);
  const closed = once(socket, 'close');
  assert.equal((await raw('POST', '/api/me/push', { platform: 'ios', token: 'a'.repeat(64) }, phone.token)).status, 200);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM push_devices WHERE user_id = ?').get(user.id).n, 1);
  assert.equal((await raw('POST', START, { email: user.email })).status, 200);
  const code = latestCode(user.email);
  const next = await values();
  const rejected = await raw('POST', FINISH, { email: user.email, code, password: newPassword, ...next });
  assert.equal(rejected.status, 426);
  assert.equal((await raw('GET', '/api/me', undefined, mac.token)).status, 200);
  const [a, b] = await Promise.all([1, 2].map(() => raw('POST', FINISH, { email: user.email, code, ...next, client: 'mobile' })));
  const accepted = [a, b].find((result) => result.status === 200);
  const duplicate = [a, b].find((result) => result.status === 400);
  assert.equal(duplicate?.error?.code, 'bad_recovery_code');
  assert.equal(accepted?.user.id, user.id);
  assert.equal(accepted?.keys.signPublicKey, next.signPublicKey);
  assert.notEqual(accepted?.keys.signPublicKey, mac.keys.signPublicKey);
  assert.equal((await closed)[0], 4401);
  for (const ended of [mac, phone]) assert.equal((await raw('GET', '/api/me', undefined, ended.token)).status, 401);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM push_devices WHERE user_id = ?').get(user.id).n, 0);
  assert.equal((await raw('GET', '/api/me', undefined, accepted.token)).status, 200);
  assert.equal((await login(user.email)).status, 401);
  assert.equal((await login(user.email, newPassword)).status, 200);
  assert.equal((await raw('GET', '/api/me', undefined, owner.token)).status, 200);
  const entries = srv.db.prepare("SELECT * FROM audit WHERE action = 'user.recover_password'").all();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].target_id, user.id);
  assert.ok(!JSON.stringify(entries).includes(code));
});

test('기존 기기는 새 계정 열쇠 묶음에 만료가 짧은 교체 증명을 서명할 수 있다', async (t) => {
  const { raw, member, login, call, owner, latestCode } = await setup(t);
  const user = await member('proof@example.com');
  const old = await login(user.email);
  // 새 기기의 키 쌍은 복구 화면에서 생성되는 것과 같은 암호 번들입니다.
  const pair = await e2ee.passwordBundle('proof-next-password', { N: TEST_KDF_N });
  const expiresAt = new Date(Date.now() + 5 * 60e3).toISOString();
  const serverId = (await raw('GET', '/api/health')).serverId;
  const canonical = `ohabout/e2ee/v1/replacement|server:${serverId}|user:${user.id}|public:${pair.upload.publicKey}|sign:${pair.upload.signPublicKey}|expires:${expiresAt}`;
  const signature = e2ee.sign(call.vault(old.token).signKey, canonical);
  const accepted = await raw('POST', '/api/me/key-replacement-proof', {
    publicKey: pair.upload.publicKey, signPublicKey: pair.upload.signPublicKey, expiresAt, signature,
  }, old.token);
  assert.equal(accepted.status, 200);
  assert.equal(accepted.proof.userId, user.id);
  const bad = await raw('POST', '/api/me/key-replacement-proof', {
    publicKey: pair.upload.publicKey, signPublicKey: pair.upload.signPublicKey, expiresAt, signature: 'A'.repeat(86),
  }, old.token);
  assert.equal(bad.error?.code, 'bad_replacement_proof');
  assert.equal((await raw('POST', START, { email: user.email })).status, 200);
  const next = { email: user.email, code: latestCode(user.email), ...pair.upload };
  assert.equal((await raw('POST', FINISH, { ...next, replacementProof: { ...accepted.proof, userId: owner.user.id } })).status, 400);
  assert.equal((await raw('POST', FINISH, { ...next, replacementProof: accepted.proof })).status, 200);
  const advertised = await raw('GET', `/api/keys/users?ids=${user.id}`, undefined, owner.token);
  const identity = advertised.users[0];
  assert.deepEqual(identity.replacementProof, accepted.proof);
  assert.equal(e2ee.verify(old.keys.signPublicKey, canonical, identity.replacementProof.signature), true);
  assert.equal(e2ee.verify(identity.signPublicKey, canonical, identity.replacementProof.signature), false);
});

test('신뢰 새 기기 로그인 요청은 인증번호·새 공개 열쇠·서명 승인 뒤에만 상태가 바뀐다', async (t) => {
  const { srv, raw, member, login, call, latestCode } = await setup(t);
  const user = await member('device-request@example.com');
  const old = await login(user.email);
  await raw('POST', START, { email: user.email });
  const pair = await e2ee.passwordBundle('device-request-next', { N: TEST_KDF_N });
  const request = await raw('POST', '/api/password/recovery/device-request', {
    email: user.email, code: latestCode(user.email), publicKey: pair.upload.publicKey,
    signPublicKey: pair.upload.signPublicKey, device: '새 Mac',
  });
  assert.equal(request.status, 200);
  assert.match(request.requestId, /^[A-Za-z0-9_-]{32,}$/);
  assert.equal((await raw('POST', '/api/password/recovery/device-status', { requestId: request.requestId })).state, 'waiting');
  assert.equal((await raw('GET', '/api/me/key-replacement-requests', undefined, old.token)).requests[0].device, '새 Mac');
  // 로그인 전의 새 기기가 알려 준 이름 그대로(감사 P1-1): 같은 이름의 내 기기에 바꿔 둔 이름이 있어도 그 이름으로 바꿔 보이지 않아요
  const oldId = (await raw('GET', '/api/me/devices', undefined, old.token)).devices.find((d) => d.current).id;
  srv.db.prepare('UPDATE sessions SET device = ? WHERE sid = ?').run('새 Mac', oldId);
  assert.equal((await raw('PATCH', `/api/me/devices/${oldId}`, { name: '회사 Mac' }, old.token)).status, 200);
  srv.db.prepare('INSERT INTO user_settings (user_id, key, value, updated_at) VALUES (?, ?, ?, ?)').run(user.id, 'device-label:mac:새 Mac', JSON.stringify('회사 Mac'), new Date().toISOString());
  assert.equal((await raw('GET', '/api/me/key-replacement-requests', undefined, old.token)).requests[0].device, '새 Mac');
  const { expiresAt, requestId } = request;
  const serverId = (await raw('GET', '/api/health')).serverId;
  const proofText = e2ee.replacementProofText({ serverId, userId: user.id, publicKey: pair.upload.publicKey, signPublicKey: pair.upload.signPublicKey, expiresAt, requestId });
  const signature = e2ee.sign(call.vault(old.token).signKey, proofText);
  const approved = await raw('POST', '/api/me/key-replacement-proof', {
    requestId: request.requestId, publicKey: pair.upload.publicKey, signPublicKey: pair.upload.signPublicKey, expiresAt, signature,
  }, old.token);
  assert.equal(approved.status, 200);
  const status = await raw('POST', '/api/password/recovery/device-status', { requestId: request.requestId });
  assert.equal(status.state, 'approved');
  assert.equal(status.proof.signature, signature);
  const next = { email: user.email, code: latestCode(user.email), ...pair.upload };
  assert.equal((await raw('POST', FINISH, { ...next, replacementProof: { ...status.proof, requestId: 'z'.repeat(43) } })).status, 400);
  assert.equal((await raw('POST', FINISH, { ...next, replacementProof: status.proof })).status, 200);
  assert.equal((await raw('POST', FINISH, { ...next, replacementProof: status.proof })).status, 400);
  assert.deepEqual(await raw('POST', '/api/password/recovery/device-status', { requestId }), { status: 200, state: 'expired' });
});

test('새 기기 로그인 요청의 기기 이름은 로그인 기기 이름과 같게 정리한다(줄 구분·방향 표시·폭 없는 글자)', async (t) => {
  const { raw, member, login, latestCode } = await setup(t);
  const user = await member('device-name@example.com');
  const old = await login(user.email);
  await raw('POST', START, { email: user.email });
  const pair = await e2ee.passwordBundle('device-name-next', { N: TEST_KDF_N });
  const request = await raw('POST', '/api/password/recovery/device-request', {
    email: user.email, code: latestCode(user.email), publicKey: pair.upload.publicKey, signPublicKey: pair.upload.signPublicKey,
    device: ` 새\u2028Mac\u2029\u200e회사\u200f\u061c용\u200b\u2066 ${'x'.repeat(80)}`,
  });
  assert.equal(request.status, 200);
  const shown = (await raw('GET', '/api/me/key-replacement-requests', undefined, old.token)).requests[0].device;
  assert.equal(shown, `새 Mac 회사 용 ${'x'.repeat(60 - '새 Mac 회사 용 '.length)}`);
  assert.doesNotMatch(shown, /[\u2028\u2029\u200b-\u200f\u061c\u2066-\u2069]/);
});

test('신뢰 새 기기 로그인 요청은 요청 계정만 승인·거절할 수 있고 거절 뒤 재사용할 수 없다', async (t) => {
  const { raw, member, login, latestCode } = await setup(t);
  const user = await member('device-reject@example.com');
  const other = await member('device-other@example.com');
  const old = await login(user.email);
  const otherLogin = await login(other.email);
  await raw('POST', START, { email: user.email });
  const pair = await e2ee.passwordBundle('device-reject-next', { N: TEST_KDF_N });
  const request = await raw('POST', '/api/password/recovery/device-request', {
    email: user.email, code: latestCode(user.email), publicKey: pair.upload.publicKey,
    signPublicKey: pair.upload.signPublicKey, device: '새 iPhone',
  });
  assert.equal((await raw('POST', '/api/me/key-replacement-reject', { requestId: request.requestId }, otherLogin.token)).status, 409);
  assert.equal((await raw('POST', '/api/me/key-replacement-reject', { requestId: request.requestId }, old.token)).status, 200);
  assert.equal((await raw('POST', '/api/password/recovery/device-status', { requestId: request.requestId })).state, 'rejected');
  assert.equal((await raw('GET', '/api/me/key-replacement-requests', undefined, old.token)).requests.length, 0);
});

test('로그인한 채 만든 자기 요청(key-replacement-self)은 로그인과 인증번호가 둘 다 있어야 하고, 그 계정의 것으로만 만들며, 다른 기기의 목록·소식·푸시에 나오지 않는다', async (t) => {
  const { srv, raw, member, login, call, latestCode, origin } = await setup(t);
  const user = await member('self-request@example.com'), other = await member('other-request@example.com');
  const here = await login(user.email), there = await login(user.email, oldPassword, 'mobile'), stranger = await login(other.email);
  const socket = await openSocket(WebSocket, origin, there.token);
  t.after(() => socket.close());
  await raw('POST', START, { email: user.email });
  const pair = await e2ee.passwordBundle('self-request-next', { N: TEST_KDF_N });
  const body = { code: latestCode(user.email), publicKey: pair.upload.publicKey, signPublicKey: pair.upload.signPublicKey, carry: 1 };
  const SELF = '/api/me/key-replacement-self';
  assert.equal((await raw('POST', SELF, body)).status, 401);
  assert.equal((await raw('POST', SELF, { ...body, email: user.email }, stranger.token)).error.code, 'bad_recovery_code', '남의 번호로는 만들지 못해요');
  const request = await raw('POST', SELF, { ...body, email: other.email }, here.token);
  assert.deepEqual([request.status, request.userId], [200, user.id]);
  const lists = async () => { const r = await raw('GET', '/api/me/key-replacement-requests', undefined, there.token); return [r.requests, r.approved]; };
  assert.deepEqual(await lists(), [[], []]);
  const { expiresAt, requestId } = request, serverId = (await raw('GET', '/api/health')).serverId;
  const fact = { serverId, userId: user.id, publicKey: pair.upload.publicKey, signPublicKey: pair.upload.signPublicKey, expiresAt, requestId };
  const signature = e2ee.sign(call.vault(here.token).signKey, e2ee.replacementProofText(fact));
  assert.equal((await raw('POST', '/api/me/key-replacement-proof', { requestId, publicKey: fact.publicKey, signPublicKey: fact.signPublicKey, expiresAt, signature }, here.token)).status, 200);
  assert.deepEqual(await lists(), [[], []]);
  await raw('POST', '/api/password/recovery/device-cancel', { requestId });
  assert.equal((await raw('POST', '/api/password/recovery/device-status', { requestId })).state, 'expired');
  await raw('GET', '/api/me', undefined, there.token); // 앞의 소식이 먼저 도착하게
  assert.equal(socket.events.some((e) => e.type === 'key.replacement'), false);
  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?").get(user.id).n, 2, '마치기 전에는 로그인이 그대로예요');
});

test('새 기기가 취소하거나 요청을 다시 만들면 이전 승인과 대기 요청을 사용할 수 없다', async (t) => {
  const { raw, member, login, call, latestCode } = await setup(t);
  const user = await member('device-cancel@example.com');
  const old = await login(user.email);
  await raw('POST', START, { email: user.email });
  const keys = (await e2ee.passwordBundle('device-cancel-next', { N: TEST_KDF_N })).upload;
  const request = () => raw('POST', '/api/password/recovery/device-request', {
    email: user.email, code: latestCode(user.email), publicKey: keys.publicKey, signPublicKey: keys.signPublicKey, device: '새 Mac',
  });
  const first = await request();
  const second = await request();
  assert.equal((await raw('POST', '/api/password/recovery/device-status', { requestId: first.requestId })).state, 'expired');
  const proof = { serverId: (await raw('GET', '/api/health')).serverId, userId: user.id, expiresAt: second.expiresAt,
    publicKey: keys.publicKey, signPublicKey: keys.signPublicKey, requestId: second.requestId };
  proof.signature = e2ee.sign(call.vault(old.token).signKey, e2ee.replacementProofText(proof));
  assert.equal((await raw('POST', '/api/me/key-replacement-proof', proof, old.token)).status, 200);
  await raw('POST', '/api/password/recovery/device-cancel', { requestId: second.requestId });
  const next = { email: user.email, code: latestCode(user.email), ...keys };
  assert.equal((await raw('POST', FINISH, { ...next, replacementProof: proof })).status, 409);
  const { requestId: _, ...detached } = proof;
  assert.equal((await raw('POST', FINISH, { ...next, replacementProof: detached })).status, 400);
  assert.equal((await raw('GET', '/api/me', undefined, old.token)).status, 200);
});

test('복구 번호는 오답 한도·기간 만료·비밀번호 변경 뒤 재사용을 거절한다', async (t) => {
  const { raw, call, owner, latestCode, values, login, advance } = await setup(t);
  const email = owner.user.email;
  const start = () => raw('POST', START, { email });
  const next = await values();
  const finish = (code) => raw('POST', FINISH, { email, code, ...next });
  await start();
  const first = latestCode(email);
  const wrong = first === '00000000' ? '11111111' : '00000000';
  for (let i = 0; i < 5; i += 1) assert.equal((await finish(wrong)).error?.code, 'bad_recovery_code');
  assert.equal((await finish(first)).error?.code, 'bad_recovery_code');
  advance(61_000);
  await start();
  const expiring = latestCode(email);
  advance(600_000);
  assert.equal((await finish(expiring)).error?.code, 'bad_recovery_code');
  await start();
  const stale = latestCode(email);
  assert.equal((await call('PATCH', '/api/me', { currentPassword: oldPassword, newPassword: newPassword }, owner.token)).status, 200);
  assert.equal((await finish(stale)).error?.code, 'bad_recovery_code');
  assert.equal((await login(email, newPassword)).status, 200);
});

test('계정이 중지됐다가 다시 활성화돼도 중지 전에 받은 복구 번호는 사용할 수 없다', async (t) => {
  const { raw, call, owner, member, latestCode, values } = await setup(t);
  const user = await member('status-recovery@example.com');
  await raw('POST', START, { email: user.email });
  const code = latestCode(user.email);
  const update = (status) => call('POST', `/api/admin/users/${user.id}`, { status }, owner.token);
  assert.equal((await update('disabled')).status, 200);
  assert.equal((await update('active')).status, 200);
  assert.equal((await raw('POST', FINISH, { email: user.email, code, ...await values() })).error?.code, 'bad_recovery_code');
});

test('메일 발송 설정이 있어야 복구를 켤 수 있고 로그 발송 방식은 사용하지 않는다', async (t) => {
  assert.equal(configFromEnv({}).options.accountRecoveryEnabled, false);
  assert.throws(() => configFromEnv({ ROOM_ACCOUNT_RECOVERY: '1', MAIL_TRANSPORT: 'log' }), /MAIL_TRANSPORT=ses/);
  assert.throws(() => createRoomServer({ accountRecoveryEnabled: true, mailer: { transport: 'log', send: async () => {} } }), /메일로 보낼 수 있는 발송 설정/);
  const { raw, owner, sent } = await setup(t, { accountRecoveryEnabled: false });
  assert.equal((await raw('GET', '/api/health')).accountRecovery, undefined);
  // 시작은 누구에게나 같은 답이에요(임시 비밀번호로 들어올 때 쓰는 번호도 여기서 받음). 재설정 중이 아니면 번호는 생기지 않고, 이메일로 마치는 길은 없어요.
  assert.equal((await raw('POST', START, { email: owner.user.email })).status, 200);
  assert.equal(sent.length, 0);
  for (const path of [FINISH, '/api/password/recovery/device-request']) assert.equal((await raw('POST', path, { email: owner.user.email, code: '12345678' })).status, 404);
});

test('로그아웃된 까닭을 셋(내가 바꿈·메일로 다시 정함·관리자가 재설정)으로 나눠, 접속 중인 소켓과 나중에 붙는 기기 모두에 알린다(QA MR-08·PA7-28)', async (t) => {
  const { origin, raw, call, member, login, owner, latestCode, values } = await setup(t);
  const cases = {
    password_changed: async (user) => {
      const other = await login(user.email);
      assert.equal((await call('PATCH', '/api/me', { currentPassword: oldPassword, newPassword }, other.token)).status, 200);
    },
    password_recovered: async (user) => {
      await raw('POST', START, { email: user.email });
      assert.equal((await raw('POST', FINISH, { email: user.email, code: latestCode(user.email), ...await values() })).status, 200);
    },
    password_reset: async (user) => {
      assert.equal((await call('POST', `/api/admin/users/${user.id}/reset-password`, { tempPassword: 'temporary-pass-1' }, owner.token)).status, 200);
    },
    disabled: async (user) => {
      assert.equal((await call('POST', `/api/admin/users/${user.id}`, { status: 'disabled' }, owner.token)).status, 200);
    },
  };
  for (const [reason, act] of Object.entries(cases)) {
    const user = await member(`${reason.replace('_', '-')}@example.com`);
    const online = await login(user.email), away = await login(user.email, oldPassword, 'mobile');
    const socket = await openSocket(WebSocket, origin, online.token);
    const closed = once(socket, 'close');
    await act(user);
    const [code, text] = await closed;
    assert.deepEqual([code, String(text)], [4401, reason]);
    // 꺼져 있던 기기: 다음에 물을 때와 붙을 때 같은 까닭을 알려요. 옛 앱은 모르는 칸이라 예전처럼 401 만 봐요.
    const late = await raw('GET', '/api/me', undefined, away.token);
    assert.deepEqual([late.status, late.error.code, late.error.detail], [401, 'unauthorized', { reason }]);
    const again = new WebSocket(origin.replace('http', 'ws') + '/ws');
    await once(again, 'open');
    const end = once(again, 'close');
    again.send(JSON.stringify({ type: 'auth', token: away.token, proto: 3 }));
    const [endCode, endText] = await end;
    assert.deepEqual([endCode, String(endText)], [4401, reason]);
  }
  // 처음부터 틀린 로그인 값에는 까닭을 말하지 않아요.
  assert.equal((await raw('GET', '/api/me', undefined, 'x'.repeat(43))).error.detail, undefined);
});

test('새 기기 요청을 거절하면 그때 쓴 인증번호로는 더 아무것도 할 수 없고, 하루가 지나 새 번호를 받으면 기기 없이도 이어 갈 수 있다(QA PA7-04)', async (t) => {
  const { raw, member, login, latestCode, values, advance } = await setup(t);
  const user = await member('device-refused@example.com');
  const old = await login(user.email);
  await raw('POST', START, { email: user.email });
  const code = latestCode(user.email);
  const next = await values();
  const ask = () => raw('POST', '/api/password/recovery/device-request', { email: user.email, code, publicKey: next.publicKey, signPublicKey: next.signPublicKey, device: '새 iPhone' });
  const request = await ask();
  assert.equal((await raw('POST', '/api/me/key-replacement-reject', { requestId: request.requestId }, old.token)).status, 200);
  // 기다리던 화면은 거절된 것을 알아요(끝난 것과 나눠 보여 줌).
  assert.equal((await raw('POST', '/api/password/recovery/device-status', { requestId: request.requestId })).state, 'rejected');
  assert.equal((await raw('POST', FINISH, { email: user.email, code, ...next })).error?.code, 'bad_recovery_code');
  assert.equal((await ask()).error?.code, 'bad_recovery_code');
  assert.equal((await raw('GET', '/api/me', undefined, old.token)).status, 200, '쓰던 기기는 그대로');
  assert.equal((await login(user.email)).status, 200, '비밀번호도 그대로');
  // 하루 동안은 새 번호로도 안 돼요: 이메일을 빼앗은 사람이 거절당한 뒤 곧바로 다시 시도하지 못하게.
  advance(61e3);
  await raw('POST', START, { email: user.email });
  assert.notEqual(latestCode(user.email), code);
  assert.equal((await raw('POST', FINISH, { email: user.email, code: latestCode(user.email), ...next })).error?.code, 'recovery_rejected');
  // 실수로 거절한 진짜 주인: 하루가 지나면 새 번호를 받아 기기 없이 다시 정할 수 있어요.
  advance(24 * 3600e3);
  await raw('POST', START, { email: user.email });
  assert.equal((await raw('POST', FINISH, { email: user.email, code: latestCode(user.email), ...next })).status, 200);
});

test('이메일만 아는 남이 번호를 다시 보내거나 틀린 번호를 넣어도, 승인을 기다리던 요청은 그대로 이어진다', async (t) => {
  const { raw, member, login, call, latestCode, advance } = await setup(t);
  const user = await member('device-kept@example.com');
  const old = await login(user.email);
  const keys = (await e2ee.passwordBundle('device-kept-next', { N: TEST_KDF_N })).upload;
  const ask = (code) => raw('POST', '/api/password/recovery/device-request', { email: user.email, code, publicKey: keys.publicKey, signPublicKey: keys.signPublicKey, device: '새 Mac' });
  const state = async (request) => (await raw('POST', '/api/password/recovery/device-status', { requestId: request.requestId })).state;
  await raw('POST', START, { email: user.email });
  const code = latestCode(user.email);
  await ask(code);
  advance(61e3);
  await raw('POST', START, { email: user.email }); // 남이 보낸 번호
  const other = latestCode(user.email);
  assert.notEqual(other, code);
  const request = await ask(code);
  assert.equal(request.status, 200, '[다시 알리기]도 그대로 돼요');
  const wrong = ['00000000', '11111111', '22222222'].find((x) => x !== code && x !== other);
  for (let i = 0; i < 5; i += 1) assert.equal((await raw('POST', '/api/password/recovery/check', { email: user.email, code: wrong })).error?.code, 'bad_recovery_code');
  assert.equal(await state(request), 'waiting');
  assert.deepEqual((await raw('GET', '/api/me/key-replacement-requests', undefined, old.token)).requests.map((r) => r.requestId), [request.requestId]);
  const proof = { serverId: (await raw('GET', '/api/health')).serverId, userId: user.id, expiresAt: request.expiresAt, publicKey: keys.publicKey, signPublicKey: keys.signPublicKey, requestId: request.requestId };
  proof.signature = e2ee.sign(call.vault(old.token).signKey, e2ee.replacementProofText(proof));
  assert.equal((await raw('POST', '/api/me/key-replacement-proof', proof, old.token)).status, 200);
  assert.equal(await state(request), 'approved');
  const next = { email: user.email, ...keys };
  // 틀린 횟수를 다 쓴 번호는 승인된 그 요청을 마칠 때만 받아요
  for (const c of [code, other]) assert.equal((await raw('POST', FINISH, { ...next, code: c })).error?.code, 'bad_recovery_code');
  assert.equal((await raw('POST', FINISH, { ...next, code: wrong, replacementProof: proof })).error?.code, 'bad_recovery_code');
  assert.equal((await raw('POST', FINISH, { ...next, code, replacementProof: proof })).status, 200);
});

// 번호 표만 따로 만들어 시각과 IP 를 마음대로 정해요
function table() {
  const at = { now: 1.8e12 };
  const user = { id: 1, email: 'me@example.com', status: 'active', login_hash: 'h', sign_public_key: 's' };
  const codes = createPasswordRecovery(() => at.now);
  const ask = (code) => codes.deviceRequest(user.email, 'me', user, code, { publicKey: 'p', signPublicKey: 's' }).request;
  const approve = (r) => codes.approveDeviceRequest(r.requestId, user, { publicKey: 'p', signPublicKey: 's', expiresAt: r.expiresAt, signature: 'ok' });
  return { at, codes, user, ask, approve, start: (ip = 'me') => codes.start(user.email, ip, user), state: (r) => codes.deviceStatus(r.requestId, () => user).state,
    check: (code, requestId, ip = 'me') => codes.check(user.email, ip, user, code, requestId).valid };
}
const otherThan = (code, n = 1) => String((Number(code) + n) % 1e8).padStart(8, '0');

test('승인된 요청으로 마칠 때도 번호는 다섯 번까지만 틀릴 수 있고, 넘으면 그 요청이 끝난다', () => {
  const s = table(), { code } = s.start(), r = s.ask(code);
  assert.equal(s.approve(r), true);
  for (let i = 0; i < 5; i += 1) s.check(otherThan(code), undefined, `other-${i}`); // 요청 번호를 모르는 남이 틀린 것은 이 요청의 몫이 아니에요
  for (let i = 1; i <= 4; i += 1) assert.equal(s.check(otherThan(code, i), r.requestId, `ip-${i}`), false);
  assert.equal(s.state(r), 'approved');
  assert.equal(s.check(code, r.requestId, 'ip-5'), true);
  assert.equal(s.check(otherThan(code, 5), r.requestId, 'ip-6'), false);
  assert.equal(s.state(r), 'expired');
  assert.equal(s.check(code, r.requestId, 'ip-7'), false);
});

test('하루 칸이 새로 시작되는 때에 남이 번호를 받아도, 승인을 기다리던 요청은 그대로 이어진다', () => {
  for (const sweep of [false, true]) {
    const s = table();
    s.start('other'); // 하루 칸이 시작돼요
    s.at.now += 864e5 - 180e3;
    const { code } = s.start(), r = s.ask(code);
    s.at.now += 181e3;
    if (sweep) s.codes.purge();
    assert.equal(s.state(r), 'waiting');
    assert.match(s.start('other').code, /^\d{8}$/);
    assert.equal(s.state(r), 'waiting');
    assert.equal(s.approve(r), true);
    assert.equal(s.check(code, r.requestId), true);
    for (let i = 0; i < 4; i += 1) { s.at.now += 61e3; assert.ok(s.start().code, '새 하루의 다섯 번을 처음부터 세요'); }
    s.at.now += 61e3;
    assert.equal(s.start().spent, true);
  }
});

test('새 번호가 맞으면 앞 번호와 그 요청은 끝나고, 거절은 두 번호를 모두 막는다', async (t) => {
  const { raw, member, login, latestCode, values, advance } = await setup(t);
  const next = await values();
  const run = async (email) => {
    const user = await member(email);
    const old = await login(user.email);
    await raw('POST', START, { email });
    const first = latestCode(email);
    const request = await raw('POST', '/api/password/recovery/device-request', { email, code: first, publicKey: next.publicKey, signPublicKey: next.signPublicKey, device: '새 Mac' });
    advance(61e3);
    await raw('POST', START, { email });
    return { old, first, second: latestCode(email), requestId: request.requestId, state: async () => (await raw('POST', '/api/password/recovery/device-status', { requestId: request.requestId })).state };
  };
  const a = await run('device-newer@example.com');
  assert.equal(await a.state(), 'waiting');
  assert.equal((await raw('POST', '/api/password/recovery/check', { email: 'device-newer@example.com', code: a.second })).status, 200);
  assert.equal(await a.state(), 'expired');
  assert.equal((await raw('POST', '/api/password/recovery/check', { email: 'device-newer@example.com', code: a.first })).error?.code, 'bad_recovery_code');
  const c = await run('device-gone@example.com');
  await raw('POST', '/api/password/recovery/device-cancel', { requestId: c.requestId });
  advance(61e3);
  await raw('POST', START, { email: 'device-gone@example.com' });
  assert.equal((await raw('POST', '/api/password/recovery/check', { email: 'device-gone@example.com', code: c.first })).error?.code, 'bad_recovery_code', '요청을 거둔 앞 번호는 남겨 두지 않아요');
  const b = await run('device-both@example.com');
  assert.equal((await raw('POST', '/api/me/key-replacement-reject', {}, b.old.token)).status, 200);
  assert.equal(await b.state(), 'rejected');
  for (const code of [b.first, b.second]) assert.equal((await raw('POST', FINISH, { email: 'device-both@example.com', code, ...next })).error?.code, 'bad_recovery_code');
});

test('하루에 받을 수 있는 번호를 다 쓰면 보낸 척하지 않고 알린다. 가입하지 않은 이메일도 똑같이 답하고, 관리자가 임시 비밀번호를 만들면 한 번은 더 받는다', async (t) => {
  const { raw, call, owner, member, sent, advance } = await setup(t);
  const user = await member('spent@example.com');
  const answers = {};
  for (const email of [user.email, 'nobody@example.com']) {
    answers[email] = [];
    for (let i = 0; i < 6; i += 1) { advance(61e3); answers[email].push(await raw('POST', START, { email })); }
  }
  assert.deepEqual(answers[user.email], answers['nobody@example.com']);
  assert.deepEqual(answers[user.email].map((r) => r.status), [200, 200, 200, 200, 200, 429]);
  assert.equal(answers[user.email][5].error.code, 'recovery_spent');
  assert.equal(sent.filter((m) => m.to === user.email).length, 5);
  const reset = await call('POST', `/api/admin/users/${user.id}/reset-password`, {}, owner.token);
  assert.equal(reset.status, 200);
  assert.equal((await raw('POST', START, { email: user.email })).status, 200);
});

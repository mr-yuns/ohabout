import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { createRoomServer } from '../../../server/src/server.js';
import { appClient, e2ee, PROTO_HEADER, TEST_KDF_N } from '../../../server/test/support/client.js';
import { DEFAULT_SERVER } from '../../src/bridge/csp.js';
import { MobileRoom } from '../../src/bridge/session.js';
import { memoryBackends, memoryPrefs, memorySecure } from '../support/fakes.mjs';

const require = createRequire(new URL('../../../server/package.json', import.meta.url));
const WebSocket = require('ws');
const path = '/api/me/account-deletion';
const password = 'mobile-removal-fixture';
// 공개 메일 도메인 계정으로 두어 회사 대표 인계 절차가 삭제 시험에 섞이지 않게 합니다.
const email = 'mobile-deletion@gmail.com';

async function setup(t, options) {
  const srv = createRoomServer({ accountDeletionEnabled: true, rateLimit: false, ...options });
  await new Promise((resolve) => srv.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${srv.server.address().port}`;
  const raw = async (method, pathname, body, token) => {
    const response = await fetch(origin + pathname, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    });
    return { status: response.status, ...await response.json() };
  };
  const app = appClient(raw);
  const adminBody = { email: 'admin@gmail.com', password, name: '운영자' };
  assert.equal((await app('POST', '/api/signup', adminBody)).status, 200);
  const admin = await app('POST', '/api/login', adminBody);
  const profile = await app('POST', '/api/signup', { email, password, name: '삭제 대상' });
  assert.equal(profile.status, 200);
  assert.equal((await app('POST', `/api/admin/users/${profile.user.id}`, { status: 'active', orgAdmin: false }, admin.token)).status, 200);
  await app('GET', `/api/users?q=${encodeURIComponent(email)}`, undefined, admin.token);

  const secure = memorySecure();
  const prefs = memoryPrefs();
  const backends = memoryBackends();
  const requests = [];
  const recoveryRequests = [];
  const phones = [];
  let loseResponse = '';
  let failCleanup = false;
  const phone = () => {
    const room = new MobileRoom({
      secure, prefs, openBackend: backends.open, kdf: { minN: TEST_KDF_N },
      dropBackend: async (name) => {
        if (failCleanup) { failCleanup = false; throw new Error('fixture local storage blocked'); }
        return backends.drop(name);
      },
      WebSocket: class extends WebSocket {
        constructor(url) { super(origin.replace('http:', 'ws:') + new URL(url).pathname); }
      },
      fetch: async (url, init) => {
        const request = new URL(url);
        assert.equal(request.origin, DEFAULT_SERVER);
        let lost = '';
        if (request.pathname === path && init.method === 'POST') {
          const sent = JSON.parse(init.body);
          requests.push({ id: sent.requestId, fields: Object.keys(sent).sort() });
          if (loseResponse && sent.currentLoginKey) {
            lost = loseResponse;
            loseResponse = '';
          }
        }
        if (request.pathname === '/api/password/recovery/finish') recoveryRequests.push(Object.keys(JSON.parse(init.body)).sort());
        if (lost === 'before') throw new Error('fixture request loss');
        const res = await fetch(origin + request.pathname + request.search, init);
        if (lost === 'after') throw new Error('fixture response loss');
        return res;
      },
    });
    phones.push(room);
    return room;
  };
  t.after(async () => {
    for (const room of phones) room.conn.disconnect();
    await srv.close();
  });
  return { raw, app, admin, phone, secure, prefs, requests, recoveryRequests, lose: (point = 'after') => { loseResponse = point; }, blockCleanup: () => { failCleanup = true; } };
}

function nextRoomEvent(room, predicate) {
  return new Promise((resolve, reject) => {
    const finish = (value, error) => {
      clearTimeout(timer);
      room.off('event', receive);
      if (error) reject(error); else resolve(value);
    };
    const receive = (value) => { if (predicate(value)) finish(value); };
    const timer = setTimeout(() => finish(null, new Error('기기의 연결 이벤트를 받지 못했어요.')), 8000);
    room.on('event', receive);
  });
}

test('iPhone 삭제는 비밀번호 원문을 보내지 않고 서버 응답에 맞춰 이 기기의 계정 자료를 정리한다', async (t) => {
  const { raw, phone, secure, prefs, requests } = await setup(t);
  const room = phone();
  await room.login(email, password);
  const token = room.conn.token;
  assert.equal((await room.health()).accountDeletion, true);
  assert.deepEqual((await room.api('GET', path)).handoffs, []);
  await assert.rejects(room.deleteAccount('wrong-mobile-fixture'), { code: 'bad_password' });
  assert.equal(room.user.email, email);
  assert.ok(await secure.get('session'));

  const out = await room.deleteAccount(password);
  assert.equal(out.state, 'server_removed');
  assert.equal(room.user, null);
  assert.equal(await secure.get('session'), null);
  assert.equal(await secure.get('account-deletion'), null);
  assert.equal(prefs.get('lastEmail'), null);
  assert.equal((await raw('GET', '/api/me', undefined, token)).status, 401);
  assert.deepEqual(requests.map((r) => r.fields), [['currentLoginKey', 'deletionSig', 'requestId'], ['currentLoginKey', 'deletionSig', 'requestId']]);
});

test('iPhone 복구는 이메일 번호와 새 계정 공개 정보로 로그인하고 예전 기기를 종료한다', async (t) => {
  const outbox = [];
  const { raw, app, phone, secure, recoveryRequests } = await setup(t, {
    accountRecoveryEnabled: true, mailer: { send: async (mail) => outbox.push(mail) },
  });
  const old = await app('POST', '/api/login', { email, password });
  const mobile = phone();
  assert.equal((await mobile.health()).accountRecovery, true);
  const result = await mobile.requestPasswordRecovery(email);
  assert.deepEqual(result, { ok: true, expiresInSec: 600 });
  const code = outbox.at(-1).subject.match(/\d{8}$/)?.[0];
  assert.match(code, /^\d{8}$/);
  assert.equal(mobile.user, null);
  const changed = 'strong-ios-recovery-fixture';
  const wrong = code === '00000000' ? '11111111' : '00000000';
  await assert.rejects(mobile.finishPasswordRecovery({ email, code: wrong, newPassword: changed }), { code: 'bad_recovery_code' });
  assert.equal((await raw('GET', '/api/me', undefined, old.token)).status, 200);
  const ready = nextRoomEvent(mobile, (value) => value.type === 'hello');
  const [newUser] = await Promise.all([mobile.finishPasswordRecovery({ email, code, newPassword: changed }), ready]);
  assert.equal(newUser.id, old.user.id);
  assert.notEqual(mobile.vault.me.signPublicKey, old.keys.signPublicKey);
  assert.equal((await raw('GET', '/api/me', undefined, old.token)).status, 401);
  assert.ok(await secure.get('session'));
  assert.deepEqual(recoveryRequests[0], ['client', 'code', 'device', 'email', 'encPrivateKey', 'encSignKey', 'ends', 'install', 'kdfN', 'kdfSalt', 'loginKey', 'publicKey', 'signPublicKey']);
  assert.deepEqual(recoveryRequests[1], recoveryRequests[0]);
});

test('삭제 서버 응답이 유실된 뒤 앱을 다시 열면 같은 요청 번호로 결과만 확인한다', async (t) => {
  const { phone, secure, requests, lose } = await setup(t);
  const first = phone();
  await first.login(email, password);
  lose();
  await assert.rejects(first.deleteAccount(password), { code: 'offline' });
  const stored = JSON.parse(await secure.get('account-deletion'));
  assert.deepEqual(Object.keys(stored).sort(), ['requestId', 'serverUrl', 'token', 'userId']);
  first.conn.disconnect();

  const restarted = phone();
  assert.equal((await restarted.restore()).status, 'deletion_removed');
  assert.equal(restarted.user, null);
  assert.equal(await secure.get('session'), null);
  assert.equal(await secure.get('account-deletion'), null);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].id, requests[0].id);
  assert.deepEqual(requests[1].fields, ['requestId']);
});

test('삭제 요청이 닿지 않았고 그사이 로그인도 끝났으면, 앱을 다시 열 때 접수되지 않았다고 알려요(QA MA1-08)', async (t) => {
  const { raw, phone, secure, lose } = await setup(t);
  const first = phone();
  const user = await first.login(email, password);
  assert.ok(user);
  lose('before');
  await assert.rejects(first.deleteAccount(password), { code: 'offline' });
  first.conn.disconnect();
  const { token } = JSON.parse(await secure.get('account-deletion'));
  assert.equal((await raw('POST', '/api/logout', {}, token)).status, 200);
  const again = phone();
  assert.equal((await again.restore()).status, 'deletion_not_received');
  assert.equal(await secure.get('account-deletion'), null);
  assert.equal((await phone().restore()).status, 'none', '한 번만 알려요');
});

test('기기 사본 정리가 실패하면 요청 번호를 보관하고 다시 확인할 때 남은 정리를 마친다', async (t) => {
  const { phone, secure, requests, blockCleanup } = await setup(t);
  const room = phone();
  await room.login(email, password);
  blockCleanup();
  await assert.rejects(room.deleteAccount(password), { code: 'deletion_cleanup' });
  assert.equal(await secure.get('session'), null);
  assert.ok(await secure.get('account-deletion'));
  assert.equal((await room.checkAccountDeletion()).state, 'server_removed');
  assert.equal(await secure.get('account-deletion'), null);
  assert.equal(requests[0].id, requests[1].id);
});

test('삭제 요청이 서버에 닿기 전에 끊겼으면 로그인과 자료를 유지하고 다시 본인 확인을 할 수 있다', async (t) => {
  const { phone, secure, requests, lose } = await setup(t);
  const room = phone();
  await room.login(email, password);
  lose('before');
  await assert.rejects(room.deleteAccount(password), { code: 'offline' });
  assert.equal((await room.checkAccountDeletion()).state, 'not_received');
  assert.equal(room.user.email, email);
  assert.ok(await secure.get('session'));
  assert.equal(await secure.get('account-deletion'), null);
  assert.equal((await room.deleteAccount(password)).state, 'server_removed');
  assert.equal(requests[0].id, requests[1].id);
  assert.notEqual(requests[0].id, requests[2].id);
});

// D-24: 답을 잃은 뒤 다시 [삭제]를 누르면 "결과를 먼저 확인해 주세요"라고 시키지 않고, 같은 번호로 먼저 확인한 뒤 이어서 해요
test('답을 잃은 뒤 다시 삭제하면 앞선 요청부터 스스로 확인하고, 받지 않았던 때만 새로 보낸다', async (t) => {
  const { phone, secure, requests, lose } = await setup(t);
  const room = phone();
  await room.login(email, password);
  lose('before');
  await assert.rejects(room.deleteAccount(password), { code: 'offline' });
  assert.equal((await room.deleteAccount(password)).state, 'server_removed');
  assert.deepEqual([requests[1].id === requests[0].id, requests[1].fields], [true, ['requestId']], '앞선 번호로 확인만');
  assert.notEqual(requests[2].id, requests[0].id, '서버가 받지 않았으니 새 번호로 삭제');
  assert.equal(requests.length, 3);
  assert.equal(room.user, null);
  assert.equal(await secure.get('account-deletion'), null);
});

test('답을 잃은 뒤 같은 계정으로 다시 로그인했으면 로그인이 바뀌었다고 알리고, 다시 누르면 새 요청으로 삭제한다', async (t) => {
  const { raw, phone, secure, requests, lose } = await setup(t);
  const room = phone();
  await room.login(email, password);
  lose('before');
  await assert.rejects(room.deleteAccount(password), { code: 'offline' });
  // 앞선 로그인은 끝났지만 삭제 기록은 남은 채 같은 계정으로 다시 로그인
  const record = await secure.get('account-deletion');
  assert.equal((await raw('POST', '/api/logout', {}, JSON.parse(record).token)).status, 200);
  await room.expire();
  await secure.set('account-deletion', record);
  await room.login(email, password);
  await assert.rejects(room.deleteAccount(password), (e) => e.code === 'session_changed' && !e.quiet && /로그인이 바뀌어/.test(e.message));
  assert.equal(room.hasPendingAccountDeletion(), false);
  assert.equal(room.user.email, email, '로그인은 그대로');
  assert.equal((await room.deleteAccount(password)).state, 'server_removed');
  assert.notEqual(requests.at(-1).id, JSON.parse(record).requestId);
});

test('서버는 삭제했는데 답만 잃었으면 다시 눌러도 새 요청 없이 그 결과로 끝난다', async (t) => {
  const { phone, secure, requests, lose } = await setup(t);
  const room = phone();
  await room.login(email, password);
  lose('after');
  await assert.rejects(room.deleteAccount(password), { code: 'offline' });
  assert.equal((await room.deleteAccount(password)).state, 'server_removed');
  assert.equal(requests.length, 2);
  assert.equal(requests[1].id, requests[0].id);
  assert.equal(await secure.get('session'), null);
});

test('오프라인이던 iPhone이 다시 연결되면 서명 확인을 거쳐 동료가 삭제한 사본만 정리한다', async (t) => {
  const { raw, app, admin, phone } = await setup(t);
  const author = await app('POST', '/api/login', { email, password });
  const created = await app('POST', '/api/rooms', {
    title: '계정 삭제 후 기기 정리', kind: 'discussion',
  }, admin.token);
  assert.equal(created.status, 200);
  const roomId = created.room.id;
  assert.equal((await app('POST', `/api/rooms/${roomId}/members`, { userId: author.user.id }, admin.token)).status, 200);
  const msgPath = `/api/rooms/${roomId}/messages`;
  const posted = await app('POST', msgPath, { kind: 'chat', body: '지울 원문' }, author.token);
  const kept = await app('POST', msgPath, { kind: 'chat', body: '남길 원문' }, admin.token);
  assert.equal(posted.status, 200);
  assert.equal(kept.status, 200);
  const other = phone();
  const ready = nextRoomEvent(other, (value) => value.type === 'hello');
  await Promise.all([ready, other.login(admin.user.email, password)]);
  await other.vault.sync();
  assert.equal((await other.api('GET', `${msgPath}/${posted.messages[0].id}`)).message.body, '지울 원문');
  assert.equal((await other.api('GET', `${msgPath}/${kept.messages[0].id}`)).message.body, '남길 원문');
  other.conn.disconnect();
  const { serverId } = await raw('GET', '/api/health');
  const pre = await raw('POST', '/api/prelogin', { email });
  const { loginKey } = await e2ee.derivePasswordKeys(password, pre.kdfSalt, pre.kdfN);
  const requestId = randomUUID();
  const deletionSig = e2ee.sign(app.vault(author.token).signKey, e2ee.authorDeletionText(serverId, author.user.id, requestId));
  assert.equal((await raw('POST', path, { requestId, currentLoginKey: loginKey, deletionSig }, author.token)).state, 'server_removed');
  assert.ok(other.store.get(roomId, posted.messages[0].id));
  const reconciled = nextRoomEvent(other, (value) => value.type === 'account.cache.removed');
  other.conn.connect();
  assert.deepEqual((await reconciled).authors, [author.user.id]);
  assert.equal(other.store.get(roomId, posted.messages[0].id), null);
  assert.equal(other.store.get(roomId, kept.messages[0].id).text, '남길 원문');
});

test('iPhone은 재설정 전 정보만 기억할 때 작성자 삭제를 확인하지 못한 기기 사본을 보존하고, 사용자에게 알림은 띄우지 않는다', async (t) => {
  const { raw, app, admin, phone } = await setup(t);
  const author = await app('POST', '/api/login', { email, password });
  const created = await app('POST', '/api/rooms', {
    title: '재설정 후 사본 확인', kind: 'discussion',
  }, admin.token);
  assert.equal(created.status, 200);
  const roomId = created.room.id;
  assert.equal((await app('POST', `/api/rooms/${roomId}/members`, { userId: author.user.id }, admin.token)).status, 200);
  const pathToMessages = `/api/rooms/${roomId}/messages`;
  const posted = await app('POST', pathToMessages, { kind: 'chat', body: '재설정 전 저장한 대화' }, author.token);
  assert.equal(posted.status, 200);
  const original = posted.messages[0];
  const peer = phone();
  const ready = nextRoomEvent(peer, (value) => value.type === 'hello');
  await Promise.all([ready, peer.login(admin.user.email, password)]);
  await peer.vault.sync();
  await peer.api('GET', `${pathToMessages}/${original.id}`);
  assert.equal(peer.store.get(roomId, original.id)?.text, '재설정 전 저장한 대화');
  assert.equal(peer.vault.rememberedSigningKey(author.user.id), author.keys.signPublicKey);
  peer.conn.disconnect();

  const temporary = await app('POST', `/api/admin/users/${author.user.id}/reset-password`, {}, admin.token);
  assert.equal(temporary.status, 200);
  const newPassword = 'new-mobile-account-fixture';
  const reset = await app('POST', '/api/password/reset-finish', { email, tempPassword: temporary.tempPassword, newPassword });
  assert.equal(reset.status, 200);
  const { serverId } = await raw('GET', '/api/health');
  const pre = await raw('POST', '/api/prelogin', { email });
  const { loginKey } = await e2ee.derivePasswordKeys(newPassword, pre.kdfSalt, pre.kdfN);
  const requestId = randomUUID();
  const deletionSig = e2ee.sign(app.vault(reset.token).signKey, e2ee.authorDeletionText(serverId, reset.user.id, requestId));
  assert.equal((await raw('POST', path, { requestId, currentLoginKey: loginKey, deletionSig }, reset.token)).state, 'server_removed');

  // 사용자가 할 일이 없어 알림은 띄우지 않고(앱 문구 규칙), 확인하지 못한 작성자는 결과에만 남고 사본은 지우지 않습니다.
  const notices = [];
  peer.on('notice', (text) => notices.push(text));
  const content = peer.content;
  const original_ = content.reconcileDeletedAuthors.bind(content);
  let arrived;
  const reconciled = new Promise((resolve) => { arrived = resolve; });
  content.reconcileDeletedAuthors = async (...args) => {
    const result = await original_(...args);
    arrived(result);
    return result;
  };
  const renewed = nextRoomEvent(peer, (value) => value.type === 'hello');
  peer.conn.connect();
  await renewed;
  let timer;
  let result;
  try {
    result = await Promise.race([reconciled, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('삭제한 작성자 확인이 돌지 않았어요.')), 8000); })]);
  } finally { clearTimeout(timer); content.reconcileDeletedAuthors = original_; }
  assert.ok(result.unverified?.length >= 1, '서명을 확인하지 못한 작성자가 결과에 남아야 해요');
  assert.deepEqual(result.removed ?? [], []);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(notices.length, 0);
  assert.equal(peer.store.get(roomId, original.id)?.text, '재설정 전 저장한 대화');
  assert.equal(peer.vault.rememberedSigningKey(author.user.id), author.keys.signPublicKey);
  const checkedAgain = await peer.content.reconcileDeletedAuthors(serverId);
  assert.deepEqual(checkedAgain, { authors: [], removed: [] });
});

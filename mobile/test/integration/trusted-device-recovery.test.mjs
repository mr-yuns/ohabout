import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createRoomServer } from '../../../server/src/server.js';
import { appClient, PROTO_HEADER, TEST_KDF_N } from '../../../server/test/support/client.js';
import { DEFAULT_SERVER } from '../../src/bridge/csp.js';
import { MobileRoom } from '../../src/bridge/session.js';
import { memoryBackends, memoryPrefs, memorySecure } from '../support/fakes.mjs';

const require = createRequire(new URL('../../../server/package.json', import.meta.url));
const WebSocket = require('ws');

test('두 iPhone 앱 세션에서 기존 기기가 승인한 뒤에만 새 기기로 로그인한다', async t => {
  const emails = [];
  const srv = createRoomServer({ accountRecoveryEnabled: true, rateLimit: false, backupDir: '',
    mailer: { send: async mail => { emails.push(mail); } } });
  await new Promise(resolve => srv.server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + srv.server.address().port;
  const stages = [];
  const phone = deviceName => {
    const backends = memoryBackends();
    return new MobileRoom({
      secure: memorySecure(), prefs: memoryPrefs(), openBackend: backends.open, dropBackend: backends.drop,
      kdf: { N: TEST_KDF_N, minN: TEST_KDF_N }, deviceName: () => deviceName,
      WebSocket: class extends WebSocket { constructor(url) { super(origin.replace('http:', 'ws:') + new URL(url).pathname); } },
      fetch: async (url, init) => {
        const request = new URL(url);
        assert.equal(request.origin, DEFAULT_SERVER);
        if (request.pathname.endsWith('device-request') || request.pathname.endsWith('recovery/finish')) {
          stages.push({ path: request.pathname, fields: Object.keys(JSON.parse(init.body)) });
        }
        return fetch(origin + request.pathname + request.search, init);
      },
    });
  };
  const old = phone('기존 iPhone'), next = phone('새 iPhone');
  t.after(async () => {
    old.conn.disconnect(); next.conn.disconnect();
    old.deviceRecoveryCancel(); next.deviceRecoveryCancel();
    await srv.close();
    srv.db.close();
  });
  const raw = async (method, path, body, token) => {
    const res = await fetch(origin + path, { method, headers: { ...PROTO_HEADER, 'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, ...await res.json() };
  };
  const app = appClient(raw);
  const email = 'trusted-device@example.invalid';
  const password = 'old-mobile-recovery-pass';
  const newPassword = 'new-mobile-recovery-pass';
  assert.equal((await app('POST', '/api/signup', { email, name: '복구 시험자', password })).status, 200);
  await old.login(email, password);
  const oldToken = old.conn.token;
  assert.equal((await next.health()).trustedDeviceRecovery, true);
  await next.requestPasswordRecovery(email);
  const code = emails.at(-1).subject.match(/\b[0-9]{8}$/)?.[0];
  assert.ok(code);
  assert.deepEqual(await next.deviceRecoveryStart({ email, code, newPassword }), { state: 'waiting' });
  assert.deepEqual(await next.deviceRecoveryStatus(), { state: 'waiting' });
  await assert.rejects(next.deviceRecoveryFinish(), { code: 'recovery_device_waiting' });
  const { requests } = await old.keyReplacementRequests();
  assert.equal(requests[0].device, '새 iPhone');
  assert.deepEqual(Object.keys(requests[0]).sort(), ['device', 'expiresAt', 'requestId']);
  assert.equal((await old.approveKeyReplacement(requests[0].requestId)).approved, true);
  assert.deepEqual(await next.deviceRecoveryStatus(), { state: 'approved' });
  assert.equal((await next.deviceRecoveryFinish()).email, email);
  assert.equal((await raw('GET', '/api/me', undefined, oldToken)).status, 401);
  assert.equal((await raw('GET', '/api/me', undefined, next.conn.token)).status, 200);
  assert.deepEqual(stages[0].fields.sort(), ['code', 'device', 'email', 'publicKey', 'signPublicKey']);
  assert.ok(stages[1].fields.includes('replacementProof'));
  assert.ok(stages.every(item => !item.fields.includes('newPassword')));
});

// 폰 처음 로그인(진짜 서버 + MobileRoom): 로그인만으로는 알림 권한을 묻거나 폰 알림을 등록하지 않고,
// 알림 안내에서 [알림 켜기](allow)를 눌렀을 때 처음 묻고 등록한다. 새 계정은 처음 설정 전체, 끝낸 계정은 알림 안내만 뜬다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createRoomServer } from '../../../server/src/server.js';
import { appClient, PROTO_HEADER, TEST_KDF_N } from '../../../server/test/support/client.js';
import { DEFAULT_SERVER } from '../../src/bridge/csp.js';
import { MobileRoom } from '../../src/bridge/session.js';
import { PushFlow } from '../../src/bridge/push.js';
import { accountAfter, decideSetup } from '../../../app/core/onboarding.mjs';
import { memoryBackends, memoryPrefs, memorySecure } from '../support/fakes.mjs';

const require = createRequire(new URL('../../../server/package.json', import.meta.url));
const WebSocket = require('ws');
const password = 'first-login-fixture';

async function setup(t) {
  const srv = createRoomServer({ rateLimit: false });
  await new Promise((resolve) => srv.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${srv.server.address().port}`;
  const raw = async (method, pathname, body, token) => {
    const response = await fetch(origin + pathname, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) } });
    return { status: response.status, ...await response.json() };
  };
  const app = appClient(raw);
  const people = {};
  const admin = { email: 'admin@gmail.com', password, name: '운영자' };
  assert.equal((await app('POST', '/api/signup', admin)).status, 200);
  const adminLogin = await app('POST', '/api/login', admin);
  for (const [key, name] of [['first', '처음 폰'], ['legacy', '예전 사용자']]) {
    const email = `${key}@gmail.com`;
    const made = await app('POST', '/api/signup', { email, password, name });
    assert.equal((await app('POST', `/api/admin/users/${made.user.id}`, { status: 'active', orgAdmin: false }, adminLogin.token)).status, 200);
    people[key] = email;
    // 예전 사용자: 처음 설정 기능이 생기기 전에 만든 계정이라 서버에 onboarding 키가 없어요(가입하면 서버가 키를 적으므로 지워서 흉내).
    if (key === 'legacy') srv.db.prepare("DELETE FROM user_settings WHERE user_id = ? AND key = 'onboarding'").run(made.user.id);
  }
  const phones = [];
  const requests = [];
  const phone = ({ permission = 'prompt' } = {}) => {
    const calls = [];
    const plugin = {
      calls,
      addListener: async (name, fn) => { calls.push(`listen:${name}`); if (name === 'registration') plugin.onToken = fn; return { remove() {} }; },
      checkPermissions: async () => { calls.push('check'); return { receive: permission }; },
      requestPermissions: async () => { calls.push('request'); permission = 'granted'; return { receive: 'granted' }; },
      register: async () => { calls.push('register'); setTimeout(() => plugin.onToken?.({ value: 'f'.repeat(64) }), 0); },
    };
    const push = new PushFlow({ plugin, platform: 'ios', enabled: true });
    const backends = memoryBackends();
    const room = new MobileRoom({
      secure: memorySecure(), prefs: memoryPrefs(), openBackend: backends.open, dropBackend: backends.drop, push, kdf: { minN: TEST_KDF_N },
      WebSocket: class extends WebSocket { constructor(url) { super(origin.replace('http:', 'ws:') + new URL(url).pathname); } },
      fetch: async (url, init) => { const request = new URL(url); assert.equal(request.origin, DEFAULT_SERVER); requests.push(`${init.method} ${request.pathname}`); return fetch(origin + request.pathname + request.search, init); },
    });
    phones.push(room);
    return { room, push, plugin };
  };
  t.after(async () => { for (const room of phones) room.conn.disconnect(); await srv.close(); });
  return { people, phone, requests, srv };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 80));
const decide = async (room, push) => {
  const { settings } = await room.api('GET', '/api/me/settings');
  return decideSetup({ where: 'phone', account: settings.onboarding?.value ?? null, device: null, loaded: true, permission: push.permission, now: new Date('2026-12-06T00:00:00Z') });
};

test('폰 처음 로그인: 로그인만으로는 권한을 묻지 않고 등록하지 않으며, 새 계정은 처음 설정 전체가 뜬다', async (t) => {
  const { people, phone, requests } = await setup(t);
  const { room, push, plugin } = phone();
  await room.login(people.first, password);
  await settle();
  assert.deepEqual(plugin.calls.filter((c) => !c.startsWith('listen')), ['check']); // 확인만, 권한 창(request) 없음
  assert.equal(push.state, 'ask');
  assert.equal(requests.some((r) => r === 'POST /api/me/push'), false);
  const first = await decide(room, push);
  assert.equal(first.kind, 'full'); // 서버가 가입 때 적은 onboarding { done: false } 가 있는 새 계정
  // 알림 안내에서 [알림 켜기]: 이때 처음 묻고 등록
  assert.equal(await push.allow(), 'granted');
  await settle();
  assert.deepEqual(plugin.calls.filter((c) => !c.startsWith('listen')), ['check', 'request', 'register']);
  assert.equal(requests.filter((r) => r === 'POST /api/me/push').length, 1);
  assert.equal(push.state, 'registered');
});

test('끝낸 계정이 새 폰에서 로그인하면 알림 안내만, 이미 허용한 폰은 묻지 않고, 키 없는 기존 계정은 계정 끝남으로 저장된다', async (t) => {
  const { people, phone } = await setup(t);
  const a = phone();
  await a.room.login(people.first, password);
  await settle();
  // 첫 폰에서 처음 설정을 끝냄(Setup.jsx 가 끝에서 올리는 값)
  await a.room.api('PUT', '/api/me/settings/onboarding', { value: accountAfter(null, { profile: true, look: true, done: true }) });
  const b = phone(); // 새 폰(권한을 아직 묻지 않음)
  await b.room.login(people.first, password);
  await settle();
  assert.equal((await decide(b.room, b.push)).kind, 'device');
  const c = phone({ permission: 'granted' }); // 이미 허용한 폰
  await c.room.login(people.first, password);
  await settle();
  const done = await decide(c.room, c.push);
  assert.equal(done.kind, null);
  assert.equal(done.saveDevice.done, true);
  // 키 없는 기존 계정(서버에 onboarding 이 없음): 계정을 끝남으로 저장하라고 하고 안 뜬다
  const d = phone({ permission: 'granted' });
  await d.room.login(people.legacy, password);
  await settle();
  const legacy = await decide(d.room, d.push);
  assert.equal(legacy.kind, null);
  assert.equal(legacy.saveAccount.done, true);
});

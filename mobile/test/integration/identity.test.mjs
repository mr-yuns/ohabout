// 닫힌 채널의 [본인 확인하기]: 로그인한 채 이메일 인증번호로 비밀번호를 새로 정하고 새 로그인으로 이어 가요(실제 서버와 폰 다리).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createRoomServer } from '../../../server/src/server.js';
import { appClient, PROTO_HEADER, TEST_KDF_N } from '../../../server/test/support/client.js';
import { MobileRoom } from '../../src/bridge/session.js';
import { memoryBackends, memoryPrefs, memorySecure } from '../support/fakes.mjs';
import { until } from '../../../app/test/support/until.mjs';

const WebSocket = createRequire(new URL('../../../server/package.json', import.meta.url))('ws');
const EMAIL = 'identity@example.invalid', OLD = 'old-identity-pass-1', NEXT = 'new-identity-pass-2';

async function setup(t) {
  const mails = [], phones = [];
  const srv = createRoomServer({ accountRecoveryEnabled: true, rateLimit: false, backupDir: '', publicEmailDomains: ['example.invalid'], mailer: { send: async (m) => { mails.push(m); } } });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${srv.server.address().port}`;
  t.after(async () => { for (const p of phones) p.conn.disconnect(); await srv.close(); srv.db.close(); });
  const raw = async (method, path, body, token) => {
    const res = await fetch(origin + path, { method, headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, ...await res.json() };
  };
  const open = () => {
    const backends = memoryBackends(), secure = memorySecure(), lose = { finish: false }, answered = [];
    const p = new MobileRoom({
      secure, prefs: memoryPrefs(), openBackend: backends.open, dropBackend: backends.drop, kdf: { N: TEST_KDF_N, minN: TEST_KDF_N }, deviceName: () => 'iPhone',
      WebSocket: class extends WebSocket { constructor(url) { super(origin.replace('http:', 'ws:') + new URL(url).pathname); } },
      fetch: async (url, init) => {
        const u = new URL(url), res = await fetch(origin + u.pathname + u.search, init);
        answered.push(`${u.pathname} ${new Headers(init?.headers).get('authorization')?.replace('Bearer ', '') || ''}`);
        if (lose.finish && /recovery\/finish$|\/login$|\/prelogin$/.test(u.pathname)) throw new TypeError('fetch failed');
        return res;
      },
    });
    const said = [];
    p.on('expired', (reason) => said.push(`expired:${reason}`));
    p.on('user', (u) => said.push(u ? 'user' : 'none'));
    phones.push(p);
    return { p, said, secure, lose, answered, dropped: backends.dropped };
  };
  assert.equal((await appClient(raw)('POST', '/api/signup', { email: EMAIL, name: '확인할 사람', password: OLD })).status, 200);
  return { raw, open, mails, code: () => mails.at(-1).subject.match(/[0-9]{8}$/)[0] };
}

test('번호는 내 이메일로 가고, 맞으면 로그인 화면을 거치지 않고 새 로그인으로 이어지며 쓰던 글과 내 메모가 남아요. 다른 기기는 로그아웃돼요', async (t) => {
  const w = await setup(t), here = w.open(), other = w.open();
  await here.p.login(EMAIL, OLD);
  await other.p.login(EMAIL, OLD);
  await until(() => here.p.connected && other.p.connected, '두 기기가 붙음');
  here.p.drafts.attach('solo:s1', { read: () => ({ text: '쓰던 글' }), clear() {} });
  here.p.drafts.touch('solo:s1', false);
  await here.p.memoAdd('폰에 적어 둔 메모');
  const token = here.p.conn.token, key = here.p.vault.me.publicKey;
  here.said.length = other.said.length = 0;
  await here.p.identityStart();
  assert.deepEqual(w.mails.map((m) => m.to), [EMAIL]);
  const code = w.code(), wrong = code === '00000000' ? '11111111' : '00000000';
  await assert.rejects(here.p.identityCheck(wrong), { code: 'bad_recovery_code' });
  await assert.rejects(here.p.identityFinish(wrong, NEXT), { code: 'bad_recovery_code' });
  assert.deepEqual([here.said, here.p.conn.token], [[], token], '틀리면 로그인한 그대로');
  await here.p.identityCheck(code);
  // 마쳤다고 답하기 전에 새 로그인으로 열쇠를 한 번 맞춰요. 그래야 채널로 돌아갔을 때 '본인 확인이 필요해요'가 남아 있지 않아요
  here.answered.length = 0;
  assert.equal((await here.p.identityFinish(code, NEXT)).email, EMAIL);
  assert.ok(here.answered.includes(`/api/keys ${here.p.conn.token}`), '새 로그인으로 맞춘 뒤에 돌아와요');
  assert.deepEqual(here.said, ['user'], '로그인 화면을 거치지 않아요');
  assert.notEqual(here.p.conn.token, token);
  assert.notEqual(here.p.vault.me.publicKey, key);
  assert.deepEqual(here.p.drafts.attach('solo:s1', { read: () => null, clear() {} }), { text: '쓰던 글' });
  assert.deepEqual((await here.p.memoList()).map((m) => m.text), ['폰에 적어 둔 메모'], '새 열쇠로도 열려요');
  assert.deepEqual(here.dropped, []);
  assert.ok((await here.p.api('GET', '/api/me')).user.id);
  await until(() => other.said.includes('expired:password_recovered'), '다른 기기는 로그아웃');
  await until(() => here.p.connected, '새 로그인으로 다시 붙음');
  assert.deepEqual(here.said, ['user']);
  assert.equal(JSON.parse(here.secure.map.get('session')).token, here.p.conn.token, '앱을 껐다 켜도 새 로그인으로');
  await assert.rejects(w.open().p.login(EMAIL, OLD), { code: 'bad_login' });
});

test('마쳤다는 답을 잃고 새 비밀번호로 이어 들어가지도 못하면 까닭과 함께 로그인 화면으로 가고, 로그인하지 않았으면 번호를 보내지 않아요', async (t) => {
  const w = await setup(t), here = w.open();
  await assert.rejects(here.p.identityStart(), { code: 'session_changed' });
  assert.equal(w.mails.length, 0);
  await here.p.login(EMAIL, OLD);
  await until(() => here.p.connected, '붙음');
  await here.p.identityStart();
  here.lose.finish = true;
  here.said.length = 0;
  await assert.rejects(here.p.identityFinish(w.code(), NEXT));
  await until(() => here.said.includes('none'), '로그인 화면으로');
  assert.deepEqual(here.said, ['expired:password_recovered', 'none']);
  assert.equal(here.p.user, null);
  here.lose.finish = false;
  assert.equal((await here.p.login(EMAIL, NEXT)).email, EMAIL);
});

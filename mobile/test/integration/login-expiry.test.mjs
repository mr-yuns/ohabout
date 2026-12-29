// 로그인이 끝난 까닭을 실제 서버가 알려 주는 대로: 만료·비밀번호가 바뀐 때는 보내지 않은 글과 파일이 남고, 원격 로그아웃·사용 중지·계정 삭제 때는 지워지는지(접속해 있던 폰과 꺼져 있던 폰 모두).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createRoomServer } from '../../../server/src/server.js';
import { appClient, PROTO_HEADER, TEST_KDF_N } from '../../../server/test/support/client.js';
import { keepDisk } from '../../src/bridge/fileKeep.js';
import { MobileRoom } from '../../src/bridge/session.js';
import { diskFs } from '../support/diskFs.mjs';
import { memoryBackends, memoryPrefs, memorySecure } from '../support/fakes.mjs';
import { until } from '../../../app/test/support/until.mjs';

const WebSocket = createRequire(new URL('../../../server/package.json', import.meta.url))('ws');
const PASS = 'expiry-fixture-pass-1', NEXT = 'expiry-fixture-pass-2', TEMP = 'expiry-fixture-temp-3';

test('까닭마다 폰에 남는 것이 맞고, 남긴 것은 같은 사람이 다시 로그인하면 돌아오며 그 뒤에 계정이 없어지면 지운다', async (t) => {
  const phones = [], mails = [];
  const srv = createRoomServer({ accountDeletionEnabled: true, accountRecoveryEnabled: true, rateLimit: false, backupDir: '', publicEmailDomains: ['example.invalid'], mailer: { send: async (m) => { mails.push(m); } } });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${srv.server.address().port}`;
  t.after(async () => { for (const p of phones) p.conn.disconnect(); await srv.close(); srv.db.close(); });
  const raw = async (method, path, body, token) => {
    const res = await fetch(origin + path, { method, headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, ...await res.json() };
  };
  const app = appClient(raw), admin = { email: 'admin@example.invalid', password: PASS };
  assert.equal((await app('POST', '/api/signup', { ...admin, name: '운영자' })).status, 200);
  const { token: adminToken } = await app('POST', '/api/login', admin);
  /** 폰 하나. start() 가 앱을 새로 켠 것 */
  const device = () => {
    const secure = memorySecure(), prefs = memoryPrefs(), backends = memoryBackends(), disk = diskFs();
    const start = () => {
      const p = new MobileRoom({
        secure, prefs, openBackend: backends.open, dropBackend: backends.drop, disk: keepDisk(disk), kdf: { N: TEST_KDF_N, minN: TEST_KDF_N }, deviceName: () => 'iPhone',
        WebSocket: class extends WebSocket { constructor(url) { super(origin.replace('http:', 'ws:') + new URL(url).pathname); } },
        fetch: (url, init) => { const u = new URL(url); return fetch(origin + u.pathname + u.search, init); },
      });
      phones.push(p);
      return p;
    };
    const left = () => [[...backends.dbs.values()].some((m) => [...m.keys()].some((k) => k.startsWith('draft'))), disk.ids().length, secure.map.has('held'), secure.map.has('session')];
    return { start, left };
  };
  const erase = async (email, password) => { const p = device().start(); await p.login(email, password); assert.equal((await p.deleteAccount(password)).state, 'server_removed'); };
  const cases = {
    만료: [true, async ({ user }) => { srv.db.prepare("UPDATE sessions SET expires_at = '2020-01-01T00:00:00.000Z' WHERE user_id = ?").run(user.id); srv.purge(); }],
    password_changed: [true, async ({ mine }) => { assert.equal((await app('PATCH', '/api/me', { currentPassword: PASS, newPassword: NEXT }, mine.token)).status, 200); return NEXT; }],
    password_reset: [true, async ({ user }) => { assert.equal((await app('POST', `/api/admin/users/${user.id}/reset-password`, { tempPassword: TEMP }, adminToken)).status, 200); return null; }],
    device_removed: [false, async ({ mine }) => { for (const d of (await raw('GET', '/api/me/devices', undefined, mine.token)).devices) if (!d.current) assert.equal((await raw('DELETE', `/api/me/devices/${d.id}`, undefined, mine.token)).status, 200); }],
    disabled: [false, async ({ user }) => { assert.equal((await app('POST', `/api/admin/users/${user.id}`, { status: 'disabled' }, adminToken)).status, 200); }],
    account_deleted: [false, async ({ email }) => erase(email, PASS)],
  };
  // 로그아웃된 기기 줄에서 지우기(D-34 26번): 접속해 있어 이미 끝난 것을 안 폰도, 꺼져 있던 폰도 다음에 물을 때 지우고, 지운 뒤에야 목록이 그렇다고 해요
  const wipeRows = (password) => async ({ email }) => {
    const { token } = await app('POST', '/api/login', { email, password });
    const rows = async () => (await raw('GET', '/api/me/devices', undefined, token)).ended;
    assert.deepEqual((await rows()).map((x) => [x.device, x.state]), [['iPhone', 'kept'], ['iPhone', 'kept']], '남긴 글이 있는 동안');
    for (const x of await rows()) assert.equal((await raw('DELETE', `/api/me/devices/${x.id}`, undefined, token)).status, 200);
    assert.deepEqual((await rows()).map((x) => x.state), ['asked', 'asked'], '아직 켜지 않음');
    return async () => until(async () => (await rows()).every((x) => x.state === 'none'), '두 폰이 지웠다고 알림');
  };
  // 먼저 끝나 글을 남긴 폰: 그 뒤에 계정이 지워지거나 중지되면, 켜져 있던 폰은 앞에 올 때, 꺼져 있던 폰은 켤 때 지워요
  const later = [
    ['만료', ({ email }) => erase(email, PASS)],
    ['password_changed', ({ email }) => erase(email, NEXT)],
    ['password_changed', cases.disabled[1]],
    ['password_reset', cases.disabled[1]],
    ['password_changed', wipeRows(NEXT)],
    ['만료', wipeRows(PASS)],
  ];
  let n = 0;
  for (const [reason, [keeps, act], then] of [...Object.entries(cases), ...later.map(([first, end]) => [first, cases[first], end])]) {
    const email = `person-${n += 1}@example.invalid`;
    const { user } = await app('POST', '/api/signup', { email, password: PASS, name: '사람' });
    if (user.status !== 'active') assert.equal((await app('POST', `/api/admin/users/${user.id}`, { status: 'active' }, adminToken)).status, 200);
    const online = device(), away = device(), on = online.start(), off = away.start(), ended = [];
    on.on('expired', (r) => ended.push(r));
    for (const p of [on, off]) {
      await p.login(email, PASS);
      await until(() => p.connected, '붙음');
      await p.drafts.files.put('f1', new TextEncoder().encode('파일 내용'));
      p.drafts.attach('solo:s1', { read: () => ({ text: '쓰던 글', kept: [{ key: 'f1', name: '가.txt', size: 1 }] }), clear() {} });
      p.drafts.touch('solo:s1', false, true);
      await p.drafts.flush();
    }
    off.conn.disconnect();
    const password = await act({ user, email, mine: await app('POST', '/api/login', { email, password: PASS }) });
    if (reason === '만료') await on.api('GET', '/api/me').catch(() => {});
    await until(() => ended.length && !on.user, `${reason}: 접속해 있던 폰이 끝남`);
    if (reason !== '만료') assert.deepEqual([...new Set(ended)], [reason]);
    const back = away.start(), seen = await back.restore();
    assert.deepEqual([seen.status, seen.reason], ['expired', reason === '만료' ? undefined : reason]);
    for (const [name, d] of [['접속해 있던 폰', online], ['꺼져 있던 폰', away]]) assert.deepEqual(d.left(), keeps ? [true, 1, true, false] : [false, 0, false, false], `${reason} ${name}`);
    if (then) {
      const done = await then({ user, email });
      on.foreground();
      const again = away.start();
      assert.equal((await again.restore()).status, 'none');
      for (const [name, d] of [['앞에 온 폰', online], ['다시 켠 폰', away]]) await until(() => !d.left().some(Boolean), `${reason} 뒤 ${name}: ${d.left()}`);
      if (typeof done === 'function') await done();
      continue;
    }
    if (!keeps || password === null) continue;
    await back.login(email, password || PASS);
    assert.equal(back.drafts.attach('solo:s1', { read: () => null, clear() {} }).text, '쓰던 글', reason);
    assert.equal(new TextDecoder().decode(await back.drafts.files.read('f1')), '파일 내용', reason);
    assert.deepEqual(away.left(), [true, 1, false, true]);
  }
});

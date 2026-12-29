// 로그아웃된 기기(소유자 결정 D-34 26번): 비밀번호 변경·재설정·만료로 끝난 기기는 30일 동안 기기 목록에 "로그아웃됨"으로 남고, 눌러서 그 기기에 남은 글을 지우게 할 수 있는지.
// 지웠는지는 기기가 알려 준 것만 말하고, 다른 사람의 기기와 로그인 값은 나가지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoomServer } from '../src/server.js';
import { openDb } from '../src/db.js';
import { appClient, PROTO, PROTO_HEADER } from './support/client.js';
import { until } from './support/until.mjs';

const PASS = 'ended-device-fixture-1', NEXT = 'ended-device-fixture-2', DAY = 864e5;
const hash = (token) => createHash('sha256').update(token).digest('hex');
const PHONE = { client: 'mobile', device: 'iPhone', install: 'phone-install-0000000001' }, MAC = { client: 'mac', device: '회사 Mac', install: 'mac-install-000000000001' };

async function setup(t, options = {}) {
  let skew = 0;
  const srv = createRoomServer({ rateLimit: false, accountDeletionEnabled: true, publicEmailDomains: ['example.invalid'], mailer: { send: async () => {} }, clock: () => Date.now() + skew, ...options });
  await new Promise((done) => srv.server.listen(0, '127.0.0.1', done));
  let closed = false;
  const close = async () => { if (closed) return; closed = true; await srv.close(); srv.db.close(); };
  t.after(close);
  const origin = `http://127.0.0.1:${srv.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const res = await fetch(origin + path, { method, headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, ...await res.json() };
  };
  const app = appClient(raw);
  await app('POST', '/api/signup', { email: 'admin@example.invalid', password: PASS, name: '운영자' });
  const admin = await app('POST', '/api/login', { email: 'admin@example.invalid', password: PASS });
  let n = 0;
  const person = async () => {
    const email = `device-${n += 1}@example.invalid`;
    const { user } = await app('POST', '/api/signup', { email, password: PASS, name: '사람' });
    if (user.status !== 'active') assert.equal((await app('POST', `/api/admin/users/${user.id}`, { status: 'active' }, admin.token)).status, 200);
    return { id: user.id, email, login: async (o, password = PASS) => (await app('POST', '/api/login', { email, password, ...o })).token };
  };
  const list = async (token) => raw('GET', '/api/me/devices', undefined, token);
  const ended = async (token) => (await list(token)).ended.map((x) => [x.client, x.device, x.state]);
  const drop = async (id, token) => (await raw('DELETE', `/api/me/devices/${id}`, undefined, token)).status;
  const asked = async (tokens, wiped = []) => { const { reasons } = await raw('POST', '/api/session-ends', { sessions: tokens.map(hash), wiped: wiped.map(hash) }); return tokens.map((x) => reasons[hash(x)]); };
  const changePassword = async (token) => assert.equal((await app('PATCH', '/api/me', { currentPassword: PASS, newPassword: NEXT }, token)).status, 200);
  return { srv, raw, app, admin, person, list, ended, drop, asked, changePassword, close, later: (ms) => { skew = ms; } };
}

/** 그 로그인으로 소켓을 열고 devices.changed 를 셉니다 */
async function watch(srv, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${srv.server.address().port}/ws`), got = [];
  ws.addEventListener('message', (e) => got.push(JSON.parse(e.data).type));
  ws.addEventListener('open', () => ws.send(JSON.stringify({ type: 'auth', token, proto: PROTO })));
  await until(() => got.includes('hello'));
  const count = () => got.filter((x) => x === 'devices.changed').length;
  return { count, until: (n) => until(() => count() >= n, `devices.changed ${n}번`), close: () => ws.close() };
}

test('비밀번호를 바꾸면 잃어버린 폰이 목록에 남고, 누르면 그 폰이 다음에 물을 때 지우게 되며, 지웠다고 알려 온 뒤에만 지운 것으로 보인다', async (t) => {
  const s = await setup(t), me = await s.person();
  const phone = await me.login(PHONE), here = await me.login(MAC);
  assert.deepEqual(await s.ended(here), []);
  await s.changePassword(here);
  const r = await s.list(here);
  assert.deepEqual([r.devices.map((d) => d.client), r.ended.map((x) => [x.client, x.device, x.state])], [['mac'], [['mobile', 'iPhone', 'kept']]], '로그인한 기기와 다른 칸이라 옛 앱의 목록은 그대로');
  assert.deepEqual(Object.keys(r.ended[0]).sort(), ['client', 'createdAt', 'device', 'id', 'lastSeen', 'state']);
  assert.ok(!JSON.stringify(r).includes(hash(phone)) && !JSON.stringify(r).includes(phone), '로그인 값도 그 해시도 나가지 않음');
  assert.deepEqual(await s.asked([phone]), ['password_changed'], '누르기 전에는 지우게 하지 않음');
  assert.equal(await s.drop(r.ended[0].id, here), 200);
  assert.deepEqual([await s.ended(here), await s.asked([phone])], [[['mobile', 'iPhone', 'asked']], ['device_removed']]);
  assert.deepEqual(await s.ended(here), [['mobile', 'iPhone', 'asked']], '까닭을 받아 간 것만으로는 지웠다고 하지 않음');
  assert.equal((await s.raw('GET', '/api/me', undefined, phone)).error.detail.reason, 'device_removed', '꺼져 있던 폰이 로그인 값으로 물어도');
  assert.equal(await s.drop(r.ended[0].id, here), 200, '두 번 눌러도 같음');
  await s.asked([], [phone]);
  assert.deepEqual(await s.ended(here), [['mobile', 'iPhone', 'none']]);
  assert.ok(!s.srv.db.prepare('SELECT * FROM ended_sessions').all().some((x) => JSON.stringify(x).includes(phone)), 'DB 에도 해시만');
});

test('남는 기기: 비밀번호 변경·관리자 재설정·만료만. 스스로 로그아웃한 기기, 목록에서 로그아웃시킨 기기, 설치 번호가 없는 옛 앱은 남지 않는다', async (t) => {
  const s = await setup(t), me = await s.person();
  const go = async (o) => me.login(o);
  const here = await go(MAC), out = await go({ ...PHONE, install: 'phone-install-0000000002' }), removed = await go({ ...PHONE, install: 'phone-install-0000000003', device: '뺀 폰' });
  await s.raw('POST', '/api/logout', undefined, out);
  const row = (await s.list(here)).devices.find((d) => d.device === '뺀 폰');
  assert.equal(await s.drop(row.id, here), 200);
  assert.deepEqual([await s.ended(here), await s.asked([out, removed])], [[], ['logout', 'device_removed']]);
  const late = await go({ ...MAC, install: 'mac-install-000000000002', device: '집 Mac' }); await go({ client: 'mobile', device: '옛 앱' });
  s.srv.db.prepare("UPDATE sessions SET expires_at = '2020-01-01T00:00:00.000Z' WHERE user_id = ? AND token != ?").run(me.id, `sha256:${hash(here)}`);
  assert.deepEqual(await s.ended(here), [['mac', '집 Mac', 'kept']], '정리 전이라도 만료된 기기가 바로 보임');
  assert.deepEqual(await s.asked([late]), [undefined]);
  await s.asked([], [late]);
  assert.deepEqual(await s.ended(here), [['mac', '집 Mac', 'none']], '남은 것이 없다고 알려 온 기기');
  await s.app('POST', `/api/admin/users/${me.id}/reset-password`, {}, s.admin.token);
  const reasons = s.srv.db.prepare("SELECT reason, device FROM ended_sessions WHERE user_id = ? AND sid IS NOT NULL ORDER BY reason").all(me.id).map((x) => `${x.reason} ${x.device}`);
  assert.deepEqual(reasons, ['expired 집 Mac', 'password_reset 회사 Mac']);
});

test('다시 로그인하며 자기 옛 로그인의 해시를 보내면 그 줄만 사라지고, 그 뒤에 로그아웃해도 다시 나오지 않는다. 이름이 같은 다른 기기는 그대로', async (t) => {
  const s = await setup(t), me = await s.person();
  const phone = await me.login(PHONE), here = await me.login(MAC);
  const mineId = (await s.list(here)).devices.find((d) => d.client === 'mobile').id;
  await me.login({ ...PHONE, install: 'phone-install-0000000009' });
  await s.changePassword(here);
  assert.equal((await s.ended(here)).length, 2);
  const [gone] = (await s.list(here)).ended.filter((x) => x.id === mineId);
  const back = await me.login({ ...PHONE, ends: [hash(phone)] }, NEXT);
  assert.equal((await s.ended(here)).length, 1);
  assert.deepEqual([await s.drop(gone.id, here), await s.asked([phone])], [404, ['password_changed']], '다시 로그인하기 전에 열어 둔 목록에서 눌러도, 돌아온 기기의 글을 지우게 하지 않음');
  await s.raw('POST', '/api/logout', undefined, back);
  assert.equal((await s.ended(here)).length, 1);
});

test('백업으로 옮겨 설치 번호가 같은 새 폰이 로그인하고 로그아웃해도 잃어버린 폰의 줄은 남고, 누르면 그 줄의 로그인만 지우게 된다', async (t) => {
  const s = await setup(t), me = await s.person();
  const lost = await me.login(PHONE), here = await me.login(MAC);
  await s.changePassword(here);
  const next = await me.login({ ...PHONE, device: '새 iPhone', ends: [] }, NEXT); // 기기 보관소는 백업으로 옮겨 가지 않아 옛 로그인을 몰라요
  assert.deepEqual(await s.ended(here), [['mobile', 'iPhone', 'kept']]);
  await s.app('PATCH', '/api/me', { currentPassword: NEXT, newPassword: PASS }, here);
  assert.deepEqual((await s.ended(here)).map((x) => x[1]).sort(), ['iPhone', '새 iPhone'], '설치 번호가 같아도 한 줄로 묶지 않음');
  const row = (await s.list(here)).ended.find((x) => x.device === 'iPhone');
  await s.drop(row.id, here);
  assert.deepEqual(await s.asked([lost, next]), ['device_removed', 'password_changed'], '누르지 않은 새 폰의 글은 그대로');
  const again = await me.login({ ...PHONE, device: '새 iPhone', ends: [hash(next)] });
  await s.raw('POST', '/api/logout', undefined, again);
  assert.deepEqual(await s.ended(here), [['mobile', 'iPhone', 'asked']]);
});

test('해시는 본인의 줄에만 듣고, 이상한 값이어도 로그인은 된다. 해시를 보내지 않는 옛 앱은 설치 번호로 자기 줄을 치운다', async (t) => {
  const s = await setup(t), me = await s.person(), other = await s.person();
  const phone = await me.login(PHONE), here = await me.login(MAC);
  await s.changePassword(here);
  for (const ends of [[hash(phone)], 'x', { a: 1 }, null]) assert.ok(await other.login({ ...MAC, install: 'mac-install-000000000066', ends }));
  for (const ends of [['x'.repeat(64), null, 7], [phone]]) assert.ok(await me.login({ ...MAC, install: 'mac-install-000000000067', ends }, NEXT));
  assert.deepEqual(await s.ended(here), [['mobile', 'iPhone', 'kept']]);
  await me.login(PHONE, NEXT);
  assert.deepEqual(await s.ended(here), []);
});

test('지웠다고 알려 온 줄도 다시 누를 수 있다: 거짓으로 알렸어도 그 기기는 지우게 되고, 정말 지운 기기는 다시 알려 돌아온다', async (t) => {
  const s = await setup(t), me = await s.person();
  const phone = await me.login(PHONE), here = await me.login(MAC);
  await s.changePassword(here);
  await s.asked([], [phone]);
  const [row] = (await s.list(here)).ended;
  assert.equal(row.state, 'none');
  assert.equal(await s.drop(row.id, here), 200);
  assert.deepEqual([await s.ended(here), await s.asked([phone])], [[['mobile', 'iPhone', 'asked']], ['device_removed']]);
  await s.asked([], [phone]);
  assert.deepEqual([await s.ended(here), await s.asked([phone])], [[['mobile', 'iPhone', 'none']], ['device_removed']], '알림이 까닭을 되돌리지는 않음');
  assert.equal(await s.drop(row.id, here), 200);
  assert.deepEqual(await s.ended(here), [['mobile', 'iPhone', 'asked']], '내보낸 뒤에 지웠다고 알려 온 줄도 또 누를 수 있음');
});

test('다른 사람의 로그아웃된 기기는 보이지도, 지우게 하지도 못한다. 끝나지 않은 로그인이나 모르는 해시로 지웠다고 알려도 아무 일이 없다', async (t) => {
  const s = await setup(t), me = await s.person(), other = await s.person();
  const phone = await me.login(PHONE), here = await me.login(MAC), theirs = await other.login({ ...MAC, install: 'mac-install-000000000077' });
  await s.changePassword(here);
  const { id } = (await s.list(here)).ended[0];
  assert.deepEqual([await s.ended(theirs), await s.drop(id, theirs), await s.asked([phone])], [[], 404, ['password_changed']]);
  await s.asked([], [here, 'x'.repeat(43)]);
  assert.deepEqual([(await s.list(here)).devices.length, await s.ended(here)], [1, [['mobile', 'iPhone', 'kept']]]);
  for (const wiped of ['x', [phone], [null], { a: 1 }]) assert.equal((await s.raw('POST', '/api/session-ends', { wiped })).status, 200);
  assert.deepEqual(await s.ended(here), [['mobile', 'iPhone', 'kept']]);
});

test('30일이 지나면 줄도 사라지고(누른 줄은 누른 때부터), 누른 까닭은 1년 동안 남아 늦게 켜진 기기도 지우게 된다', async (t) => {
  const s = await setup(t), me = await s.person();
  const phone = await me.login(PHONE), second = await me.login({ ...PHONE, install: 'phone-install-0000000005', device: '둘째 폰' });
  const here = await me.login(MAC);
  await s.changePassword(here);
  s.later(20 * DAY);
  await s.drop((await s.list(here)).ended.find((x) => x.device === 'iPhone').id, here);
  s.later(31 * DAY);
  assert.deepEqual(await s.ended(here), [['mobile', 'iPhone', 'asked']], '정리 전이라도 날짜로 가림');
  s.srv.purge();
  assert.deepEqual([await s.ended(here), await s.asked([phone])], [[['mobile', 'iPhone', 'asked']], ['device_removed']]);
  s.later(51 * DAY); s.srv.purge();
  assert.deepEqual([await s.ended(here), await s.asked([phone, second])], [[], ['device_removed', undefined]], '누른 까닭은 줄이 사라진 뒤에도 알려 줌');
  assert.deepEqual(s.srv.db.prepare('SELECT * FROM ended_sessions').all().map((x) => Object.entries(x).filter(([, v]) => v !== null).map(([k]) => k)), [['token', 'reason', 'at']], '해시와 까닭과 때만, 누구의 것인지는 남지 않음');
  s.later(384 * DAY); s.srv.purge();
  assert.deepEqual(await s.asked([phone]), ['device_removed']);
  s.later(386 * DAY); s.srv.purge();
  assert.deepEqual([await s.asked([phone]), s.srv.db.prepare('SELECT COUNT(*) AS n FROM ended_sessions').get().n], [[undefined], 0]);
});

test('직접 바꾼 기기 이름: 로그인이 있는 동안과 로그아웃한 뒤 30일까지만 이어받고, 그 뒤에는 남기지 않는다', async (t) => {
  const s = await setup(t), me = await s.person();
  const names = () => s.srv.db.prepare("SELECT value FROM user_settings WHERE key LIKE 'device-label:%' ORDER BY value").all().map((r) => JSON.parse(r.value));
  const rename = async (token, name) => assert.equal((await s.raw('PATCH', `/api/me/devices/${(await s.list(token)).devices.find((d) => d.current).id}`, { name }, token)).status, 200);
  const mac = await me.login(MAC); await rename(mac, '집 Mac');
  const phone = await me.login(PHONE); await rename(phone, '출근 폰');
  s.later(20 * DAY); s.srv.purge();
  await s.app('POST', '/api/logout', undefined, phone);
  s.later(49 * DAY); s.srv.purge(); // 이름을 바꾼 지 49일, 로그아웃한 지 29일
  assert.deepEqual(names(), ['집 Mac', '출근 폰']);
  s.later(51 * DAY); s.srv.purge();
  assert.deepEqual(names(), ['집 Mac'], '로그인이 남은 기기의 이름은 그대로');
  s.later(200 * DAY); s.srv.purge(); // 서버를 오래 껐다 켜도 로그인이 남은 기기의 이름은 지우지 않음
  assert.deepEqual(names(), ['집 Mac']);
});

test('같은 설치 번호를 다른 사람이나 다른 종류의 기기가 쓰고 있어도, 로그아웃한 기기의 이름은 30일 뒤 지운다', async (t) => {
  const s = await setup(t), me = await s.person(), other = await s.person();
  const rename = async (token, name) => assert.equal((await s.raw('PATCH', `/api/me/devices/${(await s.list(token)).devices.find((d) => d.current).id}`, { name }, token)).status, 200);
  const phone = await me.login(PHONE), mac = await me.login({ ...MAC, install: PHONE.install }), theirs = await other.login(PHONE);
  await rename(phone, '내 폰'); await rename(mac, '내 Mac'); await rename(theirs, '남의 폰');
  await s.app('POST', '/api/logout', undefined, phone);
  s.later(31 * DAY); s.srv.purge();
  assert.deepEqual(s.srv.db.prepare("SELECT value FROM user_settings WHERE key LIKE 'device-label:%' ORDER BY value").all().map((r) => JSON.parse(r.value)), ['남의 폰', '내 Mac']);
});

test('기기 칸을 모르는 옛 서버가 지운 계정에 남긴 기기 이름은 다음 정리에서 지운다. 까닭은 그대로', async (t) => {
  const s = await setup(t), me = await s.person();
  const phone = await me.login(PHONE), here = await me.login(MAC); await s.changePassword(here);
  s.srv.db.prepare("UPDATE ended_sessions SET reason = 'account_deleted'").run(); s.srv.db.prepare('UPDATE ended_sessions SET user_id = NULL').run(); // 옛 서버의 계정 삭제
  s.srv.purge();
  assert.equal(s.srv.db.prepare('SELECT COUNT(*) AS n FROM ended_sessions WHERE COALESCE(sid, client, device, label, install, created_at, last_seen) IS NOT NULL').get().n, 0);
  assert.deepEqual(await s.asked([phone]), ['account_deleted']);
});

test('사용이 중지되거나 계정이 지워지면 기기 줄도 없다(지운 계정의 기기 이름은 남기지 않음)', async (t) => {
  const s = await setup(t), me = await s.person();
  await me.login(PHONE); const here = await me.login(MAC); await s.changePassword(here);
  await s.app('POST', `/api/admin/users/${me.id}`, { status: 'disabled' }, s.admin.token);
  await s.app('POST', `/api/admin/users/${me.id}`, { status: 'active' }, s.admin.token);
  assert.deepEqual(await s.ended(await me.login(MAC, NEXT)), []);
  s.srv.eraseAccount(me.id);
  assert.deepEqual(s.srv.db.prepare("SELECT COUNT(*) AS n FROM ended_sessions WHERE device IS NOT NULL OR label IS NOT NULL OR install IS NOT NULL OR sid IS NOT NULL").get().n, 0);
});

test('바뀐 이름으로 보이고, 끝남·누름·지움은 본인의 열린 기기에만 바로 알린다', async (t) => {
  const s = await setup(t), me = await s.person(), other = await s.person();
  const phone = await me.login(PHONE), here = await me.login(MAC), theirs = await other.login({ ...MAC, install: 'mac-install-000000000078' });
  const id = (await s.list(here)).devices.find((d) => d.client === 'mobile').id;
  await s.raw('PATCH', `/api/me/devices/${id}`, { name: '내 폰' }, here);
  const mine = await watch(s.srv, here), away = await watch(s.srv, theirs);
  t.after(() => { mine.close(); away.close(); });
  await s.changePassword(here);
  assert.deepEqual(await s.ended(here), [['mobile', '내 폰', 'kept']]);
  for (const act of [() => s.drop(id, here), () => s.asked([], [phone])]) { const before = mine.count(); await act(); await mine.until(before + 1); }
  assert.equal(away.count(), 0);
});

test('기기 칸이 없던 DB도 그대로 열리고, 그 칸을 모르는 옛 서버로 되돌려 적은 줄이 섞여도 된다', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ended-device-')), dbPath = join(dir, 'room.db');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const old = openDb(dbPath);
  old.exec('DROP TABLE ended_sessions; CREATE TABLE ended_sessions (token TEXT PRIMARY KEY, reason TEXT NOT NULL, at TEXT NOT NULL, user_id INTEGER)');
  old.close();
  const s = await setup(t, { dbPath, backupDir: '' }), me = await s.person();
  const phone = await me.login(PHONE), here = await me.login(MAC);
  s.srv.db.prepare('INSERT OR REPLACE INTO ended_sessions (token, reason, at, user_id) VALUES (?, ?, ?, ?)').run('sha256:back', 'password_changed', new Date().toISOString(), me.id);
  await s.changePassword(here);
  assert.deepEqual([await s.ended(here), await s.asked([phone])], [[['mobile', 'iPhone', 'kept']], ['password_changed']]);
});

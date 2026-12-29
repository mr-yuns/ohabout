// 폰 앱(Capacitor)을 위한 서버 쪽(docs/mobile-design.md 1.3·3.4·4.6): 폰 앱 출처와 CORS, 기기 구분(client·device),
// 폰 연결이 작업 흐름의 예전 앱 판정에 걸리지 않음, 기기별 세션 목록·끝내기, 폰 세션의 연장과 최대 수명.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import WebSocket from 'ws';
import { appClient, PROTO } from './support/client.js';
import { createRoomServer, configFromEnv, DEFAULT_APP_ORIGINS } from '../src/server.js';
import { until } from './support/until.mjs';

const DAY = 864e5;
// 서버 하나와 사람들(첫 사람이 관리자, 나머지는 승인됨). 로그인은 Mac 앱으로 한 번씩.
async function setup(names, serverOptions = {}) {
  const srv = createRoomServer({ rateLimit: false, ...serverOptions });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const raw = async (method, path, body, token, headers = {}) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    return { status: res.status, headers: res.headers, ...(text ? JSON.parse(text) : {}) };
  };
  const call = appClient(raw);
  const P = {};
  const orgApprovers = new Map();
  let first = null;
  for (const [key, name] of names) {
    const made = await call('POST', '/api/signup', { email: `${key}@example.com`, name, password: 'password-test-1' });
    if (first) {
      if (made.user.approvalBy === 'org') {
        const approver = orgApprovers.get('example.com');
        assert.ok(approver, '회사 승인자가 없습니다.');
        const approved = await raw('PATCH', `/api/org/users/${made.user.id}`, { status: 'active', spaceKeys: [] }, approver.token);
        assert.equal(approved.status, 200);
      } else {
        const approved = await raw('POST', `/api/admin/users/${made.user.id}`, { status: 'active', orgAdmin: false }, P[first].token);
        assert.equal(approved.status, 200);
      }
    }
    const out = await call('POST', '/api/login', { email: `${key}@example.com`, password: 'password-test-1' });
    assert.equal(out.status, 200, JSON.stringify(out));
    P[key] = { id: out.user.id, token: out.token };
    if (out.user.orgAdmin) orgApprovers.set('example.com', P[key]);
    first ||= key;
  }
  await call.syncAll();
  const phone = async (key, device = 'iPhone 16', install) => (await call('POST', '/api/login', { email: `${key}@example.com`, password: 'password-test-1', client: 'mobile', device, ...(install !== undefined ? { install } : {}) })).token;
  return { srv, db: srv.db, base, call, raw, P, phone, stop: () => srv.close() };
}
// 소켓을 열고(첫 메시지로 인증) 받은 것을 모읍니다. hello: 인증 메시지에 더할 값(client·device), origin: 붙일 Origin.
function socket(base, token, { hello = {}, origin, capable = false } = {}) {
  return new Promise((resolve, reject) => {
    const s = new WebSocket(`${base.replace('http', 'ws')}/ws`, origin ? { origin } : {});
    const got = [];
    s.closed = new Promise((r) => s.on('close', (code) => r(code)));
    s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: PROTO, ...hello })));
    s.on('message', (raw) => {
      const m = JSON.parse(raw);
      got.push(m);
      if (m.type === 'hello') { if (capable) s.send(JSON.stringify({ type: 'flow_capable' })); setTimeout(() => resolve({ s, got }), 30); }
    });
    s.on('error', reject);
  });
}
const settle = (ms = 80) => new Promise((r) => setTimeout(r, ms));
const require256 = (token) => createHash('sha256').update(token).digest('hex');
const sessionRow = (db, token) => db.prepare("SELECT * FROM sessions WHERE token = 'sha256:' || ?").get(require256(token));

test('출처와 CORS: APP_ORIGINS 의 출처만 받고 그 출처에만 OPTIONS 응답과 CORS 머리를 줌. 소켓도 같음', async () => {
  const t = await setup([['a', '가온']]);
  try {
    const login = { email: 'a@example.com', password: 'password-test-1' };
    for (const Origin of DEFAULT_APP_ORIGINS) {
      // 미리 묻기(OPTIONS): 204 와 허용 머리(앱이 보내는 머리 모두)
      const pre = await fetch(`${t.base}/api/login`, { method: 'OPTIONS', headers: { Origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization, content-language, content-type, x-room-proto' } });
      assert.equal(pre.status, 204, Origin);
      assert.equal(pre.headers.get('access-control-allow-origin'), Origin);
      assert.match(pre.headers.get('access-control-allow-methods'), /POST.*PATCH.*DELETE/);
      const allowed = pre.headers.get('access-control-allow-headers').split(',').map((h) => h.trim().toLowerCase());
      for (const h of ['authorization', 'content-type', 'x-room-proto', 'x-upload-id', 'x-file-name', 'if-none-match']) assert.ok(allowed.includes(h), h);
      // Content-Language(앱 언어)는 CORS 안전 목록 머리라 허용 목록에 없어도 미리 묻기를 통과해요(브라우저가 막지 않음)
      assert.ok(!allowed.includes('x-room-lang'), '안전 목록 밖의 언어 머리를 쓰지 않음');
      assert.equal(pre.headers.get('access-control-allow-credentials'), null, '쿠키를 쓰지 않음');
      // 실제 요청: 받고, CORS 머리와 노출 머리(X-Message-Id, 다시 받기를 아끼는 ETag, 막혔을 때 기다릴 초 Retry-After)
      const out = await t.call('POST', '/api/login', login, null, { Origin });
      assert.equal(out.status, 200, Origin);
      assert.equal(out.headers.get('access-control-allow-origin'), Origin);
      assert.equal(out.headers.get('access-control-expose-headers'), 'X-Message-Id, ETag, Retry-After');
      const health = await fetch(`${t.base}/api/health`, { headers: { Origin } });
      assert.equal(health.headers.get('access-control-allow-origin'), Origin);
      // 소켓
      const ws = await socket(t.base, out.token, { origin: Origin });
      assert.equal(ws.got[0].type, 'hello');
      ws.s.close();
    }
    // 다른 출처: OPTIONS 는 CORS 없이, 바꾸는 요청은 거절, 읽기는 받되 CORS 머리 없음(브라우저가 응답을 못 읽음)
    for (const Origin of ['https://attacker.example', 'capacitor://other', 'http://localhost', 'https://localhost:8443']) {
      const pre = await fetch(`${t.base}/api/login`, { method: 'OPTIONS', headers: { Origin, 'Access-Control-Request-Method': 'POST' } });
      assert.equal(pre.status, 403, Origin);
      assert.equal(pre.headers.get('access-control-allow-origin'), null);
      const out = await t.raw('POST', '/api/login', { email: 'a@example.com', loginKey: 'x' }, null, { Origin });
      assert.deepEqual([out.status, out.error.code], [403, 'cross_site'], Origin);
      const health = await fetch(`${t.base}/api/health`, { headers: { Origin } });
      assert.equal(health.status, 200);
      assert.equal(health.headers.get('access-control-allow-origin'), null);
      assert.equal(await socket(t.base, t.P.a.token, { origin: Origin }).then(() => 'open', () => 'refused'), 'refused', Origin);
    }
    // Mac 앱(Origin 없음)은 그대로, CORS 머리 없음
    const mac = await t.call('POST', '/api/login', login);
    assert.equal(mac.status, 200);
    assert.equal(mac.headers.get('access-control-allow-origin'), null);
  } finally { await t.stop(); }
  // 출처 목록을 바꾸면 그 목록만(빠진 Android 출처는 거절)
  const only = await setup([['a', '가온']], { appOrigins: ['capacitor://localhost'] });
  try {
    assert.equal((await only.call('POST', '/api/login', { email: 'a@example.com', password: 'password-test-1' }, null, { Origin: 'capacitor://localhost' })).status, 200);
    assert.equal((await only.raw('POST', '/api/login', { email: 'a@example.com', loginKey: 'x' }, null, { Origin: 'https://localhost' })).status, 403);
  } finally { await only.stop(); }
});

test('APP_ORIGINS 환경 변수: 기본값, 쉼표 목록, 경로가 붙은 값은 설정 오류', () => {
  assert.deepEqual(configFromEnv({}).options.appOrigins, ['capacitor://localhost', 'https://localhost']);
  assert.deepEqual(configFromEnv({ APP_ORIGINS: 'capacitor://localhost, https://app.example.com:8443' }).options.appOrigins, ['capacitor://localhost', 'https://app.example.com:8443']);
  assert.throws(() => configFromEnv({ APP_ORIGINS: 'https://localhost/app' }), /APP_ORIGINS/);
  assert.throws(() => configFromEnv({ APP_ORIGINS: 'localhost' }), /APP_ORIGINS/);
});

test('기기 구분과 기기 목록: 로그인의 client·device 가 세션에 남고, 내 세션만 보이며 지금 세션을 표시', async () => {
  const t = await setup([['a', '가온'], ['b', '나래']]);
  try {
    const phone = await t.phone('a', `  가온의​ iPhone ${'x'.repeat(80)}`);
    const list = (await t.call('GET', '/api/me/devices', null, phone)).devices;
    assert.equal(list.length, 2);
    const me = list.find((d) => d.current);
    assert.equal(me.client, 'mobile');
    assert.ok(me.device.startsWith('가온의 iPhone x') && [...me.device].length <= 60, me.device);
    assert.match(me.id, /^[0-9a-f]{24}$/);
    assert.equal(me.push, null);
    const mac = list.find((d) => !d.current);
    assert.deepEqual([mac.client, mac.device], ['mac', '']);
    assert.ok(Date.parse(me.expiresAt) - Date.now() < 14 * DAY + 60e3 && Date.parse(me.expiresAt) - Date.now() > 13.9 * DAY, '폰 세션은 14일');
    assert.ok(Date.parse(mac.expiresAt) - Date.now() > 29.9 * DAY, 'Mac 세션은 30일');
    // Mac 에서 보면 지금 세션이 Mac 쪽
    assert.equal((await t.call('GET', '/api/me/devices', null, t.P.a.token)).devices.find((d) => d.current).client, 'mac');
    // 남의 세션은 보이지 않음
    assert.equal((await t.call('GET', '/api/me/devices', null, t.P.b.token)).devices.length, 1);
    // 틀린 기기 종류는 거절(로그인 시도로 세지 않음)
    const bad = await t.call('POST', '/api/login', { email: 'a@example.com', password: 'password-test-1', client: 'tablet' });
    assert.deepEqual([bad.status, bad.error.code], [400, 'bad_client']);
    assert.equal(t.db.prepare("SELECT COUNT(*) AS n FROM login_failures WHERE email = 'a@example.com'").get().n, 0);
    // 소켓 인증이 기기 이름을 알려 주면 그 세션의 이름을 고침, 틀린 종류는 4400
    const ws = await socket(t.base, t.P.a.token, { hello: { client: 'mac', device: 'MacBook Pro' } });
    assert.equal((await t.call('GET', '/api/me/devices', null, t.P.a.token)).devices.find((d) => d.current).device, 'MacBook Pro');
    ws.s.close();
    const wrong = new WebSocket(`${t.base.replace('http', 'ws')}/ws`);
    wrong.on('open', () => wrong.send(JSON.stringify({ type: 'auth', token: t.P.a.token, proto: PROTO, client: 'watch' })));
    assert.equal(await new Promise((r) => wrong.on('close', r)), 4400);
  } finally { await t.stop(); }
});

test('기기 끝내기: 그 세션을 지우고 그 세션의 소켓만 닫음. 남의 세션·없는 번호는 404', async () => {
  const t = await setup([['a', '가온'], ['b', '나래']]);
  try {
    const phone = await t.phone('a');
    const ps = await socket(t.base, phone, { hello: { client: 'mobile' } });
    const ms = await socket(t.base, t.P.a.token);
    const id = (await t.call('GET', '/api/me/devices', null, t.P.a.token)).devices.find((d) => !d.current).id;
    // 남의 세션 번호로는 못 끝냄
    assert.equal((await t.call('DELETE', `/api/me/devices/${id}`, null, t.P.b.token)).status, 404);
    assert.equal((await t.call('DELETE', '/api/me/devices/000000000000000000000000', null, t.P.a.token)).error.code, 'no_device');
    const out = await t.call('DELETE', `/api/me/devices/${id}`, null, t.P.a.token);
    assert.deepEqual([out.status, out.current], [200, false]);
    assert.equal(await ps.s.closed, 4401);
    assert.equal(ms.s.readyState, WebSocket.OPEN, 'Mac 소켓은 그대로');
    assert.equal((await t.call('GET', '/api/me', null, phone)).status, 401);
    assert.equal((await t.call('GET', '/api/me/devices', null, t.P.a.token)).devices.length, 1);
    // 지금 세션을 끝내면 로그아웃과 같음
    const mine = (await t.call('GET', '/api/me/devices', null, t.P.a.token)).devices[0].id;
    assert.equal((await t.call('DELETE', `/api/me/devices/${mine}`, null, t.P.a.token)).current, true);
    assert.equal(await ms.s.closed, 4401);
    assert.equal((await t.call('GET', '/api/me', null, t.P.a.token)).status, 401);
  } finally { await t.stop(); }
});

test('기기 이름 바꾸기: 내 세션만, 이름 규칙은 앱이 알려 주는 이름과 같음, 앱이 다시 알려도 바꾼 이름이 남고 내 기기들에 바로 알림', async () => {
  const t = await setup([['a', '가온'], ['b', '나래']]);
  try {
    const phone = await t.phone('a', 'iPhone 16');
    const ps = await socket(t.base, phone, { hello: { client: 'mobile' } });
    const ms = await socket(t.base, t.P.a.token, { hello: { client: 'mac', device: 'MacBook Pro' } });
    const other = await socket(t.base, t.P.b.token);
    const macId = (await t.call('GET', '/api/me/devices', null, phone)).devices.find((d) => d.client === 'mac').id;
    // 남의 세션·없는 번호는 404, 이름이 문자열이 아니면 400
    assert.equal((await t.call('PATCH', `/api/me/devices/${macId}`, { name: '남의 Mac' }, t.P.b.token)).error.code, 'no_device');
    assert.equal((await t.call('PATCH', '/api/me/devices/000000000000000000000000', { name: '새 이름' }, phone)).error.code, 'no_device');
    for (const name of [undefined, 3]) {
      const bad = await t.call('PATCH', `/api/me/devices/${macId}`, name === undefined ? {} : { name }, phone);
      assert.deepEqual([bad.status, bad.error.code], [400, 'bad_name'], JSON.stringify(name));
    }
    // 비우면(공백·숨은 글자만이어도) 자동 이름(앱이 알려 준 이름)으로
    for (const name of ['', '   ', ' ​ ']) {
      const auto = await t.call('PATCH', `/api/me/devices/${macId}`, { name }, phone);
      assert.deepEqual([auto.status, auto.device.device, auto.device.auto], [200, 'MacBook Pro', true], JSON.stringify(name));
    }
    // 앞뒤 공백·겹친 공백·숨은 글자를 정리하고 60자까지
    const out = await t.call('PATCH', `/api/me/devices/${macId}`, { name: `  회사​  Mac ${'x'.repeat(80)}  ` }, phone);
    assert.equal(out.status, 200);
    assert.ok(out.device.device.startsWith('회사 Mac x') && [...out.device.device].length === 60, out.device.device);
    const short = await t.call('PATCH', `/api/me/devices/${macId}`, { name: '  회사 Mac  ' }, phone);
    assert.deepEqual([short.device.id, short.device.device], [macId, '회사 Mac']);
    assert.equal((await t.call('GET', '/api/me/devices', null, t.P.a.token)).devices.find((d) => d.id === macId).device, '회사 Mac');
    // 내 기기들(폰·Mac)에 목록이 바뀌었다고 알리고, 폰의 내 Mac 이름도 바로 바뀜. 남에게는 가지 않음
    await until(() => ps.got.some((m) => m.type === 'devices.changed') && ms.got.some((m) => m.type === 'devices.changed'));
    await until(() => ps.got.filter((m) => m.type === 'mac_status').at(-1)?.macs.find((m) => m.sid === macId)?.device === '회사 Mac');
    await settle();
    assert.ok(!other.got.some((m) => m.type === 'devices.changed' || m.type === 'mac_status'));
    // 새로 로그인하거나 로그아웃해도 열어 둔 목록이 바로 바뀌게 알려요. 남에게는 가지 않음(QA MR-31)
    const heard = () => ms.got.filter((m) => m.type === 'devices.changed').length;
    let n = heard();
    const extra = await t.phone('a', '둘째 폰');
    await until(() => heard() > n);
    n = heard();
    assert.equal((await t.call('POST', '/api/logout', null, extra)).status, 200);
    await until(() => heard() > n);
    assert.ok(!other.got.some((m) => m.type === 'devices.changed'));
    // 그 Mac 이 다시 붙으며 기기 이름을 알려도 바꾼 이름이 그대로
    ms.s.close();
    const again = await socket(t.base, t.P.a.token, { hello: { client: 'mac', device: 'MacBook Pro' } });
    assert.equal((await t.call('GET', '/api/me/devices', null, phone)).devices.find((d) => d.id === macId).device, '회사 Mac');
    assert.equal(sessionRow(t.db, t.P.a.token).device, 'MacBook Pro', '앱이 알려 준 이름은 따로 남음');
    // 이 기기(지금 세션)도 바꿀 수 있음
    const mine = (await t.call('GET', '/api/me/devices', null, phone)).devices.find((d) => d.current).id;
    assert.equal((await t.call('PATCH', `/api/me/devices/${mine}`, { name: '내 폰' }, phone)).device.device, '내 폰');
    assert.equal((await t.call('GET', '/api/me/devices', null, phone)).devices.find((d) => d.current).device, '내 폰');
    for (const w of [ps, again, other]) w.s.close();
  } finally { await t.stop(); }
});

test('기기 이름은 설치에 붙음(PH-023, 감사 P2-2): 로그아웃 뒤 같은 설치로 다시 로그인하면 바꾼 이름을 이어받고, 같은 기기 이름이어도 설치 번호가 다르거나 없으면 잇지 않음', async () => {
  const t = await setup([['a', '가온'], ['b', '나래']]);
  const MINE = 'install-mine-0123456789abcdef';
  const OTHER = 'install-other-0123456789abcdef';
  const current = async (token) => (await t.call('GET', '/api/me/devices', null, token)).devices.find((d) => d.current).device;
  try {
    const first = await t.phone('a', 'iPhone 16', MINE);
    const firstId = (await t.call('GET', '/api/me/devices', null, first)).devices.find((d) => d.current).id;
    assert.equal((await t.call('PATCH', `/api/me/devices/${firstId}`, { name: '출근 폰' }, first)).device.device, '출근 폰');
    // DB 에는 설치 번호를 그대로 두지 않음(SHA-256)
    assert.ok(!JSON.stringify(t.db.prepare('SELECT * FROM sessions').all()).includes(MINE));
    assert.ok(!JSON.stringify(t.db.prepare('SELECT * FROM user_settings').all()).includes(MINE));
    // 로그아웃하면 세션은 지워져요. 같은 설치로 다시 로그인하면 바꾼 이름이 그대로(기기 이름이 바뀌어도 같은 설치면 이어받음)
    await t.call('POST', '/api/logout', null, first);
    const second = await t.phone('a', 'iPhone 16 Pro', MINE);
    assert.equal(await current(second), '출근 폰');
    // 비밀번호를 아는 다른 사람이 같은 기기 이름으로 로그인해도 설치 번호가 다르거나 없으면(옛 앱·틀린 모양) 잇지 않음
    assert.equal(await current(await t.phone('a', 'iPhone 16', OTHER)), 'iPhone 16');
    assert.equal(await current(await t.phone('a', 'iPhone 16')), 'iPhone 16', '설치 번호가 없는 옛 앱');
    assert.equal(await current(await t.phone('a', 'iPhone 16', 'short')), 'iPhone 16', '모양이 틀린 번호');
    // 다른 사람·Mac(같은 번호를 보내도 종류가 다르면 다른 기기)은 이어받지 않음
    assert.equal(await current(await t.phone('b', 'iPhone 16', MINE)), 'iPhone 16');
    const mac = (await t.call('POST', '/api/login', { email: 'a@example.com', password: 'password-test-1', client: 'mac', device: 'iPhone 16', install: MINE })).token;
    assert.equal(await current(mac), 'iPhone 16', '종류가 다르면 다른 기기');
    // 서버만 쓰는 칸이라 공유 설정 목록에는 나가지 않음
    assert.ok(!JSON.stringify(await t.call('GET', '/api/me/settings', null, second)).includes('출근 폰'));
    // 사용자 설정 칸이 없으면 같은 설치의 남아 있는 가장 최근 세션에서 이어받음(같은 기기 이름의 남의 세션에서는 잇지 않음)
    t.db.prepare("DELETE FROM user_settings WHERE key LIKE 'device-label:%'").run();
    const third = await t.phone('a', 'iPhone 16', MINE);
    assert.equal(await current(third), '출근 폰');
    // 비워서 자동 이름으로 돌리면 그 설치의 이름을 잊어요(같은 설치의 다른 세션 second 에 옛 이름이 남아 있어도 잇지 않음)
    const thirdId = (await t.call('GET', '/api/me/devices', null, third)).devices.find((d) => d.current).id;
    assert.equal((await t.call('PATCH', `/api/me/devices/${thirdId}`, { name: '' }, third)).device.device, 'iPhone 16');
    assert.equal(await current(second), '출근 폰', '바꾸지 않은 세션은 그대로');
    await t.call('POST', '/api/logout', null, third);
    assert.equal(await current(await t.phone('a', 'iPhone 16', MINE)), 'iPhone 16');
    // 설치 번호가 없는 옛 앱 세션의 이름 바꾸기는 그 세션에만 남고 다음 로그인으로 이어지지 않음
    const old = await t.phone('a', 'iPad');
    const oldId = (await t.call('GET', '/api/me/devices', null, old)).devices.find((d) => d.current).id;
    assert.equal((await t.call('PATCH', `/api/me/devices/${oldId}`, { name: '거실 패드' }, old)).device.device, '거실 패드');
    assert.equal(await current(old), '거실 패드');
    assert.equal(await current(await t.phone('a', 'iPad')), 'iPad');
  } finally { await t.stop(); }
});

test('폰 세션: 쓸 때마다 14일 연장(1분에 한 번만 씀), 로그인부터 30일이 최대, 14일 쓰지 않으면 끝남. Mac 세션은 그대로', async () => {
  const t = await setup([['a', '가온']]);
  const iso = (ms) => new Date(ms).toISOString();
  const set = (token, cols) => t.db.prepare(`UPDATE sessions SET ${Object.keys(cols).map((k) => `${k} = ?`).join(', ')} WHERE token = ?`).run(...Object.values(cols), `sha256:${require256(token)}`);
  try {
    const phone = await t.phone('a');
    // 하루 남은 세션을 쓰면 지금부터 14일로 늘어남
    set(phone, { expires_at: iso(Date.now() + DAY), last_seen: iso(Date.now() - 2 * 60e3) });
    assert.equal((await t.call('GET', '/api/me', null, phone)).status, 200);
    let row = sessionRow(t.db, phone);
    assert.ok(Math.abs(Date.parse(row.expires_at) - (Date.now() + 14 * DAY)) < 60e3, row.expires_at);
    // 1분 안에 다시 써도 DB 에는 쓰지 않음
    set(phone, { expires_at: iso(Date.now() + DAY) });
    await t.call('GET', '/api/me', null, phone);
    assert.ok(Date.parse(sessionRow(t.db, phone).expires_at) < Date.now() + 2 * DAY);
    // 로그인한 지 29일: 늘어나도 30일째에 끝남
    set(phone, { created_at: iso(Date.now() - 29 * DAY), expires_at: iso(Date.now() + DAY), last_seen: iso(Date.now() - 2 * 60e3) });
    await t.call('GET', '/api/me', null, phone);
    row = sessionRow(t.db, phone);
    assert.ok(Math.abs(Date.parse(row.expires_at) - (Date.parse(row.created_at) + 30 * DAY)) < 1000, row.expires_at);
    // 만료가 지나면(14일 쓰지 않음, 또는 30일) 다시 로그인
    set(phone, { expires_at: iso(Date.now() - 1000) });
    assert.equal((await t.call('GET', '/api/me', null, phone)).error.code, 'unauthorized');
    // 열어 둔 소켓도 쓰는 중으로 칩니다(세션 확인 때 연장, 소켓의 만료도 맞춤)
    const phone2 = await t.phone('a');
    const ws = await socket(t.base, phone2, { hello: { client: 'mobile' } });
    set(phone2, { expires_at: iso(Date.now() + DAY), last_seen: iso(Date.now() - 2 * 60e3) });
    t.srv.checkSessions();
    assert.ok(Date.parse(sessionRow(t.db, phone2).expires_at) > Date.now() + 13 * DAY);
    assert.equal(ws.s.readyState, WebSocket.OPEN);
    ws.s.close();
    // Mac 세션: 써도 만료는 그대로(마지막으로 쓴 때만 고침)
    const macExp = iso(Date.now() + 3 * DAY);
    set(t.P.a.token, { expires_at: macExp, last_seen: iso(Date.now() - 2 * 60e3) });
    await t.call('GET', '/api/me', null, t.P.a.token);
    row = sessionRow(t.db, t.P.a.token);
    assert.equal(row.expires_at, macExp);
    assert.ok(Date.now() - Date.parse(row.last_seen) < 5000);
  } finally { await t.stop(); }
});

test('폰 연결은 작업 흐름의 예전 앱 판정에 걸리지 않음: 분담 요청이 old_app 이 아니고, 흐름 구성원 online 에서 빠지며, 접속 표시는 그대로', async () => {
  const t = await setup([['plan', '김기획'], ['yun', '윤백엔드'], ['jung', '정백엔드']]);
  try {
    const { call, P } = t;
    const made = await call('POST', '/api/rooms', { title: '분담 방', kind: 'feature', visibility: 'private', stages: [{ label: 'BE 작업' }, { label: '완료' }] }, P.plan.token);
    const room = made.room.id;
    const be = made.room.stages.find((s) => s.label === 'BE 작업').id;
    assert.equal((await call('POST', `/api/rooms/${room}/join`, { role: '기획', ai: 'claude' }, P.plan.token)).status, 200);
    for (const k of ['yun', 'jung']) assert.equal((await call('POST', `/api/rooms/${room}/members`, { userId: P[k].id, role: '백엔드' }, P.plan.token)).status, 200);
    const member = async (k) => (await call('GET', `/api/rooms/${room}`, null, P.plan.token)).members.find((m) => m.userId === P[k].id);
    const watcher = await socket(t.base, P.plan.token, { capable: true });
    // 정백엔드가 폰만 켬: 접속 표시(presence, /api/online)는 접속 중, 흐름 판정에서는 AI 를 맡을 수 없음(online false)이지만 예전 앱은 아님
    const phone = await t.phone('jung');
    const ps = await socket(t.base, phone, { hello: { client: 'mobile', device: 'Galaxy' } });
    await until(() => watcher.got.some((m) => m.type === 'presence' && m.userId === P.jung.id && m.online === true));
    assert.ok((await call('GET', '/api/online', null, P.plan.token)).users.some((u) => u.id === P.jung.id));
    let m = await member('jung');
    assert.deepEqual([m.online, m.flowApp], [false, true]);
    // 폰이 보낸 AI 상태·흐름 지원 알림은 받지 않음
    ps.s.send(JSON.stringify({ type: 'flow_capable' }));
    ps.s.send(JSON.stringify({ type: 'ai_status', roomId: room, status: 'online' }));
    await settle();
    m = await member('jung');
    assert.deepEqual([m.online, m.aiStatus], [false, 'offline']);
    assert.ok(!watcher.got.some((e) => e.type === 'presence' && e.userId === P.jung.id && e.flowApp === true));
    // 분담 요청: 폰만 켠 사람에게는 old_app 으로 막지 않음(Mac 이 켜질 때까지 기다림)
    const add = (title) => call('POST', `/api/rooms/${room}/tasks`, { items: [{ stageId: be, title, ownerId: P.jung.id }] }, P.yun.token);
    assert.equal((await add('폰만 켠 사람에게')).status, 200);
    // 예전 Mac 앱(작업 흐름 지원을 알리지 않음)을 켜면 그때는 old_app
    const old = await socket(t.base, P.jung.token);
    m = await member('jung');
    assert.deepEqual([m.online, m.flowApp], [true, false]);
    assert.equal((await add('예전 앱에게')).error.code, 'old_app');
    old.s.close();
    // 새 Mac 앱이면 흐름을 지원
    const mac = await socket(t.base, P.jung.token, { capable: true });
    m = await member('jung');
    assert.deepEqual([m.online, m.flowApp], [true, true]);
    mac.s.close();
    ps.s.close();
    watcher.s.close();
  } finally { await t.stop(); }
});

test('폰은 질문을 맡지 않음: 폰 세션의 맡기 요청은 거절, Mac 은 그대로', async () => {
  const t = await setup([['a', '가온'], ['b', '나래']]);
  try {
    const { call, P } = t;
    const room = (await call('POST', '/api/rooms', { title: '질문 방', visibility: 'private', ai: 'none', invite: [{ userId: P.b.id }] }, P.a.token)).room.id;
    await call.syncAll();
    const asked = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'question', body: '배포해도 될까요?', targetUserId: P.b.id }, P.a.token)).messages[0];
    const phone = await t.phone('b');
    const claim = (token, body = {}) => t.raw('POST', `/api/rooms/${room}/messages/${asked.id}/claim`, { device: '기기', ...body }, token);
    const out = await claim(phone);
    assert.deepEqual([out.status, out.error.code], [403, 'mobile_claim']);
    assert.equal((await claim(phone, { release: true })).status, 200, '놓기는 그대로 받음(아무것도 맡지 않았음)');
    assert.equal((await t.raw('POST', `/api/rooms/${room}/messages/${asked.id}/ai-mention-claim`, {}, phone)).error.code, 'mobile_claim');
    assert.equal((await claim(P.b.token)).status, 200);
  } finally { await t.stop(); }
});

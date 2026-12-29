// 자동화된 남용(여러 계정·스크립트가 몰아서 부르기)에 버티는지: 계산 비용 상한·주소 묶기·표 크기 상한처럼 서버를 띄우지 않고 볼 수 있는 것.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GLOB_STARS_MAX, cleanGhRule, ghBranchMatch } from '../src/hookPresets/github.mjs';

// 몇 배 오래 걸리는지. 벽시계가 아니라 쓴 CPU 시간을 번갈아 재서 가장 짧은 것끼리 견줘요: 바쁜 컴퓨터에서도 배수는 그대로예요(app/test/svcHiddenText.test.mjs 와 같은 방법).
// 1ms 가 안 되는 것은 1ms 로 봐요. 잘못 짜면 몇십~몇백 배라 limit 배면 넉넉해요
const cpuMs = (fn) => { const at = process.cpuUsage(); fn(); const { user, system } = process.cpuUsage(at); return (user + system) / 1e3; };
function times(base, work, limit) {
  let [least, most, ratio, spent] = [Infinity, Infinity, Infinity, 0];
  for (let i = 0; i < 40 && spent < 3000 && (i < 2 || ratio >= limit); i += 1) { // 3초를 썼으면 그만 재요(정말 느려진 것)
    least = Math.min(least, cpuMs(base));
    const took = cpuMs(work);
    most = Math.min(most, took); spent += took; ratio = most / Math.max(least, 1);
  }
  return ratio;
}

test('브랜치 글롭: * 는 / 를 넘지 않고 ** 는 넘음, 별이 많아도 바로 끝남', () => {
  const cases = [
    ['main', 'main', true], ['main', 'mainx', false], ['release/*', 'release/1.2', true], ['release/*', 'release/a/b', false],
    ['release/**', 'release/a/b', true], ['**', 'a/b/c', true], ['*', 'a/b', false], ['feat-*-x', 'feat-abc-x', true],
    ['a*b*c', 'abc', true], ['a*b*c', 'acb', false], ['***', 'a/b', true], ['v1.*', 'v1x2', false], ['v1.*', 'v1.2', true],
  ];
  for (const [g, b, want] of cases) assert.equal(ghBranchMatch(g, b), want, `${g} ~ ${b}`);
  // 되돌아가며 다시 세면 길이가 네 배일 때 별 네 개로도 백 배가 넘고, 아래의 별 수십 개는 끝나지 않아요
  for (const star of ['*a', '**a']) {
    const match = (n) => () => ghBranchMatch(star.repeat(4) + 'b', 'a'.repeat(n));
    const grew = times(match(60), match(240), 12);
    assert.ok(grew < 12, `${star}: 길이가 네 배일 때 ${grew.toFixed(1)}배`);
  }
  assert.equal(ghBranchMatch('*a'.repeat(50) + 'b', 'a'.repeat(100)), false);
  assert.equal(ghBranchMatch('**a'.repeat(30) + 'b', 'a/'.repeat(400)), false);
  assert.equal(ghBranchMatch('*', 'a'.repeat(5000)), false, '아주 긴 브랜치 이름은 맞지 않는 것으로');
});

test('브랜치 글롭: 저장할 때 * 개수 상한(넘으면 400 이 되는 오류 키)', () => {
  assert.deepEqual(cleanGhRule({ groups: ['push'], branches: ['*a'.repeat(GLOB_STARS_MAX)] }).branches, ['*a'.repeat(GLOB_STARS_MAX)]);
  assert.throws(() => cleanGhRule({ groups: ['push'], branches: ['*a'.repeat(GLOB_STARS_MAX + 1)] }), (e) => e.key === 'errors.hookGlobStars' && e.params.max === GLOB_STARS_MAX);
  assert.throws(() => cleanGhRule({ groups: ['push'], branches: ['**/'.repeat(6)] }), (e) => e.key === 'errors.hookGlobStars');
});

test('예약 RRULE: COUNT 가 크고 회차가 촘촘해도 저장 확인이 금방 끝남(회차 목록을 한 번만 셈)', async () => {
  const { cleanSchedule, nextRun, lastRun } = await import('../src/serviceBotSchedule.mjs');
  const now = Date.parse('2026-12-14T00:00:00Z');
  const hours = Array.from({ length: 24 }, (_, i) => i).join(',');
  // 처음 보는 규칙(시작 시각이 저마다 다름)의 회차를 한 번 세는 것에 견줘요. 저장 확인은 다음 회차를 600번 물어, 물을 때마다 다시 세면 몇백 배예요
  let made = 0;
  const rule = (count) => { const at = made += 1; return { rrule: `FREQ=DAILY;COUNT=${count};BYHOUR=${hours};BYMINUTE=0,10,20,30,40,50`, tz: 'Asia/Seoul', start: `2027-${String(1 + Math.floor(at / 28) % 12).padStart(2, '0')}-${String(1 + at % 28).padStart(2, '0')}T0${at % 9}:00` }; };
  const once = (count) => () => nextRun(rule(count), now);
  const save = times(once(100), () => cleanSchedule(rule(100), now), 12);
  assert.ok(save < 12, `저장 확인이 한 번 세는 것의 ${save.toFixed(1)}배`);
  const grew = times(once(250), once(1000), 12);
  assert.ok(grew < 12, `회차가 네 배일 때 ${grew.toFixed(1)}배`);
  const s = cleanSchedule({ rrule: `FREQ=DAILY;COUNT=1000;BYHOUR=${hours};BYMINUTE=0,10,20,30,40,50`, tz: 'Asia/Seoul' }, now);
  // 회차 계산은 그대로: 10분마다, 1000번째 뒤에는 없음
  const first = nextRun(s, now);
  assert.equal(nextRun(s, first) - first, 10 * 60e3);
  const last = lastRun(s, Infinity);
  assert.equal(nextRun(s, last), null);
  assert.equal(lastRun(s, first), first);
  assert.equal(lastRun(s, now), now, '시작 시각이 첫 회차');
  assert.equal(lastRun(s, now - 1), null);
  const again = times(once(1000), () => { for (let i = 0; i < 20; i += 1) nextRun(s, first + i * 60e3); }, 2);
  assert.ok(again < 2, `같은 규칙을 다시 부르면 다시 세지 않음: 스무 번이 한 번 세는 것의 ${again.toFixed(1)}배`);
});

test('비밀번호 복구 표: 가득 차도 다른 사람의 복구가 막히지 않고, 살아 있는 인증번호는 되도록 남김', async () => {
  const { createPasswordRecovery } = await import('../src/passwordRecovery.js');
  let now = 1_000_000;
  const rec = createPasswordRecovery(() => now, { maxTracked: 50 });
  const user = { id: 1, status: 'active', login_hash: 'h', sign_public_key: 'k', is_admin: 0, org_admin: 0 };
  const own = rec.start('owner@example.com', '198.51.100.7', user);
  assert.match(own.code, /^\d{8}$/);
  // 남이 서로 다른 주소·메일 수백 개로 표를 채움
  for (let i = 0; i < 400; i += 1) rec.start(`x${i}@example.com`, `2001:db8:${i}::/64`, null);
  now += 1500;
  for (let i = 400; i < 800; i += 1) rec.start(`x${i}@example.com`, `2001:db8:${i}::/64`, null);
  // 처음 오는 다른 사람도 여전히 번호를 받음(예전에는 표가 차면 모두 limited)
  const other = rec.start('other@example.com', '203.0.113.5', { ...user, id: 2 });
  assert.equal(other.limited, undefined);
  assert.match(other.code, /^\d{8}$/);
  // 먼저 받아 둔 번호도 그대로 맞음, 확인 표도 가득 차지 않음
  for (let i = 0; i < 200; i += 1) rec.check(`x${i}@example.com`, `2001:db9:${i}::/64`, null, '00000000');
  assert.deepEqual(rec.check('owner@example.com', '198.51.100.7', user, own.code), { valid: true });
});

test('/api/health: 운영 상태 코드(problems)는 프록시를 거친 바깥 요청에 주지 않고, 컨테이너 안 확인과 감시 값을 보낸 요청에만', async () => {
  const { createRoomServer } = await import('../src/server.js');
  const srv = createRoomServer({ rateLimit: false, trustProxy: 1, healthToken: 'monitor-token-0123456789' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const get = async (headers = {}) => (await fetch(`${base}/api/health`, { headers })).json();
  try {
    const outside = await get({ 'X-Forwarded-For': '203.0.113.7' });
    assert.equal(outside.problems, undefined);
    // 앱이 쓰는 값은 그대로
    for (const k of ['ok', 'app', 'product', 'healthy', 'serverId', 'passwordMin', 'signupCode', 'orgs', 'push', 'wsAuth']) assert.ok(k in outside, k);
    assert.equal((await get({ 'X-Forwarded-For': '203.0.113.7', 'X-Ohabout-Health-Token': 'wrong-token-0123456789x' })).problems, undefined);
    assert.ok(Array.isArray((await get({ 'X-Forwarded-For': '203.0.113.7', 'X-Ohabout-Health-Token': 'monitor-token-0123456789' })).problems));
    assert.ok(Array.isArray((await get()).problems), '컨테이너 안 확인(프록시 없이 이 컴퓨터에서)');
  } finally {
    await srv.close();
  }
});

test('접속 주소마다 요청 수 제한: 토큰 통이 비면 429 와 Retry-After, IPv6 는 /64 로 묶고 웹훅 받기는 세지 않음', async () => {
  const { createRoomServer } = await import('../src/server.js');
  const srv = createRoomServer({ trustProxy: 1, limits: { ipRequestsPerMinute: 60, ipRequestsBurst: 3 } });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const get = (ip, path = '/api/health') => fetch(base + path, { headers: { 'X-Forwarded-For': ip } });
  try {
    for (let i = 0; i < 3; i++) assert.equal((await get('2001:db8:1:2::10')).status, 200);
    const over = await get('2001:db8:1:2::99'); // 같은 /64 의 다른 주소
    assert.equal(over.status, 429);
    assert.equal((await over.json()).error.code, 'too_fast');
    assert.ok(Number(over.headers.get('retry-after')) >= 1, 'Retry-After');
    assert.equal((await get('2001:db8:1:3::10')).status, 200, '다른 /64 는 따로');
    assert.notEqual((await get('2001:db8:1:2::10', '/hooks/sb/x')).status, 429, '웹훅 받기는 주소 제한을 세지 않음');
  } finally {
    await srv.close();
  }
});

test('사람마다 제한(hit)에 걸린 429 도 Retry-After 를 보냄', async () => {
  const { createRoomServer } = await import('../src/server.js');
  const { appClient } = await import('./support/client.js');
  const srv = createRoomServer({ allowedDomain: 'example.com', limits: { usersPerMinute: 2 } });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, retryAfter: res.headers.get('retry-after'), ...(await res.json()) };
  };
  const call = appClient(raw);
  try {
    await call('POST', '/api/signup', { email: 'me@example.com', name: '나', password: 'password-me-1' });
    const token = (await call('POST', '/api/login', { email: 'me@example.com', password: 'password-me-1' })).token;
    for (let i = 0; i < 2; i++) assert.equal((await raw('GET', '/api/users?q=', null, token)).status, 200);
    const over = await raw('GET', '/api/users?q=', null, token);
    assert.equal(over.status, 429);
    assert.ok(Number(over.retryAfter) >= 1 && Number(over.retryAfter) <= 60, `Retry-After ${over.retryAfter}`);
  } finally {
    await srv.close();
  }
});

test('기기 이름 바꾸기는 사람마다 1분 30번까지(바꿀 때마다 내 모든 기기에 알림)', async () => {
  const { createRoomServer } = await import('../src/server.js');
  const { appClient } = await import('./support/client.js');
  const srv = createRoomServer({ allowedDomain: 'example.com' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, retryAfter: res.headers.get('retry-after'), ...(await res.json()) };
  };
  const call = appClient(raw);
  try {
    await call('POST', '/api/signup', { email: 'me@example.com', name: '나', password: 'password-me-1' });
    const token = (await call('POST', '/api/login', { email: 'me@example.com', password: 'password-me-1' })).token;
    const id = (await raw('GET', '/api/me/devices', null, token)).devices.find((d) => d.current).id;
    for (let i = 0; i < 30; i++) assert.equal((await raw('PATCH', `/api/me/devices/${id}`, { name: `Mac ${i}` }, token)).status, 200);
    const over = await raw('PATCH', `/api/me/devices/${id}`, { name: 'Mac x' }, token);
    assert.deepEqual([over.status, over.error?.code], [429, 'too_fast']);
    assert.ok(Number(over.retryAfter) >= 1 && Number(over.retryAfter) <= 60, `Retry-After ${over.retryAfter}`);
    assert.equal((await raw('GET', '/api/me/devices', null, token)).devices.find((d) => d.current).device, 'Mac 29', '넘친 요청은 이름을 바꾸지 않음');
  } finally {
    await srv.close();
  }
});

test('서비스 봇 트리거 저장은 사람마다 1분 상한(예약 계산이 무거워서)', async () => {
  const { createRoomServer } = await import('../src/server.js');
  const { appClient } = await import('./support/client.js');
  const srv = createRoomServer({ allowedDomain: 'example.com', serviceBots: true, limits: { triggerSavesPerMinute: 2 } });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  const call = appClient(raw);
  try {
    await call('POST', '/api/signup', { email: 'me@example.com', name: '나', password: 'password-me-1' });
    const token = (await call('POST', '/api/login', { email: 'me@example.com', password: 'password-me-1' })).token;
    const bot = (await call('POST', '/api/svc-bots', { name: '봇', handle: 'limit-bot', hostDevice: 'mac-a' }, token)).bot.id;
    const save = () => call('POST', `/api/svc-bots/${bot}/triggers`, { kind: 'webhook', preset: 'generic' }, token);
    assert.equal((await save()).status, 200);
    assert.equal((await save()).status, 200);
    const over = await save();
    assert.deepEqual([over.status, over.error?.code], [429, 'too_fast']);
  } finally {
    await srv.close();
  }
});

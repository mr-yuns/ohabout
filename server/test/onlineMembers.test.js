// GET /api/online?members=1: 현재 접속자 목록(Mac 막대·폰 홈)이 지금 워크스페이스 구성원 모두를 접속 여부와 함께 받는 경로.
//   · 숨긴 계정(관리자 숨김·본인 숨김)은 누구에게나 빠지고(본인에게는 본인이 보임), 관리하는 사람에게도 숨김 표시를 싣지 않음
//   · online·total 은 그 목록의 수(숨긴 계정은 어디에도 세지 않음), 사용이 중지된 계정은 빠짐
//   · members 를 보내지 않는 예전 앱의 응답(접속 중인 사람만, total = 구성원 수)은 그대로
import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createRoomServer } from '../src/server.js';
import { appClient, openSocket, PROTO_HEADER } from './support/client.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('members=1: 구성원 모두를 접속 여부와 함께, 숨긴 계정은 목록과 수에서 빠짐', async (t) => {
  const server = createRoomServer({ allowedDomain: 'example.invalid,partner.invalid', rateLimit: false, backupDir: '' });
  t.after(() => server.close());
  await new Promise((resolve) => server.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const response = await fetch(base + path, { method, headers: { ...PROTO_HEADER, 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, ...await response.json() };
  };
  const app = appClient(raw, { approve: 'grant' });
  const signup = async (email, name) => (await app('POST', '/api/signup', { email, name, password: 'fixture-password' })).user;
  const login = async (email) => (await app('POST', '/api/login', { email, password: 'fixture-password' })).token;
  const rootUser = await signup('root@example.invalid', '앱 관리자');
  const root = await login(rootUser.email);
  const bossUser = await signup('boss@example.invalid', '대표');
  await app('POST', `/api/admin/users/${bossUser.id}`, { status: 'active' }, root);
  const boss = await login(bossUser.email);
  const U = {};
  const T = {};
  for (const [k, name] of [['staff', '직원'], ['ops', '운영'], ['quiet', '조용한 사람'], ['gone', '떠난 사람']]) {
    U[k] = await signup(`${k}@example.invalid`, name);
    assert.equal((await raw('PATCH', `/api/org/users/${U[k].id}`, { status: 'active' }, boss)).status, 200);
    T[k] = await login(`${k}@example.invalid`);
  }
  assert.equal((await raw('PATCH', `/api/org/users/${U.ops.id}/hidden`, { hidden: true }, boss)).status, 200);
  assert.equal((await raw('PUT', '/api/me/directory-hidden', { hidden: true }, T.quiet)).status, 200);
  assert.equal((await raw('POST', `/api/admin/users/${U.gone.id}`, { status: 'disabled' }, root)).status, 200);
  const socks = [await openSocket(WebSocket, base, T.staff), await openSocket(WebSocket, base, T.ops), await openSocket(WebSocket, base, boss)];
  t.after(() => socks.forEach((s) => s.close()));
  await wait(50);

  const names = (r) => r.users.map((u) => u.name);
  const staffView = await raw('GET', '/api/online?all=1&members=1', undefined, T.staff);
  assert.equal(staffView.members, true);
  assert.deepEqual(names(staffView), ['대표', '앱 관리자', '직원'], '숨긴 두 사람과 사용 중지 계정은 빠짐, 이름순');
  assert.deepEqual(staffView.users.map((u) => u.online), [true, false, true]);
  assert.equal(staffView.online, 2);
  assert.equal(staffView.total, 3);
  // 관리하는 사람(회사 관리자·앱 관리자)에게도 숨긴 계정은 빠지고 숨김 표시가 없음(숨긴 계정은 설정의 사용자 관리에서 봄)
  for (const token of [boss, root]) {
    const view = await raw('GET', '/api/online?all=1&members=1', undefined, token);
    assert.deepEqual(names(view), ['대표', '앱 관리자', '직원']);
    assert.ok(!JSON.stringify(view).includes('"hidden"') && !JSON.stringify(view).includes('selfHidden'));
  }
  // 숨은 본인에게는 본인이 보이고 세짐
  const opsView = await raw('GET', '/api/online?all=1&members=1', undefined, T.ops);
  assert.deepEqual(names(opsView), ['대표', '앱 관리자', '운영', '직원']);
  assert.equal(opsView.online, 3);
  const quietView = await raw('GET', '/api/online?all=1&members=1', undefined, T.quiet);
  assert.ok(names(quietView).includes('조용한 사람'));
  assert.equal(quietView.users.find((u) => u.name === '조용한 사람').online, false, '앱을 켜지 않았으면 서버 값은 접속 안 함(앱이 자기 줄은 접속 중으로 그림)');
  // 팀 워크스페이스: 그 구성원만
  const team = (await app('POST', '/api/spaces', { name: '운영팀' }, boss)).space;
  for (const k of ['staff', 'ops']) assert.equal((await app('POST', `/api/spaces/${team.id}/members`, { userId: U[k].id }, boss)).status, 200);
  const teamView = await raw('GET', `/api/online?spaceId=${team.id}&members=1`, undefined, T.staff);
  assert.deepEqual(names(teamView), ['대표', '직원']);
  assert.equal(teamView.total, 2);
  // 속하지 않은 워크스페이스는 볼 수 없음
  assert.notEqual((await raw('GET', `/api/online?spaceId=${team.id}&members=1`, undefined, root)).status, 200);
  // 예전 앱의 요청(members 없음)은 그대로: 접속 중인 사람만(숨긴 계정은 사람 목록이라 빠짐), members 표시 없음
  // 메일 주소: 사람 목록(GET /api/users)과 같은 규칙. 다른 회사 사람에게는 함께 쓰는 팀 공간·채널이 없거나 메일 주소로 찾은 적이 없으면 빈 값
  const partnerUser = await signup('boss@partner.invalid', '다른 회사 대표');
  await app('POST', `/api/admin/users/${partnerUser.id}`, { status: 'active' }, root);
  const partner = await login(partnerUser.email);
  const mails = async (token) => Object.fromEntries((await raw('GET', '/api/online?all=1&members=1', undefined, token)).users.map((u) => [u.name, u.email]));
  const peopleMails = async (token) => Object.fromEntries((await raw('GET', '/api/users?q=&limit=100', undefined, token)).users.map((u) => [u.name, u.email]));
  let seen = await mails(partner);
  assert.equal(seen['직원'], '', '다른 회사 사람에게는 메일 주소를 숨김');
  assert.equal(seen['다른 회사 대표'], 'boss@partner.invalid', '본인은 그대로');
  for (const [name, mail] of Object.entries(await peopleMails(partner))) if (name in seen) assert.equal(seen[name], mail, `사람 목록과 같은 규칙: ${name}`);
  for (const [name, mail] of Object.entries(await peopleMails(T.staff))) {
    const mine = await mails(T.staff);
    if (name in mine) assert.equal(mine[name], mail, `같은 회사: ${name}`);
  }
  assert.equal((await mails(T.staff))['대표'], 'boss@example.invalid', '같은 회사는 그대로');
  assert.equal((await mails(root))['다른 회사 대표'], 'boss@partner.invalid', '앱 관리자는 그대로');
  // 찾기도 가려진 이메일로는 찾아지지 않고, 숨긴 계정은 이름으로도 없음
  const find = async (text, token) => names(await raw('GET', `/api/online?all=1&members=1&q=${encodeURIComponent(text)}`, undefined, token));
  assert.deepEqual(await find('staff@', partner), []);
  assert.deepEqual(await find('staff@', T.staff), ['직원']);
  assert.deepEqual(await find('직원', partner), ['직원']);
  assert.equal((await raw('GET', '/api/users?q=staff@example.invalid', undefined, partner)).status, 200); // 메일 주소 전체로 찾음 → 이후 보임
  seen = await mails(partner);
  assert.equal(seen['직원'], 'staff@example.invalid');
  assert.equal(seen['대표'], '', '찾지 않은 사람은 그대로 숨김');
  // 찾은 기록은 쓸 수 있는 7일 동안만 남김
  const lookups = () => server.db.prepare('SELECT COUNT(*) AS n FROM user_lookups').get().n;
  const old = (days) => server.db.prepare('UPDATE user_lookups SET at = ?').run(new Date(Date.now() - days * 864e5).toISOString());
  old(6); server.purge();
  assert.equal(lookups(), 1);
  old(8); server.purge();
  assert.equal(lookups(), 0);
  // 사진 자료는 싣지 않고 photoV 만(목록이 커도 가볍게)
  assert.ok(!JSON.stringify(await raw('GET', '/api/online?all=1&members=1', undefined, T.staff)).includes('"photo"'));
  const legacy = await raw('GET', '/api/online?all=1', undefined, T.staff);
  assert.equal(legacy.members, undefined);
  assert.deepEqual(names(legacy), ['대표', '직원']);
  assert.equal(typeof legacy.total, 'number');
});

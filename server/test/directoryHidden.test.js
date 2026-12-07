// 계정 숨기기(users.directory_hidden): 앱 관리자·그 회사 관리자가 계정을 워크스페이스 구성원 목록·사람 찾기·접속 중 목록·추가 후보에서 숨겨요.
//   · 바꾸는 권한: 앱 관리자(POST /api/admin/users/:id { hidden })는 누구든, 회사 관리자(PATCH /api/org/users/:id/hidden)는 자기 회사 계정만
//   · 숨긴 계정도 본인에게는 보이고, 관리하는 사람에게는 hidden 표시와 함께 보이며, 이미 있는 1:1 대화·방 구성원·memberIds(열쇠 계산)는 그대로
//   · hidden 표시·hiddenIds 는 관리하는 사람에게만(본인·일반 구성원에게는 숨겼는지 알리지 않음). 접속 표시용 목록은 번호만
//   · 서브 관리자는 대표 회사 관리자·앱 관리자 계정을 숨기지 못함(403)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createRoomServer } from '../src/server.js';
import { appClient, openSocket, PROTO_HEADER } from './support/client.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('숨긴 계정은 사람 목록에서만 빠지고, 관리하는 사람에게는 표시와 함께 보이며, 대화·구성원·열쇠 계산은 그대로', async (t) => {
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
  assert.equal((await app('POST', `/api/admin/users/${bossUser.id}`, { status: 'active' }, root)).user.orgRole, 'main');
  const boss = await login(bossUser.email);
  const people = {};
  for (const [key, email, name] of [['staff', 'staff@example.invalid', '직원'], ['ops', 'ops@example.invalid', '운영 관리자'], ['plain', 'plain@example.invalid', '일반']]) {
    people[key] = await signup(email, name);
    assert.equal((await raw('PATCH', `/api/org/users/${people[key].id}`, { status: 'active' }, boss)).status, 200);
  }
  const staff = await login('staff@example.invalid');
  const ops = await login('ops@example.invalid');
  const partnerBossUser = await signup('boss@partner.invalid', '다른 회사 대표');
  await app('POST', `/api/admin/users/${partnerBossUser.id}`, { status: 'active' }, root);
  const partnerBoss = await login(partnerBossUser.email);
  const opsId = people.ops.id;

  // 숨기기 전: 직원과 1:1 대화, 직원이 만든 채널에 함께 있음
  const dm = await app('POST', '/api/dm', { userId: opsId }, staff);
  assert.equal(dm.status, 200, JSON.stringify(dm));
  const channel = (await app('POST', '/api/rooms', { title: '운영 채널', kind: 'discussion' }, staff)).room;
  assert.equal((await app('POST', `/api/rooms/${channel.id}/members`, { userId: opsId }, staff)).status, 200);
  const defaultSpace = (await raw('GET', '/api/spaces', undefined, staff)).spaces.find((s) => s.isDefault);
  const memberIdsBefore = [...defaultSpace.memberIds].sort();

  // 권한: 일반 구성원 403, 다른 회사 관리자는 없는 사람처럼 404·앱 관리자 경로 403, 잘못된 값 400
  assert.equal((await raw('PATCH', `/api/org/users/${opsId}/hidden`, { hidden: true }, staff)).status, 403);
  assert.equal((await raw('PATCH', `/api/org/users/${opsId}/hidden`, { hidden: true }, partnerBoss)).status, 404);
  assert.equal((await raw('POST', `/api/admin/users/${opsId}`, { hidden: true }, partnerBoss)).status, 403);
  assert.equal((await raw('PATCH', `/api/org/users/${opsId}/hidden`, { hidden: 'yes' }, boss)).error.code, 'bad_setting');
  assert.equal((await raw('POST', `/api/admin/users/${opsId}`, { hidden: 1 }, root)).error.code, 'bad_setting');
  // 같은 회사 관리자가 숨김
  const staffSock = await openSocket(WebSocket, base, staff);
  const hid = await raw('PATCH', `/api/org/users/${opsId}/hidden`, { hidden: true }, boss);
  assert.equal(hid.status, 200, JSON.stringify(hid));
  assert.equal(hid.user.hidden, true);
  await wait(50);
  assert.ok(staffSock.events.some((e) => e.type === 'spaces.changed'), '같은 워크스페이스 사람의 앱이 목록을 다시 읽게');
  staffSock.close();
  assert.ok(server.db.prepare("SELECT 1 AS found FROM audit WHERE action = 'org.directory_hide' AND actor_id = ? AND target_id = ?").get(bossUser.id, opsId)?.found);

  // 사람 찾기: 다른 사람에게는 빠지고(메일 주소 전체로도), 본인에게는 보임
  const ids = (r) => r.users.map((u) => u.id);
  assert.ok(!ids(await raw('GET', '/api/users?q=&limit=2000', undefined, staff)).includes(opsId));
  assert.ok(!ids(await raw('GET', `/api/users?q=&limit=2000&spaceId=${defaultSpace.id}`, undefined, staff)).includes(opsId));
  assert.deepEqual(ids(await raw('GET', '/api/users?q=ops@example.invalid', undefined, staff)), []);
  assert.deepEqual(ids(await raw('GET', '/api/users?q=ops@example.invalid', undefined, partnerBoss)), []);
  assert.ok(ids(await raw('GET', `/api/users?q=&limit=2000&spaceId=${defaultSpace.id}`, undefined, ops)).includes(opsId), '본인은 보임');
  assert.ok(ids(await raw('GET', '/api/users?q=&limit=2000', undefined, staff)).includes(people.plain.id), '다른 사람은 그대로');
  // 워크스페이스 구성원 목록: 일반 구성원에게는 빠지고, 앱 관리자·그 회사 관리자에게는 hidden 표시와 함께
  const membersOf = async (token) => (await raw('GET', `/api/spaces/${defaultSpace.id}/members`, undefined, token)).members;
  assert.ok(!(await membersOf(staff)).some((m) => m.id === opsId));
  assert.ok(!(await membersOf(partnerBoss)).some((m) => m.id === opsId));
  assert.equal((await membersOf(boss)).find((m) => m.id === opsId)?.hidden, true);
  assert.equal((await membersOf(root)).find((m) => m.id === opsId)?.hidden, true);
  const opsSelf = (await membersOf(ops)).find((m) => m.id === opsId);
  assert.ok(opsSelf, '본인에게는 보임');
  assert.equal(opsSelf.hidden, undefined, '본인에게는 숨김 표시를 주지 않음');
  // 열쇠·권한 계산에 쓰는 memberIds 는 그대로. 화면이 거르는 hiddenIds 는 관리하는 사람에게만(일반 구성원·본인은 빈 목록)
  const spaceNow = (await raw('GET', '/api/spaces', undefined, staff)).spaces.find((s) => s.isDefault);
  assert.deepEqual([...spaceNow.memberIds].sort(), memberIdsBefore);
  assert.deepEqual(spaceNow.hiddenIds, []);
  assert.deepEqual((await raw('GET', '/api/spaces', undefined, ops)).spaces.find((s) => s.isDefault).hiddenIds, []);
  assert.deepEqual((await raw('GET', '/api/spaces', undefined, partnerBoss)).spaces.find((s) => s.isDefault).hiddenIds, [], '다른 회사 관리자는 관리하지 않음');
  assert.deepEqual((await raw('GET', '/api/spaces', undefined, boss)).spaces.find((s) => s.isDefault).hiddenIds, [opsId]);
  assert.deepEqual((await raw('GET', '/api/spaces', undefined, root)).spaces.find((s) => s.isDefault).hiddenIds, [opsId]);
  // 일반 구성원이 받는 사람 정보에는 숨김 표시가 없음
  assert.ok(!JSON.stringify(await raw('GET', `/api/rooms/${channel.id}`, undefined, staff)).includes('"hidden"'));
  // 접속 중 목록: 사람 목록에서는 빠지고, 접속 표시용(presence=1)에는 관리하지 않는 사람에게 번호만, 관리하는 사람에게 hidden 표시와 함께
  const opsSock = await openSocket(WebSocket, base, ops);
  await wait(50);
  assert.ok(!ids(await raw('GET', '/api/online', undefined, staff)).includes(opsId));
  assert.deepEqual((await raw('GET', '/api/online?presence=1', undefined, staff)).users.find((u) => u.id === opsId), { id: opsId });
  assert.equal((await raw('GET', '/api/online?presence=1', undefined, boss)).users.find((u) => u.id === opsId)?.hidden, true);
  assert.equal((await raw('GET', '/api/online?presence=1', undefined, boss)).users.find((u) => u.id === opsId)?.name, '운영 관리자');
  assert.ok(ids(await raw('GET', '/api/online', undefined, ops)).includes(opsId), '본인은 보임');
  opsSock.close();
  // 이미 있는 1:1 대화와 채널 구성원은 그대로
  assert.ok((await raw('GET', '/api/rooms', undefined, staff)).rooms.some((r) => r.id === dm.room.id));
  assert.ok((await raw('GET', `/api/rooms/${channel.id}`, undefined, staff)).members.some((m) => m.userId === opsId));
  // 숨긴 계정도 로그인은 그대로
  assert.ok(await login('ops@example.invalid'));

  // 워크스페이스 추가 후보: 숨김을 관리하는 사람(그 회사 관리자)에게만 표시와 함께, 다른 워크스페이스 관리자에게는 빠짐
  const team = (await app('POST', '/api/spaces', { name: '팀' }, boss)).space;
  assert.equal((await app('POST', `/api/spaces/${team.id}/members`, { userId: people.staff.id, isAdmin: true }, boss)).status, 200);
  assert.ok(!ids(await raw('GET', `/api/spaces/${team.id}/candidates?q=`, undefined, staff)).includes(opsId));
  assert.deepEqual(ids(await raw('GET', `/api/spaces/${team.id}/candidates?q=ops@example.invalid`, undefined, staff)), []);
  assert.equal((await raw('GET', `/api/spaces/${team.id}/candidates?q=`, undefined, boss)).users.find((u) => u.id === opsId)?.hidden, true);

  // 앱 관리자는 누구든(다른 회사 계정도) 숨기고 다시 보이게 함. 앱 관리자 감사 기록에 남음
  assert.equal((await raw('POST', `/api/admin/users/${partnerBossUser.id}`, { hidden: true }, root)).user.hidden, true);
  assert.ok(!ids(await raw('GET', '/api/users?q=&limit=2000&spaceId=' + defaultSpace.id, undefined, staff)).includes(partnerBossUser.id));
  assert.equal((await raw('POST', `/api/admin/users/${partnerBossUser.id}`, { hidden: false }, root)).user.hidden, undefined);
  const audit = (await raw('GET', '/api/admin/audit', undefined, root)).entries;
  assert.ok(audit.some((e) => e.action === 'user.directory_hide' && e.targetId === partnerBossUser.id));
  assert.ok(audit.some((e) => e.action === 'user.directory_show' && e.targetId === partnerBossUser.id));
  assert.ok(audit.some((e) => e.action === 'org.directory_hide' && e.targetId === opsId), '회사 관리자가 한 숨김도 앱 관리자 감사 기록에 보임');
  // 회사 관리자가 다시 보이게 하면 사람 찾기에 돌아옴
  assert.equal((await raw('PATCH', `/api/org/users/${opsId}/hidden`, { hidden: false }, boss)).user.hidden, undefined);
  assert.ok(ids(await raw('GET', '/api/users?q=&limit=2000', undefined, staff)).includes(opsId));
  assert.deepEqual((await raw('GET', '/api/spaces', undefined, staff)).spaces.find((s) => s.isDefault).hiddenIds, []);
  // GET /api/org: 회사 관리자에게 주는 구성원 목록에 hidden 이 실림(서브 관리자도 받음)
  assert.equal((await raw('PATCH', `/api/org/admins/${people.plain.id}`, { sub: true }, boss)).status, 200);
  const plainToken = await login('plain@example.invalid');
  const orgView = await raw('GET', '/api/org', undefined, plainToken);
  assert.equal(orgView.members.find((m) => m.id === opsId)?.hidden, false);
  assert.equal((await raw('PATCH', `/api/org/users/${opsId}/hidden`, { hidden: true }, plainToken)).user.hidden, true, '서브 관리자도 숨김을 바꿈');
  assert.equal((await raw('GET', '/api/org', undefined, staff)).members, undefined, '일반 구성원에게는 구성원 목록을 주지 않음');
  assert.ok((await raw('GET', '/api/admin/audit', undefined, root)).entries.some((e) => e.action === 'org.directory_show' && e.targetId === opsId), '다시 보이게 한 기록도 보임');

  // 서브 관리자는 대표 회사 관리자·앱 관리자 계정을 숨기거나 다시 보이게 하지 못함(대표는 됨). GET /api/org 의 canHide 도 같음
  const adminMate = await signup('it@example.invalid', '사내 앱 관리자');
  assert.equal((await raw('PATCH', `/api/org/users/${adminMate.id}`, { status: 'active' }, boss)).status, 200);
  assert.equal((await raw('POST', `/api/admin/users/${adminMate.id}`, { isAdmin: true }, root)).status, 200);
  const subDenied = await raw('PATCH', `/api/org/users/${bossUser.id}/hidden`, { hidden: true }, plainToken);
  assert.equal(subDenied.status, 403);
  assert.equal(subDenied.error.code, 'org_hide_denied');
  assert.equal((await raw('PATCH', `/api/org/users/${adminMate.id}/hidden`, { hidden: true }, plainToken)).status, 403);
  assert.equal(server.db.prepare('SELECT directory_hidden AS h FROM users WHERE id = ?').get(bossUser.id).h, 0);
  const subView = (await raw('GET', '/api/org', undefined, plainToken)).members;
  assert.equal(subView.find((m) => m.id === bossUser.id).canHide, false);
  assert.equal(subView.find((m) => m.id === adminMate.id).canHide, false);
  assert.equal(subView.find((m) => m.id === opsId).canHide, true);
  assert.equal((await raw('PATCH', `/api/org/users/${adminMate.id}/hidden`, { hidden: true }, boss)).status, 200, '대표는 같은 회사의 앱 관리자 계정도 숨김');
  assert.equal((await raw('GET', '/api/org', undefined, boss)).members.find((m) => m.id === adminMate.id).canHide, true);
  assert.equal((await raw('PATCH', `/api/org/users/${adminMate.id}/hidden`, { hidden: false }, plainToken)).status, 403, '서브는 다시 보이게도 못 함');
});

// 계정 숨기기(users.directory_hidden): 앱 관리자·그 회사 관리자가 계정을 워크스페이스 구성원 목록·사람 찾기·접속 중 목록·추가 후보에서 숨겨요.
//   · 바꾸는 권한: 앱 관리자(POST /api/admin/users/:id { hidden })는 누구든, 회사 관리자(PATCH /api/org/users/:id/hidden)는 자기 회사 계정만
//   · 숨긴 계정도 본인에게는 보이고, 관리하는 사람에게는 hidden 표시와 함께 보이며, 이미 있는 1:1 대화·방 구성원·memberIds(열쇠 계산)는 그대로
//   · hidden 표시·hiddenIds 는 관리하는 사람에게만(본인·일반 구성원에게는 숨겼는지 알리지 않음). 접속 표시용 목록은 번호만
//   · 서브 관리자는 대표 회사 관리자·앱 관리자 계정을 숨기지 못함(403)
//   · 구성원은 스스로 숨을 수 있음(PUT /api/me/directory-hidden). 본인 표시(selfHidden)와 관리자 표시(hidden)는 따로 켜고 꺼요.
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
  assert.ok(orgView.members.some((m) => m.id === opsId && !m.hidden));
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

test('구성원은 스스로 목록에서 숨고 다시 보일 수 있고, 관리자가 숨긴 것과 따로 켜고 꺼짐', async (t) => {
  const server = createRoomServer({ allowedDomain: 'example.invalid', rateLimit: false, backupDir: '' });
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
  const meUser = await signup('me@example.invalid', '나');
  const mateUser = await signup('mate@example.invalid', '동료');
  for (const u of [meUser, mateUser]) assert.equal((await raw('PATCH', `/api/org/users/${u.id}`, { status: 'active' }, boss)).status, 200);
  const me = await login(meUser.email);
  const mate = await login(mateUser.email);
  const ids = (r) => r.users.map((u) => u.id);
  const listed = async (token) => ids(await raw('GET', '/api/users?q=&limit=2000', undefined, token)).includes(meUser.id);
  const bit = () => server.db.prepare('SELECT directory_hidden AS h FROM users WHERE id = ?').get(meUser.id).h;

  // 서버가 기능을 알림, 처음에는 숨지 않음. 잘못된 값 400, 로그인 안 하면 401
  const meNow = (await raw('GET', '/api/me', undefined, me)).user;
  assert.equal(meNow.features.selfHide, true);
  assert.equal(meNow.selfHidden, false);
  assert.equal((await raw('PUT', '/api/me/directory-hidden', { hidden: 'yes' }, me)).error.code, 'bad_setting');
  assert.equal((await raw('PUT', '/api/me/directory-hidden', { hidden: true })).status, 401);

  // 스스로 숨음: 동료의 사람 찾기·워크스페이스 구성원에서 빠지고, 본인과 관리자에게는 보임(관리자에게는 selfHidden 표시)
  const space = (await raw('GET', '/api/spaces', undefined, mate)).spaces.find((s) => s.isDefault);
  const mateSock = await openSocket(WebSocket, base, mate);
  const hid = await raw('PUT', '/api/me/directory-hidden', { hidden: true }, me);
  assert.equal(hid.status, 200, JSON.stringify(hid));
  assert.equal(hid.user.selfHidden, true);
  await wait(50);
  assert.ok(mateSock.events.some((e) => e.type === 'spaces.changed'), '동료의 앱이 목록을 다시 읽게');
  mateSock.close();
  assert.equal(await listed(mate), false);
  assert.ok(!(await raw('GET', `/api/spaces/${space.id}/members`, undefined, mate)).members.some((m) => m.id === meUser.id));
  assert.equal(await listed(me), true, '본인은 보임');
  const bossSees = (await raw('GET', `/api/spaces/${space.id}/members`, undefined, boss)).members.find((m) => m.id === meUser.id);
  assert.equal(bossSees.selfHidden, true);
  assert.equal(bossSees.hidden, undefined, '관리자가 숨긴 것은 아님');
  const orgMember = (await raw('GET', '/api/org', undefined, boss)).members.find((m) => m.id === meUser.id);
  assert.deepEqual([orgMember.hidden, orgMember.selfHidden], [undefined, true]);
  assert.equal((await raw('GET', '/api/admin/users', undefined, root)).users.find((u) => u.id === meUser.id).selfHidden, true);
  assert.ok((await raw('GET', '/api/admin/audit', undefined, root)).entries.some((e) => e.action === 'user.self_hide' && e.targetId === meUser.id));

  // 관리자가 숨겨도 본인 표시는 그대로, 관리자가 다시 보이게 해도 본인이 숨긴 것은 남음
  assert.equal((await raw('PATCH', `/api/org/users/${meUser.id}/hidden`, { hidden: true }, boss)).user.hidden, true);
  assert.equal(bit(), 3);
  const shown = await raw('PATCH', `/api/org/users/${meUser.id}/hidden`, { hidden: false }, boss);
  assert.deepEqual([shown.user.hidden, shown.user.selfHidden], [undefined, true]);
  assert.equal(await listed(mate), false, '본인이 숨긴 것은 남음');
  // 본인은 관리자가 숨긴 것을 풀지 못함: 관리자가 숨긴 채 본인이 다시 보이게 해도 목록에서 빠진 그대로
  await raw('PATCH', `/api/org/users/${meUser.id}/hidden`, { hidden: true }, boss);
  const unhid = await raw('PUT', '/api/me/directory-hidden', { hidden: false }, me);
  assert.equal(unhid.user.selfHidden, false);
  assert.equal(unhid.user.hidden, undefined, '본인에게는 관리자가 숨겼는지 알리지 않음');
  assert.equal(bit(), 1);
  assert.equal(await listed(mate), false);
  // 관리자가 다시 보이게 하면 돌아옴
  await raw('PATCH', `/api/org/users/${meUser.id}/hidden`, { hidden: false }, boss);
  assert.equal(bit(), 0);
  assert.equal(await listed(mate), true);
  // 같은 값을 다시 보내도 기록이 늘지 않음
  const count = () => server.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE action GLOB 'user.self_*'").get().n;
  const before = count();
  await raw('PUT', '/api/me/directory-hidden', { hidden: false }, me);
  assert.equal(count(), before);
});

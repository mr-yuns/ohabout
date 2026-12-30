// 누구나 워크스페이스 만들기(POST /api/spaces): 역할 × 자리마다 되는지와 어느 회사 것인지(org), 회사 밖 워크스페이스의 관리자가 하는 일, 한도.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoomServer } from '../src/server.js';
import { appClient, PROTO_HEADER } from './support/client.js';

const password = 'space-creators-1';

async function world(t, options = {}) {
  const srv = createRoomServer({ rateLimit: false, publicEmailDomains: ['mail.example'], ...options });
  t.after(() => srv.close());
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  const call = appClient(raw);
  const set = (id, column, value) => srv.db.prepare(`UPDATE users SET ${column} = ? WHERE id = ?`).run(value, id);
  // 가입 승인은 이 시험의 일이 아니라 DB 에서 바로 정해요
  async function person(email, over = {}) {
    const { user } = await call('POST', '/api/signup', { email, name: email.split('@')[0], password });
    set(user.id, 'status', 'active');
    for (const [column, value] of Object.entries(over)) set(user.id, column, value);
    const { token } = await call('POST', '/api/login', { email, password });
    const say = (method, path, body) => raw(method, path, body, token);
    return { id: user.id, email, token, say, make: (name, more) => say('POST', '/api/spaces', { name, ...more }), app: (method, path, body) => call(method, path, body, token) };
  }
  const root = await person('root@mail.example');
  const lobby = (await root.say('GET', '/api/spaces')).spaces.find((s) => s.isDefault).id;
  const add = async (by, space, who, isAdmin = false) => {
    await by.say('GET', `/api/users?q=${encodeURIComponent(who.email)}`);
    const added = await by.say('POST', `/api/spaces/${space}/members`, { userId: who.id, isAdmin });
    assert.equal(added.status, 200, JSON.stringify(added.error));
  };
  return { srv, call, raw, set, person, root, lobby, add };
}

/** 회사(acme.example) 사람들과 회사 밖 사람들. company: 회사 워크스페이스(worker·limited 가 관리자), theirs: 아무도 관리하지 않는 남의 것 */
async function cast(t) {
  const w = await world(t);
  const boss = await w.person('boss@acme.example', { org_admin: 1 });
  const sub = await w.person('sub@acme.example', { org_admin: 2 });
  const worker = await w.person('worker@acme.example');
  const limited = await w.person('limited@acme.example');
  const personal = await w.person('personal@mail.example');
  const other = await w.person('other@rival.example');
  const company = (await boss.make('Company')).space.id;
  for (const who of [sub, worker, limited]) await w.add(boss, company, who, true);
  assert.equal((await boss.say('PUT', '/api/org/home', { name: 'Home' })).status, 200); // 회사 전용으로 바꾸려면 기본 워크스페이스가 있어야 해요
  assert.equal((await boss.say('PATCH', `/api/org/users/${limited.id}/scope`, { companyOnly: true })).user.companyOnly, true);
  const theirs = (await other.make('Theirs')).space.id;
  return { ...w, boss, sub, worker, limited, personal, other, company, theirs };
}

test('역할 × 자리: 만들 수 있는지와 어느 회사 것인지(org)', async (t) => {
  const w = await cast(t);
  const own = (await w.personal.make('Mine')).space.id;
  const workerOwn = (await w.worker.make('Side')).space.id;
  const A = 'acme.example', no = (code) => ({ code });
  const table = [
    ['회사 관리자', w.boss, { top: A, lobby: A, mine: [w.company, A], theirs: no('parent_forbidden') }],
    ['서브 관리자', w.sub, { top: A, lobby: A, mine: [w.company, A], theirs: no('parent_forbidden') }],
    ['일반 회사 사람', w.worker, { top: '', lobby: '', mine: [w.company, A], theirs: no('parent_forbidden') }],
    ['일반 회사 사람(회사 밖에 만든 것 아래)', w.worker, { mine: [workerOwn, ''] }],
    ['회사 전용 계정', w.limited, { top: no('org_only_space'), lobby: no('org_only_space'), mine: [w.company, A], theirs: no('parent_forbidden') }],
    ['개인 메일 가입자', w.personal, { top: '', lobby: '', mine: [own, ''], theirs: no('parent_forbidden') }],
    ['다른 회사 사람', w.other, { top: '', lobby: '', mine: [w.theirs, ''], theirs: no('parent_forbidden'), at: w.company }],
  ];
  for (const [who, person, row] of table) {
    for (const spot of ['top', 'lobby', 'mine', 'theirs']) {
      if (row[spot] === undefined) continue;
      const parentId = { top: undefined, lobby: w.lobby, mine: row.mine?.[0], theirs: row.at || w.theirs }[spot];
      const want = Array.isArray(row[spot]) ? row[spot][1] : row[spot];
      const made = await person.make(`${person.email.split('@')[0]} ${spot} ${parentId ?? 0}`, { parentId });
      if (want.code) { assert.deepEqual([made.status, made.error?.code], [403, want.code], `${who} ${spot}`); continue; }
      assert.equal(made.status, 200, `${who} ${spot} ${JSON.stringify(made.error)}`);
      // 회사 워크스페이스를 지우는 것은 지금처럼 회사 관리자의 일
      const deletes = want === '' || [w.boss, w.sub].includes(person);
      assert.deepEqual([made.space.org, made.space.isAdmin, made.space.canManage, made.space.canDelete, made.space.parentId], [want, true, true, deletes, parentId ?? null], `${who} ${spot}`);
    }
  }
  // 승인을 기다리거나 사용 중지된 계정은 요청 자체가 되지 않아요
  for (const status of ['pending', 'disabled']) {
    const waiting = await w.person(`${status}@mail.example`);
    w.set(waiting.id, 'status', status);
    const made = await waiting.make('Waiting');
    assert.ok([401, 403].includes(made.status), `${status} ${made.status}`);
  }
  assert.equal((await w.raw('POST', '/api/spaces', { name: 'x' })).status, 401);
  assert.equal(w.srv.db.prepare("SELECT COUNT(*) AS n FROM spaces WHERE name IN ('Waiting', 'x')").get().n, 0);
});

test('여러 회사 프로젝트: 회사 워크스페이스 아래에는 지금처럼 회사 관리자만, 다른 회사의 워크스페이스 아래에는 만들지 못함', async (t) => {
  const w = await cast(t);
  const project = await w.boss.make('Project', { parentId: w.company, project: true });
  assert.deepEqual([project.status, project.space.org], [200, '']);
  assert.equal((await w.worker.make('Project 2', { parentId: w.company, project: true })).error.code, 'not_admin');
  assert.equal((await w.worker.make('Project 3', { project: true })).error.code, 'project_parent_required');
  // 다른 회사 사람이 프로젝트의 관리자면 그 아래 것도 회사 것이 아님. 회사 워크스페이스의 관리자(초대 링크로 들어온 사람)여도 그 회사 것은 만들지 못함
  await w.add(w.boss, project.space.id, w.other, true);
  assert.equal((await w.other.make('Part', { parentId: project.space.id })).space.org, '');
  w.srv.db.prepare('INSERT INTO space_members (space_id, user_id, is_admin, joined_at) VALUES (?, ?, 1, ?)').run(w.company, w.other.id, new Date().toISOString());
  assert.equal((await w.other.make('Inside', { parentId: w.company })).error.code, 'parent_org_mismatch');
});

test('회사 사람이 맨 위에 만든 워크스페이스는 그 회사 관리자가 보거나 관리하지 못함', async (t) => {
  const w = await cast(t);
  const sid = (await w.worker.make('Side')).space.id;
  for (const admin of [w.boss, w.sub, w.root]) {
    assert.equal((await admin.say('GET', '/api/spaces')).spaces.some((s) => s.id === sid), false);
    for (const [method, path, body] of [['GET', '/members'], ['PATCH', '', { name: 'x' }], ['POST', '/delete', { confirm: true }], ['GET', '/orphan-rooms'], ['POST', '/members', { userId: admin.id }]]) {
      assert.equal((await admin.say(method, `/api/spaces/${sid}${path}`, body)).status, 404, `${admin.email} ${method} ${path}`);
    }
  }
  assert.equal((await w.boss.say('GET', '/api/org/spaces')).spaces.some((s) => s.id === sid), false);
  assert.equal((await w.worker.say('POST', `/api/spaces/${sid}/delete`)).status, 200);
  assert.equal((await w.boss.say('POST', `/api/spaces/${sid}/restore`)).status, 403);
  assert.doesNotMatch(JSON.stringify(await w.boss.say('GET', '/api/org/audit')), /Side/, '회사의 바꾼 기록에도 없음');
});

test('같은 이름: 서로 모르는 사람의 맨 위 워크스페이스와는 겹쳐도 되고, 내가 아는 것끼리는 안 됨', async (t) => {
  const w = await cast(t);
  const mine = (await w.personal.make('Design')).space.id;
  assert.equal((await w.other.make('Design')).status, 200);
  assert.equal((await w.personal.make('design')).error.code, 'space_exists');
  const second = (await w.personal.make('Second')).space.id;
  assert.equal((await w.personal.say('PATCH', `/api/spaces/${second}`, { name: 'Theirs' })).status, 200, '남의 이름은 막지도 알리지도 않음');
  assert.equal((await w.personal.say('PATCH', `/api/spaces/${second}`, { name: 'Design' })).error.code, 'space_exists');
  assert.equal((await w.personal.say('POST', `/api/spaces/${mine}/delete`)).status, 200);
  assert.equal((await w.personal.say('PATCH', `/api/spaces/${second}`, { name: 'Design' })).status, 200);
  assert.equal((await w.personal.say('POST', `/api/spaces/${mine}/restore`)).error.code, 'space_exists');
});

test('회사 밖 워크스페이스의 관리자가 하는 일: 고치기·부르기·채널·내보내기·관리자 넘기기·나가기·지우기·되살리기', async (t) => {
  const w = await cast(t);
  const { personal: me, worker, other } = w;
  const sid = (await me.make('Studio', { description: 'before' })).space.id;
  const at = `/api/spaces/${sid}`;
  const stages = [{ label: 'Plan', roles: [] }, { label: 'Done', roles: [] }];
  const saved = (await me.say('PATCH', at, { name: 'Studio 2', description: 'after', defaultStages: stages })).space;
  assert.deepEqual([saved.name, saved.description, saved.defaultStages.map((s) => s.label)], ['Studio 2', 'after', ['Plan', 'Done']]);
  // 찾아서 넣기: 이름으로도, 메일 주소로도. 회사와 상관없이
  assert.ok((await me.say('GET', `${at}/candidates?q=worker`)).users.some((u) => u.id === worker.id));
  assert.deepEqual((await me.say('GET', `${at}/candidates?q=${encodeURIComponent(other.email)}`)).users.map((u) => u.id), [other.id]);
  assert.equal((await me.say('GET', `${at}/candidates?q=limited`)).users.length, 0, '회사 전용 계정은 후보가 아님');
  assert.equal((await me.say('POST', `${at}/members`, { userId: w.limited.id })).status >= 400, true);
  await w.add(me, sid, worker);
  await w.add(me, sid, other);
  // 채널과 이메일 초대 링크(밖 사람)
  const room = (await me.app('POST', '/api/rooms', { title: 'General', spaceId: sid, visibility: 'private', invite: [{ userId: worker.id }] })).room.id;
  const guest = await w.person('guest@third.example');
  const link = await me.say('POST', `/api/rooms/${room}/invite-links`, { email: guest.email });
  assert.equal(link.status, 200, JSON.stringify(link.error));
  assert.deepEqual(await guest.say('POST', '/api/invite-links/accept', { token: link.token }), { status: 200, roomId: room, spaceId: sid });
  assert.equal((await worker.say('POST', `/api/rooms/${room}/invite-links`, { email: 'new@third.example' })).error.code, 'not_space_admin', '밖 사람을 부르는 것은 관리자만');
  assert.equal((await me.say('DELETE', `/api/rooms/${room}/members/${worker.id}`)).status, 200, '채널에서 내보내기');
  assert.equal((await me.say('DELETE', `${at}/members/${guest.id}`)).status, 200, '워크스페이스에서 내보내기');
  // 아무도 없는 채널은 이 워크스페이스의 관리자가 다시 열어요
  const alone = (await other.app('POST', '/api/rooms', { title: 'Alone', spaceId: sid, visibility: 'private' })).room.id;
  assert.equal((await me.say('DELETE', `${at}/members/${other.id}`)).status, 200);
  assert.deepEqual((await me.say('GET', `${at}/orphan-rooms`)).rooms.map((r) => r.id), [alone]);
  assert.deepEqual((await worker.say('GET', `${at}/orphan-rooms`)).rooms, []);
  assert.equal((await me.say('POST', `/api/rooms/${alone}/reopen`)).status, 200);
  // 관리자가 한 명뿐이면 나갈 수도 내려놓을 수도 없음. 넘긴 뒤에는 됨
  assert.equal((await me.say('DELETE', `${at}/members/${me.id}`)).error.code, 'last_space_admin');
  assert.equal((await me.say('PATCH', `${at}/members/${me.id}`, { isAdmin: false })).error.code, 'last_space_admin');
  assert.deepEqual((await me.say('GET', '/api/me/account-deletion')).handoffs.filter((h) => h.kind === 'workspace').map((h) => h.spaceId), [sid], '계정을 지우기 전에 넘기라고 알림');
  assert.equal((await worker.say('PATCH', `${at}/members/${worker.id}`, { isAdmin: true })).status, 403);
  assert.equal((await me.say('PATCH', `${at}/members/${worker.id}`, { isAdmin: true })).status, 200);
  assert.deepEqual((await me.say('GET', '/api/me/account-deletion')).handoffs.filter((h) => h.kind === 'workspace'), []);
  assert.equal((await me.say('DELETE', `${at}/members/${me.id}`)).status, 200);
  assert.equal((await me.say('GET', `${at}/members`)).status, 404);
  // 넘겨받은 사람(회사 사람)이 지우고 되살림. 구성원이 아닌 사람은 못 함
  assert.equal((await worker.say('POST', `${at}/delete`)).error.code, 'has_rooms');
  assert.equal((await worker.say('POST', `${at}/delete`, { confirm: true })).status, 200);
  assert.equal((await me.say('POST', `${at}/restore`)).status, 403);
  assert.equal((await worker.say('POST', `${at}/restore`)).status, 200);
  assert.equal((await worker.say('GET', `${at}/members`)).space.org, '');
});

test('회사 전용 계정이 되면 회사 밖 워크스페이스에서 빠지고, 마지막 관리자였으면 남은 사람이 관리자가 됨', async (t) => {
  const w = await cast(t);
  const sid = (await w.worker.make('Side')).space.id;
  await w.add(w.worker, sid, w.other);
  assert.equal((await w.boss.say('PATCH', `/api/org/users/${w.worker.id}/scope`, { companyOnly: true })).status, 200);
  assert.equal((await w.worker.say('GET', `/api/spaces/${sid}/members`)).status, 404);
  const left = await w.other.say('GET', `/api/spaces/${sid}/members`);
  assert.deepEqual([left.space.org, left.members.map((m) => [m.id, m.spaceAdmin])], ['', [[w.other.id, true]]]);
});

test('회사 전용 계정이 될 때 혼자 쓰던 것은 닫혔다가 다시 열어 주면 돌아오고, 지운 것은 되살려도 회사 전용 계정에게 돌아오지 않음', async (t) => {
  const w = await cast(t);
  const scope = async (who, companyOnly) => assert.equal((await w.boss.say('PATCH', `/api/org/users/${who.id}/scope`, { companyOnly })).status, 200);
  const names = async (who) => (await who.say('GET', '/api/spaces')).spaces.map((s) => s.name);
  const solo = (await w.worker.make('Solo')).space.id, gone = (await w.worker.make('Gone')).space.id;
  await w.add(w.worker, gone, w.other, true);
  assert.equal((await w.worker.say('POST', `/api/spaces/${gone}/delete`)).status, 200);

  await scope(w.worker, true);
  assert.ok(!(await names(w.worker)).includes('Solo'));
  const row = () => w.srv.db.prepare('SELECT deleted_at IS NOT NULL AS closed, (SELECT COUNT(*) FROM space_members WHERE space_id = spaces.id) AS members FROM spaces WHERE id = ?').get(solo);
  assert.deepEqual({ ...row() }, { closed: 1, members: 1 }, '구성원 없이 살아 있는 워크스페이스가 남지 않음');
  for (const id of [solo, gone]) assert.equal((await w.worker.say('POST', `/api/spaces/${id}/restore`)).error.code, 'org_only_space');

  assert.equal((await w.other.say('POST', `/api/spaces/${gone}/restore`)).status, 200);
  assert.ok(!(await names(w.worker)).includes('Gone'), '다른 관리자가 되살려도 회사 전용 계정은 빠짐');
  assert.deepEqual((await w.other.say('GET', `/api/spaces/${gone}/members`)).members.map((m) => m.id), [w.other.id]);

  await scope(w.worker, false);
  assert.ok((await names(w.worker)).includes('Solo'));
  assert.deepEqual({ ...row() }, { closed: 0, members: 1 });
  assert.ok(!(await names(w.worker)).includes('Gone'));
});

test('사용 중지된 계정을 회사 전용으로 바꿔도 관리자 없는 워크스페이스가 남지 않고, 되살린 곳에 돌아오지 않음', async (t) => {
  const w = await cast(t);
  const make = async (name, admin) => { const id = (await w.worker.make(name)).space.id; await w.add(w.worker, id, w.other, admin); return id; };
  const side = await make('Side', false), gone = await make('Gone', true);
  assert.equal((await w.other.say('POST', `/api/spaces/${gone}/delete`)).status, 200);
  w.set(w.worker.id, 'status', 'disabled');
  assert.equal((await w.boss.say('PATCH', `/api/org/users/${w.worker.id}/scope`, { companyOnly: true })).status, 200);
  assert.deepEqual((await w.other.say('GET', `/api/spaces/${side}/members`)).members.map((m) => [m.id, m.spaceAdmin]), [[w.other.id, true]]);
  assert.equal((await w.other.say('POST', `/api/spaces/${gone}/restore`)).status, 200);
  assert.deepEqual(w.srv.db.prepare('SELECT user_id AS id FROM space_members WHERE space_id = ?').all(gone).map((m) => m.id), [w.other.id]);
});

test('사용 중지: 하나뿐인 관리자가 쓸 수 없게 되면 남은 사람도 관리자가 되고, 회사 워크스페이스와 다른 관리자가 있는 곳은 그대로', async (t) => {
  const w = await cast(t);
  const make = async (name, admin) => { const id = (await w.worker.make(name)).space.id; await w.add(w.worker, id, w.other, admin); await w.add(w.worker, id, w.personal); return id; };
  const alone = await make('Alone', false), shared = await make('Shared', true);
  const admins = (id) => w.srv.db.prepare('SELECT user_id AS id FROM space_members WHERE space_id = ? AND is_admin = 1 ORDER BY user_id').all(id).map((m) => m.id);
  const before = admins(w.company);
  w.srv.db.prepare("UPDATE space_members SET joined_at = '2026-01-01T00:00:00.000Z' WHERE user_id = ?").run(w.other.id); // 같은 때에 들어온 것으로 적히지 않게
  const suspend = (status) => w.root.say('PATCH', `/api/admin/users/${w.worker.id}`, { status });
  assert.equal((await suspend('disabled')).status, 200);
  assert.deepEqual(admins(alone), [w.worker.id, w.other.id].sort((a, b) => a - b), '먼저 들어온 한 사람만');
  assert.deepEqual([admins(shared), admins(w.company)], [[w.worker.id, w.other.id].sort((a, b) => a - b), before]);
  assert.equal((await w.other.say('PATCH', `/api/spaces/${alone}`, { name: 'Renamed' })).status, 200);
});

test('한도: 회사 밖에 만들어 살아 있는 수, 1분에 만드는 수. 회사 관리자의 회사 워크스페이스는 살아 있는 수에 세지 않음', async (t) => {
  const w = await world(t, { limits: { ownSpacesMax: 2 } });
  const me = await w.person('me@mail.example');
  const boss = await w.person('boss@acme.example', { org_admin: 1 });
  const first = (await me.make('One')).space.id;
  assert.equal((await me.make('Two', { parentId: first })).status, 200);
  const full = await me.make('Three');
  assert.deepEqual([full.status, full.error.code], [429, 'too_many_spaces']);
  assert.match(full.error.message, /2/);
  assert.equal((await me.say('POST', `/api/spaces/${first}/delete`)).status, 200);
  assert.equal((await me.make('Three')).status, 200);
  assert.equal((await me.say('POST', `/api/spaces/${first}/restore`)).error.code, 'too_many_spaces', '되살려서 넘지 못함');
  const friend = await w.person('friend@mail.example');
  w.srv.db.prepare('INSERT INTO space_members (space_id, user_id, is_admin, joined_at) VALUES (?, ?, 1, ?)').run(first, friend.id, new Date().toISOString());
  assert.equal((await friend.say('POST', `/api/spaces/${first}/restore`)).error.code, 'too_many_spaces', '다른 관리자가 되살려도 만든 사람의 수로 봄');
  for (const name of ['A', 'B', 'C']) assert.equal((await boss.make(name)).status, 200);

  const fast = await world(t, { rateLimit: true });
  const quick = await fast.person('quick@mail.example');
  for (let i = 0; i < 10; i += 1) assert.equal((await quick.make(`S${i}`)).status, 200);
  const burst = await quick.make('S10');
  assert.deepEqual([burst.status, burst.error.code], [429, 'too_fast']);
});

test('서버가 알리는 값: 누구나 만들 수 있다는 기능 표시와, 앱이 함께 보는 회사 전용 표시', async (t) => {
  const w = await cast(t);
  for (const [who, only] of [[w.worker, false], [w.personal, false], [w.limited, true]]) {
    const { user } = await who.say('GET', '/api/me');
    assert.deepEqual([user.features.createSpaces, user.companyOnly, user.orgAdmin], [true, only, false]);
  }
});

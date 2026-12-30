// 회사 관리자가 아닌 사람이 만든 워크스페이스의 열쇠가 끝까지 되는지(만들기 → 초대 → 다른 회사 사람이 들어옴 → 글 주고받기 → 내보낸 뒤 새 열쇠).
// 실제 방 서버(메모리 DB)에 앱의 열쇠·내용 계층을 붙여요. 만들기 단추가 보이는 조건도 같은 서버의 값으로 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as account from '../core/account.mjs';
import { canCreateSpace, canCreateTop, newSpaceParents, opensToAll } from '../src/lib/spaceMenu.js';
import { N, OLD, world } from './support/accountWorld.mjs';

const round = async (list, n = 3) => { for (let i = 0; i < n; i += 1) for (const c of list) await c.vault.sync(); };
const read = async (c, room) => (await c.req('GET', `/api/rooms/${room}`)).messages.filter((m) => m.kind === 'chat').map((m) => (m.locked ? '(잠김)' : m.body));
const write = (c, room, body) => c.req('POST', `/api/rooms/${room}/messages`, { body });

async function person(w, email) {
  const c = w.device();
  const { user } = await account.signup(c.api, { email, name: email.split('@')[0], title: '', password: OLD }, N);
  w.db.prepare("UPDATE users SET status = 'active' WHERE id = ?").run(user.id);
  return c.start(await account.login(c.api, { email, password: OLD }, N));
}

for (const [what, email] of [['회사의 일반 사용자', 'maker@acme.example'], ['개인 메일 가입자', 'maker@example.com']]) {
  test(`${what}가 만든 워크스페이스: 다른 회사 사람을 링크로 부르고 서로 글을 읽으며, 내보내면 새 글을 읽지 못함`, async (t) => {
    const w = await world(t);
    const root = await person(w, 'root@example.com'), maker = await person(w, email), guest = await person(w, 'guest@rival.example'), mate = await person(w, 'mate@third.example');
    const all = [root, maker, guest, mate];
    await round(all);
    const { space } = await maker.req('POST', '/api/spaces', { name: 'Studio' });
    assert.deepEqual([space.org, space.isAdmin], ['', true]);
    const key = () => w.db.prepare('SELECT key_version AS v FROM spaces WHERE id = ?').get(space.id).v;
    const room = (await maker.req('POST', '/api/rooms', { title: 'General', visibility: 'private', spaceId: space.id })).room.id;
    await maker.vault.sync();
    await write(maker, room, 'first');
    assert.ok(key() >= 1, '워크스페이스 열쇠를 만든 사람의 앱이 만듦');
    // 링크: 만든 사람이 꺼져 있어도 바로 열림
    const { token } = await maker.req('POST', `/api/rooms/${room}/invite-links`, { email: 'guest@rival.example', role: '' });
    assert.deepEqual(await guest.req('POST', '/api/invite-links/accept', { token }), { roomId: room, spaceId: space.id });
    assert.deepEqual(await read(guest, room), ['first']);
    await write(guest, room, 'second');
    // 찾아서 넣기
    await maker.req('POST', `/api/spaces/${space.id}/members`, { userId: mate.user.id });
    await maker.req('POST', `/api/rooms/${room}/members`, { userId: mate.user.id });
    await round(all);
    await write(mate, room, 'third');
    for (const c of [maker, guest, mate]) assert.deepEqual(await read(c, room), ['first', 'second', 'third']);
    const has = (c) => w.db.prepare('SELECT COUNT(*) AS n FROM space_keys WHERE space_id = ? AND version = ? AND user_id = ?').get(space.id, key(), c.user.id).n;
    assert.deepEqual([maker, guest, mate, root].map(has), [1, 1, 1, 0]);
    assert.equal(all.flatMap((c) => c.asks.filter((a) => a.targetId === room && a.kind === 'room')).length, 0, '아무에게도 묻지 않음');
    // 내보내면 새 번호로 바뀌고 남은 사람은 이어서 읽음
    const before = key();
    await maker.req('DELETE', `/api/spaces/${space.id}/members/${guest.user.id}`);
    await round([maker, mate]);
    await write(maker, room, 'fourth');
    await round([maker, mate]);
    assert.ok(key() > before);
    assert.deepEqual(await read(mate, room), ['first', 'second', 'third', 'fourth']);
    await assert.rejects(read(guest, room), (e) => e.status === 404);
  });
}

test('서버의 값으로 본 만들기 단추: 처음 쓰는 사람도 보이고, 회사 전용 계정은 관리하는 워크스페이스가 있을 때만', async (t) => {
  const w = await world(t);
  await person(w, 'root@example.com');
  const worker = await person(w, 'worker@acme.example');
  const see = async () => [(await worker.api('GET', '/api/me')).user, (await worker.api('GET', '/api/spaces?members=0')).spaces];
  let [user, spaces] = await see();
  assert.deepEqual([spaces.length, canCreateSpace(user, spaces), canCreateTop(user)], [1, true, true]);
  w.db.prepare('UPDATE users SET org_only = 1 WHERE id = ?').run(user.id);
  [user, spaces] = await see();
  assert.deepEqual([canCreateSpace(user, spaces), canCreateTop(user)], [false, false]);
});

test('단추와 창의 규칙: 옛 서버에서는 회사 관리자만, 다른 회사 워크스페이스는 상위 후보가 아님', () => {
  const lobby = { id: 1, isDefault: true, canManage: true }, ours = { id: 2, org: 'acme.example', canManage: true }, rival = { id: 3, org: 'rival.example', canManage: true }, own = { id: 4, org: '', canManage: true }, seen = { id: 5, org: '', canManage: false };
  const spaces = [lobby, ours, rival, own, seen], features = { createSpaces: true };
  const user = { domain: 'acme.example', features }, boss = { domain: 'acme.example', orgAdmin: true };
  assert.deepEqual([canCreateSpace(user, [lobby]), canCreateSpace({ ...user, features: {} }, spaces), canCreateSpace({}, spaces), canCreateSpace(null, spaces), canCreateSpace(boss, [lobby])], [true, false, false, false, true]);
  assert.deepEqual([canCreateSpace({ ...user, companyOnly: true }, [ours]), canCreateSpace({ ...user, companyOnly: true }, [{ ...ours, canManage: false }]), canCreateSpace({ ...user, companyOnly: true }, null)], [true, false, false]);
  assert.deepEqual(newSpaceParents(spaces, user).map((s) => s.id), [2, 4]);
  assert.deepEqual(newSpaceParents(spaces, boss).map((s) => s.id), [2, 3, 4], '회사 관리자는 지금 그대로');
  assert.deepEqual([opensToAll(user, null, false), opensToAll(user, own, false), opensToAll(user, ours, false)], [true, true, false]);
  assert.deepEqual([opensToAll(boss, null, false), opensToAll(boss, ours, false), opensToAll(boss, ours, true)], [false, false, true]);
});

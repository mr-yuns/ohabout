// 초대 링크로 들어오면 아무도 켜져 있지 않아도 채널(밖 사람은 워크스페이스도)이 바로 열리고, 그 뒤에도 아무에게도 묻지 않아요(소유자 결정 D-32·D-33, docs/e2ee-design.md 4·7절).
// 실제 방 서버(메모리 DB)에 앱의 계층을 붙여요. 링크의 비밀값은 서버로 가지 않고, 서버나 고친 앱이 꾸민 것은 기억되지 않는지도 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as account from '../core/account.mjs';
import * as e2ee from '../core/e2ee.mjs';
import { N, NEXT, OLD, world } from './support/accountWorld.mjs';

const DAY = 864e5;
const round = async (list, n = 3) => { for (let i = 0; i < n; i += 1) for (const c of list) await c.vault.sync(); };
const read = async (c, room) => (await c.req('GET', `/api/rooms/${room}`)).messages.filter((m) => m.kind === 'chat').map((m) => (m.locked ? '(잠김)' : m.body));
const write = (c, room, body) => c.req('POST', `/api/rooms/${room}/messages`, { body });
const make = async (c, spaceId, more = {}) => (await c.req('POST', '/api/rooms', { title: '채널', visibility: 'private', spaceId, ...more })).room.id;
const invite = (c, room, who, more = {}) => c.req('POST', `/api/rooms/${room}/invite-links`, { email: who.email, role: '', ...more });
const enter = (c, token) => c.req('POST', '/api/invite-links/accept', { token });
const show = (c, room, visibility) => c.req('PATCH', `/api/rooms/${room}`, { visibility });
const kick = (by, room, who) => by.api('DELETE', `/api/rooms/${room}/members/${who.user.id}`);
const drop = (by, space, who) => by.api('DELETE', `/api/spaces/${space}/members/${who.user.id}`);
const version = (w, table, id) => w.db.prepare(`SELECT key_version AS v FROM ${table} WHERE id = ?`).get(id).v;
const own = (w, kind, id, who) => w.db.prepare(`SELECT version FROM ${kind}_keys WHERE ${kind}_id = ? AND user_id = ? ORDER BY version`).all(id, who.user.id).map((r) => r.version);
const left = (w) => ['invite_passes', 'invite_keys'].map((t) => w.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n);
const linked = (w) => w.db.prepare('SELECT kind, version FROM invite_keys ORDER BY kind, version').all().map((r) => `${r.kind}${r.version}`);
// 전체 워크스페이스의 물음은 빼요: 이 시험은 가입을 DB 에서 바로 승인해 가입 증명이 없어요.
const asked = (...list) => list.flatMap((c) => c.asks.filter((a) => !a.isDefault).map((a) => [a.kind, a.targetId, a.userId]));
const waiting = (w) => w.db.prepare('SELECT kind, target_id FROM key_requests WHERE target_id != 1 OR kind = ?').all('room').map((r) => `${r.kind}${r.target_id}`);
const again = async (w, c, password = OLD) => { c.off(); const next = w.device(c.local); next.email = c.email; return next.start(await account.login(next.api, { email: c.email, password }, N)); };
// 옛 앱(이 일을 모르는 앱)처럼: 서버가 주는 새 칸을 읽지 않고, 링크를 만들거나 열 때도 아무것도 싣지 않아요.
const likeOld = (c) => {
  c.hooks.after = (m, p, out) => { if (p.startsWith('/api/keys?')) for (const x of [...out.spaces, ...out.rooms]) { delete x.links; delete x.entered; } return out; };
  c.req = (m, p, b) => (/invite-links/.test(p) ? c.api(m, p, b) : c.content.request(m, p, b));
};

// 팀 워크스페이스에 names 를 넣어요(첫 사람이 만든 사람·관리자). out 은 가입만 한 밖 사람이에요.
async function team(t, names = ['owner', 'mate'], out = ['guest'], options = {}) {
  const w = await world(t, { publicEmailDomains: [], ...options }), list = [], outside = [];
  for (const name of [...names, ...out]) (names.includes(name) ? list : outside).push(await w.signup(name));
  w.db.prepare('UPDATE users SET org_admin = 1 WHERE id = ?').run(list[0].user.id);
  await round([...list, ...outside]);
  const space = (await list[0].req('POST', '/api/spaces', { name: '팀' })).space.id;
  for (const c of list.slice(1)) await list[0].req('POST', `/api/spaces/${space}/members`, { userId: c.user.id });
  await round([...list, ...outside]);
  return { w, space, list, outside };
}

test('아무도 켜져 있지 않아도 링크로 들어오면 바로 열리고 아무에게도 묻지 않는다: 공개·비공개 × 워크스페이스 구성원·밖 사람', async (t) => {
  for (const visibility of ['private', 'public']) for (const outer of [false, true]) {
    const what = `${visibility} ${outer ? '밖 사람' : '구성원'}`;
    const { w, space, list: [a, b, c], outside: [guest] } = await team(t, ['owner', 'mate', 'third']);
    const room = await make(a, space, { visibility, invite: [{ userId: b.user.id }] });
    await round([a, b]);
    await write(a, room, '예전 글');
    const who = outer ? guest : c, { token, invite: made } = await invite(a, room, who);
    assert.ok(e2ee.isInviteSecret(token) && made.status === 'active', what);
    assert.deepEqual(linked(w), outer ? ['room1', 'space1'] : ['room1'], `${what}: 워크스페이스 것은 밖 사람에게만`);
    for (const x of [a, b, c, guest]) if (x !== who) x.off();
    assert.deepEqual(await enter(who, token), { roomId: room, spaceId: space });
    assert.deepEqual(await read(who, room), ['예전 글'], what);
    await write(who, room, '들어왔어요');
    assert.deepEqual([left(w), waiting(w), own(w, 'room', room, who), own(w, 'space', space, who)], [[0, 0], [], [1], [1]], `${what}: 쓴 링크의 잠근 열쇠는 바로 지워요`);
    const a2 = await again(w, a), b2 = await again(w, b);
    await round([a2, b2, who]);
    assert.deepEqual([await read(a2, room), await read(b2, room)], [['예전 글', '들어왔어요'], ['예전 글', '들어왔어요']], what);
    assert.deepEqual([asked(a, b, a2, b2, who), waiting(w)], [[], []], what);
    assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM invite_uses WHERE confirmed = 0').get().n, 0, `${what}: 구성원의 앱이 확인해 자기 서명으로 건네요`);
    assert.deepEqual(w.db.prepare('SELECT DISTINCT created_by = user_id AS self FROM room_keys WHERE room_id = ? AND user_id = ?').all(room, who.user.id).map((r) => r.self), [0]);
    // 다음 번호에서도 빠지지 않아요
    await kick(a2, room, b2);
    await a2.vault.sync();
    await write(a2, room, '2번 글');
    assert.deepEqual([version(w, 'rooms', room), await read(who, room)], [2, ['예전 글', '들어왔어요', '2번 글']], what);
    assert.deepEqual([asked(a2, b2, who), waiting(w)], [[], []], what);
  }
});

test('링크의 비밀값은 만들 때도 열 때도 서버로 가지 않는다(로그인이 풀렸거나 열지 못해도)', async (t) => {
  const { w, space, list: [a, b] } = await team(t);
  const room = await make(a, space);
  const sent = [];
  for (const c of [a, b]) c.hooks.before = (method, path, body) => { sent.push(`${path} ${JSON.stringify(body ?? null)}`); };
  const { token } = await invite(a, room, b);
  const other = await invite(a, room, b);
  await enter(b, token);
  const broken = await b.vault.beforeApi('POST', '/api/invite-links/accept', { token: other.token });
  b.vault.lock();
  const locked = await b.vault.beforeApi('POST', '/api/invite-links/accept', { token: other.token });
  const all = JSON.stringify([sent, broken, locked, w.db.prepare('SELECT * FROM room_invite_links').all(), w.db.prepare('SELECT * FROM invite_uses').all()]);
  assert.ok(sent.some((x) => x.startsWith('/api/invite-links/open')) && sent.some((x) => x.startsWith('/api/invite-links/accept')));
  for (const secret of [token, other.token]) assert.equal(all.includes(secret), false);
  assert.equal(locked.token, e2ee.inviteKeys(other.token).token);
});

test('들어가기 전에 채널 이름을 알 수 있고, 그때도 링크의 비밀값은 서버로 가지 않는다. 쓸 수 없는 링크·끊김·이름을 모르는 옛 서버면 빈 글', async (t) => {
  const { w, space, list: [a, b, c] } = await team(t, ['owner', 'mate', 'third']);
  const room = await make(a, space), title = w.db.prepare('SELECT title FROM rooms WHERE id = ?').get(room).title;
  const { token } = await invite(a, room, b), sent = [];
  b.hooks.before = (method, path, body) => { sent.push(`${path} ${JSON.stringify(body ?? null)}`); };
  assert.ok(title);
  assert.equal(await b.vault.inviteTitle(token), title);
  assert.deepEqual([sent.length, sent.join().includes(token), sent[0].includes(e2ee.inviteKeys(token).token)], [1, false, true]);
  assert.deepEqual([await c.vault.inviteTitle(token), await b.vault.inviteTitle('A'.repeat(43)), await b.vault.inviteTitle(null)], ['', '', ''], '다른 사람·없는 링크');
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM room_invite_links WHERE accepted_at IS NOT NULL').get().n, 0, '이름을 봐도 링크를 쓴 것이 아님');
  const api = b.vault.api;
  for (const answer of [async () => ({ roomId: room, spaceId: space, passes: [] }), async () => ({ title: 5 }), async () => null, async () => { throw Object.assign(new Error('끊김'), { status: 0, code: 'offline' }); }]) {
    b.vault.api = answer; assert.equal(await b.vault.inviteTitle(token), '');
  }
  b.vault.api = api;
  await enter(b, token);
  assert.equal(await b.vault.inviteTitle(token), title, '이미 들어온 채널');
  await b.api('POST', `/api/rooms/${room}/leave`);
  assert.equal(await b.vault.inviteTitle(token), '', '이미 쓴 링크');
});

test('링크를 만든 뒤 누가 나가 새 번호가 생겨도, 그 뒤에 아무도 없이 열린다', async (t) => {
  for (const outer of [false, true]) {
    const { w, space, list: [a, b, c, d], outside: [guest] } = await team(t, ['owner', 'mate', 'third', 'fourth']);
    const who = outer ? guest : d;
    const room = await make(a, space, { invite: [{ userId: b.user.id }, { userId: c.user.id }] });
    await round([a, b, c]);
    await write(a, room, '하나');
    const { token } = await invite(a, room, who);
    await drop(a, space, c); // 워크스페이스에서도 빠져 두 열쇠가 모두 바뀌어요
    a.off();
    await b.vault.sync(); // 링크를 만들지 않은 구성원의 앱이 새 번호를 만들어요
    await write(b, room, '둘');
    assert.deepEqual([version(w, 'rooms', room), version(w, 'spaces', space), linked(w)], [2, 2, outer ? ['room1', 'room2', 'space1', 'space2'] : ['room1', 'room2']]);
    b.off();
    await enter(who, token);
    assert.deepEqual(await read(who, room), ['하나', '둘']);
    await write(who, room, '셋');
    const b2 = await again(w, b);
    await round([b2, who]);
    assert.deepEqual([await read(b2, room), asked(a, b, b2, who), waiting(w)], [['하나', '둘', '셋'], [], []]);
  }
});

test('바꿔야 하는데 아무도 없으면 들어온 앱이 새 번호를 만들고, 있던 사람은 빠지지 않는다', async (t) => {
  const { w, space, list: [a, b, c, d], outside: [guest] } = await team(t, ['owner', 'mate', 'third', 'fourth']);
  const room = await make(a, space, { invite: [{ userId: b.user.id }, { userId: c.user.id }, { userId: d.user.id }] });
  await round([a, b, c, d]);
  await kick(a, room, d);
  await b.vault.sync(); // 지금 번호는 B 가 만들어, 링크를 만든 A 의 서명만으로는 B·C 를 알 수 없어요
  await round([a, c]);
  const { token } = await invite(a, room, guest);
  for (const x of [a, b, d]) x.off();
  await c.api('POST', `/api/rooms/${room}/leave`);
  c.off();
  await enter(guest, token);
  await write(guest, room, '셋째 번호 글');
  assert.equal(version(w, 'rooms', room), 3);
  assert.deepEqual([own(w, 'room', room, a), own(w, 'room', room, b)], [[1, 2, 3], [1, 2, 3]]);
  const a2 = await again(w, a), b2 = await again(w, b);
  assert.deepEqual([await read(a2, room), await read(b2, room)], [['셋째 번호 글'], ['셋째 번호 글']]);
  await round([a2, b2, guest]);
  assert.deepEqual([asked(a2, b2, guest), waiting(w)], [[], []]);
});

test('확인할 수 없는 구성원이 있으면 링크로 막 들어온 앱은 새 번호를 만들지 않고 구성원의 앱에 맡긴다', async (t) => {
  const { w, space, list: [a, b, c], outside: [guest] } = await team(t, ['owner', 'mate', 'third']);
  const room = await make(a, space, { invite: [{ userId: c.user.id }] });
  await round([a, c]);
  const { token } = await invite(a, room, guest);
  await a.req('POST', `/api/rooms/${room}/members`, { userId: b.user.id }); // 링크를 만든 뒤에 들어온 사람: 지문 목록에 없어요
  await round([a, b, c]);
  // B 의 줄에 서명한 사람이 나간 모양(C 가 건넸다가 나감)
  w.db.prepare('UPDATE room_keys SET created_by = ?, held = NULL WHERE room_id = ? AND user_id = ?').run(c.user.id, room, b.user.id);
  w.db.prepare('UPDATE room_keys SET held = NULL WHERE room_id = ? AND user_id = ?').run(room, b.user.id);
  a.off(); b.off();
  await c.api('POST', `/api/rooms/${room}/leave`);
  c.off();
  await enter(guest, token);
  await guest.vault.sync();
  assert.deepEqual([version(w, 'rooms', room), own(w, 'room', room, b)], [1, [1]]);
  const a2 = await again(w, a);
  await round([a2, guest]);
  await write(a2, room, '이어짐');
  assert.deepEqual([own(w, 'room', room, b).includes(2), own(w, 'room', room, guest), await read(guest, room), asked(a2, guest)], [true, [1, 2], ['이어짐'], []]);
});

test('링크와 함께 온 구성원 목록을 서버가 고치면 묶음을 통째로 믿지 않는다', async (t) => {
  const { w, space, list: [a, b] } = await team(t);
  const room = await make(a, space), { token } = await invite(a, room, b);
  w.db.prepare("UPDATE invite_passes SET known = '[[1,\"0\"]]'").run();
  await enter(b, token);
  assert.deepEqual([own(w, 'room', room, b), [...(b.vault.roomKeys.get(room)?.keys() || [])]], [[], []]);
});

test('비공개↔공개로 바뀌어도 링크는 아무도 없이 열린다', async (t) => {
  for (const from of ['private', 'public']) for (const outer of [false, true]) {
    const { w, space, list: [a, b, c], outside: [guest] } = await team(t, ['owner', 'mate', 'third']);
    const who = outer ? guest : c, room = await make(a, space, { visibility: from });
    await write(a, room, '먼저');
    const { token } = await invite(a, room, who);
    await show(a, room, from === 'private' ? 'public' : 'private');
    await write(a, room, '바꾼 뒤');
    a.off(); b.off();
    await enter(who, token);
    assert.deepEqual(await read(who, room), ['먼저', '바꾼 뒤'], `${from} ${outer}`);
    const a2 = await again(w, a);
    await round([a2, who]);
    assert.deepEqual([asked(a2, who), waiting(w)], [[], []]);
  }
});

test('쓰거나 회수하거나 만든 사람이 자격을 잃으면 잠근 열쇠를 그 자리에서 지우고, 만료·다른 이메일에는 내주지 않는다', async (t) => {
  const { w, space, list: [a, b, c], outside: [guest] } = await team(t, ['owner', 'mate', 'third']);
  await a.api('PATCH', `/api/spaces/${space}/members/${b.user.id}`, { isAdmin: true });
  const room = await make(a, space, { invite: [{ userId: b.user.id }] });
  await round([a, b]);
  const no = async (who, token, code = 'invalid_invite') => {
    await assert.rejects(who.api('POST', '/api/invite-links/open', { token: e2ee.inviteKeys(token).token }), { code });
    await assert.rejects(enter(who, token), { code });
  };
  // 이메일이 다름
  const one = await invite(b, room, guest);
  assert.deepEqual(left(w), [2, 2]);
  await no(c, one.token);
  // 회수
  await b.req('DELETE', `/api/rooms/${room}/invite-links/${one.invite.id}`);
  assert.deepEqual(left(w), [0, 0]);
  await no(guest, one.token);
  // 만료
  const old = await invite(b, room, guest);
  w.db.prepare('UPDATE room_invite_links SET expires_at = ? WHERE id = ?').run(new Date(Date.now() - 1).toISOString(), old.invite.id);
  await no(guest, old.token);
  w.srv.purge();
  assert.deepEqual(left(w), [0, 0]);
  // 관리자가 아니게 됨: 밖 사람의 링크는 끝나고 구성원의 링크는 그대로. 다시 관리자가 돼도 되살아나지 않아요
  const two = await invite(b, room, guest), inner = await invite(b, room, c), ended = (x) => !!w.db.prepare('SELECT revoked_at AS at FROM room_invite_links WHERE id = ?').get(x.invite.id).at;
  await a.api('PATCH', `/api/spaces/${space}/members/${b.user.id}`, { isAdmin: false });
  assert.deepEqual(linked(w), ['room1']);
  assert.deepEqual([ended(two), ended(inner)], [true, false]);
  await a.api('PATCH', `/api/spaces/${space}/members/${b.user.id}`, { isAdmin: true });
  await no(guest, two.token);
  // 채널에서 나감
  await b.api('POST', `/api/rooms/${room}/leave`);
  assert.deepEqual([left(w), ended(inner)], [[0, 0], true]);
  await no(c, inner.token);
  // 워크스페이스에서 빠짐·계정 중지
  await a.vault.sync();
  for (const gone of [(x) => drop(a, space, x), (x) => w.db.prepare("UPDATE users SET status = 'suspended' WHERE id = ?").run(x.user.id)]) {
    const x = gone.toString().includes('drop') ? b : c;
    await a.req('POST', `/api/rooms/${room}/members`, { userId: x.user.id });
    await round([a, x]);
    const made = await invite(x, room, x === b ? c : a);
    assert.ok(e2ee.isInviteSecret(made.token) && left(w)[1] > 0 && !ended(made));
    await gone(x);
    assert.deepEqual([left(w), ended(made)], [[0, 0], true]);
  }
});

test('한 번 쓴 링크는 다시 쓰지 못하고, 이미 구성원이면 그대로 열린다', async (t) => {
  const { w, space, list: [a, b] } = await team(t);
  const room = await make(a, space);
  await write(a, room, '글');
  const { token } = await invite(a, room, b);
  a.off();
  await enter(b, token);
  assert.deepEqual(await enter(b, token), { roomId: room, spaceId: space });
  assert.deepEqual(await read(b, room), ['글']);
  await b.api('POST', `/api/rooms/${room}/leave`);
  await assert.rejects(enter(b, token), { code: 'invalid_invite' });
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM invite_uses').get().n, 0, '나가면 확인을 기다리던 것도 지워요');
});

test('이전 메시지 보이기가 꺼진 채널은 링크를 만든 번호부터만 두고, 켜면 앞 번호도 채운다', async (t) => {
  const { w, space, list: [a, b, c, d] } = await team(t, ['owner', 'mate', 'third', 'fourth']);
  const room = await make(a, space, { invite: [{ userId: b.user.id }] });
  await round([a, b]);
  await write(a, room, '1번 글');
  await kick(a, room, b);
  await a.vault.sync();
  await write(a, room, '2번 글');
  await a.req('PATCH', `/api/rooms/${room}`, { historyVisible: false });
  const one = await invite(a, room, c), two = await invite(a, room, d);
  assert.deepEqual(linked(w), ['room2', 'room2']);
  a.off(); b.off();
  await enter(c, one.token);
  assert.deepEqual(await read(c, room), []);
  await write(c, room, '새 글');
  const a2 = await again(w, a);
  await round([a2, c]);
  assert.deepEqual([await read(a2, room), asked(a2, c), waiting(w)], [['1번 글', '2번 글', '새 글'], [], []]);
  await a2.req('PATCH', `/api/rooms/${room}`, { historyVisible: true });
  await a2.vault.sync();
  assert.deepEqual(linked(w), ['room1', 'room2']);
  a2.off(); c.off();
  await enter(d, two.token);
  assert.deepEqual(await read(d, room), ['1번 글', '2번 글', '새 글']);
  // 켜져 있던 것을 끄면 앞 번호의 줄을 바로 지워요
  const a3 = await again(w, a2);
  await invite(a3, room, b);
  assert.deepEqual(linked(w), ['room1', 'room2']);
  await a3.req('PATCH', `/api/rooms/${room}`, { historyVisible: false });
  assert.deepEqual(linked(w), ['room2']);
});

test('여는 사이에 새 번호가 채워지면 다시 열고 들어간다', async (t) => {
  const { w, space, list: [a, b, c] } = await team(t, ['owner', 'mate', 'third']);
  const room = await make(a, space, { invite: [{ userId: c.user.id }] });
  await round([a, c]);
  const { token } = await invite(a, room, b);
  let once = true;
  b.hooks.after = async (m, p, out) => {
    if (p === '/api/invite-links/open' && once) { once = false; await kick(a, room, c); await a.vault.sync(); await write(a, room, '그사이 글'); }
    return out;
  };
  await enter(b, token);
  a.off();
  assert.deepEqual([own(w, 'room', room, b), await read(b, room)], [[1, 2], ['그사이 글']]);
});

test('여는 요청이 연결 문제로 실패하면 빈손으로 들어가 링크를 써 버리지 않는다', async (t) => {
  const { space, list: [a, b] } = await team(t);
  const room = await make(a, space);
  const { token } = await invite(a, room, b);
  a.off();
  b.hooks.before = (m, p) => { if (p === '/api/invite-links/open') throw new Error('offline'); };
  await assert.rejects(enter(b, token), /offline/);
  b.hooks = {};
  await write(await enter(b, token).then(() => b), room, '열림');
  assert.deepEqual(await read(b, room), ['열림']);
});

test('만든 사람이 새 기기로 옮기거나 비밀번호를 다시 정해도 링크는 열리고, 새 번호도 이어지고, 들어온 사람을 묻지 않는다', async (t) => {
  for (const reset of [false, true]) {
    const { w, space, list: [a, b, c, d] } = await team(t, ['owner', 'mate', 'third', 'fourth']);
    const room = await make(a, space, { invite: [{ userId: b.user.id }, { userId: d.user.id }] });
    await round([a, b, d]);
    await write(a, room, '예전 글');
    const { token } = await invite(a, room, c);
    a.off();
    const next = w.device();
    next.email = a.email;
    if (reset) {
      w.later(61e3);
      await w.device().api('POST', '/api/password/recovery/start', { email: a.email });
      await next.start(await account.finishPasswordRecovery(next.api, { email: a.email, code: w.code(a.email), newPassword: NEXT }, N));
      await round([b, d, next]);
    } else await next.start(await account.login(next.api, { email: a.email, password: OLD }, N));
    await kick(next, room, d);
    next.off();
    await b.vault.sync(); // 다른 구성원의 앱이 새 번호를 만들고, 만든 사람의 예전 서명으로도 링크를 채워요
    await write(b, room, '새 번호 글');
    b.off();
    await enter(c, token);
    assert.deepEqual(await read(c, room), ['예전 글', '새 번호 글'], `reset ${reset}`);
    const b2 = await again(w, b);
    await round([b2, c]);
    assert.deepEqual([asked(a, next, b, b2, c), waiting(w)], [[], []], `reset ${reset}`);
  }
});

test('모양이나 서명이 틀린 묶음은 받지 않고, 채울 수 없는 줄은 넣지 않는다', async (t) => {
  const { w, space, list: [a, b, c, d] } = await team(t, ['owner', 'mate', 'third', 'fourth']);
  const room = await make(a, space, { invite: [{ userId: b.user.id }] }), path = `/api/rooms/${room}/invite-links`;
  await round([a, b]);
  const good = await a.vault.beforeApi('POST', path, { email: c.email, role: '' }), [pass] = good.passes;
  const count = () => w.db.prepare('SELECT COUNT(*) AS n FROM room_invite_links').get().n;
  const other = await b.vault.beforeApi('POST', path, { email: c.email, role: '' });
  for (const more of [{ hashes: [good.hashes[0], good.hashes[0]] }, { hashes: ['x', good.hashes[1]] }, { passes: other.passes }, ...[{ version: 2 }, { version: 0 }, { expiresAt: 1.5 }, { expiresAt: pass.expiresAt + 1 }, { known: '[[1,"x"]]' }, { known: 'x'.repeat(30000) }, { known: null },
    { linkSig: pass.sig }, { sig: pass.linkSig }, { linkKey: 'x' }, { boxKey: other.passes[0].boxKey }, { keys: [{ ...pass.keys[0], sig: pass.sig }] }, { keys: 'x' }].map((x) => ({ passes: [{ ...pass, ...x }] }))]) {
    await assert.rejects(a.api('POST', path, { ...good, ...more }), { code: 'bad_keys' }, JSON.stringify(more).slice(0, 80));
    assert.deepEqual([count(), left(w)], [0, [0, 0]], '반쯤 만든 링크를 남기지 않아요');
  }
  const made = await a.api('POST', path, good);
  assert.deepEqual([made.token, linked(w)], [undefined, ['room1']]);
  await assert.rejects(a.api('POST', path, good), { code: 'bad_keys' }); // 같은 비밀값으로 두 번
  // 구성원이 아닌 사람, 이미 있는 번호, 아직 없는 번호, 끝난 링크
  const fill = (who, version = 1) => who.api('POST', '/api/keys/invites', { id: made.invite.id, kind: 'room', keys: [{ ...pass.keys[0], version }] });
  assert.deepEqual([await fill(d), await fill(a), await fill(b).catch((e) => e.code)], [{ added: 0 }, { added: 0 }, 'bad_keys'], '남의 서명으로는 못 올려요');
  await assert.rejects(fill(a, 2), { code: 'bad_keys' });
  // 쓴 서명이 틀리면 들어가지기만 하고 열쇠 줄은 만들지 않아요(그 뒤는 지금처럼 이어져요)
  const two = await invite(a, room, d), body = await d.vault.beforeApi('POST', '/api/invite-links/accept', { token: two.token });
  await d.api('POST', '/api/invite-links/accept', { ...body, use: 'A'.repeat(86) });
  assert.deepEqual([own(w, 'room', room, d), w.db.prepare('SELECT COUNT(*) AS n FROM invite_uses').get().n], [[], 0]);
  await c.vault.sync();
  // 남의 열쇠로 잠근 줄을 섞으면 들어가는 일도 되돌려요
  const third = await invite(a, room, c), mine = await c.vault.beforeApi('POST', '/api/invite-links/accept', { token: third.token });
  mine.keys.room[0].sig = pass.sig;
  await assert.rejects(c.api('POST', '/api/invite-links/accept', mine), { code: 'bad_keys' });
  assert.equal(w.db.prepare('SELECT 1 FROM members WHERE room_id = ? AND user_id = ?').get(room, c.user.id), undefined);
  await enter(c, third.token);
  assert.deepEqual(own(w, 'room', room, c), [1]);
});

test('옛 앱과 섞여도 지금보다 나빠지지 않는다', async (t) => {
  // 옛 앱이 만든 링크를 새 앱이 엶: 지금처럼 들어가지고, 켜진 구성원의 앱이 이어 줘요
  {
    const { w, space, list: [a, b] } = await team(t);
    const room = await make(a, space);
    await write(a, room, '글');
    likeOld(a);
    const { token } = await invite(a, room, b);
    assert.deepEqual([e2ee.isInviteSecret(token), left(w)], [false, [0, 0]]);
    assert.deepEqual(await enter(b, token), { roomId: room, spaceId: space });
    assert.deepEqual(waiting(w), [`room${room}`]);
  }
  // 새 앱이 만든 링크를 옛 앱이 엶(링크 글자를 그대로 보냄): 들어가지고, 잠근 열쇠는 지워져요
  {
    const { w, space, list: [a, b] } = await team(t);
    const room = await make(a, space);
    const { token } = await invite(a, room, b);
    likeOld(b);
    assert.deepEqual(await enter(b, token), { roomId: room, spaceId: space });
    assert.deepEqual([left(w), w.db.prepare('SELECT COUNT(*) AS n FROM invite_uses').get().n], [[0, 0], 0]);
  }
  // 새 앱 두 개 사이에 옛 앱이 새 번호를 만듦: 새 앱이 켜지면 빠진 번호를 채워요. 구성원의 앱이 이어 준 뒤에는 옛 앱도 새 사람을 묻지 않아요
  {
    const { w, space, list: [a, b, c, d] } = await team(t, ['owner', 'mate', 'third', 'fourth']);
    const room = await make(a, space, { invite: [{ userId: b.user.id }, { userId: c.user.id }] });
    await round([a, b, c]);
    const { token } = await invite(a, room, d);
    a.off();
    likeOld(b);
    await c.api('POST', `/api/rooms/${room}/leave`);
    await b.vault.sync();
    await write(b, room, '옛 앱의 2번');
    assert.deepEqual([version(w, 'rooms', room), linked(w)], [2, ['room1']]);
    b.off();
    const a2 = await again(w, a);
    assert.deepEqual(linked(w), ['room1', 'room2']);
    a2.off();
    await enter(d, token);
    assert.deepEqual(await read(d, room), ['옛 앱의 2번']);
    const a3 = await again(w, a2);
    await round([a3, d]);
    const b2 = await again(w, b);
    likeOld(b2);
    w.db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(room);
    a3.off();
    await b2.vault.sync();
    await write(b2, room, '3번');
    assert.deepEqual([own(w, 'room', room, d), await read(d, room), asked(b, b2, a2, a3, d)], [[1, 2, 3], ['옛 앱의 2번', '3번'], []]);
  }
});

test('새 앱이 옛 서버에서 링크를 만들면 지금처럼 서버가 만든 링크를 쓴다', async (t) => {
  const { space, list: [a, b] } = await team(t);
  const room = await make(a, space), made = e2ee.toBase64url(e2ee.randomBytes(32));
  a.hooks.after = (m, p, out) => (/invite-links$/.test(p) ? { ...out, token: made } : out);
  assert.equal((await invite(a, room, b)).token, made);
  // 새 서버에서 만든 링크를 쓰기 전에 앞 판의 서버로 되돌렸어도 들어가져요(묶음을 주는 길이 없음)
  a.hooks = {};
  const { token } = await invite(a, room, b);
  b.hooks.before = (m, p) => { if (p === '/api/invite-links/open') throw Object.assign(new Error('없음'), { status: 404 }); };
  assert.deepEqual(await enter(b, token), { roomId: room, spaceId: space });
});

test('열쇠를 아직 못 받은 구성원이 만든 링크는 지금처럼 서버가 만든다', async (t) => {
  const { w, space, list: [a, b] } = await team(t);
  const room = await make(a, space);
  a.off();
  w.db.prepare("INSERT INTO members (room_id, user_id, role, ai, last_read_id, joined_at) VALUES (?, ?, '', 'none', 0, ?)").run(room, b.user.id, new Date().toISOString());
  const { token } = await invite(b, room, a);
  assert.deepEqual([e2ee.isInviteSecret(token), left(w)], [false, [0, 0]]);
});

test('지금 번호를 아직 못 받은 구성원이 만든 링크도 가진 번호까지는 바로 열리고, 나머지는 묻지 않고 이어진다', async (t) => {
  const { w, space, list: [a, b, c, d] } = await team(t, ['owner', 'mate', 'third', 'fourth']);
  const room = await make(a, space, { invite: [{ userId: b.user.id }, { userId: c.user.id }] });
  await round([a, b, c]);
  await write(a, room, '1번 글');
  a.off();
  await c.api('POST', `/api/rooms/${room}/leave`);
  await write(b, room, '2번 글');
  b.off(); c.off();
  w.db.prepare('DELETE FROM room_keys WHERE room_id = ? AND version = 2 AND user_id = ?').run(room, a.user.id);
  const a2 = await again(w, a), { token } = await invite(a2, room, d);
  a2.off();
  await enter(d, token);
  assert.deepEqual([own(w, 'room', room, d), await read(d, room)], [[1], ['1번 글', '(잠김)']]);
  const b2 = await again(w, b);
  await round([b2, d]);
  assert.deepEqual([await read(d, room), asked(a2, b2, d)], [['1번 글', '2번 글'], []]);
});

test('이전 메시지 보이기가 꺼진 채널에서는 지금 번호를 아직 못 받은 구성원이 만든 링크에도 앞 번호를 두지 않는다', async (t) => {
  const { w, space, list: [a, b, c, d] } = await team(t, ['owner', 'mate', 'third', 'fourth']);
  const room = await make(a, space, { invite: [{ userId: b.user.id }, { userId: c.user.id }] });
  await round([a, b, c]);
  await write(a, room, '1번 글');
  await a.req('PATCH', `/api/rooms/${room}`, { historyVisible: false });
  a.off();
  await c.api('POST', `/api/rooms/${room}/leave`);
  await write(b, room, '2번 글');
  b.off(); c.off();
  w.db.prepare('DELETE FROM room_keys WHERE room_id = ? AND version = 2 AND user_id = ?').run(room, a.user.id);
  const a2 = await again(w, a), { token } = await invite(a2, room, d);
  assert.deepEqual(linked(w), []);
  a2.off();
  await enter(d, token);
  assert.deepEqual(own(w, 'room', room, d), []);
  const b2 = await again(w, b);
  await round([b2, d]);
  await write(b2, room, '새 글');
  assert.deepEqual([await read(d, room), asked(a2, b2, d)], [['새 글'], []]);
});

test('내보낸 사람의 구성원 줄이나 쓴 링크를 서버 DB 에서 되살려도, 링크를 스스로 확인한 적 없던 구성원의 앱이 새 열쇠를 주지 않는다', async (t) => {
  const put = (w, table, r) => w.db.prepare(`INSERT INTO ${table} (${Object.keys(r).join()}) VALUES (${Object.keys(r).map(() => '?').join()})`).run(...Object.values(r));
  const row = (w, sql, ...a) => ({ ...w.db.prepare(sql).get(...a) });
  // hide: 서버가 확인된 사람을 알려 주지 않음(고친 서버). 그래도 나간 것을 본 앱은 스스로 막아요
  for (const [what, hide] of [['member', false], ['member', true], ['link', false]]) for (const restart of [false, true]) {
    const { w, space, list: [a, b, n] } = await team(t, ['owner', 'mate', 'third']);
    const room = await make(a, space, { invite: [{ userId: b.user.id }] });
    await round([a, b]);
    await write(a, room, '글');
    const { token } = await invite(a, room, n), pass = row(w, "SELECT * FROM invite_passes WHERE kind = 'room'"), link = row(w, 'SELECT * FROM room_invite_links');
    await enter(n, token);
    const use = row(w, 'SELECT * FROM invite_uses'), member = row(w, 'SELECT * FROM members WHERE room_id = ? AND user_id = ?', room, n.user.id);
    await a.vault.sync();
    if (hide) b.hooks.after = (m, p, out) => { if (p.startsWith('/api/keys?')) for (const x of [...out.spaces, ...out.rooms]) delete x.entered; return out; };
    await round([b, a], 2);
    await kick(a, room, n);
    await round([b], 2);
    await write(b, room, '내보낸 뒤');
    a.off();
    b.hooks.after = null;
    if (what === 'member') { put(w, 'members', member); put(w, 'invite_uses', { ...use, confirmed: 0 }); } else {
      w.db.prepare('UPDATE room_invite_links SET accepted_at = NULL, accepted_by = NULL, revoked_at = NULL WHERE id = ?').run(link.id);
      put(w, 'invite_passes', pass);
    }
    const x = restart ? await again(w, b) : b;
    await round([x], 3);
    assert.deepEqual([own(w, 'room', room, n), linked(w)], [[], []], `${what} ${hide} ${restart}`);
    // 정상으로 다시 부르면 묻지 않고 바로 열려요
    if (what === 'member') w.db.prepare('DELETE FROM members WHERE room_id = ? AND user_id = ?').run(room, n.user.id);
    x.asks.length = 0;
    const next = await invite(x, room, n);
    x.off();
    await enter(n, next.token);
    assert.deepEqual(await read(n, room), ['글', '내보낸 뒤']);
    await write(n, room, '돌아옴');
    const [a2, b2] = [await again(w, a), await again(w, x)];
    await round([a2, b2, n]);
    assert.deepEqual([await read(b2, room), asked(a2, b2, n)], [['글', '내보낸 뒤', '돌아옴'], []]);
  }
});

test('다시 들어왔다 또 내보낸 것을 앱을 다시 켜며 알아도, 되살린 사람에게 새 열쇠를 주지 않는다', async (t) => {
  const { w, space, list: [a, b, n] } = await team(t, ['owner', 'mate', 'third']);
  const room = await make(a, space, { invite: [{ userId: b.user.id }] });
  await round([a, b]);
  await enter(n, (await invite(a, room, n)).token);
  await round([a, b], 2);
  await kick(a, room, n);
  await round([a, b], 2);
  // 둘째 링크로 돌아온 것을 고친 서버가 b 에게만 알려 주지 않음
  const { token } = await invite(a, room, n);
  b.hooks.after = (m, p, out) => { if (p.startsWith('/api/keys?')) for (const x of [...out.spaces, ...out.rooms]) delete x.entered; return out; };
  await enter(n, token);
  await round([a, b]);
  const rows = [['invite_uses', w.db.prepare('SELECT * FROM invite_uses').get()], ['members', w.db.prepare('SELECT * FROM members WHERE room_id = ? AND user_id = ?').get(room, n.user.id)]];
  b.off();
  await kick(a, room, n);
  await round([a], 2);
  a.off();
  const x = await again(w, b);
  await round([x], 2);
  for (const [table, r] of rows) w.db.prepare(`INSERT INTO ${table} (${Object.keys(r).join()}) VALUES (${Object.keys(r).map(() => '?').join()})`).run(...Object.values(r));
  await round([x]);
  assert.deepEqual(own(w, 'room', room, n), []);
});

test('들어온 사람은 구성원의 앱마다 한 번만 확인하고, 15일이 지나면 서버가 더 알려 주지 않는다', async (t) => {
  const { w, space, list: [a, b, c, n] } = await team(t, ['owner', 'mate', 'third', 'fourth']);
  const room = await make(a, space, { invite: [{ userId: b.user.id }, { userId: c.user.id }] });
  await round([a, b, c]);
  const { token } = await invite(a, room, n);
  await enter(n, token);
  await round([a, b, c, n]);
  assert.deepEqual([a, b, c].map((x) => Object.keys(x.vault.trust.left[`r:${room}`] || {}).filter((k) => k.startsWith('link:')).length), [1, 1, 1]);
  // 다 적은 뒤의 맞추기는 아무것도 하지 않고 열쇠 기억도 그대로예요(요청은 이 시험의 전체 워크스페이스 것: 가입 증명이 없음)
  for (const x of [a, b, c]) {
    const calls = [], was = JSON.stringify(x.vault.trust);
    x.hooks.before = (m, p) => { calls.push(`${m} ${p}`); };
    await x.vault.sync();
    x.hooks.before = null;
    assert.deepEqual([calls.filter((p) => !p.startsWith('GET /api/keys') && p !== 'POST /api/keys/requests'), JSON.stringify(x.vault.trust) === was], [[], true], calls.join());
  }
  const entered = async () => (await b.api('GET', '/api/keys?people=0')).rooms.find((r) => r.roomId === room).entered?.length || 0;
  assert.equal(await entered(), 1);
  w.db.prepare('UPDATE invite_uses SET created_at = ?').run(new Date(Date.now() - 15 * DAY - 1000).toISOString());
  assert.equal(await entered(), 0);
});

test('구성원이 엉뚱한 열쇠를 건네도 링크로 들어온 사람의 채널은 앱을 다시 켜도 열린다', async (t) => {
  const { w, space, list: [a, m, n] } = await team(t, ['owner', 'mal', 'third']);
  const room = await make(a, space, { invite: [{ userId: m.user.id }] });
  await round([a, m]);
  await write(a, room, '글');
  const { token } = await invite(a, room, n);
  a.off();
  await enter(n, token);
  const to = n.vault.me, wrapped = e2ee.sealKey(e2ee.newKey(), to.publicKey, e2ee.keyContext.room(room, 1));
  await m.api('POST', '/api/keys/grants', { kind: 'room', targetId: room, userId: n.user.id, keys: [{ version: 1, wrapped, prev: 0, proof: '', sig: e2ee.sign(m.vault.me.signKey, e2ee.grantMessage.user({ kind: 'room', targetId: room, version: 1, userId: n.user.id, publicKey: to.publicKey, by: m.user.id, prev: 0, proof: '', wrapped })) }] });
  assert.equal(w.db.prepare('SELECT created_by AS g FROM room_keys WHERE user_id = ?').get(n.user.id).g, m.user.id, '다른 앱에는 구성원이 서명한 줄');
  m.off();
  await n.vault.sync();
  const n2 = await again(w, n);
  await round([n2]);
  assert.deepEqual(await read(n2, room), ['글']);
  await write(n2, room, '답');
  const a2 = await again(w, a);
  await round([a2, n2]);
  assert.deepEqual([await read(a2, room), asked(a2, n2), waiting(w)], [['글', '답'], [], []]);
});

test('서버가 꾸민 링크·들어온 사람·잠글 곳은 쓰지 않는다', async (t) => {
  const { w, space, list: [a, b, c], outside: [spy] } = await team(t, ['owner', 'mate', 'third'], ['spy']);
  const room = await make(a, space, { invite: [{ userId: b.user.id }] });
  await round([a, b]);
  await write(a, room, '비밀');
  const { token } = await invite(a, room, c), secret = e2ee.newInviteSecret(), fake = e2ee.inviteKeys(secret);
  const real = JSON.parse(w.db.prepare("SELECT pass FROM invite_passes WHERE kind = 'room'").get().pass);
  // 만든 사람의 서명을 그대로 두고 링크 열쇠와 잠글 곳만 바꿈. 번호가 빠진 것처럼 꾸며도 채우지 않아요
  w.db.prepare("UPDATE invite_passes SET pass = ? WHERE kind = 'room'").run(JSON.stringify({ ...real, linkKey: fake.linkKey, boxKey: fake.boxKey }));
  w.db.prepare('DELETE FROM invite_keys').run();
  await round([a, b]);
  assert.deepEqual(linked(w), []);
  // 끼워 넣은 사람: 구성원 줄만 있거나, 자기가 서명한 초대가 있어도 새 구성원의 앱은 받아들이지 않아요
  const at = new Date().toISOString();
  w.db.prepare('INSERT INTO space_members (space_id, user_id, is_admin, joined_at) VALUES (?, ?, 0, ?)').run(space, spy.user.id, at);
  w.db.prepare("INSERT INTO members (room_id, user_id, role, ai, last_read_id, joined_at) VALUES (?, ?, '', 'none', 0, ?)").run(room, spy.user.id, at);
  const serverId = spy.vault.serverId, me = spy.vault.me;
  const use = { publicKey: me.publicKey, signPublicKey: me.signPublicKey, sig: e2ee.sign(fake.signKey, e2ee.inviteText.use({ serverId, linkKey: fake.linkKey, userId: me.userId, publicKey: me.publicKey, signPublicKey: me.signPublicKey })) };
  const put = (pass) => w.db.prepare('INSERT OR REPLACE INTO invite_uses (kind, target_id, user_id, upto, pass, use, created_at) VALUES (?, ?, ?, 1, ?, ?, ?)').run('room', room, me.userId, JSON.stringify(pass), JSON.stringify(use), at);
  const body = { version: 1, top: 1, expiresAt: Date.now() + DAY, linkKey: fake.linkKey, boxKey: fake.boxKey };
  const text = (p) => e2ee.inviteText.pass({ serverId, kind: 'room', targetId: room, ...p });
  const mine = { ...body, by: me.userId, publicKey: me.publicKey, signPublicKey: me.signPublicKey };
  for (const pass of [real, { ...real, linkKey: fake.linkKey, boxKey: fake.boxKey }, { ...mine, sig: e2ee.sign(me.signKey, text(mine)) }, { ...mine, by: a.user.id, sig: e2ee.sign(me.signKey, text({ ...mine, by: a.user.id })) }]) {
    put(pass);
    for (const x of [a, b]) x.vault.lentLooked.clear();
    await round([a, b]);
    assert.deepEqual(own(w, 'room', room, spy), []);
  }
  // 다른 방에서 진짜로 쓴 초대를 이 방 것으로 내밀어도
  const other = await make(a, space);
  const { token: there } = await invite(a, other, spy);
  await enter(spy, there);
  const used = w.db.prepare("SELECT pass, use FROM invite_uses WHERE kind = 'room' AND target_id = ?").get(other);
  w.db.prepare("UPDATE invite_uses SET pass = ?, use = ? WHERE kind = 'room' AND target_id = ?").run(used.pass, used.use, room);
  await round([a, b]);
  assert.deepEqual(own(w, 'room', room, spy), []);
  assert.ok(e2ee.isInviteSecret(token));
});

test('나간 사람을 서버가 쓴 초대와 함께 되살려도, 쓴 것을 본 앱은 다시 받지 않고 그 링크에 새 번호를 채우지도 않는다', async (t) => {
  const { w, space, list: [a, b] } = await team(t);
  const room = await make(a, space);
  const { token } = await invite(a, room, b);
  const pass = w.db.prepare("SELECT * FROM invite_passes WHERE kind = 'room'").get(), link = w.db.prepare('SELECT * FROM room_invite_links').get();
  await enter(b, token);
  const use = w.db.prepare('SELECT * FROM invite_uses').get(), row = w.db.prepare('SELECT * FROM members WHERE room_id = ? AND user_id = ?').get(room, b.user.id);
  await a.vault.sync();
  await kick(a, room, b);
  await a.vault.sync();
  await write(a, room, '나간 뒤');
  assert.equal(version(w, 'rooms', room), 2);
  const put = (table, r) => w.db.prepare(`INSERT INTO ${table} (${Object.keys(r).join()}) VALUES (${Object.keys(r).map(() => '?').join()})`).run(...Object.values(r));
  put('members', row);
  put('invite_uses', use);
  w.db.prepare('UPDATE room_invite_links SET accepted_at = NULL, accepted_by = NULL WHERE id = ?').run(link.id);
  put('invite_passes', pass);
  for (const c of [a, await again(w, a)]) {
    await round([c]);
    assert.deepEqual([own(w, 'room', room, b), linked(w)], [[], []]);
  }
});

test('구성원 한 명이 링크에 가짜 번호를 끼워도 들어온 앱은 기억하지 않고, 구성원의 앱이 켜지면 묻지 않고 이어진다', async (t) => {
  const { w, space, list: [a, b, c, d] } = await team(t, ['owner', 'mate', 'third', 'fourth']);
  const room = await make(a, space, { invite: [{ userId: b.user.id }, { userId: c.user.id }] });
  await round([a, b, c]);
  await write(a, room, '1번 글');
  const { token, invite: made } = await invite(a, room, d);
  b.hooks.before = (m, p) => { if (p === '/api/keys/invites') throw Object.assign(new Error('늦음'), { status: 503 }); };
  a.off();
  await c.api('POST', `/api/rooms/${room}/leave`);
  await b.vault.sync();
  await write(b, room, '2번 글');
  // 앞 번호를 아는 사람이 이음까지 맞춘 가짜 2번
  const bad = e2ee.newKey(), me = b.vault.me, pass = JSON.parse(w.db.prepare("SELECT pass FROM invite_passes WHERE kind = 'room'").get().pass);
  const proof = e2ee.chainProof(b.vault.roomKeys.get(room).get(1), { kind: 'room', targetId: room, version: 2, prev: 1 }, bad), wrapped = e2ee.sealKey(bad, pass.boxKey, e2ee.keyContext.room(room, 2));
  const sig = e2ee.sign(me.signKey, e2ee.grantMessage.user({ kind: 'room', targetId: room, version: 2, userId: pass.by, publicKey: pass.boxKey, by: me.userId, prev: 1, proof, wrapped }));
  b.hooks = {};
  assert.deepEqual(await b.api('POST', '/api/keys/invites', { id: made.id, kind: 'room', keys: [{ version: 2, wrapped, sig, prev: 1, proof }] }), { added: 1 });
  b.off();
  await enter(d, token);
  assert.deepEqual([own(w, 'room', room, d), await read(d, room)], [[1], ['1번 글', '(잠김)']]);
  const a2 = await again(w, a);
  await round([a2, d]);
  assert.deepEqual([await read(d, room), asked(a2, d), waiting(w)], [['1번 글', '2번 글'], [], []]);
});

test('들어온 사람을 확인해 준 구성원이 곧 나가도, 다른 구성원의 앱이 스스로 확인해 묻지 않는다', async (t) => {
  const { w, space, list: [a, b, c], outside: [guest] } = await team(t, ['owner', 'mate', 'third']);
  const room = await make(a, space, { invite: [{ userId: b.user.id }] });
  await round([a, b]);
  const { token } = await invite(a, room, guest);
  a.off();
  await enter(guest, token);
  await b.vault.sync();
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM invite_uses WHERE confirmed = 1').get().n, 2);
  await drop(a, space, b); // B 의 서명은 이제 증거가 아니에요
  const a2 = await again(w, a);
  await write(a2, room, '새 글');
  await round([a2, c, guest]);
  assert.deepEqual([await read(guest, room), own(w, 'space', space, guest), asked(a, a2, c, guest), waiting(w)], [['새 글'], [1, 2], [], []]);
});

test('서명된 기한에서 7일이 지나면 구성원의 앱은 링크로 들어온 것을 받지 않는다', async (t) => {
  const real = Date.now;
  t.after(() => { Date.now = real; });
  for (const [days, confirmed] of [[14, 1], [16, 0]]) {
    const { w, space, list: [a, b] } = await team(t);
    const room = await make(a, space), { token } = await invite(a, room, b);
    a.off();
    await enter(b, token);
    b.off();
    Date.now = () => real() + days * DAY;
    try { await again(w, a); } finally { Date.now = real; }
    assert.equal(w.db.prepare('SELECT confirmed FROM invite_uses').get().confirmed, confirmed, `${days}일`);
  }
});

test('구성원의 열쇠를 서버가 바꿔 끼우면, 링크로 막 들어온 앱은 그 사람을 있던 구성원으로 적지 않는다', async (t) => {
  const { w, space, list: [a, b, c], outside: [guest, spy] } = await team(t, ['owner', 'mate', 'third'], ['guest', 'spy']);
  const room = await make(a, space, { invite: [{ userId: b.user.id }, { userId: c.user.id }] });
  await round([a, b, c]);
  const { token } = await invite(a, room, guest);
  a.off(); b.off();
  await c.api('POST', `/api/rooms/${room}/leave`);
  c.off();
  const { publicKey, signPublicKey } = spy.vault.me;
  w.db.prepare('UPDATE users SET public_key = ?, sign_public_key = ? WHERE id = ?').run(publicKey, signPublicKey, b.user.id);
  await enter(guest, token);
  await guest.vault.sync();
  assert.deepEqual([version(w, 'rooms', room), own(w, 'room', room, b)], [1, [1]]);
});

test('앞 번호와 이어지지 않는 지난 번호는 링크에서 받지 않는다', async (t) => {
  const { w, space, list: [a, b, c, d] } = await team(t, ['owner', 'mate', 'third', 'fourth']);
  const room = await make(a, space, { invite: [{ userId: b.user.id }, { userId: c.user.id }] });
  await round([a, b, c]);
  await write(a, room, '1번 글');
  const { token, invite: made } = await invite(a, room, d);
  a.off();
  b.hooks.before = (m, p) => { if (p === '/api/keys/invites') throw Object.assign(new Error('늦음'), { status: 503 }); };
  await c.api('POST', `/api/rooms/${room}/leave`);
  await b.vault.sync();
  await write(b, room, '2번 글');
  w.db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(room);
  await b.vault.sync();
  b.hooks = {};
  // 앞 번호의 열쇠를 모르고 지은 이음
  const key = e2ee.newKey(), me = b.vault.me, pass = JSON.parse(w.db.prepare("SELECT pass FROM invite_passes WHERE kind = 'room'").get().pass);
  const proof = e2ee.chainProof(e2ee.newKey(), { kind: 'room', targetId: room, version: 2, prev: 1 }, key), wrapped = e2ee.sealKey(key, pass.boxKey, e2ee.keyContext.room(room, 2));
  const sig = e2ee.sign(me.signKey, e2ee.grantMessage.user({ kind: 'room', targetId: room, version: 2, userId: pass.by, publicKey: pass.boxKey, by: me.userId, prev: 1, proof, wrapped }));
  assert.deepEqual(await b.api('POST', '/api/keys/invites', { id: made.id, kind: 'room', keys: [{ version: 2, wrapped, sig, prev: 1, proof }] }), { added: 1 });
  await b.vault.sync(); // 남은 3번은 그대로 채워져요
  b.off();
  await enter(d, token);
  assert.deepEqual([version(w, 'rooms', room), linked(w), own(w, 'room', room, d).includes(2)], [3, [], false]);
  const a2 = await again(w, a), b2 = await again(w, b);
  await round([b2, a2, d]);
  assert.deepEqual([await read(d, room), asked(a2, b2, d)], [['1번 글', '2번 글'], []]);
});

test('들어온 사람이 확인받기 전에 비밀번호를 다시 정하거나 구성원이 새 번호를 만들어도 묻지 않는다', async (t) => {
  const { w, space, list: [a, b, c] } = await team(t, ['owner', 'mate', 'third']);
  const room = await make(a, space, { invite: [{ userId: c.user.id }] });
  await round([a, c]);
  await write(a, room, '글');
  const { token } = await invite(a, room, b);
  a.off();
  await enter(b, token);
  await c.api('POST', `/api/rooms/${room}/leave`); // 새 번호가 필요한 채로 A 가 켜져요
  b.off(); c.off();
  const a2 = await again(w, a);
  await write(a2, room, '새 글');
  assert.deepEqual([version(w, 'rooms', room), own(w, 'room', room, b)], [2, [1, 2]]);
  const b2 = await again(w, b);
  assert.deepEqual([await read(b2, room), asked(a, a2, b2), waiting(w)], [['글', '새 글'], [], []]);
});

test('링크로 들어온 사람이 만든 링크로도, 확인받기 전부터 이어 들어올 수 있다', async (t) => {
  const { w, space, list: [a, b, c] } = await team(t, ['owner', 'mate', 'third']);
  const room = await make(a, space);
  await write(a, room, '글');
  const one = await invite(a, room, b);
  a.off();
  await enter(b, one.token);
  const two = await invite(b, room, c);
  b.off();
  await enter(c, two.token);
  assert.deepEqual(await read(c, room), ['글']);
  await c.vault.sync(); // C 가 켜져 있어도 아직 확인받지 못한 사람이라 B 를 대신 확인해 주지 못해요
  assert.equal(w.db.prepare("SELECT COUNT(*) AS n FROM invite_uses WHERE kind = 'room' AND confirmed = 0").get().n, 2);
  w.db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(room);
  const now = version(w, 'rooms', room), a2 = await again(w, a); // 켜지면서 바로 새 번호를 만들 때도 둘 다 들어가요
  await write(a2, room, '새 번호');
  assert.ok(version(w, 'rooms', room) > now);
  assert.deepEqual([b, c].map((x) => own(w, 'room', room, x).at(-1)), Array(2).fill(version(w, 'rooms', room)));
  const b2 = await again(w, b);
  await round([a2, b2, c]);
  assert.deepEqual([await read(b2, room), await read(c, room), asked(a, a2, b, b2, c), waiting(w)], [['글', '새 번호'], ['글', '새 번호'], [], []]);
});

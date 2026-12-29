// 사람이 바뀐 것이 켜 둔 앱에 바로 닿는지: 앱 관리자 지정·해제(S2P-13), 계정을 삭제한 사람과의 다이렉트 메시지(S2P-16·17), 삭제 확인 창에 쓰는 채널 수(S2P-14)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import WebSocket from 'ws';
import { createRoomServer } from '../src/server.js';
import { appClient, openSocket, PROTO_HEADER } from './support/client.js';
import { until } from './support/until.mjs';

const till = (check, ms) => until(check, '소식', ms).catch(() => undefined); // ms: 오지 않는지 볼 때만 짧게

async function fixture(t, options = {}) {
  const server = createRoomServer({ rateLimit: false, ...options });
  t.after(async () => { await server.close(); server.db.close(); });
  await new Promise((resolve) => server.server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.server.address().port;
  const raw = async (method, route, payload, token) => {
    const response = await fetch(origin + route, {
      method, headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    return { status: response.status, ...await response.json() };
  };
  const app = appClient(raw), password = 'ohabout-people-local-2026';
  const join = async (name, admin, body = { orgAdmin: false }) => {
    const email = name + '@example.com';
    const signed = await app('POST', '/api/signup', { email, name, password });
    if (admin) assert.equal((await app('POST', '/api/admin/users/' + signed.user.id, { status: 'active', ...body }, admin.token)).status, 200);
    return app('POST', '/api/login', { email, password });
  };
  const listen = async (who) => { const sock = await openSocket(WebSocket, origin, who.token); t.after(() => sock.close()); return sock; };
  const owner = await join('people-owner'), peer = await join('people-peer', owner);
  return { server, raw, app, join, listen, owner, peer };
}

test('앱 관리자로 지정하거나 해제하면 그 사람의 켜 둔 앱이 내 정보와 채널 목록을 다시 받게 알린다', async (t) => {
  const { app, raw, listen, owner, peer } = await fixture(t);
  const [mac, phone, other] = [await listen(peer), await listen(peer), await listen(owner)];
  const set = (isAdmin) => app('POST', '/api/admin/users/' + peer.user.id, { isAdmin }, owner.token);
  for (const on of [true, false]) {
    for (const s of [mac, phone, other]) s.events.length = 0;
    assert.equal((await set(on)).status, 200);
    for (const s of [mac, phone]) {
      assert.ok(await till(() => s.events.find((e) => e.type === 'org_changed')), `${on ? '지정' : '해제'}: 내 정보를 다시 받음`);
      assert.ok(await till(() => s.events.find((e) => e.type === 'spaces.changed')), '워크스페이스·채널에서 할 수 있는 일도 다시 받음');
    }
    assert.equal((await raw('GET', '/api/me', undefined, peer.token)).user.isAdmin, on);
    assert.ok(!other.events.some((e) => e.type === 'org_changed'), '바뀌지 않은 사람에게는 보내지 않음');
  }
  mac.events.length = 0;
  await set(false);
  assert.equal(await till(() => mac.events.find((e) => e.type === 'org_changed'), 150), undefined, '이미 그대로면 알리지 않음');
});

test('프로필을 고치면 내 다른 기기도 내 정보를 다시 받고, 고친 칸만 보내면 그 사이 다른 기기에서 바꾼 칸은 그대로다', async (t) => {
  const { raw, listen, owner, peer } = await fixture(t);
  const [mac, other] = [await listen(peer), await listen(owner)];
  const save = (body) => raw('PATCH', '/api/me', body, peer.token);
  const told = (ms) => till(() => mac.events.find((e) => e.type === 'org_changed'), ms); // 옛 Mac 앱(1.0.97)도 이 알림이면 내 정보를 다시 읽어요
  for (const body of [{ name: '새 이름' }, { title: '기획' }, { statusText: '휴가' }, { tone: 3 }]) {
    mac.events.length = 0;
    assert.equal((await save(body)).status, 200);
    assert.ok(await told(), JSON.stringify(body));
  }
  const me = (await raw('GET', '/api/me', undefined, peer.token)).user;
  assert.deepEqual([me.name, me.title, me.statusText, me.tone], ['새 이름', '기획', '휴가', 3], '한 칸씩 보내도 나머지는 그대로');
  assert.ok(!other.events.some((e) => e.type === 'org_changed'), '다른 사람에게는 보내지 않음');
  mac.events.length = 0;
  await save({ title: '기획' });
  assert.equal(await told(150), undefined, '그대로면 알리지 않음');
  assert.equal((await raw('PUT', '/api/me/directory-hidden', { hidden: true }, peer.token)).status, 200);
  assert.ok(await told(), '구성원 목록에서 나 숨기기도');
});

test('사용자 관리를 열어 둔 앱 관리자: 임시 비밀번호를 만들거나 다른 관리자가 처리하면 목록을 다시 받게 알리고, 다른 사람에게는 알리지 않는다', async (t) => {
  const { app, listen, owner, peer, join } = await fixture(t, { publicEmailDomains: ['example.com'] });
  const third = await join('people-third', owner);
  const [admin, other] = [await listen(owner), await listen(peer)];
  const told = () => till(() => admin.events.find((e) => e.type === 'users.changed'));
  for (const [path, body] of [['/reset-password', {}], ['', { status: 'disabled' }], ['', { status: 'active' }], ['', { isAdmin: true }]]) {
    admin.events.length = 0;
    assert.equal((await app('POST', `/api/admin/users/${third.user.id}${path}`, body, owner.token)).status, 200);
    assert.ok(await told(), path + JSON.stringify(body));
  }
  assert.ok(!other.events.some((e) => e.type === 'users.changed'));
});

test('계정을 삭제한 사람과의 다이렉트 메시지: 이름은 "삭제된 계정"이고, 열어 둔 화면도 바로 바뀌며, 아무도 받지 못하는 글은 받지 않는다', async (t) => {
  const { server, app, raw, listen, owner, peer } = await fixture(t);
  const { room: dm } = await app('POST', '/api/dm', { userId: peer.user.id }, owner.token);
  await app.syncAll();
  const at = '/api/rooms/' + dm.id;
  const mine = (await app('POST', at + '/messages', { body: '잘 지내요?' }, owner.token)).messages[0];
  const sock = await listen(owner);
  assert.equal(server.eraseAccount(peer.user.id), true);
  const changed = await till(() => sock.events.find((e) => e.event === 'room.changed' && e.roomId === dm.id));
  assert.ok(changed, '열어 둔 대화의 머리줄과 입력칸이 바뀌게');
  assert.deepEqual([changed.data.title, changed.data.dm.name, changed.data.dm.userId, changed.data.dmUnavailable], ['삭제된 계정', '삭제된 계정', null, true]);
  const snap = await app('GET', at, undefined, owner.token);
  assert.deepEqual([snap.room.title, snap.room.dm.userId, snap.room.dmUnavailable], ['삭제된 계정', null, true]);
  assert.equal((await app('GET', '/api/rooms', undefined, owner.token)).rooms.find((r) => r.id === dm.id).title, '삭제된 계정');
  assert.equal((await app('POST', at + '/messages', { body: '아무도 받지 못하는 글' }, owner.token)).error?.code, 'dm_unavailable');
  assert.equal((await raw('POST', at + '/files', undefined, owner.token)).error?.code, 'dm_unavailable');
  // 지난 글은 그대로 보고, 내 글은 지울 수 있음
  assert.ok(snap.messages.some((m) => m.id === mine.id && !m.deleted));
  assert.equal((await raw('DELETE', at + '/messages/' + mine.id, undefined, owner.token)).status, 200);
});

test('잠시 사용이 중지된 사람과의 다이렉트 메시지는 그대로 쓸 수 있다(다시 쓰면 받음)', async (t) => {
  const { app, owner, peer } = await fixture(t);
  const { room: dm } = await app('POST', '/api/dm', { userId: peer.user.id }, owner.token);
  await app.syncAll();
  assert.equal((await app('POST', '/api/admin/users/' + peer.user.id, { status: 'disabled' }, owner.token)).status, 200);
  assert.equal((await app('GET', '/api/rooms/' + dm.id, undefined, owner.token)).room.dmUnavailable, false);
  assert.equal((await app('POST', '/api/rooms/' + dm.id + '/messages', { body: '돌아오면 봐 주세요' }, owner.token)).status, 200);
});

// 회사 전용 가입을 켠 회사의 직원(member)과 다른 회사 사람(partner)이 여러 회사 프로젝트에서 만나 1:1 대화를 함
async function project(t, options = {}) {
  const { server, raw, app, listen, owner: root } = await fixture(t, { publicEmailDomains: ['public.example.com'], ...options });
  const account = async (name, domain, approver) => {
    const email = `${name}@${domain}`, password = 'fixture-password', { user } = await app('POST', '/api/signup', { email, password, name });
    if (approver) assert.equal((await app(...(user.approvalBy === 'org' ? ['PATCH', `/api/org/users/${user.id}`] : ['POST', `/api/admin/users/${user.id}`]), { status: 'active' }, approver.token)).status, 200);
    return { id: user.id, name, token: (await app('POST', '/api/login', { email, password })).token };
  };
  const partner = await account('partner', 'partner.example.com', root), owner = await account('owner', 'review.example.com', root);
  const home = (await app('PUT', '/api/org/home', { name: 'Review' }, owner.token)).homeSpace.id;
  assert.equal((await raw('PATCH', '/api/org/settings', { companyOnly: true }, owner.token)).status, 200);
  const member = await account('member', 'review.example.com', owner);
  await app.syncAll(); await app.syncAll();
  const make = async (name) => {
    const { id } = (await app('POST', '/api/spaces', { name, parentId: home, project: true }, owner.token)).space;
    for (const p of [member, partner]) await join(id, p);
    return id;
  };
  const join = async (id, p) => { assert.equal((await app('POST', `/api/spaces/${id}/members`, { userId: p.id }, owner.token)).status, 200); await app.syncAll(); };
  const leave = async (id, who, by = who) => assert.equal((await raw('DELETE', `/api/spaces/${id}/members/${who.id}`, undefined, by.token)).status, 200);
  const id = await make('공동 프로젝트'), dm = (await app('POST', '/api/dm', { userId: partner.id }, member.token)).room;
  assert.deepEqual([dm.spaceId, dm.dm.name, dm.dmUnavailable], [id, 'partner', false]);
  await app.syncAll();
  const say = (who, body) => app('POST', `/api/rooms/${dm.id}/messages`, { body }, who.token);
  assert.equal((await say(member, '처음 글')).status, 200);
  const see = async (who) => { const r = await raw('GET', `/api/rooms/${dm.id}`, undefined, who.token); return r.status === 200 ? [r.room.title, r.room.dm.userId, r.room.dmUnavailable] : r.status; };
  return { root, server, raw, app, listen, owner, member, partner, id, dm, make, join, leave, say, see };
}

for (const how of ['스스로 나감', '관리자가 내보냄']) test(`워크스페이스에서 빠졌을 뿐인 사람(${how})은 "삭제된 계정"이 아니다: 이름은 그대로이고 보낼 수 없으며, 다시 함께하면 저절로 이어진다`, async (t) => {
  const w = await project(t), { member, partner, owner, dm } = w;
  const [mine, theirs] = [await w.listen(member), await w.listen(partner)], change = () => mine.events.filter((e) => e.event === 'room.changed' && e.roomId === dm.id).at(-1)?.data;
  await w.leave(w.id, partner, how === '스스로 나감' ? partner : owner);
  assert.deepEqual(await w.see(member), ['partner', partner.id, true]);
  assert.deepEqual((({ title, dmUnavailable }) => [title, dmUnavailable])(await till(change)), ['partner', true], '열어 둔 화면도 바로');
  assert.equal((await w.raw('GET', '/api/rooms', undefined, member.token)).rooms.find((r) => r.id === dm.id).title, 'partner');
  assert.equal((await w.say(member, '아직 계세요?')).error?.code, 'dm_unavailable');
  assert.equal((await w.raw('POST', `/api/rooms/${dm.id}/files`, undefined, member.token)).error?.code, 'dm_unavailable');
  assert.equal(await w.see(partner), 404, '빠진 사람에게는 보이지 않음');
  assert.ok(!(await w.raw('GET', '/api/rooms', undefined, partner.token)).rooms.some((r) => r.id === dm.id));
  assert.equal((await till(() => theirs.events.find((e) => e.event === 'member.changed' && e.roomId === dm.id && e.data.left === partner.id))).data.space, true, '빠진 사람의 앱은 화면을 닫고 쓰던 글은 남김');
  // 다시 들어옴
  mine.events.length = theirs.events.length = 0;
  await w.join(w.id, partner);
  assert.equal((await till(change)).dmUnavailable, false, '열어 둔 화면의 입력칸이 다시 열림');
  assert.ok(await till(() => theirs.events.find((e) => e.event === 'member.changed' && e.roomId === dm.id && e.data.member?.userId === partner.id)));
  assert.deepEqual([await w.see(member), await w.see(partner)], [['partner', partner.id, false], ['member', member.id, false]]);
  assert.equal((await w.say(partner, '돌아왔어요')).status, 200);
  assert.deepEqual((await w.app('GET', `/api/rooms/${dm.id}`, undefined, partner.token)).messages.filter((m) => m.kind === 'chat').map((m) => m.body), ['처음 글', '돌아왔어요'], '지난 글도 그대로 열림');
  assert.deepEqual(w.app.asks.filter((a) => a.kind === 'room' && a.targetId === dm.id), [], '아무에게도 묻지 않음');
});

test('함께 쓰는 다른 워크스페이스가 있으면 1:1 대화를 그리로 옮겨 끊기지 않고, 나중에 다른 곳에서 만나도 이어진다', async (t) => {
  const w = await project(t), { member, partner, dm } = w, second = await w.make('둘째 프로젝트');
  await w.leave(w.id, partner);
  assert.deepEqual([await w.see(member), await w.see(partner)], [['partner', partner.id, false], ['member', member.id, false]]);
  assert.equal(w.server.db.prepare('SELECT space_id FROM rooms WHERE id = ?').get(dm.id).space_id, second);
  assert.equal((await w.say(partner, '이어서')).status, 200);
  await w.leave(second, partner);
  assert.equal((await w.see(member))[2], true);
  await w.make('셋째 프로젝트');
  assert.deepEqual([await w.see(member), await w.see(partner)], [['partner', partner.id, false], ['member', member.id, false]]);
  assert.equal((await w.say(member, '여기서 만나네요')).status, 200);
});

test('빠진 뒤 정말 계정을 삭제하면 그때 "삭제된 계정"이 된다', async (t) => {
  const w = await project(t);
  await w.leave(w.id, w.partner);
  assert.equal(w.server.eraseAccount(w.partner.id), true);
  assert.deepEqual(await w.see(w.member), ['삭제된 계정', null, true]);
});

test('예전 서버가 구성원 줄까지 지운 1:1 대화: 이름은 그대로이고 보낼 수 없으며, 다시 함께 있을 때 어느 쪽이 열어도 되살아난다', async (t) => {
  for (const opener of ['member', 'partner']) {
    const w = await project(t), { member, partner, dm } = w, other = opener === 'member' ? partner : member;
    await w.leave(w.id, partner);
    w.server.db.prepare('DELETE FROM members WHERE room_id = ? AND user_id = ?').run(dm.id, partner.id);
    w.server.db.prepare('DELETE FROM room_keys WHERE room_id = ? AND user_id = ?').run(dm.id, partner.id);
    assert.deepEqual(await w.see(member), ['partner', partner.id, true]);
    assert.equal((await w.app('POST', '/api/dm', { userId: other.id }, w[opener].token)).status, 404, '함께 있지 않으면 열지 못함');
    await w.join(w.id, partner);
    const back = await w.app('POST', '/api/dm', { userId: other.id }, w[opener].token);
    assert.deepEqual([back.status, back.room.id, back.room.dmUnavailable], [200, dm.id, false], opener);
    assert.deepEqual([(await w.see(member))[2], (await w.see(partner))[2]], [false, false]);
  }
});

// 1:1 대화에서는 워크스페이스에서 빠져도 구성원 줄이 남아요. 그 줄만 보고 "이 대화를 볼 수 있는 사람"으로 치지 않는지(채널에서 빠졌을 때와 같게)
const OUTSIDE = { id: 'fake', label: '가짜', scope: 'user', identity: 'oauth', triggers: true, outGapMs: 0, how: () => [], cleanEvents: (v) => v, reply: async () => ({ postId: 'p' }), guide: async () => ({ postId: 'g' }), onDisconnect: async () => {} };
async function withBot(t, where, owns = 'member') {
  const w = await project(t, { serviceBots: true, svcConnectors: true, publicUrl: 'https://ohabout.example.com', svcProviders: [OUTSIDE] }), { app, member, partner, server } = w;
  const host = w[owns], guest = owns === 'member' ? partner : member, ok = async (...a) => { const r = await app(...a); assert.ok(r.status < 300, JSON.stringify(r.error)); return r; };
  let room = w.dm.id;
  if (where === '채널') {
    room = (await ok('POST', '/api/rooms', { title: '채널', spaceId: w.id, visibility: 'private', invite: [{ userId: guest.id }] }, host.token)).room.id;
    await app.syncAll();
  }
  const bot = (await ok('POST', '/api/svc-bots', { name: '배포봇', handle: 'deploy', hostDevice: 'mac-host', whoCanAsk: 'room' }, host.token)).bot.id;
  await ok('PUT', `/api/rooms/${room}/svc-bots/mine`, { botId: bot }, host.token);
  const conn = server.svcConnect.saveConnection({ scope: 'user', ownerId: host.id, provider: 'fake', baseUrl: 'https://fake.example', extAccount: 'team', label: '팀', secret: { token: 'x' } });
  await ok('PUT', `/api/svc-bots/${bot}/connectors/fake`, { connectionId: conn }, host.token);
  server.svcConnect.linkIdentity({ provider: 'fake', extId: 'u-guest', userId: guest.id, how: 'oauth', label: '@guest' });
  let n = 0;
  const connection = server.db.prepare('SELECT * FROM svc_connections WHERE id = ?').get(conn);
  const ask = () => server.svcConnect.receive({ provider: 'fake', connection, bot, kind: 'call', extUser: { id: 'u-guest', login: 'guest' }, ref: { thread: `t#${++n}`, label: 't', url: 'https://fake.example/t', postId: `c${n}` }, payload: { source: 'fake', text: '배포해 줘', extUser: { id: 'u-guest' } } });
  const run = (kind = 'schedule') => Number(server.db.prepare("INSERT INTO svc_bot_runs (bot_id, owner_id, kind, source, room_id, state, created_at) VALUES (?, ?, ?, 'schedule', ?, 'waiting_mac', ?)").run(bot, host.id, kind, room, Date.now()).lastInsertRowid);
  const daily = async () => (await ok('POST', `/api/svc-bots/${bot}/triggers`, { kind: 'schedule', targetRoom: room, schedule: { every: 'day', time: '09:00', tz: 'Asia/Seoul' }, action: 'ai' }, host.token)).trigger.id;
  const get = async (path, who) => (await w.raw('GET', path, undefined, who.token)).status;
  return { ...w, ok, room, bot, host, guest, ask, run, daily, get };
}

for (const where of ['채널', '1:1 대화']) test(`워크스페이스에서 빠진 사람은 ${where}에 둔 상대의 서비스 봇을 바깥에서 부르지 못하고, 봇 사진과 실행이 있던 곳도 보지 못한다`, async (t) => {
  const w = await withBot(t, where), { server, room, bot, guest, host } = w;
  assert.equal(w.ask().result, 'queued', '빠지기 전에는 부를 수 있음');
  const runId = w.run();
  assert.deepEqual([await w.get(`/api/svc-bots/${bot}/photo`, guest), await w.get(`/api/svc-runs/${runId}/where`, guest)], [200, 200]);
  await w.leave(w.id, guest, w.owner);
  const queued = () => server.db.prepare("SELECT COUNT(*) AS n FROM svc_bot_inbox WHERE asker_id = ?").get(guest.id).n, before = queued();
  assert.equal(w.ask().result, 'asked', '모르는 사람이 부른 것처럼 주인에게 물음');
  assert.equal(queued(), before, '주인의 Mac 이 받아 갈 일이 생기지 않음');
  assert.deepEqual([await w.get(`/api/svc-bots/${bot}/photo`, guest), await w.get(`/api/svc-runs/${runId}/where`, guest)], [404, 404]);
  assert.deepEqual([await w.get(`/api/svc-bots/${bot}/photo`, host), await w.get(`/api/svc-runs/${runId}/where`, host)], [200, 200], '주인은 그대로');
  await w.join(w.id, guest);
  if (where !== '채널') assert.equal(w.ask().result, 'queued', '다시 함께하면 다시 부를 수 있음');
});

for (const where of ['채널', '1:1 대화']) test(`워크스페이스에서 빠진 사람이 ${where}에 둔 자기 서비스 봇은 그 자리에서 빠진다: 정해 둔 시각의 일이 볼 수 없는 곳으로 가지 않게`, async (t) => {
  const w = await withBot(t, where, 'partner'), { db } = w.server, { room, bot, guest, host } = w;
  const trigger = await w.daily(), live = w.run(), one = (sql, ...a) => db.prepare(sql).get(...a);
  await w.leave(w.id, host, w.owner);
  assert.equal(one('SELECT 1 FROM svc_bot_places WHERE bot_id = ? AND room_id = ?', bot, room), undefined);
  assert.deepEqual({ ...one('SELECT state, error FROM svc_bot_runs WHERE id = ?', live) }, { state: 'cancelled', error: 'left_room' });
  assert.equal(one('SELECT target_room FROM svc_bot_triggers WHERE id = ?', trigger).target_room, null);
  const notes = (await w.app('GET', `/api/rooms/${room}`, undefined, guest.token)).messages.filter((m) => m.meta?.event === 'service_bot').map((m) => m.meta.action);
  assert.deepEqual(notes, ['place', 'left'], '남은 사람에게는 봇이 빠졌다는 줄이 남음');
});

test('보낼 수 없는 1:1 대화를 결과 올릴 곳으로 정한 내 서비스 봇의 예약은 봇 화면에만 남고, 다시 함께하면 그 대화로 돌아간다', async (t) => {
  const w = await withBot(t, '1:1 대화'), { server, room, bot } = w;
  await w.daily();
  const fire = () => {
    server.db.prepare('UPDATE svc_bot_triggers SET next_at = ? WHERE bot_id = ?').run(Date.now() - 1000, bot);
    server.svcTick();
    return server.db.prepare("SELECT room_id FROM svc_bot_runs WHERE bot_id = ? AND kind = 'schedule' ORDER BY id DESC LIMIT 1").get(bot).room_id;
  };
  assert.equal(fire(), room);
  await w.leave(w.id, w.guest);
  assert.equal(fire(), null, '올릴 수 없는 대화로 보내 실패하지 않음');
  await w.join(w.id, w.guest);
  assert.equal(fire(), room);
});

for (const where of ['채널', '1:1 대화']) test(`주인의 계정이 잠시 중지된 동안 온 일도 정해 둔 ${where}에 올라간다: 다시 쓰게 된 뒤 그 자리에서 빠져 있지 않게`, async (t) => {
  const w = await withBot(t, where), { server, bot, room, host } = w;
  const made = await w.ok('POST', `/api/svc-bots/${bot}/triggers`, { kind: 'webhook', preset: 'generic', action: 'raw', targetRoom: room }, host.token);
  const send = async (text) => {
    const body = JSON.stringify({ text }), ts = String(Math.floor(Date.now() / 1000)), sig = createHmac('sha256', made.hook.secret).update(`${ts}.${body}`).digest('hex');
    const at = `http://127.0.0.1:${server.server.address().port}${new URL(made.hook.url, 'http://x').pathname}`;
    const got = await fetch(at, { method: 'POST', body, headers: { 'Content-Type': 'application/json', 'X-Ohabout-Timestamp': ts, 'X-Ohabout-Signature': `sha256=${sig}` } });
    assert.ok(got.ok, await got.text());
    return server.db.prepare('SELECT room_id FROM svc_bot_inbox ORDER BY rowid DESC LIMIT 1').get().room_id;
  };
  assert.equal(await send('하나'), room);
  assert.equal((await w.raw('POST', `/api/admin/users/${host.id}`, { status: 'disabled' }, w.root.token)).status, 200);
  assert.equal(await send('둘'), room);
});

test('1:1 대화에서 하던 게임은 상대가 워크스페이스에서 빠지면 나간 것으로 끝난다: 남은 사람이 끝없이 기다리지 않게', async (t) => {
  const w = await project(t), { app, raw, member, partner, dm } = w, at = `/api/rooms/${dm.id}/games`;
  const card = (await app('POST', `/api/rooms/${dm.id}/messages`, { kind: 'chat', body: '', game: { type: 'rps', config: { target: 'win' } } }, member.token)).messages[0];
  assert.equal((await raw('POST', `${at}/${card.id}/join`, {}, partner.token)).status, 200);
  assert.equal((await raw('POST', `${at}/${card.id}/start`, { salt: randomBytes(16).toString('hex') }, member.token)).game.status, 'running');
  await w.leave(w.id, partner);
  const game = (await app('GET', `/api/rooms/${dm.id}`, undefined, member.token)).messages.find((x) => x.id === card.id).game;
  assert.notEqual(game.status, 'running');
  assert.ok(!game.waiting?.includes(partner.id));
});

test('함께 쓰는 곳이 없어지거나 다시 생기면 두 사람의 접속 표시가 바로 맞는다(S2P-18): 바뀐 두 사람에게만 알리고 상태는 주지 않는다', async (t) => {
  const w = await project(t), { member, partner, owner, root, raw, dm } = w;
  const [mine, theirs, boss] = [await w.listen(member), await w.listen(partner), await w.listen(root)];
  const last = (s, who) => s.events.filter((e) => e.type === 'presence' && e.userId === who.id).at(-1)?.online, clear = () => { for (const s of [mine, theirs, boss]) s.events.length = 0; };
  const asked = async (who, of) => (await raw('GET', `/api/online?userId=${of.id}&presence=1`, undefined, who.token)).users.length;
  const macOf = async (who, of) => (await raw('GET', `/api/rooms/${dm.id}`, undefined, who.token)).members.find((m) => m.userId === of.id).online;
  await till(() => last(mine, partner));
  assert.equal(await macOf(member, partner), true);
  clear();
  await w.leave(w.id, partner, owner);
  assert.equal(await till(() => last(mine, partner) === false), true, '남은 사람: 접속 중이 바로 꺼짐');
  assert.equal(await till(() => last(theirs, member) === false), true, '빠진 사람도');
  assert.deepEqual([await asked(member, partner), await asked(partner, member), await macOf(member, partner)], [0, 0, false]);
  assert.ok(!boss.events.some((e) => e.type === 'presence' && [member.id, partner.id].includes(e.userId) && e.online === false), '여전히 함께 쓰는 사람에게는 보내지 않음');
  assert.ok(!mine.events.some((e) => e.type === 'presence' && e.userId === owner.id), '남아 있는 사람끼리도');
  // 떨어져 있는 동안 다시 켬: 만나면 물어보지 않아도 맞음
  clear(); theirs.close(); const again = await w.listen(partner);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(last(mine, partner), undefined, '떨어져 있는 동안에는 켜고 끈 것을 알리지 않음');
  await w.join(w.id, partner);
  assert.equal(await till(() => last(mine, partner)), true);
  assert.equal(await till(() => last(again, member)), true);
  assert.equal(await macOf(member, partner), true);
});

test('함께 쓰는 곳이 하나도 없게 된 사람은 상대의 사진·메일 주소를 더는 받지 못하고, 남은 사람은 상대의 이름과 사진을 계속 본다', async (t) => {
  const w = await project(t), { member, partner, owner, raw, dm } = w, photo = async (who, of) => (await raw('GET', `/api/users/${of.id}/photo`, undefined, who.token)).status;
  assert.deepEqual([await photo(partner, member), await photo(member, partner)], [200, 200]);
  await w.leave(w.id, partner, owner);
  assert.deepEqual([await photo(partner, member), await photo(member, partner)], [404, 200]);
  assert.equal((await raw('GET', `/api/rooms/${dm.id}`, undefined, member.token)).members.find((m) => m.userId === partner.id).name, 'partner');
  // 전체 워크스페이스로 다시 서로 보여도(이름은 보임), 메일 주소는 함께 쓰는 곳이 없으면 주지 않음
  const def = w.server.db.prepare('SELECT id FROM spaces WHERE is_default = 1').get().id, mail = async () => (await raw('GET', `/api/spaces/${def}/members`, undefined, partner.token)).members.find((m) => m.id === member.id)?.email;
  w.server.db.prepare('INSERT INTO space_members (space_id, user_id, is_admin, joined_at) VALUES (?, ?, 0, ?)').run(def, member.id, new Date().toISOString());
  assert.equal(await mail(), '');
});

test('빠진 사람의 1:1 대화 줄은 세지도 받지도 않는다: 구성원 수, 새로 잠가 줄 사람, 봇의 기억, 다시 물은 사람', async (t) => {
  const w = await project(t), { app, raw, member, partner, dm } = w, count = async () => (await raw('GET', '/api/rooms', undefined, member.token)).rooms.find((r) => r.id === dm.id).memberCount;
  const memory = async () => (await raw('PUT', `/api/me/sealed/botmem:${dm.id}`, { baseRev: 0, body: 'x' }, partner.token)).error?.code;
  assert.equal(await count(), 2);
  assert.notEqual(await memory(), 'not_member');
  const q = (await app('POST', `/api/rooms/${dm.id}/messages`, { kind: 'question', body: '언제 되나요?', targetUserId: partner.id }, member.token)).messages.at(-1);
  const waiting = async () => (await raw('GET', '/api/my-turn', undefined, member.token)).waiting.some((x) => x.messageId === q.id);
  assert.equal(await waiting(), true);
  const theirs = await w.listen(member);
  await w.leave(w.id, partner);
  assert.equal(await count(), 1);
  assert.equal(await waiting(), false, '답할 수 없는 사람을 기다린다고 하지 않음');
  assert.equal((await till(() => theirs.events.find((e) => e.event === 'room.changed' && e.roomId === dm.id))).data.dmUnavailable, true);
  assert.equal(await memory(), 'not_member');
  const { db } = w.server, version = db.prepare('SELECT key_version FROM rooms WHERE id = ?').get(dm.id).key_version;
  db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(dm.id);
  const keys = db.prepare('SELECT user_id AS userId, wrapped, sig, prev, proof FROM room_keys WHERE room_id = ? AND version = ?').all(dm.id, version);
  assert.deepEqual(keys.map((k) => k.userId).sort((a, b) => a - b), [partner.id, member.id].sort((a, b) => a - b));
  assert.equal((await raw('POST', `/api/rooms/${dm.id}/keys`, { version: version + 1, keys }, member.token)).error?.code, 'bad_key_target', '빠진 사람 몫의 새 줄은 받지 않음');
  const bad = await raw('GET', `/api/rooms/${dm.id}?readableBy=${partner.id}`, undefined, member.token);
  assert.equal(bad.error?.code, 'bad_reader', '볼 수 없는 사람이 부른 것으로 읽지 않음');
});

test('예전 서버가 구성원 줄을 지운 1:1 대화를 되살리면 지난 글은 보이되 안 읽은 글로 쏟아지지 않는다', async (t) => {
  const w = await project(t), { raw, member, partner, dm } = w;
  for (const body of ['둘', '셋']) await w.say(member, body);
  await w.leave(w.id, partner);
  for (const table of ['members', 'room_keys']) w.server.db.prepare(`DELETE FROM ${table} WHERE room_id = ? AND user_id = ?`).run(dm.id, partner.id);
  await w.join(w.id, partner);
  await w.app('POST', '/api/dm', { userId: partner.id }, member.token);
  const row = async () => (({ unread, threadUnread }) => [unread, threadUnread || 0])((await raw('GET', '/api/rooms', undefined, partner.token)).rooms.find((r) => r.id === dm.id));
  assert.deepEqual(await row(), [0, 0]);
  assert.equal((await raw('GET', `/api/rooms/${dm.id}`, undefined, partner.token)).messages.filter((m) => m.kind === 'chat').length, 3);
  await w.app.syncAll();
  assert.equal((await w.say(member, '되살린 뒤의 글')).status, 200);
  assert.deepEqual(await row(), [1, 0]);
});

// 되살리기는 회사가 가진 워크스페이스에만 있어요(여러 회사 프로젝트는 지우면 끝). 회사 밖 사람은 프로젝트에만 넣을 수 있어, 프로젝트를 회사 것으로 바꿔 놓고 봐요
const owned = (w) => w.server.db.prepare("UPDATE spaces SET org = 'review.example.com' WHERE id = ?").run(w.id);

test('1:1 대화가 놓인 워크스페이스를 지우면 함께 쓰는 다른 워크스페이스로 옮겨 이어지고, 되살려도 옮긴 곳에 그대로 있다', async (t) => {
  const w = await project(t), { raw, member, partner, owner, dm } = w, second = await w.make('둘째 프로젝트'), at = () => w.server.db.prepare('SELECT space_id FROM rooms WHERE id = ?').get(dm.id).space_id;
  owned(w);
  const [mine, theirs] = [await w.listen(member), await w.listen(partner)], post = async (id, what, body = {}) => assert.equal((await raw('POST', `/api/spaces/${id}/${what}`, body, owner.token)).status, 200);
  await post(w.id, 'delete', { confirm: true });
  assert.equal(at(), second);
  for (const s of [mine, theirs]) assert.equal((await till(() => s.events.find((e) => e.event === 'room.changed' && e.roomId === dm.id)))?.data.dmUnavailable, false, '열어 둔 화면도 바로');
  assert.deepEqual([await w.see(member), await w.see(partner)], [['partner', partner.id, false], ['member', member.id, false]]);
  assert.equal((await w.say(partner, '이어서')).status, 200);
  await post(w.id, 'restore');
  assert.equal(at(), second);
  assert.equal((await w.say(member, '되살린 뒤')).status, 200);
});

test('옮길 곳이 없던 1:1 대화는 워크스페이스를 되살리면 돌아오고, 지워진 동안 다른 곳에서 만나면 거기서 이어진다', async (t) => {
  for (const how of ['되살림', '다른 곳에서 만남']) {
    const w = await project(t), { raw, member, partner, owner } = w;
    owned(w);
    assert.deepEqual((({ status, error }) => [status, error?.code])(await raw('POST', `/api/spaces/${w.id}/delete`, { confirm: true }, owner.token)), [200, undefined]);
    assert.deepEqual([await w.see(member), await w.see(partner)], [404, 404]);
    if (how === '되살림') assert.deepEqual((({ status, error }) => [status, error?.code])(await raw('POST', `/api/spaces/${w.id}/restore`, {}, owner.token)), [200, undefined]);
    else await w.make('새 프로젝트');
    assert.deepEqual([await w.see(member), await w.see(partner)], [['partner', partner.id, false], ['member', member.id, false]], how);
    assert.equal((await w.say(member, how)).status, 200);
  }
});

test('지울 수 있는 워크스페이스에는 남은 채널 수를 싣는다: 확인 창이 처음부터 그 수를 말하게', async (t) => {
  const { app, raw, owner: other, peer: boss } = await fixture(t); // 회사의 첫 승인이 회사 대표가 돼요
  const made = await app('POST', '/api/spaces', { name: '임시팀' }, boss.token);
  assert.equal(made.status, 200, JSON.stringify(made));
  const id = made.space.id;
  assert.equal((await app('POST', `/api/spaces/${id}/members`, { userId: other.user.id }, boss.token)).status, 200);
  const count = async (who) => (await raw('GET', '/api/spaces?members=0', undefined, who.token)).spaces.find((s) => s.id === id).roomCount;
  assert.equal(await count(boss), 0);
  await app.syncAll();
  assert.equal((await app('POST', '/api/rooms', { title: '임시팀 방', spaceId: id }, boss.token)).status, 200);
  assert.equal(await count(boss), 1);
  assert.equal(await count(other), undefined, '지울 수 없는 사람에게는 모르는 채널이 있는지 알리지 않음');
  assert.equal((await raw('GET', `/api/spaces/${id}/members`, undefined, boss.token)).space.roomCount, 1);
});

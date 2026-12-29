// 서비스 봇 v2 1단계(서비스 봇 설계안 9절 PR 1): 봇 만들기·고치기·지우기(주인만), 방마다 사람당 1개 배치·바꾸기, 구성원(다이렉트 메시지 상대 포함)이 빼기 + 주인 알림,
// 멘션 부르기와 "누가 부를 수 있나", 봇 글 표지(meta.svcBot) 사칭 거절·부른 사람 표시, 대기열 받기·임대·연장·확인·돌려놓기·다시 줄 세우기 3번·24시간 만료·다시 보내기,
// 주인 나가기·방 삭제·계정 삭제 정리, 기능 표지(꺼진 서버는 404).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createRoomServer } from '../src/server.js';
import { appClient, openSocket } from './support/client.js';
import { until as waitFor } from './support/until.mjs';

let srv, base, call, raw;
const T = {};
const ID = {};
let room, dm;
const sockets = [];
const DEVICE = 'mac-a';

before(async () => {
  srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com', serviceBots: true });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  call = appClient(raw);
  for (const [k, name] of [['me', '나주인'], ['peer', '이동료'], ['third', '삼구성'], ['gone', '나갈이']]) {
    await call('POST', '/api/signup', { email: `${k}@example.com`, name, password: `password-${k}-1` });
  }
  T.me = (await call('POST', '/api/login', { email: 'me@example.com', password: 'password-me-1' })).token;
  const pending = (await call('GET', '/api/admin/users', null, T.me)).users.filter((u) => u.status === 'pending');
  const first = pending.find((u) => u.email === 'peer@example.com');
  assert.equal((await call('POST', `/api/admin/users/${first.id}`, { status: 'active', orgAdmin: true }, T.me)).status, 200);
  T.peer = (await call('POST', '/api/login', { email: 'peer@example.com', password: 'password-peer-1' })).token;
  for (const k of ['third', 'gone']) {
    const u = pending.find((x) => x.email === `${k}@example.com`);
    assert.equal((await raw('PATCH', `/api/org/users/${u.id}`, { status: 'active', spaceKeys: [] }, T.peer)).status, 200);
    T[k] = (await call('POST', '/api/login', { email: `${k}@example.com`, password: `password-${k}-1` })).token;
  }
  for (const u of (await call('GET', '/api/users?q=', null, T.me)).users) ID[u.email.split('@')[0]] = u.id;
  room = (await call('POST', '/api/rooms', { title: '서비스 봇 시험', visibility: 'private', ai: 'claude', invite: [{ userId: ID.peer }] }, T.me)).room.id;
  await call('POST', `/api/rooms/${room}/join`, { ai: 'claude', role: '개발' }, T.me);
  await call('POST', `/api/rooms/${room}/join`, { ai: 'codex', role: '기획' }, T.peer);
  dm = (await call('POST', '/api/dm', { userId: ID.peer }, T.me)).room.id;
});
after(() => { for (const s of sockets) s.close(); srv.close(); });

const mkBot = (token, name, handle, extra = {}) => call('POST', '/api/svc-bots', { name, handle, hostDevice: DEVICE, ...extra }, token);
const place = (token, r, botId) => call('PUT', `/api/rooms/${r}/svc-bots/mine`, { botId }, token);
const roomBots = async (token, r = room) => call('GET', `/api/rooms/${r}/svc-bots`, null, token);
const say = (token, r, meta, body = '봇에게 부탁해요') => call('POST', `/api/rooms/${r}/messages`, { kind: 'chat', body, meta }, token);
const claim = (token, device = DEVICE, max) => call('POST', '/api/svc-bots/inbox/claim', { device, ...(max ? { max } : {}) }, token);
const lastNote = async (token, r = room) => {
  const list = (await call('GET', `/api/rooms/${r}`, null, token)).messages.filter((m) => m.kind === 'system' && m.meta?.event === 'service_bot');
  return list[list.length - 1];
};
// 시험마다 남긴 요청을 비워 다음 시험이 앞의 요청을 받지 않게 해요(주인 Mac 이 모두 끝냄).
async function drain(token = T.me, device = DEVICE) {
  for (let n = 0; n < 20; n++) {
    const { items } = await claim(token, device, 4);
    if (!items.length) return;
    for (const i of items) assert.equal((await call('POST', `/api/svc-bots/inbox/${i.id}/ack`, { device, result: 'done' }, token)).status, 200);
  }
}

test('기능 표지: 켠 서버는 /api/me 의 features.serviceBots, 끈 서버는 경로가 404 이고 멘션 표지를 받지 않아요', async () => {
  assert.equal((await call('GET', '/api/me', null, T.me)).user.features.serviceBots, true);
  const offSrv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com' });
  await new Promise((r) => offSrv.server.listen(0, '127.0.0.1', r));
  try {
    const offBase = `http://127.0.0.1:${offSrv.server.address().port}`;
    const offRaw = async (method, path, body, token) => {
      const res = await fetch(offBase + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, ...(await res.json()) };
    };
    const c = appClient(offRaw);
    await c('POST', '/api/signup', { email: 'off@example.com', name: '꺼짐', password: 'password-off-1' });
    const tok = (await c('POST', '/api/login', { email: 'off@example.com', password: 'password-off-1' })).token;
    assert.equal((await c('GET', '/api/me', null, tok)).user.features.serviceBots, undefined);
    assert.equal((await c('GET', '/api/svc-bots', null, tok)).status, 404);
    assert.equal((await c('POST', '/api/svc-bots', { name: '봇', handle: 'off-bot', hostDevice: 'x' }, tok)).status, 404);
    const r = (await c('POST', '/api/rooms', { title: '꺼진 서버', visibility: 'private', ai: 'claude' }, tok)).room.id;
    const posted = await c('POST', `/api/rooms/${r}/messages`, { kind: 'chat', body: '부르기', meta: { svcMentions: [1] } }, tok);
    assert.equal(posted.error?.code, 'svc_bots_off');
  } finally { await offSrv.close(); }
});

test('만들기: 이름·핸들 규칙, 핸들은 서버 안에서 하나, 이름은 내 봇 사이에서 하나, 남의 봇은 없는 봇과 같은 404', async () => {
  const made = await mkBot(T.me, '  CI   지킴이 ', 'ci-guard');
  assert.equal(made.status, 200, JSON.stringify(made.error));
  assert.equal(made.bot.name, 'CI 지킴이');
  assert.equal(made.bot.handle, 'ci-guard');
  assert.equal(made.bot.state, 'on');
  assert.equal(made.bot.whoCanAsk, 'me', '기본은 나만');
  assert.equal(made.bot.rev, 0);
  ID.guard = made.bot.id;
  for (const handle of ['ab', 'Ab-cd', '-abc', 'abc-', 'a--b', 'all', 'ohabout', 'x'.repeat(31), '한글봇']) {
    assert.equal((await mkBot(T.me, '핸들 시험', handle)).error?.code, 'bad_svc_bot_handle', handle);
  }
  for (const name of ['', '   ', '@봇', 'ㄱ'.repeat(31), '폭\u200b없음']) assert.equal((await mkBot(T.me, name, 'name-test')).error?.code, 'bad_svc_bot_name', JSON.stringify(name));
  assert.equal((await mkBot(T.peer, '다른 이름', 'ci-guard')).error?.code, 'svc_bot_handle_taken', '다른 사람도 같은 핸들은 안 됨');
  assert.equal((await mkBot(T.me, 'ci지킴이', 'ci-guard-2')).error?.code, 'svc_bot_name_taken', '공백·대소문자만 다른 이름은 겹침');
  assert.equal((await mkBot(T.peer, 'CI 지킴이', 'peer-guard')).status, 200, '다른 사람은 같은 이름을 쓸 수 있음');
  assert.equal((await mkBot(T.me, '봇', 'no-device', { hostDevice: '' })).error?.code, 'bad_device');
  assert.equal((await mkBot(T.me, '봇', 'bad-who', { whoCanAsk: 'all' })).error?.code, 'bad_who_can_ask');
  // 목록·하나 보기는 주인만
  assert.deepEqual((await call('GET', '/api/svc-bots', null, T.me)).bots.map((b) => b.handle), ['ci-guard']);
  assert.equal((await call('GET', `/api/svc-bots/${ID.guard}`, null, T.peer)).status, 404);
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.guard}`, { name: '뺏기' }, T.peer)).status, 404);
  assert.equal((await call('DELETE', `/api/svc-bots/${ID.guard}`, null, T.peer)).status, 404);
});

test('만들기: 같은 만든 번호로 다시 보내면 그 봇을 돌려줘요. 이름을 고쳐 보내거나 지운 뒤여도 또 만들지 않아요', async () => {
  const creationId = 'b7d3c0de-0000-4000-8000-000000000001';
  const count = async (token = T.me) => (await call('GET', '/api/svc-bots', null, token)).bots.length;
  assert.equal((await call('GET', '/api/me', null, T.me)).user.features.svcBotCreation, true);
  const n = await count();
  const made = await mkBot(T.me, '번호 봇', 'once-bot', { creationId });
  assert.equal(made.status, 200, JSON.stringify(made.error));
  assert.deepEqual([made.replayed, 'creationId' in made.bot, 'creation_id' in made.bot], [undefined, false, false]);
  for (const [name, handle] of [['번호 봇', 'once-bot'], ['고친 이름', 'other-once'], ['', '한글']]) {
    const again = await mkBot(T.me, name, handle, { creationId });
    assert.deepEqual([again.status, again.replayed, again.bot?.id, again.bot?.name], [200, true, made.bot.id, '번호 봇']);
  }
  assert.equal(await count(), n + 1);
  // 번호는 사람마다예요. 남의 번호로는 남의 봇이 보이지 않아요
  const peer = await mkBot(T.peer, '번호 봇', 'peer-once', { creationId });
  assert.deepEqual([peer.status, peer.replayed], [200, undefined]);
  assert.notEqual(peer.bot.id, made.bot.id);
  for (const id of ['', 'x', 7, null, creationId.toUpperCase()]) assert.equal((await mkBot(T.me, '틀린 번호', 'bad-once', { creationId: id })).error?.code, 'bad_creation_id', JSON.stringify(id));
  // 만들기에 실패한 번호에는 봇이 없으니 고쳐서 그대로 다시 보내요
  const next = 'b7d3c0de-0000-4000-8000-000000000002';
  assert.equal((await mkBot(T.me, '번호 봇', 'once-bot-2', { creationId: next })).error?.code, 'svc_bot_name_taken');
  const second = await mkBot(T.me, '번호 봇 2', 'once-bot-2', { creationId: next });
  assert.deepEqual([second.status, second.replayed], [200, undefined]);
  // 번호를 모르는 앱(1.0.97)의 만들기는 지금처럼 하나씩
  for (const h of ['plain-one', 'plain-two']) assert.equal((await mkBot(T.me, h, h)).status, 200);
  // 지운 봇의 번호로는 다시 생기지 않아요
  for (const b of (await call('GET', '/api/svc-bots', null, T.me)).bots.slice(n)) assert.equal((await call('DELETE', `/api/svc-bots/${b.id}`, null, T.me)).status, 200);
  await call('DELETE', `/api/svc-bots/${peer.bot.id}`, null, T.peer);
  const gone = await mkBot(T.me, '번호 봇', 'once-bot', { creationId });
  assert.deepEqual([gone.status, gone.error?.code], [404, 'no_svc_bot']);
  assert.equal(await count(), n);
});

test('고치기: 상태·누가 부를 수 있나·잠긴 값(판 번호 맞추기, 다르면 409 stale), 감사 기록에는 바뀐 칸 이름만', async () => {
  const bad = await call('PATCH', `/api/svc-bots/${ID.guard}`, { sealed: 's1.ws.1.a.b.c.d.e.f.g', baseRev: 0 }, T.me);
  assert.equal(bad.error?.code, 'bad_sealed', '다른 종류의 잠긴 값');
  const sealed = `s1.svcbot.1.${'v1.A.B.C'}.${'v1.D.E'}`;
  const ok = await call('PATCH', `/api/svc-bots/${ID.guard}`, { sealed, baseRev: 0, state: 'paused' }, T.me);
  assert.equal(ok.status, 200, JSON.stringify(ok.error));
  assert.equal(ok.bot.rev, 1);
  assert.equal(ok.bot.state, 'paused');
  const stale = await call('PATCH', `/api/svc-bots/${ID.guard}`, { sealed: `s1.svcbot.1.v1.A.B.C.v1.D.E`, baseRev: 0 }, T.me);
  assert.equal(stale.status, 409);
  assert.equal(stale.error.code, 'stale');
  assert.equal(stale.error.detail.rev, 1);
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.guard}`, { state: 'on', whoCanAsk: 'list', askList: [ID.peer, ID.me] }, T.me)).bot.askList.join(), String(ID.peer), '나는 목록에서 빠짐');
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.guard}`, { askList: [999999] }, T.me)).error?.code, 'bad_ask_list');
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.guard}`, { whoCanAsk: 'me', askList: [] }, T.me)).status, 200);
  const audit = (await call('GET', `/api/svc-bots/${ID.guard}/audit`, null, T.me)).entries;
  assert.ok(audit.some((a) => a.action === 'edit' && a.detail.split(',').includes('sealed')));
  assert.ok(audit.every((a) => !a.detail.includes('v1.')), '잠긴 값 자체는 기록하지 않음');
});

test('실행 Mac 이름: 만들 때와 그 Mac 이 일을 받을 때 채우고, 다른 Mac 으로 옮기면 앞 이름을 남기지 않아요. 주인 말고는 볼 수 없어요', async () => {
  const id = (await mkBot(T.me, '이름표 봇', 'host-name', { hostName: '  거실\u0000 맥\u202e북 ' })).bot.id;
  const now = async () => (await call('GET', `/api/svc-bots/${id}`, null, T.me)).bot.hostName;
  assert.equal(await now(), '거실 맥 북', '보이지 않는 글자는 빼요');
  await call('PATCH', `/api/svc-bots/${id}`, { hostDevice: 'mac-other' }, T.me); // 이름을 모르는 옛 앱이 옮김
  assert.equal(await now(), '');
  await call('POST', '/api/svc-bots/inbox/claim', { device: 'mac-other', deviceName: '회사 맥' }, T.me);
  assert.equal(await now(), '회사 맥');
  await call('POST', '/api/svc-bots/inbox/claim', { device: 'mac-other' }, T.me); // 이름을 보내지 않는 옛 앱은 지우지 않아요
  await call('POST', '/api/svc-bots/inbox/claim', { device: 'mac-other', deviceName: '남의 맥' }, T.peer);
  assert.equal(await now(), '회사 맥', '다른 사람의 Mac 은 내 봇에 닿지 않아요');
  await call('PATCH', `/api/svc-bots/${id}`, { name: '이름표 봇 2' }, T.me);
  assert.equal(await now(), '회사 맥', '다른 칸을 고쳐도 그대로');
  assert.equal((await place(T.me, room, id)).status, 200);
  assert.doesNotMatch(JSON.stringify(await roomBots(T.peer)), /회사 맥|hostName/);
  await call('DELETE', `/api/svc-bots/${id}`, null, T.me);
});

test('배치: 방마다 사람당 1개(두 번째 내 봇은 바꾸기), 다른 사람의 봇은 함께, 안내 줄, 이름 겹침 409, 구성원이 아니면 404', async () => {
  const s = await openSocket(WebSocket, base, T.peer);
  sockets.push(s);
  const placed = await place(T.me, room, ID.guard);
  assert.equal(placed.status, 200, JSON.stringify(placed.error));
  assert.equal((await lastNote(T.peer)).body, '서비스 봇 ‘CI 지킴이’를 넣었어요');
  await waitFor(() => s.events.some((e) => e.event === 'svc.placed' && e.roomId === room), '배치 알림');
  assert.equal((await place(T.me, room, ID.guard)).unchanged, true, '같은 봇을 다시 두면 그대로');
  const second = await mkBot(T.me, '주간 보고 봇', 'weekly-report');
  ID.weekly = second.bot.id;
  assert.equal((await place(T.me, room, ID.weekly)).status, 200);
  let list = (await roomBots(T.peer)).bots;
  assert.deepEqual(list.map((b) => b.id), [ID.weekly], '내 봇은 이 방에 하나뿐(바꿈)');
  assert.equal((await lastNote(T.peer)).body, '서비스 봇을 ‘CI 지킴이’에서 ‘주간 보고 봇’으로 바꿨어요');
  // 바꾼 뒤 처음 봇으로 되돌려 둬요
  assert.equal((await place(T.me, room, ID.guard)).status, 200);
  const peerBot = (await call('GET', '/api/svc-bots', null, T.peer)).bots.find((b) => b.handle === 'peer-guard');
  assert.equal((await place(T.peer, room, peerBot.id)).error?.code, 'svc_bot_name_taken', '같은 방의 다른 봇과 같은 이름');
  assert.equal((await call('PATCH', `/api/svc-bots/${peerBot.id}`, { name: '나주인' }, T.peer)).status, 200);
  assert.equal((await place(T.peer, room, peerBot.id)).error?.code, 'svc_bot_name_taken', '구성원 이름과 같음');
  assert.equal((await call('PATCH', `/api/svc-bots/${peerBot.id}`, { name: '이동료님의 봇' }, T.peer)).status, 200);
  assert.equal((await place(T.peer, room, peerBot.id)).error?.code, 'svc_bot_name_taken', '사람의 봇 기본 이름과 같음');
  assert.equal((await call('PATCH', `/api/svc-bots/${peerBot.id}`, { name: '배포 알림 봇' }, T.peer)).status, 200);
  assert.equal((await place(T.peer, room, peerBot.id)).status, 200);
  ID.peerBot = peerBot.id;
  list = (await roomBots(T.me)).bots;
  assert.deepEqual(list.map((b) => [b.id, b.ownerId, b.mine]), [[ID.guard, ID.me, true], [ID.peerBot, ID.peer, false]]);
  // 놓인 뒤에는 이름을 겹치게 바꿀 수 없어요
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.guard}`, { name: '배포 알림 봇' }, T.me)).error?.code, 'svc_bot_name_taken');
  // 구성원이 아니면 방이 있는지도 알 수 없어요
  assert.equal((await roomBots(T.third)).status, 404);
  assert.equal((await place(T.third, room, ID.guard)).status, 404);
  assert.equal((await place(T.me, room, ID.peerBot)).status, 404, '남의 봇은 둘 수 없음');
});

test('다이렉트 메시지: 동의 없이 두고 같은 안내 줄, 상대는 여전히 사람(봇은 구성원이 아님), 상대가 빼면 주인에게 알림', async () => {
  const s = await openSocket(WebSocket, base, T.me);
  sockets.push(s);
  assert.equal((await place(T.me, dm, ID.weekly)).status, 200);
  assert.equal((await lastNote(T.peer, dm)).body, '서비스 봇 ‘주간 보고 봇’을 넣었어요');
  const view = await call('GET', `/api/rooms/${dm}`, null, T.me);
  assert.equal(view.room.dm.userId, ID.peer, '다이렉트 메시지 상대 = 사람만');
  assert.deepEqual(view.members.map((m) => m.userId).sort(), [ID.me, ID.peer].sort());
  const removed = await call('DELETE', `/api/rooms/${dm}/svc-bots/${ID.weekly}`, null, T.peer);
  assert.equal(removed.status, 200, JSON.stringify(removed.error));
  assert.equal((await lastNote(T.me, dm)).body, '나주인님의 서비스 봇 ‘주간 보고 봇’을 뺐어요');
  await waitFor(() => s.events.some((e) => e.type === 'notify' && e.kind === 'svc_bot_removed' && e.botId === ID.weekly && e.from === '이동료'), '주인 알림');
  assert.equal((await roomBots(T.me, dm)).bots.length, 0);
  const audit = (await call('GET', `/api/svc-bots/${ID.weekly}/audit`, null, T.me)).entries;
  assert.ok(audit.some((a) => a.action === 'unplace' && a.actorId === ID.peer && a.roomId === dm));
});

test('멘션: 나만(기본) 봇은 남이 부르면 403 이고 글도 올라가지 않아요, 방 구성원·고른 사람으로 넓히면 받아요, 놓이지 않은 봇은 400', async () => {
  await drain();
  const before = (await call('GET', `/api/rooms/${room}`, null, T.me)).messages.length;
  const refused = await say(T.peer, room, { svcMentions: [ID.guard] });
  assert.equal(refused.status, 403);
  assert.equal(refused.error.code, 'svc_bot_not_allowed');
  assert.match(refused.error.message, /나주인 님만 부를 수 있어요/);
  assert.equal((await call('GET', `/api/rooms/${room}`, null, T.me)).messages.length, before, '글도 올라가지 않음');
  assert.equal((await say(T.me, room, { svcMentions: [ID.weekly] })).error?.code, 'svc_bot_not_placed');
  assert.equal((await say(T.me, room, { svcMentions: [] })).error?.code, 'bad_svc_mentions');
  // 주인은 늘 부를 수 있어요
  const mine = await say(T.me, room, { svcMentions: [ID.guard] });
  assert.equal(mine.status, 200, JSON.stringify(mine.error));
  assert.deepEqual(mine.messages[0].meta.svcMentions, [ID.guard]);
  let inbox = (await call('GET', `/api/svc-bots/${ID.guard}/inbox`, null, T.me)).items;
  assert.equal(inbox.length, 1);
  assert.deepEqual([inbox[0].kind, inbox[0].source, inbox[0].roomId, inbox[0].messageId, inbox[0].askerId, inbox[0].state], ['mention', 'ohabout', room, mine.messages[0].id, ID.me, 'queued']);
  assert.equal(inbox[0].sealedPayload, undefined, '목록에는 본문이 없음');
  // 방 구성원으로 넓히기
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.guard}`, { whoCanAsk: 'room' }, T.me)).status, 200);
  assert.equal((await roomBots(T.peer)).bots.find((b) => b.id === ID.guard).canAsk, true);
  const byPeer = await say(T.peer, room, { svcMentions: [ID.guard] });
  assert.equal(byPeer.status, 200, JSON.stringify(byPeer.error));
  // 고른 사람만
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.guard}`, { whoCanAsk: 'list', askList: [] }, T.me)).status, 200);
  assert.equal((await say(T.peer, room, { svcMentions: [ID.guard] })).error?.code, 'svc_bot_not_allowed');
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.guard}`, { askList: [ID.peer] }, T.me)).status, 200);
  assert.equal((await say(T.peer, room, { svcMentions: [ID.guard] })).status, 200);
  inbox = (await call('GET', `/api/svc-bots/${ID.guard}/inbox`, null, T.me)).items;
  assert.deepEqual(inbox.map((i) => i.askerId), [ID.me, ID.peer, ID.peer]);
  // 봇 결과 글(asAi)에는 붙일 수 없어요
  assert.equal((await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', asAi: true, body: 'x', meta: { svcMentions: [ID.guard] } }, T.me)).error?.code, 'bad_svc_mentions');
  // 멈춘 봇: 채널 봇처럼 글을 받지 않아요(보낸 사람의 입력칸에 남음). 묻기도 전에 막혀 요청이 생기지 않아요
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.guard}`, { state: 'paused' }, T.me)).status, 200);
  const resting = await say(T.me, room, { svcMentions: [ID.guard] });
  assert.deepEqual([resting.status, resting.error.code, resting.error.message], [409, 'ai_mention_unavailable', '쉬고 있어서 부를 수 없는 봇이 있어요.']);
  assert.equal((await call('GET', `/api/svc-bots/${ID.guard}/inbox`, null, T.me)).items.length, 3);
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.guard}`, { state: 'on', whoCanAsk: 'me', askList: [] }, T.me)).status, 200);
  await drain();
});

test('봇이 일하는 플랫폼 이름(S2B-28): 그 봇을 부를 수 있는 채널 사람에게만. 설정 판이 다르면 받지 않고, 이름 없이 설정만 바꾸면(옛 앱) 비워요', async () => {
  const seen = async (token, r = room) => { const v = await roomBots(token, r); const b = v.bots?.find((x) => x.id === ID.guard); return b && ('platform' in b ? b.platform : '없음'); };
  const patch = (body, token = T.me) => call('PATCH', `/api/svc-bots/${ID.guard}`, body, token);
  const { bot } = await call('GET', `/api/svc-bots/${ID.guard}`, null, T.me);
  assert.equal(bot.platform, '', '이 칸을 모르는 앱이 만든 봇');
  assert.equal(await seen(T.me), '');
  assert.equal(await seen(T.peer), '없음', '나만 부르는 봇');
  assert.equal((await patch({ platform: 'claude', baseRev: bot.rev, whoCanAsk: 'room' })).bot.platform, 'claude');
  assert.deepEqual([await seen(T.me), await seen(T.peer)], ['claude', 'claude']);
  const listed = (await roomBots(T.peer)).bots.find((b) => b.id === ID.guard);
  for (const k of ['sealed', 'settings', 'model', 'hostDevice', 'hostName', 'askList']) assert.equal(k in listed, false, `${k} 는 싣지 않음`);
  // 판이 다르거나 없으면 409, 모양이 틀리면 400
  assert.equal((await patch({ platform: 'codex', baseRev: bot.rev + 1 })).status, 409);
  assert.equal((await patch({ platform: 'codex' })).status, 409);
  for (const bad of ['Claude', 'a b', 7, null, {}, 'x'.repeat(41)]) assert.equal((await patch({ platform: bad, baseRev: bot.rev })).error?.code, 'bad_platform', String(bad));
  assert.equal((await patch({ platform: 'codex', baseRev: bot.rev }, T.peer)).status, 404, '남은 고칠 수 없음');
  // 고른 사람만: 고르지 않은 사람과 채널에 없는 사람에게는 알리지 않아요
  assert.equal((await patch({ whoCanAsk: 'list', askList: [ID.third] })).status, 200);
  assert.equal(await seen(T.peer), '없음');
  assert.equal(await seen(T.third), undefined, '채널에 없는 사람은 고른 사람이어도 볼 수 없음');
  // 이름과 함께 저장하면 함께 바뀌고, 옛 앱처럼 설정만 바꾸면 모름이 돼요
  const sealed = (rev) => ['s1', 'svcbot', String(rev), ...Array(7).fill('x')].join('.');
  const a1 = await patch({ sealed: sealed(bot.rev + 1), baseRev: bot.rev, platform: 'codex' });
  assert.deepEqual([a1.bot.platform, a1.bot.rev], ['codex', bot.rev + 1]);
  const a2 = await patch({ sealed: sealed(bot.rev + 2), baseRev: bot.rev + 1 });
  assert.deepEqual([a2.bot.platform, a2.bot.rev], ['', bot.rev + 2]);
  assert.equal((await patch({ name: 'CI 지킴이' })).bot.platform, '', '다른 칸을 바꿀 때는 그대로');
  assert.equal((await patch({ whoCanAsk: 'me', askList: [] })).status, 200);
});

test('봇 글 표지(meta.svcBot): 주인 + 놓인 방만, 남은 사칭 400, 서버가 이름을 채우고 남이 부른 실행이면 svcAskedBy, 꾸민 svcAskedBy 400', async () => {
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.guard}`, { whoCanAsk: 'room' }, T.me)).status, 200);
  const ask = await say(T.peer, room, { svcMentions: [ID.guard] });
  assert.equal(ask.status, 200);
  const { items } = await claim(T.me);
  assert.equal(items.length, 1);
  const runId = items[0].runId;
  const post = (token, meta, r = room) => call('POST', `/api/rooms/${r}/messages`, { kind: 'chat', asAi: true, body: '결과', meta }, token);
  const ok = await post(T.me, { svcBot: { id: ID.guard, run: runId } });
  assert.equal(ok.status, 200, JSON.stringify(ok.error));
  assert.deepEqual(ok.messages[0].meta.svcBot, { id: ID.guard, name: 'CI 지킴이', run: runId });
  assert.equal(ok.messages[0].meta.svcAskedBy, ID.peer, '"이동료님의 요청"');
  assert.equal(ok.messages[0].authorIsAi, true);
  assert.equal((await post(T.peer, { svcBot: { id: ID.guard } })).error?.code, 'bad_svc_bot', '다른 구성원이 봇을 사칭할 수 없음');
  assert.equal((await post(T.me, { svcBot: { id: ID.guard } }, dm)).error?.code, 'bad_svc_bot', '놓이지 않은 방');
  assert.equal((await post(T.me, { svcBot: { id: ID.guard, run: runId }, svcAskedBy: ID.third })).error?.code, 'bad_svc_asked_by');
  assert.equal((await post(T.me, { svcBot: { id: ID.guard }, svcAskedBy: ID.peer })).error?.code, 'bad_svc_asked_by', '실행 없이 꾸민 요청 표시');
  assert.equal((await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '사람 글', meta: { svcBot: { id: ID.guard } } }, T.me)).error?.code, 'bad_svc_bot', 'asAi 가 아닌 글');
  // 진행 카드로 이 글을 적어 두고 끝내요
  const marked = await call('PATCH', `/api/svc-bots/runs/${runId}`, { cardMessageId: ok.messages[0].id, platform: 'claude' }, T.me);
  assert.equal(marked.status, 200, JSON.stringify(marked.error));
  assert.equal(marked.run.cardMessageId, ok.messages[0].id);
  assert.equal((await call('PATCH', `/api/svc-bots/runs/${runId}`, { cardMessageId: ask.messages[0].id }, T.me)).error?.code, 'bad_card', '사람 글은 카드가 아님');
  assert.equal((await call('PATCH', `/api/svc-bots/runs/${runId}`, { state: 'done' }, T.me)).error?.code, 'bad_state', '끝은 ack 로만');
  assert.equal((await call('PATCH', `/api/svc-bots/runs/${runId}`, { state: 'needs_owner' }, T.peer)).status, 404, '남의 실행');
  assert.equal((await call('PATCH', `/api/svc-bots/runs/${runId}`, { state: 'needs_owner' }, T.me)).run.state, 'needs_owner');
  const live = (await roomBots(T.peer)).runs.find((r) => r.id === runId);
  assert.equal(live.state, 'needs_owner', '방 구성원에게 진행 상태가 보임');
  assert.equal((await call('POST', `/api/svc-bots/inbox/${items[0].id}/ack`, { device: DEVICE, result: 'done', platform: 'claude', usage: { ms: 1200, inputTokens: 10, outputTokens: 20 } }, T.me)).status, 200);
  assert.equal((await call('PATCH', `/api/svc-bots/runs/${runId}`, { state: 'running' }, T.me)).error?.code, 'svc_run_ended');
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.guard}`, { whoCanAsk: 'me' }, T.me)).status, 200);
});

test('대기열: 실행 Mac 만 받고, 봇마다 한 번에 1개, 연장·확인하면 요청 줄(봉한 본문)이 지워지고 실행이 끝나요, 다른 Mac 의 확인은 409', async () => {
  await drain();
  const a = await say(T.me, room, { svcMentions: [ID.guard] });
  const b = await say(T.me, room, { svcMentions: [ID.guard] });
  assert.equal((await claim(T.me, 'other-mac')).items.length, 0, '실행 Mac 이 아니면 받지 못함');
  assert.equal((await claim(T.peer)).items.length, 0, '남의 요청은 받지 못함');
  const first = await claim(T.me, DEVICE, 4);
  assert.equal(first.items.length, 1, '봇마다 1개');
  assert.equal(first.items[0].messageId, a.messages[0].id);
  assert.equal(first.items[0].tries, 1);
  assert.equal(first.leaseMs, 10 * 60e3);
  assert.equal(first.items[0].sealedPayload, '', '멘션은 봉한 본문이 없음(Mac 이 글을 직접 읽음)');
  assert.equal((await claim(T.me, DEVICE, 4)).items.length, 0, '앞 실행이 끝날 때까지 줄 섬');
  const id = first.items[0].id;
  assert.equal((await call('POST', `/api/svc-bots/inbox/${id}/lease`, { device: 'other-mac' }, T.me)).error?.code, 'lease_lost');
  const lease = await call('POST', `/api/svc-bots/inbox/${id}/lease`, { device: DEVICE }, T.me);
  assert.equal(lease.status, 200);
  assert.equal((await call('POST', `/api/svc-bots/inbox/${id}/ack`, { device: 'other-mac', result: 'done' }, T.me)).error?.code, 'lease_lost');
  assert.equal((await call('POST', `/api/svc-bots/inbox/${id}/ack`, { device: DEVICE, result: 'nope' }, T.me)).error?.code, 'bad_result');
  assert.equal((await call('POST', `/api/svc-bots/inbox/${id}/ack`, { device: DEVICE, result: 'done', usage: { ms: -1 } }, T.me)).error?.code, 'bad_usage');
  const done = await call('POST', `/api/svc-bots/inbox/${id}/ack`, { device: DEVICE, result: 'done', platform: 'codex', usage: { ms: 5000, inputTokens: 100 } }, T.me);
  assert.equal(done.status, 200);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM svc_bot_inbox WHERE id = ?').get(id).n, 0, '받은 요청 줄은 지움');
  const run = (await call('GET', `/api/svc-bots/${ID.guard}/runs`, null, T.me)).runs.find((r) => r.id === done.runId);
  assert.deepEqual([run.state, run.platform, run.usage], ['done', 'codex', { ms: 5000, inputTokens: 100 }]);
  // 다음 요청은 이제 받을 수 있어요. 돌려놓으면 시도 수에 세지 않아요.
  const second = await claim(T.me);
  assert.equal(second.items[0].messageId, b.messages[0].id);
  assert.equal((await call('POST', `/api/svc-bots/inbox/${second.items[0].id}/release`, { device: DEVICE }, T.me)).status, 200);
  const again = await claim(T.me);
  assert.equal(again.items[0].id, second.items[0].id);
  assert.equal(again.items[0].tries, 1, '돌려놓은 것은 세지 않음');
  await call('POST', `/api/svc-bots/inbox/${again.items[0].id}/ack`, { device: DEVICE, result: 'failed', error: 'platform_missing' }, T.me);
  const failed = (await call('GET', `/api/svc-bots/${ID.guard}/runs`, null, T.me)).runs[0];
  assert.deepEqual([failed.state, failed.error], ['failed', 'platform_missing']);
});

test('대기열: AI 보내기 허용을 기다리느라 시작하지 않은 요청(held)은 그 봇의 다른 요청을 막지 않아요. 다른 사람의 것이나 틀린 값은 아무것도 바꾸지 않아요', async () => {
  await drain();
  const claimWith = (held, token = T.me) => call('POST', '/api/svc-bots/inbox/claim', { device: DEVICE, max: 4, held }, token);
  await say(T.me, room, { svcMentions: [ID.guard] });
  const second = await say(T.me, room, { svcMentions: [ID.guard] });
  const [first] = (await claim(T.me, DEVICE, 4)).items;
  for (const bad of [undefined, [], 'x', ['없는 번호'], [null]]) assert.equal((await claimWith(bad)).items.length, 0, JSON.stringify(bad));
  const [next] = (await claimWith([first.id])).items;
  assert.equal(next.messageId, second.messages[0].id);
  assert.equal((await claimWith([first.id])).items.length, 0, '다음 것이 도는 동안은 다시 봇마다 1개');
  for (const i of [first, next]) assert.equal((await call('POST', `/api/svc-bots/inbox/${i.id}/ack`, { device: DEVICE, leaseToken: i.leaseToken, result: 'done' }, T.me)).status, 200, '기다리던 것도 그대로 쥐고 있어요');
});

test('대기열: 보내기 허용을 기다리는 요청은 임대가 몇 번 끝나도 해 본 것으로 세지 않아요. 시작한 뒤에 끝난 것만 세요', async () => {
  await drain();
  const db = srv.db;
  const over = () => { db.prepare("UPDATE svc_bot_inbox SET lease_until = ? WHERE state = 'claimed'").run(Date.now() - 1); srv.svcTick(); };
  await say(T.me, room, { svcMentions: [ID.guard] });
  let [i] = (await claim(T.me)).items;
  const lease = (more) => call('POST', `/api/svc-bots/inbox/${i.id}/lease`, { device: DEVICE, leaseToken: i.leaseToken, ...more }, T.me);
  for (let n = 0; n < 5; n += 1) {
    const kept = await lease({ held: true });
    assert.deepEqual([kept.status, kept.roomId], [200, room], '지금 결과를 올릴 곳도 알려 줘요');
    over();
    [i] = (await claim(T.me)).items;
    assert.equal(i?.tries, 1, `잠 ${n + 1}번`);
  }
  await lease({ held: true });
  for (const tries of [2, 3]) { // 시작했다고 알린 뒤로는 지금처럼 세 번까지
    assert.equal((await lease()).status, 200);
    over();
    [i] = (await claim(T.me)).items;
    assert.equal(i.tries, tries);
  }
  over();
  assert.equal((await claim(T.me)).items.length, 0);
  const [run] = (await call('GET', `/api/svc-bots/${ID.guard}/runs`, null, T.me)).runs;
  assert.deepEqual([run.state, run.error], ['failed', 'lease']);
});

test('주인이 직접 시키기(봇 대화·지금 실행): 봇 대화는 주인 Mac 이 봉한 본문을 그대로 줄 세우고(서버는 풀지 않음), 형식·번호·시각·결과 올릴 곳을 확인, 주인만', async () => {
  await drain();
  const bot = (await mkBot(T.me, '말벗 봇', 'talk-bot')).bot;
  const id = 'C'.repeat(21) + '1';
  const sealed = (at = Date.now()) => `i1.${at}.k1.k2.k3.k4.c1.c2.c3`;
  const ask = (body, token = T.me) => call('POST', `/api/svc-bots/${bot.id}/ask`, body, token);
  assert.equal((await ask({ kind: 'chat', inboxId: id, sealed: sealed() }, T.peer)).status, 404, '남의 봇');
  assert.equal((await ask({ kind: 'chat', inboxId: 'short', sealed: sealed() })).error.code, 'bad_request_id');
  assert.equal((await ask({ kind: 'chat', inboxId: id, sealed: '평문 글' })).error.code, 'bad_sealed');
  assert.equal((await ask({ kind: 'chat', inboxId: id, sealed: sealed(Date.now() - 3600e3) })).error.code, 'bad_sealed', '봉한 시각이 너무 멀면 거절');
  assert.equal((await ask({ kind: 'chat', inboxId: id, sealed: sealed(), roomId: room })).error.code, 'svc_bot_not_placed');
  assert.equal((await ask({ kind: 'manual', sealed: sealed() })).error.code, 'bad_request_id', '지금 실행의 봉한 본문은 요청 번호와 함께');
  assert.equal((await ask({ kind: 'manual', inboxId: 'D'.repeat(21) + '1' })).error.code, 'bad_sealed', '요청 번호만 있고 본문이 없으면 거절');
  assert.equal((await ask({ kind: 'webhook' })).error.code, 'bad_kind');
  const body = sealed();
  const r = await ask({ kind: 'chat', inboxId: id, sealed: body });
  assert.equal(r.status, 200);
  assert.equal(r.request, id);
  assert.deepEqual([r.run.kind, r.run.state, r.run.askerId, r.run.triggerId], ['chat', 'waiting_mac', ID.me, null]);
  assert.equal((await ask({ kind: 'chat', inboxId: id, sealed: sealed() })).error.code, 'bad_request_id', '같은 요청 번호는 한 번만');
  // 다른 Mac 의 대화에도 보낸 글이 보이게 봉한 채로 줘요. 일을 받는 데 쓰는 임대 토큰은 주지 않고, 남의 봇은 볼 수 없어요
  const wait = (await call('GET', `/api/svc-bots/${bot.id}/inbox`, null, T.me)).items[0];
  assert.deepEqual([wait.id, wait.sealedPayload, 'leaseToken' in wait], [id, body, false]);
  assert.equal((await call('GET', `/api/svc-bots/${bot.id}/inbox`, null, T.peer)).status, 404);
  const got = await claim(T.me);
  assert.deepEqual([got.items[0].id, got.items[0].kind, got.items[0].sealedPayload, got.items[0].askerId, got.items[0].roomId], [id, 'chat', body, ID.me, null]);
  await call('POST', `/api/svc-bots/inbox/${id}/ack`, { device: DEVICE, result: 'done' }, T.me);
  // [지금 실행]: 본문 없음, 멈춘 봇도 주인이 시키면 돌아요, 결과 올릴 곳은 둔 곳만
  await call('PATCH', `/api/svc-bots/${bot.id}`, { state: 'paused' }, T.me);
  await place(T.me, dm, bot.id);
  const now = await ask({ kind: 'manual', roomId: dm });
  assert.deepEqual([now.status, now.run.kind, now.run.roomId], [200, 'manual', dm]);
  const m = await claim(T.me);
  assert.deepEqual([m.items[0].kind, m.items[0].sealedPayload], ['manual', '']);
  await call('POST', `/api/svc-bots/inbox/${m.items[0].id}/ack`, { device: DEVICE, result: 'done' }, T.me);
  // 새 앱의 [지금 실행]: 주인 서명만 봉한 본문을 chat 과 같은 모양으로 실어요(서버는 풀지 않고 그대로 줄 세움)
  const mid = 'E'.repeat(21) + '1';
  const signedNow = sealed();
  assert.equal((await ask({ kind: 'manual', inboxId: mid, sealed: signedNow })).status, 200);
  const m2 = await claim(T.me);
  assert.deepEqual([m2.items[0].id, m2.items[0].kind, m2.items[0].sealedPayload], [mid, 'manual', signedNow]);
  await call('POST', `/api/svc-bots/inbox/${mid}/ack`, { device: DEVICE, result: 'done' }, T.me);
  const audit = (await call('GET', `/api/svc-bots/${bot.id}/audit`, null, T.me)).entries.map((e) => e.action);
  assert.ok(audit.includes('chat') && audit.includes('run_now'));
  await call('DELETE', `/api/svc-bots/${bot.id}`, null, T.me);
});

test('답만 끊긴 지시를 같은 번호로 다시 보내면 일이 끝난 뒤에도 거절해 두 번 돌지 않아요. 요청 번호는 주인의 실행 목록에만', async () => {
  await drain();
  const bot = (await mkBot(T.me, '한 번 봇', 'once-bot')).bot;
  await place(T.me, dm, bot.id);
  const sealed = () => `i1.${Date.now()}.k1.k2.k3.k4.c1.c2.c3`;
  const ask = (kind, inboxId, token = T.me, id = bot.id) => call('POST', `/api/svc-bots/${id}/ask`, { kind, inboxId, sealed: sealed(), ...(id === bot.id ? { roomId: dm } : {}) }, token);
  const runs = async (id = bot.id) => (await call('GET', `/api/svc-bots/${id}/runs`, null, T.me)).runs;
  const s = await openSocket(WebSocket, base, T.peer);
  sockets.push(s);
  const all = [];
  for (const [i, [kind, result]] of [['chat', 'done'], ['chat', 'failed'], ['manual', 'done']].entries()) {
    const id = `${'F'.repeat(21)}${i}`;
    all.unshift(id);
    assert.equal((await ask(kind, id)).status, 200);
    await claim(T.me);
    await call('POST', `/api/svc-bots/inbox/${id}/ack`, { device: DEVICE, result, ...(result === 'failed' ? { error: 'run_error' } : {}) }, T.me);
    const again = await ask(kind, id);
    assert.deepEqual([again.status, again.error?.code], [400, 'bad_request_id'], `${kind} ${result} 뒤 같은 번호`);
    assert.equal((await runs()).length, i + 1);
  }
  assert.deepEqual((await runs()).map((r) => r.request), all);
  // 남의 번호로는 내 봇에도 시킬 수 없고, 그 사람의 실행을 바꾸지 않아요
  const other = (await mkBot(T.peer, '남의 봇', 'other-bot')).bot;
  assert.equal((await ask('chat', all[0], T.peer, other.id)).error.code, 'bad_request_id');
  assert.equal((await runs()).length, 3);
  // 방 구성원에게 가는 알림과 방의 도는 일에는 번호가 없어요
  const live = `${'F'.repeat(21)}9`;
  const made = await ask('chat', live);
  assert.ok(!('request' in made.run));
  await waitFor(() => s.events.some((e) => e.event === 'svc.run' && JSON.stringify(e).includes(`"id":${made.run.id},`)), '방에 가는 실행 알림');
  assert.ok(!JSON.stringify([s.events, await call('GET', `/api/rooms/${dm}/svc-bots`, null, T.peer)]).includes('F'.repeat(21)));
  await call('DELETE', `/api/svc-bots/${bot.id}`, null, T.me);
  await call('DELETE', `/api/svc-bots/${other.id}`, null, T.peer);
});

test('임대가 끝나면 다시 줄 서고 3번째에는 실패, 24시간이 지나면 만료 + 주인 알림, 만료된 요청은 [다시 보내기]', async () => {
  await drain();
  const s = await openSocket(WebSocket, base, T.me);
  sockets.push(s);
  await say(T.me, room, { svcMentions: [ID.guard] });
  let id;
  for (let n = 1; n <= 3; n++) {
    const got = await claim(T.me);
    assert.equal(got.items.length, 1, `${n}번째 받기`);
    assert.equal(got.items[0].tries, n);
    id = got.items[0].id;
    srv.svcTick(Date.now() + 11 * 60e3); // Mac 이 멈춰 연장하지 못함
  }
  let row = srv.db.prepare('SELECT state, tries FROM svc_bot_inbox WHERE id = ?').get(id);
  assert.deepEqual({ ...row }, { state: 'failed', tries: 3 });
  assert.equal((await claim(T.me)).items.length, 0);
  let runs = (await call('GET', `/api/svc-bots/${ID.guard}/runs`, null, T.me)).runs;
  assert.deepEqual([runs[0].state, runs[0].error], ['failed', 'lease']);
  // 다시 보내기: 새 실행으로 다시 줄 서요
  const retried = await call('POST', `/api/svc-bots/inbox/${id}/retry`, null, T.me);
  assert.equal(retried.status, 200, JSON.stringify(retried.error));
  assert.equal(retried.item.state, 'queued');
  assert.equal(retried.item.tries, 0);
  assert.notEqual(retried.item.runId, runs[0].id);
  assert.equal((await call('POST', `/api/svc-bots/inbox/${id}/retry`, null, T.me)).error?.code, 'svc_request_live');
  assert.equal((await call('POST', `/api/svc-bots/inbox/${id}/retry`, null, T.peer)).status, 404);
  // 24시간 만료
  srv.svcTick(Date.now() + 25 * 3600e3);
  row = srv.db.prepare('SELECT state FROM svc_bot_inbox WHERE id = ?').get(id);
  assert.equal(row.state, 'expired');
  runs = (await call('GET', `/api/svc-bots/${ID.guard}/runs`, null, T.me)).runs;
  assert.deepEqual([runs[0].state, runs[0].error], ['failed', 'expired']);
  await waitFor(() => s.events.some((e) => e.type === 'notify' && e.kind === 'svc_run_expired' && e.botId === ID.guard), '만료 알림');
  assert.equal((await call('POST', `/api/svc-bots/inbox/${id}/retry`, null, T.me)).item.state, 'queued', '만료된 것도 다시 보낼 수 있음');
  // 만료·실패한 요청은 7일 뒤 지워요
  srv.svcTick(Date.now() + 25 * 3600e3);
  srv.svcTick(Date.now() + 9 * 24 * 3600e3);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM svc_bot_inbox WHERE id = ?').get(id).n, 0);
});

// MA6a-01: 실패한 실행의 [다시 하기]는 "지금 실행"이 아니라 실패한 그 일(부른 글·적은 글·지시문)을 다시 해요.
test('실패·멈춘 실행 다시 하기: 봉한 요청을 7일 두고 그 요청 그대로 다시 줄 세워요, 끝난 일은 남기지 않음', async () => {
  await drain();
  await say(T.me, room, { svcMentions: [ID.guard] }, '이 일을 다시 해 줘');
  const got = await claim(T.me);
  const item = got.items[0];
  assert.equal((await call('POST', `/api/svc-bots/inbox/${item.id}/ack`, { device: DEVICE, result: 'failed', error: 'run_error' }, T.me)).status, 200);
  const runs = async () => (await call('GET', `/api/svc-bots/${ID.guard}/runs`, null, T.me)).runs;
  const failed = (await runs())[0];
  assert.deepEqual([failed.state, failed.again], ['failed', true]);
  // 기다리는 요청 목록(옛 앱의 "확인할 것")에는 나오지 않아요: 실패는 최근 결과에만 보여요
  assert.equal((await call('GET', `/api/svc-bots/${ID.guard}/inbox`, null, T.me)).items.some((i) => i.id === item.id), false);
  assert.equal((await claim(T.me)).items.length, 0, '저절로 다시 돌지는 않음');
  assert.equal((await call('POST', `/api/svc-bots/runs/${failed.id}/retry`, null, T.peer)).status, 404);
  const again = await call('POST', `/api/svc-bots/runs/${failed.id}/retry`, null, T.me);
  assert.equal(again.status, 200, JSON.stringify(again.error));
  assert.deepEqual([again.run.kind, again.run.state, again.run.id !== failed.id], ['mention', 'waiting_mac', true]);
  assert.equal((await call('POST', `/api/svc-bots/runs/${failed.id}/retry`, null, T.me)).error?.code, 'svc_request_live', '이어 눌러도 두 번 돌지 않음');
  const re = await claim(T.me);
  assert.deepEqual([re.items[0].id, re.items[0].messageId, re.items[0].tries], [item.id, item.messageId, 1], '같은 글을 다시');
  assert.equal((await call('POST', `/api/svc-bots/inbox/${item.id}/ack`, { device: DEVICE, result: 'cancelled', error: 'cancelled' }, T.me)).status, 200);
  assert.equal((await runs())[0].again, true, '멈춘 일도 다시 할 수 있음');
  // 7일이 지나면 지우고 다시 할 수 없다고 말해요
  srv.svcTick(Date.now() + 8 * 24 * 3600e3);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM svc_bot_inbox WHERE id = ?').get(item.id).n, 0);
  const old = (await runs())[0];
  assert.equal(old.again, false);
  assert.equal((await call('POST', `/api/svc-bots/runs/${old.id}/retry`, null, T.me)).error?.code, 'svc_request_gone');
  // 잘 끝난 일은 봉한 본문을 남기지 않아요
  await say(T.me, room, { svcMentions: [ID.guard] }, '잘 끝날 일');
  const ok = (await claim(T.me)).items[0];
  await call('POST', `/api/svc-bots/inbox/${ok.id}/ack`, { device: DEVICE, result: 'done' }, T.me);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM svc_bot_inbox WHERE id = ?').get(ok.id).n, 0);
  const done = (await runs())[0];
  assert.equal(done.again, undefined);
  assert.equal((await call('POST', `/api/svc-bots/runs/${done.id}/retry`, null, T.me)).error?.code, 'svc_run_not_failed');
});

test('정리: 주인이 나가면 그 방의 주인 봇만 빠지고(안내 줄 left) 기다리던 요청도 지워져요', async () => {
  await drain();
  const r = (await call('POST', '/api/rooms', { title: '나가기 시험', visibility: 'private', ai: 'claude', invite: [{ userId: ID.peer }] }, T.me)).room.id;
  await call('POST', `/api/rooms/${r}/join`, { ai: 'claude', role: '개발' }, T.me);
  await call('POST', `/api/rooms/${r}/join`, { ai: 'codex', role: '기획' }, T.peer);
  assert.equal((await place(T.me, r, ID.weekly)).status, 200);
  assert.equal((await place(T.peer, r, ID.peerBot)).status, 200);
  assert.equal((await say(T.me, r, { svcMentions: [ID.weekly] })).status, 200);
  assert.equal((await call('GET', `/api/svc-bots/${ID.weekly}/inbox`, null, T.me)).items.length, 1);
  assert.equal((await call('POST', `/api/rooms/${r}/leave`, null, T.me)).status, 200);
  const left = await lastNote(T.peer, r);
  assert.equal(left.body, '나주인 님이 나가서 서비스 봇 ‘주간 보고 봇’도 빠졌어요');
  assert.deepEqual((await roomBots(T.peer, r)).bots.map((b) => b.id), [ID.peerBot], '남의 봇은 그대로');
  assert.equal((await call('GET', `/api/svc-bots/${ID.weekly}/inbox`, null, T.me)).items.length, 0, '그 방의 요청은 지움');
  assert.deepEqual((await call('GET', `/api/svc-bots/${ID.weekly}`, null, T.me)).bot.places.map((p) => p.roomId), []);
});

test('정리: 방을 지우면 배치·그 방의 요청이 지워지고 실행 기록에서 방 표시가 빠져요', async () => {
  const r = (await call('POST', '/api/rooms', { title: '지울 채널', visibility: 'private', ai: 'claude' }, T.me)).room.id;
  await call('POST', `/api/rooms/${r}/join`, { ai: 'claude', role: '개발' }, T.me);
  assert.equal((await place(T.me, r, ID.weekly)).status, 200);
  assert.equal((await say(T.me, r, { svcMentions: [ID.weekly] })).status, 200);
  assert.equal((await call('DELETE', `/api/rooms/${r}`, null, T.me)).status, 200);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM svc_bot_places WHERE room_id = ?').get(r).n, 0);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM svc_bot_inbox WHERE room_id = ?').get(r).n, 0);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM svc_bot_runs WHERE room_id = ?').get(r).n, 0);
  const runs = (await call('GET', `/api/svc-bots/${ID.weekly}/runs`, null, T.me)).runs;
  assert.deepEqual([runs[0].state, runs[0].error, runs[0].roomId], ['cancelled', 'room_deleted', null]);
});

test('봇 지우기: 모든 방에서 빠지고(안내 줄), 기다리던 요청은 지워지고, 핸들은 다시 쓸 수 있어요', async () => {
  const bot = (await mkBot(T.me, '지울 봇', 'to-delete')).bot;
  assert.equal((await place(T.me, room, bot.id)).status, 200); // CI 지킴이를 바꿈
  assert.equal((await say(T.me, room, { svcMentions: [bot.id] })).status, 200);
  const s = await openSocket(WebSocket, base, T.me);
  assert.equal((await call('DELETE', `/api/svc-bots/${bot.id}`, null, T.me)).status, 200);
  const told = () => s.events.filter((e) => e.type === 'svc.run' && e.run.botId === bot.id).map((e) => [e.run.state, e.run.error]);
  await waitFor(() => told().length, '멈춤 알림');
  assert.deepEqual(told(), [['cancelled', 'deleted']], '채널에서 하던 일도 봇이 삭제돼 멈춘 것으로 알려요(일하던 Mac 이 작업을 남겨요)');
  s.close();
  assert.equal((await lastNote(T.peer)).body, '서비스 봇 ‘지울 봇’을 뺐어요');
  assert.equal((await call('GET', `/api/svc-bots/${bot.id}`, null, T.me)).status, 404);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM svc_bot_inbox WHERE bot_id = ?').get(bot.id).n, 0);
  assert.equal((await mkBot(T.me, '새 봇', 'to-delete')).status, 200, '지운 봇의 핸들');
  assert.equal((await place(T.me, room, ID.guard)).status, 200);
});

test('사진: 주인만 바꾸고, 주인과 봇이 놓인 방의 구성원만 받아요', async () => {
  const photo = 'data:image/png;base64,iVBORw0KGgo=';
  assert.equal((await call('PUT', `/api/svc-bots/${ID.guard}/photo`, { photo: 'data:text/html;base64,AA==' }, T.me)).error?.code, 'bad_photo');
  assert.equal((await call('PUT', `/api/svc-bots/${ID.guard}/photo`, { photo }, T.peer)).status, 404);
  const set = await call('PUT', `/api/svc-bots/${ID.guard}/photo`, { photo }, T.me);
  assert.ok(set.photoV > 0);
  assert.equal((await call('GET', `/api/svc-bots/${ID.guard}/photo`, null, T.peer)).photo, photo);
  assert.equal((await call('GET', `/api/svc-bots/${ID.guard}/photo`, null, T.third)).status, 404);
  assert.equal((await roomBots(T.peer)).bots.find((b) => b.id === ID.guard).photoV, set.photoV);
});

test('계정 삭제: 지운 사람의 봇·배치·요청·실행·감사 기록이 모두 지워지고 놓였던 방에 알림, 남의 봇을 부른 요청도 지워요', async () => {
  const r = (await call('POST', '/api/rooms', { title: '계정 삭제 시험', visibility: 'private', ai: 'claude', invite: [{ userId: ID.gone }] }, T.peer)).room.id;
  await call('POST', `/api/rooms/${r}/join`, { ai: 'codex', role: '기획' }, T.peer);
  await call('POST', `/api/rooms/${r}/join`, { ai: 'claude', role: '개발' }, T.gone);
  const goneBot = (await mkBot(T.gone, '떠날 봇', 'leaving-bot')).bot;
  assert.equal((await place(T.gone, r, goneBot.id)).status, 200);
  assert.equal((await say(T.gone, r, { svcMentions: [goneBot.id] })).status, 200);
  assert.equal((await place(T.peer, r, ID.peerBot)).status, 200);
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.peerBot}`, { whoCanAsk: 'room' }, T.peer)).status, 200);
  assert.equal((await say(T.gone, r, { svcMentions: [ID.peerBot] })).status, 200, '남의 봇을 부름');
  const s = await openSocket(WebSocket, base, T.peer);
  sockets.push(s);
  assert.equal(srv.eraseAccount(ID.gone), true);
  await waitFor(() => s.events.some((e) => e.event === 'svc.placed' && e.roomId === r), '배치 바뀜 알림');
  assert.deepEqual((await roomBots(T.peer, r)).bots.map((b) => b.id), [ID.peerBot], '지운 사람의 봇은 빠짐');
  for (const t of ['svc_bots', 'svc_bot_places', 'svc_bot_inbox', 'svc_bot_runs', 'svc_bot_audit']) {
    assert.equal(srv.db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE owner_id = ?`).get(ID.gone).n, 0, t);
  }
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM svc_bot_inbox WHERE asker_id = ?').get(ID.gone).n, 0, '남의 봇을 부른 요청');
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM svc_bot_runs WHERE asker_id = ?').get(ID.gone).n, 0, '실행의 부른 사람 표시');
  assert.equal((await mkBot(T.peer, '핸들 재사용', 'leaving-bot')).status, 200, '지운 계정의 핸들');
  // 마지막 사람(이동료)도 계정을 지우면 그 방에 남는 배치가 없어요
  assert.equal(srv.eraseAccount(ID.peer), true);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM svc_bot_places WHERE room_id = ?').get(r).n, 0);
});

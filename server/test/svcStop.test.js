// 채널에서 부른 서비스 봇 멈추기(진행 카드의 [멈추기], POST /api/svc-bots/runs/:id/stop, S2B-34): 봇 주인과 그 일을 부른 사람만.
// 도는 일은 실행 Mac 이 멈춰 확인하고(serviceBots/runner.mjs noteRun), 맡은 Mac 이 없거나 알림을 받지 못했으면 서버가 끝내고 카드에 멈춘 표지를 남겨요
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createRoomServer } from '../src/server.js';
import { appClient, openSocket } from './support/client.js';

let srv, base, call, raw, room, bot, socket;
const T = {};
const ID = {};
const DEVICE = 'mac-a';

before(async () => {
  const fake = { id: 'fake', label: '가짜', scope: 'user', identity: 'oauth', triggers: true, cleanEvents: (v) => v };
  srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com', serviceBots: true, svcConnectors: true, svcProviders: [fake] });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  call = appClient(raw);
  for (const [k, name] of [['me', '나주인'], ['peer', '이동료'], ['third', '박셋째']]) await call('POST', '/api/signup', { email: `${k}@example.com`, name, password: `password-${k}-1` });
  T.me = (await call('POST', '/api/login', { email: 'me@example.com', password: 'password-me-1' })).token;
  const pending = (await call('GET', '/api/admin/users', null, T.me)).users;
  for (const k of ['peer', 'third']) {
    const { id } = pending.find((u) => u.email === `${k}@example.com`);
    const r = await (k === 'peer' ? call('POST', `/api/admin/users/${id}`, { status: 'active', orgAdmin: true }, T.me) : raw('PATCH', `/api/org/users/${id}`, { status: 'active', spaceKeys: [] }, T.peer));
    assert.equal(r.status, 200, JSON.stringify(r));
    T[k] = (await call('POST', '/api/login', { email: `${k}@example.com`, password: `password-${k}-1` })).token;
  }
  for (const u of (await call('GET', '/api/users?q=', null, T.me)).users) ID[u.email.split('@')[0]] = u.id;
  room = (await call('POST', '/api/rooms', { title: '서비스 봇 멈추기', visibility: 'private', ai: 'claude', invite: [{ userId: ID.peer }, { userId: ID.third }] }, T.me)).room.id;
  for (const k of ['me', 'peer', 'third']) await call('POST', `/api/rooms/${room}/join`, { ai: 'claude', role: '개발' }, T[k]);
  bot = (await call('POST', '/api/svc-bots', { name: '정리 봇', handle: 'tidy-bot', hostDevice: DEVICE, whoCanAsk: 'room' }, T.me)).bot.id;
  assert.equal((await call('PUT', `/api/rooms/${room}/svc-bots/mine`, { botId: bot }, T.me)).status, 200);
  socket = await openSocket(WebSocket, base, T.me);
});
after(() => { socket?.close(); srv.close(); });

const api = (k) => (method, path, body) => call(method, path, body, T[k]);
const stop = (k, run) => api(k)('POST', `/api/svc-bots/runs/${run}/stop`, {});
const inbox = (id, what, body = {}) => api('me')('POST', `/api/svc-bots/inbox/${id}/${what}`, { device: DEVICE, ...body });
const live = async () => (await api('peer')('GET', `/api/rooms/${room}/svc-bots`)).runs;
const runOf = async (id) => (await api('me')('GET', `/api/svc-bots/${bot}/runs`)).runs.find((r) => r.id === id);
const messageOf = async (id) => (await api('peer')('GET', `/api/rooms/${room}/messages/${id}`)).message;
async function heard(pred, what) {
  for (let n = 0; n < 200; n++) { const e = socket.events.find(pred); if (e) return e; await new Promise((r) => setTimeout(r, 10)); }
  return assert.fail(`${what} 을(를) 받지 못했어요`);
}
/** 동료가 채널에서 부르고, 주인 Mac 이 받아 진행 카드를 올림 */
async function asked() {
  const m = await api('peer')('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '정리해 줘', meta: { svcMentions: [bot] } });
  assert.equal(m.status, 200, JSON.stringify(m));
  return started();
}
/** 기다리던 일을 주인 Mac 이 받아 진행 카드를 올림 */
async function started(id = bot) {
  const [item] = (await api('me')('POST', '/api/svc-bots/inbox/claim', { device: DEVICE })).items;
  const post = await api('me')('POST', `/api/rooms/${room}/messages`, { kind: 'chat', asAi: true, body: '⏳ 일하는 중', meta: { svcBot: { id, run: item.runId } } });
  assert.equal(post.status, 200, JSON.stringify(post));
  assert.equal((await api('me')('PATCH', `/api/svc-bots/runs/${item.runId}`, { cardMessageId: post.messages[0].id })).status, 200);
  return { item, run: item.runId, card: post.messages[0].id };
}

test('이 서버는 서비스 봇을 멈출 수 있다고 알려요(옛 서버에서는 앱이 단추를 보이지 않게)', async () => {
  assert.equal((await api('peer')('GET', '/api/me')).user.features.svcBotStop, true);
});

test('부른 사람이 멈추면 주인의 Mac 에 알리고, 그 Mac 의 확인으로 끝나요. 다른 구성원에게는 없는 실행이에요', async () => {
  const { item, run, card } = await asked();
  assert.equal((await stop('third', run)).status, 404);
  assert.equal((await stop('peer', 999999)).status, 404);
  const r = await stop('peer', run);
  assert.deepEqual([r.status, r.run?.state, r.run?.error], [200, 'running', 'stopping']);
  await heard((e) => e.type === 'svc.run' && e.run.id === run && e.run.error === 'stopping', '주인 Mac 의 알림');
  assert.equal((await stop('peer', run)).status, 200, '두 번 눌러도 그대로');
  assert.equal((await inbox(item.id, 'ack', { result: 'cancelled', error: 'cancelled' })).status, 200);
  assert.deepEqual([(await runOf(run)).state, (await live()).some((x) => x.id === run)], ['cancelled', false]);
  assert.equal((await messageOf(card)).meta.svcBot.stopped, undefined, '카드 글은 그 Mac 이 고침');
  assert.equal((await stop('peer', run)).run.state, 'cancelled', '끝난 일은 바뀌지 않음');
});

test('주인의 확인을 기다리는 일도 멈추고, 주인은 다른 기기에서도 멈춰요', async () => {
  const { item, run } = await asked();
  await api('me')('PATCH', `/api/svc-bots/runs/${run}`, { state: 'needs_owner' });
  assert.deepEqual([(await stop('me', run)).run.state, (await runOf(run)).error], ['needs_owner', 'stopping']);
  assert.equal((await inbox(item.id, 'ack', { result: 'cancelled', error: 'cancelled' })).status, 200);
  assert.equal((await runOf(run)).again, true, '주인은 다시 할 수 있음');
});

test('Mac 이 꺼져 기다리는 일은 바로 끝나고, 카드에 멈춘 것이 남아요', async () => {
  const { item, run, card } = await asked();
  assert.equal((await inbox(item.id, 'release')).status, 200);
  assert.equal((await stop('peer', run)).run.state, 'cancelled');
  assert.equal((await messageOf(card)).meta.svcBot.stopped, true);
  assert.deepEqual((await api('me')('POST', '/api/svc-bots/inbox/claim', { device: DEVICE })).items, [], 'Mac 이 다시 켜져도 시작하지 않음');
});

test('알림을 받지 못한 Mac 은 임대 연장이나 돌려놓기에서 끝나고, 늦은 확인은 받지 않아요', async () => {
  for (const what of ['lease', 'release']) {
    const { item, run, card } = await asked();
    await stop('peer', run);
    assert.equal((await inbox(item.id, what)).status, 200);
    assert.equal((await runOf(run)).state, 'cancelled', what);
    assert.equal((await messageOf(card)).meta.svcBot.stopped, true, what);
    assert.equal((await inbox(item.id, 'lease')).status, 409, what);
    assert.equal((await inbox(item.id, 'ack', { result: 'done' })).status, 409, what);
  }
});

test('스스로 도는 일과 주인이 시킨 일은 주인만 멈춰요', async () => {
  const r = await api('me')('POST', `/api/svc-bots/${bot}/ask`, { kind: 'manual', roomId: room });
  assert.equal(r.status, 200, JSON.stringify(r));
  assert.equal((await stop('peer', r.run.id)).status, 404);
  assert.equal((await stop('me', r.run.id)).run.state, 'cancelled');
});

test('서버가 끝낸 일도 다시 할 수 있어요: 같은 요청이 새 실행으로 한 번 오고, 옛 카드는 멈춘 그대로예요', async () => {
  const { item, run, card } = await asked();
  await inbox(item.id, 'release');
  await stop('peer', run);
  assert.equal((await runOf(run)).again, true);
  assert.equal((await api('peer')('POST', `/api/svc-bots/runs/${run}/retry`)).status, 404, '다시 하기는 주인만');
  const again = await api('me')('POST', `/api/svc-bots/runs/${run}/retry`);
  assert.equal(again.status, 200, JSON.stringify(again));
  assert.deepEqual([again.run.state, again.run.id !== run, again.run.cardMessageId], ['waiting_mac', true, null]);
  assert.equal((await api('me')('POST', `/api/svc-bots/runs/${run}/retry`)).status, 409, '두 번 눌러도 한 번만');
  const { items } = await api('me')('POST', '/api/svc-bots/inbox/claim', { device: DEVICE });
  assert.deepEqual(items.map((x) => [x.id, x.runId, x.messageId]), [[item.id, again.run.id, item.messageId]]);
  assert.equal((await runOf(run)).state, 'cancelled');
  assert.deepEqual((await messageOf(card)).meta.svcBot, { id: bot, name: '정리 봇', run, stopped: true, end: { state: 'cancelled', error: 'cancelled' } });
  assert.equal((await api('me')('POST', `/api/svc-bots/inbox/${item.id}/ack`, { device: DEVICE, leaseToken: items[0].leaseToken, result: 'done' })).status, 200);
  assert.equal((await runOf(again.run.id)).state, 'done');
});

test('Mac 이 돌아오지 않아 실패로 끝난 일은 카드에도 끝난 까닭이 남아요', async () => {
  const lost = async () => { // 세 번 받고도 연장하지 못함
    for (let n = 1; n <= 3; n++) {
      if (n > 1) assert.equal((await api('me')('POST', '/api/svc-bots/inbox/claim', { device: DEVICE })).items.length, 1, `${n}번째 받기`);
      srv.svcTick(Date.now() + 11 * 60e3);
    }
  };
  for (const [why, end] of [['lease', lost], ['expired', async (id) => { await inbox(id, 'release'); srv.svcTick(Date.now() + 25 * 3600e3); }]]) {
    const { item, run, card } = await asked();
    await end(item.id);
    assert.deepEqual([(await runOf(run)).state, (await runOf(run)).error], ['failed', why]);
    assert.deepEqual([(await messageOf(card)).meta.svcBot.failed, (await messageOf(card)).meta.svcBot.stopped], [why, undefined]);
  }
});

// 서버가 실행을 먼저 끝내면 그 Mac 은 카드를 고칠 수 없어요(임대가 끝남). 실행 상태를 따로 받지 않는 폰과 다시 연 Mac 은 카드의 표지로 끝난 것을 알아요
const place = () => api('me')('PUT', `/api/rooms/${room}/svc-bots/mine`, { botId: bot });
const makeTrigger = async (body) => { const r = await api('me')('POST', `/api/svc-bots/${bot}/triggers`, { targetRoom: room, ...body }); assert.equal(r.status, 200, JSON.stringify(r)); return r.trigger.id; };
const fired = async () => { // 예약 실행 하나를 받아 카드를 올림
  const id = await makeTrigger({ kind: 'schedule', schedule: { every: 'day', time: '09:00', tz: 'Asia/Seoul' } });
  srv.db.prepare('UPDATE svc_bot_triggers SET next_at = ? WHERE id = ?').run(Date.now() - 1000, id);
  srv.svcTick();
  return { ...await started(), trigger: id };
};
const byService = async () => { // 연결한 서비스의 소식으로 시작한 일
  const conn = srv.svcConnect.saveConnection({ scope: 'user', ownerId: ID.me, provider: 'fake', label: '가짜 팀', secret: { token: 'x' } });
  assert.equal((await api('me')('PUT', `/api/svc-bots/${bot}/connectors/fake`, { connectionId: conn, state: 'on' })).status, 200);
  const trigger = await makeTrigger({ kind: 'fake', events: { events: ['x'] } });
  const r = srv.svcConnect.receive({ provider: 'fake', connection: srv.svcConnect.connection(conn), bot, kind: 'event', triggerId: trigger, extUser: { id: 'u' }, ref: { thread: `t-${conn}` }, payload: { source: 'fake', text: 'y' } });
  assert.equal(r.result, 'queued', JSON.stringify(r));
  return { ...await started(), conn, trigger };
};
for (const [how, begin, end, why, back] of [
  ['채널에서 봇을 빼면', asked, () => api('peer')('DELETE', `/api/rooms/${room}/svc-bots/${bot}`), 'unplaced', place],
  ['자동 실행을 지우면', fired, (x) => api('me')('DELETE', `/api/svc-bots/${bot}/triggers/${x.trigger}`), 'trigger_deleted', () => {}],
  ['연결을 끊으면', byService, (x) => api('me')('DELETE', `/api/svc-connect/connections/${x.conn}`), 'disconnected', (x) => api('me')('DELETE', `/api/svc-bots/${bot}/triggers/${x.trigger}`)],
]) {
  for (const running of [false, true]) {
    if (running && why === 'disconnected') continue; // 도는 중인 일은 끝까지 해요
    test(`${how} ${running ? '하던' : 'Mac 이 꺼져 기다리던'} 일의 카드도 끝난 것으로 남고, 주인 Mac 에 바로 알려요`, async () => {
      const x = await begin();
      try {
        if (!running) assert.equal((await inbox(x.item.id, 'release')).status, 200);
        assert.equal((await messageOf(x.card)).meta.svcBot.stopped, undefined);
        const r = await end(x);
        assert.equal(r.status, 200, JSON.stringify(r));
        assert.deepEqual([(await runOf(x.run)).state, (await runOf(x.run)).error], ['cancelled', why]);
        assert.equal((await messageOf(x.card)).meta.svcBot.stopped, true);
        await heard((e) => e.type === 'svc.run' && e.run.id === x.run && e.run.error === why, '주인 Mac 의 알림');
        await heard((e) => e.event === 'message.updated' && e.data.id === x.card && e.data.meta.svcBot.stopped === true, '고친 카드');
      } finally {
        await back(x);
      }
    });
  }
}

test('부른 사람이 탈퇴해 끝난 일의 카드에도 멈춘 것이 남아요', async () => {
  const m = await api('third')('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '정리해 줘', meta: { svcMentions: [bot] } });
  assert.equal(m.status, 200, JSON.stringify(m));
  const { item, run, card } = await started();
  await inbox(item.id, 'release');
  assert.equal(srv.eraseAccount(ID.third), true);
  assert.deepEqual([(await runOf(run)).state, (await runOf(run)).error], ['cancelled', 'asker_gone']);
  assert.equal((await messageOf(card)).meta.svcBot.stopped, true);
});

test('봇을 삭제하면 채널 카드가 끝난 것으로 남고, 채널 없이 돌던 자동 실행도 삭제로 바로 알려요(그 Mac 이 작업 폴더를 남기게)', async () => {
  const { run, card } = await asked();
  const id = await makeTrigger({ kind: 'schedule', schedule: { every: 'day', time: '09:00', tz: 'Asia/Seoul' }, targetRoom: null });
  srv.db.prepare('UPDATE svc_bot_triggers SET next_at = ? WHERE id = ?').run(Date.now() - 1000, id);
  srv.svcTick();
  const auto = srv.db.prepare('SELECT id FROM svc_bot_runs WHERE trigger_id = ?').get(id).id;
  assert.equal((await api('me')('DELETE', `/api/svc-bots/${bot}`)).status, 200);
  assert.equal((await messageOf(card)).meta.svcBot.stopped, true);
  for (const x of [run, auto]) await heard((e) => e.type === 'svc.run' && e.run.id === x && e.run.state === 'cancelled' && e.run.error === 'deleted', '주인 Mac 의 알림');
});

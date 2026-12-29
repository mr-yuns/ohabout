// 서비스 봇을 부른 글 아래의 줄(정함 176, 서버 svcBots.js callLines → 메시지의 meta.svcCalls): 진행 카드가 올라오기 전에 기다리거나 끝난 부르기를 알려요.
// 주인 Mac 이 켜져 있어 곧 카드가 올 것은 싣지 않고, 카드가 올라온 뒤에는 카드에만 보여요
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createRoomServer } from '../src/server.js';
import { appClient, openSocket } from './support/client.js';

let srv, base, call, raw, room, bot, viewer, mac = null;
let now = Date.now();
const T = {}, ID = {}, DEVICE = 'mac-a', HOUR = 3600e3;

before(async () => {
  srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com', serviceBots: true, clock: () => now, svcTickMs: 3600e3 });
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
  room = (await call('POST', '/api/rooms', { title: '부른 글의 줄', visibility: 'private', ai: 'claude', invite: [{ userId: ID.peer }, { userId: ID.third }] }, T.me)).room.id;
  for (const k of ['me', 'peer', 'third']) await call('POST', `/api/rooms/${room}/join`, { ai: 'claude', role: '개발' }, T[k]);
  bot = (await call('POST', '/api/svc-bots', { name: '정리 봇', handle: 'line-bot', hostDevice: DEVICE, whoCanAsk: 'room' }, T.me)).bot.id;
  assert.equal((await call('PUT', `/api/rooms/${room}/svc-bots/mine`, { botId: bot }, T.me)).status, 200);
  viewer = await openSocket(WebSocket, base, T.third);
});
after(() => { viewer?.close(); mac?.close(); srv.close(); });

const api = (k) => (method, path, body) => call(method, path, body, T[k]);
const claim = async (device = DEVICE) => (await api('me')('POST', '/api/svc-bots/inbox/claim', { device, held: [] })).items;
const inbox = (id, what, body = {}) => api('me')('POST', `/api/svc-bots/inbox/${id}/${what}`, { device: DEVICE, ...body });
const say = async (body = '정리해 줘') => {
  const r = await api('peer')('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body, meta: { svcMentions: [bot] } });
  assert.equal(r.status, 200, JSON.stringify(r));
  return r.messages[0];
};
const read = async (id, k = 'third') => (await api(k)('GET', `/api/rooms/${room}/messages/${id}`)).message.meta.svcCalls;
const sent = (id) => viewer.events.filter((e) => e.type === 'event' && e.event === 'message.updated' && e.data.id === id).map((e) => e.data.meta.svcCalls?.map((c) => c.state).join() ?? null);
const until = async (pred, what) => { for (let n = 0; n < 200; n++) { if (await pred()) return; await new Promise((r) => setTimeout(r, 10)); } assert.fail(`${what} 이(가) 오지 않았어요`); };
const macOn = async () => { mac = await openSocket(WebSocket, base, T.me); return claim(); };
const macOff = async () => { mac.close(); await until(async () => (await api('peer')('GET', `/api/rooms/${room}`)).members.find((x) => x.userId === ID.me).online === false, '연결 끊김'); };
const card = async (item) => {
  const post = await api('me')('POST', `/api/rooms/${room}/messages`, { kind: 'chat', asAi: true, body: '⏳ 일하는 중', meta: { svcBot: { id: bot, run: item.runId } } });
  assert.equal((await api('me')('PATCH', `/api/svc-bots/runs/${item.runId}`, { cardMessageId: post.messages[0].id })).status, 200);
};

test('막 켠 서버는 Mac 이 꺼졌다고 하지 않고, 잠깐 기다려도 소식이 없으면 그때 줄을 보여요', async () => {
  const m = await say();
  assert.equal(m.meta.svcCalls, undefined);
  now += 16e3;
  srv.svcTick();
  await until(() => sent(m.id).includes('waiting'), '기다리는 줄');
  const [{ run }] = await read(m.id);
  assert.equal((await api('peer')('POST', `/api/svc-bots/runs/${run}/stop`)).status, 200);
});

test('주인 Mac 이 꺼져 있으면 부른 글이 올라갈 때부터 기다리는 줄이 함께 가고, 나중에 읽는 사람에게도 보여요', async () => {
  const m = await say();
  const [line] = m.meta.svcCalls;
  assert.deepEqual(line, { bot, name: '정리 봇', run: line.run, state: 'waiting', until: new Date(now + 24 * HOUR).toISOString() }, '봇 이름과 언제까지뿐: 요청 내용이나 Mac 의 이름은 싣지 않아요');
  await until(() => viewer.events.some((e) => e.event === 'message.created' && e.data.id === m.id), '올라간 글');
  assert.deepEqual(viewer.events.find((e) => e.event === 'message.created' && e.data.id === m.id).data.meta.svcCalls, [line]);
  assert.deepEqual(sent(m.id), [], '글보다 앞서 고친 글이 가지 않아요');
  for (const k of ['me', 'peer', 'third']) assert.deepEqual(await read(m.id, k), [line], k);
  assert.deepEqual((await api('third')('GET', `/api/rooms/${room}`)).messages.find((x) => x.id === m.id).meta.svcCalls, [line], '방을 다시 읽어도');

  // Mac 이 켜져 받아 가면 줄이 사라지고, 그 뒤에 카드가 올라와요(둘이 함께 보이는 때가 없음)
  const [item] = await macOn();
  await until(() => sent(m.id).length, '줄이 빠진 글');
  assert.deepEqual([sent(m.id), await read(m.id)], [[null], undefined]);
  await card(item);
  assert.equal(await read(m.id), undefined);
  assert.equal((await inbox(item.id, 'ack', { result: 'failed', error: 'run_error' })).status, 200);
  assert.equal(await read(m.id), undefined, '카드가 있는 일의 끝은 카드에만');
  assert.deepEqual(sent(m.id), [null]);
});

test('주인 Mac 이 켜져 있으면 앞의 일 때문에 기다려도 줄이 없고, 기다리는 사이 꺼지면 생기고 켜지면 사라져요', async () => {
  const first = await say('첫 일');
  assert.equal(first.meta.svcCalls, undefined);
  const [one] = await claim();
  const second = await say('다음 일');
  assert.equal(second.meta.svcCalls, undefined, '앞의 일을 하는 중: Mac 이 꺼졌다고 하지 않아요');
  await macOff();
  srv.svcTick(now);
  assert.equal(await read(second.id), undefined, '잠깐 끊긴 것은 꺼진 것으로 보지 않아요');
  now += 20e3;
  srv.svcTick(now);
  await until(() => sent(second.id).length, '기다리는 줄');
  assert.deepEqual([sent(second.id), (await read(second.id))[0].state], [['waiting'], 'waiting']);
  srv.svcTick(now);
  srv.svcTick(now);
  assert.deepEqual(sent(second.id), ['waiting'], '바뀌지 않았으면 또 보내지 않아요');
  // 켜졌지만 앞의 일이 아직이라 더 기다려요
  assert.deepEqual(await macOn(), []);
  await until(() => sent(second.id).length === 2, '줄이 빠진 글');
  assert.deepEqual([sent(second.id), await read(second.id)], [['waiting', null], undefined]);
  await card(one);
  await inbox(one.id, 'ack', { result: 'done' });
  const [two] = await claim();
  await card(two);
  await inbox(two.id, 'ack', { result: 'done' });
  assert.equal(await read(second.id), undefined);
});

test('주인의 다른 Mac 만 켜져 있어도 기다리는 줄이 있어요', async () => {
  now += 200e3;
  await claim('mac-b');
  const m = await say();
  assert.equal(m.meta.svcCalls?.[0].state, 'waiting');
  const [item] = await claim();
  await card(item);
  await inbox(item.id, 'ack', { result: 'done' });
});

test('부른 사람이 멈추거나 24시간이 지나 카드 없이 끝나면 까닭이 남고, 주인이 다시 하면 새 일을 따라요', async () => {
  await macOff();
  now += 200e3;
  const stopped = await say('멈출 일'), late = await say('끝내 못 한 일');
  const run = stopped.meta.svcCalls[0].run;
  assert.equal((await api('third')('POST', `/api/svc-bots/runs/${run}/stop`, {})).status, 404, '남은 멈출 수 없어요');
  assert.equal((await api('peer')('POST', `/api/svc-bots/runs/${run}/stop`, {})).run.state, 'cancelled');
  assert.deepEqual(await read(stopped.id), [{ bot, name: '정리 봇', run, state: 'cancelled', error: 'cancelled' }]);
  now += 25 * HOUR;
  srv.svcTick(now);
  assert.deepEqual((await read(late.id)).map((c) => [c.state, c.error]), [['failed', 'expired']]);
  now += 8 * 24 * HOUR;
  srv.svcTick(now);
  assert.equal((await read(late.id))[0].error, 'expired', '다시 할 수 없게 된 뒤에도 까닭은 남아요');
  await until(() => sent(stopped.id).length && sent(late.id).length, '끝난 줄');
  assert.deepEqual([sent(stopped.id), sent(late.id)], [['cancelled'], ['failed']]);

  const again = await say('다시 할 일');
  const old = again.meta.svcCalls[0].run;
  await api('peer')('POST', `/api/svc-bots/runs/${old}/stop`, {});
  const r = await api('me')('POST', `/api/svc-bots/runs/${old}/retry`, null);
  assert.equal(r.status, 200, JSON.stringify(r));
  assert.deepEqual((await read(again.id)).map((c) => [c.run, c.state]), [[r.run.id, 'waiting']], '앞의 멈춤 대신 새로 기다리는 것 하나');
  await until(() => sent(again.id).length === 2, '다시 기다리는 줄');
  assert.deepEqual(sent(again.id), ['cancelled', 'waiting']);
});

test('채널에서 봇을 빼면 기다리던 부르기도 그 까닭으로 끝나고, 글을 지우면 줄도 없어요', async () => {
  const m = await say(), gone = await say('지울 글');
  assert.equal((await api('peer')('DELETE', `/api/rooms/${room}/messages/${gone.id}`)).status, 200);
  assert.equal((await api('me')('DELETE', `/api/rooms/${room}/svc-bots/${bot}`)).status, 200);
  assert.deepEqual((await read(m.id)).map((c) => [c.state, c.error]), [['cancelled', 'unplaced']]);
  assert.equal(await read(gone.id), undefined);
});

test('채널에서 뺀 봇의 이름을 바꿔도 옛 줄은 뺄 때의 이름이고, 다시 두면 지금 이름이에요', async () => {
  const name = async () => (await read(m.id))[0].name;
  const rename = async (to) => { const { rev } = (await api('me')('GET', `/api/svc-bots/${bot}`)).bot; assert.equal((await api('me')('PATCH', `/api/svc-bots/${bot}`, { name: to, rev })).status, 200); };
  const place = async (on) => assert.equal((await (on ? api('me')('PUT', `/api/rooms/${room}/svc-bots/mine`, { botId: bot }) : api('me')('DELETE', `/api/rooms/${room}/svc-bots/${bot}`))).status, 200);
  await place(true);
  const m = await say();
  const first = await name();
  await place(false);
  await rename('비밀 계획 봇');
  assert.equal(await name(), first);
  await place(true);
  assert.equal(await name(), '비밀 계획 봇');
  await place(false);
  await rename(first);
  assert.equal(await name(), '비밀 계획 봇', '두 번째로 뺄 때의 이름');
  await place(true);
});

test('주인만 볼 까닭은 채널 사람에게 글로도 실시간으로도 가지 않고, 주인의 실행 기록에는 그대로 있어요', async () => {
  for (const carded of [false, true]) for (const [result, error, seen] of [['failed', 'memory_hold', 'run_error'], ['failed', 'ai_consent', 'run_error'], ['cancelled', 'ai_consent', ''], ['failed', 'mention_gone', 'mention_gone']]) {
    const from = viewer.events.length;
    const m = await say();
    const item = (await macOn()).find((x) => x.messageId === m.id);
    if (carded) await card(item);
    assert.equal((await inbox(item.id, 'ack', { result, error })).status, 200);
    const said = `${carded ? '카드' : '줄'} ${result} ${error}`;
    const heard = () => viewer.events.slice(from).filter((e) => e.event === 'svc.run' && e.data.id === item.runId).map((e) => e.data);
    await until(() => heard().some((r) => r.state === result), said);
    assert.equal(heard().at(-1).error, seen, said);
    const { messages } = await api('third')('GET', `/api/rooms/${room}`);
    const end = carded ? messages.find((x) => x.meta?.svcBot?.run === item.runId).meta.svcBot.end : (await read(m.id))[0];
    assert.deepEqual([end.state, end.error], [result, seen], said);
    const mine = (await api('me')('GET', `/api/svc-bots/${bot}/runs`)).runs.find((r) => r.id === item.runId);
    assert.equal(mine.error, error, `${said}: 주인`);
    mac.close();
  }
});

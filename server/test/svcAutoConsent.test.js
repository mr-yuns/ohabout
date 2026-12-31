// 자동 실행의 보내기 허용을 기다리는 동안(D-52 재검토, 정함 132·149): 실제 방 서버 + 실제 실행기(runner.mjs) + 실제 autoConsent.mjs. 시계와 AI 만 가짜예요.
// 기다리는 사이 Mac 이 자거나 봇 설정·자동 실행이 바뀌어도, 버리지 않고 지금 설정으로 한 번만 돌아야 해요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDb } from '../src/db.js';
import { createRoomServer } from '../src/server.js';
import { appClient } from './support/client.js';
import { openOwned, sealOwned } from '../../app/core/sealed.mjs';
import { SvcRunner } from '../../app/electron/serviceBots/runner.mjs';
import { SvcHome } from '../../app/electron/serviceBots/home.mjs';
import { createExecute } from '../../app/electron/serviceBots/execute.mjs';
import { createAutoConsent } from '../../app/electron/serviceBots/autoConsent.mjs';

const MIN = 60e3;
const HOUR = 60 * MIN;
const DEVICE = 'mac-a';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(pred, what, ms = 20e3) { // 붐비는 컴퓨터에서도 기다려요. 되면 바로 끝나 평소에는 길어지지 않아요
  for (const end = Date.now() + ms; Date.now() < end;) { const v = await pred(); if (v) return v; await sleep(10); }
  return assert.fail(`${what} 을(를) 기다리다 끝났어요 ${await until.now?.()}`);
}

async function world(t, { bots = 1, marks = true, maxRuns = 3 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'svc-auto-'));
  const w = { answer: () => '끝났어요', skew: 0, asleep: false, sent: [], said: [], asks: [], bots: [], macs: [], patches: [], log: [] };
  const note = (kind) => (...a) => { w.log.push([kind, ...a.map((x) => x?.message || x)].join(' ').slice(0, 200)); };
  w.skew = 65 * MIN - (Date.now() % HOUR); // 늘 다음 시각 5분에서 시작: 시각을 옮길 때 지나는 회차 수가 시험을 돌린 분에 따라 달라지지 않게
  const clock = () => Date.now() + w.skew;
  const srv = createRoomServer({ dbPath: join(dir, 'rooms.db'), rateLimit: false, serviceBots: true, publicUrl: 'https://ohabout.example.com', clock, svcTickMs: 3600e3 });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  const call = appClient(raw);
  const who = { email: 'me@example.com', password: 'password-me-1' };
  await call('POST', '/api/signup', { ...who, name: '나주인' });
  const { token, user } = await call('POST', '/api/login', who);
  const vault = () => call.vault(token);
  let sending = 0;
  const quiet = () => until(() => !sending, '보내던 요청이 끝남'); // 끊긴 뒤 시각을 옮기기 전에: 보내던 받기(claim)가 옮긴 뒤에 닿아 꺼진 Mac 이 가져가지 않게
  const api = async (method, path, body) => {
    if (w.asleep) throw Object.assign(new Error('offline'), { status: 0, code: 'offline' });
    if (body?.state === 'needs_owner' && w.dropped > 0) { w.dropped -= 1; throw Object.assign(new Error('offline'), { status: 0, code: 'offline' }); }
    sending += 1;
    const out = await call(method, path, body ?? null, token).finally(() => { sending -= 1; });
    if (out?.error) throw Object.assign(new Error(out.error.message), { code: out.error.code, status: out.status });
    if (path === '/api/me/ai-consents' && !marks) delete out.auto;
    if (method === 'PATCH' && /\/runs\/\d+$/.test(path)) w.patches.push(body);
    return out;
  };
  const bot = async (id) => (await api('GET', `/api/svc-bots/${id}`)).bot;
  Object.assign(w, { dir, srv, api, call, token, me: user.id });
  w.set = async (id, settings) => { const b = await bot(id); await api('PATCH', `/api/svc-bots/${id}`, { sealed: sealOwned({ purpose: '봐요', platform: 'claude', permission: 'ask', ...settings }, vault(), { key: `svcbot:${id}`, rev: b.rev + 1 }), baseRev: b.rev }); };
  for (let n = 1; n <= bots; n += 1) { const made = (await api('POST', '/api/svc-bots', { name: `봇 ${n}`, handle: `bot-${n}`, hostDevice: DEVICE })).bot; w.bots.push(made.id); await w.set(made.id, {}); }
  w.room = async (botId) => {
    const { room } = await api('POST', '/api/rooms', { title: '배포', visibility: 'private', ai: 'claude' });
    await api('PUT', `/api/rooms/${room.id}/svc-bots/mine`, { botId });
    return room.id;
  };
  w.trigger = async (id, more) => { const r = await api('POST', `/api/svc-bots/${id}/triggers`, more); return { ...r.trigger, hook: r.hook, path: `/api/svc-bots/${id}/triggers/${r.trigger.id}` }; };
  w.schedule = (id, more = {}) => w.trigger(id, { kind: 'schedule', schedule: { every: 'hour', minute: 0, tz: 'Asia/Seoul' }, ...more });
  w.fire = async ({ hook }, text) => {
    const body = JSON.stringify({ text });
    const ts = String(Math.floor(clock() / 1000));
    const sig = crypto.createHmac('sha256', hook.secret).update(`${ts}.${body}`).digest('hex');
    const res = await fetch(base + new URL(hook.url).pathname, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Ohabout-Timestamp': ts, 'X-Ohabout-Signature': `sha256=${sig}` }, body });
    assert.equal(res.status, 202);
  };
  w.runs = async (id = w.bots[0]) => (await api('GET', `/api/svc-bots/${id}/runs?limit=200`)).runs;
  w.states = async (id) => (await w.runs(id)).map((r) => (r.error ? `${r.state}/${r.error}` : r.state));
  w.consents = () => api('GET', '/api/me/ai-consents');
  /** 이 Mac 의 앱을 켜요(앞의 것은 test 가 끝내거나 갑자기 꺼진 것으로 둠) */
  w.mac = (device = DEVICE) => {
    const run = (platform) => async (o) => { w.sent.push({ platform, prompt: `${o.system || ''}\n${o.prompt}`, soul: m.runner.home.files(w.bots[0]).soul, options: o.aiOptions, device }); return { text: await w.answer(w.sent.length), usage: { input: 1, output: 1 } }; };
    const m = { dead: false };
    const mine = async (...args) => { if (m.dead || w.cut?.(...args)) throw Object.assign(new Error('offline'), { status: 0, code: 'offline' }); return api(...args); };
    m.runner = new SvcRunner({
      api: mine, me: vault, device: () => device, home: new SvcHome({ root: () => join(dir, device), server: () => base, userId: () => user.id }),
      execute: createExecute({ runners: { claude: run('claude'), codex: run('codex'), acp: run('acp') } }), askApproval: async () => 'deny', permissionSeen: { get: () => 'bypass', set() {} },
      leaseEveryMs: 40, holdEveryMs: 150, cardEveryMs: 0, now: clock, ackBackoffMs: [5, 5], maxRuns: () => maxRuns, log: { info: note('info'), warn: note('warn'), error: note('error') },
    });
    const read = (b) => ({ ...b, settings: b.sealed ? openOwned(b.sealed, vault(), { key: `svcbot:${b.id}`, rev: b.rev }).value : null });
    m.auto = createAutoConsent({
      bots: async () => (await mine('GET', '/api/svc-bots')).bots.map(read), triggers: async (id) => (await mine('GET', `/api/svc-bots/${id}/triggers`)).triggers,
      api: mine, consents: () => mine('GET', '/api/me/ai-consents'), who: () => !m.dead && 'me', online: () => !w.asleep, held: () => m.runner.held(),
      said: { get: () => w.said, set: (rows) => { w.said = rows; } }, changed: (asks) => { w.asks = asks; m.runner.recheck(); }, waitMs: 5, retryMs: 50,
    });
    m.runner.consentFor = m.auto.decide;
    m.runner.consentOff = async (list) => { const { revoked = [] } = await w.consents(); return list.filter((g) => revoked.some((r) => r.provider === g.provider && r.scope === g.scope && r.roomId === g.roomId)); };
    m.runner.on('held', () => m.auto.poke());
    m.runner.setUser({ id: user.id, features: { serviceBots: true } });
    // 앱에서는 서버의 알림이 깨워요. 받는 중이거나 막 시작하려는 일이 있으면 두어요: 붐비는 Mac 에서는 받기가 25ms 를 넘어, 쉬지 않고 받느라 아무것도 시작하지 못해요
    m.tick = setInterval(() => { if (!w.asleep && !m.runner.pumping && ![...m.runner.jobs.values()].some((j) => j.held && j.ready)) m.runner.wake(); }, 25);
    m.auto.poke();
    m.stop = async () => { clearInterval(m.tick); await m.runner.stop({ waitMs: 500 }); };
    m.die = () => { m.dead = true; m.runner.enabled = false; clearInterval(m.tick); clearInterval(m.runner.wakeTimer); return quiet(); }; // 갑자기 꺼짐: 서버에도 이 Mac 의 파일에도 아무것도 남기지 못해요
    w.macs.push(m);
    w.m = m;
    return m;
  };
  /** 허용을 기다리는 일이 n 개이고, 서버도 시작하지 않은 것으로 앎 */
  const toldHeld = () => srv.db.prepare("SELECT COUNT(*) AS n FROM svc_bot_inbox WHERE state = 'claimed' AND held = 1").get().n;
  w.held = (n = 1) => until(() => w.m.runner.held().length === n && toldHeld() === n, `기다리는 일 ${n}개`);
  until.now = () => JSON.stringify({ held: w.m?.runner.held(), told: toldHeld(), inbox: srv.db.prepare('SELECT kind, state, tries, held FROM svc_bot_inbox').all(), runs: srv.db.prepare('SELECT kind, state, error FROM svc_bot_runs').all(), log: w.log });
  /** 본체처럼: 허용이 바뀌면 도는 일을 살피고(withdraw) 자동 실행을 맞춰요 */
  w.grant = async (allowed, { provider = 'claude', roomId = null, auto = marks } = {}) => {
    await api('PUT', '/api/me/ai-consents', { provider, scope: 'service', roomId, version: 1, allowed, ...(auto && allowed ? { auto } : {}) });
    const { grants, revoked = [] } = await w.consents();
    w.m?.runner.withdraw(grants, revoked);
    w.m?.auto.poke();
  };
  w.pass = async (ms) => { w.skew += ms; srv.svcTick(); };
  w.nap = async (ms = 20 * MIN) => { w.asleep = true; await quiet(); await w.pass(ms); w.asleep = false; w.m.auto.poke(); w.m.runner.wake(); };
  /** 채널의 진행 카드들: 글의 첫 줄과 서버가 붙인 끝 */
  w.cards = async (room) => (await api('GET', `/api/rooms/${room}`)).messages.filter((m) => m.meta?.svcBot?.run).map((m) => [m.body.split('\n')[0], m.meta.svcBot.end || null]);
  w.ended = async (id) => until(async () => { const runs = await w.runs(id); return runs.length && runs.every((r) => r.endedAt) && runs; }, '모두 끝남');
  t.after(async () => { w.asleep = false; for (const m of w.macs) await m.stop(); await srv.close(); rmSync(dir, { recursive: true, force: true }); });
  return w;
}

test('기다리는 동안 Mac 이 여러 번 자거나 앱이 갑자기 꺼져도 버리지 않아요. 허용하면 한 번만 돌아요', async (t) => {
  const w = await world(t);
  const hook = await w.trigger(w.bots[0], { kind: 'webhook' });
  w.mac();
  await w.fire(hook, '배포가 끝났어요');
  await w.held();
  for (let n = 0; n < 4; n += 1) {
    await w.nap();
    await w.held();
    assert.equal((await w.runs()).length, 1, `${n + 1}번 자고 나서`);
  }
  for (let n = 0; n < 3; n += 1) {
    await w.m.die();
    await w.pass(20 * MIN);
    w.mac();
    await w.held();
  }
  assert.deepEqual(w.sent, []);
  await w.grant(true);
  await w.ended();
  assert.deepEqual([await w.states(), w.sent.length], [['done'], 1]);
});

test('기다리는 사이 바꾼 봇 설정으로 돌아요: 승인 방식·지시문·자동 실행의 지시', async (t) => {
  const w = await world(t);
  const [id] = w.bots;
  await w.set(id, { permission: 'bypass', purpose: '옛 지침' });
  await w.schedule(id);
  w.mac();
  await w.pass(HOUR);
  await w.held();
  await w.set(id, { permission: 'ask', purpose: '새 지침' });
  await w.grant(true);
  await w.ended();
  assert.equal(w.sent.length, 1);
  assert.match(w.sent[0].soul, /새 지침/);
  assert.doesNotMatch(w.sent[0].soul, /옛 지침/);
  // 견줌: 처음부터 매번 묻기인 봇과 같은 방식으로 돌아요
  await w.pass(HOUR);
  await until(() => w.sent.length === 2, '다음 회차');
  assert.deepEqual(w.sent[0].options, w.sent[1].options);
  assert.doesNotMatch(JSON.stringify(w.sent[0].options), /bypass/);
});

test('기다리는 사이 일할 AI 를 바꾸면 옛 물음은 바로 거두고 새 AI 로 필요한 것만 물어요', async (t) => {
  const w = await world(t);
  const [id] = w.bots;
  const hook = await w.trigger(id, { kind: 'webhook' });
  w.mac();
  await w.fire(hook, '하나');
  await w.held();
  await until(() => w.asks.length === 1, '묻기');
  assert.equal(w.asks[0].provider, 'claude');
  await w.set(id, { platform: 'codex' });
  w.m.auto.poke();
  await until(() => w.asks[0]?.provider === 'codex' && w.asks.length === 1, '새 AI 로 묻기');
  assert.equal(w.m.runner.held().length, 1, '그동안 온 일은 그대로 기다려요');
  await w.grant(true, { provider: 'codex' });
  await w.ended();
  assert.deepEqual([w.sent.map((x) => x.platform), await w.states(), w.asks, (await w.api('GET', `/api/svc-bots/${id}/triggers`)).triggers[0].state], [['codex'], ['done'], [], 'on']);
});

test('기다리는 사이 결과를 올릴 채널을 빼면 개인 허용으로 돌고, 앞 채널에는 아무것도 올리지 않아요', async (t) => {
  const w = await world(t);
  const [id] = w.bots;
  const room = await w.room(id);
  const trig = await w.schedule(id, { targetRoom: room });
  w.mac();
  await w.pass(HOUR);
  await w.held();
  await until(() => w.asks[0]?.roomId === room, '채널의 허용을 물음');
  await w.api('PATCH', trig.path, { targetRoom: null });
  w.m.auto.poke();
  await until(() => w.asks.length === 1 && w.asks[0].roomId === null, '개인 허용으로 바꿔 물음');
  await w.grant(true);
  const [run] = await w.ended();
  assert.deepEqual([run.state, run.roomId, w.sent.length], ['done', null, 1]);
  const { messages } = await w.api('GET', `/api/rooms/${room}`);
  assert.deepEqual(messages.filter((m) => m.meta?.svcBot?.run), []);
});

test('기다리는 사이 받은 그대로 올리기로 바꾸면 허용 없이 올리고, 자동 실행을 끄거나 봇을 쉬게 하면 하지 않아요', async (t) => {
  const w = await world(t, { bots: 3 });
  const rooms = [];
  const hooks = [];
  for (const id of w.bots) { rooms.push(await w.room(id)); hooks.push(await w.trigger(id, { kind: 'webhook', targetRoom: rooms.at(-1) })); }
  w.mac();
  for (const h of hooks) await w.fire(h, '배포가 끝났어요');
  await w.held(3);
  await w.api('PATCH', hooks[0].path, { action: 'raw' });
  await w.api('PATCH', hooks[1].path, { state: 'paused' });
  await w.api('PATCH', `/api/svc-bots/${w.bots[2]}`, { state: 'paused' });
  w.m.auto.poke();
  for (const id of w.bots) await w.ended(id);
  assert.deepEqual([await w.states(w.bots[0]), await w.states(w.bots[1]), await w.states(w.bots[2])], [['done'], ['cancelled/cancelled'], ['cancelled/cancelled']]);
  const posted = [];
  for (const id of rooms) posted.push((await w.api('GET', `/api/rooms/${id}`)).messages.filter((m) => m.meta?.svcBot?.run).map((m) => m.body));
  assert.deepEqual(posted.map((x) => x.length), [1, 0, 0]);
  assert.match(posted[0][0], /배포가 끝났어요/);
  assert.deepEqual([w.sent, w.asks], [[], []]);
});

test('같은 예약이 허용을 기다리면 가장 최근 하나만 남아요. Mac 이 꺼져 있던 동안도 같고, 내용이 저마다 다른 웹훅은 모두 남아요', async (t) => {
  const w = await world(t, { bots: 3 });
  const [waits, off, hooked] = w.bots;
  await w.schedule(waits, { schedule: { cron: '*/5 * * * *', tz: 'Asia/Seoul' } });
  const hook = await w.trigger(hooked, { kind: 'webhook' });
  w.mac();
  const each = ['EV-1', 'EV-2', 'EV-3'];
  for (const text of each) await w.fire(hook, text);
  for (let n = 0; n < 6; n += 1) { await w.pass(5 * MIN); await sleep(80); }
  await until(async () => (await w.states(waits)).filter((s) => s !== 'cancelled/newer').length === 1, '하나만 남음');
  assert.ok((await w.runs(waits)).length >= 5, '건너뛴 회차도 기록에는 남아요');
  const loud = () => w.patches.filter((p) => p.state === 'needs_owner' && !p.quiet).length;
  await until(loud, '폰에 알림');
  await sleep(100);
  assert.equal(loud(), 1, '같은 허용을 회차마다 폰에 알리지 않아요');
  await w.grant(true);
  await w.ended(waits);
  await w.ended(hooked);
  assert.equal(w.sent.length, 4, '예약 하나와 웹훅 셋');
  for (const text of each) assert.equal(w.sent.filter((x) => x.prompt.includes(text)).length, 1, text);
  await w.m.stop();
  await w.schedule(off);
  for (let n = 0; n < 6; n += 1) await w.pass(HOUR);
  assert.deepEqual((await w.states(off)).filter((s) => s !== 'cancelled/newer'), ['waiting_mac']);
});

test('허용을 기다린다는 알림이 가지 못했으면 알린 것으로 치지 않고, 다음에 한 번 알려요', async (t) => {
  const w = await world(t, { bots: 1 });
  const hook = await w.trigger(w.bots[0], { kind: 'webhook' });
  w.dropped = 2;
  w.mac();
  for (const text of ['가', '나', '다']) await w.fire(hook, text);
  const told = () => w.patches.filter((p) => p.state === 'needs_owner');
  await until(() => told().length === 3, '세 일의 알림');
  await sleep(400);
  assert.deepEqual([w.dropped, told().length, told().filter((p) => !p.quiet).length], [0, 3, 1]);
});

test('기다리는 일이 많아도 사람이 직접 시킨 일과 다른 봇의 일은 막지 않아요', async (t) => {
  const w = await world(t, { bots: 2 });
  const [many, one] = w.bots;
  const hooks = [await w.trigger(many, { kind: 'webhook' }), await w.trigger(one, { kind: 'webhook' })];
  await w.grant(true, { auto: false }); // 직접 시키는 일만 허용함
  w.mac();
  for (let n = 0; n < 11; n += 1) await w.fire(hooks[0], `일${n}`);
  await w.fire(hooks[1], '다른 봇의 일');
  await w.held(9);
  await sleep(200);
  assert.deepEqual(w.m.runner.held().map((x) => x.botId).filter((id) => id === many).length, 8, '같은 허용을 기다리는 것은 여덟까지만 받아 두고 나머지는 줄에');
  for (const id of w.bots) await w.api('POST', `/api/svc-bots/${id}/ask`, { kind: 'manual' });
  await until(async () => (await Promise.all(w.bots.map((id) => w.runs(id)))).flat().filter((r) => r.kind === 'manual' && r.state === 'done').length === 2, '직접 시킨 일');
  await w.grant(true);
  await w.ended(many);
  assert.equal((await w.states(many)).filter((s) => s === 'done').length, 12, '허용하면 줄에 있던 것까지 모두');
});

test('허용을 거둔 때 이미 줄에 있던 자동 실행은 채널에 실패를 올리지 않고 건너뛰어요', async (t) => {
  const w = await world(t);
  const [id] = w.bots;
  const room = await w.room(id);
  const hook = await w.trigger(id, { kind: 'webhook', targetRoom: room });
  await w.grant(true, { roomId: room });
  await w.fire(hook, '하나');
  await w.grant(false, { roomId: room });
  w.mac();
  await w.ended();
  const { messages } = await w.api('GET', `/api/rooms/${room}`);
  assert.deepEqual([await w.states(), messages.filter((m) => m.meta?.svcBot?.run), w.sent], [['cancelled/ai_consent'], [], []]);
});

test('예전에 직접 시키는 일만 허용한 사람에게는 자동 실행을 한 번 묻고, 표지를 모르는 옛 서버에서는 묻지 않고 돌아요(정함 149)', async (t) => {
  const w = await world(t);
  const hook = await w.trigger(w.bots[0], { kind: 'webhook' });
  await w.grant(true, { auto: false });
  w.mac();
  await w.fire(hook, '하나');
  await w.held();
  await until(() => w.asks.length === 1, '묻기');
  assert.deepEqual(w.asks[0], { provider: 'claude', scope: 'service', roomId: null, version: 1, auto: true, again: true, botIds: [w.bots[0]] });
  assert.deepEqual(w.sent, []);
  await w.grant(true);
  await w.ended();
  await w.fire(hook, '둘');
  await until(() => w.sent.length === 2, '다시 묻지 않음');
  assert.deepEqual(w.asks, []);
  const old = await world(t, { marks: false });
  const oldHook = await old.trigger(old.bots[0], { kind: 'webhook' });
  await old.grant(true, { auto: false });
  old.mac();
  await old.fire(oldHook, '하나');
  await until(() => old.sent.length === 1, '옛 서버');
  assert.deepEqual(old.asks, []);
});

/** 봇이 답하는 중에 멈춰 두기: [답하는 함수, 풀기] */
function gate(first, rest = '새 답') {
  let go;
  const held = new Promise((r) => { go = r; });
  return [async (n) => { if (n > 1) return rest; await held; return first; }, go];
}
const started = (w, n = 1) => until(() => w.sent.length === n && w.srv.db.prepare('SELECT COUNT(*) AS n FROM svc_bot_inbox WHERE began = 1').get().n >= 1, `시작한 일 ${n}개`);

test('한 번 시작한 회차는 새 회차가 와도 버리지 않아요: 앱을 껐다 켜도, Mac 이 자도 이어서 끝내고 카드도 끝나요', async (t) => {
  for (const how of ['앱을 끔', 'Mac 이 잠']) {
    const w = await world(t);
    const [id] = w.bots;
    const room = await w.room(id);
    await w.grant(true, { roomId: room });
    await w.schedule(id, { targetRoom: room });
    const [answer, go] = gate('첫 답', '이어서 한 답');
    w.answer = answer;
    w.mac();
    await w.pass(HOUR);
    await started(w);
    if (how === '앱을 끔') { await w.m.stop(); go(); await w.pass(HOUR); } else { w.asleep = true; await w.pass(11 * MIN); await w.pass(HOUR); }
    assert.ok(!(await w.states().catch(() => [])).includes('cancelled/newer'), how);
    if (how === '앱을 끔') w.mac(); else { w.asleep = false; go(); w.m.runner.wake(); }
    const runs = await w.ended();
    assert.deepEqual(runs.map((r) => r.state), runs.map(() => 'done'), `${how}: 건너뛴 회차가 없어요`);
    assert.ok((await w.cards(room)).every(([line]) => !/일하는 중|working/i.test(line)), `${how}: 일하는 중으로 남은 카드가 없어요`);
    await w.m.stop();
  }
});

test('답까지 올리고 끝만 알리지 못한 회차도 다음 회차에 "건너뜀"이 되지 않아요', async (t) => {
  const w = await world(t);
  const [id] = w.bots;
  const room = await w.room(id);
  await w.grant(true, { roomId: room });
  await w.schedule(id, { targetRoom: room });
  let cut = 0;
  w.cut = (method, path) => /\/ack$/.test(path) && !cut++ && (w.asleep = true);
  w.mac();
  await w.pass(HOUR);
  await until(() => cut, '끊김');
  await w.pass(11 * MIN);
  await w.pass(HOUR);
  w.asleep = false;
  w.m.runner.wake();
  const runs = await w.ended();
  assert.deepEqual(runs.map((r) => r.state), runs.map(() => 'done'));
});

test('시작한 회차는 결과를 올릴 채널을 바꿔도 카드가 있는 앞 채널에서 끝내요. 아직 시작하지 않은 것만 새 채널로 가요', async (t) => {
  const w = await world(t);
  const [id] = w.bots;
  const [before, after] = [await w.room(id), await w.room(id)];
  for (const roomId of [before, after]) await w.grant(true, { roomId });
  const trig = await w.schedule(id, { targetRoom: before });
  const [answer, go] = gate('앞 답', '이어서 한 답');
  w.answer = answer;
  w.mac();
  await w.pass(HOUR);
  await started(w);
  await w.m.die();
  go();
  await w.pass(11 * MIN);
  await w.api('PATCH', trig.path, { targetRoom: after });
  w.mac();
  const [run] = await w.ended();
  assert.deepEqual([run.state, run.roomId, (await w.cards(before)).length, (await w.cards(after)).length], ['done', before, 1, 0]);
});

test('받은 뒤에 그대로 올리기로 바꾸면 줄에 서 있던 것까지 모두 AI 없이 올려요: 많이 쌓였어도, 앱을 끈 사이에 바꿨어도, 보내기를 이미 허용했어도', async (t) => {
  const w = await world(t);
  const [id] = w.bots;
  const room = await w.room(id);
  const hook = await w.trigger(id, { kind: 'webhook', targetRoom: room });
  const said = async () => (await w.api('GET', `/api/rooms/${room}`)).messages.filter((m) => /^글 \d+$/.test(m.body)).length;
  w.mac();
  for (let n = 1; n <= 12; n += 1) await w.fire(hook, `글 ${n}`);
  await w.held(8);
  await w.api('PATCH', hook.path, { action: 'raw' });
  w.m.auto.poke();
  await w.ended();
  await w.m.stop();
  assert.equal(await said(), 12);
  // 앱을 끈 사이 다른 기기에서 바꿈: 허용하지 않은 때와 이미 허용한 때
  for (const allowed of [false, true]) {
    await w.api('PATCH', hook.path, { action: 'ai' });
    if (allowed) await w.grant(true, { roomId: room });
    await w.fire(hook, `글 ${allowed ? 14 : 13}`);
    await w.api('PATCH', hook.path, { action: 'raw' });
    w.mac();
    await w.ended();
    await w.m.stop();
  }
  assert.deepEqual([await said(), w.sent.length, w.asks, new Set(await w.states())], [14, 0, [], new Set(['done'])]);
});

test('막 받아 가서 기다린다고 알리기 전에 결과를 올릴 채널을 바꿔도, 묻는 것과 기다리는 것이 같아요', async (t) => {
  const w = await world(t);
  const [id] = w.bots;
  const room = await w.room(id);
  const hook = await w.trigger(id, { kind: 'webhook' });
  let moved = null;
  w.cut = (method, path, body) => { if (/\/lease$/.test(path) && body.held && !moved) moved = w.api('PATCH', hook.path, { targetRoom: room }); return moved && !moved.done; };
  w.mac();
  await w.fire(hook, '하나');
  await until(() => moved, '채널을 바꿈');
  await moved;
  moved.done = true;
  await w.held();
  await until(() => w.asks.length === 1 && w.asks[0].roomId === room, '새 채널을 묻기');
  await until(() => w.m.runner.held()[0]?.grant.roomId === room, '실행기도 새 채널');
  await w.grant(true, { roomId: room });
  await w.ended();
  assert.deepEqual([await w.states(), w.sent.length, (await w.runs())[0].roomId], [['done'], 1, room]);
  // 옮긴 채널은 기다린다고 알린 그 답에 바로 와요(다음 연장까지 앞 채널을 묻지 않게)
  await w.m.stop();
  await w.fire(hook, '둘');
  const [item] = (await w.api('POST', '/api/svc-bots/inbox/claim', { device: DEVICE, max: 1, held: [] })).items;
  await w.api('PATCH', hook.path, { targetRoom: null });
  assert.equal((await w.api('POST', `/api/svc-bots/inbox/${item.id}/lease`, { device: DEVICE, leaseToken: item.leaseToken, held: true })).roomId, null);
});

test('허용이 있어도 시작한다고 알리지 못했으면 AI 에 보내지 않고, 이어지면 한 번만 돌아요', async (t) => {
  const w = await world(t);
  await w.grant(true);
  await w.schedule(w.bots[0]);
  let cut = 0;
  let off = true;
  w.cut = (method, path) => /\/lease$/.test(path) && off && !!(cut += 1);
  w.mac();
  await w.pass(HOUR);
  await until(() => cut >= 2, '끊긴 연장');
  assert.deepEqual(w.sent, []);
  await w.pass(HOUR); // 그사이 새 회차가 오면 앞의 것은 건너뛴 것으로
  off = false;
  await w.ended();
  assert.deepEqual([await w.states(), w.sent.length], [['done', 'cancelled/newer'], 1]);
});

test('막 받아 간 요청을 읽다 연결이 끊기면 실패로 끝내지 않고, 이어지면 다시 읽어 한 번만 해요', async (t) => {
  const w = await world(t);
  const [id] = w.bots;
  await w.grant(true);
  const hook = await w.trigger(id, { kind: 'webhook' });
  const paths = [`/api/svc-bots/${id}`, `/api/svc-bots/${id}/triggers`];
  let cut = 0;
  let runs = 0;
  for (const at of paths) {
    cut = 0;
    w.cut = (method, path) => method === 'GET' && path === at && w.m.runner.jobs.size > 0 && (cut += 1) < 3;
    if (!runs) w.mac();
    await w.fire(hook, at);
    runs += 1;
    await until(async () => (await w.runs()).filter((r) => r.endedAt).length === runs, '끝남');
    assert.ok(cut >= 3, at);
  }
  // 사람이 직접 시킨 일도 같아요
  cut = 0;
  w.cut = (method, path) => method === 'GET' && path === paths[0] && w.m.runner.jobs.size > 0 && (cut += 1) < 3;
  await w.api('POST', `/api/svc-bots/${id}/ask`, { kind: 'manual' });
  await until(async () => (await w.runs()).filter((r) => r.endedAt).length === 3, '직접 시킨 일');
  assert.deepEqual([await w.states(), w.sent.length], [['done', 'done', 'done'], 3]);
});

test('막 받아 간 요청을 읽다 끊긴 채 Mac 이 자도, 깨어나면 실패로 끝내지 않고 다시 읽어 한 번만 해요', async (t) => {
  const w = await world(t);
  await w.grant(true);
  const hook = await w.trigger(w.bots[0], { kind: 'webhook' });
  let cut = 0;
  let off = true;
  w.cut = () => off && w.m.runner.jobs.size > 0 && !!(cut += 1);
  w.mac();
  w.m.runner.leaseEveryMs = HOUR; // 깨어난 바로 뒤, 연장보다 다시 읽기가 먼저인 때
  await w.fire(hook, '하나');
  await until(() => cut >= 2, '읽다 끊김');
  w.asleep = true;
  const before = cut;
  await w.pass(20 * MIN);
  await until(() => cut > before, '깨어나 다시 읽기');
  await sleep(50);
  off = false;
  w.asleep = false;
  await w.ended();
  assert.deepEqual([await w.states(), w.sent.length], [['done'], 1]);
});

test('앞서 보낸 연장이 아직 가는 중이어도 기다린다고 곧 알려요', async (t) => {
  const w = await world(t);
  const [id] = w.bots;
  const hook = await w.trigger(id, { kind: 'webhook' });
  w.mac();
  // 다시 볼 때(recheck·holdEveryMs)와 되풀이하는 연장이 또 알리는 것 없이, 기다리기 시작할 때 알리는 것만 봐요: 연장은 손으로 한 번만 불러요
  Object.assign(w.m.runner, { leaseEveryMs: 31, holdEveryMs: HOUR, recheck: () => {} });
  const every = globalThis.setInterval;
  let extend = null;
  globalThis.setInterval = (fn, ms) => {
    if (ms !== 31) return every(fn, ms);
    extend = fn;
    return every(() => {}, HOUR);
  };
  t.after(() => { globalThis.setInterval = every; });
  const { api } = w.m.runner;
  const told = [];
  w.m.runner.api = async (method, path, body) => {
    if (method === 'GET' && path === `/api/svc-bots/${id}` && extend && !told.length) extend(); // 읽는 사이 연장이 먼저 나가고
    if (/\/lease$/.test(path) && told.push(body.held === true) === 1) { await until(() => w.m.runner.held().length, '기다리기 시작'); await sleep(60); } // 그 답이 늦게 와요
    return api(method, path, body);
  };
  await w.fire(hook, '하나');
  await w.held();
  assert.deepEqual(told, [false, true]);
});

test('거절해 꺼진 자동 실행은 그대로 올리기로 바꾸면 다시 켜지고, 사람이 끈 것은 그대로예요', async (t) => {
  const w = await world(t);
  const [id] = w.bots;
  const [refused, byHand] = [await w.trigger(id, { kind: 'webhook' }), await w.trigger(id, { kind: 'webhook' })];
  await w.api('PATCH', byHand.path, { state: 'paused' });
  w.mac();
  await until(() => w.asks.length === 1, '묻기');
  await w.m.auto.decline(w.asks[0]);
  const now = async () => (await w.api('GET', `/api/svc-bots/${id}/triggers`)).triggers.map((x) => [x.state, x.pausedBy || '']);
  assert.deepEqual(await now(), [['paused', 'consent'], ['paused', '']]);
  for (const { path } of [refused, byHand]) await w.api('PATCH', path, { action: 'raw' });
  w.m.auto.poke();
  await until(async () => (await now())[0][0] === 'on', '다시 켜짐');
  await sleep(50);
  assert.deepEqual(await now(), [['on', ''], ['paused', '']]);
  await w.fire(refused, '그대로');
  await w.ended();
  assert.deepEqual([await w.states(), w.sent, w.asks], [['done'], [], []]);
});

test('사람이 [다시 하기]로 세운 회차는 다음 회차가 와도 남아요', async (t) => {
  const w = await world(t);
  const [id] = w.bots;
  await w.grant(true);
  await w.schedule(id);
  w.answer = () => { throw new Error('깨짐'); };
  w.mac();
  await w.pass(HOUR);
  const [run] = await w.ended();
  assert.equal(run.state, 'failed');
  await w.m.stop();
  await w.api('POST', `/api/svc-bots/runs/${run.id}/retry`);
  await w.pass(HOUR);
  assert.deepEqual((await w.states()).slice().sort(), ['failed/run_error', 'waiting_mac', 'waiting_mac']);
  // 한 번도 시작하지 않고 끝난 것도 같아요
  const v = await world(t);
  const trig = await v.schedule(v.bots[0]);
  v.mac();
  await v.pass(HOUR);
  await v.held();
  await v.m.auto.decline(v.asks[0]);
  const [never] = await v.ended();
  assert.equal(`${never.state}/${never.error}`, 'cancelled/ai_consent');
  await v.m.stop();
  await v.api('POST', `/api/svc-bots/runs/${never.id}/retry`);
  await v.api('PATCH', trig.path, { state: 'on' });
  await v.pass(HOUR);
  assert.deepEqual((await v.states()).slice().sort(), ['cancelled/ai_consent', 'waiting_mac', 'waiting_mac']);
});

test('기다리는 사이 봇이 일할 Mac 을 바꾸면 새 Mac 이 바로 받아요', async (t) => {
  const w = await world(t);
  const [id] = w.bots;
  const hook = await w.trigger(id, { kind: 'webhook' });
  await w.grant(true, { auto: false }); // 직접 시키는 일만 허용함
  const old = w.mac();
  await w.fire(hook, '하나');
  await w.held();
  await w.api('PATCH', `/api/svc-bots/${id}`, { hostDevice: 'mac-b' });
  w.mac('mac-b');
  await until(() => old.runner.jobs.size === 0, '앞 Mac 이 놓음');
  await w.held();
  await w.api('POST', `/api/svc-bots/${id}/ask`, { kind: 'manual' });
  await until(() => w.sent.length === 1, '기다리는 동안 직접 시킨 일');
  await w.grant(true);
  await w.ended();
  assert.deepEqual([await w.states(), w.sent.map((x) => x.device)], [['done', 'done'], ['mac-b', 'mac-b']]);
  await old.stop();
});

test('앱이 갑자기 꺼져 기다리던 것의 임대가 남아 있어도, 다시 켠 앱은 직접 시킨 일을 바로 받아요', async (t) => {
  const w = await world(t);
  const [id] = w.bots;
  const hook = await w.trigger(id, { kind: 'webhook' });
  await w.grant(true, { auto: false }); // 직접 시키는 일만 허용함
  w.mac();
  await w.fire(hook, '하나');
  await w.held();
  await w.m.die();
  w.mac();
  await w.api('POST', `/api/svc-bots/${id}/ask`, { kind: 'manual' });
  await until(async () => (await w.runs()).some((r) => r.kind === 'manual' && r.state === 'done'), '직접 시킨 일');
  assert.equal(w.sent.length, 1, '앞의 것은 아직 기다려요');
});

test('앞 Mac 이 막 받아 아직 시작하지 않은 것도 새 Mac 으로 넘어가고, 이미 시작한 것은 앞 Mac 이 끝내요', async (t) => {
  const w = await world(t);
  const [id] = w.bots;
  const hook = await w.trigger(id, { kind: 'webhook' });
  const take = async () => (await w.api('POST', '/api/svc-bots/inbox/claim', { device: DEVICE, max: 1, held: [] })).items[0];
  const lease = (item, more) => w.api('POST', `/api/svc-bots/inbox/${item.id}/lease`, { device: DEVICE, leaseToken: item.leaseToken, ...more });
  await w.fire(hook, '막 받음');
  const fresh = await take();
  await lease(fresh, { began: false });
  await w.api('PATCH', `/api/svc-bots/${id}`, { hostDevice: 'mac-b' });
  await assert.rejects(lease(fresh, {}), { code: 'lease_lost' });
  const next = (await w.api('POST', '/api/svc-bots/inbox/claim', { device: 'mac-b', max: 1, held: [] })).items[0];
  assert.deepEqual([next.id, next.tries], [fresh.id, 1], '해 본 것으로 세지 않아요');
  await w.api('POST', `/api/svc-bots/inbox/${next.id}/ack`, { device: 'mac-b', leaseToken: next.leaseToken, result: 'done' });
  await w.api('PATCH', `/api/svc-bots/${id}`, { hostDevice: DEVICE });
  await w.fire(hook, '시작함');
  const begun = await take();
  await lease(begun, {});
  await w.api('PATCH', `/api/svc-bots/${id}`, { hostDevice: 'mac-b' });
  assert.ok((await lease(begun, {})).leaseUntil);
});

test('시작한다고 알리지 못하면 이어질 때까지 더 기다려요: 서버가 새 회차로 바꾼 것을 모르고 두 번 돌지 않게', async (t) => {
  const w = await world(t);
  await w.schedule(w.bots[0]);
  w.mac();
  await w.pass(HOUR);
  await w.held();
  let cut = 0;
  w.cut = (method, path, body) => /\/lease$/.test(path) && !body.held && ++cut < 3;
  await w.grant(true);
  await until(() => cut >= 1, '끊긴 연장');
  assert.deepEqual(w.sent, [], '알리기 전에는 AI 에 보내지 않아요');
  await w.ended();
  assert.deepEqual([await w.states(), w.sent.length, cut >= 3], [['done'], 1, true]);
});

test('두 번 해 본 뒤 허용을 기다리는 요청도 해 본 것으로 세지 않아요', async (t) => {
  const w = await world(t);
  const hook = await w.trigger(w.bots[0], { kind: 'webhook' });
  await w.fire(hook, '하나');
  const claim = async () => (await w.api('POST', '/api/svc-bots/inbox/claim', { device: DEVICE, max: 1, held: [] })).items[0];
  const tries = [];
  for (const held of [false, false, true, true, true]) {
    const item = await claim();
    tries.push(item?.tries);
    if (held) await w.api('POST', `/api/svc-bots/inbox/${item.id}/lease`, { device: DEVICE, leaseToken: item.leaseToken, held });
    await w.pass(11 * MIN);
  }
  assert.deepEqual([tries, await w.states()], [[1, 2, 3, 3, 3], ['waiting_mac']]);
});

test('1.0.97 의 자료를 열면 그때 이미 시작한 요청은 시작한 것으로, 줄에만 있던 것은 시작하지 않은 것으로 봐요', async (t) => {
  const w = await world(t, { bots: 2 });
  for (const id of w.bots) await w.schedule(id);
  await w.pass(HOUR);
  await w.api('POST', '/api/svc-bots/inbox/claim', { device: DEVICE, max: 1 }); // 옛 앱: held 를 모름
  const path = join(w.dir, 'old.db');
  w.srv.db.prepare('VACUUM INTO ?').run(path);
  const old = new DatabaseSync(path);
  old.exec('ALTER TABLE svc_bot_inbox DROP COLUMN began; ALTER TABLE svc_bot_inbox DROP COLUMN held'); // 1.0.97 까지의 표
  old.close();
  const rows = () => { const db = openDb(path); try { return db.prepare('SELECT state, tries, held, began FROM svc_bot_inbox ORDER BY created_at, rowid').all().map((r) => Object.values(r)); } finally { db.close(); } };
  assert.deepEqual(rows(), [['claimed', 1, 0, 1], ['queued', 0, 0, 0]]);
  const again = new DatabaseSync(path);
  again.exec('UPDATE svc_bot_inbox SET began = 0');
  again.close();
  assert.deepEqual(rows().map((r) => r[3]), [0, 0], '다음에 켤 때는 다시 세지 않아요');
});

test('맡은 Mac 없이 서버가 끝낸 실행의 카드는 글이 그대로여도 끝난 것으로 알려요', async (t) => {
  const w = await world(t);
  const [id] = w.bots;
  const room = await w.room(id);
  await w.grant(true, { roomId: room });
  const hook = await w.trigger(id, { kind: 'webhook', targetRoom: room });
  const [answer, go] = gate('늦은 답');
  w.answer = answer;
  w.mac();
  await w.fire(hook, '하나');
  await started(w);
  await until(async () => (await w.cards(room)).length === 1, '카드');
  assert.equal((await w.cards(room))[0][1], null, '도는 동안에는 붙이지 않아요');
  await w.m.die();
  go();
  for (let n = 0; n < 3; n += 1) { await w.pass(11 * MIN); await w.api('POST', '/api/svc-bots/inbox/claim', { device: DEVICE, max: 1 }); }
  await until(async () => (await w.runs())[0].state === 'failed', '세 번 해 보고 끝남');
  assert.deepEqual((await w.cards(room))[0][1], { state: 'failed', error: 'lease' });
});

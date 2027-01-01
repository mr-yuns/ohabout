// Mac 에서 시작한 일이 보내기 동의의 철회를 따르는지(electron/sendConsent.mjs · orchestrator.checkConsent · 줄에 선 요청 · 화면의 되묻기)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SoloStore } from '../electron/soloStore.mjs';
import { createSendConsent, workGrants } from '../electron/sendConsent.mjs';
import { allowSend, onSendConsent } from '../src/lib/sendConsent.js';
import { onFakeTime } from './support/fakeTime.mjs';
import { FakeServer, fakeDisk, until } from './support/flowHarness.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
function mac({ reply, user = '1:7', waitMs = 20, newsMs }) {
  const s = { prefs: {}, reply, user, online: true, calls: 0, now: 0, read: [] };
  s.consent = createSendConsent({
    store: { scopedPrefs: () => s.prefs, setScopedPrefs: (p) => { s.prefs = { ...s.prefs, ...p }; } },
    consents: async () => { s.calls += 1; return s.reply(); }, who: () => s.user, online: () => s.online, waitMs, newsMs, now: () => s.now, changed: (now) => s.read.push(now.off.map((g) => g.scope)),
  });
  s.off = s.consent.withdrawn;
  return s;
}
const row = (scope, x = {}) => ({ provider: 'claude', scope, version: 1, at: '2026-12-26T00:00:00.000Z', ...x });

test('거둔 것만 막고, 기록이 없는 것(이 Mac 에서만 일함·옛 서버)은 그대로 보냄', async () => {
  const m = mac({ reply: () => ({ grants: [], revoked: [row('ask'), row('private', { roomId: null })] }) });
  assert.deepEqual((await m.off(workGrants('claude'))).map((g) => g.scope), ['private']);
  assert.deepEqual(await m.off(workGrants('codex')), []);
  assert.deepEqual(await m.off(workGrants('claude', { roomId: 3 })), []);
  const old = mac({ reply: () => ({ grants: [] }) });
  assert.deepEqual(await old.off(workGrants('claude', { images: true, files: true })), []);
});

test('막 연결됐거나 옛 서버인데 답이 늦어도, 한 번 보낼 때 여러 자리에서 기다린 시간은 모두 합쳐 정한 만큼만', () => onFakeTime(async () => {
  const wait = async (fn) => { const at = Date.now(); await fn(); return Date.now() - at; };
  const slow = (tells) => mac({ waitMs: 200, reply: () => new Promise((ok) => { setTimeout(ok, 5000, { grants: [], revoked: [], tells }).unref(); }) });
  for (const m of [slow(true), slow(false)]) {
    const all = await wait(async () => { await m.off(workGrants('claude'), { pressed: true }); for (let i = 0; i < 3; i++) await m.off(workGrants('claude')); });
    assert.ok(all >= 200 && all <= 215, `${all}ms`);
    assert.ok(await wait(() => m.off(workGrants('claude'), { pressed: true })) >= 200, '다시 누르면 처음부터');
    m.now += 60e3;
    assert.ok(await wait(() => m.off(workGrants('claude'))) >= 200, '한참 뒤 스스로 이어 가는 차례');
  }
  // 두 번 읽어 답을 받아도(거둔 것으로 보여 한 번 더 읽음) 합쳐서 셈
  const m = mac({ waitMs: 200, reply: async () => { m.now += 150; return { grants: [], revoked: [row('private', { roomId: null })] }; } });
  await m.off(workGrants('claude'), { pressed: true });
  m.reply = () => new Promise(() => {});
  m.now += 3000;
  assert.ok(await wait(() => m.off(workGrants('claude'))) <= 5, '이미 다 기다림');
}));

test('기다린 시간은 보내는 채널마다 따로 세고, 바뀌었다는 알림이 오면 처음부터 새 답을 기다림', () => onFakeTime(async () => {
  const wait = async (fn) => { const at = Date.now(); await fn(); return Date.now() - at; };
  const one = workGrants('claude', { roomId: 1 }), two = workGrants('claude', { roomId: 2 });
  const m = mac({ waitMs: 200, reply: () => new Promise(() => {}) });
  await m.off(one, { where: 1 });
  assert.ok(await wait(() => m.off(one, { where: 1 })) <= 5, '같은 보내기는 이미 다 기다림');
  assert.ok(await wait(() => m.off(two, { where: 2 })) >= 200, '다른 채널은 따로');
  const revoked = [row('workspace', { roomId: 2 })];
  const answer = (ms) => () => new Promise((ok) => { setTimeout(ok, ms, { grants: [], revoked, tells: true }); });
  m.reply = answer(50);
  m.consent.refresh();
  assert.equal((await m.off(two, { where: 2 })).length, 1, '다 기다린 채널도 새로 거뒀다는 알림 뒤에는 기다림');
  // 기다리는 사이에 알림이 오면 기다림이 끝나도 옛 상태로 보내지 않음
  const n = mac({ waitMs: 200, reply: () => new Promise(() => {}) });
  const first = n.off(two, { where: 2 });
  await new Promise((r) => { setTimeout(r, 120); });
  n.reply = answer(150);
  n.consent.refresh();
  assert.equal((await first).length, 1);
}));

test('바뀌었다는 알림이 이어지면 한 번 보낼 때 모두 합쳐 정한 만큼만 기다리고, 그때도 읽지 못했으면 보내지 않음', () => onFakeTime(async () => {
  const wait = async (fn) => { const at = Date.now(); const off = await fn(); return [Date.now() - at, off.length]; };
  const one = workGrants('claude', { roomId: 1 });
  const m = mac({ waitMs: 100, newsMs: 350, reply: () => new Promise(() => {}) });
  let news;
  const tell = () => { m.consent.refresh(); news = setTimeout(tell, 40); };
  news = setTimeout(tell, 40);
  const [ms, off] = await wait(() => Promise.race([m.off(one, { where: 1, pressed: true }), new Promise((r) => { setTimeout(r, 1500, []); })]));
  assert.ok(ms >= 350 && ms <= 365, `${ms}ms`);
  assert.equal(off, 1, '거뒀는지 모르는 채 보내지 않음');
  const [again, still] = await wait(() => m.off(one, { where: 1 }));
  assert.ok(again <= 5, `같은 보내기의 다음 자리는 더 기다리지 않음 ${again}ms`);
  assert.equal(still, 1);
  // 알림이 그치고 답을 읽으면 바로 보냄
  clearTimeout(news);
  m.reply = () => ({ grants: [], revoked: [], tells: true });
  m.consent.refresh();
  await new Promise((r) => { setTimeout(r, 10); });
  assert.equal((await m.off(one, { where: 1 })).length, 0);
  // 끊겼거나 알림 없이 답만 늦으면 지금처럼 마지막으로 안 상태를 따름
  m.reply = () => new Promise(() => {});
  m.consent.refresh();
  assert.equal((await m.off(one, { where: 1, pressed: true })).length, 0, '늦기만 함');
  m.online = false;
  assert.equal((await m.off(one, { where: 1 })).length, 0, '끊김');
}));

test('붙인 그림·파일과 다듬기는 따로, 워크스페이스 전체를 거뒀으면 그 채널 모두', async () => {
  const m = mac({ reply: () => ({ grants: [], revoked: [row('images', { roomId: null }), row('rewrite', { roomId: null }), row('workspace', { spaceId: 2, roomIds: [3, 4] })] }) });
  assert.deepEqual(await m.off(workGrants('claude')), []);
  assert.deepEqual((await m.off(workGrants('claude', { images: true, files: true }))).map((g) => g.scope), ['images']);
  assert.deepEqual((await m.off(workGrants('claude', { rewrite: true }))).map((g) => g.scope), ['rewrite']);
  assert.equal((await m.off(workGrants('claude', { roomId: 4 }))).length, 1);
  assert.equal((await m.off(workGrants('claude', { roomId: 5 }))).length, 0);
});

test('서비스 봇: 거둔 곳의 일만 막고, 채널 없이 도는 일은 서버가 거둔 것으로 적었을 때만 막음', async () => {
  const service = (roomId) => [{ provider: 'claude', scope: 'service', roomId, version: 1 }];
  let grants = [service(5)[0]];
  const revoked = [row('service', { spaceId: 2, roomIds: [3] })];
  const m = mac({ reply: () => ({ grants, revoked }) });
  assert.deepEqual([(await m.off(service(3))).length, (await m.off(service(5))).length, (await m.off(service(null))).length], [1, 0, 0]);
  grants = [];
  m.now += 60e3;
  assert.equal((await m.off(service(null))).length, 0, '채널을 나가 허용이 없어진 것은 거둔 것이 아님');
  revoked.push(row('service', { roomId: null }));
  m.now += 60e3;
  assert.deepEqual([(await m.off(service(null))).length, (await m.off([{ ...service(null)[0], provider: 'codex' }])).length, (await m.off(service(5))).length], [1, 0, 0]);
  grants = service(null);
  m.now += 60e3;
  assert.equal((await m.off(service(null))).length, 0, '다시 허용함');
});

test('모든 곳에서 거둔 봇: 사람이 부르는 일만 막고, 지금 허용한 채널은 빼며, 모르는 옛 앱의 견주기에는 걸리지 않음', async () => {
  const bot = (roomId, scope = 'service', provider = 'claude') => [{ provider, scope, roomId, version: 1 }];
  let grants = [...bot(5), { provider: 'claude', scope: 'service', version: 1, spaceId: 2, roomIds: [6, 7] }];
  const m = mac({ reply: () => ({ grants, everywhere: [{ provider: 'claude', scope: 'service', version: 1 }] }) });
  const off = async (g, called = true) => (await m.off(g, { called })).length;
  assert.deepEqual([await off(bot(3)), await off(bot(5)), await off(bot(7)), await off(bot(null)), await off(bot(3, 'bot')), await off(bot(3, 'service', 'codex'))], [1, 0, 0, 0, 0, 0]);
  assert.equal(await off(bot(3), false), 0, '스스로 시작한 일은 그 채널의 허용으로만 봄');
  m.online = false; // 끊긴 동안에도 마지막으로 안 채널들로 가려요
  assert.deepEqual([await off(bot(3)), await off(bot(7))], [1, 0]);
  m.online = true;
  grants = bot(3);
  m.now += 60e3;
  assert.deepEqual([await off(bot(3)), await off(bot(5))], [0, 1], '다시 허용한 채널만 풀림');
});

test('다시 허용하면 바로 보내고, 확인하지 못하면 마지막으로 안 상태를 따르며, 계정이 바뀌면 반영하지 않음', async () => {
  let rows = [row('private', { roomId: null })];
  const m = mac({ reply: () => ({ grants: [], revoked: rows }) });
  assert.equal((await m.off(workGrants('claude'))).length, 1);
  m.online = false;
  const before = m.calls;
  assert.equal((await m.off(workGrants('claude'))).length, 1);
  assert.equal(m.calls, before, '끊겨 있으면 기다리지 않음');
  m.online = true;
  m.reply = () => new Promise(() => {});
  assert.equal((await m.off(workGrants('claude'))).length, 1, '늦으면 마지막 상태');
  const n = mac({ reply: () => ({ grants: [], revoked: rows }) });
  await n.off(workGrants('claude'));
  rows = [];
  assert.equal((await n.off(workGrants('claude'))).length, 0, '방금 다시 허용함');
  n.reply = () => { n.user = '2:8'; return { grants: [], revoked: [row('private', { roomId: null })] }; };
  n.now = 1e6;
  await n.off(workGrants('claude'));
  assert.deepEqual(n.prefs.aiOff, [], '다른 계정의 답');
});

test('알리지 않는 옛 서버: 보낼 때마다 읽되, 한 번 보낼 때 여러 자리가 같은 답을 함께 씀', async () => {
  const m = mac({ reply: () => ({ grants: [] }) });
  await Promise.all([m.off(workGrants('claude')), m.off(workGrants('claude'))]);
  await m.off(workGrants('claude'));
  assert.equal(m.calls, 1);
  m.now = 5000;
  await m.off(workGrants('claude'));
  assert.equal(m.calls, 2);
  assert.deepEqual(m.read, [], '도는 일도 지금처럼 다음 보내기에서');
});

const tick = async (n = 20) => { for (let i = 0; i < n; i++) await null; };

test('알려 주는 서버: 연결된 동안은 답을 기다리지 않고 바로 보내며, 막 연결됐거나 바뀌어 아직 읽지 못했을 때만 기다림', async () => {
  let rows = [];
  const m = mac({ reply: () => ({ grants: [], revoked: rows, tells: true }) });
  const answer = m.reply;
  let gate = Promise.withResolvers();
  m.reply = async () => { await gate.promise; return answer(); };
  m.consent.refresh(); // 연결됨
  let sent = null;
  const first = m.off(workGrants('claude')).then((off) => { sent = off; });
  await tick();
  assert.equal(sent, null, '아직 읽지 못함');
  gate.resolve();
  await first;
  assert.deepEqual([sent, m.calls], [[], 1]);
  m.reply = () => new Promise(() => {}); // 서버의 답이 멈춤
  m.now = 1e9;
  sent = null;
  void m.off(workGrants('claude', { images: true })).then((off) => { sent = off; });
  await tick(5);
  assert.deepEqual([sent, m.calls], [[], 1], '묻지 않고 바로');
  rows = [row('private', { roomId: null })];
  gate = Promise.withResolvers();
  m.reply = async () => { await gate.promise; return answer(); };
  m.consent.refresh(); // 바뀌었다고 알림
  sent = null;
  const after = m.off(workGrants('claude')).then((off) => { sent = off.map((g) => g.scope); });
  gate.resolve();
  await after;
  assert.deepEqual([sent, m.read], [['private'], [[], ['private'], ['private']]], '거둔 것으로 보이면 한 번 더 읽음');
});

test('먼저 읽기 시작한 답이 늦게 와도 나중 것을 덮지 않고, 읽지 못하면 연결된 동안 다시 읽음', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const gates = [];
  const m = mac({ reply: () => { const g = Promise.withResolvers(); gates.push(g); return g.promise; } });
  const ok = (...revoked) => ({ grants: [], revoked, tells: true });
  m.consent.refresh();
  m.consent.refresh();
  gates[1].resolve(ok(row('private', { roomId: null }), { provider: 'claude', scope: 'ask', at: 'x' }));
  await tick();
  gates[0].resolve(ok());
  await tick();
  assert.deepEqual([m.read, m.prefs.aiOff.map((g) => g.scope)], [[['private', 'ask']], ['private']]);
  m.consent.refresh();
  for (const ms of [3000, 6000]) {
    gates.at(-1).reject(new Error('ECONNRESET'));
    await tick();
    const n = m.calls;
    t.mock.timers.tick(ms - 1);
    assert.equal(m.calls, n);
    t.mock.timers.tick(1);
    assert.equal(m.calls, n + 1);
  }
  gates.at(-1).reject(new Error('ECONNRESET'));
  await tick();
  m.user = '2:8'; // 계정이 바뀜
  const n = m.calls;
  t.mock.timers.tick(60e3);
  assert.equal(m.calls, n);
});

test('화면: 거둔 보내기는 지금 있는 동의 창으로 묻고, 허용하면 같은 요청을 다시, 아니면 조용히 그만둠', async () => {
  assert.equal(await allowSend([1]), false, '묻는 화면이 없음');
  const off = onSendConsent(async (g) => g.length === 1);
  assert.equal(await allowSend([1]), true);
  off();
  assert.equal(await allowSend([1]), false);
  const wrap = /window\.room = Object\.fromEntries\(([\s\S]*?)\n\}\]\)\);/.exec(src('../src/main.jsx'))[0];
  const calls = [];
  const window = { roomBridge: { soloChat: async (...a) => { calls.push(a); return calls.length === 1 ? { ok: false, error: { code: 'consent_off', message: 'x', grants: [1] } } : { ok: true, data: 'sent' }; } } };
  const run = (allow) => { calls.length = 0; new Function('window', 'allowSend', 'tNow', 'senderNow', wrap)(window, async () => allow, { has: () => false }, () => null); return window.room.soloChat('k', 'hi'); };
  assert.equal(await run(true), 'sent');
  assert.deepEqual(calls, [['k', 'hi'], ['k', 'hi']]);
  await assert.rejects(run(false), { code: 'cancelled' });
  assert.equal(calls.length, 1);
});

function start(runner, runners = {}) {
  const home = mkdtempSync(join(tmpdir(), 'ohabout-consent-'));
  const work = join(home, 'work', 'shop');
  mkdirSync(work, { recursive: true });
  const store = new SoloStore(join(home, 'solo-meta'));
  store.setScope('http://test.local', 1);
  const api = { listClaude: async () => [], claudeInfo: async () => null, claudeMessages: async () => [], listCodex: async () => [], codexThread: async () => null, codexTurns: async () => ({ turns: [], cursor: null }) };
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: 1, name: '윤시험', ai: 'claude' }], flow: false, title: '주문 취소 개선' });
  const disk = fakeDisk({});
  const orch = new Orchestrator({ connection: server.connect({ id: 1, name: '윤시험', email: 'me@test.local' }), askApproval: async () => 'deny', deviceId: 'd1', liveDelay: 5, deps: { store: disk.store, logs: disk.logs, runners: { claude: runner, codex: runner, ...runners }, sessionApi: { claudeTitle: async () => '', claudeRename: async () => {}, codexName: async () => {} }, solo: { store, api, home, confirm: async () => ({ ok: true }), roomTitle: () => '' } } });
  const logs = [];
  orch.on('log', (scope, e) => logs.push({ scope, ...e }));
  orch.on('error', () => {});
  orch.setUser({ id: 1, name: '윤시험', email: 'me@test.local' });
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true } });
  const off = new Set();
  orch.consentOff = async (grants) => grants.filter((g) => off.has(g.scope));
  const solo = async (ai, text) => { const key = await orch.solo.create(ai, work); return { key, done: orch.solo.chat(await orch.solo.prepare(key), text) }; };
  return { orch, logs, off, solo };
}

test('그림만 거뒀으면 도는 일은 끝까지 가고, 기다리던 지시는 보내지 않은 채 줄에 남으며, [보내기]는 붙인 것까지 봄', async () => {
  const calls = []; const end = Promise.withResolvers();
  const { orch, off } = start(async (args) => { calls.push(args.prompt); if (calls.length === 1) await end.promise; return { text: '답', sessionId: 'S1', blocked: [] }; });
  const first = orch.chat(1, '하던 일');
  await until(() => calls.length === 1, '일하는 중');
  const waiting = orch.chat(1, '그림을 봐 줘', { dir: '/tmp', batch: 'b', saved: [{ name: '화면.png', file: '01.png', size: 1, mime: 'image/png', image: true }] });
  off.add('images');
  orch.withdraw({ grants: [], off: [{ provider: 'claude', scope: 'images', roomId: null, version: 1 }] });
  assert.equal(orch.jobs.get(1).signal.aborted, false);
  end.resolve();
  await first;
  await until(() => orch.live.queue(1)[0]?.held, '보내지 않고 남음');
  assert.equal(calls.length, 1);
  const [item] = orch.waiting.get(1);
  assert.deepEqual(orch.sends(1, item).map((g) => [g.scope, g.roomId]), [['workspace', 1], ['images', null]]);
  off.clear(); // 동의 창에서 다시 허용함
  orch.queueAction(1, item.id, 'send');
  await waiting;
  assert.equal(calls.length, 2);
});

test('보내기 직전에도 봄: 거둔 채널 작업·이어 넣기·다듬기는 실행부에 닿지 않고, 스스로 이어진 차례는 세션을 닫음', async () => {
  const calls = [];
  const { orch, off } = start(async (args) => { calls.push(args.prompt); return { text: '답', sessionId: 'S1', blocked: [] }; });
  off.add('workspace');
  await assert.rejects(orch.checkConsent('claude', { roomId: 1 }), { code: 'consent_off', friendly: true });
  await assert.rejects(orch.runAi(1, '부탁', { mode: 'chat' }), /철회해서 멈췄어요/);
  await orch.checkConsent('claude', { roomId: 1, rewrite: true });
  off.add('rewrite');
  await assert.rejects(orch.checkConsent('claude', { roomId: 1, rewrite: true }), { code: 'consent_off' });
  const closed = [];
  orch.claudeLive = { stopRepeats: (k) => closed.push(['stop', k]), close: (k) => closed.push(['close', k]) };
  await assert.rejects(orch.checkOwnTurn(1, 'claude', { roomId: 1 }), { code: 'consent_off' });
  assert.deepEqual(closed, [['stop', 1], ['close', 1]]);
  assert.deepEqual(calls, []);
});

// 멈출 때까지 일하는 실행부. 사람이 멈춘 것과 같은 까닭으로 멈추는지 봐요
function busy() {
  const runs = [];
  const run = (args) => new Promise((ok, no) => {
    const x = { args, stopped: '' };
    runs.push(x);
    args.signal.addEventListener('abort', () => { x.stopped = String(args.signal.reason); no(Object.assign(new Error('aborted'), { code: 'aborted' })); }, { once: true });
    x.end = () => ok({ text: '답', sessionId: 'S1', threadId: 'T1', blocked: [] });
  });
  return { runs, run };
}
const g = (provider, scope, roomId = null) => ({ provider, scope, roomId, version: 1 });

test('거두면 거기에 걸리는 도는 일만 사람이 멈춘 것처럼 멈추고 까닭을 적음: 채널·에이전트 작업·곁질문·다듬기', async () => {
  const { runs, run } = busy(), codex = busy();
  const { orch, logs, solo } = start(run, { claudeSide: run, codex: codex.run });
  const room = orch.chat(1, '하던 일');
  await until(() => runs.length === 1, '채널 작업');
  const mine = await solo('claude', '내 작업');
  const other = await solo('codex', '다른 에이전트');
  await until(() => runs.length === 2 && codex.runs.length === 1, '셋이 돎');
  const asked = orch.side(1, '곁질문', async () => ({ ai: 'claude', cwd: tmpdir() })).then(() => '', (e) => e.code);
  const asked2 = orch.side(mine.key, '곁질문', async () => ({ ai: 'claude', cwd: tmpdir() })).then(() => '', (e) => e.code);
  await until(() => runs.length === 4, '곁질문도');
  const state = () => [...runs, ...codex.runs].map((x) => x.stopped && 'stopped');
  const stop = (...off) => orch.withdraw({ grants: [], off });

  stop(g('claude', 'images'), g('claude', 'files'), g('claude', 'rewrite'), g('codex', 'workspace', 1), g('claude', 'workspace', 2));
  assert.deepEqual(state(), ['', '', '', '', ''], '걸리지 않는 것은 그대로');
  stop(g('claude', 'private'));
  assert.deepEqual([await asked2, runs[1].stopped], ['cancelled', 'user']);
  await mine.done;
  assert.deepEqual(state(), ['', 'stopped', '', 'stopped', '']);
  stop({ provider: 'claude', scope: 'workspace', version: 1, spaceId: 9, roomIds: [1, 5] });
  assert.deepEqual([await asked, runs[0].stopped], ['cancelled', 'user']);
  await room;
  const said = (scope) => logs.filter((e) => e.scope === scope && e.type === 'error').map((e) => [e.stopped, e.text]);
  for (const scope of [1, mine.key]) assert.deepEqual(said(scope), [[true, '에이전트에 보내는 자료 허용을 철회해서 멈췄어요.']]);
  codex.runs[0].end();
  await other.done;
  assert.deepEqual([said(other.key), logs.some((e) => e.scope === other.key && e.type === 'ai')], [[], true]);
  assert.equal(orch.sending.size, 0);

  const polish = orch.rewrite(1, '안녕하세요', 'polite').then(() => '', (e) => e.message);
  await until(() => runs.length === 5, '다듬는 중');
  stop(g('claude', 'workspace', 1), g('claude', 'private'));
  assert.equal(runs[4].stopped, '');
  stop(g('claude', 'rewrite'));
  assert.match(await polish, /멈/);
  assert.equal(runs[4].stopped, 'user');
});

test('도는 흐름 작업은 흐름을 멈추고, 열어 둔 세션은 도는 차례가 끝난 뒤에 닫으며, 그사이 다시 허용했으면 둠', async () => {
  const { runs, run } = busy();
  const { orch } = start(run);
  const open = new Set([1, 2]), closed = [];
  Object.assign(orch.claudeLive, { openScopes: () => [...open], stopRepeats: (k) => closed.push(['stop', k]), close: (k) => { closed.push(['close', k]); open.delete(k); } });
  orch.runners.acpOpen = () => [['room:3', 'cursor'], ['room:4', 'kiro']];
  orch.runners.acpClose = (k) => closed.push(['acp', k]);
  orch.flow.active.set(1, { started: true });
  orch.flow.halt = (roomId) => { closed.push(['halt', roomId]); return orch.abortJob(roomId); };
  const work = orch.chat(1, '하던 일');
  await until(() => runs.length === 1);
  orch.withdraw({ grants: [], off: [g('claude', 'workspace', 1), g('claude', 'workspace', 2), g('cursor', 'workspace', 3)] });
  assert.deepEqual(closed, [['halt', 1], ['stop', 2], ['close', 2], ['acp', 'room:2'], ['stop', 3], ['close', 3], ['acp', 'room:3']]);
  await work;
  await until(() => closed.some(([what, k]) => what === 'close' && k === 1), '차례가 끝난 뒤');
  orch.flow.active.clear();
  open.add(1);
  closed.length = 0;
  const next = orch.chat(1, '다음 일');
  await until(() => runs.length === 2);
  orch.withdraw({ grants: [], off: [g('claude', 'workspace', 1)] });
  orch.withdraw({ grants: [], off: [] });
  await next;
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(closed, []);
});

test('답이 끝난 뒤에도 돌던 일(백그라운드 작업·되풀이)이 철회로 끊기면 까닭 한 줄을 남기고, 쉬기만 하던 세션은 조용히 닫음', async () => {
  const { orch, logs, solo } = start(async () => ({ text: '답', sessionId: 'S1', threadId: 'T1', blocked: [] }));
  const mine = await solo('claude', '내 작업');
  await mine.done;
  const open = new Set([1, 2, 5, mine.key]);
  Object.assign(orch.claudeLive, { openScopes: () => [...open], tasks: (k) => (k === 1 ? [{ id: 't' }] : []), repeats: (k) => (k === mine.key ? 1 : 0), stopRepeats() {}, close: (k) => open.delete(k) });
  orch.runners.acpOpen = () => [['room:3', 'cursor', true], ['room:4', 'cursor', false]];
  orch.runners.acpClose = () => {};
  logs.length = 0;
  orch.withdraw({ grants: [], off: [g('claude', 'workspace', 1), g('claude', 'workspace', 2), g('claude', 'private'), g('cursor', 'workspace', 3), g('cursor', 'workspace', 4)] });
  assert.deepEqual([...open], [5]);
  assert.deepEqual(logs.map((e) => [e.scope, e.type, e.stopped, e.text]), [1, mine.key, 3].map((k) => [k, 'error', true, '에이전트에 보내는 자료 허용을 철회해서 멈췄어요.']));
});

test('보내기를 누르면 서버의 답이 멈춰 있어도 내 말과 실행이 바로 시작됨', async () => {
  const { runs, run } = busy();
  const { orch, logs } = start(run);
  const m = mac({ reply: () => ({ grants: [], tells: true }) });
  m.consent.refresh();
  await m.off(workGrants('claude'));
  m.reply = () => new Promise(() => {});
  orch.consentOff = m.off;
  const work = orch.chat(1, '바로 보여 줘');
  await until(() => logs.some((e) => e.type === 'me' && e.text === '바로 보여 줘') && runs.length === 1);
  assert.equal(m.calls, 1);
  runs[0].end();
  await work;
});

test('요약과 게임 심판은 봇·게임의 허용이 없어지면 멈춤', async () => {
  const { runs, run } = busy();
  const { orch } = start(run);
  const api = orch.conn.api.bind(orch.conn);
  const posts = [];
  orch.conn.api = async (m, p, b) => {
    if (m !== 'GET') posts.push(p);
    if (p.endsWith('/job')) return { job: { id: 4, task: 'judge_word', input: { word: '기차', first: false, startsWith: ['기'], history: [], rules: '명사' } }, ai: 'claude', gameAuthors: [1] };
    if (p.includes('/ai-consents?')) return { gameAuthors: [1], callers: [1], authors: [1] };
    if (p.startsWith('/api/rooms/1?after=')) return { messages: [{ id: 2, kind: 'chat', authorId: 1, authorName: '윤시험', body: '점심 정해요', createdAt: new Date().toISOString() }], hasNewer: false };
    if (p.endsWith('/messages/2')) return { message: { id: 2 } };
    return p.includes('/games/') ? { ok: true } : api(m, p, b);
  };
  orch.gameJob(1, { gameId: 2, jobId: 4 });
  await until(() => runs.length === 1, '심판');
  await orch.summarize(1, 0);
  await until(() => runs.length === 2, '요약');
  orch.withdraw({ grants: ['game', 'bot', 'context'].map((scope) => g('claude', scope, 1)), off: [g('claude', 'workspace', 1), g('claude', 'private')] });
  assert.deepEqual(runs.map((x) => x.stopped), ['', '']);
  orch.withdraw({ grants: [g('claude', 'bot', 1)], off: [] });
  assert.deepEqual(runs.map((x) => x.stopped), ['consent', 'user']);
  await until(() => orch.sending.size === 0);
  assert.ok(!posts.some((p) => /\/judge$/.test(p)));
});

test('연결을 끊으면 그 플랫폼의 일만 멈추고, 봇 답은 거절이 아니라 실패로 닫힘', async () => {
  const claude = busy(), codex = busy();
  const { orch } = start(claude.run, { codex: codex.run }); // 봇은 codex, 작업 공간은 claude
  orch.workspaceDefault = () => 'claude';
  orch.roomAi.set(1, 'codex');
  orch.mentionReady = new Set(['codex']);
  const api = orch.conn.api.bind(orch.conn), ends = [];
  orch.conn.api = async (m, p, b) => {
    if (p.endsWith('/ai-mention-claim')) { if (b.failed || b.dismiss || b.release) ends.push(b.failed ? '실패' : b.dismiss ? '거절' : '놓음'); return { ok: true, revision: 1 }; }
    if (p.includes('/ai-consents?')) return { authors: [1, 2], callers: [1, 2] };
    if (p.endsWith('/messages/11')) return { message: { id: 11, roomId: 1, kind: 'chat', authorId: 2, authorName: '박동료', bodyRev: 1, body: '@윤시험님의 봇 맛집 알려 줘', meta: { aiMentions: [1] } } };
    const r = await api(m, p, b);
    return m === 'GET' && p === '/api/rooms/1' ? { ...r, me: { ...r.me, ai: 'codex' } } : r;
  };
  const answer = orch.answerMention(1, 11);
  await until(() => codex.runs.length === 1, '봇이 답하는 중');
  const later = orch.chat(1, '하던 일을 이어서').catch(() => {});
  await until(() => orch.waiting.get(1)?.length === 1, '내 요청은 줄에 섬');
  orch.disconnectPlatform('claude');
  assert.deepEqual([codex.runs[0].stopped, orch.waiting.get(1)[0].held], ['', true], '작업 공간의 플랫폼만 끊음');
  orch.disconnectPlatform('codex');
  await answer;
  assert.deepEqual([codex.runs[0].stopped !== '', ends], [true, ['실패']]);
  orch.queueAction(1, orch.waiting.get(1)[0].id, 'send');
  await until(() => claude.runs.length === 1, '작업 공간의 일');
  orch.disconnectPlatform('codex');
  assert.equal(claude.runs[0].stopped, '', '봇의 플랫폼만 끊음');
  orch.disconnectPlatform('claude');
  await later;
  assert.equal(claude.runs[0].stopped, 'user');
});

// 봇(bot)과 작업 공간(기본 플랫폼 def)의 플랫폼을 바꿔 가며 보는 채널. 긴 일은 조사처럼 작업 공간의 플랫폼으로 돌아요
function platforms({ def, bot }) {
  const claude = busy(), codex = busy(), ends = [];
  const s = start(claude.run, { codex: codex.run });
  const { orch } = s;
  const now = { def, bot, callers: [1, 2] };
  orch.setUser({ id: 1, name: '윤시험', email: 'me@test.local', features: { agentFlag: true } });
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true } });
  orch.workspaceDefault = () => now.def;
  orch.roomAi.set(1, bot);
  orch.mentionReady = new Set(['claude', 'codex']);
  const api = orch.conn.api.bind(orch.conn);
  orch.conn.api = async (m, p, b) => {
    if (p.endsWith('/ai-mention-claim')) { if (b.failed || b.dismiss || b.release) ends.push(b.failed ? '실패' : b.dismiss ? '거절' : '놓음'); return { ok: true, revision: 1 }; }
    if (p.includes('/ai-consents?')) return { authors: [1, 2], callers: now.callers };
    if (p.endsWith('/messages/11')) return { message: { id: 11, roomId: 1, kind: 'chat', authorId: 2, authorName: '박동료', bodyRev: 1, body: '@윤시험님의 봇 맛집 알려 줘', meta: { aiMentions: [1] } } };
    const r = await api(m, p, b);
    return m === 'GET' && /^\/api\/rooms\/1(\?|$)/.test(p) && r?.me ? { ...r, me: { ...r.me, ai: now.bot } } : r;
  };
  const setBot = (ai) => { now.bot = ai; orch.roomAi.set(1, ai); };
  const long = () => orch.enqueue(1, '조사', (signal) => orch.runAi(1, '질문', { mode: 'question', signal, streamId: 'q1' }), { long: true, propagate: true }).catch(() => {});
  return { ...s, claude, codex, ends, now, setBot, long };
}

test('연결 끊기는 지금 설정이 아니라 실제로 도는 플랫폼을 봄: 기본 플랫폼을 먼저 비워도, 답하는 사이 봇의 플랫폼을 바꿔도', async () => {
  const h = platforms({ def: 'claude', bot: 'codex' });
  const job = h.long();
  await until(() => h.claude.runs.length === 1, '조사 시작');
  h.now.def = 'none'; // main.mjs 가 연결을 끊으며 기본 플랫폼을 먼저 비움
  h.orch.disconnectPlatform('codex');
  assert.equal(h.claude.runs[0].stopped, '');
  h.orch.disconnectPlatform('claude', { wasDefault: true });
  await job;
  assert.equal(h.claude.runs[0].stopped, 'user');
  for (const [cut, stopped] of [['codex', false], ['claude', true]]) {
    const b = platforms({ def: 'none', bot: 'claude' });
    const answer = b.orch.answerMention(1, 11);
    await until(() => b.claude.runs.length === 1, '봇이 답하는 중');
    b.setBot('codex');
    b.orch.disconnectPlatform(cut);
    assert.equal(b.claude.runs[0].stopped !== '', stopped, `${cut} 끊음`);
    b.claude.runs[0].end();
    await answer;
    assert.equal(b.ends.includes('실패'), stopped, `${cut} 끊음`);
  }
});

test('긴 일 뒤에 줄 선 봇 답: 봇 플랫폼을 끊거나 부르기의 허용을 거두면 바로 실패로 닫히고, 내 글만 거두면 그 글을 빼고 다시 답하려고 놓아요. 긴 일은 계속', async () => {
  const off = (o) => o.withdraw({ grants: [], off: [] });
  for (const [name, how, callers, end] of [['끊음', (o) => o.disconnectPlatform('codex'), [1, 2], '실패'], ['부르기를 거둠', off, [1], '실패'], ['내 글만 거둠', off, [1, 2], '놓음']]) {
    const h = platforms({ def: 'claude', bot: 'codex' });
    const job = h.long();
    await until(() => h.claude.runs.length === 1, '긴 일');
    const answer = h.orch.answerMention(1, 11);
    await until(() => h.orch.waiting.get(1)?.length === 1, '봇 답이 줄에 섬');
    h.now.callers = callers;
    how(h.orch);
    await until(() => h.ends.length > 0, '긴 일을 기다리지 않고 닫힘');
    await answer;
    assert.deepEqual([h.ends, h.claude.runs[0].stopped, h.codex.runs.length, h.orch.waiting.get(1)?.length || 0], [[end], '', 0, 0], name);
    assert.equal(!!h.orch.mentionRerun?.size, end === '놓음', name);
    h.claude.runs[0].end();
    await job;
    assert.equal(h.orch.sending.size, 0);
  }
});

test('봇의 다시 쓰기·방향 [이 줄 고치기]·세션 이름 짓기도 연결을 끊거나 허용을 거두면 바로 멈춤', async () => {
  const stops = [['끊음', (o) => o.disconnectPlatform('claude', { wasDefault: true })], ['거둠', (o) => o.withdraw({ grants: [], off: [g('claude', 'workspace', 1), g('claude', 'bot', 1)] })]];
  for (const [name, stop] of stops) {
    const relay = platforms({ def: 'claude', bot: 'claude' });
    const snap = await relay.orch.conn.api('GET', '/api/rooms/1');
    const written = relay.orch.relayToChannel(1, { body: '시안 두 장을 만들었어요.', items: [{ n: 1, to: '박동료', text: '한 장 고르기', must: true }], kind: 'done', snap });
    await until(() => relay.claude.runs.length === 1, '다시 쓰는 중');
    stop(relay.orch);
    assert.notEqual(relay.claude.runs[0].stopped, '', `다시 쓰기 ${name}`);
    assert.notEqual((await written).by, 'bot');
    assert.equal(relay.orch.sending.size, 0);

    const line = platforms({ def: 'claude', bot: 'claude' });
    line.orch.flow.localWorkspace = () => ({}); // 작업 공간을 연 채널
    const revised = line.orch.flow.reviseDirection(1, { stageId: 's', instruction: '더 짧게' });
    const failed = assert.rejects(revised, (e) => e.friendly && e.code === 'stopped', `방향 고치기 ${name}`);
    await until(() => line.claude.runs.length === 1, '방향을 고치는 중');
    stop(line.orch);
    assert.notEqual(line.claude.runs[0].stopped, '', `방향 고치기 ${name}`);
    await failed;
    assert.deepEqual([line.orch.sending.size, line.orch.flow.drafts.size], [0, 0]);
  }
  const s = platforms({ def: 'codex', bot: 'none' });
  const naming = s.orch.sessionStarted(1, 'codex', { threadId: 'T1', newThread: true }, { hint: '첫 요청' });
  await until(() => s.codex.runs.length === 1, '이름 짓는 중');
  s.orch.disconnectPlatform('codex', { wasDefault: true });
  assert.notEqual(s.codex.runs[0].stopped, '');
  await naming;
  assert.equal(s.orch.sending.size, 0);
});

test('묻기는 첫 안내를 다시 볼 에이전트의 것만 멈춤', async () => {
  const main = src('../electron/main.mjs');
  const body = /changed: \(now\) => (\{\n[\s\S]*?\n\}) \}\);/.exec(main)[1];
  const ask = (agent) => ({ agent, assist: true, ac: new AbortController() });
  const askRuns = new Map([[1, ask('claude')], [2, ask('codex')], [3, ask('cursor')]]);
  const seen = new Set(['claude', 'codex']); // cursor: 물은 뒤 기본 에이전트를 바꿔 안내 기록이 넘어감
  const got = [];
  new Function('now', 'orchestrator', 'svcRunner', 'askRuns', 'askNotice', body)({ grants: [1] }, { withdraw: (n) => got.push(n) }, { withdraw: (n) => got.push(n) }, askRuns, { seen: (id) => seen.has(id), sync: async () => { seen.delete('claude'); } });
  await tick();
  assert.deepEqual([got, [...askRuns.values()].map((x) => x.ac.signal.reason?.toString() || '')], [[{ grants: [1] }, [1]], ['consent', '', '']]);
});

test('Mac 화면의 보내기마다 확인을 거침', () => {
  const main = src('../electron/main.mjs');
  const sends = main.slice(main.indexOf('const SENDS = {'), main.indexOf('async function askConsent'));
  for (const name of ['ai:chat', 'ai:steer', 'ai:side', 'ai:retry', 'ai:queue', 'ai:limitAction', 'ai:rewrite', 'ai:reviewWorkspaceDecision', 'flow:start', 'flow:resume', 'flow:note', 'flow:plan', 'flow:answerPlan', 'flow:review', 'solo:chat', 'solo:steer', 'solo:side', 'solo:queue', 'solo:limitAction']) {
    assert.ok(sends.includes(`'${name}'`), name);
    assert.ok(main.includes(`handle('${name}'`), name);
  }
  assert.match(main, /await askConsent\(channel, args\);\n\s*mustBeSender\(channel, by\);[^\n]*\n\s*const \{ missed \} = kept;\n\s*const data = await \(sender \? fn/);
  // 연결되거나 바뀌었다고 하면 다시 읽고, 읽을 때마다 도는 일을 멈춤
  assert.match(main, /if \(\['hello', 'consents\.changed'\]\.includes\(raw\?\.type\)\) sendConsent\.refresh\(\);/);
  // 연결을 끊으면 채널·작업·서비스 봇·묻기를 모두 멈춤
  const cut = main.slice(main.indexOf("handle('ai:disconnectLocal'"), main.indexOf("handle('ai:disconnectLocal'") + 1500);
  for (const part of ["disconnectPlatform(id, { wasDefault: personal.defaultAi === id })", 'svcRunner.disconnect(id)', "run.ac.abort('disconnect')"]) assert.ok(cut.includes(part), part);
  assert.match(main, /try \{ orchestrator\.withdraw\(now\); \} catch [^\n]*\n\s*try \{ svcRunner\.withdraw\(now\.grants, now\.off\); \} catch/);
  assert.match(main, /svcRunner\.consentOff = consentOff;/);
});

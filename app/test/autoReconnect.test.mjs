// 스스로 다시 붙기와 스스로 다시 읽기(2026-12-23 소유자 결정 D-23): 끊김 띠에서 단추를 뺀 대신,
// 인터넷이 돌아오면·사람이 앱을 만지면 기다리지 않고 붙고, 붙어 있는데 읽기만 실패하면 두 번까지 스스로 다시 읽어요.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Connection } from '../core/connection.mjs';
import { connText, noteConn, reconnectIfDown, reportFail, resetFails, retryFails } from '../src/lib/appNotice.js';
import { onFakeTime } from './support/fakeTime.mjs';
import { until } from './support/until.mjs';

const awake = setInterval(() => {}, 1000); // 시간 제한 신호(AbortSignal.timeout)는 시험을 붙잡아 두지 않아서
after(() => clearInterval(awake));
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const busy = () => new Response('<html>Bad Gateway</html>', { status: 502 });
const soon = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** 붙어 있는 연결 하나. answers: 차례로 돌려줄 답(함수면 부름), random 0 이면 쉬는 시간이 절반(0.3초·0.75초). */
function live(answers, { connected = true } = {}) {
  const calls = [];
  const c = new Connection({ random: () => 0, fetch: async (url, init) => { calls.push({ method: init.method, at: Date.now() }); const a = answers.length > 1 ? answers.shift() : answers[0]; return a(init); } });
  c.configure({ serverUrl: 'http://127.0.0.1:1', token: 't' });
  c.connected = connected;
  return { c, calls };
}

test('읽기만 실패(서버 오류): 짧게 쉬었다가 두 번까지 스스로 다시 읽고, 되면 실패를 보이지 않음', async () => {
  const { c, calls } = live([busy, () => json({ error: { code: 'server_error', message: '오류' } }, 500), () => json({ ok: 1 })]);
  assert.deepEqual(await c.api('GET', '/api/rooms/1/messages'), { ok: 1 });
  assert.equal(calls.length, 3);
  assert.ok(calls[1].at - calls[0].at >= 280 && calls[2].at - calls[1].at >= 700, '바로 몰아치지 않고 쉬었다가');
});

test('읽기만 실패: 두 번 더 해도 안 되면 처음 까닭 그대로 실패를 돌려줌', async () => {
  const { c, calls } = live([busy]);
  await assert.rejects(c.api('GET', '/api/x'), (e) => e.code === 'server_busy');
  assert.equal(calls.length, 3);
});

test('다시 해도 같은 것(권한 없음·없는 자료·바깥 서비스의 답)은 바로 알림', async () => {
  for (const [status, code] of [[403, 'forbidden'], [404, 'not_found'], [401, 'unauthorized'], [429, 'too_fast'], [502, 'gl_projects_failed'], [507, 'storage_full']]) {
    const { c, calls } = live([() => json({ error: { code, message: '안 돼요' } }, status)]);
    await assert.rejects(c.api('GET', '/api/x'), (e) => e.code === code);
    assert.equal(calls.length, 1, String(status));
  }
});

test('보내기·만들기·지우기·승인은 스스로 다시 하지 않음', async () => {
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const { c, calls } = live([busy]);
    await assert.rejects(c.api(method, '/api/x', { a: 1 }));
    assert.equal(calls.length, 1, method);
  }
});

test('끊겨 있으면 스스로 다시 읽지 않음(다시 붙을 때 한 번에), 실시간 연결만 막힌 동안(limited)은 읽기가 되니 다시 읽음', async () => {
  const off = live([busy], { connected: false });
  await assert.rejects(off.c.api('GET', '/api/x'));
  assert.equal(off.calls.length, 1);
  const cut = live([() => { cut.c.connected = false; return busy(); }]);
  await assert.rejects(cut.c.api('GET', '/api/x'));
  assert.equal(cut.calls.length, 1, '읽는 사이 끊기면 그만둠');
  const limited = live([busy, () => json({ ok: 1 })], { connected: false });
  limited.c.state = { status: 'waiting', reason: 'limited', retryAt: 0 };
  assert.deepEqual(await limited.c.api('GET', '/api/x'), { ok: 1 });
});

test('시간 초과: 한 번만, 처음 시간의 절반까지 더 기다림. 화면이 그만둔 읽기는 다시 하지 않음', () => onFakeTime(async () => {
  const hang = (init) => new Promise((_, no) => { init.signal.addEventListener('abort', () => no(init.signal.reason), { once: true }); });
  const slow = live([hang]);
  const t0 = Date.now();
  await assert.rejects(slow.c.api('GET', '/api/x', undefined, { timeout: 1200 }), (e) => e.code === 'offline');
  assert.equal(slow.calls.length, 2);
  const all = Date.now() - t0;
  assert.ok(all >= 2100 && all <= 2120, `처음 1200 + 쉼 300 + 절반 600(${all}ms)`);
  const ac = new AbortController();
  const stop = live([busy]);
  const job = stop.c.api('GET', '/api/x', undefined, { signal: ac.signal });
  await until(() => stop.calls.length === 1);
  ac.abort();
  await assert.rejects(job);
  assert.equal(stop.calls.length, 1);
}));

test('첨부 받기도 읽기라 스스로 다시 받음', async () => {
  const { c, calls } = live([busy, () => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'x-message-id': '7' } })]);
  const got = await c.download('/api/files/1');
  assert.deepEqual([...got.bytes], [1, 2, 3]);
  assert.equal(calls.length, 2);
});

function sockets() {
  const list = [];
  class Fake extends EventTarget {
    constructor() { super(); this.readyState = 0; this.sent = []; list.push(this); setTimeout(() => { this.readyState = 1; this.dispatchEvent(new Event('open')); }, 1); }
    say(m) { this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(m) })); }
    send(data) { const m = JSON.parse(data); this.sent.push(m.type); if (m.type === 'auth') setTimeout(() => this.say({ type: 'hello' }), 1); if (m.type === 'ping' && this.answer) setTimeout(() => this.say({ type: 'pong' }), 1); }
    close() { this.closed = true; this.readyState = 3; }
  }
  return { list, Fake };
}
const health = () => json({ ok: true, product: 'ohabout', wsAuth: 'message', wsBeat: true });

test('인터넷이 돌아오면(online) 30초 간격을 기다리지 않고 바로 붙음, 멈춰 있던 시도는 버림', () => onFakeTime(async () => {
  const { list, Fake } = sockets();
  let net = false;
  let hanging = 0;
  const c = new Connection({ WebSocket: Fake, fetch: async () => { if (net) return health(); hanging += 1; return new Promise(() => {}); } });
  c.configure({ serverUrl: 'http://127.0.0.1:1', token: 't' });
  try {
    c.retry = 30; // 오래 못 붙어 간격이 약 30초까지 늘어난 때
    void c.connect(); // 인터넷이 없어 답이 오지 않는 시도
    await until(() => hanging === 1);
    net = true;
    c.triedAt -= 3000; // 시작한 지 3초가 넘은 시도만 버려요
    const t0 = Date.now();
    c.networkBack();
    await until(() => c.connected);
    assert.ok(Date.now() - t0 < 300, `${Date.now() - t0}ms`);
    assert.equal(list.length, 1);
    c.networkBack(); // 붙어 있으면 소켓을 바꾸지 않고 살아 있는지만 물음
    assert.equal(list.length, 1);
    assert.ok(list[0].sent.includes('ping'));
  } finally { c.disconnect(); }
}));

test('online 이 잇달아 와도 방금 새로 시작한 연결을 또 버리지 않고, 서버가 막은 동안(limited)은 기다림', async () => {
  let asks = 0;
  const c = new Connection({ fetch: async () => { asks += 1; return new Promise(() => {}); } });
  c.configure({ serverUrl: 'http://127.0.0.1:1', token: 't' });
  try {
    c.closedByUs = false;
    c.networkBack(); c.networkBack(); c.networkBack();
    assert.equal(asks, 1);
    c.networkBackAt = 0; c.triedAt = 0; c.limitedUntil = Date.now() + 60_000;
    c.networkBack();
    assert.equal(asks, 1);
  } finally { c.disconnect(); }
});

test('살아 있는지 확인: 답이 오면 그대로, 없으면 곧바로 새로 붙음', async () => {
  const { list, Fake } = sockets();
  const c = new Connection({ WebSocket: Fake, fetch: async () => health() });
  c.configure({ serverUrl: 'http://127.0.0.1:1', token: 't' });
  try {
    await c.connect();
    await until(() => c.connected);
    await soon(5);
    list[0].answer = true;
    c.checkAlive(40);
    await soon(80);
    assert.equal(list.length, 1);
    list[0].answer = false;
    c.checkAlive(40);
    await until(() => list.length === 2 && c.connected);
    assert.equal(list[0].closed, true);
  } finally { c.disconnect(); }
});

test('다시 붙은 뒤 여러 자리가 한꺼번에 몰리지 않음: 첫 자리는 바로, 나머지는 사이를 두고. 그사이 사라진 자리는 건너뜀', () => onFakeTime(async () => {
  resetFails();
  const at = {};
  const t0 = Date.now();
  for (const k of ['a', 'b', 'c']) reportFail(k, { spot: true, retry: () => { at[k] = Date.now() - t0; } });
  await retryFails(() => 0.5);
  assert.ok(at.a < 30 && at.b >= 140 && at.c >= at.b + 100, JSON.stringify(at));
  resetFails();
  const ran = [];
  reportFail('a', { spot: true, retry: () => ran.push('a') });
  reportFail('b', { spot: true, retry: () => ran.push('b') });
  const job = retryFails(() => 0);
  resetFails();
  await job;
  assert.deepEqual(ran, ['a']);
}));

test('당기기·⌘R: 다른 기기의 연결이 많아 막힌 동안에도 바로 다시 붙어 볼 수 있음', () => {
  resetFails();
  let n = 0;
  noteConn(true, () => { n += 1; }, true);
  reconnectIfDown();
  assert.equal(n, 0);
  noteConn(true, () => { n += 1; }, false); // limited: 읽기는 되지만 실시간 연결은 막힘
  reconnectIfDown();
  noteConn(false, () => { n += 1; });
  reconnectIfDown();
  assert.equal(n, 2);
  resetFails();
});

test('이 기기의 인터넷이 끊긴 것은 서버 탓으로 말하지 않음', () => {
  const had = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: false } });
    assert.equal(connText({ status: 'waiting', reason: 'offline' }), '인터넷 연결이 끊겼어요.');
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: true } });
    assert.equal(connText({ status: 'waiting', reason: 'offline' }), '인터넷 연결을 확인해 주세요.');
  } finally { if (had) Object.defineProperty(globalThis, 'navigator', had); else delete globalThis.navigator; }
});

// ---- 끊긴 채 앱을 계속 쓰는 사람(가짜 시계)
const flush = async () => { for (let i = 0; i < 30; i += 1) await Promise.resolve(); };
/** ms 동안 시계를 보내며 each(지난 시간)를 부름 */
const run = async (t, ms, each = () => {}, unit = 250) => { for (let at = unit; at <= ms; at += unit) { t.mock.timers.tick(unit); each(at); await flush(); } };
const clock = (t) => t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_700_000_000_000 });
function away({ hang = false } = {}) {
  const calls = [];
  const c = new Connection({ random: () => 0.5, fetch: (url) => { calls.push({ at: Date.now(), url }); return hang ? new Promise(() => {}) : Promise.reject(new TypeError('fetch failed')); } });
  c.configure({ serverUrl: 'http://127.0.0.1:9', token: 't' });
  return { c, calls, late: (ms) => calls.filter((x) => x.at > Date.now() - ms).length };
}

test('끊긴 채 앱을 계속 써도 기다리는 시간이 늘어남: 만질 때마다 붙으려 하지 않고, 간격(retry)을 처음으로 돌리지 않음', async (t) => {
  clock(t);
  const still = away();
  still.c.connect(); await flush();
  await run(t, 10 * 60e3);
  const busy = away();
  busy.c.connect(); await flush();
  await run(t, 10 * 60e3, (at) => { if (at % 5000 === 0) busy.c.reconnectNow(); });
  assert.ok(busy.calls.length <= still.calls.length + 6, `가만히 ${still.calls.length}번, 계속 만짐 ${busy.calls.length}번`);
  assert.ok(busy.late(5 * 60e3) <= still.late(5 * 60e3) + 2, '오래 꺼져 있으면 만지는 사람도 같은 간격');
  still.c.disconnect(); busy.c.disconnect();
});

test('끊긴 채 처음 만지면 바로 한 번 붙어 봄, 한동안 만지지 않다가 돌아와도 바로', async (t) => {
  clock(t);
  const { c, calls } = away();
  c.connect(); await flush();
  await run(t, 5 * 60e3);
  for (let i = 0; i < 2; i += 1) {
    await run(t, 2000); // 다음 차례 사이
    const n = calls.length;
    c.reconnectNow(); await flush();
    assert.equal(calls.length, n + 1);
    c.reconnectNow(); await flush();
    assert.equal(calls.length, n + 1, '잇달아 만져도 한 번');
    await run(t, 61e3);
  }
  c.disconnect();
});

test('한 번 붙어 보는 데 서버에 한 번만 물음', async (t) => {
  clock(t);
  const { c, calls } = away();
  c.connect(); await flush();
  assert.equal(calls.length, 1);
  await run(t, 400);
  assert.equal(calls.length, 1, '다음 차례(0.5초) 전에는 더 묻지 않음');
  await run(t, 250);
  assert.equal(calls.length, 2);
  c.disconnect();
});

test('인터넷이 들락날락해도(online 이 1.5초마다) 시작한 지 3초가 안 된 연결은 버리지 않음', async (t) => {
  clock(t);
  const { c, calls } = away({ hang: true });
  c.connect(); await flush();
  await run(t, 60e3, (at) => { if (at % 1500 === 0) c.networkBack(); });
  assert.ok(calls.length <= 21, `${calls.length}번`);
  const n = calls.length;
  c.triedAt = Date.now();
  c.networkBack(); await flush();
  assert.equal(calls.length, n);
  await run(t, 3250);
  assert.equal(calls.length, n + 1, '그때까지 못 붙었으면 새로 해요');
  c.disconnect();
});

test('연결이 너무 많아 막힌 동안(4408) 창·앱이 앞에 오면 한 번 바로 붙어 봄: 만지는 것으로는 안 하고, 자꾸 오가도 30초에 한 번. 접속 주소가 막힌 것(1013)은 기다림', async (t) => {
  clock(t);
  for (const [reason, tries] of [['limited', 1], ['busy', 0]]) {
    const { c, calls } = away({ hang: true });
    c.closedByUs = false;
    c.setState('waiting', reason, 5 * 60e3);
    c.limitedUntil = Date.now() + 5 * 60e3;
    c.triedAt = Date.now();
    c.reconnectNow({ front: true }); await flush();
    assert.equal(calls.length, 0, '방금 막혔으면 기다림');
    await run(t, 31e3);
    c.reconnectNow(); await flush();
    assert.equal(calls.length, 0, '만진 것만으로는 안 함');
    c.reconnectNow({ front: true }); await flush();
    assert.equal(calls.length, tries, reason);
    c.connecting = false; c.ws = null;
    c.reconnectNow({ front: true }); await flush();
    assert.equal(calls.length, tries, '잇달아 와도 한 번');
    c.disconnect();
  }
});

/** 연결이 많아 막는 서버(freeAt 부터 받아 줌)에 실제 Connection 을 붙여 초마다 보내요. at: { 초: (연결) => 할 일 }. 돌려주는 값: { opens: 붙어 본 초, up: 붙은 초, waits: 알린 기다림(초) } */
async function crowded(t, { freeAt = Infinity, codes = () => 4408, at = {}, netDown = () => false, until = 20 * 60 }) {
  const t0 = Date.now(); const sec = () => Math.round((Date.now() - t0) / 1000);
  const opens = []; const waits = [];
  class WS {
    constructor() { this.l = {}; this.readyState = 1; const n = opens.push(sec()) - 1; queueMicrotask(() => { this.fire('open', {}); if (sec() >= freeAt) this.fire('message', { data: JSON.stringify({ type: 'hello' }) }); else this.fire('close', { code: codes(n), reason: 'x' }); }); }
    addEventListener(k, f) { (this.l[k] ||= []).push(f); }
    fire(k, e) { for (const f of this.l[k] || []) f(e); }
    send() {} close() {}
  }
  const c = new Connection({ WebSocket: WS, random: () => 0.5, fetch: async () => { if (netDown(sec())) throw new TypeError('fetch failed'); return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ ok: true, wsAuth: 'message' }) }; } });
  c.configure({ serverUrl: 'http://x.test', token: 't' });
  c.on('limited', (_, ms) => waits.push(Math.round(ms / 1000)));
  c.connect(); await flush();
  while (!c.connected && sec() < until) { await run(t, 1000, () => {}, 500); at[sec()]?.(c); await flush(); }
  const up = c.connected ? sec() : null;
  c.disconnect();
  return { opens, up, waits };
}
const front = (c) => c.reconnectNow({ front: true });

test('막힌 동안 차례보다 먼저 붙어 본 것이 실패해도 원래 차례에 붙음(창이 앞에 옴·앱을 다시 엶·당겨 새로 읽음): 가만히 둔 것보다 늦지 않음', async (t) => {
  clock(t);
  for (const [name, early] of [['가만히', {}], ['창이 앞에 옴', { 40: front }], ['앱을 다시 엶', { 40: (c) => c.reconnectNow({ fresh: true }) }], ['⌘R·당기기', { 40: (c) => { void c.reconnectManually(); } }]]) {
    assert.equal((await crowded(t, { freeAt: 50, at: early })).up, 60, name);
  }
  // 차례가 여러 번 돌아도(1분 → 2분 뒤) 그대로
  assert.deepEqual((await crowded(t, { at: { 35: front, 70: front, 110: front }, until: 500 })).opens, [0, 35, 60, 110, 180, 420]);
  assert.deepEqual((await crowded(t, { at: {}, until: 500 })).opens, [0, 60, 180, 420]);
  // 알리는 시간도 남은 시간
  assert.deepEqual((await crowded(t, { at: { 40: front }, until: 65 })).waits, [60, 20, 120]);
});

test('막힌 동안 먼저 붙어 보다 인터넷이 닿지 않았어도(앱을 막 다시 연 때) 원래 차례를 지킴', async (t) => {
  clock(t);
  const r = await crowded(t, { freeAt: 50, at: { 40: (c) => c.reconnectNow({ fresh: true }) }, netDown: (s) => s >= 40 && s < 42 });
  assert.ok(r.up <= 60, `${r.up}초`);
});

test('먼저 붙어 본 때 접속 주소가 막혀 있으면(1013) 그 기다림도, 원래 차례도 어기지 않음', async (t) => {
  clock(t);
  const codes = (n) => (n === 1 ? 1013 : 4408);
  // 원래 차례(60초)가 더 멀면 그때, 서버가 바쁘다고 정한 기다림(둘째 차례라 10초)이 더 멀면 그만큼
  assert.deepEqual((await crowded(t, { codes, at: { 40: front }, until: 170 })).opens, [0, 40, 60]);
  assert.deepEqual((await crowded(t, { codes, at: { 55: front }, until: 170 })).opens, [0, 55, 65]);
});

test('다른 기기의 연결이 많아 막힌 동안: 붙어 보는 사이에도 상태를 그대로 두고(화면이 깜빡이지 않게), 서버가 정한 시간을 만져도 지킴', async (t) => {
  clock(t);
  const { c, calls } = away({ hang: true });
  const seen = [];
  c.closedByUs = false;
  c.setState('waiting', 'limited', { retryAt: Date.now() + 60e3 });
  c.limitedUntil = Date.now() + 60e3;
  c.on('state', (s) => seen.push(`${s.status}/${s.reason}`));
  await run(t, 55e3, (at) => { if (at % 1000 === 0) c.reconnectNow(); if (at % 3000 === 0) c.networkBack(); });
  assert.equal(calls.length, 0, '기다리라는 동안은 묻지 않음');
  c.limitedUntil = 0;
  c.connect(); await flush();
  assert.equal(calls.length, 1);
  assert.deepEqual(seen, [], '붙어 보는 동안 끊김으로 바뀌지 않음');
  assert.equal(c.state.reason, 'limited');
  c.disconnect();
});

test('큰 파일 받기: 다시 받기까지 모두 합쳐 정한 시간 안에서(5분이 두 번이 되지 않음)', async (t) => {
  const waits = [];
  const real = AbortSignal.timeout;
  t.mock.method(AbortSignal, 'timeout', (ms) => { waits.push(ms); return real.call(AbortSignal, ms); });
  const now = Date.now;
  let skip = 0;
  t.mock.method(Date, 'now', () => now() + skip);
  const { c } = live([() => { skip += 4 * 60e3; return busy(); }]);
  await assert.rejects(c.download('/api/files/1'));
  assert.equal(waits[0], 5 * 60e3);
  assert.ok(waits.length < 3 && waits.slice(1).every((ms) => ms <= 60e3), waits.join(', '));
});

test('두 앱이 모두 이어 둠: 인터넷이 돌아옴·만짐·앞에 옴·잠에서 깸', () => {
  const mac = read('../src/App.jsx');
  const phone = read('../../mobile/src/ui/MobileApp.jsx');
  for (const src of [mac, phone]) assert.match(src, /useAutoReconnect\(\{ networkBack: /);
  const main = read('../electron/main.mjs');
  assert.match(main, /handle\('conn:networkBack', \(\) => \{ conn\.networkBack\(\)/);
  assert.match(main, /window\.on\('focus', \(\) => \{[\s\S]{0,200}conn\.reconnectNow\(\{ front: true \}\)/);
  assert.match(main, /powerMonitor\.on\('resume', \(\) => \{ conn\.restart\(\)/);
  assert.match(read('../../mobile/src/bridge/session.js'), /foreground\(\) \{[\s\S]{0,300}reconnectNow\(\{ fresh: true \}\)[\s\S]{0,80}checkAlive/);
  assert.match(read('../../mobile/android/app/src/main/AndroidManifest.xml'), /ACCESS_NETWORK_STATE/, 'Android 웹뷰는 이 권한이 있어야 online 을 알려 줌');
});

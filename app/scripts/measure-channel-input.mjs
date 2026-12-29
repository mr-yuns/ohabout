// Measure input-to-next-frame-task latency in a foreground Electron channel.
// Both users, messages, server and profiles belong to a temporary local fixture.
// Build each revision first, then run the same driver on each build, e.g.
// node scripts/measure-channel-input.mjs --app-root /path/to/app --out result.json --messages 360 --rounds 3 --peer
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { cpus, loadavg } from 'node:os';
import { resolve, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
  'app-root': { type: 'string', default: resolve(import.meta.dirname, '..') },
  out: { type: 'string' },
  rounds: { type: 'string', default: '3' },
  messages: { type: 'string', default: '360' },
  peer: { type: 'boolean', default: false },
} });
if (!values.out) throw Error('Pass --out <result.json>');
const rounds = Number(values.rounds);
const messageCount = Number(values.messages);
assert.ok(Number.isInteger(rounds) && rounds > 0 && rounds <= 20);
assert.ok(Number.isInteger(messageCount) && messageCount >= 16 && messageCount <= 1000);
const app = resolve(values['app-root']);
const currentModule = file => import(pathToFileURL(join(app, file)).href);
const { createHarness } = await currentModule('scripts/electronHarness.mjs');
const { buildWorld, makeClock, CHANNELS } = await currentModule('scripts/shotWorld.mjs');
const clock = makeClock();
const password = 'local-fixture-passphrase';
const h = await createHarness({ prefix: 'ohabout-input-', allowedDomain: 'example.com', lang: 'ko',
  serverOptions: { rateLimit: false, clock: clock.now } });
const selector = 'textarea.composer-input';
const metricNames = ['LayoutCount', 'RecalcStyleCount', 'LayoutDuration', 'RecalcStyleDuration', 'ScriptDuration', 'TaskDuration'];

async function connectRenderer(port) {
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = targets.find(target => target.type === 'page');
  assert.ok(page);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok, fail) => {
    ws.addEventListener('open', ok, { once: true });
    ws.addEventListener('error', fail, { once: true });
  });
  let sequence = 0;
  const pending = new Map();
  ws.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    const task = pending.get(message.id);
    if (!task) return;
    pending.delete(message.id);
    if (message.error) task.fail(Error(message.error.message));
    else task.ok(message.result);
  });
  function call(method, params = {}) {
    return new Promise((ok, fail) => {
      const id = ++sequence;
      pending.set(id, { ok, fail });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async function read(expression) {
    const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  return { call, read, close: () => ws.close() };
}

async function typingPeer(roomId) {
  const { login } = await currentModule('core/account.mjs');
  const account = await login(async (method, path, body) => {
    const response = await fetch(h.serverUrl + path, { method,
      headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3' },
      body: body ? JSON.stringify(body) : undefined });
    assert.ok(response.ok);
    return response.json();
  }, { email: 'lee@example.com', password });
  const ws = new WebSocket(h.serverUrl.replace(/^http:/, 'ws:') + '/ws');
  await new Promise((ok, fail) => {
    const timeout = setTimeout(() => { ws.close(); fail(Error('Peer sign-in timed out')); }, 10000);
    ws.addEventListener('message', event => {
      if (JSON.parse(event.data).type === 'hello') { clearTimeout(timeout); ok(); }
    });
    ws.addEventListener('error', event => { clearTimeout(timeout); fail(event); }, { once: true });
    ws.addEventListener('open', () => ws.send(JSON.stringify({ type: 'auth', token: account.token, proto: 3, device: 'benchmark-peer' })), { once: true });
  });
  ws.send(JSON.stringify({ type: 'view', roomId }));
  return { send: () => ws.send(JSON.stringify({ type: 'typing', roomId })), close: () => ws.close() };
}

// Executed inside the test renderer, with its actual DOM event and rendering clocks.
function observe(boxSelector, roomId) {
  const box = document.querySelector(boxSelector);
  const counters = () => ({ events: [], rowMutations: 0, writes: 0, removes: 0, storageMs: 0,
    rootInputChanges: 0, textareaChanges: 0, typingEvents: 0, compositions: 0 });
  let sample = counters();
  const observer = new MutationObserver(records => {
    for (const change of records) {
      if (change.target.parentElement?.closest('[data-mid]') || change.target.closest?.('[data-mid]')) sample.rowMutations++;
      if (change.target === box || change.target.parentElement === box) sample.textareaChanges++;
      if (change.target === document.documentElement && change.attributeName === 'data-input') sample.rootInputChanges++;
    }
  });
  observer.observe(document.documentElement, { attributes: true, characterData: true, childList: true, subtree: true });
  for (const [name, counter] of [['setItem', 'writes'], ['removeItem', 'removes']]) {
    const original = Storage.prototype[name];
    Storage.prototype[name] = function (...args) {
      const start = performance.now();
      try { return original.apply(this, args); }
      finally { if (this === localStorage) { sample[counter]++; sample.storageMs += performance.now() - start; } }
    };
  }
  window.room.onEvent(event => {
    if (event.event === 'typing' && event.roomId === roomId) sample.typingEvents++;
  });
  box.addEventListener('compositionupdate', () => { sample.compositions++; }, true);
  box.addEventListener('input', event => {
    const start = performance.now();
    const row = { inputType: event.inputType, composing: event.isComposing, dispatchMs: 0, eventToFrameTaskMs: 0 };
    sample.events.push(row);
    queueMicrotask(() => { row.dispatchMs = performance.now() - start; });
    requestAnimationFrame(() => setTimeout(() => { row.eventToFrameTaskMs = performance.now() - start; }, 0));
  }, true);
  window.channelInputSample = {
    reset() { sample = counters(); },
    read() { return { value: box.value, ...sample }; },
  };
}

async function typeUnit(renderer, type) {
  if (type === 'key') {
    await renderer.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', text: 'a', unmodifiedText: 'a', windowsVirtualKeyCode: 65 });
    await renderer.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA' });
    return;
  }
  for (const text of ['ㅎ', '하', '한']) {
    await renderer.call('Input.imeSetComposition', { text, selectionStart: 1, selectionEnd: 1 });
    await delay(35);
  }
  await renderer.call('Input.insertText', { text: '한' });
}
async function performanceMetrics(renderer) {
  const { metrics } = await renderer.call('Performance.getMetrics');
  return Object.fromEntries(metrics.filter(metric => metricNames.includes(metric.name)).map(metric => [metric.name, metric.value]));
}
async function measure(renderer, peer, type, count, warmup) {
  await renderer.read('document.querySelector("textarea.composer-input").select()');
  for (const event of ['keyDown', 'keyUp']) {
    await renderer.call('Input.dispatchKeyEvent', { type: event, key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
  }
  await delay(260);
  await renderer.read('window.channelInputSample.reset()');
  const before = await performanceMetrics(renderer);
  const start = performance.now();
  peer?.send();
  const interval = peer ? setInterval(() => peer.send(), 800) : undefined;
  try {
    if (!count) await delay(warmup ? 250 : 1800);
    for (let i = 0; i < count; i++) { await typeUnit(renderer, type); await delay(35); }
    await delay(350);
  } finally { clearInterval(interval); }
  const tookMs = performance.now() - start;
  const after = await performanceMetrics(renderer);
  const { value, ...sample } = await renderer.read('window.channelInputSample.read()');
  assert.equal(value, (type === 'ime' ? '한' : 'a').repeat(count));
  assert.ok(sample.events.length >= count && sample.events.every(event => event.eventToFrameTaskMs > 0));
  if (type === 'ime') assert.ok(sample.compositions >= count * 3);
  if (peer) assert.ok(sample.typingEvents > 0, 'renderer must receive real typing events');
  return { type, tookMs, ...sample, metrics: Object.fromEntries(metricNames.map(key => [key, after[key] - before[key]])) };
}

let world, renderer, peer;
try {
  await h.writeFakes({ sessions: false });
  await h.startServer();
  const title = '입력 성능 시험';
  const messages = Array.from({ length: messageCount }, (_, i) => [
    [12, 1, 10, Math.floor(i / 6), i % 6], ['me', 'lee', 'park'][i % 3],
    `검토 자료 ${i}\n상태를 확인하고 검토 결과와 다음 질문을 기록합니다.\n- 준비 항목\n- 검증 항목`,
  ]);
  world = await buildWorld({ base: h.serverUrl, db: h.server.db, clock, password,
    fixture: { CHANNELS: [...CHANNELS, { key: 'perf', title, who: ['me', 'lee', 'park'], msgs: messages }] }, log() {} });
  const roomId = world.ids.rooms.perf;
  const messageTotal = () => h.server.db.prepare('SELECT count(*) AS n FROM messages WHERE room_id=?').get(roomId).n;
  const seeded = messageTotal();
  assert.ok(seeded >= messageCount);
  const ui = await h.openClient('typing', { fillMode: 'replace', firstLine: true, ownGroup: true,
    cdpTimeout: 15000, extraEnv: { HOME: h.root, CFFIXED_USER_HOME: h.root, ROOM_TEST_SYSTEM_LANG: 'ko' } });
  await h.signin(ui, world.me.email, password);
  await h.onboarding(ui);
  await ui.clickCss('.rail-btn', 1);
  await ui.click(title, '.room-row', true);
  await ui.has(selector);
  await ui.clickCss(selector);
  await ui.call('Page.bringToFront');
  renderer = await connectRenderer(ui.port);
  for (let i = 0; i < 8; i++) {
    await renderer.read("document.querySelector('.thread')?.scrollTo(0,0)");
    await delay(120);
  }
  await renderer.read("document.querySelector('.thread')?.scrollTo(0,1e8);document.querySelector('textarea.composer-input').focus()");
  await delay(600);
  if (values.peer) peer = await typingPeer(roomId);
  await renderer.call('Performance.enable');
  await renderer.read(`(${observe.toString()})(${JSON.stringify(selector)},${roomId})`);
  const env = await renderer.read(`({ browser:navigator.userAgent, width:innerWidth, height:innerHeight,
    mountedRows:document.querySelectorAll('[data-mid]').length, visibility:document.visibilityState, field:document.activeElement?.className })`);
  assert.equal(env.visibility, 'visible');
  assert.ok(env.field.includes('composer-input') && env.mountedRows >= 8);
  const output = { env: { ...env, seeded, cpus: cpus().length, startLoad: loadavg(), peer: !!peer }, samples: [] };
  for (let round = -1; round < rounds; round++) {
    for (const type of ['idle', 'key', 'ime']) {
      const count = type === 'idle' ? 0 : round < 0 ? 3 : type === 'ime' ? 15 : 45;
      const sample = await measure(renderer, peer, type, count, round < 0);
      if (round >= 0) output.samples.push({ round, ...sample });
    }
  }
  output.env.endLoad = loadavg();
  output.env.finalServerMessages = messageTotal();
  assert.equal(output.env.finalServerMessages, seeded, 'typing must not publish a message');
  await writeFile(resolve(values.out), JSON.stringify(output,null,2) + '\n');
  console.log(JSON.stringify(output.env));
} finally {
  peer?.close();
  renderer?.close();
  world?.close();
  await h.cleanup();
}

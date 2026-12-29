// 안정화: 다시 붙기 간격을 흩뜨리고(0.5~1.5배, 상한), 방 다시 훑기(sync)가 겹쳐 돌지 않는지 봅니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Connection, jitter } from '../electron/connection.mjs';

test('다시 붙기 간격: 0.5~1.5배로 흩뜨리고 상한(7.5초)을 넘지 않음', () => {
  assert.equal(jitter(1000, () => 0), 500);
  assert.equal(jitter(1000, () => 0.999999), 1500);
  const delays = (random) => {
    const c = new Connection({ random });
    const out = [];
    for (let i = 0; i < 8; i += 1) { out.push(c.scheduleRetry()); }
    clearTimeout(c.retryTimer);
    return out;
  };
  assert.deepEqual(delays(() => 0.5), [500, 1000, 2000, 4000, 5000, 5000, 5000, 5000]);
  assert.deepEqual(delays(() => 0), [250, 500, 1000, 2000, 2500, 2500, 2500, 2500]);
  assert.ok(delays(() => 0.999).every((d) => d <= 7500));
  // 여러 앱이 같은 순간에 끊겨도 다시 붙는 때가 흩어짐
  const first = Array.from({ length: 20 }, () => { const c = new Connection(); c.retry = 3; const d = c.scheduleRetry(); clearTimeout(c.retryTimer); return d; });
  assert.ok(new Set(first).size > 5, String(first));
});

test('수동 재연결은 대기 소켓 하나를 교체하고, 인증 또는 실패 결과를 모든 창에 돌려준다', async t => {
  const sockets = [];
  class PendingSocket extends EventTarget {
    constructor() { super(); sockets.push(this); }
    close() { this.closed = true; }
    send() {}
  }
  const realSocket = globalThis.WebSocket;
  globalThis.WebSocket = PendingSocket;
  t.after(() => { globalThis.WebSocket = realSocket; });
  const conn = new Connection({ handshakeMs: 100 });
  const health = { wsAuth: 'message' };
  let releaseHealth;
  conn.request = () => new Promise(resolve => { releaseHealth = resolve; });
  conn.configure({ serverUrl: 'http://localhost', token: 'test' });
  const keepAlive = setTimeout(() => {}, 2000);
  try {
    const slowHealth = conn.connect();
    conn.request = async () => health;
    const retryHealth = conn.reconnectManually();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(sockets.length, 1);
    releaseHealth({ wsAuth: 'legacy' });
    await slowHealth;
    assert.equal(conn.health, health);
    sockets[0].dispatchEvent(new MessageEvent('message', { data: '{"type":"hello"}' }));
    assert.equal((await retryHealth).status, 'connected');
    conn.disconnect();
    await conn.connect();
    const retry = conn.reconnectManually();
    assert.equal(retry, conn.reconnectManually());
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(sockets.length, 3);
    assert.equal(sockets[1].closed, true);
    assert.equal(conn.state.reason, 'manual');
    sockets[1].dispatchEvent(new MessageEvent('message', { data: '{"type":"hello"}' }));
    sockets[2].dispatchEvent(new MessageEvent('message', { data: '{"type":"pong"}' }));
    assert.equal(conn.connected, false);
    sockets[2].dispatchEvent(new MessageEvent('message', { data: '{"type":"hello"}' }));
    assert.equal((await retry).status, 'connected');
    assert.equal((await conn.reconnectManually()).status, 'connected');
    assert.equal(sockets.length, 3);
    conn.disconnect();
    await conn.connect();
    const timedOut = await conn.reconnectManually();
    assert.equal(timedOut.status, 'waiting');
    assert.equal(timedOut.reason, 'timeout');
    conn.request = async () => { throw new Error('서버 오프라인'); };
    assert.equal((await conn.reconnectManually()).reason, 'offline');
  } finally { clearTimeout(keepAlive); conn.disconnect(); }
});

test('방 다시 훑기: 도는 중에 또 부르면 겹쳐 돌지 않고, 끝난 뒤 한 번만 더 훑음', async () => {
  await import('./support/flowHarness.mjs'); // electron 을 시험용으로 바꿔 끼움
  const { Orchestrator } = await import('../electron/orchestrator.mjs');
  let running = 0;
  let most = 0;
  let calls = 0;
  const orch = Object.create(Orchestrator.prototype);
  orch.me = { id: 1 };
  orch.syncOnce = async () => { calls += 1; running += 1; most = Math.max(most, running); await new Promise((r) => setTimeout(r, 20)); running -= 1; };
  const a = orch.sync();
  const b = orch.sync();
  const c = orch.sync();
  assert.equal(a, b);
  assert.equal(b, c);
  await a;
  assert.equal(most, 1);
  assert.equal(calls, 2); // 처음 한 번 + 도는 중에 온 요청들을 묶어 한 번 더
  await orch.sync();
  assert.equal(calls, 3);
});

test('다시 붙으면 보던 채널과 열린 스레드를 저절로 다시 읽음: 대화 칸에는 당겨서 새로 읽는 동작이 없어요(2026-12-28 소유자)', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const at = app.indexOf('window.room.onConnStatus((st) => {');
  const back = app.slice(at, app.indexOf('window.room.onFlow', at));
  assert.ok(at > 0 && back.includes("if (st === 'connected')"));
  assert.match(back, /reloadOpenThread\(\);/);
  assert.match(back, /if \(id && !shown\) void reopenRoom\(id\);\s+else if \(id\) void rereadRoom\(id\);/);
});

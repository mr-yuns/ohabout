// 앱 전환(뒤로 갔다 앞에 옴)과 짧은 끊김: 연결 띠는 앞에 있는 동안 오래 붙지 못할 때만 보이고 깜빡이지 않습니다(src/ui/connNotice.js).
// 앞에 오면 소켓이 살아 있는지 바로 확인하고, 답이 없으면 곧바로 새로 붙습니다(src/bridge/session.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { connNotice, GRACE_MS, LONG_MS, MIN_SHOW_MS } from '../src/ui/connNotice.js';
import { MobileRoom } from '../src/bridge/session.js';
import { N, fakeServer, fakeSockets, memoryBackends, memoryPrefs, memorySecure, tick } from './support/fakes.mjs';

/** 시계와 타이머를 손으로 돌리는 연결 알림 */
function clocked() {
  let t = 0;
  let seq = 0;
  const timers = new Map();
  const seen = [];
  const n = connNotice({
    onChange: (s) => seen.push({ at: t, ...s }),
    now: () => t,
    setTimer: (fn, ms) => { const id = ++seq; timers.set(id, { at: t + ms, fn }); return id; },
    clearTimer: (id) => timers.delete(id),
  });
  const advance = (ms) => {
    const end = t + ms;
    for (;;) {
      const next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > end) break;
      timers.delete(next[0]);
      t = next[1].at;
      next[1].fn();
    }
    t = end;
  };
  return { n, seen, advance };
}

test('잠깐 끊겼다 곧 붙으면(앱 전환·짧은 네트워크 끊김) 연결 띠를 보이지 않습니다', () => {
  const { n, seen, advance } = clocked();
  n.status('connected');
  n.status('waiting');
  advance(1500);
  n.status('connecting');
  advance(1500);
  n.status('connected');
  advance(10000);
  assert.deepEqual(seen, []);
  assert.equal(n.state.shown, false);
});

test('앞에 있는 동안 GRACE_MS 넘게 붙지 못하면 차분한 띠, 더 길어지면 끊겼다고 알립니다', () => {
  const { n, seen, advance } = clocked();
  n.status('connected');
  n.status('waiting');
  advance(GRACE_MS - 1);
  assert.equal(n.state.shown, false);
  advance(1);
  assert.deepEqual(n.state, { shown: true, long: false });
  advance(LONG_MS);
  assert.deepEqual(n.state, { shown: true, long: true });
  n.status('connected');
  advance(MIN_SHOW_MS);
  assert.equal(n.state.shown, false);
  assert.deepEqual(seen.map((s) => [s.at, s.shown, s.long]), [[GRACE_MS, true, false], [GRACE_MS + LONG_MS, true, true], [GRACE_MS + LONG_MS, false, false]]);
});

test('보인 띠는 곧바로 붙어도 MIN_SHOW_MS 동안 남겨 깜빡이지 않습니다', () => {
  const { n, advance } = clocked();
  n.status('waiting');
  advance(GRACE_MS);
  assert.equal(n.state.shown, true);
  advance(100);
  n.status('connected');
  assert.equal(n.state.shown, true, '바로 내리지 않음');
  advance(MIN_SHOW_MS - 101);
  assert.equal(n.state.shown, true);
  advance(1);
  assert.equal(n.state.shown, false);
});

test('뒤로 가면 띠를 바로 내리고, 앞에 오면 기다리는 시간을 처음부터 다시 셉니다(돌아오자마자 띠가 번쩍이지 않음)', () => {
  const { n, seen, advance } = clocked();
  n.status('connected');
  n.foreground(false);
  n.status('waiting'); // 뒤에 있는 동안 OS 가 소켓을 닫음
  advance(60000);
  assert.deepEqual(seen, [], '뒤에 있는 동안에는 보이지 않음');
  n.foreground(true);
  assert.equal(n.state.shown, false, '앞에 오자마자 보이지 않음');
  advance(2000);
  n.status('connecting');
  advance(800);
  n.status('connected');
  advance(10000);
  assert.deepEqual(seen, []);
  // 이미 띠가 보이던 중 뒤로 가면 바로 내립니다.
  n.status('waiting');
  advance(GRACE_MS);
  assert.equal(n.state.shown, true);
  n.foreground(false);
  assert.equal(n.state.shown, false);
});

async function connected() {
  const server = fakeServer();
  await server.addUser('a@example.com', 'correct-horse-1');
  const sockets = fakeSockets();
  const backends = memoryBackends();
  const room = new MobileRoom({
    secure: memorySecure(), prefs: memoryPrefs(), openBackend: (n) => backends.open(n), dropBackend: (n) => backends.drop(n),
    deviceName: () => '시험 iPhone', fetch: server.fetch, WebSocket: sockets.FakeSocket, kdf: { N, minN: N },
  });
  await room.login('a@example.com', 'correct-horse-1');
  for (let i = 0; i < 3; i += 1) await tick();
  const ws = sockets.list.at(-1);
  ws.open();
  room.conn.health = { ...room.conn.health, wsBeat: true };
  return { room, ws };
}

test('앞에 오면 소켓이 살아 있는지 확인(ping)하고, 답이 없으면 조용한 시간을 다 기다리지 않고 곧바로 새로 붙습니다', async (t) => {
  const { room, ws } = await connected();
  // 마지막으로 받은 때(hello)보다 뒤에 확인을 보내도록 시계를 1초 앞에 둡니다.
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() + 1000 });
  let restarts = 0;
  room.conn.restart = () => { restarts += 1; };
  room.background();
  room.foreground();
  assert.ok(ws.sent.some((m) => m.type === 'ping'), '확인 신호를 보냄');
  t.mock.timers.tick(2400);
  assert.equal(restarts, 0);
  t.mock.timers.tick(200);
  assert.equal(restarts, 1, '답이 없으면 새로 붙음');
});

test('앞에 와서 보낸 확인에 답이 오면 지금 연결을 그대로 씁니다', async (t) => {
  const { room, ws } = await connected();
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() + 1000 });
  let restarts = 0;
  room.conn.restart = () => { restarts += 1; };
  room.foreground();
  t.mock.timers.tick(300);
  ws.fire('message', { data: JSON.stringify({ type: 'pong' }) });
  t.mock.timers.tick(5000);
  assert.equal(restarts, 0);
});

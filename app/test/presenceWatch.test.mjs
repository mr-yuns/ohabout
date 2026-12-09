// 접속 표시: Mac 을 쓰고 있을 때만 접속 중(잠자기·잠금·사용자 전환·한동안 입력 없음이면 자리 비움), 연결은 바뀔 때만 알리고 다시 붙을 때 인증에 실어요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { awayOf, watchPresence, IDLE_AWAY_SEC } from '../electron/presenceWatch.mjs';
import { Connection } from '../core/connection.mjs';

function fakeMonitor(idle = 'active') {
  const m = new EventEmitter();
  m.idle = idle;
  m.asked = [];
  m.getSystemIdleState = (sec) => { m.asked.push(sec); return m.idle; };
  return m;
}

test('awayOf: 잠자기·잠금·입력 없음·잠긴 화면은 자리 비움, 그 밖은 쓰는 중', () => {
  assert.equal(awayOf({}), false);
  assert.equal(awayOf({ suspended: true }), true);
  assert.equal(awayOf({ locked: true }), true);
  assert.equal(awayOf({ switched: true }), true);
  assert.equal(awayOf({ idle: 'idle' }), true);
  assert.equal(awayOf({ idle: 'locked' }), true);
  assert.equal(awayOf({ idle: 'unknown' }), false, '모르면 쓰는 중으로(창이 앞에 없어도 접속 중)');
});

test('watchPresence: 덮개 닫음(잠자기)·잠금·입력 없음·사용자 전환에 따라 바뀔 때만 알림', () => {
  const pm = fakeMonitor();
  const sent = [];
  const w = watchPresence({ powerMonitor: pm, setAway: (a) => sent.push(a), pollMs: 3600e3 });
  assert.deepEqual(sent, [false], '시작할 때 한 번');
  assert.equal(pm.asked[0], IDLE_AWAY_SEC, '기본 5분');
  pm.emit('lock-screen');
  pm.idle = 'locked'; // 잠긴 동안 macOS 는 입력 없음 상태를 'locked' 로 답해요
  pm.emit('suspend');
  assert.deepEqual(sent, [false, true], '잠금 뒤 잠자기는 이미 자리 비움');
  pm.emit('resume');
  assert.deepEqual(sent, [false, true], '깨어나도 화면이 잠겨 있으면 그대로');
  pm.idle = 'active';
  pm.emit('unlock-screen');
  assert.deepEqual(sent, [false, true, false]);
  pm.emit('user-did-resign-active');
  pm.idle = 'locked';
  w.trigger('idle', '');
  pm.idle = 'active';
  pm.emit('user-did-become-active');
  assert.deepEqual(sent, [false, true, false, true, false], '다른 사용자로 전환');
  // 입력 없음은 주기적으로 읽어요(여기서는 trigger 로 흉내)
  w.trigger('idle', 'idle');
  assert.equal(w.state().away, true);
  w.trigger('idle', 'active');
  assert.deepEqual(sent, [false, true, false, true, false, true, false]);
  pm.idle = 'idle';
  w.trigger('idle', '');
  assert.equal(sent.at(-1), true, '흉내를 풀면 실제 값');
  // 풀림 사건을 놓쳐도: 주기적으로 읽은 입력 없음 상태가 'active' 면 잠금 표시를 풀어요(검토 9)
  w.trigger('idle', 'active');
  pm.emit('lock-screen');
  assert.equal(w.state().away, true);
  pm.idle = 'active';
  w.trigger('idle', ''); // 주기적 읽기(실제 값 'active')
  assert.equal(w.state().locked, false);
  assert.equal(w.state().away, false);
  // 사용자 전환: 다른 사용자가 쓰는 동안 주기적 읽기가 'active' 여도 자리 비움 유지, 돌아온 사건에만 풀림(검토 7)
  pm.emit('user-did-resign-active');
  assert.equal(w.state().away, true);
  pm.idle = 'active';
  w.trigger('idle', ''); // 주기적 읽기(실제 값 'active')
  w.trigger('idle', 'active');
  assert.equal(w.state().switched, true);
  assert.equal(w.state().away, true, '입력 없음 읽기만으로는 사용자 전환이 풀리지 않음');
  pm.emit('unlock-screen'); // 화면 잠금 풀림도 사용자 전환은 풀지 않음
  assert.equal(w.state().away, true);
  pm.emit('user-did-become-active');
  assert.equal(w.state().switched, false);
  assert.equal(w.state().away, false);
  // 화면 잠금은 따로: 사용자 전환이 돌아와도 잠금은 그대로, 입력 없음이 'active' 면 풀림
  pm.idle = 'locked';
  w.trigger('idle', ''); // 흉내를 풀고 실제 값을 읽음
  pm.emit('lock-screen');
  pm.emit('user-did-resign-active');
  pm.emit('user-did-become-active');
  assert.equal(w.state().locked, true);
  assert.equal(w.state().switched, false);
  pm.idle = 'active';
  w.trigger('idle', 'active');
  assert.equal(w.state().away, false);
  w.stop();
  pm.emit('unlock-screen');
  assert.equal(pm.listenerCount('suspend'), 0);
});

test('watchPresence: 깨어남(resume) 사건을 놓쳐도, 주기적 읽기가 쓰는 중(active)이면 잠자기 표시를 풀어요', async () => {
  const pm = fakeMonitor();
  const sent = [];
  const w = watchPresence({ powerMonitor: pm, setAway: (a) => sent.push(a), pollMs: 20 });
  try {
    pm.idle = 'idle';
    pm.emit('suspend'); // 잠자기, 그 뒤 resume 사건이 오지 않음
    assert.equal(w.state().away, true);
    await new Promise((r) => setTimeout(r, 60)); // 주기적 읽기가 돌지만 아직 입력 없음
    assert.equal(w.state().suspended, true, '입력이 없으면 그대로 자리 비움');
    pm.idle = 'active'; // 다시 Mac 을 씀
    await new Promise((r) => setTimeout(r, 60)); // 주기적 읽기(실제 타이머)
    assert.equal(w.state().suspended, false);
    assert.equal(w.state().away, false);
    assert.deepEqual(sent, [false, true, false]);
  } finally {
    w.stop();
  }
});

test('Connection.setAway: 바뀔 때만 보내고, 다시 붙을 때 인증에 자리 비움을 실음', () => {
  const c = new Connection({ fetch: async () => new Response('{}') });
  const out = [];
  c.ws = { readyState: 1, send: (raw) => out.push(JSON.parse(raw)) };
  c.setAway(true);
  c.setAway(true);
  c.setAway(false);
  assert.deepEqual(out, [{ type: 'presence', away: true }, { type: 'presence', away: false }]);
  c.ws = { readyState: 0, send: () => assert.fail('열리기 전에는 보내지 않음') };
  c.setAway(true);
  assert.equal(c.away, true, '다음 인증에 실을 값');
});

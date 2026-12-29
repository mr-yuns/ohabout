// 설정 쓰기 순서: 키마다 한 번에 하나, 보내는 동안 더 고친 값은 가장 최근 것 하나로 이어서, 실패는 알림(dirty 표시용), 돌아온 알림을 거를 수 있음
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canRestore, createKeyedWriter, createRetry, refusedValues, valueRefused } from '../core/settingsWriter.mjs';

const deferred = () => { let resolve; let reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

test('한 키는 한 번에 하나만 보내고, 그동안의 쓰기는 가장 최근 값 하나로 합쳐 이어서 보냄', async () => {
  const sent = []; const gates = []; const results = [];
  const w = createKeyedWriter({
    send: (key, value, ctx) => { sent.push([key, value, ctx.base]); const d = deferred(); gates.push(d); return d.promise; },
    onResult: (key, r, info) => results.push([key, r.updatedAt, info.latest]),
  });
  const first = w.write('favoritePeople', [1], { owner: 7, base: 'a' });
  const second = w.write('favoritePeople', [1, 2], { owner: 7, base: 'a' });
  const third = w.write('favoritePeople', [1, 2, 3], { owner: 7, base: 'a' });
  assert.equal(w.busy('favoritePeople'), true);
  assert.deepEqual(w.latest('favoritePeople'), [1, 2, 3]);
  assert.equal(sent.length, 1); // 겹쳐 보내지 않음
  gates[0].resolve({ updatedAt: 'b' });
  await Promise.all([second, third]);
  await new Promise((r) => setImmediate(r));
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[1], ['favoritePeople', [1, 2, 3], 'b']); // 가장 최근 값, 바탕은 앞 쓰기가 돌려준 시각
  gates[1].resolve({ updatedAt: 'c' });
  await first;
  assert.deepEqual(results, [['favoritePeople', 'b', false], ['favoritePeople', 'c', true]]); // 더 고친 값이 이어질 때는 latest=false
  assert.equal(w.busy('favoritePeople'), false);
});

test('서버가 쓰지 않고 다른 기기 것을 돌려줬으면(kept), 이어 보낼 것도 그것과 견주게 바탕을 그대로 둠', async () => {
  const bases = []; const gates = [];
  const w = createKeyedWriter({ send: (key, value, ctx) => { bases.push(ctx.base); const d = deferred(); gates.push(d); return d.promise; } });
  const first = w.write('theme', 'green', { base: 'a' }); void w.write('theme', 'pink', { base: 'a' });
  gates[0].resolve({ updatedAt: 'b', kept: true });
  await new Promise((r) => setImmediate(r));
  void w.write('theme', 'red', { base: 'a' }); gates[1].resolve({ updatedAt: 'c' });
  await new Promise((r) => setImmediate(r));
  gates[2].resolve({ updatedAt: 'd' }); await first;
  assert.deepEqual(bases, ['a', 'a', 'c']);
});

test('다른 키는 서로 기다리지 않음, 보내는 중이 아니면 busy 가 아님', async () => {
  const gates = [];
  const w = createKeyedWriter({ send: () => { const d = deferred(); gates.push(d); return d.promise; } });
  const a = w.write('favoritePeople', [1]);
  const b = w.write('chatGroups', []);
  assert.equal(gates.length, 2);
  assert.equal(w.busy('favoritePeople') && w.busy('chatGroups'), true);
  assert.equal(w.busy('other'), false);
  gates.forEach((g) => g.resolve({ updatedAt: 'x' }));
  await Promise.all([a, b]);
  assert.equal(w.busy('favoritePeople'), false);
});

test('실패하면 onError 에 쓰기를 시작할 때의 계정(owner)과 바탕 시각을 줌', async () => {
  const errors = [];
  const w = createKeyedWriter({ send: async () => { throw new Error('offline'); }, onError: (key, e, ctx) => errors.push([key, e.message, ctx.owner, ctx.base]) });
  await w.write('chatGroups', [], { owner: 7, base: 'z' });
  assert.deepEqual(errors, [['chatGroups', 'offline', 7, 'z']]);
  assert.equal(w.busy('chatGroups'), false);
  // 실패한 뒤에는 다시 쓸 수 있음
  const ok = []; const w2 = createKeyedWriter({ send: async () => ({ updatedAt: 'n' }), onResult: (k, r) => ok.push(r.updatedAt) });
  await w2.write('chatGroups', []);
  assert.deepEqual(ok, ['n']);
});

test('다시 맞추기: 5초 → 30초 → 5분, 하나라도 올라가면 처음부터. 서버가 받지 않는 값은 다시 보내지 않음', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let ran = 0;
  const retry = createRetry(() => { ran += 1; });
  const down = Object.assign(new Error('x'), { status: 503 });
  retry.failed(Object.assign(new Error('x'), { status: 400 }));
  t.mock.timers.tick(3600e3);
  assert.equal(ran, 0);
  // Mac 화면에는 상태 번호 없이 코드만 와요(preload)
  for (const code of ['bad_setting', 'value_too_big', 'unauthorized', 'session_changed']) { retry.failed(Object.assign(new Error('x'), { code })); t.mock.timers.tick(3600e3); assert.equal(ran, 0, code); }
  retry.failed(down); retry.failed(down); // 키 여러 개가 함께 실패해도 한 번만
  t.mock.timers.tick(4999); assert.equal(ran, 0);
  t.mock.timers.tick(1); assert.equal(ran, 1);
  retry.failed(down); t.mock.timers.tick(29999); assert.equal(ran, 1);
  t.mock.timers.tick(1); assert.equal(ran, 2);
  for (const want of [3, 4]) { retry.failed(new Error('끊김')); t.mock.timers.tick(299999); assert.equal(ran, want - 1); t.mock.timers.tick(1); assert.equal(ran, want); }
  retry.done(); retry.failed(Object.assign(new Error('x'), { status: 429 })); t.mock.timers.tick(5000); assert.equal(ran, 5);
  retry.failed(down); retry.stop(); t.mock.timers.tick(3600e3); assert.equal(ran, 5);
});

test('서버가 받지 않은 값: 모양·크기만(로그인·권한·예전 서버가 모르는 설정은 아님), 같은 값은 다시 올리지 않게 기억', async () => {
  const fail = (extra) => Object.assign(new Error('x'), extra);
  for (const e of [{ code: 'bad_setting' }, { status: 400 }, { status: 413 }]) assert.equal(valueRefused(fail(e)), true, JSON.stringify(e));
  for (const e of [{}, { status: 500 }, { status: 401 }, { status: 429 }, { status: 404, code: 'unknown_setting' }, { code: 'unauthorized' }]) assert.equal(valueRefused(fail(e)), false, JSON.stringify(e));
  const r = refusedValues();
  r.add('chatGroups', [{ id: 'a' }]);
  assert.deepEqual([r.has('chatGroups', [{ id: 'a' }]), r.has('chatGroups', []), r.has('theme', [{ id: 'a' }])], [true, false, false]);
  r.drop('chatGroups');
  assert.equal(r.has('chatGroups', [{ id: 'a' }]), false);
  const kept = new Map();
  const run = refusedValues(kept);
  run.add('chatGroups', ['가']);
  assert.deepEqual([run.first('chatGroups'), run.first('chatGroups'), run.first('theme')], [true, false, true], '알림은 설정마다 한 번');
  const again = refusedValues(kept); // 앱을 다시 켬
  assert.deepEqual([again.has('chatGroups', ['가']), again.first('chatGroups')], [false, false], '조용히 한 번 다시 올려 봄');
  run.restart();
  assert.equal(run.has('chatGroups', ['가']), false, '계정을 바꿈');
  again.drop('chatGroups');
  assert.equal(again.first('chatGroups'), true, '맞춰진 뒤에 새로 거절되면 다시 알림');
  assert.deepEqual([canRestore({ waiting: false, base: 't1' }), canRestore({ waiting: true, base: 't1' }), canRestore({ waiting: false, base: '' })], [true, false, false], '쌓인 것·서버에 없는 것은 되돌리지 않음');
  // 보내는 동안 더 고쳤으면 거절된 것은 앞 값이라 latest 가 아니에요
  const seen = []; const gate = deferred();
  const w = createKeyedWriter({ send: () => gate.promise, onError: (key, e, ctx) => seen.push([ctx.value, ctx.latest]) });
  const first = w.write('chatGroups', ['앞'], { owner: 1 });
  void w.write('chatGroups', ['뒤'], { owner: 1 });
  gate.reject(fail({ status: 400 }));
  await first;
  assert.deepEqual(seen, [[['앞'], false]]);
  // 실패하면 가장 최근에 고른 때를 돌려줘요(기기에 남는 값이 가장 최근 값이라)
  const times = []; const gate2 = deferred();
  const w2 = createKeyedWriter({ send: (key, value, ctx) => { times.push(ctx.at); return gate2.promise; }, onError: (key, e, ctx) => times.push(ctx.at) });
  const one = w2.write('theme', '앞', { at: 100 });
  void w2.write('theme', '뒤', { at: 200 });
  gate2.reject(fail({ status: 503 }));
  await one;
  assert.deepEqual(times, [100, 200]);
});

test('다 보낸 뒤(성공·실패 모두) busy 가 풀리고 나서 한 번 알림(onIdle), 결과에는 보낸 값을 함께', async () => {
  const log = []; const gates = [];
  const w = createKeyedWriter({
    send: () => { const d = deferred(); gates.push(d); return d.promise; },
    onResult: (key, r, info) => log.push(['ok', info.value, info.latest]),
    onError: () => log.push(['fail']),
    onIdle: (key) => log.push(['idle', key, w.busy(key)]),
  });
  const first = w.write('favoritePeople', [1]);
  w.write('favoritePeople', [1, 2]);
  gates[0].resolve({ updatedAt: 'a' });
  await new Promise((r) => setImmediate(r));
  gates[1].resolve({ updatedAt: 'b' });
  await first;
  const second = w.write('favoritePeople', [3]);
  gates[2].reject(new Error('끊김'));
  await second;
  assert.deepEqual(log, [['ok', [1], false], ['ok', [1, 2], true], ['idle', 'favoritePeople', false], ['fail'], ['idle', 'favoritePeople', false]]);
});

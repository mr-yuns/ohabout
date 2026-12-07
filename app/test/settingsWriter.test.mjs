// 설정 쓰기 순서: 키마다 한 번에 하나, 보내는 동안 더 고친 값은 가장 최근 것 하나로 이어서, 실패는 알림(dirty 표시용), 돌아온 알림을 거를 수 있음
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createKeyedWriter } from '../core/settingsWriter.mjs';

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

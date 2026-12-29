// 기기 보관소(src/bridge/secure.js): 폰에서는 키체인·키스토어 플러그인에 "이 기기·잠금 해제 때만"으로 두고, 웹에서는 메모리에만 둡니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { secureStore } from '../src/bridge/secure.js';

function fakePlugin() {
  const calls = [];
  const items = new Map();
  let prefix = '';
  return {
    calls,
    items,
    setKeyPrefix: async (p) => { calls.push(['prefix', p]); prefix = p; },
    get: async (k, convertDate, sync) => { calls.push(['get', k, convertDate, sync]); return items.has(prefix + k) ? items.get(prefix + k) : null; },
    set: async (k, v, convertDate, sync, access) => { calls.push(['set', k, convertDate, sync, access]); items.set(prefix + k, v); },
    remove: async (k, sync) => { calls.push(['remove', k, sync]); return items.delete(prefix + k); },
  };
}

test('폰에서는 접두어를 붙이고, iCloud 동기화 없이 이 기기·잠금 해제 때만(1)으로 씁니다', async () => {
  const plugin = fakePlugin();
  const s = secureStore({ plugin, native: true });
  assert.equal(s.native, true);
  await s.set('session', '{"v":1}');
  assert.equal(await s.get('session'), '{"v":1}');
  await s.remove('session');
  assert.equal(await s.get('session'), null);
  assert.deepEqual(plugin.calls[0], ['prefix', 'ohabout.']);
  assert.deepEqual(plugin.calls.find((c) => c[0] === 'set'), ['set', 'session', false, false, 1]);
  assert.equal(plugin.calls.filter((c) => c[0] === 'prefix').length, 1, '접두어는 한 번만 정합니다');
});

test('웹(개발 화면)에서는 플러그인에 쓰지 않고 메모리에만 둡니다', async () => {
  const plugin = fakePlugin();
  const s = secureStore({ plugin, native: false });
  assert.equal(s.native, false);
  await s.set('session', 'x');
  assert.equal(await s.get('session'), 'x');
  assert.equal(plugin.calls.length, 0);
  await s.remove('session');
  assert.equal(await s.get('session'), null);
});

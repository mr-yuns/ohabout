// 원본을 모두 지우는 일(clear)이 없는 옛 iPhone 앱: 진짜 @capacitor/core 로 돌려, 앱 시작과 로그아웃이 멈추지 않고 놓친 거절도 남지 않는지.
import test from 'node:test';
import assert from 'node:assert/strict';

const before = { webkit: globalThis.webkit, Capacitor: globalThis.Capacitor };
globalThis.webkit = { messageHandlers: { bridge: { postMessage() {} } } };
globalThis.Capacitor = { PluginHeaders: [{ name: 'OhaboutPhotos', methods: [{ name: 'fit', rtype: 'promise' }] }, { name: 'OhaboutPick', methods: [{ name: 'pick', rtype: 'promise' }] }] };
const { Capacitor } = await import('@capacitor/core');
const { clearHeld } = await import('../src/bridge/videoFit.js');
const { pickPlugin, photosPlugin } = await import('../src/bridge/photosPlugin.js');

test('옛 앱에서 clearHeld 는 조용히 지나가요', async (t) => {
  const lost = []; const hear = (e) => lost.push(e);
  process.on('unhandledRejection', hear);
  t.after(() => { process.off('unhandledRejection', hear); Object.assign(globalThis, before); });
  assert.equal(Capacitor.getPlatform(), 'ios');
  assert.doesNotThrow(() => clearHeld());
  for (const p of [pickPlugin, photosPlugin]) await assert.rejects(() => p.clear(), { code: 'UNIMPLEMENTED' });
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(lost, []);
});

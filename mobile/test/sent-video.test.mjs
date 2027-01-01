// 에이전트에 보낸 동영상을 폰에서 틀기(bridge/remote.js ai.sentVideo ↔ Mac remoteAi.mjs): 조각을 차례로 받아 원본과 같은 Blob, 잦다고 거절되면 쉬었다가 같은 조각
import test from 'node:test';
import assert from 'node:assert/strict';
import { e2ee } from '@core/index.mjs';
import { RemoteAi as PhoneRemote } from '../src/bridge/remote.js';
import { RemoteAi as MacRemote } from '../../app/electron/remoteAi.mjs';
import { sentImages } from '../../app/electron/sentImages.mjs';
import { sentVideo as watchVideo } from '../src/ui/aiImages.js';

const pair = e2ee.generateKeyPair();
const ME = { userId: 4, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
const MAC = '1'.repeat(24);
const PHONE = 'a'.repeat(24);
const VIDEO = Buffer.from(Array.from({ length: 300 * 1024 }, (_, i) => i % 251));
const BATCH = 'b'.repeat(8);

function pairUp({ busyOnce = false } = {}) {
  const pics = sentImages({ log: () => [{ id: 'm1', type: 'me', batch: BATCH, files: [{ name: '영상.mov', file: '1-영상.mov', image: false }] }], read: () => VIDEO, sizeOf: () => ({ width: 1, height: 1 }), decode: () => null, look: async () => ({ p: 'QUFB', s: 7 }) });
  const asked = [];
  let refused = !busyOnce;
  const mac = new MacRemote({
    send: (x) => phone.onMessage({ ...x, fromSid: MAC }), me: () => ME, prefs: () => ({ remoteAi: true, remoteApprovals: false }), device: () => 'mac-dev', requireSigned: false,
    log: { info() {}, warn() {}, error() {} },
    deps: { sentLook: (...a) => pics.look(...a), sentVideo: (...a) => { asked.push(a[3]); return pics.video(...a); } },
  });
  const phone = new PhoneRemote({ me: () => ME, authorizeAi: () => true, timeoutMs: 20e3, filePaceMs: 0, retryMs: 1, send: (x) => {
    if (!refused && asked.length === 1) { refused = true; asked.push('refused'); setTimeout(() => phone.onMessage({ type: 'remote_error', id: x.id, code: 'rate_limited' }), 0); return true; }
    void mac.onMessage({ ...x, fromSid: PHONE });
    return true;
  } });
  phone.onMessage({ type: 'mac_status', macs: [{ sid: MAC, device: 'MacBook', online: true, lastSeen: new Date().toISOString() }] });
  return { phone, asked };
}

test('조각을 차례로 받아 원본과 같은 동영상, 받은 만큼 알림', async () => {
  const { phone, asked } = pairUp();
  const seen = [];
  const blob = await phone.ai.sentVideo({ key: 'claude:k1', entryId: 'm1', i: 0 }, (got, all) => seen.push([got, all]));
  assert.equal(blob.type, 'video/quicktime');
  assert.ok(Buffer.from(await blob.arrayBuffer()).equals(VIDEO));
  assert.deepEqual(asked, [0, 1, 2]);
  assert.deepEqual(seen.map((x) => x[0]), [131072, 262144, VIDEO.length]);
  assert.deepEqual(await phone.ai.sentLook({ key: 'claude:k1', entryId: 'm1', i: 0 }), { p: 'QUFB', s: 7 });
});

test('잦다고 거절되면 쉬었다가 같은 조각을 다시 청함', async () => {
  const { phone, asked } = pairUp({ busyOnce: true });
  const blob = await phone.ai.sentVideo({ key: 'claude:k1', entryId: 'm1', i: 0 });
  assert.equal(blob.size, VIDEO.length);
  assert.deepEqual(asked, [0, 'refused', 1, 2]);
});

test('없는 파일이면 그대로 실패', async () => {
  const { phone } = pairUp();
  await assert.rejects(phone.ai.sentVideo({ key: 'claude:k1', entryId: 'm9', i: 0 }));
});

test('그만 받기(보기 화면을 닫음)면 다음 조각을 청하지 않음. 한 번에 하나만: 같은 것은 함께 쓰고 다른 것을 누르면 앞의 것을 멈춤', async () => {
  const { phone, asked } = pairUp();
  const a = watchVideo(phone, JSON.stringify({ key: 'claude:k1', entryId: 'm1', i: 0 }));
  const same = watchVideo(phone, JSON.stringify({ key: 'claude:k1', entryId: 'm1', i: 0 }));
  assert.equal(a.wait, same.wait, '같은 동영상은 받기 하나');
  a.leave();
  const other = watchVideo(phone, JSON.stringify({ key: 'claude:k1', entryId: 'm1', i: 1 }));
  await assert.rejects(a.wait, (e) => e.code === 'aborted', '다른 것을 누르면 앞의 것은 멈춤');
  other.leave();
  await assert.rejects(other.wait);
  const n = asked.length;
  await new Promise((r) => { setTimeout(r, 50); });
  assert.equal(asked.length, n, '멈춘 뒤에는 더 청하지 않음');
  assert.ok(n < 3, `끝까지 받지 않음 (${asked.join(',')})`);
});

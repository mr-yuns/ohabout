// 폰 채널의 놓친 내용 요약(원격 요청 room.summarize, electron/remoteAi.mjs): 채널과 읽은 곳만 받고, 수만 돌려줌. 끝내지 못한 줄에는 다시 할 곳
import test from 'node:test';
import assert from 'node:assert/strict';
import { e2ee, openFromSelf, sealToSelf } from '../core/index.mjs';
import { RemoteAi, slimEntry } from '../electron/remoteAi.mjs';

const pair = e2ee.generateKeyPair();
const ME = { userId: 3, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };

function setup(deps, prefs = { remoteAi: true, remoteApprovals: true }) {
  const sent = [];
  const r = new RemoteAi({ requireSigned: false, send: (m) => sent.push(m), me: () => ME, prefs: () => prefs, deps, timers: { set: (fn) => ({ fn }), clear: () => {} }, log: { info() {}, warn() {}, error() {} } });
  return async (args) => {
    const { id, body } = sealToSelf({ op: 'room.summarize', args }, ME, { dir: 'p2m' });
    await r.onMessage({ type: 'remote', id, fromSid: 'a'.repeat(24), body });
    return sent.map((m) => openFromSelf(m.body, ME, { id: m.id, dir: 'm2p' }).value).find((v) => v.re === id);
  };
}

test('요약을 맡기고 수만 돌려줌. 틀린 모양은 거절', async () => {
  const asked = [];
  const ask = setup({ roomSummarize: async (...a) => { asked.push(a); return { count: 30, held: 4, text: '방 글' }; } });
  for (const args of [{}, { roomId: 3 }, { roomId: 3, afterId: -1 }, { roomId: 3, afterId: '5' }, { roomId: 0, afterId: 5 }]) assert.equal((await ask(args)).error?.code, 'bad_request', JSON.stringify(args));
  assert.deepEqual(asked, []);
  assert.deepEqual((await ask({ roomId: 3, afterId: 5 })).value, { count: 30, held: 4 });
  assert.deepEqual(asked, [[3, 5]]);
});

test('허용하지 않았거나 준비가 안 됐으면 그 까닭을, 폰 사용을 꺼 두었으면 거절', async () => {
  const off = setup({ roomSummarize: async () => { throw Object.assign(new Error('보내기를 허용하지 않았어요'), { code: 'consent_off' }); } });
  const r = await off({ roomId: 3, afterId: 5 });
  assert.equal(r.ok, false); assert.equal(r.error.code, 'consent_off'); assert.match(r.error.message, /허용하지/);
  let ran = false;
  assert.equal((await setup({ roomSummarize: async () => { ran = true; } }, { remoteAi: false })({ roomId: 3, afterId: 5 })).ok, false);
  assert.equal(ran, false);
});

test('끝내지 못한 요약 줄에는 다시 할 곳을 실어요', () => {
  assert.equal(slimEntry({ id: 'e1', type: 'error', text: '실패', summaryAfter: 5 }).summaryAfter, 5);
  assert.equal('summaryAfter' in slimEntry({ id: 'e2', type: 'error', text: '실패' }), false);
});

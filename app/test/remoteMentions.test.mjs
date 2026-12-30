// 폰 입력칸의 @파일 찾기(원격 요청 ai.mentions, electron/remoteAi.mjs): 자리 하나만 받고, 경로와 폴더인지만 돌려줌
import test from 'node:test';
import assert from 'node:assert/strict';
import { e2ee, openFromSelf, sealToSelf } from '../core/index.mjs';
import { RemoteAi } from '../electron/remoteAi.mjs';

const pair = e2ee.generateKeyPair();
const ME = { userId: 3, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };

function setup(mentions, prefs = { remoteAi: true, remoteApprovals: true }) {
  const sent = [], asked = [];
  const deps = mentions ? { mentions: async (...a) => { asked.push(a); return mentions(...a); } } : {};
  const r = new RemoteAi({ requireSigned: false, send: (m) => sent.push(m), me: () => ME, prefs: () => prefs, deps, timers: { set: (fn) => ({ fn }), clear: () => {} }, log: { info() {}, warn() {}, error() {} } });
  const ask = async (args) => {
    const { id, body } = sealToSelf({ op: 'ai.mentions', args }, ME, { dir: 'p2m' });
    await r.onMessage({ type: 'remote', id, fromSid: 'a'.repeat(24), body });
    return sent.map((m) => openFromSelf(m.body, ME, { id: m.id, dir: 'm2p' }).value).find((v) => v.re === id);
  };
  return { ask, asked };
}

test('작업·채널·새 작업에서 찾고, 틀린 모양과 서비스 봇은 거절', async () => {
  const { ask, asked } = setup(() => [{ path: 'src/a.js', show: 'a.js', dir: false, root: '/Users/me/w' }]);
  for (const args of [{ query: 'a' }, { key: 'solo:claude:k1', roomId: 3, query: '' }, { botId: 7, query: '' }, { roomId: 3, query: 5 }]) assert.equal((await ask(args)).error?.code, 'bad_request', JSON.stringify(args));
  assert.deepEqual(asked, []);
  assert.deepEqual((await ask({ key: 'solo:claude:k1', query: 'a' })).value.items, [{ path: 'src/a.js', dir: false }], '폴더의 절대 경로는 나가지 않음');
  await ask({ roomId: 3 }); await ask({ ai: 'codex', folder: '/w', query: 'x' });
  assert.deepEqual(asked, [[{ key: 'solo:claude:k1' }, 'a'], [{ roomId: 3 }, ''], [{ ai: 'codex', folder: '/w' }, 'x']]);
});

test('많아도 50개까지, 없으면 빈 목록, 폰 사용을 꺼 두었으면 거절', async () => {
  assert.equal((await setup(() => Array.from({ length: 80 }, (_, i) => ({ path: `f${i}` }))).ask({ roomId: 3, query: '' })).value.items.length, 50);
  assert.deepEqual((await setup(() => null).ask({ roomId: 3, query: '' })).value.items, []);
  assert.ok((await setup(() => [{ path: 'a' }], { remoteAi: false }).ask({ roomId: 3, query: '' })).error);
});

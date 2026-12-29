// 새 기기로 옮길 것을 서버에 맡기는 자리의 제한: 한 계정이 서버의 자리를 모두 차지하거나, 확정을 되풀이해 서버를 멈추지 못해요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as e2ee from '../core/e2ee.mjs';
import { carryDigest, carryText } from '../core/keyCarry.mjs';
import { id22, ready, world } from './support/accountWorld.mjs';

const start = (c, email) => c.api('POST', '/api/password/recovery/start', { email });
const raw = async (me) => (await me.api('GET', '/api/me/key-replacement-requests'));

// 확정에 쓸 값. text 를 parts 개 맡겨요.
const put = async (me, r, text, count, doc = id22()) => {
  const parts = [];
  for (let part = 0; part < count; part += 1) { await me.api('POST', '/api/me/key-replacement-carry', { requestId: r.requestId, doc, part, text }); parts.push(e2ee.sha256Hex(text)); }
  const serverId = (await me.api('GET', '/api/health')).serverId;
  const about = { serverId, userId: me.user.id, requestId: r.requestId, publicKey: r.publicKey, signPublicKey: r.signPublicKey, expiresAt: r.expiresAt };
  return { requestId: r.requestId, doc, parts, signature: e2ee.sign(me.vault.me.signKey, carryText({ ...about, digest: carryDigest(parts) })) };
};

test('가진 줄보다 훨씬 많은 것은 맡길 수 없고, 되지 않은 확정은 맡긴 것을 비우며, 확정은 1분에 10번까지다', async (t) => {
  const w = await world(t, { rateLimit: true });
  const me = await w.signup('owner');
  await w.ask(me.email);
  const { requests: [r] } = await raw(me);
  const commit = (body) => me.api('POST', '/api/me/key-replacement-carry/commit', body);
  const big = JSON.stringify({ private: 'a'.repeat(890_000) });
  await assert.rejects(put(me, r, big, 12), { code: 'carry_too_large' });
  // 줄이 아주 많은 조각: 서명이 맞아도 가진 줄보다 훨씬 많으면 받지 않아요.
  const rows = JSON.stringify({ rows: Array.from({ length: 3000 }, (_, i) => ({ id: `x${i}`, h: 'a'.repeat(32), skip: 1 })) });
  const many = await put(me, r, rows, 1);
  await assert.rejects(commit(many), { code: 'bad_carry' });
  // 같은 것을 다시 불러도 조각이 남아 있지 않아요(맡긴 것이 그대로면 확정할 수 있는 값이에요).
  const good = await put(me, r, JSON.stringify({ private: 'x' }), 1);
  await assert.rejects(commit({ ...good, signature: 'A'.repeat(86) }), { code: 'bad_carry' });
  await assert.rejects(commit(good), { code: 'bad_carry' });
  let limited = 0;
  for (let i = 0; i < 12; i += 1) await commit(good).catch((e) => { if (e.status === 429) limited += 1; });
  assert.equal(limited, 12 - 7, '앞의 세 번과 합쳐 열 번까지');
});

test('새 번호로 요청하거나 요청이 끝나면 맡아 둔 자리를 돌려줘, 한 계정이 다른 사람의 승인을 막지 못한다', async (t) => {
  const { w, me } = await ready(t);
  const text = JSON.stringify({ private: 'a'.repeat(890_000) });
  const fill = async () => {
    const { requests: [r] } = await raw(me);
    const doc = id22();
    let n = 0;
    try { for (; n < 60; n += 1) await me.api('POST', '/api/me/key-replacement-carry', { requestId: r.requestId, doc, part: n, text }); } catch (e) { assert.equal(e.code, 'carry_too_large'); }
    return n;
  };
  assert.equal(w.srv.recoveryHeld(), 0);
  await w.ask(me.email);
  const parts = await fill();
  assert.ok(parts >= 5 && parts < 20, `한 사람의 몫만큼만 맡아요(${parts})`);
  const one = w.srv.recoveryHeld();
  assert.ok(one > 0);
  w.later(61e3);
  await start(w.device(), me.email);
  assert.equal(w.srv.recoveryHeld(), one, '번호를 새로 받기만 해서는 비우지 않아요(남이 받아도 하던 승인이 끊기지 않게)');
  w.later(61e3);
  await w.ask(me.email);
  assert.equal(w.srv.recoveryHeld(), 0, '새 번호로 요청하면 바로 비워요');
  await fill();
  w.later(601e3);
  w.srv.purgeRecovery(); // 1분마다 도는 정리
  assert.equal(w.srv.recoveryHeld(), 0, '끝난 요청의 것은 1분 안에 비워요');
});

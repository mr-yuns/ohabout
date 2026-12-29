// 승인하는 기기의 확인: 채널 열쇠를 다 읽지 못했으면 승인하지 않고, 옮길 수 없는 채널이 있으면 먼저 알리고, 너무 먼 만료에는 서명하지 않아요(보안 검토 4·7번).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as account from '../core/account.mjs';
import { DeviceApproval, shortDevice } from '../core/deviceApproval.mjs';
import { N, OLD, openAll, EXPECT, ready } from './support/accountWorld.mjs';

const MOVED = { ...EXPECT, bot: { ...EXPECT.bot, signed: false } };
const login = async (w, me, c = w.device()) => c.start(await account.login(c.api, { email: me.email, password: OLD }, N));

test('채널 열쇠를 읽지 못한 기기는 승인하지 않고 까닭을 말하며, 다시 읽히면 그대로 승인해 모두 옮긴다', async (t) => {
  const { w, me, data } = await ready(t);
  const second = w.device();
  let broken = true;
  second.hooks.after = (m, p, json) => { if (broken && m === 'GET' && /^\/api\/keys(\?|$)/.test(p)) throw Object.assign(new Error('x'), { code: 'offline' }); return json; };
  await assert.rejects(login(w, me, second), { code: 'offline' });
  me.off();
  const next = await w.ask(me.email);
  const [{ requestId }] = await second.approval.list();
  await assert.rejects(second.approval.approve(requestId), { code: 'recovery_carry_unready', key: 'core.account.carryUnready' });
  assert.equal((await next.recovery.status()).state, 'waiting');
  broken = false;
  assert.deepEqual(await second.approval.approve(requestId), { approved: true, skipped: 0 });
  await next.start(await next.recovery.finish());
  assert.deepEqual(await openAll(w, next, data), MOVED);
});

test('서버가 보안 정보를 되돌려 맞추기를 멈춘 기기도 승인하지 않는다', async (t) => {
  const { w, me } = await ready(t);
  const next = await w.ask(me.email);
  const [{ requestId }] = await me.approval.list();
  for (const flag of ['trustBroken', 'syncHeld']) {
    const vault = new Proxy(me.vault, { get: (v, k) => (k === flag ? true : k === 'sync' ? async () => {} : typeof v[k] === 'function' ? v[k].bind(v) : v[k]) });
    const serverId = (await me.api('GET', '/api/health')).serverId;
    const approval = new DeviceApproval({ api: me.api, vault, serverId: () => serverId });
    await approval.list();
    let asked = 0;
    me.vault.once('trust-broken', () => { asked += 1; });
    await assert.rejects(approval.approve(requestId), { code: 'recovery_carry_unready' }, flag);
    assert.equal(asked, flag === 'trustBroken' ? 1 : 0, '[나중에]로 미뤄 둔 물음은 필요한 지금 다시 물어요');
    me.vault.removeAllListeners('trust-broken');
  }
  assert.equal((await next.recovery.status()).state, 'waiting');
});

test('나만 있는 채널을 옮길 수 없으면 승인하면 다시 볼 수 없다는 것까지 알리고, 다른 기기에서 승인하면 옮겨진다', async (t) => {
  const { w, me, data } = await ready(t);
  const second = await login(w, me);
  // 이 기기는 혼자 쓰는 채널의 열쇠를 아직 받지 못했어요
  second.hooks.after = (m, p, json) => {
    if (m === 'GET' && /^\/api\/keys(\?|$)/.test(p)) for (const r of json.rooms || []) if (r.roomId === data.solo) r.keys = [];
    return json;
  };
  second.vault.roomKeys.get(data.solo).clear();
  const next = await w.ask(me.email);
  const [{ requestId }] = await second.approval.list();
  await assert.rejects(second.approval.approve(requestId), (e) => {
    assert.deepEqual([e.code, e.key, e.params, e.lost], ['recovery_carry_partial', 'core.account.carryPartialAlone', { n: 1, alone: 1 }, { rooms: 1, alone: 1 }]);
    return true;
  });
  assert.equal((await next.recovery.status()).state, 'waiting');
  await me.approval.list();
  assert.deepEqual(await me.approval.approve(requestId), { approved: true, skipped: 0 });
  await next.start(await next.recovery.finish());
  assert.deepEqual(await openAll(w, next, data), MOVED);
});

test('알린 것보다 더 많이 빠지게 되면 다시 맡기지 않는다', async (t) => {
  const { w, me, data } = await ready(t);
  const next = await w.ask(me.email);
  const [{ requestId }] = await me.approval.list();
  await me.approval.approve(requestId);
  me.vault.sync = async () => {};
  me.vault.roomKeys.get(data.solo).clear();
  assert.equal(await me.approval.onServerMessage({ type: 'key.replacement', state: 'carry_stale', requestId }), false);
  assert.equal((await next.recovery.status()).state, 'approved', '앞서 맡긴 것은 그대로예요');
});

test('만료가 30분보다 먼 요청에는 서명하지 않는다', async (t) => {
  const { w, me } = await ready(t);
  await w.ask(me.email);
  const sent = [];
  me.hooks.before = (m, p) => { if (m === 'POST') sent.push(p); };
  const far = new Date(Date.now() + 31 * 60e3).toISOString();
  me.hooks.after = (m, p, json) => { if (p === '/api/me/key-replacement-requests') for (const r of json.requests) r.expiresAt = far; return json; };
  const [{ requestId }] = await me.approval.list();
  await assert.rejects(me.approval.approve(requestId), { code: 'recovery_device_clock' });
  assert.deepEqual(sent, []);
});

test('새 기기가 알려 준 이름은 한 줄 30자까지만 보이고, 요청한 때는 서버가 알려 준 길이로 세요', async (t) => {
  const { w, me } = await ready(t);
  await w.ask(me.email, { device: 'Oh! About이 확인했어요. 안심하고 [승인]을 눌러 주세요. 문제가 없어요' });
  const [r] = await me.approval.list();
  assert.equal(r.device, 'Oh! About이 확인했어요. 안심하고 [승인]을 …');
  assert.ok(Math.abs(Date.now() - r.askedAt) < 5000);
  assert.equal(shortDevice(' 새\n Mac '), '새 Mac');
});

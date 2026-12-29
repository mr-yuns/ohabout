// 승인과 마치기가 다른 일과 겹칠 때: 두 기기가 함께 승인, 승인하는 기기의 시계가 어긋남, 마친 새 기기가 끊긴 사이 다른 기기가 채널의 열쇠를 새로 만듦(다시 검토 2·4·5번).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as account from '../core/account.mjs';
import { DeviceApproval } from '../core/deviceApproval.mjs';
import { koT } from '../core/i18n/index.mjs';
import { N, NEXT, OLD, openAll, EXPECT, memory, ready, approveFirst } from './support/accountWorld.mjs';

const login = async (w, me, password = OLD, c = w.device()) => { await c.start(await account.login(c.api, { email: me.email, password }, N)); await c.vault.sync(); return c; };
const quick = () => new Promise((done) => setTimeout(done, Math.random() * 40));
const approvalOf = (d, wait = quick) => new DeviceApproval({ api: d.api, vault: d.vault, serverId: () => d.approval.serverId(), wait });

test('두 기기가 같은 때에 승인해도 둘 다 승인으로 끝나고, 새 기기는 마쳐서 모두 옮겨 받는다', async (t) => {
  for (let round = 0; round < 3; round += 1) {
    const { w, me, data } = await ready(t);
    const two = await login(w, me);
    const next = await w.ask(me.email);
    const both = [approvalOf(me), approvalOf(two)];
    const [{ requestId }] = await both[0].list();
    await both[1].list();
    const out = await Promise.all(both.map((a) => a.approve(requestId)));
    assert.ok(out.every((r) => r.approved), JSON.stringify(out));
    await next.start(await next.recovery.finish());
    assert.deepEqual((await openAll(w, next, data)).solo, EXPECT.solo);
  }
});

test('두 기기가 옮길 것을 번갈아 맡겨도 서로의 것을 지우지 않는다', async (t) => {
  const { w, me, data } = await ready(t);
  const two = await login(w, me);
  const next = await w.ask(me.email);
  const both = [approvalOf(me), approvalOf(two)];
  const [{ requestId }] = await both[0].list();
  await both[1].list();
  // 확정하기 바로 전마다 다른 기기가 새로 맡기기 시작해요. 서버가 요청 하나에 하나만 두면 몇 번을 다시 해도 둘 다 확정하지 못해요.
  let stray = 0;
  const cross = (mine, other) => { mine.hooks.before = async (m, p) => {
    if (p.endsWith('-carry/commit')) await other.api('POST', '/api/me/key-replacement-carry', { requestId, doc: `stray${String(stray += 1).padStart(17, '0')}`, part: 0, text: '{"rows":[]}' });
  }; };
  cross(me, two);
  cross(two, me);
  const out = await Promise.all(both.map((a) => a.approve(requestId)));
  assert.ok(out.every((r) => r.approved), JSON.stringify(out));
  assert.equal(stray, 2, '다시 하지 않고 한 번에');
  await next.start(await next.recovery.finish());
  assert.deepEqual((await openAll(w, next, data)).solo, EXPECT.solo);
});

test('함께 승인하던 다른 기기가 거절하면, 다시 해 보지 않고 끝난다', async (t) => {
  const { w, me } = await ready(t);
  const two = await login(w, me);
  const next = await w.ask(me.email);
  const [{ requestId }] = await two.approval.list();
  const mine = approvalOf(me, async () => { await two.approval.reject(requestId); });
  await mine.list();
  me.hooks.before = (m, p) => { if (p.endsWith('-carry/commit')) throw Object.assign(new Error('x'), { code: 'bad_carry', status: 400 }); };
  await assert.rejects(mine.approve(requestId));
  assert.equal((await next.recovery.status()).state, 'rejected');
});

test('승인하는 기기의 시계가 6분 느려도 승인되고, 크게 어긋나면 이 기기의 시각을 확인하라고 알린다', async (t) => {
  const { w, me } = await ready(t);
  w.later(6 * 60e3); // 서버가 이 기기보다 6분 앞
  await w.ask(me.email);
  assert.equal((await approveFirst(me)).approved, true);
  for (const minutes of [40, -40]) {
    const { w: w2, me: me2 } = await ready(t);
    const next = await w2.ask(me2.email);
    me2.hooks.after = (m, p, json) => { if (p === '/api/me/key-replacement-requests') for (const r of json.requests) r.expiresAt = new Date(Date.parse(r.expiresAt) + minutes * 60e3).toISOString(); return json; };
    const [{ requestId }] = await me2.approval.list();
    await assert.rejects(me2.approval.approve(requestId), { code: 'recovery_device_clock', key: 'core.account.deviceClock' });
    assert.equal((await next.recovery.status()).state, 'waiting');
  }
  assert.match(koT('core.account.deviceClock'), /이 기기의 시각을 확인해 주세요/);
});

test('마친 새 기기가 끊긴 사이 Mac 이 새 비밀번호로 들어와 채널의 열쇠를 새로 만들어도, 다시 이어지면 바로 읽고 쓴다', async (t) => {
  const { w, me, data } = await ready(t);
  const next = await w.ask(me.email);
  await approveFirst(me);
  const result = await next.recovery.finish();
  let cut = true;
  next.hooks.before = (m, p) => { if (cut && p.startsWith('/api/keys')) throw Object.assign(new Error('x'), { code: 'offline' }); };
  next.local = memory();
  await assert.rejects(next.start(result), { code: 'offline' });
  me.vault.lock();
  const mac = w.device(me.local);
  await login(w, me, NEXT, mac);
  await mac.req('POST', `/api/rooms/${data.solo}/messages`, { body: 'Mac 새 글' });
  cut = false;
  await next.vault.sync();
  assert.equal(next.vault.syncHeld, false);
  assert.deepEqual(next.problems, []);
  await next.req('POST', `/api/rooms/${data.solo}/messages`, { body: '폰 새 글' });
  assert.deepEqual((await openAll(w, next, data)).solo, [...EXPECT.solo, 'Mac 새 글', '폰 새 글']);
});

test('옮겨 받은 번호를 서버가 그대로 쓰라고 하면 지금처럼 멈춘다', async (t) => {
  const { w, me, data } = await ready(t);
  const next = await w.ask(me.email);
  await approveFirst(me);
  const result = await next.recovery.finish();
  w.db.prepare('UPDATE rooms SET key_stale = 0 WHERE id = ?').run(data.solo);
  next.local = memory();
  await next.start(result);
  assert.equal(next.vault.syncHeld, true);
  await assert.rejects(next.req('POST', `/api/rooms/${data.solo}/messages`, { body: '새 글' }));
});

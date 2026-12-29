// 새 기기 로그인 요청을 막거나 거두는 일: [거절]은 지금 번호에 걸리고, 승인한 뒤에도 거둘 수 있어요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as account from '../core/account.mjs';
import { carryDigest } from '../core/keyCarry.mjs';
import { N, OLD, NEXT, ready, approveFirst } from './support/accountWorld.mjs';

const start = (c, email) => c.api('POST', '/api/password/recovery/start', { email });
const finish = (w, c, email, code = w.code(email)) => account.finishPasswordRecovery(c.api, { email, code, newPassword: NEXT }, N);
const raw = async (me) => (await me.api('GET', '/api/me/key-replacement-requests'));
const socket = (me) => new Promise((done, fail) => {
  const ws = new WebSocket(`${me.base.replace('http', 'ws')}/ws`);
  const got = [];
  ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token: me.token, proto: 3 }));
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.type === 'hello') done({ got, close: () => ws.close() }); if (m.type === 'key.replacement') got.push([m.state, !!m.quiet]); };
  ws.onerror = fail;
});

test('보는 사이 새 번호를 받았거나 같은 번호로 요청을 다시 만들었어도 [거절]은 지금 번호를 막는다', async (t) => {
  const { w, me } = await ready(t);
  for (const again of ['새 번호', '같은 번호']) {
    w.later(61e3);
    await w.ask(me.email);
    const [shown] = await me.approval.list();
    const other = w.device();
    if (again === '새 번호') { w.later(61e3); await start(other, me.email); } else {
      await account.createDeviceRecovery(other.api, { email: me.email, code: w.code(me.email), newPassword: NEXT, device: 'x' }, N);
    }
    // 두 번째는 앞서 거절한 지 7일이 안 돼 지금 비밀번호가 있어야 해요.
    if (again === '같은 번호') await assert.rejects(me.approval.reject(shown.requestId), { code: 'password_required' });
    await me.approval.reject(shown.requestId, ...(again === '같은 번호' ? [{ email: me.email, password: OLD }] : []));
    assert.deepEqual((await raw(me)).requests, [], again);
    await assert.rejects(finish(w, other, me.email), { code: 'bad_recovery_code' }, again);
    await assert.rejects(account.createDeviceRecovery(other.api, { email: me.email, code: w.code(me.email), newPassword: NEXT, device: 'x' }, N), { code: 'bad_recovery_code' }, again);
    // 막을 번호가 더 없으면 비밀번호를 묻지 않고 이미 끝났다고 알려요.
    await assert.rejects(me.approval.reject(shown.requestId), { code: 'replacement_request_stale' });
  }
});

test('새 번호를 보낸 것만으로는 앞 요청이 끝나지 않고, 새 번호가 맞으면 끝나 보고 있던 화면과 기다리던 기기가 바로 안다', async (t) => {
  const { w, me } = await ready(t);
  me.base = w.base;
  const s = await socket(me);
  t.after(s.close);
  const first = await w.ask(me.email);
  w.later(61e3);
  await start(w.device(), me.email);
  assert.equal((await first.recovery.status()).state, 'waiting', '이메일만 아는 남이 끊지 못해요');
  assert.equal((await raw(me)).requests.length, 1);
  await w.device().api('POST', '/api/password/recovery/check', { email: me.email, code: w.code(me.email) });
  assert.deepEqual(await first.recovery.status(), { state: 'expired' });
  assert.deepEqual((await raw(me)).requests, []);
  for (let i = 0; i < 100 && s.got.length < 2; i += 1) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(s.got, [['waiting', false], ['gone', false]]);
});

test('같은 번호로 요청을 되풀이해 만들어도 알림은 세 번까지만이고, 그 뒤로는 화면만 다시 읽게 한다', async (t) => {
  const { w, me } = await ready(t);
  me.base = w.base;
  const s = await socket(me);
  t.after(s.close);
  const c = await w.ask(me.email);
  for (let i = 0; i < 4; i += 1) await account.createDeviceRecovery(c.api, { email: me.email, code: w.code(me.email), newPassword: NEXT, device: 'x' }, N);
  const waiting = () => s.got.filter(([state]) => state === 'waiting').map(([, quiet]) => quiet);
  for (let i = 0; i < 100 && waiting().length < 5; i += 1) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(waiting(), [false, false, false, true, true]);
});

test('승인한 뒤에도 새 기기가 마치기 전이면 거둘 수 있고, 맡긴 것과 번호가 함께 막힌다', async (t) => {
  const { w, me } = await ready(t);
  const next = await w.ask(me.email);
  await approveFirst(me);
  const { requests, approved } = await raw(me);
  assert.deepEqual([requests, approved.map((r) => r.device)], [[], ['New Mac']]);
  await me.approval.reject(approved[0].requestId);
  assert.deepEqual((await raw(me)).approved, []);
  await assert.rejects(next.recovery.finish(), { code: 'recovery_device_expired' });
  await assert.rejects(next.api('POST', '/api/password/recovery/device-carry', { requestId: approved[0].requestId, digest: 'a'.repeat(64), part: 0 }), { code: 'replacement_request_stale' });
  await assert.rejects(finish(w, next, me.email), { code: 'bad_recovery_code' });
  assert.ok(await me.api('GET', '/api/me'), '쓰던 기기는 그대로 로그인돼 있어요');
});

test('승인한 뒤 주인이 비밀번호를 바꾸면 새 기기는 옮길 것도 받지 못한다', async (t) => {
  const { w, me } = await ready(t);
  const next = await w.ask(me.email);
  await approveFirst(me);
  const [{ requestId }] = (await raw(me)).approved;
  const status = await next.api('POST', '/api/password/recovery/device-status', { requestId });
  assert.equal(status.state, 'approved');
  const { privateKey, signKey } = me.vault.me;
  await account.sendPasswordRequest(me.api, { method: 'PATCH', path: '/api/me', body: { currentPassword: OLD, newPassword: `${OLD}2` } }, { email: me.email, privateKey, signKey, ...N });
  assert.deepEqual(await next.api('POST', '/api/password/recovery/device-status', { requestId }), { state: 'expired' });
  await assert.rejects(next.api('POST', '/api/password/recovery/device-carry', { requestId, digest: carryDigest(status.carry.parts), part: 0 }), { code: 'replacement_request_stale' });
});

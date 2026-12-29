// Mac 이 꺼져 있을 때의 사용 한도: 폰이 계정에 남은 값(core/accountUsage.mjs)을 받아 자기 값과 견줘 새것을 써요.
// 열 때·앞에 올 때·알림 때 받기, 로그아웃하면 지움, 옛 서버, 화면이 다시 그려짐.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { MobileRoom } from '../src/bridge/session.js';
import { lastUsageKey, saveLastUsage, sealUsage } from '../../app/core/accountUsage.mjs';
import { load, phone as openPhone } from './support/screen.mjs';
import { N, fakeServer, fakeSockets, memoryBackends, memoryPrefs, memorySecure } from './support/fakes.mjs';

const { UsageRing, lastLimits } = await load('ui/AiLimits.jsx');
const rooms = new Set();
after(() => { for (const room of rooms) room.conn.disconnect(); });
const settle = () => new Promise((r) => setTimeout(r, 30));
const MIN = 60e3;
const values = (used, resetsAt = null) => ({ warnAt: 80, platform: 'claude', platforms: [{ id: 'claude', name: 'Claude Code', source: true, limits: [{ label: '5시간', win: { key: 'fiveHour' }, used, resetsAt }] }] });

/** 로그인한 폰과, 계정 설정을 주는 서버. skew: 서버 시계가 이 폰보다 얼마나 빠른지 */
async function phone({ skew = 0, live = true } = {}) {
  const fake = fakeServer();
  await fake.addUser('a@example.com', 'correct-horse-1');
  const s = { entry: null, old: false, hold: null };
  const send = async (url, init) => {
    if (new URL(url).pathname !== '/api/me/settings') return fake.fetch(url, init);
    const answer = JSON.stringify({ settings: s.entry && !s.old ? { aiUsage: s.entry } : {}, ...(s.old ? {} : { now: new Date(Date.now() + skew).toISOString() }) });
    await s.hold;
    return new Response(answer, { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const sockets = fakeSockets();
  const prefs = memoryPrefs();
  const backends = memoryBackends();
  const room = new MobileRoom({ secure: memorySecure(), prefs, openBackend: (n) => backends.open(n), dropBackend: (n) => backends.drop(n), fetch: send, WebSocket: sockets.FakeSocket, kdf: { N, minN: N } });
  rooms.add(room);
  const user = await room.login('a@example.com', 'correct-horse-1');
  const key = lastUsageKey(room.serverUrl, user.id);
  await settle();
  if (live) { sockets.list.at(-1).open(); await settle(); }
  const seal = (used, ago, resetsAt, by = 'mac') => ({ value: { body: sealUsage(values(used, resetsAt), room.vault.me, { by, at: Date.now() - ago }) },
    updatedAt: new Date(Date.now() + skew - ago + 1000).toISOString(), chosenAt: new Date(Date.now() + skew - ago).toISOString() });
  const own = (used, ago, by = 'mac') => saveLastUsage(prefs, key, { by, at: Date.now() - ago, data: values(used) }); // 이 폰이 Mac 에게 받은 값
  const used = () => lastLimits(room)?.data.platforms[0].limits[0].used ?? null;
  /** 계정의 값이 바뀌고 알림이 옴 */
  const changed = async (entry) => {
    s.entry = entry;
    sockets.list.at(-1).fire('message', { data: JSON.stringify({ type: 'settings.changed', key: 'aiUsage', ...(entry || { value: null, updatedAt: new Date().toISOString() }) }) });
    await settle();
  };
  return { s, room, user, prefs, key, sockets, seal, own, used, changed };
}

for (const skew of [0, 45 * MIN, -45 * MIN]) {
  test(`이어질 때·앞에 올 때·알림 때 받아 새것을 써요(서버 시계 ${skew / MIN}분)`, async () => {
    const p = await phone({ skew, live: false });
    p.own(12, 8 * 60 * MIN); // 아침에 본 값
    p.s.entry = p.seal(64, 20 * MIN);
    p.sockets.list.at(-1).open();
    await settle();
    assert.equal(p.used(), 64);
    assert.ok(Math.abs(Date.now() - 20 * MIN - lastLimits(p.room).at) < 2000, '언제 값인지는 이 폰의 시계로');
    p.s.entry = p.seal(70, 5 * MIN);
    p.room.foreground();
    await settle();
    assert.equal(p.used(), 70);
    await p.changed(p.seal(81, 0));
    assert.equal(p.used(), 81);
    await p.changed(p.seal(30, 60 * MIN));
    assert.equal(p.used(), 81, '늦게 온 옛 값');
    p.own(90, 0);
    p.room.foreground();
    await settle();
    assert.equal(p.used(), 90, '이 폰이 더 새로 받은 값');
  });
}

test('다시 채워질 시각이 지났으면 0%, 설정을 꺼 지웠으면 계정에서 받은 값만 지워요. 옛 서버면 지금처럼', async () => {
  const p = await phone();
  await p.changed(p.seal(100, 60 * MIN, new Date(Date.now() - MIN).toISOString()));
  assert.equal(p.used(), 0);
  await p.changed(null);
  assert.equal(p.used(), null);
  p.own(12, 60 * MIN);
  await p.changed({ value: { body: 's1.usage.5.v1.a.b.c.v1.d.e' }, updatedAt: new Date().toISOString() });
  assert.equal(p.used(), 12, '열 수 없는 값');
  p.s.old = true;
  p.room.foreground();
  await settle();
  assert.equal(p.used(), 12);
});

test('로그아웃하면 지워지고, 그 전에 물은 답이 늦게 와도 다시 남지 않아요', async () => {
  const p = await phone();
  p.s.entry = p.seal(64, MIN);
  p.room.foreground();
  await settle();
  assert.equal(p.used(), 64);
  let release;
  p.s.hold = new Promise((r) => { release = r; });
  p.room.foreground();
  const key = p.key;
  assert.ok(p.prefs.get(key));
  await p.room.logout();
  release();
  await settle();
  assert.equal(p.prefs.get(key), null);
});

test('받는 사이에 또 바뀌면 한 번 더 받아요', async () => {
  const p = await phone();
  let release;
  p.s.entry = p.seal(20, 2 * MIN);
  p.s.hold = new Promise((r) => { release = r; });
  p.room.foreground();
  await p.changed(p.seal(40, MIN));
  p.s.hold = null;
  release();
  await settle();
  assert.equal(p.used(), 40);
});

test('폰에서 쓰기를 끈 것을 알게 되면 그 Mac 에게 받은 값을 지우고, 다른 Mac 의 값이 있으면 그 값. 다시 켜면 계정에서 다시 받아요', async () => {
  const p = await phone();
  const remote = p.room.remote;
  const sid = 'a'.repeat(16);
  remote.deviceOf.set(sid, 'mac');
  p.own(20, 60 * MIN, 'other');
  p.own(70, MIN);
  assert.equal(p.used(), 70);
  let drawn = 0;
  p.room.on('aiUsage', () => { drawn += 1; });
  p.s.entry = p.seal(71, 0); // 그 Mac 이 아직 지우지 못한 계정의 값
  remote.phoneOff.add(sid);
  remote.emit('phoneUse', { sid, device: 'mac', off: true });
  await settle();
  assert.equal(p.used(), 20);
  assert.ok(drawn > 0);
  remote.phoneOff.delete(sid);
  remote.emit('phoneUse', { sid, device: 'mac', off: false });
  await settle();
  assert.equal(p.used(), 71);
});

test('Mac 이 꺼져 있을 때 계정의 값이 오면 고리가 다시 그려져요', async (t) => {
  const p = await phone();
  p.own(12, 8 * 60 * MIN);
  const c = await openPhone(t);
  await c.open(UsageRing, { room: p.room, data: null });
  assert.equal(c.text(), '12');
  await p.changed(p.seal(64, MIN));
  await c.settle();
  assert.equal(c.text(), '64');
});

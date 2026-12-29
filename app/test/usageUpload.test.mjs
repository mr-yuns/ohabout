// 이 Mac 이 아는 사용 한도를 계정에 남기기(electron/usageUpload.mjs)와 폰이 새것을 고르기(core/accountUsage.mjs).
// 언제 올리나(바뀐 때만·5분·경고를 넘은 때·끄는 순간), 두 Mac, 시계가 다른 기기, 로그아웃, 설정 끄기, 옛 서버, 서버가 보는 것.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as e2ee from '../core/e2ee.mjs';
import { cleanSetting } from '../core/settings.mjs';
import { dropLastUsage, lastUsageKey, openUsage, readLastUsage, saveLastUsage, sealUsage, takeAccountUsage, usageCrossed, usageReadAt, usageSignature } from '../core/accountUsage.mjs';
import { sealAtRest } from '../core/sealed.mjs';
import { createRemoteLimits, LIMITS_LAG_MS } from '../electron/remoteLimits.mjs';
import { UsageUpload, USAGE_SETTLE_MS, USAGE_UPLOAD_MS } from '../electron/usageUpload.mjs';

const MIN = 60e3;
const T0 = Date.parse('2026-12-24T03:00:00.000Z');
const pair = e2ee.generateKeyPair();
const signer = e2ee.generateSignKeyPair();
const me = { userId: 7, publicKey: pair.publicKey, privateKey: pair.privateKey, signKey: signer.signKey, signPublicKey: signer.signPublicKey };
const KEY = lastUsageKey('https://a.example.com', 7);
const err = (status, code) => Object.assign(new Error(code), { status, code });
const drain = async () => { for (let i = 0; i < 12; i += 1) await new Promise((r) => setImmediate(r)); };
const values = (used, over = {}) => ({ warnAt: 80, platform: 'claude', platforms: [{ id: 'claude', name: 'Claude Code', source: true, limits: [{ label: '5시간', win: { key: 'fiveHour' }, used, resetsAt: '2026-12-24T07:00:00.000Z' }] }], ...over });
const usedOf = (entry) => openUsage(entry.value.body, me).data.platforms[0].limits[0].used;
const memory = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (k, v) => (v ? m.set(k, v) : m.delete(k)) }; };

/** 시각을 멈춰 두고 도는 작은 방 서버(server.js 의 putUsage 와 같은 규칙, 실제 서버는 server/test/accountUsage.test.js)와 Mac 들 */
function world(t, { old = false } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 });
  const s = { entry: null, puts: [], gets: 0, macs: [], down: false, hang: false };
  const tell = (value) => { for (const m of s.macs) m.up.onMessage({ type: 'settings.changed', key: 'aiUsage', updatedAt: '', ...(value || { value: null }) }); };
  const api = async (method, path, b) => {
    if (s.hang) return new Promise(() => {});
    if (s.down) throw err(503, 'busy');
    if (method === 'GET') { s.gets += 1; return { settings: s.entry ? { aiUsage: s.entry } : {}, now: new Date().toISOString() }; }
    if (old) throw err(404, 'unknown_setting');
    const c = cleanSetting('aiUsage', b.value);
    assert.ok(c.ok);
    if (!c.value.body) {
      if (!s.entry || s.entry.updatedAt !== b.baseUpdatedAt) return { ...s.entry, stale: true };
      s.puts.push('지움'); s.entry = null; tell(null);
      return { value: null, stale: false };
    }
    if (s.entry && Date.now() - b.chosenAgo < Date.parse(s.entry.chosenAt || s.entry.updatedAt) - 15e3) return { ...s.entry, stale: true };
    s.entry = { value: c.value, updatedAt: new Date().toISOString(), chosenAt: new Date(Date.now() - b.chosenAgo).toISOString() };
    s.puts.push(usedOf(s.entry));
    tell(s.entry);
    return { ...s.entry, stale: false };
  };
  // skew: 이 Mac 의 시계가 서버보다 얼마나 빠른지
  const mac = (name, skew = 0) => {
    const m = { on: true, me, online: true, busy: false, snap: null, reads: 0 };
    m.up = new UsageUpload({ api, me: () => m.me, device: () => name, enabled: () => m.on, online: () => m.online, busy: () => m.busy, now: () => Date.now() + skew,
      snapshot: (since) => { m.reads += 1; return m.snap && m.snap.at >= since ? m.snap : null; } });
    m.read = async (data, { ago = 0 } = {}) => { m.snap = { at: Date.now() + skew - ago, data: typeof data === 'number' ? values(data) : data }; m.up.note(); await s.pass(USAGE_SETTLE_MS); };
    s.macs.push(m);
    return m;
  };
  s.pass = async (ms) => { await drain(); t.mock.timers.tick(ms); await drain(); };
  return { s, mac };
}

test('바뀌었을 때만, 많아도 5분에 한 번 올리고, 5분이 지나면 그때의 값을 올려요', async (t) => {
  const { s, mac } = world(t);
  const A = mac('A');
  await A.read(10);
  assert.deepEqual(s.puts, [10]);
  await s.pass(10 * MIN);
  await A.read(values(10, { platforms: [{ ...values(10).platforms[0], limits: [{ ...values(10).platforms[0].limits[0], resetsAt: '2026-12-24T07:00:00.412Z' }] }] }));
  assert.deepEqual(s.puts, [10], '같은 값을 다시 읽은 것은 올리지 않음(다시 채워질 시각의 밀리초 차이도)');
  await A.read(20);
  await s.pass(MIN); await A.read(21);
  await s.pass(MIN); await A.read(22);
  assert.deepEqual(s.puts, [10, 20]);
  await s.pass(USAGE_UPLOAD_MS);
  assert.deepEqual(s.puts, [10, 20, 22], '기다린 뒤에는 마지막 값 하나만');
  await s.pass(60 * MIN);
  assert.equal(s.puts.length, 3);
});

test('경고 기준이나 100% 를 새로 넘으면 기다리지 않고, 넘은 채 더 쓰는 것은 기다려요', async (t) => {
  const { s, mac } = world(t);
  const A = mac('A');
  await A.read(70);
  await A.read(81);
  assert.deepEqual(s.puts, [70, 81]);
  await A.read(90);
  assert.deepEqual(s.puts, [70, 81]);
  await A.read(100);
  assert.deepEqual(s.puts, [70, 81, 100]);
  const now = Date.parse('2026-12-24T08:00:00Z');
  assert.equal(usageCrossed(values(100), values(85), now), true, '그사이 다시 채워진 한도는 0 에서 오른 것');
  assert.equal(usageCrossed(values(85), values(85, { warnAt: 90 }), T0), false);
  assert.equal(usageCrossed(null, values(85), T0), true);
});

test('함께 읽는 플랫폼은 모아 한 번에 올리되, 느린 조회를 끝없이 기다리지 않아요', async (t) => {
  const { s, mac } = world(t);
  const A = mac('A');
  A.busy = true;
  await A.read(10);
  await s.pass(5000);
  assert.deepEqual(s.puts, []);
  for (let i = 0; i < 12; i += 1) await s.pass(1000);
  assert.deepEqual(s.puts, [10]);
});

test('끄는 순간·잠자기: 5분을 기다리던 값을 바로 올리고, 올릴 것이 없으면 요청하지 않고, 서버가 답하지 않아도 1.5초만 기다려요', async (t) => {
  const { s, mac } = world(t);
  const A = mac('A');
  await A.read(10);
  await A.read(20);
  assert.deepEqual(s.puts, [10]);
  await A.up.flush();
  assert.deepEqual(s.puts, [10, 20]);
  const gets = s.gets;
  await A.up.flush();
  assert.deepEqual([s.puts.length, s.gets], [2, gets]);
  await A.read(30);
  s.hang = true;
  let done = false;
  const quitting = A.up.flush().then(() => { done = true; });
  await s.pass(1400);
  assert.equal(done, false);
  await s.pass(100);
  await quitting;
  assert.equal(done, true);
});

test('실패하면 다음 때에 다시, 끊겨 있으면 이어질 때 올려요', async (t) => {
  const { s, mac } = world(t);
  const A = mac('A');
  s.down = true;
  await A.read(10);
  s.down = false;
  assert.deepEqual(s.puts, []);
  await s.pass(USAGE_UPLOAD_MS);
  assert.deepEqual(s.puts, [10]);
  A.online = false;
  await s.pass(USAGE_UPLOAD_MS);
  await A.read(30);
  assert.deepEqual(s.puts, [10]);
  A.online = true;
  A.up.connected();
  await s.pass(0);
  assert.deepEqual(s.puts, [10, 30]);
});

test('로그아웃·계정 바꾸기: 기다리던 값도 도는 중이던 일도 올리지 않고, 그 전에 읽은 값은 다음 계정에 올리지 않아요', async (t) => {
  const { s, mac } = world(t);
  const A = mac('A');
  await A.read(10);
  await A.read(20);
  await s.pass(1000);
  A.up.stop();
  await s.pass(10 * MIN);
  await A.up.flush();
  assert.deepEqual(s.puts, [10]);
  A.up.connected();
  A.up.settingsChanged();
  await s.pass(10 * MIN);
  assert.deepEqual(s.puts, [10], '앞 계정에서 읽은 값');
  // 서버에 묻는 사이에 로그아웃
  A.snap = { at: Date.now(), data: values(40) };
  A.up.note();
  t.mock.timers.tick(USAGE_SETTLE_MS);
  A.up.stop();
  await s.pass(10 * MIN);
  assert.deepEqual(s.puts, [10]);
  await A.read(50);
  assert.deepEqual(s.puts, [10, 50], '다시 로그인한 뒤에 읽은 값부터');
});

test('설정 "폰에서 쓰기"를 끄면 올리지 않고 이 Mac 이 올린 것을 지우되, 다른 Mac 이 올린 것은 둬요', async (t) => {
  const { s, mac } = world(t);
  const A = mac('A');
  const B = mac('B');
  await A.read(10);
  A.on = false; A.up.settingsChanged();
  await s.pass(0);
  assert.deepEqual([s.puts, s.entry], [[10, '지움'], null]);
  await A.read(90);
  await A.up.flush();
  assert.equal(s.entry, null);
  await B.read(33);
  A.up.connected();
  await s.pass(0);
  assert.equal(usedOf(s.entry), 33);
  A.on = true; A.up.settingsChanged();
  await s.pass(USAGE_SETTLE_MS);
  assert.equal(usedOf(s.entry), 90, '다시 켜면 받아 둔 값을 올림');
  // 끊긴 채 끄면 이어질 때 지움
  A.online = false; A.on = false; A.up.settingsChanged();
  await s.pass(0);
  assert.ok(s.entry);
  A.online = true; A.up.connected();
  await s.pass(0);
  assert.equal(s.entry, null);
});

test('두 Mac: 더 새로 읽은 값이 이기고(시계가 한 시간 빠르거나 느려도), 기본 플랫폼은 그 값을 올린 Mac 의 것. 같은 값이면 다시 올리지 않아요', async (t) => {
  const { s, mac } = world(t);
  const A = mac('A', 60 * MIN); // 시계가 빠른 Mac
  const B = mac('B', -60 * MIN);
  await A.read(10);
  await s.pass(10 * MIN);
  await B.read(values(20, { platform: 'codex' }));
  assert.deepEqual([usedOf(s.entry), openUsage(s.entry.value.body, me).data.platform], [20, 'codex']);
  await A.read(5, { ago: 5 * MIN });
  assert.equal(usedOf(s.entry), 20, '전에 읽어 둔 값은 늦게 올려도 지지 않음');
  await s.pass(10 * MIN);
  const n = s.puts.length;
  await A.read(values(20, { platform: 'codex' }));
  assert.equal(s.puts.length, n, '다른 Mac 이 이미 남긴 값과 같음');
  await A.read(25);
  assert.deepEqual([usedOf(s.entry), openUsage(s.entry.value.body, me).data.platform], [25, 'claude']);
});

test('두 Mac 이 저마다 경고를 넘은 채 쓰고 있어도 5분에 한 번씩만 올려요. 새로 넘은 것은 바로', async (t) => {
  const { s, mac } = world(t);
  const A = mac('A');
  const B = mac('B');
  const only = (id, used) => values(used, { platform: id, platforms: [{ ...values(used).platforms[0], id }] });
  for (let i = 0; i < 30; i += 1) { // 30분 동안 1분마다 둘 다 새 값을 읽음
    await A.read(only('claude', 85 + i / 10));
    await B.read(only('codex', 90 + (i % 2)));
    await s.pass(MIN - 2 * USAGE_SETTLE_MS);
  }
  assert.ok(s.puts.length <= 13, `${s.puts.length}번 올림`);
  const n = s.puts.length;
  await A.read(only('claude', 100));
  assert.equal(s.puts.length, n + 1, '이 Mac 이 올린 값보다 단계가 오름');
  // 앱을 다시 켠 Mac 은 계정에 남은 자기 값과 견줘요
  await s.pass(6 * MIN);
  await A.read(only('claude', 100));
  const again = mac('A');
  await again.read(only('claude', 101));
  await s.pass(MIN);
  const m = s.puts.length;
  await again.read(only('claude', 102));
  assert.equal(s.puts.length, m);
});

test('옛 서버: 한 번 거절되면 다시 이어질 때까지 보내지 않아요', async (t) => {
  const { s, mac } = world(t, { old: true });
  const A = mac('A');
  await A.read(10);
  const reads = A.reads;
  await A.read(99);
  await A.up.flush();
  assert.equal(A.reads, reads);
  assert.equal(s.entry, null);
});

test('서버가 보는 것: 잠긴 글뿐. 다른 칸·평문은 버리거나 받지 않고, 이메일·요금제는 잠근 글에도 없어요', () => {
  const body = sealUsage({ ...values(42), email: 'me@example.com', plan: 'max', platforms: [{ ...values(42).platforms[0], account: 'me@example.com', plan: 'max' }] }, me, { by: 'A', at: T0 });
  assert.deepEqual(cleanSetting('aiUsage', { body, email: 'me@example.com', platforms: [] }), { ok: true, value: { body } });
  assert.doesNotMatch(Buffer.from(body.split('.').join(''), 'base64url').toString('latin1'), /claude|Claude|fiveHour/);
  assert.doesNotMatch(JSON.stringify(openUsage(body, me)), /example\.com|max/);
  for (const value of [null, [], {}, 'x', { body: 5 }, { body: 'claude 42%' }, { body: body.replace('s1.usage', 's1.memo') }, { body: `${body}${'a'.repeat(40_000)}` }]) assert.equal(cleanSetting('aiUsage', value).ok, false, JSON.stringify(value)?.slice(0, 40));
  const other = e2ee.generateKeyPair();
  assert.equal(openUsage(body, { userId: 7, publicKey: other.publicKey, privateKey: other.privateKey }), null, '비밀번호를 다시 정해 열쇠가 바뀜');
  assert.equal(openUsage(body, { ...me, userId: 8 }), null);
  assert.equal(openUsage(body, null), null);
  // 공개 열쇠만 아는 쪽(서버)이 지어낸 값은 받지 않아요
  const fake = (extra) => sealAtRest({ by: 'A', at: T0, data: values(100), ...extra }, { userId: 7, publicKey: pair.publicKey }, { key: 'usage:mine', rev: T0 });
  assert.equal(openUsage(fake({}), me), null, '서명 없음');
  assert.equal(openUsage(fake({ s: { v: 1, sig: 'AAAA' } }), me), null, '맞지 않는 서명');
  assert.equal(openUsage(body, { ...me, signPublicKey: e2ee.generateSignKeyPair().signPublicKey }), null, '다른 사람의 서명');
});

test('폰: 자기 값과 계정 값 가운데 새로 읽은 것을 쓰고, 폰 시계가 달라도 맞아요', () => {
  const prefs = memory();
  const server = Date.parse('2026-12-24T12:00:00.000Z');
  const entry = (used, ago) => ({ value: { body: sealUsage(values(used), me, { by: 'A', at: server - ago + 3 * 60 * MIN }) }, updatedAt: new Date(server - ago + 2000).toISOString(), chosenAt: new Date(server - ago).toISOString() });
  for (const phone of [server, server + 90 * MIN, server - 90 * MIN]) {
    prefs.set(KEY, '');
    const used = () => readLastUsage(prefs, KEY, phone)?.data.platforms[0].limits[0].used;
    const take = (e) => takeAccountUsage(prefs, KEY, me, e, new Date(server).toISOString(), { now: phone });
    assert.equal(saveLastUsage(prefs, KEY, { by: 'A', at: phone - 60 * MIN, data: values(10) }, phone), true);
    assert.equal(take(entry(5, 120 * MIN)), false, '계정 값이 더 옛것');
    assert.equal(used(), 10);
    assert.equal(take(entry(50, 10 * MIN)), true);
    assert.deepEqual([used(), readLastUsage(prefs, KEY, phone).at], [50, phone - 10 * MIN]);
    assert.equal(take(entry(50, 10 * MIN)), false, '같은 값은 다시 그리지 않음');
    assert.equal(saveLastUsage(prefs, KEY, { by: 'A', at: phone - 20 * MIN, data: values(11) }, phone), false, '먼저 읽은 값');
    assert.equal(used(), 50);
    assert.equal(take(null), true, '설정을 꺼 지웠으면 계정에서 받은 값도 지움');
    assert.equal(used(), undefined);
    saveLastUsage(prefs, KEY, { by: 'A', at: phone, data: values(60) }, phone);
    assert.equal(take(undefined), false, '옛 서버: 폰이 받은 값은 그대로');
    assert.equal(used(), 60);
  }
  // 폰 시계가 앞서 있던 때 남긴 값은 붙들고 있지 않아요
  saveLastUsage(prefs, KEY, { by: 'A', at: server + 864e5, data: values(1) }, server + 864e5);
  assert.equal(takeAccountUsage(prefs, KEY, me, entry(70, MIN), new Date(server).toISOString(), { now: server }), true);
  assert.equal(usageReadAt({}, undefined, 5), 5);
  assert.equal(takeAccountUsage(prefs, KEY, me, { value: { body: 's1.usage.1.a.b.c.d.e.f.g' } }, '', { now: server }), false, '열 수 없는 값');
});

test('폰은 Mac 마다 마지막 값을 따로 두고 가장 새것을 써요. 폰에서 쓰기를 끈 Mac 의 값만 지우고, 서버가 다르면 섞이지 않아요', () => {
  const prefs = memory();
  const now = T0;
  const stamp = (ms) => new Date(ms).toISOString();
  const entry = (by, used, ago) => ({ value: { body: sealUsage(values(used), me, { by, at: now - ago }) }, updatedAt: stamp(now - ago), chosenAt: stamp(now - ago) });
  const used = (key = KEY) => readLastUsage(prefs, key, now)?.data.platforms[0].limits[0].used ?? null;
  const take = (e, skip) => takeAccountUsage(prefs, KEY, me, e, stamp(now), { now, skip });
  saveLastUsage(prefs, KEY, { by: 'B', at: now - 60 * MIN, data: values(20) }, now);
  saveLastUsage(prefs, KEY, { by: 'A', at: now - MIN, data: values(70) }, now);
  assert.equal(used(), 70);
  assert.equal(used(lastUsageKey('https://b.example.com', 7)), null, '다른 서버의 같은 번호');
  assert.equal(dropLastUsage(prefs, KEY, ['A', 'sid-a']), true);
  assert.equal(used(), 20, '남은 Mac 의 값');
  assert.equal(dropLastUsage(prefs, KEY, ['A']), false);
  assert.equal(take(entry('A', 71, MIN), ['A']), false, '끈 Mac 이 계정에 남겨 둔 값도 받지 않음');
  assert.equal(used(), 20);
  assert.equal(take(entry('A', 71, MIN)), true);
  assert.equal(take(entry('B', 30, 0)), true);
  assert.equal(used(), 30, '계정의 값은 나중에 올린 것');
  assert.equal(take(null), true, 'B 에서 폰에서 쓰기를 꺼 계정의 값이 없어짐');
  assert.equal(used(), 71, '꺼져 있는 A 의 마지막 값은 남아 고리가 사라지지 않음');
  assert.equal(take(null), false, '계정에 없던 값은 더 지우지 않음');
  dropLastUsage(prefs, KEY, ['A']);
  assert.equal(used(), null);
  assert.equal(prefs.get(KEY), null, '남은 것이 없으면 칸도 지움');
  for (let i = 0; i < 9; i += 1) saveLastUsage(prefs, KEY, { by: `m${i}`, at: now - (10 - i) * MIN, data: values(i) }, now);
  assert.ok(JSON.parse(prefs.get(KEY)).macs.length <= 5);
  assert.equal(used(), 8);
});

test('받아 둔 한도(kept): 조회하지 않고, 플랫폼마다 읽은 때가 많이 다르면 따로 적고, 지난 계정에서 읽은 것은 빼요', async () => {
  let now = T0;
  let calls = 0;
  const read = [];
  const limits = createRemoteLimits({ ids: () => ['claude', 'codex', 'kiro'], now: () => now, nameOf: (id) => id, onRead: (id) => read.push(id),
    fetchers: { claude: async () => { calls += 1; return { limits: [{ label: '5시간', used: 10, resetsAt: new Date(T0 + MIN).toISOString() }] }; }, codex: async () => { calls += 1; return { limits: [{ label: '주간', used: 20 }] }; } } });
  assert.equal(limits.kept(), null);
  await limits();
  assert.deepEqual(read.sort(), ['claude', 'codex']);
  now += LIMITS_LAG_MS + 1;
  await limits.of('codex', true);
  const kept = limits.kept();
  assert.equal(calls, 3);
  assert.equal(kept.at, now);
  assert.deepEqual(kept.platforms.map((p) => [p.id, p.limits.length, p.readAt || '', p.source]), [['claude', 1, new Date(T0).toISOString(), true], ['codex', 1, '', true], ['kiro', 0, '', false]], '다시 채워질 시각이 지난 줄도 남음(폰이 0% 로 봄)');
  assert.deepEqual(limits.kept(now).platforms.map((p) => p.limits.length), [0, 1, 0]);
  assert.equal(limits.kept(now + 1), null);
  assert.equal(limits.busy(), false);
  assert.notEqual(usageSignature(values(1)), usageSignature(values(1, { platform: 'codex' })));
});

test('Mac 에 붙은 자리: 로그아웃 두 길·끄기·잠자기·설정·다른 Mac 의 알림, 폰에 읽은 지 얼마나 됐는지도 보냄', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.equal(main.match(/usageUpload\.stop\(\);\n {2}remoteAi\.reset\(\);/g).length, 2);
  assert.match(main, /Promise\.all\(\[usageUpload\.flush\(\), orchestrator\.stopForQuit\(\), keepsDone\(\)\]\)/);
  assert.match(main, /powerMonitor\.on\('suspend', \(\) => \{ void usageUpload\.flush\(\); \}\)/);
  assert.match(main, /\['remoteAi', 'usageWarnAt', 'defaultAi'\]\.some\(\(key\) => key in clean\)\) usageUpload\.settingsChanged\(\)/);
  assert.match(main, /usageUpload\.onMessage\(raw\)/);
  assert.match(main, /ago: Math\.max\(0, Date\.now\(\) - at\)/);
});

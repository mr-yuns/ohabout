// 앱 전체를 그려서 봐요: 처음 설정은 내 Mac 목록을 받은 뒤에 열려 단계 수가 바뀌지 않고, 목록이 늦으면 잠깐만 기다려요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { en, ko } from './support/dict.mjs';
import { load, memoryPrefs, phone } from './support/screen.mjs';
import { join, mac } from './support/twoMacs.mjs';
import { until } from '../../server/test/support/until.mjs';

const { default: MobileApp } = await load('ui/MobileApp.jsx');
await (await load('ui/Setup.jsx')); // 늦게 받는 화면을 미리 받아 둬요(앱도 한가할 때 받아 둠)
const { RemoteAi } = await load('bridge/remote.js');
const { useMacsReady } = await load('ui/macWhy.js');
const dict = { ko, en };
const user = { id: 7, name: '새사람', title: '', tone: 1, photoV: 0, email: 'new@example.com', status: 'active' };
const step = (k, total, locale = 'ko') => dict[locale]('mobile.setup.stepN', { k, total });

/** 로그인해 둔 새 사람의 폰. saved: 이 폰에 적힌 처음 설정의 단계, account: 서버에 적힌 처음 설정, org: 회사 */
async function start(t, { locale = 'ko', saved = '', account = { v: 1, done: false }, org = {}, perm = 'granted' } = {}) {
  const v = await phone(t, locale);
  const p = join(RemoteAi, [], { timeoutMs: 30000 });
  p.remote.reset(); // 서버에 막 붙음: 목록을 받기 전
  const answers = {
    '/api/spaces': { spaces: [{ id: 1, name: '가나다 팀', isDefault: true, memberCount: 2 }] }, '/api/rooms': { rooms: [], next: null }, '/api/my-turn': {},
    '/api/org': org, '/api/me/settings': { settings: { onboarding: { value: account, updatedAt: '2026-12-01T00:00:00.000Z' }, language: { value: locale, updatedAt: '2026-12-01T00:00:00.000Z' } }, now: new Date().toISOString() },
  };
  const events = new EventEmitter(); events.setMaxListeners(0);
  const room = Object.assign(events, {
    user, epoch: 1, serverUrl: 'https://example.com', remote: p.remote, prefs: memoryPrefs(saved ? { 'setupPhone.7': JSON.stringify({ v: 1, flow: 'full', step: saved }) } : {}),
    secure: { get: async () => null, set: async () => {}, remove: async () => {} }, conn: { on() {}, off() {}, connected: true, state: { status: 'connected' } },
    api: async (_, path) => answers[path.split('?')[0]] || {}, restore: async () => ({ status: 'ok', user }), health: async () => ({}), keyAsks: () => [], keyReplacementRequests: async () => [], accounts: async () => [],
    deviceAsk: { check: async () => {}, refresh: async () => {}, on() {}, off() {} }, trustAsk: () => null, view() {}, foreground() {}, background() {}, matchesPushTarget: () => false, hasPendingAccountDeletion: async () => false,
  });
  const push = { permission: perm, watch: () => () => {}, start: async () => {}, stop: async () => {} };
  const looks = []; // 그릴 때마다의 처음 설정 단계 글('' 은 아직 안 열림)
  const look = () => v.all('.m-setup').filter((x) => !x.hasAttribute('data-org-home-gate')).map((x) => x.querySelector('.step')?.textContent || '').join('|');
  const draw = async () => { await v.settle(); looks.push(look()); return look(); };
  const shows = (want, what, limit = 10e3) => until(async () => want(await draw()), what, limit);
  const rest = async () => { for (let i = 0; i < 6; i += 1) await draw(); };
  await v.open(MobileApp, { room, push, prefs: room.prefs, App: { addListener: async () => ({ remove() {} }), getLaunchUrl: async () => null }, opener: { open() {}, listen() {} }, deviceLocale: { languages: [locale] } });
  await until(async () => { await draw(); return v.all('.home-screen').length > 0; }, '홈', 10e3);
  return { v, p, room, looks, look, shows, rest };
}

const seen = (a) => a.looks.filter((x, i, l) => x && x !== l[i - 1]); // 처음 설정이 열린 뒤 보인 단계 글들(바뀔 때마다)
const waits = (a) => a.v.all('.home-screen').length > 0 && a.v.all('.sk-row').length > 0; // 홈이 읽는 중(뼈대)

for (const locale of ['ko', 'en']) test(`목록을 받은 뒤에 열려 "1/4"를 거치지 않아요. 그동안 홈은 읽는 중 그대로예요(${locale})`, async (t) => {
  const a = await start(t, { locale });
  await a.rest();
  assert.deepEqual([seen(a), waits(a), a.v.all('.room-row').length], [[], true, 0]);
  await a.v.run(async () => a.p.status([]));
  await a.shows((x) => x, '처음 설정'); await a.rest();
  assert.deepEqual(seen(a), [step(1, 3, locale)]);
});

test('자료 허용에서 멈췄던 사람도 Mac 이 없으면 그 앞 단계(3/3)에서, 있으면 멈춘 단계(4/4)에서 이어 해요', async (t) => {
  for (const [macs, want] of [[[], step(3, 3)], [[mac('a', { device: 'MacBook' })], step(4, 4)]]) await t.test(want, async (t2) => {
    const a = await start(t2, { saved: 'consent' });
    await a.rest(); assert.deepEqual(seen(a), []);
    await a.v.run(async () => a.p.status(macs));
    await a.shows((x) => x, '처음 설정'); await a.rest();
    assert.deepEqual(seen(a), [want]);
  });
});

test('목록이 오지 않아도 1~2초 안에 열리고, 늦게 온 목록이 비어 있어도 단계는 그대로예요', async (t) => {
  const at = Date.now();
  const a = await start(t, { saved: 'consent' });
  await a.shows((x) => x, '목록 없이 열림');
  assert.ok(Date.now() - at >= 1000, `너무 일찍 열림: ${Date.now() - at}ms`);
  await a.v.run(async () => a.p.status([])); await a.rest();
  assert.deepEqual(seen(a), [step(3, 3)]);
});

test('실시간 연결이 막혀 목록이 오지 않을 것이면 기다리지 않아요', async (t) => {
  const a = await start(t);
  await a.rest(); assert.deepEqual(seen(a), []);
  const at = Date.now();
  await a.v.run(async () => { a.room.emit('state', { status: 'waiting', reason: 'limited' }); });
  assert.equal(a.p.remote.stuck, true);
  await a.shows((x) => x, '처음 설정');
  assert.ok(Date.now() - at < 1000, '바로 열림');
  await a.v.run(async () => { a.room.emit('state', { status: 'connected' }); });
  assert.equal(a.p.remote.stuck, false);
});

test('기다리는 동안 회사 기본 워크스페이스 정하기가 먼저 뜨지 않고, 처음 설정을 마친 사람의 홈은 목록을 기다리지 않아요', async (t) => {
  const org = { me: { orgRole: 'main' }, isPublic: false, homeSpace: null, org: 'example.com', people: [] };
  const a = await start(t, { org });
  for (let i = 0; i < 6; i += 1) { await a.v.settle(); assert.equal(a.v.all('[data-org-home-gate]').length, 0); }
  await a.v.run(async () => a.p.status([]));
  await a.shows((x) => x, '처음 설정');
  assert.equal(a.v.all('[data-org-home-gate]').length, 0, '끝난 뒤에');
  await t.test('마친 사람', async (t2) => {
    const b = await start(t2, { account: { v: 1, profile: true, look: true, done: true }, org });
    await until(async () => { await b.v.settle(); return b.v.all('[data-org-home-gate]').length > 0; }, '기본 워크스페이스 정하기', 10e3);
    assert.deepEqual(seen(b), []);
  });
});

test('끝내면 처음 설정이 다시 열리지 않고 홈이 읽는 중에 머물지 않아요', async (t) => {
  const a = await start(t, { saved: 'notify' });
  await a.v.run(async () => a.p.status([]));
  await a.shows((x) => x === step(3, 3), '마지막 단계');
  await a.v.press(ko('onboarding.start'));
  await a.shows((x) => !x, '닫힘'); await a.rest();
  assert.deepEqual([seen(a), waits(a)], [[step(3, 3)], false]);
});

test('기다리기(useMacsReady): 기다릴 일이 없거나 목록을 받았으면 참, 아니면 정한 시간까지만 거짓이에요', async (t) => {
  const v = await phone(t); const p = join(RemoteAi, [], { timeoutMs: 30000 }); p.remote.reset();
  const got = []; const View = ({ on, ms }) => { got.push(useMacsReady(p.remote, on, ms)); return null; };
  await v.open(View, { on: false, ms: 60e3 }); assert.equal(got.at(-1), true);
  await v.open(View, { on: true, ms: 60e3 }); assert.equal(got.at(-1), false);
  await v.open(View, { on: true, ms: 40 }); await until(async () => { await v.settle(); return got.at(-1); }, '정한 시간이 지남', 10e3);
  await v.open(View, { on: false, ms: 60e3 }); await v.open(View, { on: true, ms: 60e3 }); assert.equal(got.at(-1), false, '다시 기다림');
  await v.run(async () => p.status([])); assert.equal(got.at(-1), true);
});

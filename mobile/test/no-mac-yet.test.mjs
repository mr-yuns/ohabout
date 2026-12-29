// Mac 앱을 쓴 적이 없는 사람의 폰(S5P-56·57): 빈 작업 칸과 자료 허용 설정에는 Mac 연결로 가는 길이 있고, 처음 설정은 보낼 에이전트가 없는 단계를 빼요.
// 나중에 Mac 을 연결하면 처음 보낼 때 자료 허용을 물어요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { en, ko } from './support/dict.mjs';
import { load, phone, quietRoom } from './support/screen.mjs';
import { join, mac } from './support/twoMacs.mjs';
import { until } from '../../server/test/support/until.mjs';

const { default: HomeAi } = await load('ui/HomeAi.jsx');
const { default: Setup } = await load('ui/Setup.jsx');
const { AiPermissionsPage } = await load('ui/Me.jsx');
const { default: AiConsentPrompt } = await load('ui/AiConsentPrompt.jsx');
const { RemoteAi } = await load('bridge/remote.js');
const user = { id: 7, name: '새사람', title: '', tone: 1, photoV: 0 };
const rooms = [{ id: 5, title: '점심방', spaceId: 1, joined: true }];
const spaces = [{ id: 1, name: '가나다 팀' }];
const dict = { ko, en };

/** 서버처럼: 자료 허용은 담아 두고, 그 밖은 화면이 쓰는 만큼만 답해요 */
function server() {
  const grants = []; const puts = [];
  const api = async (method, path, body) => {
    if (path === '/api/me/push-prefs') return { prefs: { enabled: true, scope: 'important', deferToMac: true } };
    if (!/consent/.test(path)) return {};
    if (method === 'PUT') { puts.push(body); const { allowed, ...g } = body; if (allowed) grants.push(g); }
    return { grants, revoked: [], tells: true };
  };
  return { api, puts };
}
/** listed: 서버에서 내 Mac 목록을 받았는지 */
function net({ macs = [], listed = true, ...more } = {}) {
  const p = join(RemoteAi, macs, { timeoutMs: 30000, ...more });
  if (!listed) p.remote.reset();
  const s = server();
  return { p, ...s, room: quietRoom({ remote: p.remote, epoch: 1, user, rooms, api: s.api }) };
}
const shows = (v, cond, what) => until(async () => { await v.settle(); return cond(); }, what, 10e3); // 시간이 아니라 바라는 모습이 될 때까지
const link = (v, n, macs) => v.run(async () => { n.p.status(macs); });

for (const locale of ['ko', 'en']) test(`빈 작업 칸: 이미 있는 말과 [Mac 연결 안내]만(${locale})`, async (t) => {
  const v = await phone(t, locale); const n = net(); const went = [];
  await v.open(HomeAi, { room: n.room, active: true, toast() {}, onOpen() {}, onMacGuide: () => went.push('guide') });
  await v.settle();
  assert.deepEqual(v.all('.empty-title').map((x) => x.textContent), [dict[locale]('mobile.aiHome.noTasksAll')]);
  assert.equal(v.all('.empty-text').length, 0, '풀이 문장 없음');
  await v.press(dict[locale]('mobile.mac.guide'));
  assert.deepEqual(went, ['guide']);
  await link(v, n, [mac('a', { device: 'MacBook' })]);
  await shows(v, () => v.button(dict[locale]('solo.newTask')), 'Mac 이 연결되면 새 작업으로');
  assert.equal(v.button(dict[locale]('mobile.mac.guide')), null);
});

for (const task of [true, false]) test(`하나뿐인 Mac 이 로그아웃해도 "연결됨"이 보이는 동안은 Mac 연결을 말하지 않아요(작업 ${task ? '있음' : '없음'})`, async (t) => {
  const v = await phone(t); const n = net({ macs: [mac('a', { device: 'MacBook', key: task ? 'solo:claude:k1' : '' })] });
  const { setTimeout: later } = globalThis; const graces = []; // 화면이 마지막 Mac 을 붙들어 두는 시간(connNotice.js GRACE_MS)만 손으로 끝내요
  globalThis.setTimeout = (fn, ms, ...x) => (ms === 4500 ? (graces.push(fn), 0) : later(fn, ms, ...x));
  t.after(() => { globalThis.setTimeout = later; });
  await v.open(HomeAi, { room: n.room, active: true, toast() {}, onOpen() {}, onMacGuide() {} });
  const guides = () => v.all('.empty').filter((x) => x.textContent.includes(ko('mobile.mac.guide'))).length;
  await shows(v, () => (task ? /장바구니/.test(v.text()) : v.all('.empty').length === 1), '켜진 Mac 의 화면');
  assert.equal(guides(), 0);
  await link(v, n, []);
  for (let i = 0; i < 5; i += 1) { await v.settle(); assert.deepEqual([guides(), v.all('.empty').length], [0, task ? 0 : 1], '붙들어 둔 동안'); }
  await shows(v, () => graces.length, '붙들기 시작');
  await v.run(async () => { graces.splice(0).forEach((fn) => fn()); });
  if (task) await shows(v, () => v.all('.task-offline').length === 1, '그 뒤에는 마지막으로 받은 작업을 흐리게');
  else await shows(v, () => guides() === 1, '그 뒤에는 Mac 연결 안내');
  assert.deepEqual([guides(), /장바구니/.test(v.text())], [task ? 0 : 1, task]);
});

test('목록을 받기 전이거나 Mac 이 꺼졌을 뿐이면 Mac 연결을 말하지 않아요', async (t) => {
  for (const [name, o] of [['받기 전', { listed: false }], ['꺼짐', { macs: [Object.assign(mac('a', { device: 'MacBook' }), { on: false })] }]]) await t.test(name, async (t2) => {
    const v = await phone(t2); const n = net(o);
    await v.open(HomeAi, { room: n.room, active: true, toast() {}, onOpen() {}, onMacGuide() {} });
    for (let i = 0; i < 10; i += 1) await v.settle();
    assert.equal(v.all('.empty').length, 0);
    assert.equal(v.button(ko('mobile.mac.guide')), null);
  });
});

const setup = async (t, n, step, more = {}) => {
  const v = await phone(t); const log = { steps: [], ends: [] };
  await v.open(Setup, { room: n.room, rooms, spaces, spaceId: 1, listError: '', reloadList() {}, push: { permission: 'granted', watch: () => () => {} }, user, shared: { theme: { mode: 'system', accent: 'blue' } }, setShared() {},
    flow: 'full', step, onUser() {}, toast() {}, onProgress: (x) => log.steps.push(x.step), onFinish: (skipped) => log.ends.push(skipped), phoneSettings: { can: () => false }, ...more });
  await v.settle();
  return { v, log, bar: () => [v.all('.step')[0].textContent, v.all('.bars')[0].querySelectorAll('i').length] };
};

test('처음 설정은 세 단계로 끝나고 마지막은 [시작하기]예요', async (t) => {
  const { v, log, bar } = await setup(t, net(), 'profile');
  assert.deepEqual(bar(), [ko('mobile.setup.stepN', { k: 1, total: 3 }), 3]);
  await v.press(ko('onboarding.next'));
  assert.deepEqual(bar(), [ko('mobile.setup.stepN', { k: 2, total: 3 }), 3]);
  await v.press(ko('onboarding.next'));
  assert.deepEqual(bar(), [ko('mobile.setup.stepN', { k: 3, total: 3 }), 3]);
  assert.equal(v.button(ko('onboarding.next')), null);
  await v.press(ko('onboarding.start'));
  assert.deepEqual(log, { steps: ['look', 'notify'], ends: [false] });
});

test('하는 사이 Mac 이 연결되면 자료 허용까지 네 단계, 그 단계를 보는 중에 Mac 이 로그아웃해도 자리를 옮기지 않아요', async (t) => {
  const n = net(); const { v, log, bar } = await setup(t, n, 'notify');
  assert.deepEqual(bar(), [ko('mobile.setup.stepN', { k: 3, total: 3 }), 3]);
  await link(v, n, [mac('a', { device: 'MacBook' })]);
  assert.deepEqual(bar(), [ko('mobile.setup.stepN', { k: 3, total: 4 }), 4]);
  await v.press(ko('onboarding.next'));
  assert.deepEqual(log.steps, ['consent']);
  await link(v, n, []);
  assert.deepEqual(bar(), [ko('mobile.setup.stepN', { k: 4, total: 4 }), 4]);
  assert.equal(v.all('.lead')[0].textContent, ko('mobile.setup.consentLead'));
  await v.press(ko('onboarding.start'));
  assert.deepEqual(log.ends, [false]);
});

for (const listed of [true, false]) test(`자료 허용에서 멈췄던 사람이 Mac 없이 이어 하면 그 앞 단계에서 끝내요(${listed ? '목록을 받음' : '목록을 받기 전에 엶'})`, async (t) => {
  const n = net({ listed }); const { v, bar } = await setup(t, n, 'consent');
  const last = [ko('mobile.setup.stepN', { k: 3, total: 3 }), 3];
  assert.deepEqual(bar(), last);
  await link(v, n, []);
  assert.deepEqual(bar(), last);
  assert.ok(v.button(ko('onboarding.start')));
});

test('목록을 받기 전에 열려도 세 단계로 시작해 그대로고, 늦게 온 목록에 Mac 이 있으면 자료 허용이 더해져요', async (t) => {
  const at = (k, total) => [ko('mobile.setup.stepN', { k, total }), total];
  await t.test('Mac 없음', async (t2) => {
    const n = net({ listed: false }); const { v, bar } = await setup(t2, n, 'profile');
    assert.deepEqual(bar(), at(1, 3));
    await link(v, n, []);
    assert.deepEqual(bar(), at(1, 3));
  });
  await t.test('Mac 있음', async (t2) => {
    const n = net({ listed: false }); const { v, log, bar } = await setup(t2, n, 'consent');
    await link(v, n, [mac('a', { device: 'MacBook' })]);
    assert.deepEqual(bar(), at(3, 4));
    await v.press(ko('onboarding.next'));
    assert.deepEqual([log.steps, bar()], [['consent'], at(4, 4)]);
  });
});

for (const locale of ['ko', 'en']) test(`설정 › 에이전트에 보내는 자료: "Mac 없음"에서 Mac 연결 안내로(${locale})`, async (t) => {
  const v = await phone(t, locale); const n = net(); const went = [];
  const page = (more = {}) => v.open(AiPermissionsPage, { room: n.room, user, rooms, more: null, spaces, spaceId: 1, toast() {}, onBack() {}, onMacGuide: () => went.push('guide'), ...more });
  await page();
  const guide = () => v.all('.nav-row').find((x) => x.querySelector('.nav-title')?.textContent === dict[locale]('mobile.mac.guide'));
  await shows(v, guide, 'Mac 연결 안내 줄');
  assert.equal(guide().querySelector('.nav-value').textContent, dict[locale]('mobile.aiParts.noMacShort'));
  await v.on(guide(), 'onClick');
  assert.deepEqual(went, ['guide']);
  await link(v, n, [Object.assign(mac('a', { device: 'MacBook' }), { on: false })]);
  assert.equal(guide(), undefined, '꺼졌을 뿐이면 연결할 것이 없어요');
});

test('나중에 Mac 을 연결하면 처음 보낼 때 자료 허용을 묻고, 허용해야 보내요', async (t) => {
  const v = await phone(t); let room = null;
  const n = net({ authorizeAi: (grant) => room.requestAiConsent?.([grant]) }); room = n.room;
  await v.open(AiConsentPrompt, { room, userId: 7, rooms, spaces, toast() {} });
  const a = mac('a', { device: 'MacBook' });
  await link(v, n, [a]);
  const ends = []; const ask = (text) => v.run(async () => { n.p.remote.room.ask(5, text).then(() => ends.push('ok'), (e) => ends.push(e.code)); });
  const sent = () => a.asked.filter(([op]) => op === 'room.ask').length;
  const asks = () => shows(v, () => v.button(ko('composer.consent.send')), '자료 허용을 묻는 창');
  await ask('안녕'); await asks();
  assert.deepEqual([sent(), ends], [0, []], '묻는 동안은 보내지 않음');
  await v.press(ko('composer.consent.dontSend')); await shows(v, () => ends.length === 1, '거절한 요청이 끝남');
  assert.deepEqual([sent(), n.puts.length, ends], [0, 0, ['consent_declined']]);
  await ask('다시'); await asks();
  await v.press(ko('composer.consent.send')); await shows(v, () => ends.length === 2, '허용한 요청이 끝남');
  assert.deepEqual([sent(), ends.at(-1)], [1, 'ok']);
  assert.deepEqual(n.puts.map((x) => [x.provider, x.scope, x.roomId, x.allowed]), [['claude', 'workspace', 5, true]]);
  await ask('이어서'); await shows(v, () => ends.length === 3, '다음 요청이 끝남');
  assert.deepEqual([sent(), ends.at(-1)], [2, 'ok'], '한 번 허용하면 다시 묻지 않음');
});

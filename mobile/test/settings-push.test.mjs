// 설정 › 폰 알림과 설정 첫 화면의 값(PA7-10~14, DP-102, D-24): 할 일이 있을 때만 알리고, 까닭 대신 바로 누를 것을 보여요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load, phone, quietRoom } from './support/screen.mjs';

const { PushPage } = await load('ui/Me.jsx');
const PREFS = { enabled: true, scope: 'important', agentDone: true, agentNeedsYou: true, dnd: false, hours: { mode: 'off', start: '09:00', end: '18:00' }, deferToMac: true };
const pushOf = (over = {}) => ({ state: 'registered', permission: 'granted', watch: () => () => {}, allow: async () => 'granted', recheck: async () => {}, ...over });
const roomOf = (over = {}, prefs = PREFS) => {
  const calls = [];
  let now = { ...prefs };
  const api = async (method, path, body) => {
    calls.push([method, path, body]);
    if (over[`${method} ${path}`]) return over[`${method} ${path}`](body, calls.length);
    if (path === '/api/me/push-prefs') { if (method === 'PATCH') { const { tz, ...rest } = body; now = { ...now, ...rest }; } return { prefs: { ...now } }; }
    return {};
  };
  return { ...quietRoom({ api }), calls };
};
const box = (page, re) => page.all('label').find((x) => re.test(x.textContent)).querySelector('input');
const draw = async (t, { room = roomOf(), push = pushOf(), phoneSettings, said = [] } = {}) => {
  const page = await phone(t);
  await page.open(PushPage, { room, push, toast: (text, tone) => said.push([text, tone]), onBack() {}, ...(phoneSettings ? { phoneSettings } : {}) });
  await page.settle();
  return { page, room, said };
};

for (const push of [pushOf(), pushOf({ state: 'waiting' }), pushOf({ state: 'ask', permission: 'prompt' })]) {
  test(`알릴 일이 없으면(${push.state}) 상태를 따로 말하지 않는다`, async (t) => {
    const { page } = await draw(t, { push });
    assert.doesNotMatch(page.text(), /등록|권한|알림 켜기/);
    assert.match(page.text(), /폰 알림 받기/);
  });
}

test('PA7-11 권한이 꺼져 있으면 설정 앱을 바로 여는 줄이 있고, 고르는 칸은 흐리다', async (t) => {
  let opened = 0;
  const { page } = await draw(t, { push: pushOf({ state: 'denied', permission: 'denied' }), phoneSettings: { can: () => true, open: async () => { opened += 1; } } });
  assert.match(page.text(), /알림 권한이 꺼져 있어요/);
  await page.press(/설정 열기/);
  assert.equal(opened, 1);
  assert.equal(page.propsOf(box(page, /모든 새 메시지/)).disabled, true);
  assert.equal(page.propsOf(box(page, /폰 알림 받기/)).checked, false, '받지 못하는 동안은 꺼진 모습');
});

/** 권한을 바꾸며 알리는 가짜 알림(bridge/push.js 의 watch) */
const livePush = (permission) => {
  const watchers = new Set();
  const push = pushOf({ state: permission === 'granted' ? 'registered' : 'denied', permission, allow: async () => push.permission, watch: (fn) => { watchers.add(fn); return () => watchers.delete(fn); } });
  push.turn = (p, state) => { push.permission = p; push.state = state; for (const fn of [...watchers]) fn(state, p); };
  return push;
};
const phoneSet = { can: () => true, open: async () => {} };

for (const [how, act] of [['[설정 열기]', (page) => page.press(/설정 열기/)], ['스위치', (page) => page.on(box(page, /폰 알림 받기/), 'onChange', { target: { checked: true } })]]) {
  test(`D-34 18번 ${how}를 누르고 권한을 켜고 돌아오면 다시 누르지 않아도 알림이 켜져요`, async (t) => {
    const push = livePush('denied');
    const { page, room } = await draw(t, { room: roomOf({}, { ...PREFS, enabled: false }), push, phoneSettings: phoneSet });
    await act(page);
    await page.run(() => push.turn('granted', 'waiting'));
    await page.settle();
    assert.doesNotMatch(page.text(), /알림 권한이 꺼져 있어요/);
    assert.equal(page.propsOf(box(page, /폰 알림 받기/)).checked, true);
    assert.deepEqual(room.calls.filter(([m]) => m === 'PATCH').map(([, , b]) => b.enabled), [true], '한 번만 저장');
  });
}

test('D-34 18번 내가 켜려 한 적이 없으면 권한이 켜져도 꺼 둔 알림을 저절로 켜지 않아요', async (t) => {
  const push = livePush('denied');
  const { page, room } = await draw(t, { room: roomOf({}, { ...PREFS, enabled: false }), push, phoneSettings: phoneSet });
  await page.run(() => push.turn('granted', 'waiting'));
  await page.settle();
  assert.equal(page.propsOf(box(page, /폰 알림 받기/)).checked, false);
  assert.equal(room.calls.filter(([m]) => m === 'PATCH').length, 0);
});

test('D-34 18번 처음 설정의 알림 단계에도 iPhone 설정을 여는 줄이 있고, 켜고 돌아오면 줄이 사라지고 켜져요', async (t) => {
  const { default: Setup } = await load('ui/Setup.jsx');
  const push = livePush('denied');
  const room = roomOf({}, { ...PREFS, enabled: false });
  let opened = 0;
  const page = await phone(t);
  await page.open(Setup, { room, rooms: [], spaces: [], spaceId: null, push, user: { id: 1, name: '나' }, shared: { theme: {} }, setShared() {}, onUser() {}, onProgress() {}, onFinish() {}, toast() {}, flow: 'full', step: 'notify', phoneSettings: { can: () => true, open: async () => { opened += 1; } } });
  await page.settle();
  assert.match(page.text(), /알림 권한이 꺼져 있어요/);
  await page.press(/설정 열기/);
  assert.equal(opened, 1);
  await page.run(() => push.turn('granted', 'waiting'));
  await page.settle();
  assert.doesNotMatch(page.text(), /알림 권한이 꺼져 있어요|설정 열기/);
  assert.equal(page.propsOf(box(page, /폰 알림 받기/)).checked, true);
});

test('PA7-11 등록하지 못했으면 한 줄과 ↻ 로 그 자리에서 다시 등록한다', async (t) => {
  let again = 0;
  const { page } = await draw(t, { push: pushOf({ state: 'failed', recheck: async (o) => { again += o?.force ? 1 : 0; } }) });
  assert.match(page.text(), /알림을 등록하지 못했어요/);
  await page.press(/다시 시도/);
  assert.equal(again, 1);
});

test('PA7-12 저장에 실패하면 이번에 바꾼 것만 되돌린다', async (t) => {
  let fail;
  const room = roomOf({ 'PATCH /api/me/push-prefs': (body) => ('dnd' in body ? new Promise((_, no) => { fail = () => no(new Error('저장하지 못했어요.')); }) : { prefs: { ...PREFS, scope: 'all', dnd: true } }) });
  const { page } = await draw(t, { room });
  await page.on(box(page, /방해 금지/), 'onChange', { target: { checked: true } });
  await page.on(box(page, /모든 새 메시지/), 'onChange', { target: { checked: true } });
  await page.settle();
  await page.run(() => fail());
  await page.settle();
  assert.equal(page.propsOf(box(page, /모든 새 메시지/)).checked, true, '함께 바꾼 다른 값은 그대로');
  assert.equal(page.propsOf(box(page, /방해 금지/)).checked, false);
});

test('D-50 서비스 봇을 쓰는 계정이면 그 알림을 따로 켜고 꺼요', async (t) => {
  const room = roomOf({}, { ...PREFS, svcBots: true });
  room.user = { features: { serviceBots: true } };
  const { page } = await draw(t, { room });
  const at = () => page.propsOf(box(page, /확인을 기다리거나 멈추면/));
  assert.equal(at().checked, true);
  await page.on(box(page, /확인을 기다리거나 멈추면/), 'onChange', { target: { checked: false } });
  await page.settle();
  assert.equal(at().checked, false);
  const { tz, ...patch } = room.calls.findLast(([m]) => m === 'PATCH')[2];
  assert.deepEqual(patch, { svcBots: false });
});

for (const [name, prefs, features] of [['그 칸을 모르는 옛 서버', PREFS, { serviceBots: true }], ['서비스 봇을 쓰지 않는 계정', { ...PREFS, svcBots: true }, {}]]) test(`D-50 ${name}에는 서비스 봇 칸이 없어요`, async (t) => {
  const room = roomOf({}, prefs);
  room.user = { features };
  const { page } = await draw(t, { room });
  assert.match(page.text(), /나를 기다리면/);
  assert.doesNotMatch(page.text(), /확인을 기다리거나 멈추면/);
});

test('PA7-13 시험 알림: 등록이 빠졌으면 앱을 다시 열라고 하지 않고 다시 등록한 뒤 한 번 더 보낸다', async (t) => {
  let sent = 0;
  let again = 0;
  const room = roomOf({ 'POST /api/me/push/test': () => { sent += 1; return sent === 1 ? { sent: false, reason: 'no_device' } : { sent: true }; } });
  const { page, said } = await draw(t, { room, push: pushOf({ recheck: async (o) => { again += o?.force ? 1 : 0; } }) });
  await page.press(/시험 알림 보내기/);
  await page.settle();
  assert.deepEqual([sent, again], [2, 1]);
  assert.match(said[0][0], /알림이 안 오면/);
});

test('PA7-13 시험 알림: 다른 폰에서 알림을 껐으면 스위치를 지금 값으로 맞춘다', async (t) => {
  let now = PREFS;
  const room = roomOf({ 'POST /api/me/push/test': () => { now = { ...PREFS, enabled: false }; return { sent: false, reason: 'off' }; }, 'GET /api/me/push-prefs': () => ({ prefs: now }) });
  const { page, said } = await draw(t, { room });
  await page.press(/시험 알림 보내기/);
  await page.settle();
  assert.equal(said.length, 0);
  assert.doesNotMatch(page.text(), /시험 알림 보내기/);
});

for (const [end, want] of [['09:00', true], ['18:00', false]]) {
  test(`PA7-14 시작과 끝이 같을 때만 하루 종일 알린다고 말한다(끝 ${end})`, async (t) => {
    const { page } = await draw(t, { room: roomOf({}, { ...PREFS, hours: { mode: 'daily', start: '09:00', end } }) });
    assert.equal(/하루 종일 알려요/.test(page.text()), want);
  });
}

test('폰 알림의 [설정 열기]는 설정 앱의 알림 화면을 바로 열고, 사진 쪽은 앱의 첫 자리 그대로(S2I-02)', async () => {
  const { notifySettings, photoLibrary } = await load('bridge/recentPhotos.js');
  const asked = [];
  const plugin = { openSettings: async (x) => { asked.push(x); } };
  await notifySettings(plugin).open();
  await photoLibrary(plugin).openSettings();
  assert.deepEqual(asked, [{ page: 'notifications' }, undefined]);
  const swift = readFileSync(new URL('../ios/App/App/OhaboutPhotosPlugin.swift', import.meta.url), 'utf8');
  assert.match(swift, /call\.getString\("page"\) == "notifications" \? \[UIApplication\.openNotificationSettingsURLString\] : \[\]\) \+ \[UIApplication\.openSettingsURLString\]/, '열지 못하면 첫 자리로');
});

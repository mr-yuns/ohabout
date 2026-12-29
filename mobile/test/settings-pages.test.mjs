// 폰 설정 안쪽 화면: 비밀번호 바꾸기(PA7-26) · 기기(PA7-32) · 화면(PA7-18) · 기본 플랫폼(PA7-21) · 규칙(PA7-24, DP-105)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load, phone, quietRoom } from './support/screen.mjs';

const { DefaultPlatformSection, DevicesPage, DisplayPage, PasswordPage, RulesPage } = await load('ui/Me.jsx');
const MacGuidePage = (await load('ui/SetupMac.jsx')).default;
const user = { id: 1, name: '김하늘', email: 'a@example.com', features: { botPlatform: true } };
const submit = (page) => page.on('form', 'onSubmit');

test('PA7-26 비밀번호 바꾸기: 칸마다 보기 단추, return 으로 저장, 바꾸면 화면을 나간다', async (t) => {
  const page = await phone(t);
  const sent = [], said = [];
  let left = 0, fail = true;
  const api = async (method, path, body) => { if (method !== 'PATCH') return {}; sent.push(body); if (fail) throw Object.assign(new Error('지금 비밀번호가 맞지 않아요.'), { status: 401 }); return {}; };
  await page.open(PasswordPage, { room: quietRoom({ api, health: async () => ({ passwordMin: 6 }) }), user, toast: (m) => said.push(m), onBack: () => { left += 1; } });
  await page.settle();
  const inputs = () => page.all('input');
  assert.deepEqual(inputs().map((x) => page.propsOf(x).type), ['password', 'password', 'password']);
  const eye = page.all('button').filter((b) => b.getAttribute('aria-label') === '비밀번호 보기');
  assert.equal(eye.length, 3);
  await page.on(eye[1], 'onClick');
  assert.deepEqual(inputs().map((x) => page.propsOf(x).type), ['password', 'text', 'password']);
  await submit(page);
  assert.equal(sent.length, 0, '덜 적었으면 return 을 눌러도 보내지 않아요');
  for (const [i, v] of ['old-pass-1', 'New-pass-22', 'New-pass-22'].entries()) await page.type(inputs()[i], v);
  await submit(page);
  await page.settle();
  assert.equal(left, 0);
  assert.match(page.text(), /지금 비밀번호가 맞지 않아요/);
  assert.equal(page.propsOf(inputs()[1]).value, 'New-pass-22', '틀려도 적은 것은 그대로');
  fail = false;
  await submit(page);
  await page.settle();
  assert.equal(left, 1);
  assert.equal(said.length, 1);
});

test('PA7-32 기기: 이름이 같은 기기가 둘일 때만 처음 로그인한 날을 보인다', async (t) => {
  const page = await phone(t);
  const d = (id, device, more = {}) => ({ id, device, client: 'mobile', createdAt: '2026-11-02T03:00:00.000Z', lastSeen: '2026-12-20T03:00:00.000Z', ...more });
  let devices = [d(1, 'iPhone', { current: true }), d(2, 'iPad')];
  const room = quietRoom({ api: async () => ({ devices, sessions: devices }) });
  await page.open(DevicesPage, { room, user, toast() {}, onBack() {} });
  await page.settle();
  assert.match(page.text(), /iPad/);
  assert.doesNotMatch(page.text(), /처음 로그인/);
  devices = [d(1, 'iPhone', { current: true }), d(2, 'iPhone')];
  await page.open(DevicesPage, { room: { ...room }, user, toast() {}, onBack() {} });
  await page.settle();
  assert.equal((page.text().match(/처음 로그인/g) || []).length, 2);
});

test('PA7-32 기기: 다른 곳에서 이미 끝낸 기기를 로그아웃하면 오류 없이 목록에서 빠진다', async (t) => {
  const page = await phone(t);
  const d = (id, device, more = {}) => ({ id, device, client: 'mobile', createdAt: '2026-11-02T03:00:00.000Z', lastSeen: '2026-12-20T03:00:00.000Z', ...more });
  let devices = [d('a', 'iPhone', { current: true }), d('b', 'iPad')];
  const said = [];
  const api = async (method) => {
    if (method !== 'DELETE') return { devices };
    devices = devices.slice(0, 1);
    throw Object.assign(new Error('기기를 찾을 수 없어요.'), { status: 404, code: 'no_device' });
  };
  await page.open(DevicesPage, { room: quietRoom({ api }), user, toast: (m) => said.push(m), onBack() {} });
  await page.settle();
  const button = (name) => page.all('button').find((b) => b.textContent.trim() === name);
  await page.on(page.all('.device-row')[1], 'onClick');
  await page.on(button('그 기기에서 로그아웃'), 'onClick');
  await page.on(button('로그아웃'), 'onClick');
  await page.settle();
  assert.deepEqual(said, []);
  assert.doesNotMatch(page.text(), /iPad/);
});

test('PA7-18 화면: 고르는 값이 바로 보이는 미리보기, 틀린 색은 까닭을 말하고 #abc 도 받는다', async (t) => {
  const page = await phone(t);
  const picked = [];
  await page.open(DisplayPage, { theme: { mode: 'light', accent: 'custom', custom: '#336699' }, onTheme: (v) => picked.push(v), onBack() {} });
  assert.equal(page.all('.look-preview').length, 1);
  const hex = page.all('input').find((x) => page.propsOf(x).value === '336699');
  await page.type(hex, 'zz');
  await page.on(hex, 'onBlur');
  assert.match(page.text(), /#/);
  assert.equal(page.all('[role="alert"]').length, 1);
  assert.equal(picked.length, 0);
  await page.type(hex, '#abc');
  await page.on(hex, 'onBlur');
  assert.equal(picked.at(-1).custom, '#aabbcc');
  assert.equal(page.all('[role="alert"]').length, 0);
});

test('S2M-11 직접 선택: 견본에 겹친 색 칸이 바로 받고, 고르기 전에는 앱 색이 그대로. 처음 설정도 같게', async (t) => {
  const page = await phone(t);
  const picked = [];
  await page.open(DisplayPage, { theme: { mode: 'light', accent: 'blue' }, onTheme: (v) => picked.push(v), onBack() {} });
  const well = page.all('input').find((x) => page.propsOf(x).type === 'color');
  assert.match(well.parentNode.getAttribute('class'), /accent-swatch accent-custom/);
  assert.equal(page.propsOf(well).role, 'radio');
  await page.on(well, 'onClick');
  assert.deepEqual(picked, []);
});

test('직접 선택: 끌고 닫은 색이 저장돼요. 처음 설정과 설정 › 화면, 전에 고른 색이 없을 때·있을 때, 마침 기본색일 때도', async (t) => {
  const { default: Setup } = await load('ui/Setup.jsx');
  for (const [name, at] of [
    ['처음 설정', (theme, save) => [Setup, { flow: 'full', step: 'look', room: quietRoom(), push: { permission: 'prompt' }, user, shared: { theme }, setShared: (key, v) => save(v), onUser() {}, onProgress() {}, onFinish() {}, toast() {} }]],
    ['설정 › 화면', (theme, save) => [DisplayPage, { theme, onTheme: save, onBack() {} }]],
  ]) for (const from of [{ accent: 'blue' }, { accent: 'custom', custom: '#336699' }, { accent: 'blue', custom: '#336699' }]) for (const hex of ['#22aa55', '#8a5a2b']) {
    await t.test(`${name} ${JSON.stringify(from)} ${hex}`, async (t) => {
      const page = await phone(t);
      const saved = [];
      const shown = {};
      page.doc.documentElement.style.setProperty = (k, v) => { shown[k] = v; };
      await page.open(...at({ mode: 'light', ...from }, (v) => saved.push([v.accent, v.custom])));
      const well = () => page.all('input').find((x) => page.propsOf(x).type === 'color');
      // 끌면 칸의 값이 바뀌며 input 이 오고(그 뒤 React 는 부르는 쪽이 준 값으로 되돌려요), 닫으면 change 가 와요
      const drag = async (v) => { await page.type(well(), v); well().value = page.propsOf(well()).value; };
      const close = () => page.run(() => { for (const fn of well().listeners.change) fn(); });
      await drag('#aa2266');
      await drag(hex);
      const seen = { ...shown };
      await close();
      assert.deepEqual(saved, [['custom', hex]]);
      assert.deepEqual(shown, seen, '닫은 뒤에도 끌 때의 색 그대로');
      if (from.custom) return;
      saved.length = 0;
      await page.open(...at({ mode: 'light', ...from }, (v) => saved.push([v.accent, v.custom])));
      const opened = page.propsOf(well()).value;
      await drag('#aa2266');
      await drag(opened);
      await close();
      assert.deepEqual(saved, [], '도로 처음 색으로 돌리고 닫음(고르지 않음)');
    });
  }
});

test('PA7-21 기본 플랫폼: 저장하지 못하면 고르던 시트를 닫지 않고, 다른 기기에서 바꾸면 따라간다', async (t) => {
  const page = await phone(t);
  const said = [];
  let fail = true;
  const api = async (method, path, body) => { if (method === 'PUT' && fail) throw new Error('저장하지 못했어요'); return { bot: { platform: method === 'PUT' ? body.platform : 'claude' } }; };
  const remote = { on() {}, off() {}, info: async () => ({ ais: [{ id: 'claude', connected: true }, { id: 'codex', connected: true }] }) };
  const props = { room: { ...quietRoom({ api }), remote }, user, toast: (m) => said.push(m) };
  await page.open(DefaultPlatformSection, props);
  await page.settle();
  await page.on('.nav-row', 'onClick');
  await page.settle();
  const codex = () => page.all('label').find((x) => /Codex/.test(x.textContent))?.querySelectorAll('input')[0];
  await page.on(codex(), 'onChange');
  await page.settle();
  assert.equal(said.length, 1);
  assert.ok(codex(), '시트가 그대로예요');
  fail = false;
  await page.on(codex(), 'onChange');
  await page.settle();
  assert.match(page.all('.nav-row')[0].textContent, /Codex/);
  await page.open(DefaultPlatformSection, { ...props, shared: { bot: { platform: 'claude' } } });
  await page.settle();
  assert.match(page.all('.nav-row')[0].textContent, /Claude/);
});

test('PA7-24 규칙: 관리자 스위치를 읽지 못하면 묶음을 숨기지 않고 다시 읽는 줄을 둔다', async (t) => {
  const page = await phone(t);
  let down = true;
  const api = async (method, path) => { if (path !== '/api/admin/settings') return {}; if (down) throw new Error('불러오지 못했어요'); return { settings: { questionContextAllowed: true } }; };
  const open = () => page.open(RulesPage, { room: { ...quietRoom({ api }), remote: null }, admin: true, toast() {}, onBack() {} });
  await open();
  await page.settle();
  const group = () => page.all('.rules-admin')[0];
  assert.ok(group(), '묶음이 보여요');
  assert.equal(group().querySelectorAll('[role="switch"]').length, 0);
  down = false;
  await open();
  await page.settle();
  assert.equal(group().querySelectorAll('[role="switch"]').length, 1);
});

test('PA7-15 Mac 연결: 폰 사용을 꺼 둔 Mac 은 켜져 있어도 그렇게 말하고, 한 대도 없으면 같은 이름이 두 번 나오지 않는다', async (t) => {
  const page = await phone(t);
  const mac = { sid: 'a', device: 'MacBook Pro', online: true };
  const remote = { on() {}, off() {}, macs: [mac], mac, phoneOff: new Set(['a']), phoneUseOff: true };
  await page.open(MacGuidePage, { room: { remote }, onBack() {}, onHow() {} });
  assert.match(page.all('.mac-state')[0].textContent, /폰 사용 꺼짐/);
  assert.match(page.text(), /폰에서 작업 공간 사용이 꺼져 있어요/);
  await page.open(MacGuidePage, { room: { remote: { on() {}, off() {}, macs: [], mac: null } }, onBack() {}, onHow() {} });
  assert.equal(page.text().split('내 Mac').length - 1, 1);
});

test('S2M-16 Mac 연결: 자동의 뜻은 그 줄에 한 번만', async (t) => {
  const page = await phone(t);
  const macs = [{ sid: 'a', device: '맥북', online: true }, { sid: 'b', device: '아이맥', online: false }];
  const remote = { macs, mac: macs[0], picked: '', on() {}, off() {}, pickMac() {}, phoneOff: new Set(), info: async () => ({ ais: [] }) };
  await page.open(MacGuidePage, { remote, room: quietRoom({ remote }), user, onBack() {} });
  await page.settle();
  assert.equal(page.text().split('가장 최근').length - 1, 1, page.text());
});

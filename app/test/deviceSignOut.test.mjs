// 설정 › 계정 › 로그인한 기기(Mac): 다른 기기를 로그아웃시키다 답만 잃으면 이어질 때 목록을 다시 읽어요. 폰은 mobile/test/offline-rows.test.mjs.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createServer } from 'vite';
import { mountMini } from './support/miniDom.mjs';

const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { DevicesGroup } = await server.ssrLoadModule('/src/dialogs/Settings.jsx');
const { noteConn, resetFails } = await server.ssrLoadModule('/src/lib/appNotice.js');
const h = React.createElement;
const propsOf = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps'))];
const mac = { id: 1, client: 'mac', device: '서재 Mac', current: true, lastSeen: '2026-12-20T00:00:00Z' };
const phone = { id: 2, client: 'mobile', device: '옛 iPhone', lastSeen: '2026-12-20T00:00:00Z' };

/** 메뉴·시트가 자리와 움직임을 재는 것만 채움(작은 문서에는 없음) */
function boxes(m) {
  Object.assign(globalThis, { getComputedStyle: () => ({ getPropertyValue: () => '' }), innerWidth: 1280, innerHeight: 800 });
  Object.assign(m.view, { innerWidth: 1280, innerHeight: 800, getComputedStyle: globalThis.getComputedStyle });
  m.doc.contains = (el) => m.doc.body.contains(el);
  const make = m.doc.createElement;
  m.doc.createElement = function createElement(...a) { const el = make.apply(this, a); el.getBoundingClientRect ||= () => ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }); el.animate ||= () => ({ cancel() {}, finished: Promise.resolve() }); return el; };
}

/** net: { devices, up, code, lose, keep } lose: 로그아웃은 됐는데 답을 잃음, keep: 되지도 않음 */
async function open(t, net, who) {
  resetFails();
  const m = await mountMini(t, act);
  globalThis.cancelAnimationFrame ||= clearTimeout;
  boxes(m);
  const known = { api: async (method) => {
    if (method === 'DELETE') { if (!net.keep) net.devices = net.devices.filter((d) => d !== phone); if (net.lose) net.up = false; }
    if (!net.up) throw Object.assign(new Error('끊김'), { code: net.code });
    return { devices: net.devices };
  } };
  globalThis.window.room = new Proxy({}, { get: (_, name) => known[name] || (String(name).startsWith('on') ? () => () => {} : async () => ({})) });
  const said = [];
  await m.render(h(DevicesGroup, { who, onToast: (x) => said.push(x) })); await act(async () => {});
  // 창의 확정 단추는 키를 말풍선(title)에만 둬요: 이름 뒤에 붙여 찾아요
  const nameOf = (x) => `${x.textContent || x.getAttribute('aria-label') || ''}${x.getAttribute('title') === '⌘↵' ? '⌘↵' : ''}`;
  const press = async (match) => { const el = m.doc.body.querySelectorAll('button').filter((x) => match.test(nameOf(x))).pop(); assert.ok(el, `${match}: ${m.doc.body.querySelectorAll('button').map((x) => x.textContent || x.getAttribute('aria-label')).join(' / ')}`); await act(async () => { await propsOf(el).onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: el, detail: 1 }); }); await act(async () => {}); };
  const signOut = async () => { await press(/옛 iPhone/); await press(/^그 기기에서 로그아웃$/); await press(/^로그아웃⌘↵$/); };
  return { m, said, signOut, text: () => m.container.textContent };
}

for (const [name, code] of [['답을 잃음', 'offline'], ['서버 앞단이 답을 끊음', 'server_busy']]) {
  test(`${name}: 실제로는 끝났으면 이어질 때 목록에서 빠짐`, async (t) => {
    const net = { devices: [mac, phone], up: true, code, lose: true };
    const page = await open(t, net, `https://s|${code}`);
    await page.signOut();
    assert.equal(page.said.length, 1);
    assert.match(page.text(), /옛 iPhone/, '끝났는지 아직 모름');
    await act(async () => { noteConn(false); });
    net.up = true;
    await act(async () => { noteConn(true); await new Promise((r) => setTimeout(r, 50)); });
    assert.doesNotMatch(page.text(), /옛 iPhone/);
    assert.match(page.text(), /서재 Mac/);
    assert.deepEqual(page.said, ['끊김'], '줄이 사라지는 것으로 보여요');
    await page.m.render(null);
    resetFails();
  });
}

test('답을 잃었는데 실제로 끝나지 않았으면 말하지 않고 목록에 그대로', async (t) => {
  const net = { devices: [mac, phone], up: true, code: 'offline', lose: true, keep: true };
  const page = await open(t, net, 'https://s|4');
  await page.signOut();
  await act(async () => { noteConn(false); });
  net.up = true;
  await act(async () => { noteConn(true); await new Promise((r) => setTimeout(r, 50)); });
  assert.match(page.text(), /옛 iPhone/);
  assert.deepEqual(page.said, ['끊김']);
  await page.m.render(null);
  resetFails();
});

test('닿지 못한 뒤 목록을 다시 읽기 전에 또 눌러 성공하면 줄만 빠짐', async (t) => {
  const net = { devices: [mac, phone], up: true, code: 'offline', lose: true, keep: true };
  const page = await open(t, net, 'https://s|5');
  await page.signOut();
  assert.deepEqual(page.said, ['끊김']);
  Object.assign(net, { up: true, lose: false, keep: false });
  await page.signOut();
  assert.doesNotMatch(page.text(), /옛 iPhone/);
  assert.deepEqual(page.said, ['끊김']);
  await page.m.render(null);
  resetFails();
});

test('로그아웃됐는데 목록만 다시 읽지 못함: 그 기기는 바로 빠짐', async (t) => {
  const net = { devices: [mac, phone], up: true, code: 'offline', lose: false };
  const page = await open(t, net, 'https://s|3');
  const api = globalThis.window.room.api;
  globalThis.window.room = new Proxy({}, { get: (_, name) => (name === 'api' ? async (method) => { if (method === 'GET') throw Object.assign(new Error('끊김'), { code: 'offline' }); return api(method); } : String(name).startsWith('on') ? () => () => {} : async () => ({})) });
  await page.signOut();
  assert.doesNotMatch(page.text(), /옛 iPhone/);
  assert.match(page.text(), /서재 Mac/);
  await page.m.render(null);
  resetFails();
});

// 끊긴 동안 통째로 못 받은 칸(Mac app/test/retryIcons.test.mjs 와 같은 규칙): 제목만 두지 않아요. 가지고 있던 것이 있으면 그것을, 없으면 "연결되면 보여 드려요"를 보여요.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React, { act } from 'react';
import { createServer } from 'vite';
import { mountMini } from '../../app/test/support/miniDom.mjs';
import { till } from './support/till.mjs';

const SOON = 5e3; // 이어지거나 알림이 와서 읽는 것만 기다려요. 넉넉히 두면 10초쯤마다 조용히 다시 읽는 것(appNotice.js AGAIN_MS)이 대신해 줘요

const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { ErrorLine, FailRow, MoreRow, NotLoadedRow } = await server.ssrLoadModule('/src/ui/parts.jsx');
const { BotPage, DevicesPage } = await server.ssrLoadModule('/src/ui/Me.jsx');
const { SpaceSwitcher } = await server.ssrLoadModule('/src/ui/Home.jsx');
const { noteConn, resetFails } = await server.ssrLoadModule('/@fs' + new URL('../../app/src/lib/appNotice.js', import.meta.url).pathname);
const h = React.createElement;
const onRetry = () => {};

async function stage(t) {
  resetFails();
  const m = await mountMini(t, act);
  globalThis.cancelAnimationFrame ||= clearTimeout;
  return m;
}

test('통째로 못 받은 묶음은 "연결되면 보여 드려요", 내용이 보이는 곳의 줄은 숨음', async (t) => {
  const m = await stage(t);
  await act(async () => { noteConn(false); });
  for (const [name, el] of [['FailRow', h(FailRow, { text: '질문을 불러오지 못했어요', onRetry })], ['NotLoadedRow', h(NotLoadedRow, { onRetry })], ['ErrorLine', h(ErrorLine, { text: '요청을 불러오지 못했어요', onRetry })]]) {
    await m.render(h('section', { key: name }, el));
    assert.equal(m.container.textContent, '연결되면 보여 드려요', name);
    assert.ok(!m.container.querySelector('.fail-row-icon'), `${name}: 누를 것은 없음`);
  }
  for (const [name, el] of [['beside', h(FailRow, { beside: true, onRetry })], ['later', h(FailRow, { later: true, onRetry })], ['NotLoadedRow later', h(NotLoadedRow, { later: true, onRetry })], ['ErrorLine beside', h(ErrorLine, { beside: true, text: '확인하지 못했어요', onRetry })], ['MoreRow', h(MoreRow, { failed: true, onMore: onRetry })]]) {
    await m.render(h('section', { key: name }, '보이던 것', el));
    assert.equal(m.container.textContent, '보이던 것', name);
  }
  await m.render(null);
  resetFails();
});

test('로그인한 기기: 끊긴 채 다시 열면 앞서 받은 목록을 그대로 보이고, 다른 계정에는 보이지 않음', async (t) => {
  const m = await stage(t);
  let answer = () => ({ devices: [{ id: 1, client: 'mac', device: '서재 Mac', lastSeen: '2026-12-20T00:00:00Z' }] });
  const room = (id) => ({ serverUrl: 'https://s', user: { id }, api: async () => answer(), on() {}, off() {} });
  const open = async (id, key) => { await m.render(h(DevicesPage, { key, room: room(id), toast() {}, onBack() {} })); await act(async () => {}); };
  await open(1, 'a');
  assert.match(m.container.textContent, /서재 Mac/);
  answer = () => { throw Object.assign(new Error('fetch failed'), { code: 'offline' }); };
  await act(async () => { noteConn(false); });
  await open(1, 'b');
  assert.match(m.container.textContent, /서재 Mac/, '가지고 있던 목록');
  assert.doesNotMatch(m.container.textContent, /연결되면/);
  await open(2, 'c');
  assert.doesNotMatch(m.container.textContent, /서재 Mac/, '다른 계정');
  assert.match(m.container.textContent, /연결되면 보여 드려요/);
  await m.render(null);
  resetFails();
});

test('홈의 워크스페이스 이름: 목록을 받지 못했으면 이 기기가 아는 마지막 이름(누를 수 없음), 모르면 두지 않음', async (t) => {
  const m = await stage(t);
  const draw = (c) => m.render(h(SpaceSwitcher, { c: { spaces: [], space: null, rooms: [], ...c } }));
  await draw({ spaceNote: { id: 3, name: '디자인팀', isDefault: false } });
  assert.equal(m.container.textContent, '디자인팀');
  assert.ok(!m.container.querySelector('button'));
  await draw({ spaceNote: { id: 1, name: '저장된 이름', isDefault: true } });
  assert.equal(m.container.textContent, '전체 워크스페이스');
  await draw({ spaceNote: null });
  assert.equal(m.container.textContent, '');
  await m.render(null);
});

test('봇 설정의 안전 실행 상태: 못 읽은 것을 "Mac에서 확인한 에이전트가 없어요"라고 하지 않고, 이어지면 스스로 읽음. 정말 없을 때만 그렇게 말함', async (t) => {
  const m = await stage(t);
  let settings = null; // null: 읽지 못함
  let on = null;
  const room = { serverUrl: 'https://s', user: { id: 1 }, on: (_, fn) => { on = fn; }, off() {}, api: async (_, path) => {
    if (path !== '/api/me/settings') return { bot: { alias: '' }, days7: 0, days30: 0, people: [], rooms: [] };
    if (!settings) throw Object.assign(new Error('fetch failed'), { code: 'offline' });
    return { settings };
  } };
  const part = () => m.container.textContent.split('안전 확인').slice(1).join('');
  const draw = async (key) => { await m.render(h(BotPage, { key, room, user: { id: 1, name: '나', features: { personalBot: true } }, toast() {} })); await act(async () => {}); };
  await draw('a');
  assert.doesNotMatch(part(), /확인한 에이전트가 없어요/);
  assert.match(part(), /불러오지 못했어요/);
  await act(async () => { noteConn(false); });
  assert.match(part(), /연결되면 보여 드려요/);
  settings = {};
  await act(async () => { noteConn(true); });
  await till(() => /확인한 에이전트가 없어요/.test(part()), '읽었는데 정말 없음', SOON);
  assert.doesNotMatch(part(), /연결되면|불러오지 못했어요/);
  settings = null;
  await draw('b');
  await act(async () => { on({ type: 'settings.changed', key: 'botIsolation', value: { platforms: [{ id: 'claude', state: 'ok', version: '9.9.9' }] } }); });
  assert.match(part(), /9\.9\.9/, '실패한 뒤에도 Mac 이 새로 올린 것은 바로 보임');
  assert.doesNotMatch(part(), /불러오지 못했어요/);
  await m.render(null);
  resetFails();
});

test('봇 설정의 안전 실행 상태: 이 경로가 없는 옛 서버는 없는 것으로 두고(다시 읽어도 같음), 당겨서 새로 고칠 때도 함께 읽음', async (t) => {
  const m = await stage(t);
  const room = { serverUrl: 'https://s', user: { id: 1 }, on() {}, off() {}, api: async (_, path) => {
    if (path !== '/api/me/settings') return { bot: { alias: '' }, days7: 0, days30: 0, people: [], rooms: [] };
    throw Object.assign(new Error('없는 경로예요.'), { status: 404, code: 'not_found' });
  } };
  await m.render(h(BotPage, { room, user: { id: 1, name: '나', features: { personalBot: true } }, toast() {} })); await act(async () => {});
  assert.match(m.container.textContent, /확인한 에이전트가 없어요/);
  assert.doesNotMatch(m.container.textContent, /없는 경로|불러오지 못했어요/);
  await m.render(null);
  const src = readFileSync(new URL('../src/ui/Me.jsx', import.meta.url), 'utf8');
  assert.match(src, /onPull=\{\(\) => Promise\.all\(\[load\(true\), loadIso\(true\)\]\)\}/);
});

test('봇 설정의 안전 실행 상태: 끊긴 동안 Mac 이 올린 것을 다시 이어지면 읽음. 그 읽기가 실패해도 보이던 것을 두고 스스로 다시 읽음', async (t) => {
  const m = await stage(t);
  let version = '1.0.0';
  let fail = false;
  let on = null;
  const room = { serverUrl: 'https://s', user: { id: 1 }, on: (_, fn) => { on = fn; }, off() {}, api: async (_, path) => {
    if (path !== '/api/me/settings') return { bot: { alias: '' }, days7: 0, days30: 0, people: [], rooms: [] };
    if (fail) throw Object.assign(new Error('fetch failed'), { code: 'offline' });
    return { settings: { botIsolation: { value: { platforms: [{ id: 'claude', state: 'ok', version }] } } } };
  } };
  await m.render(h(BotPage, { room, user: { id: 1, name: '나', features: { personalBot: true } }, toast() {} })); await act(async () => {});
  assert.match(m.container.textContent, /1\.0\.0/);
  version = '2.0.0';
  await act(async () => { on({ type: 'hello' }); });
  assert.match(m.container.textContent, /2\.0\.0/);
  version = '3.0.0'; fail = true;
  await act(async () => { on({ type: 'hello' }); });
  assert.match(m.container.textContent, /2\.0\.0/, '보이던 것은 그대로');
  assert.doesNotMatch(m.container.textContent, /불러오지 못했어요/, '스스로 읽어 보는 동안은 말하지 않음');
  fail = false;
  await act(async () => { noteConn(false); });
  await act(async () => { noteConn(true); });
  await till(() => /3\.0\.0/.test(m.container.textContent), '이어지면 다시 읽음', SOON);
  await m.render(null);
  resetFails();
});

/** 메뉴·시트가 자리와 움직임을 재는 것만 채움(작은 문서에는 없음) */
function boxes(m) {
  const make = m.doc.createElement;
  m.doc.createElement = function createElement(...a) { const el = make.apply(this, a); el.getBoundingClientRect ||= () => ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }); el.animate ||= () => ({ cancel() {}, finished: Promise.resolve() }); return el; };
}
const propsOf = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps'))];
for (const [name, code] of [['답을 잃음', 'offline'], ['서버 앞단이 답을 끊음', 'server_busy']]) {
  test(`다른 기기를 로그아웃시키다 ${name}: 실제로는 끝났으면 이어질 때 목록에서 빠짐`, async (t) => {
    const m = await stage(t);
    boxes(m);
    const phone = { id: 2, client: 'mobile', device: '옛 iPhone', lastSeen: '2026-12-20T00:00:00Z' };
    let devices = [{ id: 1, client: 'mac', device: '서재 Mac', current: true, lastSeen: '2026-12-20T00:00:00Z' }, phone];
    let up = true;
    const said = [];
    const room = { serverUrl: 'https://s', user: { id: 7 }, on() {}, off() {}, api: async (method) => {
      if (method === 'DELETE') { devices = devices.filter((d) => d !== phone); up = false; }
      if (!up) throw Object.assign(new Error('끊김'), { code });
      return { devices };
    } };
    await m.render(h(DevicesPage, { room, toast: (x) => said.push(x), onBack() {} })); await act(async () => {});
    const press = async (match) => { const el = m.doc.body.querySelectorAll('button').filter((x) => match.test(x.textContent)).pop(); assert.ok(el, String(match)); await act(async () => { await propsOf(el).onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: el }); }); await act(async () => {}); };
    await press(/옛 iPhone/);
    await press(/^그 기기에서 로그아웃$/);
    await press(/^로그아웃$/);
    assert.equal(said.length, 1);
    assert.match(m.container.textContent, /옛 iPhone/, '끝났는지 아직 모름');
    await act(async () => { noteConn(false); });
    up = true;
    await act(async () => { noteConn(true); });
    await till(() => !/옛 iPhone/.test(m.container.textContent), '끝난 기기가 목록에서 빠짐', SOON);
    assert.match(m.container.textContent, /서재 Mac/);
    assert.equal(said.length, 1, '줄이 사라지는 것으로 보여요');
    await m.render(null);
    resetFails();
  });
}

test('다른 기기를 로그아웃시키다 닿지 못한 뒤, 목록을 다시 읽기 전에 또 눌러 성공하면 줄만 빠짐', async (t) => {
  const m = await stage(t);
  boxes(m);
  let devices = [{ id: 1, client: 'mac', device: '서재 Mac', current: true, lastSeen: '2026-12-20T00:00:00Z' }, { id: 2, client: 'mobile', device: '옛 iPhone', lastSeen: '2026-12-20T00:00:00Z' }];
  let up = true;
  const said = [];
  const room = { serverUrl: 'https://s', user: { id: 10 }, on() {}, off() {}, api: async (method) => {
    if (!up) throw Object.assign(new Error('끊김'), { code: 'offline' });
    if (method === 'DELETE') devices = devices.slice(0, 1);
    return { devices };
  } };
  await m.render(h(DevicesPage, { room, toast: (x) => said.push(x), onBack() {} })); await act(async () => {});
  const press = async (match) => { const el = m.doc.body.querySelectorAll('button').filter((x) => match.test(x.textContent)).pop(); assert.ok(!!el, String(match)); await act(async () => { await propsOf(el).onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: el }); }); await act(async () => {}); };
  await press(/옛 iPhone/);
  await press(/^그 기기에서 로그아웃$/);
  up = false;
  await press(/^로그아웃$/);
  assert.equal(said.length, 1);
  up = true;
  await press(/^로그아웃$/); // 확인 시트는 열린 채
  assert.doesNotMatch(m.container.textContent, /옛 iPhone/);
  assert.equal(said.length, 1);
  await m.render(null);
  resetFails();
});

for (const [name, asked] of [['동작', false], ['확인', true]]) {
  test(`기기의 ${name} 시트를 연 채 그 기기가 다른 곳에서 끝나면 시트도 닫힘(누를 것이 남지 않고, 내가 한 일이 아니니 말하지 않음)`, async (t) => {
    const m = await stage(t);
    boxes(m);
    const mac = { id: 1, client: 'mac', device: '서재 Mac', current: true, lastSeen: '2026-12-20T00:00:00Z' };
    let devices = [mac, { id: 2, client: 'mobile', device: '옛 iPhone', lastSeen: '2026-12-20T00:00:00Z' }];
    let on = null;
    const said = [];
    const room = { serverUrl: 'https://s', user: { id: asked ? 8 : 9 }, on: (_, fn) => { on = fn; }, off() {}, api: async () => ({ devices }) };
    await m.render(h(DevicesPage, { room, toast: (x) => said.push(x), onBack() {} })); await act(async () => {});
    const find = (match) => m.doc.body.querySelectorAll('button').filter((x) => match.test(x.textContent)).pop();
    const press = async (match) => { const el = find(match); assert.ok(el, String(match)); await act(async () => { await propsOf(el).onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: el }); }); await act(async () => { await new Promise((r) => setTimeout(r, 600)); }); };
    await press(/옛 iPhone/);
    if (asked) await press(/^그 기기에서 로그아웃$/);
    const button = asked ? /^로그아웃$/ : /^그 기기에서 로그아웃$/;
    assert.ok(!!find(button));
    devices = [mac];
    await act(async () => { on({ type: 'devices.changed' }); });
    await till(() => !find(button), '시트가 닫힘', SOON);
    assert.deepEqual(said, []);
    await m.render(null);
    resetFails();
  });
}

test('로그아웃시킨 기기는 목록을 다시 읽지 못해도 바로 빠짐', () => {
  const src = readFileSync(new URL('../src/ui/Me.jsx', import.meta.url), 'utf8');
  assert.match(src, /if \(d\.current\) return room\.expire\('device_removed'\);\n\s*setList\(\(l\) => keepDevices\(who, l\.filter\(\(x\) => x\.id !== d\.id\)\)\);/);
});

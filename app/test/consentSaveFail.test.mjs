// 에이전트에 보내는 자료 허용을 바꾸다 실패했을 때(Mac·폰 같은 규칙): 읽기 실패와 저장 실패를 섞지 않고, 저절로 사라지지 않으며,
// 답만 잃어 서버 값과 화면이 거꾸로 남는 일이 없어요. 폰 화면은 mobile/test/consent-save-fail.test.mjs.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createServer } from 'vite';
import { mountMini } from './support/miniDom.mjs';

const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { default: Consent } = await server.ssrLoadModule('/src/components/BotConsentSettings.jsx');
const { ConsentRooms } = await server.ssrLoadModule('/src/components/BotConsent.jsx');
const { noteConn, resetFails } = await server.ssrLoadModule('/src/lib/appNotice.js');
const h = React.createElement;
const PATH = '/api/me/ai-consents';
const rooms = [{ id: 8, title: '점심방', spaceId: 1, joined: true }];
const bot = { provider: 'claude', scope: 'bot', spaceId: 1, version: 1 };
const ask = { provider: 'claude', scope: 'ask', roomId: null, version: 1 };
const lost = () => { throw new Error('fetch failed'); };
const OFF = [{ provider: 'claude', scope: 'workspace', spaceId: 1, roomIds: [8], version: 1, at: 1 }]; // [작업 공간]은 정한 적이 없으면 켜짐이라, 다른 스위치를 볼 때는 꺼 둠
const isOn = ([on]) => on;
const isOff = ([, off]) => off;

/** 설정 화면 하나. net.grants: 서버에 있는 값, net.revoked: 거둔 것(없으면 OFF), net.put(body): 바꾸기에 답하는 함수, net.get: 읽기에 답하는 함수(없으면 grants), net.checkAi: 연결한 AI 를 답하는 함수 */
async function open(t, net) {
  resetFails();
  const m = await mountMini(t, act);
  globalThis.cancelAnimationFrame ||= clearTimeout;
  const asked = [];
  const api = async (method, path, body) => {
    assert.equal(path, PATH);
    asked.push(method);
    const out = await (method === 'GET' ? (net.get ? net.get() : { grants: net.grants }) : net.put(body));
    return { revoked: net.revoked || OFF, tells: true, ...out };
  };
  const known = { api, checkAi: net.checkAi || (async () => ({ claude: { connected: true, available: true, login: 'ok' } })) };
  globalThis.window.room = new Proxy({}, { get: (_, name) => known[name] || (String(name).startsWith('on') ? () => () => {} : async () => ({})) });
  await m.render(h(ConsentRooms.Provider, { value: { spaces: [{ id: 1, name: '가나다 팀' }], spaceId: 1 } }, h(Consent, { rooms, heading: false })));
  await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
  const props = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps'))];
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 450)); });
  const click = async (el) => { await act(async () => { props(el).onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: el }); }); await settle(); };
  return {
    asked, settle, slots: () => m.container.querySelectorAll('.consent-slot').map((x) => x.textContent), ends: () => m.container.querySelectorAll('.consent-end').map((x) => x.textContent),
    text: () => m.container.textContent,
    switches: () => m.container.querySelectorAll('[role="switch"]').map((x) => [x.getAttribute('aria-checked') === 'true', !!props(x).disabled]),
    flip: (i) => click(m.container.querySelectorAll('[role="switch"]')[i]),
    tap: (sel) => { const el = m.container.querySelector(sel); assert.ok(el, `${sel} 없음: ${m.container.textContent}`); return click(el); },
    press: (label) => click(m.container.querySelectorAll('button').find((x) => x.textContent.startsWith(label))),
    close: async () => { await m.render(null); resetFails(); },
  };
}

test('서버가 바꾸지 않은 실패: 스위치는 원래 값 그대로, "바꾸지 못했어요"가 사람이 다시 누를 때까지 남음', async (t) => {
  const net = { grants: [bot, ask], put: () => { throw Object.assign(new Error('x'), { status: 503, code: 'server_busy' }); } };
  const page = await open(t, net);
  const before = page.switches();
  assert.ok(before.some(isOn));
  await page.flip(before.findIndex(isOn));
  assert.deepEqual(page.asked, ['GET', 'PUT', 'GET'], '실제 값을 한 번 읽음');
  assert.deepEqual(page.switches(), before);
  assert.match(page.text(), /바꾸지 못했어요/);
  assert.doesNotMatch(page.text(), /불러오지 못했어요|확인하지 못했어요/);
  await act(async () => { noteConn(false); });
  await act(async () => { noteConn(true); });
  await page.settle();
  assert.match(page.text(), /바꾸지 못했어요/, '저절로 사라지지 않음');
  assert.equal(page.asked.length, 3);
  net.put = () => ({ grants: net.grants = [ask] });
  await page.flip(before.findIndex(isOn));
  assert.doesNotMatch(page.text(), /바꾸지 못했어요/);
  assert.ok(!page.switches().some(isOn));
  await page.close();
});

for (const [grants, next] of [[[bot], []], [[], [bot]]]) {
  test(`바뀌었는데 답만 잃음: 실제 값을 읽어 바뀐 대로 보이고 실패라고 하지 않음(${grants.length ? '끄기' : '켜기'})`, async (t) => {
    const net = { grants, put: () => { net.grants = next; lost(); } };
    const page = await open(t, net);
    // 첫 스위치가 '내 봇'(bot)
    await page.flip(grants.length ? page.switches().findIndex(isOn) : 0);
    assert.equal(page.switches().filter(isOn).length, next.length);
    assert.doesNotMatch(page.text(), /못했어요/);
    await page.close();
  });
}

for (const applied of [true, false]) {
  test(`답도 실제 값도 받지 못함: 옛 값을 확실한 것처럼 두지 않고(누를 수 없음 + "확인하지 못했어요"), 이어지면 스스로 읽어 가림(${applied ? '바뀌어 있음' : '바뀌지 않음'})`, async (t) => {
    const net = { grants: [bot], put: () => { if (applied) net.grants = []; net.get = lost; lost(); } };
    const page = await open(t, net);
    await page.flip(page.switches().findIndex(isOn));
    assert.match(page.text(), /바뀌었는지 확인하지 못했어요/, '무엇을 모르는지 글만 보고 앎');
    assert.doesNotMatch(page.text(), /바꾸지 못했어요/, '바뀌었는지 모르니 단정하지 않음');
    assert.ok(page.switches().every(isOff), '확인할 때까지 누를 수 없음');
    await act(async () => { noteConn(false); });
    assert.match(page.text(), /확인하지 못했어요/, '내가 한 일의 결과라 끊긴 동안에도 까닭을 둠(스위치가 잠겨 있음)');
    assert.doesNotMatch(page.text(), /연결되면/);
    net.get = null;
    await act(async () => { noteConn(true); });
    await page.settle();
    assert.doesNotMatch(page.text(), /확인하지 못했어요/);
    assert.ok(!page.switches().some(isOff));
    assert.equal(page.switches().some(isOn), !applied, '서버의 실제 값');
    assert.equal(/바꾸지 못했어요/.test(page.text()), !applied, '바뀌지 않았으면 그때 말함');
    await page.close();
  });
}

test('서버가 받아들이지 않은 것(권한 없음)은 바뀌지 않은 것이 분명해 확인하지 못했다고 하지 않음', async (t) => {
  const net = { grants: [bot], put: () => { net.get = lost; throw Object.assign(new Error('x'), { status: 403, code: 'forbidden' }); } };
  const page = await open(t, net);
  await page.flip(page.switches().findIndex(isOn));
  assert.match(page.text(), /바꾸지 못했어요/);
  assert.ok(page.switches().some(([on, off]) => on && !off));
  await page.close();
});

test('따로 둔 허용 하나를 철회하다 답만 잃어도 같음', async (t) => {
  const net = { grants: [bot, ask], put: () => { net.get = lost; lost(); } };
  const page = await open(t, net);
  await page.press('철회');
  assert.match(page.text(), /확인하지 못했어요/);
  await act(async () => { noteConn(false); });
  net.get = null;
  await act(async () => { noteConn(true); });
  await page.settle();
  assert.match(page.text(), /바꾸지 못했어요/);
  await page.close();
});

test('어느 플랫폼이 연결됐는지 확인하지 못했을 때 마지막 허용을 꺼도 그 플랫폼은 남아 다시 켤 수 있음', async (t) => {
  const net = { grants: [bot], checkAi: async () => { throw new Error('x'); }, put: () => ({ grants: net.grants = net.grants.length ? [] : [bot] }) };
  const page = await open(t, net);
  assert.equal(page.switches().filter(isOn).length, 1);
  await page.flip(page.switches().findIndex(isOn));
  assert.equal(page.switches().filter(isOn).length, 0);
  assert.ok(page.switches().length, '스위치가 사라지지 않음');
  await page.flip(0);
  assert.equal(page.switches().filter(isOn).length, 1);
  await page.close();
});

test('실패 글은 바꾼 스위치 묶음 아래의 늘 있는 칸에 나와, 스위치 앞에 아무것도 끼어들지 않음', async (t) => {
  const net = { grants: [{ ...bot, roomIds: [8] }, ask], put: () => { throw Object.assign(new Error('x'), { status: 503 }); } };
  const page = await open(t, net);
  assert.deepEqual(page.slots(), ['', '', ''], '글이 없어도 칸은 있음(모든 플랫폼, 스위치 묶음, 내가 직접 시킬 때)');
  const n = page.switches().length;
  await page.flip(0);
  assert.deepEqual(page.slots(), ['', '바꾸지 못했어요.', '']);
  await page.press('철회');
  assert.deepEqual(page.slots(), ['', '', '바꾸지 못했어요.']);
  // 채널을 펼쳐 바꾼 것은 그 채널의 스위치 아래에
  await page.tap('.consent-rest');
  await page.tap('.consent-room');
  assert.deepEqual(page.ends(), [''], '펼친 채널 끝에도 늘 있음');
  await page.flip(n);
  assert.deepEqual([page.slots(), page.ends()], [['', '', ''], ['바꾸지 못했어요.']]);
  await page.close();
});

for (const [name, shut] of [['채널 묶음', '.consent-rest'], ['그 채널', '.consent-room']]) {
  test(`답도 실제 값도 받지 못한 채널을 접어도(${name}) 까닭이 보이는 자리로 옮겨 가고, 접은 채 스스로 풀림`, async (t) => {
    const net = { grants: [{ ...bot, roomIds: [8] }], put: () => { net.get = lost; lost(); } };
    const page = await open(t, net);
    const n = page.switches().length;
    await page.tap('.consent-rest');
    await page.tap('.consent-room');
    await page.flip(n);
    assert.match(page.ends()[0], /확인하지 못했어요/);
    await page.tap(shut);
    assert.match(page.slots()[1], /확인하지 못했어요/, '접으면 위 묶음 아래 칸에');
    assert.equal(page.text().split('확인하지 못했어요').length, 2, '한 곳에만');
    await act(async () => { noteConn(false); });
    net.get = null;
    await act(async () => { noteConn(true); });
    await page.settle();
    assert.doesNotMatch(page.text(), /확인하지 못했어요/);
    assert.ok(!page.switches().some(isOff), '접은 채로도 다시 누를 수 있음');
    await page.close();
  });
}

test('[작업 공간]은 정한 적이 없으면 켜짐이고, 끄면 거둔 것으로 적혀 꺼지고 다시 켜면 켜짐. 다른 용도는 꺼짐 그대로(2026-12-27 소유자 결정)', async (t) => {
  const sent = [];
  const net = { grants: [], revoked: [], put: ({ changes }) => {
    sent.push(changes);
    net.grants = changes[0].allowed ? [{ provider: 'claude', scope: 'workspace', spaceId: 1, roomIds: [8], version: 1 }] : [];
    net.revoked = changes[0].allowed ? [] : OFF;
    return { grants: net.grants };
  } };
  const page = await open(t, net);
  const on = () => page.switches().map(isOn);
  assert.deepEqual(on(), [false, false, true, false]);
  await page.flip(2);
  assert.deepEqual(on(), [false, false, false, false]);
  assert.doesNotMatch(page.text(), /못했어요/);
  await page.flip(2);
  assert.deepEqual(on(), [false, false, true, false]);
  assert.deepEqual(sent, [false, true].map((allowed) => [{ provider: 'claude', scope: 'workspace', spaceId: 1, version: 1, allowed }]));
  // 끄기를 적지 못하는 서버면 꺼졌다고 하지 않음(실제로 계속 보내므로)
  net.grants = []; net.put = () => ({ grants: [], revoked: [] });
  await page.flip(2);
  assert.equal(on()[2], true);
  assert.match(page.text(), /바꾸지 못했어요/);
  await page.close();
});

test('바꾼 답에 거둔 것을 싣지 않는 서버면 다시 읽어, 다른 스위치를 바꿔도 꺼 둔 [작업 공간]이 켜져 보이지 않음', async (t) => {
  const net = { grants: [], put: () => { net.grants = [bot]; return { grants: net.grants, revoked: undefined, tells: undefined }; } };
  const page = await open(t, net);
  await page.flip(0);
  assert.deepEqual([page.switches().map(isOn), page.asked], [[true, false, false, false], ['GET', 'PUT', 'GET']]);
  await page.close();
});

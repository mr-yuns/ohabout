// 에이전트에 보내는 자료 허용을 바꾸다 실패했을 때(Mac 과 같은 규칙, app/test/consentSaveFail.test.mjs): 읽기 실패와 저장 실패를 섞지 않고,
// 저절로 사라지지 않으며, 답만 잃어 서버 값과 화면이 거꾸로 남는 일이 없어요. 당겨서 새로 고침이 되면 실패 표시도 지워요.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React, { act } from 'react';
import { createServer } from 'vite';
import { mountMini } from '../../app/test/support/miniDom.mjs';

const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { default: Consent } = await server.ssrLoadModule('/src/ui/AiConsentSettings.jsx');
const { installConsent } = await server.ssrLoadModule('/src/ui/aiConsent.js');
const { noteConn, resetFails } = await server.ssrLoadModule('/@fs' + new URL('../../app/src/lib/appNotice.js', import.meta.url).pathname);
const h = React.createElement;
const PATH = '/api/me/ai-consents';
const rooms = [{ id: 8, title: '점심방', spaceId: 1, joined: true }];
const bot = { provider: 'claude', scope: 'bot', spaceId: 1, version: 1 };
const ask = { provider: 'claude', scope: 'ask', roomId: null, version: 1 };
const lost = () => { throw new Error('fetch failed'); };
const OFF = [{ provider: 'claude', scope: 'workspace', spaceId: 1, roomIds: [8], version: 1, at: 1 }]; // [작업 공간]은 정한 적이 없으면 켜짐이라, 다른 스위치를 볼 때는 꺼 둠
const isOn = ([on]) => on;
const isOff = ([, off]) => off;

/** 설정 화면 하나. net.grants: 서버에 있는 값, net.revoked: 거둔 것(없으면 OFF), net.put(body): 바꾸기에 답하는 함수, net.get: 읽기에 답하는 함수(없으면 grants), net.info: Mac 에 연결한 AI 를 답하는 함수 */
async function open(t, net) {
  resetFails();
  const m = await mountMini(t, act);
  globalThis.cancelAnimationFrame ||= clearTimeout;
  // 시트가 여닫히는 움직임은 바로 끝난 것으로
  const make = document.createElement;
  document.createElement = (tag) => Object.assign(make(tag), { getBoundingClientRect: () => ({ left: 0, right: 0, width: 0 }), animate: () => ({ cancel() {}, finish() {}, finished: Promise.resolve(), set onfinish(fn) { fn?.(); } }) });
  const asked = [];
  const api = async (method, path, body) => {
    if (path === '/api/rooms/8?limit=1&members=lite') return { members: net.members || [{ userId: 2, ai: 'claude' }] };
    assert.equal(path, PATH);
    asked.push(method);
    const out = await (method === 'GET' ? (net.get ? net.get() : { grants: net.grants }) : net.put(body));
    return { revoked: net.revoked || OFF, tells: true, ...out };
  };
  const session = { epoch: 1, user: { id: 1 }, api, remote: { info: net.info || (async () => ({ ais: [{ id: 'claude', connected: true }] })) } };
  const notes = []; // 다른 화면이 쓰는 알림 줄(이 화면에서는 나오지 않아야 해요)
  session.user = { id: 1 };
  installConsent(session, 1, (sheet) => sheet?.answer(net.answer ?? true), () => notes.push('알림 줄'), (id) => rooms.find((r) => r.id === id));
  const again = { current: null };
  await m.render(h(Consent, { session, user: { id: 1, email: 'a@example.com' }, rooms, spaces: [{ id: 1, name: '가나다 팀' }], spaceId: 1, again }));
  await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
  const props = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps'))];
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 450)); });
  const click = async (el) => { await act(async () => { props(el).onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: el }); }); await settle(); };
  const change = async (el, checked) => { await act(async () => { props(el).onChange({ target: { checked }, currentTarget: el }); }); await settle(); };
  const all = (tag) => [...new Set([...document.body.querySelectorAll(tag), ...m.container.querySelectorAll(tag)])]; // 시트는 화면 밖(body)에 그려져요
  const inputs = (type) => all('input').filter((x) => props(x).type === type);
  const boxes = () => m.container.querySelectorAll('input').filter((x) => props(x).type === 'checkbox');
  return {
    asked, notes, settle, change, inputs, pressLast: (test) => click(all('button').filter((x) => test(x, props(x))).at(-1)), rooms: () => m.container.querySelectorAll('.consent-slot').map((x) => x.getAttribute('data-room')), slots: () => m.container.querySelectorAll('.consent-slot').map((x) => x.textContent), pull: () => act(async () => { await again.current(); }), pullNow: () => again.current(),
    text: () => m.container.textContent,
    switches: () => boxes().map((x) => [!!props(x).checked, !!props(x).disabled]),
    flip: async (i) => { const el = boxes()[i]; await act(async () => { props(el).onChange({ target: { checked: !props(el).checked }, currentTarget: el }); }); await settle(); },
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

test('첫 읽기가 실패한 뒤 당겨서 새로 고침이 되면 실패 표시를 지우고, Mac 의 플랫폼 목록도 함께 읽음(자는 Mac 은 기다리지 않음)', async (t) => {
  let infos = 0;
  const net = { grants: [bot], get: lost, info: () => { infos += 1; return infos > 1 ? new Promise(() => {}) : Promise.resolve({ ais: [{ id: 'claude', connected: true }] }); } };
  const page = await open(t, net);
  assert.match(page.text(), /불러오지 못했어요/);
  await assert.rejects(async () => { await page.pull(); }, /fetch failed/, '또 실패하면 당긴 자리에서 알리게 던짐');
  net.get = null;
  const n = infos;
  await page.pull();
  assert.doesNotMatch(page.text(), /불러오지 못했어요/);
  assert.ok(page.switches().some(isOn));
  assert.equal(infos, n + 1);
  await page.close();
});

test('당겨 읽어도 바뀌었는지 모르던 것은 가려서 말하고, 이미 말한 실패는 지움', async (t) => {
  const net = { grants: [bot], put: () => { net.get = lost; lost(); } };
  const page = await open(t, net);
  await page.flip(page.switches().findIndex(isOn));
  assert.match(page.text(), /확인하지 못했어요/);
  net.get = null;
  await page.pull();
  assert.match(page.text(), /바꾸지 못했어요/);
  await page.pull();
  assert.doesNotMatch(page.text(), /못했어요/);
  await page.close();
});

test('어느 플랫폼이 연결됐는지 아직 모를 때 마지막 허용을 꺼도 그 플랫폼은 남아 다시 켤 수 있음', async (t) => {
  const net = { grants: [bot], info: () => new Promise(() => {}), put: () => ({ grants: net.grants = net.grants.length ? [] : [bot] }) };
  const page = await open(t, net);
  await act(async () => { await new Promise((r) => setTimeout(r, 1600)); }); // 잠깐은 Mac 의 답을 기다림
  assert.equal(page.switches().filter(isOn).length, 1);
  await page.flip(page.switches().findIndex(isOn));
  assert.equal(page.switches().filter(isOn).length, 0);
  assert.ok(page.switches().length, '스위치가 사라지지 않음');
  await page.flip(0);
  assert.equal(page.switches().filter(isOn).length, 1);
  await page.close();
});

test('실패 글은 바꾼 스위치 묶음 아래의 늘 있는 칸에 나와, 스위치 앞에 아무것도 끼어들지 않음', async (t) => {
  const net = { grants: [bot, ask], put: () => { throw Object.assign(new Error('x'), { status: 503 }); } };
  const page = await open(t, net);
  const before = page.slots().length;
  assert.ok(before >= 2, '글이 없어도 칸은 있음');
  assert.ok(page.slots().every((x) => x === ''));
  await page.flip(0);
  assert.deepEqual(page.slots(), ['', '바꾸지 못했어요.', ...Array(before - 2).fill('')], '맨 위(모든 플랫폼)의 칸은 비어 있음');
  assert.equal(page.text().split('바꾸지 못했어요').length, 2, '한 곳에만');
  await page.press('철회');
  assert.deepEqual(page.slots(), ['', '', '바꾸지 못했어요.', ...Array(before - 3).fill('')], '철회는 허용 목록 아래');
  await page.close();
});

test('당겨 읽는 사이 끈 스위치는 늦게 온 옛 값으로 다시 켜져 보이지 않음', async (t) => {
  const net = { grants: [bot], put: () => ({ grants: net.grants = [] }) };
  const page = await open(t, net);
  const held = [];
  net.get = () => new Promise((done) => held.push(done));
  let pulled;
  await act(async () => { pulled = page.pullNow(); });
  await page.flip(page.switches().findIndex(isOn));
  assert.ok(!page.switches().some(isOn));
  await act(async () => { held[0]({ grants: [bot] }); await pulled; });
  assert.ok(!page.switches().some(isOn), '서버는 꺼짐');
  // 바꾼 뒤에 물은 읽기는 그대로 받아요
  await act(async () => { pulled = page.pullNow(); });
  await act(async () => { held[1]({ grants: [bot] }); await pulled; });
  assert.ok(page.switches().some(isOn));
  await page.close();
});

/** '다른 사람이 부를 때'에서 채널을 고르고 플랫폼 스위치를 켜요 */
async function allowMore(page) {
  await page.pressLast((x) => x.textContent.startsWith('채널'));
  await page.change(page.inputs('radio').at(-1), true);
  await page.change(page.inputs('checkbox').at(-1), true);
}

test('다른 사람이 부를 때의 플랫폼은 내 Mac 에 연결한 것이 아니라 그 채널 구성원의 봇이 쓰는 것이고, 켜고 끌 수 있음(S2B-09)', async (t) => {
  const puts = [];
  const net = { grants: [], info: async () => { throw new Error('Mac 없음'); }, members: [{ userId: 1, ai: 'none' }, { userId: 2, ai: 'codex' }], put: (body) => {
    puts.push(body);
    const { allowed, ...g } = body.changes?.[0] || body;
    return { grants: net.grants = allowed ? [g] : [] };
  } };
  const page = await open(t, net);
  assert.equal(page.switches().length, 0);
  await allowMore(page);
  assert.match(page.text(), /Codex · OpenAI/);
  assert.doesNotMatch(page.text(), /Claude/);
  assert.deepEqual(net.grants, [{ provider: 'codex', scope: 'context', roomId: 8, version: 1 }]);
  assert.deepEqual(page.switches(), [[true, false]]);
  await page.flip(0);
  assert.deepEqual(puts.at(-1), { changes: [{ provider: 'codex', scope: 'context', roomId: 8, version: 1, allowed: false }] });
  assert.deepEqual(page.switches(), [[false, false]], '끈 줄은 그 자리에 남음');
  await page.close();
});

for (const [name, after, seen, unseen] of [
  ['저장됨', 'saved', /내 글을 참고 자료로/, /못했어요|허용한 항목이 없어요/],
  ['저장되지 않음', 'not', /바꾸지 못했어요/, /확인하지 못했어요/],
  ['값도 읽지 못함', 'unknown', /확인하지 못했어요/, /바꾸지 못했어요/],
]) {
  test(`더 허용한 답만 잃음(${name}): 실제 값을 읽어 가리고, 알림 줄로 따로 말하지 않음`, async (t) => {
    const net = { grants: [], put: (body) => { if (after !== 'not') net.grants = [{ provider: body.provider, scope: body.scope, roomId: body.roomId, version: 1 }]; if (after === 'unknown') net.get = lost; lost(); } };
    const page = await open(t, net);
    await allowMore(page);
    assert.equal(page.asked.filter((x) => x === 'PUT').length, 1);
    assert.match(page.text(), seen);
    assert.doesNotMatch(page.text(), unseen);
    assert.deepEqual(page.notes, []);
    if (after === 'unknown') {
      net.get = null;
      await page.press('바뀌었는지 확인하지 못했어요');
      assert.doesNotMatch(page.text(), /못했어요/);
      assert.equal(page.asked.filter((x) => x === 'PUT').length, 1, '다시 저장하지 않음');
    }
    await page.close();
  });
}

test('더 허용의 확인에서 허용하지 않으면 실패라고 하지 않음', async (t) => {
  const net = { grants: [], answer: false, put: () => assert.fail('저장하지 않음') };
  const page = await open(t, net);
  await allowMore(page);
  assert.doesNotMatch(page.text(), /못했어요/);
  assert.deepEqual(page.notes, []);
  await page.close();
});

test('채널 시트에서 답도 실제 값도 받지 못한 뒤 시트를 닫으면 까닭이 화면의 칸으로 와서, 닫은 채 스스로 풀림(Mac 의 접은 묶음과 같음)', async (t) => {
  const net = { grants: [bot], put: () => { net.get = lost; lost(); } };
  const page = await open(t, net);
  await page.pressLast((x) => x.textContent.startsWith('# 점심방'));
  await page.change(page.inputs('checkbox').at(-1), !page.inputs('checkbox').at(-1).checked);
  await page.pressLast((x, p) => 'data-close' in p);
  assert.match(page.slots()[1], /확인하지 못했어요/);
  assert.ok(page.switches().every(isOff));
  await act(async () => { noteConn(false); });
  net.get = null;
  await act(async () => { noteConn(true); });
  await page.settle();
  assert.doesNotMatch(page.text(), /확인하지 못했어요/);
  assert.ok(!page.switches().some(isOff));
  await page.close();
});

test('실패 글의 칸: 가장 긴 글이 놓일 만큼 늘 비워 둬서 큰 글씨·좁은 폭에서 두 줄이 되어도 아래 줄이 움직이지 않음', async (t) => {
  const css = readFileSync(new URL('../src/ui/aiConsentSettings.css', import.meta.url), 'utf8');
  assert.match(readFileSync(new URL('../src/ui/AiConsentPrompt.jsx', import.meta.url), 'utf8'), /import '@app\/components\/WorkspaceConsent\.css';[^\n]*\nimport '\.\/aiConsentSettings\.css';/, '두 화면 가운데 먼저 읽히는 쪽: 폰 모양이 뒤라야 이 칸의 높이가 자리를 차지해요(S2M-17)');
  const slot = css.match(/^\.consent-slot \{([^}]*)\}/m)[1];
  assert.match(slot, /[^-]height: auto;/, '함께 싣는 Mac 규칙(32px)이 다시 살아나지 않게');
  assert.match(slot, /min-height: max\(30px, 1\.75rem\)/, '보통 크기에서는 한 줄 자리만');
  const room = css.match(/^\.consent-slot::before \{([^}]*)\}/m)[1];
  assert.match(room, /content: attr\(data-room\); visibility: hidden;/, '보이지도 읽히지도 않는 같은 글이 자리를 지킴');
  assert.match(css, /\.consent-slot::before, \.consent-slot > \.error-line \{ grid-area: 1 \/ 1;/, '글은 그 자리 위에');
  assert.match(css, /\.consent-slot button\.fail-row::after \{[^}]*inset: min\(0px, calc\(\(100% - var\(--tap\)\) \/ 2\)\) 0/, '누르는 칸은 44 그대로');
  const page = await open(t, { grants: [bot] });
  assert.ok(page.rooms().length);
  for (const x of page.rooms()) assert.equal(x, '바뀌었는지 확인하지 못했어요');
  await page.close();
});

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

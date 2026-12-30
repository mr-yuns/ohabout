// 설정 › 에이전트에 보내는 자료: 다이렉트 메시지도 채널과 같은 줄로 보고 끌 수 있고, 켜진 것이 있으면 [모두 철회]가 보임(폰과 같음, mobile/test/consent-dms.test.mjs).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createServer } from 'vite';
import { CHAT_PLATFORM_IDS } from '../electron/agentPlatforms.mjs';
import { mountMini } from './support/miniDom.mjs';

const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { default: Consent } = await server.ssrLoadModule('/src/components/BotConsentSettings.jsx');
const { ConsentRooms } = await server.ssrLoadModule('/src/components/BotConsent.jsx');
const h = React.createElement;
const rooms = [{ id: 8, title: '점심방', spaceId: 1, joined: true }, ...[[21, '김하나'], [22, '박세찬'], [23, '이도윤']].map(([id, title]) => ({ id, title, spaceId: 1, joined: true, dm: { userId: id } }))];
/** 서버처럼 바꾸기를 담아 두고 거둔 것과 함께 답함(모두 철회는 모든 플랫폼). keep: 모두 철회해도 [작업 공간]이 그대로인 서버 */
function saved({ keep = false, whole = true } = {}) {
  let grants = [], revoked = [];
  const bodies = [];
  return {
    bodies, answer: () => ({ grants, revoked, ...(whole ? { allowAll: true } : {}) }),
    put: (body) => {
      bodies.push(body);
      if (body.clear) { grants = []; if (!keep) revoked = CHAT_PLATFORM_IDS.map((provider) => ({ provider, scope: 'workspace', version: 1, spaceId: 1, at: 1, roomIds: rooms.filter((r) => r.spaceId === 1).map((r) => r.id) })); }
      if (body.allow) { // 진짜 서버처럼 이 플랫폼들의 개인 요청·워크스페이스·다이렉트 메시지를 모두 켜요
        const at = [{ roomId: null }, { spaceId: 1, roomIds: [8] }, ...[21, 22, 23].map((roomId) => ({ roomId }))];
        grants = [...grants.filter((g) => !body.allow.includes(g.provider)), ...body.allow.flatMap((provider) => at.flatMap((x) => (x.roomId === null ? ['private', 'files'] : ['bot', 'context', 'service', 'workspace', 'game']).map((scope) => ({ ...x, provider, scope, version: 1 }))))];
        revoked = revoked.filter((g) => !body.allow.includes(g.provider));
        return { grants, revoked, allowAll: true };
      }
      for (const { allowed, ...g } of body.changes || (body.clear ? [] : [body])) {
        const same = (x) => x.provider === g.provider && x.scope === g.scope && x.roomId === g.roomId && x.spaceId === g.spaceId;
        grants = [...grants.filter((x) => !same(x)), ...(allowed ? [g] : [])];
        revoked = [...revoked.filter((x) => !same(x)), ...(allowed || g.scope !== 'workspace' ? [] : [{ ...g, at: 1 }])].map((x) => (allowed && x.roomIds && x.scope === g.scope ? { ...x, roomIds: x.roomIds.filter((id) => id !== g.roomId) } : x));
      }
      return { grants, revoked, ...(whole ? { allowAll: true } : {}) };
    },
  };
}

/** 방 목록을 둘씩 받는 화면. 두 번째 받기는 실패(fail)할 수 있음 */
function paged(view, calls, fail = false) {
  return function Paged() {
    const [page, setPage] = React.useState({ n: 2, loading: false, failed: false });
    const onMore = (want) => {
      calls.push([page.n, want?.({}) ?? null]);
      setPage((x) => ({ ...x, loading: true }));
      setTimeout(() => act(() => setPage((x) => (fail && x.n === 4 ? { ...x, loading: false, failed: true } : { n: x.n + 2, loading: false, failed: false }))), 20);
    };
    return view(LONG.slice(0, page.n), page.n < LONG.length ? { loading: page.loading, failed: page.failed, onMore } : null);
  };
}
const LONG = [rooms[0], ...Array.from({ length: 6 }, (_, i) => ({ id: 50 + i, title: `상대 ${i}`, spaceId: 1, joined: true, dm: { userId: 50 + i } }))];

async function open(t, net, { connected = true, names = ['claude'], paging = null, check = null, ...props } = {}) {
  const m = await mountMini(t, act);
  globalThis.cancelAnimationFrame ||= clearTimeout;
  const known = { api: async (method, _path, body) => ({ ...await (method === 'GET' ? net.answer() : net.put(body)), tells: true }), checkAi: check || (async () => Object.fromEntries(names.map((id) => [id, { connected, available: true, login: 'ok' }]))) };
  globalThis.window.room = new Proxy({}, { get: (_, name) => (name === 'onEvent' ? (fn) => { heard.add(fn); return () => heard.delete(fn); } : known[name]) || (String(name).startsWith('on') ? () => () => {} : async () => ({})) });
  const heard = new Set();
  const view = (list, more = null) => h(ConsentRooms.Provider, { value: { more, spaces: [{ id: 1, name: '가나다 팀' }], spaceId: 1 } }, h(Consent, { rooms: list, heading: false, ...props }));
  await m.render(paging ? h(paged(view, paging.calls, paging.fail)) : view(rooms));
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 450)); });
  for (let i = 0; i < (paging ? 4 : 1); i++) await settle(); // 쪽마다 한 번 그려야 다음 쪽을 물어요
  const props$ = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps'))];
  const all = (sel) => [...new Set([...m.container.querySelectorAll(sel), ...document.body.querySelectorAll(sel)])];
  const click = async (el) => { assert.ok(el, m.container.textContent); await act(async () => { props$(el).onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: el, target: el }); }); await settle(); };
  return {
    settle, text: () => m.container.textContent, on: () => m.container.querySelectorAll('[role="switch"]').map((x) => x.getAttribute('aria-checked') === 'true'),
    press: (label) => click(all('button').filter((x) => x.textContent.startsWith(label)).at(-1)),
    flip: (i) => click(m.container.querySelectorAll('[role="switch"]')[i]),
    revokeAll: () => click(all('.set-row').filter((x) => /^모든 플랫폼모두 철회/.test(x.textContent))[0]?.querySelector('button')),
    hear: async (msg) => { await act(async () => { for (const fn of heard) fn(msg); }); await settle(); },
    close: () => m.render(null),
  };
}

test('다이렉트 메시지: 접은 한 줄에 켜진 것이 보이고, 펼쳐서 한 사람과의 대화만 끌 수 있음', async (t) => {
  const net = saved(); const page = await open(t, net);
  assert.match(page.text(), /채널 1개 모두 위와 같아요다이렉트 메시지 3개\u00a0· 작업 공간만/);
  assert.doesNotMatch(page.text(), /김하나/, '많아도 길어지지 않게 접어 둠');
  await page.press('다이렉트 메시지 3개');
  assert.match(page.text(), /김하나작업 공간만박세찬작업 공간만이도윤작업 공간만/);
  await page.press('김하나');
  assert.deepEqual(page.on(), [false, false, true, false, false, false, true, false], '위 네 줄과 그 대화의 네 줄');
  await page.flip(6);
  assert.deepEqual(net.bodies, [{ changes: [{ roomId: 21, scope: 'workspace', provider: 'claude', version: 1, allowed: false }] }]);
  assert.match(page.text(), /다르게 둔 다이렉트 메시지 1개김하나보내지 않음/);
  assert.match(page.text(), /나머지 다이렉트 메시지 2개\u00a0· 작업 공간만/);
  assert.doesNotMatch(page.text(), /모든 채널과 같게|바꾸지 못했어요/);
  await page.close();
});
test('[모두 철회]: 허용한 것이 없어도 켜진 [작업 공간]이 있으면 보이고, 누르면 모두 꺼지고 사라짐', async (t) => {
  const net = saved(); const page = await open(t, net);
  await page.revokeAll();
  assert.deepEqual(net.bodies, [], '묻고 나서');
  assert.match(document.body.textContent, /모두 철회할까요\?/);
  await page.press('모두 철회');
  assert.deepEqual(net.bodies, [{ clear: true }]);
  assert.deepEqual(page.on(), [false, false, false, false]);
  assert.match(page.text(), /다이렉트 메시지 3개\u00a0· 보내지 않음/);
  assert.doesNotMatch(page.text(), /모두 철회|바꾸지 못했어요/);
  await page.press('다이렉트 메시지 3개'); await page.press('박세찬'); await page.flip(6);
  assert.match(page.text(), /모두 철회/, '하나를 다시 켜면 다시 보임');
  await page.close();
});
test('연결한 에이전트를 확인하는 동안에는 불러오는 중만 보이고, 확인이 끝나면 스위치와 [모두 철회]가 함께 나옴', async (t) => {
  let answer; const wait = new Promise((r) => { answer = r; });
  const net = saved(); net.put({ roomId: 8, scope: 'context', provider: 'claude', version: 1, allowed: true });
  const page = await open(t, net, { check: () => wait });
  assert.equal(page.text(), '불러오는 중', '저장된 허용도, 다른 사람이 부를 때의 묶음도 먼저 나왔다가 밀리지 않게');
  answer({ claude: { connected: true, available: true, login: 'ok' } }); await page.settle();
  assert.match(page.text(), /모든 플랫폼모두 철회모두 허용.*다이렉트 메시지 3개\u00a0· 작업 공간만/);
  await page.close();
});
test('[모두 철회]를 눌렀는데 켜진 것이 그대로면 바꾸지 못했다고 말함', async (t) => {
  const net = saved({ keep: true }); const page = await open(t, net);
  await page.revokeAll(); await page.press('모두 철회');
  assert.match(page.text(), /모든 플랫폼모두 철회모두 허용바꾸지 못했어요/);
  assert.deepEqual(page.on(), [false, false, true, false]);
  await page.close();
});
for (const [name, props] of [['처음 설정', { workspaceOnly: true }], ['채널의 창', { workspaceOnly: true, room: rooms[0] }], ['연결한 에이전트가 없음', { connected: false }]]) {
  test(`${name}: 다이렉트 메시지 줄도 [모두 철회]도 없음`, async (t) => {
    const page = await open(t, saved(), props);
    assert.doesNotMatch(page.text(), /다이렉트 메시지 3개|모두 철회/);
    await page.close();
  });
}
for (const [name, props, fail, want, count] of [['끝까지', {}, false, [2, 4, 6], '6'], ['받지 못하면 멈춤', {}, true, [2, 4], '3'], ['처음 설정에서는 받지 않음', { workspaceOnly: true }, false, [], undefined]]) {
  test(`방 목록을 쪽으로 받는 중이면 이 화면이 열려 있는 동안 나머지 대화까지 이어 받음: ${name}`, async (t) => {
    const calls = []; const page = await open(t, saved(), { paging: { calls, fail }, ...props });
    assert.deepEqual([calls.map(([n]) => n), /다이렉트 메시지 (\d)개/.exec(page.text())?.[1], calls.every(([, w]) => w === false)], [want, count, true]);
    await page.close();
  });
}

test('[모두 허용]: 연결한 모든 플랫폼을 한 번에 켜고, 다 켜지면 [모두 철회]만 남음', async (t) => {
  const net = saved(); const page = await open(t, net, { names: ['claude', 'codex'] });
  assert.match(page.text(), /^모든 플랫폼모두 철회모두 허용/, '플랫폼을 고르기 전 맨 위');
  await page.press('모두 허용');
  assert.match(document.body.textContent, /모두 허용할까요\?/); assert.match(document.body.textContent, /Claude Code, Codex에/, '받는 곳을 이름으로');
  assert.deepEqual(net.bodies, [], '물은 뒤에만');
  await page.press('모두 허용');
  assert.deepEqual(net.bodies, [{ allow: ['claude', 'codex'] }]);
  assert.match(page.text(), /^모든 플랫폼모두 철회(?!모두 허용)/);
  assert.ok(page.on().every(Boolean)); assert.doesNotMatch(page.text(), /바꾸지 못했어요/);
  assert.match(page.text(), /내가 직접 시킬 때개인 요청철회파일철회/, '고른 플랫폼의 것만');
  await page.flip(0);
  assert.match(page.text(), /^모든 플랫폼모두 철회모두 허용/, '하나라도 끄면 다시 둘 다');
  await page.close();
});
test('[모두 허용]: 켜진 것이 하나도 없으면 그것만', async (t) => {
  const net = saved(); net.put({ clear: true }); const page = await open(t, net);
  assert.match(page.text(), /^모든 플랫폼모두 허용/); assert.doesNotMatch(page.text(), /모두 철회/);
  await page.close();
});
test('[모두 허용]: 받지 못하는 옛 서버면 [모두 철회]만', async (t) => {
  const old = await open(t, saved({ whole: false }));
  assert.match(old.text(), /^모든 플랫폼모두 철회(?!모두 허용)/);
  await old.close();
});

test('다른 기기에서 바꾸면 열어 둔 화면도 바로 그 값으로 바뀜', async (t) => {
  const net = saved(); const page = await open(t, net);
  net.put({ allow: ['claude'] });
  await page.hear({ type: 'presence' });
  assert.ok(page.on().includes(false), '상관없는 알림에는 다시 읽지 않음');
  await page.hear({ type: 'consents.changed' });
  assert.ok(page.on().length && page.on().every(Boolean), '허용한 값');
  net.put({ clear: true });
  await page.hear({ type: 'hello' });
  assert.ok(!page.on().includes(true), '다시 이어지면 그사이 바뀐 값');
});

test('바꾸는 중에 다른 기기가 바꾸면, 끝난 뒤 다시 읽어 그 값으로 보임', async (t) => {
  const net = saved(); const page = await open(t, net);
  const put = net.put; let done;
  net.put = (body) => { const answer = put(body); return new Promise((ok) => { done = () => ok(answer); }); };
  await page.flip(0);
  put({ clear: true });
  await page.hear({ type: 'consents.changed' });
  await act(async () => done()); await page.settle();
  assert.ok(!page.on().includes(true), '늦게 온 바꾸기의 답이 아니라 지금 값');
  await page.close();
});

test('[모두 허용]이 물을 때 함께 켜는 것을 빠짐없이 말하고, 맨 위 줄은 스위치를 바꿔도 늘 있음', async (t) => {
  const net = saved(); const page = await open(t, net);
  const top = () => /^모든 플랫폼(모두 철회)?(모두 허용)?/.exec(page.text())?.[0];
  assert.equal(top(), '모든 플랫폼모두 철회모두 허용');
  await page.flip(2);
  await page.press('모두 허용');
  assert.match(document.body.textContent, /개인 봇 요청.*서비스 봇 요청과 자동 실행.*내가 쓴 글.*작업 내용.*게임.*첨부한 파일/);
  await page.press('모두 허용');
  assert.equal(top(), '모든 플랫폼모두 철회');
  await page.flip(0);
  assert.equal(top(), '모든 플랫폼모두 철회모두 허용');
  await page.close();
});

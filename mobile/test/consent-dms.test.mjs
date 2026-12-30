// 설정 › 에이전트에 보내는 자료: 다이렉트 메시지도 채널과 같은 줄로 보고 끌 수 있고, 켜진 것이 있으면 [모두 철회]가 보임(Mac 과 같음, app/test/consentDms.test.mjs).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createServer } from 'vite';
import { CHAT_PLATFORM_IDS } from '../../app/electron/agentPlatforms.mjs';
import { mountMini } from '../../app/test/support/miniDom.mjs';
import { consentStore } from '../../app/test/support/consentStore.mjs';

const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { default: Consent } = await server.ssrLoadModule('/src/ui/AiConsentSettings.jsx');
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

async function open(t, net, { paging = null, list = rooms, info = async () => ({ ais: [{ id: 'claude', connected: true }] }), macs = [{ sid: 'm1' }], consentStops = async () => null, ...props } = {}) {
  const m = await mountMini(t, act);
  globalThis.cancelAnimationFrame ||= clearTimeout;
  const make = document.createElement; // 시트가 여닫히는 움직임은 바로 끝난 것으로
  document.createElement = (tag) => Object.assign(make(tag), { getBoundingClientRect: () => ({ left: 0, right: 0, width: 0 }), animate: () => ({ cancel() {}, finish() {}, finished: Promise.resolve(), set onfinish(fn) { fn?.(); } }) });
  const heard = new Set();
  const session = { on: (_, fn) => heard.add(fn), off: (_, fn) => heard.delete(fn), epoch: 1, user: { id: 1 }, remote: { info, macs, consentStops }, api: async (method, _path, body) => ({ ...await (method === 'GET' ? net.answer() : net.put(body)), tells: true }) };
  const view = (list, more = null) => h(Consent, { session, user: { id: 1 }, rooms: list, more, spaces: [{ id: 1, name: '가나다 팀' }], spaceId: 1, ...props });
  await m.render(paging ? h(paged(view, paging.calls, paging.fail)) : view(list));
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 450)); });
  for (let i = 0; i < (paging ? 4 : 1); i++) await settle(); // 쪽마다 한 번 그려야 다음 쪽을 물어요
  const props$ = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps'))];
  const all = (sel) => [...new Set([...m.container.querySelectorAll(sel), ...document.body.querySelectorAll(sel)])];
  const click = async (el) => { assert.ok(el, m.container.textContent); await act(async () => { props$(el).onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: el, target: el }); }); await settle(); };
  const boxes = () => all('input').filter((x) => props$(x).type === 'checkbox');
  return {
    settle, text: () => m.container.textContent, on: () => boxes().map((x) => !!props$(x).checked), sheet: () => all('.sheet').map((x) => x.textContent).join('|'),
    press: (label) => click(all('button').filter((x) => x.textContent.startsWith(label)).at(-1)),
    flip: async (i) => { const el = boxes()[i]; await act(async () => { props$(el).onChange({ target: { checked: !props$(el).checked }, currentTarget: el }); }); await settle(); },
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
  assert.match(page.sheet(), /김하나/); assert.doesNotMatch(page.sheet(), /# 김하나/);
  assert.deepEqual(page.on(), [false, false, true, false, false, false, true, false], '위 네 줄과 시트의 네 줄');
  await page.flip(6);
  assert.deepEqual(net.bodies, [{ changes: [{ roomId: 21, scope: 'workspace', provider: 'claude', version: 1, allowed: false }] }]);
  assert.match(page.text(), /다르게 둔 다이렉트 메시지 1개김하나보내지 않음/);
  assert.match(page.text(), /나머지 다이렉트 메시지 2개\u00a0· 작업 공간만/);
  assert.doesNotMatch(page.text() + page.sheet(), /모든 채널과 같게|바꾸지 못했어요/);
  await page.close();
});
test('[모두 철회]: 허용한 것이 없어도 켜진 [작업 공간]이 있으면 보이고, 누르면 모두 꺼지고 사라짐', async (t) => {
  const net = saved(); const page = await open(t, net);
  await page.press('모두 철회');
  assert.deepEqual(net.bodies, [], '묻고 나서');
  assert.match(page.sheet(), /모두 철회할까요\?/);
  await page.press('모두 철회');
  assert.deepEqual(net.bodies, [{ clear: true }]);
  assert.deepEqual(page.on(), [false, false, false, false]);
  assert.match(page.text(), /다이렉트 메시지 3개\u00a0· 보내지 않음/);
  assert.doesNotMatch(page.text(), /모두 철회|바꾸지 못했어요/);
  await page.press('다이렉트 메시지 3개'); await page.press('박세찬'); await page.flip(6);
  assert.match(page.text(), /모두 철회/, '하나를 다시 켜면 다시 보임');
  await page.close();
});
for (const [name, consentStops, line] of [
  ['하던 일이 있으면 멈추는 것을 함께 말함', async () => ({ work: 1, jobs: 2, repeats: 1 }), /일하는 중인 작업 1개와 백그라운드 작업 2개, 되풀이 1개가 멈춰요\./],
  ['하던 일이 없으면 그대로', async () => null, null],
  ['Mac 에 닿지 않아도 물음', async () => { throw new Error('offline'); }, null],
]) {
  test(`[모두 철회] 확인: ${name}`, async (t) => {
    const net = saved(); const page = await open(t, net, { consentStops });
    await page.press('모두 철회');
    assert.match(page.sheet(), /모두 철회할까요\?/);
    if (line) assert.match(page.sheet(), line); else assert.doesNotMatch(page.sheet(), /멈춰요/);
    await page.close();
  });
}

test('[모두 철회] 확인: 멈추는 것의 수를 받기 전에는 누를 수 없고, 받으면 말한 뒤에 누를 수 있음', async (t) => {
  let give; const net = saved(); const page = await open(t, net, { consentStops: () => new Promise((ok) => { give = ok; }) });
  await page.press('모두 철회');
  await page.press('모두 철회').catch(() => {});
  assert.deepEqual(net.bodies, []);
  await act(async () => { give({ work: 1, jobs: 0, repeats: 0 }); }); await page.settle();
  assert.match(page.sheet(), /일하는 중인 작업 1개가 멈춰요\./);
  await page.press('모두 철회');
  assert.deepEqual(net.bodies, [{ clear: true }]);
  await page.close();
});

test('[모두 철회]를 눌렀는데 켜진 것이 그대로면 바꾸지 못했다고 말함', async (t) => {
  const net = saved({ keep: true }); const page = await open(t, net);
  await page.press('모두 철회'); await page.press('모두 철회');
  assert.match(page.text(), /모두 철회모두 허용바꾸지 못했어요/);
  assert.deepEqual(page.on(), [false, false, true, false]);
  await page.close();
});
for (const [name, props, shown] of [['처음 설정', { workspaceOnly: true }, false], ['연결한 에이전트가 없음', { info: async () => ({ ais: [] }) }, false], ['Mac 에 닿지 않음', { info: async () => { throw new Error('mac_off'); } }, true], ['Mac 을 쓴 적이 없음', { info: async () => { throw new Error('mac_off'); }, macs: [] }, false]]) {
  test(`${name}: 다이렉트 메시지 줄은 없고, [모두 철회]는 ${shown ? '있음(어느 에이전트에 켜져 있는지 몰라도 끌 수 있게)' : '없음'}`, async (t) => {
    const page = await open(t, saved(), props);
    assert.doesNotMatch(page.text(), /다이렉트 메시지 3개/);
    assert.equal(/모두 철회/.test(page.text()), shown);
    await page.close();
  });
}
for (const [name, props, shown] of [['켜진 [작업 공간]이 있음', {}, true], ['Mac 을 쓴 적이 없음', { macs: [] }, false], ['처음 설정', { workspaceOnly: true }, false]]) {
  test(`Mac 이 답하지 않는 동안(${name}): 저장된 허용이 없어도 [모두 철회]를 ${shown ? '오래 기다리지 않고 누를 수 있고, 스위치 자리는 불러오는 중' : '보이지 않음'}`, async (t) => {
    let answer; const wait = new Promise((r) => { answer = r; });
    const net = saved(); const page = await open(t, net, { info: () => wait, ...props });
    assert.match(page.text(), /불러오는 중/); assert.doesNotMatch(page.text(), /모두 철회/, '곧 답할 수 있으니 잠깐은 기다림');
    await page.settle(); await page.settle(); await page.settle(); // 1.5초가 지남
    assert.match(page.text(), /불러오는 중/); assert.doesNotMatch(page.text(), /연결한 에이전트가 없|다이렉트 메시지 3개|다른 사람이 부를 때/, '아직 모르니 없다고 하지 않고, 플랫폼을 고르는 칸도 답이 온 뒤에');
    assert.equal(/모두 철회/.test(page.text()), shown);
    if (shown) {
      await page.press('모두 철회'); await page.press('모두 철회');
      assert.deepEqual(net.bodies, [{ clear: true }]);
      assert.doesNotMatch(page.text(), /모두 철회|바꾸지 못했어요/);
    }
    answer({ ais: [{ id: 'claude', connected: true }] }); await page.settle();
    assert.doesNotMatch(page.text(), /불러오는 중/); assert.equal(/다른 사람이 부를 때/.test(page.text()), !props.workspaceOnly);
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

for (const broken of [false, true]) {
  test(`[모든 채널과 같게]는 내 글을 다른 용도와 나눠 저장${broken ? '하고, 가운데서 실패하면 서버에 저장된 값을 보여요' : '해요'}(Mac 과 같음)`, async (t) => {
    const g = (scope, roomId = 8) => ({ provider: 'claude', scope, version: 1, roomId });
    const uses = ['bot', 'context', 'service'];
    const list = [8, 9, 10].map((id) => ({ id, title: `방 ${id}`, spaceId: 1, joined: true }));
    const store = consentStore({ rooms: { 1: [8, 9, 10] }, grants: [9, 10].flatMap((id) => uses.map((scope) => g(scope, id))), revoked: [g('context'), g('service')] });
    const net = { answer: () => store.api('GET', '/api/me/ai-consents'), put: (body) => {
      if (broken && store.puts.length === 1) { store.puts.push(body); throw Object.assign(new Error('x'), { status: 503 }); }
      return store.api('PUT', '/api/me/ai-consents', body);
    } };
    const page = await open(t, net, { list });
    await page.press('# 방 8');
    await page.press('모든 채널과 같게');
    assert.deepEqual(store.puts, [{ changes: ['bot', 'service'].map((scope) => ({ ...g(scope), allowed: true })) }, { changes: [{ ...g('context'), allowed: true }] }]);
    if (broken) {
      assert.match(page.sheet(), /바꾸지 못했어요/);
      assert.deepEqual(page.on().slice(-5), [true, false, true, true, false], '저장된 것만 켜짐, 내 글은 꺼진 그대로');
    } else {
      assert.doesNotMatch(page.text() + page.sheet(), /바꾸지 못했어요|다르게 둔/);
      assert.ok(uses.every((scope) => store.state.grants.some((x) => x.roomId === 8 && x.scope === scope)));
    }
    await page.close();
  });
}

test('[모두 허용]: 연결한 모든 플랫폼을 한 번에 켜고, 다 켜지면 [모두 철회]만 남음(Mac 과 같음)', async (t) => {
  const net = saved(); const page = await open(t, net, { info: async () => ({ ais: ['claude', 'codex'].map((id) => ({ id, connected: true })) }) });
  assert.match(page.text(), /^모든 플랫폼모두 철회모두 허용/, '플랫폼을 고르기 전 맨 위');
  await page.press('모두 허용');
  assert.match(page.sheet(), /모두 허용할까요\?.*Claude Code, Codex에/s, '받는 곳을 이름으로');
  assert.deepEqual(net.bodies, [], '물은 뒤에만');
  await page.press('모두 허용');
  assert.deepEqual(net.bodies, [{ allow: ['claude', 'codex'] }]);
  assert.match(page.text(), /^모든 플랫폼모두 철회/);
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
  assert.match(old.text(), /^모든 플랫폼모두 철회/);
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
  assert.match(page.sheet(), /개인 봇 요청.*서비스 봇 요청과 자동 실행.*내가 쓴 글.*작업 내용.*게임.*첨부한 파일/);
  await page.press('모두 허용');
  assert.equal(top(), '모든 플랫폼모두 철회');
  await page.flip(0);
  assert.equal(top(), '모든 플랫폼모두 철회모두 허용');
  await page.close();
});

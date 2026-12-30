// 처음 설정을 다시 보거나 이어서 할 때: 봇 별칭·플랫폼·알림이 지금 저장된 값으로 나오고, 읽지 못한 값을 빈 칸으로 덮지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadMac, mac } from './support/macScreen.mjs';
import { heldTimers } from './support/heldTimers.mjs';

const mods = await loadMac({ Onboarding: 'src/components/Onboarding.jsx' });
const noop = () => {};
const me = { id: 1, name: '나주인', title: '백엔드', tone: 2, photoV: 0, email: 'me@example.com', features: {} };
const NEXT = '계속⌘↵';

/** 처음 설정을 열어요. read: 별칭을 읽는 요청의 답(함수), put: 봇 저장을 받는 서버, links·found: 연결한 에이전트·에이전트 단계의 찾기 결과. sent 에 보낸 봇 저장이 남아요 */
async function setup(t, { step = 'bot', read = async () => ({ bot: { alias: '새싹 봇' } }), put, links = { claude: { connected: true } }, found = links, ...own } = {}) {
  const s = { sent: [], said: [], reads: 0 };
  const api = async (method, path, body) => {
    if (path !== '/api/me/bot') return {};
    if (method === 'GET') { s.reads += 1; return read(s.reads); }
    s.sent.push(body);
    return put ? put(body) : { bot: { alias: body.alias } };
  };
  const page = await mac(t, mods, { room: { api, checkAi: async () => links, detectLocalAgents: async () => found } });
  await page.open(mods.Onboarding, { flow: 'full', step, user: me, prefs: { bot: { platform: 'claude' }, defaultAi: 'claude', notifications: true }, resumed: false, replay: true, onPrefs: noop, onUser: noop, onProgress: noop, onFinish: noop, onQuit: noop, onToast: (text, _, kind) => s.said.push([text, kind]), ...own });
  const at = () => page.all('.ob')[0].getAttribute('data-step');
  return Object.assign(s, {
    page, at,
    field: () => page.propsOf(page.all('#obAlias')[0]),
    waiting: () => page.all('.ob')[0].getAttribute('data-wait') === 'bot',
    shown: () => page.all('.mention').at(-1).textContent,
    sum: (label) => page.all('.ob-sumln').find((x) => x.textContent.startsWith(label)).querySelectorAll('.ob-sumv')[0].textContent,
    done: async () => { for (let i = 0; i < 8 && at() !== 'done'; i += 1) await page.press('나중에 하기'); },
  });
}
const later = () => { let give; const wait = new Promise((r) => { give = r; }); return { wait, give }; };

test('다시 보기: 저장된 별칭이 칸·미리 보기·완료 단계에 나오고, 그대로 [계속]을 누르면 아무것도 보내지 않아요', async (t) => {
  const s = await setup(t);
  assert.deepEqual([s.field().value, s.shown()], ['새싹 봇', '@새싹 봇']);
  await s.page.press(NEXT);
  await s.done();
  assert.equal(s.sum('내 봇'), '새싹 봇 · Claude Code');
  assert.equal(s.shown(), '@새싹 봇');
  assert.deepEqual(s.sent, []);
});

test('다시 보기: 첫 화면의 봇도 저장된 별칭으로 나와요', async (t) => {
  const s = await setup(t, { step: 'welcome' });
  assert.match(s.page.text(), /새싹 봇/);
  assert.doesNotMatch(s.page.text(), /나주인님의 봇/);
});

test('별칭을 읽는 동안에는 기본 이름을 보이지 않고, 그사이 적은 글은 늦게 온 별칭이 덮지 않아요', async (t) => {
  for (const typed of ['', '일꾼']) await t.test(typed || '적지 않음', async (t) => {
    const slow = later();
    const s = await setup(t, { read: () => slow.wait });
    assert.deepEqual([s.waiting(), s.field().value, s.field().placeholder], [true, '', '']);
    if (typed) { await s.page.type('#obAlias', typed); assert.deepEqual([s.waiting(), s.shown()], [false, '@일꾼']); }
    await s.page.run(() => slow.give({ bot: { alias: '새싹봇' } }));
    assert.deepEqual([s.waiting(), s.field().value, s.shown()], [false, typed || '새싹봇', `@${typed || '새싹봇'}`]);
    await s.done();
    assert.equal(s.sum('내 봇'), '새싹봇 · Claude Code', '[계속]을 누르지 않은 글은 저장된 것처럼 보이지 않아요');
  });
});

test('별칭을 저장한 뒤 늦게 온 옛 별칭은 버려요', async (t) => {
  const slow = later();
  const s = await setup(t, { read: () => slow.wait });
  await s.page.type('#obAlias', '일꾼');
  await s.page.press(NEXT);
  await s.page.run(() => slow.give({ bot: { alias: '새싹봇' } }));
  await s.done();
  assert.deepEqual([s.sent, s.sum('내 봇')], [[{ alias: '일꾼' }], '일꾼 · Claude Code']);
});

test('별칭을 읽지 못하면 빈 칸으로 [계속]을 눌러도 지우지 않고, 단계를 넘길 때 다시 읽어요', async (t) => {
  let down = true;
  const s = await setup(t, { read: async () => { if (down) throw new Error('연결이 끊겼어요.'); return { bot: { alias: '새싹봇' } }; } });
  assert.deepEqual([s.waiting(), s.field().value, s.field().placeholder, s.shown()], [false, '', '', '@내 봇']);
  await s.page.press(NEXT);
  assert.deepEqual([s.sent, s.at()], [[], 'notify']);
  await s.done();
  assert.equal(s.sum('내 봇'), 'Claude Code', '모르는 이름을 기본 이름이라고 하지 않아요');
  down = false;
  await s.page.press('이전');
  await s.done();
  assert.equal(s.sum('내 봇'), '새싹봇 · Claude Code');
});

test('저장된 별칭을 지우고 [계속]을 누르면 별칭을 지워요(설정 › 봇과 같음)', async (t) => {
  const s = await setup(t);
  await s.page.type('#obAlias', '');
  assert.equal(s.shown(), '@나주인님의 봇');
  await s.page.press(NEXT);
  await s.done();
  assert.deepEqual([s.sent, s.sum('내 봇')], [[{ alias: '' }], '나주인님의 봇 · Claude Code']);
});

test('별칭은 설정 › 봇처럼 빈칸을 넣을 수 있고, 서버가 정리해 저장한 값으로 맞춰요', async (t) => {
  const s = await setup(t, { put: (body) => ({ bot: { alias: body.alias.replace('!', '') } }) });
  await s.page.type('#obAlias', '새싹 봇 둘!');
  await s.page.press(NEXT);
  assert.deepEqual(s.sent, [{ alias: '새싹 봇 둘!' }]);
  await s.page.press('이전');
  assert.equal(s.field().value, '새싹 봇 둘');
});

test('봇 단계에서 바로 이어도 연결한 에이전트와 저장된 플랫폼이 나와요. 알기 전에는 "연결한 에이전트가 없어요"라고 하지 않아요', async (t) => {
  const slow = later();
  const s = await setup(t, { links: slow.wait, resumed: true, replay: false });
  const pick = () => s.page.all('.ob-plat')[0];
  assert.doesNotMatch(s.page.text(), /연결한 에이전트가 없어요/);
  assert.deepEqual([pick().textContent, s.page.propsOf(pick()).disabled], ['Claude Code', true]);
  await s.page.run(() => slow.give({ claude: { connected: true }, codex: { connected: true } }));
  assert.deepEqual([pick().textContent, s.page.propsOf(pick()).disabled], ['Claude Code', false]);
  await s.done();
  assert.match(s.sum('에이전트 연결'), /Claude.*Codex/);
});

test('에이전트 찾기가 일부만 답해도 이미 연결한 것과 저장된 플랫폼이 사라지지 않아요', async (t) => {
  const s = await setup(t, { step: 'agents', found: { codex: { connected: false, available: true, login: 'needed' } } });
  await s.done();
  assert.deepEqual([s.sum('에이전트 연결'), s.sum('내 봇')], ['Claude Code', '새싹 봇 · Claude Code']);
});

test('플랫폼을 저장하지 못하면 고르기 전 값으로 돌아가요', async (t) => {
  const s = await setup(t, { step: 'agents', links: { claude: { connected: true }, codex: { connected: true } }, put: async () => { throw new Error('저장하지 못했어요.'); } });
  const pick = () => s.page.all('.ob-plat')[0];
  await s.page.press('나중에 하기');
  await s.page.on(pick(), 'onClick', { currentTarget: pick() });
  await s.page.press(/Codex/);
  assert.deepEqual([s.sent, s.said, pick().textContent], [[{ platform: 'codex' }], [['저장하지 못했어요.', 'error']], 'Claude Code']);
});

test('다시 보기: 켜 둔 Mac 알림은 켜진 것으로 나와요. 처음에는 아직 묻지 않아 꺼진 것에서 시작해요', async (t) => {
  for (const [name, own, want] of [['다시 보기', {}, true], ['꺼 둔 것', { prefs: { notifications: false } }, false], ['처음', { replay: false }, false]]) await t.test(name, async (t) => {
    const s = await setup(t, { step: 'notify', ...own });
    const toggle = s.page.all('[role="switch"]')[0];
    assert.equal(s.page.propsOf(toggle)['aria-checked'], want);
    await s.done();
    assert.equal(/^켬/.test(s.sum('알림')), want);
  });
});

test('별칭을 저장하는 사이 ⌘↵ 를 더 눌러도 한 번만 보내요', async (t) => {
  const slow = later();
  const s = await setup(t, { put: () => slow.wait });
  const enter = () => s.page.on('.ob', 'onKeyDown', { key: 'Enter', metaKey: true, currentTarget: { contains: () => true } });
  await s.page.type('#obAlias', '일꾼');
  await enter();
  await enter();
  await s.page.run(() => slow.give({ bot: { alias: '일꾼' } }));
  assert.deepEqual([s.sent, s.at()], [[{ alias: '일꾼' }], 'notify']);
});

test('별칭을 저장하는 사이 더 쓰고 [나중에]로 떠나면 [계속]을 누른 순간의 별칭까지만 저장해요', async (t) => {
  const slow = later();
  const s = await setup(t, { put: () => slow.wait });
  await s.page.type('#obAlias', '일꾼');
  await s.page.run(() => { s.page.propsOf(s.page.button(NEXT)).onClick(); });
  await s.page.type('#obAlias', '일꾼 적다 만');
  await s.page.press('나중에 하기');
  await s.page.press('나중에 하기');
  await s.page.run(() => slow.give({ bot: { alias: '일꾼' } }));
  assert.deepEqual([s.sent, s.at()], [[{ alias: '일꾼' }], 'done']);
  assert.equal(s.sum('내 봇'), '일꾼 · Claude Code');
});

// 별칭을 늦게 읽는 사이(또는 읽지 못했다가 다시 읽는 사이) 적었다 지우면, 칸에 나온 적 없는 저장된 별칭이 지워졌어요.
test('칸에 보인 적 없는 저장된 별칭은 빈 칸으로 [계속]을 눌러도 지우지 않아요. 보인 뒤에 비우면 지워요', async (t) => {
  for (const [name, before, after] of [['띄어쓰기만', '  ', null], ['적었다가 지움', '일', ''], ['적었다가 띄어쓰기로', '일', ' ']]) await t.test(name, async (t) => {
    const slow = later();
    const s = await setup(t, { read: () => slow.wait });
    await s.page.type('#obAlias', before);
    await s.page.run(() => slow.give({ bot: { alias: '새싹 봇' } }));
    if (after !== null) await s.page.type('#obAlias', after);
    assert.equal(s.shown(), '@새싹 봇', '남을 이름을 그대로 보여요');
    assert.ok([s.field().value, s.field().placeholder].includes('새싹 봇'));
    await s.page.press(NEXT);
    assert.deepEqual([s.sent, s.at()], [[], 'notify']);
    await s.page.press('이전');
    assert.equal(s.field().value, '새싹 봇');
    await s.page.type('#obAlias', '');
    assert.equal(s.shown(), '@나주인님의 봇');
    await s.page.press(NEXT);
    assert.deepEqual(s.sent, [{ alias: '' }]);
  });
});

test('적은 별칭이 늦게 온 저장된 별칭과 같으면 그 뒤에 비우고 [계속]을 눌러 지울 수 있어요', async (t) => {
  const slow = later();
  const s = await setup(t, { read: () => slow.wait });
  await s.page.type('#obAlias', '새싹 봇');
  await s.page.run(() => slow.give({ bot: { alias: '새싹 봇' } }));
  await s.page.press(NEXT);
  await s.page.press('이전');
  await s.page.type('#obAlias', '');
  await s.page.press(NEXT);
  assert.deepEqual(s.sent, [{ alias: '' }]);
});

test('새 별칭을 저장하는 사이 칸을 비우고 옛 별칭이 그때 와도 옛 별칭으로 되돌리지 않아요', async (t) => {
  const slow = later(), put = later();
  const s = await setup(t, { read: () => slow.wait, put: (body) => (body.alias ? put.wait : { bot: { alias: '' } }) });
  await s.page.type('#obAlias', '일꾼');
  await s.page.run(() => { s.page.propsOf(s.page.button(NEXT)).onClick(); });
  await s.page.type('#obAlias', '');
  await s.page.run(() => slow.give({ bot: { alias: '새싹 봇' } }));
  assert.equal(s.field().value, '');
  await s.page.run(() => put.give({ bot: { alias: '일꾼' } }));
  assert.deepEqual([s.sent, s.at()], [[{ alias: '일꾼' }, { alias: '' }], 'notify'], '남아 있는 동안 비운 것까지 저장해요');
});

test('연결한 에이전트를 읽지 못하거나 오래 걸리면 아는 만큼으로 이어 가요: 플랫폼 단추가 열리고, 완료 단계에 빈칸이 없어요', async (t) => {
  for (const [name, links] of [['실패', () => Promise.reject(new Error('찾지 못했어요.'))], ['끝나지 않음', () => new Promise(() => {})]]) for (const defaultAi of ['claude', 'none']) await t.test(`${name} · 기본 ${defaultAi}`, async (t) => {
    const wait = heldTimers(t, 2000);
    const s = await setup(t, { links: { then: (...a) => links().then(...a) }, prefs: { bot: { platform: '' }, defaultAi } });
    const pick = () => s.page.all('.ob-plat')[0];
    if (name === '끝나지 않음') { assert.equal(s.page.propsOf(pick()).disabled, true); await s.page.run(() => wait.fire()); }
    if (defaultAi === 'claude') {
      assert.deepEqual([pick().textContent, s.page.propsOf(pick()).disabled], ['Claude Code', false]);
      await s.page.on(pick(), 'onClick', { currentTarget: pick() });
      assert.match(s.page.all('.menu')[0].textContent, /Claude Code.*나중에 선택하기/);
      await s.page.press(/나중에 선택하기/);
    } else assert.match(s.page.text(), /연결한 에이전트가 없어요/);
    await s.done();
    assert.equal(s.sum('에이전트 연결'), defaultAi === 'claude' ? 'Claude Code' : '나중에 연결하기');
    assert.equal(s.sum('내 봇'), '새싹 봇 · 플랫폼은 나중에 선택하기');
  });
});

test('저장된 봇 플랫폼이 이 Mac 의 기본과 다른데 연결을 확인하지 못하면 그 이름을 그대로 보이고, 나중으로 미뤄도 다시 고를 수 있어요', async (t) => {
  for (const [name, links] of [['실패', () => Promise.reject(new Error('찾지 못했어요.'))], ['끝나지 않음', () => new Promise(() => {})]]) for (const defaultAi of ['claude', 'none']) await t.test(`${name} · 기본 ${defaultAi}`, async (t) => {
    const wait = heldTimers(t, 2000);
    const s = await setup(t, { links: { then: (...a) => links().then(...a) }, prefs: { bot: { platform: 'codex' }, defaultAi } });
    const pick = () => s.page.all('.ob-plat')[0];
    const menu = async () => { await s.page.on(pick(), 'onClick', { currentTarget: pick() }); return s.page.all('.menu')[0].textContent; };
    if (name === '끝나지 않음') { assert.equal(pick().textContent, ''); await s.page.run(() => wait.fire()); }
    assert.deepEqual([pick().textContent, s.page.propsOf(pick()).disabled], ['Codex', false]);
    assert.match(await menu(), defaultAi === 'claude' ? /Claude Code.*Codex.*나중에 선택하기/ : /^Codex.*나중에 선택하기/);
    await s.page.press(/나중에 선택하기/);
    assert.equal(pick().textContent, '나중에 선택하기');
    await menu();
    await s.page.press(/^Codex/);
    assert.equal(pick().textContent, 'Codex');
    await s.done();
    assert.deepEqual([s.sum('에이전트 연결'), s.sum('내 봇')], [defaultAi === 'claude' ? 'Claude Code' : '나중에 연결하기', '새싹 봇 · Codex'], '확인하지 못한 연결을 연결했다고 하지 않아요');
  });
});

test('저장된 봇 플랫폼이 연결돼 있지 않은 것이 확인되면 나중에 선택하기로 보여요', async (t) => {
  const s = await setup(t, { prefs: { bot: { platform: 'codex' }, defaultAi: 'claude' } });
  assert.equal(s.page.all('.ob-plat')[0].textContent, '나중에 선택하기');
});

test('오래 걸리던 연결 확인이 늦게 끝나면 그 결과로 바뀌어요', async (t) => {
  const slow = later(), wait = heldTimers(t, 2000);
  const s = await setup(t, { step: 'done', links: slow.wait });
  assert.equal(s.sum('에이전트 연결'), '');
  await s.page.run(() => wait.fire());
  assert.equal(s.sum('에이전트 연결'), 'Claude Code');
  await s.page.run(() => slow.give({ claude: { connected: true }, codex: { connected: true } }));
  assert.match(s.sum('에이전트 연결'), /Claude.*Codex/);
});

test('화면 단계: 고른 색을 저장하지 못하면 고른 표시가 되돌아가 같은 색을 다시 고를 수 있어요', async (t) => {
  let ok = false;
  const answers = [];
  const sent = [];
  const s = await setup(t, { step: 'look', onPrefs: async (p) => { sent.push(p.theme?.accent); return answers.length ? answers.shift() : ok; } });
  const on = () => s.page.all('.accent-swatch').filter((x) => x.getAttribute('aria-checked') === 'true').map((x) => x.getAttribute('aria-label'));
  const first = on();
  const other = s.page.all('.accent-swatch').map((x) => x.getAttribute('aria-label')).find((x) => x !== first[0]);
  await s.page.press(other);
  assert.deepEqual(on(), first, '저장하지 못함');
  ok = true;
  await s.page.press(other);
  assert.deepEqual([on(), sent.length, sent[0] === sent[1]], [[other], 2, true]);
  // 앞서 고른 것이 늦게 실패해도 뒤에 고른 것은 그대로, 마지막이 실패하면 마지막으로 저장된 것으로
  const names = s.page.all('.accent-swatch').map((x) => x.getAttribute('aria-label')).filter((x) => x !== other);
  const slow = [later(), later()];
  answers.push(...slow.map((x) => x.wait));
  await s.page.press(names[1]); await s.page.press(names[2]);
  await s.page.run(() => slow[0].give(false));
  assert.deepEqual(on(), [names[2]]);
  await s.page.run(() => slow[1].give(false));
  assert.deepEqual(on(), [other]);
});

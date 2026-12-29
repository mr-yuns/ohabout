// 서비스 봇은 앱이 할 일을 사람에게 시키지 않아요(D-24): 저장이 겹치면 스스로 맞추고, 누른 일은 필요한 것을 고르면 이어서 하고, 화면에 보이는 것은 다시 알리지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bundle, screen } from './botScreen.mjs';

const UI = await bundle({
  Bots: ['components/ServiceBots.jsx', 'default'], SetupCards: ['components/ServiceBotSetup.jsx', 'default'], Create: ['components/ServiceBotDialogs.jsx', 'ServiceBotCreate'], Autos: ['components/ServiceBotTriggers.jsx', 'default'], saveBotPatch: 'lib/svcSave.js', extActNotice: 'lib/serviceBots.js', clearKept: 'lib/keptDraft.js', stopText: 'lib/svcText.js',
});
const user = { id: 7, features: { svcBotConnectors: true } };
const bot = (extra = {}) => ({ id: 3, name: '정리 봇', handle: 'tidy', whoCanAsk: 'me', state: 'on', thisMac: true, hostDevice: 'mac', rev: 1, places: [{ roomId: 50 }], settings: { platform: 'claude', permission: 'ask', purpose: '정리' }, ...extra });
const svcOf = (b, extra = {}) => ({
  scope: `https://a|${Math.random()}`, enabled: true, bots: [b], triggers: { 3: [] }, runs: { 3: [] }, failed: {}, active: [], asks: [], extAsks: [], device: { device: 'mac' }, askCount: () => 0,
  loadBot: async () => {}, reloadBot: async () => {}, reload: async () => {}, addBot() {}, setBot() {}, dropBot() {}, isCurrent: () => true, making: { current: null }, approveGrants: async () => true, approveService: async () => true, ...extra,
});
const rooms = [{ id: 50, dm: null, title: '배포 준비' }, { id: 51, dm: null, title: '릴리스' }];
const roomTitle = (id) => rooms.find((r) => r.id === id)?.title || '';
const show = async (t, b, { svc = {}, view = {}, room = {} } = {}) => {
  UI.clearKept();
  const toasts = [];
  const ui = await screen(t, { checkAi: async () => ({ claude: { available: true, connected: true } }), ...room });
  await ui.show(UI.Bots, { svc: svcOf(b, svc), view: { botId: 3, tab: 'home', ...view }, onView() {}, onToast: (...a) => toasts.push(a), user, rooms, roomTitle });
  return { ui, toasts, called: (name) => ui.calls.filter((c) => c[0] === name).map((c) => c.slice(1)) };
};
const stale = () => Object.assign(new Error('다른 기기에서 먼저 바꿨어요.'), { code: 'stale' });
const withRoom = (t, room) => { const before = globalThis.window; globalThis.window = { room }; t.after(() => { globalThis.window = before; }); };

test('저장이 겹치면 새 설정을 읽어 이 칸만 다시 얹어요. 다른 칸은 다른 기기의 값 그대로', async (t) => {
  const sent = [];
  withRoom(t, {
    svcBotSaveSettings: async (id, settings, rev) => { sent.push([settings, rev]); if (rev === 1) throw stale(); return { settings, rev: rev + 1 }; },
    svcBot: async () => ({ id: 3, rev: 4, settings: { platform: 'codex', permission: 'ask', purpose: '정리' } }),
  });
  await UI.saveBotPatch(bot(), { permission: 'acceptEdits' });
  assert.deepEqual(sent[1], [{ platform: 'codex', permission: 'acceptEdits', purpose: '정리' }, 4]);
});

test('같은 칸이 그사이 바뀌었거나 이 Mac 이 확인하지 못한 설정이면 덮지 않아요', async (t) => {
  let fresh = { id: 3, rev: 4, settings: { platform: 'claude', permission: 'bypass' } };
  let saves = 0;
  withRoom(t, { svcBotSaveSettings: async () => { saves += 1; throw stale(); }, svcBot: async () => fresh });
  await assert.rejects(UI.saveBotPatch(bot(), { permission: 'acceptEdits' }), { code: 'stale' });
  fresh = { id: 3, rev: 4, settingsUnsigned: true, settings: { platform: 'claude', permission: 'ask' } };
  await assert.rejects(UI.saveBotPatch(bot(), { permission: 'acceptEdits' }), { code: 'stale' });
  fresh = { id: 3, rev: 4, settings: null };
  await assert.rejects(UI.saveBotPatch(bot(), { permission: 'acceptEdits' }), { code: 'stale' });
  assert.equal(saves, 3, '다시 저장하지 않았어요');
});

test('일할 AI 없이 [지금 하기]: 그 자리에서 고르는 메뉴를 열고, 고르면 저장한 뒤 바로 시작해요', async (t) => {
  const b = bot({ settings: { permission: 'ask' } });
  const { ui, toasts, called } = await show(t, b, { room: { svcBotSaveSettings: async (id, settings) => ({ settings, rev: 2 }) } });
  await ui.press('지금 하기');
  assert.equal(called('svcBotRunNow').length, 0);
  await ui.press('Claude Code');
  assert.equal(called('svcBotSaveSettings')[0][1].platform, 'claude');
  assert.deepEqual(called('svcBotRunNow'), [[3, {}]]);
  assert.deepEqual(toasts, [], '화면에 보이는 일은 알리지 않아요');
});

test('실패한 일을 다시 할 때도 일할 AI 를 고르면 그 일을 이어서 해요', async (t) => {
  const b = bot({ settings: { permission: 'ask' } });
  const run = { id: 9, kind: 'schedule', state: 'failed', error: 'run_error', again: true, createdAt: '2026-12-22T00:00:00Z', endedAt: '2026-12-22T00:00:01Z' };
  const { ui, called } = await show(t, b, { svc: { runs: { 3: [run] } }, room: { svcBotSaveSettings: async (id, settings) => ({ settings, rev: 2 }) } });
  await ui.press('다시 하기');
  await ui.press('Claude Code');
  assert.deepEqual(called('svcBotRetryRun'), [[3, 9]]);
});

test('일할 AI 없이 적은 글: 고르고 창을 닫으면 이어서 보내요. 고르지 않고 닫으면 보내지 않아요', async (t) => {
  const b = bot({ settings: { permission: 'ask' } });
  const room = { svcBotSaveSettings: async (id, settings) => ({ settings, rev: 2 }), svcBotAsk: async () => ({ run: { id: 1 } }), aiInfo: async () => ({ models: [] }) };
  const { ui, called } = await show(t, b, { view: { tab: 'chat' }, room });
  await ui.type((n) => n.tagName === 'TEXTAREA', '오늘 바뀐 것 정리해 줘');
  await ui.press('보내기');
  const chip = () => ui.all((n) => String(n.attrs.class || '').includes('svc-chip-plat'))[0];
  await ui.press(chip());
  assert.equal(called('svcBotAsk').length, 0);
  await ui.press('보내기');
  await ui.press(ui.all((n) => n.attrs.role === 'menuitemradio' || n.attrs.role === 'radio').find((n) => /Claude Code/.test(n.textContent)));
  await ui.press(chip());
  assert.deepEqual(called('svcBotAsk').map((x) => x[1].text), ['오늘 바뀐 것 정리해 줘']);
});

test('이 Mac에서 실행하기: 잃는 것을 누르기 전에 한 번 묻고, 옮긴 뒤에는 알리지 않아요', async (t) => {
  const patches = [];
  const b = bot({ thisMac: false, hostDevice: 'other' });
  const { ui, toasts } = await show(t, b, { room: { api: async (m, p, x) => { if (m === 'PATCH') patches.push([p, x]); return { bot: b }; }, svcBotsDevice: async () => ({ device: 'mac' }) } });
  await ui.press('이 Mac에서 실행하기');
  assert.match(ui.text(), /다른 Mac에 쌓인 기억은 따라오지 않아요/);
  assert.equal(patches.length, 0);
  await ui.press(/^이 Mac에서 실행(?!하기)/);
  assert.deepEqual(patches, [['/api/svc-bots/3', { hostDevice: 'mac' }]]);
  assert.deepEqual(toasts, []);
});

test('제안 카드: 연결이 없으면 그 연결 창을 바로 열고, 연결을 못 읽었으면 읽고 이어서 켜요', async (t) => {
  UI.clearKept();
  const tabs = [];
  const posts = [];
  let linked = false;
  const ui = await screen(t, { api: async (m, p, x) => { if (m === 'POST') { posts.push([p, x]); return { trigger: { id: 1, rev: 1 } }; } return { connectors: linked ? [{ provider: 'github', state: 'on' }] : [] }; } });
  const b = bot();
  const setup = { type: 'rule', provider: 'github', action: 'ai', room: 50, repos: [], branches: [], groups: ['ci_failed'], instructions: '' };
  const props = (over = {}) => ({ items: [{ index: 0, setup }], run: { id: 1 }, bot: b, svc: svcOf(b), user, roomTitle, onTab: (...a) => tabs.push(a), onToast() {}, state: { bot: b, settings: b.settings, triggers: [], connectors: [] }, placed: {}, connFailed: false, ctx: {}, onConnectors: async () => {}, ...over });
  await ui.show(UI.SetupCards, props());
  await ui.press('연결');
  assert.deepEqual([tabs[0][0], tabs[0][1].connect], ['connections', 'github']);
  assert.equal(posts.length, 0);
  linked = true;
  await ui.hide();
  await ui.show(UI.SetupCards, props({ connFailed: true }));
  await ui.press('켜기');
  assert.equal(posts.length, 1, '다시 누르게 하지 않아요');
});

test('제안 카드: 설정에서 먼저 그렇게 해 두었으면 ✓ 와 지금 값만, 여기서 켠 것은 한 일을 함께 보여요', async (t) => {
  UI.clearKept();
  const b = bot({ settings: { platform: 'codex', permission: 'acceptEdits', effort: 'high' }, places: [{ roomId: 50 }] });
  const ui = await screen(t, { api: async () => ({}) });
  let shown = false;
  const show = async (setup) => {
    if (shown) await ui.hide();
    shown = true;
    await ui.show(UI.SetupCards, { items: [{ index: 0, setup }], run: { id: 7 }, bot: b, svc: svcOf(b), user, roomTitle, onTab() {}, onToast() {}, state: { bot: b, settings: b.settings, triggers: [], connectors: [] }, placed: {}, connFailed: false, ctx: {}, onConnectors: async () => {} });
    return ui.text();
  };
  const perm = await show({ type: 'permission', permission: 'acceptEdits' });
  assert.match(perm, /파일 수정/);
  assert.doesNotMatch(perm, /이미|→|바꿨어요/);
  const set = await show({ type: 'settings', platform: 'codex', effort: 'high' });
  assert.match(set, /일할 AI Codex · 추론 강도/);
  assert.doesNotMatch(set, /이미|→|바꿔요|바꾸기/);
  assert.doesNotMatch(await show({ type: 'place', room: 50 }), /넣을까요/, '끝난 줄에 묻는 말이 남지 않게');
});

test('외부 요청에 답한 뒤에는 되돌릴 것이 있을 때만 알려요', () => {
  const ask = { botId: 3, reason: 'unknown' };
  const n = UI.extActNotice({ ask, action: 'always', result: { allowed: { id: 'u' } }, undo: () => {} });
  assert.equal(n.action.label, '되돌리기');
  for (const action of ['once', 'ignore']) assert.equal(UI.extActNotice({ ask, action, result: {}, undo: () => {} }), null);
  assert.equal(UI.extActNotice({ ask: { ...ask, reason: 'loop' }, action: 'once', result: {}, undo: () => {} }), null);
});

/** 단추의 바쁜 모양이 끝날 때까지(ui.jsx useBusyClick 이 잠깐 붙들어요) */
const rested = async (ui) => { for (let i = 0; i < 40 && ui.all((n) => n.attrs['aria-busy'] === 'true').length; i += 1) await ui.act(async () => { await new Promise((r) => setTimeout(r, 50)); }); };
/** 만들기 창. bots: 목록(만들면 늘어나요) */
const createWin = async (t, room = {}, bots = [], more = {}) => {
  const made = [];
  const ai = { on: null, check: { claude: { available: true, connected: true } } };
  const ui = await screen(t, { checkAi: async () => ai.check, onAiChanged: (fn) => { ai.on = fn; return () => {}; }, ...room });
  const list = [...bots];
  const svc = svcOf(null, { bots: list, device: { device: 'mac', session: 's1' }, addBot: (b) => { list.push(b); } });
  const props = { svc, onClose: () => made.push('닫음'), onCreated: (b, tab) => made.push([b.id, tab]), onToast: (...a) => made.push(['알림', ...a]), onOpenApp: (tab) => made.push(['설정', tab]), ...more };
  await ui.show(UI.Create, props);
  return { ui, made, ai, svc, open: (extra = {}) => ui.show(UI.Create, { ...props, ...extra }), called: (name) => ui.calls.filter((c) => c[0] === name).map((c) => c.slice(1)) };
};

test('새 봇: 설정을 저장하지 못하면 창에 남아 같은 것을 이어서 저장하고, 봇을 또 만들지 않아요', async (t) => {
  const setup = { settings: { purpose: '정리' }, triggers: [] };
  let fail = true;
  const { ui, made, called } = await createWin(t, {
    svcBotCreate: async () => ({ bot: { id: 8, name: '새 봇 1' }, setup, setupError: '연결이 끊겼어요' }),
    svcBotFinish: async (id) => { if (fail) throw Object.assign(new Error('연결이 끊겼어요'), { code: 'offline' }); return { id, name: '새 봇 1' }; },
  });
  await ui.type('svc-purpose', '어제 바뀐 것 정리');
  await ui.press(/^만들기/);
  assert.match(ui.text(), /설정을 저장하지 못했어요/);
  assert.deepEqual(made, []);
  await rested(ui);
  await ui.press(/^저장/);
  assert.match(ui.text(), /설정을 저장하지 못했어요/);
  fail = false;
  await rested(ui);
  await ui.press(/^저장/);
  assert.equal(called('svcBotCreate').length, 1);
  assert.deepEqual(called('svcBotFinish')[1], [8, setup]);
  assert.deepEqual(made, [[8, 'home']]);
});

const unsure = () => Object.assign(new Error('연결이 끊겼어요'), { code: 'svc_bot_create_uncertain' });
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

test('새 봇: 만들어졌는지 모르면 다시 누를 때 같은 번호와 같은 이름으로 물어요. 저절로 정한 이름이 바뀌어 둘이 되지 않게', async (t) => {
  let n = 0;
  const { ui, made, svc, open, called } = await createWin(t, { svcBotCreate: async (x) => { n += 1; if (n === 1) throw unsure(); return { bot: { id: 8, name: x.name } }; } });
  await ui.type('svc-purpose', '정리');
  await ui.press(/^만들기/);
  assert.match(ui.text(), /만들었는지 확인하지 못했어요/);
  const [first] = called('svcBotCreate')[0];
  await rested(ui);
  svc.bots.push({ id: 8, name: first.name, handle: first.handle }); // 그사이 목록에 나타나면 저절로 정하는 이름이 다음 번호로 넘어가요
  await open();
  await ui.press(/^만들기/);
  const [second] = called('svcBotCreate')[1];
  assert.match(first.creationId, UUID);
  assert.deepEqual([first.before, second.before], [[], [{ name: first.name, handle: first.handle }]]);
  assert.deepEqual([second.creationId, second.name, second.handle], [first.creationId, first.name, first.handle]);
  assert.deepEqual(made, [[8, 'home']]);
});

test('새 봇: 만들어졌는지 모르는 채 고쳐 적어 다시 눌러도, 창을 닫았다 열어도 같은 번호로 보내요. 다 만들면 다음 봇은 새 번호', async (t) => {
  let n = 0;
  const { ui, made, svc, open, called } = await createWin(t, { svcBotCreate: async (x) => { n += 1; if (n <= 2) throw unsure(); return { bot: { id: 8, name: x.name } }; } });
  await ui.type('svc-purpose', '처음 적은 일');
  await ui.press(/^만들기/);
  await rested(ui);
  await ui.type('svc-purpose', '고쳐 적은 일');
  await ui.type('svc-name', '고친 봇');
  await ui.press(/^만들기/);
  await rested(ui);
  await ui.press('닫기');
  assert.deepEqual(made, ['닫음']);
  await ui.hide();
  await open();
  assert.deepEqual([ui.props(ui.field('svc-purpose')).value, ui.props(ui.field('svc-name')).value], ['고쳐 적은 일', '고친 봇']);
  assert.match(ui.text(), /만들었는지 확인하지 못했어요/);
  assert.equal(n, 2, '창을 연 것만으로는 보내지 않아요');
  await ui.press(/^만들기/);
  const sent = called('svcBotCreate').map(([x]) => x);
  assert.equal(new Set(sent.map((x) => x.creationId)).size, 1);
  assert.deepEqual(sent.map((x) => x.settings.purpose), ['처음 적은 일', '고쳐 적은 일', '고쳐 적은 일']);
  assert.deepEqual(sent[2].before, [{ name: sent[0].name, handle: sent[0].handle }, { name: '고친 봇', handle: sent[1].handle }]);
  assert.deepEqual(made, ['닫음', [8, 'home']]);
  assert.equal(svc.making.current, null);
  await ui.hide();
  await open();
  assert.equal(ui.props(ui.field('svc-purpose')).value, '');
  await ui.type('svc-purpose', '다음 봇');
  await ui.press(/^만들기/);
  assert.notEqual(called('svcBotCreate')[3][0].creationId, sent[0].creationId);
});

test('새 봇: 답이 늦어 닫았다 다시 열면 적은 것과 함께 그 답을 이어서 기다리고, 오면 연 창에서 끝나요', async (t) => {
  let done;
  const { ui, made, open, called } = await createWin(t, { svcBotCreate: () => new Promise((r) => { done = r; }) }, [], { waitMs: 50 });
  await ui.type('svc-purpose', '정리');
  await startMaking(ui);
  assert.ok('disabled' in ui.all((n) => n.tagName === 'FIELDSET')[0].attrs, '보낸 것과 보이는 것이 달라지지 않게 칸을 잠가요');
  await ui.act(async () => { await new Promise((r) => setTimeout(r, 120)); });
  assert.ok('disabled' in ui.all((n) => n.tagName === 'FIELDSET')[0].attrs);
  await rested(ui);
  await ui.press('닫기');
  await ui.hide();
  await open({ start: { template: 'raw' }, waitMs: 10_000 });
  assert.equal(ui.props(ui.field('svc-purpose')).value, '정리');
  assert.ok(!('disabled' in ui.button('닫기').attrs), '기다리는 동안에도 닫을 수 있어요');
  await ui.act(async () => { done({ bot: { id: 8, name: '새 봇 1' } }); });
  await ui.settle();
  assert.equal(called('svcBotCreate').length, 1);
  assert.deepEqual(made, ['닫음', [8, 'home']]);
});

test('새 봇: 앞서 생긴 봇을 그사이 지웠거나 다른 일을 맡겼으면, 고쳐 적은 것은 새 번호로 만들어요', async (t) => {
  for (const how of ['지움', '다른 일', '같은 일']) {
    let n = 0;
    const { ui, made, called } = await createWin(t, { svcBotCreate: async (x) => {
      n += 1;
      if (n === 1) throw unsure();
      if (n === 2 && how === '지움') throw Object.assign(new Error('봇을 찾을 수 없어요.'), { code: 'no_svc_bot' });
      return n === 2 ? { bot: { id: 8, name: x.name }, used: true } : { bot: { id: 9, name: x.name } };
    } });
    await ui.type('svc-purpose', '정리');
    await ui.press(/^만들기/);
    await rested(ui);
    if (how !== '같은 일') await ui.type('svc-purpose', '다른 일');
    await ui.press(/^만들기/);
    const ids = called('svcBotCreate').map(([x]) => x.creationId);
    assert.deepEqual([made, ids.length, new Set(ids).size], how === '같은 일' ? [[[8, 'home']], 2, 1] : [[[9, 'home']], 3, 2], how);
    await ui.hide();
  }
});

test('새 봇: 일할 AI 가 없으면 그 자리에서 연결하러 가고, 연결하고 돌아오면 바로 골라져 있어요', async (t) => {
  const { ui, made, ai, called } = await createWin(t, { svcBotCreate: async (x) => ({ bot: { id: 8, name: x.name } }) });
  ai.check = {};
  await ui.act(async () => ai.on());
  await ui.settle();
  await ui.press('연결');
  assert.deepEqual(made, [['설정', 'ai']]);
  ai.check = { codex: { available: true, connected: true } };
  await ui.act(async () => ai.on());
  await ui.settle();
  await ui.type('svc-purpose', '정리');
  await ui.press(/^만들기/);
  assert.ok(called('svcBotCreate')[0][0].settings.platform);
});

/** [만들기]를 누르고 답을 기다리지 않아요 */
const startMaking = async (ui) => { const el = ui.button(/^만들기/); await ui.act(async () => { void ui.props(el).onClick({ currentTarget: el, target: el, preventDefault() {}, stopPropagation() {}, nativeEvent: {}, detail: 1 }); }); await ui.settle(); };

test('새 봇: 만드는 동안은 취소도 Esc 도 바깥 누르기도 되지 않아요. 답이 늦으면 닫을 수 있고, 다시 눌러도 또 만들지 않아요', async (t) => {
  let done;
  const { ui, made, called } = await createWin(t, { svcBotCreate: () => new Promise((r) => { done = r; }) }, [], { waitMs: 300 });
  await ui.type('svc-purpose', '정리');
  await startMaking(ui);
  const cancel = () => ui.button(/^(취소|닫기)$/);
  const x = () => ui.all((n) => n.classList.contains('modal-x')).length;
  const outside = async () => { const el = ui.all((n) => n.classList.contains('overlay'))[0]; await ui.act(async () => ui.props(el).onMouseDown({ target: el, currentTarget: el, preventDefault() {}, nativeEvent: {} })); await ui.settle(); };
  assert.ok('disabled' in cancel().attrs, '만드는 중에는 취소할 수 없어요');
  assert.equal(x(), 0);
  await outside();
  assert.ok(!/닫을까요/.test(ui.text()));
  assert.deepEqual(made, []);
  await ui.act(async () => { await new Promise((r) => setTimeout(r, 400)); });
  assert.match(ui.text(), /만들었는지 확인하지 못했어요/);
  assert.ok(!('disabled' in cancel().attrs));
  assert.equal(cancel().textContent, '닫기', '취소해도 봇은 생길 수 있어요');
  assert.equal(x(), 1);
  await rested(ui);
  await ui.type('svc-purpose', '잠긴 칸이라 고칠 수 없지만, 고쳐져도 새로 보내지 않아요');
  await startMaking(ui);
  assert.equal(called('svcBotCreate').length, 1, '아직 오지 않은 답을 이어서 기다려요');
  await ui.act(async () => { done({ bot: { id: 8, name: '새 봇 1' } }); });
  await ui.settle();
  assert.deepEqual(made, [[8, 'home']]);
});

test('새 봇: 닫은 뒤에 설정을 저장하지 못한 것을 알게 되면 알리고, 그 자리에서 다시 저장해요', async (t) => {
  let done;
  const setup = { settings: { purpose: '정리' }, triggers: [] };
  let fail = true;
  const { ui, made, called } = await createWin(t, {
    svcBotCreate: () => new Promise((r) => { done = r; }),
    svcBotFinish: async (id) => { if (fail) throw Object.assign(new Error('끊김'), { code: 'offline' }); return { id, name: '새 봇 1' }; },
  }, [], { waitMs: 50 });
  await ui.type('svc-purpose', '정리');
  await startMaking(ui);
  await ui.act(async () => { await new Promise((r) => setTimeout(r, 120)); });
  await rested(ui);
  await ui.press('닫기');
  assert.deepEqual(made, ['닫음']);
  await ui.hide();
  done({ bot: { id: 8, name: '새 봇 1' }, setup, setupError: '연결이 끊겼어요' });
  const next = async () => { await new Promise((r) => setTimeout(r, 20)); return made.at(-1); };
  let [, text, , tone, action] = await next();
  assert.deepEqual([text, tone, action.label], ['‘새 봇 1’의 설정을 저장하지 못했어요.', 'error', '다시 저장']);
  const n = made.length;
  await action.run();
  [, text, , tone, action] = await next();
  assert.equal(made.length, n + 1, '또 실패하면 다시 알려요');
  fail = false;
  await action.run();
  assert.equal(made.length, n + 1);
  assert.deepEqual(called('svcBotFinish').at(-1), [8, setup]);
});

test('새 봇: [다시 저장]은 다른 서버로 옮겼으면 보내지 않고, 그사이 지운 봇이면 되풀이하지 않아요', async (t) => {
  for (const how of ['다른 서버', '지운 봇']) {
    let done;
    const { ui, made, svc, called } = await createWin(t, {
      svcBotCreate: () => new Promise((r) => { done = r; }), svcBotFinish: async () => { throw Object.assign(new Error('봇을 찾을 수 없어요.'), { code: 'no_svc_bot' }); },
    });
    await ui.type('svc-purpose', '정리');
    await startMaking(ui);
    await ui.hide();
    done({ bot: { id: 8, name: '새 봇 1' }, setup: { settings: {} }, setupError: '끊김' });
    await new Promise((r) => setTimeout(r, 20));
    const n = made.length;
    if (how === '다른 서버') svc.isCurrent = () => false;
    await made.at(-1)[4].run();
    assert.deepEqual([called('svcBotFinish').length, made.length], [how === '지운 봇' ? 1 : 0, n], how);
  }
});

test('새 봇: 만드는 중에 다른 화면으로 가면 만들지 못한 것도 알려요', async (t) => {
  let fail;
  const { ui, made } = await createWin(t, { svcBotCreate: () => new Promise((r, no) => { fail = no; }) });
  await ui.type('svc-purpose', '정리');
  await startMaking(ui);
  await ui.hide();
  fail(Object.assign(new Error('이미 쓰는 이름이에요.'), { code: 'svc_bot_name_taken' }));
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(made, [['알림', '이미 쓰는 이름이에요.', null, 'error']]);
});

/** 자동 실행 하나를 펼친 화면. rows: 서버의 자동 실행(시험이 바꾸면 다른 기기가 바꾼 것) */
const autoPage = async (t, rows, room = {}, view = { trigger: 5 }, runs = []) => {
  UI.clearKept();
  const saves = [];
  const toasts = [];
  const ui = await screen(t, {
    svcBotTriggers: async () => rows.now, api: async () => ({ connectors: [] }),
    svcBotSaveTrigger: async (id, tid, body, o) => {
      saves.push({ body, o });
      const at = rows.now.find((x) => x.id === tid);
      if (body.configVersion && body.configVersion !== at.configVersion) throw stale();
      if (o && o.baseRev !== at.rev) throw stale();
      rows.now = rows.now.map((x) => (x === at ? { ...x, ...(o ? { instructions: o.text, rev: x.rev + 1 } : {}), ...(body.missed ? { missed: body.missed } : {}) } : x));
      return { trigger: rows.now[0] };
    },
    ...room,
  });
  const triggers = { 3: rows.now };
  const svc = svcOf(bot(), { triggers, runs: { 3: runs }, loadBot: async () => { svc.triggers = { 3: rows.now }; await draw(); } });
  const draw = () => ui.show(UI.Autos, { bot: bot(), svc: { ...svc }, rooms, roomTitle, onTab() {}, onToast: (...a) => toasts.push(a), onDirty() {}, onOpenRoom() {}, view, now: Date.now(), user });
  await draw();
  return { ui, saves, toasts };
};
const daily = (extra = {}) => ({ id: 5, kind: 'schedule', action: 'ai', state: 'on', targetRoom: null, instructions: '어제 바뀐 것', rev: 1, configVersion: 'c1', missed: 'once', schedule: { cron: '0 9 * * *', tz: 'Asia/Seoul' }, ...extra });
const words = (n) => n.tagName === 'TEXTAREA';

test('자동 실행: 저장이 다른 기기와 겹쳐도 다른 칸이면 그쪽 값 위에 내 칸만 얹어 저절로 저장해요', async (t) => {
  const rows = { now: [daily()] };
  const { ui, saves, toasts } = await autoPage(t, rows);
  await ui.type(words, '오늘 바뀐 것');
  rows.now = [daily({ configVersion: 'c2', missed: 'skip' })]; // 다른 기기가 놓쳤을 때만 바꿈
  await ui.press(/^저장/);
  assert.deepEqual(saves.map((x) => [x.body.configVersion, x.o.text]), [['c1', '오늘 바뀐 것'], ['c2', '오늘 바뀐 것']]);
  assert.equal(rows.now[0].missed, 'skip', '그쪽 값은 그대로');
  assert.equal(saves[1].body.missed, undefined);
  assert.deepEqual(toasts, []);
  assert.doesNotMatch(ui.text(), /다른 기기/);
});

test('자동 실행: 같은 칸을 서로 다르게 고쳤으면 덮지 않고 고르게 해요', async (t) => {
  const rows = { now: [daily()] };
  const { ui, saves } = await autoPage(t, rows);
  await ui.type(words, '내 글');
  rows.now = [daily({ configVersion: 'c2', rev: 2, instructions: '다른 기기의 글' })];
  await ui.press(/^저장/);
  assert.equal(saves.length, 1);
  assert.equal(rows.now[0].instructions, '다른 기기의 글');
  assert.match(ui.text(), /다른 기기에서 먼저 바꿨어요/);
  await ui.settle();
  await ui.press('바뀐 설정 보기');
  assert.equal(ui.field(words).value ?? ui.props(ui.field(words)).value, '다른 기기의 글');
  await ui.type(words, '또 고친 글');
  rows.now = [daily({ configVersion: 'c3', rev: 3, instructions: '또 다른 글' })];
  await ui.press(/^저장/);
  await ui.press('내 것으로 저장');
  assert.equal(rows.now[0].instructions, '또 고친 글', '사람이 고른 뒤에만 바꿔요');
});

test('자동 실행: 만든 답을 잃었다 다시 받은 웹훅은 주소를 보여 주고, 비밀값은 눌러야 새로 만들어요', async (t) => {
  const rows = { now: [] };
  const posts = [];
  const { ui, toasts } = await autoPage(t, rows, {
    svcBotSaveTrigger: async (id, tid, body) => { rows.now = [{ id: 9, kind: 'webhook', state: 'on', action: 'raw', rev: 0, hook: { url: 'https://x/hook/9', preset: 'generic' } }]; assert.ok(body.creationId); return { trigger: rows.now[0], replayed: true }; },
    api: async (m, p) => { if (m === 'POST') { posts.push(p); return { hook: { url: 'https://x/hook/9', secret: 'test-only-secret' } }; } return { connectors: [] }; },
  }, { draft: { type: 'webhook', preset: 'generic', action: 'raw' } });
  await ui.press(/^만들기/);
  assert.match(ui.text(), /https:\/\/x\/hook\/9/);
  assert.deepEqual(posts, []);
  await ui.press('비밀값 새로 만들기');
  assert.deepEqual(posts, ['/api/svc-bots/3/triggers/9/rotate']);
  assert.match(ui.text(), /test-only-secret/);
  assert.deepEqual(toasts, []);
});

const at = (min) => new Date(Date.now() - min * 60_000).toISOString();
const STOPS = { disconnected: '연결을 끊어서 멈췄어요.', asker_gone: '요청한 사람이 탈퇴해서 멈췄어요.', unplaced: '채널에서 봇을 빼서 멈췄어요.', left_room: '이제 그 채널에 없어서 멈췄어요.', room_deleted: '채널이 삭제돼서 멈췄어요.', trigger_deleted: '자동 실행을 삭제해서 멈췄어요.' };
const stopped = (id, kind, error, extra) => ({ id, kind, state: 'cancelled', error, createdAt: '2026-12-22T00:00:00Z', endedAt: '2026-12-22T00:00:01Z', ...extra });
test('저절로 멈춘 일의 까닭: 내가 멈췄거나 모르는 까닭이면 비워 둬요', () => {
  for (const [code, text] of Object.entries(STOPS)) assert.equal(UI.stopText(code), text);
  for (const code of ['cancelled', '', undefined, 'later_code', 'run_error']) assert.equal(UI.stopText(code), '', String(code));
});
test('저절로 멈춘 일: 홈의 결과 줄에 까닭이 보여요', async (t) => {
  const { ui } = await show(t, bot(), { svc: { runs: { 3: [stopped(9, 'ext', 'disconnected', { source: 'github', ext: { label: 'owner/api#1' } }), stopped(8, 'manual', 'cancelled')] } } });
  assert.match(ui.text(), /owner\/api#1연결을 끊어서 멈췄어요\./);
  assert.match(ui.text(), /멈춤/);
});
test('저절로 멈춘 일: 자동 실행의 지난 기록에 까닭이 보여요', async (t) => {
  const { ui } = await autoPage(t, { now: [daily()] }, {}, { trigger: 5 }, [stopped(9, 'schedule', 'room_deleted', { triggerId: 5 }), stopped(8, 'schedule', 'cancelled', { triggerId: 5 })]);
  assert.match(ui.text(), /채널이 삭제돼서 멈췄어요\./);
  assert.match(ui.text(), /멈춤/);
});
test('저절로 멈춘 일: 대화에 까닭이 보여요', async (t) => {
  const { ui } = await show(t, bot(), { svc: { runs: { 3: [stopped(9, 'chat', 'asker_gone')] } }, view: { tab: 'chat' } });
  assert.match(ui.text(), /요청한 사람이 탈퇴해서 멈췄어요\./);
});

test('이미 끝난 확인·일을 누르면 알리지 않고 다시 읽어 그 줄이 사라져요', async (t) => {
  const run = { id: 9, kind: 'chat', state: 'running', createdAt: at(2), startedAt: at(2) };
  const ask = { id: 'a1', botId: 3, runId: 9, kind: 'tool', tool: 'Bash', title: 'npm test', at: Date.now() };
  for (const tab of ['home', 'chat']) {
    const read = [];
    const svc = { runs: { 3: [run] }, active: [{ runId: 9, botId: 3, step: '읽는 중' }], loadBot: async (id) => read.push(['bot', id]), reloadAsks: async () => read.push(['asks']) };
    const first = await show(t, bot(), { view: { tab }, svc, room: { svcBotCancel: async () => false } });
    await first.ui.press('멈추기');
    assert.deepEqual([read, first.toasts], [[['bot', 3]], []], tab);
    read.length = 0;
    await first.ui.hide();
    const second = await show(t, bot(), { view: { tab }, svc: { ...svc, asks: [ask] }, room: { svcBotApprove: async () => false } });
    await second.ui.press(/^거절/);
    assert.deepEqual([read, second.toasts], [[['asks']], []], tab);
    await second.ui.hide();
  }
});

test('다른 Mac 에서 일하는 봇: 그 Mac 이름이 보이고, 여기서 할 수 없는 단추는 없어요. 이름을 모르면 "다른 Mac"', async (t) => {
  const run = { id: 9, kind: 'chat', state: 'running', createdAt: at(2), startedAt: at(2) };
  const far = (hostName) => bot({ thisMac: false, hostDevice: 'other', hostName });
  const { ui } = await show(t, far('회사 맥북'), { svc: { runs: { 3: [run] } } });
  assert.match(ui.text(), /회사 맥북에서 일하는 봇이에요/);
  assert.match(ui.text(), /회사 맥북 · 일하는 중/);
  assert.equal(ui.all((n) => n.tagName === 'BUTTON' && n.textContent === '멈추기').length, 0);
  await ui.hide();
  const old = await show(t, far(''), { svc: { runs: { 3: [run] } } });
  assert.match(old.ui.text(), /다른 Mac에서 일하는 봇이에요/);
});

test('다른 Mac 에서 보낸 글: 답이 오기 전에도 대화에 보이고, 읽지 못하면 안내 없이 비워 둬요', async (t) => {
  const run = { id: 9, kind: 'chat', state: 'waiting_mac', createdAt: at(1) };
  const { ui } = await show(t, bot(), { view: { tab: 'chat' }, svc: { runs: { 3: [run] } }, room: { svcBotInbox: async () => [{ id: 'x', runId: 9, ask: '배포 기록 모아 줘' }] } });
  await ui.settle();
  assert.match(ui.text(), /배포 기록 모아 줘/);
  await ui.hide();
  const blank = await show(t, bot(), { view: { tab: 'chat' }, svc: { runs: { 3: [run] } }, room: { svcBotInbox: async () => { throw new Error('offline'); } } });
  await blank.ui.settle();
  assert.doesNotMatch(blank.ui.text(), /Mac에서 열어요/);
});

test('성격과 기억: 폴더가 없으면 조용히 만들고 바로 적을 수 있어요. 다른 Mac 의 봇에는 만들지 않아요', async (t) => {
  let made = 0;
  const room = { svcBotFiles: async () => (made ? { exists: true, soul: '', memory: '# 기억' } : { exists: false }), svcBotPrepare: async () => { made += 1; } };
  const { ui, toasts } = await show(t, bot(), { view: { tab: 'settings', section: 'memory' }, room });
  await ui.settle();
  assert.equal(made, 1);
  assert.match(ui.text(), /말투와 하지 말 것을 적어 두면/);
  assert.deepEqual(toasts, []);
  await ui.hide();
  made = 0;
  const far = await show(t, bot({ thisMac: false, hostName: '회사 맥북' }), { view: { tab: 'settings', section: 'memory' }, room });
  await far.ui.settle();
  assert.equal(made, 0);
  assert.match(far.ui.text(), /성격과 기억은 회사 맥북에 있어요/);
});

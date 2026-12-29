// 자동 실행을 켤 때 AI 로 보내도 되는지 묻기(D-52): 켜는 자리마다 실제 화면을 그리고 단추를 끝까지 눌러요. 무엇을 물을지·끄고 켜기는 autoConsent.test.mjs, 기다리는 실행은 serviceBotRunner.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bundle, screen } from './botScreen.mjs';

const UI = await bundle({
  Bots: ['components/ServiceBots.jsx', 'default'], Triggers: ['components/ServiceBotTriggers.jsx', 'default'], Create: ['components/ServiceBotDialogs.jsx', 'ServiceBotCreate'], SetupCards: ['components/ServiceBotSetup.jsx', 'default'],
  useBotConsent: 'components/BotConsent.jsx', ConsentRooms: 'components/BotConsent.jsx', AutoConsentAsk: ['components/AutoConsentAsk.jsx', 'default'], Home: ['components/ServiceBotHome.jsx', 'default'], setLocale: '../core/i18n/index.mjs',
});
const ME = 7;
const user = { id: ME, features: { svcBotConnectors: true } };
const rooms = [{ id: 50, dm: null, title: '배포 준비', spaceId: 2 }];
const roomTitle = (id) => rooms.find((r) => r.id === id)?.title || '';
const grant = (roomId = null, provider = 'claude') => ({ provider, scope: 'service', roomId, version: 1 });
const bot = (extra = {}) => ({ id: 3, ownerId: ME, name: 'CI 지킴이', handle: 'ci-guard', whoCanAsk: 'me', state: 'on', thisMac: true, hostDevice: 'mac', rev: 1, places: [{ roomId: 50 }], settings: { platform: 'claude', permission: 'ask', purpose: 'CI 를 봐요' }, ...extra });
const trg = (id, extra = {}) => ({ id, kind: 'schedule', action: 'ai', state: 'paused', rev: 1, targetRoom: null, instructions: `할 일 ${id}`, schedule: { every: 'day', time: '09:00', tz: 'Asia/Seoul' }, ...extra });

/** 단추 하나를 눌러요. 허용 창에 답할 때까지 끝나지 않는 일이라 끝나기를 기다리지 않아요 */
const presser = (ui) => async (what) => {
  const el = typeof what === 'string' || what instanceof RegExp ? ui.button(what) : what;
  assert.ok(el, `단추 없음: ${what} (화면: ${ui.text().slice(0, 600)})`);
  assert.ok(!ui.props(el).disabled, `꺼진 단추: ${what}`);
  await ui.act(async () => { void ui.props(el).onClick?.({ currentTarget: el, target: el, preventDefault() {}, stopPropagation() {}, nativeEvent: {}, detail: 1 }); });
  await ui.settle();
};

/** 앱처럼: 보내기 허용 창(BotConsent.jsx)을 그대로 붙이고, 서버는 허용과 자동 실행을 기억하는 가짜 */
async function app(t, View, { triggers = [], b = bot(), viewProps = {}, room = {} } = {}) {
  const w = { grants: [], log: [], triggers, bot: b, marks: false };
  const api = async (m, p, body) => {
    if (m !== 'GET') w.log.push([m, p, body]);
    if (p === '/api/me/ai-consents') { if (m === 'PUT') { const { allowed, ...g } = body; if (allowed) w.grants.push(g); } return { grants: w.grants, revoked: [], ...(w.marks ? { auto: true } : {}) }; }
    const at = /\/triggers\/(\d+)$/.exec(p);
    if (m === 'PATCH' && at) { const x = w.triggers.find((y) => y.id === Number(at[1])); Object.assign(x, body, { pausedBy: undefined }); return { trigger: x }; }
    if (m === 'POST' && p.endsWith('/triggers')) { const x = { ...body, id: 90 + w.triggers.length, state: 'on', rev: 1 }; w.triggers.push(x); return { trigger: x }; }
    if (p.endsWith('/connectors')) return { connectors: [] };
    return {};
  };
  const ui = await screen(t, { api, svcBot: async () => w.bot, checkAi: async () => ({ claude: { connected: true } }), svcBotSaveTriggerText: async () => ({}), svcBotSaveTrigger: async (id, tid, f) => { w.log.push(['SAVE', tid, f]); return { trigger: { ...f, id: 77, rev: 1, state: 'on' } }; }, ...room });
  const { React } = ui;
  const making = { current: null };
  function Host() {
    const consent = UI.useBotConsent('나', rooms, ME);
    const [, again] = React.useReducer((n) => n + 1, 0);
    const svc = {
      scope: '나', enabled: true, bots: [w.bot], triggers: { 3: [...w.triggers] }, runs: { 3: [] }, failed: {}, active: [], asks: [], extAsks: [], device: { id: 'mac', session: 's1' }, making, askCount: () => 0,
      loadBot: async () => again(), reloadBot: async () => again(), reload: async () => {}, addBot() {}, isCurrent: () => true, approveService: consent.service, approveGrants: consent.work,
    };
    const common = { svc, rooms, roomTitle, user, onToast: (text) => w.log.push(['TOAST', text]), onTab() {}, onView() {}, onOpenRoom() {}, onDirty() {}, now: Date.now() };
    return React.createElement(UI.ConsentRooms.Provider, { value: { rooms, spaces: [{ id: 2, name: '팀' }] } }, React.createElement(View, { ...common, bot: w.bot, ...viewProps }), consent.dialog);
  }
  await ui.show(Host, {});
  Object.assign(w, { ui, press: presser(ui) });
  w.dialog = () => ui.all((n) => n.attrs.role === 'dialog').at(-1) || null;
  w.asking = () => ui.all((n) => n.attrs.role === 'dialog' && /보낼까요/.test(n.textContent))[0] || null;
  w.switches = () => ui.all((n) => n.attrs.role === 'switch');
  w.sent = () => w.log.map(([m, p]) => `${m} ${p}`);
  return w;
}

test('목록에서 켜기: 먼저 묻고, 보내지 않으면 꺼진 그대로예요. 허용하면 켜지고, 같은 허용이면 다른 자동 실행에서는 다시 묻지 않아요', async (t) => {
  const w = await app(t, UI.Triggers, { triggers: [trg(1), trg(2), trg(4, { targetRoom: 50 })] });
  await w.press(w.switches()[0]);
  assert.match(w.asking().textContent, /Claude.*에 서비스 봇 자료를 보낼까요\?/);
  assert.match(w.asking().textContent, /자동 실행/, '직접 시키는 것뿐 아니라 저절로 도는 것도 포함한다고 알려요');
  await w.press('보내지 않기');
  assert.equal(w.asking(), null);
  assert.deepEqual([w.log, w.triggers[0].state, w.switches()[0].attrs['aria-checked']], [[], 'paused', 'false'], '아무것도 바뀌지 않아요');
  await w.press(w.switches()[0]);
  await w.press('보내기');
  assert.deepEqual(w.sent(), ['PUT /api/me/ai-consents', 'PATCH /api/svc-bots/3/triggers/1']);
  assert.equal(w.switches()[0].attrs['aria-checked'], 'true');
  await w.press(w.switches()[1]);
  assert.equal(w.asking(), null, '이미 허용했으면 묻지 않아요');
  assert.equal(w.switches()[1].attrs['aria-checked'], 'true');
  await w.press(w.switches()[2]);
  assert.match(w.asking().textContent, /배포 준비/, '채널에 올리는 것은 직접 시킬 때처럼 그 채널의 허용');
  await w.press('보내지 않기');
  await w.press(w.switches()[0]);
  assert.equal(w.asking(), null, '끌 때는 묻지 않아요');
  assert.equal(w.triggers[0].state, 'paused');
});

test('직접 시키는 일만 허용해 둔 사람이 켜면 자동 실행만 한 번 물어요(정함 149). 답한 뒤에는 묻지 않아요', async (t) => {
  const w = await app(t, UI.Triggers, { triggers: [trg(1), trg(2)] });
  w.marks = true;
  w.grants.push(grant());
  await w.press(w.switches()[0]);
  assert.match(w.asking().textContent, /에 자동 실행 자료도 보낼까요\?/);
  assert.doesNotMatch(w.asking().textContent, /내 요청/);
  await w.press('보내기');
  assert.deepEqual([w.grants.at(-1), w.triggers[0].state], [{ ...grant(), auto: true }, 'on']);
  await w.press(w.switches()[1]);
  assert.deepEqual([w.asking(), w.triggers[1].state], [null, 'on']);
});

test('AI 를 쓰지 않는 그대로 올리기는 묻지 않고 켜요. 허용하지 않아 꺼진 것은 까닭이 보여요', async (t) => {
  const raw = trg(5, { kind: 'webhook', action: 'raw', schedule: undefined, hook: { preset: 'generic', url: 'https://o.example.com/h', lastAt: '2026-12-22T00:00:00Z', filter: {} } });
  const w = await app(t, UI.Triggers, { triggers: [raw, trg(6, { pausedBy: 'consent' }), trg(7)] });
  assert.equal((w.ui.text().match(/이 AI로 보내는 데 동의해야 해요/g) || []).length, 1, '사람이 끈 것에는 붙이지 않아요');
  await w.press(w.switches()[0]);
  assert.equal(w.asking(), null);
  assert.deepEqual(w.sent(), ['PATCH /api/svc-bots/3/triggers/5']);
});

test('홈에서 켜기도 같아요. 닫기(×)도 켜지 않아요', async (t) => {
  const w = await app(t, UI.Bots, { triggers: [trg(1), trg(6, { pausedBy: 'consent' })], viewProps: { view: { botId: 3, tab: 'home' } } });
  assert.match(w.ui.text(), /이 AI로 보내는 데 동의해야 해요/);
  const row = () => w.switches()[0];
  await w.press(row());
  assert.ok(w.asking());
  await w.press(w.ui.all((n) => n.attrs['aria-label'] === '닫기', w.asking())[0]);
  assert.deepEqual([w.log, w.asking()], [[], null]);
  await w.press(row());
  await w.press('보내기');
  assert.deepEqual(w.sent(), ['PUT /api/me/ai-consents', 'PATCH /api/svc-bots/3/triggers/1']);
});

const typed = async (w, text) => {
  await w.ui.type((n) => n.tagName === 'TEXTAREA', text);
  await w.ui.act(async () => { await new Promise((r) => setTimeout(r, 560)); });
  await w.ui.settle();
};
test('만들면서 켜기: 묻고 나서 만들어요. 보내지 않으면 자동 실행만 꺼진 채 창이 그대로 남고, 다시 누르면 봇만 만들어요', async (t) => {
  const made = [];
  const room = { svcBotCreate: async (x) => { made.push(x); return { bot: bot() }; } };
  const w = await app(t, UI.Create, { room, viewProps: { onCreated() {}, onClose() {} } });
  await typed(w, '매일 아침 어제 바뀐 것을 정리해 줘');
  assert.equal(w.switches()[0].attrs['aria-checked'], 'true');
  await w.press(/^만들기/);
  assert.ok(w.asking(), '만들기 전에 물어요');
  assert.match(w.ui.button(/^만들기/).attrs.class, /^btn primary$/, '묻는 동안 만드는 중으로 보이지 않아요');
  assert.equal(made.length, 0);
  await w.press('보내지 않기');
  assert.deepEqual([made.length, w.log.length, w.switches()[0].attrs['aria-checked']], [0, 0, 'false']);
  await w.press(/^만들기/);
  assert.equal(w.asking(), null);
  assert.deepEqual(made.map((x) => x.triggers), [[]]);
});
test('만들면서 켜기: 허용하면 한 번에 자동 실행까지 만들어요', async (t) => {
  const made = [];
  const room = { svcBotCreate: async (x) => { made.push(x); return { bot: bot() }; } };
  const w = await app(t, UI.Create, { room, viewProps: { onCreated() {}, onClose() {} } });
  await typed(w, '매일 아침 어제 바뀐 것을 정리해 줘');
  await w.press(/^만들기/);
  await w.press('보내기');
  assert.deepEqual([w.grants, made.length, made[0].triggers.length], [[grant()], 1, 1]);
});
test('만들기: 되풀이가 없는 봇은 묻지 않아요', async (t) => {
  const made = [];
  const room = { svcBotCreate: async (x) => { made.push(x); return { bot: bot() }; } };
  const w = await app(t, UI.Create, { room, viewProps: { onCreated() {}, onClose() {} } });
  await typed(w, '리뷰를 도와 줘');
  await w.press(/^만들기/);
  assert.deepEqual([w.asking(), made.length], [null, 1]);
});

test('봇이 낸 제안을 한꺼번에 켜기: 보내지 않으면 자동 실행은 켜지 않고 카드에 남고, 나머지는 켜요', async (t) => {
  const items = [{ type: 'schedule', schedule: { every: 'day', time: '09:00', tz: 'Asia/Seoul' }, instructions: '정리해 줘', room: null }, { type: 'mention' }].map((setup, index) => ({ index, setup }));
  const w = await app(t, UI.SetupCards, { viewProps: { items, run: { id: 11 }, state: { bot: bot(), settings: bot().settings, triggers: [], connectors: [] }, placed: {}, connFailed: false, ctx: {}, onConnectors: async () => {} } });
  await w.press(w.ui.all((n) => n.tagName === 'BUTTON' && /primary/.test(n.attrs.class || ''))[0]);
  assert.ok(w.asking());
  await w.press('보내지 않기');
  assert.deepEqual(w.log.filter(([m]) => m === 'POST').map(([, , b]) => b.kind), ['mention']);
  assert.match(w.ui.text(), /정리해 줘/, '카드에 남아 있어요');
  await w.press(w.ui.all((n) => n.tagName === 'BUTTON' && /primary/.test(n.attrs.class || ''))[0]);
  await w.press('보내기');
  assert.deepEqual(w.log.filter(([m]) => m === 'POST').map(([, , b]) => b.kind), ['mention', 'schedule']);
});

// ---------- 앱을 열 때(새 버전 전부터 켜 둔 것)
async function asker(t, asks, props = {}) {
  const keys = [];
  const w = { grants: [], log: [], answers: [], scope: String(Math.random()) };
  const ui = await screen(t, {
    api: async (m, p, b) => { if (m === 'PUT') { const { allowed, ...g } = b; w.grants.push(g); } return { grants: w.grants }; },
    svcBotsAutoAnswer: async (g, ok) => { w.answers.push([g, ok]); return true; },
  });
  window.addEventListener = (type, fn) => { if (type === 'keydown') keys.push(fn); };
  w.type = () => ui.act(async () => { for (const fn of keys) fn({ key: 'a', target: {} }); });
  // 물음 목록과 [보기]로 여는 길은 앱처럼 위에서 들고 있어요(lib/useServiceBots.js autoAsks · App.jsx openAsk)
  const { React } = ui;
  let put = null;
  function Host({ scope, home = null, ...over }) {
    const [list, setList] = React.useState(asks);
    const [open, setOpen] = React.useState(null);
    put = setList;
    const svc = { ...home, scope, autoAsks: list, loadBot: async (id) => { w.log.push(id); }, openAsk: setOpen };
    return React.createElement(React.Fragment, null,
      home && React.createElement(UI.Home, { bot: home.bots[0], svc, rooms, roomTitle, user, now: Date.now(), onToast: (x) => w.log.push(x), onTab() {}, onOpenRoom() {} }),
      React.createElement(UI.AutoConsentAsk, { svc, rooms, open, onOpened: () => setOpen(null), onToast: (x) => w.log.push(x), ...props, ...over }));
  }
  w.show = (over = {}) => ui.show(Host, { scope: w.scope, ...over });
  await w.show();
  w.later = async (ms = 600) => { await ui.act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await ui.settle(); };
  w.asking = () => ui.all((n) => n.attrs.role === 'dialog')[0] || null;
  w.put = async (list) => { await ui.act(async () => put(list)); await ui.settle(); };
  Object.assign(w, { ui, press: presser(ui) });
  return w;
}
test('앱을 열 때: 켜져 있지만 정한 적 없는 자동 실행을 같은 창으로 하나씩 물어요. 허용은 저장하고, 보내지 않으면 끄게 해요', async (t) => {
  const w = await asker(t, [{ ...grant(), botIds: [3, 4] }, { ...grant(50), botIds: [3] }]);
  await w.later();
  assert.match(w.asking().textContent, /Claude.*에 서비스 봇 자료를 보낼까요\?/);
  await w.press('보내기');
  assert.deepEqual([w.grants, w.answers], [[grant()], [[grant(), true]]]);
  await w.later();
  assert.match(w.asking().textContent, /배포 준비/, '다음 것');
  await w.press('보내지 않기');
  assert.deepEqual([w.grants.length, w.answers.at(-1)], [1, [grant(50), false]]);
  assert.deepEqual(w.log, [3, 4, 3], '화면의 켜짐·꺼짐을 다시 읽어요');
  await w.later();
  assert.equal(w.asking(), null);
});
test('앱을 열 때: 닫으면 정하지 않은 채로 두고, 그 봇을 열 때 다시 물어요. 다른 기기에서 답하면 창이 저절로 닫혀요', async (t) => {
  const asks = [{ ...grant(), botIds: [3] }];
  const w = await asker(t, asks);
  await w.later();
  await w.press(w.ui.all((n) => n.attrs['aria-label'] === '닫기', w.asking())[0]);
  await w.put([...asks]);
  await w.later();
  assert.deepEqual([w.asking(), w.answers], [null, []], '같은 자리에서 되풀이해 묻지 않아요');
  await w.show({ botId: 9 });
  await w.later();
  assert.equal(w.asking(), null, '다른 봇');
  await w.show({ botId: 3 });
  await w.later();
  assert.ok(w.asking(), '그 봇을 열면');
  await w.put([]);
  assert.equal(w.asking(), null, '다른 기기에서 정함');
});
test('앱을 열 때: 닫은 물음은 화면이 다시 만들어지거나 물음이 새로 와도 다시 뜨지 않아요. 다른 계정에서는 물어요', async (t) => {
  const asks = [{ ...grant(), auto: true, botIds: [3] }];
  const w = await asker(t, asks);
  await w.later();
  await w.press(w.ui.all((n) => n.attrs['aria-label'] === '닫기', w.asking())[0]);
  await w.put([]); // 연결이 끊긴 때 옛 본체가 보내던 빈 목록
  await w.put([...asks]);
  await w.later();
  assert.equal(w.asking(), null, '끊겼다 이어진 뒤');
  await w.ui.hide(); // 다른 허용 창이 뜬 동안 App 은 이 부품을 빼 둬요
  await w.show();
  await w.later();
  assert.equal(w.asking(), null, '다른 창이 떴다 닫힌 뒤');
  await w.show({ scope: `${w.scope}2` });
  await w.put([...asks]);
  await w.later();
  assert.ok(w.asking(), '다른 계정');
});
test('앱을 열 때: 글을 쓰다 멈춘 사이에 온 물음은 2초를 기다리고, 뜬 창에서 이어 친 글쇠는 답이 되지 않아요', async (t) => {
  const w = await asker(t, []);
  await w.type();
  await w.put([{ ...grant(), auto: true, again: true, botIds: [3] }]);
  await w.later(1200);
  assert.equal(w.asking(), null, '물음이 오기 전에 치던 글도 세요');
  await w.later(1400);
  assert.match(w.asking().textContent, /자동 실행 자료도 보낼까요/);
  assert.deepEqual(w.ui.all((n) => 'data-autofocus' in n.attrs).map((n) => n.attrs.role), ['dialog'], '초점은 단추가 아니라 창에(화면 읽기는 제목부터)');
  const guard = w.ui.all((n) => n.attrs.class === 'press-guard')[0];
  const no = w.ui.button('보내지 않기');
  const click = () => { let kept = true; const target = { closest: (sel) => (/button/.test(sel) ? { closest: () => null } : null) }; w.ui.props(guard).onClickCapture({ target, preventDefault() { kept = false; }, stopPropagation() {} }); return kept; };
  assert.ok(no);
  await w.ui.act(async () => { assert.equal(click(), false, '막 뜬 창'); });
  await w.later(650);
  await w.type();
  await w.ui.act(async () => { assert.equal(click(), false, '방금 친 글쇠에 이어진 누름'); });
  await w.later(1100);
  await w.ui.act(async () => { assert.equal(click(), true, '쉬었다 누르면 받아요'); });
  assert.deepEqual(w.answers, []);
});

// ---------- 기다리는 줄의 [보기](정함 170)
const waitRun = (extra = {}) => ({ id: 9, botId: 3, kind: 'schedule', state: 'running', triggerId: 5, roomId: null, createdAt: '2026-12-28T00:00:00Z', startedAt: '2026-12-28T00:00:00Z', ...extra });
const homeSvc = (b, runs, active = [], asks = []) => ({ enabled: true, bots: [b], triggers: { 3: [trg(5, { state: 'on' })] }, runs: { 3: runs }, failed: {}, active, asks, extAsks: [], device: { id: 'mac', session: 's1' }, askCount: () => asks.length, isCurrent: () => true });
const rowOf = (w) => w.ui.all((n) => n.attrs.class === 'svc-line')[0];
test('닫은 물음은 봇 홈의 "내 승인을 기다려요" 줄에서 [보기]로 다시 열려요. 답하면 이어서 해요', async (t) => {
  const g = { ...grant(), auto: true, botIds: [3] };
  const w = await asker(t, [g]);
  await w.show({ home: homeSvc(bot(), [waitRun()], [{ runId: 9, botId: 3, state: 'needs_owner' }]) }); // 서버가 아는 상태는 조금 늦어요
  await w.later();
  await w.press(w.ui.all((n) => n.attrs['aria-label'] === '닫기', w.asking())[0]);
  assert.equal(w.asking(), null);
  await w.later(1200);
  assert.equal(w.asking(), null, '저절로는 다시 뜨지 않아요');
  assert.match(rowOf(w).textContent, /내 승인을 기다려요/);
  await w.press('보기');
  assert.match(w.asking().textContent, /보낼까요/);
  await w.press('보내기');
  assert.deepEqual([w.grants.length, w.answers.length, w.asking()], [1, 1, null]);
  await w.put([]);
  assert.ok(!w.ui.button('보기'), '물음이 없어지면 단추도 없어요');
});
test('[보기]는 답할 수 있을 때만: 다른 채널의 물음, 다른 Mac 의 일, 하는 중인 일에는 없어요. PC 작업 승인이면 그 승인을 열어요', async (t) => {
  const g = { ...grant(), auto: true, botIds: [3] };
  const held = [{ runId: 9, botId: 3, state: 'needs_owner' }];
  const w = await asker(t, [g]);
  const at = async (home) => { await w.show({ home, botId: null }); return !!w.ui.button('보기'); };
  assert.equal(await at(homeSvc(bot(), [waitRun()], held)), true);
  assert.equal(await at(homeSvc(bot(), [waitRun({ roomId: 50 })], held)), false, '그 채널의 허용은 이미 있어요');
  assert.equal(await at(homeSvc(bot(), [waitRun({ kind: 'chat' })], held)), false, '사람이 시킨 일은 시킬 때 물었어요');
  assert.equal(await at(homeSvc(bot(), [waitRun()], [{ runId: 9, botId: 3, state: 'running' }])), false, '하는 중');
  await w.put([]);
  assert.equal(await at(homeSvc(bot({ thisMac: false }), [waitRun({ state: 'needs_owner' })])), false, '다른 Mac 이 묻는 일');
});

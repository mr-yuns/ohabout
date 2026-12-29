// Google 에는 쓰는 것만 허락받아요(MA6b-19): 연결 창·자동 실행 폼·제안 카드가 무엇을 언제 묻는지 실제로 그리고 눌러 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bundle, screen } from './botScreen.mjs';
import { GOOGLE_SCOPE as S } from '../core/hookPresets/google.mjs';

const UI = await bundle({
  SvcConnect: ['components/SvcConnect.jsx', 'default'], GoogleSetup: ['components/SvcGoogleSetup.jsx', 'default'], Autos: ['components/ServiceBotTriggers.jsx', 'default'],
  SetupCards: ['components/ServiceBotSetup.jsx', 'default'], quickConnect: 'components/ServiceBotSetup.jsx', clearKept: 'lib/keptDraft.js', useGoogleAsk: 'components/ServiceBotGoogle.jsx',
});
const ID = [S.openid, 'https://www.googleapis.com/auth/userinfo.email'];
const MAIL = [...ID, S.gmailRead];
const CAL = [...ID, S.calRead];
const OLD = [...ID, S.gmailRead, S.gmailCompose, S.calRead]; // 예전에 한꺼번에 받은 사람
const bot = { id: 3, name: '메일 비서', handle: 'mail-aide', state: 'on', ownerId: 1, thisMac: true, hostDevice: 'mac-a', places: [], settings: {} };
const user = { id: 1, email: 'kim@example.com', features: { svcBotConnectors: true, serviceBots: true } };
const st = (scopes, x = {}) => ({ keychain: true, hasClient: true, connected: scopes.length > 0, relogin: false, scopes, email: 'kim@example.com', connId: 41, device: 'mac-a', ...x });
const WHY = /이메일 보내기가 보여도/;
/** 끝나길 기다리지 않고 눌러요(로그인을 기다리는 화면을 보려고) */
const tap = async (ui, label) => { const b = ui.button(label); await ui.act(async () => { ui.props(b).onClick(); }); await ui.settle(); };
const main = (ui) => ui.all((n) => n.tagName === 'BUTTON' && /primary/.test(n.attrs.class || '')).at(-1);

/** 연결 창. 로그인하면 청한 일이 log 에 남고 scopes 가 after 로 바뀌어요 */
const wizard = async (t, provider, before, after = before, x = {}, mode = 'connect') => {
  UI.clearKept();
  const log = [];
  const gg = { st: st(before, x), here: { id: 41 }, load: async () => {} };
  const ui = await screen(t, { svcGoogleLogin: async (o) => { log.push(o); gg.st = st(after); return gg.st; }, api: async (m, p, b) => { if (m === 'PUT') log.push([p, b]); return p === '/api/svc-connect' ? { google: { org: null, set: false } } : {}; } });
  const props = { provider, mode, bot, src: { gg }, keep: 'k', onClose() {}, onToast() {} };
  await ui.show(UI.SvcConnect, props);
  return { ui, log };
};

test('연결 창: Gmail 은 이메일만, Calendar 는 일정만 청하고, 청하지 않는 보내기 이야기는 하지 않아요', async (t) => {
  for (const [provider, want, got] of [['gmail', { mail: true }, MAIL], ['calendar', { calendar: true }, CAL]]) {
    const { ui, log } = await wizard(t, provider, [], got);
    assert.doesNotMatch(ui.text(), WHY);
    await ui.press('Google로 로그인');
    assert.deepEqual(log, [want, [`/api/svc-bots/3/connectors/${provider}`, { connectionId: 41, scopes: [] }]], '로그인하면 바로 켜져요');
    await ui.hide();
  }
});

test('연결 창: 로그인하기 전에 고른 만큼만 Google 에 청하고, 고른 것을 봇에 저장해요', async (t) => {
  for (const [provider, i, want, scopes] of [['gmail', 1, { draft: true }, ['draft']], ['gmail', 2, { send: true }, ['send']], ['calendar', 1, { calendarWrite: true }, ['write']]]) {
    const { ui, log } = await wizard(t, provider, [], OLD);
    const at = ui.all((n) => n.tagName === 'INPUT' && ui.props(n).type === 'radio')[i];
    await ui.act(async () => { ui.props(at).onChange(); });
    await ui.press('Google로 로그인');
    assert.deepEqual(log, [want, [`/api/svc-bots/3/connectors/${provider}`, { connectionId: 41, scopes }]]);
    await ui.hide();
  }
});

test('연결 창: 일정만 연결한 사람이 Gmail 을 켜면 이메일을 더 허락받고 켜요', async (t) => {
  const { ui, log } = await wizard(t, 'gmail', CAL, [...CAL, S.gmailRead]);
  await ui.press('Google로 로그인');
  assert.deepEqual(log[0], { mail: true });
  assert.deepEqual(log.at(-1), ['/api/svc-bots/3/connectors/gmail', { connectionId: 41, scopes: [] }]);
});

test('연결 창: 예전에 연결한 사람은 묻지 않고 바로 켜요. 다시 로그인할 때는 초안 권한이 왜 보이는지 말해요', async (t) => {
  const { ui, log } = await wizard(t, 'gmail', OLD);
  assert.equal(ui.button('Google로 로그인'), null);
  await ui.press(main(ui));
  assert.deepEqual(log, [['/api/svc-bots/3/connectors/gmail', { connectionId: 41, scopes: [] }]]);
  await ui.hide();
  const re = await wizard(t, 'gmail', OLD, OLD, { relogin: true }, 'again');
  assert.match(re.ui.text(), WHY);
  await re.ui.hide();
});

test('Google 앱을 처음 만든 뒤에도 고른 것만 청해요: 만드는 창은 로그인하지 않고 고르는 화면으로 이어져요', async (t) => {
  UI.clearKept();
  const log = [];
  const gg = { st: st([], { hasClient: false }), here: { id: 41 }, load: async () => {} };
  const ui = await screen(t, { svcGoogleGcloud: async () => ({ installed: false }), svcGoogleSaveClient: async () => { gg.st = st([]); }, svcGoogleLogin: async (o) => { log.push(o); return st(CAL); }, api: async (m, p) => (p === '/api/svc-connect' ? { google: { org: null, set: false } } : {}) });
  await ui.show(UI.SvcConnect, { provider: 'calendar', mode: 'connect', bot, src: { gg }, onClose() {}, onToast() {} });
  for (let i = 0; i < 3; i += 1) await ui.press('다음');
  await ui.press('값을 직접 붙여 넣기');
  for (const [type, value] of [['text', '1-a.apps.googleusercontent.com'], ['password', 'GOCSPX-a']]) await ui.type((n) => (type === 'password' ? n.type === 'password' : /mono/.test(ui.props(n).className || '') && n.type !== 'password'), value);
  await ui.press('완료');
  assert.match(ui.text(), /어디까지 맡길까요\?일정 보기만/);
  await ui.press('Google로 로그인');
  assert.deepEqual(log, [{ calendar: true }]);
});

test('제안 카드의 [연결]: 그 서비스를 아직 허락받지 않았으면 바로 켜지 않고 창을 열어요', () => {
  const of = (provider, scopes) => UI.quickConnect({ type: 'connect', provider }, { cur: null, src: { gg: { st: st(scopes) } } });
  assert.equal(of('gmail', CAL), null);
  assert.equal(of('calendar', MAIL), null);
  assert.deepEqual(of('gmail', MAIL), { connectionId: 41, scopes: [] });
});

// ---------- 답장 초안은 "원본에도 답"을 켤 때

const conn = (scopes, x = {}) => ({ provider: 'gmail', state: 'on', status: 'ok', scopes: [], connectionId: 41, connection: { id: 41, google: { device: 'mac-a', deviceName: 'MacBook', scopes } }, ...x });
const rule = (x = {}) => ({ id: 5, kind: 'gmail', action: 'ai', state: 'on', targetRoom: null, instructions: '답장 준비', rev: 1, configVersion: 'c1', replySource: false, events: { query: '', labels: ['INBOX'], skipOwn: true }, ...x });
const svcOf = (triggers) => ({ scope: 's', bots: [bot], active: [], asks: [], runs: {}, triggers: { 3: triggers }, loadBot: async () => {}, reloadBot: async () => {}, loadRuns: async () => {} });
const GONE = async () => { throw Object.assign(new Error('회사 관리자가 Google을 먼저 연결해야 해요.'), { code: 'no_client' }); };
const company = (canSet = false) => async (m, p) => (p === '/api/svc-connect' ? { google: { org: 'example.com', set: false, canSet }, mine: [] } : p === '/api/org' ? { admins: [{ id: 9 }] } : null);
const form = async (t, { scopes, trg = rule(), b = bot, login, api = async () => null, x = {} }) => {
  UI.clearKept();
  const log = [];
  const ui = await screen(t, {
    api: async (m, p) => (await api(m, p)) || (p.endsWith('/connectors') ? { connectors: [conn(scopes)] } : {}), svcBotTriggers: async () => [trg],
    svcGoogleStatus: async () => st(scopes), ...x,
    svcGoogleLogin: async (o) => { log.push(['login', o]); return login?.(); }, svcGoogleCancelLogin: () => { log.push(['cancel']); },
    svcBotSaveTrigger: async (id, tid, body) => { log.push(['save', body.replySource]); return { trigger: trg }; },
  });
  await ui.show(UI.Autos, { bot: b, svc: svcOf([trg]), rooms: [], roomTitle: () => '', onTab() {}, onToast() {}, onDirty() {}, onOpenRoom() {}, view: { trigger: 5 }, now: Date.now(), user, onMessageAdmin: (...a) => log.push(['ask', ...a]) });
  const box = () => ui.all((n) => n.tagName === 'LABEL' && /원본에도 답 달기/.test(n.textContent))[0];
  const flip = async (v) => { const i = box().childNodes.find((n) => n.tagName === 'INPUT'); await ui.act(async () => ui.props(i).onChange({ target: { checked: v } })); await ui.settle(); };
  return { ui, log, flip };
};

test('자동 실행: 원본에도 답을 켜고 저장할 때 초안 허락을 받고, 그다음에 저장해요', async (t) => {
  const { ui, log, flip } = await form(t, { scopes: MAIL });
  assert.doesNotMatch(ui.text(), /초안만 만들고/);
  await flip(true);
  assert.match(ui.text(), /저장하면 Google 화면이 열려요\. 이메일 보내기가 보여도 초안만 만들고 보내지 않아요\./);
  await ui.press(/^저장/);
  assert.deepEqual(log, [['login', { draft: true }], ['save', true]]);
});

test('자동 실행: 이미 허락받은 사람, 끈 사람, 이미 켜 둔 것을 고치는 사람에게는 묻지 않아요', async (t) => {
  const a = await form(t, { scopes: OLD });
  await a.flip(true);
  assert.doesNotMatch(a.ui.text(), /Google 화면이 열려요/);
  await a.ui.press(/^저장/);
  assert.deepEqual(a.log, [['save', true]]);
  await a.ui.hide();
  const b = await form(t, { scopes: MAIL, trg: rule({ replySource: true }) });
  await b.flip(false);
  await b.ui.press(/^저장/);
  assert.deepEqual(b.log, [['save', false]]);
  await b.ui.hide();
});

test('자동 실행: 기다리는 동안 그만두면 저장하지 않고 고친 것은 남아요. 다시 열 수도 있어요', async (t) => {
  const ends = [];
  const { ui, log, flip } = await form(t, { scopes: MAIL, login: () => new Promise((ok, no) => { ends.push({ ok, no }); }) });
  await flip(true);
  await tap(ui, /^저장/);
  assert.match(ui.text(), /브라우저에서 로그인하면/);
  await ui.press('다시 열기');
  ends[0].no(Object.assign(new Error('취소'), { code: 'cancelled' })); // 새로 열면 앞의 것은 메인이 그만둬요
  await ui.settle();
  assert.match(ui.text(), /브라우저에서 로그인하면/, '앞의 것이 끝나도 새 것을 계속 기다려요');
  await ui.press(ui.all((n) => n.tagName === 'BUTTON' && /그만/.test(n.textContent))[0]);
  await ui.settle();
  assert.deepEqual(log.map((x) => x[0]), ['login', 'login', 'cancel']);
  assert.doesNotMatch(ui.text(), /브라우저에서 로그인하면/);
  assert.match(ui.text(), /초안만 만들고/, '켠 것은 그대로');
});

test('자동 실행: 회사 Google 앱이 없어졌으면 연결 창과 같은 부탁하기가 열리고, 관리자는 만들고 나서 이어서 저장해요', async (t) => {
  const { ui, log, flip } = await form(t, { scopes: MAIL, login: GONE, api: company() });
  await flip(true);
  await tap(ui, /^저장/);
  await ui.settle();
  assert.match(ui.text(), /회사 관리자가 Google을 먼저 연결해야 해요/);
  await ui.press('관리자에게 메시지 보내기');
  assert.deepEqual([log.at(-1)[0], log.at(-1)[2]], ['ask', [9]]);
  assert.match(log.at(-1)[1], /봇에 Google을 연결하고 싶어요/);
  assert.equal(log.some((e) => e[0] === 'save'), false);
  await ui.hide();
  let made = false;
  const boss = await form(t, { scopes: MAIL, api: company(true), login: () => (made ? st(OLD) : GONE()), x: { svcGoogleGcloud: async () => ({ installed: false }), svcGoogleSaveClient: async () => { made = true; } } });
  await boss.flip(true);
  await tap(boss.ui, /^저장/);
  await boss.ui.settle();
  await boss.ui.press('시작하기');
  for (let i = 0; i < 3; i += 1) await boss.ui.press('다음');
  await boss.ui.press('값을 직접 붙여 넣기');
  for (const [type, value] of [['text', '1-a.apps.googleusercontent.com'], ['password', 'GOCSPX-a']]) await boss.ui.type((n) => (type === 'password' ? n.type === 'password' : /mono/.test(boss.ui.props(n).className || '') && n.type !== 'password'), value);
  await boss.ui.press('완료');
  await boss.ui.press('Google로 로그인');
  await boss.ui.settle();
  assert.deepEqual(boss.log, [['login', { draft: true }], ['login', { draft: true }], ['save', true]]);
});

test('자동 실행: 부탁하기 창을 닫으면 저장이 풀리고, 다시 누르면 다시 물어요', async (t) => {
  const { ui, log, flip } = await form(t, { scopes: MAIL, login: GONE, api: company() });
  await flip(true);
  for (let i = 1; i <= 2; i += 1) {
    await tap(ui, /^저장/);
    await ui.settle();
    assert.match(ui.text(), /회사 관리자가 Google을 먼저 연결해야 해요/);
    const close = ui.all((n) => n.tagName === 'BUTTON' && /닫기/.test(n.getAttribute('aria-label') || n.textContent)).at(-1);
    await ui.act(async () => { ui.props(close).onClick({ preventDefault() {}, stopPropagation() {} }); });
    await ui.settle();
    assert.doesNotMatch(ui.text(), /먼저 연결해야 해요/);
    assert.equal(log.filter((e) => e[0] === 'login').length, i);
  }
  assert.equal(log.some((e) => e[0] === 'save'), false);
});

test('Google 허락: 기다리는 중에 또 물으면 앞의 것은 그만두고, 뒤늦은 답은 뒤의 것에 섞이지 않아요', async (t) => {
  const ends = [];
  let cancels = 0;
  const ui = await screen(t, { svcGoogleLogin: () => new Promise((ok) => { ends.push(ok); }), svcGoogleCancelLogin: () => { cancels += 1; } });
  let g;
  const View = () => { g = UI.useGoogleAsk({ onToast() {} }); return g.wait; };
  await ui.show(View, {});
  let one; let two;
  await ui.act(async () => { one = g.ask({ draft: true }); });
  await ui.act(async () => { two = g.ask({ send: true }); });
  assert.equal(await Promise.race([one, new Promise((r) => setTimeout(() => r('매달림'), 50))]), false);
  assert.equal(cancels, 1);
  await ui.act(async () => { ends[0]({}); });
  assert.equal(await Promise.race([two, new Promise((r) => setTimeout(() => r('기다림'), 20))]), '기다림');
  await ui.act(async () => { ends[1]({}); });
  assert.equal(await two, true);
  await ui.hide();
});

test('자동 실행: 기다리다 다른 화면으로 가면 로그인도 그만두고 저장하지 않아요', async (t) => {
  const { ui, log, flip } = await form(t, { scopes: MAIL, login: () => new Promise(() => {}) });
  await flip(true);
  await tap(ui, /^저장/);
  await ui.hide();
  assert.deepEqual(log.map((x) => x[0]), ['login', 'cancel']);
});

test('자동 실행: 봇이 다른 Mac 에서 일하면 여기서 묻지 않고, 그 Mac 에서 다시 연결하라고 알려요', async (t) => {
  const { ui, log, flip } = await form(t, { scopes: MAIL, b: { ...bot, thisMac: false, hostDevice: 'mac-b' } });
  await flip(true);
  assert.match(ui.text(), /저장한 뒤 봇이 일하는 Mac에서 Gmail을 다시 연결해 주세요/);
  await ui.press(/^저장/);
  assert.deepEqual(log, [['save', true]]);
});

test('제안 카드: 회사 Google 앱이 없어졌으면 부탁하기로 이어지고 켜지 않아요', async (t) => {
  const log = [];
  const ui = await screen(t, { svcGoogleLogin: GONE, svcGoogleStatus: async () => st(MAIL), api: async (m, p) => { if (m === 'POST') log.push('make'); return (await company()(m, p)) || {}; } });
  const setup = { type: 'rule', provider: 'gmail', action: 'ai', room: null, gmail: { query: '', labels: ['INBOX'], skipOwn: true }, replySource: true, instructions: '' };
  await ui.show(UI.SetupCards, { items: [{ index: 0, setup }], run: { id: 72 }, bot, svc: svcOf([]), user, roomTitle: () => '', onTab() {}, onToast() {}, state: { bot, settings: {}, triggers: [], connectors: [conn(MAIL)] }, placed: {}, connFailed: false, ctx: {}, onConnectors: async () => {}, onMessageAdmin: (...a) => log.push(a) });
  const b = main(ui);
  await ui.act(async () => { ui.props(b).onClick(); });
  await ui.settle();
  await ui.press('관리자에게 메시지 보내기');
  assert.equal(log.length, 1);
  assert.deepEqual(log[0][1], [9]);
});

test('제안 카드: 답장 초안까지 만드는 자동 실행은 허락을 받은 뒤에 켜고, 그만두면 켜지 않아요', async (t) => {
  for (const cancel of [false, true]) {
    const log = [];
    const ui = await screen(t, {
      api: async (m, p, b) => { if (m === 'POST') log.push(['make', b.replySource]); return { trigger: { id: 9, rev: 0 } }; },
      svcGoogleLogin: async (o) => { log.push(['login', o]); if (cancel) throw Object.assign(new Error('취소'), { code: 'cancelled' }); },
    });
    const setup = { type: 'rule', provider: 'gmail', action: 'ai', room: null, gmail: { query: '', labels: ['INBOX'], skipOwn: true }, replySource: true, instructions: '' };
    const show = (items) => ui.show(UI.SetupCards, { items, run: { id: cancel ? 71 : 70 }, bot, svc: svcOf([]), user, roomTitle: () => '', onTab() {}, onToast() {}, state: { bot, settings: {}, triggers: [], connectors: [conn(MAIL)] }, placed: {}, connFailed: false, ctx: {}, onConnectors: async () => {} });
    await show([{ index: 0, setup }]);
    assert.match(ui.text(), /켜면 Google 화면이 열려요/);
    await ui.press(main(ui));
    assert.deepEqual(log, cancel ? [['login', { draft: true }]] : [['login', { draft: true }], ['make', true]]);
    await ui.hide();
    // 여러 제안을 한 카드로 모아도 같아요
    log.length = 0;
    await show([{ index: 1, setup }, { index: 2, setup: { ...setup, replySource: false, gmail: { ...setup.gmail, query: 'from:a@example.com' } } }]);
    await ui.press(main(ui));
    assert.deepEqual(log, cancel ? [['login', { draft: true }]] : [['login', { draft: true }], ['make', true], ['make', false]]);
    await ui.hide();
  }
});

// ---------- 이어 둔 것과 다른 계정으로 로그인했을 때: 그 자리에서 골라요

const OTHER = 'other@example.com';
const otherErr = (bots = 0) => Object.assign(new Error(`kim@example.com 대신 ${OTHER} 계정으로 로그인했어요.`), { code: 'other_account', detail: { was: 'kim@example.com', email: OTHER, bots } });
const buttons = (ui) => ui.all((n) => n.tagName === 'BUTTON').map((n) => n.textContent.trim());
const list = async (m, p) => (p === '/api/svc-connect' ? { google: { org: null, set: false }, mine: [] } : {}); // 연결 창이 읽는 것
const cut = { ...conn(MAIL), connection: null, gone: true };

test('다른 계정: 까닭 한 줄과 두 단추만 보여요. 누르기 전에는 아무것도 하지 않고, 멈출 봇은 몇 개인지만 말해요', async (t) => {
  for (const bots of [0, 3]) {
    const log = [];
    const ui = await screen(t, { api: list, svcGoogleLogin: async (o) => { log.push(o); throw otherErr(bots); }, svcGoogleSwitch: async (e) => { log.push(e); return st(MAIL); }, svcGoogleCancelLogin: () => { log.push('cancel'); } });
    const done = [];
    await ui.show(UI.SvcConnect, { provider: 'google', mode: 'account', src: { gg: { st: st(MAIL, { relogin: true }), here: { id: 41 }, load: async () => {} } }, onClose() { done.push('close'); }, onToast() {}, onDone: async () => { done.push('done'); } });
    await tap(ui, 'Google로 로그인');
    assert.match(ui.text(), /kim@example\.com 대신 other@example\.com 계정으로 로그인했어요\./);
    assert.equal(/멈춰요/.test(ui.text()), bots > 0);
    if (bots) assert.match(ui.text(), /바꾸면 봇 3개가 멈춰요\./);
    assert.doesNotMatch(ui.text(), /브라우저에서 로그인하면|설정/);
    assert.deepEqual([log.length, done], [1, []]);
    await ui.press('다시 로그인');
    assert.equal(log.length, 2, '다시 로그인하면 Google 화면을 한 번 더 열어요');
    await ui.press('이 계정으로 바꾸기');
    assert.deepEqual([log.at(-1), done], [OTHER, ['done', 'close']]);
    await ui.hide();
  }
});

test('다른 계정: 서버에 닿지 못하면 고르던 자리에 남아 다시 누를 수 있고, 창을 닫으면 받은 허락을 버려요', async (t) => {
  const log = [];
  let bad = true;
  const ui = await screen(t, { api: list, svcGoogleLogin: async () => { throw otherErr(1); }, svcGoogleSwitch: async () => { log.push('swap'); if (bad) throw Object.assign(new Error('서버에 연결하지 못했어요'), { code: 'network' }); return st(MAIL); }, svcGoogleCancelLogin: () => { log.push('cancel'); } });
  const show = () => ui.show(UI.SvcConnect, { provider: 'google', mode: 'account', src: { gg: { st: st([]), here: null, load: async () => {} } }, onClose() { log.push('close'); }, onToast() {} });
  await show();
  await tap(ui, 'Google로 로그인');
  await ui.press('이 계정으로 바꾸기');
  assert.match(ui.text(), /서버에 연결하지 못했어요/);
  for (let n = 0; n < 100 && ui.all((x) => x.attrs?.['aria-busy']).length; n += 1) await ui.act(async () => { await new Promise((r) => { setTimeout(r, 20); }); }); // 처리 중 표시가 끝나야 다시 눌려요(busy.js)
  bad = false;
  await ui.press('이 계정으로 바꾸기');
  assert.deepEqual(log, ['swap', 'swap', 'close']);
  await ui.hide();
  log.length = 0;
  await show();
  await tap(ui, 'Google로 로그인');
  await ui.hide();
  assert.deepEqual(log, ['cancel']);
});

test('다른 계정: 봇에서 다시 연결하던 중이면 바꾼 뒤 그 봇을 새 연결로 잇는 걸음으로 이어 가요. 저절로 켜지는 않아요', async (t) => {
  UI.clearKept();
  const log = [];
  const gg = { st: st(MAIL, { relogin: true }), here: { id: 41 }, load: async () => {} };
  const ui = await screen(t, {
    svcGoogleLogin: async () => { throw otherErr(1); }, svcGoogleSwitch: async () => { gg.st = st(MAIL, { email: OTHER, connId: 42 }); gg.here = { id: 42 }; return gg.st; },
    api: async (m, p, b) => { if (m === 'PUT') log.push([p, b]); return p === '/api/svc-connect' ? list(m, p) : m === 'GET' ? { connectors: [cut] } : {}; },
  });
  const props = { provider: 'gmail', mode: 'again', bot, k: conn(MAIL, { status: 'relogin' }), src: { gg }, onClose() { log.push('close'); }, onToast() {} };
  await ui.show(UI.SvcConnect, props);
  await tap(ui, 'Google로 로그인');
  await ui.press('이 계정으로 바꾸기');
  await ui.show(UI.SvcConnect, { ...props, src: { gg: { ...gg } } });
  assert.deepEqual(log, [], '닫지도 켜지도 않아요');
  assert.match(ui.text(), /어디까지 맡길까요/);
  await ui.press(main(ui));
  assert.deepEqual(log[0], ['/api/svc-bots/3/connectors/gmail', { connectionId: 42, scopes: [] }]);
});

test('다른 계정: 바꾸면서 Google 화면에서 체크를 빼 실패했어도, 다시 로그인하면 그 봇을 새 연결로 잇는 걸음으로 이어 가요', async (t) => {
  UI.clearKept();
  const log = [];
  const gg = { st: st(MAIL, { relogin: true }), here: { id: 41 }, load: async () => {} };
  let n = 0;
  const ui = await screen(t, {
    svcGoogleLogin: async () => { n += 1; if (n === 1) throw otherErr(1); gg.st = st(MAIL, { email: OTHER, connId: 42 }); return gg.st; },
    svcGoogleSwitch: async () => { gg.here = { id: 42 }; gg.st = st(ID, { email: OTHER, connId: 42 }); throw Object.assign(new Error('체크를 빼서 이어 갈 수 없어요'), { code: 'not_granted', detail: { switched: true } }); },
    api: async (m, p, b) => { if (m === 'PUT') log.push([p, b]); return p === '/api/svc-connect' ? list(m, p) : m === 'GET' ? { connectors: [cut] } : {}; },
  });
  const props = { provider: 'gmail', mode: 'again', bot, k: conn(MAIL, { status: 'relogin' }), src: { gg }, onClose() { log.push('close'); }, onToast() {} };
  const show = () => ui.show(UI.SvcConnect, { ...props, src: { gg: { ...gg } } });
  await show();
  await tap(ui, 'Google로 로그인');
  await ui.press('이 계정으로 바꾸기');
  await show();
  assert.match(ui.text(), /체크를 빼서/);
  await tap(ui, 'Google로 로그인');
  await show();
  assert.deepEqual(log, [], '닫지도 켜지도 않아요');
  await ui.press(main(ui));
  assert.deepEqual(log[0], ['/api/svc-bots/3/connectors/gmail', { connectionId: 42, scopes: [] }]);
});

test('다른 계정: 켜는 도중에 더 허락받다가 바꿨으면 새 연결 번호로 켜요', async (t) => {
  UI.clearKept();
  const log = [];
  const gg = { st: st(MAIL), here: { id: 41 }, load: async () => {} };
  const ui = await screen(t, { svcGoogleLogin: async () => { throw otherErr(1); }, svcGoogleSwitch: async () => st([...MAIL, S.gmailSend], { email: OTHER, connId: 42 }), api: async (m, p, b) => { if (m === 'PUT') log.push(b); return list(m, p); } });
  await ui.show(UI.SvcConnect, { provider: 'gmail', mode: 'connect', bot, src: { gg }, onClose() {}, onToast() {} });
  const wide = ui.all((n) => n.tagName === 'INPUT' && ui.props(n).type === 'radio').at(-1);
  await ui.act(async () => { ui.props(wide).onChange({ target: { checked: true } }); });
  await tap(ui, 'Google로 로그인');
  await ui.press('이 계정으로 바꾸기');
  assert.deepEqual(log, [{ connectionId: 42, scopes: ['send'] }]);
});

test('다른 계정: 자동 실행을 저장하다가 바꿨으면 저장하지 않고, 이 봇을 먼저 연결하라고 말해요', async (t) => {
  const { ui, log, flip } = await form(t, { scopes: MAIL, login: async () => { throw otherErr(1); } });
  window.room.svcGoogleSwitch = async () => st(MAIL, { email: OTHER, connId: 42 });
  await flip(true);
  await tap(ui, /^저장/);
  await ui.press('이 계정으로 바꾸기');
  assert.deepEqual(log.map((x) => x[0]), ['login']);
  assert.match(ui.text(), /이 봇에 그 서비스를 먼저 연결해 주세요/);
  assert.match(ui.text(), /초안만 만들고/, '고친 것은 그대로');
});

test('다른 계정: 앱이 없어 연결 창으로 이어 가다가 바꿨을 때도 저장하지 않고, 이 봇을 먼저 연결하라고 말해요', async (t) => {
  let made = false;
  const { ui, log, flip } = await form(t, { scopes: MAIL, api: company(true), login: () => { if (!made) return GONE(); throw otherErr(1); }, x: { svcGoogleGcloud: async () => ({ installed: false }), svcGoogleSaveClient: async () => { made = true; }, svcGoogleSwitch: async () => st(MAIL, { email: OTHER, connId: 42 }) } });
  await flip(true);
  await tap(ui, /^저장/);
  await ui.settle();
  await ui.press('시작하기');
  for (let i = 0; i < 3; i += 1) await ui.press('다음');
  await ui.press('값을 직접 붙여 넣기');
  for (const [type, value] of [['text', '1-a.apps.googleusercontent.com'], ['password', 'GOCSPX-a']]) await ui.type((n) => (type === 'password' ? n.type === 'password' : /mono/.test(ui.props(n).className || '') && n.type !== 'password'), value);
  await ui.press('완료');
  await tap(ui, 'Google로 로그인');
  await ui.press('이 계정으로 바꾸기');
  await ui.settle();
  assert.equal(log.some((e) => e[0] === 'save'), false);
  assert.match(ui.text(), /이 봇에 그 서비스를 먼저 연결해 주세요/);
});

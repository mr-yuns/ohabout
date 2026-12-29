// 봇의 "하는 일"을 적고 4초 넘게 지난 뒤 창을 닫거나 앱을 끄거나 알림을 눌러 떠나면 저장이 거절돼 글이 사라지던 것(정함 194).
// 사람이 적을 때 받아 둔 바로 그 글이고 바뀌는 것이 그것뿐일 때만 받아요. 권한·폴더 같은 나머지 설정과, 화면이 스스로 보낸 저장은 지금처럼 거절돼요.
// 메인의 손잡이(main.mjs)와 봇 통로(ipc.mjs)를 그대로 돌리고, 서버는 판을 견주는 흉내예요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bundle, screen } from './botScreen.mjs';
import { createSvcIpc } from '../electron/serviceBots/ipc.mjs';
import { PURPOSE_MAX, cleanSettings } from '../electron/serviceBots/policy.mjs';
import { generateKeyPair, generateSignKeyPair } from '../core/e2ee.mjs';
import { openOwned, sealOwned } from '../core/sealed.mjs';
import { i18nFor } from '../core/i18n/index.mjs';
import { saveBotPatch } from '../src/lib/svcSave.js';

const UI = await bundle({ Settings: ['components/ServiceBotSettings.jsx', 'default'] });
const { t: ko } = i18nFor('ko');
const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
const cut = (a, b) => { const i = main.indexOf(a); assert.ok(i > 0, a); const j = main.indexOf(b, i); assert.ok(j > i, b); return main.slice(i, j); };
const tick = (ms = 0) => new Promise((ok) => { setTimeout(ok, ms); });
const account = (userId) => ({ userId, ...generateKeyPair(), ...generateSignKeyPair() });
const me = account(7);
const FIRST = { purpose: '정리', platform: 'claude', permission: 'ask', folder: '/Users/me/work' };
const REFUSED = { code: 'need_press' };

function world() {
  const w = { now: 1_000_000, me, session: 'a', window: { id: '주 창' }, other: { id: '다른 창' }, reads: 0, writes: [], noted: [], input: new WeakMap() };
  const seal = (id, settings, rev, by = me) => sealOwned(cleanSettings(settings), by, { key: `svcbot:${id}`, rev });
  w.bots = Object.fromEntries([3, 4].map((id) => [id, { id, name: '정리 봇', handle: 'tidy', rev: 1, hostDevice: 'mac', sealed: seal(id, FIRST, 1) }]));
  /** 다른 기기에서 고침 */
  w.elsewhere = (id, patch, by) => { const b = w.bots[id], next = { ...w.saved(id), ...patch }; b.rev += 1; b.sealed = seal(id, next, b.rev, by); };
  w.saved = (id) => { const { sealed, rev } = w.bots[id]; return openOwned(sealed, me, { key: `svcbot:${id}`, rev }).value; };
  const ipc = createSvcIpc({
    me: () => w.me, session: () => w.session, device: () => 'mac', home: { state: () => ({}) }, runner: { notePermission: (...a) => w.noted.push(a), keepTrees: () => () => {} },
    api: async (method, url, body) => {
      const id = Number(/^\/api\/svc-bots\/(\d+)$/.exec(url)[1]), bot = w.bots[id];
      if (!bot) throw Object.assign(new Error('없음'), { status: 404, code: 'no_svc_bot' });
      if (method === 'GET') { w.reads += 1; await w.whileReading?.(); return { bot: { ...bot } }; }
      if (method === 'DELETE') { delete w.bots[id]; return { deleted: true }; }
      if (w.down) throw Object.assign(new Error('끊김'), { code: 'offline' });
      if (body.baseRev !== bot.rev) throw Object.assign(new Error('stale'), { status: 409, code: 'stale' });
      w.writes.push(body);
      Object.assign(bot, { rev: bot.rev + 1, sealed: body.sealed });
      return { bot: { ...bot } };
    },
  });
  w.ipc = ipc;
  const on = {};
  new Function('win', 'windowInput', 'INPUT_WINDOW_MS', 'Date', 'localError', 't', 'handle', 'needUser', 'svcIpc', cut('function needSvcBotInput(sender)', "handle('svcBots:triggers'"))(
    { webContents: w.window }, w.input, 4000, { now: () => w.now }, (m) => new Error(m), (k) => k, (name, fn) => { on[name] = fn; }, () => {}, ipc);
  /** 그 창에서 마우스·키보드를 누름 */
  w.press = (from = w.window) => w.input.set(from, w.now);
  w.wait = (ms) => { w.now += ms; };
  w.room = (from = w.window) => ({
    svcBotHoldPurpose: async (...a) => on['svcBots:holdPurpose']({ sender: from }, ...a),
    svcBotSaveSettings: async (...a) => on['svcBots:saveSettings']({ sender: from }, ...a),
    svcBot: (id) => ipc.get(id),
  });
  w.hold = async (text, { id = 3, from = w.window } = {}) => w.room(from).svcBotHoldPurpose(id, text);
  w.save = async (patch, { id = 3, from = w.window, fields = {}, rev = w.bots[id]?.rev ?? 1 } = {}) => w.room(from).svcBotSaveSettings(id, { ...cleanSettings(FIRST), ...patch }, rev, fields);
  /** 사람이 적고(받아 두고) 10초가 지남 */
  w.typed = async (text = '배포를 봐요') => { w.press(); assert.equal(await w.hold(text), true); w.wait(10_000); };
  return w;
}

test('적고 10초 뒤의 저장: 받아 둔 바로 그 글이면 저장하고, 한 번 쓰면 다시 쓸 수 없다', async () => {
  const w = world();
  await w.typed();
  const bot = await w.save({ purpose: '배포를 봐요' });
  assert.deepEqual([bot.settings.purpose, w.saved(3).purpose, w.saved(3).folder, w.reads], ['배포를 봐요', '배포를 봐요', FIRST.folder, 1]);
  assert.deepEqual(w.noted, [], '이 Mac 에서 권한을 고른 것으로 적지 않아요');
  await assert.rejects(w.save({ purpose: '배포를 봐요' }), REFUSED);
  assert.equal(w.writes.length, 1);
});

test('적자마자 저장했으면(방금 누름) 받아 둔 글도 쓴 것이라, 나중에 그 글로 되돌리지 못한다', async () => {
  const w = world();
  w.press();
  await w.hold('첫 글');
  await w.save({ purpose: '첫 글' });
  w.elsewhere(3, { purpose: '다른 기기의 글' });
  w.wait(10_000);
  await assert.rejects(w.save({ purpose: '첫 글' }), REFUSED);
  assert.equal(w.saved(3).purpose, '다른 기기의 글');
});

test('거절: 받아 둔 글이 아니거나, 다른 봇·다른 창이거나, 다른 것이 하나라도 섞임', async () => {
  const cases = {
    '받아 둔 적이 없음': [async (w) => { w.press(); w.wait(10_000); }],
    '한 글자 다름': [null, { purpose: '배포를 봐요.' }],
    '빈칸 하나 다름': [null, { purpose: '배포를 봐요 ' }],
    '새 글이 앞 글을 바꿈': [async (w) => { w.press(); await w.hold('배포를 봐요'); await w.hold('배포를'); w.wait(10_000); }],
    '다른 봇': [null, {}, { id: 4 }],
    '다른 창': [null, {}, { from: 'other' }],
    '이름을 함께': [null, {}, { fields: { name: '새 이름' } }],
    '부르는 이름을 함께': [null, {}, { fields: { handle: 'new' } }],
    ...Object.fromEntries(Object.entries({ permission: 'bypass', folder: '/Users/me', repo: '/Users/me/app', platform: 'codex', model: 'm1', effort: 'high', instructions: '숨은 지시', replyConfirm: false }).map(([k, v]) => [`${k} 를 함께`, [null, { [k]: v }]])),
  };
  const covered = new Set(['purpose', ...Object.keys(cases).map((k) => k.split(' ')[0])]);
  assert.deepEqual(Object.keys(cleanSettings({})).filter((k) => !covered.has(k)), [], '새 설정이 생기면 여기에도 더해요');
  for (const [name, [before, patch = {}, o = {}]] of Object.entries(cases)) {
    const w = world();
    await (before ? before(w) : w.typed());
    await assert.rejects(w.save({ purpose: '배포를 봐요', ...patch }, { ...o, ...(o.from ? { from: w.other } : {}) }), REFUSED, name);
    assert.equal(w.writes.length, 0, name);
  }
});

test('거절: 화면이 "앞 설정"을 거짓으로 보내도 서버의 지금 설정과 견준다. 내 서명이 없는 설정 위에도 저장하지 않는다', async () => {
  const w = world();
  await w.typed();
  w.elsewhere(3, { permission: 'ask', folder: '' }); // 이 Mac 의 화면은 아직 몰라요
  await assert.rejects(w.save({ purpose: '배포를 봐요' }), REFUSED, '옛 폴더로 되돌리지 않아요');
  const u = world();
  await u.typed();
  u.elsewhere(3, { instructions: '서버가 넣은 지시' }, { ...me, ...generateSignKeyPair() });
  await assert.rejects(u.save({ purpose: '배포를 봐요', instructions: '서버가 넣은 지시' }), REFUSED);
  assert.deepEqual([w.writes, u.writes], [[], []]);
});

test('거절: 받아 두기도 저장과 같은 확인을 거친다(4초가 지났거나 누른 적 없거나 주 창이 아님). 거절된 글은 앞 글을 지우지 않는다', async () => {
  const w = world();
  await assert.rejects(w.hold('배포를 봐요'), REFUSED, '누른 적 없음');
  await w.typed('앞 글');
  await assert.rejects(w.hold('배포를 봐요'), REFUSED, '4초 지남');
  w.press(w.other);
  await assert.rejects(w.hold('배포를 봐요', { from: w.other }), REFUSED, '주 창이 아님');
  await assert.rejects(w.save({ purpose: '배포를 봐요' }), REFUSED);
  await w.save({ purpose: '앞 글' });
  assert.equal(w.saved(3).purpose, '앞 글');
  // 너무 긴 글은 받아 두지 않아요
  const long = world();
  long.press();
  assert.equal(await long.hold('가'.repeat(PURPOSE_MAX + 1)), false);
  assert.equal(await long.hold({ toString: () => '배포를 봐요' }), false);
});

test('거절: 로그아웃·계정 바꾸기·봇 삭제·창이 사라짐·화면 다시 읽기 뒤에는 받아 둔 글이 없다', async () => {
  const ways = {
    '로그아웃': (w) => w.ipc.dropTyped(),
    '로그인이 바뀜': (w) => { w.session = 'b'; },
    '다른 열쇠의 같은 사람': (w) => { w.me = { ...me, ...generateKeyPair() }; },
    '화면 다시 읽기·창이 사라짐': (w) => w.ipc.dropTyped(w.window),
    '봇 삭제': async (w) => { const bot = w.bots[3]; await w.ipc.deleteBot(3); w.bots[3] = bot; },
    '저장하려고 서버를 읽는 사이 로그아웃': (w) => { w.whileReading = () => w.ipc.dropTyped(); },
  };
  for (const [name, go] of Object.entries(ways)) {
    const w = world();
    await w.typed();
    await go(w);
    await assert.rejects(w.save({ purpose: '배포를 봐요' }), name === '다른 열쇠의 같은 사람' ? undefined : REFUSED, name);
    assert.equal(w.writes.length, 0, name);
  }
  assert.equal((main.match(/mentions\.clear\(\);\n  svcIpc\.dropTyped\(\);/g) || []).length, 3, '로그인 만료·로그아웃(계정 바꾸기)·내 자료 지우기');
  assert.match(main, /'did-start-navigation'[^\n]*\n    if \(isMainFrame && !isInPlace\) \{ closeOwnedTerminals\(\); svcIpc\.dropTyped\(contents\); \}/);
  assert.match(main, /for \(const name of \['destroyed', 'render-process-gone'\]\) contents\.on\(name, \(\) => svcIpc\.dropTyped\(contents\)\);/);
});

test('다른 기기가 먼저 고쳤으면 새 설정을 읽어 다시 보낼 때도 같은 견줌을 하고, 실패한 저장은 받아 둔 글을 쓰지 않는다', async (t) => {
  const before = globalThis.window;
  t.after(() => { globalThis.window = before; });
  const w = world();
  globalThis.window = { room: w.room() };
  const mine = await w.ipc.get(3);
  await w.typed();
  w.elsewhere(3, { permission: 'bypass', folder: '/Users/me/next' });
  await saveBotPatch(mine, { purpose: '배포를 봐요' });
  const { purpose, permission, folder } = w.saved(3);
  assert.deepEqual([purpose, permission, folder], ['배포를 봐요', 'bypass', '/Users/me/next'], '그 기기가 고친 것은 그대로');
  assert.deepEqual(w.noted, [], '넓어진 권한은 이 Mac 에서 실행하기 전에 지금처럼 물어요');
  const x = world();
  await x.typed();
  x.down = true;
  await assert.rejects(x.save({ purpose: '배포를 봐요' }), { code: 'offline' });
  x.down = false;
  await x.save({ purpose: '배포를 봐요' });
  assert.equal(x.saved(3).purpose, '배포를 봐요', '창을 닫지 못한 뒤 다시 닫음');
});

test('받아 둔 글은 어디에도 적지 않는다', () => {
  const src = readFileSync(new URL('../electron/serviceBots/typedPurpose.mjs', import.meta.url), 'utf8');
  assert.deepEqual([...src.matchAll(/^import .* from '(.+)';/gm)].map((m) => m[1]), ['./policy.mjs']);
  assert.doesNotMatch(src, /console|log\(|store/);
});

// ---------- 화면(봇 설정)에서 끝까지
async function settings(t, w) {
  const said = [];
  const ui = await screen(t, { ...w.room(), api: async () => ({}) });
  const first = await w.ipc.get(3);
  const view = { ...first, whoCanAsk: 'me', askList: [], ownerId: 7, state: 'on', thisMac: true, photoV: 0, places: [] };
  const Live = () => {
    const [bot, setBot] = ui.React.useState(view);
    return ui.React.createElement(UI.Settings, { bot, svc: { triggers: { 3: [] }, loadBot: async () => {}, reloadBot: async () => {}, setBot }, roomTitle: () => '', onToast: (text) => said.push(text) });
  };
  await ui.show(Live, {});
  const area = () => ui.field((n) => n.tagName === 'TEXTAREA');
  return { ui, said, type: async (...texts) => { for (const text of texts) { w.press(); await ui.type(area(), text); } } };
}

test('화면: 적고 10초 뒤 알림을 눌러 떠나도 저장되고, 뜻 모를 알림이 뜨지 않는다. 적는 동안 글자마다 보내지 않는다', async (t) => {
  const w = world();
  const s = await settings(t, w);
  await s.type('배', '배포', '배포를 봐요 ');
  await tick(400);
  const holds = s.ui.calls.filter(([name]) => name === 'svcBotHoldPurpose');
  assert.deepEqual(holds.map((c) => c.slice(1)), [[3, '배포를 봐요']], '모아서 마지막 글자까지 한 번');
  w.wait(10_000);
  await s.ui.hide();
  await s.ui.settle();
  await tick(20);
  assert.deepEqual([w.saved(3).purpose, s.said], ['배포를 봐요', []]);
});

test('화면: 마지막 글자를 모으는 사이에 떠나도 저장된다. 받아 두지 못한 글이 늦게 거절되면 저장하지 못했다고만 말한다', async (t) => {
  const w = world();
  const s = await settings(t, w);
  await s.type('배포를 봐요');
  await s.ui.hide();
  await tick(20);
  assert.equal(w.saved(3).purpose, '배포를 봐요');
  const x = world();
  const y = await settings(t, x);
  await y.ui.type((n) => n.tagName === 'TEXTAREA', '받아쓰기로 넣은 글'); // 누름 없이 들어온 글(macOS 받아쓰기)
  await tick(400);
  await y.ui.hide();
  await tick(20);
  assert.deepEqual([x.writes.length, y.said], [0, [ko('presets.card.saveFailed')]]);
});

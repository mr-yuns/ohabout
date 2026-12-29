// 앱을 끄거나(⌘Q·업데이트) 창을 닫을 때, 저장 단추 없이 저장되는 칸에 적던 값이 사라지지 않게 창이 저장하고 답할 때까지 기다려요.
// 창이 닫힐 때는 화면이 사라지는 처리(React)가 돌지 않아, 칸에 초점이 있는 채로 끄면 적던 값이 말없이 사라졌어요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import React from 'react';
import { LeftSaves } from '../electron/leftSaves.mjs';
import { i18nFor } from '../core/i18n/index.mjs';
import { loadMac, mac } from './support/macScreen.mjs';

// 시험을 적기 전에 묶어요: 앞의 시험이 묶는 사이 모두 끝나면 파일이 끝난 것으로 보고 묶은 폴더를 지워, 뒤의 시험이 통째로 돌지 못해요
const mods = await loadMac({
  saveAllLeft: 'src/lib/leaveSave.js#saveAllLeft', MyRoleRow: 'src/components/InfoPanel.jsx#MyRoleRow', Draft: 'src/components/Message.jsx#AiDecisionDraft', Space: 'src/dialogs/SpaceDialogs.jsx#SpaceSettingsDialog',
  RoomHeader: 'src/components/Room.jsx#RoomHeader', SessionBar: 'src/components/WorkspacePanel.jsx#SessionBar', RenameInput: 'src/components/Home.jsx#RenameInput', AccentPicker: 'src/components/ThemePicker.jsx#AccentPicker',
  BotSettings: 'src/components/ServiceBotSettings.jsx', PlatformModelChip: 'src/components/ServiceBotChips.jsx#PlatformModelChip', Settings: 'src/dialogs/Settings.jsx',
});

const { t: ko } = i18nFor('ko');
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const main = read('electron/main.mjs');
const cut = (a, b) => { const i = main.indexOf(a); assert.ok(i > 0, a); const j = main.indexOf(b, i); assert.ok(j > i, b); return main.slice(i, j); };
const tick = (ms = 0) => new Promise((ok) => { setTimeout(ok, ms); });
/** 끝났는지 바로 볼 수 있는 약속 */
const seen = (promise) => { const s = { done: false, promise }; promise.then(() => { s.done = true; }); return s; };
const later = () => { let done; const promise = new Promise((ok) => { done = ok; }); return { promise, done }; };

// ---------- 메인: 창에 묻고 기다리기
class Win extends EventEmitter {
  constructor(over = {}) {
    super();
    this.gone = false;
    this.webContents = Object.assign(new EventEmitter(), { sent: [], isCrashed: () => false, isLoadingMainFrame: () => false, send(name, turn) { this.sent.push(name); this.turn = turn; }, ...over });
  }

  isDestroyed() { return this.gone; }

  close() {
    let stopped = false;
    this.emit('close', { preventDefault() { stopped = true; } });
    if (!stopped) { this.gone = true; this.webContents.emit('destroyed'); }
  }
}

/** 창이 방금 받은 물음에 답해요 */
const reply = (saves, win, left = 0) => saves.answered(win.webContents, win.webContents.turn, left);

test('묻기: 모든 창이 답하면 바로 끝나고, 같은 창에는 한 번만 묻는다', async () => {
  const saves = new LeftSaves({ ms: 5000 });
  const [one, two] = [new Win(), new Win()];
  const all = seen(saves.ask([one, two]));
  const again = seen(saves.ask([one])); // 창을 닫는 중에 ⌘Q
  await tick();
  assert.deepEqual([one.webContents.sent, two.webContents.sent], [['app:saveLeft'], ['app:saveLeft']]);
  reply(saves, one);
  await tick();
  assert.deepEqual([all.done, again.done], [false, true]);
  reply(saves, two);
  await all.promise;
  reply(saves, two); // 늦은 답은 아무 일도 하지 않아요
  void saves.ask([one]);
  assert.equal(one.webContents.sent.length, 2, '끝난 뒤에는 다시 물을 수 있어요');
  reply(saves, one);
});

test('묻기: 답하지 않는 창은 정한 시간까지만 기다린다', async () => {
  const at = Date.now();
  const stuck = new Win();
  await new LeftSaves({ ms: 60 }).ask([stuck, new Win()]);
  assert.ok(Date.now() - at >= 50 && Date.now() - at < 1500, `${Date.now() - at}`);
  assert.equal(stuck.webContents.listenerCount('destroyed'), 0);
  assert.ok(new LeftSaves().ms <= 2000);
});

test('묻기: 저장하지 못한 창이 있으면 failed, 듣고도 아직 저장하는 중이면 slow, 답이 없는 창은 기다려도 소용없어 saved', async () => {
  const how = async (...answers) => {
    const saves = new LeftSaves({ ms: 40 });
    const wins = answers.map(() => new Win());
    const asking = saves.ask(wins);
    answers.forEach((list, i) => { for (const left of list) reply(saves, wins[i], left); });
    return asking;
  };
  assert.deepEqual([await how(), await how([]), await how([null]), await how([null, 0]), await how([null, 2]), await how([null], [null, 1]), await how([null, 0], [null])],
    ['saved', 'saved', 'slow', 'saved', 'failed', 'failed', 'slow']);
});

test('묻기: 죽었거나 사라졌거나 아직 여는 창은 기다리지 않고, 묻는 사이 죽으면 거기서 끝난다', async () => {
  const saves = new LeftSaves({ ms: 60_000 });
  const gone = new Win(); gone.gone = true;
  const crashed = new Win({ isCrashed: () => true });
  const loading = new Win({ isLoadingMainFrame: () => true });
  await saves.ask([null, gone, crashed, loading, new Win({ send() { throw new Error('Object has been destroyed'); } })]);
  assert.deepEqual([gone, crashed, loading].map((w) => w.webContents.sent), [[], [], []]);
  for (const how of ['render-process-gone', 'destroyed']) {
    const w = new Win();
    const asking = saves.ask([w]);
    w.webContents.emit(how, {}, { reason: 'crashed' });
    await asking;
  }
});

/** 메인의 keepsDone 과 창 닫기(main.mjs 의 글을 그대로 떼어 돌려요). say: 확인 창의 답(0 창 닫기 · 1 취소) */
function mainSide({ left = false, say = 1, state = {}, ms = 5000 } = {}) {
  const window = new Win();
  const asked = [];
  const texts = [];
  const env = {
    window, contents: window.webContents, appWindows: () => [window], LeftSaves: class extends LeftSaves { constructor() { super({ ms }); } },
    handle: (_name, fn) => { env.leftSaved = fn; }, closingByApp: new WeakSet(), quitReady: false, quitDecided: false, devEnv: () => '', leftovers: () => ({ left }), hasLeftovers: (x) => x.left, closeWindowText: (what) => { texts.push(what); return { message: '', detail: '', buttons: [] }; },
    dialog: { showMessageBox: async () => { asked.push(1); return { response: say }; } }, ...state,
  };
  const made = new Function(...Object.keys(env), `${cut('const keepWork = new Set();', 'const saveScreen =')}\n${cut('  let closeAllowed = false;', '  // 창이 다시 앞에 오면')}\n${cut("handle('app:leftSaved'", '\n')}\nreturn { keepsDone, keepWork, leftSaves, answer: (left = 0) => leftSaves.answered(contents, contents.turn, left), decideQuit: () => { quitDecided = true; } };`)(...Object.values(env));
  return { window, asked, texts, sent: window.webContents.sent, leftSaved: (...args) => env.leftSaved({ sender: window.webContents }, ...args), ...made };
}

test('창 닫기: 창이 저장했다고 답한 다음에 닫히고, 기다리는 동안 또 닫아도 먼저 닫히지 않는다', async () => {
  const m = mainSide();
  m.window.close();
  m.window.close();
  await tick();
  assert.deepEqual([m.window.gone, m.sent], [false, ['app:saveLeft']]);
  m.answer();
  await tick();
  assert.deepEqual([m.window.gone, m.asked], [true, []]);
});

test('창 닫기: 답하지 않는 창도 정한 시간 뒤에는 닫힌다', async () => {
  const m = mainSide({ ms: 40 });
  m.window.close();
  await tick(200);
  assert.equal(m.window.gone, true);
});

test('창 닫기: 쓰던 글이 있어 물었을 때 [취소]면 창에 아무것도 시키지 않고, 닫기를 고르면 저장한 뒤 닫는다', async () => {
  const no = mainSide({ left: true, say: 1 });
  no.window.close();
  await tick();
  assert.deepEqual([no.window.gone, no.sent, no.asked.length], [false, [], 1]);
  no.window.close();
  await tick();
  assert.equal(no.asked.length, 2, '다시 닫으면 다시 물어요');
  const yes = mainSide({ left: true, say: 0 });
  yes.window.close();
  await tick();
  assert.deepEqual([yes.window.gone, yes.sent], [false, ['app:saveLeft']]);
  yes.answer();
  await tick();
  assert.equal(yes.window.gone, true);
});

test('창 닫기: 저장하지 못한 것이 남으면 닫지 않고(까닭은 그 칸에), 그래도 또 닫으면 묻는다. 고쳐서 저장되면 닫힌다', async () => {
  const m = mainSide({ say: 1 });
  m.window.close(); m.answer(1); await tick();
  assert.deepEqual([m.window.gone, m.asked.length], [false, 0]);
  m.window.close(); m.answer(1); await tick();
  assert.deepEqual([m.window.gone, m.asked.length, m.texts], [false, 1, [{ dialogs: 1 }]]);
  m.window.close(); m.answer(0); await tick();
  assert.deepEqual([m.window.gone, m.asked.length], [true, 1]);
});

test('창 닫기: 까닭을 보인 지 1분이 지났으면, 다음에 저장하지 못했을 때 바로 묻지 않고 까닭부터 다시 보인다', async () => {
  let now = 1_000_000;
  const m = mainSide({ state: { Date: { now: () => now } } });
  const fail = async () => { m.window.close(); m.answer(1); await tick(); return m.asked.length; };
  assert.equal(await fail(), 0);
  now += 61_000;
  assert.equal(await fail(), 0);
  now += 5_000;
  assert.equal(await fail(), 1);
  assert.equal(m.window.gone, false);
});

test('창 닫기: 저장이 아직 끝나지 않았으면 묻고, [창 닫기]를 고르면 저장하지 못해도 닫는다', async () => {
  const no = mainSide({ ms: 40, say: 1 });
  no.window.close(); no.answer(null); await tick(120);
  assert.deepEqual([no.window.gone, no.asked.length], [false, 1]);
  const yes = mainSide({ left: true, say: 0 });
  yes.window.close(); await tick();
  yes.answer(1); await tick();
  assert.deepEqual([yes.window.gone, yes.asked.length], [true, 1]);
});

test('창 닫기: 저장을 기다리는 사이 앱을 끄기로 했으면 저장하지 못해도 묻지 않고 닫는다', async () => {
  const m = mainSide();
  m.window.close();
  m.decideQuit();
  m.answer(1); await tick();
  assert.deepEqual([m.window.gone, m.asked.length], [true, 0]);
});

test('창 닫기: 앱을 끄는 중(이미 물어 저장함)이면 바로 닫힌다', async () => {
  for (const state of [{ quitReady: true }, { quitDecided: true }]) {
    const m = mainSide({ state });
    m.window.close();
    assert.deepEqual([m.window.gone, m.sent], [true, []]);
  }
});

test('끄기: 붙이던 파일과 창의 저장을 함께 기다린다. 끄기로 정한 뒤에만 부른다', async () => {
  const m = mainSide();
  const file = later();
  m.keepWork.add(file.promise);
  void file.promise.then(() => m.keepWork.delete(file.promise));
  const quit = seen(m.keepsDone());
  assert.deepEqual(m.sent, ['app:saveLeft']);
  file.done();
  await tick(120);
  assert.equal(quit.done, false, '창의 답을 기다려요');
  m.answer();
  await quit.promise;
  const flow = main.slice(main.indexOf("app.on('before-quit'"));
  assert.match(flow, /if \(!go && !quitDecided\) return reopen\.cancel\(\);[\s\S]*?quitDecided = true;[\s\S]*?keepsDone\(\)\]\)/);
});

// ---------- 창(preload): 저장을 시키고, 보내던 것까지 끝나면 답하기
function bridge(answers = {}) {
  const said = [];
  const heard = {};
  let room;
  const ipcRenderer = {
    on: (name, fn) => { heard[name] = fn; }, removeListener() {}, send() {}, sendSync: () => null,
    invoke: (name, ...args) => { if (name === 'app:leftSaved') said.push(args.at(-1)); return answers[name]?.(...args) ?? Promise.resolve({ ok: true }); },
  };
  new Function('require', 'process', read('electron/preload.cjs'))(() => ({ contextBridge: { exposeInMainWorld: (_n, o) => { room = o; } }, ipcRenderer, webUtils: {}, webFrame: {} }), { argv: [] });
  return { room, answers: () => said, answered: () => said.filter((x) => x !== null).length, ask: (turn) => heard['app:saveLeft']({}, turn) };
}

test('창: 적던 값을 저장하고 보내던 쓰기까지 끝나야 답한다. 읽기는 기다리지 않는다', async () => {
  const write = later();
  const read = later();
  const w = bridge({ api: (method) => (method === 'GET' ? read.promise : write.promise) });
  const fields = later();
  w.room.onSaveLeft(() => fields.promise);
  void w.room.api('GET', '/api/rooms');
  void w.room.api('PATCH', '/api/rooms/7', { title: '새 이름' }); // Enter 로 저장하자마자 ⌘Q
  w.ask();
  await tick();
  fields.done();
  await tick();
  assert.equal(w.answered(), 0);
  write.done({ ok: true });
  await tick(5);
  assert.equal(w.answered(), 1);
});

test('창: 저장에 실패해도 답한다', async () => {
  const w = bridge({ api: () => Promise.reject(new Error('끊김')) });
  w.room.onSaveLeft(async () => { await w.room.api('PATCH', '/x'); });
  w.ask();
  await tick(5);
  assert.deepEqual(w.answers(), [null, 1], '듣자마자 저장하는 중이라고, 끝나면 저장하지 못한 수를');
  const ok = bridge();
  ok.room.onSaveLeft(async () => 0);
  ok.ask();
  await tick(5);
  assert.deepEqual(ok.answers(), [null, 0]);
});

test('창 닫기: 2초를 넘긴 앞 물음의 늦은 답을 다음 물음의 답으로 쓰지 않는다', async (t) => {
  for (const [name, late] of [['늦게 저장됨', 0], ['늦게 실패함', 1]]) await t.test(name, async () => {
    const m = mainSide({ ms: 40, say: 1 });
    const w = bridge({ 'app:leftSaved': async (...args) => { m.leftSaved(...args); return { ok: true }; } });
    m.window.webContents.send = (_name, turn) => { void w.ask(turn); };
    const [first, second] = [later(), later()];
    const jobs = [first, second];
    w.room.onSaveLeft(() => jobs.shift().promise);
    m.window.close(); await tick(120); // 아직 저장하는 중 → 물음 → [취소]
    assert.deepEqual([m.window.gone, m.asked.length], [false, 1]);
    m.leftSaves.ms = 5000;
    m.window.close(); await tick(); // 그사이 더 적고 다시 닫음
    first.done(late); await tick(5);
    assert.deepEqual([m.window.gone, m.asked.length], [false, 1], '둘째 저장이 끝나지 않았어요');
    second.done(0); await tick(5);
    assert.deepEqual([m.window.gone, m.asked.length], [true, 1]);
  });
});

test('주 창과 뗀 창이 함께 거치는 곳에서 저장을 맡는다', () => {
  assert.match(read('src/main.jsx'), /^window\.room\.onSaveLeft\(saveAllLeft\);/m);
});

// ---------- 칸: 끄기 전에 한 번 저장하고, 그 뒤 화면이 사라져도 또 보내지 않기
const noop = () => {};
let failing = false; // 서버가 받지 않는 중
const give = (value) => { if (failing) throw Object.assign(new Error('끊김'), { code: 'offline' }); return value; };
const apiRoom = (sent, answer = async (body) => (body.name ? { bot: { name: body.name } } : {})) => ({ api: async (method, url, body) => { if (method === 'GET') return { members: [], rooms: [] }; sent.push([method, url, body]); give(); return answer(body); } });
const boss = { id: 1, name: '김하늘', email: 'boss@example.com', isAdmin: true, features: {} };
/** 설정 화면: 저장하면 앱처럼 새 설정을 다시 내려 줘요 */
function SettingsHost({ sent, prefs: first, ...props }) {
  const [prefs, setPrefs] = React.useState(first);
  const onPrefs = async (patch) => { sent.push(patch); if (failing) return false; const next = { ...prefs, ...patch, ...(patch.notifyKeywords ? { notifyKeywords: patch.notifyKeywords.split(', ') } : {}) }; setPrefs(next); return next; };
  return React.createElement(mods.Settings, { user: boss, serverUrl: 'https://room.example.com', org: null, rooms: [], onClose: noop, onUser: noop, onToast: noop, onLogout: noop, ...props, prefs, onPrefs });
}
const settings = (page, sent, initialTab, prefs) => page.open(SettingsHost, { sent, initialTab, prefs });
const limits = { perAskerPerHour: 5, totalPerHour: 20, concurrent: 2 };
const limitBox = (page, name) => page.all('.limit-input').map((x) => x.querySelector('input')).find((x) => x.getAttribute('aria-label') === ko(name));
const space = { id: 3, name: '가나다 팀', description: '', canManage: true, canStages: true, supportsSettingsPatch: true, memberCount: 1, org: '', defaultStages: [{ id: 'a', label: '첫 단계', roles: ['기획'] }, { id: 'b', label: '둘째' }] };
const svcBot = { id: 3, name: 'CI 지킴이', handle: 'ci-guard', whoCanAsk: 'me', askList: [], ownerId: 1, state: 'on', thisMac: true, rev: 4, photoV: 0, places: [], settings: { purpose: '', platform: 'claude', model: 'm1', effort: 'low' } };
/** 봇 설정: 저장한 답을 앱처럼 바로 다시 내려 줘요 */
function BotHost(props) {
  const [bot, setBot] = React.useState(svcBot);
  return React.createElement(mods.BotSettings, { ...props, bot, svc: { triggers: { 3: [] }, reloadBot: async () => {}, loadBot: async () => {}, setBot } });
}

/** 칸마다: 그리고 적기(put) → 보낸 것(want). sent 에 보낸 것이 차례로 쌓여요 */
const FIELDS = {
  '내 역할': { room: apiRoom, want: [['POST', '/api/rooms/7/join', { role: '보안 담당', ai: 'claude' }]], put: async (page) => {
    await page.open(mods.MyRoleRow, { room: { id: 7, archived: false }, me: { userId: 5, role: '기획', ai: 'claude' }, onToast: noop });
    await page.press(ko('room.info.myRole'));
    await page.press(ko('room.dlg.typeOwn'));
    await page.type(page.all('input')[0], '보안 담당');
  } },
  '채널 이름': { room: apiRoom, want: [['PATCH', '/api/rooms/7', { title: '배포 점검' }]], put: async (page) => {
    const room = { id: 7, title: '배포 준비', kind: 'discussion', visibility: 'private' };
    await page.open(mods.RoomHeader, { snap: { room, me: { userId: 1 }, members: [], messages: [] }, user: { id: 1 }, info: room, online: new Set(), onPanel: noop, onRoomAction: noop, onToast: noop });
    await page.press(ko('chat.room.more'));
    await page.press(ko('chat.room.rename'));
    await page.type('.room-title-input', '배포 점검');
  } },
  '판정 초안의 메모': { room: (sent) => ({ aiTaskEdit: async (...a) => { sent.push(a); give(); } }), want: [[7, 'd1', { decisionNote: '금요일까지' }]], put: async (page) => {
    await page.open(mods.Draft, { m: { id: 3, roomId: 7, meta: {} }, ctx: {}, draft: { id: 'd1', result: { outcome: 'approve', decisionNote: '그대로 진행' }, rounds: [] }, kind: 'decision', busy: false, setBusy: noop, onSent: noop });
    await page.type('.decision-ai-note', '금요일까지');
  } },
  '내 AI 대화 이름': { room: (sent) => ({ aiRenameSession: async (...a) => { sent.push(a); return give({ name: a[2] }); } }), want: [[7, 'claude', '배포 이야기']], put: async (page) => {
    await page.open(mods.SessionBar, { roomId: 7, ai: 'claude', session: { has: true, name: '앞 대화' }, onSaved: noop, onToast: noop, onDone: noop });
    await page.type('.ai-session-input', '배포 이야기');
  } },
  '작업 이름': { gone: true, want: [['새 이름', { blur: true }]], put: async (page, sent) => {
    await page.open(mods.RenameInput, { initial: '앞 작업', onSave: async (...a) => { sent.push(a); return !failing; }, onCancel: noop });
    await page.type('.ai-session-input', '새 이름');
  } },
  '강조색': { want: [{ accent: 'custom', custom: '#ee00bb' }], put: async (page, sent) => {
    await page.open(mods.AccentPicker, { value: 'custom', custom: '#8a5a2b', onChange: async (p) => { sent.push(p); return !failing; } });
    await page.type(page.all('input').find((x) => x.getAttribute('type') !== 'color' && x.type !== 'color'), 'e0b');
  } },
  '알림 키워드': { want: [{ notifyKeywords: '배포, 장애' }], put: async (page, sent) => {
    await settings(page, sent, 'notify', { notifyKeywords: ['배포'] });
    await page.type('.set-chipin', '장애');
  } },
  '내리는 한도': { gone: true, want: [{ limits: { ...limits, totalPerHour: 10 } }], put: async (page, sent) => {
    await settings(page, sent, 'rules', { limits });
    await page.type(limitBox(page, 'settings.rules.limitTotal'), '10');
  } },
  '봇 이름과 하는 일': { room: (sent) => ({ ...apiRoom(sent), svcBotSaveSettings: async (id, s, rev) => { sent.push([id, s.purpose, rev]); return give({ settings: s, rev: rev + 1 }); } }), want: [['PATCH', '/api/svc-bots/3', { name: '배포 지킴이' }], [3, '배포를 봐요', 4]], put: async (page) => {
    await page.open(BotHost, { roomTitle: () => '', onToast: noop, onOpenRoom: noop });
    await page.type(page.all('input').find((x) => x.getAttribute('aria-label') === ko('bots.dlg.name') || page.propsOf(x).value === svcBot.name), '배포 지킴이');
    await page.type('textarea', '배포를 봐요');
  } },
};
for (const [name, { room = () => ({}), want, put }] of Object.entries(FIELDS)) {
  test(`끄기 전 저장 — ${name}: 적던 채로 한 번 보내고, 그 뒤 화면이 사라져도 또 보내지 않는다`, async (t) => {
    const sent = [];
    const page = await mac(t, mods, { room: room(sent) });
    await put(page, sent);
    assert.deepEqual(sent, [], '적는 동안에는 보내지 않아요');
    await page.run(mods.saveAllLeft);
    assert.deepEqual(sent, want);
    await page.run(mods.saveAllLeft);
    await page.draw(null);
    assert.deepEqual(sent, want);
  });
}

/** 창을 닫을 때처럼 저장하게 하고 저장하지 못한 칸 수를 받아요 */
const saveNow = async (page) => { let left; await page.run(async () => { left = await mods.saveAllLeft(); }); return left; };
for (const [name, { room = () => ({}), want, put, gone = false }] of Object.entries(FIELDS)) {
  test(`저장하지 못함 — ${name}: 저장하지 못했다고 돌려주고, ${gone ? '적던 칸은 앱 안에서처럼 닫혀요' : '적던 글은 남아 다음에 다시 보내요'}`, async (t) => {
    t.after(() => { failing = false; });
    const sent = [];
    const page = await mac(t, mods, { room: room(sent) });
    await put(page, sent);
    failing = true;
    assert.equal(await saveNow(page), 1);
    assert.ok(sent.length >= want.length);
    failing = false;
    sent.length = 0;
    assert.equal(await saveNow(page), 0);
    assert.deepEqual(sent, gone ? [] : want);
  });
}

test('저장하지 못함 — 내 역할: Enter 로 저장하는 중에 창을 닫아도 그 저장의 결과를 기다려 센다', async (t) => {
  const answer = later();
  const page = await mac(t, mods, { room: { api: async () => { await answer.promise; throw Object.assign(new Error('끊김'), { code: 'offline' }); } } });
  await page.open(mods.MyRoleRow, { room: { id: 7, archived: false }, me: { userId: 5, role: '기획', ai: 'claude' }, onToast: noop });
  await page.press(ko('room.info.myRole'));
  await page.press(ko('room.dlg.typeOwn'));
  await page.type(page.all('input')[0], '보안 담당');
  await page.run(() => { page.propsOf(page.all('input')[0]).onKeyDown({ key: 'Enter', nativeEvent: {}, preventDefault: noop, stopPropagation: noop, currentTarget: { blur: noop } }); });
  const left = mods.saveAllLeft();
  await page.run(() => answer.done());
  assert.equal(await left, 1);
});

test('저장하지 못함: 워크스페이스 설정과 쓸 수 없는 봇 이름·한도도 센다', async (t) => {
  t.after(() => { failing = false; });
  await t.test('워크스페이스: 다른 관리자가 먼저 고친 칸은 남아요', async (t) => {
    const w = await spaceWindow(t, async ({ expected, ...body }) => { if (expected.name === space.name) throw Object.assign(new Error('먼저 바뀜'), { code: 'space_settings_changed', detail: { space: { ...space, name: '동료의 이름' }, saved: [] } }); return { space: { ...space, name: '동료의 이름', ...body } }; });
    await w.page.type('#space-edit-name', '새 이름');
    await w.page.type('#space-edit-desc', '새 설명');
    assert.equal(await saveNow(w.page), 1);
    assert.deepEqual(w.sent.at(-1)[2], { description: '새 설명', expected: { description: '' } }, '보낼 수 있는 칸은 보내요');
    assert.equal(w.saving(), 0, '다음에 닫을 때는 물어요');
  });
  await t.test('부르는 이름', async (t) => {
    const sent = [];
    const page = await mac(t, mods, { room: apiRoom(sent) });
    await page.open(BotHost, { roomTitle: () => '', onToast: noop, onOpenRoom: noop });
    await page.press(ko('bots.autos.more'));
    await page.type(page.all('input').find((x) => page.propsOf(x).value === svcBot.handle), '한글');
    assert.equal(await saveNow(page), 1);
    assert.deepEqual([sent, page.all('.svc-new-err').length], [[], 1], '까닭이 그 칸에 보여요');
  });
  await t.test('범위를 벗어난 한도', async (t) => {
    const page = await mac(t, mods);
    await settings(page, [], 'rules', { limits });
    await page.type(limitBox(page, 'settings.rules.limitTotal'), '0');
    assert.equal(await saveNow(page), 1);
    assert.equal(page.all('.set-err').length, 1);
  });
});

async function spaceWindow(t, answer = async ({ expected, ...body }) => ({ space: { ...space, ...body } })) {
  const sent = [];
  const page = await mac(t, mods, { room: apiRoom(sent, answer) });
  await page.open(mods.Space, { space, user: { id: 1, email: 'a@b.c' }, online: new Set(), onClose: noop, onToast: noop, onChanged: noop });
  return { page, sent, saving: () => page.all('[data-autosave]').length };
}

test('끄기 전 저장 — 워크스페이스 설정: 이름과 메뉴에 적던 담당 역할을 함께 한 번 보낸다', async (t) => {
  const w = await spaceWindow(t);
  await w.page.type('#space-edit-name', '새 이름');
  await w.page.press(ko('presets.editor.fix'));
  await w.page.on(w.page.all('.stage-roles-btn')[0], 'onClick');
  await w.page.type(w.page.all('.roles-input')[0].querySelector('input'), '디자이너');
  await w.page.run(mods.saveAllLeft);
  await w.page.draw(null);
  assert.equal(w.sent.length, 1);
  assert.equal(w.sent[0][2].name, '새 이름');
  assert.deepEqual(w.sent[0][2].defaultStages.map((s) => s.roles || []), [['기획', '디자이너'], []]);
});

test('끄기 전 저장: 저장이 끝날 때까지 기다리고, 실패해도 끝나며, 칸은 그대로 쓸 수 있다', async (t) => {
  await t.test('끝날 때까지', async (t) => {
    const save = later();
    const w = await spaceWindow(t, () => save.promise);
    await w.page.type('#space-edit-name', '새 이름');
    const asked = seen(mods.saveAllLeft());
    await w.page.settle();
    assert.deepEqual([w.sent.length, asked.done], [1, false]);
    await w.page.run(() => save.done({}));
    assert.equal(asked.done, true);
  });
  await t.test('실패', async (t) => {
    let fail = true;
    const w = await spaceWindow(t, async () => { if (fail) throw Object.assign(new Error('끊김'), { code: 'offline' }); return {}; });
    await w.page.type('#space-edit-name', '새 이름');
    await w.page.run(mods.saveAllLeft);
    assert.equal(w.sent.length, 1);
    fail = false;
    await w.page.type('#space-edit-name', '다른 이름'); // 꺼지지 않고 남았다면 이어서 고쳐요
    await w.page.draw(null);
    assert.deepEqual(w.sent.map(([, , b]) => b.name), ['새 이름', '다른 이름']);
  });
});

test('끄기 전 저장: 저장할 수 없는 값과, 확인 창이 필요한 올리는 한도는 보내지 않는다', async (t) => {
  await t.test('빈 이름', async (t) => {
    const w = await spaceWindow(t);
    await w.page.type('#space-edit-name', '  ');
    await w.page.run(mods.saveAllLeft);
    assert.deepEqual(w.sent, []);
    await w.page.type('#space-edit-desc', '새 설명'); // 함께 고친 설명은 보내요
    await w.page.run(mods.saveAllLeft);
    assert.deepEqual(w.sent.map(([, , body]) => body), [{ description: '새 설명', expected: { description: '' } }]);
  });
  for (const [name, text] of [['settings.rules.limitAsker', '30'], ['settings.rules.limitTotal', '30'], ['settings.rules.limitConcurrent', '4'], ['settings.rules.limitTotal', '5000']]) await t.test(`${ko(name)} ${text}`, async (t) => {
    const sent = [];
    const page = await mac(t, mods);
    await settings(page, sent, 'rules', { limits });
    await page.type(limitBox(page, name), text);
    await page.run(mods.saveAllLeft);
    assert.deepEqual(sent, []);
  });
});

test('고치는 대로 저장하는 창: 저장할 수 있는 동안만 "저장되는 창"으로 표시한다(창을 닫을 때 쓰던 글이 사라진다고 묻지 않게)', async (t) => {
  const w = await spaceWindow(t);
  assert.equal(w.saving(), 1);
  await w.page.type('#space-edit-name', '새 이름');
  assert.equal(w.saving(), 1);
  await w.page.type('#space-edit-name', ' ');
  assert.equal(w.saving(), 0, '빈 이름은 저장하지 못해 물어야 해요');
});

test('설정 창의 키워드 칸은 고치는 대로 저장된다고 표시해 묻지 않는다', async (t) => {
  const page = await mac(t, mods);
  await settings(page, [], 'notify', { notifyKeywords: [] });
  assert.equal(page.all('.set-chipin')[0].getAttribute('data-autosave'), '');
});

test('설정 창의 한도 칸: 내리는 한도는 저장된다고 표시하고, 확인이 필요한 올리는 한도와 벗어난 값은 표시하지 않아 물어요', async (t) => {
  const page = await mac(t, mods);
  await settings(page, [], 'rules', { limits });
  const box = () => limitBox(page, 'settings.rules.limitTotal');
  for (const [text, saves] of [['10', true], ['30', false], ['0', true]]) {
    await page.type(box(), text);
    assert.equal(!!box().closest('[data-autosave]'), saves, text);
  }
  await page.on(box(), 'onBlur');
  assert.equal(!!box().closest('[data-autosave]'), false, '벗어난 값이라 저장하지 못해요');
});

test('봇의 추론 강도 막대: 끈 뒤 저장하기 전에 떠나거나 꺼져도 고른 값을 한 번 저장한다', async (t) => {
  const info = { models: [{ id: 'm1', name: 'M1', efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' }], efforts: ['low', 'medium', 'high'] };
  for (const [what, end] of [['꺼짐', (page) => page.run(mods.saveAllLeft)], ['떠남', (page) => page.draw(null)]]) await t.test(what, async (t) => {
    const saved = [];
    const page = await mac(t, mods, { room: { checkAi: async () => ({ claude: { connected: true, available: true, login: 'ok' } }), aiInfo: async () => info } });
    await page.open(mods.PlatformModelChip, { bot: svcBot, save: async (p) => { saved.push(p); return true; } });
    await page.on(page.all('button')[0], 'onClick');
    const bar = page.all('input').find((x) => x.type === 'range' || x.getAttribute('type') === 'range');
    assert.ok(bar, page.text());
    await page.type(bar, '2');
    assert.deepEqual(saved, []);
    await end(page);
    await page.draw(null);
    await tick(500);
    assert.deepEqual(saved, [{ effort: 'high' }]);
  });
});

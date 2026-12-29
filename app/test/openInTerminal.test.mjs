// [터미널로 열기]: 화면에서 누른 것이 메인의 확인(terminal:open)을 지나 그 에이전트의 CLI 와 폴더까지 이어지는지. CLI 는 가짜 경로이고 아무것도 켜지 않아요.
// 나눈 빈 칸의 글쇠와 최근 작업도 같은 화면에서 눌러 봐요.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import React from 'react';
import { loadMac, mac } from './support/macScreen.mjs';
import { terminalAsk, terminalLaunch } from '../electron/terminal.mjs';
import { platformCommands } from '../electron/agentPlatforms.mjs';
import { quickStartFolder } from '../src/lib/homeAi.js';
import { t as tr } from '../core/i18n/index.mjs';

globalThis.React = React; // TerminalWorkspace 는 React 를 따로 불러오지 않아요(앱은 빌드가 넣어 줌)

const mods = await loadMac({ Workspace: 'src/components/TerminalWorkspace.jsx', TerminalContext: 'src/components/TerminalWorkspace.jsx#TerminalContext', focusDeskInput: 'src/components/TerminalWorkspace.jsx#focusDeskInput', SessionDesk: 'src/components/SessionDesk.jsx', sessionDesk: 'src/lib/sessionDesk.js#sessionDesk', initialDesk: 'src/lib/sessionDesk.js#initialDesk' });
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const cut = (src, from, to) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)) + to.length);
const main = read('../electron/main.mjs');
const home = read('../src/components/Home.jsx');
const W = realpathSync(mkdtempSync(join(tmpdir(), 'open-terminal-')));
after(() => rmSync(W, { recursive: true, force: true }));
const [HOME_DIR, SHOP, PICKED] = ['home', 'shop', 'picked'].map((x) => { mkdirSync(join(W, x)); return join(W, x); });

/** 메인의 terminal:open 을 실행 직전(launch 를 정한 곳)까지 그대로 돌려요 */
function mainOpen({ connected = ['claude', 'codex', 'amp'], bins = { claude: '/bin/fake-a', codex: '/bin/fake-b', amp: '/bin/fake-c' }, recent = [SHOP], base = HOME_DIR, pick = '' } = {}) {
  const body = [
    cut(main, 'function homeSessionFolder(', '\n}\n'),
    cut(main, 'async function terminalTarget(', '\n}\n'),
    `${cut(main, "handle('terminal:open'", '  if (!target) return { cancelled: true };')}\n return target; });`,
  ].join('\n');
  let open;
  const deps = {
    handle: (_name, fn) => { open = fn; }, needUser() {}, windowInput: { get: () => Date.now() }, INPUT_WINDOW_MS: 5000, orchestrator: { epoch: 1, me: {} }, terminalGeneration: 1, terminalWindowGeneration: new Map(),
    terminalAsk, terminalLaunch, localAgentAllowed: (ai) => connected.includes(ai), localError: (m) => new Error(m), t: tr, terminalOwner() {}, BrowserWindow: { fromWebContents: () => null },
    defaultWorkFolderNow: () => base, store: { scopedPrefs: () => ({}) }, soloStore: { recentFolders: () => recent, markFolderOk() {} }, pickedFolders: () => new Set(),
    devEnv: () => pick, dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) }, locate: async (ai) => bins[ai] || '', platformCommands, locateMany: async (names) => new Map(names.map((n) => [n, bins[n] || ''])),
  };
  new Function(...Object.keys(deps), body)(...Object.values(deps));
  return async (input) => {
    const got = await open({ sender: { isDestroyed: () => false } }, input);
    return got.launch ? { id: `t-${input.mode}`, label: got.launch.label, mode: input.mode, launch: got.launch } : { cancelled: true };
  };
}

/** Home 의 startTerminal 을 떼어 와 진짜 작업 공간의 openAgent 에 이어요 */
const terminalStart = (desk, folders) => new Function('platformRequest', 'narrow', 'setListOpen', 'desk', 'focusDeskInput', 'quickStartFolder', 'memo', 'data', 'window', `return ${cut(home, home.includes('async function startTerminal(') ? 'async function startTerminal(' : 'function startTerminal(', '\n  }\n')}`)(
  { current: 0 }, false, () => {}, desk, mods.focusDeskInput, quickStartFolder, { list: { folders } }, null, globalThis.window);

const rows = [
  { key: 'claude:1', ai: 'claude', id: '1', name: '표 다듬기', cwd: SHOP, at: 5 },
  { key: 'claude:2', ai: 'claude', id: '2', name: '옛 채널 작업', cwd: SHOP, at: 4, channel: { roomId: 3, title: '운영' } },
  { key: 'codex:3', ai: 'codex', id: '3', name: '폴더 모르는 작업', at: 3 },
  { key: 'codex:4', ai: 'codex', id: '4', name: '보관한 작업', cwd: SHOP, at: 2, archived: true },
];

async function workspace(t, { agents = ['claude'], locale = 'ko', folders = [SHOP], ...at } = {}) {
  const open = mainOpen({ recent: folders, ...at });
  const base = 'base' in at ? at.base : HOME_DIR;
  const sent = [];
  const toasts = [];
  const opened = [];
  const v = await mac(t, mods, { locale, room: {
    defaultWorkFolder: async () => base,
    terminalOpen: async (input) => { sent.push(input); const tab = await open(input); if (tab.launch) opened.push(tab.launch); return { cancelled: true }; }, // 터미널 화면(xterm)은 그리지 않아요
  } });
  globalThis.ResizeObserver = class { constructor(fn) { this.fn = fn; } observe(el) { this.fn([{ target: el, contentBoxSize: [{ inlineSize: 1400, blockSize: 900 }] }]); } unobserve() {} disconnect() {} };
  const seen = {};
  const Desk = () => {
    seen.desk = React.useContext(mods.TerminalContext);
    seen.start = terminalStart(seen.desk, folders);
    return React.createElement(mods.SessionDesk, { rows, activity: new Map(), agents, listOpen: true, onShowList() {}, onNewChat() {}, onNewTerminal: (ai) => seen.start(ai), renderChat: () => null });
  };
  const nothing = () => {};
  const toast = (m) => toasts.push(m);
  const App = () => {
    const [state, dispatch] = React.useReducer(mods.sessionDesk, null, mods.initialDesk);
    seen.dispatch = dispatch;
    return React.createElement(mods.Workspace, { state, dispatch, visible: true, onHome: nothing, onToast: toast, onNextRequest: nothing, onNextUnread: nothing }, React.createElement(Desk));
  };
  await v.open(App, {});
  const frame = () => v.run(() => new Promise((r) => setTimeout(r, 20)));
  return { ...v, sent, toasts, opened, seen, frame, split: async () => { await v.run(() => { seen.dispatch({ type: 'split', direction: 'columns' }); mods.focusDeskInput(); }); await frame(); } };
}

for (const [ai, bin] of [['claude', '/bin/fake-a'], ['codex', '/bin/fake-b']]) {
  test(`나눈 빈 칸의 [터미널로 열기]: ${ai} 가 메인의 확인을 지나 기본 작업 폴더에서 열려요`, async (t) => {
    const v = await workspace(t, { agents: [ai] });
    await v.split();
    await v.on(v.all('.desk-pick-row').find((b) => b.textContent.startsWith(tr('solo.ui.termMode'))), 'onClick');
    await v.frame();
    assert.deepEqual(v.toasts, []);
    assert.equal(v.opened.length, 1);
    assert.equal(v.opened[0].cwd, HOME_DIR);
    assert.ok(JSON.stringify(v.opened[0]).includes(bin), JSON.stringify(v.opened[0]));
  });
}

for (const [name, where, at, folder] of [
  ['고른 폴더 그대로', { selectedFolder: SHOP }, {}, SHOP],
  ['고르지 않았고 기본 작업 폴더도 없으면 새 작업처럼 최근 폴더에서', {}, { base: '' }, SHOP],
  ['최근 폴더도 없으면 폴더 고르기 창에서 고른 폴더', {}, { base: '', folders: [], pick: PICKED }, PICKED],
]) {
  test(`시작 화면의 [터미널로 열기]: ${name}`, async (t) => {
    const v = await workspace(t, at);
    await v.run(() => v.seen.start('codex', where));
    assert.deepEqual([v.opened.at(-1)?.cwd, v.toasts], [folder, []]);
  });
}

test('터미널로만 쓰는 에이전트는 예전처럼 열려요', async (t) => {
  const v = await workspace(t);
  await v.run(() => v.seen.start('amp', { selectedFolder: SHOP }));
  assert.deepEqual([v.sent[0].mode, v.sent[0].agent, v.opened[0]?.cwd, v.toasts], ['agent', 'amp', SHOP, []]);
});

for (const [name, at, why] of [
  ['연결하지 않은 에이전트', { connected: [] }, 'main.app.connectAgentFirstThen2'],
  ['허락하지 않은 폴더', { folder: '/etc' }, 'main.app.folderCantUsedSelect'],
  ['CLI 가 없는 Mac', { bins: {}, only: ['claude', 'codex'] }, 'main.terminal.couldntFindOfficialCli'],
]) {
  test(`열 수 없으면 까닭을 알려요: ${name}`, async (t) => {
    const v = await workspace(t, at);
    const list = at.only || ['claude', 'codex', 'amp'];
    for (const ai of list) await v.run(() => v.seen.desk.openAgent(ai, at.folder ?? ''));
    assert.deepEqual([v.opened, v.toasts], [[], list.map(() => tr(why))]);
  });
}

test('메인은 아는 방식과 연결한 에이전트만 받아요', () => {
  const yes = () => true;
  assert.deepEqual(terminalAsk({ mode: 'claude', folder: '' }, yes), { agent: 'claude', folder: '' });
  assert.deepEqual(terminalAsk({ mode: 'agent', agent: 'amp', folder: 3 }, yes), { agent: 'amp' });
  assert.deepEqual(terminalAsk({ mode: 'shell', folder: '/etc', agent: 'claude' }, yes), {}, '셸과 이어 열기는 폴더를 받지 않아요');
  for (const bad of [null, {}, { mode: 'rm' }]) assert.throws(() => terminalAsk(bad, yes), { message: tr('main.app.selectHowRunTerminal') });
  for (const bad of [{ mode: 'agent', agent: 'claude' }, { mode: 'agent', agent: 'nope' }]) assert.throws(() => terminalAsk(bad, yes), { message: tr('main.app.connectAgentFirstThen2') });
});

test('⌘D 로 나눈 직후: 빈 칸의 첫 줄에 초점이 있어 ↑↓ 가 바로 들어요', async (t) => {
  const v = await workspace(t);
  await v.split();
  const pane = v.all('.desk-empty[data-current="true"]')[0]; // 방금 나눈 칸
  const box = pane.querySelector('.desk-pick');
  const lines = box.querySelectorAll('.desk-pick-row');
  const at = () => lines.indexOf(v.doc.activeElement);
  assert.ok(lines.length >= 4);
  assert.equal(at(), 0);
  await v.on(box, 'onKeyDown', { key: 'ArrowDown' });
  assert.equal(at(), 1);
  await v.on(box, 'onKeyDown', { key: 'ArrowUp' });
  assert.equal(at(), 0);
});

test('빈 칸의 최근 작업에는 시작 화면처럼 채널에 묶인 작업·폴더를 모르는 작업·보관한 작업이 없어요', async (t) => {
  const v = await workspace(t);
  await v.split();
  assert.ok(v.all('.desk-pick-row')[0].textContent.startsWith('표 다듬기'));
  for (const name of ['옛 채널 작업', '폴더 모르는 작업', '보관한 작업']) assert.ok(!v.text().includes(name), name);
});

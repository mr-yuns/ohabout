// 에이전트 화면에서 읽지 못한 것을 "없음"으로 보이지 않아요(MA5c-03·06·08·16·25): 메인의 읽기(git·지침 파일·커넥터)와 화면(작업 정보·/mcp·/memory·/review·변경 사항·사용 한도).
// 화면은 작은 문서 흉내 위에 실제로 그려요(창 없이).
import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { miniDom } from './support/miniDom.mjs';
import { gitError, gitInfo, gitRefs } from '../electron/gitInfo.mjs';
import { memoryList } from '../electron/memoryFiles.mjs';
import { createRemoteLimits } from '../electron/remoteLimits.mjs';
import { cleanLimits, limitTitle, staleLimits } from '../core/aiLimits.mjs';
import { setLocale } from '../core/i18n/index.mjs';
import { turnInFolder } from '../src/lib/review.js';
import { reviewDirName, reviewListIn } from '../electron/gitReview.mjs';

const app = new URL('../', import.meta.url).pathname;
const read = (p) => fs.readFileSync(path.join(app, p), 'utf8');
const dir = fs.mkdtempSync(path.join(app, 'test', '.tmp-agent-read-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const channels = []; // React act 가 여는 MessageChannel 을 모아 마지막에 닫아요(homeReview.test.mjs 와 같음)
globalThis.MessageChannel = class extends globalThis.MessageChannel { constructor() { super(); channels.push(this); } };
after(() => { for (const { port1, port2 } of channels) { port1.close(); port2.close(); } });
const out = path.join(dir, 'b.mjs');
await build({
  stdin: {
    contents: `
export { default as React, act } from 'react'; export { createRoot } from 'react-dom/client';
export { default as SessionInfo } from './src/components/SessionInfo.jsx';
export { default as McpList, useMcpRows } from './src/components/McpList.jsx';
export { AiInfoPanel } from './src/components/AiChat.jsx';
export { default as ReviewPane } from './src/components/ReviewPane.jsx';
export { LimitList, UsagePill, refreshAgentLimits } from './src/components/AgentLimits.jsx';`, resolveDir: app, loader: 'jsx',
  },
  outfile: out, bundle: true, format: 'esm', platform: 'node', jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'text', '.png': 'dataurl', '.md': 'text' },
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
const dom = miniDom();
dom.doc.contains = (el) => !!el;
const make = dom.doc.createElement;
dom.doc.createElement = (tag) => Object.assign(make(tag), { value: '', setSelectionRange() {}, scrollIntoView() {}, getClientRects: () => [], getBoundingClientRect: () => ({ left: 0, top: 0, width: 10, height: 10 }), animate: () => ({ cancel() {}, finished: Promise.resolve() }) });
const nothing = class { observe() {} disconnect() {} unobserve() {} };
const kept = new Map();
const localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: (k) => { kept.delete(k); } };
Object.assign(dom.view, {
  setTimeout, clearTimeout, requestAnimationFrame: (f) => setTimeout(f, 0), cancelAnimationFrame: clearTimeout, dispatchEvent() {}, localStorage,
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), innerWidth: 1280, innerHeight: 800, location: { href: 'http://localhost/' }, navigator: {},
});
dom.view.window = dom.view;
for (const [k, v] of Object.entries({
  window: dom.view, document: dom.doc, localStorage, IS_REACT_ACT_ENVIRONMENT: true, requestAnimationFrame: dom.view.requestAnimationFrame, cancelAnimationFrame: clearTimeout,
  getComputedStyle: () => ({ getPropertyValue: () => '', overflowY: '' }), ResizeObserver: nothing, MutationObserver: nothing, HTMLElement: class {}, Element: class {}, Node: class {},
})) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
const { React, act, createRoot, ...ui } = await import(pathToFileURL(out).href);
const h = React.createElement;
const props = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps$'))];
const all = (sel) => [...dom.doc.body.querySelectorAll(sel)];
const text = () => dom.doc.body.textContent;
const wait = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const shown = new Set();
async function mount(el) {
  const root = createRoot(dom.container());
  const end = () => (shown.delete(end) ? act(async () => root.unmount()) : undefined);
  shown.add(end);
  await act(async () => root.render(el));
  await wait();
  return { draw: (next) => act(async () => root.render(next)), end };
}
afterEach(async () => { for (const end of [...shown]) await end(); });
dom.view.room = new Proxy({}, { get: (o, k) => (k in o ? o[k] : String(k).startsWith('on') ? () => () => {} : async () => []) });
const fails = () => all('.fail-row');
const press = async (el) => { await act(async () => { await props(el).onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: el }); }); await wait(); };
const boom = (message = 'timeout', more = {}) => Object.assign(new Error(message), { code: 'error' }, more);

test('git 읽기: 저장소가 아니면 null, 시간 초과·강제 종료·출력 넘침은 던져요(없음과 실패는 다름)', async () => {
  assert.equal(gitError(null), null);
  assert.equal(gitError(Object.assign(new Error('x'), { code: 128 })), null, '저장소가 아님·커밋이 없음');
  assert.ok(gitError(Object.assign(new Error('x'), { killed: true, signal: 'SIGTERM' })));
  assert.ok(gitError(Object.assign(new Error('x'), { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' })));
  const late = async (_d, args) => { if (args[0] === 'rev-parse') return args[1] === '--is-inside-work-tree' ? 'true\n' : 'main\n'; if (args[0] === 'config') return ''; throw gitError(Object.assign(new Error('x'), { killed: true })); };
  await assert.rejects(gitInfo('/w', { run: late }));
  await assert.rejects(gitRefs('/w', { run: late }));
});

test('git 읽기: 새 파일이 너무 많아 출력이 넘치면 폴더째 세어 한 번 더 읽어요', async () => {
  const seen = [];
  const run = async (_d, args) => {
    if (args[0] === 'rev-parse') return args[1] === '--is-inside-work-tree' ? 'true\n' : 'main\n';
    if (args[0] === 'config' || args[0] === 'diff') return '';
    seen.push(args.find((a) => a.startsWith('--untracked-files')));
    if (seen.length === 1) throw gitError(Object.assign(new Error('x'), { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' }));
    return '?? big/\0';
  };
  const r = await gitInfo('/w', { run });
  assert.deepEqual(seen, ['--untracked-files=all', '--untracked-files=normal']);
  assert.deepEqual(r.files.map((f) => f.path), ['big/']);
});

test('지침 파일: 바로 가기나 읽을 수 없는 것은 "없음"이 아니에요', () => {
  const w = fs.mkdtempSync(path.join(os.tmpdir(), 'ohabout-mem-'));
  try {
    fs.writeFileSync(path.join(w, 'real.md'), 'x');
    fs.symlinkSync(path.join(w, 'real.md'), path.join(w, 'AGENTS.md'));
    const [link, none] = memoryList('codex', w, { home: w, env: {} });
    assert.deepEqual([link.exists, link.blocked], [false, true]);
    assert.deepEqual([none.exists, none.blocked], [false, undefined]);
  } finally { fs.rmSync(w, { recursive: true, force: true }); }
});

test('메인: 읽기 실패를 null·빈 목록으로 바꾸지 않고, 우리가 아는 까닭(보내기 전 작업 등)은 그 글로 알려요', () => {
  const main = read('electron/main.mjs');
  for (const ch of ['ai:gitRefs', 'solo:gitRefs', 'solo:mcp', 'solo:context', 'solo:memory', 'solo:gitInfo']) {
    const body = main.slice(main.indexOf(`handle('${ch}'`)).split('\n});')[0];
    assert.doesNotMatch(body, /catch\(\(\) => (null|\[\])\)/, ch);
  }
  assert.ok(read('electron/ai/codex.mjs').includes("if (action === 'list') throw e; return null;"), 'Codex 목록을 못 읽으면 빈 목록이 아니라 오류');
});

const infoApi = (own = {}) => ({ key: 'solo:claude:x', folder: {}, gitInfo: async () => [], mcp: async () => [], reviewList: async () => ({}), ...own });
const info = (api, more = {}) => h(ui.SessionInfo, { api, ai: 'claude', model: 'opus', cwd: '/Users/me/work/shop', entries: [], live: null, working: false, onToast() {}, ...more });

test('작업 정보: 커넥터를 읽지 못하면 "없어요" 대신 실패 한 줄, 누르면 다시 읽어요', async () => {
  let n = 0;
  const api = infoApi({ mcp: async () => { n += 1; if (n === 1) throw boom(); return [{ id: 'a', name: 'github', enabled: true, canToggle: true }]; } });
  await mount(info(api));
  assert.doesNotMatch(text(), /연결된 커넥터가 없어요/);
  assert.equal(fails().length, 1);
  assert.match(fails()[0].textContent, /불러오지 못했어요/);
  assert.doesNotMatch(text(), /timeout/, '시스템 오류 글은 보이지 않음');
  await press(fails()[0]);
  assert.match(text(), /github/);
  assert.equal(fails().length, 0);
});

test('작업 정보: 아직 여기서 보낸 적 없는 작업은 커넥터 묶음을 두지 않아요(몰라서 "없어요"라고 하지 않음)', async () => {
  await mount(info(infoApi({ mcp: async () => { throw boom('이 작업에서 한 번 보낸 뒤에 열 수 있어요.', { code: 'unconfirmed', local: true }); } })));
  assert.doesNotMatch(text(), /커넥터/);
  assert.equal(fails().length, 0);
});

test('작업 정보: git 을 읽지 못하면 바뀐 파일 자리에 실패 한 줄, 폴더 이름은 그대로', async () => {
  let n = 0;
  const git = { branch: 'main', added: 1, removed: 0, more: 0, files: [{ path: 'a.txt', added: 1, removed: 0 }] };
  const branches = [];
  const api = infoApi({ gitInfo: async () => { n += 1; if (n === 1) throw boom(); return [{ name: 'shop', path: '/Users/me/work/shop', git: n === 2 ? null : git, ...(n === 2 ? { failed: true } : {}) }]; } });
  await mount(info(api, { onGit: (f) => branches.push(f) }));
  assert.match(text(), /shop/);
  assert.match(text(), /바뀐 파일/);
  assert.equal(fails().length, 1);
  assert.doesNotMatch(text(), /바뀐 파일이 없어요/);
  await press(fails()[0]); // 폴더 하나만 실패해도 같음
  assert.equal(fails().length, 1);
  assert.equal(branches.length, 0, '못 읽은 값으로 머리 줄 브랜치를 지우지 않음');
  await wait(600); // 다시 하기 표시의 최소 시간
  await press(fails()[0]);
  assert.equal(fails().length, 0);
  assert.match(text(), /a\.txt/);
  assert.equal(branches.length, 1);
});

test('/memory·/review·/mcp: 실패는 "없음"이 아니라 실패 한 줄, /init 안내는 정말 없을 때만', async () => {
  let ok = false;
  const list = [{ id: 0, label: 'AGENTS.md', scope: 'project', exists: false, rel: 'AGENTS.md' }, { id: 1, label: '~/.codex/AGENTS.md', scope: 'user', exists: false, rel: '' }];
  const panel = (kind, api) => h(ui.AiInfoPanel, { key: kind, kind, ai: 'codex', api: infoApi(api), entries: [], onClose() {}, onReview() {}, onMcpChanged() {}, onToast() {} });
  let v = await mount(panel('memory', { memory: async () => { if (!ok) throw boom(); return list; } }));
  assert.equal(fails().length, 1);
  assert.doesNotMatch(text(), /\/init/);
  ok = true;
  await press(fails()[0]);
  assert.match(text(), /\/init/);
  await v.end();
  v = await mount(panel('memory', { memory: async () => [{ ...list[0], blocked: true }, list[1]] }));
  assert.doesNotMatch(text(), /\/init/, '바로 가기로 있는 파일을 덮게 안내하지 않음');
  assert.match(text(), /열 수 없음/);
  await v.end();
  v = await mount(panel('memory', { memory: async () => [list[1]] }));
  assert.doesNotMatch(text(), /\/init/, '작업 폴더를 모르면 만들라고 하지 않음');
  await v.end();
  ok = false;
  v = await mount(panel('review', { gitRefs: async () => { if (!ok) throw boom(); return { branch: 'x', branches: ['main'], commits: [] }; } }));
  assert.doesNotMatch(text(), /git 저장소가 아니라/);
  assert.equal(fails().length, 1);
  assert.equal(all('.review-opt').filter((b) => !props(b).disabled).length, 1, '커밋하지 않은 변경은 계속 고를 수 있음');
  ok = true;
  await press(fails()[0]);
  assert.equal(fails().length, 0);
  assert.ok(all('.review-opt').every((b) => !props(b).disabled));
  await v.end();
  v = await mount(panel('mcp', { mcp: async () => { throw boom('이 작업에서 한 번 보낸 뒤에 열 수 있어요.', { code: 'unconfirmed', local: true }); } }));
  assert.match(text(), /이 작업에서 한 번 보낸 뒤에 열 수 있어요/);
  assert.equal(all('.fail-row-icon').length, 0, '다시 해도 같은 까닭에는 단추가 없음');
});

test('작업 정보: 기록 길이 분류를 읽지 못하면 실패 한 줄', async () => {
  let n = 0;
  const api = infoApi({ contextUsage: async () => { n += 1; if (n === 1) throw boom(); return { rows: [{ id: 's', label: '시스템', pct: 12, kind: 'system' }] }; } });
  await mount(info(api, { entries: [{ id: 'e', type: 'ai', usage: { used: 100, window: 1000 } }] }));
  await press(all('.sinfo-line').find((b) => /기록 길이|길이/.test(b.textContent)));
  assert.equal(fails().length, 1);
  await press(fails()[0]);
  assert.match(text(), /시스템/);
});

test('변경 사항: 목록을 읽지 못하면 까닭과 [다시 시도], 폴더·파일 하나만 못 읽으면 그 자리에 한 줄', async () => {
  let ok = false; let diffOk = false;
  const f = { path: 'a.txt', status: 'modified', added: 1, removed: 0, unstaged: true, sig: '1' };
  const api = infoApi({
    reviewList: async () => { if (!ok) throw boom('변경 사항을 읽지 못했어요.', { code: 'review_git', local: true }); return { folders: [{ name: 'shop', path: '/w' }], git: true, files: [f], added: 1, removed: 0, more: 0 }; },
    reviewDiff: async () => { if (!diffOk) throw boom('spawn EMFILE'); return { parts: [{ part: 'unstaged', hunks: [{ header: '@@ -1 +1 @@', hash: 'h', lines: ['+안녕'] }] }] }; },
  });
  await mount(h(ui.ReviewPane, { api, scopeKey: 's', request: { scope: 'uncommitted', n: 1 }, entries: [], live: null, working: false, mode: 'dock', ready: true, onClose() {}, onToast() {} }));
  assert.match(text(), /변경 사항을 읽지 못했어요/);
  const again = all('button').find((b) => b.textContent === '다시 시도');
  assert.ok(again, '[다시 시도]');
  ok = true;
  await press(again);
  assert.match(text(), /a\.txt/);
  assert.equal(fails().length, 1, '못 읽은 파일 자리의 한 줄');
  assert.doesNotMatch(text(), /EMFILE/);
  diffOk = true;
  await press(fails()[0]);
  assert.match(text(), /안녕/);
});

test('변경 사항: 읽다 실패한 것을 "변경을 적용하지 못했어요"라고 하지 않아요', () => {
  const src = read('electron/gitReview.mjs');
  for (const at of ['if (st.code)', 'if (num.code || names.code)']) assert.match(src.slice(src.indexOf(at), src.indexOf(at) + 90), /bad\('input', 'review_git'\)/, at);
});

// ---- 사용 한도(MA5c-16)
const NOON = Date.parse('2026-12-24T03:40:00.000Z');
test('사용 한도(메인): 새로 읽지 못해 옛 값을 줄 때는 그렇다고(stale) 읽은 시각(readAt)과 함께 보내고, 다시 읽으면 빼요', async () => {
  let now = NOON; let mode = 'ok';
  const seen = [];
  const one = createRemoteLimits({ ids: () => ['claude'], now: () => now, wait: 20, fetchers: { claude: async (force) => { seen.push(force); if (mode === 'fail') throw new Error('x'); if (mode === 'slow') await new Promise((r) => setTimeout(r, 40)); return { limits: mode === 'empty' ? [] : [{ label: '주간', used: 42 }] }; } } });
  const get = async (force) => (await one({ force })).platforms[0];
  assert.equal('stale' in await get(), false);
  for (const how of ['fail', 'empty', 'slow']) {
    mode = how; now += 6 * 60e3;
    const p = await get(true);
    assert.deepEqual([p.limits.length, p.stale, p.readAt], [1, true, new Date(NOON).toISOString()], how);
    assert.deepEqual(one.stale('claude'), { stale: true, readAt: new Date(NOON).toISOString() });
    if (how === 'slow') await new Promise((r) => setTimeout(r, 50));
  }
  mode = 'ok'; now += 6 * 60e3;
  assert.equal('stale' in await get(true), false);
  assert.deepEqual(one.stale('claude'), {});
  assert.equal(seen[1], true, '[새로고침]은 조회기의 받아 둔 값도 건너뜀');
  assert.match(read('electron/main.mjs'), /claude: \(force\) => claudeInfo\(force === true\)/);
});

test('사용 한도(공통): stale 은 값이 있을 때만 통과, 긴 이름은 …로 줄이고 "한도"를 겹쳐 쓰지 않아요(ko·en)', () => {
  const p = cleanLimits({ platforms: [
    { id: 'a', name: 'A', source: true, stale: true, readAt: new Date(NOON).toISOString(), limits: [{ label: '아주 긴 이름의 모델별 한도 GPT-5.6-Codex-Max', used: 3 }] },
    { id: 'b', name: 'B', source: true, stale: true, readAt: '아무 글', limits: [{ label: '모델별 한도', used: 3 }, { label: '주간', used: 1 }] },
    { id: 'c', name: 'C', source: true, stale: true, limits: [] },
  ] }).platforms;
  assert.deepEqual(p.map((x) => [x.stale, x.readAt]), [[true, new Date(NOON).toISOString()], [true, undefined], [undefined, undefined]]);
  assert.equal(limitTitle(p[0].limits[0]), '아주 긴 이름의 모델별 한도 GPT…');
  assert.deepEqual(p[1].limits.map(limitTitle), ['모델별 한도', '주간 한도']);
  setLocale('en');
  try { assert.equal(limitTitle({ label: 'Weekly limit', used: 1 }), 'Weekly limit'); assert.equal(limitTitle({ label: 'x', win: { key: 'weekly' }, used: 1 }), 'Weekly limit'); } finally { setLocale('ko'); }
  const old = { warnAt: 80, platforms: [{ id: 'a', name: 'A', source: true, checking: false, limits: [{ label: '주간', used: 3 }] }, { id: 'c', name: 'C', source: true, checking: false, limits: [] }] };
  assert.deepEqual(staleLimits(old, NOON).platforms.map((x) => [x.stale, x.readAt]), [[true, new Date(NOON).toISOString()], [undefined, undefined]]);
  assert.equal(staleLimits(null, NOON), null);
});

test('사용 한도(Mac 창): 새로 읽지 못하면 옛 숫자 아래 언제 값인지 한 줄, 다시 하는 단추는 창 머리의 ↻ 하나', async () => {
  let fail = false;
  dom.view.room = new Proxy({ aiLimitsAll: async () => { if (fail) throw boom(); return { warnAt: 80, platforms: [{ id: 'claude', name: 'Claude Code', source: true, limits: [{ label: '주간', used: 42 }] }] }; } }, { get: (o, k) => (k in o ? o[k] : String(k).startsWith('on') ? () => () => {} : async () => []) });
  await mount(h(ui.UsagePill, { platform: 'claude' }));
  await press(all('.tb-usage')[0]);
  assert.doesNotMatch(text(), /새로고침하지 못했어요/);
  fail = true;
  await act(async () => { await ui.refreshAgentLimits(); });
  assert.match(text(), /42%/);
  assert.match(text(), /새로고침하지 못했어요 · 오늘 .+ 기준/);
  assert.equal(all('.refresh-btn').length, 1);
  assert.equal(fails().length, 0);
  fail = false;
  await act(async () => { await ui.refreshAgentLimits(); });
  assert.doesNotMatch(text(), /새로고침하지 못했어요/);
});

// ---- /status(MA5c-06)
const statusPanel = (ai = 'claude') => h(ui.AiInfoPanel, { key: 'status', kind: 'status', ai, api: infoApi(), entries: [], onClose() {}, onReview() {}, onMcpChanged() {}, onToast() {} });
test('/status: 모델을 고르지 않았으면 실제로 쓸 모델, 모르면 "아직 몰라요", 한도는 위 막대와 같은 길(ai:limits)에서', async () => {
  const asked = [];
  dom.view.room.aiLimits = async (ai) => { asked.push(ai); return { limits: [{ label: '5시간', win: '5h', used: 42 }], source: true }; };
  dom.view.room.aiInfo = async () => ({ models: [{ id: 'opus', name: 'Opus 5.5' }], limits: [], options: { model: '' }, userMode: '' });
  const v = await mount(statusPanel());
  assert.match(text(), /Opus 5\.5/);
  assert.match(text(), /42%/);
  assert.doesNotMatch(text(), /한도를 읽지 못했어요/);
  assert.deepEqual(asked, ['claude']);
  await v.end();
  dom.view.room.aiInfo = async () => ({ models: [], limits: [], options: {}, userMode: '' });
  dom.view.room.aiLimits = async () => ({ limits: [{ label: '5시간', win: '5h', used: 42 }], source: true, stale: true, readAt: new Date().toISOString() });
  await mount(statusPanel());
  assert.match(text(), /모델아직 몰라요/);
  assert.match(text(), /새로고침하지 못했어요/, '옛 값이면 위 막대와 같은 한 줄');
});

test('/status: 읽지 못하면 빈 모델 줄 대신 실패 한 줄, 누르면 다시 읽어요', async () => {
  let ok = false;
  dom.view.room.aiLimits = async () => ({ limits: [], source: true });
  dom.view.room.aiInfo = async () => { if (!ok) throw boom(); return { models: [{ id: 'opus', name: 'Opus 5.5' }], options: {}, userMode: '' }; };
  await mount(statusPanel());
  assert.equal(fails().length, 1);
  assert.doesNotMatch(text(), /모델|확인 중/);
  ok = true;
  await press(fails()[0]);
  assert.match(text(), /Opus 5\.5/);
  assert.equal(fails().length, 0);
});

// ---- 변경 사항의 폴더(MA5c-25)
test('변경 사항: 사본 폴더는 원래 폴더 이름으로, git 이 아닌 폴더는 그 폴더에서 바뀐 파일만', async () => {
  assert.equal(reviewDirName({ path: '/app/ws/room-3/repo', rec: {}, name: 'real-shop' }), 'real-shop');
  assert.equal(reviewDirName('/w/docs'), 'docs');
  assert.deepEqual((await reviewListIn([{ path: '/없는/repo', name: 'real-shop' }], { folder: 1, scope: 'uncommitted' })).folders, [{ name: 'real-shop', path: '/없는/repo' }]);
  const folders = [{ name: 'real-shop', path: '/w/shop' }, { name: 'docs', path: '/w/shop-docs' }, { name: 'in', path: '/w/shop/in' }];
  const files = ['/w/shop/a.js', '/w/shop-docs/b.md', '/w/shop/in/c.js', '/tmp/d.txt', ''].map((path) => ({ path }));
  const names = (at) => turnInFolder(files, folders, at).map((f) => f.path);
  assert.deepEqual([names(0), names(1), names(2)], [['/w/shop/a.js', '/tmp/d.txt', ''], ['/w/shop-docs/b.md'], ['/w/shop/in/c.js']]);
  assert.equal(turnInFolder(files, [folders[1]], 0), files, '폴더가 하나면 모두');
  const list = { folders: [folders[0], folders[1]], git: false };
  const request = { scope: 'uncommitted', n: 1, files: [{ key: 'a', path: '/w/shop/a.js', file: 'a.js', added: 1, removed: 0 }] };
  let at = 0;
  await mount(h(ui.ReviewPane, { api: infoApi({ reviewList: async (r) => { at = r.folder; return list; } }), scopeKey: 's25', request, entries: [], live: null, working: false, mode: 'dock', ready: true, onClose() {}, onToast() {} }));
  assert.match(text(), /a\.js/);
  await press(all('.review-scope')[0]);
  await press(all('.menu-item').find((b) => /docs/.test(b.textContent)));
  assert.equal(at, 1);
  assert.doesNotMatch(text(), /a\.js/, '다른 폴더의 파일을 이 폴더 것으로 보이지 않음');
});

test('변경 사항 칸을 닫으면 초점이 연 단추로, 그것이 없으면 같은 칸의 입력칸으로 가요(다른 곳을 쓰는 중이면 그대로)', async () => {
  const api = { key: 'solo:claude:f', folder: {}, reviewList: async () => ({ git: true, scope: 'uncommitted', branch: 'main', files: [], folders: [{ name: 'shop', path: '/w/shop' }] }), reviewDiff: async () => ({ parts: [] }) };
  const box = (open, link = true) => h('div', null, link && h('button', { className: 'opener' }), h('textarea', { className: 'composer-input' }), h('button', { className: 'other' }),
    open && h(ui.ReviewPane, { key: 'r', api, scopeKey: 'f', entries: [], live: null, mode: 'dock', onClose() {}, onToast() {}, request: { scope: 'uncommitted', n: 1 } }));
  const one = (sel) => all(sel)[0];
  const at = () => dom.doc.activeElement?.className;
  const page = await mount(box(false));
  const visible = one('.opener'); visible.getClientRects = () => [1];
  visible.focus();
  await page.draw(box(true)); await wait();
  one('.review').querySelector('button').focus();
  await page.draw(box(false)); await wait();
  assert.equal(at(), 'opener');

  await page.draw(box(true)); await wait();
  one('.review').querySelector('button').focus();
  await page.draw(box(false, false)); await wait();
  assert.equal(at(), 'composer-input', '연 단추가 없어졌으면 입력칸');

  await page.draw(box(true, false)); await wait();
  one('.other').focus();
  await page.draw(box(false, false)); await wait();
  assert.equal(at(), 'other', '다른 곳을 쓰는 중이면 뺏지 않음');
});

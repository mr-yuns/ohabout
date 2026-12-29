// 에이전트 화면의 남은 다듬기(DM-143·147·148·150·153·156·157·160·169·171·172·173·177·180, MA6b-26)와 13번 검토 지적.
// 화면은 작은 문서 흉내 위에 실제로 그려요(agentSmallKeep.test.mjs 와 같은 틀). 모든 시험은 준비 뒤에 둬요.
import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { miniDom } from './support/miniDom.mjs';

const app = new URL('../', import.meta.url).pathname;
const read = (p) => fs.readFileSync(path.join(app, p), 'utf8');
const dir = fs.mkdtempSync(path.join(app, 'test', '.tmp-agent-tidy-rest-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const channels = [];
globalThis.MessageChannel = class extends globalThis.MessageChannel { constructor() { super(); channels.push(this); } };
after(() => { for (const { port1, port2 } of channels) { port1.close(); port2.close(); } });
const out = path.join(dir, 'b.mjs');
await build({
  stdin: {
    contents: `
export { default as React, act } from 'react'; export { createRoot } from 'react-dom/client';
export { setLocale, t as coreT } from './core/i18n/index.mjs';
export { I18nProvider } from './src/lib/i18n.jsx';
export { AiChat, clearAiDrafts, useAiLog } from './src/components/AiChat.jsx';
export { PartList } from './src/components/AiParts.jsx';
export { PickBar } from './src/components/Home.jsx';
export { LimitWaitCard } from './src/components/LimitWaitCard.jsx';
export { PresetCards, PresetSaveCard } from './src/components/Presets.jsx';
export { FormCard } from './src/dialogs/FormDialog.jsx';
export { PressGuard } from './src/lib/pressGuard.js';
export { createRoomCache } from './src/lib/roomCache.js';
export { default as ReviewPane } from './src/components/ReviewPane.jsx';
export { GithubAppSetup } from './src/components/ServiceBotGithub.jsx';
export { default as SessionSwitcher } from './src/dialogs/SessionSwitcher.jsx';
export { Markdown } from './src/lib/markdown.jsx';
export { stepLabel } from './electron/ai/toolSteps.mjs';
export { runSummary } from './src/lib/aiParts.js';
export { modeShortKey } from './src/lib/chipFit.js';
export { parentPath } from './src/lib/soloList.js';
export { deskTabName, reopenLabel, sessionChoices } from './src/lib/sessionSwitcher.js';
export { savedTab } from './src/lib/sessionDeskStorage.js';`, resolveDir: app, loader: 'jsx',
  },
  outfile: out, bundle: true, format: 'esm', platform: 'node', jsx: 'automatic', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'text', '.png': 'dataurl', '.md': 'text' },
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
const dom = miniDom();
dom.doc.contains = (el) => !!el;
const make = dom.doc.createElement;
dom.doc.createElement = (tag) => Object.assign(make(tag), { value: '', clientHeight: 600, clientWidth: 600, setSelectionRange() {}, scrollIntoView() {}, scrollTo() {}, getContext: () => ({ measureText: () => ({ width: 5 }) }), getClientRects: () => [], getBoundingClientRect: () => ({ left: 0, top: 0, width: 10, height: 10 }), animate: () => ({ cancel() {}, finished: Promise.resolve() }) });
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
  getComputedStyle: () => ({ getPropertyValue: () => '', overflowY: '' }), ResizeObserver: nothing, MutationObserver: nothing, IntersectionObserver: nothing, HTMLElement: class {}, Element: class {}, Node: class {},
})) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
const { React, act, createRoot, ...ui } = await import(pathToFileURL(out).href);
const h = React.createElement;
const props = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps$'))];
const find = (root, sel) => sel.split(' ').reduce((at, one) => at.flatMap((x) => [...x.querySelectorAll(one)]), [root]);
const all = (sel) => find(dom.doc.body, sel);
const texts = (sel) => all(sel).map((x) => x.textContent);
const byId = (id) => [...all('input'), ...all('textarea')].find((x) => x.getAttribute('id') === id);
const wait = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const shown = new Set();
async function mount(Comp, given, locale = 'ko') {
  ui.setLocale(locale);
  const root = createRoot(dom.container());
  const end = () => (shown.delete(end) ? act(async () => root.unmount()) : undefined);
  shown.add(end);
  await act(async () => root.render(h(ui.I18nProvider, { locale }, h(Comp, given))));
  await wait();
  return end;
}
const room = {};
dom.view.room = new Proxy(room, { get: (o, k) => (k in o ? o[k] : String(k).startsWith('on') ? () => () => {} : async () => []) });
afterEach(async () => { for (const end of [...shown]) await end(); ui.clearAiDrafts(); ui.setLocale('ko'); for (const k of Object.keys(room)) delete room[k]; });
const press = async (el) => { await act(async () => { await props(el).onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: el, nativeEvent: {} }); }); await wait(); };
const button = (label) => all('button').find((b) => b.textContent.startsWith(label) || b.getAttribute('aria-label') === label);
const type = (el, value) => act(async () => props(el).onChange({ target: { value }, currentTarget: { value } }));
const at = (locale, fn) => { ui.setLocale(locale); try { return fn(); } finally { ui.setLocale('ko'); } };

test('기록의 도구 이름은 저장한 언어가 아니라 지금 화면 언어로 보여요. 에이전트가 지은 이름은 그대로(DM-143)', async () => {
  const seen = [
    [{ tool: 'Read', label: '파일 읽기' }, 'Read file', '파일 읽기'],
    [{ tool: 'command', label: 'Run command' }, 'Run command', '명령 실행'],
    [{ tool: 'execute', label: 'Run command' }, 'Run command', '명령 실행'],
    [{ tool: 'mcp__docs__find', label: 'docs 도구' }, 'docs tool', 'docs 도구'],
    [{ tool: 'mcp', label: 'my tool tool' }, 'my tool tool', 'my tool 도구'],
    [{ tool: 'other', label: 'Tidy the tool' }, 'Tidy the tool', 'Tidy the tool'],
    [{ tool: 'Skill', label: 'Skill' }, 'Skill', 'Skill'],
    [{ tool: 'x' }, '', ''],
  ];
  for (const [p, en, ko] of seen) assert.deepEqual([at('en', () => ui.stepLabel(p)), at('ko', () => ui.stepLabel(p))], [en, ko]);
  const part = { id: 't1', kind: 'tool', tool: 'command', label: '명령 실행', target: 'npm test', group: 'command', status: 'done' };
  await mount(ui.PartList, { parts: [part], sid: 's' }, 'en');
  assert.ok(texts('.part-label').includes('Run command'), texts('.part-label').join('|'));
});

const api = new Proxy({ folder: '/w', home: false, scope: { kind: 'solo', key: 'k1' }, files: { maxBytes: 1e6, maxFiles: 5 } }, { get: (o, k) => (k in o ? o[k] : () => Promise.resolve(null)) });
const chat = (over = {}) => ({
  api, scopeKey: 'solo:claude:s1', ai: 'claude', ready: true, working: true, entries: [], approvals: [], draftKey: 'd', onToast() {}, ...over,
});

test('줄 선 요청의 같은 안내는 맨 아래 한 번만, 취소는 요청마다(DM-147)', async () => {
  const queue = [{ kind: 'chat', id: 'a', text: '하나', files: [], quotes: 0 }, { kind: 'chat', id: 'b', text: '둘', files: [], quotes: 0 }, { kind: 'chat', id: 'c', text: '셋', files: [], quotes: 0, via: 'desk' }];
  await mount(ui.AiChat, chat({ live: { parts: [], queue, extra: {} } }));
  const notes = texts('.ai-queue-note');
  assert.equal(notes.length, 3);
  assert.equal(notes[0], '취소');
  assert.match(notes[1], /^앞의 작업이 끝나면 보내요\.취소$/, '글이 다른 안내 앞의 것은 보여요');
  assert.match(notes[2], /^앞의 작업이 끝나면 보내요\. · /);
});

const limited = { id: 'e1', type: 'error', text: 'x', at: '2026-12-25T01:00:00Z', limit: { resetAt: Date.parse('2026-12-25T06:40:00Z') } };
test('한도 카드가 떠 있는 동안에는 대화 줄을 겹쳐 두지 않고, 카드가 없는 지난 기록에는 줄이 남아요(DM-148)', async () => {
  const wait = { state: 'scheduled', platform: 'claude', resetAt: limited.limit.resetAt, n: 0 };
  let end = await mount(ui.AiChat, chat({ working: false, entries: [limited], live: { parts: [], queue: [], extra: { wait } } }));
  assert.equal(all('.ai-limit-card').length, 1);
  assert.equal(all('.limit').length, 0);
  await end();
  for (const state of ['cancelled', 'running']) {
    end = await mount(ui.AiChat, chat({ working: false, entries: [limited], live: { parts: [], queue: [], extra: { wait: { ...wait, state } } } }));
    assert.equal(all('.limit').length, 1, state);
    await end();
  }
  await mount(ui.AiChat, chat({ working: false, entries: [limited], live: { parts: [], queue: [], extra: {} } }));
  assert.match(texts('.limit')[0], /사용 한도에 닿았어요/);
});

test('한도 카드의 단추 차례는 늘 [다른 것] 다음 [지금 다시 시도]이고, 취소는 무엇을 하는지 말해요(DM-148)', async () => {
  const wait = { state: 'offer', platform: 'claude', resetAt: limited.limit.resetAt };
  const names = () => all('.ai-limit-actions button').map((b) => b.textContent || b.getAttribute('aria-label'));
  let end = await mount(ui.LimitWaitCard, { wait });
  assert.deepEqual(names(), ['그 시각에 이어서 하기', '지금 다시 시도']);
  await end();
  end = await mount(ui.LimitWaitCard, { wait: { ...wait, state: 'scheduled' } });
  assert.deepEqual(names(), ['이어 가지 않기', '지금 다시 시도']);
  await end();
  await mount(ui.LimitWaitCard, { wait: { ...wait, state: 'scheduled' } }, 'en');
  assert.deepEqual(names(), ["Don't continue", 'Try now']);
});

test('Codex 설정을 읽지 못해 승인 방식을 모르면 값을 지어내지 않고 단추 이름만(DM-150)', () => {
  const name = (l) => at(l, () => ui.coreT(`ai.modeShort.${ui.modeShortKey('codex', '')}`));
  assert.deepEqual([name('ko'), name('en')], ['승인 방식', 'Approval mode']);
});

test('작업 폴더 메뉴는 폴더 이름과 윗폴더로(DM-153)', () => {
  assert.deepEqual(['~/work/pay', '/Volumes/x', '/x', '~', '/', ''].map(ui.parentPath), ['~/work', '/Volumes', '/', '', '', '']);
  assert.match(read('src/components/Home.jsx'), /title=\{f\.path\} hint=\{parentPath\(f\.path\)\} onClick=\{\(\) => moveFolder\(p\)\}>\{f\.name\}<\/MenuItem>/);
  assert.match(read('src/styles.css'), /\.folder-menu \.mi-hint \{ flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis;/);
});

test('묶음 제목은 날짜·플랫폼·폴더 모두 작은 회색 보통 글자(DM-156)', () => {
  const css = read('src/home.css');
  const rule = (sel) => css.match(new RegExp(`\\n${sel.replace(/[.]/g, '\\.')} \\{([^}]*)\\}`))?.[1] || '';
  for (const sel of ['.solo-day', '.solo-platform', '.solo-group']) for (const v of ['color: var(--sub)', 'font-size: var(--fs-caption)', 'font-weight: 400']) assert.ok(rule(sel).includes(v), `${sel} ${v}`);
  assert.doesNotMatch(rule('.solo-group-name'), /color/);
  assert.match(rule('.solo-platform .solo-ai'), /background: none; color: inherit; font-weight: inherit/);
  assert.ok(css.indexOf('\n.solo-platform .solo-ai {') > css.indexOf('\n.solo-ai.codex {'), '플랫폼 색 칩 규칙보다 뒤에 있어야 이겨요');
});

test('여러 작업 고르기 줄은 한 줄: 고른 것이 없으면 보관·삭제가 흐리고 눌러도 아무 일이 없어요(DM-157)', async () => {
  const did = [];
  const given = { onAll: (v) => did.push(['all', v]), onAction: (a) => did.push(a), onCancel: () => did.push('cancel') };
  const names = () => all('.pick-actions button').map((b) => [b.getAttribute('aria-label'), b.getAttribute('aria-disabled') || '']);
  let end = await mount(ui.PickBar, { rows: [], allState: false, ...given });
  assert.deepEqual(names(), [['보관', 'true'], ['삭제', 'true'], ['취소', '']]);
  assert.equal(texts('.solo-pick-all')[0], '전체 선택');
  await press(button('삭제')); await press(button('보관'));
  assert.deepEqual(did, []);
  await end();
  end = await mount(ui.PickBar, { rows: [{ key: 'a' }, { key: 'b', archived: true }], allState: 'mixed', ...given });
  assert.deepEqual(names(), [['보관', ''], ['보관 해제', ''], ['삭제', ''], ['취소', '']]);
  assert.equal(texts('.solo-pick-all')[0], '2개 선택됨');
  assert.equal(all('.solo-pick-all')[0].getAttribute('aria-label'), '2개 선택됨 · 전체 선택', '읽어 주는 이름에 보이는 글이 들어 있어요(14번 검토 낮음 5)');
  for (const x of ['보관', '보관 해제', '삭제', '취소']) await press(button(x));
  await press(all('.solo-pick-all')[0]);
  assert.deepEqual(did, ['archive', 'unarchive', 'delete', 'cancel', ['all', true]]);
});

test('웹 그림은 그림 표시와 이름 하나인 링크(DM-160)', async () => {
  const show = async (text) => { const end = await mount(ui.Markdown, { text }); const got = all('a').map((a) => [a.textContent, a.getAttribute('title')]); await end(); return got; };
  assert.deepEqual(await show('![고양이](https://e.com/a.png?w=100)'), [['고양이', 'https://e.com/a.png?w=100']]);
  assert.deepEqual(await show('![](https://e.com/img/a%20b.png?w=100)'), [['a b.png', 'https://e.com/img/a%20b.png?w=100']]);
  assert.deepEqual(await show('![](https://e.com/)'), [['e.com', 'https://e.com/']]);
});

const listOf = (files, scope) => ({ git: true, scope, bases: ['main'], base: 'main', files, folders: [{ name: 'shop', path: '/w/shop' }] });
test('변경이 없으면 가운데 한 번 말하고, 커밋하지 않은 변경이 있으면 그리로 가요(DM-169)', async () => {
  const asked = [];
  const api = { reviewDiff: async () => ({ parts: [] }), reviewAct: async () => ({}), reviewList: async (r) => { asked.push(r.scope); return listOf(r.scope === 'uncommitted' ? [{ path: 'a.js', status: 'M', added: 1, removed: 0, sig: '1' }, { path: 'b.js', status: 'M', added: 1, removed: 0, sig: '2' }] : [], r.scope); } };
  await mount(ui.ReviewPane, { api, scopeKey: 'r1', request: { n: 1, scope: 'staged' }, entries: [], onClose() {}, onToast() {} });
  await wait(20);
  assert.equal(texts('.review-empty')[0], '커밋에 담은 변경이 없어요커밋하지 않은 파일 2개 보기');
  assert.equal(all('.review-hint').length, 0);
  assert.deepEqual(asked, ['staged', 'uncommitted']);
  await press(button('커밋하지 않은 파일 2개 보기'));
  await wait(20);
  assert.equal(all('.review-empty').length, 0);
  assert.equal(all('.review-file').length, 2);
});
test('어디에도 변경이 없거나 다른 범위를 못 읽으면 단추 없이 글만(DM-169)', async () => {
  for (const other of [async () => listOf([], 'uncommitted'), async () => { throw new Error('x'); }]) {
    const api = { reviewList: async (r) => (r.scope === 'uncommitted' ? other() : listOf([], r.scope)) };
    const end = await mount(ui.ReviewPane, { api, scopeKey: 'r2', request: { n: 1, scope: 'branch' }, entries: [], onClose() {}, onToast() {} });
    await wait(20);
    assert.equal(texts('.review-empty')[0], '기준 브랜치와 다른 점이 없어요');
    assert.equal(all('.review-empty button').length, 0);
    await end();
  }
});

test('그냥 연 터미널의 이름은 폴더 이름, 폴더를 모르면 "터미널". 화면에 "셸"이 없어요(DM-171)', () => {
  const tabs = [
    { kind: 'terminal', id: 'a', mode: 'shell', label: '셸', cwd: '/w/api' }, { kind: 'terminal', id: 'b', mode: 'shell', label: '셸', cwd: '/w/web/' },
    { kind: 'terminal', id: 'c', mode: 'shell', label: '셸', cwd: '/x/api' }, { kind: 'terminal', id: 'd', mode: 'claude', label: 'Claude Code', cwd: '/w/api' },
    ui.savedTab({ kind: 'terminal', id: '00000000-0000-4000-8000-000000000000', mode: 'shell', label: '셸', cwd: '/w/api' }),
  ];
  assert.deepEqual(tabs.map((x) => ui.deskTabName(x, tabs, null)), ['api', 'web', 'api (2)', 'Claude Code', '터미널 · 종료됨']);
  assert.equal(at('en', () => ui.deskTabName(tabs[4], tabs, null)), 'Terminal · Ended');
  assert.deepEqual([ui.reopenLabel(tabs[4]), at('en', () => ui.reopenLabel(tabs[4]))], ['새 터미널 열기', 'Open new terminal']);
  assert.doesNotMatch(read('core/i18n/ko/session.mjs'), /셸/);
  assert.match(read('src/components/SessionDesk.jsx'), /\{isShell\(tab\) \? folder\.path : folder\.name\}/, '제목이 폴더 이름이면 부제는 경로');
});

test('터미널 안쪽 여백과, 글을 덮지 않고 위에 한 줄로 서는 찾기 칸(DM-172)', () => {
  const css = read('src/terminal.css');
  assert.match(css, /\.terminal-view \{[^}]*padding: 12px 14px; \}/);
  assert.doesNotMatch(css.match(/\n\.terminal-find \{[^}]*\}/)[0], /absolute/);
});

test('작업 찾기 줄은 플랫폼 · 폴더 이름, 이름이 겹치는 폴더만 경로. 말풍선에는 전체(DM-173)', async () => {
  room.soloList = async () => ({ home: '/Users/me', errors: {}, rows: [
    { key: 'solo:claude:1', ai: 'claude', name: '하나', cwd: '/Users/me/w/api', at: 3 }, { key: 'solo:codex:2', ai: 'codex', name: '둘', cwd: '/Users/me/x/api', at: 2 }, { key: 'solo:codex:3', ai: 'codex', name: '셋', cwd: '/Users/me/w/web', at: 1 }] });
  await mount(ui.SessionSwitcher, { tabs: [{ kind: 'terminal', id: 't', mode: 'shell', label: '셸', cwd: '/Users/me/w/web' }], active: '', anchor: '', lastRefresh: { current: Date.now() }, onChoose() {}, onClose() {} });
  await wait(20);
  assert.deepEqual(texts('.palette-snippet'), ['터미널', 'Claude Code · ~/w/api', 'Codex · ~/x/api', 'Codex · web']);
  assert.equal(all('.palette-snippet')[3].getAttribute('title'), 'Codex · 작업 · ~/w/web');
});

test('가져오기 글은 그 줄을 가리키거나 초점이 왔을 때만 보여요(DM-177)', () => {
  const css = read('src/home.css');
  assert.match(css, /\n\.agent-import-go \{ opacity: 0;/);
  assert.match(css, /\.agent-import-row:is\(:hover, :focus-visible\):not\(:disabled\) \.agent-import-go \{ opacity: 1; \}/);
});

test('내 방식: 저장 카드는 한 줄, 덮어쓰기는 새로고침 그림이 아니고, 이름은 두 줄까지(DM-180)', async () => {
  let end = await mount(ui.PresetSaveCard, { open: false, mine: [], onClick() {} });
  assert.deepEqual([texts('.seg-label')[0], all('.seg-desc').length], ['내 방식으로 저장', 0]);
  await end();
  end = await mount(ui.PresetSaveCard, { open: false, mine: Array.from({ length: 99 }, (_, id) => ({ id })), onClick() {} });
  assert.equal(all('.seg-desc').length, 1, '가득 찼을 때는 까닭을 보여요');
  await end();
  assert.doesNotMatch(read('src/components/Presets.jsx'), /Icon\.Refresh/);
  assert.match(read('src/flow.css'), /\.preset-card-pick \.seg-label \{[^}]*-webkit-line-clamp: 2;/);
});

test('GitHub 앱 창의 꺼진 단추는 무엇이 비었는지 말풍선으로 알려요(MA6b-26)', async () => {
  await mount(ui.GithubAppSetup, { publicUrl: 'https://a.example', onClose() {}, onToast() {}, onOpened() {}, onSaved() {} });
  const main = () => all('button').find((b) => b.className.includes('primary'));
  // 꺼진 단추는 말풍선(Tip)으로 감싸요: 올리면 그 글이 나와요
  const why = () => { const box = main().parentNode; return box.className.includes('tip-wrap') ? [...box.querySelectorAll('span')].at(-1).textContent : undefined; };
  assert.deepEqual([props(main()).disabled, why()], [false, undefined]);
  await type(byId('gh-name'), ' ');
  assert.deepEqual([props(main()).disabled, why()], [true, '비어 있는 칸: GitHub에 보일 이름']);
  await press(all('button').filter((b) => b.className.includes('svc-one-more')).at(-1));
  assert.equal(why(), '비어 있는 칸: App ID, 개인 키 파일(.pem), 웹훅 비밀값');
  await type(byId('gm-id'), '1'); await type(byId('gm-key'), 'k'); await type(byId('gm-hook'), 's'); await type(byId('gm-cid'), 'c');
  assert.deepEqual([props(main()).disabled, why()], [true, '비어 있는 칸: Client secret']);
  await type(byId('gm-cid'), '');
  assert.deepEqual([props(main()).disabled, why()], [false, undefined]);
});

test('취소한 셸 명령은 쓰던 셸 명령에 합치지 않고 "보내지 못한 글"에 두고, 열면 쓰던 것과 자리를 바꿔요(검토 3)', async () => {
  const queue = [{ kind: 'shell', id: 'q', text: '!ls', files: [], quotes: 0 }];
  kept.set('d', '!rm -rf build');
  const own = new Proxy({ queue: async () => ({ text: '!ls', files: [] }) }, { get: (o, k) => o[k] ?? api[k] });
  await mount(ui.AiChat, chat({ api: own, live: { parts: [], queue, extra: {} } }));
  const box = () => all('textarea')[0];
  assert.equal(props(box()).value, 'rm -rf build');
  await press(all('.ai-queue-note button')[0]);
  assert.deepEqual([props(box()).value, texts('.composer-recovered summary')[0], texts('.unsent-open')[0]], ['rm -rf build', '보내지 못한 글 1개', '!ls']);
  await press(all('.unsent-open')[0]);
  assert.deepEqual([props(box()).value, texts('.unsent-open')[0], kept.get('d')], ['ls', '!rm -rf build', '!ls']);
  kept.clear();
});

const FORM = { id: 'f1', form: true, server: 'github', message: '배포할까요?', fields: [{ key: 'force', label: 'force', type: 'boolean' }, { key: 'note', label: 'note', type: 'string' }] };
test('⌘↵: 주소를 여는 요청은 받지 않고, 폼은 초점이 카드 안에 있거나 값을 고쳤을 때만 받아요(검토 2)', async () => {
  const sent = [];
  room.respondApproval = async (id, a) => { sent.push([id, a.content || a.action]); return true; };
  const on = [];
  const was = dom.view.addEventListener;
  dom.view.addEventListener = (k, fn) => { if (k === 'keydown') on.push(fn); };
  const show = (req) => { on.length = 0; return mount(() => h('div', { className: 'pane' }, h(ui.PressGuard, { ids: req.id }, h(ui.FormCard, { req })), h('textarea', { className: 'composer' })), {}); };
  const hit = async (target) => { target.focus(); await act(async () => { for (const fn of on) fn({ key: 'Enter', metaKey: true, target, preventDefault() {}, stopPropagation() {} }); }); await wait(); };
  let end = await show({ ...FORM, id: 'u1', fields: [], url: 'https://a.example/x' });
  await wait(1100);
  await hit(all('.composer')[0]); await hit(all('.pm')[0]);
  assert.deepEqual([sent, all('.pm-foot kbd').length], [[], 0], '주소는 [열기]를 눌러야 열려요');
  await end();
  end = await show(FORM);
  await wait(1100);
  await hit(all('.composer')[0]);
  assert.deepEqual(sent, [], '손대지 않은 폼');
  await type(all('input').at(-1), '메모');
  await hit(all('.composer')[0]);
  assert.deepEqual(sent, [['f1', { force: false, note: '메모' }]], '고친 폼은 받아요');
  await end();
  sent.length = 0;
  await show({ ...FORM, id: 'f2' });
  await wait(1100);
  await hit(all('.pm')[0]);
  assert.deepEqual(sent, [['f2', { force: false, note: '' }]], '초점이 카드 안');
  dom.view.addEventListener = was;
});

test('기록 읽기: 방을 바꾼 첫 그리기에 앞 방의 기록을 새 방 것으로 보지 않고, 미리보기는 진행을 받지 않아요(검토 5·6)', async () => {
  const seen = [];
  const calls = [];
  const of = (key) => ({ key, log: async () => [{ id: key, type: 'me', text: key }], onLog: () => () => {}, live: async () => { calls.push(['live', key]); return null; }, onStream: () => { calls.push(['stream', key]); return () => {}; } });
  const [a, b] = [of('a'), of('b')];
  let go;
  const Log = ({ logOnly }) => {
    const [scope, set] = React.useState(a);
    go = set;
    const log = ui.useAiLog(scope, { logOnly });
    seen.push([scope.key, log.logLoaded, log.entries.map((e) => e.id).join()]);
    return null;
  };
  const end = await mount(Log, {});
  await act(async () => go(b));
  await wait();
  assert.deepEqual(seen.filter(([key, loaded, ids]) => loaded && ids !== key), []);
  assert.deepEqual(seen.at(-1), ['b', true, 'b']);
  assert.ok(calls.length >= 4);
  await end();
  calls.length = 0;
  await mount(Log, { logOnly: true });
  assert.deepEqual([calls, seen.at(-1)], [[], ['a', true, 'a']]);
  assert.match(read('src/components/ChatPreview.jsx'), /useAiLog\(.*\{ logOnly: true \}\)/);
});

test('끼워 넣었지만 에이전트가 읽지 않아 줄로 돌아간 말은 보던 화면에서 바로 빠지고, 기록을 늦게 읽어도 되살아나지 않아요(정함 146)', async () => {
  const row = (id, more) => ({ id, type: 'me', text: id, ...more });
  let tell, read, seen;
  const api = { key: 'a', log: () => new Promise((ok) => { read = ok; }), onLog: (fn) => { tell = fn; return () => {}; }, live: async () => null, onStream: () => () => {} };
  const Log = () => { seen = ui.useAiLog(api).entries.map((e) => e.id); return null; };
  const end = await mount(Log, {});
  await act(async () => { tell(row('둘', { steered: true })); tell(row('셋', { steered: true })); });
  assert.deepEqual(seen, ['둘', '셋']);
  await act(async () => tell(row('둘', { steered: false, gone: true })));
  assert.deepEqual(seen, ['셋']);
  await act(async () => read([row('하나'), row('둘', { steered: true }), row('셋', { steered: true })]));
  assert.deepEqual(seen, ['하나', '셋']);
  await end();
});

test('질문 카드의 표시는 방 기억과 함께 비워요(검토 5)', () => {
  const cache = ui.createRoomCache();
  cache.scope('a|1');
  const mark = () => { cache.setMarks(1, { n: 1 }); assert.deepEqual(cache.marks(1), { n: 1 }); };
  mark(); cache.clear(); assert.equal(cache.marks(1), null);
  mark(); cache.scope('b|1'); assert.equal(cache.marks(1), null, '계정이 바뀜');
  mark(); cache.drop(1); assert.equal(cache.marks(1), null, '볼 수 없게 된 방');
});

test('변경을 다시 읽는 동안 [커밋하지 않은 파일 N개 보기]가 깜빡이지 않아요(14번 검토 낮음 6)', async () => {
  let release = null; let files = [{ path: 'a.js', status: 'M', added: 1, removed: 0, sig: '1' }];
  const own = { reviewDiff: async () => ({ parts: [] }), reviewList: async (r) => { if (r.scope !== 'uncommitted') return listOf([], r.scope); await new Promise((f) => { release = f; }); return listOf(files, r.scope); } };
  const given = { api: own, scopeKey: 'r3', request: { n: 1, scope: 'staged' }, entries: [], live: { parts: [] }, onClose() {}, onToast() {} };
  let turn; // 차례가 끝나면 다시 읽어요
  await mount(() => { const [working, set] = React.useState(false); turn = set; return h(ui.ReviewPane, { ...given, working }); }, {});
  const again = async () => { await act(async () => turn(true)); await act(async () => turn(false)); await wait(20); };
  const go = () => texts('.review-empty button')[0] || '';
  const free = async () => { const f = release; release = null; await act(async () => f()); await wait(10); };
  await wait(20); assert.equal(go(), '');
  await free(); assert.equal(go(), '커밋하지 않은 파일 1개 보기');
  files = [...files, { path: 'b.js', status: 'M', added: 1, removed: 0, sig: '2' }];
  await again();
  assert.ok(release, '다시 읽는 중');
  assert.equal(go(), '커밋하지 않은 파일 1개 보기', '읽는 동안 사라지지 않아요');
  await free(); assert.equal(go(), '커밋하지 않은 파일 2개 보기');
  files = [];
  await again(); await free();
  assert.equal(go(), '', '없어졌으면 단추도 없어요');
});

// 별도 창은 그 창의 작업 화면으로 주 창과 같은 작업을 열 수 있어요: 두 창이 한 초안 자리를 써요
const inWindow = (fn) => async () => {
  const on = {}; const was = dom.view.addEventListener;
  dom.view.addEventListener = (k, f) => { (on[k] ??= []).push(f); };
  try { await fn((key) => act(async () => { for (const f of on.storage || []) f({ storageArea: localStorage, key, newValue: kept.get(key) ?? null }); })); } finally { dom.view.addEventListener = was; kept.clear(); }
};
test('같은 작업을 두 창에 띄우면 "보내지 못한 글" 목록을 서로 덮어쓰지 않아요', inWindow(async (tell) => {
  const { recoveredQueueKey } = await import('../src/lib/outbox.js');
  const key = recoveredQueueKey('d');
  const put = async (...list) => { kept.set(key, JSON.stringify(list.map((text) => ({ text })))); await tell(key); };
  kept.set(key, JSON.stringify([{ text: '!ls' }]));
  await mount(ui.AiChat, chat({ working: false, live: { parts: [], queue: [], extra: {} } }));
  assert.deepEqual(texts('.unsent-open'), ['!ls']);
  await put('!ls', '!make', '!pwd'); // 다른 창에 돌아온 글
  assert.deepEqual(texts('.unsent-open'), ['!ls', '!make', '!pwd']);
  await press(all('.unsent-open')[0]);
  assert.deepEqual(JSON.parse(kept.get(key)).map((x) => x.text), ['!make', '!pwd'], '이 창에서 하나를 열어도 다른 창의 글이 남아요');
  await press(all('.unsent-drop')[1]); // !pwd 를 지울지 묻는 사이 다른 창이 앞의 글을 열어 자리가 당겨짐
  await put('!pwd', '!new');
  await press(all('.modal .btn').at(-1));
  assert.deepEqual(JSON.parse(kept.get(key)).map((x) => x.text), ['!new'], '물은 그 글을 지워요');
}));
test('다른 창이 목록을 바꾼 뒤에 연 글도 자리 번호가 겹치지 않고, 지울지 묻던 글이 없어지면 묻기도 끝나요(15번 검토 낮음 1·2)', inWindow(async (tell) => {
  const { recoveredQueueKey } = await import('../src/lib/outbox.js');
  const key = recoveredQueueKey('d');
  const put = async (...list) => { kept.set(key, JSON.stringify(list.map((text) => ({ text })))); await tell(key); };
  const said = console.error; const twice = []; console.error = (...a) => { if (String(a[0]).includes('same key')) twice.push(a[1]); };
  try {
    kept.set(key, JSON.stringify([{ text: '!a' }, { text: '!b' }, { text: '!c' }]));
    await mount(ui.AiChat, chat({ working: false, live: { parts: [], queue: [], extra: {} } }));
    await press(all('.unsent-open')[1]);
    await put('!a', '!c', '!new');
    await press(all('.unsent-open')[0]); // 쓰던 !b 는 목록으로 돌아가요
    assert.deepEqual([texts('.unsent-open'), twice], [['!c', '!new', '!b'], []]);
    await press(all('.unsent-drop')[0]);
    assert.equal(all('.modal').length, 1);
    await put('!new');
    await put('!new', '!c'); // 같은 글이 나중에 돌아옴
    assert.equal(all('.modal').length, 0, '묻는 창이 저절로 뜨지 않아요');
  } finally { console.error = said; }
}));

test('실행하지 못한 셸 명령은 입력칸으로 돌아오고, 그사이 계정을 바꿨으면 그 계정의 자리에 있어요. 로그아웃했으면 지운 초안을 되살리지 않아요(14·15번 검토 낮음 3)', async () => {
  for (const [out, want] of [[null, '!make test'], [{ keep: true }, '!make test'], [{}, undefined]]) {
    kept.set('d', '!make test');
    let fail; const told = [];
    const own = new Proxy({ shell: () => new Promise((_, no) => { fail = no; }) }, { get: (o, k) => o[k] ?? api[k] });
    const end = await mount(ui.AiChat, chat({ api: own, working: false, live: { parts: [], queue: [], extra: {} }, onToast: (x) => told.push(x) }));
    await press(all('.send')[0]);
    assert.equal(kept.get('d'), undefined);
    if (out) await act(async () => ui.clearAiDrafts(out));
    await act(async () => { fail(new Error('실행하지 못함')); await new Promise((f) => setTimeout(f, 5)); });
    assert.deepEqual([kept.get('d'), told.length], [want, out ? 0 : 1]);
    await end(); kept.clear();
  }
});

const SECRET_FORM = { id: 's1', form: true, server: 'vault', message: 'Unlock', fields: [{ key: 'user', label: 'User', type: 'string' }, { key: 'password', label: 'Password', type: 'string' }, { key: 'code', label: '6-digit code', type: 'string' }] };
test('폼의 비밀번호 칸은 점으로 가리고 로그인 화면과 같은 [보기] 단추가 있어요. 다른 칸과 일회용 코드는 그대로', async () => {
  await mount(ui.FormCard, { req: SECRET_FORM });
  const types = () => all('input').map((x) => props(x).type);
  assert.deepEqual(types(), ['text', 'password', 'text']);
  const box = all('input')[1];
  assert.deepEqual([props(box).autoComplete, props(box).spellCheck, all('.au-pw .au-eye').length], ['new-password', false, 1]);
  await type(box, 'Tr0ub4dor&3');
  await press(button('비밀번호 보기'));
  assert.deepEqual([types()[1], props(all('input')[1]).value, all('.au-eye')[0].getAttribute('aria-pressed')], ['text', 'Tr0ub4dor&3', 'true']);
});
const pasteInto = async (el, text) => { let stopped = false; await act(async () => props(el).onPaste({ clipboardData: { getData: () => text }, currentTarget: Object.assign(el, { selectionStart: 0, selectionEnd: 0 }), preventDefault() { stopped = true; } })); return stopped; };
const enter = (el, value, isComposing = false) => act(async () => props(el).onChange({ target: { value }, currentTarget: { value }, nativeEvent: { isComposing } }));
test('보통 글자 칸도 여러 줄을 붙이면 줄바꿈이 남고, 비울 때까지 여러 줄 칸이에요. 형식이 있는 칸은 그대로(15번 검토 낮음 4·5)', async () => {
  const sent = []; const typed = [];
  room.respondApproval = async (id, a) => { sent.push(a.content); return true; };
  await mount(ui.FormCard, { req: { id: 's3', form: true, server: 'tls', message: 'Upload', fields: [{ key: 'cert', label: 'Certificate', type: 'string' }, { key: 'mail', label: 'Mail', type: 'string', format: 'email' }, { key: 'link', label: 'Link', type: 'string', format: 'uri' }] } });
  assert.deepEqual(all('input').map((x) => props(x).type), ['text', 'email', 'text']);
  assert.ok(!props(all('input')[2]).onPaste, '주소 칸은 붙인 줄바꿈을 지우는 편이 나아요');
  assert.equal(await pasteInto(all('input')[0], 'a\r\nb\r\n'), true);
  const box = () => byId('form-s3-cert');
  assert.deepEqual([box().tagName.toLowerCase(), props(box()).value, props(box()).className, all('.au-eye').length], ['textarea', 'a\nb\n', 'input area', 0]);
  await enter(box(), 'ㅎ', true); // 모두 고르고 한글을 침
  await enter(box(), '하', true);
  assert.equal(box().tagName.toLowerCase(), 'textarea', '조합하는 칸을 바꾸지 않아요');
  await enter(box(), '');
  assert.deepEqual([box().tagName.toLowerCase(), dom.doc.activeElement === box()], ['input', true], '비우면 한 줄 칸으로, 초점은 그대로');
  // 되돌리기 기록에 남게 사람이 친 것처럼 넣어요
  dom.doc.execCommand = (...a) => { typed.push([...a, dom.doc.activeElement?.tagName.toLowerCase()]); return true; };
  try { await pasteInto(box(), 'x\ny'); } finally { delete dom.doc.execCommand; }
  assert.deepEqual(typed, [['insertText', false, 'x\ny', 'textarea']]);
  await act(async () => props(box()).onChange({ target: { value: '' }, currentTarget: { value: '' }, nativeEvent: { inputType: 'historyUndo' } }));
  assert.equal(box().tagName.toLowerCase(), 'textarea', '되돌려 비었을 때는 그대로 둬야 다시 하기가 돼요');
  await enter(box(), 'x\ny'); await enter(box(), 'xy');
  await wait(1100);
  await press(button('보내기'));
  assert.deepEqual(sent.map((x) => x.cert), ['xy']);
});
test('비밀 칸에 여러 줄이나 긴 값을 붙여 넣어도 줄바꿈과 끝이 남은 채 보내요', async () => {
  const sent = [];
  room.respondApproval = async (id, a) => { sent.push(a.content.password); return true; };
  const pem = `-----BEGIN CERTIFICATE-----\r\n${'MIIB'.repeat(4000)}\r\n-----END CERTIFICATE-----\r\n`;
  await mount(ui.FormCard, { req: { ...SECRET_FORM, id: 's2' } });
  assert.equal(await pasteInto(all('input')[1], 'one-line-token\n'), false, '한 줄 값은 브라우저가 하던 대로(끝의 줄바꿈은 떨어짐)');
  assert.equal(await pasteInto(all('input')[1], pem), true);
  assert.deepEqual([all('input').length, all('textarea.dots').length], [2, 1], '여러 줄 칸으로 바뀌고 여전히 점이에요');
  assert.equal(dom.doc.activeElement, all('textarea')[0], '초점이 남아요');
  await press(button('비밀번호 보기'));
  assert.equal(all('textarea.dots').length, 0);
  await wait(1100);
  await press(button('보내기'));
  assert.deepEqual(sent, [pem.replaceAll('\r\n', '\n')]);
});

// 터미널의 주소·파일 열기(⌘클릭)와 오른쪽 클릭 메뉴(MA5c-20). 화면은 작은 문서 흉내 위에 실제로 그리고, xterm 은 흉내로 바꿔 끼워요.
import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { cpuMs } from './support/cpu.mjs';
import { miniDom } from './support/miniDom.mjs';
import { setLocale } from '../core/i18n/index.mjs';
import { filesOf, findLinks, linkAt, linkRange, realLinks, wholeLine } from '../src/lib/terminalLinks.js';

setLocale('ko');
const app = new URL('../', import.meta.url).pathname;
const cell = (text = '', width = 1) => ({ getChars: () => text, getWidth: () => width });
const line = (text, cols, isWrapped = false) => {
  const cells = [...text].flatMap((c) => (/[가-힣]/.test(c) ? [cell(c, 2), cell('', 0)] : [cell(c)]));
  while (cells.length < cols) cells.push(cell());
  return { isWrapped, length: cols, getCell: (x) => cells[x] };
};
const bufferOf = (...lines) => ({ type: 'normal', viewportY: 0, baseY: 0, getLine: (y) => lines[y] });

// 준비(await)를 모두 마친 뒤에 시험을 둬요: 시험을 앞에 두면 끝정리(after)가 돌지 않아 프로세스가 끝나지 않아요

const dir = fs.mkdtempSync(path.join(app, 'test', '.tmp-term-links-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const channels = [];
globalThis.MessageChannel = class extends globalThis.MessageChannel { constructor() { super(); channels.push(this); } };
after(() => { for (const { port1, port2 } of channels) { port1.close(); port2.close(); } });
const out = path.join(dir, 'b.mjs');
await build({
  stdin: { contents: "export { default as React, act } from 'react'; export { createRoot } from 'react-dom/client'; export { default as TerminalView } from './src/components/TerminalView.jsx';", resolveDir: app, loader: 'jsx' },
  outfile: out, bundle: true, format: 'esm', platform: 'node', jsx: 'automatic', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'text', '.png': 'dataurl', '.md': 'text' },
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  plugins: [{ name: 'fake-xterm', setup(b) {
    b.onResolve({ filter: /^@xterm\/(xterm|addon-fit)$/ }, (a) => ({ path: a.path, namespace: 'fake' }));
    b.onLoad({ filter: /.*/, namespace: 'fake' }, () => ({ contents: 'export const Terminal = globalThis.FakeTerminal; export const FitAddon = class { fit() {} };', loader: 'js' }));
  } }],
});
const dom = miniDom();
const heard = new Map();
Object.assign(dom.view, {
  setTimeout, clearTimeout, requestAnimationFrame: (f) => setTimeout(f, 0), cancelAnimationFrame: clearTimeout, dispatchEvent() {},
  addEventListener: (type, fn) => heard.set(type, [...(heard.get(type) || []), fn]), removeEventListener: (type, fn) => heard.set(type, (heard.get(type) || []).filter((f) => f !== fn)),
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), innerWidth: 1280, innerHeight: 800, location: { href: 'http://localhost/' }, navigator: {},
});
dom.view.window = dom.view;
dom.doc.contains ||= (el) => dom.doc.body.contains(el);
const make = dom.doc.createElement;
dom.doc.createElement = (tag) => Object.assign(make(tag), { getBoundingClientRect: () => ({ left: 0, top: 0, right: 10, bottom: 10, width: 10, height: 10 }), animate: () => ({ finished: Promise.resolve(), cancel() {} }), scrollIntoView() {} });
const nothing = class { observe() {} disconnect() {} unobserve() {} };
let term = null;
globalThis.FakeTerminal = class {
  static strings = {};
  constructor() { term = this; this.options = {}; this.cols = 80; this.rows = 24; this.buffer = { active: this.screen, onBufferChange: () => ({ dispose() {} }) }; this.selection = ''; this.did = []; }
  screen = bufferOf(line('see https://a.dev/x src/cart.js:12 gone.js', 60));
  loadAddon() {} open() {} write() {} focus() { this.did.push('focus'); } clear() { this.did.push('clear'); } dispose() {}
  getSelection() { return this.selection; }
  onData() { return { dispose() {} }; } onScroll() { return { dispose() {} }; } onResize() { return { dispose() {} }; }
  registerLinkProvider(p) { this.provider = p; return { dispose() {} }; }
};
for (const [k, v] of Object.entries({
  window: dom.view, document: dom.doc, IS_REACT_ACT_ENVIRONMENT: true, requestAnimationFrame: dom.view.requestAnimationFrame, cancelAnimationFrame: clearTimeout,
  getComputedStyle: () => ({ getPropertyValue: () => '', overflowY: '', visibility: 'visible' }), ResizeObserver: nothing, MutationObserver: nothing, HTMLElement: class {}, Element: class {}, Node: class {},
})) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
const { React, act, createRoot, TerminalView } = await import(pathToFileURL(out).href);
const h = React.createElement;
const props = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps$'))];
const all = (sel) => [...dom.doc.body.querySelectorAll(sel)];
const wait = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
let ends = [];
afterEach(async () => { for (const end of ends) await end(); ends = []; });
async function open(more = {}) {
  const did = [];
  dom.view.room = new Proxy({
    terminalFiles: async (id, list) => { did.push(['files', id, list]); return list.map((p) => p.startsWith('src/')); },
    openExternal: async (u) => { did.push(['open', u]); }, copyText: async (s) => { did.push(['copy', s]); }, terminalPaste: async (id) => { did.push(['paste', id]); },
    terminalFilePreview: async (id, p) => { did.push(['preview', id, p]); return { kind: 'text', text: 'a\nb', line: 1, end: 1 }; },
  }, { get: (o, k) => (k in o ? o[k] : String(k).startsWith('on') ? () => () => {} : async () => []) });
  const root = createRoot(dom.container());
  ends.push(() => act(async () => root.unmount()));
  await act(async () => root.render(h(TerminalView, { tab: { id: 't1', label: '셸', mode: 'shell' }, shown: true, focused: true, onExited() {}, onReopen() {}, onToast() {}, ...more })));
  await wait();
  return did;
}
const links = () => new Promise((r) => { term.provider.provideLinks(1, r); });
const items = () => all('.menu-item').map((b) => [b.textContent, !!props(b).disabled]);
const choose = async (name) => { const b = all('.menu-item').find((x) => x.textContent.startsWith(name)); await act(async () => props(b).onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: b })); await wait(); };
const rightClick = async () => { const el = all('.terminal-surface')[0]; await act(async () => props(el).onContextMenu({ preventDefault() {}, clientX: 40, clientY: 50, currentTarget: el })); await wait(); };

// ---------- 찾기(순수)

const found = (text) => findLinks(text).map((f) => `${f.kind}:${f.target}`);

test('주소: 문장 부호와 짝 없는 괄호는 빼고, 괄호가 든 주소는 그대로', () => {
  assert.deepEqual(found('Local: http://localhost:5173/, docs (https://a.dev/x_(y)).'), ['url:http://localhost:5173/', 'url:https://a.dev/x_(y)']);
  assert.deepEqual(found('ftp://a.dev/x file:///etc/passwd javascript:alert(1) https://'), []);
});

test('파일: 줄 번호까지, 폴더도 확장자도 없는 낱말과 옵션은 빼요', () => {
  assert.deepEqual(found('src/cart.js:12:5 - error TS1: x'), ['file:src/cart.js:12']);
  assert.deepEqual(found('at run (src/a.mjs:3:9)'), ['file:src/a.mjs:3']);
  assert.deepEqual(found('src/a.ts(12,5): error'), ['file:src/a.ts:12']);
  assert.deepEqual(found('Compiled in 1.2s, --watch ~/x.js 3/4 README.md.'), ['file:3/4', 'file:README.md']);
  assert.equal(findLinks(Array.from({ length: 90 }, (_, i) => `a${i}.js`).join(' ')).length, 20, '한 줄에서 확인할 파일 수');
});

test('뒤에 붙은 조사는 주소·파일이 아니에요. 진짜 한글 경로와 한글 이름은 그대로', () => {
  assert.deepEqual(found('http://localhost:3000에서 확인하고 http://localhost:5173/을 열어요. (https://a.dev/x를) https://a.dev/문서 https://a.dev/위키/서울'),
    ['url:http://localhost:3000', 'url:http://localhost:5173/', 'url:https://a.dev/x', 'url:https://a.dev/문서', 'url:https://a.dev/위키/서울']);
  const real = (text, ...names) => realLinks(findLinks(text), (f) => names.includes(f)).map((f) => [f.target, text.slice(f.start, f.end)]);
  assert.deepEqual(real('src/a.js를 고치고 b.ts:3에서 확인', 'src/a.js', 'b.ts:3'), [['src/a.js', 'src/a.js'], ['b.ts:3', 'b.ts:3']]);
  assert.deepEqual(real('docs/회의와 봐요', 'docs/회의와', 'docs/회의'), [['docs/회의와', 'docs/회의와']], '그대로인 파일이 먼저');
  assert.deepEqual(real('docs/회의와 봐요', 'docs/회의'), [['docs/회의', 'docs/회의']]);
  assert.deepEqual(real('src/a.js를', 'b.js'), []);
  assert.deepEqual(filesOf(findLinks('src/a.js를 src/a.js를 b.js')), ['src/a.js를', 'src/a.js', 'b.js'], '한 번씩만 물음');
  assert.deepEqual(real('src/a.js에서만 b.ts:3까지는', 'src/a.js', 'b.ts:3'), [['src/a.js', 'src/a.js'], ['b.ts:3', 'b.ts:3']]);
  assert.deepEqual(real('docs/경로도 docs/카메라는', 'docs/경로', 'docs/경', 'docs/카메라'), [['docs/경로', 'docs/경로'], ['docs/카메라', 'docs/카메라']], '적게 뗀 이름이 먼저');
  assert.ok(filesOf(findLinks(Array.from({ length: 30 }, (_, i) => `a/${i}.js으로는`).join(' '))).length <= 100, '메인이 한 번에 받는 수 안');
});

test('아주 긴 한 낱말에서는 찾지 않아 멈칫하지 않고, 그 뒤의 것은 그대로 찾아요', () => {
  const ms = cpuMs(() => {
    for (const long of ['a'.repeat(300000), 'aGk+/9'.repeat(50000), '.'.repeat(300000), `http://a.dev/${'.'.repeat(300000)}x`]) assert.deepEqual(found(`${long} src/a.js https://a.dev/x`), ['file:src/a.js', 'url:https://a.dev/x']);
    for (const end of [')', ']', ')]', ').', '].']) found(Array.from({ length: 6 }, () => `https://a.dev/${end.repeat(15900 / end.length)}`).join(' '));
  });
  assert.ok(ms < 2000, `${Math.round(ms)}ms`);
});

test('끝까지 읽지 못한 긴 주소는 링크로 만들지 않아요(잘린 주소가 열리지 않게): 진짜 xterm 버퍼로', async () => {
  const { Terminal } = createRequire(import.meta.url)('@xterm/xterm');
  const url = `https://mermaid.live/edit#pako:${'eNptkE1v'.repeat(3000)}`;
  const read = async (cols, n, row = 0) => {
    const term = new Terminal({ cols, rows: 40, scrollback: 1000, allowProposedApi: true });
    await new Promise((done) => term.write(`${url.slice(0, n)} https://a.dev/x\r\n`, done));
    const got = linkAt(term.buffer.active, row, 5)?.target;
    term.dispose();
    return got === url.slice(0, n) ? 'ok' : got?.length ?? null;
  };
  // 한 번에 80줄까지 이어 봐요: 그 안에 끝나면 그대로 열고, 넘으면 링크가 아니에요
  for (const cols of [80, 120, 200]) {
    const most = Math.min(cols * 80, 16000);
    assert.deepEqual([await read(cols, 1000), await read(cols, most - 100), await read(cols, cols * 80 + 1), await read(cols, cols * 80 + 700)], ['ok', 'ok', null, null], `${cols}칸`);
  }
  assert.equal(await read(80, 4000, 40), 'ok');
  assert.equal(await read(80, 4000, 45), null, '위로 40줄까지만 이어 봐서 앞이 잘린 자리');
});

test('앞이 잘린 주소 속의 https:// 는 링크가 아니고, 80줄에 딱 맞게 끝난 주소는 뒤에 글이 이어져도 링크예요: 진짜 xterm 버퍼로', async () => {
  const { Terminal } = createRequire(import.meta.url)('@xterm/xterm');
  for (const cols of [80, 120, 200]) {
    const at = async (text, row, x = 5, scrollback = 1000) => {
      const term = new Terminal({ cols, rows: 40, scrollback, allowProposedApi: true });
      await new Promise((done) => term.write(`${text}\r\n`, done));
      const got = linkAt(term.buffer.active, row, x)?.target ?? null;
      term.dispose();
      return got;
    };
    const inner = `https://a.dev/?q=${'q'.repeat(cols * 30)}&next=https://b.dev/${'z'.repeat(cols * 20)}`;
    assert.equal(await at(inner, 35), inner, `${cols}칸: 앞까지 읽은 자리`);
    assert.equal(await at(inner, 45), null, `${cols}칸: 40줄 위에서 잘림`);
    assert.equal(await at(inner, 15, 5, 0), null, `${cols}칸: 앞이 스크롤로 밀려남`);
    assert.equal(await at(`${inner} ${'가'.repeat(cols)} https://c.dev/x`, 52, 50), 'https://c.dev/x', `${cols}칸: 빈칸 뒤의 주소는 그대로`);
    const late = `https://a.dev/${'가'.repeat(cols * 21)}`;
    assert.equal(await at(`${'x'.repeat(cols * 2 - 1)} ${late}`, 42), late, `${cols}칸: 이어 보기 시작한 줄의 첫 칸에서 시작`);
    const full = `https://a.dev/${'x'.repeat(cols * 80 - 14)}`;
    assert.equal(await at(`${full} 뒤에 이어지는 글`, 5), full, `${cols}칸: 딱 80줄`);
    assert.equal(await at(`${full}y 뒤에 이어지는 글`, 5), null, `${cols}칸: 한 글자 넘침`);
  }
});

test('두 칸 글자 뒤와 접힌 줄에서도 화면의 그 칸을 가리켜요', () => {
  const buf = bufferOf(line('보기 https://a.d', 16), line('ev/x 끝', 16, true), line('other', 16));
  for (const row of [0, 1]) {
    const { text, cells } = wholeLine(buf, row);
    const [f] = findLinks(text);
    assert.equal(f.target, 'https://a.dev/x');
    assert.deepEqual(linkRange(cells, f), { start: { x: 6, y: 1 }, end: { x: 4, y: 2 } });
  }
  assert.equal(findLinks(wholeLine(buf, 2).text).length, 0);
});

// ---------- 화면

test('⌘클릭으로만 열려요: 주소는 브라우저, 폴더 안에 있는 파일은 미리보기. 없는 파일은 누를 수 없음', async () => {
  const did = await open();
  const list = await links();
  assert.deepEqual(did, [['files', 't1', ['src/cart.js:12', 'gone.js']]]);
  assert.deepEqual(list.map((l) => l.target), ['https://a.dev/x', 'src/cart.js:12'], '폴더 안에 없는 gone.js 는 링크가 아님');
  assert.ok(list.every((l) => !l.decorations.underline && !l.decorations.pointerCursor), '⌘ 를 누르기 전에는 밑줄이 없음');
  await act(async () => { for (const l of list) l.activate({ button: 0, metaKey: false }); list[0].activate({ button: 2, metaKey: true }); });
  assert.equal(did.length, 1, '그냥 누르거나 오른쪽을 누르면 열지 않음');
  list[0].hover(); await wait();
  await act(async () => { for (const f of heard.get('keydown')) f({ metaKey: true, key: 'Meta', preventDefault() {}, stopPropagation() {} }); });
  assert.ok(list[0].decorations.underline, '⌘ 를 누르면 밑줄');
  await act(async () => { list[0].activate({ button: 0, metaKey: true }); list[1].activate({ button: 0, metaKey: true }); });
  await wait();
  assert.deepEqual(did.slice(1), [['open', 'https://a.dev/x'], ['preview', 't1', 'src/cart.js:12']]);
  assert.match(dom.doc.body.textContent, /cart\.js/);
});

test('프로그램이 단 링크(OSC 8)는 http·https 만 열고, 가리키면 진짜 주소가 보여요', async () => {
  const did = await open();
  const on = term.options.linkHandler;
  on.hover({}, 'https://real.dev/'); assert.equal(all('.terminal-surface')[0].title, 'https://real.dev/');
  await act(async () => { on.activate({ metaKey: true, button: 0 }, 'file:///etc/passwd'); on.activate({ button: 0 }, 'https://real.dev/'); on.activate({ metaKey: true, button: 0 }, 'https://real.dev/'); });
  assert.deepEqual(did, [['open', 'https://real.dev/']]);
});

test('오른쪽 클릭: 복사(고른 글이 있을 때)·붙여넣기·화면 비우기, 주소 위면 링크 열기', async () => {
  const did = await open();
  await rightClick();
  assert.deepEqual(items(), [['복사⌘C', true], ['붙여넣기⌘V', false], ['화면 비우기', false]]);
  await choose('붙여넣기');
  assert.deepEqual(did, [['paste', 't1']]);
  assert.equal(term.did.at(-1), 'focus', '붙여넣기 전에 터미널로 초점');
  term.selection = 'npm run dev';
  await rightClick(); await choose('복사');
  assert.deepEqual(did.at(-1), ['copy', 'npm run dev']);
  await rightClick(); await choose('화면 비우기');
  assert.equal(term.did.at(-1), 'clear');
  const [url] = await links();
  url.hover();
  await rightClick(); await choose('링크 열기');
  assert.deepEqual(did.at(-1), ['open', 'https://a.dev/x']);
  term.buffer.active = { ...term.screen, type: 'alternate' };
  url.leave();
  await rightClick();
  assert.deepEqual(items().at(-1), ['화면 비우기', true], 'vim 같은 전체 화면 프로그램은 지우지 않음');
});

test('오른쪽 클릭 메뉴가 열린 동안 글쇠는 셸로 가지 않고, 닫으면 터미널로 초점이 돌아와요', async () => {
  await open();
  const typing = dom.doc.createElement('textarea'); // xterm 의 입력칸
  typing.focus();
  await rightClick();
  assert.notEqual(dom.doc.activeElement, typing, '메뉴를 열면 터미널 입력에서 초점을 뺌');
  term.did.length = 0;
  await act(async () => { for (const fn of heard.get('keydown') || []) fn({ key: 'Escape', preventDefault() {}, stopPropagation() {} }); });
  await wait();
  assert.equal(all('.menu-item').length, 0, 'Esc 로 닫힘');
  assert.deepEqual(term.did, ['focus']);
});

test('마우스를 옮기지 않고 같은 자리를 다시 눌러도 링크·파일 열기가 있어요', async () => {
  assert.equal(linkAt(term.screen, 0, 5)?.target, 'https://a.dev/x');
  assert.equal(linkAt(term.screen, 0, 1), null);
  await open();
  const spot = (x) => { term.element = { querySelector: () => ({ getBoundingClientRect: () => ({ left: 40 - (x - 0.5) * 10, top: 45, width: 800, height: 240 }) }) }; };
  spot(5); await rightClick();
  assert.equal(items()[0][0], '링크 열기');
  spot(21); await rightClick();
  assert.equal(items()[0][0], '복사⌘C', '폴더 안에 있는지 아직 모르는 파일은 열기를 두지 않음');
  await links(); await rightClick();
  assert.equal(items()[0][0], '파일 열기');
  spot(38); await rightClick();
  assert.equal(items()[0][0], '복사⌘C', '없는 파일');
});

test('화면: 조사가 붙은 파일은 뗀 이름까지 물어보고, 있는 쪽을 열어요', async () => {
  const did = await open();
  term.buffer.active = bufferOf(line('src/cart.js를 http://localhost:5173/을', 60));
  dom.view.room.terminalFiles = async (id, list) => { did.push(['files', id, list]); return list.map((p) => p === 'src/cart.js'); };
  const list = await links();
  assert.deepEqual(did, [['files', 't1', ['src/cart.js를', 'src/cart.js']]]);
  assert.deepEqual(list.map((l) => [l.target, l.range.end.x]), [['src/cart.js', 11], ['http://localhost:5173/', 36]]);
  await act(async () => list[0].activate({ button: 0, metaKey: true }));
  await wait();
  assert.deepEqual(did.at(-1), ['preview', 't1', 'src/cart.js']);
});

test('메인: 파일은 터미널을 연 폴더에서만, 로그인 정보 폴더를 빼고 찾고, 붙여넣기는 방금 누른 창에서만', () => {
  const main = fs.readFileSync(path.join(app, 'electron/main.mjs'), 'utf8');
  assert.match(main, /const terminalFile = \(entry, raw\) => \{ needUser\(\); return homeFolderFile\(\{ cwd: entry\.launch\.cwd, protect: orchestrator\.solo\.protectDirs\(\) \}, /);
  for (const ch of ['paste', 'files', 'filePreview', 'fileReveal', 'fileOpen']) {
    const at = main.indexOf(`handle('terminal:${ch}'`);
    assert.ok(at > 0, ch);
    assert.match(main.slice(at, main.indexOf("\nhandle(", at + 5)), /\{ terminal: true \}\);/, `${ch}: 자기 창에서 연 터미널만`);
  }
  assert.match(main, /if \(entry\.exited \|\| Date\.now\(\) - \(windowInput\.get\(entry\.owner\) \|\| 0\) > INPUT_WINDOW_MS\) return false;\n  entry\.owner\.paste\(\);/);
});

// 답이 써지는 동안 본 긴 코드는 41번째 줄에서도, 답이 끝나 기록 줄로 바뀔 때도 접히지 않아요. 탭을 닫았다 나중에 다시 열면 접혀 있어요.
// (실제로 읽던 코드가 24줄로 접히며 화면이 한 번에 283px 줄었음.) Mac 과 폰이 같은 부품(lib/markdown.jsx)을 써요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { miniDom } from './support/miniDom.mjs';
import { setLocale } from '../core/i18n/index.mjs';

setLocale('ko');
const app = new URL('../', import.meta.url).pathname;
const dir = fs.mkdtempSync(path.join(app, 'test', '.tmp-code-fold-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const channels = [];
globalThis.MessageChannel = class extends globalThis.MessageChannel { constructor() { super(); channels.push(this); } };
after(() => { for (const { port1, port2 } of channels) { port1.close(); port2.close(); } });
const out = path.join(dir, 'b.mjs');
await build({
  stdin: { contents: `export { default as React, act } from 'react'; export { createRoot } from 'react-dom/client'; export { CodeRow, KeepCodes, Markdown } from './src/lib/markdown.jsx';`, resolveDir: app, loader: 'jsx' },
  outfile: out, bundle: true, format: 'esm', platform: 'node', jsx: 'automatic', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'text' },
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
const dom = miniDom();
dom.view.window = dom.view;
for (const [k, v] of Object.entries({ window: dom.view, document: dom.doc, IS_REACT_ACT_ENVIRONMENT: true, HTMLElement: class {}, Element: class {}, Node: class {} })) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
const { React, act, createRoot, CodeRow, KeepCodes, Markdown } = await import(pathToFileURL(out).href);
const h = React.createElement;
const code = (n, name = 'a') => `코드예요.\n\n\`\`\`js\n${Array.from({ length: n }, (_, i) => `const ${name}${i} = ${i};`).join('\n')}`;
const has = (box, i, name = 'a') => box.textContent.includes(`const ${name}${i} = ${i};`);
async function view(el) {
  const box = dom.container();
  const root = createRoot(box);
  const draw = (x) => act(async () => root.render(x));
  await draw(el);
  return { box, draw, end: () => act(async () => root.unmount()) };
}
const live = (n, name) => h(Markdown, { key: 'live', chunked: true, streaming: true, text: code(n, name) });
const done = (n, name) => h(Markdown, { key: 'done', chunked: true, text: `${code(n, name)}\n\`\`\`\n\n끝이에요.` });

test('써지는 동안 40줄을 넘어도, 끝나서 기록 줄로 바뀌어도 펼친 채', async () => {
  const v = await view(live(30));
  await v.draw(live(41));
  assert.ok(has(v.box, 40) && has(v.box, 24), '41번째 줄에서 접히지 않음');
  await v.draw(live(60));
  await v.draw(done(60)); // 진행 중 줄이 사라지고 기록 줄이 새로 그려짐
  assert.ok(has(v.box, 59), '끝난 순간 접히지 않음');
  await v.end();
});

test('마지막 줄들이 드러나기 전에 끝나도 이어받고, 사람이 접은 코드는 접힌 채', async () => {
  const v = await view(live(50, 'b'));
  await v.draw(done(60, 'b'));
  assert.ok(has(v.box, 59, 'b'));
  await v.end();
  const w = await view(live(60, 'c'));
  const find = (el) => (el.className === 'code-more' || el.getAttribute?.('class') === 'code-more' ? el : [...(el.childNodes || [])].map(find).find(Boolean));
  const more = find(w.box);
  await act(async () => more[Object.keys(more).find((k) => k.startsWith('__reactProps$'))].onClick());
  assert.ok(!has(w.box, 59, 'c'));
  await w.draw(done(60, 'c'));
  assert.ok(!has(w.box, 59, 'c'), '접은 채로');
  await w.end();
});

test('지난 기록은 그대로 접혀 있고, 끝난 답을 나중에 다시 열어도 접혀 있음', async (t) => {
  const old = await view(done(60, 'd'));
  assert.ok(!has(old.box, 30, 'd') && old.box.textContent.includes('60줄'));
  await old.end();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const v = await view(live(60, 'e'));
  await v.draw(done(60, 'e'));
  await v.end();
  t.mock.timers.tick(5001);
  t.mock.timers.reset();
  const again = await view(done(60, 'e'));
  assert.ok(!has(again.box, 30, 'e'));
  await again.end();
});

test('대화 화면이 떠 있는 동안: 화면 밖으로 나가 치워졌다가 한참 뒤 돌아와도 펼친 채, 접은 것은 접힌 채. 다른 화면에서는 접혀 있음', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pane = (row) => h(KeepCodes, null, row);
  const v = await view(pane(live(60, 'f')));
  await v.draw(pane(done(60, 'f')));
  await v.draw(pane(null)); // 가상 목록이 줄을 치움
  t.mock.timers.tick(5001);
  await v.draw(pane(done(60, 'f')));
  assert.ok(has(v.box, 59, 'f'));
  const more = (el) => (el.className === 'code-more' || el.getAttribute?.('class') === 'code-more' ? el : [...(el.childNodes || [])].map(more).find(Boolean));
  const press = () => act(async () => { const b = more(v.box); b[Object.keys(b).find((k) => k.startsWith('__reactProps$'))].onClick(); });
  await press();
  await v.draw(pane(null));
  await v.draw(pane(done(60, 'f')));
  assert.ok(!has(v.box, 59, 'f'), '사람이 접은 것');
  await press();
  const other = await view(pane(done(60, 'f')));
  assert.ok(!has(other.box, 59, 'f'), '다른 탭');
  await other.end();
  await v.end();
});

test('짧은 코드를 막 본 뒤에 여는, 첫머리가 같은 다른 긴 코드는 접힌 채', async () => {
  const v = await view(live(3, 'g'));
  await v.end();
  const old = await view(done(60, 'g'));
  assert.ok(!has(old.box, 50, 'g'));
  await old.end();
});

// 줄마다 이름이 있는 대화 화면: rows = [[이름, 요소]], known: 화면이 아는 줄(가상 목록이 그리지 않은 것도)
const log = (rows, known = rows.map(([id]) => id)) => h(KeepCodes, { rows: known.map((id) => ({ id })) }, rows.map(([id, el]) => h(CodeRow.Provider, { key: id, value: id }, el)));
const opened = (box, name) => box.textContent.split(`const ${name}59 = 59;`).length - 1;
const buttons = (el) => (el.className === 'code-more' || el.getAttribute?.('class') === 'code-more' ? [el] : [...(el.childNodes || [])].flatMap(buttons));
const pressAt = (box, i) => act(async () => { const b = buttons(box)[i]; b[Object.keys(b).find((k) => k.startsWith('__reactProps$'))].onClick(); });

test('같은 긴 코드가 두 답에 있으면, 치워졌다 돌아와도 펼친 것만 펼친 채', async () => {
  const a = ['a', done(60, 'i')], b = ['b', done(60, 'i')], ids = ['a', 'b'];
  const v = await view(log([a, b]));
  await pressAt(v.box, 0);
  assert.equal(opened(v.box, 'i'), 1);
  await v.draw(log([a], ids));
  await v.draw(log([a, b]));
  assert.equal(opened(v.box, 'i'), 1, '펼치지 않은 b 는 접힌 채');
  await v.draw(log([], ids));
  await v.draw(log([b], ids));
  assert.equal(opened(v.box, 'i'), 0, 'b 만 돌아와도');
  await v.draw(log([a, b]));
  assert.equal(opened(v.box, 'i'), 1, 'a 는 펼친 채');
  await v.end();
});

test('한 답 안에 같은 긴 코드가 두 번 있어도 펼친 것만 펼친 채', async () => {
  const twice = h(Markdown, { chunked: true, text: `${code(60, 'j')}\n\`\`\`\n\n${code(60, 'j')}\n\`\`\`\n\n끝이에요.` });
  const v = await view(log([['a', twice]]));
  await pressAt(v.box, 1);
  await v.draw(log([], ['a']));
  await v.draw(log([['a', twice]]));
  assert.deepEqual(buttons(v.box).map((b) => b.getAttribute('aria-expanded')), ['false', 'true']);
  await v.end();
});

test('답이 써지는 동안 처음 그려진 앞 답의 같은 코드는 접힌 채이고, 끝난 답만 이어받음', async () => {
  const v = await view(h(KeepCodes, { rows: [{ id: 'old' }] }, live(60, 'k')));
  await v.draw(h(KeepCodes, { rows: [{ id: 'old' }] }, h(CodeRow.Provider, { key: 'old', value: 'old' }, done(60, 'k')), live(60, 'k')));
  assert.equal(opened(v.box, 'k'), 1, '써지는 답만');
  await v.draw(log([['old', done(60, 'k')], ['new', done(60, 'k')]]));
  assert.deepEqual(buttons(v.box).map((b) => b.getAttribute('aria-expanded')), ['false', 'true']);
  await v.end();
});

test('펼친 것을 기억하는 동안 큰 코드의 글을 들고 있지 않고, 같은 자리의 다른 코드는 펼치지 않음', async (t) => {
  const kept = [];
  const set = Map.prototype.set;
  t.after(() => { Map.prototype.set = set; });
  Map.prototype.set = function (key, value) { if (value && typeof value === 'object' && typeof value.code === 'string' && 'open' in value) kept.push(value); return set.call(this, key, value); };
  const find = (el) => (el.className === 'code-more' || el.getAttribute?.('class') === 'code-more' ? el : [...(el.childNodes || [])].map(find).find(Boolean));
  const page = (n, name, on = true) => h(KeepCodes, { rows: null }, on ? h(CodeRow.Provider, { value: 'r1' }, done(n, name)) : null);
  const v = await view(page(60, 'p'));
  const more = find(v.box);
  await act(async () => more[Object.keys(more).find((k) => k.startsWith('__reactProps$'))].onClick());
  assert.ok(has(v.box, 59, 'p'));
  await v.draw(page(60, 'p', false));
  await v.draw(page(60, 'p'));
  assert.ok(has(v.box, 59, 'p'), '화면 밖에 나갔다 와도 펼친 채');
  assert.ok(kept.length && kept.every((x) => x.code.length < 300), `들고 있는 글 ${Math.max(...kept.map((x) => x.code.length))}자`);
  await v.draw(page(60, 'p', false));
  await v.draw(page(60, 'q')); // 길이가 같은 다른 코드
  assert.ok(!has(v.box, 59, 'q'));
  await v.end();
});

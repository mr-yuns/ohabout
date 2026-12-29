// 글 고치기의 @ 목록이 아래로 열리면 그 글 줄을 다음 글보다 위에 둠(글 줄마다 쌓임이 따로라 목록의 z-index 만으로는 다음 글에 가려요, styles.css contain)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { mountMini } from './support/miniDom.mjs';

const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-mention-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const React = (await import('react')).default;
const { act } = await import('react');
await build({ entryPoints: [src('components/MentionList.jsx')], outfile: path.join(dir, 'out.mjs'), bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.png': 'dataurl', '.svg': 'dataurl' } });
const { default: MentionList } = await import(pathToFileURL(path.join(dir, 'out.mjs')).href);
const h = React.createElement;

test('아래로 열린 동안에만 글 줄을 위로 올리고, 위로 열리거나 닫히면 그대로', async (t) => {
  const page = await mountMini(t, act);
  const was = globalThis.getComputedStyle;
  globalThis.getComputedStyle = (el) => ({ overflowY: /\bthread\b/.test(el.className) ? 'auto' : 'visible', position: 'static' });
  t.after(() => { if (was) globalThis.getComputedStyle = was; else delete globalThis.getComputedStyle; });
  let top = 0;
  const make = page.doc.createElement;
  page.doc.createElement = (tag) => { const n = make(tag); n.getBoundingClientRect = () => ({ left: 0, top: n.className === 'thread' ? 0 : top, width: 200, height: 40 }); n.offsetHeight = 100; n.scrollIntoView = () => {}; Object.defineProperty(n, 'parentElement', { get() { return this.parentNode; } }); return n; };
  const picker = { candidates: [{ userId: 1, name: '김하나' }], pick: 0, setPick() {}, apply() {}, listId: 'l', optionId: (i) => `o${i}` };
  const show = (open) => page.render(h('div', { className: 'msg', key: top }, h('div', { className: 'edit-box' }, open && h(MentionList, { picker, dupNames: new Set(), flip: true }))));
  const raised = () => page.container.querySelector('.msg').getAttribute('data-raised');
  await show(true);
  assert.match(page.container.querySelector('.mention-list').className, /below/);
  assert.equal(raised(), '');
  await show(false);
  assert.equal(raised() ?? null, null);
  top = 500; await show(true);
  assert.doesNotMatch(page.container.querySelector('.mention-list').className, /below/);
  assert.equal(raised() ?? null, null);
});

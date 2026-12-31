// Mac 홈의 달력과 메모장(src/components/HomeBook.jsx): 쓰기·옮기기·겹침·지우기·크게 보기는 폰과 같은 장면(support/memoBook.mjs)으로 보고, 여기서는 Mac 에만 있는 것(메모 없는 서버, 계정 바꾸기, Esc, 시작 목록)을 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import React, { act } from 'react';
import { openScreen } from './support/screen.mjs';
import { bookCases, hearing, memoServer, row, sizing } from './support/memoBook.mjs';
import { dayKey } from '../src/lib/memoDays.js';
import { memoDraftBase } from '../src/lib/memoDraft.js';

const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const out = resolve(root, 'test', `.tmp-homeBook-${process.pid}.mjs`);
test.after(() => rmSync(out, { force: true }));
await build({
  stdin: { contents: "export { default as HomeBook } from './src/components/HomeBook.jsx';", resolveDir: root, loader: 'js' },
  outfile: out, bundle: true, format: 'esm', platform: 'node', packages: 'external', jsx: 'automatic', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' },
});
const { HomeBook } = await import(pathToFileURL(out).href);
const h = React.createElement;
const BASE = memoDraftBase('https://a.example', 7);

let logins = 0;
async function mac(t, server, props = {}) {
  const screen = await openScreen(t, { React, act });
  const hear = hearing(screen);
  const fits = sizing(t);
  const kept = new Map();
  const was = globalThis.localStorage;
  globalThis.localStorage = new Proxy({ getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: (k) => { kept.delete(k); } }, {
    ownKeys: () => [...kept.keys()], getOwnPropertyDescriptor: (_o, k) => (kept.has(k) ? { enumerable: true, configurable: true, value: kept.get(k) } : undefined),
  });
  t.after(() => { if (was === undefined) delete globalThis.localStorage; else globalThis.localStorage = was; });
  screen.view.room = server.mac;
  const told = [];
  let session = logins += 1;
  const w = {
    screen, doc: screen.doc, hear, told, kept, ok: true,
    show: (more = {}) => screen.draw(h(HomeBook, { key: session, session, draftBase: BASE, allowed: () => w.ok, onToast: (text, _x, _y, action) => told.push({ text, ...action }), ...props, ...more })),
    leave: () => screen.draw(h('div')),
    restart: async () => { await w.leave(); session = logins += 1; },
    small: () => screen.run(() => hear('keydown', { key: 'Escape' })),
    fits: (n) => fits(screen, n),
    confirm: () => screen.press('삭제⌘↵'),
  };
  return w;
}
bookCases(test, 'Mac 홈', (t, server) => mac(t, server));

test('메모가 없는 옛 서버: 홈이 비지 않고 달력과 한 줄 안내가 보이고, 메모를 묻지 않아요', async (t) => {
  const server = memoServer();
  server.mac.memoList = () => assert.fail('묻지 않아야 해요');
  const w = await mac(t, server, { memos: false });
  await w.show();
  assert.equal(w.screen.all('.cal-day').length, 42);
  assert.match(w.screen.text(), /이 서버에서는 메모를 사용할 수 없어요\./);
  assert.equal(w.screen.all('textarea').length, 0);
  await w.screen.press('크게 보기');
  await w.small();
  assert.equal(w.screen.all('.cal.big').length, 0);
});

test('계정을 바꾸는 중에는 누를 수 없고 보내지 않아요. 쓰던 글은 앞 계정의 자리에 남고, 그만두면 이어서 저장해요', async (t) => {
  const server = memoServer();
  const w = await mac(t, server);
  await w.show();
  await w.screen.type('textarea', '바꾸기 직전 글');
  w.ok = false;
  await w.show({ switchingAccount: true });
  assert.ok('inert' in w.screen.all('.book')[0].attrs || w.screen.propsOf(w.screen.all('.book')[0]).inert);
  await w.leave();
  assert.deepEqual(server.calls, []);
  assert.equal([...w.kept.keys()].filter((k) => k.startsWith(BASE)).length, 1);
  w.ok = true;
  await w.show();
  await w.screen.settle();
  assert.deepEqual(server.texts(), ['바꾸기 직전 글']);
  assert.equal(w.kept.size, 0);
});

test('시작 목록과 알림 띠는 달력 위에 그대로 보여요', async (t) => {
  const w = await mac(t, memoServer([row('A', '글', { day: dayKey() })]), { start: h('p', { className: 'steps' }, '시작 목록'), strips: h('p', { className: 'strip' }, '연결 띠') });
  await w.show();
  const at = (sel) => { const all = w.screen.all('main')[0].children.map((x) => x); return all.findIndex((x) => x.matches(sel) || x.querySelectorAll(sel).length); };
  assert.ok(at('.strip') < at('.steps') && at('.steps') < at('.cal'), `${at('.strip')} ${at('.steps')} ${at('.cal')}`);
});

test('저장하지 못한 것은 그 메모가 화면에 없을 때만 짧은 알림으로 말해요', async (t) => {
  const server = memoServer([row('A', '글', { day: dayKey() })]);
  const w = await mac(t, server);
  await w.show();
  server.fail = { add: Object.assign(new Error('메모를 더 저장할 수 없어요'), { code: 'too_many' }) };
  await w.screen.on(w.screen.all('.memos-h')[0].querySelector('button'), 'onClick');
  await w.screen.type('textarea', '새 글');
  await w.leave();
  await w.screen.settle();
  assert.deepEqual(w.told.map((x) => x.text), ['메모를 더 저장할 수 없어요']);
  assert.equal(w.kept.size, 1, '글은 이 Mac 에 남아요');
});

test('Mac 의 작은 달력은 늘 짧은 달 이름을 써요(영어 December 가 "Decem…"으로 잘렸음)', () => {
  const css = readFileSync(new URL('../src/components/DayBook.css', import.meta.url), 'utf8');
  const short = /\.cal:not\(\.big\) :is\(([^)]*)\) \.cal-title > b:not\(\.cal-year\)::after \{ content: attr\(data-short\)/.exec(css);
  assert.deepEqual(short?.[1].split(', '), ['.book .cal-h', '.cal-h.away']);
});

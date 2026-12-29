// 새 Mac의 첫 로그인 뒤 0.6초 멈춤(PF-09): 홈이 처음 쓰는 그리기 모양을 로그인 화면이 가만히 있을 때 조각조각 미리 그려 둬요(components/DrawAhead.jsx).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { act } from 'react';
import { mountMini } from './support/miniDom.mjs';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-draw-ahead-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [src('components/DrawAhead.jsx')], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty' } });
const React = (await import('react')).default;
let turn = 0;

// 시계와 손 움직임을 시험이 정해요. 앱을 새로 켠 것처럼 부품을 매번 새로 읽어요
async function open(tt) {
  const ui = await import(`${pathToFileURL(out).href}?${turn += 1}`);
  const m = await mountMini(tt, act);
  let now = 1000;
  const hands = new Map();
  tt.mock.method(performance, 'now', () => now);
  tt.mock.method(window, 'addEventListener', (name, fn) => { hands.set(name, fn); });
  tt.mock.method(window, 'removeEventListener', (name, fn) => { if (hands.get(name) === fn) hands.delete(name); });
  tt.mock.timers.enable({ apis: ['setTimeout'] });
  const go = async (ms) => { for (let i = 0; i < ms; i += 50) { now += 50; await act(async () => { tt.mock.timers.tick(50); }); } };
  const shown = () => m.doc.body.querySelector('.draw-ahead');
  return {
    ui, m, go, shown, hands,
    see: (state) => { m.doc.visibilityState = state; },
    piece: () => { const box = shown(); return box ? box.querySelectorAll('i')[0].className : null; },
    draw: () => m.render(React.createElement(ui.default)), close: () => m.render(null),
  };
}
const NAMES = ['da-bar', 'da-panel', 'da-grad', 'da-badge'];

test('첫 움직임이 끝날 때까지 기다렸다가 네 조각을 하나씩 그리고 빼요. 앱을 켠 뒤 한 번만 해요', async (tt) => {
  const s = await open(tt); s.see('visible');
  await s.draw();
  await s.go(4450);
  assert.equal(s.shown(), null, '로그인 화면의 첫 움직임과 겹치지 않아요');
  const seen = [];
  for (let i = 0; i < 80; i += 1) { await s.go(50); const p = s.piece(); if (p !== (seen.at(-1) ?? null)) seen.push(p); }
  assert.deepEqual(seen, NAMES.flatMap((n) => [n, null]));
  assert.equal(s.hands.size, 0, '다 그리면 손 움직임도 더 듣지 않아요');
  await s.close(); await s.draw(); await s.go(8000);
  assert.equal(s.shown(), null, '다시 붙어도 또 그리지 않아요');
});

test('치거나 가리키는 동안, 창이 안 보이는 동안에는 미뤄요', async (tt) => {
  const s = await open(tt); s.see('visible');
  await s.draw();
  for (let i = 0; i < 40; i += 1) { await s.go(200); s.hands.get(['keydown', 'pointermove', 'pointerdown', 'wheel'][i % 4])(); assert.equal(s.shown(), null); }
  s.see('hidden'); await s.go(3000);
  assert.equal(s.shown(), null, '가려진 창은 그리지 않으니 헛돌지 않게 기다려요');
  s.see('visible'); await s.go(200);
  assert.equal(s.piece(), NAMES[0]);
});

test('도중에 화면이 바뀌면 남은 조각부터 이어서 그려요', async (tt) => {
  const s = await open(tt); s.see('visible');
  await s.draw(); await s.go(4500 + 400);
  await s.close();
  assert.equal(s.hands.size, 0);
  await s.draw(); await s.go(4500);
  assert.equal(s.piece(), NAMES[1]);
});

test('보이지도 눌리지도 읽히지도 않아요', async (tt) => {
  const s = await open(tt); s.see('visible');
  await s.draw(); await s.go(4500);
  assert.equal(s.shown().getAttribute('aria-hidden'), 'true');
  assert.notEqual(s.shown().getAttribute('inert') ?? null, null, '스크롤 칸은 Tab 으로 초점을 받으므로 inert 여야 해요');
  const css = fs.readFileSync(src('drawAhead.css'), 'utf8');
  const box = css.match(/^\.draw-ahead \{([^}]*)\}/m)[1];
  assert.match(box, /pointer-events: none/);
  assert.ok(Number(box.match(/opacity: ([.\d]+)/)[1]) <= 0.004);
});

test('로그인 화면이 견본을 두고, 견본의 흐림은 홈의 막대와 같아요', () => {
  const auth = fs.readFileSync(src('components/Auth.jsx'), 'utf8');
  assert.match(auth, /\{!over && <DrawAhead \/>\}/);
  const blur = (css, sel) => css.slice(css.indexOf(sel)).match(/[^-]backdrop-filter: ([^;]+);/)[1];
  const shell = fs.readFileSync(src('shell.css'), 'utf8');
  const mine = blur(fs.readFileSync(src('drawAhead.css'), 'utf8'), '.da-bar, .da-rail {');
  assert.equal(mine, blur(shell, '.topbar .glass {'));
  assert.equal(mine, blur(shell, '.rail::before {'));
});

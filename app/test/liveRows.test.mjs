// 쓰는 중인 답도 보이는 줄만 그리기(PERF-w7 순위 2): 계산(lib/liveRows.js), 맨 아래 따라가기, 그린 모양(components/LiveRows.jsx)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { AFTER, BEFORE, LIVE_OVERSCAN, LIVE_STEP, anchorDelta, anchorShift, estimatePart, forgetUnrendered, liveWindow, pickAnchor, quantTop, rowUnit, spannedRows, viewTopIn } from '../src/lib/liveRows.js';
import { afterResize, keepFollowing, opensInPlace } from '../src/lib/scrollFollow.js';

// ---------- 그린 모양(서버 그리기): 줄마다 상자 하나, 빈 줄은 상자 안이 비어 숨겨짐
const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-live-rows-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, `export { default as LiveRows } from ${JSON.stringify(new URL('../src/components/LiveRows.jsx', import.meta.url).pathname)};`);
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent' });
const { LiveRows } = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');

const GAP = 8;
const mk = (n, kind = (i) => (i % 2 ? 'run' : 'text')) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, kind: kind(i), text: `글 ${i}` }));
const fixed = (h) => () => h;
const rowsOf = (parts) => parts.filter((p) => p.i !== undefined).map((p) => p.i);
// 그렸을 때의 흐름 길이: 빈 칸 + (그린 줄 unit − gap) + 칸 사이 gap
const flowLen = (parts, unit, gap = GAP) => parts.reduce((x, p) => x + (p.gap !== undefined ? p.gap : unit - gap), 0) + gap * (parts.length - 1);

test('따라가는 중: 화면을 읽지 않고 답의 끝(맨 아래)부터 보이는 높이 + overscan 만 그려요', () => {
  const items = mk(400);
  const w = liveWindow({ items, unit: fixed(50), follow: true, clientH: 600, gap: GAP });
  const rows = rowsOf(w.parts);
  assert.equal(rows.at(-1), 399, '맨 끝 줄(새 글이 붙는 곳)은 늘 그림');
  assert.ok(rows.length <= Math.ceil((600 + LIVE_OVERSCAN * 2) / 50) + 2, `${rows.length}줄만`);
  assert.equal(w.parts[0].gap, w.offsets[rows[0]] - GAP, '위는 (unit 합 − gap) 빈 칸 하나');
  assert.equal(flowLen(w.parts, 50), w.total - GAP, '전체 길이는 전부 그렸을 때와 같음(스크롤 막대·맨 아래 자리 그대로)');
  // 새 줄이 붙어도 끝은 그려져 있음
  const more = liveWindow({ items: mk(401), unit: fixed(50), follow: true, clientH: 600, gap: GAP });
  assert.equal(rowsOf(more.parts).at(-1), 400);
});

test('짧은 답·처음(보이는 높이를 아직 모름)은 예전처럼 모두 그려요', () => {
  assert.deepEqual(rowsOf(liveWindow({ items: mk(10), unit: fixed(50), follow: true, clientH: 600, gap: GAP }).parts), [...Array(10).keys()]);
  assert.deepEqual(rowsOf(liveWindow({ items: mk(300), unit: fixed(50), follow: true, clientH: 0, gap: GAP }).parts).length, 300);
  assert.equal(liveWindow({ items: mk(300), unit: fixed(50), follow: false, clientH: 600, view: null, gap: GAP }).parts.length, 300, '위로 올렸는데 자리를 아직 안 읽었으면 모두');
});

test('위로 올려 읽는 중: 읽은 자리 둘레만 그리고, 아래 새 줄은 빈 칸(맨 아래로 끌려가지 않음)', () => {
  const items = mk(400);
  const w = liveWindow({ items, unit: fixed(50), follow: false, clientH: 600, view: { top: 5000, height: 600 }, gap: GAP });
  const rows = rowsOf(w.parts);
  assert.ok(rows[0] <= (5000 - LIVE_OVERSCAN) / 50 && rows.at(-1) >= (5600 + LIVE_OVERSCAN) / 50 - 1);
  assert.ok(rows.at(-1) < 399, '끝 줄은 그리지 않음');
  assert.ok(w.parts.at(-1).gap > 0);
  assert.equal(flowLen(w.parts, 50), w.total - GAP);
});

test('찾는 말이 든 줄·승인 카드(keep)는 화면 밖이어도 그려요', () => {
  const items = mk(400);
  const w = liveWindow({ items, unit: fixed(50), follow: true, clientH: 600, keep: new Set(['p3', 'p100']), gap: GAP });
  const rows = rowsOf(w.parts);
  assert.ok(rows.includes(3) && rows.includes(100));
  assert.equal(flowLen(w.parts, 50), w.total - GAP);
});

test('빈 줄(그리는 것 없음)은 높이 0: 빈 칸 셈에서도 자리·간격을 차지하지 않아요', () => {
  assert.equal(rowUnit(0, false, GAP), 0);
  assert.equal(rowUnit(30, true, GAP), 38);
  assert.equal(rowUnit(0, true, GAP), 0, '숨은 상자');
  assert.equal(estimatePart({ kind: 'text', text: '  ' }, GAP), 0);
  const items = mk(300, (i) => (i % 3 === 0 ? 'text' : 'run')).map((p, i) => (i % 3 === 0 ? { ...p, text: ' ' } : p));
  const unit = (p) => (p.kind === 'text' ? 0 : 50);
  const w = liveWindow({ items, unit, follow: true, clientH: 600, gap: GAP });
  // 흐름 길이: 그린 줄 중 빈 줄은 상자가 없어(display: none) 칸으로 세지 않음
  const shown = w.parts.filter((p) => p.gap !== undefined || unit(items[p.i]) > 0);
  const len = shown.reduce((x, p) => x + (p.gap !== undefined ? p.gap : 50 - GAP), 0) + GAP * (shown.length - 1);
  assert.ok(Math.abs(len - (w.total - GAP)) < 0.001);
});

test('보던 자리 지키기: 위에 통째로 있는 줄이 처음 잰 값으로 바뀐 만큼만 옮기고, 따라가는 중·실제로 자란 줄은 그대로', () => {
  const offsets = [0, 100, 200, 300, 400];
  const changes = [{ i: 0, d: 20, fresh: true }, { i: 1, d: -5, fresh: true }, { i: 2, d: 30, fresh: false }, { i: 3, d: 7, fresh: true }];
  assert.equal(anchorShift(changes, offsets, 250, false), 15, '줄 0·1(위에 통째로)만, 줄 2 는 실제로 자람, 줄 3 은 보이는 자리 아래');
  assert.equal(anchorShift(changes, offsets, 250, true), 0);
  assert.equal(anchorShift(changes, offsets, null, false), 0);
  assert.equal(quantTop(1234), Math.floor(1234 / LIVE_STEP) * LIVE_STEP);
  assert.equal(quantTop(-3), 0);
});

test('맨 아래 따라가기: 맨 아래면 따라가고, 사용자가 위로 올리면 멈추고, 내용이 늘며 생긴 움직임은 그대로예요', () => {
  assert.equal(keepFollowing({ follow: true, gap: 0, up: false, user: false }), true);
  assert.equal(keepFollowing({ follow: true, gap: 300, up: true, user: true }), false, '사용자가 위로 올림');
  assert.equal(keepFollowing({ follow: true, gap: 300, up: true, user: false }), true, '빈 칸이 줄 높이로 바뀌며 생긴 움직임은 위로 올린 것이 아님');
  assert.equal(keepFollowing({ follow: false, gap: 10, up: false, user: true }), true, '맨 아래로 돌아오면 다시 따라감(맨 아래로 단추도 같음)');
  assert.equal(keepFollowing({ follow: false, gap: 500, up: false, user: false }), false);
});

test('그린 모양: 처음엔 모든 줄을 순서대로 줄 상자에 담고, 그리지 않는 줄(null)은 빈 상자예요', () => {
  const items = mk(5);
  const scroll = { list: { current: null }, stick: { current: true }, sync() {} };
  const html = renderToStaticMarkup(React.createElement(LiveRows, { items, scroll, render: (p, i) => (i === 2 ? null : React.createElement('div', { className: 'part' }, p.text)) }));
  assert.match(html, /^<div class="parts">/);
  assert.equal((html.match(/class="live-row"/g) || []).length, 5);
  assert.match(html, /<div class="live-row" data-row="p2"><\/div>/);
  assert.match(html, /<div class="live-row" data-row="p4"><div class="part">글 4<\/div><\/div>/);
  assert.doesNotMatch(html, /live-spacer/);
});

test('CSS: 줄 상자는 예전 쌓기(flex 열)와 같고 빈 상자는 숨어요', () => {
  const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.live-row \{ display: flex; flex-direction: column; min-width: 0; \}/);
  assert.match(css, /\.live-row:empty \{ display: none; \}/);
  assert.match(css, /\.ai-reply \{ display: flex; flex-direction: column;/);
});

test('보던 자리 읽기: 첫 줄이 빈 글이라 숨어 있어도 답 상자 위 끝에서 재요(따라가기가 꺼지지 않게)', () => {
  const rect = (top) => ({ getBoundingClientRect: () => ({ top }) });
  const reply = { ...rect(-2000), firstElementChild: rect(0) }; // 숨은 첫 줄은 자리 0
  assert.equal(viewTopIn(rect(100), reply), 2100);
  const src = fs.readFileSync(new URL('../src/components/LiveRows.jsx', import.meta.url), 'utf8');
  assert.match(src, /viewTopIn\(el, box\.current\.parentElement\)/);
  assert.doesNotMatch(src, /firstElementChild/);
});

test('고르는 동안 붙잡는 줄: 고른 범위가 걸친 줄만(한 단어면 그 줄 하나)', () => {
  const items = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id }));
  assert.deepEqual([...spannedRows(items, 'c', 'c')], ['c']);
  assert.deepEqual([...spannedRows(items, 'b', 'd')], ['b', 'c', 'd']);
  assert.deepEqual([...spannedRows(items, 'e', 'b')], ['b', 'c', 'd', 'e']); // 거꾸로 골라도
  assert.deepEqual([...spannedRows(items, BEFORE, 'b')], ['a', 'b']); // 기록에서부터 고름
  assert.deepEqual([...spannedRows(items, 'e', AFTER)], ['e', 'f']);
  assert.deepEqual([...spannedRows(items, 'x', 'b')], []);
  assert.deepEqual([...spannedRows([{ id: 1 }, { id: 2 }, { id: 3 }], '1', '2')], [1, 2]); // data-row 는 글자
  const src = fs.readFileSync(new URL('../src/components/LiveRows.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /for \(const id of s\.rendered\b[^\n]*\) s\.held\.add/); // 그려진 줄 전부를 붙잡지 않음
});

test('폭이 바뀌면 그려지지 않은 줄의 잰 높이는 버려요', () => {
  const units = new Map([['a', 40], ['b', 300], ['c', 60]]);
  forgetUnrendered(units, new Set(['c']));
  assert.deepEqual([...units.keys()], ['c']);
  const src = fs.readFileSync(new URL('../src/components/LiveRows.jsx', import.meta.url), 'utf8');
  assert.match(src, /forgetUnrendered\(s\.units, /);
});

test('기록으로 넘어갈 때 읽던 글을 같은 자리에 둬요', () => {
  const nodes = [{ text: '위에 지나간 글입니다', top: -400, bottom: -380 }, { text: '짧음', top: -5, bottom: 10 }, { text: '지금 읽는 문단의 첫 줄입니다', top: 12, bottom: 30 }];
  assert.deepEqual(pickAnchor(nodes), { text: '지금 읽는 문단의 첫 줄입니다', top: 12 });
  assert.equal(pickAnchor([{ text: '다 지나감 다 지나감', top: -50, bottom: -1 }]), null);
  assert.equal(anchorDelta([-900, 312, 2000], 12), 300); // 가장 가까운 같은 글로
  assert.equal(anchorDelta([], 12), null);
  const chat = fs.readFileSync(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8');
  assert.match(chat, /anchorDelta\(/);
});

test('내가 펼치거나 접은 뒤: 누른 줄을 제자리에 두고(맨 아래로 끌고 가지 않음), 늘어난 만큼을 "새 내용"으로 말하지 않음', () => {
  assert.equal(afterResize({ follow: true, grew: true, opened: false }), 'bottom', '새 말이 오면 따라감');
  assert.equal(afterResize({ follow: false, grew: true, opened: false }), 'new');
  assert.equal(afterResize({ follow: false, grew: false, opened: false }), '');
  for (const follow of [true, false]) assert.equal(afterResize({ follow, grew: true, opened: true }), 'hold');
  // 그 자리에서 펼치는 단추만: 메뉴·판을 여는 단추와 다른 단추는 아님
  const at = (sel) => ({ closest: (q) => (q.split(',').some((x) => x.trim() === sel) ? {} : null) });
  assert.equal(opensInPlace(at('[aria-expanded]:not([aria-haspopup])')), true);
  assert.equal(opensInPlace(at('.turn-more')), true, '"N개 더 보기"');
  assert.equal(opensInPlace(at('summary')), true, '접은 칸(details): 실패 줄의 [자세히], 답 안의 접는 칸');
  assert.equal(opensInPlace(at('button')), false);
  assert.equal(opensInPlace(null), false);
  const chat = readFileSync(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8');
  assert.match(chat, /className="ai-log" ref=\{list\} onScroll=\{onScroll\} onClickCapture=\{onOpenInPlace\}/);
  const phone = readFileSync(new URL('../../mobile/src/ui/AiParts.jsx', import.meta.url), 'utf8');
  assert.match(phone, /ref=\{scroller\} onScroll=\{onScroll\} onClickCapture=\{onOpenInPlace\}/);
});

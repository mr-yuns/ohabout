// 긴 기록의 보이는 줄만 그리기(PR 5): 계산(빈 칸 높이·늘 그릴 줄·찾기 대상)과 그린 모양(화면 밖 찾기 대상도 그려짐)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { Heights } from '../src/lib/virtualList.js';
import { OVERSCAN, UNIT_GAP, VIRTUAL_MIN, entryLayout, estimateEntry, matchIds, virtualParts } from '../src/lib/virtualHistory.js';

// ---------- 그린 모양
const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-virtual-history-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, [`export { default as VirtualRows } from ${JSON.stringify(new URL('../src/components/VirtualRows.jsx', import.meta.url).pathname)};`].join('\n'));
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty' } });
globalThis.window = globalThis.window || { addEventListener() {}, removeEventListener() {} };
const m = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');


const mk = (n, extra = {}) => Array.from({ length: n }, (_, i) => ({ id: `e${i}`, type: i % 2 ? 'ai' : 'me', text: `line ${i}`, ...(extra[i] || {}) }));
const flat = (entries, h = 100) => ({ get: () => h, entries });

test('virtualParts: 보이는 범위만 그리고 앞뒤는 (줄 높이 합 − gap) 높이의 빈 칸', () => {
  const entries = mk(300);
  const { offsets, total } = entryLayout(entries, flat(entries, 100));
  assert.equal(total, 30000);
  const { parts, start, end } = virtualParts(entries, offsets, { top: 15000, height: 800 }, new Set(), 20, 0);
  assert.equal(parts[0].gap, offsets[start] - 20);
  const rows = parts.filter((p) => p.i !== undefined).map((p) => p.i);
  assert.deepEqual(rows, Array.from({ length: end - start + 1 }, (_, k) => start + k));
  assert.equal(parts.at(-1).gap, total - offsets[end + 1] - 20);
  // 흐름 전체 길이: 빈 칸 높이 + 그린 줄 높이(unit − gap) + 칸 사이 gap = 전부 그렸을 때(Σ unit − gap)
  const flow = parts.reduce((x, p) => x + (p.gap !== undefined ? p.gap : 100 - 20), 0) + 20 * (parts.length - 1);
  assert.equal(flow, total - 20);
});

test('virtualParts: 늘 그릴 줄(keep)은 화면 밖이어도 제자리에 그리고 그 사이는 빈 칸', () => {
  const entries = mk(300);
  const { offsets } = entryLayout(entries, flat(entries, 100));
  const { parts } = virtualParts(entries, offsets, { top: 29100, height: 800 }, new Set(['e5', 'e120']), 20, 0);
  const rows = parts.filter((p) => p.i !== undefined).map((p) => p.i);
  assert.ok(rows.includes(5) && rows.includes(120) && rows.includes(299));
  assert.deepEqual(rows, [...rows].sort((a, b) => a - b), '줄 번호 순');
  assert.ok(parts[0].gap > 0 && parts[1].i === 5, '맨 앞 0~4 줄은 빈 칸으로');
  const at = (i) => parts.findIndex((p) => p.i === i);
  assert.ok(parts[at(5) + 1].gap > 0, '두 줄 사이는 빈 칸');
  // 숫자가 아닌 이름도 문자열로 견줌
  const num = [{ id: 7, type: 'me', text: 'a' }, ...mk(200)];
  const lay = entryLayout(num, flat(num, 50));
  assert.ok(virtualParts(num, lay.offsets, { top: 9000, height: 400 }, new Set(['7']), 20, 0).parts.some((p) => p.i === 0));
});

test('virtualParts: 전부 화면 밖이면 빈 칸 하나, 전부 안이면 빈 칸 없음', () => {
  const entries = mk(5);
  const { offsets } = entryLayout(entries, flat(entries, 100));
  const all = virtualParts(entries, offsets, { top: 0, height: 600 }, new Set(), 20);
  assert.deepEqual(all.parts.map((p) => p.i), [0, 1, 2, 3, 4]);
  assert.equal(virtualParts([], [0], { top: 0, height: 10 }).parts.length, 0);
});

test('matchIds: 접힌 칸(도구 출력·생각) 안의 찾는 말도 그 줄을 늘 그릴 줄로', () => {
  const entries = mk(150, {
    7: { text: 'needle in text' },
    40: { parts: [{ kind: 'tool', label: 'Bash', output: 'a NEEDLE here' }] },
    90: { command: 'run needle' },
  });
  assert.deepEqual([...matchIds(entries, 'needle')], ['e7', 'e40', 'e90']);
  assert.equal(matchIds(entries, '  ').size, 0);
  assert.equal(matchIds(entries, 'zzz').size, 0);
});

test('estimateEntry·Heights: 잰 값이 있으면 그것, 없으면 길이에 따른 어림값(간격 포함)', () => {
  assert.ok(estimateEntry({ type: 'me', text: 'hi' }) > UNIT_GAP);
  assert.ok(estimateEntry({ type: 'ai', text: 'x'.repeat(4000) }) > estimateEntry({ type: 'ai', text: 'x' }));
  const h = new Heights(estimateEntry);
  const e = { id: 'a', type: 'ai', text: 'x' };
  assert.equal(h.get(e, 0), estimateEntry(e));
  h.set(e, 321, 0);
  assert.equal(h.get(e, 0), 321);
  assert.equal(VIRTUAL_MIN, 120);
  assert.ok(OVERSCAN >= 400);
});

test('VirtualRows: 맨 아래부터 그리고, 찾기 대상(keep)은 화면 밖이어도 그림 / 빈 칸은 aria-hidden', () => {
  const entries = mk(400);
  const scroll = { list: { current: null }, stick: { current: true }, sync() {} };
  const row = (e) => React.createElement('div', { key: e.id, className: 'ai-entry-box', 'data-eid': e.id }, e.text);
  const draw = (keep) => renderToStaticMarkup(React.createElement(m.VirtualRows, { entries, row, keep, scroll, scopeKey: 's' }));
  const plain = draw(new Set());
  const rendered = (html) => [...html.matchAll(/data-eid="(e\d+)"/g)].map((x) => x[1]);
  const rows = rendered(plain);
  assert.ok(rows.length > 0 && rows.length < 60, `일부만 그림(${rows.length})`);
  assert.equal(rows.at(-1), 'e399', '맨 아래 줄이 그려짐(맨 아래 따라가기)');
  assert.ok(!rows.includes('e3'), '맨 위 줄은 안 그림');
  assert.match(plain, /class="ai-vspacer" aria-hidden="true" style="height:\d+/);
  const withHit = rendered(draw(new Set(['e3', 'e150'])));
  assert.ok(withHit.includes('e3') && withHit.includes('e150') && withHit.includes('e399'), '화면 밖 찾기 대상도 그림');
  assert.equal(withHit.length, rows.length + 2);
  assert.deepEqual(withHit, [...withHit].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))));
});

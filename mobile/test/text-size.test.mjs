// 폰 글씨 크기: 이 기기에만 저장하고(처음은 작게), 첫 그림 전에 html 에 퍼센트로 적용한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TEXT_SIZES, DEFAULT_TEXT_SIZE, cleanTextSize, readTextSize, applyTextSize, saveTextSize } from '../src/ui/textSize.js';
import { ko } from './support/dict.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const memory = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; };
const fakeDoc = () => { const vars = {}; return { vars, documentElement: { style: { setProperty: (k, v) => { vars[k] = v; } } } }; };

test('글씨 크기: 처음은 작게(90%), 모르는 값은 작게로', () => {
  assert.equal(DEFAULT_TEXT_SIZE, 'small');
  assert.deepEqual(TEXT_SIZES.map((s) => [s.value, s.percent]), [['small', 90], ['normal', 100], ['large', 110]]);
  assert.equal(readTextSize(memory()), 'small');
  assert.equal(cleanTextSize('huge'), 'small');
  assert.equal(readTextSize({ getItem: () => { throw new Error('막힘'); } }), 'small');
});

test('글씨 크기: 고르면 이 기기에 남기고 바로 적용, 다시 읽으면 그대로', () => {
  const storage = memory();
  const doc = fakeDoc();
  assert.equal(saveTextSize('large', storage, doc), 'large');
  assert.equal(doc.vars['--text-adjust'], '110%');
  assert.equal(readTextSize(storage), 'large');
  saveTextSize('normal', storage, doc);
  assert.equal(doc.vars['--text-adjust'], '100%');
  assert.equal(applyTextSize(undefined, doc), 90);
  assert.equal(doc.vars['--text-adjust'], '90%');
  assert.doesNotThrow(() => saveTextSize('small', { setItem: () => { throw new Error('가득'); } }, doc));
});

test('글씨 크기: CSS 는 변수로 text-size-adjust 를 받고, 앱은 첫 그림 전에 적용하며, 고르는 곳은 한 줄 세그먼트', () => {
  const css = read('src/mobile.css');
  // 바탕(html) 한 곳 + 글 입력칸은 줄이지 않는 한 곳(16px 아래면 iOS 가 포커스 때 확대)
  assert.equal((css.match(/text-size-adjust/g) || []).length, 2, 'text-size-adjust 는 바탕과 입력칸 두 곳에만');
  assert.match(css, /-webkit-text-size-adjust: var\(--text-adjust, 100%\)/);
  const main = read('src/main.jsx');
  assert.ok(main.indexOf('applyTextSize(readTextSize())') > 0 && main.indexOf('applyTextSize(readTextSize())') < main.indexOf('createRoot('), '렌더 전에 적용');
  const me = read('src/ui/Me.jsx');
  assert.match(me, /aria-label=\{t\('mobile\.me\.textSize'\)\}/);
  assert.equal(ko('mobile.me.textSize'), '글씨 크기');
  assert.deepEqual(TEXT_SIZES.map((s) => ko(`mobile.me.size.${s.value}`)), ['작게', '보통', '크게']);
  assert.match(me, /saveTextSize\(s\.value\)/);
  assert.doesNotMatch(me, /name="theme-mode"|name="text-size"/, '밝기·글씨 크기는 라디오 목록이 아님');
});

// 고르는 부품의 공용 움직임(ui/slide.jsx·ui/slide.css, Mac·폰 공용, 2026-12).
// 소유자: "모델·추론 강도를 고를 때 고른 표시가 툭 옮겨 가요. 밝기처럼 고른 바탕이 옆으로 미끄러지게, Mac·폰 모두 같게."
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-slide-parts-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
const read = (p) => fs.readFileSync(src(p), 'utf8');
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, `export { SLIDE_ITEM, SlideGroup, StepRange } from ${JSON.stringify(src('ui/slide.jsx'))};`);
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent' });
const m = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');
const h = React.createElement;
const draw = (node) => renderToStaticMarkup(node);

test('SlideGroup: 묶음에 slide-group·모양 클래스, 나머지 속성은 그대로, 고른 항목 선택자는 표시 자신을 빼요', () => {
  const html = draw(h(m.SlideGroup, { className: 'svc-filters', role: 'radiogroup', 'aria-label': 'x' }, h('button', { className: 'on', role: 'radio', 'aria-checked': true }, 'a')));
  assert.match(html, /^<div class="slide-group slide-fill svc-filters" role="radiogroup" aria-label="x">/);
  assert.match(draw(h(m.SlideGroup, { as: 'span', variant: 'ring' })), /^<span class="slide-group slide-ring"><\/span>$/);
  // 켜진 표시도 .on 을 가져서, 고른 항목 선택자가 표시를 고르면 표시가 제 자리를 재요
  assert.match(m.SLIDE_ITEM, /^:scope > :is\(\.on, \[aria-checked="true"\], \[aria-selected="true"\]\):not\(\.slide-thumb\)$/);
});

test('StepRange: 보이는 길·채움·손잡이는 따로, 기본 range 는 누르기만, --fill 은 고른 단계의 비율', () => {
  const calls = [];
  const html = draw(h(m.StepRange, { value: 2, max: 4, onChange: (i) => calls.push(i), 'aria-label': '추론 강도', 'aria-valuetext': '높음' }));
  assert.match(html, /^<div class="step-range" style="--fill:0\.5">/);
  assert.match(html, /<span class="step-track" aria-hidden="true"><span class="step-fill"><\/span><\/span><span class="step-lane" aria-hidden="true"><i class="step-knob"><\/i><\/span>/);
  assert.match(html, /<input type="range" min="0" max="4" step="1" aria-label="추론 강도" aria-valuetext="높음" value="2"\/>/);
  assert.match(draw(h(m.StepRange, { value: 0, max: 3, noThumb: true, dim: true, onChange() {} })), /class="step-range dim no-thumb" style="--fill:0"/);
  assert.match(draw(h(m.StepRange, { value: 0, max: 0, onChange() {} })), /style="--fill:0"/, '단계 하나뿐이면 0');
});

test('공용 CSS: 표시·손잡이·채움은 같은 스프링(--dur-spring·--spring), 움직임 줄이기면 바로', () => {
  const css = read('ui/slide.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /\.slide-thumb \{[^}]*transition: transform var\(--dur-spring\) var\(--spring\), width var\(--dur-spring\) var\(--spring\), height var\(--dur-spring\) var\(--spring\), opacity var\(--dur-fast\) var\(--ease-soft\);/);
  assert.match(css, /\.step-knob \{[^}]*transform: translateX\(calc\(var\(--fill, 0\) \* 100%\)\); transition: transform var\(--dur-spring\) var\(--spring\);/);
  assert.match(css, /\.step-fill \{[^}]*transition: width var\(--dur-spring\) var\(--spring\);/);
  // 기본 range 의 손잡이는 움직임을 줄 수 없어 투명하게(누르는 자리만)
  assert.match(css, /\.step-range input\[type=range\]::-webkit-slider-thumb \{[^}]*background: transparent;/);
  // 표시가 켜지면 고른 항목의 원래 바탕(fill·seat)·고리(ring)는 지워 두 번 그리지 않음
  assert.match(css, /\.slide-group:is\(\.slide-fill, \.slide-seat\):has\(> \.slide-thumb\.on\) > :is\(\.on, \[aria-checked="true"\], \[aria-selected="true"\]\):not\(\.slide-thumb\) \{ background: transparent; box-shadow: none; \}/);
  assert.match(css, /\.slide-group\.slide-ring:has\(> \.slide-thumb\.on\) > :is\(\.on, \[aria-checked="true"\], \[aria-selected="true"\]\):not\(\.slide-thumb\) \{ border-color: transparent; box-shadow: none; \}/);
  // 움직임 줄이기: Mac 시스템 설정과 폰 html[data-reduced-motion] 둘 다
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\n  \.step-fill, \.step-knob, \.toggle i, \.switch::after \{ transition: none !important; \}\n\}/);
  assert.match(css, /:where\(html\[data-reduced-motion\]\) :is\(\.step-fill, \.step-knob, \.toggle i\), :where\(html\[data-reduced-motion\]\) \.switch::after \{ transition: none !important; \}/);
  assert.match(read('lib/slideThumb.js'), /matchMedia\('\(prefers-reduced-motion: reduce\)'\)\.matches \|\| document\.documentElement\.hasAttribute\('data-reduced-motion'\)/);
});

test('Mac·폰이 같은 부품과 같은 CSS 를 불러요', () => {
  assert.match(read('ui.jsx'), /export \{ SLIDE_ITEM, SlideGroup, StepRange \} from '\.\/ui\/slide\.jsx';/);
  assert.match(fs.readFileSync(new URL('../../mobile/src/ui/parts.jsx', import.meta.url), 'utf8'), /export \{ SLIDE_ITEM, SlideGroup, StepRange \} from '@app\/ui\/slide\.jsx';/);
  const main = read('main.jsx');
  assert.ok(main.indexOf("import './interact.css';") < main.indexOf("import './ui/slide.css';"), 'Mac: 묶음 모양(interact.css) 다음');
  const phone = fs.readFileSync(new URL('../../mobile/src/main.jsx', import.meta.url), 'utf8');
  assert.ok(phone.indexOf("import './ui/motion.css';") < phone.indexOf("import '@app/ui/slide.css';"), '폰: 움직임 토큰(ui/motion.css) 다음');
  // 이 파일은 Mac 전용 모듈을 부르지 않아요(폰 묶음에 끌려 들어가지 않게)
  assert.deepEqual([...read('ui/slide.jsx').matchAll(/from '([^']+)'/g)].map((x) => x[1]), ['react', '../lib/slideThumb.js']);
});

// 소유자: "추론 강도를 고를 때 손잡이가 툭 옮겨 가요." 기본 range 의 손잡이는 움직임을 줄 수 없어 StepRange 로 그려요.
test('AI 설정의 추론 강도 막대는 StepRange(손잡이·채움이 미끄러짐), 옛 range 손잡이 CSS 는 없음', () => {
  const chat = read('components/AiChat.jsx');
  const bar = chat.slice(chat.indexOf('export function EffortBar'), chat.indexOf('export function modelDefaultEffort'));
  assert.match(bar, /<StepRange value=\{idx\} max=\{steps\.length - 1\} dim=\{isDefault\} noThumb=\{unknown\}/);
  assert.match(bar, /onChange=\{\(i\) => onChange\(effortAt\(steps, i\), true\)\}/);
  assert.match(bar, /onPointerUp=\{\(e\) => isDefault && onChange\(effortAt\(steps, e\.currentTarget\.value\)\)\}/, '기본값 자리를 눌러도 고름');
  assert.doesNotMatch(bar, /<input type="range"/);
  assert.doesNotMatch(read('styles.css'), /\.effort-slider[^{]*::-webkit-slider-thumb|--fill-w/);
});

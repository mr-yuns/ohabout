// 유리 공용 부품(2026-12 글라스 개편, design/glass-redesign): 토큰(오로라·유리 3단계·색·움직임), 투명도·움직임 줄이기, 부품(ui/glass.jsx)의 그림과 접근성.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = fs.mkdtempSync(path.join(here, '.tmp-glass-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const read = (rel) => fs.readFileSync(path.join(here, rel), 'utf8');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');
const tokens = strip(read('../src/theme/tokens.css'));
const glass = strip(read('../src/ui/glass.css'));
async function load() {
  const out = path.join(dir, 'glass.mjs');
  await build({ entryPoints: [path.join(here, '../src/ui/glass.jsx')], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.css': 'empty' } });
  return import(pathToFileURL(out).href);
}
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
const html = (el) => renderToStaticMarkup(el);
const h = React.createElement;

// ---------- 토큰 ----------
const block = (head) => {
  const i = tokens.indexOf(`${head} {`);
  assert.ok(i >= 0, `${head} 없음`);
  return Object.fromEntries([...tokens.slice(tokens.indexOf('{', i) + 1, tokens.indexOf('\n}', i)).matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
};
const light = block(':root');
const dark = { ...light, ...block(':root[data-theme="dark"]') };
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const rgbaOf = (v) => { const m = /^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/.exec(v); assert.ok(m, `rgba 아님: ${v}`); return { c: [m[1], m[2], m[3]].map(Number), a: Number(m[4]) }; };
const over = (top, bottom) => { const { c, a } = rgbaOf(top); return c.map((v, i) => v * a + bottom[i] * (1 - a)); };
const lum = (c) => { const f = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('유리 토큰: 오로라 바탕색·빛 덩어리 네 개, 유리 3단계(옅게·중간·진하게), 흐림 24·채도 170%, 시안 값 그대로(밝게·어둡게)', () => {
  const want = {
    light: { '--aurora-base': '#ffffff', '--aurora-1': '#afc3f7', '--aurora-2': '#bde5d6', '--aurora-3': '#f5cfbf', '--aurora-4': '#d6cbf5', '--glass-soft': 'rgba(255,255,255,.45)', '--glass': 'rgba(255,255,255,.60)', '--glass-strong': 'rgba(255,255,255,.86)', '--rim': 'rgba(20,28,48,.11)', '--ink': '#15181e', '--sub': '#464b55', '--muted': '#5d626b', '--field-line': '#8a8f98', '--dot': '#767b84', '--badge': '#d0343a', '--accent': '#2563d9', '--accent-ink': '#1d50b5' },
    dark: { '--aurora-base': '#0b0d12', '--aurora-1': '#1d2d5e', '--aurora-2': '#12443a', '--aurora-3': '#4a2436', '--aurora-4': '#2e2556', '--glass-soft': 'rgba(255,255,255,.07)', '--glass': 'rgba(24,27,34,.60)', '--glass-strong': 'rgba(20,23,29,.88)', '--rim': 'rgba(255,255,255,.12)', '--ink': '#eef0f3', '--sub': '#c0c5cd', '--muted': '#a3a9b2', '--field-line': '#646a73', '--dot': '#9095a0', '--accent-ink': '#93b6f8' },
  };
  for (const [name, t] of [['light', light], ['dark', dark]]) for (const [k, v] of Object.entries(want[name])) assert.equal(t[k], v, `${name} ${k}`);
  assert.equal(light['--glass-filter'], 'blur(24px) saturate(170%)');
  // 창 바탕(--tray)은 오로라 바탕색 그대로 단색, 앱 안 바탕 그림(--tray-img)은 없음. 빛 덩어리(--aurora-img)는 로그인·처음 설정 화면만
  assert.equal(light['--tray'], light['--aurora-base']);
  assert.equal(dark['--tray'], dark['--aurora-base']);
  assert.equal(light['--tray-img'], 'none');
  assert.equal(light['--aurora-img'].match(/radial-gradient\(/g).length, 4);
  for (const n of [1, 2, 3, 4]) assert.match(light['--aurora-img'], new RegExp(`var\\(--aurora-${n}\\)`));
  assert.equal(light['--glass-line'], light['--rim'], '옛 --glass-line 은 판 테두리(--rim)와 같음');
  assert.equal(dark['--glass-line'], dark['--rim']);
  // 밝게·어둡게 모두 같은 유리 이름을 가짐
  for (const k of ['--glass-soft', '--glass-strong', '--glass-solid', '--glass-soft-solid', '--glass-strong-solid', '--rim', '--rim-solid', '--hi', '--sheen', '--shadow-glass', '--shadow-glass-pop', '--field-line', '--dot', '--shine']) {
    assert.ok(block(':root')[k], `밝게 ${k}`);
    assert.ok(block(':root[data-theme="dark"]')[k], `어둡게 ${k}`);
  }
});

test('밝게는 흰 위에 흰(2026-12 흰 바탕 개편): 창 바탕·불투명 유리·배지 고리는 흰색, 판 테두리와 고른 칸은 흰 바탕 위에서 보이는 옅은 회색', () => {
  assert.equal(light['--tray'], '#ffffff', '밝은 창 바탕은 흰색');
  for (const k of ['--aurora-base', '--glass-soft-solid', '--glass-solid', '--glass-strong-solid', '--rim-solid']) assert.equal(light[k], '#ffffff', k);
  const resolve = (t, v) => { const m = /^var\((--[\w-]+)\)$/.exec(v); return m ? resolve(t, t[m[1]]) : v; };
  // 판 테두리(--rim)는 흰 빛 테두리가 아니라 어두운 색을 옅게 깐 선(흰 바탕 위에서 보임)
  const rim = rgbaOf(resolve(light, light['--rim']));
  assert.ok(rim.c.every((v) => v < 128) && rim.a >= 0.06, `밝게 --rim ${light['--rim']}`);
  // 1배 화면에서도 막대·위 막대 알약·홈 카드 둘레가 또렷하게(round 5): 목록 선(--side-line 9%)보다 진하고 굵은 선(--line-strong 14%)보다 옅게
  const sideLine = rgbaOf(light['--side-line']).a, strong = rgbaOf(light['--line-strong']).a;
  assert.ok(rim.a >= sideLine && rim.a < strong, `밝게 --rim ${rim.a} 는 ${sideLine}~${strong} 사이`);
  // 고른 칸(목록 줄·막대·설정 목차)은 흰 받침 대신 옅은 회색 채움이고 판 그림자 없음. 어둡게는 예전 그대로 카드색 받침
  for (const k of ['--tray-on', '--glass-on', '--rail-on']) {
    const on = rgbaOf(resolve(light, light[k]));
    assert.ok(on.c.every((v) => v < 128) && on.a > 0, `밝게 ${k}`);
  }
  assert.equal(light['--tray-on-shadow'], 'none');
  assert.equal(light['--glass-on-shadow'], 'none');
  assert.equal(dark['--tray-on'], 'var(--surface)');
  assert.match(dark['--glass-on'], /var\(--glass-strong-solid\)$/);
});

test('밝게 그림자는 중립 회색으로 옅게(round 5): 카드·유리·막대·메뉴 그림자에 푸른 기가 없고 진하기 16% 이하, 입력창 그림자는 그대로', () => {
  for (const k of ['--shadow-card', '--shadow-glass', '--shadow-glass-pop', '--shadow-chrome', '--shadow-menu', '--shadow-pop', '--shadow-soft', '--shadow-thumb', '--shadow-float']) {
    const colors = [...light[k].matchAll(/rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/g)];
    assert.ok(colors.length, `${k} 색 없음`);
    for (const m of colors) {
      assert.ok(m[1] === m[2] && m[2] === m[3], `${k} ${m[0]} 는 중립 회색(푸른 기 없음)`);
      assert.ok(Number(m[4]) <= 0.16, `${k} ${m[0]} 는 옅게`);
    }
  }
  // 카드·유리 판 그림자는 겨우 보이는 정도(가장 진한 층 10% 이하)
  for (const k of ['--shadow-card', '--shadow-glass', '--shadow-chrome']) for (const m of light[k].matchAll(/rgba\([^)]*,\s*([\d.]+)\)/g)) assert.ok(Number(m[1]) <= 0.1, `${k} ${m[0]}`);
  assert.equal(light['--shadow-composer'], '0 1px 2px rgba(20,28,48,.04), 0 6px 18px rgba(20,28,48,.06)', '입력창은 옅은 그림자 그대로');
});

test('떠 있는 메뉴·팝오버(round 5): 밝게는 불투명 흰색·흐림 없음(흰 바탕 위에서 뒤 글자가 비치지 않음), 어둡게는 예전 유리 그대로', () => {
  assert.equal(light['--menu-bg'], '#ffffff');
  assert.equal(light['--menu-filter'], 'none');
  assert.equal(light['--pop-bg'], '#ffffff');
  assert.equal(light['--pop-filter'], 'none');
  assert.equal(dark['--menu-bg'], 'var(--glass-strong)');
  assert.equal(dark['--menu-filter'], 'var(--glass-filter)');
  assert.equal(dark['--pop-bg'], 'var(--glass)');
  const rule = glass.slice(glass.indexOf('.menu, .tip, .msg-actions, .palette {'));
  const body = rule.slice(0, rule.indexOf('}'));
  assert.match(body, /linear-gradient\(var\(--menu-bg\), var\(--menu-bg\)\)/);
  assert.match(body, /backdrop-filter: var\(--menu-filter\)/);
  assert.match(body, /border: 1px solid var\(--rim\)/);
  const shell = read('../src/shell.css');
  assert.match(shell, /\.alerts-pop \{[^}]*background: var\(--pop-bg\); backdrop-filter: var\(--pop-filter\);[^}]*box-shadow: var\(--pop-shadow\);/);
});

test('어둡게는 중립 흑연색: 바탕·카드·글자에 따뜻한 갈색이 남지 않음(옛 #1c1916·#efe9de 없음)', () => {
  const d = block(':root[data-theme="dark"]');
  for (const k of ['--bg', '--panel', '--surface', '--side-bg', '--chip', '--tray']) {
    const [r, g, b] = rgb(d[k]);
    assert.ok(b >= r && b >= g, `${k} ${d[k]} 는 푸른 흑연 쪽(파랑 성분이 가장 큼)`);
  }
  assert.doesNotMatch(tokens, /#1c1916|#efe9de|239,233,222/);
});

test('대비: 진한 유리(가장 진한 빛 덩어리 위) 위 글자 4.5:1, 입력칸 경계 3:1, 빨간 배지 위 흰 숫자 4.5:1, 회색 점은 판과 3:1(밝게·어둡게)', () => {
  for (const [name, t] of [['밝게', light], ['어둡게', dark]]) {
    for (const blob of ['--aurora-base', '--aurora-1', '--aurora-2', '--aurora-3', '--aurora-4']) {
      const panel = over(t['--glass-strong'], rgb(t[blob]));
      for (const fg of ['--ink', '--sub', '--muted', '--accent-ink']) assert.ok(ratio(rgb(t[fg]), panel) >= 4.5, `${name} ${fg} / 진한 유리(${blob}) = ${ratio(rgb(t[fg]), panel).toFixed(2)}`);
      assert.ok(ratio(rgb(t['--field-line']), panel) >= 3, `${name} 입력칸 경계 / 진한 유리(${blob})`);
    }
    assert.ok(ratio(rgb(t['--badge-ink']), rgb(t['--badge'])) >= 4.5, `${name} 배지 숫자`);
    assert.ok(ratio(rgb(t['--dot']), rgb(t['--bg'])) >= 3, `${name} 회색 점`);
  }
});

test('투명도 줄이기: 손쉬운 사용 설정·data-transparency="reduce" 모두 유리 세 단계를 불투명 색으로, 흐림·광택은 끔(밝게·어둡게)', () => {
  const media = tokens.slice(tokens.indexOf('@media (prefers-reduced-transparency: reduce)'));
  assert.ok(tokens.includes('@media (prefers-reduced-transparency: reduce)'));
  const rule = '--glass: var(--glass-solid); --glass-strong: var(--glass-strong-solid); --glass-soft: var(--glass-soft-solid); --glass-filter: none; --sheen: transparent;';
  assert.ok(media.slice(0, media.indexOf('\n}')).includes(`:root, :root[data-theme="dark"] { ${rule} }`));
  assert.ok(tokens.includes(`:root[data-transparency="reduce"], :root[data-theme="dark"][data-transparency="reduce"] { ${rule} }`));
  // 불투명 대체 색은 바탕색 위에 같은 유리를 섞은 색과 거의 같음(2 이하 차이)
  for (const t of [light, dark]) {
    for (const [glassK, solidK] of [['--glass', '--glass-solid'], ['--glass-strong', '--glass-strong-solid'], ['--glass-soft', '--glass-soft-solid']]) {
      const want = over(t[glassK], rgb(t['--aurora-base']));
      rgb(t[solidK]).forEach((c, i) => assert.ok(Math.abs(c - want[i]) <= 2, `${solidK} ${t[solidK]}`));
    }
  }
  // backdrop-filter 를 못 쓰는 곳도 불투명
  assert.match(glass, /@supports not \(\(-webkit-backdrop-filter: blur\(1px\)\) or \(backdrop-filter: blur\(1px\)\)\)/);
});

test('움직임 토큰: 시안 값(떠오름 .45s·40ms, 알약 .5s, Dock .28s ×1.2/×1.08, 숫자 .6s, 빛 .6s, 체크 .5s, 흔들림 .4s, 오로라 34s)', () => {
  const want = { '--dur-rise': '450ms', '--rise-step': '40ms', '--dur-pill': '500ms', '--dur-dock': '280ms', '--dock-scale': '1.2', '--dock-near': '1.08', '--dur-odometer': '600ms', '--odometer-step': '60ms', '--dur-shine': '600ms', '--dur-draw': '500ms', '--dur-shake': '400ms', '--dur-merge': '400ms', '--dur-aurora': '34s', '--dur-ring': '5s' };
  for (const [k, v] of Object.entries(want)) assert.equal(light[k], v, k);
});

test('glass.css 규칙: 굵기 600 이하·둥글기 토큰·넘치는 곡선은 --spring 만·움직임 줄이기에서 모두 멈춤', () => {
  for (const m of glass.matchAll(/font-weight:\s*(\d+)/g)) assert.ok(Number(m[1]) <= 600, m[0]);
  for (const m of glass.matchAll(/border-radius:\s*([^;}]+)/g)) {
    for (const k of m[1].trim().split(/\s+/)) assert.ok(/^var\(--r-[a-z]+\)$|^0$|^50%$|^inherit$/.test(k), `둥글기 ${m[1]}`);
  }
  for (const m of glass.matchAll(/cubic-bezier\(([^)]+)\)/g)) assert.ok(m[1].split(',').map(Number).every((v) => v >= 0 && v <= 1), m[0]);
  assert.doesNotMatch(glass, /linear\(/);
  assert.doesNotMatch(glass, /(^|\n)\s*:root[^{]*\{[^}]*#[0-9a-f]{3,8}/i, '색 토큰은 tokens.css 에만');
  // 움직이는 부품은 모두 움직임 줄이기 목록에(Mac 은 미디어 질의, 폰은 html[data-reduced-motion])
  const reduceMac = glass.slice(glass.indexOf('@media (prefers-reduced-motion: reduce)'));
  const reducePhone = glass.slice(glass.indexOf(':where(html[data-reduced-motion])'));
  for (const sel of ['.aurora > i', '.ring-btn-glow', '.rise', '.shake', '.bell-swing', '.draw-check path', '.code-check', '.count-badge.tick']) {
    assert.ok(reduceMac.includes(sel), `Mac 움직임 줄이기: ${sel}`);
    assert.ok(reducePhone.includes(sel), `폰 움직임 줄이기: ${sel}`);
  }
  for (const sel of ['.code-cells', '.odo-strip', '.slide-thumb.liquid', '.dock-item', '.btn.primary::after']) {
    assert.ok(reduceMac.includes(sel), `Mac 전환 멈춤: ${sel}`);
    assert.ok(reducePhone.includes(sel), `폰 전환 멈춤: ${sel}`);
  }
  // 그려지는 체크는 멈췄을 때도 그려진 모습
  assert.match(reduceMac, /\.draw-check path \{ stroke-dashoffset: 0; \}/);
  // 흐림이 있는 판은 떠오를 때 움직이지 않고 흐려졌다 나타나기만
  assert.match(glass, /\.glass-panel\.rise \{ animation-name: g-fade; \}/);
});

test('Mac·폰이 glass.css 를 화면 CSS 뒤에 읽고, ui.jsx·parts.jsx 가 같은 부품을 다시 내보냄', () => {
  const main = read('../src/main.jsx');
  const at = (k) => main.indexOf(k);
  assert.ok(at("import './ui/glass.css';") > at("import './accountDelete.css';") && at("import './accountDelete.css';") > 0);
  const phone = read('../../mobile/src/main.jsx');
  assert.ok(phone.indexOf("import '@app/ui/glass.css';") > phone.indexOf("import './mobile.css';"));
  const names = 'Aurora, CodeInput, CountBadge, DrawCheck, GlassPanel, LiquidSeg, NewDot, Odometer, RingButton, codeDigits';
  assert.ok(read('../src/ui.jsx').includes(`export { ${names} } from './ui/glass.jsx';`));
  assert.ok(read('../../mobile/src/ui/parts.jsx').includes(`export { ${names} } from '@app/ui/glass.jsx';`));
});

// ---------- 부품 ----------
test('GlassPanel: 단계 클래스(기본 mid)·요소·속성', async () => {
  const { GlassPanel } = await load();
  assert.equal(html(h(GlassPanel, null, 'x')), '<div class="glass-panel glass-mid">x</div>');
  assert.equal(html(h(GlassPanel, { tier: 'strong', as: 'section', className: 'card', 'aria-label': '메모' }, 'y')), '<section class="glass-panel glass-strong card" aria-label="메모">y</section>');
});

test('Aurora: 화면 읽기에 숨고 덩어리 세 개, drift={false} 면 멈춤', async () => {
  const { Aurora } = await load();
  assert.equal(html(h(Aurora)), '<div class="aurora" aria-hidden="true"><i></i><i></i><i></i></div>');
  assert.match(html(h(Aurora, { drift: false })), /class="aurora still"/);
});

test('LiquidSeg: 라디오 묶음, 고른 칸만 Tab 멈춤, 글쇠로 옮김(쓸 수 없는 칸은 건너뜀)', async () => {
  const { LiquidSeg, segKeyIndex } = await load();
  const out = html(h(LiquidSeg, { value: 'dark', onChange() {}, 'aria-label': '밝기', options: [{ value: 'light', label: '밝게' }, { value: 'dark', label: '어둡게' }, { value: 'system', label: '시스템', disabled: true }] }));
  assert.match(out, /^<div role="radiogroup" aria-label="밝기" class="liquid-seg">/);
  assert.match(out, /role="radio" aria-checked="false" tabindex="-1" class="liquid-seg-item"><span>밝게<\/span>/);
  assert.match(out, /role="radio" aria-checked="true" tabindex="0" class="liquid-seg-item on"><span>어둡게<\/span>/);
  assert.match(out, /aria-checked="false" disabled="" tabindex="-1" class="liquid-seg-item"><span>시스템/);
  assert.match(html(h(LiquidSeg, { value: 'a', options: [{ value: 'a', label: 'A' }], size: 'lg', block: true, 'aria-labelledby': 'x' })), /aria-labelledby="x" class="liquid-seg lg block"/);
  const off = [false, false, true, false];
  assert.equal(segKeyIndex('ArrowRight', 1, off), 3, '쓸 수 없는 칸 건너뜀');
  assert.equal(segKeyIndex('ArrowRight', 3, off), 0, '끝에서 처음으로');
  assert.equal(segKeyIndex('ArrowLeft', 0, off), 3);
  assert.equal(segKeyIndex('ArrowUp', 3, off), 1);
  assert.equal(segKeyIndex('Home', 2, [true, false, false]), 1);
  assert.equal(segKeyIndex('End', 0, [false, false, true]), 1);
  assert.equal(segKeyIndex('Enter', 0, off), -1);
});

test('Odometer: 화면 읽기에는 숫자 글, 자리마다 0~9 띠(오른쪽부터 차례), 숫자가 아닌 글자는 그대로, 0 이면 흐림', async () => {
  const { Odometer } = await load();
  const out = html(h(Odometer, { value: 28 }));
  assert.match(out, /^<span class="odometer"><span class="sr-only">28<\/span>/);
  assert.equal((out.match(/class="odo-col"/g) || []).length, 2);
  assert.match(out, /<span class="odo-col" style="--i:1" aria-hidden="true"><span class="odo-strip" style="--d:2"><span>0<\/span><span>1<\/span>/);
  assert.match(out, /<span class="odo-col" style="--i:0" aria-hidden="true"><span class="odo-strip" style="--d:8">/);
  assert.match(html(h(Odometer, { value: '1,204' })), /<span class="odo-sym" aria-hidden="true">,<\/span>/);
  assert.match(html(h(Odometer, { value: 1539 })), /<span class="sr-only">1,539<\/span>/, '네 자리부터 쉼표');
  assert.match(html(h(Odometer, { value: 0 })), /class="odometer is-zero"/);
});

test('배지 두 가지: 빨간 숫자(0 이면 없음·99+·이름)와 회색 점(이름 없으면 화면 읽기에서 숨김)', async () => {
  const { CountBadge, NewDot } = await load();
  assert.equal(html(h(CountBadge, { n: 0 })), '');
  assert.equal(html(h(CountBadge, { n: 3, label: '승인 대기 3개' })), '<span class="count-badge" role="img" aria-label="승인 대기 3개">3</span>');
  assert.equal(html(h(CountBadge, { n: 120, corner: true })), '<span class="count-badge corner">99+</span>');
  assert.equal(html(h(NewDot)), '<span class="new-dot" aria-hidden="true"></span>');
  assert.equal(html(h(NewDot, { label: '새 글', corner: true })), '<span class="new-dot corner" role="img" aria-label="새 글"></span>');
});

test('CodeInput: 실제 입력칸 하나(one-time-code·숫자 자판·자릿수), 칸은 화면 읽기에서 숨김, 맞으면 합쳐지며 체크, 틀리면 aria-invalid', async () => {
  const { CodeInput, codeDigits } = await load();
  const out = html(h(CodeInput, { value: '58a1', onChange() {} }));
  assert.match(out, /^<div class="code-input"><div class="code-cells" aria-hidden="true">/);
  assert.equal((out.match(/class="code-cell[ "]/g) || []).length, 6);
  assert.equal((out.match(/code-cell filled/g) || []).length, 3, '숫자만 남김(58 1)');
  assert.match(out, /<span class="code-cell active" style="--ci:3"><\/span>/, '다음 칠 칸');
  assert.match(out, /<input class="code-field" type="text" inputMode="numeric" pattern="\[0-9\]\*" autoComplete="one-time-code" maxLength="6" spellCheck="false" aria-label="인증번호 6자리" value="581"\/>/);
  assert.doesNotMatch(out, /code-check|aria-invalid/);
  const ok = html(h(CodeInput, { value: '581820', status: 'ok', onChange() {} }));
  assert.match(ok, /class="code-input ok"/);
  assert.match(ok, /<span class="code-check" aria-hidden="true"><svg class="draw-check"/);
  assert.doesNotMatch(ok, /active/);
  const bad = html(h(CodeInput, { value: '111111', status: 'bad', label: '가입 인증번호', describedBy: 'err', onChange() {} }));
  assert.match(bad, /class="code-input bad"/);
  assert.match(bad, /aria-label="가입 인증번호" aria-invalid="true" aria-describedby="err"/);
  assert.match(html(h(CodeInput, { length: 8, value: '', onChange() {} })), /class="code-input long"[\s\S]*maxLength="8"[\s\S]*aria-label="인증번호 8자리"/);
  // 붙여넣기: 띄어쓰기·하이픈·글자는 버리고 자릿수까지
  assert.equal(codeDigits('581 820'), '581820');
  assert.equal(codeDigits('code: 58-18-20-99'), '581820');
  assert.equal(codeDigits('12345678', 8), '12345678');
  assert.equal(codeDigits(null), '');
});

test('RingButton: 돌고 있는 테두리 빛, progress 를 주면 그만큼 찬 고리(0~100 으로 자름)', async () => {
  const { RingButton } = await load();
  const out = html(h(RingButton, { label: '업데이트' }, 'v2'));
  assert.equal(out, '<button type="button" class="ring-btn" aria-label="업데이트"><span class="ring-btn-glow" aria-hidden="true"></span><span class="ring-btn-face">v2</span></button>');
  assert.match(html(h(RingButton, { label: '받는 중 40%', progress: 40.4 })), /data-progress="40" style="--p:40"/);
  assert.match(html(h(RingButton, { label: 'x', progress: 140 })), /data-progress="100"/);
});

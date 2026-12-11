import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const dir = new URL('../src/', import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith('.css'));
const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '');
const css = Object.fromEntries(files.map((f) => [f, strip(readFileSync(new URL(f, dir), 'utf8'))]));
// 색·굵기·괄호 규칙은 하위 폴더(components/ 등)의 CSS 까지 모두 봅니다(글자 크기·둥글기 시험은 예전 범위인 이 폴더 바로 아래 파일만).
const allFiles = readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.css') && f !== 'theme/tokens.css');
const allCss = Object.fromEntries(allFiles.map((f) => [f, strip(readFileSync(new URL(f, dir), 'utf8'))]));
const tokens = strip(readFileSync(new URL('theme/tokens.css', dir), 'utf8')); // 색·그림자·둥글기·움직임 토큰(폰과 공용)

// 글자 크기·둥글기·단추 높이는 :root 토큰으로만 씁니다. 아래만 예외입니다(아주 작은 아바타 속 글자 9px·8.5px, 고정폭 글꼴의 상대 크기 .93em).
const FONT_OK = /^(8\.5px|9px|\.93em)$/;

test('font-size 는 토큰으로만 쓰고, 예외는 아바타·이모지·모바일 제목뿐', () => {
  const bad = [];
  for (const [f, t] of Object.entries(css)) {
    for (const m of t.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      for (const v of m[2].matchAll(/font-size:\s*([^;}]+)/g)) {
        const val = v[1].trim();
        if (val.startsWith('var(--fs-') || val === 'inherit') continue;
        const sel = m[1].trim();
        const exempt = (/\.avatar|\.mono/.test(sel) && FONT_OK.test(val));
        if (!exempt) bad.push(`${f}: ${sel.slice(-60)} { font-size: ${val} }`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

test('border-radius 는 토큰으로만 쓰고, 3px 이하 막대·표시선만 예외', () => {
  const bad = [];
  for (const [f, t] of Object.entries(css)) {
    for (const m of t.matchAll(/border-radius:\s*([^;}]+)/g)) {
      const toks = m[1].trim().split(/\s+/);
      for (const k of toks) {
        if (/^var\(--(r-(sm|md|lg|xl|xxl|pill|in|chrome|panel|card|ctl|chip|key)|cmp-radius)\)$/.test(k) || k === '0' || k === '50%' || k === 'inherit') continue;
        const px = /^(\d+)px$/.exec(k);
        if (px && Number(px[1]) <= 3) continue;
        bad.push(`${f}: border-radius: ${m[1].trim()}`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

test(':root 에 글자 6단계(+로그인 전 화면의 반 단계 3개)·단추 높이 3단계가 정의되고, 옛 둥글기 이름은 공용 둥글기의 별칭', () => {
  const root = css['styles.css'];
  const want = {
    '--fs-2xs': '10.5px', '--fs-xs': '11px', '--fs-xs2': '11.5px', '--fs-sm': '12px', '--fs-sm2': '12.5px', '--fs-md': '13px', '--fs-md2': '13.5px', '--fs-lg': '14px', '--fs-xl': '16px', '--fs-xxl': '22px',
    '--fs-ob': '27px', '--fs-display': '26px', '--fs-stat': '34px', '--fs-glyph': '17px', '--fs-avatar': '24px',
    '--r-pill': '999px', '--h-sm': '28px', '--h-md': '32px', '--h-lg': '40px',
  };
  for (const [k, v] of Object.entries(want)) assert.match(root, new RegExp(`${k}:\\s*${v}\\b`));
  const alias = { '--r-sm': 'chip', '--r-md': 'ctl', '--r-lg': 'card', '--r-xl': 'card', '--r-xxl': 'panel' };
  for (const [k, v] of Object.entries(alias)) assert.match(root, new RegExp(`${k}: var\\(--r-${v}\\)`));
  const shared = { '--r-chrome': '999px', '--r-panel': '20px', '--r-card': '16px', '--r-ctl': '10px', '--r-chip': '6px', '--r-key': '4px' };
  for (const [k, v] of Object.entries(shared)) assert.match(tokens, new RegExp(`${k}:\\s*${v};`));
});

test('반 단계 글자 이름은 xs2·sm2·md2 하나씩이고, 옛 chip·aux·body 는 같은 단계의 별칭', () => {
  const root = css['styles.css'];
  for (const [alias, to] of Object.entries({ chip: 'xs2', aux: 'sm2', body: 'md2' })) assert.match(root, new RegExp(`--fs-${alias}:\\s*var\\(--fs-${to}\\)`));
});

test('모든 var(--fs-*/--r-*/--h-*) 는 정의된 토큰만 부름', () => {
  const all = Object.values(css).join('\n') + tokens;
  const defined = new Set([...all.matchAll(/(--(?:fs|r|h)-[a-z]+):/g)].map((m) => m[1]));
  const used = new Set([...all.matchAll(/var\((--(?:fs|r|h)-[a-z]+)\)/g)].map((m) => m[1]));
  for (const u of used) assert.ok(defined.has(u), `${u} 미정의`);
});

// ---------- 공용 토큰(theme/tokens.css) 규칙 ----------
const COLORISH = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|color-mix\(|radial-gradient\(|linear-gradient\(/;

test('색 토큰은 theme/tokens.css 에서만 정의: 다른 CSS 의 :root 에는 색 값을 가진 변수가 없음', () => {
  const bad = [];
  for (const [f, t] of Object.entries(allCss)) {
    for (const m of t.matchAll(/(?:^|\n)(?:\s*)(:root[^{]*)\{([^{}]*)\}/g)) {
      if (/\s/.test(m[1].trim())) continue; // `:root … .sk` 처럼 부품 안에서만 정하는 값은 대상이 아님
      for (const d of m[2].matchAll(/(--[\w-]+):\s*([^;]+);/g)) if (COLORISH.test(d[2])) bad.push(`${f}: ${m[1].trim()} ${d[1]}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('light-dark( 를 쓰지 않음(폰 iOS 16 의 Safari 가 못 읽음): 밝게는 :root, 어둡게는 :root[data-theme="dark"]', () => {
  assert.doesNotMatch(tokens, /light-dark\(/);
  for (const [f, t] of Object.entries(allCss)) assert.doesNotMatch(t, /light-dark\(/, f);
  assert.match(tokens, /\n:root \{/);
  assert.match(tokens, /\n:root\[data-theme="dark"\] \{/);
  // 밝게·어둡게가 같은 이름을 모두 가짐: 어두운 쪽에만 있는 색 변수가 없음
  const names = (b) => new Set([...b.matchAll(/(--[\w-]+):/g)].map((m) => m[1]));
  const at = tokens.indexOf(':root[data-theme="dark"] {');
  const lightN = names(tokens.slice(0, at));
  for (const n of names(tokens.slice(at, tokens.indexOf('\n}', at)))) assert.ok(lightN.has(n), `${n}: 밝은 값이 없음`);
});

test('글자 굵기는 600 이하(400·500·600)', () => {
  const bad = [];
  for (const [f, t] of Object.entries(allCss)) for (const m of t.matchAll(/font-weight:\s*(\d+)/g)) if (Number(m[1]) > 600) bad.push(`${f}: ${m[1]}`);
  assert.deepEqual(bad, []);
});

test('Pretendard 가변 글꼴을 @font-face 로 연결하고 --font 맨 앞에 둠, Mac·폰이 tokens.css 를 맨 먼저 읽음', () => {
  const fonts = readFileSync(new URL('theme/fonts.css', dir), 'utf8');
  assert.match(fonts, /font-family: 'Pretendard';[\s\S]*PretendardVariable\.woff2[\s\S]*font-weight: 45 920;/);
  assert.match(tokens, /--font: 'Pretendard', /);
  const main = readFileSync(new URL('main.jsx', dir), 'utf8');
  assert.ok(main.indexOf("./theme/tokens.css") > 0 && main.indexOf("./theme/tokens.css") < main.indexOf("./styles.css"));
  assert.match(main, /dataset\.theme = darkQuery\.matches \? 'dark' : 'light'/);
  const phone = readFileSync(new URL('../../mobile/src/main.jsx', import.meta.url), 'utf8');
  assert.ok(phone.indexOf('@app/theme/tokens.css') > 0 && phone.indexOf('@app/theme/tokens.css') < phone.indexOf("./mobile.css"));
});

test('단추(.btn)는 작은 28·보통 32·큰 40 높이 토큰을 씀', () => {
  const t = css['styles.css'];
  assert.match(t, /\.btn\.sm \{ height: var\(--h-sm\)/);
  assert.match(t, /\.btn\.lg \{ height: var\(--h-lg\)/);
  assert.match(t, /height: var\(--h-md\); padding: 0 12px; border-radius: var\(--r-md\); flex: none;/);
  assert.doesNotMatch(t, /\.modal-foot \.btn \{ height: 36px/);
});

test('CSS 괄호 짝이 맞음: 남은 } 하나가 그 뒤의 규칙을 모두 무시하게 만듦', () => {
  for (const [f, s] of Object.entries(allCss)) {
    let depth = 0;
    for (const [i, ch] of [...s.replace(/"[^"\n]*"|'[^'\n]*'/g, '""')].entries()) {
      if (ch === '{') depth += 1;
      else if (ch === '}') { depth -= 1; assert.ok(depth >= 0, `${f}: 짝 없는 } (${i}번째 글자 근처)`); }
    }
    assert.equal(depth, 0, `${f}: 닫히지 않은 {`);
  }
});

test('semantic colors and app row padding have a CSS definition even when a fallback is given', () => {
  const source = [tokens, ...Object.values(allCss)].join('\n');
  const defined = new Set([...source.matchAll(/(--[\w-]+)\s*:/g)].map(m => m[1]));
  const semantic = /var\((--(?:ai-row-pad|(?:ok|danger|bad|warn|accent|ink|muted|sub|line|glass|rim|field-line)(?:-[\w-]+)?))(?=[,)])/g;
  for (const [file, sheet] of Object.entries(allCss)) {
    for (const [, name] of sheet.matchAll(semantic)) assert.ok(defined.has(name), file + ': ' + name);
  }
});

test('both platforms strengthen boundaries and preserve keyboard focus in system contrast modes', () => {
  assert.match(tokens, /@media \(prefers-contrast: more\)/);
  assert.match(tokens, /@media \(forced-colors: active\)/);
  assert.match(allCss['ui/glass.css'], /@media \(forced-colors: active\)[\s\S]*?\.code-input:focus-within[^}]*Highlight/);
});

// 강조색 15종 + 직접 고르기(core/accent.mjs): 정해 둔 색의 대비, 직접 고른 색의 보정, 옛 앱 호환.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ACCENT_BASE, ACCENT_PRESETS, CUSTOM_ACCENT_VARS, DEFAULT_CUSTOM_ACCENT, accentDerived, applyAccent, contrast, customAccent, customAccentVars, isHexColor } from '../core/accent.mjs';
import { THEME_ACCENTS, cleanTheme } from '../core/settings.mjs';
import * as oldSettings from './fixtures/settings.before-accent.mjs';

const css = readFileSync(new URL('../src/theme/tokens.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const body = (head, from = 0) => { const i = css.indexOf(`${head} {`, from); assert.ok(i >= 0, `${head} 없음`); return css.slice(css.indexOf('{', i) + 1, css.indexOf('}', i)); };
const decls = (text) => Object.fromEntries([...text.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
const supportsAt = css.indexOf('@supports not (color: color-mix');
const sel = (mode, accent) => `:root${mode === 'dark' ? '[data-theme="dark"]' : ''}${accent === 'blue' ? '' : `[data-accent="${accent}"]`}`;
const tokens = (mode, accent) => ({ ...decls(body(':root')), ...(mode === 'dark' ? decls(body(':root[data-theme="dark"]')) : {}), ...(accent === 'blue' ? {} : decls(body(sel(mode, accent)))) });
const PRESET_IDS = ACCENT_PRESETS.map((p) => p.value);
const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

test('정해 둔 강조색은 15종이고(직접 선택까지 16칸이라 8칸 두 줄·4칸 네 줄이 꽉 참), 이름·저장 값·CSS 가 같은 목록', () => {
  assert.deepEqual(ACCENT_PRESETS.map((p) => p.label), ['파랑', '남색', '보라', '자주', '핑크', '장미', '빨강', '주황', '갈색', '겨자', '올리브', '초록', '청록', '하늘', '흑연']);
  assert.deepEqual(PRESET_IDS, ['blue', 'indigo', 'violet', 'purple', 'pink', 'rose', 'red', 'orange', 'brown', 'mustard', 'olive', 'green', 'teal', 'sky', 'mono']);
  assert.deepEqual(THEME_ACCENTS, [...PRESET_IDS, 'custom']);
  const inCss = [...css.matchAll(/^:root\[data-accent="(\w+)"\] \{ --accent:/gm)].map((m) => m[1]);
  assert.deepEqual([...new Set(inCss)].sort(), [...PRESET_IDS.filter((a) => a !== 'blue'), 'custom'].sort());
});

test('기준 바탕·글자색 상수가 tokens.css 와 같음(밝게·어둡게)', () => {
  for (const mode of ['light', 'dark']) {
    const t = tokens(mode === 'dark' ? 'dark' : 'light', 'blue');
    const b = ACCENT_BASE[mode];
    assert.equal(t['--bg'], b.bg);
    assert.equal(t['--surface'], b.card);
    assert.equal(t['--ink'], b.ink);
  }
});

for (const mode of ['light', 'dark']) {
  test(`15종 모두 ${mode === 'light' ? '밝게' : '어둡게'}: 채움 위 글자·글자색(카드·옅은 바탕 위) 4.5:1, 채움은 바탕과 3:1 이상`, () => {
    for (const accent of PRESET_IDS) {
      const t = tokens(mode, accent);
      const soft = accentDerived(t['--accent'], mode)['--accent-soft'];
      assert.ok(contrast(t['--on-accent'], t['--accent']) >= 4.5, `${accent} 채움 위 글자 ${contrast(t['--on-accent'], t['--accent']).toFixed(2)}`);
      assert.ok(contrast(t['--accent-ink'], t['--surface']) >= 4.5, `${accent} 글자색/카드`);
      assert.ok(contrast(t['--accent-ink'], t['--bg']) >= 4.5, `${accent} 글자색/바탕`);
      assert.ok(contrast(t['--accent-ink'], soft) >= 4.5, `${accent} 글자색/옅은 바탕 ${contrast(t['--accent-ink'], soft).toFixed(2)}`);
      assert.ok(contrast(t['--accent'], t['--bg']) >= 3, `${accent} 채움/바탕 ${contrast(t['--accent'], t['--bg']).toFixed(2)}`);
    }
  });
}

test('견본 토큰(--sw-*)은 실제 채움 값과 같음', () => {
  for (const mode of ['light', 'dark']) for (const accent of PRESET_IDS) assert.equal(tokens(mode, accent)[`--sw-${accent}`], tokens(mode, accent)['--accent'], `${accent} ${mode}`);
});

test('iOS 16.0·16.1 용 고정색(@supports 블록)이 15종 모두·밝게·어둡게 core/accent.mjs 계산값과 같음', () => {
  const sup = css.slice(supportsAt);
  for (const mode of ['light', 'dark']) for (const accent of PRESET_IDS) {
    const fixed = decls(body(sel(mode, accent), supportsAt));
    const want = accentDerived(tokens(mode, accent)['--accent'], mode);
    for (const [k, v] of Object.entries(want)) {
      assert.ok(fixed[k], `${accent} ${mode} ${k} 없음`);
      if (v.startsWith('#')) rgbOf(v).forEach((c, i) => assert.ok(Math.abs(c - rgbOf(fixed[k])[i]) <= 1, `${accent} ${mode} ${k}: ${fixed[k]} ≠ ${v}`));
      else assert.equal(fixed[k], v, `${accent} ${mode} ${k}`);
    }
  }
  assert.ok(sup.includes('[data-accent="custom"]'));
});

test('직접 고른 색: 경계값에서도 채움 위 글자 4.5:1, 채움은 바탕과 3:1, 글자색은 카드 위 4.5:1(밝게·어둡게)', () => {
  const { light: L, dark: D } = ACCENT_BASE;
  const check = (hex) => {
    const c = customAccent(hex);
    assert.ok(contrast(c.light, c.onL) >= 4.5, `${hex} 밝게 채움 위 글자`);
    assert.ok(contrast(c.light, L.bg) >= 3, `${hex} 밝게 채움/바탕`);
    assert.ok(contrast(c.dark, c.onD) >= 4.5, `${hex} 어둡게 채움 위 글자`);
    assert.ok(contrast(c.dark, D.bg) >= 3, `${hex} 어둡게 채움/바탕`);
    assert.ok(contrast(c.inkL, L.card) >= 4.5, `${hex} 밝게 글자색`);
    assert.ok(contrast(c.inkD, D.card) >= 4.5, `${hex} 어둡게 글자색`);
    return c;
  };
  for (const hex of ['#ffff00', '#000000', '#777777', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#e0527a', '#f5e663', '#8a5a2b']) check(hex);
  for (let r = 0; r < 256; r += 51) for (let g = 0; g < 256; g += 51) for (let b = 0; b < 256; b += 51) check(`#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`);
});

test('직접 고른 색: adjusted(읽기 쉽게 조정했는지)는 이미 읽히는 색이면 false, 너무 밝거나 어두운 색이면 true(기준 계산과 같은 결과)', () => {
  for (const hex of ['#2563d9', '#1a7a4f', '#0e6e77', '#8a5a2b', '#777777']) assert.equal(customAccent(hex).adjusted, false, hex);
  for (const hex of ['#ffff00', '#f5e663', '#ffffff', '#000000', '#e0527a']) assert.equal(customAccent(hex).adjusted, true, hex);
  assert.equal(customAccent('#2563D9').hex, '#2563d9', '대문자는 소문자로');
  // 조정하지 않은 색은 밝게 쪽 채움이 입력 그대로
  assert.equal(customAccent('#2563d9').light, '#2563d9');
  // 너무 밝은 노랑은 밝게 쪽을 어둡게 옮김
  assert.ok(contrast(customAccent('#f5e663').light, ACCENT_BASE.light.on) >= 4.5);
});

test('직접 고른 색: 모양이 틀리면 기본 색으로 계산', () => {
  for (const bad of ['', 'e0527a', '#abc', '#12345g', null, undefined, 5]) assert.equal(customAccent(bad).hex, DEFAULT_CUSTOM_ACCENT);
  assert.equal(isHexColor('#E0527A'), true);
  assert.equal(isHexColor('#e0527'), false);
});

test('직접 고른 색 변수: tokens.css 가 [data-accent="custom"] 에서 모두 이음(밝게 -l · 어둡게 -d), 값은 mix 계산과 일치', () => {
  const vars = customAccentVars('#e0527a');
  assert.deepEqual(Object.keys(vars).sort(), [...CUSTOM_ACCENT_VARS].sort());
  for (const k of CUSTOM_ACCENT_VARS) assert.ok(css.includes(`var(${k}`), `${k} 를 tokens.css 가 쓰지 않음`);
  const c = customAccent('#e0527a');
  assert.equal(vars['--cx-accent-l'], c.light);
  assert.equal(vars['--cx-accent-d'], c.dark);
  assert.equal(vars['--cx-soft-l'], accentDerived(c.light, 'light')['--accent-soft']);
  assert.equal(vars['--cx-soft-d'], accentDerived(c.dark, 'dark')['--accent-soft']);
});

test('applyAccent: 파랑은 속성을 지우고, 정해 둔 색은 속성만, 직접 고른 색은 속성과 변수를 두고, 다른 색으로 바꾸면 변수를 걷어 냄', () => {
  const styles = new Map();
  const root = { dataset: {}, style: { setProperty: (k, v) => styles.set(k, v), removeProperty: (k) => styles.delete(k) } };
  applyAccent(root, 'green');
  assert.equal(root.dataset.accent, 'green');
  assert.equal(styles.size, 0);
  applyAccent(root, 'custom', '#e0527a');
  assert.equal(root.dataset.accent, 'custom');
  assert.equal(styles.size, CUSTOM_ACCENT_VARS.length);
  applyAccent(root, 'indigo', '#e0527a');
  assert.equal(root.dataset.accent, 'indigo');
  assert.equal(styles.size, 0, '직접 고른 색 변수는 걷어 냄');
  applyAccent(root, 'custom', '#e0527a');
  applyAccent(root, 'blue');
  assert.equal(root.dataset.accent, undefined);
  assert.equal(styles.size, 0);
  applyAccent(root, 'custom', 'e0527a');
  assert.equal(root.dataset.accent, undefined, '색이 틀린 custom 은 파랑');
  assert.equal(styles.size, 0);
  assert.doesNotThrow(() => applyAccent(null, 'green'));
});

test('옛 앱 호환: 옛 앱의 정리 규칙(5종)은 새 강조색·직접 고른 색을 파랑으로 보고, 새 앱은 옛 값(violet 등)을 그대로 읽음', () => {
  // test/fixtures/settings.before-accent.mjs: 강조색 9종을 넣기 전 main 의 실제 core/settings.mjs
  const oldClean = oldSettings.cleanTheme;
  assert.deepEqual(oldSettings.THEME_ACCENTS, ['blue', 'violet', 'green', 'teal', 'mono']);
  for (const accent of ['indigo', 'pink', 'red', 'orange', 'sky', 'brown', 'custom']) assert.deepEqual(oldClean({ mode: 'dark', accent, custom: '#e0527a' }), { mode: 'dark', accent: 'blue' }, accent);
  const OLD = oldSettings.THEME_ACCENTS;
  for (const accent of OLD) assert.equal(cleanTheme({ accent }).accent, accent);
  // 옛 앱이 저장한 { mode, accent } 는 custom 없이 와도 깨지지 않음
  assert.deepEqual(cleanTheme({ mode: 'dark', accent: 'teal' }), { mode: 'dark', accent: 'teal' });
  // 알지 못하는 속성값은 CSS 에 규칙이 없어 기본(파랑) 변수가 그대로 보임
  assert.ok(!css.includes('[data-accent="chartreuse"]'));
});

test('색 고르개·16진 입력: 끄는 동안은 미리보기(applyAccent)만, 저장(onChange/set)은 확정 때만(서버 설정 저장 분당 한도)', () => {
  const well = readFileSync(new URL('../src/components/ColorWell.jsx', import.meta.url), 'utf8');
  assert.match(/onChange=\{([^\n]*)\n/.exec(well)?.[1] || '', /onPreview\(hex\)/);
  assert.doesNotMatch(/onChange=\{([^\n]*)\n/.exec(well)?.[1] || '', /onPick/);
  assert.match(well, /el\.addEventListener\('change', done\)/); // 확정은 네이티브 change 이벤트
  for (const [file, save] of [['../src/components/ThemePicker.jsx', 'onChange({ accent'], ['../../mobile/src/ui/Me.jsx', 'set({ accent']]) {
    const src = readFileSync(new URL(file, import.meta.url), 'utf8');
    // 색 칸(ColorWell)의 끄는 동안은 미리보기만, 확정만 저장
    assert.match(src, /<ColorWell [^\n]*onPreview=\{preview\} onPick=\{pick(?:Custom)?\}/, file);
    // 미리보기 함수는 저장을 부르지 않음
    const body = /const preview = \(hex\) => \{([^\n]*)\};/.exec(src)?.[1] || '';
    assert.match(body, /applyAccent\(document\.documentElement, 'custom', hex\)/, file);
    assert.ok(!body.includes(save) && !/pick|set\(\{/.test(body.replace('setLive', '')), `${file} 미리보기가 저장을 부름`);
    // 16진 입력은 입력 중 미리보기, Enter·blur 에서 확정
    assert.match(src, /if \(h\) preview\(h\); \}\} onBlur=\{commitText\} onKeyDown=\{\(e\) => \{ if \(e\.key === 'Enter'\)/, file);
  }
});

test('강조색 칸은 줄을 꽉 채워요: Mac 은 세 곳(막대 창·설정·처음 설정)이 같은 부품으로 8칸 두 줄, 양끝까지 고르게', () => {
  assert.equal((ACCENT_PRESETS.length + 1) % 8, 0, '마지막 줄이 비지 않게');
  const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
  assert.match(read('../src/styles.css'), /\n\.accent-picker \{ display: grid; grid-template-columns: repeat\(8, max-content\);/);
  for (const [file, sel] of [['styles.css', '.theme-pop'], ['settingsPage.css', '.set-accrow'], ['onboarding.css', '.ob']]) {
    const src = read(`../src/${file}`); const at = src.indexOf(`${sel} .accent-picker {`);
    assert.ok(at >= 0, sel); assert.match(src.slice(at, src.indexOf('}', at)), /justify-content: space-between;/, sel);
  }
  for (const f of ['components/Rail.jsx', 'dialogs/Settings.jsx', 'components/Onboarding.jsx']) assert.match(read(`../src/${f}`), /<AccentPicker /, f);
});

// 강조색 계산(Mac·폰·시험이 함께 씀). 정해 둔 15종의 값은 theme/tokens.css 의 [data-accent] 에 있고,
// 직접 고른 색은 여기서 밝게·어둡게 값(채움·글자로 쓸 때·채움 위 글자)과 그것에서 섞어 만든 옅은 바탕 같은 값을 만들어 <html> 에 꽂습니다.
// 채움 위 글자는 4.5:1, 채움은 바탕과 3:1 이 되도록 색의 밝기만 조금 옮기고, 옮겼으면 adjusted 로 알립니다.
// 기준 바탕 값은 tokens.css 의 --bg · --surface · --ink · --on-ink 와 같아야 합니다(test/accent.test.mjs 가 봄).
export const ACCENT_PRESETS = Object.freeze([
  // hangul-ok-start: 옛 한국어 이름표(데이터): 화면은 settings.accent.* 사전으로 그려요(test/accent.test.mjs 가 이 값을 지켜요)
  { value: 'blue', label: '파랑' }, { value: 'indigo', label: '남색' }, { value: 'violet', label: '보라' },
  { value: 'purple', label: '자주' }, { value: 'pink', label: '핑크' }, { value: 'rose', label: '장미' },
  { value: 'red', label: '빨강' }, { value: 'orange', label: '주황' }, { value: 'brown', label: '갈색' },
  { value: 'mustard', label: '겨자' }, { value: 'olive', label: '올리브' }, { value: 'green', label: '초록' },
  { value: 'teal', label: '청록' }, { value: 'sky', label: '하늘' }, { value: 'mono', label: '흑연' },
  // hangul-ok-end
]);
export const ACCENT_CUSTOM_LABEL = '직접 고르기'; // hangul-ok: 옛 한국어 이름표(데이터): 화면은 settings.accent.* 사전으로 그려요(test/accent.test.mjs 가 이 값을 지켜요)
export const ACCENT_ADJUSTED_NOTE = '읽기 쉽게 조금 조정했어요'; // hangul-ok: 옛 한국어 이름표(데이터): 화면은 settings.accent.* 사전으로 그려요(test/accent.test.mjs 가 이 값을 지켜요)
export const DEFAULT_CUSTOM_ACCENT = '#8a5a2b';
export const ACCENT_BASE = Object.freeze({
  light: Object.freeze({ bg: '#ffffff', card: '#ffffff', ink: '#15181e', on: '#ffffff' }),
  dark: Object.freeze({ bg: '#14171d', card: '#1b1e25', ink: '#eef0f3', on: '#14171d' }),
});

export const isHexColor = (h) => typeof h === 'string' && /^#[0-9a-f]{6}$/i.test(h);
/** 사람이 적은 색(#abc · abc · #aabbcc)을 #aabbcc 로. 색이 아니면 '' */
export function hexOf(text) {
  const t = String(text || '').trim().replace(/^#/, '').toLowerCase();
  if (/^[0-9a-f]{3}$/.test(t)) return `#${t.replace(/./g, '$&$&')}`;
  return /^[0-9a-f]{6}$/.test(t) ? `#${t}` : '';
}
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const toHex = (c) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
const lum = (h) => { const c = rgb(h).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
/** 두 색의 대비(1~21) */
export const contrast = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const toHsl = (h) => {
  const [r, g, b] = rgb(h).map((v) => v / 255); const mx = Math.max(r, g, b); const mn = Math.min(r, g, b); const l = (mx + mn) / 2; const d = mx - mn;
  let hh = 0; let s = 0;
  if (d) { s = d / (1 - Math.abs(2 * l - 1)); hh = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; hh *= 60; if (hh < 0) hh += 360; }
  return [hh, s, l];
};
const fromHsl = ([h, s, l]) => {
  const c = (1 - Math.abs(2 * l - 1)) * s; const x = c * (1 - Math.abs(((h / 60) % 2) - 1)); const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return toHex([(r + m) * 255, (g + m) * 255, (b + m) * 255]);
};
const shift = (h, dl) => { const [a, s, l] = toHsl(h); return fromHsl([a, s, Math.max(0.04, Math.min(0.96, l + dl))]); };

/**
 * 직접 고른 색에서 밝게·어둡게 값을 만듭니다.
 * @returns {{ hex, light, dark, inkL, inkD, onL, onD, adjusted }} light·dark = 채움, inkL·inkD = 글자로 쓸 때(카드 위 4.5:1), onL·onD = 채움 위 글자
 */
export function customAccent(input) {
  const { light: L0, dark: D0 } = ACCENT_BASE;
  const h0 = isHexColor(input) ? input.toLowerCase() : DEFAULT_CUSTOM_ACCENT;
  const best = (h) => (contrast(h, L0.on) >= contrast(h, D0.on) ? L0.on : D0.on);
  let L = h0; let n = 0;
  while ((contrast(L, L0.on) < 4.5 || contrast(L, L0.bg) < 3) && n++ < 40) L = shift(L, -0.02);
  let D = h0; n = 0;
  while (contrast(D, D0.bg) < 3 && n++ < 40) D = shift(D, 0.02);
  let onD = best(D); n = 0;
  while (contrast(D, onD) < 4.5 && n++ < 40) { D = onD === L0.on ? shift(D, -0.02) : shift(D, 0.02); onD = best(D); if (contrast(D, D0.bg) < 3) break; }
  let inkL = L; n = 0;
  while (contrast(inkL, L0.card) < 4.5 && n++ < 40) inkL = shift(inkL, -0.02);
  let inkD = D; n = 0;
  while (contrast(inkD, D0.card) < 4.5 && n++ < 40) inkD = shift(inkD, 0.02);
  const moved = (a, b) => Math.abs(toHsl(a)[2] - toHsl(b)[2]) > 0.03;
  return { hex: h0, light: L, dark: D, inkL, inkD, onL: L0.on, onD, adjusted: moved(h0, L) || moved(h0, D) };
}

const mix = (a, pa, b) => toHex(rgb(a).map((x, i) => (x * pa) / 100 + (rgb(b)[i] * (100 - pa)) / 100));
const rgba = (h, a) => `rgba(${rgb(h).join(',')},${a})`;
/**
 * 채움(--accent)에서 섞어 만드는 값을 고정색으로 계산합니다(tokens.css 의 color-mix 와 같은 값).
 * color-mix() 를 못 읽는 iOS 16.0·16.1 용 @supports 블록과 직접 고른 색이 씁니다.
 * @param {'light'|'dark'} mode
 */
export function accentDerived(fill, mode) {
  const b = ACCENT_BASE[mode];
  return {
    '--accent-hover': mix(fill, 86, b.ink),
    '--accent-soft': mix(fill, mode === 'dark' ? 20 : 12, b.bg),
    '--accent-line': mix(fill, 36, b.bg),
    '--accent-bg': mix(fill, 6, b.bg),
    '--focus-ring': rgba(fill, 0.22),
    '--found-bg': rgba(fill, 0.13),
  };
}

// 직접 고른 색을 <html> 에 꽂는 변수. tokens.css 가 [data-accent="custom"] 에서 이 변수를 --accent 같은 이름으로 잇습니다(밝게는 -l, 어둡게는 -d).
const CX = ['--cx-accent', '--cx-ink', '--cx-on', '--cx-hover', '--cx-soft', '--cx-line', '--cx-bg', '--cx-ring', '--cx-found'];
export const CUSTOM_ACCENT_VARS = Object.freeze(CX.flatMap((k) => [`${k}-l`, `${k}-d`]));
export function customAccentVars(input) {
  const c = customAccent(input);
  const out = {};
  for (const [suffix, mode, fill, ink, on] of [['l', 'light', c.light, c.inkL, c.onL], ['d', 'dark', c.dark, c.inkD, c.onD]]) {
    const d = accentDerived(fill, mode);
    Object.assign(out, { [`--cx-accent-${suffix}`]: fill, [`--cx-ink-${suffix}`]: ink, [`--cx-on-${suffix}`]: on, [`--cx-hover-${suffix}`]: d['--accent-hover'], [`--cx-soft-${suffix}`]: d['--accent-soft'], [`--cx-line-${suffix}`]: d['--accent-line'], [`--cx-bg-${suffix}`]: d['--accent-bg'], [`--cx-ring-${suffix}`]: d['--focus-ring'], [`--cx-found-${suffix}`]: d['--found-bg'] });
  }
  return out;
}

/** <html>(root)에 강조색을 적습니다. 파랑은 기본이라 속성을 두지 않고, 직접 고른 색(accent === 'custom')은 변수도 꽂고, 그 밖에는 걷어 냅니다. */
export function applyAccent(root, accent, custom) {
  if (!root) return;
  const useCustom = accent === 'custom' && isHexColor(custom);
  const name = accent === 'custom' && !useCustom ? 'blue' : accent; // 색이 없거나 틀린 custom 은 파랑(core/settings.mjs cleanTheme 과 같음)
  if (name && name !== 'blue') root.dataset.accent = name; else delete root.dataset.accent;
  const vars = useCustom ? customAccentVars(custom) : {};
  for (const k of CUSTOM_ACCENT_VARS) { if (vars[k]) root.style.setProperty(k, vars[k]); else root.style.removeProperty(k); }
}

/** <html>(root)에 색 입히기를 적습니다. 앱 전체(full)만 data-tint="full" 을 두고, 포인트만(기본)은 걷어 냅니다(theme/tokens.css). */
export function applyTint(root, tint) {
  if (!root) return;
  if (tint === 'full') root.dataset.tint = 'full'; else delete root.dataset.tint;
}

// 촬영 도구의 언어 도우미(ui-shot.mjs · ui-shot-auth.mjs · mobile/scripts/ui-shot.mjs 가 함께 씀).
//  - 장면의 단추 글자를 언어마다 다르게 쓰는 길: 문자열(한국어 글자 → en 일 때는 같은 키의 영어 글로 자동으로 바꿈), { "ko": "…", "en": "…" }, { "key": "settings.tab.account" }(사전 키)
//  - --audit 때 화면 안에서 돌리는 검사 식(AUDIT_EXPR): 영어인데 남은 한글, 잘린 글, 화면 밖으로 나간 요소
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PACKS } from '../core/i18n/packs.mjs';
import { createI18n } from '../core/i18n/index.mjs';

export const HANGUL = /[ᄀ-ᇿㄱ-ㆎ가-힣]/;

const flat = (dict, prefix = '', out = new Map()) => {
  for (const [k, v] of Object.entries(dict)) {
    if (typeof v === 'string') out.set(prefix + k, v);
    else if (v && typeof v === 'object') flat(v, prefix + k + '.', out);
  }
  return out;
};

/** 키 → 글(문자열 값만) */
export const flatDict = (code) => flat(PACKS[code].dict);

/** ko 글 → en 글 후보들(같은 키의 값, 키 순서대로, 겹침 제거). 빈 글이나 한 글자(기호)는 뺌 */
let reverse = null;
function reverseKoEn() {
  if (reverse) return reverse;
  reverse = new Map();
  const ko = flatDict('ko'); const en = flatDict('en');
  for (const [key, text] of ko) {
    const to = en.get(key);
    if (!to || to === text || !text.trim()) continue;
    const list = reverse.get(text) || [];
    if (!list.includes(to)) list.push(to);
    reverse.set(text, list);
  }
  return reverse;
}

/** ko 글(사전 값) → 그 키들. 한글 검사 결과에 "그럴듯한 키"를 달 때 씀 */
export function keysOfKo(text) {
  const ko = flatDict('ko'); const hits = [];
  const t = String(text).trim();
  for (const [key, v] of ko) if (v === t) hits.push(key);
  if (hits.length) return hits;
  for (const [key, v] of ko) if (v.length >= 3 && t.includes(v)) hits.push(key);
  return hits.slice(0, 4);
}

/** 장면의 글자 지정 → 지금 화면 언어에서 찾을 글 후보 배열. 문자열은 ko 글로 보고 en 에서는 같은 키의 영어 글을 앞에 둠(못 찾으면 그대로) */
export function labeler(lang) {
  const t = createI18n(lang).t;
  return (spec) => {
    if (spec && typeof spec === 'object' && !Array.isArray(spec)) {
      if (spec.key) return [t(spec.key, spec.params)];
      const v = spec[lang] ?? spec.en ?? spec.ko;
      return Array.isArray(v) ? v : [v];
    }
    const text = String(spec);
    if (lang === 'ko') return [text];
    const hit = reverseKoEn().get(text);
    if (hit) return [...hit, text];
    // 자리표시자({name})가 든 문구의 앞부분만 준 경우("워크스페이스 바꾸기" ← "워크스페이스 바꾸기, 지금은 {name}"): 영어 문구의 앞부분(includes 로 찾을 때 씀)
    const heads = [];
    for (const [ko, en] of reverseKoEn()) {
      if (!ko.includes('{') || !ko.startsWith(text)) continue;
      for (const e of en) { const h = e.split('{')[0]; if (h.trim().length >= 3 && !heads.includes(h)) heads.push(h); }
      if (heads.length >= 3) break;
    }
    return [...heads, text];
  };
}

/** 장면의 글자 값 하나를 그 언어의 글로 바꿈. { "key": "사전.키", "params": {…} } → 사전 글, { "keys": ["키", "키"] } → 사전 글들을 한 칸씩 띄워 이음, { "ko": "…", "en": "…" } → 그 언어 글(없으면 en, ko 순). 해당 없으면 undefined */
const pick = (value, lang) => {
  const names = Object.keys(value);
  if (!names.length) return undefined;
  const t = createI18n(lang).t;
  if (names.every((n) => n === 'key' || n === 'params') && typeof value.key === 'string') return t(value.key, value.params);
  if (names.length === 1 && Array.isArray(value.keys) && value.keys.every((k) => typeof k === 'string')) return value.keys.map((k) => t(k)).join(' ');
  if (names.every((n) => n === 'ko' || n === 'en') && names.every((n) => typeof value[n] === 'string')) return value[lang] ?? value.en ?? value.ko;
  return undefined;
};

/** 장면이 화면 상태로 직접 넣는 값(auth·app·rec·savedAccounts)의 글을 언어에 맞춤(깊이 훑음).
 *  - { key, params } · { keys } · { ko, en } 로 쓴 글은 그 언어의 사전 글(또는 짝 글)로 바뀜: ko 일 때도 같음(사전이 바뀌어도 장면 글이 어긋나지 않음)
 *  - 그냥 문자열은 ko 사전의 한국어 글과 정확히 같을 때만 en 에서 같은 키의 영어 글로 바뀜(예전 장면 호환) */
export function localize(value, lang) {
  if (value == null) return value;
  if (typeof value === 'string') return lang === 'ko' ? value : (reverseKoEn().get(value)?.[0] ?? value);
  if (Array.isArray(value)) return value.map((v) => localize(v, lang));
  if (typeof value === 'object') {
    const hit = pick(value, lang);
    if (hit !== undefined) return hit;
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, localize(v, lang)]));
  }
  return value;
}

// 견본 자료(사람 이름·채널 이름·메시지 글)가 담기는 곳: 한글이 있어도 번역 대상이 아니라서 한글 검사에서 뺌
export const SEED_SELECTORS = ['.msg-body', '.msg-text', '.bubble', '.leaf', '.memos-row', '.cal-memo', '[data-seed]'];

/** 견본 자료에 쓰인 한글 낱말(shotWorld 등 견본을 만드는 파일들에서 뽑음). 글의 한글 낱말이 모두 여기 있으면 견본 내용으로 봐 "seed" 표시를 달아요 */
export function seedWords() {
  const here = (f) => fileURLToPath(new URL(f, import.meta.url));
  const files = ['shotWorld.mjs', 'shotExtras.mjs', 'shotParts.mjs', 'electronHarness.mjs', '../../mobile/scripts/ui-shot.mjs', '../../mobile/scripts/sim-server.mjs'];
  const words = new Set(['나주인', '가나다', '이동료', '김하늘', '박서준', '최유나']);
  for (const f of files) { try { for (const w of readFileSync(here(f), 'utf8').match(/[가-힣]+/g) || []) words.add(w); } catch { /* 없는 파일은 건너뜀 */ } }
  for (const w of [...words]) words.add(w[0]); // 이름의 첫 글자(아바타·타일의 머리글자)
  return [...words];
}

/** 화면 안에서 돌리는 검사. 결과: { hangul: [...], clipped: [...], offscreen: [...] } (JSON 으로 돌려받음) */
export const auditExpr = ({ lang, seed = SEED_SELECTORS, max = 40, maxHangul = 400 }) => `(() => {
  const LANG = ${JSON.stringify(lang)}, SEED = ${JSON.stringify(seed)}, MAX = ${max}, MAXH = ${maxHangul}, WORDS = new Set(${JSON.stringify(seedWords())});
  const seedText = (t) => (t.match(/[\\uAC00-\\uD7A3]+/g) || []).every((w) => WORDS.has(w));
  const HAN = /[\\u1100-\\u11FF\\u3131-\\u318E\\uAC00-\\uD7A3]/;
  const iw = document.documentElement.clientWidth, ih = document.documentElement.clientHeight;
  const sel = (el) => {
    const one = (e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + [...e.classList].slice(0, 3).map((c) => '.' + c).join('');
    const parts = []; for (let e = el, n = 0; e && e.nodeType === 1 && n < 3; e = e.parentElement, n++) parts.unshift(one(e));
    return parts.join(' > ');
  };
  const shown = (el) => {
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) return false;
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) { const s = getComputedStyle(e); if (s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0') return false; }
    return true;
  };
  const seeded = (el) => SEED.some((s) => { try { return !!el.closest(s); } catch { return false; } });
  const out = { hangul: [], clipped: [], truncated: [], offscreen: [] };
  const add = (k, v) => { if (out[k].length < (k === 'hangul' ? MAXH : MAX)) out[k].push(v); };
  if (LANG === 'en') {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = n.nodeValue.trim(); if (!text || !HAN.test(text)) continue;
      const el = n.parentElement; if (!el || ['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(el.tagName) || !shown(el)) continue;
      add('hangul', { selector: sel(el), text: text.slice(0, 120), seed: seeded(el) || seedText(text), kind: 'text' });
    }
    for (const el of document.querySelectorAll('[placeholder],[title],[aria-label]')) {
      if (!shown(el)) continue;
      for (const a of ['placeholder', 'title', 'aria-label']) { const v = el.getAttribute(a); if (v && HAN.test(v)) add('hangul', { selector: sel(el), text: v.slice(0, 120), seed: seeded(el) || seedText(v), kind: a }); }
    }
  }
  for (const el of document.body.querySelectorAll('*')) {
    if (!shown(el) || el.closest('.sr-only, .skip-link, .visually-hidden')) continue; // 화면 낭독 전용 글은 일부러 1픽셀로 잘라 둠
    const s = getComputedStyle(el);
    const own = [...el.childNodes].some((c) => c.nodeType === 3 && c.nodeValue.trim());
    const clipsX = ['hidden', 'clip'].includes(s.overflowX), clipsY = ['hidden', 'clip'].includes(s.overflowY);
    if ((clipsX || clipsY) && (own || el.children.length < 6) && (el.innerText || '').trim() && !seeded(el)) {
      const ell = s.textOverflow === 'ellipsis' || (s.webkitLineClamp && s.webkitLineClamp !== 'none');
      const w = el.scrollWidth - el.clientWidth, h = el.scrollHeight - el.clientHeight;
      // 줄임표(…)로 일부러 줄인 글: 영어 문구가 한국어보다 길어 잘리는지 보려고 따로 모음(사용자 글(한글)은 hangul 표시)
      if (ell && ((clipsX && w > 1) || (clipsY && h > 1)) && el.clientHeight < 600 && el.clientWidth > 2) add('truncated', { selector: sel(el), text: (el.innerText || '').trim().slice(0, 100), scroll: [el.scrollWidth, el.scrollHeight], client: [el.clientWidth, el.clientHeight], hangul: HAN.test(el.innerText || ''), seed: seeded(el) });
      if (!ell && ((clipsX && w > 1) || (clipsY && h > 1)) && el.clientHeight < 600) add('clipped', { selector: sel(el), text: (el.innerText || '').trim().slice(0, 100), scroll: [el.scrollWidth, el.scrollHeight], client: [el.clientWidth, el.clientHeight] });
    }
    const r = el.getBoundingClientRect();
    if ((r.right > iw + 1 || r.left < -1) && r.left < iw && r.right > 0 && (el.innerText || '').trim() && s.position !== 'fixed') {
      let boxed = false;
      for (let e = el.parentElement; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
        const ps = getComputedStyle(e);
        if (ps.overflowX !== 'visible') { const pr = e.getBoundingClientRect(); if (pr.left >= -1 && pr.right <= iw + 1) { boxed = true; break; } }
      }
      if (!boxed && !seeded(el)) add('offscreen', { selector: sel(el), text: (el.innerText || '').trim().slice(0, 80), rect: [Math.round(r.left), Math.round(r.right)], viewport: iw });
    }
  }
  const de = document.documentElement;
  if (de.scrollWidth > iw + 1) add('offscreen', { selector: 'html', text: '(page scrolls horizontally)', rect: [0, de.scrollWidth], viewport: iw });
  return out;
})()`;

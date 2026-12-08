// 요청의 언어. 앱이 보내는 Content-Language(앱의 언어 코드, CORS 안전 목록 머리라 폰에서 미리 묻기를 더 허용할 필요가 없어요) 첫 태그를 등록된 언어 팩에 맞춰요(맞추는 규칙은 i18n/locale.mjs 의 matchLocale).
// 헤더가 없거나 맞는 언어가 없으면 'ko': 옛 앱은 Content-Language 를 보내지 않고, 폰 웹뷰는 기기 언어의 Accept-Language 를 스스로 붙이므로 그걸로 고르지 않아요.
// acceptedLanguages 는 Accept-Language 를 읽는 쪽(사이트)을 위해 남겨 둬요.
import { LOCALES } from './i18n/packs.mjs';
import { matchLocale } from './i18n/locale.mjs';

export const FALLBACK_LOCALE = 'ko';
const MAX_HEADER = 1024; // 이보다 긴 헤더는 앞부분만 읽어요
const MAX_TAGS = 20;

/** Accept-Language 헤더 값 → q 값이 큰 순서(같으면 적힌 순서)의 언어 태그들. q=0(받지 않음)과 '*' 는 빼요. */
export function acceptedLanguages(value) {
  if (typeof value !== 'string') return [];
  const list = [];
  for (const part of value.slice(0, MAX_HEADER).split(',').slice(0, MAX_TAGS)) {
    const [tag, ...params] = part.split(';').map((s) => s.trim());
    if (!tag || tag === '*') continue;
    let q = 1;
    for (const p of params) {
      if (!/^q\s*=/i.test(p)) continue;
      const m = /^q\s*=\s*(\d(?:\.\d{0,3})?)$/i.exec(p);
      q = m ? Math.min(1, Number(m[1])) : NaN;
    }
    if (q > 0) list.push({ tag, q, at: list.length });
  }
  return list.sort((a, b) => b.q - a.q || a.at - b.at).map((x) => x.tag);
}

/** 요청(req)의 언어 코드: 등록된 언어 팩 중 하나. */
export function requestLocale(req) {
  const tag = String(req?.headers?.['content-language'] ?? '').split(',')[0].trim();
  if (!tag || tag.length > 35 || !/^[A-Za-z0-9_-]+$/.test(tag)) return FALLBACK_LOCALE;
  return matchLocale(tag, LOCALES) || FALLBACK_LOCALE;
}

/** 앱 밖(브라우저로 직접 연 링크)에서 온 요청의 언어: Accept-Language 의 태그를 선호 순서로 보며 처음 맞는 등록 언어, 없으면 'ko'(헤더가 없는 curl 등은 예전 그대로). */
export function acceptedLocale(req) {
  for (const tag of acceptedLanguages(req?.headers?.['accept-language'])) {
    if (tag.length > 35 || !/^[A-Za-z0-9_-]+$/.test(tag)) continue;
    const hit = matchLocale(tag, LOCALES);
    if (hit) return hit;
  }
  return FALLBACK_LOCALE;
}

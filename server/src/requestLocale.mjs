// 요청의 언어. Accept-Language 의 q 값을 따라 앞에서부터 등록된 언어 팩에 맞는 첫 언어를 골라요(맞추는 규칙은 i18n/locale.mjs 의 matchLocale).
// 헤더가 없거나 비었거나 맞는 언어가 없으면 'ko': 헤더를 보내지 않는 옛 앱은 계속 한국어를 받아야 해요.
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
      const m = /^q\s*=\s*(\d(?:\.\d{0,3})?)$/i.exec(p);
      if (m) q = Number(m[1]);
    }
    if (q > 0) list.push({ tag, q, at: list.length });
  }
  return list.sort((a, b) => b.q - a.q || a.at - b.at).map((x) => x.tag);
}

/** 요청(req)의 언어 코드: 등록된 언어 팩 중 하나. */
export function requestLocale(req) {
  for (const tag of acceptedLanguages(req?.headers?.['accept-language'])) {
    const hit = matchLocale(tag, LOCALES);
    if (hit) return hit;
  }
  return FALLBACK_LOCALE;
}

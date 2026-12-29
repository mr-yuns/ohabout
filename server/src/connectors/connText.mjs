// 커넥터(Slack·GitHub·Jira·GitLab·Google) 글의 언어 도우미.
// - 브라우저 왕복(설치·계정 잇기)은 앱에서 시작해 브라우저에서 끝나서, 끝나는 쪽 요청에는 앱의 언어가 없어요.
//   시작할 때 그 줄(svc_slack_states·svc_gh_states 의 data JSON)에 lang 을 적어 두고, 끝날 때 flowLocale 로 읽어요. 줄이 없으면(지난 링크·직접 연 링크) 브라우저의 언어(svcConnect 의 langOf)예요.
// - 연결 상태 글(setConnectionState 의 error, 웹훅 줄의 error)은 { key, params } JSON 으로 저장하고 보는 사람의 언어로 그려요(noteText). 예전 한국어 글은 저장된 그대로.
import { createI18n } from '../i18n/index.mjs';
import { LOCALES } from '../i18n/packs.mjs';
import { matchLocale } from '../i18n/locale.mjs';

const bank = new Map();
/** 언어 코드(없으면 한국어)에 묶인 t */
export function tOf(locale) {
  const loc = locale || 'ko';
  let i18n = bank.get(loc);
  if (!i18n) bank.set(loc, (i18n = createI18n(loc)));
  return i18n.t;
}

/** 저장해 둔 언어 값 → 등록된 언어 코드(없거나 모르는 값이면 fallback) */
export const savedLocale = (v, fallback = 'ko') => (typeof v === 'string' && v.length <= 35 ? matchLocale(v, LOCALES) : '') || fallback;
/** 왕복 줄(row.data JSON)에 적어 둔 언어. fallback: 줄이 지워졌거나 언어가 없을 때(그 페이지를 연 브라우저의 언어) */
export function flowLocale(row, fallback = 'ko') {
  try { return savedLocale(JSON.parse(row?.data || '{}').lang, fallback); } catch { return fallback; }
}

const NOTE_KEY = /^server\.note\.\w+$/;
/** 연결 상태 글로 저장할 값: 사전 키와 자리 값(JSON). 200자 안이에요(setConnectionState 가 200자로 자름). */
export const noteValue = (key, params) => JSON.stringify(params ? { key, params } : { key });
/** 저장된 연결 상태 글 → 그 언어의 글. { key, params } 가 아니면(예전 한국어 글·기기가 보낸 글) 저장된 그대로. */
export function noteText(stored, locale) {
  if (typeof stored !== 'string' || !stored.startsWith('{"key":')) return stored || '';
  try {
    const v = JSON.parse(stored);
    return typeof v?.key === 'string' && NOTE_KEY.test(v.key) ? tOf(locale)(v.key, v.params) : stored;
  } catch { return stored; }
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** 글 한 줄에 HTML 조각({이름}에 들어감)을 끼워요: 글 쪽은 이스케이프하고 조각은 그대로(조각은 호출한 쪽이 만든 HTML). */
export function withHtml(text, parts) {
  return esc(text).replace(/\{(\w+)\}/g, (m, name) => (Object.hasOwn(parts, name) ? parts[name] : m));
}

/** 오류에서 그 언어의 글: 키가 붙은 오류(HttpError)는 사전에서, 아니면 오류의 글, 그것도 없으면 fallback */
export const errorText = (e, locale, fallback = '') => (typeof e?.textFor === 'function' ? e.textFor(locale) : e?.message) || fallback;

import { readFileSync } from 'node:fs';
import { acceptedLanguages } from '../requestLocale.mjs';
import { ipv4ToInt, ipv6ToBigInt, unmapIp } from './ip.mjs';
import {
  DEFAULT_SITE_LANG, isSiteLang, ohaboutPagePath, sitePageRoute,
} from './routes.mjs';

// 공식 사이트에 오는 사람의 언어를 정해요(설계: DESIGN.md 5.6).
// 순서: 쿠키 ohabout_lang → (공식 사이트만) 한국 IP → Accept-Language → 영어.

export const LANG_COOKIE = 'ohabout_lang';
const YEAR = 365 * 24 * 60 * 60;

// 검색·미리보기 로봇은 늘 받은 주소 그대로 보여 줘요(리다이렉트하면 색인과 링크 미리보기가 한쪽 언어로 쏠려요). 언어별 주소는 hreflang 으로 알려요.
const CRAWLERS = /googlebot|google-inspectiontool|adsbot-google|mediapartners-google|bingbot|bingpreview|msnbot|duckduckbot|baiduspider|yandex(?:bot|images)?|applebot|naverbot|yeti\/|daumoa|slurp|sogou|facebookexternalhit|facebot|twitterbot|slackbot|linkedinbot|discordbot|telegrambot|whatsapp|pinterestbot|embedly|redditbot|petalbot|bytespider|amazonbot|seznambot|qwantify|gptbot|chatgpt-user|oai-searchbot|claudebot|claude-web|anthropic-ai|perplexitybot|ccbot|\b(?:bot|crawler|spider)\b/i;
export const isCrawler = userAgent => CRAWLERS.test(String(userAgent ?? '').slice(0, 512));

// ---- 한국 IP 범위(build-kr-ranges.mjs 가 APNIC 자료로 만들어요). 파일이 없으면 이 단계를 건너뛰어요. ----
const RANGES_FILE = new URL('./kr-ranges.json', import.meta.url);

// 이진 탐색은 정렬되고 서로 겹치지 않는 구간에서만 맞아요. 겹치거나 이어진 구간(안에 든 접두어 포함)을 하나로 합쳐요.
function mergeRanges(sorted, one) {
  const merged = [];
  for (const [first, last] of sorted) {
    const tail = merged[merged.length - 1];
    if (tail && first <= tail[1] + one) { if (last > tail[1]) tail[1] = last; } else merged.push([first, last]);
  }
  return merged;
}

/** kr-ranges.json 의 내용 → 찾기 좋은 모양({ v4: [[시작, 끝]…], v6: [[BigInt 시작, BigInt 끝]…] }). 모양이 틀리면 null. */
export function parseKrRanges(data) {
  if (!data || typeof data !== 'object') return null;
  const v4 = Array.isArray(data.ipv4) ? data.ipv4.filter(r => Array.isArray(r) && r.length === 2 && r.every(Number.isInteger)) : [];
  const v6 = (Array.isArray(data.ipv6) ? data.ipv6 : []).map(prefix => {
    const [address, length] = String(prefix).split('/');
    const start = ipv6ToBigInt(address);
    const bits = Number(length);
    if (start === null || !Number.isInteger(bits) || bits < 0 || bits > 128) return null;
    const size = 1n << BigInt(128 - bits);
    const first = start & ~(size - 1n);
    return [first, first + size - 1n];
  }).filter(Boolean).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return { v4: mergeRanges(v4.sort((a, b) => a[0] - b[0]), 1), v6: mergeRanges(v6, 1n) };
}

/** kr-ranges.json 을 읽어요. 파일이 없거나 깨졌으면 null(그러면 IP 단계를 건너뛰어요). */
export function loadKrRanges(file = RANGES_FILE) {
  try { return parseKrRanges(JSON.parse(readFileSync(file, 'utf8'))); } catch { return null; }
}

// 읽은 범위는 프로세스가 사는 동안 써요(새 파일은 서버를 다시 켜면 반영). 파일이 아직 없으면(null) 1분마다 다시 찾아봐요.
let cachedRanges = null;
let triedAt = 0;
function defaultRanges() {
  if (!cachedRanges && Date.now() - triedAt > 60_000) { triedAt = Date.now(); cachedRanges = loadKrRanges(); }
  return cachedRanges;
}

function inRanges(list, value) {
  let low = 0;
  let high = list.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (value < list[mid][0]) high = mid - 1;
    else if (value > list[mid][1]) low = mid + 1;
    else return true;
  }
  return false;
}

/** ip 가 한국 범위에 드는지. ranges 가 없으면 false. */
export function isKoreanIp(ip, ranges) {
  if (!ranges || typeof ip !== 'string') return false;
  const text = unmapIp(ip);
  const v4 = ipv4ToInt(text);
  if (v4 !== null) return inRanges(ranges.v4, v4);
  const v6 = ipv6ToBigInt(text);
  return v6 !== null && inRanges(ranges.v6, v6);
}

/**
 * 접속한 사람의 IP. Caddy 가 X-Forwarded-For 의 맨 끝에 진짜 접속 상대를 붙여 주니 마지막 값을 써요.
 * 앞쪽 값은 클라이언트가 마음대로 적을 수 있어서 보지 않아요. 헤더가 없으면(프록시 없이 직접 연결) 소켓 주소예요.
 */
export function clientIpOf(req) {
  const raw = req.headers?.['x-forwarded-for'];
  const parts = String(Array.isArray(raw) ? raw.join(',') : raw ?? '').split(',').map(part => part.trim()).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : req.socket?.remoteAddress ?? '';
}

export function cookieLang(req) {
  const match = new RegExp(`(?:^|;\\s*)${LANG_COOKIE}=([^;\\s]*)`).exec(String(req.headers?.cookie ?? ''));
  return match && isSiteLang(match[1]) ? match[1] : null;
}

/** Accept-Language 에서 사이트가 내용을 가진 첫 언어(q 값이 큰 순서). 없으면 null. */
export function acceptedSiteLang(value) {
  for (const tag of acceptedLanguages(value)) {
    const primary = tag.split(/[-_]/)[0].toLowerCase();
    if (isSiteLang(primary)) return primary;
  }
  return null;
}

/**
 * 방문자의 언어와, 지금 요청을 다른 주소로 보내야 하는지.
 * redirect 는 보낼 주소(쿼리 포함)이거나 null 이에요. 보내는 경우는 하나뿐이에요:
 * 기본 언어(영어) 주소의 사이트 페이지이고, 로봇이 아니고, 방문자 언어가 기본 언어가 아닐 때(쿠키가 ko 이거나, 쿠키가 없고 한국 IP·한국어 브라우저일 때).
 * 쿠키가 en 이면 어디서도 보내지 않고, ko 쿠키는 언어 전환으로 고른 선택이라 영어 주소로 열어도 /ko… 로 따라가요.
 * 다른 언어 주소(/ko…)는 자동으로 영어로 보내지 않고, 파일·API·/lang 같은 사이트 페이지가 아닌 주소는 건드리지 않아요.
 * official 이 아니면(직접 운영하는 서버) IP 단계를 건너뛰어요. options.krRanges 는 시험용이에요(null 이면 IP 단계 없음).
 */
export function visitorLang(req, { official = false, krRanges } = {}) {
  const cookie = cookieLang(req);
  let lang = cookie;
  if (!lang && official) {
    const ranges = krRanges === undefined ? defaultRanges() : krRanges;
    if (isKoreanIp(clientIpOf(req), ranges)) lang = 'ko';
  }
  lang ||= acceptedSiteLang(req.headers?.['accept-language']) ?? DEFAULT_SITE_LANG;

  let redirect = null;
  if (official && lang !== DEFAULT_SITE_LANG && !isCrawler(req.headers?.['user-agent'])) {
    const url = String(req.url ?? '');
    const query = url.includes('?') ? url.slice(url.indexOf('?')) : '';
    const page = sitePageRoute(url.split('?')[0]);
    if (page && page.lang === DEFAULT_SITE_LANG) redirect = ohaboutPagePath(lang, page.route) + query;
  }
  return { lang, redirect };
}

/**
 * /lang?to=<코드>&next=<경로> 의 처리: 쿠키를 심을 언어와 보낼 주소. to 가 사이트 언어가 아니면 null.
 * 보낼 주소는 next 를 사이트 경로 표에서 찾아 to 언어의 주소로 새로 만들어요. next 문자열을 그대로 쓰지 않아서 열린 리다이렉트가 생길 수 없고,
 * 모르는 경로(//evil.com, https://…, /\evil, 인코딩된 변형)는 그 언어의 홈으로 가요.
 */
export function languageSwitch(params) {
  const to = params.get('to');
  if (!isSiteLang(to)) return null;
  const next = params.get('next') ?? '';
  const page = /^\/[A-Za-z0-9\/_-]*$/.test(next) ? sitePageRoute(next) : null;
  return { lang: to, location: ohaboutPagePath(to, page ? page.route : 'product') };
}

export const langCookie = lang => `${LANG_COOKIE}=${lang}; Max-Age=${YEAR}; Path=/; SameSite=Lax; Secure; HttpOnly`;
export const VARY_LANG = 'Cookie, Accept-Language';

// 브라우저 왕복(GitHub 계정 잇기·앱 설치, Slack 봇 앱 설치·계정 잇기)을 그 브라우저에 묶어요(서비스 봇 서버 보안 검토 2번).
//
// 문제: 앱이 받은 공급자 주소(state 포함)를 다른 사람에게 보내면, 이미 이 앱을 승인한 그 사람의 공급자 계정이 동의 화면 없이 보낸 사람에게 이어졌어요.
// 고침:
//   1. 앱이 여는 첫 주소는 이 서버의 시작 쪽(/o/<공급자>/start/<state>)이에요. 시작 쪽은 이 브라우저에만 __Host- 쿠키(HttpOnly, Secure,
//      SameSite=Lax, 1시간)를 심고 그 해시를 state 줄에 적어요. 돌아오기(callback)는 그 쿠키가 있어야만 받아요. 그래서 공급자 주소를 직접
//      보내거나(state 가 보여도) 다른 브라우저에서 돌아오면 이어지지 않아요.
//   2. 시작 쪽은 곧바로 넘기지 않고 "ohabout 계정 ‘이름’(메일 일부)에 잇는다"를 보여 준 뒤 [계속]으로 공급자에게 가요. 시작 주소째 남에게 보내도
//      받은 사람은 남의 계정 이름을 보고 멈출 수 있어요(쿠키만으로는 시작 주소를 보내는 길을 막지 못해서예요).
//   3. 로그인으로 확인한 잇기(oauth)가 남이 이어 둔 외부 계정을 가져가면 원래 사람에게 알려요(svcConnect linkIdentity).
import crypto from 'node:crypto';

export const START_COOKIE_MS = 3600e3;
const sha = (v) => crypto.createHash('sha256').update(String(v)).digest();
const html = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** state 마다 다른 쿠키 이름(한 브라우저에서 여러 왕복을 함께 해도 서로 덮지 않게) */
export const startCookieName = (state) => `__Host-ohabout-oa-${sha(state).toString('hex').slice(0, 16)}`;

/** 요청의 쿠키 → { 이름: 값 } */
export function cookiesOf(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

/** 시작 쪽: 새 쿠키 값을 만들어 Set-Cookie 머리와 줄에 적을 해시를 돌려줘요 */
export function newStartCookie(state) {
  const value = crypto.randomBytes(32).toString('base64url');
  const name = startCookieName(state);
  return { hash: sha(value).toString('hex'), header: `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${START_COOKIE_MS / 1000}` };
}
/** 돌아오기: 이 브라우저가 그 state 의 시작 쪽을 지났는지(쿠키 해시가 줄의 값과 같은지, 고정 시간 비교) */
export function startCookieOk(req, state, hash) {
  const value = cookiesOf(req)[startCookieName(state)];
  if (!value || typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) return false;
  return crypto.timingSafeEqual(sha(value), Buffer.from(hash, 'hex'));
}
/** 돌아온 뒤 쿠키 지우기 */
export const clearStartCookie = (state) => `${startCookieName(state)}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`;

/** 메일 앞부분을 가려요(ab***@example.com, 두 글자 이하면 a***@…) */
export function maskEmail(email) {
  const [local, domain] = String(email || '').split('@');
  if (!domain) return '';
  return `${local.slice(0, local.length > 2 ? 2 : 1)}***@${domain}`;
}

const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
/**
 * 시작 쪽 화면: 누구의 ohabout 계정에 무엇을 하는지 보여 주고 [계속]으로 공급자에게 가요(쿠키는 이 응답에서 심어요).
 * @param {import('node:http').ServerResponse} res
 * @param {{ title: string, text: string, account: { name: string, email: string }, go: string, cookie: string }} o
 */
export function startPage(res, { title, text, account, go, cookie }) {
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': PAGE_CSP, 'Set-Cookie': cookie,
  });
  const who = `${account.name || '이름 없음'}${account.email ? ` (${maskEmail(account.email)})` : ''}`;
  res.end(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${html(title)}</title>
<style>:root{color-scheme:light dark}body{font:1rem/1.6 system-ui,sans-serif;margin:0;padding:3rem 1.25rem}main{max-width:32rem;margin:0 auto}h1{font-size:1.4rem}.who{padding:.75rem 1rem;border:1px solid #8885;border-radius:.5rem}.go{display:inline-block;margin-top:1rem;padding:.65rem 1rem;color:#fff;background:#264cb4;border-radius:.5rem;text-decoration:none}.warn{color:#b4262b}</style>
</head><body><main><h1>${html(title)}</h1><p>${html(text)}</p>
<p class="who">ohabout 계정: <b>${html(who)}</b></p>
<p class="warn">내 ohabout 계정이 아니거나 내가 시작하지 않았다면 이 창을 닫아 주세요. 누군가 보낸 링크일 수 있어요.</p>
<p><a id="go" class="go" href="${html(go)}">계속</a></p></main></body></html>`);
}

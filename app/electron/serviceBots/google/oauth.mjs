// Google 설치 앱 로그인(서비스 봇 설계안 4.3 Google, 9절 PR 12): 주인이 만든 Google Cloud "데스크톱 앱" OAuth 클라이언트로,
// 이 Mac 의 루프백 주소(http://127.0.0.1:<빈 포트>) + PKCE(S256) + state 로 로그인해요. 토큰은 서버로 보내지 않고 키체인(store.mjs)에만 둬요.
//   googleEndpoints  Google 주소(기본은 진짜 Google). 개발·시험은 OHABOUT_GOOGLE_BASE 로 이 컴퓨터의 가짜 Google 만 가리킬 수 있어요
//   pkcePair         code_verifier(43~128자) · code_challenge(S256)
//   authUrl          동의 화면 주소(access_type=offline·prompt=consent 로 refresh 토큰을 늘 받음, include_granted_scopes 로 받은 범위를 이어 감)
//   loopbackLogin    루프백 서버를 열고 → 브라우저 열기 → state 확인 → code 를 토큰으로(코드 검증값과 함께) → 계정 메일
//   refreshAccess    refresh 토큰 → 새 접근 토큰. invalid_grant(취소·테스트 모드 7일·비밀번호 바꿈)는 code 'relogin'
//   revokeToken      [끊기]: Google 에서 토큰 폐기(실패해도 이 Mac 에서는 지워요)
// 시험: test/svcGoogle.test.mjs(가짜 Google)
import crypto from 'node:crypto';
import http from 'node:http';
import { getLocale, t as tr } from '../../../core/i18n/index.mjs';

export const REAL_GOOGLE = {
  auth: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  revoke: 'https://oauth2.googleapis.com/revoke',
  userinfo: 'https://openidconnect.googleapis.com/v1/userinfo',
  gmail: 'https://gmail.googleapis.com/gmail/v1',
  calendar: 'https://www.googleapis.com/calendar/v3',
};
export const LOGIN_TIMEOUT_MS = 5 * 60e3;
export const CLIENT_ID_RE = /^[A-Za-z0-9_.-]{6,200}\.apps\.googleusercontent\.com$/;
const COMPANY_BLOCK = new Set(['admin_policy_enforced', 'org_internal']); // 회사 Google 관리자가 이 앱이나 권한을 막은 것(Google 은 대개 자기 화면에만 보이고 돌려보내지 않아요)
const LOOPBACK_RE = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d{2,5}$/;

const fail = (code, message, extra = {}) => Object.assign(new Error(message), { code, friendly: true, ...extra });

/** Google 주소. base 는 이 컴퓨터(127.0.0.1·localhost)의 가짜 Google 만 받아요(개발 환경 OHABOUT_GOOGLE_BASE). */
export function googleEndpoints(base = '') {
  const b = String(base || '').replace(/\/+$/, '');
  if (!b || !LOOPBACK_RE.test(b)) return { ...REAL_GOOGLE };
  return { auth: `${b}/o/oauth2/v2/auth`, token: `${b}/token`, revoke: `${b}/revoke`, userinfo: `${b}/v1/userinfo`, gmail: `${b}/gmail/v1`, calendar: `${b}/calendar/v3` };
}

const b64url = (buf) => Buffer.from(buf).toString('base64url');
export function pkcePair() {
  const verifier = b64url(crypto.randomBytes(48)); // 64자
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge, method: 'S256' };
}
export const newState = () => b64url(crypto.randomBytes(24));
const same = (a, b) => {
  const x = Buffer.from(String(a ?? '')); const y = Buffer.from(String(b ?? ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
};

export function authUrl({ endpoints = REAL_GOOGLE, clientId, redirectUri, scopes, state, challenge, loginHint = '' }) {
  const u = new URL(endpoints.auth);
  const p = {
    client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: scopes.join(' '), state, code_challenge: challenge, code_challenge_method: 'S256',
    access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', ...(loginHint ? { login_hint: loginHint } : {}),
  };
  for (const [k, v] of Object.entries(p)) u.searchParams.set(k, v);
  return u.toString();
}

// 로그인을 마친 뒤 브라우저에 남는 페이지. 서버의 연결 페이지(server/src/ohabout-site/standalone.css)와 같은 틀·색이에요(앱은 서버 파일을 읽지 못해 필요한 것만 옮겨 둬요).
const STYLE = `:root{color-scheme:light dark;--bg:#fafcff;--card:#fff;--line:rgba(22,42,75,.08);--text:#101724;--text-2:#364559;--glow-a:#e9d4bb;--glow-b:#d6e0f0;--edge:transparent;--ok:#166534;--ok-bg:#dcf1e4;--bad:#b3292e;--bad-bg:#f8e3e4;--shadow:0 8px 24px rgba(22,42,75,.07),0 1px 2px rgba(22,42,75,.05)}
@media(prefers-color-scheme:dark){:root{--bg:#101620;--card:#182230;--line:rgba(239,233,222,.08);--text:#f6f9ff;--text-2:#c3d2e6;--glow-a:#4a3324;--glow-b:#1d2738;--edge:#606268;--ok:#6ee0a6;--ok-bg:#203c3e;--bad:#ff9a9c;--bad-bg:#332532;--shadow:0 24px 56px rgba(0,0,0,.42)}}
*{box-sizing:border-box}h1,p{margin:0}
body{margin:0;min-height:100dvh;display:flex;flex-direction:column;padding:24px 24px 48px;color:var(--text);background:var(--bg);font:16px/1.6 -apple-system,BlinkMacSystemFont,system-ui,"Apple SD Gothic Neo",sans-serif;-webkit-font-smoothing:antialiased;word-break:keep-all;overflow-wrap:anywhere}
body::before{content:"";position:fixed;inset:0;z-index:-1;background:radial-gradient(50% 50% at 15% 10%,var(--glow-a),transparent 70%),radial-gradient(50% 50% at 90% 90%,var(--glow-b),transparent 70%);opacity:.7}
.brand{display:flex;align-items:center;gap:8px;margin-top:8px;font-weight:600;font-size:17px;letter-spacing:-.01em}.brand svg{width:28px;height:28px}
main{flex:1;display:grid;grid-template-columns:minmax(0,1fr);place-items:center;padding:32px 0}
section{width:min(480px,100%);padding:40px;border-radius:32px;background:var(--card);border:1px solid var(--line);box-shadow:var(--shadow)}
.badge{width:48px;height:48px;margin-bottom:24px;border-radius:16px;display:grid;place-items:center;color:var(--ok);background:var(--ok-bg)}.badge.bad{color:var(--bad);background:var(--bad-bg)}
.badge svg{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
h1{font-size:26px;line-height:1.25;letter-spacing:-.02em;font-weight:500;text-wrap:balance}h1+p{margin-top:12px;color:var(--text-2)}
@media(max-width:560px){body{padding:16px 16px 40px}section{padding:32px 24px;border-radius:24px}}`;
// 앱 아이콘(app/build/icon.svg)과 같은 그림
const BRAND = '<svg viewBox="100 100 824 824" aria-hidden="true"><rect x="100" y="100" width="824" height="824" rx="185" fill="#191a1c"/><svg x="191" y="191" width="642" height="642" viewBox="2 5 483 435" overflow="visible" fill="#faf9f6"><path transform="translate(-2,-1)" d="M28 272C31 201 79 122 155 73C220 31 289 17 347 33C378 42 397 58 413 82Q417 88 412 93C347 146 265 189 164 229C116 247 69 261 34 275Q28 277 28 272Z"/><path transform="translate(2,1)" d="M87 306Q86 301 92 298C156 274 216 252 276 224C348 192 408 158 450 129Q455 126 457 133C476 200 455 273 407 329C358 388 287 419 222 415C159 412 104 375 87 306Z"/></svg><rect x="100" y="100" width="824" height="824" rx="185" fill="none" stroke="var(--edge)" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>';
const MARKS = { ok: '<path d="m5 12.5 4.5 4.5L19 7.5"/>', bad: '<path d="M12 8v5M12 17h.01"/><circle cx="12" cy="12" r="9"/>' };
const PAGE = (title, body, tone = 'bad') => `<!doctype html><html lang="${getLocale()}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<style>${STYLE}</style></head>
<body><div class="brand">${BRAND}<span>Oh! About</span></div><main><section><div class="badge ${tone}"><svg viewBox="0 0 24 24" aria-hidden="true">${MARKS[tone]}</svg></div><h1>${title}</h1>${body ? `<p>${body}</p>` : ''}</section></main></body></html>`;
const PAGE_HEADERS = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", 'Referrer-Policy': 'no-referrer' };

async function postForm(fetchImpl, url, form, signal) {
  const res = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: new URLSearchParams(form).toString(), signal });
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, body };
}

/**
 * 루프백 로그인. → { refreshToken, accessToken, accessExp, scopes, email }
 * @param {object} o
 * @param {(url:string) => any} o.open 브라우저로 열기(shell.openExternal)
 * @param {AbortSignal} [o.signal] [취소]
 */
export async function loopbackLogin({ endpoints = REAL_GOOGLE, clientId, clientSecret = '', scopes, loginHint = '', open, fetchImpl = globalThis.fetch, timeoutMs = LOGIN_TIMEOUT_MS, signal, now = Date.now }) {
  if (!CLIENT_ID_RE.test(String(clientId || ''))) throw fail('bad_client', tr('main.oauth.oauthClientIdIsnt'));
  const pk = pkcePair();
  const state = newState();
  let server;
  const code = await new Promise((resolve, reject) => {
    let timer;
    const done = (err, value) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      // 응답을 다 보낸 뒤 닫아요
      setTimeout(() => { try { server.close(); server.closeAllConnections?.(); } catch {} }, 50).unref?.();
      if (err) reject(err); else resolve(value);
    };
    const onAbort = () => done(fail('cancelled', tr('main.oauth.googleSignCanceled')));
    server = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (req.method !== 'GET' || (!u.searchParams.has('code') && !u.searchParams.has('error'))) { res.writeHead(404, PAGE_HEADERS); res.end(PAGE(tr('main.oauth.notFound'), '')); return; }
      if (!same(u.searchParams.get('state'), state)) {
        res.writeHead(400, PAGE_HEADERS); res.end(PAGE(tr('main.oauth.signWasntCompleted'), tr('main.oauth.goBackOhaboutTry')));
        done(fail('bad_state', tr('main.oauth.googleSignStoppedBecause')));
        return;
      }
      const err = u.searchParams.get('error');
      if (err) {
        res.writeHead(200, PAGE_HEADERS); res.end(PAGE(tr('main.oauth.signWasntCompleted'), tr('main.oauth.goBackOhaboutTry')));
        const why = err === 'access_denied' ? 'denied' : COMPANY_BLOCK.has(err) ? 'company_blocked' : 'oauth_error';
        done(fail(why, why === 'denied' ? tr('main.oauth.didntAllowAccessGoogle') : why === 'company_blocked' ? tr('main.oauth.companyBlocked') : tr('main.oauth.googleRefusedSign', { slice: err.slice(0, 40) })));
        return;
      }
      res.writeHead(200, PAGE_HEADERS); res.end(PAGE(tr('main.oauth.googleSignDone'), tr('main.oauth.closeWindowGoBack'), 'ok'));
      done(null, u.searchParams.get('code'));
    });
    server.on('error', (e) => done(fail('loopback', tr('main.oauth.couldntOpenAddressReceives', { message: e.code || e.message }))));
    server.listen(0, '127.0.0.1', async () => {
      const redirectUri = `http://127.0.0.1:${server.address().port}`;
      server.redirectUri = redirectUri;
      timer = setTimeout(() => done(fail('timeout', tr('main.oauth.googleSignWasntCompleted'))), timeoutMs);
      timer.unref?.();
      if (signal?.aborted) { onAbort(); return; }
      signal?.addEventListener('abort', onAbort);
      try { await open(authUrl({ endpoints, clientId, redirectUri, scopes, state, challenge: pk.challenge, loginHint })); } catch (e) { done(fail('open', tr('main.oauth.couldntOpenBrowser', { e: String(e?.message || e).replace(/https?:\S+/g, '').trim() }))); }
    });
  });
  const t = await postForm(fetchImpl, endpoints.token, {
    client_id: clientId, ...(clientSecret ? { client_secret: clientSecret } : {}), code, code_verifier: pk.verifier, grant_type: 'authorization_code', redirect_uri: server.redirectUri,
  }, signal);
  if (!t.ok || !t.body.access_token) throw fail('token', tr('main.oauth.couldntGetTokenGoogle', { slice: String(t.body.error || t.status).slice(0, 40) }));
  if (!t.body.refresh_token) throw fail('no_refresh', tr('main.oauth.googleDidntGiveLong'));
  const scopesGot = String(t.body.scope || scopes.join(' ')).split(/\s+/).filter(Boolean);
  const u = await fetchImpl(endpoints.userinfo, { headers: { Authorization: `Bearer ${t.body.access_token}` }, signal });
  const info = await u.json().catch(() => ({}));
  if (!u.ok || typeof info.email !== 'string' || !info.email.trim()) throw fail('userinfo', tr('main.oauth.couldntReadGoogleAccount'));
  return {
    refreshToken: t.body.refresh_token, accessToken: t.body.access_token, accessExp: now() + (Number(t.body.expires_in) || 3600) * 1000,
    scopes: scopesGot, email: info.email.toLowerCase(), emailVerified: info.email_verified !== false,
  };
}

/** refresh 토큰 → 새 접근 토큰. invalid_grant 는 다시 로그인이 필요해요(code relogin). */
export async function refreshAccess({ endpoints = REAL_GOOGLE, clientId, clientSecret = '', refreshToken, fetchImpl = globalThis.fetch, now = Date.now }) {
  let r;
  try {
    r = await postForm(fetchImpl, endpoints.token, { client_id: clientId, ...(clientSecret ? { client_secret: clientSecret } : {}), refresh_token: refreshToken, grant_type: 'refresh_token' });
  } catch (e) { throw fail('network', tr('main.google.cantReach', { why: e?.code || e?.message || 'network' }), { detail: e?.code || e?.message || 'network' }); }
  if (!r.ok) {
    if (r.body.error === 'invalid_grant' || r.body.error === 'unauthorized_client' || r.body.error === 'invalid_client') {
      throw fail('relogin', r.body.error === 'invalid_grant' ? tr('main.oauth.googleSignHasEnded') : tr('main.oauth.oauthClientCantUsed'));
    }
    throw fail('token', tr('main.oauth.couldntGetNewToken', { status: r.status }), { status: r.status });
  }
  return { accessToken: r.body.access_token, accessExp: now() + (Number(r.body.expires_in) || 3600) * 1000, scopes: r.body.scope ? String(r.body.scope).split(/\s+/) : null };
}

export async function revokeToken({ endpoints = REAL_GOOGLE, token, fetchImpl = globalThis.fetch, timeoutMs = 10e3 }) {
  try {
    const r = await postForm(fetchImpl, endpoints.revoke, { token }, AbortSignal.timeout(timeoutMs));
    return r.ok || r.status === 400; // 이미 취소된 토큰은 400(invalid_token)
  } catch { return false; }
}

/** 다운로드한 client_secret_….json(데스크톱 앱) → { clientId, clientSecret }. 웹 앱 클라이언트는 루프백을 받지 않아 거절해요. */
export function parseClientJson(text) {
  let v;
  try { v = JSON.parse(String(text || '')); } catch { throw fail('bad_json', tr('main.oauth.couldntReadJsonFile')); }
  if (v?.web && !v?.installed) throw fail('web_client', tr('main.oauth.webApplicationClientCreate'));
  const c = v?.installed;
  if (!c || !CLIENT_ID_RE.test(String(c.client_id || ''))) throw fail('bad_json', tr('main.oauth.isntDesktopAppClient'));
  return { clientId: c.client_id, clientSecret: typeof c.client_secret === 'string' ? c.client_secret : '' };
}
/** 화면에 보일 클라이언트 앞부분(1234…apps.googleusercontent.com) */
export const clientHint = (id) => { const s = String(id || ''); const head = s.split('-')[0].slice(0, 6); return s ? `${head}…apps.googleusercontent.com` : ''; };

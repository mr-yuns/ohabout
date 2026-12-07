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

const PAGE = (title, body) => `<!doctype html><html lang="${getLocale()}"><head><meta charset="utf-8"><title>${title}</title>
<style>:root{color-scheme:light dark}body{font:1rem/1.6 system-ui,sans-serif;margin:0;padding:3rem 1.25rem}main{max-width:28rem;margin:0 auto}h1{font-size:1.3rem}</style></head>
<body><main><h1>${title}</h1><p>${body}</p></main></body></html>`;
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
        res.writeHead(400, PAGE_HEADERS); res.end(PAGE(tr('main.oauth.signWasntCompleted'), tr('main.oauth.confirmationValueStateDoesnt')));
        done(fail('bad_state', tr('main.oauth.googleSignStoppedBecause')));
        return;
      }
      const err = u.searchParams.get('error');
      if (err) {
        res.writeHead(200, PAGE_HEADERS); res.end(PAGE(tr('main.oauth.signWasntCompleted'), tr('main.oauth.goBackOhaboutTry')));
        done(fail(err === 'access_denied' ? 'denied' : 'oauth_error', err === 'access_denied' ? tr('main.oauth.didntAllowAccessGoogle') : tr('main.oauth.googleRefusedSign', { slice: err.slice(0, 40) })));
        return;
      }
      res.writeHead(200, PAGE_HEADERS); res.end(PAGE(tr('main.oauth.googleSignDone'), tr('main.oauth.closeWindowGoBack')));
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
      try { await open(authUrl({ endpoints, clientId, redirectUri, scopes, state, challenge: pk.challenge, loginHint })); } catch (e) { done(fail('open', tr('main.oauth.couldntOpenBrowser', { e: e?.message || e }))); }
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
  if (!u.ok || typeof info.email !== 'string') throw fail('userinfo', tr('main.oauth.couldntReadGoogleAccount'));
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

export async function revokeToken({ endpoints = REAL_GOOGLE, token, fetchImpl = globalThis.fetch }) {
  try {
    const r = await postForm(fetchImpl, endpoints.revoke, { token });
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

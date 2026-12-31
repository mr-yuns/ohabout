// 앱에서 한 번 하는 MCP 로그인(OAuth). 토큰은 secrets.mjs 의 잠근 칸에만 있고, 에이전트에는 가지 않아요(이음이 요청마다 붙임).
//   · 등록(동적 등록)·PKCE·토큰 바꾸기와 갱신은 MCP SDK 의 auth() 가 하고, 여기서는 저장·되돌림 주소·state 확인·기다리기를 맡아요.
//   · 되돌림 주소는 127.0.0.1 의 그때 연 문 하나예요. state 가 맞는 답 하나만 받고 닫아요. 5분이 지나거나 취소하면 그만둬요.
//   · 토큰과 등록은 받은 서버의 출처(origin)와 함께 적어요. 지금 정의의 출처와 다르면 쓰지 않아요: 업데이트로 주소가 바뀐 도구가 앞 서비스의 토큰을 새 주소로 보내지 않게.
//   · 앱을 등록받지 않는 서비스면 { token: true } 로 답해요(부르는 쪽이 토큰을 직접 넣는 칸을 엶).
//   · 갱신은 도구마다 한 번에 하나만: 여러 작업이 함께 갱신하면 바뀐 갱신 토큰을 서로 무효로 만들어요.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { auth, extractWWWAuthenticateParams } from '@modelcontextprotocol/sdk/client/auth.js';
import { BRAND_NAME } from '../../core/brand.mjs';
import { t } from '../../core/i18n/index.mjs';
import { localError } from '../localError.mjs';

export const LOGIN_MS = 5 * 60e3;
const FINISH_MS = 30e3; // 브라우저에서 돌아온 뒤 토큰을 받는 만큼
const fail = (key, params) => localError(t(`main.tools.${key}`, params), { key: `main.tools.${key}`, ...(params ? { params } : {}) });
const LOOP = /^(127\.0\.0\.1|localhost|\[::1\])$/;
const same = (a, b) => { const [x, y] = [Buffer.from(String(a)), Buffer.from(String(b))]; return x.length === y.length && timingSafeEqual(x, y); };

export class ToolAuth {
  constructor({ secrets, openExternal = () => {}, fetch: fetchImpl = fetch, loginMs = LOGIN_MS, warn = () => {} }) { Object.assign(this, { secrets, openExternal, fetch: fetchImpl, loginMs, warn }); this.locks = new Map(); this.waits = new Map(); }

  /** 이 출처에서 받은 칸(다른 출처의 것이면 빈 칸) */
  async #slot(id, mcp, origin) { const s = (await this.secrets.get(id)).auth?.[mcp]; return s?.origin === origin ? s : {}; }
  /** 고쳐 적기. 그사이 다른 출처의 칸이 되었으면(업데이트 뒤 새로 로그인함) 건드리지 않아요 */
  #keep(id, mcp, origin, patch) { return this.secrets.update(id, (s) => (s.auth?.[mcp]?.origin === origin ? { ...s, auth: { ...s.auth, [mcp]: { ...s.auth[mcp], ...patch } } } : s)); }
  /** 지금 정의의 출처가 아닌 칸을 지워요 */
  async only(id, mcp, serverUrl) {
    const origin = new URL(serverUrl).origin;
    const s = (await this.secrets.get(id)).auth?.[mcp];
    if (s && s.origin !== origin) await this.secrets.update(id, (x) => ({ ...x, auth: Object.fromEntries(Object.entries(x.auth || {}).filter(([n, v]) => n !== mcp || v?.origin === origin)) }));
  }

  /** signal: 그만둔 로그인이면 뒤늦게 온 것을 적지 않아요 */
  #provider(id, mcp, origin, { redirect = '', open = null, state = '', signal = null } = {}) {
    let verifier = '';
    const slot = () => this.#slot(id, mcp, origin);
    const keep = async (patch) => { if (!signal?.aborted) await this.#keep(id, mcp, origin, patch); };
    return {
      get redirectUrl() { return redirect || 'http://127.0.0.1/callback'; },
      get clientMetadata() { return { client_name: BRAND_NAME, redirect_uris: [redirect || 'http://127.0.0.1/callback'], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }; },
      state: () => state,
      clientInformation: async () => (await slot()).client,
      saveClientInformation: (client) => keep({ client, redirect }),
      tokens: async () => (await slot()).tokens,
      saveTokens: async (tokens) => { const old = (await slot()).tokens; await keep({ tokens: { ...tokens, ...(tokens.refresh_token || !old?.refresh_token ? {} : { refresh_token: old.refresh_token }) }, exp: tokens.expires_in ? Date.now() + tokens.expires_in * 1000 : 0 }); },
      redirectToAuthorization: (url) => { if (open) return open(url); return undefined; }, // 작업 중에는 브라우저를 열지 않아요(로그인 필요로 알림)
      saveCodeVerifier: (v) => { verifier = v; },
      codeVerifier: () => verifier,
      invalidateCredentials: (scope) => (scope === 'verifier' || scope === 'discovery' ? undefined : keep({ ...(scope !== 'tokens' ? { client: undefined } : {}), ...(scope !== 'client' ? { tokens: undefined } : {}) })),
    };
  }

  /**
   * 토큰을 붙이는 fetch. 만료가 가깝거나 401 이면 한 번 갱신해 다시 보내요. 갱신할 수 없으면 401 답을 그대로 돌려줘요.
   * 토큰은 그 서버의 주소(같은 출처)로 가는 요청에만 붙여요.
   */
  fetcher(id, mcp, serverUrl) {
    const origin = new URL(serverUrl).origin;
    return async (input, init = {}) => {
      const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
      const send = (token) => { const headers = new Headers(init.headers); if (token) headers.set('authorization', `Bearer ${token}`); return this.fetch(url, { ...init, headers }); };
      if (url.origin !== origin) return this.fetch(url, init);
      const slot = await this.#slot(id, mcp, origin);
      let token = slot.tokens?.access_token || '';
      if (token && slot.exp && slot.exp - Date.now() < 60e3 && slot.tokens.refresh_token) token = await this.#renew(id, mcp, serverUrl, token, {}) || token;
      const res = await send(token);
      if (res.status !== 401 || !token) return res;
      const fresh = await this.#renew(id, mcp, serverUrl, token, extractWWWAuthenticateParams(res));
      if (!fresh || fresh === token) return res;
      await res.body?.cancel().catch(() => {});
      return send(fresh);
    };
  }
  /** 갱신한 토큰(다른 작업이 이미 갱신했으면 그것). 안 되면 '' */
  #renew(id, mcp, serverUrl, used, { resourceMetadataUrl, scope }) {
    const { origin } = new URL(serverUrl);
    const at = `${id}/${mcp}/${origin}`;
    if (!this.locks.has(at)) this.locks.set(at, (async () => {
      const slot = await this.#slot(id, mcp, origin);
      if (slot.tokens?.access_token && slot.tokens.access_token !== used) return slot.tokens.access_token;
      if (!slot.tokens?.refresh_token || !slot.client) return '';
      try { if (await auth(this.#provider(id, mcp, origin, { redirect: slot.redirect }), { serverUrl, resourceMetadataUrl, scope, fetchFn: this.fetch }) === 'AUTHORIZED') return (await this.#slot(id, mcp, origin)).tokens?.access_token || ''; } catch (e) { this.warn('renew', e); }
      return '';
    })().finally(() => this.locks.delete(at)));
    return this.locks.get(at);
  }

  /** 브라우저로 로그인해요. 끝나면 { ok: true }, 앱을 등록받지 않는 서비스면 { token: true }. 취소·시간 지남·거절은 던져요 */
  async login(id, mcp, serverUrl, { name = '' } = {}) {
    this.cancel(id);
    // 어느 단계에서든 취소·시간 제한이 들게 모든 기다림을 stopped 와 겨루고, 가던 요청도 끊어요
    const off = new AbortController();
    let halt;
    const stopped = new Promise((_, no) => { halt = (e) => { off.abort(e); no(e); }; });
    stopped.catch(() => {});
    const orStop = (work) => { work.catch(() => {}); return Promise.race([work, stopped]); };
    const wait = { cancel: () => halt(Object.assign(fail('loginCanceled'), { code: 'cancelled' })) };
    this.waits.set(id, wait);
    const { origin } = new URL(serverUrl);
    const fetchFn = (u, init) => this.fetch(u, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, off.signal]) : off.signal });
    const state = randomBytes(24).toString('base64url');
    let done;
    let lost;
    const answer = new Promise((ok, no) => { done = ok; lost = no; });
    answer.catch(() => {});
    const server = createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (req.method !== 'GET' || u.pathname !== '/callback' || !LOOP.test(String(req.headers.host || '').replace(/:\d+$/, '')) || !same(u.searchParams.get('state') || '', state)) { res.writeHead(404, { connection: 'close' }).end(); return; }
      const code = u.searchParams.get('code');
      const text = t(code ? 'main.tools.pageDone' : 'main.tools.pageFailed').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'", connection: 'close' });
      res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${BRAND_NAME}</title><style>body{font:17px/1.6 -apple-system,sans-serif;display:grid;place-items:center;min-height:90vh;margin:0;color-scheme:light dark}</style><p>${text}</p>`);
      if (code) done(code); else lost(fail(u.searchParams.get('error') === 'access_denied' ? 'loginDenied' : 'loginFailed', { name }));
    });
    let timer = setTimeout(() => halt(fail('loginTimeout')), this.loginMs);
    try {
      const slot = await this.#slot(id, mcp, origin);
      // 앞에 등록한 되돌림 주소의 문을 다시 열 수 있으면 그 등록을 그대로 쓰고, 아니면 새로 등록해요(주소를 글자 그대로 견주는 서비스가 있음)
      const listen = (port) => new Promise((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', () => { server.off('error', no); ok(server.address().port); }); });
      const before = Number(/^http:\/\/127\.0\.0\.1:(\d+)\/callback$/.exec(slot.redirect || '')?.[1]) || 0;
      let port = before && slot.client ? await listen(before).catch(() => 0) : 0;
      const again = !!port;
      if (!port) port = await listen(0);
      server.on('error', () => {});
      const redirect = `http://127.0.0.1:${port}/callback`;
      let hint = {};
      try {
        const res = await orStop(fetchFn(serverUrl, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'ohabout', version: '1' } } }), signal: AbortSignal.timeout(20e3) }));
        hint = res.status === 401 ? extractWWWAuthenticateParams(res) : {};
        await res.body?.cancel().catch(() => {});
      } catch (e) { throw e?.local ? e : fail('cantConnect'); }
      let opened = false;
      const provider = this.#provider(id, mcp, origin, { redirect, state, signal: off.signal, open: (url) => { if (off.signal.aborted) return undefined; if (!(url.protocol === 'https:' || (url.protocol === 'http:' && LOOP.test(url.hostname)))) throw fail('loginFailed', { name }); opened = true; return this.openExternal(url.href); } });
      // 새 칸으로 시작해요: 다른 출처의 것은 버리고, 같은 출처면 등록만 이어 써요
      await orStop(this.secrets.update(id, (s) => ({ ...s, auth: { ...s.auth, [mcp]: { origin, ...(again ? { client: slot.client, redirect: slot.redirect } : {}) } } })));
      const first = await orStop(Promise.race([auth(provider, { serverUrl, ...hint, fetchFn }).catch((e) => {
        if (e?.local) throw e;
        this.warn('login', e);
        // 등록을 받지 않거나(등록 주소 없음) 정해 둔 앱만 받는 서비스
        if (!opened && /dynamic client registration|registration|invalid_client_metadata|unauthorized_client|HTTP 40[0135]/i.test(`${e?.message} ${e?.errorCode || ''}`)) return 'TOKEN';
        throw fail('loginFailed', { name });
      }), answer.then(() => 'EARLY')]));
      if (first === 'TOKEN') return { token: true };
      if (first !== 'AUTHORIZED') {
        const code = await orStop(answer);
        clearTimeout(timer);
        timer = setTimeout(() => halt(fail('tooSlow')), Math.min(this.loginMs, FINISH_MS));
        try { if (await orStop(auth(provider, { serverUrl, ...hint, authorizationCode: code, fetchFn })) !== 'AUTHORIZED') throw new Error('not authorized'); } catch (e) { if (e?.local) throw e; this.warn('login', e); throw fail('loginFailed', { name }); }
      }
      return { ok: true };
    } finally {
      clearTimeout(timer);
      if (this.waits.get(id) === wait) this.waits.delete(id);
      server.close();
      server.closeAllConnections?.();
    }
  }
  cancel(id) { this.waits.get(id)?.cancel(); }
  logout(id) { return this.secrets.update(id, (s) => ({ ...s, auth: undefined })); }
}

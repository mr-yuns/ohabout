// 이 Mac 의 Google 연결(서비스 봇 설계안 4.3 Google·4.4·6.4·7.3.2·7.9, 9절 PR 12). 로그인·토큰 갱신·끊기·원본 답(답장 초안·일정 메모)을 맡아요.
// 토큰은 store.mjs(키체인)에만 두고, 서버에는 메일·이은 Mac·받은 범위·테스트 모드만 알려요(PUT /api/svc-connect/google). 에이전트는 토큰을 보지 않아요.
//   status()                       화면 상태: 클라이언트 있음·로그인·메일·범위·테스트 모드·다시 로그인 필요·서버 연결 번호
//   saveClient({ clientId, clientSecret, testing })   마법사 4걸음(데스크톱 앱 클라이언트), JSON 은 parseClientJson
//   login({ send, calendarWrite }) 루프백 + PKCE 로그인(oauth.mjs) → 키체인 → 서버에 알림. 받은 범위는 이어 가요(보내기·일정 고치기는 켤 때만 추가 동의)
//   disconnect()                   Google 에서 토큰 폐기 → 서버 연결 지움(그 연결의 트리거가 멈춤) → 키체인 칸 지움
//   token()                        접근 토큰(1분 남으면 갱신). invalid_grant 면 "다시 로그인 필요"로 표시하고 서버에 알림, 그동안 외부 이벤트는 멈춰요
//   draftReply·sendDraft·calendarNote   실행기(runner.mjs)가 결과로 원본에 답할 때(보내기는 주인 승인 뒤에만)
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import { CLIENT_ID_RE, REAL_GOOGLE, clientHint, loopbackLogin, refreshAccess, revokeToken } from './oauth.mjs';
import { gmailApi, parseMessage, replyRaw } from './gmail.mjs';
import { calendarApi } from './calendar.mjs';
import { googleScopes, GOOGLE_SCOPE } from '../../../core/hookPresets/google.mjs';
import { t } from '../../../core/i18n/index.mjs';

const fail = (code, message, extra = {}) => Object.assign(new Error(message), { code, friendly: true, ...extra });
export const hashId = (s) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 32);
const REFRESH_EARLY_MS = 60e3;

export class GoogleService extends EventEmitter {
  /**
   * @param {object} o
   * @param {import('./store.mjs').GoogleStore} o.store
   * @param {() => string|null} o.key 지금 계정 칸 이름(서버 범위 + 사용자 번호). 로그아웃이면 null
   * @param {(m:string,p:string,b?:any)=>Promise<any>} o.api 방 서버
   * @param {() => string} o.device · @param {() => string} o.deviceName
   * @param {(url:string)=>any} o.open 브라우저 열기
   */
  constructor({ store, key, api, device, deviceName = () => 'Mac', open, endpoints = REAL_GOOGLE, fetchImpl = globalThis.fetch, now = Date.now, log = { info() {}, warn() {} } }) {
    super();
    Object.assign(this, { store, key, api, device, deviceName, open, endpoints, fetchImpl, now, log });
    this.refreshing = null;
    this.loginAc = null;
  }

  #key() {
    const k = this.key();
    if (!k) throw fail('logged_out', t('main.service.signFirstThenConnect'));
    return k;
  }
  #changed() { this.emit('changed'); }

  async account() { const k = this.key(); return k ? this.store.get(k) : null; }

  /** 화면에 보일 상태(토큰·비밀은 빼요) */
  async status() {
    let a = null;
    let keychain = true;
    try { keychain = await this.store.available(); a = await this.account(); } catch (e) { if (e?.code === 'keychain') keychain = false; else throw e; }
    const t = a?.token;
    return {
      keychain, hasClient: !!a?.client?.clientId, clientHint: clientHint(a?.client?.clientId), testing: !!a?.client?.testing,
      connected: !!t?.refreshToken, email: t?.email || '', scopes: t?.scopes || [], loginAt: t?.loginAt || null,
      relogin: !!a?.relogin, error: a?.error || '', connId: a?.connId || null, loggingIn: !!this.loginAc, device: this.device(),
    };
  }

  /** 마법사 4걸음: 데스크톱 앱 클라이언트 ID·보안 비밀(+ 동의 화면이 테스트 모드인지) */
  async saveClient({ clientId, clientSecret = '', testing = false }) {
    const id = String(clientId || '').trim();
    if (!CLIENT_ID_RE.test(id)) throw fail('bad_client', t('main.service.clientIdEndsApps'));
    const secret = String(clientSecret || '').trim();
    if (secret.length > 200 || /\s/.test(secret)) throw fail('bad_client', t('main.service.clientSecretIsntValid'));
    await this.store.update(this.#key(), (a) => {
      const changed = a?.client?.clientId && a.client.clientId !== id;
      // 클라이언트를 바꾸면 그 클라이언트로 받은 토큰은 쓸 수 없어요(다시 로그인)
      return { ...(a || {}), client: { clientId: id, clientSecret: secret, testing: testing === true }, ...(changed ? { relogin: !!a?.token, error: changed && a?.token ? t('main.service.oauthClientChangedSign') : '' } : {}) };
    });
    this.#changed();
    return this.status();
  }

  /** 테스트 모드 표시만 바꾸기(동의 화면을 프로덕션으로 게시한 뒤) */
  async setTesting(testing) {
    await this.store.update(this.#key(), (a) => (a ? { ...a, client: { ...(a.client || {}), testing: testing === true } } : a));
    const a = await this.account();
    if (a?.token?.refreshToken) await this.#announce(a).catch((e) => this.log.warn('google', 'Google 연결 상태를 서버에 알리지 못했어요', e)); // hangul-ok: log
    this.#changed();
    return this.status();
  }

  /** 서버에 이 Mac 의 로그인을 알려요(토큰은 보내지 않음) */
  async #announce(a) {
    const r = await this.api('PUT', '/api/svc-connect/google', {
      device: this.device(), deviceName: this.deviceName(), email: a.token.email, scopes: a.token.scopes, testing: !!a.client?.testing, clientHint: clientHint(a.client?.clientId), loginAt: a.token.loginAt,
    });
    const connId = r?.connection?.id ?? null;
    if (connId && connId !== a.connId) await this.store.update(this.#key(), (cur) => (cur ? { ...cur, connId } : cur));
    return connId;
  }

  /** Google 로 로그인(브라우저 동의). 지금 받은 범위는 이어 가고, send·calendarWrite 를 켜면 그 범위를 더 청해요. */
  async login({ send, calendarWrite } = {}) {
    const key = this.#key();
    const a = await this.store.get(key);
    if (!a?.client?.clientId) throw fail('no_client', t('main.service.enterOauthClientDesktop'));
    if (!(await this.store.available())) throw fail('keychain', t('main.service.googleCantConnectedBecause'));
    const had = new Set(a.token?.scopes || []);
    const scopes = googleScopes({ send: send ?? had.has(GOOGLE_SCOPE.gmailSend), calendarWrite: calendarWrite ?? had.has(GOOGLE_SCOPE.calEvents) });
    this.loginAc?.abort();
    const ac = new AbortController();
    this.loginAc = ac;
    this.#changed();
    try {
      const t = await loopbackLogin({ endpoints: this.endpoints, clientId: a.client.clientId, clientSecret: a.client.clientSecret, scopes, loginHint: a.token?.email || '', open: this.open, fetchImpl: this.fetchImpl, signal: ac.signal, now: this.now });
      const oldRefresh = a.token?.refreshToken && a.token.refreshToken !== t.refreshToken ? a.token.refreshToken : '';
      const sameAccount = !a.token?.email || a.token.email === t.email;
      const next = await this.store.update(key, (cur) => ({
        ...(cur || {}), token: { refreshToken: t.refreshToken, accessToken: t.accessToken, accessExp: t.accessExp, scopes: t.scopes, email: t.email, loginAt: this.now() },
        relogin: false, error: '', ...(sameAccount ? {} : { poll: undefined, connId: null }),
      }));
      // 옛 refresh 토큰은 폐기해요(새로 받은 것만 남게)
      if (oldRefresh) void revokeToken({ endpoints: this.endpoints, token: oldRefresh, fetchImpl: this.fetchImpl });
      await this.#announce(next);
      this.log.info('google', 'Google 에 로그인했어요'); // hangul-ok: log
      return this.status();
    } finally {
      if (this.loginAc === ac) this.loginAc = null;
      this.#changed();
    }
  }
  cancelLogin() { this.loginAc?.abort(); }

  /** [끊기]: Google 에서 토큰 폐기 → 서버 연결 지움 → 키체인 칸의 토큰·확인 위치 지움(클라이언트는 남겨 다시 로그인하기 쉽게, forgetClient 면 함께) */
  async disconnect({ forgetClient = false } = {}) {
    const key = this.#key();
    const a = await this.store.get(key);
    let revoked = true;
    if (a?.token?.refreshToken) revoked = await revokeToken({ endpoints: this.endpoints, token: a.token.refreshToken, fetchImpl: this.fetchImpl });
    if (a?.connId) await this.api('DELETE', `/api/svc-connect/connections/${a.connId}`).catch((e) => { if (e?.status !== 404) throw e; });
    await this.store.update(key, (cur) => (forgetClient || !cur?.client ? null : { client: cur.client }));
    this.#changed();
    return { revoked };
  }
  /** 서버에서 연결이 지워졌을 때(폰 [끊기]): 이 Mac 에서도 토큰을 폐기하고 지워요 */
  async dropped() {
    const a = await this.account();
    if (!a?.token) return;
    await revokeToken({ endpoints: this.endpoints, token: a.token.refreshToken, fetchImpl: this.fetchImpl });
    await this.store.update(this.#key(), (cur) => (cur?.client ? { client: cur.client } : null));
    this.log.info('google', '다른 기기에서 끊은 Google 연결을 이 Mac 에서도 지웠어요'); // hangul-ok: log
    this.#changed();
  }

  /** 다시 로그인 필요로 표시하고 서버에 알려요(외부 이벤트는 다시 로그인할 때까지 멈춤) */
  async markRelogin(message) {
    const a = await this.store.update(this.#key(), (cur) => (cur ? { ...cur, relogin: true, error: message, token: cur.token ? { ...cur.token, accessToken: '', accessExp: 0 } : cur.token } : cur));
    if (a?.connId) await this.api('POST', `/api/svc-connect/google/${a.connId}/state`, { state: 'relogin', error: message }).catch((e) => this.log.warn('google', '다시 로그인 필요를 서버에 알리지 못했어요', e)); // hangul-ok: log
    this.log.warn('google', `Google 다시 로그인 필요: ${message}`); // hangul-ok: log
    this.#changed();
  }

  /** 접근 토큰(필요하면 갱신, 겹치지 않게 한 번에 하나) */
  async token({ force = false } = {}) {
    const a = await this.account();
    if (!a?.token?.refreshToken) throw fail('not_connected', t('main.service.youreNotSignedGoogle'));
    if (a.relogin) throw fail('relogin', a.error || t('main.service.googleSignHasEnded'));
    if (!force && a.token.accessToken && a.token.accessExp - REFRESH_EARLY_MS > this.now()) return a.token.accessToken;
    if (!this.refreshing) {
      this.refreshing = (async () => {
        try {
          const r = await refreshAccess({ endpoints: this.endpoints, clientId: a.client.clientId, clientSecret: a.client.clientSecret, refreshToken: a.token.refreshToken, fetchImpl: this.fetchImpl, now: this.now });
          await this.store.update(this.#key(), (cur) => (cur ? { ...cur, token: { ...cur.token, accessToken: r.accessToken, accessExp: r.accessExp, ...(r.scopes ? { scopes: r.scopes } : {}) } } : cur));
          return r.accessToken;
        } catch (e) {
          if (e?.code === 'relogin') await this.markRelogin(e.message);
          throw e;
        } finally { this.refreshing = null; }
      })();
    }
    return this.refreshing;
  }

  /** Google API 부르기(접근 토큰을 붙임, 401 이면 한 번 갱신해 다시). 실패는 { status, code } 를 단 오류 */
  req = async (method, url, body) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.token({ force: attempt > 0 });
      let res;
      try {
        res = await this.fetchImpl(url, { method, headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20e3) });
      } catch (e) { throw fail('network', t('main.google.cantReach', { why: e?.name === 'TimeoutError' ? t('main.google.twentySeconds') : e?.code || 'network' }), { detail: e?.name === 'TimeoutError' ? 20 : e?.code || 'network' }); } // detail: 카드가 언어별로 다시 그릴 날것
      if (res.status === 401 && attempt === 0) continue;
      const data = res.status === 204 ? {} : await res.json().catch(() => ({}));
      if (res.ok) return data;
      if (res.status === 401) { await this.markRelogin(t('main.service.googleDidntAcceptToken')); throw fail('relogin', t('main.service.googleSignHasEnded2'), { status: 401 }); }
      throw fail(res.status === 403 && /insufficient|scope/i.test(JSON.stringify(data)) ? 'scope' : 'google', t('main.service.googleAnswered', { status: res.status }), { status: res.status, retryAfter: Number(res.headers.get('retry-after')) || undefined });
    }
    throw fail('google', t('main.service.couldntReachGoogle'));
  };
  get gmail() { return gmailApi(this.req, this.endpoints.gmail); }
  get calendar() { return calendarApi(this.req, this.endpoints.calendar); }

  /** 확인 위치(poller): 계정 칸의 poll 만 읽고 고쳐요 */
  async pollState() { return (await this.account())?.poll || {}; }
  savePoll(fn) { return this.store.update(this.#key(), (cur) => (cur?.token ? { ...cur, poll: fn(cur.poll || {}) } : cur)); }

  // ---------- 원본 답(실행기)

  /** 메일 스레드에 답장 초안(보내지 않음). target: 봉한 본문의 ref.target({ messageId: Gmail 번호, threadId }) → { draftId, extId } */
  async draftReply(target, text) {
    if (!target?.id || !target?.threadId) throw fail('no_target', t('main.service.couldntFindEmailReply'));
    const a = await this.account();
    const m = parseMessage(await this.gmail.get(target.id, 'metadata'));
    const raw = replyRaw({ ...m, threadId: target.threadId }, text, { from: a?.token?.email || '' });
    const d = await this.gmail.draftReply({ threadId: target.threadId, raw });
    return { draftId: d.id, extId: hashId(`draft:${d.id}`) };
  }
  /** 초안 보내기: runner 가 주인 승인(강제)을 받은 뒤에만 불러요 */
  async sendDraft(draftId) {
    const a = await this.account();
    if (!(a?.token?.scopes || []).includes(GOOGLE_SCOPE.gmailSend)) throw fail('scope', t('main.service.googleSignDoesntAllow'));
    return this.gmail.sendDraft(draftId);
  }
  /** 일정 설명 끝에 메모(일정 고치기 허용 + 동의가 있을 때만) */
  async calendarNote(target, note) {
    const a = await this.account();
    if (!(a?.token?.scopes || []).includes(GOOGLE_SCOPE.calEvents)) throw fail('scope', t('main.service.googleSignDoesntAllow2'));
    if (!target?.calendarId || !target?.eventId) throw fail('no_target', t('main.service.couldntFindEventAdd'));
    await this.calendar.appendNote(target.calendarId, target.eventId, note);
    return { extId: hashId(`note:${target.calendarId}:${target.eventId}`) };
  }

  // ---------- 둘러보기(PR 13, 읽기만)

  /**
   * 둘러보기 자료: 지난 하루 안 읽은 메일(보낸 사람·제목·날짜만, 10개)과 기본 캘린더의 앞으로 12시간 일정(제목·시작·참석자 수, 20개).
   * 본문·첨부는 읽지 않아요. → { mail: [{ from, subject, date }], events: [{ title, start, attendees }] }
   */
  async lookAround({ mail = false, calendar = false, now = Date.now() } = {}) {
    const out = { mail: [], events: [] };
    if (mail) {
      for (const m of await this.gmail.list('is:unread newer_than:1d -in:drafts', { max: 10 })) {
        const p = parseMessage(await this.gmail.get(m.id, 'metadata'));
        out.mail.push({ from: p.from, subject: p.subject || '(제목 없음)', date: p.date || '' }); // hangul-ok: fallback title in summary data
      }
    }
    if (calendar) {
      const items = await this.calendar.upcoming('primary', { timeMin: new Date(now).toISOString(), timeMax: new Date(now + 12 * 3600e3).toISOString() });
      for (const e of items) {
        if (e.status === 'cancelled') continue;
        out.events.push({ title: e.summary || '(제목 없음)', start: e.start?.dateTime || e.start?.date || '', attendees: (e.attendees || []).length }); // hangul-ok: fallback title in summary data
      }
    }
    return out;
  }

  // ---------- 화면(규칙 시트)

  labels() { return this.gmail.labels(); }
  calendars() { return this.calendar.calendars(); }
  /** 거르기 미리 보기: 지난 7일 맞는 메일 수와 제목 5줄 */
  async preview(query) {
    const q = `${String(query || '').slice(0, 500)} newer_than:7d`.trim();
    const ids = await this.gmail.list(q, { max: 100 });
    const top = [];
    for (const m of ids.slice(0, 5)) {
      const p = parseMessage(await this.gmail.get(m.id, 'metadata'));
      top.push({ subject: p.subject || '(제목 없음)', from: p.from }); // hangul-ok: fallback title in summary data
    }
    return { count: ids.length, top };
  }
}

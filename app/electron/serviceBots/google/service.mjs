// 이 Mac 의 Google 연결(서비스 봇 설계안 4.3 Google·4.4·6.4·7.3.2·7.9, 9절 PR 12). 로그인·토큰 갱신·끊기·원본 답(답장 초안·일정 메모)을 맡아요.
// 토큰은 store.mjs(키체인)에만 두고, 서버에는 메일·이은 Mac·받은 범위·테스트 모드만 알려요(PUT /api/svc-connect/google). 에이전트는 토큰을 보지 않아요.
//   status()                       화면 상태: 클라이언트 있음·로그인·메일·범위·테스트 모드·다시 로그인 필요·서버 연결 번호
//   saveClient({ clientId, clientSecret, testing })   마법사 4걸음(데스크톱 앱 클라이언트), JSON 은 parseClientJson
//   saveCompany({ clientId, clientSecret, testing })   회사 관리자가 만든 클라이언트를 회사가 함께 쓰게 서버에 둬요(이 Mac 에는 두지 않음)
//   login(할 일)                   루프백 + PKCE 로그인(oauth.mjs) → 키체인 → 서버에 알림. 할 일(core/hookPresets/google.mjs GOOGLE_USES)에 필요한 범위만 청해요.
//                                  받아 둔 범위와 이 Mac 의 봇이 이미 쓰는 것은 늘 함께 청해요(하던 일이 끊기지 않게)
//                                  이어 둔 계정과 다르면 받은 허락을 들고 other_account 로 알려요 → 화면이 물어보고 switchAccount(메일)
//                                  클라이언트는 이 Mac 에 넣은 것(내 앱)이 먼저, 없으면 회사가 서버에 둔 것을 받아 와요
//   disconnect()                   서버 연결 지움(그 연결의 트리거가 멈춤) → Google 에서 토큰 폐기 → 키체인 칸 지움
//   token()                        접근 토큰(1분 남으면 갱신). invalid_grant 면 "다시 로그인 필요"로 표시하고 서버에 알림, 그동안 외부 이벤트는 멈춰요
//   draftReply·sendDraft·calendarNote   실행기(runner.mjs)가 결과로 원본에 답할 때(보내기는 주인 승인 뒤에만)
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import { CLIENT_ID_RE, REAL_GOOGLE, clientHint, loopbackLogin, refreshAccess, revokeToken } from './oauth.mjs';
import { gmailApi, parseMessage, replyRaw, unseen } from './gmail.mjs';
import { calendarApi } from './calendar.mjs';
import { googleCan, googleScopes, GOOGLE_USES, mailPlain } from '../../../core/hookPresets/google.mjs';
import { t } from '../../../core/i18n/index.mjs';

const fail = (code, message, extra = {}) => Object.assign(new Error(message), { code, friendly: true, ...extra });
export const hashId = (s) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 32);
const bare = (s) => unseen(String(s || '')).replace(/\s+/g, ''); // 같은 글인지 견줄 때
const REFRESH_EARLY_MS = 60e3;
const CLOCK_MS = 5 * 60e3; // 이 Mac 과 Google 의 시각 차이
const tokenOf = (got, now) => ({ refreshToken: got.refreshToken, accessToken: got.accessToken, accessExp: got.accessExp, scopes: got.scopes, email: got.email, loginAt: now });

/** 이 Mac 에 넣은 내 앱의 번호. 회사 것은 로그인할 때마다 받아 오는 사본이라 바뀌었는지 견주지 않아요 */
const ownClient = (a) => (a?.client?.company ? '' : a?.client?.clientId || '');

export class GoogleService extends EventEmitter {
  /**
   * @param {object} o
   * @param {import('./store.mjs').GoogleStore} o.store
   * @param {() => string|null} o.key 지금 계정 칸 이름(서버 범위 + 사용자 번호). 로그아웃이면 null
   * @param {(m:string,p:string,b?:any)=>Promise<any>} o.api 방 서버
   * @param {() => string} o.device · @param {() => string} o.deviceName
   * @param {() => string} [o.email] 이 계정의 메일: 회사 앱으로 처음 로그인할 때 Google 에서 그 계정을 골라 둬요
   * @param {(url:string)=>any} o.open 브라우저 열기
   */
  constructor({ store, key, api, device, deviceName = () => 'Mac', email = () => '', open, endpoints = REAL_GOOGLE, fetchImpl = globalThis.fetch, now = Date.now, log = { info() {}, warn() {} } }) {
    super();
    Object.assign(this, { store, key, api, device, deviceName, email, open, endpoints, fetchImpl, now, log });
    this.refreshing = null;
    this.loginAc = null;
    this.other = null; // 이어 둔 것과 다른 계정으로 받은 허락(사람이 고를 때까지만 메모리에). { key, was, connId, own, client, got, uses }
    this.usedClient = ''; // 마지막 로그인에 쓴 앱(회사에서 막혔을 때 관리자에게 알려 줘요)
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
      keychain, hasClient: !!a?.client?.clientId && !a.client.company, company: !!a?.client?.company, clientHint: clientHint(a?.client?.clientId), clientId: this.usedClient || a?.client?.clientId || '', testing: !!a?.client?.testing,
      connected: !!t?.refreshToken, email: t?.email || '', scopes: t?.scopes || [], loginAt: t?.loginAt || null,
      relogin: !!a?.relogin, error: a?.error || '', connId: a?.connId || null, loggingIn: !!this.loginAc, device: this.device(),
    };
  }

  #clean({ clientId, clientSecret = '' }) {
    const id = String(clientId || '').trim();
    if (!CLIENT_ID_RE.test(id)) throw fail('bad_client', t('main.service.clientIdEndsApps'));
    const secret = String(clientSecret || '').trim();
    if (secret.length > 200 || /\s/.test(secret)) throw fail('bad_client', t('main.service.clientSecretIsntValid'));
    return { id, secret };
  }

  /** 회사 관리자가 마친 마법사: 회사가 함께 쓰게 서버에 둬요(서버가 관리자인지 확인하고 잠가 둠) */
  async saveCompany({ clientId, clientSecret = '', testing = false }) {
    const { id, secret } = this.#clean({ clientId, clientSecret });
    await this.api('PUT', '/api/svc-connect/google/company', { clientId: id, clientSecret: secret, testing: testing === true });
    this.#changed();
    return this.status();
  }
  /** 로그인할 때 쓸 회사 클라이언트. 회사가 아직 만들지 않았으면 null, 옛 서버면 전에 받아 둔 것 */
  async #companyClient(kept) {
    try {
      const c = await this.api('POST', '/api/svc-connect/google/company/client', {});
      return { clientId: c.clientId, clientSecret: c.clientSecret, testing: !!c.testing, company: true };
    } catch (e) {
      if (e?.code === 'no_google_company') return null;
      if (e?.status === 404) return kept || null;
      throw e;
    }
  }

  /** 마법사 4걸음: 데스크톱 앱 클라이언트 ID·보안 비밀(+ 동의 화면이 테스트 모드인지) */
  async saveClient({ clientId, clientSecret = '', testing = false }) {
    const { id, secret } = this.#clean({ clientId, clientSecret });
    let ended = false;
    const kept = await this.store.update(this.#key(), (a) => {
      const changed = a?.client?.clientId && a.client.clientId !== id;
      ended = !!changed && !!a?.token;
      // 클라이언트를 바꾸면 그 클라이언트로 받은 토큰은 쓸 수 없어요(다시 로그인)
      return { ...(a || {}), client: { clientId: id, clientSecret: secret, testing: testing === true }, ...(changed ? { relogin: !!a?.token, error: changed && a?.token ? t('main.service.oauthClientChangedSign') : '' } : {}) };
    });
    // 서버의 연결도 같이 "다시 로그인"으로(봇 화면만 연결됨으로 남지 않게, MA6b-21)
    if (ended && kept?.connId) await this.api('POST', `/api/svc-connect/google/${kept.connId}/state`, { state: 'relogin', error: kept.error }).catch((e) => this.log.warn('google', '다시 로그인 필요를 서버에 알리지 못했어요', e)); // hangul-ok: log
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

  /**
   * 서버에 이 Mac 의 로그인을 알려요(토큰은 보내지 않음). 계정을 바꾼 뒤(a.switched) 처음 알릴 때, 계정을 견주지 않는 옛 서버는 앞 계정의 봇을
   * 새 계정에 이어 붙여요(답에 byAccount 가 없음). 멈춘다고 말한 대로 그 연결을 꺼요. 다 끄기 전에는 connId 를 적지 않아서 1분 확인이 새 메일을 읽지 않고 다시 알려요
   */
  async #announce(a) {
    const r = await this.api('PUT', '/api/svc-connect/google', {
      device: this.device(), deviceName: this.deviceName(), email: a.token.email, scopes: a.token.scopes, testing: !!a.client?.testing, clientHint: clientHint(a.client?.clientId), loginAt: a.token.loginAt,
    });
    const connId = r?.connection?.id ?? null;
    if (!connId || connId === a.connId) return;
    if (a.switched && !r.byAccount) {
      for (const { bot, connectors } of await this.#botConnectors()) {
        for (const k of connectors.filter((x) => x.connectionId === connId && x.state === 'on')) await this.api('PUT', `/api/svc-bots/${bot.id}/connectors/${k.provider}`, { connectionId: connId, state: 'off' });
      }
    }
    await this.store.update(this.#key(), (cur) => { if (!cur) return cur; const { switched, ...rest } = cur; return { ...rest, connId }; });
  }
  /** 로그인은 남았는데 서버에 알리지 못했으면(그때 서버에 닿지 못했거나 앱이 꺼짐) 다시 알려요. 도는 로그인이 있으면 그쪽이 알려요 */
  async announceAgain() {
    if (this.loginAc) return;
    await this.#after(async () => {
      const a = await this.account();
      if (!a?.token?.refreshToken || a.connId || a.relogin) return;
      await this.#announce(a);
      this.#changed();
    });
  }

  /** 이 Mac 에서 일하는 봇마다 켠 연결들 → [{ bot, connectors }] */
  async #botConnectors() {
    const { bots = [] } = await this.api('GET', '/api/svc-bots');
    return Promise.all(bots.filter((b) => b.hostDevice === this.device()).map(async (bot) => ({ bot, connectors: (await this.api('GET', `/api/svc-bots/${bot.id}/connectors`)).connectors || [] })));
  }

  /** 이 Mac 에서 일하는 봇들이 이미 쓰는 것(잠시 꺼 둔 연결·자동 실행도: 켤 때는 권한을 다시 묻지 않아요). 읽지 못하면 빈 것 */
  async #inUse() {
    const uses = {};
    try {
      await Promise.all((await this.#botConnectors()).map(async ({ bot, connectors }) => {
        const gmail = connectors.find((k) => k.provider === 'gmail');
        const calendar = connectors.find((k) => k.provider === 'calendar');
        if (gmail) uses.mail = true;
        if (gmail?.scopes?.includes('draft')) uses.draft = true;
        if (gmail?.scopes?.includes('send')) uses.send = true;
        if (calendar) uses.calendar = true;
        if (calendar?.scopes?.includes('write')) uses.calendarWrite = true;
        if (!gmail) return;
        const { triggers = [] } = await this.api('GET', `/api/svc-bots/${bot.id}/triggers`);
        if (triggers.some((x) => x.kind === 'gmail' && x.replySource)) uses.draft = true;
      }));
    } catch (e) { this.log.warn('google', '봇이 쓰는 Google 권한을 읽지 못했어요', e); } // hangul-ok: log
    return uses;
  }

  /** Google 로 로그인(브라우저 동의). want: 할 일({ mail, calendar, draft, send, calendarWrite }). 정한 것도 쓰는 것도 없으면 메일·일정 읽기 */
  async login(want = {}) {
    const key = this.#key();
    const a = await this.store.get(key);
    const client = a?.client?.clientId && !a.client.company ? a.client : await this.#companyClient(a?.client);
    if (!client?.clientId) throw fail('no_client', a?.client?.company ? t('errors.no_google_company') : t('main.service.enterOauthClientDesktop'));
    if (!(await this.store.available())) throw fail('keychain', t('main.service.googleCantConnectedBecause'));
    const had = a?.token?.scopes || [];
    this.loginAc?.abort();
    this.other = null;
    const ac = new AbortController();
    const halt = new Promise((_, no) => { ac.signal.addEventListener('abort', () => no(ac.signal.reason), { once: true }); });
    halt.catch(() => {});
    const before = this.loginRun;
    const run = Promise.withResolvers();
    this.loginRun = run.promise; // 이 로그인과 앞의 것이 다 끝나면 풀려요
    this.loginAc = ac;
    this.usedClient = client.clientId;
    this.#changed();
    try {
      const uses = await Promise.race([this.#inUse(), halt]);
      for (const u of GOOGLE_USES) if (want[u] === true) uses[u] = true;
      if (!Object.keys(uses).length && !GOOGLE_USES.some((u) => googleCan(had, { [u]: true }))) Object.assign(uses, { mail: true, calendar: true });
      const scopes = googleScopes(uses, had);
      const got = await loopbackLogin({ endpoints: this.endpoints, clientId: client.clientId, clientSecret: client.clientSecret, scopes, loginHint: a?.token?.email || (client.company && this.email()) || '', open: this.open, fetchImpl: this.fetchImpl, signal: ac.signal, now: this.now });
      await before; // 앞의 로그인이나 끊기가 늦게 저장한 것이 이 로그인을 덮지 않게
      const linked = await Promise.race([this.#linkedOther(key, got.email), halt]);
      // 브라우저에서 고르는 사이 그만뒀거나 앱이 없어지거나 바뀌었거나 이어 둔 계정과 다르면 저장하지 않아요. 다른 계정은 사람이 고를 때까지 들고만 있어요(switchAccount).
      // 버린 허락은 거두지 않아요: Google 의 폐기는 그 계정이 이 앱에 준 허락 모두라서, 그 계정을 쓰는 다른 Mac 의 연결까지 끊어요
      let stop = null;
      let old = null; // 서버에 연결이 없는, 이 Mac 에만 남은 앞 계정의 로그인
      const next = await this.store.update(key, (cur) => {
        stop = ac.signal.aborted ? ['cancelled', 'main.oauth.googleSignCanceled']
          : ownClient(cur) !== ownClient(a) ? ['client_changed', 'main.service.oauthClientChangedSign']
            : linked ? ['other_account', 'main.service.googleOtherAccount'] : null;
        if (stop) return cur;
        old = cur?.token && cur.token.email !== got.email ? cur.token : null;
        return { ...(old ? { switched: true } : cur || {}), client, token: tokenOf(got, this.now()), relogin: false, error: '' };
      });
      if (stop?.[0] === 'other_account') this.other = { key, ...linked, own: ownClient(a), client, got, uses };
      if (stop) throw fail(stop[0], t(stop[1], { was: linked?.was, email: got.email }), linked ? { detail: { was: linked.was, email: got.email, bots: linked.bots } } : {});
      if (old) void revokeToken({ endpoints: this.endpoints, token: old.refreshToken, fetchImpl: this.fetchImpl });
      await this.#announce(next);
      ac.signal.throwIfAborted(); // 알리는 사이 끊었어요: disconnect 가 이어서 지워요
      this.log.info('google', 'Google 에 로그인했어요'); // hangul-ok: log
      // Google 화면에서 체크를 뺄 수 있어요: 로그인은 남기고, 할 일에 모자란 것이 있으면 알려요
      if (!googleCan(got.scopes, uses)) throw fail('not_granted', t('main.service.googleNotGranted'));
      return this.status();
    } catch (e) {
      throw ac.signal.aborted ? fail('cancelled', t('main.oauth.googleSignCanceled')) : e;
    } finally {
      if (this.loginAc === ac) this.loginAc = null;
      run.resolve(before);
      this.#changed();
    }
  }
  cancelLogin() { this.other = null; this.loginAc?.abort(); }

  /** 이 Mac 의 서버 연결(없으면 null) */
  async #here() {
    const { mine = [] } = await this.api('GET', '/api/svc-connect');
    return mine.find((c) => c.provider === 'google' && c.baseUrl === this.device()) || null;
  }
  /** 지금 이어 둔 것이 email 과 다른 계정이면 { was, connId, bots }. 서버에 연결이 없으면(폰에서 끊음) 이 Mac 에 남은 로그인은 지난 것이라 세지 않아요 */
  async #linkedOther(key, email) {
    const mine = (await this.store.get(key))?.token?.email;
    if (mine === email) return null;
    const c = await this.#here();
    const was = c && (c.extAccount || mine);
    return was && was !== email ? { was, connId: c.id, bots: c.bots || 0 } : null;
  }

  /**
   * [이 계정으로 바꾸기]: 방금 다른 계정(email, 화면이 보여 준 것)으로 받은 허락으로 바꿔요. 앞 연결을 서버에서 끊고(봇은 멈춘 채) 앞 허락을 거둔 뒤 새 연결로 알려요.
   * 서버에 닿지 못하면 아무것도 바뀌지 않고 다시 누를 수 있어요. 앞 연결을 끊은 뒤에 난 오류에는 detail.switched 를 달아요.
   */
  switchAccount(email) {
    const o = this.other;
    const gone = () => fail('cancelled', t('main.oauth.googleSignCanceled'));
    return this.#after(async () => {
      if (!o || this.other !== o || o.got.email !== email || o.key !== this.key()) throw gone();
      const a = await this.store.get(o.key);
      if (ownClient(a) !== o.own) { this.other = null; throw fail('client_changed', t('main.service.oauthClientChangedSign')); }
      await this.#dropServer(o.connId);
      try {
        const next = await this.store.update(o.key, () => ({ client: o.client, token: tokenOf(o.got, this.now()), relogin: false, error: '', switched: true }));
        if (a.token && a.token.email !== email) void revokeToken({ endpoints: this.endpoints, token: a.token.refreshToken, fetchImpl: this.fetchImpl });
        await this.#announce(next);
        if (this.other === o) this.other = null;
        this.log.info('google', 'Google 계정을 바꿨어요'); // hangul-ok: log
        this.#changed();
        if (!googleCan(o.got.scopes, o.uses)) throw fail('not_granted', t('main.service.googleNotGranted'));
        return await this.status();
      } catch (e) { throw Object.assign(e, { detail: { switched: true } }); }
    });
  }
  /** 도는 로그인·끊기가 다 끝난 뒤에 fn. 뒤에 오는 것도 이것을 기다려요 */
  #after(fn) {
    const run = (async (before) => { await before; return fn(); })(this.loginRun);
    this.loginRun = run.then(() => {}, () => {});
    return run;
  }
  async #dropServer(connId) {
    if (connId) await this.api('DELETE', `/api/svc-connect/connections/${connId}`).catch((e) => { if (e?.status !== 404) throw e; });
  }

  /**
   * [끊기]: 서버 연결 지움 → Google 에서 토큰 폐기 → 키체인 칸의 토큰·확인 위치 지움(클라이언트는 남겨 다시 로그인하기 쉽게, forgetClient 면 함께).
   * 도는 로그인은 그만두고 다 끝나길 기다려요(늦게 저장되거나 서버에 늦게 알린 연결이 남지 않게). 서버부터라서 닿지 못하면 아무것도 지우지 않아요
   */
  async disconnect({ forgetClient = false } = {}) {
    const key = this.#key();
    this.cancelLogin();
    return this.#after(async () => {
      const a = await this.store.get(key);
      await this.#dropServer(a?.connId || (await this.#here())?.id);
      const revoked = a?.token?.refreshToken ? await revokeToken({ endpoints: this.endpoints, token: a.token.refreshToken, fetchImpl: this.fetchImpl }) : true;
      await this.store.update(key, (cur) => (forgetClient || !cur?.client ? null : { client: cur.client }));
      this.#changed();
      return { revoked };
    });
  }
  /** 서버에서 연결 connId 가 지워졌을 때(폰 [끊기]): 이 Mac 에서도 토큰을 지우고 폐기해요. 로그인이 도는 동안에는 다음 확인으로 미뤄요 */
  async dropped(connId) {
    if (this.loginAc) return;
    await this.#after(async () => {
      let old = null;
      await this.store.update(this.#key(), (cur) => {
        if (this.loginAc || !cur?.token || cur.connId !== connId) return cur;
        old = cur.token;
        return cur.client ? { client: cur.client } : null;
      });
      if (!old) return;
      this.log.info('google', '다른 기기에서 끊은 Google 연결을 이 Mac 에서도 지웠어요'); // hangul-ok: log
      this.#changed();
      await revokeToken({ endpoints: this.endpoints, token: old.refreshToken, fetchImpl: this.fetchImpl });
    });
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
    const mine = a.token.refreshToken; // 갱신하는 사이 계정이 바뀌면 늦은 답을 새 계정 칸에 쓰지 않아요
    const still = (cur) => cur?.token?.refreshToken === mine;
    if (!this.refreshing || this.refreshingOf !== mine) {
      this.refreshingOf = mine;
      const run = (async () => {
        try {
          const r = await refreshAccess({ endpoints: this.endpoints, clientId: a.client.clientId, clientSecret: a.client.clientSecret, refreshToken: a.token.refreshToken, fetchImpl: this.fetchImpl, now: this.now });
          await this.store.update(this.#key(), (cur) => (still(cur) ? { ...cur, token: { ...cur.token, accessToken: r.accessToken, accessExp: r.accessExp, ...(r.scopes ? { scopes: r.scopes } : {}) } } : cur));
          return r.accessToken;
        } catch (e) {
          if (e?.code === 'relogin' && still(await this.account())) await this.markRelogin(e.message);
          throw e;
        } finally { if (this.refreshing === run) this.refreshing = null; }
      })();
      this.refreshing = run;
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

  /** 확인 위치(poller): 계정 칸의 poll 만 읽고 고쳐요. 확인하던 연결(connId)이 그사이 바뀌었으면 적지 않아요 */
  async pollState() { return (await this.account())?.poll || {}; }
  savePoll(fn, connId) { return this.store.update(this.#key(), (cur) => (cur?.token && cur.connId === connId ? { ...cur, poll: fn(cur.poll || {}) } : cur)); }

  // ---------- 원본 답(실행기)

  /** 메일 스레드에 답장 초안(보내지 않음). target: 봉한 본문의 ref.target({ messageId: Gmail 번호, threadId }) → { draftId, extId } */
  async draftReply(target, text) {
    if (!target?.id || !target?.threadId) throw fail('no_target', t('main.service.couldntFindEmailReply'));
    const a = await this.account();
    if (!googleCan(a?.token?.scopes, { draft: true })) throw fail('draft_scope', t('main.service.googleNoDraft'));
    const m = parseMessage(await this.gmail.get(target.id, 'metadata'));
    const raw = replyRaw({ ...m, threadId: target.threadId }, text, { from: a?.token?.email || '' });
    const d = await this.gmail.draftReply({ threadId: target.threadId, raw });
    return { draftId: d.id, extId: hashId(`draft:${d.id}`) };
  }
  /**
   * 답장을 만들거나 보내기 시작했는데 답을 받지 못했을 때(앱이 꺼짐): 그 스레드에 같은 글이 있는지. since: 시작한 때(ms)
   * → { state: 'sent' } · { state: 'draft', draftId, extId } · { state: 'none' } 없음 · { state: 'unsure' } 그 뒤로 내가 쓴 다른 것이 있어 알 수 없음
   */
  async findReply(target, text, since) {
    const mine = (await this.gmail.thread(target.threadId)).map(parseMessage).filter((m) => m.labelIds.some((l) => l === 'SENT' || l === 'DRAFT') && m.internalDate >= since - CLOCK_MS);
    const same = mine.filter((m) => bare(m.body) === bare(text));
    if (same.some((m) => m.labelIds.includes('SENT'))) return { state: 'sent' };
    if (!same.length) return { state: mine.length ? 'unsure' : 'none' };
    const draft = (await this.gmail.drafts()).find((d) => same.some((m) => m.id === d.messageId));
    return draft ? { state: 'draft', draftId: draft.id, extId: hashId(`draft:${draft.id}`) } : { state: 'unsure' };
  }
  /** 일정 설명에 이 메모가 이미 있는지 */
  async hasNote(target, note) {
    const { description } = await this.calendar.get(target.calendarId, target.eventId);
    return [description, mailPlain(description)].some((d) => bare(d).includes(bare(note)));
  }
  /** 초안 보내기: runner 가 주인 승인(강제)을 받은 뒤에만 불러요 */
  async sendDraft(draftId) {
    const a = await this.account();
    if (!googleCan(a?.token?.scopes, { send: true })) throw fail('scope', t('main.service.googleSignDoesntAllow'));
    return this.gmail.sendDraft(draftId);
  }
  /** 일정 설명 끝에 메모(일정 고치기 허용 + 동의가 있을 때만) */
  async calendarNote(target, note) {
    const a = await this.account();
    if (!googleCan(a?.token?.scopes, { calendarWrite: true })) throw fail('scope', t('main.service.googleSignDoesntAllow2'));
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

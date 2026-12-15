// 폰 다리: 화면과 방 핵심(app/core) 사이. Mac의 메인 프로세스(app/electron/main.mjs)가 하는 일 가운데 방에 관한 것만 폰에 맞게 합니다.
// 화면은 평문만 주고받고, 열쇠는 이 다리와 방 핵심 안에만 있습니다. AI 실행·터미널·폴더 기능은 없습니다(질문 조사는 Mac이 함).
//
//   로그인      account.login(client 'mobile', device 기기 이름) → 열쇠 보관소를 열고 개인 열쇠·토큰·보관소 열쇠를 기기 보관소(키체인)에 둠
//   다시 열기   기기 보관소의 토큰과 열쇠로 이어 감(비밀번호를 묻지 않음). 서버가 아는 계정·공개 열쇠와 맞을 때만
//   끝          로그아웃·세션 끝(4401·401)·계정이 바뀜: 기기 보관소의 값과 이 기기의 대화 사본을 지움
//   대화 사본   MemoryStore(메모리) + IndexedDB, 보관소 열쇠는 기기 보관소에. 첨부는 열 때만 받음(keepFiles 'open')
//   뒤로 감     { type: 'view', roomId: null, background: true } 를 보내고, 앞에 오면 보던 방으로 view 를 다시 보냄
//   아이콘 배지 로그인·앞에 옴·방을 읽음·다른 기기에서 읽음·새 알림 때 서버의 안 읽은 수로 맞추고, 끝·계정 전환 때 0 (badge.js)
import { t as tNow } from '@core/i18n/index.mjs';
import { botGrants, ownedServiceGrant } from '@app/lib/botConsent.js';
import { createBookmarks } from './bookmarks.js';
import { Connection, Content, Emitter, KeyVault, MemoryStore, ROOM_PROTO, account, checkApi, e2ee } from '@core/index.mjs';
import { getLocale } from '@core/i18n/index.mjs';
import { DEFAULT_SERVER } from './csp.js';
import { RemoteAi } from './remote.js';
import { BotMemoryStore } from '@core/botMemoryStore.mjs';
import { liveLines } from '@core/botMemoryMerge.mjs';
import { botMemoryRestored } from '@core/botName.mjs';
import { openOwned, sealOwned, sealedKind } from '@core/sealed.mjs';
import { chatAskBody, openInbox } from '@core/serviceBotInbox.mjs';
import { memoAddBody, memoEditBody, memoRevGuard, sortMemos } from '@core/memos.mjs';
import { validNotificationSession } from './push.js';

const SESSION_KEY = 'session';
const DELETION_KEY = 'account-deletion';
const DELETION_PATH = '/api/me/account-deletion';
// 계정 전환으로 세워 둔 로그인들(같은 모양의 저장값 + 이름·이메일). 서버에서 로그아웃하지 않고 기기 보관소에만 둡니다.
const PARKED_KEY = 'parked';
const PARKED_MAX = 5;
const accountKey = (serverUrl, userId) => `${serverUrl}#${userId}`;
// 비밀번호 칸이 없는데 본문이 있는 요청 가운데, 방 내용 계층(content.mjs)을 거치지 않고 바로 보내는 것(내용이 없는 계정·알림·회사 설정).
const DIRECT = [
  ['PATCH', /^\/api\/me\/push-prefs$/],
  ['PATCH', /^\/api\/org\/users\/\d+$/],
  ['PATCH', /^\/api\/org\/admins\/(?:main\/)?\d+$/],
];
const err = (code, message) => Object.assign(new Error(message), { code });
// 앱이 앞에 왔을 때 소켓이 살아 있는지 확인하는 답을 기다리는 시간
const PROBE_MS = 2500;

export class MobileRoom extends Emitter {
  /**
   * @param {object} o
   * @param {ReturnType<import('./secure.js').secureStore>} o.secure 기기 보관소
   * @param {{ get(key: string): string|null, set(key: string, value: string): void }} o.prefs 비밀이 아닌 설정(서버 주소, 마지막 메일)
   * @param {(name: string) => import('../../../app/core/store.mjs').StoreBackend & { close?(): void }} o.openBackend
   * @param {(name: string) => Promise<void>} o.dropBackend
   * @param {import('./push.js').PushFlow} [o.push]
   * @param {import('./badge.js').BadgeSync} [o.badge] 앱 아이콘 배지
   * @param {() => Promise<string>|string} [o.deviceName]
   * @param {Function} [o.fetch] @param {Function} [o.WebSocket]
   * @param {{ N?: number, minN?: number }} [o.kdf] 비밀번호 계산 세기(시험에서만 낮춤)
   */
  constructor({ secure, prefs, openBackend, dropBackend, push = null, badge = null, preview = null, deviceName = () => '', fetch = null, WebSocket = null, kdf = {} }) {
    super();
    this.secure = secure;
    this.prefs = prefs;
    this.openBackend = openBackend;
    this.dropBackend = dropBackend;
    this.push = push;
    this.badge = badge;
    this.preview = preview;
    this.deviceName = deviceName;
    this.kdf = kdf;
    this.conn = new Connection({ fetch, WebSocket });
    this.fetchImpl = fetch || ((...a) => globalThis.fetch(...a)); // 세워 둔 계정의 로그아웃(지금 연결과 다른 토큰)
    this.conn.configure({ serverUrl: this.serverUrl });
    this.vault = new KeyVault({ api: (m, p, b) => this.conn.api(m, p, b) });
    this.content = null;
    this.store = null;
    this.backends = [];
    this.user = null;
    this.notificationSession = null;
    this.notificationsPaused = true;
    this.viewing = 0;
    this.backgrounded = false;
    this.epoch = 0; // 로그인·로그아웃마다 올림(끝난 세션의 늦은 응답을 버림)
    this.deletion = null; // 삭제 요청 결과를 받을 때까지만 토큰과 요청 번호를 보관합니다.
    this.deletionBusy = false;
    // 원격 내 AI(docs/remote-ai.md): 이 폰에서 같은 사용자의 Mac의 내 AI를 씁니다. 요청·이벤트는 내 공개 열쇠로 잠겨 서버를 지납니다.
    this.authorizeAi = (grant) => this.requestAiConsent?.([grant]) ?? false;
    this.remote = new RemoteAi({
      authorizeAi: this.authorizeAi,
      // 열린 소켓으로 실제로 보냈는지 돌려줘요. 다시 붙는 중이면 conn.send 가 소리 없이 버리므로, 요청이 30초를 헛되이 기다리지 않게 알려요.
      send: (msg) => {
        if (this.conn.ws?.readyState !== 1) return false;
        this.conn.send(msg);
        return true;
      },
      // 서명을 받은 적 있는 계정 표시: 재실행 뒤에도 서명 없는 가짜를 받지 않게 비밀이 아닌 설정 보관소에 남겨요.
      signedStore: { get: (userId) => this.prefs.get(`remoteSigned:${userId}`) === '1', set: (userId) => this.prefs.set(`remoteSigned:${userId}`, '1') },
      me: () => (this.vault.unlocked && this.vault.me ? { userId: this.vault.me.userId, publicKey: this.vault.me.publicKey, privateKey: this.vault.me.privateKey, signPublicKey: this.vault.me.signPublicKey, signKey: this.vault.me.signKey } : null),
    });

    // 방 기억(docs/e2ee-design.md "나만 읽는 값(방 기억·작업 공간)"): Mac 과 같은 규칙(app/core/botMemoryStore.mjs)으로 서버의 잠긴 값을 읽고 고쳐요.
    // 이 폰의 사본은 비밀이 아닌 설정 보관소(prefs)에 두지만 내 열쇠로 잠근 값이라 이 계정의 열쇠로만 열려요. 다른 기기가 바꾸면 sealed.changed 로 다시 읽어요.
    this.botMem = new BotMemoryStore({
      api: (m, p, b) => this.api(m, p, b),
      me: () => (this.vault.unlocked && this.vault.me ? { userId: this.vault.me.userId, publicKey: this.vault.me.publicKey, privateKey: this.vault.me.privateKey } : null),
      storage: {
        read: (roomId) => JSON.parse(this.prefs.get(this.#botMemKey(roomId)) || 'null'),
        write: (roomId, data) => this.prefs.set(this.#botMemKey(roomId), JSON.stringify(data)),
      },
      onChange: (roomId, doc) => this.emit('botMemory', { roomId, lines: liveLines(doc) }),
      onRestored: () => this.emit('notice', botMemoryRestored(null, tNow)), // 서버가 예전 판으로 돌아가 이 폰의 기억으로 다시 맞춤(다리는 방 종류를 몰라 "봇 기억")
    });
    // 북마크(app/electron/bookmarks.mjs 와 같은 규칙): 서버·계정별 글 번호만 이 폰에 두고, 본문은 목록을 열 때 서버에서 받아 풀어요.
    this.bookmarks = createBookmarks({ prefs: this.prefs, api: (m, p, b) => this.api(m, p, b), scope: () => (this.user ? accountKey(this.serverUrl, this.user.id) : '') });
    this.conn.on('state', (s) => this.emit('state', s));
    this.conn.on('status', (s) => {
      if (s === 'connected') {
        const id = this.conn.health?.serverId;
        if (this.vault.unlocked && !this.vault.serverId && typeof id === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(id)) this.vault.serverId = id;
        this.#sendView();
      }
      if (s === 'disconnected') this.remote.disconnected();
      this.emit('status', s);
    });
    this.conn.on('unauthorized', (reason) => {
      if (this.deletion?.token !== this.conn.token) this.expire(reason).catch(() => {});
    });
    this.conn.on('message', (raw) => this.#onMessage(raw));
    this.vault.on('changed', () => {
      this.#syncPreview();
      this.emit('keys', { unlocked: this.vault.unlocked });
    });
    this.vault.on('ask', () => this.emit('asks', this.keyAsks()));
    this.vault.on('ask-cancelled', () => this.emit('asks', this.keyAsks()));
    // 열쇠 기억이 서버와 맞지 않음: 이어 갈지는 사람이 Mac에서 정합니다(폰은 보호를 낮추는 확인을 하지 않음, 4.4).
    this.vault.on('trust-broken', () => this.emit('trust-broken'));
    this.vault.on('key-changed', ({ name }) => this.emit('notice', tNow('mobile.bridge.keyChanged', { name: name || tNow('mobile.bridge.someMember') })));
  }

  /** 운영 서버 하나만 씁니다(서버 주소를 고르는 화면은 없음). */
  get serverUrl() {
    return DEFAULT_SERVER;
  }

  get connected() {
    return this.conn.connected;
  }

  matchesPushTarget(target) {
    return !!this.notificationSession && target?.recipientId === this.user?.id
      && target?.notificationSession === this.notificationSession;
  }

  /** 로그인 전에도 읽는 서버 정보(가입 인증번호가 필요한지, 비밀번호 최소 길이 등). */
  health() {
    return this.conn.api('GET', '/api/health', undefined, { timeout: 8000 });
  }

  async #passwordMin() {
    try { return Number((await this.health())?.passwordMin) || undefined; } catch { return Number(this.conn.health?.passwordMin) || undefined; }
  }

  async #device() {
    try { return String((await this.deviceName()) || '').slice(0, 60); } catch { return ''; }
  }

  // 로그인·재설정 마침 요청에 기기 종류와 이름을 싣습니다(서버의 기기 목록·폰 세션 수명).
  #authApi(device) {
    return (method, path, body) => this.conn.api(method, path, ['/api/login', '/api/password/reset-finish', '/api/password/recovery/finish'].includes(path) ? { ...body, client: 'mobile', device } : body);
  }

  // ---------- 로그인과 끝

  async login(email, password) {
    if (this.user) await this.logout();
    this.conn.configure({ serverUrl: this.serverUrl, token: '' });
    const out = await account.login(this.#authApi(await this.#device()), { email: String(email || '').trim(), password: String(password ?? '') }, this.kdf.minN ? { minN: this.kdf.minN } : {});
    this.prefs.set('lastEmail', out.user.email);
    await this.#start(out, null);
    return out.user;
  }

  /** 관리자가 비밀번호를 재설정한 뒤: 임시 비밀번호로 확인하고 새 비밀번호를 정하면 바로 로그인합니다(열쇠 쌍이 새로 생김). */
  async finishReset(email, tempPassword, newPassword) {
    if (this.user) await this.logout();
    this.conn.configure({ serverUrl: this.serverUrl, token: '' });
    const out = await account.finishReset(this.#authApi(await this.#device()), { email: String(email || '').trim(), tempPassword, newPassword }, { passwordMin: await this.#passwordMin(), ...this.kdf });
    await this.#start(out, null);
    return out.user;
  }

  requestPasswordRecovery(email) {
    return this.conn.api('POST', '/api/password/recovery/start', { email: String(email || '').trim() });
  }

  #deviceRecovery = null;

  #recoveryApi(epoch, device) {
    const api = this.#authApi(device);
    return (method, path, body) => {
      if (epoch !== this.epoch || this.user) throw err('session_changed', tNow('mobile.bridge.acctChangedCancel'));
      return api(method, path, body);
    };
  }

  async #completeRecovery(out, epoch) {
    if (epoch !== this.epoch || this.user) {
      out.privateKey.fill(0);
      out.signKey.fill(0);
      throw err('session_changed', tNow('mobile.bridge.acctChangedPw'));
    }
    this.prefs.set('lastEmail', out.user.email);
    await this.#start(out, null);
    this.emit('notice', tNow('mobile.bridge.pwChanged'));
    return out.user;
  }

  async finishPasswordRecovery({ email, code, newPassword }) {
    if (this.user) throw err('session_changed', tNow('mobile.bridge.alreadySignedIn'));
    const epoch = this.epoch;
    const out = await account.finishPasswordRecovery(this.#recoveryApi(epoch, await this.#device()), {
      email: String(email || '').trim(), code, newPassword,
    }, { passwordMin: await this.#passwordMin(), ...this.kdf });
    return this.#completeRecovery(out, epoch);
  }

  async deviceRecoveryStart({ email, code, newPassword }) {
    if (this.user) throw err('session_changed', tNow('mobile.bridge.alreadySignedIn'));
    this.deviceRecoveryCancel();
    const entry = { epoch: this.epoch };
    this.#deviceRecovery = entry;
    try {
      const device = await this.#device();
      const ticket = await account.createDeviceRecovery(this.#recoveryApi(entry.epoch, device), {
        email: String(email || '').trim(), code, newPassword, device: device || 'iPhone',
      }, { passwordMin: await this.#passwordMin(), ...this.kdf });
      if (this.#deviceRecovery !== entry || entry.epoch !== this.epoch) {
        ticket.cancel();
        throw err('session_changed', tNow('mobile.bridge.newDeviceCanceled'));
      }
      entry.ticket = ticket;
      entry.timer = setTimeout(() => {
        if (this.#deviceRecovery === entry) this.deviceRecoveryCancel();
      }, Math.max(0, Date.parse(ticket.expiresAt) - Date.now()));
      return { state: 'waiting' };
    } catch (error) {
      if (this.#deviceRecovery === entry) this.deviceRecoveryCancel();
      throw error;
    }
  }

  deviceRecoveryStatus() {
    return this.#deviceRecovery?.ticket?.status() || Promise.resolve({ state: 'expired' });
  }

  async deviceRecoveryFinish() {
    const entry = this.#deviceRecovery;
    if (!entry?.ticket) throw err('recovery_device_expired', tNow('mobile.bridge.newDeviceEnded'));
    const out = await entry.ticket.finish();
    if (this.#deviceRecovery !== entry) {
      out.privateKey.fill(0);
      out.signKey.fill(0);
      throw err('session_changed', tNow('mobile.bridge.screenClosed'));
    }
    this.deviceRecoveryCancel();
    return this.#completeRecovery(out, entry.epoch);
  }

  deviceRecoveryCancel() {
    const entry = this.#deviceRecovery;
    this.#deviceRecovery = null;
    clearTimeout(entry?.timer);
    entry?.ticket?.cancel();
  }

  signupCode(email) {
    return this.conn.api('POST', '/api/signup/code', { email: String(email || '').trim() });
  }

  async signup({ email, name, title = '', password, code }) {
    const c = String(code ?? '').replace(/\s+/g, '');
    if (code !== undefined && !/^\d{6}$/.test(c)) throw err('bad_code', tNow('mobile.bridge.codeSix'));
    this.conn.configure({ serverUrl: this.serverUrl, token: '' });
    return account.signup((m, p, b) => this.conn.api(m, p, b), { email: String(email || '').trim(), name: String(name || '').trim(), title, password, ...(c ? { code: c } : {}) }, { passwordMin: await this.#passwordMin(), ...(this.kdf.N ? { N: this.kdf.N } : {}) });
  }

  /**
   * 앱을 다시 열 때: 기기 보관소의 로그인으로 이어 갑니다.
   * @returns {Promise<{status: 'none'|'ok'|'offline'|'expired'|'locked', user?: object}>}
   */
  async restore() {
    const saved = await this.#ending();
    const pendingDeletion = await this.#deletionRecord();
    if (pendingDeletion && (!saved || saved.token === pendingDeletion.token)) {
      try {
        const result = await this.checkAccountDeletion();
        if (result?.state === 'server_removed') return { status: 'deletion_removed' };
        if (result?.state === 'processing') return { status: 'deletion_processing' };
      } catch {
        return { status: 'deletion_unconfirmed' };
      }
    }
    if (!saved || saved.v !== 1 || saved.serverUrl !== this.serverUrl || !saved.token) {
      if (saved) await this.#wipe(saved);
      await this.#clearPreview();
      await this.badge?.stop();
      return { status: 'none' };
    }
    this.conn.configure({ serverUrl: this.serverUrl, token: saved.token });
    let me;
    let keys;
    try {
      [me, keys] = await Promise.all([
        this.conn.api('GET', '/api/me', undefined, { timeout: 8000 }),
        this.conn.api('GET', '/api/keys', undefined, { timeout: 8000 }),
      ]);
    } catch (e) {
      if (e?.status === 401) {
        await this.#wipe(saved);
        await this.#clearPreview();
        await this.badge?.stop();
        return { status: 'expired' };
      }
      this.conn.configure({ token: '' });
      return { status: 'offline' };
    }
    // 서버가 아는 지금 계정·공개 열쇠와 저장해 둔 것이 다르면(다른 계정, 관리자 재설정으로 열쇠 쌍이 바뀜) 이어 가지 않습니다.
    if (me?.user?.id !== saved.userId || keys?.publicKey !== saved.publicKey || keys?.signPublicKey !== saved.signPublicKey) {
      await this.conn.api('POST', '/api/logout', undefined, { timeout: 5000 }).catch(() => {});
      await this.#wipe(saved);
      await this.#clearPreview();
      await this.badge?.stop();
      return { status: 'locked' };
    }
    await this.#start({
      token: saved.token, user: me.user, publicKey: saved.publicKey, signPublicKey: saved.signPublicKey,
      privateKey: e2ee.fromBase64url(saved.privateKey), signKey: e2ee.fromBase64url(saved.signKey),
    }, saved);
    return { status: 'ok', user: me.user };
  }

  #dbName(userId, kind) {
    return `ohabout-${kind}-${userId}@${new URL(this.serverUrl).host}`;
  }

  async #start({ token, user, publicKey, privateKey, signPublicKey, signKey }, saved) {
    this.#close();
    const epoch = ++this.epoch;
    await this.#clearPreview();
    if (epoch !== this.epoch) return;
    const storeKey = saved?.storeKey ? e2ee.fromBase64url(saved.storeKey) : e2ee.newKey();
    // 기기 보관소에는 열쇠를 넣기 전에 씁니다(열쇠 보관소는 로그아웃 때 이 바이트를 0 으로 지움).
    // 기기 보관소에 쓰지 못하면(키체인 오류) 이번 실행만 메모리로 이어 가고 알립니다. 다음에 앱을 열면 다시 로그인합니다.
    try {
      await this.secure.set(SESSION_KEY, JSON.stringify({
        v: 1, serverUrl: this.serverUrl, userId: user.id, token,
        publicKey, signPublicKey, privateKey: e2ee.toBase64url(privateKey), signKey: e2ee.toBase64url(signKey), storeKey: e2ee.toBase64url(storeKey),
      }));
      this.remembered = true;
    } catch {
      this.remembered = false;
      this.emit('notice', tNow('mobile.bridge.saveLoginFailed'));
    }
    const chats = this.openBackend(this.#dbName(user.id, 'chats'));
    const trust = this.openBackend(this.#dbName(user.id, 'trust'));
    this.backends = [chats, trust];
    this.store = new MemoryStore({ backend: chats, key: storeKey, onState: (s) => this.emit('store', s) });
    await this.store.open();
    if (epoch !== this.epoch) return;
    this.content = new Content({
      vault: this.vault, store: this.store, keepFiles: 'open',
      api: (m, p, b) => this.conn.api(m, p, b),
      upload: (p, bytes, headers) => this.conn.upload(p, bytes, headers),
      download: (p) => this.conn.download(p),
    });
    this.vault.open({ userId: user.id, serverId: this.conn.health?.serverId, publicKey, privateKey, signPublicKey, signKey, local: trustLocal(trust, storeKey, user.id) });
    this.user = user;
    this.notificationSession = validNotificationSession(user.notificationSession) ? user.notificationSession : null;
    this.notificationsPaused = false;
    this.conn.configure({ token });
    this.conn.connect();
    this.emit('user', user);
    await this.#syncPreview();
    if (epoch !== this.epoch) return;
    const notificationApi = (m, p, b) => {
      if (epoch !== this.epoch || token !== this.conn.token) throw err('session_changed', tNow('mobile.bridge.pushCanceled'));
      return this.conn.api(m, p, b);
    };
    this.push?.start(notificationApi).catch(() => {});
    this.badge?.start(notificationApi);
  }

  #syncPreview() {
    const done = this.preview?.update({ serverUrl: this.serverUrl, token: this.conn.token, userId: this.user?.id,
      notificationSession: this.notificationSession, vault: this.vault });
    // 미리보기 준비가 바뀌었으면(보관소가 늦게 열림 등) 알림 등록을 다시 올려 서버가 본문 미리보기를 쓰게 해요.
    done?.then(() => this.push?.previewChanged?.()).catch(() => {});
    return done;
  }

  async #clearPreview() {
    try { await this.preview?.clear(); }
    catch { this.emit('notice', tNow('mobile.bridge.pushCleanup')); }
  }

  async #stopNotifications() {
    this.notificationSession = null;
    this.notificationsPaused = true;
    await Promise.all([this.#clearPreview(), this.push?.stop(), this.badge?.stop()]);
  }

  // 메모리의 열쇠와 사본을 닫습니다(기기에 남은 것은 #wipe 가 지움).
  #close() {
    this.deviceRecoveryCancel();
    this.epoch += 1;
    this.blockedUserIds = undefined;
    this.notificationSession = null;
    this.notificationsPaused = true;
    this.conn.disconnect();
    this.remote.reset();
    this.botMem.reset();
    this.vault.lock();
    this.content?.forget();
    this.content = null;
    this.user = null;
    this.viewing = 0;
  }

  // 기기에 남은 로그인과 사본을 지웁니다: 기기 보관소의 토큰·열쇠, 대화 사본(IndexedDB), 열쇠 기억 사본.
  async #wipe(saved = null, strict = false) {
    this.conn.configure({ token: '' });
    const store = this.store;
    const backends = this.backends;
    this.store = null;
    this.backends = [];
    await store?.wipe().catch(() => {});
    for (const b of backends) b.close?.();
    const userId = saved?.userId ?? null;
    if (userId) this.prefs.set(`bookmarks:${accountKey(saved.serverUrl || this.serverUrl, userId)}`, ''); // 이 계정의 북마크(글 번호)도 기기에서 지움
    const jobs = userId ? this.#dropAccountBackends(userId) : [];
    jobs.push(this.secure.remove(SESSION_KEY));
    const outcomes = await Promise.allSettled(jobs);
    if (strict && outcomes.some((result) => result.status === 'rejected')) throw err('deletion_cleanup', tNow('mobile.bridge.deleteCleanup'));
  }

  #dropAccountBackends(userId) {
    return ['chats', 'trust'].map((kind) => this.dropBackend(this.#dbName(userId, kind)));
  }

  async #ending() {
    try { return JSON.parse((await this.secure.get(SESSION_KEY)) || 'null'); } catch { return null; }
  }

  async #deletionRecord() {
    if (this.deletion) return this.deletion;
    try {
      const record = JSON.parse((await this.secure.get(DELETION_KEY)) || 'null');
      if (record?.serverUrl === this.serverUrl && Number.isSafeInteger(record.userId) && record.userId > 0 &&
          typeof record.token === 'string' && record.token && typeof record.requestId === 'string') {
        this.deletion = { ...record, serverUrl: this.serverUrl };
      }
    } catch { /* 저장된 요청이 없으면 평소처럼 로그인으로 이어 갑니다. */ }
    return this.deletion;
  }

  async #clearDeletion() {
    await this.secure.remove(DELETION_KEY);
    this.deletion = null;
  }

  // 삭제가 진행되면서 소켓이 닫혀도 원래 세션과 요청 번호로 결과를 확인합니다.
  #deletionConnection({ token, serverUrl }) {
    const connection = new Connection({ fetch: this.fetchImpl });
    connection.configure({ token, serverUrl });
    return connection;
  }

  async deleteAccount(currentPassword) {
    if (this.deletionBusy) throw err('deletion_busy', tNow('mobile.bridge.deleteBusy'));
    this.deletionBusy = true;
    try {
      if (await this.#deletionRecord()) throw err('deletion_pending', tNow('mobile.bridge.deletePending'));
      const { user, epoch } = this;
      if (!user || !this.conn.token) throw err('locked', tNow('mobile.bridge.loginLostAgain'));
      const record = { requestId: crypto.randomUUID(), serverUrl: this.serverUrl, token: this.conn.token, userId: user.id };
      const connection = this.#deletionConnection(record);
      const loginKey = await account.accountDeletionProof((m, p, b) => connection.api(m, p, b), { email: user.email, currentPassword }, this.kdf);
      const { serverId } = await connection.api('GET', '/api/health');
      if (epoch !== this.epoch) throw err('session_changed', tNow('mobile.bridge.deleteNotSent'));
      if (!serverId) throw err('deletion_unconfirmed', tNow('mobile.bridge.deleteNoServer'));
      const deletionSig = this.vault.sign(e2ee.authorDeletionText(serverId, user.id, record.requestId));
      await this.secure.set(DELETION_KEY, JSON.stringify(record));
      this.deletion = record;
      if (epoch !== this.epoch) {
        await this.#clearDeletion();
        throw err('session_changed', tNow('mobile.bridge.deleteNotSent'));
      }
      let result;
      try {
        result = await connection.api('POST', DELETION_PATH, { requestId: record.requestId, currentLoginKey: loginKey, deletionSig });
      } catch (error) {
        // 서버가 거절한 경우에는 비밀번호 입력으로 돌아갑니다. 응답이 끊겼으면 같은 번호를 남깁니다.
        if (error.status >= 400 && error.status < 500 && error.code !== 'not_room_server') await this.#clearDeletion();
        throw error;
      }
      return await this.#applyDeletionResult(record, result);
    } finally {
      this.deletionBusy = false;
    }
  }

  hasPendingAccountDeletion() {
    return !!this.deletion;
  }

  async checkAccountDeletion() {
    if (this.deletionBusy) throw err('deletion_busy', tNow('mobile.bridge.deleteBusy'));
    this.deletionBusy = true;
    try {
      const record = await this.#deletionRecord();
      if (!record) return null;
      const connection = this.#deletionConnection(record);
      let result;
      try {
        result = await connection.api('POST', DELETION_PATH, { requestId: record.requestId });
      } catch (error) {
        if (error.status !== 401 || error.code !== 'unauthorized') throw error;
        await this.#clearDeletion();
        if (this.conn.token === record.token) await this.expire();
        return null;
      }
      return await this.#applyDeletionResult(record, result);
    } finally {
      this.deletionBusy = false;
    }
  }

  async #applyDeletionResult(record, result) {
    if (result?.requestId !== record.requestId || !['server_removed', 'processing', 'not_received'].includes(result.state)) {
      throw err('deletion_unconfirmed', tNow('mobile.bridge.deleteNoResult'));
    }
    if (result.state === 'not_received') {
      await this.#clearDeletion();
      return result;
    }
    const saved = await this.#ending();
    const current = this.user?.id === record.userId || saved?.userId === record.userId || this.conn.token === record.token;
    const parked = await this.#parked();
    const left = parked.filter((entry) => entry.serverUrl !== record.serverUrl || entry.userId !== record.userId);
    if (left.length !== parked.length) {
      if (left.length) await this.#saveParked(left);
      else await this.secure.remove(PARKED_KEY);
    }
    if (current) {
      await this.#stopNotifications();
      this.prefs.set('lastEmail', '');
      this.#close();
      await this.#wipe(record, true);
    } else {
      this.prefs.set(`bookmarks:${accountKey(record.serverUrl || this.serverUrl, record.userId)}`, '');
      const outcomes = await Promise.allSettled(this.#dropAccountBackends(record.userId));
      if (outcomes.some((entry) => entry.status === 'rejected')) throw err('deletion_cleanup', tNow('mobile.bridge.deleteCleanup'));
    }
    if (result.state === 'server_removed') await this.#clearDeletion();
    if (!this.user) {
      this.emit('expired', result.state === 'server_removed' ? 'deletion_removed' : 'deletion_processing');
      this.emit('user', null);
    }
    return result;
  }

  // ---------- 계정 전환: 지금 계정을 세워 두고(서버 로그아웃 없이 기기 보관소에) 다른 계정의 저장된 로그인으로 이어 갑니다.
  // 대화 사본(IndexedDB)은 처음부터 계정마다 따로 두므로 그대로 남깁니다. 세워 둔 계정은 폰 알림을 받지 않습니다(돌아오면 다시 등록).

  async #parked() {
    try {
      const list = JSON.parse((await this.secure.get(PARKED_KEY)) || '[]');
      return Array.isArray(list) ? list
        .filter((s) => s && s.v === 1 && s.token && Number.isInteger(s.userId) && typeof s.serverUrl === 'string') : [];
    } catch { return []; }
  }

  async #saveParked(list) {
    if (list.length) await this.secure.set(PARKED_KEY, JSON.stringify(list.slice(-PARKED_MAX)));
    else await this.secure.remove(PARKED_KEY).catch(() => {});
  }

  /** 이 폰에 로그인해 둔 계정들: 지금 계정(current)과 같은 서버의 세워 둔 계정. 토큰·열쇠는 돌려주지 않습니다. */
  async accounts() {
    const parked = (await this.#parked()).filter((s) => s.serverUrl === this.serverUrl);
    const now = this.user ? [{ key: accountKey(this.serverUrl, this.user.id), userId: this.user.id, name: this.user.name, email: this.user.email, current: true }] : [];
    return [...now, ...parked.filter((s) => !this.user || s.userId !== this.user.id).map((s) => ({ key: accountKey(s.serverUrl, s.userId), userId: s.userId, name: s.name || '', email: s.email || '', current: false }))];
  }

  /**
   * 세워 둔 계정마다 저장된 토큰으로 서버에 가볍게 물어, 로그인이 끝난 계정의 key 를 { [key]: true } 로 돌려줍니다(로그인 화면의 "다시 로그인해야 해요" 표시).
   * 토큰은 이 안에서만 쓰고 화면 코드로 내보내지 않습니다. 병렬·짧은 대기, 닿지 못하거나 다른 서버면 표시하지 않습니다.
   */
  async accountsExpired() {
    const out = {};
    await Promise.all((await this.#parked()).filter((s) => s.serverUrl === this.serverUrl).map(async (s) => {
      try {
        const res = await this.fetchImpl(`${s.serverUrl}/api/me`, { headers: { 'X-Room-Proto': ROOM_PROTO, 'Content-Language': getLocale(), Authorization: `Bearer ${s.token}` }, signal: AbortSignal.timeout(3000) });
        if (res.status === 401) out[accountKey(s.serverUrl, s.userId)] = true;
      } catch { /* 닿지 못함: 표시하지 않음 */ }
    }));
    return out;
  }

  /** 지금 계정을 세워 둡니다(다른 계정 추가·전환 전). 로그인 화면으로 돌아갑니다. */
  async park() {
    const saved = await this.#ending();
    if (!this.user || !saved || !this.remembered) throw err('not_remembered', tNow('mobile.bridge.notRemembered'));
    const entry = { ...saved, name: this.user.name, email: this.user.email };
    await this.#saveParked([...(await this.#parked()).filter((s) => accountKey(s.serverUrl, s.userId) !== accountKey(saved.serverUrl, saved.userId)), entry]);
    await this.#stopNotifications();
    this.prefs.set('lastEmail', ''); // 다른 계정을 더하는 로그인 화면에는 지금 계정의 이메일을 채우지 않습니다.
    this.#close();
    const backends = this.backends;
    this.store = null;
    this.backends = [];
    for (const b of backends) b.close?.();
    await this.secure.remove(SESSION_KEY).catch(() => {});
    this.conn.configure({ token: '' });
    this.emit('user', null);
  }

  /** 세워 둔 계정으로 바꿉니다. 지금 계정은 세워 둡니다. restore 와 같은 결과를 돌려줍니다. */
  async switchTo(key) {
    const list = await this.#parked();
    const target = list.find((s) => accountKey(s.serverUrl, s.userId) === key && s.serverUrl === this.serverUrl);
    if (!target) throw err('no_account', tNow('mobile.bridge.noAccount'));
    if (this.user) await this.park();
    await this.#saveParked((await this.#parked()).filter((s) => accountKey(s.serverUrl, s.userId) !== key));
    const { name, email, ...session } = target;
    await this.secure.set(SESSION_KEY, JSON.stringify(session));
    const r = await this.restore();
    if (r.status !== 'ok' && email) this.prefs.set('lastEmail', email);
    return r;
  }

  /** 세워 둔 계정을 이 폰에서 뺍니다(서버의 그 로그인도 끝내고, 그 계정의 대화 사본도 지움). */
  async forgetParked(key) {
    const list = await this.#parked();
    const target = list.find((s) => accountKey(s.serverUrl, s.userId) === key);
    if (!target) return false;
    await this.#saveParked(list.filter((s) => s !== target));
    if (target.serverUrl === this.serverUrl) {
      try {
        await this.fetchImpl(`${target.serverUrl}/api/logout`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Room-Proto': ROOM_PROTO, 'Content-Language': getLocale(), Authorization: `Bearer ${target.token}` }, signal: AbortSignal.timeout(5000) });
      } catch { /* 닿지 못해도 이 폰에서는 뺌 */ }
      for (const kind of ['chats', 'trust']) await this.dropBackend(this.#dbName(target.userId, kind)).catch(() => {});
    }
    return true;
  }

  /** 로그아웃: 알림 등록과 서버 세션을 지운 뒤, 이 기기의 열쇠·토큰·사본을 지웁니다. */
  async logout() {
    const notifications = this.#stopNotifications();
    const saved = await this.#ending();
    await notifications;
    if (this.conn.token) await this.conn.api('POST', '/api/logout', undefined, { timeout: 5000 }).catch(() => {});
    this.#close();
    await this.#wipe(saved);
    this.emit('user', null);
  }

  /** 세션이 끝남(4401, 401, 다른 곳에서 비밀번호 변경, 관리자의 중지·재설정): 열쇠·토큰·사본을 지우고 로그인 화면으로. */
  async expire(reason = 'expired') {
    if (!this.user && !this.conn.token) return;
    const notifications = this.#stopNotifications();
    const saved = await this.#ending();
    await notifications;
    this.#close();
    await this.#wipe(saved);
    this.emit('expired', reason);
    this.emit('user', null);
  }

  // ---------- 화면이 부르는 방 서버 요청

  /**
   * 화면의 요청 통로(Mac의 'api' 통로와 같은 규칙): 정해진 메서드와 /api/ 경로만, 비밀번호가 실린 요청은 로그인용 값으로 바꿔,
   * 내용이 든 요청은 방 열쇠로 잠가 보내고 받은 내용은 풀어 돌려줍니다.
   */
  async api(rawMethod, rawPath, body) {
    const { method, path } = checkApi(rawMethod, rawPath);
    if (!this.user || !this.content) throw err('locked', tNow('mobile.bridge.loginLostAgain'));
    const epoch = this.epoch;
    const check = () => { if (epoch !== this.epoch) throw err('session_changed', tNow('mobile.bridge.earlierCanceled')); };
    try {
      if (account.passwordRequestKind(method, path, body)) {
        return await account.sendPasswordRequest((m, p, b) => this.conn.api(m, p, b), { method, path, body }, {
          email: this.user.email, privateKey: this.vault.me?.privateKey, signKey: this.vault.me?.signKey,
          passwordMin: () => this.#passwordMin(), check, ...this.kdf,
        });
      }
      const out = DIRECT.some(([m, re]) => m === method && re.test(path))
        ? await this.conn.api(method, path, body)
        : await this.content.request(method, path, body);
      check();
      // 방을 읽었으면 아이콘 배지를 서버의 수로 맞추고, 그 방의 알림을 알림 센터에서 지웁니다.
      const read = method === 'POST' && /^\/api\/rooms\/(\d+)\/read$/.exec(path);
      if (read) { this.badge?.sync(); this.badge?.clearRoom(Number(read[1])); }
      return out;
    } catch (e) {
      if (epoch === this.epoch && e?.status === 401 && e.code === 'unauthorized' && this.deletion?.token !== this.conn.token) {
        this.expire('expired').catch(() => {});
      }
      throw e;
    }
  }

  // ---------- 방 기억(docs/e2ee-design.md "나만 읽는 값(방 기억·작업 공간)"): 보기·고치기(Mac 설정 › 봇 › 방 기억과 같은 값)

  #botMemKey(roomId) {
    return `botmem:${this.serverUrl}#${this.vault.me?.userId || 0}:${roomId}`;
  }

  /** 이 대화의 방 기억. 서버에 닿지 못하면 이 폰의 사본을 돌려줘요(offline). */
  async botMemory(roomId) {
    if (!Number.isSafeInteger(roomId) || roomId <= 0) throw err('bad_input', tNow('mobile.bridge.badRoomId'));
    const r = await this.botMem.load(roomId);
    return { lines: liveLines(r.doc), rev: r.rev, offline: !!r.offline, pending: !!r.pending };
  }

  /** 방 기억 고치기: op 'add'(text)·'edit'(id, text)·'remove'(id). 다른 기기가 먼저 바꿨으면 줄 단위로 합쳐 저장해요. */
  async botMemoryEdit({ roomId, op, id = '', text = '' } = {}) {
    if (!Number.isSafeInteger(roomId) || roomId <= 0 || !['add', 'edit', 'remove'].includes(op)) throw err('bad_input', tNow('mobile.bridge.unknownRequest'));
    const r = await this.botMem.edit(roomId, { op, id: String(id).slice(0, 60), text: String(text).slice(0, 400) });
    return { lines: liveLines(r.doc), rev: r.rev, offline: !!r.offline, pending: !!r.pending };
  }

  /** 방 기억이 있는 대화 목록(서버, 내용 없이) */
  botMemoryRooms() {
    return this.botMem.rooms();
  }

  // ---------- 서비스 봇(설계안 7.8): 주인 열쇠로 잠가 서버에 둔 봇 설정·실행 요약·트리거 지시문을 풀어 보기만 해요(폰은 고치지 않음)

  /**
   * 내 열쇠로 잠근 서비스 봇 값(svcbot:<봇>·svcrun:<실행>·svctrig:<트리거>) 풀기. 열쇠가 잠겼거나 다른 값이면 null.
   * Mac 의 electron/serviceBots/ipc.mjs openSettings·openSummary 와 같은 키·판 규칙이에요.
   */
  openSvcSealed(body, key, rev) {
    if (typeof body !== 'string' || !body || !['svcbot', 'svcrun', 'svctrig'].includes(sealedKind(key))) return null;
    const me = this.vault.unlocked && this.vault.me ? { userId: this.vault.me.userId, publicKey: this.vault.me.publicKey, privateKey: this.vault.me.privateKey } : null;
    if (!me) return null;
    try { return openOwned(body, me, { key, rev }).value; } catch { return null; }
  }

  /**
   * 서비스 봇 외부 요청(목록 밖·고리 한도, PR 8)의 봉한 본문을 이 폰 열쇠로 풀어요. 서버가 주인 공개 열쇠로 봉한 값이라 주인만 풀 수 있어요.
   * Mac 의 electron/serviceBots/ipc.mjs extAsks 와 같은 규칙. 못 풀면 null.
   */
  openSvcInbox(body, botId, inboxId) {
    if (typeof body !== 'string' || !body) return null;
    const me = this.vault.unlocked && this.vault.me ? { userId: this.vault.me.userId, publicKey: this.vault.me.publicKey, privateKey: this.vault.me.privateKey } : null;
    if (!me) return null;
    try { return openInbox(body, me, { botId, inboxId }).value; } catch { return null; }
  }

  async authorizeBotCalls({ roomId, meta, members, svcBots, userId, serviceId }) {
    const { epoch } = this;
    const check = () => {
      if (epoch !== this.epoch || userId !== this.user?.id || userId !== this.vault.me?.userId) throw err('consent_changed', tNow('mobile.aiConsent.changed'));
      if (!this.connected || !this.requestAiConsent) throw err('consent_required', tNow('mobile.aiConsent.required'));
    };
    check();
    const getBot = async (id) => {
      const me = this.#svcMe();
      const { bot } = await this.api('GET', `/api/svc-bots/${id}`);
      check();
      if (bot?.id !== id || bot.ownerId !== userId || !bot.sealed) return null;
      const opened = openOwned(bot.sealed, me, { key: `svcbot:${id}`, rev: bot.rev });
      if (!opened.signed) throw err('svc_resave', tNow('mobile.bridge.svcResaveOnMac'));
      return { id, ownerId: bot.ownerId, settings: opened.value };
    };
    const request = serviceId === undefined ? botGrants({ roomId, meta, members, svcBots, userId, getBot })
      : ownedServiceGrant(serviceId, roomId, userId, getBot).then((grant) => [grant]);
    const grants = await request.catch((e) => {
      if (e.code === 'unknown_ai_provider') throw err(e.code, tNow('mobile.aiConsent.unknown'));
      throw e;
    });
    check();
    if (!grants.length || await this.requestAiConsent(grants) !== true) throw err('consent_required', tNow('mobile.aiConsent.required'));
    check();
  }

  authorizeService(botId, roomId) {
    const userId = this.user?.id;
    return this.authorizeBotCalls({ userId, roomId, serviceId: botId });
  }

  /**
   * 서비스 봇에게 봇 대화로 시키기(둘러보기 제안 [시키기]). 글은 이 폰 열쇠(주인 공개 열쇠)로 봉해 보내 서버는 읽지 못해요.
   * 봉한 본문은 Mac 과 같은 함수(core/serviceBotInbox.mjs chatAskBody)로 만들어요. → { request, run }
   */
  async svcAsk(botId, ask) {
    // 서명 열쇠: 실행 Mac 은 주인 기기가 서명한 요청만 주인이 시킨 일로 돌려요(core/serviceBotInbox.mjs sealOwnerAsk)
    const me = this.vault.unlocked && this.vault.me ? { userId: this.vault.me.userId, publicKey: this.vault.me.publicKey, signKey: this.vault.me.signKey } : null;
    if (!me) throw err('locked', tNow('mobile.bridge.loginLost'));
    const id = Number(botId);
    if (!Number.isSafeInteger(id) || id <= 0) throw err('bad_input', tNow('mobile.bridge.unknownRequest'));
    const roomId = Number.isSafeInteger(ask?.roomId) && ask.roomId > 0 ? ask.roomId : null;
    await this.authorizeService(id, roomId);
    return this.api('POST', `/api/svc-bots/${id}/ask`, chatAskBody(me, id, { text: ask?.text, origin: ask?.origin, roomId }));
  }

  #svcMe() {
    const me = this.vault.unlocked && this.vault.me ? { userId: this.vault.me.userId, publicKey: this.vault.me.publicKey, privateKey: this.vault.me.privateKey, signKey: this.vault.me.signKey, signPublicKey: this.vault.me.signPublicKey } : null;
    if (!me) throw err('locked', tNow('mobile.bridge.loginLost'));
    return me;
  }

  /**
   * 서비스 봇 설정 일부 바꾸기(봇 대화의 칩·설정 카드, 2026-12-13): 서버의 지금 판을 읽어 풀고, 바꿀 칸만 덮어 이 폰 열쇠(주인 열쇠)로 다시 잠가 보내요.
   * Mac 의 electron/serviceBots/ipc.mjs patchSettings 와 같은 키·판 규칙(svcbot:<봇>, 판 +1). 실행 Mac 은 풀 때 cleanSettings 로 다시 맞춰요.
   * patch 는 platform·model·effort·permission·purpose 만 받아요. → 서버가 돌려준 봇
   */
  async svcSaveSettings(botId, patch = {}) {
    const me = this.#svcMe();
    const id = Number(botId);
    if (!Number.isSafeInteger(id) || id <= 0) throw err('bad_input', tNow('mobile.bridge.unknownRequest'));
    const { bot } = await this.api('GET', `/api/svc-bots/${id}`);
    const rev = Number.isSafeInteger(bot?.rev) ? bot.rev : 0;
    let cur = {};
    let opened = null;
    if (bot?.sealed) { try { opened = openOwned(bot.sealed, me, { key: `svcbot:${id}`, rev }); cur = opened.value || {}; } catch { throw err('locked', tNow('mobile.bridge.loginLost')); } }
    // 주인 서명이 없는 설정(옛 앱이 저장함)은 폰에서 일부만 바꿔 서명하지 않아요: 폰은 폴더·지시 같은 다른 칸을 보여 주지 않아서,
    // 서버가 만든 값이 섞여 있어도 확인 없이 서명하게 돼요. Mac 의 봇 설정에서 한 번 다시 저장하면(모든 칸이 보임) 서명돼요.
    if (opened && !opened.signed) throw err('svc_resave', tNow('mobile.bridge.svcResaveOnMac'));
    const keep = Object.fromEntries(['platform', 'model', 'effort', 'permission', 'purpose'].filter((k) => typeof patch[k] === 'string').map((k) => [k, patch[k]]));
    const sealed = sealOwned({ ...cur, ...keep }, me, { key: `svcbot:${id}`, rev: rev + 1 });
    return (await this.api('PATCH', `/api/svc-bots/${id}`, { sealed, baseRev: rev })).bot;
  }

  /** 트리거 지시문 잠가 넣기(설정 카드의 예약·웹훅·규칙). Mac 의 patchTrigger 와 같은 키(svctrig:<트리거>). */
  svcSaveTriggerText(botId, triggerId, instructions, rev) {
    const me = this.#svcMe();
    const text = String(instructions || '').replace(/\r\n?/g, '\n').trim().slice(0, 20000);
    const sealed = sealOwned({ instructions: text }, me, { key: `svctrig:${Number(triggerId)}`, rev: Number(rev) + 1 });
    return this.api('PATCH', `/api/svc-bots/${Number(botId)}/triggers/${Number(triggerId)}`, { sealed, baseRev: Number(rev) });
  }

  // ---------- 내 메모(홈, core/memos.mjs): 글은 이 폰 열쇠(내 공개 열쇠)로 잠가 서버에 두고 Mac 과 함께 써요. Mac 메인(memo:*)과 같은 함수로 잠그고 풀어요.
  #memoMe() {
    const me = this.vault.unlocked && this.vault.me ? { userId: this.vault.me.userId, publicKey: this.vault.me.publicKey, privateKey: this.vault.me.privateKey } : null;
    if (!me) throw err('locked', tNow('mobile.bridge.loginLost'));
    return me;
  }
  // 되돌리기 막기(memoRevGuard): 계정마다 본 가장 큰 판을 이 폰(prefs)에 남겨, 서버가 예전 판을 주면 그 메모는 풀지 않아요(Mac 과 같은 규칙).
  #memoGuard() {
    const key = `memorevs:${this.serverUrl}#${this.vault.me?.userId || 0}`;
    return memoRevGuard({ read: () => JSON.parse(this.prefs.get(key) || 'null'), write: (v) => this.prefs.set(key, JSON.stringify(v)) });
  }
  async memoList() { const me = this.#memoMe(); const r = await this.api('GET', '/api/me/memos'); return sortMemos(this.#memoGuard().openAll(me, r?.memos || [])); }
  async memoAdd(text, pinned = false) { const me = this.#memoMe(); return this.#memoGuard().open(me, (await this.api('POST', '/api/me/memos', memoAddBody(me, text, { pinned: pinned === true }))).memo); }
  async memoEdit(memo, text) { const me = this.#memoMe(); return this.#memoGuard().open(me, (await this.api('PATCH', `/api/me/memos/${memo.id}`, memoEditBody(me, memo, text))).memo); }
  async memoPin(id, on) { const me = this.#memoMe(); return this.#memoGuard().open(me, (await this.api('PATCH', `/api/me/memos/${id}`, { pinned: on === true })).memo); }
  async memoRemove(id) { await this.api('DELETE', `/api/me/memos/${id}`); return true; }

  /** 폰의 사진·파일 올리기: 파일마다 새 열쇠로 잠가 올리고, 글에 붙일 첨부 정보를 돌려줍니다. */
  uploadFile(roomId, bytes, { name, mime }) {
    if (!this.content) throw err('locked', tNow('mobile.bridge.loginLost'));
    return this.content.uploadFile(roomId, bytes, { name, mime });
  }

  /** 첨부 열기: 열 때만 받아 풉니다(받은 잠긴 바이트는 사본에 남겨 다음에는 바로 엶). */
  downloadFile(roomId, fileId) {
    if (!this.content) throw err('locked', tNow('mobile.bridge.loginLost'));
    return this.content.downloadFile(roomId, fileId);
  }

  // ---------- 보고 있는 방과 앞·뒤

  #sendView() {
    if (this.backgrounded) this.conn.send({ type: 'view', roomId: null, background: true });
    else this.conn.send({ type: 'view', roomId: this.viewing || 0 });
  }

  /** 지금 보고 있는 방(없으면 0). 서버는 폰이 앞에 있고 그 방을 보고 있으면 그 방의 폰 알림을 보내지 않습니다. */
  view(roomId) {
    this.viewing = Number(roomId) || 0;
    this.#sendView();
  }

  /** 앱이 뒤로 감 */
  background() {
    this.backgrounded = true;
    this.conn.setAway?.(true); // 접속 표시: 뒤로 가면 바로 접속 안 함(뒤에서 다시 붙어도 인증에 함께 실려요)
    this.#syncPreview();
    clearTimeout(this.probeTimer);
    this.#sendView();
  }

  /** 앱 맨 위 안내 띠의 ↻: 끊긴 연결을 기다리지 않고 지금 다시 붙어 봐요(예전 [지금 다시 연결]과 같은 일). */
  reconnectNow() {
    this.conn.reconnectNow();
  }

  /** 앱이 앞에 옴: 보던 방을 다시 알리고, 끊긴 연결은 바로 다시 붙습니다. 화면은 'foreground' 로 내 AI 구독·승인 목록을 다시 받습니다. */
  foreground() {
    this.backgrounded = false;
    this.conn.setAway?.(false);
    this.#sendView();
    this.conn.reconnectNow();
    this.#probe();
    this.badge?.sync();
    this.emit('foreground');
  }

  // 뒤에 있는 동안 OS 가 소켓을 조용히 닫았을 수 있습니다. 붙어 있다고 보이면 확인 신호(ping)를 보내고,
  // PROBE_MS 안에 아무 답이 없으면 끊긴 것으로 보고 곧바로 새로 붙습니다(조용한 시간 quietMs 를 다 기다리지 않음).
  #probe() {
    const conn = this.conn;
    clearTimeout(this.probeTimer);
    if (!conn.connected || !conn.ws || !conn.health?.wsBeat) return;
    const sent = Date.now();
    conn.send({ type: 'ping', away: !!conn.away }); // 지금의 자리 비움 값도 함께(서버가 접속 표시를 바로잡게)
    this.probeTimer = setTimeout(() => {
      if (conn.connected && (conn.lastSeen || 0) < sent) conn.restart();
    }, PROBE_MS);
    this.probeTimer.unref?.();
  }

  // ---------- 실시간 메시지

  async #reconcileDeletedAuthors() {
    const content = this.content;
    const health = this.conn.health;
    if (!content || !health?.accountDeletionProofs) return;
    await this.vault.sync();
    if (content !== this.content) return;
    const result = await content.reconcileDeletedAuthors(health.serverId);
    if (content !== this.content) return;
    // result.unverified(작성자 서명 확인 실패)는 사용자가 할 일이 없어 알리지 않습니다.
    if (result.authors.length) this.emit('event', { type: 'account.cache.removed', authors: result.authors });
  }

  #onMessage(raw) {
    if (!raw || typeof raw !== 'object') return;
    if (['hello', 'blocks.changed'].includes(raw.type) && (raw.user?.id ?? raw.userId) === this.vault.me?.userId && Array.isArray(raw.blockedUserIds)) {
      const was = this.blockedUserIds;
      this.blockedUserIds = new Set(raw.blockedUserIds);
      if (this.content) this.content.blockedAuthors = this.blockedUserIds;
      if (raw.type === 'hello' && was && (was.size !== this.blockedUserIds.size || [...was].some((id) => !this.blockedUserIds.has(id)))) {
        this.emit('event', { type: 'blocks.changed', userId: raw.user.id, blockedUserIds: raw.blockedUserIds });
      }
    }
    if (raw.type === 'account.cache.removed') return; // 이 기기의 서명 확인 결과만 화면으로 넘깁니다.
    if (this.remote.onMessage(raw)) return; // 원격 내 AI(mac_status·remote·remote_error): 화면의 방 이벤트에 섞지 않음
    if (raw.type === 'sealed.changed') { this.botMem.changed(raw); return; } // 방 기억이 다른 기기에서 바뀜(내용 없이 키·판만)
    if (raw.type === 'org_pending') raw = { type: 'notify', kind: 'org_pending', count: Math.max(0, Number(raw.count) || 0), ...(typeof raw.name === 'string' ? { name: raw.name.slice(0, 60) } : {}) };
    // 다른 기기에서 읽음·새 알림·새 글이면 아이콘 배지를 다시 맞춥니다(모아서 한 번만 물음).
    if (raw.type === 'read' || raw.type === 'notify' || raw.type === 'blocks.changed' || (raw.type === 'event' && raw.event === 'message.created')) this.badge?.sync();
    if (raw.type === 'notify') {
      const content = this.content;
      if (content && !this.notificationsPaused) {
        const show = (message) => { if (content === this.content && !this.notificationsPaused) this.emit('notify', message); };
        content.describeNotify(raw).then(show, () => show(raw));
      }
      this.vault.onServerMessage(raw);
      return;
    }
    const msg = this.content ? this.content.openEvent(raw) : raw;
    this.emit('event', msg);
    this.vault.onServerMessage(msg);
    if (raw.type === 'hello' || raw.type === 'account.deletion.changed') this.#reconcileDeletedAuthors().catch(() => {});
  }

  // ---------- 열쇠 확인 요청: 보기와 거절만(승인은 Mac에서, 4.4)

  keyAsks() {
    return this.vault.unlocked ? this.vault.pendingAsks().map(({ fingerprint, ...ask }) => ask) : [];
  }

  async keyReplacementRequests() {
    if (!this.user || !this.vault.unlocked) return { requests: [] };
    const out = await this.conn.api('GET', '/api/me/key-replacement-requests');
    return { requests: (out?.requests || []).map(({ requestId, device, expiresAt }) => ({ requestId, device, expiresAt })) };
  }

  async approveKeyReplacement(requestId) {
    if (typeof requestId !== 'string' || !this.user || !this.vault.unlocked || !this.vault.me?.signKey) {
      throw err('locked', tNow('mobile.bridge.cantApprove'));
    }
    const epoch = this.epoch, me = this.vault.me;
    const health = this.conn.health?.serverId ? this.conn.health : await this.health();
    const out = await this.conn.api('GET', '/api/me/key-replacement-requests');
    const request = out?.requests?.find(row => row.requestId === requestId);
    if (epoch !== this.epoch || me !== this.vault.me || !request || request.userId !== me.userId ||
        request.serverId !== health?.serverId || Date.parse(request.expiresAt) <= Date.now()) {
      throw err('recovery_device_expired', tNow('mobile.bridge.noLoginRequest'));
    }
    await account.keyReplacementProof(this.conn.api.bind(this.conn), { ...request, signKey: me.signKey });
    return { approved: true };
  }

  rejectKeyReplacement(requestId) {
    if (typeof requestId !== 'string' || !this.user) throw err('bad_request', tNow('mobile.bridge.checkRequest'));
    return this.conn.api('POST', '/api/me/key-replacement-reject', { requestId });
  }

  denyAsk(id) {
    const ok = this.vault.answer(id, 'deny');
    this.emit('asks', this.keyAsks());
    return ok;
  }

}

/**
 * 열쇠 기억의 기기 사본(app/core/keys.mjs 의 local 모양): 서버에 맡긴 기억이 지워지거나 옛 값으로 되돌려졌는지 견주는 데 씁니다.
 * 보관소 열쇠로 잠가 IndexedDB 에 둡니다. save 는 바로 돌아오고 쓰기는 뒤에서 합니다.
 */
export function trustLocal(backend, key, userId) {
  const about = { roomId: userId, kind: 'local.trust', keyVersion: 1 };
  return {
    async load() {
      const row = (await backend.entries()).find(([k]) => k === 'trust');
      if (!row) return null;
      try {
        const data = JSON.parse(new TextDecoder().decode(e2ee.decryptBytes(key, row[1], about)));
        return data && typeof data === 'object' && Number.isSafeInteger(data.version) && typeof data.publicKey === 'string' && data.trust ? data : null;
      } catch {
        return null;
      }
    },
    save(data) {
      const sealed = e2ee.encryptBytes(key, new TextEncoder().encode(JSON.stringify(data)), about);
      backend.set('trust', sealed).catch(() => {});
      return true;
    },
  };
}

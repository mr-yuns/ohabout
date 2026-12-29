// 폰 알림(푸시) 등록: 권한을 묻고, 기기 토큰을 받아 방 서버에 등록합니다(server/deploy.md "폰 알림", docs/mobile-design.md 6.2).
// - 로그인한 뒤 start(): 권한 확인 → 이미 허용했으면 register() → 'registration' 의 토큰을 POST /api/me/push 로 올림.
//   아직 한 번도 묻지 않았으면(prompt) 로그인만으로는 묻지 않고 상태 'ask' 로 멈춰요. 처음 설정의 알림 안내(ui/Setup.jsx)에서 [알림 켜기]를 누르면 allow() 가 그때 iOS 권한 창을 띄워요.
// - 로그아웃 때 stop(): DELETE /api/me/push 로 이 세션의 등록을 지움(로그아웃 요청 전에 부름).
// - 알림을 누르면(앱이 꺼져 있다가 열린 경우 포함) data.roomId·messageId·threadId(서비스 봇 알림은 kind·botId·runId, 내 에이전트 알림은 kind·solo·ai·mac)를 onOpen 으로 넘김.
// - 앱이 앞에 있을 때 알림이 오면 onReceive 를 부름(아이콘 배지를 서버의 수로 다시 맞춤).
// 알림을 보낼 열쇠가 아직 없으면(iOS 의 APNs 서명·Android 의 google-services.json 이 없음) 등록만 실패하고 앱은 그대로 돕니다.

import { getLocale, onLocaleChange } from '@core/i18n/index.mjs';

const id = (v) => {
  if (typeof v !== 'number' && (typeof v !== 'string' || !/^\d+$/.test(v))) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

/** 알림에 실려 온 값에서 열 곳을 고릅니다(모양이 맞지 않는 값은 버림). */
// 서비스 봇 알림(svc_*)은 방이 없을 수 있어요. 어느 봇의 어느 일인지(botId·runId)와 확인을 들고 있는 Mac(mac)을 실어 그 봇 화면으로 가요(ui/pushRoute.js).
const SVC_KINDS = ['svc_needs_owner', 'svc_bot_removed', 'svc_run_expired', 'svc_schedule_broken', 'svc_ext_ask'];
// 내 에이전트 세션 알림(Mac 이 알림, 서버 POST /api/me/agent-push): 방 대신 세션 키(solo)·플랫폼(ai)·알린 Mac(mac)을 실어 와요.
const AGENT_KINDS = ['agent_done', 'agent_needs_you'];
const DEVICE_KIND = 'device_request'; // 새 기기 로그인 요청: 방 없이 와요. 설정 탭의 그 요청으로 가요(ui/pushRoute.js)
const SOLO_KEY = /^[a-z]+:[A-Za-z0-9._:-]{1,200}$/;
const AGENT_ID = /^[a-z0-9-]{1,40}$/;
export function pushTarget(data) {
  const roomId = id(data?.roomId);
  const recipientId = id(data?.recipientId);
  const notificationSession = data?.notificationSession;
  const svc = SVC_KINDS.includes(data?.kind) ? data.kind : '';
  const agent = AGENT_KINDS.includes(data?.kind) && typeof data?.solo === 'string' && SOLO_KEY.test(data.solo) && typeof data?.ai === 'string' && AGENT_ID.test(data.ai) ? data.kind : '';
  const stage = !!roomId && data?.kind === 'stage_nominated'; // 단계 담당자 지목: 그 채널의 진행 단계 시트로(ui/pushRoute.js)
  const device = !roomId && data?.kind === DEVICE_KIND;
  if ((!roomId && !svc && !agent && !device) || !recipientId || !validNotificationSession(notificationSession)) return null;
  if (agent && !roomId) {
    return { recipientId, notificationSession, kind: agent, solo: data.solo, ai: data.ai, ...(validNotificationSession(data?.mac) ? { mac: data.mac } : {}), ...(data?.need === 'question' || data?.need === 'plan' || data?.need === 'approval' ? { need: data.need } : {}) };
  }
  return {
    roomId, recipientId, notificationSession, messageId: id(data?.messageId), threadId: id(data?.threadId),
    ...(svc ? { kind: svc, ...(id(data?.botId) ? { botId: id(data.botId) } : {}), ...(id(data?.runId) ? { runId: id(data.runId) } : {}), ...(validNotificationSession(data?.mac) ? { mac: data.mac } : {}) } : stage || device ? { kind: data.kind } : {}),
  };
}
/** iOS·Android 권한이 없으면(아직 묻지 않음·거부) 서버 설정이 켜져 있어도 이 폰에는 오지 않아요. 스위치는 꺼진 모습으로 보이고, 켤 때 권한을 물어요. */
export const pushBlocked = (permission) => permission === 'prompt' || permission === 'denied';
export const validNotificationSession = (value) => typeof value === 'string' && /^[0-9a-f]{24}$/.test(value);

export class PushFlow {
  /**
   * @param {object} o
   * @param {object} [o.plugin] @capacitor/push-notifications 의 PushNotifications
   * @param {'ios'|'android'|'web'} o.platform
   * @param {boolean} o.enabled 이 빌드에서 알림을 쓸 수 있는지(Android 는 google-services.json 을 넣고 빌드했을 때만)
   * @param {(target: {roomId:number, messageId:number|null, threadId:number|null}) => void} [o.onOpen]
   * @param {(state: string, detail?: string) => void} [o.onState] off · denied · waiting · registered · failed
   * @param {() => void} [o.onReceive] 앱이 앞에 있을 때 알림이 옴
   */
  constructor({ plugin = null, preview = null, platform, enabled, onOpen = () => {}, onState = () => {}, onReceive = () => {} }) {
    this.plugin = plugin;
    this.preview = preview;
    this.platform = platform;
    this.enabled = !!plugin && enabled && (platform === 'ios' || platform === 'android');
    this.onOpen = onOpen;
    this.onState = onState;
    this.onReceive = onReceive;
    this.api = null;
    this.token = '';
    this.registered = false; // 이번 로그인 세션에 서버 등록이 됐는지
    this.sentPreview = 0; // 마지막으로 올린 등록의 미리보기 판(previewChanged 가 바뀐 것만 다시 올림)
    this.sentLang = ''; // 마지막으로 올린 등록의 언어(앱 언어가 바뀌면 다시 올려 서버가 알림 문구를 새 언어로 보내게 함)
    this.uploads = new Set();
    this.listening = false;
    this.state = this.enabled ? 'waiting' : 'off';
    this.permission = this.enabled ? '' : 'unsupported'; // prompt(아직 묻지 않음) · granted · denied · unsupported(이 기기·빌드는 알림을 쓰지 않음) · ''(아직 모름)
    this.watchers = new Set();
    this.offLocale = null;
  }

  #set(state, detail = '') {
    this.state = state;
    try { this.onState(state, detail); } catch {}
    for (const fn of [...this.watchers]) { try { fn(state, this.permission); } catch {} }
  }

  /** 상태·권한이 바뀔 때 부를 함수를 등록합니다(화면이 처음 설정의 알림 안내를 띄울지 볼 때). 돌려주는 함수로 해제. */
  watch(fn) {
    this.watchers.add(fn);
    return () => this.watchers.delete(fn);
  }

  /** 앱을 켤 때 한 번: 알림을 누른 것을 받습니다(꺼진 앱이 알림으로 열린 경우도 플러그인이 붙잡아 두었다가 줌). */
  async listen() {
    if (!this.enabled || this.listening) return;
    this.listening = true;
    await this.plugin.addListener('pushNotificationActionPerformed', (action) => {
      if (action?.actionId !== 'tap') return;
      const target = pushTarget(action.notification?.data);
      if (target) this.onOpen(target);
    });
    await this.plugin.addListener('pushNotificationReceived', () => { try { this.onReceive(); } catch {} });
    await this.plugin.addListener('registration', ({ value }) => {
      this.token = String(value || '');
      const api = this.api;
      this.#upload().catch((e) => { if (api && api === this.api) this.#set('failed', e?.message || ''); });
    });
    await this.plugin.addListener('registrationError', ({ error } = {}) => this.#set('failed', String(error || '')));
  }

  async #upload() {
    if (!this.api || !this.token) return;
    const api = this.api;
    const previewVersion = this.preview?.version === 1 ? 1 : 0;
    const lang = getLocale();
    const pending = api('POST', '/api/me/push', {
      platform: this.platform,
      token: this.token,
      lang,
      svcBots: 1, // 이 앱에는 서비스 봇 화면이 있어요: 서버가 서비스 봇 알림을 이런 폰에만 보내요(옛 앱은 눌러도 갈 곳이 없음)
      ...(previewVersion ? { previewVersion } : {}),
    });
    this.uploads.add(pending);
    try { await pending; } finally { this.uploads.delete(pending); }
    if (this.api !== api) return; // 그사이 로그아웃함
    this.registered = true;
    this.sentPreview = previewVersion;
    this.sentLang = lang;
    this.#set('registered');
    // 올리는 동안 앱 언어가 또 바뀌었으면 마지막 언어로 한 번 더 올려요(서버에는 늘 지금 언어가 남게).
    if (getLocale() !== lang) await this.#upload().catch(() => {});
  }

  /**
   * 알림 미리보기 준비(이 기기가 메시지를 풀어 알림에 본문을 보일 수 있는지)가 바뀌면 등록을 다시 올려요.
   * 등록할 때 보관소가 아직 잠겨 있었으면 서버가 미리보기 없이(일반 문장만) 보내던 것을, 준비되는 대로 본문 미리보기로 바꿔요.
   */
  async previewChanged() {
    if (!this.registered || !this.api || !this.token) return;
    if ((this.preview?.version === 1 ? 1 : 0) === this.sentPreview) return;
    const api = this.api;
    await this.#upload().catch((e) => { if (api === this.api) this.#set('failed', e?.message || ''); });
  }

  // 앱 언어가 바뀌면 등록을 다시 올려요(서버가 이 기기의 알림 문구 언어를 바꿈).
  // 첫 등록이 아직 올라가는 중이면(registered 전) 그 업로드가 끝난 뒤 #upload 가 바뀐 언어를 한 번 더 올려요.
  // 서버가 거절해도(옛 서버 등) 이미 등록된 기기와 상태는 그대로 두고 예전 언어로 계속 받아요.
  async #languageChanged() {
    if (!this.registered || !this.api || !this.token || getLocale() === this.sentLang) return;
    await this.#upload().catch(() => {});
  }

  /**
   * 로그인한 뒤: 권한을 묻고 기기 토큰을 받아 등록합니다.
   * @param {(method: string, path: string, body?: object) => Promise<object>} api 방 서버 요청(로그인 토큰을 실어 보냄)
   */
  async start(api) {
    this.api = api;
    this.registered = false;
    if (this.enabled && !this.offLocale) this.offLocale = onLocaleChange(() => { this.#languageChanged(); });
    if (!this.enabled) { this.permission = 'unsupported'; return this.#set('off'); }
    await this.listen();
    if (api !== this.api) return;
    const perm = await this.plugin.checkPermissions();
    if (api !== this.api) return;
    this.permission = perm.receive === 'prompt-with-rationale' ? 'prompt' : perm.receive;
    // 아직 묻지 않았으면 여기서 묻지 않아요: 왜 필요한지 미리 보여 준 뒤(처음 설정) allow() 가 물어요.
    if (this.permission === 'prompt') return this.#set('ask');
    if (this.permission !== 'granted') return this.#set('denied');
    try { await this.#register(api); } catch (e) { if (api === this.api) this.#set('failed', e?.message || ''); }
  }

  /** 앱이 앞에 올 때와 알림을 등록하지 못한 줄의 ↻: 권한 창 없이 권한만 다시 보고, 허용돼 있으면(설정 앱에서 켜고 옴) 등록을 마저 해요. force 면 등록돼 있어도 다시 올려요. */
  async recheck({ force = false } = {}) {
    const api = this.api;
    if (!this.enabled || !api) return;
    const perm = await this.plugin.checkPermissions();
    if (api !== this.api) return;
    const before = this.permission;
    this.permission = perm.receive === 'prompt-with-rationale' ? 'prompt' : perm.receive;
    if (this.permission !== 'granted') { if (this.permission !== before) this.#set(this.permission === 'prompt' ? 'ask' : 'denied'); return; }
    if (!force && (this.state === 'registered' || (before === 'granted' && this.state === 'waiting'))) return;
    if (before !== 'granted') this.#set('waiting'); // 설정 앱에서 켜고 돌아왔으면 등록이 끝나기 전에도 화면이 바로 바뀌게
    try { await this.#register(api); } catch (e) { if (api === this.api) this.#set('failed', e?.message || ''); }
  }

  /** 알림 안내에서 [알림 켜기]: 이때 처음으로 iOS 권한 창을 띄우고, 허용하면 등록합니다. 돌려주는 값은 권한('granted'·'denied'). */
  async allow() {
    const api = this.api;
    if (!this.enabled || !api) return this.permission;
    const perm = await this.plugin.requestPermissions();
    if (api !== this.api) return this.permission;
    this.permission = perm.receive === 'prompt-with-rationale' ? 'prompt' : perm.receive;
    if (this.permission !== 'granted') { this.#set(this.permission === 'prompt' ? 'ask' : 'denied'); return this.permission; }
    await this.#register(api);
    return this.permission;
  }

  async #register(api) {
    // 토큰을 이미 받았으면 그대로 올리고, 아니면 받을 때 올립니다(register 를 다시 불러도 같은 토큰이 옵니다).
    if (this.token) await this.#upload();
    if (api === this.api) await this.plugin.register();
  }

  /** 로그아웃 전에: 이 세션의 등록을 서버에서 지웁니다. 서버에 닿지 않아도 세션이 끝나면 서버가 함께 지웁니다. */
  async stop() {
    const api = this.api;
    const pending = [...this.uploads];
    const was = this.registered || pending.length > 0;
    this.api = null;
    this.registered = false;
    this.offLocale?.();
    this.offLocale = null;
    if (api && was) {
      await Promise.allSettled(pending);
      try { await api('DELETE', '/api/me/push'); } catch { /* 세션이 끝나면 서버가 함께 지웁니다. */ }
    }
    if (this.enabled && !this.api) { this.permission = ''; this.#set('waiting'); }
  }
}

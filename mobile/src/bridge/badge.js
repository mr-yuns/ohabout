// 앱 아이콘 배지(iOS): 폰 알림에 실려 온 배지는 읽어도 그대로 남으므로, 서버가 센 안 읽은 수(GET /api/me/badge)로 다시 맞춥니다.
// - 로그인·다시 열기 뒤 start(), 앞에 올 때·방을 읽었을 때·다른 기기에서 읽었을 때·앱이 켜진 채 알림이 왔을 때 sync().
// - sync() 는 잇따라 불러도 delay 안에서는 한 번만 묻고, 묻는 중에 또 부르면 끝난 뒤 한 번 더 묻습니다.
// - 로그아웃·세션 끝·계정 전환 때 stop(): 배지를 0 으로(다음 계정은 start 로 다시 맞춤). 늦게 온 이전 계정의 답은 버립니다.
// - 방을 읽으면 그 방의 알림(thread-id room-<번호>)을, 서비스 봇의 화면을 보거나 그 봇의 확인에 모두 답하면 그 봇의 알림(svc-<번호>)을 알림 센터에서 지웁니다.
// 배지를 바꾸는 일은 네이티브 플러그인(ios/App/App/OhaboutBadgePlugin.swift)이 합니다. 웹·Android 에서는 아무것도 하지 않습니다
// (Android 의 아이콘 숫자는 알림 창에 남은 알림에서 나옴).

export const BADGE_PATH = '/api/me/badge';

export class BadgeSync {
  /**
   * @param {object} o
   * @param {{ setCount(o: {count: number}): Promise<unknown>, clearThread(o: {threadId: string}): Promise<unknown> }} [o.plugin]
   * @param {boolean} o.enabled 이 기기에서 배지를 맞출지(iOS 앱일 때만)
   * @param {number} [o.delay] 잇따른 요청을 모으는 시간(ms)
   */
  constructor({ plugin = null, enabled = false, delay = 800 } = {}) {
    this.plugin = plugin;
    this.enabled = !!plugin && !!enabled;
    this.delay = delay;
    this.api = null;
    this.timer = null;
    this.running = false;
    this.again = false;
    this.count = null; // 마지막으로 맞춘 수(모르면 null)
    this.writes = Promise.resolve();
  }

  /**
   * 로그인한 뒤: 이 계정의 요청 통로로 바로 한 번 맞춥니다.
   * @param {(method: string, path: string, body?: object) => Promise<object>} api
   */
  start(api) {
    this.api = api;
    this.sync();
  }

  /** 로그아웃·세션 끝·계정 전환: 기다리던 요청을 버리고 배지를 0 으로 둡니다. */
  async stop() {
    this.api = null;
    clearTimeout(this.timer);
    this.timer = null;
    await this.#set(0);
  }

  /** 서버의 수로 다시 맞춥니다(delay 안에 여러 번 불러도 한 번만 물음). */
  sync() {
    if (!this.enabled || !this.api || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.#run();
    }, this.delay);
  }

  async #run() {
    const api = this.api;
    if (!api) return;
    if (this.running) { this.again = true; return; }
    this.running = true;
    try {
      const out = await api('GET', BADGE_PATH);
      const n = Number(out?.n);
      if (api === this.api && Number.isSafeInteger(n) && n >= 0) await this.#set(n);
    } catch { /* 서버에 닿지 않으면 다음 기회에 맞춤 */ } finally {
      this.running = false;
      if (this.again) { this.again = false; this.sync(); }
    }
  }

  #set(count) {
    if (!this.enabled) return Promise.resolve();
    this.writes = this.writes.then(async () => {
      try {
        await this.plugin.setCount({ count });
        this.count = count;
      } catch { /* 배지 권한이 없으면 그대로 둠 */ }
    });
    return this.writes;
  }

  /** 그 방의 알림을 알림 센터에서 지웁니다(서버가 알림에 thread-id room-<번호> 를 실음). */
  clearRoom(roomId) { this.#clear('room', roomId); }

  /** 그 서비스 봇의 알림(확인 기다림·멈춘 일)을 알림 센터에서 지웁니다(thread-id svc-<번호>). */
  clearBot(botId) { this.#clear('svc', botId); }

  #clear(kind, of) {
    const id = Number(of);
    if (!this.enabled || !Number.isSafeInteger(id) || id <= 0) return;
    Promise.resolve().then(() => this.plugin.clearThread({ threadId: `${kind}-${id}` })).catch(() => {});
  }
}

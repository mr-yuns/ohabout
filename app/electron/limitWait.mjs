// 한도 뒤 자동 이어 가기(설계 agent-visibility 4장): 사용 한도로 멈춘 범위(홈 대화 key·채널 방 번호)를 풀리는 시각에 다시 시작합니다.
// Claude Code 터미널의 "Wait for a usage limit to reset"(interactive-mode, autoContinueAtUsageLimit)과 같은 원칙:
//   풀리면 마지막 말을 다시 보내지 않고 "멈춘 곳부터 이어서" 하라고 알림 · 승인은 평소처럼 물음 · 같은 한도 창에서 세 번 이어 했는데 또 걸리면 멈춤 ·
//   30분 넘게 잠든 사이(또는 앱이 꺼진 사이) 풀렸으면 바로 이어 가지 않고 확인을 받음 · 사람이 그사이 말을 보내면 기다림을 끝냄 ·
//   24시간 넘게 남은 재설정(주간 한도 등)은 저절로 기다리지 않고 [그 시각에 이어서 하기]만 · 풀릴 시각을 모르면 [다시 시도]만.
// Electron 을 부르지 않습니다(시계·타이머·저장·발사를 받음). 시험: test/limitWait.test.mjs
//
// 기다림 한 건(범위마다 하나, limit-waits.json 에 그대로 저장, 비밀값 없음):
//   { scope, platform, account, kind, resetAt(ms|null), state, n, hitAt, usedAt, sub?, cancelledAt?, title? }
//   state: scheduled(시각에 이어 감) · unknown(시각 모름) · offer(24시간 넘음·설정 꺼짐: 단추만) · confirm(자리를 비운 사이 풀림: 확인 받기)
//          · repeat(세 번 이어 했는데 또 걸림) · cancelled(사람이 취소, 그 창 동안 한 줄 안내) · running(이어 가는 차례가 도는 중)
// 같은 플랫폼·계정·종류의 한도는 한 창(windowKey)으로 묶어, 풀리면 마지막에 쓴 범위부터 하나씩 이어 갑니다(첫 범위가 첫 답을 받으면 다음 범위를 20초 뒤에).

export const CONFIRM_SLEEP_MS = 30 * 60e3; // 이보다 오래 잠든 사이 시각이 지났으면 확인을 받음
export const AUTO_MAX = 3; // 같은 창에서 자동으로 이어 가는 횟수
export const FAR_MS = 24 * 3600e3; // 이보다 멀면 저절로 기다리지 않음
export const RECHECK_MS = 15 * 60e3; // 아직 막혔으면(precheck false) 다시 볼 때까지 · 시각 모름일 때 조용히 확인하는 간격
export const STAGGER_MS = 20e3; // 한 창의 범위들을 차례로 이어 갈 때의 간격
export const TIMER_MAX = 3600e3; // 타이머는 최대 1시간씩 끊어 다시 계산(잠자기·시계 바뀜에 강하게)
export const RESET_SLACK_MS = 60e3;
export const UNKNOWN_MAX_MS = 6 * 3600e3; // 풀릴 시각도 확인할 길도 없는 기다림(일시적 429 등)은 이만큼 지나면 접음 // 풀리는 시각보다 이만큼 늦게 시작(서버 시계 차이)
const STATES = new Set(['scheduled', 'unknown', 'offer', 'confirm', 'repeat', 'cancelled', 'running']);

/** 이어 가기 말(AI 가 읽는 글). 기록에는 사람 말풍선이 아니라 안내 줄로 남깁니다. */
export { RESUME_PROMPT } from './askWords.mjs'; // 기록을 다시 읽을 때 내 말로 보이지 않게 같은 표에 둬요

/** fire 가 돌려주면 이어 가지 않은 것(기다림은 확인 받기로 남김) */
export const SKIPPED = 'skipped';

export const windowKey = (w) => `${w.platform || ''}|${w.account || ''}|${w.kind || ''}`;

/** 기다림을 화면·폰에 보낼 모양으로(순수). waitingOn: 같은 창의 다른 범위가 먼저 이어 가는 중 */
export function waitView(w, { waitingOn = false } = {}) {
  if (!w) return null;
  return { state: w.state, resetAt: w.resetAt || null, n: w.n || 0, kind: w.kind || '', platform: w.platform || '', ...(w.sub ? { sub: w.sub } : {}), ...(waitingOn ? { waitingOn: true } : {}), ...(w.resumedAt ? { resumedAt: w.resumedAt } : {}) };
}

export class LimitWaits {
  /**
   * @param {object} o
   * @param {() => number} [o.now]
   * @param {(fn, ms) => any} [o.setTimer] @param {(t) => void} [o.clearTimer]
   * @param {() => object[]} [o.load] 저장된 기다림 목록 @param {(list, gone?) => void} [o.save] gone(기다림) → 참이면 켤 때 읽지 못한 앞의 기다림에서도 빼요(그런 것이 없으면 적지 않아도 됨)
   * @param {() => boolean} [o.enabled] 설정 "한도가 풀리면 자동으로 이어서 하기"(기본 켬)
   * @param {() => string} [o.account] 지금 계정(바뀌면 다른 계정의 기다림은 잠듦)
   * @param {(scope, wait) => Promise<void>} o.fire 이어 가는 차례를 줄 세움(끝나면 풀림. 또 한도면 hit 이 다시 옴)
   * @param {(scope, view|null) => void} [o.emit] 화면·폰에 알림
   * @param {(wait) => Promise<boolean|null>} [o.precheck] 모델을 부르지 않는 확인(Codex ordinaryUsageAllowed): false 면 아직 막힘, null 이면 모름
   * @param {(scope, wait) => void} [o.notify] 이어 가기를 시작할 때 알림(macOS 알림)
   */
  constructor({ now = Date.now, setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (t) => clearTimeout(t), load = () => [], save = () => {}, enabled = () => true, account = () => '', fire, emit = () => {}, precheck = async () => null, notify = () => {}, log = () => {} } = {}) {
    Object.assign(this, { now, setTimer, clearTimer, loadFn: load, saveFn: save, enabled, account, fireFn: fire, emitFn: emit, precheck, notify, log });
    this.waits = new Map(); // scope → wait
    this.timer = null;
    this.suspendedAt = 0;
    this.firing = new Map(); // windowKey → 먼저 이어 가는 범위
    this.started = false;
  }

  /** 앱을 켤 때: 저장된 기다림을 읽습니다. 꺼진 사이 시각이 지났으면 확인을 받습니다(몰래 일하지 않게). */
  start() {
    let list = [];
    try { list = this.loadFn() || []; } catch { list = []; }
    const now = this.now();
    for (const raw of Array.isArray(list) ? list : []) {
      const w = clean(raw);
      if (!w) continue;
      if (w.state === 'running') w.state = 'confirm'; // 이어 가던 중에 앱이 꺼짐
      if (w.state === 'scheduled' && w.resetAt && w.resetAt + RESET_SLACK_MS <= now) w.state = 'confirm';
      if (w.state === 'cancelled' && (!w.resetAt || w.resetAt <= now)) continue; // 지난 창의 취소 안내는 버림
      this.waits.set(w.scope, w);
    }
    this.started = true;
    this.plan();
    for (const w of this.waits.values()) this.show(w.scope);
  }

  /** 범위가 지금 계정의 것인지(다른 계정의 기다림은 잠듦: 보이지도 돌지도 않음) */
  mine(w) { const me = this.account(); return !!me && (!w.account || w.account === me); } // 로그아웃 중에는 아무것도 보이지도 돌지도 않음

  list() { return [...this.waits.values()].filter((w) => this.mine(w)); }

  get(scope) { const w = this.waits.get(scope); return w && this.mine(w) ? w : null; }

  /** 화면·폰에 보낼 지금 기다림(없으면 null) */
  view(scope) {
    const w = this.get(scope);
    if (!w) return null;
    const first = this.firing.get(windowKey(w));
    return waitView(w, { waitingOn: w.state === 'scheduled' && first !== undefined && first !== scope });
  }

  /**
   * 그 범위의 차례가 한도로 실패함. signal: { platform, account?, kind?, resetAt?, sub?, title? }
   * 이어 가던 차례(running)가 또 걸리면 n+1, AUTO_MAX 에 닿으면 repeat.
   */
  hit(scope, signal = {}) {
    const now = this.now();
    const prev = this.waits.get(scope);
    const resetAt = Number(signal.resetAt) > now ? Math.round(Number(signal.resetAt)) : null;
    const w = { scope, platform: String(signal.platform || prev?.platform || ''), account: String(signal.account ?? this.account() ?? ''), kind: String(signal.kind || prev?.kind || ''), resetAt, n: prev?.n || 0, hitAt: now, usedAt: now, ...(signal.sub ? { sub: Math.min(99, Number(signal.sub) || 0) } : {}), ...(signal.title ? { title: String(signal.title).slice(0, 120) } : {}) };
    if (prev?.state === 'running') w.n = (prev.n || 0) + 1;
    // 사람이 이 창에서 취소했으면(같은 시각) 그대로 취소로 둠
    if (prev?.state === 'cancelled' && prev.resetAt && resetAt && Math.abs(prev.resetAt - resetAt) < 60e3) w.state = 'cancelled';
    else if (w.n >= AUTO_MAX) w.state = 'repeat';
    else if (!resetAt) w.state = 'unknown';
    else if (!this.enabled() || resetAt - now > FAR_MS) w.state = 'offer';
    else w.state = 'scheduled';
    this.waits.set(scope, w);
    // 같은 창에서 먼저 이어 가던 범위가 또 걸림: 그 창의 나머지는 새 시각으로 다시 기다림(보내지 않음)
    const key = windowKey(w);
    if (this.firing.get(key) === scope) {
      this.firing.delete(key);
      for (const o of this.list()) if (o.scope !== scope && windowKey(o) === key && o.state === 'scheduled' && resetAt) o.resetAt = resetAt;
    }
    this.log(`hit ${scope} ${w.state} n=${w.n}`);
    this.persist();
    this.plan();
    this.show(scope);
    return waitView(w);
  }

  /** 이어 가는 차례가 첫 답을 받음: 같은 창의 다음 범위를 STAGGER_MS 뒤에 */
  progressed(scope) {
    const w = this.waits.get(scope);
    if (!w || w.state !== 'running') return;
    const key = windowKey(w);
    if (this.firing.get(key) !== scope) return;
    this.firing.delete(key);
    const next = this.list().filter((o) => o.scope !== scope && windowKey(o) === key && o.state === 'scheduled' && o.resetAt && o.resetAt <= this.now() + STAGGER_MS);
    for (const o of next) o.resetAt = Math.max(o.resetAt, this.now() + STAGGER_MS - RESET_SLACK_MS);
    this.persist();
    this.plan();
    for (const o of next) this.show(o.scope);
  }

  /** 그 범위의 차례가 잘 끝남(이어 간 차례든 사람 요청이든): 기다림을 끝냅니다. */
  succeeded(scope) {
    const w = this.waits.get(scope);
    if (!w) return;
    if (w.state === 'running') this.progressed(scope);
    if (w.state !== 'offer') this.remove(scope); // 같은 범위의 차례가 잘 끝났으면 한도는 풀린 것(예약도 남기면 이어진 대화에 이어 가기 말이 또 들어감)
  }

  /** 사람이 그 범위에 말을 보냄: 기다림을 끝내고 그 말을 보냅니다(n 도 0). */
  supersede(scope) { this.unsave(scope); if (this.waits.has(scope)) { this.log(`supersede ${scope}`); this.remove(scope); } }

  /** 세션·되감기·범위 삭제로 이어 갈 곳이 바뀜 */
  drop(scope) { this.unsave(scope); if (this.waits.has(scope)) this.remove(scope); }

  /** 그 계정의 기다림을 모두 버림(계정 삭제, 이 Mac 에서 내 자료 지우기, 번호만 같은 다른 사람이 로그인). 아직 읽지 않았으면 먼저 읽어요 */
  forget(account) {
    if (!this.started) this.start();
    this.persist((w) => w.account === account);
    for (const w of [...this.waits.values()]) if (w.account === account) this.remove(w.scope);
    this.persist(); // 앞서 적지 못해 파일에만 남은 것까지(다시 지울 때)
  }

  /** [지금 취소]: 그 창 동안은 자동으로 이어 가지 않음(한 줄 안내만) */
  cancel(scope) {
    const w = this.get(scope);
    if (!w || this.busy(w)) return false; // 이어 가는 차례가 이미 돌면 기다림이 아니라 그 차례를 멈춰야 해요(화면의 멈춤 단추)
    if (!w.resetAt || w.state === 'confirm' || w.state === 'repeat' || w.state === 'unknown') { this.remove(scope); return true; }
    w.state = 'cancelled';
    w.cancelledAt = this.now();
    this.persist();
    this.plan();
    this.show(scope);
    return true;
  }

  /** [지금 다시 시도]·[이어서 하기]·[다시 시도]: 바로 이어 갑니다(n 은 0, 사람이 시킨 것). */
  async tryNow(scope) {
    const w = this.get(scope);
    if (!w || this.busy(w)) return false; // 자동으로 이미 발사됐거나(폰 카드가 아직 옛 상태) 두 화면에서 동시에 누름
    w.n = 0;
    return this.fire(scope, { manual: true });
  }

  /** [그 시각에 이어서 하기](offer): 멀어도 그 시각에 이어 가게 예약 */
  accept(scope) {
    const w = this.get(scope);
    if (!w || w.state !== 'offer' || !w.resetAt) return false;
    w.state = 'scheduled';
    w.accepted = true;
    this.persist();
    this.plan();
    this.show(scope);
    return true;
  }

  /** 계정이 바뀜(로그인·로그아웃): 그 계정의 것만 보이고 돕니다. */
  accountChanged() {
    this.firing.clear();
    this.plan();
    for (const w of this.waits.values()) this.emitFn(w.scope, this.mine(w) ? this.view(w.scope) : null);
  }

  /** 설정이 바뀜: 꺼지면 예약을 offer 로, 켜지면 offer(설정 때문에 둔 것)를 다시 예약 */
  settingsChanged() {
    const now = this.now();
    for (const w of this.list()) {
      if (!this.enabled() && w.state === 'scheduled' && !w.accepted) w.state = 'offer';
      else if (this.enabled() && w.state === 'offer' && w.resetAt && w.resetAt - now <= FAR_MS) w.state = 'scheduled';
      else continue;
      this.show(w.scope);
    }
    this.persist();
    this.plan();
  }

  /** 잠자기 시작(powerMonitor 'suspend') */
  suspend() { this.suspendedAt = this.now(); }

  /** 깨어남(powerMonitor 'resume'): 30분 넘게 잠든 사이 시각이 지났으면 확인을 받고, 아니면 다시 계획 */
  resume() {
    const now = this.now();
    const slept = this.suspendedAt ? now - this.suspendedAt : 0;
    const since = this.suspendedAt;
    this.suspendedAt = 0;
    if (slept > CONFIRM_SLEEP_MS) {
      for (const w of this.list()) {
        if (w.state === 'scheduled' && w.resetAt && w.resetAt + RESET_SLACK_MS <= now && w.resetAt >= since - RESET_SLACK_MS) { w.state = 'confirm'; this.show(w.scope); }
      }
      this.persist();
    }
    this.plan();
  }

  // ---------- 속

  /** 이어 가는 차례가 돌거나(running) 발사 직전 확인 중(firing)인지 */
  busy(w) { return w.state === 'running' || this.firing.get(windowKey(w)) === w.scope; }

  remove(scope) {
    const w = this.waits.get(scope);
    this.waits.delete(scope);
    if (w && this.firing.get(windowKey(w)) === scope) this.firing.delete(windowKey(w));
    this.persist();
    this.plan();
    this.emitFn(scope, null);
  }

  show(scope) { this.emitFn(scope, this.view(scope)); }

  /** 이 범위의 기다림을 켤 때 읽지 못한 앞의 것에서도 빼요(다른 계정의 것은 그대로) */
  unsave(scope) { const me = this.account(); this.persist((w) => w.scope === scope && (!w.account || w.account === me)); }

  persist(gone) {
    try { this.saveFn([...this.waits.values()].map((w) => ({ ...w })), gone); } catch (e) { this.log(`save failed ${e?.message || e}`); }
  }

  /** 다음에 볼 시각에 타이머 하나(최대 TIMER_MAX)를 겁니다. */
  plan() {
    if (this.timer) this.clearTimer(this.timer);
    this.timer = null;
    if (!this.started) return;
    const now = this.now();
    const due = [];
    for (const w of this.list()) {
      // 같은 창의 다른 범위가 먼저 이어 가는 중이면 그 범위가 첫 답을 받을 때(progressed)·끝날 때 다시 계획합니다(빈 타이머가 돌지 않게).
      if (w.state === 'scheduled' && w.resetAt && !this.firing.has(windowKey(w))) due.push(Math.max(w.resetAt + RESET_SLACK_MS, w.checkAt || 0));
      if (w.state === 'unknown') due.push((w.checkAt || w.hitAt + RECHECK_MS));
      if (w.state === 'cancelled' && w.resetAt) due.push(w.resetAt + RESET_SLACK_MS); // 창이 지나면 취소 안내를 지움
    }
    if (!due.length) return;
    const ms = Math.max(0, Math.min(...due) - now);
    this.timer = this.setTimer(() => { this.timer = null; this.tick(); }, Math.min(Math.max(ms, 250), TIMER_MAX)); // 250ms 아래로는 걸지 않음(같은 시각을 거듭 보지 않게)
    this.timer?.unref?.();
  }

  /** 시각이 된 기다림을 처리합니다(창마다 하나씩). */
  tick() {
    const now = this.now();
    if (this.suspendedAt) this.resume(); // 타이머가 울렸으면 깨어 있는 것(resume 을 놓쳐도 250ms 마다 헛돌지 않게)
    for (const w of this.list()) {
      if (w.state === 'cancelled' && w.resetAt && w.resetAt + RESET_SLACK_MS <= now) this.remove(w.scope);
    }
    // 시각 모름: 읽을 수 있는 한도 값이 있으면 조용히 확인해 풀렸으면 이어 감
    for (const w of this.list().filter((x) => x.state === 'unknown' && (x.checkAt || x.hitAt + RECHECK_MS) <= now)) {
      w.checkAt = now + RECHECK_MS;
      Promise.resolve(this.precheck(w)).then((ok) => {
        if (this.get(w.scope)?.state !== 'unknown') return;
        if (ok === true) { w.state = 'scheduled'; w.resetAt = this.now(); delete w.checkAt; this.plan(); this.show(w.scope); } else if (ok == null && this.now() - (w.hitAt || 0) >= UNKNOWN_MAX_MS) { this.log(`unknown expired ${w.scope}`); this.remove(w.scope); }
      }).catch(() => {});
    }
    const ready = this.list().filter((w) => w.state === 'scheduled' && w.resetAt && w.resetAt + RESET_SLACK_MS <= now && (w.checkAt || 0) <= now);
    const byWindow = new Map();
    for (const w of ready.sort((a, b) => (b.usedAt || 0) - (a.usedAt || 0))) {
      const key = windowKey(w);
      if (this.firing.has(key) || byWindow.has(key)) continue; // 창마다 하나씩
      byWindow.set(key, w);
    }
    for (const w of byWindow.values()) this.fire(w.scope, { manual: false }).catch(() => {});
    for (const w of ready) this.show(w.scope); // 기다리는 범위는 "다른 작업이 먼저 이어 가는 중"
    this.persist();
    this.plan();
  }

  /** 이어 가기 시작: 모델을 부르지 않는 확인 → 아직 막혔으면 15분 뒤 다시, 통과하면 이어 가는 차례를 줄 세움 */
  async fire(scope, { manual = false } = {}) {
    const w = this.get(scope);
    if (!w) return false;
    const key = windowKey(w);
    if (!manual) {
      this.firing.set(key, scope);
      let ok = null;
      try { ok = await this.precheck(w); } catch { ok = null; }
      if (this.get(scope) !== w || w.state !== 'scheduled') { if (this.firing.get(key) === scope) this.firing.delete(key); this.plan(); return false; }
      if (ok === false) {
        this.firing.delete(key);
        w.checkAt = this.now() + RECHECK_MS; // 풀리는 시각(화면에 보이는 값)은 그대로 두고 다시 볼 시각만 미룸
        this.persist();
        this.plan();
        this.show(scope);
        return false;
      }
    } else this.firing.set(key, scope);
    w.state = 'running';
    w.resumedAt = this.now();
    this.persist();
    this.show(scope);
    try { this.notify(scope, w); } catch {}
    let result;
    try {
      result = await this.fireFn(scope, { ...w });
    } catch (e) {
      this.log(`fire failed ${scope} ${e?.message || e}`);
    }
    const after = this.waits.get(scope);
    // 이어 갈 수 없었음(로그아웃·범위가 사라짐·에이전트 연결 끔): 기다림을 지우지 않고 돌아오면 확인을 받음
    if (result === SKIPPED && after === w && w.state === 'running') {
      if (this.firing.get(key) === scope) this.firing.delete(key);
      w.state = 'confirm';
      this.persist();
      this.plan();
      this.show(scope);
      return false;
    }
    // 이어 가는 차례가 끝남: 또 한도면 hit 이 이미 상태를 바꿨고, 아니면(성공·멈춤·다른 오류) 기다림을 끝냄
    if (after === w && w.state === 'running') this.succeeded(scope);
    return true;
  }
}

function clean(raw) {
  if (!raw || typeof raw !== 'object' || (typeof raw.scope !== 'string' && !Number.isSafeInteger(raw.scope))) return null;
  if (!STATES.has(raw.state)) return null;
  const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : null);
  return {
    scope: raw.scope, platform: String(raw.platform || '').slice(0, 40), account: String(raw.account || '').slice(0, 200), kind: String(raw.kind || '').slice(0, 40),
    resetAt: num(raw.resetAt), state: raw.state, n: Math.min(AUTO_MAX, Math.max(0, Number(raw.n) || 0)), hitAt: num(raw.hitAt) || 0, usedAt: num(raw.usedAt) || 0,
    ...(raw.sub ? { sub: Math.min(99, Number(raw.sub) || 0) } : {}), ...(raw.accepted ? { accepted: true } : {}), ...(raw.title ? { title: String(raw.title).slice(0, 120) } : {}),
  };
}

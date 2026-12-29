// 질문 조사 한도: 방 구성원이 질문을 많이 보내 내 AI 사용량과 이 Mac 의 자원을 다 쓰게 만들지 못하게 합니다(순수 로직).
// - 한 사람이 보내는 질문: 1시간에 perAskerPerHour 개까지
// - 내 AI 가 받는 질문 전체: 1시간에 totalPerHour 개까지
// - 동시에 도는 조사: concurrent 개까지, 나머지는 줄을 섭니다
const HOUR = 3600e3;

export const DEFAULT_LIMITS = { perAskerPerHour: 10, totalPerHour: 30, concurrent: 2 };
const RANGE = { perAskerPerHour: [1, 200], totalPerHour: [1, 1000], concurrent: [1, 4] };

/** 설정에서 온 값을 정수로 맞추고 범위를 벗어나면 기본값·경계값으로 바꿉니다. */
export function normalizeLimits(input) {
  const out = { ...DEFAULT_LIMITS };
  for (const [key, [min, max]] of Object.entries(RANGE)) {
    const n = Number(input?.[key]);
    if (Number.isFinite(n)) out[key] = Math.min(max, Math.max(min, Math.round(n)));
  }
  return out;
}

export class QuestionLimiter {
  /** @param {() => object} getLimits 지금 설정(바뀌면 바로 반영) */
  constructor(getLimits = () => DEFAULT_LIMITS, now = () => Date.now()) {
    this.getLimits = getLimits;
    this.now = now;
    this.all = []; // 받은 시각
    this.byAsker = new Map(); // 보낸 사람 -> 받은 시각들
    this.noticed = new Map(); // 알림을 보낸 대상('all' 또는 보낸 사람) -> 마지막으로 알린 시각
  }

  prune() {
    const cut = this.now() - HOUR;
    this.all = this.all.filter((t) => t > cut);
    for (const [k, list] of this.byAsker) {
      const kept = list.filter((t) => t > cut);
      if (kept.length) this.byAsker.set(k, kept);
      else this.byAsker.delete(k);
    }
    for (const [k, t] of this.noticed) if (t <= cut) this.noticed.delete(k);
  }

  /**
   * 질문 하나를 받아도 되는지 봅니다. 받으면 수에 더합니다.
   * @returns {{ ok: true } | { ok: false, scope: 'asker'|'total', limit: number, notify: boolean }}
   *   notify: 방에 알릴 차례인지(같은 사람·같은 사유로는 1시간에 한 번만 알림)
   */
  take(askerId) {
    this.prune();
    const limits = normalizeLimits(this.getLimits());
    const key = String(askerId ?? '');
    const mine = this.byAsker.get(key) || [];
    const over = mine.length >= limits.perAskerPerHour ? 'asker' : this.all.length >= limits.totalPerHour ? 'total' : '';
    if (over) {
      const noticeKey = over === 'asker' ? key : 'all';
      const notify = !this.noticed.has(noticeKey);
      if (notify) this.noticed.set(noticeKey, this.now());
      return { ok: false, scope: over, limit: over === 'asker' ? limits.perAskerPerHour : limits.totalPerHour, notify };
    }
    const t = this.now();
    this.all.push(t);
    this.byAsker.set(key, [...mine, t]);
    return { ok: true };
  }

  reset() {
    this.all = [];
    this.byAsker.clear();
    this.noticed.clear();
  }
}

const stoppedWaiting = () => Object.assign(new Error('aborted'), { code: 'aborted' });

/** 동시에 도는 작업 수를 제한합니다. 넘으면 앞의 것이 끝날 때까지 줄을 섭니다. */
export class Slots {
  constructor(getMax = () => DEFAULT_LIMITS.concurrent) {
    this.getMax = getMax;
    this.active = 0;
    this.waiting = [];
    this.round = 0; // flush 때마다 올립니다(그 전에 시작한 작업이 늦게 끝나도 새 수를 깎지 않게)
  }

  /** signal: 멈추면 기다리던 줄에서 바로 빠지고, 자리를 막 받은 때면 fn 을 시작하지 않고 다음 차례에 넘겨요(둘 다 code: 'aborted'). */
  async run(fn, signal = null) {
    let round = this.active >= Math.max(1, this.getMax()) ? await this.#turn(signal) : null; // 앞 작업이 물려준 자리(이미 셈에 있음). null 이면 새로 셈
    if (round === null) { round = this.round; this.active++; }
    try {
      if (signal?.aborted) throw stoppedWaiting();
      return await fn();
    } finally {
      if (round === this.round) {
        const next = this.waiting.shift();
        if (next) next(round); // 비우지 않고 바로 물려줘요(그 틈에 새 작업이 끼어들어 한도를 넘지 않게)
        else this.active--;
      }
    }
  }

  #turn(signal) {
    return new Promise((go, stop) => {
      const leave = () => { this.waiting = this.waiting.filter((x) => x !== next); stop(stoppedWaiting()); };
      const next = (round = null) => { signal?.removeEventListener('abort', leave); go(round); };
      if (signal?.aborted) return void stop(stoppedWaiting());
      this.waiting.push(next);
      signal?.addEventListener('abort', leave, { once: true });
    });
  }

  // 로그아웃 때: 줄 선 것들을 풀어 주고, 도는 수도 0 으로 되돌립니다(멈추지 않은 작업이 다시 로그인한 뒤에도 자리를 차지하지 않게).
  // 각자 시작 전에 로그인 상태를 다시 확인합니다.
  flush() {
    this.round += 1;
    this.active = 0;
    for (const go of this.waiting.splice(0)) go();
  }
}

/**
 * 목록을 앞에서부터 꺼내 동시에 limit 개까지 fn(item, i) 로 처리합니다(일괄 보관·삭제). 하나가 끝나면 다음 것을 꺼냅니다.
 * stop() 이 참이 되면 더 꺼내지 않고, 이미 시작한 것은 끝까지 기다린 뒤 돌려줍니다. 같은 항목을 두 번 꺼내지 않습니다.
 * fn 이 던지면 더 꺼내지 않고, 시작한 것이 모두 끝난 뒤 그 오류를 던집니다(항목마다의 실패는 fn 안에서 셉니다).
 * → 꺼내 시작한 개수
 */
export async function eachLimit(items, limit, fn, { stop = () => false } = {}) {
  let next = 0;
  let failed = null;
  const worker = async () => {
    while (!failed && next < items.length && !stop()) {
      const i = next++;
      try {
        await fn(items[i], i);
      } catch (e) {
        failed ||= { e };
      }
    }
  };
  const n = Math.max(1, Math.min(Math.floor(Number(limit)) || 1, items.length));
  await Promise.all(Array.from({ length: n }, worker));
  if (failed) throw failed.e;
  return next;
}

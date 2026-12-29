// 내 에이전트 세션의 폰 알림(서버 POST /api/me/agent-push).
// 홈 세션(에이전트 탭)의 차례가 끝나거나(끝남·실패·한도) 승인·질문·계획 확인을 기다리면, 이 Mac 이 서버에 알리고 서버가 내 폰으로 보내요.
//
// 지키는 것
//   · 알림에는 세션 키·플랫폼·세션 제목·상태만 실어요(세션 제목은 2026-12-20 소유자 결정, 서버가 한 줄 80자로 정리해 그 알림에만 써요).
//     답·명령·출력·경로는 서버로 보내지 않아요.
//   · 바로 보내지 않고 delayMs(5초) 뒤에 다시 봐요. 그사이 답을 읽었으면(이 Mac 화면에서 봤거나 폰이 그 세션을 보고 있음) 또는 승인에 답했으면 보내지 않아요.
//   · 이 Mac 의 창이 앞에 있으면(사람이 Mac 앱을 쓰는 중) 보내지 않아요. macOS 알림과 같은 기준이에요.
//   · 보낸 뒤 seenWindowMs(3분) 안에 읽거나 답하면 agent_seen 을 보내 서버가 미뤄 둔 알림(Mac 을 쓰는 중이라 2분 미룸)을 지워요.
//   · 서버 요청이 실패해도 작업에는 영향이 없어요(기록만).
// Electron 을 쓰지 않습니다(시험: test/agentPush.test.mjs). 실제 값은 main.mjs 가 넘기는 deps 가 줘요.

export const AGENT_PUSH_DELAY_MS = 5000;
export const AGENT_SEEN_WINDOW_MS = 3 * 60e3;

/** 홈 세션의 기록 줄 → 끝남 알림의 상태('done'·'failed'·'limit'), 알리지 않을 줄이면 ''. 사람이 멈춘 차례·흐름 작업·요약 줄은 알리지 않아요. */
export function doneState(entry) {
  if (!entry || typeof entry !== 'object' || entry.flowWork || entry.summary || entry.id == null) return '';
  if (entry.type === 'ai') return 'done';
  if (entry.type === 'error' && !entry.stopped) return entry.limit ? 'limit' : 'failed';
  return '';
}

/** 기다리는 요청 → 알림의 종류: 질문·입력 폼은 'question', 계획 확인은 'plan', 그 밖은 'approval' */
export function needOf(item) {
  if (item?.choice || item?.form) return 'question';
  if (item?.kind === 'plan' || item?.tool === 'ExitPlanMode') return 'plan';
  return 'approval';
}

export class AgentPush {
  /**
   * @param {object} d
   * @param {(body: object) => Promise<any>} d.send 서버로 보내기(POST /api/me/agent-push 의 본문)
   * @param {(scope: any) => boolean} d.isSolo 홈 세션 범위인지
   * @param {(key: string) => string} d.aiOf 세션 키 → 플랫폼 id
   * @param {(ai: string) => string} d.nameOf 플랫폼 표시 이름(Claude Code·Codex·Cursor …)
   * @param {(key: string) => string} [d.titleOf] 세션 제목(목록에 보이는 이름, 없으면 빈 값)
   * @param {() => boolean} d.focused 이 Mac 의 창이 앞에 있는지
   * @param {(key: string) => any} d.unreadOf 그 세션의 안 읽은 답 번호(읽었으면 없음)
   * @param {(id: number) => boolean} d.pending 그 승인 요청이 아직 답을 기다리는지
   * @param {(where: string, e: any) => void} [d.log]
   */
  constructor({ send, isSolo, aiOf, nameOf, titleOf = () => '', focused, unreadOf, pending, log = () => {}, delayMs = AGENT_PUSH_DELAY_MS, seenWindowMs = AGENT_SEEN_WINDOW_MS, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
    Object.assign(this, { sendRaw: send, isSolo, aiOf, nameOf, titleOf, focused, unreadOf, pending, log, delayMs, seenWindowMs, now, setTimer, clearTimer });
    this.timers = new Set();
    this.sent = new Map(); // 세션 키 → 마지막으로 알린 시각(agent_seen 을 보낼지 정함)
  }

  #later(fn) {
    const t = this.setTimer(() => { this.timers.delete(t); try { fn(); } catch (e) { this.log('agent push', e); } }, this.delayMs);
    t?.unref?.();
    this.timers.add(t);
  }

  #post(kind, key, extra) {
    const ai = String(this.aiOf(key) || '');
    if (!ai) return;
    this.sent.set(key, this.now());
    if (this.sent.size > 500) this.sent.delete(this.sent.keys().next().value);
    Promise.resolve().then(() => {
      const title = String(this.titleOf(key) || '').replace(/\s+/g, ' ').trim().slice(0, 80);
      return this.sendRaw({ kind, key, ai, name: String(this.nameOf(ai) || '').slice(0, 40), ...(title ? { title } : {}), ...extra });
    }).catch((e) => this.log('agent push', e));
  }

  /** 기록 줄이 생김(orchestrator 'log'): 홈 세션의 끝남·실패·한도면 잠시 뒤 아직 읽지 않았을 때 알려요. */
  done(key, entry) {
    if (!this.isSolo(key)) return;
    const state = doneState(entry);
    if (!state) return;
    this.#later(() => {
      if (this.focused()) return;
      if (state === 'done' && this.unreadOf(key) !== entry.id) return; // 이미 읽음(Mac 화면에서 봤거나 폰이 보는 중)
      this.#post('agent_done', key, { state });
    });
  }

  /** 되풀이(예약 작업)가 실패했거나 건너뜀(state 'failed'·'skipped'). 알릴 회차인지는 부르는 쪽이 정해요(soloRoutine.mjs routineTell). */
  routine(key, state) {
    if (!this.isSolo(key)) return;
    this.#later(() => { if (!this.focused()) this.#post('agent_done', key, { state }); });
  }

  /** 승인·질문·계획 확인 카드가 걸림: 잠시 뒤에도 답을 기다리면 알려요. 서비스 봇·남의 글 확인 카드는 빼요(채널 범위). */
  needs(item) {
    if (!item || !this.isSolo(item.roomId) || item.svcBot || item.kind === 'flowForeign') return;
    const key = item.roomId;
    this.#later(() => {
      if (this.focused() || !this.pending(item.id)) return;
      this.#post('agent_needs_you', key, { need: needOf(item) });
    });
  }

  /** 그 세션의 답을 읽었거나 기다림에 답함: 최근에 알렸으면 서버가 미뤄 둔 알림을 지우게 해요. */
  seen(key) {
    const at = this.sent.get(key);
    if (at === undefined) return;
    this.sent.delete(key);
    if (this.now() - at > this.seenWindowMs) return;
    Promise.resolve().then(() => this.sendRaw({ kind: 'agent_seen', key })).catch((e) => this.log('agent seen', e));
  }

  /** 로그아웃·계정 바꿈: 기다리던 확인을 모두 버려요. */
  clear() {
    for (const t of this.timers) this.clearTimer(t);
    this.timers.clear();
    this.sent.clear();
  }
}

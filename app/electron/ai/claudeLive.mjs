// 내 대화(Claude)의 세션을 요청마다 닫지 않고 열어 둡니다(#4, Claude Code 를 터미널에서 계속 켜 두고 쓰는 것과 같게).
//
// 왜: 예전에는 요청마다 query() 를 열고 result 가 오면 입력을 닫았습니다. 입력을 닫은 Claude Code 는 백그라운드 작업
// (run_in_background 명령·Monitor·백그라운드 보조 AI)이 끝날 때까지 프로세스를 붙들고, 그동안 ohabout 의 실행이 끝나지 않아
// "일하는 중"으로 남았습니다(새 말은 끝난 뒤 보내기로 밀림). 그 사이 [중지]를 누르면 프로세스째 끊겨 작업도 함께 죽었습니다.
// 근거: 가짜 Messages API 로 모델 호출 없이 실측, Claude Code 2.1.308·2.1.322 의 print 모드
// 정리 코드(입력이 닫히면 백그라운드 셸·보조 AI 를 기다리고, 마감 없는 작업은 10분 상한 뒤 끝냄).
//
// 이제: 범위(채널 방 번호·홈 세션 이름)마다 query 하나를 열어 두고 요청은 그 입력으로 넣습니다.
// - 백그라운드 작업이 남아 있으면 프로세스를 그대로 두고, 작업이 없고 idleMs 동안 쓰지 않으면 닫습니다.
// - 요청이 없는데 Claude Code 가 스스로 시작한 차례(백그라운드 작업이 끝났다는 알림에 답함)는 모아 두었다가 onUnprompted 로 알립니다.
//   부른 쪽이 줄을 세워 attach 로 받아 가거나, 그 전에 온 내 요청이 함께 받아 갑니다(같은 말풍선).
// - 백그라운드 작업 목록은 background_tasks_changed(전체 목록, 바꿔 끼움)로 들고(busy 판단), 화면에는 작업판(taskBoard.mjs: 상태·진행·최근 단계)을 onTasks 로 알립니다.
// Electron 과 SDK 를 직접 부르지 않습니다(query 를 만드는 start 를 받음). 시험: test/claudeLive.test.mjs
import * as appLog from '../appLog.mjs';
import { t } from '../../core/i18n/index.mjs';
import { ownError } from './ownError.mjs';
import { boardShape, boardView, markWaiting, taskBoard } from './taskBoard.mjs';

export const LIVE_IDLE_MS = 10 * 60e3; // 백그라운드 작업이 없고 이만큼 쓰지 않으면 닫음
// 열어 둔 세션(Claude Code 프로세스) 전체의 상한. 하나가 수백 MB 를 쓰고 MCP 서버도 따로 띄우므로, 범위를 많이 오가도 이 Mac 이
// 무거워지지 않게 둡니다. 넘치면 가장 오래 쉰 것부터 닫되, 일하는 중이거나 백그라운드 작업·받아 갈 차례가 있는 것은 닫지 않습니다.
export const LIVE_MAX_OPEN = 6;
// 작업판(taskBoard.mjs)의 진행만 바뀐 것(도구 수·요약·마지막 활동)은 이만큼 묶어 알립니다. 줄이 생기거나 상태가 바뀌면 곧바로.
export const BOARD_FLUSH_MS = 1000;

/** 요청을 흘려 넣는 입력: push 로 넣고 close 로 닫는 비동기 반복자. */
export function inputChannel() {
  const queue = [];
  let wake = null;
  let closed = false;
  async function* messages() {
    for (;;) {
      if (queue.length) { yield queue.shift(); continue; }
      if (closed) return;
      await new Promise((r) => { wake = r; });
      wake = null;
    }
  }
  return {
    messages: messages(),
    push(m) { if (closed) return false; queue.push(m); wake?.(); return true; },
    close() { closed = true; wake?.(); },
    get closed() { return closed; },
  };
}

/**
 * 한 요청(차례)이 끝났는지(steerInput 과 같은 판정, 입력은 닫지 않음): 보낸 말마다 uuid 를 달고 result 가 그 uuid 를 돌려주면 처리된 것으로 봅니다.
 * 돌려주지 않는 판이면 queued_turn_count(남은 보낸 말 수)로, 그것도 없으면 result 하나에 말 하나씩.
 */
export function turnTracker() {
  const pending = new Set();
  let echoes = false;
  return {
    add(id) { pending.add(id); },
    get size() { return pending.size; },
    /** → true 면 이 요청의 말을 모두 처리함 */
    onResult(msg = {}) {
      const echoed = Array.isArray(msg.user_message_uuids) ? msg.user_message_uuids : msg.user_message_uuid ? [msg.user_message_uuid] : [];
      const hit = echoed.filter((id) => pending.has(id));
      if (hit.length) echoes = true;
      if (echoes) for (const id of hit) pending.delete(id);
      else if (msg.queued_turn_count === 0) pending.clear();
      else if (msg.queued_turn_count === undefined) pending.delete(pending.values().next().value);
      return !pending.size && !(msg.queued_turn_count > 0);
    },
    /**
     * 이 요청의 차례가 아닌 result(스스로 시작한 차례)가 이 요청의 말을 접어 처리했다고 돌려줬는지: 돌려준 uuid 만 지우고, 남은 말이 없으면 true.
     * (Claude Code 는 도는 차례에 줄 선 말을 접어 넣고 그 차례의 result 에 그 uuid 를 돌려줌)
     */
    consume(msg = {}) {
      const echoed = Array.isArray(msg.user_message_uuids) ? msg.user_message_uuids : msg.user_message_uuid ? [msg.user_message_uuid] : [];
      let hit = false;
      for (const id of echoed) if (pending.delete(id)) hit = true;
      if (hit) echoes = true;
      return hit && !pending.size;
    },
  };
}

const TASK_KIND = { local_agent: 'agent', local_bash: 'shell', local_workflow: 'workflow', monitor_mcp: 'monitor', monitor_ws: 'monitor', remote_agent: 'agent' };
/**
 * background_tasks_changed 의 목록(바꿔 끼움) → 화면에 보일 작업 목록(순수 함수). 활동이 아닌 것(ambient)은 뺍니다.
 * prev: 지난 목록(처음 본 시각을 이어 씀), now: 지금 시각
 */
export function liveTasks(list, prev = [], now = Date.now()) {
  const seen = new Map((prev || []).map((t) => [t.id, t]));
  return (Array.isArray(list) ? list : []).filter((t) => t && typeof t.task_id === 'string' && t.task_id && !t.ambient).slice(0, 50).map((t) => ({
    id: t.task_id,
    kind: TASK_KIND[t.task_type] || 'other',
    title: String(t.description || t.subagent_type || '').replace(/\s+/g, ' ').trim().slice(0, 200),
    ...(t.subagent_type ? { agent: String(t.subagent_type).slice(0, 80) } : {}),
    startedAt: seen.get(t.task_id)?.startedAt || now,
  }));
}

// 차례의 내용이 아닌 메시지: 요청이 없을 때 와도 "스스로 시작한 차례"로 보지 않습니다.
const SIDE_SYSTEM = new Set(['background_tasks_changed', 'task_started', 'task_updated', 'task_notification', 'task_progress', 'session_state_changed', 'commands_changed', 'init']);
// 받을 곳이 없을 때 이 종류가 오면 Claude Code 가 스스로 차례를 시작한 것입니다(답·도구 결과·답 조각, 받아 가던 일이 그만둔 뒤 늦게 온 result). 그 밖의 종류는 알림이라 차례로 보지 않습니다.
const TURN_START = new Set(['assistant', 'user', 'stream_event', 'result']);
const sideMessage = (msg) => msg?.type === 'prompt_suggestion' || msg?.type === 'rate_limit_event' || (msg?.type === 'system' && SIDE_SYSTEM.has(msg.subtype));

class Host {
  constructor(pool, scope, { sig, sessionId, model, permissionMode, start }) {
    this.pool = pool;
    this.scope = scope;
    this.sig = sig;
    this.sessionId = sessionId || '';
    this.model = model || '';
    this.permissionMode = permissionMode || '';
    this.chan = inputChannel();
    this.ac = new AbortController();
    this.tasks = [];
    this.board = []; // 작업판(taskBoard.mjs): 백그라운드·앞에서 도는 보조 AI·명령의 상태와 최근 단계(끝난 것 일부 포함)
    this.boardTimer = null;
    this.limit = null; // 이 세션이 받은 한도 알림(rate_limit_event rejected): { resetAt(ms), kind, at }
    this.backgroundOwners = new Map(); // 도구 호출 번호 → 작업을 시작한 차례
    this.sink = null; // 지금 메시지를 받는 곳(요청 하나, 또는 스스로 시작한 차례를 받아 간 일)
    this.sinkOwnsU = false; // 받는 곳이 스스로 시작한 차례의 주인인지(아니면 그 차례를 함께 받아 감)
    this.buffer = []; // 받을 곳이 없을 때 온 차례의 메시지
    this.uOpen = false; // 스스로 시작한 차례가 아직 끝나지 않음(result 전)
    this.idleCtx = null; // 받을 곳이 없을 때(차례 사이) 승인·훅·입력 요청을 처리하는 것(claude.mjs 가 범위 단위 함수로 만듦)
    this.asking = 0; // 승인 카드·폼·선택을 기다리는 수(그동안은 조용함으로 끊지 않고 닫지도 않음)
    this.mayRun = false; // 받아 가던 일이 그만둔 뒤에도 다음 result·쉼까지 차례가 돌 수 있음
    this.pendingSig = ''; // 일하는 중이라 미룬 실행 옵션(다음에 쉴 때 다시 엶)
    this.closed = false;
    this.why = '';
    this.lastUsed = pool.now();
    this.idleTimer = null;
    this.q = start(this);
    this.loop = this.read();
  }

  async read() {
    let error = null;
    try {
      for await (const msg of this.q) this.dispatch(msg);
    } catch (e) {
      error = e;
    }
    this.end(error);
  }

  dispatch(msg) {
    const compact = msg?.type === 'system' && msg.subtype === 'compact_boundary';
    if (compact && (msg.parent_tool_use_id || (this.sessionId && this.sessionId !== msg.session_id))) return;
    if (!msg?.parent_tool_use_id && msg?.session_id && typeof msg.session_id === 'string') this.sessionId = msg.session_id;
    if (compact && !this.sink) this.pool.onIdleCompact(this.scope, this.sessionId);
    const board = taskBoard(this.board, msg, this.pool.now());
    if (board !== this.board) this.setBoard(board);
    if (msg?.type === 'rate_limit_event') this.noteLimit(msg.rate_limit_info);
    if (msg?.type === 'system' && msg.subtype === 'background_tasks_changed') this.setTasks(liveTasks(msg.tasks, this.tasks, this.pool.now()));
    else if (msg?.type === 'system' && msg.subtype === 'task_notification' && msg.task_id && this.tasks.some((t) => t.id === msg.task_id)) this.setTasks(this.tasks.filter((t) => t.id !== msg.task_id));
    const taskEvent = msg?.type === 'system' && ['task_started', 'task_progress', 'task_notification'].includes(msg.subtype);
    if (taskEvent && msg.subtype === 'task_started' && msg.tool_use_id && this.sink?.background && this.backgroundOwners.size < 50) {
      this.backgroundOwners.set(msg.tool_use_id, this.sink);
    }
    const toolUseId = taskEvent ? msg.tool_use_id : msg?.parent_tool_use_id;
    const background = this.backgroundOwners.get(toolUseId);
    if (background) {
      const completed = taskEvent && msg.subtype === 'task_notification';
      if (completed) this.backgroundOwners.delete(toolUseId);
      if (background !== this.sink) {
        try { background.background(msg, toolUseId, completed); } catch (e) { appLog.warn('claude', '백그라운드 작업의 결과를 기록하지 못했어요', e); } // hangul-ok: log line, not shown
        return;
      }
    }
    if (msg?.type === 'prompt_suggestion') { try { this.pool.onSuggestion(this.scope, String(msg.suggestion || '')); } catch {} return; }
    if ((msg?.type === 'result' && !msg.parent_tool_use_id) || (msg?.type === 'system' && msg.subtype === 'session_state_changed' && msg.state === 'idle')) { this.mayRun = false; this.armIdle(); }
    if (sideMessage(msg)) { if (this.sink) this.deliver(msg); return; }
    // 받을 곳이 없을 때 온 시스템 메시지(상태·훅·알림 등)·명령 진행 알림(command_lifecycle 등 새 종류 포함)과 백그라운드 보조 AI 의 메시지(parent_tool_use_id)만으로는
    // 차례를 시작했다고 보지 않습니다(result 가 오지 않아 끝나지 않는 차례로 남고 세션이 계속 "일하는 중"이 되지 않게). 메인 차례의 내용(답·도구 결과·답 조각)이 와야
    // 스스로 시작한 차례로 모읍니다. 이미 모으는 중이면 함께 모읍니다.
    if (!this.sink && !this.uOpen && (!TURN_START.has(msg?.type) || msg?.parent_tool_use_id)) return;
    if (!this.sink) {
      if (!this.uOpen) {
        this.uOpen = true;
        // 원인을 알 수 있게 내용 없이 종류만 남깁니다.
        appLog.info('claude', `스스로 시작한 차례로 봐요: 메시지 ${String(msg?.type || '?').slice(0, 40)}${msg?.subtype ? `/${String(msg.subtype).slice(0, 40)}` : ''}`); // hangul-ok: log line, not shown
        try { this.pool.onUnprompted(this.scope); } catch (e) { appLog.warn('claude', '스스로 시작한 차례를 알리지 못했어요', e); } // hangul-ok: log line, not shown
      }
      this.buffer.push(msg);
      if (msg?.type === 'result') this.uOpen = false;
      return;
    }
    this.deliver(msg);
  }

  deliver(msg) {
    const foreign = this.uOpen && !this.sinkOwnsU;
    const own = this.uOpen && this.sinkOwnsU;
    if (msg?.type === 'result' && this.uOpen) this.uOpen = false;
    try { this.sink?.handle(msg, { foreign, own }); } catch (e) { appLog.warn('claude', '열어 둔 세션의 메시지를 처리하지 못했어요', e); } // hangul-ok: log line, not shown
  }

  /** 하위 에이전트가 승인을 묻는 동안(on) 그 작업판 줄을 "승인 기다리는 중"으로 둡니다(SDK canUseTool 의 agentID·toolUseID). */
  waiting(who, on) {
    const board = markWaiting(this.board, who, on, this.pool.now());
    if (board !== this.board) this.setBoard(board);
  }

  /** 한도 알림(rate_limit_event): 막혔으면 풀리는 시각을 기억하고, 다시 허용되면 지웁니다. */
  noteLimit(info) {
    if (!info || typeof info !== 'object') return;
    if (info.status === 'rejected') {
      const at = Number(info.resetsAt) > 0 ? Math.round(Number(info.resetsAt) * 1000) : 0;
      this.limit = { resetAt: at || null, kind: String(info.rateLimitType || ''), at: this.pool.now() };
    } else if (info.status === 'allowed') this.limit = null;
  }

  /** 작업판을 바꿉니다: 줄이 생기거나 상태가 바뀌면 곧바로, 진행만 바뀌면 BOARD_FLUSH_MS 안에 한 번 알립니다. */
  setBoard(board) {
    const shape = boardShape(board) !== boardShape(this.board);
    this.board = board;
    if (shape) return this.flushBoard();
    if (this.boardTimer) return;
    this.boardTimer = setTimeout(() => this.flushBoard(), this.pool.boardMs);
    this.boardTimer.unref?.();
  }

  flushBoard() {
    clearTimeout(this.boardTimer);
    this.boardTimer = null;
    try { this.pool.onTasks(this.scope, boardView(this.board)); } catch {}
  }

  setTasks(list) {
    const before = JSON.stringify(this.tasks.map((t) => t.id));
    this.tasks = list;
    // 화면에 알리는 것은 작업판(setBoard)입니다. 이 목록은 "닫으면 잃는 백그라운드 작업이 있는지"(busy)와 다시 열 때 멈춘 수에만 씁니다.
    if (before !== JSON.stringify(list.map((t) => t.id))) appLog.info('claude', `백그라운드 작업 ${list.length}개`); // hangul-ok: log line, not shown
    this.armIdle();
  }

  /** 스스로 시작한 차례가 받아 갈 것으로 남아 있는지 */
  get pendingTurn() { return !this.sink && (this.buffer.length > 0 || this.uOpen); }

  /** 메시지를 받을 곳을 붙입니다. own: 스스로 시작한 차례를 받아 가는 일. 모아 둔 메시지를 먼저 넘깁니다. */
  attach(sink, { own = false } = {}) {
    if (this.closed) throw ownError(t('agents.live.closed'));
    if (this.sink) throw ownError(t('agents.live.busy'));
    this.sink = sink;
    this.sinkOwnsU = own;
    this.lastUsed = this.pool.now();
    clearTimeout(this.idleTimer);
    const buffered = this.buffer;
    this.buffer = [];
    for (let i = 0; i < buffered.length; i += 1) {
      try { sink.handle(buffered[i], { foreign: !own, own }); } catch (e) { appLog.warn('claude', '모아 둔 메시지를 처리하지 못했어요', e); } // hangul-ok: log line, not shown
      if (this.sink !== sink) { // 모아 둔 차례 하나로 끝남: 뒤에 모인 다음 차례는 다음 받는 곳이 받게 남김
        this.buffer = [...buffered.slice(i + 1), ...this.buffer];
        this.armIdle();
        return;
      }
    }
  }

  detach(sink) {
    if (this.sink !== sink) return;
    this.sink = null;
    this.sinkOwnsU = false;
    this.lastUsed = this.pool.now();
    this.armIdle();
  }

  /**
   * 승인·훅·입력 요청을 처리할 것: 지금 받는 곳이 있으면 그것, 없으면(차례 사이의 백그라운드 보조 AI 등) 범위 단위의 것(idleCtx).
   * 기다리지 않습니다(받을 곳이 붙기를 기다리면 그 도구 호출이 멈추고, 훅은 되돌리기 보관 없이 통과해 버림).
   */
  consumer() {
    if (this.sink?.ctx) return this.sink.ctx;
    return this.idleCtx;
  }

  /** 스스로 시작한 차례를 받던 일이 끝까지 받지 못하고 그만둠(조용해짐): 그 차례를 닫힌 것으로 보고 다음 내용은 새 차례로 모읍니다. */
  abandonTurn() {
    this.uOpen = false;
    this.mayRun = true; // 차례가 아직 돌 수 있음(다음 result·쉼까지 닫지 않음)
    this.armIdle();
  }

  /** 승인 카드·폼·선택을 기다리는 동안 붙듭니다(그동안 조용함으로 끊지 않고 닫지 않음). */
  async hold(promise) {
    this.asking += 1;
    clearTimeout(this.idleTimer);
    try { return await promise; } finally { this.asking -= 1; this.armIdle(); }
  }

  /** 일하는 중이거나 백그라운드 작업·받아 갈 차례·묻는 중·돌 수 있는 차례가 있어 닫으면 잃는 것이 있는지 */
  get busy() { return !this.closed && (!!this.sink || this.tasks.length > 0 || this.buffer.length > 0 || this.uOpen || this.asking > 0 || this.mayRun); }

  push(message) {
    this.lastUsed = this.pool.now();
    return this.chan.push(message);
  }

  armIdle() {
    clearTimeout(this.idleTimer);
    this.idleTimer = null;
    if (this.closed || this.busy || !(this.pool.idleMs > 0)) return;
    this.idleTimer = setTimeout(() => this.pool.close(this.scope, 'idle', this), this.pool.idleMs);
    this.idleTimer.unref?.();
  }

  close(why = 'close') {
    if (this.closed) return;
    this.why = why;
    this.closed = true;
    clearTimeout(this.idleTimer);
    this.chan.close();
    try { this.q?.close?.(); } catch {}
    this.ac.abort(why);
  }

  end(error) {
    const was = this.closed;
    this.closed = true;
    clearTimeout(this.idleTimer);
    this.chan.close();
    if (!this.ac.signal.aborted) this.ac.abort('ended');
    if (this.pool.hosts.get(this.scope) === this) this.pool.hosts.delete(this.scope);
    clearTimeout(this.boardTimer);
    this.boardTimer = null;
    if (this.tasks.length || this.board.length) { this.tasks = []; this.board = []; try { this.pool.onTasks(this.scope, []); } catch {} }
    const err = error || new Error(was ? t('agents.live.closing') : t('agents.live.ended'));
    if (this.why) err.closedBy = this.why;
    const sink = this.sink;
    this.sink = null;
    this.buffer = [];
    this.backgroundOwners.clear();
    this.uOpen = false;
    try { sink?.fail(err); } catch {}
    try { this.pool.onClosed(this.scope, this.why || (error ? 'error' : 'ended')); } catch {}
  }
}

export class ClaudeLive {
  // idle(scope): 받을 곳이 없을 때 쓸 범위 단위의 승인·되돌리기 보관·입력 폼 함수({ askApproval, onEdit, onElicit, roomAllowed }), 없으면 묻지 않고 거절
  constructor({ idleMs = LIVE_IDLE_MS, maxOpen = LIVE_MAX_OPEN, idle = null, onTasks = () => {}, onUnprompted = () => {}, onIdleCompact = () => {}, onSuggestion = () => {}, onClosed = () => {}, now = Date.now, boardMs = BOARD_FLUSH_MS } = {}) {
    this.idleMs = idleMs;
    this.boardMs = boardMs;
    this.maxOpen = maxOpen;
    this.idle = idle;
    this.onTasks = onTasks;
    this.onUnprompted = onUnprompted;
    this.onIdleCompact = onIdleCompact;
    this.onSuggestion = onSuggestion;
    this.onClosed = onClosed;
    this.now = now;
    this.hosts = new Map(); // 범위 → Host
  }

  get(scope) {
    const h = this.hosts.get(scope);
    return h && !h.closed ? h : null;
  }

  /**
   * 그 범위의 열린 세션을 쓰거나 새로 엽니다. → { host, restarted: 다시 열며 멈춘 백그라운드 작업 수 }
   * - 이어 갈 세션이 다르면(새 세션·되감기·다른 세션) 닫고 새로 엽니다.
   * - 실행 옵션(sig: 모델·승인 방식을 뺀 모양)이 다르면 닫고 새로 엽니다. 모델·승인 방식만 다르면 열린 채로 바꿉니다(setModel·setPermissionMode).
   */
  async ensure(scope, { sig, sessionId = '', model = '', permissionMode = '', start }) {
    let h = this.get(scope);
    let restarted = 0;
    let deferred = false;
    if (h && h.sink) throw Object.assign(ownError(t('agents.live.busy')), { code: 'live_busy' });
    const sameSession = h && (sessionId ? h.sessionId === sessionId : !h.sessionId);
    if (h && sameSession && h.sig !== sig && h.busy) {
      // 실행 옵션만 바뀌었는데 백그라운드 작업·받아 갈 차례가 있으면 지금 닫지 않고(그것을 잃지 않게) 쉴 때 다시 엽니다.
      h.pendingSig = sig;
      deferred = true;
    } else if (h && (!sameSession || h.sig !== sig)) {
      restarted = h.tasks.length;
      this.close(scope, sameSession ? 'options' : 'session', h);
      h = null;
    }
    if (h && (h.model !== model || h.permissionMode !== permissionMode)) {
      try {
        if (h.model !== model) await h.q.setModel?.(model || undefined);
        if (h.permissionMode !== permissionMode && permissionMode) await h.q.setPermissionMode?.(permissionMode);
        h.model = model;
        h.permissionMode = permissionMode;
      } catch (e) {
        appLog.warn('claude', '열어 둔 세션의 모델·승인 방식을 바꾸지 못해 다시 열어요', e); // hangul-ok: log line, not shown
        restarted = h.tasks.length;
        this.close(scope, 'options', h);
        h = null;
      }
    }
    if (!h) {
      h = new Host(this, scope, { sig, sessionId, model, permissionMode, start });
      this.hosts.set(scope, h);
      this.trim(scope);
    }
    return { host: h, restarted, deferred };
  }

  // 열린 세션 전체가 maxOpen 을 넘으면 가장 오래 쉰 것부터 닫습니다. 일하는 중·백그라운드 작업·받아 갈 차례가 있는 것은 닫지 않습니다(그때는 넘친 채로 둠).
  trim(keep) {
    const open = [...this.hosts.values()].filter((h) => !h.closed);
    const spare = open.filter((h) => h.scope !== keep && !h.busy).sort((a, b) => a.lastUsed - b.lastUsed);
    let n = open.length;
    while (n > this.maxOpen && spare.length) { this.close(spare.shift().scope, 'trim'); n -= 1; }
  }

  close(scope, why = 'close', only = null) {
    const h = this.hosts.get(scope);
    if (!h || (only && h !== only)) return false;
    this.hosts.delete(scope);
    h.close(why);
    return true;
  }

  closeAll(why = 'close') {
    for (const scope of [...this.hosts.keys()]) this.close(scope, why);
  }

  /** 그 범위의 세션을 닫으면 잃는 것이 있는지(일하는 중·백그라운드 작업·받아 갈 차례) */
  busy(scope) {
    return !!this.get(scope)?.busy;
  }

  /** 그 세션 번호를 열어 둔 범위의 세션이 닫으면 잃는 것이 있는지 */
  busySession(sessionId) {
    const scope = this.holder(sessionId);
    return scope !== undefined && this.busy(scope);
  }

  /** 닫으면 잃는 것이 있는 범위들(일하는 중·백그라운드 작업·받아 갈 차례). 홈 목록이 이 범위의 세션을 "일하는 중"으로 보입니다. */
  busyScopes() {
    return [...this.hosts].filter(([, h]) => h.busy).map(([scope]) => scope);
  }

  /**
   * 그 세션 번호를 열어 둔 범위들(또는 scope 범위)을 닫고, 닫은 것이 모두 끝날 때(Claude Code 의 출력이 닫혀 읽기가 끝남)를 알리는 약속을 돌려줍니다.
   * 정리(삭제)할 때 끝나기 전에 세션 파일을 지우면, 끝나던 프로세스가 마지막 줄을 다시 써서 파일이 되살아날 수 있습니다.
   */
  closeAndWait({ sessionId = '', scope } = {}, why = 'manage') {
    const ends = [];
    for (const [s, h] of [...this.hosts]) {
      if (!((sessionId && h.sessionId === sessionId) || (scope !== undefined && s === scope))) continue;
      ends.push(h.loop);
      this.close(s, why, h);
    }
    return Promise.all(ends).then(() => ends.length);
  }

  /** 그 세션 번호를 열어 둔 범위들을 닫습니다(홈에서 보관·삭제할 때). */
  closeSession(sessionId, why = 'manage') {
    let n = 0;
    for (const [scope, h] of [...this.hosts]) if (sessionId && h.sessionId === sessionId && this.close(scope, why, h)) n += 1;
    return n;
  }

  /** 그 세션을 열어 둔 범위(없으면 undefined) */
  holder(sessionId) {
    for (const [scope, h] of this.hosts) if (!h.closed && sessionId && h.sessionId === sessionId) return scope;
    return undefined;
  }

  tasks(scope) {
    return (this.get(scope)?.tasks || []).map((t) => ({ ...t }));
  }

  /** 그 범위의 작업판(화면에 보내는 모양) */
  board(scope) {
    return boardView(this.get(scope)?.board || []);
  }

  /** 그 범위의 세션이 받은 마지막 한도 알림({ resetAt, kind, at }) 또는 null */
  limitOf(scope) {
    const l = this.get(scope)?.limit;
    return l ? { ...l } : null;
  }
}

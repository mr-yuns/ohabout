// 앞 차례가 끝난 뒤에도 도는 Codex 보조 에이전트(S2A-26·27)를 범위(방·홈 대화)마다 들고 있어요. Claude 의 열어 둔 세션(claudeLive.mjs)과 같은 물음에 같은 이름으로 답해요
// (board·tasks·busy·holder·close …): 작업판의 줄 모양도 같아서(taskBoard.mjs) 화면·폰은 플랫폼을 가르지 않아요.
// 알림을 듣고 멈추는 것은 그 차례를 돌린 실행부(codex.mjs keepLate)가 하고, 여기서는 줄과 그 뒤에 물을 곳만 맡아요.
import { STEPS_MAX, trimBoard } from './taskBoard.mjs';
import { toolStep } from './toolSteps.mjs';
import { widerThan } from './codexOrigin.mjs';
import * as appLog from '../appLog.mjs';

const STATE = { completed: 'done', failed: 'failed', stopped: 'stopped' };
const LIVE = new Set(['running', 'waiting']);
const one = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
/** Codex 의 에이전트 자리("/root/writer")는 이름만 */
export const agentTitle = (target, label = '') => one(/^\/[\w./-]+$/.test(String(target || '')) ? String(target).split('/').filter(Boolean).pop() : target, 200) || one(label, 200);

/** 진행 조각 하나 → 그 보조 에이전트가 한 단계(작업판의 steps). 글 등은 null */
function stepOf(part) {
  if (part.kind === 'tool') return { id: part.id, label: one(part.label, 60), target: one(part.target, 120), group: part.group, status: part.status };
  if (part.kind !== 'diff') return null;
  const [label, target, group] = toolStep('Edit', { file_path: part.file });
  return { id: part.id, label, target, group, status: part.status };
}

export class CodexLate {
  /** onTasks(scope): 줄이 바뀜 · onDone(scope, row, text): 하나가 잘 끝남(text: 그 에이전트의 마지막 글) · delay: 단계·글처럼 잦은 소식을 묶는 시간 */
  constructor({ onTasks = () => {}, onDone = () => {}, now = Date.now, delay = 400 } = {}) {
    Object.assign(this, { onTasks, onDone, now, delay });
    this.asks = new Map(); // 범위 → 차례와 따로 떠 있는 질문들의 닫는 신호(Codex 의 답을 기다리지 않는 질문, codexAsk.mjs)
    this.answering = false;
    this.scopes = new Map(); // 범위 → { rows: [줄], runs: Set(차례 하나가 남긴 것), timer }
  }

  /**
   * 차례 하나가 남긴 보조 에이전트들을 맡아요(실행부가 부름).
   * run: { threadId, agents: [{ id: 자식 대화, toolUseId: 대화의 줄, title, startedAt, from: 나온 차례(codexOrigin.mjs) }], own: 내 Codex 설정, stop(id, why), close() → 멈추기를 마친 약속(못 멈춘 것은 그 전에 다시 맡김) }
   * idle(): 지금 이 범위의 사람에게 물을 곳(orchestrator.liveIdle), 물을 수 없으면 null · onParts(parts): 그 답 줄에 붙일 조각
   */
  hold(scope, run, { idle = () => null, onParts = null } = {}) {
    let s = this.scopes.get(scope);
    if (!s) this.scopes.set(scope, s = { rows: [], runs: new Set(), timer: null });
    const at = this.now();
    s.runs.add(run);
    const ids = new Set(run.agents.map((a) => a.id));
    s.rows = [...s.rows.filter((x) => !ids.has(x.id)), ...run.agents.map((a) => ({ id: a.id, kind: 'agent', title: a.title, state: 'running', startedAt: a.startedAt || at, lastAt: at, toolUseId: a.toolUseId, thread: a.id, steps: [] }))];
    this.tell(scope, true);
    const texts = new Map(); // 대화의 줄 → 마지막 글
    const mine = () => this.scopes.get(scope) === s && s.runs.has(run);
    const patch = (id, make, now = false) => {
      const i = s.rows.findIndex((x) => x.id === id);
      if (!mine() || i < 0) return null;
      s.rows = s.rows.with(i, { ...s.rows[i], lastAt: this.now(), ...make(s.rows[i]) });
      this.tell(scope, now);
      return s.rows.find((x) => x.id === id);
    };
    const asked = (name) => (...args) => idle()?.[name]?.(...args);
    return {
      ports: {
        askApproval: (req) => idle()?.askApproval(req) ?? 'deny',
        askUser: (questions, signal) => idle()?.askUser?.(questions, signal) ?? null,
        onElicit: idle()?.onElicit ? (req, opts) => idle()?.onElicit?.(req, opts) ?? { action: 'cancel' } : null,
        onEdit: asked('onEdit'), onEditDone: asked('onEditDone'),
        onPart: (part) => {
          onParts?.([part]);
          const row = s.rows.find((x) => x.toolUseId === part.parent);
          if (!row) return;
          if (part.kind === 'text') { texts.set(part.parent, part.text); return void patch(row.id, () => ({})); }
          const step = stepOf(part);
          if (step) patch(row.id, (x) => ({ steps: (x.steps.some((y) => y.id === step.id) ? x.steps.map((y) => (y.id === step.id ? step : y)) : [...x.steps, step]).slice(-STEPS_MAX), lastTool: step.label }));
        },
      },
      /** 승인·질문의 답을 기다리는 동안 */
      waiting: (id, on) => patch(id, (x) => (LIVE.has(x.state) ? { state: on ? 'waiting' : 'running' } : {}), true),
      /** 자식의 상태가 바뀜(running·completed·failed·stopped). why: 앱이 멈춘 까닭 */
      state: (id, state, why = '') => {
        const next = STATE[state] || 'running';
        const text = String(texts.get(s.rows.find((x) => x.id === id)?.toolUseId) || '').trim();
        const { endedAt: _e, result: _r, error: _w, ...row } = s.rows.find((x) => x.id === id) || {};
        if (next === 'running') { if (row.id) s.rows = s.rows.map((x) => (x.id === id ? row : x)); return void patch(id, () => ({ state: next }), true); }
        const ended = patch(id, (x) => ({ state: next, endedAt: this.now(), ...(text ? { result: one(text, 300) } : {}), ...(why ? { error: why } : {}), steps: x.steps.map((y) => (y.status === 'running' ? { ...y, status: next === 'done' ? 'done' : 'stopped' } : y)) }), true);
        if (ended && next === 'done') { try { this.onDone(scope, ended, text); } catch (e) { appLog.warn('codex', '보조 에이전트의 결과를 남기지 못했어요', e); } } // hangul-ok: log line, not shown
      },
      /** 새 차례가 그 자식에게 일을 더 맡겨 데려감: 여기서는 줄을 뺌 */
      gone: (id) => { if (mine()) { s.rows = s.rows.filter((x) => x.id !== id); this.tell(scope, true); } },
      over: () => { s.runs.delete(run); },
    };
  }

  /** 그 범위에 질문 카드 하나를 띄움 → { signal: 닫는 신호, over() } */
  asking(scope) {
    const one = new AbortController(), all = this.asks.get(scope) || new Set();
    this.asks.set(scope, all.add(one));
    return { signal: one.signal, over: () => { all.delete(one); if (!all.size && this.asks.get(scope) === all) this.asks.delete(scope); } };
  }
  /** 떠 있는 질문들을 답 없이 닫음(사람이 카드 대신 말을 보냄·그 대화를 떠남) */
  dropAsks(scope) {
    if (this.answering) return;
    for (const one of [...(this.asks.get(scope) || [])]) one.abort();
  }
  /** 카드의 답을 보냄: 그 말 때문에 다른 질문이 닫히지 않게 */
  answer(send) {
    this.answering = true;
    try { return send(); } finally { this.answering = false; }
  }

  tell(scope, now = false) {
    const s = this.scopes.get(scope);
    if (!s) return;
    const go = () => { clearTimeout(s.timer); s.timer = null; s.rows = trimBoard(s.rows); this.onTasks(scope); };
    if (now) go();
    else if (!s.timer) { s.timer = setTimeout(go, this.delay); s.timer.unref?.(); }
  }

  board(scope) { return this.scopes.get(scope)?.rows || []; }
  tasks(scope) { return this.board(scope).filter((x) => LIVE.has(x.state)); }
  busy(scope) { return this.tasks(scope).length > 0; }
  busyScopes() { return [...this.scopes.keys()].filter((scope) => this.busy(scope)); }
  /** 그 세션(부모 대화)에서 도는 것이 있는 범위. 다 끝났으면 undefined(다른 곳이 그 세션을 써도 됨) */
  holder(threadId) { return this.busyScopes().find((scope) => [...this.scopes.get(scope).runs].some((run) => run.threadId === threadId)); }
  holdsWork(threadId) { return this.holder(threadId) !== undefined; }
  busySession(threadId) { return this.holdsWork(threadId); }

  /** 그 방식(pick(run) → { access, plan, auto }, run: 그것이 나온 차례 + own 내 Codex 설정)보다 넓게 도는 것의 번호 */
  wider(scope, pick) {
    const live = new Set(this.tasks(scope).map((x) => x.id));
    return [...(this.scopes.get(scope)?.runs || [])].flatMap((run) => run.agents.filter((a) => live.has(a.id) && a.from && widerThan(a.from, pick({ ...a.from, own: run.own || {} }))).map((a) => a.id));
  }

  /** 하나만 멈춤 → 맡고 있던 것인지. why: 앱이 멈추면 줄에 남길 까닭 */
  async stop(scope, id, why = '') {
    const run = [...(this.scopes.get(scope)?.runs || [])].find((r) => r.agents.some((a) => a.id === id));
    if (!run || !this.tasks(scope).some((x) => x.id === id)) return false;
    await run.stop(id, why);
    return true;
  }

  /** 그 범위의 것을 모두 멈추고 줄을 비움 → 실제로 멈출 때까지의 약속. 끝내 못 멈춘 것은 줄이 다시 생겨요(busy 로 앎) */
  close(scope) {
    this.dropAsks(scope);
    const s = this.scopes.get(scope);
    if (!s) return Promise.resolve();
    const ends = [...s.runs].map((run) => run.close()); // 줄과 기록을 멈춤으로 닫은 뒤에 비워요
    clearTimeout(s.timer);
    this.scopes.delete(scope);
    this.onTasks(scope);
    return Promise.allSettled(ends).then(() => {});
  }
  closeAll() { return Promise.all([...new Set([...this.scopes.keys(), ...this.asks.keys()])].map(async (scope) => { try { return await this.close(scope); } catch (e) { appLog.warn('codex', '한 곳의 보조 에이전트를 멈추지 못했어요', e); return undefined; } })); } // hangul-ok: log line, not shown
  closeAndWait({ scope, sessionId }) {
    const at = scope ?? this.holder(sessionId);
    return at === undefined ? Promise.resolve() : this.close(at);
  }
}

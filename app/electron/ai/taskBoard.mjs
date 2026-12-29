// 백그라운드 작업판(설계 agent-visibility 3.3): 열어 둔 Claude 세션이 알려 주는 작업 알림을 화면에 그릴 칸 목록으로 모읍니다(순수 함수).
//
// 근거: @anthropic-ai/claude-agent-sdk 0.3.336 sdk.d.ts
//   task_started(task_id, tool_use_id, description, subagent_type, is_backgrounded, parent_task_id, task_type, workflow_name, ambient)
//   task_progress(usage.total_tokens·tool_uses·duration_ms, last_tool_name, summary) · task_updated(patch.status pending·running·paused·
//   completed·failed·killed, error, end_time, is_backgrounded, description) · task_notification(status completed·failed·stopped, summary,
//   output_file, usage) · background_tasks_changed(전체 목록, 바꿔 끼움) · tool_progress(parent_tool_use_id, task_id, heartbeat, subagent_retry)
//   · 하위 에이전트 안의 assistant/user 메시지(parent_tool_use_id = 그 에이전트를 부른 도구 호출 번호, assistant.error 'rate_limit' 등)
//
// 칸 모양(모든 플랫폼 같음, app/src/lib/aiTasks.js 가 그림):
//   { id, kind: agent|shell|monitor|workflow|terminal|other, title, agent?, parent?, state: running|waiting|paused|limit|failed|stopped|done,
//     fg?(앞에서 도는 보조 AI: 차례 안의 Agent 줄이 이미 보임), startedAt, endedAt?, lastAt, tools?, tokens?, lastTool?, summary?, error?,
//     retry?: { n, max }, output?, toolUseId?, steps: [{ id, label, target, group, status }] (최근 STEPS_MAX 개) }
// 시각(startedAt·endedAt·lastAt)은 이 Mac 의 시계(ms). 화면은 경과·"8초 전"을 자기 시계로 셉니다.
import { toolStep } from './toolSteps.mjs';

export const STEPS_MAX = 20; // 작업 하나에 남기는 최근 단계 수
export const BOARD_ENDED_MAX = 20; // 끝난 작업을 남기는 수(실패·멈춤·한도 포함, 새것부터)
export const BOARD_MAX = 60;
const TASK_KIND = { local_agent: 'agent', remote_agent: 'agent', local_bash: 'shell', local_workflow: 'workflow', monitor_mcp: 'monitor', monitor_ws: 'monitor', mcp_task: 'other' };
const UPDATED = { pending: 'running', running: 'running', paused: 'paused', completed: 'done', failed: 'failed', killed: 'stopped' };
const NOTIFIED = { completed: 'done', failed: 'failed', stopped: 'stopped' };
export const ENDED = new Set(['done', 'failed', 'stopped', 'limit']);
// 한도로 끝난 하위 작업의 글(공급자 원문): "rate_limit", "You've hit your … limit", "usage limit reached" 등
export const LIMIT_TEXT = /rate.?limit|usage limit|hit your [a-z0-9' -]{0,200}limit|limit reached|\b429\b/i;
const one = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function base(id, now) {
  return { id, kind: 'other', title: '', state: 'running', startedAt: now, lastAt: now, steps: [] };
}

function put(board, task) {
  const i = board.findIndex((x) => x.id === task.id);
  if (i < 0) return [...board, task];
  const next = board.slice();
  next[i] = task;
  return next;
}

/** 끝난 것은 새것부터 BOARD_ENDED_MAX 개만, 전체는 BOARD_MAX 개까지 남깁니다(도는 것은 늘 남김). */
export function trimBoard(board) {
  const ended = board.filter((x) => ENDED.has(x.state)).sort((a, b) => (b.endedAt || 0) - (a.endedAt || 0));
  const drop = new Set(ended.slice(BOARD_ENDED_MAX).map((x) => x.id));
  const kept = drop.size ? board.filter((x) => !drop.has(x.id)) : board;
  return kept.length > BOARD_MAX ? kept.slice(kept.length - BOARD_MAX) : kept;
}

function end(task, state, now, extra = {}) {
  if (ENDED.has(task.state) && task.state !== 'done' && state === 'done') return task; // 실패·한도 뒤에 늦게 온 끝남 알림이 덮지 않게
  return { ...task, ...extra, state, endedAt: task.endedAt || now, lastAt: now, steps: task.steps.map((s) => (s.status === 'running' ? { ...s, status: state === 'done' ? 'done' : 'stopped' } : s)) };
}

const usageOf = (u) => (u && typeof u === 'object' ? {
  ...(Number(u.tool_uses) > 0 ? { tools: Math.round(Number(u.tool_uses)) } : {}),
  ...(Number(u.total_tokens) > 0 ? { tokens: Math.round(Number(u.total_tokens)) } : {}),
} : {});

/** 도구 호출 번호(하위 에이전트를 부른 Agent 호출)로 작업을 찾습니다. */
const byToolUse = (board, toolUseId) => (toolUseId ? board.find((x) => x.toolUseId === toolUseId) : undefined);

function stepUpdate(task, msg) {
  const content = Array.isArray(msg.message?.content) ? msg.message.content : [];
  let steps = task.steps;
  if (msg.type === 'assistant') {
    for (const c of content.filter((x) => x?.type === 'tool_use' && x.id)) {
      const [label, target, group] = toolStep(String(c.name || ''), c.input || {});
      steps = [...steps.filter((s) => s.id !== c.id), { id: String(c.id).slice(0, 80), label: one(label, 60), target: one(target, 120), group, status: 'running' }];
    }
  } else if (msg.type === 'user') {
    for (const c of content.filter((x) => x?.type === 'tool_result' && x.tool_use_id)) {
      steps = steps.map((s) => (s.id === c.tool_use_id ? { ...s, status: c.is_error ? 'error' : 'done' } : s));
    }
  }
  if (steps === task.steps) return task;
  const last = steps.at(-1);
  return { ...task, steps: steps.slice(-STEPS_MAX), ...(msg.type === 'assistant' && last ? { lastTool: last.label } : {}) };
}

/**
 * 메시지 하나를 작업판에 반영합니다(순수). 바뀐 것이 없으면 같은 배열을 돌려줍니다.
 * @param {object[]} board 지난 작업판
 * @param {object} msg SDK 메시지
 * @param {number} now 지금 시각(ms)
 */
export function taskBoard(board, msg, now = Date.now()) {
  const list = Array.isArray(board) ? board : [];
  if (!msg || typeof msg !== 'object') return list;
  const sys = msg.type === 'system' ? msg.subtype : '';
  if (sys === 'background_tasks_changed') {
    const level = (Array.isArray(msg.tasks) ? msg.tasks : []).filter((x) => x && typeof x.task_id === 'string' && x.task_id && !x.ambient).slice(0, 50);
    const alive = new Set(level.map((x) => x.task_id));
    let next = list;
    for (const x of level) {
      const cur = next.find((y) => y.id === x.task_id);
      const parent = x.parent_task_id ? String(x.parent_task_id).slice(0, 80) : '';
      if (cur && ENDED.has(cur.state)) continue; // 끝난 것으로 안 작업이 늦게 다시 보이면 그대로 둠(알림의 순서는 정해져 있지 않음)
      if (cur && cur.seen && !cur.fg && (!parent || cur.parent === parent)) continue;
      const task = cur ? { ...cur, seen: true } : { ...base(x.task_id, now), kind: TASK_KIND[x.task_type] || 'other', title: one(x.description || x.subagent_type, 200), ...(x.subagent_type ? { agent: one(x.subagent_type, 80) } : {}), seen: true };
      if (parent) task.parent = parent;
      delete task.fg; // 이 목록에 있으면 백그라운드에서 도는 것(앞에서 돌다 뒤로 간 보조 AI 포함)
      next = put(next, task);
    }
    // 목록에서 빠진 백그라운드 작업: 끝남 알림을 놓쳤어도 계속 도는 것으로 보이지 않게 끝남으로(앞에서 도는 것은 이 목록에 없음)
    for (const x of next) if (x.seen && !x.fg && !ENDED.has(x.state) && !alive.has(x.id)) next = put(next, end(x, 'done', now));
    return next === list ? list : trimBoard(next);
  }
  if (sys === 'task_started' && msg.task_id) {
    if (msg.ambient || msg.skip_transcript) return list;
    const cur = list.find((x) => x.id === msg.task_id);
    // 끝난 작업을 이어 돌리면(resume) 같은 번호로 새로 시작: 앞 회차의 시각·진행 글·결과·단계를 물려받지 않습니다.
    const task = {
      ...(!cur ? base(msg.task_id, now) : ENDED.has(cur.state) ? { ...base(cur.id, now), agent: cur.agent, parent: cur.parent, toolUseId: cur.toolUseId, seen: cur.seen } : cur),
      kind: TASK_KIND[msg.task_type] || cur?.kind || (msg.subagent_type ? 'agent' : 'other'),
      title: one(msg.workflow_name || msg.description || msg.subagent_type || cur?.title, 200),
      ...(msg.subagent_type ? { agent: one(msg.subagent_type, 80) } : {}),
      ...(msg.parent_task_id ? { parent: String(msg.parent_task_id).slice(0, 80) } : {}),
      ...(msg.tool_use_id ? { toolUseId: String(msg.tool_use_id).slice(0, 80) } : {}),
      state: 'running', lastAt: now,
    };
    for (const k of ['agent', 'parent', 'toolUseId', 'seen']) if (task[k] === undefined) delete task[k];
    delete task.endedAt; delete task.error;
    if (msg.is_backgrounded === false && !cur?.seen) task.fg = true; else delete task.fg;
    return trimBoard(put(list, task));
  }
  if (sys === 'task_progress' && msg.task_id) {
    const cur = list.find((x) => x.id === msg.task_id) || { ...base(msg.task_id, now), title: one(msg.description || msg.subagent_type, 200), ...(msg.tool_use_id ? { toolUseId: String(msg.tool_use_id).slice(0, 80) } : {}), ...(msg.subagent_type ? { kind: 'agent', agent: one(msg.subagent_type, 80) } : {}) };
    if (ENDED.has(cur.state)) return list;
    const summary = one(msg.summary, 200);
    return put(list, { ...cur, ...usageOf(msg.usage), ...(msg.last_tool_name ? { lastTool: one(msg.last_tool_name, 60) } : {}), ...(summary ? { summary } : {}), lastAt: now, retry: undefined });
  }
  if (sys === 'task_updated' && msg.task_id && msg.patch && typeof msg.patch === 'object') {
    const cur = list.find((x) => x.id === msg.task_id);
    if (!cur) return list;
    const p = msg.patch;
    let task = { ...cur, lastAt: now, ...(p.description ? { title: one(p.description, 200) } : {}), ...(p.error ? { error: one(p.error, 300) } : {}) };
    if (p.is_backgrounded === true) delete task.fg;
    const state = UPDATED[p.status];
    if (state && ENDED.has(state)) task = end(task, p.error && LIMIT_TEXT.test(p.error) ? 'limit' : state, now);
    else if (state && !ENDED.has(cur.state)) task.state = state;
    return put(list, task);
  }
  if (sys === 'task_notification' && msg.task_id) {
    const cur = list.find((x) => x.id === msg.task_id);
    if (!cur || msg.ambient) return list;
    const summary = one(msg.summary, 300);
    let state = NOTIFIED[msg.status] || 'done';
    if (state === 'failed' && (cur.limitHit || LIMIT_TEXT.test(`${summary} ${cur.error || ''}`))) state = 'limit';
    return trimBoard(put(list, end(cur, state, now, { ...usageOf(msg.usage), ...(summary ? { result: summary } : {}), ...(typeof msg.output_file === 'string' && msg.output_file.startsWith('/') ? { output: msg.output_file.slice(0, 2000) } : {}) })));
  }
  if (msg.type === 'tool_progress') {
    const cur = (msg.task_id && list.find((x) => x.id === msg.task_id)) || byToolUse(list, msg.parent_tool_use_id) || byToolUse(list, msg.tool_use_id);
    if (!cur || ENDED.has(cur.state)) return list;
    const r = msg.subagent_retry;
    return put(list, { ...cur, lastAt: now, ...(r && Number(r.attempt) > 0 ? { retry: { n: Math.round(Number(r.attempt)), max: Math.round(Number(r.max_retries) || 0) } } : {}) });
  }
  if ((msg.type === 'assistant' || msg.type === 'user') && msg.parent_tool_use_id) {
    const cur = byToolUse(list, msg.parent_tool_use_id);
    if (!cur || ENDED.has(cur.state)) return list;
    let task = { ...stepUpdate(cur, msg), lastAt: now, retry: undefined };
    if (msg.type === 'assistant' && msg.error === 'rate_limit') task = { ...task, limitHit: true };
    return put(list, task);
  }
  return list;
}

/** 작업판을 화면에 보낼 모양으로(속 칸 seen·limitHit 은 뺌). */
export function boardView(board) {
  return (Array.isArray(board) ? board : []).map(({ seen, limitHit, ...x }) => ({ ...x, ...(limitHit && !ENDED.has(x.state) ? { limitHit: true } : {}) }));
}

/** 바뀐 것이 화면의 줄 구성·상태를 바꾸는지(그러면 곧바로, 아니면 묶어서 알림). */
export function boardShape(board) {
  return JSON.stringify((board || []).map((x) => [x.id, x.state, x.fg ? 1 : 0, x.parent || '']));
}

/**
 * 하위 에이전트가 승인을 묻는 동안 그 줄을 "승인 기다리는 중"(waiting)으로, 답이 나면 다시 돌고 있음으로(순수).
 * 근거: SDK CanUseTool options.agentID(하위 에이전트 안의 호출이면 그 에이전트 번호)·toolUseID(그 도구 호출, 작업판 단계 번호와 같음), sdk.d.ts 0.3.336.
 */
export function markWaiting(board, { agentId = '', toolUseId = '' } = {}, on = true, now = Date.now()) {
  const list = Array.isArray(board) ? board : [];
  const i = list.findIndex((x) => (agentId && x.id === agentId) || (toolUseId && x.steps?.some((s) => s.id === toolUseId)));
  if (i < 0) return list;
  const cur = list[i];
  if (on ? cur.state !== 'running' : cur.state !== 'waiting') return list;
  const next = list.slice();
  next[i] = { ...cur, state: on ? 'waiting' : 'running', lastAt: now };
  return next;
}

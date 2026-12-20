// 보조 에이전트 상세(설계 agent-activity P4)의 화면 모양 계산. Mac(AgentPane)과 폰(AgentDetail)이 함께 써요.
// Mac 이 읽어 준 상세(ai:agentLog·task.log, electron/ai/agentLog.mjs)를 먼저 쓰고, 없거나 빈 칸은 대화 조각(그 보조 에이전트 줄과 그 아래의 일)과
// 작업판 줄로 채워요. ACP 처럼 보조 에이전트 기록이 없는 플랫폼은 대화 조각만으로 그려요.
// 시험: test/agentDetail.test.mjs
import { LIVE_STATES, cleanBoard } from './aiTasks.js';

const PART_STATE = { running: 'running', done: 'done', error: 'failed', denied: 'failed', stopped: 'stopped' };

/** 대화 조각에서 그 보조 에이전트 줄 찾기: 조각 번호·도구 호출 번호(폰은 ref)·작업판 번호 순으로(진행 → 기록의 새 줄부터) */
export function findAgentPart(lists, ref = {}) {
  const want = [ref.partId, ref.toolUseId].filter(Boolean);
  for (const parts of lists || []) {
    for (const p of parts || []) {
      if (!p || p.kind !== 'tool' || p.group !== 'agent') continue;
      if (want.includes(p.id) || (p.ref && want.includes(p.ref)) || (ref.taskId && p.task?.id === ref.taskId) || (ref.thread && p.thread === ref.thread)) return { part: p, parts };
    }
  }
  return null;
}

/** 진행(live.parts)과 기록 줄(새 줄부터)의 조각 목록 */
export const partLists = (entries, liveParts) => [liveParts || [], ...[...(entries || [])].reverse().map((e) => (Array.isArray(e?.parts) ? e.parts : []))];

/** 조각 아래의 일(parent 가 그 줄): 상세에서는 바깥 줄 표시(sub·↳) 없이 한 단계로 */
export const childParts = (parts, id) => (parts || []).filter((p) => p && p.parent === id).map(({ parent: _p, sub: _s, ...rest }) => rest);

/**
 * 상세 화면 모양 → { id, title, agentType, model, state, live, startedAt, endedAt, note, prompt, items, result, error, missing, cut }
 * log: Mac 이 읽은 상세(없으면 null) · hit: findAgentPart 결과 · row: 작업판 줄(없으면 null)
 */
export function agentView({ log = null, hit = null, row = null, ref = {} } = {}) {
  const p = hit?.part || null;
  const l = log && !log.same ? log : null;
  const kids = p ? childParts(hit.parts, p.id) : [];
  const read = !!l && l.source && l.source !== 'none';
  const state = l?.state || row?.state || p?.task?.state || PART_STATE[p?.status] || '';
  const live = LIVE_STATES.has(state);
  const items = read && Array.isArray(l.items) && (l.items.length || !kids.length) ? l.items : (Array.isArray(l?.parts) && l.parts.length ? l.parts : kids);
  const partResult = p && !live && typeof p.output === 'string' ? p.output.trim() : '';
  return {
    id: l?.id || row?.id || p?.task?.id || p?.id || ref.taskId || ref.thread || '',
    title: l?.title || row?.title || ref.title || p?.target || p?.label || '',
    agentType: l?.agentType || '',
    model: l?.model || '',
    state,
    live,
    startedAt: Number(l?.startedAt || row?.startedAt || p?.startedAt) || 0,
    endedAt: Number(l?.endedAt || row?.endedAt || p?.task?.endedAt) || 0,
    note: live ? String(l?.note || row?.summary || p?.note || '') : '',
    prompt: String(l?.prompt || p?.input || '').trim(),
    promptCut: !!l?.promptCut,
    items: items || [],
    result: live ? '' : String(l?.result || row?.result || partResult || '').trim(),
    error: String(l?.error || row?.error || '').trim(),
    missing: !!l && !read && !kids.length,
    cut: !!(l?.cut || l?.more || l?.partsDropped),
  };
}

/** 고친 파일(폰: Mac 이 모아 보낸 files, 없으면 diff 조각을 파일마다 한 줄로) */
export function agentFiles(log, items) {
  if (Array.isArray(log?.files)) return log.files;
  const by = new Map();
  for (const p of items || []) {
    if (p?.kind !== 'diff' || ['denied', 'error'].includes(p.status)) continue;
    const key = String(p.path || p.file || '');
    if (!key) continue;
    const f = by.get(key) || { file: String(p.file || key.split('/').pop()), added: 0, removed: 0 };
    f.added += Number(p.added) || 0;
    f.removed += Number(p.removed) || 0;
    if (p.created) f.created = true;
    by.set(key, f);
  }
  return [...by.values()];
}

/** 받은 지시를 처음에 접을지(6줄 넘거나 400자 넘으면) */
export const longPrompt = (text) => String(text || '').split('\n').length > 6 || String(text || '').length > 400;

/** "‘X’ 끝남" 줄이 가리키는 보조 에이전트: 이름이 맞는 작업판 줄이 하나면 그 줄, 없거나 여럿이면 null(목록을 열어요) */
export function autoNoteAgent(e, board = []) {
  const name = String(e?.autoTask || '');
  if (!name) return null;
  const rows = cleanBoard(board).filter((x) => x.kind === 'agent' && x.title === name);
  return rows.length === 1 ? rows[0] : null;
}

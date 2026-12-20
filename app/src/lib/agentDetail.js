// 보조 에이전트 상세(설계 agent-activity P4)의 화면 모양 계산. Mac(AgentPane)과 폰(AgentDetail)이 함께 써요.
// Mac 이 읽어 준 상세(ai:agentLog·task.log, electron/ai/agentLog.mjs)를 먼저 쓰고, 없거나 빈 칸은 대화 조각(그 보조 에이전트 줄과 그 아래의 일)과
// 작업판 줄로 채워요. ACP 처럼 보조 에이전트 기록이 없는 플랫폼은 대화 조각만으로 그려요.
// 시험: test/agentDetail.test.mjs
import { LIVE_STATES, TROUBLE_STATES, cleanBoard } from './aiTasks.js';

const PART_STATE = { running: 'running', done: 'done', error: 'failed', denied: 'failed', stopped: 'stopped' };

/**
 * 백그라운드로 띄운 보조 에이전트의 부모 도구 출력은 결과가 아니라 띄웠다는 내부 알림이에요(Claude "Async agent launched successfully. … agentId: …").
 * 이런 글은 결과 칸에 쓰지 않아요.
 */
export function launchNotice(text) {
  const s = String(text || '');
  return /^\s*async agent launched\b/i.test(s) || (/^\s*agentId:\s*\S+/m.test(s) && /working in the background/i.test(s));
}

/**
 * 보조 에이전트의 모델 이름(입력칸 모델 칩과 같은 이름): 플랫폼이 알려 준 모델 목록(models: [{ id, name }])에서 같은 번호를 찾고,
 * 없으면 Claude 모델 번호 모양(claude-sonnet-4-5, claude-opus-4-1-20250805, claude-3-5-haiku-20241022)을 "Sonnet 4.5"처럼 읽어요.
 * 그 이름이 목록에 있으면 목록의 글을 써요. 모양을 모르는 번호는 받은 그대로예요.
 */
export function modelName(id, models = []) {
  const raw = String(id || '').trim();
  if (!raw) return '';
  const list = (Array.isArray(models) ? models : []).filter((m) => m && typeof m === 'object');
  const exact = list.find((m) => m.id === raw && m.name);
  if (exact) return String(exact.name);
  const m = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?:-\d{8})?$/i.exec(raw) || /^claude-(\d{1,2})(?:-(\d{1,2}))?-([a-z]+)(?:-\d{8})?$/i.exec(raw);
  if (!m) return raw;
  const [family, major, minor] = /^\d/.test(m[1]) ? [m[3], m[1], m[2]] : [m[1], m[2], m[3]];
  const name = `${family[0].toUpperCase()}${family.slice(1).toLowerCase()} ${major}${minor ? `.${minor}` : ''}`;
  const listed = list.find((x) => String(x.name || '').toLowerCase() === name.toLowerCase());
  return listed ? String(listed.name) : name;
}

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
 * log: Mac 이 읽은 상세(없으면 null) · hit: findAgentPart 결과 · row: 작업판 줄(없으면 null) · models: 그 플랫폼의 모델 목록(모델 이름, 없어도 됨)
 * board: 작업판을 아는지(Map·배열·true, 모르면 null)
 */
export function agentView({ log = null, hit = null, row = null, ref = {}, models = [], board = null } = {}) {
  const p = hit?.part || null;
  const l = log && !log.same ? log : null;
  const kids = p ? childParts(hit.parts, p.id) : [];
  const read = !!l && l.source && l.source !== 'none';
  // 조각의 상태: 작업판을 아는데(board) 그 작업이 판에 없으면 앱이 다시 켜졌거나 세션이 닫힌 것이라 돌고 있다고 보지 않아요(Mac agentRunCounts 와 같은 규칙).
  const own = p?.task?.state === 'completed' ? 'done' : p?.task?.state || PART_STATE[p?.status] || '';
  const partState = board && !row && p?.task?.id && LIVE_STATES.has(own) ? 'done' : own;
  const state = l?.state || row?.state || partState || '';
  const live = LIVE_STATES.has(state);
  let items = read && Array.isArray(l.items) && (l.items.length || !kids.length) ? l.items : (Array.isArray(l?.parts) && l.parts.length ? l.parts : kids);
  // 결과 칸: 그 에이전트의 마지막 답 글 → 작업판 결과 → (앞에서 띄운 보조 에이전트면 부모 도구 출력이 그 답이라) 부모 출력. 띄웠다는 알림 글은 쓰지 않아요.
  // 실패·한도·멈춤이면 결과 칸에는 오류만 보여요. 그 전에 남긴 마지막 글은 한 일의 끝에 그대로 둬요(성공 요약처럼 읽히지 않게).
  const rawError = String(l?.error || row?.error || '').trim();
  const trouble = TROUBLE_STATES.has(state) || (!state && !!rawError);
  const answer = String(l?.result || '').trim();
  const partResult = p && !live && typeof p.output === 'string' && !launchNotice(p.output) ? p.output.trim() : '';
  if (trouble && answer && read && answer !== String(row?.result || '').trim() && !(items || []).some((x) => x?.kind === 'text' && String(x.text || '').trim() === answer)) {
    items = [...(items || []), { id: `${l.id || 'agent'}:last`, kind: 'text', text: answer }];
  }
  return {
    id: l?.id || row?.id || p?.task?.id || p?.id || ref.taskId || ref.thread || '',
    title: l?.title || row?.title || ref.title || p?.target || p?.label || '',
    agentType: l?.agentType || '',
    model: modelName(l?.model, models),
    state,
    live,
    startedAt: Number(l?.startedAt || row?.startedAt || p?.startedAt) || 0,
    endedAt: Number(l?.endedAt || row?.endedAt || p?.task?.endedAt) || 0,
    note: live ? String(l?.note || row?.summary || p?.note || '') : '',
    prompt: String(l?.prompt || p?.input || '').trim(),
    promptCut: !!l?.promptCut,
    items: items || [],
    result: live || trouble ? '' : answer || String(row?.result || '').trim() || partResult,
    error: trouble && rawError !== 'rate_limit' ? rawError : '',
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

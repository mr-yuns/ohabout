// 보조 에이전트 상세(설계 agent-activity P4)의 화면 모양 계산. Mac(AgentPane)과 폰(AgentDetail)이 함께 써요.
// Mac 이 읽어 준 상세(ai:agentLog·task.log, electron/ai/agentLog.mjs)를 먼저 쓰고, 없거나 빈 칸은 대화 조각(그 보조 에이전트 줄과 그 아래의 일)과
// 작업판 줄로 채워요. ACP 처럼 보조 에이전트 기록이 없는 플랫폼은 대화 조각만으로 그려요.
// 시험: test/agentDetail.test.mjs
import { LIVE_STATES, TROUBLE_STATES, cleanBoard, launchNotice, partTaskState } from './aiTasks.js';
export { launchNotice };
import { addFileLines, madePics, runSummary, shownFileLines } from './aiParts.js';
import { joinAsks, moveAsks } from './askRows.js';
import { t } from '../../core/i18n/index.mjs';
import { stepLabel } from '../../electron/ai/toolSteps.mjs';
import { shownOutput } from '../../electron/ai/denyText.mjs';

const PART_STATE = { running: 'running', done: 'done', error: 'failed', denied: 'failed', stopped: 'stopped' };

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

/** 조각 아래의 일(parent 가 그 줄): 상세에서는 바깥 줄 표시(sub·↳) 없이 한 단계로. 승인 조각은 그 도구의 줄에 묶어 와요(어느 보조 에이전트의 것인지는 도구만 알아요) */
export const childParts = (parts, id) => (joinAsks(parts) || []).filter((p) => p && p.parent === id).map(({ parent: _p, sub: _s, ...rest }) => rest);

/**
 * 상세 화면 모양 → { id, title, agentType, model, state, live, startedAt, endedAt, note, prompt, items, result, error, cut, cutCount }
 * log: Mac 이 읽은 상세(없으면 null) · hit: findAgentPart 결과 · row: 작업판 줄(없으면 null) · models: 그 플랫폼의 모델 목록(모델 이름, 없어도 됨)
 * board: 작업판을 아는지(Map·배열·true, 모르면 null)
 */
export function agentView({ log = null, hit = null, row = null, ref = {}, models = [], board = null } = {}) {
  const p = hit?.part || null;
  const l = log && !log.same ? log : null;
  const kids = p ? childParts(hit.parts, p.id) : [];
  const read = !!l && l.source && l.source !== 'none';
  // 조각의 상태는 대화의 줄·할 일 카드와 같은 판정(partTaskState)으로. 판의 줄은 row 가 먼저예요
  const partState = partTaskState(p, board && !row ? new Map() : null) || PART_STATE[p?.status] || '';
  // 대화의 그 줄이 아직 도는데 읽은 기록만 '멈춤'이면(도는 중인 Codex 대화는 끝나지 않은 차례가 중단으로 와요) 줄을 따라요
  const state = (l?.state === 'stopped' && !row && LIVE_STATES.has(partState) ? partState : l?.state) || row?.state || partState || '';
  const live = LIVE_STATES.has(state);
  const own = read && Array.isArray(l.items) && (l.items.length || !kids.length) ? l.items : (Array.isArray(l?.parts) && l.parts.length ? l.parts : kids);
  // 기록에서 읽은 일에는 승인이 없어(이 앱이 물은 것이라) 대화의 같은 도구에서 옮겨 붙여요. 앞부분이 잘려 그 도구가 없으면 승인 줄로 맨 앞에
  let items = own === kids ? kids : moveAsks(own, kids, { from: p?.ref || p?.id, cut: !!(l.cut || l.more || l.partsDropped) });
  // 결과 칸: 그 에이전트의 마지막 답 글 → 작업판 결과 → (앞에서 띄운 보조 에이전트면 부모 도구 출력이 그 답이라) 부모 출력. 띄웠다는 알림 글은 쓰지 않아요.
  // 실패·한도·멈춤이면 결과 칸에는 오류만 보여요. 그 전에 남긴 마지막 글은 한 일의 끝에 그대로 둬요(성공 요약처럼 읽히지 않게).
  const rawError = String(l?.error || row?.error || '').trim();
  const trouble = TROUBLE_STATES.has(state) || (!state && !!rawError);
  const answer = String(l?.result || '').trim();
  const partResult = p && !live && typeof p.output === 'string' && !launchNotice(p.output) ? shownOutput(p).trim() : '';
  if (trouble && answer && read && answer !== String(row?.result || '').trim() && !(items || []).some((x) => x?.kind === 'text' && String(x.text || '').trim() === answer)) {
    items = [...(items || []), { id: `${l.id || 'agent'}:last`, kind: 'text', text: answer }];
  }
  return {
    id: l?.id || row?.id || p?.task?.id || p?.id || ref.taskId || ref.thread || '',
    title: l?.title || row?.title || ref.title || p?.target || stepLabel(p || {}),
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
    cut: !!(l?.cut || l?.more || l?.partsDropped),
    // 앞에서 뺀 단계 수: 조각 수로 뺀 것만 셀 수 있어요(Mac 의 dropped·폰으로 보낸 dropped). 파일 끝쪽만 읽어 뺀 것(cut)은 몇 개인지 몰라 0.
    cutCount: l?.cut ? 0 : Number(l?.dropped) || 0,
  };
}

/** 보조 에이전트 종류 꼬리표: 플러그인 접두어(oh-my-claudecode:executor 의 'oh-my-claudecode:')를 뺀 짧은 이름(전체는 title 로) */
export function shortAgentType(type) {
  const s = String(type || '').trim();
  const i = s.lastIndexOf(':');
  return i >= 0 && i < s.length - 1 ? s.slice(i + 1) : s;
}

/** 접힌 줄에 보일 첫 줄: 빈 줄을 건너뛴 첫 글줄(머리 표시 #·>·- 는 뺌), 길면 max 자 */
export function firstLine(text, max = 200) {
  const line = String(text || '').split('\n').map((x) => x.trim()).find(Boolean) || '';
  const plain = line.replace(/^(?:#{1,6}\s+|>\s*|[-*]\s+)/, '');
  return plain.length > max ? `${plain.slice(0, max)}…` : plain;
}

/**
 * 머리 상태 알약의 모양 → { mark, tone }. mark: 'work'(O 고리, 일하는 중) · 'clock'(기다림·한도) · 'check'(끝남) · 'close'(실패) · 'stop'(멈춤) · ''
 * tone: '' · 'warn'(기다림·한도) · 'bad'(실패)
 */
export function stateLook(state) {
  if (state === 'running' || state === 'paused') return { mark: 'work', tone: '' };
  if (state === 'waiting' || state === 'limit') return { mark: 'clock', tone: 'warn' };
  if (state === 'failed') return { mark: 'close', tone: 'bad' };
  if (state === 'stopped') return { mark: 'stop', tone: '' };
  if (state === 'done') return { mark: 'check', tone: '' };
  return { mark: '', tone: '' };
}

/**
 * 한 일 묶음 한 줄의 요약: 도구는 메인 대화의 이어진 일 줄과 같은 글("명령 3개 실행함 · 파일 2개 읽음", runSummary)에 생각 수("생각 2번")를 더해요.
 * 하는 중이면 그 일("명령을 실행하는 중" + 대상), 생각하는 중이면 "생각하는 중". → { label, target, tail, running, text }
 */
export function stepsSummary(parts) {
  const list = (parts || []).filter(Boolean);
  const s = runSummary(list);
  const thoughts = list.filter((p) => p.kind === 'thinking').length;
  const last = list.at(-1);
  const thinkingNow = last?.kind === 'thinking' && last.done === false;
  const running = s.status === 'running' || thinkingNow;
  const label = s.status === 'running' ? s.label
    : thinkingNow ? t('ai.thinking.now')
    : [s.label, thoughts ? t('ai.agentLog.thoughts', { n: thoughts }) : ''].filter(Boolean).join(' · ') || t('ai.fold.steps');
  const target = s.status === 'running' ? s.target : '';
  return { label, target, tail: s.tail, running, text: [label, target, ...s.tail.map((x) => x.text)].filter(Boolean).join(' · ') };
}

// 글 사이에 접지 않는 조각: 기다리는 승인·질문 카드와 알림(오류·멈춤)
const staysOut = (p) => p.kind === 'notice' || p.kind === 'question' || (p.kind === 'approval' && p.state === 'pending');
const flowText = (p) => p.kind === 'text' && !p.parent && !p.sub;

/**
 * 한 일을 대화처럼 흐르는 덩어리로(Mac AgentPane·폰 AgentDetail 이 함께 씀, 순수). items: agentView 의 items
 * → [{ kind:'text', id, part } | { kind:'steps', id, parts, label, target, tail, running, text, open } | { kind:'part', id, part }
 *    | { kind:'compact', id, body } | { kind:'message', id, text } | { kind:'pics', id, images }(바로 앞 일이 만든 그림, 접지 않고 그 자리에. 찍은 화면은 그 줄의 오른쪽 끝에, stepsLine)]
 * - 그 에이전트의 글(text) 사이에 이어진 생각·도구·고친 파일은 묶음 한 줄(steps)로 접어요. 하나뿐이면 묶지 않고 그 줄 그대로(part).
 * - 묶음은 안에 도는 일이 있거나, 에이전트가 도는 중(live)이고 맨 끝 덩어리면 펼친 채(open) 시작해요.
 * - 대화 요약(compact 알림, 이어 쓰기 요약문)은 구분 줄, 뒤에 받은 말(message 알림)은 접힌 한 줄로. 그 밖의 알림·기다리는 카드는 그대로(part).
 */
export function agentFlow(items, { live = false } = {}) {
  const out = [];
  let run = null;
  for (const p of items || []) {
    if (!p || typeof p !== 'object') continue;
    if (p.kind === 'notice' && p.compact) { run = null; out.push({ kind: 'compact', id: p.id, body: String(p.body || '') }); continue; }
    if (p.kind === 'notice' && p.message) { run = null; out.push({ kind: 'message', id: p.id, text: String(p.body || p.text || '') }); continue; }
    if (flowText(p)) {
      if (!String(p.text || '').trim()) continue;
      run = null;
      out.push({ kind: 'text', id: p.id, part: p });
      continue;
    }
    if (staysOut(p)) { run = null; out.push({ kind: 'part', id: p.id, part: p }); continue; }
    // 그림을 만든 일은 그 줄 바로 아래에 그림을 두고 이어요(대화 흐름 turnProgress.js flowTurn 과 같음). 잇단 것은 한 줄·한 그림 줄로
    const pics = madePics([p]);
    if (pics.length && out.at(-1)?.kind === 'pics' && out.at(-2)?.kind === 'steps') { out.at(-2).parts.push(p); out.at(-1).images.push(...pics); continue; }
    if (!run) { run = { kind: 'steps', id: `steps:${p.id}`, parts: [] }; out.push(run); }
    run.parts.push(p);
    if (pics.length) { out.push({ kind: 'pics', id: `pics:${p.id}`, images: [...pics] }); run = null; }
  }
  return out.map((b, i) => {
    if (b.kind !== 'steps') return b;
    if (b.parts.length === 1) return { kind: 'part', id: b.parts[0].id, part: b.parts[0] };
    const s = stepsSummary(b.parts);
    return { ...b, ...s, open: s.running || (live && i === out.length - 1) };
  });
}

/** 고친 파일(폰: Mac 이 모아 보낸 files, 없으면 diff 조각을 파일마다 한 줄로) */
export function agentFiles(log, items) {
  if (Array.isArray(log?.files)) return log.files;
  const by = new Map();
  for (const p of items || []) {
    if (p?.kind !== 'diff' || ['denied', 'error'].includes(p.status)) continue;
    const key = String(p.path || p.file || '');
    if (!key) continue;
    const prev = by.get(key);
    by.set(key, { file: String(p.file || key.split('/').pop()), ...prev, ...addFileLines(prev, p) });
  }
  return [...by.values()].map(shownFileLines).map(({ created, ...f }) => (created ? { ...f, created } : f));
}

/** "‘X’ 끝남" 줄이 가리키는 보조 에이전트: 이름이 맞는 작업판 줄이 하나면 그 줄, 없거나 여럿이면 null(목록을 열어요) */
export function autoNoteAgent(e, board = []) {
  const name = String(e?.autoTask || '');
  if (!name) return null;
  const rows = cleanBoard(board).filter((x) => x.kind === 'agent' && x.title === name);
  return rows.length === 1 ? rows[0] : null;
}

// 백그라운드 작업판과 세션 상태 낱말(설계 agent-visibility 3.1·3.3)의 순수 함수. Mac(BackgroundTray·AiChat)과 폰(TaskStrip·TaskSheet)이 함께 씁니다.
// 칸 모양은 electron/ai/taskBoard.mjs 의 주석과 같습니다: { id, kind, title, agent?, parent?, state, fg?, startedAt, endedAt?, lastAt, tools?, tokens?,
//   lastTool?, summary?, result?, error?, retry?, output?, toolUseId?, steps[] }. 시각은 Mac 의 시계라 폰은 at(받은 때의 Mac 시계)과 자기 시계의 차를 빼서 셉니다.
// 시험: test/aiTasks.test.mjs
import { t } from '../../core/i18n/index.mjs';
import { shortAiName } from '../../electron/agentPlatforms.mjs';

export const QUIET_MS = 180e3; // 이만큼 아무 소식(조각·진행·heartbeat)이 없으면 "소식 없음"(설계 3.1, 진행 요약은 heartbeat 가 아님)
export const DONE_SHOW_MS = 30e3; // 잘 끝난 작업을 판에 남겨 두는 시간(Claude Code 의 하위 에이전트 판과 같은 30초)
export const LIVE_STATES = new Set(['running', 'waiting', 'paused']);
export const TROUBLE_STATES = new Set(['limit', 'failed', 'stopped']);
const ORDER = { waiting: 0, running: 1, paused: 1, limit: 2, failed: 2, stopped: 2, done: 3 };
const KINDS = new Set(['agent', 'shell', 'monitor', 'workflow', 'terminal', 'other']);
const STATES = new Set(['running', 'waiting', 'paused', 'limit', 'failed', 'stopped', 'done']);

/** 받은 작업판을 믿을 수 있는 모양으로(모르는 종류·상태는 other·running). */
export function cleanBoard(list) {
  return (Array.isArray(list) ? list : []).filter((x) => x && typeof x === 'object' && typeof x.id === 'string' && x.id).map((x) => ({
    ...x, kind: KINDS.has(x.kind) ? x.kind : 'other', state: STATES.has(x.state) ? x.state : 'running', title: String(x.title || ''), steps: Array.isArray(x.steps) ? x.steps : [],
  }));
}

/** 경과 시간 글: "12초" · "3분 4초" · "1시간 2분" */
export function span(ms) {
  const s = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  if (s < 60) return t('ai.duration.sec', { s });
  const m = Math.floor(s / 60);
  if (m < 60) return t('ai.duration.min', { m, s: s % 60 });
  return t('ai.duration.hour', { h: Math.floor(m / 60), m: m % 60 });
}
/** "8초 전"·"3분 전"(마지막 활동). 5초 안이면 "방금". */
export function ago(at, now = Date.now()) {
  const ms = Math.max(0, now - (Number(at) || 0));
  if (ms < 5e3) return t('ai.tasks.justNow');
  const s = Math.round(ms / 1000);
  if (s < 60) return t('ai.tasks.ago', { time: t('ai.tasks.secs', { n: s }) });
  const m = Math.floor(s / 60);
  if (m < 60) return t('ai.tasks.ago', { time: t('ai.tasks.mins', { n: m }) });
  return t('ai.tasks.ago', { time: t('ai.tasks.hours', { n: Math.floor(m / 60) }) });
}

/**
 * 작업판을 판에 보일 줄로 나눕니다.
 * - live: 도는 것(사람 기다림 → 돌고 있음, 시작 순). 부모가 판에 있으면 그 아래(depth 1, 한 단계만)
 * - trouble: 한도·실패·멈춤(닫기 전까지, dismissed 에 있으면 뺌)
 * - recent: 잘 끝난 지 30초 안 · ended: 그보다 오래된 끝난 것(접어 둠)
 * fg(앞에서 도는 보조 AI)는 차례 안의 줄이 이미 보이므로 판에 넣지 않습니다(showFg 면 넣음).
 */
export function trayView(board, { now = Date.now(), dismissed = null, showFg = false } = {}) {
  const all = cleanBoard(board).filter((x) => showFg || !x.fg);
  const gone = (x) => dismissed && dismissed.has(x.id);
  const live = all.filter((x) => LIVE_STATES.has(x.state)).sort((a, b) => ORDER[a.state] - ORDER[b.state] || (a.startedAt || 0) - (b.startedAt || 0));
  const trouble = all.filter((x) => TROUBLE_STATES.has(x.state) && !gone(x)).sort((a, b) => (b.endedAt || 0) - (a.endedAt || 0));
  const done = all.filter((x) => x.state === 'done').sort((a, b) => (b.endedAt || 0) - (a.endedAt || 0));
  const recent = done.filter((x) => now - (x.endedAt || 0) < DONE_SHOW_MS && !gone(x));
  const ended = done.filter((x) => !recent.includes(x));
  const ids = new Set(live.map((x) => x.id));
  // 부모 아래로: 부모가 도는 줄에 있으면 그 바로 뒤에(깊으면 같은 한 단계)
  const top = live.filter((x) => !x.parent || !ids.has(x.parent));
  const kids = live.filter((x) => x.parent && ids.has(x.parent));
  const ordered = [];
  for (const x of top) {
    ordered.push({ ...x, depth: 0 });
    for (const k of kids.filter((y) => y.parent === x.id)) ordered.push({ ...k, depth: 1 });
  }
  for (const k of kids) if (!ordered.some((y) => y.id === k.id)) ordered.push({ ...k, depth: 1 });
  const lastAt = Math.max(0, ...live.map((x) => Number(x.lastAt) || 0));
  return { live: ordered, trouble, recent, ended, lastAt, agents: live.filter((x) => x.kind === 'agent').length, shells: live.filter((x) => x.kind === 'shell' || x.kind === 'terminal').length, others: live.filter((x) => !['agent', 'shell', 'terminal'].includes(x.kind)).length };
}

/**
 * 입력칸 위 상태 줄(설계 agent-activity P2)이 볼 작업판: 도는 줄은 그대로, 끝난 줄(끝남·실패·멈춤·한도)은 since(내 마지막 말의 시각) 뒤에 끝난 것만.
 * 그래서 다음 요청을 보내면 "끝남" 줄이 저절로 사라져요(저장 없음). dismissed: 닫은(×) 줄 번호.
 * → trayView 의 칸 + done(상태 줄이 셀 끝난 줄) · bad(그중 문제 수)
 */
export function statusView(board, { now = Date.now(), since = 0, dismissed = null } = {}) {
  const v = trayView(board, { now, dismissed });
  const gone = (x) => dismissed && dismissed.has(x.id);
  const done = [...v.trouble, ...v.recent, ...v.ended].filter((x) => (Number(x.endedAt) || 0) > (Number(since) || 0) && !gone(x));
  return { ...v, done, bad: done.filter((x) => TROUBLE_STATES.has(x.state)).length };
}

/**
 * 상태 줄의 글 조각(중요한 차례): 화면은 한 줄에 다 못 쓰면 뒤 조각부터 통째로 빼요(P8, 낱말 중간에서 자르지 않음).
 *  · 도는 중: "보조 에이전트 3개 도는 중" · "승인 기다리는 중"(있으면) · "마지막 활동 8초 전"
 *  · 다 끝남: "보조 에이전트 3개 끝남" · "1개 문제"(있으면)
 * → { tone: 'run'|'wait'|'done'|'bad'|'limit'|'', pieces: string[] } (보일 것이 없으면 pieces 가 빔)
 */
export function statusPieces(view, now = Date.now()) {
  const n = view.live.length;
  if (n) {
    const waiting = view.live.some((x) => x.state === 'waiting');
    const head = view.agents === n ? t('ai.tasks.runAgents', { n }) : view.shells === n ? t('ai.tasks.runShells', { n }) : t('ai.tasks.runAll', { n });
    return { tone: waiting ? 'wait' : 'run', pieces: [head, waiting && t('ai.tasks.state.waiting'), view.lastAt && t('ai.tasks.lastAct', { ago: ago(view.lastAt, now) })].filter(Boolean) };
  }
  const k = (view.done || []).length;
  if (!k) return { tone: '', pieces: [] };
  const head = view.done.every((x) => x.kind === 'agent') ? t('ai.tasks.doneAgents', { n: k }) : t('ai.tasks.doneAll', { n: k });
  const tone = view.done.some((x) => x.state === 'limit') ? 'limit' : view.bad ? 'bad' : 'done';
  return { tone, pieces: [head, view.bad > 0 && t('ai.tasks.doneBad', { n: view.bad })].filter(Boolean) };
}

/** 줄의 상태 낱말: 돌고 있음·승인 기다리는 중·잠시 멈춤·한도로 멈춤·실패·멈춤·끝남 */
export function stateWord(state) {
  return t(`ai.tasks.state.${STATES.has(state) ? state : 'running'}`);
}

/**
 * 줄 꼬리: 돌면 "돌고 있음 · 4분 12초 · 도구 23개 · 8초 전"(다시 시도 중이면 그 표시), 끝났으면 "끝남 · 6분 2초", 한도면 "한도로 멈춤 · 오전 3:40에 풀려요".
 * compact: 폰처럼 좁은 곳(도구 수는 뺌) · brief: 목록 줄(상태 · 경과 하나만, 도구 수·마지막 활동은 펼친 줄·상세에서)
 */
export function taskTail(x, { now = Date.now(), compact = false, brief = false, resetAt = 0 } = {}) {
  const liveState = LIVE_STATES.has(x.state);
  const took = x.startedAt ? Math.max(0, (liveState ? now : x.endedAt || now) - x.startedAt) : 0;
  const parts = [stateWord(x.state)];
  if (x.retry && liveState) parts[0] = t('ai.tasks.retrying', { n: x.retry.n, max: x.retry.max || '?' });
  if (x.state === 'limit' && resetAt > now) parts.push(t('ai.tasks.resetsAt', { time: clock(resetAt) }));
  else if (took >= 1000) parts.push(span(took));
  if (brief) return parts.join(' · ');
  if (!compact && x.tools > 0) parts.push(t('ai.tasks.tools', { n: x.tools }));
  if (liveState && x.lastAt) parts.push(ago(x.lastAt, now));
  return parts.join(' · ');
}

/** 줄 둘째 줄(흐린 글): 진행 요약 → 결과 요약(끝났으면) → 오류 → 마지막 도구 */
export function taskNote(x) {
  if (TROUBLE_STATES.has(x.state)) return String(x.error && x.error !== 'rate_limit' ? x.error : x.result || x.summary || '');
  if (x.state === 'done') return String(x.result || x.summary || '');
  return String(x.summary || x.lastTool || '');
}

/** "오전 3:40"(이 기기의 언어·시계) */
export function clock(ms) {
  const d = new Date(ms);
  const h = d.getHours();
  return t('ai.tasks.clock', { ap: h < 12 ? 'am' : 'pm', hour: h % 12 || 12, minute: String(d.getMinutes()).padStart(2, '0') });
}

/**
 * 소식 없음: 돌고 있는데(working 또는 도는 백그라운드 작업) 마지막 활동에서 QUIET_MS 가 넘었는지 → 조용한 시간(ms) 또는 0.
 * 사람 기다림(승인·질문)·한도 대기·도는 명령(경과를 보임) 중에는 0.
 */
export function quietFor({ working = false, lastAt = 0, now = Date.now(), waiting = false, limitWait = false, runningCommand = false } = {}) {
  if (!working || waiting || limitWait || runningCommand || !(lastAt > 0)) return 0;
  const ms = now - lastAt;
  return ms >= QUIET_MS ? ms : 0;
}

/** 진행 조각 중 지금 도는 명령이 있는지(경과를 보이므로 소식 없음에서 뺌) */
export function hasRunningCommand(parts) {
  return (Array.isArray(parts) ? parts : []).some((p) => p?.kind === 'tool' && p.status === 'running' && (p.group === 'command' || p.tool === 'Bash'));
}

/** 백그라운드 편집 줄(bgEdit)의 글: "‘기준 측정 비교’가 파일 3개를 고쳤어요 · a.mjs, b.mjs 외 1개" */
export function bgEditText(bg) {
  if (!bg || typeof bg !== 'object') return '';
  const n = Number(bg.n) || (Array.isArray(bg.files) ? bg.files.length : 0);
  const head = bg.task ? t('ai.tasks.edited', { name: String(bg.task), n }) : Number(bg.agents) > 1 ? t('ai.tasks.editedMany', { k: Number(bg.agents), n }) : t('ai.tasks.editedBg', { n });
  const files = Array.isArray(bg.files) ? bg.files.filter(Boolean).slice(0, 3) : [];
  const more = n - files.length;
  if (!files.length) return head;
  return `${head} · ${files.join(', ')}${more > 0 ? t('ai.tasks.moreFiles', { n: more }) : ''}`;
}

/** 차례 사이 편집 줄인지(electron/orchestrator.mjs bgEdit 가 남긴 { type:'ai', auto:'edit', undo, bg }) */
export const isBgEdit = (e) => e?.type === 'ai' && e.auto === 'edit';

/** 편집 줄 하나의 글: bg 가 없는 옛 줄은 되돌리기 보관의 파일 이름으로 */
export const bgEntryText = (e) => bgEditText(e?.bg && typeof e.bg === 'object' ? e.bg : { n: e?.undo?.files?.length || 0, files: e?.undo?.files || [] });

/**
 * 결과는 대화로 한 번만(설계 agent-activity P3, 결정 D2): 차례 사이 편집 줄을 대화 줄로 그리지 않고 묶어요. 저장 형식은 그대로, 그리기 단계에서만.
 *  · 다음에 오는 첫 AI 답(스스로 이어 답한 차례 포함) 앞이면 그 답에 bgEdits 로 붙여요(바꾼 파일 카드에 합침).
 *  · 내 말·오류·알림 줄이 먼저 오거나 아직 답이 없으면 그 자리에 묶은 줄 하나 { type:'bgEdits', id:'bg:<첫 줄 id>', at, items }.
 * 편집 줄이 없으면 받은 배열을 그대로 돌려줘요(같은 참조).
 */
export function foldBgEdits(entries) {
  const list = Array.isArray(entries) ? entries : [];
  if (!list.some(isBgEdit)) return list;
  const out = [];
  let held = [];
  const flush = () => {
    if (!held.length) return;
    out.push({ type: 'bgEdits', id: `bg:${held[0].id}`, at: held[held.length - 1].at, items: held });
    held = [];
  };
  for (const e of list) {
    if (isBgEdit(e)) { held.push(e); continue; }
    if (held.length && e?.type === 'ai' && !e.flowWork) { out.push({ ...e, bgEdits: held }); held = []; continue; }
    flush();
    out.push(e);
  }
  flush();
  return out;
}

/**
 * 묶은 편집 줄의 셈: 파일 이름(되돌리기 보관에 있으면 그것, 없으면 bg 의 5개까지)·전체 수·작업 이름.
 * 한 묶음 안의 같은 이름은 다른 파일, 묶음 사이의 같은 이름은 같은 파일로 봐요(이름마다 묶음별 수의 최댓값).
 * except: 이미 다른 곳(답의 바뀐 파일 카드)에서 센 파일 이름(이름마다 그만큼 빼요)
 * → { n, names, tasks, batches }
 */
export function bgSummary(items, except = []) {
  const count = new Map();
  const tasks = [];
  let extra = 0;
  for (const e of Array.isArray(items) ? items : []) {
    const names = (Array.isArray(e?.undo?.files) ? e.undo.files : Array.isArray(e?.bg?.files) ? e.bg.files : []).map(String).filter(Boolean);
    extra += Math.max(0, (Number(e?.bg?.n) || 0) - names.length);
    const here = new Map();
    for (const f of names) here.set(f, (here.get(f) || 0) + 1);
    for (const [f, k] of here) count.set(f, Math.max(count.get(f) || 0, k));
    if (e?.bg?.task && !tasks.includes(String(e.bg.task))) tasks.push(String(e.bg.task));
  }
  for (const f of except) if (count.has(f)) count.set(f, count.get(f) - 1);
  const names = [...count].flatMap(([f, k]) => (k > 0 ? Array(k).fill(f) : []));
  return { n: names.length + extra, names, tasks, batches: Array.isArray(items) ? items.length : 0 };
}

/** 스스로 이어 답한 차례 위의 조용한 한 줄: "‘폰 화면 점검’ 끝남 · 4분 12초"(작업판에 그 줄이 있으면 걸린 시간), 이름을 모르면 "백그라운드 작업 끝남" */
export function autoNote(e, board = []) {
  const name = String(e?.autoTask || '');
  if (!name) return t('ai.tasks.bgDone');
  const hit = cleanBoard(board).filter((x) => x.title === name && x.endedAt && x.startedAt).sort((a, b) => b.endedAt - a.endedAt)[0];
  const head = t('ai.tasks.taskDone', { name });
  return hit ? `${head} · ${span(hit.endedAt - hit.startedAt)}` : head;
}

/** 끝난 차례의 보조 AI 줄(Agent 조각)들의 지금 상태 셈: 작업판에 있으면 그 상태, 없으면 조각의 상태(running 인데 판이 모르면 끝난 것으로). */
export function agentRunCounts(parts, boardById = null) {
  const out = { total: 0, running: 0, failed: 0, done: 0 };
  for (const p of Array.isArray(parts) ? parts : []) {
    if (p?.kind !== 'tool' || p.group !== 'agent' || !p.task?.id) continue;
    out.total += 1;
    const st = partTaskState(p, boardById);
    if (LIVE_STATES.has(st)) out.running += 1;
    else if (TROUBLE_STATES.has(st) || st === 'failed') out.failed += 1;
    else out.done += 1;
  }
  return out;
}

/** 보조 AI·백그라운드 명령 조각의 지금 작업 상태(작업판 우선). 작업 번호가 없으면 ''. */
export function partTaskState(p, boardById = null) {
  const id = p?.task?.id;
  if (!id) return '';
  const b = boardById?.get?.(id);
  if (b) return b.state;
  const own = p.task.state === 'completed' ? 'done' : p.task.state || '';
  // 판을 아는데(열어 둔 세션) 그 작업이 없으면 앱이 다시 켜졌거나 세션이 닫힌 것: 돌고 있다고 보이지 않게 끝난 것으로
  if (own === 'running' && boardById) return 'done';
  return own;
}

/**
 * 한도 기다림 카드의 글(Mac LimitWaitCard·폰 같은 카드): { title, line, subs }.
 * wait: { state, resetAt, n, platform, sub?, waitingOn? } (electron/limitWait.mjs waitView)
 */
export function limitWaitText(wait, now = Date.now()) {
  if (!wait) return { title: '', line: '', subs: '' };
  const name = shortAiName(wait.platform) || 'AI';
  const at = Number(wait.resetAt) > 0 ? clock(wait.resetAt) : '';
  const subs = Number(wait.sub) > 0 && ['scheduled', 'confirm', 'offer', 'unknown'].includes(wait.state) ? t('ai.limitWait.subs', { n: Number(wait.sub) }) : '';
  switch (wait.state) {
    case 'scheduled': {
      const left = Number(wait.resetAt) - now;
      const line = [at && t('ai.limitWait.at', { time: at }), left > 60e3 && t('ai.limitWait.left', { time: spanShort(left) }), wait.waitingOn && t('ai.limitWait.waitingOn')].filter(Boolean).join(' · ');
      return { title: t('ai.limitWait.hit', { name }), line, subs };
    }
    case 'confirm': return { title: t('ai.limitWait.confirm'), line: '', subs };
    case 'unknown': return { title: t('ai.limitWait.hit', { name }), line: t('ai.limitWait.unknown'), subs };
    case 'repeat': return { title: t('ai.limitWait.repeat'), line: '', subs: '' };
    case 'offer': return { title: t('ai.limitWait.hit', { name }), line: at ? t(Number(wait.resetAt) - now > 24 * 3600e3 ? 'ai.limitWait.offerFar' : 'ai.limitWait.offer', { time: at }) : '', subs };
    case 'cancelled': return { title: t('ai.limitWait.cancelled'), line: '', subs: '' };
    case 'running': return { title: t('ai.limitWait.resumed'), line: '', subs: '' };
    default: return { title: '', line: '', subs: '' };
  }
}
// 남은 시간: "2시간 13분" · "13분"(초는 빼고)
function spanShort(ms) {
  const m = Math.max(1, Math.round(ms / 60e3));
  return m < 60 ? t('ai.tasks.mins', { n: m }) : t('ai.duration.hour', { h: Math.floor(m / 60), m: m % 60 });
}

// 내 AI 창의 진행 조각을 화면에 그리기 전의 순수 계산(시험: test/aiPanel.test.mjs, test/aiLive.test.mjs)
// 조각 모양은 electron/ai/feed.mjs 의 맨 위 설명을 봅니다.
import { agentLabel } from './format.js';
import { FOREIGN_CHOICES, foreignChoices, foreignTitleOf } from '../../core/flowStart.mjs';
import { roomPlace } from '../../core/roomTerms.mjs';
import { t } from '../../core/i18n/index.mjs';
import { tTable } from './tTable.js';
import { waitTaskKey } from './waitCounts.js';
export { FOREIGN_CHOICES, foreignChoices };

export const emptyLive = () => ({ streamId: null, seq: 0, kind: '', startedAt: 0, parts: [], queue: [], extra: {} });

/**
 * 메인 프로세스가 보낸 진행 묶음(ai:stream)이나 처음 받은 상태(ai:live 의 live)를 지금 상태에 더합니다.
 * 바뀐 조각만 새 객체로 바꿔, 나머지 조각은 다시 그리지 않게 합니다.
 * @returns {{ state, refetch: boolean }} refetch: 글 앞부분을 놓쳐 처음 상태를 다시 받아야 함
 */
export function applyLive(state, msg) {
  if (!msg) return { state, refetch: false };
  if (msg.queue) state = { ...state, queue: msg.queue };
  // 진행과 따로 사는 범위의 상태(백그라운드 작업·다음 요청 제안·Codex 목표): 메인이 늘 전체를 보냄
  if (msg.extra) state = { ...state, extra: msg.extra };
  if (!msg.streamId) return { state, refetch: false };
  if (msg.begin) return { state: { ...state, streamId: msg.streamId, seq: msg.seq, kind: msg.kind || '', startedAt: msg.startedAt || 0, parts: [] }, refetch: false };
  if (msg.end) return { state: msg.streamId === state.streamId ? { ...emptyLive(), queue: state.queue, extra: state.extra || {} } : state, refetch: false };
  if (!msg.changes) return { state, refetch: false };
  // 처음 보는 진행의 묶음(시작 알림을 놓침): 받은 것부터 그리고, 앞부분은 다시 받습니다.
  const fresh = msg.streamId !== state.streamId;
  if (!fresh && msg.seq <= state.seq) return { state, refetch: false };
  const parts = fresh ? [] : state.parts.slice();
  const at = new Map(parts.map((p, i) => [p.id, i]));
  let refetch = fresh;
  for (const c of msg.changes) {
    const i = at.get(c.id);
    const cur = i === undefined ? null : parts[i];
    let next = c.part;
    if (c.add !== undefined) {
      const have = cur?.text || '';
      if (have.length < c.from) { refetch = true; next = { ...c.part, text: have }; }
      else next = { ...c.part, text: have.slice(0, c.from) + c.add };
    }
    if (i === undefined) { at.set(c.id, parts.length); parts.push(next); } else parts[i] = next;
  }
  return { state: { ...state, streamId: msg.streamId, seq: msg.seq, parts }, refetch };
}

/** ai:live 로 받은 처음 상태 */
export function fromSnapshot(snap, prev = emptyLive()) {
  const l = snap?.live;
  return { ...emptyLive(), queue: snap?.queue || prev.queue || [], extra: snap?.extra || prev.extra || {}, ...(l ? { streamId: l.streamId, seq: l.seq, kind: l.kind, startedAt: l.startedAt, parts: l.parts || [] } : {}) };
}

// 기록 한 줄의 조각: 새 기록은 parts, 예전 기록은 진행 글(activity)을 한 덩어리 "활동" 조각으로 보여 줍니다.
export function entryParts(e) {
  if (Array.isArray(e?.parts)) {
    // 예전 기록에는 답 뒤에 훅·알림 조각이 붙어 답 글이 조각 안에도 들어간 것이 있습니다(같은 답이 두 번 보임). 그리면서 한 번만 보이게 뺍니다.
    // 생각 칸은 보입니다(Orca·Codex 앱처럼 접힌 "생각함"). 예전 기록에는 글이 빈 생각(서명만 남은 블록)이나, 같은 생각·답과 같은 글이
    // 다시 들어간 생각 칸이 있을 수 있어 그런 칸만 뺍니다(예전에는 Claude·Codex 의 생각 칸을 모두 숨겼음).
    const said = new Set([e.text, ...e.parts.filter(p => p?.kind === 'text').map(p => p.text)].map(t => String(t || '').trim()).filter(Boolean));
    const thought = new Set();
    const keep = (p) => {
      if (p?.kind !== 'thinking') return true;
      const t = String(p.text || '').trim();
      if (!t || said.has(t) || thought.has(t)) return false;
      thought.add(t);
      return true;
    };
    const parts = e.parts.some(p => p?.kind === 'thinking') ? e.parts.filter(keep) : e.parts;
    const want = String(e.text || '').trim();
    if (!want) return parts;
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      if (p?.kind !== 'text' || p.parent) continue;
      return String(p.text || '').trim() === want ? parts.filter((_, j) => j !== i) : parts;
    }
    return parts;
  }
  return e?.activity ? [{ id: `${e.id}:activity`, kind: 'activity', text: String(e.activity) }] : [];
}

// 같은 종류의 도구 사용이 연달아 나오면 한 줄로 묶습니다(Claude Code 의 "Read 3 files" 처럼). 2개부터 묶습니다.
const GROUPABLE = new Set(['read', 'search', 'command', 'web', 'mcp', 'agent']);
export function groupParts(parts) {
  const out = [];
  for (const p of parts || []) {
    const prev = out.at(-1);
    const key = p.kind === 'tool' && GROUPABLE.has(p.group) ? `${p.group}:${p.sub ? 1 : 0}` : null;
    if (key && prev && prev.kind === 'group' && prev.key === key) prev.items.push(p);
    else if (key && prev && prev.kind === 'tool' && `${prev.group}:${prev.sub ? 1 : 0}` === key && GROUPABLE.has(prev.group)) out[out.length - 1] = { kind: 'group', key, group: p.group, id: `g:${prev.id}`, items: [prev, p] };
    else out.push(p);
  }
  return out;
}

// 묶음 이름표는 부를 때 번역해요(언어를 바꾸면 바로 따라가도록).
const DONE_KINDS = ['approval', 'read', 'search', 'command', 'edit', 'web', 'mcp', 'agent', 'hook', 'imageView', 'imageGen'];
const NOW_KINDS = ['read', 'search', 'command', 'edit', 'web', 'mcp', 'agent', 'hook', 'imageView', 'imageGen'];
const hasDone = (kind) => DONE_KINDS.includes(kind);
const doneText = (kind, n) => t(`ai.group.done.${hasDone(kind) ? kind : 'fallback'}`, { n });
const nowText = (kind) => (NOW_KINDS.includes(kind) ? t(`ai.group.now.${kind}`) : undefined);
/** 묶음 한 줄의 글: 하는 중이면 "파일을 읽는 중 · 3개", 끝났으면 "파일 3개 읽음"(실패·거절·멈춤이 있으면 따로 덧붙임) */
export function groupLabel(g) {
  const n = g.items.length;
  const count = (st) => g.items.filter((x) => x.status === st).length;
  const running = count('running') > 0;
  const base = running ? t('ai.group.nowCount', { label: nowText(g.group) || nowText('mcp'), n }) : doneText(g.group, n);
  const tail = [[count('error'), 'error'], [count('denied'), 'denied'], [count('stopped'), 'stopped']].filter(([k]) => k).map(([k, w]) => t(`ai.tail.${w}`, { n: k }));
  return [base, ...tail].join(' · ');
}
/** 묶음 머리의 표시(StatusMark): 하는 중 > 멈춤 > 실패 > 거절함 > 끝남 */
export function groupStatus(g) {
  const has = (st) => g.items.some((x) => x.status === st);
  return ['running', 'stopped', 'error', 'denied'].find(has) || 'done';
}

// 일한 조각(도구·같은 종류 묶음·고친 파일)이 글·할 일·승인·알림·생각 없이 이어지면 한 줄로 접습니다(Orca 처럼). groupParts 뒤에 2개부터 접습니다.
// 이미 답한 승인(승인함·거절함 줄)도 일의 한 부분이라 함께 접습니다. 기다리는 승인 카드는 접지 않습니다.
const WORK = new Set(['tool', 'group', 'diff']);
const settledApproval = (p) => p?.kind === 'approval' && !!p.state && p.state !== 'pending';
const isWork = (p) => WORK.has(p?.kind) || settledApproval(p);
const APPROVED = (state) => ['once', 'room', 'rule'].includes(state) || String(state).startsWith('plan-');
const firstId = (p) => (p.kind === 'group' ? p.items[0].id : p.id);
export function runParts(items) {
  const out = [];
  let run = null;
  for (const p of items || []) {
    const prev = out.at(-1);
    if (!isWork(p)) { run = null; out.push(p); } else if (run) run.items.push(p);
    else if (prev && isWork(prev)) { run = { kind: 'run', id: `run:${firstId(prev)}`, items: [prev, p] }; out[out.length - 1] = run; } else out.push(p);
  }
  return out;
}

/**
 * 묶음(group)·이어진 일(run) 줄을 지난번에 만든 줄과 같은 객체로 돌려줍니다: 안의 조각이 모두 같은 객체면 지난번 줄을 그대로 씁니다.
 * 쓰는 중인 답은 50ms 마다 조각이 붙는데, groupParts·runParts 가 그때마다 새 줄을 만들면 memo 로 감싼 줄이 답 길이만큼 다시 그려져요(PERF-w7).
 * keep: 지난번 결과(id → 줄, 이 함수가 바꿔 넣음). 처음이면 빈 Map.
 */
export function keepLines(items, keep) {
  const next = new Map();
  const same = (list) => list.map((x) => {
    if (x.kind !== 'group' && x.kind !== 'run') return x;
    const inner = x.kind === 'run' ? same(x.items) : x.items;
    const old = keep.get(x.id);
    const line = old && old.kind === x.kind && old.key === x.key && old.items.length === inner.length && old.items.every((y, i) => y === inner[i]) ? old : inner === x.items ? x : { ...x, items: inner };
    next.set(x.id, line);
    return line;
  });
  const out = same(items || []);
  keep.clear();
  for (const [id, line] of next) keep.set(id, line);
  return out;
}

// 요약에서 셀 종류: 고친 파일과 파일 수정 도구는 edit, 이름 없는 도구(other 등)는 "도구 N번 씀"(mcp)에 함께 셉니다.
const bucketOf = (p) => (p.kind === 'approval' ? 'approval' : p.kind === 'diff' || p.group === 'edit' ? 'edit' : hasDone(p.group) ? p.group : 'mcp');
const TAIL = ['error', 'denied', 'stopped'];
// 요약이 세는 조각들(답한 승인은 상태로 바꿔 셈)
function runItems(parts) {
  const asItem = (x) => (settledApproval(x) ? { ...x, status: APPROVED(x.state) ? 'done' : x.state === 'stopped' ? 'stopped' : 'denied' } : x);
  return (parts || []).flatMap((p) => (p.kind === 'group' || p.kind === 'run' ? p.items.flatMap((x) => (x.kind === 'group' ? x.items : [x])) : p.kind === 'tool' || p.kind === 'diff' || settledApproval(p) ? [p] : [])).map(asItem);
}
// 종류 → 센 것(고친 파일은 같은 파일을 한 번만). 거절한 일은 하지 않은 일이라 세지 않고 꼬리에만 둡니다(실패·멈춤은 실제로 돌았으므로 셈).
function runSeen(items) {
  const seen = new Map();
  for (const p of items) {
    if (p.kind === 'approval' && p.status !== 'done') continue;
    if (p.status === 'denied') continue;
    const b = bucketOf(p);
    if (!seen.has(b)) seen.set(b, new Set());
    seen.get(b).add(b === 'edit' ? p.file || p.target || p.id : p.id);
  }
  return seen;
}
// 거절·멈춘 승인과 그 도구(거절함·멈춤)는 같은 일 하나라 두 번 세지 않습니다(승인 줄과 도구 줄 가운데 많은 쪽).
const runCount = (items, st) => (st === 'denied' || st === 'stopped'
  ? Math.max(items.filter((x) => x.kind !== 'approval' && x.status === st).length, items.filter((x) => x.kind === 'approval' && x.status === st).length)
  : items.filter((x) => x.status === st).length);

/**
 * 끝난 일의 종류별 개수(순수, Mac 이 60개를 넘는 차례의 앞쪽 단계를 뺄 때 폰에 보내는 값). → { kinds: [[종류, 개수]…](처음 나온 순서), error, denied, stopped }
 * 폰이 countsSummary 로 자기 언어의 한 줄을 만듭니다.
 */
export function runCounts(parts) {
  const items = runItems(parts);
  return { kinds: [...runSeen(items)].map(([b, set]) => [b, set.size]), error: runCount(items, 'error'), denied: runCount(items, 'denied'), stopped: runCount(items, 'stopped') };
}
/** runCounts 의 값 → { label: "명령 4개 실행함 · 파일 3개 읽음", tail: [{ status, text }] } */
export function countsSummary(c) {
  const kinds = Array.isArray(c?.kinds) ? c.kinds : [];
  return {
    label: kinds.map(([b, n]) => doneText(b, n)).join(' · '),
    tail: TAIL.map((status) => ({ status, n: Number(c?.[status]) || 0 })).filter((x) => x.n).map(({ status, n }) => ({ status, text: t(`ai.tail.${status}`, { n }) })),
  };
}

/**
 * 이어진 일 한 줄의 요약(Mac 의 접힌 줄과 폰의 단계 줄이 함께 씀). parts: 도구·묶음·고친 파일(다른 조각은 건너뜀)
 * 끝났으면 처음 나온 순서대로 "명령 4개 실행함 · 파일 3개 읽음", 하는 중이면 label "명령을 실행하는 중"과 target(그 도구의 대상).
 * @returns {{ count, status, label, target, tail, text }} tail: 실패·거절·멈춤 수, status: 머리의 표시, text: 한 줄 글 전체
 */
export function runSummary(parts) {
  const items = runItems(parts);
  const seen = runSeen(items);
  const count = (st) => runCount(items, st);
  const now = items.findLast((x) => x.status === 'running');
  const known = now && (now.kind === 'diff' || hasDone(now.group));
  const label = now ? nowText(bucketOf(now)) : [...seen].map(([b, set]) => doneText(b, set.size)).join(' · ');
  // 이름 없는 도구는 무엇을 하는지 알 수 있게 도구 이름을 대상 자리에 둡니다.
  const target = !now ? '' : now.kind === 'diff' ? now.file || '' : now.target || (known ? '' : now.label || now.tool || '');
  const tail = TAIL.map((status) => ({ status, n: count(status) })).filter((x) => x.n).map(({ status, n }) => ({ status, text: t(`ai.tail.${status}`, { n }) }));
  const status = now ? 'running' : ['stopped', 'error', 'denied'].find((st) => count(st)) || 'done';
  return { count: items.length, status, label, target, tail, text: [label, target, ...tail.map((t) => t.text)].filter(Boolean).join(' · ') };
}

/**
 * 끝난 차례의 일을 한 줄로 접기(Codex 앱의 "Worked for 3m 12s", 순수 함수). parts: entryParts(e) 의 결과(답 글 조각은 이미 빠짐)
 * 간단히(compact)일 때만 접습니다. 보통·자세히는 지금처럼 모두 보입니다(work 가 빔).
 * 접지 않는 것(접은 줄 뒤에 원래 차례대로): 기다리는 승인 카드, 질문 카드, 오류 알림.
 * answer: 답 글(e.text)이 따로 있는지. 없으면(멈춤·실패·흐름 작업) 끝에 이어진 본 글을 지금까지의 답으로 보고 밖에 둡니다.
 * 접을 것이 없거나 생각 칸(예전 기록의 활동 칸) 하나뿐이면 접지 않습니다(접은 줄 안에 또 접은 줄 하나만 있지 않게).
 * @returns {{ work: object[], after: object[] }} work: 접은 줄 안에 그릴 조각, after: 접은 줄 아래에 그대로 둘 조각
 */
const staysOut = (p) => (p?.kind === 'approval' && p.state === 'pending') || p?.kind === 'question' || (p?.kind === 'notice' && p.tone === 'error');
export function turnFold(parts, { mode = 'compact', answer = true } = {}) {
  const list = parts || [];
  if (mode !== 'compact') return { work: [], after: list };
  // 답 글이 따로 없으면 끝에 이어진 본 글이 지금까지의 답: 그 뒤에 붙은 밖에 둘 조각·알림·훅 줄은 건너뛰고 찾습니다(건너뛴 알림·훅은 접은 일 안에 남음).
  let tail = list.length;
  let end = list.length;
  if (!answer) {
    const skip = (p) => staysOut(p) || p?.kind === 'notice' || (p?.kind === 'tool' && p.group === 'hook');
    while (end > 0 && skip(list[end - 1])) end -= 1;
    tail = end;
    while (tail > 0 && list[tail - 1]?.kind === 'text' && !list[tail - 1].parent) tail -= 1;
    if (tail === end) tail = end = list.length;
  }
  const work = [];
  const after = [];
  list.forEach((p, i) => ((i >= tail && i < end) || staysOut(p) ? after : work).push(p));
  const shown = work.filter((p) => p?.kind !== 'text' || String(p.text || '').trim());
  if (!shown.length || (shown.length === 1 && ['thinking', 'activity'].includes(shown[0].kind))) return { work: [], after: list };
  return { work, after };
}

/** 걸린 시간 "12초"·"1분 03초"·"1시간 2분"(접은 줄과 일하는 중 줄의 시계, 순수 함수). 1초보다 짧으면 "0초" */
export function elapsedText(ms) {
  const s = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  if (s < 60) return t('ai.duration.sec', { s });
  if (s < 3600) return t('ai.duration.min', { m: Math.floor(s / 60), s: String(s % 60).padStart(2, '0') });
  return t('ai.duration.hour', { h: Math.floor(s / 3600), m: Math.floor((s % 3600) / 60) });
}
/** 접은 줄의 머리글: "작업함 · 3분 12초", 걸린 시간을 모르면 "작업 과정" */
export const workLabel = (took) => (Number(took) > 0 ? t('ai.fold.worked', { time: elapsedText(Math.max(1000, took)) }) : t('ai.fold.steps'));

const SIX_HOURS = 6 * 3600e3;
/**
 * 기록 줄마다 그 차례에 걸린 시간(ms, 모르면 0)을 한 번에 셉니다(순수 함수). 줄의 took(일이 끝날 때 남긴 값)을 먼저 쓰고,
 * 없으면 바로 앞의 내 말 시각부터 이 줄 시각까지(6시간 안일 때만, 예전 기록·이어 받은 기록).
 */
export function entryTook(entries) {
  const out = new Array((entries || []).length).fill(0);
  let mine = 0;
  (entries || []).forEach((e, i) => {
    const at = Date.parse(e?.at || '') || 0;
    if (e?.type === 'me' && e.compact) return; // 대화 요약본은 내 말이 아니라 걸린 시간을 재는 시작점이 아님
    if (e?.type === 'me') { mine = at; return; }
    if (e?.type !== 'ai' && e?.type !== 'error') return;
    // 스스로 이어 온 답·요약 줄은 내 말에서 비롯한 차례가 아니라 시각으로 세지 않고, 내 말 뒤 첫 답만 세어 그 뒤 줄에 시간이 번지지 않게 합니다.
    if (e.auto || e.summary) { if (Number(e.took) > 0) out[i] = Number(e.took); return; }
    if (Number(e.took) > 0) out[i] = Number(e.took);
    // 1초도 안 되는 간격은 내 말과 답을 한꺼번에 적은 예전 기록(ACP)이라 걸린 시간이 아님
    else if (mine && at - mine >= 1000 && at - mine <= SIX_HOURS) out[i] = at - mine;
    mine = 0;
  });
  return out;
}

/**
 * 답 하나에서 바뀐 파일(답 끝의 "파일 N개 바뀜" 카드): 끝난 고친 파일 조각(parts)과 작업 전후로 폴더를 견줘 찾은 변경(changed)을 경로마다 한 줄로.
 * 같은 파일을 여러 번 고쳤으면 +/− 는 더하고, 나머지(경로·가림·열어 볼 조각)는 나중 것을 씁니다. 새로 만든 파일이면 created.
 * command: 명령으로 바뀐 파일(폴더 견주기, id 가 scan: 로 시작)이 있음(되돌리기에 잡히지 않음을 알림)
 * @returns {{ files: Array<{ key, file, path, added, removed, created, hidden, diff, part }>, added, removed, command }}
 */
export function changedFiles(parts, changed = []) {
  const by = new Map();
  let command = false;
  const add = (p, scan) => {
    if (p?.kind !== 'diff' || p.status !== 'done') return;
    const key = p.path || p.file;
    if (!key) return;
    if (scan && String(p.id || '').startsWith('scan:')) command = true;
    const was = by.get(key);
    by.set(key, {
      key, file: p.file || key, path: p.path || '', added: (was?.added || 0) + (p.added || 0), removed: (was?.removed || 0) + (p.removed || 0),
      created: !!(was?.created || p.created), hidden: !!p.hidden, diff: [was?.diff, p.diff].filter(Boolean).join('\n'), part: p,
    });
  };
  for (const p of parts || []) add(p, false);
  for (const p of changed || []) add(p, true);
  const files = [...by.values()];
  return { files, added: files.reduce((n, f) => n + f.added, 0), removed: files.reduce((n, f) => n + f.removed, 0), command };
}

/** 도구 대상 글: Codex 가 명령을 감싸 보내는 셸 껍데기(`/bin/zsh -lc "…"`)를 벗겨 실제 명령만 보입니다. */
export function shownTarget(target) {
  const t = String(target ?? '');
  // 대상 글은 120자에서 잘려 닫는 따옴표가 없을 수 있습니다(feed.mjs 의 one).
  const m = /^(?:\/\S*\/)?(?:zsh|bash|sh)\s+-l?c\s+(["'])([\s\S]*?)\1?$/.exec(t.trim());
  return m ? m[2] : t;
}

export const STATUS_LABEL = tTable('ai.status', ['running', 'error', 'denied', 'stopped'], { done: '' });

/** 생각 칸의 머리글: 하는 중이면 "생각하는 중", 끝났으면 "생각함 · N초" */
export function thinkingLabel(p, now = Date.now()) {
  if (!p.done) return t('ai.thinking.now');
  if (p.past) return t('ai.thinking.past'); // 지난 대화에서 읽어 온 생각(걸린 시간을 모름)
  const s = Math.max(1, Math.round((p.ms || 0) / 1000));
  return s >= 60 ? t('ai.thinking.mins', { m: Math.floor(s / 60), s: s % 60 }) : t('ai.thinking.secs', { s });
}

/**
 * 생각 글의 지금 제목(순수 함수): Codex 의 생각 요약은 부분마다 "**제목**" 줄로 시작합니다. 마지막 제목을 Codex 앱처럼 생각 칸 머리에 보입니다.
 * 제목이 없으면 ''. 줄 하나가 통째로 굵은 글인 것만 제목으로 봅니다(문장 안의 굵은 글은 제목이 아님).
 */
export function thinkingTitle(text) {
  const all = [...String(text || '').matchAll(/^\s*\*\*([^*\n]{1,120})\*\*\s*$/gm)];
  return all.length ? all.at(-1)[1].trim() : '';
}

/**
 * diff 글 → 줄마다 그릴 모양(순수 함수): { kind: 'hunk'|'add'|'del'|'ctx'|'meta', text, old, new }.
 * "@@ -3,7 +3,8 @@" 머리가 있으면 옛·새 줄 번호를 매기고(Claude structuredPatch·Codex unified diff·고치기 전 파일과 견준 것),
 * 번호 없는 "@@"(고친 조각만 견줌)는 건너뛴 자리 표시만, 번호는 매기지 않습니다. numbered: 번호를 매겼는지
 */
export function diffRows(text) {
  const rows = [];
  let o = 0;
  let n = 0;
  let numbered = false;
  for (const line of String(text || '').split('\n')) {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (h) {
      o = Number(h[1]); n = Number(h[2]); numbered = true;
      // 파일 맨 앞부터 시작하는 첫 묶음은 건너뛴 곳이 없어 ⋯ 줄을 두지 않습니다.
      const text = line.replace(/^@@ -\S+ \+\S+ @@\s?/, '');
      if (rows.length || o > 1 || n > 1 || text) rows.push({ kind: 'hunk', text, old: 0, new: 0 });
      continue;
    }
    if (line.startsWith('@@')) { o = 0; n = 0; rows.push({ kind: 'hunk', text: '', old: 0, new: 0 }); continue; }
    if (/^… \(/.test(line)) { rows.push({ kind: 'meta', text: line, old: 0, new: 0 }); continue; }
    const kind = line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : 'ctx';
    const body = kind === 'ctx' && !line.startsWith(' ') ? line : line.slice(1);
    rows.push({ kind, text: body, old: o && kind !== 'add' ? o : 0, new: n && kind !== 'del' ? n : 0 });
    if (o && kind !== 'add') o++;
    if (n && kind !== 'del') n++;
  }
  return { rows, numbered };
}

/** 걸린 시간 "0.4초"·"3.2초"·"1분 5초"(순수 함수) */
export function durationLabel(ms) {
  const v = Number(ms) || 0;
  if (v <= 0) return '';
  if (v < 60e3) return t('ai.duration.sec', { s: (v / 1000).toFixed(v < 10e3 ? 1 : 0) });
  return t('ai.duration.min', { m: Math.floor(v / 60e3), s: Math.round((v % 60e3) / 1000) });
}
/** 명령 칸 꼬리(순수 함수): 0이 아닌 종료 코드와 걸린 시간 "종료 1 · 3.2초". 성공(0)은 걸린 시간만(Codex 앱처럼). */
export function toolMeta(p) {
  if (p?.kind !== 'tool' || p.status === 'running') return '';
  return [Number.isInteger(p.exit) && p.exit !== 0 ? t('ai.toolExit', { code: p.exit }) : '', p.group === 'command' || p.tool === 'command' || p.tool === 'Bash' ? durationLabel(p.ms) : ''].filter(Boolean).join(' · ');
}

/** 승인 칸 결과 한 줄. timeout 은 예전 판(승인 카드가 10분 뒤 끝나던 때)의 기록을 읽을 때만 써요(지금은 기한이 없어 만들지 않음). */
export const APPROVAL_STATE = tTable('ai.approval', { pending: 'pending', once: 'once', room: 'room', rule: 'rule', deny: 'deny', timeout: 'timeout', stopped: 'stopped', 'plan-default': 'planDefault', 'plan-acceptEdits': 'planAcceptEdits' });
/** 계획 승인 칸의 결과 글: 거절은 "계속 계획" */
// codex: Codex 계획 모드의 카드(승인한 뒤 고른 것의 이름이 다름: 지금 승인 방식·자동)
const CODEX_PLAN_STATE = tTable('ai.approval', { 'plan-default': 'codexPlanDefault', 'plan-acceptEdits': 'codexPlanAuto' });
export const planStateLabel = (state, { codex = false } = {}) => (state === 'deny' ? t('ai.approval.planDeny') : state === 'timeout' ? t('ai.approval.planTimeout') : (codex && CODEX_PLAN_STATE[state]) || APPROVAL_STATE[state] || state);

/**
 * 보조 AI 안에서 한 일(parent 가 있는 조각)을 떼어 냅니다(순수 함수). → { top: 맨 위 조각, kids: Map(보조 AI 칸 id → 그 안의 조각) }
 * 보조 AI 칸이 목록에 없으면(기록이 잘린 경우) 맨 위에 그대로 둡니다.
 */
export function nestParts(parts) {
  const list = parts || [];
  const ids = new Set(list.map((p) => p.id));
  const kids = new Map();
  const top = [];
  for (const p of list) {
    if (p.parent && ids.has(p.parent)) { if (!kids.has(p.parent)) kids.set(p.parent, []); kids.get(p.parent).push(p); } else top.push(p);
  }
  return { top, kids };
}
/** 보조 AI 칸 머리의 꼬리 글: "도구 3번 · 1분 2초" */
export function agentStats(kids = [], stats = null) {
  const tools = stats?.tools || kids.filter((k) => k.kind === 'tool' || k.kind === 'diff').length;
  const ms = stats?.ms || 0;
  const time = ms >= 60e3 ? t('ai.duration.min', { m: Math.floor(ms / 60e3), s: Math.round((ms % 60e3) / 1000) }) : ms > 0 ? t('ai.duration.sec', { s: Math.round(ms / 1000) }) : '';
  return [tools ? t('ai.agentTools', { n: tools }) : '', time].filter(Boolean).join(' · ');
}

/** 승인 대기 남은 시간: "9분 12초 남음". 지금 Mac 은 기한을 싣지 않아 폰이 옛 Mac 의 요청을 보일 때만 써요(mobile Approvals.jsx). */
export function remainLabel(expiresAt, now = Date.now()) {
  if (!expiresAt) return '';
  const s = Math.max(0, Math.round((expiresAt - now) / 1000));
  return s >= 60 ? t('ai.remain.min', { m: Math.floor(s / 60), s: String(s % 60).padStart(2, '0') }) : t('ai.remain.sec', { s });
}
/** 남은 시간이 1분 이하인지(경고 색으로 보임) */
export const remainSoon = (expiresAt, now = Date.now()) => !!expiresAt && expiresAt - now <= 60e3;

/** 할 일 목록 머리글: "할 일 2/5" */
export function todoLabel(items) {
  const list = items || [];
  return t('ai.todoLabel', { done: list.filter((i) => i.status === 'done').length, total: list.length });
}

/**
 * 일하는 중 입력칸 위에 두는 할 일 줄(Codex 처럼): 진행 조각의 할 일 목록 하나를 "할 일 3/7 · 지금 하는 일"로 줄입니다. 목록이 없거나 비면 null.
 * current: 하는 중인 항목, 없으면 아직 안 한 첫 항목(모두 끝났으면 빈 글)
 */
export function todoStrip(parts) {
  const todo = [...(parts || [])].reverse().find((p) => p.kind === 'todo' && p.items?.length);
  if (!todo) return null;
  const items = todo.items;
  const done = items.filter((i) => i.status === 'done').length;
  const now = items.find((i) => i.status === 'running') || items.find((i) => i.status !== 'done');
  return { items, done, total: items.length, current: now?.text || '' };
}

/**
 * 입력칸 위 승인 칸에 모을 것: 승인 요청마다 진행 말풍선의 승인 조각을 찾고, 없으면(진행 없이 묻는 일) 요청으로 조각을 만들어 orphan 으로 표시합니다.
 * @returns {{ id: number, req: object, part: object, orphan: boolean }[]}
 */
export function dockParts(approvals, parts) {
  return (approvals || []).map((a) => {
    const part = (parts || []).find((p) => p.kind === 'approval' && p.approvalId === a.id);
    if (part) return { id: a.id, req: a, part, orphan: false };
    return {
      id: a.id, req: a, orphan: true,
      part: { id: `a${a.id}`, kind: 'approval', approvalId: a.id, tool: a.tool, ...(a.form ? { form: true, server: a.server || '' } : {}), summary: a.summary || '', state: 'pending', expiresAt: a.expiresAt || null },
    };
  });
}

/** 기다리는 요청의 종류: 'plan'(계획 승인) · 'ask'(질문·입력) · 'approval'(도구 승인) */
export function dockedWaitKind(req, part = null) {
  if (part?.plan === true || part?.tool === 'ExitPlanMode' || req?.kind === 'plan') return 'plan';
  if (req?.choice || req?.form || req?.kind === 'choice' || req?.kind === 'form') return 'ask';
  return 'approval';
}

/**
 * 승인 칸으로 올라간 요청이 기록에 남기는 한 줄(Mac DockedRow·폰 ApprovalRow 가 같은 글).
 * brief: 입력칸 위 승인 칸이 같은 요청을 보이는 동안은 조용한 한 줄("승인을 기다려요"·"답을 기다려요"·"계획 승인을 기다려요"·"승인 N건을 기다려요").
 *   무엇을 기다리는지는 승인 칸이 말하므로 대화 안에서 되풀이하지 않아요(Claude·Codex 앱과 같게, 설계 agent-activity P1·P6). 승인 칸에 없는 요청은 지금처럼 자세히.
 * 도구 승인 "승인 기다리는 중 · 명령 실행 (Bash) · 요약", 질문·입력 요청 "답 기다리는 중 · 첫 질문", 계획 "계획 승인 기다리는 중", 여럿 "승인 기다리는 중 · N건".
 * 조사가 붙은 에이전트 이름("Claude Code가")은 넣지 않아요(문장이 깨짐, 최종 검토 M2). tool: 두 앱이 각자 만든 도구 이름 글
 */
export function dockedWaitText(req, { part = null, tool = '', count = 1, brief = false } = {}) {
  const kind = dockedWaitKind(req, part);
  if (brief) return count > 1 ? t('ai.dock.briefMany', { n: count }) : t(kind === 'plan' ? 'ai.dock.briefPlan' : kind === 'ask' ? 'ai.dock.briefAsk' : 'ai.dock.brief');
  if (count > 1) return t('ai.dock.waitingMany', { n: count });
  if (kind === 'plan') return t('ai.dock.waitingPlanBare');
  if (kind === 'ask') {
    const q = String(req.questions?.find((x) => x?.question)?.question || req.message || '').replace(/\s+/g, ' ').trim();
    return q ? t('ai.dock.waitingAsk', { subject: q }) : t('ai.dock.waitingAskBare');
  }
  const summary = req?.summary || part?.summary || '';
  return t('ai.dock.waiting', { subject: `${tool}${summary ? ` · ${summary}` : ''}` });
}

/**
 * 한 목록에서 승인 칸으로 올라간 기다리는 요청이 둘 이상이면 첫 줄 하나만 "승인 기다리는 중 · N건"으로 남깁니다(하나면 null: 그대로 한 줄).
 * ids: 승인 칸에 있는 요청 번호 집합 · known(approvalId): 요청이 살아 있는지
 * @returns {{ first: string, count: number } | null}
 */
export function dockedGroup(items, ids, known = () => true) {
  const list = (items || []).filter((p) => p.kind === 'approval' && p.state === 'pending' && known(p.approvalId) && ids?.has(p.approvalId));
  return list.length > 1 ? { first: list[0].id, count: list.length } : null;
}

/** 승인 칸에서 지금 보이는 자리: 고른 번호(id)가 목록에 있으면 그 자리, 없으면 처음. 목록이 비면 -1 */
export function dockIndex(list, id) {
  if (!list.length) return -1;
  const at = list.findIndex((d) => d.id === id);
  return at >= 0 ? at : 0;
}

/** ‹ › 로 옮긴 자리(끝에서 처음으로 돌아감) */
export function dockStep(index, delta, count) {
  return count > 0 ? (((index + delta) % count) + count) % count : 0;
}

const QUEUE_WHY = new Set(['question', 'flow', 'summary', 'polish']);
/** 줄 서 있는 내 요청의 안내 한 줄. why: 지금 도는 일의 종류(activity.why: question·flow·summary·polish, 그 밖이면 까닭 없이) */
export function queueNote(item, why) {
  if (item.held) return t('ai.queue.held');
  return QUEUE_WHY.has(why) ? t('ai.queue.afterWhy', { why: t(`ai.queue.why.${why}`) }) : t('ai.queue.after');
}

// 후속 입력은 Enter로 대기시킵니다. 줄 선 요청을 지금 보내는 키는 ⌘Enter 하나예요(Shift+Enter 는 줄 바꿈, 2026-12-18 소유자 결정).
export function aiSendKey({ key, shiftKey, metaKey, ctrlKey, altKey, isComposing } = {}, { working, hasQueued, emptyDraft } = {}) {
  if (key !== 'Enter' || isComposing) return null;
  if (shiftKey) return null;
  // 일하는 중 ⌘Enter(⌃Enter): 대기열이 아니라 지금 하는 일에 이어서 보내요(Codex·Claude 앱처럼, 2026-12-18 소유자 결정). 보내기 단추와 같아요.
  // 입력칸이 비어 있고 Enter 로 줄 세운 요청이 있으면 그 요청(맨 앞)을 지금 바로 보내요.
  if (working && (metaKey || ctrlKey) && !altKey) return hasQueued && emptyDraft ? 'steerQueued' : 'now';
  return working ? 'later' : 'now';
}
export const steerFallback = () => t('ai.steerFallback');
/**
 * 대기 요청(aiLive queue 의 한 줄)을 지금 통로에 끼워 넣을 수 있는지: 끼워 넣을 수 있는 요청(canSteer)이고, 통로의 플랫폼(extra.steerAi)과 같아야 해요.
 * 대기 중에 플랫폼을 바꾼 요청은 끝난 뒤 보내요(실행부 queueAction 도 같은 것을 마지막으로 확인).
 */
export const steerFits = (item, extra) => !!item?.canSteer && (!extra?.steerAi || !item.steerAi || item.steerAi === extra.steerAi);
export const busyPlaceholder = () => t('ai.busyPlaceholder');

/**
 * 기록 줄마다 한 번만 계산해 둘 값: last(그 질문의 마지막 줄인지), unanswered(답을 받지 못한 내 말), lastMe·lastAi(다시 하기·고쳐 보내기를 붙일 줄)
 * 예전에는 줄마다 뒤쪽을 다시 훑어(400줄이면 글자 하나마다 수십만 번) 느렸습니다. 뒤에서부터 한 번만 훑습니다.
 */
export function entryFlags(entries, { working = false } = {}) {
  const n = entries.length;
  const flags = new Array(n);
  const seenQuestion = new Set();
  let answered = false;
  let lastMe = -1;
  let lastAi = -1;
  for (let i = n - 1; i >= 0; i--) {
    const e = entries[i];
    const last = !seenQuestion.has(e.questionId);
    if (['task', 'answer'].includes(e.type)) seenQuestion.add(e.questionId);
    // 넘겨받은 요청 줄(handoff)·흐름 작업 차례 줄(flowTaskId)은 상태를 따로 보여요(넘기는 중·확인 필요·할 일 줄·확인 카드). 차례가 실패하면 오류 줄이 남고,
    // 확인 카드로 이어 가는 동안(보내지 않고 멈춘 차례)에 "답을 받지 못했어요"를 붙이지 않아요.
    const unanswered = e.type === 'me' && !e.compact && !e.handoff && !e.flowTaskId && !working && !answered;
    // 차례 사이 편집 묶음(foldBgEdits 의 bgEdits 줄)은 묶기 전처럼(낱줄은 type 'ai') 뒤에 오면 그 앞의 말에 "답을 받지 못했어요"를 붙이지 않아요.
    if (['ai', 'error', 'bgEdits'].includes(e.type)) answered = true;
    // 일하는 중에 이어 넣은 말(steered)·예약 실행이 보낸 요청(scheduled)·대화 요약본(compact)은 고쳐 보내기·다시 하기의 대상이 아님(셸 줄 'shell' 은 내 말이 아니라 처음부터 빠짐)
    if (e.type === 'me' && lastMe < 0 && !e.flowTaskId && !e.steered && !e.scheduled && !e.compact) lastMe = i;
    // 마지막 답(또는 마지막 내 말이 실패한 줄): [다시 하기]를 붙입니다. 실패 줄은 내 대화 요청의 실패(userEntryId)만입니다.
    // 할 일 제안·주간 정리·질문 조사·흐름 작업의 실패에 붙이면 엉뚱하게 마지막 내 말을 다시 보내게 됩니다.
    const reply = e.type === 'ai' ? !e.flowWork && !e.summary : e.type === 'error' && !!e.userEntryId && !e.questionId && !e.flowTaskId && !e.flowWork;
    if (reply && lastAi < 0 && lastMe < 0) lastAi = i;
    flags[i] = { last, unanswered };
  }
  return { flags, lastMe, lastAi };
}

/**
 * 승인 요청을 어디에 보일지 정합니다(내 AI 의 승인·되묻는 선택지).
 * - 지금 보고 있는 방의 요청: 내 AI 창이 그 방을 보이고 있으면 말풍선 안 승인 칸만, 아니면 가운데 확인 창도 띄웁니다. 채널 선택지는 창에서, 보이는 홈 세션 선택지는 해당 대화에서 답합니다.
 * - 다른 방을 보는 동안 온 요청, 창을 닫아 둔 요청: 가운데로 끼어들지 않고 위쪽 알림 줄로만 알립니다.
 * - 서비스 봇 실행의 요청(req.svcBot): 그 봇의 [대화] 탭이 그 실행을 보이고 있으면(svcChat: { botId, runIds }) 대화 안 확인 카드에서만 답합니다(2026-12-21 소유자 결정).
 *   다른 화면에서는 지금처럼 가운데 창으로 띄웁니다.
 * @returns {{ modal: object|null, banner: object[] }}
 */
export function approvalPlacement(approvals, opts = {}) {
  const { modals, inline } = placing(approvals, opts);
  const modal = modals[0] || null;
  const banner = (approvals || []).filter((a) => a !== modal && !inline(a));
  return { modal, banner };
}
// 가운데 창으로 띄울 요청들과, 말풍선 안 칸으로 답할 요청인지 가리는 함수
function placing(approvals, { currentId = null, aiShown = false, visibleScopes = [], dismissed = new Set(), svcChat = null } = {}) {
  const visible = (a) => visibleScopes.includes(a.roomId) && !!a.roomId;
  const here = (a) => !a.roomId || a.roomId === currentId;
  const inSvcChat = (a) => !!a.svcBot && !!svcChat && a.svcBot.botId === svcChat.botId && !!svcChat.runIds?.has?.(a.svcBot.runId);
  const inline = (a) => inSvcChat(a) || visible(a) || (here(a) && aiShown && (!a.choice || a.primaryOnly));
  return { modals: (approvals || []).filter((a) => here(a) && !a.primaryOnly && !inline(a) && !dismissed.has(a.id)), inline };
}
/** 가운데 창의 "뒤에 N건이 더": 지금 창을 닫거나 답한 뒤 이어서 가운데에 뜰 요청 수(다른 방·말풍선 안 칸·닫아 둔 것은 세지 않음) */
export const approvalsAfter = (approvals, opts = {}) => Math.max(0, placing(approvals, opts).modals.length - 1);

const FILE_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];
const soloAi = (req) => (typeof req?.roomId === 'string' ? /^solo:([a-z0-9-]+):/.exec(req.roomId)?.[1] || req.ai : '');

/**
 * 요청한 쪽의 주어: 에이전트 대화면 실제 에이전트 이름("Claude Code가"), 대화방이면 "내 에이전트가".
 * 한국어는 조사까지, 영어는 조사 없이 문장 맨 앞에 오는 명사구("Your bot", "Claude Code").
 * 두 앱(Mac·폰)이 같은 말을 써요(2026-11 최종 디자인 정리).
 */
export function approvalSubject(req) {
  if (req?.svcBot) return t('ai.subject.serviceBot'); // 서비스 봇 실행의 확인(electron/serviceBots/runner.mjs, 설계안 7.7)
  if (isFlowCard(req)) return t('ai.subject.workArea');
  const ai = soloAi(req);
  if (!ai && typeof req?.roomId !== 'string') return t('ai.subject.workArea');
  const name = agentLabel(ai || req?.ai);
  return name ? t('ai.subject.agent', { name }) : t('ai.subject.agentFallback');
}

/** 남의 글이 섞인 흐름 작업 차례의 확인 카드(3a-2, core/flowStart.mjs): Mac 승인 창·폰 승인 시트가 같은 글·단추 차례. */
export const isFlowCard = (req) => req?.kind === 'flowForeign';
/** 승인 카드·창·시트의 제목: 사람이 답할 질문(두 앱 같은 글). 계획·되묻기·입력 요청은 주어를 붙인 알림 글. */
export function approvalQuestion(req) {
  if (isFlowCard(req)) return foreignTitleOf(req.flow?.foreign, t); // 다른 사람의 글 · 바깥 글(링크·문서)만, 사실에 맞는 제목
  if (req?.kind === 'svcRun') return t('ai.question.svcRun');
  if (req?.kind === 'svcPush') return t('ai.question.svcPush');
  if (req?.kind === 'plan') return t('ai.question.plan');
  if (req?.choice || req?.kind === 'choice') return t('chat.turn.aiWaitChoice', { subject: approvalSubject(req) });
  if (req?.form || req?.kind === 'form') return t('chat.turn.aiWaitForm', { subject: approvalSubject(req) });
  if (req?.tool === 'Bash' || req?.kind === 'command' || req?.act === 'command') return t('ai.question.command');
  if (req?.tool === 'Write') return t('ai.question.write');
  if (req?.kind === 'file' || req?.act === 'file' || FILE_TOOLS.includes(req?.tool)) return t('ai.question.edit');
  if (req?.outside) return t('ai.question.outside');
  if (req?.server) return t('ai.question.mcp');
  return t('ai.question.tool');
}

/**
 * 알림 줄·부제에 넣을 대화 제목: 에이전트 대화 앞의 "에이전트 · "(예전 "홈 · ")를 떼고,
 * 첫 요청 글로 지은 이름에 섞인 경로("… /private/tmp/…")는 경로 앞에서 끊어요. 경로뿐이면 그대로 둬요.
 */
export function approvalRoomName(req) {
  // 저장된 대화 제목의 앞머리("에이전트 · ")를 읽는 것이라 한국어를 그대로 둬요.
  // 영어로 지은 제목의 앞머리("Agent · ", 예전 "Home · ")도 같이 떼요(최종 검토 M5).
  const title = String(req?.roomTitle || '').replace(/\s+/g, ' ').trim().replace(/^(에이전트|홈|Agent|Home)\s*·\s*/, ''); // hangul-ok: phase 3 (reads a stored room title)
  const cut = title.replace(/\s+(?:~|\.{1,2})?\/\S.*$/, '').replace(/[\s,.:·]+$/, '');
  return cut || title;
}

const waitKey = (x) => (x.choice ? 'chat.turn.aiWaitChoice' : x.form ? 'chat.turn.aiWaitForm' : 'chat.turn.aiWaitApproval');
/**
 * 위쪽 알림 줄의 글 한 줄(U-008, 두 앱 같은 글).
 *  · 작업 하나: "Claude Code가 승인을 기다려요 · ‘대화 제목’"(지금 보는 대화면 제목 없이). 같은 작업의 요청 여러 건은 작업 하나로 봐요.
 *  · 작업 여럿: "다른 작업 {n}개가 승인·답을 기다려요 · ‘첫 작업 이름’"(currentId 가 있으면 지금 연 작업은 빼고 세요),
 *    currentId 가 없으면(폰) "작업 {n}개가 …". 작업 열쇠는 lib/waitCounts.js waitTaskKey(수 세기와 같은 규칙).
 * 긴 제목은 CSS 말줄임으로 줄여요.
 */
/** 위쪽 승인 띠에 올릴 요청: 지금 보는 방(또는 에이전트 작업)과 관련된 것만(방이 없는 요청 포함). 다른 방의 요청은 종·막대 배지·홈 카드로 알려요(2026-12 점검 M-04). */
export const approvalsHere = (list, currentId) => (list || []).filter((a) => !a.roomId || a.roomId === currentId);

export function approvalBannerText(list, currentId) {
  const first = list?.[0];
  if (!first) return '';
  const cur = currentId == null ? null : String(currentId);
  const keys = [...new Set(list.map(waitTaskKey))];
  if (keys.length === 1) {
    const here = waitTaskKey(first) === cur || !first.roomId;
    const name = here ? '' : approvalRoomName(first) || t(typeof first.roomId === 'string' ? 'ai.banner.agentTask' : 'ai.banner.otherPlace');
    const base = t(waitKey(first), { subject: approvalSubject(first) });
    return name ? t('ai.banner.in', { base, name }) : base;
  }
  const others = cur == null ? keys : keys.filter((k) => k !== cur);
  const firstOther = list.find((x) => others.includes(waitTaskKey(x)));
  const name = (firstOther && approvalRoomName(firstOther)) || '';
  return t(cur == null ? 'ai.banner.tasks' : 'ai.banner.otherTasks', { n: others.length, name });
}

/**
 * 질문 카드(조각 kind 'question')의 한 질문에 대한 답(Mac·폰이 함께 씀, 순수 함수).
 * raw: 그 질문의 답(글, 여러 개면 글 목록이나 쉼표로 이은 글). 보기 이름과 맞는 것은 picked, 맞지 않는 글은 typed(직접 입력)로 나눕니다.
 * @returns {{ picked: string[], typed: string, none: boolean }}
 */
export function questionAnswer(q, raw) {
  const labels = (q?.options || []).map((o) => o.label);
  if (raw === undefined || raw === null || (Array.isArray(raw) && !raw.length) || (typeof raw === 'string' && !raw.trim())) return { picked: [], typed: '', none: true };
  const whole = Array.isArray(raw) ? raw.map(String) : [String(raw)];
  if (whole.every((x) => labels.includes(x.trim()))) return { picked: whole.map((x) => x.trim()), typed: '', none: false };
  // Claude 는 여러 개 고른 답을 쉼표로 이어 보냅니다("A. 바로 결정용,B. AI 심판 말놀이"). 조각이 모두 보기면 고른 것으로 봅니다.
  if (q?.multi && whole.length === 1) {
    const pieces = whole[0].split(',').map((x) => x.trim()).filter(Boolean);
    if (pieces.length > 1 && pieces.every((x) => labels.includes(x))) return { picked: pieces, typed: '', none: false };
  }
  return { picked: [], typed: whole.join(', '), none: false };
}
export const QUESTION_STATE_LABEL = tTable('ai.questionState', ['asking', 'answered', 'skipped', 'stopped']);

// 답을 조용히 보이는 계산(간단히 보기, 도는 중과 끝난 뒤가 같음). Mac(AiParts·AiChat)과 폰(ProgressCard)이 함께 써요.
// 조각 모양은 electron/ai/feed.mjs, 작업판 모양은 electron/ai/taskBoard.mjs 의 맨 위 설명을 봅니다. 플랫폼 이름은 보지 않아요: 온 조각과 작업판만 봐서
// Claude·Codex·ACP 가 같은 길이고, 주지 않는 것(할 일·맡은 이·멈추는 길)은 그 자리만 비어요.
//  · flowTurn: AI 가 쓴 글은 모두 그대로, 글 사이에 한 일만 한 줄  · stepRows: 그 한 줄을 펼친 목록
//  · progressCard: 할 일과 그 일을 맡은 보조 에이전트  · nowDoing·nowSteps: 하는 중 줄의 글과 누르면 보일 일
// 시험: test/turnProgress.test.mjs
import { t } from '../../core/i18n/index.mjs';
import { APPROVAL_STATE, STATUS_LABEL, failNote, linePics, madePics, nestParts, partName, runCounts, shownTarget, staysOut, toolMeta } from './aiParts.js';
import { LIVE_STATES, TROUBLE_STATES, isEndedNote, ownTaskState, partTaskState, spent, stateWord, taskNote, taskTail, trayView } from './aiTasks.js';
import { waitsForMe } from './aiDoing.js';
import { agentRefOf, agentRefOfTask } from './agentPane.js';
import { firstLine } from './agentDetail.js';
import { foldOf } from './steerOrder.js';
import { stepLabel } from '../../electron/ai/toolSteps.mjs';
import { shownOutput, shownStatus } from '../../electron/ai/denyText.mjs';
import { joinAsks, markRefused, refusedIn, splitAsks } from './askRows.js';

export const CARD_ROWS = 5; // 카드에 바로 보이는 보조 에이전트 줄 수. 넘으면 "N개 더 보기"

/** 줄 이름이 그 일을 하지 않았다고 이미 말하는지("거절함 · npm test", stepRows 의 refusedRow) */
export const saysState = (name, p) => ['denied', 'blocked'].includes(shownStatus(p)) && String(name || '').startsWith(`${STATUS_LABEL[shownStatus(p)]} · `);
const isWork = (p) => p?.kind === 'tool' || p?.kind === 'diff';
const isAgent = (p) => p?.kind === 'tool' && p.group === 'agent';
// 대화에 그대로 보일 것: 글, 기다리는 승인·질문·답한 계획, 주의와 오류 알림
const inTalk = (p) => (p.kind === 'text' && !p.sub) || staysOut(p) || (p.kind === 'notice' && ['warn', 'error', 'bad'].includes(p.tone));
// 간단히 보기에서 조용히 넘길 것
const hush = (p) => p.kind === 'thinking' || p.kind === 'notice' || (p.kind === 'tool' && p.group === 'hook' && ['done', 'running'].includes(shownStatus(p)));
const blank = (p) => (p?.kind === 'text' || p?.kind === 'activity') && !String(p.text || '').trim();
// 같은 일을 다시 했는지 견주는 값(실패한 명령을 고쳐 다시 돌린 것까지는 알 수 없어 같은 대상만 봄)
const sameWork = (p) => `${p.kind}:${p.group || ''}:${p.kind === 'diff' ? p.path || p.file || '' : p.target || p.input || p.id}`;

// 셈을 이어 한 줄로(영어는 둘째부터 소문자로 시작: "Read 2 files, ran 1 command")
const joined = (list) => (list.length ? list.reduce((a, b) => t('ai.did.and', { a, b })) : '');

// 답한 승인 줄: 바로 앞의 일과 헷갈리지 않게 무엇이라 답했는지부터("승인함 · 클릭 · localhost:7970"). 계획 승인은 제 글이 있어요
const answered = (p) => (p.kind === 'approval' && !String(p.state).startsWith('plan-') && APPROVAL_STATE[p.state] ? [['room', 'rule'].includes(p.state) ? APPROVAL_STATE.once : APPROVAL_STATE[p.state], firstLine(p.summary || (p.control ? p.tool : '') || '')].filter(Boolean).join(' · ') : '');

/** 실패했지만 뒤에 같은 일을 다시 해서 된 조각들 */
function recovered(list) {
  const ok = new Map();
  list.forEach((p, i) => { if (isWork(p) && p.status === 'done') ok.set(sameWork(p), i); });
  return new Set(list.filter((p, i) => isWork(p) && shownStatus(p) === 'error' && ok.get(sameWork(p)) > i));
}

// 맡기는 호출은 끝났어도 보조 에이전트·백그라운드 명령은 아직 도는지
const goingOn = (p, boardById) => p?.status === 'running' || LIVE_STATES.has(partTaskState(p, boardById));

/** 끝난 일의 셈 한 줄: "파일 8개 읽음, 명령 5개 실행, 1개 실패". 보조 에이전트 안에서 한 일, 아직 도는 일, 다시 해서 된 실패는 말하지 않아요. */
export function didSummary(parts, boardById = null) {
  const { top } = nestParts(splitAsks(markRefused(parts || [])));
  const back = recovered(top);
  const c = runCounts(top.filter((p) => !goingOn(p, boardById)));
  const tail = [['error', c.error - back.size], ['denied', c.denied], ['blocked', c.blocked], ['stopped', c.stopped]].filter(([, n]) => n > 0);
  const list = [...c.kinds.map(([kind, n]) => t(`ai.did.${kind}`, { n })), ...tail.map(([k, n]) => t(`ai.tail.${k}`, { n }))];
  return joined(list);
}

/**
 * 끝난 일의 셈: 한 파일만 고쳤으면 "cart.js 고침"과 줄 수, 그 밖은 종류마다 센 글.
 * 생각만 했거나 아직 도는 일만 있으면 label 이 비어요(하는 일은 맨 아래 한 줄이 말해요).
 */
export function foldLine(parts, boardById = null) {
  const over = (parts || []).filter((p) => p && p.status !== 'running');
  const work = over.filter(isWork);
  const edits = work.filter((p) => p.kind === 'diff' && p.status === 'done');
  if (edits.length && edits.length === work.length && new Set(edits.map((p) => p.path || p.file)).size === 1) {
    const sum = (k) => edits.reduce((n, p) => n + (Number(p[k]) || 0), 0);
    return { label: t('ai.did.edited', { name: String(edits[0].file || edits[0].path || '').split('/').pop() }), added: sum('added'), removed: sum('removed') };
  }
  return { label: didSummary(parts, boardById), added: 0, removed: 0 };
}

/**
 * 한 차례를 대화처럼(Claude 앱과 같게, 2026-12-30 소유자): AI 가 쓴 글은 하나도 접지 않고 온 차례대로 모두 보이고, 글과 글 사이에 한 일만 한 줄로 접어요.
 * 도는 중(live)과 끝난 뒤, Mac 과 폰이 모두 이 규칙 하나예요.
 * → [{ kind: 'show', id, parts }(그대로 그릴 것: 글, 기다리는 승인·질문·답한 계획·주의와 오류 알림) | { kind: 'steps', id, parts, n(일 묶음의 순번), …stepsLine }
 *    | { kind: 'pics', id, parts, images }(바로 앞 일이 만든 그림: 답의 일부라 접지 않고 그 자리에 크게, madePics)]
 * 찍은 화면·읽은 그림은 낸 일의 줄 오른쪽 끝에 작게 둬요(stepsLine 의 images, 2027-01-01 소유자: Claude 앱처럼).
 * 그리지 않는 것(자세히 보기에서 보여요): 생각, 잘 끝난 훅, 참고 알림(대화 줄임·한도에 가까움). 이것뿐인 차례면 알림을 보여요.
 * now: 마지막 말 뒤의 일을 하는 중 줄이 맡음(눌러서 봐요, nowSteps). 그 줄이 없으면 끝난 일만 한 줄로 보여요.
 * 할 일도 도는 중에는 카드가 맡고, 끝난 차례는 마지막 목록을 끝의 줄에 넣어요.
 */
export function flowTurn(parts, { boardById = null, live = false, now = false } = {}) {
  const { all, blocks, todo } = blocksOf(parts);
  if (now && atEnd(blocks)) blocks.pop(); // 말이 이어지면 그때 줄이 돼요
  if (!live && todo?.items?.length) {
    const last = blocks.findLast((b) => b.kind === 'steps');
    if (last) last.parts.push(todo); else blocks.push({ kind: 'steps', id: todo.id, parts: [todo] });
  }
  let n = -1; // 일 묶음의 순번(펼침 열쇠). 아직 보이지 않는 묶음도 세어, 앞 줄이 나중에 생겨도 펼친 줄이 밀리지 않아요
  const out = blocks.flatMap((b) => {
    if (b.kind !== 'steps') return [b];
    n += 1;
    const line = stepsLine(b.parts, { boardById, live });
    return line ? [{ ...b, ...line, n }] : [];
  });
  const notices = out.length || live ? [] : all.filter((p) => p.kind === 'notice');
  return notices.length ? [{ kind: 'show', id: notices[0].id, parts: notices }] : out;
}

// 마지막 말 뒤의 일이라 하는 중 줄이 맡는지. 그림을 냈으면 그 일의 줄을 흐름에 둬요(그림이 그 줄에 있어요)
const atEnd = (blocks) => blocks.at(-1)?.kind === 'steps' && !linePics(blocks.at(-1).parts).length;

// 온 차례대로 글과 그 사이의 일로 나눔(할 일은 따로)
function blocksOf(parts) {
  const all = (parts || []).filter((p) => p && !blank(p));
  const { top, kids } = nestParts(joinAsks(all));
  const blocks = [];
  let todo = null;
  for (const p of top) {
    if (p.kind === 'todo') { todo = p; continue; }
    const kind = inTalk(p) ? 'show' : hush(p) ? '' : 'steps';
    if (!kind) continue;
    const mine = [p, ...(kids.get(p.id) || [])];
    const pics = kind === 'steps' ? madePics(mine) : []; // 딸린 보조 에이전트 도구의 그림도
    // 그림을 만든 일은 그 줄 바로 아래에 그림을 두고 흐름을 이어요(2027-01-01 소유자: 그림은 대화 중간 제자리에). 만든 일이 잇달면 한 줄·한 그림 줄로 모아요
    if (pics.length && blocks.at(-1)?.kind === 'pics' && blocks.at(-2)?.kind === 'steps') {
      blocks.at(-2).parts.push(...mine);
      blocks.at(-1).parts.push(...mine.filter((x) => madePics([x]).length));
      blocks.at(-1).images = madePics(blocks.at(-1).parts);
      continue;
    }
    if (blocks.at(-1)?.kind === kind) blocks.at(-1).parts.push(...mine);
    else blocks.push({ kind, id: p.id, parts: mine });
    if (pics.length) blocks.push({ kind: 'pics', id: `${p.id}:pics`, parts: mine.filter((x) => madePics([x]).length), images: [...pics] });
  }
  return { all, blocks, todo };
}

/** 하는 중 줄을 누르면 보일 일: 마지막 말 뒤에 하고 있는 것(도는 것까지). 아직 없으면 바로 앞에 한 것. 이 차례에 한 일이 없으면 빈 목록 */
export const nowSteps = (parts) => nowTail(parts)?.parts || [];
/** nowSteps 와 그 묶음의 순번(n, flowTurn 과 같음)·마지막 말 뒤인지(last: 아니면 흐름에 이미 한 줄로 있어요). 한 일이 없으면 null */
export function nowTail(parts) {
  const { blocks } = blocksOf(parts);
  const steps = blocks.filter((b) => b.kind === 'steps');
  return steps.length ? { parts: steps.at(-1).parts, n: steps.length - 1, last: atEnd(blocks) } : null;
}

/**
 * 이어서 한 일의 접은 한 줄(대화와 보조 에이전트 칸이 함께 씀). 보일 일이 없으면(생각뿐이거나 아직 도는 중) null
 * → { label, added, removed, only, failed, note, images }
 *   label: 일이 하나면 무엇을 했는지("설정 파일 확인"·"kubectl 사용함"·"cart.js 고침"), 여럿이면 셈("명령 2개 실행, 파일 1개 읽음, 1개 실패")
 *   only: 일이 하나뿐이면 그 줄(stepRows). 목록을 거치지 않고 바로 열어요 · failed: 이름만으로는 실패를 알 수 없는 줄 · note: 이름 뒤 흐린 글(보조 에이전트의 시간, 할 일 수)
 *   images: 줄 오른쪽 끝에 작게 둘 그림(linePics). 그림이 먼저 온 일은 아직 도는 중이어도 줄로 보여요
 */
export function stepsLine(parts, { boardById = null, live = false } = {}) {
  const images = linePics(parts), all = stepRows(parts, { boardById, withTodo: !live }), over = live ? all.filter((r) => !r.running) : all;
  const rows = over.length || !images.length ? over : all;
  if (!rows.length) return null;
  const only = rows.length === 1 ? rows[0] : null;
  if (only) return { added: 0, removed: 0, note: '', ...onlyLine(only, boardById), only, failed: only.failed, images };
  const line = foldLine(parts, boardById);
  const going = rows.filter((r) => r.running).length;
  return { ...line, label: line.label || (going ? t('ai.live.agents', { n: going }) : t('ai.fold.steps')), note: '', only, failed: false, images };
}
function onlyLine(r, boardById) {
  const p = r.part || r.parts[0];
  if (r.kind === 'agent') return { label: r.name, note: [t('ai.did.agentName'), r.running ? stateWord(r.state) : r.end].filter(Boolean).join(' · ') };
  if (r.kind === 'todo') return { label: r.name, note: r.end };
  if (!isWork(p) || saysState(r.name, p) || ['command', 'browser', 'control', 'hook'].includes(p.group)) return { label: r.name };
  if (r.failed) return { label: [r.sub, r.name].filter(Boolean).join(' · ') };
  if (p.group === 'read') return { label: t('ai.did.readOne', { name: String(r.name).split('/').pop() }) };
  if (p.group === 'mcp') return { label: t('ai.did.used', { name: r.name }) };
  const line = foldLine(r.parts, boardById);
  return { ...line, label: line.label || r.name };
}

/** 지난번과 같은 덩어리는 같은 객체로(글이 흘러나오는 동안 앞의 글·줄을 다시 그리지 않게). keep: 번호 → 덩어리(이 함수가 바꿔 넣음) */
export function keepBlocks(blocks, keep) {
  const out = blocks.map((b) => {
    const old = keep.get(b.id);
    return old && old.kind === b.kind && old.n === b.n && old.label === b.label && old.added === b.added && old.removed === b.removed && old.failed === b.failed && old.note === b.note
      && !!old.only === !!b.only && old.only?.running === b.only?.running && old.only?.end === b.only?.end && old.parts.length === b.parts.length && old.parts.every((p, i) => p === b.parts[i]) ? old : b;
  });
  keep.clear();
  for (const b of out) keep.set(b.id, b);
  return out;
}

// 파일 하나를 고쳤거나 그림 하나를 만들고 본 조각이면 그 파일(누르면 파일 칸), 아니면 ''
const fileOf = (p) => (p?.status !== 'done' ? '' : p.kind === 'diff' ? p.path || p.file || '' : p.group === 'imageView' || p.group === 'imageGen' ? p.path || '' : '');

const tookOf = (p, board) => {
  if (board?.startedAt) return LIVE_STATES.has(board.state) ? 0 : (board.endedAt || 0) - board.startedAt;
  const end = p.task?.endedAt || p.endedAt || 0;
  return end && p.startedAt ? end - p.startedAt : p.stats?.ms || p.ms || 0;
};

/**
 * 접은 한 줄을 펼친 목록: 한 일마다 한 줄(차례대로). 생각·잘 끝난 훅·참고 알림은 넣지 않아요(자세히 보기에서 보여요).
 * 승인한 요청은 그 도구의 줄에 들어 있어요(askRows.js). 거절한 일은 하지 않은 일이라 "거절함 · npm test", 앱·설정·훅이 막은 일은 "막힘 · .env" 한 줄이에요.
 * → [{ id, kind, name, sub, end, failed, running, parts, part? }]
 *   kind: 'agent'(누르면 보조 에이전트 칸) · 'file'(고친 파일 하나, 누르면 파일 칸) · 'todo' · 'parts'(누르면 그 자리에서 자세히)
 *   sub: 이름 뒤 흐린 글(무엇을 했는지: "파일 읽기") · end: 오른쪽 짧은 글(걸린 시간) · why: 실패한 까닭 한 줄(브라우저·컴퓨터 사용) · parts: 펼치면 보일 조각(보조 에이전트 안의 일까지)
 * withTodo: 끝난 차례(카드가 없음)는 마지막 할 일 목록도 한 줄로.
 */
export function stepRows(parts, { boardById = null, withTodo = false } = {}) {
  const { top, kids } = nestParts(joinAsks((parts || []).filter((p) => p && !blank(p))));
  const back = recovered(top);
  const refused = refusedIn(top);
  const inside = (p) => [p, ...(kids.get(p.id) || [])];
  const rows = [];
  const base = (p, extra) => ({ id: `w:${p.id}`, kind: 'parts', name: '', sub: '', end: '', failed: false, why: '', running: false, parts: inside(p), ...extra });
  const nameOf = (p) => (p.kind === 'diff' ? p.file : partName(p) || stepLabel(p) || p.tool);
  let todo = null;
  for (const p of top) {
    if (hush(p)) continue;
    if (p.kind === 'todo') { todo = p; continue; }
    if (refused(p)) { rows.push(base(p, { name: [STATUS_LABEL[shownStatus(p)] || STATUS_LABEL.denied, nameOf(p)].filter(Boolean).join(' · ') })); continue; }
    if (isAgent(p)) {
      const board = boardById?.get?.(p.task?.id) || null;
      const state = partTaskState(p, boardById) || (p.status === 'error' ? 'failed' : p.status === 'done' ? 'done' : p.status);
      const took = tookOf(p, board);
      rows.push(base(p, { id: `a:${p.id}`, kind: 'agent', part: p, state, name: shownTarget(p.target) || stepLabel(p), failed: TROUBLE_STATES.has(state) && state !== 'stopped', running: LIVE_STATES.has(state), end: took >= 1000 ? spent(took) : '' }));
      continue;
    }
    const failed = p.status === 'error';
    const again = failed && back.has(p);
    const name = isWork(p) ? nameOf(p) : answered(p) || firstLine(p.text || p.summary || '') || t('ai.fold.steps');
    const verb = p.kind === 'diff' ? t('chat.approval.tools.edit') : p.kind === 'tool' && !['browser', 'control'].includes(p.group) ? stepLabel(p) : '';
    rows.push(base(p, { name, ...(fileOf(p) ? { kind: 'file', part: p } : {}), sub: verb && verb !== name ? verb : '', failed, why: failed ? failNote(p) : '', running: p.status === 'running', end: again ? t('ai.did.again') : p.status === 'running' ? STATUS_LABEL.running : toolMeta(p) }));
  }
  if (withTodo && todo?.items?.length) rows.push(base(todo, { id: 'todo', kind: 'todo', name: t('ai.did.todo'), end: `${todo.items.filter((x) => x.status === 'done').length}/${todo.items.length}` }));
  return rows;
}

/** 지난번에 만든 줄과 내용이 같으면 같은 객체로(새 조각이 붙을 때 펼친 목록의 앞선 줄을 다시 그리지 않게). keep: 번호 → 줄(이 함수가 바꿔 넣음) */
export function keepRows(rows, keep) {
  const out = rows.map((r) => {
    const old = keep.get(r.id);
    return old && ['kind', 'name', 'sub', 'end', 'failed', 'why', 'running', 'state', 'part'].every((k) => old[k] === r[k]) && old.parts.length === r.parts.length && old.parts.every((p, i) => p === r.parts[i]) ? old : r;
  });
  keep.clear();
  for (const r of out) keep.set(r.id, r);
  return out;
}

/** 마지막 할 일 조각 */
const lastTodo = (parts) => (parts || []).findLast((p) => p?.kind === 'todo' && p.items?.length) || null;

/**
 * 맨 아래 한 줄의 하는 일: 하는 중인 할 일에 하는 말("…견주는 중", 플랫폼이 준 doing)이 있으면 그 글, 없으면 지금 도는 도구의 글(label) 그대로.
 * 내 답(승인·질문)을 기다리는 동안은 바꾸지 않아요.
 */
export function nowDoing(parts, label = '') {
  if (waitsForMe(parts)) return label;
  const run = lastTodo(parts)?.items.filter((x) => x.status === 'running') || [];
  return (run.length === 1 && run[0].doing) || label;
}

const fromBoard = (x) => ({
  id: x.id, kind: x.kind, title: x.title || t(x.kind === 'agent' ? 'ai.did.agentName' : x.kind === 'repeat' ? 'ai.tasks.kind.repeat' : 'ai.did.bgName'), agent: x.agent || '', note: x.kind === 'repeat' ? taskTail(x) : taskNote(x), state: x.state, startedAt: x.startedAt || 0, endedAt: x.endedAt || 0,
  depth: x.depth || 0, stop: LIVE_STATES.has(x.state) ? x.id : '', ref: x.kind === 'agent' ? agentRefOfTask(x) : null, task: x,
});
const fromPart = (p, last) => ({
  id: p.task?.id || p.id, kind: 'agent', title: shownTarget(p.target) || stepLabel(p) || t('ai.did.agentName'), agent: '', note: p.note || (last ? partName(last) || stepLabel(last) : ''), state: 'running', startedAt: p.startedAt || 0, endedAt: 0,
  depth: 0, stop: p.task?.stop ? p.task.id : '', ref: agentRefOf(p), task: null,
});

/**
 * 할 일 카드의 자료. 할 일(마지막 할 일 조각)과 지금 도는 일(작업판의 줄 + 작업판이 모르는 도는 보조 에이전트 조각: Codex·ACP)을 이어요.
 * 맡은 이(owner)가 보조 에이전트의 이름·종류와 같으면 그 항목, 아니면 하는 중인 항목이 하나뿐일 때 그 아래, 그 밖은 카드 아래(rows).
 * 개발 서버 같은 백그라운드 명령(bg)은 어느 할 일의 것인지 알 수 없어 할 일에 붙이지 않고 카드 아래에 따로 두며, [모두 멈추기]도 보조 에이전트만이에요(보조 에이전트가 띄운 명령은 그 아래).
 * last: 앞 차례의 조각(waitingParts). 이 차례가 아직 할 일을 말하지 않았으면 남은 할 일을 이어 보여요
 * since: 내 마지막 말의 시각(그 뒤에 실패한 것만 trouble 에) · dismissed: 닫은 줄 번호 · boardKnown: 열어 둔 세션의 작업판을 받았는지(없는 일은 끝난 것)
 * → { title, items: [{ text, doing, status, rows }], done, total, rows, bg, trouble, live, stoppable } 또는 보일 것이 없으면 null
 */
export function progressCard(parts, { board = null, boardKnown = false, now = Date.now(), since = 0, dismissed = null, last = null } = {}) {
  const { top, view, live, over } = liveRows(parts, { board, boardKnown, now, dismissed });
  // 실패·한도·멈춤: 작업판의 줄(내 마지막 말 뒤) + 작업판이 모르는 보조 에이전트 조각(Codex·ACP, 이 차례의 것). 다시 시켜 잘 끝난 것은 빼요
  const trouble = [...view.trouble.filter((x) => (Number(x.endedAt) || 0) > (Number(since) || 0)).map(fromBoard), ...over.filter((r) => TROUBLE_STATES.has(r.state) && !r.again)];
  const before = lastTodo(last);
  const todo = lastTodo(top) || (before?.items.some((x) => x.status !== 'done') ? before : null);
  if (!todo && !live.length && !trouble.length) return null;
  const items = (todo?.items || []).map((x) => ({ text: x.text, doing: x.doing || '', status: x.status, owner: x.owner || '', rows: [] }));
  const running = items.filter((x) => x.status === 'running');
  const { agents, bg } = splitLive(live);
  const rows = [];
  const at = new Map(); // 부모 줄을 따라 같은 자리로
  for (const r of agents) {
    const own = r.depth && at.get(r.task?.parent) ? at.get(r.task.parent) : items.find((x) => x.owner && x.status !== 'done' && [r.agent, r.title, r.id].includes(x.owner));
    const place = own?.rows || (running.length === 1 && !running[0].owner ? running[0].rows : rows);
    at.set(r.id, { rows: place });
    place.push(r);
  }
  const lead = rows.length ? rows : bg.length ? bg : trouble; // 할 일이 없는 카드의 제목
  return {
    title: lead.length && !lead.some((r) => r.kind === 'agent') ? t('ai.did.bgTitle') : t('ai.did.agentTitle'),
    items, done: items.filter((x) => x.status === 'done').length, total: items.length, rows, bg, trouble, live: live.length, stoppable: stopIds(agents),
  };
}

/** 도는 줄을 보조 에이전트(와 그것이 띄운 일)와 따로 도는 백그라운드 작업으로 → { agents, bg } */
export function splitLive(live) {
  const agents = [];
  const bg = [];
  const inside = new Set();
  for (const r of live || []) {
    const mine = r.kind === 'agent' || (r.depth > 0 && inside.has(r.task?.parent));
    if (mine) inside.add(r.id);
    (mine ? agents : bg).push(r);
  }
  return { agents, bg };
}
/** [모두 멈추기]가 멈출 것: 보조 에이전트만(개발 서버 같은 명령은 하나씩 멈춰요) */
export const stopIds = (rows) => (rows || []).filter((r) => r.kind === 'agent').map((r) => r.stop).filter(Boolean);

const shallow = (a, b) => a === b || (!!a && !!b && typeof a === 'object' && typeof b === 'object' && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => a[k] === b[k]));
const sameRow = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => a[k] === b[k] || ((k === 'task' || k === 'ref') && shallow(a[k], b[k])));
/** 지난번 카드와 내용이 같은 줄·할 일·카드는 지난번 객체 그대로(글이 한 조각씩 올 때마다 카드를 다시 그리지 않게) */
export function keepCard(card, before) {
  if (!card || !before) return card;
  const old = new Map([before.rows, before.bg, before.trouble, ...before.items.map((x) => x.rows)].flat().map((r) => [r.id, r]));
  const list = (rows, was) => {
    const next = rows.map((r) => { const o = old.get(r.id); return o && sameRow(r, o) ? o : r; });
    return was && next.length === was.length && next.every((r, i) => r === was[i]) ? was : next;
  };
  const items = card.items.map((x, i) => { const o = before.items[i]; const y = { ...x, rows: list(x.rows, o?.rows) }; return shallow(y, o) ? o : y; });
  const next = { ...card, rows: list(card.rows, before.rows), bg: list(card.bg, before.bg), trouble: list(card.trouble, before.trouble), stoppable: shallow(card.stoppable, before.stoppable) ? before.stoppable : card.stoppable,
    items: items.length === before.items.length && items.every((x, i) => x === before.items[i]) ? before.items : items };
  return shallow(next, before) ? before : next;
}

const NO_ROWS = new Map();
const sameName = (title, target) => { const [a, b] = [title, target].map((x) => String(x || '').replace(/\s+/g, ' ').trim()); return !!b && (a === b || (b.length >= 100 && a.startsWith(b))); }; // 조각의 이름은 더 짧게 잘려 있음
/**
 * 작업판이 모르는 보조 에이전트 조각(Codex·ACP, 막 맡겨 아직 번호가 없는 Claude). 한 에이전트는 한 번만:
 * - 도구 번호 없이 먼저 오른 작업판 줄(background_tasks_changed 가 task_started 보다 먼저 와요)은 이름이 같은, 아직 번호가 없는 조각과 같은 일이에요
 * - 도는 Codex 자식에게 말을 더 걸거나 닫는 호출은 같은 자식(thread)이라 따로 세지 않아요(실패한 호출은 까닭을 보이려고 남김).
 *   같은 자식을 가리키는 칸이 여럿이면 도는 칸, 어떻게 끝났는지 아는 칸(task), 첫 칸 순으로 하나만 보여요
 */
function unboarded(top, board) {
  const agents = top.filter((p) => p.kind === 'tool' && p.group === 'agent');
  const known = new Set((board || []).flatMap((x) => [x?.id, x?.toolUseId]).filter(Boolean));
  const linked = new Set(agents.map((p) => p.task?.id).filter(Boolean));
  const bare = (board || []).filter((x) => x?.kind === 'agent' && !x.toolUseId && !x.parent && LIVE_STATES.has(x.state) && !linked.has(x.id));
  const mine = agents.filter((p) => !known.has(p.id) && !known.has(p.ref) && !known.has(p.task?.id));
  const whoOf = (p) => p.thread || p.task?.id || '';
  const rank = (p) => (ownTaskState(p) === 'running' ? 2 : p.task ? 1 : 0);
  const pick = new Map(); // 자식 → 보일 칸
  for (const p of mine) { const who = whoOf(p); if (who && (!pick.has(who) || rank(p) > rank(pick.get(who)))) pick.set(who, p); }
  return mine.filter((p) => {
    const who = whoOf(p);
    if (who && pick.get(who) !== p && (p.status !== 'error' || p.task?.id)) return false;
    const i = p.status === 'running' && !p.task?.id ? bare.findIndex((x) => sameName(x.title, p.target)) : -1;
    if (i >= 0) bare.splice(i, 1);
    return i < 0;
  });
}
// 지금 도는 일: 작업판의 줄 + 작업판이 모르는 도는 보조 에이전트 조각
function liveRows(parts, { board, boardKnown, now, dismissed }) {
  const { top, kids } = nestParts((parts || []).filter(Boolean));
  const view = trayView(board, { now, dismissed, showFg: true });
  const others = unboarded(top, board);
  const going = (p) => goingOn(p, boardKnown ? NO_ROWS : null); // others 는 판에 없는 것뿐
  const row = (p) => fromPart(p, (kids.get(p.id) || []).findLast(isWork));
  // 실패했지만 뒤에 같은 일을 다시 맡겨 잘 끝남
  const again = (p) => others.slice(others.indexOf(p) + 1).some((q) => q.target === p.target && q.status === 'done' && !going(q) && !TROUBLE_STATES.has(partTaskState(q, null)));
  return { top, view, live: [...view.live.map(fromBoard), ...others.filter(going).map(row)], over: others.filter((p) => !going(p)).map((p) => {
    const own = partTaskState(p, null) || (p.status === 'error' ? 'failed' : p.status);
    const state = LIVE_STATES.has(own) ? 'done' : own;
    return { ...row(p), state, startedAt: 0, took: tookOf(p, null), note: state === 'failed' ? firstLine(shownOutput(p)) : '', stop: '', again: again(p) };
  }).filter((r) => !(TROUBLE_STATES.has(r.state) && dismissed?.has(r.id))) };
}

/**
 * 폰의 "지금 하는 일" 판: 도는 일(live)과 끝난 일(done). 실패·멈춤·한도로 끝난 것은 까닭과 함께 맨 위에 두고, 나머지는 막 끝난 것부터.
 * → { live: [보조 에이전트 줄], bg: [따로 도는 백그라운드 작업], done: [줄 + took] } (줄 모양은 progressCard 와 같음)
 */
export function nowList(parts, { board = null, boardKnown = false, now = Date.now(), dismissed = null } = {}) {
  const { view, live, over } = liveRows(parts, { board, boardKnown, now, dismissed });
  const ended = (x) => ({ ...fromBoard(x), took: x.startedAt && x.endedAt ? x.endedAt - x.startedAt : 0 });
  const bad = (r) => TROUBLE_STATES.has(r.state);
  const { agents, bg } = splitLive(live);
  return { live: agents, bg, done: [...view.trouble.map(ended), ...over.filter(bad), ...[...view.recent, ...view.ended].map(ended), ...over.filter((r) => !bad(r)).reverse()] };
}

/** 마지막 내 말 뒤의 차례가 어떻게 끝났는지: 'done' · 'stopped'(사람이 멈춤) · 'failed' · ''(답 줄이 아직 없음) */
export function endedAs(entries) {
  const list = entries || [];
  const e = list.slice(list.findLastIndex((x) => x?.type === 'me') + 1).findLast((x) => x?.type === 'ai' || x?.type === 'error');
  return !e ? '' : e.type === 'ai' ? 'done' : e.stopped ? 'stopped' : 'failed';
}
/** 차례가 끝나 작업판과 조각이 함께 비었을 때 열어 둔 판에 남길 것: 마지막에 보던 줄을 그 차례가 끝난 모습(endedAs)으로 */
export const overRows = (n, state = 'done') => (n ? { live: [], bg: [], done: [...[...n.live, ...n.bg].map((r) => ({ ...r, state, note: '', stop: '' })), ...n.done] } : n);
/**
 * 연 채로 둔 판이 그릴 줄. last: 앞서 돌려준 것(처음은 {}) → { seen: 마지막에 보던 일, how: 그 일이 끝난 모습, shown: 지금 그릴 것 }
 * 보던 일이 모두 끝나 비면 끝난 모습으로 남기고, 한 번 정해진 모습은 다음 차례가 어떻게 끝나든 새 일이 보일 때까지 그대로예요.
 */
export function heldRows(last, rows, entries) {
  if (rows.live.length + rows.bg.length + rows.done.length) return { seen: rows, how: '', shown: rows };
  const how = last.how || endedAs(entries);
  return { seen: last.seen, how, shown: overRows(last.seen, how || 'done') };
}
/** 차례가 끝난 뒤 열어 둔 판에 남은 한 일: 돌던 단계는 그 차례가 끝난 모습(endedAs)으로 */
export const endedSteps = (parts, how = 'done') => (parts || []).map((p) => (p?.status === 'running' ? { ...p, status: how === 'done' ? 'done' : 'stopped' } : p));
/** 연 채로 둔 판이 그릴 지금 하는 일(heldRows 와 같은 규칙) → { seen, how, shown, over: 끝난 차례의 것인지 } */
export function heldSteps(last, steps, entries) {
  if (steps.length) return { seen: steps, how: '', shown: steps, over: false };
  if (!last.seen?.length) return last;
  const how = last.how || endedAs(entries);
  return { seen: last.seen, how, shown: endedSteps(last.seen, how || 'done'), over: true };
}

/**
 * 연 채로 둔 판이 본 조각의 마지막 모습 → { map: 번호 → 조각, live: 지금 도는 차례의 번호들 }. last: 앞서 돌려준 것
 * 차례가 끝나면 돌던 조각을 끝난 모습으로 바꿔 둬서, 다음 차례가 시작돼도 보던 명령이 다시 "하는 중"이나 옛 출력으로 돌아가지 않아요.
 */
export function sawParts(last, parts, entries) {
  const now = joinAsks(parts || []);
  const live = new Set(now.map((p) => p.id));
  const map = new Map(last?.map);
  const how = live.size ? 'done' : endedAs(entries); // 빈 사이 없이 다음 차례가 시작했으면 앞 차례는 끝난 것
  if (how) for (const [id, p] of map) if (p.status === 'running' && !live.has(id)) map.set(id, endedSteps([p], how)[0]);
  for (const p of now) map.set(p.id, p);
  return { map, live };
}
// 끝난 차례의 기록에 남은 그 명령의 결과(폰의 기록 조각은 원래 번호를 ref 로 가져요, electron/remoteAi.mjs slimTurnParts)
const recorded = (entries, p) => {
  if (p.group !== 'command') return null;
  for (let i = (entries || []).length - 1; i >= 0; i--) {
    const r = entries[i]?.parts?.find?.((x) => x?.ref === p.id && x.kind === p.kind);
    if (r) return Object.fromEntries(['status', 'input', 'output', 'exit', 'ms'].filter((k) => r[k] !== undefined).map((k) => [k, r[k]]));
  }
  return null;
};
/** 누른 때의 조각들을 지금 아는 모습으로(sawParts). 끝난 차례의 조각이 도는 채로 남지 않고, 끝나며 온 결과는 기록에서 이어요 */
export const freshParts = (saw, parts, entries) => (parts || []).map((p) => {
  const n = saw && (saw.live.has(p.id) || p.status === 'running') ? saw.map.get(p.id) : null;
  const cur = n && n.kind === p.kind && n.target === p.target ? n : p;
  if (cur === n && saw.live.has(p.id)) return cur;
  const rec = recorded(entries, cur);
  return rec ? { ...cur, ...rec } : cur.status === 'running' ? endedSteps([cur], endedAs(entries) || 'done')[0] : cur;
});

/** 지금 도는 보조 에이전트의 수(상태 줄). 할 일 카드·"지금 하는 일" 판이 세는 것과 같은 줄에서 세요 */
export const liveAgents = (parts, { board = null, boardKnown = !!board } = {}) => liveRows(parts, { board, boardKnown, now: Date.now(), dismissed: null }).live.filter((r) => r.kind === 'agent').length;

/** 많은 줄은 5줄까지만(하나를 숨기려고 "더 보기" 줄을 쓰지는 않음) → { rows, more } */
export function cardRows(rows, all = false) {
  const list = rows || [];
  return all || list.length <= CARD_ROWS + 1 ? { rows: list, more: 0 } : { rows: list.slice(0, CARD_ROWS), more: list.length - CARD_ROWS };
}

// 다음에 스스로 이어 답할 것을 알리는 짧은 중간 안내("세 작업을 백그라운드에서 돌리고 있어요"). 길거나 목록·코드가 든 답, 되돌리기·출처처럼 그 줄에 딸린 것이 있는 답은 접지 않아요.
const BLOCKS = /\n\s*\n|^\s*(?:[-*#>|]|\d+\.)\s|```/m;
/**
 * 보조 에이전트를 맡겨 두고 기다리며 끝낸 답인지: 그 답의 마지막 일이 보조 에이전트이고, 답이 끝난 때 그 가운데 하나라도 돌고 있었음.
 * 개발 서버 같은 백그라운드 명령만 도는 답이나 맡긴 뒤에 다른 일을 더 한 답은 진짜 답일 수 있어 기다린 것으로 보지 않아요(애매하면 답을 보이는 쪽).
 */
export function waited(e) {
  const work = (e?.parts || []).filter((p) => isWork(p) && !p.parent && p.group !== 'hook');
  if (work.at(-1)?.group !== 'agent') return false;
  const at = Date.parse(e.at || '') || 0;
  return work.some((p) => p.group === 'agent' && (p.task?.state === 'running' || Number(p.task?.endedAt) > at));
}
const interim = (e) => e?.type === 'ai' && !e.flowWork && !e.summary && !e.rewound && !e.partial && !e.undo && !(Array.isArray(e.changed) ? e.changed.length : e.changed) && // 폰은 바뀐 파일의 수만 받아요
  !e.bgEdits?.length && !e.refs?.length && !e.handoff && !e.turnParts
  && String(e.text || '').length <= 200 && !BLOCKS.test(String(e.text || '')) && waited(e);

/** 중간 안내의 조각(안내 글까지)을 뒤 차례 앞에 붙일 수 있게. 번호가 겹치면(차례마다 다시 세는 글·생각) 앞 차례의 줄 번호를 붙여요. */
export function carriedParts(e, next = []) {
  const taken = new Set(next.map((p) => p?.id));
  const list = [...(e.parts || [])];
  const text = String(e.text || '').trim();
  if (text && !list.some((p) => p?.kind === 'text' && String(p.text || '').trim() === text)) list.push({ id: 'said', kind: 'text', text });
  // 도구 번호는 AI 가 준 것이라 그대로 두고(보조 에이전트 칸이 그 번호로 찾음), 폰의 짧은 번호(p1…)처럼 겹칠 때만 바꾸며 원래 번호는 ref 에 남겨요.
  const id = (p) => (['tool', 'diff'].includes(p.kind) && !taken.has(p.id) ? p.id : `${e.id}/${p.id}`);
  const now = new Map(list.filter(Boolean).map((p) => [p.id, id(p)]));
  return list.filter(Boolean).map((p) => {
    const from = carriedFrom.get(p) || (e.id != null && p.id !== 'said' ? { entry: String(e.id), id: String(p.id) } : null);
    const out = now.get(p.id) === p.id && (!p.parent || !now.has(p.parent) || now.get(p.parent) === p.parent) ? p
      : { ...p, id: now.get(p.id), ...(p.kind === 'tool' ? { ref: p.ref || p.id } : {}), ...(p.parent ? { parent: now.get(p.parent) || p.parent } : {}),
        ...(p.call ? { call: now.get(p.call) || p.call } : {}), ...(p.calls ? { calls: p.calls.map((x) => now.get(x) || x) } : {}) };
    if (from && !carriedFrom.has(out)) carriedFrom.set(out, from);
    return out;
  });
}
// 앞 답 줄에서 이어 온 조각이 원래 있던 줄과 번호 { entry, id }(폰이 펼칠 때 그 줄에서 나머지를 받아요, mobile/src/ui/stepData.js).
// 조각 객체를 바꾸지 않게(같은 조각은 다시 그리지 않음) 옆에 둬요. 여러 번 이어도 처음 줄을 가리켜요
const carriedFrom = new WeakMap();
export const carriedOrigin = (p) => (p && typeof p === 'object' ? carriedFrom.get(p) || null : null);

const joinedOf = new WeakMap(); // 마지막 줄 → 합친 줄(기록이 바뀌어도 같은 객체라 다시 그리지 않음)
/**
 * 간단히 보기: 백그라운드 일이 끝나 스스로 이어 답한 차례(auto)를 앞의 중간 안내와 한 답으로 합쳐요. 안내는 접은 줄 안으로 들어가고, 걸린 시간은 두 차례의 일한 시간을 더해요(기다리며 쉰 시간은 빼고).
 * 되풀이가 울려 온 답(autoBy)은 앞 답을 잇는 것이 아니라 합치지 않아요.
 * joined: 안으로 들어간 줄들의 번호(찾아가기가 합친 줄로 가게)
 */
export function joinAuto(entries) {
  const out = [];
  for (const e of entries || []) {
    const before = out.at(-1);
    if (e?.type !== 'ai' || e.auto !== true || e.autoBy || e.rewound || e.partial || !interim(before)) { out.push(e); continue; }
    const old = joinedOf.get(e);
    if (old?.from === before) { out[out.length - 1] = old.row; continue; }
    const parts = e.parts || [];
    const row = { ...e, auto: false, foldKey: foldOf(before), parts: [...carriedParts(before, parts), ...parts], ...(e.turnParts ? { turnParts: [...carriedParts(before, e.turnParts), ...e.turnParts] } : {}),
      took: (Number(before.took) || 0) + (Number(e.took) || 0), joined: [...(before.joined || []), before.id],
      // 폰의 줄인 기록: 앞에서 뺀 단계 수와 결과 그림(참조)도 이어요
      ...(before.partsDropped ? { partsDropped: before.partsDropped + (e.partsDropped || 0) } : {}), ...(before.images?.length ? { images: [...before.images, ...(e.images || [])] } : {}),
      ...(before.questions?.length ? { questions: [...before.questions, ...(e.questions || [])] } : {}) }; // 앞에서 뺀 단계의 질문 카드(답도 거기에만 있어요)
    joinedOf.set(e, { from: before, row });
    out[out.length - 1] = row;
  }
  return out;
}

/**
 * 지금 도는 차례가 스스로 이어 답하는 차례(auto, 진행 모습이 알려 줌)이고 기록의 마지막 줄이 그 앞의 중간 안내면 그 줄 → 도는 답의 접은 줄 안으로 옮겨요. 아니면 null.
 * 맨 아래 시계는 앞 차례가 일한 시간(took)을 더해 세요(끝난 뒤의 "N분 동안 작업함"과 같은 셈).
 */
export const liveCarry = (rows, auto) => (auto === true && interim((rows || []).at(-1)) ? rows.at(-1) : null);
/** 할 일 카드에 이어 보일 앞 차례의 조각: 보조 에이전트를 기다리며 쉬는 동안과 이어 답하는 차례의 첫 할 일이 오기 전까지 카드가 비지 않게. 아니면 null */
export const waitingParts = (rows, { on = false, auto = false } = {}) => { const e = (rows || []).findLast((x) => !isEndedNote(x)); return (!on || auto) && e?.type === 'ai' && !e.rewound && waited(e) ? e.parts : null; };
/** 합친 줄까지 보고 그 번호의 줄이 화면에서 어느 줄인지 */
export const rowIdOf = (rows, id) => (rows || []).find((e) => e.id === id || e.joined?.includes(id))?.id || id;

const CARD_ITEMS = 8;
/** 할 일이 아주 많으면(8개 넘음) 끝난 것은 마지막 하나만, 남은 것은 모두 8줄까지 → { items, more } */
export function cardItems(items, all = false) {
  const list = items || [];
  if (all || list.length <= CARD_ITEMS + 1) return { items: list, more: 0 };
  const at = list.findIndex((x) => x.status !== 'done');
  const from = Math.max(0, Math.min((at < 0 ? list.length : at) - 1, list.length - CARD_ITEMS));
  return { items: list.slice(from, from + CARD_ITEMS), more: list.length - CARD_ITEMS };
}

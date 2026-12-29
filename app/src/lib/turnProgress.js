// 도는 차례를 조용히 보이는 계산(간단히 보기, 설계 design/agent-progress 셋째·넷째 판). Mac(AiParts·AiChat)과 폰(ProgressCard)이 함께 써요.
// 조각 모양은 electron/ai/feed.mjs, 작업판 모양은 electron/ai/taskBoard.mjs 의 맨 위 설명을 봅니다. 플랫폼 이름은 보지 않아요: 온 조각과 작업판만 봐서
// Claude·Codex·ACP 가 같은 길이고, 주지 않는 것(할 일·맡은 이·멈추는 길)은 그 자리만 비어요.
//  · quietTurn: 지난 일 한 줄과 늘 보일 것(마지막 말 하나, 승인·질문·오류)  · stepRows: 그 한 줄을 펼친 목록
//  · progressCard: 할 일과 그 일을 맡은 보조 에이전트  · nowDoing: 맨 아래 한 줄  · doneLabel: 끝난 뒤 한 줄
// 시험: test/turnProgress.test.mjs
import { t } from '../../core/i18n/index.mjs';
import { APPROVAL_STATE, STATUS_LABEL, failNote, groupLabel, groupParts, groupStatus, nestParts, partName, runCounts, shownTarget, staysOut, thinkingLabel, thinkingTitle } from './aiParts.js';
import { LIVE_STATES, TROUBLE_STATES, isEndedNote, ownTaskState, partTaskState, spent, taskNote, taskTail, trayView } from './aiTasks.js';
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
const blank = (p) => (p?.kind === 'text' || p?.kind === 'activity') && !String(p.text || '').trim();
// 글과 굵은 글 표시만 뺀 한 줄 이름(**제목**·`이름`)
const plain = (text) => firstLine(text).replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').trim();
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
 * 보조 에이전트 칸의 접힌 한 줄(글과 글 사이에 한 일): 한 파일만 고쳤으면 "cart.js 고침"과 줄 수, 그 밖은 끝난 일의 셈, 생각만 했으면 "생각 2번".
 * 아직 도는 일만 있으면 label 이 비어요(하는 일은 맨 아래 한 줄이 말해요).
 */
export function foldLine(parts, boardById = null) {
  const over = (parts || []).filter((p) => p && p.status !== 'running');
  const work = over.filter(isWork);
  const edits = work.filter((p) => p.kind === 'diff' && p.status === 'done');
  if (edits.length && edits.length === work.length && new Set(edits.map((p) => p.path || p.file)).size === 1) {
    const sum = (k) => edits.reduce((n, p) => n + (Number(p[k]) || 0), 0);
    return { label: t('ai.did.edited', { name: String(edits[0].file || edits[0].path || '').split('/').pop() }), added: sum('added'), removed: sum('removed') };
  }
  const thoughts = over.filter((p) => p.kind === 'thinking' && p.done).length;
  return { label: didSummary(parts, boardById) || (thoughts ? t('ai.agentLog.thoughts', { n: thoughts }) : ''), added: 0, removed: 0 };
}

/**
 * 도는 차례의 조각을 지난 일(past, 한 줄로 접음)과 늘 보일 것(shown)으로 나눠요. shown: AI 가 마지막으로 한 말 하나 + 기다리는 승인·질문·답한 계획·오류(차례 그대로).
 * 할 일 조각은 카드(progressCard)가 보여 주니 어느 쪽에도 넣지 않아요. label: 접은 줄의 글(접을 것이 없으면 '')
 * hold(holdTurn): 위로 올려 읽는 중. 보이던 글을 접지 않고, 그 뒤에 온 것은 more 에 차례대로 이어요.
 */
export function quietTurn(parts, { boardById = null, hold = null } = {}) {
  const list = joinAsks((parts || []).filter((p) => p && p.kind !== 'todo' && !blank(p)));
  const last = list.findLast((p) => p.kind === 'text' && !p.parent);
  const stays = (p) => p === last || (staysOut(p) && !p.parent);
  if (hold) return heldTurn(list, { boardById, hold, stays });
  const past = [];
  const shown = [];
  for (const p of list) (stays(p) ? shown : past).push(p);
  return { ...foldedPast(past, boardById), shown };
}

// 접은 줄 하나: 접힌 조각과 그 글. 생각만 막 시작했으면 접을 것이 없어요(맨 아래 줄이 "생각하는 중"이라고 말함)
function foldedPast(past, boardById) {
  if (!past.some((p) => p.kind !== 'thinking' || p.done)) return { past: [], label: '' };
  const thought = past.findLast((p) => p.kind === 'thinking' && p.done);
  return { past, label: didSummary(past, boardById) || (thought && past.every((p) => p.kind === 'thinking') ? thinkingLabel(thought) : t('ai.fold.steps')) };
}

/**
 * 위로 올려 읽기 시작한 때의 모습(읽는 동안 접지 않으려고, 2026-12-24). segs: 그때 그려져 있던 조각 묶음들.
 * → { known: 그때 있던 조각 번호, shown: 화면에 보인 조각 번호 }. shown 은 읽는 동안 quietTurn 이 새로 보인 것을 더해 가요. 놓아주는 때는 lib/turnHold.js 가 정해요.
 */
export function holdTurn(segs) {
  const all = (segs || []).map((parts) => parts || []);
  return { known: new Set(all.flat().map((p) => p?.id)), shown: new Set(all.flatMap((parts) => quietTurn(parts).shown.map((p) => p.id))) };
}

// 읽는 동안: 보이던 글은 그대로 두고, 새로 한 일은 그 글 아래에 제 줄로 접어요(위의 줄을 늘리거나 줄이지 않아 읽던 자리가 움직이지 않음).
// more: 그 뒤의 묶음들 [{ id, past, label, shown }]. 보조 에이전트 안의 일은 그 에이전트가 있는 묶음에 둬요.
function heldTurn(list, { boardById, hold, stays }) {
  const groups = [{ id: '', past: [], shown: [] }];
  const home = new Map(); // 조각 번호 → 묶음
  let reading = false;    // 보이던 글을 지났는지: 그 뒤의 말은 한꺼번에 와도 모두 보임
  for (const p of list) {
    const keep = stays(p) || hold.shown.has(p.id) || (reading && p.kind === 'text' && !p.parent && !hold.known.has(p.id));
    let g = groups.at(-1);
    if (p.parent && home.has(p.parent)) g = home.get(p.parent);
    else if (!keep && hold.known.has(p.id)) g = groups[0];
    else if (!keep && g.shown.length) { g = { id: p.id, past: [], shown: [] }; groups.push(g); }
    (keep ? g.shown : g.past).push(p);
    home.set(p.id, g);
    if (keep) { hold.shown.add(p.id); reading = true; }
  }
  const [first, ...more] = groups.map((g) => ({ ...g, ...foldedPast(g.past, boardById) }));
  return { past: first.past, shown: first.shown, label: first.label, more };
}

// 말 하나에 딸린 일의 짧은 셈: "파일 3개" · "파일 3개, 명령 2개" · 종류가 셋 이상이면 "단계 9개"
function shortCount(work) {
  const { kinds: all, error } = runCounts(work);
  const kinds = all.filter(([kind]) => kind !== 'approval'); // 승인은 줄에 적지 않아요
  const n = kinds.reduce((sum, [, k]) => sum + k, 0);
  const list = kinds.length > 2 ? [t('ai.did.steps', { n })] : kinds.map(([kind, k]) => t(`ai.did.short.${kind}`, { n: k }));
  return joined([...list, ...(error ? [t('ai.tail.error', { n: error })] : [])]);
}

// 파일 하나를 고쳤거나 그림 하나를 만들고 본 조각이면 그 파일(누르면 파일 칸), 아니면 ''
const fileOf = (p) => (p?.status !== 'done' ? '' : p.kind === 'diff' ? p.path || p.file || '' : p.group === 'imageView' || p.group === 'imageGen' ? p.path || '' : '');
const shortName = (p) => p.file || shownTarget(p.path) || '';

const tookOf = (p, board) => {
  if (board?.startedAt) return LIVE_STATES.has(board.state) ? 0 : (board.endedAt || 0) - board.startedAt;
  const end = p.task?.endedAt || p.endedAt || 0;
  return end && p.startedAt ? end - p.startedAt : p.stats?.ms || p.ms || 0;
};

/**
 * 지난 일 한 줄을 펼친 목록. AI 가 한 말 하나와 그 뒤의 일이 한 줄이고(이름은 말의 첫 줄), 말 없이 이어진 일은 같은 종류끼리 한 줄, 보조 에이전트는 늘 제 줄.
 * 승인한 요청은 그 도구의 줄에 들어 있어요(askRows.js). 거절한 일은 하지 않은 일이라 세지도 묶지도 않고 "거절함 · npm test" 한 줄이에요. 앱·설정·훅이 막은 일도 같은 모양의 "막힘 · .env"예요(말에 딸렸으면 그 말의 줄 바로 뒤).
 * → [{ id, kind, name, sub, end, failed, running, parts, part? }]
 *   kind: 'agent'(누르면 보조 에이전트 칸) · 'file'(고친 파일 하나, 누르면 파일 칸) · 'todo' · 'parts'(누르면 그 자리에서 자세히)
 *   sub: 이름 뒤 흐린 글(파일 이름) · end: 오른쪽 짧은 글 · why: 실패한 까닭 한 줄(브라우저·컴퓨터 사용) · parts: 펼치면 보일 조각(보조 에이전트 안의 일까지)
 * withTodo: 끝난 차례(카드가 없음)는 마지막 할 일 목록도 한 줄로.
 */
export function stepRows(parts, { boardById = null, withTodo = false } = {}) {
  const { top, kids } = nestParts(joinAsks((parts || []).filter((p) => p && !blank(p))));
  const back = recovered(top);
  const refused = refusedIn(top);
  const inside = (list) => list.flatMap((p) => [p, ...(kids.get(p.id) || [])]);
  const rows = [];
  let said = null; // 지금 말 { part, work: [], no: 거절한 일 }
  let loose = []; // 말 없이 이어진 일
  const base = (id, extra) => ({ id, kind: 'parts', name: '', sub: '', end: '', failed: false, why: '', running: false, parts: [], ...extra });
  const oneFile = (work) => { const files = new Set(work.map(fileOf)); return work.length && files.size === 1 && !files.has('') ? work.at(-1) : null; };
  const nameOf = (p) => (p.kind === 'diff' ? p.file : partName(p) || stepLabel(p) || p.tool);
  const refusedRow = (p) => base(`w:${p.id}`, { name: [STATUS_LABEL[shownStatus(p)] || STATUS_LABEL.denied, nameOf(p)].filter(Boolean).join(' · '), parts: inside([p]) });
  const flushSaid = () => {
    if (!said) return;
    const { part, work, no } = said;
    const bad = work.filter((p) => p.status === 'error');
    const again = bad.length > 0 && work.length <= 3 && bad.every((p) => back.has(p));
    const failed = again || (work.at(-1)?.status === 'error' && !back.has(work.at(-1)));
    const file = failed ? null : oneFile(work);
    const long = String(part.text).trim() !== firstLine(part.text);
    rows.push(base(`s:${part.id}`, {
      name: plain(part.text) || t('ai.fold.steps'), failed, why: failed ? failNote(...work) : '', running: work.some((p) => p.status === 'running'),
      ...(file ? { kind: 'file', part: file, sub: shortName(file) } : {}),
      end: again ? t('ai.did.again') : failed || file ? '' : shortCount(work.filter((p) => p.status !== 'running')),
      parts: inside(long || !work.length ? [part, ...work] : work),
    }), ...no.map(refusedRow));
    said = null;
  };
  const flushLoose = () => {
    for (const g of groupParts(loose, refused)) {
      if (refused(g)) { rows.push(refusedRow(g)); continue; }
      const items = g.kind === 'group' ? g.items : [g];
      const status = g.kind === 'group' ? groupStatus(g) : g.status;
      const again = status === 'error' && items.every((p) => p.status !== 'error' || back.has(p));
      const file = fileOf(g) ? g : null;
      const name = g.kind === 'group' ? (status === 'running' ? groupLabel(g) : t(`ai.did.${g.group}`, { n: items.length }))
        : isWork(g) ? nameOf(g) : g.kind === 'thinking' ? g.title || thinkingTitle(g.text) || thinkingLabel(g)
          : answered(g) || firstLine(g.text || g.summary || '') || t('ai.fold.steps');
      rows.push(base(`w:${items[0].id}`, { name, ...(file ? { kind: 'file', part: file } : {}), failed: status === 'error', why: status === 'error' ? failNote(...items) : '', running: status === 'running', end: again ? t('ai.did.again') : '', parts: inside(items) }));
    }
    loose = [];
  };
  const flush = () => { flushSaid(); flushLoose(); };
  let todo = null;
  for (const p of top) {
    if (p.kind === 'todo') { todo = p; continue; }
    if (p.kind === 'text') { flush(); said = { part: p, work: [], no: [] }; continue; }
    if (p.kind === 'tool' && p.group === 'agent' && !refused(p)) {
      flush();
      const board = boardById?.get?.(p.task?.id) || null;
      const state = partTaskState(p, boardById) || (p.status === 'error' ? 'failed' : p.status === 'done' ? 'done' : p.status);
      const took = tookOf(p, board);
      rows.push(base(`a:${p.id}`, { kind: 'agent', part: p, state, name: shownTarget(p.target) || stepLabel(p), failed: TROUBLE_STATES.has(state) && state !== 'stopped', running: LIVE_STATES.has(state), end: took >= 1000 ? spent(took) : '', parts: inside([p]) }));
      continue;
    }
    if (said && isWork(p)) (refused(p) ? said.no : said.work).push(p);
    else { flushSaid(); loose.push(p); }
  }
  flush();
  if (withTodo && todo?.items?.length) rows.push(base('todo', { kind: 'todo', name: t('ai.did.todo'), end: `${todo.items.filter((x) => x.status === 'done').length}/${todo.items.length}`, parts: [todo] }));
  return rows;
}

/** 펼치거나 눌러도 더 볼 것이 없는 일인지: 생각만 있고 그 글이 없을 때(폰은 생각 글을 받지 않아요). 누르는 줄로 그리지 않아요. */
export const noMore = (parts) => !!parts?.length && parts.every((p) => p.kind === 'thinking' && !String(p.text || '').trim());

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

/** 끝난 차례의 접은 줄: "6분 24초 동안 작업함", 걸린 시간을 모르면 "작업 과정" */
export const doneLabel = (took) => (Number(took) > 0 ? t('ai.did.worked', { time: spent(Math.max(1000, took)) }) : t('ai.fold.steps'));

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
  return list.filter(Boolean).map((p) => (now.get(p.id) === p.id && (!p.parent || !now.has(p.parent) || now.get(p.parent) === p.parent) ? p
    : { ...p, id: now.get(p.id), ...(p.kind === 'tool' ? { ref: p.ref || p.id } : {}), ...(p.parent ? { parent: now.get(p.parent) || p.parent } : {}),
      ...(p.call ? { call: now.get(p.call) || p.call } : {}), ...(p.calls ? { calls: p.calls.map((x) => now.get(x) || x) } : {}) }));
}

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

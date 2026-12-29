import { supportsAgentWork, whenText } from './format.js';
// 작업 흐름 화면의 판단(docs/flow-design.md 6절): 진행 줄 문구, 단계·할 일 보기, 넘기기 확인 글, 내 차례·알림 문구.
// 화면(components/FlowBar.jsx, FlowPanel.jsx)은 여기서 만든 값을 그리기만 합니다.
import { STAGE_ROLES_MAX, advanceState, advanceTurn, canActOnStage, claimOf, flowBasis, oldApp, roleKey, roleLabel, roleText, roomStages, stageOwnerId, stageAssignees, stageClaims, stageClosing, stageLabelOf, stageMode, stageNumber, stageResponders, stageRoles, taskCreator } from './stages.js';
import { plainPreview } from '../../electron/plainText.mjs';
import { flowStartRow, flowStartText } from '../../core/flowStart.mjs';
import { josa } from '../../core/roomTerms.mjs';
import { has, i18nFor, t } from '../../core/i18n/index.mjs';
import { LOCALES } from '../../core/i18n/packs.mjs';
import { tTable } from './tTable.js';

export const OPEN_STATUS = ['todo', 'doing', 'waiting'];
export const TASK_STATUS = tTable('flow.taskStatus', ['todo', 'doing', 'waiting', 'done', 'dropped']);
// 저장된 단계 이름(서버·메인이 준 글자)을 화면에 보일 이름으로: 기본 단계 이름은 보는 사람의 언어로, 직접 쓴 이름은 그대로.
const shownStage = (label) => stageLabelOf({ label }, t);
// 단계의 담당 역할들을 화면에 보일 이름으로(기본 역할은 보는 사람의 언어로).
const shownRoles = (stage) => stageRoles(stage).map((r) => roleLabel(r, t));
export const STAGE_STATE = tTable('flow.stageState', ['done', 'now', 'next']);
// 내 AI 흐름 상태(방 구성원 줄의 flow) 가운데 사람이 확인해야 하는 것
const REVIEW = ['plan_review', 'result_review'];
// 담당자가 여럿일 때 진행 줄에 올릴 흐름의 우선순위(앞에 있을수록 먼저)
// start_wait(3a-2): 할 일이 왔지만 담당자가 [시작]하기를 기다림(바로 시작하지 않음)
const FLOW_ORDER = ['working', 'result_review', 'plan_review', 'start_wait', 'planning'];

const oneLine = (s, max = 24) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return [...t].length > max ? `${[...t].slice(0, max - 1).join('')}…` : t;
};

/** 이 단계의 할 일('안 함'은 뺌). 목록은 서버가 이미 순서대로 줍니다. */
export const stageTasks = (tasks, stageId) => (tasks || []).filter((t) => t && t.stageId === stageId && t.status !== 'dropped');

export const isOpenTask = (t) => OPEN_STATUS.includes(t?.status);

/** 할 일 수: total(안 함 제외), done(완료), open(끝나지 않음). */
export function taskCounts(list) {
  const total = (list || []).length;
  const done = (list || []).filter((t) => t.status === 'done').length;
  return { total, done, open: (list || []).filter(isOpenTask).length };
}

/** 단계의 상태: 지난 단계는 'done', 지금 단계는 'now', 아직 안 온 단계는 'next'. */
export function stageState(stages, currentId, id) {
  const cur = stages.findIndex((s) => s.id === currentId);
  const i = stages.findIndex((s) => s.id === id);
  return i < cur ? 'done' : i === cur ? 'now' : 'next';
}

// 흐름에 작업 공간 에이전트로 참여하는지: 구성원 줄의 agent 칸('on'|'off'). 옛 앱이라 칸이 없으면 옛 규칙(봇 플랫폼)으로 봐요(서버 stageRoles.agentOn 과 같음).
const usesAgent = (member) => (member.agent ? member.agent === 'on' : supportsAgentWork(member.ai));

/** 담당자 한 사람의 모양. online: 지금 앱을 켜고 있는 사람 번호의 Set(모르면 구성원의 aiStatus 로 판단). */
export function assigneeInfo(member, { meId, online } = {}) {
  const me = member.userId === meId;
  const usesAi = usesAgent(member);
  // 내 앱은 이 화면이 돌고 있으니 꺼져 있을 수 없습니다. AI 를 쓰지 않는 사람은 앱이 꺼져 있어도 손으로 일할 수 있어 "꺼짐"으로 보지 않습니다.
  const off = !me && !!usesAi && (online instanceof Set ? !online.has(member.userId) : member.aiStatus === 'offline');
  const notReady = !me && usesAi && !off && member.aiStatus === 'offline' ? (member.aiWhy || t('flow.judge.botNotReady')) : '';
  return { userId: member.userId, name: member.name || t('flow.member'), role: member.role || '', me, usesAi: !!usesAi, off, notReady, flow: member.flow || '', flowTaskId: member.flowTaskId ?? null, flowAt: member.flowAt || null, limited: member.aiStatus === 'offline' && member.aiWhy === 'limit' };
}

/** 단계 담당자들(역할이 맞는 구성원, 중지된 계정 제외). */
export function stageAssigneeInfos(stage, members, opts) {
  const ids = new Set(stageAssignees(stage, members));
  return (members || []).filter((m) => ids.has(m.userId)).map((m) => assigneeInfo(m, opts));
}

// ---------- 단계에서 응답할 사람들: 담당자들, 담당자가 없는 단계("AI가 판단하는 단계")는 구성원 모두

const lastStage = (room, stage) => { const list = roomStages(room); return list[list.length - 1]?.id === stage.id; };
/** 단계의 방식: 'assigned'(담당자가 있음) | 'judged'(AI가 판단하는 단계) | 'closing'(흐름을 닫는 마지막 단계) */
export const stageKind = (room, stage, members) => stageMode(stage, members, lastStage(room, stage));

/**
 * 그 단계에서 응답할 사람 한 사람 한 사람의 응답. 지금 단계는 이번 방문(room.stageSeq)에서 올린 할 일·표시만 봅니다.
 * state: 'tasks'(그 단계에 자기 할 일이 있음) | 'pass'(할 일 없음을 표시함) | 'judging'(AI가 판단하는 중·제안 확인 중)
 *      | 'wait'(AI가 켜져 있는데 아직 응답하지 않음) | 'off'(앱이 꺼졌거나 AI가 준비되지 않음) | 'manual'(AI를 쓰지 않음)
 *      | 'old'(예전 앱) | 'self'(이 방에서 "내 AI 참여"를 꺼, AI 없이 사람으로 응답함) | 'unset'("내 AI 참여"를 아직 정하지 않음)
 *      | 'claimed'(같은 역할의 다른 사람이 이 단계를 맡음. claimerName 에 그 사람 이름)
 */
export function judgeInfos(stage, { room, members, tasks, passes, meId, online } = {}) {
  const now = room?.stage === stage.id;
  const seq = Number(room?.stageSeq) || 0;
  const visit = (x) => !now || (Number(x.stageSeq) || 0) === seq;
  const list = stageTasks(tasks, stage.id).filter(visit);
  const last = room ? lastStage(room, stage) : false;
  const ids = new Set(stageResponders(stage, members, last));
  // 같은 역할이 여럿이면 먼저 할 일을 올린 사람이 맡습니다(맡기). 지금 단계만 봅니다.
  const groups = now ? [...stageClaims({ stage, members, tasks, stageSeq: seq, last }).values()] : [];
  const nameOf = (id) => (members || []).find((x) => x.userId === id)?.name || t('flow.member');
  return (members || []).filter((m) => m && ids.has(m.userId)).map((m) => {
    const info = assigneeInfo(m, { meId, online });
    const mine = list.filter((t) => t.ownerId === m.userId);
    const pass = (passes || []).find((p) => p && p.stageId === stage.id && p.userId === m.userId && visit(p)) || null;
    const aiOn = info.usesAi && !info.off && !info.notReady && (info.me || m.aiStatus !== 'offline');
    // 예전 앱(작업 흐름을 지원하지 않음)을 켜 둔 사람: AI는 켜져 있어도 흐름에 응답하지 못합니다.
    const old = info.usesAi && !info.me && !info.off && m.flowApp === false;
    // 이 방에서 "내 AI 참여"를 끄거나 아직 정하지 않은 사람(그 앱이 알림): AI의 응답을 기다리지 않습니다.
    const self = info.usesAi && !info.off && (m.flowAuto === 'off' || m.flowAuto === 'unset');
    const g = groups.find((x) => x.ids.includes(m.userId));
    const claimer = g && stageOwnerId(stage, members) !== m.userId && g.claimer !== null && g.claimer !== m.userId ? g.claimer : null;
    const state = mine.length ? 'tasks' : pass ? 'pass' : claimer ? 'claimed' : ['planning', 'plan_review'].includes(info.flow) ? 'judging' : !info.usesAi ? 'manual' : old ? 'old' : self ? (m.flowAuto === 'unset' ? 'unset' : 'self') : aiOn ? 'wait' : 'off';
    return { ...info, state, tasks: mine.length, openTasks: mine.filter(isOpenTask).length, pass, ...(claimer ? { claimer, claimerName: nameOf(claimer) } : {}) };
  });
}

/** 응답할 사람 한 줄: 그 사람이 이 단계에서 어떻게 응답했는지(이유는 따로 펼쳐 봅니다). */
export function judgeLine(info, tasks) {
  if (info.state === 'pass') return t(info.pass.byAi ? 'flow.judge.passByBot' : 'flow.judge.passByHand');
  if (info.state === 'claimed') return t('flow.judge.claimed', { name: info.claimerName });
  if (info.state === 'tasks') return FLOW_ORDER.includes(info.flow) ? assigneeLine(info, tasks) : info.openTasks ? t('flow.judge.openTasks', { n: info.openTasks }) : t('flow.judge.allDone');
  if (info.state === 'judging') return t(info.flow === 'planning' ? 'flow.judge.planning' : 'flow.judge.reviewing');
  if (['wait', 'old'].includes(info.state)) return t('flow.judge.wait'); // 옛 앱은 보는 사람이 할 일이 없는 속사정이라 따로 말하지 않아요
  if (info.state === 'manual') return t('flow.judge.noBot');
  if (['self', 'unset'].includes(info.state)) return t('flow.judge.autoOff'); // 정하지 않은 것은 끈 것과 같아요
  if (info.limited) return t('flow.judge.limit');
  return info.notReady || t('flow.judge.appOff');
}

/**
 * 단계 카드의 "맡음" 줄: 같은 역할이 여럿인 묶음마다 맡은 사람(나눠 맡았으면 여럿). 지금 단계의 이번 방문만.
 * @returns {string[]} 예: ['백엔드 · 윤백엔드 담당', '프론트 · 정프론트·한프론트 담당']
 */
export function claimLines(stage, { room, members, tasks } = {}) {
  if (room?.stage !== stage?.id) return [];
  const by = new Map((members || []).map((m) => [m.userId, m]));
  return [...stageClaims({ stage, members, tasks, stageSeq: room.stageSeq, last: lastStage(room, stage) }).values()]
    .filter((g) => g.claimer !== null)
    .map((g) => t('flow.claimLine', { role: roleLabel(by.get(g.claimer)?.role, t) || t('flow.roleDefault'), names: [g.claimer, ...g.owners.filter((id) => id !== g.claimer)].map((id) => by.get(id)?.name || t('flow.member')).join('·') }));
}

/**
 * 나에게 보일 맡기 단추(같은 역할이 여럿인 지금 단계).
 * - take: 같은 역할의 다른 사람이 맡았고 그 사람의 할 일이 모두 아직 시작 전이면 그 사람의 이름([내가 맡기]). 아니면 ''.
 * - release: 내가 맡았고, 이번 방문에 끝낸 내 할 일이 없고, 끝나지 않은 내 할 일이 있으면 true([맡기 그만두기]).
 * - claimer: 같은 역할의 다른 사람이 맡았으면 그 사람의 이름(제안받기 단추의 확인 물음에 씀).
 * - mates: 내가 나눠 맡길 수 있는 같은 역할 구성원 [{ userId, name }](내가 맡았거나 아직 아무도 맡지 않았을 때만).
 */
export function claimView(stage, { room, members, tasks, meId } = {}) {
  const none = { take: '', release: false, claimer: '', mates: [] };
  if (!stage || room?.stage !== stage.id || room.archived) return none;
  const seq = Number(room.stageSeq) || 0;
  const g = claimOf({ stage, members, tasks, stageSeq: seq, userId: meId, last: lastStage(room, stage) });
  if (!g) return none;
  const nameOf = (id) => (members || []).find((x) => x.userId === id)?.name || t('flow.member');
  const here = stageTasks(tasks, stage.id).filter((t) => (Number(t.stageSeq) || 0) === seq);
  const theirs = g.claimer !== null && g.claimer !== meId ? here.filter((t) => t.ownerId === g.claimer) : [];
  const mine = here.filter((t) => t.ownerId === meId);
  return {
    take: theirs.length && theirs.every((t) => t.status === 'todo') ? nameOf(g.claimer) : '',
    release: g.claimer === meId && !mine.some((t) => t.status === 'done') && mine.some(isOpenTask),
    claimer: stageOwnerId(stage, members) !== meId && g.claimer !== null && g.claimer !== meId ? nameOf(g.claimer) : '',
    // 예전 앱을 쓰는 사람은 분담 요청을 풀지 못해 고르는 목록에서 뺍니다.
    mates: g.claimer === null || g.claimer === meId ? g.ids.filter((id) => id !== meId && !oldApp((members || []).find((x) => x.userId === id))).map((id) => ({ userId: id, name: nameOf(id) })) : [],
  };
}

/** 분담 요청 한 줄: "○○ 님이 ‘제목’ 분담을 요청했어요." */
export const assignedLine = (entry) => t('flow.assignedLine', { from: oneLine(entry?.fromName, 20) || t('flow.member'), title: oneLine(entry?.title, 30) });

/** 내가 분담을 요청했지만 아직 승인되지 않은 할 일인지([거두기]로 내 할 일로 되돌릴 수 있음). */
export const canRecallTask = (t, meId) => !!t && t.ownerId !== meId && taskCreator(t) === meId && t.status === 'todo' && !t.locked;

/** 남이 맡긴 내 할 일이고 아직 시작하지 않았는지([맡지 않기]로 맡긴 사람에게 돌려보낼 수 있음). 이것은 내가 승인하기 전의 할 일이기도 합니다. */
export const canDeclineTask = (t, meId) => !!t && t.ownerId === meId && taskCreator(t) !== meId && t.status === 'todo' && !t.locked;

/** 아직 응답을 기다리는 사람들(AI가 일하는 중이거나, 켜져 있는데 응답하지 않음). */
export const judgeWaiting = (infos) => (infos || []).filter((p) => p.state === 'wait' || p.state === 'judging');

/** 지금 단계의 사람 줄에 붙는 한 문장(Mac 옆 칸과 iPhone 진행 단계가 함께 써요): 누구를 기다리는지 → 누구에게 묻는 중인지 → 맡을 사람이 없는지 → 누가 맡는지. 알릴 것이 없으면 빈 글 */
export function stageHint(stage, { people = [], view = null, room, members, tasks, meId } = {}) {
  const waiting = view && room?.flow && !view.open ? judgeWaiting(people) : [];
  if (waiting.length) return waiting.every((p) => p.me) ? t('flow.panel.stage.waitingMe') : t('flow.panel.stage.waitingOn', { names: waiting.map((p) => (p.me ? t('flow.panel.me') : t('flow.panel.stage.person', { name: p.name }))).join(', ') });
  if (view?.unanswered) return '';
  if (view?.ready && view.asker && view.asker !== meId) return t('flow.panel.stage.asking', { name: view.askerName || t('flow.panel.someone') });
  const roles = shownRoles(stage);
  if (!roles.length) return '';
  if (stageKind(room, stage, members) === 'judged') return t('flow.panel.stage.noRoleMembers', { roles: roles.join('\n') });
  return claimLines(stage, { room, members, tasks }).length ? '' : t('flow.panel.stage.roles', { roles: roles.join(', ') });
}

/** 사람마다의 상태 한 줄: 앱이 꺼져 있는 것은 펼친 줄에서만 글로 말해요(얼굴에 점을 찍지 않아요) */
export function personLine(info, tasks) {
  const line = judgeLine(info, tasks);
  const off = t('flow.judge.appOff');
  return info.off && line !== off ? [line, off].join(' ') : line;
}

/** 화면의 [다음 단계로 넘기기]를 도드라지게 할지: 넘기기 조건이 찼고 내가 물음을 받을 사람인지(방 서버의 "넘길 차례"와 같은 규칙). */
export function canAdvanceNow(p) {
  const v = advanceView(p);
  return v.ready && v.mine;
}

/**
 * 넘기기 물음의 지금 모습(방 서버·메인 프로세스와 같은 규칙. now 는 방 서버의 시각).
 * ready: 넘기기 조건이 참. mine: 내가 물음을 받을 수 있는 사람. asker·askerName: 지금 물음을 받고 있는 한 사람.
 * unanswered: 응답한 사람 없이 구성원 모두에게 열림. open: 넘길 권한이 구성원 모두에게 열림(응답한 사람이 없거나, 물을 사람이 모두 꺼져 있거나 예전 앱).
 * empty: 끝낸 할 일이 없음. over: 물음이 한 바퀴를 다 돌아 창은 더 띄우지 않음(진행 줄의 [넘기기]와 "내 차례"로만 넘김).
 */
export function advanceView({ room, members, tasks, passes, meId, online, now = Date.now() }) {
  const none = { ready: false, mine: false, asker: null, askerName: '', unanswered: false, open: false, empty: false, over: false };
  if (!room?.flow) return none;
  // 누가 접속해 있는지는 화면이 실시간으로 아는 값(online)이 있으면 그것으로 봅니다(방을 읽은 때의 값은 낡았을 수 있음). 나는 접속해 있습니다.
  const list = (members || []).map((m) => (online instanceof Set && m ? { ...m, online: m.userId === meId || online.has(m.userId) } : m));
  const st = advanceState({ room: { ...room, guide: flowBasis(room) }, members: list, tasks: tasks || [], passes: passes || [], now });
  if (!st.ready) return { ...none, open: !!st.open };
  const { asker, over } = advanceTurn(st, { members: list, now });
  return { ready: true, mine: st.askIds.includes(meId), asker, askerName: list.find((m) => m.userId === asker)?.name || '', unanswered: st.unanswered, open: st.open, empty: st.empty, over };
}

const titleOf = (tasks, id) => (tasks || []).find((t) => t.id === id)?.title || '';
// 그 사람이 남이 맡긴 할 일을 아직 승인하지 않았는지(흐름 상태 plan_review 의 까닭이 제안이 아니라 맡겨진 할 일)
const givenPending = (tasks, userId) => (tasks || []).some((t) => t.ownerId === userId && t.status === 'todo' && taskCreator(t) !== userId);

/** 담당자 한 줄(진행 현황 창의 담당자 아래): 그 사람의 AI가 지금 무엇을 하는지. */
export function assigneeLine(info, tasks) {
  if (info.flow === 'planning') return t('flow.assignee.organizing');
  if (info.flow === 'plan_review') return givenPending(tasks, info.userId) ? t('flow.assignee.checkingSplit') : t('flow.judge.reviewing');
  if (info.flow === 'working') { const title = oneLine(titleOf(tasks, info.flowTaskId)); return title ? t('flow.assignee.workingOn', { title }) : t('flow.assignee.working'); }
  if (info.flow === 'result_review') return t('flow.assignee.resultReview');
  if (info.flow === 'start_wait') return t('flow.assignee.startWait');
  if (info.off) return t('flow.judge.appOff');
  if (!info.usesAi) return t('flow.judge.noBot');
  if (info.notReady) return info.notReady;
  return t('flow.assignee.idle');
}

/**
 * 구성원의 흐름 상태 이벤트(member.flow)를 구성원 목록에 반영합니다: 상태·그 할 일·시작된 때(flowAt: 경과 시간 "N분째"에 씀)·"내 AI 참여" 값.
 * 예전 서버가 보낸 이벤트에는 flowAt·flowAuto 가 없으므로, 없으면 지금 값을 둡니다(상태가 비면 시작된 때는 지움).
 */
export function applyMemberFlow(members, data) {
  return (members || []).map((m) => (m.userId !== data?.userId ? m : {
    ...m, flow: data.flow || '', flowTaskId: data.flowTaskId ?? null,
    flowAt: data.flow ? (data.flowAt !== undefined ? data.flowAt || null : m.flowAt || null) : null,
    ...(data.flowAuto !== undefined ? { flowAuto: data.flowAuto || '' } : {}),
  }));
}

/** 진행 줄의 점 색(Dot tone). spin 이면 점 대신 강조색 작은 스피너(AI가 일하는 중). */
export const LINE_DOT = { busy: { tone: 'accent', spin: true }, wait: { tone: 'warn' }, warn: { tone: 'warn' }, done: { tone: 'ok' }, idle: { tone: 'idle' } };

/**
 * 진행 줄: ② 디자인 · 박디자인의 AI가 ‘시안 정리’ 작업 중 · 할 일 3/5
 * @param {{ room: object, tasks: object[], passes?: object[], members: object[], meId: number, flow?: object|null, online?: Set<number>, now?: number }} p
 *   flow: 내 흐름 상태(window.room.flowState). 없으면 확인할 것은 0. passes: "이 단계에서 할 일 없음" 표시(방 응답의 passes). now: 방 서버의 시각.
 * @returns {null | { n, label, text, tone: 'busy'|'wait'|'warn'|'done'|'idle', counts, countText, checks, aria, cta: null | { kind: 'flow'|'guide'|'setup'|'advance'|'auto'|'start', label, taskId? } }}
 *   cta: 줄 옆에 두는 바로 가기 단추(작업 흐름 시작 창 열기 / 기획 올리기 / 내 역할과 AI / 다음 단계로 넘기기 / 내 AI 참여 정하기)
 */
export function progressLine({ room, tasks, passes = [], members, meId, flow = null, online, now = Date.now() }) {
  if (!room || room.kind !== 'feature' || room.dm) return null;
  const stages = roomStages(room);
  const i = stages.findIndex((s) => s.id === room.stage);
  if (i < 0) return null;
  const stage = stages[i];
  const list = stageTasks(tasks, stage.id);
  const counts = taskCounts(list);
  const last = i === stages.length - 1;
  const mode = stageMode(stage, members, last);
  const people = judgeInfos(stage, { room, members, tasks, passes, meId, online });
  // 할 일 제안·확인은 봇이, 작업과 결과는 작업 공간에서 해요.
  const who = (p) => ({ me: !!p.me, name: p.name });
  const checks = checkCount(flow);
  const me = people.find((p) => p.me) || null;
  const self = (members || []).find((m) => m && m.userId === meId && !m.disabled) || null;
  const isMember = (members || []).some((m) => m.userId === meId);

  let text; let tone; let cta = null; let cta2 = null;
  // 내 AI가 멈춰 둔 이 단계의 내 할 일(두 번 실패, 물어볼 사람 없음 등): 진행 현황을 열지 않아도 다시 시킬 수 있게
  const stuck = list.find((t) => t.ownerId === meId && t.status === 'todo' && flow?.held && Object.hasOwn(flow.held, String(t.id)));
  const limited = people.find((p) => !p.me && p.limited);
  const active = people.filter((p) => FLOW_ORDER.includes(p.flow)).sort((a, b) => FLOW_ORDER.indexOf(a.flow) - FLOW_ORDER.indexOf(b.flow))[0];
  const waiting = list.filter((t) => t.status === 'waiting');
  const view = advanceView({ room, members, tasks, passes, meId, online, now });
  // 넘길 수 있는 사람: 그 단계의 담당자(담당자가 없으면 구성원 누구나), 응답 없이 기다리는 시간이 지났으면 구성원 누구나
  const canAct = isMember && (canActOnStage(stage, members, meId) || view.open);
  const advance = canAct && !last && !room.archived ? { kind: 'advance', label: t('flow.line.advance') } : null;
  const idle = people.filter((p) => p.state === 'wait');
  const nomination = stage.assignment?.nextId && !room.archived
    ? members?.find(m => !m.disabled && m.userId === stage.assignment.nextId) : null;
  // 응답한 사람 없이 열린 단계의 글: 수락한 담당자가 있으면 누가 맡고 있는지를 말해요("담당자의 할 일이 등록되지 않았어요"는 담당자가 없는 것처럼 읽힘).
  const ownerId = stageOwnerId(stage, members);
  const owner = ownerId ? (members || []).find((m) => m && m.userId === ownerId) : null;
  const unansweredText = owner ? (owner.userId === meId ? t('flow.line.ownedMine') : t('flow.line.ownedBy', { name: owner.name || t('flow.member') }))
    : t(mode === 'judged' ? 'flow.line.noReply' : 'flow.line.ownerNoReply');
  // 담당자 지정(지목)을 기다리는 중: 멈춤·한도·막힌 할 일·도는 작업처럼 더 급한 상태 다음에 보여요. 기다리는 시간이 지나 누구나 넘길 수 있으면
  // [넘기기]도 보조 단추로 같이 둬요(단계 카드·서버와 같은 규칙, 제안 7). 마지막 단계와 작업 흐름이 꺼진 채널에서는 예전처럼 이 줄이 먼저예요.
  const nominated = !!(nomination && self);
  const nominationLine = () => {
    text = nomination.userId === meId ? t('flow.assignment.self') : t('flow.assignment.waiting', { name: nomination.name });
    tone = 'wait';
    cta = { kind: 'assignment', label: t('flow.line.assignmentReview') };
    if (view.open && advance) cta2 = advance;
  };
  if (nominated && ((last && counts.open === 0) || !room.flow)) nominationLine();
  else if (last && counts.open === 0) {
    const earlier = (tasks || []).filter(task => task && task.stageId !== stage.id && isOpenTask(task)).length;
    if (earlier) { text = t('flow.line.previousOpen', { n: earlier }); tone = 'warn'; }
    else if (!counts.total) { text = t('flow.line.lastEmpty'); tone = 'idle'; }
    else { text = t('flow.line.allFinished'); tone = 'done'; }
  } else if (!room.flow) {
    text = counts.open ? t('flow.line.openLeft', { n: counts.open }) : t('room.info.workAreaHint');
    tone = 'idle';
    // [내 작업 공간 보기] 단추는 두지 않아요: 옆 칸의 작업 공간 탭이 같은 일을 해요(같은 입구 두 개). 단추가 없으면 이 줄은 머리의 진행 칩으로 접혀요.
  } else if (flow?.stopped && !flow?.running) {
    // 사람이 이 방의 흐름 작업을 멈춤: 풀기 전에는 다음 할 일로 넘어가지 않습니다.
    text = t('flow.line.stopped'); tone = 'warn';
    cta = { kind: 'resume', label: t('flow.line.resume') };
  } else if (flow?.paused) {
    // 내 AI가 사용 한도에 걸려 멈춤: 풀리는 때에 스스로 다시 합니다(until 은 풀리는 때 1분 뒤, 메인 aiLimitOf).
    text = flow.paused.when ? t('flow.line.limitWhen', { when: whenText(flow.paused.until - 60e3) }) : t('flow.line.limit'); tone = 'warn';
  } else if (stuck && !flow?.running) {
    text = t('flow.line.stuck', { title: oneLine(stuck.title) }); tone = 'warn';
    // 확인할 것(결과·내 답이 필요한 질문·막힌 할 일)이 있으면 [시작] 대신 [확인하기]: 답하지 않은 채 같은 일을 다시 돌리지 않게(3a-2 2차)
    // 그 할 일의 것일 때만이에요. 다른 할 일의 확인할 것은 그 할 일의 줄에 있고, 여기서 누른 [시작]은 그것을 확인할 때까지 기다려요
    const own = (flow?.results || []).find((r) => r.taskId === stuck.id);
    cta = own ? { kind: 'review', label: flowStartText(t).checkButton, resultId: own.id, taskId: own.taskId } : { kind: 'start', label: flowStartText(t).startButton, taskId: stuck.id };
  } else if (active) {
    // 실제로 도는 상태(구성원 줄의 흐름 상태)일 때만 "…하는 중"으로 보입니다.
    tone = active.flow === 'working' || active.flow === 'planning' ? 'busy' : 'wait';
    if (active.flow === 'planning') text = t(mode === 'judged' ? 'flow.line.botJudging' : 'flow.line.botOrganizing', who(active));
    else if (active.flow === 'plan_review') text = givenPending(list, active.userId) ? (active.me ? t('flow.line.checkSplitMe') : t('flow.line.checkSplitOther', { name: active.name })) : t('flow.line.botWaitReview', who(active));
    else if (active.flow === 'working') { const title = oneLine(titleOf(tasks, active.flowTaskId)); text = `${title ? t('flow.line.workingOn', { ...who(active), title }) : t('flow.line.working', who(active))}${elapsedNote(active.flowAt, now)}`; }
    else if (active.flow === 'start_wait') text = active.me ? flowStartText(t).waitingMine : flowStartText(t).waitingOther(active.name);
    else text = t('flow.line.resultWait', who(active));
  } else if (nominated) nominationLine();
  else if (waiting.length) {
    tone = 'wait';
    text = waiting.length === 1 ? t('flow.line.replyWaitOne', { title: oneLine(waiting[0].title) }) : t('flow.line.replyWaitMany', { n: waiting.length });
  } else if (limited && list.some((x) => x.ownerId === limited.userId && isOpenTask(x))) { text = t('flow.line.limitedOther', { name: limited.name }); tone = 'warn'; }
  else if (counts.open > 0) { text = t('flow.line.openLeft', { n: counts.open }); tone = 'idle'; }
  else if (view.ready) {
    // 넘기기 조건이 참: 물음은 한 사람에게만 뜨고, 넘길 수 있는 사람은 누구나 [넘기기]로 직접 넘길 수 있습니다.
    cta = advance;
    if (view.unanswered) { text = unansweredText; tone = 'idle'; }
    else if (view.asker && view.asker !== meId) { text = t('flow.line.askingAdvance', { name: view.askerName || t('flow.member') }); tone = 'wait'; }
    else if (!canAct) { text = t(counts.total ? 'flow.line.todosDone' : 'flow.line.nobodyTodo'); tone = 'done'; }
    else { text = t(counts.total ? 'flow.line.todosDoneAdvance' : 'flow.line.nobodyTodoAdvance'); tone = 'done'; }
  } else if (view.open && advance) {
    // 기획이 없는 방은 스스로 묻지 않지만, 응답한 사람 없이 시간이 지나 열렸으면 누구나 넘길 수 있습니다.
    text = unansweredText; tone = 'idle'; cta = advance;
  } else if (!flowBasis(room) && counts.total === 0 && mode !== 'closing') {
    // 기획(AI 지침)도 링크도 없으면 누구의 AI도 시작하지 않습니다.
    text = t('flow.line.addGuide'); tone = 'idle';
    if (isMember && !room.archived) cta = { kind: 'guide', label: t('flow.line.addGuideButton') };
  } else if (self && !self.role && !usesAgent(self) && flowBasis(room) && mode !== 'closing' && !(me && ['tasks', 'pass'].includes(me.state))) {
    // 방에 막 들어와 역할을 정하지 않았고 작업 공간 에이전트로도 참여하지 않는 사람(봇 플랫폼과 상관없음): 어느 단계에서든 보입니다(역할이 없으면 담당자가 있는 단계의 응답할 사람이 아니게 됨).
    text = t('flow.line.pickRole'); tone = 'idle';
    cta = { kind: 'setup', label: t('flow.line.choose') };
  } else if (me && me.usesAi && flow && flow.autoSet === false && !flow.autoIdle && !['self', 'tasks', 'pass', 'judging', 'claimed'].includes(me.state)) {
    // 내 차례인데 내 AI 참여를 아직 정하지 않음: 진행 현황의 스위치로 정합니다.
    text = t('flow.line.autoUnset'); tone = 'warn';
    cta = { kind: 'auto', label: t('flow.line.choose') };
  } else if (me && me.usesAi && flow && !flow.ready && !['tasks', 'pass', 'claimed'].includes(me.state)) {
    // 내 AI가 준비되지 않아 내 차례인데도 쉬고 있음: 그 이유와 바로 가는 단추
    text = flow.notReady ? t('flow.line.restReason', { reason: flow.notReady }) : t('flow.line.restDefault'); tone = 'warn';
    cta = { kind: 'setup', label: t('flow.line.roleAndPlatform') };
  } else if (people.length && people.every((p) => p.off) && counts.total === 0) {
    tone = 'warn';
    text = people.length === 1 ? t('flow.line.appOffOne', { name: people[0].name }) : t('flow.line.appOffMany');
  } else if (idle.length) {
    // 누구의 응답을 기다리는지(AI는 켜져 있는데 아직 응답하지 않음)
    tone = 'wait';
    text = idle.length === 1 ? (idle[0].me ? t('flow.line.waitMine') : t('flow.line.waitOne', { name: idle[0].name })) : t('flow.line.waitMany', { n: idle.length });
  } else if (counts.total === 0 && people.some((p) => p.state === 'pass')) { text = t('flow.line.nobodyTodo'); tone = 'done'; cta = advance; }
  else if (counts.total === 0) { text = t('flow.line.noTodosYet'); tone = 'idle'; }
  else { text = t(canAct ? 'flow.line.todosDoneAdvance' : 'flow.line.todosDone'); tone = 'done'; cta = advance; }

  const countText = counts.total ? t('flow.line.countText', { done: counts.done, total: counts.total }) : '';
  const label = stageLabelOf(stage, t);
  const aria = [`${stageNumber(i)} ${label}`, text, countText, checks ? t('flow.line.checkAria', { n: checks }) : ''].filter(Boolean).join(', ');
  return { n: stageNumber(i), label, text, tone, counts, countText, checks, aria, cta, ...(cta2 ? { cta2 } : {}) };
}

/** 확인할 것 수(제안 + 결과). */
export const checkCount = (flow) => (flow?.plans || []).length + (flow?.results || []).length + (flow?.answers || []).length + (flow?.assigned || []).length;

/** [모두 승인]으로 한 번에 올릴 수 있는 결과: 끝낸 일의 결과 가운데 따로 확인할 이유(형식 어긋남·비밀값, 다른 사람·바깥의 글이 함께 넘어간 것)가 없는 것. foreign 은 메인의 판정 값이에요(까닭의 말이 비어도 남음). */
export const approvableResults = (results) => (results || []).filter((r) => r && r.outcome === 'done' && !r.reason && !r.foreign && !r.publishPending && String(r.share || '').trim());

/** [모두 승인]이 중간에 실패했을 때 알릴 글: 어디까지 됐는지와 실패한 까닭. done: 승인까지 끝난 수 */
export function bulkApproveText(total, done, error = '') {
  const head = done > 0 ? t('flow.bulkApprove.some', { total, done }) : t('flow.bulkApprove.none', { total });
  return [head, String(error || '').trim()].filter(Boolean).join('\n');
}

export function planReceiptLabel({ tasks, questions, reused }) {
  return [tasks && t('flow.receipt.tasks', { n: tasks }), questions && t('flow.receipt.questions', { n: questions }), reused && t('flow.receipt.reused', { n: reused })].filter(Boolean).join(' · ');
}

/** 일하는 중인 시간을 붙일지: 3분이 넘으면 " · 4분째". at: 그 상태가 시작된 때(방 서버가 구성원 줄에 실어 줌). */
export function elapsedNote(at, now = Date.now()) {
  const start = Date.parse(at || '');
  if (!start) return '';
  const min = Math.floor((now - start) / 60e3);
  return min >= 3 ? ` · ${t('flow.line.minutesIn', { min })}` : '';
}

// ---------- 단계 넘기기

/** 지금 단계를 넘길 때 알아야 할 것: 다음 단계, 끝나지 않은 할 일 수, 마지막 단계인지. */
export function advanceInfo({ room, tasks }) {
  const stages = roomStages(room);
  const i = stages.findIndex((s) => s.id === room?.stage);
  if (i < 0) return null;
  const list = stageTasks(tasks, stages[i].id);
  return { stage: stages[i], next: stages[i + 1] || null, last: i === stages.length - 1, ...taskCounts(list) };
}

/** 넘기기 확인 창의 글: 어느 단계에서 어느 단계로 가는지, 끝나지 않은 할 일이 있으면 그 할 일이 어떻게 되는지(force 로 넘김, MA4a-03). */
export function advanceAsk({ open, fromLabel, toLabel }) {
  const to = oneLine(shownStage(toLabel), 20);
  return open > 0 ? t('flow.advance.askOpen', { n: open, to, from: oneLine(shownStage(fromLabel), 20) }) : t('flow.advance.ask', { to });
}
/**
 * 넘기기가 실패했을 때 할 일. 끝나지 않은 할 일 때문에 막혔으면(open_tasks) 그 수로 다시 묻고({ reask: 수 }),
 * 이미 넘어갔으면 조용히 알리고, 그 밖에는 오류로 알립니다({ text, tone }).
 */
export function advanceFailure(e, { force = false, open = 0 } = {}) {
  if (e?.code === 'open_tasks' && !force) return { reask: Number(e.detail?.open) || open || 1 };
  if (e?.code === 'stage_changed') return { text: t('flow.advance.alreadyMoved'), tone: 'info' };
  return { text: e?.message || t('flow.advance.failed'), tone: 'error' };
}

// ---------- 내 차례와 알림

/** "내 차례가 됐어요" 알림 줄(방 서버의 notify turn). */
export const turnNotifyText = (msg) => t('flow.notify.turn', { title: oneLine(msg?.roomTitle, 30), stage: oneLine(shownStage(msg?.stageLabel), 20) });
/** 목적격 조사: 받침이 있으면 '을', 없으면 '를'. 영문·숫자로 끝나면 읽는 소리로(API→를, HTML→을, 3→을). 그 밖은 '을(를)'. */
export function objectJosa(word) {
  const last = String(word || '').trim().slice(-1);
  const code = last.charCodeAt(0);
  // hangul-ok-start: Korean josa picker (the ko dictionary passes its result into the ko sentence; en ignores it)
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 ? '을' : '를';
  if (/[a-z]/i.test(last)) return 'lmnr'.includes(last.toLowerCase()) ? '을' : '를';
  if (/[0-9]/.test(last)) return '2459'.includes(last) ? '를' : '을';
  return '을(를)';
  // hangul-ok-end
}
/** 돌려보냄 알림: "○○ 님이 ‘제목’을 돌려보냈어요." */
export const returnedNotifyText = (msg) => {
  const from = oneLine(msg?.from, 20) || t('flow.member');
  if (!msg?.taskTitle) return t('flow.notify.returned', { from });
  const title = oneLine(msg.taskTitle, 30);
  return t('flow.notify.returnedTitle', { from, title, obj: objectJosa(title) });
};
/** 단계 담당자 지목 알림: "○○ 님이 ‘채널’ 채널의 ‘단계’ 단계를 맡아 달라고 요청했어요." */
export const stageNominatedNotifyText = (msg) => t('flow.notify.stageNominated', {
  from: oneLine(msg?.from, 20) || t('flow.member'), title: oneLine(msg?.roomTitle, 30), stage: oneLine(shownStage(msg?.stageLabel), 20),
});
/** 분담 요청 알림: "○○ 님이 ‘제목’ 분담을 요청했어요." 제목을 풀지 못했으면 "○○ 님이 분담을 요청했어요." */
export const assignNotifyText = (msg) => {
  const from = oneLine(msg?.from, 20) || t('flow.member');
  return msg?.taskTitle ? t('flow.notify.assignTitle', { from, title: oneLine(msg.taskTitle, 30) }) : t('flow.notify.assign', { from });
};

/** 내 차례 목록의 단계 한 줄: { title, sub }. checks: 그 방에서 내가 확인할 { plans, results }. */
export function turnStageRow(item, checks) {
  const c = checks || {};
  const parts = [];
  if (c.plans) parts.push(t('flow.turn.plans', { n: c.plans }));
  if (c.results) parts.push(t('flow.turn.results', { n: c.results }));
  if (c.answers) parts.push(t('flow.turn.answers', { n: c.answers }));
  if (c.assigned) parts.push(t('flow.turn.assigned', { n: c.assigned }));
  if (c.incoming) parts.push(t('flow.turn.incoming', { n: c.incoming }));
  if (c.held) parts.push(t('flow.turn.held', { n: c.held }));
  if (c.stopped) parts.push(t('flow.line.stopped'));
  if (item.type === 'stage') {
    // AI가 판단하는 단계: 아직 응답하지 않았으면 할 일이 있는지 정할 차례
    parts.push(item.judged && !item.myOpenTasks ? t('flow.turn.decide') : item.tasks === 0 ? t('flow.line.noTodosYet') : t('flow.turn.unfinished', { n: item.judged ? item.myOpenTasks : item.openTasks }));
    return { title: t('flow.turn.myTurn', { stage: oneLine(shownStage(item.stageLabel), 20) }), sub: parts.join(' · ') };
  }
  // 넘길 차례: 넘기기 조건이 찼고 내가 넘길 수 있는 단계
  if (item.type === 'advance') {
    parts.push(t('flow.turn.canAdvance', { next: oneLine(shownStage(item.nextLabel), 20) }));
    return { title: t('flow.turn.advanceTurn', { stage: oneLine(shownStage(item.stageLabel), 20) }), sub: parts.join(' · ') };
  }
  return { title: t('flow.turn.workAreaWaits'), sub: parts.join(' · ') };
}

/** 내 흐름 상태에서 확인 대기인 제안·결과의 번호. */
export const pendingIds = (flow) => [...(flow?.plans || []), ...(flow?.results || [])].map((e) => e.id);

/**
 * 새로 도착한 확인할 것: 앞서 알던 번호(known)에 없고 최근(windowMs 안)에 생긴 제안·결과.
 * 앞서 알던 번호가 없는 방(처음 받은 이벤트)에서 오래된 것을 새것으로 알리지 않게 시각도 봅니다.
 */
export function newArrivals(known, flow, now = Date.now(), windowMs = 120000) {
  const seen = known instanceof Set ? known : new Set(known || []);
  return [...(flow?.plans || []), ...(flow?.results || [])].filter((e) => !seen.has(e.id) && now - new Date(e.at).getTime() < windowMs);
}

/** 다른 방을 보고 있을 때 도착을 알리는 알림 줄. */
export function arrivalText(entries, roomTitle) {
  const title = oneLine(roomTitle, 30);
  if (!entries.length) return '';
  if (entries.length > 1) return t('flow.arrival.many', { title, n: entries.length });
  const e = entries[0];
  if (e.type === 'plan') return t('flow.arrival.plan', { title });
  if (e.outcome === 'ask') return t('flow.arrival.ask', { title });
  return t(e.outcome === 'blocked' ? 'flow.arrival.blocked' : 'flow.arrival.done', { title });
}

/** 승인 창의 안내: 할 일 제안 조사(asker 가 PLAN_ASKER)와 질문 조사는 문구가 다릅니다. */
export const PLAN_ASKER = '이 채널의 기획(할 일 제안)'; // hangul-ok: phase 4 (id the main process sends as context.asker and compares)
export function approvalContext(req) {
  // 내 채널의 기준 문서 조사: 내 일이라 경고 없이, 무엇을 하다 나온 요청인지만 알립니다(고른 승인 방식이 물을 때만 뜸).
  if (req?.context?.kind === 'brief') return { asked: false, plan: false, sub: t('flow.context.brief'), warn: '', note: t('flow.context.ownerOnly') };
  // 서비스 봇 실행(설계안 7.7): 어느 봇인지와, PC 작업 확인이면 남·웹훅이 시작한 실행이라는 것을 알려요(승인은 주인만, 기한 없음).
  if (req?.svcBot) {
    const name = String(req.svcBot.botName || '').trim() || t('flow.context.serviceBot');
    return {
      asked: false, plan: false, sub: t('flow.context.svcRunning', { name, ga: josa(name, '이/가') }), note: t('flow.context.ownerOnly'), // hangul-ok: josa arg of the core helper
      warn: req.kind === 'svcRun' ? t('flow.context.svcWarn') : '',
    };
  }
  const asked = req?.context?.kind === 'question';
  if (!asked) return { asked: false, plan: false, sub: t('flow.context.mine'), warn: '', note: t('flow.context.ownerOnly') };
  if (req.context.asker === PLAN_ASKER) {
    return {
      asked: true, plan: true,
      sub: t('flow.context.planSub'),
      note: t('flow.context.ownerOnly'),
      warn: t('flow.context.planWarn'),
    };
  }
  return {
    asked: true, plan: false,
    note: t('flow.context.ownerOnly'),
    sub: req.context.asker ? t('flow.context.askerSub', { name: req.context.asker }) : t('flow.context.otherSub'),
    warn: t('flow.context.questionWarn'),
  };
}

// ---------- 내 할 일의 상태 바꾸기

/** 내 할 일에서 누를 수 있는 상태 바꾸기 단추: [{ to, label, hint }] (AI로 시작·멈추기는 따로 다룸). */
export function statusMoves(task) {
  switch (task?.status) {
    // 손으로 상태만 바꾸는 단추라 작업 공간에서 돌리는 [시작](flowStartText(t).startButton)과 이름을 겹치지 않게 해요(3a-2 검토)
    case 'todo': return [{ to: 'doing', label: t('flow.move.doing') }, { to: 'done', label: t('flow.move.done') }, { to: 'dropped', label: t('flow.move.dropped') }];
    case 'doing': return [{ to: 'done', label: t('flow.move.done') }, { to: 'todo', label: t('flow.move.undo') }, { to: 'dropped', label: t('flow.move.dropped') }];
    case 'waiting': return [{ to: 'done', label: t('flow.move.done') }, { to: 'todo', label: t('flow.move.undo') }, { to: 'dropped', label: t('flow.move.dropped') }];
    case 'done': return [{ to: 'todo', label: t('flow.move.undo') }];
    case 'dropped': return [{ to: 'todo', label: t('flow.move.undo') }];
    default: return [];
  }
}

/** 접힌 "단계별 작업 관리" 안에서 나를 기다리지만 확인할 것(checkLists)에는 없는 것의 수: 방식 물음 카드와 할 일이 온 줄([시작]). 접은 머리 줄의 수에 더해요. */
export const waitingInFold = (flow, room = null) => (flow?.myStyle?.ask ? 1 : 0) + (!room?.archived && flowStartRow(flow, t)?.kind === 'incoming' ? 1 : 0);

/** 할 일을 내 AI로 시작할 수 있는지(끝났거나 뺀 것은 아님). */
export const canStartWithAi = (task) => ['todo', 'doing', 'waiting'].includes(task?.status);

/** 할 일 제목 한 줄 다듬기(서버·메인 프로세스와 같은 한도 200자). */
export const TASK_TITLE_LIMIT = 200;
export const cleanTaskTitle = (s) => [...String(s ?? '').replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim()].slice(0, TASK_TITLE_LIMIT).join('');

// 비공개 답에서 사람이 고를 제목 후보만 만듭니다. 코드 예시 안의 목록은 제외합니다.
export function replyTaskTitles(reply) {
  const titles = new Set();
  let first = '';
  let fence = '';
  for (const line of String(reply || '').split('\n')) {
    const mark = line.trimStart().match(/^(`{3,}|~{3,})/)?.[1];
    if (mark) {
      if (!fence) fence = mark;
      else if (mark.startsWith(fence)) fence = '';
      continue;
    }
    if (fence || !line.trim()) continue;
    const item = line.match(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+)/);
    const title = cleanTaskTitle(plainPreview(item ? item[1] : line));
    if (!first) first = title;
    if (item && title) titles.add(title);
  }
  return titles.size ? [...titles] : first ? [first] : [];
}

/**
 * 역할 이름들을 한 줄로("백엔드, 프론트"). 정하지 않은 단계는 각자의 AI가 할 일이 있는지 판단하므로 "AI가 판단".
 * 흐름을 닫는 마지막 단계("완료" 등)는 판단하지 않으므로 그렇게 적지 않습니다. last: 목록의 마지막 단계인지.
 */
export const rolesText = (stage, last = false) => shownRoles(stage).join(', ') || t(stageClosing(stage, last) ? 'flow.roles.none' : 'flow.roles.botDecides');

/** 단계 고치기의 담당 역할 설명(한 줄). 흐름을 닫는 마지막 단계("완료" 등)는 판단하지 않아 설명이 없어요. */
export const rolesHint = (stage, last = false) => (stageClosing(stage, last) ? '' : t('flow.roles.hint'));

/** 방의 이 이벤트로 "내 차례"를 다시 읽을지: 내가 참여한, 작업 흐름을 켠 기능 개발 방의 할 일·표시·방 정보가 바뀌었을 때만. */
export const turnEvent = (event, room) => ['tasks.changed', 'passes.changed', 'room.changed'].includes(event) && !!room && room.joined !== false && room.kind === 'feature' && (room.flow !== false || event === 'room.changed');

/**
 * 방 정보의 "내가 확인할 것": 내 AI 의 흐름 상태에서 지금 단계의 요약 확인·제안·결과·분담 요청·답 확인과, 지난 단계의 결과를 나눕니다.
 * total 은 구역 제목의 수(지난 단계의 결과 포함), checks 는 지금 단계의 것만(진행 줄의 "확인할 것 N"과 같음)입니다.
 */
export function checkLists(flow, room) {
  const plans = flow?.plans || [];
  const results = (flow?.results || []).filter((r) => r.stageId === room?.stage);
  const pastResults = (flow?.results || []).filter((r) => r.stageId !== room?.stage);
  const answers = flow?.answers || [];
  const assigned = (flow?.assigned || []).filter((a) => a.stageId === room?.stage);
  // 채널 이해 요약을 확인해야 할 일을 제안받습니다(확인 대기일 때만 하나로 셈).
  const brief = flow?.brief?.confirm === 'wait' && flow.brief.summary ? flow.brief : null;
  const checks = plans.length + results.length + answers.length + assigned.length + (brief ? 1 : 0);
  return { brief, plans, results, pastResults, answers, assigned, checks, total: checks + pastResults.length };
}

/**
 * 접힌 진행 단계 묶음의 "확인할 것 N": 확인할 것 목록 밖의 카드 가운데 내가 정해야 하는 것(다시 검토 결과·받은 답으로 다시 검토·협의 요청 초안·올리기 전의 방향).
 * directionRows: 내 동의를 기다리는 방향의 줄 수(directionStatus). 도는 중이거나 바뀐 것이 없는 다시 검토는 세지 않아요.
 */
export function cardsForMe(flow, { directionRows = 0 } = {}) {
  const review = flow?.review || null;
  const changed = !!review?.status && !['running', 'failed', 'none', 'alreadyIn', 'accepted'].includes(review.status) && !!(review.changes?.length || review.directionDiff?.length);
  const offer = !!review?.offer && review.status !== 'running';
  const consults = (flow?.consults || []).filter((c) => c.status === 'draft').length;
  const draft = flow?.direction?.draft;
  const direction = (draft && (!draft.solo || draft.own)) || directionRows > 0;
  return (changed ? 1 : 0) + (offer ? 1 : 0) + consults + (direction ? 1 : 0);
}

/** 방 정보에 진행 단계 구역이 있는 방인지(기능 개발 방). */
export const hasFlow = (room) => !!room && room.kind === 'feature' && !room.dm && Array.isArray(room.stages) && room.stages.length > 0;

/** 막힌 결과·제안의 질문 한 줄: "@윤백엔드: 질문" */
export const questionLine = (q) => `@${q.toName || t('flow.member')}: ${q.text}`;

/** 확인할 제안 한 건에서 승인할 수 있는지(올릴 할 일이나 질문이 하나는 남아야 함). */
export const canApprovePlan = (items, questions) => items.length + questions.length > 0 && items.every((i) => cleanTaskTitle(i.title));

// ---------- 단계의 담당 역할 고르기(단계 고치기)

/** 담당 역할로 바로 고르는 이름(그 밖의 이름은 직접 입력). */
export const STAGE_ROLE_CHOICES = ['기획', '디자인', '퍼블리싱', '프론트', '백엔드', 'QA']; // hangul-ok: built-in role names stored as data; shown through roleLabel

export const sameRole = (a, b) => roleKey(a) === roleKey(b);

/** 역할을 켜고 끕니다. 이미 있으면 빼고, 없으면 더합니다(STAGE_ROLES_MAX 개를 넘으면 그대로). */
export function toggleRole(roles, name) {
  const list = roles || [];
  if (list.some((r) => sameRole(r, name))) return list.filter((r) => !sameRole(r, name));
  const clean = roleText(name);
  return clean && list.length < STAGE_ROLES_MAX ? [...list, clean] : list;
}

/** 직접 입력한 역할을 더합니다(빈 글·겹치는 이름·개수 넘침은 그대로). */
export function addRole(roles, text) {
  const list = roles || [];
  const clean = roleText(text);
  return !clean || list.length >= STAGE_ROLES_MAX || list.some((r) => sameRole(r, clean)) ? list : [...list, clean];
}

/**
 * 멈춘 할 일의 까닭(flowRunner 의 flow.held): '@이름'은 보는 사람 언어의 글로, 옛 값(한국어 글)은 그대로.
 * heldStopped: 사람이 [멈추기]로 멈춘 것인지(옛 값 '멈췄어요.' 도 함께).
 */
export const heldText = (held) => (typeof held === 'string' && held.startsWith('@') && has(`notes.local.flow.held.${held.slice(1)}`) ? t(`notes.local.flow.held.${held.slice(1)}`) : String(held || ''));
/**
 * 제안의 보류 줄(entry.held) 하나를 보는 사람 언어로. 앱이 붙인 낱말은 쓴 때의 언어로 저장돼요(electron/flow.mjs parsePlan·flowRunner, 옛 줄은 한국어).
 * 등록된 모든 언어의 그 낱말과 견줘 알아보고 사전으로 바꾸며, AI 가 쓴 줄은 글은 그대로 두고 칸을 가르는 ' | ' 만 ' · ' 로 보여요. 조건 답을 보낼 때는 저장된 줄 그대로 써야 해요(이 함수는 보이기만).
 */
export function heldLineText(line) {
  const s = String(line ?? '');
  const packs = LOCALES.map(i18nFor).filter(Boolean);
  const dotted = (text) => text.replace(/^([^|`]+) \| ([^|`]+)$/, '$1 · $2');
  if (packs.some((p) => s === p.t('notes.local.flow.heldCredential'))) return dotted(t('notes.local.flow.heldCredential'));
  for (const k of ['heldDecision', 'heldEnv', 'heldUnread']) {
    for (const p of packs) {
      const tail = `| ${p.t(`notes.local.flowRun.${k}`)}`;
      if (s.endsWith(tail)) return `${s.slice(0, -tail.length)}· ${t(`notes.local.flowRun.${k}`)}`;
    }
  }
  return dotted(s);
}
export const heldStopped = (held) => held === '@stopped' || held === '멈췄어요.'; // hangul-ok: legacy flow.held value stored before codes

/**
 * 내 AI가 방에 올린 "할 일을 끝냈어요" 글(flow.mjs doneNote)을 제목과 요약으로 나눕니다. 그 글이 아니면 null.
 * 번역 칸(l10n 키 notes.flow.done)이 있으면 그 params 로 나누고 넘길 내용 안내를 보는 사람 언어로 붙여요.
 * 번역 칸이 없는 옛 글은 한국어 본문(「제목」 할 일을 끝냈어요. + 빈 줄 + 요약)으로 알아봐요.
 * 방 본문이 첫 줄(무슨 할 일인지)을 도드라지게, 요약을 그 아래에 그립니다.
 */
export function flowDoneNote(body, l10n = null) {
  if (l10n?.key === 'notes.flow.done') {
    const p = l10n.params || {};
    const summary = [String(p.summary ?? '').trim(), p.handoff ? t('notes.flow.handoffPointer') : ''].filter(Boolean).join('\n\n');
    return { title: String(p.title ?? ''), summary };
  }
  const m = /^「([^\n]+)」 할 일을 끝냈어요\.(?:\n+([\s\S]*))?$/.exec(String(body || '').trim()); // hangul-ok: legacy flow-done bodies written before l10n
  return m ? { title: m[1], summary: String(m[2] || '').trim() } : null;
}

// ---------- 진행 단계 화면(보기 줄·편집 줄)

export const STEP_MIN_W = 62; // 보기 줄에서 단계 하나가 차지하는 최소 너비(px)

/**
 * 보기 줄에 단계를 몇 개 보일지. 폭이 모자라면 앞에서 (보일 수 - 1)개와 "+N" 한 칸을 보입니다(가로 스크롤 없음).
 * @returns {{ shown: number, more: number }} shown: 보이는 단계 수, more: 줄여서 가린 단계 수(0이면 모두 보임)
 */
export function stepperFit(width, count) {
  if (!Number.isFinite(width) || width <= 0) return { shown: count, more: 0 };
  const slots = Math.max(2, Math.floor(width / STEP_MIN_W));
  if (count <= slots) return { shown: count, more: 0 };
  return { shown: slots - 1, more: count - (slots - 1) };
}

/** 보기 줄에서 이름 아래에 보일 담당 역할: 정한 것은 "백엔드, 프론트", 정하지 않은 단계는 "AI가 판단", 마지막 완료류 단계는 비움. */
export const stepRoles = (stage, last = false) => shownRoles(stage).join(', ') || (stageClosing(stage, last) ? '' : t('flow.roles.botDecides'));

/** 편집 줄의 담당 역할 칸: 칩으로 보일 것(앞에서 max 개)과 가린 수. 비었으면 흐린 글자(text). */
export function roleCells(stage, last = false, max = 2) {
  const roles = shownRoles(stage);
  return { chips: roles.slice(0, max), more: Math.max(0, roles.length - max), text: roles.length ? '' : rolesText(stage, last) };
}

/** 내 AI가 일할 수 없는 이유를 문장으로(순수 함수). 메인 프로세스의 이유는 "…없어서"처럼 뒤를 잇는 조각이라 그대로 보이면 문장이 끊깁니다. */
export function notReadyText(reason, tail = t('flow.notReady.tail')) {
  const r = String(reason || '').trim();
  if (!r) return t('flow.notReady.none');
  // 메인이 주는 이유는 한국어라서 다른 언어에서는 쓰지 않고 완결된 문장만 보입니다(사전의 함수 값이 정함, 문장 번역은 3단계).
  return t('flow.notReady.withReason', { reason: r, tail });
}

/**
 * 작업 흐름 카드의 실패 글: 메인이 까닭을 적어 준 거절(코드가 있음)은 그 글을, 그 밖(까닭을 모르는 오류)은 일반 글을 보여요.
 * "바꾸지 못했어요"만 보여 "작업 공간을 먼저 열어 주세요" 같은 할 일이 가려졌어요(MA4b-09).
 */
export const flowErrorText = (e, t) => (e?.code && e?.message && e.code !== 'error' && !/^E[A-Z]+$|^ERR_/.test(String(e.code)) ? e.message : t('room.info.failedChange'));

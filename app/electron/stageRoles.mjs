// 진행 단계의 담당 역할과 단계 담당자(순수 함수). 방 서버·화면(src)·메인 프로세스가 같은 규칙을 씁니다.
// 이 파일의 사본이 server/src/stageRoles.mjs 에 있습니다(앱 시험이 두 파일이 같은지 확인). 고치면 사본도 같게 맞춥니다.
// 설계는 docs/flow-design.md 3절.

export const STAGE_ROLES_MAX = 5; // 단계 하나의 담당 역할 수
export const STAGE_ROLE_MAX = 20; // 담당 역할 이름의 글자 수

// hangul-ok-start: 기본 단계·역할 이름은 저장하는 데이터(예전 앱이 읽는 글자). 화면은 stageLabel·roleLabel 로 보는 사람의 언어로 그림
// 저장된 담당 역할이 없는 단계는 이름으로 기본값을 정합니다(이 표에 없는 이름은 담당 없음).
// 이 표에 이름을 더하지 않습니다. 담당 역할이 저장되지 않은 방(예전 방)의 같은 이름 단계의 담당이 바뀝니다.
// 새 진행 방식의 단계(FEATURE_STAGES·ISSUE_STAGES)는 담당 역할을 목록에 직접 적습니다.
const DEFAULT_ROLES = { 기획: ['기획'], 디자인: ['디자인'], 퍼블리싱: ['퍼블리싱'], 'be 작업': ['백엔드'], 'fe 작업': ['프론트'], 검증: ['QA'] };

// 새 방에 처음 채우는 진행 단계(진행 방식). id 는 방을 만들 때 서버가 붙입니다.
// 기능 개발은 공간에 따로 정한 기본값이 없을 때의 내장 기본값입니다. 담당 역할은 이름 기본값(DEFAULT_ROLES)이 아니라 목록에 직접 적습니다.
export const FEATURE_STAGES = [
  { label: '기획(기술검토 포함)', roles: ['기획', '백엔드'] },
  { label: '디자인 결정', roles: ['디자인', '퍼블리싱', '백엔드'] },
  { label: '프론트 전달', roles: ['프론트'] },
  { label: '구현', roles: ['프론트', '백엔드'] },
  { label: '검증·확정', roles: ['기획', '디자인', '프론트', '백엔드'] },
];
// 이슈 처리: 기획 확인은 단계로 두지 않고, 필요하면 AI 가 기획 역할 구성원에게 질문합니다(지침 서식에 적음).
export const ISSUE_STAGES = [
  { label: '원인 파악', roles: ['프론트', '백엔드'] },
  { label: '수정', roles: ['프론트', '백엔드'] },
  { label: '검증·완료', roles: ['QA'] },
];
// hangul-ok-end
/** 작업 흐름을 시작할 바탕이 있는지: 이 방의 AI 지침(기획)이나 참고 링크. 둘 다 없으면 누구의 AI도 시작하지 않습니다. */
export const flowBasis = (room) => !!(String(room?.aiGuide || '').trim() || String(room?.link || '').trim());

/** 진행 단계 목록을 새로 떠서 돌려줍니다(받은 쪽이 고쳐도 원본이 바뀌지 않게). */
export const copyStages = (list) => list.map((s) => ({ label: s.label, roles: [...s.roles] }));

// 역할 이름 다듬기: 단계 이름과 같은 규칙입니다(보이지 않는 글자를 빼고 빈칸을 하나로 줄임).
export const roleText = (v) => String(v ?? '').normalize('NFKC').replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim();
// ---------- 기본 역할·단계의 이름표(id) (docs/i18n 설계 5.3.1)
// 기본으로 주는 역할·단계 이름은 저장할 때 지금처럼 한국어 이름(아래 표의 글자)으로 둡니다. 예전 앱·예전 방이 그 글자를 읽고 맞추기 때문입니다.
// 화면은 이 표로 이름표를 찾아 보는 사람의 언어(사전 stages.role.<id>·stages.stage.<id>)로 그리고, 표에 없는 이름(직접 쓴 이름)은 쓴 글자 그대로 둡니다.
// 사전의 한국어 값은 이 표의 글자와 같아야 합니다(시험이 확인). 표의 글자를 바꾸지 않습니다(저장된 방의 이름과 맞지 않게 됨).
// hangul-ok-start: 저장하는 기본 이름(데이터)과 맞출 때만 쓰는 별명
const ROLE_NAMES = { planning: '기획', design: '디자인', publishing: '퍼블리싱', frontend: '프론트', backend: '백엔드', qa: 'QA', other: '기타' };
/** 기본 역할의 이름표. */
export const ROLE_IDS = Object.keys(ROLE_NAMES);
// 역할을 맞출 때 같은 역할로 보는 다른 표기(소문자). 한국어 이름·이름표·영어 이름은 따로 적지 않아도 같은 역할로 봅니다.
const ROLE_ALIASES = { publishing: ['markup'], frontend: ['fe', '프론트엔드', 'front-end'], backend: ['be', 'back-end'] };
const ROLE_BY_ALIAS = new Map(ROLE_IDS.flatMap((id) => [[id, id], [ROLE_NAMES[id].toLowerCase(), id], ...(ROLE_ALIASES[id] || []).map((a) => [a, id])]));
const ROLE_BY_NAME = new Map(ROLE_IDS.map((id) => [ROLE_NAMES[id], id]));

// 기본 단계 이름: 진행 방식(FEATURE_STAGES·ISSUE_STAGES·공동 업무)의 단계, 예전 방의 단계(server/src/stages.js LEGACY_STAGES), 이름으로 담당을 정하던 예전 단계(DEFAULT_ROLES).
const STAGE_NAMES = {
  planningReview: '기획(기술검토 포함)', designDecision: '디자인 결정', frontendHandoff: '프론트 전달', build: '구현', verify: '검증·확정',
  investigate: '원인 파악', fix: '수정', verifyClose: '검증·완료',
  request: '요청 정리', work: '업무 진행', review: '결과 검토', done: '완료',
  planning: '기획', design: '디자인', publishing: '퍼블리싱', backendWork: 'BE 작업', frontendWork: 'FE 작업', verification: '검증',
};
// hangul-ok-end
/** 기본 단계 이름의 이름표. */
export const STAGE_IDS = Object.keys(STAGE_NAMES);
const STAGE_BY_NAME = new Map(STAGE_IDS.map((id) => [STAGE_NAMES[id], id]));

/** 역할 이름의 이름표: 한국어·영어 이름, 이름표, 줄여 부르는 말(대소문자 무시)이면 그 이름표, 직접 쓴 다른 이름이면 null. */
export function roleIdOf(label) {
  return ROLE_BY_ALIAS.get(roleText(label).toLowerCase()) ?? null;
}
/** 저장된 단계 이름이 기본 단계 이름이면 그 이름표, 직접 쓴 이름이면 null. */
export const stageIdOf = (label) => STAGE_BY_NAME.get(roleText(label)) ?? null;

/**
 * 화면에 보일 역할 이름: 저장된 글자가 기본 역할 이름(한국어 이름과 글자 그대로 같음)이면 보는 사람의 언어로, 직접 쓴 이름이면 쓴 글자 그대로.
 * 직접 쓴 'Design'·'design' 은 맞출 때만 기본 역할로 보고(roleKey), 보일 때는 쓴 그대로입니다.
 * @param {string} role 저장된 역할 이름
 * @param {(key: string) => string} t 보는 사람의 번역기
 */
export function roleLabel(role, t) {
  // 글자 그대로 찾습니다(다듬지 않음): 입력칸이 이 값을 보여 주므로, '기획 ' 처럼 적는 중인 빈칸이 사라지지 않게.
  const id = ROLE_BY_NAME.get(String(role ?? ''));
  return id ? t(`stages.role.${id}`) : String(role ?? '');
}
/**
 * 화면에 보일 단계 이름: 저장된 이름이 기본 단계 이름이면 보는 사람의 언어로, 직접 쓴 이름이면 쓴 글자 그대로.
 * @param {{ label?: string }} stage 단계(이름만 있어도 됨)
 * @param {(key: string) => string} t 보는 사람의 번역기
 */
export function stageLabel(stage, t) {
  const label = String(stage?.label ?? '');
  const id = STAGE_BY_NAME.get(label); // 글자 그대로(입력칸이 적는 중인 빈칸을 잃지 않게). 저장된 이름은 서버가 이미 다듬어 둠
  return id ? t(`stages.stage.${id}`) : label;
}

// 이름표 이전의 맞추기 열쇠(예전 앱의 roleKey). 예전 앱이 같은 역할로 보는지 가릴 때만 씁니다.
// hangul-ok-start: 예전 앱의 별명표(데이터)
const LEGACY_DEV_ROLES = new Map([['fe', '프론트'], ['frontend', '프론트'], ['프론트엔드', '프론트'], ['be', '백엔드'], ['backend', '백엔드']]);
// hangul-ok-end
const legacyKey = (value) => {
  const key = roleText(value).toLowerCase();
  return LEGACY_DEV_ROLES.get(key) ?? key;
};
/**
 * 저장할 역할 이름: 기본 역할을 다른 표기('Design', 'markup', 'Other' 등)로 적었는데 예전 앱이 그 표기를 기본 역할로 맞추지 못하면
 * 기본 역할의 저장 이름(한국어 이름)으로 바꿉니다. 예전 앱도 같은 역할로 맞추는 표기(fe, backend, QA 등)와 직접 쓴 이름은 쓴 그대로 둡니다.
 * 그래야 예전 앱·새 앱·서버가 단계 담당자를 같게 셉니다. 보일 때는 기본 역할이면 보는 사람의 언어로 보입니다(roleLabel).
 */
export function storedRole(text) {
  const id = roleIdOf(text);
  return id && legacyKey(text) !== legacyKey(ROLE_NAMES[id]) ? ROLE_NAMES[id] : text;
}

// 화면에는 구성원이 입력한 직무명을 보존하고, 단계·분담·질문 대상을 찾을 때만 같은 표기로 봅니다.
// 기본 역할은 이름표로 맞춥니다(디자인 = Design = design, 프론트 = frontend = fe). 직접 쓴 다른 이름은 소문자로 맞춥니다.
export function roleKey(value) {
  return roleIdOf(value) ?? roleText(value).toLowerCase();
}

/** 단계 이름으로 정하는 기본 담당 역할(없으면 빈 목록). */
export const defaultStageRoles = (label) => [...(DEFAULT_ROLES[roleText(label).toLowerCase()] || [])];

/**
 * 받은 담당 역할 목록을 다듬어 검사합니다. 같은 역할이 겹치면 하나만 남깁니다.
 * @returns {{ roles: string[], problem: string }} problem 이 비어 있지 않으면 받을 수 없는 값입니다.
 */
export function cleanStageRoles(input) {
  if (!Array.isArray(input) || input.some((r) => typeof r !== 'string')) return { roles: [], problem: '담당 역할이 올바르지 않아요.', problemKey: 'presets.stages.roleBad' }; // hangul-ok: 저장·서버 오류로 가는 한국어 글(Task 4.5 한국어 이름표), 화면은 problemKey 로 보는 사람 언어로 그림
  const seen = new Set();
  const roles = [];
  for (const raw of input) {
    const role = storedRole(roleText(raw)); // 예전 앱이 맞추지 못하는 기본 역할 표기는 저장 이름으로
    if (!role) return { roles: [], problem: '담당 역할 이름을 입력해 주세요.', problemKey: 'presets.stages.roleEmpty' }; // hangul-ok: 저장·서버 오류로 가는 한국어 글(Task 4.5 한국어 이름표), 화면은 problemKey 로 보는 사람 언어로 그림
    if ([...role].length > STAGE_ROLE_MAX) return { roles: [], problem: `담당 역할 이름은 ${STAGE_ROLE_MAX}자까지 입력할 수 있어요.`, problemKey: 'presets.stages.roleMax', problemParams: { max: STAGE_ROLE_MAX } }; // hangul-ok: 저장·서버 오류로 가는 한국어 글(Task 4.5 한국어 이름표), 화면은 problemKey 로 보는 사람 언어로 그림
    const key = roleKey(role);
    if (seen.has(key)) continue;
    seen.add(key);
    roles.push(role);
  }
  if (roles.length > STAGE_ROLES_MAX) return { roles: [], problem: `담당 역할은 단계마다 ${STAGE_ROLES_MAX}개까지 정할 수 있어요.`, problemKey: 'presets.stages.roleCount', problemParams: { max: STAGE_ROLES_MAX } }; // hangul-ok: 저장·서버 오류로 가는 한국어 글(Task 4.5 한국어 이름표), 화면은 problemKey 로 보는 사람 언어로 그림
  return { roles, problem: '' };
}

/** 단계의 담당 역할: 저장된 값이 있으면 그것(빈 목록도 그대로), 없으면 이름으로 정한 기본값. */
export const stageRoles = (stage) => (Array.isArray(stage?.roles) ? stage.roles.filter((r) => typeof r === 'string') : defaultStageRoles(stage?.label));

/** 단계 목록의 항목마다 roles 를 채웁니다(저장된 값이 없는 단계만 기본값으로). */
export const withStageRoles = (list) => list.map((s) => (Array.isArray(s.roles) ? s : { ...s, roles: defaultStageRoles(s.label) }));

/**
 * 단계 담당자: 방 구성원 가운데 역할이 그 단계의 담당 역할에 든 사람의 번호 목록(중지된 계정은 뺌).
 * @param {{ label?: string, roles?: string[] }} stage
 * @param {{ userId: number, role?: string, disabled?: boolean }[]} members 방 구성원(방을 읽은 응답의 members 모양)
 */
function roleAssignees(stage, members) {
  const wanted = new Set(stageRoles(stage).map(roleKey));
  if (!wanted.size) return [];
  return (members || []).filter((m) => m && !m.disabled && wanted.has(roleKey(m.role))).map((m) => m.userId);
}

/** 수락한 책임자만 인정합니다. 지목한 사람이나 다음 후보에게는 권한을 주지 않습니다. */
export function stageOwnerId(stage, members) {
  const id = stage?.assignment?.ownerId;
  return Number.isSafeInteger(id) && members?.some((m) => m && !m.disabled && m.userId === id) ? id : null;
}

/** 역할 담당자는 수락한 책임자와 함께 계속 참여합니다. */
export function stageAssignees(stage, members) {
  const ids = roleAssignees(stage, members);
  const owner = stageOwnerId(stage, members);
  if (owner !== null && !ids.includes(owner)) ids.push(owner);
  return ids;
}

/** 역할 담당자도 수락한 책임자도 없는 단계인지. */
export const stageUnassigned = (stage, members) => stageAssignees(stage, members).length === 0;

/** 담당 역할을 정하지 않은 단계인지. */
export const stageOpen = (stage) => stageRoles(stage).length === 0;

// 흐름을 닫는 이름의 마지막 단계("완료" 등)는 누구도 응답할 필요가 없습니다(방마다 구성원 수만큼 조사가 도는 것을 막음).
const CLOSING = new Set(['완료', '종료', '끝', 'done', 'closed']); // hangul-ok: 저장된 기본 단계 이름(데이터, Task 4.5 한국어 이름표)
/** 흐름을 닫는 단계인지: 담당 역할을 정하지 않은, 닫는 이름의 마지막 단계. */
export const stageClosing = (stage, last = false) => !!last && stageOpen(stage) && CLOSING.has(roleText(stage?.label).toLowerCase());

/**
 * 단계의 방식. 모든 단계가 같은 규칙으로 갑니다(docs/flow-design.md 3절).
 * - 'assigned': 담당 역할에 맞는 구성원과 수락한 책임자가 응답할 사람입니다.
 * - 'judged':   역할 담당자도 수락한 책임자도 없음("AI가 판단하는 단계"). 구성원 모두가 응답할 사람이고, 각자의 AI가 할 일이 있는지 판단합니다.
 * - 'closing':  흐름을 닫는 마지막 단계. 응답할 사람이 없습니다.
 * @param {boolean} last 단계 목록의 마지막 단계인지
 */
export function stageMode(stage, members, last = false) {
  if (stageClosing(stage, last)) return 'closing';
  return stageAssignees(stage, members).length ? 'assigned' : 'judged';
}
/** "AI가 판단하는 단계"인지. */
export const stageJudged = (stage, members, last = false) => stageMode(stage, members, last) === 'judged';

/** 그 단계에서 응답할 사람의 번호 목록: 담당자들, 없으면 구성원 모두(중지된 계정 제외). 흐름을 닫는 단계는 빈 목록. */
export function stageResponders(stage, members, last = false) {
  const mode = stageMode(stage, members, last);
  if (mode === 'closing') return [];
  return mode === 'assigned' ? stageAssignees(stage, members) : (members || []).filter((m) => m && !m.disabled).map((m) => m.userId);
}

export const ADVANCE_WAIT_MS = 5 * 60e3; // 다른 응답할 사람을 기다리는 시간(단계에 들어온 때부터)
export const ADVANCE_OPEN_MS = 30 * 60e3; // 접속해 있는 응답할 사람이 있는데 아무도 응답하지 않을 때, 넘길 권한을 구성원 모두에게 여는 때(단계에 들어온 때부터)
export const ADVANCE_TURN_MS = 2 * 60e3; // 넘길지 물음을 받은 사람이 답하지 않으면 다음 사람에게 넘어가는 시간
export const PLAN_TURN_MS = 3 * 60e3; // 제안 차례: 앞사람이 아무것도 하지 않을 때 기다리는 시간
export const PLAN_BUSY_MS = 10 * 60e3; // 제안 차례: 앞사람의 AI가 판단하는 중이거나 제안 확인을 기다리는 중일 때 기다리는 시간
export const ADVANCE_FIRST_MS = 2 * 60e3; // 방을 만든 직후 첫 단계에서 넘기기 물음을 미루는 시간(다른 구성원이 들어와 역할·AI 참여를 정할 시간)
export const ADVANCE_GRACE_MS = 30e3; // 손으로 "할 일 없음"을 표시한(제안을 거절한) 직후 넘기기 물음을 미루는 시간(그 사이 할 일을 적을 수 있게)
// AI가 일하는 중인 사람은 끝날 때까지 기다립니다. 제안 확인 대기(plan_review)는 사람이 자리를 비웠을 수 있어, 이미 응답한 다른 사람이 있으면 여는 시간(openMs)까지만 기다립니다.
const BUSY_FLOW = new Set(['planning', 'working', 'result_review']);
const IN_FLOW = new Set(['planning', 'plan_review', 'working', 'result_review']);
const stamp = (v) => Date.parse(v || '') || 0;

/** 이번 방문(stageSeq)에서 이 사람이 그 단계에 응답했는지: 그 단계에 내 할 일('안 함' 제외)을 올렸거나(예전에 올린 것을 이번 방문에 다시 열거나 끝낸 것 포함) "할 일 없음"을 표시했습니다. */
export function stageResponded(userId, stageId, stageSeq, tasks, passes) {
  const seq = Number(stageSeq) || 0;
  return (tasks || []).some((t) => t && t.stageId === stageId && t.ownerId === userId && t.status !== 'dropped' && (Number(t.stageSeq) || 0) === seq)
    || (passes || []).some((p) => p && p.stageId === stageId && p.userId === userId && (Number(p.stageSeq) || 0) === seq);
}

// ---------- 같은 역할이 여럿인 단계: 맡기(선점)와 나눠 맡기 (docs/flow-design.md 3절 "맡기")
// 그 단계의 응답할 사람 가운데 역할(구성원의 role)이 같은 사람이 둘 이상이면, 먼저 할 일을 올린 사람이 그 단계의 그 역할을 맡습니다.
// 맡은 사람이 있으면 같은 역할의 다른 사람은 응답한 것으로 봅니다(그 사람의 AI는 제안 조사를 돌리지 않음). 역할이 다른 사람끼리는 각자 응답합니다.

const taskOrder = (a, b) => (Number.isSafeInteger(a.id) && Number.isSafeInteger(b.id) ? a.id - b.id : stamp(a.createdAt) - stamp(b.createdAt));
/** 할 일을 올린 사람(잠근 사람). 예전 서버·예전 행에는 없으니 맡은 사람으로 봅니다. */
export const taskCreator = (t) => (Number.isSafeInteger(t?.createdBy) ? t.createdBy : t?.ownerId);

/**
 * 같은 역할이 둘 이상인 응답할 사람 묶음마다 맡은 사람을 찾습니다.
 * 맡은 사람(claimer) = 그 묶음의 사람이 맡은, 이번 방문의 '안 함'이 아닌 할 일 가운데 가장 먼저 올린 것의 주인.
 * 스스로 올린 할 일(올린 사람 = 맡은 사람)을 먼저 보고, 없으면 가장 먼저 올린 할 일의 주인입니다. 승인 전의 분담 요청(올린 사람 ≠ 맡은 사람이고 '할 일')은
 * 담당 후보가 아닙니다(분담을 요청한 사람이 담당을 넘긴 뒤 승인 전인 사람이 담당이 되어 같은 역할의 다음 사람이 멈추지 않게).
 * owners: 그 묶음에서 이번 방문에 할 일을 맡은 사람들(나눠 맡았으면 여럿, 올린 순서).
 * @returns {Map<string, { ids: number[], claimer: number|null, owners: number[] }>} 역할 열쇠 → 묶음(같은 역할이 둘 이상인 묶음만)
 */
export function stageClaims({ stage, members, tasks, stageSeq, last = false }) {
  const by = new Map((members || []).filter((m) => m && !m.disabled).map((m) => [m.userId, m]));
  const groups = new Map();
  for (const id of stageResponders(stage, members, last)) {
    const key = roleKey(by.get(id)?.role);
    if (!key) continue; // 역할을 정하지 않은 사람은 묶지 않음
    groups.set(key, [...(groups.get(key) || []), id]);
  }
  const seq = Number(stageSeq) || 0;
  const out = new Map();
  for (const [key, ids] of groups) {
    if (ids.length < 2) continue;
    const list = (tasks || []).filter((t) => t && t.stageId === stage?.id && t.status !== 'dropped' && (Number(t.stageSeq) || 0) === seq && ids.includes(t.ownerId)).sort(taskOrder);
    const first = list.find((t) => taskCreator(t) === t.ownerId) || list.find((t) => !(taskCreator(t) !== t.ownerId && t.status === 'todo'));
    out.set(key, { ids, claimer: first ? first.ownerId : null, owners: [...new Set(list.map((t) => t.ownerId))] });
  }
  return out;
}

/** 이 사람이 든 "같은 역할 묶음"(없으면 null). 함께 같은 역할을 맡을 수 있는 사람들(ids)과 맡은 사람(claimer)을 줍니다. */
export function claimOf({ stage, members, tasks, stageSeq, userId, last = false }) {
  for (const g of stageClaims({ stage, members, tasks, stageSeq, last }).values()) if (g.ids.includes(userId)) return g;
  return null;
}

/**
 * 이번 방문에서 이 사람의 몫이 끝났는지: 스스로 응답했거나(stageResponded), 같은 역할의 다른 사람이 맡았음.
 * 넘기기 조건(기다리는 사람)·"내 차례"·제안 차례가 이 값을 씁니다.
 */
export function stageCovered(userId, stage, { members, tasks, passes, stageSeq, last = false }) {
  if (stageResponded(userId, stage?.id, stageSeq, tasks, passes)) return true;
  if (stageOwnerId(stage, members) === userId) return false;
  const g = claimOf({ stage, members, tasks, stageSeq, userId, last });
  return !!g && g.claimer !== null && g.claimer !== userId;
}

/** 그 구성원이 지금 예전 앱(접속해 있지만 작업 흐름을 지원하지 않음)을 쓰는지. 분담 요청을 받으면 승인·거절을 하지 못합니다. */
export const oldApp = (m) => !!m && m.online !== false && m.flowApp === false;

/** 그 구성원의 앱이 지금 접속해 있고 작업 흐름을 지원하는지(예전 앱은 flowApp 이 false). */
export const flowOnline = (m) => !!m && !m.disabled && m.online !== false && m.flowApp !== false;

/**
 * 그 구성원이 작업 공간 에이전트로 흐름에 참여하는지. 구성원 줄의 agent 칸('on'·'off')이 먼저이고,
 * 칸이 없는 옛 구성원은 예전 규칙(봇이 켜져 있으면 참여)으로 읽습니다.
 */
export const agentOn = (m) => !!m && (m.agent ? m.agent === 'on' : !!m.ai && m.ai !== 'none');

/**
 * 그 구성원의 AI가 지금 작업 흐름에 참여할 수 있는지: AI를 쓰고, AI가 켜져 있고, 앱이 흐름을 지원하고,
 * 그 방에서 "내 AI 참여"를 끄거나 아직 정하지 않은 사람이 아님(flowAuto 가 'off'·'unset' 이면 AI 없이 사람으로 응답하는 사람).
 */
export const flowAble = (m) => !!m && !m.disabled && agentOn(m) && m.aiStatus !== 'offline' && m.flowApp !== false && m.flowAuto !== 'off' && m.flowAuto !== 'unset';

/**
 * 지금 단계를 넘길지 물을 때가 됐는지(방 서버의 "넘길 차례"·넘기기 권한, 앱의 넘기기 물음, 화면의 단추가 같은 규칙을 씁니다).
 * 조건: 끝나지 않은 할 일이 없고(중지된 계정의 것은 세지 않음), 기다리는 사람이 없고, 응답한 사람이 있음.
 * - 기다리는 사람: AI가 흐름에 참여할 수 있는(flowAble) 응답할 사람 가운데 이번 방문에서 응답하지 않은 사람.
 *   단계에 들어온 뒤 waitMs 까지만 기다리고, 그 사람의 AI가 일하는 중(planning·working·result_review)이면 계속 기다립니다.
 *   AI가 낸 제안을 확인하는 중(plan_review)인 사람은 openMs 까지 기다립니다(그 사람의 일이 빠진 채 넘어가지 않게). 그 뒤에 묻게 되면 reviewing 에 그 사람들을 싣습니다.
 * - 응답한 사람이 아무도 없으면 넘기자고 묻지 않습니다. 응답할 사람 가운데 흐름을 타고 있는 사람(제안 확인 대기 포함)이 있으면 그대로 기다리고,
 *   없으면 넘길 권한을 방 구성원 모두에게 엽니다(open): 접속해 있는 응답할 사람이 아무도 없으면 단계에 들어온 뒤 waitMs,
 *   접속해 있는 사람이 있으면 openMs 뒤. 열린 뒤 스스로 묻는 것은 기획이 있는 방뿐이고, 묻는 순서는 응답할 사람이 먼저입니다.
 * - 물을 수 있는 사람이 모두 꺼져 있거나 예전 앱이면 물음을 띄울 곳이 없으니, 이때도 구성원 모두에게 엽니다.
 * @param {{ room: { stage, stages, stageSeq, stageAt, archived, guide? }, members: object[], tasks: object[], passes: object[], now?: number, waitMs?: number, openMs?: number, graceMs?: number }} p
 *   members: { userId, role, disabled, ai, aiStatus, flow, online?, flowApp?, flowAuto? }, tasks: { stageId, ownerId, status, stageSeq, doneAt?, updatedAt? },
 *   passes: { stageId, userId, stageSeq, byAi?, createdAt? }. room.guide: 이 방에 기획(AI 지침)이 있는지.
 * @returns {{ ready, empty, unanswered, open, opening?, reviewing?: number[], askIds: number[], waiting: number[], until: number, since: number, from?, to? }}
 *   empty: 이번 방문에서 끝낸 할 일이 없음. unanswered: 응답한 사람 없이 구성원 모두에게 열림. open: 넘길 권한이 구성원 모두에게 열림.
 *   askIds: 물을 수 있는 사람(순서대로). until: 조건이 시간으로 풀리는 때(ms, 없으면 0). since: 조건이 찬 때(누구에게 물을 차례인지 셀 때 씀).
 */
export function advanceState(p) {
  const state = advanceCore(p);
  // 담당자 지정의 수락을 기다리는 동안에는 넘기자고 스스로 묻지 않습니다(누가 맡을지 정하는 중).
  // 넘길 권한이 시간이 지나 구성원 모두에게 열리는 것(open)은 그대로 둡니다: 지목받은 사람이 답하지 않아도 단계가 멈추지 않게.
  const stage = (Array.isArray(p?.room?.stages) ? p.room.stages : []).find((x) => x && x.id === p.room.stage);
  return stage?.assignment?.nextId != null && state.from ? { ...state, ready: false, askIds: [] } : state;
}
function advanceCore({ room, members, tasks, passes, now = Date.now(), waitMs = ADVANCE_WAIT_MS, openMs = ADVANCE_OPEN_MS, graceMs = ADVANCE_GRACE_MS, firstMs = ADVANCE_FIRST_MS }) {
  const none = { ready: false, empty: false, unanswered: false, open: false, askIds: [], waiting: [], until: 0, since: 0 };
  const stages = Array.isArray(room?.stages) ? room.stages : [];
  const at = stages.findIndex((x) => x && x.id === room?.stage);
  if (at < 0 || at === stages.length - 1 || room.archived) return none;
  const stage = stages[at];
  const seq = Number(room.stageSeq) || 0;
  const from = { id: stage.id, label: stage.label };
  const to = { id: stages[at + 1].id, label: stages[at + 1].label };
  const active = new Map((members || []).filter((m) => m && !m.disabled).map((m) => [m.userId, m]));
  const here = (tasks || []).filter((t) => t && t.stageId === stage.id && t.status !== 'dropped');
  // 끝나지 않은 할 일(중지된 계정이 맡은 것은 아무도 끝낼 수 없으니 막지 않음)
  if (here.some((t) => t.status !== 'done' && active.has(t.ownerId))) return { ...none, from, to };
  const responders = stageResponders(stage, members, false).filter((id) => active.has(id));
  const responded = (id) => stageResponded(id, stage.id, seq, tasks, passes);
  // 같은 역할의 다른 사람이 맡았으면 응답한 것으로 봅니다(그 사람을 기다리지 않음).
  const covered = (id) => stageCovered(id, stage, { members, tasks, passes, stageSeq: seq });
  const entered = stamp(room.stageAt);
  const allIds = [...active.keys()].sort((a, b) => a - b);
  // 응답한 사람이 아무도 없음: 넘기자고 묻지 않고, 응답할 사람이 흐름을 타고 있지 않을 때만 시간이 지나면 구성원 모두에게 엽니다.
  if (!responders.some(responded)) {
    if (responders.some((id) => IN_FLOW.has(active.get(id).flow))) return { ...none, waiting: responders.filter((id) => IN_FLOW.has(active.get(id).flow)), from, to };
    const wait = responders.some((id) => flowOnline(active.get(id))) ? openMs : waitMs;
    if (entered && now - entered < wait) return { ...none, until: entered + wait, opening: true, from, to };
    // 묻는 순서: 응답할 사람(담당자) 먼저, 그다음 나머지 구성원
    const order = [...responders.slice().sort((a, b) => a - b), ...allIds.filter((id) => !responders.includes(id))];
    // 스스로 묻는 것은 기획이 있는 방에서, 첫 단계가 아닐 때만입니다(막 만든 방의 첫 단계는 아직 설정 중일 수 있어 진행 줄의 [넘기기]만 둠).
    return { ready: !!room.guide && order.length > 0 && at > 0, empty: true, unanswered: true, open: true, askIds: order, waiting: [], until: 0, since: entered + wait, from, to };
  }
  const late = !entered || now - entered >= waitMs;
  const later = !entered || now - entered >= openMs;
  const waiting = [];
  const reviewing = []; // 제안을 확인하는 중인데 여는 시간이 지나 더 기다리지 않는 사람
  let until = 0;
  for (const id of responders) {
    const m = active.get(id);
    if (!flowAble(m) || covered(id)) continue;
    if (BUSY_FLOW.has(m.flow)) waiting.push(id);
    else if (m.flow === 'plan_review') {
      if (later) reviewing.push(id);
      else { waiting.push(id); until = Math.max(until, entered + openMs); }
    } else if (!late) { waiting.push(id); until = Math.max(until, entered + waitMs); }
  }
  if (waiting.length) return { ...none, waiting, until, from, to };
  const visitPasses = (passes || []).filter((p) => p && p.stageId === stage.id && (Number(p.stageSeq) || 0) === seq && active.has(p.userId));
  // 손으로 "할 일 없음"을 표시한(제안을 거절한) 직후에는 잠깐 미룹니다.
  const manual = Math.max(0, ...visitPasses.filter((p) => !p.byAi).map((p) => stamp(p.createdAt)));
  if (manual && now - manual < graceMs) return { ...none, until: manual + graceMs, from, to };
  const done = here.filter((t) => t.status === 'done' && (Number(t.stageSeq) || 0) === seq && active.has(t.ownerId));
  const empty = !done.length;
  const answered = allIds.filter(responded);
  const can = (id) => canActOnStage(stage, members, id);
  // 끝낸 할 일이 있으면 그 단계에서 할 일을 맡았던 사람에게(마지막으로 끝낸 사람부터), 없으면 응답한 사람에게 묻습니다.
  const finished = [...done].sort((a, b) => stamp(b.doneAt || b.updatedAt) - stamp(a.doneAt || a.updatedAt) || a.ownerId - b.ownerId).map((t) => t.ownerId);
  let askIds = (empty ? answered : [...new Set(finished)]).filter(can);
  if (!askIds.length) askIds = answered.filter(can);
  // 응답하지 않은 사람을 기다리다 시간이 지나 조건이 찼으면, 그때(단계에 들어온 뒤 waitMs)부터 차례를 셉니다.
  const awaited = responders.some((id) => flowAble(active.get(id)) && !covered(id));
  const last = Math.max(entered, awaited && entered ? entered + (reviewing.length ? openMs : waitMs) : 0, manual ? manual + graceMs : 0, ...done.map((t) => stamp(t.doneAt || t.updatedAt)), ...visitPasses.map((p) => stamp(p.createdAt)));
  // 물을 수 있는 사람이 모두 꺼져 있거나 예전 앱이면 창을 띄울 곳이 없습니다. 구성원 누구나 넘길 수 있게 엽니다.
  const open = askIds.length > 0 && !askIds.some((id) => flowOnline(active.get(id)));
  // 방을 만든 직후의 첫 단계: 다른 구성원이 들어와 설정할 시간 동안은 스스로 묻지 않습니다(room.createdAt 을 알 때만. 진행 줄의 [넘기기]는 그대로).
  const made = at === 0 ? stamp(room.createdAt) : 0;
  if (made && now - made < firstMs) return { ...none, until: made + firstMs, from, to };
  return { ready: askIds.length > 0, empty, unanswered: false, open, askIds, waiting, until: 0, since: last, from, to, ...(reviewing.length ? { reviewing } : {}) };
}

/**
 * 제안 차례: 같은 단계의 응답할 사람이 여럿이면, 번호(userId) 순으로 앞사람이 응답(할 일을 올림 또는 "할 일 없음" 표시)한 뒤에
 * 다음 사람의 AI가 제안 조사를 시작합니다(같은 역할의 두 AI가 같은 일을 각자 제안하지 않게). 모든 앱이 같은 값으로 같은 답을 냅니다.
 * 같은 역할에서 먼저 할 일을 올린 사람이 그 역할을 맡으면(stageClaims) 같은 역할의 뒷사람은 조사하지 않습니다(planCheck 의 'claimed').
 * 앞사람이 "할 일 없음"이면 다음 사람이 맡을 차례가 됩니다.
 * 앞사람은 건너뜁니다: 접속해 있지 않거나, 흐름에 참여하지 않거나(flowAble 아님), 단계에 들어온 뒤 자기 차례까지의 시간
 * (자리마다 turnMs, 그 사람의 AI가 판단하는 중·제안 확인 대기면 busyMs)이 지나도 응답이 없을 때.
 * @returns {{ mine: boolean, until: number, waitingFor: number|null }} mine: 지금 내 차례인지. until: 차례가 시간으로 넘어오는 때(ms, 없으면 0)
 */
export function planTurn({ room, members, tasks, passes, meId, now = Date.now(), turnMs = PLAN_TURN_MS, busyMs = PLAN_BUSY_MS }) {
  const stages = Array.isArray(room?.stages) ? room.stages : [];
  const at = stages.findIndex((x) => x && x.id === room?.stage);
  if (at < 0) return { mine: true, until: 0, waitingFor: null };
  const order = stageResponders(stages[at], members, at === stages.length - 1).slice().sort((a, b) => a - b);
  const me = order.indexOf(meId);
  if (me <= 0) return { mine: true, until: 0, waitingFor: null };
  const by = new Map((members || []).map((m) => [m.userId, m]));
  const seq = Number(room.stageSeq) || 0;
  const entered = stamp(room.stageAt);
  for (let i = 0; i < me; i++) {
    const m = by.get(order[i]);
    if (!flowAble(m) || !flowOnline(m) || stageCovered(order[i], stages[at], { members, tasks, passes, stageSeq: seq, last: at === stages.length - 1 })) continue;
    const limit = entered + (i + 1) * (m.flow === 'planning' || m.flow === 'plan_review' ? busyMs : turnMs);
    if (!entered || now >= limit) continue;
    return { mine: false, until: limit, waitingFor: order[i] };
  }
  return { mine: true, until: 0, waitingFor: null };
}

/**
 * 넘길지 누구에게 물을 차례인지. 물음은 한 사람에게만 띄웁니다: 물을 수 있는 사람(askIds) 가운데 앱이 접속해 있고 흐름을 지원하는 사람을
 * 순서대로 한 바퀴만 돌며, 한 사람이 turnMs 안에 답하지 않으면 다음 사람 차례가 됩니다. 한 바퀴를 돌면 창은 더 띄우지 않습니다(over).
 * 모든 앱이 같은 값으로 같은 사람을 고릅니다.
 * @returns {{ asker: number|null, until: number, over: boolean }} asker: 지금 물음을 받을 사람(없으면 null). until: 다음 사람으로 넘어가는 때(ms)
 */
export function advanceTurn(state, { members, now = Date.now(), turnMs = ADVANCE_TURN_MS } = {}) {
  if (!state?.ready) return { asker: null, until: 0, over: false };
  const by = new Map((members || []).map((m) => [m.userId, m]));
  const order = state.askIds.filter((id) => flowOnline(by.get(id)));
  if (!order.length) return { asker: null, until: 0, over: true };
  const since = state.since || now;
  const slot = Math.max(0, Math.floor((now - since) / turnMs));
  if (slot >= order.length) return { asker: null, until: 0, over: true };
  return { asker: order[slot], until: since + (slot + 1) * turnMs, over: false };
}

/** 이 사람이 그 단계의 일을 하고 넘길 수 있는지: 단계 담당자이거나, 담당 없음인 단계의 방 구성원. */
export function canActOnStage(stage, members, userId) {
  if (userId == null) return false;
  if (stageOwnerId(stage, members) === userId) return true;
  const assignees = roleAssignees(stage, members);
  return assignees.length ? assignees.includes(userId) : (members || []).some((m) => m && !m.disabled && m.userId === userId);
}

// "(으)로": 받침이 없거나 ㄹ 받침이면 '로', 그 밖의 받침이면 '으로'. 한글로 끝나지 않으면 '(으)로'.
function toward(word) {
  const code = String(word || '').trim().slice(-1).charCodeAt(0);
  if (!(code >= 0xac00 && code <= 0xd7a3)) return '(으)로'; // hangul-ok: 서버 안내 글의 한국어 조사(한국어 전용)
  const jong = (code - 0xac00) % 28;
  return jong === 0 || jong === 8 ? '로' : '으로'; // hangul-ok: 서버 안내 글의 한국어 조사(한국어 전용)
}
/** 진행 단계가 바뀌었다는 안내 한 줄(방 서버가 남기는 안내 글의 본문이고, 화면도 같은 문구를 그립니다). */
export const stageMovedText = (label) => `진행 단계를 ‘${label}’${toward(label)} 넘겼어요.`; // hangul-ok: 방 서버가 남기는 안내 글 본문(기기를 떠나는 한국어, 화면은 사전 system.* 으로 그림)
/** 지목받은 사람이 그 단계의 담당자를 맡았다는 안내 한 줄(방 서버가 남기는 본문이고, 화면은 사전 system.stageAssign.accepted 로 그립니다). */
export const stageAcceptedText = (label) => `‘${label}’ 단계의 담당자를 맡았어요.`; // hangul-ok: 방 서버가 남기는 안내 글 본문(기기를 떠나는 한국어, 화면은 사전 system.stageAssign)
/** 지목받은 사람이 그 단계의 담당자 지정을 거절했다는 안내 한 줄(방 서버가 남기는 본문이고, 화면은 사전 system.stageAssign.declined 로 그립니다). */
export const stageDeclinedText = (label) => `‘${label}’ 단계의 담당자 지정을 거절했어요.`; // hangul-ok: 방 서버가 남기는 안내 글 본문(기기를 떠나는 한국어, 화면은 사전 system.stageAssign)

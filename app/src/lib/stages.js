// 방의 진행 단계: 방마다 순서 있는 { id, label, roles } 목록을 갖고, 현재 단계(room.stage)는 그 목록의 id 입니다.
// 개수·길이·중복 규칙은 서버(server/src/stages.js)와 같습니다. 서버가 다시 검사하고, 화면은 보내기 전에 먼저 알려 줍니다.
// roles 는 그 단계의 담당 역할입니다. 담당 역할과 단계 담당자를 구하는 규칙은 서버·메인 프로세스와 같은 파일(electron/stageRoles.mjs)을 씁니다.
import { FEATURE_STAGES, cleanStageRoles, copyStages, roleLabel, stageLabel as stageLabelOf } from '../../electron/stageRoles.mjs';
import { t } from '../../core/i18n/index.mjs';

export { FEATURE_STAGES, ISSUE_STAGES, copyStages, flowBasis, STAGE_ROLES_MAX, STAGE_ROLE_MAX, roleKey, roleText, defaultStageRoles, cleanStageRoles, stageRoles, withStageRoles, stageOwnerId, stageAssignees, stageUnassigned, stageOpen, stageClosing, stageMode, stageResponders, stageResponded, stageClaims, claimOf, stageCovered, taskCreator, advanceState, advanceTurn, flowAble, flowOnline, oldApp, planTurn, ADVANCE_WAIT_MS, canActOnStage, stageMovedText } from '../../electron/stageRoles.mjs';
// 화면에 보일 이름(기본 단계·역할은 보는 사람의 언어로, 직접 쓴 이름은 그대로). 단계 이름 다듬기(아래 stageLabel)와 이름이 겹쳐 stageLabelOf 로 씁니다.
export { ROLE_IDS, STAGE_IDS, roleIdOf, roleLabel, stageIdOf, stageLabel as stageLabelOf } from '../../electron/stageRoles.mjs';
export const STAGES_MIN = 2;

/** 방향 줄의 정할 사람 글: 사람(이름)·역할(보는 사람 언어)·빈 자리. solo(혼자인 채널)면 빈 자리 대신 그 한 사람(나)이에요(Mac 방향 카드·폰 작업 카드) */
export function deciderText(decider, members, tr, solo = false) {
  const alone = (members || []).filter((m) => m && !m.disabled);
  const vacant = solo && alone.length === 1 && alone[0].name ? alone[0].name : tr('flow.direction.emptySeat');
  if (Number.isSafeInteger(decider?.userId)) return (members || []).find((m) => m.userId === decider.userId)?.name || vacant;
  return decider?.role ? roleLabel(decider.role, tr) : vacant;
}
export const STAGES_MAX = 12;
export const STAGE_LABEL_MAX = 20;

// 내장 기본값(공간에 정한 값이 없을 때, "기능 개발" 진행 방식). id 는 방을 만들 때 서버가 붙입니다. 서버와 같은 목록입니다(stageRoles.mjs).
export const DEFAULT_STAGE_LABELS = FEATURE_STAGES.map((s) => s.label);
// 서버가 단계 목록을 주지 않을 때(예전 서버) 쓰던 5단계
const LEGACY = [
  { id: 'plan', label: '기획' }, // hangul-ok: built-in stage names stored as data; shown through stageLabelOf
  { id: 'design', label: '디자인 결정' }, // hangul-ok: built-in stage name (data)
  { id: 'handoff', label: '프론트 전달' }, // hangul-ok: built-in stage name (data)
  { id: 'build', label: '구현' }, // hangul-ok: built-in stage name (data)
  { id: 'verify', label: '검증·확정' }, // hangul-ok: built-in stage name (data)
];

export const defaultStageList = () => copyStages(FEATURE_STAGES);
// 서버는 단계마다 roles 를 줍니다. roles 가 없는 목록(예전 서버)의 담당 역할은 stageRoles(단계)가 이름으로 정합니다.
export const roomStages = (room) => (Array.isArray(room?.stages) && room.stages.length ? room.stages : LEGACY);
// 새 방에 처음 채우는 목록: 그 공간의 기본값, 없으면 내장 기본값
export const spaceStages = (space) => (Array.isArray(space?.defaultStages) && space.defaultStages.length ? space.defaultStages : defaultStageList());

// ①②③… (21번째부터는 숫자). 단계는 12개까지라 ⑫ 까지 씁니다.
const CIRCLED = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫';
export const stageNumber = (i) => CIRCLED[i] || String(i + 1);

// 현재 단계(목록에 없으면 첫 단계). n 은 목록 순서로 매긴 번호입니다.
export function stageOf(room) {
  const list = roomStages(room);
  const i = Math.max(0, list.findIndex((s) => s.id === room?.stage));
  return { ...list[i], n: stageNumber(i) };
}

// "기획 → 디자인 → …" 한 줄 요약. 앞에서 max 개만 보이고 나머지는 …
export function stagesLine(list, max = 3) {
  const names = list.map((s) => s.label.trim() || '…');
  return names.length > max ? `${names.slice(0, max).join(' → ')} → …` : names.join(' → ');
}

// 단계 이름 다듬기: 서버(server/src/stages.js)와 같은 규칙입니다. 보이지 않는 글자(제어·서식 문자)를 빼고 빈칸을 하나로 줄입니다.
// 붙여 넣은 이름이 보이지 않는 글자뿐이면 여기서 빈 이름으로 알아봅니다(서버까지 갔다가 오류로 돌아오지 않게).
export const stageLabel = (label) => String(label || '').normalize('NFKC').replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim();

// 편집기에서 단계 카드마다 붙이는 화면용 열쇠(React key). 새 단계는 id 가 없어서 자리 번호를 열쇠로 쓰면
// 순서를 바꿀 때 입력칸이 자리로 재사용되어 포커스·내용이 섞입니다. 목록과 같은 순서의 열쇠 목록을 따로 두고 함께 옮깁니다.
let stageKeySeq = 0;
export const newStageKeys = (n) => Array.from({ length: n }, () => `stage-${(stageKeySeq += 1)}`);

/**
 * 이름 칸에 적은 대로 고친 단계. was: 적기 전의 이름(새 단계는 ''). 저장기가 그 이름을 받아들이면 떼요(lib/stageEdit.js).
 * 보이던 이름을 도로 적으면 저장돼 있던 이름으로 돌아가요: 영어로 "Build"라고 보이던 [구현]이 글자만 "Build"인 다른 단계가 되지 않게.
 */
export function renameStage(s, text) {
  const was = s.was ?? s.label;
  return { ...s, was, label: text === stageLabelOf({ label: was }, t) ? was : text };
}

/**
 * 줄마다 이름이 왜 저장되지 못하는지: '' | 'empty' | 'tooLong' | 'duplicate'. base: 저장된 목록(없으면 적은 줄만 달라진 줄로 봐요).
 * 저장된 이름이 정말 같으면 달라진 줄에(없으면 겹친 줄 모두), 보이는 이름만 같으면 지금 이름을 적은 줄에만 말해요:
 * 기본 단계는 언어마다 다르게 보여서 영어로 쓰는 사람이 [구현]("Build") 옆에 "Build"를 만들 수 있지만, 서버는 다른 이름으로 받아요.
 * 이미 함께 있거나 되돌리기·동료·기본 단계에서 온 것까지 막으면 고친 것이 저장되지 않아요.
 */
export function stageRowProblems(list, base = null) {
  const low = (x) => stageLabel(x).toLowerCase();
  const rows = list.map((s) => {
    const name = stageLabel(s.label);
    const typed = s.was !== undefined && stageLabel(s.was) !== name;
    const moved = base ? !base.some((b) => b.id && b.id === s.id && stageLabel(b.label) === name) : typed;
    return { name, typed: typed && moved, moved, stored: low(s.label), shown: low(stageLabelOf(s, t)) };
  });
  return rows.map((r) => {
    if (!r.name) return 'empty';
    if ([...r.name].length > STAGE_LABEL_MAX) return 'tooLong';
    const others = rows.filter((x) => x !== r && x.name);
    const same = others.filter((x) => x.stored === r.stored);
    if (same.length && (r.moved || !same.some((x) => x.moved))) return 'duplicate';
    return r.typed && others.some((x) => x.shown === r.shown || x.stored === r.shown || x.shown === r.stored) ? 'duplicate' : '';
  });
}

/**
 * 화면에 보일 까닭(Mac 과 iPhone 이 함께 써요). rows: 줄마다의 글(없으면 ''), rest: 어느 줄의 일이 아닌 것(개수, 담당 역할)이라 목록 아래에 보일 글.
 * touched: 빈 이름을 말할 줄의 번호 Set. 새로 더한 빈 줄에 바로 빨간 글자가 뜨지 않게 해요.
 */
export function stageErrors(list, { base = null, touched = new Set() } = {}) {
  const found = stageRowProblems(list, base);
  const rows = found.map((k, i) => (!k || (k === 'empty' && !touched.has(i)) ? '' : t(`flow.stageError.${k}`, { max: STAGE_LABEL_MAX })));
  return { rows, rest: found.some(Boolean) ? '' : stagesProblem(list) };
}

// 보내기 전에 확인할 문제(없으면 ''). 서버와 같은 규칙이에요. 서버가 받는 목록을 앱이 막지 않아요.
export function stagesProblem(list) {
  if (list.length < STAGES_MIN || list.length > STAGES_MAX) return t('presets.stages.count', { min: STAGES_MIN, max: STAGES_MAX });
  const seen = new Set();
  for (const s of list) {
    const label = stageLabel(s.label);
    if (!label) return t('presets.stages.nameEmpty');
    if ([...label].length > STAGE_LABEL_MAX) return t('presets.stages.nameMax', { max: STAGE_LABEL_MAX });
    if (seen.has(label.toLowerCase())) return t('presets.stages.nameDup');
    seen.add(label.toLowerCase());
    if (s.roles !== undefined) {
      const { problem, problemKey, problemParams } = cleanStageRoles(s.roles);
      if (problem) return problemKey ? t(problemKey, problemParams) : problem;
    }
  }
  return '';
}

/** 단계를 고치는 화면의 저장 단추가 막힌 까닭(없으면 ''): 서버의 규칙과, 지금 적은 이름이 다른 단계와 같아 보이는 것. */
export const stagesHold = (list, base = null) => stagesProblem(list) || (stageRowProblems(list, base).some(Boolean) ? t('presets.stages.nameDup') : '');

// 서버로 보낼 모양(이름은 다듬고, id 는 있는 것만). 담당 역할은 목록에 있을 때만 싣습니다(없으면 서버가 지금 값을 그대로 둠).
export const stagesPayload = (list) => list.map((s) => ({ ...(s.id ? { id: s.id } : {}), label: stageLabel(s.label), ...(Array.isArray(s.roles) ? { roles: cleanStageRoles(s.roles).roles } : {}) }));

// 두 목록이 같은지(순서·이름·id·담당 역할 모두). 이름은 서버가 저장하는 모양으로 견줘요: 다듬어져 저장된 것을 아직 저장하지 않은 것으로 보지 않게
const rolesKey = (s) => (Array.isArray(s.roles) ? s.roles.join('\n') : '');
export const sameStages = (a, b) => a.length === b.length && a.every((s, i) => s.id === b[i].id && stageLabel(s.label) === stageLabel(b[i].label) && rolesKey(s) === rolesKey(b[i]));

// 단계 하나를 from 자리에서 빼 to 자리(옮긴 뒤의 번호)에 놓은 새 목록. 범위를 벗어나면 같은 목록을 돌려줍니다.
export function moveStage(list, from, to) {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from === to) return list;
  if (from < 0 || from >= list.length || to < 0 || to >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

// 끌어서 놓을 자리(slot: 0 이면 맨 앞, n 이면 맨 뒤 — 카드 사이의 틈 번호)를 moveStage 의 to 로 바꿉니다.
export const slotToIndex = (from, slot) => (slot > from ? slot - 1 : slot);

// 편집을 시작한 시점의 목록을 따로 떠 둡니다(취소할 때 그대로 되돌리려고). 안의 단계 객체도 새로 만들어 이후 고침과 섞이지 않습니다.
/**
 * 편집기 줄의 열쇠를 새로 만들어야 하는지: 줄 수가 달라졌거나, 편집기가 내보낸 목록(sent)과 다른 내용의 목록이 밖에서 들어왔을 때.
 * 같은 내용이면(편집기가 고친 것을 위에서 그대로 돌려준 것) 열쇠를 지켜 입력칸의 포커스가 유지됩니다.
 */
export function stageKeysStale(keyCount, value, sent) {
  if (keyCount !== value.length) return true;
  if (value === sent || !Array.isArray(sent)) return false;
  return sent.length !== value.length || value.some((s, i) => s.id !== sent[i].id || String(s.label ?? '') !== String(sent[i].label ?? ''));
}
export const snapshotStages = (list) => list.map((s) => ({ ...s, ...(s.assignment ? { assignment: { ...s.assignment } } : {}), ...(Array.isArray(s.roles) ? { roles: [...s.roles] } : {}) }));
// [취소]가 되돌아갈 목록: 편집하는 동안 밖에서 목록이 통째로 바뀌면(stale, 다른 사람이 단계를 바꿈) 그 새 목록으로 옮깁니다.
// 예전 목록을 그대로 두면 [취소]가 다른 사람의 변경을 되돌리고, 저장할 때 그 되돌림이 올라갑니다.
export const followStageSnap = (snap, stale, value) => (snap && stale ? snapshotStages(value) : snap);

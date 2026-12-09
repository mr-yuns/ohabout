// 방의 진행 단계 목록: 방마다 순서 있는 { id, label, roles } 목록을 갖고, 방의 현재 단계(rooms.stage)는 그 목록의 id 를 가리킵니다.
// 이름과 담당 역할은 방 제목처럼 서버가 아는 값입니다(평문). id 는 서버가 만들고, 이름을 바꿔도 그대로입니다.
// roles 는 그 단계의 담당 역할(0~5개)입니다. 저장된 값이 없는 단계(예전 방)는 읽을 때 이름으로 기본값을 채웁니다(stageRoles.mjs).
import { randomBytes } from 'node:crypto';
import { koT } from './i18n/index.mjs';
import { FEATURE_STAGES, STAGE_ROLE_MAX, STAGE_ROLES_MAX, cleanStageRoles, copyStages, defaultStageRoles } from './stageRoles.mjs';

export { stageAssignees, stageUnassigned, stageOpen, stageJudged, stageMode, stageResponders, stageResponded, stageClaims, claimOf, stageCovered, taskCreator, advanceState, advanceTurn, agentOn, flowAble, flowOnline, planTurn, canActOnStage, stageRoles, withStageRoles, defaultStageRoles, stageMovedText, storedRole } from './stageRoles.mjs';

export const STAGES_MIN = 2;
export const STAGES_MAX = 12;
export const STAGE_LABEL_MAX = 20;

// 내장 기본값(공간에 따로 정한 값이 없을 때 새 방에 들어가는 목록, { label, roles }). id 는 새 방을 만들 때 서버가 붙입니다.
// 앱의 "기능 개발" 진행 방식과 같은 목록입니다(stageRoles.mjs 의 FEATURE_STAGES).
export const defaultStages = () => copyStages(FEATURE_STAGES);
// 진행 단계를 고를 수 있게 되기 전의 방이 쓰던 5단계. 기존 방은 이 목록(id 그대로, 이름은 예전 표시 이름)으로 옮깁니다.
export const LEGACY_STAGES = [ // hangul-ok-start: 옛 방에 저장된 이름(데이터). 화면은 stageLabel 이 보는 사람의 언어로 그림
  { id: 'plan', label: '기획' },
  { id: 'design', label: '디자인 결정' },
  { id: 'handoff', label: '프론트 전달' },
  { id: 'build', label: '구현' },
  { id: 'verify', label: '검증·확정' },
]; // hangul-ok-end

// keyOrText: 'errors.…' 사전 키면 한국어 문구는 사전에서 만들고 key·params 를 함께 둬요(HTTP 층이 요청의 언어로 다시 그림). 아니면 글 그대로.
export class StagesError extends Error {
  constructor(code, keyOrText, params) {
    const isKey = /^errors\.\w+$/.test(keyOrText);
    super(isKey ? koT(keyOrText, params) : keyOrText);
    this.code = code;
    if (isKey) {
      this.key = keyOrText;
      if (params) this.params = params;
    }
  }
}

const bad = (keyOrText, params) => new StagesError('bad_stages', keyOrText, params);
// cleanStageRoles(Mac 과 같은 사본)는 한국어 문구만 돌려줘요. 요청의 언어로 그리려고 같은 한국어 문구가 나오는 사전 키를 찾아 키로 던져요(못 찾으면 글 그대로).
const ROLE_PROBLEMS = [['errors.bad_stage_roles'], ['errors.bad_stage_roles_2'], ['errors.bad_stage_roles_3', { max: STAGE_ROLE_MAX }], ['errors.bad_stage_roles_4', { max: STAGE_ROLES_MAX }]];
const roleProblem = (problem) => {
  const hit = ROLE_PROBLEMS.find(([key, params]) => koT(key, params) === problem);
  return hit ? bad(hit[0], hit[1]) : bad(problem);
};
const newId = (taken) => {
  let id;
  do id = 's' + randomBytes(5).toString('hex'); while (taken.has(id));
  return id;
};

// 받은 값을 검사해 { id, label, roles } 목록으로 만듭니다. existing 은 지금 목록으로, 거기 있는 id 만 그대로 이어받고
// 그 밖의 항목(id 가 없거나 모르는 id)에는 새 id 를 붙입니다(id 는 받은 값을 믿지 않고 서버가 정함).
// 담당 역할(roles)을 주지 않은 항목은 그 단계에 저장돼 있던 값을, 없으면 이름으로 정한 기본값을 넣습니다(roles 를 모르는 예전 앱이 고쳐도 지워지지 않게).
export function normalizeStages(input, existing = []) {
  if (!Array.isArray(input)) throw bad('errors.bad_stages');
  if (input.length < STAGES_MIN || input.length > STAGES_MAX) throw bad('errors.bad_stages_2', { min: STAGES_MIN, max: STAGES_MAX });
  const known = new Set(existing.map((s) => s.id));
  const kept = new Map(existing.filter((s) => Array.isArray(s.roles)).map((s) => [s.id, s.roles]));
  const used = new Set();
  const labels = new Set();
  const out = [];
  for (const item of input) {
    if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.label !== 'string') throw bad('errors.bad_stages');
    // 보이지 않는 글자를 빼고 공백을 하나로 줄입니다(눈으로 구분할 수 없는 이름이 겹쳐 들어가지 못하게).
    const label = item.label.normalize('NFKC').replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim();
    if (!label) throw bad('errors.bad_stages_3');
    if ([...label].length > STAGE_LABEL_MAX) throw bad('errors.bad_stages_4', { max: STAGE_LABEL_MAX });
    const key = label.toLowerCase();
    if (labels.has(key)) throw bad('errors.bad_stages_5');
    labels.add(key);
    let id = typeof item.id === 'string' && known.has(item.id) ? item.id : null;
    if (id && used.has(id)) throw bad('errors.bad_stages');
    if (id) used.add(id);
    let roles = (id && kept.get(id)) || defaultStageRoles(label);
    if (item.roles !== undefined) {
      const cleaned = cleanStageRoles(item.roles);
      if (cleaned.problem) throw roleProblem(cleaned.problem);
      roles = cleaned.roles;
    }
    out.push({ id, label, roles });
  }
  const taken = new Set([...known, ...used]);
  return out.map((s) => {
    if (s.id) return s;
    const id = newId(taken);
    taken.add(id);
    return { id, label: s.label, roles: s.roles };
  });
}

// 저장된 값(JSON 글)을 읽습니다. 모양이 틀리면 null.
export function parseStages(text) {
  if (!text) return null;
  try {
    const list = JSON.parse(text);
    return Array.isArray(list) && list.every((s) => s && typeof s.id === 'string' && typeof s.label === 'string') ? list : null;
  } catch {
    return null;
  }
}

// 현재 단계가 지워졌을 때 옮길 곳: 예전 목록에서 그 단계보다 앞에 있던 단계 가운데 남은 가장 가까운 것, 없으면 새 목록의 첫 단계.
export function stageAfterRemoval(oldList, newList, current) {
  if (newList.some((s) => s.id === current)) return current;
  const at = oldList.findIndex((s) => s.id === current);
  for (let i = at - 1; i >= 0; i--) if (newList.some((s) => s.id === oldList[i].id)) return oldList[i].id;
  return newList[0].id;
}

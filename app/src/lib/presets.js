// 진행 방식: 새 방을 만들 때 고르는 출발점입니다. 고르면 진행 단계(이름·담당 역할)·작업 흐름 켜기·AI 지침 서식이 채워지고, 그 뒤에도 고칠 수 있습니다.
// 내장 방식(기능 개발·이슈 처리·공동 업무·자유 논의)과 사람마다 서버에 저장해 둔 "내 방식"(GET/POST /api/me/stage-presets, 나만 봄)이 있습니다.
// 이슈 처리 방도 서버에는 기능 개발(kind 'feature') 방으로 만듭니다. 방 종류를 늘리지 않습니다(kind === 'feature' 를 보는 곳이 많음).
// 화면에서 쓰는 판단만 모은 순수 함수입니다(시험: test/presets.test.mjs).
import { FEATURE_STAGES, ISSUE_STAGES, copyStages, spaceStages, stageLabel, stageRoles, stagesHold } from './stages.js';
import { GUIDE_MAX } from './guideFile.js';
import { LOCALES, i18nFor, t } from '../../core/i18n/index.mjs';

export const PRESET_NAME_MAX = 30; // 서버(server/src/server.js 의 PRESET)와 같은 한도
export const PRESETS_MAX = 20;

// AI 지침: 기본 방식(기능 개발·이슈 처리)은 지침 칸을 비워 둡니다(사람이 직접 쓰거나 md 파일을 붙임).
// 내 방식에 저장한 지침 서식만 채웁니다. 방을 만들 때 내용을 채우지 않은 제목은 빼고 올립니다(guideToUpload, 내 방식의 서식용).
// 기획 확인처럼 지금 단계 역할 밖의 판단은 흐름 프롬프트의 공통 규칙으로 그 역할의 구성원에게 묻습니다(electron/flow.mjs QUESTION_RULES).

// 내장 진행 방식 카드. 카드 설명은 단계 수로 짧게 보입니다(presetCardDesc).
export const BUILTIN_PRESETS = [
  { key: 'feature', get name() { return t('presets.builtin.feature'); } },
  { key: 'issue', get name() { return t('presets.builtin.issue'); } },
  { key: 'collaboration', get name() { return t('presets.builtin.collaboration'); } },
  { key: 'discussion', get name() { return t('presets.builtin.discussion'); } },
];

export const mineKey = (id) => `mine:${id}`;

/** 새 방 창에서 링크 칸을 보일지: 자유 논의만 빼고 모든 진행 방식(기능 개발·이슈 처리·내 방식, 고른 방식을 지운 뒤 포함). */
export const linkFieldShown = (key) => key !== 'discussion';
const mineId = (key) => (typeof key === 'string' && key.startsWith('mine:') ? Number(key.slice(5)) : null);
/** 고른 방식의 내 방식(없으면 null). */
export const minePreset = (key, mine) => (mine || []).find((p) => p.id === mineId(key)) || null;

/** 진행 방식 카드의 짧은 설명 한 줄: "5단계", "3단계", 단계 없이는 이름이 다 말해서 빈 글, 내 방식은 "N단계" 또는 "N단계 · 흐름 꺼짐". */
export function presetCardDesc(key, { space, mine } = {}) {
  if (key === 'discussion') return '';
  const fill = presetFill(key, { space, mine });
  if (!fill) return '';
  return t('presets.card.stages', { n: fill.stages.length, flowOff: !fill.flow });
}

/** 기능 개발의 단계: 공간에 따로 정해 둔 기본값이 있으면 그것, 없으면 내장 5단계. 예전 서버(stagesCustom 을 모름)는 공간 값을 그대로 씁니다. */
export function featureStages(space) {
  if (space && space.stagesCustom === false) return copyStages(FEATURE_STAGES);
  return spaceStages(space).map((s) => ({ ...s, ...(Array.isArray(s.roles) ? { roles: [...s.roles] } : {}) }));
}

/**
 * 고른 방식으로 채울 값. guide 가 null 이면 지침 칸을 건드리지 않습니다(자유 논의).
 * @returns {{ kind: 'feature'|'discussion', stages: object[], flow: boolean, guide: string|null } | null} 모르는 방식이면 null
 */
export function presetFill(key, { space, mine } = {}) {
  if (key === 'feature') return { kind: 'feature', stages: featureStages(space), flow: true, guide: '' };
  if (key === 'issue') return { kind: 'feature', stages: copyStages(ISSUE_STAGES), flow: true, guide: '' };
  if (key === 'collaboration') {
    const stages = ['요청 정리', '업무 진행', '결과 검토', '완료'].map(label => ({ label, roles: [] })); // hangul-ok: built-in stage names stored as data; shown through stageLabelOf
    return { kind: 'feature', stages, flow: true, guide: '' };
  }
  if (key === 'discussion') return { kind: 'discussion', stages: featureStages(space), flow: false, guide: null };
  const p = minePreset(key, mine);
  if (!p) return null;
  const stages = Array.isArray(p.stages) && p.stages.length ? p.stages.map((s) => ({ label: String(s.label || ''), roles: stageRoles(s).map(String) })) : featureStages(space);
  return { kind: 'feature', stages, flow: p.flow !== false, guide: typeof p.guide === 'string' ? p.guide : '' };
}

/**
 * 방식을 바꿀 때 지침 칸에 둘 글. 칸이 비었거나 앞서 채운 서식을 그대로 두었으면(사람이 고치지 않음) 새 서식으로 바꾸고,
 * 사람이 쓴 글이 있으면 덮지 않고 그대로 둡니다(kept).
 * @param {{ current: string, filled: string, template: string|null }} p filled: 앞서 자동으로 채운 서식
 * @returns {{ guide: string, filled: string, kept: boolean }}
 */
export function nextGuide({ current, filled, template }) {
  const now = String(current || '');
  if (template === null || template === undefined) return { guide: now, filled: filled || '', kept: false };
  if (!now.trim() || now === filled) return { guide: template, filled: template, kept: false };
  return { guide: now, filled: filled || '', kept: !!template && now !== template }; // 채울 서식이 있는데 쓴 글을 둔 때만 알림
}

/** 사람이 고치지 않은 서식인지(비었거나 채운 그대로). 쓰던 글이 있는지(Esc 로 닫히지 않게) 볼 때 씁니다. */
export const guideUntouched = (guide, filled) => !String(guide || '').trim() || (!!filled && String(guide).trim() === String(filled).trim());

const HEADING = /^(#{1,6})\s/;
const FENCE = /^\s*(```|~~~)/;
/**
 * 방을 만들 때 올릴 지침: 내용이 없는 제목 구획(제목 줄 다음에, 같거나 높은 단계의 다음 제목이나 끝까지 빈 줄과 빈 하위 제목만 있는 것)을 뺍니다.
 * 남은 글이 없으면 ''(올리지 않음). 코드 블록 안의 # 줄은 제목으로 보지 않습니다. 뺀 제목이 없으면 원문을 앞뒤만 다듬어 그대로 돌려줍니다.
 */
export function guideToUpload(guide) {
  const lines = String(guide || '').replace(/\r\n?/g, '\n').split('\n');
  let fenced = false;
  const level = lines.map((line) => {
    if (FENCE.test(line)) { fenced = !fenced; return 0; }
    const m = !fenced && HEADING.exec(line);
    return m ? m[1].length : 0;
  });
  const drop = new Set();
  for (let i = 0; i < lines.length; i++) {
    if (!level[i]) continue;
    let j = i + 1;
    let filled = false;
    while (j < lines.length && !(level[j] && level[j] <= level[i])) {
      if (!level[j] && lines[j].trim()) { filled = true; break; }
      j += 1;
    }
    if (!filled) for (let k = i; k < j; k++) drop.add(k);
  }
  if (!drop.size) return String(guide || '').trim(); // 뺀 제목이 없으면 원문 그대로(코드 블록 안 빈 줄까지)
  // 뺀 구획 자리에서만 겹친 빈 줄을 줄입니다(코드 블록 안이나 그 밖의 빈 줄은 건드리지 않음).
  const out = [];
  let gap = false;
  for (let i = 0; i < lines.length; i++) {
    if (drop.has(i)) { gap = true; continue; }
    if (gap && !lines[i].trim() && (!out.length || !out[out.length - 1].trim())) continue;
    if (lines[i].trim()) gap = false;
    out.push(lines[i]);
  }
  return out.join('\n').trim();
}

// 이름 다듬기: 서버와 같은 규칙(보이지 않는 글자 빼고 빈칸 하나로)
export const presetName = (v) => stageLabel(v);

// 기본 방식의 이름인지: 언어를 바꾸면 그 언어의 이름으로 보이므로 모든 언어의 이름과 견줘요.
const builtinName = (n) => LOCALES.some((l) => BUILTIN_PRESETS.some((b) => presetName(i18nFor(l)?.t(`presets.builtin.${b.key}`) || b.name).toLowerCase() === n.toLowerCase()));

/** 내 방식 이름의 문제(없으면 ''). exceptId: 이름을 바꾸는 그 방식(자기 이름과는 겹쳐도 됨). */
export function presetNameProblem(name, mine, exceptId = null) {
  const n = presetName(name);
  if (!n) return t('presets.problem.nameEmpty');
  if ([...n].length > PRESET_NAME_MAX) return t('presets.problem.nameMax', { max: PRESET_NAME_MAX });
  if ((mine || []).some((p) => p.id !== exceptId && presetName(p.name).toLowerCase() === n.toLowerCase())) return t('presets.problem.nameDup');
  if (builtinName(n) && !(mine || []).some((p) => p.id === exceptId && presetName(p.name).toLowerCase() === n.toLowerCase())) return t('presets.problem.nameBuiltin');
  return '';
}

/** 지금 내용을 새 내 방식으로 저장할 수 없는 까닭(없으면 ''). */
export function presetSaveProblem({ name, stages, guide, mine, exceptId = null }) {
  if (exceptId === null && (mine || []).length >= PRESETS_MAX) return t('presets.save.full', { max: PRESETS_MAX });
  const stagesError = stagesHold(stages || []);
  if (stagesError) return stagesError;
  if (String(guide || '').trim().length > GUIDE_MAX) return t('presets.problem.guideMax', { max: GUIDE_MAX });
  return name === undefined ? '' : presetNameProblem(name, mine, exceptId);
}

/** 서버로 보낼 모양: 단계는 이름·담당 역할만(id 는 싣지 않음). name 을 주지 않으면 이름은 그대로 둡니다(덮어쓰기).
 * 서버의 "링크 칸 보이기" 값은 쓰지 않습니다(링크 칸이 모든 방식에 보임. 예전 앱을 위해 서버에 남아 있고, 이 앱은 보내지도 읽지도 않음). */
export function presetPayload({ name, stages, flow, guide }) {
  return {
    ...(name !== undefined ? { name: presetName(name) } : {}),
    stages: stages.map((s) => ({ label: stageLabel(s.label), roles: stageRoles(s) })),
    flow: !!flow,
    guide: String(guide || '').trim(),
  };
}

/** 내 방식 한 줄 요약: "단계 3개 · 작업 흐름 켜짐 · 지침 서식 있음" */
export function presetSummary(p) {
  const n = Array.isArray(p?.stages) ? p.stages.length : 0;
  return t('presets.card.summary', { n, flowOff: p?.flow === false, guide: !!String(p?.guide || '').trim() });
}

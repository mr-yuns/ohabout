import { defaultStageList, spaceStages, stageRoles, stagesPayload } from './stages.js';

// 공간 설정 창의 "저장" 단추를 누를 수 있는지(순수 함수). 이름·설명과 기본 진행 단계를 한 단추로 저장합니다.
//   infoDirty: 이름·설명이 바뀜(고칠 권한이 있을 때만 뜻이 있음), stagesDirty: 기본 진행 단계가 바뀜
export function canSaveSpace({ manage, canStages, infoDirty, nameEmpty, stagesDirty, stagesError, saving }) {
  if (saving || stagesError) return false;
  if (manage && infoDirty && nameEmpty) return false;
  return !!((manage && infoDirty) || (canStages && stagesDirty));
}

const fields = ['name', 'description', 'defaultStages'];
export const spaceFieldLabels = { name: '워크스페이스 이름', description: '설명', defaultStages: '기본 진행 단계' };
const currentValue = (space, field) => field === 'defaultStages' ? spaceStages(space) : space[field] || '';

// 워크스페이스 기본 단계는 새 채널에 복사되는 템플릿입니다. 서버가 저장하며 배정하는 ID는 편집 차이로 세지 않습니다.
function sameValue(field, a, b) {
  if (field !== 'defaultStages') return a.trim() === b.trim();
  const definition = list => stagesPayload(list).map(stage => [stage.label, stageRoles(stage)]);
  return JSON.stringify(definition(a)) === JSON.stringify(definition(b));
}

export function changeSpaceField(edits, space, field, value) {
  const current = currentValue(space, field);
  const prior = edits[field];
  const changed = prior && !sameValue(field, prior.value, prior.base) && !sameValue(field, prior.value, current);
  const base = changed ? prior.base : current;
  return { ...edits, [field]: {base, value} };
}

// 동료가 내 초안과 같은 값을 먼저 저장했으면 해당 편집은 끝났습니다. 그 뒤의 새 변경에 낡은 초안이 다시 나타나지 않게 합니다.
export function receiveSpaceEdits(edits, space) {
  let next = edits;
  for (const [field, edit] of Object.entries(edits)) {
    const current = currentValue(space, field);
    if (sameValue(field, current, edit.base)) continue;
    if (sameValue(field, edit.value, current) || sameValue(field, edit.value, edit.base)) {
      if (next === edits) next = {...edits};
      delete next[field];
    }
  }
  return next;
}

export function resolveSpaceField(edits, space, field, keepMine) {
  const next = {...edits};
  if (keepMine && next[field]) next[field] = { ...next[field], base: currentValue(space, field) };
  else delete next[field];
  return next;
}

export function spaceEdit(space, edits) {
  const values = {}, expected = {}, patch = {}, conflicts = [];
  for (const field of fields) {
    const current = currentValue(space, field);
    const edit = edits[field];
    values[field] = current;
    if (!edit || !(field === 'defaultStages' ? space.canStages : space.canManage)) continue;
    if (sameValue(field, edit.base, edit.value) && !sameValue(field, current, edit.base)) continue;
    values[field] = edit.value;
    if (sameValue(field, current, edit.value)) continue;
    if (!sameValue(field, current, edit.base)) conflicts.push(field);
    expected[field] = edit.base;
    if (field === 'defaultStages') {
      patch[field] = sameValue(field, edit.value, defaultStageList()) ? null : stagesPayload(edit.value);
    } else patch[field] = edit.value.trim();
  }
  return {values, patch:{...patch, expected}, conflicts};
}

export async function saveSpaceSettings(space, patch, api, isOpen = () => true) {
  const path = `/api/spaces/${space.id}`;
  if (space.supportsSettingsPatch === true) return api('PATCH', path, patch);

  // 옛 서버는 정보와 기본 단계를 별도 요청으로 받습니다. 쓰기 전마다 현재 값을 확인하며,
  // 응답이 끊겼더라도 실제 저장된 항목은 이 저장 과정에서 다시 쓰지 않습니다.
  const requested = fields.filter(field => Object.hasOwn(patch, field));
  const saved = new Set();
  let current;
  const observe = remote => {
    current = remote;
    for (const field of requested) {
      if (field === 'defaultStages' && patch[field] === null) {
        if (!current.stagesCustom && sameValue(field, currentValue(current, field), defaultStageList())) saved.add(field);
      } else if (sameValue(field, currentValue(current, field), patch[field])) saved.add(field);
    }
  };
  const read = async () => { observe((await api('GET', path + '/members')).space); };
  const fail = (code, text) => Object.assign(new Error(text), {code});
  try {
    for (const group of [['name', 'description'], ['defaultStages']]) {
      if (!group.some(field => requested.includes(field) && !saved.has(field))) continue;
      await read();
      if (!isOpen()) throw fail('cancelled', '설정 창이 닫혀 저장을 중단했어요.');
      for (const field of requested.filter(field => !saved.has(field))) {
        if (!(field === 'defaultStages' ? current.canStages : current.canManage)) {
          throw fail('not_space_admin', '권한이 바뀌어 남은 설정을 저장할 수 없어요.');
        }
        if (!sameValue(field, currentValue(current, field), patch.expected[field])) {
          throw fail('space_settings_changed', '다른 관리자가 설정을 수정했어요. 두 값을 확인해 주세요.');
        }
      }
      const pending = group.filter(field => requested.includes(field) && !saved.has(field));
      if (!pending.length) continue;
      try {
        const result = await api('PATCH', path, Object.fromEntries(pending.map(field => [field, patch[field]])));
        observe(result.space);
      } catch (e) {
        // 응답 유실과 서버 거절을 구분합니다. 조회까지 실패하면 다음 저장에서 다시 확인합니다.
        try { await read(); } catch (checkError) {
          if (checkError.code === 'no_space' || checkError.code === 'not_space_admin') throw checkError;
          throw fail('space_save_unverified', '저장 결과를 확인하지 못했어요. 다시 저장하면 현재 값을 확인하고 이어서 저장해요.');
        }
        if (!pending.every(field => saved.has(field))) throw e;
      }
    }
    if (saved.size !== requested.length) throw fail('space_settings_changed', '서버에 저장된 값이 달라요. 남은 설정을 확인해 주세요.');
    return {space: current};
  } catch (e) {
    const confirmed = [...saved].map(field => spaceFieldLabels[field]).join(', ');
    const message = confirmed ? `${confirmed} 항목은 저장됐어요. ${e.message}` : e.message;
    throw Object.assign(new Error(message), {code:e.code, detail:{space:current,saved:[...saved]}});
  }
}

import { defaultStageList, spaceStages, stageRoles, stagesHold, stagesPayload } from './stages.js';
import { t } from '../../core/i18n/index.mjs';

// 공간 설정 창의 "저장" 단추를 누를 수 있는지(순수 함수). 이름·설명과 기본 진행 단계를 한 단추로 저장합니다.
//   infoDirty: 이름·설명이 바뀜(고칠 권한이 있을 때만 뜻이 있음), stagesDirty: 기본 진행 단계가 바뀜
export function canSaveSpace({ manage, canStages, infoDirty, nameEmpty, stagesDirty, stagesError, saving }) {
  if (saving || stagesError) return false;
  if (manage && infoDirty && nameEmpty) return false;
  return !!((manage && infoDirty) || (canStages && stagesDirty));
}

const fields = ['name', 'description', 'defaultStages'];
// 값은 읽을 때 풀어요(언어를 바꾸면 곧바로 따라가게).
export const spaceFieldLabels = {
  get name() { return t('space.field.name'); },
  get description() { return t('space.field.description'); },
  get defaultStages() { return t('space.field.defaultStages'); },
};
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

/** 이름·설명·기본 단계가 같은지(목록의 객체는 구성원만 바뀌어도 새로 만들어져요) */
export const sameSpaceSettings = (a, b) => fields.every((field) => sameValue(field, currentValue(a, field), currentValue(b, field)));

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
    const clash = !sameValue(field, current, edit.base);
    if (clash) conflicts.push(field);
    expected[field] = clash ? edit.base : current; // 뜻이 같으면 지금 값을 그대로(서버는 단계의 ID 까지 견줘요)
    if (field === 'defaultStages') {
      patch[field] = sameValue(field, edit.value, defaultStageList()) ? null : stagesPayload(edit.value);
    } else patch[field] = edit.value.trim();
  }
  return {values, patch:{...patch, expected}, conflicts};
}

/**
 * 화면을 떠날 때: 고친 칸을 보낼 수 있는 것과 없는 것으로 나눠요(이름을 비웠거나 다른 관리자와 겹친 칸 때문에 고친 설명까지 사라지지 않게).
 * refused: 서버가 받지 않은 칸과 그 까닭({ name: '같은 이름의 …' }). → { send: 보낼 칸의 편집, held: 보낼 수 없는 까닭(없으면 '') }
 */
export function splitSpaceEdits(space, edits, refused = {}) {
  const { values, patch, conflicts } = spaceEdit(space, edits);
  const why = conflicts.length ? [t('space.dlg.conflictBy', { label: conflicts.map((field) => spaceFieldLabels[field]).join(', ') })] : [];
  const send = {};
  for (const field of fields) {
    if (!Object.hasOwn(patch, field) || conflicts.includes(field)) continue;
    const bad = refused[field] || (field === 'name' && !patch.name ? t('errors.bad_name_4') : field === 'defaultStages' ? stagesHold(values.defaultStages) : '');
    if (bad) why.push(bad); else send[field] = edits[field];
  }
  return { send, held: why.join(' ') };
}

/** 저장이 끝난 편집을 빼요. 저장하는 사이 더 고친 칸은 저장된 값(space)에서 이어 고친 것으로 남겨요(내 저장을 다른 관리자의 수정으로 보지 않게). */
export function savedSpaceEdits(edits, sent, space) {
  const next = { ...edits };
  for (const [field, { value }] of Object.entries(sent)) {
    if (!next[field]) continue;
    if (sameValue(field, next[field].value, value)) delete next[field];
    else next[field] = { ...next[field], base: currentValue(space, field) };
  }
  return next;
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
      if (!isOpen()) throw fail('cancelled', t('space.save.closed'));
      for (const field of requested.filter(field => !saved.has(field))) {
        if (!(field === 'defaultStages' ? current.canStages : current.canManage)) {
          throw fail('not_space_admin', t('space.save.notAdmin'));
        }
        if (!sameValue(field, currentValue(current, field), patch.expected[field])) {
          throw fail('space_settings_changed', t('space.save.changed'));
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
          throw fail('space_save_unverified', t('space.save.unverified'));
        }
        if (!pending.every(field => saved.has(field))) throw e;
      }
    }
    if (saved.size !== requested.length) throw fail('space_settings_changed', t('space.save.mismatch'));
    return {space: current};
  } catch (e) {
    const confirmed = [...saved].map(field => spaceFieldLabels[field]).join(', ');
    const message = confirmed ? t('space.save.partial', { fields: confirmed, message: e.message }) : e.message;
    throw Object.assign(new Error(message), {code:e.code, status:e.status, detail:{space:current,saved:[...saved]}});
  }
}

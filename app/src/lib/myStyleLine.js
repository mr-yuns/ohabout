// 내 방식 항목의 글과 고치는 칸(설정 › 봇 › 내 방식의 Mac·폰 화면, "다음에도 이렇게 할까요?" 카드가 같이 써요). 화면 부품 없이 글만이라 시험도 화면 없이 해요.

/** 항목 한 줄의 글. 항목 글은 쓴 사람의 언어 그대로예요. */
export function styleLine(item, t) {
  const stage = item?.when?.stageRole || t(`flow.myStyle.pos.${item?.when?.position || 'any'}`);
  const line = { stage, produce: item?.produceKind || '', role: item?.deciderRole || '' };
  return item?.doneKind ? t('flow.myStyle.row', { ...line, done: item.doneKind }) : t('flow.myStyle.rowOpen', line);
}

export const FIELDS = ['stageRole', 'produceKind', 'deciderRole', 'doneKind'];
const FIELD_KEYS = { stageRole: 'flow.myStyle.stageField', produceKind: 'flow.direction.produce', deciderRole: 'flow.direction.decider', doneKind: 'flow.direction.done' };
/** 고치는 칸의 이름. */
export const fieldLabel = (k, t) => t(FIELD_KEYS[k]);
/** 비어 있는 단계 칸에 보일 자리("첫 단계"): 단계 이름 없이 자리로 정한 것이에요. 나머지 칸은 없음. */
export const fieldPlace = (k, item, t) => (k === 'stageRole' ? t(`flow.myStyle.posField.${item?.when?.position || 'any'}`) : undefined);
/** 항목 → 고치는 칸의 값 */
export const fieldsOf = (x) => ({ stageRole: x.when?.stageRole || '', produceKind: x.produceKind || '', deciderRole: x.deciderRole || '', doneKind: x.doneKind || '' });
/** 고친 칸 → 보낼 값(myStyleEdit 의 fields). 위치는 항목의 것 그대로예요. */
export const toFields = (x, f) => ({ when: { stageRole: f.stageRole.trim(), position: x.when?.position || 'any' }, produceKind: f.produceKind.trim(), deciderRole: f.deciderRole.trim(), doneKind: f.doneKind.trim() });
/** 저장할 수 있는지: 무엇을 만드는지와 누가 정하는지는 있어야 해요. */
export const fieldsReady = (f) => !!f?.produceKind.trim() && !!f?.deciderRole.trim();

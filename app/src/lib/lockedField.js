// 방 설정의 잠긴 값 칸(AI 지침·링크): 칸의 값(value)과, 바뀌었는지 견줄 기준(base). 시험: test/lockedField.test.mjs
// 바뀌었는지는 지금의 방 값이 아니라 칸을 채운 때의 값과 견줍니다. 창을 연 동안 열쇠가 도착해 방 값이 풀리거나
// 다른 사람이 값을 바꿔도, 내가 고치지 않은 칸을 보내 지우거나 되돌리지 않게 합니다.
// locked: 'waiting'(열쇠를 기다리는 중) 이면 기준이 아직 없고(base null, 칸은 막음), 풀리는 첫 순간에 칸을 방 값으로 채워 기준으로 삼습니다.
// 'failed'(열쇠 없음·손상) 이면 빈 칸을 기준으로 두어 새 값을 넣거나 그대로 둘 수 있습니다.

/**
 * 창을 열 때. draft: 먼저 채울 글(올리지 못한 지침·링크를 다시 올릴 때, 쓰다 만 글을 이어 쓸 때).
 * 빈 글('')은 채울 글이 없다는 뜻이에요. 빈 글로 저장된 값을 덮으면 칸이 비어 열리고, 그대로 저장하면 지침·링크가 지워져요(QA MA3b-01·06).
 */
export function openField({ text, locked, draft }) {
  const base = locked === 'waiting' ? null : locked ? '' : String(text || '');
  return { value: draft || (base ?? ''), base };
}

/** 방 값이 바뀌었을 때: 기준이 아직 없고(기다리던 열쇠가 도착) 이제 풀렸으면 칸과 기준을 그 값으로 채웁니다. 그 밖에는 그대로. */
export function syncField(field, { text, locked }) {
  if (field.base !== null || locked === 'waiting') return field;
  const base = locked ? '' : String(text || '');
  return { value: field.value || base, base };
}

/** 보낼지: 기준이 있고 칸의 값(다듬은 값)이 기준과 다를 때만. clean: 칸 값을 보낼 모양으로 다듬는 함수 */
export const fieldChanged = (field, clean = (v) => String(v || '').trim()) => field.base !== null && clean(field.value) !== clean(field.base);

/** 칸을 닫아도 들고 있을 글(lib/promptDraft.js keepDraft): 고쳤으면 그 글, 아니면 undefined. 열쇠를 기다리는 동안은 고쳤는지 아직 몰라, 채워 둔 초안을 그대로 둡니다. */
export const keptText = (field, changed) => (changed || (field.base === null && field.value) ? field.value : undefined);

// 방 설정의 보통 칸(이름·설명·종류·단계·작업 흐름·질문 조사·이전 대화 보이기)도 같은 생각입니다. 칸은 { value, base } 이고 base 는 창을 연 때의 값.
// 내가 base 에서 고친 칸만 보내고, 고치지 않은 칸은 창을 연 동안 다른 사람이 바꾼 지금 값을 따라갑니다(저장해도 그 사람의 값을 되돌리지 않게).

/** 창을 열 때: 지금 방 값이 칸과 기준 */
export const baseField = (now) => ({ value: now, base: now });

/** 방 값이 바뀌었을 때: 고치지 않은 칸(값이 기준과 같음)이면 칸과 기준을 새 값으로 옮기고, 고친 칸은 그대로 둡니다. same: 같은 값인지 견주는 함수 */
export function followField(field, now, same = Object.is) {
  if (!same(field.value, field.base) || same(field.base, now)) return field;
  return baseField(now);
}

/** 내가 기준에서 고쳤는지(보낼지) */
export const baseChanged = (field, same = Object.is) => !same(field.value, field.base);

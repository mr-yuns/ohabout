// 메시지 고치기는 한 번에 하나만: 대화 여러 곳을 동시에 고치면 무엇을 바꿨는지 흐려지고, 저장하지 않은 고침이 묻히기 쉽습니다.
// 새로 고치기를 열 때 이미 열린 고치기가 있으면
//  - 바꾼 것이 없으면 그 고치기를 닫고 새로 엽니다.
//  - 바꾼 것이 있으면 새로 열지 않고, 열려 있는 고치기로 데려가 먼저 저장하거나 취소하게 합니다.
let active = null; // { id, cancel(), dirty(), focus() }

/** 고치기를 열어도 되는지. 열 수 있으면 true(앞의 빈 고치기는 닫음), 앞에 바꾼 고치기가 있으면 그쪽으로 포커스를 옮기고 false. */
export function claimEdit(entry) {
  if (active && active.id !== entry.id) {
    if (active.dirty()) { active.focus(); return false; }
    const prev = active;
    active = null;
    prev.cancel();
  }
  active = entry;
  return true;
}

/** 고치기를 닫을 때(저장·취소·글이 사라짐). 다른 글의 고치기면 건드리지 않습니다. */
export function releaseEdit(id) {
  if (active?.id === id) active = null;
}

/** 시험용: 지금 열린 고치기의 글 번호 */
export const activeEditId = () => active?.id ?? null;

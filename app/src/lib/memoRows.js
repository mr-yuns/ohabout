// 목록에 없는 편집 행도 같은 React 키로 남겨, 다른 기기가 삭제한 뒤에도 초안을 복사할 수 있게 해요.
export function memoRows(list, editing, limit) {
  const ids = new Set(list.map((m) => m.id));
  const rows = list.filter((m, index) => index < limit || editing.has(m.id));
  for (const base of editing.values()) {
    if (!ids.has(base.id)) rows.push({ ...base, removed: true });
  }
  return rows;
}

/** 이 기기에서 열 수 없는 메모(로그인된 기기 없이 비밀번호를 새로 정한 뒤 등)를 따로 모아요. 고치던 것은 제자리에 둬요 */
export function splitLocked(list, editing = new Map()) {
  const locked = list.filter((m) => m.locked && !editing.has(m.id));
  return { locked, open: locked.length ? list.filter((m) => !locked.includes(m)) : list };
}

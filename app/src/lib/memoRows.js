// 목록에 없는 편집 행도 같은 React 키로 남겨, 다른 기기가 삭제한 뒤에도 초안을 복사할 수 있게 해요.
export function memoRows(list, editing, limit) {
  const ids = new Set(list.map((m) => m.id));
  const rows = list.filter((m, index) => index < limit || editing.has(m.id));
  for (const base of editing.values()) {
    if (!ids.has(base.id)) rows.push({ ...base, removed: true });
  }
  return rows;
}

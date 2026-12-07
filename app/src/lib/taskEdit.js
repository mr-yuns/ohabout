// 작업 편집 충돌을 원본·내 초안·서버 최신값의 세 방향으로 합칩니다.
export function mergeTaskEdit(base, draft, latest, unresolved = {}) {
  const merged = {};
  const conflicts = {};
  for (const field of ['title', 'note']) {
    const original = String(base?.[field] || '');
    const mine = String(draft?.[field] || '');
    const remote = String(latest?.[field] || '');
    const mineChanged = mine !== original;
    const remoteChanged = remote !== original;
    if (((mineChanged && remoteChanged) || unresolved[field]) && mine !== remote) {
      merged[field] = mine;
      conflicts[field] = { mine, remote };
    } else {
      // 서버만 바뀌었으면 서버 값, 나만 바뀌었으면 내 초안을 유지합니다.
      merged[field] = mineChanged ? mine : remote;
    }
  }
  return { ...merged, conflicts };
}

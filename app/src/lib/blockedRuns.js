// 이어진 "차단한 사용자의 메시지" 줄을 한 줄("차단한 사용자의 메시지 6개")로 모아요(PA3b-08). 글마다 한 줄이면 그 줄이 화면을 채워 다른 사람의 글을 밀어내요.
// 답글이 달린 글은 그 답글로 가는 줄이 있어 모으지 않고, 날짜 줄·새 메시지 줄이 사이에 오면 거기서 나눠요. Mac·폰이 함께 써요.

const folds = (m) => !!m?.concealed && !m.deleted && !(m.thread?.count > 0) && Number.isSafeInteger(m.id);

/**
 * @param {object[]} list 그리는 차례의 줄
 * @param {{ of?: (row: object) => object|null, breaks?: (m: object, prev: object) => boolean }} [o] of: 줄의 글(글이 아닌 줄은 null), breaks: 두 글 사이에 다른 줄이 끼는지
 * @returns {Map<number, number>} 둘 이상 이어진 글만: 맨 앞 글 번호 → 모은 수, 나머지 글 번호 → -(맨 앞 글 번호)(그리지 않음)
 */
export function blockedRuns(list, { of = (x) => x, breaks = () => false } = {}) {
  const out = new Map();
  let head = null, prev = null, n = 0;
  const close = () => { if (head && n > 1) out.set(head.id, n); head = null; n = 0; };
  for (const row of list || []) {
    const m = of(row);
    if (!folds(m)) close();
    else if (head && !breaks(m, prev)) { n += 1; out.set(m.id, -head.id); }
    else { close(); head = m; n = 1; }
    prev = m;
  }
  close();
  return out;
}

/** 이 글을 그리지 않고 앞줄에 모았는지 */
export const inBlockedRun = (runs, id) => runs.get(id) < 0;
/** 찾아갈 줄의 글 번호: 앞줄에 모은 글이면 그 줄(답장의 원문·검색·알림으로 옮길 때) */
export const shownMessageId = (runs, id) => { const n = runs.get(Number(id)); return n < 0 ? -n : id; };

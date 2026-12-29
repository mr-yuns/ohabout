// 줄의 글 번호 자리: 글 줄은 그 줄, 열리지 않은 글을 묶은 줄(LockedRun)은 안의 첫 자리표
const midOf = (row) => (row.dataset.mid ? row : row.classList.contains('locked-run') ? row.querySelector('[data-mid]') : null);
// 화면 위쪽에 걸친 메시지를 찾습니다. 서버 번호와 관계없이 DOM의 표시 순서로 비교합니다.
export function viewportAnchor(el) {
  // 스크롤하는 장면마다 불러요: 글 목록 안의 요소를 모두 훑지 않고(글 480개면 요소가 만 개 넘음) 줄(바로 아래 자식)만 반씩 좁혀요.
  const rows = el.querySelector('.thread-inner')?.children || [];
  const top = el.getBoundingClientRect().top;
  let lo = 0, hi = rows.length, node = null;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    let i = mid, at = null;
    while (i < hi && !(at = midOf(rows[i]))) i++; // 날짜·구분 줄은 건너뛰고 그 아래 글로 견줘요
    if (at && at.getBoundingClientRect().bottom <= top) lo = i + 1;
    else { if (at) node = at; hi = mid; }
  }
  return node ? { anchorId: Number(node.dataset.mid), anchorOff: node.getBoundingClientRect().top - top } : { anchorId: null, anchorOff: 0 };
}
/** 그 글이 화면 위에서 같은 거리에 오게 스크롤을 맞춥니다. @returns {boolean} 그 글이 있어 맞췄는지 */
export function keepAnchor(el, a) {
  const node = a?.anchorId != null && el?.querySelector(`[data-mid="${a.anchorId}"]`);
  if (node) el.scrollTop += node.getBoundingClientRect().top - el.getBoundingClientRect().top - a.anchorOff;
  return !!node;
}
/**
 * 방을 열 때 갈 자리로 스크롤을 맞춥니다(lib/roomCache.js scrollPlan).
 * goal: { anchorId, anchorOff } 보던 글이 같은 높이에 | 'new' "여기부터 새 메시지" 줄 | 'bottom' 맨 아래
 * @returns {boolean} 그 자리가 화면에 있어 맞췄는지
 */
export function placeAt(el, goal) {
  if (goal === 'bottom') { el.scrollTop = el.scrollHeight; return true; }
  if (goal === 'new') {
    const line = el.querySelector('.new-line');
    if (line) el.scrollTop = Math.max(0, line.offsetTop - 120);
    return !!line;
  }
  return keepAnchor(el, goal);
}
/** 맨 아래를 보고 있는 동안(stuck) 맨 아래를 지킵니다: 칸 크기가 바뀌거나 안쪽 글 목록이 늘어날 때(새 메시지 줄, 늦게 그려진 그림·링크 카드). @returns 그만 지켜보는 함수 */
export function keepBottom(el, stuck) {
  if (!el || typeof ResizeObserver === 'undefined') return undefined;
  const ro = new ResizeObserver(() => { if (stuck()) el.scrollTop = el.scrollHeight; });
  ro.observe(el);
  const inner = el.querySelector('.thread-inner');
  if (inner) ro.observe(inner);
  return () => ro.disconnect();
}

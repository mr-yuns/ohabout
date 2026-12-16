// 메뉴·팝업 자리 정하기(U-006): 창 밖·막대 위로 나가지 않게.
// ui.jsx Menu 가 씀. 순수 함수라 창 없이 시험해요(test/menuPlace.test.mjs).
//
// 규칙
//   · 세로: 단추 아래로 열 자리가 모자라면 위로 뒤집고(up 이면 위가 먼저), 양쪽 다 모자라면 넓은 쪽에 열고
//     최대 높이(maxHeight)를 줘 메뉴 안에서 굴려요(끝 그림자는 Menu 가 그림).
//   · 가로: align 'right' 는 단추 오른쪽 끝에, 'left' 는 왼쪽 끝에 맞춘 뒤 창 안으로 당겨요.
//   · 피하는 곳(avoid): 위 막대(.topbar) 아래 끝 · 왼쪽 막대(.rail) 오른쪽 끝. 단추가 그 막대 안에 있으면(막대의 메뉴) 피하지 않아요.

export const MENU_GAP = 6; // 단추와 메뉴 사이
export const MENU_EDGE = 8; // 창·막대 가장자리와 메뉴 사이
export const MENU_MIN_H = 120; // 굴려도 이보다 작게는 줄이지 않음(항목 서너 개)

/**
 * anchor: 단추 자리 { left, right, top, bottom }(getBoundingClientRect)
 * box: 메뉴의 원래 크기 { width, height }(최대 높이로 줄이기 전, CSS 최대 높이 안)
 * view: 창 크기 { width, height }
 * opts: { align: 'left'|'right', up: 위로 먼저, avoid: { top: 위 막대 아래 끝 y, left: 왼쪽 막대 오른쪽 끝 x } }
 * → { left, top, up(위로 열었는지), maxHeight(줄였으면 px, 아니면 null), originX(단추 가운데, 메뉴 안 x) }
 */
export function menuPlace(anchor, box, view, { align = 'left', up = false, avoid = {} } = {}) {
  const r = anchor;
  const minTop = Math.max(MENU_EDGE, avoid.top != null && r.top >= avoid.top ? avoid.top + MENU_EDGE : 0);
  const minLeft = Math.max(MENU_EDGE, avoid.left != null && r.left >= avoid.left ? avoid.left + MENU_EDGE : 0);
  const below = view.height - MENU_EDGE - (r.bottom + MENU_GAP);
  const above = r.top - MENU_GAP - minTop;
  const h = box.height;
  let goUp;
  if (up) goUp = h <= above || (h > below && above >= below);
  else goUp = h > below && (h <= above || above > below);
  const room = Math.max(goUp ? above : below, Math.min(MENU_MIN_H, h));
  const maxHeight = h > room ? Math.floor(room) : null;
  const height = maxHeight ?? h;
  let top = goUp ? r.top - MENU_GAP - height : r.bottom + MENU_GAP;
  top = Math.max(goUp ? minTop : MENU_EDGE, Math.min(top, view.height - MENU_EDGE - height));
  let left = align === 'right' ? r.right - box.width : r.left;
  left = Math.max(minLeft, Math.min(left, view.width - box.width - MENU_EDGE));
  left = Math.max(MENU_EDGE, left); // 창이 아주 좁으면 창 왼쪽 끝이 먼저
  const originX = Math.round(Math.max(0, Math.min(box.width, r.left + (r.right - r.left) / 2 - left)));
  return { left, top, up: goUp, maxHeight, originX };
}

/** 지금 창에서 피할 막대 자리(없으면 빈 값). doc: 시험용 */
export function menuAvoid(doc = typeof document !== 'undefined' ? document : null) {
  if (!doc?.querySelector) return {};
  const bar = doc.querySelector('.topbar')?.getBoundingClientRect?.();
  const rail = doc.querySelector('.rail')?.getBoundingClientRect?.();
  return {
    ...(bar && bar.height > 0 ? { top: bar.bottom } : {}),
    ...(rail && rail.width > 0 ? { left: rail.right } : {}),
  };
}

/** 굴리는 메뉴에 아래(또는 위)로 더 있는지: 끝 그림자 표시용 → 'end' | 'start' | 'both' | '' */
export function scrollMore({ scrollTop, scrollHeight, clientHeight }) {
  const start = scrollTop > 1;
  const end = scrollTop + clientHeight < scrollHeight - 1;
  return start && end ? 'both' : end ? 'end' : start ? 'start' : '';
}

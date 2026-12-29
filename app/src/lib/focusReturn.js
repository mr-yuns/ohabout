// 대화상자를 닫을 때 포커스를 돌려줄 곳을 기억합니다(순수 로직).
// 대화상자가 뜨는 순간 포커스는 이미 "연 곳"을 떠나 있을 때가 많습니다.
//   - 메뉴 항목으로 열면: 메뉴가 사라져 포커스가 문서 맨 앞(body)에 있습니다 → 메뉴가 닫힐 때 그 메뉴를 연 단추를 적어 둡니다.
//   - 대화상자 안의 칸이 뜨자마자 포커스를 가져가면(autoFocus): 그때 포커스를 내준 바깥 요소를 적어 둡니다.
// 그 사이에 사람이 다른 것을 누르면(키·마우스) 적어 둔 것을 버립니다. 엉뚱한 대화상자가 옛 단추로 포커스를 보내지 않게 합니다.
//   - 창이 떠 있는 동안 대화가 바뀌어 새 입력칸이 뜨면: 창 뒤의 칸에 글이 써지지 않게 초점을 주지 않고, 그 창이 닫힐 때 받을 칸으로 적어 둡니다.
let menuAnchor = null;
let outside = null;
const waiting = new WeakMap(); // 창 → 닫히면 초점을 받을 칸

/** 메뉴가 닫힐 때: 그 메뉴를 연 단추를 적어 둡니다. */
export function rememberMenuAnchor(el) {
  menuAnchor = el || null;
}

/** 대화상자 안으로 포커스가 들어올 때: 포커스를 내준 바깥 요소를 적어 둡니다. */
export function rememberOutside(el) {
  outside = el || null;
}

/** 사람이 새로 무언가를 누를 때: 적어 둔 것을 버립니다. */
export function forgetMenuAnchor() {
  menuAnchor = null;
  outside = null;
}

/**
 * 대화상자가 뜰 때: 닫힐 때 포커스를 돌려줄 곳을 정합니다.
 * active: 지금 포커스가 있는 곳, body: 문서의 body, inBox(el): 그 요소가 이 대화상자 안에 있는지.
 * 포커스가 대화상자 밖 어딘가에 있으면 그곳, 아니면 적어 둔 곳(방금 닫힌 메뉴를 연 단추, 포커스를 내준 바깥 요소)입니다.
 */
export function takeOpener(active, body, inBox = () => false) {
  const kept = menuAnchor || outside;
  menuAnchor = null;
  outside = null;
  return active && active !== body && !inBox(active) ? active : kept;
}

/** 스스로 초점을 잡는 칸(새로 연 대화의 입력칸): 맨 위 창(top)에 가려 있으면 창이 닫힐 때 받고, 아니면 지금 받아요. options 는 focus 에 그대로 넘겨요 */
export function focusOrWait(el, top, options) {
  if (!el) return false;
  if (top && !top.contains(el)) { waiting.set(top, el); return false; }
  el.focus?.(options);
  return true;
}

/** 창이 닫힐 때: 그 창 뒤에서 초점을 기다리던 칸 */
export const waitingFor = (box) => waiting.get(box) || null;

/**
 * 메뉴가 닫힐 때 포커스를 메뉴를 연 단추로 돌려줄지.
 * 포커스가 메뉴 안에 있거나(닫는 순간), 갈 곳 없이 body 에 있을 때만 돌려줍니다.
 * 메뉴 항목이 대화상자·입력칸을 열어 포커스가 이미 그리로 갔으면 돌려주지 않습니다(새 창 뒤의 단추로 포커스를 빼앗지 않게).
 * active: 지금 포커스가 있는 곳, body: 문서의 body, menu: 메뉴 요소.
 */
export function returnsMenuFocus(active, body, menu) {
  return !active || active === body || !!menu?.contains?.(active);
}

/** 메뉴를 여는 단추인지(aria-haspopup 이 있는 단추). 이런 단추에만 열린 동안 aria-expanded 를 붙입니다. */
export function opensMenu(el) {
  return !!el?.matches?.('button[aria-haspopup], [role="button"][aria-haspopup]');
}

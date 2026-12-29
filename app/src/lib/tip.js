// 도움말 말풍선(ui.jsx 의 Tip)을 놓을 자리. 기준(마우스를 올린 것)의 아래에, 왼쪽 끝을 맞춰 놓고
// 창 아래로 넘치면 위로 뒤집고, 좌우는 창 가장자리에서 margin 만큼 안쪽으로 들입니다(시험: test/tip.test.mjs).
/**
 * @param {{ left: number, right: number, top: number, bottom: number }} anchor 기준의 화면 자리
 * @param {{ width: number, height: number }} tip 말풍선 크기
 * @param {{ width: number, height: number }} view 창 크기
 * side: 'bottom'(기본) 또는 'right'
 * @returns {{ left: number, top: number, above: boolean }}
 */
export function tipPlace(anchor, tip, view, gap = 6, margin = 8, side = 'bottom') {
  // side 'right': 기준 오른쪽에 세로 가운데 맞춰(왼쪽 막대처럼 아래 칸을 가리지 않게, U-022). 오른쪽에 자리가 없으면 아래로.
  if (side === 'right' && anchor.right + gap + tip.width <= view.width - margin) {
    const mid = (anchor.top + anchor.bottom) / 2 - tip.height / 2;
    return { left: Math.round(anchor.right + gap), top: Math.round(Math.max(margin, Math.min(mid, view.height - margin - tip.height))), above: false };
  }
  const below = anchor.bottom + gap;
  const fitsBelow = below + tip.height <= view.height - margin;
  const above = !fitsBelow && anchor.top - gap - tip.height >= margin;
  const top = above ? anchor.top - gap - tip.height : Math.max(margin, Math.min(below, view.height - margin - tip.height));
  const left = Math.max(margin, Math.min(anchor.left, view.width - margin - tip.width));
  return { left: Math.round(left), top: Math.round(top), above };
}

// 키보드로 포커스를 옮기는 키. 이 키를 누른 바로 뒤에 온 포커스만 "사람이 키보드로 옮긴 것"으로 봅니다.
export const NAV_KEYS = new Set(['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End']);
const NAV_WINDOW_MS = 100;

/**
 * 포커스를 받았을 때 말풍선을 열지(순수 함수). 키보드로 옮긴 포커스(:focus-visible 이고 방금 Tab·화살표를 누름)일 때만 엽니다.
 * 창이 열리며 준 포커스나 닫힌 뒤 돌려준 포커스(프로그램이 준 것)로는 열지 않습니다. 마우스 올림은 따로 엽니다.
 * @param {{ focusVisible: boolean, sinceNavKey: number }} f sinceNavKey: 마지막으로 Tab·화살표를 누른 뒤 지난 ms(누른 적 없으면 Infinity)
 */
export function focusOpensTip({ focusVisible, sinceNavKey }) {
  return !!focusVisible && sinceNavKey >= 0 && sinceNavKey <= NAV_WINDOW_MS;
}

/** 창에서 data-autofocus 가 붙은 곳: 창 자신에 붙었으면 창(ui.jsx Modal focusSelf) */
export const autofocusIn = (box) => (box.hasAttribute?.('data-autofocus') ? box : box.querySelector('[data-autofocus]'));
/**
 * 창이 열릴 때 처음 포커스를 줄 곳(순수 함수): data-autofocus 가 붙은 것, 없으면 닫기(×)·도움말(?) 아이콘을 뺀 첫 칸.
 * 고를 것이 없으면 null(창 자체에 줌). items 는 창 안의 포커스할 수 있는 요소를 화면 차례대로.
 */
export function firstFocusTarget(items, autofocus = null) {
  if (autofocus) return autofocus;
  return items.find((el) => !el.classList?.contains('modal-x') && !el.classList?.contains('help-icon')) || null;
}

/**
 * 단축키 글(⌘K, ⌘⇧H, Ctrl↵, Esc)을 키 하나씩 나눕니다. 말풍선·단추 끝에 키마다 작은 글쇠(.kbd)로 그려요(디자인 시안의 .kbd).
 * 바꿈 키(⌘⇧⌥⌃)와 ↵ 는 한 글자씩, Ctrl·나머지 글은 한 덩어리.
 */
export function splitKeys(text = '') {
  return String(text).match(/Ctrl|[⌘⇧⌥⌃↵]|[^⌘⇧⌥⌃↵]+/g)?.map((k) => k.trim()).filter(Boolean) || [];
}

/** 말풍선 이어 보기: 앞 말풍선이 닫힌 뒤 이 시간(ms) 안에 다른 말풍선을 열면 기다림·움직임 없이 바로 띄웁니다(시안의 warm). */
export const TIP_WARM_MS = 350;
export const tipWarm = (closedAt, now, openCount = 0) => openCount > 0 || now - closedAt < TIP_WARM_MS;

// 알림 줄(토스트)의 자리(Mac): 찾기 창(⌘K·AI에게 묻기)은 맨 위에서 펼쳐져 위에 자리가 없으니, 입력칸과 결과를 덮지 않게 그 창 바로 아래 가운데에 떠요.
// 다른 창은 위에 여백이 있어 shell.css 의 --toast-top(맨 위 8) 그대로예요. 제목 아래로 내리면 첫 입력칸을 덮어요. 폰은 mobile/src/ui/toastPlace.js.
const GAP = 8;

/** 알림 줄 높이, 앱 창 높이, 찾기 창 { top, bottom } → 위에서 몇 px. null 이면 CSS 의 자리 그대로 */
export function toastTop(height, view, box) {
  if (!box || GAP + height <= box.top) return null;
  return Math.max(GAP, Math.min(box.bottom + GAP, view - height - GAP));
}

/** 알림 줄 el 의 자리를 맞추고, 기준으로 삼은 찾기 창을 돌려줘요. 나타나는 움직임 중에도 다 나타난 자리로 셈하게 offset 값을 써요. */
export function placeToast(el) {
  const top = [...document.querySelectorAll('.overlay:not(.ghost) > :is(.modal, .palette)')].at(-1);
  const box = top?.matches('.palette') ? top : null; // 찾기 창 위에 다른 창이 떴으면 그 창 위 여백에
  const y = toastTop(el.offsetHeight, window.innerHeight, box && { top: box.offsetTop, bottom: box.offsetTop + box.offsetHeight });
  if (y == null) el.style.removeProperty('--toast-top');
  else el.style.setProperty('--toast-top', `${y}px`);
  el.style.left = y == null ? '' : `${box.offsetLeft + box.offsetWidth / 2}px`; // 찾기 창은 위쪽 막대에 맞춰 앱 창 가운데가 아니에요
  return box;
}

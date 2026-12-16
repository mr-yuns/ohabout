// 밝기·강조색·창 뒤 비침이 바뀌면 유리 판의 흐림(backdrop-filter)을 두 프레임 껐다 다시 켭니다.
// 창 뒤 비침(투명 창)을 켠 Mac 에서 어둡게로 바꾸면 흐림을 쓰는 판(왼쪽 목록·탭 줄·방 머리 줄·막대)이 비거나 옛 색으로 남았어요
// (2026-12-16 소유자 화면). 창 전체 다시 그리기(webContents.invalidate)로는 흐림 층이 새로 만들어지지 않아, 흐림을 잠깐 빼서 층을 새로 만들게 해요.
// 끄는 동안은 판이 반투명 바탕색으로만 보이고(두 프레임), 바로 원래 흐림으로 돌아와요. 규칙은 ui/glass.css 의 [data-glass-reset].
export const GLASS_RESET_ATTRS = ['data-theme', 'data-accent', 'data-vibrancy', 'data-tint'];

export function watchGlassRebuild(root = document.documentElement, frame = (fn) => requestAnimationFrame(fn)) {
  let pending = false;
  const reset = () => {
    if (pending) return;
    pending = true;
    root.dataset.glassReset = '1';
    frame(() => frame(() => { delete root.dataset.glassReset; pending = false; }));
  };
  const seen = new Map(GLASS_RESET_ATTRS.map((a) => [a, root.getAttribute(a)]));
  const observer = new MutationObserver(() => {
    let changed = false;
    for (const a of GLASS_RESET_ATTRS) { const v = root.getAttribute(a); if (seen.get(a) !== v) { seen.set(a, v); changed = true; } }
    if (changed) reset();
  });
  observer.observe(root, { attributes: true, attributeFilter: GLASS_RESET_ATTRS });
  return () => observer.disconnect();
}

// 부드럽게 굴릴 때는 모두 이것을 써요(Mac·폰 공용, 2026-12-22 QA MO-21). 움직임 줄이기를 켜면 굴리지 않고 바로 옮겨요:
// scrollTo·scrollIntoView 의 behavior 는 CSS 와 달라 브라우저가 알아서 줄여 주지 않아요. Mac 은 시스템 설정, 폰은 ui/motion.js 가 옮긴 html[data-reduced-motion].
export function scrollBehavior() {
  const reduced = globalThis.document?.documentElement?.hasAttribute?.('data-reduced-motion') || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  return reduced ? 'instant' : 'smooth';
}

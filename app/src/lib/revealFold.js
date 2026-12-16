// 접어 둔 구역(<details>)을 펼쳤을 때 안쪽이 화면 아래에 가려 있으면 보이는 곳까지 부드럽게 올려요.
// 설정 맨 아래의 '봇 기억'·'내 방식'을 펼쳐도 내용이 화면 밖이라 아무 일 없어 보였어요(2026-12-16 소유자: 마우스 동작이 어색함).
// block 'nearest': 이미 보이면 움직이지 않고, 안쪽이 화면보다 길면 제목 줄을 위에 맞춰요.
export function revealFold(e) {
  const el = e.currentTarget;
  if (!el?.open) return;
  const smooth = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  requestAnimationFrame(() => el.scrollIntoView({ block: 'nearest', behavior: smooth ? 'smooth' : 'auto' }));
}

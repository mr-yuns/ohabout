// 경계를 끄는 동안 화면을 덮는 투명한 막: 포인터가 어디에 있어도 끌기 손가락이고, 지나가는 단추가 반응하지 않아요.
// 예전에는 body 에 class 를 붙여 '모든 요소'에 손가락을 걸었는데(body.resizing *), 붙이고 뗄 때마다 약 6천 개의 스타일을 다시 계산해 끌기 첫 장면이 멈췄어요(PF-03).
// 처음 조금(SLACK) 움직인 뒤에 덮어요: 누르자마자 덮으면 두 번 누르기(처음 크기로)가 경계가 아니라 막에 떨어져요.
const SLACK = 3;

/**
 * @param {{ x: number, y: number, rows?: boolean, grab?: boolean }} start 누른 자리(화면 좌표), rows: 위아래로 끄는 경계, grab: 경계가 아니라 잡아서 끄는 것(잡은 손)
 * @returns {{ move: (e: { clientX: number, clientY: number }) => void, lift: () => void }}
 */
export function dragVeil({ x, y, rows = false, grab = false }) {
  let el = null;
  return {
    move(e) {
      if (el || Math.max(Math.abs(e.clientX - x), Math.abs(e.clientY - y)) < SLACK) return;
      el = document.createElement('div');
      el.className = `drag-veil${rows ? ' rows' : grab ? ' grab' : ''}`;
      document.body.appendChild(el);
    },
    lift() { el?.remove(); el = null; },
  };
}

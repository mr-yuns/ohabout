// 판을 오른쪽으로 밀어 뒤로(WorkSheet.jsx): 손가락을 따라오고 BACK_PX 를 넘기면 앞 판으로 가요.
// 옆으로 밀리는 코드·표·칩 줄과 글 칸에서 시작하면 그 칸이 먼저예요(다 보여서 밀 것이 없는 코드는 막지 않음).
import { H_SCROLL } from './hScroll.js';

export const BACK_PX = 60;

/** 누른 자리에서 위로 올라가며 옆으로 밀 수 있는 칸이 있는지 */
export function scrollsSideways(target) {
  for (let el = target?.closest?.(H_SCROLL); el; el = el.parentElement?.closest?.(H_SCROLL)) if (el.scrollWidth > el.clientWidth + 1) return true;
  return false;
}

/** page(): 지금 보이는 판의 요소 · back(): 앞 판으로 → 손가락 처리 함수들(움직인 거리를 기억하므로 한 번만 만들어 써요) */
export function swipeBack({ page, back }) {
  let d = null;
  const settle = (how) => { const el = page(); if (el) { el.style.transition = how; el.style.transform = ''; el.style.opacity = ''; } };
  return {
    onTouchStart(e) {
      const p = e.touches[0];
      d = e.touches.length === 1 && !e.target.closest('input, textarea') && !scrollsSideways(e.target) ? { x: p.clientX, y: p.clientY, on: false, dx: 0 } : null;
    },
    onTouchMove(e) {
      if (!d) return;
      const dx = e.touches[0].clientX - d.x, dy = e.touches[0].clientY - d.y;
      if (!d.on) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        if (dx <= Math.abs(dy)) { d = null; return; }
        d.on = true;
      }
      d.dx = Math.max(0, dx);
      const el = page();
      if (el) { el.style.transition = 'none'; el.style.transform = `translateX(${d.dx}px)`; el.style.opacity = String(Math.max(0.2, 1 - d.dx / (el.offsetWidth || 360))); }
    },
    onTouchEnd() {
      const was = d;
      d = null;
      if (!was?.on) return;
      if (was.dx > BACK_PX) back(); else settle('transform var(--dur) var(--ease-out), opacity var(--dur) var(--ease-out)');
    },
    onTouchCancel() { const was = d; d = null; if (was?.on) settle(''); },
  };
}

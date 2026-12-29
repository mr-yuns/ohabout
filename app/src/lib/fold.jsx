// 접기·펼치기 한곳(2026-12-22 QA MO-20, Mac·폰): 높이가 이어서 늘고 줄어, 아래에 있는 것이 한 프레임에 튀지 않아요.
// 길이·곡선은 다른 움직임과 같은 --dur·--ease-out, 움직임 줄이기에서는 예전처럼 바로 바뀌어요. <details> 로 접는 곳은 ui/slide.css 가 맡아요.
import React, { useLayoutEffect, useRef, useState } from 'react';
import { motionToken } from './glide.js';
import { scrollBehavior } from './scrollBehavior.js';

const reduced = () => scrollBehavior() === 'instant';

/** 화면 아래로 넘어간 높이는 빼고 움직여요: 아주 긴 목록을 접을 때 보이지 않는 곳만 한참 줄어드는 동안 가만히 있는 것처럼 보이지 않게 */
function inView(el, height) {
  const below = globalThis.innerHeight - el.getBoundingClientRect().top;
  return below > 0 && below < height ? below : height;
}

/** 칸 사이를 띄우는 목록(gap)에서는 접힌 칸도 그 간격을 차지해요. 간격까지 함께 줄여야 다 접힌 뒤 안을 지울 때 아래 줄이 튀지 않아요. */
const gapOf = (el) => (el.parentElement && globalThis.getComputedStyle ? parseFloat(getComputedStyle(el.parentElement).rowGap) || 0 : 0);

/** 도중에 다시 누르면 그 높이에서 되돌아가고, 다 접히면 안을 그리지 않아요. 처음부터 펼쳐진 것은 움직이지 않아요. */
export function Fold({ open, children }) {
  const [kept, setKept] = useState(open);
  if (open && !kept) setKept(true);
  const box = useRef(null);
  const run = useRef(null);
  const last = useRef(null);
  const drawn = useRef(false);
  if (open) last.current = children;
  useLayoutEffect(() => {
    const el = box.current;
    const first = !drawn.current;
    drawn.current = true;
    if (first || !el) return;
    if (reduced() || document.hidden) {
      run.current?.cancel();
      run.current = null;
      el.style.overflow = '';
      delete el.dataset.run;
      if (!open) setKept(false);
      return;
    }
    const now = el.offsetHeight;
    const from = open && !run.current ? 0 : inView(el, now);
    run.current?.cancel();
    const to = open ? inView(el, el.offsetHeight) : 0;
    const gap = gapOf(el);
    const at = (h) => ({ height: `${h}px`, ...(gap ? { marginTop: `${h ? 0 : -gap}px` } : {}) });
    const move = el.animate([at(from), at(to)], { duration: motionToken('--dur'), easing: motionToken('--ease-out'), fill: open ? 'none' : 'forwards' });
    run.current = move;
    el.dataset.run = ''; // 이 묶음에 밀리는 것(목록의 고른 표시, slideThumb.js)이 따라오게
    el.style.overflow = 'hidden';
    move.onfinish = () => {
      run.current = null;
      delete el.dataset.run;
      if (open) el.style.overflow = ''; else setKept(false);
      el.dispatchEvent(new Event('foldend', { bubbles: true }));
    };
  }, [open]);
  return open || kept ? <div ref={box} className="foldaway" inert={!open || undefined}>{last.current}</div> : null;
}

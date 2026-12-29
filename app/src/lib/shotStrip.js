// Mac 의 보기 창(components/FilePreview.jsx)에서 사진을 옆으로 넘기는 줄: 앞·지금·뒤 세 칸만 놓은 가로 스크롤.
// 트랙패드는 스크롤이 그대로 따라오고(scroll-snap), 앞뒤로 한 칸씩만 있어 한 번 밀면 한 장만 넘어가요. ←·→ 와 양옆 단추는 움직임 없이 바로 바꿔요.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useStableCallback } from './useStableCallback.js';

export const STRIP_GAP = 24; // styles.css .shot-strip 의 gap 과 같은 값
const EDGE_MS = 700; // 끝에서 더 밀 때 이어 부르기를 다시 청하는 사이
const QUIET_MS = 160; // 휠 사건이 이만큼 끊기면 밀기(와 관성)가 끝난 것
/** 줄어들던 관성이 다시 커졌으면 새로 민 것 */
const pushedAgain = (now, before) => Math.abs(now) > Math.abs(before) * 1.4 + 4;

/** 스크롤 자리 → 가장 가까운 칸 */
export const slotAt = (left, width, count) => Math.max(0, Math.min(count - 1, Math.round(left / (width + STRIP_GAP))));

/** 키운 그림 안에서 그쪽으로 더 밀 자리가 있는지(있으면 그림을 옮기는 것이지 넘기려는 것이 아님) */
function roomInside(e) {
  const page = e.target?.closest?.('.shot-page.zoomed');
  return !!page && (e.deltaX < 0 ? page.scrollLeft > 1 : page.scrollLeft < page.scrollWidth - page.clientWidth - 1);
}
/**
 * turn: useShotTurn 이 돌려준 것. → { box: 줄의 ref, slots: 놓을 칸들, step(1|-1): 바로 넘기기, moving: 밀고 있음 }
 * 밀고 있는 동안(held)에는 칸을 바꾸지 않아요: 칸이 움직이면 손가락 아래 그림이 튀어요. 멈추면 지금 사진의 앞뒤로 다시 놓아요.
 * 관성이 남아 있으면 끝날 때까지 기다려요: 바로 놓으면 남은 관성이 한 장을 더 넘겨요.
 */
export function useShotStrip(turn) {
  const box = useRef(null);
  const [held, setHeld] = useState(null);
  const { now, prev, next } = turn || {};
  const slots = held || [prev, now, next].filter(Boolean);
  const at = slots.findIndex((x) => x.key === now?.key);

  const place = useStableCallback(() => {
    const el = box.current;
    if (!el || held) return;
    const left = at * (el.clientWidth + STRIP_GAP);
    if (Math.abs(el.scrollLeft - left) > 0.5) el.scrollLeft = left;
  });
  useLayoutEffect(place, [held, at, slots.map((x) => x?.key).join(' ')]); // eslint-disable-line react-hooks/exhaustive-deps

  const near = () => slotAt(box.current.scrollLeft, box.current.clientWidth, slots.length);
  const follow = useStableCallback(() => {
    const el = box.current;
    if (!held && Math.abs(el.scrollLeft - at * (el.clientWidth + STRIP_GAP)) < 1) return; // 제자리에 놓은 것
    if (!held) setHeld(slots);
    const to = near();
    if (to !== at) turn.go(Math.sign(to - at)); // 반을 넘으면 이름과 단추가 그 사진의 것으로
  });
  const wheel = useRef({ at: -QUIET_MS, x: 0, timer: 0, waiting: false });
  const release = useStableCallback(() => { clearTimeout(wheel.current.timer); wheel.current.waiting = false; setHeld(null); });
  const rest = useStableCallback(() => {
    if (!held) return;
    const left = wheel.current.at + QUIET_MS - performance.now();
    if (left <= 0) { release(); return; }
    clearTimeout(wheel.current.timer);
    Object.assign(wheel.current, { waiting: true, timer: setTimeout(rest, left) });
  });
  const edged = useRef(0);
  const push = useStableCallback((e) => {
    const w = wheel.current;
    if (w.waiting && pushedAgain(e.deltaX, w.x)) release();
    Object.assign(w, { at: performance.now(), x: e.deltaX });
    if (held || Math.abs(e.deltaX) <= Math.abs(e.deltaY) || performance.now() - edged.current < EDGE_MS) return;
    if ((e.deltaX < 0 ? prev : next) || roomInside(e)) return;
    edged.current = performance.now();
    turn.more(Math.sign(e.deltaX));
  });
  useEffect(() => { if (held && at < 0) release(); }, [now?.key]); // eslint-disable-line react-hooks/exhaustive-deps -- 찾던 사진이 나와 줄 밖의 장으로 바뀜
  useLayoutEffect(() => { if (held) release(); }, [turn?.swept]); // eslint-disable-line react-hooks/exhaustive-deps -- 밀던 중에 그 글이 지워짐: 칸을 바로 치워요
  const on = !!turn;
  useEffect(() => {
    const el = box.current;
    if (!on || !el) return undefined;
    const size = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null;
    size?.observe(el);
    el.addEventListener('scroll', follow, { passive: true });
    el.addEventListener('scrollend', rest);
    el.addEventListener('wheel', push, { passive: true });
    return () => { clearTimeout(wheel.current.timer); size?.disconnect(); el.removeEventListener('scroll', follow); el.removeEventListener('scrollend', rest); el.removeEventListener('wheel', push); };
  }, [on, place, follow, rest, push]);

  const step = useStableCallback((dir) => {
    release();
    turn.go(dir);
  });
  return { box, slots, step, moving: !!held };
}

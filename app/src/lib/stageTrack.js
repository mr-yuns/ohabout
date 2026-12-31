// 도구 무대(어두운 카드 넷이 옆으로 넘어감, Mac·폰 함께). 옆으로 미는 것은 브라우저의 스크롤 맞춤이 하고, 여기서는 지금 자리·점·화살표 키·저절로 넘기기만 해요.
// 맨 끝에 첫 장의 사본을 하나 더 두어, 마지막에서 처음으로도 같은 쪽으로 이어져요(사본에 닿으면 소리 없이 진짜 첫 장으로).
import { useCallback, useEffect, useRef, useState } from 'react';

export const STAGE_MS = 7000;
/** 화살표 키 → 옮길 자리(옮기지 않으면 -1) */
export function stageKey(key, at, count) {
  if (key === 'ArrowRight') return (at + 1) % count;
  if (key === 'ArrowLeft') return (at - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return -1;
}
/** 저절로 넘겨도 되는지 */
export const stageRuns = ({ count, held, still, hidden }) => count > 1 && !held && !still && !hidden;

const quiet = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.hasAttribute('data-reduced-motion'); } catch { return false; } };

export function useStage(count, { start = 0, onAt } = {}) {
  const track = useRef(null);
  const [at, setAt] = useState(Math.min(start, Math.max(0, count - 1)));
  const now = useRef(at);
  now.current = at;
  const [held, setHeld] = useState(false);
  const holds = useRef(new Set());
  const hold = useCallback((why, on) => { holds.current[on ? 'add' : 'delete'](why); setHeld(holds.current.size > 0); }, []);
  const put = useCallback((i, smooth) => { const el = track.current; if (el) el.scrollTo({ left: i * el.clientWidth, behavior: smooth ? 'smooth' : 'instant' }); }, []);
  const go = useCallback((i) => {
    const smooth = !quiet();
    if (smooth && now.current === count - 1 && i === 0) put(count, true); // 마지막 → 처음: 사본 쪽으로 이어서
    else {
      if (smooth && now.current === 0 && i === count - 1 && count > 2) put(count, false); // 처음 → 마지막: 사본에서 왼쪽으로
      put(i, smooth);
    }
  }, [count, put]);
  const settle = useRef(0);
  const onScroll = useCallback(() => {
    const el = track.current;
    if (!el?.clientWidth) return;
    const i = Math.round(el.scrollLeft / el.clientWidth);
    const real = i % count;
    if (real !== now.current) { setAt(real); onAt?.(real); }
    clearTimeout(settle.current);
    settle.current = setTimeout(() => { if (i >= count && Math.abs(el.scrollLeft - i * el.clientWidth) < 2) put(0, false); }, 90);
  }, [count, put, onAt]);
  // 처음 자리와 폭이 바뀔 때: 지금 장이 그대로 보이게
  useEffect(() => {
    const el = track.current;
    if (!el || typeof ResizeObserver !== 'function') return undefined;
    let w = 0;
    const ro = new ResizeObserver(() => { if (el.clientWidth && el.clientWidth !== w) { w = el.clientWidth; put(now.current, false); } });
    ro.observe(el);
    return () => { ro.disconnect(); clearTimeout(settle.current); };
  }, [put]);
  useEffect(() => {
    if (!stageRuns({ count, held, still: quiet(), hidden: false })) return undefined;
    const timer = setTimeout(function step() {
      if (document.hidden) { again = setTimeout(step, STAGE_MS); return; }
      go((now.current + 1) % count);
    }, STAGE_MS);
    let again = 0;
    return () => { clearTimeout(timer); clearTimeout(again); };
  }, [at, held, count, go]);
  const onKeyDown = (e) => {
    if (e.altKey || e.metaKey || e.ctrlKey || e.target.closest('input, textarea')) return;
    const next = stageKey(e.key, now.current, count);
    if (next < 0) return;
    e.preventDefault();
    go(next);
  };
  const box = {
    onKeyDown,
    onMouseEnter: () => hold('over', true), onMouseLeave: () => hold('over', false),
    onFocus: () => hold('focus', true), onBlur: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) hold('focus', false); },
    onTouchStart: () => hold('touch', true), onTouchEnd: () => hold('touch', false), onTouchCancel: () => hold('touch', false),
  };
  return { track, at, go, onScroll, box };
}

// 화면 쌓기: 한 화면씩 오른쪽에서 밀려 들어오고(뒤로 가면 오른쪽으로 빠짐), 아래 화면은 그대로 살아 있어 돌아가도 보던 자리를 지킵니다.
// iOS 처럼 왼쪽 가장자리에서 오른쪽으로 끌면 뒤로 갑니다. 움직임 줄이기를 켠 기기에서는 밀지 않고 바로 바뀝니다.
import React, { useLayoutEffect, useRef, useState } from 'react';
import { haptic } from './haptics.js';
import { prefersReducedMotion } from './motion.js';

const EDGE = 24; // 끌기를 시작할 수 있는 왼쪽 가장자리 폭(px)
const LEAVE_MS = 260;

export default function Nav({ stack, render, onBack }) {
  const root = useRef(null);
  const prev = useRef(stack);
  const swiped = useRef(false);
  const swipe = useRef(null);
  const [entering, setEntering] = useState(null);
  // 뒤로 가며 빠지는 화면. 쌓인 줄(stack)이 바뀐 바로 그 그림에서 정해야 해요(그리는 중에 상태를 고침).
  // 예전에는 그린 뒤(useLayoutEffect)에 정해서, 빠지는 화면이 한 번 사라졌다가 다른 자리에 새로 만들어졌어요.
  // 그 한 프레임 동안 대화방이 빈 뼈대로 비치는 깜빡임이 있었어요(고정 화면 영상에서 확인).
  const [pop, setPop] = useState({ stack, leaving: null });
  let leaving = pop.leaving;
  if (pop.stack !== stack) {
    const before = pop.stack;
    const top = stack.at(-1);
    const wasTop = before.at(-1);
    const back = !!top && !!wasTop && top.key !== wasTop.key && before.some((e) => e.key === top.key) && !stack.some((e) => e.key === wasTop.key);
    leaving = back && !swiped.current ? wasTop : null; // 끌어서 이미 내보냈으면 바로 지움
    setPop({ stack, leaving });
  }

  useLayoutEffect(() => {
    if (!leaving) return undefined;
    const t = setTimeout(() => setPop((p) => (p.leaving === leaving ? { ...p, leaving: null } : p)), LEAVE_MS);
    return () => clearTimeout(t);
  }, [leaving]);

  useLayoutEffect(() => {
    const before = prev.current;
    prev.current = stack;
    const top = stack.at(-1);
    const wasTop = before.at(-1);
    if (!top || !wasTop || top.key === wasTop.key) return undefined;
    const kept = before.some((e) => e.key === top.key);
    if (kept) {
      setEntering(null);
      swiped.current = false;
      return undefined;
    }
    setEntering(top.key);
    const t = setTimeout(() => setEntering(null), LEAVE_MS + 40);
    return () => clearTimeout(t);
  }, [stack]);

  // ---------- 왼쪽 가장자리에서 끌어 뒤로 가기
  const layers = () => ({ top: root.current?.querySelector(':scope > .layer.top'), under: root.current?.querySelector(':scope > .layer.under') });
  const onTouchStart = (e) => {
    if (stack.length < 2 || e.touches.length !== 1) return;
    const x = e.touches[0].clientX;
    if (x > EDGE) return;
    const reduced = prefersReducedMotion();
    swipe.current = { x, y: e.touches[0].clientY, dx: 0, t: Date.now(), on: false, reduced, ...layers() };
  };
  const onTouchMove = (e) => {
    const s = swipe.current;
    if (!s || !s.top) return;
    const dx = e.touches[0].clientX - s.x;
    const dy = e.touches[0].clientY - s.y;
    if (!s.on) {
      if (Math.abs(dy) > Math.abs(dx) || dx < 6) { if (Math.abs(dy) > 10) swipe.current = null; return; }
      s.on = true;
      if (!s.reduced) {
        s.top.classList.add('dragging');
        s.under?.classList.add('dragging');
      }
    }
    s.dx = Math.max(0, dx);
    if (s.reduced) return;
    const w = s.top.clientWidth || 1;
    s.top.style.transform = `translateX(${s.dx}px)`;
    if (s.under) s.under.style.transform = `translateX(${-28 + (s.dx / w) * 28}%)`;
    s.under?.style.setProperty('--dim', String(1 - s.dx / w));
  };
  const onTouchEnd = () => {
    const s = swipe.current;
    swipe.current = null;
    if (!s?.on) return;
    const w = s.top.clientWidth || 1;
    const fast = s.dx / Math.max(1, Date.now() - s.t) > 0.5;
    const go = s.dx > w * 0.35 || (fast && s.dx > 40);
    if (s.reduced) {
      if (go) { swiped.current = true; haptic('select'); onBack(); }
      return;
    }
    s.top.classList.remove('dragging');
    s.under?.classList.remove('dragging');
    s.top.classList.add('settling');
    s.under?.classList.add('settling');
    s.top.style.transform = go ? 'translateX(100%)' : '';
    if (s.under) { s.under.style.transform = go ? 'translateX(0)' : ''; s.under.style.removeProperty('--dim'); }
    setTimeout(() => {
      s.top.classList.remove('settling');
      s.under?.classList.remove('settling');
      if (s.under) s.under.style.transform = '';
      if (go) { swiped.current = true; haptic('select'); onBack(); } else s.top.style.transform = '';
    }, 220);
  };

  const n = stack.length;
  return (
    <div className="nav" ref={root} onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd} onTouchCancel={onTouchEnd}>
      {/* 빠지는 화면도 같은 목록 안에 같은 key 로 두어야 React 가 그 화면을 그대로 이어 써요(다시 만들거나 다시 불러오지 않음). */}
      {[...stack.map((e, i) => ({ e, depth: n - 1 - i })), ...(leaving && !stack.some((x) => x.key === leaving.key) ? [{ e: leaving, leave: true }] : [])].map(({ e, depth, leave }) => {
        if (leave) return <section key={e.key} className="layer leave" inert aria-hidden="true">{render(e, false)}</section>;
        const state = depth === 0 ? 'top' : depth === 1 ? 'under' : 'buried';
        const cls = `layer ${state}${depth === 0 && entering === e.key ? ' enter' : ''}${depth === 0 && leaving ? ' reveal' : ''}`;
        return (
          <section key={e.key} className={cls} inert={depth !== 0 ? true : undefined} aria-hidden={depth !== 0 ? 'true' : undefined}>
            {render(e, depth === 0)}
          </section>
        );
      })}
    </div>
  );
}

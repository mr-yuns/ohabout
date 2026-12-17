// 화면 쌓기: 한 화면씩 오른쪽에서 밀려 들어오고(뒤로 가면 오른쪽으로 빠짐), 아래 화면은 그대로 살아 있어 돌아가도 보던 자리를 지킵니다.
// iOS 처럼 왼쪽 가장자리에서 오른쪽으로 끌면 뒤로 갑니다. 움직임 줄이기를 켠 기기에서는 밀지 않고 바로 바뀝니다.
import React, { useLayoutEffect, useRef, useState } from 'react';
import { haptic } from './haptics.js';
import { prefersReducedMotion } from './motion.js';

const EDGE = 24; // 끌기를 시작할 수 있는 왼쪽 가장자리 폭(px)
const ENTER_MS = 340; // mobile.css .layer.enter(push-in .34s)
const LEAVE_MS = 260; // mobile.css .layer.leave(pop-out .26s)
// 들어오기·빠지기 표시는 움직임이 끝났다는 신호(animationend)에서 거둬요. 신호가 오지 않을 때(움직임 줄이기·숨은 화면)만 이 여유를 더한 시각에 거둬요.
// 예전에는 시각만 써서 .enter 를 300ms 에 떼었는데 움직임은 340ms 라, 마지막 40ms 에 그림자가 뚝 사라졌어요.
const SLACK_MS = 120;

/** 놓은 뒤 제자리(또는 끝)까지 가는 시간(ms). 남은 거리를 손가락이 놓을 때의 속도로 이어 가요(ease-out 의 처음 기울기 약 1.7배). 120~320ms 로 묶어요. */
export function settleMs(remaining, speed, { min = 120, max = 320 } = {}) {
  if (!(remaining > 0)) return min;
  if (!(speed > 0.05)) return max;
  return Math.round(Math.min(max, Math.max(min, (1.7 * remaining) / speed)));
}

/** 끄는 동안 적어 둔 [{ t, x }] 에서 놓기 직전(마지막 100ms) 속도(px/ms, 오른쪽이 +). 적은 것이 하나뿐이면 0. */
export function releaseSpeed(samples, windowMs = 100) {
  if (!samples?.length) return 0;
  const last = samples.at(-1);
  const first = samples.find((p) => last.t - p.t <= windowMs) || last;
  const dt = last.t - first.t;
  return dt > 0 ? (last.x - first.x) / dt : 0;
}

/** 놓은 자리와 속도로 뒤로 갈지 정해요. 빠르게 오른쪽으로 쓸었거나, 35% 넘게 끌고 왼쪽으로 되돌리던 중이 아니면 뒤로. */
export function swipeGoes(dx, width, speed) {
  return (speed > 0.5 && dx > 40) || (dx > width * 0.35 && speed > -0.3);
}

export default function Nav({ stack, render, onBack }) {
  const root = useRef(null);
  const prev = useRef(stack);
  const swiped = useRef(false);
  const swipe = useRef(null);
  const afterBack = useRef(null); // 끌어서 뒤로 간 뒤, 새 쌓임이 그려진 다음에 지울 인라인 모양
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
  const doneLeaving = (key) => setPop((p) => (p.leaving?.key === key ? { ...p, leaving: null } : p));

  useLayoutEffect(() => {
    if (!leaving) return undefined;
    const t = setTimeout(() => doneLeaving(leaving.key), LEAVE_MS + SLACK_MS);
    return () => clearTimeout(t);
  }, [leaving]);

  useLayoutEffect(() => {
    // 끌어서 뒤로 간 경우: 새 쌓임이 그려진 뒤(칠하기 전)에 남겨 둔 인라인 위치·투명도를 지워요(먼저 지우면 아래 화면이 -28% 로 한 프레임 비쳐요).
    afterBack.current?.();
    afterBack.current = null;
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
    const t = setTimeout(() => setEntering((k) => (k === top.key ? null : k)), ENTER_MS + SLACK_MS);
    return () => clearTimeout(t);
  }, [stack]);

  // ---------- 왼쪽 가장자리에서 끌어 뒤로 가기
  const layers = () => {
    const top = root.current?.querySelector(':scope > .layer.top');
    const under = root.current?.querySelector(':scope > .layer.under');
    return { top, under, dim: under?.querySelector(':scope > .layer-dim') || null };
  };
  const onTouchStart = (e) => {
    if (stack.length < 2 || e.touches.length !== 1) return;
    const x = e.touches[0].clientX;
    if (x > EDGE) return;
    const reduced = prefersReducedMotion();
    swipe.current = { x, y: e.touches[0].clientY, dx: 0, on: false, reduced, samples: [], ...layers() };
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
    s.samples.push({ t: e.timeStamp || performance.now(), x: s.dx });
    if (s.samples.length > 8) s.samples.shift();
    if (s.reduced) return;
    const w = s.top.clientWidth || 1;
    s.top.style.transform = `translateX(${s.dx}px)`;
    if (s.under) s.under.style.transform = `translateX(${-28 + (s.dx / w) * 28}%)`;
    // 아래 화면의 덮개 요소 하나만 투명도를 바꿔요(예전 --dim 은 이어받는 값이라 아래 화면 전체의 모양을 매번 다시 계산했어요).
    if (s.dim) s.dim.style.opacity = String(1 - s.dx / w);
  };
  const onTouchEnd = () => {
    const s = swipe.current;
    swipe.current = null;
    if (!s?.on) return;
    const w = s.top.clientWidth || 1;
    const speed = releaseSpeed(s.samples);
    const go = swipeGoes(s.dx, w, speed);
    if (s.reduced) {
      if (go) { swiped.current = true; haptic('select'); onBack(); }
      return;
    }
    // 놓은 자리에서 남은 거리를 놓을 때의 속도로 이어 가요(빠르게 쓸면 짧게, 천천히 놓으면 길게).
    const ms = settleMs(go ? w - s.dx : s.dx, go ? speed : -speed);
    const moving = [s.top, s.under].filter(Boolean);
    for (const el of moving) {
      el.classList.remove('dragging');
      el.classList.add('settling');
      el.style.transitionDuration = `${ms}ms`;
    }
    if (s.dim) {
      s.dim.style.transition = `opacity ${ms}ms ease-out`;
      s.dim.style.opacity = go ? '0' : '1';
    }
    s.top.style.transform = go ? 'translateX(100%)' : '';
    if (s.under) s.under.style.transform = go ? 'translateX(0)' : '';
    const tidy = () => {
      for (const el of moving) { el.classList.remove('settling'); el.style.transitionDuration = ''; }
      if (s.under) s.under.style.transform = '';
      if (s.dim) { s.dim.style.transition = ''; s.dim.style.opacity = ''; }
    };
    let done = false;
    let timer = 0;
    const finish = (ev) => {
      if (done || (ev && (ev.target !== s.top || ev.propertyName !== 'transform'))) return;
      done = true;
      clearTimeout(timer);
      s.top.removeEventListener('transitionend', finish);
      if (go) {
        // 아래 화면은 새 쌓임이 그려진 뒤에 인라인 모양을 지워요(위 useLayoutEffect).
        afterBack.current = tidy;
        swiped.current = true;
        haptic('select');
        onBack();
      } else {
        tidy();
        s.top.style.transform = '';
      }
    };
    s.top.addEventListener('transitionend', finish);
    timer = setTimeout(finish, ms + SLACK_MS);
  };

  const n = stack.length;
  return (
    <div className="nav" ref={root} onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd} onTouchCancel={onTouchEnd}>
      {/* 빠지는 화면도 같은 목록 안에 같은 key 로 두어야 React 가 그 화면을 그대로 이어 써요(다시 만들거나 다시 불러오지 않음). */}
      {[...stack.map((e, i) => ({ e, depth: n - 1 - i })), ...(leaving && !stack.some((x) => x.key === leaving.key) ? [{ e: leaving, leave: true }] : [])].map(({ e, depth, leave }) => {
        if (leave) {
          return (
            <section key={e.key} className="layer leave" inert aria-hidden="true" onAnimationEnd={(ev) => { if (ev.target === ev.currentTarget && ev.animationName === 'pop-out') doneLeaving(e.key); }}>
              {render(e, false)}
              <i className="layer-dim" aria-hidden="true" />
            </section>
          );
        }
        const state = depth === 0 ? 'top' : depth === 1 ? 'under' : 'buried';
        const cls = `layer ${state}${depth === 0 && entering === e.key ? ' enter' : ''}${depth === 0 && leaving ? ' reveal' : ''}`;
        return (
          <section key={e.key} className={cls} inert={depth !== 0 ? true : undefined} aria-hidden={depth !== 0 ? 'true' : undefined}
            onAnimationEnd={depth === 0 ? (ev) => { if (ev.target === ev.currentTarget && ev.animationName === 'push-in') setEntering((k) => (k === e.key ? null : k)); } : undefined}>
            {render(e, depth === 0)}
            {/* 아래 화면을 살짝 어둡게 덮는 판(예전 .layer.under::after). 뒤로 끌 때 이 판의 투명도만 바꿔요. */}
            <i className="layer-dim" aria-hidden="true" />
          </section>
        );
      })}
    </div>
  );
}

// 화면 쌓기: 한 화면씩 오른쪽에서 밀려 들어오고(뒤로 가면 오른쪽으로 빠짐), 아래 화면은 그대로 살아 있어 돌아가도 보던 자리를 지킵니다.
// iOS 처럼 왼쪽 가장자리에서 오른쪽으로 끌면 뒤로 갑니다. 움직임 줄이기를 켠 기기에서는 밀지 않고 바로 바뀝니다.
import React, { useLayoutEffect, useRef, useState } from 'react';
import { closeModal } from './backTargets.js';
import { haptic } from './haptics.js';
import { leaveAsks } from './leaveThen.js';
import { keyboardFollows } from './keyboard.js';
import { prefersReducedMotion } from './motion.js';
import { glide, gliding, letGo, motionToken, pin, seen } from './glide.js';
import { TABBED, isSwap } from './tabStacks.js';
import { LayerBox, LayerOver, LayerShown } from './parts.jsx';

const EDGE = 24; // 끌기를 시작할 수 있는 왼쪽 가장자리 폭(px)
const UNDER = '-28%'; // 아래 화면이 물러나 있는 자리(mobile.css .layer.under)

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

/**
 * 가장자리 끌기가 시작된 곳을 덮은 창. 화면을 덮은 것(채널 설정의 작은 화면·찾기·게임 전체 화면·파일 보기)이면 그 창만 닫아야 해서 그 요소를,
 * 시트·사진 보기처럼 옆으로 끌어 닫지 않는 것이나 이 쌓임 밖의 것이면 false 를, 덮은 것이 없으면 null 을 돌려줘요.
 * (시트와 게임은 body 에 그려도 React 이벤트는 그것을 연 화면으로 올라와, 거르지 않으면 아래 화면째 닫혀요.)
 */
export function swipeCover(target, root) {
  if (target?.closest?.('.sheet-back')) return false; // 시트 밖 어두운 곳도 시트예요(화면 층 안에 그린 시트)
  const el = target?.closest?.('[role="dialog"][aria-modal="true"]') || null;
  if (el) return el.matches('.sheet, .iv') ? false : el;
  return root && target && !root.contains(target) ? false : null;
}
const still = (el) => el.isConnected && !el.closest('[inert]');

// 덮은 창이 손가락을 따라가게(ui/glide.js). 들어오는 중에 잡아도 보이던 자리에서 이어받고, 놓으면 그 자리에서 이어 가요.
function slider(el) {
  let base;
  return {
    at: 0,
    follow(dx) {
      if (el.matches?.('[inert]')) return; // 끄는 중 바깥에서 닫힘: 빠지는 움직임을 이어받으면 도중에 멈춰요
      base ??= seen(el).x - dx;
      this.at = Math.max(0, base + dx);
      pin(el, { x: this.at });
    },
    settle: (out, ms, done) => glide([{ el, to: { x: out ? '100%' : 0 }, hold: out }], { ms, done }),
  };
}

/** 덮은 창을 끌다 놓음: 뒤로 갈 만큼 끌었으면 그 창의 닫기를 눌러요(머리의 < 와 같아 고친 것이 있으면 먼저 물음). 닫히지 않으면 제자리로. */
function releaseCover(s, cancelled) {
  const { top: el, slide, dx } = s;
  if (el.matches?.('[inert]')) return; // 이미 닫히는 중
  const w = el.clientWidth || 1;
  const speed = releaseSpeed(s.samples);
  const go = !cancelled && swipeGoes(dx, w, speed);
  if (s.reduced) { if (go) closeModal(el); return; }
  const back = () => slide.settle(false, settleMs(slide.at, -speed));
  if (!go || !still(el)) { back(); return; } // 끄는 중 다른 화면에 가려졌으면 닫지 않고 제자리로
  const after = (fn) => requestAnimationFrame(() => requestAnimationFrame(fn)); // 닫기가 그려진 뒤
  if (el.classList.contains('pushed')) {
    closeModal(el);
    after(() => { if (still(el)) back(); }); // 닫혔으면 PushedScreen 이 놓은 자리에서 이어 빠져요
  } else {
    slide.settle(true, settleMs(w - slide.at, speed), () => { closeModal(el); after(() => { if (still(el)) slide.settle(false, 200); }); });
  }
}

/** 화면 층 하나. shown: 그 안의 시트가 보여도 되는지, over: 바로 위를 덮은 화면의 종류, off: 누를 수 없음 */
function Layer({ className, shown, over = '', off, children }) {
  const box = useRef(null);
  return (
    <section ref={box} className={className} inert={off || undefined} aria-hidden={off ? 'true' : undefined}>
      <LayerBox.Provider value={box}><LayerOver.Provider value={over}><LayerShown.Provider value={shown}>{children}</LayerShown.Provider></LayerOver.Provider></LayerBox.Provider>
      {/* 아래 화면을 살짝 어둡게 덮는 판(예전 .layer.under::after). 뒤로 끌 때 이 판의 투명도만 바꿔요. */}
      <i className="layer-dim" aria-hidden="true" />
    </section>
  );
}

// parked: 다른 아래 탭에 둔 화면들. 보이지 않게 그대로 살려 둬, 그 탭으로 돌아오면 읽던 자리와 쓰던 글이 그대로예요
// covered: 앱 위 한 화면(처음 설정 등)이 이 쌓임을 통째로 덮음. 뒤에 가려진 것이 화면 읽기에 나오거나 초점을 받지 않게 해요
export default function Nav({ stack, parked = [], render, onBack, covered = false }) {
  const root = useRef(null);
  const prev = useRef(stack);
  const swiped = useRef(false);
  const swipe = useRef(null);
  const afterBack = useRef(null); // 손가락이 옮기던 층의 인라인 모양을 지우는 함수. 끌어서 뒤로 갔으면 새 쌓임이 그려진 다음에 지워요
  const run = useRef(null); // 지금 움직이는 층들(glide.js). 되돌리거나 손가락으로 잡으면 멈추고, 보이는 자리에서 이어 가요
  const [entering, setEntering] = useState(null);
  // 뒤로 가며 빠지는 화면. 쌓인 줄(stack)이 바뀐 바로 그 그림에서 정해야 해요(그리는 중에 상태를 고침).
  // 예전에는 그린 뒤(useLayoutEffect)에 정해서, 빠지는 화면이 한 번 사라졌다가 다른 자리에 새로 만들어졌어요.
  // 그 한 프레임 동안 대화방이 빈 뼈대로 비치는 깜빡임이 있었어요(고정 화면 영상에서 확인).
  const born = useRef(new Map()); // 층 key → 처음 생긴 차례
  const [pop, setPop] = useState({ stack, leaving: null });
  let leaving = pop.leaving;
  if (pop.stack !== stack) {
    const before = pop.stack;
    const top = stack.at(-1);
    const wasTop = before.at(-1);
    const back = !!top && !!wasTop && top.key !== wasTop.key && before.some((e) => e.key === top.key) && !stack.some((e) => e.key === wasTop.key);
    leaving = isSwap(stack) ? null : back ? (swiped.current ? null : wasTop) // 끌어서 이미 내보냈으면 바로 지움
      : stack.some((e) => e.key === leaving?.key) ? null : leaving; // 빠지는 중에 다른 화면을 열어도 끝까지 빠져요
    setPop({ stack, leaving });
  }
  const doneLeaving = (key) => setPop((p) => (p.leaving?.key === key ? { ...p, leaving: null } : p));

  // 쌓임이 바뀌면(칠하기 전) 들어오는 화면·빠지는 화면과 아래 화면·덮개를 한 움직임으로 함께 옮겨요. 움직이던 중이었으면 지금 보이는 자리에서 이어 가요.
  useLayoutEffect(() => {
    const before = prev.current;
    prev.current = stack;
    const top = stack.at(-1);
    const wasTop = before.at(-1);
    if (!top || !wasTop || top.key === wasTop.key) return;
    keyboardFollows();
    run.current?.stop();
    run.current = null;
    const el = layers();
    if (isSwap(stack)) { // 아래 탭을 바꿈: 밀지 않고 그 자리에서
      afterBack.current = null;
      swiped.current = false;
      if (!swipe.current?.slide) swipe.current = null;
      for (const l of root.current.querySelectorAll(':scope > .layer')) l.classList.remove('dragging', 'settling');
      letGo(el.top, el.under, el.dim, el.cover, ...root.current.querySelectorAll(':scope > .layer'));
      setEntering(null);
      return;
    }
    const held = el.under?.style.transform ? seen(el.under).x : 0; // 뒤로 끌리던 화면 위에 새 화면이 쌓이면 보이던 자리에서 물러나요
    // 손가락이 옮기던 층의 인라인 위치·투명도는 새 쌓임이 그려진 뒤에 지워요(먼저 지우면 아래 화면이 -28% 로 한 프레임 비쳐요).
    afterBack.current?.(el);
    afterBack.current = null;
    if (swipe.current?.top && !swipe.current.slide) swipe.current = null; // 끄는 중에 화면이 바뀌면 그 끌기는 끝
    const out = root.current?.querySelector(':scope > .layer.leave');
    const kept = before.some((e) => e.key === top.key);
    const byFinger = swiped.current;
    swiped.current = false;
    if (kept) setEntering(null);
    const still = prefersReducedMotion();
    if (still || byFinger) {
      letGo(el.top, el.under, el.dim, el.cover);
      if (out && still) doneLeaving(leaving.key);
      return;
    }
    const ease = motionToken('--ease-nav');
    if (kept) {
      if (!out) { letGo(el.top, el.cover); return; }
      const part = gliding(out) ? 1 - Math.max(0, seen(out).x) / (out.clientWidth || 1) : 1; // 들어오다 되돌아가면 남은 만큼만 걸려요
      run.current = glide([
        { el: out, from: { x: 0 }, to: { x: '100%' }, hold: true },
        { el: el.top, from: { x: UNDER }, to: { x: 0 } },
        { el: el.cover, from: { opacity: 1 }, to: { opacity: 0 } },
      ], { ms: motionToken('--dur-pop-nav') * Math.max(0.5, part), ease, done: () => doneLeaving(leaving.key) });
      return;
    }
    setEntering(top.key);
    const covers = stack.at(-2)?.key === wasTop.key || gliding(el.under); // 보던 화면 위에 쌓일 때만 그 화면이 물러나요(다른 화면이 아래면 이미 물러나 있음)
    run.current = glide([
      { el: el.top, from: { x: '100%' }, to: { x: 0 } },
      ...(covers ? [{ el: el.under, from: { x: held }, to: { x: UNDER } }, { el: el.dim, from: { opacity: 0 }, to: { opacity: 1 } }] : []),
      ...(out ? [{ el: out, to: { x: '100%' }, hold: true }] : []),
    ], { ms: motionToken('--dur-push'), ease, done: () => { setEntering((k) => (k === top.key ? null : k)); if (out) doneLeaving(leaving.key); } });
  }, [stack]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => () => run.current?.stop(), []);

  // ---------- 왼쪽 가장자리에서 끌어 뒤로 가기
  const layers = () => {
    const top = root.current?.querySelector(':scope > .layer.top');
    const under = root.current?.querySelector(':scope > .layer.under');
    // dim: 아래 화면을 덮는 판, cover: 맨 위 화면의 판(뒤로 가며 드러날 때 걷힘)
    return { top, under, dim: under?.querySelector(':scope > .layer-dim') || null, cover: top?.querySelector?.(':scope > .layer-dim') || null };
  };
  const onTouchStart = (e) => {
    if (e.touches.length !== 1) return;
    const x = e.touches[0].clientX;
    if (x > EDGE) return;
    const cover = swipeCover(e.target, root.current);
    if (cover === false || (!cover && stack.length < 2)) return;
    const reduced = prefersReducedMotion();
    if (cover) {
      swipe.current = { x, y: e.touches[0].clientY, dx: 0, on: false, reduced, samples: [], top: cover, slide: slider(cover) };
      return;
    }
    // 뒤로 단추에 할 일이 있는 화면(앞 단계로 가기·고친 글을 버릴지 묻기, data-step-back): 화면을 끌고 가지 않고 놓을 때 그 단추를 눌러요(Android 뒤로와 같음)
    const press = root.current?.querySelector(':scope > .layer.top .screen[data-step-back] .bar-back');
    if (press) {
      swipe.current = { x, y: e.touches[0].clientY, dx: 0, on: false, reduced: true, samples: [], top: layers().top, press };
      return;
    }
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
      if (!s.reduced && !s.slide) {
        s.top.classList.add('dragging');
        s.under?.classList.add('dragging');
      }
    }
    s.dx = Math.max(0, dx);
    s.samples.push({ t: e.timeStamp || performance.now(), x: s.dx });
    if (s.samples.length > 8) s.samples.shift();
    if (s.reduced) return;
    if (s.slide) { s.slide.follow(s.dx); return; }
    const w = s.top.clientWidth || 1;
    follow(s, w);
  };
  // 층이 손가락을 따라가요(s.at: 층이 옮겨진 px). 들어오거나 되돌아가던 중에 잡으면 그 움직임을 멈추고 지금 보이는 자리에서 이어 가요.
  const follow = (s, w) => {
    if (s.at === undefined) {
      if (root.current.querySelector(':scope > .layer.leave')) return; // 앞 화면이 빠지는 중: 다 빠진 뒤부터 따라가요
      const x = seen(s.top).x;
      run.current?.stop();
      run.current = null;
      letGo(s.top, s.under, s.dim);
      s.base = x - s.dx;
      const moving = [s.top, s.under].filter(Boolean);
      afterBack.current = (now) => {
        if (now && s.under !== now.under && s.under !== now.top) letGo(s.under, s.dim); // 새 화면이 쌓여 더 아래로 묻힘: 물러난 자리로
        for (const el of moving) { el.classList.remove('dragging', 'settling'); el.style.transform = ''; }
        if (s.dim) s.dim.style.opacity = '';
      };
    }
    s.at = Math.min(w, Math.max(0, s.base + s.dx));
    s.top.style.transform = `translateX(${s.at}px)`;
    if (s.under) s.under.style.transform = `translateX(${-28 + (s.at / w) * 28}%)`;
    // 아래 화면의 덮개 요소 하나만 투명도를 바꿔요(예전 --dim 은 이어받는 값이라 아래 화면 전체의 모양을 매번 다시 계산했어요).
    if (s.dim) s.dim.style.opacity = String(1 - s.at / w);
  };
  const onTouchEnd = (e) => {
    const s = swipe.current;
    swipe.current = null;
    if (!s?.on) return;
    const cancelled = e?.type === 'touchcancel'; // 전화가 오는 때처럼 시스템이 손가락을 가져감: 뒤로 가지 않고 제자리로
    if (s.slide) { releaseCover(s, cancelled); return; }
    const w = s.top.clientWidth || 1;
    const speed = releaseSpeed(s.samples);
    const goes = !cancelled && swipeGoes(s.dx, w, speed);
    const asks = goes && leaveAsks(); // 저장하지 않은 것이 있으면 제자리로 돌아온 뒤 물어요
    const go = goes && !asks;
    if (asks) onBack();
    if (s.reduced) {
      if (go && s.press) { haptic('select'); s.press.click(); return; }
      if (go) { swiped.current = true; haptic('select'); onBack(); }
      return;
    }
    if (s.at === undefined) { // 앞 화면이 빠지는 동안의 짧은 쓸기: 층은 옮기지 않았으니 뒤로 단추처럼
      for (const el of [s.top, s.under]) el?.classList.remove('dragging');
      if (go) { haptic('select'); onBack(); }
      return;
    }
    // 놓은 자리에서 남은 거리를 놓을 때의 속도로 이어 가요(빠르게 쓸면 짧게, 천천히 놓으면 길게).
    const ms = settleMs(go ? w - s.at : s.at, go ? speed : -speed);
    for (const el of [s.top, s.under]) { el?.classList.remove('dragging'); el?.classList.add('settling'); }
    const tidy = afterBack.current;
    run.current = glide([
      { el: s.top, to: { x: go ? '100%' : 0 } },
      { el: s.under, to: { x: go ? 0 : UNDER } },
      { el: s.dim, to: { opacity: go ? 0 : 1 } },
    ], {
      ms,
      done: () => {
        run.current = null;
        if (go) { // 아래 화면은 새 쌓임이 그려진 뒤에 인라인 모양을 지워요(위 useLayoutEffect).
          swiped.current = true;
          haptic('select');
          onBack();
        } else {
          tidy();
          if (afterBack.current === tidy) afterBack.current = null;
          setEntering(null);
        }
      },
    });
    // 움직임이 끝나 떼어 냈을 때의 자리
    s.top.style.transform = go ? 'translateX(100%)' : '';
    if (s.under) s.under.style.transform = go ? 'translateX(0)' : '';
    if (s.dim) s.dim.style.opacity = go ? '0' : '';
  };

  const n = stack.length;
  // 층은 처음 생긴 차례 그대로 그려요: 탭을 바꿀 때 순서가 바뀌면 브라우저가 층을 옮겨 심으면서 보던 스크롤 자리를 잃어요. 위아래는 class 가 정해요
  const layersNow = [...stack.map((e, i) => ({ e, depth: n - 1 - i, over: stack[i + 1]?.kind })), ...parked.map((e) => ({ e, depth: n + 1, over: 'away' })), ...(leaving && !stack.some((x) => x.key === leaving.key) ? [{ e: leaving, leave: true }] : [])];
  const turns = born.current;
  for (const { e } of layersNow) if (!turns.has(e.key)) turns.set(e.key, turns.size ? Math.max(...turns.values()) + 1 : 0);
  for (const key of turns.keys()) if (!layersNow.some((x) => x.e.key === key)) turns.delete(key);
  layersNow.sort((a, b) => turns.get(a.e.key) - turns.get(b.e.key));
  return (
    <div className="nav" ref={root} inert={covered || undefined} onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd} onTouchCancel={onTouchEnd}>
      {/* 빠지는 화면도 같은 목록 안에 같은 key 로 두어야 React 가 그 화면을 그대로 이어 써요(다시 만들거나 다시 불러오지 않음). */}
      {layersNow.map(({ e, depth, over, leave }) => {
        if (leave) {
          return (
            <Layer key={e.key} className={`layer leave${TABBED.has(e.kind) ? ' tabbed' : ''}`} shown off>{render(e, false)}</Layer>
          );
        }
        const state = depth === 0 ? 'top' : depth === 1 ? 'under' : 'buried';
        const cls = `layer ${state}${TABBED.has(e.kind) ? ' tabbed' : ''}${depth === 0 && entering === e.key ? ' enter' : ''}${depth === 0 && leaving ? ' reveal' : ''}`;
        return (
          <Layer key={e.key} className={cls} shown={depth === 0} over={over} off={depth !== 0}>{render(e, depth === 0)}</Layer>
        );
      })}
    </div>
  );
}

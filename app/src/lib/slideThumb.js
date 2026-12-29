import { useLayoutEffect, useRef } from 'react';

// 고른 표시 옮기기(디자인 시안 ohabout-design.html 의 place/pick). 한 묶음 안에서 고른 항목이 바뀌면 표시(.slide-thumb) 하나가
// 옛 자리에서 새 자리로 미끄러집니다(interact.css 의 --spring). 고른 항목마다 바탕·밑줄을 따로 그리지 않고 이 표시 하나로만 그립니다.
// - 처음 그릴 때·창 크기가 바뀔 때(ResizeObserver)·글꼴을 받았을 때·같은 항목의 자리만 바뀔 때는 움직이지 않고 자리만 맞춥니다.
// - 고른 항목이 자리 옮김(useFlip)·새 줄 등장(.row-enter)·펼침(m-drop)·묶음 접기(fold.jsx) 움직임 중이면 끝날 때까지 프레임마다 다시 재서 그 항목을 따라갑니다.
// - 고른 항목이 없으면(가상 목록 밖으로 굴러 나감·검색에 걸러짐·포커스 없는 칸) 표시를 흐려 숨깁니다. 다시 생기면 그 자리에 바로 놓습니다.
// - 움직임 줄이기를 켜면 늘 바로 옮깁니다. 숨은 화면(display: none)에서는 재지 않고, 돌아오면 바로 놓습니다.
// 표시는 이 모듈이 묶음(box) 맨 끝에 직접 붙이는 <i aria-hidden>입니다(React 가 그리는 줄과 섞이지 않음). 묶음은 interact.css 에서
// position: relative(+ 줄 아래에 그리는 표시면 isolation: isolate)를 줍니다. 표시에는 transform 이 걸리지만 안에 아무것도 그리지 않습니다.

// 움직임 줄이기: Mac 은 시스템 설정(prefers-reduced-motion), 폰은 기기 설정을 ui/motion.js 가 옮긴 html[data-reduced-motion](lib/listSwap.js 와 같음).
const reduced = () => {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.hasAttribute('data-reduced-motion');
  } catch { return false; }
};

/**
 * 순수 판단: 앞 상태(prev: { el, rect, hidden } 또는 null)와 이번에 잰 것(next: { el, rect } 또는 null)으로 표시를 어떻게 옮길지.
 * → 'hide'(숨김) | 'still'(움직임 없이 그 자리에) | 'slide'(스프링으로 미끄러짐) | 'follow'(움직이는 항목을 프레임마다 따라감) | 'none'(그대로)
 * cause: 'resize'(창·칸 크기·글꼴) 면 고른 항목이 바뀌었어도 미끄러지지 않습니다.
 */
// prev.stale: 숨은 화면(display: none)이라 재지 못한 동안 표시는 옛 자리에 켜진 채 남아 있어요. 돌아왔을 때 고른 항목이 없으면 꼭 숨기고
// (예전에는 'none' 으로 남아, 에이전트 목록이 비면 첫 줄 자리에 옛 고른 줄 바탕이 어두운 띠로 보였음), 있으면 그 자리에 바로 놓아요.
// sliding: 표시가 지금 미끄러지는 중. 그동안 고른 항목의 크기·자리가 바뀌면(고른 칩이 넓어지며 수를 보임 등) 툭 맞추지 않고 새 목표로 이어 미끄러져요.
export function thumbStep(prev, next, { reduce = false, animating = false, sliding = false, cause = '' } = {}) {
  if (!next) return prev && !prev.hidden ? 'hide' : 'none';
  if (!prev || prev.hidden || prev.stale) return animating && !reduce ? 'follow' : 'still';
  if (prev.el !== next.el) return reduce || cause === 'resize' ? 'still' : 'slide';
  if (sameRect(prev.rect, next.rect)) return animating && !reduce ? 'follow' : 'none';
  return animating && !reduce ? 'follow' : sliding && !reduce ? 'slide' : 'still';
}

export const sameRect = (a, b) => !!a && !!b && Math.abs(a.x - b.x) < 0.1 && Math.abs(a.y - b.y) < 0.1 && Math.abs(a.w - b.w) < 0.1 && Math.abs(a.h - b.h) < 0.1;

/** 밑줄 표시(line: 두께 px)는 항목 맨 아래에 붙은 가는 막대로 바꿉니다. */
export const lineRect = (r, line) => (line ? { x: r.x, y: r.y + r.h - line, w: r.w, h: line } : r);

/**
 * 묶음 안에서 el 의 배치 자리(움직임용 transform·누르기 줄어듦에 흔들리지 않음, offset 사슬).
 * 사슬이 묶음에 닿지 않으면(묶음이 위치를 갖지 않음) 화면 자리로 잽니다.
 */
function layoutRect(el, box) {
  let x = 0;
  let y = 0;
  let n = el;
  while (n && n !== box) {
    x += n.offsetLeft;
    y += n.offsetTop;
    const p = n.offsetParent;
    if (p && p !== box) { x += p.clientLeft; y += p.clientTop; }
    n = p;
  }
  if (n !== box) return visualRect(el, box);
  const rect = { x, y, w: el.offsetWidth, h: el.offsetHeight };
  // offset 값은 정수로 반올림돼 0.5px 까지 어긋날 수 있어요. 항목에 움직임·전환이 없고 화면 자리와 1px 안으로 같으면 화면 자리(소수점)를 씁니다.
  if (still(el, box)) {
    const v = visualRect(el, box);
    if (Math.abs(v.x - x) < 1 && Math.abs(v.y - y) < 1 && Math.abs(v.w - rect.w) < 1 && Math.abs(v.h - rect.h) < 1) return v;
  }
  return rect;
}

/** el 부터 묶음 바로 안까지 아무 움직임·전환도 돌지 않는지(누르기 줄어듦이 도는 중이면 화면 자리를 쓰지 않음). */
function still(el, box) {
  for (let n = el; n && n !== box; n = n.parentElement) {
    if ((n.getAnimations?.() || []).some((a) => a.playState === 'running')) return false;
  }
  // 묶음을 담은 화면이 들어오는 중(설정 페이지의 살짝 커지기 등)이면 화면 자리가 그만큼 줄어 있어요.
  // 문서 전체의 움직임을 훑지 않고 묶음과 그 조상 사슬만 봐요(렌더·바뀜마다 불리는 길이라 가볍게).
  for (let n = box; n; n = n.parentElement) {
    if ((n.getAnimations?.() || []).some((a) => a.playState === 'running')) return false;
  }
  return true;
}

const FOLDING = '.foldaway[data-run]'; // 접히거나 펼쳐지는 중인 묶음(fold.jsx)

/** 묶음 안에서 el 이 지금 보이는 자리(움직이는 중인 항목을 따라갈 때). */
function visualRect(el, box) {
  const r = el.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  const fold = el.closest?.(FOLDING)?.getBoundingClientRect(); // 접히는 중인 묶음 안의 줄은 보이는 만큼만(표시는 묶음 밖에 그려져 저절로 잘리지 않아요)
  const h = fold ? Math.max(0, Math.min(r.bottom, fold.bottom) - r.top) : r.height;
  return { x: r.left - b.left - box.clientLeft + box.scrollLeft, y: r.top - b.top - box.clientTop + box.scrollTop, w: r.width, h };
}

/** el 부터 묶음 바로 안까지 자리를 움직이는 움직임(자리 옮김·등장·펼침)이 도는 중인지. 색·바탕 전환(CSSTransition)은 빼요. */
function moving(el, box) {
  if (box.querySelector?.(FOLDING)) return true; // 위쪽 묶음이 접히고 펼쳐지며 이 줄을 밀어요
  for (let n = el; n && n !== box; n = n.parentElement) {
    const list = n.getAnimations?.() || [];
    if (list.some((a) => a.playState === 'running' && !(typeof CSSTransition !== 'undefined' && a instanceof CSSTransition))) return true;
  }
  return false;
}

/** 다른 항목의 전환 중 고른 항목의 자리를 밀 수 있는 것(크기·여백·간격). */
export const SIZE_PROP = /^(?:(?:min-|max-)?(?:width|height)|padding(?:-[a-z]+)*|margin(?:-[a-z]+)*|(?:column-|row-)?gap|flex(?:-[a-z]+)*)$/;

/** 묶음 안에 다른 기능이 잠깐 붙이는 요소(탭 끌기 삽입선 등): 표시 자리와 상관없어 바뀜을 무시해요. */
export const isForeign = (n) => !!n?.classList?.contains?.('session-tab-drop-marker');

/** 묶음 하나의 표시. → { check(cause), stop() } */
function slideThumb(box, { item, variant, line }) {
  const thumb = document.createElement('i');
  thumb.className = `slide-thumb${variant ? ` ${variant}` : ''}`;
  thumb.setAttribute('aria-hidden', 'true');
  let prev = null;
  let raf = 0;
  let queued = false;
  let target = null;
  let stopped = false; // stop() 뒤에는 줄 세운 잼·프레임·이벤트가 와도 아무것도 하지 않고 표시를 다시 붙이지 않아요(HMR 때 표시가 겹쳐 남던 원인)

  const put = (r, still) => {
    if (still) thumb.classList.add('still');
    thumb.style.setProperty('--x', `${r.x}px`);
    thumb.style.setProperty('--y', `${r.y}px`);
    thumb.style.setProperty('--w', `${r.w}px`);
    thumb.style.setProperty('--h', `${r.h}px`);
    thumb.classList.add('on');
    if (still) {
      void getComputedStyle(thumb).transform; // 움직임 없이 새 자리를 먼저 그리게 한 뒤 전환을 되돌립니다
      thumb.classList.remove('still');
    }
  };

  // 숨길 때는 크기·자리를 0 으로 줄여 옛 자리에 남은 표시가 묶음의 스크롤 넘침(목록·탭 줄 길이, 가장자리 흐림 판단)에 들지 않게 해요.
  // 다시 생기면 thumbStep 이 'still' 로 그 자리에 바로 놓으므로 0 에서 자라나지 않아요.
  const hide = () => {
    thumb.classList.add('still');
    thumb.classList.remove('on');
    for (const k of ['--x', '--y', '--w', '--h']) thumb.style.setProperty(k, '0px');
    void getComputedStyle(thumb).transform;
    thumb.classList.remove('still');
  };

  const follow = () => {
    cancelAnimationFrame(raf);
    const tick = () => {
      if (stopped) return;
      const el = prev?.el;
      if (!el?.isConnected || !box.isConnected) return;
      const go = moving(el, box);
      const r = lineRect(go ? visualRect(el, box) : layoutRect(el, box), line);
      thumb.classList.add('still');
      put(r, false);
      prev = { el, rect: r, hidden: false };
      if (go) raf = requestAnimationFrame(tick);
      else { void getComputedStyle(thumb).transform; thumb.classList.remove('still'); }
    };
    tick();
  };

  const measure = (cause) => {
    queued = false;
    if (stopped || !box.isConnected) return;
    if (thumb.parentNode !== box) box.appendChild(thumb); // React 가 묶음 안을 통째로 비운 뒤에도 다시 붙입니다
    if (!box.getClientRects().length) { if (prev && !prev.hidden) prev = { ...prev, stale: true }; return; } // 숨은 화면: 표시는 켜진 채라 hidden 이 아니라 stale
    const el = box.querySelector(item);
    if (el !== target) {
      if (target) ro?.unobserve(target);
      target = el;
      if (el) ro?.observe(el);
    }
    const next = el && el.getClientRects().length ? { el, rect: lineRect(layoutRect(el, box), line) } : null;
    const sliding = (thumb.getAnimations?.() || []).some((a) => a.playState === 'running' && a.transitionProperty !== 'opacity');
    const step = thumbStep(prev, next, { reduce: reduced() || document.hidden, animating: !!next && moving(next.el, box), sliding, cause });
    if (step === 'none') return;
    if (step === 'hide') { cancelAnimationFrame(raf); hide(); prev = { ...prev, hidden: true }; return; }
    if (step === 'follow') { prev = { ...next, hidden: false }; follow(); return; }
    cancelAnimationFrame(raf);
    // 따라가던 중(.still)에 다른 항목을 고르면 .still 을 지우고 지금 자리를 한 번 그린 뒤 미끄러져요(지우지 않으면 툭 옮겨 감).
    if (step === 'slide' && thumb.classList.contains('still')) { thumb.classList.remove('still'); void getComputedStyle(thumb).transform; }
    put(next.rect, step === 'still');
    prev = { ...next, hidden: false };
  };

  // 같은 렌더 안의 layout effect(자리 옮김 useFlip 등)가 모두 끝난 뒤, 그리기 전에 잽니다(마이크로태스크).
  const check = (cause = '') => {
    if (stopped || (queued && cause !== 'resize')) return;
    queued = true;
    queueMicrotask(() => measure(cause));
  };
  const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => measure('resize'));
  ro?.observe(box);
  // 여백과 높이가 함께 바뀌면(낮은 칸의 옆 칸 단추 묶음) 안쪽 크기는 그대로라 위 관찰이 알아채지 못해요. 바깥 크기도 봐요.
  const outer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => measure('resize'));
  outer?.observe(box, { box: 'border-box' });
  // 고른 항목의 클래스·aria 가 바뀌거나 줄이 들고 날 때(가상 목록 굴림 포함). 표시 자신의 바뀜은 무시합니다.
  const mo = typeof MutationObserver === 'undefined' ? null : new MutationObserver((records) => {
    // 표시 자신과, 다른 기능이 묶음 안에 잠깐 붙이는 요소(탭 끌기 삽입선: 끄는 동안 transform 이 계속 바뀜)의 바뀜은 무시해요.
    if (records.every((r) => r.target === thumb || isForeign(r.target))) return;
    check();
  });
  mo?.observe(box, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'aria-selected', 'aria-current', 'aria-checked', 'hidden', 'style'] });
  const fonts = () => measure('resize');
  document.fonts?.addEventListener?.('loadingdone', fonts);
  // 묶음을 담은 화면의 들어오기 움직임이 끝나면 소수점 자리를 다시 맞춥니다(움직이는 동안은 정수 배치 자리를 씀).
  const settled = (e) => { if (e.target instanceof Node && e.target.contains(box)) measure('resize'); };
  document.addEventListener('animationend', settled, true);
  // 미끄러짐이 끝나면 한 번 더 재서 소수점 자리를 맞춥니다(고른 순간에는 누르기 줄어듦이 돌아 정수 배치 자리를 씀).
  const slid = (e) => { if (e.propertyName === 'transform') measure('resize'); };
  thumb.addEventListener('transitionend', slid);
  // 고른 항목(또는 그 위 칸)의 전환·움직임이 끝났을 때도(밝기 바꿈의 색 전환, 줄 등장 등) 다시 맞춥니다. 다른 항목의 크기 전환이 끝났을 때도
  // (고른 칩은 넓어지고 앞 칩은 좁아지며 고른 칩이 옆으로 밀림) 다시 재요. 표시가 미끄러지는 중이면 thumbStep 이 툭 맞추지 않고 이어 미끄러지게 해요.
  const ended = (e) => {
    if (e.target === thumb || !prev?.el || !(e.target instanceof Node)) return;
    if (!e.target.contains(prev.el) && !(e.type === 'transitionend' && SIZE_PROP.test(e.propertyName || ''))) return;
    measure('resize');
  };
  box.addEventListener('transitionend', ended);
  box.addEventListener('animationend', ended);
  box.appendChild(thumb);
  return {
    check,
    stop() {
      stopped = true;
      cancelAnimationFrame(raf);
      box.removeEventListener('transitionend', ended);
      box.removeEventListener('animationend', ended);
      thumb.removeEventListener('transitionend', slid);
      ro?.disconnect();
      outer?.disconnect();
      mo?.disconnect();
      document.fonts?.removeEventListener?.('loadingdone', fonts);
      document.removeEventListener('animationend', settled, true);
      thumb.remove();
    },
  };
}

/**
 * rootRef: 묶음(또는 묶음들을 담은 칸)의 ref.
 * item: 묶음 안의 고른 항목 선택자(예: '.seg-item.on', '.room-row.active').
 * box: 주면 rootRef 안에서 이 선택자에 맞는 칸마다 따로 표시를 둡니다(분할한 대화 화면의 칸마다 탭 줄).
 * variant: 표시의 모양 클래스(interact.css 의 .slide-thumb.<variant>). line: 밑줄 두께(px, 주면 항목 맨 아래 막대).
 */
export function useSlideThumb(rootRef, { item, box = '', variant = '', line = 0 }) {
  const ctl = useRef(new Map());
  useLayoutEffect(() => {
    const root = rootRef.current;
    const boxes = !root ? [] : box ? [...root.querySelectorAll(box)] : [root];
    for (const [b, c] of ctl.current) {
      if (!boxes.includes(b)) { c.stop(); ctl.current.delete(b); }
    }
    // 렌더마다 재지 않아요: 새로 생긴 묶음만 처음 재고, 그 뒤 고른 항목·줄·크기가 바뀌면 묶음의 MutationObserver·ResizeObserver 가 잽니다
    // (예전에는 앱이 다시 그릴 때마다 막대·목록·옆 칸 탭이 querySelector·offset·getAnimations 를 돌았어요).
    for (const b of boxes) {
      if (ctl.current.has(b)) continue;
      const c = slideThumb(b, { item, variant, line });
      ctl.current.set(b, c);
      c.check();
    }
  });
  useLayoutEffect(() => () => {
    for (const c of ctl.current.values()) c.stop();
    ctl.current.clear();
  }, []);
}

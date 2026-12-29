// 글을 왼쪽으로 밀어 답장하기(카카오톡처럼). Mac(마우스로 끌기·트랙패드 두 손가락 가로 쓸기)과 폰(손가락으로 밀기)이 같은 규칙을 씁니다.
// - 누른 뒤 가로로, 왼쪽으로 뚜렷하게 움직였을 때만 밀기로 봅니다. 세로로 움직이면 목록 스크롤에 그대로 맡기고, 오른쪽으로 끄는 것은 무시합니다
//   (iOS 의 왼쪽 가장자리 뒤로 가기와 다투지 않게).
// - 미는 동안 글이 손을 따라 왼쪽으로 가되 일정 거리부터 고무줄처럼 무거워지고 더 가지 않습니다. 줄 오른쪽 끝에 둥근 답장 아이콘이 커지며 나타나고,
//   충분히 밀면 아이콘이 강조색으로 바뀝니다(폰은 이때 가볍게 한 번 진동). 그때 놓으면 메뉴의 "답장"과 같은 동작을 하고, 덜 밀고 놓으면 취소합니다.
// - 판단(밀기인지·얼마나 움직일지·놓으면 답장인지)은 아래 순수 함수로 두어 시험이 같은 규칙을 봅니다. 화면에는 React 를 다시 그리지 않고
//   줄 요소의 CSS 변수(--swipe-x·--swipe-p)와 data-swipe(drag·armed·back)만 rAF 로 바꿉니다. 모양은 각 앱의 CSS 가 그립니다.
import { useCallback, useRef } from 'react';
import { dragVeil } from './dragVeil.js';

export const SWIPE = Object.freeze({
  slop: 10, // 누른 자리에서 이만큼은 움직여야 무엇인지 정합니다(살짝 떨린 누르기는 그대로 누르기)
  ratio: 1.5, // 가로 이동이 세로 이동의 이 배수를 넘어야 밀기
  knee: 40, // 여기까지는 손을 그대로 따라가고
  max: 72, // 그 뒤로는 점점 무거워져 이 거리를 넘지 않습니다
  soft: 40, // 고무줄 세기(클수록 덜 무거움)
  threshold: 56, // 글이 이만큼 밀린 채 놓으면 답장(손으로는 약 68px 끈 자리)
  backMs: 180, // 놓은 뒤 제자리로 돌아오는 시간
  wheelIdle: 120, // 트랙패드 쓸기가 이만큼 멈추면 손을 뗀 것으로 봅니다
  wheelLine: 16, // 줄 단위 휠 값을 화소로 바꿀 때 한 줄의 높이
  fromSlop: false, // true 면 밀기로 정하기까지 움직인 거리(slop)를 빼고 0 부터 따라갑니다(정한 순간 튀지 않게)
  flick: 0, // 놓는 순간 왼쪽 빠르기(px/ms)가 이 값을 넘으면 덜 밀었어도 답장(0 이면 쓰지 않음)
  flickMin: 0, // 튕겨 답장할 때도 글이 이만큼은 밀려 있어야 합니다
});

// 폰 손가락용: 손은 마우스보다 덜 곧게·짧게 움직이므로 더 너그럽게 받습니다.
// 조금 비스듬해도 가로가 세로보다 크면 밀기로 보고, 손가락을 더 오래 그대로 따라가며, 덜 밀어도 답장하고, 짧게 튕겨도 답장합니다.
// 고무줄 세기(soft)를 max − knee 와 같게 두어, 무거워지기 시작하는 자리에서도 따라가는 빠르기가 끊기지 않고 서서히 줄어듭니다.
// 놓은 뒤 돌아오는 움직임은 조금 길게(240ms) 두어 손을 뗀 빠르기에서 자연스럽게 멈춥니다.
export const SWIPE_TOUCH = Object.freeze({
  ...SWIPE,
  slop: 6,
  ratio: 1,
  knee: 56,
  max: 112,
  soft: 56,
  threshold: 48,
  backMs: 240,
  fromSlop: true,
  flick: 0.45,
  flickMin: 22,
});

/**
 * 누른 자리에서 움직인 거리(dx: 오른쪽이 +, dy: 아래가 +)로 이 끌기를 무엇으로 볼지 정합니다.
 * @returns {'wait'|'swipe'|'none'} wait: 아직 모름, swipe: 왼쪽으로 밀어 답장, none: 밀기가 아님(스크롤·글자 고르기·오른쪽 끌기)
 */
export function swipeIntent(dx, dy, o = SWIPE) {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax <= o.slop && ay <= o.slop) return 'wait';
  if (dx < 0 && ax > o.slop && ax > o.ratio * ay) return 'swipe';
  if (dx > o.slop || ay > o.slop) return 'none';
  return 'wait'; // 왼쪽으로 조금 넘었지만 가로가 아직 뚜렷하지 않음
}

/** 왼쪽으로 끈 거리(pull ≥ 0)를 글이 실제로 움직일 거리로 바꿉니다. knee 까지는 그대로, 그 뒤는 점점 무거워지며 max 를 넘지 않습니다. */
export function swipeOffset(pull, o = SWIPE) {
  const p = Math.max(0, Number(pull) || 0);
  if (p <= o.knee) return p;
  return o.knee + (o.max - o.knee) * (1 - Math.exp(-(p - o.knee) / o.soft));
}

/** 이만큼 밀린 채 놓으면 답장하는지(아이콘이 강조색으로 바뀌는 지점). */
export const swipeArmed = (offset, o = SWIPE) => offset >= o.threshold;

/** 답장 아이콘이 얼마나 나타났는지(0~1). */
export const swipeProgress = (offset, o = SWIPE) => Math.max(0, Math.min(1, offset / o.threshold));

/**
 * 놓았을 때 할 일: 충분히 밀었거나, (o.flick 이 있으면) 조금이라도 민 채 왼쪽으로 빠르게 튕겼으면 'reply', 아니면 'cancel'.
 * velocity: 놓기 직전 가로 빠르기(px/ms, 왼쪽이 −).
 */
export const swipeRelease = (offset, o = SWIPE, velocity = 0) => (swipeArmed(offset, o)
  || (o.flick > 0 && offset >= o.flickMin && -velocity >= o.flick) ? 'reply' : 'cancel');

/** 최근 움직임 표본([{t, x}])으로 놓기 직전 가로 빠르기(px/ms)를 구합니다. 마지막 표본에서 80ms 안의 것만 봅니다. */
export function swipeVelocity(samples, windowMs = 80) {
  if (!samples?.length) return 0;
  const last = samples[samples.length - 1];
  let first = last;
  for (let i = samples.length - 1; i >= 0 && last.t - samples[i].t <= windowMs; i--) first = samples[i];
  const dt = last.t - first.t;
  return dt > 0 ? (last.x - first.x) / dt : 0;
}

/**
 * 트랙패드 두 손가락 쓸기 하나를 모읍니다. 휠 이벤트마다 부르고, 쓸기가 멈추면(wheelIdle) 상태를 버립니다.
 * macOS 의 기본(자연스러운) 스크롤에서 손가락을 왼쪽으로 쓸면 deltaX 가 + 이므로, deltaX 의 + 쪽을 왼쪽으로 미는 것으로 봅니다.
 * 처음에 세로가 뚜렷하면 그 쓸기는 끝날 때까지 밀기가 아닙니다(스크롤 중에 가로가 섞여도 글이 움직이지 않게).
 * @param {null|{sx:number, sy:number, mode:string, pull:number}} state 앞의 상태(새 쓸기면 null)
 * @returns {{sx:number, sy:number, mode:'wait'|'swipe'|'none', pull:number}} pull: 왼쪽으로 민 거리(mode 가 swipe 일 때만)
 */
export function wheelStep(state, deltaX, deltaY, o = SWIPE) {
  const s = state || { sx: 0, sy: 0, mode: 'wait', pull: 0 };
  if (s.mode === 'none') return s;
  const dx = Number(deltaX) || 0;
  const dy = Number(deltaY) || 0;
  if (s.mode === 'swipe') {
    const pull = Math.max(0, s.pull + dx);
    return { sx: s.sx + dx, sy: s.sy + dy, mode: 'swipe', pull };
  }
  const sx = s.sx + dx;
  const sy = s.sy + dy;
  const mode = swipeIntent(-sx, sy, o);
  return { sx, sy, mode, pull: mode === 'swipe' ? Math.max(0, sx) : 0 };
}

// 여기서 누르면 밀기를 시작하지 않습니다: 입력칸, 링크·단추(말풍선 안 답장 머리는 말풍선의 일부로 봄), 첨부·반응·동작 막대, 동영상·소리.
const NO_START = 'input, textarea, select, [contenteditable=""], [contenteditable="true"], video, audio, '
  + '.msg-actions, .attachments, .files, .file-card, .image-preview, .reactions, [role="menu"], [data-no-swipe]';
const CONTROL = 'a[href], button, [role="button"], label, summary';
const BUBBLE_PART = '.quote, .reply-head';

function blocked(target, row) {
  const el = target?.nodeType === 1 ? target : target?.parentElement;
  if (!el || !row.contains(el)) return true;
  if (el.closest(NO_START)) return true;
  const control = el.closest(CONTROL);
  return !!control && row.contains(control) && !control.matches(BUBBLE_PART);
}

/** 이 자리(또는 그 위의 어느 칸)가 가로로 스크롤되는지: 그러면 가로 끌기·쓸기는 그 칸의 몫입니다(코드 블록, 가로로 넘치는 목록). */
function scrollsX(target) {
  for (let n = target?.nodeType === 1 ? target : target?.parentElement; n && n.nodeType === 1; n = n.parentElement) {
    if (n.scrollWidth > n.clientWidth + 1) {
      const ox = getComputedStyle(n).overflowX;
      if (ox === 'auto' || ox === 'scroll') return true;
    }
  }
  return false;
}

const reducedMotion = () => !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * 줄 요소 하나에 밀어 답장하기를 붙입니다. getOptions() 가 null 이면 그때는 밀 수 없는 글입니다(눌렀을 때마다 다시 봅니다).
 * 옵션: { onReply() 답장, onArm?() 답장 지점을 넘을 때 한 번, wheel?: 트랙패드 가로 쓸기도 받을지 }
 * @returns {{ detach(): void, cancel(): void }} cancel: 진행 중인 밀기를 취소(길게 눌러 메뉴가 열렸을 때)
 */
export function attachSwipeReply(row, getOptions, o = SWIPE) {
  let g = null; // 누르고 있는 동안: { id, x, y, type, mode, offset, armed, captured }
  let wheel = null; // 트랙패드 쓸기 상태(wheelStep)
  let wheelOffset = 0;
  let wheelArmed = false;
  let wheelTimer = 0;
  let wheelQuietUntil = 0;
  let raf = 0;
  let painted = 0;
  let backTimer = 0;
  let clickGuard = null;

  const write = (offset) => {
    row.style.setProperty('--swipe-x', `${-offset}px`);
    row.style.setProperty('--swipe-p', String(swipeProgress(offset, o)));
  };
  // 움직임마다 바로 씁니다(브라우저가 다음 그리기에 모아 반영). rAF 로 미루면 글이 손가락보다 한 프레임 늦게 따라옵니다.
  const paint = (offset) => {
    painted = offset;
    write(offset);
  };
  const clearLook = () => {
    clearTimeout(backTimer);
    backTimer = 0;
    delete row.dataset.swipe;
    row.style.removeProperty('--swipe-x');
    row.style.removeProperty('--swipe-p');
  };
  const show = (armed) => {
    clearTimeout(backTimer);
    backTimer = 0;
    row.dataset.swipe = armed ? 'armed' : 'drag';
  };
  // 놓았거나 취소됨: 제자리로 돌려 보내고(줄임 동작이면 바로), 충분히 밀었으면 답장합니다.
  const settle = (reply) => {
    cancelAnimationFrame(raf);
    raf = 0;
    const reduce = reducedMotion();
    row.dataset.swipe = 'back';
    write(0);
    clearTimeout(backTimer);
    backTimer = setTimeout(clearLook, reduce ? 0 : o.backMs + 40);
    if (reply) getOptions()?.onReply?.();
  };
  // 민 뒤 따라오는 누르기(click)는 버립니다(밀다가 놓은 자리의 답장 머리·링크가 눌리지 않게).
  const guardClick = () => {
    clickGuard?.();
    const stop = (ev) => {
      const t = ev.target;
      if (t && (row.contains(t) || t.contains?.(row))) { ev.preventDefault(); ev.stopPropagation(); }
      done();
    };
    const timer = setTimeout(() => done(), 350);
    const done = () => { window.removeEventListener('click', stop, true); clearTimeout(timer); if (clickGuard === done) clickGuard = null; };
    window.addEventListener('click', stop, true);
    clickGuard = done;
  };
  const noSelect = (ev) => ev.preventDefault();

  const finish = () => {
    if (!g) return;
    const cur = g;
    g = null;
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', onUp, true);
    window.removeEventListener('pointercancel', onCancel, true);
    window.removeEventListener('blur', onCancel);
    row.removeEventListener('lostpointercapture', onLost);
    delete row.dataset.swipePrime;
    if (cur.captured) { try { if (row.hasPointerCapture?.(cur.id)) row.releasePointerCapture(cur.id); } catch { /* 이미 풀림 */ } }
    if (cur.type === 'mouse' || cur.type === 'pen') {
      delete row.dataset.swipeGrab;
      cur.veil?.lift();
      document.removeEventListener('selectstart', noSelect, true);
    }
  };

  const engage = () => {
    g.mode = 'swipe';
    show(false);
    try { row.setPointerCapture(g.id); g.captured = true; } catch { /* 이미 끝난 누르기 */ }
    row.addEventListener('lostpointercapture', onLost);
    if (g.type === 'mouse' || g.type === 'pen') {
      // 마우스로 글자를 고르던 중이었으면 지우고, 이 끌기 동안은 더 고르지 않습니다.
      window.getSelection?.()?.removeAllRanges();
      // 글자 고르기를 막고 잡은 손 커서로: 미는 줄은 표시(data-swipe-grab, 각 앱 CSS)로, 나머지 화면은 투명한 막 하나로 덮어요.
      // html 에 class 를 붙여 모든 요소에 걸면 밀기를 시작하고 놓을 때마다 화면 전체의 스타일을 다시 계산해 끊겨요.
      row.dataset.swipeGrab = '';
      g.veil = dragVeil({ x: g.x, y: g.y, grab: true });
      document.addEventListener('selectstart', noSelect, true);
    }
  };

  function onDown(e) {
    if (g || !e.isPrimary || e.button !== 0 || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (!getOptions() || blocked(e.target, row)) return;
    if (e.pointerType === 'touch' && scrollsX(e.target)) return;
    g = { id: e.pointerId, x: e.clientX, y: e.clientY, type: e.pointerType, mode: 'wait', offset: 0, armed: false, captured: false, samples: [{ t: e.timeStamp, x: e.clientX }] };
    row.dataset.swipePrime = ''; // 누르는 동안 움직일 칸을 미리 따로 그려 둡니다(첫 움직임에서 끊기지 않게, 각 앱 CSS 의 will-change)
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onCancel, true);
    window.addEventListener('blur', onCancel); // 끄는 중 다른 앱으로 넘어가면(놓기를 못 받음) 취소
  }

  function onMove(e) {
    if (!g || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x;
    const dy = e.clientY - g.y;
    g.samples.push({ t: e.timeStamp, x: e.clientX });
    if (g.samples.length > 8) g.samples.shift();
    if (g.mode === 'wait') {
      const intent = swipeIntent(dx, dy, o);
      if (intent === 'wait') return;
      if (intent === 'none' || !getOptions()) { finish(); return; }
      engage();
    }
    if (g.type !== 'touch') window.getSelection?.()?.removeAllRanges();
    g.veil?.move(e);
    // 폰(fromSlop)은 밀기로 정하기까지 움직인 거리(slop)를 빼서, 정한 순간 글이 한 번에 튀지 않고 0 부터 손을 따라갑니다.
    const offset = swipeOffset(-dx - (o.fromSlop ? o.slop : 0), o);
    const armed = swipeArmed(offset, o);
    if (armed !== g.armed) {
      g.armed = armed;
      show(armed);
      if (armed) getOptions()?.onArm?.();
    }
    g.offset = offset;
    paint(offset);
  }

  function onUp(e) {
    if (!g || e.pointerId !== g.id) return;
    const cur = g;
    finish();
    if (cur.mode !== 'swipe') return;
    guardClick();
    cur.samples.push({ t: e.timeStamp, x: e.clientX });
    settle(swipeRelease(cur.offset, o, swipeVelocity(cur.samples)) === 'reply');
  }

  function onCancel(e) {
    if (!g || (e.pointerId !== undefined && e.pointerId !== g.id)) return;
    const swiping = g.mode === 'swipe';
    finish();
    if (swiping) settle(false);
  }

  // 줄이 쥔 포인터를 놓쳤을 때만 취소합니다. 터치는 누른 글자 요소가 먼저 포인터를 쥐고 있어서, 줄로 옮겨 쥘 때
  // 그 요소의 lostpointercapture 가 줄까지 올라오는데 그것은 취소가 아닙니다.
  function onLost(e) {
    if (e.target === row) onCancel(e);
  }

  const wheelEnd = () => {
    clearTimeout(wheelTimer);
    wheelTimer = 0;
    const w = wheel;
    wheel = null;
    if (w?.mode !== 'swipe') return;
    wheelQuietUntil = performance.now() + 250; // 손을 뗀 뒤 이어지는 관성 쓸기는 새 밀기로 보지 않습니다
    settle(swipeRelease(wheelOffset, o) === 'reply');
    wheelOffset = 0;
    wheelArmed = false;
  };

  function onWheel(e) {
    if (g) return;
    const opts = getOptions();
    if (!opts?.wheel) { if (cancelWheel()) settle(false); return; }
    if (!wheel) {
      const now = performance.now();
      if (now < wheelQuietUntil) { wheelQuietUntil = now + 120; return; }
      // 핀치(ctrl+휠)와 가로로 스크롤되는 칸(코드 블록, 가로로 넘치는 목록) 안은 그 칸의 몫입니다.
      if (e.ctrlKey || scrollsX(e.target)) return;
    }
    const unit = e.deltaMode === 1 ? o.wheelLine : e.deltaMode === 2 ? (row.clientWidth || 400) : 1;
    const before = wheel?.mode;
    wheel = wheelStep(wheel, e.deltaX * unit, e.deltaY * unit, o);
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(wheelEnd, o.wheelIdle);
    if (wheel.mode !== 'swipe') return;
    if (before !== 'swipe') { wheelArmed = false; show(false); }
    wheelOffset = swipeOffset(wheel.pull, o);
    const armed = swipeArmed(wheelOffset, o);
    if (armed !== wheelArmed) {
      wheelArmed = armed;
      show(armed);
      if (armed) opts?.onArm?.();
    }
    paint(wheelOffset);
  }

  function cancelWheel() {
    const swiping = wheel?.mode === 'swipe';
    clearTimeout(wheelTimer);
    wheelTimer = 0;
    wheel = null;
    wheelOffset = 0;
    wheelArmed = false;
    return swiping;
  }

  row.addEventListener('pointerdown', onDown);
  row.addEventListener('wheel', onWheel, { passive: true });

  return {
    cancel() {
      const swiping = g?.mode === 'swipe';
      finish();
      if (cancelWheel() || swiping) settle(false);
    },
    detach() {
      finish();
      cancelWheel();
      cancelAnimationFrame(raf);
      raf = 0;
      clickGuard?.();
      clearLook();
      row.removeEventListener('pointerdown', onDown);
      row.removeEventListener('wheel', onWheel);
    },
  };
}

/**
 * 화면 부품용: 돌려주는 ref 를 글 줄 요소에 붙입니다. tuning: 판단 기준(Mac 은 SWIPE, 폰은 SWIPE_TOUCH). options 는 ref 객체이고 그 .current 가
 * null(지금은 밀 수 없음) 또는 { onReply, onArm?, wheel? } 입니다(그릴 때마다 최신 값으로 바꿔 둠).
 * @returns {[(el: Element|null) => void, () => void]} [줄에 붙일 ref, 진행 중인 밀기 취소]
 */
export function useSwipeReply(options, tuning = SWIPE) {
  const handle = useRef(null);
  const ref = useCallback((el) => {
    handle.current?.detach();
    handle.current = el ? attachSwipeReply(el, () => options.current, tuning) : null;
  }, [options, tuning]);
  const cancel = useCallback(() => handle.current?.cancel(), []);
  return [ref, cancel];
}

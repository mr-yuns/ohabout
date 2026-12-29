// 목록 줄 밀기(iOS 메일·메시지처럼): 채널·다이렉트 메시지·에이전트 작업 줄을 왼쪽으로 밀면 오른쪽 끝 동작, 오른쪽으로 밀면 왼쪽 끝 동작이 드러나요.
// - 판단(밀기인지·얼마나 움직일지·놓으면 열지/첫 동작을 할지)은 아래 순수 함수로 두어 시험이 같은 규칙을 봅니다(test/row-swipe.test.mjs).
// - 동작 배열의 [0] 은 늘 가장자리 쪽 칸이고, 끝까지 밀면(가득 밀기) 그 칸의 동작을 합니다(iOS 의 performsFirstActionWithFullSwipe 와 같은 뜻).
// - 화면에는 React 를 다시 그리지 않고 줄 요소의 CSS 변수(--row-x·--row-lead·--row-trail)와 data-swipe(drag·back)·data-full 만 rAF 로 바꿉니다.
// - 한 번에 한 줄만 열려요. 다른 줄을 밀거나, 목록을 굴리거나, 열린 줄 밖을 누르면 닫혀요(닫으려고 누른 것은 열기로 이어지지 않음).
// - 움직임 줄이기(html[data-reduced-motion])에서는 CSS 가 옮겨 가는 움직임 없이 바로 그 자리로 둡니다.
import { useCallback, useEffect, useRef, useState } from 'react';
import { haptic } from './haptics.js';

export const ROW_SWIPE = Object.freeze({
  slop: 8, // 누른 자리에서 이만큼은 움직여야 무엇인지 정해요(살짝 떨린 누르기는 그대로 누르기)
  ratio: 1.15, // 가로 이동이 세로 이동의 이 배수를 넘어야 밀기
  tile: 74, // 동작 칸 하나의 폭(열린 채 멈추는 자리 = 칸 수 × 이 값)
  openAt: 0.45, // 칸 폭 합의 이 비율을 넘겨 놓으면 열린 채로 멈춤
  flick: 0.35, // 놓는 순간 바깥쪽 빠르기(px/ms)가 이 값을 넘으면 덜 밀었어도 열림
  flickMin: 24, // 튕겨 열 때도 이만큼은 밀려 있어야 해요
  fullAt: 0.6, // 줄 폭의 이 비율을 넘겨 놓으면 가장자리 칸의 동작(가득 밀기)
  fullExtra: 64, // 가득 밀기는 적어도 칸 폭 합 + 이만큼은 밀어야 해요(칸이 많아도 실수로 걸리지 않게)
  rubber: 0.3, // 동작 칸이 없는 쪽·가득 밀기가 없는 쪽에서 더 밀면 이만큼만 따라가요
  rubberMax: 28,
  backMs: 220, // 놓은 뒤 자리로 가는 시간(CSS 의 --dur 와 같게)
});

/**
 * 누른 자리에서 움직인 거리(dx: 오른쪽이 +, dy: 아래가 +)로 이 끌기를 무엇으로 볼지 정해요.
 * @returns {'wait'|'swipe'|'none'} wait: 아직 모름, swipe: 가로 밀기, none: 밀기가 아님(세로 스크롤)
 */
export function rowIntent(dx, dy, o = ROW_SWIPE) {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax <= o.slop && ay <= o.slop) return 'wait';
  if (ax > o.slop && ax > o.ratio * ay) return 'swipe';
  if (ay > o.slop) return 'none';
  return 'wait';
}

/** offset(오른쪽이 +)이 드러내는 쪽: 'lead'(왼쪽 끝 동작) · 'trail'(오른쪽 끝 동작) · null */
export const sideOf = (offset) => (offset > 0 ? 'lead' : offset < 0 ? 'trail' : null);

/** 그 쪽 칸들의 폭 합 */
export const tilesWidth = (n, o = ROW_SWIPE) => Math.max(0, n) * o.tile;

/** 가득 밀기로 보는 거리 */
export const fullDistance = (n, width, o = ROW_SWIPE) => Math.max(tilesWidth(n, o) + o.fullExtra, (Number(width) || 0) * o.fullAt);

const rubber = (d, o) => o.rubberMax * (1 - Math.exp(-(d * o.rubber) / o.rubberMax));

/**
 * 손가락이 움직인 거리(raw, 오른쪽이 +)를 줄이 실제로 움직일 거리로 바꿔요.
 * counts: { lead, trail } 쪽마다 칸 수, width: 줄 폭, full: { lead, trail } 가득 밀기가 되는 쪽(기본 둘 다)
 * - 칸이 없는 쪽: 조금만 따라가다 멈춤(거기엔 아무것도 없다는 느낌)
 * - 가득 밀기가 없는 쪽: 칸 폭 합까지 그대로, 그 뒤는 무겁게
 * - 가득 밀기가 되는 쪽: 줄 폭까지 손을 따라감
 */
export function rowOffset(raw, { lead = 0, trail = 0 } = {}, width = 375, o = ROW_SWIPE, full = { lead: true, trail: true }) {
  const r = Number(raw) || 0;
  const side = sideOf(r);
  if (!side) return 0;
  const n = side === 'lead' ? lead : trail;
  const sign = r > 0 ? 1 : -1;
  const d = Math.abs(r);
  if (!n) return sign * rubber(d, o);
  const tiles = tilesWidth(n, o);
  if (!full?.[side]) return sign * (d <= tiles ? d : tiles + rubber(d - tiles, o));
  return sign * Math.min(d, Math.max(tiles, Number(width) || tiles));
}

/** 이만큼 밀린 채 놓으면 가장자리 칸의 동작을 하는지(그 칸이 넓어지며 알려 줌) */
export function rowFullArmed(offset, { lead = 0, trail = 0 } = {}, width = 375, o = ROW_SWIPE, full = { lead: true, trail: true }) {
  const side = sideOf(offset);
  if (!side || !full?.[side]) return false;
  const n = side === 'lead' ? lead : trail;
  return n > 0 && Math.abs(offset) >= fullDistance(n, width, o);
}

/**
 * 놓았을 때 할 일 → { open: 'lead'|'trail'|null, fire: 'lead'|'trail'|null }
 * velocity: 놓기 직전 가로 빠르기(px/ms, 오른쪽이 +)
 */
export function rowRelease(offset, velocity = 0, counts = {}, width = 375, o = ROW_SWIPE, full = { lead: true, trail: true }) {
  const side = sideOf(offset);
  if (!side) return { open: null, fire: null };
  const n = side === 'lead' ? counts.lead || 0 : counts.trail || 0;
  if (!n) return { open: null, fire: null };
  if (rowFullArmed(offset, counts, width, o, full)) return { open: null, fire: side };
  const d = Math.abs(offset);
  const out = side === 'lead' ? velocity : -velocity; // + 면 바깥쪽(더 여는 쪽)으로 움직이던 중
  if (out <= -o.flick) return { open: null, fire: null }; // 안쪽으로 튕겨 닫음
  if (d >= tilesWidth(n, o) * o.openAt || (out >= o.flick && d >= o.flickMin)) return { open: side, fire: null };
  return { open: null, fire: null };
}

/** 열린 채 멈추는 자리 */
export const restOffset = (open, { lead = 0, trail = 0 } = {}, o = ROW_SWIPE) => (open === 'lead' ? tilesWidth(lead, o) : open === 'trail' ? -tilesWidth(trail, o) : 0);

/** 최근 움직임 표본([{t, x}])으로 놓기 직전 가로 빠르기(px/ms). 마지막 표본에서 80ms 안의 것만 봐요. */
export function rowVelocity(samples, windowMs = 80) {
  if (!samples?.length) return 0;
  const last = samples[samples.length - 1];
  let first = last;
  for (let i = samples.length - 1; i >= 0 && last.t - samples[i].t <= windowMs; i--) first = samples[i];
  const dt = last.t - first.t;
  return dt > 0 ? (last.x - first.x) / dt : 0;
}

// ---------- 한 번에 한 줄만 열림

let openRow = null; // { id, close }
/** 다른 줄이 열리면 앞의 줄을 닫아요. 시험용으로 지금 열린 줄 번호도 돌려줘요. */
export function claimOpen(id, close) {
  if (openRow && openRow.id !== id) openRow.close();
  openRow = { id, close };
}
export function releaseOpen(id) { if (openRow?.id === id) openRow = null; }
export const openRowId = () => openRow?.id ?? null;
// 열린 줄을 닫으려고 다른 곳을 누른 손가락의 누르기(click)는 버려요. 닫히며 듣기를 걷어 내도 남도록 문서에 한 번만 걸어 둬요.
let swallowUntil = 0;
let swallowHooked = false;
function hookSwallow() {
  if (swallowHooked || typeof document === 'undefined') return;
  swallowHooked = true;
  document.addEventListener('click', (e) => {
    if (!swallowUntil) return;
    const now = performance.now();
    if (now <= swallowUntil) { e.preventDefault(); e.stopPropagation(); }
    swallowUntil = 0;
  }, true);
}
/** 열린 줄을 닫아요(화면이 바뀔 때 등) */
export function closeOpenRow() { openRow?.close(); }

/**
 * 줄 하나의 밀기. counts: { lead, trail } 칸 수, onFire(side): 가득 밀기로 가장자리 칸의 동작
 * → { ref(줄 요소에), open(지금 열린 쪽), close() }
 */
export function useRowSwipe(id, counts, onFire, o = ROW_SWIPE) {
  const ref = useRef(null);
  const [open, setOpen] = useState(null);
  const st = useRef({ open: null });
  const live = useRef({ counts, onFire });
  live.current = { counts, onFire };
  const enabled = (counts.lead || 0) + (counts.trail || 0) > 0;

  const paint = useCallback((x, mode, fullSide = '') => {
    const el = ref.current;
    if (!el) return;
    x = Math.round(x); // 정수 px 로(글자가 흐려지거나 줄 끝 글이 반 px 넘쳐 잘리지 않게)
    el.style.setProperty('--row-x', `${x}px`);
    el.style.setProperty('--row-lead', `${Math.max(0, x)}px`);
    el.style.setProperty('--row-trail', `${Math.max(0, -x)}px`);
    if (mode) el.dataset.swipe = mode; else delete el.dataset.swipe;
    if (fullSide) el.dataset.full = fullSide; else delete el.dataset.full;
  }, []);

  const settle = useCallback((next) => {
    st.current.open = next;
    setOpen(next);
    const x = restOffset(next, live.current.counts, o);
    paint(x, 'back');
    const el = ref.current;
    clearTimeout(st.current.timer);
    st.current.timer = setTimeout(() => { if (ref.current === el) paint(x, next ? 'open' : ''); }, o.backMs);
    if (next) claimOpen(id, () => settle(null));
    else releaseOpen(id);
  }, [id, o, paint]);

  const close = useCallback(() => { if (st.current.open) settle(null); }, [settle]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return undefined;
    let g = null; // 지금 손가락 하나의 상태
    let frame = 0;
    const width = () => el.getBoundingClientRect().width || 375;
    const onStart = (e) => {
      if (e.touches.length !== 1) { g = null; return; }
      const p = e.touches[0];
      g = { x0: p.clientX, y0: p.clientY, base: restOffset(st.current.open, live.current.counts, o), mode: 'wait', x: 0, samples: [{ t: e.timeStamp, x: p.clientX }], armed: false };
    };
    const onMove = (e) => {
      if (!g || g.mode === 'none') return;
      const p = e.touches[0];
      const dx = p.clientX - g.x0;
      const dy = p.clientY - g.y0;
      if (g.mode === 'wait') {
        const way = rowIntent(dx, dy, o);
        if (way === 'wait') return;
        if (way === 'none') { g.mode = 'none'; return; }
        g.mode = 'swipe';
        g.x0 = p.clientX - Math.sign(dx) * o.slop; // 정한 순간 튀지 않게(움직인 만큼에서 slop 만 뺌)
        if (!st.current.open) claimOpen(id, () => settle(null)); // 밀기 시작하면 다른 열린 줄은 닫힘
        document.documentElement.classList.add('row-swiping');
      }
      if (e.cancelable) e.preventDefault();
      g.samples.push({ t: e.timeStamp, x: p.clientX });
      if (g.samples.length > 8) g.samples.shift();
      const w = width();
      g.x = rowOffset(g.base + (p.clientX - g.x0), live.current.counts, w, o);
      const armed = rowFullArmed(g.x, live.current.counts, w, o);
      if (armed !== g.armed) { g.armed = armed; haptic('select'); }
      cancelAnimationFrame(frame);
      const { x } = g;
      frame = requestAnimationFrame(() => paint(x, 'drag', armed ? sideOf(x) : ''));
    };
    const onEnd = () => {
      document.documentElement.classList.remove('row-swiping');
      if (!g || g.mode !== 'swipe') { g = null; return; }
      cancelAnimationFrame(frame);
      const { x } = g;
      const v = rowVelocity(g.samples);
      g = null;
      const r = rowRelease(x, v, live.current.counts, width(), o);
      if (r.fire) { settle(null); haptic('tap'); live.current.onFire?.(r.fire); return; }
      if (r.open && r.open !== st.current.open) haptic('tap');
      settle(r.open);
    };
    // 밀던 손가락을 뗄 때 생기는 누르기(click)는 줄 열기로 이어지지 않게 막아요. 열린 줄의 본문을 누르면 닫기만 해요.
    const onClick = (e) => {
      if (el.dataset.swipe === 'drag' || (st.current.open && !e.target.closest?.('.row-act'))) {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    };
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    el.addEventListener('click', onClick, true);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
      el.removeEventListener('click', onClick, true);
    };
  }, [enabled, id, o, paint, settle, close]);

  // 열린 동안: 목록을 굴리거나 다른 곳을 누르면 닫아요. 닫으려고 누른 것은 그 자리의 단추를 누른 것으로 치지 않아요.
  useEffect(() => {
    if (!open) return undefined;
    const el = ref.current;
    hookSwallow();
    const onDown = (e) => {
      if (el?.contains(e.target)) return;
      swallowUntil = performance.now() + 700;
      close();
    };
    const onScroll = (e) => { if (!el?.contains(e.target)) close(); };
    document.addEventListener('touchstart', onDown, true);
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('touchstart', onDown, true);
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('scroll', onScroll, true);
    };
  }, [open, close]);

  // 줄이 사라지면(나간 채널 등) 열린 줄 기록도 지워요
  useEffect(() => () => { clearTimeout(st.current.timer); releaseOpen(id); }, [id]);

  return { ref, open, close, settle };
}

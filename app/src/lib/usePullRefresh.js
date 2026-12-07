// 목록 새로 고침의 공통 방식: 목록 칸이 맨 위일 때 위로 더 당기면(트랙패드·마우스 휠·터치) 새로 읽습니다.
// 앱 규칙(docs/features.md): 목록 새로 고침은 단추가 아니라 위로 당겨서 합니다. 목록이 아닌 상태 재확인·동작 단추는 그대로 둡니다.
//
// 쓰는 법(표시는 components/PullRefresh.jsx):
//   const pull = usePullRefresh(async ({ silent }) => { ...목록을 새로 읽고, 실패하면 throw... }, { staleMs, disabled, scrollRef });
//   <div className="스크롤-칸"> <PullRefresh pull={pull} /> ...목록... </div>
// - onRefresh 는 Promise 를 돌려주고, 실패하면 거부(throw)해야 목록 위 한 줄 알림이 뜹니다.
//   silent: 칸이 다시 보여서 조용히 새로 읽는 경우 true(표시·오류 알림 없음).
// - scrollRef: 스크롤 칸 ref. 없으면 표시 자리에서 가장 가까운 스크롤 조상(overflow-y auto·scroll)을 씁니다.
// - staleMs: 칸이 다시 보일 때(창 포커스 복귀·앱이 앞으로·숨긴 칸이 보임) 마지막으로 읽은 지 이보다 오래면 조용히 새로 읽습니다. 0 이면 끔.
// - disabled: 당기기와 다시 보일 때 읽기를 모두 끕니다(읽을 수 없는 상태 등).
// - 돌려주는 값: { anchorRef, state('idle'|'busy'|'done'), error, refresh({ silent }), markFresh(), clearError() }
//   markFresh: 화면이 따로 목록을 읽었을 때 불러 두면, 다시 보일 때 불필요하게 또 읽지 않습니다.
// - 키보드: 목록 칸 안에 포커스가 있을 때 F5 로도 새로 읽습니다(당기기를 할 수 없는 사람도 쓸 수 있게).
//
// 당기는 동안의 움직임(당긴 정도)은 화면을 다시 그리지 않고 표시 요소의 CSS 변수(--pull)와 data-pull 에 바로 씁니다(긴 목록도 끊기지 않게).
import { useCallback, useEffect, useRef, useState } from 'react';
import { t as tNow } from '../../core/i18n/index.mjs';

export const PULL_WHEEL_AT = 140; // 휠·트랙패드: 맨 위에서 위로 더 굴린 누적 거리(px). 넘으면 바로 새로 읽음
export const PULL_TOUCH_AT = 64; // 터치: 손가락이 내려온 거리의 절반이 이만큼이면 놓을 때 새로 읽음
export const PULL_IDLE_MS = 180; // 휠 입력이 이만큼 끊기면 한 번의 당기기가 끝난 것(손을 뗌)
export const PULL_STALE_MS = 60_000; // 다시 보일 때 이보다 오래된 목록이면 조용히 새로 읽음
export const PULL_MIN_BUSY_MS = 500; // 아주 빨리 끝나도 진행 표시가 깜빡이고 사라지지 않게 최소한 보이는 시간(불러오기 표시 문법의 최소 표시 500ms, lib/loadPhase.js 의 SHOW_MIN_MS)
export const PULL_DONE_MS = 220; // 끝난 뒤 표시가 줄어들며 사라지는 시간(pullRefresh.css 의 done 과 같은 값)

/** 휠 한 번의 세로 거리를 px 로(줄·쪽 단위로 오는 마우스도 같은 눈금으로). 위로 굴리면 음수. */
export function wheelDelta(e, pageHeight = 800) {
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? pageHeight : 1;
  return (e.deltaY || 0) * unit;
}

/**
 * 휠 입력 하나를 반영한 당기기 상태. 순수 함수(시험용으로 내보냄).
 * - 한 번의 당기기(입력이 PULL_IDLE_MS 넘게 끊기지 않은 묶음)가 맨 위에서 시작했을 때만 셉니다.
 *   아래에서 위로 빠르게 굴려 맨 위에 닿은 뒤 이어지는 관성 입력으로는 새로 읽지 않습니다.
 * - 아래로 굴리면 그만큼 줄고, 맨 위를 벗어나면 그 묶음은 끝까지 세지 않습니다.
 * @returns {{ state: object, progress: number, fire: boolean }} progress 0..1, fire: 지금 새로 읽을 때
 */
export function wheelPull(state, { dy, atTop, now }) {
  const fresh = !state || now - state.last > PULL_IDLE_MS;
  const s = fresh ? { last: now, fromTop: atTop, acc: 0, fired: false } : { ...state, last: now };
  if (!atTop) return { state: { ...s, fromTop: false, acc: 0 }, progress: 0, fire: false };
  if (!s.fromTop || s.fired) return { state: s, progress: 0, fire: false };
  const acc = Math.max(0, s.acc - dy);
  if (acc >= PULL_WHEEL_AT) return { state: { ...s, acc: 0, fired: true }, progress: 1, fire: true };
  return { state: { ...s, acc }, progress: acc / PULL_WHEEL_AT, fire: false };
}

/** 터치로 내려온 거리(px) → 당긴 정도(0..1). 손가락의 절반만 따라와 무겁게 느껴지게 합니다. */
export function touchProgress(dy) {
  return dy <= 0 ? 0 : Math.min(1, (dy * 0.5) / PULL_TOUCH_AT);
}

/** 실패 알림 한 줄: "목록을 새로 읽지 못했어요. <까닭>" */
export function pullErrorText(err, failText = tNow('misc.pullFail')) {
  const why = String(err?.message || '').trim();
  return why && why !== failText ? `${failText} ${why}` : failText;
}

/** el 에서 가장 가까운 세로 스크롤 칸(없으면 부모). */
export function scrollParentOf(el) {
  for (let node = el?.parentElement; node; node = node.parentElement) {
    const y = getComputedStyle(node).overflowY;
    if (y === 'auto' || y === 'scroll' || y === 'overlay') return node;
  }
  return el?.parentElement || null;
}

// 표시 요소가 flex·grid 칸 안에 있으면 칸 사이 간격(gap)만큼 아래 여백을 빼서, 당기기 전과 후에 목록이 그 간격만큼 튀지 않게 합니다.
function layoutParent(el) {
  let node = el?.parentElement;
  while (node && getComputedStyle(node).display === 'contents') node = node.parentElement;
  return node;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 새로 읽기 진행(겹친 요청 합치기, 최소 표시 시간, 끝난 뒤 짧게 사라짐, 실패 알림). React 밖의 순수 객체라 시험에서 바로 씁니다.
 * call({ silent }) 이 Promise 를 돌려주고, setState('idle'|'busy'|'done')·setError(문구)로 화면에 알립니다.
 */
export function pullRefresher({ call, setState, setError, failText = () => tNow('misc.pullFail'), alive = () => true, now = Date.now, minBusyMs = PULL_MIN_BUSY_MS, doneMs = PULL_DONE_MS }) {
  let running = null; // 읽는 중인 Promise(겹쳐 부르면 같은 것을 기다림)
  let shown = false; // 지금 진행 표시를 보이는 중
  let freshAt = now();
  let doneTimer = 0;
  let shownJob = null; // 진행 표시를 보이는 동안의 Promise(그 사이 또 당겨도 같은 것)
  const refresh = ({ silent = false } = {}) => {
    if (!silent && shown) return shownJob;
    if (!silent) {
      shown = true;
      clearTimeout(doneTimer);
      setError('');
      setState('busy');
    }
    if (!running) {
      running = (async () => {
        try {
          await call({ silent });
          freshAt = now();
          return true;
        } catch (err) {
          // 조용히 읽다 실패하면 알리지 않습니다(보이던 목록은 그대로). 직접 당긴 것이면 목록 위에 한 줄로 알립니다.
          if (alive() && shown) setError(pullErrorText(err, failText()));
          return false;
        } finally {
          running = null;
        }
      })();
    }
    const job = running;
    if (silent) return job;
    const started = now();
    shownJob = job.then(async (ok) => {
      const left = minBusyMs - (now() - started);
      if (left > 0) await wait(left);
      shown = false;
      shownJob = null;
      if (!alive()) return ok;
      setState('done');
      doneTimer = setTimeout(() => { if (alive() && !shown) setState('idle'); }, doneMs);
      return ok;
    });
    return shownJob;
  };
  return {
    refresh,
    get shown() { return shown; },
    get running() { return !!running; },
    stale: (ms) => now() - freshAt >= ms,
    markFresh: () => { freshAt = now(); },
    dispose: () => clearTimeout(doneTimer),
  };
}

/**
 * 스크롤 칸 el 에 당기기(휠·터치·F5)를 붙이고, 당긴 정도를 표시 요소 anchor 에 바로 그립니다(--pull, data-pull). 떼는 함수를 돌려줍니다.
 * 다 당기면 그 모양을 둔 채 ctl.refresh() 를 부릅니다(진행 표시가 같은 높이로 이어받은 뒤 clearPull 로 지움).
 */
export function attachPull({ anchor, el, ctl, idleMs = PULL_IDLE_MS, clock = () => performance.now() }) {
  let wheel = null;
  let idle = 0;
  let touch = null; // { y, progress }
  const draw = (progress, ready = false) => {
    if (progress <= 0) { clearPull(anchor); return; }
    anchor.setAttribute('data-pull', ready ? 'ready' : 'pull');
    anchor.style.setProperty('--pull', progress.toFixed(3));
  };
  const atTop = () => el.scrollTop <= 0;
  const onWheel = (e) => {
    if (e.ctrlKey || Math.abs(e.deltaX || 0) > Math.abs(e.deltaY || 0)) return; // 확대(핀치)·가로 스크롤은 무시
    if (ctl.shown) return;
    const r = wheelPull(wheel, { dy: wheelDelta(e, el.clientHeight), atTop: atTop(), now: clock() });
    wheel = r.state;
    clearTimeout(idle);
    if (r.fire) { void ctl.refresh(); return; }
    draw(r.progress);
    // 손을 떼면(입력이 끊기면) 모자란 당기기는 제자리로 돌아갑니다.
    if (r.progress > 0) idle = setTimeout(() => draw(0), idleMs);
  };
  const onTouchStart = (e) => {
    touch = !ctl.shown && atTop() && e.touches.length === 1 ? { y: e.touches[0].clientY, progress: 0 } : null;
  };
  const onTouchMove = (e) => {
    if (!touch) return;
    if (!atTop()) { touch = null; draw(0); return; }
    touch.progress = touchProgress(e.touches[0].clientY - touch.y);
    draw(touch.progress, touch.progress >= 1);
  };
  const onTouchEnd = () => {
    if (!touch) return;
    const ready = touch.progress >= 1;
    touch = null;
    if (ready) void ctl.refresh(); else draw(0);
  };
  const onKey = (e) => {
    if (e.key !== 'F5' || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || ctl.shown) return;
    e.preventDefault();
    void ctl.refresh();
  };
  el.addEventListener('wheel', onWheel, { passive: true });
  el.addEventListener('touchstart', onTouchStart, { passive: true });
  el.addEventListener('touchmove', onTouchMove, { passive: true });
  el.addEventListener('touchend', onTouchEnd);
  el.addEventListener('touchcancel', onTouchEnd);
  el.addEventListener('keydown', onKey);
  return () => {
    clearTimeout(idle);
    if (!ctl.shown) draw(0);
    el.removeEventListener('wheel', onWheel);
    el.removeEventListener('touchstart', onTouchStart);
    el.removeEventListener('touchmove', onTouchMove);
    el.removeEventListener('touchend', onTouchEnd);
    el.removeEventListener('touchcancel', onTouchEnd);
    el.removeEventListener('keydown', onKey);
  };
}

/** 당기던 모양 지우기 */
export function clearPull(anchor) {
  anchor.removeAttribute('data-pull');
  anchor.style.setProperty('--pull', '0');
}

/**
 * 다시 보일 때 오래된 목록이면 조용히 새로 읽기: 창 포커스 복귀(focus)·앱이 앞으로 옴(visibilitychange)·숨겨 둔 칸이 다시 보임(IntersectionObserver).
 * visible(): 지금 사람이 볼 수 있는지(창이 숨지 않고 표시 자리가 화면에 그려져 있음).
 */
export function watchStale({ el, ctl, staleMs, visible, doc = document, win = window, Observer = globalThis.IntersectionObserver }) {
  const maybe = () => {
    if (ctl.running || ctl.shown || !visible()) return;
    if (!ctl.stale(staleMs)) return;
    void ctl.refresh({ silent: true });
  };
  const onVisibility = () => { if (!doc.hidden) maybe(); };
  doc.addEventListener('visibilitychange', onVisibility);
  win.addEventListener('focus', maybe);
  let io = null;
  if (el && typeof Observer === 'function') {
    let seen = null;
    io = new Observer((entries) => {
      const now = entries[entries.length - 1]?.isIntersecting;
      if (seen === false && now) maybe();
      seen = !!now;
    });
    io.observe(el);
  }
  return () => {
    doc.removeEventListener('visibilitychange', onVisibility);
    win.removeEventListener('focus', maybe);
    io?.disconnect();
  };
}

export function usePullRefresh(onRefresh, { scrollRef = null, disabled = false, staleMs = PULL_STALE_MS, failText = tNow('misc.pullFail') } = {}) {
  const [anchor, setAnchor] = useState(null);
  const [state, setState] = useState('idle');
  const [error, setError] = useState('');
  const fn = useRef(onRefresh);
  fn.current = onRefresh;
  const text = useRef(failText);
  text.current = failText;
  const alive = useRef(true);
  const ctlRef = useRef(null);
  if (!ctlRef.current) {
    ctlRef.current = pullRefresher({ call: (o) => fn.current?.(o), setState, setError, failText: () => text.current, alive: () => alive.current });
  }
  const ctl = ctlRef.current;
  useEffect(() => { alive.current = true; return () => { alive.current = false; ctl.dispose(); }; }, [ctl]);

  // 당기기(휠·터치·F5)
  useEffect(() => {
    if (!anchor || disabled) return undefined;
    const el = scrollRef?.current || scrollParentOf(anchor);
    if (!el) return undefined;
    const parent = layoutParent(anchor);
    if (parent) {
      const cs = getComputedStyle(parent);
      const gap = /flex|grid/.test(cs.display) ? parseFloat(cs.rowGap) || 0 : 0;
      anchor.style.setProperty('--pull-gap', `${gap}px`);
    }
    return attachPull({ anchor, el, ctl });
  }, [anchor, disabled, scrollRef, ctl]);

  // 진행 표시가 나타나면 당기던 모양을 지웁니다(끝날 때 높이가 부드럽게 줄어들게).
  useEffect(() => {
    if (anchor && state !== 'idle') clearPull(anchor);
  }, [anchor, state]);

  // 다시 보일 때 오래된 목록이면 조용히 새로 읽기
  useEffect(() => {
    if (!anchor || disabled || !staleMs) return undefined;
    const el = scrollRef?.current || scrollParentOf(anchor);
    const visible = () => !document.hidden && anchor.isConnected && (anchor.parentElement?.getClientRects().length ?? 0) > 0;
    return watchStale({ el, ctl, staleMs, visible });
  }, [anchor, disabled, staleMs, scrollRef, ctl]);

  return { anchorRef: setAnchor, state, error, refresh: ctl.refresh, markFresh: ctl.markFresh, clearError: useCallback(() => setError(''), []) };
}

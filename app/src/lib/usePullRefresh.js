// 목록 새로고침의 공통 방식: 목록 칸이 맨 위일 때 위로 더 당기면(트랙패드·마우스 휠·터치) 새로 읽습니다.
// 앱 규칙(docs/features.md): 목록 새로 고침은 단추가 아니라 위로 당겨서 합니다. 목록이 아닌 상태 재확인·동작 단추는 그대로 둡니다.
//
// 쓰는 법(표시는 components/PullRefresh.jsx):
//   const pull = usePullRefresh(async ({ silent }) => { ...목록을 새로 읽고, 실패하면 throw... }, { staleMs, disabled, scrollRef });
//   <div className="스크롤-칸"> <PullRefresh pull={pull} /> ...목록... </div>
// - onRefresh 는 Promise 를 돌려주고, 실패하면 거부(throw)해야 앱 맨 위 안내 띠(lib/appNotice.js)에 '새로고침하지 못했어요.'가 뜹니다.
//   silent: 칸이 다시 보여서 조용히 새로 읽는 경우 true(표시·오류 알림 없음).
// - scrollRef: 스크롤 칸 ref. 없으면 표시 자리에서 가장 가까운 스크롤 조상(overflow-y auto·scroll)을 씁니다.
// - staleMs: 칸이 다시 보일 때(창 포커스 복귀·앱이 앞으로·숨긴 칸이 보임) 마지막으로 읽은 지 이보다 오래면 조용히 새로 읽습니다. 0 이면 끔.
// - disabled: 당기기와 다시 보일 때 읽기를 모두 끕니다(읽을 수 없는 상태 등).
// - edge: 'top'(기본) 이면 맨 위에서 위로 더 당길 때, 'bottom' 이면 맨 아래(최신 끝)에서 아래로 더 내릴 때 새로 읽습니다.
//   채널·DM·스레드·작업 대화처럼 맨 위가 '이전 메시지 더 읽기'인 칸은 'bottom' 을 쓰고, 표시(<PullRefresh pull={pull} />)를 목록 맨 끝에 둡니다.
// - 돌려주는 값: { anchorRef, state('idle'|'busy'|'done'), here, edge, refresh({ silent }), markFresh() }
//   here: 놓은 뒤 진행을 그 칸 안 ↻ 로 보이는지. 거짓이면 ↻ 는 놓자마자 접히고 진행은 통합 검색창 막대 하나로 보여요(lib/busyBar.js, 2026-12-21 소유자).
//   막대가 없거나 가려지는 곳(따로 띄운 창·모달 창·설정 화면)만 참이에요(예외 곳은 지금 표시 그대로).
//   markFresh: 화면이 따로 목록을 읽었을 때 불러 두면, 다시 보일 때 불필요하게 또 읽지 않습니다.
//   실패(직접 당긴 것)는 화면에 줄을 그리지 않고 안내 띠에 올리고(띠의 ↻ = 같은 refresh), 다음에 성공하거나 칸이 사라지면 내려요(2026-12-15 소유자 결정).
// - 키보드: 목록 칸 안에 포커스가 있을 때 F5 로도 새로 읽습니다(당기기를 할 수 없는 사람도 쓸 수 있게).
// - ⌘R·F5·보기 › 새로고침(U-003): 마운트된 당기기는 모두 등록부(registerPull)에 들어가고, refreshVisible() 이 지금 보이는 칸을 모두 새로 읽습니다.
//   안내 띠의 ↻ 도 refreshVisibleJobs({ reveal: true }) 로 같은 칸을 새로 읽어요(맨 위 칸은 맨 위로 올려 도는 아이콘이 보이게).
//   화면 쪽 약속: ① 실패하면 throw, ② 실패해도 지금 보이는 목록·숫자는 지우지 않음(안내 띠만 뜸).
//
// 당기는 동안의 움직임(당긴 정도)은 화면을 다시 그리지 않고 표시 요소의 CSS 변수(--pull)와 data-pull 에 바로 씁니다(긴 목록도 끊기지 않게).
import { useEffect, useRef, useState } from 'react';
import { clearFail, reportFail } from './appNotice.js';
import { holdBusy, pullSpot } from './busyBar.js';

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
// edge 'bottom'(대화 칸): 맨 아래에서 아래로 더 굴린 거리로 셉니다(atEdge = 맨 아래, dy 가 양수일 때 자람). 규칙은 위와 같아요.
export function wheelPull(state, { dy, atTop, atEdge = atTop, now, edge = 'top' }) {
  const fresh = !state || now - state.last > PULL_IDLE_MS;
  const s = fresh ? { last: now, fromTop: atEdge, acc: 0, fired: false } : { ...state, last: now };
  if (!atEdge) return { state: { ...s, fromTop: false, acc: 0 }, progress: 0, fire: false };
  if (!s.fromTop || s.fired) return { state: s, progress: 0, fire: false };
  const acc = Math.max(0, s.acc + (edge === 'bottom' ? dy : -dy));
  if (acc >= PULL_WHEEL_AT) return { state: { ...s, acc: 0, fired: true }, progress: 1, fire: true };
  return { state: { ...s, acc }, progress: acc / PULL_WHEEL_AT, fire: false };
}

/** 터치로 내려온 거리(px) → 당긴 정도(0..1). 손가락의 절반만 따라와 무겁게 느껴지게 합니다. */
export function touchProgress(dy) {
  return dy <= 0 ? 0 : Math.min(1, (dy * 0.5) / PULL_TOUCH_AT);
}

/** 칸이 당기는 끝에 닿아 있는지(맨 위, 또는 edge 'bottom' 이면 맨 아래. 1px 은 소수점 반올림 여유). */
export function atPullEdge(el, edge = 'top') {
  if (!el) return false;
  return edge === 'bottom' ? el.scrollTop + el.clientHeight >= el.scrollHeight - 1 : el.scrollTop <= 0;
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
 * call({ silent }) 이 Promise 를 돌려주고, setState('idle'|'busy'|'done')로 화면에 알립니다.
 * onFail(true): 직접 당겨 실패(안내 띠에 올림), onFail(false): 새로 읽기에 성공(조용히 읽은 것도, 띠에서 내림).
 */
export function pullRefresher({ call, setState, onFail = () => {}, alive = () => true, now = Date.now, minBusyMs = PULL_MIN_BUSY_MS, doneMs = PULL_DONE_MS }) {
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
      setState('busy');
    }
    if (!running) {
      running = (async () => {
        try {
          await call({ silent });
          freshAt = now();
          onFail(false);
          return true;
        } catch {
          // 조용히 읽다 실패하면 알리지 않습니다(보이던 목록은 그대로). 직접 당긴 것이면 앱 맨 위 안내 띠로 알립니다.
          if (alive() && shown) onFail(true);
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
export function attachPull({ anchor, el, ctl, edge = 'top', idleMs = PULL_IDLE_MS, clock = () => performance.now() }) {
  let wheel = null;
  let idle = 0;
  let touch = null; // { y, progress }
  const bottom = edge === 'bottom';
  const draw = (progress, ready = false) => {
    if (progress <= 0) { clearPull(anchor); return; }
    anchor.setAttribute('data-pull', ready ? 'ready' : 'pull');
    anchor.style.setProperty('--pull', progress.toFixed(3));
    // 아래 끝 당기기: 표시가 자라는 만큼 칸을 맨 아래에 붙여 둬요(자란 표시가 보이게).
    if (bottom) el.scrollTop = el.scrollHeight;
  };
  const atTop = () => atPullEdge(el, edge);
  const onWheel = (e) => {
    if (e.ctrlKey || Math.abs(e.deltaX || 0) > Math.abs(e.deltaY || 0)) return; // 확대(핀치)·가로 스크롤은 무시
    if (ctl.shown) return;
    const r = wheelPull(wheel, { dy: wheelDelta(e, el.clientHeight), atEdge: atTop(), now: clock(), edge });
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
    const dy = e.touches[0].clientY - touch.y;
    touch.progress = touchProgress(bottom ? -dy : dy);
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

// ---------- 보이는 칸 등록부(⌘R·F5·보기 › 새로고침, U-003, 안내 띠의 ↻)
// 마운트된 당기기가 { visible(), refresh(), el?, reveal? } 로 들어와요. refreshVisible() 이 지금 보이는 것을 모두 새로 읽습니다(각 칸에 도는 아이콘).
// 폰 앱의 당기기(mobile parts.jsx usePull)도 같은 등록부를 써요.
const pulls = new Set();

/**
 * 당기기 하나를 등록부에 넣습니다. 빼는 함수를 돌려줍니다.
 * ctl: { visible: () => boolean, refresh: () => Promise, el?: Element(포함 관계를 보는 데만), reveal?: () => void(안내 띠의 ↻ 로 읽을 때 도는 표시가 보이게 칸을 당기는 끝으로) }
 */
export function registerPull(ctl) {
  pulls.add(ctl);
  return () => { pulls.delete(ctl); };
}

/**
 * 새로 읽을 칸 고르기(순수 함수, 시험용). 보이는 것만, 맨 위 창(aria-modal 창)이 있고 그 안에 보이는 칸이 있으면 그 창 안의 것만.
 * top: 맨 위 창 요소(없으면 null). 창 안에 칸이 없으면(확인 창 등) 뒤의 보이는 칸을 그대로 읽어요.
 */
export function pickVisiblePulls(list, top = null) {
  const shown = [...list].filter((c) => { try { return !!c.visible(); } catch { return false; } });
  if (!top) return shown;
  const inTop = shown.filter((c) => c.el && top.contains?.(c.el));
  return inTop.length ? inTop : shown;
}

/**
 * 지금 보이는 당기기 칸을 모두 새로 읽고, 그 Promise 들을 돌려줘요(없으면 빈 배열).
 * reveal: 안내 띠의 ↻ 처럼 사람이 당기지 않고 읽을 때, 칸을 당기는 끝으로 옮겨 도는 아이콘이 보이게 해요.
 */
export function refreshVisibleJobs({ doc = typeof document === 'undefined' ? null : document, reveal = false } = {}) {
  const modals = doc?.querySelectorAll?.('[aria-modal="true"]');
  const top = modals?.length ? modals[modals.length - 1] : null;
  return pickVisiblePulls(pulls, top).map((c) => {
    if (reveal) { try { c.reveal?.(); } catch { /* 칸이 막 사라졌어도 읽기는 해요 */ } }
    return Promise.resolve(c.refresh());
  });
}

/** 지금 보이는 당기기 칸을 모두 새로 읽어요. 읽은 칸이 하나라도 있으면 true, 없으면 false(부른 쪽이 따로 정하게). */
export function refreshVisible({ doc = typeof document === 'undefined' ? null : document } = {}) {
  return refreshVisibleJobs({ doc }).length > 0;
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

export function usePullRefresh(onRefresh, { scrollRef = null, disabled = false, staleMs = PULL_STALE_MS, edge = 'top' } = {}) {
  const [anchor, setAnchor] = useState(null);
  const [state, setState] = useState('idle');
  const fn = useRef(onRefresh);
  fn.current = onRefresh;
  const alive = useRef(true);
  const ctlRef = useRef(null);
  if (!ctlRef.current) {
    // 실패는 안내 띠로(이 칸이 열쇠, 띠의 ↻ 는 같은 refresh). 성공하면 띠에서 내려요.
    const onFail = (failed) => (failed ? reportFail(ctlRef, { retry: () => ctlRef.current?.refresh() }) : clearFail(ctlRef));
    ctlRef.current = pullRefresher({ call: (o) => fn.current?.(o), setState, onFail, alive: () => alive.current });
  }
  const ctl = ctlRef.current;
  useEffect(() => { alive.current = true; return () => { alive.current = false; ctl.dispose(); clearFail(ctlRef); }; }, [ctl]);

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
    return attachPull({ anchor, el, ctl, edge });
  }, [anchor, disabled, scrollRef, ctl, edge]);

  // ⌘R·F5·보기 › 새로고침: 보이는 동안 등록부에 둡니다(숨은 탭·접힌 칸은 visible() 이 거짓).
  useEffect(() => {
    if (!anchor || disabled) return undefined;
    const visible = () => !document.hidden && anchor.isConnected && (anchor.parentElement?.getClientRects().length ?? 0) > 0;
    // 안내 띠의 ↻: 맨 위 칸은 맨 위로 올려 도는 아이콘이 보이게(아래 끝 칸은 이미 맨 아래 근처일 때 붙여 둠, 아래 효과)
    const reveal = () => {
      const el = scrollRef?.current || scrollParentOf(anchor);
      if (el && edge !== 'bottom' && pullSpot(anchor) === 'here') el.scrollTop = 0; // 막대로 보이는 곳은 칸을 옮기지 않아요
    };
    return registerPull({ visible, refresh: () => ctl.refresh(), el: anchor, reveal });
  }, [anchor, disabled, ctl, scrollRef, edge]);

  // 놓은 뒤 진행: 위 막대가 보이는 곳이면 읽는 동안 막대에 표를 올려요(칸 안 ↻ 는 접힘, PullRefresh.jsx).
  // 'busy' 는 사람이 시킨 읽기(당기기·⌘R·F5·안내 띠 ↻)뿐이라 손을 떼자마자 막대가 뜨고(now) 화면 읽기에도 알려요(announce).
  const here = !anchor || pullSpot(anchor) === 'here';
  useEffect(() => (state === 'busy' && !here ? holdBusy({ announce: true, now: true }) : undefined), [state, here]);

  // 진행 표시가 나타나면 당기던 모양을 지웁니다(끝날 때 높이가 부드럽게 줄어들게).
  // 아래 끝 칸은 표시가 자라도 맨 아래가 보이게 붙여 둬요(이미 맨 아래였을 때만).
  useEffect(() => {
    if (anchor && state !== 'idle') clearPull(anchor);
    if (anchor && edge === 'bottom' && state === 'busy') {
      const el = scrollRef?.current || scrollParentOf(anchor);
      if (el && el.scrollHeight - el.clientHeight - el.scrollTop <= 48) el.scrollTop = el.scrollHeight;
    }
  }, [anchor, state, edge, scrollRef]);

  // 다시 보일 때 오래된 목록이면 조용히 새로 읽기
  useEffect(() => {
    if (!anchor || disabled || !staleMs) return undefined;
    const el = scrollRef?.current || scrollParentOf(anchor);
    const visible = () => !document.hidden && anchor.isConnected && (anchor.parentElement?.getClientRects().length ?? 0) > 0;
    return watchStale({ el, ctl, staleMs, visible });
  }, [anchor, disabled, staleMs, scrollRef, ctl]);

  return { anchorRef: setAnchor, state, here, edge, refresh: ctl.refresh, markFresh: ctl.markFresh };
}

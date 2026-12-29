// 목록 새로고침의 공통 방식: 목록 칸이 맨 위일 때 위로 더 당기면(트랙패드·마우스 휠) 새로 읽습니다.
// 앱 규칙(docs/features.md): 목록 새로 고침은 단추가 아니라 위로 당겨서 합니다. 목록이 아닌 상태 재확인·동작 단추는 그대로 둡니다.
// 대화 칸(채널·DM·스레드·에이전트·서비스 봇 대화)은 새 글이 저절로 와서 당기는 동작이 없어요(2026-12-28 소유자).
//
// 쓰는 법(표시는 components/PullRefresh.jsx):
//   const pull = usePullRefresh(async ({ silent }) => { ...목록을 새로 읽고, 실패하면 throw... }, { staleMs, disabled, scrollRef });
//   <div className="스크롤-칸"> <PullRefresh pull={pull} /> ...목록... </div>
// - onRefresh 는 Promise 를 돌려주고, 실패하면 거부(throw)해야 '새로고침하지 못했어요.' 짧은 알림 줄이 뜹니다(lib/appNotice.js notePullFail).
//   silent: 칸이 다시 보여서 조용히 새로 읽는 경우 true(표시·오류 알림 없음).
// - scrollRef: 스크롤 칸 ref. 없으면 표시 자리에서 가장 가까운 스크롤 조상(overflow-y auto·scroll)을 씁니다.
// - staleMs: 칸이 다시 보일 때(창 포커스 복귀·앱이 앞으로·숨긴 칸이 보임) 마지막으로 읽은 지 이보다 오래면 조용히 새로 읽습니다. 0 이면 끔.
// - disabled: 당기기와 다시 보일 때 읽기를 모두 끕니다(읽을 수 없는 상태 등).
// - edge: 'top'(기본)은 목록, 'bottom' 은 대화 칸입니다. 대화 칸은 굴려서 새로 읽지 않고 ⌘R·F5·안내 띠의 [다시 시도]로만 읽으며, 표시(<PullRefresh pull={pull} />)를 목록 맨 끝에 둡니다.
// - 돌려주는 값: { anchorRef, state('idle'|'busy'|'done'), here, edge, refresh({ silent }), markFresh() }
//   here: 진행을 그 칸 안 ↻ 로 보이는지. 당겨서 읽을 때는 늘 참(당긴 자리에 ↻ 하나, 2026-12-28 소유자).
//   당기지 않고 읽을 때(⌘R·F5·띠의 [다시 시도])는 통합 검색창 막대 하나로 보이고(lib/busyBar.js), 막대가 없거나 가려지는 곳(따로 띄운 창·모달 창·설정 화면)만 참이에요.
//   markFresh: 화면이 따로 목록을 읽었을 때 불러 두면, 다시 보일 때 불필요하게 또 읽지 않습니다.
//   실패(직접 당긴 것)는 보이던 목록을 그대로 두고 짧은 알림 줄 하나만 띄워요. 끊겨 있으면 맨 위 띠가 이미 알리므로 띄우지 않고, 당기면 바로 다시 붙어 봐요.
// - 키보드: 목록 칸 안에 포커스가 있을 때 F5 로도 새로 읽습니다(당기기를 할 수 없는 사람도 쓸 수 있게).
// - ⌘R·F5·보기 › 새로고침(U-003): 마운트된 당기기는 모두 등록부(registerPull)에 들어가고, refreshVisible() 이 지금 보이는 칸을 모두 새로 읽습니다.
//   안내 띠의 [다시 시도]도 refreshVisibleJobs({ reveal: true }) 로 같은 칸을 새로 읽어요(맨 위 칸은 맨 위로 올려 도는 아이콘이 보이게).
//   화면 쪽 약속: ① 실패하면 throw, ② 실패해도 지금 보이는 목록·숫자는 지우지 않음(짧은 알림 줄만 뜸).
//
// 당기는 동안의 움직임은 화면을 다시 그리지 않고 요소에 바로 써요(lib/pullView.js, 긴 목록도 끊기지 않게).
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { clearFail, notePullFail, reconnectIfDown, reportFail } from './appNotice.js';
import { holdBusy, pullSpot } from './busyBar.js';
import { PULL_CLOSE_MS, PULL_HOLD, pullView } from './pullView.js';

export const PULL_WHEEL_AT = 140; // 맨 위에서 위로 더 굴린 누적 거리(px). 넘으면 새로 읽음
export const PULL_IDLE_MS = 180; // 휠 입력이 이만큼 끊기면 한 번의 당기기가 끝난 것(손을 뗌)
export const PULL_FOLLOW_MS = 60; // 목록이 손을 따라가는 느긋함(시간 상수): 휠 한 칸이 100px 씩 와도 한 번에 튀지 않아요
export const PULL_STALE_MS = 60_000; // 다시 보일 때 이보다 오래된 목록이면 조용히 새로 읽음
export const PULL_MIN_BUSY_MS = 500; // 아주 빨리 끝나도 진행 표시가 깜빡이고 사라지지 않게 최소한 보이는 시간(불러오기 표시 문법의 최소 표시 500ms, lib/loadPhase.js 의 SHOW_MIN_MS)
export const PULL_MIN_PULLED_MS = 700; // 당겨서 읽을 때 ↻ 가 도는 최소 시간(내려온 것이 보이고 나서 접히게)
export const PULL_DONE_MS = PULL_CLOSE_MS; // 끝난 뒤 표시가 접히는 시간

/** 휠 한 번의 세로 거리를 px 로(줄·쪽 단위로 오는 마우스도 같은 눈금으로). 위로 굴리면 음수. */
export function wheelDelta(e, pageHeight = 800) {
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? pageHeight : 1;
  return (e.deltaY || 0) * unit;
}

// 굴린 거리(px) → 목록이 내려오는 거리(px). iOS 고무줄과 같은 꼴이라 뒤로 갈수록 무겁고, PULL_WHEEL_AT 을 굴리면 꼭 PULL_HOLD 예요.
const STIFF = 100; // 아무리 굴려도 이만큼은 내려오지 않는 끝
const SLOPE = PULL_HOLD / (PULL_WHEEL_AT * (1 - PULL_HOLD / STIFF));
export const pullGap = (acc) => (acc > 0 ? Math.min(PULL_HOLD, STIFF * (1 - 1 / ((acc * SLOPE) / STIFF + 1))) : 0);
/** pullGap 의 거꾸로: 돌아가던 목록을 다시 당길 때 보이던 자리에서 이어 세요 */
export const pullAcc = (gap) => (gap > 0 ? ((1 / (1 - Math.min(gap, PULL_HOLD) / STIFF) - 1) * STIFF) / SLOPE : 0);

/**
 * 휠 입력 하나를 반영한 당기기 상태. 순수 함수(시험용으로 내보냄).
 * - 한 번의 당기기(입력이 PULL_IDLE_MS 넘게 끊기지 않은 묶음)가 맨 위에서 시작했을 때만 셉니다.
 *   아래에서 위로 빠르게 굴려 맨 위에 닿은 뒤 이어지는 관성 입력으로는 새로 읽지 않습니다.
 * - 아래로 굴리면 그만큼 줄고, 맨 위를 벗어나면 그 묶음은 끝까지 세지 않습니다.
 * - held(읽는 중·접히는 중)에 온 입력이 든 묶음은 끝까지 세지 않습니다: 새로 읽은 뒤에도 이어지는 관성으로 또 읽지 않게.
 * - from: 새 묶음이 이어받을 거리(돌아가던 목록을 다시 당김)
 * @returns {{ state: object, fire: boolean }} state.acc: 당긴 거리(px), fire: 지금 새로 읽을 때(한 묶음에 한 번)
 */
export function wheelPull(state, { dy, atTop, now, held = false, from = 0 }) {
  const fresh = !state || now - state.last > PULL_IDLE_MS;
  const s = fresh ? { last: now, fromTop: atTop, acc: from, spent: false } : { ...state, last: now };
  if (held || s.spent) return { state: { ...s, acc: 0, spent: true }, fire: false };
  if (!atTop || !s.fromTop) return { state: { ...s, fromTop: false, acc: 0 }, fire: false };
  const acc = Math.max(0, s.acc - dy);
  if (acc >= PULL_WHEEL_AT) return { state: { ...s, acc: 0, spent: true }, fire: true };
  return { state: { ...s, acc }, fire: false };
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
 * call({ silent }) 이 Promise 를 돌려주고, setState('idle'|'busy'|'done', 당겨서 읽는지)로 화면에 알립니다.
 * onFail(true): 직접 당겨 실패(짧은 알림 줄), onFail(false): 새로 읽기에 성공(조용히 읽은 것도).
 */
export function pullRefresher({ call, setState, onFail = () => {}, alive = () => true, now = Date.now, minBusyMs = PULL_MIN_BUSY_MS, minPulledMs = PULL_MIN_PULLED_MS, doneMs = PULL_DONE_MS }) {
  let running = null; // 읽는 중인 Promise(겹쳐 부르면 같은 것을 기다림)
  let shown = false; // 지금 진행 표시를 보이는 중
  let freshAt = now();
  let doneTimer = 0;
  let shownJob = null; // 진행 표시를 보이는 동안의 Promise(그 사이 또 당겨도 같은 것)
  const refresh = ({ silent = false, pulled = false } = {}) => {
    if (!silent && shown) return shownJob;
    if (!silent) {
      shown = true;
      clearTimeout(doneTimer);
      setState('busy', pulled);
    }
    if (!running) {
      running = (async () => {
        try {
          await call({ silent });
          freshAt = now();
          onFail(false);
          return true;
        } catch {
          // 조용히 읽다 실패하면 알리지 않습니다(보이던 목록은 그대로). 직접 당긴 것이면 짧은 알림 줄로 알립니다.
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
      const left = (pulled ? minPulledMs : minBusyMs) - (now() - started);
      if (left > 0) await wait(left);
      shown = false;
      shownJob = null;
      if (!alive()) return ok;
      setState('done', pulled);
      doneTimer = setTimeout(() => { if (alive() && !shown) setState('idle', false); }, doneMs);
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

/** 굴린 곳이 목록 안의 다른 스크롤 칸이고 그 칸이 아직 맨 위가 아닌지(그 칸을 올리는 중이지 목록을 당기는 것이 아님) */
function insideScrolled(target, el) {
  for (let node = target; node && node !== el; node = node.parentElement) if (node.scrollTop > 0) return true;
  return false;
}

/**
 * 스크롤 칸 el 에 당기기(휠)와 F5 를 붙여요. 목록은 굴린 거리를 부드럽게 따라 내려오고(pullGap·PULL_FOLLOW_MS), 다 당기면 그 자리에 머문 채 ctl.refresh({ pulled: true }) 를 불러요.
 * 접는 것(view.close)은 읽기가 끝난 뒤 훅이 해요. 대화 칸(edge 'bottom')에는 F5 만 붙어요. 떼는 함수를 돌려줍니다.
 */
export function attachPull({ el, ctl, view = null, edge = 'top', idleMs = PULL_IDLE_MS, clock = (e) => e.timeStamp, raf = (fn) => requestAnimationFrame(fn), caf = (id) => cancelAnimationFrame(id) }) {
  let wheel = null;
  let idle = 0;
  let frame = 0;
  let at = 0; // 앞 장면의 때
  const step = (now) => {
    frame = 0;
    const to = pullGap(wheel?.acc || 0);
    const gap = view.gap + (to - view.gap) * (1 - Math.exp(-Math.min(64, at ? now - at : 16) / PULL_FOLLOW_MS));
    at = now;
    if (Math.abs(to - gap) < 0.25) { at = 0; view.show(to); return; }
    view.show(gap);
    frame = raf(step);
  };
  const follow = () => { frame ||= raf(step); };
  const halt = () => { clearTimeout(idle); if (frame) caf(frame); frame = 0; at = 0; };
  let shut = false; // 지금 접히는 까닭이 새로 읽은 뒤인지: 그동안의 굴림은 관성이라 세지 않아요
  const onWheel = (e) => {
    if (e.ctrlKey || Math.abs(e.deltaX || 0) > Math.abs(e.deltaY || 0)) return; // 확대(핀치)·가로 스크롤은 무시
    const dy = wheelDelta(e, el.clientHeight);
    const closing = view.phase === 'close';
    const held = ctl.shown || (closing && shut);
    const r = wheelPull(wheel, { dy, atTop: el.scrollTop <= 0 && !insideScrolled(e.target, el), now: clock(e), held, from: held ? 0 : pullAcc(view.seen()) });
    wheel = r.state;
    if (held) return;
    if (r.fire) {
      halt();
      shut = true;
      view.hold();
      void ctl.refresh({ pulled: true });
      return;
    }
    if (closing) { // 모자라게 당겨 돌아가던 중: 다시 당기면 보이던 자리에서 이어 가고, 아니면 마저 돌아가요
      if (dy >= 0 || !wheel.acc) return;
      view.grab();
    }
    clearTimeout(idle);
    if (!wheel.acc && !view.gap) return;
    if (wheel.fromTop) follow();
    // 손을 떼면(입력이 끊기면) 모자란 당기기는 부드럽게 제자리로 돌아갑니다. 목록을 내리기 시작했으면 바로
    idle = setTimeout(() => { halt(); shut = false; view.close(); }, wheel.fromTop ? idleMs : 0);
  };
  const onKey = (e) => {
    if (e.key !== 'F5' || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || ctl.shown) return;
    e.preventDefault();
    void ctl.refresh();
  };
  const pulls = edge !== 'bottom' && !!view;
  if (pulls) el.addEventListener('wheel', onWheel, { passive: true });
  el.addEventListener('keydown', onKey);
  return () => {
    halt();
    if (pulls) el.removeEventListener('wheel', onWheel);
    el.removeEventListener('keydown', onKey);
  };
}

// ---------- 보이는 칸 등록부(⌘R·F5·보기 › 새로고침, U-003, 띠의 [다시 시도])
// 마운트된 당기기가 { visible(), refresh(), el?, reveal? } 로 들어와요. refreshVisible() 이 지금 보이는 것을 모두 새로 읽습니다(각 칸에 도는 아이콘).
// 폰 앱의 당기기(mobile parts.jsx usePull)도 같은 등록부를 써요.
const pulls = new Set();

/**
 * 당기기 하나를 등록부에 넣습니다. 빼는 함수를 돌려줍니다.
 * ctl: { visible: () => boolean, refresh: () => Promise, el?: Element(포함 관계를 보는 데만), reveal?: () => void(띠의 [다시 시도] 로 읽을 때 도는 표시가 보이게 칸을 당기는 끝으로) }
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
 * reveal: 띠의 [다시 시도] 처럼 사람이 당기지 않고 읽을 때, 칸을 당기는 끝으로 옮겨 도는 아이콘이 보이게 해요.
 */
export function refreshVisibleJobs({ doc = typeof document === 'undefined' ? null : document, reveal = false, silent = false } = {}) {
  const modals = doc?.querySelectorAll?.('[aria-modal="true"]');
  const top = modals?.length ? modals[modals.length - 1] : null;
  return pickVisiblePulls(pulls, top).map((c) => {
    if (reveal) { try { c.reveal?.(); } catch { /* 칸이 막 사라졌어도 읽기는 해요 */ } }
    return Promise.resolve(silent ? c.refresh({ silent }) : c.refresh());
  });
}

/**
 * 지금 보이는 당기기 칸을 모두 새로 읽어요. 읽은 칸이 하나라도 있으면 true, 없으면 false(부른 쪽이 따로 정하게).
 * silent: 다시 붙은 뒤처럼 사람이 시키지 않은 읽기. 진행 표시도 실패 알림도 없고, 실패하면 간격을 두고 조용히 다시 읽어요.
 */
export function refreshVisible({ doc = typeof document === 'undefined' ? null : document, silent = false } = {}) {
  return refreshVisibleJobs({ doc, silent }).length > 0;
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
  const [{ state, pulled }, setPhase] = useState({ state: 'idle', pulled: false });
  const setState = (next, byPull = false) => setPhase({ state: next, pulled: byPull });
  const hereRef = useRef(false);
  const view = useRef(null); // 줄과 아이콘을 옮기는 쪽(lib/pullView.js, 목록 칸만)
  const fn = useRef(onRefresh);
  fn.current = onRefresh;
  const alive = useRef(true);
  const ctlRef = useRef(null);
  const later = useRef(null);
  later.current ||= () => reportFail(ctlRef, { again: () => ctlRef.current?.refresh({ silent: true }), hush: true });
  if (!ctlRef.current) {
    // 보이던 목록은 그대로 두고 짧은 알림 줄만. 그 뒤로는 표시 없이 조용히 다시 읽어 서버가 돌아오면 새 내용으로 바뀌어요(조용히 읽다 또 실패해도 알리지 않음).
    const onFail = (failed) => {
      if (!failed) { clearFail(ctlRef); return; }
      notePullFail();
      later.current();
    };
    ctlRef.current = pullRefresher({ call: (o) => { if (!o?.silent) reconnectIfDown(); return fn.current?.(o); }, setState, onFail, alive: () => alive.current });
  }
  const ctl = ctlRef.current;
  useEffect(() => { alive.current = true; return () => { alive.current = false; ctl.dispose(); clearFail(ctlRef); }; }, [ctl]);

  // 당기기(휠·F5)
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
    const drawn = edge === 'bottom' ? null : pullView({ anchor, el });
    view.current = drawn;
    const off = attachPull({ el, ctl, edge, view: drawn });
    if (ctl.shown && hereRef.current) drawn?.hold(); // 읽는 사이 다시 붙음(잠깐 꺼졌다 켜진 목록)
    return () => { off(); drawn?.reset(); view.current = null; };
  }, [anchor, disabled, scrollRef, ctl, edge]);

  // ⌘R·F5·보기 › 새로고침: 보이는 동안 등록부에 둡니다(숨은 탭·접힌 칸은 visible() 이 거짓).
  useEffect(() => {
    if (!anchor || disabled) return undefined;
    const visible = () => !document.hidden && anchor.isConnected && (anchor.parentElement?.getClientRects().length ?? 0) > 0;
    // 띠의 [다시 시도]: 맨 위 칸은 맨 위로 올려 도는 아이콘이 보이게(아래 끝 칸은 이미 맨 아래 근처일 때 붙여 둠, 아래 효과)
    const reveal = () => {
      const el = scrollRef?.current || scrollParentOf(anchor);
      if (el && edge !== 'bottom' && pullSpot(anchor) === 'here') el.scrollTop = 0; // 막대로 보이는 곳은 칸을 옮기지 않아요
    };
    // 조용히 읽다 실패한 것(다시 붙은 직후)도 알리지만 않고 똑같이 다시 읽어요
    const quiet = async () => { const ok = await ctl.refresh({ silent: true }); if (!ok && alive.current) later.current(); return ok; };
    return registerPull({ visible, refresh: (o) => (o?.silent ? quiet() : ctl.refresh()), el: anchor, reveal });
  }, [anchor, disabled, ctl, scrollRef, edge]);

  // 진행을 보일 곳: 당겨서 읽으면 당긴 자리의 ↻ 하나(위 막대는 켜지 않음). 당기지 않고 읽으면(⌘R·F5·띠의 [다시 시도]) 위 막대가 보이는 곳은 막대, 없거나 가려지는 곳은 칸 안 ↻.
  // 'busy' 는 사람이 시킨 읽기뿐이라 막대가 바로 뜨고(now) 화면 읽기에도 알려요(announce). 당긴 것은 표시(PullRefresh.jsx)가 알려요.
  const here = pulled || !anchor || pullSpot(anchor) === 'here';
  hereRef.current = here;
  useEffect(() => (state === 'busy' && !here ? holdBusy({ announce: true, now: true }) : undefined), [state, here]);

  // 목록 칸: 당기지 않고 읽기 시작한 곳도 같은 자리를 열고, 다 읽으면 접어요(막대로 보이는 곳은 열지 않아 접을 것도 없음)
  useLayoutEffect(() => {
    if (state === 'busy' && here) view.current?.hold();
    else if (state !== 'busy' && view.current?.phase === 'hold') view.current.close();
  }, [state, here]);
  // 대화 칸(맨 끝의 표시)은 표시가 자라도 맨 아래가 보이게 붙여 둬요(이미 맨 아래였을 때만)
  useEffect(() => {
    if (!anchor || edge !== 'bottom' || state !== 'busy') return;
    const el = scrollRef?.current || scrollParentOf(anchor);
    if (el && el.scrollHeight - el.clientHeight - el.scrollTop <= 48) el.scrollTop = el.scrollHeight;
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

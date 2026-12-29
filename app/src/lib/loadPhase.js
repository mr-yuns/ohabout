// 불러오기·처리 중 표시를 고르고, 언제 보일지 정하는 규칙(Mac·폰 공용, 시험: test/loadPhase.test.mjs).
// 모양은 loading.css, 규칙 설명은 docs/design/principles.md 8절 '불러오기·처리 중 표시'에 있어요.
// - loadIndicator: 한 영역(목록 칸 등)에 지금 보일 표시 하나를 골라요. 한 영역에는 표시가 하나만 보여요(폰).
// - loadShow: Mac 은 칸 안 표시(pane)와 통합 검색창 막대(bar, lib/busyBar.js)를 나눠 골라요.
// - shownWhile: 빠른 일은 표시하지 않고(지연), 한 번 보이면 깜빡이지 않게 최소 시간 동안 남겨요. 시각을 인자로 받는 순수 함수예요.
// - useShownWhile: 위 상태 기계를 화면에서 쓰는 React 훅이에요. 최소 시간은 표시에만 걸고 데이터는 붙잡지 않아요.
// 폰도 @app/lib/loadPhase.js 로 그대로 가져다 써요. 그래서 브라우저·Electron 전용 API(window·room 등)는 쓰지 않아요.
import { useLayoutEffect, useRef, useState } from 'react';

/** 사람이 누르지 않은 기다림이 이 시간(ms) 안에 끝나면 표시하지 않아요. */
export const SHOW_DELAY_MS = 300;
/** 한 번 보인 표시는 이 시간(ms) 동안은 남아요. */
export const SHOW_MIN_MS = 500;

/**
 * 한 영역에 보일 표시를 하나 골라요. 처음 맞는 하나만 돌려줘요(우선순위).
 * 1. 'error'    — 내용 없이 실패: 오류 안내 + [다시 시도](정지). 뼈대는 멈추거나 지워요.
 * 2. 'pull'     — 사람이 직접 시작한 당겨서 새로 고침: 스피너. 이 동안 같은 목록의 막대는 숨겨요(같은 요청이라서요).
 * 3. 'skeleton' — 보일 내용이 아직 없음(처음 불러오기): 뼈대. 이때는 막대와 당기기가 생기지 않아요.
 * 4. 'bar'      — 이미 보이는 목록을 자동으로 다시 받는 중: 가는 막대. 끊긴 동안(offline)은 다시 받기가 의미 없어 숨겨요.
 * 5. 'none'
 */
export function loadIndicator({ hasData = false, failed = false, offline = false, pullBusy = false, refreshing = false } = {}) {
  if (failed && !hasData) return 'error';
  if (pullBusy) return 'pull';
  if (!hasData) return 'skeleton';
  if (refreshing && !offline) return 'bar';
  return 'none';
}

/**
 * Mac: 칸 안 표시와 통합 검색창 막대를 나눠 골라요(2026-12-21 소유자, lib/busyBar.js).
 * - pane: 칸 안에 보일 것 하나. 'error' > 'pull'(손으로 당기는 동안만 ↻) > 'skeleton'(보일 내용이 아직 없음) > 'none'.
 * - bar: 읽는 중(놓아서 새로 읽기·처음 불러오기·다시 읽기·내용 찾기)이면 true. 막대는 앱에 하나라 칸 안 표시와 겹치지 않아요.
 *   끊긴 동안(offline)과 내용 없이 실패한 동안은 켜지 않아요.
 * 폰은 늘 보이는 통합 검색창이 없어 위 loadIndicator 를 그대로 써요.
 */
/**
 * 에이전트 목록을 읽는 화면인지(Home 의 목록 읽기 효과와 위 막대 표가 같은 조건을 써요): 작업 책상이 보이거나 둘째 칸 목록이 펼쳐져 있을 때.
 * 숨은 채 마운트된 목록(다른 화면을 보는 중)은 읽지 않으니 처음 불러오기 표도 올리지 않아요.
 */
export const listReadWanted = ({ deskVisible = false, listSlot = false, listShown = false } = {}) => !!deskVisible || (!!listSlot && !!listShown);

export function loadShow({ hasData = false, failed = false, offline = false, pulling = false, busy = false } = {}) {
  const error = failed && !hasData;
  const pane = error ? 'error' : pulling ? 'pull' : !hasData ? 'skeleton' : 'none';
  return { pane, bar: !!busy && !offline && !error };
}

/** 아무것도 켜진 적 없는 처음 상태 */
export const SHOWN_IDLE = Object.freeze({ active: false, activeSince: null, shown: false, shownSince: null, wakeAt: null });

/**
 * 표시 하나의 상태 기계(화면과 떼어 시험해요). 이전 상태와 지금 입력으로 다음 상태를 돌려줘요.
 * - active: 기다리는 일이 지금 있는지. now: 지금 시각(ms).
 * - 켜진 뒤 delay 안에 꺼지면 끝까지 보이지 않아요.
 * - delay 가 지나 보이면, 꺼져도 보인 때부터 min 이 지날 때까지 남아요.
 * - 남아 있는 동안 다시 켜지면 지연 없이 그대로 이어서 보여요. 다 사라진 뒤 다시 켜지면 지연부터 다시 세요.
 * 돌려주는 값의 wakeAt 은 상태가 저절로 바뀔 시각(그때 다시 불러 주세요)이고, 바뀔 일이 없으면 null 이에요.
 */
export function shownWhile(prev = SHOWN_IDLE, { active, now, delay = SHOW_DELAY_MS, min = SHOW_MIN_MS }) {
  const p = prev || SHOWN_IDLE;
  if (active) {
    const activeSince = p.active && p.activeSince != null ? p.activeSince : now;
    if (p.shown) return { active: true, activeSince, shown: true, shownSince: p.shownSince, wakeAt: null };
    if (now - activeSince >= delay) return { active: true, activeSince, shown: true, shownSince: now, wakeAt: null };
    return { active: true, activeSince, shown: false, shownSince: null, wakeAt: activeSince + delay };
  }
  if (p.shown && p.shownSince != null && now - p.shownSince < min) {
    return { active: false, activeSince: null, shown: true, shownSince: p.shownSince, wakeAt: p.shownSince + min };
  }
  return SHOWN_IDLE;
}

/**
 * active 인 동안 표시를 보일지(shown) 돌려주는 훅이에요. 기본은 지연 300ms·최소 500ms 예요.
 * 사람이 누른 일처럼 바로 보여야 하면 delay: 0 을 넘겨요(그림을 그리기 전에 바로 켜져요).
 */
export function useShownWhile(active, { delay = SHOW_DELAY_MS, min = SHOW_MIN_MS } = {}) {
  const on = !!active;
  const state = useRef(SHOWN_IDLE);
  const [shown, setShown] = useState(false);
  useLayoutEffect(() => {
    let timer = null;
    const step = () => {
      timer = null;
      state.current = shownWhile(state.current, { active: on, now: Date.now(), delay, min });
      setShown(state.current.shown);
      if (state.current.wakeAt != null) timer = setTimeout(step, Math.max(0, state.current.wakeAt - Date.now()));
    };
    step();
    return () => { if (timer != null) clearTimeout(timer); };
  }, [on, delay, min]);
  return shown;
}

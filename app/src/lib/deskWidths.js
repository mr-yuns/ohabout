// 채팅 책상이 알려 주는 너비(ChatDesk onFocusWidth)로 App 을 다시 그릴 때를 정해요. 목록을 여닫거나 경계를 끄는 동안 너비는 1px 마다 바뀌지만
// 그 너비로 정하는 것(옆 칸을 나란히 놓을지·너비·닫을 칸, lib/layout.js)은 거의 그대로예요. 1px 마다 앱 전체를 다시 그리면 그때마다 끊겨요.
// 너비는 늘 마지막 값을 갖고 있어 다른 까닭으로 다시 그릴 때도 지금 너비로 계산해요.
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { computeLayout, panesToClose, sideBySide } from './layout.js';

/**
 * 이 너비에서 App 이 그리는 옆 칸의 모습. 두 너비의 값이 같으면 다시 그려도 화면이 같아요.
 * now: 바뀌면 바로 다시 그려야 하는 것(놓는 방식·너비·닫을 칸), later: 경계를 끌 때의 범위라 너비가 멈춘 뒤에 맞춰도 되는 것.
 * @param {{ width: number, deskW?: number, spare?: number, byPane?: boolean, side?: boolean, thread?: boolean, aiWidth?: number, closing?: object|null, openedAt?: object }} p
 *   width: 카드 안 너비(paneArea), deskW: 채팅 책상 전체 너비, spare: 창이 더 넓어질 수 있는 만큼, byPane: 칸 기준(App paneRule),
 *   side·thread: 지금 보이는 옆 칸, closing: 자리가 모자라면 닫을 칸을 고를 열린 칸들(App closePanesRef 의 open)
 */
export function sideShape({ width, deskW = 0, spare = 0, byPane = false, side = false, thread = false, aiWidth, closing = null, openedAt = {} }) {
  const at = { width, sidebar: 0, aiWidth, squeeze: !byPane, overWidth: byPane ? deskW : 0 };
  const seen = computeLayout({ ...at, ai: side, thread });
  const range = computeLayout({ ...at, ai: true, thread: thread && side });
  const narrow = byPane && computeLayout({ width, sidebar: 0, ai: true, aiWidth, squeeze: false }).aiMode !== 'dock';
  const wide = sideBySide(width + spare, 0);
  return {
    now: [wide, sideBySide(width, 0), narrow, seen.aiMode, seen.threadMode, seen.aiWidth, seen.threadWidth, seen.threadAlone, seen.overlay < width - 160 ? seen.overlay : 0,
      wide && closing ? panesToClose({ width, sidebar: 0, open: closing, openedAt }).join('+') : ''].join('|'),
later: side || thread ? [seen.aiMin, seen.aiMax, range.aiMin, range.aiMax].join('|') : '',
  };
}

/** 화면 없이 시험할 수 있는 몸통. redraw: 다시 그리기 */
export function widthGate(redraw, { wait = 160, set = (fn, ms) => setTimeout(fn, ms), unset = (id) => clearTimeout(id) } = {}) {
  let pane = 0, desk = 0, shapeOf = null, drawn = null, timer = null;
  const drop = () => { if (timer != null) unset(timer); timer = null; };
  const check = () => {
    if (!shapeOf) { redraw(); return; }
    const next = shapeOf(pane, desk);
    drop();
    if (next.now !== drawn.now) redraw();
    else if (next.later !== drawn.later) timer = set(() => { timer = null; redraw(); }, wait);
  };
  return {
    get pane() { return pane; },
    get desk() { return desk; },
    /** 책상이 잰 너비(ChatDesk). 모습이 달라질 때만 다시 그려요. */
    report(paneW, deskW = 0) {
      if (paneW === pane && deskW === desk) return;
      pane = paneW; desk = deskW;
      check();
    },
    /** 그린 뒤: 어떤 너비로 그렸는지와 그 모습의 계산. 그리는 사이에 너비가 바뀌었으면 여기서 다시 봐요. */
    settle(fn, paneW, deskW) {
      shapeOf = fn; drawn = fn(paneW, deskW);
      check();
    },
    stop: drop,
  };
}

/** 지금 너비 { pane, desk }와 onDeskWidths(ChatDesk 에 넘김), settle(그린 뒤 부름). */
export function useDeskWidths() {
  const [, tick] = useState(0);
  const ref = useRef(null);
  if (!ref.current) ref.current = widthGate(() => tick((n) => n + 1));
  const gate = ref.current;
  useLayoutEffect(() => gate.stop, [gate]);
  return { pane: gate.pane, desk: gate.desk, report: gate.report, settle: useCallback((...a) => gate.settle(...a), [gate]) };
}

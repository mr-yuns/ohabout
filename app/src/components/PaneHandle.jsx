// 대화 오른쪽 칸의 너비와 그 경계(끌기 · 좌우 화살표 · 두 번 누르면 처음 크기). 끄는 동안에는 칸을 다시 그리지 않고 너비 값(--pane-w)만 바꿔요.
import React, { useState } from 'react';
import { SplitHandle } from '../ui.jsx';
import { PANE_W, fitPaneWidth, readPaneWidth, writePaneWidth } from '../lib/paneWidth.js';

/** → { style(칸에), handle(칸 안 맨 앞에) } */
export function usePaneWidth(kind, box, mode, label) {
  const [width, setWidth] = useState(() => readPaneWidth(globalThis.localStorage, kind));
  const spec = PANE_W[kind];
  const resize = (w) => {
    const c = fitPaneWidth(kind, w, box.current?.parentElement?.clientWidth, mode);
    box.current?.style.setProperty('--pane-w', `${c}px`);
    return c;
  };
  const commit = (w) => { setWidth(w); writePaneWidth(globalThis.localStorage, kind, w); };
  return {
    style: { '--pane-w': `${width}px` },
    handle: <SplitHandle width={width} from={() => box.current?.offsetWidth} min={spec.min} max={spec.max} side="right" label={label} onResize={resize} onCommit={commit} onReset={() => { resize(spec.def); commit(spec.def); }} />,
  };
}

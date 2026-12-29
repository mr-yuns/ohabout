import React, { useEffect, useState } from 'react';
import '../drawAhead.css';

/* 새 Mac에서는 그리는 모양(흐림·둥근 자르기·그림자·반투명 층)마다 그리기 프로그램을 처음 한 번 만들어야 하고, 그동안 화면이 멈춰요.
   로그인하면 홈이 그 모양들을 한꺼번에 처음 써서 0.6초쯤 멈췄어요. 그래서 로그인 화면이 가만히 있을 때 조각조각 미리 그려 둬요.
   - 로그인 화면의 첫 움직임(4.3초)이 끝난 뒤, 치거나 가리키지 않는 틈에만 한 조각씩 그려요. 앱을 켠 뒤 한 번만 해요.
   - 거의 투명해서(1/255) 보이지 않아요. 만든 것은 macOS와 앱이 저장해 두어 다음부터는 바로 끝나요.
   - 크기와 놓인 자리도 모양의 일부예요: 창 가장자리에 걸친 흐림, 일부만 보이는 큰 층은 작은 견본으로는 만들어지지 않아요.
   - 홈에 새 모양(흐림, 둥글게 자른 칸 안의 반투명 움직임 따위)을 더하면 이 견본에도 더해요. */
const PIECES = [
  <><i className="da-bar" /><i className="da-rail" /></>,
  <i className="da-panel"><i className="da-scroll"><i className="da-tall da-mid">0</i></i></i>,
  <><i className="da-grad" /><i className="da-text">0</i></>,
  <i className="da-badge"><i className="da-num">0</i></i>,
];
export const DRAW_AHEAD = { pieces: PIECES.length, first: 4500, show: 400, still: 600, look: 200 };
const HANDS = ['keydown', 'pointerdown', 'pointermove', 'wheel'];
let next = 0; // 다음에 그릴 조각. 로그인 화면이 바뀌어 다시 붙어도 이어서 해요

export default function DrawAhead() {
  const [piece, setPiece] = useState(-1);
  useEffect(() => {
    if (next >= PIECES.length) return undefined;
    let timer = 0; let moved = -Infinity;
    const hand = () => { moved = performance.now(); };
    const off = () => { clearTimeout(timer); for (const name of HANDS) window.removeEventListener(name, hand, true); };
    const look = () => {
      if (document.visibilityState !== 'visible' || performance.now() - moved < DRAW_AHEAD.still) { timer = setTimeout(look, DRAW_AHEAD.look); return; }
      setPiece(next);
      timer = setTimeout(() => {
        next += 1; setPiece(-1);
        if (next < PIECES.length) timer = setTimeout(look, DRAW_AHEAD.look); else off();
      }, DRAW_AHEAD.show);
    };
    for (const name of HANDS) window.addEventListener(name, hand, { capture: true, passive: true });
    timer = setTimeout(look, DRAW_AHEAD.first);
    return off;
  }, []);
  if (piece < 0) return null;
  return <div className="draw-ahead" aria-hidden="true" inert>{PIECES[piece]}</div>;
}

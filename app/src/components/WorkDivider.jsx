import React, { useEffect, useRef, useState } from 'react';
import { DESK_MIN, RATIO_MAX, RATIO_MIN, workRatio } from '../lib/workspace.js';
import { dragVeil } from '../lib/dragVeil.js';
import { useT } from '../lib/i18n.jsx';
import '../workspace-layout.css';

// 두 책상(채팅·에이전트 대화) 사이 경계(한 작업 공간). 끌어 비율을 바꾸고(놓을 때 저장), 두 번 누르면 반반, 화살표 키로 조금씩.
// dir: 'columns'(좌우, 세로 선·←→) | 'rows'(상하, 가로 선·↑↓). 앞 책상의 비율(ratio)만 다뤄요. 자리는 workspace-layout.css 가 정해요.
const deskBox = () => {
  const els = [document.querySelector('.app > .chat-desk:not([hidden])'), document.querySelector('.app > .home-workarea:not([hidden])')].filter(Boolean);
  if (els.length < 2) return null;
  const rects = els.map((el) => el.getBoundingClientRect());
  return { left: Math.min(...rects.map((r) => r.left)), right: Math.max(...rects.map((r) => r.right)), top: Math.min(...rects.map((r) => r.top)), bottom: Math.max(...rects.map((r) => r.bottom)) };
};

// mins: [앞 책상, 뒤 책상]의 최소 너비(App 의 pairMins)나 높이(rowMins). 끄는 동안에도 책상이 그보다 작아지지 않아요.
export default function WorkDivider({ ratio, dir = 'columns', mins = [DESK_MIN, DESK_MIN], onResize, onPreview }) {
  const { t } = useT();
  const [dragging, setDragging] = useState(false);
  const box = useRef(null);
  const rows = dir === 'rows';
  const at = (e) => {
    const b = box.current;
    // 누른 자리와 경계 선의 차이(grab)를 빼서, 누르기만 해도 경계가 포인터 쪽으로 몇 px 튀지 않게(두 번 누르기도 같은 자리에서 잡힘)
    const [start, end, pos] = rows ? [b?.top, b?.bottom, e.clientY - (b?.grab || 0)] : [b?.left, b?.right, e.clientX - (b?.grab || 0)];
    if (!b || end <= start) return ratio;
    return workRatio((pos - start) / (end - start), end - start, ...mins);
  };
  const veil = useRef(null); // 끄는 동안의 투명한 막(lib/dragVeil.js)
  const lift = () => { veil.current?.lift(); veil.current = null; };
  useEffect(() => lift, []); // 끄는 채 사라져도 막이 남지 않게
  const end = () => { lift(); setDragging(false); box.current = null; onPreview(null); };
  return (
    <div className={`work-divider${rows ? ' rows' : ''}${dragging ? ' dragging' : ''}`} role="separator" tabIndex={0} aria-label={t('misc.work.divider')} aria-orientation={rows ? 'horizontal' : 'vertical'}
      aria-valuemin={Math.round(RATIO_MIN * 100)} aria-valuemax={Math.round(RATIO_MAX * 100)} aria-valuenow={Math.round(ratio * 100)}
      onDoubleClick={() => onResize(0.5)}
      onPointerDown={(e) => { if (e.button !== 0) return; const line = e.currentTarget.getBoundingClientRect(); box.current = deskBox(); if (box.current) box.current.grab = rows ? e.clientY - line.top : e.clientX - line.left; e.currentTarget.setPointerCapture(e.pointerId); veil.current = dragVeil({ x: e.clientX, y: e.clientY, rows }); setDragging(true); e.preventDefault(); }}
      onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) { veil.current?.move(e); onPreview(at(e)); } }}
      onPointerUp={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) { onResize(at(e)); e.currentTarget.releasePointerCapture(e.pointerId); } end(); }}
      onPointerCancel={end} onLostPointerCapture={end}
      onKeyDown={(e) => {
        const delta = (rows ? { ArrowUp: -0.04, ArrowDown: 0.04 } : { ArrowLeft: -0.04, ArrowRight: 0.04 })[e.key];
        if (!delta) return;
        e.preventDefault();
        onResize(ratio + delta);
      }} />
  );
}

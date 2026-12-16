// 고르는 부품의 공용 움직임(2026-12, Mac·폰 공용). Mac 은 ui.jsx 에서, 폰은 ui/parts.jsx 에서 다시 내보내요.
// 소유자 요청: "모델·추론 강도를 고를 때 고른 표시가 툭 옮겨 가요. 설정 › 화면 › 밝기처럼 고른 바탕이 옆으로 미끄러지게, Mac·폰의 고르는 부품을 모두 같게."
// - SlideGroup: 한 묶음(분할·탭·칩 줄·카드 고르기) 안에서 고른 항목의 바탕·고리 하나(lib/slideThumb.js 의 .slide-thumb)가 미끄러져요.
// - StepRange: 단계 막대(추론 강도 등). 손잡이와 채움이 새 단계로 미끄러져요(기본 range 의 손잡이는 움직임을 줄 수 없어 보이지 않게 두고 누르는 자리만 맡아요).
// 곡선·길이는 Seg 와 같은 --spring·--dur-spring, 움직임 줄이기(Mac 시스템 설정·폰 html[data-reduced-motion])면 바로 옮겨요. 모양은 ui/slide.css.
// 이 파일은 Mac 전용 모듈을 부르지 않아요(폰 묶음에 끌려 들어가지 않게).
import React, { useCallback, useRef } from 'react';
import { useSlideThumb } from '../lib/slideThumb.js';

/** 묶음 바로 안의 고른 항목(표시 자신은 빼요: 켜진 표시도 .on 을 가짐). */
export const SLIDE_ITEM = ':scope > :is(.on, [aria-checked="true"], [aria-selected="true"]):not(.slide-thumb)';

/**
 * 고른 표시가 미끄러지는 묶음. role·aria·onKeyDown 등 나머지 속성은 그대로 요소에 붙어요.
 * as: 그릴 요소(기본 div). item: 고른 항목 선택자(기본 SLIDE_ITEM, 항목이 묶음 바로 안이 아니면 직접 줘요).
 * variant: 표시 모양 — 'seat'(Seg 와 같은 받침) · 'fill'(항목 아래 바탕, 묶음의 --slide-bg·--slide-shadow·--slide-radius 로 원래 고른 칸 모양을 따름)
 *   · 'ring'(카드 위 고리, --slide-ring·--slide-radius) · 'line'(밑줄, line 두께).
 * ref: 묶음 요소가 필요한 곳(가장자리 흐림·스크롤)은 ref 를 그대로 줘요(React 19).
 */
export function SlideGroup({ as: Tag = 'div', item = SLIDE_ITEM, variant = 'fill', line = 0, className = '', ref = null, children, ...rest }) {
  const box = useRef(null);
  useSlideThumb(box, { item, variant, line });
  const setRef = useCallback((el) => {
    box.current = el;
    if (typeof ref === 'function') ref(el);
    else if (ref) ref.current = el;
  }, [ref]);
  return <Tag ref={setRef} className={`slide-group slide-${variant}${className ? ` ${className}` : ''}`} {...rest}>{children}</Tag>;
}

/**
 * 단계 막대: value(0..max 의 정수)로 손잡이·채움을 그리고, 바뀌면 스프링으로 미끄러져요. 끄는 동안에도 단계마다 옮겨 가요.
 * onChange(index, event). noThumb: 고른 단계를 모를 때 손잡이·채움을 그리지 않음. dim: 기본값이라 흐리게.
 * 나머지 속성(aria-label·aria-valuetext·onPointerUp 등)은 안쪽 input[type=range] 에 붙어요.
 */
export function StepRange({ value, max, onChange, noThumb = false, dim = false, className = '', ...rest }) {
  const fill = !noThumb && max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  return (
    <div className={`step-range${dim ? ' dim' : ''}${noThumb ? ' no-thumb' : ''}${className ? ` ${className}` : ''}`} style={{ '--fill': fill }}>
      <span className="step-track" aria-hidden="true"><span className="step-fill" /></span>
      <span className="step-lane" aria-hidden="true"><i className="step-knob" /></span>
      <input type="range" min={0} max={max} step={1} value={value} onChange={(e) => onChange(Number(e.target.value), e)} {...rest} />
    </div>
  );
}

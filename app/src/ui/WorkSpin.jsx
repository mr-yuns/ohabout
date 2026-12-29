// 'AI가 일하는 중' 표시: Oh! 의 O 고리(Mac·폰 공용, 모양·움직임은 loading.css 의 F. .spin.work).
// 점 여섯이 고리를 이루고 흩어졌다 다시 모여요. 각도(--a)·흩어지는 거리(--k, 고리 반지름의 배수)·늦춤(--dl, 50ms 의 배수)은 점마다 고정이에요.
// size: sm 12px(Mac 글줄·줄 끝) · md 16px(폰 글줄) · lg 22px(폰 넓은 자리). label 이 있으면 혼자 뜻을 전하는 표시(role=img)예요.
// 사람이 누른 처리 중·불러오기는 이것이 아니라 C 스피너(.spin)를 써요.
import React from 'react';

export const WORK_DOTS = [
  [0, 0.45, 0],
  [60, 0.6, -0.2],
  [120, 0.5, -0.05],
  [180, 0.65, -0.25],
  [240, 0.4, -0.1],
  [300, 0.55, -0.15],
];

export function WorkSpin({ size = 'sm', label = '', role }) {
  return (
    <i className={`spin ${size} work`} role={label ? (role || 'img') : undefined} aria-label={label || undefined} aria-hidden={label ? undefined : 'true'}>
      {WORK_DOTS.map(([a, k, dl]) => <b key={a} style={{ '--a': `${a}deg`, '--k': k, '--dl': `${dl}s` }} />)}
    </i>
  );
}

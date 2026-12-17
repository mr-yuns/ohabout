// 반짝 글씨(loading.css 의 D): AI 대화 안의 '지금 하는 일' 한 줄에서 글자 위로 밝기가 지나가요. Mac·폰이 같이 써요.
// 글은 늘 --sub 로 한 번 그리고, 그 위에 같은 글(--ink)을 띠 모양 가림막으로 비춰요. 띠와 그 안의 글이 서로 반대로
// transform 만 움직여 글은 제자리에 있고 띠만 지나가요(다시 칠하지 않고 합성만 해요. 예전의 background-position 은 매 장면 다시 칠했어요).
// 비추는 글은 data-text 의 ::before 라 읽어 주기·textContent·복사에는 한 번만 들어가요.
import React from 'react';

export function Shimmer({ text, className = '', ...rest }) {
  return (
    <span className={className ? `ai-shimmer ${className}` : 'ai-shimmer'} {...rest}>
      {text}
      <span className="ai-shimmer-band" aria-hidden="true" data-text={text} />
    </span>
  );
}

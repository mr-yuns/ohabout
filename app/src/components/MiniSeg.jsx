import React from 'react';
import { radioKeys, radioTabs } from '../ui.jsx';

// 작은 선택 막대(.mini-seg.fit): 고른 칸 뒤의 흰 바탕이 미끄러져 옮겨 갑니다(styles.css).
// options: [{ value, label, disabled?, title? }]. 고른 칸이 없으면 흰 바탕을 숨깁니다(data-none).
// 키보드: Tab 은 고른 칸 하나에만 서고, 방향키·Home·End 로 고릅니다(ui.jsx 의 radioKeys).
export function MiniSeg({ value, onChange, options, labelledBy, label, className = '' }) {
  const i = Math.max(0, options.findIndex((o) => o.value === value));
  const tabAt = radioTabs(options.map((o) => value === o.value), options.map((o) => !!o.disabled));
  return (
    <div className={`mini-seg fit ${className}`.trim()} role="radiogroup" aria-label={label} aria-labelledby={labelledBy} style={{ '--n': options.length, '--i': i }}
      data-none={options.some((o) => o.value === value) ? undefined : ''} onKeyDown={radioKeys}>
      {options.map((o, k) => <button key={o.value || `none-${k}`} type="button" role="radio" aria-checked={value === o.value} disabled={o.disabled} title={o.title} tabIndex={tabAt(k)} className={value === o.value ? 'on' : ''} onClick={() => onChange(o.value)}>{o.label}</button>)}
    </div>
  );
}

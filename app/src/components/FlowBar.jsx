import React from 'react';
import { BusyButton, Dot, Icon } from '../ui.jsx';
import { LINE_DOT } from '../lib/flow.js';
import { useT } from '../lib/i18n.jsx';

// 머리글 아래의 진행 줄(기능 개발 방): ② 디자인 · 박디자인의 AI가 ‘시안 정리’ 작업 중 · 할 일 3/5 · 확인할 것 2
// 누르면 방 정보가 열려 확인할 것·진행 단계로 가고(열려 있으면 닫히고), 내가 확인할 것이 있으면 줄에 수가 보입니다.
// line.cta: 줄 옆의 바로 가기 단추(작업 흐름 켜기 / 기획 올리기 / 내 역할과 AI). line.cta2: 그 앞의 보조 단추(막지 않는 확인할 것의 [확인하기]). compact: 공지·요약 줄과 함께 있을 때 낮게 그립니다.
export default function FlowBar({ line, open, onToggle, onCta, compact = false }) {
  const { t } = useT();
  const dot = LINE_DOT[line.tone] || LINE_DOT.idle;
  return (
    <div className={`flow-bar${compact ? ' compact' : ''}`} role="region" aria-label={t('flow.bar.region')}>
      <button type="button" className="flow-bar-btn" aria-expanded={open} title={t(open ? 'flow.bar.titleOpen' : 'flow.bar.titleClosed', { aria: line.aria })} aria-label={t(open ? 'flow.bar.ariaOpen' : 'flow.bar.ariaClosed', { aria: line.aria })} onClick={onToggle}>
        <span className="flow-bar-n">{line.n}</span>
        <b className="flow-bar-label">{line.label}</b>
        {dot.spin ? <i className="spin sm accent" aria-hidden="true" /> : <Dot tone={dot.tone} />}
        <span className="flow-bar-text">{line.text}</span>
        {line.countText && <span className="flow-bar-count">{line.countText}</span>}
        {line.checks > 0 && <span className="chip accent flow-bar-checks">{t('flow.line.checkAria', { n: line.checks })}</span>}
        <span className="flow-bar-chev" aria-hidden="true"><Icon.Right size={14} /></span>
      </button>
      {line.cta2 && onCta && <BusyButton type="button" className="btn sm text flow-bar-cta2" onClick={() => onCta(line.cta2.kind, line.cta2)}>{line.cta2.label}</BusyButton>}
      {line.cta && onCta && <BusyButton type="button" className="btn sm flow-bar-cta" onClick={() => onCta(line.cta.kind, line.cta)}>{line.cta.label}</BusyButton>}
    </div>
  );
}

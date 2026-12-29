import React, { createContext, useContext } from 'react';
import { Icon } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { SettleNote } from '../lib/pressGuard.js';

// 승인 칸이 여러 건일 때 카드 머리 줄 오른쪽에 들어가는 "‹ 1/3 ›"(카드 위에 떠 있지 않고 카드 안에 있음). 다른 기기의 답으로 바뀐 카드면 "다음 요청으로 바뀌었어요"도 여기서 그려요
export const DockPagerCtx = createContext(null);
export function DockPager() {
  const { t } = useT();
  const pager = useContext(DockPagerCtx);
  if (!pager) return null;
  return <><SettleNote />{pager.n > 1 && (
    <span className="ai-dock-pager">
      <button type="button" className="icon-btn" aria-label={t('ai.dock.prev')} title={t('ai.dock.prev')} onClick={() => pager.go(-1)}><Icon.Left size={14} /></button>
      <span aria-live="polite">{t('ai.dock.of', { n: pager.index + 1, total: pager.n })}</span>
      <button type="button" className="icon-btn" aria-label={t('ai.dock.next')} title={t('ai.dock.next')} onClick={() => pager.go(1)}><Icon.Right size={14} /></button>
    </span>
  )}</>;
}

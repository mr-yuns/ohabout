// 위쪽 알림 줄 두 가지(알림 줄 모양 .approval-strip 을 그대로 씀).
// - 끄기·업데이트 대기 줄: ⌘Q 나 업데이트에서 "끝나면 종료·업데이트"를 고른 뒤 기다리는 동안 늘 보이고, 지금 하거나 그만둘 수 있습니다.
// - 업데이트 진행 줄: 사이드바를 숨겼을 때 사이드바 아래쪽 진행 줄 대신 받는 중·설치·다시 시작 카운트다운·실패([다시 시도])를 보입니다.
import React from 'react';
import { Icon } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';

/** wait: 메인이 보낸 { action: 'quit'|'update', text }. onAct('now'|'cancel') */
export function QuitWaitStrip({ wait, onAct }) {
  const { t } = useT();
  if (!wait) return null;
  const now = wait.action === 'update' ? t('misc.strip.updateNow') : t('misc.strip.quitNow');
  return (
    <div className="approval-strip manage-strip quit-wait-strip" role="status">
      <Icon.Info size={16} /><span className="grow">{wait.text}</span>
      <button type="button" className="btn sm" onClick={() => onAct('now')}>{now}</button>
      <button type="button" className="btn sm" onClick={() => onAct('cancel')}>{t('common.cancel')}</button>
    </div>
  );
}

/** line: lib/updateProgress.js updateLine 의 결과. */
export function UpdateStrip({ line, onRetry }) {
  const { t } = useT();
  if (!line) return null;
  return (
    <div className="approval-strip manage-strip update-strip" role={line.failed ? 'alert' : 'status'}>
      {line.failed ? <Icon.Close size={16} /> : <Icon.Up size={16} />}
      <span className="grow">{[line.title, line.detail].filter(Boolean).join(' · ')}</span>
      {line.retry && onRetry && <button type="button" className="btn sm" onClick={onRetry}>{t('common.retry')}</button>}
    </div>
  );
}

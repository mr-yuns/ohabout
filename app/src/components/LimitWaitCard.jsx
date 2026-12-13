// 한도 기다림 카드(설계 agent-visibility 4.6): 입력칸 위 칸(작업판 자리). 사용 한도로 멈춘 대화가 풀리는 시각에 저절로 이어 간다는 것과
// [지금 취소]·[지금 다시 시도], 자리를 비운 사이 풀렸으면 [그만두기]·[이어서 하기], 시각을 모르거나 세 번 넘게 걸리면 [다시 시도].
// 자료는 범위 상태 extra.wait(electron/limitWait.mjs waitView), 글은 lib/aiTasks.js 의 limitWaitText(폰과 같음).
import React, { memo, useEffect, useState } from 'react';
import { BusyButton } from '../ui.jsx';
import { Icon } from '../lib/icons.jsx';
import { useT } from '../lib/i18n.jsx';
import { limitWaitText } from '../lib/aiTasks.js';

/** wait: { state, resetAt, n, kind, platform, sub?, waitingOn? } · onAction(action): 'cancel'|'now'|'accept'|'drop' */
export const LimitWaitCard = memo(function LimitWaitCard({ wait, onAction, onToast }) {
  const { t } = useT();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (wait?.state !== 'scheduled') return undefined;
    setNow(Date.now()); // 다른 상태에서 바뀌어 왔으면 붙어 있던 시각이 오래돼 'N시간 남음'이 틀려요
    const timer = setInterval(() => setNow(Date.now()), 30e3);
    return () => clearInterval(timer);
  }, [wait?.state]);
  if (!wait || wait.state === 'running') return null;
  const text = limitWaitText(wait, now);
  const act = (a) => Promise.resolve(onAction?.(a)).catch((e) => onToast?.(e.message, null, 'error'));
  if (wait.state === 'cancelled') return <p className="ai-limit-line" role="status"><Icon.Clock size={13} />{text.title}</p>;
  return (
    <div className={`ai-limit-card ${wait.state}`} role="status" aria-live="polite">
      <Icon.Clock size={16} className="ai-limit-icon" />
      <div className="ai-limit-body">
        <b className="ai-limit-title">{text.title}</b>
        {text.line && <span className="ai-limit-line2">{text.line}</span>}
        {text.subs && <span className="ai-limit-note">{text.subs}</span>}
      </div>
      <div className="ai-limit-actions">
        {wait.state === 'scheduled' && <><BusyButton className="btn sm" onClick={() => act('cancel')}>{t('ai.limitWait.cancel')}</BusyButton><BusyButton className="btn sm" onClick={() => act('now')}>{t('ai.limitWait.now')}</BusyButton></>}
        {wait.state === 'confirm' && <><BusyButton className="btn sm" onClick={() => act('drop')}>{t('ai.limitWait.confirmDrop')}</BusyButton><BusyButton className="btn sm primary" onClick={() => act('now')}>{t('ai.limitWait.confirmGo')}</BusyButton></>}
        {wait.state === 'offer' && <><BusyButton className="btn sm" onClick={() => act('now')}>{t('ai.limitWait.now')}</BusyButton>{wait.resetAt ? <BusyButton className="btn sm" onClick={() => act('accept')}>{t('ai.limitWait.offerBtn')}</BusyButton> : null}</>}
        {(wait.state === 'unknown' || wait.state === 'repeat') && <BusyButton className="btn sm" onClick={() => act('now')}>{t('ai.limitWait.retry')}</BusyButton>}
      </div>
    </div>
  );
});

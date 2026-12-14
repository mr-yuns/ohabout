// 당겨서 새로고침의 표시(lib/usePullRefresh.js 와 함께 씀). 목록 칸 맨 위, 목록 바로 앞에 둡니다.
// 아래 끝 당기기(edge 'bottom', 대화 칸)는 목록 맨 끝, 마지막 메시지 바로 뒤에 둡니다.
// - 쉴 때는 자리를 차지하지 않습니다(display: none). 당기면 그만큼 자라며 새로고침 아이콘이 당긴 만큼 돌고 짙어져요(글자 없음).
//   놓으면 같은 아이콘이 다 읽을 때까지 돌고(loading.css 의 .spin.icon-spin), 끝나면 짧게 줄어들며 사라져요. 폰 앱과 같은 모양이에요(2026-12-14 소유자 결정).
// - 직접 당겨 새로 읽다 실패하면 한 줄 + [다시 시도](ErrorLine, 같은 새로 읽기)로 알립니다. 다음에 성공하면 지워져요. 보이던 목록은 그대로 둬요.
import React from 'react';
import './pullRefresh.css';
import { useT } from '../lib/i18n.jsx';
import { ErrorLine, Icon } from '../ui.jsx';

export default function PullRefresh({ pull, className = '' }) {
  const { t } = useT();
  const { anchorRef, state, error, edge = 'top', refresh } = pull;
  const fail = error ? <ErrorLine className="pull-refresh-error" text={error} onRetry={refresh ? () => { void refresh(); } : undefined} /> : null;
  return (
    <>
      {edge === 'bottom' && fail}
      <div ref={anchorRef} className={`pull-refresh${edge === 'bottom' ? ' bottom' : ''}${className ? ` ${className}` : ''}`} data-state={state} aria-hidden={state === 'busy' ? undefined : 'true'}>
        <span className="pull-refresh-slot">
          {state === 'idle'
            ? <span className="pull-refresh-icon"><Icon.Refresh size={16} /></span>
            : <i className="spin icon-spin" aria-hidden="true"><Icon.Refresh size={16} /></i>}
        </span>
        {state === 'busy' && <span className="sr-only" role="status">{t('misc.pull.busy')}</span>}
      </div>
      {edge !== 'bottom' && fail}
    </>
  );
}

// 위로 당겨 새로 고침의 표시(lib/usePullRefresh.js 와 함께 씀). 목록 칸 맨 위, 목록 바로 앞에 둡니다.
// - 쉴 때는 자리를 차지하지 않습니다(display: none). 당기면 그만큼 자라며 원이 차오르고 옅은 안내("위로 당겨 새로 고침")가 나타나요.
//   놓으면 같은 자리에서 앱의 하나뿐인 스피너(loading.css 의 .spin.md)로 바뀌어 돌고, 끝나면 짧게 줄어들며 사라져요.
// - 직접 당겨 새로 읽다 실패하면 표시 아래에 한 줄로 알립니다(다음에 당기면 지워짐).
import React from 'react';
import './pullRefresh.css';
import { useT } from '../lib/i18n.jsx';

export default function PullRefresh({ pull, className = '' }) {
  const { t } = useT();
  const { anchorRef, state, error } = pull;
  return (
    <>
      <div ref={anchorRef} className={`pull-refresh${className ? ` ${className}` : ''}`} data-state={state} aria-hidden={state === 'busy' ? undefined : 'true'}>
        <span className="pull-refresh-slot">
          {state === 'idle' ? (
            // 당기는 동안(결정형): .spin.md 와 같은 16px·선 2px 원이 당긴 만큼 차올라요.
            <svg className="pull-refresh-ring" viewBox="0 0 16 16" aria-hidden="true">
              <circle className="pull-refresh-track" cx="8" cy="8" r="7" />
              <circle className="pull-refresh-bar" cx="8" cy="8" r="7" pathLength="100" />
            </svg>
          ) : <i className="spin md" aria-hidden="true" />}
          <span className="pull-refresh-hint">
            <span className="pull-refresh-more">{t('misc.pull.more')}</span>
            <span className="pull-refresh-go">{t('misc.pull.go')}</span>
          </span>
        </span>
        {state === 'busy' && <span className="sr-only" role="status">{t('misc.pull.busy')}</span>}
      </div>
      {error && <p className="pull-refresh-error" role="alert">{error}</p>}
    </>
  );
}

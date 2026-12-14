// 위로 당겨 새로 고침의 표시(lib/usePullRefresh.js 와 함께 씀). 목록 칸 맨 위, 목록 바로 앞에 둡니다.
// - 쉴 때는 자리를 차지하지 않습니다(display: none). 당기면 그만큼 자라며 새로고침 아이콘이 당긴 만큼 돌고 짙어져요(글자 없음).
//   놓으면 같은 아이콘이 다 읽을 때까지 돌고(loading.css 의 .spin.icon-spin), 끝나면 짧게 줄어들며 사라져요. 폰 앱과 같은 모양이에요(2026-12-14 소유자 결정).
// - 직접 당겨 새로 읽다 실패하면 표시 아래에 한 줄로 알립니다(다음에 당기면 지워짐).
import React from 'react';
import './pullRefresh.css';
import { useT } from '../lib/i18n.jsx';
import { Icon } from '../ui.jsx';

export default function PullRefresh({ pull, className = '' }) {
  const { t } = useT();
  const { anchorRef, state, error } = pull;
  return (
    <>
      <div ref={anchorRef} className={`pull-refresh${className ? ` ${className}` : ''}`} data-state={state} aria-hidden={state === 'busy' ? undefined : 'true'}>
        <span className="pull-refresh-slot">
          {state === 'idle'
            ? <span className="pull-refresh-icon"><Icon.Refresh size={16} /></span>
            : <i className="spin icon-spin" aria-hidden="true"><Icon.Refresh size={16} /></i>}
        </span>
        {state === 'busy' && <span className="sr-only" role="status">{t('misc.pull.busy')}</span>}
      </div>
      {error && <p className="pull-refresh-error" role="alert">{error}</p>}
    </>
  );
}

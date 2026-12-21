// 당겨서 새로고침의 표시(lib/usePullRefresh.js 와 함께 씀). 목록 칸 맨 위, 목록 바로 앞에 둡니다.
// 아래 끝 당기기(edge 'bottom', 대화 칸)는 목록 맨 끝, 마지막 메시지 바로 뒤에 둡니다.
// - 쉴 때는 자리를 차지하지 않습니다(display: none). 당기면 그만큼 자라며 새로고침 아이콘이 당긴 만큼 돌고 짙어져요(글자 없음).
//   놓으면 ↻ 는 바로 접히고, 진행은 통합 검색창 아래 가장자리의 흐르는 막대 하나로 보여요(lib/busyBar.js, 2026-12-21 소유자 결정).
//   위 막대가 없거나 가려지는 곳(따로 띄운 창·모달 창·설정 화면, pull.here)만 예전처럼 같은 아이콘이 다 읽을 때까지 돌고(.spin.icon-spin) 짧게 줄어들며 사라져요.
// - 새로 읽다 실패해도 칸 안에는 줄을 그리지 않아요. 앱 맨 위 안내 띠(AppNotice)가 한 줄 + ↻ 로 알려요(2026-12-15 소유자 결정). 보이던 목록은 그대로 둬요.
import React from 'react';
import './pullRefresh.css';
import { useT } from '../lib/i18n.jsx';
import { Icon } from '../ui.jsx';

export default function PullRefresh({ pull, className = '' }) {
  const { t } = useT();
  const { anchorRef, edge = 'top' } = pull;
  // 막대로 보이는 곳은 놓은 뒤에도 쉴 때와 같아요(자리를 차지하지 않음). 화면 읽기 알림은 막대 쪽(TopBar)이 해요.
  const state = pull.here === false ? 'idle' : pull.state;
  return (
    <div ref={anchorRef} className={`pull-refresh${edge === 'bottom' ? ' bottom' : ''}${className ? ` ${className}` : ''}`} data-state={state} aria-hidden={state === 'busy' ? undefined : 'true'}>
      <span className="pull-refresh-slot">
        {state === 'idle'
          ? <span className="pull-refresh-icon"><Icon.Refresh size={16} /></span>
          : <i className="spin icon-spin" aria-hidden="true"><Icon.Refresh size={16} /></i>}
      </span>
      {state === 'busy' && <span className="sr-only" role="status">{t('misc.pull.busy')}</span>}
    </div>
  );
}

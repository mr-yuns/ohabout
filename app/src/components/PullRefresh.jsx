// 당겨서 새로고침의 표시(lib/usePullRefresh.js 와 함께 씀). 목록 칸 맨 위, 목록 바로 앞에 둡니다.
// 대화 칸(edge 'bottom')은 당기는 동작이 없고, 표시를 마지막 메시지 바로 뒤에 둡니다(⌘R·안내 띠의 [다시 시도]가 그 칸을 찾는 자리이고, 따로 띄운 창에서는 진행도 여기 보여요).
// - 쉴 때는 자리를 차지하지 않습니다(display: none). 당기면 목록이 부드럽게 내려오고 그 틈에서 새로고침 아이콘이 당긴 만큼 돌며 짙어져요(글자 없음, lib/pullView.js).
//   다 당기면 그 자리에 머문 채 같은 아이콘이 다 읽을 때까지 돌고(.spin.icon-spin), 끝나면 부드럽게 접혀요. 이때 통합 검색창 막대는 켜지 않아요(2026-12-28 소유자 결정).
//   당기지 않고 읽을 때(⌘R·F5·띠의 [다시 시도])는 통합 검색창 막대 하나로 보이고(lib/busyBar.js), 막대가 없거나 가려지는 곳(따로 띄운 창·모달 창·설정 화면, pull.here)만 이 아이콘이 돌아요.
// - 새로 읽다 실패해도 칸 안에는 줄을 그리지 않아요. 짧은 알림 줄로만 알려요(2026-12-15 소유자 결정). 보이던 목록은 그대로 둬요.
import React from 'react';
import './pullRefresh.css';
import { useT } from '../lib/i18n.jsx';
import { Icon } from '../ui.jsx';

export default function PullRefresh({ pull, className = '' }) {
  const { t } = useT();
  const { anchorRef, edge = 'top' } = pull;
  // 막대로 보이는 읽기는 쉴 때와 같아요(자리를 차지하지 않음). 화면 읽기 알림은 막대 쪽(TopBar)이 해요.
  const state = pull.here === false ? 'idle' : pull.state;
  return (
    <div ref={anchorRef} className={`pull-refresh${edge === 'bottom' ? ' bottom' : ''}${className ? ` ${className}` : ''}`} data-state={state} aria-hidden={state === 'busy' ? undefined : 'true'}>
      <span className="pull-refresh-slot">
        {/* 당긴 만큼 돈 아이콘(--turn)을 그대로 둔 채 바깥만 돌려요: 다 당긴 순간 아이콘이 처음 각도로 튀지 않게 */}
        <i className={state === 'idle' ? 'pull-refresh-still' : 'spin icon-spin'} aria-hidden="true"><span className="pull-refresh-icon"><Icon.Refresh size={16} /></span></i>
      </span>
      {state === 'busy' && <span className="sr-only" role="status">{t('misc.pull.busy')}</span>}
    </div>
  );
}

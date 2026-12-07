import React, { useEffect, useState } from 'react';
import { Icon } from '../ui.jsx';
import AgentIcon from './AgentIcon.jsx';
import { LOCAL_AGENTS } from '../lib/agentCatalog.js';
import { useT } from '../lib/i18n.jsx';

// 목록 맨 아래의 에이전트 연결 카드: 이 Mac 에 연결한 에이전트 수(설정 › 에이전트 연결과 같은 확인 결과, window.room.checkAi).
// 대화 화면의 목록(Sidebar.jsx)과 에이전트 화면의 목록(Home.jsx 의 SessionList)이 이 부품 하나를 함께 써서 같은 글·같은 상태·같은 동작으로 보입니다.
// 다른 화면이 다시 확인하면(ohabout-ai-check) 따라 바뀝니다. 누르면 설정 › 에이전트 연결을 엽니다.
// 아이콘은 연결한 것 가운데 정해 둔 순서(LOCAL_AGENTS)로 넷까지예요(시안 ag.home 의 4개 겹침)(특정 플랫폼을 고정해 보이지 않음).
// 확인 결과는 모듈에 남겨 두 목록이 함께 써요: 막대로 목록을 바꿔 새 카드가 그려질 때 '연결 확인 전' 모양이 잠깐 비치지 않게(같은 부분은 제자리).
let lastCheck = null;
export default function AgentFoot({ onOpen }) {
  const { t } = useT();
  const [check, setCheckState] = useState(lastCheck);
  useEffect(() => {
    let alive = true;
    const setCheck = (c) => { lastCheck = c; if (alive) setCheckState(c); };
    window.room.checkAi?.(false).then((c) => setCheck(c || {})).catch(() => { if (!lastCheck) setCheck({}); });
    const on = (e) => setCheck(e.detail || {});
    window.addEventListener('ohabout-ai-check', on);
    return () => { alive = false; window.removeEventListener('ohabout-ai-check', on); };
  }, []);
  if (!onOpen) return null;
  const on = check ? LOCAL_AGENTS.filter((a) => check[a.id]?.connected) : [];
  return (
    <button type="button" className="side-foot" onClick={onOpen} aria-label={check ? t('agent.foot.ariaOn', { n: on.length }) : t('agent.foot.ariaOpen')}>
      {on.length > 0 && <span className="side-foot-icons" aria-hidden="true">{on.slice(0, 4).map((a) => <AgentIcon key={a.id} icon={a.icon} label={a.label} size={18} tile />)}</span>}
      {!on.length && <span className="side-foot-icon" aria-hidden="true"><Icon.Plug size={16} /></span>}
      <span className="side-foot-text"><b>{!check ? t('agent.foot.connect') : on.length ? t('agent.foot.connected', { n: on.length }) : t('agent.foot.none')}</b><small>{on.length ? t('agent.foot.runsHere') : t('agent.foot.pressToConnect')}</small></span>
      {on.length > 0 && <i className="side-foot-live" aria-hidden="true" />}
    </button>
  );
}

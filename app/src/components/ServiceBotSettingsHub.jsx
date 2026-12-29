import React, { useCallback, useEffect, useState } from 'react';
import ServiceBotSettings, { ServiceBotLog } from './ServiceBotSettings.jsx';
import ServiceBotTriggers from './ServiceBotTriggers.jsx';
import SvcConnList from './SvcConnList.jsx';
import { ServiceBotMemory } from './ServiceBotMemory.jsx';
import { SETTINGS_SECTIONS, tabTarget } from '../lib/serviceBots.js';
import { useT } from '../lib/i18n.jsx';
import PullRefresh from './PullRefresh.jsx';

// 봇 자세히의 설정 화면: 왼쪽 작은 목록(봇 정보·연결·자동 실행·성격과 기억·기록)에서 고른 것 하나만 오른쪽에 보여요. 칸이 좁으면 목록이 위 가로 줄이 돼요.
// 한 번 연 묶음은 숨겨 두기만 해서, 고치던 글이 다른 묶음에 다녀와도 남아요(고치던 것이 있으면 이름 옆에 점).
// 다른 곳에서 onTab('triggers', { draft })·알림의 { tab: 'memory' } 로 부르면 view 의 section(또는 예전 탭 이름)으로 바로 그 묶음을 열어요.

export default function ServiceBotSettingsHub({ bot, svc, view, onTab, now, common, pull = null, onRetryRun = null }) {
  const { t } = useT();
  const want = tabTarget(view?.tab || 'settings', view?.section).section || 'general';
  const [on, setOn] = useState(want);
  const [opened, setOpened] = useState([want]);
  const [dirty, setDirty] = useState({});
  const [top, setTop] = useState(0); // 이미 보고 있는 묶음을 다시 누르면 그 묶음의 처음(목록)으로
  const go = (id) => { setOn(id); setOpened((list) => (list.includes(id) ? list : [...list, id])); };
  useEffect(() => { go(want); }, [want, view?.jump, bot.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const autoDirty = useCallback((v) => setDirty((d) => (d.triggers === v ? d : { ...d, triggers: v })), []);
  const memDirty = useCallback((v) => setDirty((d) => (!!d.memory === v ? d : { ...d, memory: v })), []);
  const pane = { ...common, bot, onTab, view };
  return (
    <div className="svc-sethub">
      <nav className="svc-secnav" aria-label={t('bots.section.nav')}>
        {SETTINGS_SECTIONS.map((s) => (
          <button key={s.id} type="button" className={`svc-secnav-b${on === s.id ? ' on' : ''}`} aria-current={on === s.id ? 'true' : undefined} data-section={s.id} onClick={() => (on === s.id ? setTop((x) => x + 1) : go(s.id))}>
            <span>{s.label}</span>
            {dirty[s.id] && on !== s.id && <i className="svc-dot acc" role="img" aria-label={t('bots.section.unsaved')} />}
            {s.id === 'memory' && bot.memoryReview && <i className="svc-dot warn" role="img" aria-label={t('nav.rail.needsReview')} />}
          </button>
        ))}
      </nav>
      {SETTINGS_SECTIONS.filter((s) => opened.includes(s.id)).map((s) => (
        <section key={s.id} hidden={on !== s.id} className={`svc-sethub-sec svc-sec-${s.id}`} id={`svc-${bot.id}-sec-${s.id}`} aria-label={s.label}>
          {pull && on === s.id && <PullRefresh pull={pull} />}
          {s.id !== 'triggers' && <h2 className="svc-sethub-h">{s.label}</h2>}
          {s.id === 'general' && <ServiceBotSettings {...pane} />}
          {s.id === 'connections' && <SvcConnList {...pane} top={top} />}
          {s.id === 'triggers' && <ServiceBotTriggers {...pane} top={top} onDirty={autoDirty} onRetryRun={onRetryRun} now={now} />}
          {s.id === 'memory' && <ServiceBotMemory {...pane} onDirty={memDirty} now={now} />}
          {s.id === 'log' && <ServiceBotLog {...pane} />}
        </section>
      ))}
    </div>
  );
}

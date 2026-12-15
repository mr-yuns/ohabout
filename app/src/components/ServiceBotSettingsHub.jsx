import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import ServiceBotSettings from './ServiceBotSettings.jsx';
import ServiceBotTriggers from './ServiceBotTriggers.jsx';
import { ServiceBotConnections, ServiceBotMemory } from './ServiceBotTabs.jsx';
import { SETTINGS_SECTIONS, tabTarget } from '../lib/serviceBots.js';
import { plainTriggers } from '../../core/serviceBotAuto.mjs';
import { useT } from '../lib/i18n.jsx';
import PullRefresh from './PullRefresh.jsx';

// 봇 자세히의 설정 화면 하나(2026-12-13 개편): 예전 탭 넷(연결·트리거·기억·설정)을 한 화면의 묶음으로 두고, 위의 묶음 줄로 옮겨 다녀요.
// 묶음 줄을 누르면 그 묶음으로 스크롤하고, 스크롤하면 보고 있는 묶음이 묶음 줄에 켜져요.
// 다른 곳에서 onTab('triggers', { draft })·알림의 { tab: 'memory' } 로 부르면 view 의 section(또는 예전 탭 이름)으로 바로 그 묶음을 열어요.

export default function ServiceBotSettingsHub({ bot, svc, view, onTab, now, common, pull = null }) {
  const { t } = useT();
  const want = tabTarget(view?.tab || 'settings', view?.section).section || 'general';
  const [on, setOn] = useState(want);
  const scroller = useRef(null);
  const refs = useRef({});
  const jumping = useRef(0);
  const pinned = useRef(null); // { id, until }: 막 연 묶음. 위 묶음이 늦게 불러와 길어져도 잠깐은 그 묶음을 위에 붙들어요
  const go = (id, smooth = true) => {
    const el = refs.current[id];
    const box = scroller.current;
    if (!el || !box) return;
    setOn(id);
    jumping.current = Date.now();
    box.scrollTo({ top: id === SETTINGS_SECTIONS[0].id ? 0 : el.offsetTop, behavior: smooth ? 'smooth' : 'auto' });
  };
  // 처음 열 때와 다른 곳에서 묶음을 정해 부를 때(view.jump 가 바뀜) 그 묶음으로
  useLayoutEffect(() => { go(want, false); pinned.current = want === SETTINGS_SECTIONS[0].id ? null : { id: want, until: Date.now() + 2500 }; }, [want, view?.jump]); // eslint-disable-line react-hooks/exhaustive-deps
  const body = useRef(null);
  useEffect(() => {
    if (typeof ResizeObserver !== 'function' || !body.current) return undefined;
    const ro = new ResizeObserver(() => { const p = pinned.current; if (p && Date.now() < p.until) go(p.id, false); });
    ro.observe(body.current);
    return () => ro.disconnect();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const letGo = () => { pinned.current = null; };
  // 스크롤하면 위쪽에 걸친 묶음을 켜요(누른 뒤 부드럽게 움직이는 동안은 누른 묶음 그대로)
  const onScroll = () => {
    if (Date.now() - jumping.current < 600) return;
    const box = scroller.current;
    if (!box) return;
    const top = box.scrollTop + 24;
    let cur = SETTINGS_SECTIONS[0].id;
    for (const s of SETTINGS_SECTIONS) { const el = refs.current[s.id]; if (el && el.offsetTop <= top) cur = s.id; }
    if (box.scrollTop + box.clientHeight >= box.scrollHeight - 2) cur = SETTINGS_SECTIONS[SETTINGS_SECTIONS.length - 1].id;
    setOn((x) => (x === cur ? x : cur));
  };
  useEffect(() => { setOn(want); }, [bot.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const trig = plainTriggers(svc.triggers[bot.id]).length;
  const pane = { ...common, bot, onTab, view };
  return (
    <div className="svc-sethub">
      <nav className="svc-secnav" aria-label={t('bots.section.nav')}>
        {SETTINGS_SECTIONS.map((s) => (
          <button key={s.id} type="button" className={`svc-secnav-b${on === s.id ? ' on' : ''}`} aria-current={on === s.id ? 'true' : undefined} data-section={s.id} onClick={() => { letGo(); go(s.id); }}>
            {s.label}
            {s.id === 'triggers' && trig > 0 && <span className="svc-tab-n">{trig}</span>}
            {s.id === 'memory' && bot.memoryReview && <i className="svc-dot warn" role="img" aria-label={t('nav.rail.needsReview')} />}
          </button>
        ))}
      </nav>
      <div className="svc-sethub-scroll" ref={scroller} onScroll={onScroll} onWheel={letGo} onPointerDown={letGo} onKeyDown={letGo}>
        {pull && <PullRefresh pull={pull} />}
        <div className="svc-sethub-body" ref={body}>
        {SETTINGS_SECTIONS.map((s) => (
          <section key={s.id} className={`svc-sethub-sec svc-sec-${s.id}`} id={`svc-${bot.id}-sec-${s.id}`} aria-label={s.label} ref={(el) => { refs.current[s.id] = el; }}>
            {/* 첫 묶음은 바로 위 묶음 줄과 같은 이름이라 제목을 다시 달지 않아요(r3 D6) */}
            {s.id !== 'general' && <h2 className="svc-sethub-h">{s.label}</h2>}
            {s.id === 'general' && <ServiceBotSettings {...pane} />}
            {s.id === 'connections' && <ServiceBotConnections {...pane} />}
            {s.id === 'triggers' && <ServiceBotTriggers {...pane} now={now} />}
            {s.id === 'memory' && <ServiceBotMemory {...pane} now={now} />}
          </section>
        ))}
        </div>
      </div>
    </div>
  );
}

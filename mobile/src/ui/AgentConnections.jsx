// 설정 › 에이전트(폰): 기본값(기본 플랫폼, 계정에 한 값) + 보기 방식(이 폰에 한 값) + 연결(보기만, 내 Mac에서 연결한 에이전트와 그 상태. 연결하기·끊기는 Mac에서 해요)
// + 에이전트 전송 동의(자세한 화면으로). Mac 설정 › 에이전트와 같은 묶음·같은 차례예요(기본값·연결·전송 동의). 기본 플랫폼은 예전에 설정 › 봇에 있었어요(PH-028).
import React, { useEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { useReread } from '@app/lib/useReread.js';
import { aiCheckLabel } from '@app/lib/format.js';
import { Header, NavRow, NotLoadedRow, Section, SlideGroup, Spinner, usePull } from './parts.jsx';
import { haptic } from './haptics.js';
import { VIEW_MODES } from '@app/lib/aiKeys.js';
import { setAiView, useAiView } from '@app/lib/aiView.js';
import { MacWaitNotice } from './MacWaitNotice.jsx';
import { readMacOnce } from './macRead.js';
import { useMacs } from './AiParts.jsx';
import { aiName, isAgentId } from './aiState.js';
import { PlatformIcon } from '@app/components/AgentIcon.jsx';
import { AGENT_PLATFORMS } from '../../../app/electron/agentPlatforms.mjs';
import { DefaultPlatformSection } from './Me.jsx';
import { macWhy } from './macWhy.js';

/** 내 Mac에서 연결한 에이전트 줄(Mac 설정 › 에이전트 연결과 같은 이름·만든 곳). 상태는 손볼 것이 있을 때만 보여요(DP-106) */
export function agentConnRows(ais) {
  return (Array.isArray(ais) ? ais : []).filter((a) => isAgentId(a?.id) && a.connected !== false).map((a) => {
    const p = AGENT_PLATFORMS.find((x) => x.id === a.id);
    const st = aiCheckLabel({ connected: true, available: a.available, login: a.login }, aiName(a.id));
    return { id: a.id, name: aiName(a.id), sub: p?.maker || '', tone: st.tone, label: st.text };
  });
}
// pullRef: 화면을 당길 때 부를 다시 읽기(읽지 못하면 던짐, 보이던 줄은 그대로). Mac 이 꺼져 있으면 할 일이 없어 그냥 끝나요.
export function AgentConnections({ room, pullRef = null, title = '' }) {
  const { t } = useT();
  const remote = room.remote;
  const { mac, off, gen } = useMacs(remote);
  const sid = mac?.sid || '';
  const [rows, setRows] = useState(null);
  const [failed, setFailed] = useState(false);
  const again = useReread(); // 다시 시도·앱이 앞으로 돌아올 때 목록을 다시 받아요
  useEffect(() => { setRows(null); setFailed(false); }, [sid, off, gen]);
  useEffect(() => {
    if (!sid || off) { again.done(); return undefined; }
    let live = true;
    readMacOnce(remote, 'info', () => remote.info()).then((v) => { if (live) { setRows(agentConnRows(v?.ais)); setFailed(false); } }, () => { if (live) setFailed(true); }).finally(() => { if (live) again.done(); });
    return () => { live = false; };
  }, [remote, sid, off, gen, again]);
  if (pullRef) {
    pullRef.current = async () => {
      if (!sid || off) return;
      try { const v = await readMacOnce(remote, 'info', () => remote.info()); setRows(agentConnRows(v?.ais)); setFailed(false); } catch (e) { setFailed(true); throw e; }
    };
  }
  useEffect(() => {
    const front = () => { void again.reread(); };
    room.on?.('foreground', front);
    return () => room.off?.('foreground', front);
  }, [room, again.reread]);
  // 설정 공통 묶음(카드 한 장, 좌우 --gut, 화면 제목이 곧 이름이라 머리글 없음). 빈 상태·불러오는 중·실패도 카드 안 한 줄로 같은 모양이에요(점검 PX-005·PX-013).
  return (
    <>
      <Section className="agent-conn-sec" title={title || undefined}>
        {rows?.map((r) => (
          <div key={r.id} className="agent-conn-row" data-agent={r.id}>
            {/* 플랫폼은 어디서나 아이콘과 함께(D12) */}
            <PlatformIcon id={r.id} label={r.name} size={22} />
            <span className="agent-conn-text"><b>{r.name}</b>{r.sub ? <small>{r.sub}</small> : null}</span>
            {r.tone === 'ok' ? null : <span className="chip warn">{r.label}</span>}
          </div>
        ))}
        {sid && !off && failed ? <NotLoadedRow later={!!rows} onRetry={again.reread} /> : null}
        {sid && !off && !rows && !failed ? <p className="agent-conn-loading"><Spinner small /> {t('common.loading')}</p> : null}
        {rows && !rows.length ? <p className="section-empty">{t('mobile.svc.agentsNone')}</p> : null}
        {!sid || off ? <p className="section-empty">{t(macWhy(remote))}</p> : null}
      </Section>
      {sid && !off && !rows && !failed ? <MacWaitNotice mac={mac} /> : null}
    </>
  );
}

export function AgentConnectionsPage({ room, user = null, shared = null, toast = () => {}, onBack, onConsent = null }) {
  const { t } = useT();
  const agents = useRef(null);
  const platform = useRef(null);
  // 당겨서 새로고침: 기본 플랫폼과 내 Mac 의 에이전트 연결을 다시 읽어요. 실패는 연결 묶음의 한 줄로.
  const pull = usePull(() => Promise.all([platform.current?.(), agents.current?.()]));
  return (
    <div className="screen">
      <Header title={t('settings.nav.ai')} onBack={onBack} />
      <div className="scroll grouped agent-conn-page" {...pull.bind}>
        {pull.indicator}
        {room ? <DefaultPlatformSection room={room} user={user} shared={shared} toast={toast} pullRef={platform} /> : null}
        <AiViewSection />
        {room?.remote ? <AgentConnections room={room} pullRef={agents} title={t('settings.agents.connections')} /> : null}
        {onConsent ? <Section><NavRow icon="Shield" tone="mono" title={t('composer.consent.heading')} onClick={onConsent} /></Section> : null}
      </div>
    </div>
  );
}

// 보기 방식: 에이전트 탭·채널 작업 공간에서 끝난 작업을 보이는 방식(간단히·보통·자세히), 이 폰 하나에 한 값(Mac 설정 › 에이전트 › 보기 방식과 같은 말)
export function AiViewSection() {
  const { t } = useT();
  const aiView = useAiView();
  return (
    <Section className="seg-section" title={t('ai.view.title')}>
      <div className="text-size-pick">
        <SlideGroup variant="seat" className="seg seg-n" role="radiogroup" aria-label={t('ai.view.title')} style={{ gridTemplateColumns: `repeat(${VIEW_MODES.length}, minmax(0, 1fr))` }}>
          {VIEW_MODES.map((m) => (
            <button key={m} type="button" role="radio" aria-checked={aiView === m} className={aiView === m ? 'on' : ''}
              onClick={() => { if (aiView !== m) { haptic('select'); setAiView(m); } }}><span>{t(`ai.view.${m}`)}</span></button>
          ))}
        </SlideGroup>
      </div>
    </Section>
  );
}

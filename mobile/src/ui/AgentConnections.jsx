// 설정 › 에이전트 연결(폰, 보기만): 내 Mac에서 연결한 에이전트와 그 상태. 연결하기·끊기는 Mac에서 해요.
import React, { useEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { aiCheckLabel } from '@app/lib/format.js';
import { Header, Section, Spinner, usePull, useScreenFail } from './parts.jsx';
import { MacWaitNotice } from './MacWaitNotice.jsx';
import { readMacOnce } from './macRead.js';
import { useMacs } from './AiParts.jsx';
import { aiName, isAgentId } from './aiState.js';
import { PlatformIcon } from '@app/components/AgentIcon.jsx';
import { AGENT_PLATFORMS } from '../../../app/electron/agentPlatforms.mjs';

/** 내 Mac에서 연결한 에이전트 줄(Mac 설정 › 에이전트 연결과 같은 이름·만든 곳·상태 알약) */
export function agentConnRows(ais) {
  return (Array.isArray(ais) ? ais : []).filter((a) => isAgentId(a?.id) && a.connected !== false).map((a) => {
    const p = AGENT_PLATFORMS.find((x) => x.id === a.id);
    const st = aiCheckLabel({ connected: true, available: a.available, login: a.login }, aiName(a.id));
    return { id: a.id, name: aiName(a.id), sub: p ? [p.cmd, p.maker].filter(Boolean).join(' · ') : '', tone: st.tone, label: st.text };
  });
}
// pullRef: 화면을 당길 때 부를 다시 읽기(읽지 못하면 던짐, 보이던 줄은 그대로). Mac 이 꺼져 있으면 할 일이 없어 그냥 끝나요.
export function AgentConnections({ room, pullRef = null }) {
  const { t } = useT();
  const remote = room.remote;
  const { mac, off, gen } = useMacs(remote);
  const sid = mac?.sid || '';
  const [rows, setRows] = useState(null);
  const [failed, setFailed] = useState(false);
  const [again, setAgain] = useState(0); // 다시 시도·앱이 앞으로 돌아올 때 올라가 목록을 다시 받아요
  useEffect(() => { setRows(null); setFailed(false); }, [sid, off, gen]);
  useEffect(() => {
    setFailed(false);
    if (!sid || off) return undefined;
    let live = true;
    readMacOnce(remote, 'info', () => remote.info()).then((v) => { if (live) { setRows(agentConnRows(v?.ais)); setFailed(false); } }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [remote, sid, off, gen, again]);
  useScreenFail(failed ? t('mobile.svc.agentsFailed') : '', () => setAgain((n) => n + 1)); // 내 Mac 에이전트를 못 읽음: 앱 맨 위 안내 띠
  if (pullRef) {
    pullRef.current = async () => {
      if (!sid || off) return;
      try { const v = await readMacOnce(remote, 'info', () => remote.info()); setRows(agentConnRows(v?.ais)); setFailed(false); } catch (e) { setFailed(true); throw e; }
    };
  }
  useEffect(() => {
    const front = () => setAgain((n) => n + 1);
    room.on?.('foreground', front);
    return () => room.off?.('foreground', front);
  }, [room]);
  // 설정 공통 묶음(카드 한 장, 좌우 --gut, 화면 제목이 곧 이름이라 머리글 없음). 빈 상태·불러오는 중·실패도 카드 안 한 줄로 같은 모양이에요(점검 PX-005·PX-013).
  return (
    <>
      <Section className="agent-conn-sec">
        {rows?.map((r) => (
          <div key={r.id} className="agent-conn-row" data-agent={r.id}>
            {/* 플랫폼은 어디서나 아이콘과 함께(D12) */}
            <PlatformIcon id={r.id} label={r.name} size={22} />
            <span className="agent-conn-text"><b>{r.name}</b>{r.sub ? <small>{r.sub}</small> : null}</span>
            <span className={`chip ${r.tone === 'ok' ? 'ok' : 'warn'}`}>{r.label}</span>
          </div>
        ))}
        {sid && !off && !rows && !failed ? <p className="agent-conn-loading"><Spinner small /> {t('common.loading')}</p> : null}
        {rows && !rows.length ? <p className="section-empty">{t('mobile.svc.agentsNone')}</p> : null}
        {!sid || off ? <p className="section-empty">{t('mobile.svc.agentsNoMac')}</p> : null}
      </Section>
      {sid && !off && !rows && !failed ? <MacWaitNotice mac={mac} /> : null}
    </>
  );
}

export function AgentConnectionsPage({ room, onBack }) {
  const { t } = useT();
  const agents = useRef(null);
  // 당겨서 새로고침: 내 Mac 의 에이전트 연결을 다시 읽어요. 실패는 앱 맨 위 안내 띠로.
  const pull = usePull(() => agents.current?.());
  return (
    <div className="screen">
      <Header title={t('settings.nav.ai')} onBack={onBack} />
      <div className="scroll grouped agent-conn-page" {...pull.bind}>
        {pull.indicator}
        <AgentConnections room={room} pullRef={agents} />
      </div>
    </div>
  );
}

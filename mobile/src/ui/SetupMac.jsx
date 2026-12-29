// 설정 › Mac 연결(흐름 2.9): 내 Mac 상태 줄과 "Mac 연결 방법 ›". 연결 방법 화면에서 Mac 앱이 무엇인지, 어떻게 연결하는지, Mac 없이도 되는 것을 알려요.
// 따로 짝 맞추기는 없어요: 같은 계정으로 Mac 앱에 로그인해 두면 서버가 알려 주는 Mac 이 room.remote.macs 로 들어와요(AiParts.jsx useMacs).
// 내 Mac 목록(켜짐·꺼짐, 지금 보낼 Mac)을 보여 주고, 여러 대면 눌러서 보낼 Mac 을 골라요.
import React from 'react';
import { PUBLIC_SITE_ORIGIN } from '@core/brand.mjs';
import { useT } from '@app/lib/i18n.jsx';
import { Choice, Header, Icon, NavRow, Section, haptic } from './parts.jsx';
import { useMacs } from './AiParts.jsx';
import './setupMac.css';

/** 설정 첫 화면의 줄 값: 켜진 Mac 이름 · 꺼짐 · 연결 안 됨 */
// connLost: 폰이 서버와 끊긴 동안에는 Mac 이 꺼졌는지 알 수 없어요('Mac 꺼짐' 이라고 하지 않음, U-093)
export function MacRowValue({ remote, connLost = false }) {
  const { t } = useT();
  if (connLost) return <span>{t('mobile.mac.unknown')}</span>;
  if (!remote) return <span>{t('mobile.mac.notLinked')}</span>;
  return <MacValue remote={remote} />;
}
function MacValue({ remote }) {
  const { t } = useT();
  const { macs, mac, off } = useMacs(remote);
  if (off) return <span className="nav-warn">{t('mobile.aiParts.phoneOff')}</span>;
  if (mac) return <span className="mac-val"><i className="mac-dot on" aria-hidden="true" /><span className="mac-name">{mac.device || t('mobile.aiParts.myMac')}</span></span>;
  return <span>{macs.length ? t('mobile.aiParts.macOffShort') : t('mobile.mac.notLinked')}</span>;
}

// 켜짐·꺼짐. 폰이 청한 일을 모르는 옛 Mac 이면 '업데이트 필요'(옛 Mac 이라는 말은 여기 한 자리에만, D-24)
const macTone = (m, remote) => (!m.online || remote.phoneOff?.has(m.sid) ? '' : remote.outdated?.has(m.sid) ? ' warn' : ' on');

// 설정 › Mac 연결: 내 Mac 상태 줄(여러 대면 보낼 Mac 고르기) + "Mac 연결 방법 ›" 한 줄. 단계·설치 안내·Mac 없이 되는 것은 그 안 화면에.
function MacList({ remote, onHow }) {
  const { t } = useT();
  const { macs, off } = useMacs(remote);
  // 켜져 있어도 폰 사용을 꺼 둔 Mac 은 그렇게 말해요(PA7-15)
  const state = (m) => t(!m.online ? 'chat.fmt.aiOffline' : remote.phoneOff?.has(m.sid) ? 'mobile.aiParts.phoneOff' : macTone(m, remote) === ' warn' ? 'mobile.mac.updateState' : 'chat.fmt.aiOnline');
  return (
    <>
      {off ? (
        <div className="mac-guide-warn" role="status"><Icon.Info size={18} /><span><b>{t('mobile.aiParts.offTitle')}</b>{t('mobile.aiParts.macSetting')}</span></div>
      ) : null}
      <Section title={macs.length ? t('mobile.mac.mine') : undefined}>
        {macs.length > 1 ? (
          <>
            <Choice name="mac" checked={!remote.picked} onChange={() => { haptic('select'); remote.pickMac(null); }} label={t('account.profile.auto')} hint={t('mobile.aiParts.autoHint')} />
            {macs.map((m) => (
              <Choice key={m.sid} name="mac" checked={remote.picked === m.sid} onChange={() => { haptic('select'); remote.pickMac(m.sid); }}
                label={m.device || 'Mac'} hint={state(m)} />
            ))}
          </>
        ) : macs.length ? macs.map((m) => (
          <NavRow key={m.sid} static chevron={false} icon="Laptop" tone="mono" title={m.device || 'Mac'}
            value={<span className={`mac-state${macTone(m, remote)}`}><i className={`mac-dot${macTone(m, remote)}`} aria-hidden="true" />{state(m)}</span>} />
        )) : <NavRow static chevron={false} icon="Laptop" tone="mono" title={t('mobile.mac.mine')} value={t('mobile.mac.notLinked')} />}
      </Section>
      <Section>
        <NavRow icon="Question" tone="mono" title={t('mobile.mac.howTitle')} onClick={onHow} />
      </Section>
    </>
  );
}

export default function MacGuidePage({ room, onBack, onHow }) {
  const { t } = useT();
  const remote = room?.remote || null;
  return (
    <div className="screen">
      <Header title={t('mobile.mac.title')} onBack={onBack} />
      <div className="scroll grouped mac-guide">
        <MacList remote={remote || NO_REMOTE_REMOTE} onHow={onHow} />
      </div>
    </div>
  );
}

// 설정 › Mac 연결 › Mac 연결 방법: 앱이 하는 일 한 줄 · 4단계 · 설치 안내 · Mac 없이 되는 것과 Mac이 켜져 있어야 하는 것
export function MacHowPage({ user, onBack }) {
  const { t } = useT();
  return (
    <div className="screen">
      <Header title={t('mobile.mac.howTitle')} onBack={onBack} />
      <div className="scroll grouped mac-guide">
        <div className="mac-guide-hero"><p>{t('mobile.mac.lead')}</p></div>
        <Section>
          <ol className="mac-steps">
            <li><span className="n" aria-hidden="true">1</span><span className="tx"><b>{t('mobile.mac.step1')}</b></span></li>
            <li><span className="n" aria-hidden="true">2</span><span className="tx"><b>{t('mobile.mac.step2')}</b><small>{user?.email || ''}</small></span></li>
            <li><span className="n" aria-hidden="true">3</span><span className="tx"><b>{t('mobile.mac.step3')}</b></span></li>
            <li><span className="n" aria-hidden="true">4</span><span className="tx"><b>{t('mobile.mac.step4')}</b><small>{t('mobile.mac.step4Sub', { place: `${t('settings.nav.rules')} › ${t('settings.rules.remote')}` })}</small></span></li>
          </ol>
          <NavRow icon="Download" tone="mono" title={t('mobile.mac.install')} chevron={false} value={<Icon.Out size={16} className="nav-out" />} onClick={() => window.room.openExternal(`${PUBLIC_SITE_ORIGIN}/install`)} />
        </Section>
        <Section title={t('mobile.mac.withoutTitle')}>
          <ul className="mac-can">
            <li><Icon.Check size={16} /><span>{t('mobile.mac.without1')}</span></li>
            <li><Icon.Check size={16} /><span>{t('mobile.mac.without2')}</span></li>
            <li><Icon.Check size={16} /><span>{t('mobile.mac.without3')}</span></li>
          </ul>
        </Section>
        <Section title={t('mobile.mac.needTitle')}>
          <ul className="mac-can need">
            <li><Icon.Laptop size={16} /><span>{t('mobile.mac.need1')}</span></li>
            <li><Icon.Laptop size={16} /><span>{t('mobile.mac.need2')}</span></li>
            <li><Icon.Laptop size={16} /><span>{t('mobile.mac.need3')}</span></li>
            <li><Icon.Laptop size={16} /><span>{t('mobile.mac.need4')}</span></li>
          </ul>
        </Section>
      </div>
    </div>
  );
}

// 다리(room.remote)가 없는 옛 서버: 목록 없이 연결 방법만(useMacs 가 듣는 on/off 만 있는 빈 다리)
const NO_REMOTE_REMOTE = { macs: [], mac: null, picked: null, macGen: 0, on() {}, off() {}, pickMac() {} };

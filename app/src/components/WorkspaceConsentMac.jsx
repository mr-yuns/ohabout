import React, { useState } from 'react';
import { Icon, Select, SlideGroup, Toggle } from '../ui.jsx';
import { providerName } from '../lib/botConsent.js';
import { agentIconOf } from '../lib/agentCatalog.js';
import { consentGroups } from './WorkspaceConsent.jsx';
import { useT } from '../lib/i18n.jsx';
import AgentIcon from './AgentIcon.jsx';

function Section({ title, footer, children }) {
  return <section className="set-permissions">
    {title && <h3>{title}</h3>}
    {children && <div className="set-rows boxed">{children}</div>}
    {footer && <p className="set-row-desc">{footer}</p>}
  </section>;
}

function Choice({ label, value, options, disabled, onChange, placeholder }) {
  return <div className="set-row">
    <div className="set-title"><b>{label}</b></div>
    <Select size="sm" className="set-select" aria-label={label} value={value} options={options}
      disabled={disabled} onChange={onChange} placeholder={placeholder} scratch />
  </div>;
}

function Switch({ label, hint, icon, checked, disabled, onChange, actions, nested }) {
  return <div className="set-row">
    <div className={nested ? 'set-title-wrap set-purpose' : 'set-title-wrap'}>
      <div className="set-title">{icon}<b>{label}</b></div>
      {hint && <p className="set-row-desc">{hint}</p>}
    </div>
    <span className="set-ctl">{actions}<Toggle label={label} checked={checked} disabled={disabled} onChange={onChange} /></span>
  </div>;
}

const Note = ({ children }) => <div className="set-row"><p className="set-row-desc">{children}</p></div>;

// 설정 › 에이전트에 보내는 자료: 플랫폼 하나를 고르고(위 한 줄), 용도 줄들은 워크스페이스 전체 값, 다르게 둔 채널만 아래에.
// 채널 줄 오른쪽은 실제 값("내 봇·게임만")이고, 누르면 그 채널의 용도 줄들이 펼쳐져요.
function Uses({ uses, disabled }) {
  return uses.map((u) => <div className="consent-use" key={u.scope}><span>{u.label}</span>{u.note && <span className="consent-note">{u.note}</span>}<Toggle label={u.label} checked={u.checked} disabled={disabled} onChange={u.change} /></div>);
}
// failed(바꾸지 못했어요)는 바꾼 스위치 묶음 아래의 늘 비워 두는 칸(.consent-slot)에 나와요: 나타나고 사라져도 스위치가 움직이지 않아야 같은 자리를 다시 눌러도 다른 자료가 허용되지 않아요.
function Board({ disabled, failed, failedAt = null, space, spaceName, ids, picked, onPick, whole, reach, differs, others, dms = null, mine = null }) {
  const { t } = useT();
  const [rest, setRest] = useState({}); // 펼친 묶음: 채널 all · 다이렉트 메시지 dm
  const [open, setOpen] = useState(null);
  const to = providerName(picked).split(' · ')[1] || '';
  // 바꾼 채널이 펼쳐져 있을 때만 그 채널에 두고, 접었거나 그 묶음을 접었으면 위 묶음 아래 칸에: 까닭이 늘 보이고, 스스로 확인하는 일(FailRow)도 이어져요
  const groups = consentGroups(t, { differs, others, dms });
  const inRoom = failedAt !== null && open === failedAt && groups.some((g) => [...g.differs, ...(rest[g.id] ? g.others : [])].some((r) => r.key === open));
  const row = (r) => <React.Fragment key={r.key}>
    <button type="button" className="consent-room" aria-expanded={open === r.key} onClick={() => setOpen(open === r.key ? null : r.key)}>
      {!r.dm && <span className="consent-hash" aria-hidden="true">#</span>}<b>{r.title}</b><span className={r.differs ? 'val differs' : 'val'}>{r.value}</span><Icon.Chevron size={14} open={open === r.key} />
    </button>
    {open === r.key && <div className="consent-uses">
      <Uses uses={r.uses} disabled={disabled} />
      <div className="consent-end">{r.differs && r.reset && <button type="button" className="link-btn" disabled={disabled} onClick={r.reset}>{t('composer.permissions.sameAsAll')}</button>}{failedAt === r.key && failed}</div>
    </div>}
  </React.Fragment>;
  return <>
    <div className="consent-bar">
      {space ? <Select size="sm" aria-label={t('composer.permissions.space')} value={space.value} options={space.options} disabled={disabled} onChange={space.onChange} scratch /> : <b>{spaceName}</b>}
    </div>
    <SlideGroup className="consent-tabs" role="radiogroup" aria-label={t('composer.permissions.provider')}>
      {ids.map((id) => <button key={id} type="button" role="radio" aria-checked={picked === id} className={`consent-tab${picked === id ? ' on' : ''}`} disabled={disabled} onClick={() => onPick(id)}>
        <AgentIcon icon={agentIconOf(id)} label="" size={16} /><span>{providerName(id).split(' · ')[0]}</span>
      </button>)}
    </SlideGroup>
    <div className="consent-group consent-whole">
      <h4>{t('composer.permissions.allChannels')}<span>{[to ? t('composer.permissions.to', { name: to }) : '', reach].filter(Boolean).join(' · ')}</span></h4>
      <div className="consent-lines"><Uses uses={whole} disabled={disabled} /></div>
      <div className="consent-slot">{inRoom ? null : failed}</div>
    </div>
    {groups.map((g) => <React.Fragment key={g.id}>
      {g.differs.length > 0 && <div className="consent-group">
        <h4>{g.title}</h4>
        <div className="consent-lines">{g.differs.map(row)}</div>
      </div>}
      {g.others.length > 0 && <div className="consent-group">
        <button type="button" className="consent-rest" aria-expanded={!!rest[g.id]} onClick={() => setRest({ ...rest, [g.id]: !rest[g.id] })}><Icon.Chevron size={14} open={!!rest[g.id]} />{g.more}</button>
        {rest[g.id] && <div className="consent-lines">{g.others.map(row)}</div>}
      </div>}
    </React.Fragment>)}
    {mine}
    <p className="set-row-desc">{t('composer.permissions.summary')}</p>
  </>;
}

export const workspaceConsentUi = { Section, Select: Choice, Switch, Note, Board };

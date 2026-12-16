import React from 'react';
import { BusyButton, Icon, PickBox, Select, Toggle } from '../ui.jsx';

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

function Switch({ label, hint, checked, disabled, onChange, actions, nested }) {
  return <div className="set-row">
    <div className={nested ? 'set-title-wrap set-purpose' : 'set-title-wrap'}>
      <div className="set-title"><b>{label}</b></div>
      {hint && <p className="set-row-desc">{hint}</p>}
    </div>
    <span className="set-ctl">{actions}<Toggle label={label} checked={checked} disabled={disabled} onChange={onChange} /></span>
  </div>;
}

function Button({ children, disabled, onClick, expanded, label, compact, icon }) {
  const chevron = expanded !== undefined && <Icon.Chevron size={14} open={expanded} />;
  if (compact) return <BusyButton className="btn sm" disabled={disabled} aria-expanded={expanded} aria-label={label}
    onClick={onClick}>{children}{chevron}</BusyButton>; // 펼침 꺾쇠는 플랫폼 줄(set-row-btn)처럼 글 뒤에
  return <div className="set-row">
    <button type="button" className="set-row-btn" aria-expanded={expanded} aria-label={label} onClick={onClick} disabled={disabled}>
      {icon}<span className="grow">{children}</span>{chevron}
    </button>
  </div>;
}

function Check({ label, checked, disabled, onChange, icon }) {
  return <div className="set-row">
    <button type="button" className="set-row-btn" role="checkbox" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}>
      {icon}<span className="grow">{label}</span><PickBox state={checked} />
    </button>
  </div>;
}

export const workspaceConsentUi = { Section, Select: Choice, Switch, Button, Check };

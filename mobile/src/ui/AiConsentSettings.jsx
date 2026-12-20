import React, { useEffect, useId, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { botGrant, exactGrant, gameGrant, hasGrant, providerName, readGrants, separateGrants } from '@app/lib/botConsent.js';
import WorkspaceConsent, { ProviderPicker, grantedIds } from '@app/components/WorkspaceConsent.jsx';
import { CHAT_PLATFORM_IDS } from '../../../app/electron/agentPlatforms.mjs';
import { connectedInInfo } from '@core/platformPick.mjs';
import './aiConsentSettings.css';
import { Busy, Choice, ConfirmSheet, Icon, NavRow, NotLoadedRow, Section, Sheet, Spinner, Switch, haptic } from './parts.jsx';

function Select({ label, value, options, disabled, onChange }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const name = useId();
  return <>
    <NavRow title={label} value={options.find((o) => o.value === value)?.label || t('mobile.aiPermissions.choose')}
      disabled={disabled || !options.length} onClick={() => setOpen(true)} />
    <Sheet open={open} title={label} onClose={() => setOpen(false)}>
      <div role="radiogroup" aria-label={label}>
        {options.map((o) => <Choice key={o.value} name={name} checked={value === o.value} label={o.label}
          onChange={() => { setOpen(false); onChange(o.value); }} />)}
      </div>
    </Sheet>
  </>;
}

// 채널 줄의 컨트롤은 스위치 하나예요(그 채널의 모든 용도를 켜고 끔). 줄은 다른 화면으로 가지 않으니 꺾쇠를 달지 않고,
// '용도별 설정'·'접기'는 Mac 설정과 같이 스위치 옆 글자 단추로 둬요(용도별 스위치와 '모두 허용'은 줄 아래에 펼쳐져요).
function PermissionButton({ children, disabled, onClick, expanded, label, compact, icon }) {
  if (compact) {
    return <button type="button" className="link-btn" aria-label={label} aria-expanded={expanded} disabled={disabled}
      onClick={() => { haptic('tap'); onClick(); }}>{children}</button>;
  }
  return <button type="button" className="nav-row" aria-label={label} aria-expanded={expanded}
    disabled={disabled} onClick={() => { haptic('tap'); onClick(); }}>
    {icon ? <span className="nav-lead" aria-hidden="true">{icon}</span> : null}<span className="nav-text"><span className="nav-title">{children}</span></span>
    {expanded !== undefined && <Icon.Chevron open={expanded} size={16} className="nav-chev" />}
  </button>;
}

export const workspaceConsentUi = {
  Section, Select, Button: PermissionButton, Switch,
  Check: ({ label, checked, disabled, onChange, icon }) =>
    <Choice label={label} lead={icon} checked={checked} disabled={disabled} multiple onChange={() => onChange(!checked)} />,
};

// A confirmation can stay open across logout. Never follow it with a request on another account.
export async function updatePermissions(session, userId, epoch, action = 'load', grant) {
  function check() {
    if (session.epoch !== epoch || session.user?.id !== userId) throw new Error('session_changed');
  }
  check();
  let change;
  if (action === 'allow') {
    if (await session.requestAiConsent([grant]) !== true) return null;
    check();
  } else if (action === 'revoke') change = { ...grant, allowed: false };
  else if (action === 'batch') change = { changes: grant };
  else if (action === 'clear') change = { clear: true };
  const rows = await readGrants(session.api.bind(session), change);
  check();
  if ((action === 'clear' && rows.length) || (action === 'allow' && !hasGrant(rows, grant)) || (action === 'revoke' && exactGrant(rows, grant))) throw new Error('consent_changed');
  if (action === 'batch' && grant.some((g) => hasGrant(rows, g) !== g.allowed)) throw new Error('consent_changed');
  return rows;
}

/** Mac 에 연결한 대화형 플랫폼 id 목록. Mac 이 없거나 닿지 않으면 undefined(부르는 쪽이 허용이 저장된 것만 보여요).
 *  remote.info 는 this 를 쓰는 메서드라 remote 에 붙여 불러요(떼어 부르면 늘 실패해 Mac 이 켜져 있어도 0개로 보였어요, PH-013). */
export async function connectedPlatformIds(remote) {
  if (typeof remote?.info !== 'function') return undefined;
  try {
    const v = await remote.info();
    return Array.isArray(v?.ais) ? CHAT_PLATFORM_IDS.filter(connectedInInfo(v.ais)) : undefined;
  } catch { return undefined; }
}

export default function AiConsentSettings({ session, user, rooms = [], spaces = [], spaceId, roomId: channelId, workspaceOnly = false, onSaving }) {
  const { t } = useT();
  const [rows, setRows] = useState(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [scope, setScope] = useState('context');
  const [providers, setProviders] = useState([]);
  const [pending, setPending] = useState(null);
  const [roomId, setRoomId] = useState('');
  const epoch = session.epoch;
  const userId = user.id;
  useEffect(() => {
    let live = true;
    updatePermissions(session, userId, epoch).then((result) => { if (live) setRows(result); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [session, userId, epoch]);
  // 고를 수 있는 플랫폼은 Mac 에 연결한 것만(2026-12-18 소유자 결정, Mac 설정과 같음). Mac 이 꺼졌거나 닿지 않으면 허용이 저장된 것만(undefined → grantedIds).
  const [ids, setIds] = useState(null);
  useEffect(() => {
    let live = true;
    connectedPlatformIds(session.remote).then((v) => { if (live) setIds(v); });
    return () => { live = false; };
  }, [session, epoch]);

  async function run(action, grant) {
    setBusy(true);
    onSaving?.(true);
    try {
      const next = await updatePermissions(session, userId, epoch, action, grant);
      if (next) setRows(next);
      setFailed(false);
    } catch (err) {
      setFailed(true);
      if (action === 'batch') {
        try { setRows(await updatePermissions(session, userId, epoch)); } catch { setRows(null); }
        throw err;
      }
    } finally { setBusy(false); setConfirm(false); setPending(null); onSaving?.(false); }
  }

  const titles = new Map(rooms.map((r) => [r.id, r.title]));
  const label = (id) => [titles.get(id), '#' + id].filter(Boolean).join(' ');
  const extras = rows ? separateGrants(rows, rooms, spaces) : [];
  const joined = rooms.filter((r) => r.joined && !r.archived);
  const hasDm = joined.some((r) => r.dm);
  const mode = hasDm ? scope : 'context';
  const options = joined.filter((r) => mode === 'context' || r.dm);
  const selected = options.some((r) => r.id === roomId) ? providers.map((provider) =>
    mode === 'game' ? gameGrant(provider, roomId) : botGrant(provider, 'context', roomId)) : [];
  const missing = selected.filter((g) => g && !hasGrant(rows, g));
  const granted = selected.length > 0 && missing.length === 0;
  const allow = () => {
    if (missing.length === 1) return run('allow', missing[0]);
    if (missing.length > 1) setPending(missing);
  };
  const status = failed ? <NotLoadedRow text={t('composer.consent.failed')} onRetry={() => run('load')} />
    : !rows || ids === null ? <p className="section-empty"><Spinner small /> {t('common.loading')}</p> : null;
  if (status) return workspaceOnly ? status : <Section title={user.email || user.name}>{status}</Section>;
  const workspace = <WorkspaceConsent ui={workspaceConsentUi} rooms={rooms} spaces={spaces} grants={rows} onChange={(changes) => run('batch', changes)}
    roomId={channelId} spaceId={spaceId} busy={busy} ids={ids ?? grantedIds(rows)} unknownNote={ids === undefined ? t('mobile.aiPermissions.macUnknown') : ''} />;
  if (workspaceOnly) return <div className="permission-inline">{workspace}</div>;
  return <>
    {workspace}
    <Section title={user.email || user.name} footer={t('composer.consent.note')}>
      {!rows.length ? <p className="section-empty">{t('composer.consent.empty')}</p>
        : <>
          {extras.map((g) => {
            const scope = t('composer.consent.scope.' + g.scope);
            const target = g.spaceId ? t('composer.consent.spaceName', { name: '#' + g.spaceId }) : g.roomId && label(g.roomId);
            const details = [providerName(g.provider), target].filter(Boolean).join(' · ');
            return <div key={JSON.stringify([g.provider, g.roomId, g.spaceId, g.scope])} className="nav-row info-row">
              <span className="nav-text"><span className="nav-title">{scope}</span><span className="nav-sub">{details}</span></span>
              <Busy className="btn sm" disabled={busy} aria-label={[t('composer.consent.revoke'), scope, details].join(' · ')} onClick={() => run('revoke', g)}>{t('composer.consent.revoke')}</Busy>
            </div>;
          })}
          <NavRow title={t('mobile.aiPermissions.revokeAll')} danger disabled={busy} onClick={() => setConfirm(true)} />
        </>}
    </Section>
    {/* 위 묶음(이메일 제목)과 나뉘게 제목을 둬요(Mac 설정 › 에이전트와 같은 말) */}
    <Section title={t('composer.consent.othersTitle')} footer={t(mode === 'game' ? 'mobile.aiConsent.game' : 'composer.consent.contextDesc')}>
      {!options.length ? <p className="section-empty">{t('mobile.aiPermissions.noChannels')}</p> : <>
        {hasDm ? <Select label={t('mobile.aiPermissions.scope')} value={mode} disabled={busy}
          options={[{ value: 'context', label: t('composer.consent.scope.context') }, { value: 'game', label: t('mobile.aiPermissions.dmGame') }]}
          onChange={(v) => { setScope(v); setRoomId(''); }} /> : <NavRow static title={t('composer.consent.scope.context')} />}
        <Select label={t('composer.consent.channel')} value={roomId} disabled={busy}
          options={options.map((r) => ({ value: r.id, label: label(r.id) }))} onChange={setRoomId} />
      </>}
    </Section>
    {/* 플랫폼 고르기와 [허용]은 채널을 고른 뒤에 보여요(Mac 과 같음). 위 동의 묶음과 같은 플랫폼 묶음이 한 화면에 두 번 보이지 않게요. */}
    {!!options.length && !!roomId && <>
      <ProviderPicker hideDisclosure ui={workspaceConsentUi} ids={ids ?? grantedIds(rows)} selected={providers} onChange={setProviders} disabled={busy} />
      <div className="page-actions">
        <Busy className="btn primary wide lg" disabled={busy || !missing.length} onClick={allow}>
          {granted ? t('mobile.aiPermissions.granted') : t('composer.consent.allow')}
        </Busy>
      </div>
    </>}
    {pending && <ConfirmSheet open onClose={() => setPending(null)} title={t('composer.consent.scope.' + pending[0].scope)}
      confirm={t('composer.consent.allow')} danger={false} disabled={busy}
      onConfirm={() => run('batch', pending.map((g) => ({ ...g, allowed: true })))}>
      <p className="sheet-note">{label(pending[0].roomId)}</p>
      <p className="sheet-note">{pending.map((g) => providerName(g.provider)).join(', ')}</p>
      <p className="sheet-note">{t('mobile.aiConsent.' + pending[0].scope)}</p>
      <p className="sheet-note">{t('mobile.aiConsent.future')}</p>
    </ConfirmSheet>}
    <ConfirmSheet open={confirm} onClose={() => setConfirm(false)} title={t('mobile.aiPermissions.confirm')} note={t('composer.consent.note')}
      confirm={t('mobile.aiPermissions.revokeAll')} disabled={busy} onConfirm={() => run('clear')} />
  </>;
}

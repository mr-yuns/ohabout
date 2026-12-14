import React, { useEffect, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { botGrant, hasGrant, providerName, readGrants } from '@app/lib/botConsent.js';
import { CHAT_PLATFORM_IDS } from '../../../app/electron/agentPlatforms.mjs';
import { Busy, ConfirmSheet, Field, NavRow, Section, Spinner } from './parts.jsx';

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
  else if (action === 'clear') change = { clear: true };
  const rows = await readGrants(session.api.bind(session), change);
  check();
  if ((action === 'clear' && rows.length) || (grant && hasGrant(rows, grant) !== (action === 'allow'))) throw new Error('consent_changed');
  return rows;
}

export default function AiConsentSettings({ session, user, rooms = [] }) {
  const { t } = useT();
  const [rows, setRows] = useState(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [provider, setProvider] = useState('');
  const [roomId, setRoomId] = useState('');
  const epoch = session.epoch;
  const userId = user.id;
  useEffect(() => {
    let live = true;
    updatePermissions(session, userId, epoch).then((result) => { if (live) setRows(result); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [session, userId, epoch]);

  async function run(action, grant) {
    setBusy(true);
    try {
      const next = await updatePermissions(session, userId, epoch, action, grant);
      if (next) setRows(next);
      setFailed(false);
    } catch { setFailed(true); }
    finally { setBusy(false); setConfirm(false); }
  }

  const titles = new Map(rooms.map((r) => [r.id, r.title]));
  const label = (id) => [titles.get(id), '#' + id].filter(Boolean).join(' ');
  const options = rooms.filter((r) => r.joined && !r.archived);
  const grant = provider && options.some((r) => r.id === Number(roomId)) && botGrant(provider, 'context', Number(roomId));
  const granted = grant && hasGrant(rows, grant);
  return <>
    <Section title={user.email || user.name} footer={t('composer.consent.note')}>
      {failed ? <p className="section-empty" role="alert">{t('composer.consent.failed')} <Busy className="link-btn" disabled={busy} onClick={() => run('load')}>{t('common.retry')}</Busy></p>
        : !rows ? <p className="section-empty"><Spinner small /> {t('common.loading')}</p>
        : !rows.length ? <p className="section-empty">{t('composer.consent.empty')}</p>
        : <>
          {rows.map((g) => {
            const scope = t('composer.consent.scope.' + g.scope);
            const details = [providerName(g.provider), g.roomId && label(g.roomId)].filter(Boolean).join(' · ');
            return <div key={JSON.stringify([g.provider, g.roomId, g.scope])} className="nav-row info-row">
              <span className="nav-text"><span className="nav-title">{scope}</span><span className="nav-sub">{details}</span></span>
              <Busy className="btn sm" disabled={busy} aria-label={[t('composer.consent.revoke'), scope, details].join(' · ')} onClick={() => run('revoke', g)}>{t('composer.consent.revoke')}</Busy>
            </div>;
          })}
          <NavRow title={t('mobile.aiPermissions.revokeAll')} danger disabled={busy} onClick={() => setConfirm(true)} />
        </>}
    </Section>
    {rows && !failed && <Section title={t('composer.consent.scope.context')} footer={t('composer.consent.contextDesc')}>
      {!options.length ? <p className="section-empty">{t('mobile.aiPermissions.noChannels')}</p> :
        <div className="form-card">
          <Field label={t('composer.consent.channel')}>
            <select value={roomId} disabled={busy} onChange={(e) => setRoomId(e.target.value)}>
              <option value="">{t('mobile.aiPermissions.choose')}</option>
              {options.map((r) => <option key={r.id} value={r.id}>{label(r.id)}</option>)}
            </select>
          </Field>
          <Field label={t('composer.consent.provider')}>
            <select value={provider} disabled={busy} onChange={(e) => setProvider(e.target.value)}>
              <option value="">{t('mobile.aiPermissions.choose')}</option>
              {CHAT_PLATFORM_IDS.map((id) => <option key={id} value={id}>{providerName(id)}</option>)}
            </select>
          </Field>
          <Busy className="btn primary wide" disabled={busy || !grant || granted} onClick={() => run('allow', grant)}>
            {granted ? t('mobile.aiPermissions.granted') : t('composer.consent.allow')}
          </Busy>
        </div>}
    </Section>}
    <ConfirmSheet open={confirm} onClose={() => setConfirm(false)} title={t('mobile.aiPermissions.confirm')} note={t('composer.consent.note')}
      confirm={t('mobile.aiPermissions.revokeAll')} disabled={busy} onConfirm={() => run('clear')} />
  </>;
}

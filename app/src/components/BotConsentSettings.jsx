import React, { useEffect, useState } from 'react';
import { Confirm, ErrorLine, LoadingText, Select } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { CHAT_PLATFORM_IDS } from '../../electron/agentPlatforms.mjs';
import { botGrant, providerName, hasGrant, readGrants } from '../lib/botConsent.js';

export default function BotConsentSettings({ rooms }) {
  const { t } = useT();
  const [grants, setGrants] = useState(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [roomId, setRoomId] = useState(null);
  const [provider, setProvider] = useState('');
  const [ask, setAsk] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    readGrants(window.room.api).then((rows) => { if (live) setGrants(rows); }, () => { if (live) setError(true); });
    return () => { live = false; };
  }, [attempt]);

  const save = async (grant, allowed) => {
    setBusy(true);
    setError(false);
    try {
      const rows = await readGrants(window.room.api, { ...grant, allowed });
      setGrants(rows);
      if (hasGrant(rows, grant) !== allowed) setError(true);
    } catch { setError(true); }
    finally { setBusy(false); setAsk(null); }
  };
  const titles = new Map(rooms.map((r) => [r.id, r.title]));
  const roomLabel = (id) => [titles.get(id), '#' + id].filter(Boolean).join(' ');
  const options = rooms.filter((r) => r.joined !== false && !r.archived).map((r) => ({ value: r.id, label: roomLabel(r.id) }));
  const choice = provider && options.some((o) => o.value === roomId) && botGrant(provider, 'context', roomId);
  return <>
    <h3>{t('composer.consent.heading')}</h3>
    <p className="set-row-desc set-gdesc">{t('composer.consent.note')}</p>
    {error && <ErrorLine text={t('composer.consent.failed')} onRetry={() => { setError(false); setGrants(null); setAttempt(attempt + 1); }} />}
    {!grants && !error && <LoadingText />}
    {grants && <div className="set-rows">
      {grants.map((g) => (
        <div key={JSON.stringify([g.provider, g.roomId, g.scope])} className="set-row">
          <div className="set-title-wrap">
            <div className="set-title"><b>{providerName(g.provider)} · {t('composer.consent.scope.' + g.scope)}</b></div>
            {g.roomId && <p className="set-row-desc">{roomLabel(g.roomId)}</p>}
          </div>
          <button type="button" className="btn sm" disabled={busy} onClick={() => save(g, false)}>{t('composer.consent.revoke')}</button>
        </div>
      ))}
      {!grants.length && <div className="set-row">{t('composer.consent.empty')}</div>}
      {!!options.length && <div className="set-row stack">
        <div className="set-title-wrap">
          <div className="set-title"><b>{t('composer.consent.scope.context')}</b></div>
          <p className="set-row-desc">{t('composer.consent.contextDesc')}</p>
        </div>
        <Select size="sm" className="set-select" disabled={busy} aria-label={t('composer.consent.channel')} placeholder={t('composer.consent.channel')} options={options} value={roomId} onChange={setRoomId} />
        <Select size="sm" className="set-select" disabled={busy} aria-label={t('composer.consent.provider')} placeholder={t('composer.consent.provider')}
          options={CHAT_PLATFORM_IDS.map((value) => ({ value, label: providerName(value) }))} value={provider} onChange={setProvider} />
        <button type="button" className="btn sm" disabled={busy || !choice || hasGrant(grants, choice)} onClick={() => setAsk(choice)}>{t('composer.consent.allow')}</button>
      </div>}
    </div>}
    {ask && <Confirm title={t('composer.consent.contextAsk', { provider: providerName(ask.provider), room: roomLabel(ask.roomId) })}
      confirmLabel={t('composer.consent.allow')} onClose={() => setAsk(null)} onConfirm={() => save(ask, true)} />}
  </>;
}

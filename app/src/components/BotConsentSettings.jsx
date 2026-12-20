import React, { useContext, useEffect, useState } from 'react';
import { BusyButton, ErrorLine, LoadingText, Modal } from '../ui.jsx';
import { ConsentRooms, spaceLabel } from './BotConsent.jsx';
import { workspaceConsentUi } from './WorkspaceConsentMac.jsx';
import WorkspaceConsent, { ProviderPicker, grantedIds } from './WorkspaceConsent.jsx';
import { useScreenFail } from '../lib/appNotice.js';
import { useT } from '../lib/i18n.jsx';
import { splitConfirmTitle } from '../lib/confirmText.js';
import { separateGrants, botGrant, providerName, hasGrant, readGrants } from '../lib/botConsent.js';
import { aiChoices } from '../lib/format.js';
import { agentIconOf } from '../lib/agentCatalog.js';
import AgentIcon from './AgentIcon.jsx';

// The same account permissions are available during setup, in settings and from a channel.
export function WorkspaceConsentButton({ room }) {
  const { t } = useT();
  const { rooms } = useContext(ConsentRooms);
  const [open, setOpen] = useState(false);
  const title = t('composer.consent.heading');
  return <>
    <button className="btn sm" type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>{title}</button>
    {open && <Modal title={title} desc={room?.title || t('composer.consent.note')} dirty={false} onClose={() => setOpen(false)}>
      <BotConsentSettings rooms={rooms} workspaceOnly room={room} />
    </Modal>}
  </>;
}

// heading=false: 부르는 쪽이 이미 묶음 제목을 그린 자리(설정 › 에이전트 연결). 제목을 두 번 그리지 않아요(소유자 31).
export default function BotConsentSettings({ rooms, room, workspaceOnly = false, heading = true }) {
  const { t } = useT();
  const { spaces, spaceId } = useContext(ConsentRooms);
  const channels = room ? [...rooms.filter((r) => r.id !== room.id), { ...room, joined: true }] : rooms;
  const [grants, setGrants] = useState(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [roomId, setRoomId] = useState(null);
  const [scope, setScope] = useState('context');
  const [providers, setProviders] = useState([]);
  const [ask, setAsk] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    readGrants(window.room.api).then((rows) => { if (live) setGrants(rows); }, () => { if (live) setError(true); });
    return () => { live = false; };
  }, [attempt]);
  // 고를 수 있는 플랫폼은 이 Mac 에 연결한 것만(2026-12-18 소유자 결정). 확인을 못 하면 허용이 저장된 것만(undefined → grantedIds).
  const [ids, setIds] = useState(null);
  useEffect(() => {
    let live = true;
    Promise.resolve(window.room.checkAi?.(false)).then((c) => { if (live) setIds(c ? aiChoices(c) : undefined); }, () => { if (live) setIds(undefined); });
    return () => { live = false; };
  }, []);

  // 못 불러왔으면 붉은 줄 + [다시 시도] 대신 앱 맨 위 안내 띠(↻ = 다시 읽기), 여기는 중립 한 줄.
  useScreenFail(error && !grants ? t('composer.consent.failed') : '', () => { setError(false); setAttempt((n) => n + 1); });

  const save = async (changes, batch = true) => {
    setBusy(true);
    setError(false);
    try {
      const rows = await readGrants(window.room.api, batch ? { changes } : changes[0]);
      setGrants(rows);
      if (changes.some((g) => hasGrant(rows, g) !== g.allowed)) setError(true);
    } catch { setError(true); }
    finally { setBusy(false); setAsk(null); }
  };
  const changeOne = ({ provider, scope, roomId, spaceId, version }, allowed) =>
    save([{ provider, scope, ...(spaceId ? { spaceId } : { roomId }), version, allowed }], false);
  const separate = separateGrants(grants || [], rooms, spaces);
  const titles = new Map(rooms.map((r) => [r.id, r.title]));
  const roomLabel = (id) => [titles.get(id), '#' + id].filter(Boolean).join(' ');
  const joined = rooms.filter((r) => r.joined !== false && !r.archived);
  const hasDm = joined.some((r) => r.dm);
  const options = joined.filter((r) => scope !== 'game' || r.dm).map((r) => ({ value: r.id, label: roomLabel(r.id) }));
  const choices = options.some((o) => o.value === roomId)
    ? providers.map((id) => botGrant(id, scope, roomId)).filter((g) => !hasGrant(grants, g)) : [];
  const { Section, Select } = workspaceConsentUi;
  return <>
    {!workspaceOnly && (heading ? <>
      <h3>{t('composer.consent.heading')}</h3>
      <p className="set-row-desc set-gdesc">{t('composer.consent.note')}</p>
    </> : <p className="set-row-desc">{t('composer.consent.note')}</p>)}
    {error && (grants ? <ErrorLine text={t('composer.consent.failed')} onRetry={() => { setError(false); setGrants(null); setAttempt(attempt + 1); }} /> : <p className="hint">{t('misc.notice.notLoaded')}</p>)}
    {(!grants || ids === null) && !error && <LoadingText />}
    {grants && ids !== null && <WorkspaceConsent ui={workspaceConsentUi} rooms={channels} spaces={spaces} roomId={room?.id} spaceId={room?.spaceId ?? spaceId}
      grants={grants} onChange={save} busy={busy} ids={ids ?? grantedIds(grants)} unknownNote={ids === undefined ? t('composer.permissions.agentsUnknown') : ''} />}
    {grants && !workspaceOnly && !!separate.length && <div className="set-rows">
      {separate.map((g) => (
        <div key={JSON.stringify([g.provider, g.roomId, g.spaceId, g.scope])} className="set-row">
          <div className="set-title-wrap">
            <div className="set-title"><AgentIcon icon={agentIconOf(g.provider)} label={providerName(g.provider)} size={18} /><b>{providerName(g.provider)} · {t('composer.consent.scope.' + g.scope)}</b></div>
            {g.spaceId && <p className="set-row-desc">{spaceLabel(t, spaces, g.spaceId)}</p>}
            {g.roomId && <p className="set-row-desc">{roomLabel(g.roomId)}</p>}
          </div>
          <BusyButton className="btn sm" disabled={busy} onClick={() => changeOne(g, false)}>{t('composer.consent.revoke')}</BusyButton>
        </div>
      ))}
    </div>}
    {grants && !workspaceOnly && !!joined.length && <>
      <Section title={hasDm ? t('composer.consent.othersTitle') : t('composer.consent.scope.context')}
        footer={t(scope === 'game' ? 'composer.consent.gameDesc' : 'composer.consent.contextDesc')}>
        {hasDm && <Select label={t('composer.consent.scopeLabel')} disabled={busy} value={scope}
          options={['context', 'game'].map((value) => ({ value, label: t('composer.consent.scope.' + value) }))}
          onChange={(v) => { setScope(v); setRoomId(null); setProviders([]); }} />}
        <Select label={t('composer.consent.channel')} options={options} value={roomId} disabled={busy}
          onChange={(id) => { setRoomId(id); setProviders([]); }} />
      </Section>
      {roomId && <ProviderPicker hideDisclosure key={roomId} ui={workspaceConsentUi} ids={ids ?? grantedIds(grants)} selected={providers} onChange={setProviders} disabled={busy} />}
      {roomId && <div className="set-ctl">
        <BusyButton className="btn sm" disabled={busy || !choices.length} onClick={() => setAsk(choices)}>{t('composer.consent.allow')}</BusyButton>
      </div>}
    </>}
    {ask && <ConfirmProviders choices={ask} room={roomLabel(ask[0].roomId)} onClose={() => setAsk(null)}
      onAllow={() => save(ask.map((g) => ({ ...g, allowed: true })), ask.length > 1)} />}
  </>;
}

function ConfirmProviders({ choices, room, onClose, onAllow }) {
  const { t } = useT();
  const first = choices[0];
  const provider = choices.length === 1 ? providerName(first.provider) : t('composer.permissions.provider');
  const { q, sub } = splitConfirmTitle(t(first.scope === 'game' ? 'composer.consent.gameAsk' : 'composer.consent.contextAsk', { provider, room }));
  return <Modal title={q} desc={sub} onClose={onClose} foot={<>
    <button type="button" autoFocus data-autofocus className="btn text" onClick={onClose}>{t('common.cancel')}</button>
    <BusyButton className="btn primary" onClick={onAllow}>{t('composer.consent.allow')}</BusyButton>
  </>}>
    {choices.length > 1 && <ul className="set-rows boxed">
      {choices.map((g) => <li className="set-row set-row-lead" key={g.provider}><AgentIcon icon={agentIconOf(g.provider)} label={providerName(g.provider)} size={18} />{providerName(g.provider)}</li>)}
    </ul>}
  </Modal>;
}

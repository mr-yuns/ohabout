import React, { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useRowGuard } from '../lib/rowGuard.js';
import { BusyButton, ErrorLine, LoadFail, LoadingText, Modal } from '../ui.jsx';
import { ExitConfirm } from './ExitConfirm.jsx';
import { ConsentFacts, ConsentRooms } from './BotConsent.jsx';
import { consentFacts, consentPlace } from '../lib/consentFacts.js';
import { workspaceConsentUi } from './WorkspaceConsentMac.jsx';
import WorkspaceConsent, { PlatformSwitches, useRestOfRooms, useShownIds } from './WorkspaceConsent.jsx';
import { useRoomPlatforms } from '../lib/roomPlatforms.js';
import { useQuietRetry } from '../lib/appNotice.js';
import { useReread } from '../lib/useReread.js';
import { useT } from '../lib/i18n.jsx';
import { consentNames, separateGrants, botGrant, providerName, grantGone, openWork, readConsents, receiverName, sendsNow } from '../lib/botConsent.js';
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
  const { spaces, spaceId, more } = useContext(ConsentRooms);
  useRestOfRooms(workspaceOnly ? null : more);
  const channels = room ? [...rooms.filter((r) => r.id !== room.id), { ...room, joined: true }] : rooms;
  const [saved, setSaved] = useState(null); // { grants, revoked, together }
  const grants = saved && saved.grants;
  const [error, setError] = useState(null); // 처음 읽지 못함(보일 것이 없음)
  // 바꾸지 못한 곳(at: 'board' 스위치 · 'list' 따로 둔 허용 · 'add' 더 허용). 사람이 다시 누를 때까지 남아요.
  // lost: 답도 실제 값도 받지 못해 바뀌었는지 모르는 바꾸기. 그동안은 옛 값을 흐리게 두고 누르지 못하게 하고, 이어지면 스스로 확인해요.
  const [saveFail, setSaveFail] = useState(null);
  const [busy, setBusy] = useState(false);
  const [roomId, setRoomId] = useState(null);
  const [scope, setScope] = useState('context');
  const [ask, setAsk] = useState(null);
  const [clearing, setClearing] = useState(false); // [모두 철회]를 묻는 중
  const read = useReread();
  useEffect(() => {
    let live = true;
    readConsents(window.room.api).then((now) => { if (live) { setSaved(now); setError(null); } }, (e) => { if (live) setError(e || true); }).finally(() => { if (live) read.done(); });
    return () => { live = false; };
  }, [read.tick]);
  // 고를 수 있는 플랫폼은 이 Mac 에 연결한 것만(2026-12-18 소유자 결정). 아직 확인하지 못했으면 허용이 저장된 것만(useShownIds).
  const [ids, setIds] = useState(null);
  const live = useRef(true);
  const readIds = () => Promise.resolve(window.room.checkAi?.(false)).then((c) => { if (live.current) setIds(c ? aiChoices(c) : undefined); }, () => { if (live.current) setIds(undefined); });
  useEffect(() => { live.current = true; void readIds(); return () => { live.current = false; }; }, []);
  const shownIds = useShownIds(ids, grants);
  useQuietRetry(ids === undefined, readIds); // 확인하지 못한 것은 말하지 않고 조용히 다시 확인해요(D-24)

  // 하나만 철회한 것은 워크스페이스 전체 허용이 남아 있어도 철회된 것
  const applied = (now, { changes, batch, all }) => (all ? !now.grants.length && all.every((g) => !sendsNow(now, g)) : changes.every((g) => (batch || g.allowed ? sendsNow(now, g) === g.allowed : grantGone(now.grants, g))));
  // all: [모두 철회]. 누를 때 켜져 있던 [작업 공간](openWork)
  const save = async (changes, batch = true, at = 'board', all = null) => {
    const lost = { changes, batch, all };
    setBusy(true);
    setSaveFail(null);
    let now = null;
    let refused = false;
    try {
      now = await readConsents(window.room.api, all ? { clear: true } : batch ? { changes } : changes[0]);
    } catch (e) { // 답만 받지 못하고 바뀌어 있을 수 있어 실제 값을 읽어요
      refused = e?.status >= 400 && e.status < 500;
      now = await readConsents(window.room.api).catch(() => null);
    }
    if (now) setSaved(now);
    if (!now || !applied(now, lost)) setSaveFail({ at, lost: now || refused ? null : lost });
    setBusy(false);
    setAsk(null);
    setClearing(false);
  };
  // 바뀌었는지 모르는 채로 뒀던 것을 확인: 바뀌어 있으면 조용히 그 값으로, 아니면 "바꾸지 못했어요"
  const confirmSaved = () => readConsents(window.room.api).then((now) => {
    setSaved(now);
    setSaveFail((was) => (was?.lost ? (applied(now, was.lost) ? null : { at: was.at, lost: null }) : was));
  }, () => {});
  const changeOne = ({ provider, scope, roomId, spaceId, version }, allowed) =>
    save([{ provider, scope, ...(spaceId ? { spaceId } : { roomId }), version, allowed }], false, 'list');
  const separate = separateGrants(grants || [], rooms, spaces, shownIds, saved?.together);
  const open = useMemo(() => (saved ? openWork(saved, rooms, spaces, ids) : []), [saved, rooms, spaces, ids]); // 허용이 하나도 없어도 켜져 있는 [작업 공간]
  const ready = grants && ids !== null; // 연결을 확인하는 동안에는 "불러오는 중"만: 아래 줄이 먼저 나왔다가 밀리거나 사라지지 않게(폰과 같음)
  const listed = ready && !workspaceOnly && (grants.length > 0 || open.length > 0);
  const guard = useRowGuard(grants && separate.map((g) => [g.provider, g.roomId, g.spaceId, g.scope].join(':')).join(' ')); // 이어서 눌러 올라온 다음 허용까지 거두지 않게
  const names = consentNames(t, rooms, spaces);
  const roomLabel = names.room;
  const joined = rooms.filter((r) => r.joined !== false && !r.archived);
  const hasDm = joined.some((r) => r.dm);
  const options = joined.filter((r) => scope !== 'game' || r.dm).map((r) => ({ value: r.id, label: roomLabel(r.id) }));
  const pickedId = options.some((o) => o.value === roomId) ? roomId : null;
  const found = useRoomPlatforms(window.room.api, pickedId, (grants || []).filter((g) => g.scope === scope && (g.roomId === pickedId || g.roomIds?.includes(pickedId))).map((g) => g.provider));
  const { Section, Select } = workspaceConsentUi;
  const failLine = (at) => (saveFail?.at !== at ? null : saveFail.lost ? <ErrorLine stay text={t('composer.consent.unsure')} onRetry={confirmSaved} /> : <ErrorLine text={t('composer.consent.saveFailed')} />);
  const locked = busy || !!saveFail?.lost;
  return <>
    {!workspaceOnly && (heading ? <>
      <h3>{t('composer.consent.heading')}</h3>
      <p className="set-row-desc set-gdesc">{t('composer.consent.note')}</p>
    </> : null)}{/* 제목이 있는 설정 화면은 표 아래 한 덩이 글(WorkspaceConsentMac 의 summary)이 철회까지 말해요 */}
    {/* 읽지 못해 보일 것이 없으면 칸 가운데. 바꾸지 못한 것은 누른 자리 가까이의 글 한 줄이고(failLine), 스위치는 원래 값 그대로예요 */}
    {error && !grants && <LoadFail error={error} onRetry={read.reread} />}
    {!ready && !error && <LoadingText />}
    {ready && <WorkspaceConsent ui={workspaceConsentUi} rooms={channels} spaces={spaces} roomId={room?.id} spaceId={room?.spaceId ?? spaceId}
      grants={grants} revoked={saved.revoked} onChange={save} busy={locked} ids={shownIds} emptyNote={ids === undefined ? t('common.loadFail') : ''} failed={failLine('board')} dms={!workspaceOnly} together={saved.together} />}
    {listed && <div className="set-rows" {...guard}>
      {separate.map((g) => (
        <div key={JSON.stringify([g.provider, g.roomId, g.spaceId, g.scope])} className="set-row">
          <div className="set-title-wrap">
            <div className="set-title"><AgentIcon icon={agentIconOf(g.provider)} label={providerName(g.provider)} size={18} /><b>{providerName(g.provider)} · {t('composer.consent.scope.' + g.scope)}</b></div>
            {g.spaceId && <p className="set-row-desc">{names.space(g.spaceId)}</p>}
            {g.roomId && <p className="set-row-desc">{roomLabel(g.roomId)}</p>}
          </div>
          <BusyButton className="btn sm" disabled={locked} onClick={() => changeOne(g, false)}>{t('composer.consent.revoke')}</BusyButton>
        </div>
      ))}
      <div className="set-row">
        <div className="set-title"><b>{t('composer.consent.allGrants')}</b></div>
        <BusyButton className="btn sm danger-text" disabled={locked} onClick={() => setClearing(true)}>{t('composer.consent.revokeAllOpen')}</BusyButton>
      </div>
    </div>}
    {listed && <div className="consent-slot">{failLine('list')}</div>}
    {ready && !workspaceOnly && !!joined.length && <>
      <Section title={hasDm ? t('composer.consent.othersTitle') : t('composer.consent.scope.context')}
        footer={t(scope === 'game' ? 'composer.consent.gameDesc' : 'composer.consent.contextDesc')}>
        {hasDm && <Select label={t('composer.consent.scopeLabel')} disabled={locked} value={scope}
          options={['context', 'game'].map((value) => ({ value, label: t('composer.consent.scope.' + value) }))}
          onChange={(v) => { setScope(v); setRoomId(null); }} />}
        <Select label={t('composer.consent.channel')} options={options} value={roomId} disabled={locked}
          onChange={setRoomId} />
        {pickedId && <PlatformSwitches ui={workspaceConsentUi} found={found} saved={saved} grantOf={(id) => botGrant(id, scope, pickedId)} disabled={locked}
          onChange={(g, allowed) => (allowed ? setAsk(g) : save([{ ...g, allowed }], true, 'add'))} wait={<LoadingText />} />}
      </Section>
      {failLine('add')}
    </>}
    {ask && <ConfirmProvider grant={ask} room={roomLabel(ask.roomId)} place={consentPlace(rooms.find((r) => r.id === ask.roomId))} onClose={() => setAsk(null)} onAllow={() => save([{ ...ask, allowed: true }], true, 'add')} />}
    {clearing && <ExitConfirm consent title={`${t('composer.consent.revokeAllAsk')} ${t('composer.consent.note')}`} confirmLabel={t('composer.consent.revokeAll')} danger onClose={() => setClearing(false)} onConfirm={() => save([], false, 'list', open)} />}
  </>;
}

function ConfirmProvider({ grant, room, place, onClose, onAllow }) {
  const { t } = useT();
  const provider = receiverName(grant.provider);
  const facts = consentFacts(t, grant.scope, { provider, room, place }); // 물을 때와 같은 나눠 적은 글(DM-113)
  return <Modal title={facts.title} onClose={onClose} foot={<>
    <button type="button" autoFocus data-autofocus className="btn text" onClick={onClose}>{t('common.cancel')}</button>
    <BusyButton className="btn primary" onClick={onAllow}>{t('composer.consent.allow')}</BusyButton>
  </>}>
    <ConsentFacts facts={facts} />
    <p className="hint">{facts.next}</p>
  </Modal>;
}

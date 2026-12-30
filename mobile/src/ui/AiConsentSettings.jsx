import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { allAllowed, allowAllNote, botGrant, consentNames, gameGrant, grantGone, hasGrant, openWork, providerName, readConsents, sendsNow, separateGrants, splitOwn } from '@app/lib/botConsent.js';
import WorkspaceConsent, { PlatformSwitches, consentGroups, useRestOfRooms, useShownIds } from '@app/components/WorkspaceConsent.jsx';
import AgentIcon from '@app/components/AgentIcon.jsx';
import { agentIconOf } from '@app/lib/agentCatalog.js';
import { useQuietRetry } from '@app/lib/appNotice.js';
import { useRowGuard } from '@app/lib/rowGuard.js';
import { CHAT_PLATFORM_IDS } from '../../../app/electron/agentPlatforms.mjs';
import { useRoomPlatforms } from '@app/lib/roomPlatforms.js';
import { connectedInInfo } from '@core/platformPick.mjs';
import './aiConsentSettings.css';
import { Busy, Choice, ConfirmSheet, ErrorLine, Icon, NavRow, NotLoadedRow, Section, Sheet, SlideGroup, Spinner, Switch, haptic } from './parts.jsx';
import { macWhy, useNeverMac } from './macWhy.js';
import { withStops } from '@app/lib/roomExit.js';
import { consentStops, useStops } from './macRead.js';
import { chipScroll, useFadeEdges } from './ChatGroups.jsx';

function Select({ label, value, options, disabled, onChange }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const name = useId();
  return <>
    <NavRow title={label} value={options.find((o) => o.value === value)?.label || t('mobile.aiPermissions.choose')}
      disabled={disabled || !options.length} onClick={() => setOpen(true)} />
    <Sheet open={open} title={label} onClose={() => setOpen(false)}>
      <div role="radiogroup" aria-label={label}>
        {options.map((o) => <Choice key={o.value} name={name} checked={value === o.value} label={o.label} onSame={() => setOpen(false)}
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

// failed(바꾸지 못했어요)는 바꾼 스위치 묶음 아래의 늘 비워 두는 칸(.consent-slot)에 나와요: 나타나고 사라져도 스위치가 움직이지 않아야 같은 자리를 다시 눌러도 다른 자료가 허용되지 않아요. 시트를 닫으면 화면의 칸으로 와요.
// Mac 설정과 같은 값·같은 차례: 플랫폼 하나 → 용도 줄들(워크스페이스 전체) → 다르게 둔 채널 → 나머지. 채널을 누르면 그 채널의 네 줄이 시트로 올라와요.
function Board({ disabled, failed, failedAt = null, space, ids, picked, onPick, whole, reach, differs, others, dms = null, mine = null }) {
  const { t } = useT();
  const [at, setAt] = useState(null);
  const [rest, setRest] = useState({}); // 펼친 묶음: 채널 all · 다이렉트 메시지 dm
  // 플랫폼이 더 있으면 끝을 흐리게, 고른 플랫폼은 늘 보이게(그룹 칩 줄과 같음)
  const [tabs, fade] = useFadeEdges([ids.length]);
  useLayoutEffect(() => {
    const el = tabs.current;
    const on = el?.querySelector('.consent-tab.on');
    const to = on ? chipScroll(el, on) : null;
    if (to !== null) el.scrollTo({ left: to, behavior: 'auto' });
  }, [picked, ids.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const groups = consentGroups(t, { differs, others, dms });
  const all = groups.flatMap((g) => [...g.differs, ...g.others]);
  const nameOf = (r) => (r.dm ? r.title : '# ' + r.title);
  const to = providerName(picked).split(' · ')[1] || '';
  const now = all.find((r) => r.key === at) || null;
  const inRoom = !!now && now.key === failedAt;
  const lines = (uses) => uses.map((u) => <Switch key={u.scope} label={u.label} hint={u.note || undefined} checked={u.checked} disabled={disabled} onChange={u.change} />);
  const row = (r) => <NavRow key={r.key} title={nameOf(r)} value={r.value} disabled={disabled} onClick={() => setAt(r.key)} />;
  return <>
    {space ? <Section><Select label={t('composer.permissions.space')} value={space.value} options={space.options} disabled={disabled} onChange={space.onChange} /></Section> : null}
    <SlideGroup ref={tabs} className={`consent-tabs${fade}`} data-hscroll role="radiogroup" aria-label={t('composer.permissions.provider')}>
      {ids.map((id) => <button key={id} type="button" role="radio" aria-checked={picked === id} className={`consent-tab${picked === id ? ' on' : ''}`} disabled={disabled} onClick={() => { haptic('select'); onPick(id); }}>
        <AgentIcon icon={agentIconOf(id)} label="" size={18} /><span>{providerName(id).split(' · ')[0]}</span>
      </button>)}
    </SlideGroup>
    <Section title={t('composer.permissions.allChannels')} footer={[to ? t('composer.permissions.to', { name: to }) : '', reach].filter(Boolean).join(' · ').replaceAll(' · ', '\u00a0· ')}>{lines(whole)}</Section>
    <div className="consent-slot" data-room={t('composer.consent.unsure')}>{inRoom ? null : failed}</div>
    {groups.map((g) => <React.Fragment key={g.id}>
      {g.differs.length ? <Section title={g.title}>{g.differs.map(row)}</Section> : null}
      {g.others.length ? <Section>
        <PermissionButton expanded={!!rest[g.id]} onClick={() => setRest({ ...rest, [g.id]: !rest[g.id] })}>{g.more}</PermissionButton>
        {rest[g.id] ? g.others.map(row) : null}
      </Section> : null}
    </React.Fragment>)}
    {mine}
    <p className="section-foot consent-foot">{t('composer.permissions.summary')}</p>
    <Sheet open={!!now} title={now ? nameOf(now) : ''} onClose={() => setAt(null)}>
      {now ? lines(now.uses) : null}
      {now?.differs && now.reset ? <button type="button" className="btn text wide" disabled={disabled} onClick={() => { haptic('tap'); now.reset(); }}>{t('composer.permissions.sameAsAll')}</button> : null}
      <div className="consent-slot" data-room={t('composer.consent.unsure')}>{inRoom ? failed : null}</div>
    </Sheet>
  </>;
}

export const workspaceConsentUi = {
  Board,
  Section, Select, Switch,
  Note: ({ children }) => <p className="section-empty">{children}</p>,
};

// A confirmation can stay open across logout. Never follow it with a request on another account. → { grants, revoked }
export async function updatePermissions(session, userId, epoch, action = 'load', grant) {
  function check() {
    if (session.epoch !== epoch || session.user?.id !== userId) throw new Error('session_changed');
  }
  check();
  let change;
  if (action === 'allow') {
    let broke = null; // 저장했는지 모르는 채 끊김(사람이 허용하지 않은 것과 다름): 부르는 쪽이 실제 값을 읽어 가려요
    const done = await session.requestAiConsent([grant], { onFail: (e) => { broke = e || new Error('consent_unknown'); } });
    if (broke) throw broke;
    if (done === undefined) throw new Error('consent_unavailable'); // 묻지도 못함: 누른 자리에서 바꾸지 못했다고 말해요
    if (done !== true) return null;
    check();
  } else if (action === 'revoke') change = { ...grant, allowed: false };
  else if (action === 'batch') change = { changes: grant };
  else if (action === 'clear') change = { clear: true };
  else if (action === 'allowAll') change = { allow: grant.ids };
  const now = await readConsents(session.api.bind(session), change);
  check();
  if (!changed(now, action, grant)) throw new Error('consent_changed');
  return now;
}
/** 받은 것이 바꾸려던 대로인지 */
function changed(now, action, grant) {
  if (action === 'clear') return !now.grants.length && (grant || []).every((g) => !sendsNow(now, g)); // grant: 누를 때 켜져 있던 [작업 공간](openWork)
  if (action === 'allowAll') return allAllowed(now, grant.rooms, grant.spaces, grant.ids);
  if (action === 'allow') return hasGrant(now.grants, grant);
  if (action === 'revoke') return grantGone(now.grants, grant);
  return action !== 'batch' || grant.every((g) => sendsNow(now, g) === g.allowed);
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

// 지금 없는 단추의 자리: 하나만 남아도 이름이 같은 곳에서 꺾여 줄 높이가 그대로예요(글은 CSS 로만 넣어 읽히지 않음)
const Gap = ({ label }) => <span className="btn sm consent-gap" data-label={label} aria-hidden="true" />;

export default function AiConsentSettings({ session, user, rooms = [], more = null, spaces = [], spaceId, roomId: channelId, workspaceOnly = false, onSaving, again = null, onMacGuide = null }) {
  const { t } = useT();
  useRestOfRooms(workspaceOnly ? null : more);
  const [saved, setSaved] = useState(null); // { grants, revoked, together }
  const rows = saved && saved.grants;
  const [failed, setFailed] = useState(null); // 읽지 못함(보일 것이 없음)
  // 바꾸지 못한 곳(at: 'board' 스위치 · 'list' 허용 목록 · 'add' 더 허용). 사람이 다시 누를 때까지 남아요.
  // lost: 답도 실제 값도 받지 못해 바뀌었는지 모르는 바꾸기. 그동안은 옛 값을 흐리게 두고 누르지 못하게 하고, 이어지면 스스로 확인해요.
  const [saveFail, setSaveFail] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [allowing, setAllowing] = useState(false); // [모두 허용]을 묻는 중
  const [scope, setScope] = useState('context');
  const [roomId, setRoomId] = useState('');
  const epoch = session.epoch;
  const userId = user.id;
  // 물은 차례대로만 받아요: 바꾸기 앞에 물은 읽기나 더 늦게 물은 것이 이미 온 읽기의 답은 버려요(끈 스위치가 옛 값으로 다시 켜져 보이지 않게)
  const order = useRef({ asked: 0, shown: 0 });
  const mark = () => { order.current.shown = order.current.asked += 1; };
  const saving = useRef(false);
  const missed = useRef(false); // 바꾸는 중에 다른 기기가 바꾼 소식: 끝난 뒤 한 번 더 읽어요
  const read = async () => {
    const n = order.current.asked += 1;
    const next = await updatePermissions(session, userId, epoch);
    if (n < order.current.shown) return null;
    order.current.shown = n;
    return next;
  };
  useEffect(() => {
    let live = true;
    read().then((result) => { if (live && result) setSaved(result); }, (e) => { if (live) setFailed(e || true); });
    return () => { live = false; };
  }, [session, userId, epoch]);
  // 고를 수 있는 플랫폼은 Mac 에 연결한 것만(2026-12-18 소유자 결정, Mac 설정과 같음). Mac 이 꺼졌거나 닿지 않으면 허용이 저장된 것만(useShownIds).
  const [ids, setIds] = useState(null);
  const reading = useRef(0);
  const readIds = () => { const n = reading.current += 1; return connectedPlatformIds(session.remote).then((v) => { if (n === reading.current) setIds(v); }); };
  const [late, setLate] = useState(false);
  useEffect(() => {
    void readIds();
    // 답이 늦으면(자는 Mac 은 30초) 기다리지 않고 저장된 허용부터 보여요. 답이 오면 나머지 플랫폼이 이어서 나와요
    const slow = setTimeout(() => setLate(true), 1500);
    return () => { reading.current += 1; clearTimeout(slow); };
  }, [session, epoch]);
  const shownIds = useShownIds(ids, rows);
  useQuietRetry(ids === undefined, readIds); // Mac 이 꺼졌거나 답이 없으면 말하지 않고 조용히 다시 물어봐요(D-24, Mac 설정과 같음)

  // 다시 읽은 값이 도착: 실패 표시를 지우고, 바뀌었는지 모르던 것(lost)은 여기서 가려요. pulled: 사람이 당겨 읽은 것이면 지난 "바꾸지 못했어요"도 지워요
  const arrive = (next, pulled = false) => {
    if (!next) return; // 그사이 바꾼 것이 더 새로움
    setSaved(next);
    setFailed(null);
    setSaveFail((was) => (was?.lost ? (changed(next, was.lost.action, was.lost.grant) ? null : { at: was.at, lost: null }) : pulled ? null : was));
  };
  // 못 읽은 줄의 다시 읽기: 스스로도 불려요(바꾸기와 섞지 않아요)
  const reload = () => read().then((next) => arrive(next), (err) => setFailed(err || true));
  const confirmSaved = () => read().then((next) => arrive(next), () => {});
  // Mac 이나 다른 기기에서 바꿨거나 다시 이어졌으면 조용히 다시 읽어요(Mac 설정과 같음)
  const heard = useRef(null);
  heard.current = () => { if (saving.current) missed.current = true; else void confirmSaved(); };
  useEffect(() => {
    const hear = (m) => { if (['consents.changed', 'hello'].includes(m?.type)) heard.current(); };
    session.on?.('event', hear);
    return () => session.off?.('event', hear);
  }, [session]);
  // 부르는 화면이 아래로 당겨 다시 읽을 때(다른 기기에서 바꾼 것). 실패는 던져서 당긴 자리에서 알리고, 보이던 값은 그대로 둬요.
  // Mac 의 플랫폼 목록도 함께 읽지만 기다리지는 않아요(자는 Mac 은 30초).
  if (again) again.current = async () => { void readIds(); arrive(await read(), true); };
  // 바꾸기. 실패하면 목록은 그대로 두고 누른 자리(at) 가까이에 "바꾸지 못했어요"만 남겨요.
  async function run(action, grant, at = 'list') {
    setBusy(true);
    setSaveFail(null);
    saving.current = true;
    mark();
    onSaving?.(true);
    try {
      const next = await updatePermissions(session, userId, epoch, action, grant);
      if (next) setSaved(next);
    } catch (e) { // 답만 받지 못하고 바뀌어 있을 수 있어 실제 값을 읽어요
      const refused = e?.status >= 400 && e.status < 500;
      const now = await updatePermissions(session, userId, epoch).catch(() => null);
      if (now) setSaved(now);
      if (!now || !changed(now, action, grant)) setSaveFail({ at, lost: now || refused ? null : { action, grant } });
    } finally {
      mark(); saving.current = false; setBusy(false); setConfirm(false); setAllowing(false); onSaving?.(false);
      if (missed.current) { missed.current = false; void confirmSaved(); }
    }
  }
  const failLine = (at) => (saveFail?.at !== at ? null : saveFail.lost ? <ErrorLine stay text={t('composer.consent.unsure')} onRetry={confirmSaved} /> : <ErrorLine text={t('composer.consent.saveFailed')} />);
  const locked = busy || !!saveFail?.lost;

  const names = consentNames(t, rooms, spaces);
  const label = names.room;
  const api = useCallback((...a) => session.api(...a), [session]);
  // 내가 직접 시킬 때의 허용은 고른 플랫폼 아래에, 어느 줄에도 없는 것은 맨 아래에(Mac 설정과 같음)
  const [own, extras] = splitOwn(rows ? separateGrants(rows, rooms, spaces, shownIds, saved.together) : [], shownIds);
  const canAllow = !!saved?.allowAll && shownIds.length > 0;
  const full = useMemo(() => canAllow && allAllowed(saved, rooms, spaces, shownIds), [canAllow, saved, rooms, spaces, shownIds.join()]); // 더 허용할 것이 없음
  const noMac = !session.remote?.mac && !session.remote?.macs?.length; // Mac 을 쓴 적이 없으면 일하는 에이전트도 없어요
  const guide = useNeverMac(session.remote) && !shownIds.length && !!onMacGuide; // 고를 플랫폼이 없으니 Mac 연결로 가는 줄만
  const open = useMemo(() => (saved ? openWork(saved, rooms, spaces, !ids && noMac ? [] : ids) : []), [saved, rooms, spaces, ids, noMac]); // 허용이 하나도 없어도 켜져 있는 [작업 공간]
  // [모두 철회]로 멈추는 내 에이전트의 일(Mac 확인 창과 같은 말): 물을 때마다 새로 세요
  const { stops, wait } = useStops(confirm ? 'all' : null, () => consentStops(session.remote));
  const guard = useRowGuard(rows && [...own, ...extras].map((g) => [g.provider, g.roomId, g.spaceId, g.scope].join(':')).join(' ')); // 이어서 눌러 올라온 다음 허용까지 거두지 않게
  const joined = rooms.filter((r) => r.joined && !r.archived);
  const hasDm = joined.some((r) => r.dm);
  const mode = hasDm ? scope : 'context';
  const options = joined.filter((r) => mode === 'context' || r.dm);
  const room = options.some((r) => r.id === roomId) ? roomId : null;
  const found = useRoomPlatforms(api, room, (rows || []).filter((g) => g.scope === mode && (g.roomId === room || g.roomIds?.includes(room))).map((g) => g.provider));
  const loading = <p className="section-empty"><Spinner small /> {t('common.loading')}</p>;
  const status = failed && !rows ? <NotLoadedRow error={failed} onRetry={reload} />
    : !rows || (ids === null && !(late && (shownIds.length || (open.length && !workspaceOnly)))) ? loading : null;
  if (status) return workspaceOnly ? status : <Section>{status}</Section>;
  const row = (g, details, at) => {
    const scope = t('composer.consent.scope.' + g.scope);
    return <div key={JSON.stringify([g.provider, g.roomId, g.spaceId, g.scope])} className="nav-row info-row">
      <span className="nav-text"><span className="nav-title">{scope}</span>{details ? <span className="nav-sub">{details}</span> : null}</span>
      <Busy className="btn sm" disabled={locked} aria-label={[t('composer.consent.revoke'), scope, details || providerName(g.provider)].join(' · ')} onClick={() => run('revoke', g, at)}>{t('composer.consent.revoke')}</Busy>
    </div>;
  };
  const mine = (provider) => {
    const list = own.filter((g) => g.provider === provider);
    return list.length ? <><Section title={t('composer.consent.ownTitle')} guard={guard}>{list.map((g) => row(g, '', 'own'))}</Section>
      <div className="consent-slot" data-room={t('composer.consent.unsure')}>{failLine('own')}</div></> : null;
  };
  const some = rows.length > 0 || open.length > 0; // 철회할 것이 있음
  const asking = ids === null && !shownIds.length; // Mac 의 답이 늦고 저장된 허용도 없음: 플랫폼을 고르는 자리는 아직 비워 두고, [모두 철회]만 먼저 누를 수 있어요
  const workspace = asking ? <Section>{loading}</Section> : <WorkspaceConsent ui={workspaceConsentUi} rooms={rooms} spaces={spaces} grants={rows} revoked={saved.revoked} onChange={(changes) => run('batch', changes, 'board')} failed={failLine('board')}
    roomId={channelId} spaceId={spaceId} busy={locked} ids={shownIds} emptyNote={ids === undefined ? t(macWhy(session.remote)) : ''} dms={!workspaceOnly} together={saved.together} mine={workspaceOnly ? null : mine} />;
  if (workspaceOnly) return <div className="permission-inline">{workspace}</div>;
  return <>
    {/* Mac 처럼 한 줄에 단추 둘. 이 줄과 그 아래 글의 자리는 늘 있어, 스위치를 바꿔도 아래 스위치가 움직이지 않아요 */}
    {some || shownIds.length ? <><Section><div className="nav-row info-row consent-all">
      <span className="nav-text"><span className="nav-title">{t('composer.consent.allPlatforms')}</span></span>
      {some || !canAllow ? <Busy className="btn sm danger-text" disabled={locked || !some} onClick={() => setConfirm(true)}>{t('composer.consent.revokeAll')}</Busy> : <Gap label={t('composer.consent.revokeAll')} />}
      {canAllow && !full ? <Busy className="btn sm" disabled={locked} onClick={() => setAllowing(true)}>{t('composer.consent.allowAll')}</Busy> : canAllow ? <Gap label={t('composer.consent.allowAll')} /> : null}
    </div></Section>
    <div className="consent-slot consent-all-slot" data-room={t('composer.consent.unsure')}>{failLine('all')}</div></> : null}
    {guide ? <Section><NavRow icon="Laptop" tone="mono" title={t('mobile.mac.guide')} value={t(macWhy(session.remote))} onClick={onMacGuide} /></Section> : workspace}
    {extras.length ? <><Section guard={guard}>
      {extras.map((g) => row(g, [providerName(g.provider), g.spaceId ? names.space(g.spaceId) : g.roomId && label(g.roomId)].filter(Boolean).join(' · ')))}
    </Section>
    <div className="consent-slot" data-room={t('composer.consent.unsure')}>{failLine('list')}</div></> : null}
    {/* 위 묶음(이메일 제목)과 나뉘게 제목을 둬요(Mac 설정 › 에이전트와 같은 말) */}
    {!asking && <Section title={t('composer.consent.othersTitle')} footer={t(mode === 'game' ? 'mobile.aiConsent.game' : 'composer.consent.contextDesc')}>
      {!options.length ? <p className="section-empty">{t('mobile.aiPermissions.noChannels')}</p> : <>
        {hasDm ? <Select label={t('mobile.aiPermissions.scope')} value={mode} disabled={locked}
          options={[{ value: 'context', label: t('composer.consent.scope.context') }, { value: 'game', label: t('mobile.aiPermissions.dmGame') }]}
          onChange={(v) => { setScope(v); setRoomId(''); }} /> : <NavRow static title={t('composer.consent.scope.context')} />}
        <Select label={t('composer.consent.channel')} value={roomId} disabled={locked}
          options={options.map((r) => ({ value: r.id, label: label(r.id) }))} onChange={setRoomId} />
        {/* 플랫폼 스위치는 채널을 고른 뒤에 보여요(Mac 과 같음) */}
        {room ? <PlatformSwitches ui={workspaceConsentUi} found={found} saved={saved} grantOf={(id) => (mode === 'game' ? gameGrant(id, room) : botGrant(id, 'context', room))} disabled={locked}
          onChange={(g, allowed) => run(allowed ? 'allow' : 'batch', allowed ? g : [{ ...g, allowed }], 'add')} wait={loading} /> : null}
      </>}
    </Section>}
    <div className="consent-slot" data-room={t('composer.consent.unsure')}>{failLine('add')}</div>
    <ConfirmSheet open={confirm} onClose={() => setConfirm(false)} title={t('composer.consent.revokeAllAsk')} note={withStops(t('composer.consent.note'), stops)}
      confirm={t('composer.consent.revokeAll')} danger wait={wait} disabled={locked} onConfirm={() => run('clear', open, 'all')} />
    <ConfirmSheet open={allowing} onClose={() => setAllowing(false)} title={t('composer.consent.allowAllAsk')} note={allowAllNote(t, shownIds)}
      confirm={t('composer.consent.allowAll')} disabled={locked} onConfirm={() => run('allowAll', { ids: shownIds, rooms, spaces }, 'all')} />
  </>;
}

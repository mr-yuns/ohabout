import { useRowGuard } from '../lib/rowGuard.js';
import { BRAND_NAME } from '../../core/brand.mjs';
import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { AppMark } from '../ui/AppMark.jsx';
import { APP_ICON_IDS, cleanAppIcon } from '../../core/appIcon.mjs';
import { GoogleCompany, ServerConnSection, useSvcConnect } from '../components/SvcAccounts.jsx';
import ConnectedServices from '../components/ConnectedServices.jsx';
import { Ico, passwordHint } from '../components/authParts.jsx';
import { Avatar, BusyButton, Confirm, CountBadge, Dot, EmptyState, ErrorLine, FailRow, Field, FullPage, HelpTip, Icon, LoadFail, LoadingText, Menu, MenuItem, Modal, ModalCancel, NewDot, RoomTile, Seg, Select, SlideGroup, Toggle, radioKeys, radioTabs } from '../ui.jsx';
import { ExitConfirm } from '../components/ExitConfirm.jsx';
import { AI_CHECK_FAILED, aiCheckLabel, dateText, num, whenText } from '../lib/format.js';
import { BOT_ALIAS_MAX, isolationBusy, isolationCheckTargets, isolationRows, isolationSummary, aliasProblem, cleanAlias, defaultBotName } from '../../core/botName.mjs';
import BotConsentSettings from '../components/BotConsentSettings.jsx';
import BotMemoryEditor from '../components/BotMemory.jsx';
import MyStyleSettings from '../components/MyStyleSettings.jsx';
import { ACCENT_OPTIONS, AccentPicker, THEME_MODE_OPTIONS, TINT_OPTIONS, useTheme } from '../components/ThemePicker.jsx';
import { VIEW_MODES } from '../lib/aiKeys.js';
import { setAiView, useAiView } from '../lib/aiView.js';
import { cleanLanguage } from '../../core/i18n/locale.mjs';
import { wantsText } from '../components/ViewRequests.jsx';
import { askPeople } from '../../core/viewAsks.mjs';
import { KEYWORD_LEN, KEYWORD_MAX } from '../../core/settings.mjs';
import { useT, languageChoices } from '../lib/i18n.jsx';
import { tSlots } from '../lib/tSlots.jsx';
import { revealFold } from '../lib/revealFold.js';
import { languageKeys } from '../lib/languageKeys.js';
import { matchesSetting, searchSettings } from '../lib/settingsSearch.js';
import { openProfile } from '../lib/profileCard.js';
import { muteCandidates, mutedRooms } from '../../core/notifyRooms.mjs';
import { flowStartText } from '../../core/flowStart.mjs';
import { roomWord, unnamed } from '../../core/roomTerms.mjs';
import { USAGE_WARN_RANGE, usageWarnAt } from '../../electron/usage.mjs';
import { PASSWORD_MIN, passwordMinOf } from '../../electron/passwordRule.mjs';
import { sentenceLines } from '../lib/lines.js';
import { useSlideThumb } from '../lib/slideThumb.js';
import { copyLabel, copyText, useCopy } from '../lib/copy.js';
import { putPhoto, keepPeople, loadPhoto, cropPhoto } from '../lib/profiles.js';
import { botOwnerName, cardMail, cardName, nameMissing, profileBody, profileChanges, profileFields, useFollowProfile, useProfilePrivacy } from '../lib/profileEdit.js';
import PhotoCrop from './PhotoCrop.jsx';
import { SpaceTile } from '../components/SpaceSwitcher.jsx';
import FeedbackAdmin from './FeedbackAdmin.jsx';
import '../accountDelete.css';
import AuditLog from '../components/AuditLog.jsx';
import ReportHistory from '../components/ReportHistory.jsx';
import { BlockedUsers } from '../components/UserBlocks.jsx';
import ServiceLinks from '../components/ServiceLinks.jsx';
import OrgHomeDialog from './OrgHomeDialog.jsx';
import OrgPeople, { useOrgMenu } from './OrgPeople.jsx';
import AiLoginButton from '../components/AiLogin.jsx';
import PullRefresh from '../components/PullRefresh.jsx';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import { APP_AUDIT, ORG_AUDIT, useAuditLog } from '../lib/auditLog.js';
import DefaultFolderField from './DefaultFolderField.jsx';
import { companiesOf, companyOf, domainOf, hasOrg, passwordFieldOf, reviewGone, signupRequests, userRowsKey } from '../lib/org.js';
import AgentIcon, { PlatformIcon } from '../components/AgentIcon.jsx';
import { agentIconOf, chatAgents, platformSearchKeys, terminalAgents } from '../lib/agentCatalog.js';
import { externalLinkProps } from '../lib/externalLink.js';
import { splitDesc } from '../lib/descLine.js';
import { failure, failureText } from '../lib/failure.js';
import { failReason } from '../lib/updateProgress.js';
import LeftoverWorkspaces from '../components/LeftoverWorkspaces.jsx';
import DeleteAccount from './AccountDelete.jsx';
import { timeOptions } from '../lib/timeOptions.js';
import { asksChanged } from '../lib/useDeviceAsks.js';
import { keepDevices, lastDevices } from '../lib/lastDevices.js';
import { useSaid } from '../lib/useSaid.jsx';
import { useLeaveSave } from '../lib/leaveSave.js';

const TONES = [0, 1, 2, 3, 4, 5]; // 아바타 색(styles.css 의 tone-0 … tone-5)

// 기기 이름 바꾸기(PATCH /api/me/devices/:id): 작은 창(내 방식 이름 바꾸기와 같은 모양). 옛 서버는 이 경로가 없어(not_found) 까닭을 알려요.
function DeviceRename({ d, onClose, onDone }) {
  const { t } = useT();
  const [name, setName] = useState(d.device || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const changed = name.trim() !== (d.device || ''); // 비우고 저장하면 자동 이름(이 기기가 알려 주는 이름)으로 돌아가요(PH-023)
  async function save() {
    if (busy || !changed) return;
    setBusy(true);
    setError('');
    try {
      await window.room.api('PATCH', `/api/me/devices/${d.id}`, { name: name.trim() });
      onDone();
    } catch (e) { setError(e?.code === 'not_found' ? t('account.devices.renameOldServer') : e.message); setBusy(false); }
  }
  return (
    <Modal lockOutside size="sm" title={t('account.devices.renameTitle')} onClose={onClose} foot={(
      <>
        <button className="btn text" onClick={onClose}>{t('common.cancel')}</button>
        <BusyButton className="btn primary" busy={busy} disabled={!changed} why={t('common.need.change')} onClick={save}>{t('common.save')}</BusyButton>
      </>
    )}>
      <input className="input" autoFocus data-autofocus value={name} maxLength={60} aria-label={t('account.devices.newName')}
        placeholder={d.client === 'mobile' ? t('account.devices.phone') : t('account.devices.mac')}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (!e.nativeEvent.isComposing && e.key === 'Enter') { e.preventDefault(); save(); } }} />
      {error ? <span className="hint warn" role="alert">{sentenceLines(error)}</span> : <span className="hint">{t('account.devices.renameAutoHint')}</span>}
    </Modal>
  );
}

// 설정 › 계정 › 로그인한 기기: 서버가 아는 이 계정의 로그인 기기(폰·Mac). 기기 이름을 바꾸고(이 기기 포함), 다른 기기는 로그아웃시킬 수 있어요.
// 내 다른 기기에서 이름을 바꾸거나 로그인·로그아웃하면 서버가 devices.changed 를 보내 다시 읽어요. 이미 끝난 기기면(no_device) 그 줄도 사라지게 다시 읽어요(QA MR-31).
// 글자 수는 늘 보여요(폰 설정과 같음, 소유자 결정 D-42)
const lengthOf = (v, max) => <small className="set-count">{v.length}/{max}</small>;

export function DevicesGroup({ who, onToast, refreshRef = null }) {
  const { t } = useT();
  const [list, setList] = useState(() => lastDevices(who)); // 앞서 받은 것이 있으면 그것부터
  const [gone, setGone] = useState([]); // 로그아웃된 기기(30일). 옛 서버는 주지 않아요
  const [menu, setMenu] = useState(null);
  const [ask, setAsk] = useState(null);
  const [renaming, setRenaming] = useState(null);
  const [loadError, setLoadError] = useState(''); // 읽지 못함, 또는 로그아웃의 답을 잃어 목록이 맞는지 모름: 이어지면 스스로 다시 읽어요
  const fetchList = () => window.room.api('GET', '/api/me/devices').then((r) => { setList(keepDevices(who, r.devices)); setGone((r.ended || []).map((x) => ({ ...x, ended: true }))); setLoadError(''); });
  const load = () => fetchList().catch((e) => setLoadError(e.message || t('account.devices.loadError')));
  if (refreshRef) refreshRef.current = fetchList;
  useEffect(() => { load(); }, [t]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => window.room.onEvent?.((m) => { if (m?.type === 'devices.changed') fetchList().catch(() => {}); }), []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!list && !loadError) return null;
  if (loadError && !list) return (<><h3>{t('account.devices.title')}</h3><div className="set-rows"><FailRow className="set-row" onRetry={load} /></div></>);
  if (!list.length) return null;
  const rows = [...list, ...gone];
  const twin = (d) => rows.some((x) => x.id !== d.id && x.client === d.client && (x.device || '') === (d.device || '')); // 이름이 같은 기기가 또 있을 때만 처음 로그인한 날로 가려요(PA7-32)
  const sub = (d) => `${d.ended ? t(`account.devices.out.${d.state}`, { last: whenText(d.lastSeen) }) : t('account.devices.sub', { mobile: d.client === 'mobile', current: !!d.current, last: d.current ? '' : whenText(d.lastSeen) })}${twin(d) ? ` · ${t('account.devices.firstLogin', { at: whenText(d.createdAt) })}` : ''}`;
  const group = (devices, end = null) => (
    <div className="set-rows">
      {devices.map((d) => (
        <div key={d.id} className="set-row set-dev">
          <span className="set-devic" aria-hidden="true">{d.client === 'mobile' ? <Icon.Phone size={18} /> : <Icon.Laptop size={18} />}</span>
          <div className="set-title-wrap"><div className="set-title"><b>{d.device || (d.client === 'mobile' ? t('account.devices.phone') : t('account.devices.mac'))}</b>{d.current && <span className="me-tag">{t('account.devices.thisMac')}</span>}</div><p className="set-row-desc">{sub(d)}</p></div>
          {!d.ended || d.state !== 'asked' ? <button type="button" className="icon-btn" aria-label={`${t('account.devices.menuFor', { name: d.device || t('account.devices.device') })}${twin(d) ? ` · ${sub(d)}` : ''}`} aria-haspopup="menu" title={t('account.devices.menu')} onClick={(e) => setMenu({ d, el: e.currentTarget })}><Icon.More size={16} /></button> : null}
        </div>
      ))}
      {end}
    </div>
  );
  return (
    <>
      <h3>{t('account.devices.title')}{list.length > 0 && <span className="set-countchip">{num(list.length)}</span>}</h3>
      {group(list, loadError && <FailRow later className="set-row" onRetry={load} />)}
      {gone.length > 0 && <><h3>{t('account.devices.outTitle')}</h3>{group(gone)}</>}
      {menu && (
        <Menu anchor={menu.el} align="right" width={220} onClose={() => setMenu(null)}>
          {menu.d.ended ? <MenuItem danger icon={<Icon.Trash size={15} />} onClick={() => { const d = menu.d; setMenu(null); setAsk(d); }}>{t('account.devices.wipe')}</MenuItem>
            : <MenuItem icon={<Icon.Edit size={15} />} onClick={() => { const d = menu.d; setMenu(null); setRenaming(d); }}>{t('account.devices.rename')}</MenuItem>}
          {/* 이 기기의 로그아웃은 계정의 [로그아웃]에서 해요(여기는 이름 바꾸기만) */}
          {!menu.d.current && !menu.d.ended && <MenuItem danger icon={<Icon.Exit size={15} />} onClick={() => { const d = menu.d; setMenu(null); setAsk(d); }}>{t('account.devices.signOut')}</MenuItem>}
        </Menu>
      )}
      {ask && <Confirm title={t(ask.ended ? 'account.devices.askWipe' : 'account.devices.askSignOut', { name: ask.device || t('account.devices.thisDevice') })} which={twin(ask) ? sub(ask) : ''} confirmLabel={t(ask.ended ? 'common.delete' : 'account.signOut')} danger onClose={() => setAsk(null)}
        onConfirm={async () => { try { await window.room.api('DELETE', `/api/me/devices/${ask.id}`); setList((l) => keepDevices(who, l.filter((x) => x.id !== ask.id))); await load(); } catch (e) { if (e?.code !== 'no_device') onToast(e.message, null, 'error'); if (e?.code !== 'offline') await load(); else setLoadError(e.message || t('account.devices.loadError')); } setAsk(null); }} />}
      {renaming && <DeviceRename d={renaming} onClose={() => setRenaming(null)} onDone={() => { setRenaming(null); load(); }} />}
    </>
  );
}

// 설정 › 계정 › 구성원 목록: 나를 워크스페이스 구성원 목록·사람 검색·접속 중 목록에서 숨기기(PUT /api/me/directory-hidden, 서버가 features.selfHide 를 알릴 때만).
// 관리자가 숨긴 것은 여기서 알 수 없고 풀 수도 없어요(본인 표시만 바꿈).
function SelfHide({ user, onUser, onToast }) {
  const { t } = useT();
  const [on, setOn] = useState(!!user.selfHidden);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setOn(!!user.selfHidden); }, [user.selfHidden]);
  async function change(v) {
    setBusy(true);
    setError('');
    setOn(v);
    try {
      const r = await window.room.api('PUT', '/api/me/directory-hidden', { hidden: v });
      if (r?.user) onUser?.(r.user);
    } catch (e) {
      setOn(!v);
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <h3>{t('settings.selfHide.title')}</h3>
      <div className="set-rows">
        <div className="set-row">
          <SetTitle title={t('settings.selfHide.label')} desc={t('settings.selfHide.desc')} />
          <Toggle checked={on} disabled={busy} onChange={change} label={t('settings.selfHide.label')} />
        </div>
      </div>
      {error && <ErrorLine text={error} />}
    </>
  );
}

function Account({ serverUrl, user, onUser, onToast, focusProfile, onDirty, shown = true, onOpenTab, onOpenSpace }) {
  const devicesRef = useRef(null);
  // 위로 당겨(또는 F5·⌘R) 새로 고침: 로그인한 기기 목록을 다시 읽어요(입력 칸은 그대로).
  const pull = usePullRefresh(async () => { await devicesRef.current?.(); }, { disabled: !shown });
  const { t } = useT();
  const [name, setName] = useState(() => profileFields(user).name);
  const [title, setTitle] = useState(() => profileFields(user).title);
  const [statusText, setStatusText] = useState(user.statusText || '');
  const [tone, setTone] = useState(user.tone ?? null); // null: 계정 번호로 자동
  const [photo, setPhoto] = useState(undefined); // undefined: 그대로 · '': 지우기 · data URL: 새 사진
  const photoInput = React.useRef(null);
  const [cropping, setCropping] = useState(null); // 고른 사진(자르기 창이 열려 있는 동안)
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  // 새 비밀번호의 최소 길이(방 서버가 알려 줌. 인터넷에 열린 서버는 더 김)
  const [pwMin, setPwMin] = useState(PASSWORD_MIN);
  useEffect(() => {
    let alive = true;
    window.room.serverInfo().then((h) => { if (alive) setPwMin(passwordMinOf(h)); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const [error, setError] = useState('');
  const [profileError, setProfileError] = useState(''); // 프로필 저장·사진 고르기 오류(비밀번호 오류와 따로, 저장 단추 옆에)
  const followProfile = useFollowProfile(user, { name: setName, title: setTitle, statusText: setStatusText, tone: setTone });
  const changes = profileChanges({ name, title, statusText, tone }, user);
  const dirty = Object.keys(changes).length > 0 || photo !== undefined;
  const noName = nameMissing(name, user);
  const privacy = useProfilePrivacy(user, { patch: (body) => { setProfileError(''); return window.room.api('PATCH', '/api/me', body); }, onUser, onError: (e) => setProfileError(e.message), edit: { changes, take: followProfile } });
  const hidden = privacy?.on === true; // 비공개: 이름 칸은 임시 이름, 직함·사진은 비어요
  const redraw = privacy && <button type="button" className="link-btn" disabled={privacy.busy} onClick={privacy.redraw}>{t('account.profile.redraw')}</button>;
  // 저장하지 않은 프로필·쓰던 비밀번호가 있으면 설정 창을 Esc·바깥 클릭으로 닫지 않게 알립니다.
  useEffect(() => { onDirty?.(dirty || !!cur || !!next); }, [dirty, cur, next]); // eslint-disable-line react-hooks/exhaustive-deps
  async function pickPhoto(file) {
    if (!file) return;
    setProfileError('');
    try { setCropping(await loadPhoto(file)); } catch (e) { setProfileError(e.message); }
  }
  async function saveProfile() {
    setProfileError('');
    try {
      const sent = changes; // 바꾼 칸만: 그 사이 다른 기기에서 바꾼 나머지 칸을 옛 값으로 되돌리지 않게
      const sentPhoto = photo;
      const r = await window.room.api('PATCH', '/api/me', profileBody(user, sent, photo));
      if (photo) putPhoto(r.user.id, r.user.photoV, photo);
      setPhoto((p) => (p === sentPhoto ? undefined : p)); // 저장하는 사이 사진을 다시 바꿨으면 그 변경은 남깁니다
      followProfile(r.user, sent); // 서버가 정리해 저장한 값으로 칸을 맞춰야 저장한 뒤에도 '저장 안 함'으로 남지 않아요
      onUser(r.user);
    } catch (e) {
      setProfileError(e.message);
    }
  }

  async function save(body, done) {
    setError('');
    try {
      const r = await window.room.api('PATCH', '/api/me', body);
      onUser(r.user);
      onToast(done);
      return true;
    } catch (e) {
      setError(e.message);
      setPwBad(passwordFieldOf(e));
      return false;
    }
  }

  const toneTab = radioTabs([null, ...TONES].map((n) => tone === n));
  const [pwOpen, setPwOpen] = useState(false);
  const [again, setAgain] = useState('');
  const hasPhoto = photo ? true : photo === undefined && user.photoV > 0;
  const revert = () => { setName(profileFields(user).name); setTitle(profileFields(user).title); setStatusText(user.statusText || ''); setTone(user.tone ?? null); setPhoto(undefined); setProfileError(''); };
  const [pwBusy, setPwBusy] = useState(false);
  const [pwBad, setPwBad] = useState(''); // 거절된 칸: 'current' · 'next' · ''
  const typePw = (set) => (e) => { set(e.target.value); setError(''); setPwBad(''); };
  const asEmail = next.length >= pwMin ? passwordHint(t, next, pwMin, user.email) : ''; // 짧을 때는 최소 글자 수가 이미 보여요
  const pwReady = !!cur && next.length >= pwMin && next === again;
  const pwWhy = !cur || !next || !again ? t('common.need.fill') : next.length < pwMin ? t('account.login.minLen', { n: pwMin }) : t('auth.pwDiffer');
  const changePw = async (e) => {
    e.preventDefault();
    if (!pwReady || pwBusy) return;
    setPwBusy(true);
    const done = await save({ currentPassword: cur, newPassword: next }, t('account.login.changed'));
    setPwBusy(false);
    if (done) closePw();
  };
  const closePw = () => { setPwOpen(false); setCur(''); setNext(''); setAgain(''); setError(''); setPwBad(''); };
  return (
    <>
      <PullRefresh pull={pull} />
      <h2>{t('settings.nav.account')}</h2>
      {/* 답을 기다리는 요청은 맨 위에(맨 아래에 있어 지나쳤어요, DM-84). 없으면 자리를 차지하지 않아요. */}
      <ReplacementRequests shown={shown} />
      <KeyAsks />
      {/* 프로필 카드 하나: 위에 사진·이름, 가운데 칸, 아래에 저장(docs/design/screens/settings.md) */}
      <div className="set-rows set-prof" data-section="profile">
        <div className="set-prof-top">
          {/* 사진 바꾸기는 사진을 누르는 한 곳(점검 Mac 설정 001). 카메라 표는 눌리는 곳임을 알리는 표시예요. */}
          {hidden ? <span className="set-prof-pic"><Avatar id={user.id} name={privacy.alias} tone={tone} photo="" size="xl" /></span> : <button type="button" className="set-prof-pic" aria-label={t('account.profile.pickPhoto')} title={t('account.profile.pickPhoto')} onClick={() => photoInput.current?.click()}>
            <Avatar id={user.id} name={name} tone={tone} photo={photo} size="xl" />
            <span className="set-pic-edit" aria-hidden="true"><Icon.Camera size={14} /></span>
          </button>}
          <div className="set-prof-id"><b>{hidden ? privacy.alias : name.trim() || t('account.profile.noName')}</b>{!hidden && <span>{title.trim() || t('account.profile.noTitle')}</span>}{statusText.trim() && <span className="set-prof-status">{statusText.trim()}</span>}</div>
          <input ref={photoInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { pickPhoto(e.target.files?.[0]); e.target.value = ''; }} />
          {hasPhoto && !hidden && <div className="set-prof-pbtn"><button type="button" className="btn text sm" onClick={() => setPhoto('')}>{t('account.profile.removePhoto')}</button></div>}
          {cropping && <PhotoCrop img={cropping} onClose={() => setCropping(null)} onApply={(area) => { setPhoto(cropPhoto(cropping, area)); setCropping(null); }} />}
        </div>
        {privacy && <div className="set-row set-prof-private">
          <div className="set-title-wrap"><div className="set-title"><b>{t('account.profile.private')}</b></div>
            {privacy.outside ? <p className="set-alias" role="status">{t('account.profile.outsideAs', { name: privacy.alias })}{redraw}</p> : <p className="set-row-desc">{t('account.profile.privateHint')}</p>}</div>
          <Toggle checked={privacy.on} disabled={privacy.busy || noName} onChange={privacy.turn} label={t('account.profile.private')} />
        </div>}
        <div className="set-prof-f">
          {hidden ? <div className="field-row">
            <Field label={t('account.profile.name')} aside={redraw} htmlFor="s-name"><input id="s-name" className="input" value={privacy.alias} readOnly /></Field>
            <Field label={t('account.profile.title')} htmlFor="s-title"><input id="s-title" className="input" value="" disabled /></Field>
          </div> : <div className="field-row">
            <Field label={t('account.profile.name')} aside={lengthOf(name, 30)} htmlFor="s-name"><input id="s-name" className="input" data-autofocus={focusProfile ? true : undefined} value={name} maxLength={30} aria-invalid={noName} onChange={(e) => setName(e.target.value)} />{noName && <small className="set-err">{t('account.profile.nameRequired')}</small>}</Field>
            <Field label={t('account.profile.title')} aside={lengthOf(title, 30)} htmlFor="s-title"><input id="s-title" className="input" value={title} maxLength={30} placeholder={t('account.profile.titlePh')} onChange={(e) => setTitle(e.target.value)} /></Field>
          </div>}
          <Field label={t('account.profile.email')}><div className="set-value plain">{user.email}</div></Field>
          <Field label={t('account.profile.status')} aside={lengthOf(statusText, 60)} htmlFor="s-status"><input id="s-status" className="input" value={statusText} maxLength={60} placeholder={t('account.profile.statusPh')} onChange={(e) => setStatusText(e.target.value)} /></Field>
          <Field label={t(hidden ? 'account.profile.avatarColor' : 'account.profile.photoAndColor')}>
            {/* 라디오 묶음: Tab 은 고른 색에만 서고, 방향키·Home·End 로 고릅니다(ui.jsx 의 radioKeys). */}
            <span className="tone-picks" role="radiogroup" aria-label={t('account.profile.avatarColor')} onKeyDown={radioKeys}>
              <button type="button" role="radio" aria-checked={tone === null} tabIndex={toneTab(0)} className={`tone-pick auto${tone === null ? ' on' : ''}`} onClick={() => setTone(null)}>{t('account.profile.auto')}</button>
              {TONES.map((n) => <button key={n} type="button" role="radio" aria-checked={tone === n} aria-label={t('account.profile.colorN', { n: n + 1 })} tabIndex={toneTab(n + 1)} className={`tone-pick tone-${n}${tone === n ? ' on' : ''}`} onClick={() => setTone(n)}>{tone === n && <Icon.Check size={13} />}</button>)}
            </span>
          </Field>
        </div>
        {/* 바꾼 것이 있을 때만 나와요(DM-02): 늘 꺼진 [저장]이 있으면 바로 저장되는 다른 줄과 헷갈려요 */}
        {dirty || profileError ? <div className="set-foot-bar">
          {profileError ? <span className="set-err" role="alert">{sentenceLines(profileError)}</span> : null}
          <span className="grow" />
          {dirty ? <><button type="button" className="btn text" onClick={revert}>{t('account.profile.revert')}</button>
            <BusyButton className="btn primary" disabled={noName} why={t('account.profile.nameRequired')} onClick={saveProfile}>{t('common.save')}</BusyButton></> : null}
        </div> : null}
      </div>

      {user.features?.selfHide && <SelfHide user={user} onUser={onUser} onToast={onToast} />}

      <h3>{t('account.login.title')}</h3>
      <div className="set-rows">
        <div className="set-row">
          <SetTitle title={t('account.login.password')} />
          <button type="button" className="btn sm" onClick={() => setPwOpen(true)}><Icon.Lock size={14} />{t('account.login.change')}</button>
        </div>
        {/* 저장된 계정·계정 추가는 내 메뉴(왼쪽 막대 내 프로필) 한 곳에만(점검 Mac 설정 002) */}
      </div>
      <DevicesGroup who={`${serverUrl}|${user.id}`} onToast={onToast} refreshRef={devicesRef} />
      {pwOpen && (
        <Modal title={t('account.login.change')} size="sm" onClose={closePw}
          foot={<><ModalCancel />
            <BusyButton type="submit" form="s-pwform" className="btn primary" busy={pwBusy} disabled={!pwReady} why={pwWhy}>{t('account.login.apply')}</BusyButton></>}>
          {/* Enter 로도 끝나게 form 으로(MA7-16). 짧은 까닭은 칸 안 흐린 글이 아니라 칸 아래에 늘 보여요. */}
          <form id="s-pwform" onSubmit={changePw}>
          <Field label={t('account.login.current')} htmlFor="s-cur"><PasswordInput id="s-cur" autoComplete="current-password" data-autofocus value={cur} aria-invalid={pwBad === 'current' || undefined} aria-describedby={pwBad === 'current' ? 's-pw-error' : undefined} onChange={typePw(setCur)} /></Field>
          <Field label={t('account.login.next')} htmlFor="s-next"><PasswordInput id="s-next" autoComplete="new-password" value={next} aria-invalid={pwBad === 'next' || undefined} aria-describedby={pwBad === 'next' ? 's-next-min s-pw-error' : 's-next-min'} onChange={typePw(setNext)} /><small id="s-next-min" className={asEmail ? 'set-err' : `hint${next.length >= pwMin ? ' ok' : ''}`}>{!asEmail && next.length >= pwMin && <Icon.Check size={12} />}{asEmail || t('account.login.minLen', { n: pwMin })}</small></Field>
          <Field label={t('auth.pwConfirm')} htmlFor="s-again"><PasswordInput id="s-again" autoComplete="new-password" value={again} onChange={typePw(setAgain)} />{again && next !== again && <small className="set-err">{t('auth.pwDiffer')}</small>}</Field>
          {error && <div id="s-pw-error" className="error-text" role="alert">{sentenceLines(error)}</div>}
          </form>
        </Modal>
      )}

      <DeleteAccount onOpenTab={onOpenTab} onOpenSpace={onOpenSpace} />

    </>
  );
}
// 비밀번호 칸 + 오른쪽 보기 단추(로그인 화면의 칸과 같은 단추, PA7-26)
function PasswordInput(props) {
  const { t } = useT();
  const [show, setShow] = useState(false);
  return (
    <div className="au-pw">
      <input className="input" {...props} type={show ? 'text' : 'password'} spellCheck={false} />
      <button type="button" className="icon-btn au-eye" title={t(show ? 'auth.hidePw' : 'auth.showPw')} aria-label={t('auth.showPw')} aria-pressed={show} onClick={() => setShow(!show)}><Ico n={show ? 'eyeoff' : 'eye'} s={15} /></button>
    </div>
  );
}
// 정보: 앱 버전·릴리스 노트·서비스 링크와, 이 Mac 에 남은 내 자료 지우기(계정 탭에서 옮김 — 자주 쓰지 않는 것을 한곳에).
// 오픈소스 고지 창: 빌드 때 package-lock.json 에서 만든 목록(licenses/third-party.json)을 이름으로 검색하고, 줄을 누르면 사용권 전문이 펼쳐져요.
function LicensesDialog({ onClose }) {
  const { t } = useT();
  const [q, setQ] = useState('');
  const [data, setData] = useState(null); // null 읽는 중 · { failed } · { items }
  const load = () => window.room.openSourceList().then((d) => setData(d)).catch(() => setData({ failed: true }));
  useEffect(() => { void load(); }, []);
  const items = data?.items || [];
  const list = items.filter((o) => !q.trim() || `${o.name} ${o.license}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Modal title={t('settings.licenses.title')} size="md" onClose={onClose}>
      <label className="search-field"><Icon.Search size={16} /><input autoFocus value={q} placeholder={t('settings.licenses.searchPh')} aria-label={t('settings.licenses.searchLabel')} onChange={(e) => setQ(e.target.value)} /></label>
      <div className="set-oss">
        {!data && <p className="hint" role="status"><LoadingText /></p>}
        {data?.failed && <LoadFail local onRetry={load} />}
        {list.map((o) => (
          <details key={`${o.name}@${o.version}`} className="set-ossrow">
            <summary><b>{o.name}</b>{o.version && <span>{o.version}</span>}<span className={`set-osstag${o.open ? '' : ' warn'}`}>{o.open ? o.license : t('settings.licenses.notOpen')}</span></summary>
            {!o.open && <p>{t('settings.licenses.notOpenNote', { license: o.license })}</p>}
            {o.text ? <pre className="set-osstext">{o.text}</pre> : <p>{t('settings.licenses.fullText')}</p>}
          </details>
        ))}
        {data?.items && !list.length && <p className="user-empty">{t('nav.search.noResult', { q: q.trim() })}</p>}
      </div>
    </Modal>
  );
}

function About({ whatsNewDot = false, onWhatsNew, onReplaySetup, onWiped, onToast }) {
  const { t } = useT();
  const [appVersion, setAppVersion] = useState('');
  const [wiped, setWiped] = useState(false);
  const [wiping, setWiping] = useState(false);
  const [error, setError] = useState('');
  // 내 자료 삭제: 먼저 확인 창으로 묻고, [삭제]를 누른 뒤에만 단추가 처리 중이 돼요(확인 창 뒤에서 스피너가 돌지 않게).
  const wipe = async () => {
    if (wiping) return;
    setWiped(false); setError('');
    try {
      if (!(await window.room.wipeLocalAsk())?.ok) return;
      setWiping(true);
      const r = await window.room.wipeLocal();
      if (r?.wiped || r?.left) onWiped?.(); // left: 지우지 못한 것이 있어도 나머지는 지웠어요
      if (r?.wiped) { setWiped(true); onToast?.(t('nav.app.dataDeleted')); } else if (r?.left) setError(r.left);
    } catch (e) { setError(e.message); } finally { setWiping(false); }
  };
  const [upd, setUpd] = useState({ state: 'idle', version: null }); // idle · checking · latest · new
  // 업데이트 길(main.mjs updateInfo): canInstall 이면 [업데이트], moveNeeded 면 [응용 프로그램 폴더로 옮기기], 둘 다 아니면 [설치 명령 복사]
  const [how, setHow] = useState({ canInstall: true, moveNeeded: false, command: '' });
  // 업데이트가 실패한 까닭: 지나가는 알림이 아니라 이 카드 아래에 남겨 둡니다(진행 줄의 실패도 같이 보임).
  const [updFail, setUpdFail] = useState('');
  const [oss, setOss] = useState(false);
  const takeInfo = (i) => { if (i) setHow({ canInstall: !!i.canInstall, moveNeeded: !!i.moveNeeded, command: i.command || '' }); return i; };
  useEffect(() => { window.room.feedbackEnv?.().then((e) => setAppVersion(e?.appVersion || '')).catch(() => {}); }, []);
  useEffect(() => { window.room.updateInfo?.().then((i) => takeInfo(i)?.version && setUpd({ state: 'new', version: i.version })).catch(() => {}); }, []);
  useEffect(() => {
    const show = (p) => setUpdFail(p?.stage === 'failed' ? failReason(p) || t('misc.update.failed') : '');
    window.room.updateProgress?.().then(show).catch(() => {});
    return window.room.onUpdateProgress?.(show);
  }, []);
  const check = async () => {
    setUpd({ state: 'checking', version: null });
    try {
      const i = takeInfo(await window.room.updateCheck());
      setUpd(i?.version ? { state: 'new', version: i.version } : { state: 'latest', version: null });
    } catch (e) { setUpd({ state: 'idle', version: null }); onToast?.(e.message || t('settings.about.checkFailed'), null, 'error'); }
  };
  const install = () => { setUpdFail(''); return window.room.installUpdate(true).catch((e) => setUpdFail(e.message)); };
  const move = () => { setUpdFail(''); return window.room.moveApp().catch((e) => setUpdFail(e.message)); };
  const copyCommand = () => copyText(how.command).then((ok) => (ok ? onToast?.(t('nav.app.installCopied')) : setUpdFail(t('ai.task.copyFailed'))));
  const updateButton = how.moveNeeded
    ? <BusyButton className="btn sm primary" onClick={move}>{t('settings.about.moveApp')}</BusyButton>
    : !how.canInstall
      ? <BusyButton className="btn sm primary" onClick={copyCommand}>{t('nav.app.copyCommand')}</BusyButton>
      : <BusyButton className="btn sm primary" onClick={install}><Icon.Download size={14} />{t('settings.about.update')}</BusyButton>;
  const updateHint = upd.state !== 'new' ? '' : how.moveNeeded ? t('settings.about.moveHint') : !how.canInstall ? t('settings.about.commandHint') : '';
  const status = upd.state === 'checking' ? <span className="set-updpill"><i className="spin sm" aria-hidden="true" />{t('settings.about.checking')}</span>
    : upd.state === 'latest' ? <span className="set-updpill ok">{t('settings.about.latest')}</span>
    : upd.state === 'new' ? <span className="set-updpill acc">{t('settings.about.newVersion', { version: upd.version })}</span> : null;
  return (
    <>
      <h2>{t('settings.nav.about')}</h2>
      <h3>{t('settings.about.version')}</h3>
      <div className="set-group set-card">
        <div className="set-hero">
          <AppMark size={36} />
          <div className="set-hero-text"><b className="set-app-version">{BRAND_NAME} {appVersion || ''}</b>{status}</div>
          <span className="set-ctl">
            {onWhatsNew && <button type="button" className="btn sm" onClick={onWhatsNew}>{whatsNewDot && <NewDot />}{t('settings.about.releaseNotes')}</button>}
            {upd.state === 'new'
              ? updateButton
              : <button type="button" className="btn sm" disabled={upd.state === 'checking'} onClick={check}>{t('settings.about.checkUpdate')}</button>}
          </span>
        </div>
        {updateHint && <p className="set-desc">{updateHint}</p>}
        {updFail && <ErrorLine text={updFail} />}
        <ServiceLinks />
      </div>
      <h3>{t('settings.about.help')}</h3>
      <div className="set-rows">
        {onReplaySetup && (
          <div className="set-row">
            <SetTitle title={t('settings.about.setup')} />
            <button type="button" className="btn sm" onClick={onReplaySetup}>{t('settings.about.replaySetup')}</button>
          </div>
        )}
        {/* 의견 보내기는 내 메뉴 한 곳, 고객 지원은 위 링크(고객 지원 페이지) 하나만(점검 Mac 설정 020, 021) */}
        <div className="set-row">
          <SetTitle title={t('settings.licenses.title')} />
          <button type="button" className="btn sm" onClick={() => setOss(true)}>{t('settings.about.view')}</button>
        </div>
        <div className="set-row">
          <SetTitle title={t('settings.about.logs')} />
          <BusyButton className="btn sm" onClick={() => window.room.openLogs().catch((e) => onToast?.(e.message, null, 'error'))}><Icon.Folder size={14} />{t('settings.about.openFinder')}</BusyButton>
        </div>
      </div>
      {oss && <LicensesDialog onClose={() => setOss(false)} />}
      {/* 이 Mac 에서 내 자료 지우기는 계정 삭제와 같은 줄 모양(왼쪽 이름과 설명, 오른쪽 끝 빨간 글 단추, DM-86) */}
      <h3>{t('settings.about.leftover')}</h3>
      <div className="set-rows set-danger-rows">
        <div className="set-row">
          <div className="set-title-wrap">
            <div className="set-title"><b>{t('settings.about.wipe')}</b></div>
            <p className="set-row-desc">{t('settings.about.wipeDesc')}</p>
            {wiped && <p className="hint ok" role="status"><Icon.Check size={13} /> {t('settings.about.wiped')}</p>}
            {error && <div className="error-text" role="alert">{sentenceLines(error)}</div>}
          </div>
          <BusyButton className="btn sm danger-text" busy={wiping} onClick={() => { void wipe(); }}>{t('settings.about.wipeAct')}</BusyButton>
        </div>
      </div>
    </>
  );
}
// 상태 알약(docs/design/principles.md 2장의 상태 색): 쓸 수 있음 초록, 확인 필요 노랑, 꺼짐·모름 회색
function StatusPill({ status }) {
  const tone = status.tone === 'ok' ? 'ok' : status.tone === 'warn' ? 'warn' : 'idle';
  // 확인하는 중(checking)이면 점 자리에 작은 스피너(loading.css 의 .spin.sm)가 돌아요. 다 확인하면 상태 색 점으로 바뀌어요.
  return <span className={`status-pill ${tone}${status.checking ? ' checking' : ''}`}>{status.checking ? <i className="spin sm" aria-hidden="true" /> : <Dot tone={status.tone} />}{status.text}</span>;
}

// 이 Mac 의 에이전트 한 줄(Orca 의 에이전트 줄과 같은 모양): [아이콘] 이름·실행 명령·만든 곳·연결된 도구 수 · 상태 · 할 일 · ⋯ 메뉴. 펼치는 칸은 없어요.
// 플랫폼마다의 기본 모델·기본 승인 방식 줄은 없앴어요: 승인 방식·모델·추론 강도는 새 작업 입력칸에서 고르고, 플랫폼마다 마지막에 고른 값을 기억해요(2026-12-15 소유자 결정).
// 연결 끊기 같은 위험한 동작은 ⋯ 메뉴 맨 아래에.
function LocalAgentRow({ agent, info, isDefault, tools, onReload, onSetDefault, onToast }) {
  const { t } = useT();
  const [menu, setMenu] = useState(null);
  const [problem, setProblem] = useState('');
  const [need, setNeed] = useState(''); // [연결]이 안 된 까닭: 'install'(설치 안 됨) · 'login'(로그인 안 됨)
  const status = aiCheckLabel(info, agent.label);
  const connected = info?.connected === true;
  const ready = connected && info?.available === true;
  // 대화로 쓰는 에이전트(Claude·Codex·ACP)는 모두 같게: [로그인]·기본 AI 로 정하기가 있어요.
  // 연결된 도구(플러그인·MCP) 수는 Claude·Codex 만 알려 줘요: ACP 표준에 도구 목록을 묻는 요청이 없어요(docs/ACP.md 플랫폼 동등성).
  // 터미널 에이전트는 이 Mac 의 CLI 설정을 그대로 쓰고, 로그인이 필요하면 쓸 때 알려 줘요.
  const native = agent.connect === 'native';
  const expandable = native || agent.connect === 'acp';
  const plugins = tools?.plugins || [];
  const servers = tools?.mcpServers || [];
  const toolCount = plugins.length + servers.length;
  // 주황(로그인이 필요하거나 알 수 없음)이면 연결된 것처럼 보이지 않게 도구 수를 감춰요. 이름은 말풍선(title)으로.
  const showTools = native && ready && status.tone === 'ok' && !status.pending && !!tools && !(tools.failed && !toolCount); // 읽지 못한 것을 없음으로 보이지 않게
  const toolsTitle = toolCount ? [t('settings.agents.pluginCount', { n: plugins.length }), t('settings.agents.serverCount', { n: servers.length }), ...plugins, ...servers.map((m) => m.name)].join('\n') : undefined;
  const openHome = () => window.room.openExternal(agent.homepage);
  async function connect() {
    setProblem('');
    try {
      const { connected: done, missing = [] } = await window.room.connectLocalAgents(agent.id);
      setNeed(done.length ? '' : missing.includes(agent.id) ? 'install' : 'login');
      onReload(done);
    } catch (e) { setProblem(e.message); }
  }
  // 설치하거나 로그인하고 앱으로 돌아오면 조용히 다시 봐요(찾기만 해요. 연결은 [연결]을 눌러야). 못 찾은 동안만.
  useEffect(() => {
    if (!need) return undefined;
    let alive = true;
    const back = () => Promise.resolve(window.room.detectLocalAgents?.()).then((found) => {
      const now = found?.[agent.id];
      if (alive && now) setNeed(now.connected || (now.available && ['local', 'ok'].includes(now.login)) ? '' : now.available ? 'login' : 'install');
    }, () => {}); // 못 봤으면 보이던 줄을 그대로 둬요(눌러서 하는 [연결]이 까닭을 알려요)
    window.addEventListener('focus', back);
    return () => { alive = false; window.removeEventListener('focus', back); };
  }, [need, agent.id]);
  const [leaving, setLeaving] = useState(false);
  // 연결을 끊으면 줄이 아래 접힌 묶음으로 내려가요. 무엇이 됐는지 알리고 알림에서 바로 되돌릴 수 있게(MA7-04).
  async function disconnect() {
    if (leaving) return;
    setMenu(null);
    setProblem('');
    setLeaving(true); // 메인이 멈추는 일을 세고 묻는 동안 메뉴 단추가 기다리는 중으로 보여요
    try { if (await window.room.disconnectLocalAgent(agent.id) === false) return; } catch (e) { setProblem(e.message); onReload(); return; } finally { setLeaving(false); } // false: 끊기는 일이 있어 물었고 취소함
    onReload();
    onToast?.(t('settings.agents.disconnected', { name: agent.label }), null, 'info', { label: t('settings.users.undo'), run: async () => {
      try {
        const { connected: done, missing = [] } = await window.room.connectLocalAgents(agent.id);
        if (!done.length) onToast?.(t(missing.includes(agent.id) ? 'settings.agents.notInstalled' : 'settings.agents.loginNotFound', { name: agent.label }), null, 'note');
        else if (isDefault) onSetDefault(agent.id);
        onReload(done);
      } catch (e) { onToast?.(e.message, null, 'error'); onReload(); }
    } });
  }
  return (
    <div className="agent-row">
      <div className="agent-row-main">
        <AgentIcon icon={agent.icon} label={agent.label} tile size={18} />
        <div className="agent-row-text">
          <span className="agent-row-name">{agent.label}{isDefault && <span className="me-tag">{t('settings.agents.default')}</span>}</span>
          <span className="agent-row-sub"><code>{agent.cmd}</code> · {agent.maker}{showTools && <> · <span title={toolsTitle}>{toolCount ? t('settings.agents.toolsCount', { n: toolCount }) : t('settings.agents.toolsNone')}</span></>}</span>
        </div>
        {/* 상태는 손볼 것이 있거나 확인하는 동안에만(폰과 같음): 쓸 수 있는 줄마다 되풀이하지 않아요 */}
        {!info ? <StatusPill status={{ text: t('settings.agents.checking'), tone: 'idle', checking: true }} /> : status.tone !== 'ok' && <StatusPill status={status} />}
        {!connected && info && !info.failed && (need === 'login' && expandable
          ? <AiLoginButton ai={agent.id} label={t('settings.agents.signIn')} onChecked={connect} onError={setProblem} />
          : need === 'install' ? <button type="button" className="btn sm" onClick={openHome}>{t('settings.agents.howTo')}</button>
            : <BusyButton className="btn sm" onClick={connect}>{t('settings.agents.connect')}</BusyButton>)}
        {expandable && connected && status.login && <AiLoginButton ai={agent.id} label={t('settings.agents.signIn')} onChecked={onReload} onError={setProblem} />}
        <button type="button" className={`icon-btn${leaving ? ' busy' : ''}`} aria-label={t('settings.agents.menuFor', { name: agent.label })} aria-haspopup="menu" aria-expanded={!!menu} aria-busy={leaving || undefined} aria-disabled={leaving || undefined} onClick={(e) => { if (!leaving) setMenu(e.currentTarget); }}>{leaving ? <i className="spin md" aria-hidden="true" /> : <Icon.More size={16} />}</button>
      </div>
      {problem && <p className="error-text agent-row-note" role="alert">{sentenceLines(problem)}</p>}
      {!problem && need && !connected && <p className="hint agent-row-note" role="status">{t(need === 'install' ? 'settings.agents.notInstalled' : 'settings.agents.loginNotFound', { name: agent.label })}</p>}
      {!problem && status.help && connected && !ready && <p className="hint agent-row-note">{sentenceLines(status.help)}</p>}
      {menu && (
        <Menu anchor={menu} align="right" onClose={() => setMenu(null)} width={220}>
          {expandable && <MenuItem icon={<Icon.Star size={15} />} disabled={!ready || isDefault} onClick={() => { setMenu(null); onSetDefault(agent.id); }}>{isDefault ? t('settings.agents.isDefault') : t('settings.agents.makeDefault')}</MenuItem>}
          {/* ACP 에이전트는 로그인 여부를 미리 알 수 없어(쓸 때 그 CLI 가 알려 줌) [로그인]을 메뉴에 늘 둬요. 터미널에서 로그인하고 돌아오면 다시 확인해요. */}
          {agent.connect === 'acp' && connected && <MenuItem icon={<Icon.Lock size={15} />} onClick={() => { setMenu(null); setProblem(''); window.room.aiLogin(agent.id).then(() => window.addEventListener('focus', () => onReload(), { once: true })).catch((e) => setProblem(e.message || t('settings.agents.terminalFailed'))); }}>{t('settings.agents.signIn')}</MenuItem>}
          <MenuItem icon={<Icon.Out size={15} />} onClick={() => { setMenu(null); openHome(); }}>{t('settings.agents.guide')}</MenuItem>
          {connected && <>
            <div className="menu-sep" role="separator" />
            <MenuItem danger icon={<Icon.Exit size={15} />} onClick={disconnect}>{t('settings.agents.disconnect')}</MenuItem>
          </>}
        </Menu>
      )}
    </div>
  );
}

// 설정 검색에서 언어 줄을 어느 언어로 쳐도 찾게 등록된 모든 언어 팩의 "언어" 글을 함께 둡니다(번역이 없는 팩은 en 글이라 한 번만).
// 모듈을 불러올 때가 아니라 설정 창을 처음 그릴 때 한 번 만들어 둡니다.
// 에이전트 묶음: 설치된 것을 위로, 아직 없는 것은 아래로 모아 접어 둡니다(Orca 의 에이전트 목록처럼 이름순이 아니라 쓸 수 있는 것 먼저).

function AgentGroup({ title, hint, action = null, agents, check, defaultChoice, tools, onReload, onSetDefault, onToast, collapsed = false, search = false }) {
  const { t } = useT();
  const [open0, setOpen] = useState(!collapsed);
  const open = open0 || search;
  const [more, setMore] = useState(false);
  const usable = (a) => check?.[a.id]?.connected || check?.[a.id]?.available;
  const head = agents.filter(usable);
  const rest = agents.filter((a) => !usable(a));
  const row = (a) => <LocalAgentRow key={a.id} agent={a} info={check ? check[a.id] || (check.failed ? AI_CHECK_FAILED : { connected: false }) : null} isDefault={defaultChoice === a.id} tools={tools && (tools[a.id] || {})} onReload={onReload} onSetDefault={onSetDefault} onToast={onToast} />;
  return (
    <div className={`set-group agent-group${collapsed ? ' set-rows set-folds' : ''}`}>
      <div className="agent-group-title">
        {/* 접어 둔 묶음은 머리 줄 전체가 누르는 줄: 다른 접는 구역(SetFold)처럼 제목 · 개수 칩 · 한 줄 설명 · 맨 오른쪽 › (펼치면 아래로) */}
        {collapsed
          ? <button type="button" className="agent-group-toggle" aria-expanded={open} onClick={() => setOpen(!open)}><span>{title}</span><span className="set-countchip">{num(agents.length)}</span><span className="agent-group-hint">{hint}</span><Icon.Right size={14} className="agent-group-chev" /></button>
          : <>{title}<span className="set-countchip">{num(agents.length)}</span><span className="agent-group-hint">{hint}</span></>}
        {action}
      </div>
      {/* 검색에 맞는 에이전트가 없으면 빈 테두리 카드(선 한 줄)를 그리지 않아요(round 5) */}
      {open && agents.length > 0 && (
        <div className="set-rows agent-rows">
          {head.map(row)}
          {rest.length > 0 && (head.length === 0 || more || search ? rest.map(row) : (
            <button type="button" className="agent-more" onClick={() => setMore(true)}>
              <span className="agent-upcoming-icons" aria-hidden="true">{rest.slice(0, 6).map((a) => <AgentIcon key={a.id} icon={a.icon} label={a.label} size={14} />)}</span>
              {t('settings.agents.showMore', { n: rest.length })}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Ai({ prefs, onPrefs, onToast, rooms = [], shown = true }) {
  const { t } = useT();
  const [check, setCheck] = useState(null);
  const [tools, setTools] = useState(null);
  // 확인하는 중: 'manual'(머리의 [다시 확인]을 누름) · 'auto'(처음 열기·탭에 돌아옴·연결 바뀜) · false.
  // 머리 단추는 누른 확인에만 스피너를 보여요. 처음 확인은 줄마다 '확인하는 중' 알약이 이미 말해서 한 번만 말해요.
  const [checking, setChecking] = useState(false);
  const [agq, setAgq] = useState(''); // 에이전트 검색(이름·명령·만든 곳)
  const aiView = useAiView(); // 끝난 작업 보기 방식(이 Mac 하나에 한 값, lib/aiView.js)
  // 탭에 돌아올 때마다 다시 읽으므로, 늦게 온 이전 확인 결과가 새 결과를 덮지 않게 마지막 요청만 받습니다.
  const loadSeq = useRef(0);
  const [checkError, setCheckError] = useState(null); // { why }
  const load = (refresh) => {
    const seq = ++loadSeq.current;
    const latest = () => seq === loadSeq.current;
    setChecking(refresh ? 'manual' : 'auto');
    window.room.aiTools(null, { refresh: !!refresh }).then((t) => latest() && setTools(t)).catch(() => latest() && setTools({}));
    // 확인을 못 했으면 보이던 상태를 지우지 않아요(모두 '연결 안 됨'으로 바뀌지 않게). 까닭과 다시 하기는 목록 위 한 줄(MA7-18)
    return window.room.checkAi(refresh).then((c) => { if (latest()) { setCheck(c); setCheckError(null); } }).catch((e) => { if (latest()) { setCheck((c) => c || AI_CHECK_FAILED); setCheckError({ why: e?.message || '' }); } }).finally(() => latest() && setChecking(false));
  };
  // 위로 당겨(또는 F5·⌘R) 새로 고침: 연결 상태를 새로 확인해요. 실패는 짧은 알림 줄(보이던 줄은 그대로).
  const pull = usePullRefresh(async () => {
    const seq = ++loadSeq.current;
    setChecking('manual');
    try {
      const [c, tl] = await Promise.all([window.room.checkAi(true), window.room.aiTools(null, { refresh: true })]);
      if (seq !== loadSeq.current) return;
      setCheck(c);
      setCheckError(null);
      setTools(tl);
    } finally { if (seq === loadSeq.current) setChecking(false); }
  }, { disabled: !shown });
  // 에이전트를 연결하거나 끊으면(다른 창에서 포함) 다시 읽습니다.
  useEffect(() => window.room.onAiChanged?.(() => load(false)), []);
  // 기본 AI 는 채널의 내 AI 로도 쓰여(새 방·초대받은 방) 대화로 쓰는 에이전트(Claude·Codex·ACP) 가운데 연결한 것에서 고릅니다.
  // 처음 확인이 오기 전(check 가 null)에는 저장된 기본 AI 를 그대로 보이고 칸을 잠가요("사용 안 함"으로 잠깐 바뀌어 보이지 않게).
  const defaultChoice = prefs.defaultAi || null;
  const known = check && !check.failed ? check : null;
  const aiChoices = [
    ...chatAgents().filter((a) => (known ? known[a.id]?.connected : a.id === defaultChoice)).map((a) => ({ value: a.id, label: a.label, icon: <PlatformIcon id={a.id} label={a.label} /> })),
    { value: 'none', label: t('settings.agents.none'), icon: <PlatformIcon id="none" label={t('settings.agents.none')} /> },
  ];
  // 숨겨 둔 탭으로 돌아올 때마다 AI 상태를 다시 읽습니다(다른 탭에 있는 동안 설치·로그인이 바뀌었을 수 있음).
  useEffect(() => { if (shown) load(false); }, [shown]);
  // 기본 플랫폼은 봇의 기본 플랫폼과 같은 값이에요(docs/features.md "봇"): 서버(bot.platform)에도 두어 내 다른 Mac·폰과 같고,
  // 고정하지 않은 대화의 봇 플랫폼도 함께 바뀌어요. 옛 서버(features.botPlatform 없음)면 이 Mac 에만 둬요.
  const setDefault = (id) => {
    onPrefs({ defaultAi: id });
    window.room.api('PUT', '/api/me/bot', { platform: id === 'none' ? 'none' : id }).catch((e) => onToast?.(e.message || t('settings.bot.platformFailed'), null, 'error'));
  };
  const agMatch = (a) => !agq.trim() || `${a.label} ${a.id} ${a.cmd || ''} ${a.maker || ''}`.toLowerCase().includes(agq.trim().toLowerCase());
  // ids: 방금 연결한 것. 다시 확인하는 동안 [연결] 단추로 돌아가 보이지 않게 그 줄부터 연결된 것으로 바꿔요
  const markOn = (ids) => setCheck((c) => (c && !c.failed ? { ...c, ...Object.fromEntries(ids.map((id) => [id, { ...c[id], connected: true, available: true, login: 'ok' }])) } : c));
  const reload = (ids) => {
    if (Array.isArray(ids) && ids.length) markOn(ids);
    return load(true);
  };
  const connectAll = async () => {
    let done = [];
    const off = window.room.onAiReady?.((id) => markOn([id])); // 끝난 것부터 하나씩 연결됨으로
    try {
      done = (await window.room.connectLocalAgents('all')).connected;
      if (!done.length) onToast?.(t('settings.agents.noLogins'), null, 'note');
    } finally { off?.(); reload(done); }
  };
  return (
    <>
      <PullRefresh pull={pull} />
      <h2>{t('settings.nav.ai')}</h2>
      {/* 1. 기본값: 가장 자주 바꾸는 것이라 맨 위 */}
      <div className="set-group agent-group">
        <div className="agent-group-title">{t('settings.agents.defaults')}</div>
        <div className="set-rows">
          <div className="set-row">
            <SetTitle title={t('settings.agents.platform')} desc={t('settings.agents.platformDesc')} />
            {/* 고를 것이 늘어도 한 줄에 맞게 드롭다운으로 둡니다. */}
            <Select size="sm" className="set-select" aria-label={t('settings.agents.platform')} disabled={!known} value={aiChoices.some((row) => row.value === defaultChoice) ? defaultChoice : 'none'} onChange={setDefault} options={aiChoices} />
          </div>
          <div className="set-row default-folder-row stack">
            <SetTitle title={t('settings.agents.folder')} />
            <DefaultFolderField compact value={prefs.defaultFolder || ''} onChange={async (folder) => (await onPrefs({ defaultFolder: folder })) ? true : false} />
          </div>
          {/* 보기 방식: 에이전트 탭·채널 작업 공간의 끝난 작업(이 Mac 하나에 한 값, 대화의 ⌃O 와 같은 값). 폰 설정 › 에이전트 › 보기 방식과 같은 말 */}
          <div className="set-row">
            <SetTitle title={t('ai.view.title')} />
            <Seg cols={VIEW_MODES.length} aria-label={t('ai.view.title')} value={aiView} onChange={(m) => setAiView(m)} options={VIEW_MODES.map((m) => ({ value: m, label: t(`ai.view.${m}`) }))} />
          </div>
        </div>
      </div>
      <div className="set-agfind"><label className="search-field"><Icon.Search size={16} /><input value={agq} placeholder={t('settings.agents.searchPh')} aria-label={t('settings.agents.searchLabel')} onChange={(e) => setAgq(e.target.value)} /></label></div>
      {checkError && <FailRow local onRetry={() => load(true)} />}
      {/* 검색에 맞는 에이전트가 하나도 없으면 두 묶음 대신 한 줄 안내(빈 카드 두 개가 선처럼 남았음, round 5) */}
      {agq.trim() && !chatAgents().some(agMatch) && !terminalAgents().some(agMatch) ? <div className="set-rows agent-none"><div className="set-row"><span className="hint">{t('settings.agents.noMatch', { query: agq.trim() })}</span></div></div> : <>
      {/* 2. 대화로 쓰는 에이전트: Claude·Codex 와 ACP 로 붙는 CLI(Orca 의 목록). 설치·로그인한 것만 연결돼요. */}
      <AgentGroup title={t('settings.agents.chatTitle')} hint={t('settings.agents.chatHint')} action={<BusyButton className="btn sm text agent-group-action" onClick={connectAll}>{t('settings.agents.connectAll')}</BusyButton>}
        agents={chatAgents().filter(agMatch)} search={!!agq.trim()} check={check} defaultChoice={defaultChoice} tools={tools} onReload={reload} onSetDefault={setDefault} onToast={onToast} />
      {/* 3. 터미널로 여는 에이전트: ACP 를 내지 않는 CLI. 새 대화에서 고르면 그 폴더의 터미널 탭으로 열려요. */}
      <AgentGroup title={t('settings.agents.termTitle')} collapsed
        agents={terminalAgents().filter(agMatch)} search={!!agq.trim()} check={check} defaultChoice={defaultChoice} tools={tools} onReload={reload} onSetDefault={setDefault} onToast={onToast} />
      </>}
      {/* 4. 에이전트 작업: 에이전트가 일하는 방식(작업 공간 탭에서 옮김, U-075). 한도가 풀리면 자동으로 이어서 하기(소유자 결정 2: 기본 켬) · 보조 에이전트 진행 요약(소유자 결정 1: 기본 켬), 설계 agent-visibility */}
      <div className="set-group agent-group">
        <div className="agent-group-title">{t('settings.rules.agentWork')}</div>
        <div className="set-rows">
          <div className="set-row">
            <SetTitle title={t('settings.rules.autoResume')} />
            <Toggle checked={prefs.aiAutoResume !== false} onChange={(v) => onPrefs({ aiAutoResume: v })} label={t('settings.rules.autoResume')} />
          </div>
          <div className="set-row">
            <SetTitle title={t('settings.rules.taskSummaries')} desc={t('settings.rules.taskSummariesDesc')} />
            <Toggle checked={prefs.aiTaskSummaries !== false} onChange={(v) => onPrefs({ aiTaskSummaries: v })} label={t('settings.rules.taskSummaries')} />
          </div>
        </div>
      </div>
    </>
  );
}
// 질문 조사 한도 한 줄: 숫자를 고치고 칸을 벗어나면 저장합니다(Esc 로 설정을 닫을 때도).
function LimitRow({ title, value, min, max, unit, raiseAsks = false, onSave }) {
  const { t } = useT();
  const [text, setText] = useState(String(value));
  const [bad, setBad] = useState(false);
  const noteId = useId();
  useEffect(() => { setText(String(value)); setBad(false); }, [value]);
  const sent = useRef(null); // 저장하는 중인 것 { n, done }(칸을 떠나 저장한 뒤 답이 오기 전에 창이 닫혀도 확인 창을 두 번 띄우지 않게)
  // → 저장했거나 저장할 것이 없으면 true
  const commit = async () => {
    const n = Math.round(Number(text));
    // 벗어난 값은 말없이 되돌리지 않아요: 적은 글을 두고 칸 아래에 범위를 알려요(MA7-07). 비우고 나가면 원래 값으로.
    if (!text.trim()) { setText(String(value)); return true; }
    if (!Number.isFinite(n) || n < min || n > max) { setBad(true); return false; }
    setText(String(n));
    if (n === value) return true;
    if (n === sent.current?.n) return sent.current.done;
    const going = { n, done: send(n) };
    sent.current = going;
    try { return await going.done; } finally { if (sent.current === going) sent.current = null; }
  };
  // 한도를 올리는 쪽은 메인 프로세스의 확인 창을 거칩니다. 취소하면 원래 값으로 돌아갑니다.
  const send = async (n) => {
    const saved = await onSave(n);
    if (saved !== n) setText(String(saved ?? value));
    return saved !== undefined;
  };
  const raises = raiseAsks && Number(text) > value;
  // 앱을 끄는 중이면 올리는 한도는 보내지 않아요(확인 창에 답할 수 없어요)
  useLeaveSave((quitting) => (text === String(value) || (quitting && raises) ? undefined : commit()));
  return (
    <div className="set-row">
      <div className="set-title-wrap"><SetTitle title={title} />{bad ? <small id={noteId} className="set-err" role="alert">{t('settings.rules.limitBad', { min, max })}</small> : <p id={noteId} className="set-row-desc">{t('settings.rules.limitRange', { min, max })}</p>}</div>
      <span className="limit-input" data-autosave={(!bad && !raises) || undefined}><input className="input" type="number" inputMode="numeric" min={min} max={max} aria-label={title} aria-describedby={noteId} aria-invalid={bad || undefined} value={text} onChange={(e) => { setText(e.target.value); setBad(false); }} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} /><span className="hint">{unit}</span></span>
    </div>
  );
}


// 설정 › 봇: 내 봇의 이름(별칭), 다른 사람이 내 봇 부르기(기본값), 사용 기록.
// 별칭은 서버(/api/me/bot)에, 남이 부르기 기본값은 계정 설정(bot)에 두어 Mac·폰이 같이 써요. 대화마다는 대화 정보에서 따로 정해요.
// 사용 기록은 다른 사람이 내 봇을 부른 횟수(서버 bot_calls, 지난 30일)예요. 횟수를 제한하지는 않아요.
// 사용 기록의 가로 막대(가장 큰 값을 한 줄 가득으로)
function UsageBars({ items: given }) {
  const { t } = useT();
  const items = given.filter((x) => x.n > 0); // 고른 기간에 부르지 않은 사람·채널은 0회 줄로 남기지 않아요
  const max = Math.max(1, ...items.map((x) => x.n));
  if (!items.length) return <p className="hint">{t('settings.bot.noneInRange')}</p>;
  // 막대는 견줄 것이 둘 이상일 때만(하나뿐이면 늘 꽉 차 뜻이 없어요, DM-82)
  return <ul className={`set-bars${items.length > 1 ? '' : ' one'}`}>{items.map((x) => <li key={x.key}><span className="set-bn">{x.name}</span>{items.length > 1 ? <span className="set-bar"><i style={{ width: `${(x.n / max) * 100}%` }} /></span> : null}<span className="set-bv">{t('settings.bot.times', { n: x.n })}</span></li>)}</ul>;
}

// 길어서 기본으로 접어 두는 구역(봇 기억·안전 실행 상태, 2026-12 글라스 개편 소유자 승인 제안): 제목 줄을 누르면 펼쳐요. sum: 접힌 동안 제목 옆 한 줄 요약.
// 펼쳤을 때 안쪽이 화면 아래에 가려 있으면 보이게 부드럽게 올려요(맨 아래 '봇 기억'·'내 방식'을 눌러도 아무 일 없어 보였음).
function SetFold({ title, sum = '', className = '', children }) {
  return (
    <details className={`set-fold${className ? ` ${className}` : ''}`} onToggle={revealFold}>
      <summary><h3>{title}</h3>{sum ? <span className="set-fold-sum">{sum}</span> : null}<Icon.Right size={14} /></summary>
      {children}
    </details>
  );
}

function BotSettings({ user, onToast, onDirty }) {
  const { t } = useT();
  const supported = user?.features?.personalBot === true; // 옛 서버는 별칭·사용 기록 경로가 없어요
  const [bot, setBot] = useState(null); // { alias, defaultName, name }
  const [alias, setAlias] = useState('');
  const [aliasError, setAliasError] = useState('');
  const [saving, setSaving] = useState(false);
  const [range, setRange] = useState(30); // 사용 기록 기간(7·30일)
  const typing = useRef(false); // 저장하지 않은 별칭이 있으면 다시 읽어도 적던 글을 두어요(PA7-09)
  const [usage, setUsage] = useState(null); // null 불러오는 중 · { error } · 서버 묶음
  // pulled: 당겨서 새로 고침이면 실패를 던져 짧은 알림 줄로(보이던 사용 기록은 그대로)
  const load = useCallback(async (pulled = false) => {
    if (!supported) return;
    try {
      const [b, u] = await Promise.all([window.room.api('GET', '/api/me/bot'), window.room.api('GET', '/api/me/bot/usage')]);
      setBot(b.bot);
      if (!typing.current) setAlias(b.bot.alias || '');
      setUsage(u);
    } catch (e) {
      if (pulled) throw e;
      setUsage({ error: e.message || t('settings.bot.usageFailed') });
    }
  }, [supported, t]);
  useEffect(() => { void load(); }, [load]);
  const pull = usePullRefresh(() => load(true), { disabled: !supported });
  const saveAlias = async () => {
    const next = cleanAlias(alias);
    const problem = aliasProblem(next, t);
    if (problem) { setAliasError(problem); return; }
    if (next === (bot?.alias || '')) return;
    setSaving(true);
    setAliasError('');
    try {
      const r = await window.room.api('PUT', '/api/me/bot', { alias: next });
      setBot(r.bot);
      setAlias(r.bot.alias || '');
    } catch (e) {
      setAliasError(e.message || t('settings.bot.aliasFailed'));
    } finally {
      setSaving(false);
    }
  };
  // 저장하지 않은 것(별칭·봇 기억·내 방식)이 있으면 다른 메뉴로 가거나 설정을 닫기 전에 물어요(계정 탭과 같게)
  const [memDirty, setMemDirty] = useState([]); // 고치는 중인 채널 번호들(여러 채널을 번갈아 고쳐도 적던 글이 남게)
  const [styleDirty, setStyleDirty] = useState(false);
  const aliasDirty = !!bot && cleanAlias(alias) !== (bot.alias || '');
  typing.current = aliasDirty;
  const dirty = aliasDirty || memDirty.length > 0 || styleDirty;
  useEffect(() => { onDirty?.(dirty); }, [dirty]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onDirty?.(false), []); // eslint-disable-line react-hooks/exhaustive-deps
  const defaultName = defaultBotName(botOwnerName(user), t);
  const people = usage?.people || [];
  const rooms = usage?.rooms || [];
  // 방 기억이 있는 대화(서버의 목록, 내용 없이). 누르면 그 대화의 기억을 펼쳐 보고 고쳐요.
  const memoryOn = user?.features?.sealed === true;
  const [memRooms, setMemRooms] = useState(null);
  const [memOpen, setMemOpen] = useState(0);
  const loadMemRooms = () => window.room.botMemoryRooms().then(setMemRooms).catch(() => setMemRooms({ error: true }));
  useEffect(() => { if (memoryOn) void loadMemRooms(); }, [memoryOn]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <PullRefresh pull={pull} />
      <h2>{t('settings.nav.bot')}</h2>
      {/* 옛 서버(별칭 경로 없음)에서는 이름 묶음을 보이지 않아요 */}
      {supported && (
        <>
          <h3>{t('settings.bot.name')}</h3>
          <div className="set-rows">
            <div className="set-row bot-alias-row">
              <SetTitle title={t('settings.bot.cAlias')} />
              <span className="bot-alias-edit">
                <input className="input" value={alias} maxLength={BOT_ALIAS_MAX + 10} placeholder={defaultName} aria-label={t('settings.bot.cAlias')} aria-invalid={!!aliasError || undefined}
                  disabled={!bot || saving} onChange={(e) => { setAlias(e.target.value); setAliasError(''); }}
                  onKeyDown={(e) => { if (e.nativeEvent.isComposing || e.keyCode === 229) return; if (e.key === 'Enter') { e.preventDefault(); void saveAlias(); } }} />
                <BusyButton className="btn sm" busy={saving} busyText={t('settings.bot.saving')} disabled={!bot || cleanAlias(alias) === (bot?.alias || '')} onClick={saveAlias}>{t('common.save')}</BusyButton>
              </span>
            </div>
            {aliasError ? <ErrorLine text={aliasError} /> : <small className="set-aliaspv"><Avatar ai size="sm" />{tSlots(t, 'settings.bot.aliasPreview', { name: <b className="set-accent-name">@{bot?.alias || defaultName}</b> })}</small>}
          </div>
        </>
      )}
      {/* 기본 플랫폼은 설정 › 에이전트 연결 한 곳에서 보고 바꿔요(점검 Mac 설정 009, 013) */}
      {supported && (
        <>
          <h3>{t('settings.bot.cUsage')}{usage && !usage.error && <span className="set-h3-right"><Seg aria-label={t('settings.bot.range')} value={String(range)} onChange={(v) => setRange(Number(v))} options={[{ value: '7', label: t('settings.bot.last7') }, { value: '30', label: t('settings.bot.days30') }]} /></span>}</h3>
          {!usage ? <p className="hint" role="status"><LoadingText text={t('settings.bot.usageLoading')} /></p>
            : usage.error ? <div className="set-rows"><FailRow className="set-row" onRetry={() => load()} /></div>
              : (!usage.days30 && !usage.referee?.n30 && !usage.chain?.n30) ? <div className="set-rows"><div className="set-row"><span className="hint">{t('settings.bot.usageNone')}</span></div></div>
              : (
                <>
                  <div className="set-stats">
                    {[[t('settings.bot.statCalls'), usage.days7, usage.days30], [t('settings.bot.statReferee'), usage.referee?.n7 || 0, usage.referee?.n30 || 0], [t('settings.bot.cChainUsage'), usage.chain?.n7 || 0, usage.chain?.n30 || 0]].map(([label, n7, n30]) => (
                      <div key={label}><small>{label}</small><b>{num(range === 7 ? n7 : n30)}<em>{t('settings.bot.unit', { n: range === 7 ? n7 : n30 })}</em></b></div>
                    ))}
                  </div>
                  {(people.length > 0 || rooms.length > 0) && (
                    <div className="set-usage">
                      <div><h6>{t('settings.bot.callers')}</h6><UsageBars items={people.map((p) => ({ key: p.userId, name: p.name || t('settings.bot.unknown'), n: range === 7 ? p.n7 : p.n30 }))} /></div>
                      <div><h6>{t('settings.bot.channels')}</h6><UsageBars items={rooms.map((r) => ({ key: r.roomId, name: r.title == null ? t('settings.bot.leftRoom', { room: roomWord(r, '', t), dm: !!r.dm }) : r.dm ? t('settings.bot.dm') : r.title, n: range === 7 ? r.n7 : r.n30 }))} /></div>
                    </div>
                  )}
                </>
              )}
        </>
      )}
      {/* 접는 줄 셋은 다른 묶음처럼 카드 하나 안에(맨줄이라 만들다 만 것 같았어요, 2026-12-28 소유자 눈 14) */}
      <div className="set-rows set-folds">
      <IsolationTable onToast={onToast} />
      {memoryOn && (
        <SetFold title={t('settings.bot.cMemory')} sum={Array.isArray(memRooms) && memRooms.length ? t('settings.bot.foldRooms', { n: memRooms.length }) : ''}>
          <SetDesc className="bot-usage-sub" label={t('settings.bot.cMemory')} text={t('settings.bot.cMemoryHelp')} />
          {!memRooms ? <p className="hint" role="status"><LoadingText text={t('settings.bot.memLoading', { name: t('settings.bot.cMemory') })} /></p>
            : memRooms.error ? <div className="set-rows"><FailRow className="set-row" onRetry={loadMemRooms} /></div>
              : !memRooms.length ? <div className="set-rows"><div className="set-row"><span className="hint">{t('settings.bot.memNone', { name: t('settings.bot.cMemory') })}</span></div></div>
                : (
                  <div className="set-rows bot-memory-rooms">
                    {memRooms.map((r) => (
                      <div key={r.roomId} className="set-row bot-memory-room">
                        <button type="button" className="set-row-btn" aria-expanded={memOpen === r.roomId} onClick={() => setMemOpen(memOpen === r.roomId ? 0 : r.roomId)}>
                          <Icon.Chevron size={14} open={memOpen === r.roomId} /><span className="grow">{r.title || unnamed(r.dm, t)}</span><span className="hint">{whenText(r.updatedAt)}</span>
                        </button>
                        {/* 적던 글이 있으면 접어도 지우지 않고 숨겨만 둬요 */}
                        {(memOpen === r.roomId || memDirty.includes(r.roomId)) && <div hidden={memOpen !== r.roomId}><BotMemoryEditor roomId={r.roomId} room={r.dm} onToast={onToast} onDirty={(on) => setMemDirty((ids) => (on ? [...ids.filter((id) => id !== r.roomId), r.roomId] : ids.filter((id) => id !== r.roomId)))} /></div>}
                      </div>
                    ))}
                  </div>
                )}
        </SetFold>
      )}
      <MyStyleSettings onToast={onToast} onDirty={setStyleDirty} />
      </div>
    </>
  );
}

// 접힌 안전 실행 상태 제목 옆 한 줄: 확인한 플랫폼 수 / 전체(설치된 것)
const isolationSummaryLine = (rows, t) => { const inst = (rows || []).filter((r) => r.state !== 'missing'); return inst.length ? t('settings.isolation.foldSum', { ok: inst.filter((r) => r.state === 'ok').length, n: inst.length }) : ''; };
// 안전 실행 상태 표(설정 › 봇 › 안전 실행 상태, docs/ACP.md "안전 실행"): 대화 플랫폼마다 이 Mac 에서 안전 실행을 확인했는지.
// [안전 실행 확인]은 그 플랫폼을 실제로 격리해 돌려 봐요(홈의 가짜 비밀 읽기·셸 실행 거절, 정상 답 받기). 플랫폼 판이 바뀌면 "다시 확인 필요"가 돼요.
// 묻기 칸(ACP 줄만): 안전 실행을 확인한 에이전트가 AI에게 묻기에 사용할 수 있는지(도구를 묻지 않고 쓰는지 본 결과)와 Mac 이 준 까닭
const askLine = (r, t) => (r.ask === 'blocked' ? (r.askWhy || t('settings.isolation.askBlocked')) : '');
function IsolationTable({ onToast }) {
  const { t } = useT();
  const [state, setState] = useState(null); // { supported, rows } | { error }
  const [unblock, setUnblock] = useState(null); // 막힘 풀기 확인 중인 줄
  const [menu, setMenu] = useState(null); // 줄의 ⋯ 메뉴 { row, el }
  const [said, setSaid] = useState(''); // [모두 확인]의 결과
  const load = useCallback(() => window.room.isolationList().then(setState).catch((e) => setState({ error: e.message || t('settings.isolation.loadFailed') })), [t]);
  useEffect(() => { void load(); return window.room.onIsolation?.((d) => setState((cur) => ({ ...(cur || {}), rows: d.rows }))); }, [load]);
  const [all, setAll] = useState(null); // [모두 확인] 진행: { done, total }
  // quiet: [모두 확인] 안에서는 줄마다의 알림을 띄우지 않고 끝에 한 번만 알려요. 결과 { ok } 를 돌려줘요.
  const check = async (row, { quiet = false } = {}) => {
    let ok = false;
    let why = '';
    try {
      const r = await window.room.isolationCheck(row.id);
      ok = r?.state === 'ok';
      why = ok ? '' : r?.why || '';
      if (!quiet && !ok) onToast?.(t('settings.isolation.checkFailed', { name: row.name, why: r?.why || '' }), null, 'error');
    } catch (e) {
      why = e.message || t('settings.isolation.checkError');
      if (!quiet) onToast?.(why, null, 'error');
    }
    await load();
    return { ok, why };
  };
  // [모두 확인]: 설치된 플랫폼을 하나씩 차례로 확인해요(실제 에이전트를 격리해 돌리는 일이라 동시에 돌리지 않음).
  const checkAll = async () => {
    const targets = isolationCheckTargets(state?.rows, order.current);
    if (!targets.length) return;
    const results = [];
    setSaid('');
    setAll({ done: 0, total: targets.length });
    try {
      for (const row of targets) {
        const { ok, why } = await check(row, { quiet: true });
        results.push({ name: row.name, ok, why });
        setAll({ done: results.length, total: targets.length });
      }
    } finally { setAll(null); }
    setSaid(isolationSummary(results, t)); // 알림이 목록 위 줄을 가리지 않게 목록 바로 위 한 줄로(DM-81)
  };
  // 다른 확인이 돌고 있으면 [모두 확인]·줄 단추를 막아 서로 다른 플랫폼 확인이 동시에 돌지 않게 해요(메인은 같은 플랫폼만 하나로 묶음).
  const busy = !!all || isolationBusy(state?.rows);
  const hasTargets = !!state?.rows && state.supported !== false && isolationCheckTargets(state.rows).length > 0;
  const canAll = hasTargets && !busy;
  const release = async (row) => {
    try {
      await window.room.isolationUnblock(row.id);
    } catch (e) { onToast?.(e.message || t('settings.isolation.unblockFailed'), null, 'error'); await load(); return; }
    await check(row); // 풀고 나면 바로 다시 확인해요(예전에는 [안전 실행 확인]을 누르라고 말로 시켰어요, D-24)
  };
  // 줄 차례는 처음 보인 그대로: 확인하는 중·실패로 바뀔 때마다 줄이 오르내리면 누르려던 ⋯ 가 다른 줄로 바뀌어요
  const order = useRef([]);
  if (!order.current.length) order.current = isolationRows(state?.rows).map((r) => r.id);
  const sorted = isolationRows(state?.rows, order.current);
  const rows = sorted.filter((r) => r.state !== 'missing');
  const missing = sorted.filter((r) => r.state === 'missing');
  const isoLabel = { ok: t('settings.isolation.stateOk'), stale: t('settings.isolation.stateStale'), failed: t('settings.isolation.stateFailed'), unknown: t('settings.isolation.stateUnknown'), checking: t('settings.isolation.stateChecking') };
  return (
    <>
      <SetFold title={t('settings.isolation.title')} sum={state?.rows ? isolationSummaryLine(state.rows, t) : ''}>
      {/* 표 바로 위 줄: 왼쪽 설명 · 오른쪽 [모두 확인](에이전트 연결의 묶음 제목 줄과 [모두 연결]처럼, 2026-12-16 소유자) */}
      <div className="set-fold-head">
        <SetDesc className="bot-usage-sub" label={t('settings.isolation.title')} text={t('settings.isolation.help')} />
        {(hasTargets || all) && <BusyButton className="btn sm text set-fold-head-act" busy={!!all} busyText={all ? t('settings.isolation.checkingAll', { done: all.done, total: all.total }) : ''} disabled={!canAll && !all} onClick={checkAll}>{t('settings.isolation.checkAll')}</BusyButton>}
      </div>
      {!state ? <p className="hint" role="status"><LoadingText text={t('settings.isolation.loading')} /></p>
        : state.error ? <div className="set-rows"><FailRow local className="set-row" onRetry={load} /></div>
          : (
            <>
            {said && <p className="set-row-desc isolation-said selectable" role="status">{sentenceLines(said)}</p>}
            <div className="set-rows isolation-table">
              {state.supported === false && <div className="set-row"><span className="hint warn">{t('settings.isolation.unsupported')}</span></div>}
              {rows.map((r) => (
                <div key={r.id} className={`set-row isolation-row ${r.state}`}>
                  <span className="isolation-icon" aria-hidden="true"><AgentIcon icon={agentIconOf(r.id)} label={r.name} size={18} /></span>
                  <SetTitle title={r.name} desc={r.state === 'failed' ? r.why : [r.version ? t('settings.isolation.versionAt', { version: r.version, at: r.at ? whenText(r.at) : '' }) : '', askLine(r, t)].filter(Boolean).join(' · ') || undefined} />
                  <span className={`isolation-state ${r.state}`} role="status">{isoLabel[r.state] || isoLabel.unknown}</span>
                  <button type="button" className="icon-btn" aria-label={t('settings.agents.menuFor', { name: r.name })} aria-haspopup="menu" aria-expanded={menu?.row.id === r.id} onClick={(e) => setMenu({ row: r, el: e.currentTarget })}><Icon.More size={16} /></button>
                </div>
              ))}
              {/* 설치하지 않은 것은 확인할 수 없으니 단추 없이 한 줄로 접어 둬요(DM-81) */}
              {missing.length > 0 && (
                <details className="isolation-missing">
                  <summary>{t('settings.isolation.missingN', { n: missing.length })}<Icon.Right size={14} /></summary>
                  <ul>{missing.map((r) => <li key={r.id}><AgentIcon icon={agentIconOf(r.id)} label="" size={14} />{r.name}</li>)}</ul>
                </details>
              )}
            </div>
            </>
          )}
      {menu && (
        <Menu anchor={menu.el} align="right" onClose={() => setMenu(null)} width={220}>
          <MenuItem icon={<Icon.Shield size={15} />} disabled={menu.row.state === 'checking' || state.supported === false || busy} onClick={() => { const { row } = menu; setMenu(null); void check(row); }}>{t('settings.isolation.check')}</MenuItem>
          {menu.row.liveBlocked && <MenuItem icon={<Icon.Lock size={15} />} onClick={() => { setUnblock(menu.row); setMenu(null); }}>{t('settings.isolation.unblock')}</MenuItem>}
        </Menu>
      )}
      {unblock && <Confirm title={t('settings.isolation.askUnblock', { name: unblock.name })} confirmLabel={t('settings.isolation.unblock')} danger onClose={() => setUnblock(null)} onConfirm={async () => { const row = unblock; setUnblock(null); await release(row); }} />}
      </SetFold>
    </>
  );
}

// 작업 공간과 봇이 하는 일의 설정: 올리기 전 확인, 질문 조사 방식, 조사 한도. (설정 › 작업 공간)
// 설정 줄의 제목. help 는 이름만으로 드러나지 않는 줄에만 넘깁니다(제목 옆 ? 말풍선, ui.jsx 의 HelpTip).
// desc: 이름 아래 늘 보이는 한 줄 설명(켜고 끄면 무엇이 달라지는지). 긴 설명만 help(? 말풍선)에 둡니다(점검: 설명이 ? 에만 있어 차이를 알기 어려웠음).
// warn: 설명 줄을 주의 색으로(켜 두면 위험한 것을 늘 보이게).
function SetTitle({ title, value, help, desc, warn = false }) {
  const { line, more } = splitDesc(desc);
  const tip = [more, help].filter(Boolean).join('\n\n');
  const head = <div className="set-title"><b>{title}</b>{value ? <small className="set-title-value">{value}</small> : null}{tip && <HelpTip label={title} text={tip} />}</div>;
  return line ? <div className="set-title-wrap">{head}<p className={`set-row-desc one${warn ? ' warn' : ''}`} title={typeof line === 'string' ? line : undefined}>{line}</p></div> : head;
}

// 묶음 제목 아래 설명: 한 줄 + 남은 설명은 ⓘ 말풍선
// 말풍선 단추는 마지막 낱말과 붙여 둬요: 줄이 꽉 차도 ? 하나만 다음 줄로 떨어지지 않게(소유자 29).
function SetDesc({ text, label, className = '' }) {
  const { line, more } = splitDesc(text);
  if (!more) return <p className={`set-row-desc one ${className}`.trim()}>{line}</p>;
  const tip = <HelpTip label={label} text={more} />;
  const cut = typeof line === 'string' ? line.lastIndexOf(' ') + 1 : -1;
  return <p className={`set-row-desc one ${className}`.trim()}>{cut < 0 ? <>{line}{tip}</> : <>{line.slice(0, cut)}<span className="tip-glue">{line.slice(cut)}{tip}</span></>}</p>;
}

// 질문 조사 때 채널 최근 메시지 참고 허용은 서버 전체 설정이라 관리자에게만, 작업 공간 탭의 '관리' 묶음으로 보여요.
function ContextAllowedRow({ onToast }) {
  const { t } = useT();
  const [on, setOn] = useState(null);
  useEffect(() => { window.room.api('GET', '/api/admin/settings').then((r) => setOn('questionContextAllowed' in (r.settings || {}) ? !!r.settings.questionContextAllowed : null)).catch(() => {}); }, []);
  if (on === null) return null;
  async function change(v) {
    try {
      const r = await window.room.api('PATCH', '/api/admin/settings', { questionContextAllowed: v });
      setOn(!!r.settings?.questionContextAllowed);
    } catch (e) { onToast?.(e.message, null, 'error'); }
  }
  return (
    <>
      <h3>{t('settings.rules.adminGroup')}</h3>
      <div className="set-rows">
        <div className="set-row">
          <SetTitle title={t('settings.users.context')} />
          <Toggle checked={on} onChange={change} label={t('settings.users.context')} />
        </div>
      </div>
    </>
  );
}

function AiRules({ prefs, onPrefs, admin = false, onToast, focus = '' }) {
  const { t } = useT();
  const limitsRef = useRef(null); // 한도 알림의 [설정 열기]로 왔으면 접힌 고급을 펼쳐 한도 줄로 내려요
  useEffect(() => { if (focus === 'limits') limitsRef.current?.scrollIntoView?.({ block: 'center' }); }, [focus]);
  const limits = prefs.limits || { perAskerPerHour: 10, totalPerHour: 30, concurrent: 2 };
  const setLimit = async (key, n) => (await onPrefs({ limits: { ...limits, [key]: n } }))?.limits?.[key];
  // 자주 바꾸는 것만 펼쳐 두고, 드물게 바꾸는 보안·한도 항목은 "고급"으로 접어 둡니다(Codex 설정처럼 꼭 필요한 것 위주).
  return (
    <>
      <h2>{t('settings.nav.rules')}</h2>
      <h3>{t('settings.rules.tasks')}</h3>
      <div className="set-rows">
        <div className="set-row">
          <SetTitle title={t('settings.rules.review')} desc={flowStartText(t).reviewShareHelp} />
          <Toggle checked={!!prefs.reviewBeforeShare} onChange={(v) => onPrefs({ reviewBeforeShare: v })} label={t('settings.rules.reviewLabel')} />
        </div>
        <div className="set-row">
          <SetTitle title={t('settings.rules.auto')} />
          <Toggle checked={!!prefs.aiAutoAnswer} onChange={(v) => onPrefs({ aiAutoAnswer: v })} label={t('settings.rules.auto')} />
        </div>
        <div className="set-row">
          <SetTitle title={t('settings.rules.flow')} desc={t('settings.rules.flowDesc')} />
          <Toggle checked={prefs.flowAutoJoin !== false} onChange={(v) => onPrefs({ flowAutoJoin: v })} label={t('settings.rules.flow')} />
        </div>
        {/* 게임 심판 허용은 설정 › 봇 › 다른 사람이 내 봇 부르기로 옮겼어요. 자동 이어서 하기·진행 요약은 에이전트 연결 › 에이전트 작업으로(U-075). */}
      </div>
      {/* AI에게 묻기는 검색 창의 기능이라 '검색' 묶음으로(U-075) */}
      <h3>{t('settings.rules.search')}</h3>
      <div className="set-rows">
        <div className="set-row">
          <SetTitle title={t('settings.rules.askAi')} desc={t('settings.rules.askAiDesc')} />
          <Toggle checked={prefs.askAi !== false} onChange={(v) => onPrefs({ askAi: v })} label={t('settings.rules.askAi')} />
        </div>
      </div>
      <h3>{t('settings.rules.phone')}</h3>
      <div className="set-rows">
        <div className="set-row">
          <SetTitle title={t('settings.rules.remote')} desc={t('settings.rules.remoteDesc')} />
          <Toggle checked={prefs.remoteAi !== false} onChange={(v) => onPrefs({ remoteAi: v })} label={t('settings.rules.remote')} />
        </div>
        <div className="set-row">
          <SetTitle title={t('settings.rules.remoteApprove')} />
          <Toggle checked={prefs.remoteApprovals !== false} disabled={prefs.remoteAi === false} onChange={(v) => onPrefs({ remoteApprovals: v })} label={t('settings.rules.remoteApprove')} />
        </div>
      </div>
      {admin && <ContextAllowedRow onToast={onToast} />}
      <div className="set-rows set-folds">
      <details className="set-advanced" open={focus === 'limits' || undefined}>
        <summary><Icon.Right size={14} className="set-advanced-chev" />{t('settings.rules.advanced')}<span className="set-advanced-sub">{t('settings.rules.advancedSub')}</span></summary>
        <div className="set-advanced-body">
          <div className="set-rows">
            <div className="set-row">
              <div><SetTitle title={t('settings.rules.mySettings')} />
                <p className="hint warn">{sentenceLines(t('settings.rules.mySettingsWarn'))}</p></div>
              <Toggle checked={!!prefs.investigateWithMySettings} onChange={(v) => onPrefs({ investigateWithMySettings: v })} label={t('settings.rules.mySettings')} />
            </div>
          </div>
          <h3 ref={limitsRef}>{t('settings.rules.limits')}</h3>
          <p className="hint">{sentenceLines(t('settings.rules.limitsHint'))}</p>
          <div className="set-rows">
            <LimitRow title={t('settings.rules.limitAsker')} value={limits.perAskerPerHour} min={1} max={200} unit={t('settings.rules.perHour')} raiseAsks onSave={(n) => setLimit('perAskerPerHour', n)} />
            <LimitRow title={t('settings.rules.limitTotal')} value={limits.totalPerHour} min={1} max={1000} unit={t('settings.rules.perHour')} raiseAsks onSave={(n) => setLimit('totalPerHour', n)} />
            <LimitRow title={t('settings.rules.limitConcurrent')} value={limits.concurrent} min={1} max={4} unit={t('settings.rules.count')} raiseAsks onSave={(n) => setLimit('concurrent', n)} />
            <LimitRow title={t('settings.rules.limitUsage')} value={usageWarnAt(prefs.usageWarnAt)} min={USAGE_WARN_RANGE[0]} max={USAGE_WARN_RANGE[1]} unit="%" onSave={async (n) => (await onPrefs({ usageWarnAt: n }))?.usageWarnAt} />
          </div>
          {/* 게임 심판의 시간당 판정 한도는 없앴어요. 다른 사람이 부른 판정은 설정 › 봇 › 사용 기록에 보여요. */}
        </div>
      </details>
      </div>
    </>
  );
}

// 키워드 알림: 낱말을 칩으로 더하고(Enter·쉼표) 지우면 바로 저장합니다(정리는 메인의 notifyRules.mjs keywordList, 20개까지).
function KeywordRow({ keywords, onPrefs }) {
  const { t } = useT();
  const list = keywords || [];
  const [draft, setDraft] = useState('');
  // 지우기(×)와 입력칸을 벗어날 때의 더하기가 거의 동시에 일어나도 서로의 결과를 덮지 않게, 가장 최근 목록을 ref 에 두고 거기서 이어 저장해요.
  const latest = useRef(list);
  const shown = useRef(list);
  shown.current = list;
  useEffect(() => { latest.current = list; }, [keywords]); // eslint-disable-line react-hooks/exhaustive-deps
  // 저장이 끝나면(실패해도) 화면에 보이는 목록으로 되돌려 맞춰요. → 저장했는지
  const commit = (update) => {
    const next = update(latest.current).slice(0, KEYWORD_MAX);
    latest.current = next;
    return Promise.resolve(onPrefs({ notifyKeywords: next.join(', ') })).then((r) => r !== false, () => false).finally(() => setTimeout(() => { latest.current = shown.current; }, 0));
  };
  const add = (text = draft) => {
    const words = String(text).split(/[,\n]/).map((w) => w.trim().slice(0, KEYWORD_LEN)).filter(Boolean);
    setDraft('');
    if (!words.length) return undefined;
    return commit((cur) => [...cur, ...words.filter((w, i) => !cur.includes(w) && words.indexOf(w) === i)])
      .then((ok) => { if (!ok) setDraft((d) => d || words.join(', ')); return ok; }); // 저장하지 못한 글은 칸에 남겨요
  };
  useLeaveSave(() => add());
  return (
    <div className="set-row stack default-folder-row">
      <SetTitle title={t('settings.notify.keywords')} desc={t('settings.notify.keywordsDesc')} />
      <div className="set-chips" onClick={(e) => e.currentTarget.querySelector('input')?.focus()}>
        {list.map((w) => <span key={w} className="set-chip">{w}<button type="button" aria-label={t('settings.notify.removeWord', { word: w })} onClick={() => commit((cur) => cur.filter((x) => x !== w))}><Icon.Close size={11} /></button></span>)}
        <input className="set-chipin" data-autosave="" aria-label={t('settings.notify.keywords')} disabled={list.length >= KEYWORD_MAX} placeholder={list.length ? t('settings.notify.addWord') : t('settings.notify.wordPh')} value={draft} maxLength={KEYWORD_LEN}
          onPaste={(e) => { const text = e.clipboardData?.getData('text') || ''; if (/[,\n]/.test(text)) { e.preventDefault(); add(`${draft}${text}`); } }}
          onChange={(e) => (/[,\n]/.test(e.target.value) ? add(e.target.value) : setDraft(e.target.value))}
          onKeyDown={(e) => { if (e.nativeEvent.isComposing || e.keyCode === 229) return; if (e.key === 'Enter') { e.preventDefault(); add(); } else if (e.key === 'Backspace' && !draft && latest.current.length) commit((cur) => cur.slice(0, -1)); }}
          onBlur={() => add()} />
      </div>
    </div>
  );
}

// 설정 › 알림: 알림·방해 금지·알림 받는 시간·키워드, Dock.
// 채널별 알림 예외: 알림 방식을 바꾼 채널(대화 메뉴의 "알림 끄기"와 같은 값)을 한곳에 모아 바꿉니다. 다이렉트 메시지는 모으지 않아요.
// 멘션만: 나를 부른 글·질문·키워드만 알려요. 알림 끔: 키워드만 알려요.
function MuteExceptions({ rooms, onRoomMute, onOpenRoomInfo, onToast }) {
  const { t } = useT();
  const list = mutedRooms(rooms);
  const options = muteCandidates(rooms);
  const [menu, setMenu] = useState(null); // { el, id, mode } 줄 메뉴 / { el } 더하기 메뉴
  const [pick, setPick] = useState(null); // 더하기 메뉴에서 고른 채널(방식 고르는 단계)
  const [find, setFind] = useState('');
  const [busy, setBusy] = useState(false);
  const close = () => { setMenu(null); setPick(null); setFind(''); };
  const run = async (id, mode) => { close(); setBusy(true); try { await onRoomMute(id, mode); } finally { setBusy(false); } };
  const shown = options.filter((r) => !find.trim() || r.title.toLowerCase().includes(find.trim().toLowerCase()));
  return (
    <>
      <h3>{t('settings.mute.title')}{list.length > 0 && <span className="set-countchip">{num(list.length)}</span>}</h3>
      <div className="set-rows" data-k="mutes">
        {list.length === 0 && <div className="set-row"><span className="hint">{t('settings.mute.none')}</span></div>}
        {list.map((r) => (
          <div key={r.id} className="set-row set-mute">
            <span className="set-mute-face" aria-hidden="true"><RoomTile id={r.id} title={r.title} size={24} /></span>
            <SetTitle title={r.title} desc={r.mute === 'off' ? t('settings.mute.offDesc') : undefined} />
            <button type="button" className="set-pick" disabled={busy} aria-haspopup="menu" aria-label={t('settings.mute.modeFor', { title: r.title })} onClick={(e) => setMenu({ el: e.currentTarget, id: r.id, mode: r.mute === 'off' ? 'off' : 'mention' })}>{r.mute === 'off' ? <><Icon.BellOff size={13} />{t('settings.mute.off')}</> : <><Icon.At size={13} />{t('settings.mute.mention')}</>}<Icon.Down size={12} /></button>
          </div>
        ))}
        <button type="button" className="set-addline" disabled={busy || !options.length} aria-haspopup="menu" onClick={(e) => setMenu({ el: e.currentTarget })}><Icon.Plus size={14} />{t('settings.mute.add')}</button>
      </div>
      {menu?.id && (
        <Menu anchor={menu.el} align="right" width={200} onClose={close}>
          <div className="menu-label">{t('settings.mute.menuTitle')}</div>
          <MenuItem icon={<Icon.Bell size={15} />} onClick={() => run(menu.id, 'on')}>{t('settings.mute.all')}</MenuItem>
          <MenuItem icon={<Icon.At size={15} />} checked={menu.mode === 'mention'} onClick={() => run(menu.id, 'mention')}>{t('settings.mute.mention')}</MenuItem>
          <MenuItem icon={<Icon.BellOff size={15} />} checked={menu.mode === 'off'} onClick={() => run(menu.id, 'off')}>{t('settings.mute.off')}</MenuItem>
          <div className="menu-sep" role="separator" />
          <MenuItem icon={<Icon.Info size={15} />} onClick={() => { const id = menu.id; close(); onOpenRoomInfo?.(id); }}>{t('settings.mute.openInfo')}</MenuItem>
        </Menu>
      )}
      {menu && !menu.id && !pick && (
        <Menu anchor={menu.el} width={240} onClose={close}>
          <label className="menu-search"><Icon.Search size={14} /><input autoFocus value={find} placeholder={t('settings.mute.search')} aria-label={t('settings.mute.search')} onChange={(e) => setFind(e.target.value)} /></label>
          {shown.map((r) => <MenuItem key={r.id} icon={<RoomTile id={r.id} title={r.title} size={18} />} hint="›" onClick={() => setPick(r)}>{r.title}</MenuItem>)}
          {!shown.length && <div className="menu-empty">{t('nav.group.channel.noMatch', { q: find.trim() })}</div>}
        </Menu>
      )}
      {menu && !menu.id && pick && (
        <Menu anchor={menu.el} width={240} onClose={close}>
          <div className="menu-label">{pick.title}</div>
          <MenuItem icon={<Icon.At size={15} />} onClick={() => run(pick.id, 'mention')}>{t('settings.mute.mention')}</MenuItem>
          <MenuItem icon={<Icon.BellOff size={15} />} onClick={() => run(pick.id, 'off')}>{t('settings.mute.off')}</MenuItem>
          <div className="menu-sep" role="separator" />
          <MenuItem icon={<Icon.Left size={15} />} onClick={() => setPick(null)}>{t('settings.mute.another')}</MenuItem>
        </Menu>
      )}
    </>
  );
}

function Notify({ prefs, onPrefs, rooms, onRoomMute, onOpenRoomInfo, onToast }) {
  const { t } = useT();
  const [testing, setTesting] = useState(false);
  const sendTest = async () => {
    setTesting(true);
    try {
      const r = await window.room.notifyTest();
      if (r?.throttled) return;
      onToast?.(r?.shown ? t('settings.notify.testSent') : t('settings.notify.cantShow'), null, r?.shown ? undefined : 'error');
    } catch (e) { onToast?.(e.message || t('settings.notify.testFailed'), null, 'error'); } finally { setTesting(false); }
  };
  const hours = prefs.notifyHours || { mode: 'off', start: '09:00', end: '18:00' };
  const setHours = (patch) => onPrefs({ notifyHours: { ...hours, ...patch } });
  return (
    <>
      <h2>{t('settings.nav.notify')}</h2>
      <h3>{t('settings.notify.receive')}</h3>
      <div className="set-rows">
        <div className="set-row">
          {/* [시험 알림]은 설명 아래 보조 단추로(MX-023: 토글 바로 왼쪽 회색 글자라 토글 설명처럼 보였음) */}
          <div className="set-title-wrap"><SetTitle title={t('settings.nav.notify')} /><button type="button" className="btn sm set-test-btn" disabled={testing} onClick={sendTest}>{t('settings.notify.test')}</button></div>
          <span className="set-ctl"><Toggle checked={prefs.notifications !== false} onChange={(v) => onPrefs({ notifications: v })} label={t('settings.nav.notify')} /></span>
        </div>
        <div className="set-row">
          <SetTitle title={t('settings.notify.dnd')} desc={t('settings.notify.dndDesc')} />
          <Toggle checked={!!prefs.dnd} onChange={(v) => onPrefs({ dnd: v })} label={t('settings.notify.dnd')} />
        </div>
        <div className="set-row stack">
          <SetTitle title={t('settings.notify.hours')} desc={t('settings.notify.hoursDesc')} help={t('settings.notify.hoursHelp')} />
          {/* '끔'은 '알림을 안 받음'으로 읽혀서(실제 뜻은 시간 제한 없음) '항상'으로 부릅니다. 값(off)은 그대로. */}
          <Seg cols={3} aria-label={t('settings.notify.hours')} value={hours.mode} onChange={(mode) => setHours({ mode })} options={[
            { value: 'off', label: t('settings.notify.always') }, { value: 'weekdays', label: t('settings.notify.weekdays') }, { value: 'daily', label: t('settings.notify.daily') },
          ]} />
        </div>
        {hours.mode !== 'off' && (
          <div className="set-row">
            <SetTitle title={t('settings.notify.range')} desc={hours.start === hours.end ? t('settings.notify.allDay') : undefined} />
            <span className="limit-input">
              <Select size="sm" className="time-select" aria-label={t('settings.notify.start')} value={hours.start} onChange={(v) => setHours({ start: v })} options={timeOptions(hours.start).map((t) => ({ value: t, label: t }))} />
              <span className="hint">~</span>
              <Select size="sm" className="time-select" aria-label={t('settings.notify.end')} value={hours.end} onChange={(v) => setHours({ end: v })} options={timeOptions(hours.end).map((t) => ({ value: t, label: t }))} />
            </span>
          </div>
        )}
        <KeywordRow keywords={prefs.notifyKeywords} onPrefs={onPrefs} />
      </div>
      <h3>Dock</h3>
      <div className="set-rows">
        <div className="set-row">
          <SetTitle title={t('settings.notify.dockBadge')} />
          <span className="set-ctl"><span className="set-dockpv" aria-hidden="true"><AppMark size={28} />{prefs.dockBadge !== false && <b>3</b>}</span><Toggle checked={prefs.dockBadge !== false} onChange={(v) => onPrefs({ dockBadge: v })} label={t('settings.notify.dockBadge')} /></span>
        </div>
        <div className="set-row">
          <SetTitle title={t('settings.notify.dockBounce')} />
          <Toggle checked={prefs.dockBounce !== false} onChange={(v) => onPrefs({ dockBounce: v })} label={t('settings.notify.dockBounce')} />
        </div>
      </div>
      <PhonePush onToast={onToast} />
      <MuteExceptions rooms={rooms} onRoomMute={onRoomMute} onOpenRoomInfo={onOpenRoomInfo} onToast={onToast} />
    </>
  );
}

// 설정 › 알림 › 폰 알림: 내 에이전트 세션의 끝남·나를 기다림과 내 서비스 봇의 확인·멈춤을 폰으로 받을지(서버의 폰 알림 설정, 폰 설정 › 폰 알림과 같은 값).
// 폰 알림 전체가 꺼져 있으면 모든 칸을 흐리게 두고 폰에서 켜라고 알려요. 읽지 못하면 한 줄(누르면 다시 읽음).
function PhonePush({ onToast }) {
  const { t } = useT();
  const [prefs, setPrefs] = useState(null);
  const [failed, setFailed] = useState(false);
  const alive = useRef(true);
  const load = () => Promise.resolve(window.room.agentPushPrefs?.()).then((p) => { if (alive.current && p) { setPrefs(p); setFailed(false); } }, () => { if (alive.current) setFailed(true); });
  useEffect(() => { alive.current = true; void load(); return () => { alive.current = false; }; }, []);
  const save = async (patch) => {
    const before = Object.fromEntries(Object.keys(patch).map((k) => [k, prefs[k]])); // 실패하면 이번에 바꾼 것만 되돌려요(연달아 누른 다른 스위치는 그대로)
    setPrefs((p) => ({ ...p, ...patch }));
    try { setPrefs(await window.room.setAgentPushPrefs(patch)); } catch (e) { setPrefs((p) => ({ ...p, ...before })); onToast?.(e.message || t('nav.app.saveFailed'), null, 'error'); }
  };
  return (
    <>
      <h3>{t('settings.notify.phone')}</h3>
      <div className="set-rows">
        {prefs ? (
          <>
            <div className="set-row">
              <SetTitle title={t('settings.notify.agentDone')} desc={prefs.enabled ? t('settings.notify.agentDoneDesc') : t('settings.notify.phoneOff')} />
              <Toggle checked={prefs.agentDone} disabled={!prefs.enabled} onChange={(v) => save({ agentDone: v })} label={t('settings.notify.agentDone')} />
            </div>
            <div className="set-row">
              <SetTitle title={t('settings.notify.agentNeedsYou')} />
              <Toggle checked={prefs.agentNeedsYou} disabled={!prefs.enabled} onChange={(v) => save({ agentNeedsYou: v })} label={t('settings.notify.agentNeedsYou')} />
            </div>
            {prefs.svcBots === undefined ? null : (
              <div className="set-row">
                <SetTitle title={t('settings.notify.svcBots')} />
                <Toggle checked={prefs.svcBots} disabled={!prefs.enabled} onChange={(v) => save({ svcBots: v })} label={t('settings.notify.svcBots')} />
              </div>
            )}
          </>
        ) : failed ? <FailRow className="set-row" onRetry={load} /> : null}
      </div>
    </>
  );
}

// 설정 › 화면의 글자 크기: 메시지 글자 크기(10~28, 기본 14). 메뉴의 보기와 ⌘− ⌘+ ⌘0 이 바꾸는 값과 같아요(이 Mac에만 저장).
const CHAT_FONT = { min: 10, max: 28, base: 14 };
function useChatFont() {
  const [size, setSize] = useState(CHAT_FONT.base);
  useEffect(() => {
    let alive = true;
    window.room.chatFontGet().then((n) => alive && setSize(n)).catch(() => {});
    const off = window.room.onChatFontSize((n) => alive && setSize(n));
    return () => { alive = false; off(); };
  }, []);
  const step = (command) => window.room.chatFontStep(command).then(setSize).catch(() => {});
  return [size, step];
}

// 미리보기: 간격·링크 카드·글자 크기가 바로 바뀌는 작은 채널 화면
function LookPreview({ compact, link, size, name }) {
  const { t } = useT();
  return (
    <div className="set-pv" aria-hidden="true" style={{ '--pv-gap': `${compact ? 3 : 11}px`, '--pv-z': (size / CHAT_FONT.base).toFixed(3) }}>
      <div className="set-pv-head"><RoomTile id={1} title={t('settings.look.room')} size={18} /><b>{t('settings.look.room')}</b><span>{t('settings.look.members')}</span></div>
      <div className="set-pv-msgs">
        <div className="set-pv-msg"><Avatar id={0} name={t('settings.look.peer')} tone={1} photo={null} size="sm" /><div><b>{t('settings.look.peer')}</b><span className="m">{t('settings.look.time')}</span><p>{tSlots(t, 'settings.look.ask', { name: <span className="set-pv-at">@{name}</span> })}</p>
          {link ? <div className="set-pv-link"><i /><div><b>{t('settings.look.checklist')}</b><small>wiki.example.com</small></div></div> : <p><span className="set-pv-url">wiki.example.com/deploy</span></p>}</div></div>
        <div className="set-pv-msg me"><div><p className="set-pv-bub">{t('settings.look.reply')}</p></div></div>
        <div className="set-pv-msg"><Avatar id={0} name={t('settings.look.bot')} ai size="sm" /><div><b>{defaultBotName(name, t)}</b><span className="m set-pv-plat"><PlatformIcon id="claude" label="Claude Code" size={12} />Claude Code</span><p>{t('settings.look.botReply')}</p><span className="set-pv-btn">{t('settings.look.viewChecklist')}</span></div></div>
      </div>
    </div>
  );
}

// 설정 › 언어(MX-043, 소유자 결정 PR-09): '화면' 안에 있던 언어 고르기를 따로 된 탭으로 옮겼어요(같은 고르기, 폰 설정 첫 목록의 '언어'와 같은 자리).
function LanguageTab({ prefs, onPrefs }) {
  const { t } = useT(); // 언어가 바뀌면 바로 다시 그려짐
  const language = cleanLanguage(prefs.language);
  return (
    <>
      <h2>{t('settings.nav.language')}</h2>
      <div className="set-rows">
        <div className="set-row stack">
          <SlideGroup className="set-ttiles" variant="ring" role="radiogroup" aria-label={t('settings.language.title')}>
            {/* 자동 + 등록된 언어 팩(언어 이름은 팩의 meta.name, 그 언어 글자로). 번역 중인 팩에는 작은 '베타' 표시 */}
            {languageChoices().map(({ value, name, dir, beta }) => (
              <button key={value} type="button" role="radio" aria-checked={language === value} data-lang={value} className={`set-ttile set-lang${language === value ? ' on' : ''}`} onClick={() => onPrefs({ language: value })}>
                {value === 'auto' ? t('settings.mode.system') : <span lang={value} dir={dir}>{name}</span>}
                {beta ? <span className="set-lang-beta">{t('common.languageBeta')}</span> : null}
              </button>
            ))}
          </SlideGroup>
        </div>
      </div>
    </>
  );
}

function Appearance({ prefs, onPrefs, user }) {
  const [fontSize, fontStep] = useChatFont();
  // 테마(밝기·강조색)는 왼쪽 막대의 테마 단추와 같은 부품(components/ThemePicker.jsx)
  const [theme, setTheme] = useTheme(prefs.theme, (next) => onPrefs({ theme: next }));
  const icon = cleanAppIcon(prefs.appIcon);
  const { t } = useT();
  return (
    <>
      <h2>{t('settings.nav.appearance')}</h2>
      <div className="set-look">
      <div className="set-look-c">
      <div className="set-rows">
        <div className="set-row stack">
          <SetTitle title={t('settings.appearance.mode')} />
          <SlideGroup className="set-ttiles set-modes" variant="ring" role="radiogroup" aria-label={t('settings.appearance.mode')}>
            {THEME_MODE_OPTIONS.map((o) => (
              <button key={o.value} type="button" role="radio" aria-checked={theme.mode === o.value} className={`set-ttile${theme.mode === o.value ? ' on' : ''}`} onClick={() => setTheme({ mode: o.value })}>
                <span className="set-tthumb">{o.value === 'system' ? <><i data-m="light" /><i data-m="dark" /></> : <i data-m={o.value} />}</span>{o.label}
              </button>
            ))}
          </SlideGroup>
        </div>
        <div className="set-row stack">
          <SetTitle title={t('settings.accent.label')} value={ACCENT_OPTIONS.find((o) => o.value === theme.accent)?.label} />
          <div className="set-accrow"><AccentPicker value={theme.accent} custom={theme.custom} onChange={setTheme} /></div>
        </div>
        <div className="set-row stack">
          <SetTitle title={t('settings.tint.label')} />
          <Seg cols={2} aria-label={t('settings.tint.label')} value={theme.tint === 'full' ? 'full' : 'point'} onChange={(v) => setTheme({ tint: v })} options={TINT_OPTIONS} />
        </div>
        <div className="set-row stack">
          <SetTitle title={t('settings.appIcon.label')} />
          <SlideGroup className="set-ttiles set-icons" variant="ring" role="radiogroup" aria-label={t('settings.appIcon.label')}>
            {APP_ICON_IDS.map((id) => (
              <button key={id} type="button" role="radio" aria-checked={icon === id} className={`set-ttile${icon === id ? ' on' : ''}`} onClick={() => { if (icon !== id) onPrefs({ appIcon: id }); }}><AppMark size={48} icon={id} />{t(`settings.appIcon.${id}`)}</button>
            ))}
          </SlideGroup>
        </div>
      </div>
      <h3>{t('settings.appearance.channels')}</h3>
      <div className="set-rows">
        <div className="set-row">
          <SetTitle title={t('settings.appearance.compact')} />
          <Toggle checked={prefs.compactChat === true} onChange={(v) => onPrefs({ compactChat: v })} label={t('settings.appearance.compact')} />
        </div>
        <div className="set-row">
          <SetTitle title={t('settings.appearance.linkPreview')} />
          <Toggle checked={prefs.linkPreview !== false} onChange={(v) => onPrefs({ linkPreview: v })} label={t('settings.appearance.linkPreview')} />
        </div>
        <div className="set-row">
          <SetTitle title={t('settings.appearance.media')} />
          <Seg cols={2} aria-label={t('settings.appearance.media')} value={prefs.mediaOriginal === true ? 'original' : 'normal'} onChange={(v) => onPrefs({ mediaOriginal: v === 'original' })} options={[{ value: 'normal', label: t('settings.appearance.mediaNormal') }, { value: 'original', label: t('settings.appearance.mediaOriginal') }]} />
        </div>
        <div className="set-row">
          <SetTitle title={t('settings.appearance.font')} />
          <span className="set-ctl">
            {fontSize !== CHAT_FONT.base && <button type="button" className="btn sm text" onClick={() => fontStep('chatFontReset')}>{t('settings.appearance.reset')}</button>}
            <span className="set-step" role="group" aria-label={t('settings.appearance.font')}>
              <button type="button" className="icon-btn" aria-label={t('settings.appearance.smaller')} title={t('settings.appearance.smaller')} disabled={fontSize <= CHAT_FONT.min} onClick={() => fontStep('chatFontDown')}><Icon.Minus size={14} /></button>
              <span className="set-stepv" aria-live="polite">{fontSize}</span>
              <button type="button" className="icon-btn" aria-label={t('settings.appearance.larger')} title={t('settings.appearance.larger')} disabled={fontSize >= CHAT_FONT.max} onClick={() => fontStep('chatFontUp')}><Icon.Plus size={14} /></button>
            </span>
          </span>
        </div>
      </div>
      <h3>{t('settings.appearance.window')}</h3>
      <div className="set-rows">
        <div className="set-row">
          <SetTitle title={t('settings.appearance.vibrancy')} desc={prefs.windowVibrancyBlocked ? t('settings.appearance.vibrancyBlocked') : undefined} />
          <Toggle checked={prefs.windowVibrancy === true && !prefs.windowVibrancyBlocked} disabled={prefs.windowVibrancyBlocked === true} onChange={(v) => onPrefs({ windowVibrancy: v })} label={t('settings.appearance.vibrancy')} />
        </div>
      </div>
      </div>
      <aside className="set-look-pv" aria-label={t('settings.appearance.preview')}>
        <span className="set-cap"><Icon.Eye size={13} />{t('settings.appearance.preview')}</span>
        <LookPreview compact={prefs.compactChat === true} link={prefs.linkPreview !== false} size={fontSize} name={cardName(user) || t('settings.appearance.me')} />
      </aside>
      </div>
    </>
  );
}

// 설정 › 서버(앱 관리자): 서버 상태(/api/admin/health: 암호화 여부, 서버 경고, 마지막 DB 사본 날짜)와 감사 기록(서버 관리자가 한 일).
// 예전에는 사용자 관리 맨 아래에 있었어요(사람과 관계없는 것이라 따로 한 페이지로).
// conn: 서비스 봇 외부 연결을 켠 서버면 서버 공개 주소·서버 연결 묶음(ServerConnSection)도 여기 한 페이지에. 당겨 새로 고치면 함께 다시 읽어요.
function ServerPage({ serverUrl, conn = null, onToast }) {
  const { t } = useT();
  const [info, setInfo] = useState(null);
  const audit = useAuditLog(roomApi, APP_AUDIT, serverUrl || true); // 서버를 바꾸면 다시 읽어요
  // 서버 상태와 바꾼 기록은 따로 읽어요: 한쪽이 실패해도 다른 쪽은 보여요.
  const load = useCallback(() => window.room.serverAdminHealth().catch(() => ({ failed: true })).then(setInfo), []);
  useEffect(() => { load().catch(() => {}); }, [load, serverUrl]);
  const connRefresh = useRef(null); // ServerConnSection 이 넣는 새로 고침(서버 공개 주소 다시 확인·연결 다시 읽기)
  // 위로 당겨 새로 고침(앱 공통): 서버 상태·서버 연결·감사 기록을 다시 읽어요. 실패는 짧은 알림 줄로.
  const pull = usePullRefresh(() => Promise.all([load(), audit.reload(), connRefresh.current?.()]));
  const warnings = Array.isArray(info?.warnings) ? info.warnings.filter((w) => w && w.message) : [];
  return (
    <>
      <PullRefresh pull={pull} />
      <h2>{t('settings.nav.server')}</h2>
      {info && !info.unavailable && (
        <div className="set-group">
          <h3>{t('settings.server.title')}</h3>
          {info.failed ? <div className="set-rows"><FailRow className="set-row" onRetry={() => load().catch(() => {})} /></div> : (
            <>
              {warnings.length > 0 && (
                <ul className="server-warnings" role="status">
                  {warnings.map((w, i) => <li key={`${w.code}-${i}`} className="callout warn"><Icon.Info size={14} /><span>{w.message}</span></li>)}
                </ul>
              )}
              {/* 정상(HTTPS)일 때는 적지 않고, 암호화가 없을 때만 알립니다. 서버 경고(no_tls)가 이미 알려 주면 같은 말을 한 번 더 적지 않습니다. */}
              {info.encrypted === false && !warnings.some((w) => w.code === 'no_tls') && <p className="hint warn">{t('settings.server.noTls')}</p>}
              {info.lastBackup && <div className="set-rows"><div className="set-row"><SetTitle title={t('settings.server.backup')} /><span className="set-val">{dateText(info.lastBackup)}</span></div></div>}
            </>
          )}
        </div>
      )}
      {conn && <ServerConnSection conn={conn} onToast={onToast} refreshRef={connRefresh} />}
      <AuditLog log={audit} />
    </>
  );
}

const roomApi = (...args) => window.room.api(...args);
// 회사가 있는 사용자인지(메일 도메인이 공개 메일이 아님). 서버가 더한 공개 도메인은 서버가 거절합니다(public_domain).
const orgOf = (u) => !!companyOf(u);
// 사람 줄의 ⋯ 메뉴에 무엇이 나오는지 정하는 값들(하나라도 바뀌면 메뉴의 줄이 달라져요)
const menuStateOf = (u) => [u.status, !!u.hidden, !!u.isAdmin, !!u.orgAdmin, u.orgRole, u.orgHasMain, u.canResetPassword, !!u.companyOnly].join('|');
const PEOPLE_SEARCH_FROM = 7; // 이보다 많으면 사람 찾기 칸을 보여요(한 화면에 다 들어오는 수까지는 칸이 짐이에요)

// 설정 › 사용자 관리(결정 D9): 사람과 가입에 관한 것은 모두 여기 한 곳이에요.
// 차례는 급한 것부터: 가입 신청 → 사람(찾기) → 관리자 → 사용 중지 → 가입 방법(DM-85).
// 앱 관리자: 가입 신청(앱·회사 신청 한 목록) · 모든 사용자(사용 중·사용 중지) · 가입 승인 설정.
// 회사 관리자: 회사 가입 신청 · 회사 사람(임시 비밀번호) · 관리자(서브 관리자·대표 인계) · 숨긴 계정 · 회사 워크스페이스만 쓰는 사람 · 회사 가입 방법.
// 둘 다면 둘 다 보여요. 누가 무엇을 바꾸고 승인할 수 있는지는 서버가 그대로 확인해요(화면은 단추를 보일 곳만 고름).
function Users({ me, org, focus = '', pendingUsers = 0, orgPending = 0, onOrgPending, onOrgRefresh, onToast, onChanged }) {
  const { t } = useT();
  const app = me.isAdmin === true;
  const company = hasOrg(org) && org.me?.orgAdmin === true;
  const [users, setUsers] = useState(null);
  const [orgList, setOrgList] = useState(null); // 회사 관리자에게 온 가입 신청(GET /api/org/pending)
  const [error, setError] = useState(''); // 내가 하려던 일이 안 된 까닭: 다른 관리자가 바꿔 목록을 다시 읽어도 남겨요
  const [loadError, setLoadError] = useState(''); // 목록을 읽지 못함: 다시 읽으면 사라져요
  const [rowMenu, setRowMenu] = useState(null); // 사용 중 줄의 ⋯ 메뉴 { u, el }
  const [ask, setAsk] = useState(null); // 확인 창에 띄울 것 { u, body, done, title, desc, label }
  const [heard, say] = useSaid(!!ask);
  const [temp, setTemp] = useState(null); // 방금 재설정한 임시 비밀번호 { u, password } (한 번만 보여 줌)
  const [copied, runCopy] = useCopy(1500);
  const [settings, setSettings] = useState(null); // 서버 설정 { signupApproval, allowedDomain, pendingUsers }
  const [askApproval, setAskApproval] = useState(false);
  const [askPublicMail, setAskPublicMail] = useState(false);
  const [askAuto, setAskAuto] = useState(false); // 회사 가입 방식을 바로 가입으로 바꿀지 묻는 중
  const usersTurn = useRef(0); // 알림이 겹쳐 두 번 읽어도 늦게 온 옛 답이 새 목록을 덮지 않게
  const fetchUsers = () => { const mine = ++usersTurn.current; return app ? window.room.api('GET', '/api/admin/users').then(keepPeople).then((r) => { if (mine === usersTurn.current) setUsers(r.users); }) : Promise.resolve(); };
  const fetchOrg = () => (company ? window.room.api('GET', '/api/org/pending').then((r) => {
    const list = Array.isArray(r?.users) ? r.users : [];
    setOrgList(list);
    onOrgPending?.(list.length);
  }) : Promise.resolve());
  const fetchSettings = () => (app ? window.room.api('GET', '/api/admin/settings').then((r) => setSettings(r.settings)) : Promise.resolve());
  const load = () => Promise.all([fetchUsers(), fetchOrg()]).then(() => setLoadError('')).catch((e) => setLoadError(failure(e)));
  const loaded = (!app || users) && (!company || orgList);
  const problem = error || loadError;
  // ⋯ 메뉴를 연 사이 다른 관리자가 그 사람을 바꾸면(중지·관리자 지정·숨김) 닫아요: 옛 상태의 메뉴에서 반대 일을 누르지 않게(폰 사람 시트와 같음)
  useLayoutEffect(() => {
    if (users) setRowMenu((m) => { const now = m && users.find((u) => u.id === m.u.id); return now && menuStateOf(now) === menuStateOf(m.u) ? { ...m, u: now } : null; });
  }, [users]);
  // 왼쪽 막대의 가입 신청 단추로 왔으면 목록을 읽은 뒤 가입 신청 묶음으로 한 번 스크롤하고 포커스를 둬요.
  const requestsRef = useRef(null);
  const focused = useRef(false);
  useEffect(() => {
    if (focus !== 'requests' || !loaded || focused.current || !requestsRef.current) return;
    focused.current = true;
    requestsRef.current.scrollIntoView?.({ block: 'start' });
    requestsRef.current.focus?.({ preventScroll: true });
  }, [focus, loaded]);
  // 위로 당겨 새로 고침(앱 공통): 가입 신청·사용자 목록과 회사 정보를 다시 읽습니다. 실패는 짧은 알림 줄로.
  const pull = usePullRefresh(async () => {
    await Promise.all([fetchUsers(), fetchOrg(), fetchSettings(), onOrgRefresh?.(), orgAudit ? audit.reload() : null]);
    setError('');
    setLoadError('');
  });
  useEffect(() => { fetchSettings().catch((e) => setLoadError(failure(e))); }, [app]); // eslint-disable-line react-hooks/exhaustive-deps
  // 창을 열어 둔 사이에 가입 신청이 오면(승인 대기 수가 바뀌면) 목록을 다시 읽습니다.
  useEffect(() => { load(); }, [pendingUsers, orgPending, app, company]); // eslint-disable-line react-hooks/exhaustive-deps
  // 다른 관리자가 처리했거나 그 사람이 새 비밀번호를 정했을 때("비밀번호 재설정 중"이 남지 않게), 끊겼다 다시 이어졌을 때도
  useEffect(() => window.room.onEvent?.((m) => { if (m?.type === 'users.changed' || m?.type === 'hello') load(); }), [app, company]); // eslint-disable-line react-hooks/exhaustive-deps

  // 가입 승인 켜기/끄기. 끌 때는 확인을 받습니다.
  async function setApproval(on) {
    setError('');
    try {
      const r = await window.room.api('PATCH', '/api/admin/settings', { signupApproval: on });
      setSettings(r.settings);
      await load();
    } catch (e) {
      onToast(e.message, null, 'error'); // 맨 위의 오류 줄은 이 스위치까지 내려오면 보이지 않아요
    }
  }

  // 공용 메일 바로 가입 켜기/끄기(메일 인증번호를 받는 서버만). 켤 때는 확인을 받습니다.
  async function setPublicMail(on) {
    setError('');
    try {
      const r = await window.room.api('PATCH', '/api/admin/settings', { publicMailAuto: on });
      setSettings(r.settings);
    } catch (e) {
      onToast(e.message, null, 'error');
    }
  }

  // 회사 가입 방식 바꾸기(대표 회사 관리자만, 서버가 확인). 바꾼 뒤 회사 정보를 다시 읽어 고른 칸을 맞춥니다.
  async function setJoin(auto) {
    try {
      await window.room.api('PATCH', '/api/org/settings', { autoApprove: auto });
      await onOrgRefresh?.();
    } catch (e) {
      onToast(e.message, null, 'error');
    }
  }

  // 회사의 바꾼 기록(대표·서브 관리자): 옛 서버는 org.audit 이 없어 읽지도 그리지도 않아요.
  const orgAudit = company && org.audit === true;
  const audit = useAuditLog(roomApi, ORG_AUDIT, orgAudit);

  const [query, setQuery] = useState(''); // 이름·직함·메일로 사람 찾기

  // 비밀번호 재설정: 임시 비밀번호는 이 창에서 한 번만 보입니다. 관리자가 본인에게 직접 전달합니다(메일은 보내지 않음).
  async function resetPassword(u) {
    setError('');
    try {
      const r = await window.room.api('POST', `/api/admin/users/${u.id}/reset-password`, {});
      setTemp({ u, password: r.tempPassword, expiresAt: r.expiresAt, code: r.codeBy });
      await load();
    } catch (e) {
      onToast(e.message, null, 'error'); // 목록이 길면 맨 위의 오류 줄이 보이지 않아요
      if (company) Promise.resolve(onOrgRefresh?.()).catch(() => {}); // 그사이 역할이나 상태가 바뀌었을 수 있어요
    }
  }

  // 가입 신청 하나 승인·거절: 회사 관리자로 받은 신청은 회사 경로(거절 = rejected), 앱 관리자로 받은 신청은 사용자 경로(거절 = 사용 중지)로 보내요.
  const send = (u, approve) => (u.via === 'org'
    ? window.room.orgReview(u.id, approve ? 'active' : 'rejected')
    : window.room.api('POST', `/api/admin/users/${u.id}`, { status: approve ? 'active' : 'disabled', from: 'pending' }));
  async function decide(u, approve) {
    setError('');
    try {
      await send(u, approve); // 줄이 바로 빠지고 수가 줄어 알림은 띄우지 않고 화면 읽기에만 알려요
      say(t(approve ? 'settings.users.approved' : 'settings.users.declined', { name: u.name }));
      await load();
      onChanged?.();
    } catch (e) {
      // 다른 관리자가 먼저 처리한 신청: 줄을 지우고 알려요(다시 눌러도 같은 오류만 나지 않게, PA7-39)
      if (reviewGone(e)) { onToast(t('settings.users.alreadyDone', { name: u.name }), null, 'note'); await load(); onChanged?.(); } else setError(e.message);
    }
  }
  // [모두 승인](MX-P02): 한 번 확인한 뒤 차례로 승인하고 알림 줄은 한 번만. 중간 실패는 수와 마지막 오류로(하나도 못 했으면 오류만, 폰과 같음) 남기고 목록은 늘 다시 읽어요.
  async function approveAll(list) {
    setError('');
    let n = 0;
    let failed = 0;
    let last = '';
    for (const u of list) {
      try { await send(u, true); n += 1; } catch (e) { failed += 1; last = e.message; }
    }
    if (failed) { if (n) onToast(t('ui.approvePartial', { n, failed }), null, 'warning'); setError(last); } else say(t('ui.approvedN', { n }));
    await load();
    onChanged?.();
  }
  async function update(u, body, done, undo = null) {
    setError('');
    try {
      const r = await window.room.api('POST', `/api/admin/users/${u.id}`, body);
      // 이미 다른 관리자가 중지한 사람이면 되돌릴 것이 없고, 되돌리기는 내가 한 중지만 풀어요(서버가 undo 번호로 확인)
      if (body.status === 'disabled' && r?.changed === false) onToast(t('settings.users.alreadyOff', { name: u.name }), null, 'note');
      else if (undo) onToast(done, null, 'info', { label: t('settings.users.undo'), run: () => update(u, r?.undo ? { ...undo.body, undo: r.undo } : undo.body, r?.autoApproveOff ? t('settings.users.joinByOrg') : undefined) });
      else if (done) onToast(done); // 바뀐 표가 줄에 바로 보이는 것은 알림을 띄우지 않아요(D-24)
      await load();
      onChanged?.();
    } catch (e) {
      onToast(e.message, null, 'error'); // 목록이 길면 맨 위의 오류 줄이 보이지 않아요
    }
  }

  // 구성원 목록에서 숨기기(확인을 거침, 되돌리기 있음)와 다시 보이기(바로).
  // 관리자가 재설정하면 그 사람이 다시 볼 수 없게 되는 것이 있어, 되돌릴 수 없는 다른 확인처럼 빨간 단추로 물어요
  const askReset = (u) => setAsk({
    u, reset: true, danger: true, confirmLabel: t('settings.users.reset'), title: `${t('settings.users.askReset', { name: u.name })} ${t('settings.users.askResetNote', { name: u.name })}`,
  });
  const hideAsk = (u) => setAsk({
    u, body: { hidden: true }, confirmLabel: t('settings.users.hide'), done: t('settings.users.hidden', { name: u.name }),
    undo: { body: { hidden: false } },
    title: t('settings.users.askHide', { name: u.name }),
  });
  const showAgain = (u) => update(u, { hidden: false });

  const all = users || [];
  const requests = signupRequests(app ? all : [], company ? orgList || [] : []);
  // 둘 다 받는 관리자에게만 줄마다 누가 승인하는 신청인지 적어요(한쪽만 받으면 모두 같아서 적지 않음).
  const mixed = app && company;
  const actionable = requests.filter((u) => !u.byOrg);
  const bulk = actionable.filter((u) => !u.orgAdminCandidate);
  const groups = [
    { key: 'active', label: t('settings.users.active'), list: all.filter((u) => u.status === 'active') },
    { key: 'disabled', label: t('settings.users.disabled'), list: all.filter((u) => u.status === 'disabled') },
  ];
  const autoOn = org?.settings?.autoApprove === true;
  const autoAvailable = org?.settings?.autoApproveAvailable === true;
  const canAppoint = org?.me?.canAppoint === true;
  // 이어서 두 번 눌러도 그 자리로 올라온 다음 사람에게 적용되지 않게. 위 묶음이 줄면 아래 묶음도 밀려 올라와 화면 전체를 한 목록으로 봐요.
  const guard = useRowGuard(loaded ? userRowsKey(requests, all, company ? org : null) : null);

  // 회사 표시는 내 회사와 다를 때만(같은 회사 사람은 메일이 이미 같은 말을 해요, DM-85)
  const myDomain = org?.domain || domainOf(me.email);
  const companyTag = (u) => (u.domain && u.domain !== myDomain ? <span className="me-tag" title={orgOf(u) ? undefined : t('settings.users.publicEmail')}>{orgOf(u) ? t('settings.users.company', { domain: u.domain }) : t('settings.users.publicDomain', { domain: u.domain })}</span> : null);
  const needle = query.trim().toLowerCase();
  // 사람 묶음 하나(사용 중·사용 중지). 찾기 칸은 사용 중 묶음 위에 있고 두 묶음을 함께 걸러요.
  const group = (g) => {
    const list = needle ? g.list.filter((u) => `${u.name} ${u.title || ''} ${u.email}`.toLowerCase().includes(needle)) : g.list;
    if (!g.list.length || (needle && !list.length && g.key !== 'active')) return null;
    return (
        <div key={g.key} className="user-group" data-section={g.key} {...guard}>
          <div className="mini-label">{g.label}<span className="set-countchip">{num(list.length)}</span></div>
          {g.key === 'active' && all.length > PEOPLE_SEARCH_FROM && (
            <label className="search-field user-find"><Icon.Search size={16} /><input type="search" value={query} placeholder={t('space.dlg.nameOrEmail')} aria-label={t('nav.people.search')} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape' && query) { e.preventDefault(); e.stopPropagation(); setQuery(''); } }} /></label>
          )}
          {needle && !list.length && <p className="list-empty">{t('nav.people.noMatch', { q: query.trim() })}</p>}
          {list.length > 0 && <ul className="user-list flat set-card">
            {list.map((u) => (
              // 오른쪽 클릭 = ⋯ 메뉴(사람 동작 목록 하나, ACTION-MAP §5)
              <li key={u.id} onContextMenu={g.key === 'active' && u.id !== me.id ? (e) => { e.preventDefault(); setRowMenu({ u, el: e.currentTarget.querySelector('.user-actions .icon-btn') || e.currentTarget }); } : undefined}>
                <Avatar id={u.id} name={u.name} />
                <span className="member-text">
                  <span className="member-name">{u.name}{u.id === me.id && <span className="me-tag">{t('settings.users.me')}</span>}{u.isAdmin && <span className="me-tag">{t('settings.users.admin')}</span>}{u.orgAdmin && <span className="me-tag org">{u.orgRole === 'sub' ? t('settings.users.subAdmin') : t('settings.users.orgAdmin')}</span>}{u.mustChange && <span className="me-tag" title={t('settings.users.mustChangeTitle')}>{t('settings.users.mustChange')}</span>}{u.hidden && <span className="me-tag">{t('settings.users.hiddenTag')}</span>}{u.selfHidden && <span className="me-tag" title={t('settings.users.selfHiddenTitle')}>{t('settings.users.selfHiddenTag')}</span>}{companyTag(u)}</span>
                  <span className="member-sub">{[u.title, u.email].filter(Boolean).join(' · ')}</span>
                </span>
                {/* 단추 묶음: 좁은 창에서는 이름 아래로 내려가 오른쪽에 붙습니다(이름·이메일이 지나치게 줄지 않게). */}
                <span className="user-actions">
                {/* 내 계정은 행 메뉴가 없어, 구성원 목록에서 숨기기만 따로 둡니다(앱 관리자 계정을 다른 사람 목록에서 빼고 싶을 때). */}
                {/* 내가 스스로 숨었으면(설정 › 계정) 여기서는 바꾸지 않아요(관리자 표시까지 켜면 계정 설정의 스위치로 풀 수 없게 돼요). */}
                {g.key === 'active' && u.id === me.id && (u.hidden
                  ? <BusyButton className="btn text sm" onClick={() => showAgain(u)}>{t('settings.users.showAgain')}</BusyButton>
                  : !u.selfHidden && <button className="btn text sm hov-only" onClick={() => hideAsk(u)}>{t('settings.users.hideFromList')}</button>)}
                {g.key === 'active' && u.id !== me.id && (
                  <button type="button" className="icon-btn" aria-label={t('settings.users.menuFor', { name: u.name })} aria-haspopup="menu" title={t('settings.users.more')} onClick={(e) => setRowMenu({ u, el: e.currentTarget })}><Icon.More size={16} /></button>
                )}
                {g.key === 'disabled' && <BusyButton className="btn sm" onClick={() => update(u, { status: 'active' })}>{t('settings.users.reactivate')}</BusyButton>}
                </span>
              </li>
            ))}
          </ul>}
        </div>
    );
  };
  return (
    <>
      <PullRefresh pull={pull} />
      <h2 className="set-head">{t('settings.nav.users')}</h2>
      {heard}
      {askPublicMail && (
        <Confirm title={t('settings.users.askPublicMail')} confirmLabel={t('account.login.apply')} onClose={() => setAskPublicMail(false)}
          onConfirm={async () => { await setPublicMail(true); setAskPublicMail(false); }} />
      )}
      {askApproval && (
        <Confirm title={t('settings.users.askApprovalOff', { domain: settings?.allowedDomain })} onClose={() => setAskApproval(false)}
          onConfirm={async () => { await setApproval(false); setAskApproval(false); }} />
      )}
      {askAuto && (
        <Confirm title={t('settings.org.askAuto')} confirmLabel={t('account.login.apply')}
          onClose={() => setAskAuto(false)} onConfirm={async () => { await setJoin(true); setAskAuto(false); }} />
      )}
      {temp && (
        <Modal title={t('settings.users.tempTitle', { name: temp.u.name })} size="sm" lockOutside="strict" lockEscape onClose={() => setTemp(null)}
          desc={t('settings.users.tempDesc')}
          foot={<button className="btn primary" data-autofocus onClick={() => setTemp(null)}>{t('settings.users.tempDone')}</button>}>
          <div className="temp-pw">
            <code className="selectable">{temp.password}</code>
            <button className="btn sm" onClick={() => runCopy(temp.password)}>{copyLabel(copied)}</button>
          </div>
          {temp.expiresAt && <p className="hint">{t('settings.users.tempUntil', { when: whenText(temp.expiresAt) })} {t('settings.users.tempLost', { code: temp.code })}</p>}
        </Modal>
      )}
      {problem && (loaded ? <ErrorLine text={failureText(t, problem)} /> : <LoadFail error={problem} onRetry={() => Promise.all([fetchSettings().catch(() => {}), load()])} />)}
      {!loaded && !problem && <p className="hint"><LoadingText /></p>}
      {ask && <Confirm title={ask.title} confirmLabel={ask.confirmLabel} danger={ask.danger} onClose={() => setAsk(null)} onConfirm={async () => { if (ask.all) await approveAll(ask.all); else if (ask.reset) await resetPassword(ask.u); else if (ask.review) await decide(ask.u, ask.review === 'approve'); else await update(ask.u, ask.body, ask.done, ask.undo); setAsk(null); }} />}
      {/* 가입 신청: 앱 관리자가 받은 신청과 회사 관리자가 받은 신청을 한 목록으로(결정 D9). 다른 회사 관리자가 승인할 신청은 보기만 해요. */}
      {loaded && (
        <div className="user-group" data-section="requests" ref={requestsRef} tabIndex={-1} {...guard}>
          <div className="mini-label">{t('settings.users.pending')}{actionable.length > 0 && <span className="set-countchip">{t('settings.users.waiting', { n: actionable.length })}</span>}
            {/* [모두 승인](소유자 결정 MX-P02): 줄의 [승인]은 보조, 묶음 위 주 단추 하나(회사 관리자 후보와 다른 회사 관리자가 승인할 신청은 빼고 한 번 확인) */}
            {bulk.length > 1 && <button type="button" className="btn primary sm set-bulk" onClick={() => setAsk({ all: bulk, title: t('ui.approveAllAsk', { n: bulk.length }), confirmLabel: t('ui.approveAll') })}>{t('ui.approveAll')}</button>}</div>
          {requests.length === 0 ? <p className="hint">{t('settings.users.noPending')}</p> : (
            <ul className="user-list flat set-card">
              {requests.map((u) => (
                <li key={u.id} data-request={u.via}>
                  <Avatar id={u.id} name={u.name} />
                  <span className="member-text">
                    <span className="member-name">{u.name}{u.orgAdminCandidate && <span className="me-tag org" title={t('settings.users.candidateTitle', { domain: u.domain })}>{t('settings.users.candidate')}</span>}{mixed && u.via === 'org' && <span className="me-tag org">{t('settings.org.orgApproval')}</span>}{u.via === 'app' && companyTag(u)}</span>
                    <span className="member-sub">{[u.title, u.email, u.createdAt && t('settings.org.requested', { when: whenText(u.createdAt) })].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className="user-actions">
                    {u.byOrg ? <span className="hint">{t('settings.users.orgApproves')}</span> : (
                      <>
                        <button className="btn sm" onClick={() => setAsk({ u, review: 'reject', title: `${t('settings.users.askDecline', { name: u.name })}\n${t(app ? 'settings.users.declineBack' : 'settings.users.declineLost')}` })}>{t('ui.reject')}</button>
                        {/* 회사 관리자 후보는 승인하면 그 회사의 관리자가 되므로 한 번 확인합니다. */}
                        {u.orgAdminCandidate
                          ? <button className="btn sm" onClick={() => setAsk({ u, review: 'approve', title: t('settings.users.askApprove', { name: u.name, domain: u.domain }) })}>{t('ui.approve')}</button>
                          : <BusyButton className="btn sm" onClick={() => decide(u, true)}>{t('ui.approve')}</BusyButton>}
                      </>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {groups.filter((g) => g.key === 'active').map(group)}
      {/* 줄 메뉴: 설명은 항목 오른쪽 글 대신 말풍선(title)으로, 할 수 없는 항목은 숨겨요(Mac 관리자 013) */}
      {rowMenu && (
        <Menu anchor={rowMenu.el} align="right" width={210} onClose={() => setRowMenu(null)}>
          {/* 차례는 폰 사람 시트와 같아요(mobile/src/ui/usersAdmin.js actionsOf): 가벼운 일 → 권한 → 되돌리기 어려운 일 */}
          <MenuItem icon={<Icon.Person size={15} />} onClick={() => { const u = rowMenu.u; setRowMenu(null); openProfile({ userId: u.id, person: { name: u.name, title: u.title, email: u.email } }); }}>{t('settings.users.viewProfile')}</MenuItem>
          <MenuItem icon={<Icon.Copy size={15} />} onClick={() => { const u = rowMenu.u; setRowMenu(null); copyText(u.email).then((ok) => onToast(t(ok ? 'settings.users.emailCopied' : 'settings.users.copyFailed'), null, ok ? undefined : 'error')); }}>{t('settings.users.copyEmail')}</MenuItem>
          {/* 구성원 목록에서 숨기기: 사람 검색·접속 중·워크스페이스 구성원 목록에서만 빠지고 로그인·대화는 그대로예요. 숨길 때만 한 번 확인합니다. */}
          {rowMenu.u.hidden
            ? <MenuItem icon={<Icon.Eye size={15} />} onClick={() => { const u = rowMenu.u; setRowMenu(null); showAgain(u); }}>{t('settings.users.showInList')}</MenuItem>
            : <MenuItem icon={<Icon.EyeOff size={15} />} onClick={() => { const u = rowMenu.u; setRowMenu(null); hideAsk(u); }}>{t('settings.users.hideFromList')}</MenuItem>}
          {/* 관리자로 정하면 서버 전체 권한이 생기므로 다른 위험한 동작처럼 한 번 확인합니다. 해제는 바로 합니다. */}
          {rowMenu.u.isAdmin
            ? <MenuItem icon={<Icon.Shield size={15} />} onClick={() => { const u = rowMenu.u; setRowMenu(null); update(u, { isAdmin: false }); }}>{t('settings.users.removeAdmin')}</MenuItem>
            : <MenuItem icon={<Icon.Shield size={15} />} onClick={() => { const u = rowMenu.u; setRowMenu(null); setAsk({ u, body: { isAdmin: true }, title: `${t('settings.users.askAdmin', { name: u.name })}${u.companyOnly ? `\n${t('settings.users.adminLifts')}` : ''}` }); }}>{t('settings.users.makeAdmin')}</MenuItem>}
          {/* 회사 관리자가 없는 회사(대표를 회수했거나 아직 없음)의 사람은 앱 관리자가 회사 관리자로 정할 수 있어요. 대표가 있으면 그 회사 안에서 넘깁니다. */}
          {!rowMenu.u.orgAdmin && orgOf(rowMenu.u) && rowMenu.u.orgHasMain === false && (
            <MenuItem icon={<Icon.Shield size={15} />} onClick={() => { const u = rowMenu.u; setRowMenu(null); setAsk({
              u, body: { orgAdmin: true }, confirmLabel: t('settings.users.assign'),
              title: `${t('settings.users.askAssign', { name: u.name, domain: u.domain })}${u.companyOnly ? `\n${t('settings.users.adminLifts')}` : ''}`,
            }); }}>{t('settings.users.assignAdmin')}</MenuItem>
          )}
          <div className="menu-sep" role="separator" />
          {(rowMenu.u.canResetPassword ?? !orgOf(rowMenu.u)) && <MenuItem danger icon={<Icon.Lock size={15} />} onClick={() => { const u = rowMenu.u; setRowMenu(null); askReset(u); }}>{t('settings.users.reset')}</MenuItem>}
          {/* 회사 관리자 회수(앱 관리자): 대표를 회수하면 그 회사의 새 가입 신청은 앱 관리자가 승인해요. 대표는 다시 지정해 되돌릴 수 있어요. */}
          {rowMenu.u.orgAdmin && (
            <MenuItem danger icon={<Icon.Shield size={15} />} onClick={() => { const u = rowMenu.u; setRowMenu(null); setAsk(u.orgRole === 'sub' ? {
              u, body: { orgAdmin: false }, danger: true, confirmLabel: t('settings.users.revoke'),
              title: t('settings.users.askSubRevoke', { name: u.name }),
            } : {
              u, body: { orgAdmin: false }, danger: true, confirmLabel: t('settings.users.revoke'), done: t('settings.users.orgRevoked', { name: u.name }),
              // 회수 때 꺼진 '바로 가입'은 되살리지 않아요(새로 정해진 대표가 다시 고름). 켜져 있었으면 되돌린 뒤 바뀐 가입 방식을 알려요(update).
              undo: { body: { orgAdmin: true } },
              title: t('settings.users.askOrgRevoke', { name: u.name }),
            }); }}>{t('settings.users.revokeOrg')}</MenuItem>
          )}
          <MenuItem danger icon={<Icon.Ban size={15} />} onClick={() => { const u = rowMenu.u; setRowMenu(null); setAsk({ u, body: { status: 'disabled' }, done: t('settings.users.disabledDone', { name: u.name }), undo: { body: { status: 'active' } }, title: t('settings.users.askDisable', { name: u.name }) }); }}>{t('settings.users.disableAct')}</MenuItem>
        </Menu>
      )}
      {/* 회사 관리자에게는 회사 사람(관리자는 아래 묶음에)을, 앱 관리자에게는 위에서 모든 사용자를 보여요(둘 다면 위 목록에서 같은 일을 해요) */}
      {company && !app && <OrgPeople members={org.members} admins={org.admins} meId={me.id} guard={guard} onToast={onToast} onReset={askReset} />}
      {/* 회사 사람: 관리자(서브 관리자·대표 인계) · 숨긴 계정 · 회사 워크스페이스만 쓰는 사람(예전 설정 › 회사에서 옮김, 결정 D9) */}
      {company && <OrgAdmins org={org} guard={guard} meId={me.id} listed={app} onReset={askReset} onOrgRefresh={onOrgRefresh} onToast={onToast} />}
      {company && <OrgHidden org={org} guard={guard} meId={me.id} onOrgRefresh={onOrgRefresh} onToast={onToast} />}
      {company && <OrgScope org={org} guard={guard} meId={me.id} onOrgRefresh={onOrgRefresh} onToast={onToast} />}
      {groups.filter((g) => g.key === 'disabled').map(group)}
      {/* 가입: 앱 가입 승인 설정(앱 관리자)과 회사 가입 방식(회사 관리자). 가입 승인을 바꾸는 곳은 여기 한 곳이에요. */}
      {((app && settings) || company) && (
        <div className="user-group">
        <div className="mini-label set-title">{t('settings.users.signupTitle')}</div>
        <div className="set-rows boxed" data-section="signup">
          {app && settings && (
            <div className="set-row">
              {/* 승인을 끈 동안 생기는 위험은 말풍선이 아니라 늘 보이게(설명 줄을 주황으로) */}
              <SetTitle title={t('settings.users.signupApproval')} warn={!settings.signupApproval}
                desc={!settings.signupApproval ? t('settings.users.noApprovalWarn', { domain: settings.allowedDomain }) : undefined} />
              {/* 이 서버에서 끌 수 없으면 흐린 스위치와 까닭 대신 값만 보여요(D-24) */}
              {settings.signupApproval && (!settings.allowedDomain || settings.publicMode)
                ? <span className="set-value">{t('settings.org.onShort')}</span>
                : <Toggle checked={settings.signupApproval} onChange={(v) => (v ? setApproval(true) : setAskApproval(true))} label={t('settings.users.signupApproval')} />}
            </div>
          )}
          {app && settings && 'publicMailAuto' in settings && (settings.publicMailAutoAvailable || settings.publicMailAuto) && (
            <div className="set-row" data-setting="public-mail-auto">
              <SetTitle title={t('settings.users.publicMail')} desc={t('settings.users.publicMailDesc')} />
              <Toggle checked={settings.publicMailAuto} onChange={(v) => (v ? setAskPublicMail(true) : setPublicMail(false))} label={t('settings.users.publicMail')} />
            </div>
          )}
          {/* 회사 가입 방식: 대표 회사 관리자만 고르고, 서브 관리자에게는 지금 값만 글자로 보여 줍니다. 바로 가입은 이메일 인증을 하는 서버에서만 선택돼요. */}
          {company && (
            <div className="set-row stack" data-setting="org-signup">
              <SetTitle title={t('settings.org.methodFor', { domain: org.domain })} desc={canAppoint && autoOn ? t('settings.org.autoDesc') : undefined} />
              {canAppoint && (autoAvailable || autoOn)
                ? <Seg cols={2} aria-label={t('settings.org.method')} value={autoOn ? 'auto' : 'org'} onChange={(v) => { if (v === 'auto' && !autoOn) setAskAuto(true); else if (v === 'org' && autoOn) setJoin(false); }} options={[
                  { value: 'org', label: t('settings.org.orgApproval') }, { value: 'auto', label: t('settings.org.autoJoin') },
                ]} />
                : <span className="set-value">{autoOn ? t('settings.org.autoShort') : t('settings.org.orgShort')}</span>}
            </div>
          )}
        </div>
        </div>
      )}
      {orgAudit && <AuditLog log={audit} section="audit" />}
    </>
  );
}

// 설정 › 회사(결정 D9): 사람·가입이 아닌 회사 전체 설정만 있어요(가입 방식·가입 신청·관리자는 사용자 관리에).
// 회사가 있는 사람: 회사 도메인 · (관리자가 아니면) 회사 관리자 · 회사 기본 워크스페이스 · 회사 전용 가입 · (회사 관리자) 회사 워크스페이스.
// 앱 관리자: 서버에 있는 회사 목록(보기만). org: 방 서버의 GET /api/org(공개 메일이면 회사 부분이 없음).
function Org({ org, meId, appAdmin = false, connOn = false, onOrgRefresh, onSpaceLeaving = null, onToast }) {
  const { t } = useT();
  const mine = hasOrg(org);
  const admin = mine && org.me?.orgAdmin === true;
  const canAppoint = org?.me?.canAppoint === true;
  const [homeOpen, setHomeOpen] = useState(false); // 회사 기본 워크스페이스 바꾸기 창
  const [homeSeq, setHomeSeq] = useState(0); // 정한 뒤 아래 회사 워크스페이스 목록도 다시 읽게(MA7-11)
  const [askOnly, setAskOnly] = useState(null); // 회사 전용 가입을 켜거나 끌지 묻는 중(true·false)
  const [companies, setCompanies] = useState(null); // 앱 관리자: 회사 목록
  const [error, setError] = useState('');
  const home = org?.homeSpace || null;
  const onlyOn = org?.settings?.companyOnly === true;
  // 회사 전용 가입을 켜면 함께 제한될 계정 수(관리자·앱 관리자·이미 회사 전용인 계정 빼고). 서버가 목록을 준 회사 관리자에게만 셉니다.
  const willLimit = (Array.isArray(org?.members) ? org.members : []).filter((m) => !m.role && !m.companyOnly && m.canScope !== false).length;
  const fetchCompanies = () => (appAdmin ? window.room.api('GET', '/api/admin/users').then((r) => { setCompanies(companiesOf(r.users)); setError(''); }) : Promise.resolve());
  useEffect(() => { fetchCompanies().catch((e) => setError(failure(e))); }, [appAdmin]); // eslint-disable-line react-hooks/exhaustive-deps
  // 위로 당겨 새로 고침(앱 공통): 회사 정보와 회사 목록을 다시 읽습니다. 실패는 짧은 알림 줄로.
  const pull = usePullRefresh(async () => { await Promise.all([onOrgRefresh?.(), fetchCompanies()]); });
  // 회사 전용 가입 켜기·끄기(대표 회사 관리자만, 서버가 확인). 켜면 서버가 기존 계정도 함께 제한해요.
  async function setOnly(on) {
    try {
      await window.room.api('PATCH', '/api/org/settings', { companyOnly: on });
      await onOrgRefresh?.();
    } catch (e) {
      onToast(e.message, null, 'error');
    }
  }
  return (
    <>
      <PullRefresh pull={pull} />
      <h2>{t('settings.nav.org')}</h2>
      {mine && (
        <div className="set-rows boxed" data-section="company">
          <div className="set-row">
            <SetTitle title={t('settings.org.domain')} />
            {/* 바꿀 수 없는 값은 입력칸처럼 보이지 않게 글자로만 둡니다. */}
            <span className="set-value org-domain">{org.domain}</span>
          </div>
          {/* 회사 관리자 목록은 관리자에게만 사용자 관리에 있어요. 구성원에게는 누가 회사 관리자인지 한 줄로 */}
          {!admin && (
            <div className="set-row">
              <SetTitle title={t('settings.users.orgAdmin')} />
              <span className="org-admin">{org.admin ? <>{org.admin.name}{org.admin.id === meId && <span className="me-tag">{t('settings.users.me')}</span>}</> : <span className="hint">{t('settings.org.noAdmin')}</span>}</span>
            </div>
          )}
          {/* 회사 기본 워크스페이스(옛 서버는 값이 없어 그리지 않음): 회사 가입자가 모두 자동으로 들어가요. 대표만 바꿔요. */}
          {'homeSpace' in org && (
            <div className="set-row" data-setting="org-home">
              <SetTitle title={t('settings.org.home')} desc={t('settings.org.homeDesc')} />
              {/* 값과 [바꾸기]는 오른쪽에 한 덩어리로(값이 줄 가운데 떠 보이지 않게) */}
              <span className="set-linkval">
                <span className="set-value">{home ? home.name : <span className="hint">{t('settings.org.homeNone')}</span>}</span>
                {canAppoint && <button type="button" className="btn sm" onClick={() => setHomeOpen(true)}>{t('settings.org.homeChange')}</button>}
              </span>
            </div>
          )}
          {/* 회사 전용 가입: 켜면 관리자가 아닌 회사 계정은 전체 워크스페이스에 들어가지 않아요. 기본 워크스페이스가 있어야 켤 수 있어요. */}
          {'companyOnly' in (org.settings || {}) && (
            <div className="set-row" data-setting="org-company-only">
              <SetTitle title={t('settings.org.companyOnly')} desc={canAppoint && !home && !onlyOn ? t('settings.org.companyOnlyNeedHome') : t('settings.org.companyOnlyDesc')} />
              {canAppoint
                ? <Toggle checked={onlyOn} disabled={!home && !onlyOn} onChange={(v) => setAskOnly(v)} label={t('settings.org.companyOnly')} />
                : <span className="set-value">{onlyOn ? t('settings.org.onShort') : t('settings.org.offShort')}</span>}
            </div>
          )}
        </div>
      )}
      {homeOpen && <OrgHomeDialog org={org} onClose={() => setHomeOpen(false)} onDone={async () => { setHomeOpen(false); setHomeSeq((n) => n + 1); await onOrgRefresh?.(); }} />}
      {askOnly !== null && (
        <Confirm title={askOnly ? t('settings.org.askCompanyOnly', { n: willLimit }) : t('settings.org.askCompanyOnlyOff')} onClose={() => setAskOnly(null)}
          onConfirm={async () => { await setOnly(askOnly); setAskOnly(null); }} />
      )}
      {admin && connOn && <GoogleCompany title={t('settings.nav.services')} onToast={onToast} />}
      {admin && <OrgSpaces onToast={onToast} reload={homeSeq} onSpaceLeaving={onSpaceLeaving} />}
      {/* 앱 관리자: 서버에 있는 회사 목록(보기만, 결정 D9). 회사 사람과 가입 신청은 사용자 관리에서 다뤄요. */}
      {appAdmin && (
        <div className="user-group" data-section="companies">
          <div className="mini-label set-title">{t('settings.org.companies')}{companies?.length > 0 && <span className="set-countchip">{num(companies.length)}</span>}</div>
          {error && (companies ? <ErrorLine text={failureText(t, error)} /> : <FailRow error={error} onRetry={() => fetchCompanies().catch(() => {})} />)}
          {!companies && !error && <p className="list-empty"><LoadingText /></p>}
          {companies && companies.length === 0 && <p className="hint">{t('settings.org.noCompanies')}</p>}
          {companies && companies.length > 0 && (
            <ul className="user-list flat set-card">
              {companies.map((c) => (
                <li key={c.domain} data-company={c.domain}>
                  <span className="org-tile" aria-hidden="true"><Icon.Building size={16} /></span>
                  <span className="member-text">
                    <span className="member-name">{c.domain}</span>
                    <span className="member-sub">{t('settings.org.companySub', { members: c.members, admin: c.admin, pending: c.pending })}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  );
}

// 설정 › 회사의 구성원 목록에서 숨긴 계정(회사 관리자·서브 관리자): 같은 회사 계정을 워크스페이스 구성원 목록·사람 검색·접속 중 목록에서 숨기거나 다시 보이게 해요.
// org.members(서버가 회사 관리자에게만 줌)의 hidden(관리자가 숨김)·selfHidden(본인이 숨김)으로 그립니다. 옛 서버처럼 목록이 없으면 그리지 않아요.
// 본인이 숨은 계정은 '본인이 숨김'으로 함께 보이고, 관리자가 다시 보이게 할 수는 없어요(본인이 설정 › 계정에서 바꿈).
function OrgHidden({ org, guard, meId, onOrgRefresh, onToast }) {
  const { t } = useT();
  const [adding, setAdding] = useState(false);
  const [ask, setAsk] = useState(null); // 숨길지 묻는 중인 사람
  const [error, setError] = useState('');
  if (!Array.isArray(org.members)) return null;
  // canHide: 내가 숨김을 바꿀 수 있는 계정(서브 관리자는 회사 관리자·앱 관리자 계정을 바꾸지 못함). 옛 서버는 값이 없어 모두 바꿀 수 있는 것으로 봐요.
  const hidden = org.members.filter((m) => m.hidden || m.selfHidden);
  const others = org.members.filter((m) => !m.hidden && !m.selfHidden && m.canHide !== false);
  async function setHidden(u, on) {
    setError('');
    try {
      await window.room.api('PATCH', `/api/org/users/${u.id}/hidden`, { hidden: on });
      setAdding(false);
      await onOrgRefresh?.();
    } catch (e) {
      setError(e.message);
    }
  }
  const person = (u) => (
    <>
      <Avatar id={u.id} name={u.name} />
      <span className="member-text">
        <span className="member-name">{u.name}{u.id === meId && <span className="me-tag">{t('settings.users.me')}</span>}</span>
        <span className="member-sub">{[u.title, u.email].filter(Boolean).join(' · ')}</span>
      </span>
    </>
  );
  return (
    <div className="user-group" {...guard}>
      <div className="mini-label set-title">{t('settings.org.hiddenTitle')}{hidden.length > 0 && <span className="set-countchip">{num(hidden.length)}</span>}</div>
      {error && <ErrorLine text={error} />}
      <ul className="user-list flat set-card">
        {hidden.map((u) => (
          <li key={u.id}>
            {person(u)}
            {u.hidden && u.canHide !== false
              ? <BusyButton className="btn text sm" onClick={() => setHidden(u, false)}>{t('settings.users.showAgain')}</BusyButton>
              : !u.hidden && <span className="member-sub">{t('settings.users.selfHiddenTag')}</span>}
          </li>
        ))}
        {hidden.length === 0 && <li className="list-empty">{t('settings.org.hiddenNone')}</li>}
        {!adding && others.length > 0 && <li className="org-add-row"><button type="button" className="link-btn" onClick={() => setAdding(true)}><Icon.Plus size={14} />{t('settings.org.hiddenAdd')}</button></li>}
      </ul>
      {adding && (
        <ul className="user-list flat set-card">
          {others.map((u) => (
            <li key={u.id}>
              {person(u)}
              <button type="button" className="btn sm" onClick={() => setAsk(u)}>{t('settings.users.hide')}</button>
            </li>
          ))}
          <li className="org-add-row"><button type="button" className="link-btn" onClick={() => setAdding(false)}>{t('common.close')}</button></li>
        </ul>
      )}
      {ask && <Confirm title={t('settings.users.askHide', { name: ask.name })} confirmLabel={t('settings.users.hide')}
        onClose={() => setAsk(null)} onConfirm={async () => { await setHidden(ask, true); setAsk(null); }} />}
    </div>
  );
}

// 회사 워크스페이스만 쓰는 사람(회사 관리자·서브 관리자): 전체 워크스페이스에 들어가지 않고 회사 워크스페이스 트리 안에서만 쓰는 계정이에요.
// 계정마다 전체 워크스페이스를 다시 열거나(PATCH /api/org/users/:id/scope { companyOnly: false }) 회사 전용으로 바꿔요.
// org.members 의 companyOnly·canScope 로 그립니다. 옛 서버(canScope 가 없음)와 기본 워크스페이스를 정하기 전에는 그리지 않아요.
function OrgScope({ org, guard, meId, onOrgRefresh, onToast }) {
  const { t } = useT();
  const [adding, setAdding] = useState(false);
  const [ask, setAsk] = useState(null); // { u, on } 바꿀지 묻는 중
  const [error, setError] = useState('');
  const members = Array.isArray(org.members) ? org.members : [];
  if (!members.some((m) => 'canScope' in m) || !org.homeSpace) return null;
  const limited = members.filter((m) => m.companyOnly);
  const others = members.filter((m) => !m.companyOnly && m.canScope);
  async function setScope(u, on) {
    setError('');
    try {
      await window.room.api('PATCH', `/api/org/users/${u.id}/scope`, { companyOnly: on });
      setAdding(false);
      await onOrgRefresh?.();
    } catch (e) {
      setError(e.message);
    }
  }
  const person = (u) => (
    <>
      <Avatar id={u.id} name={u.name} />
      <span className="member-text">
        <span className="member-name">{u.name}{u.id === meId && <span className="me-tag">{t('settings.users.me')}</span>}</span>
        <span className="member-sub">{[u.title, u.email].filter(Boolean).join(' · ')}</span>
      </span>
    </>
  );
  return (
    <div className="user-group" data-org-section="scope" {...guard}>
      <div className="mini-label set-title">{t('settings.org.scopeTitle')}{limited.length > 0 && <span className="set-countchip">{num(limited.length)}</span>}</div>
      {error && <ErrorLine text={error} />}
      <ul className="user-list flat set-card">
        {limited.map((u) => (
          <li key={u.id}>
            {person(u)}
            {u.canScope && <button type="button" className="btn text sm" onClick={() => setAsk({ u, on: false })}>{t('settings.org.scopeOpenRow')}</button>}
          </li>
        ))}
        {limited.length === 0 && <li className="list-empty">{t('settings.org.scopeNone')}</li>}
        {!adding && others.length > 0 && <li className="org-add-row"><button type="button" className="link-btn" onClick={() => setAdding(true)}><Icon.Plus size={14} />{t('settings.org.scopeAdd')}</button></li>}
      </ul>
      {adding && (
        <ul className="user-list flat set-card">
          {others.map((u) => (
            <li key={u.id}>
              {person(u)}
              <button type="button" className="btn sm" onClick={() => setAsk({ u, on: true })}>{t('settings.org.scopeMake')}</button>
            </li>
          ))}
          <li className="org-add-row"><button type="button" className="link-btn" onClick={() => setAdding(false)}>{t('common.close')}</button></li>
        </ul>
      )}
      {ask && <Confirm title={ask.on ? t('settings.org.askScopeClose', { name: ask.u.name }) : t('settings.org.askScopeOpen', { name: ask.u.name })}
        confirmLabel={ask.on ? t('settings.org.scopeMake') : t('settings.org.scopeOpen')}
        onClose={() => setAsk(null)} onConfirm={async () => { await setScope(ask.u, ask.on); setAsk(null); }} />}
    </div>
  );
}

// 설정 › 회사의 관리자: 회사 관리자(한 명, 앱 관리자가 정함)와 서브 관리자(여러 명, 회사 관리자가 정함). 서브 관리자도 회사 일을 똑같이 해요.
// listed: 앱 관리자라 위 사용자 목록에 같은 사람이 이미 있음(⋯ 메뉴는 그쪽에)
function OrgAdmins({ org, guard, meId, listed, onReset, onOrgRefresh, onToast }) {
  const { t } = useT();
  const row = useOrgMenu({ members: listed ? null : org.members, meId, onReset, onToast });
  const canAppoint = org.me?.canAppoint === true;
  const admins = (Array.isArray(org.admins) ? org.admins : []).map((a) => ({ ...(Array.isArray(org.members) ? org.members : []).find((m) => m.id === a.id), ...a }));
  const others = (Array.isArray(org.members) ? org.members : []).filter((m) => !m.role);
  // 대표 인계 받을 사람: 대표가 아닌 같은 회사 구성원(폰 회사 화면과 같은 후보)
  const heirs = (Array.isArray(org.members) ? org.members : []).filter((m) => m.role !== 'main');
  const [adding, setAdding] = useState(false);
  const [subQuery, setSubQuery] = useState(''); // 서브 관리자 추가: 이름·이메일로 찾기
  const [subPick, setSubPick] = useState(null); // 고른 사람(아래 [추가] 하나로 지정)
  const subQ = subQuery.trim().toLowerCase();
  const subFound = subQ ? others.filter((m) => `${m.name || ''} ${m.email || ''}`.toLowerCase().includes(subQ)) : others;
  const [picking, setPicking] = useState(false); // 대표 인계: 받을 사람 고르는 중
  const [handoff, setHandoff] = useState(null);
  const [error, setError] = useState('');
  async function setSub(u, sub) {
    setError('');
    try {
      await window.room.orgSubAdmin(u.id, sub);
      setAdding(false);
      setSubPick(null);
      setSubQuery('');
      await onOrgRefresh?.();
    } catch (e) {
      setError(e.message);
    }
  }
  return (
    <div className="user-group" {...guard}>
      <div className="mini-label set-title">{t('settings.org.admins')}{admins.length > 0 && <span className="set-countchip">{num(admins.length)}</span>}</div>
      <p className="hint">{t('settings.org.adminsDesc')}</p>
      {error && <ErrorLine text={error} />}
      {admins.length > 0 && (
        <ul className="user-list flat set-card">
          {admins.map((u) => (
            <li key={u.id} {...row.on(u)}>
              <Avatar id={u.id} name={u.name} />
              <span className="member-text">
                <span className="member-name">{u.name}{u.id === meId && <span className="me-tag">{t('settings.users.me')}</span>}<span className="me-tag org">{u.role === 'main' ? t('settings.users.orgAdmin') : t('settings.users.subAdmin')}</span></span>
                {(u.title || u.email) && <span className="member-sub">{[u.title, u.email].filter(Boolean).join(' · ')}</span>}
              </span>
              {canAppoint && u.role === 'sub' && <BusyButton className="btn text sm" onClick={() => setSub(u, false)}>{t('settings.org.remove')}</BusyButton>}
              {canAppoint && u.role === 'main' && heirs.length > 0 && <button className="btn text sm" aria-expanded={picking} onClick={() => { setAdding(false); setPicking((v) => !v); }}>{t('settings.org.handoff')}</button>}
              {row.more(u)}
            </li>
          ))}
          {/* 서브 관리자 추가: 관리자 카드 맨 아래 줄(+ 서브 관리자 추가) */}
          {canAppoint && !adding && <li className="org-add-row"><button type="button" className="link-btn" onClick={() => { setPicking(false); setAdding(true); }}><Icon.Plus size={14} />{t('settings.org.addSub')}</button></li>}
        </ul>
      )}
      {row.menu}
      {/* 서브 관리자 추가: 찾기 → 한 사람 고르기 → [추가] 하나(폰과 같은 순서) */}
      {canAppoint && adding && (
        others.length ? (
          <div className="org-sub-add">
            <input className="input" type="search" autoFocus value={subQuery} placeholder={t('space.dlg.nameOrEmail')} aria-label={t('settings.org.addSub')} onChange={(e) => setSubQuery(e.target.value)} />
            {subFound.length ? (
              <ul className="user-list flat set-card" role="radiogroup" aria-label={t('settings.org.addSub')}>
                {subFound.map((u) => (
                  <li key={u.id} role="radio" aria-checked={subPick?.id === u.id} tabIndex={0} className={subPick?.id === u.id ? 'on' : undefined}
                    onClick={() => setSubPick(u)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSubPick(u); } }}>
                    <Avatar id={u.id} name={u.name} />
                    <span className="member-text">
                      <span className="member-name">{u.name}</span>
                      <span className="member-sub">{[u.title, u.email].filter(Boolean).join(' · ')}</span>
                    </span>
                    {subPick?.id === u.id && <Icon.Check size={16} />}
                  </li>
                ))}
              </ul>
            ) : <p className="list-empty">{t('nav.people.noMatch', { q: subQuery.trim() })}</p>}
            {subPick?.companyOnly && <p className="hint" role="status">{t('settings.users.adminLifts')}</p>}
            <div className="set-actions">
              <button type="button" className="btn text sm" onClick={() => { setAdding(false); setSubPick(null); setSubQuery(''); }}>{t('common.cancel')}</button>
              <BusyButton className="btn primary sm" disabled={!subPick} why={t('common.need.person')} onClick={() => setSub(subPick, true)}>{t('settings.org.addSubDo')}</BusyButton>
            </div>
          </div>
        ) : <p className="list-empty">{t('settings.org.noSubCandidates')}</p>
      )}
      {/* 대표 인계: 받을 사람을 고른 뒤 확인(폰과 같은 순서) */}
      {canAppoint && picking && (
        <>
          <p className="hint">{t('settings.org.handoffPick')}</p>
          <ul className="user-list flat set-card">
            {heirs.map((u) => (
              <li key={u.id}>
                <Avatar id={u.id} name={u.name} />
                <span className="member-text">
                  <span className="member-name">{u.name}</span>
                  <span className="member-sub">{[u.title, u.email].filter(Boolean).join(' · ')}</span>
                </span>
                <button type="button" className="btn sm" onClick={() => setHandoff(u)}>{t('settings.org.handoffTo')}</button>
              </li>
            ))}
          </ul>
        </>
      )}
      {handoff && <Confirm title={`${t('settings.org.askHandoff', { name: handoff.name })}${handoff.companyOnly ? `\n${t('settings.users.adminLifts')}` : ''}`} onClose={() => setHandoff(null)} onConfirm={async () => {
        try { await window.room.orgMainAdmin(handoff.id); onToast(t('settings.org.handedOff', { name: handoff.name })); setHandoff(null); setPicking(false); await onOrgRefresh?.(); }
        catch (e) { setError(e.message); setHandoff(null); }
      }} />}
    </div>
  );
}

// 설정 › 회사의 워크스페이스: 이 회사가 가진 워크스페이스(지운 것 포함). 회사 관리자·서브 관리자가 지우고 되살려요.
// 만들기와 설정·구성원 관리는 왼쪽 위 워크스페이스 메뉴에서 해요.
// 새 워크스페이스는 여기 없어요: 위 막대의 워크스페이스 메뉴 한 곳에서 만들어요(점검 Mac 작업 공간 001/008). 비었으면 그 길을 안내해요.
export function OrgSpaces({ onToast, reload = 0, onSpaceLeaving = null }) {
  const { t } = useT();
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [ask, setAsk] = useState(null); // 삭제 확인 { sp, again: 그사이 채널이 늘어 서버가 다시 물은 말 }
  const load = () => window.room.api('GET', '/api/org/spaces').then((r) => { setList(Array.isArray(r?.spaces) ? r.spaces : []); setError(''); }).catch((e) => setError(failure(e)));
  useEffect(() => { load(); }, [reload]); // eslint-disable-line react-hooks/exhaustive-deps
  async function act(sp, kind, again = false) {
    setError('');
    if (kind === 'delete') onSpaceLeaving?.(sp.id, true); // 보고 있던 채널이 닫혀도 내가 지운 것이라 까닭을 알리지 않게
    try {
      await window.room.api('POST', `/api/spaces/${sp.id}/${kind}`, kind === 'delete' ? { confirm: true, ...(again ? {} : { rooms: sp.roomCount || 0 }) } : {});
      setAsk(null);
      await load();
    } catch (e) {
      if (kind === 'delete') onSpaceLeaving?.(sp.id, false);
      if (kind === 'delete' && !again && e.code === 'has_rooms') return setAsk({ sp, again: e.message });
      setAsk(null);
      setError(e.message);
    }
  }
  return (
    <div className="user-group">
      <div className="mini-label set-title">{t('settings.org.spaces')}{list?.length > 0 && <span className="set-countchip">{num(list.length)}</span>}</div>
      {error && (list ? <ErrorLine text={failureText(t, error)} /> : <FailRow error={error} onRetry={load} />)}
      {!list && !error && <p className="list-empty"><LoadingText /></p>}
      {list && list.length === 0 && <EmptyState titleAs="strong" title={t('settings.org.noSpaces')} />}
      {ask && (
        <ExitConfirm
          space={ask.sp.id}
          key={ask.again ? 'again' : 'first'} // 다시 묻는 창은 새 창(누른 확인 단추가 잠긴 채 남지 않게)
          title={ask.again ? t('space.dlg.askAgain', { message: ask.again }) : t('settings.org.askDeleteSpace', { name: ask.sp.name, rooms: ask.sp.roomCount || 0 })}
          danger confirmLabel={t('common.delete')} onClose={() => setAsk(null)} onConfirm={() => act(ask.sp, 'delete', !!ask.again)}
        />
      )}
      {list && list.length > 0 && (
        <ul className="user-list flat set-card">
          {list.map((sp) => (
            <li key={sp.id}>
              <SpaceTile space={sp} size="md" />
              <span className="member-text">
                <span className="member-name">{sp.name}{sp.home && <span className="me-tag org">{t('settings.org.homeTag')}</span>}{sp.deletedAt && <span className="me-tag">{t('settings.org.deleted')}</span>}</span>
                <span className="member-sub">{t('settings.org.spaceSub', { members: sp.memberCount, rooms: sp.roomCount, admins: sp.admins?.length ? sp.admins.join(', ') : '' })}</span>
              </span>
              {sp.deletedAt
                ? <BusyButton className="btn text sm" onClick={() => act(sp, 'restore')}>{t('settings.org.restore')}</BusyButton>
                : !sp.home && <button className="btn text sm danger-text" onClick={() => setAsk({ sp })}>{t('common.delete')}</button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// 설정(⌘,): 왼쪽에서 항목을 고르고 오른쪽에서 바꿉니다.
// org: 방 서버의 회사 정보(GET /api/org, 옛 서버면 null, 아직 읽기 전이면 undefined). orgPending: 회사 관리자에게 온 가입 승인 대기 수.
export default function Settings({ user, serverUrl, prefs, initialTab = 'account', focusSection = '', deviceAsks = 0, focusProfile = false, whatsNewDot = false, onWhatsNew, onReplaySetup, pendingUsers = 0, org, orgPending = 0, onOrgRefresh, onSpaceLeaving = null, onOrgPending, onClose, onUser, onPrefs, onLogout, onToast, onUsersChanged, onWiped, rooms = [], onRoomMute, onOpenRoomInfo, onOpenSpace, onMessageAdmin = null }) {
  const { t } = useT();
  // 에이전트에 보내는 자료는 개인정보와 안전 묶음의 따로 된 메뉴예요(DM-80: 연결 화면 맨 아래에 묻혀 있었어요).
  const [tab, setTab] = useState(initialTab);
  const [accountDirty, setAccountDirty] = useState(false); // 계정 탭에 저장하지 않은 내용이 있음
  const [aiSeen, setAiSeen] = useState(initialTab === 'ai'); // AI 탭을 한 번 열었으면 다른 탭으로 옮겨도 내리지 않습니다.
  useEffect(() => { if (tab === 'ai') setAiSeen(true); }, [tab]);
  // 이미 열려 있는 설정으로 사용 한도를 보러 왔으면 그 탭으로 옮겨요(처음 열 때는 initialTab)
  useEffect(() => { if (focusSection === 'limits') setTab('rules'); }, [focusSection]);
  // 창을 열 때 회사 정보를 다시 읽습니다(앱 관리자가 회사 관리자를 바꿨을 수 있음).
  useEffect(() => { onOrgRefresh?.(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // 회사 탭: 회사가 있는 사람(회사 전체 설정)과 앱 관리자(회사 목록). 사용자 관리 탭: 앱 관리자와 회사 관리자(결정 D9).
  const showOrg = hasOrg(org) || user.isAdmin === true;
  const orgAdmin = hasOrg(org) && org.me?.orgAdmin === true;
  const showUsers = user.isAdmin === true || orgAdmin;
  const [botDirty, setBotDirty] = useState(false);
  const dirty = accountDirty || botDirty;
  // 계정·봇 탭에 저장하지 않은 내용이 있으면: Esc 처럼 다른 메뉴로 가거나 [앱으로 돌아가기] 를 누를 때도 한 번 묻고, 가면 고친 내용을 버려요.
  const [leaveAsk, setLeaveAsk] = useState(null); // { go }
  const [accountKey, setAccountKey] = useState(0);
  const guard = (go) => { if (dirty) setLeaveAsk({ go }); else go(); };
  const pickTab = (id) => { if (id === tab) return; if (tab === 'account' || tab === 'bot') guard(() => setTab(id)); else setTab(id); };
  // 앱 관리자: 새 의견·새 신고 수를 왼쪽 메뉴 배지로(폰 설정과 같음)
  const [adminNew, setAdminNew] = useState({ feedback: 0, moderation: 0 });
  useEffect(() => {
    if (!user.isAdmin) return undefined;
    let live = true;
    window.room.api('GET', '/api/feedback').then((r) => { if (live) setAdminNew((c) => ({ ...c, feedback: (r.items || []).filter((x) => x.status === 'new').length })); }).catch(() => {});
    if (user.moderationReports === true) window.room.api('GET', '/api/admin/reports?status=new').then((r) => { if (live) setAdminNew((c) => ({ ...c, moderation: (r.items || []).length })); }).catch(() => {});
    return () => { live = false; };
  }, [user.isAdmin, user.moderationReports, tab === 'feedback' || tab === 'moderation']); // eslint-disable-line react-hooks/exhaustive-deps
  // 서비스 봇 외부 연결의 관리자 몫(서버 공개 주소·서버 연결)은 회사와 관리 › 서버 탭의 한 묶음이에요: 서버가 외부 연결을 켰고 서버가 관리자로 본 계정만. 손볼 연결 수는 왼쪽 메뉴 표시로.
  // 내 연결·내 외부 계정은 서비스 봇 › 설정 › 연결의 [내 계정 연결]에 있어요(r3 D6).
  const connOn = user?.features?.svcBotConnectors === true;
  const conn = useSvcConnect(connOn && user.isAdmin === true);
  const serverConnOn = connOn && conn.data?.admin === true;
  // 왼쪽 메뉴: 묶음(개인·AI·회사와 관리·개인정보와 안전·정보)별로 나누고, 검색은 탭 이름과 그 탭의 항목 이름(keys)에서 찾습니다.
  const tabs = [
    { id: 'account', group: 'personal', label: t('settings.nav.account'), icon: <Icon.Person size={16} />, keys: `${t('settings.keys.account')} ${t('settings.keys.password')} ${t('settings.keys.devices')} ${t('settings.keys.signOut')} ${t('settings.keys.accountDelete')}` },
    { id: 'notify', group: 'personal', label: t('settings.nav.notify'), icon: <Icon.Bell size={16} />, keys: `${t('settings.keys.notify')} ${t('settings.keys.sound')} ${t('settings.keys.notifyMac')}` },
    { id: 'appearance', group: 'personal', label: t('settings.nav.appearance'), icon: <Icon.Panel size={16} />, keys: `${t('settings.keys.appearance')} ${t('settings.keys.mode')} ${t('settings.keys.font')} ${t('settings.keys.media')} ${t('settings.keys.appearanceMac')}` },
    { id: 'language', group: 'personal', label: t('settings.nav.language'), icon: <Icon.Globe size={16} />, keys: t('settings.keys.language', { language: languageKeys() }) },
    { id: 'bot', group: 'agents', label: t('settings.nav.bot'), icon: <Icon.Bot size={16} />, keys: `${t('settings.keys.bot')} ${t('settings.keys.botMac')}` },
    { id: 'rules', group: 'agents', label: t('settings.nav.rules'), icon: <Icon.Sparkle size={16} />, keys: `${t('settings.keys.rules')} ${t('settings.keys.rulesAdmin')}` },
    { id: 'ai', group: 'agents', label: t('settings.nav.ai'), icon: <Icon.Plug size={16} />, keys: `${t('settings.keys.ai')} ${t('settings.keys.aiMac')} ${platformSearchKeys()}` },
    ...(connOn ? [{ id: 'services', group: 'agents', label: t('settings.nav.services'), icon: <Icon.Link size={16} />, keys: t('settings.keys.services') }] : []),
    ...(showOrg ? [{ id: 'org', group: 'admin', label: t('settings.nav.org'), icon: <Icon.Building size={16} />, keys: `${t('settings.keys.org')} ${t('settings.keys.orgMac')}` }] : []),
    ...(showUsers ? [{ id: 'users', group: 'admin', label: t('settings.nav.users'), icon: <Icon.People size={16} />, keys: t('settings.keys.users') }] : []),
    ...(user.isAdmin ? [{ id: 'feedback', group: 'admin', label: t('settings.nav.feedback'), icon: <Icon.Chat size={16} />, keys: t('settings.keys.feedback') }] : []),
    ...(user.isAdmin && user.moderationReports === true ? [{ id: 'moderation', group: 'admin', label: t('settings.nav.moderation'), icon: <Icon.Flag size={16} />, keys: t('settings.keys.moderation') }] : []),
    ...(user.isAdmin ? [{ id: 'server', group: 'admin', label: t('settings.nav.server'), icon: <Icon.Server size={16} />, keys: t('settings.keys.server') }] : []),
    // 에이전트에 보내는 자료(에이전트 전송 동의): 에이전트 연결 목록 끝에 묻혀 있던 것을 따로 한 줄로. 자료가 나가는 일이라 개인정보와 안전 묶음의 첫 줄
    { id: 'consent', group: 'privacy', label: t('settings.nav.consent'), icon: <Icon.Shield size={16} />, keys: t('settings.keys.consent') },
    ...(user.userBlocks === true ? [{ id: 'blocked', group: 'privacy', label: t('settings.nav.blocked'), icon: <Icon.PersonRemove size={16} />, keys: t('settings.keys.blocked') }] : []),
    ...(user.moderationReports === true ? [{ id: 'reports', group: 'privacy', label: t('settings.nav.reports'), icon: <Icon.Flag size={16} />, keys: t('settings.keys.reports') }] : []),
    { id: 'about', group: 'app', label: t('settings.nav.about'), icon: <Icon.Info size={16} />, keys: t('settings.keys.about', { news: !!onWhatsNew }) + ` ${t('settings.keys.support')} ${t('settings.keys.aboutMac')}` },
  ];
  // 열어 둔 탭을 볼 수 없게 되면(앱 관리자·회사 관리자에서 내려옴, 공개 메일, 옛 서버) 계정 탭으로 돌아가요. 회사 정보를 읽는 동안은 기다려요.
  const tabLost = org !== undefined && !tabs.some((tb) => tb.id === tab);
  useEffect(() => { if (tabLost) setTab('account'); }, [tabLost]);
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const shownTabs = searchSettings(query, (want) => tabs.filter((tb) => matchesSetting(`${tb.label} ${tb.keys}`, want))) || tabs;
  const groups = [...new Set(shownTabs.map((tb) => tb.group))];
  const groupLabel = { personal: t('settings.group.personal'), agents: t('settings.group.agents'), admin: t('settings.group.admin'), privacy: t('settings.group.privacy'), app: t('settings.group.app') };
  // 고른 메뉴의 흰 타일이 위아래로 미끄러져 옮겨 가요(lib/slideThumb.js). 검색에 걸러져 안 보이면 숨어요.
  const nav = useRef(null);
  // 메뉴를 바꾸면 새 화면은 맨 위부터(앞 화면에서 내려 둔 만큼 내려간 채 열렸어요)
  const main = useRef(null);
  useLayoutEffect(() => { if (main.current) main.current.scrollTop = 0; }, [tab]);
  useSlideThumb(nav, { item: '.set-tab.on', variant: 'nav' });
  return (
    // 설정은 팝업 창이 아니라 앱 화면 전체가 넘어가는 페이지입니다(Codex 처럼). 왼쪽 위 [앱으로 돌아가기]·Esc 로 원래 화면으로 돌아옵니다.
    <FullPage className="settings" label={t('settings.title')} onClose={onClose} lockEscape={dirty}>
      <nav ref={nav} className="set-nav" aria-label={t('settings.menu')}>
        <button type="button" className="set-back" onClick={() => guard(onClose)}><Icon.Left size={16} />{t('settings.back')}<kbd className="kbd">esc</kbd></button>
        {/* 프로필 카드: 누르면 계정 탭 */}
        <button type="button" className="set-profile" onClick={() => pickTab('account')}>
          <Avatar id={user.id} name={cardName(user)} />
          <span className="set-profile-text"><b>{cardName(user)}</b>{cardMail(user) && <span>{cardMail(user)}</span>}</span>
        </button>
        <label className="set-search">
          <Icon.Search size={14} />
          <input value={query} placeholder={t('settings.search')} aria-label={t('settings.search')} onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === 'Enter' && shownTabs[0]) { e.preventDefault(); pickTab(shownTabs[0].id); }
              if (e.key === 'Escape' && query) { e.stopPropagation(); setQuery(''); }
            }} />
        </label>
        {groups.map((g) => (
          <div key={g} className="set-nav-group" role="group" aria-label={groupLabel[g]}>
            <div className="set-nav-title">{groupLabel[g]}</div>
            {shownTabs.filter((tb) => tb.group === g).map((tb) => (
              <button key={tb.id} data-tab={tb.id} className={`set-tab${tab === tb.id ? ' on' : ''}`} aria-current={tab === tb.id ? 'page' : undefined} data-autofocus={tab === tb.id || undefined} onClick={() => pickTab(tb.id)}>{tb.icon}{tb.label}{tb.id === 'account' && <CountBadge n={deviceAsks} />}{tb.id === 'users' && <CountBadge n={(user.isAdmin ? pendingUsers : 0) + (orgAdmin ? orgPending : 0)} />}{tb.id === 'feedback' && <CountBadge n={adminNew.feedback} />}{tb.id === 'moderation' && <CountBadge n={adminNew.moderation} />}{tb.id === 'server' && serverConnOn && conn.needsServer > 0 && <span className="set-warn" role="img" aria-label={t('settings.nav.connNeeds', { n: conn.needsServer })} title={t('settings.nav.connNeeds', { n: conn.needsServer })}><Icon.Warn size={13} /></span>}{tb.id === 'about' && whatsNewDot && onWhatsNew && <NewDot />}</button>
            ))}
          </div>
        ))}
        {!shownTabs.length && <p className="set-nav-empty">{t('settings.noMatch', { query: query.trim() })}</p>}
        {/* 사람 초대는 설정이 아니라 채널 메뉴에서: 찾는 사람에게 길을 알려 줘요 */}
        {INVITE_WORDS.test(q) && <p className="set-nav-empty set-nav-hint">{t('settings.searchInvite')}</p>}
      </nav>
      <div ref={main} className="set-main">
        <div className="set-toolbar" aria-hidden="true" />
        <div className="set-body">
          <span className="set-tile" aria-hidden="true">{tabs.find((tb) => tb.id === tab)?.icon}</span>
          {/* 계정 탭은 다른 탭으로 옮겨도 내려가지 않게 숨겨 둡니다(저장하지 않은 프로필이 사라지지 않게). */}
          <div className="set-pane" hidden={tab !== 'account'}><Account key={accountKey} serverUrl={serverUrl} shown={tab === 'account'} user={user} onUser={onUser} onToast={onToast} focusProfile={focusProfile} onDirty={setAccountDirty} onOpenTab={pickTab} onOpenSpace={onOpenSpace} /></div>
          {/* AI 탭도 처음 연 뒤에는 숨겨 두기만 합니다(MCP 서버 추가 칸에 쓰던 내용이 사라지지 않게). */}
          {(aiSeen || tab === 'ai') && <div className="set-pane" hidden={tab !== 'ai'}><Ai prefs={prefs} onPrefs={onPrefs} onToast={onToast} rooms={rooms} shown={tab === 'ai'} /></div>}
          {tab === 'bot' && <BotSettings key={JSON.stringify([serverUrl, user.id])} user={user} onToast={onToast} onDirty={setBotDirty} />}
          {tab === 'rules' && <AiRules prefs={prefs} onPrefs={onPrefs} admin={user.isAdmin === true} onToast={onToast} focus={focusSection} />}
          {tab === 'rules' && <LeftoverWorkspaces onToast={onToast} />}
          {tab === 'services' && connOn && <ConnectedServices user={user} onToast={onToast} onServer={serverConnOn ? () => pickTab('server') : null} onMessageAdmin={onMessageAdmin} />}
          {tab === 'appearance' && <Appearance prefs={prefs} onPrefs={onPrefs} user={user} />}
          {tab === 'language' && <LanguageTab prefs={prefs} onPrefs={onPrefs} />}
          {tab === 'about' && <About whatsNewDot={whatsNewDot} onWhatsNew={onWhatsNew} onReplaySetup={onReplaySetup} onWiped={onWiped} onToast={onToast} />}
          {tab === 'notify' && <Notify prefs={prefs} onPrefs={onPrefs} rooms={rooms} onRoomMute={onRoomMute} onOpenRoomInfo={onOpenRoomInfo} onToast={onToast} />}
          {tab === 'org' && showOrg && <Org org={org} meId={user?.id} appAdmin={user.isAdmin === true} connOn={connOn} onOrgRefresh={onOrgRefresh} onSpaceLeaving={onSpaceLeaving} onToast={onToast} />}
          {tab === 'feedback' && user.isAdmin && <FeedbackAdmin onToast={onToast} />}
          {tab === 'consent' && <><h2>{t('settings.nav.consent')}</h2><BotConsentSettings rooms={rooms} heading={false} /></>}
          {tab === 'reports' && user.moderationReports === true && <><h2>{t('settings.nav.reports')}</h2><ReportHistory api={window.room.api} /></>}
          {tab === 'blocked' && user.userBlocks === true && <><h2>{t('settings.nav.blocked')}</h2><BlockedUsers api={window.room.api} /></>}
          {tab === 'moderation' && user.isAdmin && user.moderationReports === true && <><h2>{t('settings.nav.moderation')}</h2><ReportHistory api={window.room.api} me={user.id} admin onToast={onToast} onUsersChanged={onUsersChanged} /></>}
          {tab === 'users' && showUsers && <Users me={user} org={org} focus={focusSection} pendingUsers={pendingUsers} orgPending={orgPending} onOrgPending={onOrgPending} onOrgRefresh={onOrgRefresh} onToast={onToast} onChanged={onUsersChanged} />}
          {/* 서버 상태(경고·마지막 DB 사본)·서비스 봇 서버 연결·감사 기록은 앱 관리자의 서버 탭 한 곳에. 설정 검색의 "서버 상태"가 이 탭으로 와요. */}
          {tab === 'server' && user.isAdmin && <ServerPage serverUrl={serverUrl} conn={connOn ? conn : null} onToast={onToast} />}
        </div>
      </div>
      {leaveAsk && <Confirm title={t('account.askLeave')} confirmLabel={t('account.leave')} onClose={() => setLeaveAsk(null)}
        onConfirm={() => { const { go } = leaveAsk; setLeaveAsk(null); setAccountDirty(false); setBotDirty(false); setAccountKey((n) => n + 1); go(); }} />}
    </FullPage>
  );
}
const INVITE_WORDS = /초대|invite/i; // hangul-ok: 검색어 맞추기(사람이 찾는 말, 화면에 보이지 않음)

// 새 기기 로그인 요청: 기다리는 것이 있을 때만 보여요. 답은 띠·알림에서 여는 것과 같은 창(components/NewDeviceDialog.jsx)에서 해요.
// 창이 앞에 있고 계정 탭을 보는 동안만 6초마다 다시 읽어요(shown).
function ReplacementRequests({ shown = true }) {
  const { t } = useT();
  const [list, setList] = useState({ requests: [], approved: [] }); // approved: 승인했지만 새 기기가 아직 마치지 않은 것. 그사이에는 승인을 취소할 수 있어요
  const [problem, setProblem] = useState('');
  const [failed, setFailed] = useState(0); // 이어서 못 읽은 수. 6초마다 스스로 다시 읽고, 세 번 이어 안 되면 요청이 없는 것처럼 숨기지 않고 말해요
  const load = useCallback(() => window.room.keyReplacementRequests?.().then((out) => { setList({ requests: out?.requests || [], approved: out?.approved || [] }); setFailed(0); })
    .catch(() => setFailed((n) => n + 1)), []);
  useEffect(() => {
    if (!shown) return undefined;
    load();
    const look = () => { if (document.hasFocus()) load(); };
    const interval = setInterval(look, 6000);
    window.addEventListener('focus', look);
    return () => { clearInterval(interval); window.removeEventListener('focus', look); };
  }, [load, shown]);
  useEffect(() => window.room.onEvent?.((m) => { if (asksChanged(m)) load(); }), [load]); // 새 요청·끝난 요청은 6초를 기다리지 않아요
  const open = (requestId) => { setProblem(''); return window.room.keyReplacementShow(requestId).then((found) => { if (!found) return load(); }).catch((e) => setProblem(e.message)); };
  const row = (r, note, action) => (
    <div className="set-row set-dev" key={r.requestId}>
      <span className="set-devic" aria-hidden="true"><Icon.Laptop size={18} /></span>
      <div className="set-title-wrap"><div className="set-title">{r.device || t('settings.newDevice.unknown')}</div>{note && <p className="set-row-desc">{note}</p>}</div>
      <BusyButton className="btn sm" onClick={() => open(r.requestId)}>{action}</BusyButton>
    </div>
  );
  if (!list.requests.length && !list.approved.length && failed < 3) return null;
  return <>
    <h3>{t('settings.newDevice.title')}</h3>
    {problem && <ErrorLine text={problem} />}
    {failed > 2 && !list.requests.length && !list.approved.length && <ErrorLine text={t('settings.newDevice.loadFail')} onRetry={load} />}
    {(list.requests.length > 0 || list.approved.length > 0) && <div className="set-rows">
      {list.requests.map((r) => row(r, r.device && t('settings.newDevice.reportedBy'), t('settings.keyAsks.review')))}
      {list.approved.map((r) => row(r, t('settings.newDevice.approved'), t('settings.newDevice.revoke')))}
    </div>}
  </>;
}

// 메시지 보기 요청: 사람마다 한 줄. [확인]을 누르면 저절로 뜨는 것과 같은 창에서 답해요(승인은 메인이 띄운 창에서만 받아요).
function KeyAsks() {
  const { t } = useT();
  const [asks, setAsks] = useState([]);
  useEffect(() => {
    window.room.keyAsks?.().then((list) => setAsks(list || [])).catch(() => {});
    return window.room.onKeyAsks?.((list) => setAsks(list || []));
  }, []);
  const people = askPeople(asks);
  if (!people.length) return null;
  return (
    <>
      <h3>{t('settings.keyAsks.title')}</h3>
      <div className="set-rows">
        {people.map((p) => (
          <div className="set-row set-dev" key={p.userId}>
            <Avatar id={p.userId} name={p.name} size="md" />
            <div className="set-title-wrap"><div className="set-title">{wantsText(t, p)}</div>{p.email && <p className="set-row-desc">{p.email}</p>}</div>
            <BusyButton className="btn sm" onClick={() => window.room.keyAskOpen(p.userId).catch(() => {})}>{t('settings.keyAsks.review')}</BusyButton>
          </div>
        ))}
      </div>
    </>
  );
}

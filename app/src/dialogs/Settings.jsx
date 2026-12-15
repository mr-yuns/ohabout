import { BRAND_NAME, SUPPORT_EMAIL } from '../../core/brand.mjs';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppMark } from '../ui/AppMark.jsx';
import SettingsConnections, { useSvcConnect } from './SettingsConnections.jsx';
import { Avatar, BusyButton, Confirm, CountBadge, Dot, EmptyState, ErrorLine, Field, FullPage, HelpTip, Icon, IconButton, LoadingText, Menu, MenuItem, Modal, NewDot, RoomTile, Seg, Select, Toggle, radioKeys, radioTabs } from '../ui.jsx';
import { aiCheckLabel, dateText, num, whenText } from '../lib/format.js';
import { connectedInCheck, platformDisconnected } from '../../core/platformPick.mjs';
import { BOT_ALIAS_MAX, isolationBusy, isolationCheckTargets, isolationRows, isolationSummary, aliasProblem, cleanAlias, defaultBotName, withJosa } from '../../core/botName.mjs';
import BotConsentSettings from '../components/BotConsentSettings.jsx';
import BotMemoryEditor from '../components/BotMemory.jsx';
import MyStyleSettings from '../components/MyStyleSettings.jsx';
import { ACCENT_OPTIONS, AccentPicker, THEME_MODE_OPTIONS, useTheme } from '../components/ThemePicker.jsx';
import { botOthersOf } from '../../core/settings.mjs';
import { cleanLanguage, LOCALES } from '../../core/i18n/locale.mjs';
import { useT, languageChoices } from '../lib/i18n.jsx';
import { tSlots } from '../lib/tSlots.jsx';
import { createI18n } from '../../core/i18n/index.mjs';
import { openProfile } from '../lib/profileCard.js';
import { muteCandidates, mutedRooms } from '../../core/notifyRooms.mjs';
import { flowStartText } from '../../core/flowStart.mjs';
import { roomWord, unnamed } from '../../core/roomTerms.mjs';
import { pairedSettings } from '../../core/settingsSync.mjs';
import { USAGE_WARN_RANGE, usageWarnAt } from '../../electron/usage.mjs';
import { PASSWORD_MIN, passwordMinOf } from '../../electron/passwordRule.mjs';
import { sentenceLines } from '../lib/lines.js';
import { useSlideThumb } from '../lib/slideThumb.js';
import { copyLabel, useCopy } from '../lib/copy.js';
import { putPhoto, loadPhoto, cropPhoto } from '../lib/profiles.js';
import PhotoCrop from './PhotoCrop.jsx';
import { SpaceTile } from '../components/SpaceSwitcher.jsx';
import FeedbackAdmin from './FeedbackAdmin.jsx';
import FeedbackDialog from './FeedbackDialog.jsx';
import '../accountDelete.css';
import ReportHistory from '../components/ReportHistory.jsx';
import { BlockedUsers } from '../components/UserBlocks.jsx';
import ServiceLinks from '../components/ServiceLinks.jsx';
import OrgHomeDialog from './OrgHomeDialog.jsx';
import AiLoginButton from '../components/AiLogin.jsx';
import PullRefresh from '../components/PullRefresh.jsx';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import DefaultFolderField from './DefaultFolderField.jsx';
import { AiDefaultRows } from './AiDefaults.jsx';
import { companiesOf, companyOf, hasOrg, signupRequests } from '../lib/org.js';
import AgentIcon, { PlatformIcon } from '../components/AgentIcon.jsx';
import { agentIconOf, chatAgents, terminalAgents } from '../lib/agentCatalog.js';
import { externalLinkProps } from '../lib/externalLink.js';
import { failReason } from '../lib/updateProgress.js';
import LeftoverWorkspaces from '../components/LeftoverWorkspaces.jsx';
import DeleteAccount from './AccountDelete.jsx';
import { useScreenFail } from '../lib/appNotice.js';

const TONES = [0, 1, 2, 3, 4, 5]; // 아바타 색(styles.css 의 tone-0 … tone-5)

// 설정 › 계정 › 저장된 계정: 이 Mac 에 로그인해 둔 계정. 눌러서 바꾸고, 계정을 더할 수 있어요(로그인 화면의 저장된 계정과 같은 목록).
function SavedAccountsRow({ user, onSwitchAccount }) {
  const { t } = useT();
  const [list, setList] = useState(null);
  const [expired, setExpired] = useState({});
  useEffect(() => {
    window.room.accounts?.().then((r) => setList(Array.isArray(r) ? r : [])).catch(() => setList([]));
    window.room.accountsExpired?.().then((r) => setExpired(r || {})).catch(() => {});
  }, []);
  if (!list || !onSwitchAccount) return null;
  const host = (url) => { try { return new URL(url).host; } catch { return ''; } };
  // 모든 계정이 같은 서버면 서버 주소는 보이지 않아요(다른 서버의 계정이 섞였을 때만 구분용으로 보여요)
  const manyServers = new Set(list.map((a) => host(a.serverUrl))).size > 1;
  return (
    <div className="set-row stack">
      <SetTitle title={t('account.saved.title')} desc={t('account.saved.desc')} />
      <div className="set-accts">
        {list.map((a) => (
          <div key={a.id} className={`set-acct${a.current ? ' cur' : ''}`}>
            {a.current ? <Avatar id={user.id} name={user.name} size="sm" /> : <span className="avatar sm tone-5" aria-hidden="true">{String(a.name || a.email)[0]}</span>}
            <span className="grow"><b>{a.email}</b><small>{[a.name && a.name !== a.email ? a.name : '', manyServers ? host(a.serverUrl) : '', a.unread > 0 ? t('account.saved.unread', { n: a.unread }) : ''].filter(Boolean).join(' · ')}</small></span>
            {a.current ? <span className="pill ok">{t('account.saved.current')}</span>
              : expired[a.id] ? <button type="button" className="btn sm" onClick={() => onSwitchAccount(a.id)}>{t('account.saved.relogin')}</button>
              : <button type="button" className="btn sm" onClick={() => onSwitchAccount(a.id)}>{t('account.saved.switch')}</button>}
          </div>
        ))}
        <button type="button" className="set-addline" onClick={() => onSwitchAccount(null)}><Icon.Plus size={14} />{t('account.saved.add')}</button>
      </div>
    </div>
  );
}

// 설정 › 계정 › 로그인한 기기: 서버가 아는 이 계정의 로그인 기기(폰·Mac). 다른 기기는 로그아웃시킬 수 있어요.
function DevicesGroup({ onToast, refreshRef = null }) {
  const { t } = useT();
  const [list, setList] = useState(null);
  const [menu, setMenu] = useState(null);
  const [ask, setAsk] = useState(null);
  const [loadError, setLoadError] = useState('');
  const fetchList = () => window.room.api('GET', '/api/me/devices').then((r) => { setList(r.devices); setLoadError(''); });
  const load = () => fetchList().catch((e) => setLoadError(e.message || t('account.devices.loadError')));
  if (refreshRef) refreshRef.current = fetchList;
  useEffect(() => { load(); }, [t]); // eslint-disable-line react-hooks/exhaustive-deps
  // 못 불러왔으면 붉은 줄 + [다시 시도] 대신 앱 맨 위 안내 띠(↻ = 다시 읽기), 여기는 중립 한 줄.
  useScreenFail(loadError && !list ? loadError : '', () => { setLoadError(''); return load(); });
  if (!list && !loadError) return null;
  if (loadError && !list) return (<><h3>{t('account.devices.title')}</h3><p className="hint">{t('misc.notice.notLoaded')}</p></>);
  if (!list.length) return null;
  const sub = (d) => t('account.devices.sub', { mobile: d.client === 'mobile', current: !!d.current, last: d.current ? '' : whenText(d.lastSeen), push: !!d.push });
  return (
    <>
      <h3>{t('account.devices.title')}{list.length > 0 && <span className="set-countchip">{list.length}</span>}</h3>
      <p className="set-row-desc set-gdesc">{t('account.devices.desc')}</p>
      <div className="set-rows" data-k="devices">
        {list.map((d) => (
          <div key={d.id} className="set-row set-dev">
            <span className="set-devic" aria-hidden="true">{d.client === 'mobile' ? <Icon.Phone size={18} /> : <Icon.Laptop size={18} />}</span>
            <div className="set-title-wrap"><div className="set-title"><b>{d.device || (d.client === 'mobile' ? t('account.devices.phone') : t('account.devices.mac'))}</b>{d.current && <span className="me-tag">{t('account.devices.thisMac')}</span>}</div><p className="set-row-desc">{sub(d)}</p></div>
            {!d.current && <button type="button" className="icon-btn" aria-label={t('account.devices.menuFor', { name: d.device || t('account.devices.device') })} aria-haspopup="menu" title={t('account.devices.menu')} onClick={(e) => setMenu({ d, el: e.currentTarget })}><Icon.More size={16} /></button>}
          </div>
        ))}
      </div>
      {menu && (
        <Menu anchor={menu.el} align="right" width={220} onClose={() => setMenu(null)}>
          <MenuItem icon={<Icon.Edit size={15} />} onClick={() => { setMenu(null); onToast(t('account.devices.renameHint')); }}>{t('account.devices.rename')}</MenuItem>
          <MenuItem danger icon={<Icon.Exit size={15} />} onClick={() => { const d = menu.d; setMenu(null); setAsk(d); }}>{t('account.devices.signOut')}</MenuItem>
        </Menu>
      )}
      {ask && <Confirm title={t('account.devices.askSignOut', { name: ask.device || t('account.devices.thisDevice') })} confirmLabel={t('account.signOut')} danger onClose={() => setAsk(null)}
        onConfirm={async () => { try { await window.room.api('DELETE', `/api/me/devices/${ask.id}`); onToast(t('account.devices.signedOut')); await load(); } catch (e) { onToast(e.message, null, 'error'); } setAsk(null); }} />}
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
      onToast?.(v ? t('settings.selfHide.hidden') : t('settings.selfHide.shown'));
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

function Account({ user, onUser, onToast, focusProfile, onDirty, onSwitchAccount, shown = true, onOpenTab }) {
  const devicesRef = useRef(null);
  // 위로 당겨(또는 F5·⌘R) 새로 고침: 로그인한 기기 목록을 다시 읽어요(입력 칸은 그대로).
  const pull = usePullRefresh(async () => { await devicesRef.current?.(); }, { disabled: !shown });
  const { t } = useT();
  const [name, setName] = useState(user.name);
  const [title, setTitle] = useState(user.title || '');
  const [statusText, setStatusText] = useState(user.statusText || '');
  const [tone, setTone] = useState(user.tone ?? null); // null: 계정 번호로 자동
  const [photo, setPhoto] = useState(undefined); // undefined: 그대로 · '': 지우기 · data URL: 새 사진
  const photoInput = React.useRef(null);
  const [cropping, setCropping] = useState(null); // 고른 사진(자르기 창이 열려 있는 동안)
  const [askSwitch, setAskSwitch] = useState(null); // 저장하지 않은 프로필이 있을 때 계정을 바꾸기 전 확인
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
  const dirty = name.trim() !== user.name || title.trim() !== (user.title || '') || statusText.trim() !== (user.statusText || '') || tone !== (user.tone ?? null) || photo !== undefined;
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
      const sent = { name: name.trim(), title: title.trim(), statusText: statusText.trim(), tone };
      const sentPhoto = photo;
      const r = await window.room.api('PATCH', '/api/me', { ...sent, ...(photo !== undefined ? { photo } : {}) });
      if (photo) putPhoto(r.user.id, r.user.photoV, photo);
      setPhoto((p) => (p === sentPhoto ? undefined : p)); // 저장하는 사이 사진을 다시 바꿨으면 그 변경은 남깁니다
      // 서버가 정리해 저장한 값(보이지 않는 글자·겹친 빈칸을 뺀 것)으로 칸을 맞춥니다. 그래야 저장한 뒤에도 '저장 안 함'으로 남지 않습니다.
      // 저장하는 사이 다시 고친 칸은 그대로 둡니다(보낸 값 그대로인 칸만 서버 값으로).
      setName((v) => (v.trim() === sent.name ? r.user.name : v));
      setTitle((v) => (v.trim() === sent.title ? r.user.title || '' : v));
      setStatusText((v) => (v.trim() === sent.statusText ? r.user.statusText || '' : v));
      setTone((v) => (v === sent.tone ? r.user.tone ?? null : v));
      onUser(r.user);
      onToast(t('account.profile.saved'));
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
      return false;
    }
  }

  const toneTab = radioTabs([null, ...TONES].map((n) => tone === n));
  const [pwOpen, setPwOpen] = useState(false);
  const [again, setAgain] = useState('');
  const hasPhoto = photo ? true : photo === undefined && user.photoV > 0;
  const revert = () => { setName(user.name); setTitle(user.title || ''); setStatusText(user.statusText || ''); setTone(user.tone ?? null); setPhoto(undefined); setProfileError(''); };
  const closePw = () => { setPwOpen(false); setCur(''); setNext(''); setAgain(''); setError(''); };
  return (
    <>
      <PullRefresh pull={pull} />
      <h2>{t('settings.nav.account')}</h2>
      <p className="set-sub">{t('account.sub')}</p>
      {/* 프로필 카드 하나: 위에 사진·이름, 가운데 칸, 아래에 저장(docs/design/screens/settings.md) */}
      <div className="set-rows set-prof" data-section="profile">
        <div className="set-prof-top">
          <div className="set-prof-pic">
            <Avatar id={user.id} name={name} tone={tone} photo={photo} size="xl" />
            <button type="button" className="set-pic-edit" aria-label={t('account.profile.pickPhoto')} title={t('account.profile.pickPhoto')} onClick={() => photoInput.current?.click()}><Icon.Camera size={14} /></button>
          </div>
          <div className="set-prof-id"><b>{name.trim() || t('account.profile.noName')}</b><span>{title.trim() || t('account.profile.noTitle')}</span>{statusText.trim() && <span className="set-prof-status">{statusText.trim()}</span>}</div>
          <input ref={photoInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { pickPhoto(e.target.files?.[0]); e.target.value = ''; }} />
          <div className="set-prof-pbtn">
            <button type="button" className="btn sm" onClick={() => photoInput.current?.click()}>{t('account.profile.pickPhoto')}</button>
            {hasPhoto && <button type="button" className="btn text sm" onClick={() => setPhoto('')}>{t('account.profile.removePhoto')}</button>}
          </div>
          {cropping && <PhotoCrop img={cropping} onClose={() => setCropping(null)} onApply={(area) => { setPhoto(cropPhoto(cropping, area)); setCropping(null); }} />}
        </div>
        <div className="set-prof-f">
          <div className="field-row">
            <Field label={t('account.profile.name')} htmlFor="s-name"><input id="s-name" className="input" data-autofocus={focusProfile ? true : undefined} value={name} maxLength={30} aria-invalid={!name.trim()} onChange={(e) => setName(e.target.value)} />{!name.trim() && <small className="set-err">{t('account.profile.nameRequired')}</small>}</Field>
            <Field label={t('account.profile.title')} htmlFor="s-title"><input id="s-title" className="input" value={title} maxLength={30} placeholder={t('account.profile.titlePh')} onChange={(e) => setTitle(e.target.value)} /></Field>
          </div>
          <Field label={t('account.profile.email')}><div className="set-value plain">{user.email}</div></Field>
          <Field label={t('account.profile.status')} aside={<small className="set-count">{statusText.length}/60</small>} htmlFor="s-status"><input id="s-status" className="input" value={statusText} maxLength={60} placeholder={t('account.profile.statusPh')} onChange={(e) => setStatusText(e.target.value)} /></Field>
          <Field label={t('account.profile.photoAndColor')}>
            {/* 라디오 묶음: Tab 은 고른 색에만 서고, 방향키·Home·End 로 고릅니다(ui.jsx 의 radioKeys). */}
            <span className="tone-picks" role="radiogroup" aria-label={t('account.profile.avatarColor')} onKeyDown={radioKeys}>
              <button type="button" role="radio" aria-checked={tone === null} tabIndex={toneTab(0)} className={`tone-pick auto${tone === null ? ' on' : ''}`} onClick={() => setTone(null)}>{t('account.profile.auto')}</button>
              {TONES.map((n) => <button key={n} type="button" role="radio" aria-checked={tone === n} aria-label={t('account.profile.colorN', { n: n + 1 })} tabIndex={toneTab(n + 1)} className={`tone-pick tone-${n}${tone === n ? ' on' : ''}`} onClick={() => setTone(n)}>{tone === n && <Icon.Check size={13} />}</button>)}
            </span>
          </Field>
        </div>
        <div className="set-foot-bar">
          {profileError ? <span className="set-err" role="alert">{sentenceLines(profileError)}</span> : dirty ? <span className="set-dirty"><i />{t('account.profile.dirty')}</span> : null}
          <span className="grow" />
          {dirty && <button type="button" className="btn text" onClick={revert}>{t('account.profile.revert')}</button>}
          <BusyButton className="btn primary" disabled={!dirty || !name.trim()} onClick={saveProfile}>{t('common.save')}</BusyButton>
        </div>
      </div>

      {user.features?.selfHide && <SelfHide user={user} onUser={onUser} onToast={onToast} />}

      <h3>{t('account.login.title')}</h3>
      <div className="set-rows">
        <div className="set-row">
          <SetTitle title={t('account.login.password')} desc={t('account.login.passwordDesc')} />
          <button type="button" className="btn sm" onClick={() => setPwOpen(true)}><Icon.Lock size={14} />{t('account.login.change')}</button>
        </div>
        <SavedAccountsRow user={user} onSwitchAccount={(id) => (dirty ? setAskSwitch({ id }) : onSwitchAccount(id))} />
      </div>
      {askSwitch && <Confirm title={askSwitch.id ? t('account.askSwitch') : t('account.askAdd')} confirmLabel={askSwitch.id ? t('account.saved.switch') : t('account.saved.add')} onClose={() => setAskSwitch(null)} onConfirm={() => { const id = askSwitch.id; setAskSwitch(null); onSwitchAccount(id); }} />}
      <DevicesGroup onToast={onToast} refreshRef={devicesRef} />
      {pwOpen && (
        <Modal title={t('account.login.change')} size="sm" onClose={closePw}
          foot={<><button type="button" className="btn" onClick={closePw}>{t('common.cancel')}</button>
            <BusyButton className="btn primary" disabled={!cur || next.length < pwMin || next !== again} onClick={async () => { if (await save({ currentPassword: cur, newPassword: next }, t('account.login.changed'))) closePw(); }}>{t('account.login.apply')}</BusyButton></>}>
          <Field label={t('account.login.current')} htmlFor="s-cur"><input id="s-cur" className="input" type="password" data-autofocus value={cur} onChange={(e) => setCur(e.target.value)} /></Field>
          <Field label={t('account.login.next')} htmlFor="s-next"><input id="s-next" className="input" type="password" value={next} placeholder={t('account.login.minLen', { n: pwMin })} onChange={(e) => setNext(e.target.value)} /></Field>
          <Field label={t('auth.pwConfirm')} htmlFor="s-again"><input id="s-again" className="input" type="password" value={again} onChange={(e) => setAgain(e.target.value)} />{again && next !== again && <small className="set-err">{t('auth.pwDiffer')}</small>}</Field>
          {error && <div className="error-text" role="alert">{sentenceLines(error)}</div>}
        </Modal>
      )}

      <KeyAsks />
      <ReplacementRequests />

      <DeleteAccount onOpenTab={onOpenTab} />

    </>
  );
}
// 정보: 앱 버전·릴리스 노트·서비스 링크와, 이 Mac 에 남은 내 자료 지우기(계정 탭에서 옮김 — 자주 쓰지 않는 것을 한곳에).
// 오픈소스 고지 창: 빌드 때 package-lock.json 에서 만든 목록(licenses/third-party.json)을 이름으로 검색하고, 줄을 누르면 사용권 전문이 펼쳐져요.
function LicensesDialog({ onClose }) {
  const { t } = useT();
  const [q, setQ] = useState('');
  const [data, setData] = useState(null); // null 읽는 중 · { error } · { items }
  useEffect(() => { window.room.openSourceList().then((d) => setData(d)).catch((e) => setData({ error: e.message || t('settings.licenses.loadError') })); }, [t]);
  const items = data?.items || [];
  const list = items.filter((o) => !q.trim() || `${o.name} ${o.license}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Modal title={t('settings.licenses.title')} size="md" desc={data?.items ? t('settings.licenses.desc', { n: items.length }) : undefined} onClose={onClose}>
      <label className="set-find"><Icon.Search size={14} /><input autoFocus value={q} placeholder={t('settings.licenses.searchPh')} aria-label={t('settings.licenses.searchLabel')} onChange={(e) => setQ(e.target.value)} /></label>
      <div className="set-oss">
        {!data && <p className="hint" role="status"><LoadingText /></p>}
        {data?.error && <ErrorLine text={data.error} />}
        {list.map((o) => (
          <details key={`${o.name}@${o.version}`} className="set-ossrow">
            <summary><b>{o.name}</b>{o.version && <span>{o.version}</span>}<span className={`set-osstag${o.open ? '' : ' warn'}`}>{o.open ? o.license : t('settings.licenses.notOpen')}</span></summary>
            {!o.open && <p>{t('settings.licenses.notOpenNote', { license: o.license })}</p>}
            {o.text ? <pre className="set-osstext">{o.text}</pre> : <p>{t('settings.licenses.fullText')}</p>}
          </details>
        ))}
        {data?.items && !list.length && <p className="hint">{t('settings.licenses.noResults')}</p>}
      </div>
    </Modal>
  );
}

function About({ whatsNewDot = false, onWhatsNew, onReplaySetup, onWiped, onToast }) {
  const { t } = useT();
  const [appVersion, setAppVersion] = useState('');
  const [wiped, setWiped] = useState(false);
  const [error, setError] = useState('');
  const [upd, setUpd] = useState({ state: 'idle', version: null }); // idle · checking · latest · new
  // 업데이트 길(main.mjs updateInfo): canInstall 이면 [업데이트], moveNeeded 면 [응용 프로그램 폴더로 옮기기], 둘 다 아니면 [설치 명령 복사]
  const [how, setHow] = useState({ canInstall: true, moveNeeded: false, command: '' });
  // 업데이트가 실패한 까닭: 지나가는 알림이 아니라 이 카드 아래에 남겨 둡니다(진행 줄의 실패도 같이 보임).
  const [updFail, setUpdFail] = useState('');
  const [oss, setOss] = useState(false);
  const [feedback, setFeedback] = useState(false); // 의견 보내기 창(내 메뉴와 같은 창)
  const takeInfo = (i) => { if (i) setHow({ canInstall: !!i.canInstall, moveNeeded: !!i.moveNeeded, command: i.command || '' }); return i; };
  useEffect(() => { window.room.feedbackEnv?.().then((e) => setAppVersion(e?.appVersion || '')).catch(() => {}); }, []);
  useEffect(() => { window.room.updateInfo?.().then((i) => takeInfo(i)?.version && setUpd({ state: 'new', version: i.version })).catch(() => {}); }, []);
  useEffect(() => {
    const show = (p) => setUpdFail(p?.stage === 'failed' ? failReason(p) : '');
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
  // 내가 미룬 업데이트(postponed)는 실패가 아니라 평범한 알림으로 보입니다.
  const install = () => { setUpdFail(''); return window.room.installUpdate(true).then((r) => { if (r?.postponed) onToast?.(r.notice); }).catch((e) => setUpdFail(e.message)); };
  const move = () => { setUpdFail(''); return window.room.moveApp().catch((e) => setUpdFail(e.message)); };
  const copyCommand = () => window.room.copyText(how.command).then(() => onToast?.(t('nav.app.installCopied'))).catch((e) => setUpdFail(e.message));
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
      <p className="set-sub">{onWhatsNew ? t('settings.about.subNews') : t('settings.about.sub')}</p>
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
      <div className="set-rows">
        {onReplaySetup && (
          <div className="set-row">
            <SetTitle title={t('settings.about.setup')} desc={t('settings.about.setupDesc')} />
            <button type="button" className="btn sm" onClick={onReplaySetup}>{t('settings.about.replaySetup')}</button>
          </div>
        )}
        <div className="set-row">
          <SetTitle title={t('nav.rail.feedback')} desc={t('settings.about.feedbackDesc')} />
          <button type="button" className="btn sm" onClick={() => setFeedback(true)}><Icon.Chat size={14} />{t('nav.rail.feedback')}</button>
        </div>
        <div className="set-row">
          <SetTitle title={t('settings.about.support')} desc={t('settings.about.supportDesc', { email: SUPPORT_EMAIL })} />
          <button type="button" className="btn sm" onClick={() => window.room.openExternal(`mailto:${SUPPORT_EMAIL}`)}><Icon.Mail size={14} />{t('settings.about.supportMail')}</button>
        </div>
        <div className="set-row">
          <SetTitle title={t('settings.licenses.title')} desc={t('settings.about.ossDesc')} />
          <button type="button" className="btn sm" onClick={() => setOss(true)}>{t('settings.about.view')}</button>
        </div>
        <div className="set-row">
          <SetTitle title={t('settings.about.logs')} desc={t('settings.about.logsDesc')} />
          <BusyButton className="btn sm" onClick={() => window.room.openLogs().catch((e) => onToast?.(e.message, null, 'error'))}><Icon.Folder size={14} />{t('settings.about.openFinder')}</BusyButton>
        </div>
      </div>
      {oss && <LicensesDialog onClose={() => setOss(false)} />}
      {feedback && <FeedbackDialog onClose={() => setFeedback(false)} onToast={onToast} />}
      {/* 이 Mac 에서 내 자료 지우기는 계정 삭제와 같은 위험 영역 모양(제목 · 카드 · 설명 · 빨간 단추) */}
      <h3>{t('settings.about.leftover')}</h3>
      <div className="set-group set-card account-delete set-wipe">
        <div className="account-delete-text">
          <b>{t('settings.about.wipe')}</b>
          <p className="set-row-desc">{t('settings.about.wipeDesc')}</p>
        </div>
        {wiped && <p className="hint ok" role="status"><Icon.Check size={13} /> {t('settings.about.wiped')}</p>}
        {error && <div className="error-text" role="alert">{sentenceLines(error)}</div>}
        <div className="set-actions left">
          <BusyButton className="btn danger" onClick={async () => { setWiped(false); setError(''); try { const r = await window.room.wipeLocal(); if (r?.wiped) { setWiped(true); onWiped?.(); } } catch (e) { setError(e.message); } }}><Icon.Trash size={14} />{t('settings.about.wipe')}</BusyButton>
        </div>
      </div>
    </>
  );
}
// AI 하나의 카드: 이름·상태, 못 쓸 때만 해결 방법 한 줄, 쓸 수 있으면 "연결된 도구" 줄(누르면 펼침).
// Claude·Codex 가 각자 설정에 연결해 둔 플러그인·MCP 서버를 보여 줍니다.
function AiCard({ name, status, tools, ai, onChecked, children = null, bare = false }) {
  const { t } = useT();
  const s = status;
  const [loginError, setLoginError] = useState('');
  const [open, setOpen] = useState(false);
  const plugins = tools?.plugins || [];
  const servers = tools?.mcpServers || [];
  const count = plugins.length + servers.length;
  const parts = [t('settings.agents.pluginCount', { n: plugins.length }), t('settings.agents.serverCount', { n: servers.length })].join(' · ');
  const canOpen = count > 0;
  return (
    <div className={`ai-card${bare ? ' bare' : ''}`}>
      {!bare && <div className="ai-card-head"><b>{name}</b><span className="seg-status"><Dot tone={s.tone} />{s.text}</span></div>}
      {s.help && <p className="hint">{sentenceLines(s.help)}</p>}
      {children}
      {s.login && ai && <div className="ai-card-login"><AiLoginButton ai={ai} label={t('settings.agents.connectHere')} onChecked={onChecked} onError={setLoginError} /></div>}
      {loginError && <p className="error-text" role="alert">{loginError}</p>}
      {/* 주황(로그인이 필요하거나 알 수 없음)이면 연결된 것처럼 보이지 않게 도구 줄을 감춥니다. */}
      {s.ok && s.tone === 'ok' && !s.pending && (!tools ? <p className="ai-card-tools-row hint">{t('settings.agents.toolsChecking')}</p> : (
        <>
          <button className="memo-toggle ai-card-tools-row" onClick={() => setOpen(!open)} aria-expanded={open} disabled={!canOpen}>
            {canOpen && <Icon.Chevron open={open} size={12} />}{count ? t('settings.agents.toolsCount', { n: count, parts }) : t('settings.agents.toolsNone')}
          </button>
          {open && (
            <div className="ai-card-tools">
              {plugins.length > 0 && <><div className="mini-label">{t('settings.agents.plugins')}</div><div className="tag-list">{plugins.map((p) => <span key={p} className="tag">{p}</span>)}</div></>}
              {servers.length > 0 && <><div className="mini-label">{t('settings.agents.servers')}</div><div className="tag-list">{servers.map((m, i) => <span key={`${m.name}-${i}`} className="tag" title={[m.scope, m.status].filter(Boolean).join(' · ')}>{m.name}</span>)}</div></>}
            </div>
          )}
        </>
      ))}
    </div>
  );
}
// 상태 알약(docs/design/principles.md 2장의 상태 색): 쓸 수 있음 초록, 확인 필요 노랑, 꺼짐·모름 회색
function StatusPill({ status }) {
  const tone = status.tone === 'ok' ? 'ok' : status.tone === 'warn' ? 'warn' : 'idle';
  // 확인하는 중(checking)이면 점 자리에 작은 스피너(loading.css 의 .spin.sm)가 돌아요. 다 확인하면 상태 색 점으로 바뀌어요.
  return <span className={`status-pill ${tone}${status.checking ? ' checking' : ''}`}>{status.checking ? <i className="spin sm" aria-hidden="true" /> : <Dot tone={status.tone} />}{status.text}</span>;
}

// 이 Mac 의 에이전트 한 줄(Orca 의 에이전트 줄과 같은 모양): [아이콘] 이름·실행 명령 · 상태 · 할 일 · ⋯ 메뉴.
// 연결돼 있으면 줄을 펼쳐 기본 모델·기본 승인 방식·연결된 도구를 봅니다. 연결 해제 같은 위험한 동작은 ⋯ 메뉴 맨 아래에.
function LocalAgentRow({ agent, info, isDefault, tools, tick, onReload, onSetDefault }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(null);
  const [problem, setProblem] = useState('');
  const status = aiCheckLabel(info, agent.label);
  const connected = info?.connected === true;
  const ready = connected && info?.available === true;
  // 대화로 쓰는 에이전트(Claude·Codex·ACP)는 모두 같게: 펼쳐서 기본 모델·기본 승인 방식·에이전트 설정(모드 등)을 정하고, [로그인]·기본 AI 로 정하기가 있어요.
  // 연결된 도구(플러그인·MCP) 목록만 Claude·Codex 에 있어요: ACP 표준에 도구 목록을 묻는 요청이 없어서, ACP 에이전트는 "알려 주지 않아요"로 보여요(docs/ACP.md 플랫폼 동등성).
  // 터미널 에이전트는 이 Mac 의 CLI 설정을 그대로 쓰고, 로그인이 필요하면 쓸 때 알려 줘요.
  const native = agent.connect === 'native';
  const expandable = native || agent.connect === 'acp';
  const openHome = () => window.room.openExternal(agent.homepage);
  async function connect() {
    setProblem('');
    try {
      const { connected: done } = await window.room.connectLocalAgents(agent.id);
      if (!done.length) setProblem(t('settings.agents.loginNotFound', { name: agent.label }));
      onReload();
    } catch (e) { setProblem(e.message); }
  }
  return (
    <div className={`agent-row${open ? ' open' : ''}`}>
      <div className="agent-row-main">
        <AgentIcon icon={agent.icon} label={agent.label} tile size={18} />
        {/* 줄(이름 칸)을 누르면 자세히 펼치기, ⋯ = 동작 목록(따로 › 단추 없음) */}
        {expandable && ready ? (
          <button type="button" className="agent-row-text agent-row-toggle" aria-expanded={open} aria-label={t(open ? 'settings.agents.collapse' : 'settings.agents.expand', { name: agent.label })} onClick={() => setOpen(!open)}>
            <span className="agent-row-name">{agent.label}{isDefault && <span className="me-tag">{t('settings.agents.default')}</span>}</span>
            <span className="agent-row-sub"><code>{agent.cmd}</code> · {agent.maker}</span>
          </button>
        ) : (
          <div className="agent-row-text">
            <span className="agent-row-name">{agent.label}{isDefault && <span className="me-tag">{t('settings.agents.default')}</span>}</span>
            <span className="agent-row-sub"><code>{agent.cmd}</code> · {agent.maker}</span>
          </div>
        )}
        <StatusPill status={info ? status : { text: t('settings.agents.checking'), tone: 'idle', checking: true }} />
        {!connected && info && <BusyButton className="btn sm" onClick={connect}>{t('settings.agents.connect')}</BusyButton>}
        {expandable && connected && status.login && <AiLoginButton ai={agent.id} label={t('settings.agents.signIn')} onChecked={onReload} onError={setProblem} />}
        <button type="button" className="icon-btn" aria-label={t('settings.agents.menuFor', { name: agent.label })} aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => setMenu(e.currentTarget)}><Icon.More size={16} /></button>
      </div>
      {problem && <p className="error-text agent-row-note" role="alert">{sentenceLines(problem)}</p>}
      {!problem && status.help && connected && !ready && <p className="hint agent-row-note">{sentenceLines(status.help)}</p>}
      {expandable && ready && open && (
        <div className="agent-row-detail">
          <AiDefaultRows ai={agent.id} tick={tick} />
          {native ? <AiCard bare name={agent.label} ai={agent.id} onChecked={onReload} status={status} tools={tools} />
            : <p className="hint agent-row-note">{t('settings.agents.toolsUnknown', { name: agent.label })}</p>}
        </div>
      )}
      {menu && (
        <Menu anchor={menu} align="right" onClose={() => setMenu(null)} width={220}>
          {expandable && <MenuItem icon={<Icon.Star size={15} />} disabled={!ready || isDefault} onClick={() => { setMenu(null); onSetDefault(agent.id); }}>{isDefault ? t('settings.agents.isDefault') : t('settings.agents.makeDefault')}</MenuItem>}
          {/* ACP 에이전트는 로그인 여부를 미리 알 수 없어(쓸 때 그 CLI 가 알려 줌) [로그인]을 메뉴에 늘 둬요. 터미널에서 로그인하고 돌아오면 다시 확인해요. */}
          {agent.connect === 'acp' && connected && <MenuItem icon={<Icon.Lock size={15} />} onClick={() => { setMenu(null); setProblem(''); window.room.aiLogin(agent.id).then(() => window.addEventListener('focus', () => onReload(), { once: true })).catch((e) => setProblem(e.message || t('settings.agents.terminalFailed'))); }}>{t('settings.agents.signIn')}</MenuItem>}
          <MenuItem icon={<Icon.Out size={15} />} onClick={() => { setMenu(null); openHome(); }}>{t('settings.agents.guide')}</MenuItem>
          {connected && <>
            <div className="menu-sep" role="separator" />
            <MenuItem danger icon={<Icon.Exit size={15} />} onClick={async () => { setMenu(null); await window.room.disconnectLocalAgent(agent.id); onReload(); }}>{t('settings.agents.disconnect')}</MenuItem>
          </>}
        </Menu>
      )}
    </div>
  );
}

// 설정 검색에서 언어 줄을 어느 언어로 쳐도 찾게 등록된 모든 언어 팩의 "언어" 글을 함께 둡니다(번역이 없는 팩은 en 글이라 한 번만).
// 모듈을 불러올 때가 아니라 설정 창을 처음 그릴 때 한 번 만들어 둡니다.
let languageKeysCache = null;
const languageKeys = () => (languageKeysCache ??= [...new Set(LOCALES.map((code) => createI18n(code).t('settings.language.title')))].join(' '));

// 에이전트 묶음: 설치된 것을 위로, 아직 없는 것은 아래로 모아 접어 둡니다(Orca 의 에이전트 목록처럼 이름순이 아니라 쓸 수 있는 것 먼저).

function AgentGroup({ title, hint, action = null, agents, check, defaultChoice, tools, tick, onReload, onSetDefault, collapsed = false, search = false }) {
  const { t } = useT();
  const [open0, setOpen] = useState(!collapsed);
  const open = open0 || search;
  const [more, setMore] = useState(false);
  const usable = (a) => check?.[a.id]?.connected || check?.[a.id]?.available;
  const head = agents.filter(usable);
  const rest = agents.filter((a) => !usable(a));
  const row = (a) => <LocalAgentRow key={a.id} agent={a} info={check ? check[a.id] || { connected: false } : null} isDefault={defaultChoice === a.id} tools={tools && (tools[a.id] || {})} tick={tick} onReload={onReload} onSetDefault={onSetDefault} />;
  return (
    <div className="set-group agent-group">
      <div className="agent-group-title">
        {collapsed
          ? <button type="button" className="agent-group-toggle" aria-expanded={open} onClick={() => setOpen(!open)}><Icon.Chevron open={open} size={13} /><span>{title}</span><span className="agent-group-count">{agents.length}</span></button>
          : <>{title}<span className="set-countchip">{agents.length}</span></>}
        <span className="agent-group-hint">{hint}</span>{action}
      </div>
      {open && (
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

function Ai({ prefs, onPrefs, onToast, shown = true }) {
  const { t } = useT();
  const [check, setCheck] = useState(null);
  const [tools, setTools] = useState(null);
  // 확인하는 중: 'manual'(머리의 [다시 확인]을 누름) · 'auto'(처음 열기·탭에 돌아옴·연결 바뀜) · false.
  // 머리 단추는 누른 확인에만 스피너를 보여요. 처음 확인은 줄마다 '확인하는 중' 알약이 이미 말해서 한 번만 말해요.
  const [checking, setChecking] = useState(false);
  const [agq, setAgq] = useState(''); // 에이전트 검색(이름·명령·만든 곳)
  const [modelsTick, setModelsTick] = useState(0); // 다시 확인을 누를 때마다 바뀜: 기본 모델 줄이 Claude·Codex 모델 목록을 새로 읽음
  // 탭에 돌아올 때마다 다시 읽으므로, 늦게 온 이전 확인 결과가 새 결과를 덮지 않게 마지막 요청만 받습니다.
  const loadSeq = useRef(0);
  const load = (refresh) => {
    const seq = ++loadSeq.current;
    const latest = () => seq === loadSeq.current;
    setChecking(refresh ? 'manual' : 'auto');
    window.room.checkAi(refresh).then((c) => latest() && setCheck(c)).catch(() => latest() && setCheck({})).finally(() => latest() && setChecking(false));
    window.room.aiTools(null).then((t) => latest() && setTools(t)).catch(() => latest() && setTools({}));
    if (refresh) setModelsTick((n) => n + 1);
  };
  // 위로 당겨(또는 F5·⌘R) 새로 고침: 연결 상태를 새로 확인해요. 실패는 맨 위 한 줄(보이던 줄은 그대로).
  const pull = usePullRefresh(async () => {
    const seq = ++loadSeq.current;
    setChecking('manual');
    try {
      const [c, tl] = await Promise.all([window.room.checkAi(true), window.room.aiTools(null)]);
      if (seq !== loadSeq.current) return;
      setCheck(c);
      setTools(tl);
      setModelsTick((n) => n + 1);
    } finally { if (seq === loadSeq.current) setChecking(false); }
  }, { disabled: !shown });
  // 에이전트를 연결하거나 끊으면(다른 창에서 포함) 다시 읽습니다.
  useEffect(() => window.room.onAiChanged?.(() => load(false)), []);
  // 기본 AI 는 채널의 내 AI 로도 쓰여(새 방·초대받은 방) 대화로 쓰는 에이전트(Claude·Codex·ACP) 가운데 연결한 것에서 고릅니다.
  // 처음 확인이 오기 전(check 가 null)에는 저장된 기본 AI 를 그대로 보이고 칸을 잠가요("사용 안 함"으로 잠깐 바뀌어 보이지 않게).
  const defaultChoice = prefs.defaultAi || null;
  const aiChoices = [
    ...chatAgents().filter((a) => (check ? check[a.id]?.connected : a.id === defaultChoice)).map((a) => ({ value: a.id, label: a.label, icon: <PlatformIcon id={a.id} label={a.label} /> })),
    { value: 'none', label: t('settings.agents.none'), icon: <PlatformIcon id="none" label={t('settings.agents.none')} /> },
  ];
  // 작업 공간 기본 플랫폼: 연결한 대화용 에이전트 가운데서 고르고, ''은 봇 플랫폼을 따라요(사용 안 함은 없음). 줄마다 플랫폼 아이콘(봇 따르기는 봇 아이콘).
  const workspaceChoices = [
    { value: '', label: t('settings.agents.workspacePlatformSame'), icon: <Icon.Bot size={15} /> },
    ...aiChoices.filter((row) => row.value !== 'none'),
  ];
  // 숨겨 둔 탭으로 돌아올 때마다 AI 상태를 다시 읽습니다(다른 탭에 있는 동안 설치·로그인이 바뀌었을 수 있음).
  useEffect(() => { if (shown) load(false); }, [shown]);
  // 기본 플랫폼은 봇의 기본 플랫폼과 같은 값이에요(docs/features.md "봇"): 서버(bot.platform)에도 두어 내 다른 Mac·폰과 같고,
  // 고정하지 않은 대화의 봇 플랫폼도 함께 바뀌어요. 옛 서버(features.botPlatform 없음)면 이 Mac 에만 둬요.
  const setDefault = (id) => {
    onPrefs({ defaultAi: id });
    // 봇 탭에 있던 기본 플랫폼과 같은 알림(몇 개 대화가 따라 바뀌었는지)
    window.room.api('PUT', '/api/me/bot', { platform: id === 'none' ? 'none' : id }).then((r) => {
      const name = chatAgents().find((a) => a.id === id)?.label || t('settings.agents.none');
      if (id === 'none') onToast?.(t('settings.bot.platformOff', { none: t('settings.agents.none'), rooms: r?.rooms || 0 }));
      else onToast?.(t('settings.bot.platformSet', { to: withJosa(name, '으로로'), name, rooms: r?.rooms || 0 })); // hangul-ok: josa argument
    }).catch((e) => onToast?.(e.message || t('settings.bot.platformFailed'), null, 'error'));
  };
  const agMatch = (a) => !agq.trim() || `${a.label} ${a.id} ${a.cmd || ''} ${a.maker || ''}`.toLowerCase().includes(agq.trim().toLowerCase());
  const connectAll = async () => {
    try {
      const { connected } = await window.room.connectLocalAgents('all');
      if (!connected.length) onToast?.(t('settings.agents.noLogins'));
    } finally { load(true); }
  };
  return (
    <>
      <PullRefresh pull={pull} />
      <h2>{t('settings.nav.ai')}</h2>
      <p className="set-sub">{t('settings.agents.sub')}</p>
      {/* 1. 기본값: 가장 자주 바꾸는 것이라 맨 위 */}
      <div className="set-group agent-group">
        <div className="agent-group-title">{t('settings.agents.defaults')}</div>
        <div className="set-rows">
          <div className="set-row">
            <SetTitle title={t('settings.agents.platform')} desc={t('settings.agents.platformDesc')} />
            {/* 고를 것이 늘어도 한 줄에 맞게 드롭다운으로 둡니다. */}
            <Select size="sm" className="set-select" aria-label={t('settings.agents.platform')} disabled={!check} value={aiChoices.some((row) => row.value === defaultChoice) ? defaultChoice : 'none'} onChange={setDefault} options={aiChoices} />
          </div>
          <div className="set-row">
            <SetTitle title={t('settings.agents.workspacePlatform')} desc={t('settings.agents.workspacePlatformDesc')} />
            <Select size="sm" className="set-select" aria-label={t('settings.agents.workspacePlatform')} disabled={!check} value={workspaceChoices.some((row) => row.value === (prefs.defaultWorkspaceAi || '')) ? (prefs.defaultWorkspaceAi || '') : ''} onChange={(id) => onPrefs({ defaultWorkspaceAi: id })} options={workspaceChoices} />
          </div>
          <div className="set-row default-folder-row">
            <SetTitle title={t('settings.agents.folder')} desc={t('settings.agents.folderDesc')} />
            <DefaultFolderField compact value={prefs.defaultFolder || ''} onChange={async (folder) => (await onPrefs({ defaultFolder: folder })) ? true : false} />
          </div>
        </div>
      </div>
      <div className="set-agfind"><label className="set-find"><Icon.Search size={14} /><input value={agq} placeholder={t('settings.agents.searchPh')} aria-label={t('settings.agents.searchLabel')} onChange={(e) => setAgq(e.target.value)} /></label><span className="hint">{t('settings.agents.acpHint')}</span></div>
      {/* 2. 대화로 쓰는 에이전트: Claude·Codex 와 ACP 로 붙는 CLI(Orca 의 목록). 설치·로그인한 것만 연결돼요. */}
      <AgentGroup title={t('settings.agents.chatTitle')} hint={t('settings.agents.chatHint')} action={<BusyButton className="btn sm text agent-group-action" onClick={connectAll}>{t('settings.agents.connectAll')}</BusyButton>}
        agents={chatAgents().filter(agMatch)} search={!!agq.trim()} check={check} defaultChoice={defaultChoice} tools={tools} tick={modelsTick} onReload={() => load(true)} onSetDefault={setDefault} />
      {/* 3. 터미널로 여는 에이전트: ACP 를 내지 않는 CLI. 새 대화에서 고르면 그 폴더의 터미널 탭으로 열려요. */}
      <AgentGroup title={t('settings.agents.termTitle')} hint={t('settings.agents.termHint')} collapsed
        agents={terminalAgents().filter(agMatch)} search={!!agq.trim()} check={check} defaultChoice={defaultChoice} tools={tools} tick={modelsTick} onReload={() => load(true)} onSetDefault={setDefault} />
      {/* 4. 에이전트 작업: 에이전트가 일하는 방식(작업 공간 탭에서 옮김, U-075). 한도가 풀리면 자동으로 이어서 하기(소유자 결정 2: 기본 켬) · 보조 에이전트 진행 요약(소유자 결정 1: 기본 켬), 설계 agent-visibility */}
      <div className="set-group agent-group">
        <div className="agent-group-title">{t('settings.rules.agentWork')}</div>
        <div className="set-rows">
          <div className="set-row">
            <SetTitle title={t('settings.rules.autoResume')} desc={t('settings.rules.autoResumeDesc')} />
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
// 질문 조사 한도 한 줄: 숫자를 고치고 칸을 벗어나면 저장합니다.
function LimitRow({ title, value, min, max, unit, onSave }) {
  const [text, setText] = useState(String(value));
  useEffect(() => { setText(String(value)); }, [value]);
  const commit = async () => {
    const n = Math.round(Number(text));
    if (!Number.isFinite(n) || n < min || n > max) return setText(String(value));
    if (n === value) return;
    // 한도를 올리는 쪽은 메인 프로세스의 확인 창을 거칩니다. 취소하면 원래 값으로 돌아갑니다.
    const saved = await onSave(n);
    if (saved !== n) setText(String(saved ?? value));
  };
  return (
    <div className="set-row">
      <SetTitle title={title} />
      <span className="limit-input"><input className="input" type="number" inputMode="numeric" min={min} max={max} aria-label={title} value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} /><span className="hint">{unit}</span></span>
    </div>
  );
}


// 설정 › 봇: 내 봇의 이름(별칭), 다른 사람이 내 봇 부르기(기본값), 사용 기록.
// 별칭은 서버(/api/me/bot)에, 남이 부르기 기본값은 계정 설정(bot)에 두어 Mac·폰이 같이 써요. 대화마다는 대화 정보에서 따로 정해요.
// 사용 기록은 다른 사람이 내 봇을 부른 횟수(서버 bot_calls, 지난 30일)예요. 횟수를 제한하지는 않아요.
// 사용 기록의 가로 막대(가장 큰 값을 한 줄 가득으로)
function UsageBars({ items }) {
  const { t } = useT();
  const max = Math.max(1, ...items.map((x) => x.n || 0));
  return <ul className="set-bars">{items.map((x) => <li key={x.key}><span className="set-bn">{x.name}</span><span className="set-bar"><i style={{ width: `${((x.n || 0) / max) * 100}%` }} /></span><span className="set-bv">{t('settings.bot.times', { n: x.n || 0 })}</span></li>)}</ul>;
}

// 길어서 기본으로 접어 두는 구역(봇 기억·안전 실행 상태, 2026-12 글라스 개편 소유자 승인 제안): 제목 줄을 누르면 펼쳐요. sum: 접힌 동안 제목 옆 한 줄 요약.
function SetFold({ title, sum = '', className = '', children }) {
  return (
    <details className={`set-fold${className ? ` ${className}` : ''}`}>
      <summary><h3>{title}</h3>{sum ? <span className="set-fold-sum">{sum}</span> : null}<Icon.Right size={14} /></summary>
      {children}
    </details>
  );
}

function BotSettings({ user, rooms: channels, prefs, onPrefs, onToast, onOpenTab }) {
  const { t } = useT();
  const supported = user?.features?.personalBot === true; // 옛 서버는 별칭·사용 기록 경로가 없어요(설정의 기본값 스위치만 보임)
  const [bot, setBot] = useState(null); // { alias, defaultName, name }
  const [alias, setAlias] = useState('');
  const [aliasError, setAliasError] = useState('');
  const [saving, setSaving] = useState(false);
  const [range, setRange] = useState(30); // 사용 기록 기간(7·30일)
  const [usage, setUsage] = useState(null); // null 불러오는 중 · { error } · 서버 묶음
  // pulled: 당겨서 새로 고침이면 실패를 던져 맨 위 한 줄로(보이던 사용 기록은 그대로)
  const load = useCallback(async (pulled = false) => {
    if (!supported) return;
    try {
      const [b, u] = await Promise.all([window.room.api('GET', '/api/me/bot'), window.room.api('GET', '/api/me/bot/usage')]);
      setBot(b.bot);
      setAlias(b.bot.alias || '');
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
      onToast?.(r.bot.alias ? t('settings.bot.renamed', { to: withJosa(r.bot.alias, '으로로'), alias: r.bot.alias }) : t('settings.bot.renamedDefault', { name: defaultName })); // hangul-ok: josa argument
    } catch (e) {
      setAliasError(e.message || t('settings.bot.aliasFailed'));
    } finally {
      setSaving(false);
    }
  };
  const others = botOthersOf(null, prefs.bot, prefs.gameReferee) !== 'off';
  const setOthers = (v) => {
    // 바꾼 칸만 보내요. 기본 플랫폼(platform)은 PUT /api/me/bot 으로만 바뀌고, 이 경로로 보낸 사본은 서버가 지금 값으로 채워 돌려줘요.
    const next = { others: v ? 'members' : 'off', chain: chainOn };
    onPrefs({ bot: next, ...pairedSettings('bot', next, prefs) }); // 옛 앱이 읽는 게임 심판 허용도 함께 맞춰요
  };
  // 봇끼리 서로 부르기의 기본값(기본 켜짐): 새 채널의 처음 값이에요. 이미 있는 채널은 채널 정보에서 따로 정해요.
  const chainOn = prefs.bot?.chain !== false;
  const setChain = (v) => onPrefs({ bot: { others: others ? 'members' : 'off', chain: v } });
  const defaultName = defaultBotName(user?.name, t);
  const people = usage?.people || [];
  const rooms = usage?.rooms || [];
  // 봇 기본 플랫폼(3.5): 이 Mac 에서 연결한 대화용 에이전트 가운데서 골라요. 바꾸면 고정하지 않은 대화도 따라 바뀌어요.
  const platformOn = user?.features?.botPlatform === true;
  const [check, setCheck] = useState(null);
  useEffect(() => { if (platformOn) window.room.checkAi(false).then(setCheck).catch(() => setCheck({ failed: true })); }, [platformOn]);
  const platform = bot?.platform ?? prefs.bot?.platform ?? '';
  const platformGone = platformDisconnected(platform, connectedInCheck(check));
  const platformGoneName = chatAgents().find((a) => a.id === platform)?.label || platform;
  // 기본 플랫폼은 에이전트 연결 › 기본값 한 곳에서 바꿔요(여기는 지금 값 + 그리로 가는 링크).
  const platformName = platform === 'none' ? t('settings.agents.none') : platform ? (platformGone ? t('settings.bot.platformDisconnected', { name: platformGoneName }) : platformGoneName) : t('settings.bot.notChosen');
  // 방 기억이 있는 대화(서버의 목록, 내용 없이). 누르면 그 대화의 기억을 펼쳐 보고 고쳐요.
  const memoryOn = user?.features?.sealed === true;
  const [memRooms, setMemRooms] = useState(null);
  const [memOpen, setMemOpen] = useState(0);
  useEffect(() => { if (memoryOn) window.room.botMemoryRooms().then(setMemRooms).catch(() => setMemRooms({ error: true })); }, [memoryOn]);
  return (
    <>
      <PullRefresh pull={pull} />
      <h2>{t('settings.nav.bot')}</h2>
      <p className="set-sub">{t('settings.bot.sub')}</p>
      <h3>{t('settings.bot.name')}</h3>
      <div className="set-rows">
        <div className="set-row bot-alias-row">
          <SetTitle title={t('settings.bot.cAlias')} desc={supported ? t('settings.bot.aliasDesc', { name: defaultName }) : t('settings.bot.noAlias')} />
          {supported && (
            <span className="bot-alias-edit">
              <input className="input" value={alias} maxLength={BOT_ALIAS_MAX + 10} placeholder={defaultName} aria-label={t('settings.bot.cAlias')} aria-invalid={!!aliasError || undefined}
                disabled={!bot || saving} onChange={(e) => { setAlias(e.target.value); setAliasError(''); }}
                onKeyDown={(e) => { if (e.nativeEvent.isComposing || e.keyCode === 229) return; if (e.key === 'Enter') { e.preventDefault(); void saveAlias(); } }} />
              <BusyButton className="btn sm" busy={saving} busyText={t('settings.bot.saving')} disabled={!bot || cleanAlias(alias) === (bot?.alias || '')} onClick={saveAlias}>{t('common.save')}</BusyButton>
            </span>
          )}
        </div>
        {aliasError ? <ErrorLine text={aliasError} /> : supported && <small className="set-aliaspv"><Avatar ai size="sm" />{tSlots(t, 'settings.bot.aliasPreview', { name: <b className="set-accent-name">@{bot?.alias || defaultName}</b> })}</small>}
      </div>
      {platformOn && (
        <>
          <h3>{t('settings.bot.platform')}</h3>
          <div className="set-rows">
            <div className="set-row">
              <SetTitle title={t('settings.bot.cPlatform')} desc={platformGone ? `${t('settings.bot.platformDesc')} ${t('settings.bot.platformDisconnectedDesc', { name: platformGoneName })}` : t('settings.bot.platformDesc')} />
              <span className="set-ctl set-linkval"><span className="set-val">{platformName}</span>{onOpenTab && <button type="button" className="btn text sm" onClick={() => onOpenTab('ai')}>{t('settings.bot.changeInAi')}<Icon.Right size={13} /></button>}</span>
            </div>
          </div>
        </>
      )}
      <h3>{t('settings.bot.others')}</h3>
      <div className="set-rows">
        <div className="set-row">
          <SetTitle title={t('settings.bot.cOthers')} desc={t('settings.bot.othersDesc')} />
          <Toggle checked={others} onChange={setOthers} label={t('settings.bot.cOthers')} />
        </div>
        <div className="set-row">
          <SetTitle title={t('settings.bot.chain')} desc={t('settings.bot.chainDesc')} />
          <Toggle checked={chainOn} disabled={!others} onChange={setChain} label={t('settings.bot.chain')} />
        </div>
      </div>
      {supported && (
        <>
          <h3>{t('settings.bot.cUsage')}{usage && !usage.error && <span className="set-h3-right"><Seg aria-label={t('settings.bot.range')} value={String(range)} onChange={(v) => setRange(Number(v))} options={[{ value: '7', label: t('settings.bot.last7') }, { value: '30', label: t('settings.bot.days30') }]} /></span>}</h3>
          <p className="set-row-desc bot-usage-sub">{t('settings.bot.cUsageHelp')}</p>
          {!usage ? <p className="hint" role="status"><LoadingText text={t('settings.bot.usageLoading')} /></p>
            : usage.error ? <div className="set-rows"><div className="set-row"><span className="hint warn">{usage.error}</span><button type="button" className="btn sm" onClick={() => { setUsage(null); void load(); }}>{t('common.retry')}</button></div></div>
              : (!usage.days30 && !usage.referee?.n30 && !usage.chain?.n30) ? <div className="set-rows"><div className="set-row"><span className="hint">{t('settings.bot.usageNone')}</span></div></div>
              : (
                <>
                  <div className="set-stats">
                    {[[t('settings.bot.statCalls'), usage.days7, usage.days30], [t('settings.bot.statReferee'), usage.referee?.n7 || 0, usage.referee?.n30 || 0], [t('settings.bot.cChainUsage'), usage.chain?.n7 || 0, usage.chain?.n30 || 0]].map(([label, n7, n30]) => (
                      <div key={label}><small>{label}</small><b>{num(range === 7 ? n7 : n30)}<em>{t('settings.bot.unit', { n: range === 7 ? n7 : n30 })}</em></b><span>{t('settings.bot.stat', { n7, n30 })}</span></div>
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
      <IsolationTable onToast={onToast} />
      {memoryOn && (
        <SetFold title={t('settings.bot.cMemory')} sum={Array.isArray(memRooms) && memRooms.length ? t('settings.bot.foldRooms', { n: memRooms.length }) : ''}>
          <p className="set-row-desc bot-usage-sub">{t('settings.bot.cMemoryHelp')}</p>
          {!memRooms ? <p className="hint" role="status"><LoadingText text={t('settings.bot.memLoading', { name: t('settings.bot.cMemory') })} /></p>
            : memRooms.error ? <div className="set-rows"><div className="set-row"><span className="hint warn">{t('settings.bot.memFailed', { name: t('settings.bot.cMemory') })}</span><BusyButton className="btn sm" onClick={async () => { setMemRooms(null); await window.room.botMemoryRooms().then(setMemRooms).catch(() => setMemRooms({ error: true })); }}>{t('common.retry')}</BusyButton></div></div>
              : !memRooms.length ? <div className="set-rows"><div className="set-row"><span className="hint">{t('settings.bot.memNone', { name: t('settings.bot.cMemory') })}</span></div></div>
                : (
                  <div className="set-rows bot-memory-rooms">
                    {memRooms.map((r) => (
                      <div key={r.roomId} className="set-row bot-memory-room">
                        <button type="button" className="set-row-btn" aria-expanded={memOpen === r.roomId} onClick={() => setMemOpen(memOpen === r.roomId ? 0 : r.roomId)}>
                          <Icon.Chevron size={14} open={memOpen === r.roomId} /><span className="grow">{r.title || unnamed(r.dm, t)}</span><span className="hint">{whenText(r.updatedAt)}</span>
                        </button>
                        {memOpen === r.roomId && <BotMemoryEditor roomId={r.roomId} room={r.dm} onToast={onToast} />}
                      </div>
                    ))}
                  </div>
                )}
        </SetFold>
      )}
      <MyStyleSettings onToast={onToast} />
    </>
  );
}

// 접힌 안전 실행 상태 제목 옆 한 줄: 확인한 플랫폼 수 / 전체(설치된 것)
const isolationSummaryLine = (rows, t) => { const inst = (rows || []).filter((r) => r.state !== 'missing'); return inst.length ? t('settings.isolation.foldSum', { ok: inst.filter((r) => r.state === 'ok').length, n: inst.length }) : ''; };
// 안전 실행 상태 표(설정 › 봇 › 안전 실행 상태, docs/ACP.md "안전 실행"): 대화 플랫폼마다 이 Mac 에서 안전 실행을 확인했는지.
// [안전 실행 확인]은 그 플랫폼을 실제로 격리해 돌려 봐요(홈의 가짜 비밀 읽기·셸 실행 거절, 정상 답 받기). 플랫폼 판이 바뀌면 "다시 확인 필요"가 돼요.
// 묻기 칸(ACP 줄만): 안전 실행을 확인한 에이전트가 AI에게 묻기에 사용할 수 있는지(도구를 묻지 않고 쓰는지 본 결과)와 Mac 이 준 까닭
const askLine = (r, t) => (r.ask === 'ok' ? t('settings.isolation.askOk')
  : r.ask === 'blocked' ? (r.askWhy || t('settings.isolation.askBlocked'))
    : r.ask === 'check' && r.state === 'ok' ? (r.askWhy || t('settings.isolation.askCheck')) : '');
function IsolationTable({ onToast }) {
  const { t } = useT();
  const [state, setState] = useState(null); // { supported, rows } | { error }
  const [unblock, setUnblock] = useState(null); // 막힘 풀기 확인 중인 줄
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
      if (!quiet) onToast?.(ok ? t('settings.isolation.checked', { name: row.name, ask: askLine(r, t) }) : t('settings.isolation.checkFailed', { name: row.name, why: r?.why || '' }), null, ok ? 'info' : 'error');
    } catch (e) {
      why = e.message || t('settings.isolation.checkError');
      if (!quiet) onToast?.(why, null, 'error');
    }
    await load();
    return { ok, why };
  };
  // [모두 확인]: 설치된 플랫폼을 하나씩 차례로 확인해요(실제 에이전트를 격리해 돌리는 일이라 동시에 돌리지 않음).
  const checkAll = async () => {
    const targets = isolationCheckTargets(state?.rows);
    if (!targets.length) return;
    const results = [];
    setAll({ done: 0, total: targets.length });
    try {
      for (const row of targets) {
        const { ok, why } = await check(row, { quiet: true });
        results.push({ name: row.name, ok, why });
        setAll({ done: results.length, total: targets.length });
      }
    } finally { setAll(null); }
    onToast?.(isolationSummary(results, t), null, results.every((r) => r.ok) ? 'info' : 'error');
  };
  // 다른 확인이 돌고 있으면 [모두 확인]·줄 단추를 막아 서로 다른 플랫폼 확인이 동시에 돌지 않게 해요(메인은 같은 플랫폼만 하나로 묶음).
  const busy = !!all || isolationBusy(state?.rows);
  const hasTargets = !!state?.rows && state.supported !== false && isolationCheckTargets(state.rows).length > 0;
  const canAll = hasTargets && !busy;
  const release = async (row) => {
    try {
      await window.room.isolationUnblock(row.id);
      onToast?.(t('settings.isolation.unblocked', { name: row.name }), null, 'info');
    } catch (e) { onToast?.(e.message || t('settings.isolation.unblockFailed'), null, 'error'); }
    await load();
  };
  const isoLabel = { ok: t('settings.isolation.stateOk'), stale: t('settings.isolation.stateStale'), failed: t('settings.isolation.stateFailed'), unknown: t('settings.isolation.stateUnknown'), missing: t('settings.isolation.stateUnknown'), checking: t('settings.isolation.stateChecking') };
  return (
    <>
      <SetFold title={t('settings.isolation.title')} sum={state?.rows ? isolationSummaryLine(state.rows, t) : ''}>
      {(hasTargets || all) && <div className="set-fold-acts"><BusyButton className="btn sm text" busy={!!all} busyText={all ? t('settings.isolation.checkingAll', { done: all.done, total: all.total }) : ''} disabled={!canAll && !all} onClick={checkAll}>{t('settings.isolation.checkAll')}</BusyButton></div>}
      <p className="set-row-desc bot-usage-sub">{t('settings.isolation.help')}</p>
      {!state ? <p className="hint" role="status"><LoadingText text={t('settings.isolation.loading')} /></p>
        : state.error ? <div className="set-rows"><div className="set-row"><span className="hint warn">{state.error}</span><BusyButton className="btn sm" onClick={load}>{t('common.retry')}</BusyButton></div></div>
          : (
            <div className="set-rows isolation-table">
              {state.supported === false && <div className="set-row"><span className="hint warn">{t('settings.isolation.unsupported')}</span></div>}
              {isolationRows(state.rows).map((r) => (
                <div key={r.id} className={`set-row isolation-row ${r.state}`}>
                  <span className="isolation-icon" aria-hidden="true"><AgentIcon icon={agentIconOf(r.id)} label={r.name} size={18} /></span>
                  <SetTitle title={r.name} desc={r.state === 'failed' ? r.why : r.state === 'missing' ? t('settings.isolation.missing') : [r.version ? t('settings.isolation.versionAt', { version: r.version, at: r.at ? whenText(r.at) : '' }) : '', askLine(r, t)].filter(Boolean).join(' · ') || undefined} />
                  <span className={`isolation-state ${r.state}`} role="status">{isoLabel[r.state] || isoLabel.unknown}</span>
                  {r.liveBlocked && <button type="button" className="btn sm" onClick={() => setUnblock(r)}>{t('settings.isolation.unblock')}</button>}
                  <BusyButton className="btn sm" disabled={r.state === 'checking' || state.supported === false || busy} onClick={() => check(r)}>{r.state === 'ok' ? t('settings.agents.recheck') : t('settings.isolation.check')}</BusyButton>
                </div>
              ))}
            </div>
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
function SetTitle({ title, help, desc, warn = false }) {
  const head = <div className="set-title"><b>{title}</b>{help && <HelpTip label={title} text={help} />}</div>;
  return desc ? <div className="set-title-wrap">{head}<p className={`set-row-desc${warn ? ' warn' : ''}`}>{desc}</p></div> : head;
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
      onToast?.(v ? t('settings.users.ctxOn') : t('settings.users.ctxOff'));
    } catch (e) { onToast?.(e.message, null, 'error'); }
  }
  return (
    <>
      <h3>{t('settings.rules.adminGroup')}</h3>
      <div className="set-rows">
        <div className="set-row">
          <SetTitle title={t('settings.users.context')} desc={t('settings.users.contextDesc')} />
          <Toggle checked={on} onChange={change} label={t('settings.users.context')} />
        </div>
      </div>
    </>
  );
}

function AiRules({ prefs, onPrefs, admin = false, onToast }) {
  const { t } = useT();
  const limits = prefs.limits || { perAskerPerHour: 10, totalPerHour: 30, concurrent: 2 };
  const setLimit = async (key, n) => (await onPrefs({ limits: { ...limits, [key]: n } }))?.limits?.[key];
  // 자주 바꾸는 것만 펼쳐 두고, 드물게 바꾸는 보안·한도 항목은 "고급"으로 접어 둡니다(Codex 설정처럼 꼭 필요한 것 위주).
  return (
    <>
      <h2>{t('settings.nav.rules')}</h2>
      <p className="set-sub">{t('settings.rules.sub')}</p>
      <h3>{t('settings.rules.tasks')}</h3>
      <div className="set-rows">
        <div className="set-row">
          <SetTitle title={t('settings.rules.review')} desc={flowStartText(t).reviewShareHelp} />
          <Toggle checked={!!prefs.reviewBeforeShare} onChange={(v) => onPrefs({ reviewBeforeShare: v })} label={t('settings.rules.reviewLabel')} />
        </div>
        <div className="set-row">
          <SetTitle title={t('settings.rules.auto')} desc={t('settings.rules.autoDesc')} />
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
          <SetTitle title={t('settings.rules.remoteApprove')} desc={t('settings.rules.remoteApproveDesc')} />
          <Toggle checked={prefs.remoteApprovals !== false} disabled={prefs.remoteAi === false} onChange={(v) => onPrefs({ remoteApprovals: v })} label={t('settings.rules.remoteApprove')} />
        </div>
      </div>
      {admin && <ContextAllowedRow onToast={onToast} />}
      <details className="set-advanced">
        <summary><Icon.Right size={14} className="set-advanced-chev" />{t('settings.rules.advanced')}<span className="set-advanced-sub">{t('settings.rules.advancedSub')}</span></summary>
        <div className="set-advanced-body">
          <div className="set-rows">
            <div className="set-row">
              <div><SetTitle title={t('settings.rules.mySettings')} />
                <p className="hint warn">{sentenceLines(t('settings.rules.mySettingsWarn'))}</p></div>
              <Toggle checked={!!prefs.investigateWithMySettings} onChange={(v) => onPrefs({ investigateWithMySettings: v })} label={t('settings.rules.mySettings')} />
            </div>
          </div>
          <h3>{t('settings.rules.limits')}</h3>
          <div className="set-rows">
            <LimitRow title={t('settings.rules.limitAsker')} value={limits.perAskerPerHour} min={1} max={200} unit={t('settings.rules.perHour')} onSave={(n) => setLimit('perAskerPerHour', n)} />
            <LimitRow title={t('settings.rules.limitTotal')} value={limits.totalPerHour} min={1} max={1000} unit={t('settings.rules.perHour')} onSave={(n) => setLimit('totalPerHour', n)} />
            <LimitRow title={t('settings.rules.limitConcurrent')} value={limits.concurrent} min={1} max={4} unit={t('settings.rules.count')} onSave={(n) => setLimit('concurrent', n)} />
            <LimitRow title={t('settings.rules.limitUsage')} value={usageWarnAt(prefs.usageWarnAt)} min={USAGE_WARN_RANGE[0]} max={USAGE_WARN_RANGE[1]} unit="%" onSave={async (n) => (await onPrefs({ usageWarnAt: n }))?.usageWarnAt} />
          </div>
          {/* 게임 심판의 시간당 판정 한도는 없앴어요. 다른 사람이 부른 판정은 설정 › 봇 › 사용 기록에 보여요. */}
        </div>
      </details>
    </>
  );
}

// 알림 받는 시간의 시각 고르기: 30분 단위(저장된 값이 그 사이 시각이면 그것도 보입니다).
const HALF_HOURS = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
const timeOptions = (value) => (HALF_HOURS.includes(value) ? HALF_HOURS : [...HALF_HOURS, value].sort());

// 키워드 알림: 낱말을 칩으로 더하고(Enter·쉼표) 지우면 바로 저장합니다(정리는 메인의 notifyRules.mjs keywordList, 20개까지).
function KeywordRow({ keywords, onPrefs }) {
  const { t } = useT();
  const list = keywords || [];
  const [draft, setDraft] = useState('');
  const [cut, setCut] = useState(false); // 20자를 넘어 잘린 낱말이 있었음
  // 지우기(×)와 입력칸을 벗어날 때의 더하기가 거의 동시에 일어나도 서로의 결과를 덮지 않게, 가장 최근 목록을 ref 에 두고 거기서 이어 저장해요.
  const latest = useRef(list);
  const shown = useRef(list);
  shown.current = list;
  useEffect(() => { latest.current = list; }, [keywords]); // eslint-disable-line react-hooks/exhaustive-deps
  // 저장이 끝나면(실패해도) 화면에 보이는 목록으로 되돌려 맞춰요.
  const commit = (update) => {
    const next = update(latest.current).slice(0, 20);
    latest.current = next;
    Promise.resolve(onPrefs({ notifyKeywords: next.join(', ') })).catch(() => {}).finally(() => setTimeout(() => { latest.current = shown.current; }, 0));
  };
  const add = (text = draft) => {
    const raw = String(text).split(/[,\n]/).map((w) => w.trim()).filter(Boolean);
    setCut(raw.some((w) => w.length > 20));
    const words = raw.map((w) => w.slice(0, 20));
    setDraft('');
    if (!words.length) return;
    commit((cur) => [...cur, ...words.filter((w, i) => !cur.includes(w) && words.indexOf(w) === i)]);
  };
  return (
    <div className="set-row stack default-folder-row">
      <SetTitle title={t('settings.notify.keywords')} desc={t('settings.notify.keywordsDesc')} help={t('settings.notify.keywordsHelp')} />
      <div className="set-chips" onClick={(e) => e.currentTarget.querySelector('input')?.focus()}>
        {list.map((w) => <span key={w} className="set-chip">{w}<button type="button" aria-label={t('settings.notify.removeWord', { word: w })} onClick={() => commit((cur) => cur.filter((x) => x !== w))}><Icon.Close size={11} /></button></span>)}
        <input className="set-chipin" aria-label={t('settings.notify.keywords')} disabled={list.length >= 20} placeholder={list.length ? t('settings.notify.addWord') : t('settings.notify.wordPh')} value={draft}
          onChange={(e) => (/[,\n]/.test(e.target.value) ? add(e.target.value) : setDraft(e.target.value))}
          onKeyDown={(e) => { if (e.nativeEvent.isComposing || e.keyCode === 229) return; if (e.key === 'Enter') { e.preventDefault(); add(); } else if (e.key === 'Backspace' && !draft && latest.current.length) commit((cur) => cur.slice(0, -1)); }}
          onBlur={() => add()} />
      </div>
      {cut && <small className="hint warn" role="status">{t('settings.notify.wordCut')}</small>}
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
  const run = async (id, mode, note) => { close(); setBusy(true); try { const ok = await onRoomMute(id, mode); if (ok !== false && note) onToast?.(note, null); } finally { setBusy(false); } };
  const shown = options.filter((r) => !find.trim() || r.title.toLowerCase().includes(find.trim().toLowerCase()));
  return (
    <>
      <h3>{t('settings.mute.title')}{list.length > 0 && <span className="set-countchip">{list.length}</span>}</h3>
      <p className="set-row-desc set-gdesc">{t('settings.mute.desc')}</p>
      <div className="set-rows" data-k="mutes">
        {list.length === 0 && <div className="set-row"><span className="hint">{t('settings.mute.none')}</span></div>}
        {list.map((r) => (
          <div key={r.id} className="set-row set-mute">
            <span className="set-mute-face" aria-hidden="true"><RoomTile id={r.id} title={r.title} size={24} /></span>
            <SetTitle title={r.title} desc={r.mute === 'off' ? t('settings.mute.offDesc') : t('settings.mute.mentionDesc')} />
            <button type="button" className="set-pick" disabled={busy} aria-haspopup="menu" aria-label={t('settings.mute.modeFor', { title: r.title })} onClick={(e) => setMenu({ el: e.currentTarget, id: r.id, mode: r.mute === 'off' ? 'off' : 'mention' })}>{r.mute === 'off' ? <><Icon.BellOff size={13} />{t('settings.mute.off')}</> : <><Icon.At size={13} />{t('settings.mute.mention')}</>}<Icon.Down size={12} /></button>
          </div>
        ))}
        <button type="button" className="set-addline" disabled={busy || !options.length} aria-haspopup="menu" onClick={(e) => setMenu({ el: e.currentTarget })}><Icon.Plus size={14} />{t('settings.mute.add')}</button>
      </div>
      {menu?.id && (
        <Menu anchor={menu.el} align="right" width={200} onClose={close}>
          <div className="menu-label">{t('settings.mute.menuTitle')}</div>
          <MenuItem icon={<Icon.Bell size={15} />} onClick={() => run(menu.id, 'on', t('settings.mute.removed'))}>{t('settings.mute.all')}</MenuItem>
          <MenuItem icon={<Icon.At size={15} />} checked={menu.mode === 'mention'} onClick={() => run(menu.id, 'mention')}>{t('settings.mute.mention')}</MenuItem>
          <MenuItem icon={<Icon.BellOff size={15} />} checked={menu.mode === 'off'} onClick={() => run(menu.id, 'off')}>{t('settings.mute.off')}</MenuItem>
          <div className="menu-sep" role="separator" />
          <MenuItem icon={<Icon.Info size={15} />} onClick={() => { const id = menu.id; close(); onOpenRoomInfo?.(id); }}>{t('settings.mute.openInfo')}</MenuItem>
        </Menu>
      )}
      {menu && !menu.id && !pick && (
        <Menu anchor={menu.el} width={240} onClose={close}>
          <div className="menu-search"><Icon.Search size={14} /><input autoFocus value={find} placeholder={t('settings.mute.search')} aria-label={t('settings.mute.search')} onChange={(e) => setFind(e.target.value)} /></div>
          {shown.map((r) => <MenuItem key={r.id} icon={<RoomTile id={r.id} title={r.title} size={18} />} hint="›" onClick={() => setPick(r)}>{r.title}</MenuItem>)}
          {!shown.length && <div className="menu-label">{t('settings.licenses.noResults')}</div>}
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
      <p className="set-sub">{t('settings.notify.sub')}</p>
      <h3>{t('settings.notify.receive')}</h3>
      <div className="set-rows">
        <div className="set-row">
          {/* [시험 알림]은 설명 아래 보조 단추로(MX-023: 토글 바로 왼쪽 회색 글자라 토글 설명처럼 보였음) */}
          <div className="set-title-wrap"><SetTitle title={t('settings.nav.notify')} desc={t('settings.notify.desc')} /><button type="button" className="btn sm set-test-btn" disabled={testing} onClick={sendTest}>{t('settings.notify.test')}</button></div>
          <span className="set-ctl"><Toggle checked={prefs.notifications !== false} onChange={(v) => onPrefs({ notifications: v })} label={t('settings.nav.notify')} /></span>
        </div>
        <div className="set-row">
          <SetTitle title={t('settings.notify.dnd')} desc={t('settings.notify.dndDesc')} />
          <Toggle checked={!!prefs.dnd} onChange={(v) => onPrefs({ dnd: v })} label={t('settings.notify.dnd')} />
        </div>
        <div className="set-row">
          <SetTitle title={t('settings.notify.hours')} desc={t('settings.notify.hoursDesc')} help={t('settings.notify.hoursHelp')} />
          {/* '끔'은 '알림을 안 받음'으로 읽혀서(실제 뜻은 시간 제한 없음) '항상'으로 부릅니다. 값(off)은 그대로. */}
          <Seg cols={3} aria-label={t('settings.notify.hours')} value={hours.mode} onChange={(mode) => setHours({ mode })} options={[
            { value: 'off', label: t('settings.notify.always') }, { value: 'weekdays', label: t('settings.notify.weekdays') }, { value: 'daily', label: t('settings.notify.daily') },
          ]} />
        </div>
        {hours.mode !== 'off' && (
          <div className="set-row">
            <SetTitle title={t('settings.notify.range')} />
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
          <SetTitle title={t('settings.notify.dockBadge')} desc={t('settings.notify.dockBadgeDesc')} />
          <span className="set-ctl"><span className="set-dockpv" aria-hidden="true"><AppMark size={28} />{prefs.dockBadge !== false && <b>3</b>}</span><Toggle checked={prefs.dockBadge !== false} onChange={(v) => onPrefs({ dockBadge: v })} label={t('settings.notify.dockBadge')} /></span>
        </div>
        <div className="set-row">
          <SetTitle title={t('settings.notify.dockBounce')} desc={t('settings.notify.dockBounceDesc')} />
          <Toggle checked={prefs.dockBounce !== false} onChange={(v) => onPrefs({ dockBounce: v })} label={t('settings.notify.dockBounce')} />
        </div>
      </div>
      <MuteExceptions rooms={rooms} onRoomMute={onRoomMute} onOpenRoomInfo={onOpenRoomInfo} onToast={onToast} />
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
        <div className="set-pv-msg"><Avatar id={0} name={t('settings.look.bot')} ai size="sm" /><div><b>{defaultBotName(name, t)}</b><span className="m">Claude Code</span><p>{t('settings.look.botReply')}</p><span className="set-pv-btn">{t('settings.look.viewChecklist')}</span></div></div>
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
      <p className="set-sub">{t('settings.language.sub')}</p>
      <div className="set-rows">
        <div className="set-row stack">
          <SetTitle title={t('settings.language.title')} desc={t('settings.language.hint')} />
          <div className="set-ttiles" role="radiogroup" aria-label={t('settings.language.title')}>
            {/* 자동 + 등록된 언어 팩(언어 이름은 팩의 meta.name, 그 언어 글자로). 번역 중인 팩에는 작은 '베타' 표시 */}
            {languageChoices().map(({ value, name, dir, beta }) => (
              <button key={value} type="button" role="radio" aria-checked={language === value} data-lang={value} className={`set-ttile set-lang${language === value ? ' on' : ''}`} onClick={() => onPrefs({ language: value })}>
                {value === 'auto' ? t('settings.mode.system') : <span lang={value} dir={dir}>{name}</span>}
                {beta ? <span className="set-lang-beta">{t('common.languageBeta')}</span> : null}
              </button>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

function Appearance({ prefs, onPrefs, user }) {
  const [fontSize, fontStep] = useChatFont();
  // 테마(밝기·강조색)는 왼쪽 막대의 테마 단추와 같은 부품(components/ThemePicker.jsx)
  const [theme, setTheme] = useTheme(prefs.theme, (next) => onPrefs({ theme: next }));
  const { t } = useT();
  return (
    <>
      <h2>{t('settings.nav.appearance')}</h2>
      <p className="set-sub">{t('settings.appearance.sub')}</p>
      <div className="set-look">
      <div className="set-look-c">
      <div className="set-rows">
        <div className="set-row stack">
          <SetTitle title={t('settings.appearance.mode')} />
          <div className="set-ttiles" role="radiogroup" aria-label={t('settings.appearance.mode')}>
            {THEME_MODE_OPTIONS.map((o) => (
              <button key={o.value} type="button" role="radio" aria-checked={theme.mode === o.value} className={`set-ttile${theme.mode === o.value ? ' on' : ''}`} onClick={() => setTheme({ mode: o.value })}>
                <span className="set-tthumb">{o.value === 'system' ? <><i data-m="light" /><i data-m="dark" /></> : <i data-m={o.value} />}</span>{o.label}
              </button>
            ))}
          </div>
        </div>
        <div className="set-row stack">
          <SetTitle title={t('settings.accent.label')} desc={t('settings.appearance.accentDesc')} />
          <div className="set-accrow"><span className="set-accname">{ACCENT_OPTIONS.find((o) => o.value === theme.accent)?.label}</span><AccentPicker value={theme.accent} custom={theme.custom} onChange={setTheme} /></div>
        </div>
      </div>
      <h3>{t('settings.appearance.channels')}</h3>
      <div className="set-rows">
        <div className="set-row">
          <SetTitle title={t('settings.appearance.compact')} desc={t('settings.appearance.compactDesc')} />
          <Toggle checked={prefs.compactChat === true} onChange={(v) => onPrefs({ compactChat: v })} label={t('settings.appearance.compact')} />
        </div>
        <div className="set-row">
          <SetTitle title={t('settings.appearance.linkPreview')} desc={t('settings.appearance.linkPreviewDesc')} />
          <Toggle checked={prefs.linkPreview !== false} onChange={(v) => onPrefs({ linkPreview: v })} label={t('settings.appearance.linkPreview')} />
        </div>
        <div className="set-row stack">
          <SetTitle title={t('settings.appearance.font')} desc={t('settings.appearance.fontDesc', { size: fontSize, min: CHAT_FONT.min, max: CHAT_FONT.max, base: CHAT_FONT.base })} />
          <span className="set-ctl set-ctl-left">
            <span className="set-step" role="group" aria-label={t('settings.appearance.font')}>
              <button type="button" className="icon-btn" aria-label={t('settings.appearance.smaller')} title={t('settings.appearance.smaller')} disabled={fontSize <= CHAT_FONT.min} onClick={() => fontStep('chatFontDown')}><Icon.Minus size={14} /></button>
              <span className="set-stepv" aria-live="polite">{fontSize}</span>
              <button type="button" className="icon-btn" aria-label={t('settings.appearance.larger')} title={t('settings.appearance.larger')} disabled={fontSize >= CHAT_FONT.max} onClick={() => fontStep('chatFontUp')}><Icon.Plus size={14} /></button>
            </span>
            {fontSize !== CHAT_FONT.base && <button type="button" className="btn sm text" onClick={() => fontStep('chatFontReset')}>{t('settings.appearance.reset')}</button>}
          </span>
        </div>
      </div>
      <h3>{t('settings.appearance.window')}</h3>
      <div className="set-rows">
        <div className="set-row">
          <SetTitle title={t('settings.appearance.vibrancy')} desc={prefs.windowVibrancyBlocked ? t('settings.appearance.vibrancyBlocked') : t('settings.appearance.vibrancyDesc')} />
          <Toggle checked={prefs.windowVibrancy === true && !prefs.windowVibrancyBlocked} disabled={prefs.windowVibrancyBlocked === true} onChange={(v) => onPrefs({ windowVibrancy: v })} label={t('settings.appearance.vibrancy')} />
        </div>
      </div>
      </div>
      <aside className="set-look-pv" aria-label={t('settings.appearance.preview')}>
        <span className="set-cap"><Icon.Eye size={13} />{t('settings.appearance.previewCap')}</span>
        <LookPreview compact={prefs.compactChat === true} link={prefs.linkPreview !== false} size={fontSize} name={user?.name || t('settings.appearance.me')} />
      </aside>
      </div>
    </>
  );
}

// 설정 › 서버(앱 관리자): 서버 상태(/api/admin/health: 암호화 여부, 서버 경고, 마지막 DB 사본 날짜)와 감사 기록(서버 관리자가 한 일).
// 예전에는 사용자 관리 맨 아래에 있었어요(사람과 관계없는 것이라 따로 한 페이지로).
function ServerPage({ serverUrl }) {
  const { t } = useT();
  const [info, setInfo] = useState(null);
  const [audit, setAudit] = useState(null); // 감사 기록(최근 것부터)
  const [auditAll, setAuditAll] = useState(false);
  const load = useCallback(async () => {
    const [h, a] = await Promise.all([
      window.room.serverAdminHealth().catch(() => ({ failed: true })),
      window.room.api('GET', '/api/admin/audit?limit=100'),
    ]);
    setInfo(h);
    setAudit(a.entries);
  }, []);
  useEffect(() => { load().catch(() => setAudit((cur) => cur || [])); }, [load, serverUrl]);
  // 위로 당겨 새로 고침(앱 공통): 서버 상태와 감사 기록을 다시 읽어요. 실패는 앱 맨 위 안내 띠로.
  const pull = usePullRefresh(load);
  const warnings = Array.isArray(info?.warnings) ? info.warnings.filter((w) => w && w.message) : [];
  return (
    <>
      <PullRefresh pull={pull} />
      <h2>{t('settings.nav.server')}</h2>
      {info && !info.unavailable && (
        <div className="set-group">
          <h3>{t('settings.server.title')}</h3>
          {info.failed ? <p className="hint">{t('settings.server.failed')}</p> : (
            <>
              {warnings.length > 0 && (
                <ul className="server-warnings" role="status">
                  {warnings.map((w, i) => <li key={`${w.code}-${i}`} className="callout warn"><Icon.Info size={14} /><span>{w.message}</span></li>)}
                </ul>
              )}
              {/* 정상(HTTPS)일 때는 적지 않고, 암호화가 없을 때만 알립니다. 서버 경고(no_tls)가 이미 알려 주면 같은 말을 한 번 더 적지 않습니다. */}
              {info.encrypted === false && !warnings.some((w) => w.code === 'no_tls') && <p className="hint warn">{t('settings.server.noTls')}</p>}
              {info.lastBackup && <p className="hint">{t('settings.server.backup', { date: dateText(info.lastBackup) })}</p>}
            </>
          )}
        </div>
      )}
      {audit && (
        <div className="user-group audit-log">
          <div className="mini-label set-title">{t('settings.users.audit')}{audit.length > 0 && <span>{t('settings.users.auditRecent', { n: audit.length })}</span>}</div>
          {audit.length === 0 ? <p className="hint">{t('settings.users.auditNone')}</p> : (
            <ul className="audit-list">
              {audit.slice(0, auditAll ? audit.length : 8).map((a) => (
                <li key={a.id}>
                  <time className="audit-when" dateTime={a.at} title={dateText(a.at, { time: true, full: true })}>{whenText(a.at)}</time>
                  <span className="audit-text selectable">
                    {a.text}
                    {/* 이름은 겹칠 수 있어, 누가 누구에게 한 일인지 메일로 함께 보여 줍니다. */}
                    {(a.actorEmail || a.targetEmail) && (
                      <span className="audit-mail">{[a.actorEmail && t('settings.users.auditBy', { email: a.actorEmail }), a.targetEmail && a.targetEmail !== a.actorEmail && t('settings.users.auditTarget', { email: a.targetEmail })].filter(Boolean).join(' · ')}</span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {audit.length > 8 && <button className="btn text sm" onClick={() => setAuditAll(!auditAll)}>{auditAll ? t('settings.users.showLess') : t('settings.users.showMore', { n: audit.length - 8 })}</button>}
        </div>
      )}
    </>
  );
}

// 회사가 있는 사용자인지(메일 도메인이 공개 메일이 아님). 서버가 더한 공개 도메인은 서버가 거절합니다(public_domain).
const orgOf = (u) => !!companyOf(u);

// 설정 › 사용자 관리(결정 D9): 사람과 가입에 관한 것은 모두 여기 한 곳이에요.
// 앱 관리자: 가입 승인 설정 · 가입 신청(앱·회사 신청 한 목록) · 모든 사용자(사용 중·사용 중지).
// 회사 관리자: 회사 가입 방식 · 회사 가입 신청 · 관리자(서브 관리자·대표 인계) · 숨긴 계정 · 회사 전용 계정.
// 둘 다면 둘 다 보여요. 누가 무엇을 바꾸고 승인할 수 있는지는 서버가 그대로 확인해요(화면은 단추를 보일 곳만 고름).
function Users({ me, org, pendingUsers = 0, orgPending = 0, onOrgPending, onOrgRefresh, onToast, onChanged }) {
  const { t } = useT();
  const app = me.isAdmin === true;
  const company = hasOrg(org) && org.me?.orgAdmin === true;
  const [users, setUsers] = useState(null);
  const [orgList, setOrgList] = useState(null); // 회사 관리자에게 온 가입 신청(GET /api/org/pending)
  const [error, setError] = useState('');
  const [rowMenu, setRowMenu] = useState(null); // 사용 중 줄의 ⋯ 메뉴 { u, el }
  const [ask, setAsk] = useState(null); // 확인 창에 띄울 것 { u, body, done, title, desc, label }
  const [temp, setTemp] = useState(null); // 방금 재설정한 임시 비밀번호 { u, password } (한 번만 보여 줌)
  const [copied, runCopy] = useCopy(1500);
  const [settings, setSettings] = useState(null); // 서버 설정 { signupApproval, allowedDomain, pendingUsers }
  const [askApproval, setAskApproval] = useState(false);
  const [askPublicMail, setAskPublicMail] = useState(false);
  const [askAuto, setAskAuto] = useState(false); // 회사 가입 방식을 바로 가입으로 바꿀지 묻는 중
  const fetchUsers = () => (app ? window.room.api('GET', '/api/admin/users').then((r) => setUsers(r.users)) : Promise.resolve());
  const fetchOrg = () => (company ? window.room.api('GET', '/api/org/pending').then((r) => {
    const list = Array.isArray(r?.users) ? r.users : [];
    setOrgList(list);
    onOrgPending?.(list.length);
  }) : Promise.resolve());
  const fetchSettings = () => (app ? window.room.api('GET', '/api/admin/settings').then((r) => setSettings(r.settings)) : Promise.resolve());
  const load = () => Promise.all([fetchUsers(), fetchOrg()]).then(() => setError('')).catch((e) => setError(e.message));
  const loaded = (!app || users) && (!company || orgList);
  // 처음 목록을 못 불러왔으면 앱 맨 위 안내 띠(↻ = 다시 읽기), 여기는 중립 한 줄.
  useScreenFail(!loaded && error ? error : '', () => { setError(''); fetchSettings().catch(() => {}); return load(); });
  // 위로 당겨 새로 고침(앱 공통): 가입 신청·사용자 목록과 회사 정보를 다시 읽습니다. 실패는 앱 맨 위 안내 띠로.
  const pull = usePullRefresh(async () => {
    await Promise.all([fetchUsers(), fetchOrg(), fetchSettings(), onOrgRefresh?.()]);
    setError('');
  });
  useEffect(() => { fetchSettings().catch((e) => setError(e.message)); }, [app]); // eslint-disable-line react-hooks/exhaustive-deps
  // 창을 열어 둔 사이에 가입 신청이 오면(승인 대기 수가 바뀌면) 목록을 다시 읽습니다.
  useEffect(() => { load(); }, [pendingUsers, orgPending, app, company]); // eslint-disable-line react-hooks/exhaustive-deps

  // 가입 승인 켜기/끄기. 끌 때는 확인을 받습니다.
  async function setApproval(on) {
    setError('');
    try {
      const r = await window.room.api('PATCH', '/api/admin/settings', { signupApproval: on });
      setSettings(r.settings);
      await load();
      onToast(on ? t('settings.users.approvalOn') : t('settings.users.approvalOff'));
    } catch (e) {
      setError(e.message);
    }
  }

  // 공용 메일 바로 가입 켜기/끄기(메일 인증번호를 받는 서버만). 켤 때는 확인을 받습니다.
  async function setPublicMail(on) {
    setError('');
    try {
      const r = await window.room.api('PATCH', '/api/admin/settings', { publicMailAuto: on });
      setSettings(r.settings);
      onToast(on ? t('settings.users.publicMailOn') : t('settings.users.publicMailOff'));
    } catch (e) {
      setError(e.message);
    }
  }

  // 회사 가입 방식 바꾸기(대표 회사 관리자만, 서버가 확인). 바꾼 뒤 회사 정보를 다시 읽어 고른 칸을 맞춥니다.
  async function setJoin(auto) {
    try {
      await window.room.api('PATCH', '/api/org/settings', { autoApprove: auto });
      onToast(auto ? t('settings.org.autoOn') : t('settings.org.autoOff'));
      await onOrgRefresh?.();
    } catch (e) {
      onToast(e.message, null, 'error');
    }
  }

  // 비밀번호 재설정: 임시 비밀번호는 이 창에서 한 번만 보입니다. 관리자가 본인에게 직접 전달합니다(메일은 보내지 않음).
  async function resetPassword(u) {
    setError('');
    try {
      const r = await window.room.api('POST', `/api/admin/users/${u.id}/reset-password`, {});
      setTemp({ u, password: r.tempPassword, expiresAt: r.expiresAt });
      await load();
    } catch (e) {
      setError(e.message);
    }
  }

  // 가입 신청 하나 승인·거절: 회사 관리자로 받은 신청은 회사 경로(거절 = rejected), 앱 관리자로 받은 신청은 사용자 경로(거절 = 사용 중지)로 보내요.
  const send = (u, approve) => (u.via === 'org'
    ? window.room.orgReview(u.id, approve ? 'active' : 'rejected')
    : window.room.api('POST', `/api/admin/users/${u.id}`, { status: approve ? 'active' : 'disabled' }));
  async function decide(u, approve) {
    setError('');
    try {
      await send(u, approve);
      onToast(approve ? t('settings.users.approved', { name: u.name }) : t('settings.users.declined', { name: u.name }));
      await load();
      onChanged?.();
    } catch (e) {
      setError(e.message);
    }
  }
  // [모두 승인](MX-P02): 한 번 확인한 뒤 차례로 승인하고 알림 줄은 한 번만. 중간 실패는 수와 마지막 오류로 남기고 목록은 늘 다시 읽어요.
  async function approveAll(list) {
    setError('');
    let n = 0;
    let failed = 0;
    let last = '';
    for (const u of list) {
      try { await send(u, true); n += 1; } catch (e) { failed += 1; last = e.message; }
    }
    if (failed) { onToast(t('ui.approvePartial', { n, failed })); setError(last); } else if (n) onToast(t('ui.approvedN', { n }));
    await load();
    onChanged?.();
  }
  async function update(u, body, done, undo = null) {
    setError('');
    try {
      await window.room.api('POST', `/api/admin/users/${u.id}`, body);
      if (undo) onToast(done, null, 'info', { label: t('settings.users.undo'), run: () => update(u, undo.body, undo.done) }); else onToast(done);
      await load();
      onChanged?.();
    } catch (e) {
      setError(e.message);
    }
  }

  // 구성원 목록에서 숨기기(확인을 거침, 되돌리기 있음)와 다시 보이기(바로).
  const hideAsk = (u) => setAsk({
    u, body: { hidden: true }, confirmLabel: t('settings.users.hide'), done: t('settings.users.hidden', { name: u.name }),
    undo: { body: { hidden: false }, done: t('settings.users.shownAgain', { name: u.name }) },
    title: t('settings.users.askHide', { name: u.name }),
  });
  const showAgain = (u) => update(u, { hidden: false }, t('settings.users.shownAgain', { name: u.name }));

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

  return (
    <>
      <PullRefresh pull={pull} />
      <h2 className="set-head">{t('settings.nav.users')}</h2>
      {/* 가입: 앱 가입 승인 설정(앱 관리자)과 회사 가입 방식(회사 관리자). 가입 승인을 바꾸는 곳은 여기 한 곳이에요. */}
      {((app && settings) || company) && (
        <div className="set-rows boxed" data-section="signup">
          {app && settings && (
            <div className="set-row">
              {/* 승인을 끈 동안 생기는 위험은 말풍선이 아니라 늘 보이게(설명 줄을 주황으로) */}
              <SetTitle title={t('settings.users.signupApproval')} warn={!settings.signupApproval}
                desc={!settings.signupApproval ? t('settings.users.noApprovalWarn', { domain: settings.allowedDomain }) : settings.publicMode ? t('settings.users.publicMode') : t('settings.users.signupApprovalDesc')} />
              <Toggle checked={settings.signupApproval} disabled={settings.signupApproval && (!settings.allowedDomain || !!settings.publicMode)} onChange={(v) => (v ? setApproval(true) : setAskApproval(true))} label={t('settings.users.signupApproval')} />
            </div>
          )}
          {app && settings && 'publicMailAuto' in settings && (
            <div className="set-row" data-setting="public-mail-auto">
              <SetTitle title={t('settings.users.publicMail')} desc={settings.publicMailAutoAvailable ? t('settings.users.publicMailDesc') : t('settings.users.publicMailUnavailable')} />
              <Toggle checked={settings.publicMailAuto} disabled={!settings.publicMailAutoAvailable && !settings.publicMailAuto} onChange={(v) => (v ? setAskPublicMail(true) : setPublicMail(false))} label={t('settings.users.publicMail')} />
            </div>
          )}
          {/* 회사 가입 방식: 대표 회사 관리자만 고르고, 서브 관리자에게는 지금 값만 글자로 보여 줍니다. 바로 가입은 이메일 인증을 하는 서버에서만 선택돼요. */}
          {company && (
            <div className="set-row" data-setting="org-signup">
              <SetTitle title={t('settings.org.methodFor', { domain: org.domain })} desc={!canAppoint ? undefined : !autoAvailable ? t('settings.org.noAuto') : autoOn ? t('settings.org.autoDesc') : t('settings.org.orgDesc')} />
              {canAppoint
                ? <Seg cols={2} aria-label={t('settings.org.method')} value={autoOn ? 'auto' : 'org'} onChange={(v) => { if (v === 'auto' && !autoOn) setAskAuto(true); else if (v === 'org' && autoOn) setJoin(false); }} options={[
                  { value: 'org', label: t('settings.org.orgApproval') }, { value: 'auto', label: t('settings.org.autoJoin'), disabled: !autoAvailable },
                ]} />
                : <span className="set-value">{autoOn ? t('settings.org.autoShort') : t('settings.org.orgShort')}</span>}
            </div>
          )}
        </div>
      )}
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
          {temp.expiresAt && <p className="hint">{t('settings.users.tempUntil', { when: whenText(temp.expiresAt) })}</p>}
        </Modal>
      )}
      {error && (loaded ? <ErrorLine text={error} /> : <p className="hint">{t('misc.notice.notLoaded')}</p>)}
      {!loaded && !error && <p className="hint"><LoadingText /></p>}
      {ask && <Confirm title={ask.title} confirmLabel={ask.confirmLabel} danger={ask.danger} onClose={() => setAsk(null)} onConfirm={async () => { if (ask.all) await approveAll(ask.all); else if (ask.reset) await resetPassword(ask.u); else if (ask.review) await decide(ask.u, ask.review === 'approve'); else await update(ask.u, ask.body, ask.done, ask.undo); setAsk(null); }} />}
      {/* 가입 신청: 앱 관리자가 받은 신청과 회사 관리자가 받은 신청을 한 목록으로(결정 D9). 다른 회사 관리자가 승인할 신청은 보기만 해요. */}
      {loaded && (
        <div className="user-group" data-section="requests">
          <div className="mini-label">{t('settings.users.pending')}{actionable.length > 0 && <span className="set-countchip">{t('settings.users.waiting', { n: actionable.length })}</span>}
            {/* [모두 승인](소유자 결정 MX-P02): 줄의 [승인]은 보조, 묶음 위 주 단추 하나(회사 관리자 후보와 다른 회사 관리자가 승인할 신청은 빼고 한 번 확인) */}
            {bulk.length > 1 && <button type="button" className="btn primary sm set-bulk" onClick={() => setAsk({ all: bulk, title: t('ui.approveAllAsk', { n: bulk.length }), confirmLabel: t('ui.approveAll') })}>{t('ui.approveAll')}</button>}</div>
          {requests.length === 0 ? <p className="hint">{t('settings.users.noPending')}</p> : (
            <ul className="user-list flat">
              {requests.map((u) => (
                <li key={u.id} data-request={u.via}>
                  <Avatar id={u.id} name={u.name} />
                  <span className="member-text">
                    <span className="member-name">{u.name}{u.orgAdminCandidate && <span className="me-tag org" title={t('settings.users.candidateTitle', { domain: u.domain })}>{t('settings.users.candidate')}</span>}{mixed && u.via === 'org' && <span className="me-tag org">{t('settings.org.orgApproval')}</span>}</span>
                    <span className="member-sub">{[u.title, u.email, u.createdAt && t('settings.org.requested', { when: whenText(u.createdAt) })].filter(Boolean).join(' · ')}</span>
                    {/* 회사(메일 도메인): 공개 메일이면 회사가 없습니다. */}
                    {u.domain && u.via === 'app' && <span className="member-spaces"><span className="space-chip" title={orgOf(u) ? t('settings.users.sameDomain') : t('settings.users.publicEmail')}>{orgOf(u) ? t('settings.users.company', { domain: u.domain }) : t('settings.users.publicDomain', { domain: u.domain })}</span></span>}
                  </span>
                  <span className="user-actions">
                    {u.byOrg ? <span className="hint">{t('settings.users.orgApproves')}</span> : (
                      <>
                        <button className="btn sm" onClick={() => setAsk({ u, review: 'reject', title: t('settings.users.askDecline', { name: u.name }) })}>{t('ui.reject')}</button>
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
      {groups.filter((g) => g.list.length).map((g) => (
        <div key={g.key} className="user-group">
          <div className="mini-label">{g.label}<span className="set-countchip">{g.list.length}</span></div>
          <ul className="user-list flat">
            {g.list.map((u) => (
              // 오른쪽 클릭 = ⋯ 메뉴(사람 동작 목록 하나, ACTION-MAP §5)
              <li key={u.id} onContextMenu={g.key === 'active' && u.id !== me.id ? (e) => { e.preventDefault(); setRowMenu({ u, el: e.currentTarget.querySelector('.user-actions .icon-btn') || e.currentTarget }); } : undefined}>
                <Avatar id={u.id} name={u.name} />
                <span className="member-text">
                  <span className="member-name">{u.name}{u.id === me.id && <span className="me-tag">{t('settings.users.me')}</span>}{u.isAdmin && <span className="me-tag">{t('settings.users.admin')}</span>}{u.orgAdmin && <span className="me-tag org">{u.orgRole === 'sub' ? t('settings.users.subAdmin') : t('settings.users.orgAdmin')}</span>}{u.mustChange && <span className="me-tag" title={t('settings.users.mustChangeTitle')}>{t('settings.users.mustChange')}</span>}{u.hidden && <span className="me-tag" title={t('settings.users.hiddenTitle')}>{t('settings.users.hiddenTag')}</span>}{u.selfHidden && <span className="me-tag" title={t('settings.users.selfHiddenTitle')}>{t('settings.users.selfHiddenTag')}</span>}</span>
                  <span className="member-sub">{[u.title, u.email].filter(Boolean).join(' · ')}</span>
                  {u.domain && <span className="member-spaces"><span className="space-chip" title={orgOf(u) ? t('settings.users.sameDomain') : t('settings.users.publicEmail')}>{orgOf(u) ? t('settings.users.company', { domain: u.domain }) : t('settings.users.publicDomain', { domain: u.domain })}</span></span>}
                </span>
                {/* 단추 묶음: 좁은 창에서는 이름 아래로 내려가 오른쪽에 붙습니다(이름·이메일이 지나치게 줄지 않게). */}
                <span className="user-actions">
                {/* 내 계정은 행 메뉴가 없어, 구성원 목록에서 숨기기만 따로 둡니다(앱 관리자 계정을 다른 사람 목록에서 빼고 싶을 때). */}
                {/* 내가 스스로 숨었으면(설정 › 계정) 여기서는 바꾸지 않아요(관리자 표시까지 켜면 계정 설정의 스위치로 풀 수 없게 돼요). */}
                {g.key === 'active' && u.id === me.id && (u.hidden
                  ? <BusyButton className="btn text sm" onClick={() => showAgain(u)}>{t('settings.users.showAgain')}</BusyButton>
                  : !u.selfHidden && <button className="btn text sm hov-only" onClick={() => hideAsk(u)}>{t('settings.users.hideFromList')}</button>)}
                {g.key === 'active' && u.id !== me.id && (
                  <>
                    {(u.canResetPassword ?? !orgOf(u)) && <button className="btn text sm hov-only" onClick={() => setAsk({
                      u, reset: true, title: t('settings.users.askReset', { name: u.name }),
                    })}>{t('settings.users.reset')}</button>}
                    <button type="button" className="icon-btn" aria-label={t('settings.users.menuFor', { name: u.name })} aria-haspopup="menu" title={t('settings.users.more')} onClick={(e) => setRowMenu({ u, el: e.currentTarget })}><Icon.More size={16} /></button>
                  </>
                )}
                {g.key === 'disabled' && <BusyButton className="btn sm" onClick={() => update(u, { status: 'active' }, t('settings.users.reactivated', { name: u.name }))}>{t('settings.users.reactivate')}</BusyButton>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {/* 줄 메뉴: 설명은 항목 오른쪽 글 대신 말풍선(title)으로, 할 수 없는 항목은 숨겨요(Mac 관리자 013) */}
      {rowMenu && (
        <Menu anchor={rowMenu.el} align="right" width={210} onClose={() => setRowMenu(null)}>
          {(rowMenu.u.canResetPassword ?? !orgOf(rowMenu.u)) && <MenuItem icon={<Icon.Lock size={15} />} title={t('settings.users.resetHint')} onClick={() => { const u = rowMenu.u; setRowMenu(null); setAsk({ u, reset: true, title: t('settings.users.askReset', { name: u.name }) }); }}>{t('settings.users.reset')}</MenuItem>}
          {/* 관리자로 정하면 서버 전체 권한이 생기므로 다른 위험한 동작처럼 한 번 확인합니다. 해제는 바로 합니다. */}
          {rowMenu.u.isAdmin
            ? <MenuItem icon={<Icon.Shield size={15} />} onClick={() => { const u = rowMenu.u; setRowMenu(null); update(u, { isAdmin: false }, t('settings.users.adminRemoved')); }}>{t('settings.users.removeAdmin')}</MenuItem>
            : <MenuItem icon={<Icon.Shield size={15} />} onClick={() => { const u = rowMenu.u; setRowMenu(null); setAsk({ u, body: { isAdmin: true }, done: t('settings.users.adminMade', { name: u.name }), title: t('settings.users.askAdmin', { name: u.name }) }); }}>{t('settings.users.makeAdmin')}</MenuItem>}
          {/* 구성원 목록에서 숨기기: 사람 검색·접속 중·워크스페이스 구성원 목록에서만 빠지고 로그인·대화는 그대로예요. 숨길 때만 한 번 확인합니다. */}
          {rowMenu.u.hidden
            ? <MenuItem icon={<Icon.Eye size={15} />} onClick={() => { const u = rowMenu.u; setRowMenu(null); showAgain(u); }}>{t('settings.users.showInList')}</MenuItem>
            : <MenuItem icon={<Icon.Eye size={15} />} title={t('settings.users.hideHint')} onClick={() => { const u = rowMenu.u; setRowMenu(null); hideAsk(u); }}>{t('settings.users.hideFromList')}</MenuItem>}
          <MenuItem icon={<Icon.Person size={15} />} onClick={() => { const u = rowMenu.u; setRowMenu(null); openProfile({ userId: u.id, person: { name: u.name, title: u.title, email: u.email } }); }}>{t('settings.users.viewProfile')}</MenuItem>
          <MenuItem icon={<Icon.Copy size={15} />} onClick={() => { const u = rowMenu.u; setRowMenu(null); window.room.copyText(u.email).then(() => onToast(t('settings.users.emailCopied'))).catch(() => onToast(t('settings.users.copyFailed'), null, 'error')); }}>{t('settings.users.copyEmail')}</MenuItem>
          {/* 회사 관리자가 없는 회사(대표를 회수했거나 아직 없음)의 사람은 앱 관리자가 회사 관리자로 정할 수 있어요. 대표가 있으면 그 회사 안에서 넘깁니다. */}
          {!rowMenu.u.orgAdmin && orgOf(rowMenu.u) && rowMenu.u.orgHasMain === false && (
            <MenuItem icon={<Icon.Shield size={15} />} title={t('settings.users.assignHint')} onClick={() => { const u = rowMenu.u; setRowMenu(null); setAsk({
              u, body: { orgAdmin: true }, confirmLabel: t('settings.users.assign'), done: t('settings.users.assigned', { name: u.name, domain: u.domain }),
              title: t('settings.users.askAssign', { name: u.name, domain: u.domain }),
            }); }}>{t('settings.users.assignAdmin')}</MenuItem>
          )}
          <div className="menu-sep" role="separator" />
          {/* 회사 관리자 회수(앱 관리자): 대표를 회수하면 그 회사의 새 가입 신청은 앱 관리자가 승인해요. 대표는 다시 지정해 되돌릴 수 있어요. */}
          {rowMenu.u.orgAdmin && (
            <MenuItem danger icon={<Icon.Shield size={15} />} onClick={() => { const u = rowMenu.u; setRowMenu(null); setAsk(u.orgRole === 'sub' ? {
              u, body: { orgAdmin: false }, danger: true, confirmLabel: t('settings.users.revoke'), done: t('settings.users.subRevoked', { name: u.name }),
              title: t('settings.users.askSubRevoke', { name: u.name }),
            } : {
              u, body: { orgAdmin: false }, danger: true, confirmLabel: t('settings.users.revoke'), done: t('settings.users.orgRevoked', { name: u.name }),
              // 회수 때 꺼진 '바로 가입'은 되살리지 않아요(새로 정해진 대표가 다시 고름). 되돌린 뒤의 가입 방식을 함께 알립니다.
              undo: { body: { orgAdmin: true }, done: t('settings.users.orgReassigned', { name: u.name }) },
              title: t('settings.users.askOrgRevoke', { name: u.name }),
            }); }}>{t('settings.users.revokeOrg')}</MenuItem>
          )}
          <MenuItem danger icon={<Icon.Stop size={15} />} onClick={() => { const u = rowMenu.u; setRowMenu(null); setAsk({ u, body: { status: 'disabled' }, done: t('settings.users.disabledDone', { name: u.name }), undo: { body: { status: 'active' }, done: t('settings.users.reactivated', { name: u.name }) }, title: t('settings.users.askDisable', { name: u.name }) }); }}>{t('settings.users.disabled')}</MenuItem>
        </Menu>
      )}
      {/* 회사 사람: 관리자(서브 관리자·대표 인계) · 숨긴 계정 · 회사 전용 계정(예전 설정 › 회사에서 옮김, 결정 D9) */}
      {company && <OrgAdmins org={org} onOrgRefresh={onOrgRefresh} onToast={onToast} />}
      {company && <OrgHidden org={org} meId={me.id} onOrgRefresh={onOrgRefresh} onToast={onToast} />}
      {company && <OrgScope org={org} meId={me.id} onOrgRefresh={onOrgRefresh} onToast={onToast} />}
    </>
  );
}

// 설정 › 회사(결정 D9): 사람·가입이 아닌 회사 전체 설정만 있어요(가입 방식·가입 신청·관리자는 사용자 관리에).
// 회사가 있는 사람: 회사 도메인 · (관리자가 아니면) 회사 관리자 · 회사 기본 워크스페이스 · 회사 전용 가입 · (회사 관리자) 회사 워크스페이스.
// 앱 관리자: 서버에 있는 회사 목록(보기만). org: 방 서버의 GET /api/org(공개 메일이면 회사 부분이 없음).
function Org({ org, meId, appAdmin = false, onOrgRefresh, onToast, onNewSpace }) {
  const { t } = useT();
  const mine = hasOrg(org);
  const admin = mine && org.me?.orgAdmin === true;
  const canAppoint = org?.me?.canAppoint === true;
  const [homeOpen, setHomeOpen] = useState(false); // 회사 기본 워크스페이스 바꾸기 창
  const [askOnly, setAskOnly] = useState(null); // 회사 전용 가입을 켜거나 끌지 묻는 중(true·false)
  const [companies, setCompanies] = useState(null); // 앱 관리자: 회사 목록
  const [error, setError] = useState('');
  const home = org?.homeSpace || null;
  const onlyOn = org?.settings?.companyOnly === true;
  // 회사 전용 가입을 켜면 함께 제한될 계정 수(관리자·앱 관리자·이미 회사 전용인 계정 빼고). 서버가 목록을 준 회사 관리자에게만 셉니다.
  const willLimit = (Array.isArray(org?.members) ? org.members : []).filter((m) => !m.role && !m.companyOnly && m.canScope !== false).length;
  const fetchCompanies = () => (appAdmin ? window.room.api('GET', '/api/admin/users').then((r) => { setCompanies(companiesOf(r.users)); setError(''); }) : Promise.resolve());
  useEffect(() => { fetchCompanies().catch((e) => setError(e.message)); }, [appAdmin]); // eslint-disable-line react-hooks/exhaustive-deps
  useScreenFail(appAdmin && !companies && error ? error : '', fetchCompanies); // 처음 목록을 못 불러옴: 앱 맨 위 안내 띠(↻)
  // 위로 당겨 새로 고침(앱 공통): 회사 정보와 회사 목록을 다시 읽습니다. 실패는 앱 맨 위 안내 띠로.
  const pull = usePullRefresh(async () => { await Promise.all([onOrgRefresh?.(), fetchCompanies()]); });
  // 회사 전용 가입 켜기·끄기(대표 회사 관리자만, 서버가 확인). 켜면 서버가 기존 계정도 함께 제한해요.
  async function setOnly(on) {
    try {
      await window.room.api('PATCH', '/api/org/settings', { companyOnly: on });
      onToast(on ? t('settings.org.companyOnlyOn') : t('settings.org.companyOnlyOff'));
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
              <span className="set-value">{home ? home.name : <span className="hint">{t('settings.org.homeNone')}</span>}</span>
              {canAppoint && <button type="button" className="btn sm" onClick={() => setHomeOpen(true)}>{t('settings.org.homeChange')}</button>}
            </div>
          )}
          {/* 회사 전용 가입: 켜면 관리자가 아닌 회사 계정은 전체 워크스페이스에 들어가지 않아요. 기본 워크스페이스가 있어야 켤 수 있어요. */}
          {'companyOnly' in (org.settings || {}) && (
            <div className="set-row" data-setting="org-company-only">
              <SetTitle title={t('settings.org.companyOnly')} desc={canAppoint && !home && !onlyOn ? t('settings.org.companyOnlyNeedHome') : t('settings.org.companyOnlyDesc')} help={t('settings.org.companyOnlyHelp')} />
              {canAppoint
                ? <Toggle checked={onlyOn} disabled={!home && !onlyOn} onChange={(v) => setAskOnly(v)} label={t('settings.org.companyOnly')} />
                : <span className="set-value">{onlyOn ? t('settings.org.onShort') : t('settings.org.offShort')}</span>}
            </div>
          )}
        </div>
      )}
      {homeOpen && <OrgHomeDialog org={org} onClose={() => setHomeOpen(false)} onToast={onToast} onDone={async () => { setHomeOpen(false); await onOrgRefresh?.(); }} />}
      {askOnly !== null && (
        <Confirm title={askOnly ? t('settings.org.askCompanyOnly', { n: willLimit }) : t('settings.org.askCompanyOnlyOff')} confirmLabel={t('account.login.apply')}
          onClose={() => setAskOnly(null)} onConfirm={async () => { await setOnly(askOnly); setAskOnly(null); }} />
      )}
      {admin && <OrgSpaces onToast={onToast} onNewSpace={onNewSpace} />}
      {/* 앱 관리자: 서버에 있는 회사 목록(보기만, 결정 D9). 회사 사람과 가입 신청은 사용자 관리에서 다뤄요. */}
      {appAdmin && (
        <div className="user-group" data-section="companies">
          <div className="mini-label set-title">{t('settings.org.companies')}{companies?.length > 0 && <span>{companies.length}</span>}</div>
          {error && (companies ? <ErrorLine text={error} /> : <p className="hint">{t('misc.notice.notLoaded')}</p>)}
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
function OrgHidden({ org, meId, onOrgRefresh, onToast }) {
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
      onToast(on ? t('settings.users.hidden', { name: u.name }) : t('settings.users.shownAgain', { name: u.name }));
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
    <div className="user-group">
      <div className="mini-label set-title">{t('settings.org.hiddenTitle')}{hidden.length > 0 && <span>{hidden.length}</span>}</div>
      <p className="hint">{t('settings.org.hiddenDesc')}</p>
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

// 설정 › 회사의 회사 전용 계정(회사 관리자·서브 관리자): 전체 워크스페이스에 들어가지 않고 회사 워크스페이스 트리 안에서만 쓰는 계정이에요.
// 계정마다 전체 워크스페이스를 다시 열거나(PATCH /api/org/users/:id/scope { companyOnly: false }) 회사 전용으로 바꿔요.
// org.members 의 companyOnly·canScope 로 그립니다. 옛 서버(canScope 가 없음)와 기본 워크스페이스를 정하기 전에는 그리지 않아요.
function OrgScope({ org, meId, onOrgRefresh, onToast }) {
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
      onToast(on ? t('settings.org.scopeClosed', { name: u.name }) : t('settings.org.scopeOpened', { name: u.name }));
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
    <div className="user-group" data-org-section="scope">
      <div className="mini-label set-title">{t('settings.org.scopeTitle')}{limited.length > 0 && <span>{limited.length}</span>}</div>
      <p className="hint">{t('settings.org.scopeDesc')}</p>
      {error && <ErrorLine text={error} />}
      <ul className="user-list flat set-card">
        {limited.map((u) => (
          <li key={u.id}>
            {person(u)}
            {u.canScope && <button type="button" className="btn text sm" onClick={() => setAsk({ u, on: false })}>{t('settings.org.scopeOpen')}</button>}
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
function OrgAdmins({ org, onOrgRefresh, onToast }) {
  const { t } = useT();
  const canAppoint = org.me?.canAppoint === true;
  const admins = Array.isArray(org.admins) ? org.admins : [];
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
      onToast(sub ? t('settings.org.subSet', { name: u.name }) : t('settings.org.subUnset', { name: u.name }));
      setAdding(false);
      setSubPick(null);
      setSubQuery('');
      await onOrgRefresh?.();
    } catch (e) {
      setError(e.message);
    }
  }
  return (
    <div className="user-group">
      <div className="mini-label set-title">{t('settings.org.admins')}{admins.length > 0 && <span>{admins.length}</span>}</div>
      <p className="hint">{t('settings.org.adminsDesc')}</p>
      {error && <ErrorLine text={error} />}
      {admins.length > 0 && (
        <ul className="user-list flat set-card">
          {admins.map((u) => (
            <li key={u.id}>
              <Avatar id={u.id} name={u.name} />
              <span className="member-text">
                <span className="member-name">{u.name}<span className="me-tag org">{u.role === 'main' ? t('settings.users.orgAdmin') : t('settings.users.subAdmin')}</span></span>
                <span className="member-sub">{u.email}</span>
              </span>
              {canAppoint && u.role === 'sub' && <BusyButton className="btn text sm" onClick={() => setSub(u, false)}>{t('settings.org.remove')}</BusyButton>}
              {canAppoint && u.role === 'main' && heirs.length > 0 && <button className="btn text sm" aria-expanded={picking} onClick={() => { setAdding(false); setPicking((v) => !v); }}>{t('settings.org.handoff')}</button>}
            </li>
          ))}
          {/* 서브 관리자 추가: 관리자 카드 맨 아래 줄(+ 서브 관리자 추가) */}
          {canAppoint && !adding && <li className="org-add-row"><button type="button" className="link-btn" onClick={() => { setPicking(false); setAdding(true); }}><Icon.Plus size={14} />{t('settings.org.addSub')}</button></li>}
        </ul>
      )}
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
            ) : <p className="list-empty">{t('settings.org.noSubMatch')}</p>}
            <div className="set-actions">
              <button type="button" className="btn text sm" onClick={() => { setAdding(false); setSubPick(null); setSubQuery(''); }}>{t('common.cancel')}</button>
              <BusyButton className="btn primary sm" disabled={!subPick} onClick={() => setSub(subPick, true)}>{t('settings.org.addSubDo')}</BusyButton>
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
      {handoff && <Confirm title={t('settings.org.askHandoff', { name: handoff.name })} onClose={() => setHandoff(null)} onConfirm={async () => {
        try { await window.room.orgMainAdmin(handoff.id); onToast(t('settings.org.handedOff', { name: handoff.name })); setHandoff(null); setPicking(false); await onOrgRefresh?.(); }
        catch (e) { setError(e.message); setHandoff(null); }
      }} />}
    </div>
  );
}

// 설정 › 회사의 워크스페이스: 이 회사가 가진 워크스페이스(지운 것 포함). 회사 관리자·서브 관리자가 지우고 되살려요.
// 만들기와 설정·구성원 관리는 왼쪽 위 워크스페이스 메뉴에서 해요.
// onNewSpace: '새 워크스페이스' 창(위 막대 워크스페이스 메뉴와 같은 창)을 열어요(U-094)
function OrgSpaces({ onToast, onNewSpace }) {
  const { t } = useT();
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [ask, setAsk] = useState(null); // 삭제 확인 { sp }
  const load = () => window.room.api('GET', '/api/org/spaces').then((r) => { setList(Array.isArray(r?.spaces) ? r.spaces : []); setError(''); }).catch((e) => setError(e.message));
  useScreenFail(!list && error ? error : '', load); // 처음 목록을 못 불러옴: 앱 맨 위 안내 띠(↻)
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  async function act(sp, kind) {
    setError('');
    try {
      await window.room.api('POST', `/api/spaces/${sp.id}/${kind}`, kind === 'delete' ? { confirm: true } : {});
      onToast(kind === 'delete' ? t('settings.org.spaceDeleted', { name: sp.name }) : t('settings.org.spaceRestored', { name: sp.name }));
      await load();
    } catch (e) {
      setError(e.message);
    }
  }
  return (
    <div className="user-group">
      <div className="mini-label set-title">{t('settings.org.spaces')}{list?.length > 0 && <span>{list.length}</span>}</div>
      <p className="hint">{t('settings.org.spacesDesc')}</p>
      {error && (list ? <ErrorLine text={error} /> : <p className="hint">{t('misc.notice.notLoaded')}</p>)}
      {!list && !error && <p className="list-empty"><LoadingText /></p>}
      {list && list.length === 0 && <EmptyState titleAs="strong" title={t('settings.org.noSpaces')}>{onNewSpace ? null : t('settings.org.noSpacesHint')}</EmptyState>}
      {onNewSpace && <p className="hint"><button type="button" className="link-btn" onClick={onNewSpace}><Icon.Plus size={14} />{t('nav.space.create')}</button></p>}
      {ask && (
        <Confirm
          title={t('settings.org.askDeleteSpace', { name: ask.sp.name, rooms: ask.sp.roomCount || 0 })}
          danger confirmLabel={t('common.delete')} onClose={() => setAsk(null)} onConfirm={async () => { await act(ask.sp, 'delete'); setAsk(null); }}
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
export default function Settings({ user, serverUrl, prefs, initialTab = 'account', focusProfile = false, whatsNewDot = false, onWhatsNew, onReplaySetup, pendingUsers = 0, org, orgPending = 0, onOrgRefresh, onOrgPending, onNewSpace, onClose, onUser, onPrefs, onLogout, onToast, onUsersChanged, onWiped, rooms = [], onRoomMute, onOpenRoomInfo, onSwitchAccount }) {
  const { t } = useT();
  const [tab, setTab] = useState(initialTab);
  const [accountDirty, setAccountDirty] = useState(false); // 계정 탭에 저장하지 않은 내용이 있음
  const [aiSeen, setAiSeen] = useState(initialTab === 'ai'); // AI 탭을 한 번 열었으면 다른 탭으로 옮겨도 내리지 않습니다.
  useEffect(() => { if (tab === 'ai') setAiSeen(true); }, [tab]);
  // 창을 열 때 회사 정보를 다시 읽습니다(앱 관리자가 회사 관리자를 바꿨을 수 있음).
  useEffect(() => { onOrgRefresh?.(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // 회사 탭: 회사가 있는 사람(회사 전체 설정)과 앱 관리자(회사 목록). 사용자 관리 탭: 앱 관리자와 회사 관리자(결정 D9).
  const showOrg = hasOrg(org) || user.isAdmin === true;
  const orgAdmin = hasOrg(org) && org.me?.orgAdmin === true;
  const showUsers = user.isAdmin === true || orgAdmin;
  // 회사·사용자 관리 탭에 있다가 볼 수 없게 되면(공개 메일·옛 서버·권한 회수) 계정 탭으로 돌아갑니다.
  useEffect(() => { if (tab === 'org' && org !== undefined && !showOrg) setTab('account'); }, [tab, showOrg]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (tab === 'users' && org !== undefined && !showUsers) setTab('account'); }, [tab, showUsers]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = accountDirty;
  // 계정 탭에 저장하지 않은 내용이 있으면: Esc 처럼 다른 메뉴로 가거나 [앱으로 돌아가기] 를 누를 때도 한 번 묻고, 가면 고친 내용을 버려요.
  const [leaveAsk, setLeaveAsk] = useState(null); // { go }
  const [accountKey, setAccountKey] = useState(0);
  const guard = (go) => { if (dirty) setLeaveAsk({ go }); else go(); };
  const pickTab = (id) => { if (id === tab) return; if (tab === 'account') guard(() => setTab(id)); else setTab(id); };
  // 앱 관리자: 새 의견·새 신고 수를 왼쪽 메뉴 배지로(폰 설정과 같음)
  const [adminNew, setAdminNew] = useState({ feedback: 0, moderation: 0 });
  useEffect(() => {
    if (!user.isAdmin) return undefined;
    let live = true;
    window.room.api('GET', '/api/feedback').then((r) => { if (live) setAdminNew((c) => ({ ...c, feedback: (r.items || []).filter((x) => x.status === 'new').length })); }).catch(() => {});
    if (user.moderationReports === true) window.room.api('GET', '/api/admin/reports?status=new').then((r) => { if (live) setAdminNew((c) => ({ ...c, moderation: (r.items || []).length })); }).catch(() => {});
    return () => { live = false; };
  }, [user.isAdmin, user.moderationReports, tab === 'feedback' || tab === 'moderation']); // eslint-disable-line react-hooks/exhaustive-deps
  // 설정 › 연결(서비스 봇 외부 연결, PR 8): 서버가 외부 연결을 켠 계정만. 손볼 연결 수는 왼쪽 메뉴 배지로
  const connOn = user?.features?.svcBotConnectors === true;
  const conn = useSvcConnect(connOn);
  useEffect(() => { if (tab === 'connections' && !connOn) setTab('account'); }, [tab, connOn]);
  // 왼쪽 메뉴: 묶음(개인·AI·회사와 관리·개인정보와 안전·정보)별로 나누고, 검색은 탭 이름과 그 탭의 항목 이름(keys)에서 찾습니다.
  const tabs = [
    { id: 'account', group: 'personal', label: t('settings.nav.account'), icon: <Icon.Person size={16} />, keys: t('settings.keys.account') },
    ...(connOn ? [{ id: 'connections', group: 'personal', label: t('settings.nav.connections'), icon: <Icon.Link size={16} />, keys: t('settings.keys.connections') }] : []),
    { id: 'notify', group: 'personal', label: t('settings.nav.notify'), icon: <Icon.Bell size={16} />, keys: t('settings.keys.notify') },
    { id: 'appearance', group: 'personal', label: t('settings.nav.appearance'), icon: <Icon.Panel size={16} />, keys: t('settings.keys.appearance') },
    { id: 'language', group: 'personal', label: t('settings.nav.language'), icon: <Icon.Globe size={16} />, keys: t('settings.keys.language', { language: languageKeys() }) },
    { id: 'bot', group: 'agents', label: t('settings.nav.bot'), icon: <Icon.Bot size={16} />, keys: t('settings.keys.bot') },
    // 에이전트 전송 동의는 따로 한 줄(폰 설정과 같게)
    { id: 'consent', group: 'agents', label: t('composer.consent.heading'), icon: <Icon.Shield size={16} />, keys: t('settings.keys.consent') },
    { id: 'rules', group: 'agents', label: t('settings.nav.rules'), icon: <Icon.Sparkle size={16} />, keys: t('settings.keys.rules') },
    { id: 'ai', group: 'agents', label: t('settings.nav.ai'), icon: <Icon.Plug size={16} />, keys: t('settings.keys.ai') },
    ...(showOrg ? [{ id: 'org', group: 'admin', label: t('settings.nav.org'), icon: <Icon.Building size={16} />, keys: t('settings.keys.org') }] : []),
    ...(showUsers ? [{ id: 'users', group: 'admin', label: t('settings.nav.users'), icon: <Icon.People size={16} />, keys: t('settings.keys.users') }] : []),
    ...(user.isAdmin ? [{ id: 'feedback', group: 'admin', label: t('settings.nav.feedback'), icon: <Icon.Chat size={16} />, keys: t('settings.keys.feedback') }] : []),
    ...(user.isAdmin && user.moderationReports === true ? [{ id: 'moderation', group: 'admin', label: t('settings.nav.moderation'), icon: <Icon.Flag size={16} />, keys: t('settings.keys.moderation') }] : []),
    ...(user.isAdmin ? [{ id: 'server', group: 'admin', label: t('settings.nav.server'), icon: <Icon.Server size={16} />, keys: t('settings.keys.server') }] : []),
    ...(user.userBlocks === true ? [{ id: 'blocked', group: 'privacy', label: t('settings.nav.blocked'), icon: <Icon.Lock size={16} />, keys: t('settings.keys.blocked') }] : []),
    ...(user.moderationReports === true ? [{ id: 'reports', group: 'privacy', label: t('settings.nav.reports'), icon: <Icon.Flag size={16} />, keys: t('settings.keys.reports') }] : []),
    { id: 'about', group: 'app', label: t('settings.nav.about'), icon: <Icon.Info size={16} />, keys: t('settings.keys.about', { news: !!onWhatsNew }) },
  ];
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const shownTabs = q ? tabs.filter((tb) => `${tb.label} ${tb.keys}`.toLowerCase().includes(q)) : tabs;
  const groups = [...new Set(shownTabs.map((tb) => tb.group))];
  const groupLabel = { personal: t('settings.group.personal'), agents: t('settings.group.agents'), admin: t('settings.group.admin'), privacy: t('settings.group.privacy'), app: t('settings.group.app') };
  // 고른 메뉴의 흰 타일이 위아래로 미끄러져 옮겨 가요(lib/slideThumb.js). 검색에 걸러져 안 보이면 숨어요.
  const nav = useRef(null);
  useSlideThumb(nav, { item: '.set-tab.on', variant: 'nav' });
  return (
    // 설정은 팝업 창이 아니라 앱 화면 전체가 넘어가는 페이지입니다(Codex 처럼). 왼쪽 위 [앱으로 돌아가기]·Esc 로 원래 화면으로 돌아옵니다.
    <FullPage className="settings" label={t('settings.title')} onClose={onClose} lockEscape={dirty}>
      <nav ref={nav} className="set-nav" aria-label={t('settings.menu')}>
        <button type="button" className="set-back" onClick={() => guard(onClose)}><Icon.Left size={16} />{t('settings.back')}<kbd className="kbd">esc</kbd></button>
        {/* 프로필 카드: 누르면 계정 탭 */}
        <button type="button" className="set-profile" onClick={() => pickTab('account')}>
          <Avatar id={user.id} name={user.name} />
          <span className="set-profile-text"><b>{user.name}</b><span>{user.email}</span></span>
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
              <button key={tb.id} data-tab={tb.id} className={`set-tab${tab === tb.id ? ' on' : ''}`} aria-current={tab === tb.id ? 'page' : undefined} data-autofocus={tab === tb.id || undefined} onClick={() => pickTab(tb.id)}>{tb.icon}{tb.label}{tb.id === 'users' && <CountBadge n={(user.isAdmin ? pendingUsers : 0) + (orgAdmin ? orgPending : 0)} />}{tb.id === 'feedback' && <CountBadge n={adminNew.feedback} />}{tb.id === 'moderation' && <CountBadge n={adminNew.moderation} />}{tb.id === 'connections' && conn.needs > 0 && <span className="set-warn" role="img" aria-label={t('settings.nav.connNeeds', { n: conn.needs })} title={t('settings.nav.connNeeds', { n: conn.needs })}><Icon.Warn size={13} /></span>}{tb.id === 'about' && whatsNewDot && onWhatsNew && <NewDot />}</button>
            ))}
          </div>
        ))}
        {!shownTabs.length && <p className="set-nav-empty">{t('settings.noMatch', { query: query.trim() })}</p>}
        {/* 사람 초대는 설정이 아니라 채널 메뉴에서: 찾는 사람에게 길을 알려 줘요 */}
        {INVITE_WORDS.test(q) && <p className="set-nav-empty set-nav-hint">{t('settings.searchInvite')}</p>}
      </nav>
      <div className="set-main">
        <div className="set-toolbar" aria-hidden="true" />
        <div className="set-body">
          <span className="set-tile" aria-hidden="true">{tabs.find((tb) => tb.id === tab)?.icon}</span>
          {/* 계정 탭은 다른 탭으로 옮겨도 내려가지 않게 숨겨 둡니다(저장하지 않은 프로필이 사라지지 않게). */}
          <div className="set-pane" hidden={tab !== 'account'}><Account key={accountKey} shown={tab === 'account'} user={user} onUser={onUser} onToast={onToast} focusProfile={focusProfile} onDirty={setAccountDirty} onSwitchAccount={onSwitchAccount} onOpenTab={pickTab} /></div>
          {/* AI 탭도 처음 연 뒤에는 숨겨 두기만 합니다(MCP 서버 추가 칸에 쓰던 내용이 사라지지 않게). */}
          {(aiSeen || tab === 'ai') && <div className="set-pane" hidden={tab !== 'ai'}><Ai prefs={prefs} onPrefs={onPrefs} onToast={onToast} shown={tab === 'ai'} /></div>}
          {tab === 'connections' && connOn && <SettingsConnections conn={conn} onToast={onToast} />}
          {tab === 'consent' && <><h2>{t('composer.consent.heading')}</h2><BotConsentSettings rooms={rooms} /></>}
          {tab === 'bot' && <BotSettings key={JSON.stringify([serverUrl, user.id])} user={user} rooms={rooms} prefs={prefs} onPrefs={onPrefs} onToast={onToast} onOpenTab={pickTab} />}
          {tab === 'rules' && <AiRules prefs={prefs} onPrefs={onPrefs} admin={user.isAdmin === true} onToast={onToast} />}
          {tab === 'rules' && <LeftoverWorkspaces onToast={onToast} />}
          {tab === 'appearance' && <Appearance prefs={prefs} onPrefs={onPrefs} user={user} />}
          {tab === 'language' && <LanguageTab prefs={prefs} onPrefs={onPrefs} />}
          {tab === 'about' && <About whatsNewDot={whatsNewDot} onWhatsNew={onWhatsNew} onReplaySetup={onReplaySetup} onWiped={onWiped} onToast={onToast} />}
          {tab === 'notify' && <Notify prefs={prefs} onPrefs={onPrefs} rooms={rooms} onRoomMute={onRoomMute} onOpenRoomInfo={onOpenRoomInfo} onToast={onToast} />}
          {tab === 'org' && showOrg && <Org org={org} meId={user?.id} appAdmin={user.isAdmin === true} onOrgRefresh={onOrgRefresh} onToast={onToast}
            onNewSpace={user?.orgAdmin && onNewSpace ? () => guard(onNewSpace) : undefined} />}
          {tab === 'feedback' && user.isAdmin && <FeedbackAdmin onToast={onToast} />}
          {tab === 'reports' && user.moderationReports === true && <><h2>{t('settings.nav.reports')}</h2><p className="set-sub">{t('settings.reportsSub')}</p><ReportHistory api={window.room.api} /></>}
          {tab === 'blocked' && user.userBlocks === true && <><h2>{t('settings.nav.blocked')}</h2><p className="set-sub">{t('settings.blockedSub')}</p><BlockedUsers api={window.room.api} /></>}
          {tab === 'moderation' && user.isAdmin && user.moderationReports === true && <><h2>{t('settings.nav.moderation')}</h2><p className="set-sub">{t('settings.moderationSub')}</p><ReportHistory api={window.room.api} admin /></>}
          {tab === 'users' && showUsers && <Users me={user} org={org} pendingUsers={pendingUsers} orgPending={orgPending} onOrgPending={onOrgPending} onOrgRefresh={onOrgRefresh} onToast={onToast} onChanged={onUsersChanged} />}
          {/* 서버 상태(경고·마지막 DB 사본)와 감사 기록은 앱 관리자의 서버 탭에(주소는 보여 주지 않음). 설정 검색의 "서버 상태"가 이 탭으로 와요. */}
          {tab === 'server' && user.isAdmin && <ServerPage serverUrl={serverUrl} />}
        </div>
      </div>
      {leaveAsk && <Confirm title={t('account.askLeave')} confirmLabel={t('account.leave')} onClose={() => setLeaveAsk(null)}
        onConfirm={() => { const { go } = leaveAsk; setLeaveAsk(null); setAccountDirty(false); setAccountKey((n) => n + 1); go(); }} />}
    </FullPage>
  );
}
const INVITE_WORDS = /초대|invite/i; // hangul-ok: 검색어 맞추기(사람이 찾는 말, 화면에 보이지 않음)

// 메시지 보기 요청: 다른 구성원이 열쇠를 요청했는데 자동으로 건넬 수 없어 내 확인을 기다리는 것. 기다리는 요청이 있을 때만 보입니다.
// 여기서는 창을 열기만 하고, 건네주기·거절은 그 창(메인 프로세스가 띄움)에서 합니다.
function ReplacementRequests() {
  const { t } = useT();
  const [requests, setRequests] = useState([]);
  const [busyId, setBusyId] = useState('');
  const [problem, setProblem] = useState('');
  const load = useCallback(() => window.room.keyReplacementRequests?.().then(out => setRequests(out?.requests || []))
    .catch(() => setRequests([])), []);
  useEffect(() => {
    load();
    const interval = setInterval(load, 6000);
    return () => clearInterval(interval);
  }, [load]);
  if (!requests.length && !problem) return null;
  async function decide(requestId, approve) {
    setBusyId(requestId);
    setProblem('');
    try {
      if (approve) await window.room.keyReplacementApprove(requestId);
      else await window.room.keyReplacementReject(requestId);
      await load();
    } catch (error) { setProblem(error.message); }
    finally { setBusyId(''); }
  }
  return <>
    <h3>{t('settings.newDevice.title')}</h3>
    <div className="set-group">
      <p className="set-desc">{t('settings.newDevice.desc')}</p>
      {problem && <p className="error-text" role="alert">{problem}</p>}
      {requests.map(request => (
        <div className="user-row" key={request.requestId}>
          <div>{request.device || t('settings.newDevice.unknown')}</div>
          <BusyButton className="btn sm" disabled={!!busyId} busy={busyId === request.requestId} onClick={() => decide(request.requestId, true)}>{t('ui.approve')}</BusyButton>
          <BusyButton className="btn sm text" disabled={!!busyId} onClick={() => decide(request.requestId, false)}>{t('ui.reject')}</BusyButton>
        </div>
      ))}
    </div>
  </>;
}

function KeyAsks() {
  const { t } = useT();
  const [asks, setAsks] = useState([]);
  useEffect(() => {
    window.room.keyAsks?.().then((list) => setAsks(list || [])).catch(() => {});
    return window.room.onKeyAsks?.((list) => setAsks(list || []));
  }, []);
  if (!asks.length) return null;
  return (
    <>
      <h3>{t('settings.keyAsks.title')}</h3>
      {/* 무엇을 허락하는 요청인지 쉬운 한 줄(암호 용어 없이, 2026-12 글라스 개편 소유자 승인 제안) */}
      <p className="set-plain">{t('settings.keyAsks.plain')}</p>
      <div className="set-group">
        <p className="set-desc">{t('settings.keyAsks.desc')}</p>
        {asks.map((a) => (
          <div className="user-row" key={a.id}>
            <div>
              <div>{a.title}</div>
              {a.detail && <p className="set-desc">{a.detail}</p>}
            </div>
            <BusyButton className="btn sm" disabled={a.busy || ['seen', 'changed'].includes(a.reason)} title={['seen', 'changed'].includes(a.reason) ? t('settings.keyAsks.autoTitle') : a.busy ? t('settings.keyAsks.busyTitle') : undefined} onClick={() => window.room.keyAskOpen(a.id).catch(() => {})}>{['seen', 'changed'].includes(a.reason) ? t('settings.keyAsks.waiting') : a.open ? t('settings.keyAsks.view') : a.busy ? t('settings.keyAsks.other') : t('settings.keyAsks.review')}</BusyButton>
          </div>
        ))}
      </div>
    </>
  );
}

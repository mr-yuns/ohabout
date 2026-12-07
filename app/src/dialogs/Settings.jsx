import React, { useCallback, useEffect, useRef, useState } from 'react';
import SettingsConnections, { useSvcConnect } from './SettingsConnections.jsx';
import { Avatar, BusyButton, Confirm, Dot, ErrorLine, Field, FullPage, HelpTip, Icon, IconButton, LoadingText, Menu, MenuItem, Modal, RoomTile, Seg, Select, Toggle, radioKeys, radioTabs } from '../ui.jsx';
import { aiCheckLabel, dateText, num, whenText } from '../lib/format.js';
import { BOT_ALIAS, BOT_ALIAS_HELP, BOT_ALIAS_MAX, BOT_CHAIN_USAGE, BOT_MEMORY_ALL, ISOLATION_HELP, ISOLATION_LABEL, ISOLATION_MISSING, ISOLATION_TITLE, isolationBusy, isolationCheckTargets, isolationRows, isolationSummary, BOT_MEMORY_HELP, BOT_OTHERS, BOT_OTHERS_HELP, BOT_PLATFORM, BOT_PLATFORM_HELP, BOT_PLATFORM_NONE, BOT_USAGE, BOT_USAGE_HELP, aliasProblem, cleanAlias, defaultBotName, withJosa } from '../../core/botName.mjs';
import BotMemoryEditor from '../components/BotMemory.jsx';
import { ACCENT_OPTIONS, AccentPicker, THEME_MODE_OPTIONS, useTheme } from '../components/ThemePicker.jsx';
import { botOthersOf } from '../../core/settings.mjs';
import { openProfile } from '../lib/profileCard.js';
import { muteCandidates, mutedRooms } from '../../core/notifyRooms.mjs';
import { FLOW_START_TEXT } from '../../core/flowStart.mjs';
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
import ReportHistory from '../components/ReportHistory.jsx';
import { BlockedUsers } from '../components/UserBlocks.jsx';
import ServiceLinks from '../components/ServiceLinks.jsx';
import AiLoginButton from '../components/AiLogin.jsx';
import PullRefresh from '../components/PullRefresh.jsx';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import DefaultFolderField from './DefaultFolderField.jsx';
import { AiDefaultRows } from './AiDefaults.jsx';
import { hasOrg, isPublicDomain } from '../lib/org.js';
import AgentIcon from '../components/AgentIcon.jsx';
import { chatAgents, terminalAgents } from '../lib/agentCatalog.js';
import { externalLinkProps } from '../lib/externalLink.js';
import LeftoverWorkspaces from '../components/LeftoverWorkspaces.jsx';
import DeleteAccount from './AccountDelete.jsx';

const TONES = [0, 1, 2, 3, 4, 5]; // 아바타 색(styles.css 의 tone-0 … tone-5)

// 설정 › 계정 › 저장된 계정: 이 Mac 에 로그인해 둔 계정. 눌러서 바꾸고, 계정을 더할 수 있어요(로그인 화면의 저장된 계정과 같은 목록).
function SavedAccountsRow({ user, onSwitchAccount }) {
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
      <SetTitle title="저장된 계정" desc="이 Mac에 로그인해 둔 계정이에요. 눌러서 바로 바꿔요." />
      <div className="set-accts">
        {list.map((a) => (
          <div key={a.id} className={`set-acct${a.current ? ' cur' : ''}`}>
            {a.current ? <Avatar id={user.id} name={user.name} size="sm" /> : <span className="avatar sm tone-5" aria-hidden="true">{String(a.name || a.email)[0]}</span>}
            <span className="grow"><b>{a.email}</b><small>{[a.name && a.name !== a.email ? a.name : '', manyServers ? host(a.serverUrl) : '', a.unread > 0 ? `안 읽은 메시지 ${a.unread}` : ''].filter(Boolean).join(' · ')}</small></span>
            {a.current ? <span className="pill ok">지금 계정</span>
              : expired[a.id] ? <button type="button" className="btn sm" onClick={() => onSwitchAccount(a.id)}>다시 로그인</button>
              : <button type="button" className="btn sm" onClick={() => onSwitchAccount(a.id)}>바꾸기</button>}
          </div>
        ))}
        <button type="button" className="set-addline" onClick={() => onSwitchAccount(null)}><Icon.Plus size={14} />계정 더하기</button>
      </div>
    </div>
  );
}

// 설정 › 계정 › 로그인한 기기: 서버가 아는 이 계정의 로그인 기기(폰·Mac). 다른 기기는 로그아웃시킬 수 있어요.
function DevicesGroup({ onToast }) {
  const [list, setList] = useState(null);
  const [menu, setMenu] = useState(null);
  const [ask, setAsk] = useState(null);
  const [loadError, setLoadError] = useState('');
  const load = () => window.room.api('GET', '/api/me/devices').then((r) => { setList(r.devices); setLoadError(''); }).catch((e) => setLoadError(e.message || '기기 목록을 읽지 못했어요.'));
  useEffect(() => { load(); }, []);
  if (!list && !loadError) return null;
  if (loadError && !list) return (<><h3>로그인한 기기</h3><ErrorLine text={loadError} onRetry={() => { setLoadError(''); load(); }} /></>);
  if (!list.length) return null;
  const sub = (d) => `${d.client === 'mobile' ? '폰 앱' : 'Mac 앱'} · ${d.current ? '지금 사용 중' : `마지막 사용 ${whenText(d.lastSeen)}`}${d.push ? ' · 알림 등록' : ''}`;
  return (
    <>
      <h3>로그인한 기기{list.length > 0 && <span className="set-countchip">{list.length}</span>}</h3>
      <p className="set-row-desc set-gdesc">이 기기들에서 로그인돼 있어요. 잃어버린 기기는 로그아웃시켜 주세요.</p>
      <div className="set-rows" data-k="devices">
        {list.map((d) => (
          <div key={d.id} className="set-row set-dev">
            <span className="set-devic" aria-hidden="true">{d.client === 'mobile' ? <Icon.Phone size={18} /> : <Icon.Laptop size={18} />}</span>
            <div className="set-title-wrap"><div className="set-title"><b>{d.device || (d.client === 'mobile' ? '폰' : 'Mac')}</b>{d.current && <span className="me-tag">이 Mac</span>}</div><p className="set-row-desc">{sub(d)}</p></div>
            {!d.current && <button type="button" className="icon-btn" aria-label={`${d.device || '기기'} 메뉴`} aria-haspopup="menu" title="기기 메뉴" onClick={(e) => setMenu({ d, el: e.currentTarget })}><Icon.More size={16} /></button>}
          </div>
        ))}
      </div>
      {menu && (
        <Menu anchor={menu.el} align="right" width={220} onClose={() => setMenu(null)}>
          <MenuItem icon={<Icon.Edit size={15} />} onClick={() => { setMenu(null); onToast('기기 이름은 그 기기에서 바꿔요.'); }}>이름 바꾸기</MenuItem>
          <MenuItem danger icon={<Icon.Exit size={15} />} onClick={() => { const d = menu.d; setMenu(null); setAsk(d); }}>이 기기에서 로그아웃</MenuItem>
        </Menu>
      )}
      {ask && <Confirm title={`${ask.device || '이 기기'}에서 로그아웃할까요?\n그 기기에서 다시 로그인하려면\n새 기기 로그인 요청을 거쳐야 해요.`} confirmLabel="로그아웃" danger onClose={() => setAsk(null)}
        onConfirm={async () => { try { await window.room.api('DELETE', `/api/me/devices/${ask.id}`); onToast('그 기기의 로그인을 끝냈어요.'); await load(); } catch (e) { onToast(e.message, null, 'error'); } setAsk(null); }} />}
    </>
  );
}

// 설정 › 계정 › 구성원 목록: 나를 워크스페이스 구성원 목록·사람 검색·접속 중 목록에서 숨기기(PUT /api/me/directory-hidden, 서버가 features.selfHide 를 알릴 때만).
// 관리자가 숨긴 것은 여기서 알 수 없고 풀 수도 없어요(본인 표시만 바꿈).
function SelfHide({ user, onUser, onToast }) {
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
      onToast?.(v ? '구성원 목록에서 나를 숨겼어요.' : '구성원 목록에 내가 다시 보여요.');
    } catch (e) {
      setOn(!v);
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <h3>구성원 목록</h3>
      <div className="set-rows">
        <div className="set-row">
          <SetTitle title="구성원 목록에서 나 숨기기" desc="켜면 워크스페이스 구성원 목록, 사람 검색, 접속 중 목록에 내가 보이지 않아요. 이미 함께 있는 채널과 다이렉트 메시지는 그대로예요." />
          <Toggle checked={on} disabled={busy} onChange={change} label="구성원 목록에서 나 숨기기" />
        </div>
      </div>
      {error && <ErrorLine text={error} />}
    </>
  );
}

function Account({ user, onUser, onLogout, onToast, focusProfile, onDirty, onSwitchAccount }) {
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
      onToast('프로필을 저장했어요.');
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

  const toneTab = radioTabs([null, ...TONES].map((t) => tone === t));
  const [pwOpen, setPwOpen] = useState(false);
  const [again, setAgain] = useState('');
  const hasPhoto = photo ? true : photo === undefined && user.photoV > 0;
  const revert = () => { setName(user.name); setTitle(user.title || ''); setStatusText(user.statusText || ''); setTone(user.tone ?? null); setPhoto(undefined); setProfileError(''); };
  const closePw = () => { setPwOpen(false); setCur(''); setNext(''); setAgain(''); setError(''); };
  return (
    <>
      <h2>계정</h2>
      <p className="set-sub">다른 사람에게 보이는 내 이름·사진과 로그인 정보를 관리해요.</p>
      {/* 프로필 카드 하나: 위에 사진·이름, 가운데 칸, 아래에 저장(docs/design/screens/settings.md) */}
      <div className="set-rows set-prof" data-section="profile">
        <div className="set-prof-top">
          <div className="set-prof-pic">
            <Avatar id={user.id} name={name} tone={tone} photo={photo} size="xl" />
            <button type="button" className="set-pic-edit" aria-label="사진 선택" title="사진 선택" onClick={() => photoInput.current?.click()}><Icon.Camera size={14} /></button>
          </div>
          <div className="set-prof-id"><b>{name.trim() || '이름 없음'}</b><span>{title.trim() || '직함 없음'}</span>{statusText.trim() && <span className="set-prof-status">{statusText.trim()}</span>}</div>
          <input ref={photoInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { pickPhoto(e.target.files?.[0]); e.target.value = ''; }} />
          <div className="set-prof-pbtn">
            <button type="button" className="btn sm" onClick={() => photoInput.current?.click()}>사진 선택</button>
            {hasPhoto && <button type="button" className="btn text sm" onClick={() => setPhoto('')}>사진 삭제</button>}
          </div>
          {cropping && <PhotoCrop img={cropping} onClose={() => setCropping(null)} onApply={(area) => { setPhoto(cropPhoto(cropping, area)); setCropping(null); }} />}
        </div>
        <div className="set-prof-f">
          <div className="field-row">
            <Field label="이름" htmlFor="s-name"><input id="s-name" className="input" data-autofocus={focusProfile ? true : undefined} value={name} maxLength={30} aria-invalid={!name.trim()} onChange={(e) => setName(e.target.value)} />{!name.trim() && <small className="set-err">이름을 입력해 주세요.</small>}</Field>
            <Field label="직함" htmlFor="s-title"><input id="s-title" className="input" value={title} maxLength={30} placeholder="예: 백엔드 개발자" onChange={(e) => setTitle(e.target.value)} /></Field>
          </div>
          <Field label="이메일"><div className="set-value plain">{user.email}</div></Field>
          <Field label="상태 메시지" aside={<small className="set-count">{statusText.length}/60</small>} htmlFor="s-status"><input id="s-status" className="input" value={statusText} maxLength={60} placeholder="예: 회의 중 · 15시 이후 답해요" onChange={(e) => setStatusText(e.target.value)} /></Field>
          <Field label="프로필 사진과 색">
            {/* 라디오 묶음: Tab 은 고른 색에만 서고, 방향키·Home·End 로 고릅니다(ui.jsx 의 radioKeys). */}
            <span className="tone-picks" role="radiogroup" aria-label="아바타 색" onKeyDown={radioKeys}>
              <button type="button" role="radio" aria-checked={tone === null} tabIndex={toneTab(0)} className={`tone-pick auto${tone === null ? ' on' : ''}`} onClick={() => setTone(null)}>자동</button>
              {TONES.map((t) => <button key={t} type="button" role="radio" aria-checked={tone === t} aria-label={`색 ${t + 1}`} tabIndex={toneTab(t + 1)} className={`tone-pick tone-${t}${tone === t ? ' on' : ''}`} onClick={() => setTone(t)}>{tone === t && <Icon.Check size={13} />}</button>)}
            </span>
          </Field>
        </div>
        <div className="set-foot-bar">
          {profileError ? <span className="set-err" role="alert">{sentenceLines(profileError)}</span> : dirty ? <span className="set-dirty"><i />저장하지 않은 변경이 있어요</span> : null}
          <span className="grow" />
          {dirty && <button type="button" className="btn text" onClick={revert}>되돌리기</button>}
          <BusyButton className="btn primary" disabled={!dirty || !name.trim()} onClick={saveProfile}>저장</BusyButton>
        </div>
      </div>

      {user.features?.selfHide && <SelfHide user={user} onUser={onUser} onToast={onToast} />}

      <h3>로그인</h3>
      <div className="set-rows">
        <div className="set-row">
          <SetTitle title="비밀번호" desc="지금 비밀번호와 새 비밀번호를 적어 바꿔요." />
          <button type="button" className="btn sm" onClick={() => setPwOpen(true)}><Icon.Lock size={14} />비밀번호 바꾸기</button>
        </div>
        <SavedAccountsRow user={user} onSwitchAccount={(id) => (dirty ? setAskSwitch({ id }) : onSwitchAccount(id))} />
      </div>
      {askSwitch && <Confirm title={`저장하지 않은 변경이 있어요.\n${askSwitch.id ? '계정을 바꾸면' : '계정을 더하면'} 고친 내용이 사라져요.`} confirmLabel={askSwitch.id ? '바꾸기' : '계정 더하기'} onClose={() => setAskSwitch(null)} onConfirm={() => { const id = askSwitch.id; setAskSwitch(null); onSwitchAccount(id); }} />}
      <DevicesGroup onToast={onToast} />
      {pwOpen && (
        <Modal title="비밀번호 바꾸기" size="sm" onClose={closePw}
          foot={<><button type="button" className="btn" onClick={closePw}>취소</button>
            <BusyButton className="btn primary" disabled={!cur || next.length < pwMin || next !== again} onClick={async () => { if (await save({ currentPassword: cur, newPassword: next }, '비밀번호를 바꿨어요.')) closePw(); }}>바꾸기</BusyButton></>}>
          <Field label="지금 비밀번호" htmlFor="s-cur"><input id="s-cur" className="input" type="password" data-autofocus value={cur} onChange={(e) => setCur(e.target.value)} /></Field>
          <Field label="새 비밀번호" htmlFor="s-next"><input id="s-next" className="input" type="password" value={next} placeholder={`${pwMin}자 이상`} onChange={(e) => setNext(e.target.value)} /></Field>
          <Field label="새 비밀번호 확인" htmlFor="s-again"><input id="s-again" className="input" type="password" value={again} onChange={(e) => setAgain(e.target.value)} />{again && next !== again && <small className="set-err">두 칸이 달라요.</small>}</Field>
          {error && <div className="error-text" role="alert">{sentenceLines(error)}</div>}
        </Modal>
      )}

      <KeyAsks />
      <ReplacementRequests />

      <DeleteAccount />

      <div className="set-foot"><BusyButton className="btn text danger-text" onClick={onLogout}><Icon.Exit size={14} />로그아웃</BusyButton></div>
    </>
  );
}
// 정보: 앱 버전·릴리스 노트·서비스 링크와, 이 Mac 에 남은 내 자료 지우기(계정 탭에서 옮김 — 자주 쓰지 않는 것을 한곳에).
// 오픈소스 고지 창: 빌드 때 package-lock.json 에서 만든 목록(licenses/third-party.json)을 이름으로 검색하고, 줄을 누르면 사용권 전문이 펼쳐져요.
function LicensesDialog({ onClose }) {
  const [q, setQ] = useState('');
  const [data, setData] = useState(null); // null 읽는 중 · { error } · { items }
  useEffect(() => { window.room.openSourceList().then((d) => setData(d)).catch((e) => setData({ error: e.message || '오픈소스 고지 자료를 읽지 못했어요.' })); }, []);
  const items = data?.items || [];
  const list = items.filter((o) => !q.trim() || `${o.name} ${o.license}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Modal title="오픈소스 고지" size="md" desc={data?.items ? `ohabout은 아래 ${items.length}개 구성 요소를 써요. 각 사용권을 그대로 따라요.` : undefined} onClose={onClose}>
      <label className="set-find"><Icon.Search size={14} /><input autoFocus value={q} placeholder="이름 검색" aria-label="오픈소스 검색" onChange={(e) => setQ(e.target.value)} /></label>
      <div className="set-oss">
        {!data && <p className="hint" role="status"><LoadingText /></p>}
        {data?.error && <ErrorLine text={data.error} />}
        {list.map((o) => (
          <details key={`${o.name}@${o.version}`} className="set-ossrow">
            <summary><b>{o.name}</b>{o.version && <span>{o.version}</span>}<span className={`set-osstag${o.open ? '' : ' warn'}`}>{o.open ? o.license : '오픈소스 아님'}</span></summary>
            {!o.open && <p>이 구성 요소는 오픈소스 사용권이 아니라 제공한 회사의 사용 조건({o.license})을 따라요.</p>}
            {o.text ? <pre className="set-osstext">{o.text}</pre> : <p>사용권 전문은 이 구성 요소와 함께 받은 파일에 들어 있어요.</p>}
          </details>
        ))}
        {data?.items && !list.length && <p className="hint">검색 결과가 없어요.</p>}
      </div>
    </Modal>
  );
}

function About({ whatsNewDot = false, onWhatsNew, onWiped, onToast }) {
  const [appVersion, setAppVersion] = useState('');
  const [wiped, setWiped] = useState(false);
  const [error, setError] = useState('');
  const [upd, setUpd] = useState({ state: 'idle', version: null }); // idle · checking · latest · new
  const [oss, setOss] = useState(false);
  useEffect(() => { window.room.feedbackEnv?.().then((e) => setAppVersion(e?.appVersion || '')).catch(() => {}); }, []);
  useEffect(() => { window.room.updateInfo?.().then((i) => i?.version && setUpd({ state: 'new', version: i.version })).catch(() => {}); }, []);
  const check = async () => {
    setUpd({ state: 'checking', version: null });
    try {
      const i = await window.room.updateCheck();
      setUpd(i?.version ? { state: 'new', version: i.version } : { state: 'latest', version: null });
    } catch (e) { setUpd({ state: 'idle', version: null }); onToast?.(e.message || '새 버전을 확인하지 못했어요.', null, 'error'); }
  };
  const status = upd.state === 'checking' ? <span className="set-updpill"><i className="spin sm" aria-hidden="true" />확인하는 중</span>
    : upd.state === 'latest' ? <span className="set-updpill ok">최신이에요</span>
    : upd.state === 'new' ? <span className="set-updpill acc">새 버전 {upd.version}</span> : null;
  return (
    <>
      <h2>앱 정보</h2>
      <p className="set-sub">{onWhatsNew ? '앱 버전과 새 소식, 이 Mac에 남은 자료를 확인해요.' : '앱 버전과 이 Mac에 남은 자료를 확인해요.'}</p>
      <h3>버전</h3>
      <div className="set-group set-card">
        <div className="set-hero">
          <span className="set-appic" aria-hidden="true">o</span>
          <div className="set-hero-text"><b className="set-app-version">ohabout {appVersion || ''}</b>{status}</div>
          <span className="set-ctl">
            {onWhatsNew && <button type="button" className="btn sm" onClick={onWhatsNew}>{whatsNewDot && <Dot tone="accent" />}릴리스 노트</button>}
            {upd.state === 'new'
              ? <BusyButton className="btn sm primary" onClick={() => window.room.installUpdate(true).catch((e) => onToast?.(e.message, null, 'error'))}><Icon.Download size={14} />업데이트</BusyButton>
              : <button type="button" className="btn sm" disabled={upd.state === 'checking'} onClick={check}>업데이트 확인</button>}
          </span>
        </div>
        <ServiceLinks />
      </div>
      <div className="set-rows">
        <div className="set-row">
          <SetTitle title="오픈소스 고지" desc="ohabout이 쓰는 오픈소스와 그 사용권이에요." />
          <button type="button" className="btn sm" onClick={() => setOss(true)}>보기</button>
        </div>
        <div className="set-row">
          <SetTitle title="기록 폴더" desc="문제를 알릴 때 이 폴더의 기록을 함께 보내면 빨리 찾아요." />
          <BusyButton className="btn sm" onClick={() => window.room.openLogs().catch((e) => onToast?.(e.message, null, 'error'))}><Icon.Folder size={14} />Finder에서 열기</BusyButton>
        </div>
      </div>
      {oss && <LicensesDialog onClose={() => setOss(false)} />}
      <h3>이 Mac에 남은 내 자료</h3>
      <div className="set-rows">
        <div className="set-row set-wipe">
          <div className="set-title-wrap">
            <div className="set-title"><b>이 Mac에서 내 자료 삭제</b></div>
            <p className="set-row-desc">로그아웃해도 이 Mac에 남는 메시지 사본과 작업 공간 기록을 지워요. 지운 자료는 되살릴 수 없어요.</p>
            {wiped && <p className="hint ok" role="status"><Icon.Check size={13} /> 이 Mac의 내 자료를 삭제했어요.</p>}
            {error && <div className="error-text" role="alert">{sentenceLines(error)}</div>}
          </div>
          <BusyButton className="btn sm set-danger-btn" onClick={async () => { setWiped(false); setError(''); try { const r = await window.room.wipeLocal(); if (r?.wiped) { setWiped(true); onWiped?.(); } } catch (e) { setError(e.message); } }}><Icon.Trash size={14} />이 Mac에서 내 자료 삭제</BusyButton>
        </div>
      </div>
    </>
  );
}
// AI 하나의 카드: 이름·상태, 못 쓸 때만 해결 방법 한 줄, 쓸 수 있으면 "연결된 도구" 줄(누르면 펼침).
// Claude·Codex 가 각자 설정에 연결해 둔 플러그인·MCP 서버를 보여 줍니다.
function AiCard({ name, status, tools, ai, onChecked, children = null, bare = false }) {
  const s = status;
  const [loginError, setLoginError] = useState('');
  const [open, setOpen] = useState(false);
  const plugins = tools?.plugins || [];
  const servers = tools?.mcpServers || [];
  const count = plugins.length + servers.length;
  const parts = [`플러그인 ${plugins.length}`, `MCP 서버 ${servers.length}`].join(' · ');
  const canOpen = count > 0;
  return (
    <div className={`ai-card${bare ? ' bare' : ''}`}>
      {!bare && <div className="ai-card-head"><b>{name}</b><span className="seg-status"><Dot tone={s.tone} />{s.text}</span></div>}
      {s.help && <p className="hint">{sentenceLines(s.help)}</p>}
      {children}
      {s.login && ai && <div className="ai-card-login"><AiLoginButton ai={ai} label="이 Mac에서 연결" onChecked={onChecked} onError={setLoginError} /></div>}
      {loginError && <p className="error-text" role="alert">{loginError}</p>}
      {/* 주황(로그인이 필요하거나 알 수 없음)이면 연결된 것처럼 보이지 않게 도구 줄을 감춥니다. */}
      {s.ok && s.tone === 'ok' && !s.pending && (!tools ? <p className="ai-card-tools-row hint">연결된 도구를 확인하고 있어요</p> : (
        <>
          <button className="memo-toggle ai-card-tools-row" onClick={() => setOpen(!open)} aria-expanded={open} disabled={!canOpen}>
            {canOpen && <Icon.Chevron open={open} size={12} />}{count ? `연결된 도구 ${count}개 (${parts})` : '연결된 도구가 없어요'}
          </button>
          {open && (
            <div className="ai-card-tools">
              {plugins.length > 0 && <><div className="mini-label">플러그인</div><div className="tag-list">{plugins.map((p) => <span key={p} className="tag">{p}</span>)}</div></>}
              {servers.length > 0 && <><div className="mini-label">MCP 서버</div><div className="tag-list">{servers.map((m, i) => <span key={`${m.name}-${i}`} className="tag" title={[m.scope, m.status].filter(Boolean).join(' · ')}>{m.name}</span>)}</div></>}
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
      if (!done.length) setProblem(`이 Mac에서 ${agent.label} 로그인을 찾지 못했어요. ${agent.label}를 설치하고 로그인한 뒤 다시 눌러 주세요.`);
      onReload();
    } catch (e) { setProblem(e.message); }
  }
  return (
    <div className={`agent-row${open ? ' open' : ''}`}>
      <div className="agent-row-main">
        <AgentIcon icon={agent.icon} label={agent.label} tile size={18} />
        <div className="agent-row-text">
          <span className="agent-row-name">{agent.label}{isDefault && <span className="me-tag">기본</span>}</span>
          <span className="agent-row-sub"><code>{agent.cmd}</code> · {agent.maker}</span>
        </div>
        <StatusPill status={info ? status : { text: '확인하는 중', tone: 'idle', checking: true }} />
        {!connected && info && <BusyButton className="btn sm" onClick={connect}>연결</BusyButton>}
        {expandable && connected && status.login && <AiLoginButton ai={agent.id} label="로그인" onChecked={onReload} onError={setProblem} />}
        {/* 펼침 화살표가 없는 줄(ACP·터미널 플랫폼 등)도 같은 너비를 비워 둬 상태 알약이 줄마다 같은 자리에 섭니다 */}
        {expandable && ready ? <button type="button" className="icon-btn agent-row-expand" aria-expanded={open} aria-label={`${agent.label} 설정 ${open ? '접기' : '펼치기'}`} onClick={() => setOpen(!open)}><Icon.Chevron open={open} size={14} /></button> : <span className="agent-row-expand-gap" aria-hidden="true" />}
        <button type="button" className="icon-btn" aria-label={`${agent.label} 메뉴`} aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => setMenu(e.currentTarget)}><Icon.More size={16} /></button>
      </div>
      {problem && <p className="error-text agent-row-note" role="alert">{sentenceLines(problem)}</p>}
      {!problem && status.help && connected && !ready && <p className="hint agent-row-note">{sentenceLines(status.help)}</p>}
      {expandable && ready && open && (
        <div className="agent-row-detail">
          <AiDefaultRows ai={agent.id} tick={tick} />
          {native ? <AiCard bare name={agent.label} ai={agent.id} onChecked={onReload} status={status} tools={tools} />
            : <p className="hint agent-row-note">연결된 도구(플러그인·MCP) 목록은 이 에이전트가 ohabout에 알려 주지 않아요. {agent.label} 설정을 그대로 써요.</p>}
        </div>
      )}
      {menu && (
        <Menu anchor={menu} align="right" onClose={() => setMenu(null)} width={220}>
          {expandable && <MenuItem icon={<Icon.Star size={15} />} disabled={!ready || isDefault} onClick={() => { setMenu(null); onSetDefault(agent.id); }}>{isDefault ? '기본 플랫폼이에요' : '기본 플랫폼으로 정하기'}</MenuItem>}
          {/* ACP 에이전트는 로그인 여부를 미리 알 수 없어(쓸 때 그 CLI 가 알려 줌) [로그인]을 메뉴에 늘 둬요. 터미널에서 로그인하고 돌아오면 다시 확인해요. */}
          {agent.connect === 'acp' && connected && <MenuItem icon={<Icon.Lock size={15} />} onClick={() => { setMenu(null); setProblem(''); window.room.aiLogin(agent.id).then(() => window.addEventListener('focus', () => onReload(), { once: true })).catch((e) => setProblem(e.message || '터미널을 열지 못했어요. 잠시 뒤 다시 시도해 주세요.')); }}>로그인</MenuItem>}
          <MenuItem icon={<Icon.Out size={15} />} onClick={() => { setMenu(null); openHome(); }}>설치·사용 안내 열기</MenuItem>
          {connected && <>
            <div className="menu-sep" role="separator" />
            <MenuItem danger icon={<Icon.Exit size={15} />} onClick={async () => { setMenu(null); await window.room.disconnectLocalAgent(agent.id); onReload(); }}>연결 해제</MenuItem>
          </>}
        </Menu>
      )}
    </div>
  );
}

// 에이전트 묶음: 설치된 것을 위로, 아직 없는 것은 아래로 모아 접어 둡니다(Orca 의 에이전트 목록처럼 이름순이 아니라 쓸 수 있는 것 먼저).
function AgentGroup({ title, hint, action = null, agents, check, defaultChoice, tools, tick, onReload, onSetDefault, collapsed = false, search = false }) {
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
              다른 에이전트 {rest.length}개 보기
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Ai({ prefs, onPrefs, onToast, shown = true }) {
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
  // 에이전트를 연결하거나 끊으면(다른 창에서 포함) 다시 읽습니다.
  useEffect(() => window.room.onAiChanged?.(() => load(false)), []);
  // 기본 AI 는 채널의 내 AI 로도 쓰여(새 방·초대받은 방) 대화로 쓰는 에이전트(Claude·Codex·ACP) 가운데 연결한 것에서 고릅니다.
  // 처음 확인이 오기 전(check 가 null)에는 저장된 기본 AI 를 그대로 보이고 칸을 잠가요("사용 안 함"으로 잠깐 바뀌어 보이지 않게).
  const defaultChoice = prefs.defaultAi || null;
  const aiChoices = [
    ...chatAgents().filter((a) => (check ? check[a.id]?.connected : a.id === defaultChoice)).map((a) => ({ value: a.id, label: a.label })),
    { value: 'none', label: '사용 안 함' },
  ];
  // 숨겨 둔 탭으로 돌아올 때마다 AI 상태를 다시 읽습니다(다른 탭에 있는 동안 설치·로그인이 바뀌었을 수 있음).
  useEffect(() => { if (shown) load(false); }, [shown]);
  // 기본 플랫폼은 봇의 기본 플랫폼과 같은 값이에요(docs/features.md "봇"): 서버(bot.platform)에도 두어 내 다른 Mac·폰과 같고,
  // 고정하지 않은 대화의 봇 플랫폼도 함께 바뀌어요. 옛 서버(features.botPlatform 없음)면 이 Mac 에만 둬요.
  const setDefault = (id) => {
    onPrefs({ defaultAi: id });
    window.room.api('PUT', '/api/me/bot', { platform: id === 'none' ? 'none' : id }).catch(() => {});
  };
  const agMatch = (a) => !agq.trim() || `${a.label} ${a.id} ${a.cmd || ''} ${a.maker || ''}`.toLowerCase().includes(agq.trim().toLowerCase());
  const connectAll = async () => {
    try {
      const { connected } = await window.room.connectLocalAgents('all');
      if (!connected.length) onToast?.('이 Mac에서 연결할 수 있는 로그인 계정을 찾지 못했어요.');
    } finally { load(true); }
  };
  return (
    <>
      <h2 className="set-head">에이전트 연결<IconButton className="set-head-action" label="다시 확인" title="다시 확인" busy={checking === 'manual'} busyLabel="확인하는 중" onClick={() => load(true)}><Icon.Refresh size={16} /></IconButton></h2>
      <p className="set-sub">새 채널과 다이렉트 메시지에서 봇이 쓸 기본 플랫폼과, 이 Mac 로그인으로 연결한 에이전트를 관리해요.</p>
      {/* 1. 기본값: 가장 자주 바꾸는 것이라 맨 위 */}
      <div className="set-group agent-group">
        <div className="agent-group-title">기본값</div>
        <div className="set-rows">
          <div className="set-row">
            <SetTitle title="기본 플랫폼" desc="새 채널의 봇과 새 작업이 이 플랫폼으로 시작해요." />
            {/* 고를 것이 늘어도 한 줄에 맞게 드롭다운으로 둡니다. */}
            <Select size="sm" className="set-select" aria-label="기본 플랫폼" disabled={!check} value={aiChoices.some((row) => row.value === defaultChoice) ? defaultChoice : 'none'} onChange={setDefault} options={aiChoices.map((row) => ({ value: row.value, label: row.label, disabled: row.disabled }))} />
          </div>
          <div className="set-row default-folder-row">
            <SetTitle title="기본 작업 폴더" desc="새 작업이 이 폴더에서 시작해요. 폴더 경로는 저장할 뿐 공유하지 않아요." />
            <DefaultFolderField compact value={prefs.defaultFolder || ''} onChange={async (folder) => (await onPrefs({ defaultFolder: folder })) ? true : false} />
          </div>
        </div>
      </div>
      <div className="set-agfind"><label className="set-find"><Icon.Search size={14} /><input value={agq} placeholder="에이전트 검색 · 이름, 명령, 만든 곳" aria-label="에이전트 검색" onChange={(e) => setAgq(e.target.value)} /></label><span className="hint">목록에 없는 플랫폼도 ACP로 연결돼요.</span></div>
      {/* 2. 대화로 쓰는 에이전트: Claude·Codex 와 ACP 로 붙는 CLI(Orca 의 목록). 설치·로그인한 것만 연결돼요. */}
      <AgentGroup title="대화형으로 사용하는 에이전트" hint="이 Mac에 로그인한 계정을 그대로 사용해요" action={<BusyButton className="btn sm text agent-group-action" onClick={connectAll}>모두 연결</BusyButton>}
        agents={chatAgents().filter(agMatch)} search={!!agq.trim()} check={check} defaultChoice={defaultChoice} tools={tools} tick={modelsTick} onReload={() => load(true)} onSetDefault={setDefault} />
      {/* 3. 터미널로 여는 에이전트: ACP 를 내지 않는 CLI. 새 대화에서 고르면 그 폴더의 터미널 탭으로 열려요. */}
      <AgentGroup title="터미널로 여는 에이전트" hint="새 작업에서 선택하면 터미널 탭으로 열려요" collapsed
        agents={terminalAgents().filter(agMatch)} search={!!agq.trim()} check={check} defaultChoice={defaultChoice} tools={tools} tick={modelsTick} onReload={() => load(true)} onSetDefault={setDefault} />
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
  const max = Math.max(1, ...items.map((x) => x.n || 0));
  return <ul className="set-bars">{items.map((x) => <li key={x.key}><span className="set-bn">{x.name}</span><span className="set-bar"><i style={{ width: `${((x.n || 0) / max) * 100}%` }} /></span><span className="set-bv">{num(x.n || 0)}회</span></li>)}</ul>;
}

function BotSettings({ user, prefs, onPrefs, onToast }) {
  const supported = user?.features?.personalBot === true; // 옛 서버는 별칭·사용 기록 경로가 없어요(설정의 기본값 스위치만 보임)
  const [bot, setBot] = useState(null); // { alias, defaultName, name }
  const [alias, setAlias] = useState('');
  const [aliasError, setAliasError] = useState('');
  const [saving, setSaving] = useState(false);
  const [range, setRange] = useState(30); // 사용 기록 기간(7·30일)
  const [usage, setUsage] = useState(null); // null 불러오는 중 · { error } · 서버 묶음
  const load = useCallback(async () => {
    if (!supported) return;
    try {
      const [b, u] = await Promise.all([window.room.api('GET', '/api/me/bot'), window.room.api('GET', '/api/me/bot/usage')]);
      setBot(b.bot);
      setAlias(b.bot.alias || '');
      setUsage(u);
    } catch (e) {
      setUsage({ error: e.message || '사용 기록을 불러오지 못했어요. 다시 시도해 주세요.' });
    }
  }, [supported]);
  useEffect(() => { void load(); }, [load]);
  const saveAlias = async () => {
    const next = cleanAlias(alias);
    const problem = aliasProblem(next);
    if (problem) { setAliasError(problem); return; }
    if (next === (bot?.alias || '')) return;
    setSaving(true);
    setAliasError('');
    try {
      const r = await window.room.api('PUT', '/api/me/bot', { alias: next });
      setBot(r.bot);
      setAlias(r.bot.alias || '');
      onToast?.(r.bot.alias ? `봇 이름을 ${withJosa(r.bot.alias, '으로로')} 정했어요.` : `봇 이름을 기본 이름(${r.bot.defaultName})으로 되돌렸어요.`);
    } catch (e) {
      setAliasError(e.message || '별칭을 저장하지 못했어요. 다시 시도해 주세요.');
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
  const defaultName = bot?.defaultName || defaultBotName(user?.name);
  const people = usage?.people || [];
  const rooms = usage?.rooms || [];
  // 봇 기본 플랫폼(3.5): 이 Mac 에서 연결한 대화용 에이전트 가운데서 골라요. 바꾸면 고정하지 않은 대화도 따라 바뀌어요.
  const platformOn = user?.features?.botPlatform === true;
  const [check, setCheck] = useState(null);
  const [platformBusy, setPlatformBusy] = useState(false);
  useEffect(() => { if (platformOn) window.room.checkAi(false).then(setCheck).catch(() => setCheck({})); }, [platformOn]);
  const platform = bot?.platform ?? prefs.bot?.platform ?? '';
  const platformChoices = [
    ...chatAgents().filter((a) => check?.[a.id]?.connected || a.id === platform).map((a) => ({ value: a.id, label: a.label })),
    { value: 'none', label: BOT_PLATFORM_NONE },
    ...(platform ? [] : [{ value: '', label: '아직 고르지 않음', disabled: true }]),
  ];
  const setPlatform = async (next) => {
    setPlatformBusy(true);
    try {
      const r = await window.room.api('PUT', '/api/me/bot', { platform: next });
      setBot(r.bot);
      if (next !== 'none') onPrefs({ defaultAi: next }); // 이 Mac 의 새 대화·에이전트 화면 기본값도 같게
      const name = chatAgents().find((a) => a.id === next)?.label || BOT_PLATFORM_NONE;
      if (next === 'none') onToast?.(`기본 플랫폼을 ‘${BOT_PLATFORM_NONE}’으로 바꿨어요. 새 채널·다이렉트 메시지에서는 봇이 쉬어요.${r.rooms ? ` 고정하지 않은 채널·다이렉트 메시지 ${num(r.rooms)}개도 바뀌었어요.` : ''}`);
      else onToast?.(r.rooms ? `기본 플랫폼을 ${withJosa(name, '으로로')} 바꿨어요. 고정하지 않은 채널·다이렉트 메시지 ${num(r.rooms)}개도 바뀌었어요.` : `기본 플랫폼을 ${withJosa(name, '으로로')} 바꿨어요.`);
    } catch (e) {
      onToast?.(e.message || '기본 플랫폼을 바꾸지 못했어요. 다시 시도해 주세요.', null, 'error');
    } finally {
      setPlatformBusy(false);
    }
  };
  // 방 기억이 있는 대화(서버의 목록, 내용 없이). 누르면 그 대화의 기억을 펼쳐 보고 고쳐요.
  const memoryOn = user?.features?.sealed === true;
  const [memRooms, setMemRooms] = useState(null);
  const [memOpen, setMemOpen] = useState(0);
  useEffect(() => { if (memoryOn) window.room.botMemoryRooms().then(setMemRooms).catch(() => setMemRooms({ error: true })); }, [memoryOn]);
  return (
    <>
      <h2>봇</h2>
      <p className="set-sub">채널과 다이렉트 메시지에서 @로 부르는 내 봇이에요. 내 Mac에서 답하고, 사용량은 내 몫이에요.</p>
      <h3>이름</h3>
      <div className="set-rows">
        <div className="set-row bot-alias-row">
          <SetTitle title={BOT_ALIAS} desc={supported ? `${BOT_ALIAS_HELP} 기본 이름은 ‘${defaultName}’이에요.` : '이 서버는 아직 봇 별칭을 지원하지 않아요. 서버를 업데이트하면 정할 수 있어요.'} />
          {supported && (
            <span className="bot-alias-edit">
              <input className="input" value={alias} maxLength={BOT_ALIAS_MAX + 10} placeholder={defaultName} aria-label={BOT_ALIAS} aria-invalid={!!aliasError || undefined}
                disabled={!bot || saving} onChange={(e) => { setAlias(e.target.value); setAliasError(''); }}
                onKeyDown={(e) => { if (e.nativeEvent.isComposing || e.keyCode === 229) return; if (e.key === 'Enter') { e.preventDefault(); void saveAlias(); } }} />
              <BusyButton className="btn sm" busy={saving} busyText="저장하는 중" disabled={!bot || cleanAlias(alias) === (bot?.alias || '')} onClick={saveAlias}>저장</BusyButton>
            </span>
          )}
        </div>
        {aliasError ? <ErrorLine text={aliasError} /> : supported && <small className="set-aliaspv"><Avatar ai size="sm" />채널에서는 <b className="set-accent-name">@{bot?.alias || defaultName}</b>(으)로 보여요</small>}
      </div>
      {platformOn && (
        <>
          <h3>플랫폼</h3>
          <div className="set-rows">
            <div className="set-row">
              <SetTitle title={BOT_PLATFORM} desc={`${BOT_PLATFORM_HELP} 채널과 다이렉트 메시지마다 정보 칸에서 고정할 수 있어요.`} />
              <Select size="sm" className="set-select" aria-label={BOT_PLATFORM} disabled={!check || !bot || platformBusy} value={platform} onChange={setPlatform} options={platformChoices} />
            </div>
          </div>
        </>
      )}
      <h3>다른 사람의 호출</h3>
      <div className="set-rows">
        <div className="set-row">
          <SetTitle title={BOT_OTHERS} desc={`${BOT_OTHERS_HELP} 채널과 다이렉트 메시지마다 정보 칸에서 따로 정할 수 있어요.`} />
          <Toggle checked={others} onChange={setOthers} label={BOT_OTHERS} />
        </div>
        <div className="set-row">
          <SetTitle title="봇끼리 서로 부르기" desc="새 채널에서 봇이 다른 구성원의 봇을 불러 의견을 주고받을 수 있게 해요. 채널마다 채널 정보에서 바꿀 수 있어요. 이어 부르기는 3번까지 바로 되고, 그 뒤에는 사람이 [이어 하기]를 눌러야 해요." />
          <Toggle checked={chainOn} disabled={!others} onChange={setChain} label="봇끼리 서로 부르기" />
        </div>
      </div>
      {supported && (
        <>
          <h3>{BOT_USAGE}{usage && !usage.error && <span className="set-h3-right"><Seg aria-label="기간" value={String(range)} onChange={(v) => setRange(Number(v))} options={[{ value: '7', label: '지난 7일' }, { value: '30', label: '30일' }]} /></span>}</h3>
          <p className="set-row-desc bot-usage-sub">{BOT_USAGE_HELP}</p>
          {!usage ? <p className="hint" role="status"><LoadingText text="사용 기록을 불러오는 중" /></p>
            : usage.error ? <div className="set-rows"><div className="set-row"><span className="hint warn">{usage.error}</span><button type="button" className="btn sm" onClick={() => { setUsage(null); void load(); }}>다시 시도</button></div></div>
              : (!usage.days30 && !usage.referee?.n30 && !usage.chain?.n30) ? <div className="set-rows"><div className="set-row"><span className="hint">지난 30일 동안 다른 사람이 내 봇을 부르지 않았어요.</span></div></div>
              : (
                <>
                  <div className="set-stats">
                    {[['다른 사람이 부른 횟수', usage.days7, usage.days30], ['게임 심판 판정', usage.referee?.n7 || 0, usage.referee?.n30 || 0], [BOT_CHAIN_USAGE, usage.chain?.n7 || 0, usage.chain?.n30 || 0]].map(([t, n7, n30]) => (
                      <div key={t}><small>{t}</small><b>{num(range === 7 ? n7 : n30)}<em>회</em></b><span>지난 7일 {num(n7)}회 · 30일 {num(n30)}회</span></div>
                    ))}
                  </div>
                  {(people.length > 0 || rooms.length > 0) && (
                    <div className="set-usage">
                      <div><h6>부른 사람</h6><UsageBars items={people.map((p) => ({ key: p.userId, name: p.name || '알 수 없음', n: range === 7 ? p.n7 : p.n30 }))} /></div>
                      <div><h6>채널</h6><UsageBars items={rooms.map((r) => ({ key: r.roomId, name: r.title == null ? `나간 ${roomWord(r)}` : r.dm ? '다이렉트 메시지' : r.title, n: range === 7 ? r.n7 : r.n30 }))} /></div>
                    </div>
                  )}
                </>
              )}
        </>
      )}
      <IsolationTable onToast={onToast} />
      {memoryOn && (
        <>
          <h3>{BOT_MEMORY_ALL}</h3>
          <p className="set-row-desc bot-usage-sub">{BOT_MEMORY_HELP}</p>
          {!memRooms ? <p className="hint" role="status"><LoadingText text={`${BOT_MEMORY_ALL}을 불러오는 중`} /></p>
            : memRooms.error ? <div className="set-rows"><div className="set-row"><span className="hint warn">{BOT_MEMORY_ALL} 목록을 불러오지 못했어요.</span><BusyButton className="btn sm" onClick={async () => { setMemRooms(null); await window.room.botMemoryRooms().then(setMemRooms).catch(() => setMemRooms({ error: true })); }}>다시 시도</BusyButton></div></div>
              : !memRooms.length ? <div className="set-rows"><div className="set-row"><span className="hint">아직 {BOT_MEMORY_ALL}이 없어요. 채널이나 다이렉트 메시지에서 내 봇을 부르면 봇이 정한 것을 기억해요.</span></div></div>
                : (
                  <div className="set-rows bot-memory-rooms">
                    {memRooms.map((r) => (
                      <div key={r.roomId} className="set-row bot-memory-room">
                        <button type="button" className="set-row-btn" aria-expanded={memOpen === r.roomId} onClick={() => setMemOpen(memOpen === r.roomId ? 0 : r.roomId)}>
                          <Icon.Chevron size={14} open={memOpen === r.roomId} /><span className="grow">{r.title || unnamed(r.dm)}</span><span className="hint">{whenText(r.updatedAt)}</span>
                        </button>
                        {memOpen === r.roomId && <BotMemoryEditor roomId={r.roomId} room={r.dm} onToast={onToast} />}
                      </div>
                    ))}
                  </div>
                )}
        </>
      )}
    </>
  );
}

// 안전 실행 상태 표(설정 › 봇 › 안전 실행 상태, docs/ACP.md "안전 실행"): 대화 플랫폼마다 이 Mac 에서 안전 실행을 확인했는지.
// [안전 실행 확인]은 그 플랫폼을 실제로 격리해 돌려 봐요(홈의 가짜 비밀 읽기·셸 실행 거절, 정상 답 받기). 플랫폼 판이 바뀌면 "다시 확인 필요"가 돼요.
// 묻기 칸(ACP 줄만): 안전 실행을 확인한 에이전트가 AI에게 묻기에 사용할 수 있는지(도구를 묻지 않고 쓰는지 본 결과)와 Mac 이 준 까닭
const askLine = (r) => (r.ask === 'ok' ? 'AI에게 묻기에 사용할 수 있어요'
  : r.ask === 'blocked' ? (r.askWhy || '묻지 않고 도구를 써서 AI에게 묻기에는 사용하지 않아요')
    : r.ask === 'check' && r.state === 'ok' ? (r.askWhy || 'AI에게 묻기를 사용하려면 다시 확인해 주세요') : '');
function IsolationTable({ onToast }) {
  const [state, setState] = useState(null); // { supported, rows } | { error }
  const [unblock, setUnblock] = useState(null); // 막힘 풀기 확인 중인 줄
  const load = useCallback(() => window.room.isolationList().then(setState).catch((e) => setState({ error: e.message || '안전 실행 상태를 불러오지 못했어요.' })), []);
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
      if (!quiet) onToast?.(ok ? `${row.name} 안전 실행을 확인했어요.${askLine(r) ? ` ${askLine(r)}.` : ''}` : `${row.name} 안전 실행 확인에 실패했어요${r?.why ? `: ${r.why}` : '.'}`, null, ok ? 'info' : 'error');
    } catch (e) {
      why = e.message || '안전 실행을 확인하지 못했어요.';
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
    onToast?.(isolationSummary(results), null, results.every((r) => r.ok) ? 'info' : 'error');
  };
  // 다른 확인이 돌고 있으면 [모두 확인]·줄 단추를 막아 서로 다른 플랫폼 확인이 동시에 돌지 않게 해요(메인은 같은 플랫폼만 하나로 묶음).
  const busy = !!all || isolationBusy(state?.rows);
  const hasTargets = !!state?.rows && state.supported !== false && isolationCheckTargets(state.rows).length > 0;
  const canAll = hasTargets && !busy;
  const release = async (row) => {
    try {
      await window.room.isolationUnblock(row.id);
      onToast?.(`${row.name}의 막힘을 풀었어요. AI에게 묻기에 쓰려면 [다시 확인]을 눌러 주세요.`, null, 'info');
    } catch (e) { onToast?.(e.message || '막힘을 풀지 못했어요.', null, 'error'); }
    await load();
  };
  return (
    <>
      <h3>{ISOLATION_TITLE}{(hasTargets || all) && <span className="set-h3-right"><BusyButton className="btn sm text" busy={!!all} busyText={all ? `확인하는 중 ${all.done}/${all.total}` : ''} disabled={!canAll && !all} onClick={checkAll}>모두 확인</BusyButton></span>}</h3>
      <p className="set-row-desc bot-usage-sub">{ISOLATION_HELP}</p>
      {!state ? <p className="hint" role="status"><LoadingText text="안전 실행 상태를 불러오는 중" /></p>
        : state.error ? <div className="set-rows"><div className="set-row"><span className="hint warn">{state.error}</span><BusyButton className="btn sm" onClick={load}>다시 시도</BusyButton></div></div>
          : (
            <div className="set-rows isolation-table">
              {state.supported === false && <div className="set-row"><span className="hint warn">이 Mac에서는 안전 실행을 할 수 없어요. 다른 사람의 호출은 모두 실행 전에 확인을 받아요.</span></div>}
              {isolationRows(state.rows).map((r) => (
                <div key={r.id} className={`set-row isolation-row ${r.state}`}>
                  <SetTitle title={r.name} desc={r.state === 'failed' ? r.why : r.state === 'missing' ? ISOLATION_MISSING : [r.version ? `${r.version}${r.at ? ` · ${whenText(r.at)} 확인` : ''}` : '', askLine(r)].filter(Boolean).join(' · ') || undefined} />
                  <span className={`isolation-state ${r.state}`} role="status">{ISOLATION_LABEL[r.state] || ISOLATION_LABEL.unknown}</span>
                  {r.liveBlocked && <button type="button" className="btn sm" onClick={() => setUnblock(r)}>막힘 풀기</button>}
                  <BusyButton className="btn sm" disabled={r.state === 'checking' || state.supported === false || busy} onClick={() => check(r)}>{r.state === 'ok' ? '다시 확인' : '안전 실행 확인'}</BusyButton>
                </div>
              ))}
            </div>
          )}
      {unblock && <Confirm title={`${unblock.name}의 막힘을 풀까요?\n도구를 쓰려 해서 묻기를 막아 뒀어요.\n풀어도 숨은 지시로 다시 부를 수 있어요.\n인터넷 사용은 직접 끌 수 없어요.`} confirmLabel="막힘 풀기" danger onClose={() => setUnblock(null)} onConfirm={async () => { const row = unblock; setUnblock(null); await release(row); }} />}
    </>
  );
}

// 작업 공간과 봇이 하는 일의 설정: 올리기 전 확인, 질문 조사 방식, 조사 한도. (설정 › 작업 공간)
// 설정 줄의 제목. help 는 이름만으로 드러나지 않는 줄에만 넘깁니다(제목 옆 ? 말풍선, ui.jsx 의 HelpTip).
// desc: 이름 아래 늘 보이는 한 줄 설명(켜고 끄면 무엇이 달라지는지). 긴 설명만 help(? 말풍선)에 둡니다(점검: 설명이 ? 에만 있어 차이를 알기 어려웠음).
function SetTitle({ title, help, desc }) {
  const head = <div className="set-title"><b>{title}</b>{help && <HelpTip label={title} text={help} />}</div>;
  return desc ? <div className="set-title-wrap">{head}<p className="set-row-desc">{desc}</p></div> : head;
}

function AiRules({ prefs, onPrefs }) {
  const limits = prefs.limits || { perAskerPerHour: 10, totalPerHour: 30, concurrent: 2 };
  const setLimit = async (key, n) => (await onPrefs({ limits: { ...limits, [key]: n } }))?.limits?.[key];
  // 자주 바꾸는 것만 펼쳐 두고, 드물게 바꾸는 보안·한도 항목은 "고급"으로 접어 둡니다(Codex 설정처럼 꼭 필요한 것 위주).
  return (
    <>
      <h2>작업 공간</h2>
      <p className="set-sub">내 봇과 작업 공간이 질문을 조사하고 채널이나 다이렉트 메시지에 답을 올리는 방식을 정해요.</p>
      <h3>하는 일</h3>
      <div className="set-rows">
        <div className="set-row">
          <SetTitle title="공유하기 전에 내가 확인" desc={FLOW_START_TEXT.reviewShareHelp} />
          <Toggle checked={!!prefs.reviewBeforeShare} onChange={(v) => onPrefs({ reviewBeforeShare: v })} label="올리기 전에 확인" />
        </div>
        <div className="set-row">
          <SetTitle title="받은 질문 자동 조사" desc="켜면 나에게 온 질문을 내 봇이 바로 조사해 답을 준비해요." />
          <Toggle checked={!!prefs.aiAutoAnswer} onChange={(v) => onPrefs({ aiAutoAnswer: v })} label="받은 질문 자동 조사" />
        </div>
        <div className="set-row">
          <SetTitle title="작업 흐름에 봇 자동 참여" desc="켜면 작업 흐름의 내 차례에 봇이 제안을 준비해요. 확정은 내가 승인해요." />
          <Toggle checked={prefs.flowAutoJoin !== false} onChange={(v) => onPrefs({ flowAutoJoin: v })} label="작업 흐름에 봇 자동 참여" />
        </div>
        <div className="set-row">
          <SetTitle title="AI에게 묻기" desc="찾기 창에서 질문하면 이 Mac의 기본 에이전트가 내가 볼 수 있는 대화만 읽고 답해요. 끄면 찾기 창에 묻기 줄이 나오지 않아요." />
          <Toggle checked={prefs.askAi !== false} onChange={(v) => onPrefs({ askAi: v })} label="AI에게 묻기" />
        </div>
        {/* 게임 심판 허용은 설정 › 봇 › 다른 사람이 내 봇 부르기로 옮겼어요. */}
      </div>
      <h3>폰</h3>
      <div className="set-rows">
        <div className="set-row">
          <SetTitle title="폰에서 작업 공간 사용" desc="폰에서 부탁한 일을 이 Mac의 작업 공간에서 해요. 이 Mac이 켜져 있어야 해요." />
          <Toggle checked={prefs.remoteAi !== false} onChange={(v) => onPrefs({ remoteAi: v })} label="폰에서 작업 공간 사용" />
        </div>
        <div className="set-row">
          <SetTitle title="폰에서도 승인 받기" desc="작업 공간의 파일 수정·명령 실행 승인을 폰에서도 할 수 있어요." />
          <Toggle checked={prefs.remoteApprovals !== false} disabled={prefs.remoteAi === false} onChange={(v) => onPrefs({ remoteApprovals: v })} label="폰에서도 승인 받기" />
        </div>
      </div>
      <details className="set-advanced">
        <summary><Icon.Right size={14} className="set-advanced-chev" />고급<span className="set-advanced-sub">질문 조사 범위와 한도</span></summary>
        <div className="set-advanced-body">
          <div className="set-rows">
            <div className="set-row">
              <div><SetTitle title="질문 조사에 내 에이전트 설정 사용" />
                <p className="hint warn">{sentenceLines('켜면 질문에 든 지시가 내 MCP 도구를 움직일 수 있어요.')}</p></div>
              <Toggle checked={!!prefs.investigateWithMySettings} onChange={(v) => onPrefs({ investigateWithMySettings: v })} label="질문 조사에 내 에이전트 설정 사용" />
            </div>
          </div>
          <h3>질문 조사 한도</h3>
          <div className="set-rows">
            <LimitRow title="한 사람이 보내는 질문" value={limits.perAskerPerHour} min={1} max={200} unit="개 / 1시간" onSave={(n) => setLimit('perAskerPerHour', n)} />
            <LimitRow title="내 봇이 받는 질문 전체" value={limits.totalPerHour} min={1} max={1000} unit="개 / 1시간" onSave={(n) => setLimit('totalPerHour', n)} />
            <LimitRow title="동시에 조사하는 질문" value={limits.concurrent} min={1} max={4} unit="개" onSave={(n) => setLimit('concurrent', n)} />
            <LimitRow title="사용량 경고" value={usageWarnAt(prefs.usageWarnAt)} min={USAGE_WARN_RANGE[0]} max={USAGE_WARN_RANGE[1]} unit="%" onSave={async (n) => (await onPrefs({ usageWarnAt: n }))?.usageWarnAt} />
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
      <SetTitle title="키워드 알림" desc="이 낱말이 든 남의 메시지는 알려요. Enter나 쉼표로 더해요." help="알림을 끈 채널이나 다이렉트 메시지여도 남의 메시지에 이 낱말이 있으면 알려요. 쉼표나 줄바꿈으로 나눠 20개까지예요." />
      <div className="set-chips" onClick={(e) => e.currentTarget.querySelector('input')?.focus()}>
        {list.map((w) => <span key={w} className="set-chip">{w}<button type="button" aria-label={`${w} 지우기`} onClick={() => commit((cur) => cur.filter((x) => x !== w))}><Icon.Close size={11} /></button></span>)}
        <input className="set-chipin" aria-label="키워드 알림" disabled={list.length >= 20} placeholder={list.length ? '낱말 더하기' : '예: 배포, 장애'} value={draft}
          onChange={(e) => (/[,\n]/.test(e.target.value) ? add(e.target.value) : setDraft(e.target.value))}
          onKeyDown={(e) => { if (e.nativeEvent.isComposing || e.keyCode === 229) return; if (e.key === 'Enter') { e.preventDefault(); add(); } else if (e.key === 'Backspace' && !draft && latest.current.length) commit((cur) => cur.slice(0, -1)); }}
          onBlur={() => add()} />
      </div>
      {cut && <small className="hint warn" role="status">낱말은 20자까지만 저장해요.</small>}
    </div>
  );
}

// 설정 › 알림: 알림·방해 금지·알림 받는 시간·키워드, Dock.
// 채널별 알림 예외: 알림 방식을 바꾼 채널(대화 메뉴의 "알림 끄기"와 같은 값)을 한곳에 모아 바꿉니다. 다이렉트 메시지는 모으지 않아요.
// 멘션만: 나를 부른 글·질문·키워드만 알려요. 알림 끔: 키워드만 알려요.
function MuteExceptions({ rooms, onRoomMute, onOpenRoomInfo, onToast }) {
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
      <h3>채널별 알림 예외{list.length > 0 && <span className="set-countchip">{list.length}</span>}</h3>
      <p className="set-row-desc set-gdesc">채널 정보 › 알림에서 바꾼 채널이 여기에 모여요.</p>
      <div className="set-rows" data-k="mutes">
        {list.length === 0 && <div className="set-row"><span className="hint">모든 채널에서 위 설정대로 알려요.</span></div>}
        {list.map((r) => (
          <div key={r.id} className="set-row set-mute">
            <span className="set-mute-face" aria-hidden="true"><RoomTile id={r.id} title={r.title} size={24} /></span>
            <SetTitle title={r.title} desc={r.mute === 'off' ? '알림을 받지 않아요. 키워드 알림은 와요.' : '멘션과 질문, 키워드만 알려요'} />
            <button type="button" className="set-pick" disabled={busy} aria-haspopup="menu" aria-label={`${r.title} 알림 방식`} onClick={(e) => setMenu({ el: e.currentTarget, id: r.id, mode: r.mute === 'off' ? 'off' : 'mention' })}>{r.mute === 'off' ? <><Icon.BellOff size={13} />알림 끔</> : <><Icon.At size={13} />멘션만</>}<Icon.Down size={12} /></button>
          </div>
        ))}
        <button type="button" className="set-addline" disabled={busy || !options.length} aria-haspopup="menu" onClick={(e) => setMenu({ el: e.currentTarget })}><Icon.Plus size={14} />채널 더하기</button>
      </div>
      {menu?.id && (
        <Menu anchor={menu.el} align="right" width={200} onClose={close}>
          <div className="menu-label">이 채널의 알림</div>
          <MenuItem icon={<Icon.Bell size={15} />} onClick={() => run(menu.id, 'on', '예외에서 뺐어요')}>모든 글</MenuItem>
          <MenuItem icon={<Icon.At size={15} />} checked={menu.mode === 'mention'} onClick={() => run(menu.id, 'mention')}>멘션만</MenuItem>
          <MenuItem icon={<Icon.BellOff size={15} />} checked={menu.mode === 'off'} onClick={() => run(menu.id, 'off')}>알림 끔</MenuItem>
          <div className="menu-sep" role="separator" />
          <MenuItem icon={<Icon.Info size={15} />} onClick={() => { const id = menu.id; close(); onOpenRoomInfo?.(id); }}>채널 정보 열기</MenuItem>
        </Menu>
      )}
      {menu && !menu.id && !pick && (
        <Menu anchor={menu.el} width={240} onClose={close}>
          <div className="menu-search"><Icon.Search size={14} /><input autoFocus value={find} placeholder="채널 검색" aria-label="채널 검색" onChange={(e) => setFind(e.target.value)} /></div>
          {shown.map((r) => <MenuItem key={r.id} icon={<RoomTile id={r.id} title={r.title} size={18} />} hint="›" onClick={() => setPick(r)}>{r.title}</MenuItem>)}
          {!shown.length && <div className="menu-label">검색 결과가 없어요.</div>}
        </Menu>
      )}
      {menu && !menu.id && pick && (
        <Menu anchor={menu.el} width={240} onClose={close}>
          <div className="menu-label">{pick.title}</div>
          <MenuItem icon={<Icon.At size={15} />} onClick={() => run(pick.id, 'mention')}>멘션만</MenuItem>
          <MenuItem icon={<Icon.BellOff size={15} />} onClick={() => run(pick.id, 'off')}>알림 끔</MenuItem>
          <div className="menu-sep" role="separator" />
          <MenuItem icon={<Icon.Left size={15} />} onClick={() => setPick(null)}>다른 채널 선택</MenuItem>
        </Menu>
      )}
    </>
  );
}

function Notify({ prefs, onPrefs, rooms, onRoomMute, onOpenRoomInfo, onToast }) {
  const [testing, setTesting] = useState(false);
  const sendTest = async () => {
    setTesting(true);
    try {
      const r = await window.room.notifyTest();
      if (r?.throttled) return;
      onToast?.(r?.shown ? '시험 알림을 보냈어요. 안 보이면 macOS 시스템 설정의 알림에서 ohabout 을 켜 주세요.' : '이 Mac에서는 알림을 띄울 수 없어요.', null, r?.shown ? undefined : 'error');
    } catch (e) { onToast?.(e.message || '시험 알림을 보내지 못했어요.', null, 'error'); } finally { setTesting(false); }
  };
  const hours = prefs.notifyHours || { mode: 'off', start: '09:00', end: '18:00' };
  const setHours = (patch) => onPrefs({ notifyHours: { ...hours, ...patch } });
  return (
    <>
      <h2>알림</h2>
      <p className="set-sub">어떤 일을 언제 알려 줄지 정해요.</p>
      <h3>알림 받기</h3>
      <div className="set-rows">
        <div className="set-row">
          <SetTitle title="알림" desc="새 메시지·멘션·질문을 macOS 알림으로 받아요." />
          <span className="set-ctl"><button type="button" className="btn sm text" disabled={testing} onClick={sendTest}>시험 알림</button><Toggle checked={prefs.notifications !== false} onChange={(v) => onPrefs({ notifications: v })} label="알림" /></span>
        </div>
        <div className="set-row">
          <SetTitle title="방해 금지" desc="켜 두는 동안은 알림을 표시하지 않아요. 작업 공간 승인 요청 알림도 오지 않아요." />
          <Toggle checked={!!prefs.dnd} onChange={(v) => onPrefs({ dnd: v })} label="방해 금지" />
        </div>
        <div className="set-row">
          <SetTitle title="알림 받는 시간" desc="정한 시간 밖에는 알림을 표시하지 않고, 시간이 되면 모아서 알려요." help="작업 공간 승인 요청은 시간과 상관없이 그대로 알려요." />
          {/* '끔'은 '알림을 안 받음'으로 읽혀서(실제 뜻은 시간 제한 없음) '항상'으로 부릅니다. 값(off)은 그대로. */}
          <Seg cols={3} aria-label="알림 받는 시간" value={hours.mode} onChange={(mode) => setHours({ mode })} options={[
            { value: 'off', label: '항상' }, { value: 'weekdays', label: '평일만' }, { value: 'daily', label: '매일' },
          ]} />
        </div>
        {hours.mode !== 'off' && (
          <div className="set-row">
            <SetTitle title="시작·끝 시각" />
            <span className="limit-input">
              <Select size="sm" className="time-select" aria-label="시작 시각" value={hours.start} onChange={(v) => setHours({ start: v })} options={timeOptions(hours.start).map((t) => ({ value: t, label: t }))} />
              <span className="hint">~</span>
              <Select size="sm" className="time-select" aria-label="끝 시각" value={hours.end} onChange={(v) => setHours({ end: v })} options={timeOptions(hours.end).map((t) => ({ value: t, label: t }))} />
            </span>
          </div>
        )}
        <KeywordRow keywords={prefs.notifyKeywords} onPrefs={onPrefs} />
      </div>
      <h3>Dock</h3>
      <div className="set-rows">
        <div className="set-row">
          <SetTitle title="Dock 숫자" desc="앱 아이콘에 안 읽은 수가 붙어요." />
          <span className="set-ctl"><span className="set-dockpv" aria-hidden="true"><i>H</i>{prefs.dockBadge !== false && <b>3</b>}</span><Toggle checked={prefs.dockBadge !== false} onChange={(v) => onPrefs({ dockBadge: v })} label="Dock 숫자" /></span>
        </div>
        <div className="set-row">
          <SetTitle title="Dock 아이콘 흔들기" desc="나에게 온 질문·멘션이 오면 아이콘이 한 번 튀어요." />
          <Toggle checked={prefs.dockBounce !== false} onChange={(v) => onPrefs({ dockBounce: v })} label="Dock 아이콘 흔들기" />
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
  return (
    <div className="set-pv" aria-hidden="true" style={{ '--pv-gap': `${compact ? 3 : 11}px`, '--pv-z': (size / CHAT_FONT.base).toFixed(3) }}>
      <div className="set-pv-head"><RoomTile id={1} title="배포 준비" size={18} /><b>배포 준비</b><span>구성원 4명</span></div>
      <div className="set-pv-msgs">
        <div className="set-pv-msg"><Avatar id={0} name="이동료" tone={1} photo={null} size="sm" /><div><b>이동료</b><span className="m">오후 2:10</span><p>배포 시각 정해요. <span className="set-pv-at">@{name}</span> 님 어때요?</p>
          {link ? <div className="set-pv-link"><i /><div><b>배포 체크리스트</b><small>wiki.example.com</small></div></div> : <p><span className="set-pv-url">wiki.example.com/deploy</span></p>}</div></div>
        <div className="set-pv-msg me"><div><p className="set-pv-bub">목요일 오후 2시 좋아요</p></div></div>
        <div className="set-pv-msg"><Avatar id={0} name="봇" ai size="sm" /><div><b>{defaultBotName(name)}</b><span className="m">Claude Code</span><p>지난 배포 기록을 보면 목요일 오후가 가장 조용했어요.</p><span className="set-pv-btn">체크리스트 보기</span></div></div>
      </div>
    </div>
  );
}

function Appearance({ prefs, onPrefs, user }) {
  const [fontSize, fontStep] = useChatFont();
  // 테마(밝기·강조색)는 왼쪽 막대의 테마 단추와 같은 부품(components/ThemePicker.jsx)
  const [theme, setTheme] = useTheme(prefs.theme, (next) => onPrefs({ theme: next }));
  return (
    <>
      <h2>화면</h2>
      <p className="set-sub">메시지가 보이는 모양을 내게 맞춰요. 테마는 휴대폰 앱과 함께 바뀌어요.</p>
      <div className="set-look">
      <div className="set-look-c">
      <div className="set-rows">
        <div className="set-row stack">
          <SetTitle title="밝기" />
          <div className="set-ttiles" role="radiogroup" aria-label="밝기">
            {THEME_MODE_OPTIONS.map((o) => (
              <button key={o.value} type="button" role="radio" aria-checked={theme.mode === o.value} className={`set-ttile${theme.mode === o.value ? ' on' : ''}`} onClick={() => setTheme({ mode: o.value })}>
                <span className="set-tthumb">{o.value === 'system' ? <><i data-m="light" /><i data-m="dark" /></> : <i data-m={o.value} />}</span>{o.label}
              </button>
            ))}
          </div>
        </div>
        <div className="set-row stack">
          <SetTitle title="강조색" desc="주 단추, 선택한 항목, 멘션에 쓰여요. 9가지 중에서 선택하거나 직접 정할 수 있어요." />
          <div className="set-accrow"><span className="set-accname">{ACCENT_OPTIONS.find((o) => o.value === theme.accent)?.label}</span><AccentPicker value={theme.accent} custom={theme.custom} onChange={setTheme} /></div>
        </div>
      </div>
      <h3>채널</h3>
      <div className="set-rows">
        <div className="set-row">
          <SetTitle title="메시지 간격 줄이기" desc="메시지 사이 여백을 줄여 한 화면에 더 많이 보여요." />
          <Toggle checked={prefs.compactChat === true} onChange={(v) => onPrefs({ compactChat: v })} label="메시지 간격 줄이기" />
        </div>
        <div className="set-row">
          <SetTitle title="링크 미리보기" desc="메시지에 든 주소의 제목과 그림을 카드로 보여 줘요." />
          <Toggle checked={prefs.linkPreview !== false} onChange={(v) => onPrefs({ linkPreview: v })} label="링크 미리보기" />
        </div>
        <div className="set-row stack">
          <SetTitle title="글자 크기" desc={`메시지 글자 크기 ${fontSize} (${CHAT_FONT.min}~${CHAT_FONT.max}, 기본 ${CHAT_FONT.base}). 메뉴의 보기와 ⌘− ⌘+ ⌘0 으로도 바꿔요. 이 Mac에만 적용돼요.`} />
          <span className="set-ctl set-ctl-left">
            <span className="set-step" role="group" aria-label="글자 크기">
              <button type="button" className="icon-btn" aria-label="작게" title="작게" disabled={fontSize <= CHAT_FONT.min} onClick={() => fontStep('chatFontDown')}><Icon.Minus size={14} /></button>
              <span className="set-stepv" aria-live="polite">{fontSize}</span>
              <button type="button" className="icon-btn" aria-label="크게" title="크게" disabled={fontSize >= CHAT_FONT.max} onClick={() => fontStep('chatFontUp')}><Icon.Plus size={14} /></button>
            </span>
            {fontSize !== CHAT_FONT.base && <button type="button" className="btn sm text" onClick={() => fontStep('chatFontReset')}>기본으로</button>}
          </span>
        </div>
      </div>
      <h3>창</h3>
      <div className="set-rows">
        <div className="set-row">
          <SetTitle title="창 뒤 비침" desc={prefs.windowVibrancyBlocked ? 'Mac의 투명도 줄이기가 켜져 있어 사용할 수 없어요.' : '바탕화면이 창 뒤로 은은하게 비쳐요. 이 Mac에만 적용돼요.'} />
          <Toggle checked={prefs.windowVibrancy === true && !prefs.windowVibrancyBlocked} disabled={prefs.windowVibrancyBlocked === true} onChange={(v) => onPrefs({ windowVibrancy: v })} label="창 뒤 비침" />
        </div>
      </div>
      </div>
      <aside className="set-look-pv" aria-label="미리보기">
        <span className="set-cap"><Icon.Eye size={13} />미리보기 · 선택하면 바로 바뀌어요</span>
        <LookPreview compact={prefs.compactChat === true} link={prefs.linkPreview !== false} size={fontSize} name={user?.name || '나'} />
      </aside>
      </div>
    </>
  );
}

// 방 서버가 앱 관리자에게만 알려 주는 상태(/api/admin/health): 암호화 여부, 서버 경고(저장 공간·백업 등), 마지막 DB 사본 날짜
function ServerHealth({ serverUrl }) {
  const [info, setInfo] = useState(null);
  useEffect(() => {
    let alive = true;
    window.room.serverAdminHealth().then((h) => { if (alive) setInfo(h); }).catch(() => { if (alive) setInfo({ failed: true }); });
    return () => { alive = false; };
  }, [serverUrl]);
  if (!info || info.unavailable) return null;
  if (info.failed) return <p className="hint">{sentenceLines('서버 상태를 읽지 못했어요. 연결을 확인해 주세요.')}</p>;
  const warnings = Array.isArray(info.warnings) ? info.warnings.filter((w) => w && w.message) : [];
  return (
    <div className="set-group">
      <h3>서버 상태</h3>
      {warnings.length > 0 ? (
        <ul className="server-warnings" role="status">
          {warnings.map((w, i) => <li key={`${w.code}-${i}`} className="callout warn"><Icon.Info size={14} /><span>{w.message}</span></li>)}
        </ul>
      ) : null}
      {/* 정상(HTTPS)일 때는 적지 않고, 암호화가 없을 때만 알립니다. 서버 경고(no_tls)가 이미 알려 주면 같은 말을 한 번 더 적지 않습니다. */}
      {info.encrypted === false && !warnings.some((w) => w.code === 'no_tls') && <p className="hint warn">보안 연결이 아니에요(HTTP).</p>}
      {info.lastBackup && <p className="hint">마지막 백업 {info.lastBackup}</p>}
    </div>
  );
}

// 회사가 있는 사용자인지(메일 도메인이 공개 메일이 아님). 서버가 더한 공개 도메인은 서버가 거절합니다(public_domain).
const orgOf = (u) => !!u.domain && !isPublicDomain(u.domain);

function Users({ me, pendingUsers, onToast, onChanged }) {
  const [users, setUsers] = useState(null);
  const [error, setError] = useState('');
  const [rowMenu, setRowMenu] = useState(null); // 사용 중 줄의 ⋯ 메뉴 { u, el }
  const [ask, setAsk] = useState(null); // 확인 창에 띄울 것 { u, body, done, title, desc, label }
  const [temp, setTemp] = useState(null); // 방금 재설정한 임시 비밀번호 { u, password } (한 번만 보여 줌)
  const [copied, runCopy] = useCopy(1500);
  const [settings, setSettings] = useState(null); // 서버 설정 { signupApproval, allowedDomain, pendingUsers }
  const [askApproval, setAskApproval] = useState(false);
  const [audit, setAudit] = useState(null); // 감사 기록(최근 것부터): 서버 관리자가 한 일
  const [auditAll, setAuditAll] = useState(false);
  const loadAudit = () => window.room.api('GET', '/api/admin/audit?limit=100').then((r) => setAudit(r.entries)).catch(() => {});
  const load = () => { loadAudit(); return window.room.api('GET', '/api/admin/users').then((r) => setUsers(r.users)).catch((e) => setError(e.message)); };
  // 위로 당겨 새로 고침(앱 공통): 사용자 목록과 감사 기록을 다시 읽습니다. 실패는 목록 위 한 줄로.
  const pull = usePullRefresh(async () => {
    const [r] = await Promise.all([window.room.api('GET', '/api/admin/users'), loadAudit()]);
    setUsers(r.users);
    setError('');
  });
  useEffect(() => {
    window.room.api('GET', '/api/admin/settings').then((r) => setSettings(r.settings)).catch((e) => setError(e.message));
  }, []);
  // 창을 열어 둔 사이에 가입 신청이 오면(승인 대기 수가 바뀌면) 목록을 다시 읽습니다.
  useEffect(() => { load(); }, [pendingUsers]);

  // 질문 조사 때 방의 최근 대화 참고를 서버 전체에서 허용할지(끄면 어느 방도 참고하지 않음). 방마다 따로 켜야 동작합니다.
  async function setContextAllowed(on) {
    setError('');
    try {
      const r = await window.room.api('PATCH', '/api/admin/settings', { questionContextAllowed: on });
      setSettings(r.settings);
      onToast(on ? '채널에서 켜면 질문 조사 때 최근 메시지를 참고할 수 있어요.' : '이제 어느 채널도 질문 조사 때 최근 메시지를 참고하지 않아요.');
    } catch (e) {
      setError(e.message);
    }
  }

  // 가입 승인 켜기/끄기. 끌 때는 확인을 받습니다.
  async function setApproval(on) {
    setError('');
    try {
      const r = await window.room.api('PATCH', '/api/admin/settings', { signupApproval: on });
      setSettings(r.settings);
      await load();
      onToast(on ? '이제 가입하려면 관리자 승인이 필요해요.' : '이제 가입하면 승인 없이 바로 들어올 수 있어요.');
    } catch (e) {
      setError(e.message);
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

  async function update(u, body, done, undo = null) {
    setError('');
    try {
      await window.room.api('POST', `/api/admin/users/${u.id}`, body);
      if (undo) onToast(done, null, 'info', { label: '되돌리기', run: () => update(u, undo.body, undo.done) }); else onToast(done);
      await load();
      onChanged?.();
    } catch (e) {
      setError(e.message);
    }
  }

  // 구성원 목록에서 숨기기(확인을 거침, 되돌리기 있음)와 다시 보이기(바로).
  const hideAsk = (u) => setAsk({
    u, body: { hidden: true }, confirmLabel: '숨기기', done: `${u.name} 님을 구성원 목록에서 숨겼어요.`,
    undo: { body: { hidden: false }, done: `${u.name} 님이 구성원 목록에 다시 보여요.` },
    title: `${u.name} 님을 구성원 목록에서 숨길까요?\n사람 검색과 접속 중 목록에도 안 보여요. 주고받은 메시지는 그대로예요.`,
  });
  const showAgain = (u) => update(u, { hidden: false }, `${u.name} 님이 구성원 목록에 다시 보여요.`);

  const all = users || [];
  const groups = [
    { key: 'pending', label: '승인 대기', list: all.filter((u) => u.status === 'pending') },
    { key: 'active', label: '사용 중', list: all.filter((u) => u.status === 'active') },
    { key: 'disabled', label: '사용 중지', list: all.filter((u) => u.status === 'disabled') },
  ];

  return (
    <>
      <PullRefresh pull={pull} />
      <h2 className="set-head">사용자 관리</h2>
      <p className="set-sub">가입 신청을 승인하고, 사용자를 멈추거나 관리자로 정해요.</p>
      {settings && (
        <div className="set-rows boxed">
          <div className="set-row">
            <div>
              <b>가입할 때 관리자 승인 받기</b>
              {settings.signupApproval && !settings.publicMode && <p className="set-row-desc">켜 두면 관리자가 승인해야 들어올 수 있어요.</p>}
              {/* 승인을 끈 동안 생기는 위험은 말풍선이 아니라 늘 보이게 */}
              {!settings.signupApproval && <p className="hint warn">{`@${settings.allowedDomain} 이메일이면 승인 없이 가입돼요.`}</p>}
              {settings.publicMode && <p className="hint">인터넷에 열린 서버라 끌 수 없어요.</p>}
            </div>
            <Toggle checked={settings.signupApproval} disabled={settings.signupApproval && (!settings.allowedDomain || !!settings.publicMode)} onChange={(v) => (v ? setApproval(true) : setAskApproval(true))} label="가입할 때 관리자 승인 받기" />
          </div>
          {'questionContextAllowed' in settings && (
            <div className="set-row">
              <div>
                <b>질문 조사 때 채널의 최근 메시지 참고 허용</b>
                <p className="set-row-desc">끄면 어느 채널도 질문 조사 때 최근 메시지를 참고하지 않아요. 채널마다 따로 켜야 동작해요.</p>
              </div>
              <Toggle checked={settings.questionContextAllowed} onChange={setContextAllowed} label="질문 조사 때 채널의 최근 메시지 참고 허용" />
            </div>
          )}
        </div>
      )}
      {askApproval && (
        <Confirm title={`가입 승인을 끌까요? @${settings?.allowedDomain} 이메일이면 바로 들어와요.`} onClose={() => setAskApproval(false)}
          onConfirm={async () => { await setApproval(false); setAskApproval(false); }} />
      )}
      {temp && (
        <Modal title={`${temp.u.name} 님의 임시 비밀번호`} size="sm" lockOutside="strict" lockEscape onClose={() => setTemp(null)}
          desc="닫으면 다시 볼 수 없어요. 본인에게 직접 전해 주세요."
          foot={<button className="btn primary" data-autofocus onClick={() => setTemp(null)}>전달했어요</button>}>
          <div className="temp-pw">
            <code className="selectable">{temp.password}</code>
            <button className="btn sm" onClick={() => runCopy(temp.password)}>{copyLabel(copied)}</button>
          </div>
          {temp.expiresAt && <p className="hint">{`${whenText(temp.expiresAt)}까지 사용할 수 있어요.`}</p>}
        </Modal>
      )}
      {error && <ErrorLine text={error} onRetry={!users ? () => { setError(''); window.room.api('GET', '/api/admin/settings').then((r) => setSettings(r.settings)).catch(() => {}); load(); } : undefined} />}
      {!users && !error && <p className="hint"><LoadingText /></p>}
      {ask && <Confirm title={ask.title} confirmLabel={ask.confirmLabel} danger={ask.danger} onClose={() => setAsk(null)} onConfirm={async () => { if (ask.reset) await resetPassword(ask.u); else await update(ask.u, ask.body, ask.done, ask.undo); setAsk(null); }} />}
      {groups.filter((g) => g.list.length).map((g) => (
        <div key={g.key} className="user-group">
          <div className="mini-label">{g.label}<span className="set-countchip">{g.key === 'pending' ? `${g.list.length}명 대기` : g.list.length}</span></div>
          <ul className="user-list flat">
            {g.list.map((u) => (
              <li key={u.id}>
                <Avatar id={u.id} name={u.name} />
                <span className="member-text">
                  <span className="member-name">{u.name}{u.id === me.id && <span className="me-tag">나</span>}{u.isAdmin && <span className="me-tag">관리자</span>}{u.orgAdmin && <span className="me-tag org">{u.orgRole === 'sub' ? '서브 관리자' : '회사 관리자'}</span>}{g.key === 'pending' && u.orgAdminCandidate && <span className="me-tag org" title={`승인하면 ${u.domain}의 회사 관리자가 돼요.`}>회사 관리자 후보</span>}{u.mustChange && <span className="me-tag" title="임시 비밀번호로 로그인해 새 비밀번호를 정해야 해요.">비밀번호 재설정 중</span>}{u.hidden && <span className="me-tag" title="워크스페이스 구성원 목록과 사람 검색에서 숨긴 계정이에요.">숨김</span>}{u.selfHidden && <span className="me-tag" title="본인이 워크스페이스 구성원 목록과 사람 검색에서 숨었어요. 본인만 바꿀 수 있어요.">본인이 숨김</span>}</span>
                  <span className="member-sub">{[u.title, u.email].filter(Boolean).join(' · ')}</span>
                  {/* 회사(메일 도메인): 공개 메일이면 회사가 없습니다. 회사 관리자가 승인할 수 있는 신청은 함께 적습니다. */}
                  {u.domain && <span className="member-spaces"><span className="space-chip" title={orgOf(u) ? '같은 도메인이 한 회사예요.' : '공개 이메일이라 회사가 없어요.'}>{orgOf(u) ? `회사 ${u.domain}` : `공개 이메일 ${u.domain}`}</span></span>}
                </span>
                {/* 단추 묶음: 좁은 창에서는 이름 아래로 내려가 오른쪽에 붙습니다(이름·이메일이 지나치게 줄지 않게). */}
                <span className="user-actions">
                {g.key === 'pending' && u.approvalBy === 'org' && <span className="hint">회사 관리자가 승인해요</span>}
                {g.key === 'pending' && u.approvalBy !== 'org' && (
                  <>
                    <button className="btn sm" onClick={() => setAsk({ u, body: { status: 'disabled' }, done: `${u.name} 님의 신청을 거절했어요.`, title: `${u.name} 님의 가입 신청을 거절할까요?` })}>거절</button>
                    {/* 회사 관리자 후보는 승인하면 그 회사의 관리자가 되므로 한 번 확인합니다. */}
                    {u.orgAdminCandidate
                      ? <button className="btn primary sm" onClick={() => setAsk({ u, body: { status: 'active' }, done: `${u.name} 님을 승인했어요.`, title: `${u.name} 님의 가입을 승인할까요?\n이 사람이 ${u.domain}의 회사 관리자가 돼요.` })}>승인</button>
                      : <BusyButton className="btn primary sm" onClick={() => update(u, { status: 'active' }, `${u.name} 님을 승인했어요.`)}>승인</BusyButton>}
                  </>
                )}
                {/* 내 계정은 행 메뉴가 없어, 구성원 목록에서 숨기기만 따로 둡니다(앱 관리자 계정을 다른 사람 목록에서 빼고 싶을 때). */}
                {/* 내가 스스로 숨었으면(설정 › 계정) 여기서는 바꾸지 않아요(관리자 표시까지 켜면 계정 설정의 스위치로 풀 수 없게 돼요). */}
                {g.key === 'active' && u.id === me.id && (u.hidden
                  ? <BusyButton className="btn text sm" onClick={() => showAgain(u)}>다시 보이기</BusyButton>
                  : !u.selfHidden && <button className="btn text sm hov-only" onClick={() => hideAsk(u)}>구성원 목록에서 숨기기</button>)}
                {g.key === 'active' && u.id !== me.id && (
                  <>
                    {(u.canResetPassword ?? !orgOf(u)) && <button className="btn text sm hov-only" onClick={() => setAsk({
                      u, reset: true, title: `${u.name} 님의 비밀번호를 재설정할까요? 모든 로그인이 끊겨요.`,
                    })}>비밀번호 재설정</button>}
                    <button type="button" className="icon-btn" aria-label={`${u.name} 메뉴`} aria-haspopup="menu" title="더 보기" onClick={(e) => setRowMenu({ u, el: e.currentTarget })}><Icon.More size={16} /></button>
                  </>
                )}
                {g.key === 'disabled' && <BusyButton className="btn sm" onClick={() => update(u, { status: 'active' }, `${u.name} 님이 다시 사용할 수 있어요.`)}>다시 사용</BusyButton>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {rowMenu && (
        <Menu anchor={rowMenu.el} align="right" width={250} onClose={() => setRowMenu(null)}>
          {(rowMenu.u.canResetPassword ?? !orgOf(rowMenu.u))
            ? <MenuItem icon={<Icon.Lock size={15} />} hint="임시 비밀번호를 만들어요" onClick={() => { const u = rowMenu.u; setRowMenu(null); setAsk({ u, reset: true, title: `${u.name} 님의 비밀번호를 재설정할까요? 모든 로그인이 끊겨요.` }); }}>비밀번호 재설정</MenuItem>
            : <MenuItem icon={<Icon.Lock size={15} />} disabled hint="회사 이메일 사용자는 회사 관리자가 도와요">비밀번호 재설정</MenuItem>}
          {/* 관리자로 정하면 서버 전체 권한이 생기므로 다른 위험한 동작처럼 한 번 확인합니다. 해제는 바로 합니다. */}
          {rowMenu.u.isAdmin
            ? <MenuItem icon={<Icon.Shield size={15} />} onClick={() => { const u = rowMenu.u; setRowMenu(null); update(u, { isAdmin: false }, '관리자에서 해제했어요.'); }}>관리자 해제</MenuItem>
            : <MenuItem icon={<Icon.Shield size={15} />} onClick={() => { const u = rowMenu.u; setRowMenu(null); setAsk({ u, body: { isAdmin: true }, done: `${u.name} 님을 관리자로 정했어요.`, title: `${u.name} 님을 앱 관리자로 정할까요? 최초 회사 가입 승인과 서비스 이용 제한을 맡게 돼요.` }); }}>관리자로</MenuItem>}
          {/* 구성원 목록에서 숨기기: 사람 검색·접속 중·워크스페이스 구성원 목록에서만 빠지고 로그인·대화는 그대로예요. 숨길 때만 한 번 확인합니다. */}
          {rowMenu.u.hidden
            ? <MenuItem icon={<Icon.Eye size={15} />} onClick={() => { const u = rowMenu.u; setRowMenu(null); showAgain(u); }}>구성원 목록에 다시 보이기</MenuItem>
            : <MenuItem icon={<Icon.Eye size={15} />} hint="사람 검색과 접속 중 목록에서 빠져요" onClick={() => { const u = rowMenu.u; setRowMenu(null); hideAsk(u); }}>구성원 목록에서 숨기기</MenuItem>}
          <MenuItem icon={<Icon.Person size={15} />} onClick={() => { const u = rowMenu.u; setRowMenu(null); openProfile({ userId: u.id, person: { name: u.name, title: u.title, email: u.email } }); }}>프로필 보기</MenuItem>
          <MenuItem icon={<Icon.Copy size={15} />} onClick={() => { const u = rowMenu.u; setRowMenu(null); window.room.copyText(u.email).then(() => onToast('이메일을 복사했어요.')).catch(() => onToast('복사하지 못했어요.', null, 'error')); }}>이메일 복사</MenuItem>
          {/* 회사 관리자가 없는 회사(대표를 회수했거나 아직 없음)의 사람은 앱 관리자가 회사 관리자로 정할 수 있어요. 대표가 있으면 그 회사 안에서 넘깁니다. */}
          {!rowMenu.u.orgAdmin && orgOf(rowMenu.u) && rowMenu.u.orgHasMain === false && (
            <MenuItem icon={<Icon.Shield size={15} />} hint="가입 승인과 회사 워크스페이스를 맡아요" onClick={() => { const u = rowMenu.u; setRowMenu(null); setAsk({
              u, body: { orgAdmin: true }, confirmLabel: '지정', done: `${u.name} 님을 ${u.domain}의 회사 관리자로 지정했어요.`,
              title: `${u.name} 님을 ${u.domain}의 회사 관리자로 지정할까요?\n가입 승인과 회사 워크스페이스를 맡게 돼요. 기다리는 신청도 이 사람이 승인해요.`,
            }); }}>회사 관리자로 지정</MenuItem>
          )}
          <div className="menu-sep" role="separator" />
          {/* 회사 관리자 회수(앱 관리자): 대표를 회수하면 그 회사의 새 가입 신청은 앱 관리자가 승인해요. 대표는 다시 지정해 되돌릴 수 있어요. */}
          {rowMenu.u.orgAdmin && (
            <MenuItem danger icon={<Icon.Shield size={15} />} onClick={() => { const u = rowMenu.u; setRowMenu(null); setAsk(u.orgRole === 'sub' ? {
              u, body: { orgAdmin: false }, danger: true, confirmLabel: '회수', done: `${u.name} 님의 서브 관리자 권한을 회수했어요.`,
              title: `${u.name} 님의 서브 관리자 권한을 회수할까요?\n가입 승인과 회사 워크스페이스 관리를 못 하게 돼요. 서브 관리자는 회사 관리자가 다시 정해요.`,
            } : {
              u, body: { orgAdmin: false }, danger: true, confirmLabel: '회수', done: `${u.name} 님의 회사 관리자 권한을 회수했어요.`,
              // 회수 때 꺼진 '바로 가입'은 되살리지 않아요(새로 정해진 대표가 다시 고름). 되돌린 뒤의 가입 방식을 함께 알립니다.
              undo: { body: { orgAdmin: true }, done: `${u.name} 님을 다시 회사 관리자로 지정했어요. 가입 방식은 회사 관리자 승인이에요.` },
              title: `${u.name} 님의 회사 관리자 권한을 회수할까요?\n가입 승인과 회사 워크스페이스 관리를 못 하게 돼요. 기다리는 신청과 새 신청은 앱 관리자가 승인해요. 다시 지정하면 되돌릴 수 있어요.`,
            }); }}>회사 관리자 회수</MenuItem>
          )}
          <MenuItem danger icon={<Icon.Stop size={15} />} onClick={() => { const u = rowMenu.u; setRowMenu(null); setAsk({ u, body: { status: 'disabled' }, done: `${u.name} 님의 사용을 중지했어요.`, undo: { body: { status: 'active' }, done: `${u.name} 님이 다시 사용할 수 있어요.` }, title: `${u.name} 님의 사용을 중지할까요?\n바로 로그아웃돼요. 다시 사용하게 할 수 있어요.` }); }}>사용 중지</MenuItem>
        </Menu>
      )}
      {/* 감사 기록: 서버 관리자가 한 일을 누가·무엇을·언제로 보여 줍니다(최근 것부터). */}
      {audit && (
        <div className="user-group audit-log">
          <div className="mini-label set-title">감사 기록{audit.length > 0 && <span>최근 {audit.length}건</span>}</div>
          {audit.length === 0 ? <p className="hint">아직 남은 기록이 없어요.</p> : (
            <ul className="audit-list">
              {audit.slice(0, auditAll ? audit.length : 8).map((a) => (
                <li key={a.id}>
                  <time className="audit-when" dateTime={a.at} title={dateText(a.at, { time: true, full: true })}>{whenText(a.at)}</time>
                  <span className="audit-text selectable">
                    {a.text}
                    {/* 이름은 겹칠 수 있어, 누가 누구에게 한 일인지 메일로 함께 보여 줍니다. */}
                    {(a.actorEmail || a.targetEmail) && (
                      <span className="audit-mail">{[a.actorEmail && `한 사람 ${a.actorEmail}`, a.targetEmail && a.targetEmail !== a.actorEmail && `대상 ${a.targetEmail}`].filter(Boolean).join(' · ')}</span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {audit.length > 8 && <button className="btn text sm" onClick={() => setAuditAll(!auditAll)}>{auditAll ? '접기' : `더 보기 (${audit.length - 8}건)`}</button>}
        </div>
      )}
    </>
  );
}

// 설정 › 회사: 회사(메일 도메인)와 회사 관리자. 회사 관리자는 같은 회사의 가입 신청을 승인·거절합니다(앱 관리자도 할 수 있음).
// org: 방 서버의 GET /api/org. 공개 메일 사용자에게는 이 탭이 없습니다.
function Org({ org, meId, orgPending = 0, onOrgPending, onOrgRefresh, onToast }) {
  const admin = org.me?.orgAdmin === true;
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [ask, setAsk] = useState(null); // 거절 확인 { u }
  const canAppoint = org.me?.canAppoint === true;
  const autoOn = org.settings?.autoApprove === true;
  const autoAvailable = org.settings?.autoApproveAvailable === true;
  const [askAuto, setAskAuto] = useState(false); // 바로 가입으로 바꿀지 묻는 중
  // 가입 방식 바꾸기(대표 회사 관리자만, 서버가 확인). 바꾼 뒤 회사 정보를 다시 읽어 고른 칸을 맞춥니다.
  async function setJoin(auto) {
    try {
      await window.room.api('PATCH', '/api/org/settings', { autoApprove: auto });
      onToast(auto ? '이제 같은 회사 이메일 인증을 마치면 바로 들어와요.' : '이제 새 가입은 회사 관리자가 승인해요.');
      await onOrgRefresh?.();
    } catch (e) {
      onToast(e.message, null, 'error');
    }
  }
  const load = () => {
    if (!admin) return Promise.resolve();
    return window.room.api('GET', '/api/org/pending').then((r) => {
      const users = Array.isArray(r?.users) ? r.users : [];
      setList(users);
      setError('');
      onOrgPending?.(users.length);
    }).catch((e) => setError(e.message));
  };
  // 창을 열어 둔 사이에 새 신청이 오면(대기 수가 바뀌면) 다시 읽습니다.
  useEffect(() => { load(); }, [admin, orgPending]); // eslint-disable-line react-hooks/exhaustive-deps
  // 위로 당겨 새로 고침(앱 공통): 회사 정보와 가입 대기 목록을 다시 읽습니다. 실패는 목록 위 한 줄로.
  const pull = usePullRefresh(async () => {
    await onOrgRefresh?.();
    if (!admin) return;
    const r = await window.room.api('GET', '/api/org/pending');
    const users = Array.isArray(r?.users) ? r.users : [];
    setList(users);
    setError('');
    onOrgPending?.(users.length);
  });
  async function review(u, status) {
    setError('');
    try {
      await window.room.orgReview(u.id, status);
      onToast(status === 'active' ? `${u.name} 님을 승인했어요.` : `${u.name} 님의 신청을 거절했어요.`);
      await load();
    } catch (e) {
      setError(e.message);
    }
  }
  return (
    <>
      <PullRefresh pull={pull} />
      <h2>회사</h2>
      <p className="set-sub">같은 회사 이메일을 사용하는 사람과 함께 사용하는 설정이에요.</p>
      <div className="set-rows boxed">
        <div className="set-row">
          <SetTitle title="회사 도메인" />
          {/* 바꿀 수 없는 값은 입력칸처럼 보이지 않게 글자로만 둡니다. */}
          <span className="set-value org-domain">{org.domain}</span>
        </div>
        <div className="set-row">
          <SetTitle title="회사 관리자" />
          {/* '나'는 회사 관리자가 나일 때만(서브 관리자도 관리자라 예전에는 남의 이름에 '나'가 붙었음) */}
          <span className="org-admin">{org.admin ? <>{org.admin.name}{org.admin.id === meId && <span className="me-tag">나</span>}</> : <span className="hint">아직 없어요. 앱 관리자가 정해요.</span>}</span>
        </div>
        {/* 가입 방식: 대표 회사 관리자만 고르고, 다른 사람에게는 지금 값만 글자로 보여 줍니다. 바로 가입은 이메일 인증을 하는 서버에서만 선택돼요. */}
        <div className="set-row">
          <SetTitle title="가입" desc={!canAppoint ? undefined : !autoAvailable ? '이 서버는 가입 때 이메일 인증을 하지 않아 선택할 수 없어요.'
            : autoOn ? '같은 회사 이메일 인증을 마치면 승인 없이 들어와요.' : '같은 회사 이메일로 가입하면 회사 관리자가 승인해야 들어와요.'} />
          {canAppoint
            ? <Seg cols={2} aria-label="가입 방식" value={autoOn ? 'auto' : 'org'} onChange={(v) => { if (v === 'auto' && !autoOn) setAskAuto(true); else if (v === 'org' && autoOn) setJoin(false); }} options={[
              { value: 'org', label: '회사 관리자 승인' }, { value: 'auto', label: '승인 없이 바로 가입', disabled: !autoAvailable },
            ]} />
            : <span className="set-value">{autoOn ? '이메일 인증 후 바로 가입' : '회사 관리자 승인 필요'}</span>}
        </div>
      </div>
      {askAuto && (
        <Confirm title={'승인 없이 바로 가입으로 바꿀까요?\n같은 회사 이메일 인증을 마치면 바로 들어와요. 기다리는 신청은 그대로 승인해 주세요.'} confirmLabel="바꾸기"
          onClose={() => setAskAuto(false)} onConfirm={async () => { await setJoin(true); setAskAuto(false); }} />
      )}
      {admin && <OrgAdmins org={org} onOrgRefresh={onOrgRefresh} onToast={onToast} />}
      {admin && <OrgHidden org={org} meId={meId} onOrgRefresh={onOrgRefresh} onToast={onToast} />}
      {admin && <OrgSpaces onToast={onToast} />}
      {admin && (
        <div className="user-group">
          <div className="mini-label set-title">가입 승인 대기{list?.length > 0 && <span>{list.length}</span>}</div>
          {error && <ErrorLine text={error} onRetry={!list ? load : undefined} />}
          {!list && !error && <p className="list-empty"><LoadingText /></p>}
          {list && list.length === 0 && <p className="list-empty">기다리는 신청이 없어요.<span>새 신청이 오면 여기와 왼쪽 회사 옆에 숫자로 알려요.</span></p>}
          {ask && <Confirm title={`${ask.u.name} 님의 가입 신청을 거절할까요?`} onClose={() => setAsk(null)} onConfirm={async () => { await review(ask.u, 'rejected'); setAsk(null); }} />}
          {list && list.length > 0 && (
            <ul className="user-list flat set-card">
              {list.map((u) => (
                <li key={u.id}>
                  <Avatar id={u.id} name={u.name} />
                  <span className="member-text">
                    <span className="member-name">{u.name}</span>
                    <span className="member-sub">{[u.title, u.email, u.createdAt && `${whenText(u.createdAt)} 신청`].filter(Boolean).join(' · ')}</span>
                  </span>
                  <button className="btn text sm" onClick={() => setAsk({ u })}>거절</button>
                  <BusyButton className="btn primary sm" onClick={() => review(u, 'active')}>승인</BusyButton>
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
      onToast(on ? `${u.name} 님을 구성원 목록에서 숨겼어요.` : `${u.name} 님이 구성원 목록에 다시 보여요.`);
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
        <span className="member-name">{u.name}{u.id === meId && <span className="me-tag">나</span>}</span>
        <span className="member-sub">{[u.title, u.email].filter(Boolean).join(' · ')}</span>
      </span>
    </>
  );
  return (
    <div className="user-group">
      <div className="mini-label set-title">구성원 목록에서 숨긴 계정{hidden.length > 0 && <span>{hidden.length}</span>}</div>
      <p className="hint">숨긴 계정은 워크스페이스 구성원 목록, 사람 검색, 접속 중 목록에 보이지 않아요. 로그인과 주고받은 메시지는 그대로예요.</p>
      {error && <ErrorLine text={error} />}
      <ul className="user-list flat set-card">
        {hidden.map((u) => (
          <li key={u.id}>
            {person(u)}
            {u.hidden && u.canHide !== false
              ? <BusyButton className="btn text sm" onClick={() => setHidden(u, false)}>다시 보이기</BusyButton>
              : !u.hidden && <span className="member-sub">본인이 숨김</span>}
          </li>
        ))}
        {hidden.length === 0 && <li className="list-empty">숨긴 계정이 없어요.</li>}
        {!adding && others.length > 0 && <li className="org-add-row"><button type="button" className="link-btn" onClick={() => setAdding(true)}><Icon.Plus size={14} />숨길 계정 추가</button></li>}
      </ul>
      {adding && (
        <ul className="user-list flat set-card">
          {others.map((u) => (
            <li key={u.id}>
              {person(u)}
              <button type="button" className="btn sm" onClick={() => setAsk(u)}>숨기기</button>
            </li>
          ))}
          <li className="org-add-row"><button type="button" className="link-btn" onClick={() => setAdding(false)}>닫기</button></li>
        </ul>
      )}
      {ask && <Confirm title={`${ask.name} 님을 구성원 목록에서 숨길까요?\n사람 검색과 접속 중 목록에도 안 보여요. 주고받은 메시지는 그대로예요.`} confirmLabel="숨기기"
        onClose={() => setAsk(null)} onConfirm={async () => { await setHidden(ask, true); setAsk(null); }} />}
    </div>
  );
}

// 설정 › 회사의 관리자: 회사 관리자(한 명, 앱 관리자가 정함)와 서브 관리자(여러 명, 회사 관리자가 정함). 서브 관리자도 회사 일을 똑같이 해요.
function OrgAdmins({ org, onOrgRefresh, onToast }) {
  const canAppoint = org.me?.canAppoint === true;
  const admins = Array.isArray(org.admins) ? org.admins : [];
  const others = (Array.isArray(org.members) ? org.members : []).filter((m) => !m.role);
  const [adding, setAdding] = useState(false);
  const [handoff, setHandoff] = useState(null);
  const [error, setError] = useState('');
  async function setSub(u, sub) {
    setError('');
    try {
      await window.room.orgSubAdmin(u.id, sub);
      onToast(sub ? `${u.name} 님을 서브 관리자로 정했어요.` : `${u.name} 님을 서브 관리자에서 해제했어요.`);
      setAdding(false);
      await onOrgRefresh?.();
    } catch (e) {
      setError(e.message);
    }
  }
  return (
    <div className="user-group">
      <div className="mini-label set-title">관리자{admins.length > 0 && <span>{admins.length}</span>}</div>
      <p className="hint">서브 관리자도 가입 승인과 회사 워크스페이스를 관리해요. 서브 관리자는 회사 관리자가 정해요.</p>
      {error && <ErrorLine text={error} />}
      {admins.length > 0 && (
        <ul className="user-list flat set-card">
          {admins.map((u) => (
            <li key={u.id}>
              <Avatar id={u.id} name={u.name} />
              <span className="member-text">
                <span className="member-name">{u.name}<span className="me-tag org">{u.role === 'main' ? '회사 관리자' : '서브 관리자'}</span></span>
                <span className="member-sub">{u.email}</span>
              </span>
              {canAppoint && u.role === 'sub' && <BusyButton className="btn text sm" onClick={() => setSub(u, false)}>해제</BusyButton>}
              {canAppoint && u.role === 'main' && <button className="btn text sm" onClick={() => setHandoff(u)}>대표 인계</button>}
            </li>
          ))}
          {/* 서브 관리자 추가: 관리자 카드 맨 아래 줄(+ 서브 관리자 추가) */}
          {canAppoint && !adding && <li className="org-add-row"><button type="button" className="link-btn" onClick={() => setAdding(true)}><Icon.Plus size={14} />서브 관리자 추가</button></li>}
        </ul>
      )}
      {canAppoint && adding && (
        others.length ? (
          <ul className="user-list flat set-card">
            {others.map((u) => (
              <li key={u.id}>
                <Avatar id={u.id} name={u.name} />
                <span className="member-text">
                  <span className="member-name">{u.name}</span>
                  <span className="member-sub">{[u.title, u.email].filter(Boolean).join(' · ')}</span>
                </span>
                <BusyButton className="btn primary sm" onClick={() => setSub(u, true)}>서브 관리자로</BusyButton>
              </li>
            ))}
          </ul>
        ) : <p className="list-empty">서브 관리자로 정할 수 있는 같은 회사 사람이 없어요.</p>
      )}
      {handoff && <Confirm title={`${handoff.name} 님에게 회사 대표 권한을 넘길까요?`} onClose={() => setHandoff(null)} onConfirm={async () => {
        try { await window.room.orgMainAdmin(handoff.id); onToast(`${handoff.name} 님에게 회사 대표 권한을 넘겼어요.`); setHandoff(null); await onOrgRefresh?.(); }
        catch (e) { setError(e.message); setHandoff(null); }
      }} />}
    </div>
  );
}

// 설정 › 회사의 워크스페이스: 이 회사가 가진 워크스페이스(지운 것 포함). 회사 관리자·서브 관리자가 지우고 되살려요.
// 만들기와 설정·구성원 관리는 왼쪽 위 워크스페이스 메뉴에서 해요.
function OrgSpaces({ onToast }) {
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [ask, setAsk] = useState(null); // 삭제 확인 { sp }
  const load = () => window.room.api('GET', '/api/org/spaces').then((r) => { setList(Array.isArray(r?.spaces) ? r.spaces : []); setError(''); }).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  async function act(sp, kind) {
    setError('');
    try {
      await window.room.api('POST', `/api/spaces/${sp.id}/${kind}`, kind === 'delete' ? { confirm: true } : {});
      onToast(kind === 'delete' ? `‘${sp.name}’ 워크스페이스를 삭제했어요.` : `‘${sp.name}’ 워크스페이스를 되살렸어요.`);
      await load();
    } catch (e) {
      setError(e.message);
    }
  }
  return (
    <div className="user-group">
      <div className="mini-label set-title">회사 워크스페이스{list?.length > 0 && <span>{list.length}</span>}</div>
      <p className="hint">만든 워크스페이스는 이 회사의 관리자 모두가 관리해요.</p>
      {error && <ErrorLine text={error} onRetry={!list ? load : undefined} />}
      {!list && !error && <p className="list-empty"><LoadingText /></p>}
      {list && list.length === 0 && <p className="list-empty">아직 회사 워크스페이스가 없어요.<span>왼쪽 위 워크스페이스 메뉴에서 만들 수 있어요.</span></p>}
      {ask && (
        <Confirm
          title={`‘${ask.sp.name}’ 워크스페이스를 삭제할까요?\n${ask.sp.roomCount ? `채널 ${ask.sp.roomCount}개도 함께 닫혀요. ` : ''}되살리면 그대로 돌아와요.`}
          danger confirmLabel="삭제" onClose={() => setAsk(null)} onConfirm={async () => { await act(ask.sp, 'delete'); setAsk(null); }}
        />
      )}
      {list && list.length > 0 && (
        <ul className="user-list flat set-card">
          {list.map((sp) => (
            <li key={sp.id}>
              <SpaceTile space={sp} size="md" />
              <span className="member-text">
                <span className="member-name">{sp.name}{sp.deletedAt && <span className="me-tag">삭제됨</span>}</span>
                <span className="member-sub">{[`구성원 ${sp.memberCount}명`, `채널 ${sp.roomCount}개`, sp.admins?.length ? `관리자 ${sp.admins.join(', ')}` : '관리자 없음'].join(' · ')}</span>
              </span>
              {sp.deletedAt
                ? <BusyButton className="btn text sm" onClick={() => act(sp, 'restore')}>되살리기</BusyButton>
                : <button className="btn text sm danger-text" onClick={() => setAsk({ sp })}>삭제</button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// 설정(⌘,): 왼쪽에서 항목을 고르고 오른쪽에서 바꿉니다.
// org: 방 서버의 회사 정보(GET /api/org, 옛 서버면 null, 아직 읽기 전이면 undefined). orgPending: 회사 관리자에게 온 가입 승인 대기 수.
export default function Settings({ user, serverUrl, prefs, initialTab = 'account', focusProfile = false, whatsNewDot = false, onWhatsNew, onReplaySetup, pendingUsers = 0, org, orgPending = 0, onOrgRefresh, onOrgPending, onClose, onUser, onPrefs, onLogout, onToast, onUsersChanged, onWiped, rooms = [], onRoomMute, onOpenRoomInfo, onSwitchAccount }) {
  const [tab, setTab] = useState(initialTab);
  const [accountDirty, setAccountDirty] = useState(false); // 계정 탭에 저장하지 않은 내용이 있음
  const [aiSeen, setAiSeen] = useState(initialTab === 'ai'); // AI 탭을 한 번 열었으면 다른 탭으로 옮겨도 내리지 않습니다.
  useEffect(() => { if (tab === 'ai') setAiSeen(true); }, [tab]);
  // 창을 열 때 회사 정보를 다시 읽습니다(앱 관리자가 회사 관리자를 바꿨을 수 있음).
  useEffect(() => { onOrgRefresh?.(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const showOrg = hasOrg(org);
  // 회사 탭에 있다가 회사 정보가 없어지면(공개 메일·옛 서버) 계정 탭으로 돌아갑니다.
  useEffect(() => { if (tab === 'org' && org !== undefined && !showOrg) setTab('account'); }, [tab, showOrg]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = accountDirty;
  // 설정 › 연결(서비스 봇 외부 연결, PR 8): 서버가 외부 연결을 켠 계정만. 손볼 연결 수는 왼쪽 메뉴 배지로
  const connOn = user?.features?.svcBotConnectors === true;
  const conn = useSvcConnect(connOn);
  useEffect(() => { if (tab === 'connections' && !connOn) setTab('account'); }, [tab, connOn]);
  // 왼쪽 메뉴: 묶음(개인·AI·회사와 관리·개인정보와 안전·정보)별로 나누고, 검색은 탭 이름과 그 탭의 항목 이름(keys)에서 찾습니다.
  const tabs = [
    { id: 'account', group: '개인', label: '계정', icon: <Icon.Person size={16} />, keys: '이름 직함 이메일 상태 메시지 프로필 사진 색 비밀번호 저장된 계정 계정 바꾸기 로그인한 기기 로그아웃 새 기기 로그인' },
    ...(connOn ? [{ id: 'connections', group: '개인', label: '연결', icon: <Icon.Link size={16} />, keys: '외부 연결 GitHub GitLab Jira Slack 서버 공개 주소 외부 계정 잇기 끊기' }] : []),
    { id: 'notify', group: '개인', label: '알림', icon: <Icon.Bell size={16} />, keys: '방해 금지 알림 받는 시간 키워드 시험 알림 채널별 알림 예외 알림 끈 채널 Dock 숫자 흔들기' },
    { id: 'appearance', group: '개인', label: '화면', icon: <Icon.Panel size={16} />, keys: '밝기 강조색 링크 미리보기 메시지 간격 글자 크기 미리보기' },
    { id: 'bot', group: '봇과 에이전트', label: '봇', icon: <Icon.Bot size={16} />, keys: '봇 이름 별칭 다른 사람이 내 봇 부르기 호출 사용 기록 게임 심판' },
    { id: 'rules', group: '봇과 에이전트', label: '작업 공간', icon: <Icon.Sparkle size={16} />, keys: '공유 전 확인 자동 조사 작업 흐름 자동 참여 폰 승인 질문 조사 한도 사용량 경고 에이전트 설정 ACP 남의 글' },
    { id: 'ai', group: '봇과 에이전트', label: '에이전트 연결', icon: <Icon.Plug size={16} />, keys: 'Claude Codex Kiro 기본 플랫폼 모델 승인 방식 작업 폴더 MCP 도구' },
    ...(showOrg ? [{ id: 'org', group: '회사와 관리', label: '회사', icon: <Icon.Building size={16} />, keys: '회사 도메인 관리자 가입 승인 워크스페이스' }] : []),
    ...(user.isAdmin ? [{ id: 'users', group: '회사와 관리', admin: true, label: '사용자 관리', icon: <Icon.People size={16} />, keys: '사용자 승인 사용 중지 관리자 임시 비밀번호 감사 기록 서버 상태' }, { id: 'feedback', group: '회사와 관리', admin: true, label: '개선 요청', icon: <Icon.Megaphone size={16} />, keys: '의견 개선 요청' }] : []),
    ...(user.isAdmin && user.moderationReports === true ? [{ id: 'moderation', group: '회사와 관리', admin: true, label: '신고 관리', icon: <Icon.Shield size={16} />, keys: '신고 처리' }] : []),
    ...(user.userBlocks === true ? [{ id: 'blocked', group: '개인정보와 안전', label: '차단한 사용자', icon: <Icon.Lock size={16} />, keys: '차단 해제' }] : []),
    ...(user.moderationReports === true ? [{ id: 'reports', group: '개인정보와 안전', label: '내 신고', icon: <Icon.Flag size={16} />, keys: '신고 기록' }] : []),
    { id: 'about', group: '앱', label: '앱 정보', icon: <Icon.Info size={16} />, keys: `버전 ${onWhatsNew ? '릴리스 노트 새 소식 ' : ''}업데이트 확인 오픈소스 고지 사용권 기록 폴더 고객 지원 개인정보처리방침 이용약관 이 Mac 자료 삭제` },
  ];
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const shownTabs = q ? tabs.filter((t) => `${t.label} ${t.keys}`.toLowerCase().includes(q)) : tabs;
  const groups = [...new Set(shownTabs.map((t) => t.group))];
  // 고른 메뉴의 흰 타일이 위아래로 미끄러져 옮겨 가요(lib/slideThumb.js). 검색에 걸러져 안 보이면 숨어요.
  const nav = useRef(null);
  useSlideThumb(nav, { item: '.set-tab.on', variant: 'nav' });
  return (
    // 설정은 팝업 창이 아니라 앱 화면 전체가 넘어가는 페이지입니다(Codex 처럼). 왼쪽 위 [앱으로 돌아가기]·Esc 로 원래 화면으로 돌아옵니다.
    <FullPage className="settings" label="설정" onClose={onClose} lockEscape={dirty}>
      <nav ref={nav} className="set-nav" aria-label="설정 메뉴">
        <button type="button" className="set-back" onClick={onClose}><Icon.Left size={16} />앱으로 돌아가기<kbd className="kbd">esc</kbd></button>
        {/* 프로필 카드: 누르면 계정 탭 */}
        <button type="button" className="set-profile" onClick={() => setTab('account')}>
          <Avatar id={user.id} name={user.name} />
          <span className="set-profile-text"><b>{user.name}</b><span>{user.email}</span></span>
        </button>
        <label className="set-search">
          <Icon.Search size={14} />
          <input value={query} placeholder="설정 검색" aria-label="설정 검색" onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === 'Enter' && shownTabs[0]) { e.preventDefault(); setTab(shownTabs[0].id); }
              if (e.key === 'Escape' && query) { e.stopPropagation(); setQuery(''); }
            }} />
        </label>
        {groups.map((g) => (
          <div key={g} className="set-nav-group" role="group" aria-label={g}>
            <div className="set-nav-title">{g}</div>
            {shownTabs.filter((t) => t.group === g).map((t) => (
              <button key={t.id} className={`set-tab${tab === t.id ? ' on' : ''}`} aria-current={tab === t.id ? 'page' : undefined} data-autofocus={tab === t.id || undefined} onClick={() => setTab(t.id)}>{t.icon}{t.label}{t.admin && <span className="set-adm" title="관리자에게만 보여요"><Icon.Shield size={11} /></span>}{t.id === 'users' && pendingUsers > 0 && <span className="badge accent">{pendingUsers}</span>}{t.id === 'org' && orgPending > 0 && <span className="badge accent">{orgPending}</span>}{t.id === 'connections' && conn.needs > 0 && <span className="badge warn">{conn.needs}</span>}{t.id === 'about' && whatsNewDot && onWhatsNew && <Dot tone="accent" />}</button>
            ))}
          </div>
        ))}
        {!shownTabs.length && <p className="set-nav-empty">‘{query.trim()}’에 맞는 설정이 없어요.</p>}
      </nav>
      <div className="set-main">
        <div className="set-toolbar" aria-hidden="true" />
        <div className="set-body">
          <span className="set-tile" aria-hidden="true">{tabs.find((t) => t.id === tab)?.icon}</span>
          {tabs.find((t) => t.id === tab)?.admin && <span className="set-adminpill"><Icon.Shield size={11} />관리자에게만 보여요</span>}
          {/* 계정 탭은 다른 탭으로 옮겨도 내려가지 않게 숨겨 둡니다(저장하지 않은 프로필이 사라지지 않게). */}
          <div className="set-pane" hidden={tab !== 'account'}><Account user={user} onUser={onUser} onLogout={onLogout} onToast={onToast} focusProfile={focusProfile} onDirty={setAccountDirty} onSwitchAccount={onSwitchAccount} /></div>
          {/* AI 탭도 처음 연 뒤에는 숨겨 두기만 합니다(MCP 서버 추가 칸에 쓰던 내용이 사라지지 않게). */}
          {(aiSeen || tab === 'ai') && <div className="set-pane" hidden={tab !== 'ai'}><Ai prefs={prefs} onPrefs={onPrefs} onToast={onToast} shown={tab === 'ai'} /></div>}
          {tab === 'connections' && connOn && <SettingsConnections conn={conn} onToast={onToast} />}
          {tab === 'bot' && <BotSettings user={user} prefs={prefs} onPrefs={onPrefs} onToast={onToast} />}
          {tab === 'rules' && <AiRules prefs={prefs} onPrefs={onPrefs} />}
          {tab === 'rules' && <LeftoverWorkspaces onToast={onToast} />}
          {tab === 'appearance' && <Appearance prefs={prefs} onPrefs={onPrefs} user={user} />}
          {tab === 'about' && <About whatsNewDot={whatsNewDot} onWhatsNew={onWhatsNew} onWiped={onWiped} onToast={onToast} />}
          {tab === 'notify' && <Notify prefs={prefs} onPrefs={onPrefs} rooms={rooms} onRoomMute={onRoomMute} onOpenRoomInfo={onOpenRoomInfo} onToast={onToast} />}
          {tab === 'org' && showOrg && <Org org={org} meId={user?.id} orgPending={orgPending} onOrgPending={onOrgPending} onOrgRefresh={onOrgRefresh} onToast={onToast} />}
          {tab === 'feedback' && user.isAdmin && <FeedbackAdmin onToast={onToast} />}
          {tab === 'reports' && user.moderationReports === true && <><h2>내 신고</h2><p className="set-sub">내가 신고한 메시지·사용자와 처리 결과를 봐요.</p><ReportHistory api={window.room.api} /></>}
          {tab === 'blocked' && user.userBlocks === true && <><h2>차단한 사용자</h2><p className="set-sub">차단한 사람의 메시지와 알림은 내게 보이지 않아요.</p><BlockedUsers api={window.room.api} /></>}
          {tab === 'moderation' && user.isAdmin && user.moderationReports === true && <><h2>신고 관리</h2><p className="set-sub">들어온 신고를 확인하고 처리 상태를 바꿔요.</p><ReportHistory api={window.room.api} admin /></>}
          {tab === 'users' && <Users me={user} pendingUsers={pendingUsers} onToast={onToast} onChanged={onUsersChanged} />}
          {/* 서버 상태(경고·마지막 DB 사본)는 서버 관리자가 보는 사용자 관리 아래에 둡니다(주소는 보여 주지 않음). 설정 검색의 "서버 상태"가 이 탭으로 와요. */}
          {tab === 'users' && user.isAdmin && <ServerHealth serverUrl={serverUrl} />}
        </div>
      </div>
    </FullPage>
  );
}

// 메시지 보기 요청: 다른 구성원이 열쇠를 요청했는데 자동으로 건넬 수 없어 내 확인을 기다리는 것. 기다리는 요청이 있을 때만 보입니다.
// 여기서는 창을 열기만 하고, 건네주기·거절은 그 창(메인 프로세스가 띄움)에서 합니다.
function ReplacementRequests() {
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
    <h3>새 기기 로그인 요청</h3>
    <div className="set-group">
      <p className="set-desc">본인이 직접 시작한 경우에만 승인하세요. 승인하면 새 기기에서 로그인을 이어 갈 수 있어요.</p>
      {problem && <p className="error-text" role="alert">{problem}</p>}
      {requests.map(request => (
        <div className="user-row" key={request.requestId}>
          <div>{request.device || '알 수 없는 기기'}</div>
          <BusyButton className="btn sm" disabled={!!busyId} busy={busyId === request.requestId} onClick={() => decide(request.requestId, true)}>승인</BusyButton>
          <BusyButton className="btn sm text" disabled={!!busyId} onClick={() => decide(request.requestId, false)}>거절</BusyButton>
        </div>
      ))}
    </div>
  </>;
}

function KeyAsks() {
  const [asks, setAsks] = useState([]);
  useEffect(() => {
    window.room.keyAsks?.().then((list) => setAsks(list || [])).catch(() => {});
    return window.room.onKeyAsks?.((list) => setAsks(list || []));
  }, []);
  if (!asks.length) return null;
  return (
    <>
      <h3>메시지 보기 요청</h3>
      <div className="set-group">
        <p className="set-desc">승인할 수 있는 요청은 앱의 확인 창에서 내용을 살펴보세요.</p>
        {asks.map((a) => (
          <div className="user-row" key={a.id}>
            <div>
              <div>{a.title}</div>
              {a.detail && <p className="set-desc">{a.detail}</p>}
            </div>
            <BusyButton className="btn sm" disabled={a.busy || ['seen', 'changed'].includes(a.reason)} title={['seen', 'changed'].includes(a.reason) ? '그 구성원이 계정 확인을 마치면 자동으로 처리돼요.' : a.busy ? '다른 확인 창을 먼저 처리해 주세요.' : undefined} onClick={() => window.room.keyAskOpen(a.id).catch(() => {})}>{['seen', 'changed'].includes(a.reason) ? '기다리는 중' : a.open ? '확인 창 보기' : a.busy ? '다른 확인 중' : '확인'}</BusyButton>
          </div>
        ))}
      </div>
    </>
  );
}

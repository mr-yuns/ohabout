import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Ico } from '@app/components/authParts.jsx';
import { ColorWell } from '@app/components/ColorWell.jsx';
import { ACCENT_PRESETS, DEFAULT_CUSTOM_ACCENT, applyAccent } from '@core/accent.mjs';
import { longestWord } from './textSize.js';
import { cleanTheme } from '@core/settings.mjs';
import { PHONE_FLOWS } from '@core/onboarding.mjs';
import { seenName } from '@core/nameRule.mjs';
import { MBrand, MSpin } from './brand.jsx';
import { useT } from '@app/lib/i18n.jsx';
import { cardName, nameMissing, ownName, ownTitle, profileBody, profileChanges, useFollowProfile, useProfilePrivacy } from '@app/lib/profileEdit.js';
import { Avatar, AvatarColors, LoadFail, SlideGroup, errorText, putPhoto } from './parts.jsx';
import AiConsentSettings from './AiConsentSettings.jsx';
import ProfileOpen, { Redraw } from './ProfileOpen.jsx';
import { usePhotoPicker } from './AccountPhoto.jsx';
import { haptic } from './haptics.js';
import { useNoMacYet } from './macWhy.js';
import { useTopBackdrop } from './topBackdrop.js';
import { pushBlocked } from '../bridge/push.js';
import { phoneSettings } from '../bridge/recentPhotos.js';
import './setupm.css';

// 폰의 처음 설정: 알림 안내(왜 필요한지 먼저 보이고, [알림 켜기]를 누르면 그때 iOS 권한 창) → 프로필 → 화면 → 알림 → 에이전트 동의(선택).
// 새 폰에서 이미 끝낸 계정이면 알림 안내만(flow 'device'). 프로필·화면은 계정에 저장해 Mac 과 함께 써요. 판단은 core/onboarding.mjs, 진행 기록은 MobileApp.jsx.
const modes = (t) => [['system', t('mobile.setup.sysMode'), 's'], ['light', t('settings.mode.light'), 'l'], ['dark', t('settings.mode.dark'), 'd']];
const demo = (t) => [[t('onboarding.pv.lunch'), t('mobile.setup.demoMsg1'), t('mobile.setup.ago3')], [t('settings.look.room'), t('mobile.setup.demoMsg2'), t('auth.brand.oneMinAgo')], ['Claude Code', t('mobile.setup.demoMsg3'), t('onboarding.pv.now')]];
const bullets = (t) => [['at', 't0', t('mobile.setup.bul1')], ['shield', 't2', t('mobile.setup.bul2')], ['laptop', 't1', t('mobile.me.pushDefer')]];
const permSub = (t) => ({ denied: t('mobile.setup.permDenied') });
const accountTone = (id) => (Number(id) || 0) % 6;

export default function Setup({ room, rooms, spaces, spaceId, listError, reloadList, push, user, shared, setShared, flow, step, onUser, onProgress, onFinish, toast, phoneSettings: device = phoneSettings }) {
  const { t } = useT();
  // 아는 Mac 이 없으면(쓴 적이 없거나 목록을 아직 받지 못함) 보낼 에이전트가 없어 '에이전트에 보내는 자료'(늘 마지막) 단계를 빼요. 나중에 Mac 을 연결하면 처음 보낼 때 물어요(AiConsentPrompt.jsx).
  // 보고 있는 단계는 그사이 Mac 이 로그아웃해도 치우지 않아요.
  const full = PHONE_FLOWS[flow] || PHONE_FLOWS.full;
  const noMac = useNoMacYet(room.remote);
  const [state, setState] = useState(() => ({ i: Math.max(0, full.indexOf(step) - (noMac && step === 'consent' ? 1 : 0)), name: ownName(user), title: ownTitle(user), tone: Number.isInteger(user?.tone) ? user.tone : null, busy: '', error: '', prefs: null }));
  const list = noMac && full[state.i] !== 'consent' ? full.filter((s) => s !== 'consent') : full;
  const now = useRef(state); // 지금 값: 저장을 기다리는 사이 이어 쓴 글도 볼 수 있게(state 는 누른 순간의 값)
  const patch = (p) => { now.current = { ...now.current, ...(typeof p === 'function' ? p(now.current) : p) }; setState(now.current); };
  // 열어 둔 사이 다른 기기에서 이름·직무·색을 바꾸면 손대지 않은 칸은 새 값으로(그대로 두면 [다음]이 옛 값으로 되돌려요, Mac 처음 설정과 같음)
  const setField = (k) => (f) => patch((c) => ({ [k]: f(c[k]) }));
  const followProfile = useFollowProfile(user, { name: setField('name'), title: setField('title'), tone: setField('tone') });
  const typedProfile = profileChanges({ name: seenName(state.name) || ownName(user), title: state.title, tone: state.tone }, user);
  const privacy = useProfilePrivacy(user, { patch: (body) => { patch({ error: '' }); return room.api('PATCH', '/api/me', body); }, onUser: (u) => onUser?.(u), onError: (e) => patch({ error: errorText(e) }), edit: { changes: typedProfile, take: followProfile } });
  // 프로필 사진(Mac 처음 설정·설정 › 계정과 같은 값): 고르면 둥근 틀에서 맞추고, [다음]을 누를 때 이름·직함·색과 함께 저장해요.
  const [pickPhoto, photoNode] = usePhotoPicker({ onPick: (photo) => patch({ photo, error: '' }), onError: (error) => patch({ error }) });
  const [perm, setPerm] = useState(push?.permission || '');
  useEffect(() => { setPerm(push?.permission || ''); return push?.watch?.((_, p) => setPerm(p || '')); }, [push]);
  const [savingConsent, setSavingConsent] = useState(false);
  // 첫 단계(알림 안내)에서 켰는지: 그 뒤 알림 단계에서는 켜기 스위치를 다시 보이지 않아요.
  const [pushOnAlready, setPushOnAlready] = useState(false);
  const key = list[state.i] || list[0];
  // 단계가 바뀌면 맨 위부터: 같은 화면 틀(main)을 다시 써서, 짧은 폰에서 [다음]까지 내려 누르면 다음 단계도 내려간 채로 열려 제목이 가려졌어요(r9).
  const stepsRef = useRef(null);
  useLayoutEffect(() => { if (stepsRef.current) stepsRef.current.scrollTop = 0; }, [key]);
  useTopBackdrop(stepsRef, key === 'push'); // 상태 막대 자리 판(로그인 전 화면과 같음, authm.css)
  const k = list.indexOf(key); // push 는 0, 프로필 1, 화면 2, 알림 3, 동의 4
  const theme = cleanTheme(shared?.theme);
  const toneNow = state.tone ?? accountTone(user?.id);
  const hidden = privacy?.on === true; // 비공개면 임시 이름과 색만
  const name = hidden ? cardName(user) : seenName(state.name) || ownName(user) || t('settings.users.me');
  // 저장을 기다리는 사이 [건너뛰기]·[뒤로]로 떠났는지: 떠났으면 누른 순간의 것까지만 저장해요(Mac 처음 설정과 같음)
  const visit = useRef(0);
  useEffect(() => () => { visit.current += 1; }, []);
  const go = (i, done, info) => { visit.current += 1; patch({ i, error: '' }); onProgress?.({ step: list[i], done, info }); };
  const next = (done, info) => (state.i + 1 < list.length ? go(state.i + 1, done, info) : onFinish?.(false, done, info));

  // 알림 안내: 이때 처음 권한을 묻습니다.
  async function allow() {
    patch({ busy: 'allow' });
    let granted = false;
    try { granted = (await push?.allow?.()) === 'granted'; } catch (e) { console.error('[setup] push permission failed', e?.message || e); }
    patch({ busy: '' });
    if (push?.permission === 'unsupported') granted = false;
    if (granted) setPushOnAlready(true);
    next('push', { push: granted });
  }
  // [다음]에서 저장. 저장하는 사이 이 단계에 남아 이어 쓴 것이 있으면 그것까지 저장하고 넘어가요. 그사이 비운 이름은 저장된 이름으로 되채워요(Mac 처음 설정과 같음).
  async function saveProfile() {
    if (now.current.busy === 'profile') return undefined;
    const at = visit.current;
    const here = () => visit.current === at;
    for (let saved = user; ;) {
      const { name: typed, title, tone, photo } = now.current;
      const changes = profileChanges({ name: seenName(typed) || ownName(saved), title, tone }, saved); // 바꾼 칸만(다른 기기에서 고친 값을 되돌리지 않게)
      if (!Object.keys(changes).length && photo === undefined) { patch({ busy: '', ...(seenName(typed) ? {} : { name: ownName(saved) }) }); return next('profile'); }
      patch({ busy: 'profile', error: '' });
      try {
        saved = (await room.api('PATCH', '/api/me', profileBody(saved, changes, photo))).user;
      } catch (e) {
        if (!here()) toast?.(errorText(e), 'bad');
        return patch({ busy: '', ...(here() ? { error: errorText(e) } : {}) });
      }
      if (photo) putPhoto(saved.id, saved.photoV, photo);
      followProfile(saved, changes); // 서버가 정리해 저장한 값으로
      onUser?.(saved);
      patch((c) => (c.photo === photo ? { photo: undefined } : {}));
      if (!here()) return patch({ busy: '' });
    }
  }
  // 알림 설정: 서버의 폰 알림 설정(Me.jsx 의 폰 알림과 같은 값)
  const loadPrefs = () => room.api('GET', '/api/me/push-prefs').then((r) => patch({ prefs: r.prefs, error: '' }), (e) => patch({ error: errorText(e) }));
  useEffect(() => { if (key === 'notify' && !state.prefs) void loadPrefs(); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  // 폰 알림 받기: 권한이 없으면(아직 묻지 않음·거부) 서버 값이 켜짐이어도 꺼진 모습으로 보이고, 켤 때 iOS 권한 창을 띄워요.
  // 허용하지 않았으면 서버 값은 그대로 둬요(나중에 설정 앱에서 허용하면 바로 받게).
  // 거부했으면 iPhone 설정의 이 앱 화면을 여는 줄이 나와요. 거기서 켜고 돌아오면 다시 누르지 않아도 켜져요(설정 › 폰 알림과 같음).
  const canOpen = device.can();
  const wantOn = useRef(false);
  const openSettings = () => { haptic('tap'); wantOn.current = true; device.open().catch(() => toast?.(t('mobile.photos.settingsFailed'), 'bad')); };
  useEffect(() => {
    if (!wantOn.current || perm !== 'granted' || !state.prefs) return;
    wantOn.current = false;
    if (!state.prefs.enabled) void savePrefs({ enabled: true });
  }, [perm, state.prefs]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggleEnabled = async (v) => {
    if (v && pushBlocked(perm)) {
      patch({ busy: 'allow' });
      let granted = false;
      try { granted = (await push.allow()) === 'granted'; } catch (e) { console.error('[setup] push permission failed', e?.message || e); }
      patch({ busy: '' });
      if (!granted) wantOn.current = true;
      return granted && !state.prefs.enabled ? savePrefs({ enabled: true }) : undefined;
    }
    return savePrefs({ enabled: v });
  };
  const savePrefs = async (p) => {
    const before = state.prefs;
    patch({ prefs: { ...before, ...p } });
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const out = await room.api('PATCH', '/api/me/push-prefs', { ...p, ...(tz ? { tz } : {}) });
      patch({ prefs: out.prefs });
    } catch (e) { patch({ prefs: before }); toast?.(errorText(e), 'bad'); }
  };
  const swatches = [...ACCENT_PRESETS.map((a) => ({ value: a.value, label: t(`settings.accent.${a.value}`) })), { value: 'custom', label: t('settings.accent.custom') }];
  const setTheme = (p) => { haptic('select'); setShared?.('theme', { ...theme, ...p }); };

  if (key === 'push') return (
    <main className="m-auth m-setup" aria-label={t('mobile.setup.pushAria')}>
      <div className="m-pushdemo">{demo(t).map(([dt, p, tm], i) => <div className="pn" style={{ '--k': i }} key={dt}><span className="ni"><MBrand sm /></span><b>{dt}</b><time>{tm}</time><p>{p}</p></div>)}</div>
      <h1 className="m-pushh">{t('mobile.setup.pushTitle')}</h1>
      <div className="m-bul">{bullets(t).map(([ic, tone, bt]) => <div key={bt}><span className="ic" style={{ background: `var(--${tone}-bg)`, color: `var(--${tone}-ink)` }}><Ico n={ic} s={16} /></span><span>{bt}</span></div>)}</div>
      <div className="grow" />
      <button type="button" className={`btn primary lg wide${state.busy ? ' busy' : ''}`} onClick={allow}>{state.busy ? <><MSpin />{t('mobile.setup.turningOn')}</> : t('mobile.me.pushAllow')}</button>
      <button type="button" className="btn text lg wide" disabled={!!state.busy} onClick={() => next('push', { push: false })}>{t('onboarding.later')}</button>
    </main>
  );

  const bars = (
    <div className="step"><span className="bars">{list.slice(1).map((step, i) => <i key={step} className={i < k ? 'on' : ''} />)}</span><span>{t('mobile.setup.stepN', { k, total: list.length - 1 })}</span></div>
  );
  return (
    <main ref={stepsRef} className="m-auth m-setup" data-kb-restore aria-label={t('mobile.setup.stepN', { k, total: list.length - 1 })}>
      <div className="top" style={{ justifyContent: 'space-between' }}>
        {state.i > 1 ? <button type="button" className="icon-btn m-backb" data-back disabled={savingConsent} aria-label={t('mobile.parts.back')} onClick={() => go(state.i - 1)}><Ico n="back" s={24} /></button> : <span />}
        <button type="button" className="m-link" disabled={savingConsent} style={{ padding: '0 12px' }} onClick={() => { visit.current += 1; onFinish?.(true); }}>{t('onboarding.skip')}</button>
      </div>
      {bars}
      {key === 'profile' && <>
        <h1>{t('onboarding.steps.profile.label')}</h1>
        <div className="m-avpick">
          {hidden ? <Avatar id={user?.id} name={name} tone={toneNow} photo="" preview size="xl" /> : <button type="button" className="m-avbtn" onClick={() => { haptic('tap'); pickPhoto(); }} aria-label={t('account.profile.pickPhoto')}>
            <Avatar id={user?.id} name={name} tone={toneNow} photoV={user?.photoV} photo={state.photo} preview size="xl" />
            <span className="m-avcam" aria-hidden="true"><Ico n="plus" s={14} /></span>
          </button>}
          <AvatarColors value={toneNow} onChange={(tone) => patch({ tone })} /></div>
        {photoNode}
        <div className="flds">
          <ProfileOpen privacy={privacy} />
          {hidden ? <div className="profile-shut"><label className="m-fld"><span>{t('account.profile.name')}</span><input className="m-in" value={privacy.alias} readOnly /></label><Redraw privacy={privacy} /></div> : <label className="m-fld"><span>{t('account.profile.name')}</span><input className="m-in" value={state.name} maxLength={30} autoComplete="name" onChange={(e) => patch({ name: e.target.value })} /></label>}
          <label className="m-fld"><span>{t('auth.login.jobTitle')} <small className="m-opt">{t('ui.optional')}</small></span><input className="m-in" value={hidden ? '' : state.title} disabled={hidden} maxLength={30} placeholder={hidden ? '' : t('mobile.setup.titlePh')} autoComplete="organization-title" onChange={(e) => patch({ title: e.target.value })} /></label>
        </div>
        {state.error && <p className="m-err" role="alert"><Ico n="info" s={16} />{state.error}</p>}
      </>}
      {key === 'look' && <>
        <h1>{t('onboarding.steps.look.label')}</h1>
        <p className="lead">{t('mobile.setup.lookLead')}</p>
        <div className="m-fld"><span>{t('onboarding.look.brightness')}</span>
          <SlideGroup variant="ring" item=":scope > .on > .m-pv" className="m-modes" role="radiogroup" aria-label={t('onboarding.look.brightness')}>{modes(t).map(([v, l, c]) => <button key={v} type="button" role="radio" aria-checked={theme.mode === v} className={theme.mode === v ? 'on' : ''} onClick={() => setTheme({ mode: v })}><span className={`m-pv ${c}`}><i /><i /><i style={{ width: '70%' }} /><i style={{ width: '40%' }} /></span><span>{l}</span></button>)}</SlideGroup></div>
        <div className="m-fld" style={{ marginTop: 20 }}><span>{t('settings.accent.label')}</span>
          <div className="m-grp"><div className="m-swatch" style={{ '--word': longestWord(swatches.map((a) => a.label)) }} role="radiogroup" aria-label={t('settings.accent.label')}>{swatches.map((a) => (a.value === 'custom' ? <label key={a.value} className={theme.accent === a.value ? 'on' : ''}><span className="dot custom" style={{ '--c': theme.custom || DEFAULT_CUSTOM_ACCENT }}><Ico n="check" s={16} /></span><span aria-hidden="true">{a.label}</span><ColorWell value={theme.custom || DEFAULT_CUSTOM_ACCENT} picked={!!theme.custom} role="radio" aria-checked={theme.accent === a.value} aria-label={a.label} onPreview={(hex) => applyAccent(document.documentElement, 'custom', hex)} onCancel={() => applyAccent(document.documentElement, theme.accent, theme.custom)} onPick={(custom) => { if (theme.accent !== 'custom' || theme.custom !== custom) setTheme({ accent: 'custom', custom }); }} /></label> : <button key={a.value} type="button" role="radio" aria-checked={theme.accent === a.value} className={theme.accent === a.value ? 'on' : ''} aria-label={a.label} onClick={() => setTheme({ accent: a.value })}><span className="dot" style={{ background: `var(--sw-${a.value})` }}><Ico n="check" s={16} /></span>{a.label}</button>))}</div></div>
        </div>
      </>}
      {key === 'notify' && <>
        <h1>{t('onboarding.steps.notify.label')}</h1>
        {!state.prefs && !state.error && <div className="m-wait"><MSpin />{t('common.loading')}</div>}
        {state.error && !state.prefs && <LoadFail onRetry={loadPrefs} />}
        {state.prefs && <>
          {/* 첫 단계에서 이미 알림을 켰으면 다시 묻지 않고 '무엇을 받을지' 만(U-074) */}
          {pushOnAlready ? null : <div className="m-grp" style={{ marginBottom: 6 }}>
            {perm === 'denied' && canOpen ? <button type="button" className="m-row" onClick={openSettings}><span className="tx">{t('mobile.me.pushState.denied')}</span><span className="m-act">{t('mobile.photos.settings')}</span></button> : null}
            <Row title={t('mobile.me.pushReceive')} sub={canOpen ? null : permSub(t)[perm]} on={state.prefs.enabled && !pushBlocked(perm)} disabled={state.busy === 'allow'} onChange={toggleEnabled} /></div>}
          <div className="m-grph">{t('mobile.me.pushWhat')}</div>
          <div className="m-grp"><Pick title={t('mobile.me.pushImportant')} sub={t('mobile.me.pushImportantHint')} on={state.prefs.scope !== 'all'} onPick={() => savePrefs({ scope: 'important' })} /><Pick title={t('mobile.me.pushAll')} on={state.prefs.scope === 'all'} onPick={() => savePrefs({ scope: 'all' })} /></div>
          <div className="m-grp" style={{ marginTop: 14 }}><Row title={t('mobile.me.pushDefer')} sub={t('mobile.me.pushDeferHint')} on={state.prefs.deferToMac} onChange={(v) => savePrefs({ deferToMac: v })} /></div>
        </>}
      </>}
      {key === 'consent' && <>
        <h1>{t('composer.consent.heading')}</h1>
        <p className="lead">{t('mobile.setup.consentLead')}</p>
        {listError ? <LoadFail onRetry={() => reloadList()} /> :
          <AiConsentSettings session={room} user={user} rooms={rooms} spaces={spaces} spaceId={spaceId} workspaceOnly onSaving={setSavingConsent} />}
      </>}
      <div className="grow" />
      <div className="m-foot">
        <button type="button" className={`btn primary lg wide${state.busy === 'profile' ? ' busy' : ''}`} disabled={savingConsent || (key === 'profile' && nameMissing(state.name, user))} onClick={key === 'profile' ? saveProfile : () => next(key)}>{state.busy === 'profile' ? <><MSpin />{t('settings.bot.saving')}</> : key === list.at(-1) ? t('onboarding.start') : t('onboarding.next')}</button>
      </div>
    </main>
  );
}

const Row = ({ title, sub, on, onChange, disabled = false }) => (
  <label className="m-row"><span className="tx">{title}{sub ? <small>{sub}</small> : null}</span>
    <input type="checkbox" role="switch" className="switch" checked={!!on} disabled={disabled} onChange={(e) => { haptic('select'); onChange(e.target.checked); }} /></label>
);
const Pick = ({ title, sub, on, onPick }) => (
  <button type="button" role="radio" aria-checked={on} className="m-row m-pick" onClick={() => { haptic('select'); onPick(); }}><span className="tx">{title}{sub ? <small>{sub}</small> : null}</span>{on ? <span className="ck"><Ico n="check" s={18} /></span> : null}</button>
);

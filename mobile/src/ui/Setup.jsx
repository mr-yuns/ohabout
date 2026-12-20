import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Ico } from '@app/components/authParts.jsx';
import { ACCENT_PRESETS, DEFAULT_CUSTOM_ACCENT } from '@core/accent.mjs';
import { cleanTheme } from '@core/settings.mjs';
import { PHONE_FLOWS } from '@core/onboarding.mjs';
import { MBrand, MSpin } from './brand.jsx';
import { useT } from '@app/lib/i18n.jsx';
import { Avatar, AvatarColors, Busy, SlideGroup, errorText, putPhoto } from './parts.jsx';
import AiConsentSettings from './AiConsentSettings.jsx';
import { usePhotoPicker } from './AccountPhoto.jsx';
import { haptic } from './haptics.js';
import { useTopBackdrop } from './topBackdrop.js';
import './setupm.css';

// 폰의 처음 설정: 알림 안내(왜 필요한지 먼저 보이고, [알림 켜기]를 누르면 그때 iOS 권한 창) → 프로필 → 화면 → 알림 → 에이전트 동의(선택).
// 새 폰에서 이미 끝낸 계정이면 알림 안내만(flow 'device'). 프로필·화면은 계정에 저장해 Mac 과 함께 써요. 판단은 core/onboarding.mjs, 진행 기록은 MobileApp.jsx.
const modes = (t) => [['system', t('mobile.setup.sysMode'), 's'], ['light', t('settings.mode.light'), 'l'], ['dark', t('settings.mode.dark'), 'd']];
const demo = (t) => [[t('onboarding.pv.lunch'), t('mobile.setup.demoMsg1'), t('mobile.setup.ago3')], [t('settings.look.room'), t('mobile.setup.demoMsg2'), t('auth.brand.oneMinAgo')], ['Claude Code', t('mobile.setup.demoMsg3'), t('onboarding.pv.now')]];
const bullets = (t) => [['at', 't0', t('mobile.setup.bul1'), t('mobile.setup.bul1d')], ['shield', 't2', t('mobile.setup.bul2'), t('mobile.setup.bul2d')], ['laptop', 't1', t('mobile.me.pushDefer'), t('mobile.me.pushDeferHint')]];
const permSub = (t) => ({ prompt: t('mobile.setup.permPrompt'), denied: t('mobile.setup.permDenied') });
const accountTone = (id) => (Number(id) || 0) % 6;

export default function Setup({ room, rooms, spaces, spaceId, listError, reloadList, push, user, shared, setShared, flow, step, onUser, onProgress, onFinish, toast }) {
  const { t } = useT();
  const list = PHONE_FLOWS[flow] || PHONE_FLOWS.full;
  const [state, setState] = useState(() => ({ i: Math.max(0, list.indexOf(step)), name: user?.name || '', title: user?.title || '', tone: Number.isInteger(user?.tone) ? user.tone : null, busy: '', error: '', prefs: null }));
  const patch = (p) => setState((c) => ({ ...c, ...p }));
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
  const name = state.name.trim() || user?.name || t('settings.users.me');
  const go = (i, done, info) => { patch({ i, error: '' }); onProgress?.({ step: list[i], done, info }); };
  const next = (done, info) => (state.i + 1 < list.length ? go(state.i + 1, done, info) : onFinish?.(false, done, info));

  // 알림 안내: 이때 처음 권한을 묻습니다.
  async function allow() {
    patch({ busy: 'allow' });
    let granted = false;
    try { granted = (await push?.allow?.()) === 'granted'; } catch { granted = false; }
    patch({ busy: '' });
    if (push?.permission === 'unsupported') granted = false;
    else toast?.(granted ? t('mobile.me.pushState.registered') : t('mobile.setup.permDeniedToast'), granted ? 'ok' : 'bad');
    if (granted) setPushOnAlready(true);
    next('push', { push: granted });
  }
  async function saveProfile() {
    const changed = state.name.trim() !== (user?.name || '') || state.title.trim() !== (user?.title || '') || state.tone !== (Number.isInteger(user?.tone) ? user.tone : null) || state.photo !== undefined;
    if (!changed) return next('profile');
    patch({ busy: 'profile', error: '' });
    try {
      const out = await room.api('PATCH', '/api/me', { name: state.name.trim() || user?.name, title: state.title.trim(), tone: state.tone, ...(state.photo !== undefined ? { photo: state.photo } : {}) });
      if (state.photo) putPhoto(out.user.id, out.user.photoV, state.photo);
      patch({ photo: undefined });
      onUser?.(out.user);
      patch({ busy: '' });
      next('profile');
    } catch (e) { patch({ busy: '', error: errorText(e) }); }
  }
  // 알림 설정: 서버의 폰 알림 설정(Me.jsx 의 폰 알림과 같은 값)
  useEffect(() => {
    if (key !== 'notify' || state.prefs) return undefined;
    let alive = true;
    room.api('GET', '/api/me/push-prefs').then((r) => { if (alive) patch({ prefs: r.prefs }); }).catch((e) => { if (alive) patch({ error: errorText(e) }); });
    return () => { alive = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  // 폰 알림 받기: 아직 권한을 묻지 않은 폰(알림 안내에서 [나중에])은 켤 때 iOS 권한 창을 처음 띄우고, 허용했을 때만 켜진 채로 둬요.
  const toggleEnabled = async (v) => {
    if (v && push?.permission === 'prompt') {
      patch({ busy: 'allow' });
      let granted = false;
      try { granted = (await push.allow()) === 'granted'; } catch { granted = false; }
      patch({ busy: '' });
      toast?.(granted ? t('mobile.me.pushState.registered') : t('mobile.setup.permDeniedToast'), granted ? 'ok' : 'bad');
      return savePrefs({ enabled: granted });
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
  const swatches = [...ACCENT_PRESETS.map((a) => ({ value: a.value, label: t(`settings.accent.${a.value}`) })), { value: 'custom', label: t('mobile.me.accentCustom') }];
  const setTheme = (p) => { haptic('select'); setShared?.('theme', { ...theme, ...p, ...(p.accent === 'custom' && !theme.custom ? { custom: DEFAULT_CUSTOM_ACCENT } : {}) }); };

  if (key === 'push') return (
    <main className="m-auth m-setup" aria-label={t('mobile.setup.pushAria')}>
      <div className="m-pushdemo">{demo(t).map(([dt, p, tm], i) => <div className="pn" style={{ '--k': i }} key={dt}><span className="ni"><MBrand sm /></span><b>{dt}</b><time>{tm}</time><p>{p}</p></div>)}</div>
      <h1>{t('mobile.setup.pushTitle')}</h1>
      <p className="lead" style={{ marginBottom: 18 }}>{t('mobile.setup.pushLead')}</p>
      <div className="m-bul">{bullets(t).map(([ic, tone, bt, d]) => <div key={bt}><span className="ic" style={{ background: `var(--${tone}-bg)`, color: `var(--${tone}-ink)` }}><Ico n={ic} s={16} /></span><span>{bt}<small>{d}</small></span></div>)}</div>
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
        <button type="button" className="m-link" disabled={savingConsent} style={{ padding: '0 12px' }} onClick={() => onFinish?.(true)}>{t('onboarding.skip')}</button>
      </div>
      {bars}
      {key === 'profile' && <>
        <h1>{t('onboarding.steps.profile.label')}</h1>
        <p className="lead">{t('mobile.setup.profileLead')}</p>
        <div className="m-avpick">
          <button type="button" className="m-avbtn" onClick={() => { haptic('tap'); pickPhoto(); }} aria-label={t('account.profile.pickPhoto')}>
            <Avatar id={user?.id} name={name} tone={toneNow} photoV={user?.photoV} photo={state.photo} size="xl" />
            <span className="m-avcam" aria-hidden="true"><Ico n="plus" s={14} /></span>
          </button>
          <AvatarColors value={toneNow} onChange={(tone) => patch({ tone })} /></div>
        {photoNode}
        <div className="flds">
          <label className="m-fld"><span>{t('account.profile.name')}</span><input className="m-in" value={state.name} maxLength={30} autoComplete="name" onChange={(e) => patch({ name: e.target.value })} /></label>
          <label className="m-fld"><span>{t('auth.login.jobTitle')} <small className="m-opt">{t('ui.optional')}</small></span><input className="m-in" value={state.title} maxLength={30} placeholder={t('mobile.setup.titlePh')} autoComplete="organization-title" onChange={(e) => patch({ title: e.target.value })} /></label>
        </div>
        {state.error && <p className="m-err" role="alert"><Ico n="info" s={16} />{state.error}</p>}
      </>}
      {key === 'look' && <>
        <h1>{t('onboarding.steps.look.label')}</h1>
        <p className="lead">{t('mobile.setup.lookLead')}</p>
        <div className="m-fld"><span>{t('onboarding.look.brightness')}</span>
          <SlideGroup variant="ring" item=":scope > .on > .m-pv" className="m-modes" role="radiogroup" aria-label={t('onboarding.look.brightness')}>{modes(t).map(([v, l, c]) => <button key={v} type="button" role="radio" aria-checked={theme.mode === v} className={theme.mode === v ? 'on' : ''} onClick={() => setTheme({ mode: v })}><span className={`m-pv ${c}`}><i /><i /><i style={{ width: '70%' }} /><i style={{ width: '40%' }} /></span><span>{l}</span></button>)}</SlideGroup></div>
        <div className="m-fld" style={{ marginTop: 20 }}><span>{t('settings.accent.label')}</span>
          <div className="m-grp"><div className="m-swatch" role="radiogroup" aria-label={t('settings.accent.label')}>{swatches.map((a) => <button key={a.value} type="button" role="radio" aria-checked={theme.accent === a.value} className={theme.accent === a.value ? 'on' : ''} aria-label={a.label} onClick={() => setTheme({ accent: a.value })}><span className={`dot${a.value === 'custom' ? ' custom' : ''}`} style={a.value === 'custom' ? { '--c': theme.custom || DEFAULT_CUSTOM_ACCENT } : { background: `var(--sw-${a.value})` }}><Ico n="check" s={16} /></span>{a.label}</button>)}</div></div>
          <p className="m-note" style={{ margin: '4px 2px 0' }}>{t('mobile.setup.accentNote')}</p></div>
      </>}
      {key === 'notify' && <>
        <h1>{t('onboarding.steps.notify.label')}</h1>
        <p className="lead">{t('mobile.setup.notifyLead')}</p>
        {!state.prefs && !state.error && <div className="m-wait"><MSpin />{t('common.loading')}</div>}
        {state.error && !state.prefs && <p className="m-err" role="alert"><Ico n="info" s={16} />{state.error}</p>}
        {state.prefs && <>
          {/* 첫 단계에서 이미 알림을 켰으면 다시 묻지 않고 '무엇을 받을지' 만(U-074) */}
          {pushOnAlready ? null : <div className="m-grp" style={{ marginBottom: 6 }}><Row title={t('mobile.me.pushReceive')} sub={permSub(t)[perm]} on={state.prefs.enabled} disabled={state.busy === 'allow'} onChange={toggleEnabled} /></div>}
          <div className="m-grph">{t('mobile.me.pushWhat')}</div>
          <div className="m-grp"><Pick title={t('mobile.me.pushImportant')} sub={t('mobile.me.pushImportantHint')} on={state.prefs.scope !== 'all'} onPick={() => savePrefs({ scope: 'important' })} /><Pick title={t('mobile.me.pushAll')} on={state.prefs.scope === 'all'} onPick={() => savePrefs({ scope: 'all' })} /></div>
          <div className="m-grp" style={{ marginTop: 14 }}><Row title={t('mobile.me.pushDefer')} sub={t('mobile.me.pushDeferHint')} on={state.prefs.deferToMac} onChange={(v) => savePrefs({ deferToMac: v })} /></div>
        </>}
      </>}
      {key === 'consent' && <>
        <h1>{t('composer.consent.heading')}</h1>
        <p className="lead">{t('mobile.setup.consentLead')}</p>
        {listError ? <p className="m-err" role="alert">{listError} <Busy className="link-btn" onClick={reloadList}>{t('common.retry')}</Busy></p> :
          <AiConsentSettings session={room} user={user} rooms={rooms} spaces={spaces} spaceId={spaceId} workspaceOnly onSaving={setSavingConsent} />}
      </>}
      <div className="grow" />
      <button type="button" className={`btn primary lg wide${state.busy === 'profile' ? ' busy' : ''}`} disabled={savingConsent || (key === 'profile' && !state.name.trim())} onClick={key === 'profile' ? saveProfile : () => next(key)}>{state.busy === 'profile' ? <><MSpin />{t('settings.bot.saving')}</> : key === 'consent' ? t('onboarding.start') : t('onboarding.next')}</button>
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

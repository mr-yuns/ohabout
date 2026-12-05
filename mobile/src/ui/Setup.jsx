import React, { useEffect, useState } from 'react';
import { Ico } from '@app/components/authParts.jsx';
import { ACCENT_PRESETS, DEFAULT_CUSTOM_ACCENT } from '@core/accent.mjs';
import { cleanTheme } from '@core/settings.mjs';
import { PHONE_FLOWS } from '@core/onboarding.mjs';
import { MBrand, MSpin } from './Auth.jsx';
import { errorText } from './parts.jsx';
import { haptic } from './haptics.js';
import './setupm.css';

// 폰의 처음 설정: 알림 안내(왜 필요한지 먼저 보이고, [알림 켜기]를 누르면 그때 iOS 권한 창) → 프로필 → 화면 → 알림(1/3~3/3).
// 새 폰에서 이미 끝낸 계정이면 알림 안내만(flow 'device'). 프로필·화면은 계정에 저장해 Mac 과 함께 써요. 판단은 core/onboarding.mjs, 진행 기록은 MobileApp.jsx.
const MODES = [['system', '시스템 따르기', 's'], ['light', '밝게', 'l'], ['dark', '어둡게', 'd']];
const DEMO = [['점심방', '이동료: @나주인 오늘 점심 같이 가요?', '3분 전'], ['배포 준비', '판정 요청 · 결제 재시도 3회로 충분한지', '1분 전'], ['Claude Code', '명령을 실행해도 될까요? · ‘배포 스크립트 점검’', '지금']];
const BULLETS = [['at', 't0', '멘션·질문·판정·답·차례', '나를 부른 글과 내가 답해야 하는 것'], ['shield', 't2', '에이전트 승인 요청', 'Mac의 에이전트가 기다릴 때 폰에서 바로 허용해요'], ['laptop', 't1', 'Mac을 사용 중이면 2분 미루기', 'Mac에서 먼저 보면 폰에는 알리지 않아요']];
const PERM_SUB = { prompt: '켜면 iOS가 알림을 허용할지 한 번 물어요', denied: '알림 권한이 꺼져 있어요. 설정 앱에서 켤 수 있어요' };
const accountTone = (id) => (Number(id) || 0) % 6;

export default function Setup({ room, push, user, shared, setShared, flow, step, onUser, onProgress, onFinish, toast }) {
  const list = PHONE_FLOWS[flow] || PHONE_FLOWS.full;
  const [state, setState] = useState(() => ({ i: Math.max(0, list.indexOf(step)), name: user?.name || '', title: user?.title || '', tone: Number.isInteger(user?.tone) ? user.tone : null, busy: '', error: '', prefs: null }));
  const patch = (p) => setState((c) => ({ ...c, ...p }));
  const [perm, setPerm] = useState(push?.permission || '');
  useEffect(() => { setPerm(push?.permission || ''); return push?.watch?.((_, p) => setPerm(p || '')); }, [push]);
  const key = list[state.i] || list[0];
  const k = list.indexOf(key); // push 는 0, 프로필 1, 화면 2, 알림 3
  const theme = cleanTheme(shared?.theme);
  const toneNow = state.tone ?? accountTone(user?.id);
  const name = state.name.trim() || user?.name || '나';
  const go = (i, done, info) => { patch({ i, error: '' }); onProgress?.({ step: list[i], done, info }); };
  const next = (done, info) => (state.i + 1 < list.length ? go(state.i + 1, done, info) : onFinish?.(false, done, info));

  // 알림 안내: 이때 처음 권한을 묻습니다.
  async function allow() {
    patch({ busy: 'allow' });
    let granted = false;
    try { granted = (await push?.allow?.()) === 'granted'; } catch { granted = false; }
    patch({ busy: '' });
    if (push?.permission === 'unsupported') granted = false;
    else toast?.(granted ? '이 폰에 알림이 등록됐어요.' : '알림 권한이 꺼져 있어요. 설정 앱에서 켤 수 있어요.', granted ? 'ok' : 'bad');
    next('push', { push: granted });
  }
  async function saveProfile() {
    const changed = state.name.trim() !== (user?.name || '') || state.title.trim() !== (user?.title || '') || state.tone !== (Number.isInteger(user?.tone) ? user.tone : null);
    if (!changed) return next('profile');
    patch({ busy: 'profile', error: '' });
    try {
      const out = await room.api('PATCH', '/api/me', { name: state.name.trim() || user?.name, title: state.title.trim(), tone: state.tone });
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
      toast?.(granted ? '이 폰에 알림이 등록됐어요.' : '알림 권한이 꺼져 있어요. 설정 앱에서 켤 수 있어요.', granted ? 'ok' : 'bad');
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
  const swatches = [...ACCENT_PRESETS, { value: 'custom', label: '직접' }];
  const setTheme = (p) => { haptic('select'); setShared?.('theme', { ...theme, ...p, ...(p.accent === 'custom' && !theme.custom ? { custom: DEFAULT_CUSTOM_ACCENT } : {}) }); };

  if (key === 'push') return (
    <main className="m-auth m-setup" aria-label="알림 안내">
      <div className="m-pushdemo">{DEMO.map(([t, p, tm], i) => <div className="pn" style={{ '--k': i }} key={t}><span className="ni"><MBrand sm /></span><b>{t}</b><time>{tm}</time><p>{p}</p></div>)}</div>
      <h1>중요한 것만 알려 드릴게요</h1>
      <p className="lead" style={{ marginBottom: 18 }}>폰 알림을 켜면 채널을 열지 않아도 놓치지 않아요.</p>
      <div className="m-bul">{BULLETS.map(([ic, tone, t, d]) => <div key={t}><span className="ic" style={{ background: `var(--${tone}-bg)`, color: `var(--${tone}-ink)` }}><Ico n={ic} s={16} /></span><span>{t}<small>{d}</small></span></div>)}</div>
      <div className="grow" />
      <button type="button" className={`m-btn${state.busy ? ' busy' : ''}`} onClick={allow}>{state.busy ? <><MSpin />알림을 켜는 중</> : '알림 켜기'}</button>
      <button type="button" className="m-btn text" disabled={!!state.busy} onClick={() => next('push', { push: false })}>나중에</button>
    </main>
  );

  const bars = (
    <div className="step"><span className="bars">{[1, 2, 3].map((n) => <i key={n} className={n <= k ? 'on' : ''} />)}</span>처음 설정 {k}/3</div>
  );
  return (
    <main className="m-auth m-setup" aria-label={`처음 설정 ${k}/3`}>
      <div className="top" style={{ justifyContent: 'space-between' }}>
        {state.i > 1 ? <button type="button" className="m-ib m-backb" aria-label="뒤로" onClick={() => go(state.i - 1)}><Ico n="back" s={24} /></button> : <span />}
        <button type="button" className="m-link" style={{ padding: '0 12px' }} onClick={() => onFinish?.(true)}>건너뛰기</button>
      </div>
      {bars}
      {key === 'profile' && <>
        <h1>프로필</h1>
        <p className="lead">채널에서 다른 사람에게 보이는 모습이에요. Mac 앱과 같은 값을 써요.</p>
        <div className="m-avpick"><span className={`avatar tone${toneNow}`}>{name[0]}</span>
          <div className="tones" role="radiogroup" aria-label="아바타 색">{[0, 1, 2, 3, 4, 5].map((t) => <button key={t} type="button" role="radio" aria-checked={toneNow === t} className={`tone${t}${toneNow === t ? ' on' : ''}`} aria-label={`색 ${t + 1}`} onClick={() => patch({ tone: t })} />)}</div></div>
        <div className="flds">
          <label className="m-fld"><span>이름</span><input className="m-in" value={state.name} maxLength={30} autoComplete="name" onChange={(e) => patch({ name: e.target.value })} /></label>
          <label className="m-fld"><span>직함(선택)</span><input className="m-in" value={state.title} maxLength={30} placeholder="예: 기획" autoComplete="organization-title" onChange={(e) => patch({ title: e.target.value })} /></label>
        </div>
        {state.error && <p className="m-err" role="alert"><Ico n="info" s={16} />{state.error}</p>}
      </>}
      {key === 'look' && <>
        <h1>화면</h1>
        <p className="lead">밝기와 강조색을 선택해요. Mac 앱에도 같이 적용돼요.</p>
        <div className="m-fld"><span>밝기</span>
          <div className="m-modes" role="radiogroup" aria-label="밝기">{MODES.map(([v, l, c]) => <button key={v} type="button" role="radio" aria-checked={theme.mode === v} className={theme.mode === v ? 'on' : ''} onClick={() => setTheme({ mode: v })}><span className={`m-pv ${c}`}><i /><i /><i style={{ width: '70%' }} /><i style={{ width: '40%' }} /></span>{l}</button>)}</div></div>
        <div className="m-fld" style={{ marginTop: 20 }}><span>강조색</span>
          <div className="m-grp"><div className="m-swatch" role="radiogroup" aria-label="강조색">{swatches.map((a) => <button key={a.value} type="button" role="radio" aria-checked={theme.accent === a.value} className={theme.accent === a.value ? 'on' : ''} aria-label={a.label} onClick={() => setTheme({ accent: a.value })}><span className={`dot${a.value === 'custom' ? ' custom' : ''}`} style={a.value === 'custom' ? { '--c': theme.custom || DEFAULT_CUSTOM_ACCENT } : { background: `var(--sw-${a.value})` }}><Ico n="check" s={16} /></span>{a.label}</button>)}</div></div>
          <p className="m-note" style={{ margin: '4px 2px 0' }}>주 단추, 선택한 항목, 멘션, 링크 색이 바뀌어요.</p></div>
      </>}
      {key === 'notify' && <>
        <h1>알림</h1>
        <p className="lead">폰으로 무엇을 알릴지 정해요. 나중에 설정 › 폰 알림에서 바꿀 수 있어요.</p>
        {!state.prefs && !state.error && <div className="m-wait"><MSpin />불러오는 중</div>}
        {state.error && !state.prefs && <p className="m-err" role="alert"><Ico n="info" s={16} />{state.error}</p>}
        {state.prefs && <>
          <div className="m-grp" style={{ marginBottom: 6 }}><Row title="폰 알림 받기" sub={PERM_SUB[perm]} on={state.prefs.enabled} disabled={state.busy === 'allow'} onChange={toggleEnabled} /></div>
          <div className="m-grph">무엇을 알릴까요</div>
          <div className="m-grp"><Pick title="중요한 것만" sub="멘션·질문·판정·답·차례, 다이렉트 메시지" on={state.prefs.scope !== 'all'} onPick={() => savePrefs({ scope: 'important' })} /><Pick title="모든 새 메시지" on={state.prefs.scope === 'all'} onPick={() => savePrefs({ scope: 'all' })} /></div>
          <div className="m-grp" style={{ marginTop: 14 }}><Row title="Mac을 사용 중이면 2분 미루기" sub="Mac에서 먼저 보면 폰에는 알리지 않아요" on={state.prefs.deferToMac} onChange={(v) => savePrefs({ deferToMac: v })} /></div>
        </>}
      </>}
      <div className="grow" />
      <button type="button" className={`m-btn${state.busy === 'profile' ? ' busy' : ''}`} disabled={key === 'profile' && !state.name.trim()} onClick={key === 'profile' ? saveProfile : () => next(key)}>{state.busy === 'profile' ? <><MSpin />저장하는 중</> : key === 'notify' ? '시작하기' : '다음'}</button>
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

import { BRAND_NAME } from '../../core/brand.mjs';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { useT } from '../lib/i18n.jsx';
import { tSlots } from '../lib/tSlots.jsx';
import AgentIcon from './AgentIcon.jsx';
import { WorkspaceConsentButton } from './BotConsentSettings.jsx';
import { Mark } from './authParts.jsx';
import { Avatar, BusyButton, Kbd, Menu, MenuItem, Modal } from '../ui.jsx';
import PhotoCrop from '../dialogs/PhotoCrop.jsx';
import { cropPhoto, loadPhoto, usePhoto } from '../lib/profiles.js';
import { chatAgents, localAgentOf, terminalAgents } from '../lib/agentCatalog.js';
import { ACCENT_PRESETS } from '../../core/accent.mjs';
import { MAC_FLOWS } from '../../core/onboarding.mjs';
import { botPlatformOk } from '../../core/settings.mjs';
import { cleanAlias, aliasProblem } from '../../core/botName.mjs';
import { NOTIFY_HOURS_DEFAULT } from '../../electron/notifyRules.mjs';
import '../onboarding.css';

// 처음 설정(Mac): 환영 → 프로필 → 화면 → 에이전트 → 내 봇 → 알림 → 준비 끝. 새 Mac 에서는 에이전트·알림·준비 끝만(flow 'device').
// 왼쪽은 고르는 곳, 오른쪽은 고른 것이 바로 보이는 미리보기예요. 고른 것은 그 자리에서 저장하고(화면·에이전트·봇·알림), 이름·직함·사진은 [계속]을 누를 때 저장해요.
// 판단은 core/onboarding.mjs, 진행 기록은 App.jsx 가 서버 설정(onboarding)과 이 Mac 기록(setup:write)에 적어요. 이 파일의 상태는 모두 st 하나에 둡니다.
// 단계 글: 키는 onboarding.steps.<단계>.title|sub|cap|label (welcome 은 cap 없음)
const stepOf = (t, k) => ({ t: t(`onboarding.steps.${k}.title`), s: t(`onboarding.steps.${k}.sub`), cap: k === 'welcome' ? '' : t(`onboarding.steps.${k}.cap`), label: t(`onboarding.steps.${k}.label`) });
const MODES = ['system', 'light', 'dark']; // 이름표: onboarding.look.mode.<값>
const HOURS = ['off', 'weekdays', 'daily']; // 이름표: onboarding.notify.hours.<값>, 요약: onboarding.notify.hoursText.<값>
const accName = (t, v) => (v === 'custom' ? t('onboarding.look.customColor') : t(`settings.accent.${ACCENT_PRESETS.some((a) => a.value === v) ? v : 'blue'}`));
// 에이전트 줄 설명: onboarding.agents.desc.<상태>
const TONE_AUTO = (id) => ((Number(id) || 0) % 6);

/** 처음 설정이 열릴 때의 상태. user: 내 계정, prefs: 이 Mac 설정 */
export function initialState({ flow = 'full', step = '', user, prefs, resumed = false }) {
  const list = MAC_FLOWS[flow] || MAC_FLOWS.full;
  const theme = prefs?.theme || {};
  const hours = prefs?.notifyHours || NOTIFY_HOURS_DEFAULT;
  return {
    flow, i: Math.max(0, list.indexOf(step)), dir: 'next', resumed,
    name: user?.name || '', title: user?.title || '', tone: Number.isInteger(user?.tone) ? user.tone : null, hasPhoto: (user?.photoV || 0) > 0, photo: undefined, err: '', saving: false,
    mode: theme.mode || 'system', accent: theme.accent || 'blue', dense: prefs?.compactChat === true,
    scan: 'idle', scanN: 0, found: 0, check: null, q: '', open: {}, busy: {}, ready: {}, note: {},
    alias: '', plat: null, others: prefs?.bot?.others !== 'off',
    notify: false, perm: '', banner: 0, hours: hours.mode || 'off', start: hours.start || '09:00', end: hours.end || '18:00', dock: prefs?.dockBadge !== false,
    quit: false, how: null, platMenu: null,
  };
}

export default function Onboarding({ flow, step, user, prefs, resumed, onPrefs, onUser, onProgress, onFinish, onQuit, onToast }) {
  const { t } = useT();
  const [st, setSt] = useState(() => initialState({ flow, step, user, prefs, resumed }));
  const patch = useCallback((p) => setSt((c) => ({ ...c, ...(typeof p === 'function' ? p(c) : p) })), []);
  const [cropping, setCropping] = useState(null);
  const [tick, setTick] = useState(0); // 미리보기 말풍선을 처음부터 다시 흘리는 신호
  const sheet = useRef(null);
  const scanRun = useRef(0);
  const F = MAC_FLOWS[st.flow] || MAC_FLOWS.full;
  const key = F[st.i] || F[0];
  const pills = F.filter((x) => x !== 'welcome' && x !== 'done');
  const pi = pills.indexOf(key);
  const name = st.name.trim() || user?.name || t('onboarding.me');
  const botName = st.alias.trim() || t('onboarding.botName', { name });

  useEffect(() => { const timer = setTimeout(() => sheet.current?.focus({ preventScroll: true }), 60); return () => clearTimeout(timer); }, []);
  // 연결하기 전이라 checkAi(연결한 것만 사용 가능) 대신, 연결하지 않은 것도 설치·로그인을 살피는 detectLocalAgents 를 써요.
  // [모두 연결]처럼 여러 번 겹쳐 부르면 늦게 끝난 옛 결과가 새 결과를 덮지 않게 마지막 요청의 결과만 화면에 둬요.
  const checkSeq = useRef(0);
  const refreshCheck = useCallback(async () => {
    const seq = ++checkSeq.current;
    let c = {};
    try { c = (await window.room.detectLocalAgents()) || {}; } catch { c = {}; }
    if (seq === checkSeq.current) patch({ check: c });
    return c;
  }, [patch]);

  // ---- 단계 오가기
  const go = (i, { done = '' } = {}) => {
    if (i < 0 || i >= F.length) return;
    scanRun.current += 1;
    patch((c) => ({ dir: i < c.i ? 'back' : 'next', i, err: '', scan: c.scan === 'run' ? 'idle' : c.scan, resumed: false }));
    onProgress?.({ step: F[i], done });
  };
  async function next() {
    if (key === 'done') return onFinish?.(false);
    if (key === 'profile' && !(await saveProfile())) return;
    if (key === 'bot' && !(await saveAlias())) return;
    go(st.i + 1, { done: key });
  }
  const skip = () => (key === 'welcome' ? onFinish?.(true) : go(st.i + 1));

  // ---- 프로필: [계속]에서 저장
  async function saveProfile() {
    const trimmed = st.name.trim();
    const changed = trimmed !== (user?.name || '') || st.title.trim() !== (user?.title || '') || st.tone !== (Number.isInteger(user?.tone) ? user.tone : null) || st.photo !== undefined;
    if (!changed) return true;
    patch({ saving: true, err: '' });
    try {
      const r = await window.room.api('PATCH', '/api/me', { name: trimmed || user?.name, title: st.title.trim(), tone: st.tone, ...(st.photo !== undefined ? { photo: st.photo } : {}) });
      onUser?.(r.user);
      patch({ saving: false, name: r.user.name, photo: undefined, hasPhoto: (r.user.photoV || 0) > 0 });
      return true;
    } catch (e) { patch({ saving: false, err: e.message || t('onboarding.err.profile') }); return false; }
  }
  async function pickPhoto(file) {
    if (!file) return;
    try { setCropping(await loadPhoto(file)); } catch (e) { patch({ err: e.message }); }
  }

  // ---- 화면: 고르는 즉시 저장해 뒤의 앱까지 바뀝니다.
  const setLook = (p) => {
    patch(p);
    if ('mode' in p || 'accent' in p) onPrefs?.({ theme: { ...(prefs?.theme || {}), ...(p.mode ? { mode: p.mode } : {}), ...(p.accent ? { accent: p.accent } : {}) } });
    if ('dense' in p) onPrefs?.({ compactChat: p.dense });
  };

  // ---- 에이전트: 찾기와 연결
  const catalog = useMemo(() => chatAgents(), []);
  const terms = useMemo(() => terminalAgents(), []);
  const statusOf = (a) => {
    if (a.connect === 'terminal') return 'term';
    const info = st.check?.[a.id];
    if (!info) return 'none';
    if (info.connected) return 'on';
    if (!info.available) return 'none';
    // 연결 전인데 로그인을 확인하지 못했으면('unknown') [연결]이 실패하니 로그인 안내로 보여요.
    const needLogin = info.login === 'needed' || (!info.connected && info.login === 'unknown');
    return needLogin && !st.ready[a.id] ? 'login' : 'off';
  };
  const startScan = useCallback(async () => {
    const run = ++scanRun.current;
    patch({ scan: 'run', scanN: 0, found: 0 });
    const result = await refreshCheck(true);
    const all = [...chatAgents(), ...terminalAgents()];
    for (let n = 1; n <= all.length; n += 1) {
      await new Promise((r) => setTimeout(r, n < 3 ? 160 : 50));
      if (run !== scanRun.current) return;
      const a = all[n - 1];
      const info = result[a.id];
      patch((c) => ({ scanN: n, scanCur: t('onboarding.agents.scanCur', { label: a.label, cmd: a.cmd }), found: c.found + (info && (info.available || info.connected) && a.connect !== 'terminal' ? 1 : 0) }));
    }
    await new Promise((r) => setTimeout(r, 360));
    if (run === scanRun.current) patch({ scan: 'done' });
  }, [patch, refreshCheck, t]);
  useEffect(() => { if (key === 'agents' && st.scan === 'idle') startScan(); }, [key, st.scan, startScan]);
  const connect = async (id) => {
    patch((c) => ({ busy: { ...c.busy, [id]: true }, note: { ...c.note, [id]: '' } }));
    try {
      const { connected } = await window.room.connectLocalAgents(id);
      if (!connected.length) patch((c) => ({ note: { ...c.note, [id]: t('onboarding.agents.noLogin', { label: localAgentOf(id)?.label || id }) } }));
      await refreshCheck(true);
    } catch (e) { patch((c) => ({ note: { ...c.note, [id]: e.message || t('onboarding.agents.connectFailed') } })); }
    patch((c) => ({ busy: { ...c.busy, [id]: false } }));
  };
  const disconnect = async (id) => { try { await window.room.disconnectLocalAgent(id); await refreshCheck(true); onToast?.(t('onboarding.agents.disconnected', { label: localAgentOf(id)?.label || id })); } catch (e) { onToast?.(e.message, null, 'error'); } };
  const login = async (id) => {
    patch((c) => ({ busy: { ...c.busy, [id]: 'login' } }));
    try { await window.room.aiLogin(id); } catch (e) { onToast?.(e.message || t('onboarding.agents.terminalFailed'), null, 'error'); }
    const back = () => { window.removeEventListener('focus', back); patch((c) => ({ busy: { ...c.busy, [id]: false }, ready: { ...c.ready, [id]: true } })); refreshCheck(true); };
    window.addEventListener('focus', back, { once: true });
  };
  const canAll = catalog.filter((a) => ['off'].includes(statusOf(a)));
  const connectAll = () => canAll.forEach((a, i) => setTimeout(() => connect(a.id), i * 140));
  const connected = catalog.filter((a) => st.check?.[a.id]?.connected);

  // ---- 봇: 별칭은 [계속]에서, 플랫폼·남이 부르기는 고르는 즉시
  async function saveAlias() {
    const next = cleanAlias(st.alias);
    const problem = aliasProblem(next, t);
    if (problem) { patch({ err: problem }); return false; }
    if (!next) return true;
    try { await window.room.api('PUT', '/api/me/bot', { alias: next }); return true; } catch (e) { patch({ err: e.message || t('onboarding.err.alias') }); return false; }
  }
  const setPlat = async (id) => {
    patch({ plat: id, platMenu: null }); setTick((n) => n + 1);
    try { if (id) { if (botPlatformOk(id)) await window.room.api('PUT', '/api/me/bot', { platform: id }); onPrefs?.({ defaultAi: id }); } } catch (e) { onToast?.(e.message || t('onboarding.err.platform'), null, 'error'); }
  };
  // 고르지 않았으면(null) 이 Mac 의 기본 플랫폼을 보여요: 처음 연결한 에이전트가 기본 플랫폼으로 정해지기 때문입니다(감사 기록의 "첫 연결 때 기본 플랫폼").
  const platId = st.plat === null ? (prefs?.bot?.platform || prefs?.defaultAi || '') : st.plat;
  const platNow = connected.find((a) => a.id === platId) || null;
  const setOthers = (v) => { patch({ others: v }); setTick((n) => n + 1); onPrefs?.({ bot: { others: v ? 'members' : 'off' } }); };

  // ---- 알림: 켜면 시험 알림을 띄워 macOS 가 허용을 묻게 합니다.
  const sendTest = async () => {
    try { const r = await window.room.setupTestNotify(); patch(r.shown ? { perm: 'granted' } : { perm: 'denied', notify: false }); if (r.shown) patch((c) => ({ banner: c.banner + 1 })); } catch { patch({ perm: 'denied', notify: false }); }
  };
  const toggleNotify = async (on) => {
    if (!on) { patch({ notify: false, perm: '' }); onPrefs?.({ notifications: false }); return; }
    patch({ notify: true, perm: 'ask' }); onPrefs?.({ notifications: true });
    await sendTest();
  };
  const setHours = (mode, p = {}) => { patch({ hours: mode, ...p }); onPrefs?.({ notifyHours: { mode, start: p.start || st.start, end: p.end || st.end } }); };

  // ---- 그만두기
  const askQuit = () => { if (!st.quit) patch({ quit: true }); };
  const onKey = (e) => {
    if (!e.currentTarget.contains(e.target)) return;
    if (st.quit) { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onQuit?.(key); } return; } // 그만두기 확인 창이 떠 있으면 ⌘↵ 는 [그만두기]
    if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); if (e.target?.dataset?.o === 'q' && st.q) { patch({ q: '' }); return; } askQuit(); }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); next(); }
  };

  const stepTxt = stepOf(t, key);
  const eyebrow = key === 'welcome' ? t('onboarding.eyebrow.welcome', { name }) : st.flow === 'device' && st.i === 0 ? t('onboarding.eyebrow.device') : st.resumed ? t('onboarding.eyebrow.resumed') : '';
  const sub = st.flow === 'device' && key === 'agents' ? t('onboarding.sub.deviceAgents')
    : st.flow === 'full' && key === 'done' ? t('onboarding.sub.fullDone') : stepTxt.s;
  const toneNow = st.tone ?? TONE_AUTO(user?.id);

  return (
    <div className="ob" data-step={key} onKeyDown={onKey}>
      <div className="ob-sheet" ref={sheet} tabIndex={-1} role="dialog" aria-label={t('onboarding.dialogLabel')}>
        <div className="ob-left">
          <div className="ob-top">
            {key === 'welcome' ? <><Mark size={22} /><b>{BRAND_NAME}</b><span className="grow" /></>
              : <div className="ob-prog">{pills.map((p, j) => <button key={p} type="button" className={j === pi ? 'on' : (j < pi || key === 'done') ? 'done' : ''} title={`${j + 1}. ${stepOf(t, p).label}`} aria-label={t('onboarding.stepN', { n: j + 1, label: stepOf(t, p).label })} onClick={() => go(F.indexOf(p))}><i /></button>)}<span>{key === 'done' ? t('onboarding.allDone') : `${pi + 1} / ${pills.length}`}</span></div>}
            <button type="button" className="icon-btn ob-x" title={t('onboarding.closeSetup')} aria-label={t('onboarding.closeSetup')} onClick={askQuit}><Icon.Close size={16} /></button>
          </div>
          <div className="ob-head">
            {eyebrow && <div className="ob-eyebrow">{eyebrow}</div>}
            <div className={`ob-title${key === 'welcome' ? ' big' : ''}`}>{stepTxt.t}</div>
            <div className="ob-sub">{sub}</div>
          </div>
          <div className="ob-body">
            <div className={`ob-step k-${key}`} data-dir={st.dir} key={`${key}-${st.dir}-${st.i}`}>
              {key === 'welcome' && <Welcome />}
              {key === 'profile' && <ProfileStep st={st} patch={patch} name={name} onPhoto={pickPhoto} user={user} toneNow={toneNow} />}
              {key === 'look' && <LookStep st={st} setLook={setLook} />}
              {key === 'agents' && <AgentsStep st={st} patch={patch} catalog={catalog} terms={terms} statusOf={statusOf} canAll={canAll} connect={connect} disconnect={disconnect} login={login} connectAll={connectAll} onRescan={() => { patch({ scan: 'idle', q: '' }); }} />}
              {key === 'agents' && <WorkspaceConsentButton />}
              {key === 'bot' && <BotStep st={st} patch={patch} connected={connected} platNow={platNow} name={name} onOthers={setOthers} onGoAgents={() => go(F.indexOf('agents'))} hasAgents={F.includes('agents')} onReplay={() => setTick((n) => n + 1)} />}
              {key === 'notify' && <NotifyStep st={st} patch={patch} toggle={toggleNotify} test={sendTest} setHours={setHours} onDock={(v) => { patch({ dock: v }); onPrefs?.({ dockBadge: v }); }} />}
              {key === 'done' && <DoneStep st={st} F={F} go={go} connected={connected} platNow={platNow} name={name} botName={botName} />}
            </div>
            {st.err && <div className="ob-err" role="alert">{st.err}</div>}
          </div>
          <div className="ob-foot">
            {key !== 'done' && <button type="button" className="btn text" onClick={skip}>{key === 'welcome' ? t('onboarding.skipAll') : t('onboarding.later')}</button>}
            <span className="grow" />
            {st.i > 0 && <button type="button" className="btn" onClick={() => go(st.i - 1)}>{t('onboarding.prev')}</button>}
            <button type="button" className="btn primary" disabled={st.saving} onClick={next}>{key === 'welcome' ? t('onboarding.start') : key === 'done' ? t('onboarding.startApp') : t('onboarding.continue')}<span className="kbds"><span className="kbd">⌘</span><span className="kbd">↵</span></span></button>
          </div>
        </div>
        <div className="ob-right">
          <span className="cap">{key === 'welcome' ? t('onboarding.inApp') : t('onboarding.previewCap')}</span>
          <div className="pvwrap"><Preview k={key} st={st} name={name} botName={botName} toneNow={toneNow} user={user} connected={connected} platNow={platNow} replay={tick} /></div>
          <span className="cap">{stepTxt.cap}</span>
        </div>
      </div>
      <div className={`ob-banner glass${st.banner ? ' show' : ''}`} key={`b${st.banner}`} role="status"><span className="ob-app"><Mark size="100%" /></span><div><b>{t('onboarding.pv.coworker')}</b><span>{t('onboarding.pv.bannerText')}</span></div><small>{t('onboarding.pv.now')}</small></div>
      {cropping && <PhotoCrop img={cropping} onClose={() => setCropping(null)} onApply={(area) => { patch({ photo: cropPhoto(cropping, area), hasPhoto: true }); setCropping(null); }} />}
      {st.platMenu && (
        <Menu anchor={st.platMenu} align="left" onClose={() => patch({ platMenu: null })} width={Math.max(240, st.platMenu.offsetWidth || 240)}>
          {connected.map((a) => <MenuItem key={a.id} icon={<AgentIcon icon={a.icon} label={a.label} size={16} />} checked={platNow?.id === a.id} hint={a.cmd} onClick={() => setPlat(a.id)}>{a.label}</MenuItem>)}
          <div className="menu-sep" role="separator" />
          <MenuItem icon={<Icon.Clock size={15} />} checked={!platNow} onClick={() => setPlat('')}>{t('onboarding.bot.later')}</MenuItem>
        </Menu>
      )}
      {st.quit && (
        <Modal size="confirm" footLine title={t('onboarding.quit.title')} desc={t('onboarding.quit.desc')} onClose={() => patch({ quit: false })} foot={<>
          <button type="button" className="btn" onClick={() => patch({ quit: false })}>{t('onboarding.quit.keep')}</button>
          <button type="button" className="btn primary" onClick={() => onQuit?.(key)}>{t('onboarding.quit.go')}<Kbd keys="⌘↵" /></button>
        </>} />
      )}
    </div>
  );
}

// ---------- 왼쪽 단계 본문
function Welcome() {
  const { t } = useT();
  const rows = [['chat', t('onboarding.welcome.channel'), t('onboarding.welcome.channelD')], ['bot', t('onboarding.welcome.bot'), t('onboarding.welcome.botD')], ['spark', t('onboarding.welcome.workArea'), t('onboarding.welcome.workAreaD')]];
  const I = { chat: Icon.Chat, bot: Icon.Bot, spark: Icon.Spark };
  return <div className="feat">{rows.map(([ic, title, d], k) => { const C = I[ic]; return <div key={ic} style={{ '--k': k }}><span className="fi"><C size={18} /></span><span><b>{title}</b><small>{d}</small></span></div>; })}</div>;
}
function ProfileStep({ st, patch, name, onPhoto, user, toneNow }) {
  const { t } = useT();
  const input = useRef(null);
  const shownPhoto = st.photo !== undefined ? st.photo : null;
  return (
    <>
      <div className="two">
        <div className="fld"><label htmlFor="obName">{t('onboarding.profile.name')}</label><input className="input" id="obName" value={st.name} maxLength={20} data-autofocus onChange={(e) => patch({ name: e.target.value })} /></div>
        <div className="fld"><label htmlFor="obTitle">{t('onboarding.profile.jobTitle')} <small>{t('ui.optional')}</small></label><input className="input" id="obTitle" value={st.title} maxLength={24} placeholder={t('onboarding.profile.jobPh')} onChange={(e) => patch({ title: e.target.value })} /></div>
      </div>
      {!st.name.trim() && <small className="ob-warn">{t('onboarding.profile.nameEmpty')}</small>}
      <div className="fld"><span className="lbl">{t('onboarding.profile.photo')}</span>
        <div className="swatches ob-tones" role="radiogroup" aria-label={t('onboarding.profile.avatarColor')}>
          {[0, 1, 2, 3, 4, 5].map((n) => <button key={n} type="button" role="radio" aria-checked={!st.hasPhoto && toneNow === n} className={`sw tone${n}${!st.hasPhoto && toneNow === n ? ' on' : ''}`} title={t('account.profile.colorN', { n: n + 1 })} aria-label={t('account.profile.colorN', { n: n + 1 })} onClick={() => patch({ tone: n, photo: st.hasPhoto ? '' : undefined, hasPhoto: false })}>{name[0]}</button>)}
          <span className="ob-swsep" />
          <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { onPhoto(e.target.files?.[0]); e.target.value = ''; }} />
          <button type="button" className={`sw ob-swphoto${st.hasPhoto ? ' on' : ''}`} title={st.hasPhoto ? t('onboarding.profile.change') : t('onboarding.profile.upload')} aria-label={t('onboarding.profile.upload')} onClick={() => input.current?.click()}>{st.hasPhoto ? <Avatar id={user?.id} name={name} tone={st.tone ?? undefined} photo={shownPhoto ?? undefined} size="md" /> : <Icon.Camera size={15} />}</button>
        </div>
        <small>{t('onboarding.profile.noPhoto')}</small>
      </div>
    </>
  );
}
function LookStep({ st, setLook }) {
  const { t } = useT();
  const Thumb = ({ m }) => <div className="hd" data-mode={m}><span className="s" /><span className="m"><i /><i /><i /></span></div>;
  return (
    <>
      <div className="fld"><span className="lbl">{t('onboarding.look.brightness')}</span>
        <div className="ttiles">{MODES.map((v) => <button key={v} type="button" className={`ttile${st.mode === v ? ' on' : ''}`} onClick={() => setLook({ mode: v })}><span className="tthumb">{v === 'system' ? <><Thumb m="light" /><Thumb m="dark" /></> : <Thumb m={v} />}</span>{t(`onboarding.look.mode.${v}`)}</button>)}</div>
      </div>
      <div className="fld"><span className="lbl">{t('settings.accent.label')} <small>{accName(t, st.accent)}</small></span>
        <div className="swatches" role="radiogroup" aria-label={t('settings.accent.label')}>{ACCENT_PRESETS.map((a) => <button key={a.value} type="button" role="radio" aria-checked={st.accent === a.value} className={`sw${st.accent === a.value ? ' on' : ''}`} style={{ background: `var(--sw-${a.value})` }} title={accName(t, a.value)} aria-label={accName(t, a.value)} onClick={() => setLook({ accent: a.value })} />)}</div>
      </div>
      <div className="fld"><span className="lbl">{t('onboarding.look.spacing')}</span>
        <div className="seg" role="radiogroup">{[[false, t('onboarding.look.roomy')], [true, t('onboarding.look.compact')]].map(([v, l]) => <button key={String(v)} type="button" role="radio" aria-checked={st.dense === v} className={`seg-item${st.dense === v ? ' on' : ''}`} onClick={() => setLook({ dense: v })}>{l}</button>)}</div>
      </div>
    </>
  );
}
function AgentRow({ a, status, st, connect, disconnect, login, patch, k }) {
  const { t } = useT();
  const busy = st.busy[a.id];
  const info = st.check?.[a.id];
  const descLine = status === 'on' ? t('onboarding.agents.connectedDesc') : status === 'login' && busy === 'login' ? t('onboarding.agents.loggingIn') : st.ready[a.id] && status === 'off' ? t('onboarding.agents.loggedIn') : t(`onboarding.agents.desc.${status}`);
  let slot;
  if (status === 'on') slot = <button type="button" className="pill ok ob-conn" title={t('onboarding.agents.disconnect')} onClick={() => disconnect(a.id)}><Icon.Check size={12} /><span>{t('onboarding.agents.connected')}</span></button>;
  else if (busy === true) slot = <span className="pill"><span className="spin" />{t('onboarding.agents.connecting')}</span>;
  else if (busy === 'login') slot = <span className="pill warn"><span className="spin" />{t('onboarding.agents.waitingLogin')}</span>;
  else if (status === 'off') slot = <button type="button" className="btn sm" onClick={() => connect(a.id)}>{t('onboarding.agents.connect')}</button>;
  else if (status === 'login') slot = <button type="button" className="btn sm" onClick={() => login(a.id)}><Icon.Terminal size={13} />{t('onboarding.agents.login')}</button>;
  else if (status === 'none') slot = <button type="button" className="btn sm text" onClick={(e) => patch({ how: { id: a.id, at: e.currentTarget } })}>{t('onboarding.agents.howInstall')}</button>;
  else slot = <span className="pill" title={t('onboarding.agents.termTip')}><Icon.Terminal size={12} />{t('onboarding.agents.terminal')}</span>;
  void info;
  return (
    <div className="agent ob-ag" data-ag={a.id} style={{ '--k': k }}>
      <AgentIcon icon={a.icon} label={a.label} size={18} tile />
      <div className="grow"><b>{a.label}</b><small className="ob-agd"><code>{a.cmd}</code><span>{descLine}</span></small>{st.note[a.id] && <small className="ob-agnote warn">{st.note[a.id]}</small>}</div>
      <span className="ob-slot">{slot}</span>
    </div>
  );
}
function AgentsStep({ st, patch, catalog, terms, statusOf, canAll, connect, disconnect, login, connectAll, onRescan }) {
  const { t } = useT();
  const total = catalog.length + terms.length;
  if (st.scan !== 'done') {
    const found = catalog.filter((a) => st.check?.[a.id] && statusOf(a) !== 'none').slice(0, st.found);
    return (
      <>
        <div className="ob-scan"><div className="ob-scanh"><span className="spin acc" /><b>{t('onboarding.agents.scanning')}</b><small className={st.found ? 'ob-found' : ''}>{st.found ? t('onboarding.agents.foundN', { n: st.found }) : ''}</small><span className="grow" /><small>{t('onboarding.agents.scanProgress', { n: st.scanN, total })}</small></div>
          <div className="ob-scanbar"><i style={{ width: `${(st.scanN / total) * 100}%` }} /></div>
          <small className="ob-scancur">{st.scanCur || t('onboarding.agents.scanDefault')}</small></div>
        <div className={`ob-ags scanning${found.length ? '' : ' empty'}`}>{found.map((a) => <AgentRow key={a.id} a={a} status={statusOf(a)} st={st} connect={connect} disconnect={disconnect} login={login} patch={patch} k={0} />)}</div>
      </>
    );
  }
  const q = st.q.trim().toLowerCase();
  const match = (a) => !q || `${a.label} ${a.cmd}`.toLowerCase().includes(q);
  const have = catalog.filter((a) => statusOf(a) !== 'none' && match(a));
  const none = catalog.filter((a) => statusOf(a) === 'none' && match(a));
  const term = terms.filter(match);
  const haveAll = catalog.filter((a) => statusOf(a) !== 'none').length;
  let k = 0;
  const rows = (list) => list.map((a) => <AgentRow key={a.id} a={a} status={statusOf(a)} st={st} connect={connect} disconnect={disconnect} login={login} patch={patch} k={k++} />);
  const group = (id, label, list, fold) => {
    if (!list.length) return null;
    if (!fold) return <div className="ob-agg" key={id}><div className="ob-agh"><span>{label}</span><small>{list.length}</small></div>{rows(list)}</div>;
    const open = !!(st.open[id] || q);
    return <div className={`ob-agg fold${open ? ' open' : ''}`} key={id}><button type="button" className="ob-agh" aria-expanded={open} onClick={() => patch({ open: { ...st.open, [id]: !open } })}><Icon.Chevron size={12} /><span>{label}</span><small>{list.length}</small></button><div className="ob-agb"><div>{rows(list)}</div></div></div>;
  };
  return (
    <>
      <div className="ob-agtool">
        <label className="ob-find"><Icon.Search size={14} /><input className="input" data-o="q" value={st.q} placeholder={t('onboarding.agents.findPh', { n: total })} aria-label={t('onboarding.agents.findLabel')} spellCheck="false" onChange={(e) => patch({ q: e.target.value })} />{st.q && <button type="button" className="icon-btn" title={t('onboarding.agents.clear')} aria-label={t('onboarding.agents.clearSearch')} onClick={() => patch({ q: '' })}><Icon.Close size={12} /></button>}</label>
        <button type="button" className="icon-btn" title={t('onboarding.agents.rescan')} aria-label={t('onboarding.agents.rescan')} onClick={onRescan}><Icon.Refresh size={15} /></button>
        <button type="button" className="btn sm ob-all" disabled={!canAll.length} onClick={connectAll}>{canAll.length ? <>{t('onboarding.agents.connectAll')} <span className="ob-n">{canAll.length}</span></> : haveAll ? <><Icon.Check size={13} />{t('onboarding.agents.allConnected')}</> : t('onboarding.agents.connectAll')}</button>
      </div>
      <small className="ob-agsum">{haveAll ? t('onboarding.agents.summary', { n: haveAll }) : t('onboarding.agents.noneFound')}</small>
      <div className="ob-ags">
        {!haveAll && !q && <div className="ob-agemp"><Icon.Laptop size={22} /><b>{t('onboarding.agents.notFoundTitle')}</b><small>{t('onboarding.agents.installHint')}</small><button type="button" className="btn sm" onClick={onRescan}><Icon.Refresh size={13} />{t('onboarding.agents.recheck')}</button></div>}
        {q && !have.length && !none.length && !term.length ? <div className="ob-agemp"><Icon.Search size={20} /><b>{t('onboarding.agents.noMatch', { q: st.q })}</b><small>{t('onboarding.agents.acpA')}<br />{t('onboarding.agents.acpB')}</small></div> : <>
          {group('have', t('onboarding.agents.groupHave'), have, false)}{group('none', t('onboarding.agents.groupNone'), none, true)}{group('term', t('onboarding.agents.groupTerm'), term, true)}</>}
      </div>
      <small className="ob-agnote2"><Icon.Plug size={12} />{t('onboarding.agents.acpNote')}</small>
      {st.how && <HowPop how={st.how} onClose={() => patch({ how: null })} onRescan={onRescan} />}
    </>
  );
}
function HowPop({ how, onClose, onRescan }) {
  const { t } = useT();
  const a = localAgentOf(how.id);
  const [state, setState] = useState('');
  if (!a) return null;
  return (
    <Menu anchor={how.at} align="right" onClose={onClose} width={268} keyNav={false}>
      <div className="ob-how">
        <div className="ob-howh"><AgentIcon icon={a.icon} label={a.label} size={18} /><b>{a.label}</b><code>{a.cmd}</code></div>
        <p>{state || t('onboarding.how.notFound')}</p>
        <div className="ob-howact"><button type="button" className="btn sm text" onClick={() => window.room.openExternal(a.homepage)}><Icon.Out size={13} />{t('onboarding.how.open')}</button>
          <button type="button" className="btn sm" onClick={() => { setState(t('onboarding.how.stillNot')); onRescan(); }}><Icon.Refresh size={13} />{t('onboarding.agents.recheck')}</button></div>
      </div>
    </Menu>
  );
}
function Toggle({ on, onChange, label }) {
  return <button type="button" className={`toggle${on ? ' on' : ''}`} role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}><i /></button>;
}
function BotStep({ st, patch, connected, platNow, name, onOthers, onGoAgents, hasAgents }) {
  const { t } = useT();
  return (
    <>
      <div className="fld"><label htmlFor="obAlias">{t('onboarding.bot.alias')} <small>{t('ui.optional')}</small></label>
        <div className="ob-alias"><span>@</span><input className="input" id="obAlias" value={st.alias} maxLength={16} placeholder={t('onboarding.botName', { name })} onChange={(e) => patch({ alias: e.target.value.replace(/\s/g, ''), err: '' })} /></div>
        <small>{t('onboarding.bot.aliasHint')}</small></div>
      <div className="fld"><span className="lbl">{t('onboarding.bot.platform')}</span>
        {connected.length
          ? <><button type="button" className="btn ob-plat" onClick={(e) => patch({ platMenu: e.currentTarget })}>{platNow ? <><AgentIcon icon={platNow.icon} label={platNow.label} size={18} /><span>{platNow.label}</span></> : <span className="ob-platn"><Icon.Bot size={15} />{t('onboarding.bot.later')}</span>}<span className="grow" /><Icon.Down size={14} /></button><small>{t('onboarding.bot.pickFrom', { n: connected.length })}</small></>
          : <div className="ob-nobot"><Icon.Plug size={16} /><span className="grow">{t('onboarding.bot.noAgents')}</span>{hasAgents && <button type="button" className="btn sm" onClick={onGoAgents}>{t('onboarding.bot.goConnect')}</button>}</div>}
      </div>
      <div className="fld-row"><div><b>{t('onboarding.bot.others')}</b><small>{t('onboarding.bot.othersHint')}</small></div><Toggle on={st.others} onChange={onOthers} label={t('onboarding.bot.others')} /></div>
    </>
  );
}
function NotifyStep({ st, patch, toggle, test, setHours, onDock }) {
  const { t } = useT();
  const sub = st.perm === 'denied' ? t('onboarding.notify.subDenied') : st.perm === 'ask' ? t('onboarding.notify.subAsk') : t('onboarding.notify.subDefault');
  return (
    <>
      <div className="fld-row"><div><b>{t('onboarding.notify.receive')}</b><small>{sub}</small></div><button type="button" className="btn sm text" onClick={() => (st.notify ? test() : patch({ nudge: Date.now() }))}>{t('onboarding.notify.test')}</button><Toggle on={st.notify || st.perm === 'ask'} onChange={toggle} label={t('onboarding.notify.receive')} /></div>
      {st.perm === 'denied' && <div className="ob-note warn"><Icon.Alert size={15} /><span>{t('onboarding.notify.deniedNote')}</span><BusyButton className="btn sm" onClick={() => window.room.setupOpenNotifySettings().catch(() => {})}>{t('onboarding.notify.openSettings')}</BusyButton></div>}
      <div className="fld-row"><div><b>{t('onboarding.notify.hoursTitle')}</b><small>{t('onboarding.notify.hoursHint')}</small></div>
        <div className="seg" role="radiogroup">{HOURS.map((v) => <button key={v} type="button" role="radio" aria-checked={st.hours === v} className={`seg-item${st.hours === v ? ' on' : ''}`} onClick={() => setHours(v)}>{t(`onboarding.notify.hours.${v}`)}</button>)}</div></div>
      {st.hours === 'daily' && <div className="ob-hours"><span>{t('onboarding.notify.every')}</span><input className="input" value={st.start} aria-label={t('onboarding.notify.startLabel')} onChange={(e) => patch({ start: e.target.value })} onBlur={(e) => setHours('daily', { start: /^\d{2}:\d{2}$/.test(e.target.value) ? e.target.value : '09:00' })} /><span>{t('onboarding.notify.from')}</span><input className="input" value={st.end} aria-label={t('onboarding.notify.endLabel')} onChange={(e) => patch({ end: e.target.value })} onBlur={(e) => setHours('daily', { end: /^\d{2}:\d{2}$/.test(e.target.value) ? e.target.value : '18:00' })} /><span>{t('onboarding.notify.until')}</span></div>}
      <div className="fld-row"><div><b>{t('onboarding.notify.dock')}</b><small>{t('onboarding.notify.dockHint')}</small></div><Toggle on={st.dock} onChange={onDock} label={t('onboarding.notify.dock')} /></div>
    </>
  );
}
function DoneStep({ st, F, go, connected, platNow, name, botName }) {
  const { t } = useT();
  const line = (ok, text, step) => (
    <button type="button" className={`ck ob-sumln${ok ? ' on' : ''}`} key={step + text} onClick={() => F.includes(step) && go(F.indexOf(step))}>
      <span className="ck-box">{ok ? <Icon.Check size={12} /> : null}</span><span className="grow">{text}</span>{F.includes(step) && <small>{t('onboarding.done.change')}<Icon.Chevron size={11} /></small>}
    </button>
  );
  const list = [];
  if (st.flow === 'full') { list.push(line(true, `${st.name.trim() || t('onboarding.done.noName')}${st.title.trim() ? ` · ${st.title.trim()}` : ''}`, 'profile')); list.push(line(true, t('onboarding.done.look', { mode: t(`onboarding.look.mode.${st.mode}`), accent: accName(t, st.accent), dense: st.dense }), 'look')); }
  list.push(line(connected.length > 0, connected.length ? t('onboarding.done.agents', { list: connected.slice(0, 3).map((a) => a.label).join(', '), more: Math.max(0, connected.length - 3) }) : t('onboarding.done.agentsLater'), 'agents'));
  if (st.flow === 'full') list.push(line(!!platNow, platNow ? `${botName} · ${platNow.label}` : t('onboarding.done.botLater', { botName }), 'bot'));
  list.push(line(st.notify, st.notify ? t('onboarding.done.notifyOn', { hours: t(`onboarding.notify.hoursText.${st.hours}`), dock: st.dock }) : t('onboarding.done.notifyLater'), 'notify'));
  void name;
  return (
    <>
      <div className="sum">{list}</div>
      <div className="ob-keyh">{t('onboarding.done.keysTitle')}</div>
      <div className="keys">{[['⌘ K', t('onboarding.done.keyK')], ['⌘ N', t('onboarding.done.keyN')], ['@', t('onboarding.done.keyAt')]].map(([k2, text]) => <div key={k2}><span className="kbds">{k2.split(' ').map((c) => <span key={c} className="kbd">{c}</span>)}</span><small>{text}</small></div>)}</div>
    </>
  );
}

// ---------- 오른쪽 미리보기
const Av = ({ ch, tone, size = 26, bot = false }) => (
  <span className={`ob-av ${bot ? 'bot' : `tone${tone}`}`} style={{ width: size, height: size, fontSize: Math.round(size * (bot ? 0.5 : 0.42)) }}>{bot ? <Icon.Bot size={Math.round(size * 0.5)} /> : ch}</span>
);
// 내 아바타: 새로 고른 사진 → 서버에 저장된 사진 → 이름 첫 글자와 색
function MeAv({ st, user, toneNow, name, size = 26, big = false }) {
  const fetched = usePhoto(user?.id, st.photo === undefined && st.hasPhoto ? (user?.photoV || 0) : 0);
  const src = st.photo ? st.photo : st.photo === '' ? '' : fetched;
  return <span className={`ob-av tone${toneNow}${big ? ' big' : ''}${src ? ' photo' : ''}`} style={big ? undefined : { width: size, height: size, fontSize: Math.round(size * 0.42) }}>{src ? <img src={src} alt="" /> : name[0]}</span>;
}
// 방 타일(글자 크기는 앱의 방 타일과 같게 11px 이상). dm: 다이렉트 메시지는 동그란 아바타에 접속 점.
const Tile = ({ ch, tone, size = 14, dm = false }) => <span className={`ob-tile tone${tone}${dm ? ' ob-pres' : ''}`} style={{ width: size, height: size, borderRadius: dm ? '50%' : Math.round(size * 0.3), fontSize: Math.max(11, Math.round(size * 0.52)) }}>{ch}</span>;
function Preview({ k, st, name, botName, toneNow, user, connected, platNow, replay }) {
  const { t } = useT();
  const me = <MeAv st={st} user={user} toneNow={toneNow} name={name} />;
  const bot = (s = 26) => <Av bot size={s} />;
  if (k === 'welcome') return (
    <div className="hero">
      <div className="h1" style={{ '--k': 0 }}><span className="lbl"><Icon.Chat size={13} />{t('onboarding.pv.channel')}</span><div className="pv-msg"><Av ch={t('onboarding.pv.coworkerInit')} tone={3} /><div><b>{t('onboarding.pv.coworker')}</b><p>{tSlots(t, 'onboarding.pv.msg1', { mention: <span className="mention">@{name}</span> })}</p></div></div></div>
      <div className="h2" style={{ '--k': 1 }}><span className="lbl"><Icon.Bot size={13} />{t('onboarding.pv.bot')}</span><div className="pv-msg">{bot()}<div><b>{t('onboarding.botName', { name })}</b><div className="ob-swap"><p className="ob-typing"><i /><i /><i /></p><p className="ob-lb">{t('onboarding.pv.botReply1')}</p></div></div></div></div>
      <div className="h3" style={{ '--k': 2 }}><span className="lbl"><Icon.Spark size={13} />{t('onboarding.welcome.workArea')}</span><div className="stepl done"><span className="mk"><Icon.Check size={13} /></span>{t('onboarding.pv.step1')}</div><div className="stepl ob-lc"><span className="mk"><span className="ob-lcspin"><span className="spin acc" /></span><Icon.Check size={13} /></span>{t('onboarding.pv.step2')}</div></div>
    </div>
  );
  if (k === 'profile') return (
    <div className="ob-pvp"><div className="pcard"><div className={`cover tone${toneNow}`} /><div className="in"><MeAv st={st} user={user} toneNow={toneNow} name={name} big /><b>{name}</b><span>{st.title.trim() || t('onboarding.pv.noTitle')}</span><div className="st"><i />{t('onboarding.pv.online')}</div><div className="ob-pcact"><span><Icon.Chat size={13} />{t('onboarding.pv.message')}</span><span><Icon.At size={13} />{t('onboarding.pv.callBtn')}</span></div></div></div>
      <div className="ob-pvline"><small>{t('onboarding.pv.inChannel')}</small><div className="pv-msg">{me}<div><b>{name}</b><span className="meta">{st.title.trim()}</span><p>{t('onboarding.pv.myMsg')}</p></div></div></div></div>
  );
  if (k === 'agents') return (
    <div className="aglist ob-aglist">{connected.length ? <><div className="ob-aghd"><b>{t('onboarding.pv.connectedAgents')}</b><small>{t('onboarding.pv.count', { n: connected.length })}</small></div>{connected.slice(0, 5).map((a) => <div className="agcard" key={a.id}><AgentIcon icon={a.icon} label={a.label} size={18} tile /><div><b>{a.label}</b><small>{t('onboarding.pv.usableInChannels')}</small></div><Icon.Check size={15} /></div>)}{connected.length > 5 && <div className="ob-agmore">{t('onboarding.pv.more', { n: connected.length - 5 })}</div>}</> : <div className="emp"><Icon.Plug size={20} /><span>{t('onboarding.pv.emptyA')}<br />{t('onboarding.pv.emptyB')}</span></div>}</div>
  );
  if (k === 'bot') return (
    <div className="chat ob-chat" key={`${replay}-${st.others}`}><div className="ob-chath"><Tile ch={t('onboarding.pv.weekendInit')} tone={0} size={18} /><b>{t('onboarding.pv.weekend')}</b><small>{t('onboarding.pv.members', { n: 4, bots: 1 })}</small></div>
      <div className="pv-msg ob-m1"><Av ch={t('onboarding.pv.coworkerInit')} tone={3} /><div><b>{t('onboarding.pv.coworker')}</b><span className="meta">{t('onboarding.pv.role')}</span><p>{tSlots(t, 'onboarding.pv.question', { mention: <span className="mention">@{botName}</span> })}</p></div></div>
      {st.others ? <div className="pv-msg ob-m2">{bot()}<div><b>{botName}</b>{platNow && <span className="meta">{platNow.label}</span>}<div className="ob-swap"><p className="ob-typing"><i /><i /><i /></p><div className="ob-lb"><p>{t('onboarding.pv.answer')}</p><span className="chipx">{t('onboarding.pv.chip', { name: t('onboarding.pv.coworker') })}</span></div></div></div></div>
        : <div className="pv-msg ob-m2 ob-off">{bot()}<div><p>{t('onboarding.pv.offNote', { name })}</p></div></div>}</div>
  );
  if (k === 'notify') { const on = st.notify && st.perm !== 'ask'; return ( // 허용을 묻는 동안·거절했을 때는 흐린 안내 알림
    <div className="desk ob-desk">
      {st.perm === 'ask' && <div className="ob-perm glass" role="alertdialog" aria-label={t('onboarding.pv.permLabel')}><span className="ob-app"><Mark size="100%" /></span><b>{t('onboarding.pv.permTitle')}</b><small>{t('onboarding.pv.permBody')}</small><div><span className="btn sm">{t('onboarding.pv.permDeny')}</span><span className="btn sm primary">{t('onboarding.pv.permAllow')}</span></div></div>}
      <div className={`mnote glass ob-pvnote${on ? '' : ' off'}`}><span className="ob-app"><Mark size="100%" /></span><div><b>{on ? t('onboarding.pv.coworker') : BRAND_NAME}</b><span>{on ? t('onboarding.pv.bannerText') : t('onboarding.pv.notifOff')}</span></div></div>
      <div className="ob-dock glass"><span /><span className="ob-app"><Mark size="100%" />{st.dock && <span className="ob-dockbadge">3</span>}</span><span /><span /></div>
    </div>
  ); }
  // look · done
  return (
    <div className="pv"><div className="pv-side"><div className="on"><Tile ch={t('onboarding.pv.weekendInit')} tone={0} />{t('onboarding.pv.weekend')}</div><div><Tile ch={t('onboarding.pv.lunchInit')} tone={1} />{t('onboarding.pv.lunch')}</div><div><Tile ch={t('onboarding.pv.familyInit')} tone={2} />{t('onboarding.pv.family')}</div><div><Tile ch={t('onboarding.pv.coworkerInit')} tone={4} dm />{t('onboarding.pv.coworker')}</div></div>
      <div className="pv-main" style={{ '--pv-gap': `${st.dense ? 6 : 12}px` }}><div className="pv-msg"><Av ch={t('onboarding.pv.coworkerInit')} tone={3} /><div><b>{t('onboarding.pv.coworker')}</b><span className="meta">{t('onboarding.pv.role')}</span><p>{t('onboarding.pv.msgA')}</p></div></div>
        <div className="pv-msg">{me}<div><b>{name}</b><span className="meta">{st.title.trim()}</span><p>{tSlots(t, 'onboarding.pv.msgB', { mention: <span className="mention">@{botName}</span> })}</p></div></div>
        <div className="pv-msg">{bot()}<div><b>{botName}</b>{platNow && <span className="meta">{platNow.label}</span>}<p>{t('onboarding.pv.msgC')}</p></div></div><span className="pv-btn">{t('onboarding.pv.viewList')}</span></div></div>
  );
}

// ---------- 앱 위에 남는 카드: 이어 하기, 시작 목록
export function ResumeCard({ progress, onGo, onLater, onClose }) {
  const { t } = useT();
  const { total, done, next } = progress;
  return (
    <div className="ob-float ob-resume glass" role="region" aria-label={t('onboarding.resume.label')}>
      <div className="ob-rsh"><Mark size={24} /><div className="grow"><b>{t('onboarding.resume.title')}</b><small>{done === 0 ? t('onboarding.resume.notStarted', { total }) : t('onboarding.resume.progress', { total, done })}{next ? ` · ${t('onboarding.resume.next', { label: stepOf(t, next).label })}` : ''}</small></div><button type="button" className="icon-btn" title={t('common.close')} aria-label={t('common.close')} onClick={onClose}><Icon.Close size={13} /></button></div>
      <div className="ob-rsbar">{Array.from({ length: total }, (_, j) => <i key={j} className={j < done ? 'done' : j === done ? 'now' : ''} />)}</div>
      <div className="ob-rsact"><button type="button" className="btn sm text" onClick={onLater}>{t('onboarding.resume.later')}</button><button type="button" className="btn sm primary" onClick={onGo}>{t('onboarding.resume.go')}</button></div>
    </div>
  );
}
// 완료 표시는 이 Mac 에 저장한 번호를 그대로 쓰고, 개인 작업을 맨 위에 보여 줍니다.
const START_TASKS = [[3, 'delegate'], [0, 'channel'], [1, 'invite'], [2, 'mention']];
export function StartList({ done = [], folded = false, onToggle, onDo, onFold, onClose }) {
  const { t } = useT();
  const n = done.length;
  return (
    <div className={`ob-float ob-check glass${folded ? ' folded' : ''}${n === START_TASKS.length ? ' all' : ''}`} role="region" aria-label={t('onboarding.startList.title')}>
      <div className="ob-chh"><Icon.Sparkle size={15} /><b>{t('onboarding.startList.title')}</b><small>{n} / {START_TASKS.length}</small>
        <button type="button" className="icon-btn" title={folded ? t('onboarding.startList.expand') : t('onboarding.startList.collapse')} aria-label={folded ? t('onboarding.startList.expand') : t('onboarding.startList.collapse')} onClick={onFold}><Icon.Down size={14} /></button>
        <button type="button" className="icon-btn" title={t('onboarding.startList.close')} aria-label={t('onboarding.startList.close')} onClick={onClose}><Icon.Close size={13} /></button></div>
      <div className="ob-chbar"><i style={{ '--p': `${(n / START_TASKS.length) * 100}%` }} /></div>
      <div className="ob-chl">{START_TASKS.map(([i, id]) => (
        <div className={`ob-chi${done.includes(i) ? ' done' : ''}`} key={id}>
          <button type="button" className={`ck${done.includes(i) ? ' on' : ''}`} aria-label={t('onboarding.startList.markDone', { name: t(`onboarding.startList.${id}.n`) })} aria-pressed={done.includes(i)} onClick={() => onToggle(i)}><span className="ck-box">{done.includes(i) ? <Icon.Check size={12} /> : null}</span></button>
          <button type="button" className="ob-cht" onClick={() => onDo(i)}><span className="grow">{t(`onboarding.startList.${id}.n`)}<small>{t(`onboarding.startList.${id}.d`)}</small></span><span className="ob-chgo">{t('onboarding.startList.tryIt')}<Icon.Chevron size={12} /></span></button>
        </div>))}</div>
      <div className="ob-chdone"><Icon.Check size={14} /><span className="grow">{t('onboarding.startList.allDone')}</span><button type="button" className="btn sm text" onClick={onClose}>{t('common.close')}</button></div>
    </div>
  );
}

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import AgentIcon from './AgentIcon.jsx';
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
const STEPS = {
  welcome: { t: '환영해요', s: '사람과 각자의 봇이 한 채널에서 함께 일해요. 준비는 2분이면 끝나요.', cap: '', label: '환영' },
  profile: { t: '어떻게 보이고 싶으세요?', s: '채널에서 다른 사람에게 보이는 내 모습이에요.', cap: '이름을 누르면 뜨는 프로필 카드예요.', label: '프로필' },
  look: { t: '내 화면처럼 꾸며 보세요', s: '선택하는 즉시 뒤의 앱까지 바뀌어요. 설정 › 화면에서 언제든 바꿀 수 있어요.', cap: '밝기와 강조색이 앱 전체에 적용돼요.', label: '화면' },
  agents: { t: '이 Mac의 에이전트를 연결해요', s: '각자 쓰는 에이전트를 그대로 써요. 로그인도 사용량도 내 것 그대로예요.', cap: '연결한 에이전트는 채널과 에이전트 화면에서 바로 써요.', label: '에이전트 연결' },
  bot: { t: '내 봇을 준비해요', s: '채널에서 @로 부르는 봇이에요. 내 Mac에서 답해요.', cap: '동료가 채널에서 내 봇을 부르면 이렇게 보여요.', label: '내 봇' },
  notify: { t: '놓치지 않게 알려 드릴까요?', s: '나에게 온 질문, 멘션, 승인 요청을 Mac 알림으로 알려요.', cap: '알림과 Dock 숫자가 이렇게 보여요.', label: '알림' },
  done: { t: '준비가 끝났어요', s: '선택한 것은 모두 설정에서 다시 바꿀 수 있어요.', cap: '이 모습 그대로 열려요.', label: '준비 끝' },
};
const MODES = [['system', 'Mac 설정 따르기'], ['light', '밝게'], ['dark', '어둡게']];
const HOURS = [['off', '항상'], ['weekdays', '평일만'], ['daily', '시간 정하기']];
const HOURS_TEXT = { off: '항상', weekdays: '평일만', daily: '정한 시간' };
const accName = (v) => (v === 'custom' ? '직접 선택한 색' : ACCENT_PRESETS.find((a) => a.value === v)?.label || '파랑');
const DESC = { on: '사용 가능', off: '사용 가능', login: '로그인 필요', none: '설치 필요', term: '터미널 탭에서 실행' };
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
  const name = st.name.trim() || user?.name || '나';
  const botName = st.alias.trim() || `${name}님의 봇`;

  useEffect(() => { const t = setTimeout(() => sheet.current?.focus({ preventScroll: true }), 60); return () => clearTimeout(t); }, []);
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
    } catch (e) { patch({ saving: false, err: e.message || '프로필을 저장하지 못했어요. 다시 시도해 주세요.' }); return false; }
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
      patch((c) => ({ scanN: n, scanCur: `${a.label} 확인 중 · ${a.cmd}`, found: c.found + (info && (info.available || info.connected) && a.connect !== 'terminal' ? 1 : 0) }));
    }
    await new Promise((r) => setTimeout(r, 360));
    if (run === scanRun.current) patch({ scan: 'done' });
  }, [patch, refreshCheck]);
  useEffect(() => { if (key === 'agents' && st.scan === 'idle') startScan(); }, [key, st.scan, startScan]);
  const connect = async (id) => {
    patch((c) => ({ busy: { ...c.busy, [id]: true }, note: { ...c.note, [id]: '' } }));
    try {
      const { connected } = await window.room.connectLocalAgents(id);
      if (!connected.length) patch((c) => ({ note: { ...c.note, [id]: `이 Mac에서 ${localAgentOf(id)?.label || id} 로그인을 찾지 못했어요. 설치하고 로그인한 뒤 다시 눌러 주세요.` } }));
      await refreshCheck(true);
    } catch (e) { patch((c) => ({ note: { ...c.note, [id]: e.message || '연결하지 못했어요.' } })); }
    patch((c) => ({ busy: { ...c.busy, [id]: false } }));
  };
  const disconnect = async (id) => { try { await window.room.disconnectLocalAgent(id); await refreshCheck(true); onToast?.(`${localAgentOf(id)?.label || id} 연결을 끊었어요.`); } catch (e) { onToast?.(e.message, null, 'error'); } };
  const login = async (id) => {
    patch((c) => ({ busy: { ...c.busy, [id]: 'login' } }));
    try { await window.room.aiLogin(id); } catch (e) { onToast?.(e.message || '터미널을 열지 못했어요.', null, 'error'); }
    const back = () => { window.removeEventListener('focus', back); patch((c) => ({ busy: { ...c.busy, [id]: false }, ready: { ...c.ready, [id]: true } })); refreshCheck(true); };
    window.addEventListener('focus', back, { once: true });
  };
  const canAll = catalog.filter((a) => ['off'].includes(statusOf(a)));
  const connectAll = () => canAll.forEach((a, i) => setTimeout(() => connect(a.id), i * 140));
  const connected = catalog.filter((a) => st.check?.[a.id]?.connected);

  // ---- 봇: 별칭은 [계속]에서, 플랫폼·남이 부르기는 고르는 즉시
  async function saveAlias() {
    const next = cleanAlias(st.alias);
    const problem = aliasProblem(next);
    if (problem) { patch({ err: problem }); return false; }
    if (!next) return true;
    try { await window.room.api('PUT', '/api/me/bot', { alias: next }); return true; } catch (e) { patch({ err: e.message || '별칭을 저장하지 못했어요. 다시 시도해 주세요.' }); return false; }
  }
  const setPlat = async (id) => {
    patch({ plat: id, platMenu: null }); setTick((n) => n + 1);
    try { if (id) { if (botPlatformOk(id)) await window.room.api('PUT', '/api/me/bot', { platform: id }); onPrefs?.({ defaultAi: id }); } } catch (e) { onToast?.(e.message || '기본 플랫폼을 바꾸지 못했어요.', null, 'error'); }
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
    if (st.quit) { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onQuit?.(key); } return; } // 그만두기 확인 창이 떠 있으면 ⌘↵ 는 [그만두기]
    if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); if (e.target?.dataset?.o === 'q' && st.q) { patch({ q: '' }); return; } askQuit(); }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); next(); }
  };

  const eyebrow = key === 'welcome' ? `${name} 님, 반가워요` : st.flow === 'device' && st.i === 0 ? '이 Mac에서 처음 열었어요' : st.resumed ? '이어서 할게요' : '';
  const sub = st.flow === 'device' && key === 'agents' ? '프로필과 화면은 다른 기기에서 정한 그대로예요. 이 Mac에서만 정할 두 가지를 마저 해요.' : STEPS[key].s;
  const toneNow = st.tone ?? TONE_AUTO(user?.id);

  return (
    <div className="ob" data-step={key} onKeyDown={onKey}>
      <div className="ob-sheet" ref={sheet} tabIndex={-1} role="dialog" aria-label="처음 설정">
        <div className="ob-left">
          <div className="ob-top">
            {key === 'welcome' ? <><Mark size={22} /><b>ohabout</b><span className="grow" /></>
              : <div className="ob-prog">{pills.map((p, j) => <button key={p} type="button" className={j === pi ? 'on' : (j < pi || key === 'done') ? 'done' : ''} title={`${j + 1}. ${STEPS[p].label}`} aria-label={`${j + 1}단계: ${STEPS[p].label}`} onClick={() => go(F.indexOf(p))}><i /></button>)}<span>{key === 'done' ? '모두 마쳤어요' : `${pi + 1} / ${pills.length}`}</span></div>}
            <button type="button" className="icon-btn ob-x" title="처음 설정 닫기" aria-label="처음 설정 닫기" onClick={askQuit}><Icon.Close size={16} /></button>
          </div>
          <div className="ob-head">
            {eyebrow && <div className="ob-eyebrow">{eyebrow}</div>}
            <div className={`ob-title${key === 'welcome' ? ' big' : ''}`}>{STEPS[key].t}</div>
            <div className="ob-sub">{sub}</div>
          </div>
          <div className="ob-body">
            <div className={`ob-step k-${key}`} data-dir={st.dir} key={`${key}-${st.dir}-${st.i}`}>
              {key === 'welcome' && <Welcome />}
              {key === 'profile' && <ProfileStep st={st} patch={patch} name={name} onPhoto={pickPhoto} user={user} toneNow={toneNow} />}
              {key === 'look' && <LookStep st={st} setLook={setLook} />}
              {key === 'agents' && <AgentsStep st={st} patch={patch} catalog={catalog} terms={terms} statusOf={statusOf} canAll={canAll} connect={connect} disconnect={disconnect} login={login} connectAll={connectAll} onRescan={() => { patch({ scan: 'idle', q: '' }); }} />}
              {key === 'bot' && <BotStep st={st} patch={patch} connected={connected} platNow={platNow} name={name} onOthers={setOthers} onGoAgents={() => go(F.indexOf('agents'))} hasAgents={F.includes('agents')} onReplay={() => setTick((n) => n + 1)} />}
              {key === 'notify' && <NotifyStep st={st} patch={patch} toggle={toggleNotify} test={sendTest} setHours={setHours} onDock={(v) => { patch({ dock: v }); onPrefs?.({ dockBadge: v }); }} />}
              {key === 'done' && <DoneStep st={st} F={F} go={go} connected={connected} platNow={platNow} name={name} botName={botName} />}
            </div>
            {st.err && <div className="ob-err" role="alert">{st.err}</div>}
          </div>
          <div className="ob-foot">
            {key !== 'done' && <button type="button" className="btn text" onClick={skip}>{key === 'welcome' ? '전부 나중에 하기' : '나중에 하기'}</button>}
            <span className="grow" />
            {st.i > 0 && <button type="button" className="btn" onClick={() => go(st.i - 1)}>이전</button>}
            <button type="button" className="btn primary" disabled={st.saving} onClick={next}>{key === 'welcome' ? '시작하기' : key === 'done' ? '시작하기' : '계속'}<span className="kbds"><span className="kbd">⌘</span><span className="kbd">↵</span></span></button>
          </div>
        </div>
        <div className="ob-right">
          <span className="cap">{key === 'welcome' ? '이렇게 함께 일해요' : '미리보기 · 선택하면 바로 바뀌어요'}</span>
          <div className="pvwrap"><Preview k={key} st={st} name={name} botName={botName} toneNow={toneNow} user={user} connected={connected} platNow={platNow} replay={tick} /></div>
          <span className="cap">{STEPS[key].cap}</span>
        </div>
      </div>
      <div className={`ob-banner glass${st.banner ? ' show' : ''}`} key={`b${st.banner}`} role="status"><span className="ob-app">o</span><div><b>이동료</b><span>회의실 예약했어요. 4시에 봬요.</span></div><small>지금</small></div>
      {cropping && <PhotoCrop img={cropping} onClose={() => setCropping(null)} onApply={(area) => { patch({ photo: cropPhoto(cropping, area), hasPhoto: true }); setCropping(null); }} />}
      {st.platMenu && (
        <Menu anchor={st.platMenu} align="left" onClose={() => patch({ platMenu: null })} width={Math.max(240, st.platMenu.offsetWidth || 240)}>
          {connected.map((a) => <MenuItem key={a.id} icon={<AgentIcon icon={a.icon} label={a.label} size={16} />} checked={platNow?.id === a.id} hint={a.cmd} onClick={() => setPlat(a.id)}>{a.label}</MenuItem>)}
          <div className="menu-sep" role="separator" />
          <MenuItem icon={<Icon.Clock size={15} />} checked={!platNow} onClick={() => setPlat('')}>나중에 선택하기</MenuItem>
        </Menu>
      )}
      {st.quit && (
        <Modal size="confirm" footLine title="처음 설정을 그만둘까요?" desc="지금까지 선택한 것은 저장돼요. 남은 단계는 다음에 앱을 열 때 이어서 할 수 있어요." onClose={() => patch({ quit: false })} foot={<>
          <button type="button" className="btn" onClick={() => patch({ quit: false })}>계속 설정하기</button>
          <button type="button" className="btn primary" onClick={() => onQuit?.(key)}>그만두기<Kbd keys="⌘↵" /></button>
        </>} />
      )}
    </div>
  );
}

// ---------- 왼쪽 단계 본문
function Welcome() {
  const rows = [['chat', '채널', '질문하면 받은 사람의 봇이 먼저 조사해서 답을 올려요.'], ['bot', '봇', '@로 부르면 내 Mac의 에이전트가 답해요. 결정은 사람이 내려요.'], ['spark', '작업 공간', '맡긴 일의 진행과 승인 요청을 한곳에서 봐요.']];
  const I = { chat: Icon.Chat, bot: Icon.Bot, spark: Icon.Spark };
  return <div className="feat">{rows.map(([ic, t, d], k) => { const C = I[ic]; return <div key={t} style={{ '--k': k }}><span className="fi"><C size={18} /></span><span><b>{t}</b><small>{d}</small></span></div>; })}</div>;
}
function ProfileStep({ st, patch, name, onPhoto, user, toneNow }) {
  const input = useRef(null);
  const shownPhoto = st.photo !== undefined ? st.photo : null;
  return (
    <>
      <div className="two">
        <div className="fld"><label htmlFor="obName">이름</label><input className="input" id="obName" value={st.name} maxLength={20} data-autofocus onChange={(e) => patch({ name: e.target.value })} /></div>
        <div className="fld"><label htmlFor="obTitle">직함 <small>(선택)</small></label><input className="input" id="obTitle" value={st.title} maxLength={24} placeholder="예: 백엔드 개발" onChange={(e) => patch({ title: e.target.value })} /></div>
      </div>
      {!st.name.trim() && <small className="ob-warn">이름을 비워 두면 지금 쓰는 이름을 그대로 써요.</small>}
      <div className="fld"><span className="lbl">프로필 사진</span>
        <div className="swatches ob-tones" role="radiogroup" aria-label="아바타 색">
          {[0, 1, 2, 3, 4, 5].map((t) => <button key={t} type="button" role="radio" aria-checked={!st.hasPhoto && toneNow === t} className={`sw tone${t}${!st.hasPhoto && toneNow === t ? ' on' : ''}`} title={`색 ${t + 1}`} aria-label={`색 ${t + 1}`} onClick={() => patch({ tone: t, photo: st.hasPhoto ? '' : undefined, hasPhoto: false })}>{name[0]}</button>)}
          <span className="ob-swsep" />
          <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { onPhoto(e.target.files?.[0]); e.target.value = ''; }} />
          <button type="button" className={`sw ob-swphoto${st.hasPhoto ? ' on' : ''}`} title={st.hasPhoto ? '사진 바꾸기' : '사진 올리기'} aria-label="사진 올리기" onClick={() => input.current?.click()}>{st.hasPhoto ? <Avatar id={user?.id} name={name} tone={st.tone ?? undefined} photo={shownPhoto ?? undefined} size="md" /> : <Icon.Camera size={15} />}</button>
        </div>
        <small>사진이 없으면 이름 첫 글자와 선택한 색으로 보여요.</small>
      </div>
    </>
  );
}
function LookStep({ st, setLook }) {
  const Thumb = ({ m }) => <div className="hd" data-mode={m}><span className="s" /><span className="m"><i /><i /><i /></span></div>;
  return (
    <>
      <div className="fld"><span className="lbl">밝기</span>
        <div className="ttiles">{MODES.map(([v, l]) => <button key={v} type="button" className={`ttile${st.mode === v ? ' on' : ''}`} onClick={() => setLook({ mode: v })}><span className="tthumb">{v === 'system' ? <><Thumb m="light" /><Thumb m="dark" /></> : <Thumb m={v} />}</span>{l}</button>)}</div>
      </div>
      <div className="fld"><span className="lbl">강조색 <small>{accName(st.accent)}</small></span>
        <div className="swatches" role="radiogroup" aria-label="강조색">{ACCENT_PRESETS.map((a) => <button key={a.value} type="button" role="radio" aria-checked={st.accent === a.value} className={`sw${st.accent === a.value ? ' on' : ''}`} style={{ background: `var(--sw-${a.value})` }} title={a.label} aria-label={a.label} onClick={() => setLook({ accent: a.value })} />)}</div>
      </div>
      <div className="fld"><span className="lbl">메시지 간격</span>
        <div className="seg" role="radiogroup">{[[false, '넉넉하게'], [true, '촘촘하게']].map(([v, l]) => <button key={l} type="button" role="radio" aria-checked={st.dense === v} className={`seg-item${st.dense === v ? ' on' : ''}`} onClick={() => setLook({ dense: v })}>{l}</button>)}</div>
      </div>
    </>
  );
}
function AgentRow({ a, status, st, connect, disconnect, login, patch, k }) {
  const busy = st.busy[a.id];
  const info = st.check?.[a.id];
  const descLine = status === 'on' ? '연결됨 · 채널과 에이전트 화면에서 써요' : status === 'login' && busy === 'login' ? '터미널에서 로그인하는 중' : st.ready[a.id] && status === 'off' ? '로그인했어요 · 연결할 수 있어요' : DESC[status];
  let slot;
  if (status === 'on') slot = <button type="button" className="pill ok ob-conn" title="연결 끊기" onClick={() => disconnect(a.id)}><Icon.Check size={12} /><span>연결됨</span></button>;
  else if (busy === true) slot = <span className="pill"><span className="spin" />연결하는 중</span>;
  else if (busy === 'login') slot = <span className="pill warn"><span className="spin" />로그인 기다리는 중</span>;
  else if (status === 'off') slot = <button type="button" className="btn sm" onClick={() => connect(a.id)}>연결</button>;
  else if (status === 'login') slot = <button type="button" className="btn sm" onClick={() => login(a.id)}><Icon.Terminal size={13} />로그인</button>;
  else if (status === 'none') slot = <button type="button" className="btn sm text" onClick={(e) => patch({ how: { id: a.id, at: e.currentTarget } })}>설치 방법</button>;
  else slot = <span className="pill" title="에이전트 화면의 터미널 탭에서 바로 실행해요"><Icon.Terminal size={12} />터미널</span>;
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
  const total = catalog.length + terms.length;
  if (st.scan !== 'done') {
    const found = catalog.filter((a) => st.check?.[a.id] && statusOf(a) !== 'none').slice(0, st.found);
    return (
      <>
        <div className="ob-scan"><div className="ob-scanh"><span className="spin acc" /><b>이 Mac에서 찾는 중</b><small className={st.found ? 'ob-found' : ''}>{st.found ? `${st.found}개 찾음` : ''}</small><span className="grow" /><small>{st.scanN} / {total} 확인</small></div>
          <div className="ob-scanbar"><i style={{ width: `${(st.scanN / total) * 100}%` }} /></div>
          <small className="ob-scancur">{st.scanCur || '설치된 프로그램과 로그인을 살펴보고 있어요'}</small></div>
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
        <label className="ob-find"><Icon.Search size={14} /><input className="input" data-o="q" value={st.q} placeholder={`플랫폼 찾기 · ${total}개`} aria-label="플랫폼 찾기" spellCheck="false" onChange={(e) => patch({ q: e.target.value })} />{st.q && <button type="button" className="icon-btn" title="지우기" aria-label="찾기 지우기" onClick={() => patch({ q: '' })}><Icon.Close size={12} /></button>}</label>
        <button type="button" className="icon-btn" title="다시 찾기" aria-label="다시 찾기" onClick={onRescan}><Icon.Refresh size={15} /></button>
        <button type="button" className="btn sm ob-all" disabled={!canAll.length} onClick={connectAll}>{canAll.length ? <>찾은 것 모두 연결 <span className="ob-n">{canAll.length}</span></> : haveAll ? <><Icon.Check size={13} />모두 연결했어요</> : '찾은 것 모두 연결'}</button>
      </div>
      <small className="ob-agsum">{haveAll ? `${haveAll}개를 찾았어요. 어느 것도 미리 선택해 두지 않았어요.` : '이 Mac에서 사용할 수 있는 에이전트를 찾지 못했어요.'}</small>
      <div className="ob-ags">
        {!haveAll && !q && <div className="ob-agemp"><Icon.Laptop size={22} /><b>이 Mac에서 찾지 못했어요</b><small>에이전트를 설치하고 로그인한 뒤 ‘다시 확인’을 눌러 주세요.</small><button type="button" className="btn sm" onClick={onRescan}><Icon.Refresh size={13} />다시 확인</button></div>}
        {q && !have.length && !none.length && !term.length ? <div className="ob-agemp"><Icon.Search size={20} /><b>“{st.q}”에 맞는 플랫폼이 없어요</b><small>목록에 없는 플랫폼도 ACP로 연결할 수 있어요.<br />설정 › 에이전트 연결에서 명령을 직접 넣어 더해요.</small></div> : <>
          {group('have', '이 Mac에 있어요', have, false)}{group('none', '설치되지 않은 플랫폼', none, true)}{group('term', '터미널에서 쓰는 에이전트', term, true)}</>}
      </div>
      <small className="ob-agnote2"><Icon.Plug size={12} />목록에 없는 플랫폼도 ACP로 연결돼요. 설정 › 에이전트 연결에서 더할 수 있어요.</small>
      {st.how && <HowPop how={st.how} onClose={() => patch({ how: null })} onRescan={onRescan} />}
    </>
  );
}
function HowPop({ how, onClose, onRescan }) {
  const a = localAgentOf(how.id);
  const [state, setState] = useState('');
  if (!a) return null;
  return (
    <Menu anchor={how.at} align="right" onClose={onClose} width={268} keyNav={false}>
      <div className="ob-how">
        <div className="ob-howh"><AgentIcon icon={a.icon} label={a.label} size={18} /><b>{a.label}</b><code>{a.cmd}</code></div>
        <p>{state || '이 Mac에서 찾지 못했어요. 설치하고 로그인한 뒤 ‘다시 확인’을 눌러 주세요.'}</p>
        <div className="ob-howact"><button type="button" className="btn sm text" onClick={() => window.room.openExternal(a.homepage)}><Icon.Out size={13} />설치 안내 열기</button>
          <button type="button" className="btn sm" onClick={() => { setState('아직 찾지 못했어요. 설치를 마쳤는지 확인해 주세요.'); onRescan(); }}><Icon.Refresh size={13} />다시 확인</button></div>
      </div>
    </Menu>
  );
}
function Toggle({ on, onChange, label }) {
  return <button type="button" className={`toggle${on ? ' on' : ''}`} role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}><i /></button>;
}
function BotStep({ st, patch, connected, platNow, name, onOthers, onGoAgents, hasAgents }) {
  return (
    <>
      <div className="fld"><label htmlFor="obAlias">별칭 <small>(선택)</small></label>
        <div className="ob-alias"><span>@</span><input className="input" id="obAlias" value={st.alias} maxLength={16} placeholder={`${name}님의 봇`} onChange={(e) => patch({ alias: e.target.value.replace(/\s/g, ''), err: '' })} /></div>
        <small>비워 두면 기본 이름을 써요. 다른 사람이 @별칭으로 내 봇을 불러요.</small></div>
      <div className="fld"><span className="lbl">봇이 답할 플랫폼</span>
        {connected.length
          ? <><button type="button" className="btn ob-plat" onClick={(e) => patch({ platMenu: e.currentTarget })}>{platNow ? <><AgentIcon icon={platNow.icon} label={platNow.label} size={18} /><span>{platNow.label}</span></> : <span className="ob-platn"><Icon.Bot size={15} />나중에 선택하기</span>}<span className="grow" /><Icon.Down size={14} /></button><small>연결한 {connected.length}개 가운데서 선택해요.</small></>
          : <div className="ob-nobot"><Icon.Plug size={16} /><span className="grow">연결한 에이전트가 아직 없어요. 앞 단계에서 연결하거나, 나중에 설정 › 봇에서 선택해도 돼요.</span>{hasAgents && <button type="button" className="btn sm" onClick={onGoAgents}>연결하러 가기</button>}</div>}
      </div>
      <div className="fld-row"><div><b>다른 사람이 내 봇 부르기</b><small>채널 구성원이 @로 부르면 내 Mac에서 읽기 전용으로 답해요. 사용량은 내 몫이에요.</small></div><Toggle on={st.others} onChange={onOthers} label="다른 사람이 내 봇 부르기" /></div>
    </>
  );
}
function NotifyStep({ st, patch, toggle, test, setHours, onDock }) {
  const sub = st.perm === 'denied' ? 'macOS 설정 › 알림에서 ohabout을 허용해야 받을 수 있어요.' : st.perm === 'ask' ? 'macOS가 허용할지 묻고 있어요. 오른쪽 창에서 선택해 주세요.' : '켜면 macOS가 알림을 허용할지 한 번 물어요.';
  return (
    <>
      <div className="fld-row"><div><b>Mac 알림 받기</b><small>{sub}</small></div><button type="button" className="btn sm text" onClick={() => (st.notify ? test() : patch({ nudge: Date.now() }))}>시험 알림 보내기</button><Toggle on={st.notify || st.perm === 'ask'} onChange={toggle} label="Mac 알림 받기" /></div>
      {st.perm === 'denied' && <div className="ob-note warn"><Icon.Alert size={15} /><span>알림을 허용하지 않았어요. 시스템 설정 › 알림 › ohabout에서 켤 수 있어요.</span><BusyButton className="btn sm" onClick={() => window.room.setupOpenNotifySettings().catch(() => {})}>시스템 설정 열기</BusyButton></div>}
      <div className="fld-row"><div><b>알림 받는 시간</b><small>이 시간 밖에는 조용히 쌓아 둬요.</small></div>
        <div className="seg" role="radiogroup">{HOURS.map(([v, l]) => <button key={v} type="button" role="radio" aria-checked={st.hours === v} className={`seg-item${st.hours === v ? ' on' : ''}`} onClick={() => setHours(v)}>{l}</button>)}</div></div>
      {st.hours === 'daily' && <div className="ob-hours"><span>매일</span><input className="input" value={st.start} aria-label="시작 시각" onChange={(e) => patch({ start: e.target.value })} onBlur={(e) => setHours('daily', { start: /^\d{2}:\d{2}$/.test(e.target.value) ? e.target.value : '09:00' })} /><span>부터</span><input className="input" value={st.end} aria-label="끝 시각" onChange={(e) => patch({ end: e.target.value })} onBlur={(e) => setHours('daily', { end: /^\d{2}:\d{2}$/.test(e.target.value) ? e.target.value : '18:00' })} /><span>까지 알려요</span></div>}
      <div className="fld-row"><div><b>Dock에 안 읽은 수 보이기</b><small>앱 아이콘에 숫자가 붙어요.</small></div><Toggle on={st.dock} onChange={onDock} label="Dock에 안 읽은 수 보이기" /></div>
    </>
  );
}
function DoneStep({ st, F, go, connected, platNow, name, botName }) {
  const line = (ok, text, step) => (
    <button type="button" className={`ck ob-sumln${ok ? ' on' : ''}`} key={step + text} onClick={() => F.includes(step) && go(F.indexOf(step))}>
      <span className="ck-box">{ok ? <Icon.Check size={12} /> : null}</span><span className="grow">{text}</span>{F.includes(step) && <small>바꾸기<Icon.Chevron size={11} /></small>}
    </button>
  );
  const list = [];
  if (st.flow === 'full') { list.push(line(true, `${st.name.trim() || '이름 없음'}${st.title.trim() ? ` · ${st.title.trim()}` : ''}`, 'profile')); list.push(line(true, `화면 ${MODES.find((m) => m[0] === st.mode)?.[1]} · ${accName(st.accent)}${st.dense ? ' · 촘촘하게' : ''}`, 'look')); }
  list.push(line(connected.length > 0, connected.length ? `에이전트 ${connected.slice(0, 3).map((a) => a.label).join(', ')}${connected.length > 3 ? ` 외 ${connected.length - 3}개` : ''} 연결` : '에이전트는 나중에 연결', 'agents'));
  if (st.flow === 'full') list.push(line(!!platNow, platNow ? `${botName} · ${platNow.label}` : `${botName} · 플랫폼은 나중에 선택하기`, 'bot'));
  list.push(line(st.notify, st.notify ? `Mac 알림 켬 · ${HOURS_TEXT[st.hours]}${st.dock ? ' · Dock 숫자' : ''}` : 'Mac 알림은 나중에 켜기', 'notify'));
  void name;
  return (
    <>
      <div className="sum">{list}</div>
      <div className="ob-keyh">이것만 알면 돼요</div>
      <div className="keys">{[['⌘ K', '채널, 사람, 명령 찾기'], ['⌘ N', '새 채널 만들기'], ['@', '채널에서 봇 부르기']].map(([k2, t]) => <div key={k2}><span className="kbds">{k2.split(' ').map((c) => <span key={c} className="kbd">{c}</span>)}</span><small>{t}</small></div>)}</div>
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
  const me = <MeAv st={st} user={user} toneNow={toneNow} name={name} />;
  const bot = (s = 26) => <Av bot size={s} />;
  if (k === 'welcome') return (
    <div className="hero">
      <div className="h1" style={{ '--k': 0 }}><span className="lbl"><Icon.Chat size={13} />채널</span><div className="pv-msg"><Av ch="이" tone={3} /><div><b>이동료</b><p>만날 시간을 정해요. <span className="mention">@{name}</span> 님 어때요?</p></div></div></div>
      <div className="h2" style={{ '--k': 1 }}><span className="lbl"><Icon.Bot size={13} />봇</span><div className="pv-msg">{bot()}<div><b>{name}님의 봇</b><div className="ob-swap"><p className="ob-typing"><i /><i /><i /></p><p className="ob-lb">지난 배포 기록을 보면 목요일 오후가 가장 조용했어요.</p></div></div></div></div>
      <div className="h3" style={{ '--k': 2 }}><span className="lbl"><Icon.Spark size={13} />작업 공간</span><div className="stepl done"><span className="mk"><Icon.Check size={13} /></span>장소 후보 읽기</div><div className="stepl ob-lc"><span className="mk"><span className="ob-lcspin"><span className="spin acc" /></span><Icon.Check size={13} /></span>메모 쓰기</div></div>
    </div>
  );
  if (k === 'profile') return (
    <div className="ob-pvp"><div className="pcard"><div className={`cover tone${toneNow}`} /><div className="in"><MeAv st={st} user={user} toneNow={toneNow} name={name} big /><b>{name}</b><span>{st.title.trim() || '직함 없음'}</span><div className="st"><i />접속 중</div><div className="ob-pcact"><span><Icon.Chat size={13} />메시지</span><span><Icon.At size={13} />부르기</span></div></div></div>
      <div className="ob-pvline"><small>채널에서는</small><div className="pv-msg">{me}<div><b>{name}</b><span className="meta">{st.title.trim()}</span><p>배포 일정 공유드려요.</p></div></div></div></div>
  );
  if (k === 'agents') return (
    <div className="aglist ob-aglist">{connected.length ? <><div className="ob-aghd"><b>연결한 에이전트</b><small>{connected.length}개</small></div>{connected.slice(0, 5).map((a) => <div className="agcard" key={a.id}><AgentIcon icon={a.icon} label={a.label} size={18} tile /><div><b>{a.label}</b><small>채널에서 사용할 수 있어요</small></div><Icon.Check size={15} /></div>)}{connected.length > 5 && <div className="ob-agmore">외 {connected.length - 5}개 더</div>}</> : <div className="emp"><Icon.Plug size={20} /><span>연결한 에이전트가 여기에 모여요.<br />왼쪽에서 [연결]을 눌러 보세요.</span></div>}</div>
  );
  if (k === 'bot') return (
    <div className="chat ob-chat" key={`${replay}-${st.others}`}><div className="ob-chath"><Tile ch="주" tone={0} size={18} /><b>주말 모임</b><small>구성원 4명 · 봇 1</small></div>
      <div className="pv-msg ob-m1"><Av ch="이" tone={3} /><div><b>이동료</b><span className="meta">기획</span><p><span className="mention">@{botName}</span> 지난 배포에서 뭐가 문제였죠?</p></div></div>
      {st.others ? <div className="pv-msg ob-m2">{bot()}<div><b>{botName}</b>{platNow && <span className="meta">{platNow.label}</span>}<div className="ob-swap"><p className="ob-typing"><i /><i /><i /></p><div className="ob-lb"><p>결제 모듈 캐시가 늦게 비워졌어요. 이번에는 배포 전에 비우면 돼요.</p><span className="chipx">이동료님의 요청 · 읽기 전용</span></div></div></div></div>
        : <div className="pv-msg ob-m2 ob-off">{bot()}<div><p>{name} 님이 다른 사람의 호출을 받지 않게 해 두었어요.</p></div></div>}</div>
  );
  if (k === 'notify') { const on = st.notify && st.perm !== 'ask'; return ( // 허용을 묻는 동안·거절했을 때는 흐린 안내 알림
    <div className="desk ob-desk">
      {st.perm === 'ask' && <div className="ob-perm glass" role="alertdialog" aria-label="알림 허용"><span className="ob-app">o</span><b>“ohabout”에서 알림을 보내려고 해요</b><small>알림에는 경고, 사운드, 아이콘 배지가 포함될 수 있어요. 시스템 설정에서 바꿀 수 있어요.</small><div><span className="btn sm">허용 안 함</span><span className="btn sm primary">허용</span></div></div>}
      <div className={`mnote glass ob-pvnote${on ? '' : ' off'}`}><span className="ob-app">o</span><div><b>{on ? '이동료' : 'ohabout'}</b><span>{on ? '회의실 예약했어요. 4시에 봬요.' : '알림을 켜면 이렇게 보여요'}</span></div></div>
      <div className="ob-dock glass"><span /><span className="ob-app">o{st.dock && <span className="ob-dockbadge">3</span>}</span><span /><span /></div>
    </div>
  ); }
  // look · done
  return (
    <div className="pv"><div className="pv-side"><div className="on"><Tile ch="주" tone={0} />주말 모임</div><div><Tile ch="점" tone={1} />점심방</div><div><Tile ch="가" tone={2} />가족 사진방</div><div><Tile ch="이" tone={4} dm />이동료</div></div>
      <div className="pv-main" style={{ '--pv-gap': `${st.dense ? 6 : 12}px` }}><div className="pv-msg"><Av ch="이" tone={3} /><div><b>이동료</b><span className="meta">기획</span><p>배포는 목요일 오후로 해요.</p></div></div>
        <div className="pv-msg">{me}<div><b>{name}</b><span className="meta">{st.title.trim()}</span><p>좋아요. <span className="mention">@{botName}</span> 체크리스트 정리해 줘</p></div></div>
        <div className="pv-msg">{bot()}<div><b>{botName}</b>{platNow && <span className="meta">{platNow.label}</span>}<p>체크리스트 세 개로 정리했어요.</p></div></div><span className="pv-btn">체크리스트 보기</span></div></div>
  );
}

// ---------- 앱 위에 남는 카드: 이어 하기, 시작 목록
export function ResumeCard({ progress, onGo, onLater, onClose }) {
  const { total, done, next } = progress;
  return (
    <div className="ob-float ob-resume glass" role="region" aria-label="처음 설정 이어 하기">
      <div className="ob-rsh"><Mark size={24} /><div className="grow"><b>처음 설정을 이어서 할까요?</b><small>{done === 0 ? `${total}단계 가운데 아직 시작하지 않았어요` : `${total}단계 가운데 ${done}단계까지 했어요`}{next ? ` · 다음은 ${STEPS[next]?.label || ''}` : ''}</small></div><button type="button" className="icon-btn" title="닫기" aria-label="닫기" onClick={onClose}><Icon.Close size={13} /></button></div>
      <div className="ob-rsbar">{Array.from({ length: total }, (_, j) => <i key={j} className={j < done ? 'done' : j === done ? 'now' : ''} />)}</div>
      <div className="ob-rsact"><button type="button" className="btn sm text" onClick={onLater}>다음에</button><button type="button" className="btn sm primary" onClick={onGo}>이어 하기</button></div>
    </div>
  );
}
export const START_TASKS = [
  { n: '첫 채널 만들기', d: '함께 일할 채널을 만들어요' },
  { n: '동료 초대하기', d: '이메일로 초대를 보내요' },
  { n: '@로 봇 불러 보기', d: '주말 모임에서 내 봇을 불러요' },
  { n: '작업 맡겨 보기', d: '에이전트에게 첫 일을 맡겨요' },
];
export function StartList({ done = [], folded = false, onToggle, onDo, onFold, onClose }) {
  const n = done.length;
  return (
    <div className={`ob-float ob-check glass${folded ? ' folded' : ''}${n === START_TASKS.length ? ' all' : ''}`} role="region" aria-label="시작 목록">
      <div className="ob-chh"><Icon.Sparkle size={15} /><b>시작 목록</b><small>{n} / {START_TASKS.length}</small>
        <button type="button" className="icon-btn" title={folded ? '펼치기' : '접기'} aria-label={folded ? '펼치기' : '접기'} onClick={onFold}><Icon.Down size={14} /></button>
        <button type="button" className="icon-btn" title="시작 목록 닫기" aria-label="시작 목록 닫기" onClick={onClose}><Icon.Close size={13} /></button></div>
      <div className="ob-chbar"><i style={{ '--p': `${(n / START_TASKS.length) * 100}%` }} /></div>
      <div className="ob-chl">{START_TASKS.map((t, i) => (
        <div className={`ob-chi${done.includes(i) ? ' done' : ''}`} key={t.n}>
          <button type="button" className={`ck${done.includes(i) ? ' on' : ''}`} aria-label={`${t.n} 끝냄 표시`} aria-pressed={done.includes(i)} onClick={() => onToggle(i)}><span className="ck-box">{done.includes(i) ? <Icon.Check size={12} /> : null}</span></button>
          <button type="button" className="ob-cht" onClick={() => onDo(i)}><span className="grow">{t.n}<small>{t.d}</small></span><span className="ob-chgo">해 보기<Icon.Chevron size={12} /></span></button>
        </div>))}</div>
      <div className="ob-chdone"><Icon.Check size={14} /><span className="grow">모두 끝냈어요. 이제 팀과 함께 써 보세요.</span><button type="button" className="btn sm text" onClick={onClose}>닫기</button></div>
    </div>
  );
}

import React, { useCallback, useEffect, useState } from 'react';
import { BusyButton, Icon, Modal, RetryButton, Select, SlideGroup, Toggle } from '../ui.jsx';
import { useBusy } from './ServiceBotParts.jsx';
import { agoText } from '../lib/serviceBots.js';
import { GOOGLE_MODES, GOOGLE_STEPS, calendarRuleSentence, connStatusOf, gmailRuleSentence, scopeChips } from '../lib/svcText.js';
import { isProjectId } from '../../core/googleSteps.mjs';
import { SOON_MINUTES, hasScope } from '../../core/hookPresets/google.mjs';
import { tSlots } from '../lib/tSlots.jsx';
import { t as tNow } from '../../core/i18n/index.mjs';
import { useT } from '../lib/i18n.jsx';

// Google(Gmail·Google Calendar) 연결 화면(서비스 봇 설계안 4.3 Google·7.3.2·7.3.5·7.9, 목업 06·07·43, 9절 PR 12).
// 토큰은 이 Mac 키체인에만 있어서 화면은 메인 프로세스(serviceBots/google/)에 물어요(window.room.svcGoogle*). 서버에는 이메일·이은 Mac·상태만 있어요.
//   useGoogle          이 Mac 의 Google 상태 + 서버의 내 Google 연결(다른 Mac 것 포함, 보기만)
//   GoogleSteps        다섯 걸음 + 세 방식(대신 해 주기·안내만·내 브라우저에서). 설정 › 연결 마법사와 봇 대화 [Google 연결 안내] 카드가 같이 써요
//   GoogleWizard       설정 › 연결 마법사(창, 목업 43)
//   GoogleMineRows     설정 › 연결 › 내 연결의 Google 줄(이 Mac·테스트 모드·[다시 연결]·[끊기]·OAuth 클라이언트 [바꾸기], 다른 Mac 은 보기만)
//   GoogleConnect      봇 연결 탭의 Gmail·Calendar 켜기(기본 꺼짐, 실행 Mac 의 연결만)
//   GoogleBotBody      카드 안: 다시 로그인·테스트 모드 띠, [보내기 허용](빨강 경고)·[일정 수정 허용], 다른 Mac 이면 보기만
//   GmailRuleFields·CalendarRuleFields  트리거 규칙 시트 칸

const open = (url) => window.room.openExternal(url);
const WIZ_KEY = 'ohabout.googleWizard';
const loadWiz = () => { try { return JSON.parse(localStorage.getItem(WIZ_KEY) || '{}'); } catch { return {}; } };
const saveWiz = (v) => { try { localStorage.setItem(WIZ_KEY, JSON.stringify(v)); } catch {} };

/** 이 Mac 의 Google 상태와 서버의 내 Google 연결 */
export function useGoogle(enabled) {
  const [st, setSt] = useState(null);
  const [server, setServer] = useState([]);
  const load = useCallback(async () => {
    if (!enabled) return;
    const [s, c] = await Promise.all([window.room.svcGoogleStatus?.().catch(() => null), window.room.api('GET', '/api/svc-connect').catch(() => null)]);
    setSt(s || null);
    setServer((c?.mine || []).filter((x) => x.provider === 'google'));
  }, [enabled]);
  useEffect(() => {
    void load();
    if (!enabled) return undefined;
    const a = window.room.onSvcGoogleChanged?.(() => { void load(); });
    const b = window.room.onEvent?.((msg) => { if (msg?.type === 'svc.connections') void load(); });
    return () => { a?.(); b?.(); };
  }, [enabled, load]);
  const here = st ? server.find((c) => c.google?.device === st.device) || null : null;
  return { st, server, here, others: server.filter((c) => c !== here), load };
}

function ScopeChips({ scopes }) {
  const { t } = useT();
  return <span className="gg-chips">{scopeChips(scopes).map((c) => <span key={c.label} className={`svc-chip${c.on ? ' ok' : ''}`}>{c.on ? <Icon.Check size={10} /> : null}{c.label}</span>)}</span>;
}

/** 걸음마다 t('bots.svcGg.showScreen'): Cloud 콘솔에서 무엇을 누르는지(화면 모습을 글로) */
const SCREEN_N = { project: 3, apis: 2, consent: 3, client: 3, login: 3 };
const screenOf = (t, id) => Array.from({ length: SCREEN_N[id] || 0 }, (_, i) => t(`bots.svcGg.screen.${id}.${i}`));

/**
 * 다섯 걸음(설정 › 연결 마법사·봇 대화 카드). 진행(끝낸 걸음·프로젝트 ID·방식)은 이 Mac 에 기억해요.
 * compact: 봇 대화 카드 안(목업 06): 걸음 칸 + 지금 걸음 설명 + [Cloud 콘솔 열기]·[이 걸음 끝]
 */
export function GoogleSteps({ g, onToast, compact = false, step: stepIn, onStep, onConnected }) {
  const { t } = useT();
  const saved = loadWiz();
  const [stepLocal, setStepLocal] = useState(saved.step || (g.st?.hasClient ? 'login' : 'project'));
  const step = stepIn ?? stepLocal;
  const setStep = (s) => { (onStep || setStepLocal)(s); saveWiz({ ...loadWiz(), step: s }); };
  const [done, setDone] = useState(saved.done || []);
  const [mode, setMode] = useState(saved.mode || 'browser');
  const [projectId, setProjectId] = useState(saved.projectId || '');
  const [testing, setTesting] = useState(!!g.st?.testing);
  const [client, setClient] = useState({ id: '', secret: '' });
  const [gc, setGc] = useState(null);
  const [showScreen, setShowScreen] = useState(false);
  const [send, setSend] = useState(false);
  const [write, setWrite] = useState(false);
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  const st = g.st;
  const i = GOOGLE_STEPS.findIndex((x) => x.id === step);
  const cur = GOOGLE_STEPS[i] || GOOGLE_STEPS[0];
  const isDone = (id) => done.includes(id) || (id === 'client' && st?.hasClient) || (id === 'login' && st?.connected && !st?.relogin);
  const finish = (id, next = true) => {
    const d = [...new Set([...done, id])];
    setDone(d);
    saveWiz({ ...loadWiz(), done: d });
    if (next && i < GOOGLE_STEPS.length - 1) setStep(GOOGLE_STEPS[i + 1].id);
  };
  const pickMode = (m) => { setMode(m); saveWiz({ ...loadWiz(), mode: m }); setError(''); if (m === 'do' && !gc) void window.room.svcGoogleGcloud('check').then(setGc, () => setGc({ installed: false })); };
  useEffect(() => { if (mode === 'do' && !gc) void window.room.svcGoogleGcloud?.('check').then(setGc, () => setGc({ installed: false })); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setTesting(!!st?.testing); }, [st?.testing]);
  const doStep = (what) => run(what, async () => {
    setError('');
    if (!isProjectId(projectId)) { setError(t('bots.svcGg.badProject')); return; }
    saveWiz({ ...loadWiz(), projectId });
    try {
      const r = await window.room.svcGoogleGcloud(what, { projectId });
      onToast(what === 'project' ? t(r.created ? 'bots.svcGg.projMade' : 'bots.svcGg.projUse', { id: r.projectId }) : t('bots.svcGg.apisOn'));
      finish(what);
    } catch (e) { setError(e.message); }
  });
  const saveClient = () => run('client', async () => {
    setError('');
    try {
      await window.room.svcGoogleSaveClient({ clientId: client.id.trim(), clientSecret: client.secret.trim(), testing });
      setClient({ id: '', secret: '' });
      await g.load();
      onToast(t('bots.svcGg.clientSaved'));
      finish('client');
    } catch (e) { setError(e.message); }
  });
  const dropJson = (file) => run('client', async () => {
    setError('');
    try {
      if (!file || file.size > 20000) throw new Error(t('bots.svcGg.badFile'));
      await window.room.svcGoogleClientJson(await file.text());
      if (testing) await window.room.svcGoogleSetTesting(true);
      await g.load();
      onToast(t('bots.svcGg.jsonRead'));
      finish('client');
    } catch (e) { setError(e.message); }
  });
  const login = () => run('login', async () => {
    setError('');
    try {
      if (testing !== !!st?.testing && st?.hasClient) await window.room.svcGoogleSetTesting(testing);
      const r = await window.room.svcGoogleLogin({ send, calendarWrite: write });
      await g.load();
      onToast(t('bots.svcGg.signedIn', { email: r.email }));
      finish('login', false);
      onConnected?.(r);
    } catch (e) { if (e?.code !== 'cancelled' && !/취소/.test(e.message)) setError(e.message); } // hangul-ok: legacy fallback (older Korean cancel text; the code is checked first)
  });
  const links = cur.links(projectId);
  const body = (
    <div className="gg-body">
      {!compact && <h4>{cur.title}</h4>}
      <p className="gg-text">{cur.body.split('**').map((part, k) => (k % 2 ? <b key={k}>{part}</b> : part))}</p>
      {cur.warn && <div className="svc-note warn"><Icon.Info size={14} /><span>{cur.warn}</span></div>}
      {cur.id === 'consent' && (
        <label className="svc-form-line"><Toggle checked={testing} label={t('bots.svcGg.testLabel')} onChange={setTesting} /><span>{t('bots.svcGg.testBody')}</span></label>
      )}
      {mode === 'do' && cur.gcloud && (
        <div className="gg-do">
          {gc?.installed === false && <div className="svc-note"><Icon.Info size={14} /><span>{t('bots.svcGg.noGcloud')}</span></div>}
          {gc?.installed && (
            <>
              <small className="svc-mut">{t('bots.svcGg.gcAcct', { acct: gc.account || t('bots.svcGg.gcNeed') })}</small>
              <div className="gh-line">
                <input className="input sm mono" value={projectId} placeholder="ohabout-bots-1" onChange={(e) => setProjectId(e.target.value.trim())} aria-label={t('bots.svcGg.projIdAria')} />
                <BusyButton className="btn sm primary" busy={busy === cur.gcloud} busyText={t('bots.svcGg.gcRunning')} disabled={!gc.account || !!busy} onClick={() => doStep(cur.gcloud)}>{cur.gcloud === 'project' ? t('bots.svcGg.doProject') : t('bots.svcGg.doApis')}</BusyButton>
              </div>
            </>
          )}
        </div>
      )}
      {mode === 'do' && !cur.gcloud && cur.id !== 'login' && cur.id !== 'client' && <small className="svc-mut">{t('bots.svcGg.consoleNote')}</small>}
      {cur.id !== 'client' && cur.id !== 'login' && mode !== 'guide' && links.length > 0 && !compact && (
        <div className="gh-line">{links.map((l) => <button key={l.url} type="button" className="btn sm" onClick={() => open(l.url)}><Icon.Out size={12} />{l.label}</button>)}</div>
      )}
      {cur.id === 'apis' && !projectId && mode !== 'do' && (
        <div className="gh-line"><span className="svc-mut">{t('bots.svcGg.madeProjId')}</span><input className="input sm mono" value={projectId} placeholder="ohabout-bots-1" onChange={(e) => { setProjectId(e.target.value.trim()); saveWiz({ ...loadWiz(), projectId: e.target.value.trim() }); }} aria-label={t('bots.svcGg.projIdAria')} /></div>
      )}
      {cur.id === 'client' && (
        <>
          {mode !== 'guide' && links.length > 0 && <div className="gh-line">{links.map((l) => <button key={l.url} type="button" className="btn sm" onClick={() => open(l.url)}><Icon.Out size={12} />{l.label}</button>)}</div>}
          <label className="gg-drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void dropJson(e.dataTransfer.files?.[0]); }}>
            <Icon.Download size={14} /><span>{tSlots(t, 'bots.svcGg.dropJson', { code: <b>client_secret_….json</b> })}</span>
            <input type="file" accept="application/json,.json" hidden onChange={(e) => void dropJson(e.target.files?.[0])} />
          </label>
          <div className="gg-two">
            <span className="svc-mut">{t('bots.svcGg.clientId')}</span>
            <input className="input mono" value={client.id} placeholder="1234567890-abc.apps.googleusercontent.com" onChange={(e) => setClient({ ...client, id: e.target.value })} aria-label={t('bots.svcGg.clientId')} autoComplete="off" />
            <span className="svc-mut">{t('bots.svcGg.clientSecret')}</span>
            <input className="input mono" type="password" value={client.secret} placeholder="GOCSPX-…" onChange={(e) => setClient({ ...client, secret: e.target.value })} aria-label={t('bots.svcGg.clientSecret')} autoComplete="off" />
          </div>
          <div className="gh-line">
            {st?.hasClient && <small className="conn-ok"><Icon.Check size={11} />{t('bots.svcGg.hasClient')}<code>{st.clientHint}</code></small>}
            <span className="grow" />
            <BusyButton className="btn sm" busy={busy === 'client'} disabled={!client.id.trim() || !!busy} onClick={saveClient}>{st?.hasClient ? t('bots.svcGg.change') : t('bots.svcGg.put')}</BusyButton>
          </div>
        </>
      )}
      {cur.id === 'login' && (
        <>
          <label className="svc-form-line"><Toggle checked={send} label={t('bots.svcGg.askSend')} onChange={setSend} /><span>{t('bots.svcGg.askSendBody')}</span></label>
          <label className="svc-form-line"><Toggle checked={write} label={t('bots.svcGg.askWrite')} onChange={setWrite} /><span>{t('bots.svcGg.askWriteBody')}</span></label>
          <div className="gh-line">
            {st?.loggingIn
              ? <><span className="svc-mut">{t('bots.svcGg.waitConsent')}</span><BusyButton className="btn sm text" onClick={() => window.room.svcGoogleCancelLogin()}>{t('bots.svcGh.cancel')}</BusyButton></>
              : <BusyButton className="btn sm primary" busy={busy === 'login'} busyText={t('bots.svcGg.waiting')} disabled={!st?.hasClient || !!busy} onClick={login}><Icon.Mail size={12} />{t('bots.svcGg.googleSignIn')}</BusyButton>}
            {!st?.hasClient && <small className="svc-mut">{t('bots.svcGg.needClient')}</small>}
          </div>
          {st?.connected && !st.relogin && <div className="gg-done"><Icon.Check size={13} /><b>{st.email}</b><ScopeChips scopes={st.scopes} /></div>}
        </>
      )}
      {!compact && (
        <>
          <button type="button" className="link-btn gg-screen" onClick={() => setShowScreen(!showScreen)}><Icon.Right size={11} style={{ transform: showScreen ? 'rotate(90deg)' : undefined }} />{t('bots.svcGg.showScreen')}</button>
          {showScreen && <ol className="gg-screen-list">{screenOf(t, cur.id).map((ln) => <li key={ln}>{ln}</li>)}</ol>}
        </>
      )}
      {error && <p className="svc-setup-error" role="alert">{error}</p>}
    </div>
  );
  return (
    <div className={`gg-steps${compact ? ' compact' : ''}`}>
      <SlideGroup className="gg-modes" role="radiogroup" aria-label={t('bots.svcGg.modeAria')}>
        {GOOGLE_MODES.map((m) => <button key={m.id} type="button" role="radio" aria-checked={mode === m.id} className={`gg-mode${mode === m.id ? ' on' : ''}`} title={m.desc} onClick={() => pickMode(m.id)}>{m.label}</button>)}
      </SlideGroup>
      <ol className="gg-tabs" aria-label={t('bots.svcGg.stepsAria')}>
        {GOOGLE_STEPS.map((s, k) => (
          <li key={s.id}><button type="button" className={`${s.id === step ? 'now' : ''}${isDone(s.id) ? ' done' : ''}`} onClick={() => setStep(s.id)} aria-current={s.id === step ? 'step' : undefined}>
            <i aria-hidden="true">{isDone(s.id) && s.id !== step ? <Icon.Check size={10} /> : k + 1}</i>{s.short}
          </button></li>
        ))}
      </ol>
      {compact && <b className="gg-title">{cur.title}</b>}
      {body}
      {compact && (
        <div className="gh-line gg-foot">
          <span className="grow" />
          {cur.id !== 'login' && cur.id !== 'client' && mode !== 'guide' && links[0] && <button type="button" className="btn sm" onClick={() => open(links[0].url)}><Icon.Out size={12} />{links[0].label}</button>}
          {cur.id !== 'login' && cur.id !== 'client' && <button type="button" className="btn sm primary" onClick={() => finish(cur.id)}>{t('bots.svcGg.stepDone')}</button>}
        </div>
      )}
      {!compact && <WizardNav i={i} cur={cur} isDone={isDone} setStep={setStep} finish={finish} />}
    </div>
  );
}
function WizardNav({ i, cur, isDone, setStep, finish }) {
  const { t } = useT();
  return (
    <div className="gg-nav">
      <button type="button" className="btn" disabled={i === 0} onClick={() => setStep(GOOGLE_STEPS[i - 1].id)}>{t('bots.svcGg.prev')}</button>
      <span className="grow" />
      {i < GOOGLE_STEPS.length - 1 && <button type="button" className="btn primary" disabled={cur.id === 'client' && !isDone('client')} onClick={() => finish(cur.id)}>{t('bots.svcGg.next')}</button>}
    </div>
  );
}

/** 설정 › 연결 마법사(목업 43) */
export function GoogleWizard({ g, onClose, onToast, start }) {
  const { t } = useT();
  const [step, setStep] = useState(start || loadWiz().step || (g.st?.hasClient ? 'login' : 'project'));
  return (
    <Modal title={t('bots.svcGg.wizTitle')} desc={t('bots.svcGg.wizDesc')} icon={<Icon.Mail size={18} />} size="lg gg-wizard" onClose={onClose}
      foot={<><span className="svc-mut gg-lock"><Icon.Lock size={12} />{t('bots.svcGg.wizFoot')}</span><button type="button" className="btn text" onClick={onClose}>{t('bots.svcGg.close')}</button></>}>
      <GoogleSteps g={g} onToast={onToast} step={step} onStep={setStep} onConnected={() => onClose()} />
    </Modal>
  );
}

const macLabel = (c) => c?.google?.deviceName || c?.label || 'Mac';
/** 설정 › 연결 › 내 연결의 Google 줄(7.9) */
export function GoogleMineRows({ g, onToast }) {
  const { t } = useT();
  const [wizard, setWizard] = useState(false); // false 면 닫힘, 아니면 시작할 걸음
  const [sure, setSure] = useState(false);
  const [busy, run] = useBusy();
  const st = g.st;
  if (!st) return null;
  const here = g.here;
  const chip = connStatusOf(st.relogin ? 'relogin' : here?.status || (st.connected ? 'ok' : 'off'));
  const relogin = () => run('relogin', async () => {
    try { const r = await window.room.svcGoogleLogin({}); await g.load(); onToast(t('bots.svcGg.reloginDone', { email: r.email })); } catch (e) { if (e?.code !== 'cancelled' && !/취소/.test(e.message)) onToast(e.message, null, 'error'); } // hangul-ok: legacy fallback (older Korean cancel text; the code is checked first)
  });
  const drop = () => run('drop', async () => {
    try { const r = await window.room.svcGoogleDisconnect({}); await g.load(); setSure(false); onToast(r.revoked ? t('bots.svcGg.dropped') : t('bots.svcGg.droppedNoRevoke')); } catch (e) { onToast(e.message, null, 'error'); }
  });
  return (
    <>
      {!st.keychain && <div className="conn-row bad"><span className="conn-icon gray" aria-hidden="true"><Icon.Mail size={16} /></span><div className="conn-text"><b>Google</b><small className="conn-bad">{t('bots.svcGg.noKeychain')}</small></div></div>}
      {st.keychain && st.connected && (
        <div className={`conn-row${st.relogin ? ' bad' : here?.status === 'expiring' ? ' warn' : ''}`} data-conn="google">
          <span className="conn-icon" aria-hidden="true"><Icon.Mail size={17} /></span>
          <div className="conn-text">
            <b>Google</b>
            <small>{[st.email, t('bots.svcGg.onlyHere'), st.testing ? t('bots.svcGg.testMode') : '', here?.bots ? t('bots.svcGg.botsUse', { n: here.bots }) : '', g.st.lastCheck?.at ? t('bots.svcGg.lastCheck', { ago: agoText(g.st.lastCheck.at) }) : ''].filter(Boolean).join(' · ')}</small>
            <small>{t('bots.svcGg.oauthClient')}<code>{st.clientHint}</code> <button type="button" className="link-btn" onClick={() => setWizard('client')}>{t('bots.svcGg.change')}</button></small>
            {st.relogin && <small className="conn-bad">{st.error || t('bots.svcGg.loginEnded')}{t('bots.svcGg.reloginNote')}</small>}
            {!st.relogin && st.testing && <small className="conn-warn">{t('bots.svcGg.testWarn')}<button type="button" className="link-btn" onClick={() => setWizard('consent')}>{t('bots.svcGg.howFix')}</button></small>}
          </div>
          <span className={`svc-st ${chip.tone}`}>{chip.tone === 'ok' ? <Icon.Check size={11} /> : <Icon.Info size={11} />}{chip.label}</span>
          <RetryButton className={`btn sm${st.relogin ? ' primary' : ''}`} busy={busy === 'relogin'} busyText={t('bots.svcGg.waiting')} onClick={relogin}>{t('bots.svcGg.reconnect')}</RetryButton>
          {sure
            ? <><button type="button" className="btn sm text" onClick={() => setSure(false)}>{t('bots.svcGh.keep')}</button><BusyButton className="btn sm danger" busy={busy === 'drop'} onClick={drop}>{t('bots.svcGh.drop')}</BusyButton></>
            : <button type="button" className="btn sm" onClick={() => setSure(true)} title={t('bots.svcGg.dropTitle')}>{t('bots.svcGh.drop')}</button>}
        </div>
      )}
      {g.others.map((c) => {
        const ch = connStatusOf(c.status);
        return (
          <div key={c.id} className="conn-row" data-conn={c.id}>
            <span className="conn-icon gray" aria-hidden="true"><Icon.Mail size={16} /></span>
            <div className="conn-text"><b>Google · {macLabel(c)}</b><small>{c.extAccount} · {t(c.google?.testing ? 'bots.svcGg.otherMacT' : 'bots.svcGg.otherMac', { mac: macLabel(c) })}</small></div>
            <span className={`svc-st ${ch.tone}`}>{ch.label}</span>
          </div>
        );
      })}
      {st.keychain && !st.connected && (
        <div className="conn-row">
          <span className="conn-icon gray" aria-hidden="true"><Icon.Mail size={16} /></span>
          <div className="conn-text"><b>{t('bots.svcGg.gTitle')}</b><small>{st.hasClient ? t('bots.svcGg.hasClientSub', { hint: st.clientHint }) : t('bots.svcGg.noClientSub')}</small></div>
          <button type="button" className="btn sm primary" onClick={() => setWizard(st.hasClient ? 'login' : 'project')}><Icon.Plus size={12} />{t('bots.svcGg.connectBtn')}</button>
        </div>
      )}
      {wizard && <GoogleWizard g={g} start={wizard} onClose={() => setWizard(false)} onToast={onToast} />}
    </>
  );
}

/** 봇 연결 탭: Gmail·Calendar 켜기(기본 꺼짐). 이 Mac 의 Google 연결이 없으면 마법사부터 */
export function GoogleConnect({ bot, provider, g, onToast, onDone, compact = false }) {
  const { t } = useT();
  const [busy, run] = useBusy();
  const [wizard, setWizard] = useState(false);
  const [error, setError] = useState('');
  const st = g.st;
  if (!st) return <p className="svc-mut">{t('bots.svcGg.checking')}</p>;
  const label = provider === 'gmail' ? 'Gmail' : 'Google Calendar';
  const thisMac = bot.thisMac !== false && (!bot.hostDevice || bot.hostDevice === st.device);
  const enable = () => run('on', async () => {
    setError('');
    try {
      await window.room.api('PUT', `/api/svc-bots/${bot.id}/connectors/${provider}`, { connectionId: g.here?.id ?? st.connId, scopes: [] });
      onToast(t(provider === 'gmail' ? 'bots.svcGg.onToast' : 'bots.svcGg.onToastCal', { label }));
      await onDone?.();
    } catch (e) { setError(e.message); }
  });
  const step = !st.connected || st.relogin ? 0 : 1;
  return (
    <div className={`gh-flow${compact ? ' compact' : ''}`}>
      <ol className="gh-steps" aria-label={t('bots.svcGh.stepsAria')}>
        {[t('bots.svcGg.s1'), t('bots.svcGg.s2', { label })].map((lb, i) => <li key={i} className={i < step ? 'done' : i === step ? 'now' : ''}><i aria-hidden="true">{i < step ? <Icon.Check size={10} /> : i + 1}</i>{t}</li>)}
      </ol>
      <div className="gh-how"><span className="svc-mut">{t('bots.svcGh.howCall')}</span><span>{t('bots.svcGg.callNone')}{t(provider === 'gmail' ? 'bots.svcGg.wakeMail' : 'bots.svcGg.wakeCal')}</span></div>
      {!thisMac && <div className="svc-conn-band warn"><Icon.Info size={13} /><span>{t('bots.svcGg.otherMacBot')}</span></div>}
      {thisMac && step === 0 && (
        <div className="gh-line"><span>{st.relogin ? t('bots.svcGg.reloginAsk') : t('bots.svcGg.firstLogin')}</span>
          <span className="grow" />{st.relogin
            ? <RetryButton className="btn sm primary" onClick={() => setWizard(true)}>{t('bots.svcGg.reconnect')}</RetryButton>
            : <button type="button" className="btn sm primary" onClick={() => setWizard(true)}>{t('bots.svcGg.guideBtn')}</button>}</div>
      )}
      {thisMac && step === 1 && (
        <div className="gh-line">
          <span className="svc-mut">{st.email} · {t('bots.svcGg.scopesNote')}</span>
          <span className="grow" />
          <BusyButton className="btn sm primary" busy={busy === 'on'} disabled={!!busy} onClick={enable}>{t('bots.svcGg.turnOn', { label })}</BusyButton>
        </div>
      )}
      {error && <p className="svc-setup-error" role="alert">{error}</p>}
      {wizard && <GoogleWizard g={g} start={st.hasClient ? 'login' : undefined} onClose={() => { setWizard(false); void g.load(); }} onToast={onToast} />}
    </div>
  );
}

/** 카드 요약 줄(목업 07): "kim@example.com · 이 Mac에만 · 답장 초안 켬 · 보내기 꺼짐" */
export function googleSub(k, g) {
  const c = k.connection;
  const email = c?.extAccount || g?.st?.email || '';
  const mac = c?.google ? (c.google.device === g?.st?.device ? tNow('bots.svcGg.onlyHere') : tNow('bots.svcGg.subMac', { name: c.google.deviceName || 'Mac' })) : '';
  const flags = k.provider === 'gmail' ? [tNow('bots.svcGg.subSend', { on: (k.scopes || []).includes('send') })] : [tNow('bots.svcGg.subWrite', { on: (k.scopes || []).includes('write') })];
  return [email, mac, ...(k.state === 'on' ? flags : [tNow('bots.svcGg.subOff')]), k.lastEventAt ? tNow('bots.svcGh.lastEvent', { ago: agoText(k.lastEventAt) }) : ''].filter(Boolean).join(' · ');
}

/** 카드 안(목업 07 Gmail·Google Calendar) */
export function GoogleBotBody({ bot, k, g, onToast, onReload }) {
  const { t } = useT();
  const [busy, run] = useBusy();
  const [wizard, setWizard] = useState(null);
  const st = g.st;
  if (!st) return null;
  const otherMac = k.connection?.google && k.connection.google.device !== st.device;
  const flag = k.provider === 'gmail' ? 'send' : 'write';
  const on = (k.scopes || []).includes(flag);
  const scopeKey = k.provider === 'gmail' ? 'gmailSend' : 'calEvents';
  const setFlag = (v) => run('flag', async () => {
    try {
      // 그 범위 동의가 없으면 먼저 Google 로 다시 로그인해 동의를 더 받아요
      if (v && !hasScope(st.scopes, scopeKey)) {
        await window.room.svcGoogleLogin(k.provider === 'gmail' ? { send: true } : { calendarWrite: true });
        await g.load();
      }
      await window.room.api('PUT', `/api/svc-bots/${bot.id}/connectors/${k.provider}`, { scopes: v ? [flag] : [] });
      await onReload();
      onToast(t(v ? (k.provider === 'gmail' ? 'bots.svcGg.sendOn' : 'bots.svcGg.writeOn') : (k.provider === 'gmail' ? 'bots.svcGg.sendOff' : 'bots.svcGg.writeOff')));
    } catch (e) { if (e?.code !== 'cancelled' && !/취소/.test(e.message)) onToast(e.message, null, 'error'); } // hangul-ok: legacy fallback (older Korean cancel text; the code is checked first)
  });
  const relogin = () => run('relogin', async () => {
    try { await window.room.svcGoogleLogin({}); await g.load(); await onReload(); onToast(t('bots.svcGg.reloginToast')); } catch (e) { if (e?.code !== 'cancelled' && !/취소/.test(e.message)) onToast(e.message, null, 'error'); } // hangul-ok: legacy fallback (older Korean cancel text; the code is checked first)
  });
  return (
    <div className="svc-conn-list">
      {k.status === 'relogin' && (
        <div className="svc-conn-band bad" role="alert">
          <Icon.Info size={13} /><span>{t(k.provider === 'gmail' ? 'bots.svcGg.endedMail' : 'bots.svcGg.endedCal', { test: k.connection?.google?.testing ? t('bots.svcGg.testShort') : '' })}</span>
          {k.connection?.google?.testing && <button type="button" className="link-btn" onClick={() => setWizard('consent')}>{t('bots.svcGg.howFix')}</button>}
          {!otherMac && <RetryButton className="btn sm primary" busy={busy === 'relogin'} busyText={t('bots.svcGg.waiting')} onClick={relogin}>{t('bots.svcGg.reconnect')}</RetryButton>}
        </div>
      )}
      {k.status === 'expiring' && k.connection?.google?.testing && (
        <div className="svc-conn-band warn"><Icon.Clock size={13} /><span>{t('bots.svcGg.testBand', { days: k.connection?.expiresAt ? Math.max(0, Math.ceil((Date.parse(k.connection.expiresAt) - Date.now()) / 86400e3)) : null })}</span><button type="button" className="link-btn" onClick={() => setWizard('consent')}>{t('bots.svcGg.howFix')}</button></div>
      )}
      {otherMac
        ? <div className="svc-conn-row"><Icon.Laptop size={13} /><span className="svc-mut">{t('bots.svcGg.otherMac', { mac: k.connection.google.deviceName || 'Mac' })}</span></div>
        : k.state === 'on' && (
          <>
            <div className="svc-conn-row">
              <label className="svc-inline"><span>{k.provider === 'gmail' ? t('bots.svcGg.allowSend') : t('bots.svcGg.allowWrite')}</span><Toggle checked={on} label={k.provider === 'gmail' ? t('bots.svcGg.allowSend') : t('bots.svcGg.allowWrite')} disabled={!!busy} onChange={setFlag} /></label>
              <span className="svc-mut">{k.provider === 'gmail' ? t('bots.svcGg.sendDef') : t('bots.svcGg.writeDef')}</span>
            </div>
            {k.provider === 'gmail' && on && <div className="svc-conn-band bad"><Icon.Shield size={13} /><span>{t('bots.svcGg.sendWarn')}</span></div>}
            {k.provider === 'calendar' && <div className="svc-conn-row"><Icon.Shield size={13} /><span className="svc-mut">{t('bots.svcGg.calWarn')}</span></div>}
            <div className="svc-conn-row"><Icon.Refresh size={13} /><span className="svc-mut">{t('bots.svcGg.everyMin')}{g.st?.lastCheck?.at ? ` · ${t('bots.svcGg.lastCheck', { ago: agoText(g.st.lastCheck.at) })}` : ''}{g.st?.lastCheck?.error ? ` · ${g.st.lastCheck.error}` : ''}</span><span className="grow" />
              <BusyButton className="btn sm" busy={busy === 'check'} onClick={() => run('check', async () => { try { const r = await window.room.svcGoogleCheckNow(); await g.load(); onToast(r.queued ? t('bots.svcGg.queued', { n: r.queued }) : t('bots.svcGg.nothing')); } catch (e) { onToast(e.message, null, 'error'); } })}>{t('bots.svcGg.checkNow')}</BusyButton></div>
          </>
        )}
      {wizard && <GoogleWizard g={g} start={wizard} onClose={() => setWizard(null)} onToast={onToast} />}
    </div>
  );
}

// ---------- 규칙 시트

export const GMAIL_RULE_DEFAULT = { query: '', labels: ['INBOX'], skipOwn: true };
export const gmailRuleOf = (events) => ({ ...GMAIL_RULE_DEFAULT, ...(events || {}) });
export const gmailRuleOut = (r) => ({ query: r.query.trim(), labels: r.labels.length ? r.labels : ['INBOX'], skipOwn: r.skipOwn });
export const CAL_RULE_DEFAULT = { calendars: ['primary'], soon: true, minutes: 10, invites: false, attendeesOnly: false, acceptedOnly: false, onlineOnly: false, skipOwn: true };
export const calendarRuleOf = (events) => ({ ...CAL_RULE_DEFAULT, ...(events || {}) });
export const calendarRuleOut = (r) => ({ ...r });
export { gmailRuleSentence, calendarRuleSentence };

/** Gmail 칸: 출처(라벨)·거르기(Gmail 검색 문법 + 지난 7일 미리 보기)·내 이메일 빼기 */
export function GmailRuleFields({ rule, setRule, labels = [] }) {
  const { t } = useT();
  const set = (patch) => setRule({ ...rule, ...patch });
  const [preview, setPreview] = useState(null);
  const [busy, run] = useBusy();
  const look = () => run('preview', async () => {
    try { setPreview(await window.room.svcGooglePreview(rule.query)); } catch (e) { setPreview({ error: e.message }); }
  });
  const shown = labels.length ? labels.filter((l) => l.type === 'user' || ['INBOX', 'IMPORTANT', 'STARRED'].includes(l.id)) : [{ id: 'INBOX', name: 'INBOX' }];
  return (
    <>
      <div className="svc-form-row">
        <span className="svc-form-k">{t('bots.svcGh.source')}</span>
        <div className="svc-form-v">
          <div className="gh-src"><Icon.Mail size={14} /><b>Gmail</b>
            <div className="gh-repo-chips">
              {shown.map((l) => (
                <label key={l.id} className={`gh-repo sm${rule.labels.includes(l.id) ? ' on' : ''}`}>
                  <input type="checkbox" checked={rule.labels.includes(l.id)} onChange={(e) => set({ labels: e.target.checked ? [...rule.labels, l.id] : rule.labels.filter((x) => x !== l.id) })} /><span>{l.id === 'INBOX' ? t('bots.svcGg.inbox') : l.name}</span>
                </label>
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className="svc-form-row">
        <span className="svc-form-k">{t('bots.svcGg.where')}</span>
        <div className="svc-form-v">
          <div className="svc-form-line"><input className="input sm mono gg-query" value={rule.query} placeholder={t('bots.svcGg.queryPh')} onChange={(e) => { set({ query: e.target.value }); setPreview(null); }} aria-label={t('bots.svcGg.gmailAria')} /><BusyButton className="btn sm" busy={busy === 'preview'} onClick={look}>{t('bots.svcGg.preview')}</BusyButton></div>
          {preview && !preview.error && (
            <div className="gg-preview"><small className="svc-mut">{t('bots.svcGg.previewCount', { n: preview.count })}</small>{preview.top.map((m, i) => <div key={i}><b>{m.subject}</b><span className="svc-mut"> · {m.from}</span></div>)}</div>
          )}
          {preview?.error && <small className="conn-bad">{preview.error}</small>}
        </div>
      </div>
      <div className="svc-form-row">
        <span className="svc-form-k">{t('bots.svcGh.filter')}</span>
        <div className="svc-form-v gh-filters">
          <label className="svc-form-line"><span className="svc-mut gh-fk">{t('bots.svcGg.skipMail')}</span><Toggle checked={rule.skipOwn} label={t('bots.svcGg.skipMail')} onChange={(v) => set({ skipOwn: v })} /><span className="svc-mut">{t('bots.svcGh.defOn')}</span></label>
          {rule.skipOwn
            ? <div className="svc-note gh-own"><Icon.Info size={14} /><span><b>{t('bots.svcGg.ownMailH')}</b> {t('bots.svcGg.ownMailB')}</span></div>
            : <div className="svc-note warn"><Icon.Info size={14} /><span>{t('bots.svcGg.ownMailWake')}</span></div>}
        </div>
      </div>
    </>
  );
}

/** Calendar 칸: 캘린더·곧 시작(N분 전)·새 초대·참석자·수락·온라인 거르기 */
export function CalendarRuleFields({ rule, setRule, calendars = [] }) {
  const { t } = useT();
  const set = (patch) => setRule({ ...rule, ...patch });
  const cals = calendars.length ? calendars : [{ id: 'primary', name: t('bots.svcGg.myCal') }];
  return (
    <>
      <div className="svc-form-row">
        <span className="svc-form-k">{t('bots.svcGh.source')}</span>
        <div className="svc-form-v">
          <div className="gh-src"><Icon.Calendar size={14} /><b>Google Calendar</b>
            <div className="gh-repo-chips">
              {cals.map((c) => {
                const id = c.primary ? 'primary' : c.id;
                return <label key={id} className={`gh-repo sm${rule.calendars.includes(id) ? ' on' : ''}`}><input type="checkbox" checked={rule.calendars.includes(id)} onChange={(e) => set({ calendars: e.target.checked ? [...rule.calendars, id] : rule.calendars.filter((x) => x !== id) })} /><span>{c.primary ? t('bots.svcGg.myCal') : c.name}</span></label>;
              })}
            </div>
          </div>
        </div>
      </div>
      <div className="svc-form-row">
        <span className="svc-form-k">{t('bots.svcGh.what')}</span>
        <div className="svc-form-v">
          <label className="svc-form-line"><Toggle checked={rule.soon} label={t('bots.svcGg.soonLabel')} onChange={(v) => set({ soon: v })} /><span>{t('bots.svcGg.soonPre')}</span><Select size="sm" value={String(rule.minutes)} onChange={(v) => set({ minutes: Number(v) })} aria-label={t('bots.svcGg.minAria')} options={SOON_MINUTES.map((m) => ({ value: String(m), label: t('bots.svcGg.minutesN', { n: m }) }))} /><span>{t('bots.svcGg.soonPost')}</span></label>
          <label className="svc-form-line"><Toggle checked={rule.invites} label={t('bots.svcGg.invitesLabel')} onChange={(v) => set({ invites: v })} /><span>{t('bots.svcGg.invitesBody')}</span></label>
        </div>
      </div>
      <div className="svc-form-row">
        <span className="svc-form-k">{t('bots.svcGh.filter')}</span>
        <div className="svc-form-v gh-filters">
          <label className="svc-form-line"><span className="svc-mut gh-fk">{t('bots.svcGg.attendees')}</span><Toggle checked={rule.attendeesOnly} label={t('bots.svcGg.attendees')} onChange={(v) => set({ attendeesOnly: v })} /></label>
          <label className="svc-form-line"><span className="svc-mut gh-fk">{t('bots.svcGg.accepted')}</span><Toggle checked={rule.acceptedOnly} label={t('bots.svcGg.accepted')} onChange={(v) => set({ acceptedOnly: v })} /></label>
          <label className="svc-form-line"><span className="svc-mut gh-fk">{t('bots.svcGg.online')}</span><Toggle checked={rule.onlineOnly} label={t('bots.svcGg.online')} onChange={(v) => set({ onlineOnly: v })} /></label>
          <div className="svc-note gh-own"><Icon.Info size={14} /><span><b>{t('bots.svcGg.calOwnH')}</b> {t('bots.svcGg.calOwnB')}</span></div>
        </div>
      </div>
    </>
  );
}

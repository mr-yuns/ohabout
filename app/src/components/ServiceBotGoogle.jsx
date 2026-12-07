import React, { useCallback, useEffect, useState } from 'react';
import { BusyButton, Icon, Modal, Select, Toggle } from '../ui.jsx';
import { useBusy } from './ServiceBotParts.jsx';
import { agoText } from '../lib/serviceBots.js';
import { connStatusOf } from '../../core/serviceBotText.mjs';
import { GOOGLE_MODES, GOOGLE_STEPS, isProjectId } from '../../core/googleSteps.mjs';
import { SOON_MINUTES, calendarRuleSentence, gmailRuleSentence, hasScope, scopeChips } from '../../core/hookPresets/google.mjs';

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
  return <span className="gg-chips">{scopeChips(scopes).map((c) => <span key={c.label} className={`svc-chip${c.on ? ' ok' : ''}`}>{c.on ? <Icon.Check size={10} /> : null}{c.label}</span>)}</span>;
}

/** 걸음마다 "이 단계 화면 보기": Cloud 콘솔에서 무엇을 누르는지(화면 모습을 글로) */
const SCREEN = {
  project: ['콘솔 위쪽 프로젝트 선택 › [새 프로젝트]', '프로젝트 이름 입력 → [만들기]', '처음이면 서비스 약관 창: 국가를 선택하고 직접 동의'],
  apis: ['API 라이브러리에서 ‘Gmail API’ 검색 → [사용]', '같은 방법으로 ‘Google Calendar API’ → [사용]'],
  consent: ['Google 인증 플랫폼 › 브랜딩: 앱 이름(예: ohabout bots)·지원 이메일', '대상: 회사 계정이면 [내부], 개인 Gmail 이면 [외부] → [앱 게시](프로덕션)', '데이터 액세스: 범위는 비워 둬도 돼요(로그인 때 청해요)'],
  client: ['클라이언트 › [클라이언트 만들기]', '애플리케이션 유형 [데스크톱 앱] → 이름 입력 → [만들기]', '[JSON 다운로드] 또는 클라이언트 ID·보안 비밀 복사'],
  login: ['브라우저에 ‘ohabout bots 앱이 … 액세스하려고 해요’', '확인되지 않은 앱 경고가 나오면 [고급] › [계속](내가 만든 앱)', '[허용] → 이 Mac 으로 돌아와요'],
};

/**
 * 다섯 걸음(설정 › 연결 마법사·봇 대화 카드). 진행(끝낸 걸음·프로젝트 ID·방식)은 이 Mac 에 기억해요.
 * compact: 봇 대화 카드 안(목업 06): 걸음 칸 + 지금 걸음 설명 + [Cloud 콘솔 열기]·[이 걸음 끝]
 */
export function GoogleSteps({ g, onToast, compact = false, step: stepIn, onStep, onConnected }) {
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
    if (!isProjectId(projectId)) { setError('프로젝트 ID 는 소문자로 시작하는 6~30자(소문자·숫자·-)예요.'); return; }
    saveWiz({ ...loadWiz(), projectId });
    try {
      const r = await window.room.svcGoogleGcloud(what, { projectId });
      onToast(what === 'project' ? (r.created ? `프로젝트 ${r.projectId}를 만들었어요.` : `이미 있는 내 프로젝트 ${r.projectId}를 써요.`) : 'Gmail API·Calendar API 를 켰어요.');
      finish(what);
    } catch (e) { setError(e.message); }
  });
  const saveClient = () => run('client', async () => {
    setError('');
    try {
      await window.room.svcGoogleSaveClient({ clientId: client.id.trim(), clientSecret: client.secret.trim(), testing });
      setClient({ id: '', secret: '' });
      await g.load();
      onToast('OAuth 클라이언트를 이 Mac 키체인에 넣었어요.');
      finish('client');
    } catch (e) { setError(e.message); }
  });
  const dropJson = (file) => run('client', async () => {
    setError('');
    try {
      if (!file || file.size > 20000) throw new Error('client_secret_….json 파일을 넣어 주세요.');
      await window.room.svcGoogleClientJson(await file.text());
      if (testing) await window.room.svcGoogleSetTesting(true);
      await g.load();
      onToast('받은 JSON 에서 클라이언트를 읽어 키체인에 넣었어요.');
      finish('client');
    } catch (e) { setError(e.message); }
  });
  const login = () => run('login', async () => {
    setError('');
    try {
      if (testing !== !!st?.testing && st?.hasClient) await window.room.svcGoogleSetTesting(testing);
      const r = await window.room.svcGoogleLogin({ send, calendarWrite: write });
      await g.load();
      onToast(`${r.email} 으로 Google 에 로그인했어요.`);
      finish('login', false);
      onConnected?.(r);
    } catch (e) { if (e?.code !== 'cancelled' && !/취소/.test(e.message)) setError(e.message); }
  });
  const links = cur.links(projectId);
  const body = (
    <div className="gg-body">
      {!compact && <h4>{cur.title}</h4>}
      <p className="gg-text">{cur.body.split('**').map((t, k) => (k % 2 ? <b key={k}>{t}</b> : t))}</p>
      {cur.warn && <div className="svc-note warn"><Icon.Info size={14} /><span>{cur.warn}</span></div>}
      {cur.id === 'consent' && (
        <label className="svc-form-line"><Toggle checked={testing} label="동의 화면이 외부 · 테스트 상태" onChange={setTesting} /><span>동의 화면이 ‘외부 · 테스트’ 상태예요(7일마다 다시 로그인)</span></label>
      )}
      {mode === 'do' && cur.gcloud && (
        <div className="gg-do">
          {gc?.installed === false && <div className="svc-note"><Icon.Info size={14} /><span>이 Mac에 gcloud 가 없거나 로그인하지 않았어요. [내 브라우저에서]로 바꿔 진행해 주세요.</span></div>}
          {gc?.installed && (
            <>
              <small className="svc-mut">gcloud 계정 {gc.account || '(로그인 필요: 터미널에서 gcloud auth login)'}</small>
              <div className="gh-line">
                <input className="input sm mono" value={projectId} placeholder="ohabout-bots-1" onChange={(e) => setProjectId(e.target.value.trim())} aria-label="프로젝트 ID" />
                <BusyButton className="btn sm primary" busy={busy === cur.gcloud} busyText="gcloud 실행 중" disabled={!gc.account || !!busy} onClick={() => doStep(cur.gcloud)}>{cur.gcloud === 'project' ? '프로젝트 대신 만들기' : 'API 대신 켜기'}</BusyButton>
              </div>
            </>
          )}
        </div>
      )}
      {mode === 'do' && !cur.gcloud && cur.id !== 'login' && cur.id !== 'client' && <small className="svc-mut">이 걸음은 Google 이 API 로 열어 두지 않아 콘솔 화면을 열어 드려요. 약관·동의는 직접 눌러 주세요.</small>}
      {cur.id !== 'client' && cur.id !== 'login' && mode !== 'guide' && links.length > 0 && !compact && (
        <div className="gh-line">{links.map((l) => <button key={l.url} type="button" className="btn sm" onClick={() => open(l.url)}><Icon.Out size={12} />{l.label}</button>)}</div>
      )}
      {cur.id === 'apis' && !projectId && mode !== 'do' && (
        <div className="gh-line"><span className="svc-mut">만든 프로젝트 ID(선택)</span><input className="input sm mono" value={projectId} placeholder="ohabout-bots-1" onChange={(e) => { setProjectId(e.target.value.trim()); saveWiz({ ...loadWiz(), projectId: e.target.value.trim() }); }} aria-label="프로젝트 ID" /></div>
      )}
      {cur.id === 'client' && (
        <>
          {mode !== 'guide' && links.length > 0 && <div className="gh-line">{links.map((l) => <button key={l.url} type="button" className="btn sm" onClick={() => open(l.url)}><Icon.Out size={12} />{l.label}</button>)}</div>}
          <label className="gg-drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void dropJson(e.dataTransfer.files?.[0]); }}>
            <Icon.Download size={14} /><span><b>client_secret_….json</b>을 여기에 끌어 놓기</span>
            <input type="file" accept="application/json,.json" hidden onChange={(e) => void dropJson(e.target.files?.[0])} />
          </label>
          <div className="gg-two">
            <span className="svc-mut">클라이언트 ID</span>
            <input className="input mono" value={client.id} placeholder="1234567890-abc.apps.googleusercontent.com" onChange={(e) => setClient({ ...client, id: e.target.value })} aria-label="클라이언트 ID" autoComplete="off" />
            <span className="svc-mut">클라이언트 보안 비밀</span>
            <input className="input mono" type="password" value={client.secret} placeholder="GOCSPX-…" onChange={(e) => setClient({ ...client, secret: e.target.value })} aria-label="클라이언트 보안 비밀" autoComplete="off" />
          </div>
          <div className="gh-line">
            {st?.hasClient && <small className="conn-ok"><Icon.Check size={11} />넣어 둔 클라이언트: <code>{st.clientHint}</code></small>}
            <span className="grow" />
            <BusyButton className="btn sm" busy={busy === 'client'} disabled={!client.id.trim() || !!busy} onClick={saveClient}>{st?.hasClient ? '바꾸기' : '넣기'}</BusyButton>
          </div>
        </>
      )}
      {cur.id === 'login' && (
        <>
          <label className="svc-form-line"><Toggle checked={send} label="이메일 보내기도 허용" onChange={setSend} /><span>이메일 보내기 동의도 받기(기본 끔 · 켜도 보낼 때마다 내 승인)</span></label>
          <label className="svc-form-line"><Toggle checked={write} label="일정 수정도 허용" onChange={setWrite} /><span>일정 수정 동의도 받기(기본 끔 · 일정 설명에 메모)</span></label>
          <div className="gh-line">
            {st?.loggingIn
              ? <><span className="svc-mut">브라우저에서 동의를 기다려요…</span><BusyButton className="btn sm text" onClick={() => window.room.svcGoogleCancelLogin()}>취소</BusyButton></>
              : <BusyButton className="btn sm primary" busy={busy === 'login'} busyText="브라우저에서 기다리는 중" disabled={!st?.hasClient || !!busy} onClick={login}><Icon.Mail size={12} />Google로 로그인</BusyButton>}
            {!st?.hasClient && <small className="svc-mut">먼저 4걸음에서 OAuth 클라이언트를 넣어 주세요.</small>}
          </div>
          {st?.connected && !st.relogin && <div className="gg-done"><Icon.Check size={13} /><b>{st.email}</b><ScopeChips scopes={st.scopes} /></div>}
        </>
      )}
      {!compact && (
        <>
          <button type="button" className="link-btn gg-screen" onClick={() => setShowScreen(!showScreen)}><Icon.Right size={11} style={{ transform: showScreen ? 'rotate(90deg)' : undefined }} />이 단계 화면 보기</button>
          {showScreen && <ol className="gg-screen-list">{(SCREEN[cur.id] || []).map((t) => <li key={t}>{t}</li>)}</ol>}
        </>
      )}
      {error && <p className="svc-setup-error" role="alert">{error}</p>}
    </div>
  );
  return (
    <div className={`gg-steps${compact ? ' compact' : ''}`}>
      <div className="gg-modes" role="radiogroup" aria-label="진행 방식">
        {GOOGLE_MODES.map((m) => <button key={m.id} type="button" role="radio" aria-checked={mode === m.id} className={`gg-mode${mode === m.id ? ' on' : ''}`} title={m.desc} onClick={() => pickMode(m.id)}>{m.label}</button>)}
      </div>
      <ol className="gg-tabs" aria-label="연결 걸음">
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
          {cur.id !== 'login' && cur.id !== 'client' && <button type="button" className="btn sm primary" onClick={() => finish(cur.id)}>이 걸음 끝</button>}
        </div>
      )}
      {!compact && <WizardNav i={i} cur={cur} isDone={isDone} setStep={setStep} finish={finish} />}
    </div>
  );
}
function WizardNav({ i, cur, isDone, setStep, finish }) {
  return (
    <div className="gg-nav">
      <button type="button" className="btn" disabled={i === 0} onClick={() => setStep(GOOGLE_STEPS[i - 1].id)}>이전</button>
      <span className="grow" />
      {i < GOOGLE_STEPS.length - 1 && <button type="button" className="btn primary" disabled={cur.id === 'client' && !isDone('client')} onClick={() => finish(cur.id)}>다음</button>}
    </div>
  );
}

/** 설정 › 연결 마법사(목업 43) */
export function GoogleWizard({ g, onClose, onToast, start }) {
  const [step, setStep] = useState(start || loadWiz().step || (g.st?.hasClient ? 'login' : 'project'));
  return (
    <Modal title="Google 처음 연결" desc="Gmail·Google Calendar · 내 Google Cloud 앱으로" icon={<Icon.Mail size={18} />} size="lg gg-wizard" onClose={onClose}
      foot={<><span className="svc-mut gg-lock"><Icon.Lock size={12} />로그인 정보는 이 Mac의 키체인에만 저장하고 서버로 보내지 않아요. Mac이 1분마다 새 이메일·곧 시작할 일정을 확인해요.</span><button type="button" className="btn text" onClick={onClose}>닫기</button></>}>
      <GoogleSteps g={g} onToast={onToast} step={step} onStep={setStep} onConnected={() => onClose()} />
    </Modal>
  );
}

const macLabel = (c) => c?.google?.deviceName || c?.label || 'Mac';
/** 설정 › 연결 › 내 연결의 Google 줄(7.9) */
export function GoogleMineRows({ g, onToast }) {
  const [wizard, setWizard] = useState(false); // false 면 닫힘, 아니면 시작할 걸음
  const [sure, setSure] = useState(false);
  const [busy, run] = useBusy();
  const st = g.st;
  if (!st) return null;
  const here = g.here;
  const chip = connStatusOf(st.relogin ? 'relogin' : here?.status || (st.connected ? 'ok' : 'off'));
  const relogin = () => run('relogin', async () => {
    try { const r = await window.room.svcGoogleLogin({}); await g.load(); onToast(`${r.email} 으로 다시 로그인했어요. 멈췄던 이메일·일정 확인을 이어 가요.`); } catch (e) { if (!/취소/.test(e.message)) onToast(e.message, null, 'error'); }
  });
  const drop = () => run('drop', async () => {
    try { const r = await window.room.svcGoogleDisconnect({}); await g.load(); setSure(false); onToast(r.revoked ? 'Google 연결을 끊고 토큰을 폐기했어요. 트리거는 멈췄어요.' : 'Google 연결을 끊었어요. 토큰 폐기는 확인하지 못했어요.'); } catch (e) { onToast(e.message, null, 'error'); }
  });
  return (
    <>
      {!st.keychain && <div className="conn-row bad"><span className="conn-icon gray" aria-hidden="true"><Icon.Mail size={16} /></span><div className="conn-text"><b>Google</b><small className="conn-bad">이 Mac 키체인을 쓸 수 없어 Google 을 이을 수 없어요.</small></div></div>}
      {st.keychain && st.connected && (
        <div className={`conn-row${st.relogin ? ' bad' : here?.status === 'expiring' ? ' warn' : ''}`} data-conn="google">
          <span className="conn-icon" aria-hidden="true"><Icon.Mail size={17} /></span>
          <div className="conn-text">
            <b>Google</b>
            <small>{st.email} · 이 Mac에만{st.testing ? ' · 테스트 모드(7일)' : ''}{here?.bots ? ` · 봇 ${here.bots}개가 써요` : ''}{g.st.lastCheck?.at ? ` · 마지막 확인 ${agoText(g.st.lastCheck.at)}` : ''}</small>
            <small>OAuth 클라이언트: <code>{st.clientHint}</code> <button type="button" className="link-btn" onClick={() => setWizard('client')}>바꾸기</button></small>
            {st.relogin && <small className="conn-bad">{st.error || 'Google 로그인이 끝났어요.'} 다시 로그인할 때까지 새 이메일·일정에 깨어나지 않아요.</small>}
            {!st.relogin && st.testing && <small className="conn-warn">동의 화면이 테스트 모드라 7일마다 끊겨요. <button type="button" className="link-btn" onClick={() => setWizard('consent')}>고치는 법</button></small>}
          </div>
          <span className={`svc-st ${chip.tone}`}>{chip.tone === 'ok' ? <Icon.Check size={11} /> : <Icon.Info size={11} />}{chip.label}</span>
          <BusyButton className={`btn sm${st.relogin ? ' primary' : ''}`} busy={busy === 'relogin'} busyText="브라우저에서 기다리는 중" onClick={relogin}>다시 연결</BusyButton>
          {sure
            ? <><button type="button" className="btn sm text" onClick={() => setSure(false)}>그대로 두기</button><BusyButton className="btn sm danger" busy={busy === 'drop'} onClick={drop}>끊기</BusyButton></>
            : <button type="button" className="btn sm" onClick={() => setSure(true)} title="Google 에서 토큰을 폐기하고, 이 연결을 쓰는 트리거를 멈춰요">끊기</button>}
        </div>
      )}
      {g.others.map((c) => {
        const ch = connStatusOf(c.status);
        return (
          <div key={c.id} className="conn-row" data-conn={c.id}>
            <span className="conn-icon gray" aria-hidden="true"><Icon.Mail size={16} /></span>
            <div className="conn-text"><b>Google · {macLabel(c)}</b><small>{c.extAccount} · {macLabel(c)}에서 연결됨 · 여기서는 보기만{c.google?.testing ? ' · 테스트 모드(7일)' : ''}</small></div>
            <span className={`svc-st ${ch.tone}`}>{ch.label}</span>
          </div>
        );
      })}
      {st.keychain && !st.connected && (
        <div className="conn-row">
          <span className="conn-icon gray" aria-hidden="true"><Icon.Mail size={16} /></span>
          <div className="conn-text"><b>Google(Gmail·Calendar)</b><small>{st.hasClient ? `OAuth 클라이언트(${st.clientHint})를 넣어 두었어요. Google로 로그인하면 이어져요.` : '내 Google Cloud 앱(데스크톱 앱)으로 이 Mac에서 로그인해요. 다섯 걸음으로 안내해 드려요.'}</small></div>
          <button type="button" className="btn sm primary" onClick={() => setWizard(st.hasClient ? 'login' : 'project')}><Icon.Plus size={12} />Google 연결</button>
        </div>
      )}
      {wizard && <GoogleWizard g={g} start={wizard} onClose={() => setWizard(false)} onToast={onToast} />}
    </>
  );
}

/** 봇 연결 탭: Gmail·Calendar 켜기(기본 꺼짐). 이 Mac 의 Google 연결이 없으면 마법사부터 */
export function GoogleConnect({ bot, provider, g, onToast, onDone, compact = false }) {
  const [busy, run] = useBusy();
  const [wizard, setWizard] = useState(false);
  const [error, setError] = useState('');
  const st = g.st;
  if (!st) return <p className="svc-mut">Google 연결을 확인하는 중</p>;
  const label = provider === 'gmail' ? 'Gmail' : 'Google Calendar';
  const thisMac = bot.thisMac !== false && (!bot.hostDevice || bot.hostDevice === st.device);
  const enable = () => run('on', async () => {
    setError('');
    try {
      await window.room.api('PUT', `/api/svc-bots/${bot.id}/connectors/${provider}`, { connectionId: g.here?.id ?? st.connId, scopes: [] });
      onToast(`이 봇에서 ${label}${provider === 'gmail' ? '을' : '를'} 켰어요. 트리거 탭에서 규칙을 만들면 Mac 이 1분마다 확인해요.`);
      await onDone?.();
    } catch (e) { setError(e.message); }
  });
  const step = !st.connected || st.relogin ? 0 : 1;
  return (
    <div className={`gh-flow${compact ? ' compact' : ''}`}>
      <ol className="gh-steps" aria-label="연결 단계">
        {['이 Mac 의 Google 로그인', `이 봇에서 ${label} 켜기`].map((t, i) => <li key={t} className={i < step ? 'done' : i === step ? 'now' : ''}><i aria-hidden="true">{i < step ? <Icon.Check size={10} /> : i + 1}</i>{t}</li>)}
      </ol>
      <div className="gh-how"><span className="svc-mut">부르는 법</span><span>부를 수 없어요 · {provider === 'gmail' ? '새 이메일에 깨어나요' : '곧 시작할 일정·새 초대에 깨어나요'}</span></div>
      {!thisMac && <div className="svc-conn-band warn"><Icon.Info size={13} /><span>이 봇은 다른 Mac에서 실행해요. Google 은 실행 Mac에서 로그인한 연결만 켤 수 있어요.</span></div>}
      {thisMac && step === 0 && (
        <div className="gh-line"><span>{st.relogin ? 'Google 로그인이 끝났어요. 다시 로그인해 주세요.' : '먼저 이 Mac에서 내 Google Cloud 앱으로 로그인해요. 한 번 이으면 다음 봇부터는 켜기만 해요.'}</span>
          <span className="grow" /><button type="button" className="btn sm primary" onClick={() => setWizard(true)}>{st.relogin ? '다시 연결' : 'Google 연결 안내'}</button></div>
      )}
      {thisMac && step === 1 && (
        <div className="gh-line">
          <span className="svc-mut">{st.email} · 이메일 읽기·답장 초안·캘린더 읽기. 보내기·일정 수정는 켠 뒤 카드에서 따로 허용해요.</span>
          <span className="grow" />
          <BusyButton className="btn sm primary" busy={busy === 'on'} disabled={!!busy} onClick={enable}>{label} 켜기</BusyButton>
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
  const mac = c?.google ? (c.google.device === g?.st?.device ? '이 Mac에만' : `${c.google.deviceName || 'Mac'}에서 연결됨`) : '';
  const flags = k.provider === 'gmail' ? [`보내기 ${(k.scopes || []).includes('send') ? '허용(늘 내 승인)' : '꺼짐'}`] : [`일정 수정 ${(k.scopes || []).includes('write') ? '허용' : '꺼짐'}`];
  return [email, mac, ...(k.state === 'on' ? flags : ['이 봇에서 껐어요 · Google 계정 연결은 남아 있어요']), k.lastEventAt ? `마지막 이벤트 ${agoText(k.lastEventAt)}` : ''].filter(Boolean).join(' · ');
}

/** 카드 안(목업 07 Gmail·Google Calendar) */
export function GoogleBotBody({ bot, k, g, onToast, onReload }) {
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
      onToast(v ? (k.provider === 'gmail' ? '보내기를 허용했어요. 보내기 전에 늘 내 승인을 받아요.' : '일정 수정를 허용했어요. 일정 설명 끝에 메모만 남겨요.') : (k.provider === 'gmail' ? '보내기를 껐어요. 답장은 초안만 만들어요.' : '일정 수정를 껐어요.'));
    } catch (e) { if (!/취소/.test(e.message)) onToast(e.message, null, 'error'); }
  });
  const relogin = () => run('relogin', async () => {
    try { await window.room.svcGoogleLogin({}); await g.load(); await onReload(); onToast('Google 에 다시 로그인했어요. 멈췄던 확인을 이어 가요.'); } catch (e) { if (!/취소/.test(e.message)) onToast(e.message, null, 'error'); }
  });
  return (
    <div className="svc-conn-list">
      {k.status === 'relogin' && (
        <div className="svc-conn-band bad" role="alert">
          <Icon.Info size={13} /><span>Google 로그인이 끝났어요.{k.connection?.google?.testing ? ' 동의 화면이 ‘테스트’라 7일마다 끊겨요.' : ''} 다시 로그인할 때까지 새 {k.provider === 'gmail' ? '이메일' : '일정'}에 깨어나지 않아요.</span>
          {k.connection?.google?.testing && <button type="button" className="link-btn" onClick={() => setWizard('consent')}>고치는 법</button>}
          {!otherMac && <BusyButton className="btn sm primary" busy={busy === 'relogin'} busyText="브라우저에서 기다리는 중" onClick={relogin}>다시 연결</BusyButton>}
        </div>
      )}
      {k.status === 'expiring' && k.connection?.google?.testing && (
        <div className="svc-conn-band warn"><Icon.Clock size={13} /><span>Google 테스트 모드라 7일마다 끊겨요{k.connection?.expiresAt ? `(${Math.max(0, Math.ceil((Date.parse(k.connection.expiresAt) - Date.now()) / 86400e3))}일 뒤 다시 로그인)` : ''}.</span><button type="button" className="link-btn" onClick={() => setWizard('consent')}>고치는 법</button></div>
      )}
      {otherMac
        ? <div className="svc-conn-row"><Icon.Laptop size={13} /><span className="svc-mut">{k.connection.google.deviceName || 'Mac'}에서 연결됨 · 여기서는 보기만</span></div>
        : k.state === 'on' && (
          <>
            <div className="svc-conn-row">
              <label className="svc-inline"><span>{k.provider === 'gmail' ? '보내기 허용' : '일정 수정 허용'}</span><Toggle checked={on} label={k.provider === 'gmail' ? '보내기 허용' : '일정 수정 허용'} disabled={!!busy} onChange={setFlag} /></label>
              <span className="svc-mut">{k.provider === 'gmail' ? '기본 끔 · 답장은 늘 초안으로 만들어요' : '기본 끔 · 켜면 일정 설명 끝에 메모를 남길 수 있어요'}</span>
            </div>
            {k.provider === 'gmail' && on && <div className="svc-conn-band bad"><Icon.Shield size={13} /><span>봇이 이메일을 보내려 하면 보내기 전에 늘 내 승인을 받아요. 지우기·휴지통은 허용과 상관없이 늘 승인을 받아요.</span></div>}
            {k.provider === 'calendar' && <div className="svc-conn-row"><Icon.Shield size={13} /><span className="svc-mut">일정 지우기·거절·참석자에게 초대 보내기는 늘 내 승인을 받아요.</span></div>}
            <div className="svc-conn-row"><Icon.Refresh size={13} /><span className="svc-mut">이 Mac이 1분마다 확인해요{g.st?.lastCheck?.at ? ` · 마지막 확인 ${agoText(g.st.lastCheck.at)}` : ''}{g.st?.lastCheck?.error ? ` · ${g.st.lastCheck.error}` : ''}</span><span className="grow" />
              <BusyButton className="btn sm" busy={busy === 'check'} onClick={() => run('check', async () => { try { const r = await window.room.svcGoogleCheckNow(); await g.load(); onToast(r.queued ? `새로 ${r.queued}건을 대기열에 넣었어요.` : '새로 깨울 것이 없어요.'); } catch (e) { onToast(e.message, null, 'error'); } })}>지금 확인</BusyButton></div>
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
        <span className="svc-form-k">출처</span>
        <div className="svc-form-v">
          <div className="gh-src"><Icon.Mail size={14} /><b>Gmail</b>
            <div className="gh-repo-chips">
              {shown.map((l) => (
                <label key={l.id} className={`gh-repo sm${rule.labels.includes(l.id) ? ' on' : ''}`}>
                  <input type="checkbox" checked={rule.labels.includes(l.id)} onChange={(e) => set({ labels: e.target.checked ? [...rule.labels, l.id] : rule.labels.filter((x) => x !== l.id) })} /><span>{l.id === 'INBOX' ? '받은편지함' : l.name}</span>
                </label>
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className="svc-form-row">
        <span className="svc-form-k">어디서</span>
        <div className="svc-form-v">
          <div className="svc-form-line"><input className="input sm mono gg-query" value={rule.query} placeholder="from:ci@example.com subject:실패 (Gmail 검색 문법, 비우면 모든 새 이메일)" onChange={(e) => { set({ query: e.target.value }); setPreview(null); }} aria-label="Gmail 거르기" /><BusyButton className="btn sm" busy={busy === 'preview'} onClick={look}>미리 보기</BusyButton></div>
          {preview && !preview.error && (
            <div className="gg-preview"><small className="svc-mut">지난 7일 맞는 이메일 {preview.count}개</small>{preview.top.map((m, i) => <div key={i}><b>{m.subject}</b><span className="svc-mut"> · {m.from}</span></div>)}</div>
          )}
          {preview?.error && <small className="conn-bad">{preview.error}</small>}
        </div>
      </div>
      <div className="svc-form-row">
        <span className="svc-form-k">거르기</span>
        <div className="svc-form-v gh-filters">
          <label className="svc-form-line"><span className="svc-mut gh-fk">내 이메일 빼기</span><Toggle checked={rule.skipOwn} label="내 이메일 빼기" onChange={(v) => set({ skipOwn: v })} /><span className="svc-mut">기본 켬</span></label>
          {rule.skipOwn
            ? <div className="svc-note gh-own"><Icon.Info size={14} /><span><b>내가 보낸 이메일은 봇을 깨우지 않아요.</b> 봇이 만든 답장 초안도 깨우지 않아요.</span></div>
            : <div className="svc-note warn"><Icon.Info size={14} /><span>내 이메일로도 깨어나요 · 고리 한도만 막아요.</span></div>}
        </div>
      </div>
    </>
  );
}

/** Calendar 칸: 캘린더·곧 시작(N분 전)·새 초대·참석자·수락·온라인 거르기 */
export function CalendarRuleFields({ rule, setRule, calendars = [] }) {
  const set = (patch) => setRule({ ...rule, ...patch });
  const cals = calendars.length ? calendars : [{ id: 'primary', name: '내 캘린더' }];
  return (
    <>
      <div className="svc-form-row">
        <span className="svc-form-k">출처</span>
        <div className="svc-form-v">
          <div className="gh-src"><Icon.Calendar size={14} /><b>Google Calendar</b>
            <div className="gh-repo-chips">
              {cals.map((c) => {
                const id = c.primary ? 'primary' : c.id;
                return <label key={id} className={`gh-repo sm${rule.calendars.includes(id) ? ' on' : ''}`}><input type="checkbox" checked={rule.calendars.includes(id)} onChange={(e) => set({ calendars: e.target.checked ? [...rule.calendars, id] : rule.calendars.filter((x) => x !== id) })} /><span>{c.primary ? '내 캘린더' : c.name}</span></label>;
              })}
            </div>
          </div>
        </div>
      </div>
      <div className="svc-form-row">
        <span className="svc-form-k">무엇</span>
        <div className="svc-form-v">
          <label className="svc-form-line"><Toggle checked={rule.soon} label="곧 시작할 일정" onChange={(v) => set({ soon: v })} /><span>일정 시작</span>
            <Select size="sm" value={String(rule.minutes)} onChange={(v) => set({ minutes: Number(v) })} aria-label="미리 알릴 시간" options={SOON_MINUTES.map((m) => ({ value: String(m), label: `${m}분` }))} /><span>전</span></label>
          <label className="svc-form-line"><Toggle checked={rule.invites} label="새 초대" onChange={(v) => set({ invites: v })} /><span>새 초대가 오면(남이 보낸 것만)</span></label>
        </div>
      </div>
      <div className="svc-form-row">
        <span className="svc-form-k">거르기</span>
        <div className="svc-form-v gh-filters">
          <label className="svc-form-line"><span className="svc-mut gh-fk">참석자 있는 일정만</span><Toggle checked={rule.attendeesOnly} label="참석자 있는 일정만" onChange={(v) => set({ attendeesOnly: v })} /></label>
          <label className="svc-form-line"><span className="svc-mut gh-fk">내가 수락한 일정만</span><Toggle checked={rule.acceptedOnly} label="내가 수락한 일정만" onChange={(v) => set({ acceptedOnly: v })} /></label>
          <label className="svc-form-line"><span className="svc-mut gh-fk">온라인 회의만</span><Toggle checked={rule.onlineOnly} label="온라인 회의만" onChange={(v) => set({ onlineOnly: v })} /></label>
          <div className="svc-note gh-own"><Icon.Info size={14} /><span><b>내가 만든 일정은 ‘새 초대’로 깨우지 않아요.</b> 곧 시작 알림은 내 일정도 깨워요. 하루 종일 일정은 알리지 않아요.</span></div>
        </div>
      </div>
    </>
  );
}

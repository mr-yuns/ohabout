// 로그인 전 화면: 로그인, 가입(이메일 확인 → 인증번호 → 계정 완성), 승인 대기, 임시 비밀번호로 새 비밀번호 정하기, 비밀번호 재설정, 이 폰에 로그인한 계정.
import React, { useEffect, useRef, useState } from 'react';
import { Aurora, Busy, CodeInput, ConfirmSheet, GlassPanel, errorText, haptic, useToast } from './parts.jsx';
import { useDeviceRecovery } from '@app/lib/useDeviceRecovery.js';
import { Ico, Match, Meter, Steps } from '@app/components/authParts.jsx';
import { useT } from '@app/lib/i18n.jsx';
import { SIGNUP_CODE_RESEND_SEC, domainOf } from '@app/lib/org.js';
import { clock } from '@app/lib/format.js';
import { t as tNow } from '@core/i18n/index.mjs';
import { MBrand } from './brand.jsx';
export { MBrand };
import ServiceLinks from '@app/components/ServiceLinks.jsx';
import './authm.css';
import { addingFrom, clearAdding } from './addAccount.js';

const SWITCH_FAIL = { expired: 'nav.app.acctExpired', locked: 'mobile.auth.switchLocked', offline: 'mobile.auth.switchOffline' };
export const MSpin = () => <i className="spin md" aria-hidden="true" />;
const toneOf = (key) => [...String(key)].reduce((n, c) => (n + c.charCodeAt(0)) % 6, 0);

// 로그인 전 한 화면의 틀: 오로라 바탕 한 번 + 위 줄(뒤로 단추·단계, 선택) + 내용
function Scr({ back, onBack, backDisabled, step, children }) {
  const { t } = useT();
  return (
    <main className="m-auth">
      <Aurora />
      {back ? <div className="top"><button type="button" className="icon-btn m-backb" data-back aria-label={t('mobile.parts.back')} disabled={backDisabled} onClick={onBack}><Ico n="back" s={22} /></button>{step || null}</div> : null}
      {children}
    </main>
  );
}
const Fld = ({ label, children }) => <label className="m-fld"><span>{label}</span>{children}</label>;
const Step = ({ k, n, t }) => <div className="step"><span>{t}</span><span className="bars" aria-hidden="true">{Array.from({ length: n }, (_, i) => <i key={i} className={i < k ? 'on' : ''} />)}</span></div>;
const Err = ({ children, id }) => <p className="m-err" role="alert" id={id}><Ico n="info" s={16} />{children}</p>;
const Go = ({ busy, busyText, children, ...rest }) => <button type="submit" className={`btn primary lg wide${busy ? ' busy' : ''}`} {...rest}>{busy ? <><MSpin />{busyText}</> : children}</button>;
// 비밀번호 칸 + 오른쪽 보기 단추(44pt). 보기 상태는 칸마다 따로예요.
function Pw({ className = 'm-in', ...rest }) {
  const { t } = useT();
  const [show, setShow] = useState(false);
  return (
    <span className="m-pw">
      <input className={className} {...rest} type={show ? 'text' : 'password'} />
      <button type="button" className="icon-btn m-eye" aria-label={t(show ? 'auth.hidePw' : 'auth.showPw')} aria-pressed={show} onClick={() => setShow(!show)}><Ico n={show ? 'eyeoff' : 'eye'} s={21} /></button>
    </span>
  );
}
// 메일로 받은 번호 칸: 공용 CodeInput(칸 n 개, 실제 입력은 하나라 붙여 넣기·문자 자동 채우기가 한 번에). 틀리면 빨간 경계로 흔들려요.
function Code({ n, value, onChange, label, bad }) {
  const { t } = useT();
  return (
    <div className="m-fld">
      <div className="m-lblrow"><span>{t('auth.login.emailCode')}</span><small>{t('auth.login.pasteOk')}</small></div>
      <CodeInput length={n} value={value} onChange={onChange} label={label} status={bad ? 'bad' : ''} />
    </div>
  );
}
// '인증번호 다시 받기 N초': 보낸 뒤 wait 초 동안 누를 수 없고 남은 초가 보여요.
function useCountdown(until) {
  const [, tick] = useState(0);
  const left = Math.max(0, Math.ceil((until - Date.now()) / 1000));
  useEffect(() => {
    if (!left) return undefined;
    const timer = setTimeout(() => tick((n) => n + 1), ((until - Date.now()) % 1000) || 1000); // 남은 초가 바뀌는 때에 맞춰 다시 그림
    return () => clearTimeout(timer);
  });
  return left;
}

// 주소를 바꿨다가 돌아와도 마지막으로 발송한 주소의 대기 시간은 유지합니다.
function useResendWindow(email) {
  const [deadlines, setDeadlines] = useState(() => new Map());
  const key = (address) => String(address || '').trim().toLowerCase();
  const wait = useCountdown(deadlines.get(key(email)) || 0);
  function markSent(address) {
    const until = Date.now() + SIGNUP_CODE_RESEND_SEC * 1000;
    setDeadlines((old) => new Map(old).set(key(address), until));
  }
  return [wait, markSent];
}

/** 이 폰에 로그인해 둔 다른 계정(계정 전환으로 세워 둔 것): 누르면 비밀번호 없이 그 계정으로 */
function SavedAccounts({ room, setProblem, setEmail }) {
  const { t } = useT();
  const [list, setList] = useState([]);
  const [expired, setExpired] = useState({}); // 로그인이 끝난 저장된 계정 { [key]: true }
  const [forgetting, setForgetting] = useState(null); // 빼기 전에 묻는 계정
  const load = () => room.accounts().then((l) => setList(l.filter((a) => !a.current))).catch(() => setList([]));
  useEffect(() => { load(); room.accountsExpired?.().then((r) => setExpired(r || {})).catch(() => {}); }, [room]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!list.length) return null;
  const pick = async (a) => {
    setProblem('');
    const r = await room.switchTo(a.key);
    if (r.status !== 'ok') { setEmail(a.email); setProblem(t(SWITCH_FAIL[r.status] || SWITCH_FAIL.expired)); load(); }
  };
  return (
    <div className="saved-accounts">
      <div className="m-savedttl field-label">{t('mobile.auth.savedTitle')}</div>
      <GlassPanel tier="strong" className="m-saved">
        {list.map((a) => (
          <div key={a.key} className="m-savedrow saved-account">
            <Busy className="saved-account-pick" onClick={() => pick(a)} onError={(e) => setProblem(errorText(e))} aria-label={t('auth.saved.switchTo', { name: a.name || a.email })}>
              <span className={`avatar tone${a.tone ?? toneOf(a.userId ?? a.key)}`}>{String(a.name || a.email)[0].toUpperCase()}</span>
              <span className="tx"><b className="saved-account-name">{a.name || a.email}</b><small className="saved-account-sub">{a.email}</small></span>
              {expired[a.key] ? <span className="chip warn" title={t('mobile.auth.switchLocked')}>{t('mobile.auth.relogin')}</span> : <span className="chev"><Ico n="chev" s={18} /></span>}
            </Busy>
            <button type="button" className="m-savedx saved-account-remove" onClick={() => { haptic('tap'); setForgetting(a); }} aria-label={t('mobile.auth.removeLabel', { name: a.name || a.email })}><Ico n="x" s={16} /></button>
          </div>
        ))}
      </GlassPanel>
      {/* 저장된 계정 빼기는 되돌릴 수 없어 한 번 묻고, 실패하면 화면 안내 줄에 알려요(점검 B-005). */}
      <ConfirmSheet open={!!forgetting} onClose={() => setForgetting(null)} title={forgetting ? t('mobile.auth.removeAsk', { name: forgetting.name || forgetting.email }) : ''}
        note={t('mobile.auth.removeNote')} confirm={t('mobile.auth.removeDo')}
        onConfirm={async () => { await room.forgetParked(forgetting.key); setForgetting(null); await load(); }}
        onError={(e) => { setForgetting(null); setProblem(errorText(e)); }} />
    </div>
  );
}

// 다른 계정을 더하는 중(설정 › 다른 계정 추가로 지금 계정을 세워 둔 뒤): 머리줄 [취소]로 세워 둔 계정에 바로 돌아가요.
function useAddingBack(room) {
  const [key, setKey] = useState('');
  useEffect(() => {
    const from = addingFrom();
    if (!from) return;
    room.accounts().then((list) => { if (list.some((a) => a.key === from && !a.current)) setKey(from); else clearAdding(); }).catch(() => {});
  }, [room]);
  return key;
}

export default function Auth({ room, prefs, notice, deletionNotice, onDeletionCheck, invited = false }) {
  const { t } = useT();
  const [mode, setMode] = useState('login'); // login | signup | pending | reset(임시 비밀번호) | recovery | admin(메일 재설정을 쓰지 않는 서버)
  const [email, setEmail] = useState(prefs.get('lastEmail') || '');
  const [problem, setProblem] = useState(notice || '');
  const [health, setHealth] = useState(null);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  useEffect(() => {
    room.health().then(setHealth).catch(() => setHealth(null));
  }, [room]);
  useEffect(() => setProblem(notice || ''), [notice]);

  const [checking, setChecking] = useState(false); // 승인 대기 화면에서 [다시 확인]을 처리하는 중
  const [pend, setPend] = useState(null); // 승인 대기 화면이 보여 줄 사람과 다시 확인에 쓸 로그인 정보 { email, name, password }
  const [toastNode, toast] = useToast();
  const go = (next) => { haptic('select'); setProblem(''); setChecking(false); setPend((prior) => keepPending(prior, next)); setMode(next); }; // 승인 대기를 떠나면 다시 확인에 쓰던 비밀번호를 메모리에서 지워요
  const open = health?.signupApproval === false; // 승인 없이 바로 가입하는 서버
  const addingBack = useAddingBack(room);
  const deletion = deletionNotice ? (
    <GlassPanel tier="strong" className="m-authinfo" role="status"><span>{deletionNotice}</span>{onDeletionCheck ? <Busy className="m-link" onClick={onDeletionCheck}>{t('account.deletion.checkResult')}</Busy> : null}</GlassPanel>
  ) : null;
  if (mode === 'login') {
    return (
      <Scr>
        <div className="head"><MBrand word />{addingBack ? <Busy className="m-link" onClick={async () => { const r = await room.switchTo(addingBack); clearAdding(); if (r.status !== 'ok') setProblem(t(SWITCH_FAIL[r.status] || SWITCH_FAIL.expired)); }} onError={(e) => setProblem(errorText(e))}>{t('mobile.auth.cancelAdd')}</Busy> : null}</div>
        {/* 다른 계정을 더하는 중이면 제목도 그 일로(점검 PX-046) */}
        <h1>{addingBack ? t('nav.rail.addAccount') : t('auth.login.loginTitle')}</h1><p className="lead">{addingBack ? t('mobile.me.addAccountSub') : t('auth.login.loginSub')}</p>
        {deletion}
        {/* 로그인 전에 초대 링크로 들어왔으면: 로그인·가입한 뒤 그 채널에 바로 참여한다고 먼저 알려요(초대는 보호 저장소에 남아 있어요). */}
        {invited ? <GlassPanel tier="strong" as="p" className="m-authinfo row m-invited" role="status"><Ico n="userplus" s={16} /><span>{t('mobile.auth.invited')}</span></GlassPanel> : null}
        <Login room={room} email={email} setEmail={setEmail} problem={problem} setProblem={setProblem}
          onForgot={() => go(health?.accountRecovery ? 'recovery' : 'admin')} onPending={(who) => { setPend(who); go('pending'); }} onReset={() => go('reset')}
          signup={<><p className="alt">{t('auth.login.firstTime')}<button type="button" className="m-link" onClick={() => go('signup')}>{t(open ? 'auth.login.signupBtn' : 'auth.login.applyTitle')}</button></p><p className="hint">{t('auth.login.signupSub')}</p></>} />
        <SavedAccounts room={room} setProblem={setProblem} setEmail={setEmail} />
        <div className="grow" />
        <ServiceLinks serverUrl={room.serverUrl} />
      </Scr>
    );
  }
  if (mode === 'signup') return <Signup invited={invited} room={room} health={health} email={email} setEmail={setEmail} problem={problem} setProblem={setProblem} onPending={(who) => { setPend(who); go('pending'); }} onBack={() => go('login')} open={open} />;
  if (mode === 'pending') return <Pending room={room} who={pend || (email ? { email } : null)} checking={checking} setChecking={setChecking} toast={toast} toastNode={toastNode} onBack={() => go('login')} />;
  if (mode === 'admin') {
    // 메일 재설정을 쓰지 않는 서버: 따로 선 화면에서 관리자에게 부탁하라고 안내해요.
    return (
      <Scr back onBack={() => go('login')}>
        <h1>{t('auth.recovery.title')}</h1>
        <GlassPanel tier="strong" as="p" className="m-authinfo row" role="status"><Ico n="info" s={16} /><span>{t('auth.login.forgotNote')}</span></GlassPanel>
        <div className="grow" /><button type="button" className="btn lg wide" onClick={() => go('login')}>{t('mobile.auth.backToLogin')}</button>
      </Scr>
    );
  }
  if (mode === 'reset') return <Reset room={room} email={email} health={health} problem={problem} setProblem={setProblem} onBack={() => go('login')} />;
  return <Recovery room={room} email={email} setEmail={setEmail} health={health} problem={problem} setProblem={setProblem} busy={recoveryBusy} setBusy={setRecoveryBusy} onBack={() => go('login')} />;
}

// 저장된 로그인이 있는데 서버에 닿지 않을 때(Mac ConnectScreen 과 같은 흐름): 처음 세 번은 "연결하는 중" + 몇 번째인지,
// 그 뒤로는 까닭 목록(인터넷 · VPN · 서버 점검)과 시도 횟수·마지막 시각. [지금 다시 시도] 주 단추, [로그아웃]은 이 폰의 사본을 지우므로 한 번 묻습니다.
export function Offline({ room, tries = 1, onRetry, onLogout, onError }) {
  const { t } = useT();
  const [askOut, setAskOut] = useState(false);
  const [last, setLast] = useState(() => new Date());
  useEffect(() => { setLast(new Date()); }, [tries]);
  const n = Math.max(1, tries); // 처음 화면에 오기 전 시도 수가 0 으로 남아도 "1번째"부터
  const off = n > 3;
  let host = '';
  try { host = new URL(room.serverUrl).host; } catch { host = ''; }
  return (
    <main className="m-center m-offline" role="alert">
      <Aurora />
      <GlassPanel tier="strong" className="m-card">
        <span className="ring warn"><Ico n="wifi" s={28} /></span>
        <b>{off ? t('auth.connect.offTitle') : t('auth.connect.connecting')}</b>
        <p>{t('auth.connect.offSub')}</p>
        {off ? (
          <ul className="m-why">
            <li><Ico n="wifi" s={16} /><div><b>{t('auth.connect.net')}</b><small>{t('mobile.auth.netSub')}</small></div></li>
            <li className="hl"><Ico n="shield" s={16} /><div><b>{t('auth.brand.vpn')}</b><small>{t('auth.connect.vpnSub')}</small></div></li>
            <li><Ico n="server" s={16} /><div><b>{t('auth.connect.maint')}</b><small>{host ? t('auth.connect.maintSub', { host }) : null} {t('auth.connect.askAdmin')}</small></div></li>
          </ul>
        ) : null}
        <p className="m-tries"><Ico n={off ? 'clock' : 'refresh'} s={14} /><span>{off ? t('auth.connect.tries', { n, time: clock(last.toISOString()) }) : t('mobile.auth.everyFew', { n })}</span></p>
        <div className="acts2">
          <Busy className="btn primary lg wide" onClick={onRetry}>{t('auth.connect.retryNow')}</Busy>
          <button type="button" className="btn text lg wide" onClick={() => { haptic('tap'); setAskOut(true); }}>{t('nav.rail.logout')}</button>
        </div>
      </GlassPanel>
      <ConfirmSheet open={askOut} onClose={() => setAskOut(false)} title={t('mobile.me.logoutAsk')} note={t('mobile.me.logoutNote')}
        confirm={t('account.signOut')} onConfirm={async () => { await onLogout(); setAskOut(false); }} onError={(e) => { setAskOut(false); onError?.(e); }} />
    </main>
  );
}

// 승인 대기 화면의 [다시 확인]: 한 번 더 로그인해 보고 결과를 'approved'(들어감) · 'pending'(아직) · 'nocreds'(정보 없음)로 돌려주고, 그 밖의 오류는 던져요.
export async function recheckApproval(room, who) {
  if (!who?.email || !who.password) return 'nocreds';
  try { await room.login(who.email, who.password); return 'approved'; } catch (err) { if (err?.code === 'pending') return 'pending'; throw err; }
}
// 승인 대기를 떠나면(다른 화면으로 가면) 다시 확인에 쓰던 비밀번호를 지웁니다.
export const keepPending = (pend, next) => (next === 'pending' ? pend : null);
export const signupCodeProblem = (code) => (/^\d{6}$/.test(code) ? '' : tNow('auth.login.need6'));
// 임시 비밀번호 단계에서 빈 칸·두 칸이 다른 것을 먼저 막는 말(없으면 '').
export function resetProblem({ email, temp, next, again }) {
  if (!String(email).trim()) return tNow('mobile.auth.needEmail');
  if (!temp) return tNow('mobile.auth.needTemp');
  if (!next) return tNow('mobile.auth.needNew');
  if (next !== again) return tNow('auth.recovery.pwDiffer');
  return '';
}

// 가입 승인 대기: 사람 줄(이름 · 이메일) → [다시 확인] → 로그인으로 돌아가기. [다시 확인]은 가입·로그인 때 넣은 정보로 한 번 더 로그인해 보고, 아직 대기 중이면 알려요.
export function Pending({ room, who, checking, setChecking, toast, toastNode, onBack }) {
  const { t } = useT();
  const recheck = async () => {
    if (checking) return;
    haptic('tap');
    setChecking(true);
    try {
      const result = await recheckApproval(room, who);
      if (result === 'pending') toast(t('mobile.auth.notYet'), 'info');
      else if (result === 'nocreds') toast(t('mobile.auth.reLogin'), 'info');
    } catch (err) {
      haptic('bad'); toast(errorText(err), 'bad');
    } finally { setChecking(false); }
  };
  const name = who?.name || String(who?.email || '').split('@')[0];
  // Pending sign-in responses may omit the approver. Never infer it from the email.
  const approver = who?.approvalBy === 'org' ? t('auth.whoOrgAdmin')
    : who?.approvalBy === 'app' ? t('auth.login.whoAppAdmin') : null;
  const domain = who?.orgAdminCandidate && who.approvalBy === 'app' ? domainOf(who.email) : null;
  const steps = [
    ...(who?.at ? [['done', t('auth.login.stepApplied'), t('auth.login.today', { time: clock(new Date(who.at).toISOString()) })]] : []),
    ...(who?.code ? [['done', t('auth.login.stepEmail'), who.email]] : []),
    ['now', approver ? t('auth.login.stepWho', { who: approver }) : t('auth.login.stepPending')],
    ['todo', t('auth.login.stepStart'), t('mobile.auth.afterApproval')],
  ];
  return (
    <main className="m-center m-pending" role="status"><Aurora /><span className="ring acc glass-panel"><Ico n="clock" s={36} /></span><b>{t('mobile.auth.pendTitle')}</b>{domain && <p>{t('auth.login.waitCandidate', { domain })}</p>}
      {who?.email ? <GlassPanel tier="strong" className="m-person" style={{ marginTop: 14 }}><span className={`avatar tone${toneOf(who.email)}`}>{String(name[0] || '').toUpperCase()}</span><span className="tx"><b>{name}</b><small>{who.title ? `${who.title} · ${who.email}` : who.email}</small></span><span className="chip warn">{t('settings.users.pending')}</span></GlassPanel> : null}
      <GlassPanel tier="strong" className="m-card m-steps"><Steps items={steps} /></GlassPanel>
      <div className="acts2">
        <button type="button" className={`btn primary lg wide${checking ? ' busy' : ''}`} disabled={checking} onClick={recheck}>{checking ? <><MSpin />{t('settings.about.checking')}</> : t('settings.agents.recheck')}</button>
        {!who?.password && <p className="m-note center">{t('mobile.auth.reLogin')}</p>}
        <button type="button" className="btn text lg wide" onClick={onBack}>{t('mobile.auth.backToLogin')}</button>
      </div>
      {toastNode}
    </main>
  );
}

function Login({ room, email, setEmail, problem, setProblem, onForgot, onPending, onReset, signup }) {
  const { t } = useT();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState(false);
  // 로그인 시도가 많아 막힘(Mac 로그인과 같음): 서버가 알려 준 남은 초로 막대와 [m:ss 뒤에 다시 시도] 단추를 그려요. 그 이메일에만 해당해요.
  const [locked, setLocked] = useState(null); // { until, span, email }
  const lockLeft = useCountdown(locked?.until || 0);
  useEffect(() => { if (locked && (!lockLeft || email.trim().toLowerCase() !== locked.email)) setLocked(null); }, [locked, lockLeft, email]);
  const submit = async (e) => {
    e.preventDefault();
    haptic('tap');
    if (locked) return;
    if (!email.trim() || !password) { setProblem(t('auth.login.needEmailPw')); setBad(true); return; }
    setBusy(true);
    setProblem('');
    setBad(false);
    try {
      await room.login(email, password);
      clearAdding();
    } catch (err) {
      haptic('bad');
      if (err?.code === 'pending') onPending({ email: email.trim(), password, approvalBy: err.detail?.approvalBy, orgAdminCandidate: err.detail?.orgAdminCandidate === true });
      else if (err?.code === 'must_change') onReset();
      else if (err?.code === 'locked' && Number(err.detail?.retryAfter) > 0) { const span = Number(err.detail.retryAfter) * 1000; setProblem(''); setLocked({ until: Date.now() + span, span, email: email.trim().toLowerCase() }); }
      else { setProblem(errorText(err)); setBad(!['offline', 'server_busy'].includes(err?.code)); }
    } finally {
      setBusy(false);
    }
  };
  return (
    <GlassPanel tier="strong" as="form" className={`m-card form flds${bad ? ' shake' : ''}`} data-form="login" noValidate onSubmit={submit} aria-label={t('auth.login.loginTitle')}>
      <Fld label={t('account.profile.email')}><input className={`m-in${bad ? ' bad' : ''}`} type="email" autoComplete="username" inputMode="email" autoCapitalize="none" enterKeyHint="next" placeholder="name@example.com" value={email} onChange={(e) => setEmail(e.target.value)} required /></Fld>
      <div className="m-fld">
        <div className="m-lblrow"><label htmlFor="m-login-pw">{t('auth.login.password')}</label><button type="button" className="m-link" onClick={onForgot}>{t('auth.login.forgot')}</button></div>
        <Pw className={`m-in${bad ? ' bad' : ''}`} id="m-login-pw" autoComplete="current-password" enterKeyHint="go" value={password} onChange={(e) => setPassword(e.target.value)} disabled={!!locked} required />
      </div>
      {locked ? (
        <div className="m-lockbox" role="alert"><span className="ic"><Ico n="lock" s={16} /></span>
          <div className="tx"><b>{t('auth.login.lockedTitle')}</b><span>{t('auth.login.lockedSub')}</span>
            <div className="drain"><i style={{ width: `${Math.max(0, Math.min(100, ((locked.until - Date.now()) / locked.span) * 100))}%` }} /></div></div>
        </div>
      ) : null}
      {problem ? <Err>{problem}</Err> : null}
      <Go busy={busy} busyText={t('auth.login.loggingIn')} disabled={busy || !!locked}>{locked ? t('auth.login.retryIn', { time: `${Math.floor(lockLeft / 60)}:${String(lockLeft % 60).padStart(2, '0')}` }) : t('auth.login.login')}</Go>
      {busy ? <p className="m-note" role="status" style={{ textAlign: 'center', margin: '-4px 0 0' }}>{t('mobile.auth.loginSlow')}</p> : null}
      {signup}
    </GlassPanel>
  );
}

// 가입: 1) 이메일 확인 2) 인증번호 3) 계정 완성. 번호는 마지막에 가입 요청과 함께 서버가 확인합니다.
function Signup({ room, health, email, setEmail, problem, setProblem, onPending, onBack, open, invited = false }) {
  const { t } = useT();
  const [step, setStep] = useState(1);
  const [name, setName] = useState('');
  const [title, setTitle] = useState(''); // 직함(선택, Mac 가입과 같은 칸)
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [code, setCode] = useState('');
  const [sending, setSending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [wait, markSent] = useResendWindow(email);
  const needCode = health?.signupCode !== false;
  const min = Number(health?.passwordMin) || 6;
  const send = async (next) => {
    if (!email.trim() || sending) return;
    setProblem('');
    if (wait) { setStep(next); return; }
    setSending(true);
    try {
      await room.signupCode(email);
      haptic('ok');
      setCode('');
      markSent(email);
      setStep(next);
    } catch (err) { setProblem(errorText(err)); }
    finally { setSending(false); }
  };
  const mail = (e) => { e.preventDefault(); if (needCode) send(2); else { setProblem(''); setStep(3); } };
  const codeNext = () => {
    const bad = signupCodeProblem(code);
    if (bad) { setProblem(bad); return; }
    setProblem('');
    setStep(3);
  };
  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim() || !password) { haptic('bad'); setProblem(name.trim() ? t('mobile.auth.needPw') : t('auth.login.needName')); return; }
    if (password.length < min) { haptic('bad'); setProblem(t('auth.login.pwMin', { n: min })); return; }
    if (password !== again) { haptic('bad'); setProblem(t('mobile.auth.pwDiffer')); return; }
    setBusy(true);
    setProblem('');
    try {
      const out = await room.signup({ email, name, title: title.trim(), password, ...(needCode ? { code } : {}) });
      const user = out?.user;
      if (user?.status === 'active') await room.login(email, password);
      else onPending({ email, name: name.trim(), password, title: title.trim(), approvalBy: user?.approvalBy ?? out?.approvalBy, orgAdminCandidate: (user?.orgAdminCandidate ?? out?.orgAdminCandidate) === true, code: needCode, at: Date.now() });
    } catch (err) {
      haptic('bad');
      if (err?.code === 'bad_code') { setStep(2); setCode(''); }
      setProblem(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  // 인증번호를 받는 서버면 이메일 → 인증번호 → 이름·비밀번호 세 단계, 아니면 두 단계(점검 PX-042: 둘 다 '1단계'였어요)
  const total = needCode ? 3 : 2;
  if (step === 1) return (
    <Scr back onBack={onBack} step={<Step k={1} n={total} t={t('auth.login.stepOf', { n: 1, total })} />}>
      <h1>{t('mobile.auth.emailTitle')}</h1><p className="lead">{t('mobile.auth.emailLead')}</p>
      {invited ? <GlassPanel tier="strong" as="p" className="m-authinfo row m-invited" role="status"><Ico n="userplus" s={16} /><span>{t('mobile.auth.invited')}</span></GlassPanel> : null}
      <GlassPanel tier="strong" as="form" className="m-card flds" noValidate onSubmit={mail}>
        <Fld label={t('account.profile.email')}><input className="m-in" type="email" autoComplete="email" inputMode="email" autoCapitalize="none" placeholder="name@example.com" value={email} onChange={(e) => setEmail(e.target.value)} required /></Fld>
        {problem ? <Err>{problem}</Err> : needCode ? <p className="m-note" style={{ margin: '-4px 2px 0' }}>{t('mobile.auth.nextStep')}</p> : null}
        <Go busy={sending} busyText={t('room.dlg.requesting')} disabled={!email || sending}>{needCode ? t('auth.getCode') : t('bots.svcGg.next')}</Go>
      </GlassPanel>
      <p className="alt" style={{ marginTop: 14 }}>{t('auth.login.haveAccount')}<button type="button" className="m-link" onClick={onBack}>{t('auth.login.login')}</button></p>
    </Scr>
  );
  if (step === 2) return (
    <Scr back onBack={() => { setStep(1); setProblem(''); }} step={<Step k={2} n={total} t={t('auth.login.stepOf', { n: 2, total })} />}>
      <h1>{t('auth.recovery.code')}</h1><p className="lead">{t('mobile.auth.codeLead')} <b>{email}</b></p>
      <GlassPanel tier="strong" className="m-card flds">
        <Code n={6} value={code} onChange={(v) => { setCode(v); setProblem(''); }} label={t('mobile.auth.code6Label')} bad={!!problem} />
        {problem ? <Err>{problem}</Err> : null}
        <button type="button" className="btn primary lg wide" style={problem ? { marginTop: 14 } : undefined} onClick={codeNext}>{t('bots.svcGg.next')}</button>
        <div className="m-coderow">
          <Busy className="m-link" disabled={wait > 0} onClick={() => send(2)} onError={(e) => setProblem(errorText(e))}>{wait > 0 ? t('mobile.auth.resendCodeIn', { n: wait }) : t('mobile.auth.resendCode')}</Busy>
        </div>
        <p className="m-note" style={{ marginTop: -8, marginBottom: 4 }}>{t('mobile.auth.noMail')}</p>
      </GlassPanel>
      {/* 앞 단계로 돌아가는 링크는 로그인 전 화면 어디서나 카드 밖 가운데 한 자리(점검 PX-043) */}
      <button type="button" className="btn lg" style={{ alignSelf: 'center', marginTop: 10 }} onClick={() => { setStep(1); setProblem(''); }}>{t('auth.changeEmail')}</button>
    </Scr>
  );
  return (
    <Scr back onBack={() => { setStep(needCode ? 2 : 1); setProblem(''); }} step={<Step k={total} n={total} t={t('auth.login.stepOf', { n: total, total })} />}>
      <h1>{t('mobile.auth.doneTitle')}</h1><p className="lead">{t('mobile.auth.doneLead')}</p>
      <GlassPanel tier="strong" as="form" className={`m-card flds${problem ? ' shake' : ''}`} noValidate onSubmit={submit}>
        <Fld label={t('account.profile.email')}><span className="m-done"><input className="m-in" value={email} disabled readOnly />{needCode ? <span className="ok" role="img" aria-label={t('auth.login.stepEmail')}><Ico n="check" s={18} /></span> : null}</span></Fld>
        <Fld label={t('auth.login.name')}><input className="m-in" autoComplete="name" placeholder={t('auth.login.name')} maxLength={30} value={name} onChange={(e) => setName(e.target.value)} required /></Fld>
        <Fld label={<>{t('auth.login.jobTitle')}<small className="m-opt">{t('mobile.auth.optional')}</small></>}><input className="m-in" autoComplete="organization-title" placeholder={t('auth.login.jobPh')} maxLength={30} value={title} onChange={(e) => setTitle(e.target.value)} /></Fld>
        <Fld label={t('auth.login.password')}><Pw className={`m-in${problem ? ' bad' : ''}`} autoComplete="new-password" minLength={min} placeholder={t('auth.pwMinPh', { n: min })} value={password} onChange={(e) => setPassword(e.target.value)} required /><Meter pw={password} min={min} /></Fld>
        <Fld label={t('mobile.auth.pwConfirm')}><Pw className={`m-in${problem ? ' bad' : ''}`} autoComplete="new-password" placeholder={t('mobile.auth.again')} value={again} onChange={(e) => setAgain(e.target.value)} required /><Match a={password} b={again} /></Fld>
        {problem ? <Err>{problem}</Err> : null}
        <Go busy={busy} busyText={t('auth.login.signingUp')} disabled={busy}>{t(health?.signupApproval === false ? 'auth.login.signupBtn' : 'auth.login.applyBtn')}</Go>
      </GlassPanel>
    </Scr>
  );
}

export function Reset({ room, email: initial, health, problem, setProblem, onBack }) {
  const { t } = useT();
  const [email, setEmail] = useState(initial);
  const knownEmail = !!initial.trim(); // 앞 단계(로그인)에서 이메일을 알면 칸을 빼요. 모르는 길로 들어왔을 때만 묻습니다.
  const [temp, setTemp] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const min = Number(health?.passwordMin) || 6;
  const submit = async (e) => {
    e.preventDefault();
    const bad = resetProblem({ email, temp, next, again }) || (next.length < min ? t('auth.login.pwMin', { n: min }) : '');
    if (bad) { setProblem(bad); return; }
    setBusy(true);
    setProblem('');
    try { await room.finishReset(email, temp, next); }
    catch (err) { setProblem(errorText(err)); }
    finally { setBusy(false); }
  };
  return (
    <Scr back onBack={onBack}>
      <h1>{t('auth.login.resetTitle')}</h1><p className="lead">{t('mobile.auth.resetLead')}</p>
      <GlassPanel tier="strong" as="form" className="m-card flds" noValidate onSubmit={submit}>
        {knownEmail ? null : <Fld label={t('account.profile.email')}><input className="m-in" type="email" autoCapitalize="none" value={email} onChange={(e) => setEmail(e.target.value)} /></Fld>}
        <Fld label={t('mobile.auth.tempPw')}><Pw autoComplete="current-password" value={temp} onChange={(e) => setTemp(e.target.value)} /></Fld>
        <Fld label={t('auth.newPassword')}><Pw autoComplete="new-password" placeholder={t('auth.pwMinPh', { n: min })} value={next} onChange={(e) => setNext(e.target.value)} /><Meter pw={next} min={min} /></Fld>
        <Fld label={t('auth.recovery.repeat')}><Pw className={`m-in${problem ? ' bad' : ''}`} autoComplete="new-password" placeholder={t('mobile.auth.again')} value={again} onChange={(e) => setAgain(e.target.value)} /><Match a={next} b={again} /></Fld>
        {problem ? <Err>{problem}</Err> : null}
        <Go busy={busy} busyText={t('auth.recovery.processing')} disabled={busy}>{t('auth.recovery.loginNewPw')}</Go>
      </GlassPanel>
      <button type="button" className="btn lg" style={{ alignSelf: 'center', marginTop: 10 }} onClick={onBack}>{t('mobile.auth.backToLogin')}</button>
      <p className="m-note" style={{ textAlign: 'center', margin: '0 10px' }}>{t('auth.login.resetWarn')}</p>
    </Scr>
  );
}

// 비밀번호 재설정: 1) 가입한 이메일 2) 8자리 인증번호 3) 새 비밀번호(번호는 마지막에 서버가 확인)
function Recovery({ room, email, setEmail, health, problem, setProblem, busy, setBusy, onBack }) {
  const { t } = useT();
  const [step, setStep] = useState(1);
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [wait, markSent] = useResendWindow(sentTo || email);
  const [accountOnly, setAccountOnly] = useState(false);
  // 로그인된 기기 없이 재설정: 이전 메시지를 못 볼 수 있어 Mac 과 같이 한 번 묻고 '알고 재설정할게요'를 체크해야 진행해요.
  const [ask, setAsk] = useState(false);
  const [acked, setAcked] = useState(false);
  const trustedDeviceRecovery = health?.trustedDeviceRecovery === true;
  const device = useDeviceRecovery({
    start: data => room.deviceRecoveryStart(data),
    status: () => room.deviceRecoveryStatus(),
    cancel: () => room.deviceRecoveryCancel(),
  });
  const fieldsLocked = busy || device.pending;
  const min = Number(health?.passwordMin) || 6;
  const request = async (event) => {
    event?.preventDefault();
    if (busy) return;
    const address = (sentTo || email).trim();
    if (!address) return;
    if (wait) { setSentTo(address); setStep(2); setProblem(''); return; }
    setBusy(true);
    setProblem('');
    try {
      await room.requestPasswordRecovery(address);
      setSentTo(address);
      setCode('');
      markSent(address);
      setStep(2);
    } catch (error) { setProblem(errorText(error)); }
    finally { setBusy(false); }
  };
  const submit = async (event, confirmed = false) => {
    event?.preventDefault();
    if (busy || device.state === 'waiting') return;
    if (!device.pending && (!next || !again)) { setProblem(t('mobile.auth.needNew')); return; }
    if (!device.pending && next.length < min) { setProblem(t('auth.login.pwMin', { n: min })); return; }
    if (next !== again && !device.pending) { setProblem(t('auth.recovery.pwDiffer')); return; }
    if (accountOnly && !confirmed && !device.pending) { setAcked(false); setAsk(true); return; }
    setBusy(true);
    setProblem('');
    try {
      if (device.state === 'approved') {
        await room.deviceRecoveryFinish();
        device.completed();
      } else if (trustedDeviceRecovery && !accountOnly) {
        await device.request({ email: sentTo, code, newPassword: next });
      } else await room.finishPasswordRecovery({ email: sentTo, code, newPassword: next });
    } catch (error) { if (error?.code === 'bad_recovery_code') { setStep(2); setCode(''); if (device.pending) device.clear(); } setProblem(errorText(error)); }
    finally { setBusy(false); }
  };
  const restart = () => { setStep(1); setSentTo(''); setCode(''); setNext(''); setAgain(''); setProblem(''); };
  if (step === 1) return (
    <Scr back onBack={onBack} backDisabled={busy}>
      <h1>{t('auth.recovery.title')}</h1><p className="lead">{t('auth.recovery.subSend')}</p>
      <GlassPanel tier="strong" as="form" className="m-card flds" noValidate onSubmit={request} aria-busy={busy}>
        <Fld label={t('auth.recovery.email')}><input className="m-in" type="email" autoComplete="username" inputMode="email" autoCapitalize="none" placeholder="name@example.com" value={email} onChange={(e) => setEmail(e.target.value)} disabled={busy} required /></Fld>
        {problem ? <Err>{problem}</Err> : <p className="m-note" style={{ margin: '-4px 2px 0' }}>{t(trustedDeviceRecovery ? 'mobile.auth.reachDevice' : 'mobile.auth.reach')}</p>}
        <Go busy={busy} busyText={t('room.dlg.requesting')} disabled={busy || !email.trim()}>{t('mobile.auth.getNumber')}</Go>
      </GlassPanel>
      <button type="button" className="btn lg" style={{ alignSelf: 'center', marginTop: 10 }} disabled={busy} onClick={onBack}>{t('mobile.auth.backToLogin')}</button>
    </Scr>
  );
  if (step === 2) return (
    <Scr back onBack={restart}>
      <h1>{t('auth.recovery.code')}</h1><p className="lead">{t('auth.recovery.codeHelp')} <b>{sentTo}</b></p>
      <GlassPanel tier="strong" className="m-card flds">
        <Code n={8} value={code} onChange={(v) => { setCode(v); setProblem(''); }} label={t('mobile.auth.code8Label')} bad={!!problem} />
        {problem ? <Err>{problem}</Err> : null}
        <button type="button" className="btn primary lg wide" disabled={code.length < 8} onClick={() => { setProblem(''); setStep(3); }}>{t('bots.svcGg.next')}</button>
        <div className="m-coderow">
          <button type="button" className="m-link" disabled={busy || wait > 0} onClick={() => request()}>{wait > 0 ? t('mobile.auth.resendCodeIn', { n: wait }) : t('mobile.auth.resendCode')}</button>
        </div>
        <p className="m-note" style={{ marginTop: -8, marginBottom: 4 }}>{t('mobile.auth.noMail')}</p>
      </GlassPanel>
      <button type="button" className="btn lg" style={{ alignSelf: 'center', marginTop: 10 }} onClick={restart}>{t('auth.changeEmail')}</button>
    </Scr>
  );
  return (
    <Scr back onBack={() => { setStep(2); setProblem(''); }}>
      <h1>{t('auth.login.resetTitle')}</h1><p className="lead">{t('mobile.auth.otherDevices')}</p>
      <GlassPanel tier="strong" as="form" className="m-card flds" noValidate onSubmit={submit} aria-busy={busy}>
        <Fld label={t('auth.newPassword')}><Pw className={`m-in${problem ? ' bad' : ''}`} autoComplete="new-password" minLength={min} placeholder={t('auth.pwMinPh', { n: min })} value={next} onChange={(e) => setNext(e.target.value)} disabled={fieldsLocked} required />{fieldsLocked ? null : <Meter pw={next} min={min} />}</Fld>
        <Fld label={t('auth.recovery.repeat')}><Pw className={`m-in${problem ? ' bad' : ''}`} autoComplete="new-password" placeholder={t('mobile.auth.again')} value={again} onChange={(e) => setAgain(e.target.value)} disabled={fieldsLocked} required />{fieldsLocked ? null : <Match a={next} b={again} />}</Fld>
        {device.notice && <p className="m-note" role="status">{device.notice}</p>}
        {accountOnly && <p className="m-note">{t('auth.recovery.accountOnlyWarn')}</p>}
        {problem ? <Err>{problem}</Err> : null}
        <Go busy={busy} busyText={t('auth.recovery.processing')} disabled={busy || device.state === 'waiting'}>
          {device.state === 'approved' || accountOnly || !trustedDeviceRecovery ? t('auth.recovery.loginNewPw') : t('auth.recovery.askDevice')}
        </Go>
        {device.pending ? <button type="button" className="btn lg" style={{ alignSelf: 'center' }} disabled={busy} onClick={() => { device.clear(); setProblem(''); }}>{t('auth.recovery.cancelRequest')}</button>
          : trustedDeviceRecovery && <button type="button" className="btn lg" style={{ alignSelf: 'center' }} disabled={busy} onClick={() => setAccountOnly(!accountOnly)}>{t(accountOnly ? 'auth.recovery.useDevice' : 'auth.recovery.noDevice')}</button>}
      </GlassPanel>
      <button type="button" className="btn lg" style={{ alignSelf: 'center', marginTop: 8 }} disabled={busy || device.pending} onClick={() => { setStep(2); setProblem(''); }}>{t('mobile.auth.backToEmail')}</button>
      <ConfirmSheet open={ask} onClose={() => setAsk(false)} title={t('auth.recovery.askTitle')} note={t('auth.recovery.askDesc', { email: sentTo })}
        confirm={t('auth.recovery.resetBtn')} disabled={!acked} onConfirm={() => { setAsk(false); return submit(null, true); }}>
        <ul className="m-warnlist">
          <li><Ico n="device" s={16} /><span>{t('auth.recovery.askSignOut')}</span></li>
          <li><Ico n="lock" s={16} /><span>{t('auth.recovery.askMessages')}</span></li>
          <li><Ico n="users" s={16} /><span>{t('auth.recovery.askRestore')}</span></li>
        </ul>
        <label className="m-ack"><input type="checkbox" checked={acked} onChange={(e) => { haptic('select'); setAcked(e.target.checked); }} /><span>{t('auth.recovery.ack')}</span></label>
      </ConfirmSheet>
    </Scr>
  );
}

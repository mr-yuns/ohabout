// 로그인 전 화면: 로그인, 가입(확인 번호), 승인 대기, 임시 비밀번호로 새 비밀번호 정하기, 이 폰에 로그인한 계정.
import React, { useEffect, useRef, useState } from 'react';
import { Avatar, Busy, Field, Icon, Spinner, errorText, haptic } from './parts.jsx';
import { Brand } from './brand.jsx';
import { useDeviceRecovery } from '@app/lib/useDeviceRecovery.js';
import ServiceLinks from '@app/components/ServiceLinks.jsx';
import './entry.css';

// 로그인 전 화면의 머리(맥 로그인 화면과 같은 제목·설명, docs/design/screens/login.md). 가입은 서버가 승인을 받는지에 따라 이름이 바뀝니다.
const TITLE = { login: 'ohabout에 로그인', signup: '가입 신청', pending: '승인 대기', reset: '새 비밀번호 정하기', recovery: '비밀번호 복구' };
const LEAD = { login: '팀과 각자의 봇이 함께 일하는 곳이에요.', signup: '회사 관리자가 승인하면 바로 사용할 수 있어요.', recovery: '가입한 이메일로 확인 번호를 보내 드려요.' };

const SWITCH_FAIL = { expired: '그 계정의 로그인이 끝났어요. 다시 로그인해 주세요.', locked: '그 계정은 다시 로그인해야 해요.', offline: '서버에 닿지 못했어요. 잠시 뒤 다시 시도해 주세요.' };

/** 이 폰에 로그인해 둔 다른 계정(계정 전환으로 세워 둔 것): 누르면 비밀번호 없이 그 계정으로 */
function SavedAccounts({ room, setProblem, setEmail }) {
  const [list, setList] = useState([]);
  const load = () => room.accounts().then((l) => setList(l.filter((a) => !a.current))).catch(() => setList([]));
  useEffect(() => { load(); }, [room]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!list.length) return null;
  const pick = async (a) => {
    setProblem('');
    const r = await room.switchTo(a.key);
    if (r.status !== 'ok') { setEmail(a.email); setProblem(SWITCH_FAIL[r.status] || SWITCH_FAIL.expired); load(); }
  };
  return (
    <div className="saved-accounts">
      <p className="field-label">이 폰에 로그인한 계정</p>
      {list.map((a) => (
        <div key={a.key} className="saved-account">
          <Busy className="saved-account-pick" onClick={() => pick(a)} onError={(e) => setProblem(errorText(e))} aria-label={`${a.name || a.email}(으)로 전환`}>
            <Avatar id={a.userId} name={a.name || a.email} size="md" />
            <span className="saved-account-text"><span className="saved-account-name">{a.name || a.email}</span><span className="saved-account-sub">{a.email}</span></span>
          </Busy>
          <Busy className="saved-account-remove" onClick={async () => { await room.forgetParked(a.key); await load(); }} aria-label={`${a.name || a.email} 계정을 이 폰에서 빼기`}><Icon.Close size={16} /></Busy>
        </div>
      ))}
    </div>
  );
}

export default function Auth({ room, prefs, notice, deletionNotice, onDeletionCheck }) {
  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState(prefs.get('lastEmail') || '');
  const [problem, setProblem] = useState(notice || '');
  const [health, setHealth] = useState(null);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  useEffect(() => {
    room.health().then(setHealth).catch(() => setHealth(null));
  }, [room]);
  useEffect(() => setProblem(notice || ''), [notice]);

  const [forgot, setForgot] = useState(false);
  const go = (next) => { haptic('select'); setProblem(''); setForgot(false); setMode(next); };
  const tabs = mode === 'login' || mode === 'signup';
  const open = health?.signupApproval === false; // 승인 없이 바로 가입하는 서버
  const title = mode === 'signup' && open ? '가입하기' : TITLE[mode];
  const lead = mode === 'signup' && open ? '회사 이메일로 가입해요.' : LEAD[mode];
  return (
    <main className="auth">
      <div className="auth-card">
        {!tabs ? <button type="button" className="icon-btn auth-back" data-back disabled={recoveryBusy} onClick={() => go('login')} aria-label="로그인으로 돌아가기"><Icon.Left size={22} /></button> : null}
        <div className="auth-brand">
          <Brand size="md" />
          <h1 className="auth-title">{title}</h1>
          {lead ? <p className="auth-lead">{lead}</p> : null}
        </div>
        {deletionNotice ? (
          <div className="auth-note">
            <p role="status">{deletionNotice}</p>
            {onDeletionCheck ? <Busy className="btn wide" onClick={onDeletionCheck}>삭제 결과 확인</Busy> : null}
          </div>
        ) : null}
        {problem ? <p className="auth-error" role="alert"><Icon.Info size={16} /><span>{problem}</span></p> : null}
        {mode === 'login' ? <Login room={room} email={email} setEmail={setEmail} setProblem={setProblem} onPending={() => go('pending')} onReset={() => go('reset')} /> : null}
        {mode === 'login' ? (
          <button type="button" className="link-btn auth-recovery-link" onClick={() => (health?.accountRecovery ? go('recovery') : setForgot(true))}>비밀번호를 잊었나요?</button>
        ) : null}
        {mode === 'login' && forgot ? (
          <p className="auth-info" role="status"><Icon.Info size={16} /><span>비밀번호는 회사 관리자가 다시 정해 줄 수 있어요. 관리자에게 재설정을 부탁해 주세요.</span></p>
        ) : null}
        {mode === 'login' ? <SavedAccounts room={room} setProblem={setProblem} setEmail={setEmail} /> : null}
        {mode === 'signup' ? <Signup room={room} health={health} email={email} setEmail={setEmail} setProblem={setProblem} onPending={() => go('pending')} /> : null}
        {mode === 'pending' ? (
          <div className="auth-note" role="status">
            <span className="auth-note-icon" aria-hidden="true"><Icon.Clock size={24} /></span>
            <p className="auth-note-title">가입 승인을 기다리고 있어요</p>
            <p>관리자가 승인하면 이 메일과 비밀번호로 로그인할 수 있어요.</p>
          </div>
        ) : null}
        {mode === 'reset' ? <Reset room={room} email={email} health={health} setProblem={setProblem} /> : null}
        {mode === 'recovery' ? <Recovery room={room} email={email} setEmail={setEmail} health={health} setProblem={setProblem} busy={recoveryBusy} setBusy={setRecoveryBusy} /> : null}
        {tabs ? (
          <p className="auth-mode">{mode === 'login' ? '처음이신가요?' : '이미 계정이 있나요?'}{' '}
            <button type="button" className="link-btn" onClick={() => go(mode === 'login' ? 'signup' : 'login')}>{mode === 'login' ? (open ? '가입하기' : '가입 신청') : '로그인'}</button>
          </p>
        ) : null}
        <ServiceLinks serverUrl={room.serverUrl} />
      </div>
    </main>
  );
}

function Login({ room, email, setEmail, setProblem, onPending, onReset }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    haptic('tap');
    setBusy(true);
    setProblem('');
    try {
      await room.login(email, password);
    } catch (err) {
      haptic('bad');
      if (err?.code === 'pending') onPending();
      else if (err?.code === 'must_change') onReset();
      else setProblem(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="form" onSubmit={submit}>
      <Field label="이메일"><input type="email" autoComplete="username" inputMode="email" autoCapitalize="none" enterKeyHint="next" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
      <Field label="비밀번호"><input type="password" autoComplete="current-password" enterKeyHint="go" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
      <button type="submit" className="btn primary wide big" disabled={busy || !email || !password}>{busy ? <><Spinner small /> 로그인하는 중</> : '로그인'}</button>
      {busy ? <p className="hint center">로그인하는 데 몇 초 걸릴 수 있어요.</p> : null}
    </form>
  );
}

function Signup({ room, health, email, setEmail, setProblem, onPending }) {
  const [step, setStep] = useState(1);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const addressRevision = useRef(0);
  const [busy, setBusy] = useState(false);
  const needCode = health?.signupCode !== false;
  const min = Number(health?.passwordMin) || 6;
  const send = async () => {
    if (!email) return;
    const revision = addressRevision.current;
    setProblem('');
    try {
      await room.signupCode(email);
      if (revision !== addressRevision.current) return;
      setSent(true);
      haptic('ok');
    } catch (err) { if (revision === addressRevision.current) setProblem(errorText(err)); }
  };
  const continueSignup = (e) => {
    e.preventDefault();
    if (needCode && !/^\d{6}$/.test(code.replace(/\s+/g, ''))) {
      setProblem('메일로 받은 확인 번호 6자리를 입력해 주세요.');
      return;
    }
    setProblem('');
    setStep(2);
  };
  const submit = async (e) => {
    e.preventDefault();
    if (password !== again) { haptic('bad'); setProblem('비밀번호 두 칸이 서로 달라요.'); return; }
    setBusy(true);
    setProblem('');
    try {
      const { user } = await room.signup({ email, name, password, ...(needCode ? { code } : {}) });
      if (user?.status === 'active') await room.login(email, password);
      else onPending();
    } catch (err) {
      haptic('bad');
      if (err?.code === 'bad_code') { setStep(1); setCode(''); }
      setProblem(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  if (step === 1) return (
    <form className="form signup-step" onSubmit={continueSignup}>
      <div className="signup-progress" aria-label="가입 2단계 중 1단계"><b>1</b><span>이메일 확인</span><i /><span className="muted">계정 완성</span></div>
      <Field label="이메일"><input type="email" autoComplete="email" inputMode="email" autoCapitalize="none" value={email} onChange={(e) => { addressRevision.current++; setEmail(e.target.value); setSent(false); setCode(''); }} required /></Field>
      {needCode ? <div className="code-row"><Field label="확인 번호" hint={sent ? '메일로 보낸 6자리 번호를 10분 안에 입력해 주세요.' : '입력한 주소로 확인 번호를 보내요.'}><input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} /></Field><Busy className="btn" disabled={!email || sent} onClick={send}>{sent ? '보냈어요' : '번호 받기'}</Busy></div> : <p className="auth-hint">이메일을 확인한 뒤 계정을 만들어요.</p>}
      {sent ? <Busy className="link-btn signup-resend" onClick={send}>확인 번호 다시 보내기</Busy> : null}
      <button type="submit" className="btn primary wide big" disabled={!email || (needCode && !/^\d{6}$/.test(code))}>다음</button>
    </form>
  );
  return (
    <form className="form signup-step" onSubmit={submit}>
      <div className="signup-progress" aria-label="가입 2단계 중 2단계"><button type="button" data-back className="progress-back" onClick={() => { setStep(1); setProblem(''); }} aria-label="이메일 확인으로 돌아가기"><Icon.Left size={16} /></button><b>2</b><span>계정 완성</span></div>
      <p className="signup-email">{email}</p>
      <Field label="이름"><input autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} required /></Field>
      <Field label="비밀번호" hint={`${min}자 이상`}><input type="password" autoComplete="new-password" minLength={min} value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
      <Field label="비밀번호 확인"><input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} required /></Field>
      <button type="submit" className="btn primary wide big" disabled={busy || !email || !name || !password}>{busy ? <><Spinner small /> 가입하는 중</> : health?.signupApproval === false ? '가입하기' : '가입 신청하기'}</button>
    </form>
  );
}

function Reset({ room, email: initial, health, setProblem }) {
  const [email, setEmail] = useState(initial);
  const [temp, setTemp] = useState('');
  const [next, setNext] = useState('');
  const submit = async () => {
    setProblem('');
    await room.finishReset(email, temp, next);
  };
  return (
    <div className="form">
      <p className="hint">관리자가 비밀번호를 재설정했어요. 받은 임시 비밀번호로 확인하고 새 비밀번호를 정해 주세요. 이전 메시지는 다른 구성원이 Mac에서 승인하면 다시 보여요.</p>
      <Field label="이메일"><input type="email" autoCapitalize="none" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      <Field label="임시 비밀번호"><input type="password" autoComplete="current-password" value={temp} onChange={(e) => setTemp(e.target.value)} /></Field>
      <Field label="새 비밀번호" hint={`${Number(health?.passwordMin) || 6}자 이상`}><input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /></Field>
      <Busy className="btn primary wide big" disabled={!email || !temp || !next} onClick={submit} onError={(e) => setProblem(errorText(e))}>새 비밀번호로 로그인</Busy>
    </div>
  );
}

function Recovery({ room, email, setEmail, health, setProblem, busy, setBusy }) {
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [resendAt, setResendAt] = useState(0);
  const [accountOnly, setAccountOnly] = useState(false);
  const trustedDeviceRecovery = health?.trustedDeviceRecovery === true;
  const device = useDeviceRecovery({
    start: data => room.deviceRecoveryStart(data),
    status: () => room.deviceRecoveryStatus(),
    cancel: () => room.deviceRecoveryCancel(),
  });
  const fieldsLocked = busy || device.pending;
  useEffect(() => {
    if (!resendAt) return;
    const timer = setTimeout(() => setResendAt(0), Math.max(0, resendAt - Date.now()));
    return () => clearTimeout(timer);
  }, [resendAt]);
  const min = Number(health?.passwordMin) || 6;
  const request = async (event) => {
    event?.preventDefault();
    if (busy || resendAt) return;
    const address = (sentTo || email).trim();
    setBusy(true);
    setProblem('');
    try {
      await room.requestPasswordRecovery(address);
      setSentTo(address);
      setCode('');
      setResendAt(Date.now() + 60_000);
    } catch (error) { setProblem(errorText(error)); }
    finally { setBusy(false); }
  };
  const submit = async (event) => {
    event.preventDefault();
    if (busy || device.state === 'waiting') return;
    if (next !== again && !device.pending) { setProblem('새 비밀번호 두 칸이 서로 달라요.'); return; }
    setBusy(true);
    setProblem('');
    try {
      if (device.state === 'approved') {
        await room.deviceRecoveryFinish();
        device.completed();
      } else if (trustedDeviceRecovery && !accountOnly) {
        await device.request({ email: sentTo, code, newPassword: next });
      } else await room.finishPasswordRecovery({ email: sentTo, code, newPassword: next });
    } catch (error) { setProblem(errorText(error)); }
    finally { setBusy(false); }
  };
  if (!sentTo) return (
    <form className="form" onSubmit={request} aria-busy={busy}>
      <Field label="가입한 이메일">
        <input type="email" autoComplete="username" inputMode="email" autoCapitalize="none" value={email}
          onChange={(event) => setEmail(event.target.value)} aria-describedby="recovery-email-help" required disabled={busy} />
      </Field>
      <p id="recovery-email-help" className="auth-hint">이메일에 접근할 수 있어야 복구할 수 있어요.</p>
      <button type="submit" className="btn primary wide big" disabled={busy || !email.trim()}>{busy ? <><Spinner small /> 요청하는 중</> : '확인 번호 받기'}</button>
    </form>
  );
  return (
    <form className="form" onSubmit={submit} aria-busy={busy}>
      <p className="signup-email">{sentTo}</p>
      <Field label="확인 번호">
        <input inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={code}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))} aria-describedby="recovery-code-help" required disabled={fieldsLocked} />
      </Field>
      <p id="recovery-code-help" className="auth-hint" role="status">이 주소로 계정을 찾을 수 있으면 8자리 번호를 보내요. 번호는 10분 동안 사용할 수 있어요.</p>
      <div className="auth-recovery-actions">
        <button type="button" className="link-btn" disabled={fieldsLocked || !!resendAt} onClick={() => request()}>번호 다시 받기</button>
        <button type="button" className="link-btn quiet" disabled={fieldsLocked} onClick={() => { setSentTo(''); setCode(''); setNext(''); setAgain(''); setResendAt(0); setProblem(''); }}>이메일 바꾸기</button>
      </div>
      <Field label="새 비밀번호"><input type="password" autoComplete="new-password" minLength={min} value={next} onChange={(e) => setNext(e.target.value)} aria-describedby="recovery-password-help" required disabled={fieldsLocked} /></Field>
      <p id="recovery-password-help" className="auth-hint">{min}자 이상</p>
      <Field label="새 비밀번호 확인"><input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} required disabled={fieldsLocked} /></Field>
      {device.notice && <p className="auth-hint" role="status">{device.notice}</p>}
      {accountOnly && <p className="auth-hint">계정만 복구하면 기존 기기에서 로그아웃되고, 보호된 이전 메시지는 이 기기에서 바로 열 수 없어요.</p>}
      <button type="submit" className="btn primary wide big" disabled={busy || device.state === 'waiting' || (!device.pending && (code.length !== 8 || !next || !again))}>
        {busy ? <><Spinner small /> 처리하는 중</> : device.state === 'approved' || accountOnly || !trustedDeviceRecovery ? '새 비밀번호로 로그인' : '기존 기기로 승인 요청'}
      </button>
      {device.pending ? <button type="button" className="link-btn" disabled={busy} onClick={() => { device.clear(); setProblem(''); }}>기기 복구 요청 취소</button>
        : trustedDeviceRecovery && <button type="button" className="link-btn" disabled={busy} onClick={() => setAccountOnly(!accountOnly)}>
          {accountOnly ? '기존 기기로 복구' : '기존 기기 없이 계정만 복구'}
        </button>}
    </form>
  );
}

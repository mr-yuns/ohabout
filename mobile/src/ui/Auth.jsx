// 로그인 전 화면: 로그인, 가입(이메일 확인 → 인증번호 → 계정 완성), 승인 대기, 임시 비밀번호로 새 비밀번호 정하기, 비밀번호 재설정, 이 폰에 로그인한 계정.
import React, { useEffect, useRef, useState } from 'react';
import { Busy, errorText, haptic, useToast } from './parts.jsx';
import { useDeviceRecovery } from '@app/lib/useDeviceRecovery.js';
import { Ico } from '@app/components/authParts.jsx';
import { MBrand } from './brand.jsx';
export { MBrand };
import ServiceLinks from '@app/components/ServiceLinks.jsx';
import './authm.css';

const SWITCH_FAIL = { expired: '그 계정의 로그인이 끝났어요. 다시 로그인해 주세요.', locked: '그 계정은 다시 로그인해야 해요.', offline: '서버에 닿지 못했어요. 잠시 뒤 다시 시도해 주세요.' };
export const MSpin = () => <i className="spin md" aria-hidden="true" />;
const toneOf = (key) => [...String(key)].reduce((n, c) => (n + c.charCodeAt(0)) % 6, 0);

// 로그인 전 한 화면의 틀: 위 뒤로 단추 줄(선택) + 내용
function Scr({ back, onBack, backDisabled, children }) {
  return (
    <main className="m-auth">
      {back ? <div className="top"><button type="button" className="m-ib m-backb" data-back aria-label="뒤로" disabled={backDisabled} onClick={onBack}><Ico n="back" s={24} /></button></div> : null}
      {children}
    </main>
  );
}
const Fld = ({ label, children }) => <label className="m-fld"><span>{label}</span>{children}</label>;
const Step = ({ k, n, t }) => <div className="step"><span className="bars">{Array.from({ length: n }, (_, i) => <i key={i} className={i < k ? 'on' : ''} />)}</span>{t}</div>;
const Err = ({ children }) => <p className="m-err" role="alert"><Ico n="info" s={16} />{children}</p>;
const Go = ({ busy, busyText, children, ...rest }) => <button type="submit" className={`m-btn${busy ? ' busy' : ''}`} {...rest}>{busy ? <><MSpin />{busyText}</> : children}</button>;
// 메일로 받은 번호 칸: 보이는 칸(.m-code6)과 겹쳐 둔 숨은 입력(붙여 넣기·키보드)
function Code({ n, value, onChange, label }) {
  const digits = value.slice(0, n);
  return (
    <label className="m-fld" style={{ position: 'relative' }}><span>인증번호</span>
      <div className={`m-code6${n === 8 ? ' n8' : ''}`} aria-hidden="true">{Array.from({ length: n }, (_, i) => <span key={i} className={i === digits.length ? 'cur' : ''}>{digits[i] || ''}</span>)}</div>
      <input inputMode="numeric" maxLength={n} autoComplete="one-time-code" aria-label={label} value={digits} onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, n))}
        style={{ position: 'absolute', inset: '22px 0 0', opacity: 0, fontSize: 16 }} />
    </label>
  );
}

/** 이 폰에 로그인해 둔 다른 계정(계정 전환으로 세워 둔 것): 누르면 비밀번호 없이 그 계정으로 */
function SavedAccounts({ room, setProblem, setEmail }) {
  const [list, setList] = useState([]);
  const [expired, setExpired] = useState({}); // 로그인이 끝난 저장된 계정 { [key]: true }
  const load = () => room.accounts().then((l) => setList(l.filter((a) => !a.current))).catch(() => setList([]));
  useEffect(() => { load(); room.accountsExpired?.().then((r) => setExpired(r || {})).catch(() => {}); }, [room]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!list.length) return null;
  const pick = async (a) => {
    setProblem('');
    const r = await room.switchTo(a.key);
    if (r.status !== 'ok') { setEmail(a.email); setProblem(SWITCH_FAIL[r.status] || SWITCH_FAIL.expired); load(); }
  };
  return (
    <div className="m-fld saved-accounts" style={{ marginBottom: 18 }}><span className="field-label">이 폰에 로그인한 계정</span>
      <div className="m-saved">
        {list.map((a) => (
          <div key={a.key} className="m-savedrow saved-account">
            <Busy className="saved-account-pick" onClick={() => pick(a)} onError={(e) => setProblem(errorText(e))} aria-label={`${a.name || a.email}(으)로 전환`}>
              <span className={`avatar tone${a.tone ?? toneOf(a.userId ?? a.key)}`}>{String(a.name || a.email)[0]}</span>
              <span className="tx"><b className="saved-account-name">{a.name || a.email}</b><small className={`saved-account-sub${expired[a.key] ? ' warnt' : ''}`}>{expired[a.key] ? '그 계정은 다시 로그인해야 해요.' : a.email}</small></span>
              <Ico n="chev" s={16} />
            </Busy>
            <Busy className="m-savedx saved-account-remove" onClick={async () => { await room.forgetParked(a.key); await load(); }} aria-label={`${a.name || a.email} 계정을 이 폰에서 빼기`}><Ico n="x" s={16} /></Busy>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function Auth({ room, prefs, notice, deletionNotice, onDeletionCheck }) {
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
  const deletion = deletionNotice ? (
    <div className="m-authinfo" role="status"><span>{deletionNotice}{onDeletionCheck ? <> <Busy className="m-link" onClick={onDeletionCheck}>삭제 결과 확인</Busy></> : null}</span></div>
  ) : null;
  if (mode === 'login') {
    return (
      <Scr>
        <MBrand sm /><h1>ohabout에 로그인</h1><p className="lead">팀과 각자의 봇이 함께 일하는 곳이에요.</p>
        {deletion}
        <SavedAccounts room={room} setProblem={setProblem} setEmail={setEmail} />
        <Login room={room} email={email} setEmail={setEmail} problem={problem} setProblem={setProblem}
          onForgot={() => go(health?.accountRecovery ? 'recovery' : 'admin')} onPending={(who) => { setPend(who); go('pending'); }} onReset={() => go('reset')} />
        <div className="grow" /><p className="alt">처음이신가요?<button type="button" className="m-link" onClick={() => go('signup')}>{open ? '가입하기' : '가입 신청'}</button></p>
        <ServiceLinks serverUrl={room.serverUrl} />
      </Scr>
    );
  }
  if (mode === 'signup') return <Signup room={room} health={health} email={email} setEmail={setEmail} problem={problem} setProblem={setProblem} onPending={(who) => { setPend(who); go('pending'); }} onBack={() => go('login')} open={open} />;
  if (mode === 'pending') return <Pending room={room} who={pend || (email ? { email } : null)} checking={checking} setChecking={setChecking} toast={toast} toastNode={toastNode} onBack={() => go('login')} />;
  if (mode === 'admin') {
    // 메일 재설정을 쓰지 않는 서버: 따로 선 화면에서 관리자에게 부탁하라고 안내해요.
    return (
      <Scr back onBack={() => go('login')}>
        <h1>비밀번호 재설정</h1>
        <p className="m-authinfo" role="status"><Ico n="info" s={16} /><span>비밀번호는 회사 관리자가 다시 정해 줄 수 있어요. 관리자에게 재설정을 부탁해 주세요.</span></p>
        <div className="grow" /><button type="button" className="m-btn gray" onClick={() => go('login')}>로그인으로 돌아가기</button>
      </Scr>
    );
  }
  if (mode === 'reset') return <Reset room={room} email={email} health={health} problem={problem} setProblem={setProblem} onBack={() => go('login')} />;
  return <Recovery room={room} email={email} setEmail={setEmail} health={health} problem={problem} setProblem={setProblem} busy={recoveryBusy} setBusy={setRecoveryBusy} onBack={() => go('login')} />;
}

// 승인 대기 화면의 [다시 확인]: 한 번 더 로그인해 보고 결과를 'approved'(들어감) · 'pending'(아직) · 'nocreds'(정보 없음)로 돌려주고, 그 밖의 오류는 던져요.
export async function recheckApproval(room, who) {
  if (!who?.email || !who.password) return 'nocreds';
  try { await room.login(who.email, who.password); return 'approved'; } catch (err) { if (err?.code === 'pending') return 'pending'; throw err; }
}
// 승인 대기를 떠나면(다른 화면으로 가면) 다시 확인에 쓰던 비밀번호를 지웁니다.
export const keepPending = (pend, next) => (next === 'pending' ? pend : null);
export const CODE_PROBLEM = '이메일로 받은 인증번호 6자리를 입력해 주세요.';
export const signupCodeProblem = (code) => (/^\d{6}$/.test(code) ? '' : CODE_PROBLEM);
// 임시 비밀번호 단계에서 빈 칸·두 칸이 다른 것을 먼저 막는 말(없으면 '').
export function resetProblem({ email, temp, next, again }) {
  if (!String(email).trim()) return '이메일을 입력해 주세요.';
  if (!temp) return '임시 비밀번호를 입력해 주세요.';
  if (!next) return '새 비밀번호를 입력해 주세요.';
  if (next !== again) return '새 비밀번호 두 칸이 서로 달라요.';
  return '';
}

// 가입 승인 대기: 사람 줄(이름 · 이메일) → [다시 확인] → 로그인으로 돌아가기. [다시 확인]은 가입·로그인 때 넣은 정보로 한 번 더 로그인해 보고, 아직 대기 중이면 알려요.
export function Pending({ room, who, checking, setChecking, toast, toastNode, onBack }) {
  const recheck = async () => {
    if (checking) return;
    haptic('tap');
    setChecking(true);
    try {
      const result = await recheckApproval(room, who);
      if (result === 'pending') toast('아직 승인되지 않았어요', 'info');
      else if (result === 'nocreds') toast('로그인 화면에서 다시 로그인해 주세요.', 'info');
    } catch (err) {
      haptic('bad'); toast(errorText(err), 'bad');
    } finally { setChecking(false); }
  };
  const name = who?.name || String(who?.email || '').split('@')[0];
  return (
    <main className="m-center" role="status"><span className="ring acc"><Ico n="clock" s={30} /></span><b>가입 승인을 기다리고 있어요</b><p>관리자가 승인하면 이 이메일과 비밀번호로 로그인할 수 있어요.</p>
      {who?.email ? <div className="m-saved" style={{ width: '100%', marginTop: 18, textAlign: 'left' }}><button type="button" style={{ pointerEvents: 'none' }}><span className={`avatar tone${toneOf(who.email)}`}>{name[0]}</span><span className="tx"><b>{name}</b><small>{who.email}</small></span><span className="m-pill warn">승인 대기</span></button></div> : null}
      <div className="acts2">
        <button type="button" className={`m-btn gray${checking ? ' busy' : ''}`} disabled={checking} onClick={recheck}>{checking ? <><MSpin />확인하는 중</> : '다시 확인'}</button>
        <button type="button" className="m-btn text" onClick={onBack}>로그인으로 돌아가기</button>
      </div>
      {toastNode}
    </main>
  );
}

function Login({ room, email, setEmail, problem, setProblem, onForgot, onPending, onReset }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    haptic('tap');
    if (!email.trim() || !password) { setProblem('이메일과 비밀번호를 입력해 주세요.'); setBad(true); return; }
    setBusy(true);
    setProblem('');
    setBad(false);
    try {
      await room.login(email, password);
    } catch (err) {
      haptic('bad');
      if (err?.code === 'pending') onPending({ email: email.trim(), password });
      else if (err?.code === 'must_change') onReset();
      else { setProblem(errorText(err)); setBad(!['offline', 'server_busy'].includes(err?.code)); }
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="flds" data-form="login" noValidate onSubmit={submit}>
      <Fld label="이메일"><input className={`m-in${bad ? ' bad' : ''}`} type="email" autoComplete="username" inputMode="email" autoCapitalize="none" enterKeyHint="next" placeholder="name@company.com" value={email} onChange={(e) => setEmail(e.target.value)} required /></Fld>
      <Fld label="비밀번호"><input className={`m-in${bad ? ' bad' : ''}`} type="password" autoComplete="current-password" enterKeyHint="go" placeholder="비밀번호" value={password} onChange={(e) => setPassword(e.target.value)} required /></Fld>
      {problem ? <Err>{problem}</Err> : null}
      <Go busy={busy} busyText="로그인하는 중" disabled={busy}>로그인</Go>
      {busy ? <p className="m-note" style={{ textAlign: 'center', margin: '-4px 0 0' }}>로그인하는 데 몇 초 걸릴 수 있어요.</p> : null}
      <button type="button" className="m-link" style={{ alignSelf: 'center' }} onClick={onForgot}>비밀번호를 잊었나요?</button>
    </form>
  );
}

// 가입: 1) 이메일 확인 2) 인증번호 3) 계정 완성. 번호는 마지막에 가입 요청과 함께 서버가 확인합니다.
function Signup({ room, health, email, setEmail, problem, setProblem, onPending, onBack, open }) {
  const [step, setStep] = useState(1);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [code, setCode] = useState('');
  const [sending, setSending] = useState(false);
  const [busy, setBusy] = useState(false);
  const needCode = health?.signupCode !== false;
  const min = Number(health?.passwordMin) || 6;
  const send = async (next) => {
    if (!email) return;
    setProblem('');
    setSending(true);
    try {
      await room.signupCode(email);
      haptic('ok');
      setCode('');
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
    if (!name.trim() || !password) { haptic('bad'); setProblem(name.trim() ? '비밀번호를 입력해 주세요.' : '이름을 입력해 주세요.'); return; }
    if (password !== again) { haptic('bad'); setProblem('비밀번호 두 칸이 서로 달라요.'); return; }
    setBusy(true);
    setProblem('');
    try {
      const { user } = await room.signup({ email, name, password, ...(needCode ? { code } : {}) });
      if (user?.status === 'active') await room.login(email, password);
      else onPending({ email, name: name.trim(), password });
    } catch (err) {
      haptic('bad');
      if (err?.code === 'bad_code') { setStep(2); setCode(''); }
      setProblem(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const total = 2;
  if (step === 1) return (
    <Scr back onBack={onBack}>
      <Step k={1} n={total} t="가입 2단계 중 1단계" /><h1>이메일 확인</h1><p className="lead">회사 이메일로 가입해요. 입력한 주소로 인증번호를 보내요.</p>
      <form className="flds" noValidate onSubmit={mail}>
        <Fld label="이메일"><input className="m-in" type="email" autoComplete="email" inputMode="email" autoCapitalize="none" placeholder="name@company.com" value={email} onChange={(e) => setEmail(e.target.value)} required /></Fld>
        {problem ? <Err>{problem}</Err> : null}
        <Go busy={sending} busyText="요청하는 중" disabled={!email || sending}>{needCode ? '인증번호 받기' : '다음'}</Go>
      </form>
      <div className="grow" /><p className="alt">이미 계정이 있나요?<button type="button" className="m-link" onClick={onBack}>로그인</button></p>
    </Scr>
  );
  if (step === 2) return (
    <Scr back onBack={() => { setStep(1); setProblem(''); }}>
      <Step k={1} n={total} t="가입 2단계 중 1단계" /><h1>인증번호</h1><p className="lead">이메일로 보낸 6자리 번호를 10분 안에 입력해 주세요. <b style={{ color: 'var(--ink)', fontWeight: 600 }}>{email}</b></p>
      <Code n={6} value={code} onChange={(v) => { setCode(v); setProblem(''); }} label="이메일로 받은 인증번호 6자리" />
      {problem ? <p className="m-err" role="alert" style={{ marginTop: 10 }}><Ico n="info" s={16} />{problem}</p> : <p className="m-note" style={{ margin: '10px 0 18px' }}>이메일이 오지 않으면 스팸함을 확인하거나 번호를 다시 받아 보세요.</p>}
      <button type="button" className="m-btn" style={problem ? { marginTop: 14 } : undefined} onClick={codeNext}>다음</button>
      <div style={{ display: 'flex', justifyContent: 'center', gap: 18, marginTop: 6 }}>
        <Busy className="m-link" onClick={() => send(2)} onError={(e) => setProblem(errorText(e))}>인증번호 다시 보내기</Busy>
        <button type="button" className="m-link" onClick={() => { setStep(1); setProblem(''); }}>이메일 바꾸기</button>
      </div>
    </Scr>
  );
  return (
    <Scr back onBack={() => { setStep(needCode ? 2 : 1); setProblem(''); }}>
      <Step k={2} n={total} t="가입 2단계 중 2단계" /><h1>계정 완성</h1><p className="lead">이메일을 확인했어요. 이름과 비밀번호를 정하면 끝나요.</p>
      <form className="flds" noValidate onSubmit={submit}>
        <Fld label="이메일"><input className="m-in" value={email} disabled readOnly style={{ color: 'var(--sub)' }} /></Fld>
        <Fld label="이름"><input className="m-in" autoComplete="name" placeholder="이름" value={name} onChange={(e) => setName(e.target.value)} required /></Fld>
        <Fld label="비밀번호"><input className={`m-in${problem ? ' bad' : ''}`} type="password" autoComplete="new-password" minLength={min} placeholder={`${min}자 이상`} value={password} onChange={(e) => setPassword(e.target.value)} required /></Fld>
        <Fld label="비밀번호 확인"><input className={`m-in${problem ? ' bad' : ''}`} type="password" autoComplete="new-password" placeholder="한 번 더 입력" value={again} onChange={(e) => setAgain(e.target.value)} required /></Fld>
        {problem ? <Err>{problem}</Err> : null}
        <Go busy={busy} busyText="가입하는 중" disabled={busy}>{health?.signupApproval === false ? '가입하기' : '가입 신청하기'}</Go>
      </form>
    </Scr>
  );
}

export function Reset({ room, email: initial, health, problem, setProblem, onBack }) {
  const [email, setEmail] = useState(initial);
  const knownEmail = !!initial.trim(); // 앞 단계(로그인)에서 이메일을 알면 칸을 빼요. 모르는 길로 들어왔을 때만 묻습니다.
  const [temp, setTemp] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const min = Number(health?.passwordMin) || 6;
  const submit = async (e) => {
    e.preventDefault();
    const bad = resetProblem({ email, temp, next, again });
    if (bad) { setProblem(bad); return; }
    setBusy(true);
    setProblem('');
    try { await room.finishReset(email, temp, next); }
    catch (err) { setProblem(errorText(err)); }
    finally { setBusy(false); }
  };
  return (
    <Scr back onBack={onBack}>
      <h1>새 비밀번호 정하기</h1><p className="lead">관리자가 비밀번호를 재설정했어요. 받은 임시 비밀번호로 확인하고 새 비밀번호를 정해 주세요. 이전 메시지는 다른 구성원이 Mac에서 승인하면 다시 보여요.</p>
      <form className="flds" noValidate onSubmit={submit}>
        {knownEmail ? null : <Fld label="이메일"><input className="m-in" type="email" autoCapitalize="none" value={email} onChange={(e) => setEmail(e.target.value)} /></Fld>}
        <Fld label="임시 비밀번호"><input className="m-in" type="password" autoComplete="current-password" value={temp} onChange={(e) => setTemp(e.target.value)} /></Fld>
        <Fld label="새 비밀번호"><input className="m-in" type="password" autoComplete="new-password" placeholder={`${min}자 이상`} value={next} onChange={(e) => setNext(e.target.value)} /></Fld>
        <Fld label="새 비밀번호 확인"><input className={`m-in${problem ? ' bad' : ''}`} type="password" autoComplete="new-password" placeholder="한 번 더 입력" value={again} onChange={(e) => setAgain(e.target.value)} /></Fld>
        {problem ? <Err>{problem}</Err> : null}
        <Go busy={busy} busyText="처리하는 중" disabled={busy}>새 비밀번호로 로그인</Go>
      </form>
    </Scr>
  );
}

// 비밀번호 재설정: 1) 가입한 이메일 2) 8자리 인증번호 3) 새 비밀번호(번호는 마지막에 서버가 확인)
function Recovery({ room, email, setEmail, health, problem, setProblem, busy, setBusy, onBack }) {
  const [step, setStep] = useState(1);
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
    if (!resendAt) return undefined;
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
      setStep(2);
    } catch (error) { setProblem(errorText(error)); }
    finally { setBusy(false); }
  };
  const submit = async (event) => {
    event.preventDefault();
    if (busy || device.state === 'waiting') return;
    if (!device.pending && (!next || !again)) { setProblem('새 비밀번호를 입력해 주세요.'); return; }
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
    } catch (error) { if (error?.code === 'bad_code') { setStep(2); setCode(''); } setProblem(errorText(error)); }
    finally { setBusy(false); }
  };
  const restart = () => { setStep(1); setSentTo(''); setCode(''); setNext(''); setAgain(''); setResendAt(0); setProblem(''); };
  if (step === 1) return (
    <Scr back onBack={onBack} backDisabled={busy}>
      <h1>비밀번호 재설정</h1><p className="lead">가입한 이메일로 인증번호를 보내 드려요.</p>
      <form className="flds" noValidate onSubmit={request} aria-busy={busy}>
        <Fld label="가입한 이메일"><input className="m-in" type="email" autoComplete="username" inputMode="email" autoCapitalize="none" placeholder="name@company.com" value={email} onChange={(e) => setEmail(e.target.value)} disabled={busy} required /></Fld>
        {problem ? <Err>{problem}</Err> : null}
        <Go busy={busy} busyText="요청하는 중" disabled={busy || !email.trim()}>번호 받기</Go>
      </form>
      <p className="m-note" style={{ marginTop: 18 }}>{trustedDeviceRecovery ? '이메일에 접근할 수 있어야 재설정할 수 있어요. 기기를 바꿨다면 새 기기 로그인을 이용해 주세요.' : '이메일에 접근할 수 있어야 재설정할 수 있어요.'}</p>
    </Scr>
  );
  if (step === 2) return (
    <Scr back onBack={restart}>
      <h1>인증번호</h1><p className="lead">이 주소로 계정을 찾을 수 있으면 8자리 번호를 보내요. 번호는 10분 동안 사용할 수 있어요. <b style={{ color: 'var(--ink)', fontWeight: 600 }}>{sentTo}</b></p>
      <Code n={8} value={code} onChange={(v) => { setCode(v); setProblem(''); }} label="이메일로 받은 인증번호 8자리" />
      {problem ? <p className="m-err" role="alert" style={{ marginTop: 10 }}><Ico n="info" s={16} />{problem}</p> : <p className="m-note" style={{ margin: '10px 0 18px' }}>이메일이 오지 않으면 스팸함을 확인하거나 번호를 다시 받아 보세요.</p>}
      <button type="button" className="m-btn" disabled={code.length < 8} onClick={() => { setProblem(''); setStep(3); }}>다음</button>
      <div style={{ display: 'flex', justifyContent: 'center', gap: 18, marginTop: 6 }}>
        <button type="button" className="m-link" disabled={busy || !!resendAt} onClick={() => request()}>번호 다시 받기</button>
        <button type="button" className="m-link" onClick={restart}>이메일 바꾸기</button>
      </div>
    </Scr>
  );
  return (
    <Scr back onBack={() => { setStep(2); setProblem(''); }}>
      <h1>새 비밀번호 정하기</h1><p className="lead">새 비밀번호를 정하면 다른 기기는 다시 로그인해야 해요.</p>
      <form className="flds" noValidate onSubmit={submit} aria-busy={busy}>
        <Fld label="새 비밀번호"><input className={`m-in${problem ? ' bad' : ''}`} type="password" autoComplete="new-password" minLength={min} placeholder={`${min}자 이상`} value={next} onChange={(e) => setNext(e.target.value)} disabled={fieldsLocked} required /></Fld>
        <Fld label="새 비밀번호 확인"><input className={`m-in${problem ? ' bad' : ''}`} type="password" autoComplete="new-password" placeholder="한 번 더 입력" value={again} onChange={(e) => setAgain(e.target.value)} disabled={fieldsLocked} required /></Fld>
        {device.notice && <p className="m-note" role="status">{device.notice}</p>}
        {accountOnly && <p className="m-note">로그인된 기기 없이 재설정하면 다른 기기에서 모두 로그아웃되고, 이전 메시지는 볼 수 없을 수 있어요.</p>}
        {problem ? <Err>{problem}</Err> : null}
        <Go busy={busy} busyText="처리하는 중" disabled={busy || device.state === 'waiting'}>
          {device.state === 'approved' || accountOnly || !trustedDeviceRecovery ? '새 비밀번호로 로그인' : '로그인된 기기로 확인 요청'}
        </Go>
        {device.pending ? <button type="button" className="m-link" style={{ alignSelf: 'center' }} disabled={busy} onClick={() => { device.clear(); setProblem(''); }}>새 기기 로그인 요청 취소</button>
          : trustedDeviceRecovery && <button type="button" className="m-link" style={{ alignSelf: 'center' }} disabled={busy} onClick={() => setAccountOnly(!accountOnly)}>{accountOnly ? '로그인된 기기로 확인' : '로그인된 기기가 없어요'}</button>}
      </form>
      <button type="button" className="m-link" style={{ alignSelf: 'center', marginTop: 8 }} disabled={busy || device.pending} onClick={() => { setStep(2); setProblem(''); }}>이메일 확인으로 돌아가기</button>
    </Scr>
  );
}

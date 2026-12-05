import React, { useEffect, useRef, useState } from 'react';
import { BusyButton, Dot, Field, Icon } from '../ui.jsx';
import { plainHttp } from '../../electron/serverAddress.mjs';
import { PASSWORD_MIN, passwordMinOf } from '../../electron/passwordRule.mjs';
import { whenText } from '../lib/format.js';
import { useDeviceRecovery } from '../lib/useDeviceRecovery.js';
import { sentenceLines } from '../lib/lines.js';
import { SIGNUP_CODE_RESEND_SEC, signupCodeError, waitingText } from '../lib/org.js';
import ServiceLinks from './ServiceLinks.jsx';
// 로그인 전 화면들의 머리: 로고·제목·한 줄 설명을 가운데에 같은 자리로 둡니다(로그인·가입·대기·비밀번호 화면을 오가도 제목이 움직이지 않게).
function AuthHead({ title, sub }) {
  return (
    <div className="auth-head">
      <span className="ohabout-mark auth-mark" aria-hidden="true" />
      <h1>{title}</h1>
      {sub && <p>{sentenceLines(sub)}</p>}
    </div>
  );
}

// 이메일로 비밀번호를 되찾는 기능을 쓰지 않는 서버에서 '비밀번호를 잊었나요?'를 누르면: 누구에게 부탁하면 되는지 안내 상자로 알려 줍니다.
function ForgotNote({ onClose }) {
  return (
    <div className="callout auth-forgot" role="status">
      <Icon.Info size={15} />
      <span>{sentenceLines('비밀번호는 회사 관리자가 다시 정해 줄 수 있어요. 관리자에게 재설정을 부탁해 주세요.')}</span>
      <button type="button" className="icon-btn" aria-label="안내 닫기" onClick={onClose}><Icon.Close size={13} /></button>
    </div>
  );
}

// 로그인과 가입 신청
// 이 Mac 에 로그인해 둔 다른 계정(계정 전환으로 세워 둔 것): 누르면 비밀번호 없이 그 계정으로, × 로 이 Mac 에서 뺍니다.
function SavedAccounts({ onSwitch }) {
  const [list, setList] = useState([]);
  const load = () => window.room.accounts?.().then((r) => setList(Array.isArray(r) ? r.filter((a) => !a.current) : [])).catch(() => {});
  useEffect(() => { load(); }, []);
  if (!list.length || !onSwitch) return null;
  return (
    <div className="saved-accounts no-drag">
      <div className="mini-label">이 Mac에 로그인한 계정</div>
      <ul>
        {list.map((a) => (
          <li key={a.id} className="saved-account">
            <BusyButton className="saved-account-pick" onClick={() => onSwitch(a.id)} aria-label={`${a.name || a.email}(으)로 전환`}>
              <span className="saved-account-name">{a.name || a.email}</span>
              <span className="saved-account-sub">{a.email}</span>
            </BusyButton>
            <BusyButton className="saved-account-remove" aria-label={`${a.name || a.email} 계정을 이 Mac에서 빼기`} title="이 Mac에서 빼기" onClick={async () => { await window.room.removeAccount(a.id).catch(() => {}); await load(); }}><Icon.Close size={14} /></BusyButton>
          </li>
        ))}
      </ul>
    </div>
  );
}

function PasswordRecovery({ serverUrl, initialEmail, pwMin, trustedDeviceRecovery, onBack, onLoggedIn }) {
  const [email, setEmail] = useState(initialEmail);
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [resendAfter, setResendAfter] = useState(0);
  const [pending, setPending] = useState('');
  const [problem, setProblem] = useState('');
  const [accountOnly, setAccountOnly] = useState(false);
  const device = useDeviceRecovery({
    start: data => window.room.deviceRecoveryStart(serverUrl, data),
    status: () => window.room.deviceRecoveryStatus(),
    cancel: () => window.room.deviceRecoveryCancel(),
  });
  const fieldsLocked = !!pending || device.pending;
  useEffect(() => {
    if (!resendAfter) return;
    const timer = setTimeout(() => setResendAfter(0), Math.max(0, resendAfter - Date.now()));
    return () => clearTimeout(timer);
  }, [resendAfter]);

  async function request(event) {
    event?.preventDefault();
    if (pending || resendAfter) return;
    const address = (sentTo || email).trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) { setProblem('가입한 이메일을 확인해 주세요.'); return; }
    setProblem('');
    setPending('send');
    try {
      await window.room.recoveryStart(serverUrl, address);
      setSentTo(address);
      setCode('');
      setResendAfter(Date.now() + SIGNUP_CODE_RESEND_SEC * 1000);
    } catch (error) { setProblem(error.message); }
    finally { setPending(''); }
  }

  async function finish(event) {
    event.preventDefault();
    if (pending || device.state === 'waiting') return;
    if (password !== repeat && !device.pending) { setProblem('새 비밀번호 두 칸이 서로 달라요.'); return; }
    setProblem('');
    setPending('finish');
    try {
      if (device.state === 'approved') {
        const user = await window.room.deviceRecoveryFinish();
        device.completed();
        onLoggedIn(user);
      } else if (trustedDeviceRecovery && !accountOnly) {
        await device.request({ email: sentTo, code, newPassword: password });
      } else onLoggedIn(await window.room.recoveryFinish(serverUrl, sentTo, code, password));
    } catch (error) { setProblem(error.message); }
    finally { setPending(''); }
  }

  function changeEmail() {
    setSentTo('');
    setCode('');
    setPassword('');
    setRepeat('');
    setProblem('');
    setResendAfter(0);
  }

  return (
    <>
      <AuthHead title="비밀번호 재설정" sub={!sentTo ? '가입한 이메일로 인증번호를 보내 드려요.' : ''} />
      {!sentTo ? (
        <form noValidate onSubmit={request}>
          <Field label="가입한 이메일" htmlFor="recovery-email">
            <input id="recovery-email" className="input" type="email" autoComplete="username" autoFocus
              value={email} onChange={(event) => { setEmail(event.target.value); setProblem(''); }} disabled={!!pending} required />
          </Field>
          {problem && <div className="error-text" role="alert">{sentenceLines(problem)}</div>}
          <BusyButton type="submit" className="btn primary lg" busy={pending === 'send'} busyText="보내는 중" disabled={!!pending || !email.trim()}>인증번호 받기</BusyButton>
        </form>
      ) : (
        <form noValidate onSubmit={finish}>
          <div className="readonly mono" aria-label="인증번호를 받을 이메일">{sentTo}</div>
          <Field label="인증번호" htmlFor="recovery-code">
            <input id="recovery-code" className="input mono" inputMode="numeric" autoComplete="one-time-code" maxLength={8} autoFocus
              value={code} onChange={(event) => { setCode(event.target.value.replace(/\D/g, '')); setProblem(''); }}
              aria-describedby="recovery-code-help" disabled={fieldsLocked} required />
            <span id="recovery-code-help" className="hint">이 주소로 계정을 찾을 수 있으면 8자리 번호를 보내요. 번호는 10분 동안 사용할 수 있어요.</span>
          </Field>
          <div className="recovery-actions">
            <BusyButton className="btn sm" busy={pending === 'send'} busyText="보내는 중" disabled={fieldsLocked || !!resendAfter}
              onClick={() => request()}>번호 다시 받기</BusyButton>
            <button type="button" className="link" disabled={fieldsLocked} onClick={changeEmail}>이메일 바꾸기</button>
          </div>
          <Field label="새 비밀번호" htmlFor="recovery-password">
            <input id="recovery-password" className="input" type="password" autoComplete="new-password" minLength={pwMin}
              placeholder={`${pwMin}자 이상`} value={password} onChange={(event) => { setPassword(event.target.value); setProblem(''); }} disabled={fieldsLocked} required />
          </Field>
          <Field label="새 비밀번호 확인" htmlFor="recovery-repeat">
            <input id="recovery-repeat" className="input" type="password" autoComplete="new-password" minLength={pwMin}
              value={repeat} onChange={(event) => { setRepeat(event.target.value); setProblem(''); }} disabled={fieldsLocked} required />
          </Field>
          {device.notice && <div className="callout" role="status">{device.notice}</div>}
          {accountOnly && <div className="callout" role="note">로그인된 기기 없이 재설정하면 다른 기기에서 모두 로그아웃되고, 이전 메시지는 볼 수 없을 수 있어요.</div>}
          {problem && <div className="error-text" role="alert">{sentenceLines(problem)}</div>}
          <BusyButton type="submit" className="btn primary lg" busy={pending === 'finish'} busyText="처리하는 중"
            disabled={!!pending || device.state === 'waiting' || (!device.pending && (code.length !== 8 || password.length < pwMin || !repeat))}>
            {device.state === 'approved' || accountOnly || !trustedDeviceRecovery ? '새 비밀번호로 로그인' : '로그인된 기기로 확인 요청'}
          </BusyButton>
          {device.pending ? <button type="button" className="link" disabled={!!pending} onClick={() => { device.clear(); setProblem(''); }}>새 기기 로그인 요청 취소</button>
            : trustedDeviceRecovery && <button type="button" className="link" disabled={!!pending} onClick={() => setAccountOnly(!accountOnly)}>
              {accountOnly ? '로그인된 기기로 확인' : '로그인된 기기가 없어요'}
            </button>}
        </form>
      )}
      <div className="auth-foot"><button type="button" className="link" disabled={!!pending} onClick={onBack}>로그인 화면으로</button></div>
    </>
  );
}

export default function Auth({ serverUrl, lastEmail, notice, oldData, onLoggedIn, onSwitchAccount, onDeletionCheck }) {
  const [adoptError, setAdoptError] = useState('');
  const [mode, setMode] = useState('login'); // login | signup | waiting(승인 대기) | reset(임시 비밀번호로 들어와 새 비밀번호 정하기)
  const [newPw, setNewPw] = useState('');
  const [newPw2, setNewPw2] = useState('');
  const [resetInfo, setResetInfo] = useState(null); // 누가 언제 재설정했는지 { resetBy, resetAt, expiresAt } (임시 비밀번호가 맞을 때만 서버가 알려 줌)
  // 가입할 때 관리자 승인이 필요한지(방 서버 설정). 아직 모르면 승인이 필요한 것으로 안내합니다.
  const [approval, setApproval] = useState(true);
  // 새로 정하는 비밀번호의 최소 길이(방 서버가 알려 줌. 인터넷에 열린 서버는 더 김). 메인 프로세스도 같은 값으로 한 번 더 확인합니다.
  const [pwMin, setPwMin] = useState(PASSWORD_MIN);
  // 가입할 때 메일 인증번호가 필요한지(서버의 signupCode). 필요하면 "인증번호 받기"로 메일에 번호를 받아 가입 요청에 함께 보냅니다.
  const [needCode, setNeedCode] = useState(false);
  const [canRecover, setCanRecover] = useState(false);
  const [trustedDeviceRecovery, setTrustedDeviceRecovery] = useState(false);
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(null); // 번호를 보낸 메일과 유효 시간 { email, minutes }
  const [resendAt, setResendAt] = useState(0); // 다시 받을 수 있는 시각(ms)
  const [now, setNow] = useState(() => Date.now());
  const [sending, setSending] = useState(false);
  const [waitInfo, setWaitInfo] = useState(null); // 승인 대기 안내 { approvalBy, orgAdminCandidate }
  useEffect(() => {
    let alive = true;
    window.room.serverInfo().then((info) => { if (alive) { setApproval(info.signupApproval !== false); setPwMin(passwordMinOf(info)); setNeedCode(info.signupCode === true); setCanRecover(info.accountRecovery === true); setTrustedDeviceRecovery(info.trustedDeviceRecovery === true); } }).catch(() => {});
    return () => { alive = false; };
  }, [serverUrl, mode]);
  const [form, setForm] = useState({ email: lastEmail || '', name: '', title: '', password: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null); // { message, code }
  const [showPw, setShowPw] = useState(false);
  const [forgot, setForgot] = useState(false);
  const signup = mode === 'signup';
  const waiting = mode === 'waiting';
  const resetting = mode === 'reset';
  const recovering = mode === 'recovery';
  const set = (k) => (e) => { setForm((f) => ({ ...f, [k]: e.target.value })); setError(null); };
  const creds = useRef(form);
  creds.current = form;
  // 서버 주소가 바뀌면: 쓰던 이메일·이름·직함과 로그인/가입 화면은 그대로 두고, 이전 서버에만 맞던 것만 비웁니다.
  //   · 비밀번호: 이전 서버에 보내려고 쓴 값이 확인 없이 새 서버로 가지 않게 지웁니다(다시 입력).
  //   · 승인 대기(이전 서버에 로그인을 되풀이함)·새 비밀번호 정하기·오류·안내. 가입 승인 여부는 위의 효과가 새 서버에서 다시 읽습니다.
  const shownServer = useRef(serverUrl);
  useEffect(() => {
    if (shownServer.current === serverUrl) return;
    shownServer.current = serverUrl;
    setForm((f) => ({ ...f, password: '' }));
    setShowPw(false);
    setMode((m) => (m === 'signup' ? 'signup' : 'login'));
    setError(null);
    setResetInfo(null);
    setApproval(true); // 새 서버의 설정을 읽기 전까지는(읽지 못해도) 이전 서버 값이 아니라 승인이 필요한 것으로 안내합니다.
    setPwMin(PASSWORD_MIN);
    setNeedCode(false);
    setCanRecover(false);
    setCode('');
    setCodeSent(null);
    setResendAt(0);
    setNewPw('');
    setNewPw2('');
    setForgot(false);
  }, [serverUrl]);

  // 다시 받기까지 남은 초: 기다리는 동안만 1초마다 다시 셉니다.
  const wait = Math.max(0, Math.ceil((resendAt - now) / 1000));
  useEffect(() => {
    if (resendAt <= Date.now()) return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [resendAt]);
  // 번호를 받은 뒤 메일을 바꾸면 그 번호는 쓸 수 없으므로 비웁니다(새 메일로 다시 받기).
  useEffect(() => {
    if (codeSent && codeSent.email !== form.email.trim().toLowerCase()) { setCodeSent(null); setCode(''); setResendAt(0); }
  }, [form.email]); // eslint-disable-line react-hooks/exhaustive-deps
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim());
  async function sendCode() {
    if (sending || wait > 0) return;
    if (!emailOk) return setError({ message: '인증번호를 받을 이메일을 먼저 입력해 주세요.' });
    setError(null);
    setSending(true);
    try {
      const r = await window.room.signupCode(form.email.trim());
      const email = form.email.trim().toLowerCase();
      setCodeSent({ email, minutes: Math.max(1, Math.round((Number(r?.expiresInSec) || 600) / 60)) });
      setResendAt(Date.now() + SIGNUP_CODE_RESEND_SEC * 1000);
      setNow(Date.now());
    } catch (err) {
      if (err.code === 'too_many_codes') { setResendAt(Date.now() + SIGNUP_CODE_RESEND_SEC * 1000); setNow(Date.now()); }
      setError({ message: signupCodeError(err), code: err.code });
    } finally {
      setSending(false);
    }
  }

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    // 브라우저의 기본 말풍선 대신 우리 문구로 알려 줍니다.
    if (!form.email?.trim() || !form.password) return setError({ message: '이메일과 비밀번호를 입력해 주세요.' });
    if (signup && !form.name?.trim()) return setError({ message: '이름을 입력해 주세요.' });
    if (signup && form.password.length < pwMin) return setError({ message: `비밀번호는 ${pwMin}자 이상이어야 해요.` });
    if (signup && needCode && !/^\d{6}$/.test(code.trim())) return setError({ message: codeSent ? '이메일로 받은 인증번호 6자리를 입력해 주세요.' : '‘인증번호 받기’를 눌러 이메일로 받은 번호를 입력해 주세요.' });
    setError(null);
    setBusy(true);
    let signedUp = false;
    try {
      if (signup) {
        const r = await window.room.signup(form.email, form.name, form.password, form.title, needCode ? code.trim() : undefined);
        signedUp = true;
        if (r.user.status !== 'active') {
          setWaitInfo({ approvalBy: r.user.approvalBy ?? r.approvalBy, orgAdminCandidate: (r.user.orgAdminCandidate ?? r.orgAdminCandidate) === true });
          return setMode('waiting');
        }
      }
      onLoggedIn(await window.room.login(form.email, form.password));
    } catch (err) {
      // 승인 전에 로그인하면 오류로 두지 않고, 승인을 기다리는 화면으로 바꿉니다.
      if (err.code === 'pending') { if (err.detail?.approvalBy) setWaitInfo({ approvalBy: err.detail.approvalBy, orgAdminCandidate: err.detail.orgAdminCandidate === true }); setMode('waiting'); }
      // 인증번호가 틀렸거나 너무 자주 받음: 남은 횟수·기다릴 안내를 보여 줍니다.
      else if (!signedUp && ['bad_code', 'too_many_codes'].includes(err.code)) setError({ message: signupCodeError(err), code: err.code });
      // 관리자가 재설정한 임시 비밀번호로 들어왔으면 새 비밀번호를 정하는 화면으로 바꿉니다.
      else if (err.code === 'must_change') { setNewPw(''); setNewPw2(''); setResetInfo(err.detail || null); setMode('reset'); }
      // 가입은 됐는데 이어서 한 로그인만 실패했으면 로그인 화면으로 바꿉니다(가입 화면에서 다시 누르면 "이미 가입한 이메일"이 뜨므로).
      else if (signedUp) { setMode('login'); setError({ message: '가입은 됐어요. 로그인해 주세요.', code: err.code }); }
      else setError({ message: err.message, code: err.code });
    } finally {
      setBusy(false);
    }
  }

  // 새 비밀번호 정하기: 임시 비밀번호(방금 로그인에 쓴 것)를 확인하고, 되면 바로 들어갑니다.
  async function finishReset(e) {
    e.preventDefault();
    if (busy) return;
    if (newPw.length < pwMin) return setError({ message: `비밀번호는 ${pwMin}자 이상이어야 해요.` });
    if (newPw !== newPw2) return setError({ message: '두 비밀번호가 서로 달라요.' });
    setError(null);
    setBusy(true);
    try {
      onLoggedIn(await window.room.resetFinish(form.email, form.password, newPw));
    } catch (err) {
      setError({ message: err.message, code: err.code });
    } finally {
      setBusy(false);
    }
  }

  // 승인 대기: 5초마다 다시 확인해서, 승인되면 바로 들어갑니다.
  useEffect(() => {
    if (!waiting) return undefined;
    const t = setInterval(async () => {
      try {
        onLoggedIn(await window.room.login(creds.current.email, creds.current.password));
      } catch (err) {
        if (['pending', 'offline', 'server_busy'].includes(err.code)) return; // 잠깐 끊긴 것은 기다립니다.
        setMode('login');
        setError({ message: err.code === 'disabled' ? '관리자가 가입 신청을 받지 않았어요. 관리자에게 문의해 주세요.' : err.message, code: err.code });
      }
    }, 5000);
    return () => clearInterval(t);
  }, [waiting]);

  function switchMode(next) {
    setMode(next);
    setError(null);
  }

  function openRecovery() {
    if (!canRecover) { setForgot(true); return; }
    setForm((state) => ({ ...state, password: '' }));
    setShowPw(false);
    switchMode('recovery');
  }


  return (
    <div className={`auth drag${recovering ? ' recovery-screen' : ''}`}>
      <div className="auth-box no-drag">
        {waiting ? (
          <>
            <AuthHead title="승인을 기다리고 있어요" sub={waitingText({ ...waitInfo, email: form.email })} />
            <div className="callout wait" role="status"><Dot tone="accent" /><span><b>{form.email}</b></span></div>
            <button className="btn lg" onClick={() => switchMode('login')}>로그인 화면으로</button>
          </>
        ) : resetting ? (
          <>
            <AuthHead title="새 비밀번호 정하기" sub="관리자가 비밀번호를 재설정했어요. 새 비밀번호를 정해 주세요." />
            <div className="callout" role="note">
              {sentenceLines(`내가 부탁한 재설정이 아니면 다른 관리자에게 알려 주세요.${resetInfo?.expiresAt ? ` 임시 비밀번호는 ${whenText(resetInfo.expiresAt)}까지 사용할 수 있어요.` : ''}`)}
            </div>
            <form noValidate onSubmit={finishReset}>
              <Field label="회사 이메일"><div className="readonly mono">{form.email}</div></Field>
              <Field label="새 비밀번호" htmlFor="new-pw">
                <input id="new-pw" className="input" type="password" autoFocus value={newPw} minLength={pwMin} placeholder={`${pwMin}자 이상`} onChange={(e) => { setNewPw(e.target.value); setError(null); }} required />
              </Field>
              <Field label="새 비밀번호 한 번 더" htmlFor="new-pw2">
                <input id="new-pw2" className="input" type="password" value={newPw2} minLength={pwMin} onChange={(e) => { setNewPw2(e.target.value); setError(null); }} required />
              </Field>
              {error && <div className="error-text" role="alert">{sentenceLines(error.message)}</div>}
              <BusyButton className="btn primary lg" type="submit" busy={busy} busyText="바꾸는 중" disabled={newPw.length < 6 || !newPw2}>비밀번호 바꾸고 로그인</BusyButton>
            </form>
            <div className="auth-foot"><button type="button" className="link" onClick={() => switchMode('login')}>로그인 화면으로</button></div>
          </>
        ) : recovering ? (
          <PasswordRecovery serverUrl={serverUrl} initialEmail={form.email} pwMin={pwMin} trustedDeviceRecovery={trustedDeviceRecovery}
            onBack={() => switchMode('login')} onLoggedIn={onLoggedIn} />
        ) : (
          <>
            <AuthHead title={signup ? (approval ? '가입 신청' : '가입하기') : 'ohabout에 로그인'}
              sub={signup ? (approval ? '회사 관리자가 승인하면 바로 사용할 수 있어요.' : '회사 이메일로 가입해요.') : '팀과 각자의 봇이 함께 일하는 곳이에요.'} />
            {!signup && notice && <div className="callout" role="status">{sentenceLines(notice)}</div>}
            {!signup && onDeletionCheck && <BusyButton className="btn wide" onClick={onDeletionCheck}>삭제 결과 확인</BusyButton>}
            <form noValidate onSubmit={submit}>
              {signup && (
                <div className="field-row">
                  <Field label="이름" htmlFor="name">
                    <input id="name" className="input" autoComplete="name" autoFocus value={form.name} onChange={set('name')} maxLength={30} required />
                  </Field>
                  <Field label="직함" htmlFor="title" optional>
                    <input id="title" className="input" value={form.title} onChange={set('title')} placeholder="예: 서비스 기획" maxLength={30} />
                  </Field>
                </div>
              )}
              <Field label="회사 이메일" htmlFor="email">
                <input id="email" className="input" type="email" autoComplete="email" autoFocus={!signup && !form.email} value={form.email} onChange={set('email')} placeholder="name@company.com" required />
              </Field>
              <Field label="비밀번호" htmlFor="password"
                aside={!signup && <button type="button" className="link auth-forgot-link" disabled={busy} onClick={openRecovery}>비밀번호를 잊었나요?</button>}>
                <div className="pw-field">
                  <input id="password" className="input" type={showPw ? 'text' : 'password'} autoComplete={signup ? 'new-password' : 'current-password'} autoFocus={!signup && !!form.email} value={form.password} onChange={set('password')} minLength={signup ? pwMin : undefined} placeholder={signup ? `${pwMin}자 이상` : undefined} required />
                  <button type="button" className="pw-toggle" onClick={() => setShowPw(!showPw)} aria-pressed={showPw}>{showPw ? '숨기기' : '보기'}</button>
                </div>
              </Field>
              {signup && needCode && (
                <Field label="이메일 인증번호" htmlFor="signup-code">
                  <div className="code-field">
                    <input id="signup-code" className="input mono" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} placeholder="6자리" onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setError(null); }} />
                    <BusyButton type="button" className="btn" busy={sending} busyText="보내는 중" disabled={wait > 0} onClick={sendCode}>{wait > 0 ? `다시 받기 ${wait}초` : codeSent ? '다시 받기' : '인증번호 받기'}</BusyButton>
                  </div>
                  {codeSent && <span className="hint" role="status">{`${codeSent.email}로 보냈어요. ${codeSent.minutes}분 안에 입력해 주세요.`}</span>}
                </Field>
              )}
              {!signup && forgot && <ForgotNote onClose={() => setForgot(false)} />}
              {error && (
                <div className="error-text" role="alert">
                  {sentenceLines(error.message)}
                </div>
              )}
              <BusyButton className="btn primary lg" type="submit" busy={busy} busyText={signup ? '가입하는 중' : '로그인하는 중'}>
                {signup ? (approval ? '가입 신청하기' : '가입하기') : '로그인'}
              </BusyButton>
            </form>
            <div className="auth-foot">
              {signup
                ? <span>이미 계정이 있나요? <button type="button" className="link" onClick={() => switchMode('login')}>로그인</button></span>
                : <span>처음이신가요? <button type="button" className="link" onClick={() => switchMode('signup')}>{approval ? '가입 신청' : '가입하기'}</button></span>}
            </div>
            {!signup && <SavedAccounts onSwitch={onSwitchAccount} />}
          </>
        )}
      </div>
      {/* 고객 지원·정책 링크는 창 맨 아래에 작게(폼과 같은 무게로 보이지 않게) */}
      <ServiceLinks />
      {/* 새 데이터 폴더에는 로그인 정보가 없는데 예전 이름의 폴더에는 남아 있을 때: 가져올 수 있다고 알려 줍니다. */}
      {oldData && !recovering && (
        <div className="old-data-note no-drag" role="note">
          <span>예전 이름으로 쓰던 로그인과 기록이 남아 있어요.</span>
          <BusyButton className="btn sm" onClick={() => { setAdoptError(''); return window.room.adoptOldData().catch((e) => setAdoptError(e.message)); }}>예전 자료 가져오기</BusyButton>
          {adoptError && <span className="hint warn" role="alert">{sentenceLines(adoptError)}</span>}
        </div>
      )}
    </div>
  );
}

// 저장된 로그인이 있는데 방 서버에 닿지 못할 때: 로그인 화면으로 보내지 않고, 연결될 때까지 기다립니다.
export function ConnectScreen({ onRetry, onOtherAccount }) {
  return (
    <div className="auth drag">
      <div className="auth-box no-drag">
        {/* 로그인·가입 화면과 같은 머리(로고 + 제목 + 설명): 연결되면 바로 로그인 화면으로 바뀌어도 제목 자리가 같아요 */}
        <div className="auth-head">
          <span className="ohabout-mark auth-mark" aria-hidden="true" />
          <h1>서버에 연결하고 있어요</h1>
          <p className="connect-note" role="status"><i className="spin sm" aria-hidden="true" />네트워크나 VPN을 확인해 주세요.</p>
        </div>
        <BusyButton className="btn primary lg" busyText="연결하는 중" onClick={() => onRetry()}>지금 다시 시도</BusyButton>
        <div className="auth-foot connect-links">
          <BusyButton type="button" className="link" onClick={onOtherAccount}>다른 계정으로 로그인</BusyButton>
        </div>
      </div>
    </div>
  );
}


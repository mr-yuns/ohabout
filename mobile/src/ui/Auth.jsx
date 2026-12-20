// 로그인 전 화면: 로그인, 가입(가입 정보 → 인증번호, Mac 과 같은 두 단계), 승인 대기, 임시 비밀번호로 새 비밀번호 정하기, 비밀번호 재설정, 이 폰에 로그인한 계정.
import React, { useEffect, useRef, useState } from 'react';
import { Busy, CodeInput, ConfirmSheet, GlassPanel, Icon, errorText, haptic, usePull } from './parts.jsx';
import AppNotice from '@app/components/AppNotice.jsx';
import { SwipeRow } from './SwipeRow.jsx';
import { useDeviceRecovery } from '@app/lib/useDeviceRecovery.js';
import { Ico, Match, Meter, Steps, SUPPORT_PATH } from '@app/components/authParts.jsx';
import { PUBLIC_SITE_ORIGIN } from '@core/brand.mjs';
import { useT } from '@app/lib/i18n.jsx';
import { SIGNUP_CODE_RESEND_SEC, domainOf } from '@app/lib/org.js';
import { clock } from '@app/lib/format.js';
import { t as tNow } from '@core/i18n/index.mjs';
import { MBrand, MSpin } from './brand.jsx';
export { MBrand, MSpin }; // 시작 화면·처음 설정도 쓰는 작은 부품은 brand.jsx 에(이 파일은 로그인 때만 따로 받아요, MobileApp.jsx)
import ServiceLinks from '@app/components/ServiceLinks.jsx';
import './authm.css';
import { addingFrom, clearAdding } from './addAccount.js';
import { useTopBackdrop } from './topBackdrop.js';
import { enterToNext } from '@app/lib/enterNext.js';

const SWITCH_FAIL = { expired: 'nav.app.acctExpired', locked: 'mobile.auth.switchLocked', offline: 'mobile.auth.switchOffline' };
const toneOf = (key) => [...String(key)].reduce((n, c) => (n + c.charCodeAt(0)) % 6, 0);

// 로그인 전 한 화면의 틀: 흰 단색 바탕(--tray) + 맨 위 안내 띠(notice, 선택) + 위 줄(뒤로 단추·단계, 선택) + 내용
// 스크롤하면 상태 막대 자리에 탭 머리줄과 같은 판이 깔려요(useTopBackdrop). 키보드가 떠 있는 동안 화면은 키보드 위에서 끝나 끝까지 스크롤되고,
// 키보드가 내려가면 키보드를 올리기 전 스크롤 자리로 돌아가요(keyboard.js 의 data-kb-restore).
function Scr({ back, onBack, backDisabled, step, notice = null, children }) {
  const { t } = useT();
  const ref = useRef(null);
  useTopBackdrop(ref);
  return (
    <main ref={ref} className="m-auth" data-kb-restore>
      {notice}
      {back ? <div className="top"><button type="button" className="icon-btn m-backb" data-back aria-label={t('mobile.parts.back')} disabled={backDisabled} onClick={onBack}><Ico n="back" s={22} /></button>{step || null}</div> : null}
      {children}
    </main>
  );
}
const Fld = ({ label, children }) => <label className="m-fld"><span>{label}</span>{children}</label>;
const Step = ({ k, n, t }) => <div className="step"><span>{t}</span><span className="bars" aria-hidden="true">{Array.from({ length: n }, (_, i) => <i key={i} className={i < k ? 'on' : ''} />)}</span></div>;
function Err({ children, id }) {
  return <p className="m-err" role="alert" id={id}><Ico n="info" s={16} /><span className="grow">{children}</span></p>;
}
// 서버에 닿지 못한 오류는 칸 아래가 아니라 화면 맨 위 안내 띠(앱 안의 AppNotice 와 같은 모양)로 알리고, ↻ 로 같은 요청을 한 번 더 보내요.
const RETRYABLE = ['offline', 'server_busy', 'not_room_server'];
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
// 번호 칸 아래 오른쪽에 '인증번호 다시 받기 (N초)' 하나(Mac 과 같은 자리).
function Code({ n, value, onChange, label, bad, resend }) {
  const { t } = useT();
  return (
    <div className="m-fld">
      <div className="m-lblrow"><span>{t('auth.login.emailCode')}</span><small>{t('auth.login.pasteOk')}</small></div>
      <CodeInput length={n} value={value} onChange={onChange} label={label} status={bad ? 'bad' : ''} />
      {resend ? <div className="m-coderow">{resend}</div> : null}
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

/** 이 폰에 로그인해 둔 다른 계정(계정 전환으로 세워 둔 것): 줄을 누르면 비밀번호 없이 그 계정으로, 왼쪽으로 밀면 이 폰에서 빼기 */
const FORGET = [{ id: 'forget', icon: 'Trash', tone: 'neutral', label: 'mobile.auth.forget' }];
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
      <GlassPanel tier="strong" as="ul" className="m-saved">
        {list.map((a) => {
          const who = a.name || a.email;
          return (
            <SwipeRow key={a.key} id={`account:${a.key}`} className="m-savedrow saved-account" trail={FORGET} onAct={() => setForgetting(a)}
              onMenu={() => setForgetting(a)} menuLabel={t('mobile.auth.removeLabel', { name: who })}>
              <Busy className="saved-account-pick" onClick={() => pick(a)} onError={(e) => setProblem(errorText(e))} aria-label={t('auth.saved.switchTo', { name: who })}>
                <span className={`avatar tone${a.tone ?? toneOf(a.userId ?? a.key)}`}>{String(who)[0].toUpperCase()}</span>
                <span className="tx"><b className="saved-account-name">{who}</b><small className="saved-account-sub">{expired[a.key] ? t('mobile.auth.relogin') : a.email}</small></span>
              </Busy>
            </SwipeRow>
          );
        })}
      </GlassPanel>
      {/* 저장된 계정 빼기는 되돌릴 수 없어 한 번 묻고, 실패하면 화면 안내 줄에 알려요(점검 B-005). */}
      <ConfirmSheet open={!!forgetting} onClose={() => setForgetting(null)} title={forgetting ? t('mobile.auth.removeAsk', { name: forgetting.name || forgetting.email }) : ''}
        note={t('mobile.auth.removeNote')} confirm={t('auth.saved.remove')}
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
  const [problem, setProblem] = useState('');
  const [resetFrom, setResetFrom] = useState(''); // 임시 비밀번호로 로그인했으면 그 값(새 비밀번호 화면에서 다시 묻지 않음)
  const [health, setHealth] = useState(null);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [far, setFar] = useState(null); // 로그인 요청이 서버에 닿지 못함: { text, retry } → 화면 맨 위 안내 띠(↻)
  useEffect(() => {
    room.health().then(setHealth).catch(() => setHealth(null));
  }, [room]);
  const [pend, setPend] = useState(null); // 승인 대기 화면이 보여 줄 사람과 다시 확인에 쓸 로그인 정보 { email, name, password }
  const go = (next) => { haptic('select'); setProblem(''); setFar(null); setPend((prior) => keepPending(prior, next)); if (next !== 'reset') setResetFrom(''); setMode(next); }; // 승인 대기를 떠나면 다시 확인에 쓰던 비밀번호를 메모리에서 지워요
  const open = health?.signupApproval === false; // 승인 없이 바로 가입하는 서버
  const addingBack = useAddingBack(room);
  const deletion = deletionNotice ? (
    <GlassPanel tier="strong" className="m-authinfo" role="status"><span>{deletionNotice}</span>{onDeletionCheck ? <Busy className="m-link" onClick={onDeletionCheck}>{t('account.deletion.checkResult')}</Busy> : null}</GlassPanel>
  ) : null;
  if (mode === 'login') {
    return (
      <Scr notice={far ? <AppNotice notice={{ kind: 'conn', tone: 'warn', text: far.text }} onRefresh={far.retry} icon={<Icon.Refresh size={18} />} /> : null}>
        <div className="head"><MBrand word />{addingBack ? <Busy className="m-link" onClick={async () => { const r = await room.switchTo(addingBack); clearAdding(); if (r.status !== 'ok') setProblem(t(SWITCH_FAIL[r.status] || SWITCH_FAIL.expired)); }} onError={(e) => setProblem(errorText(e))}>{t('mobile.auth.cancelAdd')}</Busy> : null}</div>
        {/* 다른 계정을 더하는 중이면 제목도 그 일로(점검 PX-046) */}
        <h1>{addingBack ? t('nav.rail.addAccount') : t('auth.login.loginTitle')}</h1><p className="lead">{addingBack ? t('mobile.me.addAccountSub') : t('auth.login.loginSub')}</p>
        {deletion}
        {/* 로그인이 끝났다는 알림은 오류가 아니라 안내 상자(Mac 과 같음) */}
        {notice && !problem ? <GlassPanel tier="strong" as="p" className="m-authinfo row m-notice" role="status"><Ico n="info" s={16} /><span>{notice}</span></GlassPanel> : null}
        {/* 이 폰에 로그인해 둔 계정은 로그인 칸 위에(바닥 링크에 가리지 않게) */}
        <SavedAccounts room={room} setProblem={setProblem} setEmail={setEmail} />
        {/* 로그인 전에 초대 링크로 들어왔으면: 로그인·가입한 뒤 그 채널에 바로 참여한다고 먼저 알려요(초대는 보호 저장소에 남아 있어요). */}
        {invited ? <GlassPanel tier="strong" as="p" className="m-authinfo row m-invited" role="status"><Ico n="userplus" s={16} /><span>{t('mobile.auth.invited')}</span></GlassPanel> : null}
        <Login room={room} email={email} setEmail={setEmail} problem={problem} setProblem={setProblem} onFar={setFar}
          onForgot={() => go(health?.accountRecovery ? 'recovery' : 'admin')} onPending={(who) => { setPend(who); go('pending'); }} onReset={(temp) => { go('reset'); setResetFrom(temp || ''); }}
          signup={<p className="alt">{t('auth.login.firstTime')}<button type="button" className="m-link" onClick={() => go('signup')}>{t(open ? 'auth.login.signupBtn' : 'auth.login.applyTitle')}</button></p>} />
        <div className="grow" />
        <ServiceLinks serverUrl={room.serverUrl} />
      </Scr>
    );
  }
  if (mode === 'signup') return <Signup invited={invited} room={room} health={health} email={email} setEmail={setEmail} problem={problem} setProblem={setProblem} onPending={(who) => { setPend(who); go('pending'); }} onBack={() => go('login')} open={open} />;
  if (mode === 'pending') return <Pending room={room} who={pend || (email ? { email } : null)} onBack={() => go('login')} />;
  if (mode === 'admin') {
    // 메일 재설정을 쓰지 않는 서버: 따로 선 화면에서 관리자에게 부탁하라고 안내해요.
    return (
      <Scr back onBack={() => go('login')}>
        <h1>{t('auth.recovery.title')}</h1>
        <GlassPanel tier="strong" as="p" className="m-authinfo row" role="status"><Ico n="info" s={16} /><span>{t('auth.login.forgotNote')}</span></GlassPanel>
        <div className="grow" /><button type="button" className="btn lg wide" onClick={() => go('login')}>{t('auth.toLogin')}</button>
      </Scr>
    );
  }
  if (mode === 'reset') return <Reset room={room} email={email} temp={resetFrom} health={health} problem={problem} setProblem={setProblem} onBack={() => go('login')} />;
  return <Recovery room={room} email={email} setEmail={setEmail} health={health} problem={problem} setProblem={setProblem} busy={recoveryBusy} setBusy={setRecoveryBusy} onBack={() => go('login')} />;
}

// 저장된 로그인이 있는데 서버에 닿지 않을 때(Mac ConnectScreen 과 같은 흐름): 처음 세 번은 "연결하는 중" + 몇 번째인지,
// 그 뒤로는 까닭 목록(인터넷 연결 · 서버 점검)과 시도 횟수·마지막 시각. [지금 다시 시도] 주 단추, [로그아웃]은 이 폰의 사본을 지우므로 한 번 묻습니다.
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
      <GlassPanel tier="strong" className="m-card">
        <span className="ring warn"><Ico n="wifi" s={28} /></span>
        <b>{off ? t('auth.connect.offTitle') : t('auth.connect.connecting')}</b>
        <p>{t('auth.connect.offSub')}</p>
        {off ? (
          <ul className="m-why">
            <li><Ico n="wifi" s={16} /><div><b>{t('auth.connect.net')}</b><small>{t('mobile.auth.netSub')}</small></div></li>
            <li><Ico n="server" s={16} /><div><b>{t('auth.connect.maint')}</b><small>{host ? t('auth.connect.maintSub', { host }) : null} {t('auth.connect.askAdmin')}</small></div></li>
          </ul>
        ) : null}
        <p className="m-tries"><Ico n={off ? 'clock' : 'refresh'} s={14} /><span>{off ? t('auth.connect.tries', { n, time: clock(last.toISOString()) }) : t('mobile.auth.everyFew', { n })}</span></p>
        <div className="acts2">
          <Busy className="btn primary lg wide" onClick={onRetry}>{t('auth.connect.retryNow')}</Busy>
          <button type="button" className="btn text lg wide" onClick={() => { haptic('tap'); setAskOut(true); }}>{t('account.signOut')}</button>
        </div>
      </GlassPanel>
      <ConfirmSheet open={askOut} onClose={() => setAskOut(false)} title={t('mobile.me.logoutAsk')} note={t('mobile.me.logoutNote')}
        confirm={t('account.signOut')} onConfirm={async () => { await onLogout(); setAskOut(false); }} onError={(e) => { setAskOut(false); onError?.(e); }} />
    </main>
  );
}

// 승인 대기 확인: 한 번 더 로그인해 보고 결과를 'approved'(들어감) · 'pending'(아직) · 'nocreds'(정보 없음) · 'rejected'(신청이 받아들여지지 않음)로 돌려주고, 그 밖의 오류는 던져요.
export async function recheckApproval(room, who) {
  if (!who?.email || !who.password) return 'nocreds';
  try { await room.login(who.email, who.password); return 'approved'; } catch (err) {
    if (['pending', 'offline', 'server_busy'].includes(err?.code)) return 'pending';
    if (err?.code === 'disabled') return 'rejected';
    throw err;
  }
}
// 승인 대기를 떠나면(다른 화면으로 가면) 다시 확인에 쓰던 비밀번호를 지웁니다.
export const keepPending = (pend, next) => (next === 'pending' ? pend : null);
export const signupCodeProblem = (code) => (/^\d{6}$/.test(code) ? '' : tNow('auth.login.need6'));
// 임시 비밀번호 단계에서 빈 칸·두 칸이 다른 것을 먼저 막는 말(없으면 '').
export function resetProblem({ email, temp, next, again }) {
  if (!String(email).trim()) return tNow('mobile.auth.needEmail');
  if (!temp) return tNow('mobile.auth.needTemp');
  if (!next) return tNow('mobile.auth.needNew');
  if (next !== again) return tNow('auth.pwDiffer');
  return '';
}
export const PENDING_EVERY_MS = 5000;

// 가입 승인 대기(Mac 과 같은 제목·흐름): 5초마다 저절로 다시 확인하고(작은 '확인 중' 스피너), 당겨서 바로 확인할 수도 있어요.
// 신청이 받아들여지지 않았으면 안내 상자(무슨 일·할 수 있는 일) + [로그인 화면으로].
export function Pending({ room, who, onBack }) {
  const { t } = useT();
  const [checking, setChecking] = useState(false);
  const [rejected, setRejected] = useState(false);
  const [problem, setProblem] = useState('');
  const canCheck = !!(who?.email && who.password);
  const check = async () => {
    if (!canCheck) return;
    setChecking(true);
    try {
      const result = await recheckApproval(room, who);
      setProblem('');
      if (result === 'rejected') setRejected(true);
    } catch (err) { setProblem(errorText(err)); throw err; }
    finally { setChecking(false); }
  };
  useEffect(() => {
    if (!canCheck || rejected) return undefined;
    const timer = setInterval(() => { check().catch(() => {}); }, PENDING_EVERY_MS);
    return () => clearInterval(timer);
  }, [canCheck, rejected]); // eslint-disable-line react-hooks/exhaustive-deps
  const pull = usePull(canCheck && !rejected ? check : undefined);
  const name = who?.name || String(who?.email || '').split('@')[0];
  // Pending sign-in responses may omit the approver. Never infer it from the email.
  const approver = who?.approvalBy === 'org' ? t('auth.whoOrgAdmin')
    : who?.approvalBy === 'app' ? t('auth.login.whoAppAdmin') : null;
  const domain = who?.orgAdminCandidate && who.approvalBy === 'app' ? domainOf(who.email) : null;
  const steps = [
    ...(who?.at ? [['done', t('auth.login.stepApplied'), t('auth.login.today', { time: clock(new Date(who.at).toISOString()) })]] : []),
    ...(who?.code ? [['done', t('auth.login.stepEmail'), who.email]] : []),
    ['now', approver ? t('auth.login.stepWho', { who: approver }) : t('auth.login.stepPending')],
    ['todo', t('auth.login.stepStart'), t('auth.login.waitNext')],
  ];
  if (rejected) return (
    <main className="m-center m-pending m-rejected" role="status"><span className="ring warn glass-panel"><Ico n="info" s={36} /></span><b>{t('auth.login.rejectedTitle')}</b>
      <GlassPanel tier="strong" as="p" className="m-authinfo row"><Ico n="info" s={16} /><span>{t('auth.login.rejectedText')}</span></GlassPanel>
      <div className="acts2"><button type="button" className="btn primary lg wide" onClick={onBack}>{t('auth.toLogin')}</button></div>
    </main>
  );
  return (
    <main className="m-center m-pending m-pullwrap" role="status" {...pull.bind}>{pull.indicator}<span className="ring acc glass-panel"><Ico n="clock" s={36} /></span><b>{t('auth.login.waitTitle')}</b>{domain && <p>{t('auth.login.waitCandidate', { domain })}</p>}
      {who?.email ? <GlassPanel tier="strong" className="m-person" style={{ marginTop: 14 }}><span className={`avatar tone${toneOf(who.email)}`}>{String(name[0] || '').toUpperCase()}</span><span className="tx"><b>{name}</b><small>{who.title ? `${who.title} · ${who.email}` : who.email}</small></span><span className="chip warn">{t('auth.login.pendingChip')}</span></GlassPanel> : null}
      <GlassPanel tier="strong" className="m-card m-steps"><Steps items={steps} /></GlassPanel>
      {canCheck ? <p className="m-note center m-checking" aria-live="polite">{checking ? <><MSpin />{t('auth.login.checking')}</> : t('auth.login.every5')}</p> : <p className="m-note center">{t('mobile.auth.reLogin')}</p>}
      {problem ? <Err>{problem}</Err> : null}
      <div className="acts2">
        <button type="button" className="btn text lg wide" onClick={onBack}>{t('auth.toLogin')}</button>
      </div>
    </main>
  );
}

function Login({ room, email, setEmail, problem, setProblem, onFar, onForgot, onPending, onReset, signup }) {
  const { t } = useT();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState(false);
  // 사용이 중지된 계정 오류 글(Mac 과 같음): 그 글이 보이는 동안만 아래에 [문의하기 ↗](공식 웹 페이지의 문의하기, 브라우저로)
  const [contactFor, setContactFor] = useState('');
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
      const unreachable = RETRYABLE.includes(err?.code);
      onFar(unreachable ? { text: errorText(err), retry: () => again.current({ preventDefault() {} }) } : null);
      if (unreachable) setContactFor('');
      else if (err?.code === 'pending') onPending({ email: email.trim(), password, approvalBy: err.detail?.approvalBy, orgAdminCandidate: err.detail?.orgAdminCandidate === true });
      else if (err?.code === 'must_change') onReset(password);
      else if (err?.code === 'locked' && Number(err.detail?.retryAfter) > 0) { const span = Number(err.detail.retryAfter) * 1000; setProblem(''); setLocked({ until: Date.now() + span, span, email: email.trim().toLowerCase() }); }
      else { setProblem(errorText(err)); setContactFor(err?.code === 'disabled' ? errorText(err) : ''); setBad(true); }
    } finally {
      setBusy(false);
    }
  };
  const again = useRef(submit); // 띠의 ↻ 는 지금 칸 값으로 다시 보내요
  again.current = submit;
  // 칸을 고치면 그 칸에 대한 오류(빨간 테두리·안내)를 지워요. 다시 로그인하면 다시 봐요(점검 S5).
  const edited = () => { if (problem) setProblem(''); if (bad) setBad(false); };
  return (
    <form className={`flds${bad ? ' shake' : ''}`} data-form="login" noValidate onSubmit={submit} onKeyDown={enterToNext} aria-label={t('auth.login.loginTitle')}>
      <Fld label={t('account.profile.email')}><input className={`m-in${bad ? ' bad' : ''}`} type="email" autoComplete="username" inputMode="email" autoCapitalize="none" enterKeyHint="next" placeholder="name@example.com" value={email} onChange={(e) => { setEmail(e.target.value); edited(); }} required /></Fld>
      <div className="m-fld">
        <div className="m-lblrow"><label htmlFor="m-login-pw">{t('auth.login.password')}</label><button type="button" className="m-link" onClick={onForgot}>{t('auth.login.forgot')}</button></div>
        <Pw className={`m-in${bad ? ' bad' : ''}`} id="m-login-pw" autoComplete="current-password" enterKeyHint="go" value={password} onChange={(e) => { setPassword(e.target.value); edited(); }} disabled={!!locked} required />
      </div>
      {locked ? (
        <div className="m-lockbox" role="alert"><span className="ic"><Ico n="lock" s={16} /></span>
          <div className="tx"><b>{t('auth.login.lockedTitle')}</b><span>{t('auth.login.lockedSub')}</span>
            <div className="drain"><i style={{ width: `${Math.max(0, Math.min(100, ((locked.until - Date.now()) / locked.span) * 100))}%` }} /></div></div>
        </div>
      ) : null}
      {problem ? <Err>{problem}
        {contactFor && contactFor === problem ? <button type="button" className="m-link m-contact" onClick={() => { haptic('tap'); window.room.openExternal(PUBLIC_SITE_ORIGIN + SUPPORT_PATH); }}>{t('auth.login.contact')}<Ico n="out" s={14} /></button> : null}</Err> : null}
      <Go busy={busy} busyText={t('auth.login.loggingIn')} disabled={busy || !!locked}>{locked ? t('auth.login.retryIn', { time: `${Math.floor(lockLeft / 60)}:${String(lockLeft % 60).padStart(2, '0')}` }) : t('auth.login.login')}</Go>
      {busy ? <p className="m-note" role="status" style={{ textAlign: 'center', margin: '-4px 0 0' }}>{t('mobile.auth.loginSlow')}</p> : null}
      {signup}
    </form>
  );
}

// 가입(Mac 과 같은 두 단계): 1) 가입 정보(이메일·이름·직함·비밀번호·비밀번호 확인) 2) 인증번호 → [가입 신청].
// 번호는 둘째 단계에서 가입 요청과 함께 서버가 확인해요: 틀리면 같은 단계에서 바로(남은 횟수와 함께) 알려요.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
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
  const action = t(open ? 'auth.login.signupBtn' : 'auth.login.applyBtn');
  // 부제는 서버의 가입 방식 그대로(Mac 과 같은 글)
  const sub = `${t(open ? 'auth.login.signupSub' : 'auth.login.applySub')}${health?.orgs ? ` ${t('auth.login.orgSignupSub')}` : ''}`;
  const send = async () => {
    if (!email.trim() || sending) return;
    setProblem('');
    if (wait) { setStep(2); return; }
    setSending(true);
    try {
      await room.signupCode(email);
      haptic('ok');
      setCode('');
      markSent(email);
      setStep(2);
    } catch (err) { setProblem(errorText(err)); }
    finally { setSending(false); }
  };
  const finish = async () => {
    setBusy(true);
    setProblem('');
    try {
      const out = await room.signup({ email, name, title: title.trim(), password, ...(needCode ? { code } : {}) });
      const user = out?.user;
      if (user?.status === 'active') await room.login(email, password);
      else onPending({ email, name: name.trim(), password, title: title.trim(), approvalBy: user?.approvalBy ?? out?.approvalBy, orgAdminCandidate: (user?.orgAdminCandidate ?? out?.orgAdminCandidate) === true, code: needCode, at: Date.now() });
    } catch (err) {
      haptic('bad');
      if (err?.code === 'bad_code') setCode('');
      setProblem(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const info = (e) => {
    e.preventDefault();
    if (!name.trim()) { haptic('bad'); setProblem(t('auth.login.needName')); return; }
    if (!EMAIL.test(email.trim())) { haptic('bad'); setProblem(t('errors.bad_email')); return; }
    if (!password) { haptic('bad'); setProblem(t('mobile.auth.needPw')); return; }
    if (password.length < min) { haptic('bad'); setProblem(t('auth.login.pwMin', { n: min })); return; }
    if (password !== again) { haptic('bad'); setProblem(t('auth.pwDiffer')); return; }
    if (needCode) send(); else finish();
  };
  const codeSubmit = (e) => {
    e.preventDefault();
    const bad = signupCodeProblem(code);
    if (bad) { setProblem(bad); return; }
    finish();
  };
  // 번호 단계(2)에 와 있으면 단계 수는 늘 2 — 서버 상태가 뒤늦게 바뀌어도 '1단계 중 2단계'가 되지 않게(점검 R5)
  const total = needCode || step === 2 ? 2 : 1;
  if (step === 1) return (
    <Scr back onBack={onBack} step={needCode ? <Step k={1} n={total} t={t('auth.login.stepOf', { n: 1, total })} /> : null}>
      <h1>{t(open ? 'auth.login.signupBtn' : 'auth.login.applyTitle')}</h1><p className="lead">{sub}</p>
      {invited ? <GlassPanel tier="strong" as="p" className="m-authinfo row m-invited" role="status"><Ico n="userplus" s={16} /><span>{t('mobile.auth.invited')}</span></GlassPanel> : null}
      <form className={`flds${problem ? ' shake' : ''}`} noValidate onSubmit={info} onKeyDown={enterToNext}>
        <Fld label={t('account.profile.email')}><input className="m-in" type="email" autoComplete="email" inputMode="email" autoCapitalize="none" enterKeyHint="next" placeholder="name@example.com" value={email} onChange={(e) => { setEmail(e.target.value); setProblem(''); }}
          onBlur={() => { if (email.trim() && !EMAIL.test(email.trim())) setProblem(t('errors.bad_email')); }} required /></Fld>
        <Fld label={t('auth.login.name')}><input className="m-in" autoComplete="name" enterKeyHint="next" placeholder={t('auth.login.name')} maxLength={30} value={name} onChange={(e) => { setName(e.target.value); setProblem(''); }} required /></Fld>
        <Fld label={<>{t('auth.login.jobTitle')} <small className="m-opt">{t('ui.optional')}</small></>}><input className="m-in" autoComplete="organization-title" enterKeyHint="next" placeholder={t('auth.login.jobPh')} maxLength={30} value={title} onChange={(e) => { setTitle(e.target.value); setProblem(''); }} /></Fld>
        <Fld label={t('auth.login.password')}><Pw autoComplete="new-password" enterKeyHint="next" minLength={min} placeholder={t('auth.pwMinPh', { n: min })} value={password} onChange={(e) => { setPassword(e.target.value); setProblem(''); }} required /><Meter pw={password} min={min} /></Fld>
        <Fld label={t('auth.pwConfirm')}><Pw autoComplete="new-password" enterKeyHint="go" value={again} onChange={(e) => { setAgain(e.target.value); setProblem(''); }} required /><Match a={password} b={again} /></Fld>
        {problem ? <Err>{problem}</Err> : needCode ? <p className="m-note" style={{ margin: '-4px 2px 0' }}>{t('mobile.auth.nextStep')}</p> : null}
        <Go busy={sending || busy} busyText={needCode ? t('auth.recovery.sending') : t('auth.login.signingUp')} disabled={!email || sending || busy}>{needCode ? t('auth.getCode') : action}</Go>
      </form>
      <p className="alt" style={{ marginTop: 14 }}>{t('auth.login.haveAccount')}<button type="button" className="m-link" onClick={onBack}>{t('auth.login.login')}</button></p>
    </Scr>
  );
  return (
    <Scr back onBack={() => { setStep(1); setProblem(''); }} step={<Step k={2} n={total} t={t('auth.login.stepOf', { n: 2, total })} />}>
      <h1>{t('auth.login.checkTitle')}</h1><p className="lead">{t('mobile.auth.codeLead')} <b>{email}</b></p>
      <form className={`flds${problem ? ' shake' : ''}`} noValidate onSubmit={codeSubmit} onKeyDown={enterToNext}>
        <Code n={6} value={code} onChange={(v) => { setCode(v); setProblem(''); }} label={t('mobile.auth.code6Label')} bad={!!problem}
          resend={<Busy className="m-link" disabled={wait > 0} onClick={send} onError={(e) => setProblem(errorText(e))}>{wait > 0 ? t('auth.resendIn', { n: wait }) : t('auth.resend')}</Busy>} />
        {problem ? <Err>{problem}</Err> : null}
        <Go busy={busy} busyText={t('auth.login.signingUp')} disabled={busy || code.length !== 6}>{action}</Go>
        <p className="m-note" style={{ marginTop: -4, marginBottom: 4 }}>{t('mobile.auth.noMail')}</p>
      </form>
      {/* 앞 단계로 돌아가는 링크는 로그인 전 화면 어디서나 카드 밖 가운데 한 자리(점검 PX-043) */}
      <button type="button" className="btn lg" style={{ alignSelf: 'center', marginTop: 10 }} onClick={() => { setStep(1); setProblem(''); }}>{t('auth.changeEmail')}</button>
    </Scr>
  );
}

export function Reset({ room, email: initial, temp: given = '', health, problem, setProblem, onBack }) {
  const { t } = useT();
  const [email, setEmail] = useState(initial);
  const knownEmail = !!initial.trim(); // 앞 단계(로그인)에서 이메일을 알면 칸을 빼요. 모르는 길로 들어왔을 때만 묻습니다.
  const [temp, setTemp] = useState(given);
  const knownTemp = !!given; // 방금 로그인에 쓴 임시 비밀번호면 다시 묻지 않아요(Mac 과 같음).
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
      <h1>{t('auth.login.resetTitle')}</h1><p className="lead">{t(knownTemp ? 'auth.login.resetSub' : 'mobile.auth.resetLead')}</p>
      <form className="flds" noValidate onSubmit={submit} onKeyDown={enterToNext}>
        {knownEmail ? null : <Fld label={t('account.profile.email')}><input className="m-in" type="email" autoCapitalize="none" enterKeyHint="next" value={email} onChange={(e) => { setEmail(e.target.value); setProblem(''); }} /></Fld>}
        {knownTemp ? null : <Fld label={t('mobile.auth.tempPw')}><Pw autoComplete="current-password" enterKeyHint="next" value={temp} onChange={(e) => { setTemp(e.target.value); setProblem(''); }} /></Fld>}
        <Fld label={t('auth.newPassword')}><Pw autoComplete="new-password" enterKeyHint="next" placeholder={t('auth.pwMinPh', { n: min })} value={next} onChange={(e) => { setNext(e.target.value); setProblem(''); }} /><Meter pw={next} min={min} /></Fld>
        <Fld label={t('auth.pwConfirm')}><Pw className={`m-in${problem ? ' bad' : ''}`} autoComplete="new-password" enterKeyHint="go" value={again} onChange={(e) => { setAgain(e.target.value); setProblem(''); }} /><Match a={next} b={again} /></Fld>
        {problem ? <Err>{problem}</Err> : null}
        <Go busy={busy} busyText={t('auth.recovery.processing')} disabled={busy}>{t('auth.recovery.loginNewPw')}</Go>
      </form>
      <button type="button" className="btn lg" style={{ alignSelf: 'center', marginTop: 10 }} onClick={onBack}>{t('auth.toLogin')}</button>
      <p className="m-note" style={{ textAlign: 'center', margin: '0 10px' }}>{t('auth.login.resetWarn')}</p>
    </Scr>
  );
}

// 비밀번호 재설정(Mac 과 같은 두 단계): 1) 가입한 이메일(+ '로그인된 기기가 없어요' 선택) 2) 8자리 인증번호 + 새 비밀번호 + 비밀번호 확인. 번호가 틀리면 같은 화면에서 알려요.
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
    if (next !== again && !device.pending) { setProblem(t('auth.pwDiffer')); return; }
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
    } catch (error) { if (error?.code === 'bad_recovery_code') { setCode(''); if (device.pending) device.clear(); } setProblem(errorText(error)); }
    finally { setBusy(false); }
  };
  const restart = () => { setStep(1); setSentTo(''); setCode(''); setNext(''); setAgain(''); setProblem(''); };
  if (step === 1) return (
    <Scr back onBack={onBack} backDisabled={busy}>
      <h1>{t('auth.recovery.title')}</h1><p className="lead">{t('auth.recovery.subSend')}</p>
      {/* 로그인된 기기가 없는 사람을 위한 선택은 첫 화면 위쪽에(점검 F-n15) */}
      {trustedDeviceRecovery ? (
        <label className="m-ack m-nodevice"><input type="checkbox" checked={accountOnly} disabled={busy} onChange={(e) => { haptic('select'); setAccountOnly(e.target.checked); }} /><span>{t('auth.recovery.noDevice')}</span></label>
      ) : null}
      {accountOnly ? <p className="m-note">{t('auth.recovery.accountOnlyWarn')}</p> : null}
      <form className="flds" noValidate onSubmit={request} onKeyDown={enterToNext} aria-busy={busy}>
        <Fld label={t('auth.recovery.email')}><input className="m-in" type="email" autoComplete="username" inputMode="email" autoCapitalize="none" enterKeyHint="go" placeholder="name@example.com" value={email} onChange={(e) => { setEmail(e.target.value); setProblem(''); }} disabled={busy} required /></Fld>
        {problem ? <Err>{problem}</Err> : <p className="m-note" style={{ margin: '-4px 2px 0' }}>{t(trustedDeviceRecovery ? 'mobile.auth.reachDevice' : 'mobile.auth.reach')}</p>}
        <Go busy={busy} busyText={t('room.dlg.requesting')} disabled={busy || !email.trim()}>{t('mobile.auth.getNumber')}</Go>
      </form>
      <button type="button" className="btn lg" style={{ alignSelf: 'center', marginTop: 10 }} disabled={busy} onClick={onBack}>{t('auth.toLogin')}</button>
    </Scr>
  );
  return (
    <Scr back onBack={restart} backDisabled={busy || device.pending}>
      <h1>{t('auth.login.resetTitle')}</h1><p className="lead">{t('auth.recovery.codeHelp')} <b>{sentTo}</b></p>
      <form className="flds" noValidate onSubmit={submit} onKeyDown={enterToNext} aria-busy={busy}>
        {fieldsLocked ? null : <Code n={8} value={code} onChange={(v) => { setCode(v); setProblem(''); }} label={t('mobile.auth.code8Label')} bad={!!problem && code.length < 8}
          resend={<button type="button" className="m-link" disabled={busy || wait > 0} onClick={() => request()}>{wait > 0 ? t('auth.resendIn', { n: wait }) : t('auth.resend')}</button>} />}
        <Fld label={t('auth.newPassword')}><Pw className={`m-in${problem ? ' bad' : ''}`} autoComplete="new-password" enterKeyHint="next" minLength={min} placeholder={t('auth.pwMinPh', { n: min })} value={next} onChange={(e) => { setNext(e.target.value); setProblem(''); }} disabled={fieldsLocked} required />{fieldsLocked ? null : <Meter pw={next} min={min} />}</Fld>
        <Fld label={t('auth.pwConfirm')}><Pw className={`m-in${problem ? ' bad' : ''}`} autoComplete="new-password" enterKeyHint="go" value={again} onChange={(e) => { setAgain(e.target.value); setProblem(''); }} disabled={fieldsLocked} required />{fieldsLocked ? null : <Match a={next} b={again} />}</Fld>
        {device.notice && <p className="m-note" role="status">{device.notice}</p>}
        {accountOnly && <p className="m-note">{t('auth.recovery.accountOnlyWarn')}</p>}
        {problem ? <Err>{problem}</Err> : null}
        <Go busy={busy} busyText={t('auth.recovery.processing')} disabled={busy || device.state === 'waiting' || (!device.pending && code.length < 8)}>
          {device.state === 'approved' || accountOnly || !trustedDeviceRecovery ? t('auth.recovery.loginNewPw') : t('auth.recovery.askDevice')}
        </Go>
        {device.pending ? <button type="button" className="btn lg" style={{ alignSelf: 'center' }} disabled={busy} onClick={() => { device.clear(); setProblem(''); }}>{t('auth.recovery.cancelRequest')}</button>
          : trustedDeviceRecovery && <button type="button" className="btn lg" style={{ alignSelf: 'center' }} disabled={busy} onClick={() => setAccountOnly(!accountOnly)}>{t(accountOnly ? 'auth.recovery.useDevice' : 'auth.recovery.noDevice')}</button>}
        <p className="m-note" style={{ marginTop: -4, marginBottom: 4 }}>{t('mobile.auth.noMail')}</p>
      </form>
      <button type="button" className="btn lg" style={{ alignSelf: 'center', marginTop: 8 }} disabled={busy || device.pending} onClick={restart}>{t('auth.changeEmail')}</button>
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

// 로그인 전 화면: 로그인, 가입(가입 정보 → 인증번호, Mac 과 같은 두 단계), 승인 대기, 임시 비밀번호로 새 비밀번호 정하기, 비밀번호 재설정, 이 폰에 로그인한 계정.
import React, { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Busy, CodeInput, ConfirmSheet, GlassPanel, Icon, RetryButton, errorText, haptic, useLongPress, usePull } from './parts.jsx';
import AppNotice from '@app/components/AppNotice.jsx';
import LoadingText from '@app/components/LoadingText.jsx';
import { useShownWhile } from '@app/lib/loadPhase.js';
import { SwipeRow } from './SwipeRow.jsx';
import { useRecovery } from '@app/lib/useRecovery.js';
import { DeviceChoice, WaitLine } from '@app/components/recoveryParts.jsx';
import { Ico, Match, Meter, SUPPORT_PATH } from '@app/components/authParts.jsx';
import { PUBLIC_SITE_ORIGIN } from '@core/brand.mjs';
import { seenName } from '@core/nameRule.mjs';
import { showWhy } from './keyboard.js';
import { passwordProblem } from '../../../app/electron/passwordRule.mjs';
import { useT } from '@app/lib/i18n.jsx';
import { SIGNUP_CODE_RESEND_SEC, passwordFieldOf, signupFieldOf } from '@app/lib/org.js';
import { accountTone } from '@app/lib/format.js';
import { faceOf, onlyFaces } from '@app/lib/accountFaces.js';
import { byPassword, cantReturn, goneNotice } from '@app/lib/notices.js';
import { t as tNow } from '@core/i18n/index.mjs';
import { MBrand, MSpin } from './brand.jsx';
export { MBrand, MSpin }; // 시작 화면·처음 설정도 쓰는 작은 부품은 brand.jsx 에(이 파일은 로그인 때만 따로 받아요, MobileApp.jsx)
import ServiceLinks from '@app/components/ServiceLinks.jsx';
import './authm.css';
import './recovery.css';
import { addingFrom, clearAdding, returnToSettings } from './addAccount.js';
import { useTopBackdrop } from './topBackdrop.js';
import { enterToNext } from '@app/lib/enterNext.js';
import { blockedText, CODE_LEN, TEMP_START, codeRefused, maskEmail, noDeviceText, passBlocked, resendAtOf, setResendAt, tempReset } from '@app/lib/tempReset.js';

const SWITCH_FAIL = { expired: 'nav.app.acctExpired', locked: 'nav.app.acctExpired', offline: 'mobile.auth.switchOffline' };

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
const Step = ({ k, n, t }) => <div className="step"><span className="bars" aria-hidden="true">{Array.from({ length: n }, (_, i) => <i key={i} className={i < k ? 'on' : ''} />)}</span><span>{t}</span></div>; // 막대 아래 글(처음 설정과 같은 차례)
function Err({ children, id }) {
  return <p className="m-err" role="alert" id={id}><Ico n="info" s={16} /><span className="grow">{children}</span></p>;
}
// 틀린 칸(bad): 빨간 테두리와 함께, 화면 읽기에도 틀린 칸이라고 알리고 까닭 글(why: 그 글의 id)을 이어 줘요.
const field = (bad, why) => ({ className: `m-in${bad ? ' bad' : ''}`, 'aria-invalid': bad || undefined, 'aria-describedby': bad ? why : undefined });
// 서버에 닿지 못한 오류는 칸 아래가 아니라 화면 맨 위 안내 띠(앱 안의 AppNotice 와 같은 모양)로 알려요. 다시 하는 것은 폼의 단추 하나예요(띠에는 단추 없음).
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
// resent: 번호를 다시 받음(이메일을 못 찾은 것) → 스팸함을 알려 줘요. 처음부터 말하지는 않아요.
function Code({ n, value, onChange, label, title, bad, why = '', bare = false, disabled = false, resent = false, resend, describedBy }) {
  const { t } = useT();
  return (
    <div className="m-fld">
      {bare ? null : <div className="m-lblrow"><span>{title || t('auth.login.emailCode')}</span></div>}
      <CodeInput length={n} value={value} onChange={onChange} label={label} status={bad ? 'bad' : ''} autoFocus={bare} disabled={disabled} describedBy={why ? 'm-code-error' : describedBy} />
      {why ? <Err id="m-code-error">{why}</Err> : null}
      {resend ? <div className="m-coderow">{resend}</div> : null}
      {resent ? <p className="m-note">{t('auth.spam')}</p> : null}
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

/** 이 폰에 로그인해 둔 다른 계정(계정 전환으로 세워 둔 것): 줄을 누르면 비밀번호 없이 그 계정으로, 왼쪽으로 밀거나 길게 누르면 이 폰에서 빼기 */
const FORGET = [{ id: 'forget', icon: 'Trash', tone: 'neutral', label: 'mobile.auth.forget' }];
// 짧게 누르면 onPick, 길게 누르면 onHold(다른 목록과 같게, PA1-08)
function PickRow({ onPick, onHold, children, ...rest }) {
  const task = useRef(null);
  const { onClick, ...hold } = useLongPress(onHold, { onTap: () => { task.current = onPick(); } });
  return <Busy {...rest} {...hold} onClick={(e) => { task.current = null; onClick(e); return task.current; }}>{children}</Busy>;
}
// choose(이메일, { type }): 로그인 칸을 그 계정으로(Login 이 넣음)
function SavedAccounts({ room, setProblem, choose }) {
  const { t } = useT();
  const [list, setList] = useState([]);
  const [asked, setAsked] = useState({}); // 서버에 물어 안, 로그인이 끝난 저장된 계정 { [key]: true }
  const [forgetting, setForgetting] = useState(null); // 빼기 전에 묻는 계정
  const expired = { ...asked, ...Object.fromEntries(list.filter((x) => x.ended).map((x) => [x.key, true])) };
  const load = () => room.accounts().then((l) => { onlyFaces(l.map((a) => ({ serverUrl: room.serverUrl, userId: a.userId }))); setList(l.filter((a) => !a.current)); }).catch(() => setList([]));
  useEffect(() => {
    load();
    room.accountsExpired?.().then((r) => setAsked(r || {})).catch(() => {});
    room.on?.('accounts', load); // 지워진 계정 등을 뒤늦게 알아 줄이 빠짐
    return () => room.off?.('accounts', load);
  }, [room]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!list.length) return null;
  const pick = async (a) => {
    setProblem('');
    if (a.ended) { choose.current(a.email); return; } // 저장된 만료: 비밀번호만 넣으면 돼요
    const r = await room.switchTo(a.key);
    if (cantReturn(r.reason)) { setProblem(goneNotice(r.reason, a.name || a.email)); load(); return; } // 다시 들어갈 수 없는 계정: 비밀번호를 받지 않고 까닭만
    if (r.status === 'ok') return;
    choose.current(a.email, { type: r.status !== 'offline' });
    if (r.status === 'offline' || !asked[a.key]) setProblem(t(SWITCH_FAIL[r.status] || SWITCH_FAIL.expired)); // '다시 로그인'이 붙어 있던 줄이면 안내 없이 비밀번호 칸으로만
    load();
  };
  return (
    <div className="saved-accounts">
      <div className="m-savedttl field-label">{t('mobile.auth.savedTitle')}</div>
      <GlassPanel tier="strong" as="ul" className="m-saved">
        {list.map((a) => {
          const who = a.name || a.email;
          const face = faceOf({ serverUrl: room.serverUrl, userId: a.userId });
          return (
            <SwipeRow key={a.key} id={`account:${a.key}`} className="m-savedrow saved-account" trail={FORGET} onAct={() => setForgetting(a)}
              onMenu={() => setForgetting(a)} menuLabel={t('mobile.auth.removeLabel', { name: who })}>
              <PickRow className="saved-account-pick" onPick={() => pick(a)} onHold={() => setForgetting(a)} onError={(e) => setProblem(errorText(e))} aria-label={expired[a.key] ? [who, a.email, t('mobile.auth.relogin')].join(', ') : t('auth.saved.switchTo', { name: who })}>
                <span className={`avatar ${face ? 'photo' : `tone${accountTone(a)}`}`}>{face ? <img src={face} alt="" /> : String(who)[0].toUpperCase()}</span>
                <span className="m-savedin">
                  <span className="tx"><b className="saved-account-name">{who}</b><small className="saved-account-sub">{a.email}</small></span>
                  {expired[a.key] ? <span className="chip warn">{t('mobile.auth.relogin')}</span> : null}
                </span>
              </PickRow>
            </SwipeRow>
          );
        })}
      </GlassPanel>
      {/* 저장된 계정 빼기는 되돌릴 수 없어 한 번 묻고, 실패하면 화면 안내 줄에 알려요(점검 B-005). */}
      <ConfirmSheet open={!!forgetting} onClose={() => setForgetting(null)} title={forgetting ? t('auth.saved.removeAsk', { name: forgetting.name || forgetting.email }) : ''}
        confirm={t('auth.saved.remove')}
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
  return [key, () => setKey('')];
}

export default function Auth({ room, prefs, notice, deletionNotice, invited = false, onInvited }) {
  const { t } = useT();
  const [mode, setMode] = useState('login'); // login | signup | pending | reset(임시 비밀번호) | recovery | admin(메일 재설정을 쓰지 않는 서버)
  useEffect(() => { if (invited) onInvited?.(); }, [invited, onInvited]); // 아래에 "바로 들어가요"라고 적어 두므로, 이 화면에서 로그인하면 묻지 않고 참여해요
  const [email, setEmail] = useState(prefs.get('lastEmail') || '');
  const [problem, setProblem] = useState('');
  const choose = useRef(() => {}); // 저장된 계정 줄 → 로그인 칸
  const [resetFrom, setResetFrom] = useState(''); // 임시 비밀번호로 로그인했으면 그 값(새 비밀번호 화면에서 다시 묻지 않음)
  const [health, setHealth] = useState(null);
  const [far, setFar] = useState(null); // 로그인 요청이 서버에 닿지 못함: 띠의 글
  useEffect(() => {
    room.health().then(setHealth).catch(() => setHealth(null));
  }, [room]);
  const [pend, setPend] = useState(null); // 승인 대기 화면이 보여 줄 사람과 다시 확인에 쓸 로그인 정보 { email, name, password }
  const go = (next) => { haptic('select'); setProblem(''); setFar(null); setPend((prior) => keepPending(prior, next)); if (next !== 'reset') setResetFrom(''); setMode(next); }; // 승인 대기를 떠나면 다시 확인에 쓰던 비밀번호를 메모리에서 지워요
  const [notMe, setNotMe] = useState(false); // [내가 한 일이 아니에요]로 비밀번호를 새로 정하러 옴
  const forgot = (reported = false) => { setNotMe(reported); go(health?.accountRecovery ? 'recovery' : 'admin'); };
  const open = health?.signupApproval === false; // 승인 없이 바로 가입하는 서버
  const [addingBack, doneAdding] = useAddingBack(room); // 끊겨서 돌아가지 못했으면 [취소]를 그대로 둬요(이어지면 다시 누를 수 있게)
  const deletion = deletionNotice ? (
    <GlassPanel tier="strong" className="m-authinfo" role="status"><span>{deletionNotice}</span></GlassPanel>
  ) : null;
  if (mode === 'login') {
    return (
      <Scr notice={far ? <AppNotice notice={{ kind: 'conn', tone: 'warn', text: far }} /> : null}>
        <div className="head"><MBrand word />{addingBack ? <Busy className="m-link" onClick={async () => { returnToSettings(true); const r = await room.switchTo(addingBack).finally(() => returnToSettings(false)); if (r.status !== 'offline') { clearAdding(); if (r.status !== 'ok') doneAdding(); } if (r.status !== 'ok') { if (r.email) choose.current(r.email, { type: r.status !== 'offline' }); setProblem(t(SWITCH_FAIL[r.status] || SWITCH_FAIL.expired)); } }} onError={(e) => setProblem(errorText(e))}>{t('mobile.auth.cancelAdd')}</Busy> : null}</div>
        {/* 다른 계정을 더하는 중이면 제목도 그 일로(점검 PX-046) */}
        <h1>{addingBack ? t('nav.rail.addAccount') : t('auth.login.loginTitle')}</h1>{addingBack ? null : <p className="lead">{t('auth.login.loginSub')}</p>}
        {deletion}
        {/* 로그인이 끝났다는 알림은 오류가 아니라 안내 상자(Mac 과 같음) */}
        {notice && !problem ? <GlassPanel tier="strong" as="p" className="m-authinfo row m-notice" role="status"><Ico n="info" s={16} /><span>{notice}</span></GlassPanel> : null}
        {byPassword(notice) ? <button type="button" className="m-link m-notme" onClick={() => forgot(true)}>{t('alerts.notice.notMe')}</button> : null}
        {/* 이 폰에 로그인해 둔 계정은 로그인 칸 위에(바닥 링크에 가리지 않게) */}
        <SavedAccounts room={room} setProblem={setProblem} choose={choose} />
        {/* 로그인 전에 초대 링크로 들어왔으면: 로그인·가입한 뒤 그 채널에 바로 참여한다고 먼저 알려요(초대는 보호 저장소에 남아 있어요). */}
        {invited ? <GlassPanel tier="strong" as="p" className="m-authinfo row m-invited" role="status"><Ico n="userplus" s={16} /><span>{t('mobile.auth.invited')}</span></GlassPanel> : null}
        <Login choose={choose} room={room} email={email} setEmail={setEmail} problem={problem} setProblem={setProblem} onFar={setFar}
          onForgot={() => forgot()} onPending={(who) => { setPend(who); go('pending'); }} onReset={(temp) => { go('reset'); setResetFrom(temp || ''); }}
          signup={<p className="alt">{t('auth.login.firstTime')}<button type="button" className="m-link" onClick={() => go('signup')}>{t(open ? 'auth.login.signupBtn' : 'auth.login.applyTitle')}</button></p>} />
        <div className="grow" />
        <ServiceLinks serverUrl={room.serverUrl} />
      </Scr>
    );
  }
  if (mode === 'signup') return <Signup invited={invited} room={room} health={health} email={email} setEmail={setEmail} problem={problem} setProblem={setProblem} onPending={(who) => { setPend(who); go('pending'); }} onReload={() => room.health().then(setHealth, () => {})} onSignedUp={() => { go('login'); setProblem(t('auth.login.signedUp')); }} onBack={() => go('login')} open={open} />;
  if (mode === 'pending') return <Pending room={room} who={pend} onBack={() => go('login')} />;
  if (mode === 'admin') {
    // 메일 재설정을 쓰지 않는 서버: 따로 선 화면에서 관리자에게 부탁하라고 안내해요(Mac 과 같이 제목 아래 글로).
    return (
      <Scr back onBack={() => go('login')}>
        <h1>{t('auth.recovery.title')}</h1><p className="lead">{t('auth.login.forgotNote')}</p>
      </Scr>
    );
  }
  if (mode === 'reset') return <Reset room={room} email={email} temp={resetFrom} health={health} problem={problem} setProblem={setProblem} onBack={() => go('login')} />;
  return <Recovery room={room} email={email} setEmail={setEmail} health={health} notMe={notMe} onBack={() => go('login')} />;
}

// 저장된 로그인이 있는데 서버에 닿지 않을 때(Mac ConnectScreen 과 같은 흐름): 연결될 때까지 앱이 되풀이해 연결해요(MobileApp.jsx).
// 세 번 넘게 실패하면 인터넷이 끊긴 것인지 서버가 답하지 않는 것인지 제목 하나로만 알려요. [로그아웃]은 이 폰의 사본을 지우므로 한 번 묻습니다.
export function Offline({ tries = 1, onRetry, onLogout, onError }) {
  const { t } = useT();
  const [askOut, setAskOut] = useState(false);
  const off = tries > 3;
  return (
    <main className="m-center m-offline" role="alert">
      <GlassPanel tier="strong" className="m-card">
        <span className="ring warn"><Ico n="wifi" s={28} /></span>
        <b>{t(!off ? 'auth.connect.connecting' : globalThis.navigator?.onLine === false ? 'auth.connect.noNet' : 'auth.connect.offTitle')}</b>
        {off ? null : <MSpin />}
        <div className="acts2">
          <RetryButton className="btn primary lg wide" onClick={onRetry}>{t('auth.connect.retryNow')}</RetryButton>
          <button type="button" className="btn text lg wide" onClick={() => { haptic('tap'); setAskOut(true); }}>{t('account.signOut')}</button>
        </div>
      </GlassPanel>
      <ConfirmSheet open={askOut} onClose={() => setAskOut(false)} title={t('mobile.me.logoutAsk')}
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

// 가입 승인 대기(Mac 과 같은 제목·흐름): 5초마다 저절로 다시 확인하고, 당겨서 바로 확인할 수도 있어요. 기다린다는 말은 제목 하나로만 해요(DP-17).
// 신청이 받아들여지지 않았으면 할 수 있는 일 한 줄 + [로그인 화면으로].
export function Pending({ room, who, onBack }) {
  const { t } = useT();
  const [rejected, setRejected] = useState(false);
  const [problem, setProblem] = useState('');
  const canCheck = !!(who?.email && who.password);
  const check = async () => {
    if (!canCheck) return;
    try {
      const result = await recheckApproval(room, who);
      setProblem('');
      if (result === 'rejected') setRejected(true);
    } catch (err) { setProblem(errorText(err)); throw err; }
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
  if (rejected) return (
    <main className="m-center m-pending m-rejected" role="status"><span className="ring warn glass-panel"><Ico n="info" s={36} /></span><b>{t('auth.login.rejectedTitle')}</b>
      <p>{t('auth.login.rejectedText')}</p>
      <div className="acts2"><button type="button" className="btn primary lg wide" onClick={onBack}>{t('auth.toLogin')}</button></div>
    </main>
  );
  return (
    <main className="m-center m-pending m-pullwrap" role="status" {...pull.bind}>{pull.indicator}<span className="ring acc glass-panel"><Ico n="clock" s={36} /></span><b>{t('auth.login.waitTitle')}</b>
      {canCheck ? <p>{t('auth.login.waitNext', { who: approver || t('auth.whoAdmin') })}</p> : null}
      {who?.email ? <GlassPanel tier="strong" className="m-person" style={{ marginTop: 14 }}><span className={`avatar tone${accountTone({ email: who.email })}`}>{String(name[0] || '').toUpperCase()}</span><span className="tx"><b>{name}</b>{who.title ? <small>{who.title}</small> : null}<small>{who.email}</small></span></GlassPanel> : null}
      {problem ? <Err>{problem}</Err> : null}
      <div className="acts2">
        <button type="button" className="btn lg wide" onClick={onBack}>{t('auth.toLogin')}</button>
      </div>
    </main>
  );
}

function Login({ choose, room, email, setEmail, problem, setProblem, onFar, onForgot, onPending, onReset, signup }) {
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
      onFar(unreachable ? errorText(err) : null);
      if (unreachable) setContactFor('');
      else if (err?.code === 'pending') onPending({ email: email.trim(), password, approvalBy: err.detail?.approvalBy, orgAdminCandidate: err.detail?.orgAdminCandidate === true });
      else if (err?.code === 'must_change') onReset(password);
      else if (err?.code === 'locked' && Number(err.detail?.retryAfter) > 0) { const span = Number(err.detail.retryAfter) * 1000; setProblem(''); setLocked({ until: Date.now() + span, span, email: email.trim().toLowerCase() }); }
      else { setProblem(errorText(err)); setContactFor(err?.code === 'disabled' ? errorText(err) : ''); setBad(true); }
    } finally {
      setBusy(false);
    }
  };
  // 칸을 고치면 그 칸에 대한 오류(빨간 테두리·안내)를 지워요. 다시 로그인하면 다시 봐요(점검 S5).
  const edited = () => { if (problem) setProblem(''); if (bad) setBad(false); };
  const inp = field(bad, problem ? 'm-login-error' : undefined);
  // 저장된 계정 줄을 누름: 이메일을 채우고 비밀번호 칸으로(type). 다른 계정이면 적던 비밀번호와 앞 계정의 잠김은 비워요. 막혀 있던 칸이 열린 뒤에 초점을 주게 바로 그려요
  choose.current = (mail, { type = true } = {}) => {
    const other = mail.trim().toLowerCase() !== email.trim().toLowerCase();
    flushSync(() => { setEmail(mail); if (other) { setPassword(''); setLocked(null); } edited(); });
    if (type) document.getElementById('m-login-pw')?.focus();
  };
  return (
    <form className={`flds${bad ? ' shake' : ''}`} data-form="login" noValidate onSubmit={submit} onKeyDown={enterToNext} aria-label={t('auth.login.loginTitle')}>
      <Fld label={t('account.profile.email')}><input {...inp} type="email" autoComplete="username" inputMode="email" autoCapitalize="none" enterKeyHint="next" placeholder="name@example.com" value={email} onChange={(e) => { setEmail(e.target.value); edited(); }} required /></Fld>
      <div className="m-fld">
        <div className="m-lblrow"><label htmlFor="m-login-pw">{t('auth.login.password')}</label><button type="button" className="m-link" onClick={onForgot}>{t('auth.login.forgot')}</button></div>
        <Pw {...inp} id="m-login-pw" autoComplete="current-password" enterKeyHint="go" value={password} onChange={(e) => { setPassword(e.target.value); edited(); }} disabled={!!locked} required />
      </div>
      {locked ? (
        <div className="m-lockbox"><span className="ic"><Ico n="lock" s={16} /></span>
          <div className="tx"><b role="alert">{t('auth.login.lockedTitle')}</b><span role="timer">{t('auth.login.retryIn', { time: `${Math.floor(lockLeft / 60)}:${String(lockLeft % 60).padStart(2, '0')}` })}</span>{/* 남은 시간은 흐린 단추가 아니라 읽히는 상자에(DP-112) */}
            <div className="drain"><i style={{ width: `${Math.max(0, Math.min(100, ((locked.until - Date.now()) / locked.span) * 100))}%` }} /></div></div>
        </div>
      ) : null}
      {problem ? <Err id="m-login-error">{problem}
        {contactFor && contactFor === problem ? <button type="button" className="m-link m-contact" onClick={() => { haptic('tap'); window.room.openExternal(PUBLIC_SITE_ORIGIN + SUPPORT_PATH); }}>{t('auth.login.contact')}<Ico n="out" s={14} /></button> : null}</Err> : null}
      <Go busy={busy} busyText={t('auth.login.loggingIn')} disabled={busy || !!locked}>{t('auth.login.login')}</Go>
      {signup}
    </form>
  );
}

// 가입(Mac 과 같은 두 단계): 1) 가입 정보(이메일·이름·직함·비밀번호·비밀번호 확인) 2) 인증번호 → [가입 신청].
// 번호는 둘째 단계에서 가입 요청과 함께 서버가 확인해요: 틀리면 같은 단계에서 바로(남은 횟수와 함께) 알려요.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function Signup({ room, health, email, setEmail, problem, setProblem, onPending, onSignedUp, onReload, onBack, open, invited = false }) {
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
  const [sentTo, setSentTo] = useState(''); // 번호를 보낸 주소
  const [resent, setResent] = useState(false); // 번호를 다시 받음(이메일을 못 찾은 것)
  const [operator, setOperator] = useState(false); // 첫 계정(앱 관리자): 번호를 메일로 보내지 않고 서버 로그에 남겨요
  const [codeOff, setCodeOff] = useState(false); // 서버 소식을 못 읽었는데, 번호를 받지 않는 서버였음
  const needCode = !codeOff && health?.signupCode !== false;
  const min = Number(health?.passwordMin) || 6;
  const action = t(open ? 'auth.login.signupBtn' : 'auth.login.applyBtn');
  // 틀린 칸은 로그인 화면처럼 빨간 테두리로. 어느 칸이든 고치면 까닭과 함께 사라져요
  const [bad, setBad] = useState('');
  const inp = (name) => field(!!problem && bad === name, 'm-signup-error');
  const wrong = (name, text) => { setBad(name); setProblem(text); };
  // 번호 단계에서 앞 단계 칸이 거절되면 그 칸이 있는 단계로 돌아가 표시해요(적은 글과 번호는 그대로)
  const refused = (err) => {
    const at = signupFieldOf(err);
    if (at && at !== 'code') { setStep(1); setFixing((n) => n + 1); }
    wrong(at, errorText(err));
  };
  const [fixing, setFixing] = useState(0); // 앞 단계 칸이 거절된 번. 까닭은 칸들 아래라 큰 글자·작은 화면에서는 보이는 자리로 굴려요
  useLayoutEffect(() => (fixing ? showWhy(document.getElementById('m-signup-error')) : undefined), [fixing]);
  const send = async () => {
    if (!email.trim() || sending) return;
    setProblem('');
    const to = email.trim();
    if (wait) { // 이 주소로 방금 받은 번호로 이어 가요. 그 사이 다른 주소로도 받았으면 그 번호는 비워요
      if (to.toLowerCase() !== sentTo.toLowerCase()) { setSentTo(to); setCode(''); setResent(false); }
      setStep(2);
      return;
    }
    setSending(true);
    try {
      setOperator((await room.signupCode(to))?.by === 'operator');
      haptic('ok');
      setCode('');
      setSentTo(to);
      setResent(step === 2);
      markSent(to);
      setStep(2);
    } catch (err) {
      if (err?.code !== 'code_off') return refused(err);
      setCodeOff(true);
      await onReload?.();
      await finish(false);
    } finally { setSending(false); }
  };
  const finish = async (withCode = needCode) => {
    setBusy(true);
    setProblem('');
    let signedUp = false;
    try {
      const out = await room.signup({ email, name, title: title.trim(), password, ...(withCode ? { code } : {}) });
      const user = out?.user;
      signedUp = true;
      if (user?.status === 'active') await room.login(email, password);
      else onPending({ email, name: name.trim(), password, title: title.trim(), approvalBy: user?.approvalBy ?? out?.approvalBy });
    } catch (err) {
      haptic('bad');
      if (signedUp) return onSignedUp(); // 가입은 끝났으니 로그인 화면으로(여기서 다시 누르면 "이미 가입한 이메일"이 떠요)
      if (err?.code === 'bad_code') setCode('');
      refused(err);
    } finally {
      setBusy(false);
    }
  };
  const info = (e) => {
    e.preventDefault();
    if (!seenName(name)) { haptic('bad'); wrong('name', t('auth.login.needName')); return; }
    if (!EMAIL.test(email.trim())) { haptic('bad'); wrong('email', t('errors.bad_email')); return; }
    if (!password) { haptic('bad'); wrong('password', t('mobile.auth.needPw')); return; }
    if (password.length < min) { haptic('bad'); wrong('password', t('auth.login.pwMin', { n: min })); return; }
    const weak = passwordProblem(password, email, min); // 이메일과 같은 비밀번호 등: 번호를 보내기 전에
    if (weak) { haptic('bad'); wrong('password', t(weak.key, weak.params)); return; }
    if (password !== again) { haptic('bad'); wrong('again', t('auth.pwDiffer')); return; }
    if (needCode) send(); else finish();
  };
  const codeSubmit = (e) => {
    e.preventDefault();
    const why = signupCodeProblem(code);
    if (why) { wrong('code', why); return; }
    finish();
  };
  // 번호 단계(2)에 와 있으면 단계 수는 늘 2 — 서버 상태가 뒤늦게 바뀌어도 '1단계 중 2단계'가 되지 않게(점검 R5)
  const total = needCode || step === 2 ? 2 : 1;
  if (step === 1) return (
    <Scr key="info" back onBack={onBack} step={needCode ? <Step k={1} n={total} t={t('auth.login.stepOf', { n: 1, total })} /> : null}>
      <h1>{t(open ? 'auth.login.signupBtn' : 'auth.login.applyTitle')}</h1>
      {invited ? <GlassPanel tier="strong" as="p" className="m-authinfo row m-invited" role="status"><Ico n="userplus" s={16} /><span>{t('mobile.auth.invited')}</span></GlassPanel> : null}
      <form className={`flds${problem ? ' shake' : ''}`} noValidate onSubmit={info} onKeyDown={enterToNext}>
        <Fld label={t('account.profile.email')}><input {...inp('email')} type="email" autoComplete="email" inputMode="email" autoCapitalize="none" enterKeyHint="next" placeholder="name@example.com" value={email} onChange={(e) => { setEmail(e.target.value); setProblem(''); }}
          onBlur={() => { if (email.trim() && !EMAIL.test(email.trim())) wrong('email', t('errors.bad_email')); }} disabled={sending} required /></Fld>
        <Fld label={t('auth.login.name')}><input {...inp('name')} autoComplete="name" enterKeyHint="next" placeholder={t('auth.login.name')} maxLength={30} value={name} onChange={(e) => { setName(e.target.value); setProblem(''); }} required /></Fld>
        <Fld label={<>{t('auth.login.jobTitle')} <small className="m-opt">{t('ui.optional')}</small></>}><input className="m-in" autoComplete="organization-title" enterKeyHint="next" placeholder={t('auth.login.jobPh')} maxLength={30} value={title} onChange={(e) => { setTitle(e.target.value); setProblem(''); }} /></Fld>
        <Fld label={t('auth.login.password')}><Pw {...inp('password')} autoComplete="new-password" enterKeyHint="next" minLength={min} placeholder={t('auth.pwMinPh', { n: min })} value={password} onChange={(e) => { setPassword(e.target.value); setProblem(''); }} required /><Meter pw={password} min={min} email={email} /></Fld>
        <Fld label={t('auth.pwConfirm')}><Pw {...inp('again')} autoComplete="new-password" enterKeyHint="go" value={again} onChange={(e) => { setAgain(e.target.value); setProblem(''); }} required /><Match a={password} b={again} /></Fld>
        {problem ? <Err id="m-signup-error">{problem}</Err> : null}
        <Go busy={sending || busy} busyText={needCode ? t('auth.recovery.sending') : t('auth.login.signingUp')} disabled={!email || sending || busy}>{needCode ? t('auth.getCode') : action}</Go>
      </form>
      <p className="alt" style={{ marginTop: 14 }}>{t('auth.login.haveAccount')}<button type="button" className="m-link" onClick={onBack}>{t('auth.login.login')}</button></p>
    </Scr>
  );
  return (
    <Scr key="code" back onBack={() => { setStep(1); setProblem(''); }} step={<Step k={2} n={total} t={t('auth.login.stepOf', { n: 2, total })} />}>
      {operator ? <><h1>{t('auth.login.operatorTitle')}</h1><p className="lead">{t('auth.login.operatorSub')}</p></>
        : <><h1>{t('auth.login.checkTitle')}</h1><p className="lead">{t('auth.login.sentTo', { email: sentTo })}</p></>}
      <form className={`flds${problem ? ' shake' : ''}`} noValidate onSubmit={codeSubmit} onKeyDown={enterToNext}>
        <Code n={6} value={code} onChange={(v) => { setCode(v); setProblem(''); }} label={t('mobile.auth.code6Label')} title={operator ? t('auth.recovery.code') : ''} bad={!!problem && bad === 'code'} describedBy={problem && bad === 'code' ? 'm-signup-error' : undefined} resent={resent && !operator}
          resend={<RetryButton disabled={wait > 0} onClick={send} onError={(e) => setProblem(errorText(e))}>{wait > 0 ? t('auth.resendIn', { n: wait }) : t('auth.resend')}</RetryButton>} />
        {problem ? <Err id="m-signup-error">{problem}</Err> : null}
        <Go busy={busy} busyText={t('auth.login.signingUp')} disabled={busy || code.length !== 6}>{action}</Go>
      </form>
      {/* 앞 단계로 돌아가는 링크는 로그인 전 화면 어디서나 카드 밖 가운데 한 자리(점검 PX-043) */}
      <button type="button" className="btn lg" style={{ alignSelf: 'center', marginTop: 10 }} onClick={() => { setStep(1); setProblem(''); }}>{t('auth.changeEmail')}</button>
    </Scr>
  );
}

// 임시 비밀번호로 들어온 뒤의 두 걸음(Mac 과 같음, @app/lib/tempReset.js): 본인 확인(이메일 인증번호) → 새 비밀번호.
// 임시 비밀번호는 관리자도 알아서, 번호까지 맞아야 쓰던 채널이 저절로 다시 열려요.
// identity: 닫힌 채널의 [본인 확인하기](IdentityScreen). 로그인한 채 내 이메일로 받고, 번호는 [인증번호 받기]를 눌러 보내요.
export function Reset({ room, email: initial, temp: given = '', health, identity = false, problem, setProblem, onBack, onDone }) {
  const { t } = useT();
  const [email, setEmail] = useState(initial);
  const knownEmail = !!initial.trim(); // 앞 단계(로그인)에서 이메일을 알면 칸을 빼요. 모르는 길로 들어왔을 때만 묻습니다.
  const [temp, setTemp] = useState(given);
  const knownTemp = identity || !!given; // 방금 로그인에 쓴 임시 비밀번호면 다시 묻지 않아요(Mac 과 같음).
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [nextBad, setNextBad] = useState(false); // 새 비밀번호가 거절됨(이메일과 같음 등)
  const [busy, setBusy] = useState(false);
  const min = Number(health?.passwordMin) || 6;
  const [asked, setAsked] = useState(''); // 서버 소식을 받지 못해 번호를 묻지 않았다가 서버가 달라고 한 때
  const codeBy = knownEmail ? health?.resetCode || asked : ''; // 번호가 오는 곳: 'mail'·'operator'(메일을 쓰지 않는 서버는 운영하는 사람이 알려 줌). 번호를 받지 않는 옛 서버는 새 비밀번호 화면 한 장
  const [noMail, setNoMail] = useState(false); // '이메일을 받을 수 없어요'를 눌러 어떻게 하면 되는지 보고 있음
  const [step, go] = useReducer(tempReset, TEMP_START);
  const sentTo = `${room.serverUrl} ${email.trim().toLowerCase()}`;
  const [resendAt, setResend] = useState(() => resendAtOf(sentTo)); // 방금 보냈으면 그 번호를 그대로 써요
  const wait = useCountdown(resendAt);
  const [sent, setSent] = useState(!identity || resendAt > 0);
  const [sending, setSending] = useState(false);
  const mails = useRef(resendAt > 0 ? 1 : 0); // 보낸 번. 두 번째부터는 이메일을 못 찾은 것이라 스팸함을 알려 줘요
  const send = async () => {
    if (sending) return;
    setSending(true);
    try {
      await (identity ? room.identityStart() : room.requestPasswordRecovery(email));
      const next = Date.now() + SIGNUP_CODE_RESEND_SEC * 1000;
      setResendAt(sentTo, next);
      setResend(next);
      setSent(true);
      mails.current += 1;
      go({ type: 'sent' });
    }
    catch (e) { go({ type: 'unsent', message: errorText(e) }); }
    finally { setSending(false); }
  };
  // 첫 걸음이 열리면 번호를 저절로 보내요. 방금 보낸 번호가 있으면 그 번호를 그대로 써요.
  useEffect(() => { if (codeBy && sent && !resendAtOf(sentTo)) send(); }, [!!codeBy]); // eslint-disable-line react-hooks/exhaustive-deps
  const submit = async (e, code = step.code) => {
    e?.preventDefault();
    setNextBad(false); // 앞에서 거절된 표시는 다시 누를 때마다 새로 정해요
    const bad = resetProblem({ email, temp: identity || temp, next, again }) || (next.length < min ? t('auth.login.pwMin', { n: min }) : '');
    if (bad) { setProblem(bad); return; }
    setBusy(true);
    setProblem('');
    try {
      await (identity ? room.identityFinish(code, next) : room.finishReset(email, temp, next, codeBy ? code : ''));
      setResendAt(sentTo, 0); // 쓴 번호는 다시 쓸 수 없어요
      onDone?.();
    }
    catch (err) {
      if (codeBy && codeRefused(err)) go({ type: 'refused', message: errorText(err) });
      else if (!codeBy && knownEmail && err?.code === 'reset_code_required') { setAsked(err.detail?.by || 'mail'); go({ type: 'refused', message: '' }); }
      else { setNextBad(passwordFieldOf(err) === 'next'); setProblem(blockedText(err, t, !identity) || errorText(err)); }
    }
    finally { setBusy(false); }
  };
  // 번호를 고쳐 넣은 것이면(비밀번호는 이미 정함) 다시 누르지 않아도 이어서 마쳐요.
  const [checking, setChecking] = useState(false);
  const checkShown = useShownWhile(checking);
  const typeCode = async (value) => {
    if (checking) return;
    go({ type: 'code', value });
    if (value.length < CODE_LEN) return;
    setChecking(true);
    try {
      await (identity ? room.identityCheck(value) : room.checkRecoveryCode(email, value).catch(passBlocked));
      go({ type: 'ok' });
      if (step.again && next.length >= min && next === again) submit(null, value);
    } catch (err) { go({ type: codeRefused(err) ? 'refused' : 'note', message: blockedText(err, t, !identity) || errorText(err) }); } finally { setChecking(false); }
  };
  if (codeBy && step.step === 'mail') {
    const mailed = codeBy === 'mail';
    const getCode = (e) => { e.preventDefault(); haptic('tap'); send(); };
    return (
      <Scr back onBack={onBack} step={<Step k={1} n={2} t={t('auth.login.tempStep', { n: 1, total: 2 })} />}>
        <h1>{t('auth.login.tempCheck')}</h1><p className="lead">{t(!mailed ? 'auth.login.tempOperator' : sent && !step.unsent ? 'auth.login.sentTo' : 'auth.login.tempWill', { email: maskEmail(email) })}</p>
        {sent ? (
          <div className="flds">
            <Code n={CODE_LEN} bare value={step.code} onChange={typeCode} label={t('mobile.auth.code8Label')} bad={!!step.bad} why={step.bad || step.unsent || step.note} resent={mailed && mails.current > 1}
              resend={checkShown ? <LoadingText text={t('auth.login.checking')} /> : <RetryButton disabled={sending || checking || wait > 0} onClick={send}>{wait > 0 ? t('auth.resendIn', { n: wait }) : t('auth.resend')}</RetryButton>} />
          </div>
        ) : (
          <form className="flds" noValidate onSubmit={getCode} onKeyDown={enterToNext}>
            {step.unsent ? <Err>{step.unsent}</Err> : null}
            <Go busy={sending} busyText={t('auth.recovery.sending')} disabled={sending}>{t('auth.getCode')}</Go>
          </form>
        )}
        {!mailed || !sent ? null : noMail ? <p className="m-note m-warn" role="status">{t('auth.login.mailLost')}</p>
          : <button type="button" className="m-link m-other" onClick={() => { haptic('tap'); setNoMail(true); }}>{t('auth.login.mailNone')}</button>}
      </Scr>
    );
  }
  return (
    <Scr back onBack={() => { setProblem(''); if (codeBy) go({ type: 'back' }); else onBack(); }} backDisabled={busy} step={codeBy ? <Step k={2} n={2} t={t('auth.login.tempStep', { n: 2, total: 2 })} /> : null}>
      <h1>{t('auth.login.resetTitle')}</h1>
      <form className="flds" noValidate onSubmit={submit} onKeyDown={enterToNext}>
        {knownEmail ? null : <Fld label={t('account.profile.email')}><input className="m-in" type="email" autoCapitalize="none" enterKeyHint="next" value={email} onChange={(e) => { setEmail(e.target.value); setProblem(''); }} /></Fld>}
        {knownTemp ? null : <Fld label={t('mobile.auth.tempPw')}><Pw autoComplete="current-password" enterKeyHint="next" value={temp} onChange={(e) => { setTemp(e.target.value); setProblem(''); }} /></Fld>}
        <Fld label={t('auth.newPassword')}><Pw {...field(!!problem && nextBad, 'm-reset-error')} autoFocus={!!codeBy} autoComplete="new-password" enterKeyHint="next" placeholder={t('auth.pwMinPh', { n: min })} value={next} onChange={(e) => { setNext(e.target.value); setNextBad(false); setProblem(''); }} /><Meter pw={next} min={min} email={email} /></Fld>
        <Fld label={t('auth.pwConfirm')}><Pw {...field(!!problem && next !== again, 'm-reset-error')} autoComplete="new-password" enterKeyHint="go" value={again} onChange={(e) => { setAgain(e.target.value); setProblem(''); }} /><Match a={next} b={again} /></Fld>
        {problem ? <Err id="m-reset-error">{problem}</Err> : null}
        {/* 정하면 생기는 일 한 줄(Mac 과 같음): 본인 확인은 메모와 봇 기억을 옮기므로 잃는 것이 없어요 */}
        <p className="m-note">{t(identity ? 'auth.login.otherOut' : 'auth.login.resetLost')}</p>
        <Go busy={busy} busyText={t(identity ? 'auth.recovery.processing' : 'auth.login.loggingIn')} disabled={busy || next.length < min || !again}>{t(identity ? 'account.login.change' : 'auth.login.login')}</Go>
      </form>
    </Scr>
  );
}

/** 닫힌 채널의 [본인 확인하기](routes.jsx identity): 채널 위로 밀려 들어오고 ‹로 채널에 돌아가요. 마치면 같은 계정의 새 로그인으로 이어지고 채널이 다시 열려요. */
export function IdentityScreen({ room, email, onBack }) {
  const [problem, setProblem] = useState('');
  const [health, setHealth] = useState(null);
  useEffect(() => { room.health().then(setHealth, () => {}); }, [room]);
  return <Reset room={room} email={email} identity health={{ resetCode: 'mail', passwordMin: health?.passwordMin }} problem={problem} setProblem={setProblem} onBack={onBack} onDone={onBack} />;
}

// 비밀번호 재설정(걸음은 lib/useRecovery.js 가 정하고 Mac 과 같아요). 한 화면에 할 일 하나.
function Recovery({ room, email, setEmail, health, notMe, onBack }) {
  const { t } = useT();
  const [acked, setAcked] = useState(false);
  const min = Number(health?.passwordMin) || 6;
  const r = useRecovery({
    api: {
      send: (address) => room.requestPasswordRecovery(address), check: (address, code) => room.checkRecoveryCode(address, code),
      start: (data) => room.deviceRecoveryStart(data), status: () => room.deviceRecoveryStatus(), cancel: () => room.deviceRecoveryCancel(),
      approved: () => room.deviceRecoveryFinish(), finish: (data) => room.finishPasswordRecovery(data),
    },
    server: room.serverUrl, first: email, pwMin: min, byDevice: health?.trustedDeviceRecovery === true, notMe, needEmail: t('auth.recovery.checkEmail'), say: (error) => blockedText(error, t, notMe) || errorText(error), onDone() {}, onExit: onBack,
  });
  const busy = !!r.busy;
  useEffect(() => { if (r.ask) setAcked(false); }, [r.ask]);
  const err = r.problem ? <Err id="m-recovery-error">{r.problem}</Err> : null;
  const submit = (fn) => (event) => { event.preventDefault(); if (!busy) { haptic('tap'); fn(); } };
  const resend = (size) => <RetryButton className={`btn ${size}`} disabled={busy || r.wait > 0} onClick={r.send}>{r.wait > 0 ? t('auth.resendIn', { n: r.wait }) : t('auth.resend')}</RetryButton>;
  const page = (children) => (
    <Scr key={r.approved ? 'approved' : r.ended || r.stage} back onBack={() => { haptic('tap'); r.back(); }} backDisabled={busy}
      step={r.step ? <Step k={r.step} n={r.steps} t={t('auth.login.tempStep', { n: r.step, total: r.steps })} /> : null}>
      {children}
      {/* 되살릴 수 없는 일이라 잃는 것을 보이고 확인해야 눌려요 */}
      <ConfirmSheet open={r.ask} onClose={r.closeAsk} title={t(r.bare ? 'auth.recovery.bareTitle' : r.byDevice ? 'auth.recovery.askTitle' : 'auth.recovery.askOnly')}
        confirm={t(r.bare ? 'auth.login.login' : 'auth.recovery.resetBtn')} danger disabled={!acked} onConfirm={r.sure}>
        <p className="m-note m-lost">{t('auth.login.resetLost')}</p>
        <label className="m-ack"><input type="checkbox" checked={acked} onChange={(e) => { haptic('select'); setAcked(e.target.checked); }} /><span>{t('auth.recovery.ack')}</span></label>
      </ConfirmSheet>
    </Scr>
  );
  if (r.stage === 'email') return page(<>
    <h1>{t('auth.recovery.title')}</h1>{notMe ? <p className="lead">{t('auth.recovery.mailToo')}</p> : null}
    <form className="flds" noValidate onSubmit={submit(r.send)} onKeyDown={enterToNext} aria-busy={busy}>
      <Fld label={t('auth.recovery.email')}><input {...field(r.emailBad, 'm-recovery-error')} type="email" autoComplete="username" inputMode="email" autoCapitalize="none" enterKeyHint="go" placeholder="name@example.com" value={r.email} onChange={(e) => { r.setEmail(e.target.value); setEmail(e.target.value); }} disabled={busy} required /></Fld>
      {err}
      <Go busy={r.busy === 'send'} busyText={t('auth.recovery.sending')} disabled={busy || !r.email.trim()}>{t('auth.getCode')}</Go>
    </form>
  </>);
  if (r.stage === 'code') return page(<>
    <h1>{t('auth.recovery.codeTitle')}</h1><p className="lead">{r.sentTo}</p>
    <form className="flds" noValidate onSubmit={submit(r.check)} onKeyDown={enterToNext} aria-busy={busy}>
      <Code n={CODE_LEN} bare value={r.code} onChange={r.typeCode} label={t('mobile.auth.code8Label')} bad={r.codeBad} why={r.problem} resent={r.resent}
        resend={r.busy === 'check' ? <LoadingText text={t('auth.login.checking')} /> : resend('sm')} />
      {r.code.length === CODE_LEN && !busy ? <Go>{t('auth.recovery.next')}</Go> : null}
    </form>
  </>);
  if (r.stage === 'password') return page(<>
    <h1>{t('auth.login.resetTitle')}</h1>
    <form className="flds" noValidate onSubmit={submit(r.choose)} onKeyDown={enterToNext} aria-busy={busy}>
      <Fld label={t('auth.newPassword')}><Pw {...field(r.passwordBad, 'm-recovery-error')} autoFocus autoComplete="new-password" enterKeyHint="go" minLength={min} placeholder={t('auth.pwMinPh', { n: min })} value={r.password} onChange={(e) => r.setPassword(e.target.value)} disabled={busy} required /><Meter pw={r.password} min={min} email={r.sentTo} /></Fld>
      {err}
      {r.straight ? <p className="m-note">{t('auth.login.otherOut')}</p> : null}
      <Go busy={busy} busyText={t('auth.recovery.processing')} disabled={busy || r.password.length < min}>{t(r.byDevice ? 'auth.recovery.next' : 'auth.recovery.resetBtn')}</Go>
    </form>
  </>);
  if (r.stage === 'device') return page(<>
    <h1>{t('auth.recovery.deviceTitle')}</h1>
    <DeviceChoice disabled={busy} onYes={() => { haptic('tap'); r.tell(); }} onNo={() => { haptic('tap'); r.skip(); }} />
    {busy ? <p className="rec-busy" role="status"><MSpin />{t('auth.recovery.processing')}</p> : null}
    {err}
  </>);
  if (r.ended) return page(<><h1>{t(`auth.recovery.${r.ended}Title`)}</h1><div className="flds">{err}{resend('primary lg wide')}</div></>);
  if (r.approved) return page(<>
    <h1>{t('auth.recovery.approvedTitle')}</h1>
    <form className="flds" noValidate onSubmit={submit(r.signIn)} onKeyDown={enterToNext} aria-busy={busy}>
      {/* 메모와 봇 기억이 함께 오지 않았으면 잃기 전에 멈춰요. 두 앱을 올리면 옮길 수 있어서 그것만 알려요 */}
      {r.bare ? <p className="m-note" role="status">{t('auth.recovery.bareWhy')}</p> : null}
      {err}
      <Go busy={busy} busyText={t('auth.login.loggingIn')}>{t('auth.login.login')}</Go>
    </form>
  </>);
  return page(<>
    <h1>{t('auth.recovery.waitTitle')}</h1>
    <WaitLine minutes={r.minutes} offline={r.offline} />
    {err}
    <div className="rec-acts">
      {r.canTell ? <button type="button" className="btn lg" disabled={busy || r.offline} onClick={() => { haptic('tap'); r.tell(); }}>{r.busy === 'ask' ? <MSpin /> : null}{t('auth.recovery.again')}</button> : null}
      {r.canSkip ? <button type="button" className="btn lg text" disabled={busy} onClick={() => { haptic('tap'); r.skip(); }}>{t('auth.recovery.noDevice')}</button>
        : r.blocked ? <p className="m-note center">{noDeviceText(r.blocked, t)}</p> : null}
    </div>
  </>);
}

import React, { useEffect, useReducer, useRef, useState } from 'react';
import { BusyButton, CodeInput, GlassPanel, LoadingText, Modal, RetryButton } from '../ui.jsx';
import { useShownWhile } from '../lib/loadPhase.js';
import { Icon } from '../lib/icons.jsx';
import { useT } from '../lib/i18n.jsx';
import { tSlots } from '../lib/tSlots.jsx';
import { externalLinkProps } from '../lib/externalLink.js';
import { BRAND_NAME, PUBLIC_SITE_ORIGIN } from '../../core/brand.mjs';
import { PASSWORD_MIN, passwordMinOf, passwordProblem } from '../../electron/passwordRule.mjs';
import { seenName } from '../../core/nameRule.mjs';
import { accountTone } from '../lib/format.js';
import { byPassword } from '../lib/notices.js';
import { useRecovery, useWait } from '../lib/useRecovery.js';
import { sentenceLines } from '../lib/lines.js';
import { SIGNUP_CODE_RESEND_SEC, passwordFieldOf, signupCodeError, signupFieldOf } from '../lib/org.js';
import { checkWaiting } from '../lib/authWait.js';
import { dropDraftsOf, hasDraftsOf, ownsDrafts } from '../lib/draftKey.js';
import { useSavedAccounts } from '../lib/savedAccounts.js';
import { faceOf } from '../lib/accountFaces.js';
import { photoNow } from '../lib/profiles.js';
import { enterToNext } from '../lib/enterNext.js';
import { blockedText, CODE_LEN, TEMP_START, codeRefused, maskEmail, noDeviceText, passBlocked, resendAtOf, setResendAt as keepResendAt, tempReset } from '../lib/tempReset.js';
import AppNotice from './AppNotice.jsx';
import DrawAhead from './DrawAhead.jsx';
import { Ico, Mark, Meter, Match, StepBar, SUPPORT_PATH } from './authParts.jsx';
import { DeviceChoice, WaitLine } from './recoveryParts.jsx';
import '../auth.css';

const PAGES = [['/support', 'support'], ['/privacy', 'privacy'], ['/terms', 'terms']]; // 이름표는 auth.page.<이름> 키
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const addressOf = (email) => email.trim().toLowerCase();
const hostOf = (url) => { try { return new URL(url).host; } catch { return String(url || ''); } };

// 줄바꿈이 있는 글(sentenceLines 결과)을 <br> 로 나눠 보여 줍니다.
const Lines = ({ text }) => String(sentenceLines(text) ?? '').split('\n').flatMap((line, i) => (i ? [<br key={`b${i}`} />, line] : [line]));
// 제목 위 자리: ‹ 뒤로와 단계 막대. 제목을 밀지 않게 제목 위 빈 곳에 놓아요(DM-32).
const Lead = ({ children }) => <div className="au-lead">{children}</div>;
const Back = ({ children, ...rest }) => <button type="button" className="au-back" {...rest}><Ico n="back" s={14} /><span>{children}</span></button>;
// flat: 안내 글을 문장마다 줄을 나누지 않고 한 단락(흐린 글)으로(로그인 끝 안내 등).
const Head = ({ title, sub, flat }) => <div className="au-head"><h1>{title}</h1>{sub ? <p>{flat ? sub : <Lines text={sub} />}</p> : null}</div>;
function Note({ tone = 'info', icon = 'info', children, onClose }) {
  const { t } = useT();
  return (
  <div className={`au-note ${tone}`} role="status"><Ico n={icon} s={15} /><span>{children}</span>
    {onClose && <button type="button" className="icon-btn" aria-label={t('auth.closeNote')} title={t('auth.closeNote')} onClick={onClose}><Ico n="x" s={13} /></button>}
  </div>
  );
}
function Err({ children, id }) {
  return <div className="au-err" role="alert" id={id}><Ico n="alert" s={14} /><span>{children}</span></div>;
}
// 사용이 중지된 계정 오류 아래 [문의하기 ↗]: 공식 웹 페이지의 문의하기를 브라우저로(아래 링크 줄과 같은 안전한 openExternal)
function ContactLink() {
  const { t } = useT();
  return <a className="au-link sm au-contact" {...externalLinkProps(PUBLIC_SITE_ORIGIN + SUPPORT_PATH, (url) => window.room.openExternal(url))}>{t('auth.login.contact')}<Ico n="out" s={12} /></a>;
}
// 서버에 닿지 못한 오류(연결 문제)는 폼 안 빨간 글 대신 앱 맨 위 안내 띠 한 줄로 알려요(다시 하는 것은 폼의 단추 하나). 빨간 글은 입력 잘못에만.
const CONN_NOTE = { offline: 'nav.app.conn.offline', server_busy: 'core.conn.busy', not_room_server: 'core.conn.notRoomServer' };
const connNoteOf = (error, t) => (error && CONN_NOTE[error.code] ? { kind: 'conn', tone: 'warn', text: t(CONN_NOTE[error.code]) } : null);
// 첫 자식이 입력칸이에요. 틀린 칸(bad)이면 빨간 테두리와 함께, 화면 읽기에도 틀린 칸이라고 알리고 까닭 글(why: Err 의 id)을 이어 줘요.
function Fld({ label, htmlFor, optional, aside, bad, why = 'auth-error', children }) {
  const { t } = useT();
  const [input, ...rest] = React.Children.toArray(children);
  return (
    <div className={`au-fld${bad ? ' au-bad' : ''}`}>
      <div className="au-lbl"><label htmlFor={htmlFor}>{label}{optional && <> <small>{t('ui.optional')}</small></>}</label>{aside}</div>
      {bad ? React.cloneElement(input, { 'aria-invalid': true, 'aria-describedby': why }) : input}{rest}
    </div>
  );
}
function PwInput({ id, value, onChange, show, onToggle, autoComplete, placeholder, autoFocus, disabled, minLength, ...aria }) {
  const { t } = useT();
  return (
    <div className="au-pw">
      <input id={id} className="input au-in" type={show ? 'text' : 'password'} autoComplete={autoComplete} placeholder={placeholder} autoFocus={autoFocus}
        value={value} onChange={onChange} disabled={disabled} minLength={minLength} spellCheck="false" {...aria} />
      <button type="button" className="icon-btn au-eye" title={show ? t('auth.hidePw') : t('auth.showPw')} aria-label={t('auth.showPw')} aria-pressed={show} disabled={disabled} onClick={onToggle}><Ico n={show ? 'eyeoff' : 'eye'} s={15} /></button>
    </div>
  );
}
const Go = ({ children, busy, busyText, enter, ...rest }) => (
  <BusyButton type="submit" className="btn primary lg au-go" busy={busy} busyText={busyText} {...rest}>{children}{enter && <> <span className="kbds"><span className="kbd">↵</span></span></>}</BusyButton>
);

// 왼쪽 소개 판: 장면(intro·mail·admin·device·net)에 따라 가운데가 바뀝니다. 그림일 뿐이라 눌러지지 않고, 장면 안 글씨는 모두 사전에서 와요(앱 언어를 따름).
// 장면은 처음 한 번만 차례로 나타나고(auth.css 의 au-* 움직임), 움직임 줄이기면 끝 모습으로 멈춰요.
function Brand({ scene = 'intro', serverUrl, info = {} }) {
  const { t } = useT();
  const host = hostOf(serverUrl);
  let stage;
  if (scene === 'mail') {
    const rec = info.kind === 'recovery';
    stage = (
      <>
        <p className="au-bcap"><Ico n="mail" s={14} />{t('auth.brand.mailCap')}</p>
        <div className="au-mc au-inbox" style={{ '--k': 0 }}>
          <div className="au-inh"><Ico n="mail" s={16} /><b>{t('auth.brand.inbox')}</b><small>{info.email}</small></div>
          <div className="au-inrow new"><i className="au-udot" /><Mark size={30} /><div className="grow"><div className="au-inl"><b>{BRAND_NAME}</b><span>{t('auth.brand.justNow')}</span></div><div className="au-insub">{rec ? t('mail.recoverySubject', { code: '•••• ••••' }) : t('mail.signupSubject', { code: '••• •••' })}</div></div></div>
          <div className="au-inrow old"><i className="au-udot off" />{rec ? <Mark size={30} /> : <span className="avatar tone1 au-ogv">{t('auth.brand.otherInitial')}</span>}
            <div className="grow"><div className="au-inl"><span>{rec ? BRAND_NAME : t('auth.brand.otherFrom')}</span><span>{rec ? t('auth.brand.lastWeek') : t('auth.brand.oneMinAgo')}</span></div><div className="au-insub">{rec ? t('mail.resetDoneSubject') : t('auth.brand.otherSubject')}</div></div></div>
          <div className="au-open">
            <div className="au-mailtop"><Mark size={20} /><b>{BRAND_NAME}</b><small>{t('auth.brand.mailTo', { email: info.email })}</small></div>
            <b className="au-mailsub">{rec ? t('mail.htmlRecoveryTitle') : t('mail.htmlSignupTitle')}</b>
            <span className="au-mailtxt">{rec ? t('auth.brand.mailBodyRecovery') : t('auth.brand.mailBodySignup')}</span>
            <span className="au-code">{rec ? '••••' : '•••'}<i />{rec ? '••••' : '•••'}</span>
          </div>
        </div>
      </>
    );
  } else if (scene === 'admin') {
    stage = (
      <>
        {info.who && <p className="au-bcap"><Ico n="shield" s={14} />{t('auth.brand.adminCap', { who: info.who })}</p>}
        <div className="au-mc au-adm" style={{ '--k': 0 }}>
          <div className="au-admh"><Ico n="userplus" s={14} /><b>{t('auth.brand.signupApproval')}</b><small>{t('auth.brand.oneWaiting')}</small></div>
          <div className="au-admrow"><span className={`avatar tone${info.tone ?? 3}`} style={{ width: 32, height: 32, fontSize: 13 }}>{(info.name || '?')[0]}</span>
            <div className="grow"><b>{info.name}</b><small>{info.email}{info.title ? ` · ${info.title}` : ''}</small></div>
            <span className="btn sm" aria-hidden="true">{t('ui.reject')}</span><span className="btn sm primary" aria-hidden="true">{t('ui.approve')}</span></div>
        </div>
        <div className="au-mc au-ghost au-g2" style={{ '--k': 1 }}><div className="au-admh"><Ico n="users" s={14} /><b>{t('auth.brand.userMgmt')}</b><small>{t('auth.brand.fiveMembers')}</small></div></div>
      </>
    );
  } else if (scene === 'device') { // 로그인된 기기에 실제로 뜨는 물음(DeviceAskBody)과 같은 글이에요
    stage = (
      <>
        <p className="au-bcap"><Ico n="device" s={14} />{t('auth.brand.deviceCap')}</p>
        <div className="au-mc au-dev" style={{ '--k': 0 }}>
          <div className="au-devbar"><span className="au-dots"><i /><i /><i /></span><span>{BRAND_NAME}</span></div>
          <div className="au-devin"><b>{t('settings.newDevice.ask')}</b><p>{t('settings.newDevice.askText')}</p></div>
          <div className="au-devact"><span className="btn sm danger" aria-hidden="true">{t('ui.reject')}</span><span className="btn sm primary" aria-hidden="true">{t('ui.approve')}</span></div>
        </div>
      </>
    );
  } else if (scene === 'net') {
    const off = info.offline;
    stage = (
      <>
        <div className={`au-net${off ? ' off' : ''}`}>
          <div className="au-nn"><Ico n="laptop" s={20} /><b>{t('auth.brand.thisMac')}</b><small>{t('auth.brand.internet')}</small></div><i className="au-nl"><em><Ico n="x" s={11} /></em></i>
          <div className="au-nn"><Ico n="server" s={20} /><b>{t('auth.brand.server')}</b><small>{host}</small></div>
        </div>
      </>
    );
  } else {
    // 대화가 차례로: 채널 말풍선 → 봇 입력 중 점 → 봇 답 → 작업 공간 할 일 체크
    stage = (
      <>
        <div className="au-mc au-c1" style={{ '--k': 0 }}><span className="au-lab"><Ico n="chat" s={14} />{t('auth.brand.sampleChannel')}</span>
          <div className="pv-msg au-m1"><span className="avatar tone2 au-av">{t('auth.brand.p1Init')}</span><div><div className="au-who"><b>{t('auth.brand.p1')}</b><small>{t('auth.brand.time1')}</small></div><p>{tSlots(t, 'auth.brand.sampleMsg1', { mention: <span className="mention">@{t('auth.brand.p2')}</span> })}</p></div></div>
          <div className="pv-msg au-m2"><span className="avatar tone1 au-av">{t('auth.brand.p2Init')}</span><div><div className="au-who"><b>{t('auth.brand.p2')}</b><small>{t('auth.brand.time2')}</small></div><p>{t('auth.brand.sampleMsg2')}</p></div></div></div>
        <div className="au-mc au-c2" style={{ '--k': 1 }}><span className="au-lab"><Ico n="bot" s={14} />{t('auth.brand.sampleBotLabel', { name: t('auth.brand.p2') })}</span>
          <div className="pv-msg"><span className="avatar bot au-av"><Ico n="bot" s={15} /></span><div><b>{t('auth.brand.sampleBotName', { name: t('auth.brand.p2') })}</b><div className="au-swap"><p className="au-typing"><i /><i /><i /></p><p className="au-lb">{t('auth.brand.sampleBotReply')}</p></div></div></div></div>
        <div className="au-mc au-c3" style={{ '--k': 2 }}><span className="au-lab"><Ico n="spark" s={14} />{t('auth.brand.workArea')}<span className="au-cnt"><span className="au-cn1">1/3</span><span className="au-cn2">2/3</span></span></span>
          <div className="stepl done"><span className="mk"><Ico n="check" s={13} /></span>{t('auth.brand.step1')}</div>
          <div className="stepl au-lc"><span className="mk"><i className="spin sm accent" aria-hidden="true" /><Ico n="check" s={13} /></span>{t('auth.brand.step2')}</div>
          <div className="stepl todo"><span className="mk" />{t('auth.brand.step3')}</div></div>
      </>
    );
  }
  return (
    <GlassPanel as="aside" tier="mid" className="au-brand rise" aria-label={t('auth.brand.about')}>
      <div className="au-bhead"><Mark size={30} /><b>{BRAND_NAME}</b></div>
      <div className="au-bstage" data-k={scene} aria-hidden="true">{stage}</div>
      <div className="au-btxt"><p className="au-bline">{t('auth.brand.lineA')}<br />{t('auth.brand.lineB')}</p>
        <div className="au-bfeat"><GlassPanel as="span" tier="soft"><Ico n="chat" s={14} />{t('auth.brand.featChannel')}</GlassPanel><GlassPanel as="span" tier="soft"><Ico n="bot" s={14} />{t('auth.brand.featBot')}</GlassPanel><GlassPanel as="span" tier="soft"><Ico n="spark" s={14} />{t('auth.brand.workArea')}</GlassPanel></div></div>
    </GlassPanel>
  );
}

// 틀: 흰 단색 바탕(--tray, 앱 안 화면과 같음) 위에 왼쪽 소개 판 + 오른쪽 폼 판(유리 카드) + 아래 링크(마우스를 올린 링크 뒤로 유리 렌즈가 따라가요).
// 화면을 오가도 같은 틀 안에서 카드만 바뀝니다.
// note: 연결 문제 안내 띠(앱 안 화면과 같은 AppNotice, 창 맨 위 가운데 알약). 다시 하는 것은 폼의 단추 하나예요(띠에는 단추 없음).
// over: 앱 위에 덮어 열림(닫기 X 없이 ‹ 로 돌아감) · onClose: 덮어 열리고 오른쪽 위에 닫기 X
function Shell({ scene, serverUrl, info, recovery, links = true, over = false, onClose, note, children }) {
  const { t } = useT();
  return (
    <div className={`auth au-shell drag${recovery ? ' recovery-screen' : ''}${onClose || over ? ' au-over' : ''}${over ? ' au-solo' : ''}`}>
      <AppNotice notice={note} className="no-drag" />
      {!over && <Brand scene={scene} serverUrl={serverUrl} info={info} />}{/* 로그인한 채 여는 화면(본인 확인·저장된 계정)에는 앱 소개를 두지 않아요 */}
      <GlassPanel as="main" tier="strong" className="au-main no-drag rise" style={{ '--rise-i': 1 }}>
        {onClose && <button type="button" className="icon-btn au-close" aria-label={t('common.close')} title={t('common.close')} onClick={onClose}><Ico n="x" s={16} /></button>}
        <div className="au-scroll">
          <div className="au-card"><div className="au-pane">{children}</div></div>
        {links && (
          <nav className="au-links" aria-label={t('auth.linksLabel')}>
            <span className="au-lens" aria-hidden="true" />
            {PAGES.map(([path, name], i) => (
              <a key={path} className={`k${i + 1}`} {...externalLinkProps(PUBLIC_SITE_ORIGIN + path, (url) => window.room.openExternal(url))}>{t(`auth.page.${name}`)}</a>
            ))}
          </nav>
        )}
        </div>
      </GlassPanel>
      {!over && <DrawAhead />}
    </div>
  );
}

// 이 Mac 에서 계정 빼기: 메인이 한 번 묻고, 빼면 그 계정으로 쓰던 글도 함께 지워요(로그아웃과 같게).
const removeAccount = async (a) => { if (await window.room.removeAccount(a.id, { drafts: hasDraftsOf(localStorage, a) }).catch(() => false) && ownsDrafts(localStorage, a)) dropDraftsOf(localStorage, a); };

// 로그인이 만료된 줄의 오른쪽 표시와, 화면 읽기 프로그램이 읽을 줄 이름(폰의 저장된 계정과 같은 모양)
const Relogin = () => <span className="pill warn">{useT().t('nav.app.acctRelogin')}</span>;
const pickLabel = (a, t) => (a.ended ? [a.name || a.email, a.email, t('nav.app.acctRelogin')].join(', ') : t('auth.saved.switchTo', { name: a.name || a.email }));
// 모든 계정이 같은 서버면 서버 주소는 보이지 않아요(다른 서버의 계정이 섞였을 때만 구분용)
const serversOf = (list) => new Set(list.map((a) => hostOf(a.serverUrl))).size;
const ServerLine = ({ url }) => (url ? <small className="au-srv"><Ico n="server" s={11} />{hostOf(url)}</small> : null);
// 이 Mac에 로그인해 둔 다른 계정(계정 전환으로 세워 둔 것): 줄 전체를 누르면 비밀번호 없이 그 계정으로, 로그인이 만료된 줄은 이메일을 채운 비밀번호 칸으로.
// × 는 마우스를 올릴 때만 보이고 이 Mac에서 뺍니다. 줄 안에 단추를 따로 두지 않아요.
// locked: 로그인하는 중(토큰과 열쇠가 바뀌는 중이라 고르지도 빼지도 못함)
// 저장된 계정의 얼굴: 켜 둔 동안 받아 둔 사진이 있으면 사진, 없으면 이름 첫 글자
function AccountFace({ a, size, font }) {
  const src = a.current ? photoNow(a.userId, a.name) : faceOf(a);
  return <span className={`avatar ${src ? 'photo' : `tone${accountTone(a)}`}`} style={{ width: size, height: size, fontSize: font }}>{src ? <img src={src} alt="" /> : String(a.name || a.email)[0]}</span>;
}

function SavedAccounts({ onSwitch, onGone, except = '', locked = false }) {
  const { t } = useT();
  const [all, load] = useSavedAccounts({ ask: true });
  const shown = (rows) => rows.filter((a) => !a.current && a.id !== except);
  const list = shown(all);
  if (!list.length || !onSwitch) return null;
  const manyServers = serversOf(all) > 1;
  return (
    <div className="au-saved saved-accounts no-drag">
      <div className="au-mini">{t('auth.saved.title')}</div>
      {list.map((a) => (
        <div key={a.id} className="au-acc saved-account">
          <BusyButton className="au-accpick saved-account-pick" disabled={locked} onClick={() => onSwitch(a)} aria-label={pickLabel(a, t)}>
            <AccountFace a={a} size={28} font={12} />
            <span className="grow"><b className="saved-account-name">{a.name || a.email}</b><small className="saved-account-sub">{a.email}</small>{manyServers && <ServerLine url={a.serverUrl} />}</span>
            {a.ended && <Relogin />}
          </BusyButton>
          <BusyButton className="icon-btn au-accx saved-account-remove" aria-label={t('auth.saved.removeLabel', { name: a.name || a.email })} title={t('auth.saved.remove')} disabled={locked} onClick={async () => { await removeAccount(a); const rows = await load(); if (rows && !shown(rows).length) onGone?.(); }}><Ico n="x" s={13} /></BusyButton>
        </div>
      ))}
    </div>
  );
}

function PasswordRecovery({ serverUrl, initialEmail, pwMin, trustedDeviceRecovery, keep = true, notMe = false, onBack, onLoggedIn, onScene }) {
  const { t } = useT();
  const [showPw, setShowPw] = useState(false);
  const [acked, setAcked] = useState(false);
  const room = window.room;
  const r = useRecovery({
    api: {
      send: (email) => room.recoveryStart(serverUrl, email), check: (email, code) => room.recoveryCheck(serverUrl, email, code),
      start: (data) => room.deviceRecoveryStart(serverUrl, data), status: () => room.deviceRecoveryStatus(), cancel: () => room.deviceRecoveryCancel(),
      approved: () => room.deviceRecoveryFinish(keep), finish: ({ email, code, newPassword }) => room.recoveryFinish(serverUrl, email, code, newPassword, keep),
    },
    server: serverUrl, first: initialEmail, pwMin, byDevice: trustedDeviceRecovery, notMe, needEmail: t('auth.recovery.checkEmail'), say: (error) => blockedText(error, t, notMe) || error.message, onDone: onLoggedIn, onExit: onBack,
  });
  const waiting = r.stage === 'wait' && !r.ended && !r.approved;
  useEffect(() => { onScene(waiting || r.stage === 'device' ? 'device' : r.stage === 'code' ? 'mail' : 'intro', { kind: 'recovery', email: r.sentTo }); }, [r.stage, waiting, r.sentTo]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (r.ask) setAcked(false); }, [r.ask]);
  const busy = !!r.busy;
  const err = r.problem ? <Err id="recovery-error"><Lines text={r.problem} /></Err> : null;
  const resend = (size) => <RetryButton className={`btn ${size} au-resend`} disabled={busy || r.wait > 0} onClick={r.send}>{r.wait > 0 ? t('auth.resendIn', { n: r.wait }) : t('auth.resend')}</RetryButton>;
  const submit = (fn) => (event) => { event.preventDefault(); if (!busy) fn(); };
  const backTo = r.ended ? t('auth.login.login') : { email: t('auth.login.login'), code: t('auth.changeEmail'), password: t('auth.recovery.code'), device: t('auth.newPassword'), wait: t('common.cancel') }[r.stage];
  return (
    <>
      <Lead><Back disabled={busy} onClick={r.back}>{backTo}</Back>{r.step > 0 && <StepBar n={r.step} total={r.steps} text={t('auth.login.tempStep', { n: r.step, total: r.steps })} />}</Lead>
      {r.stage === 'email' && <>
        <Head title={t('auth.recovery.title')} sub={notMe ? t('auth.recovery.mailToo') : ''} />
        <form className="au-form" noValidate onSubmit={submit(r.send)} onKeyDown={enterToNext}>
          <Fld label={t('auth.recovery.email')} htmlFor="recovery-email" bad={r.emailBad} why="recovery-error">
            <input id="recovery-email" className="input au-in" type="email" autoComplete="username" autoFocus spellCheck="false" value={r.email} onChange={(event) => r.setEmail(event.target.value)} disabled={busy} required />
          </Fld>
          {err}
          <Go busy={r.busy === 'send'} busyText={t('auth.recovery.sending')} disabled={busy || !r.email.trim()}>{t('auth.getCode')}</Go>
        </form>
      </>}
      {r.stage === 'code' && <>
        <Head title={t('auth.recovery.codeTitle')} sub={r.sentTo} flat />
        <form className="au-form" noValidate onSubmit={submit(r.check)} onKeyDown={enterToNext}>
          <div className="au-fld">
            <CodeInput id="recovery-code" length={CODE_LEN} value={r.code} onChange={r.typeCode} status={r.codeBad ? 'bad' : ''} autoFocus label={t('auth.parts.code', { n: CODE_LEN })} describedBy={r.problem ? 'recovery-error' : undefined} />
            {err}
            <div className="au-resendrow">{r.busy === 'check' ? <LoadingText text={t('auth.login.checking')} /> : resend('sm')}</div>
            {r.resent && <small className="au-hint">{t('auth.spam')}</small>}
          </div>
          {r.code.length === CODE_LEN && !busy && <Go>{t('auth.recovery.next')}</Go>}
        </form>
      </>}
      {r.stage === 'password' && <>
        <Head title={t('auth.login.resetTitle')} />
        <form className="au-form" noValidate onSubmit={submit(r.choose)} onKeyDown={enterToNext}>
          <Fld label={t('auth.newPassword')} htmlFor="recovery-password" bad={r.passwordBad} why="recovery-error">
            <PwInput id="recovery-password" autoComplete="new-password" autoFocus minLength={pwMin} placeholder={t('auth.pwMinPh', { n: pwMin })} value={r.password} show={showPw} onToggle={() => setShowPw(!showPw)}
              onChange={(event) => r.setPassword(event.target.value)} disabled={busy} />
            <Meter pw={r.password} min={pwMin} email={r.sentTo} />
          </Fld>
          {err}
          {r.straight && <p className="au-hint">{t('auth.login.otherOut')}</p>}
          <Go busy={busy} busyText={t('auth.recovery.processing')} disabled={busy || r.password.length < pwMin}>{t(r.byDevice ? 'auth.recovery.next' : 'auth.recovery.resetBtn')}</Go>
        </form>
      </>}
      {r.stage === 'device' && <>
        <Head title={t('auth.recovery.deviceTitle')} />
        <DeviceChoice disabled={busy} onYes={r.tell} onNo={r.skip} />
        {busy && <p className="au-status rec-busy" role="status"><i className="spin sm accent" aria-hidden="true" />{t('auth.recovery.processing')}</p>}
        {err}
      </>}
      {r.ended && <>
        <Head title={t(`auth.recovery.${r.ended}Title`)} />
        {err}
        {resend('primary lg au-go')}
      </>}
      {r.approved && <>
        <Head title={t('auth.recovery.approvedTitle')} />
        {/* 메모와 봇 기억이 함께 오지 않았으면 잃기 전에 멈춰요. 두 앱을 올리면 옮길 수 있어서 그것만 알려요 */}
        {r.bare && <Note tone="warn" icon="alert">{t('auth.recovery.bareWhy')}</Note>}
        {err}
        <form className="au-form" noValidate onSubmit={submit(r.signIn)} onKeyDown={enterToNext}><Go busy={busy} busyText={t('auth.login.loggingIn')}>{t('auth.login.login')}</Go></form>
      </>}
      {waiting && <>
        <Head title={t('auth.recovery.waitTitle')} />
        <WaitLine minutes={r.minutes} offline={r.offline} />
        {err}
        <div className="rec-acts">
          {r.canTell && <BusyButton className="btn lg" busy={r.busy === 'ask'} disabled={busy || r.offline} onClick={r.tell}>{t('auth.recovery.again')}</BusyButton>}
          {r.canSkip ? <button type="button" className="btn lg text" disabled={busy} onClick={r.skip}>{t('auth.recovery.noDevice')}</button>
            : r.blocked && <p className="au-hint c">{noDeviceText(r.blocked, t)}</p>}
        </div>
      </>}
      {r.ask && (
        // 되살릴 수 없는 일이라 빨강이고 키보드 지름길을 두지 않아요(결정 50)
        <Modal size="sm" centered icon={<Icon.Alert size={18} />} title={t(r.bare ? 'auth.recovery.bareTitle' : r.byDevice ? 'auth.recovery.askTitle' : 'auth.recovery.askOnly')} onClose={r.closeAsk}
          foot={<><span className="grow" /><button type="button" className="btn" onClick={r.closeAsk}>{t('common.cancel')}</button>
            <BusyButton className="btn danger-solid" disabled={!acked} why={t('common.need.check')} onClick={r.sure}>{t(r.bare ? 'auth.login.login' : 'auth.recovery.resetBtn')}</BusyButton></>}>
          <p className="au-lost">{t('auth.login.resetLost')}</p>
          <button type="button" className={`ck au-ack${acked ? ' on' : ''}`} aria-pressed={acked} onClick={() => setAcked(!acked)}>
            <span className="box"><svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" /></svg></span><span>{t('auth.recovery.ack')}</span></button>
        </Modal>
      )}
    </>
  );
}

// 남은 시간 글: 9:41
const mss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
/**
 * 인증번호로 본인 확인 → 새 비밀번호 정하기(lib/tempReset.js). 임시 비밀번호로 들어온 뒤와 닫힌 채널의 [본인 확인하기]가 같은 화면을 써요.
 * codeBy: 번호가 오는 곳 'mail'(이메일)·'operator'(메일을 쓰지 않아 서버를 운영하는 사람이 알려 줌)·''(번호를 받지 않는 옛 서버라 새 비밀번호 화면 한 장)
 * ask: 번호를 저절로 보내지 않고 [인증번호 받기]를 눌러 보내요.
 * start() · check(번호) · finish(새 비밀번호, 번호): 서버에 묻는 일. note(check 의 답): 정하면 생기는 일(없으면 내 메모와 봇 기억을 잃는다고 알림). onLock(true): 마치는 중이라 나갈 수 없음
 */
function ResetSteps({ shell, email, codeBy: given, pwMin, ask = false, start, check, finish, backTo, onBack, onLock, note, goText, busyText }) {
  const { t } = useT();
  const [asked, setAsked] = useState(''); // 서버 소식을 받지 못해 번호를 묻지 않았다가 서버가 달라고 한 때
  const codeBy = given || asked;
  const [temp, go] = useReducer(tempReset, TEMP_START);
  const sentTo = `${shell.serverUrl} ${email.trim().toLowerCase()}`;
  const [resendAt, setResendAt] = useState(() => resendAtOf(sentTo));
  const wait = useWait(resendAt);
  const [sent, setSent] = useState(!ask || resendAt > 0);
  const [sending, setSending] = useState(false);
  const mails = useRef(resendAt > 0 ? 1 : 0); // 보낸 번. 두 번째부터는 이메일을 못 찾은 것이라 스팸함을 알려 줘요
  const [checking, setChecking] = useState(false);
  const checkShown = useShownWhile(checking);
  const [seen, setSeen] = useState(null); // check 의 답
  const [noMail, setNoMail] = useState(false); // '이메일을 받을 수 없어요'를 눌러 어떻게 하면 되는지 보고 있음
  const [newPw, setNewPw] = useState('');
  const [newPw2, setNewPw2] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null); // { message, field }
  const bad = (f) => error?.field === f;

  async function send() {
    if (sending) return;
    setSending(true);
    try {
      await start();
      const until = Date.now() + SIGNUP_CODE_RESEND_SEC * 1000;
      keepResendAt(sentTo, until);
      setResendAt(until);
      setSent(true);
      mails.current += 1;
      go({ type: 'sent' });
    } catch (err) { go({ type: 'unsent', message: err.message }); } finally { setSending(false); }
  }
  // 첫 걸음이 열리면 번호를 저절로 보내요. 방금 보낸 번호가 있으면 그 번호를 그대로 써요.
  useEffect(() => { if (codeBy && !ask && !resendAtOf(sentTo)) send(); }, [!!codeBy]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save(e, code = temp.code) {
    e?.preventDefault();
    if (busy) return;
    if (newPw.length < pwMin) return setError({ message: t('auth.login.pwMin', { n: pwMin }), field: 'new' });
    if (newPw !== newPw2) return setError({ message: t('auth.pwDiffer'), field: 'new2' });
    setError(null);
    setBusy(true);
    onLock?.(true);
    try {
      await finish(newPw, codeBy ? code : '');
      keepResendAt(sentTo, 0); // 쓴 번호는 다시 쓸 수 없어요
    } catch (err) {
      if (codeBy && codeRefused(err)) go({ type: 'refused', message: err.message });
      else if (!codeBy && err.code === 'reset_code_required') { setAsked(err.detail?.by || 'mail'); go({ type: 'refused', message: '' }); }
      else setError({ message: blockedText(err, t, !ask) || err.message, field: passwordFieldOf(err) === 'next' ? 'new' : undefined });
    } finally {
      setBusy(false);
      onLock?.(false);
    }
  }
  // 번호를 고쳐 넣은 것이면(비밀번호는 이미 정함) 다시 누르지 않아도 이어서 마쳐요.
  async function typeCode(value) {
    if (checking) return;
    go({ type: 'code', value });
    if (value.length < CODE_LEN) return;
    setChecking(true);
    try {
      setSeen(await check(value));
      go({ type: 'ok' });
      if (temp.again && newPw.length >= pwMin && newPw === newPw2) save(null, value);
    } catch (err) { go({ type: codeRefused(err) ? 'refused' : 'note', message: blockedText(err, t, !ask) || err.message }); } finally { setChecking(false); }
  }

  if (codeBy && temp.step === 'mail') {
    const mailed = codeBy === 'mail';
    const why = temp.bad || temp.unsent || temp.note;
    const still = (e) => { e.preventDefault(); if (!sent) send(); }; // 번호 8자리를 다 넣으면 저절로 넘어가요
    return (
      <Shell {...shell} scene={mailed ? 'mail' : 'intro'} info={{ kind: 'recovery', email: maskEmail(email) }}>
        <Lead><Back onClick={onBack}>{backTo}</Back><StepBar n={1} total={2} text={t('auth.login.tempStep', { n: 1, total: 2 })} /></Lead>
        <Head title={t('auth.login.tempCheck')} sub={t(!mailed ? 'auth.login.tempOperator' : sent && !temp.unsent ? 'auth.login.sentTo' : 'auth.login.tempWill', { email: maskEmail(email) })} />
        <form className="au-form" noValidate onSubmit={still} onKeyDown={enterToNext}>
          {sent ? (
            <div className="au-fld">
              <CodeInput id="temp-code" length={CODE_LEN} value={temp.code} onChange={typeCode} status={temp.bad ? 'bad' : ''} autoFocus label={t('auth.parts.code', { n: CODE_LEN })} describedBy={why ? 'temp-code-error' : undefined} />
              {why && <Err id="temp-code-error"><Lines text={why} /></Err>}
              <div className="au-resendrow">{checkShown ? <LoadingText text={t('auth.login.checking')} />
                : <RetryButton className="btn sm au-resend" disabled={sending || checking || wait > 0} onClick={send}>{wait > 0 ? t('auth.resendIn', { n: wait }) : t('auth.resend')}</RetryButton>}</div>
              {mailed && mails.current > 1 && <small className="au-hint">{t('auth.spam')}</small>}
            </div>
          ) : (
            <>
              {why && <Err><Lines text={why} /></Err>}
              <Go busy={sending} busyText={t('auth.recovery.sending')} autoFocus>{t('auth.getCode')}</Go>
            </>
          )}
        </form>
        {mailed && sent && (noMail ? <p className="au-hint c" role="status">{t('auth.login.mailLost')}</p>
          : <div className="au-foot"><button type="button" className="au-link sm" onClick={() => setNoMail(true)}>{t('auth.login.mailNone')}</button></div>)}
      </Shell>
    );
  }
  return (
    <Shell {...shell} scene="intro">
      <Lead><Back disabled={busy} onClick={() => { setError(null); if (codeBy) go({ type: 'back' }); else onBack(); }}>{codeBy ? t('auth.login.tempCheck') : backTo}</Back>
        {codeBy && <StepBar n={2} total={2} text={t('auth.login.tempStep', { n: 2, total: 2 })} />}</Lead>
      <Head title={t('auth.login.resetTitle')} />
      <form className="au-form" noValidate onSubmit={save} onKeyDown={enterToNext}>
        <Fld label={t('auth.newPassword')} htmlFor="new-pw" bad={bad('new')}>
          <PwInput id="new-pw" autoComplete="new-password" autoFocus value={newPw} minLength={pwMin} placeholder={t('auth.pwMinPh', { n: pwMin })} show={showPw} onToggle={() => setShowPw(!showPw)} disabled={busy}
            onChange={(e) => { setNewPw(e.target.value); setError(null); }} />
          <Meter pw={newPw} min={pwMin} email={email} />
        </Fld>
        <Fld label={t('auth.pwConfirm')} htmlFor="new-pw2" bad={bad('new2')}>
          <PwInput id="new-pw2" autoComplete="new-password" value={newPw2} minLength={pwMin} show={showPw} onToggle={() => setShowPw(!showPw)} disabled={busy}
            onChange={(e) => { setNewPw2(e.target.value); setError(null); }} />
          <Match a={newPw} b={newPw2} />
        </Fld>
        {error && <Err id="auth-error"><Lines text={error.message} /></Err>}
        {/* 정하면 생기는 일 한 줄: 임시 비밀번호로 들어왔으면 잃는 것, 본인 확인이면 다른 기기의 로그아웃(note) */}
        <p className="au-hint">{note ? note(seen) : t('auth.login.resetLost')}</p>
        <Go busy={busy} busyText={busyText} disabled={newPw.length < pwMin || !newPw2}>{goText}</Go>
      </form>
    </Shell>
  );
}

/**
 * 닫힌 채널의 [본인 확인하기](앱 위에 덮어 열림): 로그인한 채 내 이메일로 번호를 받아 비밀번호를 새로 정해요. ‹(Esc)로 보던 채널에 돌아가요.
 * 마치면 같은 계정의 새 로그인으로 이어지고(App.jsx onAuthRenewed) 보던 채널이 다시 열려요. place: 돌아갈 채널 이름
 */
export function IdentityScreen({ serverUrl, email, place, roomId, onClose }) {
  const { t } = useT();
  const [pwMin, setPwMin] = useState(PASSWORD_MIN);
  const [locked, setLocked] = useState(false);
  useEffect(() => { window.room.serverInfo().then((info) => setPwMin(passwordMinOf(info))).catch(() => {}); }, []);
  useEffect(() => {
    if (locked) return undefined;
    const key = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [locked, onClose]);
  return (
    <ResetSteps shell={{ serverUrl, over: true, links: false }} email={email} codeBy="mail" pwMin={pwMin} ask backTo={place || t('common.close')} onBack={onClose} onLock={setLocked}
      start={() => window.room.identityStart()} check={(code) => window.room.identityCheck(code)} finish={(password, code) => window.room.identityFinish(code, password, roomId)}
      goText={t('account.login.change')} busyText={t('auth.recovery.processing')} note={(seen) => `${t('auth.login.otherOut')}${seen?.working ? ` ${t('auth.login.workStops')}` : seen?.unsure ? ` ${t('ai.chat.stopsMaybe')}` : ''}`} />
  );
}

// adding: 쓰던 계정을 세워 두고 온 것 { id, add } (add: [계정 추가]로 옴, 아니면 로그인이 끝난 계정을 다시 여는 것) · onCancelAdd: 쓰던 계정으로 돌아가기
export default function Auth({ serverUrl, lastEmail, notice, adding, onCancelAdd, onLoggedIn, onSwitchAccount, onSavedGone, onReopen }) {
  const { t } = useT();
  const [mode, setMode] = useState('login'); // login | signup | waiting(승인 대기) | reset(임시 비밀번호로 들어와 새 비밀번호 정하기) | recovery | noRecovery(메일 재설정을 쓰지 않는 서버)
  const [signupPolicy, setSignupPolicy] = useState(null); // 'approval' | 'open'
  // 새로 정하는 비밀번호의 최소 길이(방 서버가 알려 줌. 인터넷에 열린 서버는 더 김). 메인 프로세스도 같은 값으로 한 번 더 확인합니다.
  const [pwMin, setPwMin] = useState(PASSWORD_MIN);
  // 가입할 때 메일 인증번호가 필요한지(서버의 signupCode). 필요하면 첫 단계에서 번호를 받고 다음 단계에서 입력합니다.
  const [needCode, setNeedCode] = useState(false);
  const [canRecover, setCanRecover] = useState(false);
  const [notMe, setNotMe] = useState(false); // [내가 한 일이 아니에요]로 비밀번호를 새로 정하러 옴
  const [trustedDeviceRecovery, setTrustedDeviceRecovery] = useState(false);
  const [codeBy, setCodeBy] = useState(''); // 임시 비밀번호로 들어올 때 받아야 하는 번호가 어디로 오는지: 'mail'(이메일)·'operator'(메일을 쓰지 않아 서버를 운영하는 사람이 알려 줌)·''(번호를 받지 않는 옛 서버)
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(null); // 번호를 보낸 메일 { email, operator } (operator: 첫 계정이라 메일 대신 서버 로그에 남긴 번호)
  const [fixing, setFixing] = useState(false); // 번호를 받은 뒤 가입 정보로 돌아와 고치는 중. 방금 받은 번호는 그대로 둬요
  const [resendAt, setResendAt] = useState(0); // 다시 받을 수 있는 시각(ms)
  const [now, setNow] = useState(() => Date.now());
  const [resent, setResent] = useState(false); // 번호를 다시 받음(이메일을 못 찾은 것)
  const [sending, setSending] = useState(false);
  const [waitInfo, setWaitInfo] = useState(null); // { approvalBy }
  const [form, setForm] = useState({ email: lastEmail || '', name: '', title: '', password: '', password2: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null); // { message, code, field }
  const [showPw, setShowPw] = useState(false);
  const [rejected, setRejected] = useState(false); // 승인 대기 중 가입 신청이 받아들여지지 않음
  const [keep, setKeep] = useState(true); // 로그인 유지(끄면 앱을 끌 때 이 Mac 의 로그인을 지움)
  const [recScene, setRecScene] = useState({ scene: 'intro', info: {} }); // 비밀번호 재설정 화면이 왼쪽 면에 알리는 장면
  const [locked, setLocked] = useState(null); // 로그인 시도가 많아 막힘 { until(ms), span(ms) }: 서버가 알려 준 남은 초로 남은 시간 막대와 초 세기를 그림
  const readServer = async (alive = () => true) => {
    const info = await window.room.serverInfo();
    if (!alive()) return null;
    setSignupPolicy(info.signupApproval === false ? 'open' : 'approval');
    setPwMin(passwordMinOf(info));
    setNeedCode(info.signupCode === true);
    setCanRecover(info.accountRecovery === true);
    setTrustedDeviceRecovery(info.trustedDeviceRecovery === true);
    setCodeBy(info.resetCode || '');
    return info;
  };
  useEffect(() => {
    let alive = true;
    readServer(() => alive).catch(() => {});
    return () => { alive = false; };
  }, [serverUrl, mode]);
  const signup = mode === 'signup';
  const approval = signupPolicy === 'approval';
  const signupTitle = t(approval ? 'auth.login.applyTitle' : 'auth.login.signupBtn');
  const signupAction = t(approval ? 'auth.login.applyBtn' : 'auth.login.signupBtn');
  const waiting = mode === 'waiting';
  const resetting = mode === 'reset';
  const recovering = mode === 'recovery';
  const address = addressOf(form.email);
  const sentCodes = useRef(new Map()); // 번호를 보낸 주소마다 { operator, until }: 이메일을 고쳤다가 되돌리면 그 번호로 이어 가요
  const codeStep = signup && codeSent?.email === address && !fixing; // 가입 둘째 단계: 이 이메일로 받은 번호 입력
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
    setSignupPolicy(null);
    setWaitInfo(null);
    setPwMin(PASSWORD_MIN);
    setNeedCode(false);
    setCanRecover(false);
    setCode('');
    setCodeSent(null);
    sentCodes.current.clear();
    setResendAt(0);
    setRejected(false);
    setForm((f) => ({ ...f, password2: '' }));
  }, [serverUrl]);

  // 로그인 화면에서 저장된 계정을 눌렀는데 그 로그인이 끝나 있으면: 그 이메일을 채워 비밀번호만 넣게 해요.
  const shownEmail = useRef(lastEmail);
  const passwordFor = (email) => { setForm((f) => ({ ...f, email, password: '' })); setError(null); requestAnimationFrame(() => document.getElementById('password')?.focus()); };
  useEffect(() => {
    if (shownEmail.current === lastEmail) return;
    shownEmail.current = lastEmail;
    if (lastEmail) passwordFor(lastEmail);
  }, [lastEmail]);
  const pickAccount = async (a) => { const email = await onSwitchAccount(a.id); if (email) passwordFor(email); }; // 이미 그 이메일이 채워져 있어도 비밀번호 칸으로

  // 막힘 풀리기까지: 남은 시간을 1초마다 다시 세고, 끝나면 막힘 표시를 걷습니다.
  useEffect(() => {
    if (!locked) return undefined;
    const t = setInterval(() => { setNow(Date.now()); if (Date.now() >= locked.until) setLocked(null); }, 1000);
    return () => clearInterval(t);
  }, [locked]);
  // 막힘은 그 이메일에 대한 것: 이메일이 달라지면 남은 시간 표시를 지웁니다.
  useEffect(() => { if (locked && form.email.trim().toLowerCase() !== locked.email) setLocked(null); }, [form.email, locked]);
  // 다시 받기까지 남은 초: 기다리는 동안만 1초마다 다시 셉니다.
  const wait = Math.max(0, Math.ceil((resendAt - now) / 1000));
  useEffect(() => {
    if (resendAt <= Date.now()) return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [resendAt]);
  const emailOk = EMAIL.test(form.email.trim());
  // 서버가 거절한 까닭이 가입 정보의 칸이면 그 단계로 돌아가 표시해요(적은 글은 그대로)
  function refused(err) {
    const field = signupFieldOf(err);
    if (field && field !== 'code') { setFixing(true); requestAnimationFrame(() => document.getElementById(field)?.focus()); }
    setError({ message: signupCodeError(err), code: err.code, field });
  }
  async function sendCode() {
    if (sending) return false;
    if (!emailOk) { setError({ message: t('auth.login.needEmailForCode'), field: 'email' }); return false; }
    setError(null);
    const email = address; // 번호를 보내는 주소. 번호는 이 주소의 것이에요
    const sent = sentCodes.current.get(email);
    const show = ({ operator, until }) => { setCodeSent({ email, operator }); setCode(''); setResendAt(until); setNow(Date.now()); };
    if (!codeStep && sent?.until > Date.now()) { // 이 주소로 방금 받은 번호가 있으면 그 번호로 이어 가요
      if (codeSent?.email !== email) { show(sent); setResent(false); }
      setFixing(false);
      return false;
    }
    const until = () => Date.now() + SIGNUP_CODE_RESEND_SEC * 1000;
    setSending(true);
    try {
      const r = await window.room.signupCode(form.email.trim());
      const got = { operator: r?.by === 'operator', until: until() };
      sentCodes.current.set(email, got);
      show(got);
      setResent(codeStep);
      setFixing(addressOf(creds.current.email) !== email);
      return true;
    } catch (err) {
      if (err.code === 'too_many_codes' && sent) { // 앞에서 받은 번호가 아직 맞을 수 있어요: 다시 누르면 그 번호로
        sent.until = until();
        if (codeSent?.email === email) { setResendAt(sent.until); setNow(Date.now()); }
      }
      refused(err);
      return false;
    } finally {
      setSending(false);
    }
  }

  // 서버 소식을 읽지 못해 번호 없이 신청했다가 번호가 필요하다는 답을 받음: 소식을 다시 읽고 번호 단계로 이어 가요
  async function askCode() {
    const info = await readServer().catch(() => null);
    setNeedCode(true);
    const weak = info && passwordProblem(form.password, form.email, passwordMinOf(info));
    if (weak) setError({ message: t(weak.key, weak.params), field: 'password' });
    else await sendCode();
  }

  async function submit(e) {
    e.preventDefault();
    if (busy || sending) return;
    // 브라우저의 기본 말풍선 대신 우리 문구로 알려 줍니다.
    if (signup && !codeStep && !seenName(form.name)) return setError({ message: t('auth.login.needName'), field: 'name' });
    if (!form.email?.trim() || !form.password) return setError({ message: t('auth.login.needEmailPw'), field: form.email?.trim() ? 'password' : 'email' });
    if (signup && !codeStep && !EMAIL.test(form.email.trim())) return setError({ message: t('errors.bad_email'), field: 'email' });
    if (signup && form.password.length < pwMin) return setError({ message: t('auth.login.pwMin', { n: pwMin }), field: 'password' });
    const weak = signup && !codeStep && passwordProblem(form.password, form.email, pwMin); // 이메일과 같은 비밀번호 등: 번호를 보내기 전에
    if (weak) return setError({ message: t(weak.key, weak.params), field: 'password' });
    if (signup && !codeStep && form.password !== form.password2) return setError({ message: t('auth.pwDiffer'), field: 'password2' });
    // 가입 첫 단계: 번호가 필요한 서버는 메일로 번호를 보내고 다음 단계로
    if (signup && needCode && !codeStep) { await sendCode(); return; }
    if (signup && needCode && !/^\d{6}$/.test(code.trim())) return setError({ message: t('auth.login.need6'), field: 'code' });
    setError(null);
    setBusy(true);
    let signedUp = false;
    try {
      if (signup) {
        const r = await window.room.signup(form.email, form.name, form.password, form.title, needCode ? code.trim() : undefined);
        signedUp = true;
        sentCodes.current.delete(address); // 쓴 번호는 다시 쓸 수 없어요
        if (r.user.status !== 'active') {
          setWaitInfo({ approvalBy: r.user.approvalBy ?? r.approvalBy });
          return setMode('waiting');
        }
      }
      onLoggedIn(await window.room.login(form.email, form.password, keep));
    } catch (err) {
      // 승인 전에 로그인하면 오류로 두지 않고, 승인을 기다리는 화면으로 바꿉니다.
      if (err.code === 'pending') { setWaitInfo(err.detail || null); setMode('waiting'); }
      // 관리자가 재설정한 임시 비밀번호로 들어왔으면 새 비밀번호를 정하는 화면으로 바꿉니다.
      else if (err.code === 'locked' && Number(err.detail?.retryAfter) > 0 && !signup) { const span = Number(err.detail.retryAfter) * 1000; setNow(Date.now()); setLocked({ until: Date.now() + span, span, email: form.email.trim().toLowerCase() }); }
      else if (err.code === 'must_change') setMode('reset');
      // 가입은 됐는데 이어서 한 로그인만 실패했으면 로그인 화면으로 바꿉니다(가입 화면에서 다시 누르면 "이미 가입한 이메일"이 뜨므로).
      else if (signedUp) { setMode('login'); setCodeSent(null); setError({ message: t('auth.login.signedUp'), code: err.code }); }
      else if (signup && !needCode && err.code === 'bad_code') await askCode();
      else if (signup) refused(err);
      else setError({ message: err.message, code: err.code, field: ['bad_login', 'reset_expired'].includes(err.code) ? 'password' : undefined });
    } finally {
      setBusy(false);
    }
  }

  // 승인 대기: 5초마다 다시 확인해서 승인되면 바로 들어갑니다(화면에는 '○○ 관리자가 승인하면 자동으로 로그인돼요' 한 줄 + 도는 ↻).
  // 신청이 받아들여지지 않았으면 빨간 줄 대신 안내 상자로 알려요(무슨 일·할 수 있는 일 + 로그인 화면으로).
  useEffect(() => {
    if (!waiting || rejected) return undefined;
    let alive = true;
    const t = setInterval(async () => {
      const r = await checkWaiting(window.room, creds.current, keep);
      if (!alive) return;
      if (r.user) onLoggedIn(r.user);
      else if (r.error?.code === 'disabled') setRejected(true);
      else if (r.error) { setMode('login'); setError(r.error); }
    }, 5000);
    return () => { alive = false; clearInterval(t); };
  }, [waiting, rejected]);

  function switchMode(next) {
    // 승인을 기다리는 동안 다시 로그인해 보려고 들고 있던 비밀번호는 그 화면을 떠나면 지워요.
    if (waiting) setForm((f) => ({ ...f, password: '', password2: '' }));
    setMode(next);
    setError(null);
    setRejected(false);
    if (next !== 'signup') { setCodeSent(null); setCode(''); setResendAt(0); }
    setFixing(false);
  }

  function openRecovery(reported = false) {
    setNotMe(reported);
    if (!canRecover) { switchMode('noRecovery'); return; }
    setForm((state) => ({ ...state, password: '' }));
    setShowPw(false);
    switchMode('recovery');
  }

  const bad = (f) => error?.field === f;
  const base = { serverUrl };
  const connNote = connNoteOf(error, t); // 연결 문제는 맨 위 안내 띠로만(폼 안 빨간 글 없음)

  if (waiting) {
    const waitEmail = form.email.trim();
    const who = waitInfo?.approvalBy === 'org' ? t('auth.whoOrgAdmin') : waitInfo?.approvalBy === 'app' ? t('auth.login.whoAppAdmin') : '';
    return (
      <Shell {...base} scene={rejected ? 'intro' : 'admin'} info={{ name: form.name || waitEmail.split('@')[0], email: waitEmail, title: form.title, who, tone: 3 }}>
        {rejected ? (
          <>
            <Head title={t('auth.login.rejectedTitle')} />
            <Note><Lines text={t('auth.login.rejectedText')} /></Note>
          </>
        ) : <>
        <Head title={t('auth.login.waitTitle')} />
        <p className="au-status au-autolog" role="status"><i className="spin icon-spin" aria-hidden="true"><Ico n="refresh" s={14} /></i>{t('auth.login.waitNext', { who: who || t('auth.whoAdmin') })}</p>
        </>}
        <button type="button" className="btn lg au-full" onClick={() => switchMode('login')}>{t('auth.toLogin')}</button>
      </Shell>
    );
  }
  // 임시 비밀번호로 들어온 뒤의 두 걸음. 임시 비밀번호는 관리자도 알아서 인증번호까지 맞아야 해요.
  if (resetting) {
    return (
      <ResetSteps shell={base} email={form.email} codeBy={codeBy} pwMin={pwMin} backTo={t('auth.login.login')} onBack={() => switchMode('login')}
        start={() => window.room.recoveryStart(serverUrl, form.email.trim())} check={(code) => window.room.recoveryCheck(serverUrl, form.email.trim(), code).catch(passBlocked)}
        finish={async (password, code) => onLoggedIn(await window.room.resetFinish(form.email, form.password, password, code, keep))}
        goText={t('auth.login.login')} busyText={t('auth.login.loggingIn')} />
    );
  }
  if (mode === 'noRecovery') {
    // 메일 재설정을 쓰지 않는 서버: 왼쪽 위 ‹ 로그인 하나 + '비밀번호 재설정' 제목 아래 흐린 안내 한 줄(상자·큰 단추 없음).
    return (
      <Shell {...base} scene="intro">
        <Lead><Back onClick={() => switchMode('login')}>{t('auth.login.login')}</Back></Lead>
        <Head title={t('auth.recovery.title')} sub={t('auth.login.forgotNote')} flat />
      </Shell>
    );
  }
  if (recovering) {
    return (
      <Shell {...base} scene={recScene.scene} info={recScene.info} recovery>
        <PasswordRecovery serverUrl={serverUrl} initialEmail={form.email} pwMin={pwMin} trustedDeviceRecovery={trustedDeviceRecovery} keep={keep} notMe={notMe}
          onBack={() => switchMode('login')} onLoggedIn={onLoggedIn} onScene={(scene, info) => setRecScene({ scene, info })} />
      </Shell>
    );
  }

  return (
    <Shell {...base} scene={codeStep && !codeSent.operator ? 'mail' : 'intro'} info={{ kind: 'signup', email: codeSent?.email }} note={connNote}>
      {codeStep ? (
        <>
          <Lead><Back onClick={() => { setFixing(true); setError(null); }}>{t('auth.login.signupInfo')}</Back><StepBar n={2} total={2} /></Lead>
          <Head title={t(codeSent.operator ? 'auth.login.operatorTitle' : 'auth.login.checkTitle')} sub={t(codeSent.operator ? 'auth.login.operatorSub' : 'auth.login.sentTo', { email: codeSent.email })} />
          <form className="au-form" noValidate onSubmit={submit} onKeyDown={enterToNext}>
            <div className="au-fld"><div className="au-lbl"><label htmlFor="signup-code">{t(codeSent.operator ? 'auth.recovery.code' : 'auth.login.emailCode')}</label></div>
              <CodeInput id="signup-code" length={6} value={code} onChange={(v) => { setCode(v); setError(null); }} status={bad('code') ? 'bad' : ''} autoFocus disabled={busy} label={t('auth.login.code6')} describedBy={bad('code') ? 'auth-error' : undefined} />
              <div className="au-resendrow">{resent && !codeSent.operator && <small className="au-muted grow">{t('auth.spam')}</small>}<RetryButton className="btn sm au-resend" disabled={sending || wait > 0} onClick={sendCode}>{wait > 0 ? t('auth.resendIn', { n: wait }) : t('auth.resend')}</RetryButton></div></div>
            {error && !connNote && <Err id="auth-error"><Lines text={error.message} /></Err>}
            <Go busy={busy} busyText={t('auth.login.signingUp')} disabled={code.length !== 6}>{signupAction}</Go>
          </form>
        </>
      ) : (
        <>
          {(onCancelAdd || (signup && needCode)) && <Lead>{onCancelAdd && <Back disabled={busy} onClick={onCancelAdd}>{t('common.cancel')}</Back>}{signup && needCode && <StepBar n={1} total={2} />}</Lead>}
          {/* 가입은 단계 막대 + 제목만. 로그인이 끝난 까닭 같은 안내는 상자 없이 제목 아래 흐린 글 한 단락(부제 자리) */}
          <Head title={signup ? signupTitle : t(adding?.add ? 'auth.accounts.add' : 'auth.login.loginTitle')} sub={signup ? '' : notice} flat />
          {!signup && byPassword(notice) && <button type="button" className="au-link au-notme" disabled={busy} onClick={() => openRecovery(true)}>{t('alerts.notice.notMe')}</button>}
          {!signup && !adding?.add && <SavedAccounts onSwitch={onSwitchAccount && pickAccount} onGone={onSavedGone} except={adding?.id} locked={busy} />}
          {!signup && onReopen && <BusyButton className="btn wide" onClick={onReopen}>{t('nav.app.reopen')}</BusyButton>}
          <form className="au-form" noValidate onSubmit={submit} onKeyDown={enterToNext}>
            {signup && (
              <div className="au-two">
                <Fld label={t('auth.login.name')} htmlFor="name" bad={bad('name')}><input id="name" className="input au-in" autoComplete="name" autoFocus value={form.name} onChange={set('name')} maxLength={30} spellCheck="false" required /></Fld>
                <Fld label={t('auth.login.jobTitle')} htmlFor="title" optional><input id="title" className="input au-in" value={form.title} onChange={set('title')} placeholder={t('auth.login.jobPh')} maxLength={30} spellCheck="false" /></Fld>
              </div>
            )}
            <Fld label={t('auth.login.companyEmail')} htmlFor="email" bad={bad('email')}>
              <input id="email" className="input au-in" type="email" autoComplete="email" autoFocus={!signup && !form.email} value={form.email} onChange={set('email')} placeholder="name@company.com" spellCheck="false" required disabled={signup ? sending : !!locked}
                onBlur={() => { if (signup && form.email.trim() && !emailOk) setError({ message: t('errors.bad_email'), field: 'email' }); }} />
            </Fld>
            <Fld label={t('auth.login.password')} htmlFor="password" bad={bad('password')}
              aside={!signup && <button type="button" className="au-link sm" disabled={busy} onClick={() => openRecovery()}>{t('auth.login.forgot')}</button>}>
              <PwInput id="password" autoComplete={signup ? 'new-password' : 'current-password'} autoFocus={!signup && !!form.email} value={form.password} onChange={set('password')}
                minLength={signup ? pwMin : undefined} placeholder={signup ? t('auth.pwMinPh', { n: pwMin }) : undefined} show={showPw} onToggle={() => setShowPw(!showPw)} disabled={busy || (!signup && !!locked)} />
              {signup && <Meter pw={form.password} min={pwMin} email={form.email} />}
            </Fld>
            {signup && (
              <Fld label={t('auth.pwConfirm')} htmlFor="password2" bad={bad('password2')}>
                <PwInput id="password2" autoComplete="new-password" value={form.password2} onChange={set('password2')} show={showPw} onToggle={() => setShowPw(!showPw)} disabled={busy} />
                <Match a={form.password} b={form.password2} />
              </Fld>
            )}
            {!signup && (
              <div className="au-row">
                <button type="button" className={`ck au-keep${keep ? ' on' : ''}`} aria-pressed={keep} disabled={busy || !!locked} onClick={() => setKeep(!keep)}>
                  <span className="box"><svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" /></svg></span><span>{t('auth.login.keep')}</span></button>
              </div>
            )}
            {!signup && locked && (
              <div className="au-lockbox"><span className="au-lockic"><Ico n="lock" s={15} /></span>
                {/* 남은 시간은 흐린 단추가 아니라 읽히는 상자에(DP-112). 1초마다 읽지 않게 알림은 제목만 */}
                <div className="grow"><b role="alert">{t('auth.login.lockedTitle')}</b><span role="timer">{t('auth.login.retryIn', { time: mss(Math.max(0, Math.ceil((locked.until - now) / 1000))) })}</span>
                  <div className="au-drain"><span className="au-drainbar" style={{ '--p': `${Math.max(0, Math.min(100, ((locked.until - now) / locked.span) * 100))}%` }} /></div></div>
              </div>
            )}
            {error && !connNote && <Err id="auth-error"><Lines text={error.message} />{error.code === 'disabled' && <ContactLink />}</Err>}
            <Go busy={busy || sending} busyText={signup ? (needCode ? t('auth.recovery.sending') : t('auth.login.signingUp')) : t('auth.login.loggingIn')} enter={!signup && !locked} disabled={!!locked && !signup}>
              {signup ? (needCode ? t('auth.getCode') : signupAction) : t('auth.login.login')}
            </Go>
          </form>
          <div className="au-foot">
            {signup
              ? <span>{t('auth.login.haveAccount')} <button type="button" className="au-link" onClick={() => switchMode('login')}>{t('auth.login.login')}</button></span>
              : <span>{t('auth.login.firstTime')} <button type="button" className="au-link" onClick={() => switchMode('signup')}>{signupTitle}</button></span>}
          </div>
        </>
      )}
    </Shell>
  );
}

// 시작 화면(BootScreen)은 처음 그리는 묶음에 두려고 BootScreen.jsx 로 옮겼어요. 이 파일(로그인·가입)은 따로 받아요(App.jsx).
export { BootScreen } from './BootScreen.jsx';

// 저장된 로그인이 있는데 방 서버에 닿지 못할 때: 로그인 화면으로 보내지 않고, 연결될 때까지 앱이 되풀이해 연결해요(App.jsx).
// 세 번 넘게 실패하면 인터넷이 끊긴 것인지 서버가 답하지 않는 것인지 제목 하나로만 알려요. 몇 번째인지 같은 앱 속사정은 말하지 않아요.
export function ConnectScreen({ serverUrl, tries = 1, unread = false, onRetry, onSignOut }) {
  const { t } = useT();
  const off = unread || tries > 3; // unread: 서버가 아니라 이 Mac 에 저장된 로그인 정보를 읽지 못함
  return (
    <Shell scene="net" serverUrl={serverUrl} info={{ offline: off }} links={false}>
      {off ? <Head title={t(unread ? 'auth.connect.unread' : globalThis.navigator?.onLine === false ? 'auth.connect.noNet' : 'auth.connect.offTitle')} />
        : <><Head title={t('auth.connect.connecting')} /><p className="au-status" role="status" aria-label={t('auth.connect.connectingBtn')}><i className="spin sm accent" aria-hidden="true" /></p></>}
      <RetryButton className="btn primary lg au-go" busyText={unread ? '' : t('auth.connect.connectingBtn')} onClick={() => onRetry()}>{t('auth.connect.retryNow')}</RetryButton>
      <div className="au-foot"><BusyButton type="button" className="au-link" onClick={onSignOut}>{t('account.signOut')}</BusyButton></div>
    </Shell>
  );
}

// 계정 바꾸기: 이 Mac 에 로그인해 둔 계정 목록(앱 위에 덮어 열림). 줄을 누르면 비밀번호 없이 바꾸고(로그인이 만료된 계정은 로그인 화면으로), × 는 마우스를 올릴 때만.
export function AccountsScreen({ serverUrl, onClose, onSwitch, onAdd }) {
  const { t } = useT();
  const [list, load] = useSavedAccounts({ ask: true });
  useEffect(() => {
    const key = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  const manyServers = serversOf(list) > 1;
  return (
    <Shell over scene="intro" serverUrl={serverUrl} links={false} onClose={onClose}>
      <Head title={t('auth.accounts.title')} />
      <div className="au-accs saved-accounts">
        {list.map((a) => (
          <div key={a.id} className={`au-acc big saved-account${a.current ? ' cur' : ''}`}>
            <BusyButton className="au-accpick saved-account-pick" disabled={a.current} onClick={() => onSwitch(a.id, a.ended)} aria-label={pickLabel(a, t)}>
              <AccountFace a={a} size={34} font={14} />
              <span className="grow"><b className="saved-account-name">{a.name || a.email}</b><small className="saved-account-sub">{a.email}</small>
                {manyServers && <ServerLine url={a.serverUrl} />}</span>
              {a.current ? <span className="pill au-curp"><Ico n="check" s={11} />{t('auth.accounts.current')}</span> : a.ended ? <Relogin /> : null}
            </BusyButton>
            {!a.current && <BusyButton className="icon-btn au-accx saved-account-remove" aria-label={t('auth.saved.removeLabel', { name: a.name || a.email })} title={t('auth.saved.remove')} onClick={async () => { await removeAccount(a); await load(); }}><Ico n="x" s={13} /></BusyButton>}
          </div>
        ))}
      </div>
      <button type="button" className="au-addacc" onClick={onAdd}><span className="au-addic"><Ico n="plus" s={15} /></span><span className="grow">{t('auth.accounts.add')}</span><Ico n="chev" s={13} /></button>
    </Shell>
  );
}

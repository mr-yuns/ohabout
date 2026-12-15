import React, { useEffect, useRef, useState } from 'react';
import { Aurora, BusyButton, CodeInput, GlassPanel, Kbd, Modal } from '../ui.jsx';
import { Icon } from '../lib/icons.jsx';
import { useT } from '../lib/i18n.jsx';
import { tSlots } from '../lib/tSlots.jsx';
import { externalLinkProps } from '../lib/externalLink.js';
import { BRAND_NAME, PUBLIC_SITE_ORIGIN } from '../../core/brand.mjs';
import { PASSWORD_MIN, passwordMinOf } from '../../electron/passwordRule.mjs';
import { whenText, clock as fmtClock, handFormatted, intlLocale } from '../lib/format.js';
import { useDeviceRecovery } from '../lib/useDeviceRecovery.js';
import { sentenceLines } from '../lib/lines.js';
import { domainOf, SIGNUP_CODE_RESEND_SEC, signupCodeError } from '../lib/org.js';
import { checkWaiting } from '../lib/authWait.js';
import { Ico, Mark, Meter, Match, StepBar, Steps, SUPPORT_PATH } from './authParts.jsx';
import '../auth.css';

const PAGES = [['/support', 'support'], ['/privacy', 'privacy'], ['/terms', 'terms']]; // 이름표는 auth.page.<이름> 키
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// 시각 글: 한국어는 lib/format.js 의 clock(오전/오후 + 시:분)이고, 초가 필요한 곳만 ':초'를 덧붙입니다(다른 언어는 그 언어의 Intl 표기로 초까지).
const clock = (d = new Date(), locale = 'ko', seconds = false) => {
  if (!handFormatted(locale)) return d.toLocaleTimeString(intlLocale(locale), { hour: 'numeric', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) });
  return `${fmtClock(d.toISOString())}${seconds ? `:${String(d.getSeconds()).padStart(2, '0')}` : ''}`;
};
const hostOf = (url) => { try { return new URL(url).host; } catch { return String(url || ''); } };
const toneOf = (key) => [...String(key)].reduce((n, c) => (n + c.charCodeAt(0)) % 6, 0);

// 줄바꿈이 있는 글(sentenceLines 결과)을 <br> 로 나눠 보여 줍니다.
const Lines = ({ text }) => String(sentenceLines(text) ?? '').split('\n').flatMap((line, i) => (i ? [<br key={`b${i}`} />, line] : [line]));
const Head = ({ title, sub }) => <div className="au-head"><h1>{title}</h1>{sub ? <p><Lines text={sub} /></p> : null}</div>;
function Note({ tone = 'info', icon = 'info', children, onClose }) {
  const { t } = useT();
  return (
  <div className={`au-note ${tone}`} role="status"><Ico n={icon} s={15} /><span>{children}</span>
    {onClose && <button type="button" className="icon-btn" aria-label={t('auth.closeNote')} title={t('auth.closeNote')} onClick={onClose}><Ico n="x" s={13} /></button>}
  </div>
  );
}
function Err({ children, id, onRetry }) {
  const { t } = useT();
  return <div className="au-err" role="alert" id={id}><Ico n="alert" s={14} /><span>{children}</span>{onRetry && <button type="button" className="au-link sm au-retry" onClick={onRetry}>{t('common.retry')}</button>}</div>;
}
// 사용이 중지된 계정 오류 아래 [문의하기 ↗]: 공식 웹 페이지의 문의하기를 브라우저로(아래 링크 줄과 같은 안전한 openExternal)
function ContactLink() {
  const { t } = useT();
  return <a className="au-link sm au-contact" {...externalLinkProps(PUBLIC_SITE_ORIGIN + SUPPORT_PATH, (url) => window.room.openExternal(url))}>{t('auth.login.contact')}<Ico n="out" s={12} /></a>;
}
// 서버에 닿지 못한 오류는 [다시 시도]로 같은 요청을 한 번 더 보낼 수 있어요.
const RETRYABLE = ['offline', 'server_busy', 'not_room_server'];
function Fld({ label, htmlFor, optional, aside, bad, children }) {
  const { t } = useT();
  return (
    <div className={`au-fld${bad ? ' au-bad' : ''}`}>
      <div className="au-lbl"><label htmlFor={htmlFor}>{label}{optional && <> <small>{t('ui.optional')}</small></>}</label>{aside}</div>
      {children}
    </div>
  );
}
function PwInput({ id, value, onChange, show, onToggle, autoComplete, placeholder, autoFocus, disabled, minLength }) {
  const { t } = useT();
  return (
    <div className="au-pw">
      <input id={id} className="input au-in" type={show ? 'text' : 'password'} autoComplete={autoComplete} placeholder={placeholder} autoFocus={autoFocus}
        value={value} onChange={onChange} disabled={disabled} minLength={minLength} spellCheck="false" />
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
          <div className="au-inrow new"><i className="au-udot" /><Mark size={30} /><div className="grow"><div className="au-inl"><b>{BRAND_NAME}</b><span>{t('auth.brand.justNow')}</span></div><div className="au-insub">{rec ? t('mail.recoverySubject', { code: '•••• ••••' }) : t('mail.signupSubject', { code: '581820' })}</div></div></div>
          <div className="au-inrow old"><i className="au-udot off" />{rec ? <Mark size={30} /> : <span className="avatar tone1 au-ogv">{t('auth.brand.otherInitial')}</span>}
            <div className="grow"><div className="au-inl"><span>{rec ? BRAND_NAME : t('auth.brand.otherFrom')}</span><span>{rec ? t('auth.brand.lastWeek') : t('auth.brand.oneMinAgo')}</span></div><div className="au-insub">{rec ? t('mail.resetDoneSubject') : t('auth.brand.otherSubject')}</div></div></div>
          <div className="au-open">
            <div className="au-mailtop"><Mark size={20} /><b>{BRAND_NAME}</b><small>{t('auth.brand.mailTo', { email: info.email })}</small></div>
            <b className="au-mailsub">{rec ? t('mail.htmlRecoveryTitle') : t('mail.htmlSignupTitle')}</b>
            <span className="au-mailtxt">{rec ? t('auth.brand.mailBodyRecovery') : t('auth.brand.mailBodySignup')}</span>
            <span className="au-code">{rec ? '••••' : '581'}<i />{rec ? '••••' : '820'}</span>
          </div>
        </div>
      </>
    );
  } else if (scene === 'admin') {
    stage = (
      <>
        <p className="au-bcap"><Ico n="shield" s={14} />{info.who ? t('auth.brand.adminCap', { who: info.who }) : t('auth.login.waitTitle')}</p>
        <div className="au-mc au-adm" style={{ '--k': 0 }}>
          <div className="au-admh"><Ico n="userplus" s={14} /><b>{t('auth.brand.signupApproval')}</b><small>{t('auth.brand.oneWaiting')}</small></div>
          <div className="au-admrow"><span className={`avatar tone${info.tone ?? 3}`} style={{ width: 32, height: 32, fontSize: 13 }}>{(info.name || '?')[0]}</span>
            <div className="grow"><b>{info.name}</b><small>{info.email}{info.title ? ` · ${info.title}` : ''}</small></div>
            <span className="btn sm" aria-hidden="true">{t('ui.reject')}</span><span className="btn sm primary" aria-hidden="true">{t('ui.approve')}</span></div>
        </div>
        <div className="au-mc au-ghost au-g2" style={{ '--k': 1 }}><div className="au-admh"><Ico n="users" s={14} /><b>{t('auth.brand.userMgmt')}</b><small>{t('auth.brand.fiveMembers')}</small></div></div>
      </>
    );
  } else if (scene === 'device') {
    stage = (
      <>
        <p className="au-bcap"><Ico n="device" s={14} />{t('auth.brand.deviceCap')}</p>
        <div className="au-mc au-dev" style={{ '--k': 0 }}>
          <div className="au-devbar"><span className="au-dots"><i /><i /><i /></span><span>{t('auth.brand.deviceBar')}</span></div>
          <div className="au-devin"><span className="au-devic"><Ico n="lock" s={17} /></span><div><b>{t('auth.brand.newDevice')}</b><small>{t('auth.brand.justNow')} · {info.email}</small><p>{t('auth.brand.newDeviceText')}</p></div></div>
          <div className="au-devact"><span className="btn sm" aria-hidden="true">{t('ui.reject')}</span><span className="btn sm primary" aria-hidden="true">{t('ui.approve')}</span></div>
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
        <div className="au-mc au-netcard" style={{ '--k': 1 }}><Ico n="lock" s={14} /><span>{t('auth.brand.netCard')}</span></div>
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

// 틀: 오로라 바탕(로그인 전 화면에 한 번) 위에 왼쪽 소개 판 + 오른쪽 폼 판(유리 카드) + 아래 링크(마우스를 올린 링크 뒤로 유리 렌즈가 따라가요).
// 화면을 오가도 같은 틀 안에서 카드만 바뀝니다.
function Shell({ scene, serverUrl, info, recovery, links = true, under, onClose, children }) {
  const { t } = useT();
  return (
    <div className={`auth au-shell drag${recovery ? ' recovery-screen' : ''}${onClose ? ' au-over' : ''}`}>
      <Aurora />
      <Brand scene={scene} serverUrl={serverUrl} info={info} />
      <GlassPanel as="main" tier="strong" className="au-main no-drag rise" style={{ '--rise-i': 1 }}>
        {onClose && <button type="button" className="icon-btn au-close" aria-label={t('common.close')} title={t('common.close')} onClick={onClose}><Ico n="x" s={16} /></button>}
        <div className="au-scroll">
          {under}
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
    </div>
  );
}

// 이 Mac에 로그인해 둔 다른 계정(계정 전환으로 세워 둔 것): 누르면 비밀번호 없이 그 계정으로, × 로 이 Mac에서 뺍니다.
function SavedAccounts({ onSwitch }) {
  const { t } = useT();
  const [list, setList] = useState([]);
  const [expired, setExpired] = useState({});
  const load = () => window.room.accounts?.().then((r) => setList(Array.isArray(r) ? r.filter((a) => !a.current) : [])).catch(() => {});
  useEffect(() => { load(); window.room.accountsExpired?.().then((r) => setExpired(r || {})).catch(() => {}); }, []);
  if (!list.length || !onSwitch) return null;
  return (
    <div className="au-saved saved-accounts no-drag">
      <div className="au-mini">{t('auth.saved.title')}</div>
      {list.map((a) => (
        <div key={a.id} className="au-acc saved-account">
          <BusyButton className="au-accpick saved-account-pick" onClick={() => onSwitch(a.id)} aria-label={t('auth.saved.switchTo', { name: a.name || a.email })}>
            <span className={`avatar tone${a.tone ?? toneOf(a.id)}`} style={{ width: 28, height: 28, fontSize: 12 }}>{String(a.name || a.email)[0]}</span>
            <span className="grow"><b className="saved-account-name">{a.name || a.email}</b><small className="saved-account-sub">{a.email}</small></span>
            {expired[a.id] || a.expired ? <span className="au-pillbtn">{t('auth.saved.relogin')}</span> : <span className="au-pillbtn">{t('auth.saved.switch')}<Ico n="chev" s={12} /></span>}
          </BusyButton>
          <BusyButton className="icon-btn au-accx saved-account-remove" aria-label={t('auth.saved.removeLabel', { name: a.name || a.email })} title={t('auth.saved.remove')} onClick={async () => { await window.room.removeAccount(a.id).catch(() => {}); await load(); }}><Ico n="x" s={13} /></BusyButton>
        </div>
      ))}
    </div>
  );
}

function PasswordRecovery({ serverUrl, initialEmail, pwMin, trustedDeviceRecovery, keep = true, onBack, onLoggedIn, onScene }) {
  const { t } = useT();
  const [email, setEmail] = useState(initialEmail);
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [resendAfter, setResendAfter] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [pending, setPending] = useState('');
  const [problem, setProblem] = useState('');
  const [accountOnly, setAccountOnly] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const [ask, setAsk] = useState(false); // 로그인된 기기 없이 재설정 확인 창
  const [acked, setAcked] = useState(false);
  const device = useDeviceRecovery({
    start: data => window.room.deviceRecoveryStart(serverUrl, data),
    status: () => window.room.deviceRecoveryStatus(),
    cancel: () => window.room.deviceRecoveryCancel(),
  });
  const [codeBad, setCodeBad] = useState(false); // 서버가 재설정 번호를 거절하면 번호 칸에 오류를 표시해요.
  const fieldsLocked = !!pending || device.pending;
  useEffect(() => {
    if (!resendAfter) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    const end = setTimeout(() => setResendAfter(0), Math.max(0, resendAfter - Date.now()));
    return () => { clearInterval(timer); clearTimeout(end); };
  }, [resendAfter]);
  useEffect(() => { onScene(sentTo ? (device.pending ? 'device' : 'mail') : 'intro', { kind: 'recovery', email: sentTo }); }, [sentTo, device.pending]); // eslint-disable-line react-hooks/exhaustive-deps
  const wait = Math.max(0, Math.ceil((resendAfter - now) / 1000));

  async function request(event) {
    event?.preventDefault();
    if (pending || resendAfter) return;
    const address = (sentTo || email).trim();
    if (!EMAIL.test(address)) { setProblem(t('auth.recovery.checkEmail')); return; }
    setProblem('');
    setCodeBad(false);
    setPending('send');
    try {
      await window.room.recoveryStart(serverUrl, address);
      setSentTo(address);
      setCode('');
      setNow(Date.now());
      setResendAfter(Date.now() + SIGNUP_CODE_RESEND_SEC * 1000);
    } catch (error) { setProblem(error.message); }
    finally { setPending(''); }
  }

  // 확인 창이 열려 있고 알고 있다고 체크했으면 ⌘↵ 로도 재설정합니다.
  useEffect(() => {
    if (!ask || !acked) return undefined;
    const onKey = (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); setAsk(false); finish(null, true); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  async function finish(event, confirmed = false) {
    event?.preventDefault();
    if (pending || device.state === 'waiting') return;
    // 로그인된 기기 없이 재설정은 되돌릴 수 없으니, 이전 메시지를 볼 수 없을 수 있다는 것을 알고 있는지 먼저 확인합니다.
    if (accountOnly && !confirmed && !device.pending && password === repeat) { setAcked(false); setAsk(true); return; }
    if (password !== repeat && !device.pending) { setCodeBad(false); setProblem(t('auth.pwDiffer')); return; }
    setProblem('');
    setCodeBad(false);
    setPending('finish');
    try {
      if (device.state === 'approved') {
        const user = await window.room.deviceRecoveryFinish(keep);
        device.completed();
        onLoggedIn(user);
      } else if (trustedDeviceRecovery && !accountOnly) {
        await device.request({ email: sentTo, code, newPassword: password });
      } else onLoggedIn(await window.room.recoveryFinish(serverUrl, sentTo, code, password, keep));
    } catch (error) { setProblem(error.message); setCodeBad(error.code === 'bad_recovery_code'); }
    finally { setPending(''); }
  }

  function changeEmail() {
    setSentTo('');
    setCode('');
    setPassword('');
    setRepeat('');
    setProblem('');
    setCodeBad(false);
    setResendAfter(0);
  }

  const locked = device.pending;
  const approved = device.state === 'approved';
  const label = approved || accountOnly || !trustedDeviceRecovery ? t('auth.recovery.loginNewPw') : t('auth.recovery.askDevice');
  return (
    <>
      <Head title={t('auth.recovery.title')} sub={!sentTo ? t('auth.recovery.subSend') : device.state === 'waiting' ? t('auth.recovery.subWaiting') : ''} />
      {!sentTo ? (
        <form className="au-form" noValidate onSubmit={request}>
          {trustedDeviceRecovery && (
            <div className="au-row au-nodevice">
              <button type="button" className={`ck${accountOnly ? ' on' : ''}`} aria-pressed={accountOnly} disabled={!!pending} onClick={() => setAccountOnly(!accountOnly)}>
                <span className="box"><svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" /></svg></span><span>{t('auth.recovery.noDevice')}</span></button>
            </div>
          )}
          {accountOnly && <div className="au-note warn" role="note"><Ico n="alert" s={15} /><span><Lines text={t('auth.recovery.accountOnlyWarn')} /></span></div>}
          <Fld label={t('auth.recovery.email')} htmlFor="recovery-email" bad={!!problem}>
            <input id="recovery-email" className="input au-in" type="email" autoComplete="username" autoFocus spellCheck="false"
              value={email} onChange={(event) => { setEmail(event.target.value); setProblem(''); }} disabled={!!pending} required />
          </Fld>
          {problem && <Err><Lines text={problem} /></Err>}
          <Go busy={pending === 'send'} busyText={t('auth.recovery.sending')} disabled={!!pending || !email.trim()}>{t('auth.getCode')}</Go>
        </form>
      ) : (
        <form className="au-form" noValidate onSubmit={finish}>
          {locked ? (
            <>
              <div className="au-ro2"><div><small>{t('auth.recovery.account')}</small><b className="mono">{sentTo}</b></div><div><small>{t('auth.newPassword')}</small><b>{'•'.repeat(10)}</b></div></div>
              <Steps items={[['done', t('auth.recovery.stepSent'), t('auth.brand.justNow')],
                [approved ? 'done' : 'now', approved ? t('auth.recovery.stepApproved') : t('auth.recovery.stepApprove'), approved ? t('auth.brand.justNow') : t('auth.recovery.stepApproveSub')],
                [approved ? 'now' : 'todo', t('auth.recovery.loginNewPw'), t('auth.recovery.stepLoginSub')]]} />
            </>
          ) : (
            <>
              <div className="au-ro mono" aria-label={t('auth.recovery.codeEmail')}><Ico n="mail" s={14} />{sentTo}</div>
              <div className="au-fld">
                <div className="au-lbl"><label htmlFor="recovery-code">{t('auth.recovery.code')}</label>
                  <button type="button" className="au-link sm" disabled={fieldsLocked} onClick={changeEmail}>{t('auth.changeEmail')}</button></div>
                <CodeInput id="recovery-code" length={8} value={code} onChange={(v) => { setCode(v); setProblem(''); setCodeBad(false); }} status={codeBad ? 'bad' : ''} autoFocus disabled={fieldsLocked} label={t('auth.parts.code', { n: 8 })} describedBy={codeBad ? 'recovery-code-help recovery-code-error' : 'recovery-code-help'} />
                <div className="au-resendrow"><button type="button" className="au-link sm au-resend" disabled={fieldsLocked || !!resendAfter} onClick={() => request()}>{wait > 0 ? t('auth.resendIn', { n: wait }) : t('auth.resend')}</button></div>
                <small className="au-hint" id="recovery-code-help"><Lines text={t('auth.recovery.codeHelp')} /></small>
              </div>
              <div className="au-two">
                <Fld label={t('auth.newPassword')} htmlFor="recovery-password">
                  <PwInput id="recovery-password" autoComplete="new-password" minLength={pwMin} placeholder={t('auth.pwMinPh', { n: pwMin })} value={password} show={showPw} onToggle={() => setShowPw(!showPw)}
                    onChange={(event) => { setPassword(event.target.value); if (!codeBad) setProblem(''); }} disabled={fieldsLocked} />
                  <Meter pw={password} min={pwMin} />
                </Fld>
                <Fld label={t('auth.pwConfirm')} htmlFor="recovery-repeat">
                  <PwInput id="recovery-repeat" autoComplete="new-password" minLength={pwMin} value={repeat} show={showPw} onToggle={() => setShowPw(!showPw)}
                    onChange={(event) => { setRepeat(event.target.value); if (!codeBad) setProblem(''); }} disabled={fieldsLocked} />
                  <Match a={password} b={repeat} />
                </Fld>
              </div>
            </>
          )}
          {device.notice && (() => { const [tone, icon] = { approved: ['ok', 'check'], rejected: ['danger', 'x'], expired: ['warn', 'clock'] }[device.state] || ['info', 'device']; return <Note tone={tone} icon={icon}>{device.notice}</Note>; })()}
          {accountOnly && !locked && <div className="au-note warn" role="note"><Ico n="alert" s={15} /><span><Lines text={t('auth.recovery.accountOnlyWarn')} /></span></div>}
          {problem && <Err id={codeBad ? 'recovery-code-error' : undefined}><Lines text={problem} /></Err>}
          {device.state === 'waiting'
            ? <button type="submit" className="btn primary lg au-go" disabled><i className="spin sm" aria-hidden="true" />{t('auth.recovery.waitingBtn')}</button>
            : <Go busy={pending === 'finish'} busyText={t('auth.recovery.processing')}
              disabled={!!pending || (!locked && (code.length !== 8 || password.length < pwMin || !repeat))}>{label}</Go>}
          {locked ? <button type="button" className="au-link sm c" disabled={!!pending} onClick={() => { device.clear(); setProblem(''); }}>{t('auth.recovery.cancelRequest')}</button>
            : trustedDeviceRecovery && <button type="button" className="au-link sm c" disabled={!!pending} onClick={() => setAccountOnly(!accountOnly)}>{accountOnly ? t('auth.recovery.useDevice') : t('auth.recovery.noDevice')}</button>}
        </form>
      )}
      <div className="au-foot"><button type="button" className="au-link" disabled={!!pending} onClick={onBack}>{t('auth.toLogin')}</button></div>
      {ask && (
        <Modal size="sm" centered icon={<Icon.Alert size={18} />} title={t('auth.recovery.askTitle')} desc={t('auth.recovery.askDesc', { email: sentTo })} onClose={() => setAsk(false)}
          foot={<><span className="grow" /><button type="button" className="btn" onClick={() => setAsk(false)}>{t('common.cancel')}</button>
            <button type="button" className="btn danger-solid" disabled={!acked} onClick={() => { setAsk(false); finish(null, true); }}>{t('auth.recovery.resetBtn')} <Kbd keys="⌘↵" /></button></>}>
          <ul className="au-warn">
            <li><Icon.Exit size={15} /><span>{t('auth.recovery.askSignOut')}</span></li>
            <li><Icon.Lock size={15} /><span>{t('auth.recovery.askMessages')}</span></li>
            <li><Icon.People size={15} /><span>{t('auth.recovery.askRestore')}</span></li>
          </ul>
          <button type="button" className={`ck au-ack${acked ? ' on' : ''}`} aria-pressed={acked} onClick={() => setAcked(!acked)}>
            <span className="box"><svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" /></svg></span><span>{t('auth.recovery.ack')}</span></button>
        </Modal>
      )}
    </>
  );
}

export default function Auth({ serverUrl, lastEmail, notice, oldData, onLoggedIn, onSwitchAccount, onDeletionCheck }) {
  const { t } = useT();
  const [adoptError, setAdoptError] = useState('');
  const [mode, setMode] = useState('login'); // login | signup | waiting(승인 대기) | reset(임시 비밀번호로 들어와 새 비밀번호 정하기) | recovery | noRecovery(메일 재설정을 쓰지 않는 서버)
  const [newPw, setNewPw] = useState('');
  const [newPw2, setNewPw2] = useState('');
  const [resetInfo, setResetInfo] = useState(null); // 누가 언제 재설정했는지 { resetBy, resetAt, expiresAt } (임시 비밀번호가 맞을 때만 서버가 알려 줌)
  const [signupPolicy, setSignupPolicy] = useState(null); // 'approval' | 'open'
  const [orgs, setOrgs] = useState(false); // 회사(메일 도메인) 가입 방식을 따로 두는 서버
  // 새로 정하는 비밀번호의 최소 길이(방 서버가 알려 줌. 인터넷에 열린 서버는 더 김). 메인 프로세스도 같은 값으로 한 번 더 확인합니다.
  const [pwMin, setPwMin] = useState(PASSWORD_MIN);
  // 가입할 때 메일 인증번호가 필요한지(서버의 signupCode). 필요하면 첫 단계에서 번호를 받고 다음 단계에서 입력합니다.
  const [needCode, setNeedCode] = useState(false);
  const [canRecover, setCanRecover] = useState(false);
  const [trustedDeviceRecovery, setTrustedDeviceRecovery] = useState(false);
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(null); // 번호를 보낸 메일과 유효 시간 { email, minutes }
  const [resendAt, setResendAt] = useState(0); // 다시 받을 수 있는 시각(ms)
  const [now, setNow] = useState(() => Date.now());
  const [sending, setSending] = useState(false);
  const [waitInfo, setWaitInfo] = useState(null); // { approvalBy, orgAdminCandidate, emailVerified }
  const [form, setForm] = useState({ email: lastEmail || '', name: '', title: '', password: '', password2: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null); // { message, code, field }
  const [showPw, setShowPw] = useState(false);
  const [checking, setChecking] = useState(false); // 승인 대기: 지금 다시 확인하는 중
  const [rejected, setRejected] = useState(false); // 승인 대기 중 가입 신청이 받아들여지지 않음
  const [keep, setKeep] = useState(true); // 로그인 유지(끄면 앱을 끌 때 이 Mac 의 로그인을 지움)
  const [recScene, setRecScene] = useState({ scene: 'intro', info: {} }); // 비밀번호 재설정 화면이 왼쪽 면에 알리는 장면
  const [locked, setLocked] = useState(null); // 로그인 시도가 많아 막힘 { until(ms), span(ms) }: 서버가 알려 준 남은 초로 남은 시간 막대와 초 세기를 그림
  useEffect(() => {
    let alive = true;
    window.room.serverInfo().then((info) => {
      if (!alive) return;
      setSignupPolicy(info.signupApproval === false ? 'open' : 'approval');
      setOrgs(info.orgs === true);
      setPwMin(passwordMinOf(info));
      setNeedCode(info.signupCode === true);
      setCanRecover(info.accountRecovery === true);
      setTrustedDeviceRecovery(info.trustedDeviceRecovery === true);
    }).catch(() => {});
    return () => { alive = false; };
  }, [serverUrl, mode]);
  const signup = mode === 'signup';
  const approval = signupPolicy === 'approval';
  const signupTitle = t(approval ? 'auth.login.applyTitle' : 'auth.login.signupBtn');
  const signupAction = t(approval ? 'auth.login.applyBtn' : 'auth.login.signupBtn');
  // 부제는 서버의 가입 방식 그대로: 승인이 필요하면 신청, 아니면 바로 가입. 회사 메일은 회사가 정한 방식을 따른다는 것을 덧붙여요.
  const signupSub = `${t(approval ? 'auth.login.applySub' : 'auth.login.signupSub')}${orgs ? ` ${t('auth.login.orgSignupSub')}` : ''}`;
  const waiting = mode === 'waiting';
  const resetting = mode === 'reset';
  const recovering = mode === 'recovery';
  const codeStep = signup && !!codeSent; // 가입 둘째 단계: 메일로 받은 번호 입력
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
    setSignupPolicy(null);
    setWaitInfo(null);
    setOrgs(false);
    setPwMin(PASSWORD_MIN);
    setNeedCode(false);
    setCanRecover(false);
    setCode('');
    setCodeSent(null);
    setResendAt(0);
    setNewPw('');
    setNewPw2('');
    setRejected(false);
    setForm((f) => ({ ...f, password2: '' }));
  }, [serverUrl]);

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
  // 번호를 받은 뒤 메일을 바꾸면 그 번호는 쓸 수 없으므로 비웁니다(새 메일로 다시 받기).
  useEffect(() => {
    if (codeSent && codeSent.email !== form.email.trim().toLowerCase()) { setCodeSent(null); setCode(''); setResendAt(0); }
  }, [form.email]); // eslint-disable-line react-hooks/exhaustive-deps
  const emailOk = EMAIL.test(form.email.trim());
  async function sendCode() {
    if (sending || wait > 0) return false;
    if (!emailOk) { setError({ message: t('auth.login.needEmailForCode'), field: 'email' }); return false; }
    setError(null);
    setSending(true);
    try {
      const r = await window.room.signupCode(form.email.trim());
      const email = form.email.trim().toLowerCase();
      setCodeSent({ email, minutes: Math.max(1, Math.round((Number(r?.expiresInSec) || 600) / 60)) });
      setCode('');
      setResendAt(Date.now() + SIGNUP_CODE_RESEND_SEC * 1000);
      setNow(Date.now());
      return true;
    } catch (err) {
      if (err.code === 'too_many_codes') { setResendAt(Date.now() + SIGNUP_CODE_RESEND_SEC * 1000); setNow(Date.now()); }
      setError({ message: signupCodeError(err), code: err.code, field: 'email' });
      return false;
    } finally {
      setSending(false);
    }
  }

  async function submit(e) {
    e.preventDefault();
    if (busy || sending) return;
    // 브라우저의 기본 말풍선 대신 우리 문구로 알려 줍니다.
    if (signup && !codeStep && !form.name?.trim()) return setError({ message: t('auth.login.needName'), field: 'name' });
    if (!form.email?.trim() || !form.password) return setError({ message: t('auth.login.needEmailPw'), field: form.email?.trim() ? 'password' : 'email' });
    if (signup && !codeStep && !EMAIL.test(form.email.trim())) return setError({ message: t('errors.bad_email'), field: 'email' });
    if (signup && form.password.length < pwMin) return setError({ message: t('auth.login.pwMin', { n: pwMin }), field: 'password' });
    if (signup && !codeStep && form.password !== form.password2) return setError({ message: t('auth.pwDiffer'), field: 'password2' });
    // 가입 첫 단계: 번호가 필요한 서버는 메일로 번호를 보내고 다음 단계로
    if (signup && needCode && !codeSent) { await sendCode(); return; }
    if (signup && needCode && !/^\d{6}$/.test(code.trim())) return setError({ message: t('auth.login.need6'), field: 'code' });
    setError(null);
    setBusy(true);
    let signedUp = false;
    try {
      if (signup) {
        const r = await window.room.signup(form.email, form.name, form.password, form.title, needCode ? code.trim() : undefined);
        signedUp = true;
        if (r.user.status !== 'active') {
          setWaitInfo({ approvalBy: r.user.approvalBy ?? r.approvalBy, orgAdminCandidate: (r.user.orgAdminCandidate ?? r.orgAdminCandidate) === true, emailVerified: needCode });
          return setMode('waiting');
        }
      }
      onLoggedIn(await window.room.login(form.email, form.password, keep));
    } catch (err) {
      // 승인 전에 로그인하면 오류로 두지 않고, 승인을 기다리는 화면으로 바꿉니다.
      if (err.code === 'pending') { setWaitInfo(err.detail || null); setMode('waiting'); }
      // 인증번호가 틀렸거나 너무 자주 받음: 남은 횟수·기다릴 안내를 보여 줍니다.
      else if (!signedUp && ['bad_code', 'too_many_codes'].includes(err.code)) setError({ message: signupCodeError(err), code: err.code, field: 'code' });
      // 관리자가 재설정한 임시 비밀번호로 들어왔으면 새 비밀번호를 정하는 화면으로 바꿉니다.
      else if (err.code === 'locked' && Number(err.detail?.retryAfter) > 0 && !signup) { const span = Number(err.detail.retryAfter) * 1000; setNow(Date.now()); setLocked({ until: Date.now() + span, span, email: form.email.trim().toLowerCase() }); }
      else if (err.code === 'must_change') { setNewPw(''); setNewPw2(''); setResetInfo(err.detail || null); setMode('reset'); }
      // 가입은 됐는데 이어서 한 로그인만 실패했으면 로그인 화면으로 바꿉니다(가입 화면에서 다시 누르면 "이미 가입한 이메일"이 뜨므로).
      else if (signedUp) { setMode('login'); setCodeSent(null); setError({ message: t('auth.login.signedUp'), code: err.code }); }
      else setError({ message: err.message, code: err.code, field: !signup && ['bad_login', 'reset_expired'].includes(err.code) ? 'password' : undefined });
    } finally {
      setBusy(false);
    }
  }

  // 새 비밀번호 정하기: 임시 비밀번호(방금 로그인에 쓴 것)를 확인하고, 되면 바로 들어갑니다.
  async function finishReset(e) {
    e.preventDefault();
    if (busy) return;
    if (newPw.length < pwMin) return setError({ message: t('auth.login.pwMin', { n: pwMin }), field: 'new' });
    if (newPw !== newPw2) return setError({ message: t('auth.pwDiffer'), field: 'new2' });
    setError(null);
    setBusy(true);
    try {
      onLoggedIn(await window.room.resetFinish(form.email, form.password, newPw, keep));
    } catch (err) {
      setError({ message: err.message, code: err.code });
    } finally {
      setBusy(false);
    }
  }

  // 승인 대기: 5초마다 다시 확인해서(확인하는 동안 작은 스피너), 승인되면 바로 들어갑니다.
  // 신청이 받아들여지지 않았으면 빨간 줄 대신 안내 상자로 알려요(무슨 일·할 수 있는 일 + 로그인 화면으로).
  useEffect(() => {
    if (!waiting || rejected) return undefined;
    let alive = true;
    const t = setInterval(async () => {
      setChecking(true);
      const r = await checkWaiting(window.room, creds.current, keep);
      if (!alive) return;
      setChecking(false);
      if (r.user) onLoggedIn(r.user);
      else if (r.error?.code === 'disabled') setRejected(true);
      else if (r.error) { setMode('login'); setError(r.error); }
    }, 5000);
    return () => { alive = false; clearInterval(t); setChecking(false); };
  }, [waiting, rejected]);

  function switchMode(next) {
    setMode(next);
    setError(null);
    setRejected(false);
    if (next !== 'signup') { setCodeSent(null); setCode(''); setResendAt(0); }
  }

  function openRecovery() {
    if (!canRecover) { switchMode('noRecovery'); return; }
    setForm((state) => ({ ...state, password: '' }));
    setShowPw(false);
    switchMode('recovery');
  }

  const under = oldData && !recovering ? (
    <div className="au-under no-drag">
      <div className="au-old old-data-note" role="note"><Ico n="archive" s={16} />
        <span className="grow">{t('auth.login.oldData')}</span>
        <BusyButton className="btn sm" onClick={() => { setAdoptError(''); return window.room.adoptOldData().catch((e) => setAdoptError(e.message)); }}>{t('auth.login.adopt')}</BusyButton>
        {adoptError && <span className="au-olderr" role="alert"><Ico n="alert" s={13} /><Lines text={adoptError} /></span>}
      </div>
    </div>
  ) : null;
  const bad = (f) => error?.field === f;
  const base = { serverUrl, under };

  if (waiting) {
    const waitEmail = form.email.trim();
    const domain = domainOf(waitEmail);
    const who = waitInfo?.approvalBy === 'org' ? t('auth.whoOrgAdmin') : waitInfo?.approvalBy === 'app' ? t('auth.login.whoAppAdmin') : '';
    const sub = waitInfo?.orgAdminCandidate && domain ? t('auth.login.waitCandidate', { domain }) : t('auth.login.waitNext');
    return (
      <Shell {...base} scene="admin" info={{ name: form.name || waitEmail.split('@')[0], email: waitEmail, title: form.title, who, tone: 3 }}>
        {rejected ? (
          <>
            <Head title={t('auth.login.rejectedTitle')} />
            <Note><Lines text={t('auth.login.rejectedText')} /></Note>
          </>
        ) : <>
        <Head title={t('auth.login.waitTitle')} sub={sub} />
        <div className="au-wait" role="status"><span className="au-live" /><b>{waitEmail}</b>{checking ? <small><i className="spin sm" aria-hidden="true" />{t('auth.login.checking')}</small> : <small>{t('auth.login.every5')}</small>}</div>
        <div className="au-stepw"><Steps items={[
          ['done', t('auth.login.stepApplied')],
          ...(waitInfo?.emailVerified ? [['done', t('auth.login.stepEmail')]] : []),
          ['now', who ? t('auth.login.stepWho', { who }) : t('auth.login.stepPending')],
          ['todo', t('auth.login.stepStart'), t('auth.login.waitFirstTask')],
        ]} /></div>
        </>}
        <button type="button" className="btn lg au-full" onClick={() => switchMode('login')}>{t('auth.toLogin')}</button>
      </Shell>
    );
  }
  if (resetting) {
    return (
      <Shell {...base} scene="intro">
        <Head title={t('auth.login.resetTitle')} sub={t('auth.login.resetSub')} />
        <Note tone="warn" icon="shield"><Lines text={`${t('auth.login.resetWarn')}${resetInfo?.expiresAt ? ` ${t('auth.login.resetExpires', { when: whenText(resetInfo.expiresAt) })}` : ''}`} /></Note>
        <form className="au-form" noValidate onSubmit={finishReset}>
          <Fld label={t('auth.login.companyEmail')}><div className="au-ro mono">{form.email}</div></Fld>
          <Fld label={t('auth.newPassword')} htmlFor="new-pw" bad={bad('new')}>
            <PwInput id="new-pw" autoComplete="new-password" autoFocus value={newPw} minLength={pwMin} placeholder={t('auth.pwMinPh', { n: pwMin })} show={showPw} onToggle={() => setShowPw(!showPw)} disabled={busy}
              onChange={(e) => { setNewPw(e.target.value); setError(null); }} />
            <Meter pw={newPw} min={pwMin} />
          </Fld>
          <Fld label={t('auth.pwConfirm')} htmlFor="new-pw2" bad={bad('new2')}>
            <PwInput id="new-pw2" autoComplete="new-password" value={newPw2} minLength={pwMin} show={showPw} onToggle={() => setShowPw(!showPw)} disabled={busy}
              onChange={(e) => { setNewPw2(e.target.value); setError(null); }} />
            <Match a={newPw} b={newPw2} />
          </Fld>
          {error && <Err><Lines text={error.message} /></Err>}
          <Go busy={busy} busyText={t('auth.login.changing')} disabled={newPw.length < pwMin || !newPw2}>{t('auth.login.changeLogin')}</Go>
        </form>
        <div className="au-foot"><button type="button" className="au-link" onClick={() => switchMode('login')}>{t('auth.toLogin')}</button></div>
      </Shell>
    );
  }
  if (mode === 'noRecovery') {
    // 메일 재설정을 쓰지 않는 서버: 폰과 같은 '비밀번호 재설정' 화면에 안내 한 줄 + 로그인 화면으로.
    return (
      <Shell {...base} scene="intro">
        <Head title={t('auth.recovery.title')} />
        <Note><Lines text={t('auth.login.forgotNote')} /></Note>
        <button type="button" className="btn lg au-full" onClick={() => switchMode('login')}>{t('auth.toLogin')}</button>
      </Shell>
    );
  }
  if (recovering) {
    return (
      <Shell {...base} scene={recScene.scene} info={recScene.info} recovery>
        <PasswordRecovery serverUrl={serverUrl} initialEmail={form.email} pwMin={pwMin} trustedDeviceRecovery={trustedDeviceRecovery} keep={keep}
          onBack={() => switchMode('login')} onLoggedIn={onLoggedIn} onScene={(scene, info) => setRecScene({ scene, info })} />
      </Shell>
    );
  }

  return (
    <Shell {...base} scene={codeStep ? 'mail' : 'intro'} info={{ kind: 'signup', email: codeSent?.email }}>
      {codeStep ? (
        <>
          {needCode && <StepBar n={2} total={2} />}
          <button type="button" className="au-back" onClick={() => { setCodeSent(null); setCode(''); setResendAt(0); setError(null); }}><Ico n="back" s={14} />{t('auth.login.signupInfo')}</button>
          <Head title={t('auth.login.checkTitle')} sub={t('auth.login.sentTo', { email: codeSent.email, minutes: codeSent.minutes })} />
          <form className="au-form" noValidate onSubmit={submit}>
            <div className="au-fld"><div className="au-lbl"><label htmlFor="signup-code">{t('auth.login.emailCode')}</label><small className="au-muted">{t('auth.login.pasteOk')}</small></div>
              <CodeInput id="signup-code" length={6} value={code} onChange={(v) => { setCode(v); setError(null); }} status={bad('code') ? 'bad' : ''} autoFocus disabled={busy} label={t('auth.login.code6')} describedBy={bad('code') ? 'signup-code-error' : undefined} />
              <div className="au-resendrow"><button type="button" className="au-link sm au-resend" disabled={sending || wait > 0} onClick={sendCode}>{wait > 0 ? t('auth.resendIn', { n: wait }) : t('auth.resend')}</button></div></div>
            {error && <Err id={bad('code') ? 'signup-code-error' : undefined}><Lines text={error.message} /></Err>}
            <Go busy={busy} busyText={t('auth.login.signingUp')} disabled={code.length !== 6}>{signupAction}</Go>
            {orgs && <small className="au-hint c">{t('auth.login.domainCodeHint')}</small>}
            <button type="button" className="au-link sm c" onClick={() => { setCodeSent(null); setCode(''); setResendAt(0); setError(null); }}>{t('auth.changeEmail')}</button>
          </form>
        </>
      ) : (
        <>
          {signup && needCode && <StepBar n={1} total={2} />}
          <Head title={signup ? signupTitle : t('auth.login.loginTitle')} sub={signup ? signupSub : t('auth.login.loginSub')} />
          {!signup && notice && <Note><Lines text={notice} /></Note>}
          {!signup && <SavedAccounts onSwitch={onSwitchAccount} />}
          {!signup && onDeletionCheck && <BusyButton className="btn wide" onClick={onDeletionCheck}>{t('account.deletion.checkResult')}</BusyButton>}
          <form className="au-form" noValidate onSubmit={submit}>
            {signup && (
              <div className="au-two">
                <Fld label={t('auth.login.name')} htmlFor="name" bad={bad('name')}><input id="name" className="input au-in" autoComplete="name" autoFocus value={form.name} onChange={set('name')} maxLength={30} spellCheck="false" required /></Fld>
                <Fld label={t('auth.login.jobTitle')} htmlFor="title" optional><input id="title" className="input au-in" value={form.title} onChange={set('title')} placeholder={t('auth.login.jobPh')} maxLength={30} spellCheck="false" /></Fld>
              </div>
            )}
            <Fld label={t('auth.login.companyEmail')} htmlFor="email" bad={bad('email')}>
              <input id="email" className="input au-in" type="email" autoComplete="email" autoFocus={!signup && !form.email} value={form.email} onChange={set('email')} placeholder="name@company.com" spellCheck="false" required disabled={!signup && !!locked}
                onBlur={() => { if (signup && form.email.trim() && !emailOk) setError({ message: t('errors.bad_email'), field: 'email' }); }} />
            </Fld>
            <Fld label={t('auth.login.password')} htmlFor="password" bad={bad('password')}
              aside={!signup && <button type="button" className="au-link sm" disabled={busy} onClick={openRecovery}>{t('auth.login.forgot')}</button>}>
              <PwInput id="password" autoComplete={signup ? 'new-password' : 'current-password'} autoFocus={!signup && !!form.email} value={form.password} onChange={set('password')}
                minLength={signup ? pwMin : undefined} placeholder={signup ? t('auth.pwMinPh', { n: pwMin }) : undefined} show={showPw} onToggle={() => setShowPw(!showPw)} disabled={busy || (!signup && !!locked)} />
              {signup && <Meter pw={form.password} min={pwMin} />}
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
                <small className="au-muted grow">{keep ? t('auth.login.keepOn') : t('auth.login.keepOff')}</small>
              </div>
            )}
            {!signup && locked && (
              <div className="au-lockbox" role="alert"><span className="au-lockic"><Ico n="lock" s={15} /></span>
                <div className="grow"><b>{t('auth.login.lockedTitle')}</b><span>{t('auth.login.lockedSub')}</span>
                  <div className="au-drain"><span className="au-drainbar" style={{ '--p': `${Math.max(0, Math.min(100, ((locked.until - now) / locked.span) * 100))}%` }} /></div></div>
              </div>
            )}
            {error && <Err onRetry={!signup && RETRYABLE.includes(error.code) ? () => submit({ preventDefault() {} }) : undefined}><Lines text={error.message} />{error.code === 'disabled' && <ContactLink />}</Err>}
            <Go busy={busy || sending} busyText={signup ? (needCode ? t('auth.recovery.sending') : t('auth.login.signingUp')) : t('auth.login.loggingIn')} enter={!signup && !locked} disabled={!!locked && !signup}>
              {signup ? (needCode ? t('auth.getCode') : signupAction) : locked ? (() => { const s = Math.max(0, Math.ceil((locked.until - now) / 1000)); return t('auth.login.retryIn', { time: `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }); })() : t('auth.login.login')}
            </Go>
            {signup && needCode && <small className="au-hint c"><Ico n="mail" s={12} />{t('auth.login.nextStep')}</small>}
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

// 앱을 켜고 저장된 로그인을 확인하는 동안: 로고와 이름, 1초가 넘으면 안내 글. 창 끌기 영역과 바탕은 로그인 화면과 같아요.
export function BootScreen() {
  const { t } = useT();
  const [slow, setSlow] = useState(false);
  useEffect(() => { const timer = setTimeout(() => setSlow(true), 1200); return () => clearTimeout(timer); }, []);
  return (
    <div className="auth au-boot drag" aria-busy="true">
      <Aurora />
      <GlassPanel tier="strong" className="au-bootc rise" role="status">
        <span className="au-ring"><Mark size={64} /></span><b>{BRAND_NAME}</b>
        <div className="au-bootbar"><i /></div>
        {slow ? <small><i className="spin sm" aria-hidden="true" />{t('auth.boot.checking')}</small> : <small aria-hidden="true">&nbsp;</small>}
      </GlassPanel>
    </div>
  );
}

// 저장된 로그인이 있는데 방 서버에 닿지 못할 때: 로그인 화면으로 보내지 않고, 연결될 때까지 기다립니다.
// 세 번 넘게 실패하면 까닭을 알려 주는 안내로 바뀝니다.
export function ConnectScreen({ serverUrl, tries = 1, onRetry, onOtherAccount }) {
  const { t, locale } = useT();
  const off = tries > 3;
  const [last, setLast] = useState(() => new Date());
  useEffect(() => { setLast(new Date()); }, [tries]);
  const host = hostOf(serverUrl);
  const clockSec = clock(last, locale, true);
  return (
    <Shell scene="net" serverUrl={serverUrl} info={{ offline: off }} links={false}>
      {off ? (
        <>
          <Head title={t('auth.connect.offTitle')} sub={t('auth.connect.offSub')} />
          <ul className="au-why">
            <li><Ico n="wifi" s={16} /><div><b>{t('auth.connect.net')}</b><small>{t('auth.connect.netSub')}</small></div></li>
            <li><Ico n="server" s={16} /><div><b>{t('auth.connect.maint')}</b><small>{t('auth.connect.maintSub', { host })}<br />{t('auth.connect.askAdmin')}</small></div></li>
          </ul>
          <div className="au-tries"><Ico n="clock" s={13} /><span className="au-trytxt">{t('auth.connect.tries', { n: tries, time: clockSec })}</span></div>
        </>
      ) : (
        <>
          <Head title={t('auth.connect.connecting')} />
          <p className="au-status" role="status"><i className="spin sm accent" aria-hidden="true" />{t('auth.connect.checkNet')}</p>
          <div className="au-tries"><Ico n="refresh" s={13} /><span className="au-trytxt">{t('auth.connect.every3', { n: tries })}</span></div>
        </>
      )}
      <BusyButton className="btn primary lg au-go" busyText={t('auth.connect.connectingBtn')} onClick={() => onRetry()}>{t('auth.connect.retryNow')}</BusyButton>
      <div className="au-foot"><BusyButton type="button" className="au-link" onClick={onOtherAccount}>{t('account.signOut')}</BusyButton></div>
    </Shell>
  );
}

// 계정 바꾸기: 이 Mac 에 로그인해 둔 계정 목록(앱 위에 덮어 열림). 누르면 비밀번호 없이 바꾸고, 로그인이 끝난 계정은 "다시 로그인".
export function AccountsScreen({ serverUrl, onClose, onSwitch, onAdd }) {
  const { t } = useT();
  const [list, setList] = useState([]);
  const [expired, setExpired] = useState({});
  const load = () => window.room.accounts?.().then((r) => setList(Array.isArray(r) ? r : [])).catch(() => {});
  useEffect(() => { load(); window.room.accountsExpired?.().then((r) => setExpired(r || {})).catch(() => {}); }, []);
  useEffect(() => {
    const key = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  // 모든 계정이 같은 서버면 서버 주소는 보이지 않아요(다른 서버의 계정이 섞였을 때만 구분용으로 보여요)
  const manyServers = new Set(list.map((a) => hostOf(a.serverUrl))).size > 1;
  return (
    <Shell scene="intro" serverUrl={serverUrl} links={false} onClose={onClose}>
      <Head title={t('auth.accounts.title')} sub={t('auth.accounts.sub')} />
      <div className="au-accs saved-accounts">
        {list.map((a) => (
          <div key={a.id} className={`au-acc big saved-account${a.current ? ' cur' : ''}`}>
            <BusyButton className="au-accpick saved-account-pick" disabled={a.current} onClick={() => onSwitch(a.id)} aria-label={t('auth.saved.switchTo', { name: a.name || a.email })}>
              <span className={`avatar tone${a.tone ?? toneOf(a.id)}`} style={{ width: 34, height: 34, fontSize: 14 }}>{String(a.name || a.email)[0]}</span>
              <span className="grow"><b className="saved-account-name">{a.name || a.email}</b><small className="saved-account-sub">{a.email}</small>
                {manyServers && a.serverUrl ? <small className="au-srv"><Ico n="server" s={11} />{hostOf(a.serverUrl)}</small> : null}</span>
              {a.current ? <span className="pill au-curp"><Ico n="check" s={11} />{t('auth.accounts.current')}</span>
                : expired[a.id] ? <span className="au-pillbtn">{t('auth.saved.relogin')}</span> : <span className="au-pillbtn">{t('auth.saved.switch')}<Ico n="chev" s={12} /></span>}
            </BusyButton>
            {!a.current && <BusyButton className="icon-btn au-accx saved-account-remove" aria-label={t('auth.saved.removeLabel', { name: a.name || a.email })} title={t('auth.saved.remove')} onClick={async () => { await window.room.removeAccount(a.id).catch(() => {}); await load(); }}><Ico n="x" s={13} /></BusyButton>}
          </div>
        ))}
      </div>
      <button type="button" className="au-addacc" onClick={onAdd}><span className="au-addic"><Ico n="plus" s={15} /></span><span className="grow">{t('auth.accounts.add')}<small>{t('auth.accounts.addSub')}</small></span><Ico n="chev" s={13} /></button>
    </Shell>
  );
}

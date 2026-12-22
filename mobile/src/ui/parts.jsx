// 폰 화면의 작은 부품: 머리줄, 아이콘 단추, 아바타, 묶음 목록 줄, 켜고 끄는 단추, 아래에서 올라오는 메뉴, 알림 줄,
// 빈 화면·불러오는 중·오류 화면, 당겨서 새로고침, 길게 누르기.
import React, { createContext, forwardRef, memo, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Capacitor } from '@capacitor/core';
import { Icon as AppIcon } from '@app/lib/icons.jsx';
import { initial } from '@app/lib/format.js';
import { useT } from '@app/lib/i18n.jsx';
import { t as tCore } from '@core/i18n/index.mjs';
import { haptic } from './haptics.js';
import { prefersInstantSheet } from './motion.js';
import { KEYBOARD_EVENT, keyboardPx } from './keyboard.js';
import { fieldWatch } from '@app/lib/modal.js';
import { busyState } from '@app/lib/busy.js';
import { useShownWhile } from '@app/lib/loadPhase.js';
import { confirmAction } from '@app/lib/confirmText.js';
import { clearFail, reportFail, useScreenFail } from '@app/lib/appNotice.js';
import { registerPull, scrollParentOf } from '@app/lib/usePullRefresh.js';

// 유리 공용 부품(Mac 과 같은 파일 @app/ui/glass.jsx · glass.css, 2026-12 글라스 개편). 쓰는 법은 design/glass-redesign/COMPONENTS.md.
// 폰의 Badge(무채색·강조 개수)와 이름이 겹치지 않게 빨간 숫자는 CountBadge, 회색 점은 NewDot 이에요.
export { Aurora, CodeInput, CountBadge, DrawCheck, GlassPanel, LiquidSeg, NewDot, Odometer, RingButton, codeDigits } from '@app/ui/glass.jsx';
import { WorkSpin } from '@app/ui/WorkSpin.jsx';
export { WorkSpin };
export { SLIDE_ITEM, SlideGroup, StepRange } from '@app/ui/slide.jsx'; // 고르는 부품의 공용 움직임(Mac 과 같은 표시·스프링·움직임 줄이기)

// 데스크톱 아이콘 묶음에 폰에서만 쓰는 것(사진 찍기·사진·신고 깃발)을 같은 선 굵기·모양으로 더합니다.
const Line = ({ size = 16, sw = 1.6, children, ...rest }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>{children}</svg>
);
const PHONE_ICONS = {
  Camera: (p) => <Line {...p}><path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h1.6l1.4-2h5l1.4 2h1.6A2.5 2.5 0 0 1 20 8.5v8A2.5 2.5 0 0 1 17.5 19h-11A2.5 2.5 0 0 1 4 16.5z" /><circle cx="12" cy="12.5" r="3.4" /></Line>,
  Photo: (p) => <Line {...p}><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" /><circle cx="9" cy="10" r="1.7" /><path d="m20.5 16-4.6-4.6a1.4 1.4 0 0 0-2 0L5 20.2" /></Line>,
  Flag: (p) => <Line {...p}><path d="M5 21V4" /><path d="M5 4.5c2.2-1.2 4.4-1.2 6.6 0s4.4 1.2 6.6 0v9c-2.2 1.2-4.4 1.2-6.6 0s-4.4-1.2-6.6 0" /></Line>,
};
// 폰에서만 쓰는 아이콘도 Mac 묶음처럼 memo(같은 값이면 다시 그리지 않음)
export const Icon = { ...AppIcon, ...Object.fromEntries(Object.entries(PHONE_ICONS).map(([name, Draw]) => [name, memo(Draw)])) };

export { haptic };
// 코어가 열쇠(key·params)를 실어 던진 오류는 보는 사람의 언어로 풀어요(message 는 한국어 원문).
export const errorText = (e, fallback) => (e?.key && tCore.has(e.key) ? tCore(e.key, e.params) : e && typeof e.message === 'string' && e.message) || fallback || tCore('mobile.message.tryLater');

/** 화면 어디서나 폰 다리(room)를 꺼내 씁니다(아바타 사진 받기 등). */
// 폰 이모지 판의 자주 사용 줄에 보일 최대 개수(소유자 결정 7개). 좁은 폰은 판의 한 줄 칸 수만큼만 보여요(EmojiPicker quickFit).
export const EMOJI_QUICK_MAX = 7;
export const RoomContext = createContext(null);
export const useRoom = () => useContext(RoomContext);

// 현재 화면의 제목 바로 아래에 연결 상태와 대기 중인 승인 요청을 표시합니다.
export const HeaderStatusContext = createContext(null);
export function HeaderStatus() {
  return useContext(HeaderStatusContext);
}

// ---------- 머리줄

/**
 * 화면 위 머리줄. 왼쪽 뒤로 단추, 가운데 제목(작은 부제), 오른쪽 단추들.
 * @param {{ title: React.ReactNode, sub?: React.ReactNode, onBack?: Function, right?: React.ReactNode, lead?: React.ReactNode }} p
 */
// wide: 제목을 뒤로 단추 바로 옆까지 넓힘(대화방처럼 긴 이름). 실기기 WebKit 에서 '.room-screen .bar' 규칙이 새로 그린 머리줄에 걸리지 않아 요소에 직접 클래스를 둠
// backClose: 뒤로 단추가 덮인 화면(PushedScreen)을 닫는 단추라 Android 뒤로(backTargets.js closeModal)도 이 단추를 눌러요
export function Header({ title, sub, onBack, right, lead, wide = false, titleRef, backBadge = 0, backClose = false }) {
  const { t } = useT();
  // 머리줄은 맨 위에서는 화면 바탕(번지는 빛)과 하나로 보이고, 목록이 밀려 올라와 겹치면 반투명 재질과 가는 선이 생겨요.
  // 같은 화면의 .scroll 을 찾지 못하면(스크롤 영역이 다른 모양) 늘 재질을 둬서 글자가 겹쳐 읽기 어렵지 않게 해요.
  const ref = useRef(null);
  const [solid, setSolid] = useState(false);
  const bound = useRef(null);
  // 화면이 다시 그려져 스크롤 칸이 바뀌면 새 칸을 다시 찾아 붙여요(매번 같은 칸이면 그대로).
  useEffect(() => {
    const screen = ref.current?.closest('.screen');
    const scroll = screen && [...screen.children].find((el) => el.classList.contains('scroll'));
    if (scroll === bound.current?.el) return;
    bound.current?.off();
    bound.current = null;
    if (!scroll) { setSolid(true); return; }
    const check = () => setSolid(scroll.scrollTop > 4);
    check();
    scroll.addEventListener('scroll', check, { passive: true });
    bound.current = { el: scroll, off: () => scroll.removeEventListener('scroll', check) };
  });
  useEffect(() => () => bound.current?.off(), []);
  return (
    <>
      <header ref={ref} className={`bar${wide ? ' bar-wide' : ''}${solid ? ' solid' : ''}`}>
        <div className="bar-side">
          {onBack ? <><IconButton icon="Left" label={t('mobile.parts.back')} onClick={onBack} className="bar-back" size={24} close={backClose} />{backBadge > 0 ? <span className="bar-back-n" aria-label={t('mobile.parts.backUnread', { n: backBadge })}>{backBadge > 99 ? '99+' : backBadge}</span> : null}</> : lead}
        </div>
        <div className="bar-title">
          <h1 ref={titleRef} tabIndex={titleRef ? -1 : undefined}>{title}</h1>
          {sub ? <p>{sub}</p> : null}
        </div>
        <div className="bar-side end">{right}</div>
      </header>
      <HeaderStatus />
    </>
  );
}

/**
 * 지금 화면 위로 오른쪽에서 밀려 들어오는 화면(B6: 채널 정보와 그 아래 구성원·스레드·파일 같은 작은 화면).
 * 화면 이동(routes)을 새로 쌓지 않고 부른 화면의 상태(단계 시트·메시지로 가기 등)를 그대로 쓰려고 그 화면 안에 덮어 그려요.
 * 뒤로 단추·Android 뒤로(role=dialog + data-close)·Esc 로 닫혀요. onPull: 아래로 당겨 다시 읽기.
 */
export function PushedScreen({ open, title, onBack, onPull = null, right = null, className = '', children }) {
  const [shown, setShown] = useState(open);
  const instant = prefersInstantSheet();
  const pull = usePull(onPull);
  const box = useRef(null);
  useEffect(() => {
    if (open) { setShown(true); return undefined; }
    if (!shown) return undefined;
    if (instant) { setShown(false); return undefined; }
    const timer = setTimeout(() => setShown(false), 260);
    return () => clearTimeout(timer);
  }, [open, instant, shown]);
  useEffect(() => { if (open && shown) box.current?.focus({ preventScroll: true }); }, [open, shown]);
  if (!shown) return null;
  return (
    <div ref={box} tabIndex={-1} className={`screen pushed${open ? '' : ' leaving'}${className ? ` ${className}` : ''}`} role="dialog" aria-modal="true" aria-label={title} inert={!open || undefined}
      onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); onBack(); } }}>
      <Header title={title} onBack={onBack} right={right} backClose />
      <div className="scroll list-scroll" {...pull.bind}>
        {pull.indicator}
        {children}
      </div>
    </div>
  );
}

/**
 * 고치는 작은 화면(채널 설정의 이름·설명 등): 저장 규칙 하나 — 머리 오른쪽 [저장], 고친 것이 있을 때 뒤로 가면 버릴지 한 번 물어요.
 * readOnly: 볼 수만 있는 사람에게는 [저장]이 없어요. onSave 가 던지면 화면 아래에 까닭을 적어요.
 */
export function FormScreen({ open, title, edited, blocked = false, readOnly = false, onSave, onClose, className = '', children }) {
  const { t } = useT();
  const [error, setError] = useState('');
  const [leaveAsk, setLeaveAsk] = useState(false);
  const save = async () => {
    setError('');
    try { await onSave(); } catch (e) { setError(errorText(e)); throw e; }
  };
  return (
    <PushedScreen open={open} title={title} className={className} onBack={() => (edited && !readOnly ? setLeaveAsk(true) : onClose())}
      right={readOnly ? null : <Busy className="btn text bar-save" disabled={!edited || blocked} onClick={save}>{t('common.save')}</Busy>}>
      {children}
      {error ? <p className="inline-error" role="alert">{error}</p> : null}
      <ConfirmSheet open={leaveAsk} onClose={() => setLeaveAsk(false)} title={t('mobile.parts.discardQ')} note={t('mobile.parts.discardSub')} confirm={t('common.close')} danger
        onConfirm={() => { setLeaveAsk(false); onClose(); }} />
    </PushedScreen>
  );
}

/** 아이콘만 있는 단추(44pt). label 은 VoiceOver 이름이 됩니다. */
export function IconButton({ icon, label, onClick, badge = 0, dot = false, className = '', size = 22, disabled = false, close = false, busy = false }) {
  const { t } = useT();
  const Glyph = Icon[icon] || Icon.More;
  return (
    <button type="button" className={`icon-btn ${className}`.trim()} onClick={(e) => { haptic('tap'); onClick?.(e); }} aria-label={badge ? t('mobile.parts.withBadge', { label, n: badge }) : label} disabled={disabled || busy} aria-busy={busy || undefined} data-close={close || undefined}>
      {busy ? <WorkSpin size="md" /> : <Glyph size={size} />}
      {badge > 0 ? <span className="icon-badge" aria-hidden="true">{badge > 99 ? '99+' : badge}</span> : dot ? <span className="icon-dot" aria-hidden="true" /> : null}
    </button>
  );
}

/**
 * 누르면 일을 하고, 그동안 다시 누를 수 없는 단추. 실패하면 onError 로 알립니다.
 * 처리 중 표시는 Mac 단추와 같은 규칙(@app/lib/busy.js): 누르면 바로 켜고, 빨리 끝나도 깜빡이지 않게 최소 400ms 보여요.
 * 처리 중이면 앞 아이콘 자리를 스피너가 대신해요(아이콘·스피너·글이 함께 보이지 않게, mobile.css 의 .btn[aria-busy="true"] > svg).
 */
export function Busy({ onClick, children, className = 'btn', disabled = false, onError, ...rest }) {
  const [busy, setBusy] = useState(false);
  const machine = useRef(null);
  if (!machine.current) machine.current = busyState({ onChange: setBusy });
  return (
    <button
      type="button"
      className={className}
      disabled={disabled || busy}
      aria-busy={busy}
      onClick={(e) => {
        if (disabled) return undefined;
        // 처리 중(최소 표시 시간 포함)에 다시 누르면 busyState 가 건너뛰어요. 돌려주는 Promise 는 처리와 최소 표시가 모두 끝나면 풀려요.
        return machine.current.click(async () => {
          try {
            haptic('tap');
            await onClick(e);
          } catch (err) {
            haptic('bad');
            onError?.(err);
          }
        }).done;
      }}
      {...rest}
    >
      {busy ? <Spinner small /> : null}
      {children}
    </button>
  );
}

/**
 * 도는 표시(공용 @app/loading.css 의 .spin 하나만 씀). small 은 글줄·단추·줄 끝(md 16px), 기본은 넓은 빈 자리(lg 22px).
 * accent 는 'AI가 일하는 중'(목록 줄·상태 글)에만 써요: Mac 과 같은 O 고리(@app/ui/WorkSpin.jsx, loading.css F)로 그려요.
 * label 이 있으면 혼자 뜻을 전하는 표시(role=status)예요.
 */
export function Spinner({ small = false, accent = false, label = '' }) {
  if (accent) return <WorkSpin size={small ? 'md' : 'lg'} label={label} role="status" />;
  return <span className={`spin ${small ? 'md' : 'lg'}${accent ? ' accent' : ''}`} role={label ? 'status' : undefined} aria-label={label || undefined} aria-hidden={label ? undefined : 'true'} />;
}

/**
 * 사람이 누르지 않은 기다림(더 불러오기·검색)의 한 줄 표시: 스피너 + 짧은 글("이전 메시지를 불러오는 중").
 * 300ms 안에 끝나면 보이지 않고, 한 번 보이면 500ms 는 남아요(@app/lib/loadPhase.js 의 useShownWhile). 보이지 않는 동안은 idle 을 그려요.
 */
export function LoadingLine({ active, text, idle = null }) {
  const shown = useShownWhile(active);
  return shown ? <><Spinner small />{text}</> : idle;
}

// ---------- 아바타

// 프로필 사진은 처음 보일 때 한 번 받아 둡니다(사람 번호와 사진 판 번호로). 로그아웃하면 지웁니다.
// 사진은 data:image 주소만 씁니다(다른 주소는 그리지 않음).
const photos = new Map();
const PHOTO = /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/;
export const clearPhotos = () => photos.clear();
/** 방금 올린 내 사진은 서버에서 다시 받지 않아요(Mac profiles.js putPhoto 와 같음). */
export const putPhoto = (id, v, src) => { if (PHOTO.test(src || '')) photos.set(`${id}:${v}`, src); };

function usePhoto(id, v) {
  const room = useRoom();
  const key = `${id}:${v}`;
  const [src, setSrc] = useState(() => (typeof photos.get(key) === 'string' ? photos.get(key) : ''));
  useEffect(() => {
    if (!id || !v || !room) { setSrc(''); return undefined; }
    const cached = photos.get(key);
    if (typeof cached === 'string') { setSrc(cached); return undefined; }
    let alive = true;
    const req = cached || room.api('GET', `/api/users/${id}/photo`)
      .then((r) => { const s = typeof r?.photo === 'string' && PHOTO.test(r.photo) ? r.photo : ''; photos.set(key, s); return s; })
      .catch(() => { photos.delete(key); return ''; });
    if (!cached) photos.set(key, req);
    req.then((s) => { if (alive) setSrc(s); });
    return () => { alive = false; };
  }, [room, id, v, key]);
  return src;
}

/**
 * 사람은 동그라미, AI는 둥근 네모(Mac과 같은 규칙). 사진이 있으면 사진, 없으면 이름 첫 글자를 고른 색(없으면 번호로 정한 색) 위에.
 * size: 'xs'(20) · 'sm'(28) · 'md'(36) · 'lg'(44) · 'xl'(56)
 */
// letter: 얼굴 글자를 따로 줄 때(같은 첫 글자를 쓰는 구성원을 구분, @app/lib/format.js 의 distinctInitials). 없으면 이름의 첫 글자.
// photo: 저장 전 미리 보기(계정 화면에서 고른 사진 data URL, '' 은 사진 지우기). 없으면 서버의 사진.
export function Avatar({ id, name, tone, photoV = 0, size = 'md', ai = false, channel = false, label, letter, photo }) {
  const { t } = useT();
  const stored = usePhoto(ai || channel ? 0 : id, photoV);
  const src = photo === undefined ? stored : PHOTO.test(photo) ? photo : '';
  // AI 는 Mac(ui.jsx Avatar)처럼 프로필 색을 쓰지 않고 글쓴이 번호로 정한 색 + 'AI' 글자(로봇 그림 대신, 최종 검토 취향 5).
  const toneNo = !ai && Number.isInteger(tone) ? tone : (Number(id) || 0) % 6;
  const cls = `avatar ${size} tone-${toneNo}${ai ? ' ai' : ''}${channel ? ' channel' : ''}${src ? ' photo' : ''}`;
  return (
    <span className={cls} role={label ? 'img' : undefined} aria-label={label || undefined} aria-hidden={label ? undefined : 'true'}>
      {src ? <img src={src} alt="" /> : ai ? t('chat.msg.bot') : letter || initial(name)}
    </span>
  );
}

/** 설정과 처음 설정에서 같은 색·키보드 조작·44pt 터치 영역을 써요. */
export function AvatarColors({ value, onChange }) {
  const { t } = useT();
  const group = React.useId();
  return <fieldset className="avatar-colors">
    <legend className="sr-only">{t('onboarding.profile.avatarColor')}</legend>
    {[0, 1, 2, 3, 4, 5].map((n) => <label key={n}>
      <input type="radio" name={group} value={n} checked={value === n} onChange={() => onChange(n)} aria-label={t('mobile.setup.colorN', { n: n + 1 })} />
      <span aria-hidden="true" className={`tone-${n}`} />
    </label>)}
  </fieldset>;
}

/** 그린 뒤 값이 바뀌었는지(처음 값과 다르면 true). 숫자 배지가 처음부터 튀지 않고 바뀔 때만 움직이게 씁니다. */
export function useTick(value) {
  const first = useRef(value);
  return value !== first.current;
}

export function Badge({ n, tone = '', label }) {
  const { t } = useT();
  const tick = useTick(n);
  if (!n) return null;
  // 그린 뒤 숫자가 바뀔 때만 새로 그려져 톡 나타납니다(ui/motion.css 의 .tick, Mac 과 같음). 처음 그릴 때·탭을 다시 볼 때는 그대로.
  return <span key={tick ? n : 'n'} className={`badge ${tone}${tick ? ' tick' : ''}`} aria-label={label || t('mobile.parts.count', { n })}>{n > 99 ? '99+' : n}</span>;
}

// ---------- 묶음 목록(설정 화면 같은)

export function Section({ title, footer, children, className = '' }) {
  return (
    <section className={`section ${className}`.trim()}>
      {title ? <h2 className="section-title">{title}</h2> : null}
      <div className="section-body">{children}</div>
      {footer ? <p className="section-foot">{footer}</p> : null}
    </section>
  );
}

/** 접어 둔 설명: 한 줄 머리(꺾쇠) + 펼치면 설명 글. 설정 › 봇·채널 정보 시트의 긴 도움말에 써요. */
export function HelpFold({ title, children, className = '' }) {
  return (
    <details className={`help-fold ${className}`.trim()}>
      <summary><Icon.Right size={14} />{title}</summary>
      {children}
    </details>
  );
}

/** 눌러서 다른 화면으로 가는 줄(오른쪽 꺾쇠). icon 은 색 네모 안의 아이콘. */
export function NavRow({ icon, lead = null, tone = 'accent', title, sub, value, onClick, badge = 0, danger = false, chevron = true, disabled = false, static: isStatic = false }) {
  const Glyph = icon ? Icon[icon] : null;
  const body = (
    <>
      {Glyph ? <span className={`nav-icon ${tone}`} aria-hidden="true"><Glyph size={18} sw={1.8} /></span> : lead ? <span className="nav-lead" aria-hidden="true">{lead}</span> : null}
      <span className="nav-text">
        <span className="nav-title">{title}</span>
        {sub ? <span className="nav-sub">{sub}</span> : null}
      </span>
      {value ? <span className="nav-value">{value}</span> : null}
      <Badge n={badge} tone="accent" />
      {chevron && !danger && !isStatic ? <Icon.Right size={16} className="nav-chev" /> : null}
    </>
  );
  // static: 보기만 하는 줄(누르는 단추가 아니라서 눌림 표시·진동·'버튼' 읽기가 없어요)
  if (isStatic) return <div className={`nav-row static${danger ? ' danger' : ''}`}>{body}</div>;
  return (
    <button type="button" className={`nav-row${danger ? ' danger' : ''}`} onClick={() => { haptic('tap'); onClick?.(); }} disabled={disabled}>
      {body}
    </button>
  );
}

/** 켜고 끄는 단추(iOS 모양). 줄 전체가 눌리는 칸입니다. */
export function Switch({ checked, onChange, label, hint, disabled = false, actions, nested = false }) {
  const id = useId();
  const Row = actions ? 'div' : 'label';
  const Label = actions ? 'label' : 'span';
  return (
    <Row className={`switch-row${nested ? ' nested' : ''}${disabled ? ' disabled' : ''}`}>
      <Label className="nav-text" htmlFor={actions ? id : undefined}>
        <span className="nav-title">{label}</span>
        {hint ? <span className="nav-sub">{hint}</span> : null}
      </Label>
      {actions}
      <input id={actions ? id : undefined} type="checkbox" role="switch" className="switch" checked={!!checked} disabled={disabled} onChange={(e) => { haptic('select'); onChange(e.target.checked); }} />
    </Row>
  );
}

/** 목록에서 하나 또는 여러 개 고르기(오른쪽 체크). */
export function Choice({ checked, onChange, label, hint, disabled = false, name, lead = null, multiple = false }) {
  return (
    <label className={`switch-row${disabled ? ' disabled' : ''}`}>
      {lead ? <span className="nav-lead" aria-hidden="true">{lead}</span> : null}
      <span className="nav-text">
        <span className="nav-title">{label}</span>
        {hint ? <span className="nav-sub">{hint}</span> : null}
      </span>
      <input type={multiple ? 'checkbox' : 'radio'} name={name} className="choice" checked={!!checked} disabled={disabled} onChange={() => { haptic('select'); onChange(); }} />
      <Icon.Check size={20} className="choice-mark" />
    </label>
  );
}

export function Field({ label, children, hint }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint ? <span className="field-hint">{hint}</span> : null}
    </label>
  );
}

// ---------- 빈 화면·불러오는 중·오류

// 빈 화면 한 가지 모양: 아이콘 32, 제목(끝 마침표 없음), 한 줄 설명, 주 단추 1 + 보조 단추 1(선택).
// 설명은 children(또는 desc), 단추는 action(직접 그림) 또는 primary·secondary({ label, onClick }).
/** 닫는 따옴표·괄호 바로 뒤 조사(‘북마크’를)에서 줄이 나뉘지 않게 그 사이에 줄 바꿈 없는 자리(U+2060)를 넣어요. 글자는 그대로예요.
 *  가운데 맞춘 짧은 안내에서 '를' 하나만 다음 줄 맨 앞에 떨어지던 것(채널 북마크 빈 화면). 글이 아니면 그대로 돌려줘요. */
export const glueParticles = (text) => (typeof text === 'string' ? text.replace(/([\u2019\u201D')\]\u300D\u300F])(?=[\uAC00-\uD7A3])/gu, '$1\u2060') : text);

export function Empty({ icon = 'Chat', title, children, desc, action, primary, secondary }) {
  const Glyph = Icon[icon] || Icon.Chat;
  const ttl = title ? String(title).replace(/[.。]\s*$/, '') : '';
  const btn = (b, cls) => {
    if (!b) return null;
    const { label, className: extra, ...rest } = b;
    return <button key={cls} type="button" {...rest} className={`btn${cls}${extra ? ` ${extra}` : ''}`}>{label}</button>;
  };
  const acts = [btn(primary, ' primary'), btn(secondary, '')].filter(Boolean);
  const text = glueParticles(children || desc);
  return (
    <div className="empty">
      <span className="empty-icon" aria-hidden="true"><Glyph size={32} /></span>
      {ttl ? <h2 className="empty-title">{ttl}</h2> : null}
      {text ? <p className="empty-text">{text}</p> : null}
      {acts.length ? <div className="empty-actions">{acts}</div> : null}
      {action || null}
    </div>
  );
}

// 불러오지 못한 화면(보일 것이 하나도 없을 때만): 중립 빈 화면(아이콘 + '불러오지 못했어요')만 둬요. 붉은 글·[다시 시도]는 두지 않고,
// 까닭(text)과 ↻(= onRetry)는 앱 맨 위 안내 띠 하나로 알려요(@app/lib/appNotice.js, 2026-12-15 소유자 결정). 아래로 당겨도 다시 읽어요.
export function ErrorState({ text, onRetry }) {
  useScreenFail(text || true, onRetry);
  return <LoadFailed />;
}
/** ErrorState 의 중립 빈 화면만(띠에 알리는 일은 화면이 useScreenFail 로 따로 할 때). */
export function LoadFailed() {
  const { t } = useT();
  return (
    <div className="empty error-state">
      <span className="empty-icon" aria-hidden="true"><Icon.Info size={32} /></span>
      <h2 className="empty-title">{t('mobile.parts.loadFailed')}</h2>
    </div>
  );
}
/** 목록 묶음 안의 중립 한 줄 '아직 불러오지 못했어요.'(설정 줄 모양). 까닭(text)과 ↻(= onRetry)는 앱 맨 위 안내 띠로 알려요. */
export function NotLoadedRow({ text, onRetry }) {
  const { t } = useT();
  useScreenFail(text || true, onRetry);
  return <div className="nav-row static"><span className="nav-text"><span className="nav-sub">{t('misc.notice.notLoaded')}</span></span></div>;
}
export { useScreenFail };

/**
 * '다시 하기' 계열 단추 하나(Mac app/src/ui.jsx RetryButton 과 같음, 2026-12-21 소유자: ↻ + 글자, 아이콘과 글자가 따로 눌리지 않는 한 단추).
 * 불러오기 실패의 다시 받기, 하던 일 다시 하기(다시 보내기·다시 하기 등), 오류 화면의 다시 시도가 모두 이 모양이에요.
 * className 으로 기존 btn 크기·색(btn sm·btn·btn primary lg wide 등)을 골라요. 단추 전체가 누르는 칸이고 44pt 를 지켜요.
 * 처리 중에는 ↻ 가 돌고(.spin.icon-spin), 처리 함수가 동기여도 최소 표시 시간만큼 돌며, 응답 전에는 여러 번 눌러도 한 번만 불러요(Busy 와 같은 busyState).
 * children: 보이는 글자(단추 이름, 기본 '다시 시도'). busyText: 처리 중 글자(선택). describedBy: 실패 글의 id. onError: 실패를 알릴 곳(없으면 console.error).
 * first: 처음 하는 일(아직 '다시'가 아님)이면 ↻ 없이 글자만, 처리 중엔 Busy 와 같은 돌이. 한 번 한 뒤 first 를 끄면 같은 단추(포커스 그대로)에 ↻ 가 붙어요.
 * 처리 중에는 .busy 도 붙어 움직임 줄이기(↻ 가 멈춤)에서도 흐려진 모양으로 처리 중임을 보여요(mobile.css).
 */
export function RetryButton({ children, onClick, className = 'btn sm', disabled = false, onError, describedBy, busy: outer = false, busyText = '', first = false, ...rest }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const machine = useRef(null);
  if (!machine.current) machine.current = busyState({ onChange: setBusy });
  const shown = busy || outer;
  const size = /\blg\b/.test(className) ? 20 : /\bsm\b/.test(className) ? 16 : 18;
  return (
    <button type="button" className={`${className} retry-btn${shown ? ' busy' : ''}`} disabled={disabled} aria-busy={shown || undefined} aria-describedby={describedBy} {...rest}
      onClick={(e) => {
        if (disabled || shown) return undefined;
        return machine.current.click(async () => {
          try { haptic('tap'); await onClick?.(e); } catch (err) { haptic('bad'); if (onError) onError(err); else console.error(err); } // 실패는 그 자리의 실패 글이나 onError 가 알려요
        }).done;
      }}>
      {first ? (shown ? <Spinner small /> : null)
        : shown ? <i className="spin icon-spin" aria-hidden="true"><Icon.Refresh size={size} /></i> : <Icon.Refresh size={size} />}
      {shown && busyText ? busyText : children ?? t('common.retry')}
    </button>
  );
}

/**
 * 칸·시트·줄 안의 작은 내용을 못 읽었을 때(기준 B, Mac app/src/ui.jsx FailRetry 와 같음): 실패 글 + 같은 줄 끝 바로 오른쪽 '↻ 다시 시도'(btn sm).
 * 글과 단추를 한 덩어리(인라인)로 묶어 부모가 flex 여도 단추가 실패 글 마지막 줄 끝에 붙어요. 단추의 aria-describedby 가 실패 글을 가리켜요.
 * 화면 전체 목록을 못 읽은 것(기준 A)은 앱 맨 위 안내 띠(ErrorState·NotLoadedRow)예요. label: 단추 글자(기본 '다시 시도').
 */
export function FailRetry({ text, label, onClick, disabled = false }) {
  const id = useId();
  return <span className="fail-retry"><span id={id}>{text}</span> <RetryButton disabled={disabled} describedBy={id} onClick={onClick}>{label}</RetryButton></span>;
}

/**
 * 실패 줄의 모양 하나(U-010, Mac app/src/ui.jsx ErrorLine 과 같음): 실패 글 한 줄 + 바로 오른쪽 '↻ 다시 시도'(FailRetry).
 * onRetry 는 작은 목록·내용을 불러오지 못했을 때의 다시 받기에만 줘요. 저장·보내기처럼 사람이 한 일의 실패는 onRetry 없이 글만 두고,
 * 다시 하는 단추는 그 일을 글자로 따로 둬요. 목록·화면을 읽지 못한 것은 여기 대신 앱 맨 위 안내 띠(useScreenFail·usePull)로 알려요.
 * retryLabel: 단추 글자를 바꿔야 할 때만(기본 '다시 시도').
 */
export function ErrorLine({ text, onRetry, retryLabel, className = '' }) {
  return (
    <div className={`inline-error error-line${className ? ` ${className}` : ''}`} role="alert">
      {onRetry ? <FailRetry text={text} label={retryLabel} onClick={onRetry} /> : <span>{text}</span>}
    </div>
  );
}

// 뼈대(처음 불러오기, 공용 @app/loading.css 의 .sk): 최종 줄과 같은 모양·크기의 회색 덩어리를 바로 그리고, 빛 물결은 300ms 뒤부터 지나가요.
// kind 마다 그 목록의 줄 모양을 따라요.
//  - rooms: 대화 목록·사람 고르기(동그라미 + 두 줄)
//  - agents: 에이전트 목록(36px 둥근 네모 로고 + 두 줄 + 오른쪽 시각)
//  - messages: 대화방·에이전트 대화(Mac 대화방 뼈대와 같은 글 모양: 아바타 + 이름 줄 + 글 줄, 아래에 붙음)
//  - rows: 설정 줄(아이콘 없이 제목 + 오른쪽 값)
// still: 실패·기다림 안내가 함께 보이면 물결을 멈춰요(.sk-still).
const SK_LABEL = { rooms: 'mobile.parts.skRooms', agents: 'mobile.parts.skAgents', messages: 'mobile.room.loadingMsgs', rows: 'mobile.parts.skRows', devices: 'mobile.parts.skDevices' }; // 사전 키(그릴 때 풀어요)
const SK_MSG_WIDTH = [72, 46, 88, 58, 36, 64, 50];
export function Skeleton({ rows = 6, kind = 'rooms', label, still = false }) {
  const { t } = useT();
  const sk = `sk${still ? ' sk-still' : ''}`;
  const row = (i) => {
    const style = { '--sk-i': i };
    if (kind === 'messages') return (
      <div className="sk-row" key={i} aria-hidden="true">
        <span className={`sk-avatar ${sk}`} style={style} />
        <span className="sk-lines"><span className={`sk-line name ${sk}`} style={style} /><span className={`sk-line ${sk}`} style={{ ...style, width: `${SK_MSG_WIDTH[i % SK_MSG_WIDTH.length]}%` }} /></span>
      </div>
    );
    // 내 기기: 실제 줄(둥근 아이콘 + 세 줄 + [끝내기])과 같은 모양·높이(최종 검토 G11, 내용이 와도 아래가 밀리지 않게)
    if (kind === 'devices') return (
      <div className="sk-row" key={i} aria-hidden="true">
        <span className={`sk-avatar ${sk}`} style={style} />
        <span className="sk-lines"><span className={`sk-line w${i % 3} ${sk}`} style={style} /><span className={`sk-line short w${(i + 1) % 3} ${sk}`} style={style} /><span className={`sk-line short w${(i + 2) % 3} ${sk}`} style={style} /></span>
        <span className={`sk-btn ${sk}`} style={style} />
      </div>
    );
    if (kind === 'rows') return (
      <div className="sk-row" key={i} aria-hidden="true">
        <span className={`sk-line w${i % 3} ${sk}`} style={style} /><span className={`sk-value ${sk}`} style={style} />
      </div>
    );
    return (
      <div className="sk-row" key={i} aria-hidden="true">
        <span className={`sk-avatar ${sk}`} style={style} />
        <span className="sk-lines"><span className={`sk-line w${i % 3} ${sk}`} style={style} /><span className={`sk-line short w${(i + 1) % 3} ${sk}`} style={style} /></span>
        {kind === 'agents' ? <span className={`sk-when ${sk}`} style={style} /> : null}
      </div>
    );
  };
  if (kind === 'devices') return (
    <div className="skeleton devices" role="status" aria-label={label || t(SK_LABEL.devices)}>
      <span className={`sk-title ${sk}`} aria-hidden="true" />
      <div className="sk-box">{Array.from({ length: rows }, (_, i) => row(i))}</div>
    </div>
  );
  return (
    <div className={`skeleton ${kind}`} role="status" aria-label={label || t(SK_LABEL[kind] || SK_LABEL.rows)}>
      {Array.from({ length: rows }, (_, i) => row(i))}
    </div>
  );
}

// ---------- 글 입력칸 자동 높이

/** 화면에서 키보드를 뺀 높이의 ratio 만큼(cap 이 있으면 그 이하)을 칸 높이 한도로 돌려주는 함수 */
export const fieldMax = (ratio, cap = Infinity) => () => Math.max(44, Math.min(cap, (window.innerHeight - keyboardPx()) * ratio));

/** 칸 높이를 글 줄 수에 맞추되 max 를 넘지 않게 하고, 한도에 닿아 정말 넘칠 때만 스크롤을 켭니다(1px 안쪽으로 작을 때 세로줄이 보이지 않게). */
export function fitField(el, max) {
  if (!el) return;
  el.style.height = 'auto';
  if (el.value) el.style.height = `${Math.min(el.scrollHeight, max)}px`;
  el.style.overflowY = el.scrollHeight > max ? 'auto' : 'hidden';
}

const sheetFieldMax = fieldMax(0.4);
/** 대화·AI 입력칸 한도: 160px(여섯 줄 남짓), 키보드가 떠 있으면 키보드 뺀 화면의 30%(작은 폰에서도 대화가 보이게) */
export const composerMax = fieldMax(0.3, 160);

/**
 * ref 칸의 높이를 value 가 바뀔 때, 화면을 돌릴 때, 키보드가 오르내릴 때(keyboard.js 의 KEYBOARD_EVENT) 다시 맞춥니다.
 * max: 높이 한도를 돌려주는 함수(기본: 키보드를 뺀 화면의 40%).
 */
export function useAutoGrow(ref, value, max = sheetFieldMax) {
  const limit = useRef(max);
  limit.current = max;
  const fit = useCallback(() => fitField(ref.current, limit.current()), [ref]);
  useEffect(() => { fit(); }, [value, fit]);
  useEffect(() => {
    window.addEventListener('resize', fit);
    window.addEventListener(KEYBOARD_EVENT, fit);
    return () => { window.removeEventListener('resize', fit); window.removeEventListener(KEYBOARD_EVENT, fit); };
  }, [fit]);
  return fit;
}

/** 줄 수에 맞춰 늘어나는 글 입력칸(시트·메모 등). rows 는 처음 줄 수, 크기 조절 손잡이는 없습니다. */
export const AutoTextarea = forwardRef(function AutoTextarea({ max, ...rest }, outer) {
  const own = useRef(null);
  const set = useCallback((el) => {
    own.current = el;
    if (typeof outer === 'function') outer(el); else if (outer) outer.current = el;
  }, [outer]);
  useAutoGrow(own, rest.value, max);
  return <textarea ref={set} {...rest} />;
});

/** 붙여 넣는 글이 칸의 글자 수 한도(max)를 넘어 뒤가 잘리는지 */
export const pasteWillCut = (field, pasted, max) => field.value.length - (field.selectionEnd - field.selectionStart) + pasted.length > max + 1;

// ---------- 아래에서 올라오는 메뉴

const SheetFootSlot = createContext(undefined); // undefined = Sheet 밖, null = Sheet 안인데 자리가 아직 없음

/** 시트의 아래 단추 자리: 스크롤 밖에 붙어 있어 키보드가 떠도 보입니다. Sheet 안 어디서든 쓸 수 있어요(Sheet 밖이면 그 자리에 그립니다). */
export function SheetFooter({ children }) {
  const slot = useContext(SheetFootSlot);
  if (slot === undefined) return <>{children}</>;
  return slot ? createPortal(children, slot) : null; // 자리가 생기기 전에는 그리지 않아요(그 자리에 그렸다 옮기면 상태가 초기화돼요)
}

/**
 * 아래에서 올라오는 메뉴(길게 누른 글의 메뉴 등). 바깥을 누르거나 손잡이를 아래로 끌거나 Esc 를 누르면 닫힙니다(Mac 앱의 창과 같은 규칙).
 * 시트 안에서 쓰던 글(메시지 수정·신고 사유 등)이 있으면 바로 닫지 않고 "작성 중인 내용이 있어요. 닫을까요?"를 묻습니다(@app/lib/modal.js 의 fieldWatch).
 * 바깥 누르기는 누르기를 바깥(배경)에서 시작해 바깥에서 뗀 때만입니다. 시트 안에서 눌러 글을 고르다 배경에서 떼도 닫지 않습니다.
 * 머리의 × 는 묻지 않고 닫습니다. × 는 화면을 거의 채우는 시트(full)에만 보이고, 다른 시트에서는 화면 읽기 기능에만 있어요(B0: 시트 한 모양).
 */
// ---------- 시트 층(U-007): 확인 시트(replace)가 다른 시트 위에 열리면 아래 시트는 그동안 숨기고 못 누르게(inert) 해요.
// 확인을 닫으면 아래 시트가 그대로 다시 보여요(시트 위에 시트가 겹쳐 보이지 않게, 아래 시트의 상태는 그대로).
const sheetLayers = [];
const sheetSubs = new Set();
let sheetSeq = 0;
const sheetEmit = () => sheetSubs.forEach((f) => f());
const sheetSubscribe = (f) => { sheetSubs.add(f); return () => sheetSubs.delete(f); };
/** layers 에서 id 시트 위에 replace 시트가 열려 있는지(시험용으로 내보냄) */
export const sheetCovered = (layers, id) => {
  const i = layers.findIndex((x) => x.id === id);
  return i >= 0 && layers.slice(i + 1).some((x) => x.replace);
};
function useSheetLayer(open, replace) {
  const id = useRef(0);
  if (!id.current) { sheetSeq += 1; id.current = sheetSeq; }
  useLayoutEffect(() => {
    if (!open) return undefined;
    const layer = { id: id.current, replace: !!replace };
    sheetLayers.push(layer);
    sheetEmit();
    return () => { const i = sheetLayers.indexOf(layer); if (i >= 0) sheetLayers.splice(i, 1); sheetEmit(); };
  }, [open, replace]);
  return useSyncExternalStore(sheetSubscribe, () => sheetCovered(sheetLayers, id.current), () => false);
}

// ---------- 시트 끌어 닫기(손가락을 따라가요)
/** 시트 닫힘 움직임 길이(ms). motion.css 의 --dur-leave 와 같아요. 끝 신호(animationend)가 오지 않을 때만 이 시각 + 여유에 지워요. */
const SHEET_LEAVE_MS = 190;
/** 끌어 놓았을 때 닫을지: 아래로 빠르게(0.5px/ms 넘게) 쓸었거나, 70px 넘게 끌고 위로 되돌리던 중이 아니면 닫아요. */
export function sheetShouldClose(dy, speed) {
  return (speed > 0.5 && dy > 12) || (dy > 70 && speed > -0.3);
}
/** 처음 움직임으로 시트 끌기를 정해요: 'wait'(아직 모름) | 'drag' | 'cancel'. 본문(body)은 맨 위에서 아래로 당길 때만, 머리(head)는 세로면 끌어요. */
export function sheetDragStart(dx, dy, zone, slop = 5) {
  if (Math.abs(dx) < slop && Math.abs(dy) < slop) return 'wait';
  if (Math.abs(dx) > Math.abs(dy)) return 'cancel';
  if (zone === 'body' && dy <= 0) return 'cancel';
  return 'drag';
}
/** 끄는 동안 적어 둔 [{ t, v }] 에서 놓기 직전(마지막 100ms) 속도(px/ms). */
function recentSpeed(samples, windowMs = 100) {
  const last = samples.at(-1);
  if (!last) return 0;
  const first = samples.find((p) => last.t - p.t <= windowMs) || last;
  return last.t > first.t ? (last.v - first.v) / (last.t - first.t) : 0;
}
// 손가락이 시작된 자리로 끌 수 있는지: 손잡이·제목 줄은 'head', 목록은 맨 위이고 안쪽에 따로 스크롤되는 칸·가로 줄·글 칸이 아닐 때 'body'.
// 당겨서 새로 고침이 있는 시트(onPull)의 목록은 그 당김이 먼저라 끌지 않아요(머리로는 끌 수 있음).
function sheetDragZone(target, panel, pullable) {
  if (!target?.closest || !panel.contains(target)) return null;
  if (target.closest('input, textarea, select, [contenteditable="true"], .step-range')) return null;
  if (target.closest('.sheet-grip, .sheet-heading')) return 'head';
  const items = target.closest('.sheet-items');
  if (!items || pullable || target.closest(H_SCROLL)) return null;
  for (let el = target; el && el !== panel; el = el.parentElement) {
    const scrolls = el.scrollHeight > el.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(el).overflowY);
    if (el === items) return el.scrollTop <= 0 ? 'body' : null;
    if (scrolls) return null; // 시트 안의 작은 스크롤 칸(사람 고르기 등)은 그 칸이 먼저
  }
  return null;
}

export function Sheet({ open, onClose, title, titleLead = null, children, head, onPull = null, replace = false, full = false }) {
  const { t } = useT();
  // replace: 이 시트가 열린 동안 아래 시트들을 숨김(ConfirmSheet 의 replaceSheet). covered: 위에 그런 시트가 열려 이 시트가 숨은 상태
  const covered = useSheetLayer(open, replace);
  // onPull: 시트 내용을 아래로 당기면 다시 읽기(목록 화면과 같은 돌이 표시, 다 읽을 때까지 돌아요)
  const pull = usePull(onPull);
  const [shown, setShown] = useState(open);
  const [foot, setFoot] = useState(null);
  const panel = useRef(null);
  const scrim = useRef(null);
  const heading = useRef(null);
  const backPress = useRef(false);
  const [settled, setSettled] = useState(false); // 올라오는 움직임이 끝났는지(끝나면 움직임을 떼어 끌기·키보드 transform 이 바로 먹게)
  const [asking, setAsking] = useState(false);
  const askFrom = useRef(null);
  // 시트 안 글 칸 지켜보기: 열 때마다 새로 둡니다. 시트에는 바로 저장되는 스위치가 섞일 수 있어 글 쓰는 칸만 봅니다.
  const watch = useRef(null);
  if (open && !watch.current) watch.current = fieldWatch({ textOnly: true });
  if (!open && watch.current) watch.current = null;
  useEffect(() => { if (!open) { setAsking(false); askFrom.current = null; } }, [open]);
  const tryClose = () => {
    if (asking) return;
    if (watch.current?.changed()) { haptic('press'); setAsking(true); } else onClose();
  };
  // [계속 쓰기]: 묻기 전에 쓰던 칸으로 포커스를 돌려줍니다(배경을 누르면 포커스가 칸을 떠나므로, 시트 안에서 마지막으로 포커스가 간 칸을 적어 둡니다).
  const keepWriting = () => {
    setAsking(false);
    const back = askFrom.current;
    requestAnimationFrame(() => { if (back?.isConnected) back.focus?.({ preventScroll: true }); });
  };
  const noteAll = () => watch.current?.noteAll(panel.current);
  const instant = prefersInstantSheet();
  useEffect(() => {
    if (open) { setShown(true); return undefined; }
    if (!shown) return undefined;
    if (instant) { setShown(false); return undefined; }
    // 닫힘 움직임(sheet-down)이 끝나면(onAnimationEnd) 지워요. 이 시각은 신호가 오지 않을 때만(예전 180ms 는 190ms 움직임의 끝 10ms 를 잘랐어요).
    const timer = setTimeout(() => setShown(false), SHEET_LEAVE_MS + 80);
    return () => clearTimeout(timer);
  }, [open, instant, shown]);
  useEffect(() => { if (!shown) setSettled(false); }, [shown]);
  useEffect(() => {
    if (!open || !shown) return undefined;
    const before = document.activeElement;
    (heading.current || panel.current)?.focus({ preventScroll: true });
    return () => {
      if (before?.isConnected && !before.closest('[inert]')) before.focus?.({ preventScroll: true });
    };
  }, [open, shown]);
  // 위 확인 시트가 닫혀 다시 보이면 포커스를 이 시트로 돌려요(숨은 동안 포커스가 갈 곳이 없었음).
  const wasCovered = useRef(false);
  useEffect(() => {
    if (wasCovered.current && !covered && open && !panel.current?.contains(document.activeElement)) (heading.current || panel.current)?.focus({ preventScroll: true });
    wasCovered.current = covered;
  }, [covered, open]);
  // 끌어 닫기: 손잡이·제목 줄 어디서든, 목록은 맨 위에서 아래로 당길 때만. 끄는 동안은 상태를 바꾸지 않고 시트(transform)와 배경 판(opacity)만 직접 옮겨요(Nav 뒤로 끌기와 같은 방식).
  // touchmove 는 막을 수 있어야 해서(목록이 함께 스크롤되지 않게) React 대신 요소에 직접 달아요.
  const ctl = useRef(null);
  ctl.current = { open, asking, tryClose, pullable: !!onPull };
  useEffect(() => {
    const el = panel.current;
    if (!shown || !el) return undefined;
    let d = null;
    let tidyTimer = 0;
    const snapBack = () => {
      // 제자리로: 시트가 올라올 때와 같은 곡선(--ease-out)
      el.style.transition = 'transform var(--dur) var(--ease-out)';
      el.style.transform = '';
      el.style.animationTimingFunction = '';
      if (scrim.current) { scrim.current.style.transition = 'opacity var(--dur) var(--ease-out)'; scrim.current.style.opacity = ''; }
      clearTimeout(tidyTimer);
      tidyTimer = setTimeout(() => { el.style.transition = ''; if (scrim.current) scrim.current.style.transition = ''; }, 300);
    };
    const start = (e) => {
      d = null;
      const c = ctl.current;
      if (!c.open || c.asking || e.touches.length !== 1) return;
      const zone = sheetDragZone(e.target, el, c.pullable);
      if (zone) d = { zone, x: e.touches[0].clientX, y: e.touches[0].clientY, on: false, off: 0, h: el.offsetHeight || 1, samples: [] };
    };
    const move = (e) => {
      if (!d) return;
      const p = e.touches[0];
      if (!d.on) {
        const way = sheetDragStart(p.clientX - d.x, p.clientY - d.y, d.zone);
        if (way === 'wait') return;
        if (way === 'cancel') { d = null; return; }
        d.on = true;
        clearTimeout(tidyTimer);
        el.style.transition = 'none';
        if (scrim.current) scrim.current.style.transition = 'none';
      }
      if (e.cancelable) e.preventDefault();
      d.off = Math.max(0, p.clientY - d.y);
      d.samples.push({ t: e.timeStamp || performance.now(), v: d.off });
      if (d.samples.length > 8) d.samples.shift();
      el.style.transform = `translateY(${d.off}px)`;
      if (scrim.current) scrim.current.style.opacity = String(Math.max(0, 1 - d.off / d.h));
    };
    const end = (e) => {
      const s = d;
      d = null;
      if (!s?.on) return;
      const speed = recentSpeed(s.samples);
      if (e.type === 'touchend' && sheetShouldClose(s.off, speed)) {
        // 놓은 자리에서 그대로 이어 내려가요(transform 을 비우지 않음: 닫힘 움직임 sheet-down 은 지금 자리에서 시작). 빠르게 쓸었으면 처음부터 같은 빠르기로.
        if (speed > 0.3) el.style.animationTimingFunction = 'linear';
        haptic('tap');
        ctl.current.tryClose();
        // 닫히지 않았으면(쓰던 글이 있어 묻는 중이거나 부른 쪽이 닫지 않음) 제자리로 돌아가요.
        requestAnimationFrame(() => requestAnimationFrame(() => { if (ctl.current.open) snapBack(); }));
        return;
      }
      snapBack();
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end, { passive: true });
    el.addEventListener('touchcancel', end, { passive: true });
    return () => {
      clearTimeout(tidyTimer);
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
    };
  }, [shown]);
  if (!shown || (!open && instant)) return null;
  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (asking) keepWriting(); // 묻는 줄이 떠 있으면 Esc 는 그 물음만 닫습니다(계속 쓰기)
      else tryClose();
      return;
    }
    if (e.key !== 'Tab') return;
    const controls = [...panel.current.querySelectorAll('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]')]
      .filter((el) => el.getClientRects().length);
    const edge = e.shiftKey ? controls[0] : controls.at(-1);
    const active = document.activeElement;
    if (active === edge || (e.shiftKey && (active === panel.current || active === heading.current))) {
      e.preventDefault();
      (e.shiftKey ? controls.at(-1) : controls[0])?.focus();
    }
  };
  // 화면 층(.layer)은 밀어 넣는 움직임(transform) 때문에 그 안의 position: fixed 가 층 안에 갇히고, 뒤에 그린 탭 막대·입력창이 시트 위로 올라옵니다.
  // 그래서 시트는 문서 맨 끝(body)에 그려 늘 맨 위층에 뜨게 합니다(서버 그리기·시험에서는 그 자리에).
  const node = (
    <div className={`sheet-back${open ? '' : ' closing'}${covered ? ' covered' : ''}`} role="presentation" inert={covered || undefined} aria-hidden={covered || undefined}
      onPointerDown={(e) => { backPress.current = e.target === e.currentTarget; }}
      onClick={(e) => {
        const fromBack = backPress.current && e.target === e.currentTarget;
        backPress.current = false;
        if (fromBack) tryClose();
      }}>
      {/* 어두운 배경 판: 시트를 끄는 만큼 옅어져요(누르기는 뒤 .sheet-back 이 받음). */}
      <i ref={scrim} className="sheet-scrim" aria-hidden="true" />
      <div ref={panel} tabIndex={-1} inert={!open} className={`sheet${full ? ' full' : ''}${settled ? ' settled' : ''}`} role="dialog" aria-modal="true" aria-label={title || t('mobile.parts.menu')} onKeyDown={onKeyDown} onClick={(e) => e.stopPropagation()}
        onAnimationEnd={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.animationName === 'sheet-up' && open) setSettled(true);
          if (e.animationName === 'sheet-down' && !open) setShown(false);
        }}
        onPointerDownCapture={noteAll} onKeyDownCapture={noteAll} onFocus={(e) => { watch.current?.note(e.target); if (/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) askFrom.current = e.target; }}>
        <div className="sheet-grip" aria-hidden="true"><span /></div>
        <div className="sheet-heading">
          {head || <h2 ref={heading} tabIndex={-1} className={`sheet-title${titleLead ? ' has-lead' : ''}`}>{titleLead}{title || t('mobile.parts.menu')}</h2>}
          {/* × 도 다른 닫기(바깥·끌기·Esc)와 같이 tryClose: 쓰던 글이 있으면 먼저 물어요. Android 뒤로 가기도 이 단추를 눌러(backTargets.js closeModal) 같은 길로 가고,
              묻는 줄이 떠 있을 때는 Esc 처럼 그 물음만 닫아요(계속 쓰기). 그동안 화면 읽기 이름도 '계속 쓰기'(누르면 닫히지 않으니까요). */}
          <button type="button" className="sheet-cancel" data-close aria-label={asking ? t('mobile.parts.keepWriting') : t('common.close')} onClick={asking ? keepWriting : tryClose}><Icon.Close size={15} sw={2.2} /></button>
        </div>
        {asking ? (
          <div className="sheet-ask" role="alertdialog" aria-label={t('mobile.parts.discardQ')}>
            <p className="sheet-ask-q">{t('mobile.parts.discardQ')}</p>
            <p className="sheet-ask-sub">{t('mobile.parts.discardSub')}</p>
            <div className="sheet-ask-actions">
              <button type="button" className="btn lg" autoFocus onClick={keepWriting}>{t('mobile.parts.keepWriting')}</button>
              <button type="button" className="btn danger lg" onClick={() => { setAsking(false); onClose(); }}>{t('common.close')}</button>
            </div>
          </div>
        ) : null}
        <SheetFootSlot.Provider value={foot}>
          <div className="sheet-items" hidden={asking} {...(onPull ? pull.bind : {})}>{onPull ? pull.indicator : null}{children}</div>
        </SheetFootSlot.Provider>
        <div className="sheet-footer" ref={setFoot} hidden={asking} />
      </div>
    </div>
  );
  return typeof document === 'undefined' ? node : createPortal(node, document.body);
}

/**
 * 묻기 시트(확인 창 규칙 하나, U-007): Mac 의 확인 창(ui.jsx Confirm)과 같은 틀 — 질문 한 줄(title) + 필요할 때 보조 한 줄(note) + 아래 [취소](글자 단추) [동작 이름].
 * confirm(단추 이름)·danger(빨강)를 주지 않으면 질문의 동사로 정해요(@app/lib/confirmText.js confirmAction: 빨강은 지우기·내보내기·빼기·덮어쓰기만).
 * 단추 두 개는 반씩 나눠 누르는 칸을 크게(.sheet-actions). 동작 단추는 Busy 라 누른 뒤에만 돌이를 보여요.
 * replaceSheet(기본 켬): 다른 시트 위에서 열리면 그동안 아래 시트를 숨겨요(시트 위 시트 없음). 확인을 닫으면 아래 시트가 다시 보여요.
 * 실패는 onError 로(시트는 열린 채, 부른 쪽이 닫거나 알림).
 */
export function ConfirmSheet({ open, onClose, onCancel = onClose, title, note, children, confirm, onConfirm, onError, danger, disabled = false, cancel, replaceSheet = true }) {
  const { t } = useT();
  const act = confirm == null || danger == null ? confirmAction(title) : null;
  const red = danger ?? act.danger;
  return (
    <Sheet open={open} onClose={onClose} title={title} replace={replaceSheet}>
      {note ? <p className="sheet-note confirm-note">{note}</p> : null}
      {children}
      <div className="sheet-actions">
        <button type="button" className="btn text lg" onClick={() => { haptic('tap'); onCancel(); }}>{cancel || t('common.cancel')}</button>
        <Busy className={`btn lg ${red ? 'danger-solid' : 'primary'}`} disabled={disabled} onClick={onConfirm} onError={onError}>{confirm ?? act.label}</Busy>
      </div>
    </Sheet>
  );
}

/** 시트의 한 줄 동작. sub 는 이름 아래 작은 설명(있을 때만). */
export function SheetAction({ icon, children, onClick, danger = false, sub }) {
  const Glyph = icon ? Icon[icon] : null;
  return (
    <button type="button" className={`sheet-item${danger ? ' danger' : ''}${sub ? ' has-sub' : ''}`} onClick={() => { haptic('tap'); onClick(); }}>
      {Glyph ? <Glyph size={20} /> : null}
      {sub ? <span className="sheet-item-text"><span>{children}</span><small>{sub}</small></span> : <span>{children}</span>}
    </button>
  );
}

// ---------- 알림 줄

/**
 * 화면 가운데 위(머리줄 바로 아래, 안내 띠가 있으면 그 아래)에 잠깐 뜨는 알림 줄. [node, toast] 를 돌려줘요.
 * 모양은 Mac 과 같은 진한 알약(@app/ui/toast.css, 2026-12-15 소유자 결정: 아래쪽은 눈에 잘 띄지 않음).
 * toast(text, tone?, ms?, action?) — 옛 꼴 그대로. 또는 toast(text, tone?, { ms, action }).
 */
export function useToast() {
  const [toast, setToast] = useState(null);
  // 사라질 때는 짧게 위로 빠지며 흐려진 뒤 지웁니다(@app/ui/toast.css 의 .toast.leaving, --dur-leave 190ms).
  const [leaving, setLeaving] = useState(false);
  const dismiss = useCallback(() => setLeaving(true), []);
  useEffect(() => {
    setLeaving(false);
    if (!toast) return undefined;
    const t = setTimeout(dismiss, toast.ms || 3200);
    return () => clearTimeout(t);
  }, [toast, dismiss]);
  useEffect(() => {
    if (!leaving) return undefined;
    const t = setTimeout(() => { setToast(null); setLeaving(false); }, 190);
    return () => clearTimeout(t);
  }, [leaving]);
  const node = toast ? (
    <div key={toast.at} className={`toast ${toast.tone || ''}${leaving ? ' leaving' : ''}`} role="status" onClick={dismiss}>
      {toast.tone === 'bad' ? <Icon.Info size={18} /> : toast.tone === 'info' ? <Icon.Bell size={18} /> : <Icon.Check size={18} />}
      <span>{toast.text}</span>
      {toast.action ? <button type="button" className="toast-action" onClick={(e) => { e.stopPropagation(); toast.action.onClick(); dismiss(); }}>{toast.action.label}</button> : null}
    </div>
  ) : null;
  // 띄우는 함수는 늘 같은 함수입니다(효과의 의존값으로 써도 그릴 때마다 다시 돌지 않게).
  // 실패 톤은 'bad' 하나예요('error' 로 불러도 'bad' 로 그려 체크 표시가 붙지 않게).
  const show = useCallback((text, tone = '', ms, action = null) => {
    const o = ms && typeof ms === 'object' ? ms : { ms, action };
    const act = o.action || null;
    setToast({ text, tone: tone === 'error' ? 'bad' : tone, ms: act && !o.ms ? 5000 : o.ms, action: act, at: Date.now() });
  }, []);
  return [node, show];
}

// ---------- 당겨서 새로고침과 길게 누르기

const PULL_AT = 64;
/** 당겨서 새로 고침 스피너가 한 번 보이면 남는 최소 시간(ms, 문법 2-6 'C 당기기'). 받기가 빨라도 깜빡이지 않게 표시에만 걸어요. */
export const PULL_MIN_MS = 500;
/** 끝난 뒤 칸이 줄어드는 시간(ms). mobile.css 의 .pull height 전환과 같아요. */
const PULL_CLOSE_MS = 220;
/** 다시 읽는 동안 도는 표시를 위해 비워 두는 칸 높이(px). */
const PULL_HOLD = 52;
/** iOS 에서 놓은 뒤 튕김이 돌아오며 칸 높이에 닿기를 기다리는 가장 긴 시간(ms). 그 안에 닿지 않으면 칸을 220ms 에 열어요. */
const PULL_CATCH_MS = 700;
// 당기는 동안: 새로고침 아이콘이 당긴 만큼 돌며 짙어지고, 놓을 자리(PULL_AT)에 닿으면 다 짙어져요(상용 앱과 같은 모양).
// 손가락을 따라 장면마다 바뀌는 값이라 React 상태가 아니라 요소의 모양(transform·opacity)에 바로 써요(usePull 의 paint).
export function pullIconStyle(progress) {
  const p = Math.max(0, Math.min(1, progress));
  return { transform: `rotate(${Math.round(p * 270)}deg)`, opacity: 0.35 + p * 0.65 };
}
const PullIcon = forwardRef(function PullIcon(_, ref) {
  const st = pullIconStyle(0);
  return <span ref={ref} className="pull-icon" style={st}><Icon.Refresh size={22} /></span>;
});

/** 스크롤 칸이 당기는 끝에 닿아 있는지(맨 위, edge 'bottom' 이면 맨 아래. 1px 은 소수점 여유). */
export function atPullEdge(el, edge = 'top') {
  if (!el) return false;
  return edge === 'bottom' ? el.scrollTop + el.clientHeight >= el.scrollHeight - 1 : el.scrollTop <= 0;
}
/** 스크롤 칸이 끝을 넘어 튕겨 나간 거리(px): 맨 위는 음수 scrollTop, 맨 아래는 끝을 넘은 만큼(iOS 고무줄 튕김 중에만 0 보다 커요). */
export function bounceOf(el, edge = 'top') {
  if (!el) return 0;
  return Math.max(0, edge === 'bottom' ? el.scrollTop + el.clientHeight - el.scrollHeight : -el.scrollTop);
}
/** iOS 고무줄 튕김이 손가락 거리 x(px)에서 내용을 미는 거리(UIScrollView 와 같은 꼴, dim: 칸 높이). scrollTop 이 튕김을 알려 주지 않을 때의 어림값. */
export function rubberBand(x, dim, c = 0.55) {
  if (!(x > 0) || !(dim > 0)) return 0;
  return (1 - 1 / ((x * c) / dim + 1)) * dim;
}
/** 당김 표시의 모양: 칸 높이(box) + 튕겨 난 틈(gap) 을 합친 보이는 높이로 { show(8px 넘으면 보임), progress(0~1), armed(놓으면 새로 고침) }. */
export function pullLook(box, gap) {
  const v = box + gap;
  return { show: v > 8, progress: Math.max(0, Math.min(1, v / PULL_AT)), armed: v >= PULL_AT };
}
// iOS 는 목록 칸이 스스로 튕겨요(mobile.css .scroll 의 overscroll-behavior-y: contain). 당김 표시는 그 튕김 위에 얹고, 다른 기기는 칸 높이를 직접 늘려 같은 모양을 그려요.
const nativeBounce = () => Capacitor.getPlatform() === 'ios';

/**
 * 목록을 맨 위에서 아래로 당기면 onRefresh 를 부릅니다. 돌려주는 bind 를 스크롤 칸에, indicator 를 그 칸 맨 위에 둡니다.
 * usePull(onRefresh, { edge = 'top', failLine = true })
 *  - edge 'bottom': 방·스레드·작업 대화처럼 맨 위가 이전 메시지인 칸. 맨 아래(최신 끝)에서 위로 밀어 올리면 새로 읽고, indicator 는 칸 맨 끝에 둡니다(Mac U-002 와 같은 규칙).
 *  - 실패(U-001): onRefresh 가 던지면 칸 안에는 줄을 그리지 않고 앱 맨 위 안내 띠(@app/lib/appNotice.js)에 '새로고침하지 못했어요.' + ↻ 를 올려요.
 *    다음에 성공하거나 칸이 사라지면 내려요(2026-12-15 소유자 결정: 붉은 글 + [다시 시도] 대신 띠 하나).
 *  - 안내 띠의 ↻ 는 Mac 과 같은 등록부(@app/lib/usePullRefresh.js registerPull)로 지금 보이는 칸의 run 을 불러요(같은 도는 아이콘).
 *  - 화면 쪽 약속: ① 실패하면 throw(삼키지 않기), ② 실패해도 지금 보이는 목록·숫자는 지우지 않기(띠만 뜸).
 *  - 돌려주는 값: { bind, indicator, busy, retry(= run), edge }
 * iOS 기본 당겨서 새로 고침처럼 화살표·글 없이 아이콘 하나: 당기는 동안 아이콘이 돌며 짙어지고, 놓으면 그 자리에서 돌다가(최소 500ms) 칸이 220ms 에 줄어들어요.
 * 손가락을 따라가는 동안에는 React 상태를 바꾸지 않아요(2026-12 움직임 2차). 표시 요소(.pull)의 --g(튕겨 난 틈)와 아이콘의 transform·opacity 만 바로 쓰고,
 * 상태는 끌기 시작·놓기·기준선(PULL_AT)을 넘을 때만 바뀌어요.
 *  - iOS: 목록 칸이 스스로 튕기고(소유자 결정: 튕김 켜기) 표시는 그 틈 가운데에 떠요. 놓은 뒤 튕김이 돌아오며 틈이 도는 칸 높이(52)에 닿는 순간
 *    칸을 52 로 열고 스크롤을 끝으로 되돌려, 내용이 그 자리에 멈춘 채 아이콘이 돌아요(높이를 조금씩 키우지 않음).
 *  - 다른 기기(Android·개발 화면): 튕김이 없어 예전처럼 칸 높이를 손가락만큼(0.45배) 늘려요. 이때도 요소에 바로 쓰고 다시 그리지 않아요.
 * busy: 받는 중(스피너가 보이는 동안). 화면은 이 동안 같은 목록의 막대를 숨겨요(@app/lib/loadPhase.js 의 loadIndicator, 한 영역에 표시 하나).
 */
// 가로로 미는 영역: 여기서 시작한 손가락은 당겨서 새로 고침을 일으키지 않아요.
// 손가락이 처음 움직인 방향: 6px 안이면 아직 모름(wait), 가로가 더 크면 side, 아니면 vertical.
export function pullDirection(dx, dy, slop = 6) {
  if (Math.abs(dx) < slop && Math.abs(dy) < slop) return 'wait';
  return Math.abs(dx) > Math.abs(dy) ? 'side' : 'vertical';
}
export const H_SCROLL = '.chat-chips, .marble-maps, pre, .md-table, [data-hscroll]';
export function usePull(onRefresh, { edge = 'top' } = {}) {
  const { t } = useT();
  const [dragging, setDragging] = useState(false); // 손가락이 당기는 중(끌기 시작·놓을 때만 바뀜)
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(false); // iOS: 놓은 뒤 튕김이 돌아와 도는 칸 높이에 닿기를 기다리는 중
  const [closing, setClosing] = useState(false);
  const [anchor, setAnchor] = useState(null); // 도는 표시 요소(보이는지·스크롤 칸을 찾는 데 씀)
  const pullEl = useRef(null);
  const mark = useRef(null);
  const icon = useRef(null);
  const failKey = useRef({}); // 안내 띠에 올린 실패의 열쇠(이 칸 하나)
  const start = useRef(null);
  const startX = useRef(0);
  const decided = useRef(false);
  const armed = useRef(false);
  const gesture = useRef(null); // 끄는 중: { native, d(다른 기기의 칸 높이), g(iOS 의 튕겨 난 틈) }
  const closeTimer = useRef(null);
  const box = useRef(null); // 당기는 스크롤 칸(아래 끝 칸을 맨 아래에 붙여 두는 데 씀)
  const alive = useRef(true);
  const bottom = edge === 'bottom';
  const h = busy && !wait ? PULL_HOLD : 0;
  const setPullEl = useCallback((el) => { pullEl.current = el; setAnchor(el); }, []);
  useEffect(() => { alive.current = true; const key = failKey.current; return () => { alive.current = false; clearTimeout(closeTimer.current); clearFail(key); }; }, []);
  // 손가락을 따라 장면마다: 튕겨 난 틈(--g)과 아이콘의 돌기·짙기만 바로 써요(배치는 바꾸지 않음).
  const paint = useCallback((boxH, gap) => {
    const look = pullLook(boxH, gap);
    pullEl.current?.style.setProperty('--g', `${Math.round(gap)}px`);
    if (mark.current) mark.current.style.opacity = look.show ? '' : '0';
    if (icon.current) {
      const st = pullIconStyle(look.progress);
      icon.current.style.transform = st.transform;
      icon.current.style.opacity = String(st.opacity);
    }
    return look;
  }, []);
  // 아래 끝 칸: 표시가 자라거나 도는 동안 칸을 맨 아래에 붙여 둬요(자란 표시가 보이게). iOS 에서 튕김이 돌아오기를 기다리는 동안은 건드리지 않아요(튕김이 끊겨요).
  // 사람이 당기지 않고(안내 띠의 ↻) 읽을 때는 이미 맨 아래 근처일 때만 붙여요(읽던 옛 글에서 끌어내리지 않게, Mac 과 같음).
  useLayoutEffect(() => {
    if (!bottom || wait || !(h > 0 || busy)) return;
    if (box.current) { box.current.scrollTop = box.current.scrollHeight; return; }
    const el = anchor && scrollParentOf(anchor);
    if (el && el.scrollHeight - el.clientHeight - el.scrollTop <= 48) el.scrollTop = el.scrollHeight;
  }, [bottom, h, busy, wait, anchor]);
  // 끌기를 놓은 뒤: 다른 기기는 손가락만큼 늘였던 칸을 React 가 정한 높이로 되돌려요(이때는 .dragging 이 빠져 220ms 에 줄거나 52 로 열려요).
  useLayoutEffect(() => {
    if (dragging || !pullEl.current) return;
    pullEl.current.style.height = `${h}px`;
  }, [dragging]); // eslint-disable-line react-hooks/exhaustive-deps
  // iOS: 놓은 뒤 튕김이 돌아오다 틈이 도는 칸 높이(52) 아래로 내려온 순간 칸을 52 로 열고 스크롤을 끝으로 되돌려요(보이는 자리는 그대로, 거기서 멈춤).
  // 튕김을 알 수 없거나 이미 끝났으면 칸을 220ms 에 열어요.
  useEffect(() => {
    if (!wait) return undefined;
    const el = box.current;
    const p = pullEl.current;
    let done = false;
    let frame = 0;
    const settle = (caught) => {
      if (done) return;
      done = true;
      if (caught && el && p) {
        p.style.transition = 'none';
        p.style.height = `${PULL_HOLD}px`;
        el.scrollTop = bottom ? el.scrollHeight : 0;
        void p.offsetHeight;
        p.style.transition = '';
      }
      p?.style.setProperty('--g', '0px');
      setWait(false);
    };
    const check = () => {
      frame = 0;
      const g = bounceOf(el, edge);
      if (g <= 0) settle(false);
      else if (g <= PULL_HOLD) settle(true);
      else p?.style.setProperty('--g', `${Math.round(g)}px`);
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(check); };
    if (!el || !p) settle(false);
    else {
      check();
      el.addEventListener('scroll', onScroll, { passive: true });
    }
    const timer = setTimeout(() => settle(false), PULL_CATCH_MS);
    return () => { done = true; clearTimeout(timer); cancelAnimationFrame(frame); el?.removeEventListener('scroll', onScroll); };
  }, [wait]); // eslint-disable-line react-hooks/exhaustive-deps
  const busyRef = useRef(null); // 읽는 중인 run(겹쳐 불러도 하나)
  const run = useCallback((waitBounce = false) => {
    if (busyRef.current) return busyRef.current;
    const job = (async () => {
      const since = Date.now();
      clearTimeout(closeTimer.current);
      setClosing(false);
      setWait(waitBounce === true);
      setBusy(true);
      // 실패는 안내 띠로(보이던 목록은 화면이 그대로 둠, 띠의 ↻ = 같은 run). 성공하면 띠에서 내려요.
      let failed = false;
      try { await onRefresh?.(); } catch { failed = true; }
      if (!alive.current) return;
      if (failed) reportFail(failKey.current, { retry: () => runRef.current?.() });
      else clearFail(failKey.current);
      // 표시에만 최소 시간을 겁니다(목록은 이미 바뀌어 있어요).
      const left = PULL_MIN_MS - (Date.now() - since);
      if (left > 0) await new Promise((done) => setTimeout(done, left));
      if (!alive.current) return;
      setWait(false);
      setBusy(false);
      setClosing(true);
      closeTimer.current = setTimeout(() => setClosing(false), PULL_CLOSE_MS);
    })().finally(() => { busyRef.current = null; });
    busyRef.current = job;
    return job;
  }, [onRefresh, anchor]);
  const runRef = useRef(run);
  runRef.current = run;
  // 안내 띠의 ↻·새로고침 등록부(Mac 과 같은 registerPull): 이 칸이 보이는 동안(숨은 탭·뒤에 깔린 화면은 아님) 같은 run 을 불러요.
  // 맨 위 칸은 맨 위로 올려 도는 표시가 보이게 해요.
  const canRefresh = !!onRefresh;
  useEffect(() => {
    if (!anchor || !canRefresh) return undefined;
    const visible = () => !document.hidden && anchor.isConnected && !anchor.closest('[inert]') && (anchor.parentElement?.getClientRects().length ?? 0) > 0;
    const reveal = () => {
      const el = box.current || scrollParentOf(anchor);
      if (el && !bottom) el.scrollTop = 0;
    };
    return registerPull({ visible, refresh: () => runRef.current(), el: anchor, reveal });
  }, [anchor, bottom, canRefresh]);
  // 끌기를 끝내요. keep: iOS 에서 새로 고침으로 이어질 때는 튕겨 난 틈(--g)을 그대로 둬요(도는 아이콘이 그 틈에서 이어서 돌아요).
  const endDrag = (keep = false) => {
    const gs = gesture.current;
    gesture.current = null;
    if (!gs) return null;
    setDragging(false);
    if (!(keep && gs.native)) pullEl.current?.style.setProperty('--g', '0px');
    return gs;
  };
  const bind = {
    onTouchStart: (e) => {
      box.current = e.currentTarget;
      // 가로로 미는 줄(칩 줄·맵 고르기·코드·표)에서 시작한 손가락은 당겨서 새로 고침으로 보지 않아요(좌우로 밀다 새로 고침이 걸리지 않게).
      const sideways = e.target?.closest?.(H_SCROLL);
      // 시트는 body 에 그려도 React 이벤트는 그 시트를 연 화면으로 올라와요. 시트 안 손가락이 뒤에 깔린 목록까지 새로 고치지 않게 해요.
      const sheet = e.target?.closest?.('.sheet');
      const behind = !!sheet && !sheet.contains(e.currentTarget);
      start.current = atPullEdge(e.currentTarget, edge) && !busy && !sideways && !behind ? e.touches[0].clientY : null;
      startX.current = e.touches[0].clientX;
      decided.current = false;
      armed.current = false;
    },
    onTouchMove: (e) => {
      if (start.current === null) return;
      const raw = e.touches[0].clientY - start.current;
      // 처음 움직임이 가로 쪽이면 이 손가락은 새로 고침이 아니에요(방향을 한 번 정하면 끝까지 그대로).
      if (!decided.current) {
        const way = pullDirection(e.touches[0].clientX - startX.current, raw);
        if (way === 'wait') return;
        decided.current = true;
        if (way === 'side') { start.current = null; endDrag(); return; }
      }
      const el = e.currentTarget;
      const dy = bottom ? -raw : raw; // 아래 끝 칸은 위로 밀어 올린 거리
      // 끝에서 멀어지는 쪽으로 시작한 손가락은 목록 스크롤이에요: 당김을 시작하지 않아요(맨 위에서 스크롤할 때마다 화면 전체를 두 번 다시 그리던 것, 2026-12 2차 측정).
      if (!gesture.current && dy <= 0) { start.current = null; return; }
      // 끌기마다 한 번만 다시 그려요. 내용이 칸보다 짧으면 iOS 도 튕기지 않아 처음부터 칸 높이를 늘려요.
      if (!gesture.current) { gesture.current = { native: nativeBounce() && el.scrollHeight > el.clientHeight + 1, d: 0, g: 0 }; setDragging(true); }
      const gs = gesture.current;
      const away = dy <= 0 || (!bottom && el.scrollTop > 0); // 끝에서 멀어짐(목록을 스크롤하는 중)
      const real = bounceOf(el, edge);
      // 24px 넘게 당겼는데도 칸이 튕기지 않으면(튕김을 알려 주지 않거나 막힌 칸) 이 끌기는 칸 높이를 늘리는 쪽으로 바꿔요.
      if (gs.native && !away && dy > 24 && real <= 0) { gs.native = false; paint(0, 0); }
      let look;
      if (gs.native) {
        // iOS: 칸이 스스로 튕겨요. 튕겨 난 틈은 scrollTop 으로 읽고, 아직 알려 주지 않으면 손가락 거리로 어림해요.
        gs.g = away ? 0 : real > 0 ? real : rubberBand(dy, el.clientHeight);
        look = paint(0, gs.g);
      } else {
        gs.d = away ? 0 : Math.min(110, dy * 0.45);
        if (pullEl.current) pullEl.current.style.height = `${gs.d}px`;
        if (bottom) el.scrollTop = el.scrollHeight;
        look = paint(gs.d, 0);
      }
      if (look.armed && !armed.current) { armed.current = true; haptic('select'); }
      if (!look.armed) armed.current = false;
    },
    onTouchEnd: () => {
      if (start.current === null) return;
      start.current = null;
      const go = armed.current;
      armed.current = false;
      const gs = endDrag(go);
      if (gs && go) run(gs.native);
    },
  };
  const spinning = busy || closing;
  const spinner = (
    <div ref={setPullEl} className={`pull${bottom ? ' bottom' : ''}${busy ? ' busy' : ''}${dragging ? ' dragging' : ''}`} style={{ height: h }} aria-hidden={busy ? undefined : 'true'}>
      {/* 다시 읽는 동안: 같은 새로고침 아이콘이 다 읽을 때까지 돌아요(글자 없이, 2026-12-14 소유자 결정). 도는 움직임은 공용 .spin 을 그대로 써요. */}
      {spinning || dragging ? (
        <span ref={mark} className="pull-mark" style={spinning ? undefined : { opacity: 0 }}>
          {spinning ? <span className="spin icon-spin pull-icon" role={busy ? 'status' : undefined} aria-label={busy ? t('mobile.parts.refreshing') : undefined}><Icon.Refresh size={22} /></span> : <PullIcon ref={icon} />}
        </span>
      ) : null}
    </div>
  );
  return { bind, indicator: spinner, busy, retry: run, edge };
}

/** 길게 누르기(0.45초). 누르는 동안 손가락이 움직이면(스크롤) 취소합니다. 짧게 누르면 onTap. */
export function useLongPress(onLong, { onTap, ms = 450 } = {}) {
  const timer = useRef(null);
  const origin = useRef(null);
  const fired = useRef(false);
  const clear = () => { clearTimeout(timer.current); timer.current = null; };
  return {
    onTouchStart: (e) => {
      fired.current = false;
      origin.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      clear();
      timer.current = setTimeout(() => { fired.current = true; haptic('press'); onLong(); }, ms);
    },
    onTouchMove: (e) => {
      const o = origin.current;
      if (o && (Math.abs(e.touches[0].clientX - o.x) > 8 || Math.abs(e.touches[0].clientY - o.y) > 8)) clear();
    },
    onTouchEnd: (e) => {
      // 길게 눌러 시트가 열린 뒤 손을 뗄 때 생기는 클릭은 시트 바깥으로 전달하지 않습니다.
      if (fired.current) e.preventDefault();
      clear();
    },
    onTouchCancel: clear,
    // 마우스(개발 화면)의 오른쪽 단추와 Android 의 길게 누름이 함께 오면 한 번만 엽니다.
    onContextMenu: (e) => { e.preventDefault(); if (!fired.current) { fired.current = true; onLong(); } },
    onClick: (e) => { if (fired.current) { e.preventDefault(); fired.current = false; return; } onTap?.(e); },
  };
}

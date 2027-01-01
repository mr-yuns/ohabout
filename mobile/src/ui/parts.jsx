// 폰 화면의 작은 부품: 머리줄, 아이콘 단추, 아바타, 묶음 목록 줄, 켜고 끄는 단추, 아래에서 올라오는 메뉴, 알림 줄,
// 빈 화면·불러오는 중·오류 화면, 당겨서 새로고침, 길게 누르기.
import React, { createContext, forwardRef, memo, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Capacitor } from '@capacitor/core';
import { Icon as AppIcon } from '@app/lib/icons.jsx';
import { initial } from '@app/lib/format.js';
import { clearProfiles, faceHidden, profileNow, useProfile } from '@app/lib/profiles.js';
import { useT } from '@app/lib/i18n.jsx';
import { t as tCore } from '@core/i18n/index.mjs';
import { haptic } from './haptics.js';
import { prefersInstantSheet, prefersReducedMotion, voiceOverOn } from './motion.js';
import { KEYBOARD_EASE, KEYBOARD_EVENT, KEYBOARD_MS, keyboardLeaves, keyboardPx } from './keyboard.js';
import { ROOM_EVENT, fieldRoom } from './kbRoom.js';
import { isTextField } from './focusZoom.js';
import { softFocus } from './softFocus.js';
import { fieldWatch } from '@app/lib/modal.js';
import { busyState } from '@app/lib/busy.js';
import { useShownWhile } from '@app/lib/loadPhase.js';
import { PressGuard, useFreshText, useSettling } from '@app/lib/pressGuard.js';
import { confirmAction, splitConfirmTitle } from '@app/lib/confirmText.js';
import { clearFail, notePullFail, reconnectIfDown, reportFail, useConnDown, useFailSpot, useHideDown, useSayOnce } from '@app/lib/appNotice.js';
import { failWhy, settled } from '@app/lib/failure.js';
import { registerPull, scrollParentOf } from '@app/lib/usePullRefresh.js';
import { useToastPlace } from './toastPlace.js';

// 유리 공용 부품(Mac 과 같은 파일 @app/ui/glass.jsx · glass.css, 2026-12 글라스 개편). 쓰는 법은 design/glass-redesign/COMPONENTS.md.
// 폰의 Badge(무채색·강조 개수)와 이름이 겹치지 않게 빨간 숫자는 CountBadge, 회색 점은 NewDot 이에요.
export { Aurora, CodeInput, CountBadge, DrawCheck, GlassPanel, LiquidSeg, NewDot, Odometer, RingButton, codeDigits } from '@app/ui/glass.jsx';
import { WorkSpin } from '@app/ui/WorkSpin.jsx';
import { clearPictures } from './pictureCache.js';
import { glide, letGo, motionToken, rowsInView, seen, slideRows } from './glide.js';
import { leaveSheet } from './leave.jsx';
import { H_SCROLL } from './hScroll.js';
import { toEnd } from './setTop.js';
export { WorkSpin };
export { SLIDE_ITEM, StepRange } from '@app/ui/slide.jsx'; // 고르는 부품의 공용 움직임(Mac 과 같은 표시·스프링·움직임 줄이기)
export { SlideGroup } from './segStack.jsx';

// 데스크톱 아이콘 묶음에 폰에서만 쓰는 것(사진 찍기·사진·신고 깃발)을 같은 선 굵기·모양으로 더합니다.
const Line = ({ size = 16, sw = 1.6, children, ...rest }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>{children}</svg>
);
const PHONE_ICONS = {
  Camera: (p) => <Line {...p}><path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h1.6l1.4-2h5l1.4 2h1.6A2.5 2.5 0 0 1 20 8.5v8A2.5 2.5 0 0 1 17.5 19h-11A2.5 2.5 0 0 1 4 16.5z" /><circle cx="12" cy="12.5" r="3.4" /></Line>,
  Photo: (p) => <Line {...p}><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" /><circle cx="9" cy="10" r="1.7" /><path d="m20.5 16-4.6-4.6a1.4 1.4 0 0 0-2 0L5 20.2" /></Line>,
  /* 글 고르기: 글자 사이의 커서와 고른 자리 */
  TextPick: (p) => <Line {...p}><path d="M12 5v14M9.5 3.5c1.4 0 2.5.6 2.5 1.8 0-1.2 1.1-1.8 2.5-1.8M9.5 20.5c1.4 0 2.5-.6 2.5-1.8 0 1.2 1.1 1.8 2.5 1.8" /><path d="M7.5 8H5a1.5 1.5 0 0 0-1.5 1.5v5A1.5 1.5 0 0 0 5 16h2.5M16.5 8H19a1.5 1.5 0 0 1 1.5 1.5v5A1.5 1.5 0 0 1 19 16h-2.5" /></Line>,
  /* 왼쪽 목록 여는 단추: 두 줄 */
  Lines: (p) => <Line {...p}><path d="M4 9h16M4 15h10" /></Line>,
  /* 고른 채널 탭: 말풍선 둘을 모두 채워요 */
  ChannelsFill: (p) => <Line {...p}><path fill="currentColor" d="M16 10a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 14.286V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" /><path fill="currentColor" d="M19 9h1a2 2 0 0 1 2 2v10.286a.71.71 0 0 1-1.212.502l-2.202-2.202A2 2 0 0 0 17.172 19H10a2 2 0 0 1-2-2v-1.5h7a4 4 0 0 0 4-4z" /></Line>,
  Flag: (p) => <Line {...p}><path d="M5 21V4" /><path d="M5 4.5c2.2-1.2 4.4-1.2 6.6 0s4.4 1.2 6.6 0v9c-2.2 1.2-4.4 1.2-6.6 0s-4.4-1.2-6.6 0" /></Line>,
};
// 폰에서만 쓰는 아이콘도 Mac 묶음처럼 memo(같은 값이면 다시 그리지 않음)
export const Icon = { ...AppIcon, ...Object.fromEntries(Object.entries(PHONE_ICONS).map(([name, Draw]) => [name, memo(Draw)])) };

export { haptic };
// 코어가 열쇠(key·params)를 실어 던진 오류는 보는 사람의 언어로 풀어요(message 는 한국어 원문).
// quiet: 사용자가 스스로 그만둔 일의 늦은 결과라 말할 것이 없어요(빈 글은 알림·오류 줄이 그리지 않음).
export const errorText = (e, fallback) => (e?.quiet ? '' : (e?.key && tCore.has(e.key) ? tCore(e.key, e.params) : e && typeof e.message === 'string' && e.message) || fallback || tCore('mobile.message.tryLater'));

/** 화면 어디서나 폰 다리(room)를 꺼내 씁니다(아바타 사진 받기 등). */
// 폰 이모지 판의 자주 사용 줄에 보일 최대 개수(소유자 결정 7개). 좁은 폰은 판의 한 줄 칸 수만큼만 보여요(EmojiPicker quickFit).
export const EMOJI_QUICK_MAX = 7;
export const RoomContext = createContext(null);
/** 이 화면 층이 지금 보이는지(Nav.jsx 가 줌). body 에 그리는 것(시트·사진 보기·게임 판)은 층이 가려져도 남아 있어, 이것을 보고 비켜요 */
export const LayerShown = createContext(true);
/** 이 화면 층의 요소(ref). 덮여도 남는 시트(Sheet stay)는 body 가 아니라 여기에 그려, 화면을 밀 때 그 층과 함께 움직여요 */
export const LayerBox = createContext(null);
/** 이 화면 층 바로 위를 덮은 화면의 종류(render 의 kind). 맨 위면 '', 다른 탭에 둔 층이면 'away' */
export const LayerOver = createContext('');
/** 화면이 가려지면(알림을 눌러 다른 화면이 열림) 닫아요: 화면 위를 덮는 사진 보기·게임 판 */
export function useCloseUnseen(onClose) {
  const here = useContext(LayerShown);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => { if (!here) close.current?.(); }, [here]);
}
export const useRoom = () => useContext(RoomContext);

// ---------- 머리줄

/**
 * 화면 위 머리줄. 왼쪽 뒤로 단추, 가운데 제목(작은 부제), 오른쪽 단추들.
 * @param {{ title: React.ReactNode, sub?: React.ReactNode, onBack?: Function, right?: React.ReactNode, lead?: React.ReactNode }} p
 */
// wide: 제목을 뒤로 단추 바로 옆까지 넓힘(대화방처럼 긴 이름). 실기기 WebKit 에서 '.room-screen .bar' 규칙이 새로 그린 머리줄에 걸리지 않아 요소에 직접 클래스를 둠
// backClose: 뒤로 단추가 덮인 화면(PushedScreen)을 닫는 단추라 Android 뒤로(backTargets.js closeModal)도 이 단추를 눌러요
export function Header({ title, sub, onBack, right, lead, wide = false, titleRef, backClose = false }) {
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
          {onBack ? <IconButton icon="Left" label={t('mobile.parts.back')} onClick={onBack} className="bar-back" size={24} close={backClose} /> : lead}
        </div>
        <div className="bar-title">
          <h1 ref={titleRef} tabIndex={titleRef ? -1 : undefined}>{title}</h1>
          {sub ? <p>{sub}</p> : null}
        </div>
        <div className="bar-side end">{right}</div>
      </header>
    </>
  );
}

/**
 * 지금 화면 위로 오른쪽에서 밀려 들어오는 화면(B6: 채널 정보와 그 아래 구성원·스레드·파일 같은 작은 화면).
 * 화면 이동(routes)을 새로 쌓지 않고 부른 화면의 상태(단계 시트·메시지로 가기 등)를 그대로 쓰려고 그 화면 안에 덮어 그려요.
 * 뒤로 단추·Android 뒤로(role=dialog + data-close)·Esc 로 닫혀요. onPull: 아래로 당겨 다시 읽기.
 */
export function PushedScreen({ open, title, onBack, onPull = null, right = null, className = '', still = false, children }) {
  const [shown, setShown] = useState(open);
  const instant = prefersInstantSheet();
  const pull = usePull(onPull);
  const box = useRef(null);
  const placed = useRef(still && open); // still: 이 화면을 담은 화면이 밀려 들어오는 중이라 처음 한 번은 따로 움직이지 않아요
  useEffect(() => {
    if (open) { setShown(true); return undefined; }
    if (!shown) return undefined;
    if (instant) setShown(false);
    return undefined;
  }, [open, instant, shown]);
  // 밀려 들어오고 빠지는 움직임(화면 쌓기와 같은 길이·곡선). 들어오는 중에 닫거나 빠지는 중에 다시 열면 지금 보이는 자리에서 이어 가요.
  useLayoutEffect(() => {
    if (instant) letGo(box.current);
    if (!shown || !box.current || instant) return undefined;
    if (placed.current) { placed.current = false; return undefined; }
    const run = open
      ? glide([{ el: box.current, from: { x: '100%' }, to: { x: 0 } }], { ms: motionToken('--dur-push'), ease: motionToken('--ease-nav') })
      : glide([{ el: box.current, to: { x: '100%' }, hold: true }], { ms: motionToken('--dur-pop-nav'), ease: motionToken('--ease-nav'), done: () => setShown(false) });
    return run.stop;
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
      <ConfirmSheet open={leaveAsk} onClose={() => setLeaveAsk(false)} title={t('mobile.parts.discardQ')} cancel={t('mobile.parts.keepWriting')} confirm={t('common.close')} danger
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
 * pending: 이 단추로 시작한 일이 아직 끝나지 않음(화면을 닫았다 연 때처럼 단추가 새로 그려져도 처리 중으로 보여요)
 * 누르면 일을 하고, 그동안 다시 누를 수 없는 단추. 실패하면 onError 로 알립니다.
 * 처리 중 표시는 Mac 단추와 같은 규칙(@app/lib/busy.js): 누르면 바로 켜고, 빨리 끝나도 깜빡이지 않게 최소 400ms 보여요.
 * 처리 중이면 앞 아이콘 자리를 스피너가 대신해요(아이콘·스피너·글이 함께 보이지 않게, mobile.css 의 .btn[aria-busy="true"] > svg).
 */
export function Busy({ onClick, children, className = 'btn', disabled = false, onError, busyLabel = '', pending = false, ...rest }) {
  const [running, setBusy] = useState(false);
  const busy = running || pending;
  const machine = useRef(null);
  if (!machine.current) machine.current = busyState({ onChange: setBusy });
  return (
    <button
      type="button"
      className={className}
      disabled={disabled || busy}
      aria-busy={busy}
      onClick={(e) => {
        if (disabled || pending) return undefined;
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
      {...(busy && busyLabel ? { 'aria-label': busyLabel } : {})}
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
export const clearPhotos = () => { photos.clear(); clearProfiles(); clearPictures(); }; // 대화에 붙은 사진도 함께(pictureCache.js)
/** 그 사람의 받아 둔 사진(없거나 아직 받는 중이면 ''). */
export const photoNow = (id, v, name) => { if (faceHidden(profileNow(id), name)) return ''; const src = photos.get(`${id}:${v}`); return typeof src === 'string' ? src : ''; };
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
// 색·사진은 서버가 준 사람 목록과 바뀐 소식에서 기억한 값(Mac 과 같은 @app/lib/profiles.js)이 먼저라 어디서나 같은 얼굴이고, 열어 둔 동안 바뀌면 바로 바뀌어요.
// tone·photoV 는 그 사람을 아직 기억하지 못할 때만 써요(그 자리가 처음 받았을 때의 값이라 낡을 수 있어요). preview: 저장 전 미리 보기, 준 색이 먼저예요.
export function Avatar({ id, name, tone, photoV, size = 'md', ai = false, channel = false, label, letter, photo, preview = false }) {
  const { t } = useT();
  const known = useProfile(ai || channel ? 0 : id);
  const stored = usePhoto(ai || channel || faceHidden(known, name) ? 0 : id, known?.photoV ?? photoV ?? 0);
  const src = photo === undefined ? stored : PHOTO.test(photo) ? photo : '';
  // AI 는 Mac(ui.jsx Avatar)처럼 프로필 색을 쓰지 않고 글쓴이 번호로 정한 색 + 'AI' 글자(로봇 그림 대신, 최종 검토 취향 5).
  const picked = known && !preview ? known.tone : tone;
  const toneNo = !ai && Number.isInteger(picked) ? picked : (Number(id) || 0) % 6;
  const cls = `avatar ${size} tone-${toneNo}${ai ? ' ai' : ''}${channel ? ' channel' : ''}${src ? ' photo' : ''}`;
  return (
    <span className={cls} role={label ? 'img' : undefined} aria-label={label || undefined} aria-hidden={label ? undefined : 'true'}>
      {src ? <img src={src} alt="" /> : ai ? t('chat.msg.bot') : channel ? <Icon.Hash size={20} /> : letter || initial(name)}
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

// guard: 이어 누름 막기(@app/lib/rowGuard.js) · action: 제목 오른쪽 끝의 단추(제목 글과 따로 읽히게 제목 밖에 둬요)
export function Section({ title, action = null, footer, children, className = '', guard }) {
  const head = title ? <h2 className="section-title">{title}</h2> : null;
  return (
    <section className={`section ${className}`.trim()} {...guard}>
      {action ? <div className="section-top">{head}{action}</div> : head}
      <div className="section-body">{children}</div>
      {footer ? <p className="section-foot">{footer}</p> : null}
    </section>
  );
}

/** 접어 둔 설명: 한 줄 머리(꺾쇠) + 펼치면 설명 글. 설정 › 봇·채널 정보 시트의 긴 도움말에 써요. */
export function HelpFold({ title, children, className = '', onToggle }) {
  return (
    <details className={`help-fold ${className}`.trim()} onToggle={onToggle}>
      <summary><Icon.Right size={14} />{title}</summary>
      {children}
    </details>
  );
}

/** 줄 오른쪽 값이 짧은지(한글 다섯 자쯤까지) */
const briefValue = (v) => typeof v === 'string' && [...v].reduce((w, c) => w + (c > '\u2000' ? 1 : 0.55), 0) <= 5;
/** 이름과 값만 보여 주는 줄(누르지 않아요) */
export function KvRow({ title, sub = null, value = null, ...rest }) {
  return (
    <div className={`nav-row info-row kv${briefValue(value) ? ' brief' : ''}`} {...rest}>
      <span className="nav-text"><span className="nav-title">{title}</span>{sub ? <span className="nav-sub">{sub}</span> : null}</span>
      {value === null ? null : <span className="nav-value">{value}</span>}
    </div>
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
  const cls = `${danger ? ' danger' : ''}${briefValue(value) ? ' brief' : ''}`;
  // static: 보기만 하는 줄(누르는 단추가 아니라서 눌림 표시·진동·'버튼' 읽기가 없어요)
  if (isStatic) return <div className={`nav-row static${cls}`}>{body}</div>;
  return (
    <button type="button" className={`nav-row${cls}`} onClick={() => { haptic('tap'); onClick?.(); }} disabled={disabled}>
      {body}
    </button>
  );
}

/** 켜고 끄는 단추(iOS 모양). 줄 전체가 눌리는 칸입니다. */
export function Switch({ checked, onChange, label, hint, icon = null, disabled = false, actions, nested = false }) {
  const id = useId();
  const Row = actions ? 'div' : 'label';
  const Label = actions ? 'label' : 'span';
  return (
    <Row className={`switch-row${nested ? ' nested' : ''}${disabled ? ' disabled' : ''}`}>
      {icon ? <span className="nav-lead" aria-hidden="true">{icon}</span> : null}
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
export function Choice({ checked, onChange, onSame, label, hint, disabled = false, danger = false, name, lead = null, multiple = false }) {
  return (
    <label className={`switch-row${danger ? ' danger' : ''}${disabled ? ' disabled' : ''}`}>
      {lead ? <span className="nav-lead" aria-hidden="true">{lead}</span> : null}
      <span className="nav-text">
        <span className="nav-title">{label}</span>
        {hint ? <span className="nav-sub">{hint}</span> : null}
      </span>
      {/* onSame: 이미 고른 값을 다시 누른 때(라디오는 onChange 가 오지 않아요). 고르기 시트가 그대로 닫히게 줘요(PA7-23). */}
      <input type={multiple ? 'checkbox' : 'radio'} name={name} className="choice" checked={!!checked} disabled={disabled} onChange={() => { haptic('select'); onChange(); }}
        onClick={onSame && checked ? () => { haptic('tap'); onSame(); } : undefined} />
      <Icon.Check size={20} className="choice-mark" />
    </label>
  );
}

/** 막 뜬 오류 글이 화면이나 키보드 밖이면 보이는 데까지 굴려요 */
export const toView = (el) => el?.scrollIntoView?.({ block: 'nearest' });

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
  const Glyph = typeof icon === 'string' ? Icon[icon] || Icon.Chat : null; // 글자가 아니면 그림 그대로(플랫폼 로고)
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
      <span className="empty-icon" aria-hidden="true">{Glyph ? <Glyph size={32} /> : icon}</span>
      {ttl ? <h2 className="empty-title">{ttl}</h2> : null}
      {text ? <p className="empty-text">{text}</p> : null}
      {acts.length ? <div className="empty-actions">{acts}</div> : null}
      {action || null}
    </div>
  );
}

// ---------- 다시 하기: 자리마다 모양이 하나예요(Mac app/src/ui.jsx 의 같은 이름과 같은 모양, 겉모양 @app/ui/retry.css)
// 그림과 글자를 함께 쓰지 않아요. 좁은 곳에는 ↻ 그림만, 넓은 곳에는 글자만. 단추를 문장 안에 끼우지 않고, 화면 하나에 실패를 알리는 곳은 하나예요.
//   · 화면·시트에 보일 것이 하나도 없음  LoadFail(= ErrorState)  가운데 한 줄 + 아래 글자 단추 [다시 시도]
//   · 다른 내용이 보이는 목록·설정·시트    FailRow       왼쪽 회색 글, 오른쪽 끝 ↻. 줄 전체가 한 단추
//   · 쪽으로 받는 목록의 끝               MoreRow       받는 중 → 실패하면 위 한 줄(그 쪽만 다시)
//   · 사진                              그림이 있을 자리 가운데 ↻(글의 사진은 카드 전체가 단추라 Message.jsx 가 .picture-retry-disc 로 직접 그려요)
//   · 제목 옆 새로고침, 답 아래 다시 하기   RefreshButton  ↻ 그림만(누르는 칸 44)
//   · 하는 일이 따로 있음(다시 보내기 등)·큰 단추  RetryButton  글자만
// 끊긴 동안에는 맨 위 띠가 알리므로 단추를 두지 않아요: 못 받아 빈 자리(LoadFail, 묶음을 통째로 못 받은 FailRow)는 "연결되면 보여 드려요", 내용 옆의 줄(FailRow later·beside, MoreRow)은 숨음. 다시 붙으면 스스로 다시 읽어요(@app/lib/appNotice.js).
// 모두 응답 전에는 여러 번 눌러도 한 번만 부르고(busyState), 처리 함수가 동기여도 최소 표시 시간만큼은 처리 중을 보여요.

/** 다시 하기 한 번: [처리 중인지, 단추의 onClick]. 실패는 그 자리의 글이나 onError 가 알려요(없으면 console.error). */
export function useRetryClick(onClick, { onError, disabled = false, busy: outer = false } = {}) {
  const [busy, setBusy] = useState(false);
  const machine = useRef(null);
  if (!machine.current) machine.current = busyState({ onChange: setBusy });
  const shown = busy || outer;
  return [shown, (e) => {
    if (disabled || shown) return undefined;
    return machine.current.click(async () => {
      try { haptic('tap'); await onClick?.(e); } catch (err) { haptic('bad'); if (onError) onError(err); else console.error(err); }
    }).done;
  }];
}
export const Turning = ({ on, size }) => (on ? <i className="spin icon-spin" aria-hidden="true"><Icon.Refresh size={size} /></i> : <Icon.Refresh size={size} />);

/**
 * 글자만 있는 '다시 하기' 단추. 하는 일을 글자로 적어요(기본 '다시 시도'). className 으로 기존 btn 크기·색(btn sm·btn·btn primary lg wide 등)을 골라요.
 * 처리 중에는 글자 자리에 도는 표시만 겹쳐 보여 폭이 변하지 않아요. busyText(선택)는 화면 읽기에만 알려요. describedBy: 실패 글의 id.
 * off: 지금은 할 수 없음(끊긴 동안, 초점만 지켜요).
 */
export function RetryButton({ children, onClick, className = 'btn sm', disabled = false, off = false, onError, describedBy, busy = false, busyText = '', ...rest }) {
  const { t } = useT();
  const [shown, click] = useRetryClick(onClick, { onError, disabled, busy });
  return (
    <button type="button" className={`${className} retry-btn${shown ? ' busy' : ''}`} disabled={disabled} aria-busy={shown || undefined} aria-describedby={describedBy} {...rest} {...(off && { tabIndex: -1, 'aria-disabled': true })} onClick={off ? undefined : click}>
      <span className="retry-label">{children ?? t('common.retry')}</span>
      {shown ? <i className="spin sm" aria-hidden="true" /> : null}
      {shown && busyText ? <span className="sr-only">{busyText}</span> : null}
    </button>
  );
}

/** ↻ 그림만 있는 단추(제목 옆 새로고침, 답 아래 다시 하기). 누르면 ↻ 가 돌아요. label: 화면 읽기 이름(기본 '새로고침'). */
export function RefreshButton({ label, onClick, onError, size = 20, disabled = false, busy = false, className = '' }) {
  const { t } = useT();
  const [shown, click] = useRetryClick(onClick, { onError, disabled, busy });
  return <button type="button" className={`icon-btn refresh-btn${className ? ` ${className}` : ''}`} aria-label={label || t('misc.notice.refresh')} disabled={disabled} aria-busy={shown || undefined} onClick={click}><Turning on={shown} size={size} /></button>;
}

/**
 * 화면·시트에 보일 것이 하나도 없을 때: 가운데 "불러오지 못했어요" + 아래 [다시 시도](App Store 처럼). 아래로 당겨도 다시 읽어요.
 * text: 무엇을 못 불러왔는지 자리만으로 모를 때만. why: 사용자가 할 수 있는 일이 있을 때만 한 줄(@app/lib/failure.js failWhy). more: 옆에 둘 다른 단추.
 * error: 던져진 오류. 다시 해도 같은 것(권한 없음·나감·지워짐, @app/lib/failure.js settled)이면 까닭 한 줄만 두고 단추와 스스로 다시 읽기를 빼요(FailRow·MoreRow 도 같음).
 * 끊긴 동안에도 단추는 그 자리에 비치지 않게 남아 있어요(다시 붙을 때 자리가 튀지 않고 초점도 잃지 않게).
 */
export function LoadFail({ text, why = '', error = null, label, onRetry, more = null, className = '' }) {
  const { t } = useT();
  const id = useId();
  const over = settled(error);
  const down = useConnDown() && !over;
  useFailSpot(onRetry, over);
  const say = useSayOnce();
  const cls = `load-fail${className ? ` ${className}` : ''}`;
  if (over) return <div className={cls} {...say}><p className="load-fail-text">{why || failWhy(t, error) || text || t('common.loadFail')}</p>{more ? <div className="load-fail-acts">{more}</div> : null}</div>;
  return (
    <div className={cls} {...say}>
      <p id={id} className="load-fail-text">{down ? t('common.loadWhenBack') : text || t('common.loadFail')}</p>
      {!down && why ? <p className="load-fail-why">{why}</p> : null}
      {onRetry ? <div className={`load-fail-acts${down ? ' off' : ''}`}><RetryButton className="btn" describedBy={id} off={down} onClick={() => onRetry()}>{label}</RetryButton>{down ? null : more}</div> : null}
    </div>
  );
}
/** 화면 전체를 불러오지 못함(LoadFail 의 화면용 이름). error(던져진 오류 그대로)를 주면 사용자가 할 일이 있을 때만 까닭 한 줄이 붙어요.
 *  onRetry 는 Promise 를 돌려주고, 다시 읽는 동안 오류를 지우지 않아요(뼈대로 갔다가 다시 실패로 돌아와 단추가 튀지 않게). */
export function ErrorState({ error = null, onRetry }) {
  const { t } = useT();
  const why = typeof error?.key === 'string' && error.key.startsWith('mobile.bridge.mac') ? t(error.key, error.params) : failWhy(t, error); // 내 Mac 이 꺼졌거나 답이 없으면 인터넷이 아니라 Mac 을 말해요
  return <LoadFail className="whole" error={error} why={why && error instanceof Error && error.code !== 'offline' ? errorText(error) : why} onRetry={onRetry} />;
}

/**
 * 읽던 자리 지키기: 돌려준 ref 를 붙인 줄이 목록 위에 나타나거나(on) 사라질 때, 그 높이만큼 스크롤을 함께 옮겨 아래 줄들이 화면에서 움직이지 않게 해요
 * (줄은 위 제목 쪽을 밀어 올리며 나타나요). 브라우저가 스스로 하는 스크롤 자리 지킴(overflow-anchor)은 iOS 판마다 있기도 없기도 해서, 줄이 있는 동안 꺼 둬요. 꼭 처음 재기 전에:
 * 재는 순간 브라우저가 먼저 옮기면 목록 끝 가까이(줄 높이 안쪽)에서 어긋나요. 줄이 사라지면 되돌려요: 위에 새 줄이 끼어들 때의 자리 지킴은 브라우저가 해요.
 * 목록이 짧아 옮길 데가 없으면 끝에 그만큼 빈 자리를 둬요.
 */
export function useHoldPlace(on) {
  const row = useRef(null);
  useLayoutEffect(() => {
    const el = row.current;
    const next = el?.nextElementSibling;
    const scroll = on && next ? el.closest('.scroll') : null;
    if (!scroll) return undefined;
    const anchor = scroll.style.overflowAnchor;
    scroll.style.overflowAnchor = 'none';
    const top = () => next.getBoundingClientRect().top;
    const withRow = top();
    el.style.display = 'none';
    const h = withRow - top(); // 줄 높이에 사이 간격까지
    el.style.display = '';
    if (!(h > 0)) { scroll.style.overflowAnchor = anchor; return undefined; } // 숨은 화면
    const pad = scroll.style.paddingBottom;
    const below = parseFloat(getComputedStyle(scroll).paddingBottom) || 0;
    const blank = Math.max(0, scroll.clientHeight - below - (scroll.lastElementChild.getBoundingClientRect().bottom - scroll.getBoundingClientRect().top + scroll.scrollTop)); // 목록 끝에서 칸 끝까지 빈 높이
    const lack = scroll.scrollTop + h - (scroll.scrollHeight - scroll.clientHeight);
    if (lack > 0) scroll.style.paddingBottom = `${below + blank + lack}px`;
    scroll.scrollTop += h;
    let at = scroll.scrollTop; // 줄이 사라지며 문서가 짧아지면 맨 끝에 있던 스크롤이 먼저 당겨져요: 그 앞의 자리에서 셈해요
    const moved = () => { at = scroll.scrollTop; };
    scroll.addEventListener('scroll', moved, { passive: true });
    return () => {
      scroll.removeEventListener('scroll', moved);
      const now = scroll.scrollTop;
      const pulled = now < at && now >= scroll.scrollHeight - scroll.clientHeight - 1;
      scroll.scrollTop = (pulled ? at : now) - h;
      scroll.style.paddingBottom = pad;
      scroll.style.overflowAnchor = anchor;
    };
  }, [on]);
  return row;
}

/**
 * 다른 내용이 보이는 곳의 실패 한 줄: 왼쪽 회색 글, 오른쪽 끝 ↻(iOS 설정·메일처럼). 줄 전체가 한 단추라 누르는 칸은 늘 44 이상이에요.
 * later: 받아 둔 목록·내용이 그대로 보이는 채 새로 읽기만 실패한 곳. 스스로 두 번(40초쯤) 더 읽어 보고도 안 될 때만 나타나요(D-24, Mac 과 같음).
 * label: 화면 읽기에서 부르는 이름(기본 '다시 시도'). local: 서버와 상관없는 자리(끊겨 있어도 단추를 둠). fit: 말풍선처럼 폭이 글에 맞는 곳. error: LoadFail 과 같음.
 * above: 목록 위에 끼어드는 줄. 나타나고 사라질 때 그 아래 읽던 줄이 화면에서 움직이지 않아요(useHoldPlace).
 * beside: 줄이 없어도 빠진 것이 없어 보이는 곳(내용 옆·다음 쪽). 끊긴 동안 later·beside 는 숨어요(맨 위 띠 하나만 알림). 글쇠로 가 있던 초점이 이 단추에 있으면 떠날 때까지 글만 두고 ↻ 는 빼요.
 * 그 밖(제목만 있고 그 묶음을 통째로 못 받음)은 비워 두면 없는 것으로 읽히므로 LoadFail 처럼 단추 없이 "연결되면 보여 드려요"가 돼요.
 * stay: 내가 한 일의 결과(바뀌었는지 확인하지 못했어요)처럼 까닭이 사라지면 안 되는 줄. 끊긴 동안에도 글을 그대로 두고 ↻ 만 빼요.
 */
export function FailRow({ text, error = null, label, onRetry, onError, disabled = false, fit = false, local = false, later = false, beside = false, stay = false, above = false, className = '' }) {
  const { t } = useT();
  const over = settled(error);
  const down = useConnDown() && !local && !over;
  const told = useFailSpot(onRetry, local || over, later);
  const extra = later || beside;
  const [hide, hold] = useHideDown(down && extra);
  const say = useSayOnce(told && !hide);
  const [shown, click] = useRetryClick(() => onRetry?.(), { onError, disabled });
  const box = useHoldPlace(above && told && !hide);
  const cls = `fail-row${fit ? ' fit' : ''}${className ? ` ${className}` : ''}`;
  if (!told || hide) return null; // later: 스스로 읽어 보는 동안은 말하지 않아요(보이던 것은 그대로 있음)
  if (over) return <span ref={box} className="fail-row-box" {...say}><span className={cls}><span className="fail-row-text">{failWhy(t, error) || text || t('common.loadFail')}</span></span></span>;
  return (
    <span ref={box} className="fail-row-box" {...say}>
      <button type="button" {...hold} className={`${cls}${shown ? ' busy' : ''}${down ? ' off' : ''}`} disabled={disabled} aria-busy={shown || undefined} aria-disabled={down || undefined} {...(down && { tabIndex: -1 })} onClick={down ? undefined : click}>
        <span className="fail-row-text">{down && !extra && !stay ? t('common.loadWhenBack') : text || t('common.loadFail')}</span>
        {down ? null : <span className="fail-row-icon"><Turning on={shown} size={18} /><span className="sr-only">{label || t('common.retry')}</span></span>}
      </button>
    </span>
  );
}
/** 설정 묶음(Section) 안의 실패 한 줄. 줄 모양은 옆의 설정 줄(.nav-row)과 같아요. */
export function NotLoadedRow({ text, error = null, later = false, onRetry }) {
  return <FailRow className="nav-row" text={text} error={error} later={later} onRetry={onRetry} />;
}
/**
 * 쪽으로 받는 목록의 끝 줄(Mac ui.jsx 와 같은 이름·규칙): 받는 중이면 '불러오는 중', 실패하면 한 줄(누르면 그 쪽만 다시, 보이던 줄은 그대로).
 * 다시 받는 동안에도 실패 줄은 제자리에 있고 ↻ 만 돌아요(onMore 는 그 쪽이 끝나면 풀리는 Promise). as: 목록이 ul 이면 'li'.
 */
export function MoreRow({ loading = false, failed = false, error = null, text, onMore, as: Tag = 'div', className = '' }) {
  const { t } = useT();
  const [again, setAgain] = useState(false);
  const retry = async () => { setAgain(true); try { await onMore?.(); } finally { setAgain(false); } };
  if (failed || again) return <Tag className={`more-row fail${className ? ` ${className}` : ''}`}><FailRow beside text={text} error={error} onRetry={retry} /></Tag>;
  if (loading) return <Tag className={`more-row${className ? ` ${className}` : ''}`}><span role="status">{t('common.loading')}</span></Tag>;
  return null;
}

/**
 * 실패 줄의 모양 하나(U-010, Mac 과 같음). onRetry 는 작은 목록·내용을 불러오지 못했을 때의 다시 받기에만 줘요(→ FailRow).
 * 저장·보내기처럼 사람이 한 일의 실패는 onRetry 없이 붉은 글만 두고, 다시 하는 단추는 그 일을 글자로 따로 둬요. beside·stay: FailRow 와 같음.
 */
export function ErrorLine({ text, onRetry, retryLabel, beside = false, stay = false, className = '' }) {
  if (onRetry) return <div className={`error-line${className ? ` ${className}` : ''}`}><FailRow beside={beside} stay={stay} text={text} label={retryLabel} onRetry={onRetry} /></div>;
  return <div className={`inline-error error-line${className ? ` ${className}` : ''}`} role="alert"><span>{text}</span></div>;
}

// 뼈대(처음 불러오기, 공용 @app/loading.css 의 .sk): 최종 줄과 같은 모양·크기의 회색 덩어리를 바로 그리고, 빛 물결은 300ms 뒤부터 지나가요.
// kind 마다 그 목록의 줄 모양을 따라요.
//  - rooms: 대화 목록·사람 고르기(동그라미 + 두 줄)
//  - agents: 에이전트 목록(36px 둥근 네모 로고 + 두 줄 + 오른쪽 시각)
//  - messages: 대화방(Mac 대화방 뼈대와 같은 글 모양: 아바타 + 이름 줄 + 글 줄, 아래에 붙음)
//  - thread: 에이전트·봇 대화(오른쪽 말풍선 하나 + 왼쪽 답 줄들, 얼굴 없음. 실제 대화처럼 위에서 시작)
//  - rows: 설정 줄(아이콘 없이 제목 + 오른쪽 값)
// still: 실패·기다림 안내가 함께 보이면 물결을 멈춰요(.sk-still).
const SK_LABEL = { rooms: 'mobile.parts.skRooms', channels: 'mobile.parts.skRooms', agents: 'mobile.parts.skAgents', messages: 'mobile.room.loadingMsgs', thread: 'mobile.room.loadingMsgs', rows: 'mobile.parts.skRows', devices: 'mobile.parts.skDevices' }; // 사전 키(그릴 때 풀어요)
const SK_MSG_WIDTH = [72, 46, 88, 58, 36, 64, 50];
const SK_THREAD_WIDTH = [92, 84, 56];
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
    if (kind === 'thread') return <span key={i} className={`${i ? 'sk-line' : 'sk-bubble'} ${sk}`} style={i ? { ...style, width: `${SK_THREAD_WIDTH[(i - 1) % SK_THREAD_WIDTH.length]}%` } : style} aria-hidden="true" />;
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
  // 설정 줄·기기 줄은 실제 카드(.section)에 담아요: 바탕·테두리·여백이 다 불러온 화면과 같아 모양이 바뀌어 보이지 않아요(PA7-44)
  if (kind === 'devices' || kind === 'rows') return (
    <div className={`section skeleton ${kind}`} role="status" aria-label={label || t(SK_LABEL[kind])}>
      <div className="section-body">{Array.from({ length: rows }, (_, i) => row(i))}</div>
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
  if (!el || (el.value && el.getClientRects?.().length === 0)) return; // 접어 둔 칸은 높이가 0으로 재져요: 다시 보일 때 쓰던 글이 한 줄로 줄지 않게 그대로 둬요
  // 재는 동안 겉칸 높이를 붙들어요: 칸이 한 줄로 줄었다 커지면 위의 대화가 늘었다 줄며 맨 아래 글이 입력칸 뒤로 밀려났어요
  const box = el.parentElement;
  const held = box?.style.minHeight;
  if (box) box.style.minHeight = `${box.offsetHeight}px`;
  el.style.height = 'auto';
  if (el.value) el.style.height = `${Math.min(el.scrollHeight, max)}px`;
  el.style.overflowY = el.scrollHeight > max ? 'auto' : 'hidden';
  if (el.value && el.selectionStart === el.value.length && el === document.activeElement) el.scrollTop = el.scrollHeight; // 긴 글의 끝에 이어 쓰는 중: 키보드가 올라와 칸이 낮아져도 쓰는 줄이 보이게
  if (box) box.style.minHeight = held;
}

const sheetFieldMax = fieldMax(0.4);
const composerCap = fieldMax(0.3, 160);
/** 대화·AI 입력칸 한도: 160px(여섯 줄 남짓), 키보드가 떠 있으면 키보드 뺀 화면의 30%이고 대화 세 줄이 남는 만큼(kbRoom.js) */
export const composerMax = (el) => fieldRoom(el, composerCap());

/**
 * ref 칸의 높이를 value 가 바뀔 때, 화면을 돌릴 때, 키보드가 오르내릴 때(keyboard.js 의 KEYBOARD_EVENT) 다시 맞춥니다.
 * max: 높이 한도를 돌려주는 함수(기본: 키보드를 뺀 화면의 40%).
 */
export function useAutoGrow(ref, value, max = sheetFieldMax) {
  const limit = useRef(max);
  limit.current = max;
  const fit = useCallback(() => fitField(ref.current, limit.current(ref.current)), [ref]);
  useEffect(() => { fit(); }, [value, fit]);
  useEffect(() => {
    window.addEventListener('resize', fit);
    window.addEventListener(KEYBOARD_EVENT, fit);
    window.addEventListener(ROOM_EVENT, fit);
    return () => { window.removeEventListener('resize', fit); window.removeEventListener(KEYBOARD_EVENT, fit); window.removeEventListener(ROOM_EVENT, fit); };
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

const placed = new WeakSet();
/** 채워진 글을 이어 쓰는 칸의 onFocus: 저절로 초점을 받을 때 커서를 글 끝에(iOS 는 맨 앞에 둬요). 처음 한 번만이라, 다른 앱에 다녀와도 옮기지 않아요 */
export function caretToEnd({ currentTarget: el }) {
  if (placed.has(el)) return;
  placed.add(el);
  el.setSelectionRange(el.value.length, el.value.length);
  el.scrollTop = el.scrollHeight;
}

/** 붙여 넣는 글이 칸의 글자 수 한도(max)를 넘어 뒤가 잘리는지 */
export const pasteWillCut = (field, pasted, max) => field.value.length - (field.selectionEnd - field.selectionStart) + pasted.length > max + 1;

// ---------- 아래에서 올라오는 메뉴

const SheetFootSlot = createContext(undefined); // undefined = Sheet 밖, null = Sheet 안인데 자리가 아직 없음
const SheetLeaving = createContext(false); // 이 시트를 품은 시트가 닫히는 중

/** 시트 안의 [취소]: 오른쪽 위 ×와 같은 길로 닫아요(쓰던 글이 있으면 먼저 물어요, PA3c-03). */
export const askClose = (e) => e.currentTarget.closest('[role="dialog"]')?.querySelector('[data-close]')?.click();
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
// 화면을 채우는 시트(full: 새 작업, 다 올린 사진)는 한 화면이라 숨기지 않고 못 누르게만 해요(쓰던 글이 뒤에 그대로 보임).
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
  const covered = useSyncExternalStore(sheetSubscribe, () => sheetCovered(sheetLayers, id.current), () => false);
  const top = useSyncExternalStore(sheetSubscribe, () => sheetLayers.at(-1)?.id === id.current, () => false);
  return [covered, top]; // [가려짐, 지금 맨 위 시트인지]
}

// ---------- 시트 끌어 닫기(손가락을 따라가요)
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
/** 끌어 놓은 시트가 끝까지 내려가는 시간(ms): 남은 거리를 놓을 때의 속도로 이어 가되, 보통 닫힘(max)보다 길지 않고 100ms 보다 짧지 않게. */
export function sheetLeaveMs(left, speed, max) {
  return speed > 0.3 ? Math.round(Math.min(max, Math.max(100, left / speed))) : max;
}
/** 끄는 동안 적어 둔 [{ t, v }] 에서 놓기 직전(마지막 100ms) 속도(px/ms). */
function recentSpeed(samples, windowMs = 100) {
  const last = samples.at(-1);
  if (!last) return 0;
  const first = samples.find((p) => last.t - p.t <= windowMs) || last;
  return last.t > first.t ? (last.v - first.v) / (last.t - first.t) : 0;
}
// 작게 여는 시트(peek): 내용 가운데 [data-peek-rest] 묶음은 화면 아래로 내려 두고 앞부분만 보여요. 위로 올리면 손가락을 따라 커져요(iOS 의 두 높이 시트와 같음).
/** 키보드가 떠 있어 낮아진 시트를 절반 자리까지 내리는 거리(px). 키보드가 없어도 줄일 것이 없는 짧은 목록이면 0 */
function typingDrop(el, back) {
  // 키보드가 없을 때의 높이를 그리기 전에 잠깐 재요
  const list = el.querySelector('.sheet-items');
  const { bottom, transition } = back.style;
  const top = list?.scrollTop;
  back.style.transition = 'none';
  back.style.bottom = '0px';
  const drop = peekDrop(el, true);
  back.style.bottom = bottom;
  const h = el.offsetHeight;
  back.style.transition = transition;
  if (list) list.scrollTop = top;
  return drop ? Math.max(0, Math.round(Math.min(globalThis.innerHeight - halfHeight() - el.getBoundingClientRect().top + seen(el).y, h - 64))) : 0;
}
const peekRest = (el) => el?.querySelector('[data-peek-rest]') || null;
const HALF_MIN = 380; // 절반이 이보다 낮은 화면(가로로 든 폰)에서는 제목과 줄 두엇이 보이게
const halfHeight = () => Math.max(HALF_MIN, globalThis.innerHeight / 2);
/** 작게 볼 때 화면 아래로 내려 두는 높이(px). 나머지가 없거나 줄일 것이 거의 없으면 0(처음부터 전체). half: 긴 목록이라 화면의 절반까지만 */
export function peekDrop(el, half = false) {
  if (half) {
    const over = Math.round(el.offsetHeight - halfHeight());
    return over > 96 ? over : 0; // 한두 줄만 더 있으면 처음부터 모두
  }
  const more = peekRest(el);
  if (!more) return 0;
  // 배치된 자리로 재요: 보이는 자리는 나타나는 움직임과 스크롤에 밀려 있어요
  let from = 0;
  let at = more;
  for (; at && at !== el && el.contains(at); at = at.offsetParent) from += at.offsetTop;
  if (at !== el) from -= el.offsetTop;
  const drop = Math.round(el.offsetHeight - from - (parseFloat(getComputedStyle(el).paddingBottom) || 0));
  return drop > 48 ? drop : 0;
}
/** 시트가 쉬는 자리: 0 은 전체, 그보다 크면 그만큼 내려간 작은 높이. 보이지 않는 나머지는 화면 읽기에서도 빼요. */
function restSheet(el, y) {
  el.style.transform = y ? `translateY(${y}px)` : '';
  const more = peekRest(el);
  if (more) { more.style.opacity = y ? '0' : ''; more.inert = y > 0; }
}
/** 끌어 놓은 시트(닫지 않음)가 작은 높이로 갈지: 쓸어 놓은 쪽으로, 천천히 놓았으면 가까운 쪽으로. */
export function sheetGoesLow(off, speed, drop) {
  return Math.abs(speed) > 0.3 ? speed > 0 : off > drop / 2;
}
// 손가락이 시작된 자리로 끌 수 있는지: 손잡이·제목 줄은 'head', 목록은 맨 위이고 안쪽에 따로 스크롤되는 칸·가로 줄·글 칸이 아닐 때 'body'.
// 당겨서 새로 고침이 있는 시트(onPull)의 목록은 그 당김이 먼저라 끌지 않아요(머리로는 끌 수 있음).
function sheetDragZone(target, panel, pullable) {
  if (!target?.closest || !panel.contains(target)) return null;
  if (target.closest('input, textarea, select, [contenteditable="true"], .step-range, .crop-frame')) return null; // .crop-frame: 사진 자리 맞추기는 사진만 움직여요(PA7-33)
  // 큰 글씨의 승인 시트는 제목까지 시트째 굴러가요(permit.css): 제목도 내용처럼, 위로 밀면 굴러가고 맨 위에서 아래로 끌 때만 닫혀요
  const whole = panel.scrollHeight > panel.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(panel).overflowY);
  if (whole && panel.scrollTop > 0) return null;
  if (target.closest('.sheet-grip, .sheet-heading')) return whole ? 'body' : 'head';
  const items = target.closest('.sheet-items');
  if (!items || pullable || target.closest(H_SCROLL)) return null;
  for (let el = target; el && el !== panel; el = el.parentElement) {
    const scrolls = el.scrollHeight > el.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(el).overflowY);
    if (el === items) return el.scrollTop <= 0 ? 'body' : null;
    if (scrolls) return null; // 시트 안의 작은 스크롤 칸(사람 고르기 등)은 그 칸이 먼저
  }
  return null;
}

// 시트를 닫으면 초점이 돌아갈 곳. iPhone 은 단추를 눌러도 초점을 주지 않아(글 칸만 받음) 마지막으로 누른 단추를 적어 둬요.
// openers: 시트 → 그 시트를 연 단추. 시트 안 단추로 연 시트가 닫힐 때 아래 시트도 이미 닫혔으면 그 시트를 연 단추로 돌아가요.
let pressed = null;
let pressDoc = null;
const openers = new WeakMap();
/** 길게 눌러 연 시트보다 iOS 의 글자 선택이 먼저 생겼으면 시트를 닫을 때 풀어요(손잡이가 말풍선에 남았어요). 글 칸과 시트(닫는 것도, 그 아래 것도) 안에서 고른 글은 그대로 */
const dropTextPick = (now) => { const at = document.getSelection?.(), el = at?.anchorNode; if (at?.type === 'Range' && !isTextField(now) && !(el?.closest ? el : el?.parentNode)?.closest('.sheet')) at.removeAllRanges(); };
const toTextEnd = (el) => { try { el.setSelectionRange?.(el.value.length, el.value.length); } catch { /* 메일·숫자 칸은 커서 자리를 정할 수 없어요 */ } };
const notePress = (e) => { pressed = e.target.closest?.('button, a[href], [role="button"], [tabindex="0"]') || null; };
function watchPress() {
  if (pressDoc === document) return;
  pressDoc = document;
  document.addEventListener('pointerdown', notePress, { capture: true, passive: true });
}

/** dirty: 이 시트가 직접 "쓰던 내용 있음"을 알려요(글 칸 말고 고른 것도 쓴 내용일 때). 주면 그 값만 보고, 없으면 글 칸이 바뀌었는지 봐요(Mac 의 Modal 과 같음).
 *  which: 제목만으로는 어느 것인지 모를 때 화면 읽기에만 이어 읽어 주는 글(보이는 글은 그대로)
 * peek: 처음에는 작게 열려 [data-peek-rest] 앞까지만 보이고, 위로 올리거나 손잡이를 누르면 전체가 보여요. 작을 때는 시트 어디를 끌어도 되고, 전체일 때 머리를 내리면 다시 작아져요.
 *  peek="half": 사람 목록처럼 긴 목록은 묶음 없이 화면의 절반까지만 열어요. 글 칸을 누르면 키보드에 가리지 않게 전체로 커져요.
 * stay: 시트에서 연 화면의 종류('profile'). 그 화면이 덮는 동안은 닫지 않고, 돌아오면 보던 자리 그대로예요(다른 화면이 덮거나 탭을 떠나면 닫아요). 화면 층 안에 그려 그 층과 함께 밀려요.
 *  층이 생긴 뒤에 열리는 시트에만 써요(층을 처음 그릴 때부터 열려 있으면 그 요소가 아직 없어 body 에 그렸다 옮겨요).
 * locked: 보내는 동안 어떤 길로도(바깥·끌기·Esc·×·Android 뒤로) 닫히지 않아요.
 * 닫히는 동안에는 마지막으로 열려 있던 모습(제목·내용·단추)을 그대로 두고 내려가요. 부른 쪽은 닫으면서 내용을 바로 비워도 되고(open={!!menu}), 시트째 없애도 돼요. */
export function Sheet({ open: want, onClose, title, which = '', titleLead = null, titleEnd = null, children, head, onPull = null, replace = false, full = false, held = false, peek = false, stay = '', dirty, locked = false }) {
  const { t } = useT();
  const leaving = useContext(SheetLeaving);
  const open = want && !leaving; // 닫히는 시트의 내용은 그대로 남아 있으니, 그 안에서 연 시트도 함께 닫아요
  // replace: 이 시트가 열린 동안 아래 시트들을 숨김(ConfirmSheet 의 replaceSheet). covered: 위에 그런 시트가 열려 이 시트를 못 누르는 상태(full 이 아니면 숨음)
  const here = useContext(LayerShown);
  const layer = useContext(LayerBox);
  const above = useContext(LayerOver);
  const [over, onTop] = useSheetLayer(open && here, replace);
  const covered = over || !here;
  const settling = useSettling(); // 승인 시트: 요청이 막 바뀌어 누름을 받지 않는 동안(시트는 감싼 칸 밖에 그려져요)
  // onPull: 시트 내용을 아래로 당기면 다시 읽기(목록 화면과 같은 돌이 표시, 다 읽을 때까지 돌아요)
  const [tall, setTall] = useState(false); // peek: 전체로 커졌는지
  const [whole, setWhole] = useState(false); // peek: 줄일 것이 없어 늘 전체(손잡이를 눌러도 바뀌지 않음)
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) { setWasOpen(open); if (open) { setTall(false); setWhole(false); } } // 다시 열면 또 작게(닫히는 중에 다시 열어도)
  if (peek === 'half' && voiceOverOn()) peek = false; // 화면 읽기로는 화면 아래 줄까지 읽으니 처음부터 전체
  const half = peek === 'half';
  const small = !!peek && !tall;
  const pull = usePull(small ? undefined : onPull); // 작을 때는 끌면 시트가 움직여요
  const [shown, setShown] = useState(open);
  const [foot, setFoot] = useState(null);
  const panel = useRef(null);
  const scrim = useRef(null);
  const heading = useRef(null);
  const backPress = useRef(false);
  const back = useRef(null);
  const run = useRef(null); // 시트가 지금 하고 있는 움직임(glide.js)
  const fling = useRef(0); // 끌어서 닫을 때 놓은 속도(px/ms)
  const [asking, setAsking] = useState(false);
  const askFrom = useRef(null);
  // 시트 안 글 칸 지켜보기: 열 때마다 새로 둡니다. 시트에는 바로 저장되는 스위치가 섞일 수 있어 글 쓰는 칸만 봅니다.
  const watch = useRef(null);
  const turn = useRef(0); // 몇 번째 열림인지: 닫히는 중에 다시 열리면 내용을 새로 그려 앞의 글·고른 것·스크롤이 비치지 않아요
  if (open && !watch.current) { watch.current = fieldWatch({ textOnly: true }); turn.current += 1; }
  if (!open && watch.current) watch.current = null;
  useEffect(() => { if (!open) { setAsking(false); askFrom.current = null; } }, [open]);
  // held: 닫으면 다시 볼 수 없는 것(임시 비밀번호)을 보여 주는 시트. 바깥 누르기·끌기·Esc·× 로는 닫히지 않고 안의 단추로만 닫아요(PA7-31).
  const tryClose = () => {
    if (!open) return; // 닫히는 중에 이어 누른 것: 한 번 더 닫거나 묻지 않아요
    if (held) { haptic('press'); return; }
    if (asking || locked) return;
    if (dirty ?? watch.current?.changed()) { haptic('press'); setAsking(true); } else onClose();
  };
  // 연 화면이 가려지면 닫아요. 쓰던 글이 있거나 지금 닫을 수 없는 시트는 숨겨 두었다가 그 화면으로 돌아오면 그대로 보여요
  useEffect(() => { if (!here && open && !(stay && above === stay) && !held && !asking && !locked && !(dirty ?? watch.current?.changed())) onClose(); }, [here, above]); // eslint-disable-line react-hooks/exhaustive-deps
  // [계속 작성]: 묻기 전에 쓰던 칸으로 포커스를 돌려줍니다(배경을 누르면 포커스가 칸을 떠나므로, 시트 안에서 마지막으로 포커스가 간 칸을 적어 둡니다).
  const keepWriting = () => {
    setAsking(false);
    const back = askFrom.current;
    requestAnimationFrame(() => { if (back?.isConnected) back.focus?.({ preventScroll: true }); });
  };
  const noteAll = () => watch.current?.noteAll(panel.current);
  const instant = prefersInstantSheet();
  // 닫는 순간 부른 쪽의 값이 비어도 빈 띠만 내려가지 않게, 닫히는 동안은 마지막으로 열려 있던 모습을 그려요. 다 닫히면 놓아 줘요
  const live = { title, which, titleLead, titleEnd, head, children, full, held, onPull, asking };
  const kept = useRef(null);
  useLayoutEffect(() => { if (open) kept.current = live; else if (!shown) kept.current = null; });
  const look = open ? live : kept.current || live;
  useEffect(() => {
    if (open) { setShown(true); return undefined; }
    if (!shown) return undefined;
    if (instant) setShown(false);
    return undefined;
  }, [open, instant, shown]);
  const dragging = useRef(false);
  const settle = useRef(null); // (low) => 작은 높이나 전체로 옮겨요
  // 작은 높이는 내용에 맞춰요: 값이 새로 오거나 글자 크기·방향이 바뀌면 다시 재요. 줄일 것이 없으면 처음부터 전체예요.
  const fitSmall = useRef(null);
  const aim = useRef(null); // half: 지금 가 있거나 가는 작은 높이(닫혀 있으면 null)
  const high = useRef(0); // half: 앞서 잰 시트 높이
  if (!open) aim.current = null;
  fitSmall.current = () => {
    const el = panel.current;
    if (!small || !open || !el || dragging.current) return;
    if (half && keyboardPx()) return; // 키보드가 내려가 높이가 바뀌면 다시 재요
    const y = peekDrop(el, half);
    const was = high.current;
    const h = el.offsetHeight;
    high.current = h;
    if (half && y && aim.current !== null) {
      if (y === aim.current && h === was) return;
      // 열어 둔 동안 목록이 와서 높아짐: 윗변이 보이던 자리에서 절반까지 이어 가요
      const at = seen(el).y * (aim.current ? 1 : was / h); // 전체로 올라오던 중이면 높이의 몇 % 로 움직이고 있어 앞 높이로 되돌려 봐요
      aim.current = y;
      slideTo(el, at + h - was, y, { ms: motionToken('--dur-slow'), ease: motionToken('--ease-out') });
      return;
    }
    restSheet(el, y);
    if (!y) { setTall(true); setWhole(true); }
  };
  // 높이가 바뀐 시트를 보이던 자리(from)에서 y 까지
  const slideTo = (el, from, y, how) => {
    run.current?.stop();
    letGo(el);
    if (!prefersInstantSheet()) run.current = glide([{ el, from: { y: from }, to: { y } }], how);
    restSheet(el, y);
    if (scrim.current) scrim.current.style.opacity = '';
  };
  useLayoutEffect(() => { if (open && shown && !small && panel.current) high.current = panel.current.offsetHeight; }, [open, shown, small, peek]);
  useLayoutEffect(() => { fitSmall.current(); });
  const peeked = useRef(peek);
  useLayoutEffect(() => { // 열어 둔 동안 작게 볼 것이 없어지면(플랫폼이 하나로 줄어듦) 내려 둔 만큼 되돌려요
    if (peeked.current && !peek && open && panel.current) { restSheet(panel.current, 0); aim.current = aim.current === null ? null : 0; }
    peeked.current = peek;
  }, [peek, open]);
  useEffect(() => {
    if (!small || !open || !shown || typeof ResizeObserver === 'undefined') return undefined;
    const watchSize = new ResizeObserver(() => fitSmall.current());
    watchSize.observe(panel.current);
    return () => watchSize.disconnect();
  }, [small, open, shown]);
  // 올라오고 내려가는 움직임. 판은 불투명한 채로 미끄러지고 뒤 배경만 어두워져요. 늘 지금 보이는 자리에서 시작해요: 올라오는 중에 닫거나, 내려가는 중에 다시 열거나, 끌어 놓은 자리에서 닫아도 튀지 않아요.
  useLayoutEffect(() => {
    const el = panel.current;
    if (instant) letGo(el, scrim.current);
    if (!shown || !el || instant) return undefined;
    const low = open && small ? peekDrop(el, half) : 0;
    aim.current = open ? low : null;
    high.current = el.offsetHeight;
    if (open) {
      run.current = glide([
        { el, from: { y: half ? el.offsetHeight : '100%' }, to: { y: low } },
        { el: scrim.current, from: { opacity: 0 }, to: { opacity: 1 }, ms: motionToken('--dur'), ease: motionToken('--ease-soft') },
      ], { ms: motionToken('--dur-slow'), ease: motionToken('--ease-out') });
    } else {
      const max = motionToken('--dur-leave');
      const speed = fling.current;
      run.current = glide([
        { el, to: { y: '100%' }, hold: true },
        { el: scrim.current, to: { opacity: 0 }, hold: true },
      ], { ms: speed > 0.3 ? sheetLeaveMs((el.offsetHeight || 1) - seen(el).y, speed, max) : max, ease: speed > 0.3 ? 'linear' : motionToken('--ease-in'), done: () => setShown(false) });
    }
    fling.current = 0;
    // 끄는 동안 적어 둔 자리는 움직임이 이어받았어요
    if (open) restSheet(el, low); else el.style.transform = '';
    if (open && scrim.current) scrim.current.style.opacity = '';
    return () => run.current?.stop();
  }, [open, instant, shown]);
  useLayoutEffect(() => () => { if (ctl.current.open) leaveSheet(back.current, panel.current, scrim.current); }, []); // 열린 채 시트째 없어짐
  useEffect(watchPress, []);
  useEffect(() => {
    if (!open || !shown) return undefined;
    const before = document.activeElement;
    const outside = (el) => (el && el !== document.body && !panel.current?.contains(el) ? el : null); // 스스로 초점을 잡은 시트 안 칸은 연 곳이 아니에요
    const near = outside(before);
    // 밀려 들어온 화면은 화면 상자가 초점을 갖고 있어요: 그 안에서 누른 단추가 있으면 단추가 먼저예요
    const from = (near?.contains(pressed) ? null : near) || outside(pressed);
    const own = panel.current;
    openers.set(own, from);
    // 스스로 초점을 잡은 글 칸(이름 바꾸기 등)은 그대로 둬요: 바로 이어 쓰게 커서는 글 끝에. 글 칸이 없는 시트는 제목부터 읽어요
    if (own.contains(before) && isTextField(before)) toTextEnd(before);
    else (heading.current || own).focus({ preventScroll: true });
    if (isTextField(before) && !isTextField(document.activeElement)) keyboardLeaves(back.current);
    return () => {
      const now = document.activeElement;
      dropTextPick(now);
      if (now && now !== document.body && !own.contains(now) && !now.closest('[inert]')) return; // 그사이 다른 곳(위에 뜬 시트의 글 칸 등)이 받은 초점은 뺏지 않아요
      let to = from;
      const seenAt = new Set(); // 두 시트가 서로를 열었으면 돌고 돌 수 있어 한 번 본 곳에서 그쳐요
      while (to && !seenAt.has(to) && (!to.isConnected || to.closest('[inert]'))) {
        if (to.isConnected && to.closest('.sheet-back.covered:not(.closing)')) return; // 위 시트에 가려졌을 뿐 열려 있는 시트: 다시 보일 때 스스로 받아요(아래 wasCovered)
        seenAt.add(to); to = openers.get(to.closest('.sheet'));
      }
      if (seenAt.has(to)) to = null;
      softFocus(to);
      if (own.contains(document.activeElement)) document.activeElement?.blur(); // 돌아갈 곳이 없어도 닫히는 시트의 글 칸에 키보드를 남기지 않아요
    };
  }, [open, shown]);
  // 위 확인 시트가 닫혀 다시 보이면 포커스를 이 시트로 돌려요(숨은 동안 포커스가 갈 곳이 없었음).
  const resume = useRef(null); // stay: 가려질 때 누른 줄. 돌아오면 그 줄로(화면 읽기가 목록 처음부터 다시 훑지 않게)
  const wasCovered = useRef(false); // 가려졌다가 아직 포커스를 돌려받지 못함. 위에 다른 시트(승인 등)가 떠 있으면 그것이 닫혀 맨 위가 될 때 받아요
  // '움직임 줄이기'에서는 모든 요소에 1ms 전환이 붙어(motion.css) 숨김(visibility)이 몇 장면 늦게 풀려요. 그동안은 포커스를 받지 못하니, 다른 곳이 가져가지 않은 동안만 이어서 해 봐요.
  useEffect(() => {
    if (!open || covered) {
      if (stay && open && !wasCovered.current) resume.current = panel.current?.contains(pressed) ? pressed : null;
      wasCovered.current = open;
      return undefined;
    }
    if (!wasCovered.current || !onTop) return undefined;
    wasCovered.current = false;
    if (panel.current?.contains(document.activeElement)) return undefined;
    let frame = 0;
    let left = 10;
    const land = () => {
      if (resume.current?.isConnected) softFocus(resume.current); else (heading.current || panel.current)?.focus({ preventScroll: true });
      if (!panel.current?.contains(document.activeElement) && left > 0) { left -= 1; frame = requestAnimationFrame(again); }
    };
    const again = () => { const at = document.activeElement; if (!at || at === document.body || at.closest?.('[inert]')) land(); };
    land();
    return () => cancelAnimationFrame(frame);
  }, [covered, onTop, open]);
  // 끌어 닫기: 손잡이·제목 줄 어디서든, 목록은 맨 위에서 아래로 당길 때만. 끄는 동안은 상태를 바꾸지 않고 시트(transform)와 배경 판(opacity)만 직접 옮겨요(Nav 뒤로 끌기와 같은 방식).
  // touchmove 는 막을 수 있어야 해서(목록이 함께 스크롤되지 않게) React 대신 요소에 직접 달아요.
  const ctl = useRef(null);
  ctl.current = { open, asking, locked, tryClose, pullable: !!onPull, peek, half, small };
  useEffect(() => {
    const el = panel.current;
    if (!shown || !el) return undefined;
    let d = null;
    let held = null; // 손가락이 닿은 줄: 끄는 동안 목록에서 빠지면 떼는 신호가 시트까지 올라오지 않아 그 줄에서도 들어요
    const hold = (to) => {
      for (const type of ['touchend', 'touchcancel']) { held?.removeEventListener?.(type, end); to?.addEventListener?.(type, end, { passive: true }); }
      held = to;
    };
    const finger = (e) => Array.from(e.touches).find((p) => p.identifier === d.id); // 끌기를 시작한 손가락
    const snapBack = (low = ctl.current.small) => {
      // 제자리로: 시트가 올라올 때와 같은 곡선(--ease-out). 움직임 줄이기에서는 바로
      const more = peekRest(el);
      if (low && ctl.current.half && keyboardPx() && isTextField(document.activeElement) && el.contains(document.activeElement)) {
        // 절반으로 줄이면 키보드도 접어요: 시트는 바로 키보드가 없는 높이가 되니, 놓은 자리에서 키보드와 같은 시간·곡선으로 절반까지 이어 가요
        const top = el.getBoundingClientRect().top;
        document.activeElement.blur();
        keyboardLeaves(back.current);
        const to = peekDrop(el, true);
        aim.current = to;
        high.current = el.offsetHeight;
        slideTo(el, seen(el).y + top - el.getBoundingClientRect().top, to, { ms: KEYBOARD_MS, ease: KEYBOARD_EASE });
        el.querySelector('.sheet-items')?.scrollTo({ top: 0 });
        haptic('tap');
        setTall(!to);
        return;
      }
      const y = low ? peekDrop(el, ctl.current.half) : 0;
      const box = y ? more?.closest('.sheet-items') || el.querySelector('.sheet-items') : null;
      if (ctl.current.half) { aim.current = y; high.current = el.offsetHeight; }
      run.current?.stop();
      if (prefersInstantSheet()) letGo(el, scrim.current, more);
      else run.current = glide([{ el, to: { y } }, { el: scrim.current, to: { opacity: 1 } }, { el: more, to: { opacity: y ? 0 : 1 } }], { ms: motionToken(ctl.current.peek ? '--dur-slow' : '--dur'), ease: motionToken('--ease-out'), done: () => { if (box) box.scrollTop = 0; } }); // 작아지며 스크롤이 잠겨 덜 올라간 채 멈추지 않게
      restSheet(el, y);
      if (scrim.current) scrim.current.style.opacity = '';
      box?.scrollTo?.({ top: 0, behavior: prefersInstantSheet() ? 'auto' : 'smooth' });
      if (ctl.current.small !== y > 0) { haptic('tap'); setTall(!y); if (y) setWhole(false); }
    };
    settle.current = snapBack;
    const start = (e) => {
      if (d?.on && finger(e)) return; // 끄는 중에 닿은 둘째 손가락: 첫 손가락을 그대로 따라가요
      d = null;
      dragging.current = false;
      const c = ctl.current;
      if (!c.open || c.asking || c.locked || e.touches.length !== 1) return;
      const zone = c.small ? 'head' : sheetDragZone(e.target, el, c.pullable); // 작을 때는 어디를 잡아도 시트가 움직여요
      if (zone) d = { zone, id: e.touches[0].identifier, x: e.touches[0].clientX, y: e.touches[0].clientY, on: false, off: 0, h: el.offsetHeight || 1, samples: [], row: e.target === el ? null : e.target };
    };
    const move = (e) => {
      if (!d) return;
      if (!ctl.current.open) { d = null; dragging.current = false; return; } // 닫히는 중: 내려가는 움직임을 이어받으면 끝나지 않아 보이지 않는 막이 남아요
      const p = finger(e);
      if (!p) return;
      if (!d.on) {
        const way = sheetDragStart(p.clientX - d.x, p.clientY - d.y, d.zone);
        if (way === 'wait') return;
        if (way === 'cancel') { d = null; return; }
        d.on = true;
        // 올라오거나 제자리로 돌아가던 중이면 손가락이 그 자리에서 이어받아요
        dragging.current = true;
        hold(d.row); // 누름에 끼어들지 않게 끌기로 정해진 뒤에만 달아요
        d.more = ctl.current.peek ? peekRest(el) : null;
        d.drop = d.more || ctl.current.half ? peekDrop(el, ctl.current.half) : 0;
        if (ctl.current.half && keyboardPx()) d.drop = typingDrop(el, back.current); // 키보드만큼 낮아진 시트도 절반 자리까지는 줄어들고, 더 내려야 닫혀요
        d.from = seen(el).y;
        d.dim = seen(scrim.current).opacity;
        d.y = p.clientY - d.from;
        run.current?.stop();
        letGo(el, scrim.current, d.more);
      }
      if (e.cancelable) e.preventDefault();
      d.off = Math.max(0, p.clientY - d.y);
      d.samples.push({ t: e.timeStamp || performance.now(), v: d.off });
      if (d.samples.length > 8) d.samples.shift();
      el.style.transform = `translateY(${d.off}px)`;
      if (d.drop && d.more) d.more.style.opacity = String(Math.max(0, 1 - d.off / d.drop)); // 커지는 만큼 나머지가 또렷해져요
      if (scrim.current) scrim.current.style.opacity = String(d.dim * Math.max(0, 1 - Math.max(0, d.off - Math.max(d.from, d.drop)) / (d.h - d.drop)));
    };
    const end = (e) => {
      if (d?.on && e.type === 'touchend' && finger(e)) return; // 둘째 손가락만 뗌
      const s = d;
      d = null;
      hold(null);
      dragging.current = false;
      if (!s?.on || !ctl.current.open) return;
      const speed = recentSpeed(s.samples);
      if (e.type === 'touchend' && sheetShouldClose(s.off - s.drop, speed)) {
        // 놓은 자리에서 그대로 이어 내려가요(위 useLayoutEffect). 빠르게 쓸었으면 처음부터 같은 빠르기로.
        fling.current = speed;
        haptic('tap');
        ctl.current.tryClose();
        // 닫히지 않았으면(쓰던 글이 있어 묻는 중이거나 부른 쪽이 닫지 않음) 제자리로 돌아가요.
        requestAnimationFrame(() => requestAnimationFrame(() => { if (ctl.current.open) { fling.current = 0; snapBack(); } }));
        return;
      }
      snapBack(e.type === 'touchend' && s.drop ? sheetGoesLow(s.off, speed, s.drop) : undefined);
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end, { passive: true });
    el.addEventListener('touchcancel', end, { passive: true });
    return () => {
      hold(null);
      settle.current = null; // 다 닫힌 시트를 다시 열 때 없어진 요소를 옮기지 않게
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
    };
  }, [shown]);
  if (!shown || (!open && instant)) return null;
  // half: 이 줄의 아래 끝이 작은 높이 밖인지. 올라오는 중에도 맞게 시트 안 자리로 재고, 열릴 때 초점을 받는 시트 자체는 빼요
  const hiddenLow = (at) => {
    const el = panel.current;
    return at !== el && at.getBoundingClientRect().bottom - el.getBoundingClientRect().top > el.offsetHeight - peekDrop(el, true);
  };
  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (asking) keepWriting(); // 묻는 줄이 떠 있으면 Esc 는 그 물음만 닫습니다(계속 작성)
      else tryClose();
      return;
    }
    if (e.key !== 'Tab') return;
    const controls = [...panel.current.querySelectorAll('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]')]
      .filter((el) => el.getClientRects().length && !el.closest('[inert]')); // 접힌 칸(inert)의 단추는 초점을 받지 않아요
    const edge = e.shiftKey ? controls[0] : controls.at(-1);
    const active = document.activeElement;
    if (active === edge || (e.shiftKey && (active === panel.current || active === heading.current))) {
      e.preventDefault();
      (e.shiftKey ? controls.at(-1) : controls[0])?.focus();
    }
  };
  const name = look.which ? `${look.title} ${look.which}` : look.title || t('mobile.parts.menu');
  // 화면 층(.layer)은 밀어 넣는 움직임(transform) 때문에 그 안의 position: fixed 가 층 안에 갇히고, 뒤에 그린 탭 막대·입력창이 시트 위로 올라옵니다.
  // 그래서 시트는 문서 맨 끝(body)에 그려 늘 맨 위층에 뜨게 합니다(서버 그리기·시험에서는 그 자리에).
  const node = (
    <div ref={back} className={`sheet-back${open ? '' : ' closing'}${covered && (!look.full || !here) ? ' covered' : ''}${stay && !over ? ' stay' : ''}`} role="presentation" inert={covered || undefined} aria-hidden={covered || undefined}
      onPointerDown={(e) => { backPress.current = e.target === e.currentTarget; }}
      onClick={(e) => {
        const fromBack = backPress.current && e.target === e.currentTarget;
        backPress.current = false;
        if (fromBack) tryClose();
      }}>
      {/* 어두운 배경 판: 시트를 끄는 만큼 옅어져요(누르기는 뒤 .sheet-back 이 받음). */}
      <i ref={scrim} className="sheet-scrim" aria-hidden="true" />
      <div ref={panel} tabIndex={-1} inert={!open} className={`sheet${look.full ? ' full' : ''}${small ? ' small' : ''}`} data-settling={(open && settling) || undefined} role="dialog" aria-modal="true" aria-label={name} onKeyDown={onKeyDown} onClick={(e) => e.stopPropagation()}
        onPointerDownCapture={noteAll} onKeyDownCapture={noteAll} onFocus={(e) => { watch.current?.note(e.target); if (/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) askFrom.current = e.target; if (small && half && (isTextField(e.target) || e.target !== resume.current && hiddenLow(e.target))) settle.current?.(false); }}>
        {peek && !(half && whole) ? <button type="button" className="sheet-grip" aria-label={t('mobile.aiHome.showAll')} aria-expanded={tall} onClick={() => settle.current?.(tall)}><span /></button>
          : <div className="sheet-grip" aria-hidden="true"><span /></div>}
        <div key={`head${turn.current}`} className="sheet-heading">
          {look.head || <h2 ref={heading} tabIndex={-1} aria-label={look.which ? name : undefined} className={`sheet-title${look.titleLead ? ' has-lead' : ''}`}>{look.titleLead}{look.title || t('mobile.parts.menu')}</h2>}
          {look.titleEnd}
          {/* × 도 다른 닫기(바깥·끌기·Esc)와 같이 tryClose: 쓰던 글이 있으면 먼저 물어요. Android 뒤로 가기도 이 단추를 눌러(backTargets.js closeModal) 같은 길로 가고,
              묻는 줄이 떠 있을 때는 Esc 처럼 그 물음만 닫아요(계속 작성). 그동안 화면 읽기 이름도 '계속 작성'(누르면 닫히지 않으니까요). */}
          {look.held ? null : <button type="button" className="sheet-cancel" data-close aria-label={look.asking ? t('mobile.parts.keepWriting') : t('common.close')} onClick={asking ? keepWriting : tryClose} aria-disabled={locked || undefined}><Icon.Close size={15} sw={2.2} /></button>}
        </div>
        {look.asking ? (
          <div className="sheet-ask" role="alertdialog" aria-label={t('mobile.parts.discardQ')}>
            <p className="sheet-ask-q">{t('mobile.parts.discardQ')}</p>
            <div className="sheet-ask-actions">
              <button type="button" className="btn lg" autoFocus onClick={keepWriting}>{t('mobile.parts.keepWriting')}</button>
              <button type="button" className="btn danger lg" onClick={() => { setAsking(false); onClose(); }}>{t('common.close')}</button>
            </div>
          </div>
        ) : null}
        <SheetLeaving.Provider value={!open}>
          <SheetFootSlot.Provider value={foot}>
            <div key={`items${turn.current}`} className="sheet-items" hidden={look.asking} {...(look.onPull ? pull.bind : {})}>{look.onPull ? pull.indicator : null}{look.children}</div>
          </SheetFootSlot.Provider>
        </SheetLeaving.Provider>
        <div className="sheet-footer" ref={setFoot} hidden={look.asking} />
      </div>
    </div>
  );
  return typeof document === 'undefined' ? node : createPortal(node, (stay && layer?.current) || document.body);
}

/**
 * 시트 안의 다음 화면. 시트를 하나 더 띄우지 않고, 제목 앞의 뒤로 단추로 돌아와요. 시트를 닫으면 첫 화면으로.
 * → { on, open(), back(), head(첫 제목, 다음 화면 제목) }. head 는 Sheet 에 그대로 넘기는 { title, titleLead }
 */
export function useSheetPage(open) {
  const { t } = useT();
  const [on, setOn] = useState(false);
  useEffect(() => { if (!open) setOn(false); }, [open]);
  const back = () => setOn(false);
  return {
    on, back, open: () => setOn(true),
    head: (title, next) => (on ? { title: next, titleLead: <IconButton icon="Left" size={24} className="sheet-page-back" label={t('mobile.parts.back')} onClick={back} /> } : { title }),
  };
}

/**
 * 묻기 시트(확인 창 규칙 하나, U-007): Mac 의 확인 창(ui.jsx Confirm)과 같은 틀 — 질문 한 줄(title) + 필요할 때 보조 한 줄(note) + 아래 [취소](글자 단추) [동작 이름].
 * confirm(단추 이름)·danger(빨강)를 주지 않으면 질문의 동사로 정해요(@app/lib/confirmText.js confirmAction: 빨강은 지우기·내보내기·빼기·덮어쓰기와 사용 중지만).
 * 단추 두 개는 반씩 나눠 누르는 칸을 크게(.sheet-actions). 동작 단추는 Busy 라 누른 뒤에만 돌이를 보여요.
 * replaceSheet(기본 켬): 다른 시트 위에서 열리면 그동안 아래 시트를 숨겨요(시트 위 시트 없음, 화면을 채우는 시트는 보이는 채 못 누르게만). 확인을 닫으면 아래 시트가 다시 보여요.
 * settle: 이 물음의 번호. 주면 뜬 직후의 누름은 받지 않아요(정함 172: 보내기를 두 번 두드린 손이 읽지 않은 허용이 되지 않게). 모양은 그대로예요.
 * wait: 물을 말을 아직 다 모으지 못함(동작 단추만 처리 중이고 취소는 됨, Mac 의 Confirm 과 같음).
 * 실패는 onError 로(시트는 열린 채, 부른 쪽이 닫거나 알림).
 */
export function ConfirmSheet({ wait = false, settle = null, open, onClose, onCancel = onClose, title, which, note, children, confirm, onConfirm, onError, danger, disabled = false, cancel, hold = false, replaceSheet = true }) {
  const { t } = useT();
  const [sending, setSending] = useState(false); // hold: 답을 꼭 봐야 하는 일(임시 비밀번호). 보내는 동안 [취소]·끌기·뒤로로 닫히지 않아요
  const held = hold && sending;
  const send = async () => { setSending(true); try { await onConfirm(); } finally { setSending(false); } };
  const act = confirm == null || danger == null ? confirmAction(title) : null;
  const red = danger ?? act.danger;
  const told = useFreshText(`${title ?? ''}\n${typeof note === 'string' ? note : ''}`, !!open); // 뜬 뒤에 끊기는 것의 수가 붙으면, 새 글을 읽기 전에 누른 것은 받지 않아요(Mac 과 같음)
  const { q, sub } = splitConfirmTitle(title); // 제목은 질문 한 문장, 뒤에 이어진 결과는 보통 글로(Mac Confirm 과 같게, PA7-44)
  const sheet = (
    <Sheet open={open} onClose={onClose} title={q} which={which} replace={replaceSheet} held={held}>
      {sub ? <p className="sheet-note confirm-note">{sub}</p> : null}
      {note ? <p className="sheet-note confirm-note">{note}</p> : null}
      {children}
      <div className="sheet-actions">
        <button type="button" className="btn text lg" disabled={held} onClick={() => { haptic('tap'); onCancel(); }}>{cancel || t('common.cancel')}</button>
        {/* key: 기다리는 사이 닫고 다른 물음을 열면, 앞의 '처리 중'이 새 물음의 단추에 남지 않게 */}
        <Busy key={q} className={`btn lg ${red ? 'danger-solid' : 'primary'}`} disabled={disabled || told.fresh} pending={wait} onClick={() => (told.take() ? send() : undefined)} onError={onError}>{confirm ?? act.label}</Busy>
      </div>
    </Sheet>
  );
  return settle === null ? sheet : <PressGuard quiet ids={open ? settle : null}>{sheet}</PressGuard>;
}

/** 시트의 한 줄 동작. sub 는 이름 아래 작은 설명(있을 때만). off 는 지금 쓸 수 없는 까닭의 짧은 말: 줄이 흐려지고 오른쪽 끝에 보여요. */
export function SheetAction({ icon, children, onClick, danger = false, sub, off = '' }) {
  const Glyph = icon ? Icon[icon] : null;
  return (
    <button type="button" className={`sheet-item${danger ? ' danger' : ''}${sub ? ' has-sub' : ''}${off ? ' with-off' : ''}`} disabled={!!off} onClick={() => { haptic('tap'); onClick(); }}>
      {Glyph ? <Glyph size={20} /> : null}
      {sub ? <span className="sheet-item-text"><span>{children}</span><small>{sub}</small></span> : <span>{children}</span>}
      {off ? <small className="sheet-item-off">{off}</small> : null}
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
  const ref = useRef(null);
  useToastPlace(ref); // 머리 아래 띠(승인 등)가 있으면 그 아래로
  const node = toast ? (
    <div key={toast.at} ref={ref} className={`toast ${toast.tone || ''}${leaving ? ' leaving' : ''}`} role="status" onClick={dismiss}>
      {['bad', 'warning', 'note'].includes(toast.tone) ? <Icon.Info size={18} /> : toast.tone === 'info' ? <Icon.Bell size={18} /> : <Icon.Check size={18} />}
      <span>{toast.text}</span>
      {toast.action ? <button type="button" className="toast-action" onClick={(e) => { e.stopPropagation(); toast.action.onClick(); dismiss(); }}>{toast.action.label}</button> : null}
    </div>
  ) : null;
  // 띄우는 함수는 늘 같은 함수입니다(효과의 의존값으로 써도 그릴 때마다 다시 돌지 않게).
  // 실패 톤은 'bad' 하나예요('error' 로 불러도 'bad' 로 그려 체크 표시가 붙지 않게). 'note' 는 해낸 일이 아니라 알려 주는 말(지금은 안 됨, 이미 끝남): 보통 모양에 체크 대신 i(Mac lib/toast.js 와 같음).
  const show = useCallback((text, tone = '', ms, action = null) => {
    if (!text) return;
    const o = ms && typeof ms === 'object' ? ms : { ms, action };
    const act = o.action || null;
    setToast({ text, tone: tone === 'error' ? 'bad' : tone, ms: act && !o.ms ? 5000 : o.ms, action: act, at: Date.now() });
  }, []);
  return [node, show];
}

// ---------- 당겨서 새로고침과 길게 누르기

const PULL_AT = 64;
/** 당겨서 새로 고침 스피너가 한 번 보이면 남는 최소 시간(ms, 문법 2-6 'C 당기기'). 받기가 빨라도 깜빡이지 않게 표시에만 걸어요. Mac 의 PULL_MIN_PULLED_MS 와 같음(2026-12-28 소유자: 내려온 것이 보이고 나서 접히게). */
export const PULL_MIN_MS = 700;
/** 끝난 뒤 목록이 제자리로 접히는 시간(ms)과 곡선. 모자라게 당기고 놓았을 때도, Mac(@app/lib/pullView.js)도 같아요. */
const PULL_CLOSE_MS = 280;
const PULL_CLOSE_EASE = 'cubic-bezier(.4, 0, .2, 1)';
/** 다시 읽는 동안 도는 표시를 위해 비워 두는 칸 높이(px). */
const PULL_HOLD = 52;
const BOUNCE_WAIT_MS = 150; // iOS: 당기기 시작한 뒤 칸이 튕기기를 기다리는 시간
/** iOS 에서 놓은 뒤 튕김이 돌아오며 칸 높이에 닿기를 기다리는 가장 긴 시간(ms). 그 안에 닿지 않으면 칸을 --dur 에 열어요. */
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

/** 스크롤 칸이 맨 위를 넘어 튕겨 나간 거리(px): 음수 scrollTop(iOS 고무줄 튕김 중에만 0 보다 커요). */
export const bounceOf = (el) => (el ? Math.max(0, -el.scrollTop) : 0);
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
 *  - edge 'bottom': 방·스레드·작업·서비스 봇 대화. 새 글이 저절로 와서 끌어서 새로 읽는 동작이 없고(bind 가 비어 있음, 2026-12-28 소유자), 띠의 [다시 시도] 때 도는 표시만 칸 맨 끝에 보여요.
 *  - 실패(U-001): onRefresh 가 던지면 칸 안에는 줄을 그리지 않고 '새로고침하지 못했어요.' 짧은 알림 줄 하나만 띄워요(@app/lib/appNotice.js notePullFail).
 *    다음에 성공하거나 칸이 사라지면 내려요(2026-12-15 소유자 결정: 붉은 글 + [다시 시도] 대신 띠 하나).
 *  - 띠의 [다시 시도] 는 Mac 과 같은 등록부(@app/lib/usePullRefresh.js registerPull)로 지금 보이는 칸의 run 을 불러요(같은 도는 아이콘).
 *  - 화면 쪽 약속: ① 실패하면 throw(삼키지 않기), ② 실패해도 지금 보이는 목록·숫자는 지우지 않기(띠만 뜸).
 *  - 돌려주는 값: { bind, indicator, busy, retry(= run), edge }
 * iOS 기본 당겨서 새로 고침처럼 화살표·글 없이 아이콘 하나: 당기는 동안 아이콘이 돌며 짙어지고, 놓으면 그 자리에서 돌다가(최소 700ms) 목록이 280ms 에 부드럽게 접히며 아이콘이 옅어져요(Mac 목록과 같은 느낌).
 * 손가락을 따라가는 동안에는 React 상태를 바꾸지 않아요(2026-12 움직임 2차). 표시 요소(.pull)의 --g(튕겨 난 틈)와 아이콘의 transform·opacity 만 바로 쓰고,
 * 상태는 끌기 시작·놓기·기준선(PULL_AT)을 넘을 때만 바뀌어요.
 *  - iOS: 목록 칸이 스스로 튕기고(소유자 결정: 튕김 켜기) 표시는 그 틈 가운데에 떠요. 놓은 뒤 튕김이 돌아오며 틈이 도는 칸 높이(52)에 닿는 순간
 *    칸을 52 로 열고 스크롤을 끝으로 되돌려, 내용이 그 자리에 멈춘 채 아이콘이 돌아요(높이를 조금씩 키우지 않음).
 *  - 다른 기기(Android·개발 화면): 튕김이 없어 목록의 보이는 줄들을 손가락만큼(0.45배) transform 으로 내려요.
 *  - 닫힐 때: 칸 높이는 한 번에 없애고 목록만 transform 으로 280ms 에 제자리로(2026-12-22 QA MO-12: 높이를 줄이면 장면마다 목록 전체를 다시 배치했어요).
 *    그사이 목록을 내려 읽고 있었으면 읽던 글은 움직이지 않아요.
 * busy: 받는 중(스피너가 보이는 동안). 화면은 이 동안 같은 목록의 막대를 숨겨요(@app/lib/loadPhase.js 의 loadIndicator, 한 영역에 표시 하나).
 */
// 가로로 미는 영역: 여기서 시작한 손가락은 당겨서 새로 고침을 일으키지 않아요.
// 손가락이 처음 움직인 방향: 6px 안이면 아직 모름(wait), 가로가 더 크면 side, 아니면 vertical.
export function pullDirection(dx, dy, slop = 6) {
  if (Math.abs(dx) < slop && Math.abs(dy) < slop) return 'wait';
  return Math.abs(dx) > Math.abs(dy) ? 'side' : 'vertical';
}
export { H_SCROLL };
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
  const start = useRef(null);
  const startX = useRef(0);
  const decided = useRef(false);
  const armed = useRef(false);
  const gesture = useRef(null); // 끄는 중: { native, d(다른 기기의 칸 높이), g(iOS 의 튕겨 난 틈), flat(당겼는데 튕기지 않기 시작한 때) }
  const closeTimer = useRef(null);
  const box = useRef(null); // 당기는 스크롤 칸
  const fading = useRef(null); // 접히며 옅어지는 아이콘의 움직임
  const alive = useRef(true);
  const bottom = edge === 'bottom';
  const h = busy && !wait ? PULL_HOLD : 0;
  const setPullEl = useCallback((el) => { pullEl.current = el; setAnchor(el); }, []);
  const failKey = useRef({}); // 새로 읽지 못한 이 칸의 열쇠(조용히 다시 읽기)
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
  // 대화 칸(띠의 [다시 시도]로 읽을 때): 도는 표시가 보이게 칸을 맨 아래에 붙여 둬요. 이미 맨 아래 근처일 때만(읽던 옛 글에서 끌어내리지 않게, Mac 과 같음).
  useLayoutEffect(() => {
    if (!bottom || !busy) return;
    const el = anchor && scrollParentOf(anchor);
    if (el && el.scrollHeight - el.clientHeight - el.scrollTop <= 48) el.scrollTop = el.scrollHeight;
  }, [bottom, busy, anchor]);
  const way = bottom ? -1 : 1; // 표시가 벌어질 때 목록이 밀리는 쪽
  // 칸 높이를 한 번에 바꿔요(CSS 움직임 없이). after: 목록이 제자리로 온 뒤
  const setHeight = (px) => { const p = pullEl.current; p.style.transition = 'none'; p.style.height = `${px}px`; };
  // 목록을 from(px)만큼 밀린 자리에서 제자리로
  const slideList = (el, from, done, rows) => {
    const over = () => { if (pullEl.current) pullEl.current.style.transition = ''; done?.(); };
    if (from && !prefersReducedMotion()) slideRows(el, from * way, { rows, ms: PULL_CLOSE_MS, ease: PULL_CLOSE_EASE, done: over });
    else over();
  };
  // 도는 칸(52)을 없애요: 보이던 만큼만 목록이 미끄러지고, 도는 아이콘은 목록 끝에 붙어 함께 나가며(--g) 옅어져요.
  const closeGap = () => {
    const p = pullEl.current;
    const el = box.current || (anchor && scrollParentOf(anchor));
    if (!p || !el) return;
    const held = p.offsetHeight;
    const away = Math.max(0, bottom ? el.scrollHeight - el.clientHeight - el.scrollTop : el.scrollTop);
    const gap = Math.max(0, held - away);
    setHeight(0);
    if (!bottom && held) el.scrollTop = Math.max(0, away - held);
    // 아래 끝: iOS 는 칸이 접혀도 접기 전 자리에 그대로 있어요. 줄이 바뀌지 않은 화면(에이전트·서비스 봇)은 맞춰 줄 것이 없어 입력칸 위가 52px 빈 채 남았어요
    if (bottom && gap) toEnd(el);
    p.style.setProperty('--g', `${gap}px`);
    fading.current = mark.current?.animate?.([{ opacity: 1 }, { opacity: 0, offset: 0.6 }, { opacity: 0 }], { duration: PULL_CLOSE_MS, fill: 'forwards' }) || null;
    slideList(el, gap, () => p.style.setProperty('--g', '0px'));
  };
  // iOS: 놓은 뒤 튕김이 돌아오다 틈이 도는 칸 높이(52) 아래로 내려온 순간 칸을 52 로 열고 스크롤을 끝으로 되돌려요(보이는 자리는 그대로, 거기서 멈춤).
  // 튕김을 알 수 없거나 이미 끝났으면 칸을 --dur 에 열어요.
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
        el.scrollTop = 0;
        void p.offsetHeight;
        p.style.transition = '';
      }
      p?.style.setProperty('--g', '0px');
      setWait(false);
    };
    const check = () => {
      frame = 0;
      if (done) return;
      const g = bounceOf(el);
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
  const refreshRef = useRef(onRefresh); // 안내 띠가 표시 없이 다시 읽을 때도 지금 화면의 함수로
  refreshRef.current = onRefresh;
  const busyRef = useRef(null); // 읽는 중인 run(겹쳐 불러도 하나)
  const run = useCallback((waitBounce = false) => {
    if (busyRef.current) return busyRef.current;
    const job = (async () => {
      const since = Date.now();
      clearTimeout(closeTimer.current);
      if (fading.current) { setDragging(false); pullEl.current?.style.setProperty('--g', '0px'); } // 모자라게 놓은 아이콘이 옅어지는 사이 다른 길로 읽기 시작: 끌기의 끝맺음을 여기서
      fading.current?.cancel();
      fading.current = null;
      setClosing(false);
      setWait(waitBounce === true);
      setBusy(true);
      // 실패는 짧은 알림 줄 하나로(보이던 목록은 화면이 그대로 둠, 다시 당기면 다시 읽어요).
      let failed = false;
      reconnectIfDown();
      try { await onRefresh?.(); } catch { failed = true; }
      if (!alive.current) return;
      // 그 뒤로는 표시 없이 조용히 다시 읽어요(Mac 과 같음, @app/lib/appNotice.js).
      if (failed) { notePullFail(); reportFail(failKey.current, { again: () => refreshRef.current?.(), hush: true }); }
      else clearFail(failKey.current);
      // 표시에만 최소 시간을 겁니다(목록은 이미 바뀌어 있어요).
      const left = PULL_MIN_MS - (Date.now() - since);
      if (left > 0) await new Promise((done) => setTimeout(done, left));
      if (!alive.current) return;
      closeGap();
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
  // 안내 띠의 [다시 시도]·새로고침 등록부(Mac 과 같은 registerPull): 이 칸이 보이는 동안(숨은 탭·뒤에 깔린 화면은 아님) 같은 run 을 불러요.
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
    const off = () => { setDragging(false); if (!(keep && gs.native)) pullEl.current?.style.setProperty('--g', '0px'); };
    // 모자라게 당기고 놓음: 아이콘도 툭 없어지지 않고 그 자리에서 옅어져요
    const fade = !keep && !prefersReducedMotion() && mark.current?.animate?.([{}, { opacity: 0 }], { duration: PULL_CLOSE_MS / 2, fill: 'forwards' });
    if (fade) { fading.current = fade; fade.onfinish = off; } else off();
    return gs;
  };
  // 손가락을 놓음. go: 새로 고칠 만큼 당김
  const release = (go) => {
    if (start.current === null) return;
    start.current = null;
    armed.current = false;
    const gs = endDrag(go);
    if (gs?.d) {
      // 손가락만큼 밀린 목록을: 새로 고치면 도는 칸(52) 자리로, 아니면 제자리로
      const el = box.current;
      const keep = go ? PULL_HOLD : 0;
      if (go) { setHeight(keep); el.scrollTop = 0; }
      for (const row of gs.rows) row.style.transform = '';
      slideList(el, gs.d - keep, null, gs.rows);
      if (go && !prefersReducedMotion()) {
        const how = { duration: PULL_CLOSE_MS, easing: PULL_CLOSE_EASE };
        mark.current?.animate?.([{ transform: `translateY(${(keep - gs.d) / 2}px)` }, { transform: 'none' }], { ...how, composite: 'add' });
        // 도는 칸도 줄과 함께 밀려 있어 아이콘이 칸 위로 나가요: 그만큼 칸의 자름(mobile.css .pull)을 위로 열어 두지 않으면 놓는 순간 아이콘이 반쯤 잘려 보였어요
        pullEl.current?.animate?.([{ clipPath: `inset(${Math.min(0, keep - gs.d)}px 0 0 0)` }, { clipPath: 'inset(0px 0 0 0)' }], how);
      }
    }
    if (gs && go) run(gs.native);
  };
  const bind = bottom ? {} : {
    onTouchStart: (e) => {
      if (gesture.current && e.touches.length > 1) return; // 당기는 중에 닿은 둘째 손가락
      box.current = e.currentTarget;
      // 가로로 미는 줄(칩 줄·맵 고르기·코드·표)에서 시작한 손가락은 당겨서 새로 고침으로 보지 않아요(좌우로 밀다 새로 고침이 걸리지 않게).
      const sideways = e.target?.closest?.(H_SCROLL);
      const behind = fromPortal(e); // 시트·전체 화면 안의 손가락이 뒤에 깔린 목록까지 새로 고치지 않게
      start.current = e.currentTarget.scrollTop <= 0 && !busy && !sideways && !behind ? e.touches[0].clientY : null;
      startX.current = e.touches[0].clientX;
      decided.current = false;
      armed.current = false;
    },
    onTouchMove: (e) => {
      if (start.current === null) return;
      const dy = e.touches[0].clientY - start.current;
      // 처음 움직임이 가로 쪽이면 이 손가락은 새로 고침이 아니에요(방향을 한 번 정하면 끝까지 그대로).
      if (!decided.current) {
        const turn = pullDirection(e.touches[0].clientX - startX.current, dy);
        if (turn === 'wait') return;
        decided.current = true;
        if (turn === 'side') { start.current = null; endDrag(); return; }
      }
      const el = e.currentTarget;
      // 끝에서 멀어지는 쪽으로 시작한 손가락은 목록 스크롤이에요: 당김을 시작하지 않아요(맨 위에서 스크롤할 때마다 화면 전체를 두 번 다시 그리던 것, 2026-12 2차 측정).
      if (!gesture.current && dy <= 0) { start.current = null; return; }
      // 끌기마다 한 번만 다시 그려요. 내용이 칸보다 짧으면 iOS 도 튕기지 않아 처음부터 칸 높이를 늘려요.
      if (!gesture.current) { gesture.current = { native: nativeBounce() && el.scrollHeight > el.clientHeight + 1, d: 0, g: 0 }; fading.current?.cancel(); fading.current = null; setDragging(true); }
      const gs = gesture.current;
      const away = dy <= 0 || el.scrollTop > 0; // 끝에서 멀어짐(목록을 스크롤하는 중)
      const real = bounceOf(el);
      // 24px 넘게 당긴 채 잠깐(BOUNCE_WAIT_MS)이 지나도 칸이 튕기지 않으면(튕김을 알려 주지 않거나 막힌 칸) 이 끌기는 줄을 직접 미는 쪽으로 바꿔요.
      // 화면이 바쁘면 튕김이 손가락보다 늦게 와요. 바로 바꾸면 줄이 튕긴 만큼 또 밀려 있다가 놓는 순간 한 장면에 내려왔어요(S5P-60). 바꾼 뒤에 튕겨도 되돌려요.
      if (away || dy <= 24 || real > 0) gs.flat = 0;
      else gs.flat ||= performance.now();
      if (gs.native && gs.flat && performance.now() - gs.flat >= BOUNCE_WAIT_MS) { gs.native = false; paint(0, 0); }
      else if (!gs.native && real > 0 && nativeBounce()) { gs.native = true; gs.d = 0; for (const row of gs.rows || []) row.style.transform = ''; }
      let look;
      if (gs.native) {
        // iOS: 칸이 스스로 튕겨요. 튕겨 난 틈은 scrollTop 으로 읽고, 아직 알려 주지 않으면 손가락 거리로 어림해요.
        gs.g = away ? 0 : real > 0 ? real : rubberBand(dy, el.clientHeight);
        look = paint(0, gs.g);
      } else {
        gs.d = away ? 0 : Math.min(110, dy * 0.45);
        gs.rows ??= rowsInView(el, 120);
        for (const row of gs.rows) { letGo(row); row.style.transform = gs.d ? `translateY(${gs.d}px)` : ''; }
        look = paint(0, gs.d);
      }
      if (look.armed && !armed.current) { armed.current = true; haptic('select'); }
      if (!look.armed) armed.current = false;
    },
    onTouchEnd: () => release(armed.current),
    onTouchCancel: () => release(false), // 전화가 오는 때처럼 손가락을 시스템이 가져감: 새로 고치지 않고 제자리로
  };
  const spinning = busy || closing;
  const spinner = (
    <div ref={setPullEl} className={`pull${bottom ? ' bottom' : ''}${busy ? ' busy' : ''}`} style={{ height: h }} aria-hidden={busy ? undefined : 'true'}>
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

/**
 * 시트·게임 전체 화면은 body 에 그려도(createPortal) React 이벤트는 그것을 연 화면·줄로 올라와요. 이 줄 안을 직접 누른 것이 아니면 true.
 */
export const fromPortal = (e) => { const el = e.currentTarget; return !!el?.contains && !!e.target && el !== e.target && !el.contains(e.target); };

/** 길게 누르기(0.45초). 누르는 동안 손가락이 움직이면(스크롤) 취소합니다. 짧게 누르면 onTap. */
let pressing = null; // 지금 재고 있는 길게 누르기
/** 길게 누르기를 거둬요: 다른 손짓(왼쪽 목록 끌기)이 그 손가락을 가져갔을 때 */
export const dropPress = () => { pressing?.(); pressing = null; };

export function useLongPress(onLong, { onTap, ms = 450, skip = null } = {}) {
  const timer = useRef(null);
  const origin = useRef(null);
  const fired = useRef(false);
  const clear = () => { clearTimeout(timer.current); timer.current = null; };
  return {
    onTouchStart: (e) => {
      if (fromPortal(e)) return; // 이 줄이 연 전체 화면·시트 안을 누름(게임 판을 길게 눌러도 메시지 메뉴가 열리지 않게)
      if (skip?.(e.target)) { fired.current = false; clear(); return; } // 제 할 일이 있는 것(단추·링크·코드)을 누름
      fired.current = false;
      origin.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      clear();
      pressing = clear;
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
    onContextMenu: (e) => { if (fromPortal(e) || skip?.(e.target)) return; e.preventDefault(); if (!fired.current) { fired.current = true; onLong(); } },
    onClick: (e) => { if (fromPortal(e)) return; if (fired.current) { e.preventDefault(); fired.current = false; return; } onTap?.(e); },
  };
}

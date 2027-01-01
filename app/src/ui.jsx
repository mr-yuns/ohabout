import React, { createContext, memo, useContext, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { focusables, ownedNotice, topBox, withScroller } from './lib/noticeOwner.js';
import { useBackRead, useConnDown, useFailSpot, useHideDown, useSayOnce } from './lib/appNotice.js';
import { failWhy, settled } from './lib/failure.js';
import { sameProps } from './lib/sameProps.js';
import { sentenceLines } from './lib/lines.js';
import { createPortal } from 'react-dom';
import { focusOrWait, forgetMenuAnchor, opensMenu, rememberMenuAnchor, rememberOutside, returnsMenuFocus, takeOpener, waitingFor } from './lib/focusReturn.js';
import { Icon } from './lib/icons.jsx';
import { listenForMenuDismissal, menuDismissedBy, nextMenuIndex, nextRadioIndex, radioTabStop, typeaheadIndex } from './lib/menuNav.js';
import { menuAvoid, menuPlace, scrollMore } from './lib/menuPlace.js';
import { initial, toneOf } from './lib/format.js';
import { faceHidden, useProfile, usePhoto } from './lib/profiles.js';
import { dragAiWidth, keyAiDelta } from './lib/layout.js';
import { behindDialog, closeIntent, escTop, fieldWatch } from './lib/modal.js';
import { tipPlace, focusOpensTip, autofocusIn, firstFocusTarget, NAV_KEYS, splitKeys, tipWarm } from './lib/tip.js';
import { confirmAction, splitConfirmTitle } from './lib/confirmText.js';
import { busyLeft, busyState, isThenable } from './lib/busy.js';
import { enterSide, leave } from './lib/motion.js';
import { placeToast } from './lib/toastPlace.js';
import { dragVeil } from './lib/dragVeil.js';
import { modEnterHandler } from './lib/submitKey.js';
import { useSlideThumb } from './lib/slideThumb.js';
import { useListInput } from './lib/useListInput.js';
import { useT } from './lib/i18n.jsx';
import { SettleNote, useFreshText, useSettling } from './lib/pressGuard.js';

// 사람은 동그라미, 그 사람의 AI는 둥근 네모로 그립니다.
// 사람의 아바타: 프로필 사진이 있으면 사진을, 없으면 이름 첫 글자를 고른 색(없으면 계정 번호로 정한 색) 위에 보여 줍니다.
// tone·photo 를 직접 주면 저장된 프로필 대신 그 값을 씁니다(설정 화면의 미리보기).
// letter: 얼굴 묶음에서 첫 글자가 겹칠 때 쓸 글자(lib/format.js distinctInitials)
export function Avatar({ id, name, ai, size = 'md', tone, photo, letter }) {
  const profile = useProfile(ai ? 0 : id);
  const fetched = usePhoto(id, ai || photo !== undefined || faceHidden(profile, name) ? 0 : profile?.photoV || 0);
  const src = ai ? '' : photo ?? fetched;
  const picked = ai ? null : tone !== undefined ? tone : profile?.tone;
  return (
    <span className={`avatar ${size} ${ai ? 'ai' : Number.isInteger(picked) ? `tone-${picked}` : toneOf(id)}${src ? ' photo' : ''}`} aria-hidden="true">
      {src ? <img src={src} alt="" /> : ai ? <Icon.Bot size={size === 'sm' || size === 'xs' ? 12 : 16} /> : letter || initial(name)}
    </span>
  );
}

// 고르기 칸(목록에서 여러 줄 고르기): 켜면 강조색으로 차고 체크가 그려져요. 그린 뒤에 켠 것만 체크가 그려지는 움직임(.pop)을 하고,
// 처음 그릴 때(가상 목록 굴림·다시 열기·Shift 범위 선택으로 한꺼번에 켜짐 뒤 다시 그림)는 움직이지 않아요(interact.css).
// state: true·'on'(켜짐) · 'mixed'(일부) · 그 밖(꺼짐)
export function PickBox({ state }) {
  const first = useRef(state);
  const moved = useRef(false);
  if (state !== first.current) moved.current = true;
  const on = state === true || state === 'on';
  return (
    <span className={`pick-box${on || state === 'mixed' ? ' on' : ''}${on && moved.current ? ' pop' : ''}`} aria-hidden="true">
      {on ? <Icon.Check size={12} /> : state === 'mixed' ? <i className="pick-mixed" /> : null}
    </span>
  );
}

// 대화(그룹 대화)의 얼굴: 대화 이름 첫 글자를 색 타일에 그립니다. 색은 사람 아바타와 같은 여섯 가지(tone 0~5)를 대화 번호로 고르고,
// 둥글기는 크기의 30%(사람은 동그라미, 봇은 둥근 네모와 구분). 다이렉트 메시지는 타일 대신 상대의 아바타를 씁니다(목록·탭·머리 줄·찾기 같음).
export function RoomTile({ id, title, size = 20 }) {
  return <span className={`room-tile ${toneOf(id)}`} style={{ width: size, height: size, borderRadius: Math.round(size * 0.3), fontSize: Math.round(size * 0.52) }} aria-hidden="true">{initial(title)}</span>;
}

// 기다리는 동안의 짧은 글(스피너 + "~하는 중", 300ms 뒤에 보임). 폰과 함께 쓰는 부품도 쓰게 따로 둔 파일에서 다시 내보내요.
import LoadingText from './components/LoadingText.jsx';
export { LoadingText };
export { WorkSpin } from './ui/WorkSpin.jsx'; // 'AI가 일하는 중' O 고리(폰과 공용)

// 유리 공용 부품(2026-12 글라스 개편, 폰과 같은 파일 ui/glass.jsx · ui/glass.css). 쓰는 법은 design/glass-redesign/COMPONENTS.md.
export { Aurora, CodeInput, CountBadge, DrawCheck, GlassPanel, LiquidSeg, NewDot, Odometer, RingButton, codeDigits } from './ui/glass.jsx';
export { SLIDE_ITEM, SlideGroup, StepRange } from './ui/slide.jsx'; // 고르는 부품의 공용 움직임(폰과 공용)

// 상태 점(움직이지 않아요): 내 차례 주황, 실패 빨강, 연결됨 초록 등. 'AI가 일하는 중'은 점 대신 <WorkSpin/>(O 고리, loading.css F)를 써요.
// tone 'new' 는 새 글만 있음을 알리는 회색 점(--dot, ui/glass.css). 숫자가 필요한 '나를 부름'은 CountBadge(빨간 숫자)를 써요.
export function Dot({ tone = 'idle' }) {
  return <i className={`dot ${tone}`} />;
}

export function Chip({ tone, children, ...rest }) {
  return <span className={`chip${tone ? ` ${tone}` : ''}`} {...rest}>{children}</span>;
}

// Esc 로 닫기. 한 번 누르면 하나만 닫힙니다: 메뉴·팝오버(level 1)가 열려 있으면 그것부터, 같은 층에서는 가장 나중에 열린 것.
// 키 하나에 듣는 곳을 하나만 두고, 누른 순간의 맨 위 하나만 닫습니다(메뉴가 닫히며 목록에서 빠진 뒤 같은 키로 그 아래 창까지 닫히지 않게).
// 버블 단계에서 들으므로, 입력칸이 Esc 를 먼저 쓰고 stopPropagation 하면(멘션 목록 닫기 등) 창은 닫히지 않습니다.
const escStack = [];
const escUsed = new WeakSet(); // 창·메뉴를 닫는 데 쓴 Esc 키 이벤트
function onEscKey(e) {
  if (e.key !== 'Escape' || e.isComposing) return;
  const top = escTop(escStack);
  if (top) { escUsed.add(e); top.close(); }
}
/** Esc 로 닫을 것(메뉴·팝오버·창·말풍선)이 떠 있는지. 내 AI 입력칸의 Esc 중지는 이것이 없을 때만 합니다(먼저 닫기). */
export const escOpen = () => escStack.length > 0;
/**
 * 이 Esc 를 창·메뉴가 받는지(받았는지). window 에서 따로 Esc 를 듣는 곳(방 정보 겹침 등)이 같은 키로 아래 것까지 닫지 않게 씁니다.
 * 듣는 순서에 따라 창이 먼저 닫혀 목록에서 빠졌을 수 있어, 닫는 데 쓴 키인지도 함께 봅니다.
 */
export const escTaken = (e) => escUsed.has(e) || escOpen();
export function useEscape(onClose, enabled = true, level = 0) {
  const ref = useRef(onClose);
  ref.current = onClose;
  useEffect(() => {
    if (!enabled) return undefined;
    const entry = { level, close: () => ref.current?.() };
    if (!escStack.length) window.addEventListener('keydown', onEscKey);
    escStack.push(entry);
    return () => {
      escStack.splice(escStack.indexOf(entry), 1);
      if (!escStack.length) window.removeEventListener('keydown', onEscKey);
    };
  }, [enabled, level]);
}

// 창이 떠 있는 동안 키보드 포커스를 창 안에 둡니다. 닫히면 창을 열었던 곳으로 돌려보냅니다.
const trapStack = [];
// 사람이 새로 누르면(키·마우스) 방금 닫힌 메뉴의 단추를 잊습니다(lib/focusReturn.js).
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', forgetMenuAnchor, true);
  window.addEventListener('mousedown', forgetMenuAnchor, true);
  // 대화상자 안의 칸이 뜨자마자 포커스를 가져가면, 포커스를 내준 바깥 요소가 "연 곳"입니다.
  window.addEventListener('focusin', (e) => {
    const box = e.target?.closest?.('[role="dialog"]');
    const from = e.relatedTarget;
    if (box && from?.closest && from.closest('[role="dialog"]') !== box) rememberOutside(from);
  }, true);
}
/** 오른쪽 칸(변경 사항·보조 에이전트·파일): 닫으면 초점을 연 곳으로, 그것이 없어졌으면(메뉴 항목 등) 같은 칸의 입력칸으로 돌려요. 그사이 다른 곳을 쓰고 있었으면 그대로 둬요 */
export function usePaneReturn(box) {
  const [opener] = useState(() => globalThis.document?.activeElement || null);
  useLayoutEffect(() => {
    const pane = box.current;
    const place = pane?.parentNode;
    return () => {
      if (!returnsMenuFocus(document.activeElement, document.body, pane)) return;
      requestAnimationFrame(() => {
        if (!returnsMenuFocus(document.activeElement, document.body, pane) || document.querySelector('[aria-modal="true"], [role="menu"]')) return;
        const back = opener !== document.body && opener?.isConnected && !pane.contains(opener) && opener.getClientRects().length > 0;
        (back ? opener : place?.querySelector('textarea.composer-input:not(:disabled)'))?.focus({ preventScroll: true });
      });
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}
export function useFocusTrap(ref, containFocus = false) {
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return undefined;
    trapStack.push(box);
    // 닫힐 때 포커스를 돌려줄 곳: 지금 포커스가 있는 바깥 요소, 없으면 적어 둔 곳(메뉴를 연 단추, 포커스를 내준 요소).
    const opener = takeOpener(document.activeElement, document.body, (el) => box.contains(el));
    // 처음 포커스는 첫 입력칸·선택지로 갑니다. 닫기(×)와 제목 옆 도움말(?) 아이콘은 건너뜁니다(도움말에 주면 창을 열자마자 말풍선이 뜸).
    if (!box.contains(document.activeElement)) (firstFocusTarget(focusables(box), autofocusIn(box)) || box).focus?.();
    const onFocus = e => {
      if (trapStack.at(-1) !== box || box.contains(e.target) || ownedNotice(box)?.contains(e.target)) return;
      (autofocusIn(box) || box).focus({ preventScroll: true });
    };
    if (containFocus) document.addEventListener('focusin', onFocus);
    const onKey = (e) => {
      // 가장 위에 뜬 창만 처리하고, 창에서 연 메뉴 안에서는 메뉴의 움직임을 막지 않습니다.
      // 맨 위 창은 연 순서가 아니라 화면에 그려진 순서로 정합니다(권한 확인 창은 먼저 떠 있어도 항상 맨 위, lib/noticeOwner.js).
      const here = document.activeElement;
      if (e.key !== 'Tab' || topBox(trapStack) !== box || here?.closest?.('.menu')) return;
      // 창이 품은 앱 맨 위 안내 띠(lib/noticeOwner.js)의 '↻ 새로고침'도 차례에 넣어요: 창 안 → 띠 → 창 안 처음.
      // aria-owns 로 품은 띠는 화면 낭독기가 창의 맨 끝에 읽으니 Tab 차례도 같게 맨 뒤에 둬요(Shift+Tab 은 거꾸로).
      const band = ownedNotice(box);
      // 닫기(×)처럼 Tab 이 서지 않는 단추(tabindex -1)는 차례에 넣지 않아요: 첫 칸으로 세면 진짜 첫 칸에서 Shift+Tab 이 창 밖으로 나가요.
      const visible = (root) => focusables(root).filter((el) => el.offsetParent !== null && el.getAttribute('tabindex') !== '-1');
      const items = [...withScroller(visible(box), box), ...(band ? visible(band) : [])];
      if (!items.length) return void e.preventDefault();
      const first = items[0];
      const last = items[items.length - 1];
      const at = items.indexOf(here);
      const after = (a, b) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING;
      if (!box.contains(here) && !band?.contains(here)) { e.preventDefault(); first.focus(); }
      // 창 안이지만 차례에 없는 자리(창 자체·누른 본문)에서 갈 쪽에 남은 것이 없으면 처음이나 끝으로 돌려요. 그냥 두면 창 밖으로 나가요.
      else if (at < 0 && box.contains(here) && !items.some((el) => !el.contains(here) && box.contains(el) && (e.shiftKey ? after(el, here) : after(here, el)))) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
      else if (band && at >= 0 && (band.contains(document.activeElement) || band.contains(items[at + (e.shiftKey ? -1 : 1)] || null))) {
        // 띠와 창 사이를 오갈 때는 문서 순서(띠 다음은 창 밖의 다른 칸)가 아니라 위 차례로 옮겨요.
        e.preventDefault();
        items[(at + (e.shiftKey ? -1 : 1) + items.length) % items.length].focus();
      }
      else if (e.shiftKey && here === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && here === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('keydown', onKey);
      trapStack.splice(trapStack.indexOf(box), 1);
      // 다른 창이 아직 위에 떠 있으면(⌘K 로 들어간 대화의 질문 창) 그 뒤로 초점을 보내지 않고, 그 창이 닫힐 때 받게 해요.
      const over = trapStack.filter((el) => el.getAttribute?.('aria-modal') === 'true');
      focusOrWait([waitingFor(box), opener].find((el) => el && document.contains(el)), over.length ? topBox(over) : null);
    };
  }, [ref, containFocus]);
}

// 쓰던 내용 지켜보기(lib/modal.js 의 fieldWatch): 창(Modal)·겹쳐 뜬 칸마다 하나씩 둡니다.
// 사람이 누르거나 키를 치거나 끌어 놓을 때(capture 단계, 그 입력이 값을 바꾸기 전) 떠 있는 모든 곳의 칸을 적어 둡니다.
// 문서 전체에서 들어야, 창에서 연 메뉴(body 에 그림: Select 목록·이모지)로 고른 값도 바뀌기 전 값을 적을 수 있습니다.
const guards = new Map(); // 지켜보는 요소 → fieldWatch
const noteGuards = () => { for (const [el, w] of guards) if (el.isConnected) w.noteAll(el); };
const GUARD_EVENTS = ['pointerdown', 'keydown', 'dragenter'];
/**
 * ref 가 가리키는 요소(창 상자·겹쳐 뜬 칸)의 칸을 지켜봅니다. 돌려주는 함수가 참이면 처음과 달라진 칸이 있습니다(쓰던 내용 있음).
 * 요소가 조건부로 그려지는 곳(겹쳐 뜬 칸)도 쓰도록, 그릴 때마다 요소가 바뀌었는지 보고 새 요소는 새로 지켜봅니다.
 */
export function useFieldGuard(ref, options) {
  const watch = useRef(null);
  const bound = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current || null;
    if (el === (bound.current?.el || null)) return;
    bound.current?.off();
    bound.current = null;
    watch.current = null;
    if (!el) return;
    const w = fieldWatch(options);
    watch.current = w;
    if (!guards.size) GUARD_EVENTS.forEach((t) => document.addEventListener(t, noteGuards, true));
    guards.set(el, w);
    const onFocus = (e) => w.note(e.target);
    el.addEventListener('focusin', onFocus);
    bound.current = {
      el,
      off: () => {
        el.removeEventListener('focusin', onFocus);
        guards.delete(el);
        if (!guards.size) GUARD_EVENTS.forEach((t) => document.removeEventListener(t, noteGuards, true));
      },
    };
  });
  useLayoutEffect(() => () => { bound.current?.off(); bound.current = null; }, []);
  return () => !!watch.current?.changed();
}

/**
 * 겹쳐 뜬 칸(.pane.float 등)을 바깥 누르기로 닫을 때: 칸 안에서 쓰던 글이 있으면 창과 같은 "닫을까요?"를 묻습니다.
 * 바로 저장되는 스위치가 섞인 칸이라 글 쓰는 칸만 봅니다. → [바깥을 눌렀을 때 부를 함수, 그릴 확인 창(없으면 null)]
 */
export function usePaneClose(ref, onClose) {
  const { t } = useT();
  const changed = useFieldGuard(ref, { textOnly: true });
  const [asking, setAsking] = useState(false);
  const tryClose = (e) => {
    // 칸 안에서 연 메뉴가 떠 있으면 이 누르기는 메뉴만 닫습니다(lib/menuNav.js).
    if (e && menuDismissedBy(e.nativeEvent || e)) return;
    if (changed()) setAsking(true);
    else onClose();
  };
  const ask = asking ? (
    <ConfirmModal title={t('ui.discardAsk')} rejectLabel={t('ui.keepWriting')} approveLabel={t('common.close')} danger
      onReject={() => setAsking(false)} onApprove={() => { setAsking(false); onClose(); }} />
  ) : null;
  return [tryClose, ask];
}

/**
 * 목록 안에서 한 줄을 고치는 칸을 Esc 로 닫을 때: 바뀐 글이 있으면 창과 같은 "닫을까요?"를 먼저 물어요([취소]는 뜻이 분명해 묻지 않아요).
 * → [입력칸을 감싼 요소의 onKeyDown, 그릴 확인 창(없으면 null)]
 */
export function useEscDiscard(dirty, onDiscard) {
  const { t } = useT();
  const [asking, setAsking] = useState(false);
  const onKeyDown = (e) => {
    if (e.key !== 'Escape' || e.nativeEvent?.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    if (dirty) setAsking(true);
    else onDiscard();
  };
  const ask = asking ? (
    <ConfirmModal title={t('ui.discardAsk')} rejectLabel={t('ui.keepWriting')} approveLabel={t('common.close')} danger
      onReject={() => setAsking(false)} onApprove={() => { setAsking(false); onDiscard(); }} />
  ) : null;
  return [onKeyDown, ask];
}

// 지금 열려 있는 대화상자 수(확인 모달은 빼고). 메인 프로세스가 묻는 넘기기·참여 물음은 다른 대화상자가 열려 있는 동안 미룹니다.
const openDialogs = { n: 0, subs: new Set() };
const dialogsChanged = (d) => { openDialogs.n += d; openDialogs.subs.forEach((fn) => fn()); };
/** 다른 대화상자(방 설정·새 방·내 역할과 AI 등)가 열려 있는지. */
export function useDialogOpen() {
  return useSyncExternalStore((fn) => { openDialogs.subs.add(fn); return () => openDialogs.subs.delete(fn); }, () => openDialogs.n > 0);
}
/** 알림 줄(ref)이 떠 있는 동안 찾기 창의 입력칸과 결과를 덮지 않게 자리를 맞춰요(lib/toastPlace.js). 창이 열리고 닫히거나 크기가 바뀌면 다시 재요. */
export function useToastPlace(ref) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    let box = null;
    const fit = () => {
      if (!el.isConnected) return;
      const now = placeToast(el);
      if (now === box) return;
      if (box) ro.unobserve(box);
      if (now) ro.observe(now);
      box = now;
    };
    const ro = new ResizeObserver(fit);
    const soon = () => queueMicrotask(fit); // 닫히는 창은 이 소식 뒤에 화면에서 빠져요
    fit();
    openDialogs.subs.add(soon);
    window.addEventListener('resize', fit);
    return () => { ro.disconnect(); openDialogs.subs.delete(soon); window.removeEventListener('resize', fit); };
  });
}

const ModalAskClose = createContext(null);
/** 창 안에서 [취소]·[닫기]에 쓸 닫기: 적던 것이 있으면 닫기 전에 물어요 */
export const useModalClose = () => useContext(ModalAskClose);
/** 창 아래 단추 줄의 [취소]: 적던 것이 있으면 닫기 전에 물어요 */
export function ModalCancel({ children, className = 'btn text', ...rest }) {
  const { t } = useT();
  const askClose = useModalClose();
  return <button type="button" className={className} {...rest} onClick={() => askClose?.()}>{children ?? t('common.cancel')}</button>;
}

/** 창 부품(Modal·FullPage)을 쓰지 않는 큰 창(첫 설정)도 열린 대화상자로 셉니다: 미룰 수 있는 물음이 그 위에 겹쳐 뜨지 않게(DM-220). */
export function useCountsAsDialog() {
  useEffect(() => { dialogsChanged(1); return () => dialogsChanged(-1); }, []);
}

// 닫기(×·바깥 누르기·Esc): 앱 안의 창은 되도록 바깥을 누르면 닫힙니다(lib/modal.js 의 closeIntent).
// - 쓰던 내용이 있으면(lockOutside 와 lockEscape 를 함께 켠 창이 알린 값, 또는 창 안 입력칸이 처음과 달라짐) "닫을까요?"를 먼저 묻습니다.
// - lockOutside="strict": 꼭 답해야 하는 창(AI 입력 요청·계획 승인·임시 비밀번호·처리 중인 확인 창). 닫지 않고 창을 살짝 흔들어 알립니다.
// - lockEscape 만 켠 창(lockOutside 없음)은 예전처럼 Esc 로 닫히지 않습니다.
// dirty 를 주면 창이 직접 "쓰던 내용 있음"을 알립니다(입력칸 비교보다 우선).
// 쓰던 내용은 창이 알린 dirty, 없으면 lockOutside+lockEscape(창이 "고친 것 있음"으로 켠 값), 그도 아니면 창 안 칸 비교(useFieldGuard)로 봅니다.
// 칸 비교는 입력칸뿐 아니라 상태로 고르는 칸(라디오·스위치·Select)도 보고, 검색칸·data-scratch 칸은 뺍니다(lib/modal.js).
// 창 안에서 연 메뉴(Select 목록·이모지 등)가 떠 있을 때 배경을 누르면 메뉴만 닫습니다(맨 위 하나만).
// onClose 가 없는 창(저장 중이라 닫기를 뗀 창)은 바깥 누르기·Esc 에 흔들어 알립니다.
// focusSelf: 첫 초점을 단추가 아니라 창에 둬요. 앞에서 누르던 Enter 가 아무것도 고르지 않고, 화면 읽기는 제목부터 읽어요(Tab 한 번이면 첫 칸).
// size 는 창의 클래스(.modal.<size>)가 되므로 다른 화면의 클래스 이름(예: 사이드바 단추 .profile)과 겹치지 않는 이름을 씁니다(test/overlayLayers.test.mjs).
export function Modal({ title, desc, icon, size = 'md', centered = false, onClose, foot, footLine = false, children, bare, lockOutside = false, lockEscape = false, containFocus = false, focusSelf = false, dirty }) {
  const { t } = useT();
  const box = useRef(null);
  const settling = useSettling(); // 승인 창: 요청이 막 바뀌어 누름을 받지 않는 동안(창은 감싼 칸 밖에 그려져요). 그 위의 묻는 작은 창에는 붙이지 않아요
  const guarded = size !== 'confirm';
  const [asking, setAsking] = useState(false);
  const [nudged, setNudged] = useState(0);
  const fieldsChanged = useFieldGuard(box);
  useEffect(() => {
    if (size === 'confirm') return undefined;
    dialogsChanged(1);
    return () => dialogsChanged(-1);
  }, [size]);
  const strict = lockOutside === 'strict';
  const isDirty = () => (dirty !== undefined ? !!dirty : (!!lockOutside && !!lockEscape) || fieldsChanged());
  const tryClose = () => {
    if (asking) return;
    const intent = closeIntent({ strict, closable: !!onClose, dirty: isDirty() });
    if (intent === 'close') onClose();
    else if (intent === 'ask') setAsking(true);
    else setNudged((n) => n + 1);
  };
  // 오른쪽 위 ×와 [취소]도 Esc·바깥 누르기와 같이 쓴 내용이 있으면 물어요(닫는 길마다 다르지 않게, MA2-40). 답을 꼭 받아야 하는 창(strict)의 ×는 그 창이 정한 답(거절 등)이라 그대로.
  const closeOrAsk = () => (strict ? onClose?.() : tryClose());
  // 잠근 창도 Esc 목록에는 들어갑니다(닫지 않는 항목). 그래야 그 아래의 칸·메뉴가 같은 Esc 로 닫히지 않습니다.
  useEscape(lockEscape && !lockOutside ? () => {} : tryClose);
  useFocusTrap(box, containFocus);
  // 닫힐 때(어떤 이유로든 사라질 때) 지금 모습이 부드럽게 줄어들며 사라집니다(lib/motion.js).
  useLayoutEffect(() => { const el = box.current?.parentElement; return () => leave(el, 'overlay'); }, []);
  // 흔들기는 한 번 재생하고 끝나면 클래스를 뗍니다(다음에 다시 흔들 수 있게).
  useEffect(() => {
    if (!nudged || !box.current) return undefined;
    const el = box.current;
    el.classList.remove('nudge');
    void el.offsetWidth; // 같은 애니메이션을 다시 재생
    el.classList.add('nudge');
    const done = () => el.classList.remove('nudge');
    el.addEventListener('animationend', done, { once: true });
    return () => el.removeEventListener('animationend', done);
  }, [nudged]);
  // 창은 늘 body 바로 아래에 그립니다(Menu 와 같음). 움직임용 transform 이 걸린 칸(내 AI 칸 .pane-ai 등) 안에서 열면
  // position: fixed 인 배경이 그 칸 안에 갇혀 창이 좁은 칸에 끼어 그려지고, 칸 밖을 누르면 배경이 아닌 곳이 눌려 포커스가 튀었습니다.
  // React 사건은 포털을 지나 원래 자리로 올라가므로(오른쪽 클릭 막기 등) 동작은 그대로입니다.
  const node = (
    <div className={`overlay${size === 'confirm' ? ' confirm' : ''}${centered ? ' center' : ''}`} onMouseDown={(e) => {
      if (e.target !== e.currentTarget) return;
      // 배경 누르기가 포커스·선택을 옮기지 않게 합니다(묻는 창을 닫은 뒤 쓰던 칸으로 그대로 돌아가게).
      e.preventDefault();
      if (!menuDismissedBy(e.nativeEvent)) tryClose();
    }}>
      <div ref={box} tabIndex={-1} className={`modal ${size}`} data-settling={(guarded && settling) || undefined} data-autofocus={focusSelf || undefined} role="dialog" aria-modal="true" aria-label={title}>
        {guarded && <SettleNote />}
        {bare ? children : (
          <>
            <div className="modal-head">
              {icon}
              <div className="modal-titles">
                <h1>{title}</h1>
                {desc && <p>{sentenceLines(desc)}</p>}
              </div>
              {onClose && <button type="button" className="icon-btn modal-x" aria-label={t('common.close')} title={t('common.close')} tabIndex={-1} onClick={closeOrAsk}><Icon.Close size={16} /></button>}
            </div>
            <ModalAskClose.Provider value={closeOrAsk}>
              {children && <div className="modal-body">{children}</div>}
              {/* foot 을 함수로 주면 [취소]에 쓸 닫기(쓴 내용이 있으면 물음)를 받아요 */}
              {foot && <div className={`modal-foot${footLine ? ' line' : ''}`}>{typeof foot === 'function' ? foot(closeOrAsk) : foot}</div>}
            </ModalAskClose.Provider>
          </>
        )}
      </div>
      {asking && (
        <ConfirmModal title={t('ui.discardAsk')} rejectLabel={t('ui.keepWriting')} approveLabel={t('common.close')} danger
          // [계속 쓰기]: 묻는 창이 닫히며 포커스를 묻기 전 자리(쓰던 칸)로 돌려줍니다(useFocusTrap). 첫 칸으로 다시 옮기지 않습니다(포커스가 두 번 튀지 않게).
          onReject={() => setAsking(false)}
          onApprove={() => { setAsking(false); onClose?.(); }} />
      )}
    </div>
  );
  // 서버 쪽 렌더(시험)에는 document 가 없어 포털 없이 그 자리에 그립니다.
  return typeof document !== 'undefined' && document.body ? createPortal(node, document.body) : node;
}

// 앱 화면 전체를 덮는 페이지(설정처럼 따로 둘러보는 화면). 팝업 창 대신 앱이 그 화면으로 넘어간 것처럼 보이고, 닫으면 원래 화면으로 돌아옵니다.
// 대화상자처럼 열린 동안에는 다른 물음(넘기기·참여)을 미루고, Esc(lockEscape 가 아니면)로 닫으며, Tab 은 페이지 안에서만 돕니다.
// 창(Modal)처럼 body 바로 아래에 그려요: 사진을 보는 중에 메뉴나 ⌘, 로 열면 나중에 연 이 화면이 사진 위로 와요(styles.css .overlay ~ .page).
export function FullPage({ label, onClose, lockEscape = false, className = '', children }) {
  const box = useRef(null);
  useEffect(() => {
    dialogsChanged(1);
    return () => dialogsChanged(-1);
  }, []);
  useEscape(lockEscape ? () => {} : onClose);
  useFocusTrap(box);
  // 닫힐 때 지금 모습이 살짝 내려가며 사라집니다(motion.css 의 .ghost-page).
  useLayoutEffect(() => { const el = box.current; return () => leave(el, 'page'); }, []);
  const node = (
    <div ref={box} tabIndex={-1} className={`page ${className}`.trim()} role="dialog" aria-modal="true" aria-label={label}>
      {children}
    </div>
  );
  return typeof document !== 'undefined' && document.body ? createPortal(node, document.body) : node;
}

// 확인 창 규칙 하나(U-007, 용어집 '확인 창' 줄): 질문 한 줄 + 필요할 때 보조 한 줄(첫 "?" 까지가 질문, lib/confirmText.js).
//  · 앱 안의 동작 확인 = [취소] [동작 이름](Confirm, ConfirmHost 의 내 동작 확인). 단추 이름·빨강은 질문의 동사로(confirmAction): 빨강은 지우기·내보내기와 사용 중지만.
//  · 남이 묻는 것을 받아들이는 창 = [거절](빨강) [승인](ConfirmModal 에 rejectLabel 없이).
//  · 모든 확인 카드에 닫기 ×(Esc·바깥 누르기와 같은 onClose, 없으면 onReject).
//  · ⌘↵ 로 동작하기는 [취소] [동작] 확인 모두에(Confirm·ConfirmHost, 키는 단추 말풍선에). [거절] [승인] 창·동의 창에는 두지 않아요(승인은 단추를 직접 눌러서만 — 승인 정책).
//  · 바쁨 표시는 확인을 누른 뒤에만(BusyButton). 처음 포커스는 늘 왼쪽 단추(Enter 로 실수로 하지 않게).
// qkey: 줄 서 있던 다음 질문으로 바뀔 때 창(배경)은 그대로 두고 카드만 바꿉니다.
// cant: 고른 것이 없어 받아들일 수 없음(메시지 보기 요청에서 모두 뺐을 때).
// keys: ⌘↵ 를 둘지(Confirm·ConfirmHost 의 내 동작 확인이 켬). 받아들이기 창·동의 창에는 켜지 마세요.
function ConfirmCard({ title, checkbox, busy, wait = false, onApprove, onReject, onClose, rejectLabel, approveLabel, danger = false, keys = false, cant = false, children = null }) {
  const { t } = useT();
  const [checked, setChecked] = useState(false);
  // "?" 로 끝나는 첫 문장은 질문, 나머지는 보조 글(lib/confirmText.js).
  const { q, sub } = splitConfirmTitle(title);
  const keyed = !!keys;
  const told = useFreshText(title); // 늦게 센 것이 붙어 글이 바뀌면, 새 글을 읽기 전에 누른 것은 받지 않아요
  const act = () => (told.take() ? onApprove(checked) : undefined);
  return (
    <div className={`confirm-card${keyed ? ' keyed' : ''}`} data-settling={told.fresh ? 'new' : undefined} onKeyDown={keyed ? modEnterHandler(() => { if (!busy && !wait) act(); }) : undefined}>
      <button type="button" className="icon-btn modal-x confirm-x" aria-label={t('common.close')} title={t('common.close')} tabIndex={-1} disabled={busy} onClick={onClose || onReject}><Icon.Close size={16} /></button>
      <div className="confirm-main">
        <h1 className="confirm-q">{sentenceLines(q)}</h1>
        {sub && <p className="confirm-sub">{sentenceLines(sub)}</p>}
        {checkbox && <label className="confirm-check"><input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />{checkbox}</label>}
        {/* 질문과 함께 고를 것(예: 단계를 넘기면서 지목할 다음 담당자). 주지 않으면 아무것도 그리지 않아요. */}
        {children}
      </div>
      <div className="modal-foot">
        {/* 받아들이기(승인) 창은 [거절](빨강) [승인], 앱 안의 동작 확인은 [취소] [동작](지우는 동작만 빨강). 처음 포커스는 늘 왼쪽 단추입니다. */}
        <button className={rejectLabel == null ? 'btn danger' : 'btn text'} autoFocus data-autofocus disabled={busy} onClick={onReject}>{rejectLabel ?? t('ui.reject')}</button>
        <BusyButton className={danger ? 'btn danger-solid' : 'btn primary'} busy={busy || wait} disabled={cant} why={t('common.need.pick')} aria-disabled={told.fresh || undefined} onClick={act} {...(keyed ? SUBMIT_KEY : {})}>{approveLabel ?? t('ui.approve')}</BusyButton>
      </div>
    </div>
  );
}

// wait: 물을 말을 아직 다 모으지 못함(동작 단추만 처리 중이고 취소는 됨)
// which: 제목만으로는 어느 것인지 모를 때 화면 읽기에만 이어 읽어 주는 글(보이는 글은 그대로)
export function ConfirmModal({ title, which = '', checkbox, busy, wait = false, qkey, onApprove, onReject, onClose, rejectLabel, approveLabel, danger, keys = false, cant = false, children = null }) {
  return (
    // dirty: 확인 창에는 쓰던 글이 없어요(고르는 칸뿐). 닫을 때 저장하지 않은 변경이 있다고 묻지 않아요
    <Modal bare title={`${title}${which && ` ${which}`}`.replace(/\n/g, ' ')} size="confirm" dirty={false} onClose={onClose || onReject} lockEscape={!!busy} lockOutside={busy ? 'strict' : false}>
      <ConfirmCard key={qkey} title={title} checkbox={checkbox} busy={busy} wait={wait} onApprove={onApprove} onReject={onReject} onClose={onClose} rejectLabel={rejectLabel} approveLabel={approveLabel} danger={danger} keys={keys} cant={cant}>{children}</ConfirmCard>
    </Modal>
  );
}

// 앱 안의 동작 확인 하나: [취소] [동작 이름](질문의 동사, confirmAction), × · ⌘↵ 있음. confirmLabel·danger 를 주면 그 값이 먼저예요.
export function Confirm({ title, which, wait = false, onConfirm, onClose, confirmLabel, cancelLabel, danger, children = null }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const act = confirmAction(title);
  return (
    <ConfirmModal title={title} which={which} busy={busy} wait={wait} keys rejectLabel={cancelLabel || t('common.cancel')} approveLabel={confirmLabel || act.label} danger={danger ?? act.danger} onReject={onClose} onApprove={async () => {
      setBusy(true);
      // 실패는 부른 쪽이 알립니다(토스트). 여기서 받지 않으면 처리 안 된 거절로 남습니다.
      try { await onConfirm(); } catch {} finally { setBusy(false); }
    }}>{children}</ConfirmModal>
  );
}

// 메뉴에서 키보드로 옮겨 다니는 항목: 보통 항목과 이모지 고르기의 이모지 단추
const MENU_ITEMS = '.menu-item:not(:disabled), .emoji-btn:not(:disabled)';
// 메뉴 안에서 Tab 이 서는 곳(tabIndex -1 인 칸은 건너뜀: 라디오 묶음은 고른 칸에만 섭니다)
const MENU_TAB_STOPS = 'button:not(:disabled):not([tabindex="-1"]), input:not(:disabled):not([tabindex="-1"]), [tabindex]:not([tabindex="-1"])';

const FOLLOW_MS = 1000; // 창 크기가 바뀐 뒤 메뉴가 연 단추를 따라가는 시간

// 버튼 옆에 뜨는 작은 메뉴. 화면 밖으로 나가지 않게 자리를 맞춥니다.
// reflow: 안의 내용 높이가 바뀔 때(찾기 등) 자리를 다시 잡게 하는 값
// beside: 기준 단추의 왼쪽 옆에 엽니다(아래로 열면 같은 줄에 늘어선 다른 단추들을 가릴 때).
// label: 메뉴 이름(aria-label). 화면 읽기 프로그램이 어느 메뉴인지 읽습니다(예: ‘기획’ 폴더의 대화 정리).
// sub: 다른 메뉴 항목에서 옆으로 펼친 작은 메뉴(예: 메시지 ⋯ › 다시 알림). 그 안을 눌러도 바깥 메뉴가 닫히지 않아요(lib/menuNav.js).
export function Menu({ anchor, onClose, children, align = 'left', inside = '', up = false, width, reflow, keyNav = true, focusOnOpen = false, focusChecked = false, stay = false, beside = false, side = '', label, className = '', sub = false }) {
  const ref = useRef(null);
  const [style, setStyle] = useState({ visibility: 'hidden' });
  const anchorRef = useRef(anchor);
  anchorRef.current = anchor;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // 열린 뒤 내용이 늦게 채워지면(계정 목록·접속자처럼 불러온 뒤 그리는 메뉴) 크기가 바뀝니다.
  // 처음 잰 높이로 자리를 정해 두면 메뉴가 화면 아래로 잘려 나가므로, 크기가 바뀔 때마다 자리를 다시 잡습니다.
  const [size, setSize] = useState('');
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    // 창을 줄여도(메뉴 크기는 그대로) 창 밖으로 나가지 않게 창 크기도 함께 봐요
    let spot = '';
    const measure = () => setSize(`${el.offsetWidth}x${el.offsetHeight} ${window.innerWidth}x${window.innerHeight}${spot}`);
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    // 창 크기가 바뀐 뒤 내용이 늦게 자리를 잡으면(긴 대화의 글 줄) 연 단추도 그만큼 움직여요: 잠깐 장면마다 단추를 따라가요.
    let frame = 0;
    let until = 0;
    const follow = () => {
      const from = anchorRef.current;
      if (from && from.isConnected !== false) { const r = from.getBoundingClientRect(); spot = ` ${Math.round(r.left)},${Math.round(r.top)}`; }
      measure();
      frame = performance.now() < until ? requestAnimationFrame(follow) : 0;
    };
    const onResize = () => {
      if (sub) { closeRef.current?.(); return; } // 옆으로 펼친 작은 메뉴는 닫아요(큰 메뉴가 옮겨 가면 그 위를 덮어요)
      until = performance.now() + FOLLOW_MS;
      if (!frame) follow();
    };
    window.addEventListener('resize', onResize);
    return () => { observer.disconnect(); window.removeEventListener('resize', onResize); cancelAnimationFrame(frame); };
  }, [sub]);
  // esc 로 닫으면 마우스·키보드와 상관없이 포커스를 연 단추로 돌려 줍니다(아래 정리 단계).
  const escClosed = useRef(false);
  useEscape(() => { escClosed.current = true; onClose(); }, true, 1);
  // 메뉴를 여는 단추(aria-haspopup 이 있는 것)는 열려 있는 동안 aria-expanded="true", 닫히면 "false" 로 알립니다(Select 처럼 이미 그리는 곳과 값이 같음).
  useLayoutEffect(() => {
    const el = anchor;
    if (!opensMenu(el)) return undefined;
    el.setAttribute('aria-expanded', 'true');
    return () => { if (el.isConnected) el.setAttribute('aria-expanded', 'false'); };
  }, [anchor]);
  useLayoutEffect(() => {
    if (!anchor || !ref.current) return;
    if (anchor.isConnected === false && style.visibility !== 'hidden') return; // 연 단추가 화면에서 빠졌으면(긴 대화의 굴러간 줄) 있던 자리에 둬요
    const r = anchor.getBoundingClientRect();
    // 크기는 나타나는 움직임(살짝 작게 시작)과 무관한 원래 크기로 잽니다.
    const box = { width: ref.current.offsetWidth, height: ref.current.offsetHeight };
    // side 'right': 왼쪽 막대의 단추처럼 단추 오른쪽 옆에 엽니다(Codex 처럼). 단추를 덮지 않게 가로로 비켜 두고,
    // 세로는 위로 여는 단추(up)면 아래 끝을, 아니면 위 끝을 단추에 맞춘 뒤 화면 안으로 당깁니다.
    if (side === 'right' && r.right + 8 + box.width <= window.innerWidth - 8) {
      const want = up ? r.bottom - box.height : r.top;
      const top = Math.max(8, Math.min(want, window.innerHeight - box.height - 8));
      setStyle({ left: r.right + 8, top, '--menu-origin': `0 ${up ? '100%' : '0'}` });
      return;
    }
    if (beside && r.left - 6 - box.width >= 8) {
      // 옆에 열 자리가 있으면 단추 왼쪽에, 화면 아래로 넘치지 않게
      setStyle({ left: r.left - 6 - box.width, top: Math.max(8, Math.min(r.top, window.innerHeight - box.height - 8)), '--menu-origin': '100% 0' });
      return;
    }
    // 아래로 열 자리가 모자라면 위로, 둘 다 모자라면 넓은 쪽에 최대 높이 + 안쪽 굴림(끝 그림자 data-more).
    // 위 막대(.topbar)·왼쪽 막대(.rail)는 덮지 않아요(lib/menuPlace.js, U-006). 높이는 줄이기 전 원래 높이(CSS 최대 높이 안)로 잽니다.
    const el = ref.current;
    const prevMax = el.style.maxHeight;
    const { scrollTop } = el;
    const { roll, more } = el.dataset;
    delete el.dataset.roll;
    delete el.dataset.more; // 끝 그림자도 높이에 들어가요
    el.style.maxHeight = '';
    const cssMax = parseFloat(getComputedStyle(el).maxHeight) || Infinity;
    const natural = Math.min(cssMax, el.scrollHeight + (el.offsetHeight - el.clientHeight));
    el.style.maxHeight = prevMax;
    if (roll) el.dataset.roll = roll;
    if (more) el.dataset.more = more;
    el.scrollTop = scrollTop;
    const p = menuPlace(r, { width: box.width, height: natural }, { width: window.innerWidth, height: window.innerHeight }, { align, up, avoid: menuAvoid() });
    // 연 단추 쪽에서 자라나게 합니다(motion.css 의 --menu-origin): 가로는 단추 가운데, 세로는 단추에 붙은 쪽(창 안으로 끌어올렸으면 단추 가운데).
    // inside: 옆 칸처럼 좁은 곳의 메뉴는 그 칸 안쪽으로 8 띄워 열어요(칸 폭보다 넓은 메뉴는 그대로)
    const pane = inside && anchor.closest(inside)?.getBoundingClientRect();
    const left = pane && box.width + 16 <= pane.width ? Math.max(pane.left + 8, Math.min(p.left, pane.right - 8 - box.width)) : p.left;
    setStyle({ left, top: p.top, ...(p.maxHeight ? { maxHeight: p.maxHeight } : {}), '--menu-origin': `${p.originX + p.left - left}px ${p.originY}px` });
  }, [anchor, align, up, reflow, beside, side, size, inside]);
  // 굴리는 메뉴: 아래(위)에 더 있으면 끝 그림자(styles.css .menu[data-more]). 메뉴 안의 목록이 구르면 그 목록의 끝을 흐려요(styles.css roll-fade).
  const markMore = () => { const el = ref.current; if (el) el.dataset.more = scrollMore(el); };
  // 한 겹만 굴러가게: 목록을 가장 작게 줄여도 넘치면 목록을 다 펴고 메뉴 하나로 굴려요(data-roll="all", styles.css).
  // 끝 그림자를 떼고 재요: 붙인 채 재면 그림자의 높이만으로 넘친 것이 되어, 내용이 짧아져도 굴림과 그림자가 남아요.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { scrollTop } = el;
    const { roll } = el.dataset;
    delete el.dataset.roll;
    delete el.dataset.more;
    if (el.scrollHeight > el.clientHeight + 1 && el.querySelector('.menu-scroll')) el.dataset.roll = 'all';
    el.scrollTop = scrollTop;
    // 굴러가는 곳이 메뉴 ↔ 목록으로 바뀌면 굴린 자리가 처음으로 돌아가요: 방금 고른 줄이 가려지지 않게 보이는 데까지만 굴려요
    if (roll !== el.dataset.roll && el.contains(document.activeElement)) document.activeElement.scrollIntoView({ block: 'nearest' });
    markMore();
  }, [style]);
  useLayoutEffect(() => { const el = ref.current; return () => leave(el, 'menu'); }, []);
  useEffect(() => listenForMenuDismissal(ref.current, anchor, onClose), [anchor, onClose]);
  // 메뉴를 연 채 다른 창이 새로 열리면(알림을 눌러 뜬 내 차례 창처럼 화면 밖에서 온 것) 메뉴가 그 창 위에 남지 않게 닫아요(MA2-52)
  useEffect(() => {
    let n = openDialogs.n;
    const fn = () => { if (openDialogs.n > n) closeRef.current?.(); n = openDialogs.n; };
    openDialogs.subs.add(fn);
    return () => openDialogs.subs.delete(fn);
  }, []);
  // 메뉴는 body 바로 아래에 그립니다. 흐림 효과가 있는 머리글 안에 그리면 자리가 어긋나 화면 밖으로 나갑니다.
  // keyNav(기본 켜짐): 열리면 첫 항목에 포커스를 두고(안에 이미 포커스가 있으면 그대로), 항목에서 ↑↓·Home·End 로 옮기며 Tab 은 메뉴 안에서만 돕니다.
  // 닫히면 포커스를 연 단추로 돌려 줍니다.
  // 첫 렌더는 자리를 재려고 숨겨 두므로(visibility: hidden) 그때는 포커스를 줄 수 없습니다. 자리가 정해진 뒤에 줍니다.
  // 마우스로 연 메뉴는 포커스를 옮기지 않고(연 단추에 그대로), 키보드로 열었을 때만 첫 항목으로 옮깁니다.
  const placed = style.visibility !== 'hidden';
  const keyMode = () => document.documentElement.dataset.input === 'key';
  const firstItem = () => ref.current?.querySelector(MENU_ITEMS);
  // 검색칸(.menu-search)이 있는 메뉴는 마우스로 열어도 검색칸에 포커스를 둡니다(바로 칠 수 있게). 칸의 autoFocus 는 숨겨 둔 첫 렌더에 불려 듣지 않습니다.
  useEffect(() => {
    if (!keyNav || !placed || ref.current?.contains(document.activeElement)) return;
    const search = ref.current?.querySelector('.menu-search input');
    // focusChecked: 고르기 칸(Select)의 목록은 지금 고른 항목에서 시작합니다(긴 목록이면 그 항목이 보이게 굴림).
    // 고른 것이 없으면 data-start 를 단 항목에서(시각 목록의 오전 9:00). stay: 글을 써넣는 칸에서 연 목록이라 그 항목이 보이게 굴리기만 하고 포커스는 칸에 둡니다.
    const picked = focusChecked ? ref.current?.querySelector('.menu-item[aria-checked="true"]') : null;
    const checked = picked || (focusChecked ? ref.current?.querySelector('.menu-item[data-start]') : null);
    if (checked) checked.scrollIntoView({ block: picked ? 'nearest' : 'start' });
    if (stay) return undefined;
    const target = search || checked || ((focusOnOpen || keyMode()) ? firstItem() : null);
    if (!target) return undefined;
    const opener = document.activeElement;
    let frame;
    const focusWhenVisible = (remaining) => {
      if (!target.isConnected || document.activeElement !== opener) return;
      if (getComputedStyle(target).visibility === 'visible') target.focus({ preventScroll: true });
      else if (remaining > 0) frame = requestAnimationFrame(() => focusWhenVisible(remaining - 1));
    };
    focusWhenVisible(8);
    return () => cancelAnimationFrame(frame);
  }, [keyNav, placed, focusOnOpen, focusChecked, stay]);
  useEffect(() => {
    if (!keyNav) return undefined;
    // 포커스가 메뉴 밖(연 단추)에 있을 때 ↑↓ 를 누르면 메뉴 안으로 들어갑니다(마우스로 연 뒤 키보드로 고르는 경우).
    const onKey = (e) => {
      if (!['ArrowDown', 'ArrowUp'].includes(e.key) || !ref.current || ref.current.contains(document.activeElement)) return;
      const t = document.activeElement;
      if (t && t !== document.body && !anchor?.contains?.(t)) return; // 다른 입력칸에서 치는 중이면 건드리지 않습니다
      const items = [...ref.current.querySelectorAll(MENU_ITEMS)];
      if (!items.length) return;
      e.preventDefault();
      const start = e.key === 'ArrowDown' ? ref.current.querySelector('.menu-item[data-start]') : null;
      (start || items[e.key === 'ArrowDown' ? 0 : items.length - 1]).focus({ preventScroll: true });
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [keyNav]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const menu = ref.current;
    return () => {
      // 메뉴 항목이 대화상자를 열면, 그 대화상자가 닫힐 때 메뉴를 연 단추로 포커스를 돌려줍니다(lib/focusReturn.js).
      rememberMenuAnchor(anchorRef.current);
      // 키보드로 쓰던 중이거나 esc 로 닫았으면 닫힐 때 포커스를 연 단추로 돌려 줍니다. 마우스로 닫으면 돌려주지 않습니다(단추에 포커스가 남아 떠 있는 창이 생기지 않게).
      // 포커스가 메뉴 안이나 body 에 있을 때만 돌려줍니다. 항목이 연 대화상자·입력칸이 이미 포커스를 가져갔으면 그대로 둡니다.
      // layout 단계에서 정리해, 같은 렌더에서 뜨는 대화상자의 포커스(useFocusTrap, layout 단계)보다 먼저 돌립니다.
      if ((escClosed.current || (keyNav && keyMode())) && returnsMenuFocus(document.activeElement, document.body, menu)) anchorRef.current?.focus?.({ preventScroll: true });
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const onKeyDown = keyNav ? (e) => {
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return; // 한글을 조합하는 중에는 건드리지 않습니다
    const tab = e.key === 'Tab';
    const search = ref.current.querySelector('.menu-search input');
    // 검색칸에서 ↓↑: 첫·끝 항목으로
    if (search && e.target === search && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      const items = [...ref.current.querySelectorAll(MENU_ITEMS)];
      if (!items.length) return;
      e.preventDefault();
      items[e.key === 'ArrowDown' ? 0 : items.length - 1].focus();
      return;
    }
    const onItem = !!e.target.closest?.('.menu-item, .emoji-btn');
    // 항목에서 글자 하나: 그 글자(한글은 초성도)로 시작하는 다음 항목으로(lib/menuNav.js)
    if (e.target.closest?.('.menu-item') && !e.altKey && !e.ctrlKey && !e.metaKey) { // 이모지 줄에서는 글자 이동을 하지 않음
      const items = [...ref.current.querySelectorAll('.menu-item:not(:disabled)')];
      const i = typeaheadIndex(items.map((el) => el.querySelector('.mi-label')?.textContent || ''), items.indexOf(document.activeElement), e.key);
      if (i >= 0) { e.preventDefault(); items[i].focus(); return; }
    }
    const grid = !!e.target.closest?.('.emoji-btn'); // 이모지 줄에서는 ←→ 로도 옮깁니다
    if (!tab && !['ArrowDown', 'ArrowUp', 'Home', 'End', ...(grid ? ['ArrowLeft', 'ArrowRight'] : [])].includes(e.key)) return;
    if (!tab && !onItem) return; // 입력칸·막대에서는 방향키를 그대로 둡니다
    const items = [...ref.current.querySelectorAll(tab ? MENU_TAB_STOPS : MENU_ITEMS)];
    e.preventDefault();
    // 검색칸이 있는 메뉴의 첫 항목에서 ↑: 검색칸으로 돌아갑니다
    if (search && e.key === 'ArrowUp' && items.indexOf(document.activeElement) === 0) { search.focus(); return; }
    const key = tab ? (e.shiftKey ? 'ArrowUp' : 'ArrowDown') : e.key === 'ArrowLeft' ? 'ArrowUp' : e.key === 'ArrowRight' ? 'ArrowDown' : e.key;
    items[nextMenuIndex(items.length, items.indexOf(document.activeElement), key)]?.focus();
  } : undefined;
  return createPortal(
    <div className={`menu${className ? ` ${className}` : ''}`} ref={ref} style={{ ...style, minWidth: width }} role="menu" aria-label={label} data-sub={sub || undefined} onKeyDown={onKeyDown} onScroll={markMore}>
      {children}
    </div>,
    document.body,
  );
}

// muted: 고를 수는 있지만 지금 쓸 수 없는 항목(예: 연결이 끊긴 에이전트)을 흐리게 보입니다. 까닭은 hint 로 붙입니다.
// toggle: 켜고 끄는 줄. 꺼져 있어도 그것을 알 수 있게 체크 대신 오른쪽에 작은 스위치를 보여요(DM-109).
export function MenuItem({ icon, children, checked, radio = false, toggle = false, danger, hint, muted = false, ...rest }) {
  // 메뉴를 연 뒤에 켠 체크만 톡 튀며 나타나요(열 때 이미 켜진 체크는 그대로, interact.css 의 .mi-check.pop).
  const firstChecked = useRef(checked);
  return (
    // checked 를 넘긴 항목은 고르는 항목(radio: 여럿 가운데 하나)이라 고른 상태를 화면 읽기 프로그램에도 알립니다(체크 표시만으로는 읽히지 않음).
    <button className={`menu-item${danger ? ' danger' : ''}${muted ? ' muted' : ''}`} role={checked === undefined ? 'menuitem' : radio ? 'menuitemradio' : 'menuitemcheckbox'} aria-checked={checked === undefined ? undefined : !!checked} {...rest}>
      {icon && <span className="mi-icon">{icon}</span>}
      <span className="mi-label">{children}</span>
      {hint && <span className="mi-hint">{hint}</span>}
      {toggle ? <span className={`toggle mini${checked ? ' on' : ''}`} aria-hidden="true"><i /></span> : checked && <Icon.Check size={14} className={`mi-check${firstChecked.current ? '' : ' pop'}`} />}
    </button>
  );
}

// 말풍선 이어 보기(디자인 시안의 warm): 떠 있는 말풍선 수와 마지막으로 닫힌 때. 하나를 본 뒤 옆 단추로 옮기면 기다림·움직임 없이 바로 떠요.
const tipsOpen = { count: 0, closedAt: -Infinity };
// 마지막으로 Tab·화살표를 누른 때. 포커스가 키보드로 옮겨 온 것인지 가리는 데 씁니다(lib/tip.js 의 focusOpensTip).
let navKeyAt = -Infinity;
if (typeof window !== 'undefined') window.addEventListener('keydown', (e) => { if (NAV_KEYS.has(e.key)) navKeyAt = performance.now(); }, true);
const keyboardFocus = (el) => {
  let visible = false;
  try { visible = !!el?.matches?.(':focus-visible'); } catch {}
  return focusOpensTip({ focusVisible: visible, sinceNavKey: performance.now() - navKeyAt });
};

// 도움말 말풍선: 감싼 것(글자·도움말 아이콘·스위치 등)에 마우스를 올리거나 키보드로 포커스를 옮기면 짧은 지연 뒤 앱 모양의 작은 말풍선이 뜹니다.
// 창이 열리며 준 포커스나 닫힌 뒤 돌려준 포커스처럼 프로그램이 준 포커스로는 열지 않습니다.
// 마우스가 나가거나, 포커스가 밖으로 나가거나, Esc 를 누르면 닫힙니다(Esc 는 말풍선만 닫고 아래 창은 닫지 않음).
// children 은 함수로 받아 설명 글의 id 를 넘깁니다. 안의 단추에 aria-describedby 로 걸면 읽기 프로그램이 같은 글을 읽습니다.
// 창 가장자리에서 잘리지 않게 자리를 맞춥니다(lib/tip.js).
// kbd: 말풍선 끝에 흐리게 붙일 단축키(예: ⌘J).
// 감싼 단추를 누르면(마우스·Enter·Space) 말풍선을 닫고, 마우스가 나갔다 오거나 포커스가 나갔다 올 때까지 다시 띄우지 않습니다
// (눌러서 연 메뉴·창을 말풍선이 가리지 않게).
// pin: 누르는 일이 "말풍선 보기"뿐인 단추(도움말 ?)용. 누르면 바로 떠서 마우스가 나가도 남고, 다시 누르거나 밖을 누르거나 Esc 면 닫힙니다.
export function Tip({ text, className = '', delay = 200, kbd = '', side = 'bottom', pin = false, children }) {
  const id = useId();
  const box = useRef(null);
  const bubble = useRef(null);
  const timer = useRef(0);
  const quiet = useRef(false);
  const pinned = useRef(false);
  const [open, setOpen] = useState(false);
  const [warm, setWarm] = useState(false);
  const [style, setStyle] = useState({ visibility: 'hidden' });
  // 뜰 차례에 그 자리가 열린 창 뒤에 가려져 있으면 띄우지 않습니다(마우스를 올려 둔 채 단축키·알림으로 창이 열린 때 말풍선이 창 위에 뜨던 문제).
  // 다른 말풍선이 떠 있거나 방금 닫혔으면(옆 단추로 옮겨 감) 기다리지 않고 움직임 없이 바로 띄웁니다.
  const show = () => {
    if (quiet.current) return;
    clearTimeout(timer.current);
    const now = tipWarm(tipsOpen.closedAt, performance.now(), tipsOpen.count);
    setWarm(now);
    timer.current = setTimeout(() => { if (!behindDialog(box.current)) setOpen(true); }, now ? 0 : delay);
  };
  const hide = () => { pinned.current = false; clearTimeout(timer.current); setOpen(false); setStyle({ visibility: 'hidden' }); };
  const press = () => { // 마우스로 올려 떠 있던 것도 한 번 누르면 그대로 남겨요
    if (pinned.current) { quiet.current = true; hide(); return; }
    clearTimeout(timer.current); quiet.current = false; pinned.current = true; setOpen(true);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!open) return undefined;
    tipsOpen.count += 1;
    return () => { tipsOpen.count -= 1; tipsOpen.closedAt = performance.now(); };
  }, [open]);
  // 떠 있는 동안 창이 열려 그 자리를 덮으면 닫습니다.
  useEffect(() => {
    if (!open) return undefined;
    const check = () => { if (behindDialog(box.current)) hide(); };
    openDialogs.subs.add(check);
    return () => { openDialogs.subs.delete(check); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEscape(hide, open, 2);
  // 눌러 둔 말풍선은 밖을 누르면 닫습니다.
  useEffect(() => {
    if (!open || !pin) return undefined;
    const outside = (e) => { if (pinned.current && !box.current?.contains(e.target)) hide(); };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [open, pin]); // eslint-disable-line react-hooks/exhaustive-deps
  // 열린 동안 창·모달·설정 본문을 스크롤하면 닫습니다(말풍선이 제자리에 남지 않게).
  useEffect(() => {
    if (!open) return undefined;
    window.addEventListener('scroll', hide, true);
    return () => window.removeEventListener('scroll', hide, true);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    if (!open || !box.current || !bubble.current) return;
    const r = box.current.getBoundingClientRect();
    const b = bubble.current.getBoundingClientRect();
    const { left, top } = tipPlace(r, { width: b.width, height: b.height }, { width: window.innerWidth, height: window.innerHeight }, 6, 8, side);
    setStyle({ left, top });
  }, [open]);
  return (
    <span ref={box} className={`tip-wrap ${className}`.trim()} onMouseEnter={show} onMouseLeave={() => { quiet.current = false; if (!pinned.current) hide(); }} onFocus={(e) => { if (keyboardFocus(e.target)) show(); }}
      onBlur={(e) => { if (!box.current?.contains(e.relatedTarget)) { quiet.current = false; hide(); } }}
      {...(pin ? { onClick: press } : { onMouseDown: () => { quiet.current = true; hide(); }, onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { quiet.current = true; hide(); } } })}>
      {children(id)}
      <span id={id} hidden>{text}</span>
      {open && <TipBubble bubble={bubble} style={style} text={text} kbd={kbd} warm={warm} />}
    </span>
  );
}

/** 사라질 때 지금 모습을 kind 의 움직임으로 흐려 없앱니다(lib/motion.js). ref 는 화면 위에 떠 있는 요소. */
export function useLeave(ref, kind) {
  useLayoutEffect(() => { const el = ref.current; if (kind === 'side') enterSide(el); return () => leave(el, kind); }, [ref, kind]);
}
/** useLeave 를 붙인 div(알림처럼 조건부로 그리는 떠 있는 것에 씁니다). as: 다른 요소로 그릴 때('button' 등). boxRef: 바깥에서 그 div 를 쓸 때(겹쳐 뜬 칸의 쓰던 내용 지켜보기 등). */
export function Leave({ kind, boxRef, as: Tag = 'div', ...rest }) {
  const own = useRef(null);
  const ref = boxRef || own;
  useLeave(ref, kind);
  return <Tag ref={ref} {...rest} />;
}

// 말풍선 본체: 사라질 때 지금 모습이 잠깐 흐려지며 사라집니다(lib/motion.js).
// warm: 이어 보는 말풍선은 나타나는 움직임 없이 바로(interact.css 의 .tip.warm). 단축키는 키마다 작은 글쇠(Kbd)로 그립니다.
function TipBubble({ bubble, style, text, kbd, warm = false }) {
  useLayoutEffect(() => { const el = bubble.current; return () => leave(el, 'tip'); }, [bubble]);
  return createPortal(<div ref={bubble} className={`tip${warm ? ' warm' : ''}`} role="tooltip" aria-hidden="true" style={style}>{sentenceLines(text)}{kbd && <Kbd keys={kbd} className="tip-kbd" />}</div>, document.body);
}

// 창의 확정 단추에 붙여요: ⌘↵ 는 단추 안에 그리지 않고 말풍선으로만 알려요(창마다 두 칸·한 칸·없음으로 달랐어요). 입력칸 위 카드(승인·질문)의 단추는 ⌘↵ 한 칸을 그려요.
export const SUBMIT_KEY = { title: '⌘↵', 'aria-keyshortcuts': 'Meta+Enter' };

// 단축키 표기: 키마다 작은 글쇠(디자인 시안의 .kbd). 화면 읽기에는 감싼 단추의 이름·aria-keyshortcuts 로 알리고 이 표기는 숨깁니다.
export function Kbd({ keys, className = '' }) {
  return <span className={`kbds${className ? ` ${className}` : ''}`} aria-hidden="true">{splitKeys(keys).map((k, i) => <kbd key={i} className="kbd">{k}</kbd>)}</span>;
}

// 도움말 아이콘(?): Tip 안에 두는 작은 단추. 마우스를 올리거나 포커스하거나 누르면 감싼 Tip 의 말풍선이 뜨고, 같은 글을 설명(aria-describedby)으로 읽습니다.
export function HelpIcon({ label, describedBy }) {
  const { t } = useT();
  return <button type="button" className="help-icon" aria-label={t('ui.helpFor', { label })} aria-describedby={describedBy}><Icon.Question size={14} /></button>;
}

// 제목 옆 도움말: 늘 보이는 설명 글 대신 제목 옆 ? 아이콘에 말풍선으로 둡니다(Field 의 help, 설정 줄의 제목 등). label: 무엇의 도움말인지(읽기 프로그램용)
export function HelpTip({ text, label, className = '' }) {
  return <Tip pin text={text} className={`help-tip ${className}`.trim()}>{(id) => <HelpIcon label={label} describedBy={id} />}</Tip>;
}

// describedBy: 설명을 따로 보이지 않는 자리(제목 줄 옆 등)에서 읽기 프로그램용 설명으로 줍니다(Tip 의 설명 글 id).
export function Toggle({ checked, onChange, label, disabled, describedBy }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} aria-describedby={describedBy} disabled={disabled} className={`toggle${checked ? ' on' : ''}`} onClick={() => onChange(!checked)}>
      <i />
    </button>
  );
}

/**
 * 라디오 묶음(role="radiogroup")의 키 처리. 묶음 요소의 onKeyDown 에 겁니다.
 * ←↑ 와 →↓ 는 이전·다음 칸을 고르면서 포커스를 옮기고(끝에서는 반대쪽 끝으로), Home·End 는 처음·끝 칸. 꺼진 칸은 건너뜁니다(lib/menuNav.js).
 * 고르기는 그 칸을 누른 것과 같습니다(칸의 onClick).
 */
// select: 방향키로 옮긴 칸을 바로 고를지(기본 고름). 고르는 즉시 저장되는 묶음(서비스 봇 권한 방식 등)은 radioFocusKeys 를 써서
// 방향키는 포커스만 옮기고 Space·Enter 로 골라요.
export function radioKeys(e, { select = true } = {}) {
  if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || e.nativeEvent?.isComposing) return;
  const radios = [...e.currentTarget.querySelectorAll('[role="radio"]')];
  const now = radios.indexOf(e.target.closest?.('[role="radio"]'));
  if (now < 0) return;
  const next = nextRadioIndex(radios.map((r) => r.disabled || r.getAttribute('aria-disabled') === 'true'), now, e.key);
  if (next < 0) return;
  e.preventDefault();
  if (next === now) return;
  radios[next].focus();
  if (select) radios[next].click();
}
/** 방향키·Home·End 는 포커스만 옮기는 radioKeys(고르면 바로 저장되는 라디오 묶음) */
export const radioFocusKeys = (e) => radioKeys(e, { select: false });
/** 라디오 묶음의 칸마다 줄 tabIndex 를 돌려주는 함수. Tab 은 고른 칸 하나에만 섭니다(고른 칸이 없으면 처음 켜진 칸). */
export function radioTabs(checked, disabled = []) {
  const stop = radioTabStop(checked, disabled);
  return (i) => (i === stop ? 0 : -1);
}

// 몇 가지 가운데 하나를 고르는 묶음. options: [{value, label, desc?, disabled?, extra?}]
// Field 가 연결할 입력칸(htmlFor)이 없을 때 레이블의 id 를 안쪽 라디오 묶음(Seg)에 알려 그룹 이름으로 읽히게 합니다.
const FieldLabelId = createContext(undefined);

// cols: 줄마다 칸 수. 주면 칸을 줄 단위로 채웁니다(점검: 예약 전송의 네 칸이 한 줄에 몰려 '내일 오...'처럼 잘렸음).
// 두 줄이 넘으면 알약(.seg) 대신 네모 칸(.seg-cards, 새 채널의 진행 방식과 같은 카드 격자)으로 그려요: 한 줄용 둥근 바깥 선을 고른 칸의 모서리가 넘어갔어요.
// scratch: 보기만 바꾸는 묶음(초대 방식처럼 고른 값이 "쓴 내용"이 아닌 곳). 창을 닫을 때 묻지 않습니다(lib/modal.js 의 scratchField).
// pill: 한 줄짜리 짧은 묶음을 알약 모양으로(유리 개편, ui/glass.css 의 .seg.pill). 설명(desc)이 있는 칸·여러 줄(cols)에는 쓰지 않아요.
export function Seg({ value, onChange, options, cols, scratch = false, pill = false, 'aria-label': ariaLabel, 'aria-labelledby': labelledBy }) {
  const fieldLabel = useContext(FieldLabelId);
  const named = ariaLabel ? { 'aria-label': ariaLabel } : { 'aria-labelledby': labelledBy || fieldLabel };
  const tabAt = radioTabs(options.map((o) => value === o.value), options.map((o) => !!o.disabled));
  // 고른 칸의 받침(카드 색 + 옅은 그림자)은 칸마다 그리지 않고 표시 하나가 미끄러져 옮겨 가요(lib/slideThumb.js, interact.css 의 .slide-thumb.seat).
  const box = useRef(null);
  const cards = !!cols && options.length > cols;
  useSlideThumb(box, { item: '.seg-item.on', variant: cards ? 'ring' : 'seat' });
  return (
    <div ref={box} className={`seg${cards ? '-cards slide-group slide-ring' : `${pill ? ' pill' : ''}${cols ? ' cols' : ''}`}`} style={cols ? { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridAutoFlow: 'row' } : undefined} data-scratch={scratch || undefined} role="radiogroup" {...named} onKeyDown={radioKeys}>
      {options.map((o, i) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} disabled={o.disabled} tabIndex={tabAt(i)} className={`seg-item${value === o.value ? ' on' : ''}${o.desc ? ' tall' : ''}`} onClick={() => onChange(o.value)}>
          <span className="seg-top"><span className="seg-label" title={o.title || (typeof o.label === 'string' ? o.label : undefined)}>{o.label}</span>{o.extra}</span>
          {o.desc && <span className="seg-desc">{o.desc}</span>}
        </button>
      ))}
    </div>
  );
}

/**
 * 하나를 고르는 드롭다운(앱 공통). 브라우저 기본 <select> 대신 앱 메뉴와 같은 모양의 목록을 띄웁니다.
 * options: [{ value, label, hint?, disabled?, group?, icon?, muted? }] — group 이 바뀌는 곳에 작은 제목을 붙입니다.
 *   icon(선택): 항목 앞 아이콘(고른 값이면 단추에도). muted(선택): 지금 쓸 수 없는 항목을 흐리게(까닭은 hint 로).
 * variant: 'field'(입력칸과 같은 테두리 칸, 창·설정 안) · 'quiet'(테두리 없는 칩, 목록 위 필터처럼 바탕에 스며드는 곳)
 * size: 'md'(입력칸 높이 36) · 'sm'(28)
 * id 를 주면 Field 의 htmlFor 가 이 단추를 가리킵니다(레이블을 누르면 목록이 열림).
 */
// scratch: 보기만 거르는 고르기 칸(버전·정렬 같은 거르기). 바꿔도 창을 닫을 때 묻지 않습니다(lib/modal.js 의 scratchField).
// trigger: 기본 단추 대신 그릴 단추(좁은 자리의 아이콘 단추 등). ({ open, expanded, toggle }) → 요소. 메뉴는 같은 모양 그대로입니다.
// footer: 선택지 아래 구분선 뒤에 붙일 메뉴 항목. (close) → 요소(누른 뒤 메뉴를 닫을 때 close()).
export function Select({ value, onChange, options, id, variant = 'field', size = 'md', disabled = false, placeholder, className = '', menuWidth, icon, scratch = false, 'aria-label': ariaLabel, 'aria-labelledby': labelledBy, title, trigger = null, footer = null }) {
  const { t } = useT();
  const [anchor, setAnchor] = useState(null);
  const fieldLabel = useContext(FieldLabelId);
  const current = options.find((o) => o.value === value);
  const open = (el) => { if (!disabled) setAnchor(el); };
  const pick = (o) => {
    setAnchor(null);
    if (o.value !== value) onChange?.(o.value);
  };
  const named = ariaLabel ? { 'aria-label': ariaLabel } : labelledBy || (!id && fieldLabel) ? { 'aria-labelledby': labelledBy || fieldLabel } : {};
  let lastGroup;
  return (
    <>
      {trigger ? trigger({ expanded: !!anchor, toggle: (el) => (anchor ? setAnchor(null) : open(el)) }) : <button type="button" id={id} className={`select ${variant === 'quiet' ? 'quiet' : 'boxed'} ${size}${anchor ? ' open' : ''}${current ? '' : ' empty'} ${className}`.trim()} disabled={disabled}
        aria-haspopup="listbox" aria-expanded={!!anchor} title={title} {...named}
        // 고른 값: 창이 "쓰던 내용"을 볼 때 비교합니다(lib/modal.js 의 fieldWatch).
        data-value={value === undefined || value === null ? '' : String(value)} data-scratch={scratch || undefined}
        onClick={(e) => (anchor ? setAnchor(null) : open(e.currentTarget))}
        onKeyDown={(e) => {
          // 닫혀 있을 때 ↑↓ 로도 엽니다(기본 select 와 같게).
          if (!anchor && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); open(e.currentTarget); }
        }}>
        {(icon || current?.icon) && <span className="select-icon" aria-hidden="true">{icon || current.icon}</span>}
        <span className="select-text">{current ? current.label : placeholder ?? t('ui.select')}</span>
        <Icon.Down size={12} className="select-caret" />
      </button>}
      {anchor && (
        <Menu anchor={anchor} onClose={() => setAnchor(null)} width={menuWidth || Math.max(anchor.offsetWidth, 160)} focusOnOpen focusChecked label={ariaLabel || title}>
          {options.map((o) => {
            const head = o.group && o.group !== lastGroup ? <div key={`g-${o.group}`} className="menu-label">{o.group}</div> : null;
            lastGroup = o.group;
            return (
              <React.Fragment key={String(o.value)}>
                {head}
                <MenuItem checked={o.value === value} disabled={o.disabled} hint={o.hint} icon={o.icon} muted={o.muted} onClick={() => pick(o)}>{o.label}</MenuItem>
              </React.Fragment>
            );
          })}
          {footer && <><div className="menu-sep" role="separator" />{footer(() => setAnchor(null))}</>}
        </Menu>
      )}
    </>
  );
}

// 레이블이 가리킬 입력칸(htmlFor)이 없는 묶음(라디오 묶음·칩 입력 등)은 role="group" 과 aria-labelledby 로 이름을 줍니다.
// aside: 제목 줄 오른쪽 끝에 붙일 것(예: 진행 단계 제목 옆의 작업 흐름 스위치)
// help: 제목 옆 도움말(? 아이콘 말풍선). 늘 보이는 설명 글은 hint 가 아니라 여기에 둡니다. hint 는 입력 검사·상태처럼 그때그때 바뀌는 글에만 씁니다.
export function Field({ label, hint, help, htmlFor, children, optional, aside }) {
  const { t } = useT();
  const labelId = useId();
  const group = !!label && !htmlFor;
  const title = label && <label id={group ? labelId : undefined} htmlFor={htmlFor}>{label}{optional && <span className="optional">{t('ui.optional')}</span>}</label>;
  const head = help && label ? <span className="field-title">{title}<HelpTip text={help} label={label} /></span> : title;
  return (
    <FieldLabelId.Provider value={group ? labelId : undefined}>
      <div className="field" {...(group ? { role: 'group', 'aria-labelledby': labelId } : {})}>
        {aside || (help && label) ? <div className="field-head">{head}{aside}</div> : head}
        {children}
        {hint && <span className="hint">{typeof hint === 'string' ? sentenceLines(hint) : hint}</span>}
      </div>
    </FieldLabelId.Provider>
  );
}

// 내용에 맞춰 높이가 늘어나는 입력 칸
// list: 메시지·AI 요청 입력칸의 목록 자동 서식(lib/useListInput.js). 켠 곳은 보낼 때 toWire(lib/listInput.js)로 "• " 를 "- " 로 바꿉니다.
export const AutoTextarea = React.forwardRef(function AutoTextarea({ min = 24, max = 220, style, list = false, ...rest }, ref) {
  const listRef = useListInput(list);
  const setRef = React.useCallback((el) => {
    listRef(el);
    if (typeof ref === 'function') ref(el);
    else if (ref) ref.current = el;
  }, [listRef, ref]);
  return <textarea ref={setRef} rows={1} {...rest} style={{ fieldSizing: 'content', minHeight: min, maxHeight: max, ...style }} />;
});

// 아이콘 단추: 브라우저 기본 title 대신 앱 모양 말풍선(Tip, 0.2초)으로 이름을 보입니다. 마우스를 올리거나 키보드로 포커스하면 뜹니다.
// title 을 주면(긴 설명) 그 글을 말풍선에 보이고 읽기 프로그램용 설명(aria-describedby)으로도 겁니다. 이름(aria-label)은 늘 label 입니다.
// shortcut 을 주면 말풍선 끝에 단축키를 흐리게 붙입니다.
// 처리 중 표시(lib/busy.js): busy(밖에서 아는 처리 중)와 처리 함수가 돌려준 Promise 를 합칩니다. 한 번 켜지면 최소 시간(BUSY_MIN_MS) 동안 보이고,
// 보이는 동안에는 눌러도 처리 함수를 부르지 않습니다(중복 실행 방지). → [보일지, 단추의 onClick]
export function useBusyClick(busy, onClick) {
  const [own, setOwn] = useState(false);
  const [held, setHeld] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const state = useRef(null);
  if (!state.current) state.current = busyState({ onChange: (v) => { if (alive.current) setOwn(v); } });
  const since = useRef(0);
  useEffect(() => {
    if (busy) { since.current = Date.now(); setHeld(true); return undefined; }
    const left = busyLeft(since.current, Date.now());
    if (!left) { setHeld(false); return undefined; }
    const t = setTimeout(() => setHeld(false), left);
    return () => clearTimeout(t);
  }, [busy]);
  const shown = !!busy || held || own;
  const click = (e) => {
    if (shown) { e?.preventDefault?.(); return; }
    state.current.click(onClick, e);
  };
  return [shown, click];
}

// 아이콘 단추. busy 이거나 onClick 이 Promise 를 돌려주면 처리 중: 아이콘 자리에 앱의 하나뿐인 스피너(loading.css 의 .spin.md)가 돌아요.
// 아이콘 자체를 돌리지 않아요(새로고침 아이콘도 같아요).
// 처리 중에는 말풍선이 busyLabel(예: '새로 읽는 중')로 바뀌고 aria-busy·aria-disabled 가 붙으며, 다시 눌러도 처리 함수를 부르지 않습니다.
// ref 는 React 19 에서 보통 속성으로 넘어와 rest 와 함께 단추에 붙습니다(메뉴의 기준 단추로 쓸 때: <IconButton ref={plus}>).
// spinIcon: 처리 중에 원 스피너 대신 아이콘(children) 자체를 돌려요(새로고침 단추 전용, loading.css .icon-spin)
// memo(lib/sameProps.js): 부모가 다시 그려도 이름·아이콘 모양·처리 함수(정체)가 같으면 다시 그리지 않아요.
// tipClass: 말풍선 감싸개(.tip-wrap)에 붙일 class. CSS 가 감싸개를 고를 때 '.tip-wrap:has(> 단추)' 대신 써요(:has 뒤의 .tip-wrap 은 글 목록이 바뀔 때마다 모든 말풍선 감싸개를 다시 계산시킴, shell.css 옆 칸 닫기).
export const IconButton = memo(function IconButton({ label, children, active, title, shortcut = '', busy = false, busyLabel, onClick, className = '', tipClass = '', spinIcon = false, ...rest }) {
  const { t } = useT();
  const [shown, click] = useBusyClick(busy, onClick);
  const tip = shown ? busyLabel ?? t('ui.busy') : title || label;
  return (
    <Tip text={tip} kbd={shown ? '' : shortcut} className={`icon-tip${tipClass ? ` ${tipClass}` : ''}`}>
      {(id) => (
        <button type="button" className={`icon-btn${className ? ` ${className}` : ''}${active ? ' on' : ''}${shown ? ' busy' : ''}`} aria-label={label}
          {...rest} aria-describedby={[rest['aria-describedby'], tip !== label ? id : ''].filter(Boolean).join(' ') || undefined} aria-busy={shown || undefined} aria-disabled={shown || rest['aria-disabled'] || undefined} onClick={onClick ? click : undefined}>
          {shown ? (spinIcon ? <i className="spin icon-spin" aria-hidden="true">{children}</i> : <i className="spin md" aria-hidden="true" />) : children}
        </button>
      )}
    </Tip>
  );
}, sameProps);

// 글 단추(className 기본 'btn'). busy 이거나 onClick 이 Promise 를 돌려주면 처리 중: 글 앞 아이콘 자리에 작은 스피너(.spin.sm), busyText 가 있으면 글도 바꿈.
// 처리 중에는 aria-busy·aria-disabled 가 붙고 다시 눌러도 처리 함수를 부르지 않습니다(최소 표시 시간은 IconButton 과 같음).
// doneText(선택): 처리 함수가 돌려준 Promise 가 성공으로 끝나면(false 가 아니면) 같은 단추 안에서 체크 + doneText 로 1.5초 바뀌었다 돌아와요
// (디자인 시안의 '처리하는 중 → 결과'). 주지 않은 호출부는 예전 그대로예요.
export const BUSY_DONE_MS = 1500;
// why(선택): 꺼진 까닭. 꺼져 있는 동안 마우스를 올리면 새 채널 창과 같은 말풍선으로 나와요(처리 중에는 없음). 그동안 단축키 말풍선(title)은 겹치지 않게 빼요.
export function BusyButton({ busy = false, busyText = '', doneText = '', why = '', onClick, children, className = 'btn', type = 'button', ...rest }) {
  const [done, setDone] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const run = doneText && onClick ? (e) => {
    const r = onClick(e);
    if (!isThenable(r)) return r;
    return Promise.resolve(r).then((v) => { if (v !== false && alive.current) setDone(true); return v; });
  } : onClick;
  const [shown, click] = useBusyClick(busy, run);
  useEffect(() => {
    if (!done) return undefined;
    const t = setTimeout(() => setDone(false), BUSY_DONE_MS);
    return () => clearTimeout(t);
  }, [done]);
  const ok = done && !shown;
  const button = (id) => (
    <button type={type} className={`${className}${shown ? ' busy' : ''}${ok ? ' done' : ''}`} {...rest} title={id ? undefined : rest.title} aria-describedby={[rest['aria-describedby'], id].filter(Boolean).join(' ') || undefined} aria-busy={shown || undefined} aria-disabled={shown || ok || rest['aria-disabled'] || undefined} onClick={ok ? (e) => e.preventDefault() : click}>
      {shown && <i className="spin sm" aria-hidden="true" />}
      {ok && <Icon.Check size={14} className="btn-done" />}
      {shown && busyText ? busyText : ok ? doneText : children}
    </button>
  );
  return (
    <>
    {/* 끝남 표시(체크 + doneText)는 화면 읽기에도 알려요. 처리 중 이름만 바뀌는 단추는 읽히지 않아 따로 둡니다. */}
    {doneText && <span className="sr-only" role="status" aria-live="polite">{ok ? doneText : ''}</span>}
    {why && rest.disabled && !shown ? <Tip text={why}>{button}</Tip> : button()}
    </>
  );
}

// ---------- 다시 하기: 자리마다 모양이 하나예요(폰은 mobile/src/ui/parts.jsx 의 같은 이름, 겉모양은 함께 쓰는 ui/retry.css)
// 그림과 글자를 함께 쓰지 않아요. 좁은 곳에는 ↻ 그림만, 넓은 곳에는 글자만. 단추를 문장 안에 끼우지 않고, 화면 하나에 실패를 알리는 곳은 하나예요.
//   · 칸·창에 보일 것이 하나도 없음   LoadFail      가운데 한 줄 + 아래 글자 단추 [다시 시도]
//   · 다른 내용이 보이는 목록·설정·작은 창  FailRow   왼쪽 회색 글, 오른쪽 끝 ↻. 줄 전체가 한 단추
//   · 사진·파일                      PictureRetry  그림이 있을 자리 가운데 ↻
//   · 제목 옆 새로고침, 답 아래 다시 하기   RefreshButton  ↻ 그림만(이름은 말풍선)
//   · 하는 일이 따로 있음(다시 연결 등)·큰 단추  RetryButton  글자만
// 끊긴 동안에는 맨 위 띠(AppNotice)가 알리므로 LoadFail·FailRow 는 단추 없이 "연결되면 보여 드려요"가 되고, 다시 붙으면 스스로 다시 읽어요(lib/appNotice.js).
// 모두 응답 전에는 여러 번 눌러도 한 번만 부르고, 빨리 끝나도 BUSY_MIN_MS 만큼은 처리 중을 보여요.

// 처리 함수의 오류는 onError(없으면 console.error)로. 실패는 그 자리의 글이 알려요.
const useRetryClick = (busy, onClick, onError) => useBusyClick(busy, async (e) => {
  try { await onClick?.(e); } catch (err) { if (onError) onError(err); else console.error(err); }
});

// 글자만 있는 '다시 하기' 단추. 하는 일을 글자로 적어요(기본 '다시 시도').
// 처리 중에는 글자 자리에 도는 표시만 겹쳐 보여 단추 폭이 변하지 않아요. busyText(선택)는 화면 읽기에만 알려요.
// className 으로 기존 btn 크기·색(btn sm·btn·btn primary lg 등)을 골라요. describedBy: 실패 글의 id. off: 지금은 할 수 없음(끊긴 동안, 초점만 지켜요).
export function RetryButton({ children, onClick, onError, busy = false, busyText = '', className = 'btn sm', describedBy, off = false, type = 'button', ...rest }) {
  const { t } = useT();
  const [shown, click] = useRetryClick(busy, onClick, onError);
  return (
    <button type={type} className={`${className} retry-btn${shown ? ' busy' : ''}`} {...rest} aria-describedby={describedBy} aria-busy={shown || undefined} aria-disabled={shown || off || rest['aria-disabled'] || undefined} {...(off && { tabIndex: -1 })} onClick={off ? undefined : click}>
      <span className="retry-label">{children ?? t('common.retry')}</span>
      {shown && <i className="spin sm" aria-hidden="true" />}
      {shown && busyText ? <span className="sr-only">{busyText}</span> : null}
    </button>
  );
}

// ↻ 그림만 있는 단추(제목 옆 새로고침, 답 아래 다시 하기). 누르면 ↻ 가 돌아요. label: 이름이자 말풍선(기본 '새로고침').
export function RefreshButton({ label, busy = false, busyLabel, onClick, onError, size = 14, className = '', ...rest }) {
  const { t } = useT();
  const run = async (e) => { try { await onClick?.(e); } catch (err) { if (onError) onError(err); else console.error(err); } };
  return <IconButton label={label || t('misc.notice.refresh')} busy={busy} busyLabel={busyLabel} spinIcon className={`refresh-btn${className ? ` ${className}` : ''}`} onClick={run} {...rest}><Icon.Refresh size={size} /></IconButton>;
}

// 칸·창에 보일 것이 하나도 없을 때: 가운데 "불러오지 못했어요" + 아래 [다시 시도](App Store 처럼). 회색 상자·아이콘은 두지 않아요.
// local: 서버와 상관없는 자리(이 Mac 의 파일·작업). 끊겨 있어도 단추를 두고, 다시 붙었을 때 스스로 읽지 않아요(FailRow 도 같음).
// text: 무엇을 못 불러왔는지 자리만으로 모를 때만. why: 사용자가 할 수 있는 일이 있을 때만 한 줄(lib/failure.js failWhy). more: 옆에 둘 다른 단추.
// error: 던져진 오류. 다시 해도 같은 것(권한 없음·나감·지워짐, lib/failure.js settled)이면 까닭 한 줄만 두고 단추와 스스로 다시 읽기를 빼요(FailRow·MoreRow 도 같음).
// 끊긴 동안에도 단추는 그 자리에 비치지 않게 남아 있어요: 다시 붙을 때 자리가 튀지 않고, 글쇠로 가 있던 초점도 잃지 않아요.
export function LoadFail({ text, why = '', error = null, label, onRetry, more = null, local = false, className = '' }) {
  const { t } = useT();
  const id = useId();
  const over = settled(error);
  const down = useConnDown() && !local && !over;
  useFailSpot(onRetry, local || over);
  const say = useSayOnce();
  const cls = `load-fail${className ? ` ${className}` : ''}`;
  if (over) return <div className={cls} {...say}><p className="load-fail-text">{sentenceLines(failWhy(t, error) || text || t('common.loadFail'))}</p>{more ? <div className="load-fail-acts">{more}</div> : null}</div>;
  return (
    <div className={cls} {...say}>
      <p id={id} className="load-fail-text">{down ? t('common.loadWhenBack') : text || t('common.loadFail')}</p>
      {!down && why ? <p className="load-fail-why">{sentenceLines(why)}</p> : null}
      <div className={`load-fail-acts${down ? ' off' : ''}`}><RetryButton className="btn" describedBy={id} off={down} onClick={() => onRetry?.()}>{label}</RetryButton>{down ? null : more}</div>
    </div>
  );
}

// 다른 내용이 보이는 곳의 실패 한 줄: 왼쪽 회색 글, 오른쪽 끝 ↻(iOS 설정·메일처럼). 줄 전체가 한 단추라 ↻ 를 겨눌 필요가 없어요.
// later: 받아 둔 목록·내용이 그대로 보이는 채 새로 읽기만 실패한 곳. 스스로 두 번(40초쯤) 더 읽어 보고도 안 될 때만 나타나요(D-24). 아예 못 받은 묶음에는 쓰지 않아요.
// fit: 말풍선처럼 폭이 글에 맞는 곳(↻ 가 글 바로 뒤). label: 말풍선·화면 읽기에서 부르는 이름(기본 '다시 시도'). manual: 다시 읽으면 보던 곳이 옮겨 가는 일(가장 최근으로 등)이라 저절로는 하지 않고 누를 때만.
// 자리: later 줄은 늘 보이던 목록·내용의 아래에 둬요(나타나고 사라져도 읽던 줄이 움직이지 않음). 못 받은 묶음은 그 묶음이 있을 자리에.
// beside: 줄이 없어도 빠진 것이 없어 보이는 곳(내용 옆·다음 쪽). 끊긴 동안 later·beside·manual 은 숨어요(맨 위 띠 하나만 알림). 글쇠로 가 있던 초점이 이 단추에 있으면 떠날 때까지 글만 두고 ↻ 는 빼요.
// 그 밖(제목만 있고 그 묶음을 통째로 못 받음)은 비워 두면 없는 것으로 읽히므로 LoadFail 처럼 단추 없이 "연결되면 보여 드려요"가 돼요. error: LoadFail 과 같음.
// stay: 내가 한 일의 결과(바뀌었는지 확인하지 못했어요)처럼 까닭이 사라지면 안 되는 줄. 끊긴 동안에도 글을 그대로 두고 ↻ 만 빼요.
export function FailRow({ text, error = null, label, onRetry, onError, disabled = false, fit = false, local = false, later = false, beside = false, stay = false, manual = false, className = '' }) {
  const { t } = useT();
  const over = settled(error);
  const down = useConnDown() && !local && !over;
  const told = useFailSpot(onRetry, local || over || manual, later);
  const extra = later || beside || manual;
  const [hide, hold] = useHideDown(down && extra);
  const say = useSayOnce(told && !hide);
  const [shown, click] = useRetryClick(false, () => onRetry?.(), onError);
  const cls = `fail-row${fit ? ' fit' : ''}${className ? ` ${className}` : ''}`;
  if (!told || hide) return null; // later: 스스로 읽어 보는 동안은 말하지 않아요(보이던 것은 그대로 있음)
  if (over) return <span className="fail-row-box" {...say}><span className={cls}><span className="fail-row-text">{failWhy(t, error) || text || t('common.loadFail')}</span></span></span>;
  const name = label || t('common.retry');
  return (
    <span className="fail-row-box" {...say}>
      <button type="button" {...hold} className={`${cls}${shown ? ' busy' : ''}${down ? ' off' : ''}`} disabled={disabled} aria-busy={shown || undefined} aria-disabled={shown || down || undefined} {...(down && { tabIndex: -1 })} onClick={down ? undefined : click}>
        <span className="fail-row-text">{down && !extra && !stay ? t('common.loadWhenBack') : text || t('common.loadFail')}</span>
        {!down && <Tip text={name} className="fail-row-tip">{() => <span className="fail-row-icon">{shown ? <i className="spin icon-spin" aria-hidden="true"><Icon.Refresh size={14} /></i> : <Icon.Refresh size={14} />}<span className="sr-only">{name}</span></span>}</Tip>}
      </button>
    </span>
  );
}

// 쪽으로 받는 목록의 끝 줄: 받는 중이면 '불러오는 중', 실패하면 한 줄(누르면 그 쪽만 다시, 보이던 줄은 그대로). 폰 parts.jsx 도 같은 이름이에요.
// 다시 받는 동안에도 실패 줄은 제자리에 있고 ↻ 만 돌아요(onMore 는 그 쪽이 끝나면 풀리는 Promise). as: 목록이 ul 이면 'li'.
export function MoreRow({ loading = false, failed = false, error = null, text, onMore, as: Tag = 'div', className = '' }) {
  const [again, setAgain] = useState(false);
  const retry = async () => { setAgain(true); try { await onMore?.(); } finally { setAgain(false); } };
  if (failed || again) return <Tag className={`more-row fail${className ? ` ${className}` : ''}`}><FailRow beside text={text} error={error} onRetry={retry} /></Tag>;
  if (loading) return <Tag className={`more-row${className ? ` ${className}` : ''}`} role="status"><LoadingText /></Tag>;
  return null;
}

// 사진을 받지 못했을 때: 사진이 있을 자리(받기 전·뒤와 같은 칸) 가운데 ↻(카카오톡·iMessage 처럼). label: '{name} 다시 불러오기'.
// 끊긴 동안에는 빈 칸만 두고, 다시 붙으면 보이는 것부터 스스로 한 번 받아요(lib/appNotice.js useBackRead). local: 이 Mac 의 그림.
export function PictureRetry({ label, onClick, style, className = '', local = false }) {
  const el = useRef(null);
  const [shown, click] = useRetryClick(false, onClick);
  const down = useBackRead(el, true, onClick, local);
  return (
    <Tip text={down ? '' : label} className="picture-retry-tip">
      {() => (
        <button ref={el} type="button" className={`picture-retry${className ? ` ${className}` : ''}`} style={style} aria-label={label} aria-busy={shown || undefined} aria-disabled={shown || down || undefined} {...(down && { tabIndex: -1 })} onClick={down ? undefined : click}>
          {!down && <span className="picture-retry-disc" aria-hidden="true">{shown ? <i className="spin icon-spin"><Icon.Refresh size={18} /></i> : <Icon.Refresh size={18} />}</span>}
        </button>
      )}
    </Tip>
  );
}

// 실패 줄의 모양 하나(U-010). onRetry 는 목록·칸을 불러오지 못했을 때의 다시 받기에만 줘요(→ FailRow).
// 저장·보내기처럼 하던 일의 실패는 onRetry 없이 붉은 글만 두고, 다시 하는 단추는 그 일을 글자로 따로 둬요. className: 자리에 맞춘 여백용. beside·stay: FailRow 와 같음.
export function ErrorLine({ text, onRetry, retryLabel, beside = false, stay = false, className = '' }) {
  if (onRetry) return <div className={`error-line${className ? ` ${className}` : ''}`}><FailRow beside={beside} stay={stay} text={sentenceLines(text)} label={retryLabel} onRetry={onRetry} /></div>;
  return <div className={`error-text error-line${className ? ` ${className}` : ''}`} role="alert"><span>{sentenceLines(text)}</span></div>;
}

// 화면에는 보이지 않고 화면 읽기 프로그램만 읽는 알림 한 곳. 늘 그려 두고 글이 바뀔 때만 읽힙니다(빈 글은 읽지 않음).
// 자주 바뀌는 진행(흘러 들어오는 답, 몇 개 중 몇 개)은 여기에 넣지 않고, 단계가 바뀔 때의 짧은 글만 넣습니다.
const SR_ONLY = { position: 'absolute', width: 1, height: 1, margin: -1, padding: 0, border: 0, overflow: 'hidden', clipPath: 'inset(50%)', whiteSpace: 'nowrap' };
export function LiveNote({ text }) {
  return <span role="status" style={SR_ONLY}>{text}</span>;
}

// 글 모양 뼈대(대화방·에이전트 대화를 처음 받는 동안): 아바타 자리 + 짧은 이름 줄 + 글줄. 바탕과 빛 물결(300ms 뒤)은 loading.css 의 .sk 예요.
// widths: 줄마다 글줄 너비(%).
export function MessageSkeleton({ widths = [72, 46, 88, 58, 36], className = '' }) {
  return (
    <div className={`skel-list${className ? ` ${className}` : ''}`} aria-hidden="true">
      {widths.map((w, i) => (
        <div key={i} className="skel-msg" style={{ '--sk-i': i }}><i className="skel-avatar sk" /><div className="skel-lines"><i className="skel-line short sk" /><i className="skel-line sk" style={{ width: `${w}%` }} /></div></div>
      ))}
    </div>
  );
}

// 빈 화면 한 가지 모양: 아이콘 32, 제목(끝 마침표 없음), 한 줄 설명, 주 단추 1 + 보조 단추 1(선택).
// primary·secondary: { label, onClick, ...단추 속성 }. 제목 끝의 마침표는 그리지 않습니다.
// titleLive: 제목이 바뀌면 읽어 주기(예: 고른 작업 수).
export function Empty({ icon, title, desc, primary, secondary, className = '', titleLive = false }) {
  const ttl = String(title || '').replace(/[.。]\s*$/, '');
  const btn = (b, cls) => {
    if (!b) return null;
    const { label, className: extra, ...rest } = b;
    return <button type="button" {...rest} className={`btn${cls}${extra ? ` ${extra}` : ''}`}>{label}</button>;
  };
  const acts = [btn(primary, ' primary'), ...[].concat(secondary || []).map((b) => btn(b, ''))].filter(Boolean); // secondary 는 하나 또는 여러 개(배열)
  return (
    <div className={`empty${className ? ` ${className}` : ''}`}>
      {icon && <span className="empty-icon">{icon}</span>}
      {ttl && <h2 aria-live={titleLive ? 'polite' : undefined}>{ttl}</h2>}
      {desc && <p>{typeof desc === 'string' ? sentenceLines(desc) : desc}</p>}
      {acts.length > 0 && <div className="empty-actions">{acts.map((a, i) => React.cloneElement(a, { key: i }))}</div>}
    </div>
  );
}

// 호출부가 단추·설명을 직접 그리는 빈 화면(같은 모양). 새 화면은 Empty 를 쓰세요.
export function EmptyState({ icon, title, children, action, titleAs: Title = 'h2' }) {
  return (
    <div className="empty">
      {icon && <span className="empty-icon">{icon}</span>}
      {title && <Title>{title}</Title>}
      {children && <p>{typeof children === 'string' ? sentenceLines(children) : children}</p>}
      {action}
    </div>
  );
}

export { Icon };

// 메시지 칸과 옆 칸(작업 공간·스레드) 사이의 경계: 끌어서(또는 포커스를 두고 좌우 화살표로) 너비를 바꾸고, 두 번 누르면 처음 크기로 돌아갑니다.
// width: 내 AI 의 지금 너비, side: 내 AI 가 있는 쪽('left'|'right'). 너비를 정하는 일(최소·최대 지키기, 기억)은 위에서 합니다.
// from: 지금 그려진 너비를 재는 함수(창이 좁아 기억한 너비보다 좁게 그려진 칸을 끌 때 그 자리에서 바로 움직이게)
export function SplitHandle({ width, from = null, min, max, side, label, onResize, onCommit, onReset }) {
  const { t } = useT();
  const veil = useRef(null); // 끄는 동안의 투명한 막(lib/dragVeil.js)
  useEffect(() => () => { veil.current?.lift(); veil.current = null; document.body.classList?.remove('split-hover'); }, []); // 올려 둔 채·끄는 채 사라져도 막과 스크롤 막대가 돌아오게
  function onMouseDown(e) {
    e.preventDefault();
    const startX = e.clientX;
    const startW = from?.() || width;
    let last = null; // 움직이지 않고 누르기만 하면 기억한 너비를 그대로 둬요
    const handle = e.currentTarget;
    handle.classList.add('dragging'); // 끄는 이 경계만 강조색(다른 경계까지 함께 켜지지 않게)
    veil.current = dragVeil({ x: e.clientX, y: e.clientY });
    const move = (ev) => { veil.current?.move(ev); last = onResize(dragAiWidth(startW, ev.clientX - startX, side), false); };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      veil.current?.lift();
      veil.current = null;
      handle.classList.remove('dragging');
      if (!handle.matches(':hover')) document.body.classList.remove('split-hover'); // 끄는 동안 막 때문에 '나감'이 먼저 와서 미뤄 둔 것
      if (last !== null) onCommit(last);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  }
  return (
    <div className={`split-handle ${side}`} role="separator" aria-orientation="vertical" aria-label={label ?? t('ui.splitLabel')} tabIndex={0}
      aria-valuenow={Math.round(width)} aria-valuemin={min} aria-valuemax={max}
      title={t('ui.splitTip')}
      onMouseDown={onMouseDown} onDoubleClick={onReset}
      onMouseEnter={() => document.body.classList.add('split-hover')} onMouseLeave={() => { if (!veil.current) document.body.classList.remove('split-hover'); }}
      onKeyDown={(e) => {
        const d = keyAiDelta(e.key, side);
        if (d === null) return;
        e.preventDefault();
        onCommit(onResize((from?.() || width) + d, true));
      }} />
  );
}

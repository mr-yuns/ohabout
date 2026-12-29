// 이어 누르기 막기(MR-30·PA5-33): 답하면 같은 자리에 다음 요청이 오는 칸(승인 카드·창·목록)에서, 앞 요청에 하던 두 번째 누름이 다음 요청의 답이 되지 않게 해요.
// 두 앱이 함께 써요. 단추를 disabled 로 막지 않고 눌림만 버려요: 막힌 누름도 세어서 "잇달아 누르는 중"이면 멈출 때까지 받지 않으려고요.
import { createContext, createElement, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { t } from '../../core/i18n/index.mjs';
import { NONE_SHOWN, nextShown } from './promptDraft.js';

export const SETTLE_MS = 600;
export const JUST_SHOWN_MS = 400; // 내가 연 창의 글이 막 바뀐 뒤 이만큼은 누른 것을 받지 않아요: 보고 누른 것이 아니에요
export const SETTLE_KEY_MS = 1000; // 가운데 창의 ⌘↵: 입력칸에서 누르던 키가 갓 뜬 창에 닿기 쉬워 더 길게. 이 안에 이어진 글쇠는 한 번에 치던 글로 봐요

export const MODIFIERS = ['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Fn', 'AltGraph']; // 혼자서는 아무것도 치지 않는 글쇠(화면 읽기의 누르기에도 쓰여요)

const clock = () => performance.now();
const OWN = '[data-request-id], [data-own-keys], .press-guard, .ak-cards, .menu'; // 답하는 카드 안(카드가 연 목록, AI에게 묻기의 카드도)
const isField = (el) => el?.isContentEditable || el?.tagName === 'TEXTAREA' || (el?.tagName === 'INPUT' && !/^(?:checkbox|radio|button)$/.test(el.type || '')) || !!el?.closest?.('.menu');

const ANSWER_KEY = /^(?:[1-9 ]|Enter)$/;
const FLOW_MS = 400; // 앞 글자와 이 안에 이어진 숫자는 치던 글이라, 거기서 다시 세요
const LINK_MS = 2000; // 치던 글이나 그 숫자와 이 안에 이어진 숫자는, 골라졌더라도 ⌘↵ 에는 치던 글이에요(숫자를 보고 옮겨 적는 손은 글자보다 훨씬 느려요)
const isEdit = (e) => (e.metaKey || e.ctrlKey) && (/^Key[VXZ]$/.test(e.code) || /^[vxz]$/i.test(e.key)); // 붙여넣기·잘라내기·되돌리기
/**
 * 치던 글: 카드 밖의 입력칸이나 카드가 바뀌며 사라진 답 칸에 치던 글, 그리고 떠 있는 카드를 입력칸인 줄 알고 그 위에 친 글자예요. 이어진 숫자·띄어쓰기·Enter·⌘↵ 는 답이 아니에요.
 * 카드의 글 칸에 쓴 글은 세지 않아요. 답 글쇠를 되풀이해 누르는 것(twice)은 일부러 누른 것이라 잇지 않아요.
 * 때는 셋으로 나눠 세요. 어느 것이든 SETTLE_KEY_MS 가 지나야 받아요:
 *  at    마지막 글자. 모든 답 글쇠를 막아요. 사이가 뜬 숫자는 버리되 이 때를 늘리지 않아요(서로 다른 숫자를 차례로 고르는 손이 계속 버려지지 않게).
 *  tail  마지막 숫자. 숫자가 아닌 답 글쇠를 막아요. 카드가 답으로 받은 숫자는 치던 글에 이어졌을 때(linked)만 남겨요. 받지 않은 숫자(명령 창)는 언제나 치던 글이에요.
 *  stray 카드가 받지 않은 띄어쓰기·Enter, 그리고 화살표. 보내는 ⌘↵ 만 막아요(화살표로 옮겨 Space 로 고르는 것은 그대로).
 */
export class TypingHand {
  constructor(now = clock) { Object.assign(this, { now, last: '', run: false, twice: false, sends: false }); this.clear(); }

  key(e) {
    if (MODIFIERS.includes(e.key)) return;
    const now = this.now();
    const plain = !e.metaKey && !e.ctrlKey;
    const own = !!e.target?.closest?.(OWN);
    const field = isField(e.target);
    const text = isEdit(e) || (plain && (e.isComposing || e.key.length === 1 || ['Process', 'Backspace', 'Enter'].includes(e.key)));
    this.twice = e.key === this.last;
    this.last = e.key;
    this.sends = e.key === 'Enter' && !plain;
    const answer = !field && ANSWER_KEY.test(e.key);
    const digit = answer && plain && e.key !== 'Enter' && e.key !== ' ';
    const flows = digit && this.on && now - this.at <= FLOW_MS;
    this.run = text && (!answer || flows || (this.on && !this.twice));
    this.linked = digit && !this.box && now - Math.max(this.at, this.tail) < LINK_MS;
    if (digit) this.tail = now;
    else if (/^Arrow/.test(e.key) ? !(own && field) && !e.target?.closest?.(ANSWERS) : answer && plain) this.stray = now;
    if (this.run && (!digit || flows)) Object.assign(this, { at: now, box: own && field ? e.target : null });
  }

  point(e) { if (e.target?.closest?.(OWN)) this.clear(); }

  /** 카드가 뜨거나 바뀜: 쓰던 답 칸을 잃었으면 거기에 치던 것도 치던 글이에요 */
  moved(active) { if (active !== this.box) this.box = null; }

  /** 카드가 이 글쇠를 답으로 물음(받을지는 아직 모름): 치던 글에 이어지지 않은 숫자면 고르기예요 */
  asked() { if (/^[1-9]$/.test(this.last) && !this.linked) this.tail = -Infinity; }

  /** 답을 받아들임. 치던 글에 이어진 숫자였으면 그 때는 남겨요 */
  rest() { const { tail, linked } = this; this.clear(); if (linked) this.tail = tail; }

  /** 모두 잊음(카드를 눌렀음) */
  clear() { Object.assign(this, { at: -Infinity, tail: -Infinity, stray: -Infinity, box: null, run: false, linked: false }); }

  /** 지금 누른 글쇠가 치던 글에 이어진 것인지 */
  get on() {
    const from = /^[1-9]$/.test(this.last) ? this.at : Math.max(this.at, this.tail, this.sends ? this.stray : -Infinity);
    return !this.box && this.now() - from < SETTLE_KEY_MS;
  }
}
const hand = new TypingHand();
// 지금 하는 누름이 시작된 때(누른 채 요청이 바뀌고 나서 떼는 것도 앞 요청에 하던 누름이에요). 떼고 조금 지나면 비워요.
let press = 0;
if (typeof window !== 'undefined' && typeof document !== 'undefined' && window.addEventListener) {
  let timer = 0;
  const start = (e) => {
    if (e.type === 'keydown') hand.key(e); else hand.point(e);
    if (e.type === 'keydown' && (e.repeat || (e.key !== 'Enter' && e.key !== ' '))) return;
    clearTimeout(timer);
    press = clock();
  };
  const end = () => { clearTimeout(timer); timer = setTimeout(() => { press = 0; }, 400); };
  for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, start, true);
  for (const type of ['pointerup', 'pointercancel', 'keyup']) window.addEventListener(type, end, true);
}

/**
 * 열어 둔 확인 창의 글이 바뀌면(늦게 센 "…가 멈춰요") 새 글을 읽기 전에 누른 것을 받지 않아요. 처음 뜬 글은 막지 않아요.
 * view: 내가 고른 보기(칸·찾는 말). 그것을 바꿔 글이 바뀐 것은 처음 뜬 것으로 봐요.
 * on: 창이 떠 있는지(폰의 시트는 닫힌 채로도 그려져 있음) → { fresh: 막 바뀜(단추를 흐리게), take(): 이 누름을 받아도 되는지. 바뀌기 전에 누르기 시작한 것도 받지 않아요 }
 */
export function useFreshText(text, on = true, view = '') {
  const shown = useRef(null), seen = useRef(view), at = useRef(-Infinity);
  const [fresh, setFresh] = useState(false);
  useLayoutEffect(() => {
    const was = seen.current === view ? shown.current : null;
    if (seen.current !== view) at.current = -Infinity;
    seen.current = view;
    shown.current = on ? text : null;
    setFresh(false);
    if (!on || was === null || was === text) return undefined;
    at.current = clock();
    setFresh(true);
    const timer = setTimeout(() => setFresh(false), JUST_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [text, on, view]);
  return { fresh, take: () => (press || clock()) - at.current >= JUST_SHOWN_MS };
}

/** 보이는 것이 자리를 옮겼는지(순수 함수): 처음 뜸·바뀜·하나라도 빠짐이면 true(맨 아래가 빠져도 끝까지 내린 목록은 위의 것이 내려와요), 뒤에 더해지기만 했거나 모두 없어졌으면 false */
export const shifted = (was, now) => now.length > 0 && (!was.length || was.length > now.length || was.some((id, i) => id !== now[i]));

/**
 * 누름을 받아도 되는지 가리는 문(화면과 떨어진 부분). 규칙은 셋이에요:
 *  1. 다른 기기의 답으로 바뀐 창(cold)의 첫 답 글쇠는 버려요. 몇 초가 지났는지는 보지 않아요. 바뀐 표시(mark)는 버린 뒤에도 남아, 그것을 보고 다시 누른 것(받은 누름)이 거둬요.
 *     Tab·화살표·글자는 앞 창에서 하던 것이 이어진 것일 수 있어 세지 않아요.
 *  2. 뜨거나 바뀐 뒤(첫 답 글쇠를 버린 뒤) ms 가 지나서 "시작한" 누름만 받아요. 버렸다고 다시 세지 않아요.
 *  3. 치던 글(TypingHand)은 답이 아니에요.
 */
export class PressGate {
  constructor({ ms = SETTLE_MS, now = clock, pressed = () => press, typing = hand, keys = false, onHold = () => {} } = {}) {
    Object.assign(this, { ms, now, pressed, typing, keys, onHold, ids: [], since: -Infinity, cold: false, mark: false });
  }

  /** 지금 보이는 요청(들). cold: 다른 기기의 답으로 바뀐 창(nextShown) */
  show(ids, cold = false) {
    const next = ids.map(String);
    const moved = shifted(this.ids, next);
    const changed = this.ids.length > 0;
    this.ids = next;
    if (!next.length) this.unmark();
    if (!moved) return;
    this.cold = cold;
    this.mark = cold;
    this.typing.moved(globalThis.document?.activeElement);
    this.hold(changed || cold);
  }

  /** 같은 요청이라도 단추의 뜻이 바뀌었을 때([끝까지 보기] → [이번만 승인]) */
  hold(changed = false) { this.moving = NaN; this.since = this.now(); this.onHold(changed); }

  /** 같은 요청의 칸이 통째로 옮겨 감(폰의 키보드가 오르내림): 움직임(ms)이 끝나고부터 세요. 치던 손가락이 그 자리로 온 [승인]을 누르지 않게. 고르기만 하는 것(PICKS)은 옮겨 가기 전(still)부터 센 대로 */
  slid(ms) {
    if (!this.ids.length) return;
    if (this.since !== this.moving) this.still = this.since;
    this.since = this.moving = this.now() + ms;
    this.onHold(!this.cold && this.now() - this.still >= this.ms ? 'slid' : null, ms); // 뜨거나 바뀐 지 얼마 안 됐으면 보기도 막으니 보이던 표시를 이어요
  }

  /** 다른 글쇠를 침(글쇠도 세는 문만): 이 뒤로 ms 가 지나서 시작한 누름만 받아요. 화면은 흐리게 하지 않아요 */
  touch() { this.since = this.now(); }

  /** 손이나 마우스로 창을 누르기 시작함: 보고 누른 것이라 첫 누름을 버리지 않아요(2번은 그대로). 표시는 다 누른 뒤(clear)에 거둬요: 글이 사라지며 단추가 손 밑에서 움직이지 않게 */
  seen() { this.cold = false; }

  /** 창을 눌렀음. 막 바뀐 때의 누름은 앞 창에 하던 것이라 표시를 남겨요 */
  clear() { if ((this.pressed() || this.now()) - this.since >= this.ms) this.unmark(); }

  unmark() { if (this.mark) { this.cold = false; this.mark = false; this.onHold('seen'); } }

  /** 이 누름을 받아도 되는지. click: 단추가 눌린 것(글쇠도 마우스도 없이 왔으면 화면 읽기라 치던 글이 아니에요). pick: 고르기만 하는 것 */
  take(ms = this.ms, click = false, pick = false) {
    const at = this.now();
    this.typing.asked();
    const typed = this.typing.on && !(click && !this.pressed()), since = pick && this.since === this.moving ? this.still : this.since;
    if (!typed && !this.cold && (this.pressed() || at) - since >= ms) { this.typing.rest(); this.unmark(); return true; }
    if (this.cold && !(typed && this.typing.run)) { this.cold = false; this.moving = NaN; this.since = at + SETTLE_MS - ms; } // 다음 누름부터(두 번 이어 누른 것은 빼고)
    else if (this.keys && !this.typing.twice) this.since = at; // 저절로 뜬 물음에 이어 친 글
    this.onHold(null);
    return false;
  }
}

const ANSWERS = 'button, a, label, summary, input[type="checkbox"], input[type="radio"], [role^="menuitem"], [role="radio"], [role="checkbox"], [role="option"]';
const FREE = '.ai-dock-pager, .pm-x, .modal-x, [data-close]'; // 요청 넘기기와 닫기는 답이 아니라 언제나 받아요
const PICKS = '[data-pick]'; // 눌러도 보내지지 않고 고르거나 넘어가기만 하는 것(질문의 보기·답 칸·[이전]·[다음])
const NO_TYPING = { on: false, run: false, twice: false, asked() {}, rest() {}, moved() {} }; // 치던 글을 세지 않는 문(quiet)
const outside = (el) => !el?.closest?.('[role="dialog"]'); // 창 밖(어두운 바탕)

const drop = (e) => { e.preventDefault(); e.stopPropagation(); };

/** 글쇠도 세는 문에서 이 글쇠가 '치던 것'인지. 답하는 단추 위의 Enter·Space 는 누름이라 take 가 가리고, 물음 안의 입력칸(data-own-keys)에 치는 것은 빼요 */
export function countsAsKey(e) {
  if (MODIFIERS.includes(e.key)) return false;
  if ((e.key === 'Enter' || e.key === ' ') && e.target?.closest?.(ANSWERS)) return false;
  return e.key === 'Tab' || !e.target?.closest?.('[data-own-keys]');
}

/** 키보드로 답하는 카드가 묻는 문. 감싼 곳이 없으면 null 이고, 그때 카드는 키를 받지 않아요(빠뜨린 자리에서 그냥 승인되지 않게) */
export const PressGuardCtx = createContext(null);
export const usePressGate = () => useContext(PressGuardCtx)?.gate || null;
/** 감싼 칸이 지금 누름을 받지 않는지('new'·'changed'·'mark'·''). 칸 밖에 그려지는 가운데 창과 폰 시트가 써요 */
export const useSettling = () => useContext(PressGuardCtx)?.settling || '';
/** 다른 기기의 답으로 바뀐 카드 안의 한 줄(가운데 창은 ui.jsx Modal, 입력칸 위 칸은 DockPager) */
export function SettleNote() { return useContext(PressGuardCtx)?.mark ? createElement('p', { className: 'settle-note' }, t('ai.permit.changed')) : null; }

/**
 * 답하는 칸에 붙여요: <div {...bind}>. ids 는 지금 보이는 요청 번호(목록이면 보이는 차례대로).
 * pending: 아직 기다리는 요청들. 주면 다른 기기의 답으로 바뀐 창인지 가려요(nextShown).
 * keys: 글쇠도 세요(저절로 뜨는 물음만: 새 기기, 자동 실행의 보내기 허용). 어디에 초점이 있든 글쇠를 친 뒤 잠깐은 누름을 받지 않아, 치던 Tab·Enter 가 답이 되지 않아요.
 * quiet: 내가 하던 일(보내기) 바로 뒤에 뜨는 묻는 창(정함 172). 보내기를 두 번 누른 손이 읽지 않은 창의 답이 되지 않게 잠깐은 바깥 누르기까지 버리되,
 *   단추를 흐리게 하거나 알리지 않고 치던 글도 세지 않아요(글을 치고 곧 마우스로 고르는 손이 막히지 않게). 글쇠는 SETTLE_KEY_MS 가 지나야 받아요.
 * data-settling: 잠깐 받지 않는 동안 'new'(처음 뜸) · 'changed'(다른 요청으로 바뀜) · 'slid'(같은 요청의 칸이 옮겨 감, 고르기만 하는 것은 받음)이면 단추를 흐리게 해요. 바뀐 것은 카드 둘레에 색을 주고,
 * 다른 기기의 답으로 바뀌었으면 그 색과 글(SettleNote)을 사람이 창을 누르거나 답 글쇠가 받아들여질 때까지 남겨요('mark', permit.css).
 */
export function usePressGuard(ids, { keys = false, pending = null, quiet = false } = {}) {
  const [held, setHeld] = useState('');
  const [mark, setMark] = useState(false);
  const ref = useRef(null);
  if (!ref.current) {
    let timer = 0;
    ref.current = new PressGate(quiet ? { typing: NO_TYPING } : {
      keys,
      onHold: (why, more = 0) => { // null: 보이던 표시를 이음(누름을 버림) · 'seen': 바뀐 표시만 거둠 · more: 칸이 움직이는 동안
        setMark(ref.current.mark);
        if (why === 'seen') return;
        setHeld((cur) => (why === null ? (ref.current.mark ? 'changed' : cur || 'new') : why === 'slid' ? why : why ? 'changed' : 'new'));
        clearTimeout(timer);
        timer = setTimeout(() => setHeld(''), SETTLE_MS + more);
      },
    });
  }
  const gate = ref.current;
  const list = (Array.isArray(ids) ? ids : [ids]).filter((id) => id !== null && id !== undefined);
  const shown = useRef(NONE_SHOWN);
  useLayoutEffect(() => {
    if (pending) shown.current = nextShown(shown.current, list[0] ?? null, pending);
    gate.show(list, shown.current.cold);
  }, [JSON.stringify(list)]);
  const count = keys && list.length > 0;
  useLayoutEffect(() => {
    if (!count) return undefined;
    const typed = (e) => { if (countsAsKey(e)) gate.touch(); };
    window.addEventListener('keydown', typed, true);
    return () => window.removeEventListener('keydown', typed, true);
  }, [count, gate]);
  const settling = held || (mark ? 'mark' : '');
  const ctx = useMemo(() => ({ gate, settling, mark }), [gate, settling, mark]);
  return {
    ctx,
    gate,
    /** 화면 읽기 프로그램에도 요청이 바뀐 것을 알려요 */
    said: createElement('span', { className: 'sr-only', role: 'status' }, settling === 'changed' || settling === 'mark' ? t('ai.permit.changed') : ''),
    bind: {
      'data-settling': settling || undefined,
      onPointerDownCapture: () => gate.seen(),
      onMouseDownCapture: quiet ? (e) => { if (outside(e.target) && !gate.take(undefined, true)) drop(e); } : undefined, // Mac 의 창은 바깥을 누르기 시작할 때 닫혀요
      onClickCapture: (e) => {
        const at = quiet && outside(e.target) ? e.target : e.target?.closest?.(ANSWERS);
        if (!at || at.closest(FREE) || gate.take(quiet && !e.detail ? SETTLE_KEY_MS : undefined, true, !!at.closest(PICKS))) return void gate.clear(); // detail 0: 글쇠로 누름
        drop(e);
      },
    },
  };
}

/** 칸을 새로 만들지 않고 감싸기만 할 때(창·시트처럼 다른 곳에 그려지는 것도 React 나무로 이어져 있어 함께 막혀요) */
export function PressGuard({ ids, keys = false, pending = null, quiet = false, children }) {
  const { ctx, bind, said } = usePressGuard(ids, { keys, pending, quiet });
  return createElement(PressGuardCtx.Provider, { value: ctx }, createElement('div', { className: 'press-guard', ...bind }, children, quiet ? null : said));
}

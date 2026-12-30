// 새 기기 로그인 요청의 창을 언제 띄울지(Mac·폰 공용, 소유자 결정 61번). 치던 글쇠가 갓 뜬 창의 답이 되지 않게,
// 쓰는 중이거나 다른 창·메뉴가 열려 있으면 띠로만 알리고, 빈 칸이라도 막 치던 참이면 조용해질 때까지 기다려요. 뜬 뒤에는 pressGuard.js 가 막아요.
import { useEffect, useRef, useState } from 'react';
import { MODIFIERS } from './pressGuard.js';

const NOT_TEXT = ['checkbox', 'radio', 'button', 'submit', 'range', 'color', 'file'];
// 글쇠를 그대로 받는 곳: 터미널 · 게임 판 · 안에 띄운 다른 화면. 무엇을 치는 중인지 여기서는 알 수 없어 창을 띄우지 않아요
const RAW = '.terminal-view, .omok-focus, .marble-win, .game-card, iframe, webview, [role="application"]';
export const QUIET_MS = 3000; // 마지막 글쇠에서 이만큼 지나야 창을 띄워요

const clock = () => performance.now();
let typedAt = -Infinity;
if (typeof window !== 'undefined' && typeof document !== 'undefined' && window.addEventListener) {
  for (const type of ['keydown', 'beforeinput', 'compositionupdate']) window.addEventListener(type, (e) => { if (!MODIFIERS.includes(e.key)) typedAt = clock(); }, true);
}

export function isOccupied(doc = document) {
  const el = doc.activeElement;
  if (el?.closest?.(RAW)) return true;
  const field = /^(TEXTAREA|INPUT)$/.test(el?.tagName || '') && !NOT_TEXT.includes(el.type);
  if (field ? el.value.trim() : el?.isContentEditable && el.textContent.trim()) return true;
  return [...doc.querySelectorAll('.overlay, .sheet, [role="alertdialog"], [role="menu"]')].some((el) => !el.closest('[inert]')); // Mac 의 창 · 폰의 시트 · 메뉴(다른 화면에 가려진 채 남은 시트는 빼고)
}

/** 글쇠가 조용해지면 open, 쓰는 중이면 held. 돌려주는 것을 부르면 그만둬요 */
export function openWhenQuiet(open, held, { doc = document, now = clock, typed = () => typedAt } = {}) {
  let timer = 0;
  const look = () => {
    if (isOccupied(doc)) return void held();
    const left = QUIET_MS - (now() - typed());
    if (left > 0) timer = setTimeout(look, left); else open();
  };
  look();
  return () => clearTimeout(timer);
}

/**
 * 지금 보일 물음(core/deviceAsk.mjs 의 상태). 사람이 눌러 연 것은 바로, 저절로 연 것(auto)은 조용해진 뒤에 보여요.
 * @param {(fn: (msg: { ask: object|null, end?: object }) => void) => (() => void)|undefined} listen 상태가 오는 길(바뀌지 않는 함수)
 * @param {{ close: (id: string) => void, onPush?: (end?: object) => void, onHeld?: () => void }} o close: 띄우지 않은 물음을 거둠, onHeld: 띠로만 알릴 때
 */
export function useDeviceAsk(listen, { close, onPush = () => {}, onHeld = () => {} }) {
  const [ask, setAsk] = useState(null);
  const live = useRef({});
  live.current = { close, onPush, onHeld };
  useEffect(() => {
    let shown = false; let stop = () => {};
    const off = listen(({ ask: next, end }) => {
      stop();
      const show = () => { shown = !!next; setAsk(next); live.current.onPush(end); };
      if (!next?.auto || shown) return show();
      stop = openWhenQuiet(show, () => { live.current.close(next.id); live.current.onHeld(); });
    });
    return () => { stop(); off?.(); };
  }, [listen]);
  return ask;
}

// 목록 당기기의 움직임(lib/usePullRefresh.js 가 씀, 표시 모양은 components/pullRefresh.css). 2026-12-28 소유자: 당긴 것이 보이게 부드럽게.
// - 당기는 동안: 표시(anchor) 뒤에 보이는 줄들만 translate 로 내려요. 높이를 장면마다 바꾸면 긴 목록 전체를 다시 배치해 끊겨요.
//   transform 이 아니라 translate 인 까닭: 고른 줄 바탕(lib/slideThumb.js)처럼 이미 transform 으로 놓인 것의 자리를 지우지 않게.
// - 다 당기면(hold) 표시 높이를 한 번에 PULL_HOLD 로 열고 줄은 보이던 자리에서 이어 와요: 읽는 사이 새로 붙은 줄도 같은 자리에 서요.
// - 끝나면(close) 높이를 한 번에 없애고 줄만 부드럽게 올라와요. 그사이 목록을 내려 읽고 있었으면 읽던 줄은 움직이지 않아요.
// - 움직임 줄이기면 줄을 옮기지 않아요: 읽는 동안 자리만 열어 아이콘을 보이고, 끝나면 바로 닫아요.
import { reducedMotion } from './pacedReveal.js';

export const PULL_HOLD = 40; // 읽는 동안 ↻ 가 머무는 칸 높이(px)
export const PULL_OPEN_MS = 200; // 다 당긴 자리로 이어 가는 시간
export const PULL_CLOSE_MS = 280; // 접히는 시간(모자라게 당기고 놓았을 때도 같음)
const EASE = 'cubic-bezier(.4, 0, .2, 1)'; // 앞쪽에 몰리지 않는 곡선: --ease-out 은 첫 80ms 에 거의 다 가서 툭 접힌 것처럼 보였어요
const PAD = 48; // 칸 바로 밖의 줄도 함께(내려오며 보여요)
const ICON = 16;

/** 표시(anchor) 뒤에 있고 스크롤 칸(el)에 보이는 것들. 표시가 안쪽 칸에 있으면 그 칸 뒤의 것까지 */
export function pullRows(anchor, el) {
  const view = el.getBoundingClientRect();
  const out = [];
  const add = (node) => {
    const r = node.getBoundingClientRect();
    if (!r.width && !r.height) { if (getComputedStyle(node).display === 'contents') [...node.children].forEach(add); return; }
    if (r.bottom > view.top - PAD && r.top < view.bottom + PAD) out.push(node);
  };
  for (let at = anchor; at && at !== el; at = at.parentElement) for (let n = at.nextElementSibling; n; n = n.nextElementSibling) add(n);
  return out;
}

/** 당긴 틈(px)에서 아이콘의 짙기: 줄과 겹치는 동안(틈이 아이콘보다 좁음)은 보이지 않아요 */
export const iconShown = (gap) => Math.max(0, Math.min(1, (gap - ICON * 0.75) / (PULL_HOLD * 0.7 - ICON * 0.75)));

/**
 * 당기기 하나의 화면. show(gap): 손을 따라 · hold(): 다 당김(또는 당기지 않고 읽기 시작) · close(): 접기(읽은 뒤에도, 모자라게 당긴 뒤에도)
 * gap: 손을 따라간 틈 · seen(): 지금 보이는 틈(접히는 중이면 움직이는 값) · grab(): 접히던 것을 그 자리에 붙들기 · reset(): 흔적 없이 떼기
 */
export function pullView({ anchor, el, still = reducedMotion }) {
  let rows = null;
  let gap = 0; // 손을 따라간 틈. hold 뒤에는 PULL_HOLD
  let phase = ''; // '' | 'pull' | 'hold' | 'close'
  let runs = [];
  let fixed = null; // 당기는 동안 잠깐 바꾼 스크롤 칸의 값
  const icon = () => anchor.querySelector?.('.pull-refresh-slot');
  const mark = (to) => { phase = to; if (to) anchor.setAttribute('data-pull', to); else anchor.removeAttribute('data-pull'); };
  const stop = () => { const was = runs; runs = []; for (const a of was) { a.onfinish = null; a.cancel(); } };
  const place = (px) => { for (const row of rows || []) row.style.translate = px ? `0 ${px}px` : ''; };
  const begin = () => {
    if (fixed) return;
    // 짧은 목록은 내려온 만큼 넘쳐 스크롤 막대가 생기며 줄 폭이 바뀌어요: 움직이는 동안만 막아요. 읽던 자리는 아래 close 가 맞추니 브라우저의 자리 지키기도 잠깐 꺼요
    fixed = { overflowY: el.style.overflowY, overflowAnchor: el.style.overflowAnchor };
    if (el.scrollHeight <= el.clientHeight) el.style.overflowY = 'hidden';
    el.style.overflowAnchor = 'none';
  };
  const end = () => {
    stop();
    place(0);
    rows = null;
    gap = 0;
    anchor.style.height = '';
    const slot = icon();
    if (slot) { slot.style.translate = ''; slot.style.opacity = ''; }
    mark('');
    if (fixed) Object.assign(el.style, fixed);
    fixed = null;
  };
  // 줄은 from(px) 만큼 내려온 자리에서 제자리로, 아이콘은 틈의 가운데를 따라
  const run = (from, slotFrom, ms, fade, done) => {
    stop();
    const slot = icon();
    const how = { duration: ms, easing: EASE, fill: 'both' };
    if (from) runs = rows.map((row) => row.animate([{ translate: `0 ${from}px` }, { translate: '0 0px' }], how));
    if (slot) runs.push(slot.animate(fade ? [{ translate: `0 ${slotFrom}px`, opacity: slot.style.opacity || 1 }, { opacity: 0, offset: 0.55 }, { translate: '0 0px', opacity: 0 }] : [{ translate: `0 ${slotFrom}px`, opacity: slot.style.opacity || 0 }, { translate: '0 0px', opacity: 1 }], how));
    if (!runs.length) { done(); return; }
    const mine = runs;
    runs[0].onfinish = () => { if (runs === mine) done(); };
  };
  /** 지금 보이는 틈(접히는 중이면 움직이는 값) */
  const seen = () => (phase === 'close' && rows?.[0] ? parseFloat(getComputedStyle(rows[0]).translate?.split(' ')[1]) || 0 : gap);
  /** 접히던 중이면 지금 보이는 자리에 붙들어요 */
  const grab = () => {
    if (phase !== 'close') return;
    gap = seen();
    stop();
    place(gap);
    mark('pull');
  };
  return {
    get phase() { return phase; },
    get gap() { return gap; },
    seen,
    grab,
    show(px) {
      if (still()) return;
      grab();
      if (!rows) { begin(); mark('pull'); rows = pullRows(anchor, el); }
      gap = px;
      place(px);
      const slot = icon();
      if (!slot) return;
      slot.style.translate = `0 ${px / 2}px`;
      slot.style.opacity = iconShown(px).toFixed(3);
      anchor.style.setProperty('--turn', `${Math.round((px / PULL_HOLD) * 270)}deg`);
    },
    hold() {
      if (phase === 'hold') return;
      grab();
      const from = gap;
      begin();
      place(0);
      mark('hold');
      anchor.style.height = `${PULL_HOLD}px`;
      gap = PULL_HOLD;
      const slot = icon();
      if (still()) { if (slot) { slot.style.translate = ''; slot.style.opacity = '1'; } return; }
      rows = pullRows(anchor, el);
      run(from - PULL_HOLD, (from - PULL_HOLD) / 2, PULL_OPEN_MS, false, stop);
      if (slot) { slot.style.translate = ''; slot.style.opacity = '1'; }
    },
    close() {
      if (!phase || phase === 'close') return;
      const held = phase === 'hold' ? PULL_HOLD : 0;
      const top = el.scrollTop;
      if (held) { // 목록을 내려 읽고 있었으면 줄어든 만큼 자리도 옮겨 읽던 줄이 그대로 있게
        stop();
        anchor.style.height = '0px';
        if (top > 0) el.scrollTop = Math.max(0, top - held);
      }
      const from = held ? Math.max(0, held - top) : gap;
      place(0);
      mark('close');
      if (still() || !from) { end(); return; }
      if (held) rows = pullRows(anchor, el);
      const slot = icon();
      if (slot) slot.style.translate = '';
      run(from, from / 2, PULL_CLOSE_MS, true, end);
      if (slot) slot.style.opacity = '0';
    },
    reset: end,
  };
}

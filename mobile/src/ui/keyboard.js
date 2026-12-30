// 화면 키보드 따라가기: 웹 화면 크기는 그대로 두고(capacitor.config.json 의 Keyboard resize 'none'), 키보드가 오르내리는 동안
// 입력칸과 대화 목록은 transform 으로만 키보드와 같은 시간·곡선에 맞춰 옮깁니다. 앱 아래를 비우는 배치(--kb-fit, mobile.css 의 .app)는
// 올라갈 때는 움직임이 끝난 뒤, 내려갈 때는 움직이기 전에 한 번만 바꿉니다(배치를 매 장면 바꾸면 긴 대화 목록을 매번 다시 그려 버벅입니다).
// 키보드 뒤로는 늘 앱 바탕이 깔려 있어 키보드 둥근 모서리 뒤가 검게 비지 않습니다.
import { useEffect } from 'react';
import { Keyboard } from '@capacitor/keyboard';
import { scrollBehavior } from '@app/lib/scrollBehavior.js';
import { prefersReducedMotion } from './motion.js';
import { isTextField } from './focusZoom.js';
import { tellTextRoom } from './textSize.js';
import { refit } from './followGrowth.js';
import { closeRoom, makeRoom, openRoom } from './kbRoom.js';

export const KEYBOARD_MS = 260; // iOS 키보드가 오르내리는 시간
export const KEYBOARD_EASE = 'cubic-bezier(.38, .7, .125, 1)'; // iOS 키보드 움직임에 가까운 곡선
export const KEYBOARD_EVENT = 'ohabout-keyboard'; // 키보드 높이(--kb)가 바뀔 때 window 로 쏩니다(입력칸 높이 한도를 다시 맞추라는 신호)

/** 키보드가 오르내리면 답하는 칸도 함께 옮겨 가요: 움직임이 끝나고 잠깐까지 누름을 받지 않아요(app/src/lib/pressGuard.js slid). gate: usePressGuard 의 문 */
export function useKeyboardHold(gate) {
  useEffect(() => {
    if (!gate) return undefined;
    const slid = () => gate.slid(KEYBOARD_MS);
    window.addEventListener(KEYBOARD_EVENT, slid);
    return () => window.removeEventListener(KEYBOARD_EVENT, slid);
  }, [gate]);
}

let composing = false; // 글자를 조합하는 중(followKeyboard 가 들어요)
/** 답할 카드가 왔을 때 그 화면의 아래 입력칸이 비어 있으면 키보드를 내려 대화와 카드를 함께 보여요. 쓰던 글이 있거나 글자를 조합하는 중이면 그대로 둬요. → 내렸는지 */
export function yieldKeyboard(screen) {
  const el = document.activeElement;
  if (!keyboardPx() || composing || !isTextField(el) || el.value || !screen?.contains(el) || !el.closest('.composer')) return false;
  el.blur();
  return true;
}

/**
 * 누른 뒤 생긴 까닭 글(el)을 보이는 자리로 굴려요(로그인 전 화면). 글 칸이 있던 단계를 떠나며 부르면 키보드가 곧 내려가므로,
 * 그때 넓어진 자리에서 맨 위부터 다시 맞춰 위의 틀린 칸도 되도록 함께 보여요. 돌려준 함수로 기다리기를 그쳐요.
 */
export function showWhy(el) {
  const list = el?.closest?.('[data-kb-restore]');
  if (!list) return undefined;
  const show = () => el.scrollIntoView({ block: 'nearest' });
  show();
  if (!keyboardPx() || list.contains(document.activeElement)) return undefined;
  const down = () => {
    if (keyboardPx()) return;
    window.removeEventListener(KEYBOARD_EVENT, down);
    if (el.isConnected) { list.scrollTop = 0; show(); }
  };
  window.addEventListener(KEYBOARD_EVENT, down);
  return () => window.removeEventListener(KEYBOARD_EVENT, down);
}

/** 지금 키보드 높이(px). keyboard.js 가 --kb 에 둔 값입니다. */
export const keyboardPx = () => parseFloat(document.documentElement.style.getPropertyValue('--kb')) || 0;

/**
 * 대화 목록 칸이 아래에서 lift 만큼 줄 때(lift 가 음수면 늘 때) 목록 내용을 위로 얼마나 올릴지(음수면 내릴지).
 * 맨 아래 글이 입력칸 위에 그대로 붙어 있게 하고, 글이 적어 칸에 다 들어가면 움직이지 않습니다.
 * @param {{ scrollTop: number, scrollHeight: number, clientHeight: number }} list
 * @param {number} lift
 */
export function listShift({ scrollTop, scrollHeight, clientHeight }, lift) {
  if (lift >= 0) return Math.max(0, Math.min(lift, scrollHeight - clientHeight + lift - scrollTop));
  const down = Math.max(0, Math.min(-lift, scrollTop));
  return down ? -down : 0;
}

/** 키보드에 맞춰 배치를 바꾸고(fit) 목록의 글을 lift 만큼 올려요(followGrowth.js refit). 목록이 없는 화면이면 배치만. */
export function fitList(list, lift, fit) {
  if (list) return refit(list, lift, fit);
  fit();
  return null;
}

/**
 * 키보드가 오르내릴 때 열린 시트를 어떻게 옮길지.
 *  - 'move': 키보드가 바뀌어도 시트 높이가 그대로(높이 한도 92% 아래)면 시트 판을 transform 으로 키보드와 같은 시간·곡선에 옮기고, 끝난 뒤 배치를 바꿔요.
 *  - 'resize': 거의 다 차는 시트(full)나 높이 한도에 걸리는 시트는 높이가 바뀌어야 해서, 판의 아래 끝(bottom)을 같은 시간·곡선으로 옮겨요(그 시트 안만 다시 배치).
 * @param {{ sheetHeight: number, area: number, full?: boolean, from: number, to: number, cap?: number }} p area: 지금 시트 판(.sheet-back) 높이
 */
export function sheetKeyboardPlan({ sheetHeight, area, full = false, from, to, cap = 0.92 }) {
  if (full) return 'resize';
  const after = area - (to - from);
  return sheetHeight >= cap * area - 1 || sheetHeight > cap * after ? 'resize' : 'move';
}

// 열린 시트(.sheet-back, 문서 끝에 그려짐)를 키보드와 함께 옮길 준비: --kb 가 바뀌기 전에 지금 높이를 재고 아래 끝을 지금 자리에 묶어 둬요.
// skip: 지금 막 여는 시트(처음부터 새 자리에서 올라옴). 닫히는 시트는 있던 자리에 묶어 두기만 해요('stay').
export function sheetsOf(from, to, skip = null, list = document.querySelectorAll('body > .sheet-back:not(.covered)')) {
  return [...list].filter((back) => back !== skip).map((back) => {
    if (back.classList.contains('closing')) { back.style.bottom = `${from}px`; return { back, plan: 'stay' }; }
    const panel = back.querySelector(':scope > .sheet');
    if (!panel) return null;
    const plan = sheetKeyboardPlan({ sheetHeight: panel.offsetHeight, area: back.clientHeight, full: panel.classList.contains('full'), from, to });
    back.style.transition = 'none';
    back.style.bottom = `${from}px`;
    return { back, plan };
  }).filter(Boolean);
}

// 묶어 둔 시트를 키보드 곡선으로 to 까지 옮겨요. 돌려준 함수는 움직임을 바로 끝내고 인라인 모양을 지워요(그때부터는 mobile.css 의 --kb 가 같은 자리를 잡음).
function slideSheets(list, from, to) {
  if (!list.length) return null;
  const ease = `${KEYBOARD_MS}ms ${KEYBOARD_EASE}`;
  for (const { back, plan } of list) {
    if (plan === 'stay') continue;
    if (plan === 'resize') {
      void back.offsetHeight; // 지금 자리를 먼저 그리게 합니다.
      back.style.transition = `bottom ${ease}`;
      back.style.bottom = `${to}px`;
    } else if (to > from) {
      // 올라갈 때: 배치는 그대로 두고 판만 위로, 다 올라가면 배치를 바꾸고 transform 을 풀어요.
      back.style.transition = `transform ${ease}`;
      back.style.transform = `translate3d(0, ${from - to}px, 0)`;
    } else {
      // 내려갈 때: 배치를 먼저 바꾸고 transform 으로 원래 자리에 둔 뒤 키보드와 함께 내려요.
      back.style.bottom = `${to}px`;
      back.style.transform = `translate3d(0, ${to - from}px, 0)`;
      void back.offsetHeight;
      back.style.transition = `transform ${ease}`;
      back.style.transform = '';
    }
  }
  return () => {
    for (const { back } of list) {
      back.style.transition = '';
      back.style.transform = '';
      back.style.bottom = '';
    }
  };
}

const DOCKS = ['composer', 'dock-action', 'ak-foot'];
const has = (el, names) => names.some((n) => el.classList.contains(n));

/**
 * 아래에 입력칸이 붙은 화면(대화·내 AI·새 대화)의 움직일 부분.
 * under: 목록 칸과 입력칸 사이의 줄(상태 줄·할 일 줄·답 카드)과 입력칸. 한 덩어리로 키보드를 따라가요.
 * 상자가 없는 칸(display: contents, 고치는 동안 입력칸을 숨기는 칸)은 그 안을 보고, 숨긴 칸은 빼요.
 */
export function partsOf(screen, styleOf = getComputedStyle) {
  if (!screen?.isConnected) return null;
  const boxes = [...screen.children].flatMap((el) => { const d = styleOf(el).display; return d === 'none' ? [] : d === 'contents' ? [...el.children] : [el]; });
  const end = boxes.findIndex((el) => has(el, DOCKS));
  if (end < 0) return null;
  const at = boxes.findIndex((el) => has(el, ['msg-area']));
  const area = at < 0 ? null : boxes[at];
  const under = area && at < end ? boxes.slice(at + 1, end + 1).filter((el) => !/absolute|fixed/.test(styleOf(el).position)) : [boxes[end]];
  return { dock: boxes[end], under, area, list: area?.querySelector(':scope > .scroll') || null, float: area?.querySelector(':scope > .to-bottom') || null };
}

/**
 * 칸과 그 설명(같은 label 의 아래 글)이 함께 보이려면 목록을 얼마나 내릴지(음수면 올릴지). 이미 보이면 0.
 * 이름까지 다 들어가지 않으면 칸부터, 칸과 설명도 다 들어가지 않으면 칸 위를 목록 위에 맞춰요. 목록보다 큰 칸은 쓰던 자리를 잃지 않게 그대로 둬요.
 * @param {{ top: number, bottom: number }} field
 * @param {{ top: number, bottom: number }} box 칸을 감싼 label(없으면 칸)
 * @param {{ top: number, bottom: number }} view 목록이 보이는 자리
 */
export function fieldShift(field, box, view) {
  const room = view.bottom - view.top;
  if (field.bottom - field.top > room || (field.top >= view.top && box.bottom <= view.bottom)) return 0;
  const top = box.bottom - box.top + 8 <= room ? box.top : field.top;
  if (top < view.top) return top - view.top - Math.min(8, Math.max(0, room - (box.bottom - top)));
  return Math.min(box.bottom - view.bottom + 8, top - view.top);
}

const TWIN = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing', 'wordSpacing', 'tabSize', 'wordBreak', 'overflowWrap', 'lineBreak', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'];
/** 여러 줄 칸에서 커서가 있는 줄의 자리(화면 기준). 같은 모양의 보이지 않는 글로 줄바꿈까지 똑같이 재요 */
function caretLine(el) {
  const box = el.getBoundingClientRect(), look = getComputedStyle(el), twin = document.createElement('div'), after = document.createElement('span');
  for (const k of TWIN) twin.style[k] = look[k];
  Object.assign(twin.style, { position: 'fixed', top: '0', left: '0', visibility: 'hidden', boxSizing: 'border-box', width: `${el.clientWidth}px`, whiteSpace: 'pre-wrap' });
  const at = el.selectionEnd ?? 0, rest = el.value.slice(at);
  twin.textContent = el.value.slice(0, at);
  after.textContent = !rest || rest.startsWith('\n') ? `\u200b${rest}` : rest;
  twin.appendChild(after);
  document.body.appendChild(twin);
  const line = after.getClientRects()[0], top = twin.getBoundingClientRect().top;
  twin.remove();
  if (!line) return null;
  const y = box.top + line.top - top - el.scrollTop;
  return { top: y, bottom: y + line.height };
}
/** 보이는 자리보다 긴 글 칸(내 메모)은 칸이 아니라 커서가 있는 줄을 보이게 해요. 옮길 칸이 아니면 false */
export function showCaret(el, bottom, lineOf = caretLine) {
  const list = el.tagName === 'TEXTAREA' && el.closest?.('.scroll');
  if (!list) return false;
  const field = el.getBoundingClientRect(), view = { top: Math.max(0, list.getBoundingClientRect().top), bottom };
  if (field.bottom - field.top <= view.bottom - view.top) return false;
  const line = lineOf(el), by = line ? fieldShift(line, line, view) : 0;
  if (by) list.scrollTop += by;
  return true;
}

/** 아래에 단추 칸(.dock-action)이나 입력칸(.composer)이 붙은 화면에서 목록 안의 글 칸과 그 설명을 보이는 자리로 옮겨요. */
export function showField(el) {
  const list = el?.closest?.('.scroll');
  if (!list) return;
  const field = el.getBoundingClientRect();
  if (!field.height) return; // 접힌 설정 안처럼 보이지 않는 칸
  const by = fieldShift(field, (el.closest('label') || el).getBoundingClientRect(), list.getBoundingClientRect());
  if (by) list.scrollTop += by;
}

const cardOf = (el) => (el?.closest?.('.ai-dock') ? el.closest('.pm-card') : null);
/** 입력칸 위 카드(질문)의 글 칸을 카드 안에서 보이는 자리로 옮겨요. 카드 아래에 붙어 있는 단추 줄은 빼고 재요. end: 끝에 쓰는 중이라, 칸이 보이는 자리보다 길어지면 끝줄을 보여요 */
export function showInCard(el, end = false) {
  const card = cardOf(el);
  const own = el?.closest?.('label') || el; // 테두리가 있는 줄 전체(.pm-own)
  if (!card || !own.getBoundingClientRect().height) return;
  const foot = card.querySelector('.ap-btns')?.getBoundingClientRect().height || 0;
  for (const box of new Set([el.closest('.ap-ask') || card, card])) { // 카드에서 바로 답하는 질문은 카드가, 그 밖은 내용 칸이 굴러가요(permit.css)
    const [field, view, whole] = [own, box, card].map((n) => n.getBoundingClientRect());
    const seen = { top: Math.max(view.top, whole.top), bottom: Math.min(view.bottom, whole.bottom) - foot };
    const by = end && field.bottom - field.top > seen.bottom - seen.top ? Math.max(0, field.bottom - seen.bottom) : fieldShift(field, field, seen);
    if (by) box.scrollTop += by;
  }
}

// 입력칸과 그 위의 줄(과 맨 아래로 단추)을 up 만큼, 목록 내용을 listUp 만큼 위로 옮겨 둡니다. 목록은 제 칸 밖(머리줄·Mac 띠 위)으로 나가지 않게 자릅니다.
function place(p, up, listUp, animate) {
  const transition = animate ? `transform ${KEYBOARD_MS}ms ${KEYBOARD_EASE}` : 'none';
  for (const [el, y] of [...p.under.map((el) => [el, up]), [p.float, up], [p.list, listUp]]) {
    if (!el) continue;
    el.style.transition = transition;
    el.style.transform = y ? `translate3d(0, ${-y}px, 0)` : '';
  }
  if (p.area) p.area.style.overflow = 'hidden';
}

function clear(p) {
  for (const el of [...p.under, p.float, p.list]) {
    if (!el) continue;
    el.style.transition = '';
    el.style.transform = '';
  }
  if (p.area) p.area.style.overflow = '';
}

let leaves = () => {};
/**
 * 글 칸에 초점이 있는 채로 시트나 다른 화면을 열거나 닫아 키보드가 곧 내려갈 때: iOS 의 알림(keyboardWillHide)은 0.1초쯤 뒤에 와서,
 * 그대로 두면 시트가 키보드 위까지 솟았다 내려오고 보이게 된 대화의 입력칸이 화면 가운데에 떠 있어요(S5P-65).
 * 초점을 잃은 순간 바로 내려가는 것으로 보고 맞춰요. back: 지금 여는 시트의 .sheet-back
 */
export const keyboardLeaves = (back) => leaves(back);
/** 화면이나 찾기 칸이 바뀐 바로 그때(그리기 전에) 불러요: 글 칸이 사라졌거나 덮였으면 키보드도 곧 내려가요 */
export function keyboardFollows() {
  const at = document.activeElement;
  if (!isTextField(at) || at.closest('[inert]')) leaves();
}

/** 키보드 이벤트를 듣기 시작합니다. 돌려준 함수로 그칩니다. */
export function followKeyboard() {
  const root = document.documentElement;
  // 아래 안전 영역(홈 막대 자리) 높이. 키보드가 뜨면 입력칸은 이만큼의 아래 여백을 내려놓습니다(mobile.css 의 .kb-fit).
  // 아래 탭이 있는 화면의 입력칸은 그 위에 떠 있어, 내려놓는 여백이 탭 높이만큼 더 커요(tabsProbe).
  const [probe, tabsProbe] = ['kb-probe', 'kb-probe tabs'].map((name) => {
    const el = document.createElement('div');
    el.className = name;
    el.setAttribute('aria-hidden', 'true');
    document.body.appendChild(el);
    return el;
  });

  let height = 0; // 배치에 반영한 키보드 높이
  let guessed = 0; // 알림보다 먼저 내려가는 것으로 본 앞 높이(leaves). 알림이 오면 지워요
  let screen = null; // 키보드를 올린 화면
  let finish = null; // 진행 중인 움직임을 바로 끝냅니다
  let finishSheets = null; // 진행 중인 시트 움직임을 바로 끝냅니다
  let sheetTimer = 0;
  let kept = null; // 키보드를 올리기 전 스크롤 자리 { el, top }: data-kb-restore 를 단 스크롤 요소(로그인 전 화면·처음 설정)만

  // 입력칸 위 질문 카드에 답을 쓰는 동안(html.kb-ask): 머리 아래 띠를 접어 그 자리를 카드에 줘요(permit.css). 키보드가 떠 있는 배치와 함께 바뀌어 따로 튀지 않아요.
  let asked = null; // 쓰던 카드의 글 칸
  const ask = (h) => {
    const el = document.activeElement;
    const now = h > 0 && isTextField(el) && cardOf(el) ? el : null;
    const was = asked;
    asked = now;
    if (!!now !== !!was) { root.classList.toggle('kb-ask', !!now); showInCard(now || was); } // 굴러가는 칸이 바뀌어도 쓰던 칸이 보이게 같은 장면에서 맞춰요
  };
  const fit = (h) => {
    const now = root.hasAttribute('data-reduced-motion'); // 움직임 줄이기에서도 바뀐 배치가 한 장면 늦지 않게(motion.css 의 kb-now)
    if (now) root.classList.add('kb-now');
    root.style.setProperty('--kb-fit', `${h}px`);
    root.classList.toggle('kb-fit', h > 0);
    tellTextRoom({ kb: h });
    ask(h);
    if (h) makeRoom(); else closeRoom();
    if (now) { void root.offsetHeight; root.classList.remove('kb-now'); }
  };

  let revealTimer = 0;
  let revealDue = false; // 아직 옮기지 않은 것이 남음: 키보드 알림이 겹쳐 와도(같은 높이·낮아짐) 잊지 않고 다시 재요. 이미 옮긴 뒤에는 사람이 굴린 자리를 건드리지 않아요
  let byHand = false; // 이 칸에 쓰는 동안 손으로 굴렸음: 키보드 높이가 바뀌어도 그 자리를 지켜요. 다른 칸을 누르거나 키보드를 새로 올리면 다시 보여요
  // 대화 화면이 아닌 곳(홈 메모·설정·시트)의 글 입력칸이 키보드에 가렸으면 보이는 자리로 끌어옵니다. 대화 화면의 입력칸(.composer)은 위 transform 경로가 맡아요.
  const inSight = (h) => {
    const el = document.activeElement;
    if (!isTextField(el)) return false;
    const view = el.closest?.('.scroll')?.getBoundingClientRect(); // 아래에 단추 칸이 있으면 목록이 그 위에서 끝나요
    const r = el.getBoundingClientRect();
    return r.top >= Math.max(0, view?.top ?? 0) && r.bottom <= Math.min(window.innerHeight - h, view?.bottom ?? Infinity);
  };
  const reveal = () => {
    revealDue = false;
    const el = document.activeElement;
    if (!height || !isTextField(el)) return;
    const p = partsOf(el.closest?.('.screen'));
    if (p) { // 아래 칸은 키보드 위로 따라 올라와 그 위의 글 칸(설정의 칸, 대화 속 카드의 칸, 입력칸 위 카드의 칸)을 가려요
      openRoom(el.closest('.screen'), p); // 키보드가 떠 있는 채로 옮겨 온 화면·바뀐 입력칸
      fitList(p.list, 0, () => { ask(height); makeRoom(); });
      if (cardOf(el)) showInCard(el);
      else if (!p.dock.contains(el)) showField(el);
      return;
    }
    const r = el.getBoundingClientRect();
    if (r.top >= 0 && r.bottom <= window.innerHeight - height - 8) return;
    if (!showCaret(el, window.innerHeight - height - 8)) el.scrollIntoView({ block: 'center' });
  };
  const revealLater = (ms) => { revealDue = true; clearTimeout(revealTimer); revealTimer = setTimeout(reveal, ms); };
  const onTouchMove = () => { byHand = true; revealDue = false; clearTimeout(revealTimer); }; // 기다리는 사이 손으로 굴리면 그 자리가 먼저예요

  // 키보드가 내려갈 때 웹뷰가 밀려 있었다면(수정 시트 칸으로 옮긴 scrollIntoView 등) 어느 화면이든 되돌립니다
  const restoreScroll = () => { if (window.scrollX || window.scrollY) window.scrollTo(0, 0); };
  // 키보드 위에서 끝나던 화면(authm.css 의 html.kb .m-auth)은 키보드가 내려가면 다시 길어지는데, 칸을 보이려고 내린 스크롤은 그대로 남아
  // 뒤로 단추·제목이 상태 막대 뒤로 밀린 채였어요(점검 S2). 키보드를 올리기 전 자리로 키보드와 함께 돌아가요.
  const keep = () => {
    const el = document.activeElement?.closest?.('[data-kb-restore]');
    kept = el ? { el, top: el.scrollTop } : null;
  };
  const giveBack = () => {
    const k = kept;
    kept = null;
    if (!k?.el.isConnected || k.el.scrollTop === k.top) return;
    k.el.scrollTo({ top: k.top, behavior: scrollBehavior() });
  };

  // still: 키보드는 이미 거기 있음(움직이지 않고 자리만 맞춰요)
  const move = (to, skip = null, still = false) => {
    if (!to && !height) return; // 이미 내려가는 것으로 맞췄음(keyboardLeaves): 움직이던 것이 끝까지 이어지게
    finish?.();
    clearTimeout(sheetTimer);
    finishSheets?.();
    finishSheets = null;
    clearTimeout(revealTimer);
    const again = revealDue && to > 0;
    revealDue = false;
    const from = height;
    if (!from || (byHand && to > from && inSight(from))) byHand = false; // 조금 굴려 칸이 아직 보이면, 높아진 키보드에 가리지 않게 다시 보여요
    if (to === from) { if (again) revealLater(KEYBOARD_MS + 30); return; }
    height = to;
    // 열린 시트는 예전에는 --kb 가 바뀌는 순간 한 번에 올라갔어요(키보드는 260ms 동안 올라오는데). 이제 키보드와 같은 시간·곡선으로 따라가요.
    const sheets = still || prefersReducedMotion() ? [] : sheetsOf(from, to, skip);
    root.style.setProperty('--kb', `${to}px`);
    root.classList.toggle('kb', to > 0);
    if (from === 0) { screen = document.activeElement?.closest?.('.screen') || null; keep(); }
    const p = partsOf(screen);
    const safe = (p?.dock?.closest('.layer.tabbed') && !p.dock.closest('.screen.pushed, [aria-modal="true"]') ? tabsProbe : probe).offsetHeight;
    const lift = (h) => (h > 0 ? Math.max(0, h - safe) : 0); // 키보드 높이 h 일 때 입력칸이 올라가는 거리
    const up = lift(to) - lift(from);
    openRoom(screen, p, up);
    fitList(p?.list, 0, () => window.dispatchEvent(new Event(KEYBOARD_EVENT))); // 입력칸이 먼저 커져도 맨 아래를 보던 중이면 끝에 맞춰요(여러 줄을 쓴 채 내리면 마지막 글이 입력칸 뒤로 갔어요)
    if (to === 0) { screen = null; restoreScroll(); giveBack(); }

    finishSheets = slideSheets(sheets, from, to);
    if (finishSheets) sheetTimer = setTimeout(() => { finishSheets?.(); finishSheets = null; }, KEYBOARD_MS);

    if (up > 0) fitList(p?.list, 0, () => makeRoom(up)); // 다 오르면 모자랄 자리를 움직이기 시작할 때 접어요(다 오른 뒤 한 번 더 바뀌지 않게)
    const shift = p?.list ? listShift(p.list, up) : 0;

    // 입력칸이 없는 화면이나 움직임 줄이기, 키보드가 이미 거기 있는 때: 배치만 바로 바꿉니다(바뀌는 곳은 키보드에 가려 보이지 않습니다).
    if (!p || !up || still || prefersReducedMotion()) {
      fitList(p?.list, up, () => fit(to));
      if (to > 0 && !byHand) revealLater(KEYBOARD_MS + 30); // 키보드가 다 올라온 뒤 한 번
      return;
    }

    if (up > 0) {
      // 올라갈 때: 지금 배치 그대로 transform 으로 키보드와 함께 올리고, 다 올라가면 배치를 바꾸고 transform 을 풉니다.
      place(p, up, shift, true);
      revealDue = !byHand;
      const t = setTimeout(() => { finish?.(); if (revealDue) revealLater(30); }, KEYBOARD_MS);
      finish = () => {
        clearTimeout(t);
        finish = null;
        fitList(p.list, up, () => { fit(to); clear(p); });
      };
      return;
    }

    // 내려갈 때: 배치를 먼저 바꾸고 transform 으로 원래 자리에 둔 뒤 키보드와 함께 내립니다.
    const went = fitList(p.list, up, () => fit(to)) ?? shift;
    place(p, -up, -went, false);
    void p.dock.offsetHeight; // 시작 자리를 먼저 그리게 합니다.
    place(p, 0, 0, true);
    if (again) revealLater(KEYBOARD_MS + 30);
    const t = setTimeout(() => finish?.(), KEYBOARD_MS);
    finish = () => {
      clearTimeout(t);
      finish = null;
      clear(p);
    };
  };

  leaves = (skip) => { if (!height) return; const was = height; move(0, skip); guessed = was; };

  // 키보드가 떠 있는 채로 다른 칸을 누른 경우
  const onFocusIn = () => {
    byHand = false;
    const was = guessed, at = document.activeElement;
    // 내려간다는 알림이 오기 전에 글 칸이 다시 초점을 얻음: 키보드는 그대로 떠 있고 iOS 는 높이를 다시 알려 주지 않기도 해, 입력칸이 키보드 뒤에 남아요
    if (was && !height && isTextField(at) && !at.closest('[inert]')) { guessed = 0; move(was, null, true); return; }
    if (height) revealLater(60);
  };
  document.addEventListener('focusin', onFocusIn);
  document.addEventListener('touchmove', onTouchMove, { passive: true });
  const onCompose = (e) => { composing = e.type === 'compositionstart'; };
  const COMPOSE = ['compositionstart', 'compositionend', 'focusout'];
  for (const type of COMPOSE) document.addEventListener(type, onCompose, true);

  const subs = [];
  let stopped = false;
  const listen = (name, fn) => {
    Keyboard.addListener(name, fn).then((s) => { if (stopped) s.remove(); else subs.push(s); }, () => {});
  };
  try {
    listen('keyboardWillShow', (info) => { guessed = 0; move(Math.max(0, Math.round(info?.keyboardHeight || 0))); });
    listen('keyboardWillHide', () => { guessed = 0; move(0); });
  } catch { /* 키보드 플러그인이 없는 곳(개발 화면) */ }

  return () => {
    stopped = true;
    leaves = () => {};
    clearTimeout(revealTimer);
    clearTimeout(sheetTimer);
    finishSheets?.();
    root.classList.remove('kb-ask');
    closeRoom();
    tellTextRoom({ kb: 0 });
    document.removeEventListener('focusin', onFocusIn);
    document.removeEventListener('touchmove', onTouchMove);
    for (const type of COMPOSE) document.removeEventListener(type, onCompose, true);
    composing = false;
    finish?.();
    subs.forEach((s) => s.remove());
    probe.remove();
    tabsProbe.remove();
  };
}

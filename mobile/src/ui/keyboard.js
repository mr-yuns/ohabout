// 화면 키보드 따라가기: 웹 화면 크기는 그대로 두고(capacitor.config.json 의 Keyboard resize 'none'), 키보드가 오르내리는 동안
// 입력칸과 대화 목록은 transform 으로만 키보드와 같은 시간·곡선에 맞춰 옮깁니다. 앱 아래를 비우는 배치(--kb-fit, mobile.css 의 .app)는
// 올라갈 때는 움직임이 끝난 뒤, 내려갈 때는 움직이기 전에 한 번만 바꿉니다(배치를 매 장면 바꾸면 긴 대화 목록을 매번 다시 그려 버벅입니다).
// 키보드 뒤로는 늘 앱 바탕이 깔려 있어 키보드 둥근 모서리 뒤가 검게 비지 않습니다.
import { Keyboard } from '@capacitor/keyboard';
import { prefersReducedMotion } from './motion.js';
import { isTextField } from './focusZoom.js';

export const KEYBOARD_MS = 260; // iOS 키보드가 오르내리는 시간
export const KEYBOARD_EASE = 'cubic-bezier(.38, .7, .125, 1)'; // iOS 키보드 움직임에 가까운 곡선
export const KEYBOARD_EVENT = 'ohabout-keyboard'; // 키보드 높이(--kb)가 바뀔 때 window 로 쏩니다(입력칸 높이 한도를 다시 맞추라는 신호)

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
function sheetsOf(from, to) {
  return [...document.querySelectorAll('body > .sheet-back:not(.covered)')].map((back) => {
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

// 아래에 입력칸이 붙은 화면(대화·내 AI·새 대화)의 움직일 부분
function partsOf(screen) {
  const dock = screen?.isConnected ? screen.querySelector(':scope > .composer, :scope > .dock-action, :scope > .ak-foot') : null;
  if (!dock) return null;
  const area = screen.querySelector(':scope > .msg-area');
  return { dock, area, list: area?.querySelector(':scope > .scroll') || null, float: area?.querySelector(':scope > .to-bottom') || null };
}

// 입력칸(과 맨 아래로 단추)을 up 만큼, 목록 내용을 listUp 만큼 위로 옮겨 둡니다. 목록은 제 칸 밖(머리줄·Mac 띠 위)으로 나가지 않게 자릅니다.
function place(p, up, listUp, animate) {
  const transition = animate ? `transform ${KEYBOARD_MS}ms ${KEYBOARD_EASE}` : 'none';
  for (const [el, y] of [[p.dock, up], [p.float, up], [p.list, listUp]]) {
    if (!el) continue;
    el.style.transition = transition;
    el.style.transform = y ? `translate3d(0, ${-y}px, 0)` : '';
  }
  if (p.area) p.area.style.overflow = 'hidden';
}

function clear(p) {
  for (const el of [p.dock, p.float, p.list]) {
    if (!el) continue;
    el.style.transition = '';
    el.style.transform = '';
  }
  if (p.area) p.area.style.overflow = '';
}

/** 키보드 이벤트를 듣기 시작합니다. 돌려준 함수로 그칩니다. */
export function followKeyboard() {
  const root = document.documentElement;
  // 아래 안전 영역(홈 막대 자리) 높이. 키보드가 뜨면 입력칸은 이만큼의 아래 여백을 내려놓습니다(mobile.css 의 .kb-fit).
  const probe = document.createElement('div');
  probe.className = 'kb-probe';
  probe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(probe);

  let height = 0; // 배치에 반영한 키보드 높이
  let screen = null; // 키보드를 올린 화면
  let finish = null; // 진행 중인 움직임을 바로 끝냅니다
  let finishSheets = null; // 진행 중인 시트 움직임을 바로 끝냅니다
  let sheetTimer = 0;
  let kept = null; // 키보드를 올리기 전 스크롤 자리 { el, top }: data-kb-restore 를 단 스크롤 요소(로그인 전 화면·처음 설정)만

  const fit = (h) => {
    root.style.setProperty('--kb-fit', `${h}px`);
    root.classList.toggle('kb-fit', h > 0);
  };

  let revealTimer = 0;
  // 대화 화면이 아닌 곳(홈 메모·설정·시트)의 글 입력칸이 키보드에 가렸으면 보이는 자리로 끌어옵니다. 대화 화면(.composer)은 위 transform 경로가 맡아요.
  const reveal = () => {
    const el = document.activeElement;
    if (!height || !isTextField(el) || partsOf(el.closest?.('.screen'))) return;
    const r = el.getBoundingClientRect();
    if (r.top >= 0 && r.bottom <= window.innerHeight - height - 8) return;
    el.scrollIntoView({ block: 'center' });
  };
  const revealLater = (ms) => { clearTimeout(revealTimer); revealTimer = setTimeout(reveal, ms); };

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
    k.el.scrollTo({ top: k.top, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  };

  const move = (to) => {
    finish?.();
    clearTimeout(sheetTimer);
    finishSheets?.();
    finishSheets = null;
    clearTimeout(revealTimer);
    const from = height;
    if (to === from) return;
    height = to;
    // 열린 시트는 예전에는 --kb 가 바뀌는 순간 한 번에 올라갔어요(키보드는 260ms 동안 올라오는데). 이제 키보드와 같은 시간·곡선으로 따라가요.
    const sheets = prefersReducedMotion() ? [] : sheetsOf(from, to);
    root.style.setProperty('--kb', `${to}px`);
    root.classList.toggle('kb', to > 0);
    window.dispatchEvent(new Event(KEYBOARD_EVENT));
    if (from === 0) { screen = document.activeElement?.closest?.('.screen') || null; keep(); }
    const p = partsOf(screen);
    if (to === 0) { screen = null; restoreScroll(); giveBack(); }

    finishSheets = slideSheets(sheets, from, to);
    if (finishSheets) sheetTimer = setTimeout(() => { finishSheets?.(); finishSheets = null; }, KEYBOARD_MS);

    const safe = probe.offsetHeight;
    const lift = (h) => (h > 0 ? Math.max(0, h - safe) : 0); // 키보드 높이 h 일 때 입력칸이 올라가는 거리
    const up = lift(to) - lift(from);
    const shift = p?.list ? listShift(p.list, up) : 0;

    // 입력칸이 없는 화면이나 움직임 줄이기: 배치만 바로 바꿉니다(바뀌는 곳은 키보드에 가려 보이지 않습니다).
    if (!p || !up || prefersReducedMotion()) {
      fit(to);
      if (shift) p.list.scrollTop += shift;
      if (!p && to > 0) revealLater(KEYBOARD_MS + 30); // 키보드가 다 올라온 뒤 한 번
      return;
    }

    if (up > 0) {
      // 올라갈 때: 지금 배치 그대로 transform 으로 키보드와 함께 올리고, 다 올라가면 배치를 바꾸고 transform 을 풉니다.
      place(p, up, shift, true);
      const t = setTimeout(() => finish?.(), KEYBOARD_MS);
      finish = () => {
        clearTimeout(t);
        finish = null;
        fit(to);
        clear(p);
        if (shift) p.list.scrollTop += shift;
      };
      return;
    }

    // 내려갈 때: 배치를 먼저 바꾸고 transform 으로 원래 자리에 둔 뒤 키보드와 함께 내립니다.
    fit(to);
    if (shift) p.list.scrollTop += shift;
    place(p, -up, -shift, false);
    void p.dock.offsetHeight; // 시작 자리를 먼저 그리게 합니다.
    place(p, 0, 0, true);
    const t = setTimeout(() => finish?.(), KEYBOARD_MS);
    finish = () => {
      clearTimeout(t);
      finish = null;
      clear(p);
    };
  };

  // 키보드가 떠 있는 채로 다른 칸을 누른 경우
  const onFocusIn = () => { if (height) revealLater(60); };
  document.addEventListener('focusin', onFocusIn);

  const subs = [];
  let stopped = false;
  const listen = (name, fn) => {
    Keyboard.addListener(name, fn).then((s) => { if (stopped) s.remove(); else subs.push(s); }, () => {});
  };
  try {
    listen('keyboardWillShow', (info) => move(Math.max(0, Math.round(info?.keyboardHeight || 0))));
    listen('keyboardWillHide', () => move(0));
  } catch { /* 키보드 플러그인이 없는 곳(개발 화면) */ }

  return () => {
    stopped = true;
    clearTimeout(revealTimer);
    clearTimeout(sheetTimer);
    finishSheets?.();
    document.removeEventListener('focusin', onFocusIn);
    finish?.();
    subs.forEach((s) => s.remove());
    probe.remove();
  };
}

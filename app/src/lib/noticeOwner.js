// 앱 맨 위 안내 띠(components/AppNotice.jsx)와 맨 위 대화상자(role=dialog aria-modal=true)를 함께 쓰게 해요(Mac·폰 같음).
// 설정·시트·밀려 들어온 화면처럼 aria-modal 창이 떠 있으면 화면 낭독기는 창 밖을 읽지 않고, Mac 의 포커스 가둠(ui.jsx useFocusTrap)도
// Tab 을 창 안에만 돌려요. 그런데 띠는 그 창 위에 그대로 보이고 눌리는 '↻ 새로고침' 한 곳이라(기준 A, ↻ 를 두 번 그리지 않음) 창 밖에 있으면
// 키보드·VoiceOver 로는 다시 시도할 수 없어요. 그래서 띠가 화면에서 맨 위에 보이면(창의 덮개가 가리지 않으면) 맨 위 창이 띠를 aria-owns 로 품어
// 낭독기가 창의 일부로(창의 맨 끝에) 읽게 하고, 가둠은 그 창이 품은 띠의 단추도 같은 자리(창 안 다음)에 Tab 차례로 넣어요(ui.jsx). 띠를 창 안으로 옮기지(portal) 않는 까닭:
// 띠 모양·자리(.app > .app-notice, 다른 화면의 keepOpen=".app-notice")가 바깥 자리에 매여 있어 옮기면 자리·겹침이 창마다 달라져요.
import { firstFocusTarget } from './tip.js';
export const NOTICE_ID = 'app-notice';
const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

const owns = (el) => (el.getAttribute('aria-owns') || '').split(/\s+/).filter(Boolean);
const setOwns = (el, ids) => { if (ids.length) el.setAttribute('aria-owns', ids.join(' ')); else el.removeAttribute('aria-owns'); };

/** 지금 맨 위(문서 순서로 마지막, 닫히는 중·inert 아님)의 aria-modal 창. */
export function topModal(doc = document) {
  return [...doc.querySelectorAll('[role="dialog"][aria-modal="true"]')].filter((el) => !el.closest('[inert]')).at(-1) || null;
}

/** 띠가 다른 것에 가리지 않고 보이는지(가운데 한 점이 띠 안). 화면 위치를 모르는 환경(시험)에서는 보인다고 봐요. */
export function noticeOnTop(band, doc = document) {
  const btn = band.querySelector('button') || band;
  const r = btn.getBoundingClientRect?.();
  if (!r || !r.width || typeof doc.elementFromPoint !== 'function') return true;
  const hit = doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return !hit || band.contains(hit);
}

/** 띠를 품을 창을 다시 정해요: 맨 위 창 하나만 품고, 다른 창의 표시는 지워요. 품은 창을 돌려줘요. */
export function syncNoticeOwner(doc = document) {
  const band = doc.getElementById(NOTICE_ID);
  const top = topModal(doc);
  const owner = band && top && !top.contains(band) && noticeOnTop(band, doc) ? top : null;
  for (const el of doc.querySelectorAll('[aria-owns]')) {
    const ids = owns(el);
    if (el !== owner && ids.includes(NOTICE_ID)) setOwns(el, ids.filter((id) => id !== NOTICE_ID));
  }
  if (owner && !owns(owner).includes(NOTICE_ID)) setOwns(owner, [...owns(owner), NOTICE_ID]);
  return owner;
}

/** 이 창(box)이 띠를 품고 있으면 그 띠(가둠이 Tab 차례에 넣을 곳), 아니면 null. */
export function ownedNotice(box, doc = document) {
  return owns(box).includes(NOTICE_ID) ? doc.getElementById(NOTICE_ID) : null;
}

/** 지금 띠를 품고 있는 창(없으면 null). */
export function noticeOwnerBox(doc = document) {
  return [...doc.querySelectorAll('[aria-owns]')].find((el) => owns(el).includes(NOTICE_ID)) || null;
}

/** 띠가 사라질 때 포커스가 띠 안이었으면 품던 창의 첫 칸(data-autofocus, 없으면 처음 보이는 칸, 없으면 창)으로 옮겨요. */
export function focusOwnerStart(box) {
  // 창이 열릴 때와 같은 규칙(lib/tip.js firstFocusTarget): data-autofocus, 없으면 닫기(×)·도움말(?) 아이콘을 뺀 첫 칸.
  const items = [...box.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null);
  const target = firstFocusTarget(items, box.querySelector('[data-autofocus]')) || box;
  target.focus?.({ preventScroll: true });
}

/**
 * 띠가 떠 있는 동안 창이 열리고 닫힐 때마다 다시 정해요. 돌려주는 함수로 멈추고 표시를 지워요.
 * 문서 전체의 넣고 빼기는 지켜보지 않아요(목록이 바뀔 때마다 깨지 않게). 대신 창이 열리고 닫힐 때 생기는 일만 봐요:
 * body 바로 아래에 창이 붙거나 떨어짐(Mac Modal·폰 Sheet 는 body 에 그림) · aria-modal·inert 가 바뀜(폰 시트·밀려 들어온 화면이 닫히는 중) ·
 * 포커스가 옮겨 감(창이 열리면 창 안으로, 닫히면 연 곳으로 돌아가요. Mac 설정처럼 앱 안에 그리는 창도 여기서 잡혀요).
 */
export function watchNoticeOwner(doc = document) {
  if (typeof doc?.querySelectorAll !== 'function' || typeof doc.getElementById !== 'function') return () => {};
  const win = doc.defaultView;
  const raf = win?.requestAnimationFrame ? (fn) => win.requestAnimationFrame(fn) : (fn) => setTimeout(fn, 16);
  const caf = win?.cancelAnimationFrame ? (id) => win.cancelAnimationFrame(id) : (id) => clearTimeout(id);
  let frame = 0;
  const later = () => { if (!frame) frame = raf(() => { frame = 0; syncNoticeOwner(doc); }); };
  syncNoticeOwner(doc);
  const Observer = win?.MutationObserver;
  const children = Observer ? new Observer(later) : null;
  const attrs = Observer ? new Observer(later) : null;
  children?.observe(doc.body, { childList: true });
  attrs?.observe(doc.body, { subtree: true, attributes: true, attributeFilter: ['aria-modal', 'inert'] });
  doc.addEventListener?.('focusin', later);
  return () => {
    children?.disconnect();
    attrs?.disconnect();
    doc.removeEventListener?.('focusin', later);
    if (frame) caf(frame);
    for (const el of doc.querySelectorAll('[aria-owns]')) {
      const ids = owns(el);
      if (ids.includes(NOTICE_ID)) setOwns(el, ids.filter((id) => id !== NOTICE_ID));
    }
  };
}

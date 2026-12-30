// 알림 줄(토스트)의 자리: 머리 아래에 띠(승인·Mac 꺼짐·실행할 Mac·사용 한도·공지)가 있으면 그 아래로 내려가요. 띠의 [보기] 같은 단추를 덮지 않게.
// 찾기 화면에서는 찾기 칸·거르기 칩·첫 줄 아래로, 위까지 올라온 시트에서는 제목 글자와 닫기 사이에 들어가면 제목 줄 가운데에, 아니면 제목 줄 아래에 떠요.
// 띠가 없는 화면은 mobile.css 의 --toast-top 그대로예요. 띠의 높이와 겹치는 줄 수가 화면마다 달라 실제 자리를 재요.
import { useLayoutEffect } from 'react';

const BANDS = '.ap-strip, .mac-banner, .ai-limit, .room-chips, .ms-bar, .side-title, .activity-chips, .settings-search, .ms-actions > li:first-child, .room-find-filters, .room-search-hits > li:first-child, .sheet-heading';
const GAP = 8;

/** 처음 자리(top)와 알림 줄 높이, 보이는 띠들의 { top, bottom } → 어느 띠와도 겹치지 않는 자리 */
export function belowBands(top, height, bands) {
  return [...bands].sort((a, b) => a.top - b.top).reduce((y, b) => (b.top < y + height && b.bottom + GAP > y ? b.bottom + GAP : y), top);
}

/** 알림 줄 { top(처음 자리), center(가로 가운데), width, height } 이 시트 제목 줄 { top, bottom, left(제목 글자의 끝), right(닫기의 시작), below(내용의 시작) }의 빈 가운데에 들어가면 그 세로 가운데, 아니면 null */
export function headSpot(t, head) {
  if (!head || head.top >= t.top + t.height) return null; // 시트가 알림 줄 자리까지 올라오지 않음
  const y = (head.top + head.bottom - t.height) / 2;
  const fits = t.center - t.width / 2 >= head.left + GAP && t.center + t.width / 2 <= head.right - GAP && y + t.height <= head.below;
  return fits ? y : null;
}

// 지금 맨 위 화면(그 안에 덮어 그린 화면이 있으면 그 화면, 시트가 열려 있으면 그 시트). 덮인 화면의 띠는 보이지 않으니 세지 않아요.
function topScreen() {
  const sheet = [...document.querySelectorAll('.sheet-back:not(.covered, .closing)')].at(-1);
  if (sheet) return sheet;
  const layer = document.querySelector('.layer.top');
  return [...(layer?.querySelectorAll('.screen.pushed:not([inert]), .search-screen') || [])].filter((s) => s.offsetHeight).at(-1) || layer;
}

// 움직이는 중(띠가 내려오는 m-drop, 시트가 올라오거나 끌리는 중)이면 그만큼 빼서 다 움직인 자리로 셈해요
const shift = (n) => (n ? new DOMMatrixReadOnly(getComputedStyle(n).transform).m42 : 0);

function headOf(sheet) {
  const row = sheet?.querySelector('.sheet-heading');
  if (!row?.offsetHeight) return null;
  const off = shift(row.closest('.sheet'));
  const [title, close] = [row.firstElementChild, row.querySelector('.sheet-cancel')];
  const words = document.createRange();
  words.selectNodeContents(title);
  const box = row.getBoundingClientRect();
  const next = [...row.parentNode.children].slice([...row.parentNode.children].indexOf(row) + 1).find((n) => n.offsetHeight);
  return {
    top: box.top - off, bottom: box.bottom - off, left: words.getBoundingClientRect().right, right: (close || row).getBoundingClientRect()[close ? 'left' : 'right'],
    below: next ? next.getBoundingClientRect().top - off : Infinity,
  };
}

function place(el) {
  const screen = topScreen();
  el.style.removeProperty('--toast-top');
  const bands = [...(screen?.querySelectorAll(BANDS) || [])].filter((b) => b.offsetHeight).map((b) => {
    const top = b.getBoundingClientRect().top - shift(b) - shift(b.closest('.sheet'));
    return { top, bottom: top + b.offsetHeight };
  });
  const top = el.offsetTop;
  const spot = headSpot({ top, center: el.offsetLeft, width: el.offsetWidth, height: el.offsetHeight }, headOf(screen));
  const y = Math.round(spot ?? belowBands(top, el.offsetHeight, bands));
  if (y !== top) el.style.setProperty('--toast-top', `${y}px`);
  return screen;
}

/** 알림 줄이 떠 있는 동안 자리를 맞춰요: 화면이 바뀌거나(다시 그려질 때마다) 띠가 생기고 사라져 본문 칸의 높이가 바뀌거나 시트가 열리고 닫히면 다시 재요. */
export function useToastPlace(ref) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    if (typeof ResizeObserver !== 'function') { place(el); return undefined; }
    let screen = null;
    const ro = new ResizeObserver(() => fit());
    const mo = new MutationObserver(() => fit());
    const fit = () => {
      const now = place(el);
      if (now === screen) return;
      screen = now;
      ro.disconnect();
      mo.disconnect();
      mo.observe(document.body, { childList: true }); // 시트는 body 바로 아래에 그려요
      const layer = document.querySelector('.layer.top');
      if (layer) mo.observe(layer, { childList: true }); // 덮여도 남는 시트(Sheet stay)는 화면 층 안에
      if (now?.matches('.sheet-back')) mo.observe(now, { attributes: true, attributeFilter: ['class'] }); // 닫히기 시작함(.closing)
      const body = now?.querySelector('.sheet, .msg-area, .scroll');
      if (body) ro.observe(body);
    };
    fit();
    return () => { ro.disconnect(); mo.disconnect(); };
  });
}

import { useEffect, useLayoutEffect, useRef } from 'react';
import { sessionDropZone } from './sessionDrop.js';
import { deskCompact, deskGeometry, dropRect } from './sessionGeometry.js';
import { deskDropZone, sameDeskLook, sessionDesk } from './sessionDesk.js';
import { behindDialog } from './modal.js';
import { tTable } from './tTable.js';

const labels = tTable('misc.drag', ['left', 'right', 'top', 'bottom', 'center', 'join', 'swap']);

const deskPreview = (desk, id, type, target, width, height, mins) => {
  const next = sessionDesk(desk, { type: 'drop', id, source: type, target });
  if (sameDeskLook(next, desk)) return null;
  const see = (w, h) => deskGeometry(next, w, h, mins(next));
  const at = next.panes.indexOf(id);
  return next.panes.length > desk.panes.length ? dropRect(see, at, width, height, desk.mostOf?.current?.(width, height)) : see(width, height).panes[at] || null;
};
const noMins = () => undefined;

// 포인터 이동은 드래그 표시만 갱신합니다. 대화와 PTY는 놓을 때 한 번 배치합니다.
// 대화 화면(ChatDesk)도 같은 끌어 놓기를 씁니다: zone 은 놓을 곳, geometry·preview 는 그 화면의 칸 계산,
// anyTabBar 면 칸마다 있는 탭 줄 어디에나 놓아 그 칸의 그 자리로 옮깁니다(onReorder 가 놓은 탭 줄을 받음).
// mins(책상 상태)는 칸마다 최소 너비(그리는 쪽과 같은 함수): 그린 칸 = 놓는 칸이 되게 지금 배치와 놓은 뒤의 배치를 모두 이 값으로 계산해요.
// zoneOf 는 포인터로 고른 자리(가장자리·가운데)를 그 화면의 규칙대로 바꿉니다(대화 화면: 빈 칸은 늘 가운데. 두 화면 모두 다른 칸에 보이던 탭을 가운데에 놓으면 '자리 바꾸기').
/** 탭 줄의 진짜 탭(.desk-tab-group)만, 왼쪽부터. 탭 줄에는 삽입선·고른 표시(slideThumb 의 <i>)도 붙어 있어 children 을 그대로 세면 자리가 하나씩 밀려요. */
export const tabGroupsOf = (bar) => [...bar.children].filter((el) => el.classList?.contains('desk-tab-group'));

/**
 * 탭 줄 안 커서 자리(cursor: 줄 왼쪽 끝부터의 px, 스크롤 포함)에 놓으면 몇 번째 자리(to)이고 삽입선(line)은 어디인지.
 * tabs: 끄는 탭을 뺀 탭들의 { left, width }(왼쪽부터). 탭 가운데를 넘으면 그 뒤 자리입니다.
 */
export function dropSlot(tabs, cursor) {
  let to = 0;
  let line = 0;
  for (const t of tabs) {
    line = t.left;
    if (cursor < line + t.width / 2) return { to, line };
    line += t.width;
    to += 1;
  }
  return { to, line };
}

// accepts(source): 이 화면이 맡을 출발점인지(채팅 책상과 에이전트 책상이 같은 뿌리 .app 에 함께 걸려도 끌기 하나를 한 화면만 맡게, data-drag-kind).
// 끄는 동안 뿌리에 data-drag-kind 를 적어 둡니다(다른 종류 책상 위에 놓을 수 없음을 CSS 로 알림).
const anySource = () => true;
export function useSessionDrag({ rootRef, desk, onDrop, onReorder, zone = '[data-session-drop-zone]', geometry = deskGeometry, mins = noMins, preview = deskPreview, zoneOf = deskDropZone, anyTabBar = false, accepts = anySource, listBar = '' }) {
  const latest = useRef(null);
  useLayoutEffect(() => { latest.current = { desk, onDrop, onReorder, geometry, mins, preview, zoneOf, accepts }; });
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !desk.visible) return;
    let drag = null;
    let frame = 0;
    let suppressClick = false;

    function finish() {
      cancelAnimationFrame(frame);
      frame = 0;
      if (!drag) return;
      const { pointerId, ghost, preview, orderMarker } = drag;
      drag = null;
      if (root.hasPointerCapture(pointerId)) root.releasePointerCapture(pointerId);
      ghost?.remove();
      preview?.remove();
      orderMarker?.remove();
      root.classList.remove('session-dragging');
      delete root.dataset.dragKind;
    }
    function down(e) {
      if (drag || !e.isPrimary || e.button !== 0 || e.ctrlKey || e.shiftKey || e.metaKey || e.altKey) return;
      suppressClick = false;
      const source = e.target.closest('[data-drag-source]');
      if (!source || e.defaultPrevented || !root.contains(source) || !latest.current.accepts(source)) return;
      const content = root.querySelector(zone);
      if (!content) return;
      // listBar: 목록 줄도 그 탭 줄에 놓아 그 자리의 탭으로 열 수 있게(탭 줄이 본문 밖 도구 줄에 있는 에이전트 책상)
      const tabBar = !anyTabBar && source.dataset.dragSource === 'tab' ? source.closest('[data-tab-drop-zone]') : !anyTabBar && listBar && source.dataset.dragSource === 'list' ? root.querySelector(listBar) : null;
      drag = { pointerId: e.pointerId, source, id: source.dataset.dragId, type: source.dataset.dragSource,
        startX: e.clientX, startY: e.clientY, content, tabBar };
    }
    // 지금 배치의 칸 사각형(그리는 쪽과 같은 계산). 배치나 크기가 바뀌었을 때만 다시 계산해요.
    function paneRects() {
      const desk = latest.current.desk;
      const { clientWidth: width, clientHeight: height } = drag.content;
      if (drag.state !== desk || drag.width !== width || drag.height !== height) {
        drag.geometry = latest.current.geometry(desk, width, height, latest.current.mins(desk));
        drag.state = desk;
        drag.width = width;
        drag.height = height;
        drag.target = null;
      }
      return drag.geometry.panes;
    }
    function showPreview(rect, zone) {
      Object.assign(drag.preview.style, { left: rect.x + 'px', top: rect.y + 'px', width: rect.width + 'px', height: rect.height + 'px' });
      drag.preview.dataset.label = labels[zone];
      drag.rect = rect;
    }
    // 자리 글은 따라다니는 이름표(포인터 오른쪽 아래)에 가리지 않게 자리의 반대쪽 반에 둬요(WorkDrop 과 같음).
    function placeLabel() {
      if (!drag.rect || !drag.preview.dataset.zone) return;
      const y = drag.y - drag.content.getBoundingClientRect().top + drag.content.scrollTop - drag.rect.y;
      drag.preview.dataset.labelAt = y > drag.rect.height / 2 ? 'top' : 'bottom';
    }
    // 다른 칸의 탭 줄 위: 삽입선과 함께 그 칸 전체에 '이 칸의 탭으로 넣기'(본문 가운데의 '자리 바꾸기'와 구분되게). 자기 칸의 탭 줄은 차례만 바꾸니 삽입선만.
    function previewBar(bar) {
      const rect = anyTabBar && !bar.contains(drag.source) ? paneRects()[Number(bar.dataset.pane)] : null;
      if (rect) showPreview(rect, 'join');
      drag.preview.dataset.zone = rect ? 'join' : '';
      drag.target = null;
    }
    function targetAt(x, y) {
      const viewport = drag.content;
      const rect = viewport.getBoundingClientRect();
      const desk = latest.current.desk;
      const width = viewport.clientWidth;
      const height = viewport.clientHeight;
      const compact = deskCompact(desk.mostOf?.current?.(width, height)?.width || width); // 창이 넓어지면 좌우로 나눌 수 있는 좁은 책상도 좌우 자리를 내요
      const cx = x - rect.left;
      const cy = y - rect.top;
      const hide = () => { drag.preview.dataset.zone = ''; drag.target = null; return null; };
      if (cx < 0 || cy < 0 || cx >= width || cy >= height) return hide();
      const px = cx + viewport.scrollLeft;
      const py = cy + viewport.scrollTop;
      const rects = paneRects();
      const pane = rects.findIndex(r => px >= r.x && py >= r.y && px < r.x + r.width && py < r.y + r.height);
      if (pane < 0) return hide();
      const leaf = rects[pane];
      const asked = latest.current.zoneOf(desk, pane, sessionDropZone(leaf.width, leaf.height, px - leaf.x, py - leaf.y, compact), drag.id);
      if (drag.target?.pane !== pane || drag.asked !== asked) {
        // 이미 보이던 탭을 옮길 때에는 원래 칸이 합쳐집니다. 실제 드롭과 같은 연산으로 미리 봅니다.
        const see = target => latest.current.preview(desk, drag.id, drag.type, target, width, height, latest.current.mins);
        let target = { pane, zone: asked };
        let result = see(target);
        // 나누면 칸이 책상 밖으로 밀리는 자리(tight)는 나누지 않고 그 칸의 가운데에 놓는 것으로 봐요(이미 보이던 대화면 자리 바꾸기, 아니면 그 칸의 탭).
        if (result?.tight) {
          target = { pane, zone: latest.current.zoneOf(desk, pane, 'center', drag.id) };
          result = see(target);
        }
        if (!result) return hide();
        showPreview(result, target.zone);
        drag.target = target;
        drag.asked = asked;
      }
      drag.preview.dataset.zone = drag.target.zone;
      return drag.target;
    }
    // 포인터 위치와 스크롤을 함께 읽어 삽입선과 실제 놓을 순서를 같은 방식으로 계산합니다.
    // 칸마다 탭 줄이 있으면(anyTabBar) 포인터 아래의 탭 줄을 고르고, 삽입선을 그 줄로 옮깁니다.
    function barAt(x, y) {
      const inside = bar => { const b = bar.getBoundingClientRect(); return x >= b.left && x < b.right && y >= b.top && y < b.bottom; };
      const bar = [...drag.content.querySelectorAll('[data-tab-drop-zone]')].find(inside) || null;
      if (bar && drag.orderMarker.parentElement !== bar) bar.append(drag.orderMarker);
      drag.tabBar = bar;
      return bar;
    }
    function tabIndexAt(x, y) {
      const bar = anyTabBar ? barAt(x, y) : drag.tabBar;
      if (!bar) { if (drag.orderMarker) drag.orderMarker.hidden = true; return null; }
      const bounds = bar.getBoundingClientRect();
      const inside = x >= bounds.left && x < bounds.right && y >= bounds.top && y < bounds.bottom;
      drag.orderMarker.hidden = !inside;
      if (!inside) return null;
      const cursor = x - bounds.left + bar.scrollLeft;
      // 진짜 탭만 셉니다: 삽입선(orderMarker)·고른 표시(.slide-thumb, 줄 끝이 아니라 중간에 끼어 있을 수 있음)·끄는 탭 자신은 빼요.
      const tabs = tabGroupsOf(bar).filter((group) => !group.contains(drag.source)).map((group) => ({ left: group.offsetLeft, width: group.offsetWidth }));
      const { to, line } = dropSlot(tabs, cursor);
      const visibleLine = Math.max(bar.scrollLeft, Math.min(line, bar.scrollLeft + bar.clientWidth - 2));
      drag.orderMarker.style.transform = `translateX(${visibleLine}px)`;
      return to;
    }
    function paint() {
      frame = 0;
      if (!drag?.ghost) return;
      const x = Math.max(4, Math.min(drag.x + 12, window.innerWidth - drag.ghostWidth - 4));
      const y = Math.max(4, Math.min(drag.y + 12, window.innerHeight - drag.ghostHeight - 4));
      drag.ghost.style.transform = `translate3d(${x}px,${y}px,0)`;
      const tabIndex = tabIndexAt(drag.x, drag.y);
      if (tabIndex !== null) previewBar(drag.tabBar);
      else targetAt(drag.x, drag.y);
      placeLabel();
      // 탭 줄과 본문 모두 포인터가 가장자리에 머무는 동안 계속 스크롤합니다.
      const view = tabIndex === null ? drag.content : drag.tabBar;
      const r = view.getBoundingClientRect();
      if (drag.x < r.left || drag.x >= r.right || drag.y < r.top || drag.y >= r.bottom) return;
      const speed = (at, end) => Math.max(0, at - (end - 24)) / 3 - Math.max(0, 24 - at) / 3;
      const prevX = view.scrollLeft, prevY = view.scrollTop;
      view.scrollBy(speed(drag.x - r.left, view.clientWidth), tabIndex === null ? speed(drag.y - r.top, view.clientHeight) : 0);
      if (view.scrollLeft !== prevX || view.scrollTop !== prevY) frame = requestAnimationFrame(paint);
    }
    function move(e) {
      if (!drag || e.pointerId !== drag.pointerId) return;
      // 끄는 사이 창(승인 요청·알림으로 연 창 등)이 열려 끌던 줄을 덮으면 끌기를 그만둡니다(끌기 표시·놓을 자리가 창 위에 남지 않게).
      if (behindDialog(drag.source)) { finish(); return; }
      if (!drag.ghost) {
        if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 7) return;
        suppressClick = true;
        if (latest.current.desk.zoomedId) latest.current.desk.exitZoom();
        root.setPointerCapture(e.pointerId);
        root.classList.add('session-dragging');
        if (drag.source.dataset.dragKind) root.dataset.dragKind = drag.source.dataset.dragKind;
        drag.ghost = document.createElement('div');
        drag.ghost.className = 'session-drag-ghost';
        drag.ghost.textContent = drag.source.dataset.dragLabel;
        drag.ghost.setAttribute('aria-hidden', 'true');
        document.body.append(drag.ghost);
        drag.ghostWidth = drag.ghost.offsetWidth;
        drag.ghostHeight = drag.ghost.offsetHeight;
        if (drag.tabBar || anyTabBar) {
          drag.orderMarker = document.createElement('i');
          drag.orderMarker.className = 'session-tab-drop-marker';
          drag.orderMarker.hidden = true;
          drag.orderMarker.setAttribute('aria-hidden', 'true');
          (drag.tabBar || drag.content).append(drag.orderMarker);
        }
        drag.preview = document.createElement('div');
        drag.preview.className = 'session-drop-preview';
        drag.preview.setAttribute('aria-hidden', 'true');
        drag.content.querySelector('[data-desk-canvas]').append(drag.preview);
      }
      e.preventDefault();
      drag.x = e.clientX;
      drag.y = e.clientY;
      if (!frame) frame = requestAnimationFrame(paint);
    }
    function up(e) {
      if (!drag || e.pointerId !== drag.pointerId) return;
      const { id, type, ghost } = drag;
      const to = ghost ? tabIndexAt(e.clientX, e.clientY) : null;
      const bar = drag.tabBar;
      const target = ghost && to === null && targetAt(e.clientX, e.clientY);
      finish();
      if (to !== null) latest.current.onReorder(id, to, bar, type);
      else if (target) latest.current.onDrop(id, type, target);
    }
    function cancelPointer(e) { if (e.pointerId === drag?.pointerId) finish(); }
    function cancelKey(e) {
      if (drag && e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        finish();
        root.dispatchEvent(new Event('session-drag-cancel')); // 다른 책상 위에 그린 자리 바꾸기도 함께 그만두게(WorkDrop)
      }
    }
    function click(e) {
      if (suppressClick && e.detail > 0) {
        suppressClick = false;
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    }
    root.addEventListener('pointerdown', down);
    root.addEventListener('click', click, true);
    root.addEventListener('lostpointercapture', cancelPointer);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancelPointer);
    window.addEventListener('blur', finish);
    window.addEventListener('keydown', cancelKey, true);
    return () => {
      finish();
      root.removeEventListener('pointerdown', down);
      root.removeEventListener('click', click, true);
      root.removeEventListener('lostpointercapture', cancelPointer);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancelPointer);
      window.removeEventListener('blur', finish);
      window.removeEventListener('keydown', cancelKey, true);
    };
  }, [rootRef, desk.visible, zone, anyTabBar, listBar]);
}

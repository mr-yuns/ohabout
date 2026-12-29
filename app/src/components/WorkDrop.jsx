import { useEffect, useLayoutEffect, useRef } from 'react';
import { dragOwner, swapBox, workDropZone } from '../lib/workspace.js';
import { behindDialog } from '../lib/modal.js';
import { roomKind } from '../../core/roomTerms.mjs';
import { t } from '../../core/i18n/index.mjs';
import '../workspace-layout.css';

// 작업 공간에 놓기(한 작업 공간, lib/workspace.js): 끄는 목록 줄의 종류(data-drag-kind)에 맞는 책상이 숨어 있을 때만 맡아요
// (보이면 그 책상의 끌기 훅 useSessionDrag 가 그 안에서 분할·탭으로 엶). 놓을 곳은 지금 보이는 책상 위:
// 왼쪽·오른쪽 1/3 이면 그쪽에 나란히(좌우), 가운데 기둥의 위·아래 30% 면 위·아래에 나란히(상하), 가운데 40% 면 그 대화로 바꿔 보기.
// 그 방향으로 둘 수 없으면(allow) 그 자리는 없어요. 끄는 동안 놓을 자리를 화면 위에 그려 보여요.
// 두 책상이 나란히 보일 때 한쪽의 탭을 다른 쪽 위로 끌어다 놓으면 두 책상의 자리를 바꿔요(swap: 끌기 표시와 끈 뒤 클릭 막기는 그 탭의 책상이 이미 하므로 놓을 자리만 그림).
// 고스트·Esc·끈 뒤 클릭 막기는 useSessionDrag 와 같아요. 실제 마우스 입력(포인터 이벤트)만 받아요.
const SIDE_KEY = { left: 'misc.work.sideLeft', right: 'misc.work.sideRight', top: 'misc.work.sideTop', bottom: 'misc.work.sideBottom' };
// 끄는 줄이 방이면 그 종류로(data-drag-dm '1' 다이렉트 메시지·'0' 채널, 없으면 종류 없는 말, core/roomTerms.mjs)
const centerLabel = (kind, dm) => (kind === 'chat' ? t('misc.work.switchRoom', { kind: roomKind(dm === '1' ? true : dm === '0' ? false : null) }) : t('misc.work.switchWork'));

// allow: { columns, rows } 그 방향으로 두 책상을 놓을 수 있는지(App 의 canPair: 좌우는 너비, 상하는 높이)
export default function WorkDrop({ rootRef, chatShown, agentShown, allow = { columns: true, rows: true }, onDrop }) {
  const latest = useRef(null);
  useLayoutEffect(() => { latest.current = { chatShown, agentShown, allow, onDrop }; });
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    let drag = null;
    let frame = 0;
    let suppressClick = false;

    const desk = () => root.querySelector(':scope > .chat-desk:not([hidden])') || root.querySelector(':scope > .home-workarea:not([hidden])');
    function finish() {
      cancelAnimationFrame(frame);
      frame = 0;
      if (!drag) return;
      const { pointerId, ghost, preview, swap } = drag;
      drag = null;
      if (!swap && root.hasPointerCapture(pointerId)) root.releasePointerCapture(pointerId);
      ghost?.remove();
      preview?.remove();
      root.classList.remove('work-dragging', 'work-swapping');
    }
    function down(e) {
      if (drag || !e.isPrimary || e.button !== 0 || e.ctrlKey || e.shiftKey || e.metaKey || e.altKey) return;
      suppressClick = false;
      const source = e.target.closest('[data-drag-source][data-drag-kind]');
      if (!source || e.defaultPrevented || !root.contains(source)) return;
      const kind = source.dataset.dragKind;
      const { chatShown: chat, agentShown: agent } = latest.current;
      const swap = source.dataset.dragSource === 'tab' && chat && agent;
      if (!swap && (source.dataset.dragSource !== 'list' || dragOwner({ kind, chatShown: chat, agentShown: agent }) !== 'work')) return;
      drag = { pointerId: e.pointerId, source, swap, kind, id: source.dataset.dragId, startX: e.clientX, startY: e.clientY, zone: null };
    }
    // 자리 바꾸기: 포인터가 다른 쪽 책상 위에 있는지와, 바꾼 뒤 끄는 쪽이 놓일 자리(각 책상은 자기 크기를 지킴, workReduce 의 swap)
    function swapAt(x, y) {
      const [mine, other] = (drag.kind === 'chat' ? ['.chat-desk', '.home-workarea'] : ['.home-workarea', '.chat-desk']).map((c) => root.querySelector(`:scope > ${c}:not([hidden])`)?.getBoundingClientRect());
      const box = swapBox(mine, other, x, y);
      return { zone: box && 'swap', box };
    }
    // 포인터 아래 놓을 자리: 보이는 책상의 카드 사각형(오른쪽·아래 8px 틈 제외) 안에서 다섯 자리. 둘 수 없는 방향의 자리는 없어요.
    function zoneAt(x, y) {
      if (drag.swap) return swapAt(x, y);
      const el = desk();
      if (!el) return { zone: null, box: null };
      const r = el.getBoundingClientRect();
      const box = { left: r.left, top: r.top, width: r.width - 8, height: r.height - 8 };
      // 책상 안 본문(채팅 칸·에이전트 대화)의 상자: 탭 줄이 있는 칸의 .chat-pane-main 은 display: contents 라 상자가 없어 .chat-pane-body 로 재고, 탭 줄이 없는 빈 칸은 .chat-pane-main 이 상자예요.
      // 바깥쪽 1/3 까지를 가장자리로: 옆 칸(작업 공간·대화 정보)이 열려 있어도 본문 오른쪽에서 나란히가 돼요.
      const mains = [...el.querySelectorAll('.chat-pane-body, .chat-pane-main:not(:has(> .chat-tabbar)), .desk-view:not([hidden]) .solo-chat')].map((m) => m.getBoundingClientRect()).filter((m) => m.width > 0);
      // 본문이 여럿(분할)이면 맨 왼쪽·맨 오른쪽 본문 기준
      const edges = mains.length ? {
        left: Math.min(...mains.map((m) => m.left)) + Math.min(...mains.map((m) => m.width)) / 3 - box.left,
        right: box.left + box.width - (Math.max(...mains.map((m) => m.right)) - Math.min(...mains.map((m) => m.width)) / 3),
      } : null;
      const zone = workDropZone(box.width, box.height, x - box.left, y - box.top, edges, latest.current.allow);
      return { zone, box };
    }
    function paint() {
      frame = 0;
      if (!drag?.preview) return;
      if (drag.ghost) {
        const gx = Math.max(4, Math.min(drag.x + 12, window.innerWidth - drag.ghostWidth - 4));
        const gy = Math.max(4, Math.min(drag.y + 12, window.innerHeight - drag.ghostHeight - 4));
        drag.ghost.style.transform = `translate3d(${gx}px,${gy}px,0)`;
      }
      const { zone, box } = zoneAt(drag.x, drag.y);
      drag.zone = zone;
      const p = drag.preview;
      p.hidden = !box;
      if (!box) { p.dataset.zone = ''; return; }
      // 자리를 찾기 전에도 놓을 수 있는 책상 전체를 옅게 보여 줘요(data-zone="").
      const half = Math.round(box.width / 2);
      const halfH = Math.round(box.height / 2);
      const rect = zone === 'left' ? { ...box, width: half } : zone === 'right' ? { ...box, left: box.left + box.width - half, width: half }
        : zone === 'top' ? { ...box, height: halfH } : zone === 'bottom' ? { ...box, top: box.top + box.height - halfH, height: halfH } : box;
      Object.assign(p.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
      p.dataset.zone = zone || '';
      p.dataset.label = zone ? (zone === 'swap' ? t('misc.work.swap') : zone === 'center' ? centerLabel(drag.kind, drag.source.dataset.dragDm) : t(SIDE_KEY[zone])) : '';
      // 자리 글은 따라다니는 이름표(포인터 오른쪽 아래)에 가리지 않게, 포인터가 자리의 아래쪽 반에 있으면 위쪽에, 위쪽 반이면 아래쪽에 둬요.
      p.dataset.labelAt = drag.y > rect.top + rect.height / 2 ? 'top' : 'bottom';
    }
    function move(e) {
      if (!drag || e.pointerId !== drag.pointerId) return;
      if (behindDialog(drag.source)) { finish(); return; }
      if (!drag.preview) {
        if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 7) return;
        if (drag.swap) root.classList.add('work-swapping');
        else {
          suppressClick = true;
          root.setPointerCapture(e.pointerId);
          root.classList.add('work-dragging');
          drag.ghost = document.createElement('div');
          drag.ghost.className = 'session-drag-ghost';
          drag.ghost.textContent = drag.source.dataset.dragLabel;
          drag.ghost.setAttribute('aria-hidden', 'true');
          document.body.append(drag.ghost);
          drag.ghostWidth = drag.ghost.offsetWidth;
          drag.ghostHeight = drag.ghost.offsetHeight;
        }
        drag.preview = document.createElement('div');
        drag.preview.className = 'work-drop-preview';
        drag.preview.dataset.zone = '';
        drag.preview.hidden = drag.swap;
        drag.preview.setAttribute('aria-hidden', 'true');
        document.body.append(drag.preview);
      }
      e.preventDefault();
      drag.x = e.clientX;
      drag.y = e.clientY;
      if (!frame) frame = requestAnimationFrame(paint);
    }
    function up(e) {
      if (!drag || e.pointerId !== drag.pointerId) return;
      const started = !!drag.preview;
      const { kind, id } = drag;
      const zone = started ? zoneAt(e.clientX, e.clientY).zone : null;
      finish();
      if (zone) latest.current.onDrop(kind, id, zone);
    }
    function cancelPointer(e) { if (e.pointerId === drag?.pointerId) finish(); }
    function cancelKey(e) {
      if (drag?.ghost && e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); finish(); } // 자리 바꾸기(swap)는 그 탭의 책상이 Esc 를 받아 session-drag-cancel 로 알려요
    }
    function click(e) {
      if (suppressClick && e.detail > 0) { suppressClick = false; e.preventDefault(); e.stopImmediatePropagation(); }
    }
    root.addEventListener('pointerdown', down);
    root.addEventListener('click', click, true);
    root.addEventListener('lostpointercapture', cancelPointer);
    root.addEventListener('session-drag-cancel', finish);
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
      root.removeEventListener('session-drag-cancel', finish);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancelPointer);
      window.removeEventListener('blur', finish);
      window.removeEventListener('keydown', cancelKey, true);
    };
  }, [rootRef]);
  return null;
}

import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStableCallback } from '../lib/useStableCallback.js';
import '../chatDesk.css';
import { Avatar, Empty, Icon, IconButton, LoadFail, LoadingText, Menu, MenuItem, RoomTile } from '../ui.jsx';
import { focusOrWait } from '../lib/focusReturn.js';
import { topModal } from '../lib/noticeOwner.js';
import { ErrorBoundary } from '../ErrorBoundary.jsx';
import ChatPreview from './ChatPreview.jsx';
import HiddenDesk, { WorkMenuItems } from './HiddenDesk.jsx';
import { chatDropPreview, chatDropZone, chatGeometry, chatLeaves } from '../lib/chatDesk.js';
import { splitRatio } from '../lib/sessionTree.js';
import { pressThrough } from '../lib/pressThrough.js';
import { ARROW, canvasStyle, deskBox, deskCompact, neighborPane, PANE_LOW } from '../lib/sessionGeometry.js';
import { coverMode, PANE_GAPS } from '../lib/layout.js';
import { useSessionDrag } from '../lib/useSessionDrag.js';
import { useArrivals } from '../lib/arrivals.js';
import { useFlip } from '../lib/listMotion.js';
import { useSlideThumb } from '../lib/slideThumb.js';
import { revealTab, watchEdgeFade, watchTabGrow, watchTabRoom } from '../lib/edgeFade.js';
import { roomKind } from '../../core/roomTerms.mjs';
import { useT } from '../lib/i18n.jsx';

// 대화 화면의 탭·분할(작업 화면의 SessionDesk 와 같은 모양·끌어 놓기·나눔선).
// 포커스 칸의 보이는 대화만 실제 대화(live: App 이 그리는 Room)이고, 다른 칸은 그 대화의 마지막 모습을 읽기 전용으로 보입니다(ChatPreview).
// 다른 칸을 누르면 그 칸이 포커스가 되어 그 칸의 대화가 실제 대화로 바뀝니다.
// 칸마다 [대화 | 그 대화의 옆 칸(내 AI·대화 정보)]: 포커스 칸은 App 이 그리는 옆 칸(livePanels, 스레드 포함), 다른 칸은 previewPanels 가 그 대화의 것을 그립니다.
// 열린 대화가 하나도 없으면(나누지 않은 빈 칸) 탭 줄 없이 App 의 "열린 대화가 없어요" 안내(live)를 그리고, 그 위에도 끌어다 놓을 수 있습니다.
export function focusChatInput() {
  requestAnimationFrame(() => {
    if (document.querySelector('[aria-modal="true"], [role="menu"]')) return;
    const pane = document.querySelector('.chat-pane[data-current="true"]');
    const target = pane?.querySelector('textarea.composer-input:not(:disabled), .chat-blank .btn');
    (target || pane?.querySelector('[role="tab"][aria-selected="true"]'))?.focus({ preventScroll: true });
  });
}

// 채팅 줄·탭만 받아요(에이전트 줄·탭은 에이전트 책상이 받음, 같은 뿌리 .app).
const chatDrag = (source) => source.dataset.dragKind === 'chat';
const dropPreview = (desk, id, type, target, width, height, mins) => chatDropPreview(desk, Number(id), target, width, height, mins, desk.mostOf.current?.(width, height));
// 미리보기 칸의 옆 칸과 그 칸의 옆 칸 단추, 칸 밖에 뜬 메뉴·확인 창을 누를 때는 칸을 포커스로 바꾸지 않습니다.
// 읽고 굴리고 접고 펼치기는 미리보기 그대로 하고, 실제 대화가 필요한 일(글 위치로 가기·스레드·대화 설정 등)은 그 일이 먼저 칸을 포커스로 바꿉니다.
const keepsFocus = (e) => !e.currentTarget.contains(e.target) || !!e.target.closest?.('[data-pane-keep]');

// 칸마다 보이는 탭이 탭 줄 밖에 있으면 그 줄만 가로로 굴려 보이게 합니다.
const shownTab = (bar) => bar.querySelector('[role="tab"][aria-selected="true"]')?.closest('.desk-tab-group');
const revealChat = (bar) => revealTab(bar, shownTab(bar));
// 탭 줄(ref 콜백): 끝 흐림과, 줄 폭이 바뀔 때 고른 탭 보이게
const watchTabs = (bar) => {
  const stops = [watchEdgeFade(bar), watchTabRoom(bar, revealChat)];
  return () => stops.forEach((stop) => stop());
};

// 한 작업 공간(lib/workspace.js): active 는 채팅 책상에 포커스가 있는지(없으면 모든 칸이 미리보기, 에이전트 책상과 나란히 놓였을 때),
// hidden 은 작업 공간에서 숨었는지(늘 그려 두고 숨겨, 오가도 다시 만들지 않음). onActivate: 이 책상을 누르면 포커스를 이쪽으로.
// work: App 의 작업 공간 조작(숨은 에이전트 대화 표시·분할 메뉴의 옆에 놓기·자리 바꾸기·숨기기).
// behind: 겹쳐 연 목록이 이 책상 위에 떠 있는 동안(App floating) 누르거나 Tab 으로 들어올 수 없어요.
// strips: 채팅만 보는데 실제 칸이 없을 때의 알림 띠(App chatStrips). 포커스 칸이 비어 있으면 그 칸의 머리 줄 자리 아래에 그려요.
export default function ChatDesk({ behind = false, strips = null, spaceNameOf = null, knownOf = null, online = null, active = true, hidden = false, onActivate = null, work = null, desk, act, visible, appRef, rows, currentId, live, livePanels = null, liveOverlay = 0, previewPanels, previewChat = null, sidesOf, onSide, onFocusWidth, mins = null, minsOf, user, views, entryOf, linkPreview, zoomed, onZoom, canReopen, onReopen, onNew, onNewDm, onListDrop, previewFailed, onRetryPreview  = null, cover = null, listHidden = false, onListUnfold = null }) {
  const { t } = useT();
  const leaves = chatLeaves(desk);
  const split = leaves.length > 1;
  const content = useRef(null);
  const [size, setSize] = useState({ width: 1, height: 1 });
  // 칸이 많아 캔버스를 옆으로 굴린 만큼(겹쳐 뜬 옆 칸의 왼쪽 한계를 캔버스가 아니라 보이는 영역 기준으로 잡아요, --pane-x)
  const [scrollX, setScrollX] = useState(0);
  const [dragResize, setDragResize] = useState(null);
  const [menu, setMenu] = useState(null); // { anchor, pid }
  useLayoutEffect(() => {
    const el = content.current;
    if (!el) return undefined;
    const measure = (entries) => { // 소수 px 칸에서 캔버스가 넘쳐 스크롤 막대가 깜빡이지 않게(lib/sessionGeometry.js deskBox)
      const { width, height } = deskBox(el, entries?.[entries.length - 1]);
      if (width && height) setSize((cur) => (cur.width === width && cur.height === height ? cur : { width, height }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const compact = deskCompact(size.width);
  // 칸마다 최소 너비(App 이 정함: 본문 + 열어 둔 옆 칸, lib/layout.js chatPaneMin). 값이 같으면 같은 객체를 써서 칸 계산을 다시 하지 않아요.
  const minKey = mins ? `${mins.minWidths.join(',')}|${mins.baseWidths.join(',')}|${mins.prefer}` : '';
  const paneMins = useMemo(() => mins, [minKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const geometry = useMemo(() => chatGeometry(desk, size.width, size.height, { compact, resize: dragResize, ...paneMins }), [desk, size, compact, dragResize, paneMins]);
  // 이 책상의 최소 너비를 작업 공간에 알려요(칸마다 여백·테두리를 이미 가짐): 두 책상 사이 경계가 이보다 좁히지 않아요(lib/workspace.js pairMins).
  const reportMin = work?.reportMin;
  // 창의 최소 크기도 이 값으로 정해요(lib/windowNeed.js): 옆 칸까지·포커스 칸의 옆 칸만·본문만의 너비와, 위아래로 나눈 칸들의 높이.
  const { fullWidth: full, keptWidth: kept, baseWidth: base, roomy, snug, bare, tall } = geometry;
  useLayoutEffect(() => {
    reportMin?.('chat', { full, kept, base, roomy, snug, bare, tall, solo: !split });
  }, [full, kept, base, roomy, snug, bare, tall, split, reportMin]);
  const zoomedPid = zoomed && split ? desk.focus : null;
  const canvas = canvasStyle(zoomedPid ? size : geometry, size);
  const focusIndex = leaves.indexOf(desk.focus);
  // 포커스 칸의 너비를 App 에 알립니다(그 칸 안에 놓는 내 AI·대화 정보·스레드의 배치를 그 너비로 계산, lib/layout.js paneArea). 재기 전에는 0.
  const focusWidth = size.width > 1 ? Math.round((zoomedPid ? size : geometry.panes[focusIndex])?.width || 0) : 0;
  // 책상 전체 너비도 함께 알려요(나란히 놓였을 때 칸이 좁으면 책상 기준으로 옆 칸을 겹쳐 띄움, lib/layout.js overWidth).
  useLayoutEffect(() => { onFocusWidth?.(focusWidth, size.width > 1 ? size.width : 0); }, [focusWidth, size.width, onFocusWidth]);
  const parentPath = geometry.panes[focusIndex]?.path.slice(0, -1);
  const parent = geometry.dividers.find((d) => d.path === parentPath);
  // 포커스 칸이 화면 밖(칸이 많아 캔버스가 넓어짐)이면 보이게 굴립니다.
  useLayoutEffect(() => {
    content.current?.querySelector(`[data-chat-pane="${focusIndex}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [focusIndex, zoomedPid, leaves.length]);
  // 탭이나 칸이 바뀌면 바로, 탭 줄 폭이 바뀌면 배치가 끝난 뒤(위 watchTabs)에 고른 탭을 보이게 해요.
  useLayoutEffect(() => { content.current?.querySelectorAll('.chat-tabs').forEach(revealChat); }, [desk, zoomedPid]);
  useLayoutEffect(() => {
    const stops = [...(content.current?.querySelectorAll('.chat-tabs') || [])].map((bar) => watchTabGrow(bar, shownTab(bar)));
    return () => stops.forEach((stop) => stop());
  }, [desk, zoomedPid]);
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  // 탭 움직임(motion.css 의 탭 줄): 그린 뒤에 새로 연 탭은 살짝 떠오르고(lib/arrivals.js 로 새 탭만 가림), 닫거나 옮기면 옆 탭이 새 자리로 미끄러집니다(useFlip).
  const tabArrival = useArrivals(leaves.flatMap((pid) => desk.panes[pid].tabs.map((room) => `${pid}:${room}`)), true);
  useFlip(content, '.desk-tab-group[data-flip]', 'data-flip', undefined, visible);
  // 포커스 칸의 고른 탭 알약 바탕은 칸마다 탭 줄 안에서 미끄러져 옮겨 가요(lib/slideThumb.js). 포커스가 없는 칸의 고른 탭은 제 바탕(.displayed)을 그대로 써요.
  useSlideThumb(content, { box: '.chat-tabs', item: '.desk-tab-group.current', variant: 'pill' }); // 고른 탭의 알약 바탕(shell.css)
  const kindOf = (room) => byId.get(room) || entryOf(room)?.snap?.room || knownOf?.(room) || null; // 글의 "채널"/"다이렉트 메시지"(core/roomTerms.mjs). knownOf: 방 목록을 받지 못했을 때 이 Mac 이 아는 방(lib/useKnownRooms.js)
  const nameOf = (room) => byId.get(room)?.title || entryOf(room)?.snap?.room?.title || knownOf?.(room)?.title || t('chat.desk.unnamed', { kind: roomKind(kindOf(room)) || '' });
  const focusPane = (pid) => { if (pid !== desk.focus) act({ type: 'focus', pane: pid }); if (!active) onActivate?.(); };
  // 미리보기 칸의 입력칸 자리(ComposerShell)를 눌렀는지: 누른 자리로 봐요(입력칸 모양은 inert 라 눌린 대상이 되지 않아요).
  const onShell = (e) => {
    const r = e.currentTarget.querySelector('[data-composer-shell]')?.getBoundingClientRect();
    return !!r && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  };
  // 그 칸이 실제 대화가 된 뒤 실제 입력칸에 커서를 둬요(쓰던 글 끝). 실제 대화가 그려질 때까지 몇 프레임 기다려요.
  const caretInto = (index) => {
    let tries = 0;
    const step = () => {
      const input = content.current?.querySelector(`.chat-pane[data-chat-pane="${index}"][data-current="true"] textarea.composer-input:not(:disabled)`);
      if (input && !input.closest('[data-composer-shell]')) {
        input.setSelectionRange?.(input.value.length, input.value.length);
        focusOrWait(input, topModal(), { preventScroll: true }); // 그 대화의 질문 창이 떠 있으면 그 창이 닫힐 때
        return;
      }
      if (++tries < 30) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };
  const closeTab = (room) => { act({ type: 'close', room, remember: true }); focusChatInput(); };
  // 탭 닫기·칸 나누기 단추(IconButton memo)에 탭·칸마다 늘 같은 처리 함수를 넘겨요(부르면 마지막 closeTab 을 불러요).
  const closeLatest = useStableCallback(closeTab);
  const handlers = useRef(new Map());
  const handlerOf = (key, make) => { let f = handlers.current.get(key); if (!f) { f = make(); handlers.current.set(key, f); } return f; };
  const closeOf = (room) => handlerOf(`close:${room}`, () => () => closeLatest(room));
  const splitMenuOf = (pid) => handlerOf(`split:${pid}`, () => (e) => setMenu({ anchor: e.currentTarget, pid }));

  // 끌어 놓기: 탭(칸 사이 옮기기·가장자리에 놓아 나누기)과 왼쪽 대화 목록의 줄. 작업 화면과 같은 훅·미리보기를 씁니다.
  // 창을 넓히거나 목록을 접으면 이 책상이 가질 수 있는 가장 큰 크기(끌어 놓기의 판단, lib/useSessionDrag.js)
  const mostOf = useRef(null);
  mostOf.current = work?.mostOf ? (width, height) => work.mostOf('chat', width, height) : null;
  const canCols = !compact || !deskCompact(mostOf.current?.(size.width, size.height).width || 0); // 좁아도 창이 넓어질 수 있으면 좌우로 나눌 수 있어요
  const dragDesk = useMemo(() => ({ ...desk, visible, zoomedId: zoomedPid, mostOf, exitZoom: () => onZoom(false) }), [desk, visible, zoomedPid, onZoom]);
  useSessionDrag({
    rootRef: appRef, desk: dragDesk, zone: '[data-chat-drop-zone]', geometry: chatGeometry, mins: minsOf, preview: dropPreview, zoneOf: chatDropZone, anyTabBar: true, accepts: chatDrag,
    onDrop: (id, source, target) => {
      const room = Number(id);
      if (source === 'list') onListDrop(room, target);
      else act({ type: 'drop', room, target });
      focusChatInput();
    },
    onReorder: (id, to, bar, source) => {
      const room = Number(id);
      const target = { pane: Number(bar?.dataset.pane), zone: 'center', index: to };
      if (source === 'list') onListDrop(room, target);
      else act({ type: 'drop', room, target });
      focusChatInput();
    },
  });

  const pointerRatio = (e, divider) => {
    const box = e.currentTarget.parentElement.getBoundingClientRect();
    const horizontal = divider.direction === 'columns';
    const distance = horizontal ? e.clientX - box.left - divider.bounds.x : e.clientY - box.top - divider.bounds.y;
    const gap = horizontal ? divider.width : divider.height;
    const span = horizontal ? divider.bounds.width : divider.bounds.height;
    return splitRatio((distance - gap / 2) / Math.max(1, span - gap));
  };
  // 탭에서 ←→·Home·End 는 같은 칸의 탭 사이를 옮기고, Delete(Mac 의 delete 키는 Backspace)는 그 탭을 닫습니다(작업 화면과 같게).
  const tabKey = (e, pid, i) => {
    const tabs = desk.panes[pid].tabs;
    if ((e.key === 'Delete' || e.key === 'Backspace') && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      closeTab(tabs[i]);
      return;
    }
    const next = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    const room = tabs[(next + tabs.length) % tabs.length];
    act({ type: 'select', pane: pid, room });
    requestAnimationFrame(() => document.getElementById(`chat-tab-${room}`)?.focus());
  };

  function paneBody(pid, focused, blank, width = 0) {
    const pane = desk.panes[pid];
    if (blank) return live;
    if (pane.active == null) {
      return (
        <div className="desk-empty chat-blank">
          {pid === desk.focus && strips}
          {/* 가운데 빈 화면은 에이전트 책상과 같은 Empty 하나(Mac 보고 #18). 목록을 접어 두었으면 '목록을 펼쳐' 안내와 [목록 펼치기] 단추(MF-02, lib/emptyPane.js 빈 화면과 같은 단추) */}
          <Empty icon={<Icon.Chat size={22} />} title={split ? t('chat.desk.blankSplit') : t('chat.desk.blank')} desc={listHidden ? t('chat.desk.blankHintHidden') : t('chat.desk.blankHint')}
            primary={{ label: <><Icon.Plus size={14} />{t('chat.desk.newChannel')}</>, onClick: onNew }}
            secondary={[{ label: <><Icon.Chat size={14} />{t('chat.desk.newDm')}</>, onClick: onNewDm },
              listHidden && onListUnfold ? { label: <><Icon.SidebarLeft size={14} />{t('nav.app.listUnfold')}</>, onClick: onListUnfold } : null]} />
        </div>
      );
    }
    if (focused) return live;
    const entry = entryOf(pane.active);
    if (!entry?.snap) {
      // 몇 번 다시 받아도 안 되면(연결 문제) 끝없이 기다리지 않고 다시 불러오기를 보입니다.
      if (previewFailed(pane.active)) {
        return (
          <LoadFail key={pane.active} onRetry={() => onRetryPreview(pane.active)} />
        );
      }
      return <div className="chat-preview-wait" role="status"><LoadingText text={t('chat.desk.loading', { kind: roomKind(kindOf(pane.active)) || '', name: nameOf(pane.active) })} /></div>;
    }
    const sides = sidesOf(pane.active, width); // 옆 칸을 그리지 않는 좁은 칸이면 단추도 안 눌린 모양(App)
    return <ChatPreview key={pane.active} snap={entry.snap} user={user} views={views} linkPreview={linkPreview} title={nameOf(pane.active)} info={byId.get(pane.active) || null} online={online} spaceName={spaceNameOf?.(entry.snap.room) || ''}
      aiOn={sides.ai} infoOn={sides.info} onPanel={() => onSide(pane.active, width)} {...(previewChat?.(pane.active) || {})} />; /* 칸 너비: 옆 칸을 나란히 놓을 자리가 없으면 App 이 칸을 실제 채팅으로 바꿔 잠깐 겹쳐 띄움 */
  }
  // 칸의 옆 칸: 포커스 칸은 App 의 것(지금 대화가 보일 때만), 다른 칸은 그 칸에 보이는 대화의 것(미리보기를 받은 뒤)
  function paneSides(pid, focused, width) {
    const pane = desk.panes[pid];
    if (pane.active == null) return null;
    if (focused) return livePanels;
    return entryOf(pane.active)?.snap ? previewPanels(pane.active, width) : null;
  }
  // 좁은 칸(data-narrow, lib/layout.js coverMode)에서 옆 칸이 본문을 덮는 동안은 뒤 본문에 탭 이동·화면 읽기가 닿지 않게 합니다(inert + aria-hidden). 옆 칸을 닫으면 풀어요.
  // 탭 줄은 덮이지 않으니 그대로 쓸 수 있어요(다른 탭으로 가기·끌기·나누기).
  useLayoutEffect(() => {
    content.current?.querySelectorAll('.chat-pane').forEach((paneEl) => {
      const body = paneEl.querySelector(':scope > .chat-pane-main > .chat-pane-body');
      if (!body) return;
      const covered = !!paneEl.dataset.narrow && !!paneEl.querySelector(paneEl.dataset.narrow === 'all' ? ':scope > .pane' : ':scope > .pane.float');
      body.toggleAttribute('inert', covered);
      if (covered) body.setAttribute('aria-hidden', 'true'); else body.removeAttribute('aria-hidden');
    });
  });

  // 분할 메뉴의 [옆 칸과 자리 바꾸기]: 이 칸에 보이는 대화와 맞닿은 칸(오른쪽 → 왼쪽 → 아래 → 위)의 대화를 서로 바꿔요.
  const swapWith = menu && split && desk.panes[menu.pid]?.active != null ? neighborPane(geometry.panes, leaves.indexOf(menu.pid)) : null;

  return (
    <section className="chat-desk" aria-label={t('chat.desk.aria')} data-drop-note={t('misc.work.onlyChat')} hidden={hidden || undefined} inert={behind || undefined}>
      {/* cover: 책상 자리를 덮는 목록 화면(스레드·북마크, App chatCover). 아래 칸은 그대로 두고 그 위에 그려요. */}
      {cover && <div className="chat-desk-cover">{cover}</div>}
      <div className="desk-content chat-desk-content" ref={content} inert={cover ? true : undefined} data-chat-drop-zone onScroll={(e) => { if (e.target === e.currentTarget) setScrollX(e.currentTarget.scrollLeft); }}>
        <div className="desk-canvas" data-desk-canvas style={canvas}>
          {leaves.map((pid, index) => {
            const rect = zoomedPid ? (pid === zoomedPid ? { x: 0, y: 0, ...size } : null) : geometry.panes[index];
            if (!rect) return null;
            const pane = desk.panes[pid];
            const focused = active && pid === desk.focus;
            const blank = !split && !pane.tabs.length;
            const inner = Math.max(0, rect.width - PANE_GAPS); // 옆 칸 배치를 정할 카드 안 너비(칸 여백·테두리를 뺌, lib/layout.js paneArea 와 같음)
            return (
              <div key={pid} className={`chat-pane${split || work?.both ? ' split' : ''}${focused && (split || work?.both) ? ' focused' : ''}`} data-chat-pane={index} data-current={focused}
                data-narrow={coverMode(inner, split || !!work?.both)} data-low={rect.height < PANE_LOW || undefined} data-top={rect.y === 0 || undefined} data-corner={(rect.x === 0 && rect.y === 0) || undefined}
                style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height, '--ovl-w': `${focused ? liveOverlay : 0}px`, '--pane-x': `${rect.x - scrollX}px`, '--pane-w': `${rect.width}px` }}
                onPointerDownCapture={(e) => {
                  if (keepsFocus(e)) return;
                  const toInput = !focused && onShell(e);
                  const pressed = !focused && pressThrough(e, () => content.current?.querySelector(`.chat-pane[data-chat-pane="${index}"][data-current="true"]`)); // 머리·공지 줄과 입력칸 도구 줄의 단추는 한 번에(MSP-12, MA5b-31)
                  focusPane(pid);
                  if (toInput && !pressed) { e.preventDefault(); caretInto(index); }
                }} onFocusCapture={(e) => { if (!keepsFocus(e)) focusPane(pid); }}>
                <div className="chat-pane-main">
                  {/* 빈 책상(열린 채팅 없음)에도 숨은 에이전트 대화 표시를 둬요(탭 줄이 없으니 칸 오른쪽 위에) */}
                  {blank && pid === leaves[leaves.length - 1] && work?.hidden && <div className="hidden-desk-float"><HiddenDesk work={work} own="chat" /></div>}
                  {!blank && <div className="chat-tabbar">
                    <div ref={watchTabs} className="chat-tabs" role="tablist" aria-label={split ? t('chat.desk.tabsOf', { n: index + 1 }) : t('chat.desk.tabs')} data-tab-drop-zone data-pane={index}>
                      {pane.tabs.map((room, i) => {
                        const row = byId.get(room);
                        const name = nameOf(room);
                        const face = row?.dm || entryOf(room)?.snap?.room?.dm || (knownOf?.(room)?.dm?.userId ? knownOf(room).dm : null);
                        const shown = pane.active === room;
                        const previewTab = pane.preview === room; // 미리보기 탭(U-039): 이름만 흐린 색, 두 번 누르면 고정
                        const isLive = shown && focused && currentId === room;
                        const unread = !isLive && row?.joined ? row.unread || 0 : 0;
                        const unreadText = t('chat.desk.unread', { n: unread });
                        return (
                          <div key={room} role="presentation" className={`desk-tab-group chat-tab${shown && focused ? ' current' : shown ? ' displayed' : ''}${previewTab ? ' preview' : ''}${tabArrival(`${pid}:${room}`) ? ' tab-enter' : ''}`} data-flip={`${pid}:${room}`}>
                            <button type="button" role="tab" id={`chat-tab-${room}`} aria-selected={shown} data-drag-source="tab" data-drag-kind="chat" data-drag-id={room} data-drag-label={name}
                              title={[unread ? `${name} · ${unreadText}` : name, focused && i < 9 ? `⌘${i + 1}` : ''].filter(Boolean).join(' · ')} tabIndex={shown || (pane.active == null && i === 0) ? 0 : -1}
                              onClick={() => { act({ type: 'select', pane: pid, room }); focusChatInput(); }} onDoubleClick={previewTab ? () => act({ type: 'pin', room }) : undefined} onKeyDown={(e) => tabKey(e, pid, i)}>
                              {face
                                ? <Avatar id={face.userId} name={name} size="xs" />
                                : <RoomTile id={room} title={name} size={16} />}
                              <span className="desk-tab-name">{name}</span>
                              {unread > 0 && <small className="chat-tab-badge" aria-label={unreadText}>{unread > 99 ? '99+' : unread}</small>}
                            </button>
                            <IconButton label={t('chat.desk.closeTab', { name })} tabIndex={-1} onClick={closeOf(room)}><Icon.Close size={12} /></IconButton>
                          </div>
                        );
                      })}
                    </div>
                    {pid === leaves[leaves.length - 1] && <HiddenDesk work={work} own="chat" />}
                    <IconButton label={split ? t('chat.desk.changeSplit') : t('chat.desk.split')} aria-haspopup="menu" aria-expanded={menu?.pid === pid} onClick={splitMenuOf(pid)}><Icon.Split size={16} /></IconButton>
                  </div>}
                  <div className="chat-pane-body">
                    <ErrorBoundary where="chat-pane" resetKey={`${pid}:${pane.active}:${focused}`}>{paneBody(pid, focused, blank, inner)}</ErrorBoundary>
                  </div>
                </div>
                {paneSides(pid, focused, inner)}
              </div>
            );
          })}
          {!zoomedPid && geometry.dividers.map((divider) => (
            <div key={`divider-${divider.path}`} data-desk-branch={divider.path} className={`desk-divider ${divider.direction === 'columns' ? 'cols' : 'rows'}`} role="separator" tabIndex={0}
              style={{ left: divider.x, top: divider.y, width: divider.width, height: divider.height }}
              aria-label={t('chat.desk.resize')} aria-orientation={divider.direction === 'columns' ? 'vertical' : 'horizontal'}
              aria-valuemin={Math.round(divider.minRatio * 100)} aria-valuemax={Math.round(divider.maxRatio * 100)} aria-valuenow={Math.round(divider.ratio * 100)}
              onDoubleClick={() => act({ type: 'resize', ratio: 0.5, path: divider.path })} onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); e.preventDefault(); }}
              onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) setDragResize({ path: divider.path, ratio: pointerRatio(e, divider) }); }}
              onPointerUp={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) { act({ type: 'resize', ratio: pointerRatio(e, divider), path: divider.path }); e.currentTarget.releasePointerCapture(e.pointerId); } setDragResize(null); }}
              onPointerCancel={() => setDragResize(null)} onLostPointerCapture={() => setDragResize(null)}
              onKeyDown={(e) => {
                const delta = { ArrowLeft: -0.04, ArrowRight: 0.04, ArrowUp: -0.04, ArrowDown: 0.04 }[e.key];
                if (!delta || (divider.direction === 'columns' ? !['ArrowLeft', 'ArrowRight'].includes(e.key) : !['ArrowUp', 'ArrowDown'].includes(e.key))) return;
                e.preventDefault();
                act({ type: 'resize', ratio: divider.ratio + delta, path: divider.path });
              }} />
          ))}
        </div>
      </div>
      {menu && visible && (
        <Menu anchor={menu.anchor} align="right" width={210} onClose={() => setMenu(null)}>
          <MenuItem hint="⌘D" disabled={!canCols} onClick={() => { setMenu(null); act({ type: 'split', direction: 'columns', pane: menu.pid }); focusChatInput(); }}>{t('chat.desk.splitCols')}</MenuItem>
          <MenuItem hint="⌘⇧D" onClick={() => { setMenu(null); act({ type: 'split', direction: 'rows', pane: menu.pid }); focusChatInput(); }}>{t('chat.desk.splitRows')}</MenuItem>
          {parent && !compact && menu.pid === desk.focus && (
            <MenuItem onClick={() => { setMenu(null); act({ type: 'orient', direction: parent.direction === 'rows' ? 'columns' : 'rows' }); }}>
              {parent.direction === 'rows' ? t('chat.desk.toCols') : t('chat.desk.toRows')}
            </MenuItem>
          )}
          {swapWith && <MenuItem hint={`⌘⌥⇧${ARROW[swapWith.direction]}`} onClick={() => { setMenu(null); act({ type: 'swap', from: menu.pid, pane: leaves[swapWith.pane] }); focusChatInput(); }}>{t('chat.desk.swap')}</MenuItem>}
          {swapWith && <MenuItem onClick={() => { setMenu(null); act({ type: 'drop', room: desk.panes[menu.pid].active, target: { pane: swapWith.pane, zone: 'join' } }); focusChatInput(); }}>{t('chat.desk.joinNext')}</MenuItem>}
          {split && <MenuItem hint="⌘⌥0" onClick={() => { setMenu(null); if (parent) act({ type: 'resize', ratio: 0.5, path: parent.path }); }}>{t('chat.desk.equal')}</MenuItem>}
          {split && <MenuItem hint="⌘⇧↵" onClick={() => { setMenu(null); onZoom(!zoomed); focusChatInput(); }}>{zoomedPid ? t('chat.desk.unzoom') : t('chat.desk.zoom')}</MenuItem>}
          {split && <MenuItem hint="⌘⌥↵" onClick={() => { setMenu(null); act({ type: 'unsplit', pane: menu.pid }); focusChatInput(); }}>{t('chat.desk.unsplit')}</MenuItem>}
          {canReopen && <MenuItem hint="⌘⇧T" onClick={() => { setMenu(null); onReopen(); }}>{t('chat.desk.reopen')}</MenuItem>}
          <WorkMenuItems work={work} kind="chat" close={() => setMenu(null)} />
        </Menu>
      )}
    </section>
  );
}

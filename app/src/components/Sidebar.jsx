import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { sameProps } from '../lib/sameProps.js';
import { Avatar, CountBadge, FailRow, Icon, IconButton, LoadFail, Menu, MenuItem, MoreRow, RoomTile, SlideGroup, WorkSpin } from '../ui.jsx';
import { ROOM_SORTS, readAllTargets, readRoomSort, sortRooms, writeRoomSort } from '../lib/roomSort.js';
import ListHead from './ListHead.jsx';
import { useListSwap } from '../lib/listSwap.js';
import RoomMenu from './RoomMenu.jsx';
import { SpaceTile } from './SpaceSwitcher.jsx';
import { foldKey, foldedBadge, liveGroupUnread, spaceGroups, visibleInSpace } from '../lib/spaceGroups.js';
import { nearListEnd, wheelGesture } from '../lib/roomFeed.js';
import { freezeOrder } from '../lib/roomCache.js';
import { ALL_GROUP, filterByGroup, groupLists, groupUnread } from '../lib/chatGroups.js';
import { groupsForList, homeSections, kindIndex, listGroupSel, roomKind } from '../lib/navLists.js';
import { agentIconOf } from '../lib/agentCatalog.js';
import AgentIcon from './AgentIcon.jsx';
import { mentionCount, roomMarks } from '../lib/aiRooms.js';
import { useAnyUnsent, useUnsent } from '../lib/unsentMarks.js';
import '../ui/unsentMark.css';
import { onListAnimEnd, useFlip } from '../lib/listMotion.js';
import { useArrivals } from '../lib/arrivals.js';
import { useSlideThumb } from '../lib/slideThumb.js';
import { Fold } from '../lib/fold.jsx';
import { useT } from '../lib/i18n.jsx';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import { useBusyHold } from '../lib/busyBar.js';
import { edgeFade } from '../lib/edgeFade.js';
import PullRefresh from './PullRefresh.jsx';
import { num } from '../lib/format.js';

// 즐겨찾는 그룹: 목록 맨 위 칩 줄(전체 · ☆ 이름 · 안 읽은 수 · +). 누르면 그 그룹의 방만 보이고, 고른 칩을 다시 누르거나 '전체'를 누르면 전체로 돌아갑니다.
// 채널 목록과 다이렉트 메시지 목록에 따로 보이고(lib/navLists.js groupsForList), 각 목록에서는 그 종류의 방만 세고 보여요(kind: 'channel' | 'dm').
// 칩을 오른쪽 클릭하면 이름 바꾸기·방 고르기·그룹 지우기 메뉴가 열려요. 맨 끝 [+] 칩으로 새 그룹을 만듭니다.
// [+]는 옆으로 미는 칩 줄 밖 오른쪽에 둬요: 칩이 많아 줄이 넘쳐도 늘 보여요(그룹 만들기는 이 단추 하나뿐, MF-05).
const GroupRows = memo(function GroupRows({ groups, rooms, selected, onSelect, onCreate, onAction, kind = 'channel' }) {
  const { t } = useT();
  const [menu, setMenu] = useState(null); // { id, anchor }
  const pressed = useRef(''); // 방금 눌러 고른 칩: 폴더 그림을 두 번 빠르게 누르면 둘째 누름은 그 자리에 막 나타난 ⋯ 에 닿아요
  const all = selected === ALL_GROUP || !groups.some((g) => g.id === selected);
  // 칩 줄이 넘치면 가로로 밀어 보고, 가려진 쪽 끝을 흐리게 해요(U-038).
  const strip = useRef(null);
  const [fade, setFade] = useState('');
  useEffect(() => {
    const el = strip.current;
    if (!el) return undefined;
    const measure = () => setFade(edgeFade(el)); // 탭 줄과 같은 판단(글 방향 기준 start·end, 오른쪽에서 왼쪽으로 쓰는 언어도)
    el.addEventListener('scroll', measure, { passive: true });
    // 처음 한 번도 크기 알림이 불러요(배치가 끝난 뒤). 여기서 바로 재면 목록을 펴는 첫 장면에 배치를 한 번 더 해요.
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    if (ro) ro.observe(el);
    else measure();
    return () => { el.removeEventListener('scroll', measure); ro?.disconnect(); };
  }, [groups.length]);
  // 고른 칩이 줄 밖(가려진 쪽)에 있으면 보이게 옆으로 밀어요.
  useEffect(() => {
    strip.current?.querySelector('.c-gchip.on')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [selected]);
  return (
    <div className="c-groups-row">
      <SlideGroup ref={strip} className="side-groups c-groups" item=".c-gchip.on" data-fade={fade || undefined} role="group" aria-label={t('nav.group.label')}>
        <button type="button" className={`c-gchip${all ? ' on' : ''}`} aria-pressed={all} onClick={() => onSelect(ALL_GROUP)}>{t('nav.allGroups')}</button>
        {groups.map((g) => {
          const n = groupUnread(rooms, g);
          const on = selected === g.id;
          const open = menu?.id === g.id;
          // ⋯ 는 고른 칩에만: 고르지 않은 칩은 어디를 눌러도 그 그룹이 열려요(Chrome 의 좁은 탭처럼). 오른쪽 클릭은 칩 어디서나(⋯ 위에서도) 같은 메뉴예요.
          return (
            <span key={g.id} className={`c-gchip-wrap${open ? ' menu-open' : ''}`} onContextMenu={(e) => { e.preventDefault(); setMenu({ id: g.id, anchor: e.currentTarget.firstElementChild }); }}>
              <button type="button" className={`c-gchip side-group${on ? ' on' : ''}`} aria-pressed={on} title={on ? t('nav.group.again', { name: g.name }) : g.name} onClick={() => { pressed.current = on ? '' : g.id; onSelect(on ? ALL_GROUP : g.id); }}>
                <Icon.Folder size={12} /><span className="c-gname">{g.name}</span>
                {n > 0 && <b aria-label={t('nav.group.unread', { n })}>{n > 99 ? '99+' : n}</b>}
              </button>
              {on && <button type="button" className="c-gmore" aria-label={t('chat.desk.groupMore', { name: g.name })} title={t('chat.desk.groupMore', { name: g.name })} aria-haspopup="menu" aria-expanded={open}
                onClick={(e) => { const again = e.detail > 1 && pressed.current === g.id; if (!again) { pressed.current = ''; setMenu(open ? null : { id: g.id, anchor: e.currentTarget }); } }}><Icon.More size={12} /></button>}
            </span>
          );
        })}
        {menu && (
          <Menu anchor={menu.anchor} onClose={() => setMenu(null)} width={210}>
            <MenuItem icon={<Icon.Edit size={16} />} onClick={() => { const id = menu.id; setMenu(null); onAction(id, 'rename'); }}>{t('solo.menu.rename')}</MenuItem>
            <MenuItem icon={<Icon.CheckAll size={16} />} onClick={() => { const id = menu.id; setMenu(null); onAction(id, 'pick'); }}>{t(`nav.group.${kind}.pick`)}</MenuItem>
            <hr />
            <MenuItem icon={<Icon.Trash size={16} />} danger onClick={() => { const id = menu.id; setMenu(null); onAction(id, 'delete'); }}>{t('nav.group.delete')}</MenuItem>
          </Menu>
        )}
      </SlideGroup>
      <button type="button" className="c-gchip add side-group-add" aria-label={t('nav.group.create')} title={t('nav.group.create')} onClick={onCreate}><Icon.Plus size={12} /></button>
    </div>
  );
}, sameProps);

// 목록 맨 위 바로 가기 '스레드·북마크'(U-038): 채널 줄과 다르게 보이도록 패널 머리 아래 조용한 칩 두 개를 한 줄에.
// 스레드는 새 답글이 있는 스레드 수를 칩 안 숫자로 보여요(누르면 하는 일은 그대로: 스레드·북마크 창을 엶).
function QuickRows({ quick }) {
  const { t } = useT();
  return (
    <div className="c-quick" role="group" aria-label={t('nav.quick.label')}>
      <button type="button" className="c-qr c-qchip" onClick={quick.onThreads} title={quick.threadN > 0 ? t('nav.quick.newReplies') : undefined}>
        <Icon.Reply size={14} /><span className="c-qchip-label">{t('nav.quick.threads')}</span>
        {quick.threadN > 0 && <span className="c-qcount" aria-label={t('nav.quick.newReplies')}>{quick.threadN}</span>}
      </button>
      {quick.onBookmarks && (
        <button type="button" className="c-qr c-qchip" onClick={quick.onBookmarks}>
          <Icon.Bookmark size={14} /><span className="c-qchip-label">{t('chat.bookmarks.title')}</span>
        </button>
      )}
    </div>
  );
}

// 접은 묶음 안에 보내지 못한 글이 있는 방이 있으면 묶음 줄에 같은 느낌표를 보여요(펴면 그 방 줄에만).
function FoldedUnsent({ rooms }) {
  const { t } = useT();
  return useAnyUnsent(rooms.map((r) => r.id)) ? <i className="unsent-mark" role="img" aria-label={t('ai.rooms.unsentInside')} title={t('ai.rooms.unsentInside')}>!</i> : null;
}

// 묶음 머리: 펼침 화살표 · (별) · 이름 · 개수. 누르면 그 묶음을 접고 펴요.
// rooms: 접었을 때만 이 묶음의 방(보내지 못한 글 표시).
// onAdd: 묶음 머리 오른쪽의 새로 만들기(+, 워크스페이스 묶음용). addLabel·addKeys 는 그 단추 이름과 단축키 안내.
const SecLabel = memo(function SecLabel({ star = false, label, n, rooms = null, open, onToggle, onAdd = null, addLabel = '', addKeys = '' }) {
  return (
    <div className={`side-label c-lab${open ? '' : ' folded'}`}>
      <button type="button" className="c-labb" aria-expanded={open} onClick={onToggle}>
        <Icon.Chevron open={open} size={11} />{star && <Icon.Star size={11} filled />}<span>{label}</span>{n != null && <span className="c-labn">{num(n)}</span>}{rooms && <FoldedUnsent rooms={rooms} />}
      </button>
      {onAdd && <button type="button" className="side-label-add" aria-label={addLabel} title={addKeys ? `${addLabel} ${addKeys}` : addLabel} {...(addKeys ? { 'aria-keyshortcuts': 'Meta+N' } : {})} onClick={onAdd}><Icon.Plus size={14} /></button>}
    </div>
  );
}, sameProps);

// 방 한 줄. 마우스를 올리면 오른쪽에 ⋯ 가 나오고, 오른쪽 클릭으로도 같은 메뉴가 열립니다.
// memo(lib/sameProps.js): 다른 방에 글이 와서 목록이 다시 그려져도 이 방의 값이 같으면 다시 그리지 않아요(App 이 처리 함수를 늘 같게 넘김).
const RoomRow = memo(function RoomRow({ r, user, active, online, ai, draft, onSelect, onRoomAction, beside = false, enter = null }) {
  const { t } = useT();
  const [menu, setMenu] = useState(null);
  const unread = r.joined ? r.unread : 0;
  // 한 줄에 붙는 표시는 둘까지: 보내지 못한 글 > 확인 대기 > 나를 부름 > 내 AI 작업 중 > 쓰던 글(lib/aiRooms.js roomMarks)
  const unsent = useUnsent(r.id);
  const open = (pin) => onSelect(r.id, { pin, thread: unsent.thread }); // 보내지 못한 것이 답글뿐이면 그 스레드까지 열어요
  const marks = roomMarks({ ai, mentions: mentionCount(r), draft, active, unsent });
  // 안 읽은 수가 그린 뒤에 생기면 배지가 톡 나타나고(.badge.pop), 수가 바뀌면 숫자가 아래에서 올라와요(.num.tick, interact.css). 처음 그릴 때(목록을 다시 열 때)는 움직이지 않습니다.
  const firstUnread = useRef(unread);
  const moved = useRef(false);
  if (unread !== firstUnread.current) moved.current = true; // 한 번 바뀐 뒤에는 처음 수로 돌아와도 움직임(3→0→3)
  const tick = moved.current;
  return (
    <div className={`room-row-wrap${menu ? ' menu-open' : ''}${enter ? ` ${enter.className}` : ''}`} data-flip={r.id} style={enter?.style} onContextMenu={(e) => { e.preventDefault(); setMenu(e.currentTarget.querySelector('.room-more')); }}>
      {/* 끌어서 대화 화면의 칸에 놓으면 그 칸에 열거나 칸을 나눠 엽니다(components/ChatDesk.jsx). */}
      <button className={`room-row${active ? ' active' : ''}${unread ? ' unread' : ''}${r.muted ? ' muted' : ''}`} onClick={(e) => open(e.metaKey || e.ctrlKey)}
        onDoubleClick={() => open(true)} onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); open(true); } }}
        data-drag-source="list" data-drag-id={r.id} data-drag-kind="chat" data-drag-dm={r.dm ? '1' : '0'} data-drag-label={r.title} title={r.title} aria-current={active ? 'page' : undefined}>
        {/* 줄 앞 표시: 다이렉트 메시지는 상대의 작은 아바타(+ 접속 점: 접속 중이면 초록, 접속하지 않으면 회색, 연결이 끊긴 동안과 상대가 계정을 삭제했으면 없음), 채널은 채널 이름 첫 글자의 색 타일(ui.jsx RoomTile) */}
        {r.dm ? (
          <span className="avatar-wrap room-dm" aria-hidden="true"><Avatar id={r.dm.userId} name={r.dm.name} size="xs" />{online && r.dm.userId && <i className={`presence${online.has(r.dm.userId) ? '' : ' off'}`} />}</span>
        ) : <span className="room-icon" aria-hidden="true"><RoomTile id={r.id} title={r.title} size={18} /></span>}
        <span className="room-title">{r.title}</span>
        {r.muted && <span className="room-muted" title={r.dm ? t('nav.row.mutedDm') : t('nav.row.mutedChannel')}><Icon.BellOff size={12} /></span>}
        <span className="room-badges">
          {/* 내 AI·나를 부른 글·쓰던 글 표시(이 Mac 에서만 보임). 마우스를 올리면 무슨 표시인지 알려 줍니다. */}
          {marks.map((k) => (
            <span key={k.kind} className={`room-mark ${k.kind}`} title={k.title} aria-label={k.title}>
              {k.kind === 'unsent' ? <i className="unsent-mark">!</i> : k.kind === 'wait' ? <i className="solo-status turn" /> : k.kind === 'busy' ? <WorkSpin /> : k.kind === 'draft' ? <Icon.Edit size={12} /> : <><Icon.At size={12} />{k.n > 1 ? (k.n > 99 ? '99+' : k.n) : ''}</>}
            </span>
          ))}
          {r.openRequests > 0 && <span className="room-asks" title={t('space.menu.decisionsTip', { n: r.openRequests })}><CountBadge n={r.openRequests} label={t('space.menu.decisionsTip', { n: r.openRequests })} /></span>}
          {unread > 0 && <span className={`badge${firstUnread.current ? '' : ' pop'}`}><span key={tick ? (unread > 99 ? '99+' : unread) : 'n'} className={`num${tick ? ' tick' : ''}`}>{unread > 99 ? '99+' : unread}</span></span>}
        </span>
      </button>
      <button className="room-more" aria-label={t('nav.row.menu', { title: r.title })} title={t('nav.row.more')} aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => setMenu(e.currentTarget)}><Icon.More size={16} /></button>
      {/* 새 창에서 열기: 채널 머리의 ↗ 를 이 메뉴로 옮겼어요(U-029). 참여한 대화만 */}
      {menu && <RoomMenu anchor={menu} info={r} user={user} beside={beside && r.joined && !r.archived} onNewWindow={r.joined ? (id) => onRoomAction(id, 'newWindow') : null} onClose={() => setMenu(null)} onAction={onRoomAction} />}
    </div>
  );
}, sameProps);

const readFold = (id) => { try { return !!localStorage.getItem(foldKey(id)); } catch { return false; } };

// 방 목록 끝(설계 6장 스크롤 받기 안전 규칙): 쪽으로 받는 중이면 다음 쪽을 받는 동안 '불러오는 중'.
// 실패는 목록 끝의 한 줄이고, 누르면 그 쪽만 이어 받아요(ui.jsx MoreRow).
// 다음 쪽은 끝에서 한 화면 앞까지 스크롤할 때 받아요. 목록이 짧아 스크롤할 수 없거나 키보드로 쓰면 [더 불러오기]로 받아요.
function RoomsMore({ more }) {
  const { t } = useT();
  return (
    <>
      <MoreRow loading={more.loading} failed={more.failed} text={t('nav.list.moreFailed')} onMore={more.onMore} />
      {!more.loading && !more.failed && <div className="side-more"><button type="button" className="btn text sm" onClick={more.onMore}>{t('nav.list.more')}</button></div>}
    </>
  );
}

// 목록 머리 제목·찾기 칸 글(목록마다). 홈은 지금 워크스페이스 이름(전체면 '전체 워크스페이스')이에요.
const listTitle = (t, list) => t(`nav.lists.${list}`);

// 홈의 '에이전트가 기다려요' 한 줄: 에이전트 아이콘 · 작업 이름 · 기다리는 까닭(주황). 끌어서 작업 공간에 놓으면 그 작업을 열어요(Home 의 끌기).
function AgentWaitRow({ item, onOpen }) {
  return (
    <div className="room-row-wrap">
      <button type="button" className="room-row agent-wait-row" onClick={() => onOpen(item)} title={item.title}
        data-drag-source="list" data-drag-id={item.key} data-drag-kind="agent" data-drag-label={item.title}>
        <span className="room-icon" aria-hidden="true">{item.ai ? <AgentIcon icon={agentIconOf(item.ai)} size={15} /> : <Icon.Terminal size={15} />}</span>
        <span className="room-title">{item.title}</span>
        <span className="room-badges"><span className="side-wait">{item.wait}</span></span>
      </button>
    </div>
  );
}

/**
 * 둘째 칸 목록(막대의 홈 · 채널 · 다이렉트 메시지 · 알림). 에이전트 목록은 Home 이 따로 그려요(같은 자리·같은 클래스 sidebar).
 * list 가 바뀌어도 이 요소(aside.sidebar)·머리 줄·찾기 칸은 그대로이고 제목 글자와 아래 목록만 바뀌어요(lib/listSwap.js).
 * 묶음 순서는 키보드 이동(lib/roomNav.js sidebarOrder)과 같아요.
 */
export default function Sidebar({ list = 'home', float = false, motion = null, onMotionEnd = () => {}, navRef = null, resize = null, hidden = false, aiStates = {}, drafts = null, user, space, spaces = [], rooms: roomList, roomsLoad = 'ready', roomsStale = false, onRetryRooms, roomsMore = null, mainEmpty = false, liveCounts = null, onRefreshRooms = null, archived, currentId, connected, keyAsks = 0, online, onSelect, onRoomAction, onNewDm, onNew, onBrowse, onSettings, onLoadArchived, onNewInSpace,
  chatGroups = [], chatGroupSel = ALL_GROUP, onChatGroupSel = () => {}, dmGroupSel = ALL_GROUP, onDmGroupSel = () => {}, onChatGroupAction = () => {}, onReadAll, canBeside = false,
  recent = [], agentWaiting = [], onAgentOpen = () => {}, quick = null }) {
  const { t } = useT();
  const [showArchived, setShowArchived] = useState(false);
  const [secFold, setSecFold] = useState({}); // 즐겨찾기·채널·다이렉트 메시지 묶음의 접힘(이 화면에서만, 목록마다 따로)
  // 접힘은 목록마다 따로예요(채널 목록의 '다이렉트 메시지'를 접어도 다이렉트 메시지 목록은 그대로): 키는 '목록:묶음'
  const secOpen = (k) => !secFold[`${list}:${k}`];
  // 묶음 제목 줄(SecLabel memo)에 늘 같은 처리 함수를 넘겨요(목록이 바뀔 때만 새로).
  const secToggles = useMemo(() => Object.fromEntries(['fav', 'ch', 'dm'].map((k) => [k, () => setSecFold((f) => ({ ...f, [`${list}:${k}`]: !f[`${list}:${k}`] }))])), [list]);
  const [folds, setFolds] = useState({}); // 공간 묶음의 접힘: 공간 번호 → 접힘 여부(처음 읽은 뒤에는 이 값을 씁니다)
  // 마우스를 방 목록에 올려 둔 동안은 줄 순서를 고정합니다(새 글이 와서 누르려던 줄이 밀리지 않게). 벗어나면 최근 글 순서로 돌아갑니다.
  const [frozen, setFrozen] = useState(null);
  // 지금 방이 바뀌면(⌥↑↓·알림·내 차례로 옮김) 그 줄이 사이드바에 보이게 스크롤합니다.
  const listRef = useRef(null);
  useEffect(() => {
    if (currentId == null) return undefined;
    // scrollIntoView 는 가로로도 맞춰, 펼쳐지는 동안(칸이 잘려 좁을 때) 목록 칸 전체를 옆으로 밀어 버리므로 목록 안에서 세로로만 옮깁니다.
    const frame = requestAnimationFrame(() => {
      const list = listRef.current; // 이 안에서 list 는 목록 칸 요소(바깥의 list 속성과 다름)
      const row = list?.querySelector('.room-row[aria-current="page"]');
      if (!row) return;
      const box = list.getBoundingClientRect();
      const at = row.getBoundingClientRect();
      if (at.top < box.top) list.scrollTop += at.top - box.top;
      else if (at.bottom > box.bottom) list.scrollTop += at.bottom - box.bottom;
    });
    return () => cancelAnimationFrame(frame);
  }, [currentId, list]);
  // 정렬(머리의 '정렬과 보기'): 묶음은 그대로 두고 묶음 안에서만(lib/roomSort.js). 최근순이 기본이자 지금까지의 순서예요.
  const [sort, setSort] = useState(readRoomSort);
  const sorted = sortRooms(roomList, sort);
  const rooms = freezeOrder(sorted, frozen);
  const joined = rooms.filter((r) => r.joined);
  // 즐겨찾는 그룹은 목록마다 따로(lib/navLists.js groupsForList): 각 목록에서는 그 종류의 방만 세고 보여요(채널 목록의 칩 수에 다이렉트 메시지 안 읽음은 들지 않음).
  const kindOf = kindIndex([...(roomList || []), ...(archived || [])]);
  const groupKind = list === 'dm' ? 'dm' : 'channel';
  const shownGroups = list === 'channel' || list === 'dm' ? groupsForList(chatGroups, groupKind, kindOf) : []; // 채널 목록은 채널이 든 그룹(섞인 그룹은 그 안의 채널만 세고 보임), 다이렉트 메시지 목록은 다이렉트 메시지가 든 그룹. 다른 종류만 든 그룹은 칩에서 빠져요
  const groupSel = listGroupSel(shownGroups, list === 'dm' ? dmGroupSel : chatGroupSel);
  const selectGroup = list === 'dm' ? onDmGroupSel : onChatGroupSel;
  // ⌥↑↓ 가 화면에 보이는 순서(지금 목록·고정·정렬 반영)로 옮기게 App 에 알립니다. 이름순이면 그 순서를 고정 순서로 넘겨요.
  if (navRef) navRef.current = { frozen: frozen || (sort === 'recent' ? null : sorted.map((r) => r.id)), key: '', list, recent, groups: chatGroups, groupSel, secFold: { fav: !!secFold[`${list}:fav`], ch: !!secFold[`${list}:ch`], dm: !!secFold[`${list}:dm`] } };
  // 사이드바를 숨기면(내려감) 숨기기 전 고정 순서를 지웁니다. 숨긴 동안 키보드 이동은 기본 순서를 따릅니다.
  useEffect(() => () => { if (navRef) navRef.current = { frozen: null, key: '' }; }, [navRef]);
  const isFolded = (id) => (id in folds ? folds[id] : readFold(id));
  function toggleFold(id) {
    const next = !(id in folds ? folds[id] : readFold(id));
    setFolds((f) => ({ ...f, [id]: next }));
    try { localStorage.setItem(foldKey(id), next ? '1' : ''); } catch {}
  }
  // 목록을 불러온 뒤 온 줄·새로 생긴 방만 차례로 떠오릅니다(lib/arrivals.js).
  const arrival = useArrivals([...joined.map((r) => r.id), ...(archived || []).map((r) => r.id)], roomsLoad !== 'loading' || joined.length > 0);
  // 새 글로 순서가 바뀌거나 위 줄이 보관·삭제로 빠지면 남은 줄이 새 자리로 미끄러집니다(lib/listMotion.js 의 useFlip). 여닫는 동안은 움직이지 않습니다.
  useFlip(listRef, '.room-row-wrap[data-flip]', 'data-flip', undefined, !motion);
  // 고른 방 줄의 바탕은 줄마다 그리지 않고 표시 하나가 미끄러져 옮겨 가요(lib/slideThumb.js). 자리 옮김 중이면 그 줄을 따라가요.
  useSlideThumb(listRef, { item: '.room-row.active', variant: 'row' });
  // 접속 표시는 다이렉트 메시지 줄만 씀: 채널 줄에는 넘기지 않아 누가 접속·종료해도 채널 줄은 다시 그리지 않아요(RoomRow memo).
  const row = (r) => <RoomRow key={r.id} r={r} user={user} active={r.id === currentId} online={connected && r.dm ? online : null} ai={aiStates[r.id] || null} draft={!!drafts?.has(r.id)} onSelect={onSelect}
    onRoomAction={onRoomAction} beside={canBeside} enter={arrival(r.id)} />;

  function toggleArchived() {
    const next = !showArchived;
    setShowArchived(next);
    if (next) onLoadArchived();
  }

  // 목록마다의 방: 홈은 안 읽은 것·최근에 본 것, 채널·다이렉트 메시지는 즐겨찾기(별표한 그 종류)·나머지, 고른 그룹이 있으면 그 그룹의 그 종류만.
  const home = list === 'home' ? homeSections(joined, recent) : null;
  const ofKind = joined.filter((r) => roomKind(r) === groupKind); // 채널 단추의 목록은 채널만, 다이렉트 메시지 단추의 목록은 다이렉트 메시지만(시안 nav.ch·nav.dm)
  const favorites = ofKind.filter((r) => r.favorite);
  const plain = ofKind.filter((r) => !r.favorite);
  const inGroupRooms = groupSel ? filterByGroup(ofKind, shownGroups, groupSel) : [];
  // 전체 워크스페이스를 보는 중에는 채널을 워크스페이스별 묶음으로 보여 줍니다(팀 워크스페이스를 보는 중에는 그 워크스페이스의 채널뿐이라 묶지 않음).
  const { grouped, groups } = list === 'channel' && space?.isDefault ? spaceGroups(plain, spaces) : { grouped: false, groups: [] };
  // 모두 읽음으로 표시: 지금 보이는 범위(고른 워크스페이스·그 목록·즐겨찾는 그룹)의 안 읽은 방(lib/roomSort.js)
  const unreadIds = readAllTargets(list === 'home' ? home.unread : groupSel ? inGroupRooms : ofKind);
  const loadingRows = roomsLoad === 'loading' && joined.length === 0;
  useBusyHold(loadingRows); // 처음 불러오는 동안: 뼈대와 함께 통합 검색창 아래 막대(lib/busyBar.js)
  // 목록 맨 위에서 위로 더 당기면 방 목록·워크스페이스를 다시 읽어요(U-028). 알림 목록은 자기 당기기를 따로 가져요. 실패하면 보이던 목록은 두고 짧은 알림 줄로 알려요.
  const pull = usePullRefresh(async () => { await onRefreshRooms(); }, { scrollRef: listRef, staleMs: 0, disabled: !onRefreshRooms || loadingRows });
  const failedRows = roomsLoad === 'failed' && joined.length === 0;
  // 방 목록 쪽 받기(설계 6장): 사용자가 아래로 스크롤해 끝에서 한 화면 앞까지 오면 다음 쪽 하나(lib/roomFeed.js nearListEnd). 받는 중·실패한 뒤에는 부르지 않아요(실패는 끝줄을 눌러 다시 받음).
  // 목록이 짧아 스크롤되지 않을 때 끝에서 아래로 굴리면(wheel deltaY > 0) 그것도 아래로 스크롤한 것으로 봐요. 끝 줄이 보인 채로 가만히 있으면 더 받지 않아요.
  // 당겨서 새로고침(맨 위에서 위로 굴림·당김, usePullRefresh)과 자리를 나눠요: 맨 위(scrollTop 0)의 스크롤 사건·위로 굴림은 다음 쪽을 부르지 않아요(짧은 목록이라 끝이 함께 보여도).
  // 덜 받은 동안(roomsMore)은 채널·DM·워크스페이스 묶음 머리의 방 수를 그리지 않아요(받은 줄 수라 실제보다 적어요). 끝까지 받으면 다시 보여요.
  const moreReady = roomsMore && !roomsMore.loading && !roomsMore.failed;
  // 채널·DM 목록이면 지금 워크스페이스에 보일 그 종류 줄이 늘 때까지 이어 받게 거르개를 넘겨요(App moreRooms). 홈 목록은 한 쪽씩.
  const moreRows = () => roomsMore?.onMore(list === 'dm' || list === 'channel' ? (r) => !!r.dm === (list === 'dm') && r.joined && !r.archived && (!space || visibleInSpace(r, space)) : undefined);
  const lastTop = useRef(0);
  const nearEnd = (event) => {
    const el = event.currentTarget;
    const prev = lastTop.current;
    lastTop.current = el.scrollTop;
    if (moreReady && nearListEnd(el, prev)) moreRows();
  };
  // 굴림 몸짓 하나(관성 포함)에 한 번만: 받은 뒤에도 관성 굴림이 끝에 닿아 최대 5쪽 받기가 거듭되지 않게(300ms 쉬면 새 몸짓)
  const wheelOnce = useRef(null);
  if (!wheelOnce.current) wheelOnce.current = wheelGesture();
  const wheelEnd = (event) => {
    const el = event.currentTarget;
    if (wheelOnce.current(event.timeStamp, moreReady && event.deltaY > 0 && !event.ctrlKey && el.scrollHeight - el.scrollTop - el.clientHeight <= 1)) moreRows();
  };

  // 막대로 다른 목록에서 바꿔 왔으면 머리 글자·찾기 칸 글자만 겹쳐 흐리고 아래 내용이 올라와요(lib/listSwap.js, 머리 줄·단추·찾기 칸 테두리는 그대로).
  const spaceTitle = space ? (space.isDefault ? t('nav.allWorkspaces') : space.name) : t('nav.lists.home');
  const headTitle = list === 'home' ? spaceTitle : listTitle(t, list);
  const swapFrom = useListSwap(list, headTitle, t('nav.topBar.search'));
  const [newMenu, setNewMenu] = useState(null);
  // 목록 머리 ⋯ 하나(3차 점검): 채널 둘러보기·정렬(최근순·이름순)·보이는 범위 모두 읽음. 머리 밖에는 새로 만들기(+)와 칸 접기만 둡니다.
  const [moreMenu, setMoreMenu] = useState(null);
  // 머리 단추(IconButton memo)에 늘 같은 처리 함수: 누른 단추를 먼저 읽고 열림·닫힘을 바꿔요.
  const toggleMore = useCallback((e) => { const el = e.currentTarget; setMoreMenu((m) => (m ? null : el)); }, []);
  const toggleNew = useCallback((e) => { const el = e.currentTarget; setNewMenu((m) => (m ? null : el)); }, []);
  const moreButton = <IconButton label={t('chat.desk.listMore')} aria-haspopup="menu" aria-expanded={!!moreMenu} active={!!moreMenu} onClick={toggleMore}><Icon.More size={15} /></IconButton>;
  const skeleton = <div className="side-skeleton" role="status" aria-label={t('nav.list.loading')}>{[0, 1, 2, 3].map((i) => <span key={i} className="side-skeleton-row" style={{ '--sk-i': i }}><i className="sk" /><b className="sk" /></span>)}</div>;
  // 채널(또는 다이렉트 메시지)이 하나도 없으면 그룹 칩 줄은 숨겨요(U-038).
  const groupCreate = useCallback(() => onChatGroupAction(null, 'create', groupKind), [onChatGroupAction, groupKind]);
  const groupAction = useCallback((id, type) => onChatGroupAction(id, type, groupKind), [onChatGroupAction, groupKind]);
  const groupRows = ofKind.length > 0 && (shownGroups.length > 0 || list === 'channel' || list === 'dm')
    ? <GroupRows kind={groupKind} groups={shownGroups} rooms={roomList} selected={groupSel || ALL_GROUP} onSelect={selectGroup} onCreate={groupCreate} onAction={groupAction} />
    : null;
  const inGroup = groupSel && groupRows ? (
    <>
      {inGroupRooms.map(row)}
      {inGroupRooms.length === 0 && (
        <div className="side-empty side-first">
          {t(`nav.group.${groupKind}.empty`)}
          <button type="button" className="btn sm" onClick={() => onChatGroupAction(groupSel, 'pick', groupKind)}>{t(`nav.group.${groupKind}.pick`)}</button>
        </div>
      )}
    </>
  ) : null;
  const favoriteRows = favorites.length > 0 && (
    <>
      <SecLabel star label={t('nav.people.favorites')} n={favorites.length} rooms={secOpen('fav') ? null : favorites} open={secOpen('fav')} onToggle={secToggles.fav} />
      <Fold key={list} open={secOpen('fav')}>{secOpen('fav') && favorites.map(row)}</Fold>
    </>
  );

  let body = null;
  if (failedRows && ['home', 'channel', 'dm'].includes(list)) {
    body = <LoadFail onRetry={onRetryRooms} />; // 보여 줄 줄이 하나도 없으니 칸 가운데에 한 번만(묶음 머리·보관함 줄도 함께 감춤)
  } else if (list === 'home') {
    body = loadingRows ? skeleton : (
      <>
        <div className="side-label">{t('nav.home.unread')}{home.unread.length > 0 && <span className="side-label-n">{num(home.unread.length)}</span>}</div>
        {home.unread.length ? home.unread.map(row) : <div className="side-empty">{t('nav.home.noUnread')}</div>}
        {agentWaiting.length > 0 && (
          <>
            <div className="side-label">{t('nav.home.agentsWaiting')}<span className="side-label-n">{num(agentWaiting.length)}</span></div>
            {agentWaiting.map((item) => <AgentWaitRow key={item.key} item={item} onOpen={onAgentOpen} />)}
          </>
        )}
        {home.recent.length > 0 && (
          <>
            <div className="side-label">{t('nav.home.recent')}<span className="side-label-n">{num(home.recent.length)}</span></div>
            {home.recent.map(row)}
          </>
        )}
      </>
    );
  } else if (list === 'channel') {
    body = (
      <>
        {quick && <QuickRows quick={quick} />}
        {groupRows}
        {inGroup || (
          <>
            {favoriteRows}
            <SecLabel label={t('nav.lists.channel')} n={roomsMore ? null : plain.length} rooms={secOpen('ch') ? null : plain} open={secOpen('ch')} onToggle={secToggles.ch} />
            <Fold key={list} open={secOpen('ch')}>{!secOpen('ch') ? null : grouped ? groups.filter((g) => g.rooms.length > 0).map((g) => {
              const folded = isFolded(g.space.id);
              const name = g.space.isDefault ? t('nav.allWorkspaces') : g.space.name;
              const badge = foldedBadge(liveCounts ? { ...g, unread: liveGroupUnread(g, liveCounts) } : g, folded); // 쪽으로 받는 중이면 서버 수로(받지 않은 방까지)
              return (
                <React.Fragment key={g.space.id}>
                  <div className="side-label space-group">
                    <button className="space-group-fold" onClick={() => toggleFold(g.space.id)} aria-expanded={!folded} title={t(folded ? 'nav.space.expand' : 'nav.space.collapse', { name })}>
                      {folded ? <Icon.Right size={12} /> : <Icon.Down size={12} />}<SpaceTile space={g.space} size="sm" />
                      <span className="space-group-name">{name}</span>{!roomsMore && <span className="side-label-n">{num(g.rooms.length)}</span>}
                      {folded && <FoldedUnsent rooms={g.rooms} />}
                      {badge > 0 && <span className="badge space-group-badge">{badge > 99 ? '99+' : badge}</span>}
                    </button>
                    <button className="side-label-add" aria-label={t('nav.space.newIn', { name })} title={t('nav.newChannel')} onClick={() => onNewInSpace?.(g.space.id)}><Icon.Plus size={14} /></button>
                  </div>
                  <Fold open={!folded}>{!folded && g.rooms.map(row)}</Fold>
                </React.Fragment>
              );
            }) : plain.map(row)}</Fold>
            {/* 불러오는 중: 줄 모양의 뼈대예요. 300ms 뒤부터 빛이 위에서 아래로 지나가요(loading.css 의 .sk). 화면 읽기에는 글로 알려요. */}
            {loadingRows && skeleton}
            {roomsLoad === 'ready' && ofKind.length === 0 && !roomsMore && (
              <div className="side-empty side-first">
                {!mainEmpty && t('nav.group.channel.none')}
                {/* 만들기는 오른쪽 칸의 [새 채널] 하나와 목록 머리 + 에 있어요(U-018·U-038). 여기서는 둘러보기만 */}
                {onBrowse && <button type="button" className="btn sm" onClick={onBrowse}><Icon.Globe size={14} />{t('nav.browseChannels')}</button>}
              </div>
            )}
            <button className={`side-label fold c-lab c-archb${showArchived ? '' : ' folded'}`} onClick={toggleArchived} aria-expanded={showArchived}>
              <span className="c-labb"><Icon.Chevron open={showArchived} size={11} /><span>{t('nav.archived.channels')}</span>{archived && <span className="c-labn">{num(archived.filter((r) => !r.dm).length)}</span>}</span>
            </button>
            <Fold open={showArchived}>
              {showArchived && (archived || []).filter((r) => !r.dm).map(row)}
              {showArchived && archived && !archived.some((r) => !r.dm) && <div className="side-empty">{t('nav.archived.none')}</div>}
            </Fold>
          </>
        )}
      </>
    );
  } else if (list === 'dm') {
    body = (
      <>
        {groupRows}
        {inGroup || (
          <>
            {favoriteRows}
            <SecLabel label={t('nav.lists.dm')} n={roomsMore ? null : plain.length} rooms={secOpen('dm') ? null : plain} open={secOpen('dm')} onToggle={secToggles.dm} />
            <Fold key={list} open={secOpen('dm')}>{secOpen('dm') && plain.map(row)}</Fold>
            {loadingRows && skeleton}
            {roomsLoad === 'ready' && ofKind.length === 0 && !roomsMore && !mainEmpty && (
              <div className="side-empty side-first">
                {t('nav.group.dm.none')}
              </div>
            )}
          </>
        )}
      </>
    );
  }

  return (
    // float: 자리가 없어 접힌 목록을 본문 위에 겹쳐 연 것(workspace-layout.css). motion: 여닫기 움직임 단계(lib/listMotion.js). 닫는 동안(data-list="closed")에는 누를 수 없고 읽기 프로그램·Tab 에서 빠집니다.
    <aside data-nav={list} className={`sidebar${motion ? ` list-${motion}` : ''}${swapFrom ? ' list-swap-in' : ''}`} data-list={motion === 'closing' ? 'closed' : 'open'} data-float={float || undefined} inert={motion === 'closing' || undefined} aria-hidden={motion === 'closing' || undefined}
      hidden={hidden} aria-label={list === 'home' ? t('nav.lists.home') : listTitle(t, list)} onAnimationEnd={onListAnimEnd(onMotionEnd)}>
      {/* 목록 머리: 홈은 지금 워크스페이스 이름(전체면 '전체 워크스페이스'), 채널·다이렉트 메시지는 그 목록 이름. 오른쪽에 새로 만들기와 ⋯ 하나.
          ⋯ 안에 채널 둘러보기(채널 목록)·정렬(최근순·이름순)·모두 읽음으로 표시가 있어요.
          새로 만들기는 홈이 메뉴(새 채널·새 다이렉트 메시지), 채널·다이렉트 메시지 목록은 바로 그 종류를 만드는 +예요. ⋯ 왼쪽이라 목록을 바꿔도 ⋯ 는 제자리예요. 접기·펼치기 단추는 App 에 하나(.list-toggle). 워크스페이스 바꾸기는 위 막대(TopBar), 계정은 왼쪽 막대(Rail)에 있습니다. */}
      <ListHead title={headTitle} label={list === 'home' ? t('nav.lists.home') : listTitle(t, list)} tip={list === 'home' ? space?.name : undefined} from={swapFrom}>
        {list === 'home' && <IconButton label={t('nav.create')} aria-haspopup="menu" aria-expanded={!!newMenu} active={!!newMenu} onClick={toggleNew}><Icon.Compose size={15} /></IconButton>}
        {list === 'channel' && <IconButton label={t('nav.newChannel')} shortcut="⌘N" aria-keyshortcuts="Meta+N" onClick={onNew}><Icon.Plus size={15} /></IconButton>}
        {list === 'dm' && <IconButton label={t('nav.newDm')} onClick={onNewDm}><Icon.Plus size={15} /></IconButton>}
        {moreButton}
      </ListHead>
      {moreMenu && (
        <Menu anchor={moreMenu} keyNav onClose={() => setMoreMenu(null)} align="right" width={240} label={t('chat.desk.listMore')}>
          {/* 채널 둘러보기: 이 워크스페이스의 공개 채널을 찾아 참여(비공개 채널은 초대로만) */}
          {list === 'channel' && onBrowse && <><MenuItem icon={<Icon.Globe size={16} />} onClick={() => { setMoreMenu(null); onBrowse(); }}>{t('nav.browseChannels')}</MenuItem><div className="menu-sep" role="separator" /></>}
          {ROOM_SORTS.map((o) => <MenuItem key={o.value} radio checked={sort === o.value} onClick={() => { setMoreMenu(null); writeRoomSort(o.value); setSort(o.value); }}>{o.label}</MenuItem>)}
          {onReadAll && <><div className="menu-sep" role="separator" /><MenuItem icon={<Icon.CheckAll size={16} />} disabled={!unreadIds.length} hint={unreadIds.length ? undefined : t('nav.sort.noUnread')} onClick={() => { setMoreMenu(null); onReadAll(unreadIds); }}>{t('nav.sort.readAll')}</MenuItem></>}
        </Menu>
      )}
      {newMenu && (
        <Menu anchor={newMenu} keyNav onClose={() => setNewMenu(null)} width={220} label={t('nav.create')}>
          <MenuItem icon={<Icon.Channels size={16} />} hint="⌘N" onClick={() => { setNewMenu(null); onNew(); }}>{t('nav.newChannel')}</MenuItem>
          <MenuItem icon={<Icon.Dm size={16} />} onClick={() => { setNewMenu(null); onNewDm(); }}>{t('nav.newDm')}</MenuItem>
          {onBrowse && <MenuItem icon={<Icon.Globe size={16} />} onClick={() => { setNewMenu(null); onBrowse(); }}>{t('nav.browseChannels')}</MenuItem>}
        </Menu>
      )}

      <div className="room-list" ref={listRef} onScroll={nearEnd} onWheel={wheelEnd} onMouseEnter={() => setFrozen(sorted.map((r) => r.id))} onMouseLeave={() => setFrozen(null)}>
        <PullRefresh pull={pull} />
        {body}
        {roomsMore && body && !loadingRows && !failedRows && <RoomsMore more={{ ...roomsMore, onMore: moreRows }} />}
      </div>
      {/* 받아 둔 목록을 새로 읽지 못함(비어 있던 목록도: 그사이 초대된 채널이 있을 수 있음): 스스로 더 읽어 보고도 안 될 때만. 목록 밖 아래에 둬서 보던 줄이 밀리지 않아요 */}
      {roomsStale && !failedRows && ['home', 'channel', 'dm'].includes(list) && <FailRow later onRetry={onRetryRooms} />}

      {/* 열쇠 확인 요청: 다른 구성원이 열쇠를 요청했는데 자동으로 건넬 수 없어 내 확인을 기다리는 것. 설정 › 계정에서 하나씩 엽니다. */}
      {keyAsks > 0 && (
        <button className="pending-row" onClick={onSettings}>
          <Icon.PersonAdd size={16} /><span>{t('nav.viewRequests')}</span><CountBadge n={keyAsks} />
        </button>
      )}
      {resize /* 오른쪽 경계: 끌어서 칸 너비를 바꿈(App 이 에이전트 목록과 같은 너비로 맞춤) */}
    </aside>
  );
}

import React, { useEffect, useRef, useState } from 'react';
import { Avatar, Icon, IconButton, Menu, MenuItem, RoomTile, Select } from '../ui.jsx';
import { ROOM_SORTS, readAllTargets, readRoomSort, sortRooms, writeRoomSort } from '../lib/roomSort.js';
import AgentFoot from './AgentFoot.jsx';
import ListFind from './ListFind.jsx';
import ListHead from './ListHead.jsx';
import { useListSwap } from '../lib/listSwap.js';
import RoomMenu from './RoomMenu.jsx';
import { SpaceTile } from './SpaceSwitcher.jsx';
import { foldKey, foldedBadge, spaceGroups } from '../lib/spaceGroups.js';
import { freezeOrder } from '../lib/roomCache.js';
import { ALL_GROUP, filterByGroup, groupUnread } from '../lib/chatGroups.js';
import { groupsForList, homeSections, kindIndex, listGroupSel, roomKind } from '../lib/navLists.js';
import { agentIconOf } from '../lib/agentCatalog.js';
import AgentIcon from './AgentIcon.jsx';
import AlertsList from './AlertsList.jsx';
import { mentionCount, roomMarks } from '../lib/aiRooms.js';
import { onListAnimEnd, useFlip } from '../lib/listMotion.js';
import { useArrivals } from '../lib/arrivals.js';
import { useSlideThumb } from '../lib/slideThumb.js';

// 즐겨찾는 그룹: 내가 만든 그룹마다 한 줄(☆ 이름 · 안 읽은 수, 만든 순서). 누르면 그 그룹의 방만 보이고, 고른 줄을 다시 누르면 전체로 돌아갑니다.
// 채널 목록과 다이렉트 메시지 목록에 따로 보이고(lib/navLists.js groupsForList), 각 목록에서는 그 종류의 방만 세고 보여요(kind: 'channel' | 'dm').
// 줄에 마우스를 올리면 오른쪽에 ⋯ 가 나오고(오른쪽 클릭도 같음) 이름 바꾸기·방 고르기·그룹 지우기. 맨 아래 작은 [+ 즐겨찾는 그룹] 줄로 새 그룹을 만듭니다.
const KIND_NAME = { channel: '채널', dm: '다이렉트 메시지' };
function GroupRows({ groups, rooms, selected, onSelect, onCreate, onAction, kind = 'channel' }) {
  const [menu, setMenu] = useState(null); // { id, anchor }
  return (
    <div className="side-groups" role="group" aria-label="즐겨찾는 그룹">
      {groups.map((g) => {
        const n = groupUnread(rooms, g);
        const on = selected === g.id;
        return (
          <div key={g.id} className={`room-row-wrap${menu?.id === g.id ? ' menu-open' : ''}`} onContextMenu={(e) => { e.preventDefault(); setMenu({ id: g.id, anchor: e.currentTarget.querySelector('.room-more') }); }}>
            <button type="button" className={`room-row side-group${on ? ' active' : ''}`} aria-pressed={on} title={on ? `${g.name} · 다시 누르면 전체` : g.name} onClick={() => onSelect(on ? ALL_GROUP : g.id)}>
              <span className="room-icon" aria-hidden="true"><Icon.Star size={14} filled={on} /></span>
              <span className="room-title">{g.name}</span>
              {n > 0 && <span className="room-badges"><span className="badge" aria-label={`안 읽은 ${n}개`}>{n > 99 ? '99+' : n}</span></span>}
            </button>
            <button type="button" className="room-more" aria-label={`${g.name} 그룹 메뉴`} title="더 보기" aria-haspopup="menu" aria-expanded={menu?.id === g.id} onClick={(e) => setMenu({ id: g.id, anchor: e.currentTarget })}><Icon.More size={16} /></button>
          </div>
        );
      })}
      <button type="button" className="side-group-add" aria-label="즐겨찾는 그룹 만들기" title="즐겨찾는 그룹 만들기" onClick={onCreate}><Icon.Plus size={12} /><span>즐겨찾는 그룹</span></button>
      {menu && (
        <Menu anchor={menu.anchor} onClose={() => setMenu(null)} width={210}>
          <MenuItem icon={<Icon.Edit size={16} />} onClick={() => { const id = menu.id; setMenu(null); onAction(id, 'rename'); }}>이름 바꾸기</MenuItem>
          <MenuItem icon={<Icon.CheckAll size={16} />} onClick={() => { const id = menu.id; setMenu(null); onAction(id, 'pick'); }}>{KIND_NAME[kind]} 선택</MenuItem>
          <hr />
          <MenuItem icon={<Icon.Trash size={16} />} danger onClick={() => { const id = menu.id; setMenu(null); onAction(id, 'delete'); }}>그룹 지우기</MenuItem>
        </Menu>
      )}
    </div>
  );
}

// 방 한 줄. 마우스를 올리면 오른쪽에 ⋯ 가 나오고, 오른쪽 클릭으로도 같은 메뉴가 열립니다.
function RoomRow({ r, chatGroups = [], user, active, online, ai, draft, onSelect, onRoomAction, beside = false, enter = null }) {
  const [menu, setMenu] = useState(null);
  const unread = r.joined ? r.unread : 0;
  // 한 줄에 붙는 표시는 둘까지: 확인 대기 > 나를 부름 > 내 AI 작업 중 > 쓰던 글(lib/aiRooms.js roomMarks)
  const marks = roomMarks({ ai, mentions: mentionCount(r), draft, active });
  // 안 읽은 수가 그린 뒤에 생기면 배지가 톡 나타나고(.badge.pop), 수가 바뀌면 숫자가 아래에서 올라와요(.num.tick, interact.css). 처음 그릴 때(목록을 다시 열 때)는 움직이지 않습니다.
  const firstUnread = useRef(unread);
  const moved = useRef(false);
  if (unread !== firstUnread.current) moved.current = true; // 한 번 바뀐 뒤에는 처음 수로 돌아와도 움직임(3→0→3)
  const tick = moved.current;
  return (
    <div className={`room-row-wrap${menu ? ' menu-open' : ''}${enter ? ` ${enter.className}` : ''}`} data-flip={r.id} style={enter?.style} onContextMenu={(e) => { e.preventDefault(); setMenu(e.currentTarget.querySelector('.room-more')); }}>
      {/* 끌어서 대화 화면의 칸에 놓으면 그 칸에 열거나 칸을 나눠 엽니다(components/ChatDesk.jsx). */}
      <button className={`room-row${active ? ' active' : ''}${unread ? ' unread' : ''}${r.muted ? ' muted' : ''}`} onClick={() => onSelect(r.id)}
        data-drag-source="list" data-drag-id={r.id} data-drag-kind="chat" data-drag-dm={r.dm ? '1' : '0'} data-drag-label={r.title} title={r.title} aria-current={active ? 'page' : undefined}>
        {/* 줄 앞 표시: 다이렉트 메시지는 상대의 작은 아바타(+ 접속 점), 채널은 채널 이름 첫 글자의 색 타일(ui.jsx RoomTile) */}
        {r.dm ? (
          <span className="avatar-wrap room-dm" aria-hidden="true"><Avatar id={r.dm.userId} name={r.dm.name} size="xs" />{online?.has(r.dm.userId) && <i className="presence" />}</span>
        ) : <span className="room-icon" aria-hidden="true"><RoomTile id={r.id} title={r.title} size={20} /></span>}
        <span className="room-title">{r.title}</span>
        {r.muted && <span className="room-muted" title={r.dm ? '알림을 끈 다이렉트 메시지예요.' : '알림을 끈 채널이에요.'}><Icon.BellOff size={12} /></span>}
        <span className="room-badges">
          {/* 내 AI·나를 부른 글·쓰던 글 표시(이 Mac 에서만 보임). 마우스를 올리면 무슨 표시인지 알려 줍니다. */}
          {marks.map((k) => (
            <span key={k.kind} className={`room-mark ${k.kind}`} title={k.title} aria-label={k.title}>
              {k.kind === 'wait' ? <Icon.Shield size={12} /> : k.kind === 'busy' ? <i className="spin sm accent" aria-hidden="true" /> : k.kind === 'draft' ? <Icon.Edit size={12} /> : <><Icon.At size={12} />{k.n > 1 ? (k.n > 99 ? '99+' : k.n) : ''}</>}
            </span>
          ))}
          {r.openRequests > 0 && <span className="badge accent">판정 {r.openRequests}</span>}
          {unread > 0 && <span className={`badge${firstUnread.current ? '' : ' pop'}`}><span key={tick ? (unread > 99 ? '99+' : unread) : 'n'} className={`num${tick ? ' tick' : ''}`}>{unread > 99 ? '99+' : unread}</span></span>}
        </span>
      </button>
      <button className="room-more" aria-label={`${r.title} 메뉴`} title="더 보기" aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => setMenu(e.currentTarget)}><Icon.More size={16} /></button>
      {menu && <RoomMenu anchor={menu} info={r} user={user} groups={chatGroups} beside={beside && r.joined && !r.archived} onClose={() => setMenu(null)} onAction={onRoomAction} />}
    </div>
  );
}

const readFold = (id) => { try { return !!localStorage.getItem(foldKey(id)); } catch { return false; } };

// 목록 머리 제목·찾기 칸 글(목록마다). 홈은 지금 워크스페이스 이름(전체면 '전체 워크스페이스')이에요.
const LIST_TITLE = { channel: '채널', dm: '다이렉트 메시지', alerts: '알림' };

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
export default function Sidebar({ list = 'home', motion = null, onMotionEnd = () => {}, navRef = null, resize = null, hidden = false, aiStates = {}, drafts = null, user, space, spaces = [], rooms: roomList, roomsLoad = 'ready', onRetryRooms, archived, currentId, connected, keyAsks = 0, online, onSelect, onRoomAction, onNewDm, onNew, onSettings, onLoadArchived, onNewInSpace,
  chatGroups = [], chatGroupSel = ALL_GROUP, onChatGroupSel = () => {}, dmGroupSel = ALL_GROUP, onDmGroupSel = () => {}, onChatGroupAction = () => {}, onSearch, onAgentSettings, onReadAll, canBeside = false,
  recent = [], agentWaiting = [], onAgentOpen = () => {}, alerts = null }) {
  const [showArchived, setShowArchived] = useState(false);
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
  // 즐겨찾는 그룹은 목록마다 따로(lib/navLists.js): 채널 목록은 채널만 담긴 것으로, 다이렉트 메시지 목록은 다이렉트 메시지만 담긴 것으로 보여요.
  const kindOf = kindIndex([...(roomList || []), ...(archived || [])]);
  const groupKind = list === 'dm' ? 'dm' : 'channel';
  const shownGroups = list === 'channel' || list === 'dm' ? groupsForList(chatGroups, groupKind, kindOf) : [];
  const groupSel = listGroupSel(shownGroups, list === 'dm' ? dmGroupSel : chatGroupSel);
  const selectGroup = list === 'dm' ? onDmGroupSel : onChatGroupSel;
  // ⌥↑↓ 가 화면에 보이는 순서(지금 목록·고정·정렬 반영)로 옮기게 App 에 알립니다. 이름순이면 그 순서를 고정 순서로 넘겨요.
  if (navRef) navRef.current = { frozen: frozen || (sort === 'recent' ? null : sorted.map((r) => r.id)), key: '', list, recent, groups: chatGroups, groupSel };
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
  const row = (r) => <RoomRow key={r.id} r={r} user={user} active={r.id === currentId} online={connected ? online : null} ai={aiStates[r.id] || null} draft={!!drafts?.has(r.id)} onSelect={onSelect}
    chatGroups={groupsForList(chatGroups, roomKind(r), kindOf)} onRoomAction={onRoomAction} beside={canBeside} enter={arrival(r.id)} />;

  function toggleArchived() {
    const next = !showArchived;
    setShowArchived(next);
    if (next) onLoadArchived();
  }

  // 목록마다의 방: 홈은 안 읽은 것·최근에 본 것, 채널·다이렉트 메시지는 즐겨찾기(별표한 그 종류)·나머지, 고른 그룹이 있으면 그 그룹의 그 종류만.
  const home = list === 'home' ? homeSections(joined, recent) : null;
  const ofKind = joined.filter((r) => roomKind(r) === groupKind);
  const favorites = ofKind.filter((r) => r.favorite);
  const plain = ofKind.filter((r) => !r.favorite);
  const inGroupRooms = groupSel ? filterByGroup(ofKind, shownGroups, groupSel) : [];
  // 전체 워크스페이스를 보는 중에는 채널을 워크스페이스별 묶음으로 보여 줍니다(팀 워크스페이스를 보는 중에는 그 워크스페이스의 채널뿐이라 묶지 않음).
  const { grouped, groups } = list === 'channel' && space?.isDefault ? spaceGroups(plain, spaces) : { grouped: false, groups: [] };
  // 모두 읽음으로 표시: 지금 보이는 범위(고른 워크스페이스·그 목록·즐겨찾는 그룹)의 안 읽은 방(lib/roomSort.js)
  const unreadIds = readAllTargets(list === 'home' ? home.unread : groupSel ? inGroupRooms : ofKind);
  const loadingRows = roomsLoad === 'loading' && joined.length === 0;
  const failedRows = roomsLoad === 'failed' && joined.length === 0;

  // 막대로 다른 목록에서 바꿔 왔으면 머리 글자·찾기 칸 글자만 겹쳐 흐리고 아래 내용이 올라와요(lib/listSwap.js, 머리 줄·단추·찾기 칸 테두리는 그대로).
  const spaceTitle = space ? (space.isDefault ? '전체 워크스페이스' : space.name) : '홈';
  const headTitle = list === 'home' ? spaceTitle : LIST_TITLE[list];
  const swapFrom = useListSwap(list, headTitle, '검색');
  const [newMenu, setNewMenu] = useState(null);
  const sortButton = (
    <Select value={sort} options={ROOM_SORTS} aria-label="정렬과 보기" menuWidth={280} onChange={(v) => { writeRoomSort(v); setSort(v); }}
      trigger={({ expanded, toggle }) => <IconButton label="정렬과 보기" aria-haspopup="menu" aria-expanded={expanded} active={expanded} onClick={(e) => toggle(e.currentTarget)}><Icon.Sort size={15} /></IconButton>}
      footer={(close) => onReadAll && <MenuItem icon={<Icon.CheckAll size={16} />} disabled={!unreadIds.length} hint={unreadIds.length ? undefined : '안 읽은 것이 없어요'} onClick={() => { close(); onReadAll(unreadIds); }}>모두 읽음으로 표시</MenuItem>} />
  );
  const skeleton = <div className="side-skeleton" role="status" aria-label="목록을 불러오고 있어요">{[0, 1, 2, 3].map((i) => <span key={i} className="side-skeleton-row" style={{ '--sk-i': i }}><i className="sk" /><b className="sk" /></span>)}</div>;
  const failed = (
    <div className="side-empty side-first" role="alert">
      목록을 불러오지 못했어요.
      <button type="button" className="btn sm" onClick={onRetryRooms}>다시 시도</button>
    </div>
  );
  const groupRows = shownGroups.length > 0 || list === 'channel' || list === 'dm'
    ? <GroupRows kind={groupKind} groups={shownGroups} rooms={roomList} selected={groupSel || ALL_GROUP} onSelect={selectGroup} onCreate={() => onChatGroupAction(null, 'create', groupKind)} onAction={(id, type) => onChatGroupAction(id, type, groupKind)} />
    : null;
  const inGroup = groupSel ? (
    <>
      {inGroupRooms.map(row)}
      {inGroupRooms.length === 0 && (
        <div className="side-empty side-first">
          {`이 그룹에 넣은 ${KIND_NAME[groupKind]}${groupKind === 'dm' ? '가' : '이'} 없어요.`}
          <button type="button" className="btn sm" onClick={() => onChatGroupAction(groupSel, 'pick', groupKind)}>{KIND_NAME[groupKind]} 선택</button>
        </div>
      )}
    </>
  ) : null;
  const favoriteRows = favorites.length > 0 && (
    <>
      <div className="side-label"><Icon.Star size={11} filled />즐겨찾기<span className="side-label-n">{favorites.length}</span></div>
      {favorites.map(row)}
    </>
  );

  let body = null;
  if (list === 'home') {
    body = loadingRows ? skeleton : failedRows ? failed : (
      <>
        <div className="side-label">안 읽은 것{home.unread.length > 0 && <span className="side-label-n">{home.unread.length}</span>}</div>
        {home.unread.length ? home.unread.map(row) : <div className="side-empty">안 읽은 것이 없어요.</div>}
        {agentWaiting.length > 0 && (
          <>
            <div className="side-label">에이전트가 기다려요<span className="side-label-n">{agentWaiting.length}</span></div>
            {agentWaiting.map((item) => <AgentWaitRow key={item.key} item={item} onOpen={onAgentOpen} />)}
          </>
        )}
        {home.recent.length > 0 && (
          <>
            <div className="side-label">최근에 본 것<span className="side-label-n">{home.recent.length}</span></div>
            {home.recent.map(row)}
          </>
        )}
      </>
    );
  } else if (list === 'channel') {
    body = (
      <>
        {groupRows}
        {inGroup || (
          <>
            {favoriteRows}
            {plain.length > 0 && <div className="side-label"><span>채널</span><span className="side-label-n">{plain.length}</span></div>}
            {grouped ? groups.filter((g) => g.rooms.length > 0).map((g) => {
              const folded = isFolded(g.space.id);
              const name = g.space.isDefault ? '전체 워크스페이스' : g.space.name;
              const badge = foldedBadge(g, folded);
              return (
                <React.Fragment key={g.space.id}>
                  <div className="side-label space-group">
                    <button className="space-group-fold" onClick={() => toggleFold(g.space.id)} aria-expanded={!folded} title={`${name} 채널 ${folded ? '펼치기' : '접기'}`}>
                      {folded ? <Icon.Right size={12} /> : <Icon.Down size={12} />}<SpaceTile space={g.space} size="sm" />
                      <span className="space-group-name">{name}</span><span className="side-label-n">{g.rooms.length}</span>
                      {badge > 0 && <span className="badge space-group-badge">{badge > 99 ? '99+' : badge}</span>}
                    </button>
                    <button className="side-label-add" aria-label={`${name}에 새 채널`} title="새 채널" onClick={() => onNewInSpace?.(g.space.id)}><Icon.Plus size={14} /></button>
                  </div>
                  {!folded && g.rooms.map(row)}
                </React.Fragment>
              );
            }) : plain.map(row)}
            {/* 방 목록을 받는 중이거나 받지 못했으면 "참여한 채널이 없어요" 대신 그 상태를 보입니다. */}
            {/* 불러오는 중: 줄 모양의 뼈대예요. 300ms 뒤부터 빛이 위에서 아래로 지나가요(loading.css 의 .sk). 화면 읽기에는 글로 알려요. */}
            {loadingRows && skeleton}
            {failedRows && failed}
            {roomsLoad === 'ready' && ofKind.length === 0 && (
              <div className="side-empty side-first">
                참여한 채널이 없어요.
                <button type="button" className="btn sm primary" onClick={onNew}><Icon.Plus size={14} />새 채널</button>
              </div>
            )}
            <button className="side-label fold" onClick={toggleArchived} aria-expanded={showArchived}>
              보관한 채널<Icon.Chevron open={showArchived} size={12} />
            </button>
            {showArchived && (archived || []).filter((r) => !r.dm).map(row)}
            {showArchived && archived && !archived.some((r) => !r.dm) && <div className="side-empty">보관한 채널이 없어요.</div>}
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
            {plain.length > 0 && <div className="side-label"><span>다이렉트 메시지</span><span className="side-label-n">{plain.length}</span></div>}
            {plain.map(row)}
            {loadingRows && skeleton}
            {failedRows && failed}
            {roomsLoad === 'ready' && ofKind.length === 0 && (
              <div className="side-empty side-first">
                다이렉트 메시지가 없어요.
                <button type="button" className="btn sm primary" onClick={onNewDm}><Icon.Plus size={14} />새 다이렉트 메시지</button>
              </div>
            )}
          </>
        )}
      </>
    );
  } else if (list === 'alerts' && alerts) {
    body = <AlertsList {...alerts} />;
  }

  return (
    // motion: 여닫기 움직임 단계(lib/listMotion.js). 닫는 동안(data-list="closed")에는 누를 수 없고 읽기 프로그램·Tab 에서 빠집니다.
    <aside data-nav={list} className={`sidebar${motion ? ` list-${motion}` : ''}${swapFrom ? ' list-swap-in' : ''}`} data-list={motion === 'closing' ? 'closed' : 'open'} inert={motion === 'closing' || undefined} aria-hidden={motion === 'closing' || undefined}
      hidden={hidden} aria-label={list === 'home' ? '홈' : LIST_TITLE[list]} onAnimationEnd={onListAnimEnd(onMotionEnd)}>
      {/* 목록 머리: 홈은 지금 워크스페이스 이름(전체면 '전체 워크스페이스'), 채널·다이렉트 메시지·알림은 그 목록 이름. 오른쪽에 새로 만들기와 정렬과 보기(알림은 없음).
          정렬과 보기는 에이전트 목록의 '최근순' 고르기와 같은 부품(Select)·같은 메뉴에 '모두 읽음으로 표시'를 더한 것이고, 자리가 좁아 아이콘 단추로 엽니다.
          새로 만들기(+)는 정렬 왼쪽이라 목록을 바꿔도 정렬 단추는 제자리예요. 접기·펼치기 단추는 App 에 하나(.list-toggle). 워크스페이스 바꾸기·계정은 왼쪽 막대(Rail)에 있습니다. */}
      <ListHead title={headTitle} label={list === 'home' ? '홈' : LIST_TITLE[list]} tip={list === 'home' ? space?.name : undefined} from={swapFrom}>
        {list === 'home' && <IconButton label="새로 만들기" aria-haspopup="menu" aria-expanded={!!newMenu} active={!!newMenu} onClick={(e) => setNewMenu(newMenu ? null : e.currentTarget)}><Icon.Compose size={15} /></IconButton>}
        {list === 'channel' && <IconButton label="새 채널" shortcut="⌘N" aria-keyshortcuts="Meta+N" onClick={onNew}><Icon.Plus size={15} /></IconButton>}
        {list === 'dm' && <IconButton label="새 다이렉트 메시지" onClick={onNewDm}><Icon.Plus size={15} /></IconButton>}
        {list !== 'alerts' && sortButton}
      </ListHead>
      {newMenu && (
        <Menu anchor={newMenu} keyNav onClose={() => setNewMenu(null)} width={220} label="새로 만들기">
          <MenuItem icon={<Icon.Channels size={16} />} hint="⌘N" onClick={() => { setNewMenu(null); onNew(); }}>새 채널</MenuItem>
          <MenuItem icon={<Icon.Dm size={16} />} onClick={() => { setNewMenu(null); onNewDm(); }}>새 다이렉트 메시지</MenuItem>
        </Menu>
      )}
      {/* 찾기 칸: 누르면 ⌘K 검색(채널·다이렉트 메시지 이름과 메시지)이 열려요. 다섯 목록 모두 같은 부품·자리(components/ListFind.jsx).
          둘째 칸을 접어도 ⌘K 로 같은 검색이 열려요(막대의 검색 단추는 목록을 접었을 때만 보임). */}
      {onSearch && <ListFind placeholder="검색" kbd="⌘K" keyshortcuts="Meta+K" onOpen={onSearch} from={swapFrom?.find} />}

      <div className="room-list" ref={listRef} onMouseEnter={() => setFrozen(sorted.map((r) => r.id))} onMouseLeave={() => setFrozen(null)}>
        {body}
      </div>

      {/* 열쇠 확인 요청: 다른 구성원이 열쇠를 요청했는데 자동으로 건넬 수 없어 내 확인을 기다리는 것. 설정 › 계정에서 하나씩 엽니다. */}
      {keyAsks > 0 && (
        <button className="pending-row" onClick={onSettings}>
          <Icon.PersonAdd size={16} /><span>메시지 보기 요청</span><span className="badge accent">{keyAsks}</span>
        </button>
      )}
      <AgentFoot onOpen={onAgentSettings} />
      {resize /* 오른쪽 경계: 끌어서 칸 너비를 바꿈(App 이 에이전트 목록과 같은 너비로 맞춤) */}
    </aside>
  );
}

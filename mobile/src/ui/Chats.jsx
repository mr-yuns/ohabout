// 채널 탭·DM 탭(2026-12 사용자 결정: 예전 대화 탭의 한 목록을 종류별 두 탭으로): 머리줄 왼쪽 워크스페이스·오른쪽 새로 만들기(연필)와 알림 단추(종),
// 큰 제목, 채운 찾기 칸, 거르기 칩 한 줄([전체][안 읽음] + 그 탭의 종류가 든 즐겨찾는 그룹, ChatGroups.jsx), 그 아래 최근 순 한 목록(즐겨찾기는 맨 위),
// 채널 탭 끝의 '보관한 채널' 줄(다이렉트 메시지는 보관이 없어요).
// kind: 'channel' · 'dm'. 즐겨찾는 그룹은 저장 모양을 그대로 두고 그 탭의 종류만 보여요(navLists.js groupsForKind).
import React, { useEffect, useMemo, useState } from 'react';
import { Empty, ErrorState, Icon, IconButton, Skeleton, usePull } from './parts.jsx';
import { useArrivals } from '@app/lib/arrivals.js';
import { RoomRow, byRecent } from './Rooms.jsx';
import { BigHead, BigTitle, NoticeBell, SearchField } from './tabParts.jsx';
import { ChatFind } from './Search.jsx';
import { GroupChips, RoomGroupSheet } from './ChatGroups.jsx';
import { roomsInSpace, showSwitcher } from './workspace.js';
import { ALL_GROUP, filterByGroup, validSelection } from '@app/lib/chatGroups.js';
import { groupsForKind, roomsOfKind } from './navLists.js';
import './conversations.css';
import './chatsFidelity.css';

// 탭마다 다른 글(한 방을 가리키는 글은 그 방의 종류로, 2026-12 명칭)
export const KIND_TEXT = {
  channel: {
    title: '채널', search: '채널 검색', compose: '새 채널', filter: '채널 거르기',
    none: '아직 참여한 채널이 없어요', noneInSpace: '이 워크스페이스에는 아직 채널이 없어요', noneHint: '새 채널을 만들어 사람들과 이야기해 보세요.',
    unread: '안 읽은 채널이 없어요', empty: '채널이 없어요.', match: (q) => `‘${q}’ 이(가) 들어간 채널이 없어요.`,
    groupEmpty: '이 그룹에 넣은 채널이 없어요', pick: '채널 선택',
  },
  dm: {
    title: '다이렉트 메시지', search: '다이렉트 메시지 검색', compose: '새 다이렉트 메시지', filter: '다이렉트 메시지 거르기',
    none: '아직 다이렉트 메시지가 없어요', noneInSpace: '이 워크스페이스에는 아직 다이렉트 메시지가 없어요', noneHint: '한 사람을 골라 다이렉트 메시지를 보내 보세요.',
    unread: '안 읽은 다이렉트 메시지가 없어요', empty: '다이렉트 메시지가 없어요.', match: (q) => `‘${q}’ 이(가) 들어간 다이렉트 메시지가 없어요.`,
    groupEmpty: '이 그룹에 넣은 다이렉트 메시지가 없어요', pick: '다이렉트 메시지 선택',
  },
};

export default function Chats({ c, active = true, kind = 'channel', rooms, loading, problem, problemCode, conn, onOpen, onRefresh }) {
  const T = KIND_TEXT[kind];
  const [finding, setFinding] = useState(false); // 찾기 칸을 눌러 연 찾기 화면(제목·칩이 접히고 [취소])
  useEffect(() => { if (!active) setFinding(false); }, [active]); // 탭이 바뀌거나 방이 덮이면 닫아요(안 보이는 [취소]를 뒤로 가기가 누르지 않게)
  const [longRoom, setLongRoom] = useState(null);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [archived, setArchived] = useState(null);
  const { bind, indicator } = usePull(onRefresh);
  const allGroups = c.shared.chatGroups;
  // 이 탭에 보일 그룹(Mac 과 같은 규칙, navLists.js groupsForKind): 앞 글자(c-·d-)가 있으면 그 탭에만, 예전 그룹은 든 방의 종류로
  const groups = useMemo(() => groupsForKind(allGroups, c.rooms || rooms, kind), [allGroups, c.rooms, rooms, kind]);
  const selected = validSelection(groups, c.groupSel?.[kind]);
  const setSel = (id) => c.setGroupSel(kind, id);
  // 고른 워크스페이스에 보이는 방만 다룹니다(검색·칩·개수 모두 그 안에서). 규칙은 Mac 과 같은 visibleInSpace.
  const space = c.space || null;
  const joined = useMemo(() => roomsInSpace(roomsOfKind(rooms, kind).filter((r) => r.joined && !r.archived), space), [rooms, kind, space]);
  const archivedShown = useMemo(() => (archived ? roomsInSpace(roomsOfKind(archived, kind), space) : null), [archived, kind, space]);
  const shown = useMemo(() => byRecent(joined), [joined]);
  // 거르기 칩(이 기기에서만 기억): 전체·안 읽음. 즐겨찾는 그룹 칩을 고르면 '전체'로 돌아감
  const [filter, setFilter] = useState('all');
  const inGroup = selected !== ALL_GROUP ? filterByGroup(shown, groups, selected) : null;
  const byFilter = (list) => (filter === 'unread' ? list.filter((r) => (r.unread || 0) > 0) : list);
  const list = inGroup || byFilter(shown);
  const ordered = [...list.filter((r) => r.favorite), ...list.filter((r) => !r.favorite)]; // 즐겨찾기는 맨 위
  // 카드로 묶기: 거르지 않았을 때는 [즐겨찾기] 카드 + [모든 채널] 카드, 거르거나 그룹을 골랐을 때는 그 이름의 카드 하나
  const filtered = inGroup || filter !== 'all';
  const favs = ordered.filter((r) => r.favorite);
  const cards = filtered
    ? [{ key: 'one', title: inGroup ? groups.find((g) => g.id === selected)?.name || T.title : '안 읽음', n: ordered.length, rows: ordered }]
    : [...(favs.length ? [{ key: 'fav', title: '즐겨찾기', n: 0, rows: favs }] : []), { key: 'all', title: `모든 ${T.title}`, n: ordered.length - favs.length, rows: ordered.filter((r) => !r.favorite) }].filter((g) => g.rows.length);
  const unreadN = joined.filter((r) => (r.unread || 0) > 0).length;
  // 소켓이 재연결 중일 때 목록 요청의 일시적인 연결 오류를 중복해서 보여주지 않습니다.
  const reconnecting = conn?.status === 'waiting' || conn?.status === 'connecting';
  const visibleProblem = problem && !(reconnecting && problemCode === 'offline') ? problem : '';
  const compose = () => c.go(kind === 'dm' ? 'dmPick' : 'groupPick');
  const toggleArchived = () => {
    const next = !archivedOpen;
    setArchivedOpen(next);
    if (next && !archived) c.room.api('GET', '/api/rooms?archived=1').then((r) => setArchived(r.rooms || [])).catch(() => setArchived([]));
  };
  // 목록을 불러온 뒤 온 줄·새로 생긴 방만 차례로 떠오릅니다(@app/lib/arrivals.js).
  const enter = useArrivals(rooms.map((r) => r.id), !(loading && !rooms.length));
  const row = (r) => <RoomRow key={r.id} r={r} onOpen={onOpen} onLong={setLongRoom} enter={enter(r.id)} />;

  return (
    <div className={`screen tab-screen home-screen chats-screen ${kind}-screen`}>
      {finding ? <ChatFind c={c} joined={joined} placeholder={kind === 'dm' ? '다이렉트 메시지와 메시지 검색' : '채널과 메시지 검색'} noun={T.title} none={T.match} onClose={() => setFinding(false)} /> : null}
      <BigHead title={T.title} right={<><IconButton icon="Compose" label={T.compose} onClick={compose} size={22} /><NoticeBell c={c} /></>} />
      <div className="scroll list-scroll" {...bind}>
        {indicator}
        <BigTitle title={T.title} />
        <SearchField value="" onChange={() => {}} placeholder={T.search} onActivate={() => setFinding(true)} />
        {!loading && !(problem && !rooms.length) && !joined.length ? null : <GroupChips c={c} kind={kind} label={T.filter} groups={groups} rooms={joined} selected={selected} onSelect={(id) => { setFilter('all'); setSel(id); }}
          kinds={[{ id: 'all', label: '전체' }, { id: 'unread', label: '안 읽음', n: unreadN }]}
          kindValue={selected === ALL_GROUP ? filter : ''} onKind={(k) => { setFilter(k); setSel(ALL_GROUP); }} />}
        {visibleProblem && !rooms.length ? <ErrorState text={visibleProblem} onRetry={onRefresh} /> : null}
        {visibleProblem && rooms.length ? <p className="inline-error" role="alert"><Icon.Info size={16} /> {visibleProblem}</p> : null}
        {loading && !rooms.length ? <Skeleton rows={8} /> : null}
        {!loading && !(problem && !rooms.length) && !joined.length ? (
          <Empty icon={kind === 'dm' ? 'Chat' : 'Hash'} title={showSwitcher(c.spaces) ? T.noneInSpace : T.none} action={<button type="button" className="btn primary" onClick={compose}><Icon.Compose size={18} /> {T.compose}</button>}>{T.noneHint}</Empty>
        ) : null}
        {joined.length ? (ordered.length ? <div className="list-swap" key={`${filter}:${selected}`}>{cards.map((g) => (
          <section key={g.key} className="task-group home-group">
            <h2><span className="home-group-t">{g.title}</span>{g.n ? <span className="home-group-n">{g.n}</span> : null}</h2>
            <ul className="rows">{g.rows.map(row)}</ul>
          </section>
        ))}</div> : (
          inGroup
            ? <Empty icon={kind === 'dm' ? 'Chat' : 'Channels'} title={T.groupEmpty} action={<button type="button" className="btn" onClick={() => c.go('chatGroup', { fields: 'rooms', groupId: selected, kind })}>{T.pick}</button>} />
            : <p className="sec-empty">{filter === 'unread' ? T.unread : T.empty}</p>
        )) : null}
        {kind === 'channel' && !inGroup && joined.length ? (
          <>
            <button type="button" className="archive-row" aria-expanded={archivedOpen} onClick={toggleArchived}>
              <span className="archive-icon" aria-hidden="true"><Icon.Archive size={18} /></span><span className="archive-name">보관한 채널</span>{archivedShown ? <b>{archivedShown.length}</b> : null}<Icon.Chevron open={archivedOpen} size={14} />
            </button>
            {archivedOpen && archivedShown && archivedShown.length ? <ul className="rows">{byRecent(archivedShown).map((r) => <RoomRow key={r.id} r={r} onOpen={onOpen} />)}</ul> : null}
            {archivedOpen && archivedShown && !archivedShown.length ? <p className="sec-empty">보관한 채널이 없어요.</p> : null}
          </>
        ) : null}
      </div>
      <RoomGroupSheet c={c} kind={kind} groups={groups} room={longRoom} onClose={() => setLongRoom(null)} />
    </div>
  );
}

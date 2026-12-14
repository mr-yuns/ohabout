// 채널 탭·DM 탭(2026-12 사용자 결정: 예전 대화 탭의 한 목록을 종류별 두 탭으로): 머리줄 왼쪽 워크스페이스·오른쪽 새로 만들기(연필)와 알림 단추(종),
// 큰 제목, 채운 찾기 칸, 거르기 칩 한 줄([전체][안 읽음] + 그 탭의 종류가 든 즐겨찾는 그룹, ChatGroups.jsx), 그 아래 최근 순 한 목록(즐겨찾기는 맨 위),
// 채널 탭 끝의 '보관한 채널' 줄(다이렉트 메시지는 보관이 없어요).
// kind: 'channel' · 'dm'. 즐겨찾는 그룹은 저장 모양을 그대로 두고 그 탭의 종류만 보여요(navLists.js groupsForKind).
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { Empty, ErrorLine, ErrorState, Icon, IconButton, Skeleton, haptic, usePull } from './parts.jsx';
import { useArrivals } from '@app/lib/arrivals.js';
import { RoomRow, byRecent } from './Rooms.jsx';
import { BigHead, BigTitle, NoticeBell, SearchField } from './tabParts.jsx';
import { ChatFind } from './Search.jsx';
import { GroupChips } from './ChatGroups.jsx';
import { useRoomActions } from './RowActions.jsx';
import { roomsInSpace, showSwitcher } from './workspace.js';
import { SpaceSwitcher } from './Home.jsx';
import { ALL_GROUP, filterByGroup, validSelection } from '@app/lib/chatGroups.js';
import { groupsForKind, roomsOfKind } from './navLists.js';
import { dmShown } from '@app/lib/dmList.js';
import './conversations.css';
import './chatsFidelity.css';

// 탭마다 다른 글(한 방을 가리키는 글은 그 방의 종류로, 2026-12 명칭)
export const kindText = (kind, t) => (kind === 'dm' ? {
  title: t('nav.lists.dm'), search: t('mobile.chats.dm.search'), compose: t('nav.newDm'), filter: t('mobile.chats.dm.filter'),
  none: t('mobile.chats.dm.none'), noneInSpace: t('mobile.chats.dm.noneInSpace'), noneHint: t('mobile.chats.dm.noneHint'),
  unread: t('mobile.chats.dm.unread'), empty: t('nav.group.dm.none'), match: (q) => t('mobile.chats.dm.match', { q }),
  groupEmpty: t('mobile.chats.dm.groupEmpty'), pick: t('nav.group.dm.pick'), all: t('mobile.chats.dm.all'), findPh: t('mobile.chats.dm.findPh'),
} : {
  title: t('nav.lists.channel'), search: t('mobile.chats.channel.search'), compose: t('nav.newChannel'), filter: t('mobile.chats.channel.filter'),
  none: t('mobile.chats.channel.none'), noneInSpace: t('mobile.chats.channel.noneInSpace'), noneHint: t('mobile.chats.channel.noneHint'),
  unread: t('mobile.chats.channel.unread'), empty: t('mobile.chats.channel.empty'), match: (q) => t('mobile.chats.channel.match', { q }),
  groupEmpty: t('mobile.chats.channel.groupEmpty'), pick: t('nav.group.channel.pick'), all: t('mobile.chats.channel.all'), findPh: t('mobile.chats.channel.findPh'),
});

export default function Chats({ c, active = true, reselect = 0, kind = 'channel', rooms, loading, problem, problemCode, conn, onOpen, onRefresh }) {
  const { t } = useT();
  const T = kindText(kind, t);
  const [finding, setFinding] = useState(false); // 찾기 칸을 눌러 연 찾기 화면(제목·칩이 접히고 [취소])
  useEffect(() => { if (!active) setFinding(false); }, [active]); // 탭이 바뀌거나 방이 덮이면 닫아요(안 보이는 [취소]를 뒤로 가기가 누르지 않게)
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [archived, setArchived] = useState(null);
  // 당겨서 새로고침(U-095): 목록·내 차례(onRefresh = c.pullAll, 실패하면 던짐)와 채널 탭이면 보관한 채널 목록도 함께 받아요.
  const pullList = useCallback(async () => {
    const archivedNow = kind === 'channel' ? c.room.api('GET', '/api/rooms?archived=1').then((r) => setArchived(r.rooms || []), () => {}) : null;
    await Promise.all([onRefresh(), archivedNow]);
  }, [onRefresh, kind, c.room]);
  const { bind, indicator, error: pullError } = usePull(pullList);
  const allGroups = c.shared.chatGroups;
  // 이 탭에 보일 그룹(Mac 과 같은 규칙, navLists.js groupsForKind): 앞 글자(c-·d-)가 있으면 그 탭에만, 예전 그룹은 든 방의 종류로
  const groups = useMemo(() => groupsForKind(allGroups, c.rooms || rooms, kind), [allGroups, c.rooms, rooms, kind]);
  const selected = validSelection(groups, c.groupSel?.[kind]);
  const setSel = (id) => c.setGroupSel(kind, id);
  // 고른 워크스페이스에 보이는 방만 다룹니다(검색·칩·개수 모두 그 안에서). 규칙은 Mac 과 같은 visibleInSpace.
  const space = c.space || null;
  // 나간(내 화면의 글을 지운) 다이렉트 메시지는 새 글이 올 때까지 목록에서 빼요(Mac 과 같은 규칙 @app/lib/dmList.js dmShown).
  const joined = useMemo(() => roomsInSpace(roomsOfKind(rooms, kind).filter((r) => r.joined && !r.archived && dmShown(r)), space), [rooms, kind, space]);
  const archivedShown = useMemo(() => (Array.isArray(archived) ? roomsInSpace(roomsOfKind(archived, kind), space) : null), [archived, kind, space]);
  const shown = useMemo(() => byRecent(joined), [joined]);
  // 거르기 칩(이 기기에서만 기억): 전체·안 읽음. 즐겨찾는 그룹 칩을 고르면 '전체'로 돌아감
  const [filter, setFilter] = useState('all');
  // 맨 위에서 지금 탭을 다시 누르면(U-114) 첫 화면으로: 찾기 닫고, 거르기·그룹을 풀어요.
  useEffect(() => { if (!reselect) return; setFinding(false); setFilter('all'); setSel(ALL_GROUP); }, [reselect]); // eslint-disable-line react-hooks/exhaustive-deps
  const inGroup = selected !== ALL_GROUP ? filterByGroup(shown, groups, selected) : null;
  const byFilter = (list) => (filter === 'unread' ? list.filter((r) => (r.unread || 0) > 0) : list);
  const list = inGroup || byFilter(shown);
  const ordered = [...list.filter((r) => r.favorite), ...list.filter((r) => !r.favorite)]; // 즐겨찾기는 맨 위
  // 카드로 묶기: 거르지 않았을 때는 [즐겨찾기] 카드 + [모든 채널] 카드, 거르거나 그룹을 골랐을 때는 그 이름의 카드 하나
  const filtered = inGroup || filter !== 'all';
  const favs = ordered.filter((r) => r.favorite);
  const cards = filtered
    ? [{ key: 'one', title: inGroup ? groups.find((g) => g.id === selected)?.name || T.title : t('mobile.chats.unreadChip'), n: ordered.length, rows: ordered }]
    : [...(favs.length ? [{ key: 'fav', title: t('nav.people.favorites'), n: 0, rows: favs }] : []), { key: 'all', title: T.all, n: ordered.length - favs.length, rows: ordered.filter((r) => !r.favorite) }].filter((g) => g.rows.length);
  const unreadN = joined.filter((r) => (r.unread || 0) > 0).length;
  // 소켓이 재연결 중일 때 목록 요청의 일시적인 연결 오류를 중복해서 보여주지 않습니다.
  const reconnecting = conn?.status === 'waiting' || conn?.status === 'connecting';
  const visibleProblem = problem && !(reconnecting && problemCode === 'offline') ? problem : '';
  const compose = () => c.go(kind === 'dm' ? 'dmPick' : 'groupPick');
  const browse = () => c.go('browseChannels'); // 채널 둘러보기(공개 채널 찾아 참여, Mac 채널 목록 머리의 같은 단추)
  // 보관한 채널은 채널 탭을 열 때 한 번 받아 둬요: 0개면 줄을 숨기고(소유자 결정 PR-08), 받지 못하면 줄을 두고 펼치면 안내 + [다시 시도](점검 B-004).
  const loadArchived = useCallback(() => {
    setArchived(null);
    c.room.api('GET', '/api/rooms?archived=1').then((r) => setArchived(r.rooms || []), () => setArchived('failed'));
  }, [c.room]);
  useEffect(() => { if (kind === 'channel' && active && archived === null) loadArchived(); }, [kind, active]); // eslint-disable-line react-hooks/exhaustive-deps
  // 채널을 보관하거나 풀면 내 채널 목록이 바뀌어요: 받아 둔 보관 목록도 줄을 숨기지 않은 채 다시 받아요(처음 받기 전에는 위 효과가 받음).
  const roomIds = (rooms || []).map((r) => (r.archived ? `${r.id}:a` : r.id)).join(',');
  useEffect(() => {
    if (kind !== 'channel' || !active || !Array.isArray(archived)) return;
    c.room.api('GET', '/api/rooms?archived=1').then((r) => setArchived(r.rooms || []), () => {});
  }, [roomIds]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggleArchived = () => setArchivedOpen((open) => !open);
  // 목록을 불러온 뒤 온 줄·새로 생긴 방만 차례로 떠오릅니다(@app/lib/arrivals.js).
  const enter = useArrivals(rooms.map((r) => r.id), !(loading && !rooms.length));
  // 줄 동작(P2): 밀기 칸과 길게 누르기 시트(Mac 줄 메뉴와 같은 항목·권한), 확인·방 정보 시트(RowActions.jsx). 보관한 채널 줄도 같은 길(보관 해제)
  const actions = useRoomActions({ c, kind, groups });
  const row = (r) => <RoomRow key={r.id} r={r} onOpen={onOpen} onLong={actions.openMenu} swipe={actions.swipeFor(r)} enter={enter(r.id)} />;

  return (
    <div className={`screen tab-screen home-screen chats-screen ${kind}-screen`}>
      {finding ? <ChatFind c={c} joined={joined} placeholder={T.findPh} noun={T.title} none={T.match} onClose={() => setFinding(false)} /> : null}
      <BigHead title={T.title} right={<><IconButton icon="Compose" label={T.compose} onClick={compose} size={22} /><NoticeBell c={c} /></>} />
      <div className="scroll list-scroll" {...bind}>
        {indicator}
        <BigTitle title={T.title} />
        {/* 워크스페이스 고르개(U-111): 홈과 같은 자리·같은 시트. 이 탭도 고른 워크스페이스의 방만 보여요. */}
        <SpaceSwitcher c={c} />
        <SearchField value="" onChange={() => {}} placeholder={T.search} onActivate={() => setFinding(true)} />
        {/* 칩 줄은 이 탭에 방이 있을 때만(U-105: 비었는데 그룹 칩만 남지 않게) */}
        {!joined.length ? null : <GroupChips c={c} kind={kind} label={T.filter} groups={groups} rooms={joined} selected={selected} onSelect={(id) => { setFilter('all'); setSel(id); }}
          kinds={[{ id: 'all', label: t('nav.allGroups') }, { id: 'unread', label: t('mobile.chats.unreadChip'), n: unreadN }]}
          kindValue={selected === ALL_GROUP ? filter : ''} onKind={(k) => { setFilter(k); setSel(ALL_GROUP); }} />}
        {/* 보일 것이 없을 때만 오류 화면 하나: [다시 시도] + '아래로 당겨도 다시 시도해요.'(U-095). 목록이 있으면 실패 한 줄(당기기 실패 줄이 있으면 그것만). */}
        {visibleProblem && !rooms.length && !pullError ? <ErrorState text={visibleProblem} onRetry={() => { void onRefresh().catch(() => {}); }} hint={t('mobile.parts.pullHint')} /> : null}
        {visibleProblem && rooms.length && !pullError ? <ErrorLine text={visibleProblem} onRetry={() => { haptic('tap'); void onRefresh().catch(() => {}); }} /> : null}
        {loading && !rooms.length ? <Skeleton rows={8} /> : null}
        {!loading && !(problem && !rooms.length) && !joined.length ? (
          <Empty icon={kind === 'dm' ? 'Chat' : 'Hash'} title={showSwitcher(c.spaces) ? T.noneInSpace : T.none} action={<div className="empty-actions">
            <button type="button" className="btn primary" onClick={compose}><Icon.Compose size={18} /> {T.compose}</button>
            {kind === 'channel' ? <button type="button" className="btn" onClick={browse}><Icon.Globe size={18} /> {t('nav.browseChannels')}</button> : null}
          </div>}>{T.noneHint}</Empty>
        ) : null}
        {joined.length ? (ordered.length ? <div className="list-swap" key={`${filter}:${selected}`}>{cards.map((g) => (
          <section key={g.key} className="task-group home-group">
            <h2><span className="home-group-t">{g.title}</span>{g.n ? <span className="home-group-n">{g.n}</span> : null}</h2>
            <ul className="rows">{g.rows.map(row)}</ul>
            {/* 그룹을 고른 채면 목록 맨 아래 '전체 채널 보기'(U-105, 칩의 [×]와 같은 일) */}
            {inGroup ? <button type="button" className="archive-row browse-row group-all-row" onClick={() => { haptic('select'); setSel(ALL_GROUP); }}>
              <span className="archive-icon" aria-hidden="true"><Icon.Channels size={18} /></span><span className="browse-row-name">{t('mobile.chats.allChannels', { dm: kind === 'dm' })}</span><Icon.Right size={14} />
            </button> : null}
          </section>
        ))}</div> : (
          inGroup
            ? <Empty icon={kind === 'dm' ? 'Chat' : 'Channels'} title={T.groupEmpty} primary={{ label: T.pick, onClick: () => c.go('chatGroup', { fields: 'rooms', groupId: selected, kind }) }} secondary={{ label: t('mobile.chats.allChannels', { dm: kind === 'dm' }), onClick: () => setSel(ALL_GROUP) }} />
            : <p className="sec-empty">{filter === 'unread' ? T.unread : T.empty}</p>
        )) : null}
        {/* 채널 둘러보기는 그룹을 골랐어도 늘 맨 아래(U-105) */}
        {kind === 'channel' && joined.length ? (
          <div className="archive-block">
            <button type="button" className="archive-row browse-row" onClick={browse}>
              <span className="archive-icon" aria-hidden="true"><Icon.Globe size={18} /></span><span className="browse-row-name">{t('nav.browseChannels')}</span><Icon.Right size={14} />
            </button>
          </div>
        ) : null}
        {kind === 'channel' && !inGroup && joined.length && (archived === 'failed' || archivedShown?.length) ? (
          <div className="archive-block">
            <button type="button" className="archive-row" aria-expanded={archivedOpen} onClick={toggleArchived}>
              <span className="archive-icon" aria-hidden="true"><Icon.Archive size={18} /></span><span className="archive-name">{t('nav.archived.channels')}</span>{archivedShown ? <b>{archivedShown.length}</b> : null}<Icon.Chevron open={archivedOpen} size={14} />
            </button>
            {archivedOpen && archivedShown?.length ? <ul className="rows">{byRecent(archivedShown).map((r) => <RoomRow key={r.id} r={r} onOpen={onOpen} onLong={actions.openMenu} swipe={actions.swipeFor(r)} />)}</ul> : null}
            {archivedOpen && archived === 'failed' ? <ErrorLine className="sec-empty" text={t('mobile.chats.archivedFailed')} onRetry={loadArchived} /> : null}
          </div>
        ) : null}
      </div>
      {actions.elements}
    </div>
  );
}

// 채널 탭·DM 탭(2026-12 사용자 결정: 예전 대화 탭의 한 목록을 종류별 두 탭으로): 머리줄 오른쪽 새로 만들기(연필) 하나(B2: 종은 홈에만, 워크스페이스는 홈 큰 제목 아래에서 고르고 이 탭은 따라요),
// 큰 제목, 그 아래 찾기 칸, 거르기 칩 한 줄([전체][안 읽음] + 그 탭의 종류가 든 즐겨찾는 그룹, ChatGroups.jsx), 그 아래 최근 순 한 목록(즐겨찾기는 맨 위),
// 채널 탭 끝의 '보관한 채널' 줄(다이렉트 메시지는 보관이 없어요).
// kind: 'channel' · 'dm'. 즐겨찾는 그룹은 저장 모양을 그대로 두고 그 탭의 종류만 보여요(navLists.js groupsForKind).
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { Empty, Icon, IconButton, LoadFailed, Skeleton, usePull, useScreenFail } from './parts.jsx';
import { useArrivals } from '@app/lib/arrivals.js';
import { nearListEnd } from '@app/lib/roomFeed.js';
import { RoomRow, byRecent } from './Rooms.jsx';
import { BigHead, BigTitle, SearchField } from './tabParts.jsx';
import { matchesQuery } from '../../../app/electron/choseong.mjs';
import { GroupChips } from './ChatGroups.jsx';
import { useRoomActions } from './RowActions.jsx';
import { roomsInSpace, showSwitcher } from './workspace.js';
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
  groupEmpty: t('mobile.chats.dm.groupEmpty'), pick: t('nav.group.dm.pick'), all: t('mobile.chats.dm.all'),
} : {
  title: t('nav.lists.channel'), search: t('mobile.chats.channel.search'), compose: t('nav.newChannel'), filter: t('mobile.chats.channel.filter'),
  none: t('mobile.chats.channel.none'), noneInSpace: t('mobile.chats.channel.noneInSpace'), noneHint: t('mobile.chats.channel.noneHint'),
  unread: t('mobile.chats.channel.unread'), empty: t('mobile.chats.channel.empty'), match: (q) => t('mobile.chats.channel.match', { q }),
  groupEmpty: t('mobile.chats.channel.groupEmpty'), pick: t('nav.group.channel.pick'), all: t('mobile.chats.channel.all'),
});

export default function Chats({ c, active = true, reselect = 0, kind = 'channel', rooms, loading, problem, problemCode, conn, onOpen, onRefresh }) {
  const { t } = useT();
  const T = kindText(kind, t);
  // 찾기 칸은 이 목록을 이름으로 거르기만 해요(B9). 메시지까지 찾는 화면은 홈의 찾기 하나.
  const [q, setQ] = useState('');
  const query = q.trim();
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [archived, setArchived] = useState(null);
  // 당겨서 새로고침(U-095): 목록·내 차례(onRefresh = c.pullAll, 실패하면 던짐)와 채널 탭이면 보관한 채널 목록도 함께 받아요.
  const pullList = useCallback(async () => {
    const archivedNow = kind === 'channel' ? c.room.api('GET', '/api/rooms?archived=1').then((r) => setArchived(r.rooms || []), () => {}) : null;
    await Promise.all([onRefresh(), archivedNow]);
  }, [onRefresh, kind, c.room]);
  const { bind, indicator } = usePull(pullList);
  // 방 목록 쪽 받기(설계 H4c·6장): 쪽으로 받는 중이면 아래로 스크롤해 끝에서 한 화면 앞까지 왔을 때 다음 쪽 하나(받는 중·실패한 뒤에는 부르지 않음).
  // 실패는 앱 맨 위 안내 띠의 ↻ 로 다시 받아요(MobileApp). 끝 줄이 보인 채로 멈춰 있으면 더 받지 않아요.
  // 위에서 당겨서 새로고침(usePull, 첫 쪽부터 다시)과 자리를 나눠요: 맨 위·iOS 튕김(scrollTop 0 이하)의 스크롤 사건은 짧은 목록이라 끝이 함께 보여도 다음 쪽을 부르지 않아요(@app/lib/roomFeed.js nearListEnd).
  const more = c.roomsMore || null;
  // 지금 워크스페이스에 보일 이 탭 종류(채널·DM) 줄이 늘 때까지 이어 받게 거르개를 넘겨요(MobileApp moreRooms, 최대 5쪽).
  const moreRows = () => more?.onMore((r) => !!r.dm === (kind === 'dm') && r.joined && !r.archived && roomsInSpace([r], c.space || null).length > 0);
  const lastTop = useRef(0);
  const nearEnd = (event) => {
    const el = event.currentTarget;
    const prev = lastTop.current;
    lastTop.current = el.scrollTop;
    if (more && !more.loading && !more.failed && nearListEnd(el, prev)) moreRows();
  };
  // 목록이 짧아 스크롤되지 않을 때는 끝에서 손가락을 위로 밀면(아래로 내리는 몸짓, 24px 넘게) 다음 쪽 하나(Mac 의 아래로 굴림과 같음).
  // 위에서 아래로 당기는 새로고침(usePull)과 방향이 반대라 겹치지 않아요.
  const pushY = useRef(null);
  const pushStart = (e) => { pushY.current = e.touches?.[0]?.clientY ?? null; bind.onTouchStart?.(e); };
  const pushMove = (e) => {
    bind.onTouchMove?.(e);
    const y = e.touches?.[0]?.clientY;
    const el = e.currentTarget;
    if (pushY.current == null || y == null || pushY.current - y <= 24) return;
    pushY.current = null;
    if (more && !more.loading && !more.failed && el.scrollHeight - el.scrollTop - el.clientHeight <= 1) moreRows();
  };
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
  // 맨 위에서 지금 탭을 다시 누르면(U-114) 첫 화면으로: 찾기 칸을 비우고, 거르기·그룹을 풀어요.
  useEffect(() => { if (!reselect) return; setQ(''); setFilter('all'); setSel(ALL_GROUP); }, [reselect]); // eslint-disable-line react-hooks/exhaustive-deps
  const inGroup = selected !== ALL_GROUP ? filterByGroup(shown, groups, selected) : null;
  const byFilter = (list) => (filter === 'unread' ? list.filter((r) => (r.unread || 0) > 0) : list);
  const byName = (list) => (query ? list.filter((r) => matchesQuery(r.title, query)) : list);
  const list = byName(inGroup || byFilter(shown));
  const ordered = [...list.filter((r) => r.favorite), ...list.filter((r) => !r.favorite)]; // 즐겨찾기는 맨 위
  // 카드로 묶기: 거르지 않았을 때는 [즐겨찾기] 카드 + [모든 채널] 카드, 거르거나 그룹을 골랐을 때는 그 이름의 카드 하나
  // 덜 받은 동안(more)은 카드 머리의 방 수를 그리지 않아요(받은 줄 수라 실제보다 적어요, Mac 사이드바와 같음).
  const filtered = inGroup || filter !== 'all';
  const favs = ordered.filter((r) => r.favorite);
  const cards = filtered
    ? [{ key: 'one', title: inGroup ? groups.find((g) => g.id === selected)?.name || T.title : t('mobile.chats.unreadChip'), n: more ? 0 : ordered.length, rows: ordered }]
    : [...(favs.length ? [{ key: 'fav', title: t('nav.people.favorites'), n: 0, rows: favs }] : []), { key: 'all', title: T.all, n: more ? 0 : ordered.length - favs.length, rows: ordered.filter((r) => !r.favorite) }].filter((g) => g.rows.length);
  const unreadN = joined.filter((r) => (r.unread || 0) > 0).length;
  // 소켓이 재연결 중일 때 목록 요청의 일시적인 연결 오류를 중복해서 보여주지 않습니다.
  const reconnecting = conn?.status === 'waiting' || conn?.status === 'connecting';
  const visibleProblem = problem && !(reconnecting && problemCode === 'offline') ? problem : '';
  const compose = () => c.go(kind === 'dm' ? 'dmPick' : 'groupPick');
  const browse = () => c.go('browseChannels'); // 채널 둘러보기(공개 채널 찾아 참여, Mac 채널 목록 머리의 같은 단추)
  // 보관한 채널은 채널 탭을 열 때 한 번 받아 둬요: 0개면 줄을 숨기고(소유자 결정 PR-08), 받지 못하면 줄을 두고 펼치면 중립 한 줄 + 앱 맨 위 안내 띠의 ↻(점검 B-004).
  const loadArchived = useCallback(() => {
    setArchived(null);
    c.room.api('GET', '/api/rooms?archived=1').then((r) => setArchived(r.rooms || []), () => setArchived('failed'));
  }, [c.room]);
  // 읽지 못한 목록·보관한 채널은 화면에 붉은 줄 대신 앱 맨 위 안내 띠에 한 줄 + ↻(= 다시 읽기)로 알려요.
  useScreenFail(visibleProblem, () => onRefresh().catch(() => {}));
  useScreenFail(archivedOpen && archived === 'failed' ? t('mobile.chats.archivedFailed') : '', loadArchived);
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
  const actions = useRoomActions({ c });
  const row = (r) => <RoomRow key={r.id} r={r} onOpen={onOpen} onLong={actions.openMenu} swipe={actions.swipeFor(r)} enter={enter(r.id)} />;

  return (
    <div className={`screen tab-screen home-screen chats-screen ${kind}-screen`}>
      <BigHead title={T.title} right={<IconButton icon="Compose" label={T.compose} onClick={compose} size={22} />} />
      <div className="scroll list-scroll" {...bind} onTouchStart={pushStart} onTouchMove={pushMove} onScroll={nearEnd}>
        {indicator}
        <BigTitle title={T.title} />
        {joined.length ? <SearchField value={q} onChange={setQ} placeholder={T.search} /> : null}
        {/* 칩 줄은 이 탭에 방이 있을 때만(U-105: 비었는데 그룹 칩만 남지 않게) */}
        {!joined.length ? null : <GroupChips c={c} kind={kind} label={T.filter} groups={groups} rooms={joined} selected={selected} onSelect={(id) => { setFilter('all'); setSel(id); }}
          kinds={[{ id: 'all', label: t('nav.allGroups') }, { id: 'unread', label: t('mobile.chats.unreadChip'), n: unreadN }]}
          kindValue={selected === ALL_GROUP ? filter : ''} onKind={(k) => { setFilter(k); setSel(ALL_GROUP); }} />}
        {/* 목록을 못 받으면 까닭과 ↻ 는 앱 맨 위 안내 띠(useScreenFail 위). 보일 것이 없을 때만 중립 빈 화면 하나(U-095, 아래로 당겨도 다시 읽어요). */}
        {visibleProblem && !rooms.length ? <LoadFailed /> : null}
        {loading && !rooms.length ? <Skeleton rows={8} /> : null}
        {!loading && !(problem && !rooms.length) && !joined.length && !more ? (
          <Empty icon={kind === 'dm' ? 'Chat' : 'Hash'} title={showSwitcher(c.spaces) ? T.noneInSpace : T.none} action={<div className="empty-actions">
            <button type="button" className="btn primary" onClick={compose}><Icon.Compose size={18} /> {T.compose}</button>
            {kind === 'channel' ? <button type="button" className="btn" onClick={browse}><Icon.Globe size={18} /> {t('nav.browseChannels')}</button> : null}
          </div>}>{T.noneHint}</Empty>
        ) : null}
        {joined.length ? (ordered.length ? <div className="list-swap" key={`${filter}:${selected}`}>{cards.map((g) => (
          <section key={g.key} className="task-group home-group">
            <h2><span className="home-group-t">{g.title}</span>{g.n ? <span className="home-group-n">{g.n}</span> : null}</h2>
            <ul className="rows">{g.rows.map(row)}</ul>
          </section>
        ))}</div> : (
          query ? <p className="sec-empty">{T.match(query)}</p>
            : inGroup
            ? <Empty icon={kind === 'dm' ? 'Chat' : 'Channels'} title={T.groupEmpty} primary={{ label: T.pick, onClick: () => c.go('chatGroup', { fields: 'rooms', groupId: selected, kind }) }} secondary={{ label: t('mobile.chats.allChannels', { dm: kind === 'dm' }), onClick: () => setSel(ALL_GROUP) }} />
            : <p className="sec-empty">{filter === 'unread' ? T.unread : T.empty}</p>
        )) : null}
        {/* 아직 받지 않은 방이 있음: 받는 중이면 불러오는 중, 아니면 [더 불러오기](스크롤할 수 없을 만큼 짧을 때·화면 읽기). 실패는 위 안내 띠 */}
        {more ? (
          <div className="chats-more">
            {more.loading ? <p className="sec-empty" role="status">{t('common.loading')}</p>
              : more.failed ? <p className="sec-empty" role="status">{t('nav.list.moreFailed')}</p>
              : <button type="button" className="btn sm" onClick={() => moreRows()}>{t('nav.list.more')}</button>}
          </div>
        ) : null}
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
            {archivedOpen && archived === 'failed' ? <p className="sec-empty">{t('misc.notice.notLoaded')}</p> : null}
            {archivedOpen && archivedShown?.length ? <ul className="rows">{byRecent(archivedShown).map((r) => <RoomRow key={r.id} r={r} onOpen={onOpen} onLong={actions.openMenu} swipe={actions.swipeFor(r)} />)}</ul> : null}
          </div>
        ) : null}
      </div>
      {actions.elements}
    </div>
  );
}

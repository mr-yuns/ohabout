// 홈 탭(D3, 2026-12): 숫자 카드(숫자 + 이름만) 다음에 ① 채널 ② 다이렉트 메시지 ③ 에이전트(손이 가야 할 작업 → 최근 작업으로 5개까지, 승인을 기다리는 작업은 숫자 카드 하나로만).
// '안 읽은 것' 섹션과 서비스 봇 섹션은 폰 홈에 두지 않아요(안 읽은 것은 숫자 카드를 누르면 나오는 목록, 안 읽은 방은 채널·DM 섹션에 배지로). Mac 홈의 섹션 차례(homeBoard.js)는 그대로예요.
// 내 메모는 홈 맨 아래 "내 메모 ›" 한 줄에서 여는 화면(HomeMemo.jsx MemoScreen), 그 아래 북마크. 줄 수 규칙은 Mac 과 같은 함수(@app/lib/homeBoard.js).
// 섹션마다 5개까지만(Mac 카드는 20개), 섹션 머리의 [모두 보기 ›]는 그 탭으로 옮겨요. 머리줄 오른쪽은 찾기·알림 단추(종은 홈에만).
import { withShownDms } from '@app/lib/dmList.js';
import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { Empty, Header, Icon, IconButton, NavRow, Odometer, Section, Skeleton, haptic, usePull } from './parts.jsx';
import { RoomRow } from './Rooms.jsx';
import { BigHead, BigTitle, NoticeBell } from './tabParts.jsx';
import { ApprovalContext } from './Approvals.jsx';
import { useMacs } from './AiParts.jsx';
import { TaskRow, keepTasks, newTaskAsk, seenTasks } from './HomeAi.jsx';
import { waitKind, waitTip } from '@app/lib/soloList.js';
import { BOARD_MAX, boardAgents, boardRecent, boardStats, boardUnread } from '@app/lib/homeBoard.js';
import { waitCounts } from '@app/lib/waitCounts.js';
import { useRoomActions, useTaskActions } from './RowActions.jsx';
import Search from './Search.jsx';
import { roomsInSpace, showSwitcher } from './workspace.js';
import { SpaceSwitch } from './Workspace.jsx';
import { OnlineLine } from './OnlinePeople.jsx';
import './conversations.css';
import './tasks.css';
import './home.css';

/** 내 Mac 의 에이전트 작업 목록(에이전트 탭과 같은 기억을 함께 씀). 홈·알림 화면을 보고 있을 때만 다시 받아요. */
export function useTasks(room, active) {
  const remote = room.remote;
  const { mac, off } = useMacs(remote);
  const sid = mac?.sid || '';
  const [rows, setRows] = useState(() => seenTasks(room, sid));
  useEffect(() => {
    setRows(seenTasks(room, sid));
    if (!active || !sid || off || typeof remote?.solo?.list !== 'function') return undefined;
    let live = true;
    const load = () => remote.solo.list().then((list) => {
      if (!live || remote.mac?.sid !== sid) return;
      setRows(list);
      keepTasks(room, sid, list);
    }, () => {}); // 받지 못하면 기억해 둔 목록을 그대로 둬요(에이전트 탭이 까닭을 보여 줌)
    load();
    // Mac 의 작업 목록이 바뀌면(새 답변·다른 기기에서 읽음) 다시 받아요.
    remote.on?.('solo', load);
    return () => { live = false; remote.off?.('solo', load); };
  }, [room, remote, sid, off, active]);
  return sid && !off ? rows || [] : [];
}

// 구역 하나: 머리(제목·개수·링크)는 바탕 위에, 내용은 진한 유리 카드 안에(글라스 시안 PhoneHome). 카드는 흐림(backdrop-filter)을 쓰지 않아요:
// 목록 카드라 가볍게, 그리고 안쪽 시트(position: fixed)가 카드에 갇히지 않게.
function Group({ title, n, link = '', onLink = null, children, groupRef = null }) {
  return (
    <section ref={groupRef} className="task-group home-group">
      <h2><span className="home-group-t">{title}</span>{n ? <span className="home-group-n">{n}</span> : null}{link && onLink ? <button type="button" className="home-group-link" aria-label={`${title} ${link}`} onClick={() => { haptic('tap'); onLink(); }}>{link}<Icon.Right size={13} /></button> : null}</h2>
      <div className="home-card">{children}</div>
    </section>
  );
}

export function HomeUnread({ c, active }) {
  const { t } = useT();
  const unread = boardUnread(roomsInSpace(c.rooms, c.space));
  const title = useRef(null);
  const list = useRef(null);
  const returnTarget = useRef(null);

  const open = (id) => {
    // 방을 나중에 읽음 처리해도 곧 사라질 행에 포커스가 남지 않도록 다음 방을 기억합니다.
    const index = unread.findIndex((r) => r.id === id);
    returnTarget.current = list.current?.querySelectorAll('.room-row')[index + 1] || title.current;
    c.openRoom(id);
  };
  useLayoutEffect(() => {
    const target = returnTarget.current;
    if (!active || !target) return;
    returnTarget.current = null;
    (target.isConnected ? target : title.current)?.focus({ preventScroll: true });
  }, [active]);
  const { bind, indicator } = usePull(c.pullAll);
  const actions = useRoomActions({ c });
  return (
    <div className="screen">
      {/* 화면 제목은 홈 숫자 카드 이름과 같게(점검 PX-037) */}
      <Header title={t('home.board.cardUnread')} titleRef={title} onBack={c.back} />
      <div className="scroll list-scroll" {...bind}>
        {indicator}
        {/* 비었으면 다른 목록 화면의 빈 화면과 같은 부품(PH-021) */}
        {unread.length ? <ul ref={list} className="rows">{unread.map((r) => <RoomRow key={r.id} r={r} onOpen={open} onLong={actions.openMenu} swipe={actions.swipeFor(r)} />)}</ul>
          : c.listState.loading ? <Skeleton rows={3} /> : <Empty icon="CheckAll" title={t('nav.home.noUnread')} />}
      </div>
      {actions.elements}
    </div>
  );
}

/**
 * 홈 큰 제목 아래 워크스페이스 이름 ▾(B2: 고르개는 홈 한 곳, 채널·DM 탭은 고른 워크스페이스를 따라요). 고를 워크스페이스가 하나뿐이고 만들 수도 없으면 그리지 않아요.
 */
export function SpaceSwitcher({ c }) {
  const { t } = useT();
  const canCreate = !!c.org?.me?.orgAdmin;
  if (!(showSwitcher(c.spaces) || canCreate) || !c.space) return null;
  const created = async (_space, failures) => {
    await c.refreshAll();
    if (failures.length) c.toast(t('mobile.home.spaceCreatedPartial', { n: failures.length }), 'bad');
    else c.toast(t('nav.app.spaceCreated'));
  };
  return <SpaceSwitch spaces={c.spaces} space={c.space} rooms={c.rooms} onSelect={c.setSpace} canCreate={canCreate} userId={c.user?.id} api={(method, path, body) => c.room.api(method, path, body)} onCreated={created} />;
}

// 오늘 끝난 작업: 홈의 '오늘 끝난 작업' 카드 숫자(boardStats doneN)와 같은 규칙으로 고른 작업, 가장 최근 것이 앞.
// 끝남 = 보관하지 않았고, 보낸 적 있고, 승인·답을 기다리지 않고, 일하는 중이 아니고, 마지막 활동이 오늘(Mac 홈 @app/lib/homeBoard.js latestDone 과 같은 규칙).
// 카드를 누르면 맨 앞(가장 최근) 작업을 바로 열어요(MF-01, Mac 홈 카드와 같음).
export function doneToday(rows = [], waiting = new Map(), now = new Date()) {
  const day = now.toDateString();
  return (rows || []).filter((r) => r && r.key && !r.archived && !r.fresh && !waiting.has(r.key) && !r.busy && r.at && new Date(r.at).toDateString() === day)
    .sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
}

// 승인을 기다리는 작업(작업 키 → 까닭). 서비스 봇 실행의 승인은 Mac 에서만 해요(r3 D2).
function waitingTasks(list = []) {
  const waiting = new Map();
  for (const a of list || []) if (a?.scope?.kind === 'solo' && a.scope.key && !waiting.has(a.scope.key)) waiting.set(a.scope.key, waitKind(a));
  return waiting;
}

// 숫자 카드가 모두 0 일 때 보이는 시작 목록(U-100, Mac 시작 목록과 같은 항목·같은 글 onboarding.startList)
function StartCard({ c, onNewTask }) {
  const { t } = useT();
  const firstChannel = (c.rooms || []).find((r) => r.joined && !r.dm && !r.archived);
  const items = [
    ['delegate', onNewTask],
    ['channel', () => c.go('groupPick')],
    ['invite', () => (firstChannel ? (c.openRoom(firstChannel.id), c.toast(t('nav.app.openChannelFirst'), 'info')) : c.go('groupPick'))],
    ['mention', () => (firstChannel ? (c.openRoom(firstChannel.id), c.toast(t('nav.app.tryMention'), 'info')) : c.go('groupPick'))],
  ];
  return (
    <section className="task-group home-group home-start">
      <h2><span className="home-group-t">{t('onboarding.startList.title')}</span></h2>
      <div className="home-card">
        <ul>
          {items.map(([id, run]) => (
            <li key={id}>
              <button type="button" className="home-ask-main home-ask-q home-start-row" onClick={() => { haptic('tap'); run(); }}>
                <span className="task-text"><strong>{t(`onboarding.startList.${id}.n`)}</strong><small>{t(`onboarding.startList.${id}.d`)}</small></span>
                <span className="home-start-go">{t('onboarding.startList.tryIt')}</span><Icon.Right size={14} />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export default function Home({ c, active = true, reselect = 0, onOpenTask, onTab = () => {} }) {
  const { t } = useT();
  const [searching, setSearching] = useState(false); // 맨 위 찾기창을 누르면 홈 위에 찾기 화면이 덮여요(아래 탭 막대는 그대로)
  useEffect(() => { if (!active) setSearching(false); }, [active]); // 다른 탭으로 가거나 다른 화면이 덮이면 찾기 덮개를 닫아요
  useEffect(() => { if (reselect) setSearching(false); }, [reselect]); // 맨 위에서 홈 탭을 다시 누르면 첫 화면으로(U-114)
  const approvals = useContext(ApprovalContext);
  // 당겨서 새로 고치면 현재 접속자 목록도 다시 받아요(OnlineLine 이 onlinePull 에 다시 받기를 넣어 둠)
  const onlinePull = useRef(null);
  const pullHome = useCallback(async () => { onlinePull.current?.(); await c.pullAll(); }, [c.pullAll]);
  const { bind, indicator } = usePull(pullHome);
  const loading = c.listState.loading && !c.rooms.length;
  // 나간 다이렉트 메시지(글이 없는 1:1)는 홈 묶음에도 빼요(Mac 홈과 같은 withShownDms)
  const spaceRooms = useMemo(() => withShownDms(roomsInSpace(c.rooms, c.space)), [c.rooms, c.space]);
  const unread = useMemo(() => boardUnread(spaceRooms), [spaceRooms]);
  // 폰 홈에는 '안 읽은 것' 섹션이 없어서(D3) 채널·다이렉트 메시지 묶음은 안 읽은 방도 함께 최근 순(줄 끝 배지로 보여요)
  const channels = useMemo(() => boardRecent(spaceRooms, 'channel'), [spaceRooms]);
  const dms = useMemo(() => boardRecent(spaceRooms, 'dm'), [spaceRooms]);
  // 승인을 기다리는 작업(카드 하나로만 보여요, U-100): 작업 키 → 까닭. 서비스 봇 실행의 승인은 폰에 보이지 않아요(r3 D2).
  const waiting = waitingTasks(approvals?.list);
  const asks = approvals?.list || [];
  // 에이전트 묶음: 같은 작업을 카드와 두 번 보이지 않게 승인을 기다리는 작업은 빼요(카드를 누르면 승인 요청 화면).
  const tasks = boardAgents(c.alertTasks || [], { waiting, max: BOARD_MAX + waiting.size }).filter((x) => x.need !== 'wait').slice(0, BOARD_MAX);
  const agentN = tasks.filter((x) => x.need).length;
  // 오늘 끝난 작업(Mac 홈과 같은 계산)도 함께: 승인·답을 기다리는 작업은 끝남으로 세지 않아요(눌러 연 목록 doneToday 와 같은 수, 점검 PH-001)
  const stats = boardStats({ rows: c.alertTasks || [], waiting, unread });
  const questions = c.turn?.list?.questions || [];
  const decisions = c.turn?.list?.decisions || [];
  // Mac 이 꺼졌거나 연결이 끊기면(U-101) 에이전트 숫자(승인·끝난 작업)는 알 수 없어요: 0 대신 '—' + 'Mac이 켜지면 보여요'.
  // Mac 이 목록에 있어도 이 Mac 의 작업 목록을 아직 한 번도 받지 못했으면(답하지 않음) 모르는 것으로 봐요(PH-020). 기억해 둔 목록이 있으면 그 숫자.
  const { mac, off: macOff } = useMacs(c.room.remote);
  const macKnown = !!mac && !macOff && !c.conn?.notice && seenTasks(c.room, mac.sid) !== null;
  // 숫자 카드는 Mac 홈과 같은 4장(소유자 결정 PR-05): 답을 기다리는 작업 = 승인·질문이 걸린 작업 수(같은 작업의 요청 여러 건은 하나, Mac 홈·에이전트 탭 띠와 같은
  // lib/waitCounts.js, 점검 PH-002), 나에게 온 질문 = 내 차례의 판정·질문.
  const waitN = waitCounts({ agentRequests: asks }).agentTasks;
  const askN = decisions.length + questions.length;
  const openWaiting = () => (asks.length ? c.go('approvals') : onTab('ai'));
  // 오늘 끝난 작업 카드(MF-01, Mac 홈과 같음): 오늘 끝난 가장 최근 작업을 바로 열고, 없으면 '답을 기다리는 작업' 카드처럼 에이전트 탭.
  const openDone = () => { const row = doneToday(c.alertTasks || [], waiting)[0]; return row ? onOpenTask(row) : onTab('ai'); };
  // 나에게 온 질문 카드: 판정만 있으면 판정 목록, 질문만 있으면 질문 목록, 둘 다면 알림 화면(판정·질문을 함께 보여요)
  const openAsks = () => {
    if (decisions.length && !questions.length) return c.go('decisions');
    if (questions.length && !decisions.length) return c.go('questions');
    if (askN) return c.go('notifications');
    return c.go('questions');
  };
  const open = (id) => c.openRoom(id);
  // 홈의 방 줄·작업 줄도 탭과 같은 길게 누르기 시트·밀기(U-099, RowActions.jsx)
  const roomActs = useRoomActions({ c });
  const taskActs = useTaskActions({ remote: c.room.remote, toast: c.toast, onOpen: onOpenTask });
  // 빈 묶음: Mac 홈처럼 글 옆에 바로 만드는 글자 단추(새 채널·새 다이렉트 메시지·새 작업)
  const emptyLine = (text, action = null, onAction = null) => <p className="sec-empty">{text}{action && onAction ? <button type="button" className="link-btn home-empty-act" onClick={() => { haptic('tap'); onAction(); }}>{action}</button> : null}</p>;
  const roomRows = (list) => <ul className="rows">{list.map((r) => <RoomRow key={r.id} r={r} onOpen={open} onLong={roomActs.openMenu} swipe={roomActs.swipeFor(r)} />)}</ul>;
  const rooms = (list, empty, action, onAction) => (loading ? <Skeleton rows={3} /> : list.length ? roomRows(list) : emptyLine(empty, action, onAction));
  const newTask = () => { newTaskAsk.pending = true; newTaskAsk.at = Date.now(); onTab('ai'); };
  const needNote = (need, key) => (need === 'wait' ? waitTip(waiting.get(key)) : need === 'failed' ? t('home.board.needFailed') : need === 'unread' ? t('home.board.needUnread') : '');
  const channelCount = useMemo(() => boardRecent(spaceRooms, 'channel', Infinity).length, [spaceRooms]);
  const dmCount = useMemo(() => boardRecent(spaceRooms, 'dm', Infinity).length, [spaceRooms]);
  // 묶음: 비었으면 '모두 보기'·'0' 을 숨겨요.
  const roomGroup = (kind, list, total, empty, action, onAction) => (
    <Group key={kind} title={t(kind === 'dm' ? 'nav.lists.dm' : 'nav.lists.channel')} n={total} link={total ? t('home.board.viewAll') : ''} onLink={() => onTab(kind === 'dm' ? 'dms' : 'channels')}>
      {rooms(list, empty, action, onAction)}
    </Group>
  );
  const sections = [
    roomGroup('channel', channels, channelCount, t('home.board.noChannels'), t('nav.newChannel'), () => c.go('groupPick')),
    roomGroup('dm', dms, dmCount, t('home.board.noDms'), t('nav.newDm'), () => c.go('dmPick')),
    (
      <Group key="agent" 
title={t('nav.lists.agent')} n={agentN} link={tasks.length ? t('home.board.viewAll') : ''} onLink={() => onTab('ai')}>
        {tasks.length ? <ul>{tasks.map(({ row, need }) => <TaskRow key={`t:${row.key}`} row={row} need={need} note={needNote(need, row.key)} actions={taskActs} onOpen={onOpenTask} />)}</ul> : emptyLine(t('home.board.noRecent'), t('home.board.newTask'), newTask)}
      </Group>
    ),
  ];
  // 모두 0 이면(U-100) 숫자 카드 4장 대신 시작 목록 카드(알 수 없는 숫자 '—' 가 있으면 카드를 그대로 둬요)
  const allZero = !loading && macKnown && !waitN && !askN && !stats.msgs && !stats.doneN && c.turn?.status !== 'loading';
  const macSub = t('mobile.home.macOffSub');
  return (
    <div className="screen tab-screen home-screen">
      {searching && <Search c={c} onClose={() => setSearching(false)} />}
      {/* 머리 오른쪽은 찾기·알림 두 개(B2: 찾기 칸 대신 아이콘, 종은 홈에만). 워크스페이스는 큰 제목 아래 한 줄 */}
      <BigHead title={t('nav.lists.home')} right={<><IconButton icon="Search" label={t('mobile.search.placeholder')} onClick={() => setSearching(true)} /><NoticeBell c={c} /></>} />
      <div className="scroll list-scroll" {...bind}>
        {indicator}
        {/* 큰 제목 아래 한 줄: 워크스페이스 이름 ▾(고를 게 하나뿐이면 숨음) 오른쪽에 ● 접속 중 N명(그 워크스페이스 기준, 누르면 구성원 시트) */}
        <BigTitle title={t('nav.lists.home')} sub={<><SpaceSwitcher c={c} /><OnlineLine c={c} active={active} pullRef={onlinePull} /></>} />
        {/* 숫자 카드는 이름과 숫자만(D3, 풀이는 화면 읽기 기능 이름에), 누르면 그 대상으로 가요(결정 단추는 홈에 두지 않아요, D-2): 승인 요청 화면 · 판정/질문 목록 · 안 읽은 것 · 오늘 끝난 작업.
            Mac 이 꺼져 있으면 에이전트 숫자는 '—' 만(U-101) */}
        {allZero ? <StartCard c={c} onNewTask={newTask} /> : (
          <div className="home-stat">
            <button type="button" className="home-stat-c" aria-label={macKnown ? t('mobile.home.waitAria', { n: waitN, asks: asks.length }) : `${t('mobile.home.waiting')}, ${macSub}`} onClick={() => { haptic('tap'); openWaiting(); }}>
              <small>{t('mobile.home.waiting')}</small>
              {macKnown ? <b className={waitN ? 'acc' : ''}><Odometer value={waitN} /></b> : <b className="home-stat-unknown">—</b>}
            </button>
            <button type="button" className="home-stat-c" aria-label={t('mobile.home.askAria', { n: askN, decisions: decisions.length, questions: questions.length })} onClick={() => { haptic('tap'); openAsks(); }}>
              <small>{t('home.board.cardAsk')}</small><b className={askN ? 'acc' : ''}><Odometer value={askN} /></b>
            </button>
            <button type="button" className="home-stat-c" aria-label={[t('mobile.home.unreadAria', { msgs: stats.msgs, channels: stats.channels, dms: stats.dms }), stats.mentions ? t('home.board.mentions', { n: stats.mentions }) : ''].filter(Boolean).join(', ')} onClick={() => { haptic('tap'); c.go('homeUnread'); }}>
              <small>{t('home.board.cardUnread')}</small><b><Odometer value={stats.msgs} /></b>
            </button>
            {/* 오늘 끝난 작업(Mac 홈 카드와 같은 값): 누르면 오늘 끝난 가장 최근 작업 */}
            <button type="button" className="home-stat-c" aria-label={macKnown ? `${t('home.board.cardDone')}, ${stats.doneSub}` : `${t('home.board.cardDone')}, ${macSub}`} onClick={() => { haptic('tap'); openDone(); }}>
              <small>{t('home.board.cardDone')}</small>
              {macKnown ? <b><Odometer value={stats.doneN} /></b> : <b className="home-stat-unknown">—</b>}
            </button>
          </div>
        )}
        {sections}
        {/* 나만 보는 목록은 맨 아래 줄로(할 일과 섞지 않음): 내 메모(D3, 예전 홈 맨 위 메모 칸) · 북마크(U-107) */}
        <Section className="home-bookmarks">
          {c.user?.features?.memos === true ? <NavRow icon="Edit" tone="t4" title={t('home.memo.title')} onClick={() => c.go('memos')} /> : null}
          <NavRow icon="Bookmark" tone="t4" title={t('chat.bookmarks.title')} onClick={() => c.go('bookmarks')} />
        </Section>
      </div>
      {roomActs.elements}
      {taskActs.elements}
    </div>
  );
}

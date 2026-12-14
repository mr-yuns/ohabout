// 홈 탭(2026-12-03 사용자 결정): Mac 홈 대시보드(app/src/components/HomeBoard.jsx)와 같은 섹션을 한 칸으로. 맨 위는 내 메모(HomeMemo.jsx).
// ① 안 읽은 것(채널·다이렉트 메시지를 가리지 않고 최근 순) ② 채널 ③ 다이렉트 메시지(각각 최근 5개, '안 읽은 것' 에 있는 방은 빼요)
// ④ 에이전트(손이 가야 할 작업 → 최근 작업으로 5개까지, 승인을 기다리는 작업은 숫자 카드 하나로만) ⑤ 서비스 봇(내 확인 필요 → 진행 중·기다리는 중 → 다가오는 예정 → 최근 결과, 보일 것이 없으면 숨김, ServiceBots.jsx HomeSvcSection). 줄 수 규칙은 Mac 과 같은 함수(@app/lib/homeBoard.js).
// 폰은 한 줄로 길게 내려가 섹션마다 5개까지만(Mac 카드는 20개), 섹션 머리의 [더 보기 ›]는 그 탭으로 옮겨요. 머리줄 오른쪽 끝은 다른 탭과 같은 자리의 알림 단추(종)예요.
import { withShownDms } from '@app/lib/dmList.js';
import React, { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { Empty, Header, Icon, NavRow, Odometer, Section, Skeleton, haptic, usePull } from './parts.jsx';
import { RoomRow } from './Rooms.jsx';
import { BigHead, BigTitle, NoticeBell } from './tabParts.jsx';
import { ApprovalContext } from './Approvals.jsx';
import { useMacs } from './AiParts.jsx';
import { TaskRow, keepTasks, newTaskAsk, seenTasks } from './HomeAi.jsx';
import { waitKind, waitTip } from '@app/lib/soloList.js';
import { isAgentQuestion, waitAsksSub, waitTasksSub } from '@app/lib/waitCounts.js';
import { BOARD_MAX, HOME_ORDER, boardAgents, boardRecent, boardStats, boardUnread } from '@app/lib/homeBoard.js';
import { HomeSvcSection } from './ServiceBots.jsx';
import { useRoomActions, useTaskActions } from './RowActions.jsx';
import HomeMemo from './HomeMemo.jsx';
import Search from './Search.jsx';
import { svcApprovals, svcEnabled } from './serviceBots.js';
import { roomsInSpace, showSwitcher } from './workspace.js';
import { SpaceSwitch } from './Workspace.jsx';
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
  const actions = useRoomActions({ c, kind: 'channel' });
  return (
    <div className="screen">
      {/* 화면 제목은 홈 숫자 카드 이름과 같게(점검 PX-037) */}
      <Header title={t('home.board.cardUnread')} titleRef={title} onBack={c.back} />
      <div className="scroll list-scroll" {...bind}>
        {indicator}
        {unread.length ? <ul ref={list} className="rows">{unread.map((r) => <RoomRow key={r.id} r={r} onOpen={open} onLong={actions.openMenu} swipe={actions.swipeFor(r)} />)}</ul>
          : c.listState.loading ? <Skeleton rows={3} /> : <p className="sec-empty">{t('nav.home.noUnread')}</p>}
      </div>
      {actions.elements}
    </div>
  );
}

/**
 * 큰 제목 위 워크스페이스 이름 ▾(홈·채널·DM 탭이 같은 시트, U-111). 고를 워크스페이스가 하나뿐이고 만들 수도 없으면 그리지 않아요.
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
  return (
    <div className="home-wsrow">
      <SpaceSwitch spaces={c.spaces} space={c.space} rooms={c.rooms} onSelect={c.setSpace} canCreate={canCreate} userId={c.user?.id} api={(method, path, body) => c.room.api(method, path, body)} onCreated={created} />
    </div>
  );
}

// 오늘 끝난 작업(U-100): 홈의 '오늘 끝난 작업' 카드 숫자(boardStats doneN)와 같은 규칙으로 고른 작업만 한 목록에 보여요.
// 끝남 = 보관하지 않았고, 보낸 적 있고, 승인·답을 기다리지 않고, 일하는 중이 아니고, 마지막 활동이 오늘(Mac 홈 @app/lib/homeBoard.js 와 같은 규칙).
export function doneToday(rows = [], waiting = new Map(), now = new Date()) {
  const day = now.toDateString();
  return (rows || []).filter((r) => r && r.key && !r.archived && !r.fresh && !waiting.has(r.key) && !r.busy && r.at && new Date(r.at).toDateString() === day)
    .sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
}

export function HomeDone({ c, onOpenTask }) {
  const { t } = useT();
  const approvals = useContext(ApprovalContext);
  const waiting = waitingTasks(approvals?.list, c.user);
  const rows = doneToday(c.alertTasks || [], waiting);
  const actions = useTaskActions({ remote: c.room.remote, toast: c.toast, onOpen: onOpenTask });
  return (
    <div className="screen home-screen">
      <Header title={t('home.board.cardDone')} onBack={c.back} />
      <div className="scroll list-scroll">
        {rows.length ? <section className="task-group home-group"><div className="home-card"><ul>{rows.map((row) => <TaskRow key={row.key} row={row} actions={actions} onOpen={onOpenTask} />)}</ul></div></section>
          : <Empty icon="CheckAll" title={t('home.board.doneNone')} />}
      </div>
      {actions.elements}
    </div>
  );
}

// 승인을 기다리는 작업(작업 키 → 까닭). 서비스 봇 실행의 승인은 서비스 봇 묶음 몫이라 빼요.
function waitingTasks(list = [], user = null) {
  const svc = new Set(svcEnabled(user) ? svcApprovals(list).map((a) => a.id) : []);
  const waiting = new Map();
  for (const a of list || []) if (!svc.has(a.id) && a?.scope?.kind === 'solo' && a.scope.key && !waiting.has(a.scope.key)) waiting.set(a.scope.key, waitKind(a));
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
  const { bind, indicator } = usePull(c.pullAll);
  const loading = c.listState.loading && !c.rooms.length;
  // 나간 다이렉트 메시지(글이 없는 1:1)는 홈 묶음에도 빼요(Mac 홈과 같은 withShownDms)
  const spaceRooms = useMemo(() => withShownDms(roomsInSpace(c.rooms, c.space)), [c.rooms, c.space]);
  const unread = useMemo(() => boardUnread(spaceRooms), [spaceRooms]);
  // 같은 방을 두 번 보이지 않게(U-100): 채널·다이렉트 메시지 묶음은 '안 읽은 것' 에 이미 있는 방을 빼고 골라요.
  const unreadIds = useMemo(() => new Set(unread.map((r) => r.id)), [unread]);
  const readRooms = useMemo(() => spaceRooms.filter((r) => !unreadIds.has(r.id)), [spaceRooms, unreadIds]);
  const channels = useMemo(() => boardRecent(readRooms, 'channel'), [readRooms]);
  const dms = useMemo(() => boardRecent(readRooms, 'dm'), [readRooms]);
  // 승인을 기다리는 작업(카드 하나로만 보여요, U-100): 작업 키 → 까닭. 서비스 봇 실행의 승인은 서비스 봇 섹션에서 한 번만 보여요.
  const waiting = waitingTasks(approvals?.list, c.user);
  const svcOn = svcEnabled(c.user);
  const svcAsks = new Set(svcOn ? svcApprovals(approvals?.list).map((a) => a.id) : []);
  const asks = (approvals?.list || []).filter((a) => !svcAsks.has(a.id));
  // 에이전트 묶음: 같은 작업을 카드와 두 번 보이지 않게 승인을 기다리는 작업은 빼요(카드를 누르면 승인 요청 화면).
  const tasks = boardAgents(c.alertTasks || [], { waiting, max: BOARD_MAX + waiting.size }).filter((x) => x.need !== 'wait').slice(0, BOARD_MAX);
  const agentN = tasks.filter((x) => x.need).length;
  const stats = boardStats({ rows: c.alertTasks || [], unread }); // 오늘 끝난 작업(Mac 홈과 같은 계산)도 함께
  const questions = c.turn?.list?.questions || [];
  const decisions = c.turn?.list?.decisions || [];
  // Mac 이 꺼졌거나 연결이 끊기면(U-101) 에이전트 숫자(승인·끝난 작업)는 알 수 없어요: 0 대신 '—' + 'Mac이 켜지면 보여요'.
  const { mac, off: macOff } = useMacs(c.room.remote);
  const macKnown = !!mac && !macOff && !c.conn?.notice;
  // 숫자 카드는 Mac 홈과 같은 4장(소유자 결정 PR-05): 답을 기다리는 작업 = 에이전트 승인 요청, 나에게 온 질문 = 내 차례의 판정·질문.
  const waitN = asks.length;
  const askN = decisions.length + questions.length;
  const openWaiting = () => (asks.length ? c.go('approvals') : onTab('ai'));
  // 나에게 온 질문 카드: 판정만 있으면 판정 목록, 질문만 있으면 질문 목록, 둘 다면 알림 화면(판정·질문을 함께 보여요)
  const openAsks = () => {
    if (decisions.length && !questions.length) return c.go('decisions');
    if (questions.length && !decisions.length) return c.go('questions');
    if (askN) return c.go('notifications');
    return c.go('questions');
  };
  const switcher = <SpaceSwitcher c={c} />;
  const open = (id) => c.openRoom(id);
  // 홈의 방 줄·작업 줄도 탭과 같은 길게 누르기 시트·밀기(U-099, RowActions.jsx)
  const roomActs = useRoomActions({ c, kind: 'channel' });
  const taskActs = useTaskActions({ remote: c.room.remote, toast: c.toast, onOpen: onOpenTask });
  // 빈 묶음: Mac 홈처럼 글 옆에 바로 만드는 글자 단추(새 채널·새 다이렉트 메시지·새 작업)
  const emptyLine = (text, action = null, onAction = null) => <p className="sec-empty">{text}{action && onAction ? <button type="button" className="link-btn home-empty-act" onClick={() => { haptic('tap'); onAction(); }}>{action}</button> : null}</p>;
  const roomRows = (list) => <ul className="rows">{list.map((r) => <RoomRow key={r.id} r={r} onOpen={open} onLong={roomActs.openMenu} swipe={roomActs.swipeFor(r)} />)}</ul>;
  const rooms = (list, empty, action, onAction) => (loading ? <Skeleton rows={3} /> : list.length ? roomRows(list) : emptyLine(empty, action, onAction));
  const newTask = () => { newTaskAsk.pending = true; newTaskAsk.at = Date.now(); onTab('ai'); };
  const needNote = (need, key) => (need === 'wait' ? waitTip(waiting.get(key)) : need === 'failed' ? t('home.board.needFailed') : need === 'unread' ? t('home.board.needUnread') : '');
  const channelCount = useMemo(() => boardRecent(spaceRooms, 'channel', Infinity).length, [spaceRooms]);
  const dmCount = useMemo(() => boardRecent(spaceRooms, 'dm', Infinity).length, [spaceRooms]);
  // 묶음: 비었으면 '모두 보기'·'0' 을 숨겨요. 모든 방이 '안 읽은 것' 에 있으면 그 종류 묶음은 숨겨요(같은 방 두 번 없음).
  const roomGroup = (kind, list, total, empty, action, onAction) => (total && !list.length && !loading ? null : (
    <Group title={t(kind === 'dm' ? 'nav.lists.dm' : 'nav.lists.channel')} n={total} link={total ? t('home.board.viewAll') : ''} onLink={() => onTab(kind === 'dm' ? 'dms' : 'channels')}>
      {rooms(list, empty, action, onAction)}
    </Group>
  ));
  const sections = {
    memo: c.user?.features?.memos === true ? <HomeMemo key={c.room.epoch} room={c.room} toast={c.toast} Group={Group} /> : null,
    agent: (
      <Group title={t('nav.lists.agent')} n={agentN} link={tasks.length ? t('home.board.viewAll') : ''} onLink={() => onTab('ai')}>
        {tasks.length ? <ul>{tasks.map(({ row, need }) => <TaskRow key={`t:${row.key}`} row={row} need={need} note={needNote(need, row.key)} actions={taskActs} onOpen={onOpenTask} />)}</ul> : emptyLine(t('home.board.noRecent'), t('home.board.newTask'), newTask)}
      </Group>
    ),
    unread: <Group title={t('nav.home.unread')} n={unread.length} link={unread.length > BOARD_MAX ? t('home.board.viewAll') : ''} onLink={() => c.go('homeUnread')}>{rooms(unread.slice(0, BOARD_MAX), t('nav.home.noUnread'))}</Group>,
    channel: roomGroup('channel', channels, channelCount, t('home.board.noChannels'), t('nav.newChannel'), () => c.go('groupPick')),
    dm: roomGroup('dm', dms, dmCount, t('home.board.noDms'), t('nav.newDm'), () => c.go('dmPick')),
    svcbot: svcOn ? <HomeSvcSection room={c.room} rooms={c.rooms} space={c.space} toast={c.toast} Group={Group} onMore={(kind) => c.go('svcQueue', { kind })} onBot={(botId) => c.go('svcBot', { botId })} /> : null,
  };
  // 모두 0 이면(U-100) 숫자 카드 4장 대신 시작 목록 카드(알 수 없는 숫자 '—' 가 있으면 카드를 그대로 둬요)
  const allZero = !loading && macKnown && !waitN && !askN && !stats.msgs && !stats.doneN && c.turn?.status !== 'loading';
  const macSub = t('mobile.home.macOffSub');
  return (
    <div className="screen tab-screen home-screen">
      {searching && <Search c={c} onClose={() => setSearching(false)} onTab={(tab) => { setSearching(false); onTab(tab); }} />}
      <BigHead title={t('nav.lists.home')} right={<NoticeBell c={c} />} />
      <div className="scroll list-scroll" {...bind}>
        {indicator}
        <BigTitle title={t('nav.lists.home')} />
        {switcher}
        <button type="button" className="m-find" onClick={() => { haptic('tap'); setSearching(true); }}><Icon.Search size={18} /><span>{t('mobile.search.placeholder')}</span></button>
        {/* 숫자 카드는 누르면 그 대상으로 가요(결정 단추는 홈에 두지 않아요, D-2): 승인 요청 화면 · 판정/질문 목록 · 안 읽은 것 · 오늘 끝난 작업 */}
        {allZero ? <StartCard c={c} onNewTask={newTask} /> : (
          <div className="home-stat">
            <button type="button" className="home-stat-c" aria-label={macKnown ? t('mobile.home.waitAria', { n: waitN }) : `${t('mobile.home.waiting')}, ${macSub}`} onClick={() => { haptic('tap'); openWaiting(); }}>
              <small>{t('mobile.home.waiting')}<Icon.Right size={13} /></small>
              {macKnown ? <b className={waitN ? 'acc' : ''}><Odometer value={waitN} /></b> : <b className="home-stat-unknown">—</b>}
              <span>{!macKnown ? macSub : waitN ? waitTasksSub({ approvals: asks.filter((a) => !isAgentQuestion(a)).length, agentQuestions: asks.filter(isAgentQuestion).length }) : t('home.board.waitNone')}</span>
            </button>
            <button type="button" className="home-stat-c" aria-label={t('mobile.home.askAria', { n: askN, decisions: decisions.length, questions: questions.length })} onClick={() => { haptic('tap'); openAsks(); }}>
              <small>{t('home.board.cardAsk')}<Icon.Right size={13} /></small><b className={askN ? 'acc' : ''}><Odometer value={askN} /></b><span>{askN ? waitAsksSub({ decisions: decisions.length, questions: questions.length }) : t('home.board.askNone')}</span>
            </button>
            <button type="button" className="home-stat-c" aria-label={t('mobile.home.unreadAria', { msgs: stats.msgs, channels: stats.channels, dms: stats.dms })} onClick={() => { haptic('tap'); c.go('homeUnread'); }}>
              <small>{t('home.board.cardUnread')}<Icon.Right size={13} /></small><b><Odometer value={stats.msgs} /></b><span className="home-stat-two">{t('mobile.home.unreadSplit', { channels: stats.channels, dms: stats.dms })}</span>
            </button>
            {/* 오늘 끝난 작업(Mac 홈 카드와 같은 값): 누르면 오늘 끝난 작업만 모은 목록 */}
            <button type="button" className="home-stat-c" aria-label={macKnown ? `${t('home.board.cardDone')}, ${stats.doneSub}` : `${t('home.board.cardDone')}, ${macSub}`} onClick={() => { haptic('tap'); c.go('homeDone'); }}>
              <small>{t('home.board.cardDone')}<Icon.Right size={13} /></small>
              {macKnown ? <b><Odometer value={stats.doneN} /></b> : <b className="home-stat-unknown">—</b>}
              <span>{macKnown ? stats.doneSub : macSub}</span>
            </button>
          </div>
        )}
        {HOME_ORDER.map((id) => <React.Fragment key={id}>{sections[id]}</React.Fragment>)}
        {/* 북마크(U-107): 알림 화면 맨 위에서 홈 맨 아래로 옮겼어요(나만 보는 목록이라 할 일과 섞지 않음) */}
        <Section className="home-bookmarks">
          <NavRow icon="Bookmark" tone="t4" title={t('chat.bookmarks.title')} onClick={() => c.go('bookmarks')} />
        </Section>
      </div>
      {roomActs.elements}
      {taskActs.elements}
    </div>
  );
}

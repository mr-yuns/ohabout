// 홈 탭(2026-12-03 사용자 결정): Mac 홈 대시보드(app/src/components/HomeBoard.jsx)와 같은 섹션을 한 칸으로. 맨 위는 내 메모(HomeMemo.jsx).
// ① 안 읽은 것(채널·다이렉트 메시지를 가리지 않고 최근 순) ② 채널 ③ 다이렉트 메시지(각각 최근 5개, 안 읽은 수는 배지)
// ④ 에이전트(승인 요청을 맨 위에, 그다음 손이 가야 할 작업 → 최근 작업으로 5개까지) ⑤ 서비스 봇(내 확인 필요 → 진행 중·기다리는 중 → 다가오는 예정 → 최근 결과, 보일 것이 없으면 숨김, ServiceBots.jsx HomeSvcSection). 줄 수 규칙은 Mac 과 같은 함수(@app/lib/homeBoard.js).
// 폰은 한 줄로 길게 내려가 섹션마다 5개까지만(Mac 카드는 20개), 섹션 머리의 [더 보기 ›]는 그 탭으로 옮겨요. 머리줄 오른쪽 끝은 다른 탭과 같은 자리의 알림 단추(종)예요.
import React, { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { Busy, DrawCheck, Header, Icon, Odometer, Skeleton, errorText, haptic, usePull } from './parts.jsx';
import { RoomRow } from './Rooms.jsx';
import { BigHead, BigTitle, NoticeBell } from './tabParts.jsx';
import { ApprovalContext } from './Approvals.jsx';
import { useMacs } from './AiParts.jsx';
import { TaskRow, keepTasks, seenTasks } from './HomeAi.jsx';
import { BOARD_MAX, HOME_ORDER, boardAgents, boardRecent, boardStats, boardUnread } from '@app/lib/homeBoard.js';
import { aiName, approvalQuestion, approvalRoomName, approvalSummary, directAllow } from './aiState.js';
import { HomeSvcSection } from './ServiceBots.jsx';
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

// 승인한 줄은 목록에서 바로 빠지지 않고 잠깐 체크가 그려진 '승인했어요'로 남았다가 사라져요(글라스 시안 제안).
const DONE_MS = 1200;
function useJustDone() {
  const [done, setDone] = useState([]);
  const timers = useRef([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  const add = (a) => {
    setDone((list) => [...list.filter((x) => x.id !== a.id), a]);
    timers.current.push(setTimeout(() => setDone((list) => list.filter((x) => x.id !== a.id)), DONE_MS));
  };
  return [done, add];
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
  return (
    <div className="screen">
      <Header title={t('nav.home.unread')} titleRef={title} onBack={c.back} />
      <div className="scroll list-scroll">
        {unread.length ? <ul ref={list} className="rows">{unread.map((r) => <RoomRow key={r.id} r={r} onOpen={open} />)}</ul>
          : c.listState.loading ? <Skeleton rows={3} /> : <p className="sec-empty">{t('nav.home.noUnread')}</p>}
      </div>
    </div>
  );
}

export default function Home({ c, active = true, onOpenTask, onTab = () => {} }) {
  const { t } = useT();
  const [searching, setSearching] = useState(false); // 맨 위 찾기창을 누르면 홈 위에 찾기 화면이 덮여요(아래 탭 막대는 그대로)
  useEffect(() => { if (!active) setSearching(false); }, [active]); // 다른 탭으로 가거나 다른 화면이 덮이면 찾기 덮개를 닫아요
  const approvals = useContext(ApprovalContext);
  const { bind, indicator } = usePull(c.refreshAll);
  const loading = c.listState.loading && !c.rooms.length;
  const spaceRooms = useMemo(() => roomsInSpace(c.rooms, c.space), [c.rooms, c.space]);
  const unread = useMemo(() => boardUnread(spaceRooms), [spaceRooms]);
  const channels = useMemo(() => boardRecent(spaceRooms, 'channel'), [spaceRooms]);
  const dms = useMemo(() => boardRecent(spaceRooms, 'dm'), [spaceRooms]);
  const svcOn = svcEnabled(c.user);
  // 서비스 봇 실행의 승인은 서비스 봇 섹션에서 한 번만 보여요(같은 일은 한 번만)
  const svcAsks = new Set(svcOn ? svcApprovals(approvals?.list).map((a) => a.id) : []);
  const asks = (approvals?.list || []).filter((a) => !svcAsks.has(a.id));
  // 작업 목록은 MobileApp 이 한 번만 받아 c.alertTasks 로 줘요(solo 사건마다 remote.solo.list 가 두 번 가지 않게).
  const tasks = boardAgents(c.alertTasks || [], { max: BOARD_MAX });
  const agentN = tasks.filter((x) => x.need).length;
  const stats = boardStats({ rows: c.alertTasks || [], unread }); // 오늘 끝난 작업(Mac 홈과 같은 계산)도 함께
  const [justDone, markDone] = useJustDone();
  const questions = c.turn?.list?.questions || [];
  const waitN = asks.length + questions.length;
  const waitRef = useRef(null);
  const openWaiting = () => {
    if (asks.length && !questions.length) return c.go('approvals');
    if (questions.length && !asks.length) return c.go('questions');
    if (!waitN) return onTab('ai');
    waitRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const workspaceApi = (method, path, body) => c.room.api(method, path, body);
  const workspaceCreated = async (_space, failures) => {
    await c.refreshAll();
    if (failures.length) c.toast(t('mobile.home.spaceCreatedPartial', { n: failures.length }), 'bad');
    else c.toast(t('nav.app.spaceCreated'));
  };
  const switcher = (showSwitcher(c.spaces) || !!c.org?.me?.orgAdmin) && c.space ? <SpaceSwitch spaces={c.spaces} space={c.space} rooms={c.rooms} onSelect={c.setSpace} canCreate={!!c.org?.me?.orgAdmin} userId={c.user?.id} api={workspaceApi} onCreated={workspaceCreated} /> : null;
  const open = (id) => c.openRoom(id);
  const rooms = (list, empty) => (loading ? <Skeleton rows={3} /> : list.length
    ? <ul className="rows">{list.map((r) => <RoomRow key={r.id} r={r} onOpen={open} />)}</ul>
    : <p className="sec-empty">{empty}</p>);
  const sections = {
    memo: c.user?.features?.memos === true ? <HomeMemo key={c.room.epoch} room={c.room} toast={c.toast} Group={Group} /> : null,
    agent: (
      <Group title={t('nav.lists.agent')} n={agentN} link={t('nav.row.more')} onLink={() => onTab('ai')}>
        {tasks.length ? <ul>{tasks.map(({ row }) => <TaskRow key={`t:${row.key}`} row={row} onOpen={onOpenTask} />)}</ul> : <p className="sec-empty">{t('home.board.noRecent')}</p>}
      </Group>
    ),
    unread: <Group title={t('nav.home.unread')} n={unread.length} link={unread.length > BOARD_MAX ? t('nav.row.more') : ''} onLink={() => c.go('homeUnread')}>{rooms(unread.slice(0, BOARD_MAX), t('nav.home.noUnread'))}</Group>,
    channel: <Group title={t('nav.lists.channel')} link={t('nav.row.more')} onLink={() => onTab('channels')}>{rooms(channels, t('home.board.noChannels'))}</Group>,
    dm: <Group title={t('nav.lists.dm')} link={t('nav.row.more')} onLink={() => onTab('dms')}>{rooms(dms, t('home.board.noDms'))}</Group>,
    svcbot: svcOn ? <HomeSvcSection room={c.room} rooms={c.rooms} space={c.space} toast={c.toast} Group={Group} onMore={(kind) => c.go('svcQueue', { kind })} onBot={(botId) => c.go('svcBot', { botId })} /> : null,
  };
  return (
    <div className="screen tab-screen home-screen">
      {searching && <Search c={c} onClose={() => setSearching(false)} onTab={(tab) => { setSearching(false); onTab(tab); }} />}
      <BigHead title={t('nav.lists.home')} right={<NoticeBell c={c} />} />
      <div className="scroll list-scroll" {...bind}>
        {indicator}
        <BigTitle title={t('nav.lists.home')} />
        {switcher && <div className="home-wsrow">{switcher}</div>}
        <button type="button" className="m-find" onClick={() => { haptic('tap'); setSearching(true); }}><Icon.Search size={18} /><span>{t('mobile.search.placeholder')}</span></button>
        {/* 숫자 카드는 누르면 그 대상으로 가요: 허용만 있으면 승인 목록, 질문만 있으면 질문 목록, 둘 다면 아래 묶음으로 내려가고, 없으면 에이전트 탭.
            안 읽은 메시지는 안 읽은 것 전체 목록으로. */}
        <div className="home-stat">
          <button type="button" className="home-stat-c" aria-label={t('mobile.home.waitAria', { n: waitN, asks: asks.length, questions: questions.length })} onClick={() => { haptic('tap'); openWaiting(); }}>
            <small>{t('mobile.home.waiting')}<Icon.Right size={13} /></small><b className={waitN ? 'acc' : ''}><Odometer value={waitN} /></b><span>{[asks.length ? t('mobile.home.allowN', { n: asks.length }) : '', questions.length ? t('home.board.wait.question', { n: questions.length }) : ''].filter(Boolean).join(', ') || t('mobile.home.none')}</span>
          </button>
          {/* 이 카드만 "DM": 숫자 카드 글은 두 줄을 넘지 않게 짧은 말(screenTerms 시험의 예외) */}
          <button type="button" className="home-stat-c" aria-label={t('mobile.home.unreadAria', { msgs: stats.msgs, channels: stats.channels, dms: stats.dms })} onClick={() => { haptic('tap'); c.go('homeUnread'); }}>
            <small>{t('home.board.cardUnread')}<Icon.Right size={13} /></small><b><Odometer value={stats.msgs} /></b><span>{t('mobile.home.unreadSplit', { channels: stats.channels, dms: stats.dms })}</span>
          </button>
          {/* 오늘 끝난 작업(Mac 홈 카드와 같은 값): 한 줄 카드, 누르면 에이전트 탭 */}
          <button type="button" className="home-stat-c wide" aria-label={`${t('home.board.cardDone')}, ${stats.doneSub}`} onClick={() => { haptic('tap'); onTab('ai'); }}>
            <small>{t('home.board.cardDone')}</small><span>{stats.doneSub}</span><b><Odometer value={stats.doneN} /></b><Icon.Right size={14} />
          </button>
        </div>
        {(waitN > 0 || justDone.length > 0) && (
          <Group title={t('home.board.cardWait')} n={waitN} groupRef={waitRef} link={asks.length > 2 || questions.length > 3 ? t('home.board.viewAll') : ''} onLink={() => c.go(asks.length ? 'approvals' : 'questions')}>
            <ul>
              {[...asks.slice(0, 2), ...justDone.filter((d) => !asks.some((a) => a.id === d.id))].map((a) => {
                const detail = approvalSummary(a);
                const finished = justDone.some((d) => d.id === a.id) && !asks.some((x) => x.id === a.id);
                return (
                  <li key={`a:${a.id}`} className={`home-ask${finished ? ' done' : ''}`}>
                    <button type="button" className="home-ask-main" onClick={() => { haptic('tap'); approvals.open(a.id); }}>
                      <span className="task-approval-icon" aria-hidden="true"><Icon.Shield size={20} /></span>
                      <span className="task-text"><strong>{t('mobile.home.workArea', { name: approvalRoomName(a) || t('home.board.agentFallback') })}</strong><small>{[approvalQuestion(a), detail].filter(Boolean).join(' · ')}</small></span>
                    </button>
                    {finished ? <span className="home-ask-ok" role="status"><DrawCheck size={16} />{t('mobile.home.approvedDone')}</span>
                      : directAllow(a) && <Busy className="btn primary small home-ask-allow" onError={(error) => c.toast(errorText(error), 'bad')} onClick={async () => { if (await approvals.respond(a, 'once')) markDone(a); }}>{t('chat.approval.allow')}</Busy>}
                  </li>
                );
              })}
              {questions.slice(0, 3).map((q) => (
                <li key={`q:${q.messageId}`}>
                  <button type="button" className="home-ask-main home-ask-q" onClick={() => { haptic('tap'); c.openRoom(q.roomId); }}>
                    <span className="task-approval-icon q" aria-hidden="true"><b className="home-q-mark">?</b></span>
                    <span className="task-text"><strong>{q.title || q.body || q.preview || t('mobile.home.question')}</strong><small>{t('mobile.home.questionIn', { room: q.roomTitle || t('nav.lists.channel') })}</small></span>
                    <Icon.Right size={14} />
                  </button>
                </li>
              ))}
            </ul>
          </Group>
        )}
        {HOME_ORDER.map((id) => <React.Fragment key={id}>{sections[id]}</React.Fragment>)}
      </div>
    </div>
  );
}

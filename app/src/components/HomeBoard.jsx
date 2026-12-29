// 홈 대시보드(막대의 홈, 2026-12-03 사용자 결정): 둘째 칸 목록 대신 오른쪽 화면 전체에 섹션으로 보여요.
// 위에서 아래로 숫자 카드 / 두 단: 왼쪽 안 읽은 메시지·내 메모 | 오른쪽 에이전트(나를 기다리는 것이 메모보다 먼저, DM-45). 좁으면 한 단으로 안 읽은 메시지 → 에이전트 → 내 메모.
// 채널·다이렉트 메시지 전체 목록은 왼쪽 목록이 맡아 홈에 두지 않아요(U-014).
// 서비스 봇 칸은 없어요(r3 결정: 확인은 알림 패널·봇 홈 탭 두 곳). 줄 수 규칙은 lib/homeBoard.js. 머리 줄의 [… 목록]은 그 막대 단추와 같아요.
// 줄을 누르면 지금처럼 탭으로 열려요(App 이 그 종류의 목록으로 옮기며 책상을 다시 보여 줌, 열려 있던 탭은 그대로).
// 채팅·에이전트 책상은 그려 둔 채 숨겨요(.app.home-view, homeBoard.css). 작업 목록은 이 Mac 의 기록(window.room.soloList)을 읽고, 서버로는 보내지 않아요.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Avatar, CountBadge, FailRow, GlassPanel, Icon, LoadingText, Odometer, RoomTile, WorkSpin } from '../ui.jsx';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import PullRefresh from './PullRefresh.jsx';
import { shortWhen, aiLabelOf } from '../lib/format.js';
import { BOARD_MAX, BOARD_SHOWN, boardAgents, boardDate, boardStats, doneRows, needsAgentConnect, boardUnread, roomMentions, roomNeedsLook, roomPreview, roomWhen, withRoomAsks } from '../lib/homeBoard.js';
import { waitTag, folderName, listFailed, listLoading, sessionName, waitingSessions } from '../lib/soloList.js';
import { agentIconOf, localAgentOf } from '../lib/agentCatalog.js';
import AgentIcon from './AgentIcon.jsx';
import RoomMenu from './RoomMenu.jsx';
import { waitAgentTabCount, waitAsksCount, waitCardSub, waitCounts } from '../lib/waitCounts.js';
import { FOUND_MS } from '../lib/motion.js';
import { useTimers } from '../lib/timers.js';
import { sortTurn } from '../lib/myTurn.js';
import { useT } from '../lib/i18n.jsx';
import { scrollBehavior } from '../lib/scrollBehavior.js';
import { gather } from '../../core/gather.mjs';
import '../homeBoard.css';

/** 섹션 카드(진한 유리 판, 머리는 카드 안): 제목 · (센 수) · 오른쪽 [목록 ›] · (카드 아래 foot).
 * calls: 센 수가 나를 부르는 수(답할 에이전트 작업)면 빨간 숫자 배지(CountBadge), 아니면 옅은 숫자. */
// linkFolds: 머리 단추가 다른 곳으로 가지 않고 이 자리에서 접는 일이면 › 를 붙이지 않아요.
export function BoardSection({ id, title, count = 0, calls = false, tone = '', link = '', onLink = null, linkFolds = false, tools = null, foot = null, children }) {
  return (
    <section className="board-sec" aria-labelledby={`board-${id}`} data-board={id}>
      <div className={`board-sec-h${tone ? ` ${tone}` : ''}`}>
        <h2 id={`board-${id}`}>{title}</h2>
        {count > 0 && (calls ? <CountBadge n={count} /> : <span className="board-n">{count > 99 ? '99+' : count}</span>)}
        {tools}
        {link && onLink && <button type="button" className="btn sm board-link" onClick={onLink}>{link}{!linkFolds && <Icon.Right size={11} />}</button>}
      </div>
      {children}
      {foot}
    </section>
  );
}

const agentName = (ai, t) => localAgentOf(ai)?.label || aiLabelOf(ai) || t('home.board.agentFallback');
const needText = (need, t) => (need === 'failed' ? t('home.board.needFailed') : need === 'unread' ? t('home.board.needUnread') : '');

/** 이 Mac 의 작업 목록(에이전트 목록과 같은 기록): 처음·창에 돌아올 때·메인이 바뀌었다고 알릴 때(기억해 둔 것으로) 읽어요(주기적으로 읽지 않음). */
// 당겨서 새로고침(U-013)은 돌려주는 reload() 로 다시 읽어요(실패하면 throw, 보이던 줄은 그대로).
function useAgentRows() {
  const [data, setData] = useState(null);
  const loader = useRef(null);
  useEffect(() => {
    let alive = true;
    const load = (cached = true, pull = false) => (window.room.soloList?.(false, cached) || Promise.resolve(null)).then((r) => { if (alive && !listLoading(r)) setData(r ? { ...r, failed: listFailed(r) } : { rows: [] }); }, (e) => { if (pull) throw e; if (alive) setData((d) => d || { rows: [], failed: true }); }); // 한 번도 읽지 못했으면 failed: 숫자를 0 이라고 하지 않아요
    loader.current = load;
    load(); // 기억해 둔 목록이 있으면 바로 보이고
    load(false); // 새로 읽어요
    const onFocus = () => load(false);
    window.addEventListener('focus', onFocus);
    const soon = gather(() => load(true), 300);
    const off = window.room.onSoloList?.(soon.run);
    return () => { alive = false; loader.current = null; soon.cancel(); window.removeEventListener('focus', onFocus); off?.(); };
  }, []);
  const reload = useCallback(() => loader.current?.(false, true), []);
  return [data, reload];
}

/** 홈을 당겨 새로고침할 때 함께 다시 읽을 칸(내 메모)에 알리는 사건 이름. 받는 쪽: HomeMemo */
export const HOME_REFRESH_EVENT = 'ohabout:home-refresh';

/** 에이전트 연결 확인 결과(설정 › 에이전트 연결과 같은 window.room.checkAi): 연결·해제하면 다시 읽어요. 확인 전에는 null. */
function useAgentCheck() {
  const [check, setCheck] = useState(null);
  useEffect(() => {
    let alive = true;
    const load = () => window.room.checkAi?.(false).then((c) => { if (alive) setCheck(c || {}); }, () => {});
    load();
    const off = window.room.onAiChanged?.(load);
    return () => { alive = false; off?.(); };
  }, []);
  return check;
}

// 방 줄: 누르면 열고, 마우스를 올리면 오른쪽에 ⋯, 오른쪽 클릭으로도 같은 방 동작 목록(lib/roomActions.js, 채널 목록 줄과 같은 RoomMenu, U-014).
function RoomLine({ room: r, online, user, onOpen, onRoomAction }) {
  const { t } = useT();
  const [menu, setMenu] = useState(null);
  const unread = r.unread || 0;
  const mentions = roomMentions(r);
  const mentionText = mentions ? (mentions > 99 ? t('ai.rooms.mentionOver') : t('ai.rooms.mention', { n: mentions })) : '';
  const it = { unread: roomNeedsLook(r) };
  const when = roomWhen(r);
  const canMenu = !!(user && onRoomAction);
  return (
    <div className={`board-row-wrap${menu ? ' menu-open' : ''}`} onContextMenu={canMenu ? (e) => { e.preventDefault(); setMenu(e.currentTarget.querySelector('.board-more')); } : undefined}>
    <button type="button" className={`board-row${it.unread ? ' unread' : ''}${r.muted ? ' muted' : ''}`} onClick={() => onOpen(r.id)} title={r.title}
      aria-label={[r.dm ? t('home.board.ariaDm', { title: r.title }) : t('home.board.ariaChannel', { title: r.title }), unread ? t('home.board.ariaUnread', { n: unread }) : '', mentionText, r.openRequests ? t('home.board.ariaJudge', { n: r.openRequests }) : '', roomPreview(r), shortWhen(when)].filter(Boolean).join(', ')}>
      {r.dm
        ? <span className="avatar-wrap board-face" aria-hidden="true"><Avatar id={r.dm.userId} name={r.dm.name} size="sm" />{online?.has(r.dm.userId) && <i className="presence" />}</span>
        : <span className="board-face" aria-hidden="true"><RoomTile id={r.id} title={r.title} size={28} /></span>}
      <span className="board-row-text" aria-hidden="true">
        <span className="board-row-top"><b>{r.title}</b>{r.muted && <Icon.BellOff size={12} />}<span className="board-when">{shortWhen(when)}</span></span>
        <span className="board-row-sub"><small>{roomPreview(r)}</small>
          {/* 나를 멘션한 안 읽은 메시지(왼쪽 목록의 @ 표시와 같은 수) */}
          {mentions > 0 && <span className="board-judge board-at" title={mentionText}><Icon.At size={12} />{mentions > 99 ? '99+' : mentions}</span>}
          {r.openRequests > 0 && <span className="board-judge">{t('space.menu.decisions', { n: r.openRequests })}</span>}
          {unread > 0 && <span className={`board-count${r.muted ? ' quiet' : ''}`}>{unread > 99 ? '99+' : unread}</span>}
        </span>
      </span>
    </button>
    {canMenu && <button type="button" className="board-more" aria-label={t('nav.row.menu', { title: r.title })} title={t('nav.row.more')} aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => setMenu(e.currentTarget)}><Icon.More size={16} /></button>}
    {menu && <RoomMenu anchor={menu} info={r} user={user} align="right" onClose={() => setMenu(null)} onAction={onRoomAction} />}
    </div>
  );
}

function AgentLine({ it, why, busy, queued = false, home, onOpen }) {
  const { t } = useT();
  const r = it.row;
  const name = sessionName(r);
  const folder = folderName(r.cwd, home).name;
  const note = it.need === 'wait' ? waitTag(why) : needText(it.need, t) || (queued ? t('solo.tail.queued') : busy ? t('home.board.working') : '');
  const at = r.at ? new Date(r.at).toISOString() : '';
  return (
    <button type="button" className={`board-row agent${it.need ? ` need ${it.need}` : ''}`} onClick={() => onOpen(r)} title={name}
      aria-label={[name, agentName(r.ai, t), note, folder, shortWhen(at)].filter(Boolean).join(', ')}>
      <span className="board-face agent" aria-hidden="true"><AgentIcon icon={agentIconOf(r.ai)} label={agentName(r.ai, t)} size={16} /></span>
      <span className="board-row-text" aria-hidden="true">
        <span className="board-row-top"><b>{name}</b><span className="board-when">{shortWhen(at)}</span></span>
        <span className="board-row-sub">
          <small className={it.need ? `board-need ${it.need}` : ''} title={[agentName(r.ai, t), folder].filter(Boolean).join(' · ')}>{busy && !queued && !it.need && <WorkSpin />}<span>{note || [agentName(r.ai, t), folder].filter(Boolean).join(' · ')}</span></small>
          {it.need === 'unread' && <i className="board-dot" />}
        </span>
      </span>
    </button>
  );
}

/** 입력을 기다리는 터미널 탭(⌘⇧J 로 연 에이전트 CLI): 에이전트 섹션 맨 위에 */
function TermLine({ item, onOpen }) {
  return (
    <button type="button" className="board-row agent need wait" onClick={() => onOpen(item)} title={item.title}>
      <span className="board-face agent" aria-hidden="true"><Icon.Terminal size={16} /></span>
      <span className="board-row-text">
        <span className="board-row-top"><b>{item.title}</b></span>
        <span className="board-row-sub"><small className="board-need wait">{item.wait}</small></span>
      </span>
    </button>
  );
}

const NO_ASKS = [];
/**
 * title: 지금 워크스페이스 이름(막대의 전환기로 바꾸면 rooms 와 함께 바뀜) · rooms: 지금 워크스페이스의 방 · roomsLoad: 'loading'|'ready'|'failed' · approvals: 에이전트 작업의 기다리는 요청(App soloRequests) · roomApprovals: 채널의 것까지 모두 ·
 * activity·failed: 작업마다 일하는 중·실패 · terms: 입력을 기다리는 터미널 탭 항목 · memo: 내 메모 섹션(없으면 그리지 않음)
 */
export default function HomeBoard({ title = '', rooms = [], roomsLoad = 'ready', roomsStale = false, onRetryRooms, online = null, approvals = [], roomApprovals = NO_ASKS, activity = {}, failed = {}, terms = [],
  svcAsks = 0, memo = null, asks = [], asksLoad = 'ready', user = null, onRoomAction = null, onOpenRoom, onOpenAgent, onOpenTerm, onNewAgent, onList, onConnectAgents, onStat, onRefresh = null, strips = null, start = null }) {
  const { t } = useT();
  const [agentData, reloadAgents] = useAgentRows();
  const agents = useMemo(() => (agentData ? { ...agentData, rows: withRoomAsks(agentData.rows, roomApprovals) } : agentData), [agentData, roomApprovals]); // 채널에서 승인·답을 기다리는 작업은 끝난 것으로 세지 않아요
  // 맨 위에서 더 당기면(트랙패드·휠·F5·⌘R) 방 목록·내 차례·서비스 봇(App 의 onRefresh)과 에이전트 줄·내 메모를 다시 읽어요(U-013).
  // 창이 다시 앞으로 오면 60초 지난 목록은 조용히 새로 읽어요(기본 staleMs).
  const scrollRef = useRef(null);
  const pull = usePullRefresh(async () => {
    window.dispatchEvent(new Event(HOME_REFRESH_EVENT));
    await Promise.all([onRefresh?.(), reloadAgents()]);
  }, { scrollRef });
  const check = useAgentCheck();
  const unread = useMemo(() => boardUnread(rooms), [rooms]);
  const [allUnread, setAllUnread] = useState(false);
  const waiting = useMemo(() => waitingSessions(approvals), [approvals]);
  const agentItems = useMemo(() => boardAgents(agents?.rows || [], { waiting, failed, max: Math.max(0, BOARD_MAX - terms.length) }), [agents, waiting, failed, terms.length]);
  const loadingRooms = roomsLoad === 'loading' && !rooms.length;
  const failedRooms = roomsLoad === 'failed' && !rooms.length;
  const roomBody = (list, empty, extra = null) => {
    if (loadingRooms) return <div className="board-empty" role="status"><LoadingText /></div>;
    if (failedRooms) return <div className="board-fail"><FailRow onRetry={onRetryRooms} /></div>; // 홈의 다른 카드는 보이니 이 카드에만 한 줄
    if (!list.length) return <div className="board-empty">{empty}{extra}</div>;
    return <div className="board-card board-list">{list.map((r) => <RoomLine key={r.id} room={r} online={online} user={user} onOpen={onOpenRoom} onRoomAction={onRoomAction} />)}</div>;
  };
  const spaceAsks = useMemo(() => { const ids = new Set(rooms.map((r) => r.id)); return asks.filter((a) => !a.roomId || ids.has(a.roomId)); }, [asks, rooms]); // 지금 워크스페이스의 질문만
  const stats = useMemo(() => boardStats({ rows: agents?.rows || [], waiting, failed, activity, terms, asks: spaceAsks, unread }), [agents, waiting, failed, activity, terms, spaceAsks, unread]);
  // 기다리는 일 수와 부제는 한 곳(lib/waitCounts.js, U-008·U-015): '답을 기다리는 작업' = 승인·질문이 걸린 작업(+ 입력을 기다리는 터미널 + 서비스 봇의 확인), '나에게 온 질문' = 판정 + 사람 질문
  const waits = useMemo(() => waitCounts({ agentRequests: approvals, waitingTerminals: terms.length, svcAsks, decisions: spaceAsks.filter((a) => a.type === 'decision').length, questions: spaceAsks.filter((a) => a.type !== 'decision').length }), [approvals, terms.length, svcAsks, spaceAsks]);
  const waitN = waitAgentTabCount(waits);
  const askN = waitAsksCount(waits);
  // 숫자 카드는 창을 띄우지 않고 그 자리로 바로 가요(소유자 결정, App boardStat). 안 읽은 메시지는 안 읽은 방이 하나면 그 방을 열고, 여럿이면 이 화면의 안 읽은 것 카드를 모두 펼쳐 그리로 내려가고,
  // 나에게 온 질문은 이 워크스페이스에서 가장 급한 판정·질문(내 차례와 같은 줄 세우기)을, 오늘 끝난 작업은 하나면 그 작업을 함께 넘기고,
  // 둘 이상이면 카드가 센 만큼 에이전트 자리에 목록으로 펼쳐 그리로 내려가요(2026-12-23 확정 2번, [접기]로 최근 작업으로 돌아감).
  const unreadRef = useRef(null);
  const done = useMemo(() => doneRows({ rows: agents?.rows || [], waiting, failed, activity }), [agents, waiting, failed, activity]);
  const [doneOpen, setDoneOpen] = useState(false);
  const doneShown = doneOpen && done.length > 0;
  // 이 화면의 칸으로 내려가 잠깐 밝혀요: 이미 다 보이는 화면에서는 굴릴 것이 없어 카드를 눌러도 아무 일이 없는 것 같았어요.
  const timers = useTimers();
  const pointTo = (id) => {
    const el = unreadRef.current?.querySelector(`[data-board="${id}"]`);
    if (!el) return;
    el.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
    timers.clear();
    delete el.dataset.lit; void el.offsetWidth; el.dataset.lit = ''; // 다시 누르면 처음부터 다시 밝혀요
    timers.later(() => { delete el.dataset.lit; }, FOUND_MS);
  };
  const stat = (key) => {
    if (key === 'done') {
      if (done.length < 2) return onStat?.(key, done[0] || null);
      setDoneOpen(true);
      return pointTo('agent');
    }
    if (key !== 'unread') return onStat?.(key, key === 'ask' ? sortTurn(spaceAsks)[0] || null : null);
    if (unread.length === 1) return onOpenRoom(unread[0].id);
    setAllUnread(true);
    return pointTo('unread');
  };
  // 아직 받지 못했거나 읽지 못한 카드는 0·'모두 읽었어요'라고 단정하지 않고 '—' 를 보여요(폰 홈과 같음, MA2-08). 못 읽었다는 말은 아래 카드 한 곳에만 있고, 여기서는 화면 읽기에만 남겨요. 이미 아는 수가 있으면 그 수.
  const agentsLoad = agents ? (agents.failed ? 'failed' : 'ready') : 'loading';
  const unknown = { wait: waitN ? 'ready' : agentsLoad, ask: askN ? 'ready' : loadingRooms ? 'loading' : failedRooms ? 'failed' : asksLoad, unread: loadingRooms ? 'loading' : failedRooms ? 'failed' : 'ready', done: agentsLoad };
  const unknownText = { loading: t('common.loading'), failed: t('common.loadFail') };
  // 숫자 카드: 떠 있는 유리 판, 오른쪽 위 ›, 숫자는 굴러가며 바뀌어요(Odometer, 0 이면 흐리게).
  const card = (key, label, n, known, accent = false, i = 0) => { const sub = unknownText[unknown[key]] || known; const off = sub !== known; return (
    <GlassPanel as="button" tier="mid" type="button" className="board-stat rise" style={{ '--rise-i': i }} data-board-stat={key} onClick={() => stat(key)}>
      <span className="board-stat-t">{label}<Icon.Right size={13} /></span><span className="board-stat-v"><b className={`board-stat-n${accent && n ? ' acc' : ''}${n && !off ? '' : ' zero'}`}>{off ? '—' : <Odometer value={n} />}</b><small className={off && unknown[key] === 'failed' ? 'sr-only' : undefined} title={sub}>{sub}</small></span>
    </GlassPanel>
  ); };
  return (
    <main className="home-board" aria-label={t('home.board.aria')}>
      <div className="board-top drag" />
      <header className="board-hd">
        <div className="board-hd-in"><h1>{boardDate()}</h1></div>
        {/* 요약 문장은 아래 숫자 카드와 같은 수라 화면에서는 빼고(시안 제안 승인), 화면 읽기에만 남겨요 */}
        <span className="sr-only">{t('home.board.sub', { ask: askN, wait: waitN })}{stats.mentions ? `, ${t('home.board.mentions', { n: stats.mentions })}` : ''}</span>
      </header>
      {/* 창 전체 알림 띠(연결 띠·끄기 대기 등, U-017): 홈에서는 머리 바로 아래 흐름 속 한 곳 */}
      {strips && <div className="shell-strips">{strips}</div>}
      <div className="board-scroll" ref={scrollRef}>
        <PullRefresh pull={pull} />
        <div className="board-grid">
          {/* 시작 목록(다 끝내기 전까지): 떠 있는 판 대신 맨 위 한 줄 카드(App startCard) */}
          {start}
          <div className="board-stats">
            {card('wait', t('home.board.cardWait'), waitN, waitCardSub(waits) || t('home.board.waitNone'), true, 0)}
            {card('ask', t('home.board.cardAsk'), askN, stats.askSub, true, 1)}
            {card('unread', t('home.board.cardUnread'), stats.msgs, stats.unreadSub, false, 2)}
            {card('done', t('home.board.cardDone'), stats.doneN, stats.doneSub, false, 3)}
          </div>
          {/* 두 단: 왼쪽은 사람 쪽(안 읽은 메시지, 그 아래 내 메모), 오른쪽은 에이전트. 단마다 위에서부터 쌓아 짧은 카드 아래가 비지 않아요.
              좁으면 한 단으로 홈 차례(HOME_ORDER)대로. */}
          <div className="board-two board-cols" ref={unreadRef}>
            <div className="board-col">
            {/* 안 읽은 것은 알림 목록이 아니라 안 읽은 방 목록이라, [모두 보기]는 이 카드 안에서 모두 펼쳐요(폰 홈의 안 읽은 것 화면과 같은 목록). 보이는 것보다 많을 때만. */}
            {/* 묶음 머리에는 수를 두지 않아요(폰과 같음): 위 카드는 메시지 수, 여기는 채널 수라 같은 이름에 다른 수가 나왔어요 */}
            <BoardSection id="unread" title={t('home.board.cardUnread')} link={unread.length > BOARD_SHOWN ? (allUnread ? t('home.board.collapse') : t('home.board.viewAll')) : ''} linkFolds={allUnread} onLink={() => setAllUnread((v) => !v)}>
              {roomBody(allUnread ? unread : unread.slice(0, BOARD_SHOWN), t('nav.home.noUnread'))}
              {roomsStale && !failedRooms && <div className="board-fail"><FailRow later onRetry={onRetryRooms} /></div>}
            </BoardSection>
            {memo}
            </div>
            {/* 에이전트: 최근 5개만 고정 높이로(카드 안 스크롤 없음, 바깥 스크롤과 겹치지 않게). 나머지는 [모두 보기]로 에이전트 목록(빈 칸이면 숨김).
                연결된 에이전트가 없으면 연결 권유는 이 칸 한 곳에만([에이전트 연결], 홈 맨 위 띠 없음). */}
            <BoardSection id="agent" title={doneShown ? t('home.board.cardDone') : t('nav.lists.agent')} count={doneShown ? done.length : 0}
              link={doneShown ? t('home.board.collapse') : agentItems.length || terms.length ? t('home.board.viewAll') : ''} linkFolds={doneShown} onLink={() => (doneShown ? setDoneOpen(false) : onList('agent'))}>
              {doneShown ? <div className="board-card board-list">{done.map((row) => <AgentLine key={row.key} it={{ row, need: row.unreadReply || row.unread ? 'unread' : '' }} home={agents?.home || ''} onOpen={onOpenAgent} />)}</div>
                : !agents ? <div className="board-empty" role="status"><LoadingText /></div>
                : agents.failed && !agentItems.length && !terms.length ? <div className="board-fail"><FailRow local onRetry={reloadAgents} onError={() => {}} /></div>
                : !agentItems.length && !terms.length ? (onConnectAgents && needsAgentConnect(check)
                  ? <div className="board-empty">{t('home.board.noAgent')} <button type="button" className="link-btn" onClick={onConnectAgents}>{t('home.board.connect')}</button></div>
                  : <div className="board-empty">{t('home.board.noRecent')} <button type="button" className="link-btn" onClick={onNewAgent}>{t('home.board.newTask')}</button></div>)
                  : (
                    <div className="board-card board-list board-fixed">
                      {terms.slice(0, BOARD_MAX).map((tm) => <TermLine key={tm.key} item={tm} onOpen={onOpenTerm} />)}
                      {agentItems.map((it) => <AgentLine key={it.row.key} it={it} why={waiting.get(it.row.key)} busy={!!activity[it.row.key] || !!it.row.busy} queued={!!activity[it.row.key]?.slotWait} home={agents?.home || ''} onOpen={onOpenAgent} />)}
                    </div>
                  )}
            </BoardSection>
          </div>
        </div>
      </div>
    </main>
  );
}

// 홈 대시보드(막대의 홈, 2026-12-03 사용자 결정): 둘째 칸 목록 대신 오른쪽 화면 전체에 섹션으로 보여요.
// 위에서 아래로 숫자 카드 / 내 메모(한 줄 전체) / 안 읽은 것 | 에이전트(두 칸, 채널·다이렉트 메시지 전체 목록은 왼쪽 목록이 맡아 홈에 두지 않음, U-014).
// 서비스 봇 칸은 없어요(r3 결정: 확인은 알림 패널·봇 홈 탭 두 곳). 줄 수 규칙은 lib/homeBoard.js. 머리 줄의 [… 목록]은 그 막대 단추와 같아요.
// 줄을 누르면 지금처럼 탭으로 열려요(App 이 그 종류의 목록으로 옮기며 책상을 다시 보여 줌, 열려 있던 탭은 그대로).
// 채팅·에이전트 책상은 그려 둔 채 숨겨요(.app.home-view, homeBoard.css). 작업 목록은 이 Mac 의 기록(window.room.soloList)을 읽고, 서버로는 보내지 않아요.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Avatar, CountBadge, GlassPanel, Icon, LoadingText, Odometer, RoomTile } from '../ui.jsx';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import PullRefresh from './PullRefresh.jsx';
import { shortWhen, aiLabelOf } from '../lib/format.js';
import { BOARD_MAX, BOARD_SHOWN, boardAgents, boardDate, boardStats, latestDone, needsAgentConnect, boardUnread, roomMentions, roomNeedsLook, roomPreview, roomWhen } from '../lib/homeBoard.js';
import { waitTip, folderName, sessionName, waitingSessions } from '../lib/soloList.js';
import { agentIconOf, localAgentOf } from '../lib/agentCatalog.js';
import AgentIcon from './AgentIcon.jsx';
import RoomMenu from './RoomMenu.jsx';
import { waitAsksCount, waitAsksSub, waitCounts, waitTasksSub } from '../lib/waitCounts.js';
import { sortTurn } from '../lib/myTurn.js';
import { useT } from '../lib/i18n.jsx';
import '../homeBoard.css';

/** 섹션 카드(진한 유리 판, 머리는 카드 안): 제목 · (센 수) · 오른쪽 [목록 ›] · (카드 아래 foot).
 * calls: 센 수가 나를 부르는 수(답할 에이전트 작업)면 빨간 숫자 배지(CountBadge), 아니면 옅은 숫자. */
export function BoardSection({ id, title, count = 0, calls = false, tone = '', link = '', onLink = null, tools = null, foot = null, children }) {
  return (
    <section className="board-sec" aria-labelledby={`board-${id}`} data-board={id}>
      <div className={`board-sec-h${tone ? ` ${tone}` : ''}`}>
        <h2 id={`board-${id}`}>{title}</h2>
        {count > 0 && (calls ? <CountBadge n={count} /> : <span className="board-n">{count > 99 ? '99+' : count}</span>)}
        {tools}
        {link && onLink && <button type="button" className="btn sm board-link" onClick={onLink}>{link}<Icon.Right size={11} /></button>}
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
    let soon = 0;
    const load = (cached = true, pull = false) => (window.room.soloList?.(false, cached) || Promise.resolve(null)).then((r) => { if (alive) setData(r || { rows: [] }); }, (e) => { if (pull) throw e; if (alive) setData((d) => d || { rows: [] }); });
    loader.current = load;
    load(false); // 처음은 기억해 둔 목록이 아직 없을 수 있어(앱을 막 켬) 에이전트 목록처럼 읽어요
    const onFocus = () => load(false);
    window.addEventListener('focus', onFocus);
    const off = window.room.onSoloList?.(() => { clearTimeout(soon); soon = setTimeout(() => load(true), 300); });
    return () => { alive = false; loader.current = null; clearTimeout(soon); window.removeEventListener('focus', onFocus); off?.(); };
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

function AgentLine({ it, why, busy, home, onOpen }) {
  const { t } = useT();
  const r = it.row;
  const name = sessionName(r);
  const folder = folderName(r.cwd, home).name;
  const note = it.need === 'wait' ? waitTip(why) || waitTip('approval') : needText(it.need, t) || (busy ? t('home.board.working') : '');
  const at = r.at ? new Date(r.at).toISOString() : '';
  return (
    <button type="button" className={`board-row agent${it.need ? ` need ${it.need}` : ''}`} onClick={() => onOpen(r)} title={name}
      aria-label={[name, agentName(r.ai, t), note, folder, shortWhen(at)].filter(Boolean).join(', ')}>
      <span className="board-face agent" aria-hidden="true"><AgentIcon icon={agentIconOf(r.ai)} label={agentName(r.ai, t)} size={16} /></span>
      <span className="board-row-text" aria-hidden="true">
        <span className="board-row-top"><b>{name}</b><span className="board-when">{shortWhen(at)}</span></span>
        <span className="board-row-sub">
          <small className={it.need ? `board-need ${it.need}` : ''} title={[agentName(r.ai, t), folder].filter(Boolean).join(' · ')}>{busy && !it.need && <i className="spin sm accent" />}<span>{note || [agentName(r.ai, t), folder].filter(Boolean).join(' · ')}</span></small>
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

/**
 * title: 지금 워크스페이스 이름(막대의 전환기로 바꾸면 rooms 와 함께 바뀜) · rooms: 지금 워크스페이스의 방 · roomsLoad: 'loading'|'ready'|'failed' · approvals: 에이전트 작업의 기다리는 요청(App soloRequests) ·
 * activity·failed: 작업마다 일하는 중·실패 · terms: 입력을 기다리는 터미널 탭 항목 · memo: 내 메모 섹션(없으면 그리지 않음)
 */
export default function HomeBoard({ title = '', rooms = [], roomsLoad = 'ready', online = null, approvals = [], activity = {}, failed = {}, terms = [],
  memo = null, asks = [], user = null, onRoomAction = null, onOpenRoom, onOpenAgent, onOpenTerm, onNewAgent, onList, onConnectAgents, onStat, onRefresh = null, strips = null, start = null }) {
  const { t } = useT();
  const [agents, reloadAgents] = useAgentRows();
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
    if (failedRooms) return <div className="board-empty">{t('misc.notice.notLoaded')}</div>; // 까닭과 ↻ 는 앱 맨 위 안내 띠(App.jsx useScreenFail)
    if (!list.length) return <div className="board-empty">{empty}{extra}</div>;
    return <div className="board-card board-list">{list.map((r) => <RoomLine key={r.id} room={r} online={online} user={user} onOpen={onOpenRoom} onRoomAction={onRoomAction} />)}</div>;
  };
  const agentNeed = terms.length + agentItems.filter((x) => x.need).length;
  const spaceAsks = useMemo(() => { const ids = new Set(rooms.map((r) => r.id)); return asks.filter((a) => !a.roomId || ids.has(a.roomId)); }, [asks, rooms]); // 지금 워크스페이스의 질문만
  const stats = useMemo(() => boardStats({ rows: agents?.rows || [], waiting, failed, activity, terms, asks: spaceAsks, unread }), [agents, waiting, failed, activity, terms, spaceAsks, unread]);
  // 기다리는 일 수와 부제는 한 곳(lib/waitCounts.js, U-008·U-015): '답을 기다리는 작업' = 승인·질문이 걸린 작업(+ 입력을 기다리는 터미널), '나에게 온 질문' = 판정 + 사람 질문
  const waits = useMemo(() => waitCounts({ agentRequests: approvals, waitingTerminals: terms.length, decisions: spaceAsks.filter((a) => a.type === 'decision').length, questions: spaceAsks.filter((a) => a.type !== 'decision').length }), [approvals, terms.length, spaceAsks]);
  const askN = waitAsksCount(waits);
  // 숫자 카드는 창을 띄우지 않고 그 자리로 바로 가요(소유자 결정, App boardStat). 안 읽은 메시지는 이 화면의 안 읽은 것 카드를 모두 펼쳐 그리로 내려가고,
  // 나에게 온 질문은 이 워크스페이스에서 가장 급한 판정·질문(내 차례와 같은 줄 세우기)을, 오늘 끝난 작업은 카드가 세는 것 가운데 가장 최근 작업(MF-01)을 함께 넘겨요.
  const unreadRef = useRef(null);
  const stat = (key) => {
    if (key === 'done') return onStat?.(key, latestDone({ rows: agents?.rows || [], waiting, failed, activity }));
    if (key !== 'unread') return onStat?.(key, key === 'ask' ? sortTurn(spaceAsks)[0] || null : null);
    setAllUnread(true);
    return unreadRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  // 숫자 카드: 떠 있는 유리 판, 오른쪽 위 ›, 숫자는 굴러가며 바뀌어요(Odometer, 0 이면 흐리게).
  const card = (key, label, n, sub, accent = false, i = 0) => (
    <GlassPanel as="button" tier="mid" type="button" className="board-stat rise" style={{ '--rise-i': i }} data-board-stat={key} onClick={() => stat(key)}>
      <span className="board-stat-t">{label}<Icon.Right size={13} /></span><b className={`board-stat-n${accent && n ? ' acc' : ''}`}><Odometer value={n} /></b><small>{sub}</small>
    </GlassPanel>
  );
  return (
    <main className="home-board" aria-label={t('home.board.aria')}>
      <div className="board-top drag" />
      <header className="board-hd">
        <h1>{boardDate()}</h1>
        {/* 요약 문장은 아래 숫자 카드와 같은 수라 화면에서는 빼고(시안 제안 승인), 화면 읽기에만 남겨요 */}
        <span className="sr-only">{t('home.board.sub', { ask: askN, wait: waits.agentTasks })}{stats.mentions ? `, ${t('home.board.mentions', { n: stats.mentions })}` : ''}</span>
      </header>
      {/* 창 전체 알림 띠(연결 띠·끄기 대기 등, U-017): 홈에서는 머리 바로 아래 흐름 속 한 곳 */}
      {strips && <div className="shell-strips">{strips}</div>}
      <div className="board-scroll" ref={scrollRef}>
        <PullRefresh pull={pull} />
        <div className="board-grid">
          {/* 시작 목록(다 끝내기 전까지): 떠 있는 판 대신 맨 위 한 줄 카드(App startCard) */}
          {start}
          <div className="board-stats">
            {card('wait', t('home.board.cardWait'), waits.agentTasks, waitTasksSub(waits) || t('home.board.waitNone'), true, 0)}
            {card('ask', t('home.board.cardAsk'), askN, waitAsksSub(waits) || t('home.board.askNone'), false, 1)}
            {card('unread', t('home.board.cardUnread'), stats.msgs, stats.unreadSub, false, 2)}
            {card('done', t('home.board.cardDone'), stats.doneN, stats.doneSub, false, 3)}
          </div>
          {/* 내 메모는 한 줄 전체 카드 하나, 그 아래 두 칸(왼쪽 안 읽은 것 | 오른쪽 에이전트, 높이를 맞춤). 좁으면 한 칸으로 홈 차례(HOME_ORDER)대로.
              채널·다이렉트 메시지 전체 카드는 두지 않아요(왼쪽 목록이 맡음, U-014). */}
          {memo}
          <div className="board-two board-cols" ref={unreadRef}>
            {/* 안 읽은 것은 알림 목록이 아니라 안 읽은 방 목록이라, [모두 보기]는 이 카드 안에서 모두 펼쳐요(폰 홈의 안 읽은 것 화면과 같은 목록). 보이는 것보다 많을 때만. */}
            <BoardSection id="unread" title={t('nav.home.unread')} count={unread.length} link={unread.length > BOARD_SHOWN ? (allUnread ? t('home.board.collapse') : t('home.board.viewAll')) : ''} onLink={() => setAllUnread((v) => !v)}>
              {roomBody(allUnread ? unread : unread.slice(0, BOARD_SHOWN), t('nav.home.noUnread'))}
            </BoardSection>
            {/* 에이전트: 최근 5개만 고정 높이로(카드 안 스크롤 없음, 바깥 스크롤과 겹치지 않게). 나머지는 [모두 보기]로 에이전트 목록(빈 칸이면 숨김).
                연결된 에이전트가 없으면 연결 권유는 이 칸 한 곳에만([에이전트 연결], 홈 맨 위 띠 없음). */}
            <BoardSection id="agent" title={t('nav.lists.agent')} count={agentNeed} calls link={agentItems.length || terms.length ? t('home.board.viewAll') : ''} onLink={() => onList('agent')}>
              {!agents ? <div className="board-empty" role="status"><LoadingText /></div>
                : !agentItems.length && !terms.length ? (onConnectAgents && needsAgentConnect(check)
                  ? <div className="board-empty">{t('home.board.noAgent')} <button type="button" className="link-btn" onClick={onConnectAgents}>{t('home.board.connect')}</button></div>
                  : <div className="board-empty">{t('home.board.noRecent')} <button type="button" className="link-btn" onClick={onNewAgent}>{t('home.board.newTask')}</button></div>)
                  : (
                    <div className="board-card board-list board-fixed">
                      {terms.slice(0, BOARD_MAX).map((tm) => <TermLine key={tm.key} item={tm} onOpen={onOpenTerm} />)}
                      {agentItems.map((it) => <AgentLine key={it.row.key} it={it} why={waiting.get(it.row.key)} busy={!!activity[it.row.key] || !!it.row.busy} home={agents?.home || ''} onOpen={onOpenAgent} />)}
                    </div>
                  )}
            </BoardSection>
          </div>
        </div>
      </div>
    </main>
  );
}

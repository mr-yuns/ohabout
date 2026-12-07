// 홈 대시보드(막대의 홈, 2026-12-03 사용자 결정): 둘째 칸 목록 대신 오른쪽 화면 전체에 섹션으로 보여요.
// 위에서 아래로 내 메모(memo 자리, 한 줄 전체) / 안 읽은 것 · 채널 · 다이렉트 메시지 · 에이전트(같은 너비·같은 높이 네 칸) /
// 서비스 봇(svc 자리, 내 확인 필요 → 진행 중·기다리는 중 · 다가오는 예정 · 최근 결과, 보일 것이 없으면 숨김). 줄 수 규칙은 lib/homeBoard.js. 머리 줄의 [… 목록]은 그 막대 단추와 같아요.
// 줄을 누르면 지금처럼 탭으로 열려요(App 이 그 종류의 목록으로 옮기며 책상을 다시 보여 줌, 열려 있던 탭은 그대로).
// 채팅·에이전트 책상은 그려 둔 채 숨겨요(.app.home-view, homeBoard.css). 작업 목록은 이 Mac 의 기록(window.room.soloList)을 읽고, 서버로는 보내지 않아요.
import React, { useEffect, useMemo, useState } from 'react';
import { Avatar, Icon, LoadingText, RoomTile } from '../ui.jsx';
import { shortWhen, aiLabelOf } from '../lib/format.js';
import { BOARD_MAX, BOARD_SHOWN, boardAgents, boardDate, boardStats, needsAgentConnect, boardRecent, boardUnread, roomNeedsLook, roomPreview, roomWhen } from '../lib/homeBoard.js';
import { WAIT_TIP, folderName, sessionName, waitingSessions } from '../lib/soloList.js';
import { agentIconOf, localAgentOf } from '../lib/agentCatalog.js';
import AgentIcon from './AgentIcon.jsx';
import '../homeBoard.css';

/** 섹션 머리: 제목 · (센 수) · 오른쪽 [목록 ›] */
export function BoardSection({ id, title, count = 0, tone = '', link = '', onLink = null, tools = null, children }) {
  return (
    <section className="board-sec" aria-labelledby={`board-${id}`} data-board={id}>
      <div className={`board-sec-h${tone ? ` ${tone}` : ''}`}>
        <h2 id={`board-${id}`}>{title}</h2>
        {count > 0 && <span className="board-n">{count > 99 ? '99+' : count}</span>}
        {tools}
        {link && onLink && <button type="button" className="board-link" onClick={onLink}>{link}<Icon.Right size={11} /></button>}
      </div>
      {children}
    </section>
  );
}

const agentName = (ai) => localAgentOf(ai)?.label || aiLabelOf(ai) || '에이전트';
const NEED_TEXT = { failed: '마지막 차례가 끝나지 못했어요', unread: '새 답이 왔어요' };

/** 이 Mac 의 작업 목록(에이전트 목록과 같은 기록): 처음·창에 돌아올 때·메인이 바뀌었다고 알릴 때(기억해 둔 것으로) 읽어요(주기적으로 읽지 않음). */
function useAgentRows() {
  const [data, setData] = useState(null);
  useEffect(() => {
    let alive = true;
    let soon = 0;
    const load = (cached = true) => window.room.soloList?.(false, cached).then((r) => { if (alive) setData(r || { rows: [] }); }, () => { if (alive) setData((d) => d || { rows: [] }); });
    load(false); // 처음은 기억해 둔 목록이 아직 없을 수 있어(앱을 막 켬) 에이전트 목록처럼 읽어요
    const onFocus = () => load(false);
    window.addEventListener('focus', onFocus);
    const off = window.room.onSoloList?.(() => { clearTimeout(soon); soon = setTimeout(() => load(true), 300); });
    return () => { alive = false; clearTimeout(soon); window.removeEventListener('focus', onFocus); off?.(); };
  }, []);
  return data;
}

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

function RoomLine({ room: r, online, onOpen }) {
  const unread = r.unread || 0;
  const it = { unread: roomNeedsLook(r) };
  const when = roomWhen(r);
  return (
    <button type="button" className={`board-row${it.unread ? ' unread' : ''}${r.muted ? ' muted' : ''}`} onClick={() => onOpen(r.id)} title={r.title}
      aria-label={[r.dm ? `${r.title} 님과의 다이렉트 메시지` : `채널 ${r.title}`, unread ? `안 읽은 메시지 ${unread}개` : '', r.openRequests ? `내 판정 ${r.openRequests}건` : '', roomPreview(r), shortWhen(when)].filter(Boolean).join(', ')}>
      {r.dm
        ? <span className="avatar-wrap board-face" aria-hidden="true"><Avatar id={r.dm.userId} name={r.dm.name} size="sm" />{online?.has(r.dm.userId) && <i className="presence" />}</span>
        : <span className="board-face" aria-hidden="true"><RoomTile id={r.id} title={r.title} size={28} /></span>}
      <span className="board-row-text" aria-hidden="true">
        <span className="board-row-top"><b>{r.title}</b>{r.muted && <Icon.BellOff size={12} />}<span className="board-when">{shortWhen(when)}</span></span>
        <span className="board-row-sub"><small>{roomPreview(r)}</small>
          {r.openRequests > 0 && <span className="board-judge">판정 {r.openRequests}</span>}
          {unread > 0 && <span className={`board-count${r.muted ? ' quiet' : ''}`}>{unread > 99 ? '99+' : unread}</span>}
        </span>
      </span>
    </button>
  );
}

function AgentLine({ it, why, busy, home, onOpen }) {
  const r = it.row;
  const name = sessionName(r);
  const folder = folderName(r.cwd, home).name;
  const note = it.need === 'wait' ? WAIT_TIP[why] || WAIT_TIP.approval : NEED_TEXT[it.need] || (busy ? '일하는 중' : '');
  const at = r.at ? new Date(r.at).toISOString() : '';
  return (
    <button type="button" className={`board-row agent${it.need ? ` need ${it.need}` : ''}`} onClick={() => onOpen(r)} title={name}
      aria-label={[name, agentName(r.ai), note, folder, shortWhen(at)].filter(Boolean).join(', ')}>
      <span className="board-face agent" aria-hidden="true"><AgentIcon icon={agentIconOf(r.ai)} label={agentName(r.ai)} size={16} /></span>
      <span className="board-row-text" aria-hidden="true">
        <span className="board-row-top"><b>{name}</b><span className="board-when">{shortWhen(at)}</span></span>
        <span className="board-row-sub">
          <small className={it.need ? `board-need ${it.need}` : ''} title={[agentName(r.ai), folder].filter(Boolean).join(' · ')}>{busy && !it.need && <i className="spin sm accent" />}<span>{note || [agentName(r.ai), folder].filter(Boolean).join(' · ')}</span></small>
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
 * activity·failed: 작업마다 일하는 중·실패 · terms: 입력을 기다리는 터미널 탭 항목 · memo·svc: 내 메모·서비스 봇 섹션(없으면 그리지 않음)
 */
export default function HomeBoard({ title = '', rooms = [], roomsLoad = 'ready', onRetryRooms, online = null, approvals = [], activity = {}, failed = {}, terms = [],
  memo = null, svc = null, asks = [], onOpenRoom, onOpenAgent, onOpenTerm, onNewAgent, onList, onNew, onNewDm, onConnectAgents, onStat }) {
  const agents = useAgentRows();
  const check = useAgentCheck();
  const unread = useMemo(() => boardUnread(rooms), [rooms]);
  const [allUnread, setAllUnread] = useState(false);
  const channels = useMemo(() => boardRecent(rooms, 'channel', BOARD_MAX), [rooms]);
  const dms = useMemo(() => boardRecent(rooms, 'dm', BOARD_MAX), [rooms]);
  const waiting = useMemo(() => waitingSessions(approvals), [approvals]);
  const agentItems = useMemo(() => boardAgents(agents?.rows || [], { waiting, failed, max: Math.max(0, BOARD_MAX - terms.length) }), [agents, waiting, failed, terms.length]);
  const channelCount = useMemo(() => boardRecent(rooms, 'channel', Infinity).length, [rooms]);
  const dmCount = useMemo(() => boardRecent(rooms, 'dm', Infinity).length, [rooms]);
  const loadingRooms = roomsLoad === 'loading' && !rooms.length;
  const failedRooms = roomsLoad === 'failed' && !rooms.length;
  const roomBody = (list, empty, extra = null) => {
    if (loadingRooms) return <div className="board-empty" role="status"><LoadingText /></div>;
    if (failedRooms) return <div className="board-empty" role="alert">목록을 불러오지 못했어요. <button type="button" className="link-btn" onClick={onRetryRooms}>다시 시도</button></div>;
    if (!list.length) return <div className="board-empty">{empty}{extra}</div>;
    return <div className="board-card board-list">{list.map((r) => <RoomLine key={r.id} room={r} online={online} onOpen={onOpenRoom} />)}</div>;
  };
  const agentNeed = terms.length + agentItems.filter((x) => x.need).length;
  const spaceAsks = useMemo(() => { const ids = new Set(rooms.map((r) => r.id)); return asks.filter((a) => !a.roomId || ids.has(a.roomId)); }, [asks, rooms]); // 지금 워크스페이스의 질문만
  const stats = useMemo(() => boardStats({ rows: agents?.rows || [], waiting, failed, activity, terms, asks: spaceAsks, unread }), [agents, waiting, failed, activity, terms, spaceAsks, unread]);
  const card = (key, label, n, sub, accent = false) => (
    <button type="button" className="board-stat" data-board-stat={key} onClick={() => onStat?.(key)}>
      <span className="board-stat-t">{label}</span><b className={`board-stat-n${accent && n ? ' acc' : ''}`}>{n}</b><small>{sub}</small>
    </button>
  );
  return (
    <main className="home-board" aria-label="홈">
      <div className="board-top drag" />
      <header className="board-hd">
        <h1>{boardDate()}</h1>
        <span className="board-hd-sub">{`답할 질문 ${stats.askN}개, 확인할 작업 ${stats.waitN}개`}</span>
      </header>
      <div className="board-scroll">
        <div className="board-grid">
          {onConnectAgents && needsAgentConnect(check) && (
            <div className="board-empty board-connect" role="status">
              <b>에이전트를 연결해 봇을 쓰세요</b><span>이 Mac에 로그인된 에이전트를 연결하면 새 채널에서 봇이 바로 답해요.</span>
              <button type="button" className="btn sm primary" onClick={onConnectAgents}>에이전트 연결</button>
            </div>
          )}
          <div className="board-stats">
            {card('wait', '답을 기다리는 작업', stats.waitN, stats.waitSub, true)}
            {card('ask', '나에게 온 질문', stats.askN, stats.askSub)}
            {card('unread', '안 읽은 메시지', stats.msgs, stats.unreadSub)}
            {card('done', '오늘 끝난 작업', stats.doneN, stats.doneSub)}
          </div>
          {memo}
          <div className="board-two">
            <BoardSection id="agent" title="에이전트" count={agentNeed} link="모두 보기" onLink={() => onList('agent')}>
              {!agents ? <div className="board-empty" role="status"><LoadingText /></div>
                : !agentItems.length && !terms.length ? <div className="board-empty">최근 작업이 없어요. <button type="button" className="link-btn" onClick={onNewAgent}>새 작업</button></div>
                  : (
                    <div className="board-card board-list">
                      {terms.slice(0, BOARD_MAX).map((t) => <TermLine key={t.key} item={t} onOpen={onOpenTerm} />)}
                      {agentItems.map((it) => <AgentLine key={it.row.key} it={it} why={waiting.get(it.row.key)} busy={!!activity[it.row.key] || !!it.row.busy} home={agents?.home || ''} onOpen={onOpenAgent} />)}
                    </div>
                  )}
            </BoardSection>
            {/* 안 읽은 것은 알림 목록이 아니라 안 읽은 방 목록이라, [모두 보기]는 이 카드 안에서 모두 펼쳐요(폰 홈의 안 읽은 것 화면과 같은 목록). 보이는 것보다 많을 때만. */}
            <BoardSection id="unread" title="안 읽은 것" count={unread.length} link={unread.length > BOARD_SHOWN ? (allUnread ? '접기' : '모두 보기') : ''} onLink={() => setAllUnread((v) => !v)}>
              {roomBody(allUnread ? unread : unread.slice(0, BOARD_SHOWN), '안 읽은 것이 없어요.')}
            </BoardSection>
          </div>
          <div className="board-two">
            <BoardSection id="channel" title="채널" count={channelCount} link="모두 보기" onLink={() => onList('channel')}>
              {roomBody(channels, '참여한 채널이 없어요.', <button type="button" className="link-btn" onClick={onNew}>새 채널</button>)}
            </BoardSection>
            <BoardSection id="dm" title="다이렉트 메시지" count={dmCount} link="모두 보기" onLink={() => onList('dm')}>
              {roomBody(dms, '다이렉트 메시지가 없어요.', <button type="button" className="link-btn" onClick={onNewDm}>새 다이렉트 메시지</button>)}
            </BoardSection>
          </div>
          {svc}
        </div>
      </div>
    </main>
  );
}

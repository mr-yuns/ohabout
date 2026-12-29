// 알림 화면(예전 활동 탭, 2026-12 부터 탭이 아니라 탭 머리줄의 알림 단추로 쌓는 화면): 내가 할 일만 모읍니다.
// 맨 위 내 Mac AI·서비스 봇의 승인 요청(누르면 승인 시트), 내 차례(판정·질문), 새 답글이 있는 스레드, 새 답변이 있는 에이전트 작업, 열쇠 확인 요청.
// 읽은 내 차례는 답할 때까지 줄이 남고 점과 굵기만 없어져요. 처리하거나 읽을 것만 모여요(Mac 알림 목록과 같은 규칙): 대상을 읽거나 처리하면 빠지고, 다른 기기에서 읽어도 서버의 읽음 기록이라 함께 빠져요.
import React, { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Empty, FailRow, Header, Icon, LoadFail, NavRow, Section, Skeleton, SlideGroup, haptic, useLongPress, usePull } from './parts.jsx';
import { ApprovalContext } from './Approvals.jsx';
import { KindIcon, NoticeSections, noticePlace } from './Notices.jsx';
import { loadUnreadThreads, threadsEvent, throttle } from '@app/lib/unreadThreads.js';
import { threadTitle } from '@app/lib/myThreads.js';
import { readAllAlerts, readAllNotice, readableCount, turnIsNew, turnSeenKeys } from '@app/lib/readAlerts.js';
import { shortWhen } from '@app/lib/format.js';
import { PlatformIcon } from '@app/components/AgentIcon.jsx';
import { settled } from '@app/lib/failure.js';
import { useT } from '@app/lib/i18n.jsx';
import { senderFrom } from '@core/botName.mjs';
import { plainPreview } from '@core/notificationPreview.mjs';
import { aiName, approvalQuestion, taskPlace, waitingTotal } from './aiState.js';
import { alertTurn, approvalRow, viewAskRow } from './navLists.js';
import { BigHead, BigTitle } from './tabParts.jsx';
import { Fence } from './Fence.jsx';
import './activity.css';

const ALL_ROOMS = { current: null }; // 그릴 때마다 새 값이 되지 않게 밖에 둬요
/**
 * 새 답글이 있는 내 스레드(Mac 알림 목록과 같은 방 서버 API, @app/lib/unreadThreads.js): 한 번 물어 원글까지 받아요(스레드마다 묻지 않음).
 * 읽음·새 답글·지움 사건이 오면(내가 볼 수 있는 방, roomsRef) 1.5초에 한 번까지 다시 받아요. 받지 못하면 지난 목록을 그대로 두고, 화면의 실패 줄이 다시 받아요(없다고 말하지 않아요).
 * → { items: null(아직 받지 못함) 또는 목록, failed: 받지 못한 오류 또는 null, load }. MobileApp 이 한 번 받아 알림 화면과 알림 단추의 수가 함께 써요.
 */
export function useUnreadThreads(room, active, roomsRef = ALL_ROOMS) {
  const [items, setItems] = useState(null);
  const [failed, setFailed] = useState(null);
  const reload = useRef(async () => {});
  useEffect(() => {
    if (!active) { setItems(null); setFailed(null); return undefined; }
    let alive = true;
    const load = () => loadUnreadThreads((method, path) => room.api(method, path))
      .then((list) => { if (alive) { setItems(list); setFailed(null); } }, (e) => {
        if (!alive) return;
        if (e?.status === 404 || settled(e)) setItems((x) => x || []); // 이 기능이 없는 옛 서버: 없는 것과 같아요
        else setFailed(e || true);
      });
    reload.current = load;
    void load();
    const again = throttle(load, 1500);
    const canSee = (id) => !roomsRef.current || roomsRef.current.some((r) => r.id === id);
    const onEvent = (m) => { if (threadsEvent(m, canSee)) again.run(); };
    room.on('event', onEvent);
    room.on?.('foreground', again.run);
    return () => { alive = false; again.cancel(); room.off('event', onEvent); room.off?.('foreground', again.run); };
  }, [room, active, roomsRef]);
  return { items, failed, load: useCallback(() => reload.current(), []) };
}

/** 줄의 때(ms): 글자 시각·숫자 모두 받아요. 모르면 0(맨 뒤로) */
const timeOf = (v) => (typeof v === 'number' ? v : Date.parse(v || '') || 0);

export default function Activity({ c, active = true, onBack = null }) {
  const { t } = useT();
  const approvals = useContext(ApprovalContext);
  const { bind, indicator } = usePull(c.pullAll);
  const turn = c.turn;
  const { decisions, questions } = turn.list;
  const turnLoading = turn.status === 'loading';
  const turnError = turn.status === 'error';
  const admin = !!(c.user.orgAdmin || c.user.isAdmin);
  // 잠깐 다시 붙는 동안(앱 전환 등)에는 빈 화면 안내를 숨겼다 보였다 하지 않습니다. 오래 끊겼을 때만 숨깁니다.
  const disconnected = !!c.conn?.notice;
  // 알림 단추의 수와 같은 자료(MobileApp 이 받음)
  const threads = c.alertThreads;
  const threadsFailed = c.threadsFailed || null;
  const failed = turnError || !!threadsFailed; // 못 받은 것이 둘이어도 알리는 줄은 하나, 다시 받기도 함께
  const readAgain = () => Promise.all([turnError ? c.loadTurn() : null, threadsFailed ? c.loadThreads() : null]);
  const agents = c.alertAgents || [];
  const openTask = (r) => c.go(...taskPlace(r));
  // 내 차례도 읽음이 있어요(Mac 알림 판과 같음): 읽은 줄은 점과 굵기만 없어지고 답할 때까지 남아요. 줄을 눌러 열어도 읽음이에요.
  const askSeen = c.askSeen || [];
  const isNew = (row) => turnIsNew(row, askSeen);
  const see = (...rows) => c.seeAsk?.(rows.flatMap(turnSeenKeys));
  // 거르기(Mac 알림 판의 [모두]·[안 읽은 것만]): 안 읽은 것만이면 새 점이 있는 줄만 남겨요(AlertsList unreadOnly 와 같은 규칙).
  const [unreadOnly, setUnreadOnly] = useState(false);
  const pick = (list, rowOf = (x) => x) => (unreadOnly ? list.filter((x) => isNew(rowOf(x))) : list);
  const approvalRows = pick(approvals.list, approvalRow);
  const turnDecisions = pick(decisions);
  const turnQuestions = pick(questions);
  const keyAsks = pick(c.asks || [], viewAskRow);
  const hasWork = approvalRows.length || turnDecisions.length || turnQuestions.length || keyAsks.length || threads?.length || agents.length;
  // 한 목록(B9): 판정·질문·새 답글 스레드·에이전트 새 답변을 시간 순(최근 것 먼저)으로
  const feed = [
    ...turnDecisions.map((d) => ({ key: `decision:${d.messageId}`, at: timeOf(d.createdAt ?? d.updatedAt), node: <WorkItem kind="decision" item={d} fresh={isNew(d)} onSee={() => see(d)} rooms={c.rooms} onOpen={c.openRoom} /> })),
    ...turnQuestions.map((q) => ({ key: `question:${q.messageId}`, at: timeOf(q.createdAt ?? q.updatedAt), node: <WorkItem kind="question" item={q} fresh={isNew(q)} onSee={() => see(q)} rooms={c.rooms} onOpen={c.openRoom} /> })),
    ...(threads || []).map((th) => ({ key: `thread:${th.roomId}:${th.threadId}`, at: timeOf(th.lastAt), node: <Fence where="thread-row" id={th.threadId}>{() => (
      <button type="button" className="note-row tap fresh" onClick={() => { haptic('tap'); c.openRoom(th.roomId, { focusId: th.threadId, threadId: th.threadId }); }}>
        <KindIcon icon="Reply" tone="accent" />
        <span className="note-text">
          <span className="note-title">{threadTitle(th, t)}</span>
          <span className="note-sub">{[noticePlace({ roomId: th.roomId, roomTitle: c.rooms.find((r) => r.id === th.roomId)?.title || '' }, c.rooms), t('chat.threads.newReplies', { n: th.unread > 99 ? '99+' : th.unread })].filter(Boolean).join(' · ')}</span>
        </span>
        <span className="note-when"><NewDot />{th.lastAt ? shortWhen(th.lastAt) : ''}</span>
      </button>
    )}</Fence> })),
    ...agents.map((r) => ({ key: `agent:${r.key}`, at: timeOf(r.at), node: (
      <button type="button" className="note-row tap fresh" onClick={() => { haptic('tap'); openTask(r); }}>
        <KindIcon icon="Bot" tone="accent" face={r.ai ? <PlatformIcon id={r.ai} label={aiName(r.ai)} size={18} /> : null} />
        <span className="note-text">
          <span className="note-title">{r.name || t('solo.unnamedTask')}</span>
          <span className="note-sub">{`${aiName(r.ai)} · ${t('solo.status.unread')}`}</span>
        </span>
        <span className="note-when"><NewDot />{r.at ? shortWhen(new Date(r.at).toISOString()) : ''}</span>
      </button>
    ) })),
  ].sort((a, b) => b.at - a.at);
  // 모두 읽음(소유자 결정 PR-04, Mac 알림 판과 같은 lib/readAlerts.js): 새 답글 스레드(방 서버 읽음)와 에이전트 새 답변(Mac 의 읽음 기록)은 목록에서 빠지고,
  // 승인·판정·질문은 답해야 빠지는 일이라 줄은 두고 점과 알림 단추의 수에서만 빼요(이 폰의 기록, 2026-12-28 소유자).
  const [readingAll, setReadingAll] = useState(false);
  const toRead = { turn: alertTurn({ approvals: approvals.list, decisions, questions, asks: c.asks }), askSeen,
    threads: { items: threads || [] }, agents: agents.map((r) => ({ ...r, unreadReply: r.unreadReply || (r.unread ? 1 : 0) })) };
  const readable = readableCount(toRead);
  const readAll = async () => {
    if (readingAll) return;
    setReadingAll(true);
    try {
      const result = await readAllAlerts({
        ...toRead, readAsk: (keys) => c.seeAsk?.(keys),
        readThread: (th) => c.room.api('POST', `/api/rooms/${th.roomId}/threads/${th.threadId}/read`, { lastId: th.lastId }),
        readAgent: (r) => c.room.remote?.solo?.read(r.key).then((v) => v?.read !== false, () => false) ?? false,
      });
      const notice = readAllNotice(result);
      if (notice) c.toast(notice.text, notice.tone === 'error' ? 'bad' : notice.tone);
      c.refreshAll?.();
      if (result.done) await c.loadThreads?.(); // 읽은 줄이 빠진 뒤에 단추를 풀어요(에이전트 줄은 Mac 이 알리는 대로 빠짐)
    } finally { setReadingAll(false); }
  };
  const right = <ReadAllButton disabled={!readable || readingAll} onRead={readAll} toast={c.toast} />;
  return (
    <div className={onBack ? 'screen' : 'screen tab-screen'}>
      {/* 밀어 넣은 화면(머리줄 알림 단추로 열림)은 다른 하위 화면처럼 가운데 제목 머리줄이에요. 탭으로 열 때만 큰 제목. */}
      {onBack ? <Header title={t('nav.lists.alerts')} onBack={onBack} right={right} />
        : <BigHead title={t('nav.lists.alerts')} right={right} />}
      <div className="scroll grouped activity-feed" {...bind}>
        {indicator}
        {onBack ? null : <BigTitle title={t('nav.lists.alerts')} />}
        {/* 고를 것이 둘뿐이라 시트 대신 칩 둘(채널 탭의 칩과 같은 모양, DP-41). 거를 것이 없으면 두지 않아요 */}
        {hasWork || unreadOnly ? <SlideGroup className="chat-chips activity-chips" role="group" aria-label={t('alerts.bell.filter')}>
          {[[false, t('alerts.bell.all')], [true, t('alerts.bell.unreadOnly')]].map(([only, label]) => <button key={label} type="button" className={`chat-chip${unreadOnly === only ? ' on' : ''}`} aria-pressed={unreadOnly === only} onClick={() => { haptic('select'); setUnreadOnly(only); }}><span className="chat-chip-name">{label}</span></button>)}
        </SlideGroup> : null}
        {/* 내 차례(판정·질문)나 새 답글을 못 받음: 다른 줄이 보이면 조용히 다시 읽고, 그래도 안 되면 그 위 한 줄, 아무것도 없으면 가운데 */}
        {failed ? (hasWork || admin ? <FailRow above later={!turnError || !!turn.known} onRetry={readAgain} /> : <LoadFail className="whole" onRetry={readAgain} />) : null}
        {/* 승인 요청은 한 줄 요약(B9): 누르면 승인 요청 목록(하나뿐이면 그 승인 시트). 카드 여러 장을 여기 또 늘어놓지 않아요 */}
        {approvalRows.length ? <Section>
          <button type="button" className={`note-row tap activity-approvals${approvalRows.some((a) => isNew(approvalRow(a))) ? ' fresh' : ''}`} onClick={() => { haptic('tap'); see(...approvalRows.map(approvalRow)); if (approvalRows.length === 1) approvals.open(approvalRows[0].id); else c.go('approvals'); }}>
            <KindIcon icon="Shield" tone="warn" />
            <span className="note-text">
              <span className="note-title">{t('mobile.approvals.waitTasks', { n: waitingTotal(approvalRows) })}</span>
              <span className="note-sub">{approvalRows[0].ai ? <PlatformIcon id={approvalRows[0].ai} label={aiName(approvalRows[0].ai)} size={12} /> : null}{approvalQuestion(approvalRows[0])}</span>
            </span>
            {approvalRows.some((a) => isNew(approvalRow(a))) ? <NewDot /> : null}
            <Icon.Right size={14} className="note-go" />
          </button>
        </Section> : null}
        {turnLoading && !decisions.length && !questions.length ? <Skeleton kind="rows" rows={2} label={t('mobile.activity.loadingTurn')} /> : null}
        {/* 나머지는 종류별 묶음 없이 최근 것부터 한 목록(B9) */}
        {feed.length ? <Section className="activity-recent">{feed.map((x) => <React.Fragment key={x.key}>{x.node}</React.Fragment>)}</Section> : null}
        <NoticeSections room={c.room} rooms={c.rooms} asks={keyAsks} toast={c.toast} />
        {/* 빈 화면은 다른 탭과 같은 한 모양(원 아이콘 · 제목 · 설명, parts.jsx 의 Empty). 예전에는 테두리 상자 안 초록 ✓ 라 모양이 달랐음 */}
        {/* 관리 묶음이 함께 있으면 큰 빈 화면 대신 그 자리 한 줄만(빈 화면이 묶음을 밀어내지 않게) */}
        {!hasWork && !failed && !turnLoading && !disconnected ? <div aria-live="polite">{unreadOnly && (approvals.list.length || decisions.length || questions.length || c.asks?.length || admin) ? <p className="sec-empty activity-none">{t('nav.sort.noUnread')}</p> : admin ? <p className="sec-empty activity-none">{t('alerts.list.emptyTitle')}</p> : <Empty icon="CheckAll" title={t('alerts.list.emptyTitle')} />}</div> : null}
        {admin ? <Section title={t('mobile.activity.manage')} className="activity-manage"><NavRow icon="People" tone="mono" title={t('settings.nav.users')} sub={t('mobile.activity.usersSub')} onClick={() => c.go('settings.users')} /></Section> : null}
      </div>
    </div>
  );
}

// 머리줄의 ✓✓(모두 읽음으로 표시, U-107): 글 없는 아이콘이라 길게 누르면 이름을 알려 줘요(화면 읽기는 같은 이름).
function ReadAllButton({ disabled, onRead, toast }) {
  const { t } = useT();
  const label = t('nav.sort.readAll');
  const press = useLongPress(() => toast?.(label, 'info'), { onTap: () => { if (!disabled) { haptic('tap'); onRead(); } } });
  return (
    <button type="button" className="icon-btn" aria-label={label} title={label} aria-disabled={disabled || undefined} {...press}>
      <Icon.CheckAll size={22} />
    </button>
  );
}

/** 안 읽은 줄의 점(Mac 알림 목록의 점과 같은 뜻) */
function NewDot() {
  const { t } = useT();
  return <i className="note-dot" role="img" aria-label={t('alerts.list.newDot')} />;
}

function WorkItem({ kind, item, fresh = false, onSee, rooms = [], onOpen }) {
  const { t } = useT();
  const question = kind === 'question';
  const at = timeOf(item.createdAt ?? item.updatedAt);
  const title = item.locked ? t('misc.locked.shortWaiting') : plainPreview(item.title).trim() || (question ? t('mobile.home.question') : t('mobile.activity.decisionRequest'));
  const dm = rooms.some((r) => r.id === item.roomId && r.dm); // 다이렉트 메시지는 # 없이 상대 이름
  const sender = [item.roomTitle && (dm ? item.roomTitle : `# ${item.roomTitle}`), senderFrom(item, t) || item.authorName].filter(Boolean).join(' · ');
  const open = (answer = false) => { onSee?.(); onOpen(item.roomId, { focusId: item.messageId, ...(answer ? { threadId: item.messageId, answering: true } : {}) }); };
  // 앞 아이콘(판정 요청 깃발·질문 ?)은 같은 카드의 다른 줄(스레드·에이전트)과 같은 자리라 글이 한 왼쪽 끝에 서요
  return <article className={`activity-work${fresh ? ' fresh' : ''}`}>
    <KindIcon icon={question ? 'Question' : 'Flag'} tone={question ? 'accent' : 'warn'} />
    <button type="button" className="activity-work-open" onClick={() => { haptic('tap'); open(); }}>
      <span className="work-line"><strong>{title}</strong>{at || fresh ? <span className="note-when">{fresh ? <NewDot /> : null}{at ? shortWhen(new Date(at).toISOString()) : ''}</span> : null}</span>
      <small><span className={`work-kind ${question ? 'accent' : 'warn'}`}>{question ? t('mobile.home.question') : t('chat.msg.dkRequest')}</span>{sender ? ` · ${sender}` : ''}</small>
    </button>
    {/* 받은 질문 화면(Notices.jsx TurnRow)과 같은 단추: 질문은 [답하기], 판정은 [판정하기] */}
    <button type="button" className="btn sm activity-answer" onClick={() => { haptic('tap'); open(question && !item.needsDecision); }}>{t(question && !item.needsDecision ? 'chat.msg.qs.reply' : 'mobile.notices.openDecide')}</button>
  </article>;
}

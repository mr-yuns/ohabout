// 알림 화면(예전 활동 탭, 2026-12 부터 탭이 아니라 탭 머리줄의 알림 단추로 쌓는 화면): 내가 할 일만 모읍니다.
// 맨 위 내 Mac AI·서비스 봇의 승인 요청(누르면 승인 시트), 내 차례(판정·질문), 새 답글이 있는 스레드, 새 답변이 있는 에이전트 작업, 열쇠 확인 요청.
// 처리하거나 읽을 것만 모여요(Mac 알림 목록과 같은 규칙): 대상을 읽거나 처리하면 빠지고, 다른 기기에서 읽어도 서버의 읽음 기록이라 함께 빠져요.
import React, { useContext, useEffect, useState } from 'react';
import { Empty, Icon, IconButton, NavRow, Section, Skeleton, haptic, usePull } from './parts.jsx';
import { ApprovalContext } from './Approvals.jsx';
import { KindIcon, NoticeSections, TurnEntry, noticePlace } from './Notices.jsx';
import { loadUnreadThreads, threadPreview, threadsEvent, throttle } from '@app/lib/unreadThreads.js';
import { readAllAlerts, readAllNotice, readableCount } from '@app/lib/readAlerts.js';
import { shortWhen } from '@app/lib/format.js';
import { useT } from '@app/lib/i18n.jsx';
import { aiName, approvalQuestion, approvalWhere } from './aiState.js';
import { askSheetTitle } from './serviceBots.js';
import { BigHead, BigTitle } from './tabParts.jsx';
import './activity.css';

/**
 * 새 답글이 있는 내 스레드(Mac 알림 목록과 같은 방 서버 API, @app/lib/unreadThreads.js): 한 번 물어 원글까지 받아요(스레드마다 묻지 않음).
 * 읽음·새 답글·지움 사건이 오면(내가 볼 수 있는 방, roomsRef) 1.5초에 한 번까지 다시 받아요. 받지 못하면 지난 목록을 그대로 두고 다음 사건에 다시 받아요.
 * → null(처음 읽는 중) 또는 목록. MobileApp 이 한 번 받아 알림 화면과 알림 단추의 수가 함께 써요.
 */
export function useUnreadThreads(room, active, roomsRef = { current: null }) {
  const [items, setItems] = useState(null);
  useEffect(() => {
    if (!active) { setItems(null); return undefined; }
    let alive = true;
    const load = () => loadUnreadThreads((method, path) => room.api(method, path))
      .then((list) => { if (alive) setItems(list); }, () => { if (alive) setItems((x) => x || []); });
    load();
    const again = throttle(load, 1500);
    const canSee = (id) => !roomsRef.current || roomsRef.current.some((r) => r.id === id);
    const onEvent = (m) => { if (threadsEvent(m, canSee)) again.run(); };
    room.on('event', onEvent);
    room.on?.('foreground', again.run);
    return () => { alive = false; again.cancel(); room.off('event', onEvent); room.off?.('foreground', again.run); };
  }, [room, active, roomsRef]);
  return items;
}

export default function Activity({ c, active = true, onBack = null }) {
  const { t } = useT();
  const approvals = useContext(ApprovalContext);
  const { bind, indicator } = usePull(c.refreshAll);
  const turn = c.turn;
  const { decisions, questions } = turn.list;
  const turnLoading = turn.status === 'loading';
  const turnError = turn.status === 'error';
  const admin = !!(c.user.orgAdmin || c.user.isAdmin);
  // 잠깐 다시 붙는 동안(앱 전환 등)에는 빈 화면 안내를 숨겼다 보였다 하지 않습니다. 오래 끊겼을 때만 숨깁니다.
  const disconnected = !!c.conn?.notice;
  // 알림 단추의 수와 같은 자료(MobileApp 이 받음)
  const threads = c.alertThreads;
  const agents = c.alertAgents || [];
  const openTask = (r) => c.go('homeAi.chat', { key: r.key, ai: r.ai, name: r.name, cwd: r.cwd });
  const hasWork = approvals.list.length || decisions.length || questions.length || c.asks.length || threads?.length || agents.length;
  // 모두 읽음(소유자 결정 PR-04, Mac 알림 판과 같은 lib/readAlerts.js): 새 답글 스레드(방 서버 읽음)와 에이전트 새 답변(Mac 의 읽음 기록)만.
  // 승인·판정·질문은 읽음이 아니라 답해야 빠지는 일이라 그대로 둬요.
  const [readingAll, setReadingAll] = useState(false);
  const readable = readableCount({ threads: { items: threads || [] }, agents: agents.map((r) => ({ ...r, unreadReply: r.unreadReply || (r.unread ? 1 : 0) })) });
  const readAll = async () => {
    if (readingAll) return;
    setReadingAll(true);
    try {
      const result = await readAllAlerts({
        threads: { items: threads || [] }, agents: agents.map((r) => ({ ...r, unreadReply: r.unreadReply || (r.unread ? 1 : 0) })),
        readThread: (th) => c.room.api('POST', `/api/rooms/${th.roomId}/threads/${th.threadId}/read`, { lastId: th.lastId }),
        readAgent: (r) => c.room.remote?.solo?.read(r.key).then((v) => v?.read !== false, () => false) ?? false,
      });
      const notice = readAllNotice(result);
      if (notice) c.toast(notice.text, notice.tone === 'error' ? 'bad' : notice.tone);
      c.refreshAll?.();
    } finally { setReadingAll(false); }
  };
  return (
    <div className="screen tab-screen">
      <BigHead title={t('nav.lists.alerts')} lead={onBack ? <IconButton icon="Left" label={t('mobile.parts.back')} onClick={onBack} className="bar-back" size={24} /> : null}
        right={<IconButton icon="CheckAll" label={t('nav.sort.readAll')} disabled={!readable || readingAll} onClick={readAll} />} />
      <div className="scroll grouped activity-feed" {...bind}>
        {indicator}
        <BigTitle title={t('nav.lists.alerts')} />
        {approvals.list.length ? <Section title={t('mobile.activity.approvalsTitle', { n: approvals.list.length })} footer={t('mobile.activity.approvalsFooter')}>
          {approvals.list.map((a) => (
            <button key={a.id} type="button" className="note-row tap" onClick={() => { haptic('tap'); approvals.open(a.id); }}>
              <KindIcon icon={a.svcBot ? 'Bot' : 'Shield'} tone="warn" />
              <span className="note-text">
                <span className="note-title">{a.svcBot ? askSheetTitle(a) : approvalQuestion(a)}</span>
                {/* 서비스 봇 요청은 봇 이름이 보이게(작업 공간 승인과 섞여 보이지 않게, 점검 PX-022) */}
                <span className="note-sub">{[a.svcBot ? a.svcBot.botName || t('bots.serviceBot') : aiName(a.ai), approvalWhere(a, c.rooms)].filter(Boolean).join(' · ')}</span>
              </span>
              <Icon.Right size={14} className="note-go" />
            </button>
          ))}
        </Section> : null}
        {turnLoading && !decisions.length && !questions.length ? <Skeleton kind="rows" rows={2} label={t('mobile.activity.loadingTurn')} /> : null}
        {turnError ? <section className="activity-state error" role="alert"><Icon.Info size={16} /> {t('mobile.activity.turnFailed')} <button type="button" className="link-btn" onClick={c.refreshAll}>{t('common.retry')}</button></section> : null}
        {decisions.length || questions.length ? <Section title={t('chat.turn.title')}>
          {decisions.length ? <div className="activity-work-list">
            {decisions.map((d) => <WorkItem key={`decision:${d.messageId}`} kind="decision" item={d} rooms={c.rooms} onOpen={c.openRoom} />)}
          </div> : null}
          {questions.length ? <div className="activity-work-list">
            {questions.map((q) => <WorkItem key={`question:${q.messageId}`} kind="question" item={q} rooms={c.rooms} onOpen={c.openRoom} />)}
          </div> : null}
        </Section> : null}
        {threads?.length ? <Section title={t('mobile.activity.threads', { n: threads.length })}>
          {threads.map((th) => (
            <button key={`${th.roomId}:${th.threadId}`} type="button" className="note-row tap" onClick={() => { haptic('tap'); c.openRoom(th.roomId, { focusId: th.threadId, threadId: th.threadId }); }}>
              <KindIcon icon="Reply" tone="accent" />
              <span className="note-text">
                <span className="note-title">{threadPreview(th, t) || t('chat.turn.noContent')}</span>
                <span className="note-sub">{[noticePlace({ roomId: th.roomId, roomTitle: c.rooms.find((r) => r.id === th.roomId)?.title || '' }, c.rooms), t('chat.threads.newReplies', { n: th.unread > 99 ? '99+' : th.unread })].filter(Boolean).join(' · ')}</span>
              </span>
              <span className="note-when">{th.lastAt ? shortWhen(th.lastAt) : ''}</span>
            </button>
          ))}
        </Section> : null}
        {agents.length ? <Section title={t('mobile.activity.agents', { n: agents.length })}>
          {agents.map((r) => (
            <button key={r.key} type="button" className="note-row tap" onClick={() => { haptic('tap'); openTask(r); }}>
              <KindIcon icon="Bot" tone="accent" />
              <span className="note-text">
                <span className="note-title">{r.name || t('solo.unnamedTask')}</span>
                <span className="note-sub">{`${aiName(r.ai)} · ${t('solo.status.unread')}`}</span>
              </span>
              <span className="note-when">{r.at ? shortWhen(new Date(r.at).toISOString()) : ''}</span>
            </button>
          ))}
        </Section> : null}
        <NoticeSections room={c.room} rooms={c.rooms} asks={c.asks} toast={c.toast} />
        {/* 빈 화면은 다른 탭과 같은 한 모양(원 아이콘 · 제목 · 설명, parts.jsx 의 Empty). 예전에는 테두리 상자 안 초록 ✓ 라 모양이 달랐음 */}
        {/* 관리 묶음이 함께 있으면 큰 빈 화면 대신 그 자리 한 줄만(빈 화면이 묶음을 밀어내지 않게) */}
        {!hasWork && !turnLoading && !turnError && !disconnected ? <div aria-live="polite">{admin ? <p className="sec-empty activity-none">{t('alerts.list.emptyTitle')}</p> : <Empty icon="CheckAll" title={t('alerts.list.emptyTitle')}>{t('mobile.activity.emptyHint')}</Empty>}</div> : null}
        {admin ? <Section title={t('mobile.activity.manage')} className="activity-manage"><NavRow icon="Building" tone="t2" title={t('mobile.activity.org')} sub={t('mobile.activity.orgSub')} onClick={() => c.go('org')} /></Section> : null}
        <TurnEntry decisions={decisions.length} questions={questions.length} onOpen={(kind) => c.go(kind === 'question' ? 'questions' : 'decisions')} />
      </div>
    </div>
  );
}

function WorkItem({ kind, item, rooms = [], onOpen }) {
  const { t } = useT();
  const question = kind === 'question';
  const Glyph = question ? Icon.Question : Icon.CheckAll;
  const title = item.locked ? t('misc.locked.shortWaiting') : item.title || (question ? t('mobile.home.question') : t('mobile.activity.decisionRequest'));
  const dm = rooms.some((r) => r.id === item.roomId && r.dm); // 다이렉트 메시지는 # 없이 상대 이름
  const sender = [item.roomTitle && (dm ? item.roomTitle : `# ${item.roomTitle}`), item.from || item.authorName].filter(Boolean).join(' · ');
  const open = (answer = false) => onOpen(item.roomId, { focusId: item.messageId, ...(answer ? { threadId: item.messageId, answering: true } : {}) });
  return <article className="activity-work">
    <button type="button" className="activity-work-open" onClick={() => { haptic('tap'); open(); }}>
      <span className={`kind-chip ${question ? 'accent' : 'warn'}`}><Glyph size={13} sw={1.9} />{question ? t('mobile.home.question') : t('chat.msg.decision')}</span>
      <strong>{title}</strong>
      <small>{sender}</small>
      {!question ? <Icon.Right size={15} className="work-chevron" /> : null}
    </button>
    {question ? <button type="button" className="btn primary small activity-answer" onClick={() => { haptic('tap'); open(true); }}><Icon.Reply size={15} /> {t('mobile.message.answerDirect')}</button> : null}
  </article>;
}

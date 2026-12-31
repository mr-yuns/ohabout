import React from 'react';
import { FailRow, Icon, IconButton, LoadFail, LoadingText } from '../ui.jsx';
import { num, agentLabel, shortWhen } from '../lib/format.js';
import { PlatformIcon } from './AgentIcon.jsx';
import { agentSubject, sessionName } from '../lib/soloList.js';
import { newestFirst, turnKey } from '../lib/myTurn.js';
import { turnRowParts } from '../dialogs/MyTurnDialog.jsx';
import { askRow } from '../lib/serviceBots.js';
import { extAskTitle } from '../lib/svcText.js';
import { useT } from '../lib/i18n.jsx';
import { threadTitle } from '../lib/myThreads.js';
import { askKey, extAskKey, turnIsNew, turnSeenKeys } from '../lib/readAlerts.js';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import PullRefresh from './PullRefresh.jsx';

// 알림 목록의 한 줄: 아이콘 타일 · 굵은 제목 · 작은 둘째 줄(어디 · 언제), 새것이면 오른쪽 점(시안 nav.noti.b).
// face: 아이콘 대신 그릴 것(에이전트 작업 줄은 그 플랫폼의 아이콘, 플랫폼은 어디서나 아이콘과 함께).
function AlertRow({ icon, face = null, tone = '', title, sub, fresh = false, disabled = false, onOpen, extra = null }) {
  const { t } = useT();
  const Glyph = Icon[icon] || Icon.Bell;
  return (
    <div className="room-row-wrap alert-row-wrap">
      <button type="button" className={`alert-row${fresh ? ' fresh' : ''}`} disabled={disabled} onClick={onOpen} title={title}>
        <span className={`alert-icon${tone ? ` ${tone}` : ''}`} aria-hidden="true">{face || <Glyph size={14} />}</span>
        <span className="alert-text"><b>{title}</b>{sub && <small>{sub}</small>}</span>
        {fresh && <i className="alert-dot" aria-label={t('alerts.list.newDot')} />}
      </button>
      {extra}
    </div>
  );
}

/**
 * 알림 목록(막대의 알림, 시안 nav.noti.b): 처리하거나 읽을 것만(북마크 입구는 채널 목록 머리·⌘K, U-016)(대상을 읽거나 처리하면 빠짐).
 * 내 차례(서비스 봇 확인 필요·외부 요청·내가 할 판정·질문 등) · 새 답글이 있는 스레드 · 새 답변이 있는 에이전트 작업.
 * turn: lib/myTurn.js turnLists 결과({ mine }), turnLoading·turnError: 내 차례를 처음 읽는 중·실패. onTurn: 줄을 누름(예전 내 차례 창과 같은 동작).
 * threads·agents: 막대 알림 단추의 수와 같은 자료(lib/useAlertSources.js, App 이 받음). onAgent: 에이전트 줄을 누름(그 작업을 열어 새 답변으로).
 */
// svcAsks: 이 Mac 의 서비스 봇 실행기가 기다리는 "내 확인 필요"(설계안 7.7). 내 차례 묶음 맨 위에 두고, 누르면 그 봇의 홈 탭(onSvcAsk).
// askSeen: 이미 읽은 내 차례 줄(서비스 봇 확인·외부 요청 포함)의 키(lib/readAlerts.js). 읽은 줄은 점과 굵기만 없어지고 답할 때까지 남아요. onSeeAsk(키들): 줄을 눌러 읽음.
// svcExtAsks: 목록 밖 외부 요청·고리 한도 멈춤(PR 8, 목업 27). 여기서는 한 줄 요약만, 누르면 그 봇의 홈 탭(onSvcExt)에서 [무시]·[이번만 승인]을 해요(U-015, r3: 결정은 알림 패널·봇 홈 탭 두 곳).
export default function AlertsList({ turn, turnLoading = false, turnError = '', onTurnRetry, onTurn, threads = { items: null, error: '', retry() {}, hide() {} }, agents = [], onAgent, svcAsks = [], svcExtAsks = [], askSeen = [], onSeeAsk, onSvcExt, svcRoomTitle = () => '', onSvcAsk, onThread, unreadOnly = false, onRefresh = null, offline = false }) {
  const { t } = useT();
  // 맨 위에서 더 당기면(트랙패드·휠·F5·⌘R) 내 차례·스레드·에이전트 새 답변·서비스 봇 확인을 다시 읽어요(U-013). 종 판과 알림 목록이 같은 것.
  const pull = usePullRefresh(onRefresh, { disabled: !onRefresh });
  // unreadOnly: 안 읽은 것만 보기(알림 판의 거르기). 내 차례도 읽은 줄은 빠지고 새 점이 있는 줄만 남아요.
  const turnRows = (turn?.mine || []).map((item) => ({ item, fresh: turnIsNew(item, askSeen) })).filter((x) => !unreadOnly || x.fresh);
  const shown = (key) => !unreadOnly || !askSeen.includes(key);
  const svcRows = newestFirst(svcAsks).filter((a) => shown(askKey(a))).map((a) => ({ a, row: askRow(a, a.roomId ? svcRoomTitle(a.roomId) : '') }));
  const extRows = newestFirst(svcExtAsks).filter((a) => a.state === 'pending' && shown(extAskKey(a)));
  // 스레드는 새 답글이 있는 것만(방 서버가 그런 것만 줌, 읽으면 빠짐, 다른 기기에서 읽은 것도 같은 서버 기록이라 함께 빠짐)
  const threadRows = threads.items || [];
  const loading = turnLoading || threads.items === null;
  const nothing = !loading && !turnRows.length && !svcRows.length && !extRows.length && !threadRows.length && !agents.length;
  // 읽기 실패: 내 차례와 스레드 가운데 어느 쪽이 실패해도 한 줄 하나이고, 누르면 실패한 것을 함께 다시 읽어요. 보이던 줄은 그대로 둬요.
  const turnFailed = !!turnError;
  const failed = turnFailed || !!threads.error;
  const retry = () => Promise.all([turnFailed && onTurnRetry?.(), threads.error && threads.retry()]);
  const empty = nothing && !failed;
  return (
    <>
      {onRefresh && <PullRefresh pull={pull} />}
      {loading && <div className="side-empty side-first" role="status"><LoadingText /></div>}
      {empty && (
        <div className="side-empty side-first alert-empty">
          <Icon.CheckAll size={18} />
          {/* 안 읽은 것만으로 걸러 비었을 때는 처리할 일이 남아 있을 수 있어 그렇게 말하지 않아요 */}
          <b>{unreadOnly ? t('nav.sort.noUnread') : t('alerts.list.emptyTitle')}</b>
        </div>
      )}
      {!nothing && !loading && (
        <>
          {turnRows.length + svcRows.length + extRows.length > 0 && <div className="side-label">{t('chat.turn.title')}</div>}
          {[
            ...svcRows.map(({ a, row }) => <AlertRow key={row.key} icon="ServiceBot" tone="warn" title={row.title} sub={row.sub} fresh={!askSeen.includes(askKey(a))} onOpen={() => { onSeeAsk?.(askKey(a)); onSvcAsk?.(a); }} />),
            ...extRows.map((a) => <AlertRow key={`ext-${a.id}`} icon="ServiceBot" tone="warn" title={extAskTitle(a)} sub={[t('home.svc.outsideList'), shortWhen(a.createdAt)].filter(Boolean).join(' · ')} fresh={!askSeen.includes(extAskKey(a))} onOpen={() => { onSeeAsk?.(extAskKey(a)); onSvcExt?.(a); }} />),
            ...turnRows.map(({ item, fresh }) => {
              const p = turnRowParts(item);
              return <AlertRow key={turnKey(item)} icon={p.icon} tone={p.tone} title={p.title} sub={[p.kind, p.where].filter(Boolean).join(' · ')} fresh={fresh} onOpen={() => { onSeeAsk?.(turnSeenKeys(item)); onTurn(item); }} />;
            }),
          ].sort((a, b) => b.props.fresh - a.props.fresh) /* 안 읽은 줄 먼저(그 안의 차례는 그대로): 새로 온 것이 읽고 남겨 둔 줄 아래에 묻히지 않게 */}
          {threadRows.length > 0 && <div className="side-label">{t('nav.quick.threads')}<span className="side-label-n">{num(threadRows.length)}</span></div>}
          {threadRows.map((item) => (
            <AlertRow key={`${item.roomId}:${item.threadId}`} icon="Reply" fresh
              title={threadTitle(item, t)}
              sub={[svcRoomTitle(item.roomId), t('alerts.list.newReplies', { n: item.unread, shown: item.unread > 99 ? '99+' : item.unread }), shortWhen(item.lastAt)].filter(Boolean).join(' · ')}
              onOpen={() => onThread(item)}
              extra={<IconButton className="room-more" label={t('chat.threads.hide')} title={offline ? t('misc.conn.needed') : t('chat.threads.hide')} aria-disabled={offline || undefined} busyLabel={t('chat.threads.hiding')} onClick={() => (offline ? undefined : threads.hide(item))}><Icon.Close size={14} /></IconButton>} />
          ))}
          {agents.length > 0 && <div className="side-label">{t('alerts.list.agents')}<span className="side-label-n">{num(agents.length)}</span></div>}
          {agents.map((row) => (
            <AlertRow key={`agent:${row.key}`} icon="Bot" face={row.ai ? <PlatformIcon id={row.ai} label={agentLabel(row.ai)} size={14} /> : null} fresh title={sessionName(row)}
              sub={[t('alerts.list.agentNewReply', { subject: agentSubject(row.ai) }), row.at ? shortWhen(new Date(row.at).toISOString()) : ''].filter(Boolean).join(' · ')}
              onOpen={() => onAgent?.(row)} />
          ))}
        </>
      )}
      {failed && !loading && (nothing ? <LoadFail onRetry={retry} /> : <FailRow later={!turnFailed || !!turn} onRetry={retry} />)}
    </>
  );
}

import React from 'react';
import { Icon, IconButton, LoadingText } from '../ui.jsx';
import { agentLabel, shortWhen } from '../lib/format.js';
import { PlatformIcon } from './AgentIcon.jsx';
import { agentSubject, sessionName } from '../lib/soloList.js';
import { turnKey } from '../lib/myTurn.js';
import { turnRowParts } from '../dialogs/MyTurnDialog.jsx';
import { askRow, agoText } from '../lib/serviceBots.js';
import { extAskTitle } from '../lib/svcText.js';
import { useT } from '../lib/i18n.jsx';
import { failureText } from '../lib/failure.js';
import { threadPreview } from '../lib/unreadThreads.js';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import PullRefresh from './PullRefresh.jsx';
import { useScreenFail } from '../lib/appNotice.js';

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
// svcExtAsks: 목록 밖 외부 요청·고리 한도 멈춤(PR 8, 목업 27). 여기서는 한 줄 요약만, 누르면 그 봇의 홈 탭(onSvcExt)에서 [무시]·[이번만 승인]을 해요(U-015, r3: 결정은 알림 패널·봇 홈 탭 두 곳).
export default function AlertsList({ turn, turnLoading = false, turnError = '', onTurnRetry, onTurn, threads = { items: null, error: '', retry() {}, hide() {} }, agents = [], onAgent, svcAsks = [], svcExtAsks = [], onSvcExt, svcRoomTitle = () => '', onSvcAsk, onThread, unreadOnly = false, onRefresh = null, offline = false }) {
  const { t } = useT();
  // 맨 위에서 더 당기면(트랙패드·휠·F5·⌘R) 내 차례·스레드·에이전트 새 답변·서비스 봇 확인을 다시 읽어요(U-013). 종 판과 알림 목록이 같은 것.
  const pull = usePullRefresh(onRefresh, { disabled: !onRefresh });
  // unreadOnly: 안 읽은 것만 보기(알림 판의 거르기). 내 차례 줄은 읽음 표시가 없는 처리할 일이라 빠지고, 새 점이 있는 줄(서비스 봇 확인·스레드·에이전트)만 남아요.
  const turnRows = unreadOnly ? [] : (turn?.mine || []);
  const svcRows = svcAsks.map((a) => ({ a, row: askRow(a, a.roomId ? svcRoomTitle(a.roomId) : '') }));
  const extRows = (svcExtAsks || []).filter((a) => a.state === 'pending');
  // 스레드는 새 답글이 있는 것만(방 서버가 그런 것만 줌, 읽으면 빠짐, 다른 기기에서 읽은 것도 같은 서버 기록이라 함께 빠짐)
  const threadRows = threads.items || [];
  const loading = (!unreadOnly && turnLoading) || threads.items === null; // 안 읽은 것만 볼 때 내 차례는 숨기니 그것을 읽는 중이어도 기다림 글을 보이지 않아요
  const nothing = !loading && !turnRows.length && !svcRows.length && !extRows.length && !threadRows.length && !agents.length;
  const empty = nothing && !turnError && !threads.error;
  // 읽기 실패(U-016)는 목록 안에 붉은 줄 + [다시 시도]로 두지 않고 앱 맨 위 안내 띠 한 곳에(↻ = 다시 읽기). 보이던 줄은 그대로 둬요.
  useScreenFail(turnError, onTurnRetry);
  useScreenFail(threads.error ? failureText(t, threads.error) : '', threads.retry);
  return (
    <>
      {onRefresh && <PullRefresh pull={pull} />}
      {nothing && !empty && <div className="side-empty side-first">{t('misc.notice.notLoaded')}</div>}
      {loading && <div className="side-empty side-first" role="status"><LoadingText /></div>}
      {empty && (
        <div className="side-empty side-first alert-empty">
          <Icon.CheckAll size={18} />
          <b>{t('alerts.list.emptyTitle')}</b>
          <small>{t('alerts.list.emptyHint')}</small>
        </div>
      )}
      {!nothing && !loading && (
        <>
          {turnRows.length + svcRows.length + extRows.length > 0 && <div className="side-label">{t('chat.turn.title')}</div>}
          {svcRows.map(({ a, row }) => <AlertRow key={row.key} icon="ServiceBot" tone="warn" title={row.title} sub={row.sub} fresh onOpen={() => onSvcAsk?.(a)} />)}
          {extRows.map((a) => <AlertRow key={`ext-${a.id}`} icon="ServiceBot" tone="warn" title={extAskTitle(a)} sub={[t('home.svc.outsideList'), agoText(a.createdAt, Date.now())].filter(Boolean).join(' · ')} fresh onOpen={() => onSvcExt?.(a)} />)}
          {turnRows.map((item) => {
            const p = turnRowParts(item);
            return <AlertRow key={turnKey(item)} icon={p.icon} tone={p.tone} title={p.title} sub={[p.kind, p.where].filter(Boolean).join(' · ')} onOpen={() => onTurn(item)} />;
          })}
          {threadRows.length > 0 && <div className="side-label">{t('nav.quick.threads')}<span className="side-label-n">{threadRows.length}</span></div>}
          {threadRows.map((item) => (
            <AlertRow key={`${item.roomId}:${item.threadId}`} icon="Reply" fresh
              title={threadPreview(item, t) || t('alerts.list.noBody')}
              sub={[svcRoomTitle(item.roomId), t('alerts.list.newReplies', { n: item.unread, shown: item.unread > 99 ? '99+' : item.unread }), shortWhen(item.lastAt)].filter(Boolean).join(' · ')}
              onOpen={() => onThread(item)}
              extra={<IconButton className="room-more" label={t('chat.threads.hide')} title={offline ? t('misc.conn.needed') : t('alerts.list.hideTip')} aria-disabled={offline || undefined} busyLabel={t('chat.threads.hiding')} onClick={() => (offline ? undefined : threads.hide(item))}><Icon.Close size={14} /></IconButton>} />
          ))}
          {agents.length > 0 && <div className="side-label">{t('alerts.list.agents')}<span className="side-label-n">{agents.length}</span></div>}
          {agents.map((row) => (
            <AlertRow key={`agent:${row.key}`} icon="Bot" face={row.ai ? <PlatformIcon id={row.ai} label={agentLabel(row.ai)} size={14} /> : null} fresh title={sessionName(row)}
              sub={[t('alerts.list.agentNewReply', { subject: agentSubject(row.ai) }), row.at ? shortWhen(new Date(row.at).toISOString()) : ''].filter(Boolean).join(' · ')}
              onOpen={() => onAgent?.(row)} />
          ))}
        </>
      )}
    </>
  );
}

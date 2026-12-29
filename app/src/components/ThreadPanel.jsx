import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import PaneBack from './PaneBack.jsx';
import { FOUND_MS } from '../lib/motion.js';
import { BusyButton, FailRow, Icon, IconButton, LoadFail, RoomTile } from '../ui.jsx';
import { dayLabel, dupNameSet, supportsAgentWork } from '../lib/format.js';
import Message from './Message.jsx';
import { buildReplyItems, shownMessages } from '../lib/roomItems.js';
import { blockedRuns, inBlockedRun, shownMessageId } from '../lib/blockedRuns.js';
import LockedRun from './LockedRun.jsx';
import { isGone } from '../lib/locked.js';
import { failWhy } from '../lib/failure.js';
import { roomFiles } from '../lib/fileSource.js';
import { useShotWindow } from './ShotWindow.jsx';
import Composer from './Composer.jsx';
import PullRefresh from './PullRefresh.jsx';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import { upEditTarget } from '../lib/upEdit.js';
import { roomNow } from '../lib/roomCache.js';
import { useTimers } from '../lib/timers.js';
import { askBotQuote, authorLabelOf } from '../../core/botName.mjs';
import { quoteHeld, sharersOf } from '../lib/heldQuote.js';
import { activityPlainText } from '../../core/activityRequest.mjs';
import { useT } from '../lib/i18n.jsx';
import { t as tNow } from '../../core/i18n/index.mjs';
import { directOpenRequest } from '../lib/quickDecision.js';
import { questionStates } from '../lib/questionStates.js';
import { useShownNames } from '../lib/useMentionHighlights.js';
import { useLastRoomSvcBots } from '../lib/useServiceBots.js';
import { useRoomMembers } from '../lib/useRoomMembers.js';
import { slideUp } from '../lib/glide.js';
import { endInView } from '../lib/toBottom.js';

const noop = () => {};
const EMPTY = [];
// 새 답글을 따라 맨 아래로: 자리는 바로 옮기고, 위 글은 밀린 만큼 미끄러져요(대화와 같게)
const follow = (el) => { const from = el.scrollTop; el.scrollTop = el.scrollHeight; slideUp(el, el.scrollTop - from); };
const rosterGet = (path) => window.room.api('GET', path); // 멘션 명단(lib/useRoomMembers.js)

// 스레드 옆 창: 원글과 그 아래에 달린 댓글을 보여 주고, 여기서 댓글을 이어 갑니다.
// thread: { rootId, root, replies(불러오는 중이면 null), focusId(바로 보여 줄 댓글) }
// agentAi: 작업 공간 에이전트 플랫폼(App 이 room:local 의 agentAi 로, lib/agentSettings.js). 티켓 초안·반영 확인·다시 조사는 이것으로, 봇에게 묻기는 봇 플랫폼(me.ai)으로 봐요.
export default function ThreadPanel({ thread, snap, user, connected, agentAi = null, draftKey, linkPreview, bookmarkRefs = [], rewriteEnabled = false, pending = EMPTY, onRetry, onDiscard, onBookmark, reminderRefs = [], onRemind, onClose, onSend, onReact, onEdit, onDelete, onDecide, onTicket, onRedraft, onShowRoot, onToast, onOpenTask, onPage, onRetryOpen, onReadPosition, onSearch, onOpenSource, onNeedAi }) {
  const { t } = useT();
  const { room, me } = snap;
  const roster = useRoomMembers(snap, rosterGet, user.id); // 구성원이 많은 방은 핵심 구성원 + 멘션 명단
  const members = roster.members;
  const canPost = !!me && !room.archived && !room.dmUnavailable;
  const scroll = useRef(null);
  const stick = useRef(true);
  const [flashId, setFlashId] = useState(null);
  const timers = useTimers(); // 창이 닫히면 함께 지워지는 타이머(반짝임 끄기)
  const flashTimer = useRef(0);
  const [names, threadNames] = useShownNames(useMemo(() => members.map((m) => m.name), [members]), useLastRoomSvcBots(room.id)); // 첫 글은 채널 글이라 채널에서와 같은 이름을 칠해요
  const latest = useRef({});
  latest.current = { snap, thread, onOpenSource, onTicket, onDecide, onRedraft, onReact, onEdit, onDelete, onToast, onBookmark, onRemind, onRetry, onDiscard, onOpenTask, connected };
  // 채널 본문과 같은 판단(동명이인 구분·다시 조사 단추·할 일 상세 보기)을 스레드에서도 씁니다.
  const dupNames = useMemo(() => dupNameSet(members), [members]);
  const canInvestigate = supportsAgentWork(agentAi);
  // 할 일 번호가 같으면 같은 묶음을 써서, 할 일 상태만 바뀌었을 때 스레드의 모든 메시지를 다시 그리지 않습니다.
  const taskKey = (snap.tasks || []).filter(t => !t.locked && t.status !== 'dropped').map(t => t.id).join(',');
  const resultTaskIds = useMemo(() => new Set(taskKey ? taskKey.split(',').map(Number) : []), [taskKey]);
  const files = useMemo(() => roomFiles(room.id), [room.id]);
  const [openedAt] = useState(() => Date.now()); // 스레드를 연 때: 처음 그리는 글은 움직이지 않습니다(Message.jsx 의 fresh)
  const [botAsk, setBotAsk] = useState(null); // [봇에게 묻기]: 스레드는 인용 답장이 없어 그 메시지를 인용 블록으로 입력칸 앞에 넣어요 { nonce, quoteText }
  const shotMessages = useMemo(() => (thread.hasMore ? thread.replies || [] : [thread.root, ...(thread.replies || [])]).filter(Boolean), [thread.root, thread.replies, thread.hasMore]); // 앞 답글이 더 있으면 원글은 그 앞에(head)
  const { onShot, shotWindow } = useShotWindow({
    place: `thread:${thread.rootId}`, source: files, members, onToast,
    chat: { messages: shotMessages, more: { prev: thread.hasMore, next: thread.hasNewer }, head: thread.root, roomId: room.id, threadId: thread.rootId, userId: user.id, dm: !!room.dm },
  });
  const ctx = useMemo(() => ({
    user, members, names, threadNames, dupNames, canPost, canInvestigate, resultTaskIds, onMentionNeed: roster.want, roomId: room.id, dm: !!room.dm, threadId: thread.rootId, inThread: true, linkPreview, bookmarkRefs, reminderRefs, openedAt,
    ...(onOpenTask ? { onOpenTask: id => latest.current.onOpenTask?.(id) } : {}),
    hasAi: !!me && !!agentAi,
    // 인용 블록은 내 글이 되어 그대로 보내지므로, 쓴 사람이 봇에게 보내기를 허용한 글만 옮겨 넣어요. 아니면 @내 봇 만 넣고 입력칸 아래에 알려요
    // 허용을 확인하지 못했으면(null) 아무것도 넣지 않고 알려요. 그사이 다른 스레드로 옮겼으면 그 입력칸에 넣지 않아요
    ...(me && me.ai !== 'none' ? { onAskBot: (m) => quoteHeld(window.room.api, room.id, me.ai, sharersOf(m), user.id).then((held) => {
      if (latest.current.thread.rootId !== thread.rootId) return;
      if (held === null) { latest.current.onToast?.(tNow('composer.consent.failed'), null, 'error'); return; }
      setBotAsk({ nonce: crypto.randomUUID(), held, quoteText: held ? '' : askBotQuote(authorLabelOf(m, members.find((x) => x.userId === m.authorId)), activityPlainText(String(m.body || ''))) });
    }) } : {}),
    onTicket: me && onTicket ? (...args) => latest.current.onTicket(...args) : null,
    files, // 첨부를 받아 오고 미리 보는 곳(방 서버)
    onShot, // 사진·동영상을 이 스레드 안에서 앞뒤로 넘겨 보는 창(ShotWindow.jsx)
    onToast: (...a) => latest.current.onToast?.(...a),
    getMsg: id => {
      const { snap, thread } = latest.current;
      return thread.root?.id === id ? thread.root : thread.replies?.find(m => m.id === id) || snap.messages.find(m => m.id === id);
    },
    // 받아 둔 글 전부(수정 전 확인: 이 글에 달린 답 찾기, lib/msgEdit.js). 스레드 원문·답글과 방 본문.
    msgs: () => { const { snap, thread } = latest.current; return [...(snap.messages || []), ...(thread.root ? [thread.root] : []), ...(thread.replies || [])]; },
    decisionOf: (requestId) => latest.current.snap.messages.find(x => x.kind === 'decision' && x.parentId === requestId && !x.deleted) || null,
    onJump: id => latest.current.onOpenSource(id),
    onOpenSource: (id, threadId) => latest.current.onOpenSource(id, threadId),
    onThread: (message) => {
      // 이미 이 스레드를 보고 있을 때는 원문을 바꾸지 않고 답글 입력칸만 엽니다.
      if (message?.id === latest.current.thread.rootId) requestAnimationFrame(() => scroll.current?.closest('.thread-panel')?.querySelector('.composer-input')?.focus());
    }, onPin: noop, onDecide: (...args) => latest.current.onDecide(...args), onRedraft: (...args) => latest.current.onRedraft(...args),
    onReact: (...a) => latest.current.onReact(...a),
    onEdit: (...a) => latest.current.onEdit(...a),
    online: () => !!latest.current.connected, // 글 고치기 입력칸이 AI 를 부를 수 있는지(방 서버에 붙어 있을 때만)
    onDelete: (...a) => latest.current.onDelete(...a),
    onRetry: (cid) => latest.current.onRetry?.(cid),
    onDiscard: (cid) => latest.current.onDiscard?.(cid),
    ...(onBookmark ? { onBookmark: (...a) => latest.current.onBookmark(...a) } : {}),
    ...(onRemind ? { onRemind: (...a) => latest.current.onRemind(...a) } : {}),
  }), [user, members, names, threadNames, dupNames, canPost, canInvestigate, agentAi, resultTaskIds, roster.want, room.id, room.dm, thread.rootId, linkPreview, files, bookmarkRefs, !!onBookmark, reminderRefs, !!onRemind, me, !!onTicket, !!onOpenTask]);

  const replies = thread.replies;
  // ↑ 로 고칠 이 스레드의 내 마지막 댓글
  const [editReq, setEditReq] = useState(null);
  const upEditWait = useRef(null); // 예전 댓글을 보다가 ↑ 를 누름 { rootId, at }: 그 스레드의 최신 댓글이 오면 이어서 엶(다른 스레드로 옮기면 버림)
  const upEdit = () => {
    if (thread.hasNewer) { upEditWait.current = { rootId: thread.rootId, at: Date.now() }; page('latest'); return true; }
    const t = upEditTarget(replies, user.id, roomNow()); // 보낸 지 5분 안의 글만(서버 시각 기준)
    if (!t) return false;
    setEditReq({ id: t.id, nonce: Date.now() });
    return true;
  };
  useEffect(() => {
    const wait = upEditWait.current;
    if (!wait || (wait.rootId === thread.rootId && thread.hasNewer)) return;
    upEditWait.current = null;
    if (wait.rootId === thread.rootId && Date.now() - wait.at < 10_000) upEdit();
  }, [thread.rootId, thread.hasNewer]);
  // 이 Mac 에 없는 댓글은 그리지 않으므로 세지도 않습니다.
  const count = replies ? shownMessages(replies).filter((m) => !m.deleted).length : thread.root?.thread?.count || 0;
  const totalCount = thread.root?.thread?.count ?? count;
  const lastId = replies?.at(-1)?.id;
  const loaded = !!replies;
  const pageAnchor = useRef(null);
  const positionCallback = useRef(onReadPosition);
  positionCallback.current = onReadPosition;
  // 굴리지 않아도 끝이 다 보이게 됨(창이 커짐, 여러 줄 입력이 비워짐): 채널과 같이 끝에 닿은 것으로 봐요. 고른 댓글로 막 옮긴 동안(held)은 그 자리를 지켜요
  const held = useRef(0);
  const seeEnd = useRef(null);
  seeEnd.current = () => {
    if (stick.current || thread.hasNewer || performance.now() < held.current || !endInView(scroll.current)) return;
    stick.current = true;
    positionCallback.current?.(true);
  };
  const pageBusy = thread.loadingPage;
  const pageError = thread.pageError;

  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el || !loaded) return;
    if (pageBusy) {
      if (['before','after','refresh'].includes(pageBusy) && !pageAnchor.current) {
        const top = el.getBoundingClientRect().top;
        const row = [...el.querySelectorAll('[data-mid]')].find(node => node.getBoundingClientRect().bottom > top);
        if (row) pageAnchor.current = { id: row.dataset.mid, offset: row.getBoundingClientRect().top - top };
      }
      return;
    }
    const anchor = pageAnchor.current;
    pageAnchor.current = null;
    if (!anchor) return;
    const row = el.querySelector(`[data-mid="${anchor.id}"]`);
    if (row) el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top - anchor.offset;
  }, [replies, pageBusy, loaded]);
  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el || !loaded) return;
    const focusId = thread.focusId && shownMessageId(blocked, thread.focusId); // 이어진 차단한 글이면 그것을 모은 줄로
    const target = focusId && el.querySelector(`[data-mid="${focusId}"]`);
    if (target) {
      target.scrollIntoView({ block: 'center' });
      if (thread.actionFocusNonce === thread.nonce) {
        target.querySelector('.msg-actions [data-act="more"]')?.focus({ preventScroll: true });
      }
      // 채널과 같은 강조(약 3초). 같은 댓글을 다시 골라도 처음부터 다시 보이게 한 번 껐다 켭니다.
      const id = focusId;
      setFlashId(null);
      requestAnimationFrame(() => setFlashId(id));
      // 앞서 건 타이머가 새로 가리킨 댓글의 반짝임을 일찍 끄지 않게 지우고 다시 겁니다.
      timers.cancel(flashTimer.current);
      flashTimer.current = timers.later(() => { setFlashId(null); seeEnd.current(); }, FOUND_MS + 50);
      held.current = performance.now() + FOUND_MS;
      stick.current = false;
    } else {
      el.scrollTop = el.scrollHeight;
      stick.current = true;
    }
    positionCallback.current?.(!thread.hasNewer && el.scrollHeight - el.scrollTop - el.clientHeight < 60);
  }, [thread.rootId, thread.nonce, loaded]);
  useLayoutEffect(() => {
    const el = scroll.current;
    if (el && stick.current && !thread.hasNewer && !pageBusy) follow(el);
  }, [lastId, thread.hasNewer]);
  useEffect(() => {
    if (thread.focusReply && loaded) scroll.current?.closest('.thread-panel')?.querySelector('.composer-input')?.focus();
  }, [thread.viewId, thread.focusReply, loaded]);
  // 링크 카드·이미지가 늦게 그려져 높이가 늘어도 맨 아래를 지킵니다.
  useEffect(() => {
    const el = scroll.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => { if (stick.current && !thread.hasNewer) el.scrollTop = el.scrollHeight; else seeEnd.current(); });
    ro.observe(el.firstElementChild);
    ro.observe(el); // 입력칸이 커져 보이는 곳이 줄어도
    return () => ro.disconnect();
  }, [thread.rootId, thread.hasNewer]);

  // 날짜 줄을 넣고, 이 Mac 에 없는 댓글은 뺍니다. 원글이 이 Mac 에 없는 글이면 원글 없이 댓글만 보여 줍니다.
  // 보내는 중인 내 댓글(lib/outbox.js)은 끝에 이어 그립니다(진짜 댓글이 되면 같은 자리에서 바뀜).
  const items = useMemo(() => buildReplyItems(thread.root, pending.length ? [...(replies || []), ...pending] : replies), [thread.root, replies, pending]);
  const blocked = useMemo(() => blockedRuns(items, { of: (it) => it.m }), [items]);
  const requests = thread.root?.kind === 'question' && thread.root.meta?.needsDecision
    ? snap.messages.filter(m => m.kind === 'decision_request' && m.meta?.questionId === thread.rootId && (m.decision?.outcome !== 'superseded' || m.meta?.outdatedQuestion))
    : EMPTY;
  // 머리 질문의 머리표("판정 필요/완료")는 방 본문과 같은 계산으로(MA4b-12)
  const judged = requests !== EMPTY ? questionStates([thread.root, ...requests], members, null, true, { userId: user.id }).get(thread.rootId) || null : null;
  // 판정할 사람이 답글만 쓰고 아직 판정하지 않았으면(답글만으로는 판정이 끝나지 않음) 입력칸 위에 한 줄로 알리고, 누르면 위의 판정 카드로 갑니다.
  // 내가 직접 쓴 답글에서 생긴 요청만(내 AI 초안에서 생긴 요청은 답글을 쓴 것이 아니라 이 안내가 맞지 않음, lib/quickDecision.js).
  const myOpenRequest = directOpenRequest(requests, user.id);
  const toRequest = (id) => {
    scroll.current?.querySelector(`[data-mid="${id}"]`)?.scrollIntoView({ block: 'center' });
    stick.current = false;
    setFlashId(null);
    requestAnimationFrame(() => setFlashId(id));
    timers.cancel(flashTimer.current);
    flashTimer.current = timers.later(() => setFlashId(null), FOUND_MS + 50);
  };
  // 답글 쪽 옮기기: 다음 답글은 받아 온 곳부터 이어 읽도록 맨 아래 지키기를 풉니다(켜 두면 마지막 쪽이 붙는 순간 맨 끝으로 건너뜀).
  // 최신 답글로 이동은 어디에 있었든 맨 아래로 갑니다.
  const page = (direction) => { stick.current = direction === 'latest'; return onPage?.(direction); };
  const again = pageError?.direction; // 실패 줄의 ↻ 로 다시 읽는 중이면 그 줄만 돌아요(같은 일을 하는 위 단추는 쉼)
  // ⌘R·안내 띠의 [다시 시도]가 이 스레드의 답글을 제자리에서 다시 읽는 자리예요(굴려서 읽는 동작은 없음: 새 답글은 저절로 와요).
  // 실패는 위의 쪽 옮기기 줄(pageError)이 [다시 시도]와 함께 한 번만 알려요.
  const pull = usePullRefresh(async () => { await onPage?.('refresh'); }, { scrollRef: scroll, edge: 'bottom', staleMs: 0, disabled: !onPage || !replies || !!thread.hasNewer || !!pageBusy });
  const pendingCount = pending.length;
  const pendingSeen = useRef(pendingCount);
  useLayoutEffect(() => {
    const el = scroll.current;
    const grew = pendingCount > pendingSeen.current;
    pendingSeen.current = pendingCount;
    if (el && grew && !thread.hasNewer) { follow(el); stick.current = true; }
  }, [pendingCount, thread.hasNewer]);

  return (
    <aside className="side-panel thread-panel" onKeyDown={e => {
      if (onSearch && e.metaKey && !e.altKey && !e.shiftKey && !e.ctrlKey && e.code === 'KeyF' && !e.nativeEvent.isComposing) {
        e.preventDefault(); e.stopPropagation(); onSearch();
      }
    }}>
      <header className="panel-head">
        <PaneBack title={room.title} onClick={onClose} />
        <div className="panel-title"><h2>{t('chat.threadPanel.title')}</h2></div>
        {onSearch && <IconButton label={t('chat.threadPanel.find')} onClick={onSearch}><Icon.Search size={16} /></IconButton>}
        <IconButton label={t('chat.threadPanel.showRoot')} onClick={() => onShowRoot(thread.rootId)}><Icon.Out size={16} /></IconButton>
        <IconButton label={t('chat.threadPanel.close')} onClick={onClose}><Icon.Close size={16} /></IconButton>
      </header>
      {/* 둘째 머리 줄(52px): 옆 대화 칸의 대화 머리 줄과 같은 높이라 세 칸의 아래 선이 한 줄로 이어집니다(docs/design/screens/chat.md). */}
      <div className="panel-subhead">{!room.dm && <RoomTile id={room.id} title={room.title} size={16} />}<span className="panel-subhead-title">{room.dm ? t('chat.threadPanel.dmWith', { name: room.title }) : room.title}</span></div>
        {thread.legacyTruncated && <p className="hint">{t('chat.threadPanel.needUpdate')}</p>}
        {replies && (thread.hasMore || thread.hasNewer || pageError) && <div className="thread-page-controls" role="group" aria-label={t('chat.threadPanel.paging')}>
          <BusyButton className="btn text sm" busy={pageBusy === 'before' && again !== 'before'} busyText={t('chat.threadPanel.loadingBefore')} disabled={(!!pageBusy && (pageBusy !== 'before' || again === 'before')) || !thread.hasMore} onClick={() => page('before')}>
            {t('chat.threadPanel.before')}
          </BusyButton>
          <BusyButton className="btn text sm" busy={pageBusy === 'after' && again !== 'after'} busyText={t('chat.threadPanel.loadingAfter')} disabled={(!!pageBusy && (pageBusy !== 'after' || again === 'after')) || !thread.hasNewer} onClick={() => page('after')}>
            {t('chat.threadPanel.after')}
          </BusyButton>
          <BusyButton className="btn text sm" busy={pageBusy === 'latest' && again !== 'latest'} busyText={t('chat.threadPanel.goingLatest')} disabled={(!!pageBusy && (pageBusy !== 'latest' || again === 'latest')) || !thread.hasNewer} onClick={() => page('latest')}>
            {t('chat.threadPanel.latest')}
          </BusyButton>
          {pageError && <FailRow beside className="thread-page-error" error={pageError} manual={again === 'latest'} disabled={!!pageBusy && pageBusy !== again} onRetry={() => page(again)} />}
        </div>}
      <div className="panel-scroll thread-scroll" ref={scroll} onScroll={e => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        onReadPosition?.(!thread.hasNewer && stick.current);
      }}>
        <div className="thread-body">
          {thread.root && !isGone(thread.root) && <div className="thread-root"><Message m={thread.root} grouped={false} flash={flashId === thread.rootId} qstate={null} judged={judged} ctx={ctx} /></div>}
          {requests.map(m => <Message key={m.id} m={m} grouped={false} flash={flashId === m.id} ctx={ctx} />)}
          {!replies && thread.loadError ? <LoadFail error={thread.loadError} why={failWhy(t, thread.loadError)} onRetry={onRetryOpen} more={thread.focusId ? <BusyButton className="btn text" onClick={() => page('latest')}>{t('chat.threadPanel.showLatest')}</BusyButton> : null} /> : <div className="thread-count"><span>{!replies ? t('chat.threadPanel.loading') : thread.hasMore || thread.hasNewer ? t('chat.threadPanel.partial', { total: totalCount, n: count }) : count ? t('chat.threadPanel.replies', { n: count }) : t('chat.threadPanel.none')}</span></div>}
          {items.map((it) => (it.type === 'day'
            ? <div key={it.key} className="day-line"><span>{dayLabel(it.at)}</span></div>
            : it.type === 'locked' ? <LockedRun key={it.key} run={it} more={!!thread.hasMore && items[0] === it} />
            : inBlockedRun(blocked, it.m.id) ? null : <Message key={it.key} blockedN={blocked.get(it.m.id)} m={it.m} grouped={false} flash={it.m.id != null && flashId === it.m.id} qstate={null} ctx={ctx} editNow={editReq && editReq.id === it.m.id ? editReq.nonce : 0} />))}
          <PullRefresh pull={pull} />
        </div>
      </div>
      {canPost && replies && (
        <div className="thread-dock">
          {myOpenRequest && <p className="hint">{t('chat.threadPanel.decisionLeft')} <button type="button" className="link-btn" onClick={() => toRequest(myOpenRequest.id)}>{t('chat.msg.qs.goDecide')}</button></p>}
          <Composer onToast={onToast} roomId={room.id} draftKey={`${draftKey}:t${thread.rootId}`} user={user} members={members} connected={connected} dm={!!room.dm} rewriteEnabled={rewriteEnabled} threadMode focusOnOpen={thread.actionFocusNonce == null} onMentionNeed={roster.want} mentionWait={roster.wait} queueOffline keyWaiting={snap?.keyState === 'waiting'} onSend={onSend} onUpEdit={upEdit} threadRoot={thread.root} botAsk={botAsk}
            onNeedAi={onNeedAi} />
        </div>
      )}
      {!canPost && <div className="thread-dock"><p className="hint">{room.dmUnavailable ? t('chat.threadPanel.dmUnavailable') : room.archived ? t('chat.threadPanel.archived') : t('chat.threadPanel.joinToReply')}</p></div>}
      {shotWindow}
    </aside>
  );
}

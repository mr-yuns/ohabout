import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { canArchiveRoom } from '../lib/roomExit.js';
import Message from './Message.jsx';
import { NoticeBar, RoomHeader, viewportAnchor } from './Room.jsx';
import { ComposerShell } from './Composer.jsx';
import FlowBar from './FlowBar.jsx';
import { EmptyState } from '../ui.jsx';
import { dayLabel, dupNameSet, supportsAgentWork } from '../lib/format.js';
import { agentAiOf } from '../lib/agentSettings.js';
import { questionStates } from '../lib/questionStates.js';
import { buildItems, emptyRoomText, firstWindow, quotable, replyTargetId } from '../lib/roomItems.js';
import { roomFiles } from '../lib/fileSource.js';
import { roomKind } from '../../core/roomTerms.mjs';
import { scrollPlan } from '../lib/roomCache.js';
import { isNoticeFolded, loadFolded, noticeList } from '../lib/notice.js';
import { useRoomSvcBots } from '../lib/useServiceBots.js';
import { useT } from '../lib/i18n.jsx';

const NONE = () => {};
const EMPTY_SET = new Set();
const EMPTY = [];

// 분할한 대화 화면에서 포커스가 없는 칸: 그 대화의 마지막 모습(방 캐시)을 읽기 전용으로 보입니다.
// 실시간 글은 App 이 캐시에 반영하면 다시 그려집니다. 글을 누르거나 고를 수는 없고(칸을 누르면 그 칸이 포커스가 되어 실제 대화가 열림),
// 스크롤만 됩니다. 보던 자리는 실제 대화와 같은 기록(views)에 남겨, 이 칸을 누르면 같은 자리에서 이어집니다.
// 머리 줄의 내 AI·대화 정보 단추는 이 칸의 옆 칸을 열고 닫습니다(누르는 동안 칸을 포커스로 바꾸지 않음: data-pane-keep, ChatDesk.jsx).
// info: 방 목록의 이 방 한 줄(즐겨찾기·알림 끄기 표시), online: 접속 중인 사람(다이렉트 메시지 부제). 머리 줄은 실제 대화와 같은 부품(RoomHeader).
// spaceName: 실제 대화와 같은 워크스페이스 표시를 쓰려고 받아요.
// 칸을 눌러 실제 대화(Room)가 되어도 머리 줄·글 목록·입력칸·옆 칸이 한 칸도 움직이지 않게, 실제 대화와 같은 부품과 값으로 그려요(App previewChat):
// 공지 줄·진행 줄(누를 수 없음), 새 메시지 줄(marker), 같은 스크롤 자리(scrollPlan), 입력칸 위 상태 줄 자리, 실제와 같은 입력칸(ComposerShell: 초안·봇 칩).
export default function ChatPreview({ snap, user, views, linkPreview, title, info = null, online = null, spaceName = '', aiOn = false, infoOn = false, onPanel, draftKey = null, prefScope = null, marker = null, flowLine = null, botChip = null, local = null, progress = undefined, pendingQuestions = EMPTY_SET }) {
  const { t } = useT();
  const { room, members, messages, me } = snap;
  const canPost = !!me && !room.archived && !room.dmUnavailable; // Room.jsx 와 같은 조건
  const thread = useRef(null);
  const stick = useRef(true);
  const [openedAt] = useState(() => Date.now());
  const byId = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);
  const items = useMemo(() => buildItems(messages, marker, { nestReplies: false }), [messages, marker]);
  // 긴 방은 끝쪽(보던 글 포함)만 그립니다(실제 대화의 첫 그림과 같은 기준).
  const from = firstWindow(items, { anchorId: views?.view(room.id)?.anchorId ?? null, limit: 120 });
  const drawn = from > 0 ? items.slice(from) : items;
  const names = useMemo(() => members.map((m) => m.name), [members]);
  const dupNames = useMemo(() => dupNameSet(members), [members]);
  // 글 카드도 실제 대화와 같은 값으로 그려요(질문 카드의 [답하기] 줄, 결과 카드, 서비스 봇 진행 카드 등 높이가 같게). 누르는 함수는 자리만 채워요(글 목록은 누를 수 없음).
  const svcOn = user?.features?.serviceBots === true && !!me;
  const svc = useRoomSvcBots(room.id, svcOn);
  const mine = local?.roomId === room.id ? local : null;
  const agentAi = agentAiOf(mine, me);
  const autoFrom = mine?.autoAnswerOn ? mine.autoAnswerFrom || 0 : 0;
  const qstates = useMemo(() => questionStates(messages, members, progress, !snap.hasNewer, { userId: user.id, autoFrom, pendingQuestions }), [messages, members, progress, snap.hasNewer, user.id, autoFrom, pendingQuestions]);
  const resultTaskIds = useMemo(() => new Set((snap.tasks || []).filter(t => !t.locked && t.status !== 'dropped').map(t => t.id)), [snap.tasks]);
  const ctx = useMemo(() => ({
    svc, statusLine: true,
    user, members, names, dupNames, canPost, roomId: room.id, roomTitle: room.title, dm: !!room.dm, linkPreview, hasAi: !!me && !!agentAi, canInvestigate: supportsAgentWork(agentAi),
    bookmarkRefs: EMPTY, reminderRefs: EMPTY, resultTaskIds, openedAt, files: roomFiles(room.id),
    onOpenTask: NONE, onToast: NONE, getMsg: (id) => byId.get(id), msgs: () => messages,
    decisionOf: (requestId) => messages.find((x) => x.kind === 'decision' && x.parentId === requestId && !x.deleted) || null, onThread: NONE, onReply: NONE, onReact: NONE, onPin: NONE, onJump: NONE,
    onDm: null, onOpenSource: NONE, onEdit: NONE, onDelete: NONE, onDecide: NONE, onRedraft: NONE, onRetry: NONE, onDiscard: NONE,
    onDecisionWork: me && !room.dm && !room.archived ? NONE : null, onTicket: me ? NONE : null, online: () => online !== null,
  }), [svc, user, members, names, dupNames, canPost, room.id, room.title, room.dm, room.archived, me, agentAi, linkPreview, resultTaskIds, openedAt, byId, messages, online]);
  const lastId = messages[messages.length - 1]?.id;
  // 머리 줄·공지 줄·진행 줄: 실제 대화(Room)와 같은 조건
  const notices = useMemo(() => noticeList(snap.pins), [snap.pins]);
  const pinned = useMemo(() => new Set((snap.pins || []).map((p) => p.messageId)), [snap.pins]);
  const noticeFolded = isNoticeFolded(notices, prefScope ? loadFolded(prefScope) : null);
  const showBar = notices.length > 0 && !noticeFolded;
  const flowFolded = !!flowLine && !flowLine.cta && !flowLine.cta2 && !(flowLine.checks > 0);
  const [scrolled, setScrolled] = useState(false);

  // 처음 보일 때: 실제 대화(Room)와 같은 자리(lib/roomCache.js scrollPlan). 보던 글은 같은 높이에, 새 메시지 줄이 있으면 그 줄, 아니면 맨 아래.
  useLayoutEffect(() => {
    const el = thread.current;
    if (!el) return;
    const view = views?.view(room.id) || null;
    const line = el.querySelector('.new-line');
    const anchor = view?.anchorId != null ? el.querySelector(`[data-mid="${view.anchorId}"]`) : null;
    const plan = scrollPlan(view, { marker, hasLine: !!line, hasAnchor: !!anchor });
    if (plan === 'anchor') el.scrollTop += anchor.getBoundingClientRect().top - el.getBoundingClientRect().top - (view.anchorOff || 0);
    else if (plan === 'new') el.scrollTop = Math.max(0, line.offsetTop - 120);
    else el.scrollTop = el.scrollHeight;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    setScrolled(el.scrollTop > 6);
  }, [room.id]);
  // 새 글이 오면 맨 아래를 보고 있을 때만 따라 내려갑니다. 칸 크기가 바뀌어도 맨 아래를 지킵니다.
  useLayoutEffect(() => {
    const el = thread.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [lastId]);
  useLayoutEffect(() => {
    const el = thread.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => { if (stick.current) el.scrollTop = el.scrollHeight; });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // 사람이 직접 스크롤한 자리만 기록합니다(처음 맨 아래로 옮긴 것으로 실제 대화의 보던 자리를 덮지 않게).
  const userScroll = useRef(false);
  const onScroll = () => {
    const el = thread.current;
    if (!el) return;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    setScrolled(el.scrollTop > 6);
    if (!userScroll.current || !views || messages.length === 0) return;
    views.setView(room.id, { stick: stick.current && !snap.hasNewer, ...viewportAnchor(el), lastId: lastId || 0 });
  };
  const markUser = () => { userScroll.current = true; };

  return (
    <main className={`main chat-preview${showBar || (flowLine && !flowFolded) ? ' has-notice' : ''}`} aria-label={t('chat.preview.aria', { kind: roomKind(room) || '', name: title })}>
      {/* 실제 대화와 같은 머리 줄(얼굴 타일 30·제목·부제·도구 묶음): 칸을 눌러 실제 대화가 되어도 자리가 움직이지 않아요.
          미리보기에서 쓰지 않는 도구는 자리만 지켜요(누르면 칸이 실제 대화가 되고 그다음에 써요). */}
      <RoomHeader preview spaceName={spaceName} snap={snap} user={user} online={online} scrolled={scrolled} aiOn={aiOn} infoOn={infoOn} aiDot={false}
        info={info || { id: room.id, joined: !!me, archived: room.archived, dm: room.dm, createdBy: room.createdBy, unread: 0, ...(snap.prefs || {}) }}
        onPanel={() => onPanel?.()} onRoomAction={NONE} onStage={NONE} onFlowOpen={NONE} onGuideOpen={NONE} onShowBookmarks={NONE}
        onSearch={me ? NONE : undefined} onToast={NONE} flowLine={flowFolded ? flowLine : null} noticeCount={noticeFolded ? notices.length : 0} onShowNotice={NONE}
        svcCount={svcOn && !room.archived ? svc.bots.length : null} />
      {/* 실제 대화와 같은 진행 줄·공지 줄(누르면 칸이 실제 대화가 되고 그다음에 써요) */}
      {((flowLine && !flowFolded) || showBar) && (
        <div className="preview-strips" inert>
          {flowLine && !flowFolded && <FlowBar line={flowLine} open={false} onToggle={NONE} onCta={NONE} compact={showBar} />}
          {showBar && <NoticeBar list={notices} canPost={false} names={names} me={user.name} onJump={NONE} onUnpin={NONE} onFold={NONE} />}
        </div>
      )}
      <div className="thread" ref={thread} onScroll={onScroll} onWheel={markUser} onKeyDown={markUser} onTouchStart={markUser}>
        <div className="thread-inner">
          {/* 실제 대화와 같은 맨 위 줄(이전 메시지 보기): 칸을 눌러 실제 대화가 되어도 글 목록 높이가 같게 */}
          {snap.hasMore && from === 0 && <div className="older"><button type="button" className="btn text sm" tabIndex={-1}>{t('chat.room.showOlder')}</button></div>}
          {items.length === 0 && !snap.hasMore && <EmptyState title={emptyRoomText({ me }).title} />}
          {drawn.map((it, idx) => {
            if (it.type === 'day') return <div key={it.key} className="day-line"><span>{dayLabel(it.at)}</span></div>;
            if (it.type === 'new') return <div key={it.key} className="new-line"><span>{t('chat.room.newFromHere')}</span></div>;
            if (it.type !== 'msg') return null;
            const replyId = replyTargetId(it.m);
            const quoted = quotable(it.m.kind === 'ai_draft' ? byId.get(it.m.parentId) : replyId ? byId.get(replyId) : undefined);
            // 실제 대화와 같게: 바로 위가 답장하는 원문이면 답장 머리를 한 줄로, 고정한 글 표시는 공지 줄이 없을 때만
            const above = drawn[idx - 1];
            const followsTarget = !!replyId && above?.type !== 'day' && above?.type !== 'new' && above?.m?.id === replyId;
            return <Message key={it.key} followsTarget={followsTarget} m={it.m} grouped={it.grouped} stamp={it.stamp} replyDepth={0} qstate={qstates.get(it.m.id) || null} quoted={quoted} pinned={pinned.has(it.m.id)} pinMark={!showBar} ctx={ctx} />;
          })}
        </div>
      </div>
      {/* 아래 상자: 실제 대화(Room)와 같은 차례(입력칸 위 상태 줄 자리 → 보관 안내 → 입력칸). 입력칸은 실제와 같은 모양(ComposerShell)이라 칸을 눌러도 아래쪽이 움직이지 않아요.
          보관 해제 단추 유무는 실제 칸과 같은 목록 줄(info)·snap 으로. */}
      <div className="dock">
        <div className="status-line" aria-hidden="true" />
        {room.archived && <div className="notice"><div className="notice-text"><b>{t('chat.preview.archived')}</b></div>{me && canArchiveRoom({ createdBy: room.createdBy, canArchive: info?.canArchive ?? snap.canArchive }, user) && <button type="button" className="btn" tabIndex={-1}>{t('chat.roomMenu.unarchive')}</button>}</div>}
        {canPost && <ComposerShell draftKey={draftKey} connected={online !== null} botChip={botChip} />}
        {room.dmUnavailable && <p className="hint" role="status">{t('chat.threadPanel.dmUnavailable')}</p>}
      </div>
    </main>
  );
}

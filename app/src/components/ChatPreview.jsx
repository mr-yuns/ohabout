import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { canArchiveRoom } from '../lib/roomExit.js';
import Message from './Message.jsx';
import { EmptyRoom, MissedStrip, NoticeBar, RoomHeader } from './Room.jsx';
import { keepBottom, viewportAnchor } from '../lib/threadAnchor.js';
import { useItemFill } from '../lib/useItemFill.js';
import { ComposerShell } from './Composer.jsx';
import FlowBar from './FlowBar.jsx';
import { dayLabel, dupNameSet, supportsAgentWork } from '../lib/format.js';
import { agentAiOf } from '../lib/agentSettings.js';
import { failedQuestionsOf, pendingQuestionsOf, questionStates } from '../lib/questionStates.js';
import { roomAi } from '../lib/aiBackend.js';
import { useAiLog } from './AiChat.jsx';
import { buildItems, firstFill, previewFloor, quotable, replyTargetId } from '../lib/roomItems.js';
import { blockedRuns, inBlockedRun } from '../lib/blockedRuns.js';
import LockedRun from './LockedRun.jsx';
import { roomFiles } from '../lib/fileSource.js';
import { meIn } from '../lib/members.js';
import { roomKind } from '../../core/roomTerms.mjs';
import { scrollPlan } from '../lib/roomCache.js';
import { isNoticeFolded, loadFolded, noticeList } from '../lib/notice.js';
import { useRoomSvcBots } from '../lib/useServiceBots.js';
import { useShownNames } from '../lib/useMentionHighlights.js';
import { useT } from '../lib/i18n.jsx';

const NONE = () => {};
const EMPTY = [];

// 분할한 대화 화면에서 포커스가 없는 칸: 그 대화의 마지막 모습(방 캐시)을 읽기 전용으로 보입니다.
// 실시간 글은 App 이 캐시에 반영하면 다시 그려집니다. 글을 누르거나 고를 수는 없고(칸을 누르면 그 칸이 포커스가 되어 실제 대화가 열림),
// 스크롤만 됩니다. 보던 자리는 실제 대화와 같은 기록(views)에 남겨, 이 칸을 누르면 같은 자리에서 이어집니다.
// 머리 줄의 내 AI·대화 정보 단추는 이 칸의 옆 칸을 열고 닫습니다(누르는 동안 칸을 포커스로 바꾸지 않음: data-pane-keep, ChatDesk.jsx).
// info: 방 목록의 이 방 한 줄(즐겨찾기·알림 끄기 표시), online: 접속 중인 사람(다이렉트 메시지 부제). 머리 줄은 실제 대화와 같은 부품(RoomHeader).
// spaceName: 실제 대화와 같은 워크스페이스 표시를 쓰려고 받아요.
// 칸을 눌러 실제 대화(Room)가 되어도 머리 줄·글 목록·입력칸·옆 칸이 한 칸도 움직이지 않게, 실제 대화와 같은 부품과 값으로 그려요(App previewChat):
// 공지 줄·진행 줄(누를 수 없음), 새 메시지 줄(marker), 같은 스크롤 자리(scrollPlan), 입력칸 위 상태 줄 자리, 실제와 같은 입력칸(ComposerShell: 초안·봇 칩).
export default function ChatPreview({ snap, user: account, views, linkPreview, title, info = null, online = null, spaceName = '', aiOn = false, infoOn = false, onPanel, draftKey = null, prefScope = null, marker = null, missed = null, flowLine = null, botChip = null, local = null, progress = undefined, askMarks = null }) {
  const { t } = useT();
  const { room, members, messages, me } = snap;
  const user = meIn(account, members); // 이 방에서 보이는 내 이름으로
  const canPost = !!me && !room.archived && !room.dmUnavailable; // Room.jsx 와 같은 조건
  const thread = useRef(null);
  const stick = useRef(true);
  const [openedAt] = useState(() => Date.now());
  const byId = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);
  const items = useMemo(() => buildItems(messages, marker, { nestReplies: false }), [messages, marker]);
  // 긴 방은 끝쪽(보던 글 포함)만 그립니다. 첫 그림은 실제 대화와 같게 화면을 채울 만큼만 그리고 나머지를 나눠 붙여요(lib/useItemFill.js).
  const floor = previewFloor(items, { anchorId: views?.view(room.id)?.anchorId ?? null });
  const { from, to, settle, held } = useItemFill(items, thread, () => firstFill(items, { view: views?.view(room.id) }), floor);
  const cut = to < items.length; // 아래쪽을 아직 다 붙이지 않음: 지금 끝은 맨 아래가 아니에요
  const drawn = from > 0 || cut ? items.slice(from, to) : items;
  const blocked = useMemo(() => blockedRuns(drawn, { of: (it) => it.m }), [items, from, to]); // eslint-disable-line react-hooks/exhaustive-deps
  const dupNames = useMemo(() => dupNameSet(members), [members]);
  // 글 카드도 실제 대화와 같은 값으로 그려요(질문 카드의 [답하기] 줄, 결과 카드, 서비스 봇 진행 카드 등 높이가 같게). 누르는 함수는 자리만 채워요(글 목록은 누를 수 없음).
  const svcOn = user?.features?.serviceBots === true && !!me;
  const svc = useRoomSvcBots(room.id, svcOn);
  const [names, threadNames] = useShownNames(useMemo(() => members.map((m) => m.name), [members]), svc.bots); // 이 방의 사람과 서비스 봇
  const mine = local?.roomId === room.id ? local : null;
  const agentAi = agentAiOf(mine, me);
  const autoFrom = mine?.autoAnswerOn ? mine.autoAnswerFrom || 0 : 0;
  // 이 Mac 에만 있는 값(확인을 기다리는 답·실패한 조사·차례를 기다리는 조사)도 실제 대화와 같게 이 방의 기록에서 봐요. 읽는 동안은 App 이 들고 있던 값(askMarks)
  const inRoom = !!me;
  const log = useAiLog(useMemo(() => (inRoom ? roomAi(room.id) : null), [inRoom, room.id]), { logOnly: true });
  const { pendingQuestions, failedQuestions } = useMemo(() => (log.logLoaded && !log.logFail ? { pendingQuestions: pendingQuestionsOf(log.entries), failedQuestions: failedQuestionsOf(log.entries) } : askMarks || {}), [log.logLoaded, log.logFail, log.entries, askMarks]);
  const queued = (mine?.queuedQuestions || []).join();
  const queuedQuestions = useMemo(() => new Set(queued ? queued.split(',').map(Number) : []), [queued]);
  const qstates = useMemo(() => questionStates(messages, members, progress, !snap.hasNewer, { userId: user.id, autoFrom, pendingQuestions, failedQuestions, queuedQuestions }), [messages, members, progress, snap.hasNewer, user.id, autoFrom, pendingQuestions, failedQuestions, queuedQuestions]);
  const resultTaskIds = useMemo(() => new Set((snap.tasks || []).filter(t => !t.locked && t.status !== 'dropped').map(t => t.id)), [snap.tasks]);
  const ctx = useMemo(() => ({
    svc, statusLine: true, viewOnly: true,
    user, members, names, threadNames, dupNames, canPost, roomId: room.id, roomTitle: room.title, dm: !!room.dm, linkPreview, hasAi: !!me && !!agentAi, canInvestigate: supportsAgentWork(agentAi),
    bookmarkRefs: EMPTY, reminderRefs: EMPTY, resultTaskIds, openedAt, files: roomFiles(room.id),
    onOpenTask: NONE, onToast: NONE, getMsg: (id) => byId.get(id), msgs: () => messages,
    decisionOf: (requestId) => messages.find((x) => x.kind === 'decision' && x.parentId === requestId && !x.deleted) || null, onThread: NONE, onReply: NONE, onReact: NONE, onPin: NONE, onJump: NONE,
    onReinvestigate: me && agentAi && supportsAgentWork(agentAi) && !room.archived ? NONE : null, onCancelQuestion: me ? NONE : null,
    onDm: null, onOpenSource: NONE, onEdit: NONE, onDelete: NONE, onDecide: NONE, onRedraft: NONE, onRetry: NONE, onDiscard: NONE,
    onDecisionWork: me && !room.dm && !room.archived ? NONE : null, onTicket: me ? NONE : null, online: () => online !== null,
  }), [svc, user, members, names, threadNames, dupNames, canPost, room.id, room.title, room.dm, room.archived, me, agentAi, linkPreview, resultTaskIds, openedAt, byId, messages, online]);
  const lastId = messages[messages.length - 1]?.id;
  // 머리 줄·공지 줄·진행 줄: 실제 대화(Room)와 같은 조건
  const notices = useMemo(() => noticeList(snap.pins), [snap.pins]);
  const pinned = useMemo(() => new Set((snap.pins || []).map((p) => p.messageId)), [snap.pins]);
  const noticeFolded = isNoticeFolded(notices, prefScope ? loadFolded(prefScope) : null);
  const showBar = notices.length > 0 && !noticeFolded;
  const flowFolded = !!flowLine && !flowLine.cta && !flowLine.cta2 && !(flowLine.checks > 0);
  const missedOn = !!missed && !room.archived;
  const [scrolled, setScrolled] = useState(false);

  // 처음 보일 때: 실제 대화(Room)와 같은 자리(lib/roomCache.js scrollPlan). 보던 글은 같은 높이에, 새 메시지 줄이 있으면 그 줄, 아니면 맨 아래.
  useLayoutEffect(() => {
    const el = thread.current;
    if (!el) return;
    const view = views?.view(room.id) || null;
    const line = el.querySelector('.new-line');
    const anchor = view?.anchorId != null ? el.querySelector(`[data-mid="${view.anchorId}"]`) : null;
    const plan = scrollPlan(view, { marker, hasLine: !!line, hasAnchor: !!anchor });
    settle(plan === 'anchor' ? { anchorId: view.anchorId, anchorOff: view.anchorOff || 0 } : plan);
    stick.current = !cut && el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    setScrolled(el.scrollTop > 6);
  }, [room.id]);
  // 새 글이 오면 맨 아래를 보고 있을 때만 따라 내려갑니다. 칸 크기가 바뀌거나 글 목록이 늘어나도 맨 아래를 지킵니다.
  useLayoutEffect(() => {
    const el = thread.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [lastId]);
  useLayoutEffect(() => keepBottom(thread.current, () => stick.current), []);
  // 사람이 직접 스크롤한 자리만 기록합니다(처음 맨 아래로 옮긴 것으로 실제 대화의 보던 자리를 덮지 않게).
  const userScroll = useRef(false);
  const onScroll = () => {
    const el = thread.current;
    if (!el) return;
    stick.current = !cut && el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    setScrolled(el.scrollTop > 6);
    if (!userScroll.current || !views || messages.length === 0 || held()) return;
    views.setView(room.id, { stick: stick.current && !snap.hasNewer, ...viewportAnchor(el), lastId: lastId || 0 });
  };
  const markUser = () => { userScroll.current = true; };

  return (
    <main className={`main chat-preview${showBar || missedOn || (flowLine && !flowFolded) ? ' has-notice' : ''}`} aria-label={t('chat.preview.aria', { kind: roomKind(room) || '', name: title })}>
      {/* 실제 대화와 같은 머리 줄(얼굴 타일 30·제목·부제·도구 묶음): 칸을 눌러 실제 대화가 되어도 자리가 움직이지 않아요.
          미리보기에서 쓰지 않는 도구는 자리만 지켜요(누르면 칸이 실제 대화가 되고 그다음에 써요). */}
      <RoomHeader preview spaceName={spaceName} snap={snap} user={user} online={online} scrolled={scrolled} aiOn={aiOn} infoOn={infoOn} aiDot={false}
        info={info || { id: room.id, joined: !!me, archived: room.archived, dm: room.dm, createdBy: room.createdBy, unread: 0, ...(snap.prefs || {}) }}
        onPanel={() => onPanel?.()} onRoomAction={NONE} onStage={NONE} onFlowOpen={NONE} onGuideOpen={NONE} onShowBookmarks={NONE}
        onSearch={me ? NONE : undefined} onToast={NONE} flowLine={flowFolded ? flowLine : null} noticeCount={noticeFolded ? notices.length : 0} onShowNotice={NONE}
        svcCount={svcOn && !room.archived ? svc.bots.length : null} />
      {/* 실제 대화와 같은 진행 줄·공지 줄(누르면 칸이 실제 대화가 되고 그다음에 써요) */}
      {((flowLine && !flowFolded) || showBar || missedOn) && (
        <div className="preview-strips" inert>
          {flowLine && !flowFolded && <FlowBar line={flowLine} open={false} onToggle={NONE} onCta={NONE} compact={showBar || missedOn} />}
          {showBar && <NoticeBar list={notices} members={members} dm={!!room.dm} canPost={false} names={names} me={user.name} onJump={NONE} onUnpin={NONE} onFold={NONE} />}
          {missedOn && <MissedStrip count={missed.count} onSummarize={NONE} onDismiss={NONE} />}
        </div>
      )}
      <div className="thread" ref={thread} onScroll={onScroll} onWheel={markUser} onKeyDown={markUser} onTouchStart={markUser}>
        <div className="thread-inner">
          {/* 실제 대화와 같은 맨 위 줄(이전 메시지 보기): 칸을 눌러 실제 대화가 되어도 글 목록 높이가 같게 */}
          {snap.hasMore && from === 0 && <div className="older"><button type="button" className="btn text sm" tabIndex={-1}>{t('chat.room.showOlder')}</button></div>}
          {items.length === 0 && !snap.hasMore && <EmptyRoom snap={snap} info={info} onInvite={NONE} />}
          {drawn.map((it, idx) => {
            if (it.type === 'day') return <div key={it.key} className="day-line"><span>{dayLabel(it.at)}</span></div>;
            if (it.type === 'new') return <div key={it.key} className="new-line"><span>{t('chat.room.newFromHere')}</span></div>;
            if (it.type === 'locked') return <LockedRun key={it.key} run={it} more={snap.hasMore && items[0] === it} />;
            if (it.type !== 'msg' || inBlockedRun(blocked, it.m.id)) return null; // 이어진 차단한 글은 맨 앞 한 줄로 모아요
            const replyId = replyTargetId(it.m);
            const quoted = quotable(it.m.kind === 'ai_draft' ? byId.get(it.m.parentId) : replyId ? byId.get(replyId) : undefined);
            // 실제 대화와 같게: 바로 위가 답장하는 원문이면 답장 머리를 한 줄로, 고정한 글 표시는 공지 줄이 없을 때만
            const above = drawn[idx - 1];
            const followsTarget = !!replyId && above?.type !== 'day' && above?.type !== 'new' && above?.m?.id === replyId;
            return <Message key={it.key} blockedN={blocked.get(it.m.id)} followsTarget={followsTarget} m={it.m} grouped={it.grouped} stamp={it.stamp} replyDepth={0} qstate={qstates.get(it.m.id) || null} quoted={quoted} pinned={pinned.has(it.m.id)} pinMark={!showBar} ctx={ctx} />;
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

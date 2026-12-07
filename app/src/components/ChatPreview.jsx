import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { canArchiveRoom } from '../lib/roomExit.js';
import Message from './Message.jsx';
import { RoomHeader, viewportAnchor } from './Room.jsx';
import { isNoticeFolded, loadFolded, noticeList } from '../lib/notice.js';
import { EmptyState } from '../ui.jsx';
import { dayLabel, dupNameSet } from '../lib/format.js';
import { buildItems, emptyRoomText, firstWindow, quotable, replyTargetId } from '../lib/roomItems.js';
import { roomFiles } from '../lib/fileSource.js';
import { roomKind } from '../../core/roomTerms.mjs';
import { useT } from '../lib/i18n.jsx';

const NONE = () => {};
const EMPTY_SET = new Set();
const EMPTY = [];

// 분할한 대화 화면에서 포커스가 없는 칸: 그 대화의 마지막 모습(방 캐시)을 읽기 전용으로 보입니다.
// 실시간 글은 App 이 캐시에 반영하면 다시 그려집니다. 글을 누르거나 고를 수는 없고(칸을 누르면 그 칸이 포커스가 되어 실제 대화가 열림),
// 스크롤만 됩니다. 보던 자리는 실제 대화와 같은 기록(views)에 남겨, 이 칸을 누르면 같은 자리에서 이어집니다.
// 머리 줄의 내 AI·대화 정보 단추는 이 칸의 옆 칸을 열고 닫습니다(누르는 동안 칸을 포커스로 바꾸지 않음: data-pane-keep, ChatDesk.jsx).
// info: 방 목록의 이 방 한 줄(즐겨찾기·알림 끄기 표시), online: 접속 중인 사람(다이렉트 메시지 부제). 머리 줄은 실제 대화와 같은 부품(RoomHeader).
// spaceName·prefScope: 실제 대화와 같은 워크스페이스 표시·접은 공지(머리 줄의 '공지 보기' 단추 자리)를 쓰려고 받아요.
export default function ChatPreview({ snap, user, views, linkPreview, title, info = null, online = null, spaceName = '', prefScope = '', aiOn = false, infoOn = false, onPanel }) {
  const { t } = useT();
  const { room, members, messages, me } = snap;
  const canPost = !!me && !room.archived && !room.dmUnavailable; // Room.jsx 와 같은 조건
  const thread = useRef(null);
  const stick = useRef(true);
  const [openedAt] = useState(() => Date.now());
  const byId = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);
  const items = useMemo(() => buildItems(messages, null, { nestReplies: false }), [messages]);
  // 긴 방은 끝쪽(보던 글 포함)만 그립니다(실제 대화의 첫 그림과 같은 기준).
  const from = firstWindow(items, { anchorId: views?.view(room.id)?.anchorId ?? null, limit: 120 });
  const drawn = from > 0 ? items.slice(from) : items;
  const names = useMemo(() => members.map((m) => m.name), [members]);
  const dupNames = useMemo(() => dupNameSet(members), [members]);
  const ctx = useMemo(() => ({
    user, members, names, dupNames, canPost: false, roomId: room.id, dm: !!room.dm, linkPreview, hasAi: false, canInvestigate: false,
    bookmarkRefs: EMPTY, reminderRefs: EMPTY, resultTaskIds: EMPTY_SET, openedAt, files: roomFiles(room.id),
    onOpenTask: NONE, onToast: NONE, getMsg: (id) => byId.get(id), onThread: NONE, onReply: NONE, onReact: NONE, onPin: NONE, onJump: NONE,
    onDm: null, onOpenSource: NONE, onEdit: NONE, onDelete: NONE, onDecide: NONE, onRedraft: NONE, onRetry: NONE, onDiscard: NONE, onTicket: null,
  }), [user, members, names, dupNames, room.id, room.dm, linkPreview, openedAt, byId]);
  const lastId = messages[messages.length - 1]?.id;
  const noticeFolded = useMemo(() => isNoticeFolded(noticeList(snap.pins), loadFolded(prefScope)), [snap.pins, prefScope]);

  // 처음 보일 때: 실제 대화에서 위로 올려 읽던 중이면 그 글을 같은 높이에, 아니면 맨 아래를 보입니다.
  useLayoutEffect(() => {
    const el = thread.current;
    if (!el) return;
    const view = views?.view(room.id) || null;
    const anchor = view && !view.stick && view.anchorId != null ? el.querySelector(`[data-mid="${view.anchorId}"]`) : null;
    if (anchor) {
      el.scrollTop += anchor.getBoundingClientRect().top - el.getBoundingClientRect().top - (view.anchorOff || 0);
      stick.current = false;
    } else {
      el.scrollTop = el.scrollHeight;
      stick.current = true;
    }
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
    if (!userScroll.current || !views || messages.length === 0) return;
    views.setView(room.id, { stick: stick.current && !snap.hasNewer, ...viewportAnchor(el), lastId: lastId || 0 });
  };
  const markUser = () => { userScroll.current = true; };

  return (
    <main className="main chat-preview" aria-label={t('chat.preview.aria', { kind: roomKind(room) || '', name: title })}>
      {/* 실제 대화와 같은 머리 줄(얼굴 타일 30·제목·부제·도구 묶음): 칸을 눌러 실제 대화가 되어도 자리가 움직이지 않아요.
          미리보기에서 쓰지 않는 도구는 자리만 지켜요(누르면 칸이 실제 대화가 되고 그다음에 써요). */}
      <RoomHeader preview spaceName={spaceName} snap={snap} user={user} online={online} scrolled={false} aiOn={aiOn} infoOn={infoOn} aiDot={false}
        info={info || { id: room.id, joined: !!me, archived: room.archived, dm: room.dm, createdBy: room.createdBy, unread: 0, ...(snap.prefs || {}) }}
        onPanel={() => onPanel?.()} onRoomAction={NONE} onStage={NONE} onFlowOpen={NONE} onGuideOpen={NONE} onShowBookmarks={NONE}
        onPopout={me ? NONE : undefined} onSearch={me ? NONE : undefined} noticeFolded={noticeFolded} onShowNotice={NONE} onToast={NONE} />
      <div className="thread" ref={thread} onScroll={onScroll} onWheel={markUser} onKeyDown={markUser} onTouchStart={markUser}>
        <div className="thread-inner">
          {items.length === 0 && !snap.hasMore && <EmptyState title={emptyRoomText({ me }).title} />}
          {drawn.map((it) => {
            if (it.type === 'day') return <div key={it.key} className="day-line"><span>{dayLabel(it.at)}</span></div>;
            if (it.type !== 'msg') return null;
            const replyId = replyTargetId(it.m);
            const quoted = quotable(it.m.kind === 'ai_draft' ? byId.get(it.m.parentId) : replyId ? byId.get(replyId) : undefined);
            return <Message key={it.key} m={it.m} grouped={it.grouped} stamp={it.stamp} replyDepth={0} qstate={null} quoted={quoted} pinned={false} pinMark={false} ctx={ctx} />;
          })}
        </div>
      </div>
      {/* 아래 상자는 실제 칸이 입력칸을 그릴 때만(Room 의 canPost 와 같은 조건). 보관한 채팅·다이렉트 메시지를 쓸 수 없는 채팅은 실제 칸과 같은 안내 줄, 그 밖에 입력칸이 없으면 비워 둬요(누르면 아래쪽이 튀지 않게). 보관 해제 단추 유무는 실제 칸과 같은 목록 줄(info)·snap 으로. */}
      <div className="dock">
        {canPost ? <div className="chat-preview-composer">{t('chat.preview.tap', { kind: roomKind(room) || '' })}</div>
          : room.archived && <div className="notice"><div className="notice-text"><b>{t('chat.preview.archived')}</b></div>{me && canArchiveRoom({ createdBy: room.createdBy, canArchive: info?.canArchive ?? snap.canArchive }, user) && <button type="button" className="btn" tabIndex={-1}>{t('chat.roomMenu.unarchive')}</button>}</div>}
        {room.dmUnavailable && <p className="hint" role="status">{t('chat.threadPanel.dmUnavailable')}</p>}
      </div>
    </main>
  );
}

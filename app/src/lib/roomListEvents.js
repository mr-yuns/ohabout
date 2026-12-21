// 방 목록을 실시간 사건(message.created)으로 바로 고치는 순수 함수(Mac App.jsx 와 폰 MobileApp.jsx 가 같이 써요. 시험: test/roomListEvents.test.mjs).
// 서버 방 목록(ROOMS_SQL 의 unread·mentions·open_requests·ROOM_ACTIVE_AT, LAST_MESSAGES_SQL)과 같은 값이 되도록 같은 규칙을 따라요.
import { mentionsMe } from './mentions.js';
import { bumpsRoom, liveLast } from './roomItems.js';

// 목록 순서: 안내 줄이 아닌 마지막 메시지 시각(activeAt, 서버와 같은 규칙). 예전 서버는 updatedAt.
export const recentAt = (r) => String(r.activeAt ?? r.updatedAt ?? '');
export const byRecent = (a, b) => recentAt(b).localeCompare(recentAt(a));

/**
 * 새 글 사건 하나를 방 목록에 반영한 새 목록을 돌려줘요(바뀔 것이 없으면 받은 목록 그대로).
 *   · 내가 차단한 사람의 글(blockedByViewer): 서버 목록도 그 글을 세지 않고 미리보기·순서에 넣지 않으므로 그대로 둬요.
 *   · 스레드 댓글: 방 본문이 아니라 마지막 글·순서는 그대로고, 내가 따라가는 스레드(원글·댓글을 쓴 사람, 불린 사람)의 남의 댓글만 안 읽음에 더해요.
 *     opts.watching: 그 스레드를 지금 보고 있으면 안 읽음으로 세지 않아요(바로 읽음으로 알리므로).
 *   · 방 본문: 안 읽음·멘션·내게 온 판정 요청·마지막 글·activeAt 을 고치고 최근 순으로 다시 세워요.
 * 목록에 없는 방이면 이 함수로는 알 수 없으니(그대로 돌려줌) 부르는 쪽이 목록을 다시 받아요.
 */
export function applyMessageCreated(list, roomId, data, userId, opts = {}) {
  if (data.threadId) {
    const follows = (data.followers || []).includes(userId) || mentionsMe(data.meta, userId, data.authorId);
    const counts = !data.blockedByViewer && data.authorId !== userId && follows && !opts.watching;
    return counts ? list.map((r) => (r.id === roomId && r.joined ? { ...r, unread: (r.unread || 0) + 1 } : r)) : list;
  }
  if (data.blockedByViewer) return list;
  return list.map((r) => {
    if (r.id !== roomId) return r;
    const mine = data.authorId === userId;
    const counts = r.joined && !mine && !['decision', 'system'].includes(data.kind); // 판정 결과 줄과 안내 줄(AI 지침 바뀜)은 안 읽음으로 세지 않습니다(서버와 같은 규칙).
    return {
      ...r,
      updatedAt: bumpsRoom(data.kind) ? data.createdAt : r.updatedAt, // 안내 줄(들어옴·나감 등)로는 방을 목록 위로 올리지 않습니다.
      ...(bumpsRoom(data.kind) && r.activeAt !== undefined ? { activeAt: data.createdAt } : {}),
      unread: counts ? (r.unread || 0) + 1 : r.unread,
      mentions: counts && mentionsMe(data.meta, userId, data.authorId) ? (r.mentions || 0) + 1 : r.mentions, // 나를 부른 글(방 본문만, 서버와 같은 규칙)
      openRequests: data.kind === 'decision_request' && data.targetUserId === userId ? (r.openRequests || 0) + 1 : r.openRequests,
      last: ['chat', 'question', 'ai_draft', 'ai_note', 'decision'].includes(data.kind)
        ? liveLast(data) // 받아 온 목록과 같은 모양(보는 사람 언어로 다시 그릴 재료 포함, lib/roomItems.js)
        : r.last,
    };
  }).sort(byRecent); // 새 글이 온 방을 위로 올립니다.
}

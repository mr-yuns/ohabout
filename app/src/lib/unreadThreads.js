// 알림 목록의 "새 답글이 있는 스레드": Mac(components/AlertsList.jsx)과 폰(mobile/src/ui/Activity.jsx)이 같은 방 서버 API 를 써요.
// GET /api/my-threads/unread 한 번에 스레드와 원글(앱이 푼 것)이 와요. 스레드마다 따로 묻지 않아요.
// 시험: test/unreadThreads.test.mjs
import { messagePreview } from '../../core/notificationPreview.mjs';

const keyOf = (roomId, threadId) => `${roomId}:${threadId}`;

/**
 * 새 답글이 있는 스레드 목록. hidden: 이 기기에서 숨긴 스레드([{ roomId, threadId }], Mac 의 끊은 표시)는 빼요.
 * → [{ roomId, threadId, unread, lastId, lastAt, body, root, gone, authorName }] (최근 답글 순, 서버 순서 그대로)
 * body 는 불러온 때의 언어로 만든 미리보기(폰 Activity 가 씀), root 는 푼 원글(Mac 은 threadPreview 로 그릴 때마다 지금 언어로 만듦), gone 은 지운 원글(줄의 글은 myThreads.js threadTitle).
 */
export async function loadUnreadThreads(api, { hidden = [] } = {}) {
  const { threads = [] } = await api('GET', '/api/my-threads/unread');
  const off = new Set((hidden || []).map((h) => keyOf(h.roomId, h.threadId)));
  return (Array.isArray(threads) ? threads : []).filter((t) => t && !off.has(keyOf(t.roomId, t.threadId))).map((t) => ({
    roomId: t.roomId, threadId: t.threadId, unread: t.unread || 0, lastId: t.lastId || 0, lastAt: t.lastAt || '',
    body: t.root && !t.root.deleted ? messagePreview(t.root) : '', root: t.root && !t.root.deleted ? t.root : null, gone: !!t.root?.deleted, authorName: t.root?.authorName || '',
  }));
}

/** 스레드 줄의 원글 미리보기를 보는 사람 언어로(언어를 바꾸면 다시 그릴 때 따라감). 원글이 없는 줄은 불러올 때 만든 body. */
export const threadPreview = (item, tr) => (item?.root ? messagePreview(item.root, tr) : item?.body || '');

/**
 * 이 사건이 새 답글 스레드 목록을 바꿀 수 있는지: 읽음·새 답글·답글이나 원글을 지움·원글을 고침·구성원 바뀜·방 목록 바뀜. 방이 있는 사건은 내가 볼 수 있는 방(canSee)의 것만.
 */
export function threadsEvent(m, canSee = () => true) {
  const event = m?.type === 'event' ? m.event : m?.type;
  const roomId = Number(m?.roomId || m?.data?.roomId) || 0;
  if (event === 'rooms.changed') return true;
  const d = m?.data;
  const relevant = event === 'read' || (event === 'message.created' && !!d?.threadId) || ['member.changed', 'room.deleted'].includes(event)
    || (event === 'message.updated' && (d?.deleted ? !!(d.threadId || d.thread) : !!(d?.editedAt && d.thread))); // 서버는 지운 것도 message.updated 로 알려요
  return relevant && (!roomId || canSee(roomId));
}

/**
 * 앞쪽·뒤쪽에서 모두 부르는 간격 제한(throttle): 처음 사건은 바로, 그 뒤 ms 안에 온 것은 끝에 한 번으로 모아요.
 * 사건이 끊이지 않아도 ms 마다 한 번은 불러요(뒤로만 미루는 debounce 는 계속 미뤄질 수 있어서). → { run, cancel }
 */
export function throttle(fn, ms, { now = () => Date.now(), set = setTimeout, clear = clearTimeout } = {}) {
  let last = -Infinity;
  let timer = null;
  const fire = () => { timer = null; last = now(); fn(); };
  return {
    run() {
      if (timer) return;
      const wait = last + ms - now();
      if (wait <= 0) fire();
      else timer = set(fire, wait);
    },
    cancel() { if (timer) clear(timer); timer = null; },
  };
}

// 답글은 번호가 오름차순인 연속된 구간으로만 표시합니다.
import { applyThreadEvent } from './roomCache.js';

export const THREAD_PAGE = 80;
const WINDOW = 500;

export function sameThreadView(current, view) {
  return !!current && current.roomId === view.roomId && current.rootId === view.rootId && current.viewId === view.viewId;
}

export function threadPagePath(thread, mode, anchor) {
  const replies = thread.replies || [];
  let cursor;
  if (mode === 'before') cursor = thread.hasMore && replies[0]?.id;
  if (mode === 'after') cursor = thread.hasNewer && replies.at(-1)?.id;
  if ((mode === 'before' || mode === 'after') && !cursor) return null;
  const around = mode === 'open' ? thread.focusId : mode === 'refresh' ? anchor : null;
  const query = cursor ? `${mode}=${cursor}` : around && around !== thread.rootId ? `around=${around}` : 'latest=1';
  return `/api/rooms/${thread.roomId}/threads/${thread.rootId}?${query}&limit=${THREAD_PAGE}`;
}

export function receivedThreadPage(thread, page, mode) {
  const paging = mode === 'before' || mode === 'after';
  const byId = new Map((paging ? thread.replies || [] : []).map(m => [m.id, m]));
  for (const m of page.replies || []) byId.set(m.id, { ...m, ...(byId.get(m.id)?.cid ? { cid: byId.get(m.id).cid } : {}) });
  let replies = [...byId.values()].sort((a,b) => a.id - b.id);
  let hasMore = mode === 'after' ? thread.hasMore : !!page.hasMore;
  let hasNewer = mode === 'before' ? thread.hasNewer : !!page.hasNewer;
  if (paging && replies.length > WINDOW) {
    if (mode === 'before') { replies = replies.slice(0, WINDOW); hasNewer = true; }
    else { replies = replies.slice(-WINDOW); hasMore = true; }
  }
  const { pageEvents = [], late, ...rest } = thread;
  const legacyTruncated = page.hasNewer === undefined && page.root?.thread?.count > replies.length;
  let next = { ...rest, root: page.root, replies, hasMore, hasNewer, legacyTruncated, loadingPage: null, requestId: null, pageError: null, loadError: null };
  if (mode === 'latest') { next.focusId = null; next.nonce = thread.requestId; }
  // HTTP 응답을 기다리던 동안 도착한 삭제·수정·반응이 이전 응답으로 되돌아가지 않게 합니다.
  for (const [event, data] of pageEvents) next = applyThreadEvent(next, event, data);
  return next;
}

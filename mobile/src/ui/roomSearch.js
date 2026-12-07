import { t as tNow } from '@core/i18n/index.mjs';
import { plainPreview } from '@core/notificationPreview.mjs';
import { findQueryMatch } from '../../../app/electron/choseong.mjs';
import { authorOf } from './replyHead.js';

const PAGE_SIZE = 60;
const PAGES_PER_BATCH = 3;

export function findRoomMessageHit(message, query, t = tNow) {
  if (!message || message.blockedByViewer || message.kind === 'system' || message.deleted || message.locked || !Number.isSafeInteger(message.id)) return null;
  const text = plainPreview(message.body).replace(/\s+/g, ' ').trim().normalize('NFC');
  const match = findQueryMatch(text, query);
  if (!match) return null;
  const start = Math.max(0, match.start - 36);
  const end = Math.min(text.length, Math.max(match.end + 32, start + 112));
  return {
    id: message.id,
    bodyRev: message.bodyRev,
    author: message.authorName ? authorOf(message, null, t) : '', // AI 글은 "○○님의 AI"
    createdAt: message.createdAt,
    snippet: (start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : ''),
  };
}

export function refreshRoomSearchHit(hit, changed, query, t = tNow) {
  if (!changed || (!changed.deleted && hit.bodyRev > changed.bodyRev)) return hit;
  return findRoomMessageHit(changed, query, t);
}

/** 검색어는 기기 안에서만 사용합니다. 바뀌거나 닫힌 검색은 다음 페이지를 요청하지 않습니다. */
export async function findRoomMessageBatch(room, { roomId, threadId = null, query, before = null, signal }) {
  const term = query.trim();
  if (!term) return { hits: [], before: null, partial: false };
  const path = `/api/rooms/${roomId}${threadId ? `/threads/${threadId}` : ''}`;
  const hits = [];
  let partial = false;
  let cursor = before;
  for (let page = 0; page < PAGES_PER_BATCH; page++) {
    signal?.throwIfAborted();
    const params = cursor === null ? 'latest=1' : `before=${cursor}`;
    const out = await room.api('GET', `${path}?${params}&limit=${PAGE_SIZE}`);
    signal?.throwIfAborted();
    if (!threadId && out.me === null) {
      throw Object.assign(new Error(tNow('mobile.room.noAccessMsg')), { code: 'not_member' });
    }
    const messages = (threadId ? out.replies : out.messages) || [];
    const newestFirst = messages.slice().reverse();
    if (threadId && cursor === null && out.root) newestFirst.unshift(out.root);
    partial ||= newestFirst.some((message) => message.locked && !message.deleted);
    for (const message of newestFirst) {
      const hit = findRoomMessageHit(message, term);
      if (hit) hits.push(hit);
    }
    if (!out.hasMore) return { hits, before: null, partial };
    const oldest = messages[0]?.id;
    if (!Number.isSafeInteger(oldest) || oldest < 1 || (cursor !== null && oldest >= cursor)) {
      throw Object.assign(new Error(tNow('mobile.roomSearch.window')), { code: 'search_window' });
    }
    cursor = oldest;
  }
  return { hits, before: cursor, partial };
}

import { t as tNow } from '@core/i18n/index.mjs';
import { plainPreview } from '@core/notificationPreview.mjs';
import { periodStart } from '../../../app/src/lib/searchFilters.js';
import { messageText } from '@core/l10n.mjs';
import { findQueryMatch } from '../../../app/electron/choseong.mjs';
import { authorOf } from './replyHead.js';

const PAGE_SIZE = 60;
const PAGES_PER_BATCH = 3;

// 종류 칩(Mac ⌘K 의 질문·판정·파일·AI, electron/searchIndex.mjs filterMatch 와 같은 기준)
const DECISION_KINDS = new Set(['decision', 'decision_request']);
const kindOf = (message) => ({ msgKind: message.kind || '', hasFiles: Array.isArray(message.meta?.files) && message.meta.files.length > 0, authorIsAi: !!message.authorIsAi });
export function kindMatch(hit, kind) {
  if (!kind) return true;
  if (kind === 'question') return hit.msgKind === 'question';
  if (kind === 'decision') return DECISION_KINDS.has(hit.msgKind);
  if (kind === 'file') return !!hit.hasFiles;
  if (kind === 'ai') return !!hit.authorIsAi;
  return true;
}

// query 가 비어 있으면(칩만 고른 찾기, Mac 과 같음) 글마다 맞는 것으로 보고 앞부분을 조각으로 써요.
export function findRoomMessageHit(message, query, t = tNow) {
  if (!message || message.blockedByViewer || message.kind === 'system' || message.deleted || message.locked || !Number.isSafeInteger(message.id)) return null;
  const flat = (body) => plainPreview(body).replace(/\s+/g, ' ').trim().normalize('NFC');
  const stored = flat(message.body);
  const term = String(query || '').trim();
  if (!term) {
    const shown = flat(messageText(message, t)) || stored;
    if (!shown) return null;
    return { id: message.id, bodyRev: message.bodyRev, authorId: message.authorId, author: message.authorName ? authorOf(message, null, t) : '', createdAt: message.createdAt, ...kindOf(message), snippet: shown.length > 112 ? `${shown.slice(0, 112)}…` : shown };
  }
  const found = findQueryMatch(stored, term); // 찾기는 늘 저장된 한국어 본문으로
  if (!found) return null;
  // 조각은 보는 사람 언어의 글(번역 칸·게임 줄, core/l10n.mjs)에서도 찾는 말이 보이면 그 글로, 아니면 저장된 본문으로(찾은 자리를 잃지 않게).
  const shown = messageText(message, t);
  const view = shown === message.body ? null : flat(shown);
  const viewMatch = view ? findQueryMatch(view, term) : null;
  const [text, match] = viewMatch ? [view, viewMatch] : [stored, found];
  const start = Math.max(0, match.start - 36);
  const end = Math.min(text.length, Math.max(match.end + 32, start + 112));
  return {
    id: message.id,
    bodyRev: message.bodyRev,
    authorId: message.authorId,
    author: message.authorName ? authorOf(message, null, t) : '', // AI 글은 "○○님의 AI"
    createdAt: message.createdAt,
    ...kindOf(message),
    snippet: (start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : ''),
  };
}

// 검색 결과와 다음 페이지를 같은 조건으로 거릅니다. 보낸 사람·기간·종류도 기기 밖으로 보내지 않아요.
export function filterRoomHits(hits, authorId, period, now = new Date(), kind = '') {
  const since = periodStart(period, now);
  return hits.filter((hit) => (!authorId || hit.authorId === authorId)
    && (!since || new Date(hit.createdAt).getTime() >= since)
    && kindMatch(hit, kind));
}

export function refreshRoomSearchHit(hit, changed, query, t = tNow) {
  if (!changed || (!changed.deleted && hit.bodyRev > changed.bodyRev)) return hit;
  return findRoomMessageHit(changed, query, t);
}

/** 검색어는 기기 안에서만 사용합니다. 바뀌거나 닫힌 검색은 다음 페이지를 요청하지 않습니다. */
export async function findRoomMessageBatch(room, { roomId, threadId = null, query, before = null, signal, filtered = false }) {
  const term = query.trim();
  if (!term && !filtered) return { hits: [], before: null, partial: false };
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

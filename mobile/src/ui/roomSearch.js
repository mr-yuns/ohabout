import { t as tNow } from '@core/i18n/index.mjs';
import { plainPreview } from '@core/notificationPreview.mjs';
import { periodStart } from '../../../app/src/lib/searchFilters.js';
import { svcNameField } from '@core/botName.mjs';
import { messageText } from '@core/l10n.mjs';
import { findQueryMatch } from '../../../app/electron/choseong.mjs';
import { authorOf } from './replyHead.js';

const PAGE_SIZE = 60;
const PAGES_PER_BATCH = 3;

// 이어 찾기의 속도. 서버는 한 사람을 1분에 600번까지만 받고 Mac 과 폰을 함께 세요. 큰 채널을 쉬지 않고 읽으면 같은 사람의 Mac 에서 메시지 보내기까지 막혀요.
// 처음 BURST 번은 바로, 그 뒤에는 GAP_MS 에 한 번만 물어요(어느 1분에도 40 + 150 = 190번까지).
const BURST = 40;
const GAP_MS = 400;
const BLOCKED_MS = 15_000; // 서버가 막았는데 언제까지인지 모를 때(옛 서버)
const BLOCKED_MAX_MS = 60_000;
const sleepFor = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) { reject(signal.reason); return; }
  const stop = () => { clearTimeout(timer); reject(signal.reason); };
  const timer = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve(); }, ms);
  signal?.addEventListener('abort', stop, { once: true });
});
/** 앱이 가려져 있으면 다시 보일 때까지 기다려요(보지 않는 결과를 찾느라 배터리·데이터를 쓰지 않게) */
const shownAgain = (page, signal) => new Promise((resolve, reject) => {
  if (!page?.hidden) { resolve(); return; }
  const end = () => { page.removeEventListener('visibilitychange', look); signal?.removeEventListener('abort', stop); };
  const look = () => { if (!page.hidden) { end(); resolve(); } };
  const stop = () => { end(); reject(signal.reason); };
  page.addEventListener('visibilitychange', look);
  signal?.addEventListener('abort', stop, { once: true });
});
/** turn(signal): 다음 쪽을 물어도 될 때까지 기다려요 · hold(초): 서버가 막은 동안 아무 찾기도 묻지 않아요 */
export function searchPace({ now = () => performance.now(), sleep = sleepFor, page = () => (typeof document === 'undefined' ? null : document) } = {}) {
  let next = -Infinity; // 고르게 물었을 때 다음 차례(BURST 만큼은 앞당겨 물을 수 있어요)
  let open = -Infinity; // 서버가 다시 받는 때
  return {
    async turn(signal) {
      const at = now();
      next = Math.max(next, at);
      const wait = Math.max(next - (BURST - 1) * GAP_MS, open) - at;
      next += GAP_MS;
      if (wait > 0) await sleep(wait, signal);
      await shownAgain(page(), signal);
    },
    hold(seconds) { open = now() + (seconds > 0 ? Math.min(seconds * 1000, BLOCKED_MAX_MS) : BLOCKED_MS); },
  };
}
const shared = searchPace(); // 채널을 옮기거나 검색어를 바꿔도 함께 세요
async function readPage(room, path, pace, signal) {
  for (;;) {
    await pace.turn(signal);
    signal?.throwIfAborted();
    try { return await room.api('GET', path); } catch (error) {
      if (error?.status !== 429) throw error;
      pace.hold(error.retryAfter);
    }
  }
}

// 종류 칩(Mac ⌘K 의 질문·판정·파일·AI, electron/searchIndex.mjs filterMatch 와 같은 기준)
const DECISION_KINDS = new Set(['decision', 'decision_request']);
const kindOf = (message) => ({ msgKind: message.kind || '', hasFiles: Array.isArray(message.meta?.files) && message.meta.files.length > 0, authorIsAi: !!message.authorIsAi, authorName: message.authorName || '', ...svcNameField(message) });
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

/** 그 사람이 보낸 글인지. 서비스 봇 글은 봇 이름으로 보이므로 주인을 고른 것에는 넣지 않아요(봇 답 칩을 함께 고르면 넣음. Mac 의 filterMatch 와 같게, 정함 178). 홈 찾기도 써요 */
export const sentBy = (h, id, kind) => h.authorId === id && (!h.svcName || kind === 'ai');
// 검색 결과와 다음 페이지를 같은 조건으로 거릅니다. 보낸 사람·기간·종류도 기기 밖으로 보내지 않아요.
export function filterRoomHits(hits, authorId, period, now = new Date(), kind = '') {
  const since = periodStart(period, now);
  return hits.filter((hit) => (!authorId || sentBy(hit, authorId, kind))
    && (!since || new Date(hit.createdAt).getTime() >= since)
    && kindMatch(hit, kind));
}

export function refreshRoomSearchHit(hit, changed, query, t = tNow) {
  if (!changed || (!changed.deleted && hit.bodyRev > changed.bodyRev)) return hit;
  return findRoomMessageHit(changed, query, t);
}

/** 검색어는 기기 안에서만 사용합니다. 바뀌거나 닫힌 검색은 다음 페이지를 요청하지 않습니다. */
export async function findRoomMessageBatch(room, { roomId, threadId = null, query, before = null, signal, filtered = false, pace = shared }) {
  const term = query.trim();
  if (!term && !filtered) return { hits: [], before: null, partial: false, oldestAt: '' };
  const path = `/api/rooms/${roomId}${threadId ? `/threads/${threadId}` : ''}`;
  const hits = [];
  let partial = false;
  let cursor = before;
  let oldestAt = ''; // 여기까지 읽은 글 가운데 가장 오래된 시각(기간 칩보다 앞이면 더 읽지 않아도 돼요)
  for (let page = 0; page < PAGES_PER_BATCH; page++) {
    const params = cursor === null ? 'latest=1' : `before=${cursor}`;
    const out = await readPage(room, `${path}?${params}&limit=${PAGE_SIZE}`, pace, signal);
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
    oldestAt = messages[0]?.createdAt || oldestAt;
    if (!out.hasMore) return { hits, before: null, partial, oldestAt };
    const oldest = messages[0]?.id;
    if (!Number.isSafeInteger(oldest) || oldest < 1 || (cursor !== null && oldest >= cursor)) {
      throw Object.assign(new Error(tNow('mobile.roomSearch.window')), { code: 'search_window' });
    }
    cursor = oldest;
  }
  return { hits, before: cursor, partial, oldestAt };
}

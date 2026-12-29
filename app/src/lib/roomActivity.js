import { pollIsClosed } from '../../core/poll.mjs';
import { gameName } from './gameNames.js';
import { t } from '../../core/i18n/index.mjs';

export function activityShelfItems(messages, now = Date.now()) {
  const items = [];
  for (const message of messages) {
    if (!Number.isSafeInteger(message?.id) || message.id <= 0 || message.locked || message.deleted ||
        message.concealed || message.blockedByViewer) continue;
    const { poll, ladder, game } = message.meta || {};
    const base = { id: message.id, threadId: message.threadId || null };
    if (poll && Array.isArray(poll.options)) {
      const closed = pollIsClosed({ ...poll, ...(message.poll?.closedAt ? { closedAt: message.poll.closedAt } : {}) }, now);
      items.push({ ...base, kind: 'poll', title: poll.question || t('room.activity.poll'), count: poll.options.length, closed });
    } else if (game?.type) {
      // 대화방 게임 카드: 제목은 잠긴 본문에서, 진행 상태는 글에 붙어 온 공개 상태(화면이 보관소의 더 새것으로 바꿔 그림)
      // 돌림판 항목·제비 당첨 이름(잠긴 글자)은 결과 글("라멘 · 3회차")에 써요.
      items.push({
        ...base, kind: 'game', type: game.type, title: game.title || gameName(game.type), game: message.game || null,
        ...(Array.isArray(game.labels) ? { labels: game.labels } : {}), ...(Array.isArray(game.prizes) ? { prizes: game.prizes } : {}),
      });
    } else if (ladder && Array.isArray(ladder.players)) {
      items.push({ ...base, kind: 'ladder', title: ladder.title || t('room.activity.ladder'), count: ladder.players.length });
    }
  }
  return items.sort((a, b) => b.id - a.id);
}

/** 서버가 준 한 쪽 → { messages: 투표·게임(아직 읽지 못한 글도: 읽을 수 있게 되면 투표일 수 있음), before: 다음에 읽을 자리, last: 그 쪽의 가장 새 글, hasMore } */
export function activityShelfPage(page, before = null) {
  const messages = (Array.isArray(page?.messages) ? page.messages : []).filter(message =>
    Number.isSafeInteger(message?.id) && message.id > 0 && (before === null || message.id < before));
  const ids = messages.map(message => message.id);
  const cursor = ids.length ? Math.min(...ids) : null;
  return { messages: messages.filter(message => message.locked || message.meta?.poll || message.meta?.ladder || message.meta?.game),
    before: cursor, last: ids.length ? Math.max(...ids) : null, hasMore: cursor !== null && page.hasMore === true };
}

/** 지금까지 모은 것에 새로 읽은 쪽을 더해요. before 가 null 이면 가장 새 쪽: 전에 읽은 구간과 이어질 때만 합치고, 사이가 비면 그 쪽부터 다시 시작해요 */
export function joinActivityPages(had, page, before = null) {
  if (!had || had.before === null) return page;
  if (before !== null) {
    if (before !== had.before) return had; // 그사이 구간이 바뀐 늦은 답
    return { messages: [...page.messages, ...had.messages], before: page.before, last: had.last, hasMore: page.hasMore };
  }
  if (page.before === null || page.before > had.last) return page;
  return { messages: [...had.messages.filter(message => message.id < page.before), ...page.messages],
    before: Math.min(had.before, page.before), last: Math.max(had.last, page.last), hasMore: page.before <= had.before ? page.hasMore : had.hasMore };
}

/** 실시간으로 고치거나 지운 글을 모아 둔 것에 반영해요 */
export function updateActivity(had, event) {
  const data = event?.event === 'message.updated' ? event.data : null;
  return had && data && had.messages.some(message => message.id === data.id)
    ? { ...had, messages: had.messages.map(message => (message.id === data.id ? data : message)) } : had;
}

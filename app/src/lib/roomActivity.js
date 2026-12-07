import { pollIsClosed } from '../../core/poll.mjs';
import { gameName } from '../../core/games/index.mjs';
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

export function activityShelfPage(page, before = null) {
  const messages = (Array.isArray(page?.messages) ? page.messages : []).filter(message =>
    Number.isSafeInteger(message?.id) && message.id > 0 && (before === null || message.id < before));
  const cursor = messages.length ? Math.min(...messages.map(message => message.id)) : null;
  return { messages, before: cursor, hasMore: cursor !== null && page.hasMore === true };
}

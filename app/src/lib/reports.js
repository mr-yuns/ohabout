import { tTable } from './tTable.js';
import { t as tNow } from '../../core/i18n/index.mjs';
import { messageText } from '../../core/l10n.mjs';

// 이름표는 읽을 때 번역해요(언어를 바꾸면 바로 따라감).
export const REPORT_REASONS = tTable('report.reason', ['harassment', 'spam', 'privacy', 'other']);

export const REPORT_STATES = tTable('report.state', ['new', 'reviewing', 'resolved', 'dismissed']);

export const REPORT_EXCERPT_MAX = 1000;
export const REPORT_NOTE_MAX = 2000;
export const REPORT_CONSENT_VERSION = 1;

export function mayReportMessage(message, me) {
  return me?.moderationReports === true && Number.isSafeInteger(message?.id) && Number.isSafeInteger(message.bodyRev) &&
    Number.isSafeInteger(message.authorId) && message.authorId > 0 && message.authorId !== me.id &&
    !message.deleted && !message.authorDeleted && !message.locked && !message.pending && message.kind !== 'system';
}

// text: [메시지 글 가져오기]가 발췌에 넣는 글. 신고하는 사람이 본 글 그대로예요(번역 칸·게임 줄은 그 사람 언어, core/l10n.mjs).
// 번역 칸은 풀 때 잠긴 text 와 맞는 것만 남으므로(l10nMatches) 본 글과 잠긴 글은 같은 말이에요. 신고 양식에 잠긴 글을 따로 실을 칸은 없어요.
export function messageReport(message, roomId, tr = tNow) {
  return {
    kind: 'message', targetUserId: message.authorId, roomId, messageId: message.id, bodyRev: message.bodyRev,
    name: message.authorName, text: messageText(message, tr) || '',
  };
}

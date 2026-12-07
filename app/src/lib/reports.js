import { tTable } from './tTable.js';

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

export function messageReport(message, roomId) {
  return {
    kind: 'message', targetUserId: message.authorId, roomId, messageId: message.id, bodyRev: message.bodyRev,
    name: message.authorName, text: message.body || '',
  };
}

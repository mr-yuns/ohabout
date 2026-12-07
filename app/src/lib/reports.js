export const REPORT_REASONS = {
  harassment: '괴롭힘·위협',
  spam: '스팸·사기',
  privacy: '개인정보 노출',
  other: '기타',
};

export const REPORT_STATES = {
  new: '접수',
  reviewing: '검토 중',
  resolved: '처리 완료',
  dismissed: '조치 없이 종료',
};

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

import { tTable } from './tTable.js';
import { t as tNow } from '../../core/i18n/index.mjs';
import { messageText } from '../../core/l10n.mjs';

// 이름표는 읽을 때 번역해요(언어를 바꾸면 바로 따라감).
export const REPORT_REASONS = tTable('report.reason', ['harassment', 'spam', 'privacy', 'other']);

export const REPORT_STATES = tTable('report.state', ['new', 'reviewing', 'resolved', 'dismissed']);

/** 신고 하나를 지금 상태로 다시 읽어요(관리자 목록은 번호가 큰 것부터라 바로 위 번호부터 물으면 첫 줄). 이미 정리됐으면 null. */
export async function freshReport(api, id) {
  const page = await api('GET', `/api/admin/reports?before=${id + 1}`);
  return page.items.find((x) => x.id === id) || null;
}
/** 신고한 사람의 이름(없으면 번호, 탈퇴했으면 삭제된 계정). 나에 대한 신고는 서버가 모두 빼고 보내서 ''이고, 화면은 그 줄을 두지 않아요. */
export const reporterText = (item, t) => (item.reporterDeleted ? t('common.deletedAccount') : item.reporterName) || (item.reporterId ? t('report.history.userId', { id: item.reporterId }) : '');
export const noteOf = (report) => report.resolutionNote || '';
/** 앞서 본 신고(base)와 견줘 처리 상태나 메모가 바뀌었는지. 판만 오른 것과, 상대가 탈퇴해 메모가 지워진 것은 처리한 것이 아니에요. */
export const reviewChanged = (base, item) => item.status !== base.status || (!item.targetDeleted && noteOf(item) !== noteOf(base));
/** 부딪힌 뒤의 안내. 다른 관리자가 저장한 것이 내가 고른 것과 같으면 다시 저장하라고 하지 않아요. theirs: { status, note, own: 내가 앞서 저장한 것 } · mine: { status, note }(화면이 이미 닫혔으면 null) */
export function movedText(theirs, mine, t) {
  if (theirs.own) return mine && theirs.note && theirs.note !== mine.note ? t('report.history.theirNote', { note: theirs.note }) : '';
  if (mine && theirs.status === mine.status && (theirs.note || '') === mine.note) return t('report.history.otherSame');
  return [t('report.history.other', { state: REPORT_STATES[theirs.status] }), mine && theirs.note && theirs.note !== mine.note && t('report.history.theirNote', { note: theirs.note })].filter(Boolean).join(' ');
}
/** 저장이 거절된 까닭이 '그사이 바뀜'인지 */
export const reportMoved = (err) => err?.code === 'report_version_changed' || err?.code === 'report_missing';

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

// ---------- 신고를 보는 자리에서 그 사람의 사용 중지(폰·Mac 함께)
// 사용자 관리와 같은 서버 길(POST /api/admin/users/:id)을 쓰고, 할 수 있는지는 서버가 준 canSuspend 만 봐요(옛 서버는 값이 없어 단추를 두지 않아요).

export const canSuspend = (item) => item.canSuspend === true && !item.targetDeleted;
export const suspended = (item) => item.targetStatus === 'disabled';

/** 목록에 있는 그 사람의 신고 모두에 지금 상태를 적어요. 바뀐 것이 없는 줄은 그대로 둬요. */
export const markTarget = (items, userId, targetStatus) => items.map((x) => (x.targetUserId === userId && x.targetStatus !== targetStatus ? { ...x, targetStatus } : x));

/** 서버가 받고 거절한 것인지. 아니면(끊김·시간 초과·서버 오류) 됐는지 알 수 없어요. */
export const refused = (error) => error?.status >= 400 && error.status < 500;
/**
 * 신고를 바꾸는 요청 하나. 답을 받지 못했거나 그사이 바뀌었다고 하면 신고를 다시 읽어요: 보낸 대로 돼 있으면(done) 된 것으로 보고 { changed: true, report } 를 돌려줘요.
 * 아니면 던져요. error.report 는 다시 읽은 신고예요(정리됐으면 null, 읽지 않았거나 읽지 못했으면 undefined).
 */
export async function sendReport(api, item, method, path, body, done) {
  try {
    return await api(method, `/api/admin/reports/${item.id}${path}`, body);
  } catch (error) {
    if (refused(error) && !reportMoved(error)) throw error;
    const report = await freshReport(api, item.id).catch(() => undefined);
    if (report && !reportMoved(error) && done(report)) return { changed: true, report };
    throw Object.assign(error instanceof Error ? error : new Error(String(error)), { report });
  }
}
/**
 * 처리 상태와 메모 저장. me: 저장하는 사람의 번호.
 * 부딪혔어도 다른 관리자가 처리한 것이 아니면(판만 오름, 내가 앞서 저장함) 고친 칸만 새 값 위에 얹어 다시 보내요. 앞서 저장한 내 메모를 못 본 채 다르게 적은 것이면 지우지 않고 던져요.
 */
export async function saveReview(api, item, status, note, me) {
  try {
    return await sendReport(api, item, 'PATCH', '', { status, version: item.version, resolutionNote: note },
      (x) => x.version === item.version + 1 && x.status === status && noteOf(x) === note.trim());
  } catch (err) {
    const fresh = reportMoved(err) && err.report;
    if (!fresh || (reviewChanged(item, fresh) && fresh.reviewerId !== me)) throw err;
    const typed = !fresh.targetDeleted && note !== noteOf(item);
    if (typed && noteOf(fresh) && noteOf(fresh) !== noteOf(item) && noteOf(fresh) !== note.trim()) throw err;
    return saveReview(api, fresh, status === item.status ? fresh.status : status, typed ? note : noteOf(fresh), me);
  }
}

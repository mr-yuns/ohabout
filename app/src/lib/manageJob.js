// 홈의 세션 일괄 보관·삭제 진행(순수 함수, 시험: test/manageJob.test.mjs).
// 메인 프로세스가 처리하는 동안 홈을 떠나거나 세션 목록을 접어도 위쪽 알림 줄 자리에 작은 진행 줄로 보입니다(ManageStrip).
import { getLocale, t } from '../../core/i18n/index.mjs';

const ACTIONS = ['archive', 'unarchive', 'delete'];
const n = (v) => (Number(v) || 0).toLocaleString(getLocale());

/** 진행 줄의 글: "대화 삭제하는 중 1,234/5,000", 멈추는 중이면 "대화 삭제 멈추는 중 1,234/5,000". */
export function manageStripText(job) {
  if (!job) return '';
  const action = ACTIONS.includes(job.action) ? job.action : 'tidy';
  return t(`session.manage.${action}${job.stopping ? 'Stopping' : ''}`, { done: n(job.done), total: n(job.total) });
}

/** 메인의 진행 알림(solo:manage)을 지금 상태에 합칩니다. 끝 알림({ end: true })이면 null. */
export function mergeManage(cur, p) {
  if (!p || p.end) return null;
  return { ...(cur || {}), ...p };
}

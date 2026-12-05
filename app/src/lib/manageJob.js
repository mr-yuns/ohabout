// 홈의 세션 일괄 보관·삭제 진행(순수 함수, 시험: test/manageJob.test.mjs).
// 메인 프로세스가 처리하는 동안 홈을 떠나거나 세션 목록을 접어도 위쪽 알림 줄 자리에 작은 진행 줄로 보입니다(ManageStrip).
const NAME = { archive: '보관', unarchive: '보관 해제', delete: '삭제' };
const n = (v) => (Number(v) || 0).toLocaleString('ko-KR');

/** 진행 줄의 글: "대화 삭제하는 중 1,234/5,000", 멈추는 중이면 "대화 삭제 멈추는 중 1,234/5,000". */
export function manageStripText(job) {
  if (!job) return '';
  return `작업 ${NAME[job.action] || '정리'}${job.stopping ? ' 멈추는 중' : '하는 중'} ${n(job.done)}/${n(job.total)}`;
}

/** 메인의 진행 알림(solo:manage)을 지금 상태에 합칩니다. 끝 알림({ end: true })이면 null. */
export function mergeManage(cur, p) {
  if (!p || p.end) return null;
  return { ...(cur || {}), ...p };
}

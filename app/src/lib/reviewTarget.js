// Codex "/review" 의 검토 대상 고르기(#14): 커밋하지 않은 변경 · 기준 브랜치와 비교 · 특정 커밋(app-server review/start 의 target).
// 브랜치·커밋 목록은 메인이 그 폴더에서 읽기 전용 git 으로 읽습니다(gitInfo.mjs 의 gitRefs). 시험: test/reviewTarget.test.mjs

export const REVIEW_KINDS = [
  { id: 'uncommitted', label: '커밋하지 않은 변경', desc: '스테이징·작업 중·새 파일' },
  { id: 'base', label: '기준 브랜치와 비교', desc: '지금 브랜치에서 바뀐 것' },
  { id: 'commit', label: '특정 커밋', desc: '그 커밋이 바꾼 것' },
];

/** 고른 대상 → 보낼 { body(내 말로 남는 글), target }. 고를 것이 모자라면 null. */
export function reviewRequest(kind, pick = {}) {
  if (kind === 'uncommitted') return { body: '/review 커밋하지 않은 변경', target: { type: 'uncommittedChanges' } };
  if (kind === 'base' && pick.branch) return { body: `/review ${pick.branch} 브랜치와 비교`, target: { type: 'baseBranch', branch: pick.branch } };
  if (kind === 'commit' && pick.sha) {
    const title = String(pick.title || '').trim();
    return { body: `/review 커밋 ${pick.sha.slice(0, 7)}${title ? ` ${title}` : ''}`, target: { type: 'commit', sha: pick.sha, ...(title ? { title } : {}) } };
  }
  return null;
}

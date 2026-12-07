import { t as tNow } from '../../core/i18n/index.mjs';
// Codex "/review" 의 검토 대상 고르기(#14): 커밋하지 않은 변경 · 기준 브랜치와 비교 · 특정 커밋(app-server review/start 의 target). // hangul-ok: phase 4 (text posted as the user's message)
// 브랜치·커밋 목록은 메인이 그 폴더에서 읽기 전용 git 으로 읽습니다(gitInfo.mjs 의 gitRefs). 시험: test/reviewTarget.test.mjs // hangul-ok: phase 4 (text posted as the user's message)

export const REVIEW_KINDS = [
  { id: 'uncommitted', get label() { return tNow('misc.review.uncommitted'); }, get desc() { return tNow('misc.review.uncommittedDesc'); } },
  { id: 'base', get label() { return tNow('misc.review.base'); }, get desc() { return tNow('misc.review.baseDesc'); } },
  { id: 'commit', get label() { return tNow('misc.review.commit'); }, get desc() { return tNow('misc.review.commitDesc'); } },
];

/** 고른 대상 → 보낼 { body(내 말로 남는 글), target }. 고를 것이 모자라면 null. */
export function reviewRequest(kind, pick = {}) {
  if (kind === 'uncommitted') return { body: '/review 커밋하지 않은 변경', target: { type: 'uncommittedChanges' } }; // hangul-ok: phase 4 (text posted as the user's message)
  if (kind === 'base' && pick.branch) return { body: `/review ${pick.branch} 브랜치와 비교`, target: { type: 'baseBranch', branch: pick.branch } }; // hangul-ok: phase 4 (text posted as the user's message)
  if (kind === 'commit' && pick.sha) {
    const title = String(pick.title || '').trim();
    return { body: `/review 커밋 ${pick.sha.slice(0, 7)}${title ? ` ${title}` : ''}`, target: { type: 'commit', sha: pick.sha, ...(title ? { title } : {}) } }; // hangul-ok: phase 4 (text posted as the user's message)
  }
  return null;
}

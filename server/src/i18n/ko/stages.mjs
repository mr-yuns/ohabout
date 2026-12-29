// stages (한국어): 기본 진행 단계·담당 역할의 이름. 값은 electron/stageRoles.mjs 의 표(저장하는 글자)와 같아야 해요(시험이 확인).

export default {
  role: {
    planning: '기획',
    design: '디자인',
    publishing: '퍼블리싱',
    frontend: '프론트',
    backend: '백엔드',
    qa: 'QA',
    other: '기타',
  },
  stage: {
    planningReview: '기획(기술검토 포함)',
    designDecision: '디자인 결정',
    frontendHandoff: '프론트 전달',
    build: '구현',
    verify: '검증·확정',
    investigate: '원인 파악',
    fix: '수정',
    verifyClose: '검증·완료',
    request: '요청 정리',
    work: '업무 진행',
    review: '결과 검토',
    done: '완료',
    planning: '기획',
    design: '디자인',
    publishing: '퍼블리싱',
    backendWork: 'BE 작업',
    frontendWork: 'FE 작업',
    verification: '검증',
  },
};

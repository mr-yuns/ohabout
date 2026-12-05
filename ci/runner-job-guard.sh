#!/bin/bash
# self-hosted Mac 러너의 "job started" 훅입니다. 러너가 작업을 시작하기 전에 실행하고, 0 이 아닌 값으로 끝나면 그 작업은 시작되지 않습니다.
# 이 Mac 은 서명 키와 운영 서버 접속 설정을 가지고 있어서, main 에서 수동 실행한 CI 워크플로의 app-release 작업 말고는 어떤 작업도 받지 않습니다.
# 설정: 러너 폴더의 .env 에 ACTIONS_RUNNER_HOOK_JOB_STARTED=<이 파일의 경로> 를 적고 러너를 다시 시작합니다(ci/install-mac-runner.sh 가 해 줍니다).
# 저장소 체크아웃 안의 파일을 직접 가리키지 말고(작업이 바꿀 수 있음) 러너 밖의 고정된 위치로 복사해 쓰세요.
set -u
EXPECTED_WORKFLOW_REF="mr-yuns/ohabout/.github/workflows/ci.yml@refs/heads/main"
if [ "${GITHUB_EVENT_NAME:-}" = workflow_dispatch ] &&
   [ "${GITHUB_REF:-}" = refs/heads/main ] &&
   [ "${GITHUB_JOB:-}" = app-release ] &&
   [ "${GITHUB_WORKFLOW_REF:-}" = "$EXPECTED_WORKFLOW_REF" ]; then
  exit 0
fi
echo "이 러너는 main 에서 수동 실행한 CI 워크플로의 app-release 작업만 받아요. 거절한 작업: 이벤트=${GITHUB_EVENT_NAME:-?}, ref=${GITHUB_REF:-?}, 작업=${GITHUB_JOB:-?}, 워크플로=${GITHUB_WORKFLOW_REF:-?}" >&2
exit 1

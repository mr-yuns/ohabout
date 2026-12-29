#!/bin/sh
# 바뀐 파일을 보고 어떤 시험을 돌릴지 정합니다(ci.yml·mac.yml 의 changes). 수동 실행이거나 이전 커밋을 알 수 없으면 모두 돕니다.
#   EVENT=<이벤트> BEFORE=<이전 커밋> AFTER=<이번 커밋> sh ci/changes.sh >> "$GITHUB_OUTPUT"
set -eu
ALL=''
if [ "$EVENT" = workflow_dispatch ] || ! git cat-file -e "$BEFORE^{commit}" 2>/dev/null; then ALL=1; fi
FILES=''
[ -n "$ALL" ] || FILES="$(git diff --name-only "$BEFORE" "$AFTER")"
echo "$FILES" >&2
is() { if [ -n "$ALL" ] || echo "$FILES" | grep -Eq "$2"; then echo "$1=true"; else echo "$1=false"; fi; }
CI='\.github/workflows/|ci/(changes\.sh|test-files\.mjs|test-times\.json|test-tmpdir\.mjs|no-real-ai\.mjs)$'
# 서버 시험은 러너 연동 및 업데이트 확인에 쓰는 앱 코드와 의존성이 바뀔 때도 돌립니다.
is server "^(server/|app/(core/|electron/|package(-lock)?\.json$)|ci/(server-(test\.sh|test-app-lock\.mjs|stage\.sh|candidate\.mjs))$|$CI)"
# 서버 이미지 시험: 서버 이미지에 들어가는 파일과 배포 스크립트가 바뀔 때만(시험·문서만 바뀌면 이미지를 만들지 않음)
is server_deploy '^(server/(Dockerfile|\.dockerignore|package\.json|package-lock\.json|deploy\.sh)$|server/src/|ci/server-(stage\.sh|candidate\.mjs)$|\.github/workflows/)'
# 앱 시험: app/ 와 앱 시험 스크립트가 바뀔 때
is app "^(app/|ci/(app-test|mac-packaged-startup)\.sh$|$CI)"
# 폰 앱 시험: 모바일 번들·공유 코드와 연동 시험이 사용하는 서버 또는 워크플로가 바뀔 때
is mobile "^(mobile/|server/|app/core/|app/src/|app/electron/|app/scripts/dependencyNotices\.mjs$|$CI)"

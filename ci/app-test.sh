#!/bin/bash
# 데스크톱 앱을 시험합니다(공개 CI 의 app-part 와 mac.yml 의 mac-part 가 부름). 의존성 설치 + 앱 시험 + 화면 빌드.
#   ci/app-test.sh             모든 시험과 화면 빌드(이 Mac 에서 돌릴 때)
#   ci/app-test.sh mac 1/2     Mac 이 있어야 하는 시험의 두 묶음 가운데 첫째
#   ci/app-test.sh app 3/8     나머지 시험의 여덟 묶음 가운데 셋째(나누는 기준은 ci/test-files.mjs)
# 앱을 묶어 방 서버에 올리는 방법은 server/deploy.md 를 봐 주세요(cd app && npm run release, server/deploy.sh app).
set -euo pipefail
cd "$(dirname "$0")/.."
# 러너는 로그인 셸이 아니라서 node 를 못 찾을 수 있습니다. 흔한 설치 위치를 PATH 에 더합니다.
for d in "$HOME"/.nvm/versions/node/*/bin /opt/homebrew/bin /usr/local/bin; do [ -d "$d" ] && PATH="$d:$PATH"; done
export PATH

# 번역을 끝낸 폴더(app/src)에 새 한글이 들어오면 실패합니다(ci/check-hangul.mjs 의 STRICT_ROOTS). 다른 폴더는 보고만 합니다.
node ci/check-hangul.mjs | tail -1

# 앱 시험은 방 서버를 직접 띄워 확인하므로 서버 쪽 의존성도 설치합니다.
(cd server && npm ci --no-audit --no-fund)
cd app
npm ci --no-audit --no-fund
if [ $# -eq 0 ]; then
  npm test
else
  node --import ../ci/test-tmpdir.mjs ../ci/test-files.mjs "$@"
  # 파일은 Linux 에서 돌고, 그 안에서 Linux 로는 볼 수 없는 하나만 여기서
  [ "$1 $2" != "mac 2/2" ] || node --import ../ci/test-tmpdir.mjs --test --test-name-pattern='봇이 준 글로는 목록의 번호만' test/svcContinue.test.mjs
fi
if [ $# -eq 0 ]; then npx vite build; fi

#!/bin/sh
# 서버 시험(CI 의 server-test). GitHub 호스트 러너(ubuntu-latest)에서 도커로 돌립니다. 다른 작업과 겹쳐도 흔들리지 않게 CPU·메모리를 제한합니다.
#   1. 서버 코드 시험: 운영 이미지와 같은 node:22-alpine 에서 돌립니다(운영과 libc 가 같게).
#   2. 배포·설치 스크립트 시험(deploy·install): bash 와 GNU 도구가 필요하고, 그 스크립트는 운영 서버(호스트)의 bash 로 돌므로 bookworm-slim 에서 돌립니다.
# 실패하면 한 번 더 돌려 봅니다. 두 번째에 통과하면 간헐 실패로 크게 알리고(::warning:: 로 작업 요약에도 남김) 통과(종료 코드 0)로 끝납니다.
# 그래서 배포는 이어가지만, 경고를 보고 첫 실행 로그의 'not ok' 를 찾아 원인을 봐야 합니다. 두 번 다 실패하면 1.
# 이 Mac 에서 돌릴 때: sh ci/server-test.sh (docker 필요). docker 없이 빨리 볼 때는 cd server && npm test.
set -u
ROOT="${GITHUB_WORKSPACE:-$(cd "$(dirname "$0")/.." && pwd)}"
CPUS="${SERVER_TEST_CPUS:-4}"            # 시험 컨테이너가 쓰는 CPU 수
# 배포·설치 스크립트 시험에서 동시에 돌리는 파일 수. 비우면 node --test 의 기본(CPU 수만큼). 시험은 대부분 기다리는 시간이라 2로 줄이면 몇 분씩 길어져서 기본을 씁니다
# (CPU 는 --cpus 로 묶임).
CONCURRENCY="${SERVER_TEST_CONCURRENCY:-}"
CONC_FLAG=""
# 묶음(예: 2/3). CI 는 셋으로 나눠 동시에 돌리고, 비우면 모두 돌립니다(나누는 기준은 ci/test-files.mjs). 배포·설치 스크립트 시험은 첫째 묶음에서만.
SHARD="${SERVER_TEST_SHARD:-1/1}"
[ -n "$CONCURRENCY" ] && CONC_FLAG="--test-concurrency=$CONCURRENCY"

run() { # run <이미지> <시험 명령>
  docker run --rm --user node --cap-drop ALL --security-opt no-new-privileges \
    --cpus "$CPUS" --memory 4g --pids-limit 1000 \
    -v "$ROOT/server:/src:ro" -v "$ROOT/ci:/ci:ro" -v "$ROOT/app:/app:ro" "$1" \
    sh -c "cp -r /src /tmp/server && cp -r /ci /tmp/ci &&
      mkdir -p /tmp/app &&
      cp -r /app/core /app/electron /app/package.json /app/package-lock.json /tmp/app &&
      mkdir -p /tmp/app/src && cp -r /app/src/lib /app/src/whats-new.md /tmp/app/src &&
      cd /tmp/server && npm ci --no-audit --no-fund >/dev/null && $2"
}
suite() {
  echo "---- 서버 코드 시험 (node:22-alpine, CPU $CPUS)"
  # 러너 연동 시험은 데스크톱 공유 코드를 읽어요. 암호화 의존성만 앱 잠금 파일에서 가져옵니다.
  run node:22-alpine "node /tmp/ci/server-test-app-lock.mjs /tmp/app &&
    npm ci --prefix /tmp/app --ignore-scripts --no-audit --no-fund >/dev/null &&
    node --no-warnings --import ../ci/test-tmpdir.mjs ../ci/test-files.mjs server $SHARD" || return 1
  [ "${SHARD%%/*}" = 1 ] || return 0
  echo "---- 배포·설치 스크립트 시험 (node:22-bookworm-slim, bash)"
  run node:22-bookworm-slim "node --no-warnings --import ../ci/test-tmpdir.mjs --test $CONC_FLAG test/deploy.test.js test/install.test.js" || return 1
}

if suite; then exit 0; fi
echo
echo "======== 서버 시험이 실패했어요. 간헐 실패인지 보려고 한 번 더 돌려요 ========"
echo
if suite; then
  echo
  echo "################################################################################"
  echo "# 주의: 간헐 실패 — 첫 실행은 실패했고, 다시 돌린 실행은 통과했어요."
  echo "# 위쪽 첫 실행 로그에서 'not ok' 를 찾아 어떤 시험이 왜 실패했는지 확인해 주세요."
  echo "# (배포는 이어가지만 이 작업은 경고로 남습니다.)"
  echo "################################################################################"
  echo "::warning title=서버 시험 간헐 실패::첫 실행은 실패했고 다시 돌린 실행은 통과했어요. 첫 실행 로그에서 not ok 를 찾아 원인을 확인해 주세요."
  exit 0
fi
exit 1

#!/bin/bash
# 앱을 묶는 Mac 에 GitHub Actions self-hosted 러너를 설치하고 mr-yuns/ohabout 저장소에 등록합니다(라벨 ohabout-mac, launchd 서비스).
# 그 Mac 에서, 그 Mac 의 사용자 계정으로 한 번 실행합니다.
#   1) GitHub 저장소 Settings → Actions → Runners → New self-hosted runner(macOS, ARM64)에서 등록 토큰을 복사합니다(유효 시간 1시간).
#   2) 토큰을 복사한 채로:  pbpaste | ci/install-mac-runner.sh
# 러너는 이 사용자 계정으로 돕니다(배포 서명 키 ~/.config/ohabout/release-key.pem 과 ~/.config/ohabout/ssh/config 의 ohabout-production 접속을 써야 해서).
# 그래서 main 에 push 할 수 있는 사람은 이 Mac 에서 이 계정으로 명령을 실행할 수 있게 됩니다. docs/ci.md 의 "권한"을 먼저 읽어 주세요.
#   RUNNER_DIR  설치 위치(기본 ~/actions-runner-ohabout)   RUNNER_VERSION  러너 버전(기본: GitHub 의 최신 릴리스)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="mr-yuns/ohabout"
LABEL="ohabout-mac"
DIR="${RUNNER_DIR:-$HOME/actions-runner-ohabout}"
VERSION="${RUNNER_VERSION:-}"
[ "$(uname -s)" = Darwin ] || { echo "macOS 에서만 설치해요." >&2; exit 2; }
[ "$(uname -m)" = arm64 ] || { echo "Apple Silicon Mac 에서만 설치해요(앱을 arm64 로 묶음)." >&2; exit 2; }
read -r TOKEN
[ -n "$TOKEN" ] || { echo "등록 토큰을 표준 입력으로 넘겨 주세요(pbpaste | ci/install-mac-runner.sh)." >&2; exit 2; }
[ ! -e "$DIR/.runner" ] || { echo "이미 등록돼 있어요($DIR). 다시 설치하려면 먼저 제거해 주세요: cd $DIR && ./svc.sh stop && ./svc.sh uninstall && ./config.sh remove --token <제거 토큰>" >&2; exit 1; }

mkdir -p "$DIR"
cd "$DIR"
if [ ! -x ./config.sh ]; then
  if [ -z "$VERSION" ]; then
    VERSION="$(curl -fsSL https://api.github.com/repos/actions/runner/releases/latest | sed -n 's/.*"tag_name": *"v\([0-9.]*\)".*/\1/p' | head -1)"
    [ -n "$VERSION" ] || { echo "러너 최신 버전을 알아내지 못했어요. RUNNER_VERSION=<버전> 을 붙여 다시 실행해 주세요." >&2; exit 1; }
  fi
  TAR="actions-runner-osx-arm64-$VERSION.tar.gz"
  curl -fsSL -o "$TAR" "https://github.com/actions/runner/releases/download/v$VERSION/$TAR"
  tar xzf "$TAR"
  rm -f "$TAR"
fi
./config.sh --unattended --url "https://github.com/$REPO" --token "$TOKEN" \
  --name "ohabout-mac ($(scutil --get ComputerName 2>/dev/null || hostname))" \
  --labels "$LABEL" --work _work --replace
# 작업 시작 훅: main 에서 수동 실행한 CI 의 app-release 말고는 이 Mac 에서 어떤 작업도 돌지 않게 합니다(ci/runner-job-guard.sh, docs/ci.md).
# 저장소 체크아웃은 작업이 바꿀 수 있으므로 러너 밖의 고정된 위치로 복사해 쓰고, 러너의 .env 에 경로를 적습니다. 가드를 고치면 같은 방식으로 다시 복사하고 러너를 다시 시작합니다.
GUARD="$HOME/.config/ohabout/runner-job-guard.sh"
mkdir -p "$(dirname "$GUARD")"
install -m 755 "$SCRIPT_DIR/runner-job-guard.sh" "$GUARD"
grep -v '^ACTIONS_RUNNER_HOOK_JOB_STARTED=' .env > .env.new 2>/dev/null || true
echo "ACTIONS_RUNNER_HOOK_JOB_STARTED=$GUARD" >> .env.new
mv .env.new .env
./svc.sh install
./svc.sh start
sleep 2
./svc.sh status
echo "등록했어요. GitHub 저장소 Settings → Actions → Runners 에 Idle(초록색)로 보이면 됩니다(라벨: self-hosted, macOS, ARM64, $LABEL)."

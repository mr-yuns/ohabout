#!/bin/bash
# 데스크톱 앱을 시험하고(test), 버전을 올려 묶고 서명한 뒤 방 서버에 올립니다(release). 앱을 묶는 Mac 의 GitHub Actions self-hosted 러너(라벨 ohabout-mac)가 실행합니다.
#   ci/app-release.sh test      의존성 설치 + 앱 시험 + 화면 빌드
#   ci/app-release.sh release   버전 정하기 → 묶기·서명(npm run release) → 방 서버에 올리기(server/deploy.sh app) → 태그·릴리스
# 버전: 주·부 번호(예: 1.0)는 app/package.json 에서, 끝자리는 방 서버가 지금 알리는 버전 + 1(1.0.4 → 1.0.5). 주·부 번호를 올리면 그 .0 부터.
# 방 서버가 정상인데 올라간 앱이 아직 없으면(새 서버의 첫 배포) package.json 의 주·부 번호의 .0 부터 시작합니다(1.0.0).
# 서버를 읽지 못하면 짐작하지 않고 멈춥니다(app/scripts/next-version.mjs). 올린 버전은 저장소에 되적지 않습니다.
# 필요한 것(이 Mac): Node 22, 배포 서명 키(~/.config/ohabout/release-key.pem), 방 서버에 붙는 ssh 전용 설정(~/.config/ohabout/ssh/config 의 ohabout-production. docs/ci.md 의 "앱 릴리스 Mac 준비").
# ~/.ssh/config 는 쓰지 않습니다(러너는 백그라운드 서비스라 ~/.ssh 가 데스크톱 폴더를 가리키면 ssh 가 멈춤).
set -euo pipefail
cd "$(dirname "$0")/.."
# 러너는 로그인 셸이 아니라서 node 를 못 찾을 수 있습니다. 흔한 설치 위치를 PATH 에 더합니다.
for d in "$HOME"/.nvm/versions/node/*/bin /opt/homebrew/bin /usr/local/bin; do [ -d "$d" ] && PATH="$d:$PATH"; done
export PATH

# 앱 시험은 방 서버를 직접 띄워 확인하므로 test 에서만 서버 쪽 의존성도 설치합니다(서명하는 Mac 의 release 는 서버 의존성이 필요 없고 설치하지 않음).
[ "${1:-}" = "test" ] && (cd server && npm ci --no-audit --no-fund)
cd app
npm ci --no-audit --no-fund
if [ "${1:-}" = "test" ]; then
  npm test
  npx vite build
  exit 0
fi
[ "${1:-}" = "release" ] || { echo "사용: ci/app-release.sh test|release" >&2; exit 2; }
URL="${ROOM_URL:?ROOM_URL(올린 뒤 상태를 확인할 공개 주소)을 지정해 주세요}"
: "${ROOM_HOST:?ROOM_HOST(~/.config/ohabout/ssh/config 의 호스트 별칭)를 지정해 주세요}"

PKG="$(node -p "require('./package.json').version")"
# 방 서버가 지금 알리는 버전(새 앱처럼 X-Room-Proto 를 붙여 물음). 세 번 시도해서 읽을 수 없으면 NOW 를 비워 두고 next-version 이 멈춥니다.
# 서버가 정상(ok:true)으로 답했는데 appVersion 이 없으면 아직 올라간 앱이 없는 것이라 NOW=none 으로 알립니다.
NOW=""
for i in 1 2 3; do
  BODY="$(curl -fsS -m 8 -H 'X-Room-Proto: 3' "$URL/api/health" || true)"
  NOW="$(printf '%s' "$BODY" | sed -n 's/.*"appVersion":"\([0-9.]*\)".*/\1/p')"
  if [ -z "$NOW" ] && printf '%s' "$BODY" | grep -q '"ok":true'; then NOW="none"; fi
  [ -n "$NOW" ] && break
  sleep 3
done
VERSION="$(node scripts/next-version.mjs "$PKG" "$NOW")"
echo "묶는 Mac: $(scutil --get ComputerName 2>/dev/null || hostname), Node $(node -v)"
echo "내보낼 버전: $VERSION (지금 서버: ${NOW:-읽지 못함}, 커밋 ${GITHUB_SHA:-로컬})"
npm version "$VERSION" --no-git-tag-version --allow-same-version >/dev/null
npm run release
cd ..
ROOM_SSH="${ROOM_SSH:-$PWD/ci/ssh-deploy.sh}" server/deploy.sh app
git checkout -- app/package.json app/package-lock.json 2>/dev/null || true

# 내보낸 버전마다 git 태그(v<버전>)와 GitHub 릴리스(변경 내역)를 남깁니다. 앱을 올린 뒤에 만듭니다(올리기가 실패하면 태그를 남기지 않게).
# 워크플로가 넘겨 주는 토큰(GITHUB_TOKEN, contents: write)으로 GitHub 릴리스 API 를 부르고, 태그는 그 요청이 이번 커밋에 만듭니다.
# 변경 내역은 지난 버전 태그(v<지금 서버 버전>)부터 이번 커밋까지의 커밋 제목입니다. 손으로 내보낼 때(토큰 없음)는 건너뜁니다.
if [ -n "${GITHUB_TOKEN:-}" ] && [ -n "${GITHUB_SHA:-}" ] && [ -n "${GITHUB_REPOSITORY:-}" ]; then
  git fetch --quiet --tags origin 2>/dev/null || true
  PREV=""
  if [ -n "$NOW" ] && [ "$NOW" != "none" ] && git rev-parse -q --verify "refs/tags/v$NOW" >/dev/null; then PREV="v$NOW"; fi
  if [ -n "$PREV" ]; then RANGE="$PREV..$GITHUB_SHA"; else RANGE="-30 $GITHUB_SHA"; fi
  # shellcheck disable=SC2086
  NOTES="$(git log --no-merges --format=%s $RANGE | node app/scripts/release-notes.mjs "$VERSION" "${PREV#v}")"
  BODY="$(node -e 'process.stdout.write(JSON.stringify({ name: `ohabout ${process.argv[1]}`, tag_name: `v${process.argv[1]}`, target_commitish: process.argv[2], body: process.argv[3] }))' "$VERSION" "$GITHUB_SHA" "$NOTES")"
  if curl -fsS -m 20 -X POST -H "Authorization: Bearer $GITHUB_TOKEN" -H 'Accept: application/vnd.github+json' -H 'Content-Type: application/json' --data "$BODY" "${GITHUB_API_URL:-https://api.github.com}/repos/$GITHUB_REPOSITORY/releases" >/dev/null; then
    echo "태그와 릴리스를 만들었어요: v$VERSION"
  else
    echo "앱 $VERSION 은 올라갔지만 태그·릴리스(v$VERSION)를 만들지 못했어요. GitHub 저장소의 Releases 에서 손으로 만들어 주세요." >&2
    exit 1
  fi
fi

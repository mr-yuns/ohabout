#!/bin/sh
# 현재 커밋의 서버를 시험 러너에서만 띄우고 상태를 대조합니다.
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENGINE="${H_STAGE_ENGINE:-docker}"
INSTANCE="ohabout-ci-${GITHUB_RUN_ID:-local}-${GITHUB_RUN_ATTEMPT:-1}-$$"
IMAGE="${1:-localhost/$INSTANCE:test}"
VOLUME="$INSTANCE-data"
built=false
cleanup() {
  "$ENGINE" rm -f -v "$INSTANCE" >/dev/null 2>&1 || true
  "$ENGINE" volume rm "$VOLUME" >/dev/null 2>&1 || true
  if [ "$built" = true ]; then "$ENGINE" image rm "$IMAGE" >/dev/null 2>&1 || true; fi
}
trap cleanup EXIT
trap 'exit 130' HUP INT TERM
if [ "$#" -eq 0 ]; then
  "$ENGINE" build -t "$IMAGE" "$ROOT/server"
  built=true
fi
"$ENGINE" volume create "$VOLUME" >/dev/null
"$ENGINE" run --rm --network none --read-only --user 0 --tmpfs /downloads \
  -v "$VOLUME:/data" "$IMAGE" chown 1000:1000 /data
"$ENGINE" run -d --name "$INSTANCE" --network none --read-only --tmpfs /tmp \
  --tmpfs /downloads -v "$VOLUME:/data" \
  --cap-drop ALL --security-opt no-new-privileges -e ROOM_BACKUP=0 "$IMAGE" >/dev/null
for attempt in $(seq 1 30); do
  if "$ENGINE" exec "$INSTANCE" node --no-warnings src/healthcheck.js >/dev/null 2>&1; then
    echo "시험 서버 상태 검사 통과 · 커밋 ${GITHUB_SHA:-로컬}"
    exit 0
  fi
  sleep 1
done
"$ENGINE" logs --tail 30 "$INSTANCE" >&2
exit 1

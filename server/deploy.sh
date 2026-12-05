#!/bin/bash
# ohabout 방 서버를 서버에 올립니다(이 Mac 에서, 또는 GitHub Actions 에서 실행).
#   server/deploy.sh          방 서버 코드를 올리고 컨테이너를 다시 띄움
#   server/deploy.sh app      앱 파일(server/downloads)만 올림 — 먼저 cd app && npm run release
#
# 환경 변수(ROOM_HOST·ROOM_URL 은 꼭 지정, 나머지는 선택):
#   ROOM_SSH          서버에 명령을 보내는 프로그램(기본 ssh). "$ROOM_SSH" "$ROOM_HOST" '<명령>' 모양으로만 부릅니다.
#   ROOM_HOST         (필수) 접속할 SSH 호스트(~/.ssh/config 의 별칭 또는 user@호스트). CI에서는 배포 서버의 사용자와 주소를 적습니다.
#   ROOM_BASE         서버의 폴더(기본 /srv/ohabout): server(코드)·data·downloads·backups·room.env·tls·push 가 여기 있습니다.
#   ROOM_PORT         서버 안에서 컨테이너가 받는 포트(기본 8768). 컨테이너는 127.0.0.1 에만 묶고 Caddy 가 443 을 이 포트로 넘깁니다.
#   ROOM_URL          (필수) 올린 뒤 상태를 확인할 공개 주소(예: https://chat.example.com)
#   ROOM_HEALTH_WAIT  새 서버가 정상이 되기를 기다리는 시간(초, 기본 30)
#   ROOM_SKIP_ONLINE_COPY=1  돌고 있는 DB 의 사본을 뜨는 단계를 건너뜀(그 단계가 막힐 때만)
#   ROOM_CANDIDATE_ARCHIVE, ROOM_CANDIDATE_IMAGE_ID, ROOM_CANDIDATE_COMMIT  함께 주면 시험한 이미지와 커밋을 그대로 올림
#   ROOM_MOVE_FROM=<옛 폴더>  예전 제품 이름의 폴더(같은 디스크의 절대 경로)에서 ROOM_BASE 로 한 번 옮김. 옛 폴더가 있고 ROOM_BASE 가
#                     없거나 비어 있을 때만 옮기고, 이미 옮겼으면 건너뜁니다(다시 실행해도 됨). 그 폴더의 data 를 쓰는 컨테이너를 찾아
#                     멈추고, DB·열쇠·설정을 복사해 확인한 뒤 폴더를 옮깁니다. 실패하면 폴더를 되돌리고 옛 컨테이너를 다시 띄웁니다.
#   ROOM_RESET_FOR_OHABOUT=1  한 번만 하는 운영 DB 초기화. 옛 컨테이너를 멈춘 뒤 data 전체(DB·첨부·서비스 봇 열쇠)와 room.env·push·tls 를
#                     backups/ohabout-reset-<시각> 에 복사하고 원본과 같은지·DB 가 온전한지 확인한 다음에만 data 를 비우고 새 서버를 띄웁니다.
#                     확인하지 못하면 아무것도 지우지 않고 멈춥니다. 새 서버가 정상이 아니면 그 백업으로 data 를 되돌립니다.
#                     한 번 성공하면 <폴더>/.ohabout-reset-done 을 남겨 다시 초기화하지 않습니다(server/deploy.md "운영 DB 한 번 초기화").
#
# 서버 코드를 올리는 순서(자세한 것과 손으로 되돌리는 방법은 server/deploy.md 의 "백업과 되돌리기"):
#   1. 멈추기 전에 확인: 새 이미지 만들기, 설정(room.env) 확인, 컨테이너 옵션이 받아들여지는지, data 소유자·권한, 디스크 여유,
#      사람·방·글 수 세기, DB 사본 → 여기서 실패하면 아무것도 바꾸지 않고 끝납니다(서비스는 그대로).
#   2. 옛 컨테이너를 멈추고(지우지 않고 이름만 바꿔 둠) DB 를 복사한 뒤 새 컨테이너를 띄웁니다.
#   3. 새 서버의 /api/health 가 정해진 시간 안에 정상이 아니거나 사람·방·글 수가 줄었으면 스스로 되돌립니다:
#      새 컨테이너를 지우고, 새 서버가 DB 를 건드렸으면 DB 를 사본으로 되돌리고, 옛 컨테이너를 다시 띄웁니다.
set -euo pipefail
cd "$(dirname "$0")"
export COPYFILE_DISABLE=1 # macOS 의 부가 파일(._이름)이 함께 올라가지 않게
SSH="${ROOM_SSH:-ssh}"
HOST="${ROOM_HOST:-}"
BASE="${ROOM_BASE:-/srv/ohabout}"
PORT="${ROOM_PORT:-8768}"
URL="${ROOM_URL:-}" # 올린 뒤 상태를 확인할 주소
HEALTH_WAIT="${ROOM_HEALTH_WAIT:-30}"        # 새 서버가 정상이 되기를 기다리는 시간(초)
MOVE_FROM="${ROOM_MOVE_FROM:-}"
if [ -z "$HOST" ] || [ -z "$URL" ]; then
  echo "ROOM_HOST(접속할 SSH 호스트)와 ROOM_URL(올린 뒤 상태를 확인할 공개 주소)을 꼭 지정해 주세요. 예: ROOM_HOST=deploy@chat.example.com ROOM_URL=https://chat.example.com server/deploy.sh" >&2
  exit 1
fi
RESET="${ROOM_RESET_FOR_OHABOUT:-0}"
if [ -n "$MOVE_FROM" ] && { [[ "$MOVE_FROM" != /* ]] || [[ "$MOVE_FROM" =~ [[:space:]] ]] || [ "$MOVE_FROM" = "$BASE" ] || [ "${MOVE_FROM%/}" != "$MOVE_FROM" ]; }; then
  echo "ROOM_MOVE_FROM 은 ROOM_BASE 와 다른, 공백 없는 절대 경로(끝에 / 없이)로 적어 주세요." >&2
  exit 1
fi
if [ "$RESET" != 0 ] && [ "$RESET" != 1 ]; then
  echo "ROOM_RESET_FOR_OHABOUT 는 1(초기화) 이나 0 이어야 해요." >&2
  exit 1
fi
if [ "${1:-}" = "app" ]; then
  [ -f downloads/version.json ] || { echo "먼저 cd app && npm run release 를 실행해 주세요."; exit 1; }
  verified="$(mktemp -d "${TMPDIR:-/tmp}/ohabout-signed-mac.XXXXXXXX")"
  trap 'rm -rf "$verified"' EXIT
  FILE="$(node scripts/stage-signed-mac.mjs downloads "$verified")"
  # ZIP을 임시 경로에 모두 받은 뒤 게시합니다. 서버 배포와 Mac 배포 간에 같은 잠금을 사용합니다.
  printf -v FILE_ARG '%q' "$FILE"
  printf -v DOWNLOAD_ARG '%q' "$BASE/downloads"
  # 서버 폴더가 아직 없으면(예전 폴더를 옮기기 전) 앱 파일만 먼저 올리지 않습니다. 빈 서버 폴더가 생기면 폴더 옮기기를 막기 때문입니다.
  publish='set -eu
    file=$1; downloads=$2
    [ -d "${downloads%/downloads}" ] || { echo "서버 폴더(${downloads%/downloads})가 아직 없어요. 먼저 server/deploy.sh 로 서버를 올려 주세요." >&2; exit 1; }
    mkdir -p "$downloads"
    cd "$downloads"
    stage=$(mktemp -d .publish-XXXXXXXX)
    trap "rm -rf \"$stage\"" EXIT
    tar xf - -C "$stage"
    mv "$stage/$file" "$file"
    mv "$stage/version.json.sig" version.json.sig
    mv "$stage/version.json" version.json
    for old in *-arm64.zip; do
      if [ -f "$old" ] && [ "$old" != "$file" ]; then rm -f "$old"; fi
    done'
  printf -v PUBLISH_ARG '%q' "$publish"
  tar cf - -C "$verified" "$FILE" version.json.sig version.json |
    "$SSH" "$HOST" "flock -n -E 75 -F /run/lock/ohabout-server-deploy.lock bash -c $PUBLISH_ARG -- $FILE_ARG $DOWNLOAD_ARG"
  # 올린 버전을 방 서버가 알리고 있는지 확인합니다. 새 앱처럼 X-Room-Proto 를 붙여 묻습니다(붙이지 않으면 옛 앱으로 보고 버전을 알려 주지 않음).
  WANT="${FILE#*-}"; WANT="${WANT%-arm64.zip}"
  HEALTH="$(curl -fsS -m 8 -H 'X-Room-Proto: 2' "$URL/api/health")" || { echo "올린 뒤 방 서버 상태를 확인하지 못했어요: $URL" >&2; exit 1; }
  GOT="$(printf '%s' "$HEALTH" | sed -n 's/.*"appVersion":"\([^"]*\)".*/\1/p')"
  if [ -n "$WANT" ] && [ "$GOT" = "$WANT" ]; then
    echo "올렸어요. 방 서버가 앱 버전 $WANT 을 알리고 있어요."
  else
    echo "실패: 방 서버가 알리는 앱 버전(${GOT:-없음})이 올린 버전(${WANT:-알 수 없음})과 달라요. 서버의 내려받기 폴더($BASE/downloads)와 version.json 을 확인해 주세요." >&2
    exit 1
  fi
  exit 0
fi
if [[ ! "$HEALTH_WAIT" =~ ^[0-9]+$ ]]; then
  echo "ROOM_HEALTH_WAIT 는 초 단위의 정수여야 해요." >&2
  exit 1
fi
HEALTH_WAIT=$((10#$HEALTH_WAIT))
CANDIDATE_ARCHIVE="${ROOM_CANDIDATE_ARCHIVE:-}"
CANDIDATE_ID="${ROOM_CANDIDATE_IMAGE_ID:-}"
CANDIDATE_COMMIT="${ROOM_CANDIDATE_COMMIT:-}"
if [ -n "$CANDIDATE_ARCHIVE$CANDIDATE_ID$CANDIDATE_COMMIT" ]; then
  if [ ! -f "$CANDIDATE_ARCHIVE" ] || [[ ! "$CANDIDATE_ID" =~ ^sha256:[a-f0-9]{64}$ ]] || [[ ! "$CANDIDATE_COMMIT" =~ ^[a-f0-9]{40}$ ]]; then
    echo "시험 이미지 파일·이미지 ID·커밋을 함께 지정해 주세요." >&2
    exit 1
  fi
fi
sum256() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }
# 시험한 이미지 파일의 해시. 서버가 받은 파일과 비교해 같은 파일인지 확인합니다(이미지 ID 는 Docker 저장 방식에 따라 달라 쓰지 않음).
CANDIDATE_SHA256=""
if [ -n "$CANDIDATE_ARCHIVE" ]; then CANDIDATE_SHA256="$(sum256 "$CANDIDATE_ARCHIVE")"; fi
# 실행마다 별도 폴더에 입력을 올립니다. 호스트 잠금을 얻은 실행만 공용 소스와 Docker 상태를 바꿉니다.
# 입력 폴더 자리: 서버 폴더가 이미 (링크가 아닌 실제 폴더로) 있고 옛 폴더를 옮기지 않으면 그 안(.deploy-input.*)에 둡니다.
# 상위 폴더(예: /srv)는 보통 root 만 쓸 수 있어서, 배포 계정이 쓸 수 있는 서버 폴더 안이 안전합니다.
# 서버 폴더가 아직 없거나 옛 폴더를 옮길 때(ROOM_MOVE_FROM)는 옆(같은 상위 폴더의 .ohabout-deploy-input.*)에 둡니다.
# 잠금을 얻기 전에 서버 폴더를 만들지 않아야 예전 폴더를 그 이름으로 옮길 수 있기 때문입니다(이때는 상위 폴더에 쓸 수 있어야 함).
UPLOAD_ID="$(mktemp -d "${TMPDIR:-/tmp}/ohabout-deploy.XXXXXXXX")"
RUN_ID="${UPLOAD_ID##*.}"
rmdir "$UPLOAD_ID"
printf -v BASE_ARG '%q' "$BASE"
printf -v PARENT_ARG '%q' "$(dirname "$BASE")"
printf -v MOVE_FROM_ARG '%q' "$MOVE_FROM"
STAGED="$("$SSH" "$HOST" "umask 077
if [ -z $MOVE_FROM_ARG ] && [ -d $BASE_ARG ] && [ ! -L $BASE_ARG ]; then s=$BASE_ARG/.deploy-input.$RUN_ID; else mkdir -p $PARENT_ARG && s=$PARENT_ARG/.ohabout-deploy-input.$RUN_ID; fi
mkdir \"\$s\" && mkdir \"\$s/source\" && printf '%s\\n' \"\$s\"")"
[ -n "$STAGED" ] || { echo "배포 입력 폴더를 만들지 못했어요." >&2; exit 1; }
printf -v STAGED_ARG '%q' "$STAGED"
cleanup_upload() { "$SSH" "$HOST" "rm -rf -- $STAGED_ARG" >/dev/null 2>&1 || true; }
trap cleanup_upload EXIT
tar czf - Dockerfile package.json package-lock.json src 2>/dev/null | "$SSH" "$HOST" "tar xzf - -C $STAGED_ARG/source 2>/dev/null"
if [ -n "$CANDIDATE_ARCHIVE" ]; then
  "$SSH" "$HOST" "umask 077; cat > $STAGED_ARG/candidate.tar.gz" < "$CANDIDATE_ARCHIVE"
fi
# 서버에서 확인 → 바꾸기 → (실패하면) 되돌리기를 합니다.
# ROOM_SKIP_ONLINE_COPY=1: 돌고 있는 DB 의 사본을 뜨는 단계를 건너뜁니다(멈춘 뒤의 사본은 그대로 만들고 확인함). 그 단계가 막힐 때만 씁니다.
"$SSH" "$HOST" "if ! command -v flock >/dev/null 2>&1; then
  echo '[배포] 호스트 잠금에 필요한 flock 명령이 없어요.' >&2
  exit 1
fi
BASE=$BASE_ARG STAGED=$STAGED_ARG PORT=$PORT HEALTH_WAIT=$HEALTH_WAIT SKIP_ONLINE_COPY=${ROOM_SKIP_ONLINE_COPY:-0} CANDIDATE_ID=$CANDIDATE_ID CANDIDATE_COMMIT=$CANDIDATE_COMMIT CANDIDATE_SHA256=$CANDIDATE_SHA256 \
  MOVE_FROM=$MOVE_FROM_ARG RESET=$RESET \
  flock -n -E 75 -F /run/lock/ohabout-server-deploy.lock bash -s
result=\$?
if [ \"\$result\" = 75 ]; then
  echo '[배포] 다른 서버 배포가 진행 중이에요. 먼저 실행한 배포가 끝난 뒤 시도해 주세요.' >&2
fi
exit \"\$result\"" <<'REMOTE'
set -euo pipefail
# SSH 출력이 끊겨도 복귀 중 로그 출력 때문에 스크립트가 종료되지 않게 합니다.
trap '' PIPE
IMG=ohabout-server
NAME=ohabout
KEEP_PREV=5                  # 남겨 둘 이전 이미지(:prev-<시각>) 수
KEEP_FAILED=3                # 남겨 둘 실패한 이미지(:failed-<시각>) 수
LOG_KEEP=10                  # data/logs 에 남겨 둘 컨테이너 로그 파일 수
LOG_MAX_BYTES=20000000       # 컨테이너 로그 파일 하나의 크기 상한(뒤쪽 20MB만 남김)
SEQ_BUMP=1000000             # DB 를 사본으로 되돌린 뒤 글·방·공간 번호를 올리는 폭
TS="$(TZ=UTC date +%Y%m%d-%H%M%S)"  # 사본 만료 계산에 쓰는 UTC 이름표. 이미 쓰인 이름이면 번호를 붙입니다.
STAGE="준비"     # 지금 하고 있는 일(실패하면 어디서 멈췄는지 알려 줌)
CUTOVER=0        # 0: 아직 옛 컨테이너를 건드리지 않음, 1: 옛 컨테이너를 멈춘 뒤, 2: 새 서버가 정상인 것을 확인한 뒤
RENAMED_OLD=0    # 1: 옛 컨테이너 이름을 <이름>-old 로 바꾼 뒤
SWAPPED=0        # 1: 새 컨테이너 이름을 $NAME 으로 바꾼 뒤
STARTED=0        # 1: 새 컨테이너를 띄우기 시작한 뒤(이때부터 새 서버가 DB 를 바꿨을 수 있음)
HAD_OLD=0        # 1: 바꾸기 전에 컨테이너가 있었음
ROLLBACK_HELD=0  # DB나 삭제 기록을 확인하지 못하면 예전 컨테이너를 멈춘 채 둠
INTERRUPT=0
MOVED=0          # 1: 이번 실행이 옛 폴더(MOVE_FROM)를 BASE 로 옮김
MOVE_CUR=""      # 옛 폴더의 data 를 쓰는 컨테이너(있을 때만)
MOVE_STOPPED=0   # 1: 폴더를 옮기려고 그 컨테이너를 이번 실행이 멈춤
RESET_DIR=""     # 초기화 전 백업 폴더
RESET_DONE=0     # 1: data 를 비운 뒤(되돌릴 때 RESET_DIR 의 data 로 되돌림)
CUR=""           # 바꾸기 전의 컨테이너 이름(있을 때만)
CUR_DATA=""      # 그 컨테이너가 붙인 data 폴더
LIVE="$BASE"     # data 등이 있는 폴더
OLD_IMAGE=""
BEFORE=""        # 바꾸기 전의 사람·방·글 수
say() { echo "[배포] $*"; }
die() { echo "[배포] 실패: $*" >&2; exit 1; }
check_interrupt() { if [ "$INTERRUPT" -ne 0 ]; then exit "$INTERRUPT"; fi; }
exists() { docker inspect "$1" >/dev/null 2>&1; }
data_mount() { docker inspect --format '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Source}}{{end}}{{end}}' "$1" 2>/dev/null || true; }
# 해시 목록(초기화 전 백업의 SHA256SUMS). 리눅스는 sha256sum, macOS 는 shasum 을 씁니다.
sha_list() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$@"; else shasum -a 256 "$@"; fi; }
# 폴더·파일이 원본과 바이트까지 같은지 봅니다(diff -r).
same_tree() { diff -r "$1" "$2" >/dev/null 2>&1; }
# 옛 컨테이너가 옛 폴더(MOVE_FROM)의 data 를 붙이고 있고 그 폴더를 BASE 로 옮긴 상태면, 옛 컨테이너를 다시 띄우기 전에 폴더를 되돌립니다.
# (이번 실행이 옮긴 경우와, 지난 실행이 옮긴 뒤 멈춘 경우 모두) 되돌리지 못하면 1 을 돌려줍니다.
move_back() {
  [ -n "$MOVE_FROM" ] && [ -n "$CUR" ] && [ "$CUR_DATA" = "$MOVE_FROM/data" ] || return 0
  [ ! -e "$MOVE_FROM" ] || return 0
  if mv "$BASE" "$MOVE_FROM"; then
    MOVED=0
    say "폴더를 원래 자리($MOVE_FROM)로 되돌렸어요."
  else
    say "폴더를 원래 자리($MOVE_FROM)로 되돌리지 못했어요. mv $BASE $MOVE_FROM 뒤에 옛 컨테이너($CUR)를 띄워 주세요."
    return 1
  fi
}
copy_dir() { echo "$LIVE/backups/pre-deploy-$TS"; } # 이번 배포 전의 DB 사본을 두는 곳
manual() {
  local c="${CUR:-$NAME}" copy
  copy="$(copy_dir)"
  echo "[배포] 직접 확인할 명령:"
  echo "    docker ps -a --filter name=$NAME"
  if [ "$RENAMED_OLD" = 1 ] && exists "$CUR-old"; then
    # 옛 컨테이너가 이름이 바뀐 채(<이름>-old) 멈춰 있는 경우
    echo "    docker logs --tail 50 $CUR-old"
    if [ "$ROLLBACK_HELD" = 0 ]; then
      echo "    docker rename $CUR-old $CUR && docker start $CUR   # 폴더와 DB 를 되돌린 뒤에 옛 컨테이너를 원래 이름으로 다시 띄움"
    fi
  else
    echo "    docker logs --tail 50 $c"
    if [ "$ROLLBACK_HELD" = 0 ]; then echo "    docker start $c                          # 옛 컨테이너가 멈춰 있으면"; fi
  fi
  echo "    ls $(dirname "$copy")/                   # 배포 전 DB 사본(pre-deploy-<시각>)"
  if [ -n "$RESET_DIR" ]; then echo "    ls $RESET_DIR/                   # 초기화 전 백업(data·room.env·push·tls, SHA256SUMS)"; fi
  if [ -n "$MOVE_FROM" ]; then echo "    ls -d $MOVE_FROM $BASE           # 옛 폴더를 옮겼는지(옛 컨테이너는 $MOVE_FROM/data 를 붙임)"; fi
  echo "    손으로 되돌리기: server/deploy.md 의 \"되돌리기\"·\"ohabout 전환\" (이미지 $IMG:prev 또는 $IMG:prev-<시각>)"
}
# 컨테이너를 지우기 전에 그 로그를 data/logs/<시각>-<이름표>.log 로 남깁니다(컨테이너를 지우면 docker logs 도 함께 사라짐).
# 한 파일은 뒤쪽 LOG_MAX_BYTES 까지, 파일은 최근 LOG_KEEP 개만 남깁니다. 남기지 못해도 배포는 이어갑니다.
# data 폴더는 새로 만들지 않습니다.
save_logs() { # save_logs <컨테이너> <이름표>
  local c="$1" dir="" out old d
  exists "$c" || return 0
  if [ -d "$LIVE/data" ]; then dir="$LIVE/data/logs"; fi
  [ -n "$dir" ] || { say "주의: data 폴더를 찾지 못해 $c 의 로그를 남기지 못했어요."; return 0; }
  mkdir -p "$dir" 2>/dev/null && chmod 700 "$dir" 2>/dev/null || { say "주의: 로그 폴더($dir)를 만들지 못해 $c 의 로그를 남기지 못했어요."; return 0; }
  out="$dir/$TS-$2.log"
  if docker logs --timestamps "$c" 2>&1 | tail -c "$LOG_MAX_BYTES" > "$out"; then
    chmod 600 "$out" 2>/dev/null || true
    say "컨테이너 $c 의 로그를 남겼어요: $out"
  else
    say "주의: 컨테이너 $c 의 로그를 남기지 못했어요."
  fi
  ls -1 "$dir" 2>/dev/null | grep '\.log$' | sort -r | tail -n +$((LOG_KEEP + 1)) | while read -r old; do rm -f "$dir/$old"; done || true
}
# DB 를 배포 전 사본으로 되돌린 뒤 글·방·공간 번호(sqlite_sequence)를 크게 올립니다. 새 서버가 그사이 만든 글·방의 번호를
# 되돌린 서버가 다시 쓰면, 그 번호를 이미 받아 둔 앱은 새 글을 "열 수 없는 글"로 보고 새 방은 열쇠를 받지 못합니다(server/deploy.md "되돌린 뒤 번호 올리기").
BUMP_JS="/*bump*/ const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(process.env.ROOM_DB || '/data/rooms.db'); db.exec('PRAGMA busy_timeout = 5000'); const n = db.prepare('UPDATE sqlite_sequence SET seq = seq + $SEQ_BUMP').run().changes; db.close(); console.log(n);"
# 실패한 이미지(:failed-<시각>)와 이전 이미지(:prev-<시각>) 태그를 최근 몇 개만 남깁니다. 성공했을 때와 되돌렸을 때 모두 부릅니다.
prune_tags() {
  local kind keep old
  for kind in "prev:$KEEP_PREV" "failed:$KEEP_FAILED"; do
    keep="${kind#*:}"
    docker images --format '{{.Repository}}:{{.Tag}}' "$IMG" 2>/dev/null | grep ":${kind%%:*}-" | sort -r | tail -n +$((keep + 1)) | while read -r old; do docker rmi "$old" >/dev/null 2>&1 || true; done || true
  done
}
# 실제로 띄울 옵션 그대로 컨테이너를 만들어만 둡니다: make_container <이름> <폴더>
# 읽기 전용 루트, 능력 모두 제거, 권한 상승 금지, 메모리·프로세스 수·로그 크기 제한.
# 운영에서 정한 설정(PUBLIC_URL, TRUST_PROXY, ROOM_TLS_CERT, 이슈 연동의 토큰 등)은 <폴더>/room.env 에, 인증서는 <폴더>/tls 에,
# 폰 알림 키(APNs .p8, FCM 서비스 계정 JSON)는 <폴더>/push 에 둡니다(있을 때만 읽기 전용으로 붙임. room.env 의 APNS_KEY_FILE=/push/... 가 가리킴).
extra_args() { # extra_args <폴더>: room.env·tls·push 를 붙이는 옵션을 한 줄에 하나씩 냅니다.
  if [ -f "$1/room.env" ]; then printf '%s\n' --env-file "$1/room.env"; fi
  if [ -d "$1/tls" ]; then printf '%s\n' -v "$1/tls:/tls:ro"; fi
  if [ -d "$1/push" ]; then printf '%s\n' -v "$1/push:/push:ro"; fi
}
make_container() {
  local name="$1" base="$2" extra=() line
  while IFS= read -r line; do extra+=("$line"); done < <(extra_args "$base")
  docker create --name "$name" --restart unless-stopped \
    --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
    --memory 1g --pids-limit 200 ${LOGOPTS[@]+"${LOGOPTS[@]}"} \
    -p "127.0.0.1:$PORT:4610" -v "$base/data:/data" -v "$base/downloads:/downloads:ro" \
    ${extra[@]+"${extra[@]}"} "$IMG:build-$TS" >/dev/null
}
# 새 이미지의 node 로 그 폴더의 DB 를 읽습니다(일회용 컨테이너, 옛 이미지에 기대지 않음): node_run <폴더> <JS>
node_run() {
  docker run --rm --read-only --cap-drop ALL --security-opt no-new-privileges -v "$1/data:/data" "$IMG:build-$TS" node --no-warnings -e "$2"
}
deletion_recovery() { # 이미지를 넘기고, 운영 설정과 같은 파일 경로를 적용합니다.
  local image="$1" mode="$2" line extra=()
  while IFS= read -r line; do extra+=("$line"); done < <(extra_args "$LIVE")
  docker run --rm --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
    -v "$LIVE/data:/data" ${extra[@]+"${extra[@]}"} "$image" node --no-warnings src/recoverAccountDeletions.js "$mode"
}
room_db_files() {
  local dir="$1" name
  for name in rooms.db rooms.db-wal rooms.db-shm rooms.db-journal rooms.db.svc-secret.key rooms.db.svc-secret.key.next; do
    if [ -f "$dir/$name" ]; then printf '%s\n' "$dir/$name"; fi
  done
}
restore_room_db() {
  local copy="$1" failed="$2" file target
  [ -f "$copy/rooms.db" ] || return 1
  mkdir -m 700 "$failed" || return 1
  while IFS= read -r file; do mv "$file" "$failed/" || return 1; done < <(room_db_files "$LIVE/data")
  while IFS= read -r file; do
    target="$LIVE/data/$(basename "$file")"
    cp -p "$file" "$target" && chown 1000:1000 "$target" && chmod 600 "$target" || return 1
  done < <(room_db_files "$copy")
}
# 사람·방·글 수를 "사람 방 글" 한 줄로 냅니다(읽기 전용으로 엶).
# 방을 삭제하면(혼자 남은 구성원의 삭제, 구성원이 없는 방 정리) 방·글 수가 줄므로, 서버가 meta 에 쌓아 둔 "지운 방·글 수"를 더해 셉니다
# (새 서버가 켜지며 구성원이 없는 방을 지워도 "줄었다"로 보지 않게). 그 값이 없는 옛 DB 는 0 으로 봅니다.
COUNT_JS="/*count*/ const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(process.env.ROOM_DB || '/data/rooms.db', { readOnly: true }); const n = (t) => db.prepare('SELECT COUNT(*) AS n FROM ' + t).get().n; const gone = (k) => { try { return Number((db.prepare('SELECT value FROM meta WHERE key = ?').get(k) || {}).value) || 0; } catch (e) { return 0; } }; console.log([n('users'), n('rooms') + gone('deleted_rooms') + gone('reset_rooms'), n('messages') + gone('deleted_room_messages') + gone('reset_messages')].join(' ')); db.close();"
is_counts() { [[ "$1" =~ ^[0-9]+\ [0-9]+\ [0-9]+$ ]]; }
# 켤 때의 정리·전환 대상을 "정리대상방 그방들의글 공개방 지운방누계 정리켜짐" 한 줄로 냅니다(읽기 전용으로 엶. 방 번호·제목은 내지 않음).
#   정리 대상: 1:1 대화가 아니고 보관되지 않았으며 구성원이 0명인 방(서버의 emptyRooms 와 같은 조건). 새 서버가 켜지며 지웁니다(ROOM_PURGE_EMPTY=0 이면 지우지 않음).
#   공개 방: visibility 가 public 인 방(새 서버가 켜지며 초대 전용으로 바꿈).
#   지운 방 누계: 서버가 meta 에 쌓아 둔 deleted_rooms. 정리 켜짐: 이 JS 를 돌린 컨테이너의 ROOM_PURGE_EMPTY 가 0 이 아닌지(새 컨테이너 안에서 돌릴 때만 의미가 있음).
# 표·열이 없는 옛 DB 는 0 으로 봅니다.
PURGE_JS="/*purge*/ const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(process.env.ROOM_DB || '/data/rooms.db', { readOnly: true }); const one = (sql, arg) => { try { return Number(Object.values(db.prepare(sql).get(arg) || {})[0]) || 0; } catch (e) { return 0; } }; const EMPTY = 'FROM rooms r WHERE r.kind != ? AND r.archived = 0 AND NOT EXISTS (SELECT 1 FROM members m WHERE m.room_id = r.id)'; console.log([one('SELECT COUNT(*) ' + EMPTY, 'dm'), one('SELECT COUNT(*) FROM messages WHERE room_id IN (SELECT r.id ' + EMPTY + ')', 'dm'), one('SELECT COUNT(*) FROM rooms WHERE visibility = ?', 'public'), one('SELECT value FROM meta WHERE key = ?', 'deleted_rooms'), process.env.ROOM_PURGE_EMPTY === '0' ? 0 : 1].join(' ')); db.close();"
is_purge() { [[ "$1" =~ ^[0-9]+\ [0-9]+\ [0-9]+\ [0-9]+\ [01]$ ]]; }
# 새 서버가 뜬 뒤에 DB 를 건드렸는지: 배포 전 사본과 지금 파일(rooms.db, rooms.db-wal)이 다르면 건드린 것으로 봅니다.
db_changed() {
  local copy n
  copy="$(copy_dir)"
  [ -f "$copy/rooms.db" ] || return 1
  for n in rooms.db rooms.db-wal rooms.db-journal rooms.db.svc-secret.key rooms.db.svc-secret.key.next; do
    if [ -f "$LIVE/data/$n" ] || [ -f "$copy/$n" ]; then
      cmp -s "$LIVE/data/$n" "$copy/$n" || return 0
    fi
  done
  return 1
}
rollback() {
  local newc="$NAME-new" copy deletion_state=legacy
  # Docker 명령이 이름을 바꾼 뒤 응답 전에 끊겼을 수도 있으므로 실제 컨테이너 이름을 확인합니다.
  if [ "$HAD_OLD" = 1 ] && exists "$CUR-old"; then RENAMED_OLD=1; fi
  if { [ "$HAD_OLD" = 0 ] || [ "$RENAMED_OLD" = 1 ]; } && exists "$NAME"; then SWAPPED=1; fi
  if [ "$SWAPPED" = 1 ]; then newc="$NAME"; fi
  say "'$STAGE' 단계에서 실패했어요. 이전 상태로 되돌려요."
  if exists "$newc"; then
    say "새 컨테이너의 마지막 로그:"
    docker logs --tail 30 "$newc" 2>&1 | sed 's/^/    /' || true
    save_logs "$newc" failed-new
    docker rm -f "$newc" >/dev/null 2>&1 || ROLLBACK_HELD=1
  fi
  if [ "$STARTED" = 1 ] && [ "$HAD_OLD" = 1 ]; then
    deletion_state="$(deletion_recovery "$IMG:build-$TS" --state)" || deletion_state=unknown
    case "$deletion_state" in
      required)
        if [ "$(deletion_recovery "$OLD_IMAGE" --capability 2>/dev/null)" != account-deletion-recovery-v1 ]; then
          say "이전 이미지가 계정 삭제 기록의 복원을 지원하지 않아요. 현재 DB와 삭제 기록을 보존하고 이전 서버를 멈춘 상태로 둬요."
          ROLLBACK_HELD=1
        fi ;;
      legacy) ;;
      *)
        say "계정 삭제 기록을 확인하지 못했어요. 이전 서버 시작을 중지해요."
        ROLLBACK_HELD=1 ;;
    esac
  fi
  # 새 서버는 DB 를 열 때 표·열을 더하고 세션 토큰을 바꿉니다. 거기까지 갔으면 옛 서버가 그 DB 로는 제대로 돌지 못하므로 사본으로 되돌립니다.
  # 새 컨테이너를 띄우기 전에 실패했거나 DB 를 열기 전에 죽었으면(파일이 그대로면) DB 는 건드리지 않습니다.
  copy="$(copy_dir)"
  if [ "$ROLLBACK_HELD" = 0 ] && [ "$RESET_DONE" = 1 ]; then
    # 초기화한 뒤라면 새 서버가 쓴 data 를 옆으로 치우고 초기화 전 백업의 data 를 그대로 되돌립니다.
    if mv "$LIVE/data" "$LIVE/backups/failed-$TS-reset" && cp -Rp "$RESET_DIR/data" "$LIVE/data" && same_tree "$RESET_DIR/data" "$LIVE/data"; then
      RESET_DONE=0
      say "data 를 초기화 전 백업($RESET_DIR/data)으로 되돌렸어요(새 서버가 쓴 data 는 $LIVE/backups/failed-$TS-reset 에 남김)."
    else
      say "data 를 초기화 전 백업으로 되돌리지 못했어요. $RESET_DIR/data 를 $LIVE/data 로 복사한 뒤 옛 컨테이너를 띄워 주세요."
      ROLLBACK_HELD=1
    fi
  fi
  if [ "$ROLLBACK_HELD" = 1 ]; then
    say "현재 DB와 삭제 기록을 보존했어요."
  elif [ "$STARTED" = 1 ] && db_changed; then
    if restore_room_db "$copy" "$LIVE/backups/failed-$TS"; then
      say "DB와 서비스 봇 열쇠를 배포 전 사본으로 되돌렸어요(실패 시점 파일은 $LIVE/backups/failed-$TS 에 남김)."
      # 새 서버가 그사이 쓴 글·방 번호를 옛 서버가 다시 쓰지 않게 번호를 올린 뒤 옛 컨테이너를 띄웁니다.
      if node_run "$LIVE" "$BUMP_JS" >/dev/null 2>&1; then
        say "되돌린 DB 의 글·방·공간 번호를 $SEQ_BUMP 올렸어요(새 서버가 그사이 쓴 번호와 겹치지 않게)."
      else
        say "주의: 되돌린 DB 의 번호를 올리지 못했어요. 옛 서버가 새 서버가 쓴 번호를 다시 쓸 수 있어요. server/deploy.md 의 \"되돌린 뒤 번호 올리기\"를 해 주세요."
        if [ "$deletion_state" = required ]; then ROLLBACK_HELD=1; fi
      fi
    else
      say "DB 를 사본으로 되돌리지 못했어요. $copy 의 DB 파일과 $LIVE/backups/failed-$TS 을 확인해 주세요."
      ROLLBACK_HELD=1
    fi
  else
    say "새 서버가 DB 를 바꾸지 않아 DB 는 그대로 뒀어요."
  fi
  if [ "$ROLLBACK_HELD" = 0 ] && [ "$deletion_state" = required ] && ! deletion_recovery "$OLD_IMAGE" --apply; then
    say "계정 삭제 기록을 다시 적용하지 못했어요. 이전 서버를 멈춘 상태로 둬요."
    ROLLBACK_HELD=1
  fi
  if [ "$HAD_OLD" = 1 ] && [ "$ROLLBACK_HELD" = 0 ]; then
    if [ "$RENAMED_OLD" = 1 ]; then docker rename "$CUR-old" "$CUR" || true; fi
    move_back || ROLLBACK_HELD=1
  fi
  if [ "$HAD_OLD" = 1 ] && [ "$ROLLBACK_HELD" = 0 ]; then
    if docker start "$CUR" >/dev/null; then say "이전 컨테이너($CUR)를 다시 띄웠어요."; else say "이전 컨테이너($CUR)를 다시 띄우지 못했어요. 아래 명령으로 직접 띄워 주세요."; fi
  elif [ "$HAD_OLD" = 0 ]; then
    say "바꾸기 전에 컨테이너가 없어서 다시 띄울 것이 없어요."
  fi
  # 실패한 이미지는 살펴볼 수 있게 :failed-<시각> 으로 남깁니다. :latest 는 성공했을 때만 바꾸므로 그대로입니다.
  docker tag "$IMG:build-$TS" "$IMG:failed-$TS" >/dev/null 2>&1 || true
  docker rmi "$IMG:build-$TS" >/dev/null 2>&1 || true
  prune_tags
  docker ps -a --filter "name=$NAME" --format '{{.Names}} {{.Status}}' || true
  manual
}
on_exit() {
  local code=$?
  trap '' HUP TERM
  trap - EXIT
  set +e
  if [ "$code" -ne 0 ]; then
    if [ "$CUTOVER" = 0 ]; then
      docker rm -f "$NAME-new" >/dev/null 2>&1
      docker rmi "$IMG:build-$TS" >/dev/null 2>&1
      if [ "$MOVED" = 1 ] || [ "$MOVE_STOPPED" = 1 ]; then
        # 폴더 옮기기까지 한 뒤 멈췄으면 폴더를 되돌리고 멈췄던 옛 컨테이너를 다시 띄웁니다.
        [ "$MOVED" = 0 ] || move_back || true
        if [ "$MOVED" = 0 ] && [ "$MOVE_STOPPED" = 1 ] && docker start "$MOVE_CUR" >/dev/null 2>&1; then
          say "'$STAGE' 단계에서 멈췄어요. 폴더를 원래 자리로 되돌리고 옛 컨테이너($MOVE_CUR)를 다시 띄웠어요(옮기기 전 백업은 $MOVE_FROM/backups/pre-move-$TS 에 남김)."
        else
          say "'$STAGE' 단계에서 멈췄어요. 폴더나 옛 컨테이너를 원래대로 되돌리지 못했어요. 아래 명령으로 확인해 주세요."
          manual
        fi
      else
        say "'$STAGE' 단계에서 멈췄어요. 옛 컨테이너는 멈추지 않았고 서비스는 그대로예요(바뀐 것은 room.env·backups·server 폴더뿐이에요)."
      fi
    elif [ "$CUTOVER" = 1 ]; then
      # 닫힌 SSH 출력과 복귀를 분리합니다. 파일을 만들지 못해도 복귀는 진행합니다.
      local log="$LIVE/data/logs/$TS-deploy-rollback.log"
      if (umask 077; mkdir -p "$(dirname "$log")" && : > "$log") && exec 3<"$log"; then
        # 읽기 통로를 먼저 열어 둡니다. 되돌리는 중에 data 나 폴더를 옮겨도(초기화·폴더 옮기기를 되돌림) 같은 기록을 읽습니다.
        rollback > "$log" 2>&1
        cat <&3 || true
        exec 3<&-
      else
        rollback >/dev/null 2>&1
      fi
    else
      say "새 서버는 정상으로 떴고, 그 뒤의 '$STAGE' 단계에서 실패했어요(서비스는 새 서버로 돌고 있어요)."
      manual
    fi
  fi
  exit "$code"
}
trap on_exit EXIT
# 이름 변경 같은 명령의 결과를 기록한 다음 중단합니다. 전환 중이면 EXIT 처리가 이전 서버를 복구합니다.
trap 'INTERRUPT=129' HUP
trap 'INTERRUPT=143' TERM

# ---------- 1. 멈추기 전에 확인 ----------
STAGE="Docker 확인"
command -v docker >/dev/null 2>&1 || die "docker 명령이 없어요."
# 이름표가 겹치지 않게 합니다: 같은 초에 두 번 돌면 이전 이미지 태그(:prev-<시각>)나 DB 사본 폴더가 덮이므로, 이미 쓰인 이름이면 -2, -3 … 을 붙입니다.
TS_BASE="$TS"
TS_SEQ=1
ts_used() {
  local kind
  for kind in prev failed build; do
    if docker image inspect "$IMG:$kind-$TS" >/dev/null 2>&1; then return 0; fi
  done
  if [ -e "$BASE/backups/pre-deploy-$TS" ] || [ -e "$BASE/backups/failed-$TS" ]; then return 0; fi
  return 1
}
while ts_used; do
  TS_SEQ=$((TS_SEQ + 1))
  TS="$TS_BASE-$TS_SEQ"
done

if [ "$RESET" = 1 ] && [ -e "$BASE/.ohabout-reset-done" ]; then
  STAGE="초기화 조건 확인"
  die "이 서버는 이미 한 번 초기화했어요($BASE/.ohabout-reset-done). ROOM_RESET_FOR_OHABOUT 없이 다시 실행해 주세요."
fi
if [ -n "$MOVE_FROM" ]; then
  STAGE="옛 폴더 확인"
  # 옛 폴더의 data 를 붙인 컨테이너를 찾습니다(이름이 아니라 붙인 폴더로 찾음). 폴더를 이미 옮겼어도 컨테이너 설정에는 옛 경로가 남아 있습니다.
  while IFS= read -r c; do
    [ -n "$c" ] || continue
    if [ "$(data_mount "$c")" = "$MOVE_FROM/data" ]; then
      [ -z "$MOVE_CUR" ] || die "옛 폴더($MOVE_FROM/data)를 붙인 컨테이너가 여럿이에요($MOVE_CUR, $c). 하나만 남긴 뒤 다시 실행해 주세요."
      MOVE_CUR="$c"
    fi
  done < <(docker ps -a --format '{{.Names}}')
  [ "$MOVE_CUR" != "$NAME-new" ] && [ "${MOVE_CUR%-old}" = "$MOVE_CUR" ] || die "옛 폴더를 붙인 컨테이너($MOVE_CUR)가 지난 배포가 남긴 것이에요. 확인한 뒤 지우고 다시 실행해 주세요."
  if [ -d "$MOVE_FROM" ] && [ ! -L "$MOVE_FROM" ]; then
    # BASE 가 없거나, 있어도 비어 있을 때만 옮깁니다(지난 실행이 남긴 입력 폴더 .deploy-input.* 는 빈 것으로 봄).
    if [ -e "$BASE" ] && { [ ! -d "$BASE" ] || [ -L "$BASE" ] || [ -n "$(ls -A "$BASE" | grep -v '^\.deploy-input\.' || true)" ]; }; then
      die "옛 폴더($MOVE_FROM)와 서버 폴더($BASE)에 모두 자료가 있어요. 어느 쪽이 실제 서비스인지 확인해 주세요(옮기지 않았어요)."
    fi
    [ -f "$MOVE_FROM/data/rooms.db" ] || die "옛 폴더에 rooms.db 가 없어요($MOVE_FROM/data). 경로를 확인해 주세요."
    [ "$(df -P "$MOVE_FROM" | awk 'NR == 2 {print $6}')" = "$(df -P "$(dirname "$BASE")" | awk 'NR == 2 {print $6}')" ] \
      || die "옛 폴더($MOVE_FROM)와 서버 폴더의 상위 폴더가 다른 디스크에 있어요. 한 번에 이름만 바꿀 수 있는 같은 디스크에서만 옮겨요."
    MOVE_KB="$(du -sk "$MOVE_FROM"/data/rooms.db* | awk '{s += $1} END {print s + 0}')"
    [ "$(df -Pk "$MOVE_FROM" | awk 'NR == 2 {print $4}')" -ge $((MOVE_KB + 102400)) ] || die "옮기기 전 백업에 쓸 디스크 여유가 모자라요."
    if [ -n "$MOVE_CUR" ] && [ "$(docker inspect --format '{{.State.Running}}' "$MOVE_CUR" 2>/dev/null || true)" = true ]; then
      STAGE="옛 컨테이너 멈추기(폴더 옮기기 전)"
      say "폴더를 옮기려고 옛 컨테이너($MOVE_CUR)를 멈춰요."
      MOVE_STOPPED=1
      docker stop -t 10 "$MOVE_CUR" >/dev/null
    fi
    check_interrupt
    STAGE="옮기기 전 백업"
    MOVE_BACKUP="$MOVE_FROM/backups/pre-move-$TS"
    mkdir -p "$MOVE_FROM/backups"
    mkdir -m 700 "$MOVE_BACKUP"
    while IFS= read -r f; do
      cp -p "$f" "$MOVE_BACKUP/"
      cmp -s "$f" "$MOVE_BACKUP/$(basename "$f")" || die "옮기기 전 백업이 원본과 달라요: $f"
    done < <(room_db_files "$MOVE_FROM/data")
    for name in room.env push tls; do
      if [ -e "$MOVE_FROM/$name" ]; then
        cp -Rp "$MOVE_FROM/$name" "$MOVE_BACKUP/$name"
        same_tree "$MOVE_FROM/$name" "$MOVE_BACKUP/$name" || die "옮기기 전 백업이 원본과 달라요: $MOVE_FROM/$name"
      fi
    done
    say "옮기기 전 백업(DB·서비스 봇 열쇠·room.env·push·tls, 원본과 같음을 확인): $MOVE_BACKUP"
    check_interrupt
    STAGE="폴더 옮기기"
    if [ -d "$BASE" ]; then
      rm -rf "$BASE"/.deploy-input.*
      rmdir "$BASE"
    fi
    mv "$MOVE_FROM" "$BASE"
    MOVED=1
    say "옛 폴더를 옮겼어요: $MOVE_FROM → $BASE"
  elif [ -e "$MOVE_FROM" ]; then
    die "ROOM_MOVE_FROM($MOVE_FROM)이 폴더가 아니에요(링크이거나 파일). 확인해 주세요."
  else
    say "옛 폴더($MOVE_FROM)가 없어요. 이미 옮긴 것으로 보고 이어 가요."
  fi
fi

STAGE="지금 컨테이너 확인"
for old in "$NAME-old" ${MOVE_CUR:+"$MOVE_CUR-old"}; do
  if exists "$old"; then die "지난 배포가 남긴 컨테이너 $old 가 있어요. 무엇인지 확인한 뒤 지우고 다시 실행해 주세요: docker rm $old"; fi
done
if exists "$NAME"; then CUR="$NAME"; fi
if [ -n "$MOVE_CUR" ] && [ "$MOVE_CUR" != "$NAME" ]; then
  [ -z "$CUR" ] || die "$NAME 과 옛 폴더를 붙인 $MOVE_CUR 컨테이너가 함께 있어요. 실제 서비스와 데이터 폴더를 확인해 주세요."
  CUR="$MOVE_CUR"
fi
if [ -z "$CUR" ]; then
  # 이름이 다른 옛 서버가 같은 포트로 돌고 있으면(예전 이름으로 만든 서버) 새로 띄우지 않고 알립니다.
  while IFS= read -r c; do
    [ -n "$c" ] && [ "$c" != "$NAME-new" ] || continue
    if docker inspect --format '{{range $p, $b := .HostConfig.PortBindings}}{{range $b}}{{.HostPort}} {{end}}{{end}}' "$c" 2>/dev/null | tr ' ' '\n' | grep -qx "$PORT"; then
      die "다른 컨테이너($c)가 포트 $PORT 로 돌고 있어요. 예전 이름의 서버를 옮기려면 ROOM_MOVE_FROM=<옛 폴더> 를 붙여 다시 실행해 주세요(server/deploy.md \"ohabout 전환\")."
    fi
  done < <(docker ps --format '{{.Names}}')
fi
OLD_RUNNING=0
if [ -n "$CUR" ]; then
  HAD_OLD=1
  OLD_IMAGE="$(docker inspect --format '{{.Image}}' "$CUR")"
  if [ "$(docker inspect --format '{{.State.Running}}' "$CUR" 2>/dev/null || true)" = "true" ]; then OLD_RUNNING=1; fi
fi
docker rm -f "$NAME-new" >/dev/null 2>&1 || true # 지난번에 확인만 하고 남은 것

STAGE="DB 위치 확인"
# 컨테이너가 있는데 DB 가 안 보이면(경로가 다르거나 이 계정이 읽을 수 없음) 사본을 만들 수 없으니 멈춥니다.
if [ "$HAD_OLD" = 1 ] && [ ! -f "$LIVE/data/rooms.db" ]; then
  die "컨테이너($CUR)는 있는데 rooms.db 가 안 보여요($LIVE/data). 사본을 만들 수 없어 멈춰요(경로와 이 계정의 권한을 확인해 주세요)."
fi
# 지금 컨테이너가 실제로 쓰는 data 폴더가 DB 를 찾은 곳과 같은지 봅니다(빈 DB 로 띄우지 않게).
if [ "$HAD_OLD" = 1 ]; then
  DATA_SRC="$(data_mount "$CUR")"
  CUR_DATA="$DATA_SRC"
  # 옛 폴더를 옮긴 뒤라면 옛 컨테이너는 옛 경로($MOVE_FROM/data)를 붙이고 있고, 그 자료는 지금 $LIVE/data 에 있습니다.
  [[ "$DATA_SRC" = "$LIVE/data" || "$DATA_SRC" -ef "$LIVE/data" ]] || { [ -n "$MOVE_FROM" ] && [ "$DATA_SRC" = "$MOVE_FROM/data" ] && [ ! -e "$MOVE_FROM" ]; } || die "지금 컨테이너($CUR)가 쓰는 data 폴더(${DATA_SRC:-알 수 없음})가 DB 를 찾은 곳($LIVE/data)과 달라요. 어느 DB 가 실제로 쓰이는지 확인해 주세요."
fi

mkdir -p "$LIVE/data" "$LIVE/downloads" "$LIVE/backups"
if [ "$RESET" = 1 ]; then
  STAGE="초기화 조건 확인"
  [ -f "$LIVE/data/rooms.db" ] || die "초기화할 DB 가 없어요($LIVE/data/rooms.db). ROOM_RESET_FOR_OHABOUT 없이 실행해 주세요."
  say "이번 배포에서 운영 DB 를 초기화해요(옛 컨테이너를 멈춘 뒤 data 전체를 백업하고 확인한 다음에만 비움)."
fi

STAGE="설정 옮겨 적기"
# 서버 설정은 <폴더>/room.env 한 곳에서 넘깁니다. room.env 가 없으면, 지금 돌고 있는 컨테이너에 따로 넣어 준 환경 변수
# (이미지가 넣는 PATH·NODE_VERSION·PORT 같은 것은 빼고)를 한 번 옮겨 적어서 새 컨테이너에 그대로 넘깁니다. 값은 출력하지 않고 이름만 알립니다.
env_names() { sed -n 's/^\([A-Za-z_][A-Za-z0-9_]*\)=.*/\1/p' | sort -u | tr '\n' ' '; }
CUR_USER_ENV=""
if [ "$HAD_OLD" = 1 ]; then
  CUR_ENV="$(docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$CUR")"
  IMG_ENV="$(docker image inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$OLD_IMAGE" 2>/dev/null || true)"
  CUR_USER_ENV="$(printf '%s\n' "$CUR_ENV" | grep -vxF -f <(printf '%s\n' "$IMG_ENV") | grep -vE '^(PATH|HOME|HOSTNAME|NODE_VERSION|YARN_VERSION)=' | grep -v '^$' || true)"
  # 값에 줄바꿈이 든 것처럼 "이름=값" 한 줄로 적을 수 없는 것이 있으면 멈춥니다.
  if [ -n "$CUR_USER_ENV" ] && printf '%s\n' "$CUR_USER_ENV" | grep -qvE '^[A-Za-z_][A-Za-z0-9_]*='; then
    die "지금 컨테이너($CUR)의 환경 변수 가운데 room.env 에 한 줄로 옮겨 적을 수 없는 값이 있어요. $LIVE/room.env 를 직접 만든 뒤 다시 실행해 주세요(docker inspect $CUR 로 확인)."
  fi
fi
if [ ! -f "$LIVE/room.env" ]; then
  (
    umask 077
    if [ "$HAD_OLD" = 1 ]; then
      echo "# 배포 스크립트가 처음 만든 파일이에요($TS). 그때 돌던 컨테이너($CUR)에 넣어 준 설정을 그대로 옮겨 적었어요."
      echo "# 이제부터 서버 설정은 이 파일에서 고치고 다시 배포합니다(server/deploy.md 의 \"설정\")."
      if [ -n "$CUR_USER_ENV" ]; then printf '%s\n' "$CUR_USER_ENV"; fi
    else
      echo "# 배포 스크립트가 처음 만든 파일이에요($TS). 서버 설정은 이 파일에서 고치고 다시 배포합니다(server/deploy.md 의 \"설정\")."
    fi
  ) > "$LIVE/room.env"
  chmod 600 "$LIVE/room.env"
  say "설정 파일을 만들었어요: $LIVE/room.env (권한 600). 옮겨 적은 설정: $(env_names < "$LIVE/room.env")"
elif [ -n "$CUR_USER_ENV" ]; then
  # room.env 가 이미 있으면 그 파일이 기준입니다. 지금 컨테이너에만 있는 설정은 이번 배포부터 빠지므로 이름을 알려 줍니다.
  MISSING=""
  for name in $(printf '%s\n' "$CUR_USER_ENV" | env_names); do
    grep -q "^$name=" "$LIVE/room.env" || MISSING="$MISSING $name"
  done
  if [ -n "$MISSING" ]; then say "주의: 지금 컨테이너에는 있는데 $LIVE/room.env 에는 없는 설정이 있어요(이번 배포부터 빠져요):$MISSING"; fi
fi

# 사본·복구 경로와 이전/후보 서버가 여는 DB가 달라지면 자동 복구할 수 없어요.
check_deploy_db_path() {
  awk '{ sub(/^[[:blank:]]*/, ""); sub(/\r$/, "") } /^ROOM_DB(=|$)/ && $0 != "ROOM_DB=/data/rooms.db" { exit 1 }'
}
if ! check_deploy_db_path < "$LIVE/room.env" || ! check_deploy_db_path <<<"${CUR_ENV:-}"; then
  die "자동 배포는 ROOM_DB=/data/rooms.db만 지원해요. 다른 경로는 server/deploy.md의 ‘옛 서비스 봇 전환’에서 수동 배포 절차를 확인해 주세요."
fi

STAGE="디스크 여유 확인"
if [ -f "$LIVE/data/rooms.db" ]; then
  DB_KB="$(du -sk "$LIVE"/data/rooms.db* | awk '{s += $1} END {print s + 0}')"
  FREE_KB="$(df -Pk "$LIVE/backups" | awk 'NR == 2 {print $4}')"
  NEED_KB=$((DB_KB * 3 + 204800)) # DB 사본 두 벌(멈추기 전·멈춘 뒤)과 서버가 만드는 오늘 백업, 그리고 200MB
  # 초기화하면 data 전체(첨부 포함)를 한 벌 더 복사합니다.
  if [ "$RESET" = 1 ]; then NEED_KB=$((NEED_KB + $(du -sk "$LIVE/data" | awk '{print $1 + 0}'))); fi
  [ "$FREE_KB" -ge "$NEED_KB" ] || die "디스크 여유가 모자라요(남은 ${FREE_KB}KB, 필요한 ${NEED_KB}KB)."
fi

if [ -n "$CANDIDATE_ID" ]; then
  STAGE="시험 이미지 확인"
  # 이미지 ID 는 Docker 저장 방식에 따라 다릅니다(기존 저장소는 설정 해시, containerd 저장소는 매니페스트 해시).
  # 그래서 ID 대신, 받은 파일이 시험한 파일과 같은지(SHA-256)와 그 파일이 담은 태그·커밋 라벨로 확인합니다.
  sum256() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }
  [ -n "$CANDIDATE_SHA256" ] && [ "$(sum256 "$STAGED/candidate.tar.gz")" = "$CANDIDATE_SHA256" ] || die "받은 이미지 파일이 시험한 파일과 달라요."
  CANDIDATE_REF="ohabout-candidate:$CANDIDATE_COMMIT"
  LOADED="$(docker load < "$STAGED/candidate.tar.gz")"
  printf '%s\n' "$LOADED" | grep -qxF "Loaded image: $CANDIDATE_REF" || die "받은 이미지 파일에 이 커밋을 시험한 이미지($CANDIDATE_REF)가 없어요."
  [ "$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$CANDIDATE_REF")" = "$CANDIDATE_COMMIT" ] ||
    die "받은 이미지의 커밋이 시험 결과와 달라요."
  docker tag "$CANDIDATE_REF" "$IMG:build-$TS"
  say "시험 이미지와 커밋 확인: $CANDIDATE_REF (시험 기록 $CANDIDATE_ID, 파일 SHA-256 ${CANDIDATE_SHA256:0:12}…)"
else
  STAGE="새 이미지 만들기"
  cd "$STAGED/source"
  docker build -q -t "$IMG:build-$TS" . >/dev/null
fi
NEW_IMAGE="$(docker image inspect --format '{{.Id}}' "$IMG:build-$TS")"

STAGE="배포 소스 복사"
mkdir -p "$BASE/server"
cp -R "$STAGED/source/." "$BASE/server/"
check_interrupt

STAGE="권한 맞추기"
# DB·첨부·백업은 컨테이너 계정(uid 1000)만 읽게 합니다. data 아래 전체의 소유자를 맞춥니다(안의 파일이 다른 계정 것이면 새 서버가 DB 를 못 엶).
chown -R 1000:1000 "$LIVE/data"
chmod 700 "$LIVE/data" "$LIVE/backups"
find "$LIVE/data" -maxdepth 1 -type f -name 'rooms.db*' -exec chmod 600 {} +
# 내려받기 폴더는 컨테이너가 읽기만 합니다(읽을 수 있어야 앱 파일을 내줌).
chmod -R u=rwX,go=rX "$LIVE/downloads"
if [ -d "$LIVE/tls" ] && [ -n "$(find "$LIVE/tls" ! -uid 1000 | head -1)" ]; then
  die "$LIVE/tls 의 인증서·키 소유자가 uid 1000 이 아니라 컨테이너가 읽을 수 없어요. chown -R 1000:1000 $LIVE/tls 뒤에 다시 실행해 주세요."
fi
if [ -d "$LIVE/push" ] && [ -n "$(find "$LIVE/push" ! -uid 1000 | head -1)" ]; then
  die "$LIVE/push 의 폰 알림 키 소유자가 uid 1000 이 아니라 컨테이너가 읽을 수 없어요. chown -R 1000:1000 $LIVE/push 뒤에 다시 실행해 주세요."
fi

STAGE="컨테이너 옵션 확인"
# 로그 크기 옵션은 Docker 로그 방식이 json-file·local 일 때만 받습니다. 다른 방식이면 빼고 띄웁니다.
LOGOPTS=()
DRIVER="$(docker info --format '{{.LoggingDriver}}' 2>/dev/null || true)"
case "$DRIVER" in
  json-file|local) LOGOPTS=(--log-opt max-size=10m --log-opt max-file=5) ;;
  *) say "Docker 로그 방식이 '${DRIVER:-알 수 없음}' 이라 로그 크기 옵션(--log-opt)은 빼고 띄워요. 로그 크기는 그 로그 방식의 설정으로 제한해 주세요." ;;
esac

STAGE="설정 확인"
# 새 이미지로 설정만 확인합니다(잘못 적은 환경 변수, 읽을 수 없는 인증서). DB 는 열지 않습니다.
CHECK_EXTRA=()
while IFS= read -r line; do CHECK_EXTRA+=("$line"); done < <(extra_args "$LIVE")
docker run --rm --read-only --cap-drop ALL --security-opt no-new-privileges \
  ${CHECK_EXTRA[@]+"${CHECK_EXTRA[@]}"} "$IMG:build-$TS" node --no-warnings src/server.js --check

if grep -Eq '^[[:blank:]]*ROOM_ACCOUNT_DELETION=1[[:space:]]*$' "$LIVE/room.env" && [ "$HAD_OLD" = 1 ]; then
  STAGE="계정 삭제 복귀 기능 확인"
  [ "$(deletion_recovery "$OLD_IMAGE" --capability 2>/dev/null)" = account-deletion-recovery-v1 ] \
    || die "이전 이미지가 계정 삭제 기록의 복원을 지원하지 않아요. 삭제 접수를 끈 설정으로 복원 지원 서버를 먼저 배포해 주세요."
fi

STAGE="새 컨테이너 만들어 두기"
# 옵션·붙이는 폴더·room.env 가 받아들여지는지 여기서 확인됩니다. 띄우는 것은 옛 컨테이너를 멈춘 뒤입니다.
make_container "$NAME-new" "$LIVE"

if [ -f "$LIVE/data/rooms.db" ] && [ "$RESET" = 0 ]; then
  STAGE="옛 서비스 봇 전환 확인"
  node_run "$LIVE" "import { DatabaseSync } from 'node:sqlite'; import { assertLegacyBotsRetired } from './src/db.js'; const db = new DatabaseSync(process.env.ROOM_DB || '/data/rooms.db', { readOnly: true }); try { assertLegacyBotsRetired(db); } finally { db.close(); }"
  STAGE="사람·방·글 수 세기"
  # 새 서버가 뜬 뒤에 이 수보다 적으면 빈 DB 나 다른 DB 로 뜬 것으로 보고 되돌립니다.
  BEFORE="$(node_run "$LIVE" "$COUNT_JS")" || die "지금 DB 의 사람·방·글 수를 세지 못했어요."
  is_counts "$BEFORE" || die "지금 DB 의 사람·방·글 수를 읽지 못했어요: $BEFORE"
  say "바꾸기 전의 사람·방·글 수: $BEFORE"
  # 새 서버가 켜지며 손대는 것의 수를 미리 알립니다(읽기만 함). 정리는 room.env 에 ROOM_PURGE_EMPTY=0 이 있으면 하지 않습니다.
  PURGE_BEFORE="$(node_run "$LIVE" "$PURGE_JS")" || die "지금 DB 의 정리·전환 대상 수를 세지 못했어요."
  is_purge "$PURGE_BEFORE" || die "지금 DB 의 정리·전환 대상 수를 읽지 못했어요: $PURGE_BEFORE"
  read -r PB_ROOMS PB_MESSAGES PB_PUBLIC PB_DELETED _ <<<"$PURGE_BEFORE"
  say "켤 때의 정리 대상(구성원이 없는 보관되지 않은 방): 방 ${PB_ROOMS}개·글 ${PB_MESSAGES}개 (ROOM_PURGE_EMPTY=0 이면 지우지 않음)"
  say "초대 전용으로 전환할 옛 공개 방: ${PB_PUBLIC}개"

  if [ "$SKIP_ONLINE_COPY" != 1 ]; then
    STAGE="DB 사본 만들기(멈추기 전)"
    # 쓰이고 있는 DB 를 온전한 사본으로 뜨고(VACUUM INTO) 열어서 확인합니다. 사본을 만들 수 있는지(권한·공간)를 멈추기 전에 알 수 있습니다.
    SNAP_JS="/*snapshot*/ const fs = require('node:fs'); const { DatabaseSync } = require('node:sqlite'); fs.mkdirSync('/data/backups', { recursive: true }); const out = '/data/backups/pre-deploy-$TS.db'; fs.rmSync(out, { force: true }); const db = new DatabaseSync(process.env.ROOM_DB || '/data/rooms.db'); db.prepare('VACUUM INTO ?').run(out); db.close(); const copy = new DatabaseSync(out); const ok = copy.prepare('PRAGMA integrity_check').get().integrity_check; copy.close(); if (ok !== 'ok') { console.error(ok); process.exit(1); }"
    if node_run "$LIVE" "$SNAP_JS" && [ -s "$LIVE/data/backups/pre-deploy-$TS.db" ]; then
      mkdir -p "$(copy_dir)"
      chmod 700 "$(copy_dir)"
      mv "$LIVE/data/backups/pre-deploy-$TS.db" "$(copy_dir)/online-snapshot.db"
      chmod 600 "$(copy_dir)/online-snapshot.db"
      say "멈추기 전 DB 사본(확인함): $(copy_dir)/online-snapshot.db"
    else
      rm -f "$LIVE/data/backups/pre-deploy-$TS.db"
      die "쓰이고 있는 DB 의 사본을 만들지 못했어요. 원인을 확인해 주세요. 이 단계만 건너뛰려면 ROOM_SKIP_ONLINE_COPY=1 을 붙여 다시 실행해요(멈춘 뒤의 사본은 그대로 만들고 확인해요)."
    fi
  fi
fi

STAGE="이전 이미지 남기기"
# 멈추기 직전에(확인이 모두 끝난 뒤에) 지금 돌고 있는 컨테이너의 이미지를 :prev 와 :prev-<시각> 으로 남깁니다
# (:latest 가 아니라 실제로 돌던 이미지). 확인 단계에서 멈춘 배포는 태그를 남기지 않습니다.
# 같은 코드를 다시 올리는 경우(이미지가 같음)에는 :prev 를 건드리지 않아, 다시 실행해도 :prev 가 방금 만든 이미지로 덮이지 않습니다.
if [ -n "$OLD_IMAGE" ] && [ "$OLD_IMAGE" != "$NEW_IMAGE" ]; then
  docker tag "$OLD_IMAGE" "$IMG:prev"
  docker tag "$OLD_IMAGE" "$IMG:prev-$TS"
fi

# ---------- 2. 바꾸기 ----------
check_interrupt
STAGE="옛 컨테이너 멈추기"
CUTOVER=1
if [ "$HAD_OLD" = 1 ]; then docker stop -t 10 "$CUR" >/dev/null; fi
check_interrupt

STAGE="DB 사본 만들기(멈춘 뒤)"
# 멈춘 뒤의 파일을 그대로(-wal·-shm 포함) 복사하고 원본과 같은지 확인합니다. 되돌릴 때 쓰는 것은 이 사본입니다.
if [ -f "$LIVE/data/rooms.db" ]; then
  mkdir -p "$(copy_dir)"
  chmod 700 "$(copy_dir)"
  while IFS= read -r f; do
    cp -p "$f" "$(copy_dir)/"
    cmp -s "$f" "$(copy_dir)/$(basename "$f")" || die "사본이 원본과 달라요: $f"
  done < <(room_db_files "$LIVE/data")
  chmod 600 "$(copy_dir)"/rooms.db*
  say "배포 전 DB 사본: $(copy_dir)"
fi
check_interrupt

if [ "$RESET" = 1 ]; then
  STAGE="초기화 전 백업"
  # data 전체와 설정·열쇠를 복사하고, 원본과 바이트까지 같은지·DB 가 온전한지 확인한 뒤에만 data 를 비웁니다.
  RESET_DIR="$LIVE/backups/ohabout-reset-$TS"
  mkdir -m 700 "$RESET_DIR"
  cp -Rp "$LIVE/data" "$RESET_DIR/data"
  same_tree "$LIVE/data" "$RESET_DIR/data" || die "초기화 전 백업이 원본과 달라요. data 는 지우지 않았어요: $RESET_DIR"
  for name in room.env push tls; do
    if [ -e "$LIVE/$name" ]; then
      cp -Rp "$LIVE/$name" "$RESET_DIR/$name"
      same_tree "$LIVE/$name" "$RESET_DIR/$name" || die "초기화 전 백업이 원본과 달라요: $LIVE/$name. data 는 지우지 않았어요."
    fi
  done
  INTEGRITY_JS="/*integrity*/ const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync('/data/rooms.db', { readOnly: true }); console.log(db.prepare('PRAGMA integrity_check').get().integrity_check); db.close();"
  [ "$(node_run "$RESET_DIR" "$INTEGRITY_JS" 2>/dev/null || true)" = ok ] || die "초기화 전 백업의 DB 가 온전하지 않아요. data 는 지우지 않았어요: $RESET_DIR"
  (cd "$RESET_DIR" && find . -type f ! -name SHA256SUMS | sort | while IFS= read -r f; do sha_list "$f"; done > SHA256SUMS)
  [ -s "$RESET_DIR/SHA256SUMS" ] || die "초기화 전 백업의 해시 목록을 만들지 못했어요. data 는 지우지 않았어요: $RESET_DIR"
  chmod 600 "$RESET_DIR/SHA256SUMS"
  say "초기화 전 백업(원본과 같고 DB 가 온전함을 확인): $RESET_DIR"
  check_interrupt
  STAGE="DB 초기화"
  RESET_DONE=1
  rm -rf "$LIVE/data"
  mkdir -m 700 "$LIVE/data"
  chown 1000:1000 "$LIVE/data"
  say "data 를 비웠어요. 새 서버가 빈 DB 로 시작해요."
fi
check_interrupt

STAGE="컨테이너 바꾸기"
# 옛 컨테이너는 지우지 않고 이름만 바꿔 둡니다(새 서버가 정상인 것을 확인한 뒤에 지움).
if [ "$HAD_OLD" = 1 ]; then docker rename "$CUR" "$CUR-old"; RENAMED_OLD=1; fi
check_interrupt
docker rename "$NAME-new" "$NAME"
SWAPPED=1
check_interrupt

STAGE="새 컨테이너 띄우기"
STARTED=1
docker start "$NAME" >/dev/null
check_interrupt

STAGE="새 서버 상태 확인"
# 컨테이너 안에서 /api/health 를 불러 봅니다(HTTPS 로 띄웠으면 HTTPS 로). 정해진 시간 안에 정상이 아니면 되돌립니다.
# 정상은 healthy:true(새 서버가 DB 에 실제로 쓸 수 있음)입니다. ok 는 "방 서버"라는 표시라 늘 true 입니다.
HEALTH_JS="$(cat <<'JS'
/*health*/
const tls = Boolean(process.env.ROOM_TLS_CERT);
let hostHeader;
try { hostHeader = new URL(process.env.PUBLIC_URL).host; } catch {}
hostHeader ||= String(process.env.ALLOWED_HOSTS || '').split(',').map((host) => host.trim()).find(Boolean);
const signal = AbortSignal.timeout(Number(process.argv[1] || 2000));
const fail = () => process.exit(1);
require(tls ? 'node:https' : 'node:http').get({
  host: '127.0.0.1',
  port: process.env.PORT || 4610,
  path: '/api/health',
  headers: hostHeader ? { host: hostHeader } : {},
  rejectUnauthorized: false,
  signal,
}, (response) => {
  let body = '';
  response.on('error', fail);
  response.on('data', (chunk) => { body += chunk; });
  response.on('end', () => process.exit(/"healthy":true/.test(body) ? 0 : 1));
}).on('error', fail);
JS
)"
OK=0
HEALTH_DEADLINE=$((SECONDS + HEALTH_WAIT))
for _ in $(seq 1 "$HEALTH_WAIT"); do
  check_interrupt
  RUNNING="$(docker inspect --format '{{.State.Running}}' "$NAME" 2>/dev/null || true)"
  REMAINING=$((HEALTH_DEADLINE - SECONDS))
  [ "$REMAINING" -gt 0 ] || break
  if [ "$RUNNING" = true ]; then
    PROBE_WAIT=$((REMAINING < 2 ? REMAINING : 2))
    if docker exec "$NAME" node --no-warnings -e "$HEALTH_JS" "$((PROBE_WAIT * 1000))" >/dev/null 2>&1; then OK=1; break; fi
  fi
  [ "$SECONDS" -lt "$HEALTH_DEADLINE" ] || break
  sleep 1
done
check_interrupt
[ "$OK" = 1 ] || die "새 서버의 /api/health 가 ${HEALTH_WAIT}초 안에 정상이 되지 않았어요."

if [ -n "$BEFORE" ]; then
  STAGE="사람·방·글 수 확인"
  # 새 서버가 같은 DB 로 떴는지 봅니다. 사람·방·글은 늘기만 하므로(글 지우기는 표시만 바꾸고, 방 삭제로 지운 방·글은 COUNT_JS 가 더해 셈),
  # 바꾸기 전보다 하나라도 적으면 빈 DB 나 다른 DB 로 뜬 것입니다. 그사이 새로 올라온 만큼 많은 것은 괜찮습니다.
  AFTER="$(docker exec "$NAME" node --no-warnings -e "$COUNT_JS" 2>/dev/null || true)"
  is_counts "$AFTER" || die "새 서버에서 사람·방·글 수를 세지 못했어요: ${AFTER:-응답 없음}"
  read -r BU BR BM <<<"$BEFORE"
  read -r AU AR AM <<<"$AFTER"
  if [ "$AU" -lt "$BU" ] || [ "$AR" -lt "$BR" ] || [ "$AM" -lt "$BM" ]; then
    die "새 서버의 사람·방·글 수($AFTER)가 바꾸기 전($BEFORE)보다 적어요. 빈 DB 나 다른 DB 로 뜬 것으로 보고 되돌려요."
  fi
  say "사람·방·글 수 확인: 바꾸기 전 $BEFORE → 새 서버 $AFTER"

  STAGE="지운 방 수 확인"
  # 새 서버가 켜지며 지운 방 수(meta 의 지운 방 누계가 늘어난 만큼)를 봅니다. 정리가 꺼져 있는데(ROOM_PURGE_EMPTY=0) 늘었거나,
  # 켜져 있는데 배포 전에 센 정리 대상 수보다 많으면(예상보다 더 지워짐) 뜻하지 않은 삭제로 보고 되돌립니다.
  # 대상 수와 같거나 적은 것은 통과합니다(일부 방의 삭제가 실패한 것은 서버 기록 empty_room_purge_failed 에 남음).
  PURGE_AFTER="$(docker exec "$NAME" node --no-warnings -e "$PURGE_JS" 2>/dev/null || true)"
  is_purge "$PURGE_AFTER" || die "새 서버에서 지운 방 수를 세지 못했어요: ${PURGE_AFTER:-응답 없음}"
  read -r _ _ _ PA_DELETED PA_ON <<<"$PURGE_AFTER"
  PURGED=$((PA_DELETED - PB_DELETED))
  if [ "$PA_ON" != 1 ] && [ "$PURGED" != 0 ]; then
    die "정리가 꺼져 있는데(ROOM_PURGE_EMPTY=0) 새 서버가 켜진 뒤 지운 방 수가 ${PURGED}개 늘었어요. 되돌려요."
  fi
  if [ "$PA_ON" = 1 ] && [ "$PURGED" -gt "$PB_ROOMS" ]; then
    die "새 서버가 켜지며 지운 방 수(${PURGED}개)가 배포 전에 센 정리 대상(${PB_ROOMS}개)보다 많아요. 되돌려요."
  fi
  say "새 서버가 켜지며 지운 방: ${PURGED}개 (정리 $([ "$PA_ON" = 1 ] && echo 켜짐 || echo 꺼짐), 배포 전 대상 ${PB_ROOMS}개)"
fi

# ---------- 3. 마무리 ----------
check_interrupt
CUTOVER=2
trap '' HUP TERM
STAGE="마무리"
if [ "$HAD_OLD" = 1 ]; then
  save_logs "$CUR-old" old # 옛 컨테이너를 지우면 그 로그도 사라지므로 먼저 남깁니다.
  docker rm "$CUR-old" >/dev/null
fi
if [ "$RESET" = 1 ]; then
  printf '%s %s\n' "$TS" "$RESET_DIR" > "$LIVE/.ohabout-reset-done"
  chmod 600 "$LIVE/.ohabout-reset-done"
fi
docker tag "$IMG:build-$TS" "$IMG:latest"
docker rmi "$IMG:build-$TS" >/dev/null 2>&1 || true
# 이전 이미지와 배포 사본을 정리합니다. DB 사본은 기간과 개수를 함께 적용합니다.
prune_tags
DEPLOY_KEEP_DAYS="$(sed -n 's/^ROOM_DEPLOY_BACKUP_KEEP_DAYS=//p' "$BASE/room.env" | tail -1 | tr -d '\r')"
docker run --rm --network none --read-only --cap-drop ALL --cap-add DAC_OVERRIDE --security-opt no-new-privileges --user 0 \
  -v "$BASE/backups:/deployment-backups" -e "ROOM_DEPLOY_BACKUP_KEEP_DAYS=${DEPLOY_KEEP_DAYS:-14}" "$IMG:latest" \
  node --no-warnings src/pruneDeploymentBackups.js /deployment-backups \
  || say "배포 사본 정리에 실패했어요. 최근 서비스는 계속 운영 중이에요."
docker ps --filter "name=$NAME" --format '{{.Names}} {{.Status}}'
docker logs --tail 5 "$NAME" 2>&1 || true
say "끝났어요. 컨테이너 $NAME, 이전 이미지 $IMG:prev, 배포 전 DB 사본 $(copy_dir)"
REMOTE
curl -fsS -m 8 "$URL/api/health"; echo

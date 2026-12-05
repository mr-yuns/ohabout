#!/bin/sh
# 방 서버에 붙는 ssh(ci/app-release.sh 가 ROOM_SSH 로 넘김). 러너는 백그라운드 서비스라서 데스크톱 등 macOS 가 보호하는 폴더를 열지 못합니다.
# ~/.ssh 가 그런 폴더를 가리키는 Mac 에서도 멈추지 않게, 전용 설정 파일(OHABOUT_SSH_CONFIG, 기본 ~/.config/ohabout/ssh/config)만 읽습니다.
exec ssh -F "${OHABOUT_SSH_CONFIG:-$HOME/.config/ohabout/ssh/config}" -o BatchMode=yes -o ConnectTimeout=20 "$@"

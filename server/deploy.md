# 서버 배포와 자체 호스팅

[← README](../README.md)

ohabout 서버를 내 서버에 띄우고 운영하는 방법이에요. 서버는 Node.js 22 하나로 돌고, 자료는 SQLite DB 파일과 첨부 폴더에 둬요. 대화 본문과 첨부는 앱이 잠가서 올리므로 서버의 DB 와 백업에는 읽을 수 있는 본문이 없어요. 다만 서버나 구성원의 이메일을 마음대로 바꿀 수 있는 사람은 비밀번호를 다시 정한 구성원인 척해 채널을 다시 열 수 있어서, 서버와 메일 계정의 관리 권한을 잘 지켜야 해요([종단간 암호화 설계안](../docs/e2ee-design.md) 7절). 서버는 AI 요청을 중계하지 않아요. AI 는 사용자 각자의 Mac 에서 돌아요.

아래 예시는 이렇게 가정해요. 자기 환경에 맞게 바꿔 읽어 주세요.

- 공개 주소: `https://chat.example.com`
- 서버 폴더: `/srv/ohabout`(배포 계정 소유, uid 1000)
- 앞단 프록시: 같은 호스트의 Caddy 가 443 에서 TLS 를 끝내고 `127.0.0.1:8768` 으로 넘김
- 컨테이너 이름 `ohabout`, 이미지 이름 `ohabout-server`

## 구성

| 위치 | 내용 |
|---|---|
| `/srv/ohabout/server/` | 서버 코드(배포 스크립트가 올림) |
| `/srv/ohabout/data/rooms.db` | DB(계정·공간·채널·잠긴 글·열쇠·감사 기록) |
| `/srv/ohabout/data/files/` | 잠긴 첨부 |
| `/srv/ohabout/data/feedback/` | 개선 요청의 이미지·동영상 |
| `/srv/ohabout/data/backups/` | 매일 DB 사본과 첨부 사본 |
| `/srv/ohabout/backups/` | 배포 전 DB 사본 |
| `/srv/ohabout/downloads/` | 팀원이 내려받는 Mac 앱 파일 |
| `/srv/ohabout/room.env` | 서버 설정(권한 600). 저장소에 올리지 않아요 |
| `/srv/ohabout/tls/`, `/srv/ohabout/push/` | 서버가 직접 받는 인증서, 폰 알림 키(있을 때만) |

DB 옆에는 서버가 만드는 열쇠 파일이 둘 있어요. 둘 다 DB 와 같은 수준으로 보호하고, 복원할 때 함께 되돌려요.

- `rooms.db.signup-grant.key`: 기본 워크스페이스 가입 증명 키. 잃으면 이전 가입 증명이 무효가 되고, 그 사용자의 첫 열쇠 전달은 설정의 확인 요청 목록에서 처리해요.
- `rooms.db.svc-secret.key`: 서비스 봇 웹훅 서명 비밀값과 외부 연결 토큰을 잠그는 열쇠.

## 개발용으로 바로 띄우기

```sh
cd server
npm ci
npm start
```

`http://localhost:4610` 에서 떠요. DB 는 `server/data/rooms-v2.db` 에 생기고(`ROOM_DB` 로 바꿀 수 있음), 메일 설정이 없으면 인증번호 없이 가입해요. 처음 가입한 사람이 관리자가 돼요. 띄우지 않고 설정만 확인하려면 `node src/server.js --check` 를 써요.

이렇게 띄운 서버의 `/` 는 이 서버용 설치 안내예요. 공식 사이트(`server/src/ohabout-site`) 화면을 고치며 보려면 `ROOM_OFFICIAL_SITE=1 npm start` 로 띄워요(아래 "설정").

## 처음 서버 준비하기

새 서버(예: Ubuntu 24.04)에서 한 번만 해요. Docker 와 Caddy 가 설치돼 있어야 해요.

1. 서버 폴더를 배포 계정 소유로 만들어요. 컨테이너의 `node` 계정이 uid 1000 이라, 배포 계정도 uid 1000 이면 `data` 를 그대로 읽고 써요.

   ```bash
   sudo mkdir -p /srv/ohabout && sudo chown 1000:1000 /srv/ohabout
   sudo usermod -aG docker "$USER"   # sudo 없이 Docker 쓰기(다시 접속)
   ```

2. `room.env` 를 만들어요. 없으면 배포 스크립트가 설명 줄만 있는 파일을 만들어요.

   ```bash
   install -m 600 /dev/null /srv/ohabout/room.env
   printf 'PUBLIC_URL=https://chat.example.com\nALLOWED_HOSTS=chat.example.com\nTRUST_PROXY=1\n' >> /srv/ohabout/room.env
   ```

   `TRUST_PROXY=1` 은 앞에 프록시 한 대가 있다는 뜻이에요. 인터넷에 여는 서버면 `PUBLIC_MODE=1` 과 메일 발송 설정도 넣어요(아래 "설정"과 "가입 확인 메일").

3. Caddy 가 443 을 받아 컨테이너로 넘기게 해요(`/etc/caddy/Caddyfile`). Caddy 는 인증서를 스스로 받고 `Host`·`X-Forwarded-For`·`X-Forwarded-Proto`·웹소켓 업그레이드(`/ws`)를 알아서 넘겨요.

   ```caddyfile
   chat.example.com {
     reverse_proxy 127.0.0.1:8768
   }
   ```

   `sudo systemctl reload caddy` 로 적용해요. 첨부 한 개 20MB 까지 그대로 통과해요. 접근 로그를 켜면 사이트 블록에 아래를 넣어 질의 문자열을 빼고 남겨요. 사람 찾기에 입력한 이름과 메일 주소가 질의 문자열에 들어 있어요.

   ```caddyfile
   log {
     output file /var/log/caddy/ohabout.log
     format filter {
       wrap json
       fields {
         request>uri regexp [?].* ""
         request>headers>Referer delete
       }
     }
   }
   ```

4. 배포해요(아래 "배포 스크립트"). 앱 파일이 아직 없어도 `/api/health` 는 정상이고 `appVersion` 만 비어 있어요.
5. 처음 가입한 사람이 관리자가 돼요. 배포 직후 운영자가 먼저 가입해요.

## 컨테이너로 띄우기

배포 스크립트 없이 손으로 띄울 때예요. `docker` 대신 `podman` 도 같아요.

```bash
cd server
docker build -t ohabout-server .

# 프록시 없이 바로 띄울 때: TRUST_PROXY 를 켜지 않아요(켜면 누구나 X-Forwarded-For 로 접속 주소를 속일 수 있음).
docker run -d --name ohabout --restart unless-stopped --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
  --memory 1g --pids-limit 200 --log-opt max-size=10m --log-opt max-file=5 \
  -p 4610:4610 -v ohabout-data:/data -v /srv/ohabout/downloads:/downloads:ro ohabout-server

# 같은 호스트의 프록시 뒤에 둘 때: 포트를 127.0.0.1 에만 열고 프록시 주소를 적어요.
docker run -d --name ohabout --restart unless-stopped --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
  --memory 1g --pids-limit 200 --log-opt max-size=10m --log-opt max-file=5 \
  -p 127.0.0.1:8768:4610 -v /srv/ohabout/data:/data -v /srv/ohabout/downloads:/downloads:ro \
  --env-file /srv/ohabout/room.env \
  -e TRUSTED_PROXY_IPS=<컨테이너가 보는 프록시 주소> ohabout-server
```

- 루트 파일 시스템은 읽기 전용이고 쓰는 곳은 `/data` 뿐이에요. 능력은 모두 빼고, 권한 상승을 막고, 메모리 1GB·프로세스 200개·로그 10MB×5개로 제한해요.
- 이미지에 `HEALTHCHECK`(30초마다 `src/healthcheck.js` 가 `/api/health` 의 `healthy` 를 봄)가 있어 `docker ps` 에 `healthy`/`unhealthy` 가 보여요. Docker 는 unhealthy 만으로 다시 띄우지 않으므로 서버가 스스로 끝내는 기준을 따로 둬요(아래 "상태 확인과 로그").
- `<컨테이너가 보는 프록시 주소>`: 호스트의 프록시는 컨테이너에서 보통 Docker 브리지 게이트웨이 주소(예: `172.17.0.1`)로 보여요. 모르겠으면 `TRUST_PROXY=1` 만 켜고 한 번 접속한 뒤, 로그의 "X-Forwarded-For 를 무시했어요: 접속 상대 …" 줄에 찍힌 주소를 적어요.

## 배포 스크립트(`server/deploy.sh`)

내 Mac 에서 SSH 로 서버에 코드를 올리고, 이미지를 만들고, 확인한 뒤 컨테이너를 바꿔요. 실패하면 스스로 되돌려요. 서버 정보는 환경 변수로 넘겨요.

```bash
ROOM_HOST=deploy@chat.example.com ROOM_URL=https://chat.example.com server/deploy.sh
```

| 환경 변수 | 설명 |
|---|---|
| `ROOM_HOST` | 접속할 SSH 호스트(`~/.ssh/config` 의 별칭 또는 `user@호스트`). 자기 서버로 꼭 지정해요 |
| `ROOM_URL` | 올린 뒤 상태를 확인할 공개 주소. 자기 서버로 꼭 지정해요 |
| `ROOM_SSH` | 서버에 명령을 보내는 프로그램(기본 `ssh`) |
| `ROOM_BASE` | 서버 폴더(기본 `/srv/ohabout`) |
| `ROOM_PORT` | 호스트 쪽 포트(기본 `8768`, 항상 `127.0.0.1` 에만 묶음) |
| `ROOM_HEALTH_WAIT` | 새 서버 상태 확인의 전체 대기 시간(초, 기본 30) |
| `ROOM_SKIP_ONLINE_COPY` | `1` 이면 돌고 있는 DB 의 사본 뜨기를 건너뜀(아래 "배포 스크립트가 하는 순서") |
| `ROOM_MOVE_FROM` | 예전 이름의 서버 폴더(절대 경로)를 `ROOM_BASE` 로 한 번 옮김(아래 "예전 이름의 서버 폴더 옮기기") |

`server/deploy.sh app` 은 Mac 앱 파일만 올려요(아래 "팀원 설치용 앱 올리기"). 공개 CI 는 시험만 하고 운영 배포는 하지 않아요([CI](../docs/ci.md)).

### 예전 이름의 서버 폴더 옮기기

제품 이름이 바뀌기 전의 폴더(예: `/srv/<옛 이름>`)에서 돌던 서버는 `ROOM_MOVE_FROM` 으로 한 번 옮겨요.

```bash
ROOM_HOST=deploy@chat.example.com ROOM_URL=https://chat.example.com ROOM_MOVE_FROM=/srv/<옛 이름> server/deploy.sh
```

- 옛 폴더가 있고 `ROOM_BASE` 가 없거나 비어 있을 때만 옮겨요. 이미 옮겼으면 건너뛰므로 다시 실행해도 돼요.
- 옛 폴더의 `data` 를 쓰는 컨테이너를 찾아 멈추고, DB·서비스 봇 열쇠·설정을 복사해 확인한 뒤 폴더를 옮겨요.
- 실패하면 폴더를 되돌리고 옛 컨테이너를 다시 띄워요. 같은 디스크 안의 절대 경로만 받아요.
- `ROOM_MOVE_FROM` 없이 배포했는데 예전 이름의 컨테이너가 같은 포트를 쓰고 있으면, 배포 스크립트는 서버 폴더를 만들지 않고 멈춰요.

### 배포 스크립트가 하는 순서

같은 호스트에서는 `flock`(`/run/lock/ohabout-server-deploy.lock`)으로 한 번에 한 배포만 돌아요.

1. **멈추기 전에 확인(여기서 실패하면 아무것도 바꾸지 않음):** 지금 컨테이너와 DB 위치, 디스크 여유(DB 크기의 3배 + 200MB), 새 이미지 만들기, 지금 이미지를 `ohabout-server:prev`·`:prev-<시각>` 으로 남기기, `data` 의 소유자와 권한, 새 이미지로 설정 확인(`node src/server.js --check`), 새 컨테이너를 만들어만 두기, 사람·방·글 수 세기, 켤 때 정리될 빈 방 수 세기, 돌고 있는 DB 의 사본 뜨기.
2. **바꾸기:** 옛 컨테이너를 멈추고 → DB 와 서비스 봇 열쇠 파일을 복사해 확인하고 → 옛 컨테이너를 `<이름>-old` 로 바꿔 두고 → 새 컨테이너를 띄워요.
3. **확인:** `/api/health` 가 `healthy: true` 가 되면 사람·방·글 수를 다시 세요. 이 수는 줄지 않으므로 1번보다 하나라도 적으면 다른 DB 로 뜬 것으로 보고 되돌려요. 켜며 지운 빈 방 수가 예상보다 많아도 되돌려요. 모두 괜찮으면 옛 컨테이너의 로그를 `data/logs/` 에 남기고 지워요.
4. **스스로 되돌리기:** 새 컨테이너의 로그를 `data/logs/<시각>-failed-new.log` 로 남기고 지운 뒤 옛 컨테이너를 다시 띄워요. DB 파일이 바뀌었으면 배포 전 사본과 서비스 봇 열쇠를 같은 시점으로 함께 되돌리고(실패 시점 파일은 `backups/failed-<시각>/` 에 남김), 옛 서버를 띄우기 전에 번호를 100만 올려요(아래 "되돌린 뒤 번호 올리기"). 어느 단계에서 실패했는지와 사람이 칠 명령을 출력하고 실패로 끝나요.

- `:prev-<시각>` 은 최근 5개, `:failed-<시각>` 은 최근 3개만 남아요. `<시각>` 은 `YYYYMMDD-HHMMSS` 예요.
- 배포 중 `HUP`·`TERM` 을 받으면 이전 상태로 되돌리고 `data/logs/<시각>-deploy-rollback.log` 에 남겨요. 강제 종료 뒤 `ohabout-old` 가 남아 있으면 다음 배포를 멈추니, 아래 "손으로 되돌리기"로 정리해요.
- 자동 복귀의 순서와 실패 분기는 `server/test/deploy.test.js` 가 모의 `docker`·`ssh` 로 시험해요.

## 설정

**설정은 `/srv/ohabout/room.env` 에 적어요**(`이름=값` 한 줄에 하나, `#` 으로 시작하면 설명). 고친 뒤 배포를 다시 하면 새 컨테이너에 넘어가요(`--env-file`). 비밀값이 들어가는 파일이라 서버에만 둬요.

잘못 적은 값(`ROOM_FILES_MAX_MB=abc`, `TRUST_PROXY=true`, 인증서만 있고 키가 없음 등)은 조용히 꺼지지 않고, 서버가 "설정 오류: …"를 남기고 멈춰요. 더는 쓰지 않는 설정이 남아 있으면 시작할 때 `unused_setting` 한 줄을 남겨요.

### 기본

| 환경 변수 | 기본값 | 설명 |
|---|---|---|
| `PORT` | 4610 | 듣는 포트 |
| `HOST` | 0.0.0.0 | 듣는 주소 |
| `ROOM_DB` | `/data/rooms.db`(컨테이너) | SQLite DB 파일 |
| `ROOM_FILES` | DB 옆의 `files/` | 첨부 폴더 |
| `ROOM_DOWNLOADS` | `/downloads` | 팀원이 내려받을 앱 파일 폴더 |
| `PUBLIC_URL` | (없음) | 팀원에게 알려 주는 서버 주소. 있으면 설치 안내와 설치 스크립트에 이 주소만 넣어요(`Host` 를 쓰지 않음). `https://` 면 `/api/health` 의 `encrypted` 가 `true` 예요 |
| `ALLOWED_HOSTS` | (없음) | 받아 줄 `Host` 목록(쉼표, 포트까지). 정하면 다른 이름으로 온 요청은 421 로 거절해요 |
| `TRUST_PROXY` | (없음) | 앞에 둔 프록시 수. `1` 이면 `X-Forwarded-For` 의 오른쪽 첫 값을 접속 주소로 봐요. 프록시 뒤에서는 꼭 켜요(로그인 잠금과 가입 횟수 제한이 사람별로 걸리도록). **프록시 없이 포트를 바로 열 때는 켜지 마세요** |
| `TRUSTED_PROXY_IPS` | `127.0.0.1,::1` | 믿을 프록시의 접속 주소(쉼표). 목록에 없는 상대는 직접 연결로 보고 `X-Forwarded-*` 를 무시해요 |
| `ROOM_TLS_CERT`·`ROOM_TLS_KEY` | (없음) | 인증서와 키 파일(PEM). 둘 다 있으면 서버가 HTTPS 로 직접 떠요. 없으면 HTTP 로 뜨고 앱이 "보안 연결이 아니에요(HTTP)"를 보여 줘요 |
| `ROOM_SUPPORT_EMAIL` | (없음) | 공식 사이트의 `/support`·`/privacy`·`/terms` 에 보일 문의 주소. 공식 사이트를 내는 공개 모드 서버(`ROOM_OFFICIAL_SITE=1`, 또는 `auto` 이고 `PUBLIC_URL` 이 공식 주소)에서 비면 `/api/health` 에 `support_email_missing` 이 떠요. 직접 운영하는 서버는 이 페이지를 내지 않으니 약관과 개인정보 처리방침을 따로 알려 주세요 |
| `ROOM_OFFICIAL_SITE` | `auto` | 공식 사이트(www.ohabout.com 의 소개·문서·정책 페이지)를 낼지. `auto`(또는 비움)는 요청 주소(`Host`)가 `www.ohabout.com`·`ohabout.com` 일 때만, `1` 은 늘(개발 중 미리 보기), `0` 은 내지 않아요. 내지 않을 때 `/` 는 이 서버용 설치 안내(`/install`)로 보내고, 그 밖의 사이트 주소는 404 예요. 설치 스크립트·초대·앱 내려받기·API 는 값과 상관없이 그대로예요 |
| `ROOM_LOG_REQUESTS` | `changes` | 요청 로그 범위. `changes`: 5xx·느린 요청·바꾸는 요청·4xx, `errors`: 5xx·느린 요청만, `all`: 모두 |

### 공식 사이트의 한국 IP 판단

공식 사이트(영어 `/…`, 한국어 `/ko…`)는 언어 쿠키가 없는 첫 방문이 한국 IP 이면 `/ko…` 로 보내요. 한국 범위 파일 `src/ohabout-site/kr-ranges.json` 은 릴리스 때 한 번 만들어요(이 스크립트는 인터넷을 쓰지 않으니 APNIC 자료는 사람이 내려받아 넘겨요).

```
node server/scripts/build-kr-ranges.mjs <delegated-apnic-latest 파일 경로>
```

만든 파일을 서버와 함께 배포하고 **서버를 다시 켜요**(파일이 없으면 이 판단만 건너뛰고 브라우저 언어만 따라요. 서버가 켜져 있는 동안 파일이 생기면 1분 안에 읽어요). 접속 IP 는 앞단 Caddy 가 `X-Forwarded-For` 맨 끝에 붙인 값이라, Caddy 앞에 CDN 같은 다른 프록시를 두면 이 판단이 틀려요.

### 가입과 공개 모드

| 환경 변수 | 기본값 | 설명 |
|---|---|---|
| `PUBLIC_MODE` | `0` | `1` 이면 인터넷에 열린 서버로 봐요. `TRUST_PROXY`·`TRUSTED_PROXY_IPS`, `https://` 인 `PUBLIC_URL`, 메일 발송(`MAIL_TRANSPORT=ses`, `MAIL_FROM`)이 모두 있어야 시작해요. 가입 인증번호와 가입 승인을 끌 수 없고, 비밀번호 최소 길이가 10 이에요(아니면 6) |
| `ALLOWED_DOMAIN` | (없음) | 이 도메인 메일만 가입 허용. 비우면 모든 도메인을 받고, 이때는 "가입할 때 관리자 승인 받기"를 끌 수 없어요 |
| `MAIL_TRANSPORT` | (없음) | 가입 인증번호를 보내는 방법. `ses` 는 AWS SES(v2 `SendEmail`), `log` 는 개발용으로 번호를 서버 로그(`mail_log`)에 남겨요(공개 모드 불가). 비우면 인증번호 없이 가입해요(공개 모드가 아닐 때만) |
| `MAIL_FROM` | (없음) | 보내는 주소(예: `ohabout <no-reply@example.com>`). SES 에서 인증한 도메인이어야 해요 |
| `AWS_REGION` | `ap-northeast-2` | SES 리전 |
| `SIGNUP_CODE` | (메일 설정이 있으면 켜짐) | `0` 이면 인증번호 없이 가입(개발·시험용, 공개 모드에서는 거절). `1` 인데 메일 설정이 없으면 시작하지 않아요 |
| `PUBLIC_EMAIL_DOMAINS` | (없음) | 공개 메일 도메인 목록에 더할 것(쉼표). 공개 메일 도메인에는 회사가 없어요 |
| `ROOM_ACCOUNT_DELETION` | `0` | `1` 이면 앱에서 계정 삭제 요청을 받아요 |
| `ROOM_ACCOUNT_RECOVERY` | `0` | `1` 이면 가입 이메일로 비밀번호를 복구해요. 메일 발송 설정이 필요해요 |

### 저장 공간과 백업

| 환경 변수 | 기본값 | 설명 |
|---|---|---|
| `ROOM_FILES_MAX_MB` | 102400 | 첨부 전체 상한(MB). 서버가 첨부를 채널이 삭제될 때까지 보관하므로 쓰인 양은 늘기만 해요. 넘으면 올리기를 507 로 거절하고 `/api/health` 에 `files_full`(90% 부터 `files_nearly_full`)을 남겨요. 첨부 백업이 같은 디스크에 한 벌 더 있으니 디스크는 이 값의 두 배쯤 잡아요 |
| `ROOM_PURGE_EMPTY` | `1` | 서버를 켤 때 구성원이 한 명도 없는 보관되지 않은 채널(1:1 대화 제외)을 대화·파일과 함께 지워요. `0` 이면 지우지 않아요 |
| `ROOM_ACCOUNT_LEFTOVERS` | `1` | 이미 탈퇴한 사람이 남긴 것(아무도 남지 않은 회사의 설정, 아무도 닿을 수 없는 워크스페이스와 채널의 이름, 옛 접속 기록, 안내 줄에 적힌 이름)을 서버를 켤 때 치워요. 탈퇴한 계정의 수가 마지막으로 치웠을 때와 같으면 건너뛰고, 그사이 탈퇴한 사람이 있으면 다시 훑어요. 쓰는 사람도 승인을 기다리는 사람도 없는 회사의 Google 연결 정보도 이때 함께 지워요(사용 중지된 사람만 남은 회사 포함). `0` 이면 치우지 않아요. 무엇을 몇 줄 치우는지는 `node src/accountLeftovers.js --count` 로 먼저 볼 수 있어요. 지우지 않고 표 이름, 지움(delete)·비움(clear), 줄 수, 줄 번호만 보여 줘요 |
| `ROOM_BACKUP` | (켜짐) | `0` 이면 매일 DB 백업을 꺼요 |
| `ROOM_BACKUP_DIR` | DB 옆의 `backups/` | 매일 DB 사본과 첨부 사본을 두는 폴더. 다른 디스크를 가리키면 더 안전해요 |
| `ROOM_BACKUP_KEEP` | 14 | 매일 DB 사본의 보존 일수. 사라진 첨부 사본에도 같은 일수를 적용해요 |
| `ROOM_DEPLOY_BACKUP_KEEP_DAYS` | 14 | 배포 전·배포 실패 사본의 보존 일수. 배포 전 사본은 그 안에서도 최근 10개까지만 둬요 |
| `ROOM_REPORT_KEEP_DAYS` | 90 | 처리를 마친 신고의 보관 기간 |
| `ROOM_HEALTH_TOKEN` | (비움) | 외부 감시가 `/api/health` 의 `problems` 를 받을 때 쓰는 값(16자 이상). 감시 쪽 `OHABOUT_HEALTH_TOKEN` 에 같은 값을 적어요 |

### 폰 앱과 알림

| 환경 변수 | 기본값 | 설명 |
|---|---|---|
| `APP_ORIGINS` | `capacitor://localhost,https://localhost` | 받을 폰 앱 웹 화면의 출처(쉼표). 이 출처에만 CORS 머리를 줘요 |
| `APNS_KEY_FILE`·`APNS_KEY_ID`·`APNS_TEAM_ID` | (없음) | iOS 알림(APNs). 셋이 모두 있어야 켜져요. 키 파일은 컨테이너 안 경로(`/push/AuthKey_<키 ID>.p8`) |
| `APNS_ENV` | `production` | `development` 면 APNs 개발 서버(Xcode 로 설치한 앱)로 보내요. 알림 앱 식별자는 `com.ohabout.mobile` 이에요 |
| `FCM_SERVICE_ACCOUNT_FILE` | (없음) | Android 알림(FCM HTTP v1) 서비스 계정 JSON(컨테이너 안 경로 `/push/fcm-service-account.json`) |

### 서비스 봇

| 환경 변수 | 기본값 | 설명 |
|---|---|---|
| `ROOM_SERVICE_BOTS` | `0` | `1` 이면 서비스 봇(봇 만들기·채널 배치·멘션 대기열, `server/src/svcBots.js`)을 켜요. 꺼져 있으면 `/api/svc-bots*` 가 404 예요 |
| `ROOM_SVC_CONNECTORS` | `0` | `1` 이면 서비스 봇 외부 연결(`server/src/svcConnect.js`)을 켜요. `ROOM_SERVICE_BOTS=1` 일 때만 뜻이 있고, `PUBLIC_URL` 이 https 이며 바깥에서 닿아야 해요 |
| `ROOM_SVC_GITHUB` | `1` | `0` 이면 GitHub 앱 연결(`server/src/connectors/github.js`)을 꺼요. 관리자가 설정 › 서버에서 GitHub 앱을 한 번 만들어요. 앱 웹훅은 `<PUBLIC_URL>/hooks/github-app`, 사용자 인증 돌아올 주소는 `<PUBLIC_URL>/o/github/callback` 이에요 |
| `ROOM_SVC_GITLAB` | `1` | `0` 이면 GitLab 연결(`server/src/connectors/gitlab.js`)을 꺼요. 사람마다 GitLab 주소와 토큰(범위 `api`)을 넣으면 서버가 프로젝트 웹훅(`<PUBLIC_URL>/hooks/gitlab/<연결 번호>`)을 만들어요. `PUBLIC_URL` 을 바꾼 뒤 웹훅을 다시 만들면 새 주소의 것이 더해지니, 옛 주소의 웹훅은 GitLab 프로젝트 설정에서 지워요 |
| `ROOM_SVC_JIRA` | `1` | `0` 이면 Jira 연결(`server/src/connectors/jira.js`)을 꺼요. Jira Cloud(메일 + API 토큰) 또는 Data Center(개인 토큰)를 이어 이슈 댓글로 답해요. 받기 주소는 `<PUBLIC_URL>/hooks/jira/<연결 번호>` 예요 |
| `ROOM_SVC_SLACK` | `1` | `0` 이면 Slack 연결(`server/src/connectors/slack.js`)을 꺼요. 워크스페이스 구성 토큰을 한 번 넣으면 봇마다 서버가 Slack 앱을 만들어요 |
| `ROOM_SVC_GOOGLE` | `1` | `0` 이면 Gmail·Google Calendar 연결(`server/src/connectors/google.js`)을 꺼요. 토큰은 주인 Mac 의 키체인에만 있고 Mac 이 1분마다 확인해요. 공개 주소가 필요 없어요 |
| `ROOM_SVC_ALLOW_LOCAL` | (빈 값) | `1` 이면 GitLab·Jira 연결이 http 주소와 사설망 주소를 받아요. 시험용 가짜 서버를 띄울 때만 쓰고 **운영은 비워 둬요**. 비워 두면 https 이고 DNS 로 푼 주소가 모두 공인 주소여야 하며, 서버는 확인한 그 IP 로만 연결해요(DNS rebinding 방지) |
| `ROOM_SVC_KEY_ROTATE` | (빈 값) | 값을 새로 바꿔 띄우면 켤 때 한 번 서비스 봇 열쇠(`<DB>.svc-secret.key`)를 새로 만들고 잠근 비밀값을 모두 다시 잠가요. 서버를 내린 채 `node src/server.js --rotate-svc-secret-key` 로도 같은 일을 해요 |

외부 연결 토큰과 웹훅 비밀값은 모두 `rooms.db.svc-secret.key` 로 잠가 DB 에 둬요.

### 코드에 고정된 제한

바꾸려면 `server/src/server.js` 의 `LIM` 을 고쳐요.

- 데이터 폴더의 디스크 여유가 500MB 보다 적으면 글·첨부 쓰기를 507(`disk_full`)로 거절해요.
- 첨부는 하나 20MB, 한 사람이 1분에 20개·1시간에 200MB, 글에 붙이지 않은 파일 20개까지예요. 개선 요청 첨부는 하나 100MB·전체 1GB 이고, 끝낸 지 90일이 지난 요청의 첨부는 지워요.
- 한 사람의 요청은 1분에 600건, 채널 만들기 1분에 10개, 사람 찾기 1분에 120번(한 번에 500명까지), 결정 기록 내보내기 1분에 10번, 서비스 봇 트리거 저장 1분에 20번, 소켓 10개까지예요. 인증 전 소켓은 접속 주소마다 50개까지예요. 자리가 꽉 차면 새 연결은 5초까지 줄을 서서(주소마다 250개, 서버 전체 1000개) 앞 연결이 인증하는 대로 들어가요. 회사 NAT 뒤 앱 수백 개가 서버를 다시 켠 직후 한꺼번에 붙어도 1013 없이 붙어요. 인증하지 않고 5초를 넘긴 소켓이 나온 주소는 1분 동안 줄을 세우지 않고 바로 1013 으로 닫아요.
- 한 접속 주소(IPv6 는 /64 묶음)는 로그인 여부와 상관없이 한꺼번에 3000건, 그 뒤로 1분에 6000건씩 보낼 수 있어요(웹훅 받기 `/hooks/` 는 받기 주소마다 따로 셈). 넘으면 429 와 `Retry-After`(초)로 답해요.
- 로그인은 (메일, 접속 주소)마다 10분에 8번 틀리면 그 주소를 10분 잠가요. 한 계정에 10분 동안 30번 틀리면 그 계정으로 로그인한 적 없는 주소의 새 로그인을 10분 막고 감사 기록에 남겨요.

### 서버 고유 번호

`/api/health` 의 `serverId` 는 DB 를 처음 열 때 만들어지고, 앱은 이 번호로 Mac 안의 자료를 서버별로 나눠요. **운영 DB 사본으로 시험 서버를 띄울 때는 먼저 `node src/server.js --new-server-id` 로 번호를 새로 만들어요.** 서버를 옮길 때(DB 를 그대로 복사)는 그대로 둬요.

## 상태 확인과 로그

- **`/api/health`**: `ok` 는 "이 주소가 ohabout 서버"라는 표시라 늘 `true` 예요. 서버가 제대로 도는지는 `healthy`(DB 에 실제로 쓰고 다시 읽어 봄)와 `problems`(이유 코드)로 봐요. 로그인 없이 읽는 응답이라 경고 문장·`lastBackup`·`lastBackupOk` 는 싣지 않아요.
  `problems` 는 컨테이너 안의 상태 확인(프록시를 거치지 않고 `127.0.0.1` 에서 부름)과 `X-Ohabout-Health-Token` 머리에 `ROOM_HEALTH_TOKEN` 값을 보낸 요청에만 실어요. 그 밖의 바깥 요청은 `healthy` 만 받아요(백업 실패·디스크 부족 같은 때를 골라 공격하지 못하게).

  | 코드 | 뜻 | `healthy` |
  |---|---|---|
  | `db_write_failed` | DB 에 쓰지 못함 | `false` |
  | `disk_full` · `disk_low` | 디스크 여유가 500MB 미만(쓰기 거절 중) · 1GB 미만 | 그대로 |
  | `files_full` · `files_nearly_full` | 첨부 상한에 닿음 · 90% | 그대로 |
  | `backup_failed` · `backup_check_failed` · `backup_stale` | 매일 백업 실패 · 사본 무결성 확인 실패 · 이틀 넘게 새 사본 없음 | 그대로 |
  | `event_loop_slow` | 최근 1분 사이 서버가 2초 넘게 멈춤 | 그대로 |
  | `no_tls` | HTTPS 가 아님 | 그대로 |

  경고 문장(`warnings`), `lastBackup`(가장 최근 사본의 날짜), `lastBackupOk`(마지막 백업이 무결성 확인을 통과했는지)는 **앱 관리자만** `GET /api/admin/health` 로 읽어요(관리자 로그인 토큰 필요, 앱의 설정 › 사용자 관리 › 서버 상태가 이 값을 보여요). 외부 감시는 `/api/health` 의 `healthy`·`problems` 만 보면 돼요(`problems` 는 감시 값을 보낼 때만 와요). `keeps: true` 는 이 서버가 대화를 보관한다는 표시예요.
- **스스로 끝내기:** 30초마다 DB 쓰기를 확인해 5번 연달아 실패하거나, 처리하지 못한 오류가 1분 안에 5번 나면 `fatal_exit` 를 남기고 끝나요. 재시작 정책이 다시 띄워요.
- **로그:** 한 줄에 JSON 하나예요(`docker logs ohabout | grep '"level":"error"'`). 요청 줄에는 방법·경로(번호는 가림)·상태·걸린 시간·사용자 번호가 있고, 1초 넘는 요청은 `"slow":true` 예요. 비밀값·글 내용·토큰·메일 주소는 남기지 않아요(`MAIL_TRANSPORT=log` 개발 서버의 `mail_log` 만 예외).
- **배포 때 로그 보존:** 배포 스크립트는 컨테이너를 지우기 전에 그 로그를 `data/logs/<시각>-old.log`·`<시각>-failed-new.log` 로 남겨요(뒤쪽 20MB, 최근 10개).
- **다운로드·방문 수:** 공식 사이트만 세요. 화면에는 100부터 보이고, 숨은 수까지 보려면 `docker exec -i ohabout node --no-warnings --input-type=module - /data/rooms.db < server/scripts/site-counts.mjs` 를 실행해요(총 다운로드와 최근 30일).

### 외부 장애 감시

서버와 다른 장애 영역의 호스트에서 Node.js 22.13 이상으로 1분마다 실행해요.

```bash
node --disable-warning=ExperimentalWarning server/src/operationalHealth.js https://chat.example.com /var/lib/ohabout-monitor/state.json
```

- 연속 3회 실패하면 `ohabout_unavailable`, 다음 정상 응답에 `ohabout_recovered` 를 JSON 한 줄로 남겨요. 정상은 `ok: true`, `product: "ohabout"`, `healthy: true` 가 모두 있는 응답이에요. `disk_full` 도 장애로 세요. `disk_full` 을 보려면 서버의 `ROOM_HEALTH_TOKEN` 과 같은 값을 `OHABOUT_HEALTH_TOKEN` 에 적어 실행해요(없으면 `problems` 를 받지 못해 `healthy` 만 봐요). 감시 자체가 실패하면 `ohabout_probe_failed` 와 종료 코드 1 이에요.
- 경보를 받으려면 `OHABOUT_HEALTH_WEBHOOK_URL` 에 JSON POST 를 받는 HTTPS 주소를 적어요. 수신기에는 `id`, `event`, `level`, `at`, 장애일 때 `cause` 만 가고, `Idempotency-Key` 헤더가 `id` 와 같아요. 전달이 실패하면 상태 파일에 두었다가 다음 실행에서 다시 보내요.
- 상태 파일과 옆의 `.lock.sqlite` 는 감시 계정만 읽을 수 있는 곳에 둬요.

## 대화 보관

서버는 잠긴 글과 첨부를 채널이 삭제될 때까지 갖고 있어요. 내용이 지워지는 경우는 글쓴이가 글을 지울 때, 채널이 삭제될 때(빈 채널 정리 포함), 1:1 대화에서 두 사람 모두 나간 글뿐이에요. DB(잠긴 글은 평문의 약 1.4배), 첨부 폴더, 그 사본이 계속 늘어나니 `files_nearly_full`·`disk_low` 를 운영 점검에 넣어요.

## 개선 요청을 이슈로 보내기

앱의 개선 요청을 GitHub 저장소 이슈로 자동으로 만들 수 있어요. `room.env` 에 두 줄을 적고 다시 띄우면 켜지고, 시작 로그에 `이슈 연동: GitHub(주인/저장소)` 가 나와요.

```
GITHUB_REPO=<owner>/<repo>
GITHUB_TOKEN=<fine-grained 토큰>
```

- 토큰은 그 저장소만 고르고 **Issues: Read and write** 만 줘요. 만료일을 두고 만료 전에 바꿔요. 토큰은 로그·응답·오류 문구에 남지 않아요.
- 라벨 `ohabout-feedback`, `kind::request`, `kind::issue` 는 없으면 만들어요. 이슈를 닫으면 ohabout 의 요청도 완료로 바뀌어요(10분마다 확인).
- 공개 모드나 계정 삭제를 쓰는 서버는 이슈에 요청 종류·번호만 남기고 내용과 첨부는 ohabout 에서 봐요.
- 계정 삭제 때 이슈도 지우려면 저장소 관리자 권한의 토큰을 `GITHUB_FEEDBACK_ERASURE_TOKEN` 으로 따로 넣어요.
- GitLab 프로젝트로 보내려면 `GITLAB_URL`·`GITLAB_PROJECT`·`GITLAB_TOKEN`(범위 `api`)을 적어요. GitHub 설정이 함께 있으면 GitHub 을 써요. 계정 삭제 때 정리하려면 `GITLAB_FEEDBACK_ERASURE_TOKEN` 을 넣어요(GitLab 17.4 이상).

## 팀원 설치용 앱 올리기

1. 앱을 만드는 Mac 에서 버전을 올린 뒤 묶어요. 설치된 앱은 서버가 알리는 버전보다 높아야 업데이트를 받으므로, 끝자리를 서버 버전 + 1 로 올려요(`scripts/next-version.mjs`, 서버에 앱이 아직 없으면 `none`). 저장소에는 되적지 않아요.

   ```sh
   cd app
   NOW=$(curl -fsS -H 'X-Room-Proto: 3' https://<서버 주소>/api/health | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).appVersion||"none"))')
   npm version "$(node scripts/next-version.mjs "$(node -p "require('./package.json').version")" "$NOW")" --no-git-tag-version --allow-same-version
   npm run release
   ```

    `server/downloads/` 에 `ohabout-<버전>-arm64.zip`, `version.json`, `version.json.sig` 가 생겨요. 서명 키는 `ROOM_RELEASE_KEY` 또는 `~/.config/ohabout/release-key.pem` 에 있어야 해요.
    `npm run release` 는 앱 안의 실행 파일을 안쪽부터 하나씩 Developer ID 인증서로 서명하고(hardened runtime, `app/build/entitlements.mac.plist`), Apple 공증을 받아 앱에 붙인 뒤 macOS 검사(`spctl`)를 통과해야만 ZIP 을 만들어요(`app/scripts/code-sign.mjs`, `app/scripts/notarize.mjs`). 공증하지 않은 앱은 웹에서 받으면 macOS 가 "악성 코드가 없음을 확인할 수 없습니다"라며 열지 않아요.
    공증에는 App Store Connect API 키(개발자 이상 역할)가 필요해요: `OHABOUT_NOTARY_KEY_PATH`(.p8)·`OHABOUT_NOTARY_KEY_ID`·`OHABOUT_NOTARY_ISSUER` 환경 변수, 또는 자격 파일 `~/.config/ohabout/appstore/asc.env`(`ASC_KEY_PATH`·`ASC_KEY_ID`·`ASC_ISSUER_ID`, 위치는 `OHABOUT_NOTARY_ENV` 로 바꿈). 첫 공증은 Apple 쪽에서 30분 넘게 걸릴 수 있어요. 시간이 다 되면 제출 번호를 알려 주고 멈추니, `xcrun notarytool wait <번호>` 로 결과를 받은 뒤 다시 실행해요.
2. `server/deploy.sh app` 으로 서버의 `downloads/` 에 올려요. 서버를 다시 띄울 필요는 없어요. 올리기 전에 서명과 ZIP 의 이름·길이·SHA-256 을 확인하고, 다르면 서버에 접속하지 않고 멈춰요. 올린 뒤 서버가 새 버전을 알리는지 확인해요.
3. 팀원에게 서버 주소를 알려 줘요. 브라우저로 열면 이 서버용 설치 안내(`/install`)가 나오고, 터미널에서는 `curl -fsSL <서버 주소>/install.sh | bash` 한 줄이에요.
4. 켜져 있는 앱은 다시 연결될 때(또는 3시간마다) 새 버전을 알아채고 "업데이트"를 보여 줘요. 설치된 앱은 같은 서명과 체크섬을 다시 확인한 뒤 업데이트해요.

- 서버를 먼저 올리고 그다음 앱 파일을 올려요.
- 설치 스크립트는 `ohabout.app` 을 `/Applications`(쓸 수 없으면 `~/Applications`, `INSTALL_DIR` 로 바꿈)에 넣고, 설정이 없을 때만 서버 주소를 적어요. 주소는 `PUBLIC_URL` 이 있으면 그 값이에요.
- `install.sh` 자체는 이 서버에서 오므로 서명으로 확인할 수 없어요. HTTPS 로 서비스해요.
- 정식 빌드의 앱은 `app/core/brand.mjs` 의 `PUBLIC_SITE_ORIGIN` 에 연결해요. 자기 서버용으로 배포하려면 이 값을 자기 주소로 바꿔 빌드해요.
- 자기 서명 키로 배포하려면 `cd app && node scripts/release-key.mjs` 로 키를 만들고, 출력된 공개 키를 `app/electron/releaseKey.mjs` 의 `RELEASE_PUBLIC_KEYS` 에 넣어 빌드해요. 공개 키가 다르면 설치된 앱이 업데이트를 받지 않아요.

## HTTPS

앞단 프록시(Caddy 등)가 HTTPS 를 맡는 구성을 권장해요. 이때 `room.env` 에는 `ROOM_TLS_CERT`·`ROOM_TLS_KEY` 를 적지 않고, `PUBLIC_URL=https://…`·`TRUST_PROXY=1`·`TRUSTED_PROXY_IPS=<컨테이너가 보는 프록시 주소>` 를 적어요.

서버가 직접 HTTPS 를 받게 하려면 `/srv/ohabout/tls/` 에 `cert.pem`(중간 인증서 포함)·`key.pem` 을 두고 uid 1000 만 읽게 한 뒤(`chown -R 1000:1000 tls && chmod 700 tls && chmod 600 tls/*`) `ROOM_TLS_CERT=/tls/cert.pem`, `ROOM_TLS_KEY=/tls/key.pem` 을 적어요. 배포 스크립트는 `tls/` 가 있으면 붙여 띄워요. 인증서를 바꾸면 컨테이너를 다시 띄워요.

인증서가 새었다고 의심되면 DB 에서 `DELETE FROM sessions` 를 실행해(모두 다시 로그인) 토큰을 버리고 관리자 비밀번호를 바꿔요.

## 백업과 되돌리기

- **쓰기와 정전:** DB 는 WAL 에 `synchronous=NORMAL` 로 써요. 커밋마다 디스크에 바로 맞추지(fsync) 않고 체크포인트(WAL 약 4MB 마다 자동) 때 맞춰요. 서버 프로세스가 죽어도 잃는 것은 없지만, 전원이 나가거나 OS 가 멈추면 마지막 몇 초의 쓰기(글·읽음 표시 등)를 잃을 수 있어요. DB 가 깨지지는 않아요. 계정 삭제 기록과 서버 보관 열쇠 교체는 따로 바로 맞춰 써요.
- **매일 백업(서버가 함):** 한국 시각 새벽 4시에 `VACUUM INTO` 로 `data/backups/rooms-<날짜>.db` 를 만들어요. 켤 때와 1시간마다 오늘 사본이 있는지 보고 없으면 만들어요. `PRAGMA integrity_check` 를 통과한 사본만 권한 600 으로 둬요. 사본에는 잠긴 본문까지 DB 전체가 들어 있어, 되돌려도 대화를 잃지 않아요. 방 열쇠 없이는 읽을 수 없어요.
- **첨부 백업:** 새 첨부만 잠긴 바이트 그대로 `data/backups/files/` 로 복사해요. 서버에서 사라진 첨부의 사본에는 `.gone-<날짜>` 꼬리를 붙이고 `ROOM_BACKUP_KEEP` 일 뒤 지워요.
- **배포 전 사본(스크립트가 함):** `backups/pre-deploy-<시각>/` 에 서버를 멈춘 뒤의 DB 와 관련 파일, 서비스 봇 열쇠를 두고 원본과 같은지 확인해요.
- **계정 삭제 기록:** 계정 삭제를 켠 서버는 `account-deletions-rooms.db.sqlite` 에 삭제 요청을 따로 기록해요(원문 이메일과 토큰은 없음). DB 사본을 복원할 때는 **최신 삭제 기록과 원래의 `rooms.db.signup-grant.key` 를 그대로 유지**해요. 둘 다 DB 사본과 별도로 보관해요.
- **디스크 장애:** 같은 디스크의 원본과 사본은 함께 사라질 수 있어요. 아래 암호화 백업을 다른 저장소에 둬요.

배포가 없는 기간에도 배포 사본의 보존 일수를 적용하려면 아래를 매일 실행해요.

```bash
docker run --rm --network none --read-only --cap-drop ALL --cap-add DAC_OVERRIDE \
  --security-opt no-new-privileges --user 0 \
  -v /srv/ohabout/backups:/deployment-backups -e ROOM_DEPLOY_BACKUP_KEEP_DAYS=14 \
  ohabout-server:latest node --no-warnings src/pruneDeploymentBackups.js /deployment-backups
```

### 외부 저장소용 암호화 백업

운영 호스트에서 Node.js 22, GnuPG, tar 로 만들어요. DB, 가입 증명 키, 계정 삭제 기록, DB 가 가리키는 첨부를 한 묶음으로 암호화해요. 서비스 봇 열쇠(`<DB>.svc-secret.key`)는 묶음에서 빠지니 권한 600 으로 따로 보관해요.

```bash
# 복구 키(32바이트 난수 16진수 한 줄)를 한 번 만들고 운영 데이터와 다른 곳에 보관
(umask 077; set -C; openssl rand -hex 32 > "$BACKUP_KEY_FILE")

# 전체 사본(파일 이름은 늘 새 이름으로)
node --no-warnings server/src/offsiteBackup.js create /srv/ohabout/data "$BACKUP_ARCHIVE" "$BACKUP_KEY_FILE"

# 삭제 기록은 따로
node --no-warnings server/src/offsiteBackup.js journal /srv/ohabout/data "$DELETION_JOURNAL_ARCHIVE" "$BACKUP_KEY_FILE"
```

만든 `.gpg` 파일은 서버와 장애 영역이 다른 저장소(예: S3 버킷)로 보내요. 전체 사본과 삭제 기록의 전송은 서로 다른 작업으로 돌려, 한쪽이 실패해도 다른 쪽은 계속 가게 해요. 생성 중인 `.ohabout-offsite-*` 폴더는 전송에서 빼요.

복구는 비어 있는 새 폴더로 해요. 원래 서버 경로에 직접 복원하지 않아요.

```bash
node --no-warnings server/src/offsiteBackup.js restore "$BACKUP_ARCHIVE" "$RESTORE_DIR" "$BACKUP_KEY_FILE" \
  --deletion-journal "$DELETION_JOURNAL_ARCHIVE"
ROOM_DB="$RESTORE_DIR/rooms.db" node --no-warnings server/src/recoverAccountDeletions.js --state
```

도구는 무결성·DB·첨부를 확인하고, 최신 삭제 기록을 적용하고, 번호를 100만 올린 뒤에 폴더를 내놓아요. 삭제 기록을 쓴 적이 없는 서버는 `--deletion-journal` 없이 복원해요.

### 손으로 되돌리기

배포 스크립트는 새 서버가 뜨지 않으면 스스로 되돌려요. 아래는 배포가 끝난 뒤 문제를 발견했을 때의 순서예요.

새 서버는 DB 를 열 때 표·열을 자동으로 더해요. **이전 코드로 되돌릴 때는 배포 전 DB 사본도 함께 되돌려요.** DB 를 둔 채 이전 이미지만 띄우면 동작을 보장하지 못해요. DB 를 되돌리면 배포 뒤에 올라온 글은 사라져요.

```bash
# 서버에서
BASE=/srv/ohabout
ls -1d $BASE/backups/pre-deploy-*            # 되돌릴 시각을 골라요
SNAPSHOT="$BASE/backups/pre-deploy-<시각>"
test -s "$SNAPSHOT/rooms.db"
docker run --rm -v "$BASE/data:/data" --env-file "$BASE/room.env" ohabout-server:prev \
  node --no-warnings src/recoverAccountDeletions.js --state
mkdir -p $BASE/data/logs && docker logs --timestamps ohabout 2>&1 | tail -c 20000000 > $BASE/data/logs/$(date +%Y%m%d-%H%M%S)-before-rollback.log
docker rm -f ohabout
FAILED_COPY="$BASE/backups/failed-$(date -u +%Y%m%d-%H%M%S)"
mkdir -m 700 "$FAILED_COPY"
for f in rooms.db rooms.db-wal rooms.db-shm rooms.db-journal rooms.db.svc-secret.key rooms.db.svc-secret.key.next; do
  if [ -f "$BASE/data/$f" ]; then mv "$BASE/data/$f" "$FAILED_COPY/"; fi
  if [ -f "$SNAPSHOT/$f" ]; then
    cp -p "$SNAPSHOT/$f" "$BASE/data/$f"
    chown 1000:1000 "$BASE/data/$f"
    chmod 600 "$BASE/data/$f"
  fi
done
# 번호 올리기(아래 설명): 꼭 옛 서버를 띄우기 전에
docker run --rm -v $BASE/data:/data ohabout-server:prev node --no-warnings -e "const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync('/data/rooms.db'); console.log(db.prepare('UPDATE sqlite_sequence SET seq = seq + 1000000').run().changes); db.close();"
# --state 가 required 면 삭제 기록을 다시 적용한 뒤 시작해요
docker run --rm -v "$BASE/data:/data" --env-file "$BASE/room.env" ohabout-server:prev \
  node --no-warnings src/recoverAccountDeletions.js --apply
docker run -d --name ohabout --restart unless-stopped \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
  --memory 1g --pids-limit 200 --log-opt max-size=10m --log-opt max-file=5 \
  -p 127.0.0.1:8768:4610 -v $BASE/data:/data -v $BASE/downloads:/downloads:ro \
  --env-file $BASE/room.env ohabout-server:prev
curl -fsS https://chat.example.com/api/health
```

- `tls/`·`push/` 를 쓰면 `-v $BASE/tls:/tls:ro`, `-v $BASE/push:/push:ro` 도 더해요.
- `:prev` 는 직전 이미지예요. 더 앞의 이미지는 `ohabout-server:prev-<시각>` 으로 남아 있어요(`docker images ohabout-server`).
- 하루치만 되돌리면 될 때는 `data/backups/rooms-<날짜>.db` 를 `data/rooms.db` 로 복사해도 돼요(`rooms.db-wal`·`-shm` 은 지움). 그날 뒤에 지워진 첨부가 필요하면 `data/backups/files/<채널>/<파일>.gone-<날짜>` 의 꼬리를 떼어 `data/files/<채널>/` 에 둬요. 이때도 번호 올리기를 해요.
- 서비스 봇 웹훅이나 외부 연결을 쓰던 시점의 DB 로 되돌릴 때는 같은 시점의 `rooms.db.svc-secret.key` 도 함께 되돌려요.

#### 되돌린 뒤 번호 올리기

DB 를 예전 사본으로 되돌리면 그 뒤에 쓰였던 글·채널·공간 번호를 서버가 다시 써요. 그 번호를 이미 받아 둔 앱은 새 글을 "열 수 없는 글"로 보거나 열쇠를 기다리게 돼요. 그래서 **사본으로 되돌린 DB 는 서버를 띄우기 전에 `sqlite_sequence` 를 100만 올려요**(위 명령). 번호가 건너뛰어도 순서만 쓰므로 괜찮아요. 배포 스크립트의 스스로 되돌리기는 이것을 자동으로 해요. 되돌린 사실은 팀원에게도 알려요.

## 파일 권한

- 배포 스크립트는 `data` 폴더를 700, DB 파일을 600 으로 좁히고, 서버도 새 파일을 소유자만 읽게 만들어요(umask 077).
- 세션 토큰은 DB 에 SHA-256 값만 있어 DB 나 백업으로 로그인할 수 없어요. 그래도 잠긴 대화와 열쇠가 들어 있으니 권한은 좁게 둬요.
- SSH 로 들어올 수 있는 계정과, 호스트의 uid 1000 계정(컨테이너 계정과 번호가 같아 `data` 를 읽을 수 있음)이 누구인지 확인해요.

## 통신 판 번호

앱은 요청마다 통신 판 번호를 `X-Room-Proto` 헤더로 보내요(소켓은 첫 메시지 `{ "type": "auth", "token": "…", "proto": "3" }`). 3 보다 낮거나 없으면 `/api/health` 를 빼고 426(`update_required`)으로 돌려보내고, 소켓은 4401 로 닫아요. 서버는 비밀번호를 받지 않고 앱이 비밀번호로 계산한 로그인용 값만 받아요.

소켓은 토큰 없이 붙은 뒤 첫 메시지로 인증해요. 토큰이 틀리거나 끝났으면 4401(다시 로그인), 5초 안에 `auth` 가 오지 않으면 4400(다시 연결)으로 닫아요.

## 회사와 가입 확인

여러 회사 사람이 한 서버를 쓸 수 있어요. **회사**는 메일 도메인(`@` 뒤 전체, 소문자)이고, gmail.com 같은 **공개 메일 도메인**에는 회사가 없어요.

- **가입 인증번호:** 앱이 `POST /api/signup/code { email }` 로 6자리 번호를 받고, `POST /api/signup` 에 `code` 를 실어 가입해요. 10분 유효, 5번 틀리면 무효예요. 같은 메일 1분에 1번·하루 10번, 같은 접속 주소 1시간에 30번까지예요. DB 와 감사 기록에는 메일 해시만 둬요.
- **누가 승인하는지:** 첫 가입자는 바로 앱 관리자이고, 회사 메일이면 그 회사의 대표 관리자이기도 해요. 그 밖에는 승인 대기이고, 공개 메일 도메인과 회사 관리자가 없는 회사는 앱 관리자가, 회사 관리자가 있는 회사는 회사 관리자가 승인해요. 회사 관리자가 없는 회사의 첫 신청자를 승인하면 그 사람이 회사 관리자가 돼요.
- **회사 관리자:** 회사마다 0~1명이에요. 자기 회사의 가입을 `GET /api/org/pending`·`PATCH /api/org/users/:id` 로 승인·거절하고, 옛 앱이 보내는 `PATCH /api/org/settings { autoApprove: true }` 는 항상 409(`company_approval_required`)로 거절해요. 같은 회사 가입자는 인증번호로 이메일을 확인해도 회사 관리자가 승인해야 들어와요.
- **사람 찾기:** `GET /api/users?spaceId=` 는 그 워크스페이스 구성원을 돌려줘요. 전체 워크스페이스는 가입한 사람 모두라 회사와 상관없이 모두 보이고(DM·채널 초대 대상), 팀 공간은 그 공간 구성원만 보여요. `spaceId` 없이 부르는 옛 앱은 같은 회사 사람만 받고, 검색어가 메일 주소 전체와 같으면 다른 회사 사람도 그 한 명만 돌려줘요. 회사 워크스페이스에는 같은 회사 사람만 넣을 수 있고(`org_space_member`), 여러 회사 프로젝트는 누구나 넣을 수 있어요. 전체 워크스페이스 열쇠 요청은 같은 회사 사람과 앱 관리자에게만 가요.

### 첫 관리자

계정이 하나도 없는 서버에서 인증번호를 요청하면 메일 대신 서버 로그에만 번호를 남겨요. 메일을 받을 수 없는 주소로도 첫 관리자를 만들 수 있게요.

```bash
docker logs ohabout 2>&1 | grep bootstrap_code | tail -1
```

## 가입 확인 메일(AWS SES)

1. SES 에서 보내는 도메인을 인증해요(DKIM). 새 계정은 샌드박스라 운영 전에 프로덕션 사용을 신청해요.
2. 서버(EC2)의 인스턴스 역할에 `ses:SendEmail` 을 허용해요. 서버는 키 없이 이 역할의 임시 자격 증명을 써요.
3. 컨테이너에서 인스턴스 메타데이터(IMDSv2)에 닿도록 hop 제한을 2로 둬요(`aws ec2 modify-instance-metadata-options --instance-id <id> --http-put-response-hop-limit 2 --http-tokens required`). 1이면 메일이 `mail_failed` 로 실패해요.
4. `room.env` 에 `MAIL_TRANSPORT=ses`, `MAIL_FROM=ohabout <no-reply@example.com>`(필요하면 `AWS_REGION`)을 적고 배포해요. 시작 로그에 `가입 인증번호: 켜짐(메일 ses)` 이 나와요.

비밀번호 재설정(`ROOM_ACCOUNT_RECOVERY=1`)도 같은 메일 설정을 써요. 8자리 번호는 10분 동안 한 번 쓸 수 있고 서버 메모리에만 둬요. 복구가 끝나면 이전 세션과 푸시 등록을 거둬요. 다시 정한 사람에게는 다른 구성원의 앱이 전에 있던 채널과 다이렉트 메시지를 묻지 않고 다시 열어 줘요.

관리자가 만든 임시 비밀번호로 새 비밀번호를 정할 때도 이 번호가 있어야 해요. `ROOM_ACCOUNT_RECOVERY` 를 끈 서버도 마찬가지예요. 임시 비밀번호는 관리자도 알아서, 번호가 없으면 관리자가 그 사람 대신 들어올 수 있기 때문이에요.

### 메일을 쓰지 않는 서버의 인증번호

메일 설정이 없으면(`MAIL_TRANSPORT` 를 비우거나 `log`) 임시 비밀번호로 들어오는 사람의 번호를 서버 로그에 남겨요. 앱에는 "서버를 운영하는 사람에게 인증번호를 받아 주세요"라고 보여요. 관리 화면에는 번호가 보이지 않아요.

```bash
docker logs ohabout 2>&1 | grep reset_code | tail -1
```

로그 줄의 `email` 이 그 사람의 주소인지 보고, **전화하거나 만나서 본인인지 확인한 뒤** `code` 를 알려 줘요. 이 번호와 임시 비밀번호를 함께 가진 사람은 그 사람의 대화를 모두 볼 수 있어요. 번호는 10분 동안 한 번 쓸 수 있고, 지나면 앱에서 다시 받으면 돼요.

## 감사 기록

관리 동작(공간 구성원 넣고 빼기, 공간 지우기·되살리기, 비밀번호 재설정, 사용자 중지·다시 사용, 가입 승인·거절, 관리자·회사 관리자 지정, 가입 설정 변경, 빈 채널 정리 등)은 DB 의 `audit` 표에 누가·무엇을·언제로 남아요. 앱의 설정 › 사용자 관리에서 최근 100건을 봐요. 지우는 API 는 없어요.

## 폰 앱 출처와 폰 알림

폰 앱(Capacitor, iOS·Android 모두 `com.ohabout.mobile`)을 위한 설정이에요. 설계는 [모바일 설계안](../docs/mobile-design.md)에 있어요.

### 출처(CORS)

- 폰 앱의 웹 화면 출처는 `capacitor://localhost`(iOS)·`https://localhost`(Android)예요. 서버는 `APP_ORIGINS` 의 출처에만 OPTIONS 응답과 CORS 머리를 줘요. `/ws` 도 같은 목록으로 받아요.
- 그 밖의 출처가 붙은 바꾸는 요청과 소켓은 `cross_site`(403)로 거절해요. Mac 앱은 Origin 을 보내지 않아요.
- 로그인은 `Authorization: Bearer` 라 `Access-Control-Allow-Credentials` 는 주지 않아요.
- 앞단 프록시가 경로를 골라 넘긴다면 OPTIONS 와 `/api/me/devices`·`/api/me/push`·`/api/me/push/test`·`/api/me/push-prefs`·`/api/me/badge` 도 넘겨야 해요.

### 원격 내 AI 중계

폰에서 같은 사용자의 Mac 에이전트를 쓰는 기능([원격 내 AI](../docs/remote-ai.md))은 `/ws` 의 `{ type: 'remote' }` 메시지로 오가요. 서버는 같은 사용자의 폰과 Mac 사이에서만 넘기고, 본문은 사용자 열쇠로 잠겨 있어 읽지 못하며 저장하지 않아요. 따로 켤 설정은 없어요. 원격 메시지 하나는 256KB 까지예요(그 밖의 소켓 메시지는 64KB).

### 폰 알림(푸시) 켜기

키가 없으면 폰 알림만 꺼진 채 동작해요. 켜졌는지는 시작 로그의 `폰 알림: iOS 켜짐 · Android 꺼짐` 줄과 `/api/health` 의 `push` 로 봐요. 서버는 `api.push.apple.com`·`oauth2.googleapis.com`·`fcm.googleapis.com` 으로 HTTPS 를 내보내요.

1. **APNs 키(iOS):** Apple Developer › Keys 에서 APNs 키를 만들고 `AuthKey_<키 ID>.p8` 을 받아요(한 번만 받을 수 있음). 앱 식별자에 Push Notifications 기능을 켜요.
2. **Firebase 서비스 계정(Android):** Firebase 프로젝트에 Android 앱을 추가하고, 프로젝트 설정 › 서비스 계정에서 새 비공개 키(JSON)를 받아요. Cloud Messaging API(V1)를 켜요.
3. **파일 두기:** 키 파일은 저장소·DB·로그에 두지 않고 서버의 `/srv/ohabout/push/` 에만 둬요.

   ```bash
   sudo install -d -m 700 -o 1000 -g 1000 /srv/ohabout/push
   sudo install -m 600 -o 1000 -g 1000 AuthKey_ABCDE12345.p8 /srv/ohabout/push/
   sudo install -m 600 -o 1000 -g 1000 fcm-service-account.json /srv/ohabout/push/
   ```

4. **`room.env` 에 적기:** 경로는 컨테이너 안 경로예요.

   ```
   APNS_KEY_FILE=/push/AuthKey_ABCDE12345.p8
   APNS_KEY_ID=ABCDE12345
   APNS_TEAM_ID=TEAM123456
   APNS_ENV=production
   FCM_SERVICE_ACCOUNT_FILE=/push/fcm-service-account.json
   ```

5. **배포:** 배포 스크립트는 `push/` 가 있으면 `-v /srv/ohabout/push:/push:ro` 로 붙여요. `--check` 는 키 파일의 모양을 확인하고, 셋 중 일부만 적었으면 멈춰요.

- 보내기 실패는 5초·30초·2분 뒤 다시 시도하고(가던 중에 상대가 연결을 닫아 끊긴 것은 곧바로·30초·2분, 로그의 `reason` 은 `closed`), 더는 쓸 수 없는 토큰은 지워요.
- 알림에는 대화 본문이 없어요(서버는 모름). 제목은 채널 이름(다이렉트 메시지면 보낸 사람), 본문은 종류 문구, 배지는 안 읽은 수예요. 에이전트 작업·서비스 봇 알림은 작업 제목·봇 이름이 제목이고 본문은 상태만이에요. 채널·사람·봇 이름과 작업 제목은 Apple·Google 을 거쳐요.

### 기기별 세션

- 로그인할 때 기기 종류(`mac`·`mobile`)와 이름이 실려요. 앱의 설정 › 계정에서 기기 목록을 보고 기기별로 로그아웃할 수 있어요.
- 폰 세션은 쓸 때마다 14일 뒤로 늘어나고, 로그인한 때부터 30일이 지나면 다시 로그인해요. Mac 세션은 로그인부터 30일이에요.

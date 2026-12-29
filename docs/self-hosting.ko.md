# Oh! About 직접 운영하기

[README](../README.ko.md) · [English](self-hosting.md)

팀에서 쓸 서버를 운영하거나, 내 컴퓨터에 서버를 띄워 앱이 연결되는지 확인할 수 있어요. 서버는 Node.js 22를 쓰고, 자료는 SQLite와 첨부 폴더에 보관해요. 에이전트는 사용자 각자의 Mac에서 실행해요.

## 내 컴퓨터에서 실행하기

저장소에서 아래 명령으로 내 컴퓨터에서만 접속할 수 있는 서버를 띄워요.

```sh
cd server
npm ci
HOST=127.0.0.1 npm start
```

다른 터미널에서 응답에 `"healthy":true`가 있는지 확인해요.

```sh
curl -fsS http://localhost:4610/api/health
```

[http://localhost:4610/install](http://localhost:4610/install)을 열면 이 서버의 설치 안내를 볼 수 있어요. 새 서버의 설치 페이지에는 이 서버용 앱을 배포한 뒤에 다운로드 파일이 표시돼요. 개발용 앱은 배포 파일 없이 실행할 수 있어요. Apple Silicon Mac에서 저장소를 열고 아래 명령을 실행해요.

```sh
cd app
npm ci
ROOM_USER_DATA="$(mktemp -d)" ROOM_SERVER_URL=http://localhost:4610 npm start
```

새 데이터베이스에 처음 가입한 계정이 서버 관리자가 돼요. 기본 로컬 설정에서 메일 발송을 설정하지 않았으면 가입에 인증번호가 필요 없어요. 이후 계정은 이 서버의 승인 정책을 따라요. 기본 데이터베이스 파일은 `server/data/rooms-v2.db`예요. 별도로 시험하려면 `ROOM_DB`에 새 데이터베이스 경로를 지정하고 `PORT`를 비어 있는 포트로 설정해요.

## 로컬 컨테이너로 실행하기

저장소에서 Docker 명령을 실행해요. 포트는 내 컴퓨터에만 열리고, 컨테이너를 종료해도 이름을 붙인 볼륨에 데이터베이스와 첨부 파일이 남아요.

```sh
docker build -t ohabout-server ./server
docker run --rm --name ohabout-local \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
  -p 127.0.0.1:4610:4610 -v ohabout-local-data:/data ohabout-server
```

위와 같은 방법으로 서버 상태를 확인하고 개발용 앱을 연결해요. 앞에서 실행한 서버가 4610 포트를 쓰고 있다면 먼저 종료해요.

## 팀 서버 운영하기

- 컨테이너 앞에 Caddy 같은 HTTPS 프록시를 두고 `/data`에 영구 저장소를 연결해요. `PUBLIC_URL`에 앱이 접속할 주소를 넣고, `ALLOWED_HOSTS`와 프록시 구성에 맞는 `TRUST_PROXY`, `TRUSTED_PROXY_IPS`를 설정해요.
- 인터넷에 여는 서버는 `PUBLIC_MODE=1`, HTTPS, 신뢰할 프록시, AWS SES(`MAIL_TRANSPORT=ses`, `MAIL_FROM`)를 설정해요. 가입할 때 이메일을 인증하고, 계정 승인은 서버 정책을 따라요. 팀에 주소를 알리기 전에 운영자가 먼저 가입해요.
- 팀에 배포할 앱은 빌드 전에 `app/core/brand.mjs`의 `PUBLIC_SITE_ORIGIN`을 내 서버 주소로 바꿔요. Mac 배포본을 만들려면 자체 릴리스 키, Developer ID 서명, Apple 공증이 필요해요. ZIP과 서명한 버전 정보를 서버의 다운로드 폴더에 올리면 설치 페이지에서 내려받을 수 있어요.
- 데이터베이스와 첨부, 복원에 쓰이는 관련 파일을 함께 백업해요. 복사본은 다른 저장소에도 보관하고 운영 전에 복원을 시험해요.

프록시 구성, 환경 변수, 가입 메일, 배포 서명, 상태 확인과 백업·복원 절차는 [서버 배포와 자체 호스팅](../server/deploy.md)에 있어요.

# 기여 안내

<p><a href="CONTRIBUTING.md">English</a> · <strong>한국어</strong></p>

Oh! About에 관심을 가져 주셔서 고마워요. 버그 알리기, 기능 제안, 문서 고치기, 코드 기여 모두 환영해요. 참여하는 모든 분은 [행동 강령](CODE_OF_CONDUCT.md)을 지켜 주세요.

처음이라면 [`good first issue`](https://github.com/mr-yuns/ohabout/labels/good%20first%20issue) 라벨이 붙은 이슈부터 골라 보세요. 맡고 싶은 이슈가 있으면 댓글로 알려 주세요. 겹치지 않게 맡겨 드려요. 알맞은 이슈가 없으면 [이슈의 질문 양식](https://github.com/mr-yuns/ohabout/issues/new/choose)으로 무엇부터 하면 좋을지 물어봐 주세요.

이슈와 PR 설명, 리뷰는 한국어와 영어 가운데 편한 말로 써 주세요. 커밋 메시지, PR 제목, 브랜치 이름은 늘 영어로 써요.

## 개발 환경

- **Node.js 22** 가 필요해요(서버가 `node:sqlite` 를 써요). 저장소 맨 위의 `.nvmrc` 로 `nvm use` 하면 맞춰져요.
- Mac 앱(`app/`)은 macOS 에서만 빌드하고 실행해요. 설치할 때 터미널용 네이티브 모듈을 준비해요(`app/scripts/prepare-pty.mjs`).
- 모바일 앱(`mobile/`)의 화면은 어느 OS 에서나 브라우저로 볼 수 있고, iOS 빌드는 Xcode, Android 빌드는 JDK 21 과 Android SDK 가 필요해요.

각 폴더는 따로 설치해요. 터미널을 나눠 서버와 앱을 함께 띄우면 돼요.

```sh
# 서버: http://localhost:4610
cd server && npm ci && npm start

# Mac 앱: 개발 빌드는 http://localhost:4610 에 붙어요(ROOM_SERVER_URL 로 바꿀 수 있음)
cd app && npm ci && npm start

# 모바일 화면: http://localhost:5299
cd mobile && npm ci && npm run dev
```

자세한 것은 [README](README.ko.md#개발하기), [모바일 개발 안내](mobile/README.md), [서버 배포](server/deploy.md)를 봐 주세요.

## 시험

바꾼 폴더에서 `npm test` 를 돌려요. GitHub Actions 는 PR 마다가 아니라 [릴리즈 브랜치](#릴리즈-브랜치)를 `main` 으로 올릴 때 다시 돌리니, PR 을 열기 전에 꼭 돌려 주세요([CI](docs/ci.md)).

```sh
cd server && npm test
cd app && npm test
cd mobile && npm test
```

- 동작을 바꾸거나 버그를 고치면 시험을 함께 더해 주세요.
- `test.skip`·`.only` 를 남기지 않아요.

## 커밋과 PR 제목

누구나 읽을 수 있게 커밋 메시지와 PR 제목은 **영어**로 쓰고 [Conventional Commits](https://www.conventionalcommits.org/) 형식을 따라요. PR 은 squash 로 병합하므로 **PR 제목이 그대로 [릴리즈 브랜치](#릴리즈-브랜치)의 커밋 메시지**가 돼요. CI 의 `pr-title` 검사가 형식을 확인해요.

```
<type>(<scope>): <summary>
```

- `type`: `feat`, `fix`, `docs`, `refactor`, `test`, `perf`, `build`, `ci`, `chore`, `revert` 중 하나예요.
- `scope`(선택): `server`, `app`, `mobile`, `docs`, `ci`, `deps` 처럼 바꾼 곳이에요.
- `summary`: 영어 명령형 현재 시제로, 소문자로 시작하고 끝에 마침표를 찍지 않아요. 제목 전체는 72자 이내예요.
- 호환되지 않는 변경은 `feat(server)!: ...` 처럼 `!` 를 붙이고 본문에 `BREAKING CHANGE:` 를 적어요.

```
feat(app): pick a scheduled send time from the composer clock button
fix(server): limit push sender names to 40 characters
docs: add the restore order to the server backup guide
```

한 커밋에는 한 가지 일만 담아요. PR 안의 커밋은 squash 로 하나가 되니 정리하지 않아도 되지만, 영어로 같은 형식에 맞춰 써 주세요. 한국어 커밋 메시지가 있으면 `pr-title` 검사가 막아요.

## 릴리즈 브랜치

끝난 작업은 릴리즈 브랜치에 모아 두었다가 한 번에 배포해요. 메인테이너와 기여자 모두, 작은 수정과 문서까지 모든 변경이 같은 방식을 따라요.

```
fix/push-sender-name ─┐
feat/scheduled-send  ─┼─> release/1-0-1 ─> main ─> 1.0.1 배포
docs/backup-order    ─┘
```

1. 릴리즈 브랜치 이름은 다음에 배포할 버전에서 점을 `-` 로 바꿔 지어요. 1.0.1 이면 `release/1-0-1` 이에요. 한 번에 하나만 두어요. 메인테이너가 `main` 에서 만들고, 배포가 끝나면 바로 다음 것을 만들어요.
2. 작업 브랜치는 릴리즈 브랜치에서 만들고, PR 도 `main` 이 아니라 릴리즈 브랜치로 열어요.
3. 그 버전에 넣을 것이 모두 모이면 메인테이너가 릴리즈 브랜치에서 `main` 으로 PR 하나를 열어요. 제목은 `feat: release Oh! About 1.0.1` 처럼 써요. 전체 시험은 여기서 돌고, 통과하면 병합해서 배포해요.

**`main` 에는 릴리즈 브랜치만 병합할 수 있어요.** 그 밖에 `main` 으로 연 PR 은 `pr-title` 검사가 막아요. Dependabot 의 자동 업데이트 PR 만 예외예요. 자동 업데이트 등으로 `main` 이 앞서면 메인테이너가 릴리즈 브랜치에 `main` 을 병합하고 그 병합 커밋을 바로 push 해요. 이때는 PR 을 쓰지 않아요. squash 하면 `main` 과의 연결이 끊겨 릴리즈 PR 이 충돌해요.

급한 수정은 바로 다음 번호를 써요. `release/1-0-1` 에 이미 작업을 모으고 있었다면, 메인테이너가 그 브랜치에서 `release/1-0-2` 를 만들어 모으던 작업을 옮기고, `release/1-0-1` 은 `main` 에서 다시 만들어 그 수정만 담아요. 배포에 들어가지 못한 작업은 다음 릴리즈 브랜치 위로 rebase 해요.

사용자에게 보이는 변경이면 `app/src/whats-new.md` 의 다음 버전 아래에 한 줄을 더해요([쓰는 법](docs/ci.md)). 제목의 날짜는 배포할 때 메인테이너가 정해요.

## 브랜치 이름

브랜치 이름은 커밋과 같은 type 을 써서 `<type>/<짧은-설명>` 으로 지어요. 설명은 영어 소문자 낱말을 `-` 로 이어요.

```
feat/scheduled-send
fix/push-sender-name
docs/backup-restore-order
```

- `type` 은 `feat`, `fix`, `docs`, `refactor`, `test`, `perf`, `build`, `ci`, `chore`, `revert` 중 하나예요.
- 설명에는 `a-z`, `0-9`, `-` 만 쓰고, 전체 이름은 50자 안으로 해요.
- 메인테이너와 포크에서 기여하는 분 모두 같은 규칙을 따라요. 모든 PR 을 `pr-title` 검사가 확인해요. PR 을 연 뒤에는 브랜치를 바꿀 수 없으니 열기 전에 이름을 맞춰 주세요.
- 메인테이너만 만드는 [릴리즈 브랜치](#릴리즈-브랜치)(`release/1-0-1`)와 Dependabot 브랜치(`dependabot/...`)는 예외예요.
- PR 이 병합되면 그 브랜치는 삭제해요. 이 저장소 안의 브랜치는 GitHub 가 자동으로 지우고, 포크의 브랜치는 병합된 PR 의 **Delete branch** 로 지워 주세요. 다음 작업은 릴리즈 브랜치에서 새 브랜치로 시작해요.

## Pull request

1. 저장소를 포크하고 지금의 [릴리즈 브랜치](#릴리즈-브랜치)(예: `release/1-0-1`)에서 [브랜치 이름 규칙](#브랜치-이름)에 맞게 브랜치를 만들어요(예: `fix/push-sender-name`).
2. 바꾼 폴더의 `npm test` 가 통과하는지 확인해요.
3. 릴리즈 브랜치를 대상으로 PR 을 열고(GitHub 가 `main` 을 먼저 골라 두니 바꿔 주세요), 무엇을 왜 바꿨는지와 어떻게 확인했는지 적어요. 화면이 바뀌었으면 스크린샷을 붙여요.
4. 리뷰에서 나온 의견을 반영하면 메인테이너가 병합해요.

큰 변경(새 기능, 통신 형식·DB 구조·암호화 방식 변경)은 먼저 이슈로 방향을 맞춰 주세요. 특히 종단간 암호화와 관련된 변경은 [종단간 암호화 설계안](docs/e2ee-design.md)과 맞는지 함께 봐요.

## 화면 문구와 용어

- 화면에 보이는 글은 [화면 용어표](docs/glossary.md)를 따라요. 같은 뜻은 한 낱말로 써요(예: "채널", "다이렉트 메시지", "워크스페이스").
- 말투는 부드러운 해요체예요. 짧은 상태 표시는 명사형으로 써요.
- 설치된 앱 이름과 운영체제 메뉴에서 찾아야 하는 이름은 **OhAbout**으로 써요. 앱 안의 문구, 알림 본문, 계정 이메일, 공식 사이트, GitHub에는 **Oh! About**을 써요. 식별자는 소문자 그대로 둬요: `com.ohabout`, `ohabout://`, `ohabout.com`, 내부 앱 이름 `ohabout`(키체인·데이터 폴더), 파일 이름과 명령.
- `app/test/screenTerms.test.mjs` 가 쓰지 않는 말을 검사해요.
- 화면을 새로 만들거나 고칠 때는 [디자인 원칙](docs/design/principles.md)부터 읽어요.

## 번역

Oh! About은 언어 팩이 있는 언어라면 어떤 언어로도 쓸 수 있어요. 내 언어로 옮기거나 번역을 고치려면 [번역 안내](docs/i18n/README.ko.md)를 따라 주세요. `node ci/i18n-new.mjs` 로 팩을 시작하고 `node ci/i18n-status.mjs` 로 확인하는 방법, pull request 에 넣을 것을 적어 두었어요.

코드에서 화면 글을 더하거나 고칠 때는 사전(`app/core/i18n/ko`, `app/core/i18n/en`, 둘 다 빠짐없이)에 넣고, 화면 코드에서 특정 언어를 묻는 분기를 만들지 않아요. 보이는 글을 건드리는 변경은 같은 pull request 에서 한국어와 영어를 함께 고쳐요. 서버 오류, 채널 메시지, 폰 기본 문자열, 돌려야 할 검사까지 전체 점검표는 [AGENTS.md](AGENTS.md#localization-is-part-of-every-change)에 있어요.

## 공식 빌드와 운영

www.ohabout.com 에 나가는 공식 앱의 버전 번호, 서명, 배포는 메인테이너가 따로 맡아요. 기여자는 [릴리즈 브랜치](#릴리즈-브랜치)에 병합되는 PR 까지만 신경 쓰면 돼요. 직접 서버를 운영하려면 [서버 배포](server/deploy.md)를 봐 주세요.

## 비밀값과 개인 정보

- 토큰, 키, 비밀번호, 인증서, `.env`·`room.env` 파일을 커밋하지 않아요.
- 시험과 문서에는 실제 사람 이름, 메일 주소, 실제 서버 주소를 넣지 않아요. 예시 주소는 `example.com` 을 써요.
- 실수로 비밀값을 올렸다면 바로 그 값을 폐기하고 메인테이너에게 알려 주세요.

## 보안 문제

보안 취약점은 공개 이슈에 올리지 말고 [SECURITY.md](SECURITY.md)의 안내대로 비공개로 알려 주세요.

## 라이선스

기여한 코드는 이 저장소의 [MIT 라이선스](LICENSE)로 배포돼요.

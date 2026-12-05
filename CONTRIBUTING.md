# 기여 안내

ohabout 에 관심을 가져 주셔서 고마워요. 버그 알리기, 기능 제안, 문서 고치기, 코드 기여 모두 환영해요.

> **English summary.** Thanks for your interest! Set up with Node.js 22, run `npm ci` and `npm test` in each package you touch (`server/`, `app/`, `mobile/`). Use Conventional-Commit style prefixes (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`); subjects are usually written in Korean, but English is fine. Open a pull request against `main`, keep it focused, and describe what changed and how you tested it. UI text follows [docs/glossary.md](docs/glossary.md). Never commit secrets, personal data or real server addresses. Report security issues privately — see [SECURITY.md](SECURITY.md).

## 개발 환경

- **Node.js 22** 가 필요해요(서버가 `node:sqlite` 를 써요).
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

자세한 것은 [README](README.md#개발하기), [모바일 개발 안내](mobile/README.md), [서버 배포](server/deploy.md)를 봐 주세요.

## 시험

바꾼 폴더에서 `npm test` 를 돌려요. PR 을 올리면 GitHub Actions 가 바뀐 범위의 시험을 다시 돌려요([CI와 배포](docs/ci.md)).

```sh
cd server && npm test
cd app && npm test
cd mobile && npm test
```

- 동작을 바꾸거나 버그를 고치면 시험을 함께 더해 주세요.
- `test.skip`·`.only` 를 남기지 않아요.

## 커밋

커밋 제목은 종류를 앞에 붙이고 무엇을 바꿨는지 한 줄로 써요. 제목은 보통 한국어로 쓰지만 영어도 괜찮아요.

```
feat: 예약 전송을 입력칸의 시계 단추로 고름
fix: 폰 알림의 보낸이 이름을 40자까지만
docs: 서버 배포 안내에 백업 복구 순서를 더함
```

| 종류 | 쓰는 때 |
| --- | --- |
| `feat` | 사용자가 할 수 있는 일이 새로 생김 |
| `fix` | 잘못된 동작을 고침 |
| `refactor` | 동작은 그대로 두고 코드를 정리 |
| `test` | 시험만 바꿈 |
| `docs` | 문서만 바꿈 |
| `chore` | 빌드·설정·의존성 |

한 커밋에는 한 가지 일만 담아요.

## Pull request

1. 저장소를 포크하고 `main` 에서 브랜치를 만들어요(예: `fix/push-sender-name`).
2. 바꾼 폴더의 `npm test` 가 통과하는지 확인해요.
3. `main` 을 대상으로 PR 을 열고, 무엇을 왜 바꿨는지와 어떻게 확인했는지 적어요. 화면이 바뀌었으면 스크린샷을 붙여요.
4. 리뷰에서 나온 의견을 반영하면 메인테이너가 병합해요.

큰 변경(새 기능, 통신 형식·DB 구조·암호화 방식 변경)은 먼저 이슈로 방향을 맞춰 주세요. 특히 종단간 암호화와 관련된 변경은 [종단간 암호화 설계안](docs/e2ee-design.md)과 맞는지 함께 봐요.

## 화면 문구와 용어

- 화면에 보이는 글은 [화면 용어표](docs/glossary.md)를 따라요. 같은 뜻은 한 낱말로 써요(예: "채널", "다이렉트 메시지", "워크스페이스").
- 말투는 부드러운 해요체예요. 짧은 상태 표시는 명사형으로 써요.
- 제품 이름은 언제나 소문자 **ohabout** 이에요.
- `app/test/screenTerms.test.mjs` 가 쓰지 않는 말을 검사해요.
- 화면을 새로 만들거나 고칠 때는 [디자인 원칙](docs/design/principles.md)부터 읽어요.

## 비밀값과 개인 정보

- 토큰, 키, 비밀번호, 인증서, `.env`·`room.env` 파일을 커밋하지 않아요.
- 시험과 문서에는 실제 사람 이름, 메일 주소, 실제 서버 주소를 넣지 않아요. 예시 주소는 `example.com` 을 써요.
- 실수로 비밀값을 올렸다면 바로 그 값을 폐기하고 메인테이너에게 알려 주세요.

## 보안 문제

보안 취약점은 공개 이슈에 올리지 말고 [SECURITY.md](SECURITY.md)의 안내대로 비공개로 알려 주세요.

## 라이선스

기여한 코드는 이 저장소의 [MIT 라이선스](LICENSE)로 배포돼요.

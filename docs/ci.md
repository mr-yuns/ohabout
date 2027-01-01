# CI

[← README](../README.md)

이 저장소의 CI(`.github/workflows/ci.yml` 과 `mac.yml`)는 시험만 합니다. 운영 배포 경로는 이 저장소에 없습니다. 모든 작업은 GitHub 호스트 러너에서 돌고, 시크릿과 배포 환경(environment)을 쓰지 않으며 최상위 권한은 `contents: read`입니다.

| 계기 | 하는 일 |
|---|---|
| 작업 PR(릴리즈 브랜치 대상, 예: `release/1-0-1`) | `pr-title` 만. 시험은 PR 을 여는 사람이 바꾼 패키지의 `npm test` 로 돌림 |
| 배포 PR(릴리즈 브랜치 → `main`) | 바뀐 파일 범위에 맞춰 서버·모바일·Mac 앱 시험. 모은 작업을 여기서 한 번에 확인([릴리즈 브랜치](../CONTRIBUTING.ko.md#릴리즈-브랜치)) |
| `main` 반영(push) | 같은 범위 시험. 서버 이미지에 들어가는 파일이 바뀌면 ARM64 이미지 빌드와 격리 컨테이너 상태 검사까지 |
| 수동 실행(`workflow_dispatch`) | 선택한 브랜치의 전체 시험과 ARM64 이미지 검사. 입력값은 없음 |

## 작업

| 작업 | 러너 | 하는 일 |
|---|---|---|
| `pr-title`(`pr-title.yml`) | `ubuntu-latest` | PR 제목이 영어 Conventional Commits 인지(squash 병합 때 그대로 커밋 메시지가 됨), `main` 으로 가는 PR 이 릴리즈 브랜치에서 왔고 제목이 `feat: release Oh! About <버전>` 인지, 포크를 포함한 모든 PR 의 브랜치 이름이 `<type>/<짧은-설명>` 이고 커밋 메시지에 한국어가 없는지 확인([기여 안내](../CONTRIBUTING.md#commit-messages-and-pull-request-titles)). Dependabot 은 제목 길이·PR 대상·브랜치 이름·커밋 메시지 검사에서 빠짐 |
| `changes` | `ubuntu-latest` | 바뀐 파일을 보고 돌릴 작업을 정함(수동 실행이면 모두) |
| `hangul` | `ubuntu-latest` | 앱·폰·서버 코드에 번역하지 않은 한글이 남았는지 검사(`node ci/check-hangul.mjs --strict`, 의존성 설치 없음). 늘 돕니다 |
| `server-test` | `ubuntu-latest` | 세 묶음(`server-part`)으로 나눠 동시에 도는 서버 코드·배포 스크립트 시험, 외부 백업 시험. 첫 실행이 실패하면 간헐 실패인지 보려고 한 번 더 돌림 |
| `server-stage` | `ubuntu-24.04-arm` | `main` 또는 수동 실행에서 서버 이미지가 바뀌었을 때 ARM64 이미지 빌드, 새 데이터 볼륨과 외부 연결을 끈 컨테이너에서 상태 검사(`ci/server-stage.sh`), 시험한 이미지와 커밋·이미지 ID·SHA-256 기록을 산출물로 7일 보관 |
| `mobile-test` | `ubuntu-latest` | 여섯 묶음(`mobile-part`)으로 나눠 동시에 도는 모바일 화면 빌드와 단위 시험, Java 21의 Android 암호문 호환 시험, 격리 방 서버와의 연동 시험 |
| `app-test` | `ubuntu-latest` | Mac 이 없어도 되는 앱 시험을 여덟 묶음(`app-part`)으로 나눠 동시에 돌림 |
| `mac-test`(`mac.yml`) | `macos-latest` | Mac 이 있어야 하는 앱 시험을 두 묶음(`mac-part`)으로 나눠 돌리고, 묶은 앱을 깨끗한 Mac 에서 켜 봄 |
| `mobile-ios-native`(`mac.yml`) | `macos-latest` | Apple Swift로 iOS 알림 미리보기의 암호문 호환, 고른 파일과 동영상 줄이기, 언어 파일 문법 시험 |

- `server-test`·`mobile-test`·`app-test`·`mac-test`는 나눠 돌린 묶음의 결과를 모으는 작업이고, `main` 의 필수 검사 이름입니다. 묶음 수를 바꿔도 필수 검사는 그대로입니다.
- `ci.yml` 은 3~5분에 끝나게 유지합니다. 시험 파일은 걸리는 시간(`ci/test-times.json`)이 고르게 나뉘고(`ci/test-files.mjs`), 적히지 않은 새 파일은 짧은 것으로 봅니다. 한 묶음만 느려지면 그 파일의 초를 고칩니다. 묶음은 모두 더해 20개를 넘지 않게 합니다(GitHub 이 한꺼번에 돌려 주는 수).
- GitHub 의 Mac 은 차례를 오래 기다릴 때가 많아, Mac 이 있어야 하는 시험은 `mac.yml` 로 따로 돌립니다.
- 같은 PR 에 새 커밋을 올리면 앞 실행은 저절로 그만둡니다.
- 앱은 Mac 에서 도는 제품이라, 내보내기 전에는 메인테이너가 Mac 에서 `ci/app-test.sh` 로 모든 시험을 한 번 돌립니다.
- `server-test`는 서버, 앱 공유 코드, 서버 시험 스크립트나 워크플로가 바뀔 때, `server-stage`는 서버 이미지 파일이 바뀔 때, `mobile-test`와 `mobile-ios-native`는 모바일·서버·앱 공유 코드가 바뀔 때, `app-test`는 `app/`이나 `ci/app-test.sh`가 바뀔 때 돕니다.
- ARM64 이미지 검사는 서버 이미지가 실제 ARM 환경에서 빌드되고 뜨는지 확인하는 용도입니다. 이미지를 레지스트리에 올리거나 서버에 배포하지 않습니다.

## 포크 PR 승인

포크에서 온 PR의 워크플로는 메인테이너가 승인해야 돕니다. 저장소 설정 Settings → Actions → General 의 "Fork pull request workflows"에서 **Require approval for all external contributors**를 선택합니다. Workflow permissions 는 "Read repository contents"로 두고, `main`은 직접 push 대신 pull request 로만 병합하게 보호 브랜치 규칙을 둡니다.

## 운영 배포

www.ohabout.com 의 운영 배포는 메인테이너가 별도의 비공개 운영 저장소(private operations repository)에서 실행합니다. 그 저장소는 이 CI를 통과한 공개 커밋을 지정해 그 커밋만 배포합니다. 직접 서버를 운영하는 분은 [server/deploy.md](../server/deploy.md)를 따릅니다.

## 이름

설치된 앱 이름은 **OhAbout**이고 공식 사이트와 GitHub의 표시 이름은 **Oh! About**입니다. 서버와 내부 식별자는 소문자 `ohabout`을 씁니다. Mac 앱의 번들 식별자는 `com.ohabout`, 폰 앱은 `com.ohabout.mobile`, 링크 스킴은 `ohabout://` 하나입니다. Mac 로그는 `~/Library/Application Support/ohabout/logs/main.log`에 기록합니다.

## 배포물의 제3자 고지

Mac과 모바일 웹 빌드는 실제 번들에 들어가는 모듈의 라이선스 원문을 `dist/THIRD_PARTY_NOTICES.txt`에 넣습니다. Mac은 잠금 파일의 런타임 의존성도 포함하고, 릴리스 스크립트는 실제 ASAR에 든 각 의존성의 버전을 고지와 대조한 뒤 서명 단계로 넘어갑니다. Electron 및 Chromium의 고지는 Electron 패키지의 별도 리소스에 있습니다. iPhone은 Capacitor가 웹 리소스를 옮길 때 고지 파일을 함께 포함합니다.

- `standardwebhooks@1.1.1`의 npm 파일에 없는 고지는 패키지의 원본 커밋에 있는 라이브러리 MIT 파일을 사용합니다. 버전이 바뀌면 같은 방법으로 원본을 대조합니다. [원본 라이선스](https://github.com/standard-webhooks/standard-webhooks/blob/b4d2c14fc5b4ccff3ff271e3b087dff812254c59/libraries/LICENSE)
- iPhone 네이티브 고지는 `Package.resolved`의 SwiftPM 버전과 대조합니다. [Capacitor](https://github.com/ionic-team/capacitor-swift-pm/blob/b945758eaf3f034cea377e3138a60611cb40a88b/LICENSE.md) · [KeychainSwift](https://github.com/evgenyneu/keychain-swift/blob/265806607b45687a3d646e4c9837c31c90f202e8/LICENSE)
- Mac 배포 구성은 Claude Agent SDK의 코드와 원문 라이선스를 포함하고, Claude CLI는 사용자의 Mac에 설치된 실행 파일을 사용합니다. 앱을 직접 배포할 때는 SDK 동봉 배포 범위와 로그인 연동에 적용되는 약관을 확인합니다. [장치 인증과 제3자 제품 조건](https://code.claude.com/docs/en/legal-and-compliance) · [Claude Agent SDK 약관](https://code.claude.com/docs/en/agent-sdk/overview)

## 앱 버전과 공식 릴리스

앱 버전은 늘 세 자리 `주.부.끝자리`(예: `1.0.3`)로 쓰고, 첫 정식 버전 `1.0.0` 부터 새로 시작했습니다. 코드 주석과 시험에 있는 "1.0.97 까지의 앱"은 번호를 새로 시작하기 전의 판입니다. 번호는 `1.0.0` 보다 크지만 더 옛것입니다.

저장소의 `app/package.json` 의 `version` 은 주·부 번호만 뜻이 있고, 끝자리는 내보낼 때 방 서버가 지금 알리는 버전에서 하나 올려 정합니다(`app/scripts/next-version.mjs`). 서버에 올라간 앱이 아직 없으면 `.0` 부터입니다. 그래서 `1.0.0` 은 서버의 내려받기 폴더에 옛 `version.json` 이 없을 때만 나옵니다. 눈에 띄는 기능 묶음을 내보낼 때만 `app/package.json` 의 주·부 번호를 올립니다(예: `1.1.0`).

공식 빌드(버전 번호 정하기, git 태그 `v<버전>`, GitHub 릴리스, www.ohabout.com 에 올리기)는 메인테이너가 별도의 비공개 운영 저장소에서 만듭니다. GitHub 릴리스 본문은 `app/scripts/release-notes.mjs` 가 아래 릴리스 노트로 만듭니다.

직접 서버를 운영하는 분은 [server/deploy.md](../server/deploy.md)의 "팀원 설치용 앱 올리기"대로 버전을 올리고 `cd app && npm run release` 로 앱을 묶고 `server/deploy.sh app` 으로 자기 방 서버에 올립니다.

### 릴리스 노트

원본은 `app/src/whats-new.md` 하나입니다. Mac·폰 앱의 **새로운 기능** 화면(설정 › 앱 정보의 [새로운 기능], 아직 안 본 노트가 있으면 점), 웹사이트의 [변경 내역](https://www.ohabout.com/ko/changelog), GitHub 릴리스가 같은 글을 씁니다.

노트를 고친 뒤에는 저장소 맨 위에서 아래 명령을 돌려 웹사이트의 글(`server/src/ohabout-site/releases.mjs`)을 다시 만듭니다. 서버 이미지에는 `server/` 만 들어가서 앱의 파일을 바로 읽지 못하기 때문입니다. 두 글이 다르면 `app/test/releaseNotes.test.mjs` 와 `server/test/ohaboutDocumentation.test.js` 가 실패합니다.

```sh
node app/scripts/release-notes.mjs --site
```

쓰는 법(`app/src/lib/whatsNew.js` 의 `releaseProblems` 와 `app/test/whatsNew.test.mjs` 가 검사):

- 최신 버전을 맨 위에 두고, 제목은 `## 버전 · YYYY-MM-DD`(한국 기준 공개일)만 씁니다. 버전은 실제로 내보낼 버전(위 "앱 버전과 공식 릴리스")과 같아야 합니다. `1.0.0` 보다 앞선 판은 쓰지 않습니다.
- 제목 바로 아래에 한두 문장으로 요약합니다.
- 구역은 **주요 변경 · 개선 · 수정**(Highlights · Improvements · Fixes) 차례입니다. 없는 구역은 두지 않습니다. `1.0.0` 만 "주요 변경" 대신 "주요 기능"이라고 씁니다.
- 주요 변경은 `- **이름.** 무엇을 할 수 있는지 한 문장.`, 개선과 수정은 `- 한 문장.` 으로 씁니다. 자잘한 고침은 한 줄로 묶습니다.
- 줄마다 바로 아래에 들여써서 영어 글을 둡니다: `  - en **Name.** One sentence.` 다른 언어 팩의 글도 언어 코드를 앞에 두고 이어 쓸 수 있습니다. 보는 사람의 언어 → 그 팩의 `meta.fallback` → 영어 → 한국어 순서로 찾습니다. 영어 글이 없으면 검사가 실패합니다.
- 줄 끝에 PR 번호를 붙이고, 밖에서 도운 사람은 이름도 적습니다: `(#12, 이름)`.
- 한 앱에만 있는 것은 이름 뒤(개선·수정은 문장 앞)에 `(mac)` 이나 `(phone)` 을 답니다. 앱에서는 그 앱에만 보이고, 웹사이트와 GitHub 에는 앱 이름이 붙습니다.
- 이모지, 자랑, 내부 구현과 작업 경위는 쓰지 않습니다.
- 지난 버전의 구획은 지우지 않습니다. 앱의 창에서 버전이 둘 이상이면 버전을 골라 볼 수 있습니다.
- 노트를 쓰지 않은 버전의 GitHub 릴리스는 커밋 제목으로 만듭니다(`feat` 만 항목으로, 나머지는 "버그 수정 및 기능 개선" 한 줄).

예:

```markdown
## 1.0.1 · 2027-01-05

예약 전송을 다듬고 알림 문제를 고쳤어요.
  - en Scheduled messages are easier to edit, and a notification problem is fixed.

### 주요 변경
- **예약 목록에서 수정하기.** 예약한 메시지를 목록에서 바로 수정할 수 있어요. (#12)
  - en **Edit from the scheduled list.** Change a scheduled message right in the list. (#12)

### 수정
- 연결이 끊긴 뒤 알림이 늦게 오던 문제를 고쳤어요. (#15)
  - en Notifications no longer arrive late after the connection drops. (#15)
```

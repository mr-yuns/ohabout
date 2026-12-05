# CI와 배포

[← README](../README.md)

PR(`main` 대상)과 `main` 반영 시 GitHub 호스트 러너가 변경 범위에 맞춰 시험합니다. `main`의 서버 코드 변경은 시험 러너 안에서 새 컨테이너를 띄워 상태 검사를 한 번 더 거칩니다. 운영 배포는 자동으로 하지 않고, 별도 수동 실행과 `production` 환경 승인으로만 진행합니다.

| 계기 | 작업 | 처리 위치 |
|---|---|---|
| PR(`main` 대상) | 변경 범위의 서버·Mac·모바일 시험 | GitHub 호스트 러너 |
| `main` 반영(push) | 변경 범위의 시험. 서버 변경이면 이미지 빌드와 격리 컨테이너 상태 검사(운영 배포는 하지 않음) | GitHub 호스트 러너 |
| 수동 실행 `test` | 선택한 브랜치의 전체 시험과 격리 컨테이너 상태 검사 | GitHub 호스트 러너 |
| 수동 실행 `production` | 같은 실행의 전체 시험과 시험 배포를 통과한 뒤 운영 환경 승인 및 서버 배포 | GitHub 호스트 러너와 운영 호스트 |
| `production` 및 `publish_mac` | 운영 서버 배포를 통과한 뒤 Mac 앱 서명·업로드 및 릴리스 생성 | 승인된 Mac 러너 |

- 시험 배포는 ARM64 러너에서 `ci/server-stage.sh`로 실행합니다. 새 데이터 볼륨과 외부 연결을 끈 컨테이너에서 상태를 확인한 뒤 시험 자원을 정리합니다. 실행에서 확인한 이미지와 커밋, 이미지 ID, 아카이브 SHA-256을 워크플로 산출물로 저장합니다.
- 작업 브랜치의 수동 시험은 Actions의 CI에서 해당 브랜치와 `destination=test`를 선택합니다. 운영 환경 비밀값과 자체 Mac 러너 없이 호스트 러너에서 실행합니다.
- 운영 승격은 같은 워크플로 실행에서 시험한 아카이브를 읽습니다. 커밋·플랫폼·아카이브 해시를 확인하고, 호스트에 올린 뒤 이미지 ID와 커밋 레이블까지 확인한 이미지로 교체합니다. 산출물 이름은 전체 커밋과 실행 시도 번호를 포함합니다. 실패한 승격을 다시 실행할 때는 전체 워크플로를 다시 실행해 같은 시도의 시험 산출물을 만듭니다.
- 서버 시험의 일반 실행은 첫 시험 실패 시 한 번 더 확인합니다. 운영 승격 실행에서는 첫 시험이 실패하면 중단합니다. 운영 서버 배포 중 이상이 생기면 `server/deploy.sh`가 복귀를 시도합니다.
- 모바일 시험은 모바일 또는 서버 코드가 변경되면 실행합니다. 모바일 화면 빌드와 단위 시험 뒤 격리 방 서버를 사용하는 모바일 연동 시험도 통과해야 합니다.
- 운영 승격은 Actions의 CI에서 브랜치 `main`을 선택하고 `destination=production`으로 실행합니다. Mac 공개 계획이 승인된 실행에서만 `publish_mac`을 켭니다.
- `reset_database`(불리언, 기본 꺼짐)를 켜면 서버 배포에 `ROOM_RESET_FOR_OHABOUT=1`이 전달되어 운영 DB를 한 번 초기화합니다. `server/deploy.sh`가 백업을 만들어 원본과 같은지 확인한 뒤에만 비우고, 이미 초기화한 서버에서는 멈춥니다([server/deploy.md](../server/deploy.md)의 "운영 DB 한 번 초기화"). 평소 배포에서는 켜지 않고, `publish_mac`과 독립적입니다.
- GitHub의 `production` 환경에는 배포 대상 브랜치와 필수 검토자(Required reviewers)를 지정합니다. 운영 SSH 자격 정보(`PROD_DEPLOY_SSH_KEY`, `PROD_DEPLOY_HOST`, `PROD_DEPLOY_USER`, `PROD_DEPLOY_KNOWN_HOSTS`)는 그 환경의 비밀값에 등록합니다. 서버 배포와 Mac 앱 릴리스(`app-release`) 작업이 모두 `production` 환경을 참조하므로 각각 검토자 승인을 거칩니다. 승인 규칙과 실제 서버 연결은 운영 적용 전에 확인합니다.
- 운영 승격은 배포 환경을 참조하기 전에 설정된 필수 검토자를 조회합니다. 환경이나 검토자가 없거나 조회가 실패하면 배포 작업을 시작하지 않습니다. GitHub의 환경 승인 단계가 끝난 뒤 워크플로 실행의 `production` 승인 기록을 확인한 후에만 운영 SSH를 설정합니다.
- 필수 검토자 설정은 [GitHub 환경 보호 규칙](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments#required-reviewers)을 따릅니다.
- PR·`main` 반영·수동 시험은 호스트 러너에서 실행합니다. 승인된 Mac 서명·배포 작업만 자체 Mac 러너를 사용합니다. 자체 Mac 러너는 라벨 `ohabout-mac`이며 승인 뒤의 `app-release`만 씁니다.
- 포크에서 온 PR의 워크플로는 메인테이너가 승인해야 돕니다. 저장소 설정 Settings → Actions → General 의 "Fork pull request workflows"에서 **Require approval for all external contributors**를 선택합니다. 포크에서는 운영 환경 비밀값을 쓸 수 없지만, 자체 러너가 저장소에 등록돼 있으면 승인한 PR 작업이 그 러너에 배정될 수 있으므로 아래 훅으로 한 번 더 막습니다.
- 자체 Mac 러너는 작업 시작 훅(`ACTIONS_RUNNER_HOOK_JOB_STARTED`)으로 `ci/runner-job-guard.sh`를 실행해, 아래 조건이 모두 맞는 작업 말고는 시작 전에 거절합니다(0 이 아닌 값으로 끝나면 작업이 시작되지 않음).
  - 이벤트: `GITHUB_EVENT_NAME == workflow_dispatch`
  - 브랜치: `GITHUB_REF == refs/heads/main`
  - 작업: `GITHUB_JOB == app-release`
  - 워크플로: `GITHUB_WORKFLOW_REF == mr-yuns/ohabout/.github/workflows/ci.yml@refs/heads/main`
- 훅은 러너 폴더의 `.env`에 `ACTIONS_RUNNER_HOOK_JOB_STARTED=<가드 스크립트 경로>`로 지정합니다. `ci/install-mac-runner.sh`가 가드를 `~/.config/ohabout/runner-job-guard.sh`로 복사하고 `.env`에 적어 줍니다(저장소 체크아웃은 작업이 바꿀 수 있어 그 안의 파일을 직접 가리키지 않음). 이미 설치한 러너는 같은 줄을 `.env`에 직접 적고 `./svc.sh stop && ./svc.sh start`로 다시 시작합니다.
- `production` 환경은 배포 브랜치를 `main`만으로 제한하고 필수 검토자를 지정합니다. `PROD_*` 비밀값은 저장소 비밀값이 아니라 그 환경의 비밀값에만 둡니다.

## 이름

앱, 스토어, 공식 사이트, 서버와 내부 식별자의 표기는 모두 **ohabout**입니다. Mac 앱의 번들 식별자는 `com.ohabout`, 폰 앱은 `com.ohabout.mobile`, 링크 스킴은 `ohabout://` 하나입니다. Mac 로그는 `~/Library/Application Support/ohabout/logs/main.log`에 기록합니다.

## 배포물의 제3자 고지

Mac과 모바일 웹 빌드는 실제 번들에 들어가는 모듈의 라이선스 원문을 `dist/THIRD_PARTY_NOTICES.txt`에 넣습니다. Mac은 잠금 파일의 런타임 의존성도 포함하고, 릴리스 스크립트는 실제 ASAR에 든 각 의존성의 버전을 고지와 대조한 뒤 서명 단계로 넘어갑니다. Electron 및 Chromium의 고지는 Electron 패키지의 별도 리소스에 있습니다. iPhone은 Capacitor가 웹 리소스를 옮길 때 고지 파일을 함께 포함합니다.

- `standardwebhooks@1.1.1`의 npm 파일에 없는 고지는 패키지의 원본 커밋에 있는 라이브러리 MIT 파일을 사용합니다. 버전이 바뀌면 같은 방법으로 원본을 대조합니다. [원본 라이선스](https://github.com/standard-webhooks/standard-webhooks/blob/b4d2c14fc5b4ccff3ff271e3b087dff812254c59/libraries/LICENSE)
- iPhone 네이티브 고지는 `Package.resolved`의 SwiftPM 버전과 대조합니다. [Capacitor](https://github.com/ionic-team/capacitor-swift-pm/blob/b945758eaf3f034cea377e3138a60611cb40a88b/LICENSE.md) · [KeychainSwift](https://github.com/evgenyneu/keychain-swift/blob/265806607b45687a3d646e4c9837c31c90f202e8/LICENSE)
- Mac 배포 구성은 Claude Agent SDK의 코드와 원문 라이선스를 포함하고, Claude CLI는 사용자의 Mac에 설치된 실행 파일을 사용합니다. 앱을 직접 배포할 때는 SDK 동봉 배포 범위와 로그인 연동에 적용되는 약관을 확인합니다. [장치 인증과 제3자 제품 조건](https://code.claude.com/docs/en/legal-and-compliance) · [Claude Agent SDK 약관](https://code.claude.com/docs/en/agent-sdk/overview)

## 앱 버전

`주.부.끝자리`(예: `1.0.3`)로 씁니다. 사람은 주·부 번호만 정하고, 끝자리는 배포마다 자동으로 하나씩 올립니다(`app/scripts/next-version.mjs`). 주·부 번호는 `app/package.json` 의 `version` 에서, 끝자리는 방 서버가 지금 알리는 앱 버전에서 정합니다(아래 표). 서버가 같은 주·부 번호의 `1.0.x` 를 알리고 있으면 그 `x + 1` 이고, 올라간 앱이 아직 없는 서버의 첫 배포만 `1.0.0` 입니다.

| 하고 싶은 것 | 할 일 | 다음 배포 버전 |
|---|---|---|
| 새 서버의 첫 앱 배포(서버가 정상인데 올라간 앱이 아직 없음) | `app/package.json` 의 주·부 번호 그대로 | `1.0.0` |
| 고친 것·작은 기능 내보내기 | `main`에 반영하고 운영 공개 승인 | 방 서버가 알리는 버전의 끝자리 + 1(`1.0.3` → `1.0.4`) |
| 눈에 띄는 기능 묶음 내보내기 | `app/package.json` 의 `version` 을 `1.1.0` 으로 | `1.1.0`(그 뒤로 `1.1.1`, `1.1.2` …) |
| 크게 바뀐 판 | `app/package.json` 의 `version` 을 `2.0.0` 으로 | `2.0.0` |

- 끝자리는 워크플로 실행 번호가 아니라 방 서버가 지금 알리는 버전에서 셉니다. 서버만 바뀐 실행이 번호를 차지하지 않아 번호가 건너뛰지 않습니다.
- 방 서버 버전을 **읽지 못하면**(접속 실패 등) 번호를 짐작하지 않고 배포를 멈춥니다(같은 번호를 두 번 내지 않게). 서버가 정상으로 답하는데 `appVersion` 만 없을 때는 "아직 앱이 없음"으로 보고 `주.부.0` 부터 냅니다. `app/package.json` 의 주·부 번호를 서버보다 낮게 두면 멈춥니다(낮은 버전은 팀원 앱이 받지 않음).
- 올린 끝자리는 저장소에 되적지 않습니다. 저장소의 `app/package.json` 은 주·부 번호만 뜻이 있습니다.
- 사용자에게 알릴 새 기능이 있는 배포는 아래 "릴리스 노트" 규칙대로 `app/src/whats-new.md` 맨 위에 구획을 더합니다(정식 1.1.0 부터).

### 태그와 릴리스

- 내보낼 때마다 그 커밋에 git 태그 `v<버전>`(예: `v1.0.0`)과 GitHub 릴리스(저장소의 **Releases**)가 생깁니다. 어떤 커밋이 어느 버전으로 나갔는지는 태그로 찾습니다.
- GitHub 릴리스 본문은 그 버전의 릴리스 노트(`app/src/whats-new.md`)가 있으면 앱의 릴리스 노트 창과 같은 내용을 씁니다. 노트가 없는 배포(정식 1.1.0 전 개발 빌드 등)는 직전 태그 이후 커밋 제목으로 만들되 같은 규칙을 따릅니다: `feat` 커밋만 "새 기능" 항목, 그 밖의 커밋은 "버그 수정 및 기능 개선" 한 줄(`app/scripts/release-notes.mjs`).
- 태그·릴리스는 앱을 방 서버에 올린 뒤에 워크플로의 `GITHUB_TOKEN`(`contents: write`)으로 만듭니다. 만들지 못하면 작업이 실패로 남고(앱은 이미 올라감) 로그에 손으로 만드는 곳을 알립니다.
- 지난 앱으로 되돌리려면 그 태그로 되돌린 커밋을 `main`에 올리고 운영 공개를 진행합니다. 버전은 뒤로 가지 않고 끝자리가 하나 올라 나갑니다(팀원 앱은 낮은 버전을 받지 않음).

### 릴리스 노트

앱의 **릴리스 노트** 창(설정 › 앱 정보의 [릴리스 노트], 새 노트가 있으면 계정 단추와 설정 메뉴에 점)은 `app/src/whats-new.md` 를 읽습니다. 형식 검사는 `app/src/lib/whatsNew.js` 의 `releaseProblems` 와 `app/test/whatsNew.test.mjs` 가 하고, 규칙에 어긋나면 `app-test` 가 실패합니다.

- **정식 1.1.0 출시부터 씁니다.** `app/package.json` 의 `version` 을 `1.1.0` 으로 올린 배포가 `1.1.0` 이 됩니다(위 "앱 버전"의 규칙). 그 배포의 노트를 `## 1.1.0 · 날짜` 구획으로 함께 넣습니다. 그 전에는 파일에 머리 주석만 두고, 노트가 하나도 없으면 앱은 릴리스 노트 창·[릴리스 노트] 단추·새 소식 점을 모두 숨깁니다. 개발 빌드의 변경은 노트에 쓰지 않습니다(지난 기록은 git 에 있음).
- 최신 버전을 맨 위에 두고, 제목은 `## 버전 · YYYY-MM-DD`(한국 기준 배포일)만 씁니다. 버전은 실제로 내보낼 버전(위 "앱 버전"의 규칙으로 정해지는 번호)과 같아야 합니다.
- **새 기능만 항목으로 씁니다:** `- **기능 이름**: 사용자가 무엇을 할 수 있는지 한두 문장.` 기능 이름은 화면에 보이는 이름을 쓰고, 설명은 사용자가 할 수 있게 된 일을 친절하고 짧게 씁니다. 내부 구현·작업 경위는 쓰지 않습니다.
- **기능 개선·버그 수정은 낱낱이 쓰지 않습니다.** 있으면 맨 끝에 `버그 수정 및 기능 개선` 한 줄만 씁니다. 고친 것만 있는 배포는 이 한 줄만 있는 구획이어도 되고, 알릴 것이 없으면 구획을 더하지 않아도 됩니다.
- 이 두 가지 말고 다른 줄(설명 문단·하위 목록·소제목)은 쓰지 않습니다.
- 지난 버전의 구획은 지우지 않습니다. 창에서 버전이 둘 이상이면 버전을 골라 볼 수 있습니다.

예:

```markdown
## 1.1.0 · 2026-12-01

- **예약 전송**: 입력칸의 시계 단추로 메시지를 정한 시각에 보낼 수 있어요.
- **스레드 모아 보기**: 사이드바의 [스레드]에서 내가 참여한 스레드를 한곳에서 볼 수 있어요.

버그 수정 및 기능 개선
```

## 러너와 실행 위치

| 작업 | 도는 곳 | 하는 일 |
|---|---|---|
| `server-test`, `server-stage`, `server-deploy`, `changes`, `mobile-test` | GitHub 호스트 러너(`ubuntu-latest`) | 이미지 시험·격리 배포, 승인 후 SSH 운영 배포, 모바일 시험과 Java 21의 Android 암호문 호환 시험 |
| `mobile-ios-native` | GitHub 호스트 러너(`macos-latest`) | Apple Swift와 CryptoKit으로 iOS 알림 미리보기의 암호문 호환 시험 |
| `app-test` | GitHub 호스트 러너(`macos-latest`) | Mac 앱 시험과 화면 빌드 |
| `app-release` | 승인된 자체 Mac 러너(`self-hosted, macOS, ohabout-mac`) | 묶기·서명·업로드, 태그와 릴리스 |

앱은 macOS 에서만 묶을 수 있고, 배포 서명 키(`ROOM_RELEASE_KEY` 또는 기본 경로 `~/.config/ohabout/release-key.pem`)가 그 Mac 에만 있어 Mac 러너가 필요합니다. Mac이 꺼져 있으면 승인된 macOS 서명 작업만 켜질 때까지 기다립니다.

### 처음 한 번 설정

1. **서버 준비.** 배포할 서버에서 [server/deploy.md 의 "처음 서버 준비하기"](../server/deploy.md)를 합니다(폴더 소유자, Docker 권한, `room.env`, 앞단 프록시).
2. **배포용 SSH 키 만들기.** 이 키는 배포 전용으로 새로 만들고 서버 배포 계정의 `~/.ssh/authorized_keys`에 공개 키를 넣습니다. 아래 `PROD_DEPLOY_HOST`는 실제 SSH 접속 호스트 이름 또는 IP 주소입니다.

   ```bash
   ssh-keygen -t ed25519 -N '' -C ohabout-deploy -f ./ohabout-deploy
   ssh-copy-id -i ./ohabout-deploy.pub "deploy@$PROD_DEPLOY_HOST"   # 또는 서버에서 authorized_keys 에 직접 추가
   ssh-keyscan -t ed25519 "$PROD_DEPLOY_HOST"          # PROD_DEPLOY_KNOWN_HOSTS에 넣을 값(지문을 서버에서 한 번 대조)
   ```

3. **운영 환경 설정**. GitHub 저장소의 Settings에서 `production` 환경을 만들고 `main` 및 승인자를 지정한 뒤 아래 환경 비밀값을 등록합니다.

   | 이름 | 값 |
   |---|---|
   | `PROD_DEPLOY_SSH_KEY` | 배포 전용 개인 키 전체(`ohabout-deploy` 파일 내용) |
   | `PROD_DEPLOY_HOST` | 실제 SSH 접속 호스트 이름 또는 IP 주소 |
   | `PROD_DEPLOY_USER` | 서버의 배포 계정 이름 |
   | `PROD_DEPLOY_KNOWN_HOSTS` | `ssh-keyscan`으로 얻은 실제 배포 서버의 호스트 키. 서버에서 지문을 대조합니다. |

   등록한 뒤 로컬의 `ohabout-deploy` 개인 키 파일은 지웁니다.
4. **Mac 러너 등록.** GitHub 저장소 **Settings → Actions → Runners → New self-hosted runner**(macOS, ARM64)에서 등록 토큰을 복사한 뒤, 앱을 묶는 Mac 에서:

   ```bash
   pbpaste | ci/install-mac-runner.sh
   ```

   설치 스크립트는 `ci/runner-job-guard.sh`를 `~/.config/ohabout/runner-job-guard.sh`로 복사하고 러너 폴더의 `.env`에 `ACTIONS_RUNNER_HOOK_JOB_STARTED=<그 경로>`를 적습니다(main 의 수동 `app-release` 외 작업을 거절. 위 "러너와 실행 위치").
   러너는 launchd 서비스로 설치돼 로그인하지 않아도 돕니다. 그 Mac 에는 Node 22, 배포 서명 키, 방 서버에 붙는 ssh 전용 설정이 있어야 합니다.
   러너는 백그라운드 서비스라서 데스크톱처럼 macOS 가 보호하는 폴더를 열지 못합니다. `~/.ssh` 가 그런 폴더를 가리키면 ssh 가 설정 파일을 열다 멈추므로,
   릴리스는 `~/.ssh/config` 대신 `~/.config/ohabout/ssh/config`(키와 `known_hosts` 도 같은 폴더)만 읽습니다(`ci/ssh-deploy.sh`). 그 설정의 호스트 별칭은 워크플로가 넘기는 `ROOM_HOST`(`ohabout-production`)와 같아야 합니다.
   ```
   mkdir -p ~/.config/ohabout/ssh && chmod 700 ~/.config/ohabout/ssh
   # 키 파일을 그 폴더에 두고(600), known_hosts 는 ssh-keyscan -t ed25519 <서버 IP> 로 만들고, config 에 HostName·User·IdentityFile·UserKnownHostsFile 을 적습니다.
   ```
5. **저장소 설정(권장).** **Settings → Actions → General → Workflow permissions** 는 "Read repository contents" 로 두세요(릴리스를 만드는 작업만 워크플로에서 쓰기 권한을 따로 받음). `main` 은 직접 push 대신 pull request 로만 병합하게 보호 브랜치 규칙을 둡니다. **Settings → Actions → General → Fork pull request workflows** 는 "Require approval for all external contributors"(또는 첫 기여자만이 아니라 모두)로 두어, 포크에서 온 PR의 워크플로가 메인테이너 승인 뒤에만 돌게 합니다.

## 권한

- 서버 배포 작업에는 `main`의 수동 운영 승격과 `production` 환경 제한을 적용합니다. PR·`main` 반영·수동 시험은 승인된 자체 Mac 러너와 배포 환경 비밀값을 사용하지 않습니다.
- 운영 승격 승인자는 서버를 바꿀 수 있고, Mac 공개까지 선택한 실행에서는 그 Mac의 서명 키로 앱을 배포할 수 있습니다. 배포 워크플로와 승인자 권한은 함께 관리합니다.
- 더 안전하게 하려면 `main` 을 "병합만 허용, 직접 push 금지"로 두고 승인을 한 명 이상 받게 합니다(보호 브랜치 규칙).
- 개인 Mac 대신 빌드 전용 Mac 에 러너와 서명 키를 두면 개인 계정이 노출되지 않습니다.

## 손으로 내보내기 (러너 없이)

```bash
ROOM_HOST=deploy@chat.example.com ROOM_URL=https://chat.example.com server/deploy.sh   # 서버
ci/app-release.sh release                  # 앱(이 Mac 에서: 버전 올림 → 묶기·서명 → 올리기. 태그·릴리스는 토큰이 없어 건너뜀)
```

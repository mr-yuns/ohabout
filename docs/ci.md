# CI

[← README](../README.md)

이 저장소의 CI(`.github/workflows/ci.yml`)는 시험만 합니다. 운영 배포 경로는 이 저장소에 없습니다. 모든 작업은 GitHub 호스트 러너에서 돌고, 시크릿과 배포 환경(environment)을 쓰지 않으며 최상위 권한은 `contents: read`입니다.

| 계기 | 하는 일 |
|---|---|
| PR(`main` 대상) | 바뀐 파일 범위에 맞춰 서버·모바일·Mac 앱 시험 |
| `main` 반영(push) | 같은 범위 시험. 서버 이미지에 들어가는 파일이 바뀌면 ARM64 이미지 빌드와 격리 컨테이너 상태 검사까지 |
| 수동 실행(`workflow_dispatch`) | 선택한 브랜치의 전체 시험과 ARM64 이미지 검사. 입력값은 없음 |

## 작업

| 작업 | 러너 | 하는 일 |
|---|---|---|
| `changes` | `ubuntu-latest` | 바뀐 파일을 보고 돌릴 작업을 정함(수동 실행이면 모두) |
| `server-test` | `ubuntu-latest` | 서버 코드·배포 스크립트 시험, 외부 백업 시험. 첫 실행이 실패하면 간헐 실패인지 보려고 한 번 더 돌림 |
| `server-stage` | `ubuntu-24.04-arm` | `main` 또는 수동 실행에서 서버 이미지가 바뀌었을 때 ARM64 이미지 빌드, 새 데이터 볼륨과 외부 연결을 끈 컨테이너에서 상태 검사(`ci/server-stage.sh`), 시험한 이미지와 커밋·이미지 ID·SHA-256 기록을 산출물로 7일 보관 |
| `mobile-test` | `ubuntu-latest` | 모바일 화면 빌드와 단위 시험, Java 21의 Android 암호문 호환 시험, 격리 방 서버와의 연동 시험 |
| `mobile-ios-native` | `macos-latest` | Apple Swift와 CryptoKit으로 iOS 알림 미리보기의 암호문 호환 시험 |
| `app-test` | `macos-latest` | Mac 앱 시험과 화면 빌드(`ci/app-release.sh test`) |

- `server-test`는 서버, 앱 공유 코드, 서버 시험 스크립트나 워크플로가 바뀔 때, `server-stage`는 서버 이미지 파일이 바뀔 때, `mobile-test`와 `mobile-ios-native`는 모바일·서버·앱 공유 코드가 바뀔 때, `app-test`는 `app/`이 바뀔 때 돕니다.
- ARM64 이미지 검사는 서버 이미지가 실제 ARM 환경에서 빌드되고 뜨는지 확인하는 용도입니다. 이미지를 레지스트리에 올리거나 서버에 배포하지 않습니다.

## 포크 PR 승인

포크에서 온 PR의 워크플로는 메인테이너가 승인해야 돕니다. 저장소 설정 Settings → Actions → General 의 "Fork pull request workflows"에서 **Require approval for all external contributors**를 선택합니다. Workflow permissions 는 "Read repository contents"로 두고, `main`은 직접 push 대신 pull request 로만 병합하게 보호 브랜치 규칙을 둡니다.

## 운영 배포

www.ohabout.com 의 운영 배포는 메인테이너가 별도의 비공개 운영 저장소(private operations repository)에서 실행합니다. 그 저장소는 이 CI를 통과한 공개 커밋을 지정해 그 커밋만 배포합니다. 직접 서버를 운영하는 분은 [server/deploy.md](../server/deploy.md)를 따릅니다.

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
| 고친 것·작은 기능 내보내기 | `main`에 반영하고 메인테이너가 앱 릴리스 | 방 서버가 알리는 버전의 끝자리 + 1(`1.0.3` → `1.0.4`) |
| 눈에 띄는 기능 묶음 내보내기 | `app/package.json` 의 `version` 을 `1.1.0` 으로 | `1.1.0`(그 뒤로 `1.1.1`, `1.1.2` …) |
| 크게 바뀐 판 | `app/package.json` 의 `version` 을 `2.0.0` 으로 | `2.0.0` |

- 끝자리는 실행 번호가 아니라 방 서버가 지금 알리는 버전에서 셉니다. 서버만 바뀐 실행이 번호를 차지하지 않아 번호가 건너뛰지 않습니다.
- 방 서버 버전을 **읽지 못하면**(접속 실패 등) 번호를 짐작하지 않고 배포를 멈춥니다(같은 번호를 두 번 내지 않게). 서버가 정상으로 답하는데 `appVersion` 만 없을 때는 "아직 앱이 없음"으로 보고 `주.부.0` 부터 냅니다. `app/package.json` 의 주·부 번호를 서버보다 낮게 두면 멈춥니다(낮은 버전은 팀원 앱이 받지 않음).
- 올린 끝자리는 저장소에 되적지 않습니다. 저장소의 `app/package.json` 은 주·부 번호만 뜻이 있습니다.
- 사용자에게 알릴 새 기능이 있는 배포는 아래 "릴리스 노트" 규칙대로 `app/src/whats-new.md` 맨 위에 구획을 더합니다(정식 1.1.0 부터).

### 태그와 릴리스

- 내보낼 때마다 그 커밋에 git 태그 `v<버전>`(예: `v1.0.0`)과 GitHub 릴리스(저장소의 **Releases**)가 생깁니다. 어떤 커밋이 어느 버전으로 나갔는지는 태그로 찾습니다.
- GitHub 릴리스 본문은 그 버전의 릴리스 노트(`app/src/whats-new.md`)가 있으면 앱의 릴리스 노트 창과 같은 내용을 씁니다. 노트가 없는 배포(정식 1.1.0 전 개발 빌드 등)는 직전 태그 이후 커밋 제목으로 만들되 같은 규칙을 따릅니다: `feat` 커밋만 "새 기능" 항목, 그 밖의 커밋은 "버그 수정 및 기능 개선" 한 줄(`app/scripts/release-notes.mjs`).
- 태그·릴리스는 메인테이너의 앱 릴리스(`ci/app-release.sh release`)가 앱을 방 서버에 올린 뒤 `GITHUB_TOKEN`으로 만듭니다. 만들지 못하면 작업이 실패로 남고(앱은 이미 올라감) 로그에 손으로 만드는 곳을 알립니다.
- 지난 앱으로 되돌리려면 그 태그로 되돌린 커밋을 `main`에 올리고 메인테이너가 다시 릴리스합니다. 버전은 뒤로 가지 않고 끝자리가 하나 올라 나갑니다(팀원 앱은 낮은 버전을 받지 않음).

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

## 직접 내보내기

```bash
ROOM_HOST=deploy@chat.example.com ROOM_URL=https://chat.example.com server/deploy.sh   # 서버(자기 서버 설정: server/deploy.md)
ci/app-release.sh release                  # 앱: 서명 키를 가진 메인테이너의 Mac 에서만(버전 올림 → 묶기·서명 → 올리기. 태그·릴리스는 토큰이 없어 건너뜀)
```

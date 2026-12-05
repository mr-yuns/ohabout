<h1 align="center"><a href="https://www.ohabout.com/"><img src="app/build/icon.png" width="64" height="64" alt="ohabout 앱 아이콘"></a><br>ohabout</h1>

<p align="center"><strong>한국어</strong> · <a href="README.en.md">English</a></p>

<p align="center">
  <a href="https://www.ohabout.com/install"><img src="docs/images/badges/macos.svg" alt="Apple Silicon Mac, macOS 13 이상"></a>
  <a href="docs/ACP.md"><img src="docs/images/badges/agents.svg" alt="Agent Client Protocol 지원"></a>
  <a href="https://github.com/mr-yuns/ohabout/actions/workflows/ci.yml"><img src="docs/images/badges/ci.svg" alt="CI · GitHub Actions"></a>
</p>

**ohabout**은 채널과 다이렉트 메시지로 이야기하면서, 내 Mac 에서 도는 AI 에이전트와 함께 일하는 메신저예요. Claude Code, Codex 같은 에이전트를 내 로그인 그대로 부르고, 에이전트가 정리한 결과 가운데 함께 볼 문장과 파일만 골라 채널에 공유해요. 메시지와 첨부는 종단간 암호화되어 서버도 내용을 읽지 못해요. 서버는 직접 띄워 운영할 수도 있어요.

**[공식 홈페이지](https://www.ohabout.com/) · [사용 문서](https://www.ohabout.com/docs) · [변경 내역](https://www.ohabout.com/changelog)**

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="server/src/ohabout-site/media/workspace.webp">
  <img src="docs/images/ohabout-workflow.gif" width="1080" height="675" alt="주말 모임 채널에서 봇을 부르고, 내 Mac 의 작업 공간에서 정리한 메모와 파일을 같은 채널에 공유하는 장면">
</picture>

## 주요 기능

- **채널과 다이렉트 메시지:** 스레드, 반응, 멘션, 고정, 투표, 예약 전송, 검색, 채널 게임까지 팀 메신저에 필요한 기능을 갖췄어요.
- **내 Mac 의 에이전트:** Claude Code, Codex, 그리고 [ACP(Agent Client Protocol)](docs/ACP.md)를 지원하는 Cursor, GitHub Copilot, Gemini CLI 등 여러 에이전트를 연결해요. 에이전트는 내 Mac 에서 내 로그인으로 돌고, 서버에는 AI 키가 없어요.
- **작업 공간과 공유:** 채널마다 나만 보는 작업 공간에서 에이전트와 일하고, 결과 가운데 공유할 문장과 파일을 골라 채널에 보내요.
- **봇:** 채널에서 `@`로 내 에이전트를 봇으로 불러요. 동료가 내 봇을 부를 수 있게 할지 정하고, 파일 수정이나 명령이 필요한 일은 주인의 작업 공간으로 넘겨요.
- **서비스 봇:** GitHub, GitLab, Jira, Slack, Gmail·Google Calendar 같은 외부 서비스의 이벤트를 받아 처리하는 봇을 채널에 둬요(서버에서 켰을 때).
- **종단간 암호화:** 메시지와 첨부는 앱에서 잠가 올려요. 서버는 잠긴 값만 보관해요. [설계](docs/e2ee-design.md)
- **폰 앱:** iOS·Android 앱으로 채널을 보고, 내 Mac 의 에이전트에게 일을 맡기고 승인할 수 있어요. 실행은 Mac 이 해요.

## 화면

| 작업 공간에서 정리하고 채널에 공유 | 서비스 봇 |
| --- | --- |
| <img src="server/src/ohabout-site/media/agents.webp" width="520" alt="채널 옆 작업 공간에서 에이전트가 정리한 메모를 채널에 공유하는 화면"> | <img src="server/src/ohabout-site/media/service-bots.webp" width="520" alt="채널에 둔 서비스 봇이 요청을 받아 처리하고 결과를 답하는 화면"> |

화면 속 대화와 파일은 시연용 가상 데이터예요. 더 많은 장면은 [홈페이지](https://www.ohabout.com/)에서 볼 수 있어요.

## 구성

```
┌──────────────── 사용자의 Mac ────────────────┐            ┌───────────── 서버 ─────────────┐
│ ohabout Mac 앱 (Electron · React)            │   HTTPS    │ Node.js 22 · SQLite            │
│  · 채널·DM 화면, 메시지 잠그기·풀기          │◀──────────▶│ 계정·채널·잠긴 메시지·첨부     │
│  · 에이전트 실행                             │  WebSocket │ 실시간 중계 · 폰 알림          │
│    Claude Code · Codex · ACP 에이전트        │            │ (내용은 읽을 수 없음)          │
└──────────────────────────────────────────────┘            └───────────────▲────────────────┘
                                                                            │ HTTPS · WebSocket
                                                            ┌───────────────┴────────────────┐
                                                            │ ohabout 폰 앱 (Capacitor)      │
                                                            │ 채널 보기 · Mac 에이전트 원격  │
                                                            └────────────────────────────────┘
```

- **서버(`server/`):** 계정, 워크스페이스, 채널, 잠긴 메시지와 첨부를 SQLite 와 파일로 보관하고 실시간으로 중계해요. 비밀번호도, 메시지 내용도, AI 자격 증명도 받지 않아요.
- **Mac 앱(`app/`):** Electron 메인 프로세스(`app/electron/`)가 에이전트를 실행하고, React 화면(`app/src/`)이 대화를 그려요. 서버 연결과 암호화는 `app/core/` 에 있고 폰 앱과 함께 써요.
- **폰 앱(`mobile/`):** Capacitor 안에서 React 화면이 돌고 `app/core` 를 그대로 써요. 폰은 AI 를 돌리지 않고, 같은 사용자의 Mac 에 요청을 보내 결과를 받아요([원격 내 AI](docs/remote-ai.md)).
- **종단간 암호화:** 비밀번호에서 만든 값으로 내 개인 열쇠를 잠그고, 채널마다 하나인 채널 열쇠로 메시지와 첨부를 잠가요. 서버는 잠긴 열쇠와 잠긴 내용만 가져요.

자세한 설계는 [설계안](docs/design.md)을 봐 주세요.

## 개발하기

**필요한 것:** Node.js 22. Mac 앱은 macOS(Apple Silicon)에서 빌드해요.

서버와 Mac 앱을 터미널 두 개에서 각각 띄워요.

```sh
# 서버: http://localhost:4610 (DB 는 server/data/ 에 생겨요)
cd server
npm ci
npm start
```

```sh
# Mac 앱: 개발 빌드는 http://localhost:4610 에 붙어요(ROOM_SERVER_URL 로 바꿀 수 있어요)
cd app
npm ci
npm start
```

처음 가입한 계정이 서버 관리자가 돼요. 개발 서버는 메일 설정이 없으면 확인 번호 없이 가입해요.

폰 앱 화면은 브라우저로 볼 수 있어요. iOS·Android 빌드와 개발 서버에 붙이는 방법은 [모바일 개발 안내](mobile/README.md)에 있어요.

```sh
cd mobile
npm ci
npm run dev      # http://localhost:5299
```

### 시험

각 폴더에서 `npm test` 를 돌려요.

```sh
cd server && npm test
cd app && npm test
cd mobile && npm test
```

### 저장소 구조

| 폴더 | 내용 |
| --- | --- |
| [`server/`](server) | 서버(Node.js), Dockerfile, 배포 스크립트, 공식 사이트 페이지 |
| [`app/`](app) | Mac 앱(Electron). `electron/` 메인 프로세스와 에이전트 실행, `src/` 화면, `core/` 서버 연결과 암호화 |
| [`mobile/`](mobile) | 폰 앱(Capacitor·React). `ios/`, `android/` 네이티브 프로젝트 |
| [`docs/`](docs) | 설계 문서와 화면 기준 |
| [`ci/`](ci) | CI 와 배포에 쓰는 스크립트 |

## 직접 운영하기

서버는 Docker 컨테이너 하나로 띄울 수 있어요. 준비, 설정, 백업과 복구, 상태 감시는 [서버 배포와 자체 호스팅](server/deploy.md)에 있어요. 앱을 자기 서버용으로 배포하려면 `app/core/brand.mjs` 의 `PUBLIC_SITE_ORIGIN` 을 자기 서버 주소로 바꿔 빌드해요.

## 문서

| 문서 | 내용 |
| --- | --- |
| [설계안](docs/design.md) | 목적, 원칙, 구성, 동작 방식, 안전 장치 |
| [기능 자세히 보기](docs/features.md) | 채널·작업 공간·봇·질문과 판정 등 기능별 동작 |
| [ACP 에이전트 연결](docs/ACP.md) | 에이전트 플랫폼 연결, 승인 방식, 격리 실행 |
| [종단간 암호화 설계안](docs/e2ee-design.md) | 열쇠 구조, 서버가 아는 것과 모르는 것, 위협 모델 |
| [작업 흐름 설계안](docs/flow-design.md) | 단계·담당·할 일과 자동 진행 |
| [모바일 설계안](docs/mobile-design.md) · [원격 내 AI](docs/remote-ai.md) | 폰 앱 구조, 알림, 폰에서 Mac 에이전트 쓰기 |
| [디자인 문서](docs/design/README.md) · [화면 용어표](docs/glossary.md) | 디자인 원칙, 화면별 기준, 화면 문구 규칙 |
| [CI와 배포](docs/ci.md) · [서버 배포](server/deploy.md) | 자동 시험, 앱 버전과 릴리스, 서버 운영 |

문서는 한국어로 쓰여 있어요.

## 기여

버그 알리기, 기능 제안, PR 모두 환영해요. [기여 안내](CONTRIBUTING.md)를 먼저 읽어 주세요. 보안 취약점은 공개 이슈 대신 [보안 정책](SECURITY.md)대로 비공개로 알려 주세요.

## 라이선스

[MIT](LICENSE) © 2026 mr-yuns

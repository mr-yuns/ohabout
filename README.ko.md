<h1 align="center"><a href="https://www.ohabout.com/ko"><img src="app/build/icon.png" width="64" height="64" alt="Oh! About 앱 아이콘"></a><br>Oh! About</h1>

<p align="center"><a href="README.md">English</a> · <strong>한국어</strong></p>

<p align="center"><strong>각자 쓰던 AI로 함께 일해요.</strong></p>

<p align="center">
  <a href="https://github.com/mr-yuns/ohabout/actions/workflows/ci.yml"><img src="https://github.com/mr-yuns/ohabout/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI 상태"></a>
  <a href="https://github.com/mr-yuns/ohabout/releases"><img src="https://img.shields.io/github/v/release/mr-yuns/ohabout?label=%EB%A6%B4%EB%A6%AC%EC%8A%A4" alt="최신 릴리스"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/mr-yuns/ohabout?label=%EB%9D%BC%EC%9D%B4%EC%84%A0%EC%8A%A4" alt="MIT 라이선스"></a>
  <a href="https://www.ohabout.com/ko/install"><img src="docs/images/badges/macos.svg" alt="Apple Silicon Mac, macOS 13 이상"></a>
  <a href="docs/ACP.md"><img src="docs/images/badges/agents.svg" alt="Agent Client Protocol 지원"></a>
</p>

<p align="center">
  <a href="https://www.ohabout.com/ko/install"><strong>Mac용 다운로드</strong></a> ·
  <a href="https://www.ohabout.com/ko">홈페이지</a> ·
  <a href="https://www.ohabout.com/ko/docs">사용 안내</a> ·
  <a href="https://github.com/mr-yuns/ohabout/releases">릴리스</a>
</p>

Oh! About은 AI와 함께 일하는 팀을 위한 오픈소스 앱이에요. 내 Mac에서 Claude Code나 Codex 같은 에이전트로 요청을 살펴보세요. 동료에게 결정을 묻고 나만 보는 작업 공간에서 이어서 일한 뒤, 검토한 답과 파일을 원래 채널에 공유할 수 있어요.

<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="docs/images/ohabout-preview-dark-still.webp">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/ohabout-preview-still.webp">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/ohabout-preview-dark.webp">
  <img src="docs/images/ohabout-preview.webp" width="1176" height="744" alt="출시 채널에 동료의 요청이 보이고, 나만 보는 작업 공간에 Codex가 작성한 공지 초안이 열린 화면">
</picture>

Orbit 출시 채널은 시연용 사례예요.

## 할 수 있는 일

- **채널에서 일을 시작해요.** 준비가 되면 나만 보는 작업 공간을 열어요. 처음 열 때 내 에이전트 세션이 시작되고, 다시 열면 하던 일부터 이어져요. 동료도 각자의 작업 공간을 열 수 있어요.
- **동료에게 결정을 물어요.** 채널에서 질문을 보내고, 답을 받아 내 작업 공간에서 일을 이어가요. 팀에 보낼 답과 파일을 직접 골라 공유해요.
- **대화에 봇을 불러요.** 채널에서 `@`로 개인 봇을 불러 대화해요. 봇 주인이 누가 부를 수 있는지 정하고, 파일을 고치거나 명령을 실행할 요청은 자기 작업 공간에서 처리해요. 서비스 봇이 켜진 서버에서는 GitHub, GitLab, Jira, Slack, Gmail, Google Calendar에서 온 이벤트도 채널에서 받아요.
- **한곳에서 대화를 이어가요.** 채널과 다이렉트 메시지에서 스레드, 반응, 멘션, 고정, 투표, 예약 전송, 검색, 채널 게임을 쓸 수 있어요. [기능 자세히 보기](docs/features.md)

| 사례 | 이렇게 써요 |
| --- | --- |
| 출시 준비 | 에이전트에게 변경 사항 정리를 맡겨요. 고객에게 무엇을 알릴지 동료에게 묻고, 검토한 공지와 첨부 파일을 공유해요. |
| 이슈 조사 | 이슈 채널에서 작업 공간을 열고 에이전트에게 필요한 프로젝트 자료를 제공해요. 조사한 내용과 동료에게 검토받을 파일을 골라 답장해요. |

## 지원하는 AI 에이전트

| 연결 방식 | 에이전트 |
| --- | --- |
| 기본 연결 | Claude Code, Codex |
| ACP(Agent Client Protocol) | Cursor CLI, GitHub Copilot CLI, Gemini CLI 등. [ACP 연결 안내](docs/ACP.md) |

Mac에 에이전트를 설치하고 해당 서비스의 내 계정으로 로그인해요. Oh! About의 **설정 → 에이전트 연결**에서 쓸 수 있는 에이전트를 확인하고 기본 플랫폼을 골라요. [에이전트 연결 안내](https://www.ohabout.com/ko/docs/agents)

## 빠르게 시작하기

1. [Mac 설치 페이지](https://www.ohabout.com/ko/install)에서 **OhAbout**을 받아요. Apple Silicon Mac과 macOS 13 Ventura 이상이 필요해요. 공식 앱은 공식 서버에 연결돼요.
2. 회사 이메일로 가입할 때 첫 회사 관리자는 앱 관리자의 승인을 받아요. 회사 관리자가 바로 가입을 허용했다면 같은 도메인의 이메일 인증으로 가입할 수 있어요. 승인 대기가 표시되면 승인 후 로그인해요.
3. 설정에서 에이전트를 연결해요. 채널 초대가 없어도 시작 목록에서 **첫 개인 작업 열기**를 눌러 시작할 수 있어요.
4. 동료와 함께하려면 채널의 **작업 공간 열기**를 눌러요. 결과를 검토한 뒤 채널에 보낼 내용과 파일을 골라요. [사용 안내](https://www.ohabout.com/ko/docs)

| 플랫폼 | 지원 현황 |
| --- | --- |
| Mac | Apple Silicon Mac, macOS 13 이상에서 설치할 수 있어요. [설치하기](https://www.ohabout.com/ko/install) |
| iPhone | App Store 출시 예정이에요. 저장소에 iOS 프로젝트가 있어요. [모바일 개발 안내](mobile/README.md) |
| Android | 소스를 공개해요. `mobile/`의 Android 프로젝트에서 빌드할 수 있어요. [모바일 개발 안내](mobile/README.md) |

앱은 한국어와 영어를 제공해요. 설정에서 언어를 바꾸거나 [언어 팩](docs/i18n/README.ko.md)을 추가할 수 있어요.

## 직접 운영하기

Node.js 22 또는 Docker 컨테이너 하나로 서버를 운영할 수 있어요. 새 서버에 처음 가입한 계정이 관리자가 돼요. 브라우저로 서버 주소를 열면 그 서버의 설치 페이지가 나와요. 팀에 앱을 배포하려면 빌드 전에 `app/core/brand.mjs`의 `PUBLIC_SITE_ORIGIN`에 내 서버 주소를 설정해요.

[자가 서버 빠른 시작](docs/self-hosting.ko.md) · [배포, 백업과 복원](server/deploy.md)

### 개발하기

Node.js 22([`.nvmrc`](.nvmrc))를 설치하고, 저장소에서 터미널을 두 개 열어 서버와 Mac 앱을 각각 실행해요.

```sh
# 터미널 1
cd server && npm ci && HOST=127.0.0.1 npm start
```

```sh
# 터미널 2, Apple Silicon Mac
cd app && npm ci && npm start
```

개발용 앱은 기본으로 `http://localhost:4610`에 연결해요. 개발용 설정을 따로 쓰려면 `ROOM_USER_DATA`에 새 폴더를 지정하고 `ROOM_SERVER_URL`에 서버 주소를 넣어요. 메일을 설정하지 않은 로컬 서버에서는 인증번호 없이 가입해요. 모바일 화면을 보려면 다른 터미널에서 `cd mobile && npm ci && npm run dev`를 실행하고 브라우저에서 `http://localhost:5299`를 열어요.

바꾼 폴더에서 `npm test`를 실행해요. [개발 환경과 기여 규칙](CONTRIBUTING.ko.md)

## 구성

<img src="docs/images/architecture.ko.png" width="1200" alt="Mac 앱이 AI 에이전트를 실행하고, Mac과 폰 앱이 HTTPS와 WebSocket으로 Node.js 서버에 연결되는 구성">

| 폴더 | 역할 |
| --- | --- |
| [`app/`](app) | Electron이 Mac에서 에이전트를 실행하고 React가 화면을 그려요. `app/core/`에 공용 서버 연결과 암호화 코드가 있어요. |
| [`server/`](server) | Node.js가 실시간으로 변경을 중계하고 SQLite와 파일에 계정, 채널 정보, 잠긴 메시지와 첨부를 보관해요. |
| [`mobile/`](mobile) | Capacitor와 React가 공용 서버 연결을 써요. 원격 에이전트 요청은 같은 사용자의 Mac에서 실행해요. |
| [`docs/`](docs) · [`ci/`](ci) | 설계 문서와 자동 검사예요. |

[구성 설계안](docs/design.md) · [모바일 설계안](docs/mobile-design.md) · [원격 내 AI](docs/remote-ai.md)

## 개인정보와 권한

- **에이전트는 내 Mac에서 실행해요.** Oh! About은 Mac에 있는 에이전트 로그인을 사용해요. Oh! About 서버에는 AI 서비스 자격 증명이 없어요. 에이전트에 보낸 자료는 해당 서비스의 약관에 따라 처리돼요.
- **동료에게 보낼 내용을 골라요.** 채널의 작업 공간은 각자만 볼 수 있어요. 파일 사용이나 명령 실행 요청은 내용을 보고 승인하고, 채널에 공유할 답과 파일도 직접 골라요. [에이전트 권한 안내](docs/ACP.md)
- **메시지와 첨부는 종단간 암호화돼요.** 앱에서 잠근 뒤 전송해요. 서버는 전달에 필요한 계정, 구성원, 메시지 부가 정보를 처리해요. [종단간 암호화 설계와 위협 모델](docs/e2ee-design.md)

## 로드맵과 기여

Oh! About은 1.0.x에서 개발을 이어가고 있어요. 지금은 Mac에서 처음 가입해 작업을 시작하는 과정을 다듬고 iPhone 출시를 준비하고 있어요. 배포된 변경은 [변경 내역](https://www.ohabout.com/ko/changelog)과 [GitHub 릴리스](https://github.com/mr-yuns/ohabout/releases)에서 확인할 수 있어요.

질문, 버그 제보, 기능 제안, 번역, 코드 기여를 환영해요. [기여 안내](CONTRIBUTING.ko.md), [이슈 양식](https://github.com/mr-yuns/ohabout/issues/new/choose), [처음 기여할 만한 이슈](https://github.com/mr-yuns/ohabout/labels/good%20first%20issue)를 확인해 보세요. 참여할 때 [행동 강령](CODE_OF_CONDUCT.md)을 지키고, 보안 문제는 [보안 정책](SECURITY.md)에 따라 비공개로 알려 주세요.

[작업 흐름 설계안](docs/flow-design.md) · [디자인 문서](docs/design/README.md) · [화면 용어표](docs/glossary.md) · [CI](docs/ci.md)

## 라이선스

[MIT](LICENSE) © 2026 mr-yuns

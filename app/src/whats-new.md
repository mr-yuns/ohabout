<!--
릴리스 노트의 하나뿐인 원본이에요. 앱의 [새로운 기능] 화면, 웹사이트의 변경 내역, GitHub 릴리스가 이 글을 함께 써요
(src/lib/whatsNew.js, scripts/release-notes.mjs).

고친 뒤에는 저장소 맨 위에서 이 명령을 돌려 웹사이트의 글(server/src/ohabout-site/releases.mjs)을 다시 만들어요. 잊으면 앱과 서버 시험이 떨어져요.
  node app/scripts/release-notes.mjs --site

작성 규칙(test/whatsNew.test.mjs 가 검사):
- 최신 버전을 맨 위에 둬요. 제목은 "## 버전 · YYYY-MM-DD"(한국 기준 공개일)만 써요. 날짜를 바꿀 곳은 여기 하나예요.
- 제목 바로 아래에 한두 문장으로 요약해요.
- 구역은 주요 변경 · 개선 · 수정 차례예요. 없는 구역은 두지 않아요. 첫 정식 버전 1.0.0 만 주요 변경 대신 "주요 기능"이라고 써요.
- 주요 변경은 "- **이름.** 무엇을 할 수 있는지 한 문장.", 개선과 수정은 "- 한 문장."으로 써요. 자잘한 고침은 한 줄로 묶어요.
- 줄마다 바로 아래에 들여써서 영어 글을 꼭 둬요: "  - en …". 다른 언어 팩의 글도 언어 코드(ja, es …)를 앞에 두고 이어 쓸 수 있어요.
- 줄 끝에 PR 번호를 붙이고, 밖에서 도운 사람은 이름도 적어요: "(#12, 이름)".
- 한 앱에만 있는 것은 이름 뒤(개선·수정은 문장 앞)에 (mac) 이나 (phone) 을 달아요.
- 이모지, 자랑, 내부 구현과 작업 경위는 쓰지 않아요.

예:
## 1.0.1 · 2027-01-05

예약 전송을 다듬고 알림 문제를 고쳤어요.
  - en Scheduled messages are easier to edit, and a notification problem is fixed.

### 주요 변경
- **예약 목록에서 수정하기.** 예약한 메시지를 목록에서 바로 수정할 수 있어요. (#12)
  - en **Edit from the scheduled list.** Change a scheduled message right in the list. (#12)

### 수정
- 연결이 끊긴 뒤 알림이 늦게 오던 문제를 고쳤어요. (#15)
  - en Notifications no longer arrive late after the connection drops. (#15)
-->

## 1.0.1 · 2026-12-30

iPhone에서 처음 쓰는 폴더도 바로 승인하고 일을 시킬 수 있어요.
  - en You can approve a new folder on your iPhone and get to work right away.

### 개선
- (phone) 처음 쓰는 폴더의 작업에 보내면 iPhone에서 바로 물어보고, 승인하면 보내던 메시지가 이어서 가요.
  - en When you send to a task in a new folder, your iPhone asks right there and sends your message once you approve.
- (phone) 새 작업을 시작할 때 Mac에서 작업했던 폴더를 더 많이 고를 수 있어요.
  - en Start a new task in more of the folders you have worked in on your Mac.

## 1.0.0 · 2026-12-29

Oh! About의 첫 정식 버전이에요. 팀원 각자의 AI 에이전트와 한 채널에서 함께 일하는 Mac·iPhone 메신저예요.
  - en The first stable release of Oh! About, a messenger for Mac and iPhone where teammates work in one channel, each with their own AI agents.

### 주요 기능
- **채널과 다이렉트 메시지.** 메시지와 파일을 종단간 암호화해 주고받아요.
  - en **Channels and direct messages.** Messages and files are end-to-end encrypted.
- **내 에이전트.** Claude Code, Codex와 Agent Client Protocol을 지원하는 에이전트를 연결해요.
  - en **Your own AI agents.** Connect Claude Code, Codex and agents that support the Agent Client Protocol.
- **작업 공간.** 에이전트가 하는 일을 보고, 바뀐 파일을 검토하고, 결과만 채널에 공유해요.
  - en **Work areas.** Follow what an agent is doing, review changed files and share only the results with the channel.
- **봇.** 동료가 @로 내 봇을 부르고, 서비스 봇은 예약한 시각이나 GitHub, GitLab, Jira, Slack, Google의 소식에 맞춰 일해요.
  - en **Bots.** Teammates mention your bot with @, and service bots work on a schedule or when something arrives from GitHub, GitLab, Jira, Slack or Google.
- **iPhone.** 밖에서도 메시지에 답하고, 내 Mac의 에이전트에 일을 시키고 승인해요.
  - en **iPhone.** Reply on the go, give work to the agents on your Mac and approve their requests.
- **직접 설치.** MIT 라이선스라 내 서버에 설치해 쓸 수 있어요.
  - en **Self-hosting.** MIT licensed, so you can run it on your own server.

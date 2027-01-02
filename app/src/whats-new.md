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

## 1.0.5 · 2027-01-02

iPhone에서도 에이전트가 한 일을 Mac과 똑같이 보고 다룰 수 있고, 사진과 파일이 더 빨리 올라가며, 앱 아이콘 색을 고를 수 있어요.
  - en On iPhone you can see and handle an agent's work just as on Mac, photos and files upload faster, and you can pick an app icon color.

### 주요 변경
- **iPhone에서도 에이전트 작업을 그대로.** (phone) 작업 공간, 에이전트, 서비스 봇, 채널 봇에서 일의 자세한 내용과 파일, 그림, 첨부를 Mac과 같은 모양으로 보고, 에이전트가 다룬 파일도 바로 열어요. (#51)
  - en **Agent work in full on iPhone.** (phone) In workspaces, agents, service bots and channel bots, step details, files, pictures and attachments look the same as on Mac, and files an agent worked on open right away. (#51)
- **iPhone에서 할 수 있는 일이 늘었어요.** (phone) 바뀐 파일 검토와 되돌리기, 서비스 봇 설정과 자동 실행, 에이전트 질문에 답하기, 이전 메시지로 되돌리기, Mac에서 하던 작업 가져오기를 폰에서도 할 수 있어요. (#51)
  - en **More you can do on iPhone.** (phone) Review and revert changed files, change service bot settings and automatic runs, answer agent questions, go back to an earlier message and pick up work you started on your Mac. (#51)
- **사진과 파일을 더 빠르게.** 에이전트에게 보내는 첨부는 서버에 한 번에 올라가고, 채널과 다이렉트 메시지에서는 여러 파일을 함께 올려요. (#51)
  - en **Faster photos and files.** Attachments for an agent upload to the server in one go, and channels and direct messages upload several files at once. (#51)
- **앱 아이콘 색 고르기.** 설정 › 화면에서 여덟 가지 색 중 하나를 고르고, 처음에는 바다로 보여요. (#50)
  - en **Choose an app icon color.** Pick one of eight colors in Settings › Appearance, with Ocean as the starting color. (#50)

### 개선
- 에이전트에게 20MB가 넘는 동영상을 보내면 알맞게 줄여서 보내요. (#51)
  - en Videos over 20 MB sent to an agent are made smaller before sending. (#51)
- 서비스 봇 실행 기록에서도 일의 자세한 내용과 만든 파일을 볼 수 있어요. (#51)
  - en Service bot run history also shows step details and the files a run made. (#51)
- (mac) 하는 중 줄을 누르면 지금 하는 일이 그 줄 바로 아래에 펼쳐져요. (#51)
  - en Selecting the working line opens what the agent is doing right below it. (#51)
- 앱 안의 로고와 첫 사용법 영상을 새 디자인으로 바꿨어요. (#50)
  - en The in-app logo and the getting-started video use the new design. (#50)

## 1.0.4 · 2027-01-01

비공개 프로필을 스위치 하나로 켜고 끄면 이미 보낸 메시지의 이름까지 함께 바뀌고, 에이전트 작업에서 사진과 동영상을 그 자리에서 볼 수 있어요.
  - en One private profile switch also changes your name in messages you already sent, and photos and videos in agent tasks appear right where they belong.

### 주요 변경
- **비공개 프로필.** 스위치 하나로 이름, 직함, 이메일, 사진을 숨기고 어디서나 임시 이름으로 보이며, 끄면 적어 둔 내용이 그대로 돌아와요. (#44)
  - en **Private profile.** One switch hides your name, title, email and photo behind a temporary name everywhere, and turning it off brings everything back. (#44)
- **보낸 메시지의 이름도 함께.** 이름을 바꾸거나 비공개로 바꾸면 1.0.4부터 쓴 메시지의 멘션, 인용, 공지에도 지금 이름이 보여요. (#45)
  - en **Names in sent messages follow.** When you change your name or go private, mentions, quotes and notices in messages written in 1.0.4 or later show your current name. (#45)
- **에이전트 작업의 사진과 동영상.** 에이전트가 본 그림은 작업 줄 옆에서 눌러 크게 넘겨 보고, 보낸 사진과 동영상은 채널처럼 미리 보기와 묶음으로 볼 수 있어요. (#42, #43, #44)
  - en **Photos and videos in agent tasks.** Pictures an agent looked at sit beside their step and open large with paging, and photos and videos you send appear as previews and groups, as in channels. (#42, #43, #44)

### 개선
- Claude와 Codex가 일하는 중에도 사진이나 파일을 붙인 메시지를 바로 보낼 수 있어요. (#42)
  - en Messages with photos or files can be sent right away while an agent is working, with Claude and Codex. (#42)
- 회사 계정은 회사 밖의 워크스페이스에서 언제나 임시 이름으로 보이고, 이메일은 회사 밖에 보이지 않아요. (#44)
  - en Company accounts always appear under a temporary name outside the company, and email addresses are never shown there. (#44)
- (mac) 업데이트 단추를 둥근 모양으로 바꿨어요. (#44)
  - en The update button is now round. (#44)

### 수정
- 에이전트가 만든 그림이 답 끝에 몰리거나 두 번 보이던 문제를 고쳐, Mac과 iPhone에서 같은 자리에 보여요. (#42)
  - en Pictures from an agent no longer gather at the end of an answer or appear twice, and Mac and iPhone show them in the same place. (#42)

## 1.0.3 · 2027-01-01

iPhone에서 고른 사진을 바로 보내지 않고 입력창에 담으며, 다른 에이전트에서 가져온 도구의 로그인과 여러 화면을 다듬었어요.
  - en Photos picked on iPhone go into the message input instead of sending right away, tools brought in from other agents sign in properly, and many screens are polished.

### 주요 변경
- **사진은 입력창에 담기.** (phone) ＋ 판에서 고른 사진을 바로 보내지 않고 입력창에 담아, 글을 쓰거나 빼고 더한 뒤 보낼 수 있어요. (#37)
  - en **Photos go into the input.** (phone) Photos picked from the + sheet are added to the message input, so you can write a message or change the photos before sending. (#37)

### 개선
- 다른 에이전트에서 가져온 도구 가운데 로그인 명령으로 접속하는 원격 도구도 연결할 때 로그인해서 모든 에이전트에서 사용할 수 있어요. (#38)
  - en Remote tools that sign in with a helper command now sign in when they connect, so they work with every agent. (#38)
- (mac) 채널의 에이전트가 되묻는 선택지는 작업 공간 칸이 보이면 그 안에서 답해요. (#38)
  - en Questions from an agent in a channel are answered in the workspace panel when it is visible. (#38)
- (mac) 에이전트 모두 연결하기는 준비된 것부터 바로 연결됨으로 보여요. (#36)
  - en Connect all agents marks each one as connected as soon as it is ready. (#36)
- (mac) 새로운 기능에서 변경 내역을 줄이지 않고 모두 보여 줘요. (#36)
  - en What's new shows the full notes. (#36)
- 봇의 확인할 것에 적힌 때가 짧아지고, 서비스 봇 목록의 일하는 중 표시가 에이전트 목록과 같아졌어요. (#39)
  - en Times in a bot's check list are shorter, and the busy mark in the service bot list matches the agent list. (#39)

### 수정
- (mac) 앱을 끄느라 멈춘 답은 다시 열었을 때 멈췄다고 한 번만 알려 줘요. (#36)
  - en An answer stopped by quitting the app says so once after relaunch. (#36)
- (mac) 마우스로 사람을 고른 뒤 Enter로 새 다이렉트 메시지가 열리고, 읽지 않은 알림이 먼저 보여요. (#36)
  - en A new direct message opens with Enter after picking a person with the mouse, and unread alerts come first. (#36)
- (phone) 날짜가 한 줄에 보이고, 시트 안의 입력칸 모양이 같아졌어요. (#36)
  - en Dates stay on one line, and fields in sheets look alike. (#36)

## 1.0.2 · 2026-12-31

도구에서 플러그인·MCP·스킬을 찾아 연결한 에이전트에 한 번에 추가하고, 달력에서 원하는 달로 바로 이동하며, 눌리지 않던 설정 단추를 고쳤어요.
  - en Find plugins, MCP and skills in Tools and add them to your connected agents at once, jump straight to any month in the calendar, and use the buttons in Settings that ignored clicks.

### 주요 변경
- **도구.** 새 도구 화면에서 GitHub, Notion 같은 도구를 찾아 한 번만 추가하면 연결한 에이전트에서 함께 사용할 수 있어요. (#28)
  - en **Tools.** Find tools like GitHub and Notion on the new Tools screen, add them once, and use them with your connected agents. (#28)
- **연결해 둔 도구 가져오기.** Claude나 Codex 같은 에이전트에 이미 연결해 둔 도구를 찾아 다른 에이전트에서도 사용할 수 있게 추가해요. (#28)
  - en **Bring in tools you already use.** Find tools already connected to agents like Claude and Codex, and add them for your other agents too. (#28)
- **연도와 월 고르기.** 달력의 달 이름을 누르면 열두 달이 보이고, 한 번 더 누르면 연도를 골라 원하는 달로 바로 이동할 수 있어요. (#25)
  - en **Pick a year and month.** Click the month name in the calendar to choose from twelve months, or once more to choose a year. (#25)
- **에이전트 사진 넘겨 보기.** 에이전트 작업의 사진과 보내기 전에 붙인 사진도 크게 연 채 옆으로 넘겨 볼 수 있어요. (#26)
  - en **Swipe through agent pictures.** Pictures in agent chats and drafts now open large and page sideways. (#26)

### 개선
- 추론 강도가 처음에는 보통으로 골라져 있고, 바꾸면 마지막에 고른 값을 기억해요. (#24)
  - en Reasoning effort starts at Medium, and your last choice is remembered. (#24)
- (mac) Codex의 추론 요약과 답 길이도 지금 쓰는 값이 골라져 보여요. (#24)
  - en Codex reasoning summary and answer length now show the value in use. (#24)
- (mac) 설정에서 새로운 기능이나 처음 설정을 보고 닫으면 보던 설정으로 돌아와요. (#24)
  - en Closing What's new or the setup guide takes you back to Settings. (#24)

### 수정
- Qwen Code와 Cline이 계획만 세우고 파일을 고치지 않던 문제를 고쳤어요. (#29)
  - en Qwen Code and Cline no longer stop at planning and now edit files. (#29)
- 봇이 자동 실행 허용을 기다릴 때 연결이 잠깐 끊기면 알림이 오지 않던 문제를 고쳤어요. (#29)
  - en You now get notified when a bot is waiting for permission to run on its own, even after a brief disconnect. (#29)
- (mac) 채널이나 에이전트 작업을 연 채 설정을 열면 모두 허용 같은 위쪽 단추가 눌리지 않던 문제를 고쳤어요. (#24)
  - en Buttons near the top of Settings, such as Allow all, now respond when a channel or agent task is open behind it. (#24)
- (mac) 알림 목록 위쪽의 단추와 알림이 눌리지 않을 때가 있던 문제를 고쳤어요. (#24)
  - en Buttons and items near the top of the notification list no longer miss clicks. (#24)
- (mac) 좁은 창에서 목록을 띄웠을 때 새 작업 같은 위쪽 단추가 눌리지 않던 문제를 고쳤어요. (#25)
  - en Buttons near the top of the list, such as New task, now respond when the list floats over a narrow window. (#25)
- (phone) 설정에서 계정 추가를 취소하면 첫 화면으로 나가던 문제를 고쳤어요. (#25)
  - en Canceling Add account in Settings no longer drops you on the first screen. (#25)

## 1.0.1 · 2026-12-31

홈이 달력과 메모장으로 바뀌었고, 에이전트의 답을 펼치지 않아도 모두 읽을 수 있으며, 봇이 웹을 찾아보고 답해요.
  - en Home is now a calendar and a notepad, everything an agent writes is readable without expanding it, and bots draw on the web for their replies.

### 주요 변경
- **달력과 메모장.** Mac의 홈과 iPhone의 달력에서 날짜를 골라 메모를 적고, 크게 보기로 한 달의 메모를 한눈에 볼 수 있어요. (#17)
  - en **Calendar and notepad.** Pick a day in Home on your Mac or Calendar on your iPhone and write, and Large view shows the notes for the whole month. (#17)
- **접히지 않는 답.** 에이전트가 쓴 글은 언제나 모두 보이고, 글 사이에 한 일만 한 줄로 접어요. (#5)
  - en **Answers stay open.** Everything an agent writes stays visible, and only the steps in between fold into one line. (#5)
- **지금 하는 일 보기.** 일하는 중에 보이는 상태 줄을 누르면 실행 중인 명령과 읽은 파일을 볼 수 있어요. (#5)
  - en **See what it is doing.** Press the status line while an agent works to see the commands it is running and the files it has read. (#5)
- **iPhone 아래 탭 넷.** (phone) 채널, 다이렉트 메시지, 에이전트, 서비스 봇을 어느 화면에서든 아래 탭으로 바로 오가고, 왼쪽 위 단추로 연 목록에서 달력과 메모, 최근에 본 곳을 찾을 수 있어요. (#20)
  - en **Four tabs on iPhone.** Move between channels, direct messages, agents and service bots from the bottom tabs on any screen, and open the list at the top left for your calendar, notes and recents. (#20)
- **내 정보 공개 정하기.** 이름과 직함, 이메일은 회사 워크스페이스에서는 모두에게 보이고, 그 밖에서는 설정에서 공개해야 보이며 이름을 공개하지 않으면 졸린 수달 같은 임시 이름으로 보여요. (#9)
  - en **Choose what others see.** Your name, job title and email are visible to everyone in a company workspace, and anywhere else they stay private until you make them public in Settings, with a stand-in like Sleepy Otter shown for a private name. (#9)
- **웹을 찾아보는 봇.** 채널과 다이렉트 메시지에서 부른 봇과 AI에게 묻기가 최신 정보를 웹에서 찾아보고 답해요. (#10)
  - en **Bots that search the web.** Bots you call in channels and direct messages, and Ask AI, look up current information on the web before they answer. (#10)

### 개선
- (mac) 홈에 보이던 답을 기다리는 작업과 질문은 오른쪽 위 종에서 한 번에 확인할 수 있어요. (#17)
  - en Tasks waiting for you and questions that used to be on Home are now all under the bell at the top right. (#17)
- 회사 관리자가 아니어도 누구나 워크스페이스를 만들어 사람을 초대할 수 있어요. (#8)
  - en Anyone can now create a workspace and invite people, not just company admins. (#8)
- 큰 사진과 동영상, 20MB가 넘는 파일을 앱이 알아서 줄여 보내고, 사진·동영상 화질은 설정에서 원본으로 바꿀 수 있어요. (#7)
  - en Large photos and videos and files over 20 MB are made smaller before they are sent, and you can switch photo and video quality to Original in Settings. (#7)
- (phone) 에이전트가 일하는 중간에 쓴 글도 줄이지 않고 Mac과 똑같이 보여요. (#5)
  - en What an agent writes along the way now shows in full, just like on your Mac. (#5)
- 에이전트에 보내는 자료를 모든 플랫폼에서 한 번에 허용하거나 철회할 수 있어요. (#6)
  - en Allow or withdraw what you send to agents on every platform at once. (#6)
- (mac) 멈춘 Codex 목표를 목표 줄의 이어 하기로 바로 다시 시작할 수 있어요. (#13)
  - en Pick up a paused Codex goal again with Resume in the goal bar. (#13)
- (phone) 채널과 다이렉트 메시지 목록 오른쪽 위에서 지금 접속한 사람 수를 보고 눌러서 누가 있는지 보거나 찾을 수 있고, 다이렉트 메시지 목록의 얼굴에도 접속 표시가 붙어요. (#20)
  - en See how many people are online above Channels and Direct messages, tap to browse or search them, and spot who is online by their faces. (#20)
- (mac) 접속자 목록에서 이름, 직함, 이메일로 사람을 찾을 수 있어요. (#20)
  - en Search the online list by name, title, or email. (#20)
- (mac) 처음 설정에서 에이전트를 여러 개 연결하면 연결된 것부터 하나씩 연결됨으로 보여요. (#20)
  - en During setup, each agent now shows Connected as soon as it is ready. (#20)
- (phone) 안 읽은 메시지가 많은 채널을 열면 놓친 내용을 요약해 볼 수 있어요. (#15)
  - en Catch up on channels with many unread messages with a summary. (#15)
- (phone) 에이전트 입력창에서 @를 치면 작업 폴더의 파일을 골라 넣을 수 있어요. (#14)
  - en Type @ in an agent message to pick a file from the task's folder. (#14)
- 강조색에 자주, 장미, 갈색, 겨자, 올리브, 하늘을 더해 열다섯 가지에서 고를 수 있어요. (#20)
  - en Pick from fifteen accent colors, now with purple, rose, brown, mustard, olive and sky. (#20)
- 에이전트 작업의 보기 방식을 간단히와 자세히 둘로 정리했어요. (#5)
  - en The agent task view now has two choices, Compact and Verbose. (#5)
- (phone) 처음 쓰는 폴더의 작업에 보내면 iPhone에서 바로 물어보고, 승인하면 보내던 메시지가 이어서 가요. (#4)
  - en When you send to a task in a new folder, your iPhone asks right there and sends your message once you approve. (#4)
- (phone) 새 작업을 시작할 때 Mac에서 작업했던 폴더를 더 많이 고를 수 있어요. (#4)
  - en Start a new task in more of the folders you have worked in on your Mac. (#4)

### 수정
- (mac) 로그인한 직후에 연 채널에서 모델 목록이 비어 보이던 문제를 고쳤어요. (#12)
  - en Fixed the model list looking empty in a channel opened right after signing in. (#12)
- 봇이 쓰는 플랫폼에 보내는 것을 철회하면, 다른 사람이 불러도 내 봇이 일하지 않아요. (#16)
  - en After you withdraw permission to send to a platform, your bots on it no longer work when someone else calls them. (#16)
- 서비스 봇의 커밋을 거절하면 앱도 커밋하지 않고, 고친 파일은 봇 폴더에 그대로 둬요. (#16)
  - en When you deny a commit by a service bot, the app no longer commits either, and the changed files stay in the bot folder. (#16)
- (mac) 저장 공간이 가득 차도 하던 일이 멈추지 않고, 공간이 생기면 저절로 저장돼요. (#19)
  - en Work now carries on when your Mac runs out of storage and saves by itself once there is room. (#19)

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

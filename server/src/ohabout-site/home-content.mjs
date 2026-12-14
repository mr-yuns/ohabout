export const homeIntro = {
  ko: '내 Mac에서 Claude Code와 Codex로 작업하세요. 동료에게 결정을 요청하고, 검토한 답과 파일만 채널에 공유할 수 있어요.',
  en: 'Work with Claude Code and Codex on your Mac. Ask teammates for decisions and share only the replies and files you choose.',
};

export const landing = {
  ko: {
    headline: ['각자 쓰던 AI로,', '함께 일하세요.'],
    demo: '사용 장면 보기', setup: '설치와 가입',
    platforms: '이미 쓰고 있는 AI 그대로',
    personal: '내 Mac이 작업 공간이 돼요.',
    personalBody: '평소 쓰던 계정으로 연결하고 프로젝트 폴더를 고르세요. 이전에 진행한 작업을 불러오거나 새 작업을 시작할 수 있어요.',
    example: '출시 공지 하나를 쓰기까지',
    story: 'Orbit 팀은 결제 오류를 고쳤어요. 고객에게 어떤 내용을 알릴지 개발자와 기획자가 함께 정해요.',
    more: '다른 사용 장면 살펴보기',
    sample: '가상의 Orbit 팀과 예시 응답으로 촬영한 앱 화면이에요.',
    control: '공유할 내용은 내가 정해요.',
    controlBody: '에이전트는 연결한 Mac에서 실행돼요. 개인 작업에서 답변과 파일을 골라 채널에 보내세요. 사용하는 AI 서비스에 어떤 자료가 전달되는지 먼저 확인해 주세요.',
    bots: [
      ['개인 봇', '동료가 허용한 봇에 질문하고, 실제 작업이 필요하면 담당자가 자신의 작업 공간에서 이어가요.', 'doc-personal-bots'],
      ['서비스 봇', '기능이 켜진 서버에서는 서비스 봇을 추가해 외부 이벤트를 채널에서 받을 수 있어요.', 'doc-service-bots'],
    ],
    steps: [
      ['결정 요청', '고객에게 어떤 변경 사항을 알릴지 물어보고, 결정된 답으로 작업을 이어가요.', 'doc-agent-workspace'],
      ['결과 공유', '개인 작업에서 완성한 공지 문구와 첨부 파일을 골라 원래 요청에 답해요.', 'doc-sharing'],
    ],
    privacy: '작업 범위와 개인정보', source: '오픈소스로 함께 만들어요',
    sourceBody: 'MIT 라이선스로 코드를 공개해요. 직접 서버를 운영하거나 새 에이전트의 연결 경험을 공유해 주세요.',
    contribute: '기여 안내', guide: '첫 작업 시작하기',
  },
  en: {
    headline: ['Your AI agents.', 'Working together.'],
    demo: 'Explore the app', setup: 'Installation and signup',
    platforms: 'Keep the tools you know',
    personal: 'Your Mac is your workspace.',
    personalBody: 'Connect with your existing account and choose a project folder. Resume an earlier task or start a new one.',
    example: 'Behind a release note',
    story: 'The Orbit team fixed a checkout bug. Engineering and product need to decide what to tell customers.',
    more: 'Explore more app previews',
    sample: 'Recorded in the app with a fictional Orbit team and sample replies.',
    control: 'You choose what to share.',
    controlBody: 'Agents run on your connected Mac. Choose which replies and files to send to a channel. Check what your AI provider receives before using sensitive material.',
    bots: [
      ['Personal bot', 'Ask a teammate’s shared bot a question. The owner can take the request into their private workspace to do the work.', 'doc-personal-bots'],
      ['Service bot', 'On servers with service bots enabled, add a bot to receive updates from connected services.', 'doc-service-bots'],
    ],
    steps: [
      ['Decision', 'Ask a teammate which changes to announce, then use their decision to continue your work.', 'doc-agent-workspace'],
      ['Share', 'Choose the final announcement and files from your private work and reply to the original request.', 'doc-sharing'],
    ],
    privacy: 'Privacy and access', source: 'Build with us in the open',
    sourceBody: 'Oh! About is available under the MIT license. Run your own server or share how you connected a new agent.',
    contribute: 'Contributing', guide: 'Start your first task',
  },
};

const scene = (id, doc, ko, en) => ({ id, doc, ko, en });

export const homeScenes = [
  {
    id: 'agents', ko: ['에이전트', '내 Mac에서 살펴본 자료 중 함께 볼 내용을 선택해 공유하세요.'],
    en: ['Agents', 'Work through a question on your Mac and choose what to share.'],
    scenes: [
      scene('agents', 'doc-sharing', ['검토한 결과 공유', '산책로를 비교한 작업을 열고 에이전트의 추천을 주말 모임 채널에 공유해요.'],
        ['Share to a channel', 'Review the agent’s walking route comparison, then send its recommendation to the weekend channel.']),
      scene('workspace', 'doc-agent-workspace', ['작업 공간', '채널에서 옆 창을 열어 새 작업 공간을 시작할 위치를 확인해요.'],
        ['Agent workspace', 'Open the channel’s side panel to see where to start a work area.']),
      scene('connect-agent', 'doc-agents', ['AI 연결', '설정에서 에이전트 연결을 열어 이 Mac에서 사용할 수 있는 플랫폼을 확인해요.'],
        ['Connect an AI', 'Open agent connections in settings to check which platforms are available on this Mac.']),
    ],
  },
  {
    id: 'home', ko: ['홈', '안 읽은 메시지를 읽고 새 채널의 초대를 확인하세요.'],
    en: ['Home', 'Catch up on unread conversations and open channel invitations.'],
    scenes: [
      scene('home', 'doc-home', ['안 읽은 메시지', '폰 홈에서 안 읽은 메시지 수를 눌러 아직 읽지 않은 채널과 다이렉트 메시지를 확인해요.'],
        ['Unread conversations', 'Tap the unread count on phone Home to see channels and direct messages with unread messages.']),
      scene('first-steps', 'doc-start', ['처음 시작하기', '이메일로 가입을 신청하고 메일로 받은 인증번호를 입력하는 화면을 확인해요.'],
        ['Get started', 'Request an account with your email and open the screen for entering the verification code.']),
      scene('team-workspace', 'doc-workspaces', ['워크스페이스', '워크스페이스 이름을 눌러 설정을 열고 함께하는 사람을 확인해요.'],
        ['Workspaces', 'Open workspace settings from its name in the top bar and check the member list.']),
      scene('home-next', 'doc-home', ['채널 초대', '채널 메뉴에서 사람 초대를 열고 초대할 수 있는 사람을 확인해요.'],
        ['Channel invitation', 'Open the channel menu, choose Invite people and see who can join.']),
    ],
  },
  {
    id: 'channel', ko: ['채널', '나눈 이야기를 정리하고, 투표하거나 함께 게임을 즐기세요.'],
    en: ['Channels', 'Catch up on a conversation, take a vote or play a game together.'],
    scenes: [
      scene('channel', 'doc-bot-chat', ['요약과 추천', '주말 모임 채널에서 산책 계획과 투표를 살펴보고 봇이 정리한 코스를 읽어요.'],
        ['Recap and suggestions', 'Read the walking plans, the poll and the bot’s route suggestion in the weekend channel.']),
      scene('channel-create', 'doc-channels', ['새 채널', '함께할 사람과 채널 이름을 정하고 새 채널에 첫 메시지를 보내요.'],
        ['Create a channel', 'Choose who to invite, name the channel and send the first message.']),
      scene('poll', 'doc-polls', ['투표', '채널에 올라온 만남 시간 투표에서 원하는 시간에 한 표를 보내요.'],
        ['Polls', 'Choose a meeting time in the channel poll and see how the votes are split.']),
      scene('game', 'doc-games', ['게임', '채널 입력창의 추가 메뉴에서 주사위 게임을 골라 시작해요.'],
        ['Games', 'Choose Dice from the channel composer’s game menu and start a round.']),
      scene('personal-bot', 'doc-personal-bots', ['개인 봇', '설정에서 다른 사람이 내 봇을 부를 이름과 봇이 사용할 플랫폼을 확인해요.'],
        ['Personal bots', 'Open bot settings to see its mention name and default platform.']),
    ],
  },
  {
    id: 'dm', ko: ['다이렉트 메시지', '한 사람과 파일을 주고받고, 메시지마다 답글을 이어가세요.'],
    en: ['Direct messages', 'Exchange files one to one and follow up on a specific message.'],
    scenes: [
      scene('dm', 'doc-dms', ['메시지와 링크', '길 안내 링크를 받아 보고 만날 장소를 메시지로 답해요.'],
        ['Messages and links', 'Read the meetup guide link and send a message confirming where to meet.']),
      scene('find-files', 'doc-messages', ['공유 링크 찾기', '다이렉트 메시지의 파일·링크 목록을 열어 함께 본 모임 안내 링크를 찾아요.'],
        ['Find a shared link', 'Open Files and links in a direct message to find the meetup guide shared in the conversation.']),
      scene('dm-thread', 'doc-messages', ['스레드 답글', '다이렉트 메시지에서 답글 수를 눌러 원래 메시지와 그 아래 달린 답글을 함께 읽어요.'],
        ['Thread replies', 'Open the thread from the reply count and read the original DM alongside its replies.']),
    ],
  },
  {
    id: 'service-bots', ko: ['서비스 봇', '기능이 켜진 서버에서 채널에 둔 봇과 폰으로 받은 실행 요청을 확인하세요.'],
    en: ['Service bots', 'On servers with service bots enabled, see which bot is in a channel and review requests on your phone.'],
    scenes: [
      scene('service-bots', 'doc-service-bots', ['채널에 둔 봇', '채널 위의 봇 수를 선택해 이곳에 둔 서비스 봇을 확인해요.'],
        ['Bots in a channel', 'Open the bot count in the channel header to see which service bots are placed there.']),
      scene('service-setup', 'doc-service-bots', ['폰에서 확인', '폰의 내 서비스 봇 목록에서 확인이 필요한 봇을 열고 PC 작업 요청을 검토해요.'],
        ['Review on your phone', 'Open the bot that needs attention on your phone and review its request to work on the Mac.']),
    ],
  },
];

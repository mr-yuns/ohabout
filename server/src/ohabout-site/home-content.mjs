export const homeIntro = {
  ko: '채널과 다이렉트 메시지에서 대화하고, 필요할 때 에이전트와 봇을 불러 함께 정리하고 공유하세요.',
  en: 'Talk in channels and direct messages. Bring in agents and bots when it’s time to work something out together.',
};

const scene = (id, doc, ko, en) => ({ id, doc, ko, en });

export const homeScenes = [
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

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
      scene('home', 'doc-home', ['안 읽은 메시지', '폰 홈에서 ‘안 읽은 것’의 더 보기를 열고 아직 읽지 않은 메시지가 있는 채널을 확인합니다.'],
        ['Unread conversations', 'On phone Home, open the full unread list to see which channels have unread messages.']),
      scene('first-steps', 'doc-start', ['처음 시작하기', '가입을 신청하고 이메일을 확인한 뒤, 승인 후 워크스페이스를 선택합니다.'],
        ['Get started', 'Request an account, verify your email and choose a workspace after approval.']),
      scene('team-workspace', 'doc-workspaces', ['워크스페이스', '관리자가 워크스페이스를 만들고 함께할 사람을 골라 구성원 목록을 확인합니다.'],
        ['Workspaces', 'Create a workspace as an administrator, add a person and check the member list.']),
      scene('home-next', 'doc-home', ['채널 초대', '초대 링크로 들어오면 채널 초대 창이 열립니다. 채널 참여를 눌러 새 채널에 들어갑니다.'],
        ['Channel invitation', 'Opening an invitation link shows the channel invitation window. Choose Join channel to enter the new channel.']),
    ],
  },
  {
    id: 'channel', ko: ['채널', '나눈 이야기를 정리하고, 투표하거나 함께 게임을 즐기세요.'],
    en: ['Channels', 'Catch up on a conversation, take a vote or play a game together.'],
    scenes: [
      scene('channel', 'doc-bot-chat', ['요약과 추천', '채널에서 나눈 약속을 정리해 달라고 메모 봇을 부르고, 추천을 읽은 뒤 만날 시간에 한 표를 보냅니다.'],
        ['Recap and suggestions', 'Ask the bot to recap the plans, read its suggestion and vote for a meeting time.']),
      scene('channel-create', 'doc-channels', ['새 채널', '함께할 사람과 채널 이름을 정하고 새 채널에 첫 메시지를 보냅니다.'],
        ['Create a channel', 'Choose who to invite, name the channel and send the first message.']),
      scene('poll', 'doc-polls', ['투표', '질문과 선택지를 올리고, 한 표를 보낸 뒤 마감 결과를 확인합니다.'],
        ['Polls', 'Post a question and its choices, vote and check the final tally.']),
      scene('game', 'doc-games', ['게임', '두 사람이 주사위 게임에 참가해 주사위를 굴리고 승자를 확인합니다.'],
        ['Games', 'Two people join a dice game, roll and see who wins.']),
      scene('personal-bot', 'doc-personal-bots', ['개인 봇', '봇의 호출 이름을 정한 뒤 채널에서 그 이름으로 질문을 보냅니다.'],
        ['Personal bots', 'Give your bot a name, then mention it in the channel to ask a question.']),
    ],
  },
  {
    id: 'dm', ko: ['다이렉트 메시지', '한 사람과 파일을 주고받고, 메시지마다 답글을 이어가세요.'],
    en: ['Direct messages', 'Exchange files one to one and follow up on a specific message.'],
    scenes: [
      scene('dm', 'doc-dms', ['메시지와 파일', '만나는 곳을 물어보고 상대가 보낸 길 안내 파일을 확인합니다.'],
        ['Messages and files', 'Ask where to meet and see the file your friend sends back.']),
      scene('find-files', 'doc-messages', ['공유 파일 찾기', '다이렉트 메시지의 파일·링크 목록에서 이름으로 파일을 찾아 내용을 다시 읽습니다.'],
        ['Find a shared file', 'Search the files shared in a conversation by name and open the matching file.']),
      scene('dm-thread', 'doc-messages', ['스레드 답글', '다이렉트 메시지에서 메시지를 선택해 스레드에 답글을 남깁니다.'],
        ['Thread replies', 'Open a message in the DM and reply in its thread.']),
    ],
  },
  {
    id: 'agents', ko: ['에이전트', '내 Mac에서 살펴본 자료 중 함께 볼 내용을 선택해 공유하세요.'],
    en: ['Agents', 'Work through a question on your Mac and choose what to share.'],
    scenes: [
      scene('agents', 'doc-sharing', ['검토한 결과 공유', '만날 장소를 비교한 메모에서 보낼 문장과 파일을 골라 채널에 공유합니다.'],
        ['Share to a channel', 'Choose the text and file to share from a comparison of meeting places, then see them arrive in the channel.']),
      scene('workspace', 'doc-agent-workspace', ['작업 공간', '요청을 작업 공간으로 넘기고 에이전트가 정리한 메모와 변경 파일을 살펴봅니다.'],
        ['Agent workspace', 'Take a request into a workspace and inspect the note and changed file.']),
      scene('connect-agent', 'doc-agents', ['AI 연결', '에이전트 연결에서 Codex를 연결한 뒤 기본 플랫폼으로 고릅니다.'],
        ['Connect an AI', 'Connect Codex on your Mac, check its status and set it as the default platform.']),
    ],
  },
  {
    id: 'service-bots', ko: ['서비스 봇', '기능이 켜진 서버에서 채널에 둔 봇과 폰으로 받은 실행 요청을 확인하세요.'],
    en: ['Service bots', 'On servers with service bots enabled, see which bot is in a channel and review requests on your phone.'],
    scenes: [
      scene('service-bots', 'doc-service-bots', ['채널에 둔 봇', '채널 위의 봇 수를 선택해 이곳에 둔 서비스 봇을 확인합니다.'],
        ['Bots in a channel', 'Open the bot count in the channel header to see which service bots are placed there.']),
      scene('service-setup', 'doc-service-bots', ['폰에서 확인', '폰의 내 서비스 봇 목록에서 확인이 필요한 봇을 열고 PC 작업 요청을 검토합니다.'],
        ['Review on your phone', 'Open the bot that needs attention on your phone and review its request to work on the Mac.']),
    ],
  },
];

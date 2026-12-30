// Each entry describes the interaction and the visible outcome in the recording.
const scene = (id, doc, ko, en) => ({ id, doc, ko, en });
export const homeIntro = {
  ko: '각자의 Mac에서 쓰던 에이전트를 팀 채널에 연결하세요. 동료가 공유한 결과를 내 AI와 검토하고, 합의한 답으로 하던 일을 이어 가세요.',
  en: 'Bring the agents you use on your Mac into team chat. Review a teammate’s work with your own AI and take the decision back to the original task.',
};
export const landing = {
  ko: {
    headline: ['각자의 AI로,', '한 팀처럼.'],
    intro: ['동료가 공유한 결과를 내 Mac의 AI와 검토하고,', '팀이 내린 결정으로 작업을 이어 가는 메신저.'],
    demo: '협업 영상 보기', setup: '설치 방법', demoLabel: '결제 오류를 함께 해결하는 50초',
    chapters: ['검토 요청', '동료의 검토', '결정 반영'],
    narration: ['Sophia가 Codex와 중복 주문의 원인을 찾고 Daniel에게 검토를 요청해요.', 'Daniel이 Claude Code와 검토한 뒤 같은 주문 번호를 유지하기로 결정해요.', 'Sophia가 원래 Codex 작업에 결정을 반영하고 테스트 결과를 확인해요.'],
    sample: '가상 팀 Orbit의 앱 화면이에요. 에이전트 응답과 외부 서비스 알림은 시연용 예시예요.',
    allPlatforms: '전체 플랫폼 보기', platformTypes: ['앱에서 바로 사용', 'Mac 터미널에서 사용'],
    platformNotes: ['채널 옆 작업 공간에서 바로 요청하고 답을 받아요.', '터미널에서 직접 실행해요. 앱이 채널 자료를 보내지 않아요.'],
    platforms: '팀원마다 익숙한 도구를 그대로', platformLink: '에이전트 연결 방법',
    tour: '어떤 일이 궁금하세요?', tourBody: '보고 싶은 장면을 선택하면 실제 앱에서 어떻게 하는지 보여드려요.',
    handoff: '“개발 끝났어요” 다음엔요?',
    handoffClip: '완료한 작업과 검증할 내용을 함께 넘겨요. Daniel이 개발 메모를 열고 QA를 마치면 팀도 같은 채널에서 결과를 확인해요.',
    handoffLink: '단계별 작업 알아보기', phoneTitle: '자리를 비워도, 팀과 함께.',
    phoneBody: '채널을 읽고 답하는 데는 iPhone만 있으면 돼요. Mac이 온라인이면 에이전트와 서비스 봇의 승인 요청에도 답할 수 있어요.',
    faq: '시작하기 전에', support: '더 궁금한 점이 있나요?',
    answers: [
      ['팀원 모두 같은 AI를 사용해야 하나요?', '각자의 Mac에 설치하고 로그인한 에이전트를 연결하면 돼요. 한 사람이 Codex로 작업한 내용을 다른 사람이 Claude Code로 검토할 수 있어요. 제공자에 따라 별도 계정과 요금이 필요할 수 있어요.'],
      ['내 작업 파일도 팀원에게 보이나요?', '개인 작업 공간은 본인만 볼 수 있어요. 공유할 답변과 파일을 선택해 채널로 보내세요. 채널에서 봇을 부르면 답변은 해당 채널의 참여자도 읽을 수 있어요.'],
      ['내 메시지가 AI에 전달되나요?', '설정에서 플랫폼과 용도별 전송 범위를 정하고 철회할 수 있어요. 다른 사람이 내 글을 참고 자료로 사용하는 권한은 채널이나 다이렉트 메시지마다 따로 관리해요. 이미 보낸 자료는 회수할 수 없어요.'],
      ['회사 이메일로 바로 가입할 수 있나요?', '첫 회사 관리자는 앱 관리자의 승인을 받아요. 이후 같은 회사 도메인의 가입을 바로 허용할지는 회사 관리자가 정해요.'],
      ['자체 서버에서 운영할 수 있나요?', '네. MIT 라이선스로 공개된 서버와 앱 소스에서 시작할 수 있어요. 공식 배포 앱은 공식 서버에 연결돼요. 자체 운영 방법은 GitHub 설치 안내를 참고하세요.'],
    ],
    source: '팀의 첫 작업을 시작하세요.', sourceBody: 'Mac에서 동료를 초대하고, 채널에서 첫 질문을 나눠보세요.',
    sourceLink: 'GitHub에서 소스 보기', contribute: '기여 안내', example: '영상으로 보는 사용법',
  },
  en: {
    headline: ['Your AI agents.', 'One team.'],
    intro: ['Review a teammate’s work with the AI on your Mac.', 'Bring the decision back to the original task, right from team chat.'],
    demo: 'Watch demo', setup: 'Installation', demoLabel: 'Fix a checkout bug together in 50 seconds',
    chapters: ['Ask for review', 'Review together', 'Apply the decision'],
    narration: ['Sophia investigates duplicate orders with Codex and asks Daniel for a review.', 'Daniel checks with Claude Code and decides to keep the original order ID.', 'Sophia applies the decision in her original Codex session and checks the tests.'],
    sample: 'Recorded in the app with a fictional team, Orbit. Agent replies and external events are simulated.',
    allPlatforms: 'See all platforms', platformTypes: ['In the app', 'In a Mac terminal'],
    platformNotes: ['Send requests and get answers beside the channel.', 'Run these tools in a terminal. The app does not send them channel data.'],
    platforms: 'Keep the tools your team already uses', platformLink: 'Connect an agent',
    tour: 'What would you like to try?', tourBody: 'Pick a task to see each step in the app.',
    handoff: 'What happens after “fixed”?',
    handoffClip: 'Hand over the change and what to test. Daniel checks the developer’s note, runs QA and leaves the result in the same channel.',
    handoffLink: 'Explore handoffs', phoneTitle: 'Stay in the loop on iPhone.',
    phoneBody: 'Read and reply in channels with just your iPhone. When your Mac is online, you can also answer approval requests from your agents and service bots.',
    faq: 'Before you start', support: 'Have another question?',
    answers: [
      ['Does everyone need the same AI?', 'Connect the agents you already use on your own Mac. One teammate can work with Codex while another reviews with Claude Code. Providers may require a separate account or subscription.'],
      ['Can teammates see my work files?', 'Your personal work area is private. You choose which replies and files to post. When you mention a bot in a channel, other members can read its answer.'],
      ['Which messages can an agent use?', 'Manage and revoke sharing by platform and purpose in Settings. Decide separately in each channel or direct message whether others can use your posts as context. Data already sent cannot be recalled.'],
      ['Can I sign up with my work email?', 'The app administrator approves the first company administrator. That person decides whether others from the same company domain can join automatically.'],
      ['Can we run our own server?', 'Yes. The server and apps are available under the MIT license. The official app connects to the hosted service. See GitHub for self-hosting instructions.'],
    ],
    source: 'Start your first task together.', sourceBody: 'Invite a teammate on Mac and ask your first question in a channel.',
    sourceLink: 'View source on GitHub', contribute: 'Contribute', example: 'See it in action',
  },
};

export const homeScenes = [
  { id: 'agents', icon: 'panel', ko: '에이전트 협업', en: 'Teamwork', scenes: [
    scene('agents','doc-sharing',['답변 공유','개인 메모를 빼고 테스트 결과만 채널에 공유해요.'],['Share an answer','Remove a private note and post only the test results to the channel.']),
    scene('team-review','doc-agent-workspace',['동료에게 검토 요청','Sophia가 Codex로 조사한 중복 주문 문제를 Daniel이 Claude Code와 검토해요.'],['Ask a teammate','Daniel reviews a duplicate order issue with Claude Code after Sophia investigates it with Codex.']),
    scene('share','doc-agent-workspace',['결정 반영','동료가 남긴 결정을 원래 Codex 작업으로 가져와 재시도 결과를 확인해요.'],['Apply a decision','Take the decision back to the original Codex task and check the retry results.']),
    scene('team-flow','doc-agent-workspace',['개발에서 QA로',landing.ko.handoffClip],['Hand off to QA',landing.en.handoffClip]),
    scene('workspace','doc-agent-workspace',['모델과 강도 선택','채널 옆 작업 공간에서 플랫폼 이름을 누르고 모델과 추론 강도를 바꿔요.'],['Change the model','Open the platform control beside the channel and change the model and reasoning effort.']),
  ] },
  { id: 'bots', icon: 'hash', ko: '채널 속 봇', en: 'Bots', scenes: [
    scene('channel','doc-bot-chat',['채널 요약','출시 채널에서 @Nova에게 결정된 내용과 남은 질문을 정리해 달라고 해요.'],['Summarize a channel','Ask @Nova to summarize release decisions and open questions.']),
    scene('personal-bot','doc-personal-bots',['내 봇 연결','내 봇에 Codex를 연결해요. 동료가 @Nova를 부르면 내 Mac의 봇이 채널에 답해요.'],['Connect my bot','Connect Codex to your bot. When a teammate mentions @Nova, your bot replies in the channel.']),
    scene('service-bots','doc-service-bots',['빌드 알림','Mac에서 서비스 봇을 채널에 배치하고 빌드 결과가 도착하는 모습을 확인해요.'],['Build notifications','Add a service bot on Mac and watch the build report arrive in the channel.']),
  ] },
  { id: 'channel', icon: 'users', ko: '채널과 메시지', en: 'Team chat', scenes: [
    scene('poll','doc-polls',['투표','출시 시간을 투표에 부치고 팀원들이 선택한 시간을 확인해요.'],['Start a poll','Put the release time to a vote and see which time the team chose.']),
    scene('dm','doc-dms',['다이렉트 메시지','동료에게 받은 메시지를 읽고 개인적으로 답해요.'],['Direct messages','Read a message from a teammate and reply in private.']),
    scene('dm-thread','doc-messages',['스레드','질문이 올라온 메시지에서 바로 답글을 이어 가요.'],['Reply in a thread','Keep the answer with the message that started the discussion.']),
    scene('find-files','doc-messages',['링크 찾기','공유한 링크를 찾고 원래 메시지로 돌아가 앞뒤 내용을 확인해요.'],['Find a link','Locate a shared link and jump back to the original message for context.']),
    scene('game','doc-games',['주사위','채널에서 주사위 게임을 열고 다섯 명의 결과를 확인해요.'],['Roll the dice','Start a dice game in a channel and see the results for five players.']),
  ] },
  { id: 'home', icon: 'layout', ko: '시작하기', en: 'Getting started', scenes: [
    scene('connect-agent','doc-agents',['AI 연결','설정에서 Claude Code를 연결하고 기본 플랫폼으로 정해진 것을 확인해요.'],['Connect an agent','Connect Claude Code in Settings and see it become your default platform.']),
    scene('first-steps','doc-start',['회원가입','이메일 인증과 비밀번호 확인을 거쳐 처음 설정을 열어요. 계정에 따라 승인이 필요해요.'],['Create an account','Verify your email, confirm the password and open setup. Some accounts require approval.']),
    scene('team-workspace','doc-workspaces',['팀원 확인','워크스페이스 설정에서 팀원과 각자 맡은 역할을 확인해요.'],['View members','Open the workspace settings to see your teammates and their roles.']),
    scene('channel-create','doc-channels',['채널 만들기','함께 일할 사람을 초대하고 새 채널을 만들어요.'],['Create a channel','Choose your teammates and open a new channel together.']),
    scene('home-next','doc-channels',['동료 초대','출시 채널에 Emma를 초대하고 참여 메시지를 확인해요.'],['Invite someone','Invite Emma and see her join the release channel.']),
  ] },
  { id: 'iphone', icon: 'send', ko: 'iPhone', en: 'iPhone', scenes: [
    scene('home','doc-home',['한눈에 보기','채널, 다이렉트 메시지, 에이전트, 서비스 봇을 오가며 새 메시지와 진행 중인 작업을 확인하고, 왼쪽 목록에서 달력과 메모를 찾아요.'],['See what’s new','Move between channels, direct messages, agents and service bots to see new messages and tasks in progress. Open the list on the left to find your calendar and notes.']),
    scene('phone-thread','doc-messages',['답글 보내기','출시 채널에서 스레드를 열고 오후 4시 배포 일정에 답해요.'],['Reply on iPhone','Open a release thread and reply about the 4 PM deployment.']),
    scene('orbit-phone-task','doc-agent-workspace',['작업 승인','Mac이 요청한 변경을 검토하고 이번만 승인한 뒤 결과를 확인해요.'],['Review a change','Check a change requested by your Mac, approve it once and read the result.']),
  ] },
];

export const documentationTagline = 'Start with a conversation. Take it further together.';

export const documentation = {
  ko: {
    labels: {
      directory: '사용 문서', related: '관련 문서', adjacent: '이전·다음 문서',
      previous: '이전 문서', next: '다음 문서', updates: '변경 내역',
      download: 'Mac 설치 안내', releases: 'Mac 릴리스', latestRelease: '최신 릴리스 보기',
    },
    groups: ['처음 시작하기', '대화와 협업', '에이전트와 봇', '도움과 안전'],
    releaseDescription: '최신 버전은 GitHub 릴리스에서 확인할 수 있어요. 아래에는 이전 Mac 버전의 변경 사항을 모았어요.',
    overview: {
      title: 'Oh! About이란?',
      description: '각자 Mac에서 쓰는 에이전트로 동료의 결과를 검토하고 이어서 일할 수 있는 팀 메신저예요.',
      sections: [
        ['team', '무엇을 할 수 있나요?', [
          '개발자가 수정한 내용을 채널에 공유하면 QA 담당자는 자신의 작업 공간에서 그 내용을 검토할 수 있어요. 동료와 합의한 답은 원래 질문에 남고, 질문한 사람은 그 결정으로 기존 작업을 이어갈 수 있어요.',
          '가벼운 질문은 채널이나 다이렉트 메시지에서 @로 봇을 불러 물어보세요. 작업 공간에서 조사한 내용은 필요한 답과 파일만 골라 공유할 수 있어요.',
        ]],
        ['first-step', '처음이라면', [
          '동료 한 명과 채널을 만들어 검토할 일 한 가지를 올려 보세요. 혼자 시작할 때는 에이전트에서 첫 개인 작업을 열어요.',
        ]],
      ],
      links: [['doc-agent-workspace', '동료와 검토하기'], ['doc-start', '설치와 첫 시작'], ['doc-home', '홈 둘러보기'], ['doc-agents', '내 에이전트 연결하기']],
    },
    'doc-start': {
      title: '설치와 첫 시작',
      description: '앱을 설치하고, 가입부터 첫 메시지까지 순서대로 진행해요.',
      sections: [
        ['install', 'Mac 앱 설치하기', [
          'Apple Silicon Mac과 macOS 13 Ventura 이상이 필요해요. Mac 설치 안내에서 최신 배포 파일을 내려받고, OhAbout을 응용 프로그램 폴더로 끌어다 놓은 뒤 그곳에서 열어요.',
        ]],
        ['join', '초대 수락과 가입', [
          '계정 승인과 채널 초대는 별개예요. 로그인한 뒤 초대받은 채널이 보이지 않으면 초대를 보낸 사람에게 이용 권한을 확인해 주세요.',
        ], [
          '팀에서 받은 초대 링크가 있다면 먼저 열어 초대받은 곳을 확인해요.',
          '앱 로그인 화면에서 가입 신청 또는 가입하기를 고르고 이름, 이메일, 비밀번호를 입력해요.',
          '첫 회사 관리자는 앱 관리자가 승인해요. 이후 회사 관리자가 바로 가입을 허용하면 같은 도메인의 회사 이메일 인증만으로 가입할 수 있어요. 메일로 받은 인증번호를 앱에 입력해요. 승인 대기로 표시되면 승인이 끝난 뒤 로그인해요.',
        ]],
        ['personal-task', '혼자 작업 시작하기', [
          '초대받은 채널이 없어도 시작할 수 있어요. 처음 설정을 마치고 시작 목록에서 첫 개인 작업 열기를 선택해요. 에이전트가 없다면 먼저 설정에서 연결해 주세요.',
        ]],
        ['first-message', '첫 메시지 보내기', [
          '한 사람과 이야기하려면 왼쪽의 다이렉트 메시지를 열어요.',
        ], [
          '앱에 로그인하고 왼쪽 위에서 초대받은 워크스페이스로 전환해요.',
          '왼쪽에서 채널을 열고 목록에서 참여 중인 채널을 선택해요.',
          '아래 입력란에 인사를 쓰고 전송해요. 메시지가 열린 채널에 올라왔는지 확인해요.',
        ]],
      ],
      links: [['install', 'Mac 설치 안내'], ['doc-workspaces', '워크스페이스 찾기'], ['doc-contact', '가입 문의']],
    },
    'doc-home': {
      title: '홈과 알림',
      description: '새 메시지와 응답을 기다리는 작업, 처리하거나 읽을 알림을 확인해요.',
      sections: [
        ['home', '홈에서 이어서 보기', [
          'Mac 홈에서 답을 기다리는 작업, 나에게 온 질문, 안 읽은 메시지와 오늘 끝난 작업을 확인해요. 아래에는 내 메모와 최근 작업이 있어요.',
        ], [
          '왼쪽 아이콘 막대에서 홈을 열어요.',
          '안 읽은 것에서 채널이나 다이렉트 메시지를 열어 메시지를 읽어요. 작업을 계속하려면 에이전트에서 해당 작업을 열어요. 새 작업은 왼쪽의 에이전트에서 시작할 수 있어요.',
        ]],
        ['notifications', '알림에서 메시지나 작업 열기', [
          '앱 아이콘의 배지와 macOS 알림은 읽지 않은 항목과 기기의 알림 설정에 따라 달라질 수 있어요.',
        ], [
          'Mac 화면 오른쪽 위의 종 모양 알림을 열어요.',
          '알림에서 내 차례, 새 답글이 달린 스레드나 새 답변이 온 작업을 열어요.',
          '내 차례에서 승인이나 응답을 기다리는 항목을 열고, 내용을 확인한 뒤 답해요.',
        ]],
      ],
      links: [['doc-start', '설치와 가입'], ['doc-agent-workspace', '에이전트 작업 시작하기']],
    },
    'doc-workspaces': {
      title: '워크스페이스',
      description: '워크스페이스는 같이 이야기할 사람과 채널을 묶어 두는 곳이에요.',
      sections: [
        ['find', '워크스페이스 고르기', [
          '왼쪽 위 워크스페이스 아이콘을 누르면 내 워크스페이스 목록이 열려요. 이름을 골라 이동하세요. 예상한 채널이 없다면 선택한 워크스페이스부터 확인해요.',
        ]],
        ['create', '워크스페이스 만들기', [
          '워크스페이스 만들기는 조직 관리자에게 표시돼요. 이미 관리하는 워크스페이스 아래에 공간을 만들려면 해당 이름 옆의 +를 사용해요.',
        ], [
          '왼쪽 위 워크스페이스 메뉴에서 워크스페이스 만들기를 눌러요.',
          '이름을 적고, 필요하면 설명을 입력해요. 이미 가입한 사람은 초기 구성원에서 이름이나 이메일로 검색해 추가해요.',
          '만들기를 눌러요. 워크스페이스 목록에서 새 이름을 골라 채널과 구성원을 확인해요.',
        ]],
        ['members', '구성원과 관리자 관리하기', [
          '워크스페이스 관리자는 이미 가입한 사람을 추가할 수 있어요. 관리자가 한 명 이상 남아 있어야 하므로 마지막 관리자를 변경하려면 다른 구성원을 먼저 관리자로 지정해요.',
        ], [
          '워크스페이스 메뉴에서 워크스페이스 설정·구성원 관리를 열어요. 구성원 보기만 표시되면 목록을 읽을 수 있어요.',
          '가입한 사람 검색해서 추가를 누르고 이름이나 이메일을 찾은 뒤 추가를 선택해요.',
          '다른 구성원에게 관리 권한을 주려면 목록에서 관리자로 지정을 선택해요. 같은 곳에서 관리자 해제나 내보내기로 권한과 참여를 관리해요.',
        ]],
        ['invite', '초대와 접근 범위', [
          '아직 워크스페이스에 없는 사람을 이메일로 초대하는 링크는 해당 워크스페이스 관리자가 발급해요. 지정한 이메일로만 참여할 수 있으며, 워크스페이스에 들어온 뒤에도 채널별로 참여 범위가 정해져요.',
        ], [
          '처음 참여할 채널의 메뉴에서 사람 초대를 열고 초대 링크를 골라요.',
          '받는 사람 이메일을 입력하고 초대 링크 만들기를 눌러요. 목록에서 링크를 복사해 초대할 사람에게 전달해요.',
          '받은 사람이 가입과 초대 절차를 마치면 워크스페이스와 채널의 구성원 목록에서 참여 여부를 확인해요.',
        ]],
      ],
      links: [['doc-channels', '채널에서 대화하기'], ['doc-agent-workspace', '내 Mac의 작업 공간']],
    },
    'doc-channels': {
      title: '채널',
      description: '채널에서 한 주제에 관한 메시지, 스레드, 파일을 함께 다뤄요.',
      sections: [
        ['create', '채널 만들기', [
          'Mac 앱에서 만드는 새 채널은 비공개예요. 같은 워크스페이스에 있는 사람도 해당 채널에 초대받아 참여해요.',
        ], [
          '왼쪽에서 워크스페이스를 고르고 채널 목록에서 채널 만들기를 눌러요.',
          '함께할 사람을 검색해 고르고, 채널 이름을 입력해요. 사람은 나중에 초대할 수 있어요.',
          '진행 방식을 정해요. 설명이나 다른 워크스페이스를 지정하려면 설정 더 보기를 열어요.',
          '만들기를 누르고 새 채널에 첫 메시지를 보내요.',
        ]],
        ['invite', '나중에 사람 더 초대하기', [
          '이메일을 지정해 만든 링크는 같은 이메일을 쓰는 사람만 수락할 수 있어요. 아직 사용하지 않은 링크는 발급 목록에서 회수할 수 있어요.',
        ], [
          '채널 메뉴에서 사람 초대를 열어요.',
          '워크스페이스에 가입한 사람이라면 사람 검색에서 이름을 찾아 초대를 눌러요.',
          '이메일로 초대할 때는 초대 링크에서 받는 사람 이메일을 입력해 링크를 발급하고 복사해요.',
          '구성원 목록에서 초대한 사람이 참여했는지 확인해요.',
        ]],
        ['conversation', '첫 메시지 보내기', [
          '채널 목록에서 참여 중인 채널을 열어 메시지를 보내요. 특정 메시지에 이어 이야기할 때는 답글을 열어 맥락을 남기고, 전에 받은 자료는 채널의 파일·링크 메뉴에서 찾아보세요.',
          '모두가 함께 알아야 할 내용은 채널에, 특정 동료와 이어갈 이야기는 다이렉트 메시지에 보내세요.',
        ]],
        ['mention', '봇에게 요약 요청하기', [
          '메시지 입력란에 @를 입력하고 목록에 보이는 봇을 골라요. “지금까지 나온 일정 후보와 각각 가능한 사람을 정리해 줘”처럼 필요한 결과를 구체적으로 적어 보세요.',
          '함께 이야기한 내용을 바탕으로 후보를 요약하거나 비교를 부탁할 수 있어요. 답을 읽고 그 자리에서 이어 질문하거나, 여러 사람이 고를 수 있게 투표를 열어 보세요.',
        ]],
      ],
      links: [['doc-dms', '한 사람에게 메시지 보내기'], ['doc-messages', '스레드, 파일과 검색'], ['doc-bot-chat', '메시지에서 봇 활용하기']],
    },
    'doc-dms': {
      title: '다이렉트 메시지',
      description: '한 사람과 바로 이야기하고, 필요할 때 허용된 봇을 불러요.',
      sections: [
        ['start', '다이렉트 메시지 보내기', [
          '전에 메시지를 주고받은 사람은 다이렉트 메시지 목록에서 다시 선택할 수 있어요.',
        ], [
          '왼쪽의 다이렉트 메시지에서 ‘새 다이렉트 메시지’를 선택하고 상대 이름을 검색해요. 상대의 프로필에서 메시지 보내기를 눌러 시작할 수도 있어요.',
          '받는 사람을 확인하고 메시지를 입력하거나 파일을 첨부해요.',
          '전송한 뒤 상대와 주고받은 메시지와 첨부가 표시되는지 확인해요.',
        ]],
        ['agent', '다이렉트 메시지에서 봇 부르기', [
          '입력란에 @를 입력했을 때 목록에 보이는 봇만 부를 수 있어요. 확인해야 할 내용을 묻거나, 앞서 나눈 메시지를 정리해 달라고 부탁하세요.',
          '다이렉트 메시지에서 정리한 결과를 다른 곳에 공유하려면 받는 곳과 첨부 파일을 다시 확인하세요.',
        ]],
      ],
      links: [['doc-personal-bots', '개인 봇'], ['doc-sharing', '받는 곳과 보낼 파일 확인하기']],
    },
    'doc-messages': {
      title: '스레드, 파일과 검색',
      description: '한 메시지에서 대화를 이어가고, 앞서 나눈 말이나 자료를 다시 찾아요.',
      sections: [
        ['threads', '메시지에 답글 달기', [
          '스레드에서는 처음 메시지와 그에 달린 답글을 함께 읽을 수 있어요.',
        ], [
          '채널이나 다이렉트 메시지에서 이어가고 싶은 메시지를 찾아요.',
          '메시지의 답글을 선택해 스레드를 열어요.',
          '스레드 입력란에 답을 보내고 원래 메시지 아래에 표시되는지 확인해요.',
        ]],
        ['files', '공유한 자료 찾기', [
          '메시지 내용은 Mac에서 ⌘K로 검색을 열어 찾을 수 있어요. 특정 파일이나 주소가 필요하면 파일을 공유한 채널이나 다이렉트 메시지의 파일·링크를 여는 편이 빨라요.',
        ], [
          'Mac에서 다이렉트 메시지 오른쪽 위의 옆 칸을 열고 다이렉트 메시지 정보에서 파일·링크를 펼쳐요.',
          '파일과 링크가 모두 여덟 개 이하면 목록에서 바로 골라요. 아홉 개부터는 검색란에 파일 이름, 링크 주소, 보낸 사람 이름 중 하나를 입력할 수 있어요.',
          '파일 이름을 눌러 내용을 확인하거나, 항목 옆의 메시지로 이동을 눌러 파일을 공유한 원본 메시지를 읽어요.',
        ]],
      ],
      links: [['doc-channels', '채널에서 대화하기'], ['doc-dms', '다이렉트 메시지 보내기']],
    },
    'doc-bot-chat': {
      title: '메시지에서 봇 활용하기',
      description: '지금까지 나온 이야기의 요점을 정리하거나, 다음에 무엇을 할지 함께 찾아요.',
      sections: [
        ['mention', '@로 봇 부르기', [
          '동료가 채널에 연결한 개인 봇을 @로 부를 수 있어요. 답을 보내려면 동료의 Mac에서 앱과 에이전트가 연결돼 있어야 해요. 서비스 봇은 Mac에서 채널에 배치하고 멘션을 켠 경우에만 목록에 나타나요.',
        ], [
          '채널 또는 다이렉트 메시지의 입력란에 @를 입력하고 목록에서 봇을 선택해요.',
          '“오늘 결정과 남은 이슈를 정리해 줘”처럼 결과와 범위를 적어요. 처음 요청할 때는 자료를 받을 플랫폼과 전송 범위를 확인한 뒤 허용해요.',
          '멘션을 보낸 곳에서 답변을 확인해요. 빠진 조건이 있다면 봇을 다시 선택해 무엇을 더 살펴볼지 알려 줘요.',
        ]],
        ['catch-up', '안 읽은 메시지 요약하기', [
          'Mac에서 내 봇을 사용하는 채널에 안 읽은 메시지가 10개 이상이면 놓친 내용 요약이 표시될 수 있어요. 요약에는 해당 플랫폼에 참고 자료로 보내도록 허용한 작성자의 글만 포함돼요.',
        ], [
          '안 읽은 메시지가 있는 채널을 열고 상단 안내의 요약을 눌러요.',
          '작업 공간에서 요약과 원래 메시지를 확인해요. 함께 알아야 할 내용이 있으면 보낼 답만 골라 공유해요.',
        ]],
      ],
      links: [['doc-personal-bots', '개인 봇 설정'], ['doc-service-bots', '채널에 서비스 봇 연결하기'], ['doc-sharing', '정리한 답 공유하기']],
    },
    'doc-agents': {
      title: '에이전트 연결',
      description: 'Mac에 설치한 에이전트로 개인 작업을 시작하고, 채널에서 동료의 질문에 답할 내 봇을 선택해요.',
      sections: [
        ['connect', 'Mac에 설치하고 앱에 연결하기', [
          'Oh! About은 이 Mac의 명령줄 도구(CLI)와 그 도구에 로그인한 계정을 사용해요. 앱에서 연결을 등록하는 단계와 제공자에 로그인하는 단계를 차례로 확인해 주세요.',
        ], [
          'Mac에서 ⌘와 쉼표를 함께 눌러 설정을 열고 에이전트를 선택해요. 이름, 실행 명령이나 만든 곳을 검색하면 필요한 플랫폼을 찾을 수 있어요.',
          '에이전트 오른쪽의 ⋯에서 설치·사용 안내 열기를 선택해요. 제공자 안내에 따라 CLI를 설치하고 Mac의 터미널에서 로그인해요. Codex는 codex login, Kiro는 kiro-cli login을 사용해요.',
          '앱으로 돌아와 다시 확인을 누르고 원하는 에이전트 옆의 연결을 눌러요. 설치된 대화형 에이전트를 함께 연결하려면 모두 연결을 사용해요.',
          '로그인 필요가 표시되면 로그인 버튼을 눌러요. 이미 연결한 ACP 에이전트는 ⋯에도 로그인이 있어요. 터미널에서 로그인을 마치고 앱으로 돌아와 상태를 다시 확인해요.',
        ]],
        ['acp', 'ACP 에이전트 고르기', [
          'ACP는 앱과 에이전트가 메시지를 주고받는 규약이에요. Kiro와 Gemini CLI처럼 대화형으로 연결된 ACP 에이전트는 Oh! About 작업 화면에서 메시지와 답변을 주고받아요. 앱이 목록의 실행 명령과 ACP 인자를 사용해요. 터미널로 여는 에이전트는 작업 폴더의 터미널 탭에서 CLI로 사용해요.',
          '현재 플랫폼 44개 중 22개는 앱 안에서 요청을 보내고 답을 받을 수 있어요. 나머지 22개는 Mac 터미널에서 직접 사용하며 앱이 채널 자료를 전송하지 않아요.',
          'ACP는 먼저 실행 파일을 감지해요. 사용 가능이 표시되어도 모델 목록을 받거나 첫 작업을 열 때 제공자가 로그인을 요구할 수 있어요.',
        ]],
        ['defaults', '기본 플랫폼과 먼저 열 작업 정하기', [
          '기본 플랫폼은 새 작업과 새 채널, 다이렉트 메시지의 내 봇에 쓰여요. 메시지 입력란의 플랫폼 이름을 누르면 그곳에서 사용할 봇의 플랫폼과 모델을 따로 선택할 수 있어요.',
        ], [
          '설정 › 에이전트의 기본 플랫폼에서 연결된 대화형 에이전트를 골라요. 에이전트의 ⋯ 메뉴에서도 기본 플랫폼을 정할 수 있어요.',
          '자주 쓰는 폴더가 있다면 기본 작업 폴더의 폴더 선택에서 지정해요. 개별 작업을 열 때 다른 폴더를 고를 수 있어요.',
          '왼쪽의 에이전트에서 새 작업을 열어 에이전트와 작업 폴더를 고르고 작업 시작을 눌러요. 처음이라면 빈 폴더에서 “이 폴더를 바꾸지 말고, 어떤 작업을 도와줄 수 있는지 알려 줘”라고 보내 응답을 확인해요.',
        ]],
        ['options', '모델과 승인 방식 고르기', [
          '연결한 에이전트의 줄을 펼치면 기본 모델, 기본 승인 방식과 에이전트가 제공한 설정을 정할 수 있어요. ACP는 제공자가 목록을 알려 주는 경우에만 선택 항목이 표시돼요. 목록을 받는 중이거나 제공자가 항목을 알려 주지 않으면 에이전트 기본값으로 시작할 수 있어요.',
          'ACP의 매번 묻기는 에이전트가 요청할 때 승인 카드를 표시해요. 편집 자동 수락은 경로가 확인된 작업 폴더 안의 읽기·검색·편집을 자동으로 허용해요. 명령 실행이나 폴더 밖 접근은 물어요. 모든 권한 건너뛰기는 확인을 거쳐 권한 요청 대부분을 허용해요. 어느 방식에서든 비밀 파일, 보호 파일, 모드 변경에 대한 요청이 오면 앱이 확인을 받아요.',
          '에이전트 자체의 자동 실행 모드에서는 승인 요청이 오지 않은 작업도 실행될 수 있어요. 처음에는 매번 묻기를 고르고, 에이전트가 ‘대화만’ 또는 ‘계획 모드’를 제공하는지 확인해요. 개별 에이전트 작업에서 선택한 설정은 그 작업에만 적용돼요.',
        ]],
        ['share-bot', '개인 작업과 봇 호출', [
          '개인 작업에서 조사한 내용은 답변과 파일을 골라 채널이나 다이렉트 메시지에 공유해요. 채널에서 동료가 부를 봇은 메시지 입력란의 플랫폼 이름을 눌러 선택해요.',
          '봇 호출을 받으려면 연결한 Mac에서 앱이 온라인이어야 해요. 다른 사람의 호출 전에 확인을 요청받으면 앱의 설정에서 봇의 안전 실행 상태를 확인하세요. 해당 에이전트 옆에서 안전 실행 확인을 다시 실행할 수 있어요.',
        ]],
      ],
      links: [['doc-personal-bots', '개인 봇 설정'], ['doc-agent-workspace', '작업 공간에서 이어가기'], ['doc-troubleshooting', '에이전트 연결 문제 해결']],
    },
    'doc-personal-bots': {
      title: '개인 봇',
      description: '동료가 @로 내 봇을 부르면 내 Mac의 에이전트가 같은 채널이나 다이렉트 메시지에서 답해요.',
      sections: [
        ['settings', '별칭과 플랫폼 정하기', [
          '요청을 받으려면 연결한 Mac에서 앱이 실행 중이고 앱이 온라인이어야 해요.',
        ], [
          'Mac의 설정 › 봇에서 별칭을 정해요. 비워 두면 기본 이름으로 표시돼요.',
          '봇을 사용할 채널이나 다이렉트 메시지를 열고 입력란 아래 내 봇 또는 봇 사용 안 함을 눌러요.',
          '연결된 플랫폼을 선택해요. 기본 따르기를 선택하면 기본 플랫폼을 사용하고, 사용 안 함을 선택하면 이곳에서 내 봇이 답하지 않아요.',
          '동료가 @를 입력해 내 봇을 선택하고 질문을 보내면 그 메시지 아래에 봇의 답이 표시돼요.',
        ]],
        ['requests', '다른 사람이 요청하면', [
          '예를 들어 QA 담당자가 “결제 화면 변경 사항을 고객에게 두 문장으로 알려 줘”라고 보내면 봇이 같은 채널에 안내 문구를 써요. 내용을 검토한 뒤 필요한 부분만 사용해요.',
        ]],
      ],
      links: [['doc-agents', 'Mac의 에이전트 연결'], ['doc-service-bots', '서비스 봇 알아보기'], ['doc-privacy', '에이전트가 받는 내용']],
    },
    'doc-service-bots': {
      title: '서비스 봇',
      description: '내 Mac에서 실행할 봇을 만들고, 채널이나 다이렉트 메시지에 두고, 누가 부를 수 있는지 정해요.',
      sections: [
        ['availability', '서비스 봇이 보이지 않을 때', [
          '서비스 봇 v2는 기본적으로 꺼져 있어요. 서버 관리자가 기능을 켜고 이 기능을 지원하는 앱으로 접속하면 Mac 왼쪽 막대에 서비스 봇이 표시돼요. 외부 서비스 연결은 관리자가 별도로 활성화해야 해요.',
        ]],
        ['create', '실행할 Mac에서 만들기', [
          '새 봇은 주인만 부를 수 있어요. 에이전트가 필요한 작업은 실행할 Mac에 에이전트를 먼저 연결하세요.',
        ], [
          '서비스 봇 화면에서 새 서비스 봇을 열고 처음부터 또는 템플릿에서를 선택해요.',
          '봇 이름과 핸들을 입력하고 실행할 플랫폼과 Mac을 확인한 뒤 만들기를 눌러요. 템플릿의 예약이나 웹훅 트리거는 내용을 확인한 후 켜요.',
        ]],
        ['placement', '봇을 두고 호출 범위 정하기', [
          'Mac에서 참여한 채널이나 다이렉트 메시지를 열어요. 상단의 서비스 봇 아이콘을 누르고 내 봇을 선택해 배치하세요. 한 곳에 둘 수 있는 내 봇은 하나예요. 같은 화면에서 바꾸거나 뺄 수도 있어요.',
          '봇 설정에서 나만, 이 봇을 둔 곳의 구성원, 선택한 사람 중 하나를 선택해요. 멘션으로 부르기도 켜야 @로 요청할 수 있어요. 앱이 실행할 플랫폼을 확인할 수 없으면 전송되지 않아요.',
        ]],
        ['review', '실행 결과와 승인 요청 확인하기', [
          'Mac 왼쪽의 서비스 봇에서 봇을 열어 진행 중인 작업과 최근 결과를 확인해요. 예를 들어 빌드 알림을 채널에 연결하면 외부에서 받은 테스트 결과가 그 채널에 올라와요. 실행 Mac이 오프라인이면 대기하거나 만료될 수 있어요.',
          '폰의 에이전트 탭에는 서비스 봇 관리 화면이 없어요. iPhone에서는 채널이나 다이렉트 메시지에 올라온 진행 상태와 결과를 읽을 수 있어요. 봇 생성, 연결 설정, 트리거 편집과 실행 승인은 Mac에서 해요.',
        ]],
        ['earlier-bots', '이전 버전에서 보낸 메시지', [
          '이전 방식의 봇이 보낸 메시지는 기존 채널에 남고 글쓴이 옆에 ‘옛 서비스 봇’이 표시돼요. 이전 봇의 토큰과 중계 방식은 종료되었어요. 계속 사용할 자동화는 새 서비스 봇에서 설정하세요.',
        ]],
      ],
      links: [['doc-personal-bots', '개인 봇 설정'], ['doc-privacy', '서비스 봇 접근 범위'], ['doc-contact', '서비스 봇 문의']],
    },
    'doc-activities': {
      title: '게임과 투표',
      description: '채널 안에서 의견을 모으고, 함께 게임을 해요.',
      sections: [
        ['poll', '투표 올리기', [
          '여러 사람이 고를 수 있도록 질문과 선택지를 채널에 올려요. 투표 문서에서 직접 만들거나 봇과 함께 준비하는 법을 확인할 수 있어요.',
        ]],
        ['games', '게임 시작하기', [
          '이야기를 나누다가 돌림판을 열거나 참가자를 모을 수 있어요. 게임 문서는 종류를 고르는 곳과 함께 참여하는 과정을 안내해요.',
        ]],
      ],
      links: [['doc-games', '채널에서 게임 시작하기'], ['doc-polls', '투표 열고 마감하기']],
    },
    'doc-games': {
      title: '게임',
      description: '채널에서 돌림판을 돌리거나, 함께할 사람을 모아 게임을 해요.',
      sections: [
        ['create', '게임 고르고 올리기', [
          '종류에 따라 결과가 바로 나오거나 상대가 수락하거나 참가한 뒤 시작해요. 에이전트 심판이 필요한 게임은 판정 자료를 보낼 동의가 없으면 해당 판정을 보류해요.',
        ], [
          '채널 입력란 옆에 있는 +에서 게임을 열어요. 채널 입력란에서 /게임을 써도 고르기 창을 열 수 있어요.',
          '돌림판을 고른 경우 후보를 직접 적거나 사람을 고르고 돌리기를 눌러요. 참가자가 필요한 게임은 모집 올리기 또는 도전 올리기를 눌러요.',
          '게임을 시작한 곳의 카드에서 진행 상황을 봐요. 참가하는 사람도 카드에서 지금 할 수 있는 동작을 확인해요.',
        ]],
        ['dice', '둘이서 주사위 굴리기', [
          '가장 높은 사람을 고르도록 시작하면 큰 수가 이겨요. 동점이면 카드에 표시된 참가자끼리 한 번 더 굴려요.',
        ], [
          '채널의 + 메뉴에서 게임을 연 뒤 주사위를 골라요.',
          '참가 방식을 모집해서 시작으로 두고 모집 올리기를 눌러요.',
          '함께할 사람이 모집 카드에서 참가를 누르면, 모집한 사람이 카드에서 게임을 시작해요.',
          '각자 카드에서 굴리기를 눌러요. 각자의 눈과 최종 결과가 같은 카드에 표시돼요.',
        ]],
        ['suggestion', '봇에게 사다리 제안 부탁하기', [
          '채널에서 개인 봇을 @로 골라 참여할 사람과 사다리 항목을 알려 주세요. 제안 카드가 미리보기로 보이면 항목을 확인하고 올려요. 바로 게시됐으면 채널의 게임 카드를 확인해요.',
          '게임의 움직임이나 입력 일부는 진행을 위해 서비스에서 처리돼요. 민감한 내용은 메시지로 나눠 주세요.',
        ]],
      ],
      links: [['doc-polls', '선택지에 투표하기'], ['doc-bot-chat', '메시지에서 봇 부르기'], ['doc-privacy', '메시지와 게임 데이터 보호']],
    },
    'doc-polls': {
      title: '투표',
      description: '채널의 질문에 의견을 모아 어느 선택에 표가 모였는지 봐요.',
      sections: [
        ['create', '투표 올리고 마감하기', [
          '마감 시간을 정하면 해당 시각에 투표가 닫혀요. 작성자는 카드에서 마감하기를 눌러 먼저 마감할 수 있어요.',
        ], [
          '채널 입력란 옆에 있는 +에서 투표 만들기를 눌러요.',
          '질문과 선택지를 두 개 이상 쓰고, 여러 선택을 받을지 또는 마감 시간을 둘지 정해요.',
          '투표 올리기를 눌러요. 채널 구성원은 게시된 카드에서 선택지를 눌러 표를 내요.',
          '투표 카드에서 선택지별 득표와 참여 인원을 확인해요.',
        ]],
        ['suggestion', '함께 이야기한 후보로 투표하기', [
          '채널의 개인 봇을 @로 고르고, 함께 이야기한 후보를 투표로 만들어 달라고 요청해요. 제안이 미리보기로 나타나면 질문과 선택지를 확인한 뒤 올려요. 바로 게시됐으면 채널에서 투표 카드를 확인해요.',
        ]],
      ],
      links: [['doc-games', '함께 게임하기'], ['doc-bot-chat', '메시지에서 봇 부르기']],
    },
    'doc-agent-workspace': {
      title: '에이전트 작업 공간',
      description: '내 Mac의 에이전트와 자료를 살펴보고, 함께 나눈 이야기를 이어가요.',
      sections: [
        ['private-task', '나만 보는 작업 열기', [
          '작업 중에 도구가 파일에 접근하거나 변경할 수 있으므로 사용 범위와 승인 요청을 확인하세요. 작업 결과는 보낼 내용을 선택하기 전까지 작업 공간에 남아요.',
        ], [
          '왼쪽의 에이전트에서 새 작업을 열어요. 채널이나 다이렉트 메시지에서 시작할 때는 그곳의 작업 공간을 열어요.',
          '연결한 에이전트와 작업 폴더를 확인하고, 필요한 참고 파일을 추가해요.',
          '알아보고 싶은 내용을 보내고, 도구 사용이나 파일 변경을 요청받으면 작업에 필요한 범위인지 확인해요.',
        ]],
        ['team-flow', '개발 결과를 QA에 넘기기', [
          '작업 흐름을 사용하는 채널에서만 단계별 제안을 받을 수 있어요. 각자 실행할 Mac에서 에이전트를 연결하고 채널의 진행 현황에서 참여 설정을 확인해요.',
        ], [
          '채널에 목표와 참고할 자료를 올리고 개발과 QA 단계를 설정해요. 각 단계의 담당 역할과 구성원을 확인해요.',
          '개발 담당자가 작업 결과를 검토해 공유하고 QA 단계로 넘겨요. QA 담당자의 에이전트가 기획과 앞 단계의 결과를 참고해 검증할 일을 제안해요.',
          'QA 담당자가 제안을 검토하고 할 일을 확정해요. 시작을 누르면 자기 작업 공간에서 진행돼요. 정책이 모호하면 결정 요청을 보내세요.',
          '진행 현황에서 답을 기다리는 항목을 확인해요. 담당자가 결과를 승인해 채널에 공유하고 다음 단계로 넘겨요.',
        ]],
        ['channel-work', '채널 자료로 협업 시작하기', [
          '담당자가 작업 공간 열기를 누르면 개인 플랫폼 세션이 열려요. 기능 개발이나 이슈 처리 채널에 목표·링크·Markdown이 있으면 내 역할에 맞는 첫 작업을 시작해요. 기존 세션을 연결해 진행한 일부터 이어갈 수도 있어요.',
          '동료의 판단이 필요하면 결정 요청에 보낼 내용과 담당자를 확인해요. 상대는 내 작업 공간에서 검토를 선택해 답을 작성해요. 논의를 계속하려면 답변만 보내기를, 합의한 내용이라면 이 답으로 결정을 눌러 원래 질문에 남겨요. 결정이 기록되면 요청한 사람은 결정을 반영해 이어가기를 눌러 다음 작업을 진행해요.',
        ]],
        ['continue', '메시지로 받은 요청 이어가기', [
          '요청 아래 넘기기 카드가 보이면 원래 메시지를 읽고 요청을 가져올지 선택해요. 이어받은 내용과 자료가 맞는지 확인한 다음 내 에이전트와 정리해요.',
        ]],
      ],
      links: [['doc-agents', '에이전트 연결'], ['doc-sharing', '정리한 답을 요청한 사람에게 보내기']],
    },
    'doc-sharing': {
      title: '요청 이어받기와 결과 공유',
      description: '에이전트가 정리한 내용에서 보낼 문장과 파일을 골라요.',
      sections: [
        ['handoff', '요청을 작업 공간으로 가져오기', [
          '결과는 원래 요청 카드에 답글로 표시돼요. 요청한 사람도 그곳에서 확인할 수 있어요.',
        ], [
          '메시지로 받은 요청을 읽고 카드의 넘기기를 선택해요.',
          '작업 공간에서 이어받은 요청과 자료를 확인하고 결과를 준비해요.',
          '채널에 공유 또는 다이렉트 메시지에 공유를 선택해 요청 카드에 답을 보내요.',
        ]],
        ['review', '받는 곳과 첨부 파일 확인하기', [
          '홈에서 만든 결과는 보낼 곳을 직접 고를 수 있어요. 선택한 문장과 파일만 공유돼요.',
        ], [
          '보내려는 에이전트 답변에서 공유를 열어요.',
          '에이전트 답변 공유 창에서 대상 채널 이름이나 사람 이름을 검색해 골라요.',
          '받는 곳과 보낼 문장을 다시 읽고, 함께 보낼 파일을 고른 뒤 전송해요.',
          '전송 결과를 확인한 후 보낸 채널이나 다이렉트 메시지를 열어 상대에게 보일 메시지와 첨부를 확인해요.',
        ]],
      ],
      links: [['doc-agent-workspace', '에이전트 작업 공간'], ['doc-privacy', '보내기 전 확인할 사항']],
    },
    'doc-privacy': {
      title: '개인정보와 작업 범위',
      description: '메시지 보호와 에이전트·서비스 봇이 접근하는 범위를 이해해요.',
      sections: [
        ['messages', '메시지와 파일 보호', [
          '채널과 다이렉트 메시지의 메시지 본문과 첨부는 참여 기기 간에 종단간 암호화돼요. 계정 정보와 서비스 운영 기록, 게임 진행에 필요한 상태는 개인정보처리방침에서 확인할 수 있어요.',
        ]],
        ['agents', '에이전트나 봇에 보내는 정보', [
          '개인 봇은 연결된 Mac에서 요청을 처리해요. 작업 파일과 질문 등은 선택한 플랫폼의 정책에 따라 처리될 수 있어요.',
          'Mac에서는 설정 › 에이전트 › 에이전트 전송 동의, iPhone에서는 설정 › 에이전트 전송 동의를 열어요. 채널 설정에서도 변경할 수 있어요.',
          '플랫폼을 여러 개 골라도 선택만으로는 전송을 허용하지 않아요. 모든 채널을 켜면 앞으로 참여할 채널에도 적용돼요. 한 채널을 끄면 지금 참여 중인 나머지 채널만 허용돼요.',
          '용도별 설정에서 봇 요청과 요약, 서비스 봇 요청, 작업 공간, 게임 출제와 판정을 따로 조절해요. 다이렉트 메시지와 다른 사람이 내 글을 참고하는 권한은 각각 관리해요.',
          '서비스 봇을 두기 전에 누가 부를 수 있는지, 실행 Mac의 권한 방식과 작업 폴더를 확인하세요. 외부 서비스를 연결했다면 해당 연결에 허용한 범위도 확인하세요.',
        ]],
        ['control', '계정과 자료 관리', [
          '계정 삭제를 지원하는 서버에서는 iPhone의 설정에서 내 프로필을 누른 뒤 계정 삭제를 선택해요. 관리하는 워크스페이스에 다른 구성원이 있으면 먼저 관리자 권한을 넘겨야 할 수 있어요. 자세한 보관 기준과 문의 방법은 개인정보처리방침과 지원 페이지에서 확인하세요.',
        ]],
      ],
      links: [['privacy', '개인정보처리방침'], ['terms', '이용약관'], ['doc-contact', '개인정보·보안 문의']],
    },
    'doc-troubleshooting': {
      title: '문제 해결',
      description: '설치, 로그인, 에이전트 응답, 파일 공유가 막혔을 때 확인하세요.',
      sections: [
        ['install', 'Mac 앱 설치가 되지 않아요', [
          'Apple Silicon과 macOS 13 Ventura 이상인지 확인하세요. 설치 안내에서 파일을 새로 받거나 제공하는 설치 방법을 다시 확인해요.',
        ]],
        ['account', '로그인하거나 채널에 들어가기 어려워요', [
          '확인 메일과 가입 승인 상태를 확인하세요. 로그인은 됐지만 채널이 보이지 않으면 워크스페이스 선택과 받은 초대를 확인하고, 필요하면 관리자를 찾아요.',
        ]],
        ['agent-connection', '에이전트를 연결할 수 없어요', [
          '설정 › 에이전트에서 이 Mac의 연결 상태를 확인해요.',
        ], [
          '연결 안 됨이면 에이전트 옆의 연결을 눌러요. 설치 필요 또는 에이전트를 찾지 못했다는 메시지가 뜨면 ⋯의 설치·사용 안내를 따라 CLI를 설치해요. 터미널에서도 실행 파일을 찾을 수 없다면 제공자의 PATH 설정을 먼저 확인해요.',
          '로그인 필요 또는 로그인 확인 불가가 보이면 로그인 버튼이나 ACP 에이전트의 ⋯에서 로그인을 열어요. 인증은 열린 터미널에서 마치고 앱에서 다시 확인을 눌러요.',
          '사용 가능인데 작업이 열리지 않으면 에이전트 이름과 오류를 먼저 확인해요. ACP 에이전트가 로그인을 요청한 경우에만 해당 제공자에 다시 로그인한 뒤 작업을 재시도해요.',
        ]],
        ['agent-options', 'ACP 모델이나 설정 목록이 비어 있어요', [
          '목록을 받지 못했다는 안내가 나오면 에이전트 설정 줄에서 다시 받기를 눌러 보세요. 아직 받은 적이 없으면 지금 받기가 표시될 수 있어요. 에이전트가 선택 가능한 항목을 알려 주지 않으면 그 에이전트의 기본값을 사용해요.',
          '작업까지 실패하면 에이전트 이름, Mac 앱과 CLI 버전, 연결 화면의 상태, 오류 문구를 적어 지원에 문의해 주세요.',
        ]],
        ['bot', '봇이 답하지 않아요', [
          '먼저 메시지 입력란에 @를 입력해 봇이 목록에 보이는지 확인해요. 개인 봇은 연결한 Mac과 앱이 켜져 있어야 하고 서비스 봇은 둔 곳, 멘션 호출 설정, 호출 권한과 실행 Mac의 온라인 상태를 확인하세요.',
          '내 봇이 동료에게 답하지 않으면 메시지 입력란의 봇 플랫폼과 내 Mac에 온 승인 요청을 확인해요. CLI를 업데이트했다면 설정 › 봇에서 안전 실행 상태를 확인하세요.',
        ]],
        ['files', '보낸 파일이 보이지 않아요', [
          '받는 곳과 첨부 목록을 확인하세요. 문제가 반복되면 앱 버전과 문제가 난 시각, 화면에 나온 오류를 기록해 문의해 주세요.',
        ]],
      ],
      links: [['install', 'Mac 설치 안내'], ['doc-agents', '에이전트 연결 절차'], ['doc-contact', '문의하기']],
    },
    'doc-contact': {
      title: '문의하기',
      description: '계정이나 제품 사용 문제, 개인정보·보안 문의를 알맞은 곳에 전달해요.',
      sections: [
        ['product', '제품과 계정 문의', [
          '초대나 승인처럼 워크스페이스마다 정하는 내용은 초대한 사람 또는 워크스페이스 관리자에게 문의하세요. 앱 사용 문제와 개선 제안은 고객 지원 페이지에 있는 경로로 보낼 수 있어요.',
          '무엇을 하려 했는지, 문제가 난 시각과 앱 버전, 화면에 보인 오류를 함께 알려 주세요. 비밀번호, 인증번호, 메시지 원문을 보내지 않아도 시작할 수 있어요.',
        ]],
        ['security', '개인정보와 보안 문의', [
          '지원 페이지에 안내된 문의 경로를 사용하세요. 개인정보와 관련한 요청의 처리 범위는 개인정보처리방침에서 확인할 수 있어요.',
        ]],
      ],
      links: [['support', '고객 지원'], ['privacy', '개인정보처리방침'], ['doc-troubleshooting', '문제 해결']],
    },
  },
  en: {
    labels: {
      directory: 'Documentation', related: 'Related guides', adjacent: 'Previous and next guides',
      previous: 'Previous', next: 'Next', updates: 'Changelog', download: 'Mac installation guide', releases: 'Mac releases', latestRelease: 'View latest release',
    },
    groups: ['Get started', 'Chat and collaborate', 'Agents and bots', 'Help and safety'],
    releaseDescription: 'See the latest version on GitHub. Notes for earlier Mac releases are listed below.',
    overview: {
      title: 'What is Oh! About?',
      description: 'A team messenger where each person can review shared work with the agent on their own Mac.',
      sections: [
        ['team', 'What can you do with it?', [
          'When a developer shares a fix in a channel, QA can review it privately with their own agent. A confirmed decision stays with the question and can be brought into the original task.',
          'For quick questions, mention a bot in a channel or direct message. When working privately, choose the replies and files to send back.',
        ]],
        ['first-step', 'Start here', [
          'Try reviewing a single issue with a teammate in a channel, or open a personal task in Agents to start alone.',
        ]],
      ],
      links: [['doc-agent-workspace', 'Review with a teammate'], ['doc-start', 'Get started'], ['doc-home', 'Explore Home'], ['doc-agents', 'Connect your agent']],
    },
    'doc-start': {
      title: 'Install and get started',
      description: 'Install the Mac app, request access, and send your first message.',
      sections: [
        ['install', 'Install the Mac app', [
          'You need an Apple Silicon Mac running macOS 13 Ventura or later. Download the current release from the Mac installation guide, drag OhAbout into Applications and open it from there.',
        ]],
        ['join', 'Accept an invitation and sign up', [
          'Your account can be approved before you receive access to a conversation. If you can sign in but cannot see the conversation, ask the person who invited you to check your access.',
        ], [
          'If your group sent you an invitation link, open it to see where you were invited.',
          'Choose the sign-up or access request option on the sign-in screen and enter your name, email, and password.',
          'The app administrator approves the first company administrator. If your company administrator allows automatic signup, you can join by verifying an email from the same domain. Enter the verification code from your email if asked. If the app shows approval is pending, sign in after it comes through.',
        ]],
        ['personal-task', 'Start a personal task', [
          'You can start without a channel invitation. Finish setup, then select Open your first personal task in the getting started list. If you have no agent yet, connect one in Settings.',
        ]],
        ['first-message', 'Send your first message', [
          'To talk with one person, open Direct Messages from the left side of the app.',
        ], [
          'Sign in and select the workspace you were invited to from the top left.',
          'Open Channels from the left side and select a channel you have joined.',
          'Type a hello and send it. Check that your message appears in the conversation.',
        ]],
      ],
      links: [['install', 'Mac installation guide'], ['doc-workspaces', 'Find your workspace'], ['doc-contact', 'Get help with an account']],
    },
    'doc-home': {
      title: 'Home and notifications',
      description: 'Find new messages and tasks waiting for a reply, and the notifications you need to act on or read.',
      sections: [
        ['home', 'Pick up where you left off', [
          'Mac Home shows tasks waiting for a reply, questions for you, unread messages and tasks completed today. Your notes and recent tasks are below.',
        ], [
          'Open Home from the icon bar on the left.',
          'Open a channel or direct message under Unread to read its messages. Resume a task in Agents, or open Agents from the sidebar to start a new one.',
        ]],
        ['notifications', 'Open a conversation or task from a notification', [
          'App badges and macOS notifications depend on your unread activity and device settings.',
        ], [
          'On Mac, select the bell at the top right.',
          'Choose an item that needs your input, a thread with new replies or a task with a new answer.',
          'Open an item waiting for your input and read the request before responding or approving it.',
        ]],
      ],
      links: [['doc-start', 'Install and sign up'], ['doc-agent-workspace', 'Start an agent task']],
    },
    'doc-workspaces': {
      title: 'Workspaces',
      description: 'A workspace brings together the people and channels you talk with.',
      sections: [
        ['find', 'Choose a workspace', [
          'Select the workspace icon at the top left to see the ones you can access. Choose the workspace you want. If a channel is missing, check which workspace you have open.',
        ]],
        ['create', 'Create a workspace', [
          'Organization administrators can create workspaces. To create a nested workspace under one you manage, use the + next to its name.',
        ], [
          'Open the workspace menu at the top left and choose Create workspace.',
          'Enter a name and add a description if you need one. Search by name or email to add people who already have accounts as initial members.',
          'Create it, then select it from the workspace list to see its channels and members.',
        ]],
        ['members', 'Manage members and administrators', [
          'Workspace administrators can add people who already have accounts. A workspace needs at least one active administrator, so assign a replacement before changing the last administrator’s role.',
        ], [
          'Open workspace settings and member management from the workspace menu. If you see the view-only member option, you can read the member list.',
          'Open the member search, look up someone by name or email, and add them.',
          'To give someone administrator access, find them in the list and make them an administrator. Manage roles or remove a member from the same list.',
        ]],
        ['invite', 'Invitations and access', [
          'A workspace administrator can create an email invitation for someone outside the workspace. The recipient must use the specified email address, and each channel has its own membership.',
        ], [
          'In the channel you want them to join first, open Invite people and choose Invite link.',
          'Enter the recipient’s email and create the link. Copy it from the list and send it to them.',
          'After they set up their account and accept the invitation, check the workspace and channel member lists.',
        ]],
      ],
      links: [['doc-channels', 'Talk in a channel'], ['doc-agent-workspace', 'Workspace for work on your Mac']],
    },
    'doc-channels': {
      title: 'Channels',
      description: 'Use channels to keep a topic, its threads, and shared files together.',
      sections: [
        ['create', 'Create a channel', [
          'New channels created on Mac are private. People in the same workspace join by invitation.',
        ], [
          'Choose a workspace on the left, open Channels, then select New channel.',
          'Under People to add, select the people to invite. Enter a channel name in Channel name, for example Saturday walks. You can also invite people later.',
          'Choose how the conversation will run. Open More settings to add a description or select another workspace.',
          'Create the channel and send the first message.',
        ]],
        ['invite', 'Add more people to a channel', [
          'An email invitation link works for the specified address. You can revoke an unused link in the list where you created it.',
        ], [
          'Open Invite people from the channel menu.',
          'If they already belong to the workspace, find them in the people search and choose Invite.',
          'To invite someone by email, enter their address in Invite link, create the link, and copy it to share.',
          'Check the member list to see when the person joins.',
        ]],
        ['conversation', 'Start a conversation', [
          'Open a channel and send a message. To continue from one message, open its replies. To find an earlier attachment, check Files and Links in the channel.',
          'Share an update in the channel when everyone needs it, or take a one-to-one conversation into DMs.',
        ]],
        ['mention', 'Ask a bot in the conversation', [
          'Type @ and select one of the available bots. Be specific about what you want. Try asking it to list the dates people suggested and who is available for each.',
          'Ask for a summary or a comparison based on the conversation so far. Read the answer in the channel and follow up, or start a poll to give everyone a choice.',
        ]],
      ],
      links: [['doc-dms', 'Message one person'], ['doc-messages', 'Threads, files, and search'], ['doc-bot-chat', 'Use bots in chat']],
    },
    'doc-dms': {
      title: 'Direct messages',
      description: 'Talk to one person directly and bring in a bot when it is available.',
      sections: [
        ['start', 'Send a DM', [
          'If you have talked with someone before, reopen their conversation in the Direct Messages list.',
        ], [
          'Open Direct Messages and look up a person in the new conversation option, or choose the message action from their profile.',
          'Check their name in the open conversation, then write a message or choose an attachment.',
          'Send it and check that the message and any attachments appear in the conversation.',
        ]],
        ['agent', 'Ask for help in a DM', [
          'Type @ to see which bots are available in the conversation. Ask one to pull together an earlier discussion or list the open questions.',
          'Before sharing a result elsewhere, confirm who will receive it and which attachments you selected.',
        ]],
      ],
      links: [['doc-personal-bots', 'Personal bots'], ['doc-sharing', 'Choose where to share']],
    },
    'doc-messages': {
      title: 'Threads, files, and search',
      description: 'Keep replies with their original message and find things people shared earlier.',
      sections: [
        ['threads', 'Reply in a thread', [
          'You can read the original message and its replies together in the thread.',
        ], [
          'Find the message you want to respond to in a channel or direct message.',
          'Choose Reply in thread on the message.',
          'Send your response from the thread and check that it appears beneath the original message.',
        ]],
        ['files', 'Find something people shared', [
          'Press ⌘K on Mac to look up a message. If you already know the conversation and want an attachment, open its files and links.',
        ], [
          'On Mac, open the side panel at the top right of a direct message. Under Direct message info, expand Files and links.',
          'For eight or fewer items, choose from the list. With nine or more files and links, type part of a filename, URL or sender’s name in the search field.',
          'Select the filename to open it. To read the message it came with, choose Go to message beside the file.',
        ]],
      ],
      links: [['doc-channels', 'Talk in a channel'], ['doc-dms', 'Send a direct message']],
    },
    'doc-bot-chat': {
      title: 'Use bots in chat',
      description: 'Ask for a summary of what people said or get help deciding what to do next.',
      sections: [
        ['mention', 'Mention a bot with @', [
          'When a teammate has a personal bot set up in this channel, you can mention it with @. Their Mac must be online with the app and agent connected to reply. Service bot mentions require placement and mention access on Mac.',
        ], [
          'Type @ in a channel or direct message and select a bot from the list.',
          'Try “Summarize today’s decisions and open issues.” Before the first request, check the platform and scope, then allow sharing.',
          'Read the bot’s reply in the conversation. If something is missing, mention the bot again and tell it what else to check.',
        ]],
        ['catch-up', 'Catch up on unread messages', [
          'On Mac, a channel with your bot enabled can offer a catch-up summary when you have at least 10 unread messages. Only posts whose authors have allowed that platform to use them as context can be included.',
        ], [
          'Open the channel and select Summarize in the unread message banner.',
          'Review the summary in your work area and compare it with the original messages. If others need the result, select the parts you want to share.',
        ]],
      ],
      links: [['doc-personal-bots', 'Set up your personal bot'], ['doc-service-bots', 'Connect a service bot'], ['doc-sharing', 'Share a result in chat']],
    },
    'doc-agents': {
      title: 'Connect an agent',
      description: 'Connect an agent on your Mac, start a private task and choose a personal bot to answer questions in a channel.',
      sections: [
        ['connect', 'Install and connect from your Mac', [
          'Oh! About uses the agent’s command-line tool (CLI) and the account you sign in to on this Mac. Set up your provider account first, then connect the agent in the app.',
        ], [
          'On Mac, press ⌘ and comma to open Settings, then select Agents. Search by name, command or provider.',
          'Open the ⋯ menu beside the agent and select Open setup guide. Follow the provider’s instructions to install and sign in from Terminal. For example, use codex login for Codex or kiro-cli login for Kiro.',
          'Back in the app, select Check again, then Connect beside the agent. Choose Connect all to connect installed chat agents together.',
          'If the row asks you to sign in, choose Sign in. A connected ACP agent also has this action in its ⋯ menu. Complete sign-in in Terminal, then return to the app to check the status again.',
        ]],
        ['acp', 'Choose an ACP agent', [
          'ACP is the protocol the app uses to chat with supported agents such as Kiro and Gemini CLI. Their replies appear in the Oh! About task window, and the app uses the launch command and ACP arguments for the selected agent. Agents in the terminal group open their CLI in a terminal tab for the working folder.',
          'Of the 44 platforms listed, 22 can receive requests and return answers in the app. The other 22 open in a Mac terminal. The app does not send channel data to those tools.',
          'Oh! About first checks whether it can find the ACP executable. A provider can still ask you to sign in when the app requests the model list or starts the first task.',
        ]],
        ['defaults', 'Set a default platform and start a task', [
          'The default platform applies to new tasks and your bot in new channels and direct messages. Select the platform name beside the message field to choose a different platform and model for that conversation.',
        ], [
          'In Settings › Agents, choose a connected chat agent under Default platform. You can also set the default from the agent’s ⋯ menu.',
          'If you regularly work in one folder, select it under Default working folder. You can choose a different folder for each new task.',
          'Open New task from Agents in the sidebar, select the agent and a working folder, and start the task. To check the connection, try “Tell me what you can help with in this folder without changing any files.”',
        ]],
        ['options', 'Choose a model and an approval setting', [
          'Expand the connected agent’s row to choose defaults for the model, approvals, and any settings supplied by that agent. An ACP agent may supply its own model list and modes. You can start with its defaults while the list loads or if the agent supplies no choices.',
          'Ask every time shows an approval card whenever the ACP agent asks. Auto-accept edits allows reads, searches, and edits whose paths can be verified inside the working folder. Commands and access outside that folder still prompt. Skip all permissions requires confirmation and grants most requests automatically. The app still asks about requests to access sensitive or protected files or change modes.',
          'An agent’s own autonomous mode can act without sending an approval request to the app. When getting started, use Ask every time and check whether the agent offers a chat or planning mode. Options you choose in a conversation apply to that conversation only.',
        ]],
        ['share-bot', 'Use agents in tasks and chat', [
          'Choose replies and files from a private task to share in a channel or direct message. To choose the bot that teammates can mention, select the platform name beside the message field.',
          'Your Mac and the app must be online to answer bot mentions. If you are asked to approve other people’s requests before they run, open Bot settings and check the agent under Safe run status. You can run the check again from that list.',
        ]],
      ],
      links: [['doc-personal-bots', 'Set up your personal bot'], ['doc-agent-workspace', 'Continue in an agent workspace'], ['doc-troubleshooting', 'Troubleshoot agent connections']],
    },
    'doc-personal-bots': {
      title: 'Personal bots',
      description: 'When a teammate mentions your bot, an agent on your Mac replies in the same channel or direct message.',
      sections: [
        ['settings', 'Choose a nickname and platform', [
          'The connected Mac needs to be awake with the app online to answer.',
        ], [
          'Open Settings › Bot on Mac and choose a nickname. Leave it blank to use the default name.',
          'Open the channel or direct message and select the bot platform control below the message field.',
          'Choose a connected platform. Follow the default to use your default platform, or turn the bot off to stop it answering here.',
          'Ask a teammate to type @, select your bot and send a question. The reply appears below the request.',
        ]],
        ['requests', 'Handle a request', [
          'For example, a teammate can ask “Draft a two-sentence checkout update for customers.” Your bot posts the draft in that channel so the team can review it before use.',
        ]],
      ],
      links: [['doc-agents', 'Connect an agent on your Mac'], ['doc-service-bots', 'Learn about service bots'], ['doc-privacy', 'What an agent receives']],
    },
    'doc-service-bots': {
      title: 'Service bots',
      description: 'Create a bot on your Mac, place it in a channel or direct message, and choose who can call it.',
      sections: [
        ['availability', 'If Service Bots is missing', [
          'Service bots v2 is off by default. The Service Bots button appears in the Mac sidebar when your server administrator enables the feature and you use a supported app. External connections have a separate server setting.',
        ]],
        ['create', 'Create a bot on the Mac that will run it', [
          'Only you can call a new bot. Connect an agent on the Mac first if the bot will run agent tasks.',
        ], [
          'Open Service Bots, start a new bot, and choose to start from scratch or from a template.',
          'Enter a name and handle, check the platform and execution Mac, and create the bot. Review any schedule or webhook trigger supplied by a template before turning it on.',
        ]],
        ['placement', 'Place the bot and set who can call it', [
          'On Mac, open a channel or direct message and select the service bot icon in the header. Choose your bot and place it there. You can place one of your bots in each conversation and switch or remove it there.',
          'In the bot settings, choose just yourself, members of the conversation or selected people. Enable mentions for @ requests. The app will not send a request if it cannot verify the platform.',
        ]],
        ['review', 'Review runs and approvals', [
          'Open Service Bots on Mac and choose a bot to see active runs and recent results. For example, a build alert can post test results from an external service in its channel. Runs may wait or expire if the Mac is offline.',
          'On your phone, read status updates and results in the channel or direct message. The Agents tab has no service bot management screen. Use Mac to create a bot, manage connections, edit triggers and approve runs.',
        ]],
        ['earlier-bots', 'Messages from earlier bots', [
          'Messages already posted by an earlier bot remain in the original channel with a legacy service bot badge. The old bot token and relay are retired. Set up any automation you still need with a new service bot.',
        ]],
      ],
      links: [['doc-personal-bots', 'Personal bot settings'], ['doc-privacy', 'Review the data scope'], ['doc-contact', 'Ask about a service bot']],
    },
    'doc-activities': {
      title: 'Games and polls',
      description: 'Collect votes and play together inside a channel.',
      sections: [
        ['poll', 'Start a poll', [
          'Post a question and choices so everyone in the channel can have a say. See the polls guide for how to write one or ask a bot to prepare it.',
        ]],
        ['games', 'Play a game', [
          'Spin a wheel or invite people to play from the conversation. See the games guide for how to choose a game and get everyone to join.',
        ]],
      ],
      links: [['doc-games', 'Start a game in chat'], ['doc-polls', 'Open and close a poll']],
    },
    'doc-games': {
      title: 'Games',
      description: 'Spin a wheel or bring people together for a game without leaving your channel.',
      sections: [
        ['create', 'Choose and post a game', [
          'Some games show results immediately. Others start when players join or accept a challenge. If an agent needs to judge a move, that decision waits for permission to share the required game inputs.',
        ], [
          'Open Games from the + menu next to the channel composer. You can also use the game command listed in the composer.',
          'If you choose a spinner, enter the options or pick people, then spin. For a multiplayer game, post an invitation or challenge.',
          'Check the card in the conversation for progress. Other players use the same card to join or make their next move.',
        ]],
        ['dice', 'Roll dice with another person', [
          'Set the highest number to win for this game. If there is a tie, the card shows who rolls again.',
        ], [
          'Open Games from the channel’s + menu and choose Dice.',
          'Set the game to start after people join, then post it to the channel.',
          'Have the other person join from the card. The person who posted it then starts the game from that card.',
          'Both players choose Roll. Check the dice, scores, and result on the same card.',
        ]],
        ['suggestion', 'Ask a bot to suggest a ladder draw', [
          'Mention a personal bot using @ in the channel and tell it who is taking part and which outcomes to include. If a preview appears, check the entries and post it. If it posts right away, check the game card in the conversation.',
          'The service processes some game inputs or moves to run the game. Use regular messages for sensitive conversations.',
        ]],
      ],
      links: [['doc-polls', 'Vote on a set of choices'], ['doc-bot-chat', 'Ask a bot in chat'], ['doc-privacy', 'Privacy for conversations and games']],
    },
    'doc-polls': {
      title: 'Polls',
      description: 'Put a question to the channel and see which options people choose.',
      sections: [
        ['create', 'Open and close a poll', [
          'If you set a deadline, the poll closes at that time. The author can also close the poll early from its card.',
        ], [
          'Open the + menu next to the message field and select Create poll.',
          'Add a question such as “When should we meet?” and at least two choices, such as “Saturday morning” and “Sunday afternoon.” Choose whether people can select multiple answers or set a deadline.',
          'Post the poll. Members can vote by selecting options on the card.',
          'Read the vote counts and number of participants on the card.',
        ]],
        ['suggestion', 'Make a poll from a conversation', [
          'Mention a personal bot with @ and ask it to turn the options people discussed into a poll. If a preview appears, check the question and choices, then post it. If the bot posts the poll right away, open its card in the channel.',
        ]],
      ],
      links: [['doc-games', 'Play a game together'], ['doc-bot-chat', 'Ask a bot in chat']],
    },
    'doc-agent-workspace': {
      title: 'Agent workspaces',
      description: 'Continue from a conversation and work with your agent on your Mac.',
      sections: [
        ['private-task', 'Open a personal task', [
          'Tools can access or change files according to the chosen scope and approvals. Results stay in the workspace until you select what to send back.',
        ], [
          'Start a task from Agents in the sidebar. If you are in a channel or a direct message, open the conversation’s workspace.',
          'Confirm the connected agent and working folder, then select the files you need as references.',
          'Send your request. If the agent asks to use a tool or change a file, check that the request fits the task before approving.',
        ]],
        ['team-flow', 'Hand off a fix to QA', [
          'Stage suggestions require a channel with workflows enabled. Connect an agent on each Mac and check participation in the channel progress view.',
        ], [
          'Share the goal and reference material. Set up engineering and QA stages and check the roles and members for each.',
          'Engineering reviews the result, shares it and hands it to QA. The QA agent uses the brief and the previous result to propose checks.',
          'QA reviews and confirms the tasks. Choose Start to run a task in your own work area. Request a decision if a policy is unclear.',
          'Check which answers are pending in the progress view. Review the result before sharing it and moving to the next stage.',
        ]],
        ['channel-work', 'Start from shared channel materials', [
          'Select Open work area to start your private platform session. In a feature or issue channel with a goal, links or Markdown, your agent starts work using the materials and your role. You can also connect an existing session.',
          'When you need a decision, review the question and its recipient before sharing. The recipient can open their own work area and draft a reply. They can send it for discussion or confirm the reply as a decision on the original question. Once a decision is recorded, the requester can bring it back into the original session and continue.',
        ]],
        ['continue', 'Continue a request from chat', [
          'When a handoff card appears, read the original message and choose whether to bring it into your workspace. Check the request and the reference material, then carry on with your agent.',
        ]],
      ],
      links: [['doc-agents', 'Connect your agent'], ['doc-sharing', 'Share a result back in chat']],
    },
    'doc-sharing': {
      title: 'Take over requests and share results',
      description: 'Choose which words and files to send from an agent task.',
      sections: [
        ['handoff', 'Bring in a request', [
          'A reply goes back to the original request card, where the people waiting in that conversation can read it.',
        ], [
          'Read the request in the conversation and use the handoff action on its card.',
          'Review the request and its references in your workspace and prepare your answer.',
          'Choose Share to channel or Share to direct message to send the answer back to that conversation.',
        ]],
        ['review', 'Check the destination and attachments', [
          'For work you started from Home, you choose the destination. Sharing includes the message and files you select.',
        ], [
          'Open the share action on the agent response you want to send.',
          'In the share dialog, search for and select the destination channel or person.',
          'Read the outgoing message, select the files you want to include, and send it.',
          'Check the send result. Open the conversation to see the message and attachments the recipient can access.',
        ]],
      ],
      links: [['doc-agent-workspace', 'Open your workspace'], ['doc-privacy', 'Check what you share']],
    },
    'doc-privacy': {
      title: 'Privacy and access',
      description: 'Understand how conversations are protected and what agents and service bots can access.',
      sections: [
        ['messages', 'Messages and attachments', [
          'Message text and attachments in channels and DMs are end-to-end encrypted between participating devices. The privacy policy covers account information, service records, and the data needed to run games.',
        ]],
        ['agents', 'Information shared with agents and bots', [
          'A personal bot runs on the connected Mac. The selected provider may process questions and work files under its own policies.',
          'On Mac, open Settings › Agents › AI sharing permissions. On iPhone, open Settings › AI sharing permissions. You can also manage access in Channel settings.',
          'You can select several platforms. Selection alone does not grant access. All channels includes channels you join later. Switching off one channel keeps access only for the remaining channels you currently belong to.',
          'Use Manage uses to choose personal bot requests and summaries, service bot requests, work areas and game judging separately. Direct messages and permission for others to use your messages as context are separate.',
          'Before placing a service bot, review who can call it, its working folder and the permission mode on its execution Mac. For any connected service, review the access you granted.',
        ]],
        ['control', 'Account and data controls', [
          'If your server supports account deletion, open Settings on iPhone, tap your profile and select Delete account. If you manage a workspace with other members, you may need to transfer your role first. See the privacy policy and support page for retention details and contact options.',
        ]],
      ],
      links: [['privacy', 'Privacy policy'], ['terms', 'Terms of use'], ['doc-contact', 'Privacy and security inquiries']],
    },
    'doc-troubleshooting': {
      title: 'Troubleshooting',
      description: 'What to check when installation, sign-in, agent replies, or sharing gets stuck.',
      sections: [
        ['install', 'The Mac app will not install', [
          'Confirm you have Apple Silicon and macOS 13 Ventura or later. Download the file again from the installation page or check the instructions there.',
        ]],
        ['account', 'I cannot sign in or see a channel', [
          'Check your verification email and approval status. If you can sign in and still cannot see a channel, confirm the workspace and invitation with the person who invited you.',
        ]],
        ['agent-connection', 'I cannot connect my agent', [
          'Open Settings › Agents to check the connection on this Mac.',
        ], [
          'If the agent shows as disconnected, choose Connect. If it needs to be installed or the app cannot find it, use the installation guide from the ⋯ menu. If Terminal cannot find the executable either, check the provider’s PATH instructions.',
          'If sign-in is required or the app could not confirm it, choose Sign in on the row or in the ACP agent’s ⋯ menu. Finish signing in from Terminal, then return to the app and select Check again.',
          'If the agent looks ready but a task will not open, check the agent name and error message. If the ACP session asks for authentication, sign back in with the provider and retry the task.',
        ]],
        ['agent-options', 'The ACP model or settings list is empty', [
          'If the model list failed to load, select Retry in the expanded agent row. If you have never loaded it, you may see Fetch now instead. If the agent supplies no choices, the app uses the agent’s defaults.',
          'If a task also fails, tell support the agent name, Mac app and CLI versions, status shown in Settings › Agents, and error message.',
        ]],
        ['bot', 'A bot is not replying', [
          'Type @ in the conversation and check that the bot appears in the list. A personal bot needs its connected Mac and app online. For a service bot, check its placements, mention setting, caller permissions and whether the execution Mac is online.',
          'If your bot does not answer a teammate, check the bot platform beside the message field and pending approvals on your Mac. After updating the CLI, check Safe run status in Settings › Bot.',
        ]],
        ['files', 'I cannot see a shared file', [
          'Check the destination conversation and the list of attachments you sent. If the problem repeats, note the app version, the time, and the error shown before reaching out.',
        ]],
      ],
      links: [['install', 'Mac installation guide'], ['doc-agents', 'Connect an agent step by step'], ['doc-contact', 'Contact us']],
    },
    'doc-contact': {
      title: 'Contact us',
      description: 'Find the right place to ask for product help, account support, or privacy and security assistance.',
      sections: [
        ['product', 'Product and account questions', [
          'Contact the person who invited you or your workspace administrator for workspace approval or access questions. Use the contact options on the Support page for app issues or product feedback.',
          'Include what you were trying to do, the time, the app version, and the error shown. Keep passwords, connection tokens, and private conversations out of the request.',
        ]],
        ['security', 'Privacy and security', [
          'Use the contact route listed in Support. See the privacy policy for how personal data requests are handled.',
        ]],
      ],
      links: [['support', 'Support'], ['privacy', 'Privacy policy'], ['doc-troubleshooting', 'Troubleshooting']],
    },
  },
};

// The release publication timestamps are converted to Asia/Seoul calendar dates.
export const releases = [
  {
    version: '1.0.45', date: '2026-12-03',
    ko: ['새 이름과 앱 아이콘', [
      'Mac 배포판에 당시 새 제품명과 시차 아이콘을 적용했어요.',
      '1.0.45로 업데이트한 기존 설치에서는 로그인과 작업 공간을 이어서 사용할 수 있었어요.',
    ]],
    en: ['A new name and app icon', [
      'The Mac release introduced a new product name and the parallax icon.',
      'Existing installations that updated to 1.0.45 in the app could keep their login and workspaces.',
    ]],
  },
  {
    version: '1.0.44', date: '2026-12-02',
    ko: ['에이전트 작업 상세 보기', [
      '에이전트 작업에서 변경 사항과 명령, 지원되는 ACP 세부 내용을 더 자세히 볼 수 있어요.',
      '작업 화면에서 링크와 이미지, 파일 경로를 열거나 미리 볼 수 있어요.',
    ]],
    en: ['More detail in agent conversations', [
      'Agent conversations show richer diffs, commands, and supported ACP details.',
      'Links, images, and file paths can be opened or previewed from the conversation.',
    ]],
  },
  {
    version: '1.0.43', date: '2026-12-02',
    ko: ['채널과 다이렉트 메시지를 빠르게 찾는 사이드바', [
      '홈, 채널, 다이렉트 메시지, 에이전트, 알림 탭을 사이드바에 배치했어요.',
    ]],
    en: ['A sidebar for channels and DMs', [
      'The sidebar now has places for Home, Channels, Direct Messages, Agents, and Notifications.',
    ]],
  },
  {
    version: '1.0.41', date: '2026-12-02',
    ko: ['채널과 내 작업을 나란히', [
      '채널과 에이전트 작업 공간을 한 화면에 나란히 열 수 있어요.',
      '봇이 받은 요청을 작업 공간으로 이어받고 작업에 사용하는 에이전트를 바꿀 수 있어요.',
    ]],
    en: ['Team conversations and personal work side by side', [
      'Keep a team conversation and an agent workspace open side by side.',
      'Take over a request from a bot and switch the agent used in the workspace.',
    ]],
  },
];

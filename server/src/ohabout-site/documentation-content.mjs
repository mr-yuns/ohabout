export const documentationTagline = 'Start with a conversation. Take it further together.';

export const documentation = {
  ko: {
    labels: {
      directory: '사용 문서', related: '관련 문서', adjacent: '이전·다음 문서',
      previous: '이전 문서', next: '다음 문서', updates: '변경 내역',
      download: 'Mac 설치 안내', releases: '버전 목록', latestRelease: '최신 릴리스 보기',
    },
    groups: ['처음 시작하기', '대화와 협업', '에이전트와 봇', '도움과 안전'],
    releaseDescription: 'Oh! About의 버전별 변경 내역이에요.',
    overview: {
      title: 'Oh! About이란?',
      description: '각자 Mac에서 사용하는 에이전트로 동료의 결과를 검토하고 이어서 일할 수 있는 팀 메신저예요.',
      sections: [
        ['team', '무엇을 할 수 있나요?', [
          '개발자가 수정한 내용을 채널에 공유하면 QA 담당자는 자신의 작업 공간에서 그 내용을 검토할 수 있어요. 동료와 합의한 답은 원래 질문에 남고, 질문한 사람은 그 결정으로 기존 작업을 이어 갈 수 있어요.',
          '가벼운 질문은 채널이나 다이렉트 메시지에서 @로 봇을 불러 물어보세요. 작업 공간에서 조사한 내용은 필요한 답과 파일만 선택해 공유할 수 있어요.',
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
          '1.0.97까지의 앱을 쓰고 있었다면 1.0.0으로 저절로 업데이트되지 않아요. 앱을 종료하고 응용 프로그램 폴더의 OhAbout과 ~/Library/Application Support/ohabout 폴더를 휴지통에 버린 뒤 새로 설치해요. iPhone은 앱을 삭제하고 TestFlight에서 다시 받아요.',
        ]],
        ['join', '초대 수락과 가입', [
          '계정 승인과 채널 초대는 별개예요. 로그인한 뒤 초대받은 채널이 보이지 않으면 초대를 보낸 사람에게 이용 권한을 확인해 주세요.',
        ], [
          '팀에서 받은 초대 링크가 있다면 먼저 열어요. 초대받은 이메일로 로그인하면 참여하기 전에 채널 이름을 볼 수 있어요.',
          '앱 로그인 화면에서 가입 신청 또는 가입하기를 선택하고 이름, 이메일, 비밀번호를 입력해요.',
          '첫 회사 관리자는 앱 관리자가 승인해요. 이후 회사 관리자가 바로 가입을 허용하면 같은 도메인의 회사 이메일 인증만으로 가입할 수 있어요. 메일로 받은 인증번호를 앱에 입력해요. 승인 대기로 표시되면 승인이 끝난 뒤 로그인해요.',
        ]],
        ['personal-task', '혼자 작업 시작하기', [
          '초대받은 채널이 없어도 시작할 수 있어요. 처음 설정을 마치고 시작 목록에서 첫 에이전트 작업 열기를 선택해요. 에이전트가 없다면 먼저 설정에서 연결해 주세요.',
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
      description: '홈의 달력에 메모를 적고, 처리하거나 읽을 알림을 확인해요.',
      sections: [
        ['home', '달력에 메모 적기', [
          'Mac 홈은 달력과 메모장이에요. 메모가 있는 날에는 점이 보이고, 적은 글은 저절로 저장돼 내 다른 기기에서도 보여요.',
        ], [
          '왼쪽 아이콘 막대에서 홈을 열어요.',
          '달력에서 날짜를 선택하고 메모장에 적어요. 날짜를 정하지 않은 메모는 내 메모 목록의 + 를 눌러 적어요.',
          '크게 보기를 누르면 날짜마다 메모 제목이 보여요. iPhone에서는 왼쪽 위 단추를 눌러 달력이나 메모를 열어요.',
        ]],
        ['notifications', '알림에서 메시지나 작업 열기', [
          '앱 아이콘의 배지와 macOS 알림은 읽지 않은 항목과 기기의 알림 설정에 따라 달라질 수 있어요. 알림 목록에서 안 읽은 것만을 선택하면 읽지 않은 알림만 보여요.',
        ], [
          'Mac 화면 오른쪽 위의 종 모양 알림을 열어요.',
          '알림에서 내 차례, 새 답글이 달린 스레드나 새 답변이 온 작업을 열어요.',
          '내 차례에서 승인이나 응답을 기다리는 항목을 열고, 내용을 확인한 뒤 답해요.',
        ]],
        ['phone-home', 'iPhone 화면 둘러보기', [
          '화면 아래에서 채널, 다이렉트 메시지, 에이전트, 서비스 봇을 오가요. 나를 기다리는 것이 있으면 아이콘에 숫자가, 새 메시지나 답변이 있으면 점이 보여요.',
          '왼쪽 위 단추를 누르거나 화면 왼쪽 끝에서 오른쪽으로 쓸면 목록이 열려요. 달력과 메모, 채널 둘러보기, 최근에 본 곳이 있고 맨 아래에 설정과 검색이 있어요.',
          '검색에서 채널과 다이렉트 메시지, 에이전트 작업을 찾을 수 있어요. 메시지 내용은 내 Mac이 켜져 있을 때 함께 찾아요.',
        ]],
        ['usage', '에이전트 사용 한도 보기', [
          'Mac은 위 막대의 알림 왼쪽에서, iPhone은 화면 오른쪽 위의 고리에서 기본 플랫폼의 한도를 얼마나 썼는지 볼 수 있어요. 누르면 연결한 플랫폼마다 남은 한도와 다시 채워지는 때가 보여요. iPhone에서는 기본 플랫폼이 먼저 보이고, 위로 올리면 나머지도 보여요.',
          'Mac이 꺼져 있으면 iPhone에는 마지막으로 받은 값이 보여요. 한도를 알려 주지 않는 플랫폼도 있어요.',
        ]],
      ],
      links: [['doc-start', '설치와 가입'], ['doc-agent-workspace', '에이전트 작업 시작하기']],
    },
    'doc-workspaces': {
      title: '워크스페이스',
      description: '워크스페이스는 같이 이야기할 사람과 채널을 묶어 두는 곳이에요.',
      sections: [
        ['find', '워크스페이스 선택하기', [
          '왼쪽 위 워크스페이스 아이콘을 누르면 내 워크스페이스 목록이 열려요. 이름을 선택해 이동하세요. 예상한 채널이 없다면 선택한 워크스페이스부터 확인해요.',
        ]],
        ['create', '워크스페이스 만들기', [
          '새 워크스페이스는 누구나 만들 수 있고, 만든 사람이 관리자가 돼요. 회사 워크스페이스만 쓰는 계정은 관리하는 워크스페이스 아래에만 만들 수 있어요. 관리하는 워크스페이스 아래에 두려면 만드는 창의 ‘어디 아래에 만들까요’에서 선택해요.',
        ], [
          '왼쪽 위 워크스페이스 메뉴에서 새 워크스페이스를 눌러요.',
          '이름을 입력하고, 필요하면 설명도 입력해요. 이미 가입한 사람은 초기 구성원에서 이름으로 검색해 추가해요. 이름이나 이메일을 공개하지 않은 사람은 이메일 주소 전체를 입력하면 찾을 수 있어요.',
          '만들기를 눌러요. 워크스페이스 목록에서 새 이름을 선택해 채널과 구성원을 확인해요.',
        ]],
        ['members', '구성원과 관리자 관리하기', [
          '워크스페이스 관리자는 이미 가입한 사람을 추가할 수 있어요. 관리자가 한 명 이상 남아 있어야 하므로 마지막 관리자를 변경하려면 다른 구성원을 먼저 관리자로 지정해요.',
        ], [
          '워크스페이스 메뉴에서 워크스페이스 설정·구성원 관리를 열어요. 구성원 보기만 표시되면 목록을 읽을 수 있어요.',
          '가입한 사람 검색해서 추가를 누르고 이름이나 이메일 주소 전체로 찾은 뒤 추가를 선택해요.',
          '다른 구성원에게 관리 권한을 주려면 목록에서 관리자로 지정을 선택해요. 같은 곳에서 관리자 해제나 내보내기로 권한과 참여를 관리해요.',
        ]],
        ['invite', '초대와 접근 범위', [
          '아직 워크스페이스에 없는 사람을 이메일로 초대하는 링크는 해당 워크스페이스 관리자가 발급해요. 지정한 이메일로만 참여할 수 있고 7일 동안 사용할 수 있어요. 워크스페이스에 들어온 뒤에도 채널별로 참여 범위가 정해져요.',
        ], [
          '처음 참여할 채널의 메뉴에서 사람 초대를 열고 초대 링크를 선택해요.',
          '받는 사람 이메일을 입력하고 초대 링크 만들기를 눌러요. Mac은 링크를 복사하고 iPhone은 공유 창을 열어요. 초대할 사람에게 링크를 보내요.',
          '받은 사람이 지정한 이메일로 로그인해 초대를 수락하면 바로 참여해요. 워크스페이스와 채널의 구성원 목록에서 확인해요.',
        ]],
      ],
      links: [['doc-channels', '채널에서 대화하기'], ['doc-agent-workspace', '내 Mac의 작업 공간']],
    },
    'doc-channels': {
      title: '채널',
      description: '채널에서 한 주제에 관한 메시지, 스레드, 파일을 함께 다뤄요.',
      sections: [
        ['create', '채널 만들기', [
          '비공개 채널은 초대받은 사람만 참여해요. 공개 채널은 워크스페이스의 누구나 채널 목록의 채널 둘러보기에서 찾아 참여할 수 있고, 채널 설정에 따라 이전 메시지도 볼 수 있어요.',
        ], [
          '왼쪽에서 워크스페이스를 선택하고 채널 목록에서 새 채널을 눌러요.',
          '채널 이름을 입력하고 함께할 사람을 검색해 선택해요. 사람은 나중에 초대할 수 있어요.',
          '공개 범위와 진행 방식을 정해요. 설명이나 다른 워크스페이스를 지정하려면 설정 더 보기를 열어요.',
          '만들기를 누르고 새 채널에 첫 메시지를 보내요.',
        ]],
        ['invite', '나중에 사람 더 초대하기', [
          '이메일을 지정해 만든 링크는 같은 이메일을 사용하는 사람만 수락할 수 있어요. 아직 참여하지 않은 사람의 링크는 발급 목록에서 사용 중지할 수 있어요. 새로 참여한 사람은 다른 구성원을 기다리지 않고 바로 메시지를 볼 수 있어요.',
        ], [
          '채널 메뉴에서 사람 초대를 열어요.',
          '워크스페이스에 있는 사람은 사람 검색에서 찾아 선택해요. 여러 사람을 선택하고 한 번에 초대할 수 있어요.',
          '이메일로 초대할 때는 초대 링크에서 받는 사람 이메일을 입력하고 초대 링크 만들기를 눌러요. 만든 링크를 그 사람에게 보내요.',
          '구성원 목록에서 초대한 사람이 참여했는지 확인해요.',
        ]],
        ['conversation', '첫 메시지 보내기', [
          '채널 목록에서 참여 중인 채널을 열어 메시지를 보내요. 특정 메시지에 이어 이야기할 때는 스레드에 답글을 달아 맥락을 남기고, 전에 받은 자료는 채널의 파일·링크 메뉴에서 찾아보세요.',
          '모두가 함께 알아야 할 내용은 채널에, 특정 동료와 이어 갈 이야기는 다이렉트 메시지에 보내세요.',
        ]],
        ['mention', '봇에게 요약 요청하기', [
          '메시지 입력란에 @를 입력하고 목록에 보이는 봇을 선택해요. “지금까지 나온 일정 후보와 각각 가능한 사람을 정리해 줘”처럼 필요한 결과를 구체적으로 입력해 보세요.',
          '함께 이야기한 내용을 바탕으로 후보를 요약하거나 비교를 부탁할 수 있어요. 답을 읽고 그 자리에서 이어 질문하거나, 여러 사람이 선택할 수 있게 투표를 열어 보세요.',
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
          '왼쪽의 다이렉트 메시지에서 ‘새 다이렉트 메시지’를 선택하고 상대 이름이나 이메일 주소 전체를 검색해요. 상대의 프로필에서 메시지 보내기를 눌러 시작할 수도 있어요.',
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
      description: '한 메시지에서 이야기를 이어 가고, 사진을 보내고, 앞서 나눈 말이나 자료를 다시 찾아요.',
      sections: [
        ['threads', '메시지에 답글 달기', [
          '스레드에서는 처음 메시지와 그에 달린 답글을 함께 읽을 수 있어요. 내가 참여한 스레드는 Mac의 채널 목록 위에 있는 스레드에 모여요. 새 답글이 있는 스레드는 굵게 보여요.',
        ], [
          '채널이나 다이렉트 메시지에서 이어 가고 싶은 메시지를 찾아요.',
          '메시지의 ‘스레드에 답글’을 선택해 스레드를 열어요.',
          '스레드 입력란에 답을 보내고 원래 메시지 아래에 표시되는지 확인해요.',
        ]],
        ['files', '공유한 자료 찾기', [
          '메시지 내용은 Mac에서 ⌘K로 검색을 열어 찾을 수 있어요. 특정 파일이나 주소가 필요하면 파일을 공유한 채널이나 다이렉트 메시지의 파일·링크를 여는 편이 빨라요.',
        ], [
          'Mac에서 다이렉트 메시지 오른쪽 위의 옆 칸을 열고 다이렉트 메시지 정보에서 파일·링크를 펼쳐요.',
          '파일과 링크가 모두 여덟 개 이하면 목록에서 바로 선택해요. 아홉 개부터는 검색란에 파일 이름, 링크 주소, 보낸 사람 이름 중 하나를 입력할 수 있어요.',
          '파일 이름을 눌러 내용을 확인하거나, 항목 옆의 메시지로 이동을 눌러 파일을 공유한 원본 메시지를 읽어요.',
        ]],
        ['photos', '사진과 동영상 보내기', [
          '한 번에 5개까지, 하나에 20MB까지 보낼 수 있어요. 큰 사진과 동영상은 앱이 보내기 전에 줄이고, 20MB가 넘는 다른 파일은 zip으로 묶어 20MB 안이면 보내요. 사진과 동영상을 그대로 보내려면 설정의 화면에서 사진·동영상 화질을 원본으로 바꾸세요. 20MB가 넘는 것은 원본이어도 줄여요.',
          '여러 장을 함께 보내면 한 묶음으로 보여요. 사진을 크게 연 뒤 Mac에서는 방향키로, iPhone에서는 옆으로 쓸어 다음 사진을 볼 수 있어요.',
          '앱은 사진과 동영상에서 촬영 위치를 빼고 보내요. 빼지 못한 위치가 있으면 보내기 전에 물어요.',
        ]],
        ['unsent', '보내지 못한 메시지 다시 보내기', [
          '작성하던 글과 붙인 파일은 앱을 껐다 켜도 남아요. 연결이 끊긴 동안 보낸 메시지에는 시계가 보이고, 다시 연결되면 쓴 차례대로 저절로 보내요.',
          '봇을 부른 메시지는 5분, 다른 메시지는 하루가 지나면 저절로 보내지 않아요. 이렇게 보내지 못한 메시지에는 ↻와 ✕가 보여요. ↻를 누르면 다시 보내고, ✕를 누르면 삭제해요.',
          '연결을 기다리는 동안 앱을 껐다 켜면 iPhone은 이어서 저절로 보내고, Mac에서는 ↻를 눌러 보내요.',
        ]],
        ['bookmarks', '메시지 북마크하기', [
          '메시지의 ⋯에서 북마크를 누르면 나중에 다시 찾을 수 있어요. Mac에서는 채널 목록 위의 북마크에 모두 모이고, iPhone에서는 채널 정보의 북마크에서 그 채널의 것을 볼 수 있어요.',
        ]],
      ],
      links: [['doc-channels', '채널에서 대화하기'], ['doc-dms', '다이렉트 메시지 보내기']],
    },
    'doc-bot-chat': {
      title: '메시지에서 봇 활용하기',
      description: '지금까지 나온 이야기의 요점을 정리하거나, 다음에 무엇을 할지 함께 찾아요.',
      sections: [
        ['mention', '@로 봇 부르기', [
          '동료가 채널에 연결한 개인 봇을 @로 부를 수 있어요. 답을 보내려면 동료의 Mac에서 앱과 에이전트가 연결돼 있어야 해요. 서비스 봇은 Mac에서 채널에 배치하고 멘션을 켠 경우에만 목록에 나타나고, iPhone의 채널에서도 부를 수 있어요.',
        ], [
          '채널 또는 다이렉트 메시지의 입력란에 @를 입력하고 목록에서 봇을 선택해요.',
          '“오늘 결정과 남은 이슈를 정리해 줘”처럼 결과와 범위를 입력해요. 처음 요청할 때는 자료를 받을 플랫폼과 전송 범위를 확인한 뒤 허용해요.',
          '멘션을 보낸 곳에서 답변을 확인해요. 빠진 조건이 있다면 봇을 다시 선택해 무엇을 더 살펴볼지 알려 줘요.',
        ]],
        ['catch-up', '안 읽은 메시지 요약하기', [
          'Mac에서 내 봇을 사용하는 채널에 안 읽은 메시지가 10개 이상이면 놓친 내용 요약이 표시될 수 있어요. 요약에는 해당 플랫폼에 참고 자료로 보내도록 허용한 작성자의 글만 포함돼요.',
        ], [
          '안 읽은 메시지가 있는 채널을 열고 상단 안내의 요약을 눌러요.',
          '작업 공간에서 요약과 원래 메시지를 확인해요. 함께 알아야 할 내용이 있으면 보낼 답만 선택해 공유해요.',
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
        ['acp', 'ACP 에이전트 선택하기', [
          'ACP는 앱과 에이전트가 메시지를 주고받는 규약이에요. Kiro와 Gemini CLI처럼 대화형으로 연결된 ACP 에이전트는 Oh! About 작업 화면에서 메시지와 답변을 주고받아요. 앱이 목록의 실행 명령과 ACP 인자를 사용해요. 터미널로 여는 에이전트는 작업 폴더의 터미널 탭에서 CLI로 사용해요.',
          '현재 플랫폼 44개 중 22개는 앱 안에서 요청을 보내고 답을 받을 수 있어요. 나머지 22개는 Mac 터미널에서 직접 사용하며 앱이 채널 자료를 전송하지 않아요.',
          'ACP는 먼저 실행 파일을 감지해요. 사용 가능이 표시되어도 모델 목록을 받거나 첫 작업을 열 때 제공자가 로그인을 요구할 수 있어요.',
        ]],
        ['defaults', '기본 플랫폼과 먼저 열 작업 정하기', [
          '기본 플랫폼은 새 작업과 새 채널, 다이렉트 메시지의 내 봇에 쓰여요. 메시지 입력란의 플랫폼 이름을 누르면 그곳에서 사용할 봇의 플랫폼과 모델을 따로 선택할 수 있어요.',
        ], [
          '설정 › 에이전트의 기본 플랫폼에서 연결된 대화형 에이전트를 선택해요. 에이전트의 ⋯ 메뉴에서도 기본 플랫폼을 정할 수 있어요.',
          '자주 사용하는 폴더가 있다면 기본 작업 폴더의 폴더 선택에서 지정해요. 개별 작업을 열 때 다른 폴더를 선택할 수 있어요.',
          '왼쪽의 에이전트에서 새 작업을 열어 에이전트와 작업 폴더를 선택하고 작업 시작을 눌러요. 처음이라면 빈 폴더에서 “이 폴더를 바꾸지 말고, 어떤 작업을 도와줄 수 있는지 알려 줘”라고 보내 응답을 확인해요.',
        ]],
        ['options', '모델과 승인 방식 선택하기', [
          '모델과 승인 방식, 에이전트가 제공한 설정은 작업 입력란에서 선택해요. 새 작업은 그 플랫폼에서 마지막으로 선택한 값으로 시작하고, 묻지 않게 하는 설정은 기억하지 않아요. ACP는 제공자가 목록을 알려 주는 경우에만 선택 항목이 표시돼요. 목록을 받는 중이거나 제공자가 항목을 알려 주지 않으면 에이전트 기본값으로 시작할 수 있어요.',
          'ACP의 매번 묻기는 에이전트가 요청할 때 승인 카드를 표시해요. ‘파일 수정은 묻지 않기’는 경로가 확인된 작업 폴더 안의 읽기·검색·편집을 자동으로 허용해요. 명령 실행이나 폴더 밖 접근은 물어요. ‘묻지 않기’는 확인을 거쳐 권한 요청 대부분을 허용해요. 어느 방식에서든 비밀 파일, 보호 파일, 모드 변경에 대한 요청이 오면 앱이 확인을 받아요.',
          '에이전트 자체의 자동 실행 모드에서는 승인 요청이 오지 않은 작업도 실행될 수 있어요. 처음에는 매번 묻기를 선택하고, 에이전트가 ‘대화만’이나 ‘계획만 세우기’를 제공하는지 확인해요. 개별 에이전트 작업에서 선택한 설정은 그 작업에만 적용돼요.',
        ]],
        ['share-bot', '개인 작업과 봇 호출', [
          '개인 작업에서 조사한 내용은 답변과 파일을 선택해 채널이나 다이렉트 메시지에 공유해요. 채널에서 동료가 부를 봇은 메시지 입력란의 플랫폼 이름을 눌러 선택해요.',
          '봇 호출을 받으려면 연결한 Mac에서 앱이 온라인이어야 해요. 다른 사람의 호출 전에 확인을 요청받으면 앱의 설정 › 봇 › 안전 확인을 보세요. 해당 에이전트의 ⋯에서 안전 확인을 다시 할 수 있어요.',
        ]],
      ],
      links: [['doc-personal-bots', '개인 봇 설정'], ['doc-agent-workspace', '작업 공간에서 이어 가기'], ['doc-troubleshooting', '에이전트 연결 문제 해결']],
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
          '최신 정보가 필요한 질문이면 봇이 웹을 찾아보고, 참고한 주소를 답에 적어요.',
        ]],
      ],
      links: [['doc-agents', 'Mac의 에이전트 연결'], ['doc-service-bots', '서비스 봇 알아보기'], ['doc-privacy', '에이전트가 받는 내용']],
    },
    'doc-service-bots': {
      title: '서비스 봇',
      description: '내 Mac에서 실행할 봇을 만들고, 채널이나 다이렉트 메시지에 넣고, 누가 부를 수 있는지 정해요.',
      sections: [
        ['availability', '서비스 봇이 보이지 않을 때', [
          '서비스 봇은 기본적으로 꺼져 있어요. 서버 관리자가 기능을 켜고 이 기능을 지원하는 앱으로 접속하면 Mac 왼쪽 막대에 서비스 봇이 표시돼요. 외부 서비스 연결은 관리자가 별도로 활성화해야 해요.',
        ]],
        ['create', '실행할 Mac에서 만들기', [
          '새 봇은 주인만 부를 수 있어요. 에이전트가 필요한 작업은 실행할 Mac에 에이전트를 먼저 연결하세요.',
        ], [
          '서비스 봇 화면에서 새 서비스 봇을 누르고 맡길 일을 입력해요. 아래 예시에서 선택해도 돼요.',
          '만들기를 눌러요. 이름, 일할 폴더, 코드 저장소는 자세한 설정에서 정할 수 있어요. 예시에서 선택한 봇의 자동 실행은 내용을 확인한 뒤 켜요.',
        ]],
        ['placement', '봇을 넣고 호출 범위 정하기', [
          'Mac에서 참여한 채널이나 다이렉트 메시지를 열어요. 상단의 서비스 봇 아이콘을 누르고 내 봇 옆의 넣기를 누르세요. 한 곳에 넣을 수 있는 내 봇은 하나예요. 같은 화면에서 바꾸거나 뺄 수도 있어요.',
          '봇 설정에서 나만, 봇이 있는 채널의 사람들, 선택한 사람 중 하나를 선택해요. 채널에서 이름으로 부르기를 켜야 @로 요청할 수 있어요.',
        ]],
        ['automations', '자동 실행과 서비스 연결', [
          '정해 둔 시각이 되거나 연결한 서비스에서 소식이 오면 봇이 일을 시작하게 할 수 있어요. 자동 실행을 처음 켤 때는 봇이 사용할 에이전트에 자료를 보내도 되는지 물어요. 허용하지 않으면 꺼진 채로 남아요. 설정 › 에이전트에 보내는 자료에서 서비스 봇 요청의 허용을 철회하면 자동 실행도 멈춰요.',
          'GitHub, GitLab, Jira, Slack, Google 연결은 Mac의 설정 › 연결한 서비스에서 모아 볼 수 있어요. 회사에서 Google 앱을 한 번 등록해 두면 구성원은 로그인만 하면 돼요.',
        ]],
        ['review', '실행 결과와 승인 요청 확인하기', [
          'Mac 왼쪽의 서비스 봇에서 봇을 열어 진행 중인 작업과 최근 결과를 확인해요. 봇이 승인을 요청하면 하려는 일을 읽고 승인하거나 거절해요. 예를 들어 빌드 알림을 채널에 연결하면 외부에서 받은 테스트 결과가 그 채널에 올라와요. 봇을 실행하는 Mac이 꺼져 있으면 켜질 때까지 최대 24시간 기다려요.',
          '폰의 서비스 봇 탭에서 진행 상태와 결과를 보고, 일을 시키거나 멈추고, 승인 요청에 답할 수 있어요. 봇이 확인을 기다리거나 일을 하지 못하면 주인의 폰으로 알림이 와요. 봇을 실행하는 Mac이 켜져 있어야 해요. 봇 만들기와 삭제, 연결, 설정은 Mac에서 해요.',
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
          '여러 사람이 선택할 수 있도록 질문과 선택지를 채널에 올려요. 투표 문서에서 직접 만들거나 봇과 함께 준비하는 법을 확인할 수 있어요.',
        ]],
        ['games', '게임 시작하기', [
          '이야기를 나누다가 Mac이나 iPhone에서 돌림판과 사다리를 열거나 참가자를 모을 수 있어요. 게임 문서는 종류를 선택하는 곳과 함께 참여하는 과정을 안내해요.',
        ]],
      ],
      links: [['doc-games', '채널에서 게임 시작하기'], ['doc-polls', '투표 열고 마감하기']],
    },
    'doc-games': {
      title: '게임',
      description: '채널에서 돌림판을 돌리거나, 함께할 사람을 모아 게임을 해요.',
      sections: [
        ['create', '게임 선택하고 올리기', [
          '종류에 따라 결과가 바로 나오거나 상대가 수락하거나 참가한 뒤 시작해요. 에이전트 심판이 필요한 게임은 판정 자료를 보낼 동의가 없으면 해당 판정을 보류해요.',
        ], [
          '채널 입력란 옆에 있는 +에서 게임을 열어요. Mac에서는 채널 입력란에 /게임을 입력해도 선택 창을 열 수 있어요.',
          '돌림판을 선택한 경우 후보를 직접 입력하거나 사람을 선택하고 돌리기를 눌러요. 참가자가 필요한 게임은 모집 올리기 또는 도전 올리기를 눌러요.',
          '게임을 시작한 곳의 카드에서 진행 상황을 봐요. 내 차례가 되면 입력란 위에도 표시돼요.',
        ]],
        ['dice', '둘이서 주사위 굴리기', [
          '가장 높은 사람을 뽑도록 시작하면 큰 수가 이겨요. 동점이면 카드에 표시된 참가자끼리 한 번 더 굴려요.',
        ], [
          '채널의 + 메뉴에서 게임을 연 뒤 주사위를 선택해요.',
          '참가 방식을 모집해서 시작으로 두고 모집 올리기를 눌러요.',
          '함께할 사람이 모집 카드에서 참가를 누르면, 모집한 사람이 카드에서 게임을 시작해요.',
          '각자 카드에서 굴리기를 눌러요. 각자의 눈과 최종 결과가 같은 카드에 표시돼요.',
        ]],
        ['fairness', '결과가 공정한지 확인하기', [
          '돌림판이나 주사위처럼 무작위로 정하는 값은 게임을 시작하기 전에 정해져 중간에 바꿀 수 없어요. 게임이 끝나면 앱이 결과를 다시 계산하고, 다르면 카드에 표시해요. 끝난 게임 카드의 더 보기 메뉴에서 ‘조작 없는지 확인’을 눌러 직접 볼 수도 있어요.',
        ]],
        ['suggestion', '봇에게 사다리 제안 부탁하기', [
          '채널에서 개인 봇을 @로 선택해 참여할 사람과 사다리 항목을 알려 주세요. 제안 카드가 미리보기로 보이면 항목을 확인하고 올려요. 바로 게시됐으면 채널의 게임 카드를 확인해요.',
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
          '투표 카드에서 선택지별 득표를 확인하고, 참여한 사람 수를 눌러 누가 무엇을 선택했는지 봐요. 이름은 채널 구성원 모두에게 보여요.',
        ]],
        ['suggestion', '함께 이야기한 후보로 투표하기', [
          '채널의 개인 봇을 @로 선택하고, 함께 이야기한 후보를 투표로 만들어 달라고 요청해요. 제안이 미리보기로 나타나면 질문과 선택지를 확인한 뒤 올려요. 바로 게시됐으면 채널에서 투표 카드를 확인해요.',
        ]],
      ],
      links: [['doc-games', '함께 게임하기'], ['doc-bot-chat', '메시지에서 봇 부르기']],
    },
    'doc-agent-workspace': {
      title: '에이전트 작업 공간',
      description: '내 Mac의 에이전트와 자료를 살펴보고, 함께 나눈 이야기를 이어 가요.',
      sections: [
        ['private-task', '나만 보는 작업 열기', [
          '작업 중에 도구가 파일에 접근하거나 변경할 수 있으므로 사용 범위와 승인 요청을 확인하세요. 작업 결과는 보낼 내용을 선택하기 전까지 작업 공간에 남아요.',
        ], [
          '왼쪽의 에이전트에서 새 작업을 열어요. 채널이나 다이렉트 메시지에서 시작할 때는 그곳의 작업 공간을 열어요.',
          '연결한 에이전트와 작업 폴더를 확인하고, 필요한 참고 파일을 추가해요.',
          '알아보고 싶은 내용을 보내고, 도구 사용이나 파일 변경을 요청받으면 작업에 필요한 범위인지 확인해요.',
          '에이전트가 일하는 동안에는 지금 하는 일이 입력란 위에 한 줄로 보여요. 에이전트가 할 일을 정하면 그 위에 할 일과 끝난 수가 나타나요. 맡아서 일하는 보조 에이전트를 누르면 자세한 내용을 볼 수 있고, 하나씩 또는 모두 멈출 수 있어요.',
        ]],
        ['commands', '/로 스킬과 명령 찾기', [
          '작업 입력란에 /를 입력하면 사용할 수 있는 스킬과 명령이 목록으로 보여요. Mac과 iPhone 모두, 어느 플랫폼에서나 / 하나로 찾아요. 목록에 나오는 스킬과 명령은 플랫폼에 따라 달라요.',
          '글을 쓰던 중에도 띄어 쓴 뒤 /를 입력하면 스킬과 MCP 서버, 모델 바꾸기처럼 바로 할 수 있는 명령을 선택할 수 있어요. 쓰던 글은 그대로 남아요.',
        ]],
        ['tools', '도구 추가하기', [
          '도구 화면에서 플러그인, MCP, 스킬을 찾아 추가를 누르면 연결한 에이전트에서 함께 사용할 수 있어요. 로그인이 필요한 도구는 추가한 뒤 로그인을 눌러 연결해요.',
          'GitHub와 Slack은 정보 입력을 눌러 토큰을 넣어요. Figma는 Figma 앱의 Dev Mode에서 MCP 서버를 켠 뒤 연결해요. Figma의 유료 좌석이 필요해요.',
          'Claude나 Codex 같은 에이전트에서 이미 쓰던 도구가 있으면 쓰던 도구 가져오기로 찾아 다른 에이전트에서도 사용할 수 있어요. 원래 설정은 바뀌지 않아요.',
          'Gemini CLI는 신뢰하지 않은 폴더에서 도구를 사용하지 않을 수 있어요. 안내가 보이면 터미널에서 gemini를 열고 그 폴더를 신뢰해요.',
        ]],
        ['keep-going', '하던 작업 이어 가기', [
          '같은 요청을 되풀이하려면 작업의 ⋯에서 정해진 시각에 되풀이하기를 선택하고 요일과 시각을 정해요. 앱이 켜져 있고 Mac이 깨어 있을 때 실행돼요.',
          '다른 방향으로도 진행해 보려면 ⋯에서 복사해서 이어 하기를 선택해요. 지금까지의 기록을 가진 새 작업이 열리고 원래 작업은 그대로 남아요.',
          'Mac이 켜져 있으면 iPhone에서도 같은 작업에 요청과 파일을 보내고, 승인 방식을 바꾸고, 답이 고친 파일을 되돌릴 수 있어요.',
        ]],
        ['team-flow', '개발 결과를 QA에 넘기기', [
          '진행 단계의 ‘할 일과 차례 알림’을 켠 채널에서 단계별 제안을 받을 수 있어요. 각자 실행할 Mac에서 에이전트를 연결하고, 설정 › 작업 공간에서 ‘내 차례에 에이전트가 할 일 제안’이 켜져 있는지 확인해요.',
        ], [
          '채널에 목표와 참고할 자료를 올리고 개발과 QA 단계를 설정해요. 각 단계의 담당 역할과 구성원을 확인해요.',
          '개발 담당자가 작업 결과를 검토해 공유하고 QA 단계로 넘겨요. QA 담당자의 에이전트가 기획과 앞 단계의 결과를 참고해 검증할 일을 제안해요.',
          'QA 담당자가 제안을 검토하고 할 일을 승인해요. 시작을 누르면 자기 작업 공간에서 진행돼요. 정책이 모호하면 결정을 부탁하세요. 작업 공간에서 “이거 끝났어”나 “이건 안 할래”라고 말해도 할 일의 상태가 바뀌고, 바로 되돌릴 수 있어요.',
          '진행 단계에서 답을 기다리는 항목을 확인해요. 담당자가 결과를 승인해 채널에 공유하고 다음 단계로 넘겨요.',
        ]],
        ['channel-work', '채널 자료로 협업 시작하기', [
          '담당자가 작업 공간 열기를 누르면 나만 보는 작업 공간이 열려요. 진행 단계가 있는 채널에 목표나 참고 링크가 있으면 ‘채널 내용 먼저 살펴보기’를 눌러 내 역할에 맞는 첫 작업을 시작할 수 있어요. 기존 작업을 연결해 이어 갈 수도 있어요.',
          '동료의 판단이 필요하면 에이전트 답변의 결정 부탁하기에서 받을 사람과 내용을 확인해 보내요. 받은 사람은 질문에 바로 답하거나, 질문의 ⋯ 메뉴에서 ‘내 작업 공간에서 검토’를 선택해 답을 준비할 수 있어요. 합의한 내용이면 ‘결정 목록에도 남기기’를 켜고 보내요. 결정이 기록되면 요청한 사람은 결정을 반영해 이어가기를 눌러 다음 작업을 진행해요.',
        ]],
        ['continue', '메시지로 받은 요청 이어 가기', [
          '요청 아래 넘기기 카드가 보이면 원래 메시지를 읽고 요청을 가져올지 선택해요. 이어받은 내용과 자료가 맞는지 확인한 다음 내 에이전트와 정리해요.',
        ]],
      ],
      links: [['doc-agents', '에이전트 연결'], ['doc-sharing', '정리한 답을 요청한 사람에게 보내기']],
    },
    'doc-sharing': {
      title: '요청 이어받기와 결과 공유',
      description: '에이전트가 정리한 내용에서 보낼 문장과 파일을 선택해요.',
      sections: [
        ['handoff', '요청을 작업 공간으로 가져오기', [
          '결과는 원래 요청 카드에 답글로 표시돼요. 요청한 사람도 그곳에서 확인할 수 있어요.',
        ], [
          '메시지로 받은 요청을 읽고 카드의 넘기기를 선택해요.',
          '작업 공간에서 이어받은 요청과 자료를 확인하고 결과를 준비해요.',
          '채널에 공유 또는 다이렉트 메시지에 공유를 선택해 요청 카드에 답을 보내요.',
        ]],
        ['review', '받는 곳과 첨부 파일 확인하기', [
          '홈에서 만든 결과는 보낼 곳을 직접 선택할 수 있어요. 선택한 문장과 파일만 공유돼요.',
        ], [
          '보내려는 에이전트 답변에서 공유를 열어요.',
          '에이전트 답변 공유 창에서 대상 채널 이름이나 사람 이름을 검색해 선택해요.',
          '받는 곳과 보낼 문장을 다시 읽고, 함께 보낼 파일을 선택한 뒤 전송해요.',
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
          '비밀번호를 잊어 이메일로 새로 정하면 참여하던 채널과 다이렉트 메시지를 다시 볼 수 있어요. 다른 사람이 내 이메일로 메시지를 보지 못하도록 이메일 계정에 2단계 인증을 켜 두세요.',
        ]],
        ['profile', '다른 사람에게 보이는 내 정보', [
          '비공개 프로필을 켜면 어디서나 이름과 직함, 이메일, 사진 대신 졸린 수달 같은 임시 이름만 보여요. Mac은 설정 › 계정, iPhone은 설정의 내 프로필에서 켜고 꺼요. 끄면 전에 적어 둔 이름과 사진이 그대로 돌아와요.',
          '회사 메일로 가입한 계정은 처음에 공개이고, 그 밖의 계정은 비공개예요. 회사 계정은 공개로 두어도 회사 밖의 워크스페이스에서는 늘 임시 이름으로 보여요.',
          '이메일은 회사 워크스페이스 안에서만 보여요. 임시 이름이 마음에 들지 않으면 다시 뽑기를 눌러 바꿀 수 있어요.',
          '내 이메일 주소를 이미 아는 사람은 주소 전체를 입력해 나를 찾을 수 있어요. 앱 관리자와 내 회사의 관리자는 사용자 관리에서 내가 적은 이름, 직함, 이메일을 볼 수 있어요.',
        ]],
        ['agents', '에이전트나 봇에 보내는 정보', [
          '개인 봇은 연결된 Mac에서 요청을 처리해요. 작업 파일과 질문 등은 선택한 플랫폼의 정책에 따라 처리될 수 있어요.',
          'Mac은 설정 › 에이전트에 보내는 자료, iPhone은 설정 › 에이전트 › 에이전트에 보내는 자료를 열어요.',
          '플랫폼을 선택하고 봇 요청과 요약, 서비스 봇, 작업 공간, 게임 출제와 판정을 따로 켜고 꺼요. 플랫폼을 선택하기만 해서는 전송을 허용하지 않아요. 작업 공간은 처음부터 켜져 있고, 끄면 바로 멈춰요.',
          '용도를 켜면 앞으로 참여할 채널에도 적용돼요. 한 채널을 끄면 지금 참여 중인 나머지 채널만 허용돼요. 다이렉트 메시지와 다른 사람이 내 글을 참고하는 권한은 각각 관리해요.',
          '서비스 봇을 채널에 넣기 전에 누가 부를 수 있는지, 승인 방식과 일할 폴더를 확인하세요. 외부 서비스를 연결했다면 해당 연결에 허용한 범위도 확인하세요.',
        ]],
        ['control', '계정과 자료 관리', [
          '계정 삭제를 지원하는 서버에서는 Mac의 설정 › 계정 맨 아래나 iPhone 설정의 내 프로필에서 계정 삭제를 선택해요. 관리하는 워크스페이스에 다른 구성원이 있으면 먼저 관리자 권한을 넘겨야 할 수 있어요. 자세한 보관 기준과 문의 방법은 개인정보처리방침과 지원 페이지에서 확인하세요.',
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
          '비밀번호를 잊었으면 로그인 화면에서 ‘비밀번호를 잊었나요?’를 누르세요. 관리자에게 임시 비밀번호를 받았을 때도 인증번호로 본인 확인을 해야 해요. 새 비밀번호를 정한 뒤 이전 메시지가 보이지 않으면 다른 구성원의 앱이 켜질 때까지 기다려 주세요.',
          '로그인된 기기가 남아 있으면 그 기기에 뜨는 요청을 승인해 주세요. 승인할 기기가 없으면 혼자 사용하던 채널의 이전 메시지와 메모, 봇 기억은 다시 볼 수 없어요.',
        ]],
        ['agent-connection', '에이전트를 연결할 수 없어요', [
          '설정 › 에이전트에서 이 Mac의 연결 상태를 확인해요.',
        ], [
          '연결 안 됨이면 에이전트 옆의 연결을 눌러요. 설치 필요 또는 에이전트를 찾지 못했다는 메시지가 뜨면 ⋯의 설치·사용 안내를 따라 CLI를 설치해요. 터미널에서도 실행 파일을 찾을 수 없다면 제공자의 PATH 설정을 먼저 확인해요.',
          '로그인 필요 또는 로그인 확인 불가가 보이면 로그인 버튼이나 ACP 에이전트의 ⋯에서 로그인을 열어요. 인증은 열린 터미널에서 마치고 앱에서 다시 확인을 눌러요.',
          '사용 가능인데 작업이 열리지 않으면 에이전트 이름과 오류를 먼저 확인해요. ACP 에이전트가 로그인을 요청한 경우에만 해당 제공자에 다시 로그인한 뒤 작업을 재시도해요.',
        ]],
        ['mac-offline', 'iPhone에서 보낸 작업이 시작되지 않아요', [
          'iPhone에서 시킨 개인 작업은 선택한 Mac에서 실행돼요. 그 Mac이 깨어 있고 인터넷에 연결돼 있어야 하고, iPhone과 같은 계정으로 Oh! About을 실행하고 있어야 해요.',
        ], [
          'Mac을 깨우고 인터넷 연결을 확인한 뒤 Oh! About을 열어요. iPhone과 같은 계정인지도 확인해요.',
          'iPhone의 에이전트 탭에서 연결된 기기에 있는 Mac 이름과 연결 상태를 확인해요. Mac이 여러 대면 이름을 눌러 사용할 Mac을 선택해요.',
          '‘폰에서 작업 공간 사용이 꺼져 있어요’가 보이면 그 Mac의 설정 › 작업 공간에서 ‘폰에서 작업 공간 사용’을 켜요.',
          'Mac이 다시 연결되면 요청을 다시 보내요. 보내지 못한 요청은 나중에 저절로 실행되지 않아요.',
          'Mac은 연결됐는데 로그인하라는 안내가 나오면 에이전트의 로그인 문제예요. Mac의 설정 › 에이전트에서 로그인한 뒤 다시 보내요.',
        ]],
        ['agent-options', 'ACP 모델이나 설정 목록이 비어 있어요', [
          '목록을 받지 못했다는 안내가 나오면 입력란의 플랫폼 이름을 누르고 다시 받기를 선택해 보세요. 아직 받은 적이 없으면 지금 받기가 표시될 수 있어요. 에이전트가 선택 가능한 항목을 알려 주지 않으면 그 에이전트의 기본값을 사용해요.',
          '작업까지 실패하면 에이전트 이름, Mac 앱과 CLI 버전, 연결 화면의 상태, 오류 문구를 지원에 알려 주세요.',
        ]],
        ['bot', '봇이 답하지 않아요', [
          '먼저 메시지 입력란에 @를 입력해 봇이 목록에 보이는지 확인해요. 개인 봇은 연결한 Mac과 앱이 켜져 있어야 하고 서비스 봇은 있는 채널, 이름으로 부르기 설정, 부를 수 있는 사람과 봇을 실행하는 Mac이 켜져 있는지 확인하세요.',
          '내 봇이 동료에게 답하지 않으면 메시지 입력란의 봇 플랫폼과 내 Mac에 온 승인 요청을 확인해요. CLI를 업데이트했다면 설정 › 봇 › 안전 확인을 보세요.',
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
      previous: 'Previous', next: 'Next', updates: 'Changelog', download: 'Mac installation guide', releases: 'Versions', latestRelease: 'View latest release',
    },
    groups: ['Get started', 'Chat and collaborate', 'Agents and bots', 'Help and safety'],
    releaseDescription: 'What changed in each version of Oh! About.',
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
          'Version 1.0.97 and earlier do not update to 1.0.0 on their own. Quit the app, move OhAbout in Applications and the ~/Library/Application Support/ohabout folder to the Trash, then install it again. On iPhone, delete the app and get it again from TestFlight.',
        ]],
        ['join', 'Accept an invitation and sign up', [
          'Your account can be approved before you receive access to a conversation. If you can sign in but cannot see the conversation, ask the person who invited you to check your access.',
        ], [
          'If your team sent you an invitation link, open it first. After you sign in with the invited email address, you can see the channel name before you join.',
          'Choose the sign-up or access request option on the sign-in screen and enter your name, email, and password.',
          'The app administrator approves the first company administrator. If your company administrator allows automatic signup, you can join by verifying an email from the same domain. Enter the verification code from your email if asked. If the app shows approval is pending, sign in after it comes through.',
        ]],
        ['personal-task', 'Start a personal task', [
          'You can start without a channel invitation. Finish setup, then select Open your first agent task in the getting started list. If you have no agent yet, connect one in Settings.',
        ]],
        ['first-message', 'Send your first message', [
          'To talk with one person, open Direct messages from the left side of the app.',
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
      description: 'Write notes on the Home calendar, and find the notifications you need to act on or read.',
      sections: [
        ['home', 'Write notes on the calendar', [
          'Home on your Mac is a calendar and a notepad. Days with notes have a dot, and what you write saves by itself and shows on your other devices.',
        ], [
          'Open Home from the icon bar on the left.',
          'Select a day on the calendar and write in the notepad. For a note without a date, select + in the My notes list.',
          'Select Large view to see note titles on each day. On iPhone, tap the button at the top left and open Calendar or Notes.',
        ]],
        ['notifications', 'Open a conversation or task from a notification', [
          'App badges and macOS notifications depend on your unread activity and device settings. Choose Unread only in the list to hide the ones you have read.',
        ], [
          'On Mac, select the bell at the top right.',
          'Choose an item that needs your input, a thread with new replies or a task with a new answer.',
          'Open an item waiting for your input and read the request before responding or approving it.',
        ]],
        ['phone-home', 'Find your way around on iPhone', [
          'Move between Channels, Direct messages, Agents and Service bots at the bottom of the screen. An icon shows a number when something is waiting for you, and a dot when there are new messages or answers.',
          'Tap the button at the top left, or swipe right from the left edge, to open the list. It has your calendar, notes, channels to browse and recent places, with Settings and Search at the bottom.',
          'Search finds channels, direct messages and agent tasks. It also looks through message text while your Mac is on.',
        ]],
        ['usage', 'Check your agent usage limits', [
          'See how much of your default platform’s limit you have used to the left of the bell in the top bar on Mac, or in the ring at the top right on iPhone. Select it to see the limits for each connected platform and when they refill. On iPhone, your default platform appears first, and swiping up shows the rest.',
          'If your Mac is off, iPhone shows the last values it received. Some platforms do not report their limits.',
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
          'Anyone can create a workspace, and whoever creates it becomes its administrator. Accounts limited to company workspaces can only create one under a workspace they manage. To place one under a workspace you manage, choose it in Create under.',
        ], [
          'Open the workspace menu at the top left and choose New workspace.',
          'Enter a name and add a description if you need one. Search by name to add people who already have accounts as initial members. If someone keeps their name or email private, enter their full email address to find them.',
          'Create it, then select it from the workspace list to see its channels and members.',
        ]],
        ['members', 'Manage members and administrators', [
          'Workspace administrators can add people who already have accounts. A workspace needs at least one active administrator, so assign a replacement before changing the last administrator’s role.',
        ], [
          'Open workspace settings and member management from the workspace menu. If you see the view-only member option, you can read the member list.',
          'Open the member search, look up someone by name or full email address, and add them.',
          'To give someone administrator access, find them in the list and make them an administrator. Manage roles or remove a member from the same list.',
        ]],
        ['invite', 'Invitations and access', [
          'A workspace administrator can create an email invitation for someone outside the workspace. The recipient must use the specified email address, and the link works for 7 days. Each channel has its own membership.',
        ], [
          'In the channel you want them to join first, open Invite people and choose Invite link.',
          'Enter the recipient’s email and create the link. Mac copies the link, and iPhone opens the share sheet. Send it to the person you are inviting.',
          'When they sign in with that email address and accept the invitation, they join right away. Check the workspace and channel member lists.',
        ]],
      ],
      links: [['doc-channels', 'Talk in a channel'], ['doc-agent-workspace', 'Workspace for work on your Mac']],
    },
    'doc-channels': {
      title: 'Channels',
      description: 'Use channels to keep a topic, its threads, and shared files together.',
      sections: [
        ['create', 'Create a channel', [
          'Only invited people can join a private channel. Anyone in the workspace can find a public channel in Browse channels and join it. Depending on the channel settings, they can also read earlier messages.',
        ], [
          'Choose a workspace on the left, open Channels, then select New channel.',
          'Enter a name in Channel name, for example Saturday walks. Under People to add, select the people to invite. You can also invite people later.',
          'Choose the visibility and workflow style. Open More settings to add a description or select another workspace.',
          'Create the channel and send the first message.',
        ]],
        ['invite', 'Add more people to a channel', [
          'An email invitation link works for the specified address. You can revoke an unused link in the list where you created it. People who join can read messages right away, without waiting for another member.',
        ], [
          'Open Invite people from the channel menu.',
          'If they already belong to the workspace, select them under Find people. You can select several people and invite them together.',
          'To invite someone by email, enter their address under Invite link, create the link and send it to them.',
          'Check the member list to see when the person joins.',
        ]],
        ['conversation', 'Start a conversation', [
          'Open a channel and send a message. To continue from one message, open its replies. To find an earlier attachment, check Files and links in the channel.',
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
          'If you have talked with someone before, reopen their conversation in the Direct messages list.',
        ], [
          'Open Direct messages and look up a person by name or full email address in the new conversation option, or choose the message action from their profile.',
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
      description: 'Keep replies with their original message, send photos and find things people shared earlier.',
      sections: [
        ['threads', 'Reply in a thread', [
          'You can read the original message and its replies together in the thread. Threads you are part of are collected under Threads, above the channel list on Mac. Threads with new replies are bold.',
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
        ['photos', 'Send photos and videos', [
          'You can send up to 5 files at a time, up to 20 MB each. The app makes large photos and videos smaller before sending them, and zips other files over 20 MB and sends them if the zip fits. To send photos and videos as they are, open Appearance in Settings and set Photo and video quality to Original. Anything over 20 MB is still made smaller.',
          'Photos sent together appear as one group. Open one to view it larger, then use the arrow keys on Mac or swipe on iPhone to see the next one.',
          'The app removes the location where a photo or video was taken before sending it. If it can’t remove a location, it asks you first.',
        ]],
        ['unsent', 'Resend a message that did not go through', [
          'Drafts and attached files stay after you quit the app. Messages you send while offline show a clock and go out by themselves, in the order you wrote them, once you are connected again.',
          'A message that mentions a bot is no longer sent automatically after 5 minutes, and any other message after a day. A message that could not be sent shows ↻ and ✕. Choose ↻ to send it again or ✕ to delete it.',
          'If you quit and reopen the app while a message is waiting, iPhone keeps sending it by itself. On Mac, choose ↻ to send it.',
        ]],
        ['bookmarks', 'Bookmark a message', [
          'Choose Bookmark from a message’s ⋯ menu to find it again later. On Mac, all of them are under Bookmarks above the channel list. On iPhone, open Bookmarks in a channel’s info to see the ones from that channel.',
        ]],
      ],
      links: [['doc-channels', 'Talk in a channel'], ['doc-dms', 'Send a direct message']],
    },
    'doc-bot-chat': {
      title: 'Use bots in chat',
      description: 'Ask for a summary of what people said or get help deciding what to do next.',
      sections: [
        ['mention', 'Mention a bot with @', [
          'When a teammate has a personal bot set up in this channel, you can mention it with @. Their Mac must be online with the app and agent connected to reply. Service bots appear in the list once they are added to the channel and can be called by name, which you set up on Mac. You can then mention them in channels on iPhone too.',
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
          'Choose the model, approval mode and any settings supplied by the agent in the task’s message field. A new task starts with your last choices for that platform, except for settings that skip approvals. An ACP agent may supply its own model list and modes. You can start with its defaults while the list loads or if the agent supplies no choices.',
          'Ask every time shows an approval card whenever the ACP agent asks. Auto-accept edits allows reads, searches, and edits whose paths can be verified inside the working folder. Commands and access outside that folder still prompt. Skip all permissions requires confirmation and grants most requests automatically. The app still asks about requests to access sensitive or protected files or change modes.',
          'An agent’s own autonomous mode can act without sending an approval request to the app. When getting started, use Ask every time and check whether the agent offers Chat only or Plan mode. Options you choose in a conversation apply to that conversation only.',
        ]],
        ['share-bot', 'Use agents in tasks and chat', [
          'Choose replies and files from a private task to share in a channel or direct message. To choose the bot that teammates can mention, select the platform name beside the message field.',
          'Your Mac and the app must be online to answer bot mentions. If you are asked to approve other people’s requests before they run, open Bot settings and check the agent under Safety check. You can run the check again from that list.',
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
          'Choose a connected platform. Select Follow default to use your default platform, or turn the bot off to stop it answering here.',
          'Ask a teammate to type @, select your bot and send a question. The reply appears below the request.',
        ]],
        ['requests', 'Handle a request', [
          'For example, a teammate can ask “Draft a two-sentence checkout update for customers.” Your bot posts the draft in that channel so the team can review it before use.',
          'If a question needs current information, the bot searches the web and includes the addresses it used in the reply.',
        ]],
      ],
      links: [['doc-agents', 'Connect an agent on your Mac'], ['doc-service-bots', 'Learn about service bots'], ['doc-privacy', 'What an agent receives']],
    },
    'doc-service-bots': {
      title: 'Service bots',
      description: 'Create a bot on your Mac, place it in a channel or direct message, and choose who can call it.',
      sections: [
        ['availability', 'If Service Bots is missing', [
          'Service bots are off by default. The Service Bots button appears in the Mac sidebar when your server administrator enables the feature and you use a supported app. External connections have a separate server setting.',
        ]],
        ['create', 'Create a bot on the Mac that will run it', [
          'Only you can call a new bot. Connect an agent on the Mac first if the bot will run agent tasks.',
        ], [
          'Open Service Bots, start a new bot, and describe the job. You can also pick one of the examples.',
          'Create the bot. You can set its name, working folder and code repository under More settings. Review the automations that come with an example before turning them on.',
        ]],
        ['placement', 'Add the bot and set who can call it', [
          'On Mac, open a channel or direct message and select the service bot icon in the header. Select Add next to your bot. You can add one of your bots to each conversation, and switch or remove it there.',
          'In the bot settings, choose just yourself, the people in its channels or selected people. Turn on calling it by name to use @ requests.',
        ]],
        ['automations', 'Automations and connected services', [
          'A bot can start work at a set time or when something arrives from a connected service. The first time you turn on an automation, the app asks whether the bot can send data to the agent it uses. If you say no, the automation stays off. If you withdraw permission for service bot requests in Settings › Data shared with agents, automations stop too.',
          'See your GitHub, GitLab, Jira, Slack and Google connections together in Settings › Connected services on Mac. Once your company registers a Google app, members only need to sign in.',
        ]],
        ['review', 'Review runs and approvals', [
          'Open Service Bots on Mac and choose a bot to see active runs and recent results. When a bot asks for approval, read what it wants to do, then approve or decline. For example, a build alert can post test results from an external service in its channel. If the Mac that runs the bot is off, a run waits up to 24 hours for it.',
          'On your phone, open the Service bots tab to see progress and results, give a bot work or stop it, and answer approval requests. The owner’s phone gets a notification when a bot needs approval or could not do its work. The Mac that runs the bot needs to be on. Use Mac to create or delete a bot, manage connections and change settings.',
        ]],
        ['earlier-bots', 'Messages from earlier bots', [
          'Messages already posted by an earlier bot remain in the original channel with an “Old service bot” badge. The old bot token and relay are retired. Set up any automation you still need with a new service bot.',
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
          'Spin a wheel, draw a ladder or invite people to play from the conversation on Mac or iPhone. See the games guide for how to choose a game and get everyone to join.',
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
          'Open Games from the + menu next to the channel composer. On Mac, you can also type / in the channel composer and pick the game command.',
          'If you choose a spinner, enter the options or pick people, then spin. For a multiplayer game, post an invitation or challenge.',
          'Check the card in the conversation for progress. When it is your turn, the game also appears above the message field.',
        ]],
        ['dice', 'Roll dice with another person', [
          'Set the highest number to win for this game. If there is a tie, the card shows who rolls again.',
        ], [
          'Open Games from the channel’s + menu and choose Dice.',
          'Set the game to start after people join, then post it to the channel.',
          'Have the other person join from the card. The person who posted it then starts the game from that card.',
          'Both players choose Roll. Check the dice, scores, and result on the same card.',
        ]],
        ['fairness', 'Check that a result is fair', [
          'Random values, such as a wheel spin or a dice roll, are set before the game starts and cannot be changed partway through. When a game ends, the app recalculates the result and flags the card if it does not match. You can also open the more menu on a finished game card and choose Check the result is fair.',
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
          'Read the vote counts on the card. Select the number of people who voted to see who chose what. Names are visible to everyone in the channel.',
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
          'While the agent works, one line above the message field shows what it is doing now. When the agent plans its steps, a to-do list appears there with how many are done. Select a sub-agent to see the details, and stop them one at a time or all at once.',
        ]],
        ['commands', 'Find skills and commands with /', [
          'Type / in the task’s message field to list the skills and commands you can use. It works the same way on Mac and iPhone and with every platform. The skills and commands in the list depend on the platform.',
          'You can also type / after a space in the middle of a request to pick a skill, an MCP server or a command that runs right away, such as changing the model. What you have written stays as it is.',
        ]],
        ['tools', 'Add tools', [
          'On the Tools screen, find a plugin, MCP server or skill and select Add to use it with the agents you have connected. If a tool needs an account, select Log in after adding it.',
          'For GitHub and Slack, select Enter details and paste a token. For Figma, turn on the MCP server in Dev Mode in the Figma app, then connect. Figma requires a paid seat for this.',
          'If you already use tools with an agent such as Claude or Codex, choose Bring in existing tools to use them with your other agents too. Your original settings stay as they are.',
          'Gemini CLI may not use tools in a folder it does not trust. If you see a notice, open gemini in a terminal and trust that folder.',
        ]],
        ['keep-going', 'Keep a task going', [
          'To repeat a request, choose Repeat on a schedule from the task’s ⋯ menu and set the days and time. It runs while the app is open and your Mac is awake.',
          'To try another direction, choose Duplicate and continue from the ⋯ menu. A new task opens with the history so far, and the original stays as it was.',
          'While your Mac is on, you can also use iPhone to send requests and files to the same task, change its approval mode and revert the files a reply changed.',
        ]],
        ['team-flow', 'Hand off a fix to QA', [
          'Stage suggestions require a channel with To-do and turn notifications turned on in its progress stages. Connect an agent on each Mac, and check that Agent suggests to-dos on your turn is on in Settings › Work area.',
        ], [
          'Share the goal and reference material. Set up engineering and QA stages and check the roles and members for each.',
          'Engineering reviews the result, shares it and hands it to QA. The QA agent uses the brief and the previous result to propose checks.',
          'QA reviews and approves the tasks. Choose Start to run a task in your own work area. Ask for a decision if a policy is unclear. You can also say “this is done” or “skip this one” in the work area to update a to-do, and undo it right away.',
          'Check which answers are pending in the progress stages. Review the result before sharing it and moving to the next stage.',
        ]],
        ['channel-work', 'Start from shared channel materials', [
          'Select Open work area to open a work area only you can see. If a channel with progress stages has a goal or a reference link, select Review the channel first to start a first task that fits your role. You can also continue an existing task.',
          'When you need a decision, choose Ask for a decision on an agent’s answer, then check the recipient and the question before sending. The recipient can answer right away, or choose Review in your work area from the ⋯ menu on the question to prepare a reply. If the reply is what you agreed on, they turn on Also save as a decision and send it. Once a decision is recorded, the requester can select Continue with this decision to carry on.',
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
          'If you forget your password and set a new one by email, you can see the channels and direct messages you were in again. To keep someone else from reading them with your email, turn on two-step verification for your email account.',
        ]],
        ['profile', 'What others see about you', [
          'Turn on Private profile to show a temporary name such as Sleepy Otter everywhere instead of your name, job title, email and photo. You can find it in Settings › Account on Mac, or in your profile in Settings on iPhone. Turn it off and the name and photo you entered come back.',
          'Accounts created with a company email start out public, and all other accounts start out private. Even when a company account is public, workspaces outside the company always see the temporary name.',
          'Your email is only visible inside a company workspace. Select Pick another to get a different temporary name.',
          'Someone who already knows your email address can find you by entering the full address. App administrators and your company administrators can see the name, job title and email you entered in user management.',
        ]],
        ['agents', 'Information shared with agents and bots', [
          'A personal bot runs on the connected Mac. The selected provider may process questions and work files under its own policies.',
          'On Mac, open Settings › Data shared with agents. On iPhone, open Settings › Agents › Data shared with agents.',
          'Choose a platform, then turn personal bot requests and summaries, service bots, work areas and game judging on or off separately. Choosing a platform alone does not grant access. Work areas are on from the start, and turning them off stops them right away.',
          'A use you turn on also covers channels you join later. Switching off one channel keeps access only for the remaining channels you currently belong to. Direct messages and permission for others to use your messages as context are separate.',
          'Before adding a service bot to a channel, review who can call it, its working folder and its approval mode. For any connected service, review the access you granted.',
        ]],
        ['control', 'Account and data controls', [
          'If your server supports account deletion, select Delete account at the bottom of Settings › Account on Mac, or in your profile in Settings on iPhone. If you manage a workspace with other members, you may need to transfer your role first. See the privacy policy and support page for retention details and contact options.',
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
          'If you forgot your password, choose “Forgot your password?” on the sign-in screen. If an administrator gave you a temporary password, you still need to confirm it’s you with a verification code. If your earlier messages do not appear after you set a new password, wait until another member’s app is on.',
          'If you are still signed in on another device, approve the request that appears there. Without a device to approve it, you can’t get back your notes, your bot’s memory or earlier messages in channels only you used.',
        ]],
        ['agent-connection', 'I cannot connect my agent', [
          'Open Settings › Agents to check the connection on this Mac.',
        ], [
          'If the agent shows as disconnected, choose Connect. If it needs to be installed or the app cannot find it, use the installation guide from the ⋯ menu. If Terminal cannot find the executable either, check the provider’s PATH instructions.',
          'If sign-in is required or the app could not confirm it, choose Sign in on the row or in the ACP agent’s ⋯ menu. Finish signing in from Terminal, then return to the app and select Check again.',
          'If the agent looks ready but a task will not open, check the agent name and error message. If the ACP session asks for authentication, sign back in with the provider and retry the task.',
        ]],
        ['mac-offline', 'A task I sent from iPhone does not start', [
          'Personal tasks you send from iPhone run on the Mac you selected. That Mac must be awake, online and running Oh! About with the same account as your iPhone.',
        ], [
          'Wake the Mac, check its internet connection and open Oh! About. Make sure it is signed in to the same account as your iPhone.',
          'In the Agents tab on iPhone, check the Mac name and connection status under Connected devices. If you have more than one Mac, tap the name to choose another.',
          'If you see “Using the work area from your phone is turned off,” open Settings › Work area on that Mac and turn on “Use the work area from my phone.”',
          'Send your request again once the Mac is connected. A request that could not be sent does not run later by itself.',
          'If the Mac is connected but you are asked to sign in, the agent needs attention, not the connection. Sign in from Settings › Agents on the Mac and send the request again.',
        ]],
        ['agent-options', 'The ACP model or settings list is empty', [
          'If the model list failed to load, select the platform name in the message field, then Try again. If you have never loaded it, you may see Load now instead. If the agent supplies no choices, the app uses the agent’s defaults.',
          'If a task also fails, tell support the agent name, Mac app and CLI versions, status shown in Settings › Agents, and error message.',
        ]],
        ['bot', 'A bot is not replying', [
          'Type @ in the conversation and check that the bot appears in the list. A personal bot needs its connected Mac and app online. For a service bot, check that it is in the channel, can be called by name, that you are allowed to call it, and that the Mac that runs it is on.',
          'If your bot does not answer a teammate, check the bot platform beside the message field and pending approvals on your Mac. After updating the CLI, see Settings › Bot › Safety check.',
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

// 홈 화면 문구(한국어).
export default {
  board: {
    mentions: '나를 멘션한 메시지 {n}개',
    doneNoneTitle: '끝난 작업이 없어요', // 폰의 빈 화면 제목(제목에는 마침표 없음)
    agentFallback: '에이전트',
    needFailed: '마지막 차례가 끝나지 못했어요',
    working: '일하는 중',
    ariaDm: '{title} 님과의 다이렉트 메시지',
    aria: '홈',
    connect: '에이전트 연결',
    cardWait: '답을 기다리는 작업',
    cardAsk: '나에게 온 질문',
    cardDone: '오늘 끝난 작업',
    viewAll: '모두 보기',
    newTask: '새 작업',
  },
  cal: { title: '달력', prev: '지난달', next: '다음 달', pick: '연도와 월 선택', prevYear: '지난해', nextYear: '다음 해', prevYears: '이전 12년', nextYears: '다음 12년', today: '오늘', big: '크게 보기', small: '작게 보기', memo: '메모', dayMemos: (p, h) => `${p.day}, 메모 ${h.number(p.n)}개` },
  memo: {
    edit: '메모 수정',
    locked: (p, h) => `열 수 없는 메모 ${h.number(p.n)}개`,
    lockedOne: '열 수 없는 메모',
    pinned: '고정',
    unpin: '고정 풀기',
    pin: '맨 위에 고정',
    title: '내 메모',
    placeholder: '메모를 적어 보세요.',
    new: '새 메모',
    empty: '아직 메모가 없어요.',
    erased: '메모를 삭제했어요.',
    away: { stale: '‘{title}’ 메모를 다른 기기에서 먼저 고쳤어요. 메모를 열어 남길 글을 선택해 주세요.', gone: '‘{title}’ 메모를 다른 기기에서 삭제했어요. 쓰던 글은 메모장에 남아 있어요.' }, // 보고 있지 않은 메모
    off: '이 서버에서는 메모를 사용할 수 없어요.',
    askRemove: '이 메모를 삭제할까요?',
    remove: '삭제',
  },
  myTurn: {
    due: {
      overToday: '기한 지남 · 오늘{time}까지였어요',
      overDays: (p, h) => `기한 ${h.number(p.late)}일 지남 · ${p.date}까지였어요`,
      today: '기한 오늘{time}까지',
      tomorrow: '기한 내일{time}까지',
      later: (p, h) => `기한 ${p.date}${p.time}까지 · ${h.number(p.days)}일 남음`,
      // 내 차례·받은 질문의 목록 줄(색과 "까지"가 이미 기한임을 말해요). 화면 낭독에는 위의 온 글
      brief: {
        overToday: '오늘{time} 지남',
        overDays: (p, h) => `${h.number(p.late)}일 지남`,
        today: '오늘{time}까지',
        tomorrow: '내일{time}까지',
        later: '{date}까지', // 며칠 뒤면 날짜만(시각은 온 글에)
      },
    },
    waiting: {
      count: '{n}건',
      over: '{n}건 초과',
      shown: '{n}건 표시',
    },
    owner: '담당자',
    waitFor: {
      recheck: '{name}님의 수정된 질문 재확인',
      decision: '{name}님의 판정',
      reply: '{name}님의 답',
      line: '{parts}을 기다려요',
    },
  },
  ai: {
    notConnected: '{label}: 연결되어 있지 않아요. 다른 에이전트를 선택하거나 설정 › 에이전트에서 연결해 주세요.',
  },
  svc: {
    loopReason: '같은 곳에서 10분에 3번·하루 20번을 넘음',
    outsideList: '외부 요청',
    quoteTitle: '남의 글 · 지시가 아닌 자료로 넣어요',
    group: {
    },
    empty: {
    },
    title: '서비스 봇',
    ignore: '무시',
    runLoop: '이어서 실행',
    runOnce: '이번만 승인',
    resend: '다시 보내기',
    extMenu: '외부 요청',
    allowHint: '외부 허용 목록에 더해요',
    allowAlways: '항상 승인',
  },
};

// chat (ko)
import { josa as roomJosa } from '../../roomTerms.mjs';

// 받침에 맞춘 조사(을/를 같은 짝). 판단이 서지 않으면 앞쪽을 써요(app/src/lib/format.js 의 josa 와 같음).
const jo = (word, withFinal, without) => { const j = roomJosa(word, `${withFinal}/${without}`); return j.includes('(') ? withFinal : j; };

export default {
  search: {
    today: '오늘',
    week: '최근 7일',
    month: '최근 30일',
    question: '질문',
    decision: '판정 결과',
    file: '첨부 있음',
    ai: '봇 답',
  },
  group: {
    nameEmpty: '그룹 이름을 입력해 주세요.',
    nameMax: '그룹 이름은 {max}자까지예요.',
    nameDup: '같은 이름의 그룹이 있어요.',
  },
  attachNotice: {
    big: '{names} 파일은 {limit}를 넘어 첨부하지 못했어요.',
    over: '한 번에 {max}개까지라 {names} 파일은 첨부하지 못했어요.',
  },
  attach: {
    uploadFailed: '파일을 올리지 못했어요.',
    pastedImage: '붙여넣은 그림 {time}.png',
    fileFallback: '첨부 파일',
  },
  link: {
    full: '링크는 {max}개까지 넣을 수 있어요.',
    textFull: '링크는 모두 합쳐 {max}자까지 넣을 수 있어요.',
  },
  share: {
    closed: '공유 창이 닫혔어요.',
    canceled: '첨부가 취소됐어요.',
  },
  find: {
    none: '0개',
  },
  mention: {
    offline: '다시 연결된 뒤 봇을 불러 주세요.',
    allRole: '이 채널의 모든 사람',
  },
  fmt: {
    botRest: '봇 쉬기',
    aiOnline: '켜져 있음',
    aiBusy: '조사 중',
    aiOffline: '꺼져 있음',
    kindTech: '기술 검토',
    kindReview: '의견 검토',
    tech: { approve: '가능', conditional: '조건부 가능', reject: '불가' },
    review: { approve: '동의', conditional: '조건부 동의', reject: '반대' },
    botPlatform: '봇 플랫폼',
    cantUse: (p) => `이 Mac에서 ${p.name}${jo(p.name, '을', '를')} 사용할 수 없어 ${p.tail}`,
    working: '일하고 있어요',
    working2: '일하는 중',
    preparing: '준비하는 중',
    switchApproval: '승인을 기다리는 요청이 있어요. 승인하거나 거절한 뒤에 바꿀 수 있어요.',
    switchWorking: '작업 공간에서 일하는 중이에요. 끝나거나 멈춘 뒤에 바꿀 수 있어요.',
    switchQueued: '대기 중인 요청이 있어요. 보내거나 취소한 뒤에 바꿀 수 있어요.',
    platform: '플랫폼',
    checking: '확인 중',
    notConnected: '연결 안 됨',
    connectHelp: '설정 › 에이전트 연결에서 연결해 주세요.',
    setupNeeded: '설치 필요',
    notFound: (p) => `${p.name}${jo(p.name, '을', '를')} 찾지 못했어요. 설치하고 로그인한 뒤 ‘다시 확인’을 눌러 주세요.`,
    signInNeeded: '로그인 필요',
    signInHelp: '{name}에 로그인되어 있지 않아요. ‘로그인’을 눌러 터미널에서 로그인해 주세요.',
    signInUnknown: '로그인 확인 불가',
    signInUnknownHelp: '사용할 수는 있어요. 답이 오지 않으면 ‘로그인’을 눌러 다시 로그인해 주세요.',
    available: '사용 가능',
  },
};

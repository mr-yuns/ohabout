// 공통 문구(한국어). 값은 기존 앱 문구 그대로예요.
export default {
  cancel: '취소',
  ok: '확인',
  save: '저장',
  close: '닫기',
  delete: '삭제',
  edit: '수정',
  retry: '다시 시도',
  loadFail: '불러오지 못했어요', // 불러오지 못한 자리(LoadFail·FailRow)의 한 줄. 까닭은 사용자가 할 일이 있을 때만 따로
  loadWhenBack: '연결되면 보여 드려요', // 서버와 끊긴 동안 그 자리의 한 줄(단추 없음)
  checkNet: '인터넷 연결을 확인해 주세요',
  loading: '불러오는 중',
  starting: '시작하는 중',
  today: '오늘',
  yesterday: '어제',
  deletedAccount: '삭제된 계정',
  tomorrow: '내일',
  languageAuto: '자동(기기 따름)',
  languageBeta: '베타', // 아직 번역 중인 언어 팩(meta.status 'beta') 옆의 작은 표시. 언어 이름은 팩의 meta.name
  need: { // 꺼진 확정 단추에 마우스를 올리면 나오는 까닭(BusyButton 의 why)
    name: '이름을 입력해 주세요.',
    text: '내용을 입력해 주세요.',
    fill: '빈칸을 모두 입력해 주세요.',
    email: '이메일을 입력해 주세요.',
    password: '비밀번호를 입력해 주세요.',
    person: '사람을 선택해 주세요.',
    pick: '하나 이상 선택해 주세요.',
    time: '시간을 선택해 주세요.',
    answer: '답을 선택하거나 입력해 주세요.',
    check: '확인란을 선택해 주세요.',
    change: '바뀐 내용이 없어요.',
  },
};

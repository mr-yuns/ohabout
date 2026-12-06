// 로그인이 끝났을 때 로그인 화면에 보여 줄 안내(시험: test/notices.test.mjs).
const EXPIRED_NOTICE = {
  password_reset: '관리자가 비밀번호를 재설정했어요. 받은 임시 비밀번호로 로그인해 주세요.',
  password_changed: '다른 곳에서 비밀번호를 바꿔서 로그아웃됐어요. 새 비밀번호로 로그인해 주세요.',
  device_removed: '다른 기기에서 이 Mac의 로그인을 끝냈어요. 다시 로그인해 주세요.',
  disabled: '관리자가 이 계정의 사용을 중지했어요. 관리자에게 문의해 주세요.',
  expired: '로그인한 지 오래되어 로그아웃됐어요. 다시 로그인해 주세요.',
  // 대화 열쇠는 macOS 키체인으로 잠가 이 Mac 에 두고 앱을 다시 열 때 되살립니다. 되살리지 못한 경우(키체인을 쓸 수 없음, 계정이나 열쇠가 바뀜)입니다.
  account_deleted: '계정 삭제 요청으로 로그인이 끝났어요.',
  deletion_removed: 'ohabout 서버에서 계정이 삭제됐어요.',
  deletion_unconfirmed: '계정 삭제 결과를 아직 확인하지 못했어요.',
  deletion_processing: '계정 삭제 요청을 받았어요. 서버에서 처리하는 중이에요.',
  locked: '로그인이 풀렸어요. 비밀번호로 다시 로그인해 주세요.',
};

/**
 * 로그인이 끝난 까닭에 맞는 안내. 내가 직접 로그아웃한 것(logout: 로그아웃 단추, 방 서버 주소 바꾸기)이면 안내할 것이 없어 빈 글자를 돌려줍니다.
 * 모르는 까닭은 "오래되어 로그아웃됐어요"로 안내합니다.
 */
export function expiredNotice(reason) {
  if (reason === 'logout') return '';
  return EXPIRED_NOTICE[reason] || EXPIRED_NOTICE.expired;
}

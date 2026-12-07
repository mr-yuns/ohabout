// 로그인이 끝났을 때 로그인 화면에 보여 줄 안내(시험: test/notices.test.mjs).
import { t } from '../../core/i18n/index.mjs';

// 까닭 → 사전 열쇠(글은 읽는 순간에 번역해요).
const EXPIRED_NOTICE = {
  password_reset: 'passwordReset',
  password_changed: 'passwordChanged',
  device_removed: 'deviceRemoved',
  disabled: 'disabled',
  expired: 'expired',
  // 대화 열쇠는 macOS 키체인으로 잠가 이 Mac 에 두고 앱을 다시 열 때 되살립니다. 되살리지 못한 경우(키체인을 쓸 수 없음, 계정이나 열쇠가 바뀜)입니다.
  account_deleted: 'accountDeleted',
  deletion_removed: 'deletionRemoved',
  deletion_unconfirmed: 'deletionUnconfirmed',
  deletion_processing: 'deletionProcessing',
  locked: 'locked',
};

/**
 * 로그인이 끝난 까닭에 맞는 안내. 내가 직접 로그아웃한 것(logout: 로그아웃 단추, 방 서버 주소 바꾸기)이면 안내할 것이 없어 빈 글자를 돌려줍니다.
 * 모르는 까닭은 "오래되어 로그아웃됐어요"로 안내합니다.
 */
export function expiredNotice(reason) {
  if (reason === 'logout') return '';
  return t(`alerts.notice.${EXPIRED_NOTICE[reason] || EXPIRED_NOTICE.expired}`);
}

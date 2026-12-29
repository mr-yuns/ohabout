// 로그인이 끝났을 때 로그인 화면에 보여 줄 안내(시험: test/notices.test.mjs).
import { t } from '../../core/i18n/index.mjs';

// 까닭 → 사전 열쇠(글은 읽는 순간에 번역해요).
const EXPIRED_NOTICE = {
  password_reset: 'passwordReset',
  password_changed: 'passwordChanged',
  password_recovered: 'passwordRecovered', // 메일 번호로 다시 정함(로그인된 기기의 승인을 받은 것도 같음)
  device_removed: 'deviceRemoved',
  disabled: 'disabled',
  expired: 'expired',
  // 대화 열쇠는 macOS 키체인으로 잠가 이 Mac 에 두고 앱을 다시 열 때 되살립니다. 되살리지 못한 경우(키체인을 쓸 수 없음, 계정이나 열쇠가 바뀜)입니다.
  account_deleted: 'accountDeleted',
  deletion_removed: 'deletionRemoved',
  deletion_unconfirmed: 'deletionUnconfirmed',
  deletion_processing: 'deletionProcessing',
  deletion_not_received: 'deletionNotReceived', // 요청이 서버에 닿지 않은 채 로그인이 끝남(계정은 그대로)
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

/** 다시 로그인할 수 없는 계정인지(사용 중지, 삭제). 비밀번호를 받으러 가지 않고 까닭만 알려요(메인은 heldLogins.mjs NO_RETURN) */
export const cantReturn = (reason) => reason === 'disabled' || reason === 'account_deleted';

/** 고른 계정에 다시 들어갈 수 없는 까닭(cantReturn)을 어느 계정인지와 함께. 쓰던 계정이 그렇게 된 것처럼 읽히지 않게 이름을 넣어요 */
export const goneNotice = (reason, name) => (name ? t(`alerts.notice.${reason === 'disabled' ? 'disabledOther' : 'accountDeletedOther'}`, { name }) : expiredNotice(reason));

/** 비밀번호가 바뀌어 로그아웃됐다는 안내인지. 로그인 화면이 [내가 한 일이 아니에요]를 함께 보여 줘요(소유자 결정 62번) */
export const byPassword = (notice) => !!notice && ['password_recovered', 'password_changed'].some((reason) => notice === expiredNotice(reason));

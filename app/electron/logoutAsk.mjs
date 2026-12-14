import { t } from '../core/i18n/index.mjs';
// 로그아웃 확인(시험: test/finalMacFixes.test.mjs). 늘 한 번 묻고, 취소하면 아무것도 끝내지 않아요(false). 지우는 일이 아니라 빨간 단추가 아니에요(확인 규칙).
export const logoutAskText = (working) => (working
  ? t('main.logoutAsk.logOutWorkArea')
  : t('main.logoutAsk.logOutWhatUsed'));

/** confirm({ message, approve, danger, keys }) → { ok }, end() → 세션 끝내기. 돌려주는 값: true(로그아웃함) | false(취소) */
export async function runLogout({ working, confirm, end }) {
  const answer = await confirm({ message: logoutAskText(working), approve: t('main.logoutAsk.logOut'), danger: false, keys: true });
  if (!answer?.ok) return false;
  await end();
  return true;
}

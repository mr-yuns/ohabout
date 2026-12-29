import { t } from '../core/i18n/index.mjs';
import { withStops } from '../src/lib/roomExit.js';
// 로그아웃 확인(시험: test/finalMacFixes.test.mjs). 늘 한 번 묻고, 취소하면 아무것도 끝내지 않아요(false). 지우는 일이 아니라 빨간 단추가 아니에요(확인 규칙).
// unsure: 남은 백그라운드 작업이 있는지 다 읽지 못함 · held: 멈춘 뒤 보내지 않은 요청이 있음(로그아웃하면 지워짐)
export const logoutAskText = (working, unsure = false, held = false) => (working
  ? withStops(t('main.logoutAsk.logOutWorkArea'), { held })
  : withStops(t('main.logoutAsk.logOutWhatUsed'), { unsure, held }));

/** confirm({ message, approve, danger, keys }) → { ok }, end() → 세션 끝내기, same() → 누른 때의 로그인 그대로인지(아니면 묻지도 끝내지도 않음). 돌려주는 값: true(로그아웃함) | false(취소) */
export async function runLogout({ working, unsure = false, held = false, confirm, end, same = () => true }) {
  if (!same()) return false;
  const answer = await confirm({ message: logoutAskText(working, unsure, held), approve: t('main.logoutAsk.logOut'), danger: false, keys: true });
  if (!answer?.ok || !same()) return false;
  await end();
  return true;
}

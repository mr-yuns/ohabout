// 묻기 창의 카드를 화면에서 실행해요. 카드에 적힌 값 그대로만 실행하고, 그 밖의 값은 받지 않아요.
// 실행·되돌리기(applyCard·undoCard)는 폰의 원격 카드(main.mjs)도 같이 쓰도록 core/appActions.mjs 에 있어요.
import { cleanScreen, SCREENS, settingsTabFor } from '../../core/appActions.mjs';

export { applyCard, undoCard } from '../../core/appActions.mjs';

/** B 카드가 열 곳: { menu } | { settings } | null */
export function screenTarget(card, { user, hasOrg = false } = {}) {
  const clean = cleanScreen(card?.action, null, user);
  if (!clean) return null;
  const s = SCREENS.find((x) => x.id === clean.action);
  if (s.tab) return { settings: settingsTabFor(s.tab, { user, hasOrg }) };
  return s.menu ? { menu: s.menu } : null;
}

/** 묻기를 연 순간 보던 채널·스레드. 홈처럼 채널이 없으면 null(맥 쪽 검사는 번호가 있을 때만 해요). */
export function askContextOf(roomId, threadId) {
  if (roomId === null || roomId === undefined) return null;
  return { roomId, threadId: threadId ?? null };
}

// 묻기 창의 카드를 화면에서 실행해요. 카드에 적힌 값 그대로만 실행하고, 그 밖의 값은 받지 않아요.
import { actionById, cleanProposal, cleanScreen, SCREENS, settingsTabFor } from '../../core/appActions.mjs';
import { t } from '../../core/i18n/index.mjs';

const changed = () => new Error(t('ai.card.changed'));

/** D 카드 실행. ctx = { getPrefs, setPrefs }. setPrefs 는 저장에 실패하면 던져야 해요. */
export async function applyCard(card, ctx) {
  const clean = cleanProposal(card?.action, card?.args);
  if (!clean || JSON.stringify(clean.args) !== JSON.stringify(card.args)) throw changed();
  return actionById(card.action).run(clean.args, ctx);
}

/** [되돌리기]. 적용 뒤에 그 설정이 바뀌었으면 건드리지 않고 'changed'. */
export async function undoCard(card, record, ctx) {
  const action = actionById(card?.action);
  if (!action) throw changed();
  return action.undo(record, ctx);
}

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

// 새 방 창의 [만들기]가 눌리지 않는 이유(없으면 ''). guideOver: 쓴 AI 지침이 글자 수 한도를 넘음(방을 만들기 전에 알립니다).
import { getLocale, t } from '../../core/i18n/index.mjs';

export function createBlockReason({ title, stagesError, guideOver = false, guideMax = 0 }) {
  if (!String(title || '').trim()) return t('flow.create.nameRequired');
  if (stagesError) return stagesError;
  return guideOver ? t('flow.create.guideTooLong', { max: Number(guideMax).toLocaleString(getLocale()) }) : '';
}

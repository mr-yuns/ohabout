// 놓친 내용 요약을 내 Mac 에 맡기기(채널의 [요약]과 작업 공간의 [다시 시도]). 봇에 보내기를 먼저 확인하고, 결과는 작업 공간에만 남아요.
import { t } from '@core/i18n/index.mjs';

/** ai: 그 채널의 내 봇 플랫폼(모르면 방에 물어요) → { count, held }, 내가 취소했으면 null. 물을 수 없거나 Mac 이 하지 못하면 던져요 */
export async function askSummary(room, { roomId, ai = '', afterId, remote = room.remote }) {
  const provider = ai || (await room.api('GET', `/api/rooms/${roomId}?limit=1&members=lite`)).me?.ai;
  const ok = await room.requestAiConsent?.([{ provider, scope: 'bot', roomId }]);
  if (ok === undefined) throw new Error(t('composer.consent.failed'));
  return ok === true ? remote.room.summarize(roomId, afterId) : null;
}

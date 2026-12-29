import { AsyncLocalStorage } from 'node:async_hooks';
import { t } from '../core/i18n/index.mjs';

// 큐에서 대기한 요청도 처음 동의한 플랫폼·방·계정으로만 실행합니다.
const pending = new AsyncLocalStorage();
export const withRemoteConsent = (consent, run) => pending.run(consent, run);

// 보류·이어 넣기는 이후 Mac 화면의 이벤트에서 재개되므로 큐 항목에 연결합니다. 보류된 요청의 [보내기]는 누른 곳(폰·Mac)의 지금 동의로 바꿔요(그사이 플랫폼을 바꿨을 수 있음).
// 화면에 전달하는 항목 자체에는 계정 정보나 검증 함수를 붙이지 않습니다.
const queued = new WeakMap();
export function rememberRemoteConsent(item) {
  const consent = pending.getStore();
  if (consent) queued.set(item, consent); else queued.delete(item);
}
/** 줄에 선 요청(item)이 폰에서 왔는지 */
export const hasRemoteConsent = (item) => queued.has(item);
export const resumeRemoteConsent = (item, run) => pending.run(queued.get(item), run);

/** 폰에서 온 요청이면 그 동의를 다시 확인해요. → 확인했는지(이 Mac 에서 시작한 일이면 false) */
export async function checkRemoteConsent(provider, roomId) {
  const consent = pending.getStore();
  if (!consent) return false;
  if (provider !== consent.provider || roomId !== consent.roomId) {
    throw Object.assign(new Error(t('mobile.aiConsent.changed')), { code: 'consent_changed', remote: true });
  }
  await consent.verify();
  return true;
}

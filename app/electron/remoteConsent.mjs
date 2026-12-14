import { AsyncLocalStorage } from 'node:async_hooks';
import { t } from '../core/i18n/index.mjs';

// 큐에서 대기한 요청도 처음 동의한 플랫폼·방·계정으로만 실행합니다.
const pending = new AsyncLocalStorage();
export const withRemoteConsent = (consent, run) => pending.run(consent, run);

// 보류·이어 넣기는 이후 Mac 화면의 이벤트에서 재개되므로 큐 항목에 연결합니다.
// 화면에 전달하는 항목 자체에는 계정 정보나 검증 함수를 붙이지 않습니다.
const queued = new WeakMap();
export function rememberRemoteConsent(item) {
  const consent = pending.getStore();
  if (consent) queued.set(item, consent);
}
export const resumeRemoteConsent = (item, run) => pending.run(queued.get(item), run);

export async function checkRemoteConsent(provider, roomId) {
  const consent = pending.getStore();
  if (!consent) return;
  if (provider !== consent.provider || roomId !== consent.roomId) {
    throw Object.assign(new Error(t('mobile.aiConsent.changed')), { code: 'consent_changed', remote: true });
  }
  await consent.verify();
}

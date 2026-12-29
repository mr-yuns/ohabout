// 진행 줄 알림: onProgress(label, info). label 은 지금 앱 언어의 글, info 는 { key, params, kind } 로
// 같은 글을 사전으로 다시 만들 수 있게 합니다(받는 쪽이 다른 언어로 바꿔 쓰도록). kind: 'tool'(도구 쓰는 중) · 'status'(그 밖).
import { t } from '../../core/i18n/index.mjs';

export const sayProgress = (onProgress, key, params = {}, kind = 'status') => onProgress?.(t(key, params), { key, params, kind });
// 사전에 없는 글(상태 줄의 이미 만들어진 글)은 key 가 없습니다.
export const sayText = (onProgress, label) => onProgress?.(label, { key: null, params: {}, kind: 'status' });

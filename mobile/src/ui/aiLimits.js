// 에이전트 사용 한도를 폰에 보이는 글·구간으로 바꾸는 순수 함수. 값 걸러 받기·상태·요약 줄은 Mac 과 함께 쓰는 app/core/aiLimits.mjs 에 있고,
// 여기에는 폰에서만 쓰는 글(다시 채워지는 시각·읽기 글)만 둬요. 값은 Mac 이 받아 둔 것('limits' 요청, app/electron/remoteLimits.mjs)이고, 경고 기준(warnAt)도 Mac 설정(기본 80%)을 따라요.
import { t as tNow } from '@core/i18n/index.mjs';
import { whenText } from '@app/lib/format.js';
import { limitName } from '@core/aiLimits.mjs';

export { WARN_DEFAULT, barPercent, cleanLimits, limitLevel, limitName, limitState, limitStateKey, limitStateText, limitTitle, platformOf, staleLimits, summaryLine, usageFor, warnLine } from '@core/aiLimits.mjs';

/** "오늘 오후 3:20에 다시 채워져요" · "내일 오전 9:00에 다시 채워져요" · "12월 9일 오후 3:20에 다시 채워져요". 시각을 모르거나 이미 지났으면 ''. */
export function resetText(iso, now = Date.now()) {
  const at = Date.parse(iso || '');
  if (!Number.isFinite(at) || at <= now) return '';
  return tNow('mobile.aiState.refill', { when: whenText(iso, now) });
}

/** 한도 줄 하나의 읽기 글(VoiceOver) */
export const limitLabel = (l) => tNow('mobile.aiState.limitAria', { label: limitName(l), used: l.used });

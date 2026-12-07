import { t } from '../core/i18n/index.mjs';
// 내 AI 사용량 줄의 경고(순수 함수). 화면(AiPanel·설정 창)과 메인 프로세스가 함께 씁니다.
// 경고를 시작하는 구간: Claude Code·Codex 에는 사용자가 이 구간을 정하는 설정이 없습니다(2026-11-12 확인:
// ~/.claude/settings.json 과 ~/.codex/config.toml 에 해당 키가 없고, Claude 의 경고 시점은 서버가 정해 내려줍니다).
// 그래서 ohabout 설정(협업 › 사용량 경고)에서 정하고, 기본값은 80% 입니다.
export const USAGE_WARN_DEFAULT = 80;
export const USAGE_WARN_RANGE = [50, 99];

/** 설정 값을 정수 %로 맞춥니다. 숫자가 아니면 기본값, 범위를 벗어나면 경계값. */
export function usageWarnAt(value) {
  const n = Number(value);
  if (value === null || value === undefined || value === '' || !Number.isFinite(n)) return USAGE_WARN_DEFAULT;
  return Math.min(USAGE_WARN_RANGE[1], Math.max(USAGE_WARN_RANGE[0], Math.round(n)));
}

/** 이 한도가 경고 구간인지 */
export const usageWarned = (limit, warnAt) => Number(limit?.used) >= usageWarnAt(warnAt);

/**
 * 경고 구간에 든 한도가 있으면 짧은 안내 한 줄을 돌려줍니다(가장 많이 쓴 한도 하나만). 없으면 ''.
 * @param {Array<{label: string, used: number}>} limits
 */
export function usageNotice(limits, warnAt) {
  const over = (Array.isArray(limits) ? limits : []).filter((l) => usageWarned(l, warnAt)).sort((a, b) => b.used - a.used)[0];
  if (!over) return '';
  return over.used >= 100 ? t('main.usage.youveUsedLimit', { label: over.label }) : t('main.usage.youveUsedLimit2', { label: over.label, used: over.used });
}

import { MSG_LIMIT, num } from './format.js';
import { t as tNow } from '../../core/i18n/index.mjs';

export const REWRITE_STYLES = [
  { value: 'short', get label() { return tNow('misc.rewrite.short'); } },
  { value: 'polite', get label() { return tNow('misc.rewrite.polite'); } },
  { value: 'question', get label() { return tNow('misc.rewrite.question'); } },
];

export function rewriteStyle(value) {
  return REWRITE_STYLES.some((style) => style.value === value) ? value : null;
}

export function canRewrite(text, enabled, busy) {
  return !!enabled && !busy && String(text || '').trim().length > 0;
}

export function validRewriteResult(result, maxLength = MSG_LIMIT) {
  return typeof result === 'string' && result.trim().length > 0 && result.trim().length <= maxLength;
}

export function rewriteSourceMatches(current, source) {
  return String(current || '').trim() === String(source || '').trim();
}

/**
 * 다듬은 결과를 쓰지 않는 까닭(쓸 수 있으면 빈 글자). 결과를 말없이 버리지 않고 입력칸 아래에 알립니다.
 * current: 결과가 왔을 때의 입력칸 글, source: 다듬기를 맡긴 글
 */
export function rewriteDropReason(result, current, source, maxLength = MSG_LIMIT) {
  if (!rewriteSourceMatches(current, source)) return tNow('misc.rewrite.changed');
  if (typeof result !== 'string' || !result.trim()) return tNow('misc.rewrite.empty');
  if (result.trim().length > maxLength) return tNow('misc.rewrite.tooLong', { n: num(maxLength) });
  return '';
}

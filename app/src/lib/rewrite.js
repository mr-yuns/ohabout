import { MSG_LIMIT, num } from './format.js';

export const REWRITE_STYLES = [
  { value: 'short', label: '짧게' },
  { value: 'polite', label: '정중하게' },
  { value: 'question', label: '질문으로' },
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
  if (!rewriteSourceMatches(current, source)) return '다듬는 사이 글이 바뀌어 결과를 사용하지 않았어요.';
  if (typeof result !== 'string' || !result.trim()) return '다듬은 결과가 비어 있어 사용하지 않았어요.';
  if (result.trim().length > maxLength) return `다듬은 결과가 ${num(maxLength)}자를 넘어 사용하지 않았어요.`;
  return '';
}

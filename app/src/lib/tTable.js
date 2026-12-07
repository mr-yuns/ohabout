// 한국어 글을 값으로 가진 표(예: 상태 이름표)를 읽는 순간에 번역하는 표로 만들어요(언어를 바꾸면 바로 따라감).
// tTable('ai.status', ['running', 'error']) → { get running() { return t('ai.status.running'); }, … }
// 표의 열쇠가 사전 열쇠와 다르면 { 'plan-default': 'planDefault' } 처럼 줘요. plain: 번역하지 않는 값.
import { t } from '../../core/i18n/index.mjs';

export function tTable(prefix, names, plain = {}) {
  const map = Array.isArray(names) ? Object.fromEntries(names.map((n) => [n, n])) : names;
  const out = {};
  for (const [name, key] of Object.entries(map)) Object.defineProperty(out, name, { enumerable: true, get: () => t(`${prefix}.${key}`) });
  for (const [name, value] of Object.entries(plain)) Object.defineProperty(out, name, { enumerable: true, value });
  return out;
}

// 내 AI 답마다의 사용량: 대화 길이(컨텍스트) 비율과 토큰·비용 한 줄. 실행부가 준 값만 보이고, 없는 칸은 뺍니다.
// usage: { used, window, input?, output?, cacheRead?, cacheWrite?, reasoning?, cost?(달러, Claude 만) }

import { getLocale, t } from '../../core/i18n/index.mjs';

/** 대화 길이 비율(0~100, 정수). 모르면 0. */
export function usagePercent(u) {
  if (!u?.window) return 0;
  return Math.min(100, Math.max(0, Math.round(((Number(u.used) || 0) / u.window) * 100)));
}

const n = (v) => Number(v || 0).toLocaleString(getLocale());
const dollars = (c) => (c < 0.01 ? c.toFixed(4) : c.toFixed(2));

/** 컨텍스트 창이 없는 제공자의 이번 요청 누계. 창 크기·퍼센트는 추정하지 않습니다. */
export function usageLabel(u) {
  if (u?.window > 0) return t('ai.usage.historyLength', { pct: usagePercent(u) });
  const used = Number(u?.used) || (Number(u?.input) || 0) + (Number(u?.output) || 0);
  return used > 0 ? t('ai.usage.thisRequest', { n: used }) : '';
}

/** 토큰·비용 한 줄: "입력 1,200 · 출력 340 · 캐시 읽기 9,000 · 약 $0.012" */
export function usageLine(u) {
  if (!u) return '';
  const parts = [];
  if (u.input > 0) parts.push(t('ai.usage.input', { n: n(u.input) }));
  if (u.output > 0) parts.push(t('ai.usage.output', { n: n(u.output) }));
  if (u.reasoning > 0) parts.push(t('ai.usage.reasoning', { n: n(u.reasoning) }));
  if (u.cacheRead > 0) parts.push(t('ai.usage.cacheRead', { n: n(u.cacheRead) }));
  if (u.cacheWrite > 0) parts.push(t('ai.usage.cacheWrite', { n: n(u.cacheWrite) }));
  if (u.cost > 0) parts.push(t('ai.usage.cost', { cost: dollars(u.cost) }));
  return parts.join(' · ');
}

/** 막대 색 단계: 70% 넘으면 주의, 90% 넘으면 위험 */
export function usageTone(u) {
  const p = usagePercent(u);
  return p >= 90 ? 'danger' : p >= 70 ? 'warn' : '';
}

/** 토큰 수를 짧게: 1만 이상은 "8.4만"·"20만"·"100만", 그 아래는 "9,500" */
export function tokensShort(v) {
  const count = Math.max(0, Math.round(Number(v) || 0));
  if (count < 10000) return count.toLocaleString(getLocale());
  const man = count / 10000;
  const shown = man >= 100 ? Math.round(man) : Math.round(man * 10) / 10;
  return t('ai.usage.big', { man: shown, k: Math.round(count / 1000) });
}

/**
 * 입력칸 도구 줄의 컨텍스트 링: 기록에서 마지막으로 알려진 대화 길이(창 크기가 있는 것).
 * 모르면 null. → { pct, tone, tip, u }  tip 예: "컨텍스트 42% 사용 · 8.4만 / 20만 토큰"
 */
export function contextRing(entries = []) {
  for (let i = (entries?.length || 0) - 1; i >= 0; i--) {
    const u = entries[i]?.type === 'ai' ? entries[i].usage : null;
    if (!(u?.window > 0)) continue;
    const pct = usagePercent(u);
    // 답마다 붙던 막대(대화 길이·비용)를 없애고 이 링 하나로 모았습니다. 비용을 알면 마지막 답의 비용을 덧붙입니다.
    const params = { pct, used: tokensShort(u.used), window: tokensShort(u.window), cost: u.cost > 0 ? dollars(u.cost) : '' };
    // value: 사용량 창의 기록 길이 칸 막대 아래 흐린 줄(토큰 수·비용). 퍼센트는 칸 윗줄 오른쪽 끝에 있어 되풀이하지 않아요.
    return { pct, tone: usageTone(u), tip: t(u.cost > 0 ? 'ai.usage.ringCost' : 'ai.usage.ring', params), value: t(u.cost > 0 ? 'ai.usage.ringValueCost' : 'ai.usage.ringValue', params), u };
  }
  return null;
}

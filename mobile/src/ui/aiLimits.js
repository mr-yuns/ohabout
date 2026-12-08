// 에이전트 사용 한도(Claude·Codex 의 5시간·주간 한도, Antigravity 의 주간 한도 등)를 폰에 보이는 글·구간으로 바꾸는 순수 함수.
// Mac 에서 연결한 플랫폼은 모두 한 줄씩 오고, 한도를 읽을 곳이 없는 플랫폼은 limits 가 빈 목록이에요("한도를 볼 수 없어요").
// 값은 Mac 이 받아 둔 것('limits' 요청, app/electron/remoteLimits.mjs)이고, 경고 기준(warnAt)도 Mac 설정(기본 80%)을 따라요.
import { t as tNow } from '@core/i18n/index.mjs';
import { clock } from '@app/lib/format.js';

export const WARN_DEFAULT = 80;

/** Mac 이 보낸 값을 다시 한 번 걸러요(모르는 모양·이상한 숫자는 버림). 한도가 없는 플랫폼도 이름은 남겨요(빈 limits). */
export function cleanLimits(v) {
  const warn = Number(v?.warnAt);
  const platforms = (Array.isArray(v?.platforms) ? v.platforms : []).map((p) => {
    const limits = (Array.isArray(p?.limits) ? p.limits : [])
      .filter((l) => l && typeof l.label === 'string' && l.label && typeof l.used === 'number' && Number.isFinite(l.used))
      .map((l) => ({ label: l.label.slice(0, 20), used: Math.max(0, Math.round(l.used)), resetsAt: typeof l.resetsAt === 'string' && Number.isFinite(Date.parse(l.resetsAt)) ? l.resetsAt : null }));
    return typeof p?.id === 'string' && p.id ? { id: p.id, name: typeof p.name === 'string' && p.name ? p.name.slice(0, 40) : p.id, limits } : null;
  }).filter(Boolean);
  return { platforms, warnAt: Number.isFinite(warn) && warn >= 1 && warn <= 100 ? Math.round(warn) : WARN_DEFAULT };
}

/** ok · warn(경고 기준 이상) · full(다 씀) */
export function limitLevel(used, warnAt = WARN_DEFAULT) {
  return used >= 100 ? 'full' : used >= warnAt ? 'warn' : 'ok';
}

/** 막대 너비(0~100) */
export const barPercent = (used) => Math.max(0, Math.min(100, Math.round(used)));

/** "오후 3:20에 다시 채워져요" · "내일 오전 9:00에 다시 채워져요" · "12월 9일 오후 3:20에 다시 채워져요". 시각을 모르거나 이미 지났으면 ''. */
export function resetText(iso, now = Date.now()) {
  const at = Date.parse(iso || '');
  if (!Number.isFinite(at) || at <= now) return '';
  const d = new Date(at);
  const today = new Date(now);
  const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(today.getFullYear(), today.getMonth(), today.getDate())) / 864e5);
  const time = clock(d.toISOString());
  if (days === 0) return tNow('mobile.aiState.refillToday', { time });
  return days === 1 ? tNow('mobile.aiState.refillTomorrow', { time }) : tNow('mobile.aiState.refillDate', { at: d, time });
}

/** 한 줄 요약: "Claude Code · 5시간 42% · 주간 18%", 한도를 모르면 "Kiro · 한도를 볼 수 없어요" */
export const summaryLine = (p) => [p.name, ...(p.limits.length ? p.limits.map((l) => `${l.label} ${l.used}%`) : [tNow('ai.chat.limitNoneShort')])].join(' · ');

/** 한도 줄 하나의 읽기 글(VoiceOver) */
export const limitLabel = (l) => tNow('mobile.aiState.limitAria', { label: l.label, used: l.used });

/** 이 에이전트(ai)의 한도 줄. Mac 이 보내지 않은 에이전트(연결하지 않음·옛 Mac)와 값이 없을 때는 null. 한도를 모르는 에이전트는 limits 가 빈 목록. */
export const platformOf = (data, ai) => data?.platforms?.find((p) => p.id === ai) || null;

/** 경고 기준 이상인 한도 중 가장 많이 쓴 것의 안내 한 줄(없으면 ''): "5시간 한도를 85% 사용했어요." */
export function warnLine(p, warnAt = WARN_DEFAULT) {
  const over = (p?.limits || []).filter((l) => l.used >= warnAt).sort((a, b) => b.used - a.used)[0];
  if (!over) return '';
  return over.used >= 100 ? tNow('mobile.aiState.limitFull', { label: over.label }) : tNow('mobile.aiState.limitWarn', { label: over.label, used: over.used });
}

// 에이전트 사용 한도(Claude·Codex 의 5시간·주간 한도, Antigravity 의 주간 한도 등)를 화면에 보일 값·글로 바꾸는 순수 함수. Mac(에이전트 탭의 사용 한도 메뉴)과 폰(에이전트 탭의 줄·시트)이 함께 써요.
// 값은 Mac 이 받아 둔 것(app/electron/remoteLimits.mjs)이에요. Mac 에서 연결한 플랫폼은 모두 한 줄씩 오고, 줄마다 상태가 있어요:
//   ok       한도 값이 있음
//   none     이 플랫폼은 한도를 읽을 곳이 없음(source: false) → "한도를 볼 수 없어요"
//   checking 읽을 곳은 있는데 아직 한 번도 다 읽지 못함(checking: true) → "확인 중"
//   unread   읽어 봤는데 한도가 없음(API 키 로그인·조회 실패 등) → "한도를 읽지 못했어요"
import { t as tNow } from './i18n/index.mjs';

export const WARN_DEFAULT = 80;

/** Mac 이 보낸 값을 다시 한 번 걸러요(모르는 모양·이상한 숫자는 버림). 한도가 없는 플랫폼도 이름과 상태는 남겨요(빈 limits). */
export function cleanLimits(v) {
  const warn = Number(v?.warnAt);
  const platforms = (Array.isArray(v?.platforms) ? v.platforms : []).map((p) => {
    const limits = (Array.isArray(p?.limits) ? p.limits : [])
      .filter((l) => l && typeof l.label === 'string' && l.label && typeof l.used === 'number' && Number.isFinite(l.used))
      .map((l) => ({ label: l.label.slice(0, 20), used: Math.max(0, Math.round(l.used)), resetsAt: typeof l.resetsAt === 'string' && Number.isFinite(Date.parse(l.resetsAt)) ? l.resetsAt : null }));
    return typeof p?.id === 'string' && p.id ? { id: p.id, name: typeof p.name === 'string' && p.name ? p.name.slice(0, 40) : p.id, limits, source: p.source === true, checking: p.source === true && p.checking === true } : null;
  }).filter(Boolean);
  return { platforms, warnAt: Number.isFinite(warn) && warn >= 1 && warn <= 100 ? Math.round(warn) : WARN_DEFAULT };
}

/** 플랫폼 줄 하나의 상태: ok · none · checking · unread (위 설명) */
export function limitState(p) {
  if (p?.limits?.length) return 'ok';
  if (!p?.source) return 'none';
  return p.checking ? 'checking' : 'unread';
}

const SHORT = { none: 'ai.chat.limitNoneShort', checking: 'ai.chat.checking', unread: 'ai.chat.limitUnread' };
const LONG = { none: 'ai.chat.limitNone', checking: 'ai.chat.checking', unread: 'ai.chat.limitUnread' };

/** 한도 값이 없을 때 보일 글의 사전 키(값이 있으면 ''). long 이면 시트·메뉴용 문장("이 플랫폼은 남은 한도를 볼 수 없어요."). 화면은 useT 의 t 로 풀어요. */
export const limitStateKey = (p, long = false) => (long ? LONG : SHORT)[limitState(p)] || '';

/** 한도 값이 없을 때의 짧은 글("한도를 볼 수 없어요"·"확인 중"·"한도를 읽지 못했어요"). 값이 있으면 ''. */
export const limitStateText = (p) => (limitStateKey(p) ? tNow(limitStateKey(p)) : '');

/** ok · warn(경고 기준 이상) · full(다 씀) */
export function limitLevel(used, warnAt = WARN_DEFAULT) {
  return used >= 100 ? 'full' : used >= warnAt ? 'warn' : 'ok';
}

/** 막대 너비(0~100) */
export const barPercent = (used) => Math.max(0, Math.min(100, Math.round(used)));

/** 한 줄 요약: "Claude Code · 5시간 42% · 주간 18%", 한도 값이 없으면 "Kiro · 한도를 볼 수 없어요" */
export const summaryLine = (p) => [p.name, ...(p.limits.length ? p.limits.map((l) => `${l.label} ${l.used}%`) : [limitStateText(p)])].join(' · ');

/** 이 에이전트(ai)의 한도 줄. Mac 이 보내지 않은 에이전트(연결하지 않음·옛 Mac)와 값이 없을 때는 null. */
export const platformOf = (data, ai) => data?.platforms?.find((p) => p.id === ai) || null;

/** 경고 기준 이상인 한도 중 가장 많이 쓴 것의 안내 한 줄(없으면 ''): "5시간 한도를 85% 사용했어요." */
export function warnLine(p, warnAt = WARN_DEFAULT) {
  const over = (p?.limits || []).filter((l) => l.used >= warnAt).sort((a, b) => b.used - a.used)[0];
  if (!over) return '';
  return over.used >= 100 ? tNow('mobile.aiState.limitFull', { label: over.label }) : tNow('mobile.aiState.limitWarn', { label: over.label, used: over.used });
}

/** 모든 플랫폼 가운데 가장 많이 쓴 한도 { p, l }(없으면 null): 에이전트 탭의 짧은 요약에 씀. */
export function worstLimit(data) {
  let best = null;
  for (const p of data?.platforms || []) for (const l of p.limits) if (!best || l.used > best.l.used) best = { p, l };
  return best;
}

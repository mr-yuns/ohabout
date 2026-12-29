// 에이전트 사용 한도(Claude·Codex 의 5시간·주간 한도, Antigravity 의 주간 한도 등)를 화면에 보일 값·글로 바꾸는 순수 함수. Mac(에이전트 탭의 사용 한도 메뉴)과 폰(에이전트 탭의 줄·시트)이 함께 써요.
// 옛 값: 새로 읽지 못해 전에 읽은 값을 보내면 stale(과 읽은 시각 readAt)이 붙어요 → 숫자 아래 "새로 읽지 못했어요 · 오늘 오후 12:40 기준".
// 값은 Mac 이 받아 둔 것(app/electron/remoteLimits.mjs)이에요. Mac 에서 연결한 플랫폼은 모두 한 줄씩 오고, 줄마다 상태가 있어요:
//   ok       한도 값이 있음
//   none     이 플랫폼은 한도를 읽을 곳이 없음(source: false) → "한도를 볼 수 없어요"
//   checking 읽을 곳은 있는데 아직 한 번도 다 읽지 못함(checking: true) → "확인 중"
//   unread   읽어 봤는데 한도가 없음(API 키 로그인·조회 실패 등) → "한도를 읽지 못했어요"
import { t as tNow } from './i18n/index.mjs';

export const WARN_DEFAULT = 80;

// 한도 구간의 이름표 코드: Mac 이 글 대신(글도 함께) { key, n?, head? } 를 보내면 보는 기기가 자기 언어로 이름표를 만들어요(옛 Mac 은 label 글만 보내요).
const WIN_KEY = { fiveHour: 'agents.limit.fiveHour', weekly: 'agents.limit.weekly', monthly: 'agents.limit.monthly', weeklyOpus: 'agents.limit.weeklyOpus', weeklySonnet: 'agents.limit.weeklySonnet', days: 'agents.limit.days', hours: 'agents.limit.hours', other: 'agents.limit.other' };
const LABEL_MAX = 20;
/** 긴 이름은 …로 줄였다고 보이게(그냥 자르면 이름이 그런 줄 앎). 이미 줄인 글은 그대로예요. */
export const clipName = (s, max = LABEL_MAX) => (s.length > max ? `${s.slice(0, Math.max(0, max - 1)).trimEnd()}…` : s);

/** 구간 코드를 걸러요(모르는 모양은 null). days·hours 는 n(1 이상 정수), head 는 묶음 머리(모델 계열 이름·순번). */
export function cleanWin(w) {
  if (!w || typeof w !== 'object' || !Object.hasOwn(WIN_KEY, w.key)) return null;
  const out = { key: w.key };
  if (w.key === 'days' || w.key === 'hours') {
    const n = Math.round(Number(w.n));
    if (!(n >= 1 && n <= 9999)) return null;
    out.n = n;
  }
  if (typeof w.head === 'string' && w.head.trim()) out.head = clipName(w.head.trim());
  return out;
}

/** 머리 + 구간 이름을 20자 안으로: 구간 이름은 자르지 않고 머리 쪽을 줄여요. */
export function joinLabel(head, label) {
  if (!head) return clipName(label);
  const room = LABEL_MAX - label.length - 1;
  return room > 1 ? `${clipName(head, room)} ${label}` : clipName(label);
}

/** 한도 줄의 이름표: 구간 코드(win)가 있으면 지금 기기의 언어로 만들고, 없으면(옛 Mac) Mac 이 보낸 글. */
export function limitName(l) {
  const w = l?.win;
  if (!w || !Object.hasOwn(WIN_KEY, w.key)) return l?.label || '';
  return joinLabel(w.head || '', tNow(WIN_KEY[w.key], w.n === undefined ? undefined : { n: w.n }));
}

/** 한도 줄의 제목: "주간 한도". 이름이 이미 '한도'로 끝나거나 …로 줄었으면 덧붙이지 않아요. */
export function limitTitle(l) {
  const name = limitName(l);
  const word = tNow('ai.chat.limitOf', { label: '' }).trim().toLowerCase();
  return name.endsWith('…') || name.toLowerCase().endsWith(word) ? name : tNow('ai.chat.limitOf', { label: name });
}

/** 새로 읽지 못해 받아 둔 값을 그대로 보일 때: 값이 있는 플랫폼에 stale 과 그 값을 읽은 시각을 붙여요(이미 붙어 있으면 그 시각 그대로). */
export const staleLimits = (data, at) => data && { ...data, platforms: data.platforms.map((p) => (p.limits.length && !p.stale ? { ...p, stale: true, ...(at ? { readAt: new Date(at).toISOString() } : {}) } : p)) };

/** Mac 이 보낸 값을 다시 한 번 걸러요(모르는 모양·이상한 숫자는 버림). 한도가 없는 플랫폼도 이름과 상태는 남겨요(빈 limits). */
export function cleanLimits(v) {
  const warn = Number(v?.warnAt);
  const platforms = (Array.isArray(v?.platforms) ? v.platforms : []).map((p) => {
    const limits = (Array.isArray(p?.limits) ? p.limits : [])
      .filter((l) => l && typeof l.label === 'string' && l.label && typeof l.used === 'number' && Number.isFinite(l.used))
      .map((l) => ({ label: clipName(l.label), used: Math.max(0, Math.round(l.used)), resetsAt: typeof l.resetsAt === 'string' && Number.isFinite(Date.parse(l.resetsAt)) ? l.resetsAt : null, ...(cleanWin(l.win) ? { win: cleanWin(l.win) } : {}) }));
    return typeof p?.id === 'string' && p.id ? { id: p.id, name: typeof p.name === 'string' && p.name ? p.name.slice(0, 40) : p.id, limits, source: p.source === true, checking: p.source === true && p.checking === true,
      ...(p.stale === true && limits.length ? { stale: true, ...(typeof p.readAt === 'string' && Number.isFinite(Date.parse(p.readAt)) ? { readAt: p.readAt } : {}) } : {}) } : null;
  }).filter(Boolean);
  return { ...(typeof v?.platform === 'string' && v.platform ? { platform: v.platform.slice(0, 40) } : {}), platforms, warnAt: Number.isFinite(warn) && warn >= 1 && warn <= 100 ? Math.round(warn) : WARN_DEFAULT };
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
export const summaryLine = (p) => [p.name, ...(p.limits.length ? p.limits.map((l) => `${limitName(l)} ${l.used}%`) : [limitStateText(p)])].join(' · ');

/** 이 에이전트(ai)의 한도 줄. Mac 이 보내지 않은 에이전트(연결하지 않음·옛 Mac)와 값이 없을 때는 null. */
export const platformOf = (data, ai) => data?.platforms?.find((p) => p.id === ai) || null;

/** 경고 기준 이상인 한도 중 가장 많이 쓴 것의 안내 한 줄(없으면 ''): "5시간 한도를 85% 사용했어요." */
export function warnLine(p, warnAt = WARN_DEFAULT) {
  const over = (p?.limits || []).filter((l) => l.used >= warnAt).sort((a, b) => b.used - a.used)[0];
  if (!over) return '';
  return over.used >= 100 ? tNow('mobile.aiState.limitFull', { label: limitName(over) }) : tNow('mobile.aiState.limitWarn', { label: limitName(over), used: over.used });
}

/** 모든 플랫폼 가운데 가장 많이 쓴 한도 { p, l }(없으면 null): 에이전트 탭의 짧은 요약에 씀. */
export function worstLimit(data) {
  let best = null;
  for (const p of data?.platforms || []) for (const l of p.limits) if (!best || l.used > best.l.used) best = { p, l };
  return best;
}

/**
 * 위 막대 사용 한도 알약(Mac)에 보일 값: 연결한 모든 플랫폼의 한도(5시간·주간 …) 가운데 가장 많이 쓴 것.
 * → { p, l, used, level } (level: ok · warn · full, limitLevel 과 같은 기준). 한도 값이 하나도 없으면 null(알약을 숨김).
 * 쓴 양이 같으면 플랫폼 차례에서 앞선 것이에요(worstLimit 과 같음).
 */
export function usagePeak(data) {
  const worst = worstLimit(data);
  if (!worst) return null;
  return { ...worst, used: worst.l.used, level: limitLevel(worst.l.used, data?.warnAt ?? WARN_DEFAULT) };
}

/**
 * 위 막대 알약에 보일 값(2026-12-18 소유자 결정): 고른 기본 플랫폼(platform)의 한도 가운데 가장 많이 쓴 것 → usagePeak 와 같은 모양 + mine: true.
 * 기본 플랫폼이 연결 목록에 있지만 한도를 아직(또는 아예) 읽을 수 없으면 { p, l: null, used: null, level: 'none', mine: true }(알약은 '–', 창은 그대로 열림).
 * 기본 플랫폼을 고르지 않았거나('none'·빈 값) 연결 목록에 없으면 예전처럼 모든 플랫폼 가운데 가장 많이 쓴 것(mine: false). 읽은 한도가 하나도 없으면 null(알약을 숨김).
 */
export function usageFor(data, platform) {
  const peak = usagePeak(data);
  if (!peak) return null;
  const p = platform ? (data?.platforms || []).find((x) => x.id === platform) : null;
  if (!p) return { ...peak, mine: false };
  const own = usagePeak({ warnAt: data.warnAt, platforms: [p] });
  return own ? { ...own, mine: true } : { p, l: null, used: null, level: 'none', mine: true };
}

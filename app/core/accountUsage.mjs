// 계정에 남기는 에이전트 사용 한도의 마지막 값(계정 상태 aiUsage). Mac 이 꺼져 있어도 폰이 그 Mac 이 알던 값을 보게 해요.
//   올리기  Mac(electron/usageUpload.mjs)이 받아 둔 한도를 내 공개 열쇠로 잠가 PUT /api/me/settings/aiUsage { value: { body }, chosenAgo } 로 올려요.
//           서버가 아는 것은 언제 읽은 값인지와 크기뿐이에요. 계정 이메일·요금제는 잠근 글에도 넣지 않아요(cleanLimits 가 아는 칸만 남김).
//   읽기    폰(mobile/src/bridge/session.js)이 풀어, 이 폰이 받은 값보다 새로 읽은 것이면 마지막 값으로 남겨요.
//           계정의 값은 하나예요. 두 Mac 이 올리면 나중에 읽은 값이 통째로 이기고, 다른 Mac 에만 연결한 플랫폼은 그 값에 없어요.
//   서명    내 계정 서명을 더해(core/sealed.mjs sealOwned), 공개 열쇠만 아는 서버가 지어낸 값은 받지 않아요.
//   시각    기기마다 시계가 달라 시각을 그대로 견주지 않아요. "읽은 지 얼마나 됐는지"만 주고받아 서버 시계 → 이 기기 시계로 바꿔요.
// Electron·Node 전용 API 를 쓰지 않아요(방 핵심의 규칙). 시험: app/test/accountUsage.test.mjs, mobile/test/account-usage.test.mjs
import { cleanLimits, limitLevel } from './aiLimits.mjs';
import { openOwned, sealedHead, sealOwned } from './sealed.mjs';

export const USAGE_SETTING = 'aiUsage';
const SEAL_KEY = 'usage:mine';
const RANK = { ok: 0, warn: 1, full: 2 };

/**
 * 받아 둔 한도를 잠가요.
 * @param {object} data { platforms, warnAt, platform }(remoteLimits.mjs 의 모양) @param {object} me 내 열쇠(서명 열쇠도)
 * @param {{ by: string, at: number }} o by: 올리는 Mac(기기 번호), at: 값을 읽은 시각(그 Mac 의 시계)
 */
export const sealUsage = (data, me, { by, at }) => sealOwned({ by, at, data: cleanLimits(data) }, me, { key: SEAL_KEY, rev: at });

/** 잠긴 값을 풀어요 → { by, at, data }. 다른 열쇠로 잠갔거나(비밀번호를 다시 정함) 내 서명이 없거나 모양이 다르면 null. */
export function openUsage(body, me) {
  try {
    const { value: v, signed } = openOwned(body, me, { key: SEAL_KEY, rev: sealedHead(body)?.rev });
    if (!signed) return null;
    return { by: typeof v?.by === 'string' ? v.by : '', at: sealedHead(body).rev, data: cleanLimits(v?.data) };
  } catch { return null; }
}

/** 서버가 준 칸({ value, updatedAt, chosenAt? })의 값을 읽은 때를 이 기기 시계로. serverNow: 그 답을 준 때의 서버 시계(ISO) */
export function usageReadAt(entry, serverNow, now = Date.now()) {
  const ago = Date.parse(serverNow || '') - Date.parse(entry?.chosenAt || entry?.updatedAt || '');
  return now - (Number.isFinite(ago) ? Math.max(0, ago) : 0);
}

const limitId = (l) => (l.win ? JSON.stringify(l.win) : l.label);
const minute = (iso) => (iso ? Math.round(Date.parse(iso) / 60e3) : 0); // 플랫폼이 다시 채워질 시각을 몇 밀리초씩 다르게 주기도 해요

/** 값이 바뀌었는지 견줄 글: 읽은 시각은 넣지 않아요(같은 값을 다시 읽은 것은 바뀐 것이 아님). */
export function usageSignature(data) {
  const d = cleanLimits(data);
  return JSON.stringify([d.platform || '', d.warnAt, d.platforms.map((p) => [p.id, p.limits.map((l) => [limitId(l), l.used, minute(l.resetsAt)])])]);
}

/** 경고 기준이나 100% 를 새로 넘은 한도가 있는지(before 보다 단계가 올라감). before 가 그사이 다시 채워졌으면 0 에서 오른 것으로 봐요. */
export function usageCrossed(before, after, now = Date.now()) {
  const was = new Map();
  for (const p of before?.platforms || []) for (const l of p.limits) was.set(`${p.id}|${limitId(l)}`, l.resetsAt && Date.parse(l.resetsAt) <= now ? 0 : RANK[limitLevel(l.used, before.warnAt)]);
  return (after?.platforms || []).some((p) => p.limits.some((l) => RANK[limitLevel(l.used, after.warnAt)] > (was.get(`${p.id}|${limitId(l)}`) || 0)));
}

// ---------- 폰에 남는 마지막 값(계정마다 한 칸): { macs: [{ by, at(읽은 때, 이 폰의 시계), data, account?: 계정에서 받은 값 }] }
// Mac 마다 따로 두고 보일 때는 가장 새로 읽은 것 하나를 써요: "폰에서 쓰기"를 끈 Mac 의 값만 지우고 다른 Mac 의 값은 남기게.

/** 같은 번호의 다른 서버 계정과 섞이지 않게 서버 주소까지 넣어요. */
export const lastUsageKey = (serverUrl, userId) => `aiUsage:${serverUrl}#${userId}`;
const LAST_MACS = 5;
const TIE = 15e3; // 같은 값을 두 길로 받으면 요청이 오가는 시간만큼 어긋나요: 나중에 받은 것을 써요(서버 putUsage 와 같음)

// 시각이 앞날인 값(폰 시계를 되돌림)은 믿지 않아요.
function readMacs(prefs, key, now) {
  try {
    const v = JSON.parse(prefs?.get(key) || 'null');
    return (Array.isArray(v?.macs) ? v.macs : []).filter((m) => m && Number.isFinite(m.at) && m.at <= now + TIE);
  } catch { return []; }
}
const writeMacs = (prefs, key, macs) => prefs.set(key, macs.length ? JSON.stringify({ macs: macs.sort((a, b) => b.at - a.at).slice(0, LAST_MACS) }) : '');

/** 가장 새로 읽은 값 { by, at, data, account? }(없으면 null) */
export const readLastUsage = (prefs, key, now = Date.now()) => readMacs(prefs, key, now).reduce((a, b) => (a && a.at >= b.at ? a : b), null);

/** 그 Mac(by: 기기 번호)의 더 새로 읽은 값이면 남겨요 → 바뀌었는지. */
export function saveLastUsage(prefs, key, { by = '', at, data, account = false }, now = Date.now()) {
  const macs = readMacs(prefs, key, now);
  const was = macs.find((m) => m.by === by);
  if (was && at < was.at - TIE) return false;
  if (was && !!was.account === account && Math.abs(at - was.at) <= TIE && JSON.stringify(was.data) === JSON.stringify(data)) return false;
  writeMacs(prefs, key, [{ by, at, data, ...(account ? { account: true } : {}) }, ...macs.filter((m) => m !== was)]);
  return true;
}

/** 그 Mac 들(ids: 기기 번호)에게서 받은 값을 지워요 → 지웠는지. */
export const dropLastUsage = (prefs, key, ids, now = Date.now()) => dropWhere(prefs, key, (m) => ids.includes(m.by), now);
function dropWhere(prefs, key, gone, now) {
  const macs = readMacs(prefs, key, now);
  const rest = macs.filter((m) => !gone(m));
  if (rest.length === macs.length) return false;
  writeMacs(prefs, key, rest);
  return true;
}

/**
 * 계정에서 받은 칸을 이 폰의 마지막 값과 견줘 새것을 남겨요 → 바뀌었는지.
 * entry 가 없으면(설정 "폰에서 쓰기"를 꺼 지움·옛 서버) 마지막에 계정에 있던 값만 지우고, 이 폰이 Mac 에게 직접 받은 값과 그 앞에 다른 Mac 이 올렸던 값은 둬요
 * (Mac 이 둘일 때 하나에서 꺼도 꺼져 있는 다른 Mac 의 값은 보이게).
 * skip: "폰에서 쓰기"를 끈 것을 이 폰이 아는 Mac 들의 기기 번호(그 Mac 이 아직 지우지 못한 값을 다시 받지 않게).
 */
export function takeAccountUsage(prefs, key, me, entry, serverNow, { now = Date.now(), skip = [] } = {}) {
  if (!entry?.value?.body) return dropWhere(prefs, key, (m) => m.account, now);
  const opened = openUsage(entry.value.body, me);
  if (!opened?.data.platforms.length || skip.includes(opened.by)) return false;
  const at = usageReadAt(entry, serverNow, now);
  // 플랫폼마다 붙은 읽은 시각(readAt)은 Mac 의 시계라 이 폰의 시계로 옮겨요.
  const shift = at - opened.at;
  const platforms = opened.data.platforms.map((p) => (p.readAt ? { ...p, readAt: new Date(Date.parse(p.readAt) + shift).toISOString() } : p));
  // 계정의 값은 하나: 다른 Mac 이 올렸던 값은 이제 계정에 없으니 표시만 빼고, 그 Mac 의 마지막 값으로 둬요
  const macs = readMacs(prefs, key, now);
  if (macs.some((m) => m.account && m.by !== opened.by)) writeMacs(prefs, key, macs.map(({ account, ...m }) => (account && m.by === opened.by ? { ...m, account } : m)));
  return saveLastUsage(prefs, key, { by: opened.by, at, data: { ...opened.data, platforms }, account: true }, now);
}

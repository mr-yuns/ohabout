// 찾기 첫 화면의 '최근 검색'(소유자 결정 PR-03): 이 폰·이 계정에만 5개까지, 새것이 앞. 저장이 막혀 있으면 조용히 빈 목록.
export const RECENT_MAX = 5;
const key = (userId) => `ohabout.recentSearch.${userId || 0}`;

export function readRecent(userId, storage = globalThis.localStorage) {
  try {
    const list = JSON.parse(storage?.getItem(key(userId)) || '[]');
    return Array.isArray(list) ? list.filter((x) => typeof x === 'string' && x.trim()).slice(0, RECENT_MAX) : [];
  } catch { return []; }
}

function write(userId, list, storage) {
  try { storage?.setItem(key(userId), JSON.stringify(list)); } catch { /* 저장이 막혀 있으면 이번 화면에서만 */ }
  return list;
}

/** 검색어를 맨 앞에(같은 말은 한 번만, 대소문자 무시) → 새 목록 */
export function addRecent(userId, text, storage = globalThis.localStorage) {
  const q = String(text || '').trim().slice(0, 200);
  if (!q) return readRecent(userId, storage);
  const rest = readRecent(userId, storage).filter((x) => x.toLowerCase() !== q.toLowerCase());
  return write(userId, [q, ...rest].slice(0, RECENT_MAX), storage);
}

export const removeRecent = (userId, text, storage = globalThis.localStorage) => write(userId, readRecent(userId, storage).filter((x) => x !== text), storage);
export const clearRecent = (userId, storage = globalThis.localStorage) => write(userId, [], storage);

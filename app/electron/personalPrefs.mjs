import { CHAT_PLATFORM_IDS } from './agentPlatforms.mjs';

// 기본 AI 로 받는 값: 대화로 쓰는 모든 플랫폼(Claude·Codex·ACP 에이전트)과 '안 씀'
const AI_VALUES = new Set([...CHAT_PLATFORM_IDS, 'none']);

// 구형 전역 기본 AI는 저장된 로그인 복원으로 소유자를 확인할 수 있을 때만 한 번 이관합니다.
export function migrateLegacyPrefsData(data, scopeKey, userId, { resume = false } = {}) {
  if (!resume || !data || !scopeKey || !userId || data.legacyPrefsOwner || Object.keys(data.prefsByScope || {}).length) return false;
  const legacy = data.prefs || {};
  if (!AI_VALUES.has(legacy.defaultAi)) return false;
  data.legacyPrefsOwner = String(userId);
  data.prefsByScope = { [scopeKey]: { defaultAi: legacy.defaultAi } };
  return true;
}

export function consumeLegacyPrefsData(data) {
  const legacy = data?.prefs || {};
  if (!data || data.legacyPrefsOwner || !AI_VALUES.has(legacy.defaultAi)) return false;
  data.legacyPrefsOwner = 'consumed';
  return true;
}

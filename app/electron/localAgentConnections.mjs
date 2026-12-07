// 이 Mac 의 로그인으로 연결한 에이전트(설정 › 에이전트 연결). 연결할 수 있는 종류는 electron/agentPlatforms.mjs 의 모든 플랫폼입니다(Orca 와 같은 목록).
import { AGENT_PLATFORMS, CHAT_PLATFORM_IDS } from './agentPlatforms.mjs';

export const LOCAL_AGENTS = AGENT_PLATFORMS.map((p) => p.id);

export function localAgentIds(value) {
  return Array.isArray(value) ? LOCAL_AGENTS.filter((id) => value.includes(id)) : [];
}

export async function readyLocalAgents(probes, requested = LOCAL_AGENTS) {
  const results = await Promise.all(localAgentIds(requested).map(async (id) => {
    try {
      const status = await probes[id]();
      return status.available && ['local', 'ok'].includes(status.login) ? id : null;
    } catch {
      return null;
    }
  }));
  return results.filter(Boolean);
}

// 처음 연결한 대화용 에이전트를 기본 플랫폼으로 정할지: 대화용을 처음 연결하고, 기본 AI(defaultAi)와 봇 기본 플랫폼(botPlatform)이 모두 비어 있을 때만.
// 사용 안 함('none')을 포함해 사용자가 이미 고른 값은 덮지 않아요. 여럿을 한꺼번에 연결하면 플랫폼 순서(CHAT_PLATFORM_IDS)의 첫 번째예요. 고를 것이 없으면 ''.
export function firstDefaultPick({ found = [], existing = [], defaultAi = '', botPlatform = '' } = {}) {
  if (defaultAi || botPlatform) return '';
  if (existing.some((id) => CHAT_PLATFORM_IDS.includes(id))) return '';
  return CHAT_PLATFORM_IDS.find((id) => found.includes(id)) || '';
}

// 이 Mac 의 로그인으로 연결한 에이전트(설정 › 에이전트 연결). 연결할 수 있는 종류는 electron/agentPlatforms.mjs 의 모든 플랫폼입니다(Orca 와 같은 목록).
import { AGENT_PLATFORMS, CHAT_PLATFORM_IDS } from './agentPlatforms.mjs';

export const LOCAL_AGENTS = AGENT_PLATFORMS.map((p) => p.id);

export function localAgentIds(value) {
  return Array.isArray(value) ? LOCAL_AGENTS.filter((id) => value.includes(id)) : [];
}

// 연결할 수 있는 것(ready)과 설치되지 않은 것(missing)을 나눠요. 둘 다 아니면 로그인이 필요하거나 확인하지 못한 것.
// onReady(id): 살피기가 끝나는 대로 하나씩(가장 느린 것을 기다리지 않게)
const usable = (s) => !!s.available && ['local', 'ok'].includes(s.login);
export async function probeLocalAgents(probes, requested = LOCAL_AGENTS, onReady = null) {
  const rows = await Promise.all(localAgentIds(requested).map(async (id) => {
    let s;
    try { s = (await probes[id]()) || {}; } catch { s = { available: false, login: 'unknown' }; }
    if (usable(s)) onReady?.(id);
    return [id, s];
  }));
  return {
    ready: rows.filter(([, s]) => usable(s)).map(([id]) => id),
    missing: rows.filter(([, s]) => s.login === 'missing').map(([id]) => id),
  };
}

export async function readyLocalAgents(probes, requested = LOCAL_AGENTS) {
  return (await probeLocalAgents(probes, requested)).ready;
}

// 처음 설정의 [이 Mac 의 에이전트를 연결해요]: 연결하기 전이라도 설치·로그인을 살펴 찾은 것을 보여 줘요.
// check 는 checkAi 결과(연결하지 않은 것은 available: false 라 그대로는 "찾지 못함"으로 보여요). 연결한 것은 그대로 두고,
// 연결하지 않은 것만 probes 로 살펴 { connected: false, available, login } 을 붙여요. 살피다 실패하면 찾지 못한 것으로 둬요.
export async function detectLocalAgents(probes, check = {}, ids = LOCAL_AGENTS) {
  const rows = await Promise.all(localAgentIds(ids).map(async (id) => {
    if (check[id]?.connected) return [id, check[id]];
    try {
      const { available = false, login = 'unknown' } = (await probes[id]()) || {};
      return [id, { connected: false, available: !!available, login }];
    } catch {
      return [id, { connected: false, available: false, login: 'unknown' }];
    }
  }));
  return Object.fromEntries(rows);
}

// 처음 연결한 대화용 에이전트를 기본 플랫폼으로 정할지: 대화용을 처음 연결하고, 기본 AI(defaultAi)와 봇 기본 플랫폼(botPlatform)이 모두 비어 있을 때만.
// 사용 안 함('none')을 포함해 사용자가 이미 고른 값은 덮지 않아요. 여럿을 한꺼번에 연결하면 플랫폼 순서(CHAT_PLATFORM_IDS)의 첫 번째예요. 고를 것이 없으면 ''.
export function firstDefaultPick({ found = [], existing = [], defaultAi = '', botPlatform = '' } = {}) {
  if (defaultAi || botPlatform) return '';
  if (existing.some((id) => CHAT_PLATFORM_IDS.includes(id))) return '';
  return CHAT_PLATFORM_IDS.find((id) => found.includes(id)) || '';
}

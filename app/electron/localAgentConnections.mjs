// 이 Mac 의 로그인으로 연결한 에이전트(설정 › 에이전트 연결). 연결할 수 있는 종류는 electron/agentPlatforms.mjs 의 모든 플랫폼입니다(Orca 와 같은 목록).
import { AGENT_PLATFORMS } from './agentPlatforms.mjs';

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

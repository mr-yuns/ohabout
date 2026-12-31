// 서비스 봇 대화 입력칸의 "/" 목록: 주인이 시킨 실행(execute.mjs, 주인 방식)이 실제로 싣는 것만 보여요. 시험: test/serviceBotSlash.test.mjs
// - 내 MCP 서버(Claude·Codex): 실행이 싣는 것과 같은 정의(ownerMcp.mjs)의 이름. 기억 확인이 남은 봇은 싣지 않으므로 보이지 않아요(runner.mjs #ai).
//   앱의 도구 화면에서 추가한 MCP 도 함께 실려요(tools/runs.mjs withBotTools).
// - 스킬(Claude): 봇 폴더의 것만. 내 개인 스킬·플러그인은 봇 실행에 싣지 않아요(claude.mjs botRun).
//   실행이 도는 동안과 그 실행이 고친 설정을 되돌리기 전에는 폴더의 설정을 읽지 않아요(Claude Code 를 그 설정으로 띄우게 돼요): MCP 만.
// - 저장소가 있는 봇은 실행마다 새로 만드는 작업 폴더에서 돌아 미리 알 수 없고, Codex 는 실행할 때만 봇 전용으로 떠서 스킬을 미리 물을 수 없어요: MCP 만.
// - ACP 는 명령을 글 맨 앞에서만 알아듣는데 봇의 말은 지침 뒤에 붙고, 이 Mac 이 아닌 곳에서 도는 봇은 무엇이 있는지 알 수 없어 목록이 없어요.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { mcpStatusLabel } from '../aiCommands.mjs';
import { botToolItems } from '../tools/runs.mjs';

const PLATFORMS = new Set(['claude', 'codex']);

/**
 * @param {{ thisMac: boolean, memoryReview: boolean, settings: object }} bot 화면이 보는 봇(ipc.mjs botView)
 * @param {{ home: string, held?: () => boolean, ownerMcp: (platform: string) => object|null, skills: (dir: string) => Promise<Array> }} d
 */
export async function botSlashItems(bot, { home, held = () => false, ownerMcp, skills }) {
  const { platform, repo } = bot?.settings || {};
  if (!bot?.thisMac || !PLATFORMS.has(platform)) return [];
  const own = platform === 'claude' && !repo && home && !held() && ['skills', 'commands'].some((d) => existsSync(join(home, '.claude', d)))
    ? await Promise.resolve().then(() => skills(home)).catch(() => []) : [];
  const mcp = bot.memoryReview ? null : await Promise.resolve().then(() => ownerMcp(platform)).catch(() => null);
  return [
    ...(own || []).filter((i) => i.group === 'skill'),
    ...Object.keys(mcp || {}).map((name) => ({ group: 'mcp', kind: 'server', name, desc: mcpStatusLabel('') })),
    ...(bot.memoryReview ? [] : botToolItems(mcp)),
  ];
}

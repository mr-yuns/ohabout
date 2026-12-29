// 플랫폼이 계획 모드에서 자기 폴더에 적어 두는 계획 파일인지. 사람이 시킨 일이 아니라 바뀐 파일·되돌리기·참고 자료에 넣지 않습니다(계획은 승인 카드가 보여 줌).
// Claude 의 자리는 https://code.claude.com/docs/en/settings 의 plansDirectory(기본 ~/.claude/plans, ai/claude.mjs planText 와 같음). 저장소 안으로 정한 폴더는 저장소의 파일이라 그대로 셉니다.
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

// 대화로 쓰는 플랫폼(agentPlatforms.mjs)이 홈에 두는 자기 폴더
const FOLDERS = ['.claude', '.codex', '.cursor', '.copilot', '.gemini', '.grok', '.opencode', '.local/share/opencode', '.qwen', '.kimi', '.kimi-code', '.factory', '.kiro', '.codebuddy', '.omp'];
const within = (dir, path) => { const r = relative(dir, path); return !!r && r !== '..' && !r.startsWith(`..${sep}`) && !isAbsolute(r); };

/** cwd: 지금 일하는 폴더. 플랫폼 폴더 안에서 일하는 중이면 그 안의 파일은 시킨 파일로 봅니다. */
export function isPlanFile(path, cwd = '', { home = homedir(), env = process.env } = {}) {
  if (typeof path !== 'string' || !isAbsolute(path) || !/\.md$/i.test(path)) return false;
  const file = resolve(path);
  // 정해진 자리(<플랫폼 폴더>/plans/ 바로 아래)만: 그 폴더 안의 작업용 저장소(worktrees)·스킬의 plans 폴더에 든 것은 사람의 파일이에요.
  return [...(env.CLAUDE_CONFIG_DIR ? [resolve(env.CLAUDE_CONFIG_DIR)] : []), ...FOLDERS.map((f) => join(home, f))]
    .some((root) => dirname(file) === join(root, 'plans') && !(cwd && (resolve(cwd) === root || within(root, resolve(cwd)))));
}

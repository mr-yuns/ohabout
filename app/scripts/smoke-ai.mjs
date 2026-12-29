// AI 실행부만 따로 돌려 보는 점검 스크립트: node scripts/smoke-ai.mjs claude|codex <폴더>
import { runClaude, claudeAvailable } from '../electron/ai/claude.mjs';
import { runCodex, codexAvailable, stopCodex } from '../electron/ai/codex.mjs';

const [which = 'claude', cwd = process.cwd()] = process.argv.slice(2);
const system = '당신은 ohabout의 담당 AI입니다. 한국어로 짧게 답합니다. 파일은 읽기만 합니다.';
const prompt = '작업 폴더의 package.json 에서 이 프로젝트 이름을 알려 주세요. 그리고 지금 쓸 수 있는 MCP 서버 이름을 3개까지 적어 주세요. 두 줄로만.';
const askApproval = async (req) => { console.log('\n[권한 확인 요청]', req.tool, req.server || '', String(req.detail || '').slice(0, 80)); return 'deny'; };

const t0 = Date.now();
if (which === 'claude') {
  console.log('가용:', await claudeAvailable());
  const r = await runClaude({ cwd, prompt, system, askApproval, onProgress: (p) => process.stdout.write(`[${p}]`) });
  console.log('\n답:', r.text, '\nMCP:', r.mcp.map((m) => `${m.name}:${m.status}`).join(', '), `\n${((Date.now() - t0) / 1000).toFixed(1)}초`);
} else {
  console.log('가용:', await codexAvailable());
  const r = await runCodex({ cwd, prompt, system, askApproval, onProgress: (p) => process.stdout.write(`[${p}]`) });
  console.log('\n답:', r.text, `\n${((Date.now() - t0) / 1000).toFixed(1)}초`);
  stopCodex();
}

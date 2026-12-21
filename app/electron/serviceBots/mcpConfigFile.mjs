// 주인 방식 Claude 봇 실행에 싣는 내 MCP 서버 정의를 실행마다 파일로 넘겨요(2026-12-21 보안 검토 M3).
// SDK 의 mcpServers 는 정의 JSON 을 그대로 Claude Code 의 --mcp-config 인자로 붙여, 헤더·환경 변수의 비밀값이 프로세스 인자(ps 로 보임)에 남아요.
// 그래서 앱 데이터 폴더 안의 0700 폴더에 0600 파일로 쓰고 SDK 의 extraArgs 로 --mcp-config <파일 경로> 만 넘겨요.
// 실행이 끝나면(실패·멈춤 포함) 지우고, 앱이 꺼져 남은 파일은 다음에 켤 때 지워요(cleanMcpConfigs).
import { randomUUID } from 'node:crypto';
import { chmod, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const PREFIX = 'run-';

/** 정의를 파일로 써요. → 파일 경로 */
export async function writeMcpConfig(dir, servers) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700);
  const file = join(dir, `${PREFIX}${randomUUID()}.json`);
  await writeFile(file, JSON.stringify({ mcpServers: servers }), { mode: 0o600, flag: 'wx' });
  return file;
}

/** 한 실행의 파일을 지워요(없으면 그냥 지나가요) */
export async function removeMcpConfig(file) {
  if (file) await rm(file, { force: true });
}

/** 앱을 켤 때: 지난 실행이 남긴 파일을 모두 지워요. → 지운 개수 */
export async function cleanMcpConfigs(dir) {
  let names = [];
  try { names = await readdir(dir); } catch { return 0; }
  const left = names.filter((n) => n.startsWith(PREFIX) && n.endsWith('.json'));
  await Promise.all(left.map((n) => rm(join(dir, n), { force: true })));
  return left.length;
}

// 주인 방식 Claude 봇 실행에 싣는 내 MCP 서버 정의를 실행마다 파일로 넘겨요(2026-12-21 보안 검토 M3).
// SDK 의 mcpServers 는 정의 JSON 을 그대로 Claude Code 의 --mcp-config 인자로 붙여, 헤더·환경 변수의 비밀값이 프로세스 인자(ps 로 보임)에 남아요.
// 그래서 앱 데이터 폴더 안의 0700 폴더에 0600 파일로 쓰고 SDK 의 extraArgs 로 --mcp-config <파일 경로> 만 넘겨요.
// 실행이 끝나면(실패·멈춤 포함) 지우고, 앱이 꺼져 남은 파일은 다음에 켤 때 지워요(cleanMcpConfigs). 켤 때 지우기가 끝나야 새 파일을 써요(execute.mjs mcpConfigReady).
// Claude 가 시작(init)을 알린 뒤 바로 지우지 않는 까닭(재검토 N4): Claude Code 가 실행 도중 MCP 서버를 다시 붙일 때(끊긴 서버 다시 연결 등)
//   --mcp-config 파일을 다시 읽지 않는다는 것을 공식 문서·소스로 확인할 수 없어요. 일찍 지우면 그때 내 MCP 서버가 빠질 수 있어 실행이 끝날 때 지워요.
//   파일은 0700 폴더의 0600 파일이라 이 Mac 의 다른 사용자는 읽을 수 없어요.
// 폴더는 lstat 으로 봐서 내 uid 의 진짜 폴더일 때만 써요(링크면 다른 곳에 쓰거나 지우게 될 수 있어요, 재검토 N4).
import { randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const PREFIX = 'run-';

/** 내 uid 의 진짜 폴더인지(링크·남의 폴더면 false) */
async function ownDir(dir) {
  let st;
  try { st = await lstat(dir); } catch { return false; }
  if (st.isSymbolicLink() || !st.isDirectory()) return false;
  return typeof process.getuid !== 'function' || st.uid === process.getuid();
}

/** 정의를 파일로 써요. → 파일 경로 */
export async function writeMcpConfig(dir, servers) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if (!(await ownDir(dir))) throw new Error('The MCP config folder is not a plain folder owned by this user.');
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
  if (!(await ownDir(dir))) return 0;
  let names = [];
  try { names = await readdir(dir); } catch { return 0; }
  const left = names.filter((n) => n.startsWith(PREFIX) && n.endsWith('.json'));
  await Promise.all(left.map((n) => rm(join(dir, n), { force: true })));
  return left.length;
}

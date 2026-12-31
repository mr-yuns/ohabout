// Cline 은 ACP 로 받은 mcpServers 를 적어만 두고 잇지 않아요(3.0.77 실측). 설정 파일의 자리를 바꾸는 CLINE_MCP_SETTINGS_PATH 로, 내 설정의 서버에 앱의 도구를 더한 임시 파일을 그 실행에만 줘요.
// 내 설정에 로그인 정보(oauth)가 있으면 Cline 이 새 토큰을 그 파일에 적으므로 바꾸지 않아요(임시 파일에 적히면 원래 로그인이 풀림).
import { mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { json, read } from './ompMcp.mjs';

const clineFile = (env, home) => env.CLINE_MCP_SETTINGS_PATH?.trim() || join(env.CLINE_DATA_DIR?.trim() || join(env.CLINE_DIR?.trim() || join(env.HOME || home, '.cline'), 'data'), 'settings', 'cline_mcp_settings.json');
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

/** 내 설정에 servers([{ name, command, args }])를 더한 설정. 더할 수 없으면(로그인 정보가 있거나 읽지 못함) null */
export function clineSettings(servers, { env = {}, home = homedir() } = {}) {
  let text = '';
  try { text = readFileSync(clineFile(env, home), 'utf8'); } catch (e) { if (e?.code !== 'ENOENT') return null; }
  const mine = json(text);
  if (text.trim() && !isObj(mine.mcpServers)) return Object.keys(mine).length || /^\s*\{\s*\}\s*$/.test(text) ? { ...mine, mcpServers: rows(servers) } : null;
  const own = mine.mcpServers || {};
  if (Object.values(own).some((s) => isObj(s?.oauth) || isObj(s?.oauthClient))) return null;
  return { ...mine, mcpServers: { ...rows(servers), ...own } };
}
const rows = (servers) => Object.fromEntries(servers.map((s) => [s.name, { command: s.command, args: s.args }]));

/** 그 실행에만 줄 환경값과 끝날 때 지우는 함수. 더할 수 없으면 빈 것 */
export function clineMcpEnv(servers, o = {}) {
  const settings = servers.length ? clineSettings(servers, o) : null;
  if (!settings) return { env: {}, cleanup: () => {} };
  const dir = mkdtempSync(join(tmpdir(), `ohabout-cline-${process.pid}-`)); // 0700. 앱이 갑자기 꺼져 남으면 다음에 켤 때 지워요(approvalFile.mjs)
  const file = join(dir, 'cline_mcp_settings.json');
  writeFileSync(file, `${JSON.stringify(settings)}\n`, { mode: 0o600 });
  return { env: { CLINE_MCP_SETTINGS_PATH: file }, cleanup: () => { try { keepMine(settings, json(read(file)), clineFile(o.env || {}, o.home || homedir())); } catch { /* 원래 설정은 그대로 */ } try { rmSync(dir, { recursive: true, force: true }); } catch { /* 임시 폴더 */ } } };
}
const KEEP = ['oauth', 'oauthClient', 'disabled'];
/** 그 실행에서 내 서버에 바뀐 것 가운데 로그인과 켜고 끄기(KEEP)만 내 설정에 옮겨요. 명령·주소는 옮기지 않아요(임시 파일은 그 실행의 에이전트도 고칠 수 있음). 그사이 내 설정에서 바뀐 서버는 두어요 */
function keepMine(given, now, file) {
  const was = json(read(file));
  if (!isObj(was.mcpServers) || !isObj(now.mcpServers)) return;
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const changed = Object.keys(was.mcpServers).filter((k) => isObj(now.mcpServers[k]) && same(was.mcpServers[k], given.mcpServers[k]) && !same(now.mcpServers[k], given.mcpServers[k]));
  if (!changed.length) return;
  const moved = (k) => { const row = { ...was.mcpServers[k] }; for (const f of KEEP) if (Object.hasOwn(now.mcpServers[k], f)) row[f] = now.mcpServers[k][f]; else delete row[f]; return row; };
  const next = { ...was, mcpServers: { ...was.mcpServers, ...Object.fromEntries(changed.map((k) => [k, moved(k)])) } };
  if (same(next, was)) return;
  const at = realpathSync(file), tmp = `${at}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, at);
}

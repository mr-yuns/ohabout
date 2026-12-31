// OMP 의 내 MCP 서버를 앱의 대화에서도 쓰게 합니다. `omp acp` 는 자기 설정의 MCP 서버를 싣지 않고, 설정 mcp.acpServers 에 이름이 있는 것만 싣습니다(19.4.3 부터).
// 앱은 설정 파일에서 이름만 모아 그 실행에만 덧씌울 설정(PI_CONFIG_FILES)으로 넘깁니다. 주소·키·명령은 OMP 가 직접 읽고(변수·!명령·OAuth 포함) 앱은 넘기거나 적지 않아요.
// 끈 서버(enabled: false·disabledServers)·프로젝트 설정 끄기·허용 목록은 OMP 가 그대로 지킵니다. 근거: oh-my-pi docs/mcp-config.md "On-disk servers in ACP sessions".
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { askingDir } from '../protectedDirs.mjs';

export const read = (file) => { try { return readFileSync(file, 'utf8'); } catch { return ''; } };
// YAML 의 주석을 뺌. 따옴표가 든 줄의 것은 글의 일부일 수 있어 그대로 둠
const noNotes = (text) => text.replace(/^(?!.*["'])(.*?)(?:^|[ \t])#.*$/gm, '$1');
export const json = (text) => {
  // OpenCode 의 .jsonc: 글 밖의 주석과 끝 쉼표를 뺌
  // 닫지 않은 글과 주석은 끝까지 그대로 둬요(JSON 으로 읽히지 않음)
  const plain = text.replace(/^\uFEFF/, '').replace(/("(?:\\.|[^"\\])*"|"[\s\S]*)|\/\/[^\n]*|\/\*[\s\S]*?\*\/|(\/\*[\s\S]*)/g, (_, str, open) => str || open || '').replace(/("(?:\\.|[^"\\])*"|"[\s\S]*)|,(?=\s*[}\]])/g, (_, str) => str || '');
  try { const o = JSON.parse(plain); return o && typeof o === 'object' ? o : {}; } catch { return {}; }
};
const keys = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? Object.keys(o) : []);

/** OMP 의 내 설정 폴더: 프로필(OMP_PROFILE, 없으면 PI_PROFILE)이 PI_CODING_AGENT_DIR 보다 먼저예요. */
export function ompAgentDir(env = {}, home = homedir()) {
  const root = join(env.HOME || home, env.PI_CONFIG_DIR || '.omp');
  const profile = env.OMP_PROFILE ?? env.PI_PROFILE ?? '';
  if (/^[\w-][\w.-]*$/.test(profile) && profile !== 'default') return join(root, 'profiles', profile, 'agent');
  return env.PI_CODING_AGENT_DIR || join(root, 'agent');
}

/** 저장소(작업 폴더) 쪽에서 OMP 가 MCP 서버를 읽는 파일. 모두 묻지 않고 고칠 수 없는 곳이어야 해요(workGuard.mjs GUARDED_NAMES, 시험이 견줌). */
const SERVER_FILES = ['.omp/mcp.json', '.omp/.mcp.json', '.claude/.mcp.json', '.claude/mcp.json', 'mcp.json', '.mcp.json'];
const OPENCODE_FILES = ['opencode.json', 'opencode.jsonc', '.opencode/opencode.json', '.opencode/opencode.jsonc'];
const CODEX_FILE = '.codex/config.toml';
const CONFIG_FILES = ['config.yml', 'config.yaml'];
export const FOLDER_MCP_FILES = [...SERVER_FILES, ...OPENCODE_FILES, CODEX_FILE, ...CONFIG_FILES.map((f) => `.omp/${f}`)];

/** 설정에 적은 mcp.acpServers: 적지 않았으면 undefined, 이름으로 읽지 못하는 모양이면 null. 여러 줄·한 줄({ mcp: { acpServers: [] } })·점 이름을 보고, 주석 줄은 빼요. */
function picked(file) {
  const at = /(?:^|[\s{,.])["']?(?:mcp\.)?acpServers["']?\s*:[ \t]*(\[[^\]]*\]|(?:\s*?\n[ \t]*-[^\n]*)+)?/m.exec(noNotes(read(file)).replace(/^[^\S\n\r\u2028\u2029]*#.*$/gm, ''));
  if (!at) return undefined;
  const names = (at[1] || '?').replace(/^\[|\]$/g, '').split(/\n[ \t]*-|,/).map((x) => x.trim().replace(/(?<!\s)\s+#.*$/, '').replace(/^(["'])(.*)\1$/, '$2')).filter(Boolean);
  return names.every((n) => /^[\p{L}\p{N}\p{M}_.:@/ -]+$/u.test(n)) ? names : null;
}
const clean = (names) => [...new Set(names.filter((n) => typeof n === 'string' && n && n.length <= 100))];

/** 앱이 폴더의 MCP 서버를 실어 주는 플랫폼인지(나머지는 각 플랫폼이 스스로 실음) */
export const ownFolderMcp = (ai) => ai === 'omp';

// opencode 의 새 모양은 mcp.servers 아래에 적어요(이름이 servers 인 서버는 명령이나 주소가 글이나 목록). 두 자리에 함께 적었으면 모두 봐요
const isServer = (x) => [x?.command, x?.url].some((v) => typeof v === 'string' || Array.isArray(v));
const opencode = ({ mcp }) => (keys(mcp?.servers).length && !isServer(mcp.servers) ? { ...Object.fromEntries(Object.entries(mcp).filter(([, x]) => isServer(x))), ...mcp.servers } : mcp);
/** Codex 설정(TOML)의 서버: [mcp_servers.이름] · 점으로 이은 열쇠 · [mcp_servers] 아래의 줄 · 한 줄 표. lines: 이름 → 그 서버를 적은 줄들. odd: 다 읽지 못했을 수 있음 */
function codex(text) {
  const key = String.raw`(?:"([^"\n]+)"|'([^'\n]+)'|([\w-]+))\s*`;
  const lines = new Map();
  let now = []; // 이 줄이 속한 서버
  const add = (from, re) => { const all = [...from.matchAll(re)]; if (all.length) now = all.map((m) => m[1] || m[2] || m[3]); return all.length > 0; };
  let under = false;
  let odd = /\\[ux]|"""|'''/i.test(text);
  for (const line of text.split('\n')) {
    if (/^\s*(#|$)/.test(line)) continue;
    const table = /^\s*mcp_servers\s*=\s*\{(.*)\}\s*(?:#.*)?$/.exec(line)?.[1];
    if (/^\s*\[/.test(line)) { under = /^\s*\[\s*mcp_servers\s*\]/.test(line); now = []; }
    else if (under) add(line, new RegExp(`^\\s*${key}[.=]`, 'g'));
    if (table !== undefined) {
      const flat = ['']; // 짝이 맞는 { } 는 겹친 것까지 0 하나로
      for (const x of table.replace(/=\s*(?:"(?:\\.|[^"\\])*"|'[^']*')/g, '=0').split(/([{}])/)) if (x === '{') flat.push(''); else if (x === '}' && flat.length > 1) { flat.pop(); flat[flat.length - 1] += '0'; } else flat[flat.length - 1] += x;
      add(flat.join('{'), new RegExp(`(?:^|,)\\s*${key}[.=]`, 'g'));
    } else if (/mcp_servers/.test(line) && !add(line, new RegExp(`^\\s*(?:\\[\\s*)?mcp_servers\\s*\\.\\s*${key}`, 'g')) && !under) odd = true;
    const said = !/^\s*(?:enabled|(?=\w*timeout)\w+)\s*=/.test(line) && line.trim().replace(/^([\w."'-]+)\s*=\s*/, '$1 = ');
    for (const n of now) { if (!lines.has(n)) lines.set(n, []); if (said !== false) lines.get(n).push(said); }
  }
  return { lines, odd };
}

const SAME = /^(?:name|description|enabled|disabled|(?=\w*timeout)\w+)$/i; // 바뀌어도 하는 일이 같은 칸. 모르는 칸은 모두 지문에 넣어요
const sorted = (x) => (Array.isArray(x) ? x.map(sorted) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sorted(x[k])])) : x);
const what = (x) => sorted(Object.fromEntries(Object.entries(x && typeof x === 'object' ? x : {}).filter(([k]) => !SAME.test(k))));
/** 이 폴더에 적힌 MCP 서버: 이름 → 적힌 내용의 지문. 비밀일 수 있는 값은 지문의 재료로만 쓰고 돌려주지 않아요. */
export function folderMcpServers(cwd) {
  if (!cwd) return {};
  const found = [
    ...SERVER_FILES.map((f) => json(read(join(cwd, f))).mcpServers),
    ...OPENCODE_FILES.map((f) => opencode(json(read(join(cwd, f))))),
  ].flatMap((o) => keys(o).map((n) => [n, what(o[n])]));
  found.push(...codex(read(join(cwd, CODEX_FILE))).lines);
  return Object.fromEntries(clean(found.map(([n]) => n)).map((n) => [n, createHash('sha256').update(JSON.stringify([...new Set(found.filter(([x]) => x === n).map((x) => JSON.stringify(x)))])).digest('hex').slice(0, 16)]));
}
/** 이 폴더에 적힌 MCP 서버의 이름 */
export const folderMcpNames = (cwd) => Object.keys(folderMcpServers(cwd));

/** 폰의 폴더 확인 시트가 보일 폴더별 서버 이름. macOS 가 허용을 묻는 폴더는 미리 읽지 않고, 이름이 너무 많으면 빼서 Mac 에서 보낼 때 물어요. */
export function folderServersFor(folders, home) {
  return Object.fromEntries(folders.filter((f) => !askingDir(f, home)).map((f) => [f, folderMcpNames(f)]).filter(([, names]) => names.length && names.length <= FOLDER_SERVERS_MAX));
}
export const FOLDER_SERVERS_MAX = 20;

/** 앱이 이름을 다 읽지 못하는 서버가 있을 수 있는 폴더인지: 저장소의 플러그인(위 폴더의 것도 읽음)·확장, 못 읽는 모양의 Codex·opencode 설정. 홈 폴더는 내 설정이라 아님 */
function hidesServers(cwd, home) {
  if (resolve(cwd) === resolve(home)) return false;
  for (let dir = resolve(cwd); dir !== resolve(home) && dir !== dirname(dir); dir = dirname(dir)) if (existsSync(join(dir, '.omp', 'plugins'))) return true;
  return existsSync(join(cwd, '.omp', 'extensions')) || [...CONFIG_FILES, 'settings.json'].some((f) => /extension|plugin|marketplace|\\[ux]/i.test(noNotes(read(join(cwd, '.omp', f)))))
    || codex(read(join(cwd, CODEX_FILE))).odd || folderMcpNames(cwd).some((n) => n.includes('{'));
}

/** 실을 내 서버의 이름: 내가 mcp.acpServers 를 정해 뒀으면 그대로(읽지 못하면 null), 아니면 내 설정의 서버 모두. PI_CONFIG_FILES 의 상대 경로는 작업 폴더 기준이에요. */
function myMcpNames({ cwd, env, home }) {
  const dir = ompAgentDir(env, home);
  const more = String(env.PI_CONFIG_FILES || '').split(delimiter).filter(Boolean).map((f) => resolve(cwd, f.replace(/^~(?=\/|$)/, home)));
  const pick = [...CONFIG_FILES.map((f) => join(dir, f)), ...more].map(picked).findLast((x) => x !== undefined);
  if (pick !== undefined) return pick;
  return clean(['mcp.json', '.mcp.json'].map((f) => json(read(join(dir, f)))).flatMap((o) => [...keys(o.mcpServers), ...(Array.isArray(o.enabledServers) ? o.enabledServers : [])]));
}

/**
 * OMP 를 띄울 때 더할 변수와 끝난 뒤 정리. 저장소의 설정도 acpServers 를 정할 수 있어, 앱이 늘 마지막에 읽히는 분명한 목록을 넘겨요.
 * folder: 이 폴더에 적힌 서버 가운데 확인 창에서 승인한 이름. 없으면 저장소의 서버를 모두 끄고 내 서버만 실어요.
 * 있으면 승인한 것과 내 것만 실어요. 저장소의 것이 대신 뜨지 않게 이름이 같은 내 서버는 빼고(앱이 다 읽지 못하는 폴더면 내 것을 모두 뺌), 저장소가 정한 목록은 줄이는 데만 써요.
 */
export function ompMcpEnv({ cwd, env = {}, home = env.HOME || homedir(), folder = [] }) {
  const mine = myMcpNames({ cwd, env, home });
  const repo = folderMcpNames(cwd);
  const ok = mine ? repo.filter((n) => folder.includes(n)) : [];
  const picks = CONFIG_FILES.map((f) => picked(join(cwd, '.omp', f))).filter((x) => x !== undefined);
  const names = ok.length ? [...ok, ...(hidesServers(cwd, home) ? [] : mine.filter((n) => !repo.includes(n)))].filter((n) => picks.every((x) => x?.includes(n))) : mine;
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-omp-'));
  chmodSync(dir, 0o700);
  const file = join(dir, 'mcp.yml');
  writeFileSync(file, `${JSON.stringify({ mcp: { ...(ok.length ? {} : { enableProjectConfig: false }), ...(names ? { acpServers: names } : {}) } })}\n`, { mode: 0o600 });
  return { env: { PI_CONFIG_FILES: [env.PI_CONFIG_FILES, file].filter(Boolean).join(delimiter) }, cleanup: () => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* 임시 폴더 정리 실패는 넘김 */ } } };
}

// 에이전트마다 사용자 범위의 MCP·스킬·플러그인을 두는 자리(홈 폴더 기준). 읽기만 해요.
// MCP 는 각 CLI 의 mcp add 가 적는 자리, 스킬은 실제로 읽는 자리예요(2026-12-31 실측).
// 저장소 안의 것(.mcp.json 등)은 그 저장소의 것이라 넣지 않아요.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { parseDocument, visit } from 'yaml';
import { json as looseJson } from '../ai/ompMcp.mjs';
import { parseCodexToml } from '../serviceBots/ownerMcp.mjs';
import { frontMatter, safeName } from './format.mjs';

const OPENCODE = ['opencode.json', 'opencode.jsonc', 'config.json'].map((f) => `.config/opencode/${f}`);
/** mcp: MCP 를 적는 파일 · skills: 스킬 폴더들이 든 곳 · extensions: 꾸러미 폴더들이 든 곳 · dollar: $이름 도 환경 변수로 읽는 앱 */
export const PLACES = {
  claude: { mcp: ['.claude.json'], skills: ['.claude/skills'] },
  codex: { mcp: ['.codex/config.toml'], skills: ['.codex/skills'] },
  cursor: { mcp: ['.cursor/mcp.json'], skills: ['.cursor/skills'] },
  copilot: { mcp: ['.copilot/mcp-config.json'], skills: ['.copilot/skills'] },
  gemini: { mcp: ['.gemini/settings.json'], skills: ['.gemini/skills'], extensions: ['.gemini/extensions'], dollar: true },
  antigravity: { mcp: ['.gemini/config/mcp_config.json', '.gemini/antigravity/mcp_config.json', '.gemini/antigravity-cli/mcp_config.json'], skills: ['.gemini/config/skills', '.gemini/antigravity/skills'] },
  grok: { mcp: ['.grok/config.toml', '.grok/mcp.json'], skills: ['.grok/skills'] },
  opencode: { mcp: OPENCODE, skills: ['.config/opencode/skills', '.config/opencode/skill'] },
  'qwen-code': { mcp: ['.qwen/settings.json'], skills: ['.qwen/skills'], extensions: ['.qwen/extensions'], dollar: true },
  kimi: { mcp: ['.kimi-code/mcp.json', '.kimi/mcp.json'], skills: ['.kimi-code/skills', '.kimi/skills'] },
  droid: { mcp: ['.factory/mcp.json'], skills: ['.factory/skills'] },
  kiro: { mcp: ['.kiro/settings/mcp.json'], skills: ['.kiro/skills'] },
  goose: { mcp: ['.config/goose/config.yaml'], skills: ['.config/goose/skills', '.config/agents/skills'] },
  aug: { mcp: ['.augment/settings.json'], skills: [] },
  cline: { mcp: ['.cline/data/settings/cline_mcp_settings.json'], skills: ['.cline/skills'] },
  hermes: { mcp: ['.hermes/config.yaml'], skills: ['.hermes/skills'] },
  'mimo-code': { mcp: ['.config/mimocode/mimocode.json', '.config/mimocode/mimocode.jsonc'], skills: ['.config/mimocode/skills', '.mimocode/skills'] },
  kilo: { mcp: ['.config/kilo/opencode.json', '.config/kilo/kilo.json', '.config/kilo/kilo.jsonc'], skills: ['.config/kilo/skills', '.kilocode/skills', '.kilo/skills'] },
  codebuddy: { mcp: ['.codebuddy/.mcp.json', '.codebuddy.json'], skills: ['.codebuddy/skills'] },
  omp: { mcp: ['.omp/agent/mcp.json'], skills: ['.omp/agent/skills'] },
};
/** 여러 앱이 함께 쓰는 스킬 자리와 그것을 읽는 앱 */
const SHARED = '.agents/skills';
const SHARED_READERS = ['codex', 'cursor', 'copilot', 'gemini', 'opencode', 'qwen-code', 'kimi', 'goose', 'cline', 'kilo', 'codebuddy', 'mimo-code', 'omp'];
/** 내 Claude 의 스킬 폴더도 스스로 읽는 앱 */
const CLAUDE_READERS = ['opencode', 'goose', 'kilo'];

/** 자리를 실제 경로로. Codex 는 CODEX_HOME 을 옮겨 쓸 수 있어요 */
export function placeOf(rel, { home = homedir(), env = {} } = {}) {
  const codex = env.CODEX_HOME;
  return rel.startsWith('.codex/') && codex && isAbsolute(codex) ? join(codex, rel.slice('.codex/'.length)) : join(home, rel);
}
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** Goose 의 확장 → MCP 서버 모양. 기본 제공(builtin·platform)은 Goose 안에만 있어 빼요. env_keys 는 값이 키체인에 있어 이름만 알아요 */
const gooseServers = (extensions) => Object.fromEntries(Object.entries(isObj(extensions) ? extensions : {}).flatMap(([name, x]) => {
  if (!isObj(x) || !['stdio', 'sse', 'streamable_http'].includes(x.type)) return [];
  const names = (Array.isArray(x.env_keys) ? x.env_keys : []).filter((k) => /^\w+$/.test(k));
  const env = { ...Object.fromEntries(names.map((k) => [k, `\${${k}}`])), ...(isObj(x.envs) ? x.envs : {}) };
  return [[name, { enabled: x.enabled, ...(x.type === 'stdio' ? { command: x.cmd, args: x.args || [], env } : { type: x.type === 'sse' ? 'sse' : 'http', url: x.uri, headers: x.headers }) }]];
}));
/** YAML 설정. 값은 모두 적힌 글 그대로 읽어요(긴 번호·앞자리 0 이 숫자로 바뀌지 않게). 깨졌거나 자기를 가리키면 {} */
function yamlConf(text, goose) {
  try {
    const doc = parseDocument(text, { schema: 'failsafe', merge: true, logLevel: 'silent' });
    if (doc.errors.length) return {};
    visit(doc, { Scalar(at, x) { if (at !== 'key' && x.type === 'PLAIN' && /^(?:null|~|)$/i.test(x.value)) x.value = null; } });
    const o = JSON.parse(JSON.stringify(doc.toJS(), (k, v) => (typeof v === 'string' && (k === 'enabled' || k === 'disabled') ? !/^(?:false|no|off|0)$/i.test(v) : v)));
    return isObj(o) ? { ...o, ...(goose ? { mcpServers: gooseServers(o.extensions) } : {}) } : {};
  } catch { return {}; }
}
/** 설정 파일의 글을 읽어요. 주석이 든 JSON 도 읽고, 깨졌으면 {} */
export function readConf(text, rel) {
  if (rel.endsWith('.toml')) return parseCodexToml(text);
  if (rel.endsWith('.yaml')) return yamlConf(text, rel.includes('/goose/'));
  try { const o = JSON.parse(text); return isObj(o) ? o : {}; } catch { return looseJson(text); }
}
/** 읽은 설정에 적힌 MCP 서버들 { 이름: 정의 }. 앱마다 표의 이름이 달라요 */
export function serversIn(o) {
  return Object.assign({}, ...[o.servers, isObj(o.mcp?.servers) ? o.mcp.servers : o.mcp, o.mcp_servers, o.mcpServers].filter(isObj));
}
const isDir = (p) => { try { return statSync(p).isDirectory(); } catch { return false; } };

/** 스킬 폴더들이 든 곳 → [{ dir, from: [플랫폼] }] */
export function skillPlaces(o = {}) {
  const readers = SHARED_READERS.filter((p) => isDir(placeOf(`${dirname(PLACES[p].skills[0])}/`, o)));
  return [...Object.entries(PLACES).flatMap(([p, x]) => x.skills.map((rel) => ({ dir: placeOf(rel, o), from: [p] }))), { dir: placeOf(SHARED, o), from: readers }];
}
/** 한 곳에 든 스킬 폴더의 이름(점으로 시작하는 것은 그 앱이 넣은 것). 링크로 이은 폴더도 세요 */
export function skillsAt(dir) {
  let names;
  try { names = readdirSync(dir); } catch { return []; }
  return names.filter((n) => !n.startsWith('.') && (() => { try { return statSync(join(dir, n, 'SKILL.md')).isFile(); } catch { return false; } })()).sort();
}
/** 그 에이전트가 스스로 읽는 내 스킬의 이름들(앱이 같은 것을 한 번 더 싣지 않게). 폴더 이름과 머리글의 이름이 다를 수 있어 둘 다 */
export function ownSkills(platform, o = {}) {
  const x = PLACES[platform];
  if (!x) return [];
  return [...new Set([...x.skills, ...(SHARED_READERS.includes(platform) ? [SHARED] : []), ...(CLAUDE_READERS.includes(platform) ? PLACES.claude.skills : [])].flatMap((rel) => {
    const dir = placeOf(rel, o);
    return skillsAt(dir).flatMap((n) => { let name = ''; try { name = safeName(frontMatter(readFileSync(join(dir, n, 'SKILL.md'), 'utf8')).data.name || ''); } catch { /* 읽지 못함 */ } return name && name !== n ? [n, name] : [n]; });
  }))];
}

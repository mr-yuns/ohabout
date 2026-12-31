// 주인 방식 서비스 봇 실행에 싣는 "내 MCP 서버"(2026-12-21 소유자 결정 D: 내 MCP 모두 싣기).
// 봇은 주인의 전역 지침·훅·스킬·메모리·허용 규칙 없이 돌지만(execute.mjs 머리 설명), 이 Mac 에 연결해 둔 MCP 서버는 그대로 써요.
// 플러그인을 통째로 켜면 지침·훅·스킬까지 실리므로, 켜 둔 플러그인이 주는 MCP 서버 정의만 골라 옮겨요.
//   Claude: ~/.claude.json 의 mcpServers(사용자 범위) + ~/.claude/settings.json enabledPlugins 로 켠 플러그인의 MCP 서버
//           (installed_plugins.json 의 설치 폴더 → .claude-plugin/plugin.json 의 mcpServers, 없으면 .mcp.json).
//           플러그인 서버 이름은 Claude Code 와 같은 plugin_<플러그인>_<서버> 로 둬요(도구 이름 mcp__plugin_…__ 이 평소와 같게).
//           ${CLAUDE_PLUGIN_ROOT}·${CLAUDE_PLUGIN_DATA} 는 그 플러그인 폴더로 바꾸고, stdio 서버에는 같은 이름의 환경 변수도 줘요.
//   Codex:  ~/.codex/config.toml 의 [mcp_servers.*] + 켠 플러그인([plugins."<이름>@<마켓>"] enabled = true)의 MCP 서버
//           (plugins/cache/<마켓>/<이름>/<판>/.codex-plugin/plugin.json 의 mcpServers, 없으면 .mcp.json). 설정의 플러그인별 덮어쓰기
//           ([plugins."…".mcp_servers.<서버>.tools.<도구>])도 합쳐요.
//           도구 승인은 기본 '묻기'(default_tools_approval_mode = "prompt")로 둬요: 이름을 모르는 도구도 승인 요청으로 와야
//           분명한 바깥 쓰기(메일 보내기 등, extGuard.forcedApproval)를 늘 주인에게 물을 수 있어서예요. 이름이 적힌 도구의 미리 허용(approve)은 따르되,
//           바깥 쓰기 도구는 '묻기'로 바꿔요.
// 비밀값: 정의(env·헤더 등)는 봇 폴더·저장소·봇 전용 CODEX_HOME 의 config.toml 에는 쓰지 않아요. Claude 는 실행마다 앱 데이터 폴더의 0600 파일로 쓰고
//   --mcp-config <파일 경로> 만 넘긴 뒤 끝나면 지워요(mcpConfigFile.mjs, 프로세스 인자에 비밀값이 남지 않게). Codex 는 thread/start 의 config(JSON-RPC 표준 입력).
// '묻기'로 정한 도구(ownerPromptTools): 플러그인·내 설정이 도구별로 묻기로 정한 것은 승인 방식과 상관없이 주인에게 물어요(소유자 결정 H2).
// 읽지 못한 파일·모르는 모양은 조용히 건너뛰어요(그 서버만 빠짐). 다만 묻기 근거를 읽지 못하면 그 서버의 도구를 모두 물어요(ownerPromptTools).
// 시험: test/svcBotApprovals.test.mjs·test/svcBotReview.test.mjs
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { forcedApproval } from './extGuard.mjs';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const readJson = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };
const isDir = (p) => { try { return statSync(p).isDirectory(); } catch { return false; } };
const safeName = (s) => String(s).replace(/[^A-Za-z0-9_-]/g, '_');
const NAME_OK = /^[^\0\n\r]{1,120}$/;

/** 글 안의 ${이름} 을 바꿔요(값 깊이까지). 모르는 이름은 그대로 둬요(Claude Code·Codex 가 환경 변수로 펼침). */
function subst(v, vars) {
  if (typeof v === 'string') return v.replace(/\$\{([A-Z_][A-Z0-9_]*)\}/g, (m, k) => (Object.hasOwn(vars, k) ? vars[k] : m));
  if (Array.isArray(v)) return v.map((x) => subst(x, vars));
  if (isObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, subst(x, vars)]));
  return v;
}

/** 있는데 읽지 못한(JSON 이 아니거나 열 수 없는) 파일인지 */
const unreadable = (file) => { try { statSync(file); } catch { return false; } return !isObj(readJson(file)); };

/** 플러그인의 MCP 서버 목록(plugin.json 의 mcpServers: 표·파일 경로·경로 배열, 없으면 기본 파일).
 * broken(배열)을 주면 있는데 읽지 못한 정의 파일을 거기에 담아요(묻기 근거를 읽지 못한 것, ownerPromptTools). */
function pluginServers(root, manifest, fallback, broken = null) {
  const spec = manifest?.mcpServers;
  const fromFile = (rel) => {
    const file = isAbsolute(rel) ? rel : resolve(root, rel);
    if (!(file === root || file.startsWith(`${root}/`))) return {}; // 플러그인 폴더 밖의 파일은 읽지 않아요
    const d = readJson(file);
    if (broken && unreadable(file)) broken.push(file);
    return isObj(d?.mcpServers) ? d.mcpServers : isObj(d) ? d : {};
  };
  if (isObj(spec)) return isObj(spec.mcpServers) ? spec.mcpServers : spec;
  if (typeof spec === 'string') return fromFile(spec);
  if (Array.isArray(spec)) return Object.assign({}, ...spec.filter((x) => typeof x === 'string').map(fromFile));
  return fromFile(fallback);
}

// ---------- Claude

const CLAUDE_KEYS = ['type', 'command', 'args', 'env', 'url', 'headers', 'headersHelper', 'timeout', 'alwaysLoad'];
function claudeServer(def, { root = '', data = '' } = {}) {
  if (!isObj(def)) return null;
  const vars = root ? { CLAUDE_PLUGIN_ROOT: root, CLAUDE_PLUGIN_DATA: data } : {};
  const d = subst(Object.fromEntries(CLAUDE_KEYS.filter((k) => def[k] !== undefined && def[k] !== null).map((k) => [k, def[k]])), vars);
  if (typeof d.url === 'string' && d.url) {
    if (!d.type || d.type === 'stdio') d.type = 'http';
    if (!['http', 'sse'].includes(d.type)) return null;
    delete d.command; delete d.args; delete d.env;
    return d;
  }
  if (typeof d.command !== 'string' || !d.command) return null;
  if (d.type && d.type !== 'stdio') return null;
  if (d.args !== undefined && !(Array.isArray(d.args) && d.args.every((a) => typeof a === 'string'))) return null;
  // 플러그인 서버는 Claude Code 처럼 CLAUDE_PLUGIN_ROOT·CLAUDE_PLUGIN_DATA 를 환경 변수로도 받아요(정의에 같은 이름이 있으면 그것이 이겨요)
  const env = { ...(root ? { CLAUDE_PLUGIN_ROOT: root, CLAUDE_PLUGIN_DATA: data } : {}), ...(isObj(d.env) ? Object.fromEntries(Object.entries(d.env).filter(([, v]) => typeof v === 'string')) : {}) };
  delete d.headers; delete d.headersHelper; delete d.url;
  return { ...d, ...(Object.keys(env).length ? { env } : {}) };
}

/**
 * 내 Claude MCP 서버 정의 → { 이름: McpServerConfig }(Claude Agent SDK 의 mcpServers 모양, sdk.d.ts McpStdioServerConfig·McpHttpServerConfig·McpSSEServerConfig).
 * @param {{ home?: string }} [o]
 */
export function claudeOwnerMcp({ home = homedir() } = {}) {
  const out = {};
  const user = readJson(join(home, '.claude.json'));
  for (const [name, def] of Object.entries(isObj(user?.mcpServers) ? user.mcpServers : {})) {
    if (!NAME_OK.test(name)) continue;
    const s = claudeServer(def);
    if (s) out[name] = s;
  }
  const settings = readJson(join(home, '.claude', 'settings.json'));
  const installed = readJson(join(home, '.claude', 'plugins', 'installed_plugins.json'));
  const enabled = Object.entries(isObj(settings?.enabledPlugins) ? settings.enabledPlugins : {}).filter(([, on]) => on === true).map(([id]) => id);
  for (const id of enabled) {
    const [plugin, market = ''] = id.split('@');
    const rows = Array.isArray(installed?.plugins?.[id]) ? installed.plugins[id] : [];
    const row = rows.find((r) => r?.scope === 'user') || rows[0];
    const root = typeof row?.installPath === 'string' && isAbsolute(row.installPath) && isDir(row.installPath) ? row.installPath : '';
    if (!root || !plugin) continue;
    const data = join(home, '.claude', 'plugins', 'data', safeName(`${plugin}-${market}`).replace(/_/g, '-'));
    const servers = pluginServers(root, readJson(join(root, '.claude-plugin', 'plugin.json')), '.mcp.json');
    for (const [name, def] of Object.entries(servers)) {
      if (!NAME_OK.test(name)) continue;
      const key = `plugin_${safeName(plugin)}_${safeName(name)}`;
      const s = claudeServer(def, { root, data });
      if (s && !out[key]) out[key] = s;
    }
  }
  return out;
}

// ---------- Codex

/**
 * config.toml 의 표 몇 개(mcp_servers·plugins)만 읽는 작은 TOML 읽개. 글·여러 줄 글·숫자·참거짓·배열·한 줄 표를 읽어요.
 * 날짜 같은 다른 값은 글로 남기고, 읽지 못하는 줄은 건너뛰어요. → { mcp_servers, plugins }
 */
export function parseCodexToml(text, want = ['mcp_servers', 'plugins']) {
  const src = String(text || '');
  const root = {};
  let i = 0;
  let table = null; // 지금 표의 경로(배열), null = 맨 위
  const ws = () => { while (i < src.length && (src[i] === ' ' || src[i] === '\t')) i++; };
  const wsAll = () => {
    for (;;) {
      while (i < src.length && /\s/.test(src[i])) i++;
      if (src[i] === '#') { while (i < src.length && src[i] !== '\n') i++; continue; }
      break;
    }
  };
  const toEol = () => { while (i < src.length && src[i] !== '\n') i++; };
  const fail = () => { throw new Error('toml'); };
  const basic = () => {
    let s = '';
    i++;
    while (i < src.length && src[i] !== '"') {
      if (src[i] === '\n') fail();
      if (src[i] === '\\') {
        const c = src[++i];
        const map = { n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\', b: '\b', f: '\f' };
        if (map[c] !== undefined) { s += map[c]; i++; }
        else if (c === 'u' || c === 'U') { const n = c === 'u' ? 4 : 8; s += String.fromCodePoint(parseInt(src.slice(i + 1, i + 1 + n), 16)); i += n + 1; }
        else fail();
      } else s += src[i++];
    }
    if (src[i] !== '"') fail();
    i++;
    return s;
  };
  const literal = () => { const end = src.indexOf("'", i + 1); const nl = src.indexOf('\n', i + 1); if (end < 0 || (nl >= 0 && nl < end)) fail(); const s = src.slice(i + 1, end); i = end + 1; return s; };
  const multi = (q) => {
    i += 3;
    if (src[i] === '\n') i++; else if (src[i] === '\r' && src[i + 1] === '\n') i += 2;
    const end = src.indexOf(q, i);
    if (end < 0) fail();
    let s = src.slice(i, end);
    i = end + 3;
    if (q === '"""') s = s.replace(/\\\r?\n\s*/g, '').replace(/\\(["\\ntrbf])/g, (m, c) => ({ n: '\n', t: '\t', r: '\r', b: '\b', f: '\f' })[c] ?? c);
    return s;
  };
  const key = () => {
    const parts = [];
    for (;;) {
      ws();
      if (src[i] === '"') parts.push(basic());
      else if (src[i] === "'") parts.push(literal());
      else { const m = /^[A-Za-z0-9_-]+/.exec(src.slice(i, i + 200)); if (!m) fail(); parts.push(m[0]); i += m[0].length; }
      ws();
      if (src[i] === '.') { i++; continue; }
      return parts;
    }
  };
  const value = () => {
    ws();
    const c = src[i];
    if (src.startsWith('"""', i)) return multi('"""');
    if (src.startsWith("'''", i)) return multi("'''");
    if (c === '"') return basic();
    if (c === "'") return literal();
    if (c === '[') {
      i++;
      const arr = [];
      for (;;) { wsAll(); if (src[i] === ']') { i++; return arr; } arr.push(value()); wsAll(); if (src[i] === ',') { i++; continue; } if (src[i] === ']') { i++; return arr; } fail(); }
    }
    if (c === '{') {
      i++;
      const obj = {};
      ws();
      if (src[i] === '}') { i++; return obj; }
      for (;;) { const k = key(); if (src[i] !== '=') fail(); i++; put(obj, k, value()); ws(); if (src[i] === ',') { i++; continue; } if (src[i] === '}') { i++; return obj; } fail(); }
    }
    const m = /^[^\s,\]}#]+/.exec(src.slice(i, i + 200));
    if (!m) fail();
    i += m[0].length;
    const w = m[0];
    if (w === 'true') return true;
    if (w === 'false') return false;
    const n = Number(w.replace(/_/g, ''));
    return Number.isFinite(n) && /^[+-]?[\d_.eE+-]+$/.test(w) ? n : w;
  };
  function put(obj, path, v) {
    let o = obj;
    for (const p of path.slice(0, -1)) { if (!isObj(o[p])) o[p] = {}; o = o[p]; }
    o[path[path.length - 1]] = v;
  }
  const at = (path) => { let o = root; for (const p of path) { if (!isObj(o[p])) o[p] = {}; o = o[p]; } return o; };
  while (i < src.length) {
    wsAll();
    if (i >= src.length) break;
    const lineStart = i;
    try {
      if (src.startsWith('[[', i)) { table = ['[[']; toEol(); continue; } // 표 배열은 읽지 않아요
      if (src[i] === '[') { i++; const k = key(); if (src[i] !== ']') fail(); i++; table = want.includes(k[0]) ? k : ['?']; toEol(); continue; }
      const k = key();
      if (src[i] !== '=') fail();
      i++;
      const v = value();
      const full = [...(table || []), ...k];
      if (table && table[0] !== '?' && table[0] !== '[[' && want.includes(full[0])) put(at(full.slice(0, -1)), [full[full.length - 1]], v);
      else if (!table && want.includes(full[0])) put(root, full, v);
      toEol();
    } catch {
      i = lineStart;
      // 읽지 못한 줄은 건너뛰어요. 표 머리를 읽지 못하면 그 아래 줄이 앞 표에 붙지 않게 다음 표 머리까지 버려요(재검토 N3)
      if (src[lineStart] === '[') table = ['?'];
      toEol();
    }
  }
  return root;
}

// 스레드 설정(thread/start config)으로 받는 칸만(모르는 칸이 있으면 Codex 가 설정을 거절해요). codex 0.177 에서 -c 로 하나씩 확인했어요.
// http_headers_helper_env_vars 는 사용자 설정에서만 받고(세션 설정은 거절), 도구별로는 approval_mode 만 받아요(tools.*.enabled 는 거절).
const CODEX_KEYS = ['command', 'args', 'env', 'env_vars', 'cwd', 'url', 'bearer_token_env_var', 'http_headers', 'env_http_headers', 'http_headers_helper',
  'startup_timeout_sec', 'startup_timeout_ms', 'tool_timeout_sec', 'enabled_tools', 'disabled_tools', 'default_tools_approval_mode', 'tools', 'scopes', 'oauth_resource', 'supports_parallel_tool_calls'];
const MODES = new Set(['auto', 'prompt', 'writes', 'approve']);

function codexServer(name, def, { root = '', override = null } = {}) {
  if (!isObj(def) || def.enabled === false) return null;
  const vars = root ? { CODEX_PLUGIN_ROOT: root, CLAUDE_PLUGIN_ROOT: root, PLUGIN_ROOT: root } : {};
  const d = subst(Object.fromEntries(CODEX_KEYS.filter((k) => def[k] !== undefined && def[k] !== null).map((k) => [k, def[k]])), vars);
  if (typeof d.url === 'string' && d.url) { delete d.command; delete d.args; delete d.env; delete d.env_vars; delete d.cwd; }
  else if (typeof d.command !== 'string' || !d.command) return null;
  else {
    if (d.args !== undefined && !(Array.isArray(d.args) && d.args.every((a) => typeof a === 'string'))) return null;
    if (root && !d.cwd) d.cwd = root;
  }
  // 도구 승인: 정의·덮어쓰기에 이름이 적힌 도구의 approval_mode 만 받고, 그 밖은 늘 묻기. 바깥 쓰기 도구는 묻기로 바꿔요.
  // 정의와 덮어쓰기가 다르면 덮어쓰기를 따르되, 둘 중 하나라도 '묻기'면 물어요(안전한 쪽, 재검토 N3).
  const tools = {};
  for (const src of [def.tools, override?.tools]) {
    for (const [tool, cfg] of Object.entries(isObj(src) ? src : {})) {
      if (!isObj(cfg) || !NAME_OK.test(tool)) continue;
      if (MODES.has(cfg.approval_mode) && tools[tool]?.approval_mode !== 'prompt') tools[tool] = { approval_mode: cfg.approval_mode };
    }
  }
  for (const [tool, cfg] of Object.entries(tools)) {
    if (cfg.approval_mode !== 'prompt' && forcedApproval(`mcp__${safeName(name)}__${tool}`, {})) cfg.approval_mode = 'prompt';
  }
  delete d.tools;
  return { ...d, default_tools_approval_mode: 'prompt', ...(Object.keys(tools).length ? { tools } : {}) };
}

/** 플러그인 판 폴더: 판이 여럿이면 가장 최근에 바뀐 것(.codex-plugin/plugin.json 이 있는 것만) */
function latestVersion(dir) {
  let best = '';
  let at = -1;
  let names = [];
  try { names = readdirSync(dir); } catch { return ''; }
  for (const n of names) {
    const p = join(dir, n);
    let st = null;
    try { st = statSync(join(p, '.codex-plugin', 'plugin.json')); } catch { continue; }
    if (st.mtimeMs > at) { at = st.mtimeMs; best = p; }
  }
  return best;
}

/**
 * 내 Codex MCP 서버 정의 → { 이름: 서버 설정 }(Codex config 의 mcp_servers 모양, thread/start config 로 넘김).
 * @param {{ home?: string }} [o] home: 내 CODEX_HOME(봇 전용 홈이 아님)
 */
export function codexOwnerMcp({ home = process.env.CODEX_HOME ? String(process.env.CODEX_HOME) : join(homedir(), '.codex') } = {}) {
  let text = '';
  try { text = readFileSync(join(home, 'config.toml'), 'utf8'); } catch { return {}; }
  const cfg = parseCodexToml(text);
  const out = {};
  for (const [name, def] of Object.entries(isObj(cfg.mcp_servers) ? cfg.mcp_servers : {})) {
    if (!NAME_OK.test(name)) continue;
    const s = codexServer(name, def);
    if (s) out[name] = s;
  }
  for (const [id, p] of Object.entries(isObj(cfg.plugins) ? cfg.plugins : {})) {
    if (!isObj(p) || p.enabled !== true) continue;
    const [plugin, market] = id.split('@');
    if (!plugin || !market || /[/\\]|^\.\.?$/.test(plugin) || /[/\\]|^\.\.?$/.test(market)) continue;
    const root = latestVersion(join(home, 'plugins', 'cache', market, plugin));
    if (!root) continue;
    const manifest = readJson(join(root, '.codex-plugin', 'plugin.json'));
    // 앱 연결(apps)을 함께 주는 플러그인(github·figma 등)은 Codex 가 그 MCP 서버를 띄우지 않아요(codex 0.177 의 codex mcp list 로 확인). 평소와 같게 빼요.
    if (manifest?.apps) continue;
    const servers = pluginServers(root, manifest, '.mcp.json');
    for (const [name, def] of Object.entries(servers)) {
      if (!NAME_OK.test(name) || out[name]) continue; // 설정의 같은 이름 서버가 이겨요
      const s = codexServer(name, def, { root, override: isObj(p.mcp_servers?.[name]) ? p.mcp_servers[name] : null });
      if (s) out[name] = s;
    }
  }
  return out;
}

// ---------- '묻기'로 정한 도구(2026-12-21 소유자 결정 H2 '플러그인 설정은 존중')
// 플러그인이나 내 설정이 도구별로 approval_mode = "prompt" 로 정한 MCP 도구는 승인 방식과 상관없이 주인에게 물어요.
// 서버 전체 기본값(default_tools_approval_mode)은 보지 않아요: 따로 정하지 않은 도구는 승인 방식에 맡겨요.
//   Claude 플러그인: 켠 플러그인 폴더의 .codex-plugin/plugin.json mcpServers(없으면 .codex-mcp.json)와 .mcp.json 의 tools.<도구>.approval_mode
//     (두 쪽 중 하나라도 '묻기'면 물어요). 묻기 근거 파일(plugin.json·.codex-mcp.json·.mcp.json)이 있는데 읽지 못하면 그 플러그인 서버의 모든 도구를 물어요(재검토 N3).
//   Codex: config.toml 의 [mcp_servers.<서버>.tools.<도구>] 와 켠 플러그인 정의·[plugins."…".mcp_servers.<서버>.tools.<도구>] 덮어쓰기
//     (둘 중 하나라도 '묻기'면 물어요, codexServer). 읽지 못한 표 머리 아래 줄은 버려요(parseCodexToml).
const promptOf = (def) => Object.entries(isObj(def?.tools) ? def.tools : {}).filter(([tool, cfg]) => NAME_OK.test(tool) && isObj(cfg) && cfg.approval_mode === 'prompt').map(([tool]) => tool);

/** → [{ server, tool, keys }] keys: 그 서버가 도구 이름 앞에 붙는 이름들(Claude 플러그인은 plugin_<플러그인>_<서버> 도) */
export function ownerPromptTools({ claude = {}, codex = {} } = {}) {
  const out = [];
  const add = (server, tool, keys) => out.push({ server, tool, keys: [...new Set([server, ...keys].map(safeName))] });
  const home = claude.home || homedir();
  const settings = readJson(join(home, '.claude', 'settings.json'));
  const installed = readJson(join(home, '.claude', 'plugins', 'installed_plugins.json'));
  for (const id of Object.entries(isObj(settings?.enabledPlugins) ? settings.enabledPlugins : {}).filter(([, on]) => on === true).map(([k]) => k)) {
    const [plugin] = id.split('@');
    const rows = Array.isArray(installed?.plugins?.[id]) ? installed.plugins[id] : [];
    const row = rows.find((r) => r?.scope === 'user') || rows[0];
    const root = typeof row?.installPath === 'string' && isAbsolute(row.installPath) && isDir(row.installPath) ? row.installPath : '';
    if (!root || !plugin) continue;
    const broken = [];
    const sides = [['.codex-plugin', '.codex-mcp.json'], ['.claude-plugin', '.mcp.json']].map(([dir, fallback]) => {
      const manifest = join(root, dir, 'plugin.json');
      if (unreadable(manifest)) broken.push(manifest);
      return pluginServers(root, readJson(manifest), fallback, broken);
    });
    const names = new Set();
    for (const servers of sides) {
      for (const [name, def] of Object.entries(servers)) {
        if (!NAME_OK.test(name)) continue;
        names.add(name);
        for (const tool of promptOf(def)) add(name, tool, [`plugin_${safeName(plugin)}_${safeName(name)}`]);
      }
    }
    // 묻기 근거를 읽지 못했으면 어느 도구를 묻기로 정했는지 알 수 없어요: 그 플러그인 서버의 모든 도구를 물어요(안전한 쪽).
    // 서버 이름도 알 수 없으면 그 플러그인이 주는 모든 서버(plugin_<플러그인>_*)를 물어요.
    if (broken.length) {
      for (const name of names) add(name, '*', [`plugin_${safeName(plugin)}_${safeName(name)}`]);
      out.push({ server: '*', tool: '*', keys: [], prefix: `plugin_${safeName(plugin)}_` });
    }
  }
  for (const [name, def] of Object.entries(codexOwnerMcp(codex))) for (const tool of promptOf(def)) add(name, tool, []);
  const seen = new Set();
  return out.filter((x) => { const k = `${x.keys.join(',')}\0${x.tool}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

/** '묻기'로 정한 도구 목록 → (도구 이름 'mcp__<서버>__<도구>' 또는 맨 이름) => 맞으면 그 항목, 아니면 null.
 * tool '*' 는 그 서버의 모든 도구(묻기 근거를 읽지 못함), prefix 는 그 앞말로 시작하는 모든 서버예요. 둘 다 서버 이름이 있는 도구에만 맞춰요. */
export function promptToolMatcher(list) {
  const rows = Array.isArray(list) ? list.filter((x) => x && typeof x.tool === 'string') : [];
  if (!rows.length) return () => null;
  return (name) => {
    const n = String(name || '');
    // 서버 이름에도 '__'가 들 수 있어 나눌 수 있는 자리마다 봐요
    const full = n.startsWith('mcp__') ? n.slice(5) : '';
    const cuts = [...full.matchAll(/(?=__[^])/g)].filter((m) => m.index > 0).map((m) => [full.slice(0, m.index), full.slice(m.index + 2)]);
    if (!cuts.length) return rows.find((x) => !x.prefix && x.tool !== '*' && x.tool === n) || null;
    return rows.find((x) => {
      if (x.prefix) return full.startsWith(x.prefix);
      if (x.tool === '*') return Array.isArray(x.keys) && cuts.some(([server]) => x.keys.includes(server));
      return cuts.some(([server, tool]) => x.tool === tool && x.keys.includes(server));
    }) || null;
  };
}

/** 실행부(execute.mjs ownerMcp)에 넘길 함수: 플랫폼마다 내 MCP 서버 정의 */
export function ownerMcpFor(platform, o = {}) {
  if (platform === 'claude') return claudeOwnerMcp(o.claude);
  if (platform === 'codex') return codexOwnerMcp(o.codex);
  return null;
}

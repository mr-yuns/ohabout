// Dev-only hooks for the flow simulator (app/scripts/sim). Each persona's app window runs its real AI platform, cut off from the
// person's own settings and MCP connectors, and sees only a fake intranet MCP. Nothing here is user-visible.
//   ROOM_TEST_AI_ISOLATE=<mcp.json>  every platform loads no user/project settings, instructions, memory, plugins or MCP; only this file's servers
//   ROOM_TEST_READ_DOCS=<folder>     channel links are read from <folder>/<host>/<path> instead of the network
//   ROOM_TEST_FLOW_FAST=1            the flow's human waits (5 min, 30 min, 2 min, ...) use the short FLOW_FAST values
// Read with the devEnv rule of main.mjs: a packaged app ignores all of them.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, relative, isAbsolute, resolve, sep } from 'node:path';

const OFF = Object.freeze({ isolate: null, readDocs: '', flowFast: false, quiet: false });

/** The sim hooks of this run. packaged: app.isPackaged (then every hook is off and nothing is read). A broken isolate file throws. */
export function readSimHooks({ packaged, env = {}, readFile: read = (p) => readFileSync(p, 'utf8') } = {}) {
  if (packaged !== false) return { ...OFF };
  const get = (name) => String(env?.[name] || '');
  const file = get('ROOM_TEST_AI_ISOLATE');
  const readDocs = get('ROOM_TEST_READ_DOCS');
  const flowFast = get('ROOM_TEST_FLOW_FAST') === '1';
  let isolate = null;
  if (file) {
    let text;
    try { text = read(file); } catch (e) { throw new Error(`ROOM_TEST_AI_ISOLATE: cannot read ${file}: ${e?.message || e}`); }
    isolate = { file, mcpServers: parseServers(text, file) };
  }
  return { isolate, readDocs, flowFast, quiet: !!(file || readDocs || get('ROOM_TEST_FLOW_FAST')) };
}

// { "mcpServers": { name: { command, args?, env? } | { type: "http", url, headers? } } } (the .mcp.json shape) → normalized servers
function parseServers(text, file) {
  let o;
  try { o = JSON.parse(text); } catch { throw new Error(`ROOM_TEST_AI_ISOLATE: ${file} is not JSON`); }
  const servers = o?.mcpServers;
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) throw new Error(`ROOM_TEST_AI_ISOLATE: ${file} has no mcpServers object`);
  const strings = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, String(x)])) : {});
  const out = {};
  for (const [name, s] of Object.entries(servers)) {
    if (!/^[A-Za-z0-9_-]+$/.test(name)) throw new Error(`ROOM_TEST_AI_ISOLATE: bad server name ${JSON.stringify(name)}`);
    if (typeof s?.url === 'string' && s.url) out[name] = { type: s.type === 'sse' ? 'sse' : 'http', url: s.url, headers: strings(s.headers) };
    else if (typeof s?.command === 'string' && s.command) out[name] = { type: 'stdio', command: s.command, args: Array.isArray(s.args) ? s.args.map(String) : [], env: strings(s.env) };
    else throw new Error(`ROOM_TEST_AI_ISOLATE: ${name} needs command or url`);
  }
  return out;
}

// The isolation the runners use (main.mjs sets it once at start; null = hook off).
let current = null;
export function setTestIsolation(isolate) { current = isolate || null; }
export function testIsolation() { return current; }

const pairs = (o) => Object.entries(o || {}).map(([name, value]) => ({ name, value }));
const claudeServer = (s) => (s.type === 'stdio' ? { type: 'stdio', command: s.command, args: s.args, env: s.env } : { type: s.type, url: s.url, headers: s.headers });
const codexServer = (s) => (s.type === 'stdio' ? { command: s.command, args: s.args, env: s.env } : { url: s.url, http_headers: s.headers });
const acpServer = (name, s) => (s.type === 'stdio' ? { name, command: s.command, args: s.args, env: pairs(s.env) } : { type: s.type, name, url: s.url, headers: pairs(s.headers) });

/**
 * Options of one run with the isolate hook (pure). isolate null → base itself (unchanged).
 * - claude (claudeOptions result): no setting sources (no CLAUDE.md, memory, hooks, plugins, user MCP), strict MCP config, no claude.ai
 *   connectors; MCP servers = the file's servers. Tool-less runs (summary, ask: tools []) keep their own servers (none, or the app's ohabout).
 * - codex (thread options): isolate.off = isolationConfig(installed extras) from codex.mjs turns the person's MCP servers, plugins, apps,
 *   hooks, memories, web search and project AGENTS.md off; then only the file's servers are added. The global ~/.codex/AGENTS.md still loads.
 * - ACP platforms (session params { mcpServers }): the file's servers are added after the run's own (the app's ohabout for ask).
 */
export function isolatedAiOptions(platform, base, isolate) {
  if (!isolate) return base;
  const servers = Object.entries(isolate.mcpServers || {});
  if (platform === 'claude') {
    const toolless = Array.isArray(base.tools) && base.tools.length === 0;
    return {
      ...base,
      settingSources: [],
      strictMcpConfig: true,
      mcpServers: toolless ? { ...(base.mcpServers || {}) } : Object.fromEntries(servers.map(([n, s]) => [n, claudeServer(s)])),
      plugins: [],
      skills: [],
      settings: { ...(base.settings || {}), autoMemoryEnabled: false },
      ...(base.env ? { env: { ...base.env, ENABLE_CLAUDEAI_MCP_SERVERS: 'false' } } : {}),
    };
  }
  if (platform === 'codex') {
    if (!isolate.off) throw new Error('codex isolation needs the config that turns the installed extras off');
    const config = base.config || {};
    return {
      ...base,
      config: {
        ...config,
        ...isolate.off,
        features: { ...(config.features || {}), ...(isolate.off.features || {}) },
        mcp_servers: { ...(config.mcp_servers || {}), ...(isolate.off.mcp_servers || {}), ...Object.fromEntries(servers.map(([n, s]) => [n, codexServer(s)])) },
      },
    };
  }
  return { ...base, mcpServers: [...(base.mcpServers || []), ...servers.map(([n, s]) => acpServer(n, s))] };
}

// ACP platforms' own MCP config files (home-relative), measured in the sim spike (spike-report.md section 1). Every file must be absent,
// empty, or declare no servers. Sources: cursor — Cursor CLI docs (~/.cursor/mcp.json, also imported by grok); grok — its bundled docs:
// [mcp_servers.<name>] tables in ~/.grok/config.toml, plus ~/.cursor/mcp.json; kiro — kiro-cli: ~/.kiro/settings/mcp.json (legacy
// ~/.aws/amazonq/mcp.json); antigravity — ~/.gemini/config/mcp_config.json, ~/.gemini/antigravity(-cli)/mcp_config.json and mcpServers
// in ~/.gemini/settings.json.
export const ACP_MCP_PATHS = {
  cursor: ['.cursor/mcp.json'],
  grok: ['.grok/config.toml', '.grok/mcp.json', '.cursor/mcp.json'],
  kiro: ['.kiro/settings/mcp.json', '.aws/amazonq/mcp.json'],
  antigravity: ['.gemini/config/mcp_config.json', '.gemini/antigravity/mcp_config.json', '.gemini/antigravity-cli/mcp_config.json', '.gemini/settings.json'],
};

/** The agent's own MCP config files that would load in the real home (never their contents). Agents without known paths cannot be checked. */
export function acpMcpProblems(agent, { home = homedir(), read = (p) => readFileSync(p, 'utf8'), exists = existsSync } = {}) {
  const paths = ACP_MCP_PATHS[agent];
  if (!paths) return [`no known MCP config paths for ${agent}`];
  const bad = [];
  for (const rel of paths) {
    const p = join(home, rel);
    if (!exists(p)) continue;
    let txt;
    try { txt = read(p); } catch { bad.push(`${rel} (unreadable)`); continue; }
    if (!txt.trim()) continue;
    if (rel.endsWith('.toml')) { if (/^\s*\[\s*mcp(_servers)?\s*[.\]]/m.test(txt)) bad.push(`${rel} (has MCP tables)`); continue; }
    try {
      const o = JSON.parse(txt);
      const n = [o?.mcpServers, o?.servers, o?.mcp_servers].filter((x) => x && typeof x === 'object').reduce((a, x) => a + Object.keys(x).length, 0);
      if (n > 0) bad.push(`${rel} (${n} MCP server${n > 1 ? 's' : ''})`);
    } catch { bad.push(`${rel} (not parseable)`); }
  }
  return bad;
}

/** readDocument for ROOM_TEST_READ_DOCS: https://<host>/<path> → <dir>/<host>/<path>, never outside dir. → { url, text } or null */
export function testDocumentReader(dir) {
  const root = resolve(dir);
  return async (raw) => {
    let url;
    try { url = new URL(String(raw)); } catch { return null; }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    let path;
    try { path = decodeURIComponent(url.pathname); } catch { return null; }
    const target = resolve(root, url.hostname, `.${sep}${path}`);
    const inside = (p, r) => { const rel = relative(r, p); return !!rel && !rel.startsWith('..') && !isAbsolute(rel); };
    if (!url.hostname || !inside(target, join(root, url.hostname)) || !inside(target, root)) return null;
    try {
      if (!(await stat(target)).isFile() || !inside(realpathSync(target), realpathSync(root))) return null;
      const text = (await readFile(target, 'utf8')).trim();
      return text ? { url: String(raw), text } : null;
    } catch {
      return null;
    }
  };
}

// ROOM_TEST_FLOW_FAST: short human waits (Orchestrator options). Long enough for a simulated person (a UI step takes 5–15 s) to act.
// Not scaled: the AI usage-limit retry (not a human wait). Defaults in stageRoles.mjs / flowRunner.mjs.
export const FLOW_FAST = Object.freeze({
  flowWaitMs: 30e3, // ADVANCE_WAIT_MS 5 min
  flowOpenMs: 120e3, // ADVANCE_OPEN_MS 30 min
  flowTurnMs: 30e3, // ADVANCE_TURN_MS 2 min
  flowGraceMs: 10e3, // ADVANCE_GRACE_MS 30 s
  flowRemindMs: 120e3, // REMIND_MS 15 min
  flowPlanTurnMs: 30e3, // PLAN_TURN_MS 3 min
  flowPlanBusyMs: 180e3, // PLAN_BUSY_MS 10 min (the person ahead's AI may still be working)
  flowFirstMs: 15e3, // ADVANCE_FIRST_MS 2 min
});
// The same waits for the room server (createRoomServer({ flowWaits })), which the sim harness starts in code.
export const FLOW_FAST_SERVER = Object.freeze({ waitMs: FLOW_FAST.flowWaitMs, openMs: FLOW_FAST.flowOpenMs, graceMs: FLOW_FAST.flowGraceMs, firstMs: FLOW_FAST.flowFirstMs });

// Dev-only hooks for the flow simulator (app/scripts/sim). Each persona's app window runs its real AI platform, cut off from the
// person's own settings and MCP connectors, and sees only a fake intranet MCP. Nothing here is user-visible.
//   ROOM_TEST_AI_ISOLATE=<mcp.json>  every platform loads no user/project settings, instructions, memory, plugins or MCP; only this file's servers
//   ROOM_TEST_READ_DOCS=<folder>     channel links are read from <folder>/<host>/<path> instead of the network
//   ROOM_TEST_FLOW_FAST=1            the flow's human waits (5 min, 30 min, 2 min, ...) use the short FLOW_FAST values
//   ROOM_TEST_SYSTEM_LANG=<code>     the simulated person's Mac language (a registered language pack code): the account's 'auto' resolves from it
//   ROOM_TEST_PROMPT_TAP=<file>     every AI run (native or ACP) appends {roomId, purpose, prompt} as one JSONL line to <file> (created 0600) before it runs; local file only
// Read with the devEnv rule of main.mjs: a packaged app ignores all of them.
import { appendFileSync, chmodSync, existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isLocale } from '../core/i18n/locale.mjs';
import { join, relative, isAbsolute, resolve, sep } from 'node:path';

const OFF = Object.freeze({ isolate: null, readDocs: '', flowFast: false, quiet: false, systemLang: '', promptTap: '' });

/** The sim hooks of this run. packaged: app.isPackaged (then every hook is off and nothing is read). A broken isolate file throws. */
export function readSimHooks({ packaged, env = {}, readFile: read = (p) => readFileSync(p, 'utf8') } = {}) {
  if (packaged !== false) return { ...OFF };
  const get = (name) => String(env?.[name] || '');
  const file = get('ROOM_TEST_AI_ISOLATE');
  const readDocs = get('ROOM_TEST_READ_DOCS');
  const flowFast = get('ROOM_TEST_FLOW_FAST') === '1';
  const lang = get('ROOM_TEST_SYSTEM_LANG');
  const systemLang = isLocale(lang) ? lang : '';
  const promptTap = get('ROOM_TEST_PROMPT_TAP');
  let isolate = null;
  if (file) {
    let text;
    try { text = read(file); } catch (e) { throw new Error(`ROOM_TEST_AI_ISOLATE: cannot read ${file}: ${e?.message || e}`); }
    isolate = { file, mcpServers: parseServers(text, file) };
  }
  return { isolate, readDocs, flowFast, systemLang, promptTap, quiet: !!(file || readDocs || promptTap || get('ROOM_TEST_FLOW_FAST')) };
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

/**
 * ROOM_TEST_PROMPT_TAP: wraps every runner of the Orchestrator (claude, codex, acp, the side and shell ones) so each run that carries a prompt first
 * appends one JSONL line { roomId, purpose, prompt, runner } to `file` (created 0600, local only, no network). roomId comes from o.roomId or a
 * "room:<id>" scope (null when the run has none); purpose is the flow purpose the app passes (brief, plan, work, chat, redo, question, summary; '' for a run outside a room). A tap that cannot write never
 * stops the run. Runners that take no prompt (acpClose, acpList, ...) pass through unchanged. Dev builds only: the caller passes a file only
 * when readSimHooks gave one.
 */
export function tapRunners(runners, file, { append = appendFileSync, chmod = chmodSync } = {}) {
  if (!file) return runners;
  const out = {};
  for (const [id, fn] of Object.entries(runners || {})) {
    if (typeof fn !== 'function') { out[id] = fn; continue; }
    out[id] = (...args) => {
      const o = args[0];
      if (o && typeof o === 'object' && typeof o.prompt === 'string') {
        try {
          const m = /^room:(\d+)$/.exec(String(o.scope || ''));
          const roomId = Number.isSafeInteger(o.roomId) ? o.roomId : m ? Number(m[1]) : null;
          append(file, `${JSON.stringify({ roomId, purpose: String(o.purpose || ''), prompt: o.prompt, runner: id })}\n`, { mode: 0o600 });
          chmod(file, 0o600);
        } catch { /* the tap is an observation only */ }
      }
      return fn(...args);
    };
  }
  return out;
}

// The one main.log line (context "sim") the app writes when ROOM_TEST_AI_ISOLATE is active: no paths or values. The spike harness and
// the sim runner refuse plan/work stages unless the window's main.log has it (simIsolationLogged).
export const SIM_ISOLATION_LOG = 'SIM_ISOLATION on platforms=claude,codex,acp';
export const simIsolationLogged = (logText) => String(logText || '').split('\n').some((line) => line.trimEnd().endsWith(`[sim] ${SIM_ISOLATION_LOG}`));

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
 *   connectors; MCP servers = the file's servers. Tool-less runs (summary, ask: tools [] or only the web pair) keep their own servers (none, or the app's ohabout).
 * - codex (thread options): isolate.off = isolationConfig(installed extras) from codex.mjs turns the person's MCP servers, plugins, apps,
 *   hooks, memories, web search and project AGENTS.md off (codex.mjs also adds notify: [] and never reads the person's approval, sandbox
 *   or reviewer under the hook: CODEX_SIM_ACCESS); then only the file's servers are added. The global ~/.codex/AGENTS.md still loads.
 * - ACP platforms (session params { mcpServers }): the file's servers are added after the run's own (the app's ohabout for ask).
 */
export function isolatedAiOptions(platform, base, isolate) {
  if (!isolate) return base;
  const servers = Object.entries(isolate.mcpServers || {});
  if (platform === 'claude') {
    const toolless = Array.isArray(base.tools) && base.tools.every((n) => n === 'WebSearch' || n === 'WebFetch'); // none, or the web pair of a web run (claude.mjs WEB_TOOLS)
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
    if (!isolate.off) throw new Error('codex sim run needs the config that turns the installed extras off');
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

// Personal instruction, rule, steering and memory files each ACP platform loads from the home folder (files or folders of files).
// Sources: grok — its bundled docs (~/.grok/docs user-guide 01, 05, 12): ~/.grok/AGENTS.md, $GROK_HOME/rules/, ~/.claude/rules/ and
// ~/.cursor/rules/ (compat), CLAUDE.md files (compat, so ~/.claude/CLAUDE.md), ~/.grok/memory-v2/; cursor — ~/.cursor/rules/;
// kiro — kiro-cli strings: ~/.kiro/steering/; antigravity — Gemini's ~/.gemini/GEMINI.md. Not proven complete: a platform may read more.
export const ACP_INSTRUCTION_PATHS = {
  cursor: ['.cursor/rules'],
  grok: ['.grok/AGENTS.md', '.grok/rules', '.grok/memory-v2', '.claude/CLAUDE.md', '.claude/rules', '.cursor/rules'],
  kiro: ['.kiro/steering'],
  antigravity: ['.gemini/GEMINI.md'],
};

/**
 * Why the agent could load the person's own setup (never file contents; labels only: ~/<rel> or <cwd>/<rel>). [] = clean.
 * - MCP config files (ACP_MCP_PATHS) in the home folder and, when cwd is given, the same relative paths under cwd plus <cwd>/.mcp.json
 *   (~/.mcp.json when cwd is the home folder).
 * - Non-empty personal instruction files or folders (ACP_INSTRUCTION_PATHS) in the home folder.
 * Agents without known paths cannot be checked and always fail.
 */
export function acpMcpProblems(agent, { home = homedir(), cwd = '', read = (p) => readFileSync(p, 'utf8'), exists = existsSync, list = (p) => readdirSync(p, { withFileTypes: true }), size = (p) => statSync(p).size } = {}) {
  const paths = ACP_MCP_PATHS[agent];
  if (!paths) return [`no known MCP config paths for ${agent}`];
  const bad = [];
  // A work folder that is the home folder is checked once, as ~, with <cwd>/.mcp.json (= ~/.mcp.json) included.
  const cwdIsHome = !!cwd && resolve(cwd) === resolve(home);
  const roots = [['~', home], ...(cwd && !cwdIsHome ? [['<cwd>', cwd]] : [])];
  for (const [label, root] of roots) {
    for (const rel of label === '<cwd>' || cwdIsHome ? [...paths, '.mcp.json'] : paths) {
      const p = join(root, rel);
      const name = `${label}/${rel}`;
      if (!exists(p)) continue;
      let txt;
      try { txt = read(p); } catch { bad.push(`${name} (unreadable)`); continue; }
      if (!txt.trim()) continue;
      if (rel.endsWith('.toml')) { if (/^[^\S\n\r\u2028\u2029]*\[\s*mcp(_servers)?\s*[.\]]/m.test(txt)) bad.push(`${name} (has MCP tables)`); continue; }
      try {
        const o = JSON.parse(txt);
        const n = [o?.mcpServers, o?.servers, o?.mcp_servers].filter((x) => x && typeof x === 'object').reduce((a, x) => a + Object.keys(x).length, 0);
        if (n > 0) bad.push(`${name} (${n} MCP server${n > 1 ? 's' : ''})`);
      } catch { bad.push(`${name} (not parseable)`); }
    }
  }
  // A folder counts when any file in it (two levels deep) is non-empty, or when a subfolder remains past that limit (fails closed);
  // a file when it has non-blank text.
  const filled = (p, depth = 0) => {
    let entries;
    try { entries = list(p); } catch {
      try { return !!read(p).trim(); } catch { return true; }
    }
    return entries.some((e) => (e.isDirectory() ? depth >= 2 || filled(join(p, e.name), depth + 1) : (() => { try { return size(join(p, e.name)) > 0; } catch { return true; } })()));
  };
  for (const rel of ACP_INSTRUCTION_PATHS[agent] || []) {
    const p = join(home, rel);
    if (exists(p) && filled(p)) bad.push(`~/${rel} (personal instructions)`);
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

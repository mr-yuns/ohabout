// 흐름 검증 도구(app/scripts/sim)를 만들기 전에 사실을 확인하는 짧은 시험입니다. 다시 돌려도 됩니다.
//   node app/scripts/sim/spike.mjs platforms            이 Mac 의 채팅 플랫폼: 설치·로그인(실제 AI 를 부르지 않음)
//   node app/scripts/sim/spike.mjs config               흐름 실행마다 앱이 넘기는 설정(순수 함수로 만든 옵션, 실제 AI 를 부르지 않음)
//   node app/scripts/sim/spike.mjs claude-mcp [--i-know-this-starts-my-mcp]   그 옵션으로 Claude Code 세션을 입력 없이 열어 실린 MCP·플러그인 이름만 읽음(토큰·도구 호출 없음)
//   node app/scripts/sim/spike.mjs acp-shapes <플랫폼> [--direct] [--open] [--only fetch|search] [--write-fixtures]   ACP 에이전트에 웹 페이지 읽기·웹 찾기를 한 번씩 시켜 날것의 알림과 ohabout 조각을 남김
//   node app/scripts/sim/spike.mjs harness <플랫폼>      임시 서버 + 실제 앱 창 하나(가짜 AI 끔)에서 흐름 채널의 기준 문서를 실제 AI 로 한 번 돌림
//   node app/scripts/sim/spike.mjs reads-check          기록한 ACP 조각을 읽은 문서 고르기(referenceDocuments.mjs)에 넣어 셈
// Safety summary (English): this script never starts your real MCP connectors silently, never approves a permission dialog, never copies credentials,
// and writes only to temp dirs and SIM_OUT (default ~/.ohabout-dev/audit/sim/spike). Runs that could load your own MCP setup are refused unless you opt in:
//   claude-mcp          the "question-own" case (loads user/project/local settings, MCP servers, plugins, hooks) needs --i-know-this-starts-my-mcp
//   acp-shapes --direct|--open   runs the agent in your real HOME (its own MCP config can load): refused unless the ACP MCP config files below are absent/empty
//   harness             brief-only unless ROOM_TEST_AI_ISOLATE is set (Task 2 hook): stops at the brief and never confirms it or starts plan/work; ACP platforms also need the preflight
//   acp-shapes          writes to SIM_OUT (default ~/.ohabout-dev/audit/sim/acp-shapes); --write-fixtures is required to overwrite app/test/fixtures/acp-reads
// 안전: 실제 MCP 를 부르지 않고 어떤 권한 요청도 승인하지 않아요. acp-shapes 는 앱의 안전 실행(sandbox-exec·임시 홈, 읽기만 허용)으로,
// harness 는 링크 없는 채널이라 기준 문서가 격리된 조사(question)로 돌아요(내 설정·MCP 를 싣는 question-own 을 타지 않음). 시작 전에 확인하고 아니면 멈춰요.
// 결과: 표준 출력(JSON 한 줄씩) + SIM_OUT(기본 ~/.ohabout-dev/audit/sim/spike) 폴더. 개인 정보(메일·홈 경로·세션 번호)는 가려 적어요.
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CONTINUATION_LOG } from '../../electron/ai/acp.mjs';

const run = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const appDir = dirname(dirname(here));
const SIM_ROOT = join(homedir(), '.ohabout-dev', 'audit', 'sim');
const OUT = process.env.SIM_OUT || join(SIM_ROOT, 'spike');
const HOME = homedir();
const say = (o) => console.log(JSON.stringify(o));

// ACP platforms' own MCP config files (home-relative). Preflight: every file must be absent, empty, or declare no servers.
// Sources: cursor — Cursor CLI docs, ~/.cursor/mcp.json (also imported by grok); grok — grok's bundled docs (~/.grok/docs): [mcp_servers.<name>] tables in
// ~/.grok/config.toml, plus it imports ~/.cursor/mcp.json and ./.mcp.json (project, not checked: the harness/spike cwd is an empty temp dir);
// kiro — kiro-cli strings: settings/mcp.json under ~/.kiro (legacy ~/.aws/amazonq/mcp.json); antigravity — ~/.gemini/config/mcp_config.json (found on disk),
// ~/.gemini/antigravity/ and antigravity-cli/ mcp_config.json variants, and mcpServers in ~/.gemini/settings.json.
export const ACP_MCP_PATHS = {
  cursor: ['.cursor/mcp.json'],
  grok: ['.grok/config.toml', '.grok/mcp.json', '.cursor/mcp.json'],
  kiro: ['.kiro/settings/mcp.json', '.aws/amazonq/mcp.json'],
  antigravity: ['.gemini/config/mcp_config.json', '.gemini/antigravity/mcp_config.json', '.gemini/antigravity-cli/mcp_config.json', '.gemini/settings.json'],
};
const ACP_PLATFORMS = Object.keys(ACP_MCP_PATHS);
// Returns the home-relative files that hold MCP servers (or cannot be read/parsed, which counts as non-empty). Never prints file contents.
export function mcpConfigProblems(agent, home = HOME) {
  const bad = [];
  for (const rel of ACP_MCP_PATHS[agent] || []) {
    const p = join(home, rel);
    if (!existsSync(p)) continue;
    let txt;
    try { txt = readFileSync(p, 'utf8'); } catch { bad.push(`${rel} (unreadable)`); continue; }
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
// Throws unless the agent's own MCP config files are all absent/empty; says which preflight passed.
function acpPreflight(agent, why) {
  const bad = mcpConfigProblems(agent);
  if (bad.length) throw new Error(`Refusing to run ${agent} (${why}): its own MCP config would load in your real home: ${bad.join(', ')}. Empty or move those files first.`);
  say({ preflight: 'acp-mcp-config', agent, why, files: ACP_MCP_PATHS[agent].map((f) => `~/${f}`), result: 'absent-or-empty' });
}

// 개인 정보 가리기: 메일, 홈 경로, 임시 폴더, 사용자 이름
const USER = process.env.USER || '';
const escapeRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function scrub(value, extra = []) {
  let s = typeof value === 'string' ? value : JSON.stringify(value);
  for (const [from, to] of extra) s = s.split(from).join(to);
  s = s.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<email>');
  s = s.split(HOME).join('~');
  s = s.replace(/\/private\/var\/folders\/[^"\s/]+\/[^"\s/]+\/T\/[^"\s/]*/g, '<tmp>').replace(/\/var\/folders\/[^"\s/]+\/[^"\s/]+\/T\/[^"\s/]*/g, '<tmp>');
  if (USER) s = s.replace(new RegExp(`\\b${escapeRe(USER)}\\b`, 'g'), '<user>');
  // Ids: UUIDs become small numbers by first appearance (same id → same number, so tool-call pairing survives); long hex strings are dropped.
  s = s.replace(/("x\.ai\/requestingSessionId"\s*:\s*")[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"/gi, '$1<session-id>"');
  const ids = new Map();
  s = s.replace(/(call-)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, (m, call) => { const k = m.slice(call ? 5 : 0).toLowerCase(); if (!ids.has(k)) ids.set(k, ids.size + 1); return call ? `call-${ids.get(k)}` : `<id-${ids.get(k)}>`; });
  s = s.replace(/\b[0-9a-f]{32,}\b/gi, '<hex>');
  return typeof value === 'string' ? s : JSON.parse(s);
}

/** The brief stream's tool parts: name (the agent's toolName only, never the ACP title), kind, group and status (no inputs, outputs or targets), scrubbed. */
export function briefTools(parts) {
  return (Array.isArray(parts) ? parts : []).filter((p) => p?.kind === 'tool')
    .map((p) => ({ name: scrub(String(p.toolName || '')), kind: String(p.toolKind || ''), group: String(p.group || ''), status: String(p.status || '') }));
}

/** How many times the ACP one-time continuation fired, from the app log (acp.mjs writes one CONTINUATION_LOG line each time; nothing on screen). */
export function continuationCount(logText) {
  return String(logText || '').split('\n').filter((l) => l.includes(CONTINUATION_LOG)).length;
}

/** The harness result's brief with the answer text (scrubbed, capped at 4000). When the wait timed out, brief is null: keep the answer anyway. */
export function briefWithAnswer(brief, texts) {
  return { ...(brief || { status: 'timeout' }), answer: scrub((Array.isArray(texts) ? texts : []).join('\n\n')).slice(0, 4000) };
}

// ── platforms: 설치·로그인
async function cliStatus(id, bin) {
  // 각 CLI 자체의 상태 명령(앱은 ACP 로그인을 세션을 열 때만 알아요: main.mjs platformProbe·acpLoginNeeded)
  const tryRun = async (args, ok) => { try { const { stdout, stderr } = await run(bin, args, { timeout: 15000, env: { ...process.env } }); return ok(String(stdout) + String(stderr)); } catch (e) { return ok(String(e.stdout || '') + String(e.stderr || '')) ; } };
  if (id === 'claude') return tryRun(['auth', 'status', '--json'], (o) => { try { return JSON.parse(o).loggedIn === true ? 'logged-in' : 'needed'; } catch { return 'unknown'; } });
  if (id === 'codex') return tryRun(['login', 'status'], (o) => (/Logged in/i.test(o) ? 'logged-in' : 'needed'));
  if (id === 'cursor') return tryRun(['status'], (o) => (/Logged in/i.test(o) ? 'logged-in' : /not logged|login/i.test(o) ? 'needed' : 'unknown'));
  if (id === 'kiro') return tryRun(['whoami'], (o) => (/Logged in/i.test(o) ? 'logged-in' : 'needed'));
  if (id === 'grok') return existsSync(join(HOME, '.grok', 'auth.json')) ? 'auth-file-present' : 'needed';
  if (id === 'antigravity') { try { await run('/usr/bin/security', ['find-generic-password', '-s', 'gemini', '-a', 'antigravity'], { timeout: 5000 }); return 'keychain-item-present'; } catch { return 'needed'; } }
  return 'unknown';
}
async function platforms() {
  const { AGENT_PLATFORMS, CHAT_PLATFORM_IDS } = await import('../../electron/agentPlatforms.mjs');
  const { locate } = await import('../../electron/ai/locate.mjs');
  const rows = [];
  for (const id of CHAT_PLATFORM_IDS) {
    const p = AGENT_PLATFORMS.find((x) => x.id === id);
    let bin = null;
    for (const n of [p.cmd, ...(p.aliases || [])]) { bin = await locate(n); if (bin) break; }
    let version = '';
    if (bin) { try { version = String((await run(bin, ['--version'], { timeout: 10000 })).stdout).trim().split('\n')[0]; } catch { version = '?'; } }
    rows.push({ id, connect: p.connect, installed: !!bin, version: scrub(version), login: bin ? await cliStatus(id, bin) : 'missing' });
  }
  return rows;
}

// ── config: 흐름 실행마다 넘기는 옵션(순수 함수)
async function config() {
  const { claudeOptions } = await import('../../electron/ai/claude.mjs');
  const { codexThreadOptions } = await import('../../electron/ai/codex.mjs');
  const pick = (o) => ({ settingSources: o.settingSources, strictMcpConfig: o.strictMcpConfig ?? false, mcpServers: o.mcpServers === undefined ? '(not set → user/project MCP load)' : Object.keys(o.mcpServers || {}), plugins: o.plugins === undefined ? '(not set → enabled plugins load)' : o.plugins, permissionMode: o.permissionMode, persistSession: o.persistSession ?? true, tools: o.tools, disallowedTools: o.disallowedTools?.length });
  const cwd = '/tmp/work';
  const claude = {
    'brief, no unread link (question)': pick(claudeOptions({ mode: 'question', cwd, system: 's' })),
    'brief, unread link (question-own, mine)': pick(claudeOptions({ mode: 'question-own', mine: true, cwd, system: 's' })),
    'flow work (chat, work)': pick(claudeOptions({ mode: 'chat', work: true, cwd, system: 's' })),
    'summary/judge (summary)': pick(claudeOptions({ mode: 'summary', cwd, system: 's' })),
  };
  const cpick = (o) => ({ ephemeral: !!o.ephemeral, approvalPolicy: o.approvalPolicy, web_search: o.config?.web_search ?? '(user config)', project_doc_max_bytes: o.config?.project_doc_max_bytes ?? '(user config)', features: o.config?.features || '(user config)', mcp_servers: o.config?.mcp_servers ? Object.fromEntries(Object.entries(o.config.mcp_servers).map(([k, v]) => [k, v])) : '(user config: all enabled servers load)', plugins: o.config?.plugins || '(user config)' });
  const extras = { mcpServers: ['example-mcp'], plugins: ['example@market'] };
  const codex = {
    'brief, no unread link (question)': cpick(codexThreadOptions({ mode: 'question', cwd, system: 's', extras })),
    'brief, unread link (question-own, mine)': cpick(codexThreadOptions({ mode: 'question-own', mine: true, cwd, system: 's', extras })),
    'flow work (chat, work)': cpick(codexThreadOptions({ mode: 'chat', work: true, cwd, system: 's', extras })),
  };
  // 사용자 설정에서 실리는 것(이름만): 값·토큰은 읽지 않아요
  const names = {};
  try { const s = JSON.parse(readFileSync(join(HOME, '.claude', 'settings.json'), 'utf8')); names.claudeEnabledPlugins = Object.entries(s.enabledPlugins || {}).filter(([, v]) => v).length; names.claudeAllowMcpRules = (s.permissions?.allow || []).filter((r) => /^mcp__/.test(r)).map((r) => r.replace(/__.+$/, '__…')); names.claudeHooks = Object.keys(s.hooks || {}).length; } catch { names.claude = 'unreadable'; }
  try { const c = JSON.parse(readFileSync(join(HOME, '.claude.json'), 'utf8')); names.claudeUserMcp = Object.keys(c.mcpServers || {}).length; } catch { /* 없음 */ }
  try { const t = readFileSync(join(HOME, '.codex', 'config.toml'), 'utf8'); names.codexMcpServers = [...t.matchAll(/^\[mcp_servers\.([^.\]]+)\]/gm)].map((m) => m[1]); names.codexPlugins = [...t.matchAll(/^\[plugins\."([^"]+)"\]/gm)].length; } catch { /* 없음 */ }
  for (const [id, files] of Object.entries({ cursor: ['.cursor/mcp.json'], grok: ['.grok/config.toml', '.grok/mcp.json'], kiro: ['.kiro/settings/mcp.json', '.aws/amazonq/mcp.json'], antigravity: ['.gemini/settings.json', '.gemini/antigravity/mcp_config.json', '.gemini/antigravity-cli/mcp_config.json'] })) {
    names[id] = files.map((f) => { const p = join(HOME, f); if (!existsSync(p)) return `${f}: none`; const txt = readFileSync(p, 'utf8'); return `${f}: ${/mcp/i.test(txt) ? 'mentions mcp' : 'no mcp'}`; });
  }
  return { claude, codex, userConfigNames: names };
}

// ── claude-mcp: 흐름 실행 모드의 옵션 그대로 Claude Code 세션을 열고(입력 없음, 토큰 없음) 실린 MCP 서버·플러그인 이름만 읽음.
// 앱의 "/" 목록 읽기(claude.mjs claudeCommands)와 같은 방법이에요. MCP 도구는 부르지 않아요.
async function claudeMcp(flags = []) {
  const { query } = await import('@anthropic-ai/claude-agent-sdk');
  const { claudeOptions } = await import('../../electron/ai/claude.mjs');
  const { locate, childEnv } = await import('../../electron/ai/locate.mjs');
  const bin = await locate('claude');
  const out = {};
  // The question-own case loads settingSources user/project/local, so reading its MCP status makes the SDK start/connect your real MCP servers, plugins and hooks. Opt-in only.
  const allowOwn = flags.includes('--i-know-this-starts-my-mcp');
  const cases = { 'question (brief without unread link)': { mode: 'question' } };
  if (allowOwn) {
    console.error('WARNING: --i-know-this-starts-my-mcp: the next session loads your user/project/local settings, so the SDK will START your enabled MCP servers, plugins and hooks (no tool calls are made, no tokens are spent).');
    cases['question-own mine (brief with unread link)'] = { mode: 'question-own', mine: true };
  } else out['question-own mine (brief with unread link)'] = { skipped: 'would start your real MCP servers, plugins and hooks; pass --i-know-this-starts-my-mcp to run it' };
  for (const [label, args] of Object.entries(cases)) {
    const cwd = await mkdtemp(join(tmpdir(), 'ohabout-sim-mcp-'));
    const ac = new AbortController();
    async function* idle() { await new Promise((r) => ac.signal.addEventListener('abort', r)); }
    const options = { ...claudeOptions({ ...args, cwd, system: 'spike', bin, env: childEnv() }), abortController: ac, persistSession: false };
    const q = query({ prompt: idle(), options });
    (async () => { try { for await (const _ of q) { /* 입력을 주지 않음 */ } } catch { /* 닫힘 */ } })();
    try {
      const within = (p, ms) => Promise.race([p, delay(ms).then(() => { throw new Error('timeout'); })]);
      const servers = await within(q.mcpServerStatus(), 60000);
      const init = await within(q.initializationResult(), 10000).catch(() => null);
      out[label] = { settingSources: options.settingSources, strictMcpConfig: !!options.strictMcpConfig, mcp: servers.map((s) => ({ name: scrub(s.name), status: s.status, type: s.config?.type || '', scope: s.scope || s.config?.scope || '' })), plugins: (init?.plugins || []).map((p) => p.name || p), agents: (init?.agents || []).length };
    } catch (e) { out[label] = { error: String(e?.message || e) }; } finally { ac.abort(); await delay(500); await rm(cwd, { recursive: true, force: true }).catch(() => {}); }
  }
  return out;
}

// ── acp-shapes: 웹 페이지 읽기·웹 찾기의 날것 알림 + ohabout 조각
const PROMPTS = {
  fetch: 'Please open the web page https://example.com with your web fetch / read-URL tool and tell me its main heading in one short sentence. Do not run shell commands and do not edit files.',
  search: 'Please do a web search for the phrase "example domain" with your web search tool and tell me the title of the first result in one short sentence. Do not run shell commands and do not edit files.',
};
// 기본: 기준 문서·질문 조사와 같은 길(안전 실행). --direct: 안전 실행 없이(앱의 흐름 작업처럼 이 Mac 의 홈에서, 빈 임시 작업 폴더) — 안전 실행을 못 하는 플랫폼용.
// --open: safe 를 끔(에이전트 자기 기본 모드, 계획 모드로 바꾸지 않음). --only fetch|search: 하나만. 어느 경우든 권한 요청은 앱 규칙(readOnly)대로 거절돼요.
async function acpShapes(agent, flags = []) {
  const direct = flags.includes('--direct');
  const open = flags.includes('--open');
  const only = flags.includes('--only') ? flags[flags.indexOf('--only') + 1] : '';
  const writeFixtures = flags.includes('--write-fixtures');
  // --direct / --open run the agent in your real HOME, where its own MCP config can load: refuse unless those files are absent/empty.
  if (direct || open) acpPreflight(agent, direct ? '--direct runs in the real home' : '--open turns safe mode off');
  const { AcpPool, spawnPlatform } = await import('../../electron/ai/acp.mjs');
  const { followedDocuments, connectorDocuments } = await import('../../electron/referenceDocuments.mjs');
  const fixtures = writeFixtures ? join(appDir, 'test', 'fixtures', 'acp-reads') : (process.env.SIM_OUT || join(SIM_ROOT, 'acp-shapes'));
  mkdirSync(fixtures, { recursive: true });
  const results = {};
  for (const kind of ['fetch', 'search'].filter((k) => !only || k === only)) {
    const raw = [];
    let isoWork = '';
    // 에이전트가 보낸 줄을 그대로 받아 둡니다(앱의 통로와 같은 프로세스·같은 줄). 앱 코드는 바꾸지 않아요.
    const spawnAgent = async (a, cwd, opts) => {
      const child = await spawnPlatform(a, cwd, opts);
      isoWork = child.isolation?.work || isoWork;
      let buf = '';
      child.stdout.on('data', (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 1);
          try { const m = JSON.parse(line); if (m.method === 'session/update' || m.method === 'session/request_permission') raw.push({ method: m.method, params: m.params }); } catch { /* JSON 아님 */ }
        }
      });
      return child;
    };
    const pool = new AcpPool({ spawnAgent, clientInfo: { name: 'ohabout', title: 'ohabout', version: 'spike' } });
    const asked = [];
    const live = new Map(); // onPart 로 받은 조각(같은 id 는 마지막 것). 실행이 오류로 끝나도 남아요.
    const started = Date.now();
    let r = null; let error = '';
    try {
      // 기준 문서·질문 조사와 같은 길(orchestrator.mjs runAi 의 ACP 갈래): 일회용·safe·안전 실행(빈 작업 폴더), 승인은 앱 규칙 readOnly(폴더 안 읽기만, 나머지는 거절)
      // askApproval 은 부르지 않아야 하고, 불려도 늘 거절해요(사람 승인 없음).
      if (direct) { isoWork = await mkdtemp(join(tmpdir(), 'ohabout-sim-acp-')); }
      r = await pool.run({ agent, cwd: direct ? isoWork : '', prompt: PROMPTS[kind], once: true, safe: !open, ...(direct ? {} : { isolation: { readDirs: [] } }), approval: 'readOnly', system: '', askApproval: async (q) => { asked.push(scrub(q?.tool || q)); return 'deny'; }, onPart: (p) => { if (p?.id) live.set(p.id, { ...(live.get(p.id) || {}), ...p }); }, signal: AbortSignal.timeout(180e3) });
    } catch (e) { error = String(e?.message || e).slice(0, 300); }
    pool.closeAll();
    const ms = Date.now() - started;
    const sub = isoWork ? [[isoWork, '<cwd>']] : [];
    const updates = raw.filter((m) => m.method === 'session/update').map((m) => m.params.update).filter((u) => /tool_call/.test(u?.sessionUpdate || ''));
    const permissions = raw.filter((m) => m.method === 'session/request_permission').map((m) => ({ toolCall: m.params.toolCall, options: m.params.options }));
    const all = r?.parts?.length ? r.parts : [...live.values()];
    const parts = all.filter((p) => p.kind === 'tool');
    const followed = followedDocuments([], all);
    const connector = connectorDocuments([], all);
    if (direct && isoWork) await rm(isoWork, { recursive: true, force: true }).catch(() => {});
    const path = direct ? `AcpPool.run once${open ? '' : '+safe'}, no isolation (real home, empty temp cwd), approval readOnly` : 'AcpPool.run once+safe+isolation, approval readOnly (orchestrator.mjs ACP question/brief path)';
    const doc = scrub({ platform: agent, kind, recorded: new Date().toISOString().slice(0, 10), path, prompt: PROMPTS[kind], error, ms, answer: String(r?.text || '').slice(0, 400), toolUpdates: updates, permissionRequests: permissions, askedHuman: asked, parts, followedDocuments: followed.map((d) => ({ url: d.url, followed: d.followed })), connectorDocuments: connector.length }, sub);
    const file = join(fixtures, `${agent}-${kind}.json`);
    writeFileSync(file, JSON.stringify(doc, null, 1) + '\n');
    results[kind] = { file: scrub(file), ms, error, toolUpdates: updates.length, kinds: [...new Set(updates.map((u) => u.kind).filter(Boolean))], permissionRequests: permissions.length, parts: parts.map((p) => ({ tool: p.tool, toolKind: p.toolKind, status: p.status, url: p.url || '', hasOutput: !!p.output?.trim() })), followed: followed.length };
  }
  return { agent, results };
}

// ── reads-check: 기록한 조각(test/fixtures/acp-reads)을 be39c71 의 읽은 문서 고르기(referenceDocuments.mjs followedDocuments)에 넣어 봄.
// 거절돼 끝난 조각은 "끝났다면"(status done + 본문)으로만 바꿔 한 번 더 넣어요(모양·이름·종류는 실제 그대로, 결과 글만 지어냄 → simulated 로 표시).
async function readsCheck() {
  const { followedDocuments } = await import('../../electron/referenceDocuments.mjs');
  const dir = join(appDir, 'test', 'fixtures', 'acp-reads');
  const rows = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
    const d = JSON.parse(readFileSync(join(dir, f), 'utf8'));
    for (const p of d.parts || []) {
      const real = followedDocuments([], [p]).length;
      const done = { ...p, status: 'done', output: 'Example Domain\nThis domain is for use in documentation examples.' };
      rows.push({ fixture: f, tool: p.tool, label: p.label, group: p.group, toolKind: p.toolKind, status: p.status, url: p.url || '', counted: real, countedIfCompleted_simulated: followedDocuments([], [done]).length });
    }
    if (!(d.parts || []).length) rows.push({ fixture: f, parts: 0, error: d.error || '', answer: String(d.answer || '').slice(0, 120) });
  }
  return rows;
}

// 사용 한도(5시간·주간, %): 토큰을 쓰지 않는 조회(claude.mjs claudeInfo·codex.mjs codexInfo). ACP 는 읽을 곳이 없어요.
async function limitsOf(ai) {
  try {
    if (ai === 'claude') return (await (await import('../../electron/ai/claude.mjs')).claudeInfo(true)).limits.map((l) => ({ win: l.win?.key || l.label, used: l.used }));
    if (ai === 'codex') { const m = await import('../../electron/ai/codex.mjs'); const r = (await m.codexInfo()).limits.map((l) => ({ win: l.win?.key || l.label, used: l.used })); m.stopCodex(); return r; }
  } catch (e) { return [{ error: String(e?.message || e) }]; }
  return [];
}

// ── harness: 실제 앱 창에서 기준 문서 한 번
async function harness(ai) {
  // Isolation guard. Until the dev-only ROOM_TEST_AI_ISOLATE hook exists, the run is brief-only: it stops once the brief is finished or waiting for
  // confirmation and never confirms the brief or starts plan/work (those stages may load user settings and MCP connectors).
  // Remove this refusal: drop this refusal (and make `isolated` real) once the app reads ROOM_TEST_AI_ISOLATE (sim Task 2). Today nothing reads it, so setting it would only lift the guards.
  if (process.env.ROOM_TEST_AI_ISOLATE) throw new Error('ROOM_TEST_AI_ISOLATE is set, but the app isolate hook is not implemented yet (it will be added by sim Task 2). Only brief-only runs are allowed: unset it and run again.');
  const isolated = false;
  say({ preflight: 'harness-mode', mode: 'brief-only (never confirms the brief, never starts plan/work)' });
  if (ACP_PLATFORMS.includes(ai)) acpPreflight(ai, 'harness runs the agent for the brief');
  const limitsBefore = await limitsOf(ai);
  const { createHarness, until } = await import('../electronHarness.mjs');
  const started = Date.now();
  const t = () => Math.round((Date.now() - started) / 1000);
  const marks = [];
  const mark = (what, extra = {}) => { const m = { s: t(), what, ...extra }; marks.push(m); say(m); };
  const h = await createHarness({ prefix: 'ohabout-sim-spike-', allowedDomain: 'example.com' });
  // Kill the Electron windows and the temp server on Ctrl-C too (h.cleanup stops every child it started: SIGTERM, then SIGKILL after 3 s).
  const onSignal = () => { h.cleanup().catch(() => {}).finally(() => process.exit(130)); };
  process.once('SIGINT', onSignal); process.once('SIGTERM', onSignal);
  const out = join(OUT, `harness-${ai}`);
  let ui;
  try {
    mkdirSync(out, { recursive: true });
    await h.startServer();
    // 장면의 임시 작업 폴더(앱 AI 의 참고 폴더): 지어낸 메모 하나
    const work = join(h.root, 'work', 'notes');
    await mkdir(work, { recursive: true });
    await writeFile(join(work, 'README.md'), '# Lunch menu board\n\nA tiny fictional project: a web page that shows this week\'s lunch menu for a small office.\n\n- menu.json holds five days of dishes.\n- The page must show allergens next to each dish.\n');
    await writeFile(join(work, 'menu.json'), JSON.stringify({ mon: 'bibimbap', tue: 'udon', wed: 'curry', thu: 'pasta', fri: 'tacos' }, null, 1));
    // 가짜 AI·가짜 세션을 끔(빈 값). 폴더 고르기 창 대신 작업 폴더.
    ui = await h.openClient('p1', { fillMode: 'replace', firstLine: true, cdpTimeout: 90000, extraEnv: { ROOM_FAKE_AI: '', ROOM_FAKE_SESSIONS: '', ROOM_TEST_PICK_FOLDER: work } });
    mark('window');
    const password = 'Spike-' + Math.random().toString(36).slice(2) + '9a';
    await h.signup(ui, 'owner@example.com', 'Kim Owner', password);
    await h.onboarding(ui);
    mark('signed-up');
    const B = 'window.room';
    // 내 AI 연결(설치·로그인 확인은 앱이 함: main.mjs ai:connectLocal)
    const connected = await ui.read(`(async () => { await ${B}.connectLocalAgents(${JSON.stringify(ai)}); const p = await ${B}.getPrefs(); return { local: p.localAgents || null, investigateWithMySettings: p.investigateWithMySettings }; })()`);
    mark('connected', connected);
    if (connected.investigateWithMySettings) throw new Error('investigateWithMySettings 가 켜져 있어 기준 문서가 내 설정(MCP)으로 돌 수 있어요. 멈춰요.');
    // 흐름 채널: 링크 없음(기준 문서가 격리된 조사로 돎), 단계 둘
    const guide = ['# Lunch menu board', '## Goal', '- Show allergens next to each dish on the lunch page.', '## Stages', '- Build (dev): add an allergens field to menu.json and render it.', '- Review (QA): check every dish has allergens listed.'].join('\n');
    // The brief's answer text: a brief that fails the format check is not saved in the log, so collect the live text parts of brief streams
    // (flowRunner brief stream ids start with 'b') from the app's own progress events, before the channel exists.
    await ui.read(`(() => { window.__spikeBrief = []; ${B}.onAiStream((p) => { if (!/^b/.test(String(p?.streamId || ''))) return; let s = window.__spikeBrief.find((x) => x.streamId === p.streamId); if (!s) { s = { roomId: Number(p.roomId), streamId: p.streamId, order: [], parts: {} }; window.__spikeBrief.push(s); } for (const c of p.changes || []) { const prev = s.parts[c.id]; if (!prev) s.order.push(c.id); const text = c.add !== undefined ? String(prev?.text || '').slice(0, c.from) + c.add : c.part?.text; s.parts[c.id] = { ...(prev || {}), ...(c.part || {}), ...(text !== undefined ? { text } : {}) }; } }); return true; })()`);
    const room = await ui.read(`(async () => { const r = await ${B}.api('POST', '/api/rooms', { kind: 'feature', title: 'Lunch allergens', ai: ${JSON.stringify(ai)}, role: 'dev', flow: true, stages: [{ label: 'Build', roles: ['dev'] }, { label: 'Review', roles: ['QA'] }], invite: [] }); await ${B}.api('PATCH', '/api/rooms/' + r.room.id, { aiGuide: ${JSON.stringify(guide)} }); return r.room.id; })()`);
    mark('room', { room });
    // 참고 폴더: 고르기(시험 폴더) → 연결(앱의 확인 창을 누름: 폴더 연결 확인이지 도구 권한이 아님)
    await ui.read(`(async () => { const f = await ${B}.pickFolder(); window.__spikeFolder = ${B}.setFolder(${room}, f).then(() => 'ok', (e) => String(e?.message || e)); return f; })()`);
    await ui.has('[role=dialog] .btn.primary', 15000);
    // Only press the primary button when the dialog is the app's folder-connect confirmation (text from the app's own i18n); anything else (e.g. a permission dialog) aborts.
    const dialogText = String(await ui.read(`document.querySelector('[role=dialog]')?.innerText || ''`)).replace(/\s+/g, ' ');
    const { i18nFor } = await import('../../core/i18n/index.mjs');
    const isFolderDialog = ['ko', 'en'].some((lang) => {
      const ask = i18nFor(lang).t('desktop.dialog.folder.ask', { name: 'notes', where: '@@', kind: 'feature' });
      return ask.split('@@').map((x) => x.trim()).filter(Boolean).every((part) => dialogText.includes(part));
    });
    if (!isFolderDialog) throw new Error(`Unexpected dialog, not clicking it. Text: ${scrub(dialogText).slice(0, 400)}`);
    await ui.clickCss('[role=dialog] .btn.primary');
    const folderSet = await ui.read('window.__spikeFolder');
    mark('folder', { folderSet });
    // 그 채널을 화면에 엶(흐름은 화면을 열지 않아도 돌지만, 화면 글·그림을 남기려고)
    await ui.click('채널', '.rail button', true).catch(() => {});
    await ui.click('Lunch allergens', 'button', true).catch(() => {});
    // 기준 문서가 끝날 때까지(또는 실패·한도·10분) 기록을 봄
    const seen = new Set();
    let brief = null;
    const end = Date.now() + 10 * 60e3;
    while (Date.now() < end) {
      const snap = await ui.read(`(async () => { const log = await ${B}.aiLog(${room}); const st = await ${B}.flowState(${room}); return { log: (log || []).map((e) => ({ id: e.id, type: e.type, status: e.status || '', flow: e.flow || '', outcome: e.outcome || '', text: String(e.text || e.reason || '').slice(0, 160), usage: e.usage || null, parts: (e.parts || []).filter((p) => p.kind === 'tool').map((p) => p.tool + ':' + p.status) })), state: { running: st?.running?.kind || '', plans: (st?.plans || []).length, results: (st?.results || []).length, planFailed: st?.planFailed || null, notReady: st?.notReady || '', paused: !!st?.paused, briefConfirm: st?.brief?.confirm || '', briefSummary: !!st?.brief?.summary, incoming: (st?.incoming || []).length, confirming: st?.confirming || null, held: Object.keys(st?.held || {}).length } }; })()`).catch((e) => ({ error: String(e.message || e) }));
      for (const e of snap.log || []) { const k = `${e.id}:${e.status}`; if (!seen.has(k)) { seen.add(k); mark('log', e); } }
      const stKey = JSON.stringify(snap.state || snap.error);
      if (!seen.has(stKey)) { seen.add(stKey); mark('state', snap.state || { error: snap.error }); }
      // 흐름 차례 기록 둘: 먼저 생기는 "할 일 정리"(제안) 칸과 그 안의 "기준 문서 정리" 칸. 기준 문서 칸이 끝나고,
      // 제안 칸이 더는 도는 중이 아니면(끝남·기다림) 멈춰요(제안 AI 를 더 기다리지 않음: 실제 AI 사용을 짧게).
      if (!isolated && (snap.log || []).some((e) => e.type === 'task' && e.flow && e.flow !== 'plan')) throw new Error('A stage beyond the brief started without ROOM_TEST_AI_ISOLATE. Stopping.');
      const tasks = (snap.log || []).filter((e) => e.type === 'task' && e.flow === 'plan');
      const [planTask, briefTask] = tasks;
      const fin = (x) => x && ['done', 'failed', 'stopped'].includes(x.status);
      // Brief-only: stop as soon as the brief is finished, waiting for confirmation (never confirmed here) or the plan failed.
      const briefOnlyDone = !isolated && (fin(briefTask) || snap.state?.briefConfirm || snap.state?.planFailed);
      if (briefOnlyDone || (fin(briefTask) && planTask && planTask.status !== 'running')) { brief = { status: briefTask.status, planStatus: planTask.status, briefEntry: (snap.log || []).find((e) => e.type === 'brief') || null, state: snap.state }; break; }
      await delay(2000);
    }
    // Last check before leaving the loop: the pref must still be off (a true value would let the brief run with my settings/MCP).
    const prefNow = await ui.read(`(async () => (await ${B}.getPrefs()).investigateWithMySettings)()`);
    if (prefNow) throw new Error('investigateWithMySettings became true during the run. Stopping.');
    // Top-level text parts of the last brief stream in this channel, joined in order (what the app parses), scrubbed and capped.
    const answerParts = await ui.read(`(() => { const s = (window.__spikeBrief || []).filter((x) => x.roomId === Number(${JSON.stringify(room)})).at(-1); return s ? s.order.map((id) => s.parts[id]).filter((p) => p.kind === 'text' && !p.parent).map((p) => String(p.text || '')) : []; })()`).catch(() => []);
    brief = briefWithAnswer(brief, answerParts);
    // The brief stream's tool parts (name, kind, group, status only; briefTools drops inputs and outputs).
    const streamParts = await ui.read(`(() => { const s = (window.__spikeBrief || []).filter((x) => x.roomId === Number(${JSON.stringify(room)})).at(-1); return s ? s.order.map((id) => s.parts[id]).filter((p) => p.kind === 'tool').map((p) => ({ kind: p.kind, tool: p.tool, toolName: p.toolName, toolKind: p.toolKind, group: p.group, status: p.status })) : []; })()`).catch(() => []);
    brief.tools = briefTools(streamParts);
    mark('brief-finished', { brief });
    await ui.shot(join(out, 'after-brief.png')).catch(() => {});
    const screen = await ui.read(`document.body.innerText.slice(0, 4000)`).catch(() => '');
    writeFileSync(join(out, 'screen.txt'), scrub(screen));
    // 앱 기록(logs/main.log): 대화 내용·토큰은 남지 않는 기록
    const logFile = join(h.root, 'p1', 'logs', 'main.log');
    const logText = existsSync(logFile) ? readFileSync(logFile, 'utf8') : '';
    if (logText) writeFileSync(join(out, 'main.log'), scrub(logText, [[h.root, '<root>']]));
    // ACP one-time continuation after an agent-ended turn (P2): counted from the app log line acp.mjs writes (not shown on screen).
    const continuation = ACP_PLATFORMS.includes(ai) ? { fired: continuationCount(logText) > 0, count: continuationCount(logText) } : null;
    const limitsAfter = await limitsOf(ai);
    return { ai, seconds: t(), brief, continuation, limitsBefore, limitsAfter, marks: scrub(marks, [[h.root, '<root>']]) };
  } finally {
    process.off('SIGINT', onSignal); process.off('SIGTERM', onSignal);
    await h.cleanup().catch(() => {});
  }
}

const USAGE = `usage: spike.mjs <command>
  platforms
  config
  claude-mcp [--i-know-this-starts-my-mcp]
  acp-shapes <${ACP_PLATFORMS.join('|')}> [--direct] [--open] [--only fetch|search] [--write-fixtures]
  harness <claude|codex|${ACP_PLATFORMS.join('|')}>
  reads-check`;

async function main() {
  const [cmd, arg, ...rest] = process.argv.slice(2);
  const flags = process.argv.slice(3);
  const fail = (msg) => { if (msg) console.error(msg); console.error(USAGE); process.exitCode = 1; };
  const known = ['platforms', 'config', 'claude-mcp', 'reads-check', 'acp-shapes', 'harness'];
  if (!known.includes(cmd)) return fail(cmd ? `unknown command: ${cmd}` : '');
  if (cmd === 'acp-shapes' && !ACP_PLATFORMS.includes(arg)) return fail(`acp-shapes needs a platform: ${ACP_PLATFORMS.join(', ')}`);
  if (cmd === 'harness' && !['claude', 'codex', ...ACP_PLATFORMS].includes(arg)) return fail(`harness needs a platform: claude, codex, ${ACP_PLATFORMS.join(', ')}`);
  if (cmd === 'acp-shapes' && flags.includes('--only') && !['fetch', 'search'].includes(flags[flags.indexOf('--only') + 1])) return fail('--only takes fetch or search');
  try {
    if (cmd === 'platforms') say({ platforms: await platforms() });
    else if (cmd === 'config') say(await config());
    else if (cmd === 'claude-mcp') say(await claudeMcp(flags));
    else if (cmd === 'reads-check') for (const r of await readsCheck()) say(r);
    else if (cmd === 'acp-shapes') say(await acpShapes(arg, rest));
    else if (cmd === 'harness') { const r = await harness(arg); mkdirSync(OUT, { recursive: true }); writeFileSync(join(OUT, `harness-${arg}.json`), JSON.stringify(r, null, 1)); say({ done: true, seconds: r.seconds, brief: r.brief, continuation: r.continuation }); }
  } catch (e) {
    console.error(String(e?.message || e)); process.exitCode = 1;
  } finally {
    if (cmd === 'platforms' || cmd === 'config') { try { (await import('../../electron/ai/codex.mjs')).stopCodex(); } catch { /* 띄우지 않음 */ } }
  }
}
// Run the CLI only when executed directly, not when imported (the file exports scrub, briefWithAnswer, briefTools, continuationCount, mcpConfigProblems and ACP_MCP_PATHS).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();

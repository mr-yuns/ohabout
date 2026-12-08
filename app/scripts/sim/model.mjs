// Tester-side model call: `claude -p` with NO tools, NO MCP, NO user/project settings, no skills/plugins' slash commands, no saved session.
// Runs in an empty temp cwd (no CLAUDE.md to discover). Prompt goes on stdin. Never loads the person's own setup.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Auth-related variables stay; every other CLAUDE_* variable (session ids, entrypoint, SDK/host links, sockets, tokens of the parent session) is dropped.
const KEEP_CLAUDE_ENV = /^(CLAUDE_CODE_OAUTH_TOKEN|CLAUDE_CODE_USE_[A-Z0-9_]+|CLAUDE_CODE_API_KEY_HELPER_TTL_MS)$/;
export function childEnv(env = process.env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    if ((k === 'CLAUDECODE' || k.startsWith('CLAUDE_')) && !KEEP_CLAUDE_ENV.test(k)) continue;
    out[k] = v;
  }
  return out;
}

const MODEL_PROBLEM = /model|not exist|unavailable|unknown|access/i;

// Why a call failed, kept with the step that made it (runner events, judge.json). Kinds: usage_limit (not asked again), timeout, format
// (a reply came back but is not what was asked; set by the caller), other. stderr and the reply head are cut to MODEL_TEXT_MAX and redacted.
export const MODEL_TEXT_MAX = 300;
// The CLI's usage-limit wording (on stderr, or on stdout with exit 0), and API rate limits / quota.
const USAGE_LIMIT = /usage limit|limit reached|hit your (usage )?limit|rate[ _-]?limit|\b429\b|quota|credit balance|out of (extra )?usage/i;
/** Hides account emails, tokens, long secret-like strings, home folder names and known secret values; cuts to max characters. */
export function redactModelText(text, secrets = [], max = MODEL_TEXT_MAX) {
  let s = String(text ?? '');
  for (const v of [...new Set(secrets)].filter((x) => typeof x === 'string' && x.length >= 4).sort((a, b) => b.length - a.length)) s = s.split(v).join('<secret>');
  s = s
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+/g, '<email>')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer <secret>')
    .replace(/\b(sk|pk|ghp|gho|ghs|ghu|xox[abprs]|AKIA|ASIA)[-_A-Za-z0-9]{12,}/g, '<secret>')
    .replace(/\b(token|key|secret|password|authorization)(["']?\s*[:=]\s*["']?)[^\s"',}]{6,}/gi, '$1$2<secret>')
    .replace(/[A-Za-z0-9+/_=-]{32,}/g, '<secret>')
    .replace(/(\/(?:Users|home)\/)[^/\s]+/g, '$1<user>');
  return s.length > max ? `${s.slice(0, max)}…` : s;
}
/** { kind, exitCode, stderr, reply } of a failed call (an Error from once(), or anything thrown by a fake model). */
export function describeModelError(e, secrets = []) {
  const stderr = String(e?.stderr ?? '');
  const reply = String(e?.reply ?? '');
  const kind = ['usage_limit', 'timeout', 'format', 'other'].includes(e?.kind) ? e.kind
    : USAGE_LIMIT.test(`${stderr}\n${reply}\n${e?.message ?? ''}`) ? 'usage_limit' : 'other';
  return { kind, exitCode: Number.isInteger(e?.exitCode) ? e.exitCode : null, stderr: redactModelText(stderr || (reply ? '' : e?.message), secrets), reply: redactModelText(reply, secrets) };
}
const failure = (message, fields) => Object.assign(new Error(message), fields);

function once(prompt, { model, timeoutMs, spawnImpl }) {
  const cwd = mkdtempSync(join(tmpdir(), 'sim-model-'));
  const args = ['-p', '--safe-mode', '--model', model, '--output-format', 'text',
    '--tools', '', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
    '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence'];
  return new Promise((resolve, reject) => {
    let out = '', err = '', done = false, timer;
    const finish = (fn, v) => { if (done) return; done = true; clearTimeout(timer); try { rmSync(cwd, { recursive: true, force: true }); } catch {} fn(v); };
    let child;
    try { child = spawnImpl('claude', args, { cwd, env: childEnv(), stdio: ['pipe', 'pipe', 'pipe'] }); } catch (e) { return finish(reject, e); }
    timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} finish(reject, failure(`claude timed out after ${timeoutMs}ms`, { kind: 'timeout', exitCode: null, stderr: err, reply: out })); }, timeoutMs);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => finish(reject, Object.assign(e, { kind: 'other', exitCode: null, stderr: String(e?.message || '') })));
    child.on('close', (code) => {
      // A usage-limit notice printed as the reply (exit 0) is a failure, not an answer.
      if (code === 0 && !(USAGE_LIMIT.test(out) && out.trim().length < 400)) return finish(resolve, out.trim());
      const kind = USAGE_LIMIT.test(`${err}\n${out}`) ? 'usage_limit' : 'other';
      const e = failure(`claude exited ${code}: ${(err || out).trim().slice(0, 500)}`, { kind, exitCode: code, stderr: err, reply: out });
      e.modelProblem = kind !== 'usage_limit' && MODEL_PROBLEM.test(err || out);
      finish(reject, e);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(prompt);
  });
}

export async function callModel(prompt, { model = 'opus', timeoutMs = 300000, spawnImpl = spawn } = {}) {
  try {
    return await once(prompt, { model, timeoutMs, spawnImpl });
  } catch (e) {
    if (model === 'fable' && e.modelProblem) return once(prompt, { model: 'opus', timeoutMs, spawnImpl });
    throw e;
  }
}

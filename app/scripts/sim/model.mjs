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
// Calls per answer (the first and at most one more): persona steps and judge opinions both use it (askModel).
export const MODEL_ATTEMPTS = 2;
// A run where one verified person's steps got no usable persona-model answer this often is not measured (run.mjs result.unchecked
// persona_model_failures, report.mjs, myStyleSeries.mjs).
export const MODEL_FAIL_SHARE = 0.2;
// Usage limits. The CLI's own notice is recognised only at the start of its output (a reply that merely mentions a limit is a reply).
// Rate limits and quota count only on a failed call (non-zero exit) or on stderr.
const CLI_LIMIT = /^\s*(claude ai usage limit reached|you['’]ve hit your (usage |weekly |session |opus )?limit|(5-hour|weekly|session|opus|usage) limit reached)/i;
const RATE_LIMIT = /rate[ _-]?limit|\b429\b|quota|credit balance is too low|usage limit/i;
const startsWithLimit = (text) => String(text ?? '').split('\n').some((line) => CLI_LIMIT.test(line));
const isJson = (text) => { try { JSON.parse(String(text).trim()); return true; } catch { return false; } };
/** Kind of a finished claude call: 'ok', or 'usage_limit' / 'other' for a failure. */
export function callKind(code, out, err) {
  if (code === 0) return !isJson(out) && CLI_LIMIT.test(String(out)) ? 'usage_limit' : 'ok';
  return startsWithLimit(out) || startsWithLimit(err) || RATE_LIMIT.test(err) || RATE_LIMIT.test(out) ? 'usage_limit' : 'other';
}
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
  // A thrown error without a kind (a fake model, a spawn failure) is a usage limit only when its text is the CLI notice or a rate limit.
  const kind = ['usage_limit', 'timeout', 'format', 'other'].includes(e?.kind) ? e.kind
    : startsWithLimit(stderr) || startsWithLimit(e?.message) || RATE_LIMIT.test(stderr) ? 'usage_limit' : 'other';
  return { kind, exitCode: Number.isInteger(e?.exitCode) ? e.exitCode : null, stderr: redactModelText(stderr || (reply ? '' : e?.message), secrets), reply: redactModelText(reply, secrets) };
}
const failure = (message, fields) => Object.assign(new Error(message), fields);

/**
 * Asks a tester model for one answer with at most MODEL_ATTEMPTS calls. parse(raw) → { problem } for a reply in the wrong form (asked again
 * with retryPrompt(problem)), anything else is the answer. A failed call for a passing reason (timeout, other) is asked again with the same
 * prompt; a usage limit is not. → { answer } or { failed: true }, with failures: [{ attempt, kind, exitCode, stderr, reply, problem? }]
 * (short, redacted with secrets).
 */
export async function askModel({ call, prompt, parse, retryPrompt, secrets = [] }) {
  const failures = [];
  let p = prompt;
  for (let attempt = 1; attempt <= MODEL_ATTEMPTS; attempt++) {
    let raw;
    try { raw = await call(p); } catch (e) {
      const f = describeModelError(e, secrets);
      failures.push({ attempt, ...f });
      if (f.kind === 'usage_limit') break;
      p = prompt;
      continue;
    }
    const r = parse(raw);
    if (!r?.problem) return { answer: r, failures };
    failures.push({ attempt, kind: 'format', exitCode: 0, problem: r.problem, stderr: '', reply: redactModelText(raw, secrets) });
    p = retryPrompt(r.problem);
  }
  return { failed: true, failures };
}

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
      // The CLI's usage-limit notice printed as the reply (exit 0, not JSON, the notice first) is a failure, not an answer.
      const kind = callKind(code, out, err);
      if (kind === 'ok') return finish(resolve, out.trim());
      // The message is redacted before it is cut (a token across the cut never leaks): callers log and scrub it.
      const e = failure(`claude exited ${code}: ${redactModelText((err || out).trim(), [], 500)}`, { kind, exitCode: code, stderr: err, reply: out });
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

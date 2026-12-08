// Tester-side model call: `claude -p` with NO tools, NO MCP, NO user/project settings, no skills/plugins' slash commands, no saved session.
// Runs in an empty temp cwd (no CLAUDE.md to discover). Prompt goes on stdin. Never loads the person's own setup.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const MODEL_PROBLEM = /model|not exist|unavailable|unknown|access/i;

function once(prompt, { model, timeoutMs, spawnImpl }) {
  const cwd = mkdtempSync(join(tmpdir(), 'sim-model-'));
  const args = ['-p', '--model', model, '--output-format', 'text',
    '--tools', '', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
    '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence'];
  return new Promise((resolve, reject) => {
    let out = '', err = '', done = false;
    const finish = (fn, v) => { if (done) return; done = true; clearTimeout(timer); try { rmSync(cwd, { recursive: true, force: true }); } catch {} fn(v); };
    let child;
    try { child = spawnImpl('claude', args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] }); } catch (e) { return finish(reject, e); }
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} finish(reject, new Error(`claude timed out after ${timeoutMs}ms`)); }, timeoutMs);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => finish(reject, e));
    child.on('close', (code) => {
      if (code === 0) finish(resolve, out.trim());
      else { const e = new Error(`claude exited ${code}: ${(err || out).trim().slice(0, 500)}`); e.modelProblem = MODEL_PROBLEM.test(err || out); finish(reject, e); }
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

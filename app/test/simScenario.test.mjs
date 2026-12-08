import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateScenario, coverage, KNOWN_PLATFORMS } from '../scripts/sim/scenario.mjs';
import { callModel, childEnv } from '../scripts/sim/model.mjs';
import { generateScenarios, FIXED_SPECS, specAt, parseArgs } from '../scripts/sim/generate.mjs';

const person = (o = {}) => ({ name: 'Mina Park', role: 'marketing', country: 'KR', lang: 'ko', appLang: 'ko', platform: 'claude', temperament: 'busy', goal: 'get the notice translated', goodOutcome: ['a clean English notice'], ...o });
const good = (o = {}) => ({
  id: 's1', seed: 1, title: 'Notice translation',
  company: { policy: 'strict review', language: 'ko', approvals: 'manager' },
  people: [person()],
  channel: { title: 'Notice', purpose: 'translate a notice', stages: [{ label: 'Draft', roles: ['marketing'] }, { label: 'Review', roles: ['legal'] }], guide: 'be brief', links: [] },
  materials: { pages: [], files: [] },
  twists: [{ at: 'after-stage:1', who: 'Mina Park', kind: 'change', content: 'scope changed' }],
  size: 'simple', mode: 'solo', limits: { minutes: 20 }, ...o,
});

test('validateScenario accepts a good scenario', () => {
  const r = validateScenario(good());
  assert.deepEqual(r, { ok: true, errors: [] });
});

test('validateScenario rejects missing fields, unknown platform, no people, few stages, empty goodOutcome', () => {
  const bad = good(); delete bad.title;
  assert.equal(validateScenario(bad).ok, false);
  assert.match(validateScenario(good({ people: [person({ platform: 'nope' })] })).errors.join('|'), /platform/);
  assert.match(validateScenario(good({ people: [] })).errors.join('|'), /people/);
  assert.match(validateScenario(good({ channel: { ...good().channel, stages: [{ label: 'a', roles: [] }] } })).errors.join('|'), /stages/);
  assert.match(validateScenario(good({ people: [person({ goodOutcome: [] })] })).errors.join('|'), /goodOutcome/);
  assert.equal(validateScenario(null).ok, false);
});

test('validateScenario checks stage count max, mode vs people, enums', () => {
  const stages = Array.from({ length: 13 }, (_, i) => ({ label: 's' + i, roles: [] }));
  assert.equal(validateScenario(good({ channel: { ...good().channel, stages } })).ok, false);
  assert.match(validateScenario(good({ mode: 'together' })).errors.join('|'), /mode/);
  assert.match(validateScenario(good({ mode: 'solo', people: [person(), person({ name: 'B' })] })).errors.join('|'), /mode/);
  assert.equal(validateScenario(good({ mode: 'together', people: [person(), person({ name: 'B', platform: 'codex' })] })).ok, true);
  assert.equal(validateScenario(good({ size: 'huge' })).ok, false);
  assert.equal(validateScenario(good({ people: [person({ appLang: 'fr' })] })).ok, false);
  assert.equal(validateScenario(good({ twists: [{ at: 'later', who: 'x', kind: 'change', content: 'c' }] })).ok, false);
  assert.equal(validateScenario(good({ twists: [{ at: 'after-minutes:5', who: 'x', kind: 'boom', content: 'c' }] })).ok, false);
});

test('known platforms come from the app list and include every ACP platform', () => {
  assert.ok(KNOWN_PLATFORMS.includes('claude') && KNOWN_PLATFORMS.includes('codex') && KNOWN_PLATFORMS.includes('kiro'));
});

test('coverage reports platforms not yet used among installed ones', () => {
  const c = coverage([good(), good({ id: 's2', size: 'complex', people: [person({ platform: 'codex', lang: 'en', appLang: 'en', role: 'legal' })] })], ['claude', 'codex', 'gemini']);
  assert.deepEqual(c.missing, ['gemini']);
  assert.equal(c.platforms.claude, 1);
  assert.equal(c.roles.legal, 1);
  assert.equal(c.sizes.complex, 1);
  assert.equal(c.modes.solo, 2);
  assert.equal(c.langs.en, 1);
});

// fake spawn: replies with the given stdout strings in order; records args and stdin
function fakeSpawn(replies, calls = []) {
  return (cmd, args, opts) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough(); child.stderr = new PassThrough();
    let input = '';
    child.stdin = new PassThrough(); child.stdin.on('data', (d) => { input += d; });
    calls.push({ cmd, args, opts, get input() { return input; } });
    const r = replies.shift();
    setImmediate(() => {
      if (r.stderr) child.stderr.write(r.stderr);
      if (r.stdout) child.stdout.write(r.stdout);
      child.stdout.end(); child.stderr.end();
      child.emit('close', r.code ?? 0);
    });
    child.kill = () => {};
    return child;
  };
}

test('callModel runs claude -p without tools/MCP/settings, prompt on stdin, in an empty cwd', async () => {
  const calls = [];
  const out = await callModel('hello', { model: 'fable', spawnImpl: fakeSpawn([{ stdout: 'hi' }], calls) });
  assert.equal(out, 'hi');
  const { cmd, args, opts } = calls[0];
  assert.equal(cmd, 'claude');
  assert.ok(args.includes('-p'));
  assert.equal(args[args.indexOf('--model') + 1], 'fable');
  assert.equal(args[args.indexOf('--tools') + 1], '');
  assert.ok(args.includes('--strict-mcp-config'));
  assert.equal(args[args.indexOf('--setting-sources') + 1], '');
  assert.ok(args.includes('--disable-slash-commands'));
  assert.ok(args.includes('--no-session-persistence'));
  assert.equal(calls[0].input, 'hello');
  assert.notEqual(opts.cwd, process.cwd());
});

test('callModel retries with opus when the model is unknown', async () => {
  const calls = [];
  const out = await callModel('p', { model: 'fable', spawnImpl: fakeSpawn([{ code: 1, stderr: 'There is an issue with the selected model (fable). It may not exist or you may not have access to it.' }, { stdout: 'ok' }], calls) });
  assert.equal(out, 'ok');
  assert.equal(calls[1].args[calls[1].args.indexOf('--model') + 1], 'opus');
});

test('callModel defaults to opus', async () => {
  const calls = [];
  await callModel('x', { spawnImpl: fakeSpawn([{ stdout: 'a' }], calls) });
  assert.equal(calls[0].args[calls[0].args.indexOf('--model') + 1], 'opus');
});

test('callModel rejects on other failures', async () => {
  await assert.rejects(callModel('p', { model: 'opus', spawnImpl: fakeSpawn([{ code: 2, stderr: 'boom' }]) }), /boom/);
});

const forSpec = (spec, o = {}) => good({
  size: spec.size, mode: spec.mode,
  people: spec.mode === 'solo' ? [person({ platform: spec.platform, appLang: spec.lang })] : [person({ platform: spec.platform, appLang: spec.lang }), person({ name: 'B', platform: 'codex', role: 'legal' })],
  twists: [{ at: 'after-stage:1', who: 'Mina Park', kind: spec.twist, content: 'c' }], ...o,
});

test('generateScenarios asks again once with errors, then skips', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'simgen-'));
  const prompts = [];
  const [s0, s1] = [specAt(7, 0), specAt(7, 1)];
  const answers = [
    JSON.stringify({ ...forSpec(s0), people: [] }),
    '```json\n' + JSON.stringify(forSpec(s0)) + '\n```',
    'not json', 'still not json',
  ];
  const logs = [];
  const res = await generateScenarios({ seed: 7, count: 2, out: dir, callModel: async (p) => { prompts.push(p); return answers.shift(); }, log: (m) => logs.push(m) });
  assert.equal(res.written.length, 1);
  assert.equal(res.skipped.length, 1);
  assert.match(prompts[1], /people/);
  assert.equal(readdirSync(dir).length, 1);
  assert.equal(JSON.parse(readFileSync(join(dir, readdirSync(dir)[0]), 'utf8')).title, 'Notice translation');
  assert.ok(logs.some((l) => /skip/i.test(l)));
  assert.ok(s1);
});

test('generated scenario that ignores the request (wrong platform) is re-asked, then skipped', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'simgen-'));
  const spec = { ...specAt(3, 0), platform: 'kiro' };
  let n = 0;
  const wrong = JSON.stringify(forSpec({ ...spec, platform: 'claude' }));
  const prompts = [];
  const res = await generateScenarios({ seed: 3, count: 1, out: dir, callModel: async (p) => { prompts.push(p); n++; return wrong; }, log: () => {}, specs: [spec] });
  assert.equal(n, 2);
  assert.match(prompts[1], /platform must be "kiro"/);
  assert.equal(res.written.length, 0);
  assert.equal(res.skipped.length, 1);
});

test('parseArgs rejects non-integer seed/count', () => {
  assert.throws(() => parseArgs(['--seed', 'abc', '--out', 'x']), /seed/);
  assert.throws(() => parseArgs(['--count', '1.5', '--out', 'x']), /count/);
  assert.equal(parseArgs(['--seed', '5', '--count', '2', '--out', 'x']).seed, 5);
});

test('scenario rules: complex needs a twist, who names a person, stage index in range, minutes positive', () => {
  assert.match(validateScenario(good({ size: 'complex', twists: [] })).errors.join('|'), /complex/);
  assert.equal(validateScenario(good({ size: 'simple', twists: [] })).ok, true);
  assert.match(validateScenario(good({ twists: [{ at: 'after-stage:1', who: 'Nobody', kind: 'change', content: 'c' }] })).errors.join('|'), /who/);
  assert.match(validateScenario(good({ twists: [{ at: 'after-stage:9', who: 'Mina Park', kind: 'change', content: 'c' }] })).errors.join('|'), /stage 9/);
  assert.match(validateScenario(good({ limits: { minutes: 0 } })).errors.join('|'), /minutes/);
});

test('callModel args include --safe-mode and the env drops parent session variables', async () => {
  const calls = [];
  await callModel('x', { spawnImpl: fakeSpawn([{ stdout: 'a' }], calls) });
  assert.ok(calls[0].args.includes('--safe-mode'));
  const env = childEnv({ CLAUDECODE: '1', CLAUDE_CODE_ENTRYPOINT: 'x', CLAUDE_CODE_SSE_PORT: '1', CLAUDE_CODE_SESSION_ID: 's', CLAUDE_AGENT_SDK_VERSION: '1', CLAUDE_PID: '2', CLAUDE_CODE_OAUTH_TOKEN: 't', CLAUDE_CODE_USE_BEDROCK: '1', ANTHROPIC_API_KEY: 'k', PATH: '/bin' });
  assert.deepEqual(Object.keys(env).sort(), ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'PATH']);
  assert.equal(calls[0].opts.env.CLAUDECODE, undefined);
});

test('callModel keeps the original error when spawn throws synchronously', async () => {
  await assert.rejects(callModel('x', { spawnImpl: () => { throw new Error('ENOENT claude'); } }), /ENOENT claude/);
});

test('fixed set is seed-driven, reproducible, and covers every platform', () => {
  const a = FIXED_SPECS(1), b = FIXED_SPECS(1);
  assert.deepEqual(a, b);
  assert.deepEqual(new Set(a.map((s) => s.platform)), new Set(KNOWN_PLATFORMS));
  assert.ok(a.some((s) => s.mode === 'solo') && a.some((s) => s.mode === 'together'));
  assert.ok(a.some((s) => s.size === 'simple') && a.some((s) => s.size === 'complex'));
  assert.ok(a.some((s) => s.lang === 'ko') && a.some((s) => s.lang === 'en'));
});

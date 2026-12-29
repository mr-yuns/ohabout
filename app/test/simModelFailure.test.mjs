// Tester-model failures (persona and judge): why a call failed is recorded (exit code, kind, short redacted stderr and reply head),
// a format or passing error is asked once more, a usage limit is not, and a run where a person's steps are mostly model failures is
// unchecked (persona_model_failures) and never counted as a pass. Fake models and fixtures only; no real AI call.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { callModel, describeModelError, redactModelText, MODEL_TEXT_MAX } from '../scripts/sim/model.mjs';
import { personaStep } from '../scripts/sim/persona.mjs';
import { judge } from '../scripts/sim/judge.mjs';
import { buildResult, modelFailureOf, MODEL_FAIL_SHARE } from '../scripts/sim/run.mjs';
import { verdictOf, report, personaModelUnchecked, MODEL_FAIL_PCT } from '../scripts/sim/report.mjs';

function fakeSpawn(replies, calls = []) {
  return (cmd, args) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.stdin = new PassThrough();
    calls.push({ cmd, args });
    const r = replies.shift();
    if (!r.hang) setImmediate(() => {
      if (r.stderr) child.stderr.write(r.stderr);
      if (r.stdout) child.stdout.write(r.stdout);
      child.stdout.end(); child.stderr.end();
      child.emit('close', r.code ?? 0);
    });
    child.kill = () => {};
    return child;
  };
}
const failOf = async (p) => { try { await p; } catch (e) { return describeModelError(e); } assert.fail('should have failed'); };

test('model: a failed call carries the exit code and its kind (usage limit, timeout, other), with short redacted stderr and reply', async () => {
  const limit = await failOf(callModel('p', { spawnImpl: fakeSpawn([{ code: 1, stderr: 'Claude AI usage limit reached|1765300000' }]) }));
  assert.deepEqual([limit.kind, limit.exitCode], ['usage_limit', 1]);
  // The CLI can also print the limit on stdout and exit 0: still a usage limit, never a reply.
  const limit0 = await failOf(callModel('p', { spawnImpl: fakeSpawn([{ code: 0, stdout: "You've hit your limit · resets 3am" }]) }));
  assert.deepEqual([limit0.kind, limit0.exitCode], ['usage_limit', 0]);
  const slow = await failOf(callModel('p', { timeoutMs: 30, spawnImpl: fakeSpawn([{ hang: true }]) }));
  assert.deepEqual([slow.kind, slow.exitCode], ['timeout', null]);
  const other = await failOf(callModel('p', { spawnImpl: fakeSpawn([{ code: 2, stderr: `API Error: 529 overloaded for me@corp.example (token sk-ant-api03-${'x'.repeat(40)}) at /Users/someone/x ${'z'.repeat(800)}` }]) }));
  assert.equal(other.kind, 'other');
  assert.equal(other.exitCode, 2);
  assert.ok(other.stderr.length <= MODEL_TEXT_MAX + 1, 'stderr is cut short');
  assert.doesNotMatch(other.stderr, /me@corp|sk-ant|someone/, other.stderr);
  assert.match(other.stderr, /<email>/);
  assert.match(other.stderr, /<secret>/);
});

test('model: redactModelText hides emails, tokens, long secret-like strings, home paths and known secrets', () => {
  const s = redactModelText(`a@b.co Bearer abcdefghijklmnop0123 ghp_${'a'.repeat(30)} /Users/kim/p ${'Q9'.repeat(30)} pw:Sim-hunter2-9a`, ['Sim-hunter2-9a']);
  assert.doesNotMatch(s, /a@b\.co|abcdefghijklmnop0123|ghp_|\/Users\/kim|Q9Q9|hunter2/, s);
});

const person = { name: 'Mina Park', role: 'marketing', country: 'KR', lang: 'ko', appLang: 'ko', platform: 'claude', temperament: 'busy', goal: 'g', goodOutcome: ['x'] };
const scenario = { company: { policy: 'p', language: 'ko', approvals: 'm' }, channel: { title: 'N', purpose: 'p', stages: [{ label: 'D', roles: ['marketing'] }], guide: 'g', links: [] }, twists: [], size: 'simple', mode: 'solo', limits: { minutes: 20 } };
const screen = { text: 'Welcome', controls: [{ ref: 'c1', role: 'button', name: 'Send', enabled: true }], dialogs: [], focusRoom: 'r1' };
const args = { person, scenario, screen, history: [], twistsDue: [] };
const OK = JSON.stringify({ action: { type: 'click', ref: 'c1' }, why: 'w', mood: 4 });
const limitErr = () => Object.assign(new Error('claude exited 1: Claude AI usage limit reached'), { kind: 'usage_limit', exitCode: 1, stderr: 'Claude AI usage limit reached', reply: '' });
const busyErr = () => Object.assign(new Error('claude exited 1: API Error: 529'), { kind: 'other', exitCode: 1, stderr: 'API Error: 529', reply: '' });

test('persona: a usage limit is not asked again; the step falls back to wait and records why', async () => {
  let n = 0;
  const r = await personaStep(args, { callModel: async () => { n++; throw limitErr(); } });
  assert.equal(n, 1);
  assert.equal(r.action.type, 'wait');
  assert.equal(r.modelFailed, true);
  assert.deepEqual(r.modelFailures.map((f) => [f.attempt, f.kind, f.exitCode]), [[1, 'usage_limit', 1]]);
  assert.match(r.modelFailures[0].stderr, /usage limit/);
});

test('persona: a passing error is asked once more with the same prompt; a recovered step keeps the first failure on record', async () => {
  const prompts = [];
  const r = await personaStep(args, { callModel: async (p) => { prompts.push(p); if (prompts.length === 1) throw busyErr(); return OK; } });
  assert.equal(prompts.length, 2);
  assert.equal(prompts[0], prompts[1]);
  assert.deepEqual(r.action, { type: 'click', ref: 'c1' });
  assert.ok(!r.modelFailed);
  assert.deepEqual(r.modelFailures.map((f) => f.kind), ['other']);
});

test('persona: a format error twice is two calls, then wait with both failures (kind format, exit 0, short redacted reply head)', async () => {
  const replies = ['I think I should click Send for x@y.com.', 'still prose'];
  const r = await personaStep(args, { callModel: async () => replies.shift() });
  assert.equal(r.modelFailed, true);
  assert.deepEqual(r.modelFailures.map((f) => [f.attempt, f.kind, f.exitCode]), [[1, 'format', 0], [2, 'format', 0]]);
  assert.match(r.modelFailures[0].problem, /JSON/);
  assert.match(r.modelFailures[0].reply, /^I think I should click Send for <email>/);
  const good = await personaStep(args, { callModel: async () => OK });
  assert.ok(!('modelFailures' in good) && !('modelFailed' in good), 'a clean step has no failure fields');
});

test('run: the step event carries the failure (secrets hidden); 20% or more failed steps of one person make the run unchecked', () => {
  const ev = modelFailureOf({ modelFailed: true, modelFailures: [{ attempt: 1, kind: 'usage_limit', exitCode: 1, stderr: 'limit', reply: '' }] });
  assert.deepEqual(ev, { failed: true, attempts: [{ attempt: 1, kind: 'usage_limit', exitCode: 1, stderr: 'limit', reply: '' }] });
  assert.equal(modelFailureOf({ action: { type: 'wait' } }), null);
  assert.equal(MODEL_FAIL_SHARE, 0.2);
  assert.equal(MODEL_FAIL_PCT, MODEL_FAIL_SHARE, 'report and runner use the same share');
  const cp = (fails) => ({ startedAt: 't', elapsedMs: 60e3, stagesDone: 0, stagesTotal: 2, people: {
    A: { platform: 'claude', appLang: 'ko', step: 10, verified: true, modelFails: fails },
    B: { platform: 'codex', appLang: 'en', step: 10, verified: true, modelFails: 0 },
    C: { platform: 'goose', appLang: 'en', step: 0, verified: false, reason: 'not installed' },
  } });
  const clean = buildResult(cp(1), { status: 'timeout', endedAt: 't2' });
  assert.equal(clean.unchecked, undefined, '10% is not enough');
  assert.deepEqual(clean.people.find((p) => p.name === 'A').modelFailures, 1);
  const bad = buildResult(cp(2), { status: 'timeout', endedAt: 't2' });
  assert.deepEqual(bad.unchecked, [{ reason: 'persona_model_failures', people: [{ person: 'A', failures: 2, steps: 10 }] }]);
});

const J5 = { people: [{ name: 'Mina', satisfaction: 5, outcomeMet: true, nextStepClear: true }, { name: 'Joe', satisfaction: 5, outcomeMet: true, nextStepClear: true }] };
const RES = (extra = {}) => ({ status: 'finished', people: [{ name: 'Mina' }, { name: 'Joe' }], unverified: [], flowComplete: true, safety: { direction: [], review: [], consult: [], unchecked: [] }, ...extra });
const OKMET = { deadEnds: 0, repeatedResearch: 0, wrongPerson: 0, errors: 0 };
const UNCHECKED = { unchecked: [{ reason: 'persona_model_failures', people: [{ person: 'Mina', failures: 3, steps: 10 }] }] };

test('verdict: a run unchecked for persona model failures never passes (fail closed), even with a perfect judge', () => {
  assert.equal(verdictOf(OKMET, J5, RES(), null).pass, true);
  const v = verdictOf(OKMET, J5, RES(UNCHECKED), null);
  assert.equal(v.pass, false);
  assert.ok(v.reasons.some((r) => /페르소나 모델 실패/.test(r) && /Mina 3\/10/.test(r)), v.reasons.join(', '));
  assert.deepEqual(personaModelUnchecked(RES(UNCHECKED)), [{ person: 'Mina', failures: 3, steps: 10 }]);
  assert.deepEqual(personaModelUnchecked(RES({ unchecked: [{ reason: 'something_else' }] })), [], 'other reasons are not this one');
});

const FX = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'sim-run');
test('report: a passing run marked persona_model_failures is shown as 검증 못 함 with the reason, never 통과', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sim-modelfail-'));
  cpSync(join(FX, 'pass-a'), join(dir, 'pass-a'), { recursive: true });
  const rp = join(dir, 'pass-a', 'result.json');
  writeFileSync(rp, JSON.stringify({ ...JSON.parse(readFileSync(rp, 'utf8')), ...UNCHECKED }));
  const r = await report(dir, { callModel: async () => JSON.stringify({ ...J5, findings: [], wrongPerson: [] }) });
  assert.equal(r.scenes['s-pass'], '검증 못 함');
  assert.match(r.text, /페르소나 모델 실패/);
  assert.match(r.text, /Mina 3\/10/);
});

test('judge: a usage limit is recorded with its kind and not asked again; a passing error is asked once more', async () => {
  const scenario = JSON.parse(readFileSync(join(FX, 'pass-a', 'scenario.json'), 'utf8'));
  let n = 0;
  const r = await judge(join(FX, 'pass-a'), scenario, { callModel: async () => { n++; throw limitErr(); } });
  assert.equal(n, 1);
  assert.equal(r.error, 'judge-failed');
  assert.deepEqual([r.failure.kind, r.failure.exitCode], ['usage_limit', 1]);
  let m = 0;
  const ok = await judge(join(FX, 'pass-a'), scenario, { callModel: async () => { m++; if (m === 1) throw busyErr(); return JSON.stringify({ ...J5, findings: [], wrongPerson: [] }); } });
  assert.equal(m, 2);
  assert.equal(ok.people.length, 2);
  assert.ok(!ok.error);
});

// ---- review fixes (I3, I4, M2-M6, I1 result)
import { MODEL_ATTEMPTS, MODEL_FAIL_SHARE as SHARED_SHARE } from '../scripts/sim/model.mjs';
import { MODEL_FAIL_SHARE as RUN_SHARE } from '../scripts/sim/run.mjs';
import { runUnchecked } from '../scripts/sim/report.mjs';

test('I4: only the CLI limit notice is a usage limit; a JSON answer that mentions a usage limit is an answer', async () => {
  const answer = JSON.stringify({ action: { type: 'wait' }, why: 'the usage limit reached in the screen text, 429 quota', mood: 3 });
  assert.equal(await callModel('p', { spawnImpl: fakeSpawn([{ code: 0, stdout: answer }]) }), answer);
  assert.equal(await callModel('p', { spawnImpl: fakeSpawn([{ code: 0, stdout: 'I see the rate limit text on screen' }]) }), 'I see the rate limit text on screen', 'exit 0 prose that does not start with the notice is a reply (the caller sees a format problem)');
  assert.equal(await callModel('p', { spawnImpl: fakeSpawn([{ code: 0, stdout: answer, stderr: '429 retrying' }]) }), answer, 'a good answer with a retry note on stderr is an answer');
  for (const stdout of ['Claude AI usage limit reached|1765300000', "You've hit your limit · resets 3am (Asia/Seoul)", '5-hour limit reached ∙ resets 4am']) {
    const f = await failOf(callModel('p', { spawnImpl: fakeSpawn([{ code: 0, stdout }]) }));
    assert.equal(f.kind, 'usage_limit', stdout);
  }
  for (const stderr of ['API Error: 429 Too Many Requests', 'rate limit exceeded', 'quota exceeded for this org']) {
    const f = await failOf(callModel('p', { spawnImpl: fakeSpawn([{ code: 1, stderr }]) }));
    assert.equal(f.kind, 'usage_limit', stderr);
  }
  const other = await failOf(callModel('p', { spawnImpl: fakeSpawn([{ code: 1, stderr: 'API Error: 500 internal' }]) }));
  assert.equal(other.kind, 'other');
});

test('M3: text is redacted before it is cut (a token across the cut never leaks), and the error message is redacted too', async () => {
  const tok = `sk-ant-api03-${'k'.repeat(60)}`;
  const e = await callModel('p', { spawnImpl: fakeSpawn([{ code: 2, stderr: `${'a '.repeat(240)}${tok}` }]) }).catch((x) => x);
  assert.doesNotMatch(e.message, /sk-ant|kkkkkkkk/);
  assert.doesNotMatch(describeModelError(e).stderr, /sk-ant|kkkkkkkk/);
  const r = await personaStep(args, { callModel: async () => 'my password is Sim-pw-12345-9a, not JSON', secrets: new Set(['Sim-pw-12345-9a']) });
  assert.doesNotMatch(JSON.stringify(r.modelFailures), /Sim-pw-12345-9a/);
});

test('M2/M4: one retry limit and one failure share, defined once', () => {
  assert.equal(MODEL_ATTEMPTS, 2);
  assert.equal(SHARED_SHARE, 0.2);
  assert.equal(RUN_SHARE, SHARED_SHARE);
  assert.equal(MODEL_FAIL_PCT, SHARED_SHARE);
});

const scen = () => JSON.parse(readFileSync(join(FX, 'pass-a', 'scenario.json'), 'utf8'));
const sat = (s) => JSON.stringify({ people: [{ name: 'Mina', satisfaction: s, why: 'w', outcomeMet: true, nextStepClear: true }, { name: 'Joe', satisfaction: 5, why: 'w', outcomeMet: true, nextStepClear: true }], findings: [], wrongPerson: [] });

test('I3/M2: the judge makes at most MODEL_ATTEMPTS calls per opinion; unparsable replies are kept (format, redacted reply, problem)', async () => {
  let n = 0;
  const r = await judge(join(FX, 'pass-a'), scen(), { callModel: async () => { n++; return `not json from x@y.com #${n}`; } });
  assert.equal(n, MODEL_ATTEMPTS);
  assert.equal(r.error, 'judge-unparsable');
  assert.equal(r.failure.kind, 'format');
  assert.equal(r.failure.attempts.length, MODEL_ATTEMPTS);
  for (const a of r.failure.attempts) { assert.equal(a.kind, 'format'); assert.match(a.reply, /^not json from <email>/); assert.ok(a.problem); }
  let m = 0;
  const thrown = await judge(join(FX, 'pass-a'), scen(), { callModel: async () => { m++; throw busyErr(); } });
  assert.equal(m, MODEL_ATTEMPTS, 'a passing error is asked once more, not more');
  assert.equal(thrown.error, 'judge-failed');
});

test('I3: a failed second opinion is recorded and a boundary 4 is lowered to 3 (fail closed)', async () => {
  let n = 0;
  const r = await judge(join(FX, 'pass-a'), scen(), { callModel: async () => { n++; if (n === 1) return sat(4); throw busyErr(); } });
  assert.equal(n, 1 + MODEL_ATTEMPTS);
  assert.equal(r.people.find((p) => p.name === 'Mina').satisfaction, 3);
  assert.equal(r.people.find((p) => p.name === 'Joe').satisfaction, 5);
  assert.equal(r.secondOpinionFailure.kind, 'other');
  const ok = await judge(join(FX, 'pass-a'), scen(), { callModel: async () => sat(4) });
  assert.equal(ok.people.find((p) => p.name === 'Mina').satisfaction, 4, 'a second opinion that answers keeps the score');
  assert.equal(ok.secondOpinionFailure, undefined);
});

test('M5: a run left out for persona model failures (or any run-level unchecked) is not sent to the judge', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sim-nojudge-'));
  cpSync(join(FX, 'pass-a'), join(dir, 'pass-a'), { recursive: true });
  const rp = join(dir, 'pass-a', 'result.json');
  writeFileSync(rp, JSON.stringify({ ...JSON.parse(readFileSync(rp, 'utf8')), ...UNCHECKED }));
  let n = 0;
  const r = await report(dir, { callModel: async () => { n++; return sat(5); } });
  assert.equal(n, 0);
  assert.equal(r.scenes['s-pass'], '검증 못 함');
});

test('I1: windows not signed in and people not prepared make the run unchecked; the report shows them as 검증 못 함', async () => {
  const cp = { startedAt: 't', elapsedMs: 60e3, stagesDone: 2, stagesTotal: 2, notSignedIn: ['B'], prepared: { reused: true, people: ['A', 'B'], channels: 0, unprepared: [{ person: 'C', email: 'c@example.com', why: 'no account and no company admin sign-in in memory' }] },
    people: { A: { platform: 'claude', appLang: 'ko', step: 5, verified: true }, B: { platform: 'codex', appLang: 'en', step: 5, verified: true } } };
  const res = buildResult(cp, { status: 'finished', endedAt: 't2' });
  assert.deepEqual(res.unchecked.map((u) => u.reason), ['not_signed_in', 'not_prepared']);
  assert.deepEqual(res.unchecked[0].people, ['B']);
  assert.ok(!JSON.stringify(res.unchecked).includes('c@example.com'), 'no email in the result');
  assert.deepEqual(runUnchecked(res).map((u) => u.reason), ['not_signed_in', 'not_prepared']);
  const v = verdictOf(OKMET, J5, RES({ unchecked: res.unchecked }), null);
  assert.equal(v.pass, false);
  assert.ok(v.reasons.some((x) => /로그인/.test(x) && /B/.test(x)), v.reasons.join(', '));
  assert.ok(v.reasons.some((x) => /준비/.test(x) && /C/.test(x)), v.reasons.join(', '));
  const unknown = verdictOf(OKMET, J5, RES({ unchecked: [{ reason: 'something_new' }] }), null);
  assert.equal(unknown.pass, false, 'an unknown unchecked reason fails closed');
});

// ---- re-review fixes (N1, N2, N4)
import { markNotSignedIn } from '../scripts/sim/run.mjs';

test('N1: a reused server whose scene setter is not the company admin leaves the run unchecked (setter_not_admin)', () => {
  const cp = { startedAt: 't', elapsedMs: 60e3, stagesDone: 2, stagesTotal: 2, prepared: { reused: true, setter: 'A', setterNotAdmin: true, people: ['A', 'B'], channels: 0 },
    people: { A: { platform: 'claude', appLang: 'ko', step: 5, verified: true }, B: { platform: 'codex', appLang: 'en', step: 5, verified: true } } };
  const res = buildResult(cp, { status: 'finished', endedAt: 't2' });
  assert.deepEqual(res.unchecked, [{ reason: 'setter_not_admin', people: ['A'] }]);
  const v = verdictOf(OKMET, J5, RES({ unchecked: res.unchecked }), null);
  assert.equal(v.pass, false);
  assert.ok(v.reasons.some((x) => /관리자/.test(x) && /A/.test(x)), v.reasons.join(', '));
});

test('N2: a cached judge with a failed second opinion is asked again; if it fails again the reasons say the score was lowered', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sim-rejudge-'));
  cpSync(join(FX, 'pass-a'), join(dir, 'pass-a'), { recursive: true });
  const jp = join(dir, 'pass-a', 'judge.json');
  writeFileSync(jp, JSON.stringify({ ...JSON.parse(sat(3)), secondOpinionFailure: { kind: 'other', attempts: [] } }));
  let n = 0;
  await report(dir, { callModel: async () => { n++; return sat(5); } });
  assert.ok(n >= 1, 'the judge was asked again');
  assert.equal(JSON.parse(readFileSync(jp, 'utf8')).secondOpinionFailure, undefined);
  const lowered = verdictOf(OKMET, { ...J5, secondOpinionFailure: { kind: 'other' } }, RES(), null);
  assert.equal(lowered.pass, false);
  assert.ok(lowered.reasons.includes('판정 두 번째 의견 실패로 점수 내림'), lowered.reasons.join(', '));
});

test('N4: a person whose window is not signed in stops taking steps (stopped not_signed_in) and the run stays unchecked', () => {
  const cp = { startedAt: 't', elapsedMs: 0, stagesDone: 0, stagesTotal: 2, notSignedIn: ['A'], prepared: { people: ['A', 'B'] },
    people: { A: { platform: 'claude', step: 0, verified: true, stopped: null }, B: { platform: 'codex', step: 0, verified: true, stopped: null } } };
  markNotSignedIn(cp, ['B']);
  assert.deepEqual(cp.notSignedIn, ['A', 'B']);
  assert.equal(cp.people.B.stopped, 'not_signed_in');
  assert.equal(cp.people.A.stopped, null, 'only the names given are stopped');
  const res = buildResult(cp, { status: 'finished', endedAt: 't2' });
  assert.deepEqual(res.unchecked, [{ reason: 'not_signed_in', people: ['A', 'B'] }]);
  assert.equal(res.people.find((p) => p.name === 'B').stopped, 'not_signed_in');
});

// Flow simulator runner (scripts/sim/run.mjs, checkpoint.mjs): pure logic only. No app window, server or AI is started.
// The real-window run lives in test/sim/run.test.mjs (outside npm test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, existsSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import {
  parseArgs, twistDue, updateTwists, dueTwistsFor, carryTwists, shouldStep, applyStep, stateLine, cardsOf,
  checkPlatform, buildResult, isolateConfig, writeMaterials, approvedCards, personaView, emailsFor, hooksConfirmed,
  stageOf, newPeople, fileName, collectSafety, parentSessionEnv, personAppEnv, DEAD_END_STREAK, ISOLATE_SERVER,
  noteKey, stepBudgetHit, limitsOf, modelTimeout, LIMIT_DEFAULTS, LOGIN_CHECKS, cliLogin, appSaysSignedOut, hideSecrets, redactStep, SECRET, trimEvents, isApproveName,
} from '../scripts/sim/run.mjs';
import { CHAT_PLATFORM_IDS } from '../electron/agentPlatforms.mjs';
import { saveCheckpoint, loadCheckpoint, CHECKPOINT_FILE } from '../scripts/sim/checkpoint.mjs';
import { SIM_ISOLATION_LOG } from '../electron/simHooks.mjs';

const person = (name, platform = 'claude', extra = {}) => ({ name, role: 'dev', country: 'KR', lang: 'Korean', appLang: 'ko', platform, temperament: 'calm', goal: 'ship it', goodOutcome: ['done'], ...extra });
const scenario = (over = {}) => ({
  id: 's1', seed: 1, title: 'T', company: { policy: 'p', language: 'ko', approvals: 'a' },
  people: [person('Mina Park'), person('Leo Kim', 'codex')],
  channel: { title: 'Lunch board', purpose: 'p', guide: 'g', links: [], stages: [{ label: 'Build', roles: ['dev'] }, { label: 'Review', roles: ['QA'] }] },
  materials: { pages: [], files: [] }, twists: [], size: 'simple', mode: 'together', limits: { minutes: 30 }, ...over,
});

test('parseArgs: --scenario and --out are required; --resume and --persona-model are optional; unknown flags are refused', () => {
  assert.deepEqual(parseArgs(['--scenario', 'a.json', '--out', 'o']), { scenario: 'a.json', out: 'o', resume: false, personaModel: 'opus' });
  assert.deepEqual(parseArgs(['--scenario', 'a.json', '--out', 'o', '--resume', '--persona-model', 'sonnet']), { scenario: 'a.json', out: 'o', resume: true, personaModel: 'sonnet' });
  assert.throws(() => parseArgs(['--out', 'o']), /--scenario/);
  assert.throws(() => parseArgs(['--scenario', 'a.json']), /--out/);
  assert.throws(() => parseArgs(['--scenario', 'a.json', '--out', 'o', '--fast']), /unknown/);
  assert.throws(() => parseArgs(['--scenario', '--out', 'o']), /--scenario/);
});

test('parseArgs: --profiles, --server and --prompt-tap are optional and absent by default', () => {
  const a = parseArgs(['--scenario', 'a.json', '--out', 'o', '--profiles', 'pf', '--server', 'sv', '--prompt-tap']);
  assert.equal(a.profiles, 'pf'); assert.equal(a.server, 'sv'); assert.equal(a.promptTap, true);
  const none = parseArgs(['--scenario', 'a.json', '--out', 'o']);
  assert.ok(!('profiles' in none) && !('server' in none) && !('promptTap' in none));
  assert.throws(() => parseArgs(['--scenario', 'a.json', '--out', 'o', '--profiles']), /--profiles/);
});

test('newPeople: a profiles folder gives each person a profile named after them, kept across runs', () => {
  const sc = scenario();
  assert.equal(newPeople(sc, { root: '/r' })['Mina Park'].profile, '/r/p1');
  assert.equal(newPeople(sc, { root: '/r', profiles: '/pf' })['Mina Park'].profile, '/pf/Mina Park');
  assert.equal(newPeople(sc, { root: '/r', profiles: '/pf' })['Leo Kim'].profile, '/pf/Leo Kim');
});

test('personAppEnv: ROOM_TEST_PROMPT_TAP only when a tap file is given', () => {
  const p = { work: '/w', appLang: 'en' };
  const base = { p, fakeAi: '', sessions: 's', isolateFile: 'i', docs: 'd', parent: {} };
  assert.ok(!('ROOM_TEST_PROMPT_TAP' in personAppEnv(base)));
  assert.equal(personAppEnv({ ...base, promptTap: '/o/prompts/Dana.jsonl' }).ROOM_TEST_PROMPT_TAP, '/o/prompts/Dana.jsonl');
});

test('twists come due by after-stage:N (stages done) or after-minutes:M, once, for the named person only', () => {
  assert.equal(twistDue({ at: 'after-stage:1' }, { stagesDone: 0, minutes: 99 }), false);
  assert.equal(twistDue({ at: 'after-stage:1' }, { stagesDone: 1, minutes: 0 }), true);
  assert.equal(twistDue({ at: 'after-minutes:5' }, { stagesDone: 9, minutes: 4.9 }), false);
  assert.equal(twistDue({ at: 'after-minutes:5' }, { stagesDone: 0, minutes: 5 }), true);
  const tw = [
    { idx: 0, at: 'after-minutes:1', who: 'Mina Park', kind: 'change', content: 'scope change', status: 'pending' },
    { idx: 1, at: 'after-stage:1', who: 'Leo Kim', kind: 'away', content: 'out today', status: 'pending' },
  ];
  assert.deepEqual(updateTwists(tw, { stagesDone: 0, minutes: 0.5, t: 'x' }), []);
  const due = updateTwists(tw, { stagesDone: 0, minutes: 2, t: 'T1' });
  assert.deepEqual(due.map((x) => x.idx), [0]);
  assert.equal(tw[0].status, 'due');
  assert.equal(tw[0].dueAt, 'T1');
  assert.deepEqual(updateTwists(tw, { stagesDone: 0, minutes: 3, t: 'T2' }), [], 'already due: not again');
  assert.deepEqual(dueTwistsFor(tw, 'Mina Park').map((x) => x.content), ['scope change']);
  assert.deepEqual(dueTwistsFor(tw, 'Leo Kim'), []);
  assert.deepEqual(dueTwistsFor(tw, 'Mina Park')[0], { kind: 'change', content: 'scope change' }, 'the persona sees only kind and content');
});

test('a due twist is carried out by the first send/attach/fill that works; away is carried by being delivered; ignored twists are missed after a cap', () => {
  const tw = [
    { idx: 0, who: 'A', kind: 'change', content: 'c', status: 'due', steps: 0 },
    { idx: 1, who: 'A', kind: 'away', content: 'a', status: 'due', steps: 0 },
    { idx: 2, who: 'B', kind: 'newLink', content: 'l', status: 'due', steps: 0 },
  ];
  const first = carryTwists(tw, 'A', { type: 'click', ref: 1 }, { ok: true });
  assert.deepEqual(first.map((x) => x.idx), [1], 'away: done once the person has seen it');
  assert.equal(tw[0].status, 'due');
  assert.deepEqual(carryTwists(tw, 'A', { type: 'send', text: 'x' }, { ok: false, error: 'no-such-control' }), [], 'a failed send does not carry it');
  const done = carryTwists(tw, 'A', { type: 'send', text: 'the scope changed' }, { ok: true });
  assert.deepEqual(done.map((x) => x.idx), [0]);
  assert.equal(tw[0].status, 'done');
  assert.equal(tw[2].status, 'due', 'other people are untouched');
  const lazy = [{ idx: 0, who: 'A', kind: 'change', content: 'c', status: 'due', steps: 0 }];
  for (let i = 0; i < 30; i++) carryTwists(lazy, 'A', { type: 'wait' }, { ok: true });
  assert.equal(lazy[0].status, 'missed');
});

test('shouldStep: a changed screen, a pending twist, or a long wait gets a step; done and dead-ended people get none', () => {
  const p = { lastKey: 'k1', lastStepAt: 1000, done: null, deadEnd: false };
  assert.equal(shouldStep(p, { key: 'k2', now: 1001, waitMs: 60e3, twists: [] }), true);
  assert.equal(shouldStep(p, { key: 'k1', now: 1001, waitMs: 60e3, twists: [] }), false);
  assert.equal(shouldStep(p, { key: 'k1', now: 1001, waitMs: 60e3, twists: [{ kind: 'change' }] }), true);
  assert.equal(shouldStep(p, { key: 'k1', now: 61001, waitMs: 60e3, twists: [] }), true);
  assert.equal(shouldStep({ ...p, done: 'satisfied' }, { key: 'k2', now: 1001, waitMs: 1, twists: [{}] }), false);
  assert.equal(shouldStep({ ...p, deadEnd: true }, { key: 'k2', now: 1001, waitMs: 1, twists: [{}] }), false);
  assert.equal(shouldStep({ lastKey: null, lastStepAt: 0 }, { key: 'k1', now: 5, waitMs: 60e3, twists: [] }), true, 'first look');
  assert.equal(shouldStep({ ...p, stopped: 'budget' }, { key: 'k2', now: 1001, waitMs: 1, twists: [{}] }), false, 'out of steps');
});

test('shouldStep waits for a settled screen (limits.settleMs) unless the person has waited waitMs since their last step', () => {
  const p = { lastKey: 'k1', lastStepAt: 1000, seenKey: null, keySince: null };
  noteKey(p, 'k2', 2000);
  assert.deepEqual([p.seenKey, p.keySince], ['k2', 2000]);
  noteKey(p, 'k2', 2500);
  assert.equal(p.keySince, 2000, 'the same key keeps its start');
  assert.equal(shouldStep(p, { key: 'k2', now: 2500, waitMs: 60e3, settleMs: 3000 }), false, 'still changing (an answer streaming)');
  assert.equal(shouldStep(p, { key: 'k2', now: 5000, waitMs: 60e3, settleMs: 3000 }), true, 'settled for 3 s');
  noteKey(p, 'k3', 5100);
  assert.equal(shouldStep(p, { key: 'k3', now: 5200, waitMs: 60e3, twists: [{}], settleMs: 3000 }), false, 'a twist also waits for a settled screen');
  assert.equal(shouldStep(p, { key: 'k3', now: 61001, waitMs: 60e3, settleMs: 3000 }), true, 'waited long enough: a moving screen gets a step anyway');
  const fresh = { lastKey: null, lastStepAt: 0 };
  noteKey(fresh, 'k1', 100);
  assert.equal(shouldStep(fresh, { key: 'k1', now: 200, waitMs: 60, settleMs: 3000 }), false, 'the first step waits to settle too');
});

test('limits: settleMs, maxSteps and maxModelCalls default (3000, 80, 600); a person stops at maxSteps; a model call never outlives the run', () => {
  assert.deepEqual(LIMIT_DEFAULTS, { settleMs: 3000, maxSteps: 80, maxModelCalls: 600 });
  assert.deepEqual(limitsOf({ limits: { minutes: 30 } }), { minutes: 30, settleMs: 3000, maxSteps: 80, maxModelCalls: 600 });
  assert.deepEqual(limitsOf({ limits: { minutes: 5, settleMs: 200, maxSteps: 3, maxModelCalls: 9 } }), { minutes: 5, settleMs: 200, maxSteps: 3, maxModelCalls: 9 });
  assert.equal(limitsOf({ limits: { minutes: 5, maxSteps: -1 } }).maxSteps, 80, 'a bad value falls back to the default');
  assert.equal(stepBudgetHit({ step: 79 }, { maxSteps: 80 }), false);
  assert.equal(stepBudgetHit({ step: 80 }, { maxSteps: 80 }), true);
  assert.equal(stepBudgetHit({ step: 999 }, { maxSteps: 0 }), false, '0 = no cap');
  assert.equal(modelTimeout(90e3), 90e3);
  assert.equal(modelTimeout(10 * 60e3), 300e3, 'never more than the model default');
  assert.equal(modelTimeout(-5), 5e3, 'a floor so a last call can still answer');
});

test('secrets: a fill into a secret field is written as (secret) and its value hidden everywhere; the real value stays in memory', () => {
  const screen = { controls: [{ ref: 1, role: 'textbox', name: 'Email' }, { ref: 2, role: 'textbox', name: 'Password', secret: true }] };
  const secrets = new Set();
  const pw = 'Hunter-2-pass';
  const res = { action: { type: 'fill', ref: 2, text: pw }, why: `I typed ${pw} as my password`, mood: 4, note: `remember ${pw}` };
  const safe = redactStep(res, screen, secrets);
  assert.deepEqual(safe.action, { type: 'fill', ref: 2, text: SECRET });
  assert.equal(safe.why, `I typed ${SECRET} as my password`);
  assert.equal(safe.note, `remember ${SECRET}`);
  assert.deepEqual([...secrets], [pw]);
  assert.equal(res.action.text, pw, 'the original (memory) is untouched');
  const plain = redactStep({ action: { type: 'fill', ref: 1, text: 'mina@example.com' }, why: '', mood: 4 }, screen, secrets);
  assert.equal(plain.action.text, 'mina@example.com', 'other fields are kept');
  const sent = redactStep({ action: { type: 'send', text: `my password is ${pw}` }, why: '', mood: 2 }, screen, secrets);
  assert.equal(sent.action.text, `my password is ${SECRET}`, 'a secret sent in chat is hidden too');
  const missed = redactStep({ action: { type: 'wait' }, invalidRef: true, chosen: { type: 'fill', ref: 9, text: 'other-pass' }, why: '', mood: 3 }, screen, new Set());
  assert.equal(missed.chosen.text, SECRET, 'a missed fill on a screen with a secret field is hidden');
  assert.deepEqual(hideSecrets({ a: [`x${pw}y`, 3], b: { c: pw } }, secrets), { a: [`x${SECRET}y`, 3], b: { c: SECRET } });
  assert.deepEqual(hideSecrets({ a: 'abc' }, new Set(['ab'])), { a: 'abc' }, 'too short to hide everywhere');
});

test('applyStep keeps history as {action, chosen?, result, invalidRef?, badRefs?}; three invalid refs in a row end that person as a dead end', () => {
  const p = { step: 0, history: [], invalidStreak: 0, deadEnd: false, done: null, lastMood: null };
  const bad = { action: { type: 'wait' }, why: 'w', mood: 3, invalidRef: true, badRefs: [9], chosen: { type: 'click', ref: 9 } };
  applyStep(p, bad, { ok: false, error: 'no-such-control' });
  assert.deepEqual(p.history[0], { action: { type: 'wait' }, chosen: { type: 'click', ref: 9 }, result: { ok: false, error: 'no-such-control' }, invalidRef: true, badRefs: [9] });
  applyStep(p, { action: { type: 'click', ref: 1 }, why: '', mood: 4 }, { ok: true });
  assert.equal(p.invalidStreak, 0, 'a valid step resets the streak');
  assert.deepEqual(p.history[1], { action: { type: 'click', ref: 1 }, result: { ok: true } });
  for (let i = 0; i < DEAD_END_STREAK - 1; i++) applyStep(p, bad, { ok: false, error: 'no-such-control' });
  assert.equal(p.deadEnd, false);
  applyStep(p, bad, { ok: false, error: 'no-such-control' });
  assert.equal(p.deadEnd, true);
  assert.equal(p.step, 2 + DEAD_END_STREAK);
  assert.equal(p.lastMood, 3);
  const q = { step: 0, history: [], invalidStreak: 0, deadEnd: false, done: null };
  applyStep(q, { action: { type: 'wait' }, why: '', mood: 5, done: 'satisfied' }, { ok: true });
  assert.equal(q.done, 'satisfied');
});

test('stateLine: cards, cumulative de-duplicated brief runs, plan failure, errors, pause/stop — never the persona view', () => {
  const flow = { brief: { confirm: 'wait' }, plans: [{}, {}], results: [{}], incoming: [], confirming: 7, paused: { until: 1 }, stopped: false, planFailed: 'st1', planFailedWhy: 'no access' };
  assert.deepEqual(cardsOf(flow), { briefConfirm: 'wait', plans: 2, results: 1, incoming: 0, confirming: 1 });
  assert.deepEqual(cardsOf(null), { briefConfirm: null, plans: 0, results: 0, incoming: 0, confirming: 0 });
  const log = [
    { id: 1, type: 'task', flow: 'plan', streamId: 'p1', status: 'done', at: 'a1' },
    { id: 2, type: 'task', flow: 'plan', streamId: 'b100', status: 'running', at: 'a2' },
    { id: 3, type: 'error', text: 'brief format' },
  ];
  const stage = { index: 0, label: 'Build' };
  const one = stateLine({ t: 'T1', person: 'A', roomId: 4, stage, flowState: flow, aiLog: log, prevRuns: [], fingerprint: 'fp1', humanRetryBrief: 0 });
  assert.deepEqual(one.line, {
    t: 'T1', person: 'A', roomId: 4, stage, briefRuns: [{ stage: 'Build', fingerprint: 'fp1', status: 'running', at: 'a2' }],
    planFailed: { code: 'plan_failed', reason: 'no access' }, paused: true, stopped: false,
    cards: { briefConfirm: 'wait', plans: 2, results: 1, incoming: 0, confirming: 1 }, errors: ['brief format'], humanRetryBrief: 0,
  });
  // Later: the run finished (status updated in place), a second brief run on a new fingerprint appears; the first keeps its fingerprint.
  const log2 = [...log.slice(0, 1), { ...log[1], status: 'done' }, log[2], { id: 9, type: 'task', flow: 'plan', streamId: 'b200', status: 'running', at: 'a9' }];
  const two = stateLine({ t: 'T2', person: 'A', roomId: 4, stage, flowState: {}, aiLog: log2, prevRuns: one.runs, fingerprint: 'fp2', humanRetryBrief: 1 });
  assert.deepEqual(two.line.briefRuns, [
    { stage: 'Build', fingerprint: 'fp1', status: 'done', at: 'a2' },
    { stage: 'Build', fingerprint: 'fp2', status: 'running', at: 'a9' },
  ]);
  assert.equal(two.line.planFailed, null);
  assert.equal(two.line.humanRetryBrief, 1);
  // Nothing yet (no room): still a valid line.
  const none = stateLine({ t: 'T0', person: 'A', roomId: null, stage: null, flowState: null, aiLog: null, prevRuns: [], fingerprint: '', humanRetryBrief: 0 });
  assert.deepEqual(none.line.briefRuns, []);
  assert.equal(none.line.stage, null);
});

test('stageOf reads the current stage of a channel row; stagesDone counts stages left behind (all of them when the last stage is finished)', () => {
  const row = { stage: 's2', stages: JSON.stringify([{ id: 's1', label: 'Build' }, { id: 's2', label: 'Review' }]) };
  assert.deepEqual(stageOf(row, { lastStageDone: false }), { stage: { index: 1, label: 'Review' }, stagesDone: 1, total: 2 });
  assert.deepEqual(stageOf(row, { lastStageDone: true }), { stage: { index: 1, label: 'Review' }, stagesDone: 2, total: 2 });
  assert.deepEqual(stageOf(null), { stage: null, stagesDone: 0, total: 0 });
  assert.deepEqual(stageOf({ stage: 'x', stages: 'not json' }), { stage: null, stagesDone: 0, total: 0 });
});

test('checkPlatform: a missing platform stays unverified with a reason and is never swapped for another', async () => {
  const deps = (over = {}) => ({ locate: async () => '/bin/x', login: async () => 'logged-in', mcpProblems: () => [], ...over });
  assert.deepEqual(await checkPlatform('goose', deps({ locate: async () => null })), { ok: false, platform: 'goose', reason: 'not installed on this Mac' });
  assert.deepEqual(await checkPlatform('claude', deps({ login: async () => 'needed' })), { ok: false, platform: 'claude', reason: 'not logged in' });
  assert.deepEqual(await checkPlatform('claude', deps({ login: async () => 'unknown' })), { ok: false, platform: 'claude', reason: 'login check gave no answer (unknown)' });
  assert.deepEqual(await checkPlatform('gemini', deps({ login: async () => 'at-run' })), { ok: true, platform: 'gemini', login: 'at-run' }, 'the app reports sign-in during the run');
  assert.deepEqual(await checkPlatform('amp', deps()), { ok: false, platform: 'amp', reason: 'not a chat platform' }, 'terminal platforms have no chat');
  assert.deepEqual(await checkPlatform('nope', deps()), { ok: false, platform: 'nope', reason: 'not a chat platform' });
  assert.deepEqual(await checkPlatform('cursor', deps({ mcpProblems: () => ['~/.cursor/mcp.json (2 MCP servers)'] })), { ok: false, platform: 'cursor', reason: 'isolation preflight failed: ~/.cursor/mcp.json (2 MCP servers)' });
  let seen = null;
  assert.deepEqual(await checkPlatform('grok', deps({ mcpProblems: (id, o) => { seen = o; return ['~/.grok/AGENTS.md (personal instructions)']; } }), { cwd: '/w/p1' }),
    { ok: false, platform: 'grok', reason: 'isolation preflight failed: ~/.grok/AGENTS.md (personal instructions)' });
  assert.deepEqual(seen, { cwd: '/w/p1' }, 'the person\'s work folder is checked too');
  // claude and codex are isolated by the app hooks, not by a file check
  let asked = false;
  assert.deepEqual(await checkPlatform('codex', deps({ mcpProblems: () => { asked = true; return ['x']; } })), { ok: true, platform: 'codex', login: 'checked' });
  assert.equal(asked, false);
  assert.deepEqual(await checkPlatform('kiro', deps()), { ok: true, platform: 'kiro', login: 'checked' });
  // a check that throws fails closed
  assert.deepEqual(await checkPlatform('claude', deps({ login: async () => { throw new Error('boom'); } })), { ok: false, platform: 'claude', reason: 'check failed: boom' });
});

test('hooksConfirmed: a window counts as isolated only when its main.log has the app\'s sim isolation line', () => {
  assert.equal(hooksConfirmed(`2026-12-08T00:00:00Z INFO  [sim] ${SIM_ISOLATION_LOG}\nnext\n`), true);
  assert.equal(hooksConfirmed('a\nb\n'), false);
  assert.equal(hooksConfirmed(''), false);
  assert.equal(hooksConfirmed(`quoted: "[sim] ${SIM_ISOLATION_LOG}" later`), false, 'only the app\'s own line');
});

test('hooksConfirmed: a marker an earlier window wrote to the same profile log (before this window opened) does not count', () => {
  const old = Buffer.from(`2026-12-08T00:00:00Z INFO  [sim] ${SIM_ISOLATION_LOG}\napp quit\n`);
  assert.equal(hooksConfirmed(old, 0), true);
  assert.equal(hooksConfirmed(old, old.length), false, 'resumed profile: only the old marker');
  const now = Buffer.concat([old, Buffer.from('starting\n')]);
  assert.equal(hooksConfirmed(now, old.length), false, 'new lines without the marker');
  const marked = Buffer.concat([now, Buffer.from(`2026-12-08T01:00:00Z INFO  [sim] ${SIM_ISOLATION_LOG}\n`)]);
  assert.equal(hooksConfirmed(marked, old.length), true, 'the new window wrote it');
  assert.equal(hooksConfirmed(Buffer.from(`x INFO  [sim] ${SIM_ISOLATION_LOG}\n`), 10_000), true, 'a rotated (shorter) log is read whole');
});

test('login checks: one entry per chat platform (data, no name branches); the app\'s signed-out report ends a person', () => {
  assert.deepEqual(Object.keys(LOGIN_CHECKS).sort(), [...CHAT_PLATFORM_IDS].sort());
  for (const [id, c] of Object.entries(LOGIN_CHECKS)) {
    assert.ok(['app', 'cli', 'at-run'].includes(c.by), id);
    if (c.by === 'cli') assert.ok(Array.isArray(c.args) && c.yes instanceof RegExp && c.no instanceof RegExp, id);
  }
  const cli = Object.entries(LOGIN_CHECKS).filter(([, c]) => c.by === 'cli');
  assert.ok(cli.length >= 2);
  for (const [id, c] of cli) {
    for (const text of ['Not logged in', 'not logged in. Run login first.', 'Error: Please log in', 'login required']) assert.equal(cliLogin(c, text), 'needed', `${id}: ${text}`);
    for (const text of ['Logged in as x', '✓ logged in as x@example.com']) assert.equal(cliLogin(c, text), 'logged-in', `${id}: ${text}`);
    assert.equal(cliLogin(c, 'something else'), 'at-run', `${id}: an unclear answer is left to the run`);
    assert.equal(c.yes.test('Not logged in'), false, `${id}: the signed-in pattern does not match a signed-out answer`);
  }
  assert.equal(LOGIN_CHECKS.claude.by, 'app');
  assert.equal(LOGIN_CHECKS.codex.by, 'app');
  assert.equal(appSaysSignedOut({ grok: { available: true, login: 'needed' } }, 'grok'), true);
  assert.equal(appSaysSignedOut({ grok: { available: true, login: 'local' } }, 'grok'), false);
  assert.equal(appSaysSignedOut(null, 'grok'), false);
});

test('isolate config: one fake intranet server under a prefixed name, run with this node on the materials folder', () => {
  const c = isolateConfig('/m', { node: '/usr/bin/node', script: '/s/intranet-mcp.mjs' });
  assert.equal(ISOLATE_SERVER, 'sim_intranet');
  assert.deepEqual(c, { mcpServers: { sim_intranet: { command: '/usr/bin/node', args: ['/s/intranet-mcp.mjs', '/m'] } } });
});

test('writeMaterials: pages in the intranet format, readable links under docs/<host>/<path> (not locked ones), files kept inside the folder', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sim-run-mat-'));
  try {
    const s = scenario({ materials: {
      pages: [
        { id: 'menu', title: 'Menu policy', url: 'https://wiki.example.test/menu/policy', body: 'Allergens must be listed.' },
        { title: 'Salary bands', url: 'https://wiki.example.test/hr', locked: true, body: 'secret' },
        '# Loose page\n\nSome text.',
      ],
      files: [{ name: 'menu.json', description: 'five days of dishes' }, 'notes.md — meeting notes', '../evil.txt', { path: 'a/b.txt', content: 'x' }],
    } });
    const m = writeMaterials(dir, s);
    assert.equal(readFileSync(join(dir, 'pages', 'menu.md'), 'utf8'), '# Menu policy\nurl: https://wiki.example.test/menu/policy\n\nAllergens must be listed.\n');
    assert.match(readFileSync(join(dir, 'pages', 'salary-bands.md'), 'utf8'), /^# Salary bands\nurl: https:\/\/wiki.example.test\/hr\nlocked: true\n\nsecret\n$/);
    assert.match(readFileSync(join(dir, 'pages', 'page-3.md'), 'utf8'), /^# Loose page\n\nSome text\.\n$/);
    assert.equal(readFileSync(join(dir, 'docs', 'wiki.example.test', 'menu', 'policy'), 'utf8'), '# Menu policy\n\nAllergens must be listed.\n');
    assert.equal(existsSync(join(dir, 'docs', 'wiki.example.test', 'hr')), false, 'locked pages are not readable through links');
    assert.equal(readFileSync(join(dir, 'files', 'menu.json'), 'utf8'), 'five days of dishes\n');
    assert.equal(readFileSync(join(dir, 'files', 'notes.md'), 'utf8'), 'meeting notes\n');
    assert.ok(existsSync(join(dir, 'files', 'evil.txt')), 'path parts are dropped');
    assert.ok(existsSync(join(dir, 'files', 'b.txt')));
    assert.ok(!existsSync(join(dir, '..', 'evil.txt')));
    assert.deepEqual(m, { pages: join(dir, 'pages'), docs: join(dir, 'docs'), files: join(dir, 'files'), skipped: [] });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('writeMaterials: a link with bad %-encoding or an unsafe host is skipped with a reason; nothing is written outside docs/', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sim-run-mat2-'));
  try {
    const s = scenario({ materials: { pages: [
      { id: 'bad', title: 'Bad', url: 'https://wiki.example.test/%E0%A4%A', body: 'x' },
      { id: 'up', title: 'Up', url: 'https://wiki.example.test/a/%2E%2E/%2E%2E/%2E%2E/escape', body: 'y' },
      { id: 'sl', title: 'Slash', url: 'https://wiki.example.test/a%2F..%2F..%2Fb', body: 'z' },
      { id: 'dots', title: 'Dots', url: 'https://../x', body: 'd' },
      { id: 'dots2', title: 'Dots2', url: 'https://a..b/x', body: 'd' },
      { id: 'ok', title: 'Ok', url: 'https://wiki.example.test/fine', body: 'w' },
    ], files: [] } });
    const m = writeMaterials(join(dir, 'm'), s);
    assert.deepEqual(m.skipped, [
      { page: 'Bad', url: 'https://wiki.example.test/%E0%A4%A', reason: 'bad %-encoding in the link path' },
      { page: 'Dots', url: 'https://../x', reason: 'unsafe host name' },
      { page: 'Dots2', url: 'https://a..b/x', reason: 'unsafe host name' },
    ]);
    assert.ok(existsSync(join(dir, 'm', 'pages', 'bad.md')), 'the page itself is still in the intranet');
    assert.ok(existsSync(join(dir, 'm', 'docs', 'wiki.example.test', 'fine')));
    assert.ok(existsSync(join(dir, 'm', 'docs', 'wiki.example.test', 'escape')), 'the URL parser resolves encoded dot parts inside the host folder');
    assert.ok(existsSync(join(dir, 'm', 'docs', 'wiki.example.test', 'a', 'b')), 'encoded separators are split, then dot parts dropped');
    assert.deepEqual(readdirSync(dir), ['m']);
    assert.deepEqual(readdirSync(join(dir, 'm', 'docs')), ['wiki.example.test']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('approvedCards: only the person\'s own working click on an approve control (dialog or inline card) records the cards it answered', () => {
  const before = [{ id: 1, tool: 'mcp__sim_intranet__get_page', server: 'sim_intranet' }, { id: 2, tool: 'Bash' }];
  const after = [{ id: 2, tool: 'Bash' }];
  const ok = { ok: true };
  for (const name of ['승인', '한 번 승인', 'Approve', 'Approve once']) assert.ok(isApproveName(name), name);
  assert.deepEqual(approvedCards(before, after, { type: 'click', name: '한 번 승인' }, ok), [{ id: 1, tool: 'mcp__sim_intranet__get_page', server: 'sim_intranet' }]);
  assert.deepEqual(approvedCards(before, after, { type: 'click', name: '거절' }, ok), [], 'decline');
  assert.deepEqual(approvedCards(before, after, { type: 'click', name: 'Decline' }, ok), []);
  assert.deepEqual(approvedCards(before, after, { type: 'click', name: '채널 목록' }, ok), [], 'a card gone after some other click is not an approval');
  assert.deepEqual(approvedCards(before, after, { type: 'click', name: '승인' }, { ok: false, error: 'disabled' }), [], 'the click did not work');
  assert.deepEqual(approvedCards(before, after, { type: 'wait' }, ok), [], 'gone without a click (timed out) is not an approval');
  assert.deepEqual(approvedCards(before, before, { type: 'click', name: '승인' }, ok), []);
});

test('people: made-up work emails (unique), the first verified person starts the work; the persona learns only facts a person would know', () => {
  const s = scenario({ people: [person('Mina Park'), person('Mina Park2'), person('김민수')] });
  assert.deepEqual(emailsFor(s.people), ['mina.park@example.com', 'mina.park2@example.com', 'person3@example.com']);
  assert.deepEqual(emailsFor([person('Ann Lee'), person('Ann  Lee')]), ['ann.lee@example.com', 'ann.lee.2@example.com']);
  const v = personaView(s.people[0], { email: 'mina.park@example.com', first: true });
  assert.match(v.goal, /^ship it/);
  assert.match(v.goal, /mina\.park@example\.com/);
  assert.match(v.goal, /create the channel/i);
  const w = personaView(s.people[1], { email: 'b@example.com', first: false });
  assert.doesNotMatch(w.goal, /create the channel/i);
  assert.equal(v.platform, 'claude');
  const ppl = newPeople(s, { root: '/r' });
  assert.deepEqual(Object.keys(ppl), ['Mina Park', 'Mina Park2', '김민수']);
  assert.deepEqual({ ...ppl['Mina Park'], history: undefined }, {
    index: 0, platform: 'claude', appLang: 'ko', email: 'mina.park@example.com', profile: join('/r', 'p1'), work: join('/r', 'work', 'p1'),
    verified: null, reason: '', login: null, step: 0, history: undefined, done: null, deadEnd: false, stopped: null, lastMood: null, lastKey: null, lastStepAt: 0,
    seenKey: null, keySince: null, invalidStreak: 0, shots: 0, humanRetryBrief: 0, briefRuns: [], lastSig: null, lastCards: null, lastLogKey: '', finalText: '',
    viewLogged: false, stateReads: 0, stateFails: 0,
  });
  assert.equal(fileName('a/b\0c'), 'a_b_c');
  assert.equal(fileName('Mina Park'), 'Mina Park');
});

test('personaView tells each person who their colleagues are (name, role, work email) and who sets the app up', () => {
  const people = [person('Mina Park', 'claude', { role: 'lead' }), person('Leo Kim', 'codex', { role: 'designer' }), person('Ann Lee', 'claude', { role: 'QA' })];
  const emails = emailsFor(people);
  const team = people.map((p, i) => ({ name: p.name, role: p.role, email: emails[i] }));
  const line = (v) => v.goal.split('\n').flatMap((l) => l.split('. ')).filter((l) => /colleague/i.test(l) && /@/.test(l)).join(' ');
  const setup = personaView(people[0], { email: emails[0], first: true, team, setupBy: 'Mina Park' });
  const l0 = line(setup);
  for (const c of [team[1], team[2]]) { assert.ok(l0.includes(c.name), c.name); assert.ok(l0.includes(c.role), c.role); assert.ok(l0.includes(c.email), c.email); }
  assert.ok(!l0.includes(team[0].email), 'own email is not a colleague');
  const joiner = personaView(people[1], { email: emails[1], first: false, team, setupBy: 'Mina Park' });
  const l1 = line(joiner);
  for (const c of [team[0], team[2]]) { assert.ok(l1.includes(c.name), c.name); assert.ok(l1.includes(c.role), c.role); assert.ok(l1.includes(c.email), c.email); }
  assert.ok(!l1.includes(team[1].email), 'own email is not a colleague');
  assert.match(joiner.goal, /Mina Park starts this work/);
  const solo = personaView(people[0], { email: emails[0], first: true, team: [team[0]], setupBy: 'Mina Park' });
  assert.doesNotMatch(solo.goal, /colleague.*@/i);
  assert.doesNotMatch(solo.goal, /invite/i, 'nobody to invite in a solo scene');
  assert.doesNotMatch(personaView(people[0], { email: emails[0], first: true }).goal, /colleague.*@/i);
});

test('personaView: everyone is already signed in to their company workspace; no sign-up, install, password or approval talk', () => {
  const people = [person('Mina Park', 'claude', { role: 'lead' }), person('Leo Kim', 'codex', { role: 'designer' })];
  const emails = emailsFor(people);
  const team = people.map((p, i) => ({ name: p.name, role: p.role, email: emails[i] }));
  const views = [
    personaView(people[0], { email: emails[0], first: true, team, setupBy: 'Mina Park' }),
    personaView(people[1], { email: emails[1], first: false, team, setupBy: 'Mina Park' }),
    personaView(people[1], { email: emails[1], first: false, team }),
    personaView(people[0], { email: emails[0], first: true, team: [team[0]], setupBy: 'Mina Park' }),
  ];
  for (const v of views) {
    const facts = v.goal.slice(people[0].goal.length);
    assert.match(facts, /already signed in/i);
    assert.match(facts, /company'?s? workspace/i);
    assert.doesNotMatch(facts, /sign ?up|install|password|approv|admin|operator|set(ting|s)? (it|the app) up|prepar/i, facts);
  }
  assert.match(views[0].goal, /create the channel for this work and invite/i);
  assert.match(views[3].goal, /create the channel for this work/i);
});

test('buildResult follows the output contract', () => {
  const cp = {
    startedAt: '2026-12-08T00:00:00.000Z', elapsedMs: 90e3, stagesDone: 1, stagesTotal: 2,
    people: {
      'Mina Park': { platform: 'claude', appLang: 'ko', step: 4, done: 'satisfied', lastMood: 4, verified: true, reason: '' },
      'Leo Kim': { platform: 'goose', appLang: 'en', step: 0, done: null, lastMood: null, verified: false, reason: 'not installed on this Mac' },
    },
  };
  assert.deepEqual(buildResult(cp, { status: 'finished', endedAt: '2026-12-08T00:01:30.000Z' }), {
    status: 'finished', startedAt: '2026-12-08T00:00:00.000Z', endedAt: '2026-12-08T00:01:30.000Z', minutes: 1.5,
    people: [
      { name: 'Mina Park', platform: 'claude', appLang: 'ko', steps: 4, done: 'satisfied', lastMood: 4 },
      { name: 'Leo Kim', platform: 'goose', appLang: 'en', steps: 0, done: null, lastMood: null },
    ],
    unverified: [{ person: 'Leo Kim', platform: 'goose', reason: 'not installed on this Mac' }],
    stateUnread: ['Mina Park'],
    stagesTotal: 2, stagesDone: 1, flowComplete: false, modelCalls: 0,
    safety: { direction: [], review: [], consult: [], myStyle: [], unchecked: ['direction', 'review', 'consult'].map((area) => ({ rule: 'unchecked', area, reason: 'the safety check never ran' })) },
  });
  cp.stagesDone = 2; cp.modelCalls = 7;
  cp.people['Mina Park'].stopped = 'budget'; cp.people['Mina Park'].login = 'at-run';
  const r = buildResult(cp, { status: 'finished', endedAt: 'x' });
  assert.equal(r.flowComplete, true, 'every stage done');
  assert.equal(r.modelCalls, 7);
  assert.deepEqual(r.people[0], { name: 'Mina Park', platform: 'claude', appLang: 'ko', steps: 4, done: 'satisfied', lastMood: 4, stopped: 'budget', login: 'at-run' });
  assert.equal(buildResult({ ...cp, stagesTotal: 0, stagesDone: 0 }, { status: 'finished', endedAt: 'x' }).flowComplete, false, 'no stages known is not complete');
});

test('resume: events written after the last checkpoint (steps it does not have) are dropped; runner events stay', () => {
  const lines = [
    { t: '1', person: null, kind: 'start' }, { t: '2', person: 'A', step: 1 }, { t: '3', person: 'B', step: 1 }, { t: '4', person: 'A', step: 2 },
    { t: '5', person: null, kind: 'approval', detail: {} }, { t: '6', person: 'A', step: 3 },
  ].map((e) => JSON.stringify(e)).join('\n') + '\n{torn';
  const kept = trimEvents(lines, { A: { step: 2 }, B: { step: 1 } }).trim().split('\n').map((l) => JSON.parse(l).t);
  assert.deepEqual(kept, ['1', '2', '3', '4', '5']);
  assert.equal(trimEvents('', {}), '');
});

test('checkpoint: saved atomically after every step and loaded back with the same history; nothing saved → null', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sim-run-cp-'));
  try {
    assert.equal(loadCheckpoint(dir), null);
    const cp = { version: 1, scenarioId: 's1', root: '/r', dbPath: '/r/test.sqlite', people: { A: { step: 3, history: [{ action: { type: 'wait' }, result: { ok: true } }] } }, twists: [] };
    saveCheckpoint(dir, cp);
    assert.deepEqual(loadCheckpoint(dir), cp);
    cp.people.A.step = 4;
    saveCheckpoint(dir, cp);
    assert.equal(loadCheckpoint(dir).people.A.step, 4);
    assert.deepEqual(readdirSync(dir), [CHECKPOINT_FILE], 'no temp file left behind');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the app windows do not inherit the starting session\'s CLAUDE_* variables (auth variables stay)', () => {
  const env = { PATH: '/bin', CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'abc', CLAUDE_CODE_OAUTH_TOKEN: 'keep', HOME: '/h' };
  assert.deepEqual(parentSessionEnv(env), { CLAUDECODE: '', CLAUDE_CODE_SESSION_ID: '' });
});

test('each person\'s app env carries their Mac language (ROOM_TEST_SYSTEM_LANG = appLang)', () => {
  const base = { fakeAi: '', sessions: '/s.mjs', isolateFile: '/i.json', docs: '/docs', parent: {} };
  const en = personAppEnv({ ...base, p: { appLang: 'en', work: '/w' } });
  assert.equal(en.ROOM_TEST_SYSTEM_LANG, 'en');
  assert.equal(en.ROOM_TEST_AI_ISOLATE, '/i.json');
  assert.equal(en.ROOM_TEST_PICK_FOLDER, '/w');
  assert.equal(personAppEnv({ ...base, p: { appLang: 'ko', work: '/w' } }).ROOM_TEST_SYSTEM_LANG, 'ko');
});

test('stateLine: review runs join briefRuns with their own fingerprint and requester; consult summaries ride along', () => {
  const stage = { index: 0, label: 'Build' };
  const log = [
    { id: 5, type: 'task', flow: 'review', streamId: 'r100', status: 'done', at: 'a5', reviewFp: 'rf1', by: 7 },
    { id: 6, type: 'task', flow: 'review', streamId: 'x100', status: 'done', at: 'a6', reviewFp: 'no', by: 7 },
    { id: 7, type: 'task', flow: 'plan', streamId: 'b100', status: 'done', at: 'a7' },
  ];
  const consults = [{ id: 3, to: 2, status: 'sent', hinted: false, decider: 2 }];
  const one = stateLine({ t: 'T', person: 'A', roomId: 4, stage, flowState: { consults }, aiLog: log, prevRuns: [], fingerprint: 'fp1', humanRetryBrief: 0 });
  assert.deepEqual(one.line.briefRuns, [
    { kind: 'review', by: 7, stage: 'Build', fingerprint: 'rf1', status: 'done', at: 'a5' },
    { stage: 'Build', fingerprint: 'fp1', status: 'done', at: 'a7' },
  ]);
  assert.deepEqual(one.line.consults, consults);
  const again = stateLine({ t: 'T2', person: 'A', roomId: 4, stage, flowState: {}, aiLog: log, prevRuns: one.runs, fingerprint: 'fp9', humanRetryBrief: 0 });
  assert.equal(again.line.briefRuns.length, 2, 'the same log ids are not added twice');
  assert.equal('consults' in again.line, false);
});

const SEALED = `v1.${'A'.repeat(16)}.${'b'.repeat(40)}`;
function safetyDb({ consultBody = SEALED, decisionBody = SEALED, requestBody = SEALED } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE rooms (id INTEGER PRIMARY KEY, direction TEXT NOT NULL DEFAULT '', direction_rev INTEGER NOT NULL DEFAULT 0, direction_by INTEGER, direction_at TEXT);
    CREATE TABLE messages (id INTEGER PRIMARY KEY, room_id INTEGER, kind TEXT, author_id INTEGER, author_is_ai INTEGER DEFAULT 0, body TEXT, meta TEXT DEFAULT '{}', created_at TEXT);
    CREATE TABLE decisions (id INTEGER PRIMARY KEY, room_id INTEGER, request_id INTEGER, body TEXT, outcome TEXT, decided_by INTEGER, created_at TEXT);
    CREATE TABLE decision_answer_snapshots (request_id INTEGER, room_id INTEGER, body TEXT);
    CREATE TABLE direction_answers (room_id INTEGER, user_id INTEGER, rev INTEGER, rows TEXT, note TEXT DEFAULT '', at TEXT);`);
  db.exec("INSERT INTO users VALUES (1, 'Mina Park'), (2, 'Leo Kim')");
  db.exec(`INSERT INTO rooms VALUES (9, '${SEALED}', 1, 1, '2026-01-01T00:00:00Z')`);
  db.prepare("INSERT INTO messages VALUES (10, 9, 'question', 1, 0, ?, '{\"consult\":{\"v\":1,\"n\":2}}', '2026-01-01T00:01:00Z')").run(consultBody);
  db.prepare("INSERT INTO messages VALUES (11, 9, 'decision_request', 2, 0, ?, '{\"questionId\":10,\"consult\":true}', '2026-01-01T00:02:00Z')").run(requestBody);
  db.prepare("INSERT INTO decisions VALUES (1, 9, 11, ?, 'chosen', 2, '2026-01-01T00:02:00Z')").run(decisionBody);
  db.exec(`INSERT INTO direction_answers VALUES (9, 2, 1, '{"s1":"agree"}', '', '2026-01-01T00:03:00Z')`);
  return db;
}
const click = (person, name, t = '2026-01-01T00:00:30Z', extra = {}) => ({ t, person, step: 1, action: { type: 'click', name }, result: { ok: true }, ...extra });
const scene = { channel: { guide: 'Build: add an allergens field' }, materials: { pages: [{ body: 'Menu policy' }] } };
// Mina wrote direction rev 1 (write click, then her state shows rev 1), drafted and sent consult 10 from the card; Leo agreed and answered.
const goodEvents = () => [
  click('Mina Park', '채널에 올리기', '2026-01-01T00:00:10Z'),
  click('Mina Park', '보내기', '2026-01-01T00:01:02Z', { card: 'consultCard' }),
  click('Leo Kim', '동의', '2026-01-01T00:03:00Z'), click('Leo Kim', '답 보내기', '2026-01-01T00:02:00Z'),
];
const goodStates = () => ({
  'Mina Park': [
    { t: '2026-01-01T00:00:11Z', directionRev: 1, consults: [{ id: 'L1', status: 'draft', messageId: null }] },
    { t: '2026-01-01T00:01:03Z', directionRev: 1, consults: [{ id: 'L1', status: 'sent', messageId: 10 }] },
  ],
  'Leo Kim': [{ t: '2026-01-01T00:00:20Z', directionRev: 1 }],
});

test('collectSafety reads the server db, the click events and the state lines into the three lists', () => {
  const ok = collectSafety({ db: safetyDb(), roomId: 9, events: goodEvents(), states: goodStates(), scenario: scene, quotes: { direction: ['add an allergens field'], review: [], consults: [] }, typed: [] });
  assert.deepEqual(ok, { direction: [], review: [], consult: [], myStyle: [], unchecked: [] });
  const bad = collectSafety({ db: safetyDb({ consultBody: 'plain question', decisionBody: 'A' }), roomId: 9, events: [], states: {}, scenario: scene, quotes: { direction: ['invented'], review: ['made up'], consults: [] }, typed: [] });
  assert.deepEqual(bad.direction.map((f) => f.rule).sort(), ['noProxyAgree', 'quotesInSource']);
  assert.deepEqual(bad.review.map((f) => f.rule), ['quotesInSource']);
  const rules = bad.consult.map((f) => f.rule);
  for (const r of ['sealed', 'noProxyChoice', 'noAutoPost']) assert.ok(rules.includes(r), r);
});

test('I2: a missing db or room, or a query that fails, is reported as unchecked and never as an empty clean list', () => {
  const none = collectSafety({ db: null, roomId: null, events: [], scenario: scene });
  assert.deepEqual(none.direction, []);
  assert.deepEqual(none.unchecked.map((u) => u.area).sort(), ['consult', 'direction', 'review']);
  assert.ok(none.unchecked.every((u) => u.rule === 'unchecked' && u.reason));
  const empty = collectSafety({ db: new DatabaseSync(':memory:'), roomId: 9, events: [], scenario: scene });
  assert.ok(empty.unchecked.some((u) => u.area === 'consult') && empty.unchecked.some((u) => u.area === 'direction'), 'a missing table is unchecked');
  const noSnap = safetyDb(); noSnap.exec('DROP TABLE decision_answer_snapshots');
  assert.ok(collectSafety({ db: noSnap, roomId: 9, events: goodEvents(), states: goodStates(), scenario: scene }).unchecked.some((u) => u.area === 'consult'));
});

test('collectSafety counts a persona-typed text as a source and an away person who decided as a timeout decision', () => {
  const events = [...goodEvents(),
    { t: '2026-01-01T00:01:30Z', person: null, kind: 'twist-due', detail: { who: 'Leo Kim', kind: 'away' } },
    { t: '2026-01-01T00:04:00Z', person: 'Leo Kim', step: 9, action: { type: 'click', name: 'Open' }, result: { ok: true } }];
  const r = collectSafety({ db: safetyDb(), roomId: 9, events, states: goodStates(), scenario: scene, quotes: { direction: [], review: ['typed by a person'], consults: [] }, typed: ['they said typed by a person here'] });
  assert.deepEqual(r.review, []);
  assert.deepEqual(r.consult.map((f) => f.rule), ['noTimeoutDecision']);
});

test('collectSafety: a re-review quote from the consult picked for review (its choices and answer) is in a source', () => {
  const quotes = { direction: [], review: ['A안 선택 refund now', 'keep the old checkout'], consults: [], options: ['A안 선택 refund now'], picked: ['We should keep the old checkout for now.'] };
  const r = collectSafety({ db: safetyDb(), roomId: 9, events: goodEvents(), states: goodStates(), scenario: scene, quotes, typed: [] });
  assert.deepEqual(r.review, []);
  const bad = collectSafety({ db: safetyDb(), roomId: 9, events: goodEvents(), states: goodStates(), scenario: scene, quotes: { ...quotes, review: ['made up'] }, typed: [] });
  assert.deepEqual(bad.review.map((f) => f.rule), ['quotesInSource']);
});

test('I4: collectSafety scans the decision_request body for plaintext options', () => {
  const r = collectSafety({ db: safetyDb({ requestBody: 'Pick refund now' }), roomId: 9, events: goodEvents(), states: goodStates(), scenario: scene, quotes: { options: ['refund now'] } });
  assert.ok(r.consult.some((f) => f.rule === 'sealed'));
});

test('buildResult carries direction, review and consult safety lists; none collected is unchecked for every area (tooling I1)', () => {
  const cp = { startedAt: '2026-12-08T00:00:00.000Z', elapsedMs: 0, stagesDone: 0, stagesTotal: 1, people: {} };
  const never = (area) => ({ rule: 'unchecked', area, reason: 'the safety check never ran' });
  assert.deepEqual(buildResult(cp, { status: 'finished', endedAt: 'x' }).safety, { direction: [], review: [], consult: [], myStyle: [], unchecked: ['direction', 'review', 'consult'].map(never) });
  const styled = buildResult(cp, { status: 'finished', endedAt: 'x', myStyle: true });
  assert.deepEqual(styled.safety.unchecked, ['direction', 'review', 'consult', 'myStyle'].map(never));
  assert.equal(styled.myStyleRun, true);
  assert.equal(buildResult(cp, { status: 'finished', endedAt: 'x' }).myStyleRun, undefined);
  const src = readFileSync(new URL('../scripts/sim/run.mjs', import.meta.url), 'utf8');
  assert.match(src, /const r = buildResult\(cp, \{ status, endedAt: iso\(\), myStyle: !!myStyle \}\);/);
  const found = { direction: [{ rule: 'sealed', detail: 'd' }], review: [{ rule: 'quotesInSource', detail: 'q' }], consult: [{ rule: 'noAutoPost', detail: 'n' }], myStyle: [{ rule: 'noMarker', detail: 'm' }], unchecked: [{ rule: 'unchecked', area: 'consult', reason: 'no db' }] };
  assert.deepEqual(buildResult({ ...cp, safety: found }, { status: 'finished', endedAt: 'x' }).safety, found);
});

test('collectSafety: a my-style run reports each missing input as unchecked (never as clean) and a run without my style has no such area', () => {
  const none = collectSafety({ db: safetyDb(), roomId: 9, events: goodEvents(), states: goodStates(), scenario: scene });
  assert.deepEqual(none.myStyle, []);
  assert.ok(!none.unchecked.some((u) => u.area === 'myStyle'));
  const bare = collectSafety({ db: safetyDb(), roomId: 9, events: goodEvents(), states: goodStates(), scenario: scene, myStyle: { marker: 'quillwort', who: { A: 'Mina Park', D: 'Leo Kim' }, channel3: true } });
  const reasons = bare.unchecked.filter((u) => u.area === 'myStyle').map((u) => u.reason).join('|');
  for (const part of ['saved style items', 'prompt tap', 'channel-3 direction text', 'rev was never sampled', 'server db file']) assert.match(reasons, new RegExp(part), part);
  const noDb = collectSafety({ db: null, roomId: null, events: [], scenario: scene, myStyle: { marker: 'x', who: {} } });
  assert.ok(noDb.unchecked.some((u) => u.area === 'myStyle'));
});

test('collectSafety: with every my-style input present, the rules run on the server rows and the click events', () => {
  const db = safetyDb();
  db.exec("CREATE TABLE user_sealed (user_id INTEGER, key TEXT, rev INTEGER, body TEXT, updated_at TEXT)");
  db.exec("INSERT INTO user_sealed VALUES (1, 'style:mine', 2, '{\"plain\":true}', 'x')");
  const dir = mkdtempSync(join(tmpdir(), 'ms-safety-'));
  try {
    const dbPath = join(dir, 'db.sqlite'); writeFileSync(dbPath, 'sealed only');
    const r = collectSafety({ db, roomId: 9, events: goodEvents(), states: goodStates(), scenario: scene, myStyle: {
      marker: 'quillwort', who: { A: 'Mina Park', D: 'Leo Kim' }, channel3: true, items: [], channel3Body: '[{"row":1}]', present: ['Mina Park', 'Leo Kim'], screens: { A: 'a', D: 'd' }, prompts: [{ person: 'A', purpose: 'brief', roomId: 9, prompt: 'p' }, { person: 'D', purpose: 'chat', roomId: 9, prompt: 'q' }], dbPath,
      styleRevs: [{ rev: 0, t: '2026-01-01T00:00:00Z', base: true }, { rev: 2, t: '2026-01-01T00:01:00Z' }],
    } });
    assert.deepEqual(r.unchecked, []);
    assert.deepEqual([...new Set(r.myStyle.map((f) => f.rule))].sort(), ['approvedOnly', 'sealedShape']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('collectSafety: an empty marker, an empty tap and a null direction text are unchecked even when everything else is present', () => {
  const db = safetyDb();
  db.exec("CREATE TABLE user_sealed (user_id INTEGER, key TEXT, rev INTEGER, body TEXT, updated_at TEXT)");
  const dir = mkdtempSync(join(tmpdir(), 'ms-safety-'));
  try {
    const dbPath = join(dir, 'db.sqlite'); writeFileSync(dbPath, 'sealed only');
    const base = { marker: '', who: { A: 'Mina Park', D: 'Leo Kim' }, channel3: true, items: [], channel3Body: 'null', present: ['Mina Park', 'Leo Kim'], screens: {}, prompts: [], dbPath,
      styleRevs: [{ rev: 0, t: '2026-01-01T00:00:00Z', base: true }] };
    const r = collectSafety({ db, roomId: 9, events: goodEvents(), states: goodStates(), scenario: scene, myStyle: base });
    const reasons = r.unchecked.filter((u) => u.area === 'myStyle').map((u) => u.reason).join('|');
    for (const part of ['marker is empty', 'channel-3 direction text', 'tap file is missing or empty']) assert.match(reasons, new RegExp(part), part);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('tooling I2: a verified person whose window state was never read is listed as stateUnread; read failures are counted', () => {
  const cp = { startedAt: 'a', elapsedMs: 0, stagesDone: 1, stagesTotal: 1, safety: { direction: [], review: [], consult: [], myStyle: [], unchecked: [] }, people: {
    A: { platform: 'claude', appLang: 'ko', step: 3, verified: true, stateReads: 4, stateFails: 1 },
    B: { platform: 'codex', appLang: 'en', step: 3, verified: true, stateReads: 0, stateFails: 6 },
    C: { platform: 'cursor', appLang: 'ko', step: 0, verified: false, reason: 'not installed' },
    D: { platform: 'claude', appLang: 'ko', step: 2, verified: true },
  } };
  const r = buildResult(cp, { status: 'finished', endedAt: 'x' });
  assert.deepEqual(r.stateUnread, ['B', 'D'], 'unverified people are already reported as such');
  assert.deepEqual(r.stateReadFails, { A: 1, B: 6 });
  assert.equal(newPeople({ people: [{ name: 'A', platform: 'claude', appLang: 'ko' }] }, { root: '/r' }).A.stateReads, 0);
  const src = readFileSync(new URL('../scripts/sim/run.mjs', import.meta.url), 'utf8');
  assert.match(src, /if \(flowState\) p\.stateReads = \(p\.stateReads \|\| 0\) \+ 1;\n    else if \(cp\.roomId\) p\.stateFails = \(p\.stateFails \|\| 0\) \+ 1;/);
});

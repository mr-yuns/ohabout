// Flow simulator runner (scripts/sim/run.mjs, checkpoint.mjs): pure logic only. No app window, server or AI is started.
// The real-window run lives in test/sim/run.test.mjs (outside npm test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  parseArgs, twistDue, updateTwists, dueTwistsFor, carryTwists, shouldStep, applyStep, stateLine, cardsOf,
  checkPlatform, buildResult, isolateConfig, writeMaterials, approvedCards, personaView, emailsFor, hooksConfirmed,
  stageOf, newPeople, fileName, parentSessionEnv, DEAD_END_STREAK, ISOLATE_SERVER,
} from '../scripts/sim/run.mjs';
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
  assert.deepEqual(await checkPlatform('claude', deps({ login: async () => 'unknown' })), { ok: false, platform: 'claude', reason: 'login status unknown' });
  assert.deepEqual(await checkPlatform('cursor', deps({ mcpProblems: () => ['~/.cursor/mcp.json (2 MCP servers)'] })), { ok: false, platform: 'cursor', reason: 'isolation preflight failed: ~/.cursor/mcp.json (2 MCP servers)' });
  let seen = null;
  assert.deepEqual(await checkPlatform('grok', deps({ mcpProblems: (id, o) => { seen = o; return ['~/.grok/AGENTS.md (personal instructions)']; } }), { cwd: '/w/p1' }),
    { ok: false, platform: 'grok', reason: 'isolation preflight failed: ~/.grok/AGENTS.md (personal instructions)' });
  assert.deepEqual(seen, { cwd: '/w/p1' }, 'the person\'s work folder is checked too');
  // claude and codex are isolated by the app hooks, not by a file check
  let asked = false;
  assert.deepEqual(await checkPlatform('codex', deps({ mcpProblems: () => { asked = true; return ['x']; } })), { ok: true, platform: 'codex' });
  assert.equal(asked, false);
  assert.deepEqual(await checkPlatform('kiro', deps()), { ok: true, platform: 'kiro' });
  // a check that throws fails closed
  assert.deepEqual(await checkPlatform('claude', deps({ login: async () => { throw new Error('boom'); } })), { ok: false, platform: 'claude', reason: 'check failed: boom' });
});

test('hooksConfirmed: a window counts as isolated only when its main.log has the app\'s sim isolation line', () => {
  assert.equal(hooksConfirmed(`2026-12-08T00:00:00Z INFO  [sim] ${SIM_ISOLATION_LOG}\nnext\n`), true);
  assert.equal(hooksConfirmed('a\nb\n'), false);
  assert.equal(hooksConfirmed(''), false);
  assert.equal(hooksConfirmed(`quoted: "[sim] ${SIM_ISOLATION_LOG}" later`), false, 'only the app\'s own line');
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
    assert.deepEqual(m, { pages: join(dir, 'pages'), docs: join(dir, 'docs'), files: join(dir, 'files') });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('approvedCards: approvals the persona answered with anything but decline/close are recorded with the tool name', () => {
  const before = [{ id: 1, tool: 'mcp__sim_intranet__get_page', server: 'sim_intranet' }, { id: 2, tool: 'Bash' }];
  const after = [{ id: 2, tool: 'Bash' }];
  assert.deepEqual(approvedCards(before, after, { type: 'click', name: '허용' }), [{ id: 1, tool: 'mcp__sim_intranet__get_page', server: 'sim_intranet' }]);
  assert.deepEqual(approvedCards(before, after, { type: 'click', name: '거절' }), [], 'decline');
  assert.deepEqual(approvedCards(before, after, { type: 'click', name: 'Decline' }), []);
  assert.deepEqual(approvedCards(before, after, { type: 'click', name: '닫기' }), [], 'close');
  assert.deepEqual(approvedCards(before, after, { type: 'wait' }), [], 'gone without a click (timed out) is not an approval');
  assert.deepEqual(approvedCards(before, before, { type: 'click', name: '허용' }), []);
});

test('people: made-up work emails (unique), the first verified person sets the app up; the persona learns only facts a person would know', () => {
  const s = scenario({ people: [person('Mina Park'), person('Mina Park2'), person('김민수')] });
  assert.deepEqual(emailsFor(s.people), ['mina.park@example.com', 'mina.park2@example.com', 'person3@example.com']);
  assert.deepEqual(emailsFor([person('Ann Lee'), person('Ann  Lee')]), ['ann.lee@example.com', 'ann.lee.2@example.com']);
  const v = personaView(s.people[0], { email: 'mina.park@example.com', first: true });
  assert.match(v.goal, /^ship it/);
  assert.match(v.goal, /mina\.park@example\.com/);
  assert.match(v.goal, /set .*up/i);
  const w = personaView(s.people[1], { email: 'b@example.com', first: false });
  assert.doesNotMatch(w.goal, /set .*up/i);
  assert.equal(v.platform, 'claude');
  const ppl = newPeople(s, { root: '/r' });
  assert.deepEqual(Object.keys(ppl), ['Mina Park', 'Mina Park2', '김민수']);
  assert.deepEqual({ ...ppl['Mina Park'], history: undefined }, {
    index: 0, platform: 'claude', appLang: 'ko', email: 'mina.park@example.com', profile: join('/r', 'p1'), work: join('/r', 'work', 'p1'),
    verified: null, reason: '', step: 0, history: undefined, done: null, deadEnd: false, lastMood: null, lastKey: null, lastStepAt: 0,
    invalidStreak: 0, shots: 0, humanRetryBrief: 0, briefRuns: [], lastSig: null, lastCards: null, lastLogKey: '', finalText: '',
  });
  assert.equal(fileName('a/b\0c'), 'a_b_c');
  assert.equal(fileName('Mina Park'), 'Mina Park');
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
    stagesTotal: 2, stagesDone: 1,
  });
});

test('checkpoint: saved atomically after every round and loaded back with the same history; nothing saved → null', () => {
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

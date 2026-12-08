#!/usr/bin/env node
// Flow simulator: scenario runner.
//   node app/scripts/sim/run.mjs --scenario <file> --out <folder> [--resume] [--persona-model <model>]
//
// One temp room server, one real Electron window per person (each with that person's own AI platform, the scenario's app language,
// and the dev-only sim hooks: isolate = only the fake intranet MCP, channel links read from the scenario materials, short flow waits).
// Persona AIs (model.mjs, safe mode, no tools; default opus) drive the windows step by step through screen actions only (screen.mjs);
// sign-up, the workspace and the channel (first-time flow setup included) are made by the personas on screen. The runner never clicks for a
// person and never approves anything: an approval card is the persona's call, like a person's. What the app did is read by the runner alone
// (flowState/aiLog through the window bridge, the server db) and written for metrics, never shown to the personas.
// Output (see .superpowers run-output-contract.md): scenario.json, events.jsonl, state/<person>.jsonl, shots/<person>-<n>.png,
// final/<person>.txt, result.json, plus checkpoint.json (resume), materials/ (the fake intranet, link docs, files) and run/ (server db, profiles).
// Before the first step each person's platform must be installed, logged in (the app's own status checks; token values are never read) and
// pass the isolation preflight; otherwise the person is recorded as unverified with the reason, and the platform is never swapped.
import { createHash } from 'node:crypto';
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { homedir } from 'node:os';
import { validateScenario } from './scenario.mjs';
import { readScreen, act, screenKey } from './screen.mjs';
import { personaStep as realPersonaStep } from './persona.mjs';
import { saveCheckpoint, loadCheckpoint } from './checkpoint.mjs';
import { childEnv } from './model.mjs';
import { acpMcpProblems, readSimHooks, simIsolationLogged, FLOW_FAST_SERVER } from '../../electron/simHooks.mjs';
import { PACKS } from '../../core/i18n/packs.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const INTRANET = join(here, 'intranet-mcp.mjs');
const run = promisify(execFile);

export const ISOLATE_SERVER = 'sim_intranet'; // prefixed so it cannot collide with (and get merged into) a person's own server names
export const EMAIL_DOMAIN = 'example.com';
export const DEAD_END_STREAK = 3; // invalid refs in a row that end a person
export const TWIST_STEP_CAP = 12; // steps a due twist stays listed before it counts as missed
export const WAIT_MS = 45e3; // a person with an unchanged screen gets a step after this long anyway
const NATIVE = new Set(['claude', 'codex']); // isolated by the app hooks; every other chat platform is ACP

const iso = () => new Date().toISOString();
const msg = (e) => String(e?.message || e);

// Labels from the app's own dictionaries (ko and en), so the runner recognizes controls by the names a person sees.
const label = (lang, key) => key.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), PACKS[lang]?.dict);
const labels = (...keys) => new Set(['ko', 'en'].flatMap((l) => keys.map((k) => label(l, k))).filter((x) => typeof x === 'string'));
const RECHECK = labels('flow.panel.stage.recheck');
const NOT_APPROVE = labels('chat.approval.decline', 'chat.approval.dontShare', 'common.close', 'common.cancel');

// ── pure parts

export function parseArgs(argv) {
  const o = { scenario: '', out: '', resume: false, personaModel: 'opus' };
  const value = (i, flag) => { const v = argv[i + 1]; if (!v || v.startsWith('--')) throw new Error(`${flag} needs a value`); return v; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--scenario') o.scenario = value(i++, a);
    else if (a === '--out') o.out = value(i++, a);
    else if (a === '--persona-model') o.personaModel = value(i++, a);
    else if (a === '--resume') o.resume = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  if (!o.scenario) throw new Error('--scenario <file> is required');
  if (!o.out) throw new Error('--out <folder> is required');
  return o;
}

/** after-stage:N → N stages are done; after-minutes:M → M minutes of run time have passed. */
export function twistDue(twist, { stagesDone = 0, minutes = 0 } = {}) {
  const m = /^after-(stage|minutes):(\d+)$/.exec(String(twist?.at || ''));
  if (!m) return false;
  return m[1] === 'stage' ? stagesDone >= Number(m[2]) : minutes >= Number(m[2]);
}

/** Marks pending twists that came due (once) and returns them. */
export function updateTwists(twists, { stagesDone, minutes, t }) {
  const out = [];
  for (const tw of twists || []) {
    if (tw.status !== 'pending' || !twistDue(tw, { stagesDone, minutes })) continue;
    tw.status = 'due'; tw.dueAt = t; tw.steps = 0;
    out.push(tw);
  }
  return out;
}

/** What the persona is told is happening now: kind and content of the twists due for that person. */
export const dueTwistsFor = (twists, who) => (twists || []).filter((x) => x.status === 'due' && x.who === who).map((x) => ({ kind: x.kind, content: x.content }));

const CARRY = new Set(['send', 'attach', 'fill']);
/** After a step of `who`: due twists carried out by it become done (returned). 'away' is carried by being seen once; others by a working send/attach/fill. */
export function carryTwists(twists, who, action, result) {
  const done = [];
  for (const tw of twists || []) {
    if (tw.status !== 'due' || tw.who !== who) continue;
    tw.steps = (tw.steps || 0) + 1;
    if (tw.kind === 'away' || (CARRY.has(action?.type) && result?.ok)) { tw.status = 'done'; done.push(tw); } else if (tw.steps >= TWIST_STEP_CAP) tw.status = 'missed';
  }
  return done;
}

/** Whether a person gets a step this round: the screen changed, a twist is waiting, or they have been waiting long enough. */
export function shouldStep(p, { key, now, waitMs = WAIT_MS, twists = [] }) {
  if (p.done || p.deadEnd) return false;
  if (key !== p.lastKey) return true;
  if (twists.length) return true;
  return now - (p.lastStepAt || 0) >= waitMs;
}

/** Records one persona step on the person (history entry {action, chosen?, result, invalidRef?, badRefs?}); three invalid refs in a row = dead end. */
export function applyStep(p, res, result) {
  p.step += 1;
  const entry = { action: res.action, ...(res.chosen ? { chosen: res.chosen } : {}), result, ...(res.invalidRef ? { invalidRef: true, badRefs: res.badRefs || [] } : {}) };
  p.history.push(entry);
  p.invalidStreak = res.invalidRef ? (p.invalidStreak || 0) + 1 : 0;
  if (p.invalidStreak >= DEAD_END_STREAK) p.deadEnd = true;
  if (res.done) p.done = res.done;
  if (Number.isInteger(res.mood)) p.lastMood = res.mood;
  return entry;
}

const count = (v) => (Array.isArray(v) ? v.length : Number(v) || 0);
/** Cards waiting for the person, from flowState. */
export function cardsOf(f) {
  return { briefConfirm: f?.brief?.confirm === 'wait' ? 'wait' : null, plans: count(f?.plans), results: count(f?.results), incoming: count(f?.incoming), confirming: f?.confirming != null && f?.confirming !== false ? 1 : 0 };
}

const isBriefRun = (e) => e?.type === 'task' && e.flow === 'plan' && /^b/.test(String(e.streamId || ''));
/**
 * One state line (runner-only) from flowState and aiLog. Brief runs accumulate by log id (prevRuns, with the stage and fingerprint they
 * were first seen under); their status follows the log. Returns { line, runs } (runs = the cumulative list to keep for the next call).
 */
export function stateLine({ t, person, roomId, stage, flowState, aiLog, prevRuns = [], fingerprint = '', humanRetryBrief = 0 }) {
  const runs = prevRuns.map((r) => ({ ...r }));
  for (const e of aiLog || []) {
    if (!isBriefRun(e)) continue;
    const had = runs.find((r) => r.id === e.id);
    if (had) had.status = String(e.status || '');
    else runs.push({ id: e.id, stage: stage?.label ?? null, fingerprint, status: String(e.status || ''), at: e.at || t });
  }
  const errors = [...new Set((aiLog || []).filter((e) => e?.type === 'error').map((e) => String(e.text || e.reason || '').slice(0, 300)).filter(Boolean))];
  const line = {
    t, person, roomId: roomId ?? null, stage: stage || null,
    briefRuns: runs.map(({ stage: s, fingerprint: f, status, at }) => ({ stage: s, fingerprint: f, status, at })),
    planFailed: flowState?.planFailed ? { code: 'plan_failed', reason: String(flowState.planFailedWhy || '') } : null,
    paused: !!flowState?.paused, stopped: !!flowState?.stopped, cards: cardsOf(flowState), errors, humanRetryBrief,
  };
  return { line, runs };
}

/** The current stage of a channel row (server db) and how many stages are behind it. */
export function stageOf(row, { lastStageDone = false } = {}) {
  let stages = [];
  try { stages = JSON.parse(row?.stages || '[]'); } catch { stages = []; }
  if (!Array.isArray(stages)) stages = [];
  const index = stages.findIndex((s) => s && s.id === row?.stage);
  if (!row || index < 0) return { stage: null, stagesDone: 0, total: stages.length && row ? stages.length : 0 };
  const last = index === stages.length - 1;
  return { stage: { index, label: String(stages[index].label || '') }, stagesDone: last && lastStageDone ? stages.length : index, total: stages.length };
}

/**
 * Pre-scenario check of one person's platform: installed, logged in, isolation preflight (ACP: the agent's own MCP config files in the real
 * home must declare no servers; agents without known paths fail closed). Never offers another platform.
 */
export async function checkPlatform(platform, { locate, login, mcpProblems = acpMcpProblems }, { cwd = '' } = {}) {
  const fail = (reason) => ({ ok: false, platform, reason });
  try {
    const bin = await locate(platform);
    if (!bin) return fail('not installed on this Mac');
    const l = await login(platform, bin);
    if (l === 'needed') return fail('not logged in');
    if (l !== 'logged-in') return fail('login status unknown');
    if (!NATIVE.has(platform)) {
      const bad = mcpProblems(platform, { cwd });
      if (bad.length) return fail(`isolation preflight failed: ${bad.join(', ')}`);
    }
    return { ok: true, platform };
  } catch (e) {
    return fail(`check failed: ${msg(e)}`);
  }
}

/** True when a window's app log (main.log) has the line the app writes when the sim isolation hooks are on (simHooks.mjs). */
export const hooksConfirmed = (logText) => simIsolationLogged(logText);

/** The isolate file for ROOM_TEST_AI_ISOLATE: only the fake intranet, run with this node on the materials folder. */
export const isolateConfig = (materials, { node = process.execPath, script = INTRANET } = {}) => ({ mcpServers: { [ISOLATE_SERVER]: { command: node, args: [script, materials] } } });

const slug = (s) => String(s || '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const base = (s) => String(s || '').split(/[\\/]/).filter((x) => x && x !== '.' && x !== '..').pop() || '';
const pageText = (title, body) => `# ${title}\n\n${String(body || '').trim()}\n`;

/** Writes the scenario's made-up materials: pages/<id>.md (intranet MCP format), docs/<host>/<path> (channel links, unlocked pages), files/. */
export function writeMaterials(dir, scenario) {
  const m = { pages: join(dir, 'pages'), docs: join(dir, 'docs'), files: join(dir, 'files') };
  for (const d of Object.values(m)) mkdirSync(d, { recursive: true });
  mkdirSync(join(dir, 'issues'), { recursive: true });
  const used = new Set();
  (scenario?.materials?.pages || []).forEach((raw, i) => {
    let p = raw;
    if (typeof raw === 'string') {
      const lines = raw.replace(/\r\n/g, '\n').split('\n');
      const head = /^#\s+(.*)$/.exec(lines[0] || '');
      p = { title: head ? head[1].trim() : `Page ${i + 1}`, body: (head ? lines.slice(1) : lines).join('\n') };
    }
    const title = String(p?.title || `Page ${i + 1}`).trim();
    let id = slug(p?.id) || (typeof raw === 'string' ? '' : slug(title)) || `page-${i + 1}`;
    while (used.has(id)) id = `${id}-${i + 1}`;
    used.add(id);
    const body = String(p?.body ?? p?.text ?? p?.content ?? '').trim();
    const url = typeof p?.url === 'string' ? p.url.trim() : '';
    writeFileSync(join(m.pages, `${id}.md`), `# ${title}\n${url ? `url: ${url}\n` : ''}${p?.locked ? 'locked: true\n' : ''}\n${body}\n`);
    if (!url || p?.locked) return;
    let u;
    try { u = new URL(url); } catch { return; }
    const parts = decodeURIComponent(u.pathname).split('/').filter((x) => x && x !== '.' && x !== '..');
    if (!/^https?:$/.test(u.protocol) || !u.hostname || !parts.length) return;
    const file = join(m.docs, u.hostname, ...parts);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, pageText(title, body));
  });
  for (const raw of scenario?.materials?.files || []) {
    let name; let text;
    if (typeof raw === 'string') {
      const s = /^(.+?)\s+[—–-]\s+(.*)$/.exec(raw.trim());
      name = base(s ? s[1] : raw); text = s ? s[2] : '';
    } else {
      name = base(raw?.name || raw?.path || raw?.file); text = String(raw?.content ?? raw?.description ?? '');
    }
    if (!name) continue;
    writeFileSync(join(m.files, name), `${text || name}\n`);
  }
  return m;
}

/** Approval cards that went away after the persona clicked something other than decline/close: those the persona approved. */
export function approvedCards(before, after, action) {
  if (action?.type !== 'click' || !action.name || NOT_APPROVE.has(String(action.name).trim())) return [];
  const left = new Set((after || []).map((x) => x.id));
  return (before || []).filter((x) => !left.has(x.id));
}

/** Made-up work emails (example.com), unique, from the person's name. */
export function emailsFor(people) {
  const seen = new Set();
  return (people || []).map((p, i) => {
    const local = String(p?.name || '').normalize('NFKD').toLowerCase().match(/[a-z0-9]+/g)?.join('.') || `person${i + 1}`;
    let e = local; let n = 2;
    while (seen.has(e)) e = `${local}.${n++}`;
    seen.add(e);
    return `${e}@${EMAIL_DOMAIN}`;
  });
}

/** The person as the persona sees them: the scenario's person plus the facts a real person would know (their work email, who sets the app up). */
export function personaView(person, { email, first }) {
  const facts = [`Your work email is ${email}; choose your own password when you sign up.`,
    first ? 'Nobody at your company uses this app yet: you set it up — create your account, the workspace and the channel for this work, and bring your colleagues in.'
      : 'A colleague is preparing the app for your team; join it with your work email and find the channel for this work.'];
  return { ...person, goal: `${person.goal}\n${facts.join(' ')}` };
}

/** A safe file name for a person (state/<person>.jsonl, shots, final): their name with path characters replaced. */
export const fileName = (name) => String(name).replace(/[\\/\0]/g, '_');

/** Fresh per-person run state. */
export function newPeople(scenario, { root }) {
  const emails = emailsFor(scenario.people);
  return Object.fromEntries(scenario.people.map((p, i) => [p.name, {
    index: i, platform: p.platform, appLang: p.appLang, email: emails[i], profile: join(root, `p${i + 1}`), work: join(root, 'work', `p${i + 1}`),
    verified: null, reason: '', step: 0, history: [], done: null, deadEnd: false, lastMood: null, lastKey: null, lastStepAt: 0,
    invalidStreak: 0, shots: 0, humanRetryBrief: 0, briefRuns: [], lastSig: null, lastCards: null, lastLogKey: '', finalText: '',
  }]));
}

/** result.json (output contract). */
export function buildResult(cp, { status, endedAt }) {
  const people = Object.entries(cp.people);
  return {
    status, startedAt: cp.startedAt, endedAt, minutes: Math.round((cp.elapsedMs || 0) / 600) / 100,
    people: people.map(([name, p]) => ({ name, platform: p.platform, appLang: p.appLang, steps: p.step, done: p.done || null, lastMood: p.lastMood ?? null })),
    unverified: people.filter(([, p]) => p.verified === false).map(([name, p]) => ({ person: name, platform: p.platform, reason: p.reason })),
    stagesTotal: cp.stagesTotal, stagesDone: cp.stagesDone,
  };
}

// ── real checks (the app's own code where it has one)

async function realLocate(id) {
  const { platformCommands } = await import('../../electron/agentPlatforms.mjs');
  const { locateMany } = await import('../../electron/ai/locate.mjs');
  const found = await locateMany(platformCommands(id));
  return [...found.values()].find(Boolean) || null;
}

// claude/codex: the app's availability checks (CLI auth status / app-server account read). ACP: the app only learns about login when a session
// opens, so each CLI's own status command or the presence of its login item (never its value).
async function realLogin(id, bin) {
  if (id === 'claude') {
    const { claudeAvailable } = await import('../../electron/ai/claude.mjs');
    const r = await claudeAvailable();
    return r.login === 'local' ? 'logged-in' : r.login === 'needed' ? 'needed' : 'unknown';
  }
  if (id === 'codex') {
    const m = await import('../../electron/ai/codex.mjs');
    try { const r = await m.codexAvailable(); return r.login === 'local' ? 'logged-in' : r.login === 'needed' ? 'needed' : 'unknown'; } finally { m.stopCodex(); }
  }
  const out = async (args) => { try { const { stdout, stderr } = await run(bin, args, { timeout: 15000 }); return `${stdout}${stderr}`; } catch (e) { return `${e.stdout || ''}${e.stderr || ''}`; } };
  if (id === 'cursor') { const o = await out(['status']); return /Logged in/i.test(o) ? 'logged-in' : /not logged|login/i.test(o) ? 'needed' : 'unknown'; }
  if (id === 'kiro') return /Logged in/i.test(await out(['whoami'])) ? 'logged-in' : 'needed';
  if (id === 'grok') return existsSync(join(homedir(), '.grok', 'auth.json')) ? 'logged-in' : 'needed';
  if (id === 'antigravity') { try { await run('/usr/bin/security', ['find-generic-password', '-s', 'gemini', '-a', 'antigravity'], { timeout: 5000 }); return 'logged-in'; } catch { return 'needed'; } }
  return 'unknown';
}

const realPlatformCheck = (platform, { cwd = '' } = {}) => checkPlatform(platform, { locate: realLocate, login: realLogin }, { cwd });

// The fake intranet must start and list its tools before any person runs on it.
async function intranetStarts(materials) {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const client = new Client({ name: 'sim-run-check', version: '1' });
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [INTRANET, materials] }));
    const { tools } = await client.listTools();
    return tools.length > 0;
  } catch { return false; } finally { await client.close().catch(() => {}); }
}

// Empty home-session list for the windows: the app's own session lists would otherwise show the person's real Claude/Codex sessions on screen.
const EMPTY_SESSIONS = `const none = async () => [];
export const api = { listClaude: none, listCodex: none, listCodexArchived: none, claudeElsewhere: none, claudeInfo: async () => null, claudeMessages: none,
  codexThread: async () => null, codexTurns: async () => ({ turns: [], cursor: null }), codexAllTurns: none };
`;

// Variables of the session that started the runner (CLAUDE_* session ids, sockets, host links) must not reach the app windows' agents:
// blanked the same way model.mjs drops them for the persona calls (auth variables stay).
export const parentSessionEnv = (env = process.env) => {
  const keep = childEnv(env);
  return Object.fromEntries(Object.keys(env).filter((k) => !(k in keep)).map((k) => [k, '']));
};

// ── the run

/**
 * Runs (or resumes) one scenario. Options beyond the CLI are for tests: personaStep (fake persona), platformCheck, fakeAi (ROOM_FAKE_AI module:
 * no real AI runs), stopAfterRounds (simulate an interruption), waitMs, idleMs, onLog.
 * Returns the result.json object.
 */
export async function runScenario(opts) {
  const {
    scenario: scenarioPath, out: outArg, resume = false, personaModel = 'opus', callModel,
    personaStep = realPersonaStep, platformCheck = realPlatformCheck, fakeAi = '', stopAfterRounds = 0,
    waitMs = WAIT_MS, idleMs = 2000, onLog = (s) => process.stderr.write(`${s}\n`),
  } = opts;
  const out = resolve(outArg);
  const scenario = JSON.parse(readFileSync(scenarioPath, 'utf8'));
  const valid = validateScenario(scenario);
  if (!valid.ok) throw Object.assign(new Error(`invalid scenario: ${valid.errors.join('; ')}`), { code: 'invalid_scenario' });
  mkdirSync(out, { recursive: true });
  let cp = loadCheckpoint(out);
  if (resume && !cp) throw new Error(`nothing to resume in ${out}`);
  if (resume && cp.scenarioId !== scenario.id) throw new Error(`checkpoint is for scenario ${cp.scenarioId}, not ${scenario.id}`);
  if (resume && cp.status && cp.status !== 'aborted') throw new Error(`this run already ended (${cp.status}); start a new folder`);
  if (!resume && (cp || existsSync(join(out, 'events.jsonl')))) throw new Error(`${out} already has a run: use --resume or a new folder`);
  for (const d of ['state', 'shots', 'final']) mkdirSync(join(out, d), { recursive: true });

  const root = join(out, 'run');
  const matDir = join(out, 'materials');
  writeFileSync(join(out, 'scenario.json'), JSON.stringify(scenario, null, 1));
  const mat = writeMaterials(matDir, scenario);
  const isolateFile = join(matDir, 'isolate.json');
  writeFileSync(isolateFile, JSON.stringify(isolateConfig(matDir), null, 1));
  readSimHooks({ packaged: false, env: { ROOM_TEST_AI_ISOLATE: isolateFile } }); // throws if the file the windows will read is broken

  if (!cp) {
    cp = {
      version: 1, scenarioId: scenario.id, startedAt: iso(), elapsedMs: 0, rounds: 0, status: null, root, dbPath: join(root, 'test.sqlite'), port: 0,
      roomId: null, stage: null, stagesDone: 0, stagesTotal: scenario.channel.stages.length, fake: !!fakeAi,
      people: newPeople(scenario, { root }),
      twists: (scenario.twists || []).map((tw, idx) => ({ idx, ...tw, status: 'pending', steps: 0, dueAt: null })),
    };
  }
  const names = scenario.people.map((p) => p.name);
  const ev = (o) => appendFileSync(join(out, 'events.jsonl'), `${JSON.stringify({ t: iso(), ...o })}\n`);
  const runner = (kind, detail) => ev({ person: null, kind, detail });
  const save = () => saveCheckpoint(out, cp);
  const writeResult = (status) => {
    cp.status = status;
    const r = buildResult(cp, { status, endedAt: iso() });
    writeFileSync(join(out, 'result.json'), JSON.stringify(r, null, 1));
    save();
    return r;
  };

  // Preflight: platform installed, logged in, isolation. Unverified people stay unverified (never re-checked into a run, never swapped).
  const intranetOk = await intranetStarts(matDir);
  for (const name of names) {
    const p = cp.people[name];
    if (p.verified === false) continue;
    // The work folder exists before the check, so the ACP preflight also sees what the agent would load from it.
    if (!existsSync(p.work)) { mkdirSync(p.work, { recursive: true }); cpSync(mat.files, p.work, { recursive: true }); }
    const r = intranetOk ? await platformCheck(p.platform, { cwd: p.work }) : { ok: false, reason: 'the fake intranet MCP did not start' };
    if (r.ok) { p.verified = true; continue; }
    p.verified = false; p.reason = r.reason;
    runner('unverified', { person: name, platform: p.platform, reason: r.reason });
    onLog(`unverified: ${name} (${p.platform}): ${r.reason}`);
  }
  const live = () => names.filter((n) => cp.people[n].verified);
  if (!live().length) return writeResult('unverified');

  // Server and windows
  const { createHarness, stopClient } = await import('../electronHarness.mjs');
  const h = await createHarness({ prefix: 'ohabout-sim-run-', root, allowedDomain: EMAIL_DOMAIN, serverOptions: { rateLimit: false, flowWaits: FLOW_FAST_SERVER } });
  const wins = {};
  let interrupted = false;
  let hard = null;
  const onSignal = () => {
    if (interrupted) { hard?.(); return; }
    interrupted = true;
    onLog('interrupted: finishing this step, saving the checkpoint (Ctrl-C again to stop now)');
  };
  const stopAll = async () => {
    await Promise.all(h.children.map((c) => stopClient(c).catch(() => {})));
    await h.stopServer().catch(() => {});
  };
  hard = () => { stopAll().finally(() => process.exit(130)); };
  process.on('SIGINT', onSignal); process.on('SIGTERM', onSignal);

  const started = Date.now();
  const startElapsed = cp.elapsedMs || 0;
  const elapsed = () => startElapsed + (Date.now() - started);
  const limitMs = scenario.limits.minutes * 60e3;
  let status = null;
  let endDetail = {};

  const shot = async (name, why) => {
    const w = wins[name];
    if (!w) return;
    const p = cp.people[name];
    p.shots += 1;
    await w.win.shot(join(out, 'shots', `${fileName(name)}-${p.shots}.png`)).catch((e) => onLog(`shot failed (${name}, ${why}): ${msg(e)}`));
  };

  // The channel this scenario works in (server db, runner-only): the one with the scenario's title, else the latest flow/feature channel.
  let fingerprint = '';
  const refreshRoom = () => {
    const db = h.server?.db;
    if (!db) return;
    let rows = [];
    try { rows = db.prepare("SELECT * FROM rooms WHERE kind = 'feature' AND archived = 0 ORDER BY id").all(); } catch { return; }
    const row = rows.find((r) => r.title === scenario.channel.title) || rows.filter((r) => r.flow).at(-1) || rows.at(-1);
    if (!row) return;
    cp.roomId = row.id;
    let lastStageDone = false;
    try {
      const stages = JSON.parse(row.stages || '[]');
      if (Array.isArray(stages) && stages.length && stages.at(-1)?.id === row.stage) {
        const c = db.prepare("SELECT COUNT(*) AS n, SUM(status = 'done') AS d, SUM(status IN ('done', 'dropped')) AS closed FROM tasks WHERE room_id = ? AND stage_id = ? AND stage_seq = ?").get(row.id, row.stage, row.stage_seq || 0);
        lastStageDone = c.n > 0 && c.d > 0 && c.closed === c.n;
      }
    } catch { /* older schema */ }
    const s = stageOf(row, { lastStageDone });
    if (JSON.stringify(s.stage) !== JSON.stringify(cp.stage) || s.stagesDone > cp.stagesDone) runner('stage', { roomId: row.id, stage: s.stage, stagesDone: s.stagesDone });
    cp.stage = s.stage;
    cp.stagesDone = Math.max(cp.stagesDone, s.stagesDone);
    if (s.total) cp.stagesTotal = s.total;
    const link = createHash('sha1').update(String(row.link || '')).digest('hex').slice(0, 8);
    fingerprint = createHash('sha1').update([s.stage?.label ?? '', row.stage_seq || 0, row.ai_guide_key || 0, link, row.plan_revision || 0].join('|')).digest('hex').slice(0, 12);
  };

  // flowState + aiLog of the channel in one person's window (runner-only; small summary, no message bodies).
  const readFlow = async (name) => {
    if (!cp.roomId) return { flowState: null, aiLog: null };
    const id = Number(cp.roomId);
    return wins[name].win.read(`(async () => {
      const f = await window.room.flowState(${id}).catch(() => null);
      const l = await window.room.aiLog(${id}).catch(() => null);
      const n = (v) => (Array.isArray(v) ? v.map(() => 0) : []);
      return {
        flowState: f && { brief: { confirm: f.brief?.confirm || '' }, plans: n(f.plans), results: n(f.results), incoming: n(f.incoming), confirming: f.confirming ?? null,
          paused: !!f.paused, stopped: !!f.stopped, planFailed: f.planFailed || null, planFailedWhy: String(f.planFailedWhy || '').slice(0, 300) },
        aiLog: (l || []).map((e) => ({ id: e.id, type: e.type, flow: e.flow || '', streamId: e.streamId || '', status: e.status || '', at: e.at || '', text: e.type === 'error' ? String(e.text || e.reason || '').slice(0, 300) : '' })),
      };
    })()`).catch((e) => { onLog(`state read failed (${name}): ${msg(e)}`); return { flowState: null, aiLog: null }; });
  };

  // Writes a state line when forced (after a step) or when something changed; takes the shots for a new card, a block or an answer.
  const recordState = async (name, { force = false, blocked = false } = {}) => {
    const p = cp.people[name];
    const { flowState, aiLog } = await readFlow(name);
    const { line, runs } = stateLine({ t: iso(), person: name, roomId: cp.roomId, stage: cp.stage, flowState, aiLog, prevRuns: p.briefRuns, fingerprint, humanRetryBrief: p.humanRetryBrief });
    p.briefRuns = runs;
    const sig = JSON.stringify({ ...line, t: undefined });
    if (force || sig !== p.lastSig) appendFileSync(join(out, 'state', `${fileName(name)}.jsonl`), `${JSON.stringify(line)}\n`);
    p.lastSig = sig;
    const prev = p.lastCards;
    const c = line.cards;
    const newCard = !!prev && (c.plans > prev.plans || c.results > prev.results || c.incoming > prev.incoming || c.confirming > prev.confirming || (c.briefConfirm && !prev.briefConfirm));
    p.lastCards = c;
    const logKey = (aiLog || []).filter((e) => e.type === 'brief' || ['done', 'failed', 'waiting'].includes(e.status)).map((e) => `${e.id}:${e.status}`).join(',');
    const answer = !!p.lastLogKey && logKey !== p.lastLogKey && logKey.length >= p.lastLogKey.length;
    p.lastLogKey = logKey || p.lastLogKey;
    if (newCard) await shot(name, 'card');
    else if (answer) await shot(name, 'answer');
    if (blocked) await shot(name, 'blocked');
  };

  const pendingApprovals = (name) => wins[name].win.read(`window.room.pendingApprovals().then((l) => (l || []).map((x) => ({ id: x.id, tool: String(x.tool || ''), server: x.server || '', kind: x.kind || '' }))).catch(() => [])`).catch(() => []);

  try {
    try { await h.startServer(cp.port || 0); } catch { await h.stopServer().catch(() => {}); await h.startServer(0); }
    cp.port = h.server.server.address().port;
    mkdirSync(root, { recursive: true });
    const sessions = join(root, 'sessions.mjs');
    writeFileSync(sessions, EMPTY_SESSIONS);
    runner('start', { resume: !!resume, scenario: scenario.id, people: live(), fake: !!fakeAi, personaModel: fakeAi ? null : personaModel });
    const views = {};
    const setupBy = live()[0];
    for (const name of live()) {
      const p = cp.people[name];
      views[name] = personaView(scenario.people[p.index], { email: p.email, first: name === setupBy });
      mkdirSync(p.profile, { recursive: true });
      if (!existsSync(join(p.profile, 'config.json'))) writeFileSync(join(p.profile, 'config.json'), JSON.stringify({ lastLanguage: p.appLang }));
      const win = await h.openClient(`p${p.index + 1}`, {
        fillMode: 'replace', firstLine: true, cdpTimeout: 60000,
        extraEnv: {
          ...parentSessionEnv(),
          ROOM_FAKE_AI: fakeAi || '', ROOM_FAKE_SESSIONS: sessions, ROOM_TEST_PICK_FOLDER: p.work,
          ROOM_TEST_AI_ISOLATE: isolateFile, ROOM_TEST_READ_DOCS: mat.docs, ROOM_TEST_FLOW_FAST: '1', ROOM_FAKE_ACP: '', ROOM_TEST_AUTO: '',
        },
      });
      wins[name] = { win, child: h.children.at(-1), readFails: 0 };
    }
    // Real platforms: each window's app log must show the hooks are on, else that person is not verified (and gets no steps).
    if (!fakeAi) {
      for (const name of live()) {
        const logFile = join(cp.people[name].profile, 'logs', 'main.log');
        let ok = false;
        for (let i = 0; i < 50 && !ok; i++) { ok = existsSync(logFile) && hooksConfirmed(readFileSync(logFile, 'utf8')); if (!ok) await delay(200); }
        if (ok) continue;
        const p = cp.people[name];
        p.verified = false; p.reason = 'isolation not confirmed';
        runner('unverified', { person: name, platform: p.platform, reason: p.reason });
        await stopClient(wins[name].child).catch(() => {});
        delete wins[name];
      }
      if (!live().length) { status = 'unverified'; endDetail = { reason: 'no person could be verified' }; }
    }
    save();

    while (!status) {
      if (interrupted) { status = 'aborted'; endDetail = { reason: 'interrupted' }; break; }
      if (!live().some((n) => !cp.people[n].done && !cp.people[n].deadEnd)) { status = 'finished'; break; }
      if (elapsed() >= limitMs) { status = 'timeout'; runner('timeout', { minutes: scenario.limits.minutes }); break; }
      cp.rounds += 1;
      refreshRoom();
      for (const tw of updateTwists(cp.twists, { stagesDone: cp.stagesDone, minutes: elapsed() / 60e3, t: iso() })) {
        runner('twist-due', { idx: tw.idx, who: tw.who, kind: tw.kind, at: tw.at, content: tw.content });
        if (!cp.people[tw.who]?.verified) tw.status = 'missed';
      }
      let stepped = 0;
      for (const name of live()) {
        if (interrupted || elapsed() >= limitMs) break;
        const p = cp.people[name];
        if (p.done || p.deadEnd) continue;
        const w = wins[name];
        if (w.child.exitCode !== null || w.child.signalCode) throw new Error(`the window of ${name} closed`);
        let screen;
        try { screen = await readScreen(w.win); w.readFails = 0; } catch (e) {
          w.readFails += 1;
          onLog(`screen read failed (${name}): ${msg(e)}`);
          if (w.readFails >= 3) throw new Error(`cannot read the window of ${name}: ${msg(e)}`);
          continue;
        }
        p.finalText = screen.text;
        const key = screenKey(screen);
        const twists = dueTwistsFor(cp.twists, name);
        if (!shouldStep(p, { key, now: Date.now(), waitMs, twists })) { await recordState(name); continue; }
        const before = (screen.dialogs || []).length ? await pendingApprovals(name) : [];
        const res = await personaStep({ person: views[name], scenario, screen, history: p.history, twistsDue: twists }, { ...(callModel ? { callModel } : {}), model: personaModel });
        const action = res.action || { type: 'wait' };
        let result;
        if (res.invalidRef) result = { ok: false, error: 'no-such-control' };
        else if (action.type === 'wait' || res.done) result = { ok: true };
        else {
          try { result = await act(w.win, action, screen, { filesRoot: mat.files }); } catch (e) { result = { ok: false, error: `act-failed: ${msg(e)}` }; }
        }
        const ctl = action.ref != null ? (screen.controls || []).find((c) => c.ref === Number(action.ref)) : null;
        const recorded = ctl ? { ...action, name: ctl.name } : { ...action };
        if (ctl && action.type === 'click' && result.ok && RECHECK.has(String(ctl.name).trim())) p.humanRetryBrief += 1;
        applyStep(p, res, result);
        const carried = carryTwists(cp.twists, name, action, result);
        p.lastKey = key;
        p.lastStepAt = Date.now();
        ev({
          person: name, step: p.step, screenKey: key, action: recorded, ...(res.chosen ? { chosen: res.chosen } : {}), result, mood: res.mood, why: res.why || '',
          ...(res.done ? { done: res.done } : {}), ...(res.note ? { note: res.note } : {}), ...(res.invalidRef ? { invalidRef: true } : {}),
          ...(carried.length ? { twist: { at: carried[0].at, who: carried[0].who, kind: carried[0].kind, content: carried[0].content } } : {}),
        });
        if (p.deadEnd) onLog(`dead end: ${name} chose ${DEAD_END_STREAK} controls in a row that are not on screen`);
        if (before.length) {
          await delay(300);
          for (const a of approvedCards(before, await pendingApprovals(name), recorded)) runner('approval', { person: name, tool: a.tool, server: a.server || null, card: a.kind || null, control: recorded.name });
        }
        await delay(400);
        await recordState(name, { force: true, blocked: !result.ok });
        stepped += 1;
      }
      cp.elapsedMs = elapsed();
      save();
      if (stopAfterRounds && cp.rounds >= stopAfterRounds) interrupted = true;
      await delay(stepped ? 300 : idleMs);
    }
  } catch (e) {
    status = 'aborted';
    endDetail = { reason: msg(e) };
    runner('error', { message: msg(e) });
    onLog(`aborted: ${msg(e)}`);
  } finally {
    for (const name of Object.keys(wins)) {
      const p = cp.people[name];
      try { const s = await readScreen(wins[name].win); p.finalText = s.text; } catch { /* keep the last read */ }
      writeFileSync(join(out, 'final', `${fileName(name)}.txt`), String(p.finalText || ''));
      await shot(name, 'end');
    }
    cp.elapsedMs = elapsed();
    status ||= 'aborted';
    runner('end', { status, ...endDetail });
    await stopAll();
    process.off('SIGINT', onSignal); process.off('SIGTERM', onSignal);
  }
  return writeResult(status);
}

async function main() {
  let args;
  try { args = parseArgs(process.argv.slice(2)); } catch (e) {
    console.error(msg(e));
    console.error('usage: run.mjs --scenario <file> --out <folder> [--resume] [--persona-model <model>]');
    process.exitCode = 2;
    return;
  }
  try {
    const r = await runScenario(args);
    console.log(JSON.stringify({ status: r.status, minutes: r.minutes, stagesDone: r.stagesDone, stagesTotal: r.stagesTotal, unverified: r.unverified }));
    process.exitCode = r.status === 'aborted' ? 1 : 0;
  } catch (e) {
    console.error(msg(e));
    process.exitCode = e?.code === 'invalid_scenario' ? 2 : 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();


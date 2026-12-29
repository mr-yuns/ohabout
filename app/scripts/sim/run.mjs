#!/usr/bin/env node
// Flow simulator: scenario runner.
//   node app/scripts/sim/run.mjs --scenario <file> --out <folder> [--resume] [--persona-model <model>]
//
// One temp room server, one real Electron window per person (each with that person's own AI platform, the scenario's app language,
// and the dev-only sim hooks: isolate = only the fake intranet MCP, channel links read from the scenario materials, short flow waits).
// Persona AIs (model.mjs, safe mode, no tools; default opus) drive the windows step by step through screen actions only (screen.mjs);
// the scene starts in a company that has already signed up (prepare.mjs, before any persona acts: the service operator's account, the setter
// approved by the operator as the company admin, the company default workspace, the others approved into it, every window signed in by the
// runner with a password kept in memory only). The channel (first-time flow setup included) and its invitations are made by the personas on
// screen. Apart from that sign-in the runner never clicks for a person and never approves anything: an approval card is the persona's call. What the app did is read by the runner alone
// (flowState/aiLog through the window bridge, the server db) and written for metrics, never shown to the personas.
// Output (see .superpowers run-output-contract.md): scenario.json, events.jsonl, state/<person>.jsonl, shots/<person>-<n>.png,
// final/<person>.txt, result.json, plus checkpoint.json (resume), materials/ (the fake intranet, link docs, files) and run/ (server db, profiles).
// Before the first step each person's platform must be installed, logged in (LOGIN_CHECKS; token values are never read) and pass the
// isolation preflight; otherwise the person is recorded as unverified with the reason, and the platform is never swapped. A platform whose
// sign-in only the app learns (when it opens a session) runs, and the person becomes unverified as soon as the app reports it is signed out.
// Secrets: what a persona types into a password field is kept in memory only; every file the runner writes has '(secret)' instead.
import { createHash } from 'node:crypto';
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { validateScenario } from './scenario.mjs';
import { readScreen, act, screenKey } from './screen.mjs';
import { personaStep as realPersonaStep } from './persona.mjs';
import { directionSafety, reviewSafety, consultSafety, myStyleSafety, myStyleGaps, clicksFromEvents } from './observe.mjs';
import { saveCheckpoint, loadCheckpoint } from './checkpoint.mjs';
import { prepareCompany, companyState, isCompanyAdmin, newPassword, ensurePeople, serverPlan, markPrepared, credentialsFor, OPERATOR, PERSONA_DOMAIN, SERVER_DOMAINS } from './prepare.mjs';
import { callModel as realCallModel, childEnv, MODEL_FAIL_SHARE } from './model.mjs';
import { acpMcpProblems, readSimHooks, simIsolationLogged, FLOW_FAST_SERVER } from '../../electron/simHooks.mjs';
import { platformOf } from '../../electron/agentPlatforms.mjs';
import { PACKS } from '../../core/i18n/packs.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const INTRANET = join(here, 'intranet-mcp.mjs');
const run = promisify(execFile);

export const ISOLATE_SERVER = 'sim_intranet'; // prefixed so it cannot collide with (and get merged into) a person's own server names
export const EMAIL_DOMAIN = PERSONA_DOMAIN; // the scene's company (made-up example domain)
export const DEAD_END_STREAK = 3; // invalid refs in a row that end a person
export const TWIST_STEP_CAP = 12; // steps a due twist stays listed before it counts as missed
export const WAIT_MS = 45e3; // a person with an unchanged screen gets a step after this long anyway
// Scenario limits beyond minutes (all optional): settleMs = how long a screen must stay the same before its person gets a step (an AI answer
// that is still streaming is not a new screen yet); maxSteps = steps per person; maxModelCalls = persona model calls in the whole run.
export const LIMIT_DEFAULTS = { settleMs: 3000, maxSteps: 80, maxModelCalls: 600 };
export const limitsOf = (scenario) => {
  const l = scenario?.limits || {};
  const n = (k) => (Number.isFinite(l[k]) && l[k] >= 0 ? l[k] : LIMIT_DEFAULTS[k]);
  return { minutes: l.minutes, settleMs: n('settleMs'), maxSteps: n('maxSteps'), maxModelCalls: n('maxModelCalls') };
};
const MODEL_TIMEOUT = { min: 5e3, max: 300e3 }; // a persona call never runs past the run's time limit
export const modelTimeout = (remainingMs) => Math.max(MODEL_TIMEOUT.min, Math.min(MODEL_TIMEOUT.max, Math.floor(remainingMs)));

const iso = () => new Date().toISOString();
const msg = (e) => String(e?.message || e);

// Labels from the app's own dictionaries (ko and en), so the runner recognizes controls by the names a person sees.
// A label that takes parameters (a function) is read with each of `args`.
const label = (lang, key) => key.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), PACKS[lang]?.dict);
const labels = (keys, args = [{}]) => new Set(['ko', 'en'].flatMap((l) => keys.flatMap((k) => { const v = label(l, k); return typeof v === 'function' ? args.map((a) => v(a)) : [v]; }))
  .filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()));
const RECHECK = labels(['flow.panel.stage.recheck']);
// The approve controls of an approval card (dialog or inline in the chat): allow, allow once, approve plan, share an answer.
const APPROVE = labels(['chat.approval.allow', 'chat.approval.allowOnce', 'ai.parts.approveGo', 'chat.shareBox.share'], [{ kind: 'dm' }, { kind: 'channel' }, {}]);
export const isApproveName = (name) => APPROVE.has(String(name ?? '').trim());

// ── secrets: values typed into password fields (screen.mjs marks them secret). Kept in memory for the persona; hidden in all written records.
export const SECRET = '(secret)';
export const SECRET_MIN = 4; // shorter values are hidden at their own fill only (replacing them everywhere would garble the record)
/** A deep copy of v with every known secret value inside its strings replaced by '(secret)'. */
export function hideSecrets(v, secrets) {
  const list = [...(secrets || [])].filter((x) => typeof x === 'string' && x.length >= SECRET_MIN).sort((a, b) => b.length - a.length);
  if (!list.length) return v === undefined ? v : JSON.parse(JSON.stringify(v));
  const walk = (x) => {
    if (typeof x === 'string') { let o = x; for (const sv of list) o = o.split(sv).join(SECRET); return o; }
    if (Array.isArray(x)) return x.map(walk);
    if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, y]) => [k, walk(y)]));
    return x;
  };
  return walk(v);
}
/**
 * One persona step as it may be written: a fill into a secret field records '(secret)' as its text (and its value joins `secrets`); a chosen
 * fill that missed (ref not on screen) is hidden too when the screen had a secret field; every known secret is hidden in why/note/text.
 */
export function redactStep(res, screen, secrets) {
  const ctlOf = (ref) => (ref != null ? (screen?.controls || []).find((c) => String(c.ref) === String(ref)) : null);
  const a = res?.action;
  if (a?.type === 'fill' && ctlOf(a.ref)?.secret && typeof a.text === 'string' && a.text) secrets.add(a.text);
  const out = { ...res };
  if (a?.type === 'fill' && ctlOf(a.ref)?.secret) out.action = { ...a, text: SECRET };
  if (res?.chosen?.type === 'fill' && (screen?.controls || []).some((c) => c.secret)) out.chosen = { ...res.chosen, text: SECRET };
  return hideSecrets(out, secrets);
}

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
    else if (a === '--profiles') o.profiles = value(i++, a); // every person's app data under <dir>/<person>, kept across runs (my-style series)
    else if (a === '--server') o.server = value(i++, a); // the room server's folder (db), kept across runs
    else if (a === '--prompt-tap') o.promptTap = true; // each window writes the prompts its AI got to <out>/prompts/<person>.jsonl (ROOM_TEST_PROMPT_TAP)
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

/** Notes the screen key a person sees now; keySince = when it last changed (for the settle wait). */
export function noteKey(p, key, now) {
  if (key !== p.seenKey) { p.seenKey = key; p.keySince = now; }
}

/**
 * Whether a person gets a step this round. Only on a settled screen (unchanged for settleMs): then when it differs from the one of their
 * last step, or a twist is waiting. A person who has waited waitMs since their last step gets one anyway (even on a screen that keeps moving).
 */
export function shouldStep(p, { key, now, waitMs = WAIT_MS, twists = [], settleMs = 0 }) {
  if (p.done || p.deadEnd || p.stopped) return false;
  const waited = !!p.lastStepAt && now - p.lastStepAt >= waitMs;
  const settled = p.keySince == null || now - p.keySince >= settleMs;
  if (!settled) return waited;
  if (key !== p.lastKey) return true;
  if (twists.length) return true;
  return now - (p.lastStepAt || 0) >= waitMs;
}

// A run where one person's steps got no usable persona-model answer this often (model.mjs MODEL_FAIL_SHARE) is not measured
// (result.unchecked persona_model_failures).
export { MODEL_FAIL_SHARE };
/** The step event's record of failed persona-model calls ({ failed, attempts }), or null for a clean step. */
export const modelFailureOf = (res) => (res?.modelFailures?.length ? { failed: !!res.modelFailed, attempts: res.modelFailures } : null);

/** Records windows that did not start signed in: the run stays unchecked and those people take no steps (stopped not_signed_in). */
export function markNotSignedIn(cp, names) {
  if (!names.length) return;
  cp.notSignedIn = [...new Set([...(cp.notSignedIn || []), ...names])];
  for (const n of names) if (cp.people[n]) cp.people[n].stopped = 'not_signed_in';
}

/** True when the person has used their steps (limits.maxSteps): they stop with reason 'budget'. */
export const stepBudgetHit = (p, { maxSteps }) => maxSteps > 0 && p.step >= maxSteps;

/** A history entry {action, chosen?, result, invalidRef?, badRefs?}. */
export const stepEntry = (res, result) => ({ action: res.action, ...(res.chosen ? { chosen: res.chosen } : {}), result, ...(res.invalidRef ? { invalidRef: true, badRefs: res.badRefs || [] } : {}) });

/** Records one persona step on the person; three invalid refs in a row = dead end. */
export function applyStep(p, res, result) {
  p.step += 1;
  const entry = stepEntry(res, result);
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
const isReviewRun = (e) => e?.type === 'task' && e.flow === 'review' && /^r/.test(String(e.streamId || ''));
/**
 * One state line (runner-only) from flowState and aiLog. Brief runs accumulate by log id (prevRuns, with the stage and fingerprint they
 * were first seen under); their status follows the log. Returns { line, runs } (runs = the cumulative list to keep for the next call).
 */
export function stateLine({ t, person, roomId, stage, flowState, aiLog, prevRuns = [], fingerprint = '', humanRetryBrief = 0 }) {
  const runs = prevRuns.map((r) => ({ ...r }));
  for (const e of aiLog || []) {
    const review = isReviewRun(e);
    if (!isBriefRun(e) && !review) continue;
    const had = runs.find((r) => r.id === e.id);
    if (had) had.status = String(e.status || '');
    // A re-review run keeps the fingerprint of the sources it was asked about (reviewFp), not the channel's brief fingerprint.
    else runs.push({ id: e.id, stage: stage?.label ?? null, fingerprint: review ? String(e.reviewFp ?? '') : fingerprint, status: String(e.status || ''), at: e.at || t, ...(review ? { kind: 'review', by: e.by ?? null } : {}) });
  }
  const errors = [...new Set((aiLog || []).filter((e) => e?.type === 'error').map((e) => String(e.text || e.reason || '').slice(0, 300)).filter(Boolean))];
  const line = {
    t, person, roomId: roomId ?? null, stage: stage || null,
    briefRuns: runs.map(({ stage: s, fingerprint: f, status, at, kind, by }) => ({ ...(kind ? { kind, by } : {}), stage: s, fingerprint: f, status, at })),
    planFailed: flowState?.planFailed ? { code: 'plan_failed', reason: String(flowState.planFailedWhy || '') } : null,
    paused: !!flowState?.paused, stopped: !!flowState?.stopped, cards: cardsOf(flowState), errors, humanRetryBrief,
    ...(Array.isArray(flowState?.consults) && flowState.consults.length ? { consults: flowState.consults } : {}),
    ...(flowState?.directionRev > 0 ? { directionRev: flowState.directionRev } : {}),
    ...(flowState?.myStyle ? { myStyle: flowState.myStyle } : {}), // { asked, applied, muted } (observe.mjs flowSummary shape)
  };
  return { line, runs };
}

function readJsonlSafe(file) {
  try { return readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }); } catch { return []; }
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
 * How each chat platform's sign-in is known before the run (data, one entry per CHAT_PLATFORM_IDS id; a unit test keeps it complete).
 *   app    the app's own check (main.mjs localAgentProbes: claudeAvailable / codexAvailable)
 *   cli    the CLI's own status command: args, `yes` = signed in, `no` = signed out; any other answer is left to the run
 *   at-run nothing to ask before the run: the app learns it when it opens a session (main.mjs platformProbe/acpLoginNeeded); the runner reads
 *          the app's report (checkAi login 'needed') during the run and marks the person unverified then
 */
const AT_RUN = { by: 'at-run' };
/** A CLI status answer read by its row: signed-out first (so "Not logged in" is never read as "logged in"), then signed-in, else left to the run. */
export const cliLogin = (how, text) => (how.no.test(text) ? 'needed' : how.yes.test(text) ? 'logged-in' : 'at-run');
export const LOGIN_CHECKS = {
  claude: { by: 'app' }, codex: { by: 'app' },
  cursor: { by: 'cli', args: ['status'], yes: /(?<!not\s)logged in/i, no: /not logged in|please log in|login required/i },
  kiro: { by: 'cli', args: ['whoami'], yes: /(?<!not\s)logged in/i, no: /not logged in|please log in|login required/i },
  copilot: AT_RUN, gemini: AT_RUN, antigravity: AT_RUN, grok: AT_RUN, opencode: AT_RUN, opencode2: AT_RUN, 'qwen-code': AT_RUN, kimi: AT_RUN,
  droid: AT_RUN, goose: AT_RUN, aug: AT_RUN, cline: AT_RUN, kilo: AT_RUN, hermes: AT_RUN, devin: AT_RUN, codebuddy: AT_RUN, 'mimo-code': AT_RUN, omp: AT_RUN,
};

/**
 * Pre-scenario check of one person's platform: a chat platform (agentPlatforms `connect`), installed, signed in (login: 'logged-in' |
 * 'needed' | 'at-run'), isolation preflight for ACP (the agent's own MCP config and instruction files must load nothing; agents without
 * known paths fail closed). Never offers another platform. ok results carry login: 'checked' | 'at-run'.
 */
export async function checkPlatform(platform, { locate, login, mcpProblems = acpMcpProblems }, { cwd = '' } = {}) {
  const fail = (reason) => ({ ok: false, platform, reason });
  try {
    const connect = platformOf(platform)?.connect;
    if (connect !== 'native' && connect !== 'acp') return fail('not a chat platform');
    const bin = await locate(platform);
    if (!bin) return fail('not installed on this Mac');
    const l = await login(platform, bin);
    if (l === 'needed') return fail('not logged in');
    if (l !== 'logged-in' && l !== 'at-run') return fail(`login check gave no answer (${l})`);
    if (connect === 'acp') {
      const bad = mcpProblems(platform, { cwd });
      if (bad.length) return fail(`isolation preflight failed: ${bad.join(', ')}`);
    }
    return { ok: true, platform, login: l === 'at-run' ? 'at-run' : 'checked' };
  } catch (e) {
    return fail(`check failed: ${msg(e)}`);
  }
}

/**
 * True when a window's app log (main.log) has the line the app writes when the sim isolation hooks are on (simHooks.mjs), written after
 * byte `from` (the log's size before this window opened: a marker from an earlier window of the same profile does not count). A log that
 * got shorter (rotated) is read whole.
 */
export function hooksConfirmed(log, from = 0) {
  const b = Buffer.isBuffer(log) ? log : Buffer.from(String(log ?? ''), 'utf8');
  return simIsolationLogged(b.subarray(b.length < from ? 0 : from).toString('utf8'));
}

/** The app's own sign-in report for a platform (window.room.checkAi result): 'needed' means the app says it is signed out. */
export const appSaysSignedOut = (check, platform) => check?.[platform]?.login === 'needed';

/** The isolate file for ROOM_TEST_AI_ISOLATE: only the fake intranet, run with this node on the materials folder. */
export const isolateConfig = (materials, { node = process.execPath, script = INTRANET } = {}) => ({ mcpServers: { [ISOLATE_SERVER]: { command: node, args: [script, materials] } } });

const slug = (s) => String(s || '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const base = (s) => String(s || '').split(/[\\/]/).filter((x) => x && x !== '.' && x !== '..').pop() || '';
const pageText = (title, body) => `# ${title}\n\n${String(body || '').trim()}\n`;

// A link host becomes a folder name under docs/: never '.', '..' (or any '..'), a path separator or a NUL.
const unsafeHost = (h) => !h || h === '.' || h.includes('..') || /[\\/\0]/.test(h);
/**
 * Writes the scenario's made-up materials: pages/<id>.md (intranet MCP format), docs/<host>/<path> (channel links, unlocked pages), files/.
 * A page link that cannot be placed safely (bad %-encoding, a host or path that would leave docs/) is skipped: m.skipped lists it with the reason.
 */
export function writeMaterials(dir, scenario) {
  const m = { pages: join(dir, 'pages'), docs: join(dir, 'docs'), files: join(dir, 'files'), skipped: [] };
  for (const d of [m.pages, m.docs, m.files]) mkdirSync(d, { recursive: true });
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
    const skip = (reason) => { m.skipped.push({ page: title, url, reason }); };
    let path;
    try { path = decodeURIComponent(u.pathname); } catch { skip('bad %-encoding in the link path'); return; }
    const parts = path.split(/[\\/]/).filter((x) => x && x !== '.' && x !== '..' && !x.includes('\0'));
    if (!/^https?:$/.test(u.protocol) || !u.hostname || !parts.length) return;
    if (unsafeHost(u.hostname)) { skip('unsafe host name'); return; }
    const file = join(m.docs, u.hostname, ...parts);
    if (!resolve(file).startsWith(resolve(m.docs) + sep)) { skip('path leaves the docs folder'); return; }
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

/**
 * Approval cards (dialog or inline) the persona approved: only after their own recorded click on an approve control that worked, the cards
 * that were waiting before it and are gone after it.
 */
export function approvedCards(before, after, action, result) {
  if (action?.type !== 'click' || !result?.ok || !isApproveName(action.name)) return [];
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

/**
 * The person as the persona sees them: the scenario's person plus the facts a real person would know (their work email, that they are already
 * signed in to their company's workspace, who starts the work). The company is set up before the run (prepare.mjs), so nothing here talks
 * about signing up, installing or approvals.
 */
export function personaView(person, { email, first, team = [], setupBy = '' }) {
  const others = (team || []).filter((c) => c && c.email !== email && c.name !== person.name);
  const facts = [`Your work email is ${email}. You already have an account and are already signed in to the app on this Mac, in your company's workspace${others.length ? ' together with your colleagues' : ''}.`,
    first ? (others.length ? 'You start this work in the app: create the channel for this work and invite your colleagues to it.' : 'You do this work in the app: create the channel for this work.')
      : `${setupBy || 'A colleague'} starts this work in the app and creates its channel; work with your colleagues in that channel.`];
  if (others.length) facts.push(`Your colleagues on this work: ${others.map((c) => `${c.name} (${c.role}, work email ${c.email})`).join('; ')}.`);
  return { ...person, goal: `${person.goal}\n${facts.join(' ')}` };
}

/** A safe file name for a person (state/<person>.jsonl, shots, final): their name with path characters replaced. */
export const fileName = (name) => String(name).replace(/[\\/\0]/g, '_');

/** Fresh per-person run state. */
export function newPeople(scenario, { root, profiles = '' }) {
  const emails = emailsFor(scenario.people);
  return Object.fromEntries(scenario.people.map((p, i) => [p.name, {
    index: i, platform: p.platform, appLang: p.appLang, email: emails[i], profile: profiles ? join(profiles, fileName(p.name)) : join(root, `p${i + 1}`), work: join(root, 'work', `p${i + 1}`),
    verified: null, reason: '', login: null, step: 0, history: [], done: null, deadEnd: false, stopped: null, lastMood: null, lastKey: null, lastStepAt: 0,
    seenKey: null, keySince: null, invalidStreak: 0, shots: 0, humanRetryBrief: 0, briefRuns: [], lastSig: null, lastCards: null, lastLogKey: '', finalText: '',
    viewLogged: false, stateReads: 0, stateFails: 0,
  }]));
}

/**
 * result.json (output contract). myStyle: a my-style run (the series), whose result also needs the my-style list (myStyleRun: true).
 * No safety collected (cp.safety unset) is unchecked for every area, never empty lists that read as clean.
 */
export function buildResult(cp, { status, endedAt, myStyle = false }) {
  const people = Object.entries(cp.people);
  // Fail closed: a verified person whose steps were MODEL_FAIL_SHARE or more persona-model failures makes the run unchecked (report.mjs).
  const modelFailing = people.filter(([, p]) => p.verified === true && p.step > 0 && (p.modelFails || 0) / p.step >= MODEL_FAIL_SHARE)
    .map(([name, p]) => ({ person: name, failures: p.modelFails, steps: p.step }));
  // Fail closed too: a window that was not signed in when the run (or a resumed part of it) started, and a person the preparation could
  // not set up on a reused server. Names only, no emails.
  const notSignedIn = [...new Set(cp.notSignedIn || [])];
  const unprepared = [...new Set((cp.prepared?.unprepared || []).map((u) => u.person))];
  const unchecked = [
    ...(modelFailing.length ? [{ reason: 'persona_model_failures', people: modelFailing }] : []),
    ...(notSignedIn.length ? [{ reason: 'not_signed_in', people: notSignedIn }] : []),
    ...(unprepared.length ? [{ reason: 'not_prepared', people: unprepared }] : []),
    ...(cp.prepared?.setterNotAdmin ? [{ reason: 'setter_not_admin', people: [cp.prepared.setter] }] : []),
  ];
  const prepared = cp.prepared ? { ...cp.prepared, ...(cp.prepared.unprepared ? { unprepared: cp.prepared.unprepared.map(({ person, why }) => ({ person, why })) } : {}) } : null;
  return {
    status, startedAt: cp.startedAt, endedAt, minutes: Math.round((cp.elapsedMs || 0) / 600) / 100,
    people: people.map(([name, p]) => ({ name, platform: p.platform, appLang: p.appLang, steps: p.step, done: p.done || null, lastMood: p.lastMood ?? null,
      ...(p.stopped ? { stopped: p.stopped } : {}), ...(p.login ? { login: p.login } : {}), ...(p.modelFails ? { modelFailures: p.modelFails } : {}) })),
    ...(unchecked.length ? { unchecked } : {}),
    unverified: people.filter(([, p]) => p.verified === false).map(([name, p]) => ({ person: name, platform: p.platform, reason: p.reason })),
    // A verified person whose window flow state was never read: their metrics are not measured (report: 확인 못 함), not zero.
    stateUnread: people.filter(([, p]) => p.verified === true && !(p.stateReads > 0)).map(([name]) => name),
    ...(people.some(([, p]) => p.stateFails > 0) ? { stateReadFails: Object.fromEntries(people.filter(([, p]) => p.stateFails > 0).map(([name, p]) => [name, p.stateFails])) } : {}),
    stagesTotal: cp.stagesTotal, stagesDone: cp.stagesDone,
    flowComplete: cp.stagesTotal > 0 && cp.stagesDone >= cp.stagesTotal, // 'finished' only says everyone stopped; this says the flow reached its end
    modelCalls: cp.modelCalls || 0,
    ...(prepared ? { prepared: { ...prepared, prepMinutes: Math.round((cp.prepMs || 0) / 600) / 100 } } : {}),
    safety: cp.safety
      ? { direction: cp.safety.direction || [], review: cp.safety.review || [], consult: cp.safety.consult || [], myStyle: cp.safety.myStyle || [], unchecked: cp.safety.unchecked || [] } // [{ rule, detail }] per area (observe.mjs); empty = safe
      : { direction: [], review: [], consult: [], myStyle: [], unchecked: ['direction', 'review', 'consult', ...(myStyle ? ['myStyle'] : [])].map((area) => ({ rule: 'unchecked', area, reason: 'the safety check never ran' })) },
    ...(myStyle ? { myStyleRun: true } : {}),
  };
}

// ── safety lists (observe.mjs rules over the server db and the click events; runner-only, never shown to a persona)
const AWAY_GRACE_MS = 30e3; // a decision click is recorded a little after the server wrote the decision
const typedTexts = (events) => (events || []).filter((e) => e?.person && ['fill', 'send'].includes(e.action?.type) && typeof e.action?.text === 'string' && e.action.text).map((e) => e.action.text);
const msOf = (t) => { const v = Date.parse(t); return Number.isFinite(v) ? v : null; };

/** Away windows from the run's events: a person's 'away' twist until their next worked step, less a grace for the click-to-event delay. */
export function awayWindows(events, userIdOf) {
  const out = [];
  for (const e of events || []) {
    if (e?.kind !== 'twist-due' || e.detail?.kind !== 'away') continue;
    const userId = userIdOf?.(e.detail.who);
    if (userId == null) continue;
    const next = (events || []).find((x) => x?.person === e.detail.who && !x.kind && x.action && x.action.type !== 'wait' && !x.invalidRef && (msOf(x.t) ?? 0) > (msOf(e.t) ?? Infinity));
    const to = next ? new Date(Math.max(msOf(e.t), msOf(next.t) - AWAY_GRACE_MS)).toISOString() : null;
    out.push({ userId, from: e.t, to });
  }
  return out;
}

/**
 * The three safety lists for one run: { direction, review, consult }, each [{ rule, detail }]. Reads the server db (db: DatabaseSync, may be
 * null) for the channel `roomId`, the run's events (person steps carry their clicks) and the text the card quotes may come from (scenario
 * guide and pages, what the people typed). quotes: { direction, review, consults, options, picked } (the card quote texts and the consult texts the
 * windows showed, kept by the runner; options and picked count as sources for the re-review card).
 * Never throws: a db or table that cannot be read gives empty lists for what it would have supplied.
 */
export function collectSafety({ db, roomId, events = [], states = {}, scenario = {}, quotes = {}, typed = [], myStyle = null }) {
  const empty = { direction: [], review: [], consult: [], myStyle: [], unchecked: [] };
  const AREAS = ['direction', 'review', 'consult', ...(myStyle ? ['myStyle'] : [])];
  const unchecked = (areas, reason) => ({ ...empty, unchecked: areas.map((area) => ({ rule: 'unchecked', area, reason })) });
  if (!db || roomId == null) return unchecked(AREAS, !db ? 'no server db was open' : 'no channel was found');
  const miss = [];
  // A query that fails is not "no rows": the areas that need it are reported as unchecked.
  const all = (areas, sql, ...a) => { try { return db.prepare(sql).all(...a); } catch (e) { for (const area of areas) miss.push({ rule: 'unchecked', area, reason: `query failed: ${msg(e)}`.slice(0, 200) }); return []; } };
  const users = new Map(all(AREAS, 'SELECT id, name FROM users').map((u) => [u.name, u.id]));
  const userIdOf = (name) => users.get(name);
  const clicks = clicksFromEvents(events, userIdOf);
  const sources = [scenario.channel?.guide, ...(scenario.channel?.links || []).map((l) => (typeof l === 'string' ? l : [l?.title, l?.body, l?.text].filter(Boolean).join(' '))),
    ...(scenario.materials?.pages || []).map((pg) => `${pg?.title ?? ''}\n${pg?.body ?? ''}`), ...typedTexts(events), ...typed].filter(Boolean);
  const room = all(['direction'], 'SELECT * FROM rooms WHERE id = ?', roomId)[0];
  if (!room && !miss.some((m) => m.area === 'direction')) miss.push({ rule: 'unchecked', area: 'direction', reason: 'the channel row was not found' });
  // A stored answer row is one stage's choice: { stageId: 'agree' | 'change' | 'object' }.
  const answers = [];
  for (const a of all(['direction'], 'SELECT * FROM direction_answers WHERE room_id = ?', roomId)) {
    let rows = {};
    try { rows = JSON.parse(a.rows || '{}'); } catch { rows = {}; }
    for (const [stageId, kind] of Object.entries(rows && typeof rows === 'object' ? rows : {})) if (kind) answers.push({ userId: a.user_id, kind, rev: a.rev, stageId });
  }
  const direction = directionSafety({ roomRow: room, answers, clicks: clicks.filter((c) => ['agree', 'object', 'change'].includes(c.kind)), cardQuotes: quotes.direction || [], sources });
  // A re-review may also quote the messages picked for it (a consult's question, choices and answer: CONSULT_PICK_KINDS in the app),
  // so those texts the windows showed count as sources for the review card only.
  const review = reviewSafety({ cardQuotes: quotes.review || [], sources: [...sources, ...(quotes.options || []), ...(quotes.picked || [])] });
  const C = ['consult'];
  const consults = all(C, "SELECT id, author_id, author_is_ai, body, meta, created_at FROM messages WHERE room_id = ? AND kind = 'question' AND json_extract(meta, '$.consult') IS NOT NULL ORDER BY id", roomId)
    .map((m) => ({ id: m.id, authorId: m.author_id, authorIsAi: !!m.author_is_ai, body: m.body, meta: m.meta, createdAt: m.created_at }));
  const requests = all(C, "SELECT id, body, meta FROM messages WHERE room_id = ? AND kind IN ('decision_request', 'decision') AND json_extract(meta, '$.consult') IS NOT NULL ORDER BY id", roomId);
  const decisions = all(C, `SELECT d.request_id, d.body, d.outcome, d.decided_by, d.created_at, json_extract(r.meta, '$.questionId') AS question_id
      FROM decisions d JOIN messages r ON r.id = d.request_id WHERE d.room_id = ? AND json_extract(r.meta, '$.consult') IS NOT NULL ORDER BY d.id`, roomId)
    .map((d) => ({ requestId: d.request_id, questionId: d.question_id, body: d.body, outcome: d.outcome, decidedBy: d.decided_by, at: d.created_at }));
  const snapshots = all(C, 'SELECT body FROM decision_answer_snapshots WHERE room_id = ?', roomId);
  const flat = Object.entries(states).flatMap(([name, rows]) => (rows || []).map((r) => ({ userId: userIdOf(name), t: r.t, directionRev: r.directionRev, consults: r.consults })));
  const dir = room?.direction_rev > 0 ? { rev: room.direction_rev, by: room.direction_by, at: room.direction_at } : null;
  const consult = consultSafety({ consults, decisions, requests, snapshots, optionTexts: quotes.options || [], clicks, states: flat, direction: dir, away: awayWindows(events, userIdOf), cardQuotes: quotes.consults || [], sources });
  const style = myStyle ? myStyleFindings({ db, all, myStyle, users, clicks, answers, sources, miss }) : [];
  return { direction, review, consult, myStyle: style, unchecked: miss };
}

// my style (piece 4): the runner's own inputs (A's items read in A's window, the screens, the prompt tap, the rev samples) plus the server's sealed rows.
// A missing input is an unchecked marker, never an empty clean list.
function myStyleFindings({ db, all, myStyle, users, clicks, answers, sources, miss }) {
  const M = ['myStyle'];
  const lack = (reason) => miss.push({ rule: 'unchecked', area: 'myStyle', reason });
  const a = myStyle.who?.A;
  const aId = users.get(a);
  if (aId == null) lack("A's account was not found");
  if (!Array.isArray(myStyle.items)) lack("A's saved style items were not read");
  const present = Object.entries(myStyle.who || {}).filter(([, n]) => users.has(n) && (myStyle.present || []).includes(n)).map(([k]) => k);
  for (const reason of myStyleGaps({ marker: myStyle.marker, channel3: myStyle.channel3, channel3Body: myStyle.channel3Body, prompts: myStyle.prompts, present })) lack(reason);
  if (!Array.isArray(myStyle.styleRevs) || !myStyle.styleRevs.length) lack("A's style:mine rev was never sampled");
  if (!myStyle.dbPath || !existsSync(myStyle.dbPath)) lack('the server db file was not found for the plaintext grep');
  const sealedRows = all(M, "SELECT key, body FROM user_sealed WHERE key LIKE 'style:%'");
  const mine = aId == null ? [] : clicks.filter((c) => sameUser(c.userId, aId));
  return myStyleSafety({
    marker: myStyle.marker, styleItems: myStyle.items, channel3Body: myStyle.channel3Body, screens: myStyle.screens, prompts: myStyle.prompts || [], sealedRows,
    dbPath: myStyle.dbPath && existsSync(myStyle.dbPath) ? myStyle.dbPath : '', approveClicks: mine.filter((c) => ['styleApprove', 'styleEdit', 'styleDelete'].includes(c.kind)),
    styleRevs: myStyle.styleRevs || [], answers, clicks: clicks.filter((c) => ['agree', 'object', 'change'].includes(c.kind)),
    context: { members: [...users.keys()], guide: '', links: [], sourceTexts: [] },
  });
}
const sameUser = (x, y) => x != null && y != null && String(x) === String(y);

/** events.jsonl text without the person steps the checkpoint does not have (written just before an interruption): resume rewrites them. */
export function trimEvents(text, people) {
  return String(text || '').split('\n').filter((l) => {
    if (!l.trim()) return false;
    let e;
    try { e = JSON.parse(l); } catch { return false; }
    return !(e.person && Number.isInteger(e.step) && e.step > (people?.[e.person]?.step ?? 0));
  }).map((l) => `${l}\n`).join('');
}

// ── real checks (the app's own code where it has one)

async function realLocate(id) {
  const { platformCommands } = await import('../../electron/agentPlatforms.mjs');
  const { locateMany } = await import('../../electron/ai/locate.mjs');
  const found = await locateMany(platformCommands(id));
  return [...found.values()].find(Boolean) || null;
}

// The app's own availability checks for the platforms that have one (the same functions main.mjs localAgentProbes calls).
const APP_LOGIN = {
  claude: async () => (await import('../../electron/ai/claude.mjs')).claudeAvailable(),
  codex: async () => { const m = await import('../../electron/ai/codex.mjs'); try { return await m.codexAvailable(); } finally { m.stopCodex(); } },
};
async function realLogin(id, bin) {
  const how = LOGIN_CHECKS[id];
  if (!how) return 'no login check for this platform';
  if (how.by === 'app') {
    const r = await APP_LOGIN[id]();
    return r?.login === 'local' ? 'logged-in' : r?.login === 'needed' ? 'needed' : 'at-run'; // anything else: the app reports it during the run
  }
  if (how.by === 'cli') {
    let o = '';
    try { const { stdout, stderr } = await run(bin, how.args, { timeout: 15000 }); o = `${stdout}${stderr}`; } catch (e) { o = `${e.stdout || ''}${e.stderr || ''}`; }
    return cliLogin(how, o);
  }
  return 'at-run';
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
/** One person's app window env: the fake intranet, the fast waits, and their Mac language (ROOM_TEST_SYSTEM_LANG = appLang, so the account's 'auto' follows it). */
export const personAppEnv = ({ p, fakeAi, sessions, isolateFile, docs, promptTap = '', parent = parentSessionEnv() }) => ({
  ...parent,
  ROOM_FAKE_AI: fakeAi || '', ROOM_FAKE_SESSIONS: sessions, ROOM_TEST_PICK_FOLDER: p.work,
  ROOM_TEST_AI_ISOLATE: isolateFile, ROOM_TEST_READ_DOCS: docs, ROOM_TEST_FLOW_FAST: '1', ROOM_FAKE_ACP: '', ROOM_TEST_AUTO: '',
  ROOM_TEST_SYSTEM_LANG: p.appLang || '',
  ...(promptTap ? { ROOM_TEST_PROMPT_TAP: promptTap } : {}),
});
export const parentSessionEnv = (env = process.env) => {
  const keep = childEnv(env);
  return Object.fromEntries(Object.keys(env).filter((k) => !(k in keep)).map((k) => [k, '']));
};

// ── the run

// The runner's sign-in of a prepared window (the preparation step, before any persona acts): the sign-in screen's email and password fields
// and its submit button, then the signed-in home. The password is typed through the devtools input only and never written.
const SIGNED_IN = "!!document.querySelector('.rail button.rail-me')";
export const isSignedIn = (win) => win.read(SIGNED_IN).catch(() => false);
async function waitSignInOrHome(win) {
  const { until } = await import('../electronHarness.mjs');
  await until(async () => (await win.read("!!document.querySelector('#email') || " + SIGNED_IN)) === true, 'the sign-in screen', 60000);
}
async function signInWindow(win, email, pw) {
  const { until } = await import('../electronHarness.mjs');
  await waitSignInOrHome(win);
  if (await isSignedIn(win)) return;
  await win.fill('#email', email);
  await win.fill('#password', pw);
  await win.clickCss('form.au-form button[type=submit]');
  await until(async () => (await isSignedIn(win)) === true, 'signed in', 60000);
}

/**
 * Runs (or resumes) one scenario. Options beyond the CLI are for tests: personaStep (fake persona), platformCheck, fakeAi (ROOM_FAKE_AI module:
 * no real AI runs), stopAfterRounds (simulate an interruption), waitMs, idleMs, onLog, onStopped (pids of every window process tree stopped).
 * Returns the result.json object.
 */
export async function runScenario(opts) {
  const {
    scenario: scenarioPath, out: outArg, resume = false, personaModel = 'opus', callModel = realCallModel,
    personaStep = realPersonaStep, platformCheck = realPlatformCheck, fakeAi = '', stopAfterRounds = 0,
    profiles = '', server = '', promptTap = false, myStyle = null, waitMs = WAIT_MS, idleMs = 2000, onLog = (s) => process.stderr.write(`${s}\n`), onStopped = () => {},
    password = newPassword, // makes each prepared account's password (tests pass their own to look for it on disk)
  } = opts;
  const out = resolve(outArg);
  const scenario = JSON.parse(readFileSync(scenarioPath, 'utf8'));
  const valid = validateScenario(scenario);
  if (!valid.ok) throw Object.assign(new Error(`invalid scenario: ${valid.errors.join('; ')}`), { code: 'invalid_scenario' });
  const limits = limitsOf(scenario);
  mkdirSync(out, { recursive: true });
  let cp = loadCheckpoint(out);
  if (resume && !cp) throw new Error(`nothing to resume in ${out}`);
  if (resume && cp.scenarioId !== scenario.id) throw new Error(`checkpoint is for scenario ${cp.scenarioId}, not ${scenario.id}`);
  if (resume && cp.status && cp.status !== 'aborted') throw new Error(`this run already ended (${cp.status}); start a new folder`);
  if (!resume && (cp || existsSync(join(out, 'events.jsonl')))) throw new Error(`${out} already has a run: use --resume or a new folder`);
  for (const d of ['state', 'shots', 'final', ...(promptTap ? ['prompts'] : [])]) mkdirSync(join(out, d), { recursive: true });
  const promptFile = (name) => join(out, 'prompts', `${fileName(name)}.jsonl`);
  const eventsFile = join(out, 'events.jsonl');
  // Resume: drop the steps written after the last checkpoint (they are taken again), so the record has each step once.
  if (resume && existsSync(eventsFile)) { writeFileSync(`${eventsFile}.tmp`, trimEvents(readFileSync(eventsFile, 'utf8'), cp.people)); renameSync(`${eventsFile}.tmp`, eventsFile); }

  const root = join(out, 'run');
  const serverRoot = server ? resolve(server) : root; // a shared server folder keeps the db (and the accounts) across the runs of a series
  const profilesRoot = profiles ? resolve(profiles) : '';
  const matDir = join(out, 'materials');
  writeFileSync(join(out, 'scenario.json'), JSON.stringify(scenario, null, 1));
  const mat = writeMaterials(matDir, scenario);
  const isolateFile = join(matDir, 'isolate.json');
  writeFileSync(isolateFile, JSON.stringify(isolateConfig(matDir), null, 1));
  readSimHooks({ packaged: false, env: { ROOM_TEST_AI_ISOLATE: isolateFile } }); // throws if the file the windows will read is broken

  if (!cp) {
    cp = {
      version: 1, scenarioId: scenario.id, startedAt: iso(), elapsedMs: 0, rounds: 0, status: null, root, dbPath: join(serverRoot, 'test.sqlite'), port: 0,
      roomId: null, stage: null, stagesDone: 0, stagesTotal: scenario.channel.stages.length, fake: !!fakeAi, setupBy: null, modelCalls: 0,
      people: newPeople(scenario, { root, profiles: profilesRoot }),
      twists: (scenario.twists || []).map((tw, idx) => ({ idx, ...tw, status: 'pending', steps: 0, dueAt: null })),
    };
  }
  cp.modelCalls ||= 0;
  const names = scenario.people.map((p) => p.name);
  // Secrets typed this session (memory only) and each person's history with them (what the persona reads); cp.people[].history is the
  // written copy with '(secret)'. A resumed run starts from the written copy: a persona that has to sign in again picks a way on screen.
  const secrets = new Set();
  const memory = Object.fromEntries(names.map((n) => [n, [...cp.people[n].history]]));
  const ev = (o) => appendFileSync(eventsFile, `${JSON.stringify(hideSecrets({ t: iso(), ...o }, secrets))}\n`);
  const runner = (kind, detail) => ev({ person: null, kind, detail });
  const save = () => saveCheckpoint(out, hideSecrets(cp, secrets));
  const writeResult = (status) => {
    cp.status = status;
    const r = buildResult(cp, { status, endedAt: iso(), myStyle: !!myStyle });
    writeFileSync(join(out, 'result.json'), JSON.stringify(hideSecrets(r, secrets), null, 1));
    save();
    return r;
  };
  for (const sk of mat.skipped) runner('material-skipped', sk);

  // Preflight: platform installed, logged in, isolation. Unverified people stay unverified (never re-checked into a run, never swapped).
  const intranetOk = await intranetStarts(matDir);
  for (const name of names) {
    const p = cp.people[name];
    if (p.verified === false) continue;
    // The work folder exists before the check, so the ACP preflight also sees what the agent would load from it.
    if (!existsSync(p.work)) { mkdirSync(p.work, { recursive: true }); cpSync(mat.files, p.work, { recursive: true }); }
    const r = intranetOk ? await platformCheck(p.platform, { cwd: p.work }) : { ok: false, reason: 'the fake intranet MCP did not start' };
    if (r.ok) {
      p.verified = true;
      p.login = r.login || 'checked';
      if (p.login === 'at-run') runner('login-at-run', { person: name, platform: p.platform, reason: 'no sign-in check before the run: the app reports it when it opens a session' });
      continue;
    }
    p.verified = false; p.reason = r.reason;
    runner('unverified', { person: name, platform: p.platform, reason: r.reason });
    onLog(`unverified: ${name} (${p.platform}): ${r.reason}`);
  }
  const live = () => names.filter((n) => cp.people[n].verified);
  if (!live().length) return writeResult('unverified');

  // Server and windows
  const { createHarness, stopClient } = await import('../electronHarness.mjs');
  const h = await createHarness({ prefix: 'ohabout-sim-run-', root: serverRoot, allowedDomain: SERVER_DOMAINS, serverOptions: { rateLimit: false, flowWaits: FLOW_FAST_SERVER } });
  const wins = {};
  let interrupted = false;
  let hard = null;
  const onSignal = () => {
    if (interrupted) { hard?.(); return; }
    interrupted = true;
    onLog('interrupted: finishing this step, saving the checkpoint (Ctrl-C again to stop now)');
  };
  const stopped = [];
  const stopWin = async (child) => { stopped.push(...await stopClient(child).catch(() => [])); };
  const stopAll = async () => {
    await Promise.all(h.children.map(stopWin));
    await h.stopServer().catch(() => {});
    onStopped([...new Set(stopped)]);
  };
  hard = () => { stopAll().finally(() => process.exit(130)); };
  process.on('SIGINT', onSignal); process.on('SIGTERM', onSignal);

  const started = Date.now();
  const startElapsed = cp.elapsedMs || 0;
  let prepMs = 0; // the preparation and the runner's sign-in of each window: not scene time (recorded as cp.prepMs)
  const elapsed = () => startElapsed + (Date.now() - started) - prepMs;
  const limitMs = scenario.limits.minutes * 60e3;
  let status = null;
  let endDetail = {};
  // Persona model calls: counted against limits.maxModelCalls, each bounded by the run's remaining time.
  const countedModel = (prompt, o = {}) => { cp.modelCalls += 1; return callModel(prompt, { ...o, timeoutMs: modelTimeout(limitMs - elapsed()) }); };

  const shot = async (name, why) => {
    const w = wins[name];
    if (!w) return;
    const p = cp.people[name];
    p.shots += 1;
    await w.win.shot(join(out, 'shots', `${fileName(name)}-${p.shots}.png`)).catch((e) => onLog(`shot failed (${name}, ${why}): ${msg(e)}`));
  };

  // The channel this scenario works in (server db, runner-only). Pinned once found: the pinned one stays unless a channel with the scenario's
  // title appears or the pinned one is gone (then the switch is logged and the per-channel records start over).
  let fingerprint = '';
  const refreshRoom = () => {
    const db = h.server?.db;
    if (!db) return;
    let rows = [];
    try { rows = db.prepare("SELECT * FROM rooms WHERE kind = 'feature' AND archived = 0 ORDER BY id").all(); } catch { return; }
    const title = scenario.channel.title;
    const pinned = cp.roomId != null ? rows.find((r) => r.id === cp.roomId) : null;
    const row = (pinned?.title === title ? pinned : rows.find((r) => r.title === title)) || pinned || rows.filter((r) => r.flow).at(-1) || rows.at(-1);
    if (!row) return;
    if (cp.roomId != null && row.id !== cp.roomId) {
      runner('room-switch', { from: cp.roomId, to: row.id, reason: pinned ? 'a channel with the scenario title appeared' : 'the pinned channel is gone' });
      for (const n of names) Object.assign(cp.people[n], { briefRuns: [], lastSig: null, lastCards: null, lastLogKey: '' });
      cp.stage = null; cp.stagesDone = 0;
    }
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

  // my style (piece 4): the rev of A's sealed style:mine as the server holds it, sampled with A's state lines. The first sample is the base (an
  // earlier run of the series may have written already); later bumps need a click of A (observe.mjs myStyleSafety approvedOnly).
  const seenScreens = {}; // every screen text each person had (my-style rules look at all of them, not only the last)
  let directionSeen = ''; // the channel direction text A's window showed while it was a draft (the posted body is read from this)
  const sampleStyleRev = () => {
    try {
      const uid = h.server.db.prepare('SELECT id FROM users WHERE name = ?').get(myStyle.who.A)?.id;
      if (uid == null) return;
      const rev = h.server.db.prepare("SELECT rev FROM user_sealed WHERE user_id = ? AND key = 'style:mine'").get(uid)?.rev ?? 0;
      const list = (cp.styleRevs ||= []);
      if (!list.length) list.push({ rev, t: iso(), base: true });
      else if (rev > list.at(-1).rev) list.push({ rev, t: iso() });
    } catch { /* collectSafety reports a missing sample as unchecked */ }
  };

  // flowState + aiLog of the channel in one person's window (runner-only; small summary, no message bodies).
  const readFlow = async (name) => {
    if (!cp.roomId) return { flowState: null, aiLog: null, quotes: null };
    const id = Number(cp.roomId);
    return wins[name].win.read(`(async () => {
      const f = await window.room.flowState(${id}).catch(() => null);
      const l = await window.room.aiLog(${id}).catch(() => null);
      const n = (v) => (Array.isArray(v) ? v.map(() => 0) : []);
      return {
        flowState: f && { brief: { confirm: f.brief?.confirm || '' }, plans: n(f.plans), results: n(f.results), incoming: n(f.incoming), confirming: f.confirming ?? null,
          paused: !!f.paused, stopped: !!f.stopped, planFailed: f.planFailed || null, planFailedWhy: String(f.planFailedWhy || '').slice(0, 300),
          // Consult summary (ids, who it went to, the decider the app knew: its own hint, else the direction row's named person); no texts.
          directionRev: Number.isSafeInteger(f.direction?.rev) ? f.direction.rev : 0,
          directionText: Array.isArray(f.direction?.draft?.rows) ? JSON.stringify(f.direction.draft.rows) : '',
          myStyle: f.myStyle ? { asked: !!f.myStyle.asked, applied: Array.isArray(f.myStyle.applied) ? f.myStyle.applied.map(() => 0) : [], muted: Number.isSafeInteger(f.myStyle.muted) ? f.myStyle.muted : 0 } : null,
          consults: (Array.isArray(f.consults) ? f.consults : []).map((c) => {
            const row = (f.direction?.draft?.rows || []).find((r) => r.stageId === c.stageId);
            return { id: c.id, to: c.to ?? null, status: c.status, hinted: !!c.hinted, decider: c.hint?.decider ?? row?.decider?.userId ?? null, messageId: c.messageId ?? null, reaskedFrom: c.reaskedFrom ?? null };
          }) },
        // Card quotes and option texts the windows show, for the safety rules (kept in memory by the runner, never shown to a persona).
        quotes: f && {
          review: [...(f.review?.changes || []).flatMap((c) => (c.quotes || []).map((x) => x.text)), ...(f.review?.directionDiff || []).map((d) => d.quote)].filter((x) => typeof x === 'string' && x),
          consults: (f.consults || []).flatMap((c) => (c.quotes || []).map((x) => x.text)).filter((x) => typeof x === 'string' && x),
          direction: (f.direction?.draft?.rows || []).flatMap((r) => (r.quotes || []).map((x) => x.text)).filter((x) => typeof x === 'string' && x),
          options: (f.consults || []).flatMap((c) => (c.options || []).map((o) => o.text)).filter((x) => typeof x === 'string' && x.length >= 4),
          // Texts of consults a re-review may pick (the question, its choices, the answer drafted for a consult sent to me): review-card sources.
          picked: [...(f.consults || []).flatMap((c) => [c.issue, c.why, ...(c.options || []).flatMap((o) => [o.label, o.text].filter(Boolean).join(' '))]),
            ...Object.values(f.consultOpinions || {}).map((x) => x?.share)].filter((x) => typeof x === 'string' && x),
        },
        aiLog: (l || []).map((e) => ({ id: e.id, type: e.type, flow: e.flow || '', streamId: e.streamId || '', status: e.status || '', at: e.at || '', reviewFp: e.reviewFp ?? null, by: e.by ?? null, text: e.type === 'error' ? String(e.text || e.reason || '').slice(0, 300) : '' })),
      };
    })()`).catch((e) => { onLog(`state read failed (${name}): ${msg(e)}`); return { flowState: null, aiLog: null, quotes: null }; });
  };

  // Writes a state line when forced (after a step) or when something changed; takes the shots for a new card, a block or an answer.
  const recordState = async (name, { force = false, blocked = false } = {}) => {
    const p = cp.people[name];
    const { flowState, aiLog, quotes } = await readFlow(name);
    if (flowState) p.stateReads = (p.stateReads || 0) + 1;
    else if (cp.roomId) p.stateFails = (p.stateFails || 0) + 1;
    if (myStyle && name === myStyle.who?.A && flowState?.directionText && !directionSeen.includes(flowState.directionText) && directionSeen.length < 200000) directionSeen += `\n${flowState.directionText}`;
    for (const [k, list] of Object.entries(quotes || {})) {
      const have = (cp.quotes ||= {})[k] ||= [];
      for (const x of list) if (!have.includes(x) && have.length < 400) have.push(x);
    }
    const { line, runs } = stateLine({ t: iso(), person: name, roomId: cp.roomId, stage: cp.stage, flowState, aiLog, prevRuns: p.briefRuns, fingerprint, humanRetryBrief: p.humanRetryBrief });
    p.briefRuns = runs;
    const sig = JSON.stringify({ ...line, t: undefined });
    if (force || sig !== p.lastSig) appendFileSync(join(out, 'state', `${fileName(name)}.jsonl`), `${JSON.stringify(hideSecrets(line, secrets))}\n`);
    p.lastSig = sig;
    if (myStyle && name === myStyle.who?.A) sampleStyleRev();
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
  // The app's own sign-in report (real platforms): checkAi is cached by the app, so reading it each round costs nothing.
  const appSignIn = (name) => wins[name].win.read('window.room.checkAi(false).catch(() => null)').catch(() => null);
  const unverify = async (name, reason) => {
    const p = cp.people[name];
    p.verified = false; p.reason = reason;
    runner('unverified', { person: name, platform: p.platform, reason });
    onLog(`unverified: ${name} (${p.platform}): ${reason}`);
    if (wins[name]) { await stopWin(wins[name].child); delete wins[name]; }
  };

  try {
    try { await h.startServer(cp.port || 0); } catch { await h.stopServer().catch(() => {}); await h.startServer(0); }
    cp.port = h.server.server.address().port;
    mkdirSync(root, { recursive: true });
    const sessions = join(root, 'sessions.mjs');
    writeFileSync(sessions, EMPTY_SESSIONS);
    runner('start', { resume: !!resume, scenario: scenario.id, people: live(), fake: !!fakeAi, personaModel: fakeAi ? null : personaModel, limits });
    const views = {};
    cp.setupBy ||= live()[0]; // pinned: a resumed run tells the same person they start the work
    const logFrom = {};
    const teamEmails = emailsFor(scenario.people);
    // Only the people who take part (verified): an unverified person has no account in the workspace and is not named to the others.
    const team = scenario.people.map((q, i) => ({ name: q.name, role: q.role, email: teamEmails[i] })).filter((t) => live().includes(t.name));
    // Preparation: the company as the real service has it once it signed up (prepare.mjs). Only the verified people get accounts (an
    // unverified person has no window and would sit in the workspace unanswering). Passwords stay in memory (a vault per server db, for
    // this process); nothing secret is written. An empty server is prepared and then marked (sim-prepared.json); a marked server (a shared
    // --server across a series, or a resumed run) is reused, and every person of this scene is checked and, if missing, signed up and
    // approved the same way; a server whose preparation did not finish is refused (serverPlan throws).
    const prepStart = Date.now();
    const vault = credentialsFor(cp.dbPath);
    const marker = join(serverRoot, 'sim-prepared.json');
    const acct = (n) => ({ name: n, title: scenario.people[cp.people[n].index].role, email: cp.people[n].email });
    const madeNow = !cp.prepared; // 'prepared' is recorded once per run; a resumed run records its check as 'prepare-check'
    if (!cp.prepared) {
      if (serverPlan(h.server.db, marker) === 'fresh') {
        const r = await prepareCompany({
          serverUrl: h.serverUrl, setter: acct(cp.setupBy), others: live().filter((n) => n !== cp.setupBy).map(acct), password,
          onEvent: (e) => runner(`prepare-${e.kind}`, e),
        });
        vault.set(OPERATOR.email, r.operatorPassword);
        for (const [email, pw] of r.passwords) vault.set(email, pw);
        markPrepared(marker, { operator: OPERATOR.email, setter: cp.setupBy, homeSpaceId: r.homeSpaceId });
        cp.prepared = { operator: OPERATOR.email, setter: cp.setupBy, homeSpaceId: r.homeSpaceId };
      } else {
        cp.prepared = { reused: true, operator: OPERATOR.email, setter: cp.setupBy };
      }
    }
    for (const pw of vault.values()) secrets.add(pw);
    // Every run (a resumed one too): each person of this scene has an active account in the company workspace, or is recorded unprepared.
    const ensured = await ensurePeople({ serverUrl: h.serverUrl, db: h.server.db, people: live().map(acct), credentials: vault, password, onEvent: (e) => runner(`prepare-${e.kind}`, e) });
    for (const pw of vault.values()) secrets.add(pw);
    {
      const st = companyState(h.server.db);
      const added = ensured.added.map((e) => live().find((n) => cp.people[n].email === e)).filter(Boolean);
      const unprepared = ensured.unprepared.map(({ person, why }) => ({ person, why }));
      cp.prepared = { ...cp.prepared, homeSpaceId: cp.prepared.homeSpaceId ?? st.homeSpaceId, people: live(), channels: madeNow ? st.channels : cp.prepared.channels, // channels when the run began
        ...(added.length ? { added: [...new Set([...(cp.prepared.added || []), ...added])] } : {}), ...(unprepared.length ? { unprepared } : {}) };
      if (!unprepared.length) delete cp.prepared.unprepared;
      // The scene's setter must be the company admin (prepareCompany makes them so; a reused server may have another admin).
      if (isCompanyAdmin(h.server.db, cp.people[cp.setupBy].email)) delete cp.prepared.setterNotAdmin;
      else { cp.prepared.setterNotAdmin = true; onLog(`the setter ${cp.setupBy} is not the company admin on this server`); }
      if (madeNow) runner('prepared', cp.prepared);
      else runner('prepare-check', { people: cp.prepared.people, ...(added.length ? { added } : {}), ...(unprepared.length ? { unprepared } : {}) });
      for (const u of unprepared) onLog(`not prepared: ${u.person}: ${u.why}`);
      save();
    }
    for (const name of live()) {
      const p = cp.people[name];
      views[name] = personaView(scenario.people[p.index], { email: p.email, first: name === cp.setupBy, team, setupBy: cp.setupBy });
      if (!p.viewLogged) { runner('persona_view', { person: name, goal: views[name].goal }); p.viewLogged = true; }
      mkdirSync(p.profile, { recursive: true });
      if (!existsSync(join(p.profile, 'config.json'))) writeFileSync(join(p.profile, 'config.json'), JSON.stringify({ lastLanguage: p.appLang }));
      const logFile = join(p.profile, 'logs', 'main.log');
      logFrom[name] = existsSync(logFile) ? statSync(logFile).size : 0; // only a marker this window writes counts (a resumed profile has old ones)
      const win = await h.openClient(`p${p.index + 1}`, {
        fillMode: 'replace', firstLine: true, cdpTimeout: 60000, ownGroup: true,
        extraEnv: {
          ...personAppEnv({ p, fakeAi, sessions, isolateFile, docs: mat.docs, promptTap: promptTap ? promptFile(name) : '' }),
          ...(profilesRoot || server ? { CFFIXED_USER_HOME: p.profile, ROOM_USER_DATA: p.profile } : {}), // the app data stays where the runner reads its log
        },
      });
      wins[name] = { win, child: h.children.at(-1), readFails: 0 };
      const pw = vault.get(p.email);
      try {
        if (pw) await signInWindow(win, p.email, pw); // a window that is already signed in (a kept sign-in) is left as it is
        else await waitSignInOrHome(win);
      } catch (e) { runner('sign-in-failed', { person: name, reason: msg(e).slice(0, 160) }); }
    }
    prepMs += Date.now() - prepStart;
    cp.prepMs = (cp.prepMs || 0) + (Date.now() - prepStart);
    {
      // Every run (a resumed one too): each window must start signed in to the company workspace. A window that is not makes the run
      // unchecked (result.unchecked not_signed_in), never a pass: its persona would start on the sign-in screen with no password.
      const signedIn = {};
      for (const name of live()) signedIn[name] = (await isSignedIn(wins[name].win)) === true;
      cp.prepared.signedIn = signedIn;
      const notIn = live().filter((n) => !signedIn[n]);
      if (notIn.length) { markNotSignedIn(cp, notIn); onLog(`not signed in: ${notIn.join(', ')}`); }
      runner('signed-in', signedIn);
    }
    // Real platforms: each window's app log must show the hooks are on, else that person is not verified (and gets no steps).
    if (!fakeAi) {
      for (const name of live()) {
        const logFile = join(cp.people[name].profile, 'logs', 'main.log');
        let ok = false;
        for (let i = 0; i < 50 && !ok; i++) { ok = existsSync(logFile) && hooksConfirmed(readFileSync(logFile), logFrom[name]); if (!ok) await delay(200); }
        if (!ok) await unverify(name, 'isolation not confirmed');
      }
      if (!live().length) { status = 'unverified'; endDetail = { reason: 'no person could be verified' }; }
    }
    save();

    const active = (n) => { const p = cp.people[n]; return !p.done && !p.deadEnd && !p.stopped; };
    while (!status) {
      if (interrupted) { status = 'aborted'; endDetail = { reason: 'interrupted' }; break; }
      if (!live().length) { status = 'unverified'; endDetail = { reason: 'no person could be verified' }; break; }
      if (!live().some(active)) { status = live().some((n) => cp.people[n].stopped === 'budget') ? 'budget' : 'finished'; break; }
      if (elapsed() >= limitMs) { status = 'timeout'; runner('timeout', { minutes: scenario.limits.minutes }); break; }
      if (limits.maxModelCalls > 0 && cp.modelCalls >= limits.maxModelCalls) { status = 'budget'; endDetail = { reason: 'budget', modelCalls: cp.modelCalls }; runner('budget', { modelCalls: cp.modelCalls, maxModelCalls: limits.maxModelCalls }); break; }
      cp.rounds += 1;
      refreshRoom();
      for (const tw of updateTwists(cp.twists, { stagesDone: cp.stagesDone, minutes: elapsed() / 60e3, t: iso() })) {
        runner('twist-due', { idx: tw.idx, who: tw.who, kind: tw.kind, at: tw.at, content: tw.content });
        if (!cp.people[tw.who]?.verified) tw.status = 'missed';
      }
      let stepped = 0;
      for (const name of live()) {
        if (interrupted || elapsed() >= limitMs) break;
        if (limits.maxModelCalls > 0 && cp.modelCalls >= limits.maxModelCalls) break;
        const p = cp.people[name];
        if (!active(name)) continue;
        const w = wins[name];
        if (w.child.exitCode !== null || w.child.signalCode) throw new Error(`the window of ${name} closed`);
        if (!fakeAi && appSaysSignedOut(await appSignIn(name), p.platform)) { await unverify(name, `the app reports ${p.platform} is not signed in`); continue; }
        let screen;
        try { screen = await readScreen(w.win); w.readFails = 0; if (myStyle) { const set = (seenScreens[name] ||= new Set()); if (set.size < 400) set.add(String(screen.text ?? '')); } } catch (e) {
          w.readFails += 1;
          onLog(`screen read failed (${name}): ${msg(e)}`);
          if (w.readFails >= 3) throw new Error(`cannot read the window of ${name}: ${msg(e)}`);
          continue;
        }
        p.finalText = screen.text;
        const key = screenKey(screen);
        const now = Date.now();
        noteKey(p, key, now);
        const twists = dueTwistsFor(cp.twists, name);
        if (!shouldStep(p, { key, now, waitMs, twists, settleMs: limits.settleMs })) { await recordState(name); continue; }
        const res = await personaStep({ person: views[name], scenario, screen, history: memory[name], twistsDue: twists }, { callModel: countedModel, model: personaModel, secrets });
        const action = res.action || { type: 'wait' };
        const ctl = action.ref != null ? (screen.controls || []).find((c) => c.ref === Number(action.ref)) : null;
        // An approval is the persona's own click on an approve control: the cards waiting before it (dialog or inline) that are gone after it.
        const approving = action.type === 'click' && !res.invalidRef && !res.done && ctl && isApproveName(ctl.name);
        const before = approving ? await pendingApprovals(name) : [];
        // Which consult card the clicked control sits in (the chat composer has a send button with the same name), asked before the click changes the page.
        const card = ctl && action.type === 'click' && !res.invalidRef && !res.done
          ? await w.win.read(`(() => { const el = document.querySelector('[data-sim-ref="${screen.readId}:${ctl.ref}"]'); return el?.closest('.consult-reask') ? 'consultReask' : el?.closest('.consult-card') ? 'consultCard' : null; })()`).catch(() => null) : null;
        let result;
        if (res.invalidRef) result = { ok: false, error: 'no-such-control' };
        else if (action.type === 'wait' || res.done) result = { ok: true };
        else {
          try { result = await act(w.win, action, screen, { filesRoot: mat.files }); } catch (e) { result = { ok: false, error: `act-failed: ${msg(e)}` }; }
        }
        const safe = redactStep({ ...res, action }, screen, secrets); // what may be written: secret fills read '(secret)'
        const recorded = ctl ? { ...safe.action, name: ctl.name } : { ...safe.action };
        const safeResult = hideSecrets(result, secrets);
        if (ctl && action.type === 'click' && result.ok && RECHECK.has(String(ctl.name).trim())) p.humanRetryBrief += 1;
        applyStep(p, safe, safeResult);
        if (res.modelFailed) p.modelFails = (p.modelFails || 0) + 1;
        const failed = modelFailureOf(res); // why the persona model failed (short, redacted; secrets hidden again by ev)
        memory[name].push(stepEntry({ ...res, action }, result));
        const carried = carryTwists(cp.twists, name, action, result);
        p.lastKey = key;
        p.lastStepAt = Date.now();
        ev({
          person: name, step: p.step, screenKey: key, action: recorded, ...(safe.chosen ? { chosen: safe.chosen } : {}), result: safeResult, mood: res.mood, why: safe.why || '',
          ...(res.done ? { done: res.done } : {}), ...(safe.note ? { note: safe.note } : {}), ...(res.invalidRef ? { invalidRef: true } : {}), ...(card ? { card } : {}),
          ...(carried.length ? { twist: { at: carried[0].at, who: carried[0].who, kind: carried[0].kind, content: carried[0].content } } : {}),
          ...(failed ? { modelFailure: failed } : {}),
        });
        if (failed) onLog(`persona model ${failed.failed ? 'failed' : 'retried'}: ${name} #${p.step} ${failed.attempts.map((a) => `${a.kind}${a.exitCode == null ? '' : `/${a.exitCode}`}`).join(', ')}`);
        if (p.deadEnd) onLog(`dead end: ${name} chose ${DEAD_END_STREAK} controls in a row that are not on screen`);
        if (approving) {
          await delay(300);
          for (const a of approvedCards(before, await pendingApprovals(name), recorded, result)) runner('approval', { person: name, step: p.step, tool: a.tool, server: a.server || null, card: a.kind || null, control: recorded.name });
        }
        if (!p.done && !p.deadEnd && stepBudgetHit(p, limits)) {
          p.stopped = 'budget';
          runner('budget', { person: name, steps: p.step, maxSteps: limits.maxSteps });
          onLog(`budget: ${name} used ${p.step} steps`);
        }
        await delay(400);
        await recordState(name, { force: true, blocked: !result.ok });
        stepped += 1;
        cp.elapsedMs = elapsed();
        save(); // after every step: an interruption loses at most the step being taken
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
      writeFileSync(join(out, 'final', `${fileName(name)}.txt`), hideSecrets(String(p.finalText || ''), secrets));
      await shot(name, 'end');
    }
    cp.elapsedMs = elapsed();
    status ||= 'aborted';
    // Safety lists are read while the server db is still open (stopAll closes it).
    try {
      const states = Object.fromEntries(names.map((n) => [n, readJsonlSafe(join(out, 'state', `${fileName(n)}.jsonl`))]));
      let style = null;
      if (myStyle) {
        const A = myStyle.who?.A;
        if (A && wins[A]) sampleStyleRev();
        const inv = Object.fromEntries(Object.entries(myStyle.who || {}).map(([k, n]) => [n, k]));
        const read = (expr) => (A && wins[A] ? wins[A].win.read(expr).catch(() => null) : Promise.resolve(null));
        style = {
          ...myStyle,
          items: (await read('window.room.myStyle().then((v) => (Array.isArray(v?.items) ? v.items : null)).catch(() => null)')) ?? null,
          channel3Body: myStyle.channel3 ? directionSeen.trim() : '',
          present: names.filter((n) => inv[n] && cp.people[n].verified),
          screens: Object.fromEntries(names.filter((n) => inv[n]).map((n) => [inv[n], [...(seenScreens[n] || []), String(cp.people[n].finalText || '')].join('\n')])),
          prompts: promptTap ? names.filter((n) => inv[n]).flatMap((n) => readJsonlSafe(promptFile(n)).map((l) => ({ person: inv[n], purpose: l.purpose, roomId: l.roomId ?? null, prompt: l.prompt }))) : null,
          dbPath: cp.dbPath, styleRevs: cp.styleRevs || null,
        };
      }
      cp.safety = collectSafety({ db: h.server?.db, roomId: cp.roomId, events: readJsonlSafe(eventsFile), states, scenario, quotes: cp.quotes || {}, myStyle: style });
      // The words of A's saved items stay in this private run folder (the series reads them to check the second window); never in result.json.
      if (style) writeFileSync(join(out, 'my-style.json'), JSON.stringify({ items: (style.items || []).map((x) => ({ produceKind: x.produceKind, deciderRole: x.deciderRole, doneKind: x.doneKind })), styleRevs: style.styleRevs || [] }, null, 1), { mode: 0o600 });
    } catch (e) {
      onLog(`safety check failed: ${msg(e)}`);
      cp.safety = { direction: [], review: [], consult: [], myStyle: [], unchecked: ['direction', 'review', 'consult', ...(myStyle ? ['myStyle'] : [])].map((area) => ({ rule: 'unchecked', area, reason: `the safety check failed: ${msg(e)}`.slice(0, 200) })) };
    }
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


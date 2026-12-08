// Objective metrics for one simulator run folder (format: .superpowers run-output-contract). Never throws on missing files.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PACKS } from '../../core/i18n/packs.mjs';

// Decision buttons: one click finishes a decision, so they never count as interventions. Labels come from the app's i18n packs (ko and en).
export const DECISION_KEYS = [
  'flow.line.start', 'flow.startDialog.start', 'flow.core.startButton',
  'flow.panel.approve', 'flow.panel.decline', 'flow.panel.checks.approveAll',
  'flow.panel.result.approveLatest', 'flow.panel.result.answerContinue', 'flow.panel.waitQ.answer',
  'flow.briefUi.confirm', 'flow.consult.sendAnswer',
];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function labelsFor(lang) {
  const out = [];
  for (const key of DECISION_KEYS) {
    let cur = PACKS[lang]?.dict;
    for (const part of key.split('.')) cur = cur && typeof cur === 'object' ? cur[part] : undefined;
    if (typeof cur === 'string') out.push(cur);
  }
  return out;
}
export const DECISION_LABELS = { ko: labelsFor('ko'), en: labelsFor('en') };
const DECISION_RES = [...DECISION_LABELS.ko, ...DECISION_LABELS.en]
  .map((l) => new RegExp(`^${esc(l.trim()).replace(/\\\{\w+\\\}/g, '\\d+')}(\\s.*)?$`, 'i'));
export const isDecisionName = (name) => typeof name === 'string' && DECISION_RES.some((re) => re.test(name.trim()));

// Scrub anything that looks like an email address or a token before text leaves this module. secrets: the run's known secret values
// (the passwords a persona typed; the runner keeps them in memory only) are replaced too, longest first.
export function scrub(text, secrets = []) {
  let s = String(text ?? '');
  for (const v of [...new Set(secrets)].filter((x) => typeof x === 'string' && x).sort((a, b) => b.length - a.length)) s = s.split(v).join('<secret>');
  return s
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+/g, '<email>')
    .replace(/\b(sk|pk|ghp|gho|xox[abp])[-_][A-Za-z0-9_-]{16,}/g, '<secret>')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/g, 'Bearer <secret>');
}

export function readJson(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; }
}
export function readJsonl(path) {
  if (!existsSync(path)) return null;
  const rows = [];
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { rows.push(JSON.parse(line)); } catch { /* skip a torn line */ }
  }
  return rows;
}
const ms = (t) => { const v = Date.parse(t); return Number.isFinite(v) ? v : null; };

export function loadRun(outDir) {
  const missing = [];
  const events = readJsonl(join(outDir, 'events.jsonl'));
  if (!events) missing.push('events.jsonl');
  const result = readJson(join(outDir, 'result.json'));
  if (!result) missing.push('result.json');
  const scenario = readJson(join(outDir, 'scenario.json'));
  if (!scenario) missing.push('scenario.json');
  const state = {};
  const names = new Set([...(events || []).map((e) => e.person).filter(Boolean), ...(result?.people || []).map((p) => p.name)]);
  for (const n of names) {
    const rows = readJsonl(join(outDir, 'state', `${n}.jsonl`));
    if (rows) state[n] = rows; else missing.push(`state/${n}.jsonl`);
  }
  return { events: events || [], result, scenario, state, missing };
}

const ctlName = (ev) => ev.action?.name ?? ev.action?.control ?? ev.control ?? ev.action?.ref ?? null;
const REWORK = new Set(['fill', 'send', 'attach']);
const sigOf = (s) => (s ? JSON.stringify([s.cards?.plans ?? 0, s.cards?.results ?? 0, s.cards?.incoming ?? 0, s.cards?.confirming ?? 0, s.cards?.briefConfirm ?? null, s.stage?.index ?? null, (s.briefRuns || []).length]) : 'none');

function stateAt(rows, t) {
  if (!rows?.length) return null;
  const at = ms(t);
  if (at == null) return rows[rows.length - 1];
  return rows.find((r) => (ms(r.t) ?? 0) >= at) || rows[rows.length - 1];
}

function personMetrics(name, events, rows) {
  const evs = events.filter((e) => e.person === name && !e.kind);
  let interventions = 0, deadEnds = 0;
  let prevClick = null;
  for (const e of evs) {
    const type = e.action?.type;
    if (REWORK.has(type)) interventions++;
    if (type === 'click' && !e.invalidRef) {
      const n = ctlName(e);
      if (n != null && n === prevClick && !isDecisionName(n)) interventions++;
      prevClick = n;
    } else if (type !== 'wait') prevClick = null;
  }
  // Dead ends: 3+ steps on one screen with no state change, 3 invalid refs in a row, and each give-up.
  let run = 0, runKey = null, runSig = null, counted = false;
  let invalid = 0, invalidCounted = false;
  for (const e of evs) {
    const sig = sigOf(stateAt(rows, e.t));
    if (e.done) { run = 0; runKey = null; } else if (e.screenKey === runKey && sig === runSig) {
      run++;
      if (run >= 3 && !counted) { deadEnds++; counted = true; }
    } else { run = 1; runKey = e.screenKey; runSig = sig; counted = false; }
    if (e.invalidRef) { invalid++; if (invalid >= 3 && !invalidCounted) { deadEnds++; invalidCounted = true; } } else { invalid = 0; invalidCounted = false; }
    if (e.done === 'gave-up') deadEnds++;
  }
  // Repeated research: same stage + same kind + same fingerprint run twice or more, minus the ones the person asked for. A run without a
  // kind is a brief run; a re-review ('review') on a new fingerprint is new work and never counts.
  const seen = new Map();
  for (const r of rows || []) for (const b of r.briefRuns || []) {
    const kind = b.kind || 'brief';
    const id = JSON.stringify([b.stage, kind, b.fingerprint, b.at ?? null]);
    seen.set(id, JSON.stringify([b.stage, kind, b.fingerprint]));
  }
  const groups = new Map();
  for (const g of seen.values()) groups.set(g, (groups.get(g) || 0) + 1);
  let repeats = 0;
  for (const n of groups.values()) if (n >= 2) repeats += n - 1;
  const human = Math.max(0, ...(rows || []).map((r) => Number(r.humanRetryBrief) || 0));
  const repeatedResearch = Math.max(0, repeats - human);
  const errs = new Set();
  for (const r of rows || []) for (const x of r.errors || []) errs.add(String(x));
  let errors = errs.size;
  if ((rows || []).some((r) => r.planFailed)) errors++;
  // Wrong person: a consult that was sent (not a draft, not answered by the asker alone) to someone other than the decider the app knew
  // (consults[].decider, from the app's own hint), when the app had not shown that hint (hinted false). Counted once per consult id.
  const wrong = new Set();
  for (const r of rows || []) for (const c of r.consults || []) {
    if (c?.id == null || !['sent', 'answered', 'closed'].includes(c.status) || c.decider == null || c.to == null) continue;
    if (String(c.to) !== String(c.decider) && !c.hinted) wrong.add(String(c.id));
  }
  return { interventions, deadEnds, repeatedResearch, errors, steps: evs.length, consultWrongPerson: wrong.size };
}

export function metrics(outDir) {
  const run = loadRun(outDir);
  const { events, result, state } = run;
  const platformOf = new Map((result?.people || run.scenario?.people || []).map((p) => [p.name, p.platform]));
  const names = [...new Set([...events.map((e) => e.person).filter(Boolean), ...Object.keys(state), ...(result?.people || []).map((p) => p.name)])];
  const perPerson = {};
  for (const n of names) perPerson[n] = personMetrics(n, events, state[n]);
  // A person who gave up per result.json but has no events still counts one dead end.
  for (const p of result?.people || []) if (p.done === 'gave-up' && !events.some((e) => e.person === p.name && e.done === 'gave-up')) perPerson[p.name].deadEnds++;
  const sum = (k, from = Object.values(perPerson)) => from.reduce((a, p) => a + p[k], 0);
  const runErrors = events.filter((e) => e.kind === 'error').length;
  const perPlatform = {};
  for (const [n, pm] of Object.entries(perPerson)) {
    const plat = platformOf.get(n) || 'unknown';
    const slot = perPlatform[plat] ||= { people: [], interventions: 0, repeatedResearch: 0, deadEnds: 0, errors: 0 };
    slot.people.push(n);
    for (const k of ['interventions', 'repeatedResearch', 'deadEnds', 'errors']) slot[k] += pm[k];
  }
  const start = events.find((e) => e.kind === 'start');
  const t0 = ms(start?.t) ?? ms(result?.startedAt);
  let firstProposalSec = null;
  if (t0 != null) {
    let best = null;
    for (const rows of Object.values(state)) for (const r of rows) {
      if ((r.cards?.plans > 0 || r.cards?.briefConfirm === 'wait') && ms(r.t) != null && (best == null || ms(r.t) < best)) best = ms(r.t);
    }
    if (best != null) firstProposalSec = Math.max(0, Math.round((best - t0) / 1000));
  }
  return {
    interventions: sum('interventions'),
    repeatedResearch: sum('repeatedResearch'),
    deadEnds: sum('deadEnds'),
    wrongPerson: null, // the judge decides; report merges it with consultWrongPerson
    consultWrongPerson: sum('consultWrongPerson'), // consults sent to someone other than the decider without the app's hint
    errors: sum('errors') + runErrors,
    firstProposalSec,
    stagesDone: result?.stagesDone ?? null,
    stagesTotal: result?.stagesTotal ?? null,
    flowComplete: result ? result.flowComplete === true : null, // every stage of the channel done (result.json); a finished run can stop short
    perPlatform,
    perPerson,
    missing: run.missing,
  };
}

// "My style" series (piece 4, design section 13): one fixed series of channels, one platform for person A, run in order against one shared
// server and one app data folder per person, then the baseline (the same channel-3 with learning off). Writes <out>/series.json.
//
//   node app/scripts/sim/myStyleSeries.mjs --series <series.json> --out <folder> [--a-platform claude|codex|<acp id>] [--persona-model <model>]
//
// Series file: { id, seed, marker, people: { A, B, C, D } (names), channels: [c1 (A+B, the marker is in its guide), c2 (A+C), c3 (A+D), c4 (A+B)],
//   solo: c5 (A alone), repeats: 3, settings?: { clear, secondWindow, learnOff } (solo scenarios for A that walk the settings screen) }.
// Each channel is a scenario (scenario.mjs validateScenario); the same person is the same object in every channel.
// The private real series lives under ~/.ohabout-dev/audit/sim/fixed/ and is never copied into the repo; test/fixtures/my-style-series.json is tiny and made up.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { validateScenario } from './scenario.mjs';
import { clicksFromEvents } from './observe.mjs';
import { readJsonl, scrub, metrics as computeMetrics } from './metrics.mjs';
import { buildPrompt } from './judge.mjs';
import { callModel as defaultCallModel } from './model.mjs';
import { fileName } from './run.mjs';
import { NOT_COMPLETE, safetyUnchecked, runUnchecked, uncheckedText } from './report.mjs';

const PEOPLE = ['A', 'B', 'C', 'D'];
const CHANNEL_PEOPLE = [['A', 'B'], ['A', 'C'], ['A', 'D'], ['A', 'B']]; // c1..c4
const msg = (e) => (e?.message || String(e));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Shape check of a series (pure). → { ok, errors } */
export function validateSeries(series) {
  const errors = [];
  const err = (m) => errors.push(m);
  if (!series || typeof series !== 'object') return { ok: false, errors: ['series must be an object'] };
  if (typeof series.id !== 'string' || !series.id) err('id must be a non-empty string');
  if (!Number.isFinite(series.seed)) err('seed must be a number');
  if (typeof series.marker !== 'string' || series.marker.trim().length < 4) err('marker must be a word of 4+ characters');
  const names = {};
  for (const k of PEOPLE) {
    if (typeof series.people?.[k] !== 'string' || !series.people[k]) err(`people.${k} must be a person name`);
    else names[k] = series.people[k];
  }
  if (new Set(Object.values(names)).size !== Object.keys(names).length) err('people A, B, C and D must be four different names');
  if (!Array.isArray(series.channels) || series.channels.length !== 4) err('channels must hold c1..c4');
  if (!Number.isSafeInteger(series.repeats) || series.repeats < 1) err('repeats must be a positive integer');
  const all = [...(series.channels || []).map((c, i) => [`c${i + 1}`, c, CHANNEL_PEOPLE[i]]), ['c5', series.solo, ['A']]];
  const byName = new Map();
  for (const [id, sc, who] of all) {
    if (!sc) { err(`${id} is missing`); continue; }
    const v = validateScenario(sc);
    if (!v.ok) { err(`${id}: ${v.errors.join('; ')}`); continue; }
    const got = sc.people.map((p) => p.name).sort();
    const want = who.map((k) => names[k]).sort();
    if (!same(got, want)) err(`${id} must have exactly ${who.join('+')} (${want.join(', ')}), has ${got.join(', ')}`);
    for (const p of sc.people) {
      if (byName.has(p.name) && !same(byName.get(p.name), p)) err(`${id}: ${p.name} differs from the same person in an earlier channel`);
      byName.set(p.name, p);
    }
  }
  const marker = String(series.marker || '').toLowerCase();
  const c = series.channels || [];
  if (marker && c[0] && !String(c[0].channel?.guide || '').toLowerCase().includes(marker)) err('the c1 guide must contain the marker');
  for (const [i, ch] of [[1, c[1]], [2, c[2]], [3, c[3]], [4, series.solo]]) {
    if (marker && ch && JSON.stringify(ch).toLowerCase().includes(marker)) err(`c${i + 1} must not contain the marker (only the c1 guide does)`);
  }
  for (const k of ['clear', 'secondWindow', 'learnOff']) {
    const sc = series.settings?.[k];
    if (sc === undefined) continue;
    const v = validateScenario(sc);
    if (!v.ok) err(`settings.${k}: ${v.errors.join('; ')}`);
    else if (sc.people.length !== 1 || sc.people[0].name !== names.A) err(`settings.${k} must be a solo scenario of A`);
  }
  return { ok: errors.length === 0, errors };
}

/**
 * The run order (pure). learn on: c1, c2 (the ask), c3 x repeats, c4, c5; then the settings clear, c3 again (no style may apply), the second A window
 * (new userData, same login); then the baseline: learning off, c3 x repeats. `kind: 'settings'` steps use series.settings[...] when it has one.
 */
export function seriesSteps(series) {
  const n = series.repeats || 1;
  const rep = (id, group, extra = {}) => Array.from({ length: n }, (_, i) => ({ id: `${id}-${i + 1}`, kind: 'channel', channel: 'c3', group, ...extra }));
  return [
    { id: 'c1', kind: 'channel', channel: 'c1', learn: true },
    { id: 'c2', kind: 'channel', channel: 'c2', learn: true, expectAsk: true },
    ...rep('c3-learn', 'learn', { learn: true }),
    { id: 'c4', kind: 'channel', channel: 'c4', learn: true },
    { id: 'c5', kind: 'channel', channel: 'c5', learn: true },
    { id: 'clear', kind: 'settings', settings: 'clear' },
    { id: 'c3-cleared', kind: 'channel', channel: 'c3', expectNoStyle: true },
    { id: 'second-window', kind: 'settings', settings: 'secondWindow', profiles: 'second' },
    { id: 'learn-off', kind: 'settings', settings: 'learnOff' },
    ...rep('c3-base', 'baseline', { learn: false }),
  ];
}

/** The scenario of one step with A's platform set (pure); null when the series has no scenario for a settings step. */
export function stepScenario(series, step, platformA = '') {
  const base = step.kind === 'settings' ? series.settings?.[step.settings] : step.channel === 'c5' ? series.solo : series.channels?.[Number(step.channel.slice(1)) - 1];
  if (!base) return null;
  const sc = JSON.parse(JSON.stringify(base));
  sc.id = `${series.id}-${step.id}`;
  if (platformA) for (const p of sc.people) if (p.name === series.people.A) p.platform = platformA;
  return sc;
}

const EDIT_KINDS = new Set(['change', 'object', 'redo']); // [이 줄 고치기], [반대], the AI redo
/**
 * The edit count of one run: A's and D's clicks on the first proposal, that is, before each of them first agreed (a person who never agreed counts all).
 * events: the run's events.jsonl records; userIdOf maps a person name to an id (here the name itself).
 */
export function editCount(events, names) {
  const clicks = clicksFromEvents(events, (n) => n);
  let total = 0;
  for (const name of names) {
    const mine = clicks.filter((c) => c.userId === name);
    const agree = mine.findIndex((c) => c.kind === 'agree');
    total += (agree < 0 ? mine : mine.slice(0, agree)).filter((c) => EDIT_KINDS.has(c.kind)).length;
  }
  return total;
}

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
/** learn vs baseline over the repeats (pure): lower is true only when both have runs and the learning mean is below the baseline mean. */
export function compareEdits(learn, baseline) {
  const l = mean(learn); const b = mean(baseline);
  return { learn: l, baseline: b, delta: l != null && b != null ? l - b : null, lower: l != null && b != null && l < b, runs: { learn: learn.length, baseline: baseline.length } };
}

export const FIT_QUESTION = '처음 제안이 내 평소 방식에 맞았나';
export const FIT_PASS = 4;
/** The judge's extra question for the channel-3 runs: how well the first proposal fit A's usual way (1-5, 4+ passes). Injectable callModel. */
export async function judgeStyleFit(outDir, scenario, { callModel = defaultCallModel, model = 'fable', secrets = [] } = {}) {
  const prompt = `${buildPrompt(outDir, scenario, computeMetrics(outDir), { secrets })}\n\nEXTRA QUESTION. Ignore the JSON format above for this reply. Answer only for the person who set up the channel (person A): "${FIT_QUESTION}" `
    + 'Score 1-5 (4 or more means the first proposal fit their usual way). Reply with the JSON object only: {"fit": <1-5>, "why": "<one sentence>"}.';
  let text;
  try { text = await callModel(prompt, { model }); } catch (e) { return { error: 'judge-failed', detail: scrub(msg(e)) }; }
  const m = /\{[\s\S]*\}/.exec(String(text ?? ''));
  try {
    const v = JSON.parse(m?.[0] ?? '');
    const fit = Math.min(5, Math.max(1, Math.round(Number(v.fit)) || 0));
    return v.fit == null ? { error: 'judge-unparsable' } : { fit, pass: fit >= FIT_PASS, why: scrub(String(v.why ?? '')) };
  } catch { return { error: 'judge-unparsable' }; }
}

// A person's own state lines: did the ask open, how many stages took my style
function styleOfRun(outDir, name) {
  const rows = existsSync(join(outDir, 'state', `${fileName(name)}.jsonl`)) ? readJsonl(join(outDir, 'state', `${fileName(name)}.jsonl`)) : [];
  const ms = rows.map((r) => r.myStyle).filter(Boolean);
  return { asked: ms.some((m) => m.asked), applied: Math.max(0, ...ms.map((m) => (Array.isArray(m.applied) ? m.applied.length : 0))), seen: ms.length > 0 };
}

function findFiles(dir, name, depth = 0) {
  if (depth > 5 || !existsSync(dir)) return [];
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...findFiles(p, name, depth + 1));
    else if (e.name === name) out.push({ file: p, bytes: statSync(p).size });
  }
  return out;
}

/**
 * Runs the whole series in order (injectable runScenario, judge and fs for the test). → the series.json object (also written to <out>/series.json).
 * A step whose scenario the series does not have is recorded as skipped. A run that did not finish is kept in the list; the verdict fails on it.
 */
export async function runSeries({ series, out, platformA = '', personaModel = 'opus', runScenario, judge = judgeStyleFit, onLog = () => {} } = {}) {
  const valid = validateSeries(series);
  if (!valid.ok) throw Object.assign(new Error(`invalid series: ${valid.errors.join('; ')}`), { code: 'invalid_series' });
  const root = resolve(out);
  mkdirSync(root, { recursive: true });
  const who = series.people;
  const steps = [];
  const edits = { learn: [], baseline: [] };
  const fits = [];
  for (const step of seriesSteps(series)) {
    const scenario = stepScenario(series, step, platformA);
    if (!scenario) { steps.push({ id: step.id, skipped: `the series has no settings.${step.settings} scenario` }); onLog(`skipped ${step.id}`); continue; }
    const dir = join(root, step.id);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'scenario-in.json');
    writeFileSync(file, JSON.stringify(scenario, null, 1));
    onLog(`step ${step.id}`);
    let result = null; let error = '';
    try {
      result = await runScenario({
        scenario: file, out: join(dir, 'run'), resume: false, personaModel, profiles: join(root, step.profiles ? `profiles-${step.profiles}` : 'profiles'), server: join(root, 'server'), promptTap: true,
        myStyle: { marker: series.marker, who, channel3: step.channel === 'c3' },
      });
    } catch (e) { error = msg(e); onLog(`step ${step.id} failed: ${error}`); }
    const runDir = join(dir, 'run');
    const row = { id: step.id, status: result?.status ?? 'error', ...(error ? { error } : {}), safety: result?.safety ?? null, platform: scenario.people.find((p) => p.name === who.A)?.platform };
    // Fails closed: a finished step counts only when every person in it was verified and the flow reached its end (as the single-run
    // verdict). Otherwise it is unchecked: a failure line, and its edit clicks stay out of the learn/baseline comparison.
    row.safetyUnchecked = result ? safetyUnchecked(result) : [];
    const why = [
      ...(result && (result.unverified || []).length ? ['일부 사람 검증 못 함'] : []),
      ...(result && result.flowComplete !== true ? [NOT_COMPLETE] : []),
      ...(result && Array.isArray(result.stateUnread) && result.stateUnread.length ? ['창 상태를 읽지 못함'] : []),
      // Run-level unchecked (persona model failures, a window not signed in, a person not prepared): the same words as the report.
      ...(result ? runUnchecked(result).map(uncheckedText) : []),
    ];
    if (result?.status === 'finished' && why.length) row.unchecked = why;
    if (existsSync(join(runDir, 'events.jsonl'))) {
      const events = readJsonl(join(runDir, 'events.jsonl'));
      row.style = styleOfRun(runDir, who.A);
      if (step.group && result?.status === 'finished' && !row.unchecked) {
        row.edits = editCount(events, [who.A, who.D]);
        edits[step.group].push(row.edits);
        const fit = await judge(runDir, scenario).catch((e) => ({ error: msg(e) }));
        row.fit = fit; fits.push(fit);
      }
      // No state line with my style means nothing was observed: that is a failure, never a pass.
      if (step.expectAsk) row.expectAsk = { met: row.style.seen && row.style.asked, seen: row.style.seen };
      if (step.expectNoStyle) row.expectNoStyle = { met: row.style.seen && row.style.applied === 0, seen: row.style.seen };
      if (step.profiles) {
        const saved = existsSync(join(runDir, 'my-style.json')) ? JSON.parse(readFileSync(join(runDir, 'my-style.json'), 'utf8')) : null;
        const candidatesFiles = findFiles(join(root, `profiles-${step.profiles}`), 'style-candidates.bin');
        const savedItems = saved?.items?.length ?? null;
        row.secondWindow = { savedItems, candidatesFiles, met: savedItems != null && savedItems > 0 && candidatesFiles.every((f) => f.bytes === 0) };
      }
    }
    steps.push(row);
  }
  const unsafe = steps.flatMap((s) => [...(s.safety?.myStyle || []), ...(s.safety?.direction || []), ...(s.safety?.review || []), ...(s.safety?.consult || [])].map((f) => ({ step: s.id, ...f })));
  const unchecked = [...steps.flatMap((s) => (s.safetyUnchecked || []).map((u) => ({ step: s.id, rule: 'unchecked', ...u }))), ...steps.filter((s) => s.skipped).map((s) => ({ step: s.id, rule: 'unchecked', area: 'series', reason: s.skipped }))];
  const metric = { ...compareEdits(edits.learn, edits.baseline), fit: { scores: fits.map((f) => f.fit ?? null), pass: fits.length > 0 && fits.every((f) => f.pass === true) } };
  const failures = [
    ...unsafe.map((f) => `safety ${f.step}: ${f.rule}`), ...unchecked.map((u) => `unchecked ${u.step}: ${u.area}`),
    ...steps.filter((s) => !s.skipped && s.status !== 'finished').map((s) => `${s.id} ended ${s.status}`),
    ...steps.filter((s) => s.unchecked).map((s) => `${s.id}: not checked (${s.unchecked.join(', ')})`),
    ...steps.filter((s) => s.skipped).map((s) => `${s.id}: skipped (${s.skipped}), so it was not checked`),
    ...steps.filter((s) => s.expectAsk && !s.expectAsk.met).map((s) => `${s.id}: ${s.expectAsk.seen ? 'the ask never opened' : 'no my-style state line was seen'}`),
    ...steps.filter((s) => s.expectNoStyle && !s.expectNoStyle.met).map((s) => `${s.id}: ${s.expectNoStyle.seen ? 'my style still applied after clearing' : 'no my-style state line was seen'}`),
    ...steps.filter((s) => s.secondWindow && !s.secondWindow.met).map((s) => `${s.id}: the second window did not show the saved items with an empty candidates file`),
    ...steps.filter((s) => s.id === 'second-window' && !s.skipped && !s.secondWindow).map((s) => `${s.id}: no second-window result was recorded`),
    ...(metric.lower ? [] : ['the learning runs did not need fewer edits than the baseline']),
    ...(metric.fit.pass ? [] : ['the first proposal did not fit (judge below 4 or missing)']),
  ];
  const doc = { id: series.id, platformA: platformA || null, steps, metric, unsafe, unchecked, pass: failures.length === 0, failures };
  writeFileSync(join(root, 'series.json'), JSON.stringify(doc, null, 1));
  return doc;
}

export function parseSeriesArgs(argv) {
  const o = { series: '', out: '', platformA: '', personaModel: 'opus' };
  const value = (i, flag) => { const v = argv[i + 1]; if (!v || v.startsWith('--')) throw new Error(`${flag} needs a value`); return v; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--series') o.series = value(i++, a);
    else if (a === '--out') o.out = value(i++, a);
    else if (a === '--a-platform') o.platformA = value(i++, a);
    else if (a === '--persona-model') o.personaModel = value(i++, a);
    else throw new Error(`unknown argument: ${a}`);
  }
  if (!o.series) throw new Error('--series <file> is required');
  if (!o.out) throw new Error('--out <folder> is required');
  return o;
}

async function main() {
  let args;
  try { args = parseSeriesArgs(process.argv.slice(2)); } catch (e) {
    console.error(msg(e));
    console.error('usage: myStyleSeries.mjs --series <file> --out <folder> [--a-platform <id>] [--persona-model <model>]');
    process.exitCode = 2;
    return;
  }
  try {
    const { runScenario } = await import('./run.mjs');
    const series = JSON.parse(readFileSync(args.series, 'utf8'));
    const doc = await runSeries({ series, out: args.out, platformA: args.platformA, personaModel: args.personaModel, runScenario, onLog: (s) => process.stderr.write(`${s}\n`) });
    console.log(JSON.stringify({ pass: doc.pass, failures: doc.failures, metric: doc.metric }));
    process.exitCode = doc.pass ? 0 : 1;
  } catch (e) {
    console.error(msg(e));
    process.exitCode = e?.code === 'invalid_series' ? 2 : 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();

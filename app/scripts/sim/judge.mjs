// Judge model: per-person satisfaction and findings for one run folder. Takes an injectable callModel.
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { callModel as defaultCallModel, describeModelError } from './model.mjs';
import { loadRun, metrics as computeMetrics, scrub } from './metrics.mjs';

const PROMPT = join(dirname(fileURLToPath(import.meta.url)), 'prompts', 'judge.md');
const EVENT_NOTE_MAX = 300;
const SCREEN_MAX = 3000;

function finalScreens(outDir, people) {
  const out = [];
  const one = (label, file) => { if (existsSync(file)) out.push(`### ${label}\n${readFileSync(file, 'utf8').slice(-SCREEN_MAX)}`); };
  one('(all)', join(outDir, 'final-screen.txt'));
  for (const p of people) one(p, join(outDir, 'final', `${p}.txt`));
  return out.length ? out.join('\n\n') : '(not recorded in this run)';
}

function eventLines(events) {
  return events.map((e) => {
    if (e.kind === 'persona_view') return null; // given whole in the scenario below
    if (e.kind) return `[${e.kind}] ${typeof e.detail === 'string' ? e.detail : JSON.stringify(e.detail ?? '')}`.slice(0, EVENT_NOTE_MAX);
    const a = e.action?.type ? `${e.action.type}${e.action.name ? ` "${e.action.name}"` : ''}` : '-';
    const bits = [`${e.person}#${e.step}`, a, e.result?.ok === false ? `FAILED:${e.result.error ?? ''}` : '', `mood=${e.mood}`, e.done ? `done=${e.done}` : '', e.invalidRef ? 'invalid-ref' : '', e.twist ? `twist=${e.twist.kind ?? ''}` : '', `why: ${e.why ?? ''}`, e.note ? `note: ${e.note}` : ''];
    return bits.filter(Boolean).join(' | ').slice(0, EVENT_NOTE_MAX * 2);
  }).filter((x) => x != null).join('\n');
}

// The goal text each persona was shown (runner 'persona_view' events): the judge reads the same words, not the scenario's shorter goal.
export function shownScenario(scenario, events) {
  const views = new Map((events || []).filter((e) => e.kind === 'persona_view' && e.detail?.person).map((e) => [e.detail.person, e.detail.goal]));
  if (!scenario || !views.size) return scenario;
  return { ...scenario, people: (scenario.people || []).map((p) => (views.has(p.name) ? { ...p, goal: views.get(p.name) } : p)) };
}

export function buildPrompt(outDir, scenario, met, { secrets = [] } = {}) {
  const run = loadRun(outDir);
  const people = (scenario?.people || run.result?.people || []).map((p) => p.name);
  const view = { ...met }; delete view.perPerson;
  return scrub(readFileSync(PROMPT, 'utf8')
    .replace('{{scenario}}', () => JSON.stringify(shownScenario(scenario ?? run.scenario ?? {}, run.events), null, 1))
    .replace('{{events}}', () => eventLines(run.events))
    .replace('{{metrics}}', () => JSON.stringify({ ...view, perPerson: met.perPerson }, null, 1))
    .replace('{{finalScreens}}', () => finalScreens(outDir, people)), secrets);
}

export function parseJudge(text) {
  const s = String(text ?? '');
  const cands = [s.trim(), ...[...s.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1])];
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a >= 0 && b > a) cands.push(s.slice(a, b + 1));
  for (const c of cands) {
    try {
      const v = JSON.parse(c);
      if (v && typeof v === 'object' && Array.isArray(v.people)) return normalize(v);
    } catch { /* next */ }
  }
  return null;
}

function normalize(v) {
  const people = v.people.filter((p) => p && typeof p.name === 'string').map((p) => ({
    name: p.name,
    satisfaction: Math.min(5, Math.max(1, Math.round(Number(p.satisfaction)) || 1)),
    why: scrub(p.why ?? ''),
    outcomeMet: p.outcomeMet === true,
    nextStepClear: p.nextStepClear === true,
  }));
  const findings = (Array.isArray(v.findings) ? v.findings : []).filter((f) => f && typeof f.title === 'string').map((f) => ({
    title: scrub(f.title), severity: ['high', 'medium', 'low'].includes(f.severity) ? f.severity : 'medium', where: scrub(f.where ?? ''), piece: [1, 2, 3, 4, 'app'].includes(f.piece) ? f.piece : 'app',
  }));
  const wrongPerson = (Array.isArray(v.wrongPerson) ? v.wrongPerson : []).map((w) => ({ person: scrub(w?.person ?? ''), detail: scrub(w?.detail ?? '') }));
  return { people, findings, wrongPerson };
}

// A call that failed for a passing reason (timeout, other) is made once more; a usage limit is not (it is thrown with its kind).
async function callOnce(call, prompt, model) {
  try { return await call(prompt, { model }); } catch (e) {
    if (describeModelError(e).kind === 'usage_limit') throw e;
    return call(prompt, { model });
  }
}
async function ask(call, prompt, model) {
  let text = await callOnce(call, prompt, model);
  let v = parseJudge(text);
  if (v) return v;
  text = await call(`${prompt}\n\nYour previous reply was not valid JSON. Reply again with the JSON object only, no prose and no code fence.`, { model });
  return parseJudge(text);
}

export async function judge(outDir, scenario, { model = 'fable', callModel = defaultCallModel, secrets = [] } = {}) {
  const prompt = buildPrompt(outDir, scenario, computeMetrics(outDir), { secrets });
  let first;
  // A failed judge call keeps why (kind, exit code, short redacted stderr and reply) in judge.json; report.mjs asks again next time.
  try { first = await ask(callModel, prompt, model); } catch (e) { return { people: [], findings: [], wrongPerson: [], error: 'judge-failed', detail: scrub(e.message), failure: describeModelError(e, secrets) }; }
  if (!first) return { people: [], findings: [], error: 'judge-unparsable' };
  // Boundary scores (3 or 4) get a second opinion; keep the lower score.
  if (first.people.some((p) => p.satisfaction === 3 || p.satisfaction === 4)) {
    let second = null;
    try { second = await ask(callModel, prompt, model); } catch { /* keep the first */ }
    if (second) {
      const by = new Map(second.people.map((p) => [p.name, p]));
      for (const p of first.people) {
        const q = by.get(p.name);
        if (!q) continue;
        if (q.satisfaction < p.satisfaction) { p.satisfaction = q.satisfaction; p.why = q.why || p.why; }
        p.outcomeMet = p.outcomeMet && q.outcomeMet;
        p.nextStepClear = p.nextStepClear && q.nextStepClear;
      }
    }
  }
  return first;
}

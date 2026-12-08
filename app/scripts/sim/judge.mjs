// Judge model: per-person satisfaction and findings for one run folder. Takes an injectable callModel.
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { callModel as defaultCallModel, askModel } from './model.mjs';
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

// One opinion with model.mjs askModel (at most MODEL_ATTEMPTS calls): a reply that is not the JSON object is asked again, a passing failure
// is called again, a usage limit is not. → { value } or { failure } (judge.json keeps why: kind, exit code, short redacted stderr/reply).
async function opinion(call, prompt, model, secrets) {
  const r = await askModel({
    call: (p) => call(p, { model }), prompt, secrets,
    parse: (raw) => parseJudge(raw) || { problem: 'the reply was not the JSON object asked for' },
    retryPrompt: () => `${prompt}\n\nYour previous reply was not valid JSON. Reply again with the JSON object only, no prose and no code fence.`,
  });
  if (!r.failed) return { value: r.answer };
  const last = r.failures.at(-1);
  return { failure: { ...last, attempts: r.failures } };
}

export async function judge(outDir, scenario, { model = 'fable', callModel = defaultCallModel, secrets = [] } = {}) {
  const prompt = buildPrompt(outDir, scenario, computeMetrics(outDir), { secrets });
  const one = await opinion(callModel, prompt, model, secrets);
  if (one.failure) {
    // All calls gave replies in the wrong form: judge-unparsable. A call that failed (usage limit, timeout, other): judge-failed.
    if (one.failure.attempts.every((a) => a.kind === 'format')) return { people: [], findings: [], error: 'judge-unparsable', failure: { kind: 'format', attempts: one.failure.attempts } };
    return { people: [], findings: [], wrongPerson: [], error: 'judge-failed', detail: scrub(one.failure.stderr || one.failure.reply || one.failure.kind, secrets), failure: one.failure };
  }
  const first = one.value;
  // Boundary scores (3 or 4) get a second opinion; keep the lower score. A second opinion that cannot be had fails closed: a 4 becomes 3
  // (it no longer passes), and why is kept (secondOpinionFailure).
  if (first.people.some((p) => p.satisfaction === 3 || p.satisfaction === 4)) {
    const two = await opinion(callModel, prompt, model, secrets);
    if (two.value) {
      const by = new Map(two.value.people.map((p) => [p.name, p]));
      for (const p of first.people) {
        const q = by.get(p.name);
        if (!q) continue;
        if (q.satisfaction < p.satisfaction) { p.satisfaction = q.satisfaction; p.why = q.why || p.why; }
        p.outcomeMet = p.outcomeMet && q.outcomeMet;
        p.nextStepClear = p.nextStepClear && q.nextStepClear;
      }
    } else {
      first.secondOpinionFailure = two.failure;
      for (const p of first.people) if (p.satisfaction === 4) p.satisfaction = 3;
    }
  }
  return first;
}

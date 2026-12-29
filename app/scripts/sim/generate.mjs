// Scenario generator: asks a tester-side model for one scenario at a time, checks it with validateScenario, asks once more on failure.
//   node app/scripts/sim/generate.mjs --seed N --count K --out <dir> [--fixed] [--model fable|opus]
// --fixed: the reproducible fixed set (one scenario per chat platform, seed-driven specs, same prompt).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { validateScenario, KNOWN_PLATFORMS } from './scenario.mjs';
import { callModel as realCallModel } from './model.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const PROMPT = join(here, 'prompts', 'generate.md');

export const ROLES = ['marketing', 'sales', 'HR', 'finance/accounting', 'legal', 'procurement', 'customer support', 'operations', 'product planning', 'design', 'front-end markup', 'development', 'QA', 'data analysis', 'research', 'merchandising', 'translation/localization', 'content editing', 'PR', 'compliance'];
const LANGS = ['ko', 'en'];
const TWISTS = ['change', 'newLink', 'infeasible', 'locked', 'conflict', 'away'];

function rng(seed) {
  let a = (seed >>> 0) || 1;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Specs rotate through every platform; the rest is seed-driven but balanced (alternating size/mode/lang).
export function specAt(seed, i) {
  const r = rng(seed * 1009 + i * 7919 + 1);
  const pick = (arr) => arr[Math.floor(r() * arr.length)];
  const offset = Math.floor(rng(seed)() * KNOWN_PLATFORMS.length);
  return {
    index: i,
    platform: KNOWN_PLATFORMS[(offset + i) % KNOWN_PLATFORMS.length],
    role: ROLES[(Math.floor(rng(seed + 3)() * ROLES.length) + i * 3) % ROLES.length],
    lang: LANGS[(i + (seed % 2)) % 2],
    size: i % 3 === 2 ? 'complex' : (i % 2 ? 'complex' : 'simple'),
    mode: i % 3 === 0 ? 'solo' : 'together',
    twist: pick(TWISTS),
  };
}

export const FIXED_SPECS = (seed = 1) => Array.from({ length: KNOWN_PLATFORMS.length }, (_, i) => specAt(seed, i));

const describe = (s) => [
  `- The lead person uses the chat platform "${s.platform}" and works as: ${s.role}.`,
  `- Their app language (appLang) is "${s.lang}".`,
  `- size: ${s.size}; mode: ${s.mode}.`,
  `- At least one twist of kind "${s.twist}".`,
  s.mode === 'together' ? '- Other people use other platforms from the allowed list, with other roles.' : '',
].filter(Boolean).join('\n');

export function buildPrompt(spec, template = readFileSync(PROMPT, 'utf8')) {
  return template.replace('{{SPEC}}', describe(spec)).replace('{{PLATFORMS}}', KNOWN_PLATFORMS.join(', '));
}

export function extractJson(text) {
  const t = String(text ?? '').trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fence ? fence[1] : t;
  const a = body.indexOf('{'), b = body.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('no JSON object found');
  return JSON.parse(body.slice(a, b + 1));
}

// The answer must follow the request: lead platform, appLang, mode, size, requested twist kind.
export function specErrors(obj, spec) {
  const e = [];
  if (!spec || !obj || typeof obj !== 'object') return e;
  const people = Array.isArray(obj.people) ? obj.people : [];
  if (people[0] && people[0].platform !== spec.platform) e.push(`first person's platform must be "${spec.platform}" (got "${people[0].platform}")`);
  if (people[0] && people[0].appLang !== spec.lang) e.push(`first person's appLang must be "${spec.lang}" (got "${people[0].appLang}")`);
  if (obj.mode !== spec.mode) e.push(`mode must be "${spec.mode}" (got "${obj.mode}")`);
  if (obj.size !== spec.size) e.push(`size must be "${spec.size}" (got "${obj.size}")`);
  if (!Array.isArray(obj.twists) || !obj.twists.some((t) => t && t.kind === spec.twist)) e.push(`twists must include at least one of kind "${spec.twist}"`);
  return e;
}

function check(text, id, seed, spec) {
  let obj;
  try { obj = extractJson(text); } catch (e) { return { errors: [`output is not valid JSON: ${e.message}`] }; }
  if (obj && typeof obj === 'object') { obj.id = id; obj.seed = seed; }
  const v = validateScenario(obj);
  const errors = [...v.errors, ...specErrors(obj, spec)];
  return errors.length ? { errors } : { scenario: obj };
}

export async function generateScenarios({ seed = 1, count = 3, out, fixed = false, model = 'fable', callModel = (p) => realCallModel(p, { model }), log = console.log, specs: givenSpecs } = {}) {
  const specs = givenSpecs ? givenSpecs : fixed ? FIXED_SPECS(seed) : Array.from({ length: count }, (_, i) => specAt(seed, i));
  mkdirSync(out, { recursive: true });
  const written = [], skipped = [];
  for (const spec of specs) {
    const id = `sim-${seed}-${String(spec.index + 1).padStart(2, '0')}`;
    const prompt = buildPrompt(spec);
    let r;
    try {
      r = check(await callModel(prompt), id, seed, spec);
      if (!r.scenario) {
        r = check(await callModel(`${prompt}\n\nYour previous answer was rejected for these reasons:\n${r.errors.map((e) => `- ${e}`).join('\n')}\n\nReply again with ONE corrected JSON object only.`), id, seed, spec);
      }
    } catch (e) { r = { errors: [`model call failed: ${e.message}`] }; }
    if (r.scenario) {
      const file = join(out, `${id}.json`);
      writeFileSync(file, JSON.stringify(r.scenario, null, 2) + '\n');
      written.push(file);
      log(`wrote ${file}`);
    } else {
      skipped.push({ id, errors: r.errors });
      log(`skip ${id}: ${r.errors.join('; ')}`);
    }
  }
  return { written, skipped };
}

export function parseArgs(argv) {
  const o = { seed: 1, count: 3, out: null, fixed: false, model: 'fable' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--seed') o.seed = Number(argv[++i]);
    else if (a === '--count') o.count = Number(argv[++i]);
    else if (a === '--out') o.out = argv[++i];
    else if (a === '--model') o.model = argv[++i];
    else if (a === '--fixed') o.fixed = true;
    else throw new Error(`unknown argument ${a}`);
  }
  if (!Number.isInteger(o.seed)) throw new Error('usage: --seed must be an integer');
  if (!Number.isInteger(o.count) || o.count < 1) throw new Error('usage: --count must be a positive integer');
  if (!o.out) throw new Error('--out <dir> is required');
  return o;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const res = await generateScenarios(parseArgs(process.argv.slice(2)));
    console.log(JSON.stringify({ written: res.written.length, skipped: res.skipped.length }));
    process.exitCode = res.written.length ? 0 : 1;
  } catch (e) { console.error(e.message); process.exitCode = 2; }
}

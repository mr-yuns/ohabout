// Persona agent: one simulated office worker drives one app window.
// The model sees only screen text + visible controls. No app internals are ever put in the prompt.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { callModel as realCallModel } from './model.mjs';

const TEMPLATE = fileURLToPath(new URL('./prompts/persona.md', import.meta.url));
export const HISTORY_LIMIT = 12;
const TYPES = new Set(['click', 'fill', 'pick', 'send', 'attach', 'key', 'wait']);
const DONE = new Set(['satisfied', 'gave-up']);
const NO_CONTROL = 'The control you chose does not exist on the screen now. Choose again from the list below.';

const line = (k, v) => (v === undefined || v === null || v === '' ? '' : `${k}: ${Array.isArray(v) ? v.join('; ') : v}\n`);

function personBlock(p = {}) {
  return line('Name', p.name) + line('Job', p.role) + line('Country', p.country) + line('Language', p.lang)
    + line('Temperament', p.temperament) + line('Your goal', p.goal) + line('A good outcome for you looks like', p.goodOutcome);
}
function companyBlock(s = {}) {
  const c = s.company || {}, ch = s.channel || {};
  const stages = (ch.stages || []).map((x) => `${x.label} (${(x.roles || []).join(', ')})`);
  return line('Company policy', c.policy) + line('Company language', c.language) + line('Approvals', c.approvals)
    + line('Work item', ch.title) + line('Purpose', ch.purpose) + line('Stages', stages) + line('Guide', ch.guide) + line('Links', ch.links);
}
function twistBlock(twists) {
  return twists && twists.length ? twists.map((t) => `- (${t.kind}) ${t.content}`).join('\n') : '(nothing)';
}
function historyBlock(history) {
  const h = (history || []).slice(-HISTORY_LIMIT);
  if (!h.length) return '(nothing yet)';
  return h.map((e, i) => {
    const r = e.result && e.result.ok === false ? ` -> FAILED: ${e.result.error}` : '';
    return `${i + 1}. ${JSON.stringify(e.action)}${r}`;
  }).join('\n');
}
function screenBlock(screen = {}) {
  const ctrls = (screen.controls || []).map((c) => `ref=${c.ref} [${c.role}] "${c.name}"${c.enabled === false ? ' (disabled)' : ''}${c.value ? ` value="${c.value}"` : ''}`);
  const dialogs = (screen.dialogs || []).map((d) => (typeof d === 'string' ? d : JSON.stringify(d)));
  return `Text on screen:\n${screen.text || ''}\n\n${dialogs.length ? `Open dialogs:\n${dialogs.join('\n')}\n\n` : ''}Visible controls:\n${ctrls.join('\n') || '(none)'}`;
}

export function buildPersonaPrompt({ person, scenario, screen, history = [], twistsDue = [] }, { template } = {}) {
  const tpl = template ?? readFileSync(TEMPLATE, 'utf8');
  const last = history[history.length - 1];
  const bad = last && (last.invalidRef || (last.result && last.result.error === 'no-such-control'));
  return tpl
    .replace('{{PERSON}}', () => personBlock(person))
    .replace('{{COMPANY}}', () => companyBlock(scenario))
    .replace('{{LANG}}', () => person?.lang || 'your own language')
    .replace('{{TWISTS}}', () => twistBlock(twistsDue))
    .replace('{{HISTORY}}', () => historyBlock(history))
    .replace('{{NOTICE}}', () => (bad ? `\nNOTE: ${NO_CONTROL}\n` : ''))
    .replace('{{SCREEN}}', () => screenBlock(screen));
}

function extractJson(text) {
  const s = String(text ?? '');
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  const cands = [s.trim()];
  if (fence) cands.unshift(fence[1].trim());
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a >= 0 && b > a) cands.push(s.slice(a, b + 1));
  for (const c of cands) { try { const v = JSON.parse(c); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch {} }
  return null;
}

// Returns {problem} for malformed output, {invalid:true,...} for a ref not on screen, else {value}.
function check(obj, screen) {
  if (!obj) return { problem: 'the reply was not valid JSON' };
  const a = obj.action;
  if (!a || typeof a !== 'object' || !TYPES.has(a.type)) return { problem: 'action.type must be one of click, fill, pick, send, attach, key, wait' };
  if (!Number.isInteger(obj.mood) || obj.mood < 1 || obj.mood > 5) return { problem: 'mood must be an integer from 1 to 5' };
  const why = typeof obj.why === 'string' ? obj.why : '';
  const out = { action: { ...a }, why, mood: obj.mood };
  if (obj.done !== undefined) { if (!DONE.has(obj.done)) return { problem: 'done must be "satisfied" or "gave-up"' }; out.done = obj.done; }
  if (typeof obj.note === 'string' && obj.note) out.note = obj.note;
  const refs = new Set((screen?.controls || []).map((c) => c.ref));
  if (a.type === 'click' || a.type === 'fill') {
    if (typeof a.ref !== 'string') return { problem: `${a.type} needs a "ref"` };
    if (a.type === 'fill' && typeof a.text !== 'string') return { problem: 'fill needs "text"' };
    if (!refs.has(a.ref)) return { invalid: { action: { type: 'wait' }, why, mood: obj.mood, invalidRef: true } };
  } else if (a.type === 'pick') {
    if (!Array.isArray(a.messageRefs) || !a.messageRefs.length) return { problem: 'pick needs a non-empty "messageRefs" array' };
    if (!a.messageRefs.every((r) => refs.has(r))) return { invalid: { action: { type: 'wait' }, why, mood: obj.mood, invalidRef: true } };
  } else if (a.type === 'send' && typeof a.text !== 'string') return { problem: 'send needs "text"' };
  else if (a.type === 'attach' && typeof a.file !== 'string') return { problem: 'attach needs "file"' };
  else if (a.type === 'key' && typeof a.key !== 'string') return { problem: 'key needs "key"' };
  return { value: out };
}

const FALLBACK = { action: { type: 'wait' }, why: 'could not decide what to do', mood: 3 };

export async function personaStep({ person, scenario, screen, history = [], twistsDue = [] }, { callModel = realCallModel, model } = {}) {
  const base = buildPersonaPrompt({ person, scenario, screen, history, twistsDue });
  const ask = async (prompt) => (model ? callModel(prompt, { model }) : callModel(prompt));
  let prompt = base;
  for (let attempt = 0; attempt < 2; attempt++) {
    let raw;
    try { raw = await ask(prompt); } catch { raw = null; }
    const r = raw == null ? { problem: 'the reply was not valid JSON' } : check(extractJson(raw), screen);
    if (r.value) return r.value;
    if (r.invalid) return r.invalid;
    prompt = `${base}\n\nYour previous reply was rejected: ${r.problem}. Reply again with ONLY the one JSON object described in "Output".\n`;
  }
  return { ...FALLBACK };
}

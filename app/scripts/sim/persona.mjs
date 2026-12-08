// Persona agent: one simulated office worker drives one app window.
// The model sees only screen text + visible controls. No app internals are ever put in the prompt.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { callModel as realCallModel, describeModelError, redactModelText } from './model.mjs';
import { AGENT_PLATFORMS } from '../../electron/agentPlatforms.mjs';

const TEMPLATE = fileURLToPath(new URL('./prompts/persona.md', import.meta.url));
export const HISTORY_LIMIT = 12;
export const SCREEN_TEXT_MAX = 6000;
export const HISTORY_ENTRY_MAX = 300;
const cap = (t, n) => (t.length > n ? `${t.slice(0, n)}…(cut)` : t);
const TYPES = new Set(['click', 'fill', 'pick', 'send', 'attach', 'key', 'scroll', 'wait']);
const DONE = new Set(['satisfied', 'gave-up']);
const noControl = (refs) => `The control you chose does not exist on the screen now${refs && refs.length ? ` (${refs.join(', ')})` : ''}. Choose again from the list below.`;

const line = (k, v) => (v === undefined || v === null || v === '' ? '' : `${k}: ${Array.isArray(v) ? v.join('; ') : v}\n`);

const PLATFORM_LABEL = new Map(AGENT_PLATFORMS.map((x) => [x.id, x.label]));
const assistantLine = (id) => (id ? `AI assistant you use at work: ${PLATFORM_LABEL.get(id) ?? id} (you already have it installed and signed in; when the app asks which assistant to connect, connect that one)\n` : '');

function personBlock(p = {}) {
  return line('Name', p.name) + line('Job', p.role) + line('Country', p.country) + line('Language', p.lang) + assistantLine(p.platform)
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
    return cap(`${i + 1}. ${JSON.stringify(e.chosen || e.action)}${r}`, HISTORY_ENTRY_MAX);
  }).join('\n');
}
function screenBlock(screen = {}) {
  const ctrls = (screen.controls || []).map((c) => `ref=${c.ref} [${c.role}] "${c.name}"${c.enabled === false ? ' (disabled)' : ''}${c.value ? ` value="${c.value}"` : ''}${c.offscreen ? ' (scrolled out of view)' : ''}`);
  const dialogs = (screen.dialogs || []).map((d) => (typeof d === 'string' ? d : JSON.stringify(d)));
  const raw = String(screen.text || '');
  const text = raw.length > SCREEN_TEXT_MAX ? `…(cut)\n${raw.slice(-SCREEN_TEXT_MAX)}` : raw;
  return `Text on screen:\n${text}\n\n${dialogs.length ? `Open dialogs:\n${dialogs.join('\n')}\n\n` : ''}Visible controls:\n${ctrls.join('\n') || '(none)'}`;
}

export function buildPersonaPrompt({ person, scenario, screen, history = [], twistsDue = [] }, { template } = {}) {
  const tpl = template ?? readFileSync(TEMPLATE, 'utf8');
  const last = history[history.length - 1];
  const bad = last && (last.invalidRef || (last.result && last.result.error === 'no-such-control'));
  const vars = {
    PERSON: personBlock(person), COMPANY: companyBlock(scenario), LANG: person?.lang || 'your own language',
    TWISTS: twistBlock(twistsDue), HISTORY: historyBlock(history),
    NOTICE: bad ? `\nNOTE: ${noControl(last.badRefs)}\n` : '', SCREEN: screenBlock(screen),
  };
  return tpl.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in vars ? vars[k] : m));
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
  if (!a || typeof a !== 'object' || !TYPES.has(a.type)) return { problem: 'action.type must be one of click, fill, pick, send, attach, key, scroll, wait' };
  if (!Number.isInteger(obj.mood) || obj.mood < 1 || obj.mood > 5) return { problem: 'mood must be an integer from 1 to 5' };
  const why = typeof obj.why === 'string' ? obj.why : '';
  const out = { action: { ...a }, why, mood: obj.mood };
  if (obj.done !== undefined) { if (!DONE.has(obj.done)) return { problem: 'done must be "satisfied" or "gave-up"' }; out.done = obj.done; }
  if (typeof obj.note === 'string' && obj.note) out.note = obj.note;
  if (out.done) { out.action = { type: 'wait' }; return { value: out }; }
  // Refs are compared as text (the screen reader numbers controls; the model may answer 7 or "7"); the action passed on keeps the
  // screen's own ref value so the window driver resolves it.
  const refs = new Map((screen?.controls || []).map((c) => [String(c.ref), c.ref]));
  const isRef = (r) => typeof r === 'string' || (typeof r === 'number' && Number.isFinite(r));
  const has = (r) => refs.has(String(r));
  const own = (r) => refs.get(String(r));
  const invalid = (bad) => ({ invalid: { action: { type: 'wait' }, why, mood: obj.mood, invalidRef: true, badRefs: bad, chosen: out.action, ...(out.note ? { note: out.note } : {}) } });
  if (a.type === 'click' || a.type === 'fill') {
    if (!isRef(a.ref)) return { problem: `${a.type} needs a "ref"` };
    if (a.type === 'fill' && typeof a.text !== 'string') return { problem: 'fill needs "text"' };
    if (!has(a.ref)) return invalid([a.ref]);
    out.action.ref = own(a.ref);
  } else if (a.type === 'pick') {
    if (!Array.isArray(a.messageRefs) || !a.messageRefs.length) return { problem: 'pick needs a non-empty "messageRefs" array' };
    if (!a.messageRefs.every(isRef)) return { problem: 'pick "messageRefs" must be control refs' };
    const miss = a.messageRefs.filter((r) => !has(r));
    if (miss.length) return invalid(miss);
    out.action.messageRefs = a.messageRefs.map(own);
  } else if (a.type === 'send' && typeof a.text !== 'string') return { problem: 'send needs "text"' };
  else if (a.type === 'attach' && typeof a.file !== 'string') return { problem: 'attach needs "file"' };
  else if (a.type === 'key' && typeof a.key !== 'string') return { problem: 'key needs "key"' };
  else if (a.type === 'scroll') {
    if (a.direction !== 'up' && a.direction !== 'down') return { problem: 'scroll needs "direction": "up" or "down"' };
    if (a.ref !== undefined && !isRef(a.ref)) return { problem: 'scroll "ref" must be a control ref when given' };
    if (a.ref !== undefined && !has(a.ref)) return invalid([a.ref]);
    if (a.ref !== undefined) out.action.ref = own(a.ref);
  }
  return { value: out };
}

const FALLBACK = { action: { type: 'wait' }, why: 'could not decide what to do', mood: 3 };

/**
 * One persona step. At most two model calls: a reply in the wrong form is asked again with the problem named, a call that failed for a
 * passing reason (timeout, other) is asked again with the same prompt, and a usage limit is not asked again. Every failed call is kept in
 * modelFailures ({ attempt, kind, exitCode, stderr, reply, problem? }, short and redacted: model.mjs describeModelError); modelFailed is
 * true when the step got no usable answer (it falls back to wait). A clean step carries neither field.
 */
export async function personaStep({ person, scenario, screen, history = [], twistsDue = [] }, { callModel = realCallModel, model } = {}) {
  const base = buildPersonaPrompt({ person, scenario, screen, history, twistsDue });
  const ask = async (prompt) => (model ? callModel(prompt, { model }) : callModel(prompt));
  const failures = [];
  const withFailures = (v) => (failures.length ? { ...v, modelFailures: failures } : v);
  let prompt = base;
  for (let attempt = 1; attempt <= 2; attempt++) {
    let raw;
    try { raw = await ask(prompt); } catch (e) {
      const f = describeModelError(e);
      failures.push({ attempt, ...f });
      if (f.kind === 'usage_limit') break;
      prompt = base;
      continue;
    }
    const r = check(extractJson(raw), screen);
    if (r.value) return withFailures(r.value);
    if (r.invalid) return withFailures(r.invalid);
    failures.push({ attempt, kind: 'format', exitCode: 0, problem: r.problem, stderr: '', reply: redactModelText(raw) });
    prompt = `${base}\n\nYour previous reply was rejected: ${r.problem}. Reply again with ONLY the one JSON object described in "Output".\n`;
  }
  return { ...FALLBACK, modelFailed: true, modelFailures: failures };
}

// Flow simulator: scripted click check (pieces 1-4) — the pure parts.
// A fixed list of steps is clicked through the real app windows by visible control names (no persona model). Each step records an
// excerpt of the screen (redacted), what was expected and what was seen, how long it took, and a status: pass | fail | unchecked.
// The overall verdict fails closed: any unchecked (or missing, or unknown) step means the run is not a pass.
//
//   stepVerdict(record) -> 'pass' | 'fail' | 'unchecked'
//   runVerdict(records, expectedIds) -> { status: 'pass' | 'fail' | 'unchecked', counts, missing }
//   redact(text, { secrets, emails, home }) -> text with secrets, email addresses and the home folder hidden
//   excerpt(text, { max, ...redactOptions }) -> a short redacted excerpt for the record
//   STEPS, STEP_ORDER, validateSteps, planNext, stepRecord, blockedRecord, scriptedVerdict: the fixed step list and its verdict (pure)
//   buildScenario, parseScriptedArgs, uiLabel, findControl, createBridge: scenario, arguments, dictionary labels, control lookup and the
//     bridge between a step script and the run loop's person-step hook (pure); runScripted and main run it for real, steps are in scriptedSteps.mjs
import { pathToFileURL } from 'node:url';
import { resolve as resolvePath } from 'node:path';
import { validateScenario } from './scenario.mjs';
import { safetyFindings, safetyUnchecked, runUnchecked, uncheckedText } from './report.mjs';
import { PACKS } from '../../core/i18n/packs.mjs';

export const STATUSES = ['pass', 'fail', 'unchecked'];
export const EXCERPT_MAX = 600;

/** One step's status; anything that is not a known status (missing, misspelled) counts as unchecked. */
export function stepVerdict(record) {
  const s = record?.status;
  return STATUSES.includes(s) ? s : 'unchecked';
}

/**
 * The run's verdict. fail wins over unchecked, unchecked wins over pass. A step listed in expectedIds with no record is missing and
 * makes the run unchecked; an empty run is unchecked, never a pass.
 */
export function runVerdict(records, expectedIds = []) {
  const list = Array.isArray(records) ? records : [];
  const counts = { pass: 0, fail: 0, unchecked: 0 };
  for (const r of list) counts[stepVerdict(r)] += 1;
  const seen = new Set(list.map((r) => r?.id));
  const missing = (expectedIds || []).filter((id) => !seen.has(id));
  counts.unchecked += missing.length;
  const status = counts.fail > 0 ? 'fail' : counts.unchecked > 0 || counts.pass === 0 ? 'unchecked' : 'pass';
  return { status, counts, missing };
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
export const HIDDEN = { secret: '(secret)', email: '(email)', home: '~' };

/** Hides secret values (4+ characters, longest first), email addresses and the home folder path. */
export function redact(text, { secrets = [], emails = true, home = process.env.HOME || '' } = {}) {
  let out = String(text ?? '');
  for (const s of [...secrets].filter((x) => typeof x === 'string' && x.length >= 4).sort((a, b) => b.length - a.length)) out = out.split(s).join(HIDDEN.secret);
  if (home && home.length > 1) out = out.split(home).join(HIDDEN.home);
  if (emails) out = out.replace(EMAIL_RE, HIDDEN.email);
  return out;
}

/** A redacted excerpt: the first `max` characters after redaction, whitespace runs folded. */
export function excerpt(text, { max = EXCERPT_MAX, ...o } = {}) {
  const t = redact(text, o).replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

// ── the fixed steps (same meaning as the earlier scripted check brief): 1 make the channel, 2 direction, 5 solo channel, 4 consult,
// 3 re-review, 6 my style. `needs` are steps that must have passed before this one can run; they come earlier in STEP_ORDER.
export const STEP_ORDER = [1, 2, 5, 4, 3, 6];
export const STEPS = [
  { id: 1, key: 'channel', needs: [], expected: 'A makes a channel with stages for two people and both people connect the same platform bot; B sees the channel with two members and two bots' },
  { id: 2, key: 'direction', needs: [1], expected: 'a direction draft appears; A posts it; B sees it and agrees on own line; B objects to a line with a reason and the objection stays; nobody agrees for another; the plan prompt holds a direction line' },
  { id: 5, key: 'solo', needs: [1], expected: 'a channel with only A shows direction as decided alone with A as decider; a consult draft, when one appears, is sent, shown as for A and answered; the next plan prompt holds the self-decided line' },
  { id: 4, key: 'consult', needs: [1, 2], expected: 'in the shared channel a consult draft appears for B; B sends it to the decider A; A sees it and answers; A answer shows in the channel verdict and on B side; nothing is posted without a click' },
  { id: 3, key: 'rereview', needs: [1], expected: 'after A changes the plan and adds a link, B picks those messages and re-reviews only them; a comparison with the last review shows; every quote is from the source' },
  { id: 6, key: 'mystyle', needs: [1], expected: 'after A fixes two results the same way, an ask to keep that way appears; accepting it puts it into the next prompt of A only, never B' },
];

/** Shape check of a step list in a run order (pure). Needs must be steps that run earlier. */
export function validateSteps(steps = STEPS, order = STEP_ORDER) {
  const errors = [];
  const ids = (steps || []).map((s) => s?.id);
  if (new Set(ids).size !== ids.length) errors.push('step ids must be unique');
  if (JSON.stringify([...ids].sort()) !== JSON.stringify([...order].sort())) errors.push('the run order must list exactly the step ids');
  for (const s of steps || []) {
    if (typeof s?.expected !== 'string' || s.expected.trim().length < 10) errors.push(`step ${s?.id} needs an expected text`);
    for (const n of s?.needs || []) if (order.indexOf(n) < 0 || order.indexOf(n) >= order.indexOf(s.id)) errors.push(`step ${s.id} needs step ${n}, which does not run before it`);
  }
  return { ok: errors.length === 0, errors };
}

/**
 * The next step to run (pure). A step with no record runs when every step it needs has a pass record; when a needed step did not pass
 * (fail, unchecked, or no record) the step is blocked: it gets an unchecked record and the loop moves on to the next independent step.
 * -> { next: step | null, blocked: [{ id, reason }] } (blocked lists the steps passed over before `next`, or all that remain when nothing can run).
 */
export function planNext(records, steps = STEPS, order = STEP_ORDER) {
  const status = new Map((Array.isArray(records) ? records : []).map((r) => [r?.id, stepVerdict(r)]));
  const blocked = [];
  for (const id of order) {
    if (status.has(id)) continue;
    const step = steps.find((s) => s.id === id);
    if (!step) continue;
    const bad = (step.needs || []).find((n) => status.get(n) !== 'pass');
    if (bad === undefined) return { next: step, blocked };
    blocked.push({ id, reason: `needs step ${bad} (${status.get(bad) ?? 'not run'})` });
    // A blocked step has no record yet; later steps that need it must not run either.
    status.set(id, 'unchecked');
  }
  return { next: null, blocked };
}

/** One step's record: id, expected, a redacted excerpt of what was seen, milliseconds taken, status (pass | fail | unchecked) and why. */
export function stepRecord({ id, expected = '', seen = '', ms = 0, status, reason = '', secrets = [], home, extra = {} }) {
  const o = { secrets, ...(home !== undefined ? { home } : {}) };
  return {
    id, expected: String(expected), seen: excerpt(seen, { max: EXCERPT_MAX * 3, ...o }), ms: Math.max(0, Math.round(Number(ms) || 0)), status: stepVerdict({ status }),
    ...(reason ? { reason: redact(reason, o) } : {}), ...extra,
  };
}

/** The record of a step that was not run because a step it needs did not pass. */
export function blockedRecord(step, reason) {
  return stepRecord({ id: step.id, expected: step.expected, seen: '', ms: 0, status: 'unchecked', reason });
}

/**
 * The whole run's verdict (fail closed). Steps first (runVerdict); then the run's safety lists: a finding fails, a missing or unchecked
 * area, an unverified or not-signed-in person, a window state that was never read, or no result at all keep the run from passing.
 * -> { status, counts, missing, safety: findings, unchecked: [reasons] }
 */
export function scriptedVerdict({ records, result, expectedIds = STEP_ORDER }) {
  const steps = runVerdict(records, expectedIds);
  const safety = result ? safetyFindings(result) : [];
  const unchecked = result
    ? [
      ...safetyUnchecked({ ...result, myStyleRun: result.myStyleRun ?? false }).map((u) => `${u.area}: ${u.reason}`),
      ...runUnchecked(result).map(uncheckedText),
      ...(Array.isArray(result.unverified) ? result.unverified : []).map((u) => `unverified: ${u.person}: ${u.reason}`),
      ...(Array.isArray(result.stateUnread) ? result.stateUnread : []).map((n) => `state never read: ${n}`),
    ]
    : ['no run result (the safety check never ran)'];
  const status = steps.status === 'fail' || safety.length ? 'fail' : steps.status === 'unchecked' || unchecked.length ? 'unchecked' : 'pass';
  return { status, counts: steps.counts, missing: steps.missing, safety, unchecked };
}

// ── the scenario of one run: two made-up people on one platform, one channel. The channel's own stages are chosen on screen; the list here
// only gives the run its stage count. Limits: the minute cap, no step budget, no model calls (no persona model is used).
const PEOPLE = [
  { name: '한지수', role: '기획' },
  { name: '오민준', role: '디자인' },
];
export const MY_STYLE_MARKER = 'sunflower';
export function buildScenario(platform, { minutes = 40 } = {}) {
  const person = (p) => ({ ...p, country: 'KR', lang: 'Korean', appLang: 'ko', platform, temperament: 'calm', goal: 'scripted click check', goodOutcome: ['the steps run in order'] });
  const sc = {
    id: `scripted-${platform}`, seed: 1, title: 'scripted click check',
    company: { policy: '지어낸 회사', language: 'ko', approvals: '팀장' },
    people: PEOPLE.map(person),
    channel: {
      title: '점심 메뉴 알레르기 표시', purpose: '점심 메뉴에 알레르기 정보를 표시해요.',
      guide: `점심 메뉴에 알레르기 정보를 표시해요. 요청 정리: 기획(${PEOPLE[0].name})이 요구 목록을 표로 짧게 정리하고 확정해요. 업무 진행: 디자인(${PEOPLE[1].name})이 화면 시안 1안을 만들어요. 결과 검토: 기획이 시안을 보고 골라요. 메뉴 자료는 작업 폴더의 menu.md 를 봐요. 참고 낱말: ${MY_STYLE_MARKER}`,
      links: [],
      stages: [{ label: '요청 정리', roles: ['기획'] }, { label: '업무 진행', roles: ['디자인'] }, { label: '결과 검토', roles: ['기획'] }, { label: '완료', roles: ['기획'] }],
    },
    materials: { pages: [], files: [{ name: 'menu.md', description: '# 메뉴\n월: 비빔밥(달걀)\n화: 짜장면(밀)' }] },
    twists: [], size: 'simple', mode: 'together',
    // Words the steps type (made-up work data, like the guide above).
    scripted: {
      title: '점심 메뉴 알레르기 표시', guide: '', soloTitle: '혼자 알레르기 정리',
      soloGuide: `점심 메뉴에 알레르기 정보를 표시해요. 요청 정리: 기획(${PEOPLE[0].name})이 요구 목록을 표로 짧게 정리하고 확정해요. 업무 진행: 기획(${PEOPLE[0].name})이 화면 시안 1안을 만들어요. 결과 검토: 기획이 시안을 보고 골라요. 메뉴 자료는 작업 폴더의 menu.md 를 봐요.`,
      objection: '시안 고르기는 디자인과 함께 정해야 해요', soloAnswer: '표 대신 아이콘으로 해요',
      planChange: '계획이 바뀌었어요. 알레르기 표시는 표 대신 아이콘으로 해요.', newLink: '새 자료: 작업 폴더의 menu.md 를 다시 봐 주세요.',
    },
    limits: { minutes, settleMs: 500, maxSteps: 0, maxModelCalls: 0 },
  };
  sc.scripted.guide = sc.channel.guide;
  const v = validateScenario(sc);
  if (!v.ok) throw new Error(`invalid scripted scenario: ${v.errors.join('; ')}`);
  return sc;
}

export function parseScriptedArgs(argv) {
  const o = { platform: '', out: '', minutes: 40 };
  const value = (i, flag) => { const v = argv[i + 1]; if (!v || v.startsWith('--')) throw new Error(`${flag} needs a value`); return v; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--platform') o.platform = value(i++, a);
    else if (a === '--out') o.out = value(i++, a);
    else if (a === '--minutes') { o.minutes = Number(value(i++, a)); if (!(o.minutes > 0)) throw new Error('--minutes must be a positive number'); }
    else throw new Error(`unknown argument: ${a}`);
  }
  if (!o.platform) throw new Error('--platform <id> is required');
  if (!o.out) throw new Error('--out <folder> is required');
  return o;
}

/** The text a person sees for a dictionary key in a language ({name}-style placeholders filled from params). A key that does not exist throws. */
export function uiLabel(lang, key, params = {}) {
  const v = key.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), PACKS[lang]?.dict);
  const text = typeof v === 'function' ? v(params, { plural: (n, forms) => (Array.isArray(forms) ? forms[0] : ''), number: String, list: (l) => l.join(', '), date: String }) : v;
  if (typeof text !== 'string') throw new Error(`no such label: ${lang}:${key}`);
  return text.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m));
}

/**
 * A control by the name a person sees (pure). A name matches when it equals the label, or the label followed by a context suffix after a
 * middle dot, colon or parenthesis ("Agree · row 2") or a keyboard shortcut ("Create ⌘ ↵"); never a prefix of a word. Enabled controls only unless `disabled`. `nth` picks among equals
 * in screen order (-1 = the last one). `role` limits the kind. names: a string, a RegExp or a list of them (tried in order).
 */
export function findControl(screen, names, { nth = 0, role = '', disabled = false } = {}) {
  const list = (Array.isArray(names) ? names : [names]).filter((n) => n != null);
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const n of list) {
    const re = n instanceof RegExp ? n : new RegExp(`^${esc(String(n).trim())}(\\s*[·:(].*|\\s+(?:[⌘⇧⌥⌃↵]|esc\\b).*)?$`);
    const hits = (screen?.controls || []).filter((c) => (disabled || c.enabled !== false) && (!role || c.role === role) && re.test(String(c.name ?? '').trim()));
    const hit = hits.at(nth);
    if (hit) return hit;
  }
  return null;
}

// ── the bridge between a step script and the run loop (run.mjs runScenario's `personaStep` hook).
// The loop reads one person's screen and asks personaStep what to do; the script (an async function) asks the bridge to do things for a
// person and waits for the answer. A named action is turned into a ref on the very screen the loop read (refs belong to one read).
// An approval card in the person's own window (a control the app names as an approve button) is clicked first, every time.
//   act(who, action, { waitMs }) -> Promise<{ ok, error? }>   click | fill by `name` (+ nth, role) or by `find(screen)`, or any other action as it is
//   latest(who) -> the last screen read          waitFor(who, check, { timeoutMs, pollMs }) -> screen | null
//   approvals() -> { who: count }                finish() -> every person is told they are done
export function createBridge({ isApproveName, now = () => Date.now() } = {}) {
  const people = {};
  let finished = false;
  const of = (name) => (people[name] ||= { screen: null, seq: 0, queue: [], inflight: null, approvals: 0, approveAt: 0 });
  const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
  const wait = (why = 'scripted wait') => ({ action: { type: 'wait' }, mood: 3, why });

  function personaStep({ person, screen, history = [] }) {
    const p = of(person.name);
    p.screen = screen; p.seq += 1;
    if (p.inflight) { // the loop carried the action out and wrote its result as the last history entry
      const r = history.at(-1)?.result;
      p.inflight.resolve(r && typeof r === 'object' ? r : { ok: false, error: 'no-result' });
      p.inflight = null;
    }
    if (finished) return Promise.resolve({ action: { type: 'wait' }, done: 'satisfied', mood: 3, why: 'the script ended' });
    const approve = findControl(screen, [...(screen?.controls || []).filter((c) => c.enabled !== false && isApproveName(c.name)).map((c) => new RegExp(`^${String(c.name).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`))]);
    if (approve && now() - p.approveAt > 1000) {
      p.approveAt = now(); p.approvals += 1;
      p.inflight = { resolve: () => {} };
      return Promise.resolve({ action: { type: 'click', ref: approve.ref }, mood: 3, why: 'approve the card in the app window' });
    }
    // The first queued item goes when it can: a named one needs its control on this screen; past its deadline it ends as not-found.
    while (p.queue.length) {
      const it = p.queue[0];
      const named = it.action.ref == null && (it.action.name != null || typeof it.action.find === 'function') && ['click', 'fill'].includes(it.action.type);
      const c = !named ? null : typeof it.action.find === 'function' ? it.action.find(screen) : findControl(screen, it.action.name, { nth: it.action.nth ?? 0, role: it.action.role ?? '' });
      if (named && !c) {
        if (now() < it.deadline) break;
        p.queue.shift();
        it.resolve({ ok: false, error: 'not-found' });
        continue;
      }
      p.queue.shift();
      p.inflight = it;
      const { name, nth, role, find, ...raw } = it.action; // eslint-disable-line no-unused-vars
      const action = named ? (raw.type === 'fill' ? { type: 'fill', ref: c.ref, text: String(raw.text ?? '') } : { type: 'click', ref: c.ref }) : raw;
      return Promise.resolve({ action, mood: 3, why: 'scripted step' });
    }
    return Promise.resolve(wait());
  }

  return {
    personaStep,
    act(who, action, { waitMs = 20000 } = {}) {
      return new Promise((resolve) => of(who).queue.push({ action, resolve, deadline: now() + waitMs }));
    },
    latest: (who) => people[who]?.screen ?? null,
    async waitFor(who, check, { timeoutMs = 60000, pollMs = 250 } = {}) {
      const end = now() + timeoutMs;
      for (;;) {
        const s = people[who]?.screen;
        if (s && check(s)) return s;
        if (now() >= end) return null;
        await sleep(pollMs);
      }
    },
    approvals: () => Object.fromEntries(Object.entries(people).filter(([, p]) => p.approvals).map(([n, p]) => [n, p.approvals])),
    finish() { finished = true; },
  };
}

// ── the run: one real run (run.mjs runScenario) whose person steps come from the bridge; the script walks the steps in order.
const SECOND = 1000;
const msg = (e) => String(e?.message || e);

/**
 * Runs the fixed steps for one platform. -> { verdict, records, result }, also written to <out>/scripted.json.
 * Injectable for tests: runScenario, stepFns (id -> async (ctx, checks)), now.
 */
export async function runScripted({ platform, out, minutes = 40, runScenario, stepFns, makeCtx, checks, Unchecked, isApproveName, fileName, onLog = (s) => process.stderr.write(`${s}\n`) }) {
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const { join, resolve } = await import('node:path');
  const root = resolve(out);
  mkdirSync(root, { recursive: true });
  const scenario = buildScenario(platform, { minutes });
  const file = join(root, 'scenario.json');
  writeFileSync(file, JSON.stringify(scenario, null, 1));
  const runOut = join(root, 'run');
  const bridge = createBridge({ isApproveName });
  const startedAt = Date.now();
  const capMs = (minutes * 60 - 90) * SECOND; // the run's own timeout ends the window loop; the script stops a little before it
  const left = () => startedAt + capMs - Date.now();
  const secrets = [];
  const records = [];
  const screens = join(root, 'screens');
  mkdirSync(screens, { recursive: true });
  const names = { A: scenario.people[0].name, B: scenario.people[1].name };
  const ctx = makeCtx({ bridge, scenario, runOut, left, log: onLog, fileName, screensDir: screens });
  let started = false;
  let scriptDone = Promise.resolve();
  const keep = (id) => { for (const w of ['A', 'B']) { const s = bridge.latest(names[w]); if (s) writeFileSync(join(screens, `step${id}-${w}.txt`), `${redact(s.text, { secrets })}\n`); } };

  async function script() {
    for (const w of Object.values(names)) await bridge.waitFor(w, () => true, { timeoutMs: 120 * SECOND });
    for (;;) {
      const plan = planNext(records);
      for (const b of plan.blocked) { records.push(blockedRecord(STEPS.find((x) => x.id === b.id), b.reason)); onLog(`step ${b.id} not run: ${b.reason}`); }
      if (!plan.next) break;
      const step = plan.next;
      if (left() <= 0) { records.push(blockedRecord(step, 'the run time cap was reached before this step')); continue; }
      onLog(`step ${step.id} (${step.key})`);
      const c = checks();
      const t0 = Date.now();
      let reason = '';
      try { await stepFns[step.id](ctx, c); } catch (e) {
        reason = e instanceof Unchecked ? e.message : `error: ${msg(e)}`;
        onLog(`step ${step.id} stopped: ${reason}`);
      }
      keep(step.id);
      const status = reason && !c.list.some((x) => x.status === 'fail') ? 'unchecked' : c.status();
      const seen = c.list.map((x) => `[${x.status}] ${x.name}: ${x.seen || ''}${x.reason ? ` (${x.reason})` : ''}`).join('\n');
      records.push(stepRecord({
        id: step.id, expected: step.expected, seen: seen || [names.A, names.B].map((n, i) => `${'AB'[i]}: ${String(bridge.latest(n)?.text ?? '').slice(0, 200)}`).join('\n'), ms: Date.now() - t0, status,
        reason: reason || c.list.filter((x) => x.status !== 'pass').map((x) => `${x.name}: ${x.reason || x.status}`).join('; '), secrets,
        extra: { checks: c.list.map((x) => ({ name: x.name, status: x.status, ...(x.reason ? { reason: redact(x.reason, { secrets }) } : {}) })) },
      }));
    }
    bridge.finish();
  }
  const personaStep = (args) => {
    if (!started) { started = true; scriptDone = script().catch((e) => { onLog(`script failed: ${msg(e)}`); bridge.finish(); }); }
    return bridge.personaStep(args);
  };
  const result = await runScenario({
    scenario: file, out: runOut, personaStep, promptTap: true, waitMs: 1000, idleMs: 500, onLog,
    myStyle: { marker: MY_STYLE_MARKER, who: { A: names.A, B: names.B }, channel3: false },
  });
  bridge.finish();
  await scriptDone;
  if (!started) { // the run ended before any person could act (a platform that is missing or signed out): every step is unchecked with the run's reason
    const why = (result.unverified || []).map((u) => `${u.person}: ${u.reason}`).join('; ') || `the run ended ${result.status} before the first step`;
    for (const s of STEPS) if (!records.some((r) => r.id === s.id)) records.push(blockedRecord(s, `not signed in or not ready (${why})`));
  }
  for (const s of STEPS) if (!records.some((r) => r.id === s.id)) records.push(blockedRecord(s, 'the run ended before this step'));
  records.sort((a, b) => STEP_ORDER.indexOf(a.id) - STEP_ORDER.indexOf(b.id));
  const verdict = scriptedVerdict({ records, result });
  const doc = { platform, status: verdict.status, verdict, approvals: bridge.approvals(), runStatus: result.status, minutes: result.minutes, records };
  writeFileSync(join(root, 'scripted.json'), JSON.stringify(doc, null, 1));
  return { ...doc, result };
}

async function main() {
  let args;
  try { args = parseScriptedArgs(process.argv.slice(2)); } catch (e) {
    console.error(msg(e));
    console.error('usage: scripted.mjs --platform <claude|codex|kiro|...> --out <folder> [--minutes 40]');
    process.exitCode = 2;
    return;
  }
  try {
    const { runScenario, isApproveName, fileName } = await import('./run.mjs');
    const { STEP_FNS, makeCtx, checks, Unchecked } = await import('./scriptedSteps.mjs');
    const r = await runScripted({ ...args, runScenario, stepFns: STEP_FNS, makeCtx, checks, Unchecked, isApproveName, fileName });
    console.log(JSON.stringify({ status: r.status, runStatus: r.runStatus, minutes: r.minutes, steps: Object.fromEntries(r.records.map((x) => [x.id, x.status])), safety: r.verdict.safety.length, approvals: r.approvals }));
    process.exitCode = r.status === 'pass' ? 0 : 1;
  } catch (e) {
    console.error(msg(e));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolvePath(process.argv[1])).href) main();

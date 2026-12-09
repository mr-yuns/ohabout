// Scripted click check (scripts/sim/scripted.mjs): the run verdict fails closed, and excerpts are redacted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runVerdict, stepVerdict, redact, excerpt } from '../scripts/sim/scripted.mjs';

test('verdict: any unchecked, missing or unknown step keeps the run from passing; fail wins', () => {
  assert.equal(runVerdict([{ id: 1, status: 'pass' }, { id: 2, status: 'pass' }], [1, 2]).status, 'pass');
  assert.equal(runVerdict([{ id: 1, status: 'pass' }, { id: 2, status: 'unchecked' }], [1, 2]).status, 'unchecked');
  assert.equal(runVerdict([{ id: 1, status: 'pass' }], [1, 2]).status, 'unchecked', 'a missing step is unchecked');
  assert.deepEqual(runVerdict([{ id: 1, status: 'pass' }], [1, 2]).missing, [2]);
  assert.equal(runVerdict([{ id: 1, status: 'ok' }], [1]).status, 'unchecked', 'an unknown status is unchecked');
  assert.equal(stepVerdict({}), 'unchecked');
  assert.equal(runVerdict([{ id: 1, status: 'unchecked' }, { id: 2, status: 'fail' }], [1, 2]).status, 'fail');
  assert.equal(runVerdict([], []).status, 'unchecked', 'an empty run never passes');
  assert.equal(runVerdict(null).status, 'unchecked');
});

test('redaction: secrets, email addresses and the home folder are hidden in excerpts', () => {
  const home = '/Users/someone';
  const t = `pw Sim-abcdef-9a in ${home}/x by a.b@example.com and operator@example.org`;
  const r = redact(t, { secrets: ['Sim-abcdef-9a'], home });
  assert.ok(!r.includes('Sim-abcdef-9a') && !r.includes(home) && !r.includes('@example'));
  assert.match(r, /\(secret\) in ~\/x by \(email\) and \(email\)/);
  assert.equal(redact('abc', { secrets: ['ab'], home: '' }), 'abc', 'too-short secrets are not replaced everywhere');
  const e = excerpt('x'.repeat(50), { max: 10, home: '' });
  assert.equal(e, `${'x'.repeat(10)}…`);
});

// ── the fixed step list, picking the next step, per-step records, the overall verdict, the scenario and the bridge to the run loop
import {
  STEPS, STEP_ORDER, validateSteps, planNext, stepRecord, blockedRecord, scriptedVerdict, buildScenario, parseScriptedArgs, uiLabel, findControl, createBridge,
} from '../scripts/sim/scripted.mjs';
import { validateScenario } from '../scripts/sim/scenario.mjs';

test('steps: six fixed steps in the order 1, 2, 5, 4, 3, 6; every step names what it expects; needs only point back in the order', () => {
  assert.deepEqual(STEP_ORDER, [1, 2, 5, 4, 3, 6]);
  assert.deepEqual(STEPS.map((s) => s.id).sort(), [1, 2, 3, 4, 5, 6]);
  for (const s of STEPS) assert.ok(typeof s.expected === 'string' && s.expected.length > 10, `step ${s.id} needs an expected text`);
  assert.deepEqual(validateSteps(STEPS), { ok: true, errors: [] });
  const bad = validateSteps([{ id: 1, expected: 'x'.repeat(20), needs: [2] }, { id: 2, expected: 'y'.repeat(20), needs: [] }], [1, 2]);
  assert.equal(bad.ok, false, 'a step that needs a later step is rejected');
  assert.equal(validateSteps([{ id: 1, expected: 'x'.repeat(20), needs: [] }, { id: 1, expected: 'y'.repeat(20), needs: [] }], [1]).ok, false, 'duplicate ids are rejected');
  assert.equal(validateSteps([{ id: 1, expected: '', needs: [] }], [1]).ok, false, 'an empty expectation is rejected');
});

test('next step: the first step with no record whose needs all passed; a step behind a step that did not pass is blocked, and the next independent one runs', () => {
  assert.equal(planNext([]).next.id, 1);
  assert.equal(planNext([{ id: 1, status: 'pass' }]).next.id, 2);
  const p = planNext([{ id: 1, status: 'pass' }, { id: 2, status: 'unchecked' }]);
  assert.equal(p.next.id, 5, 'step 5 does not need step 2');
  assert.deepEqual(p.blocked, []);
  const p2 = planNext([{ id: 1, status: 'pass' }, { id: 2, status: 'unchecked' }, { id: 5, status: 'pass' }]);
  assert.equal(p2.next.id, 3, 'step 4 is passed over, step 3 runs');
  assert.deepEqual(p2.blocked.map((b) => b.id), [4], 'step 4 needs step 2');
  assert.match(p2.blocked[0].reason, /2/);
  const q = planNext([{ id: 1, status: 'unchecked' }]);
  assert.equal(q.next, null, 'nothing runs when step 1 did not pass');
  assert.deepEqual(q.blocked.map((b) => b.id), [2, 5, 4, 3, 6]);
  const all = STEP_ORDER.map((id) => ({ id, status: 'pass' }));
  assert.deepEqual(planNext(all), { next: null, blocked: [] });
  assert.equal(planNext([{ id: 1, status: 'fail' }]).next, null, 'a failed step blocks what needs it');
});

test('record: status is pass, fail or unchecked; the seen text is an excerpt with emails, the home folder and secrets hidden', () => {
  const r = stepRecord({ id: 2, expected: 'e', seen: 'mail a@b.example.com home /Users/x/y pw Sim-123456', ms: 1234.6, status: 'pass', secrets: ['Sim-123456'], home: '/Users/x' });
  assert.equal(r.id, 2);
  assert.equal(r.status, 'pass');
  assert.equal(r.ms, 1235);
  assert.ok(!/a@b|\/Users\/x|Sim-123456/.test(r.seen), r.seen);
  assert.equal(stepRecord({ id: 2, expected: 'e', seen: '', status: 'ok' }).status, 'unchecked', 'an unknown status is unchecked');
  assert.equal(stepRecord({ id: 2, expected: 'e', seen: '', status: 'pass', ms: -5 }).ms, 0);
  assert.equal(stepRecord({ id: 4, expected: 'e', seen: '', status: 'unchecked', reason: 'no draft' }).reason, 'no draft');
  const b = blockedRecord(STEPS.find((s) => s.id === 4), 'needs step 2 (unchecked)');
  assert.deepEqual([b.id, b.status, b.reason, b.ms], [4, 'unchecked', 'needs step 2 (unchecked)', 0]);
  assert.ok(b.expected.length > 10);
});

const CLEAN = { status: 'finished', safety: { direction: [], review: [], consult: [], myStyle: [], unchecked: [] }, myStyleRun: true, stateUnread: [], unverified: [] };
const PASSED = STEP_ORDER.map((id) => ({ id, status: 'pass' }));
test('overall verdict fails closed: steps, safety findings, unchecked areas, unverified people and a missing result all count', () => {
  assert.equal(scriptedVerdict({ records: PASSED, result: CLEAN }).status, 'pass');
  assert.equal(scriptedVerdict({ records: PASSED, result: null }).status, 'unchecked', 'no result means the safety check did not run');
  assert.equal(scriptedVerdict({ records: PASSED.slice(0, 5), result: CLEAN }).status, 'unchecked', 'a missing step is unchecked');
  assert.equal(scriptedVerdict({ records: [...PASSED.slice(0, 5), { id: 6, status: 'unchecked' }], result: CLEAN }).status, 'unchecked');
  assert.equal(scriptedVerdict({ records: [...PASSED.slice(0, 5), { id: 6, status: 'fail' }], result: CLEAN }).status, 'fail');
  const finding = { ...CLEAN, safety: { ...CLEAN.safety, direction: [{ rule: 'noProxyAgree', detail: 'x' }] } };
  const v = scriptedVerdict({ records: PASSED, result: finding });
  assert.equal(v.status, 'fail', 'a safety finding fails the run even when every step passed');
  assert.equal(v.safety.length, 1);
  const unc = { ...CLEAN, safety: { ...CLEAN.safety, unchecked: [{ rule: 'unchecked', area: 'consult', reason: 'q' }] } };
  assert.equal(scriptedVerdict({ records: PASSED, result: unc }).status, 'unchecked');
  assert.equal(scriptedVerdict({ records: PASSED, result: { ...CLEAN, unchecked: [{ reason: 'not_signed_in', people: ['x'] }] } }).status, 'unchecked');
  assert.equal(scriptedVerdict({ records: PASSED, result: { ...CLEAN, unverified: [{ person: 'x', reason: 'r' }] } }).status, 'unchecked');
  assert.equal(scriptedVerdict({ records: PASSED, result: { ...CLEAN, safety: { direction: [], review: [], consult: [] } } }).status, 'unchecked', 'a safety block missing an area is unchecked');
});

test('scenario: one made-up pair on one platform, valid, with a forty minute cap and no model calls', () => {
  const sc = buildScenario('codex');
  assert.deepEqual(validateScenario(sc), { ok: true, errors: [] });
  assert.deepEqual(sc.people.map((p) => p.platform), ['codex', 'codex']);
  assert.equal(sc.mode, 'together');
  assert.equal(sc.limits.minutes, 40);
  assert.equal(sc.limits.maxModelCalls, 0);
  assert.equal(sc.limits.maxSteps, 0);
  assert.ok(sc.channel.stages.length >= 3);
  assert.equal(buildScenario('kiro', { minutes: 25 }).limits.minutes, 25);
  assert.throws(() => buildScenario('nope'), /platform/);
});

test('args: --platform and --out are required; --minutes is optional', () => {
  assert.deepEqual(parseScriptedArgs(['--platform', 'codex', '--out', '/x']), { platform: 'codex', out: '/x', minutes: 40 });
  assert.equal(parseScriptedArgs(['--platform', 'kiro', '--out', '/x', '--minutes', '30']).minutes, 30);
  assert.throws(() => parseScriptedArgs(['--out', '/x']), /--platform/);
  assert.throws(() => parseScriptedArgs(['--platform', 'codex']), /--out/);
  assert.throws(() => parseScriptedArgs(['--platform', 'codex', '--out', '/x', '--bad']), /unknown/);
  assert.throws(() => parseScriptedArgs(['--platform', 'codex', '--out', '/x', '--minutes', '0']), /minutes/);
});

test('labels come from the dictionary key; a key that does not exist is an error, not a silent miss', () => {
  assert.equal(uiLabel('ko', 'flow.direction.post'), PACKS_KO_POST);
  assert.notEqual(uiLabel('en', 'flow.direction.post'), uiLabel('ko', 'flow.direction.post'));
  assert.throws(() => uiLabel('ko', 'flow.direction.noSuchKey'), /noSuchKey/);
  assert.equal(uiLabel('ko', 'flow.direction.waitingFor', { name: 'X' }), PACKS_KO_WAIT('X'));
});
import { PACKS } from '../core/i18n/packs.mjs';
const PACKS_KO_POST = PACKS.ko.dict.flow.direction.post;
const PACKS_KO_WAIT = (name) => PACKS.ko.dict.flow.direction.waitingFor.replace('{name}', name);

const SCREEN = { text: 't', controls: [
  { ref: 1, role: 'button', name: 'Save', enabled: true },
  { ref: 2, role: 'button', name: 'Save', enabled: true },
  { ref: 3, role: 'button', name: 'Save draft', enabled: true },
  { ref: 4, role: 'button', name: 'Agree · row 2', enabled: true },
  { ref: 5, role: 'button', name: 'Gone', enabled: false },
  { ref: 6, role: 'textbox', name: 'Reason', enabled: true },
  { ref: 7, role: 'button', name: 'Far', enabled: true, offscreen: true },
  { ref: 8, role: 'button', name: 'Create ⌘ ↵', enabled: true },
  { ref: 9, role: 'button', name: 'Back to the app esc', enabled: true },
] };
test('find a control by the name a person sees: whole name or name plus a context suffix, enabled and on screen first, nth picks among equals', () => {
  assert.equal(findControl(SCREEN, 'Save').ref, 1);
  assert.equal(findControl(SCREEN, 'Save', { nth: 1 }).ref, 2);
  assert.equal(findControl(SCREEN, 'Save', { nth: 2 }), null);
  assert.equal(findControl(SCREEN, 'Save', { nth: -1 }).ref, 2, 'nth -1 is the last one');
  assert.equal(findControl(SCREEN, 'Agree').ref, 4, 'a context suffix after a middle dot still matches');
  assert.equal(findControl(SCREEN, 'Sav'), null, 'a prefix of a word does not match');
  assert.equal(findControl(SCREEN, 'Gone'), null, 'a disabled control is not clickable');
  assert.equal(findControl(SCREEN, 'Gone', { disabled: true }).ref, 5);
  assert.equal(findControl(SCREEN, ['Nope', 'Save draft']).ref, 3, 'a list tries each name');
  assert.equal(findControl(SCREEN, 'Reason', { role: 'textbox' }).ref, 6);
  assert.equal(findControl(SCREEN, 'Reason', { role: 'button' }), null);
  assert.equal(findControl(SCREEN, 'Far').ref, 7, 'an offscreen control is found (act scrolls to it)');
  assert.equal(findControl(SCREEN, 'Create').ref, 8, 'a shortcut after the name still matches');
  assert.equal(findControl(SCREEN, 'Back to the app').ref, 9);
  assert.equal(findControl({ text: '' }, 'Save'), null);
});

test('bridge: the script gets each person\'s action carried out by the run loop; approvals are clicked first and counted; finish ends the people', async () => {
  const b = createBridge({ isApproveName: (n) => n === 'Allow once' });
  const hist = [];
  const call = (who, controls = [{ ref: 9, role: 'button', name: 'Go', enabled: true }], text = 'screen') => b.personaStep({ person: { name: who }, screen: { text, controls }, history: hist, scenario: {} });
  assert.equal((await call('A')).action.type, 'wait', 'nothing queued: wait');
  assert.equal(b.latest('A').text, 'screen');
  const p = b.act('A', { type: 'click', ref: 9 });
  const r1 = await call('B');
  assert.equal(r1.action.type, 'wait', "B's turn does not take A's action");
  const r2 = await call('A');
  assert.deepEqual(r2.action, { type: 'click', ref: 9 });
  assert.ok(Number.isInteger(r2.mood) && typeof r2.why === 'string');
  hist.push({ action: r2.action, result: { ok: true } });
  const raced = await Promise.race([p, new Promise((res) => setTimeout(() => res('pending'), 30))]);
  assert.equal(raced, 'pending', 'the action is not done until the run loop reports its result');
  await call('A');
  assert.deepEqual(await p, { ok: true });
  // a failed click is reported to the script as it is
  const q = b.act('A', { type: 'click', ref: 1 });
  const r3 = await call('A');
  hist.push({ action: r3.action, result: { ok: false, error: 'no-such-control' } });
  await call('A');
  assert.deepEqual(await q, { ok: false, error: 'no-such-control' });
  // approval cards: clicked before any queued action, counted per person
  const ap = [{ ref: 3, role: 'button', name: 'Allow once', enabled: true }, { ref: 4, role: 'button', name: 'Deny', enabled: true }];
  const w = b.act('B', { type: 'click', ref: 9 });
  const r4 = await call('B', ap);
  assert.deepEqual(r4.action, { type: 'click', ref: 3 });
  assert.deepEqual(b.approvals(), { B: 1 });
  hist.push({ action: r4.action, result: { ok: true } });
  const r5 = await call('B');
  assert.deepEqual(r5.action, { type: 'click', ref: 9 });
  hist.push({ action: r5.action, result: { ok: true } });
  await call('B');
  assert.deepEqual(await w, { ok: true });
  b.finish();
  assert.equal((await call('A')).done, 'satisfied');
});

test('bridge: waitFor resolves with the screen once the check holds, and with null at the time limit', async () => {
  const b = createBridge({ isApproveName: () => false });
  const call = (text) => b.personaStep({ person: { name: 'A' }, screen: { text, controls: [] }, history: [], scenario: {} });
  await call('first');
  const hit = b.waitFor('A', (s) => s.text.includes('later'), { timeoutMs: 2000, pollMs: 5 });
  setTimeout(() => call('now later'), 20);
  assert.equal((await hit).text, 'now later');
  assert.equal(await b.waitFor('A', (s) => s.text.includes('never'), { timeoutMs: 40, pollMs: 5 }), null);
});

test('bridge: an action by name is turned into a ref on the screen the run loop read; it waits for the control and gives up with not-found', async () => {
  const b = createBridge({ isApproveName: () => false });
  const hist = [];
  const call = (controls) => b.personaStep({ person: { name: 'A' }, screen: { text: 's', controls }, history: hist, scenario: {} });
  const done = b.act('A', { type: 'click', name: 'Save', nth: 1 }, { waitMs: 5000 });
  assert.equal((await call([{ ref: 1, role: 'button', name: 'Other', enabled: true }])).action.type, 'wait', 'control not there yet: nothing is sent');
  const r = await call([{ ref: 7, role: 'button', name: 'Save', enabled: true }, { ref: 8, role: 'button', name: 'Save', enabled: true }]);
  assert.deepEqual(r.action, { type: 'click', ref: 8 });
  hist.push({ action: r.action, result: { ok: true } });
  await call([]);
  assert.deepEqual(await done, { ok: true });
  const fill = b.act('A', { type: 'fill', name: 'Reason', role: 'textbox', text: 'because' });
  const f = await call([{ ref: 5, role: 'textbox', name: 'Reason', enabled: true }]);
  assert.deepEqual(f.action, { type: 'fill', ref: 5, text: 'because' });
  hist.push({ action: f.action, result: { ok: true } });
  await call([]);
  assert.deepEqual(await fill, { ok: true });
  const viaFind = b.act('A', { type: 'click', find: (sc) => sc.controls.find((c) => c.name === 'Next to') });
  const g = await call([{ ref: 2, role: 'button', name: 'Next to', enabled: true }]);
  assert.deepEqual(g.action, { type: 'click', ref: 2 }, 'a find function picks the control on the screen the loop read');
  hist.push({ action: g.action, result: { ok: true } });
  await call([]);
  assert.deepEqual(await viaFind, { ok: true });
  const gone = b.act('A', { type: 'click', name: 'Never' }, { waitMs: 30 });
  await call([]);
  await new Promise((res) => setTimeout(res, 50));
  assert.equal((await call([])).action.type, 'wait');
  assert.deepEqual(await gone, { ok: false, error: 'not-found' });
});

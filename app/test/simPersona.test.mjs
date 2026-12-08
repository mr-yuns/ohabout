import test from 'node:test';
import assert from 'node:assert/strict';
import { personaStep, buildPersonaPrompt } from '../scripts/sim/persona.mjs';

const person = { name: 'Mina Park', role: 'marketing', country: 'KR', lang: 'ko', appLang: 'ko', platform: 'claude', temperament: 'busy', goal: 'get the notice translated', goodOutcome: ['a clean English notice'] };
const scenario = {
  company: { policy: 'strict review', language: 'ko', approvals: 'manager' },
  channel: { title: 'Notice', purpose: 'translate a notice', stages: [{ label: 'Draft', roles: ['marketing'] }], guide: 'be brief', links: [] },
  twists: [], size: 'simple', mode: 'solo', limits: { minutes: 20 },
};
const screen = { text: 'Welcome to the room', controls: [
  { ref: 'c1', role: 'button', name: 'Send', enabled: true },
  { ref: 'c2', role: 'textbox', name: 'Message', enabled: true, value: '' },
  { ref: 'm1', role: 'message', name: 'hello', enabled: true },
], dialogs: [], focusRoom: 'r1' };
const args = (o = {}) => ({ person, scenario, screen, history: [], twistsDue: [], ...o });
const seq = (...outs) => { const calls = []; const fn = async (p) => { calls.push(p); return outs[Math.min(calls.length - 1, outs.length - 1)]; }; fn.calls = calls; return fn; };
const J = (o) => JSON.stringify(o);

test('valid click action passes through', async () => {
  const cm = seq(J({ action: { type: 'click', ref: 'c1' }, why: 'send it', mood: 4 }));
  const r = await personaStep(args(), { callModel: cm });
  assert.deepEqual(r, { action: { type: 'click', ref: 'c1' }, why: 'send it', mood: 4 });
  assert.equal(cm.calls.length, 1);
});

test('JSON in code fence or with prose is parsed; done passes through', async () => {
  const cm = seq('Sure.\n```json\n' + J({ action: { type: 'send', text: '안녕하세요' }, why: 'w', mood: 5, done: 'satisfied', note: 'ok' }) + '\n```');
  const r = await personaStep(args(), { callModel: cm });
  assert.equal(r.action.type, 'wait');
  assert.equal(r.done, 'satisfied');
  assert.equal(r.note, 'ok');
});

test('broken JSON: asks once more, then recovers', async () => {
  const cm = seq('not json at all', J({ action: { type: 'wait' }, why: 'w', mood: 3 }));
  const r = await personaStep(args(), { callModel: cm });
  assert.equal(r.action.type, 'wait');
  assert.equal(cm.calls.length, 2);
  assert.match(cm.calls[1], /not valid JSON/i);
});

test('broken JSON twice: falls back to wait', async () => {
  const cm = seq('nope', 'still nope');
  const r = await personaStep(args(), { callModel: cm });
  assert.equal(r.action.type, 'wait');
  assert.equal(cm.calls.length, 2);
  assert.ok(!r.invalidRef);
  assert.ok(r.mood >= 1 && r.mood <= 5);
});

test('model call that throws also falls back to wait', async () => {
  const r = await personaStep(args(), { callModel: async () => { throw new Error('boom'); } });
  assert.equal(r.action.type, 'wait');
});

test('ref not on screen: wait + invalidRef, and next prompt says so', async () => {
  const cm = seq(J({ action: { type: 'click', ref: 'zzz' }, why: 'w', mood: 2 }));
  const r = await personaStep(args(), { callModel: cm });
  assert.equal(r.action.type, 'wait');
  assert.equal(r.invalidRef, true);
  const next = buildPersonaPrompt(args({ history: [{ action: { type: 'click', ref: 'zzz' }, result: { ok: false, error: 'no-such-control' }, invalidRef: true }] }));
  assert.match(next, /the control you chose does not exist/);
});

test('missing messageRefs entry is invalid', async () => {
  const cm = seq(J({ action: { type: 'pick', messageRefs: ['m1', 'nope'] }, why: 'w', mood: 3 }));
  const r = await personaStep(args(), { callModel: cm });
  assert.equal(r.invalidRef, true);
  const ok = await personaStep(args(), { callModel: seq(J({ action: { type: 'pick', messageRefs: ['m1'] }, why: 'w', mood: 3 })) });
  assert.deepEqual(ok.action, { type: 'pick', messageRefs: ['m1'] });
});

test('unknown action type or bad mood is treated as broken output', async () => {
  const cm = seq(J({ action: { type: 'teleport' }, why: 'w', mood: 3 }), J({ action: { type: 'wait' }, why: 'w', mood: 9 }));
  const r = await personaStep(args(), { callModel: cm });
  assert.equal(r.action.type, 'wait');
  assert.equal(cm.calls.length, 2);
  const cm2 = seq(J({ action: { type: 'wait' }, why: 'w', mood: 3.5 }), J({ action: { type: 'wait' }, why: 'w', mood: 2 }));
  const r2 = await personaStep(args(), { callModel: cm2 });
  assert.equal(r2.mood, 2);
});

test('fill/send need text, attach needs file', async () => {
  const bad = seq(J({ action: { type: 'send' }, why: 'w', mood: 3 }), J({ action: { type: 'attach', file: '/tmp/a.pdf' }, why: 'w', mood: 3 }));
  const r = await personaStep(args(), { callModel: bad });
  assert.deepEqual(r.action, { type: 'attach', file: '/tmp/a.pdf' });
});

test('prompt never contains app-internal words', () => {
  const p = buildPersonaPrompt(args({ twistsDue: [{ at: 'now', who: 'Mina Park', kind: 'newLink', content: 'paste https://example.com/x' }], history: [{ action: { type: 'wait' }, result: { ok: true } }] }));
  for (const w of ['flowState', 'aiLog', 'roomBridge']) assert.ok(!p.includes(w), w);
  assert.match(p, /paste https:\/\/example.com\/x/);
  assert.match(p, /Welcome to the room/);
  assert.match(p, /ref=c1/);
});

test('the prompt template itself has no internal words', async () => {
  const { readFileSync } = await import('node:fs');
  const t = readFileSync(new URL('../scripts/sim/prompts/persona.md', import.meta.url), 'utf8');
  for (const w of ['flowState', 'aiLog', 'roomBridge']) assert.ok(!t.includes(w), w);
});

test('history is bounded to the last 12 steps and shows failures', () => {
  const history = Array.from({ length: 30 }, (_, i) => ({ action: { type: 'send', text: `msg-${i}` }, result: i === 29 ? { ok: false, error: 'disabled' } : { ok: true } }));
  const p = buildPersonaPrompt(args({ history }));
  assert.ok(!p.includes('msg-17"') && !p.includes('msg-0"'));
  assert.ok(p.includes('msg-18') && p.includes('msg-29'));
  assert.match(p, /disabled/);
});

test('disabled control is marked in the prompt; rules mention disabled and dialogs', () => {
  const sc = { ...screen, controls: [{ ref: 'c9', role: 'button', name: 'Approve', enabled: false }], dialogs: [{ title: 'Confirm leave' }] };
  const p = buildPersonaPrompt(args({ screen: sc }));
  assert.match(p, /ref=c9 \[button\] "Approve" \(disabled\)/);
  assert.match(p, /Do not click or fill controls marked \(disabled\)/);
  assert.match(p, /Open dialogs:\n.*Confirm leave/);
  assert.match(p, /If a dialog is open, deal with it first/);
});

test('done forces wait, even with a bad ref; prompt says so', async () => {
  const r = await personaStep(args(), { callModel: seq(J({ action: { type: 'click', ref: 'nope' }, why: 'w', mood: 5, done: 'satisfied', note: 'n' })) });
  assert.deepEqual(r, { action: { type: 'wait' }, why: 'w', mood: 5, done: 'satisfied', note: 'n' });
  assert.match(buildPersonaPrompt(args()), /When you set "done", the action must be \{"type":"wait"\}/);
});

test('invalid ref step carries badRefs, chosen, and keeps note; notice names refs; history shows chosen', async () => {
  const r = await personaStep(args(), { callModel: seq(J({ action: { type: 'pick', messageRefs: ['m1', 'x9'] }, why: 'w', mood: 2, note: 'n' })) });
  assert.deepEqual(r.badRefs, ['x9']);
  assert.equal(r.note, 'n');
  assert.equal(r.chosen.type, 'pick');
  const p = buildPersonaPrompt(args({ history: [r] }));
  assert.match(p, /does not exist on the screen now \(x9\)/);
  assert.match(p, /"messageRefs":\["m1","x9"\]/);
});

test('retry path: bad done and bad mood are re-asked; fill without text rejected', async () => {
  const cm = seq(J({ action: { type: 'wait' }, why: 'w', mood: 3, done: 'maybe' }), J({ action: { type: 'wait' }, why: 'w', mood: 3 }));
  assert.equal((await personaStep(args(), { callModel: cm })).action.type, 'wait');
  assert.match(cm.calls[1], /done must be/);
  const cm2 = seq(J({ action: { type: 'wait' }, why: 'w', mood: 0 }), J({ action: { type: 'wait' }, why: 'w', mood: 1 }));
  assert.equal((await personaStep(args(), { callModel: cm2 })).mood, 1);
  assert.match(cm2.calls[1], /mood must be/);
  const cm3 = seq(J({ action: { type: 'fill', ref: 'c2' }, why: 'w', mood: 3 }), J({ action: { type: 'fill', ref: 'c2', text: 'hi' }, why: 'w', mood: 3 }));
  assert.equal((await personaStep(args(), { callModel: cm3 })).action.text, 'hi');
  assert.match(cm3.calls[1], /fill needs/);
});

test('stage roles, wait realism, caps', () => {
  const p = buildPersonaPrompt(args());
  assert.match(p, /Draft \(marketing\)/);
  assert.match(p, /normal way to reply later/);
  assert.match(p, /terse or slightly unclear/);
  const long = buildPersonaPrompt(args({ screen: { ...screen, text: 'OLD' + 'x'.repeat(7000) + 'NEWEST' } }));
  assert.ok(long.includes('NEWEST') && !long.includes('OLD') && long.includes('…(cut)'));
  const h = buildPersonaPrompt(args({ history: [{ action: { type: 'send', text: 'y'.repeat(1000) }, result: { ok: true } }] }));
  assert.ok(h.includes('…(cut)') && !h.includes('y'.repeat(400)));
});

test('placeholders inside values are not re-expanded', () => {
  const p = buildPersonaPrompt(args({ person: { ...person, goal: 'literal {{SCREEN}} text' } }));
  assert.ok(p.includes('literal {{SCREEN}} text'));
});

test('scroll: direction up or down, ref optional; bad direction is re-asked; ref must be on screen; prompt lists it', async () => {
  const ok = seq(J({ action: { type: 'scroll', direction: 'up' }, why: 'older messages', mood: 3 }));
  assert.deepEqual((await personaStep(args(), { callModel: ok })).action, { type: 'scroll', direction: 'up' });
  const withRef = seq(J({ action: { type: 'scroll', direction: 'down', ref: 'c2' }, why: 'w', mood: 3 }));
  assert.deepEqual((await personaStep(args(), { callModel: withRef })).action, { type: 'scroll', direction: 'down', ref: 'c2' });
  const bad = seq(J({ action: { type: 'scroll', direction: 'sideways' }, why: 'w', mood: 3 }), J({ action: { type: 'scroll', direction: 'down' }, why: 'w', mood: 3 }));
  assert.equal((await personaStep(args(), { callModel: bad })).action.direction, 'down');
  assert.match(bad.calls[1], /scroll needs "direction"/);
  const missing = seq(J({ action: { type: 'scroll', direction: 'up', ref: 'zz' }, why: 'w', mood: 3 }));
  const r = await personaStep(args(), { callModel: missing });
  assert.equal(r.invalidRef, true);
  assert.deepEqual(r.badRefs, ['zz']);
  const p = buildPersonaPrompt(args());
  assert.match(p, /\{"type":"scroll","direction":"up"\|"down"/);
  assert.match(p, /older messages/);
});

test('integer refs from the screen reader: number or numeric string accepted, original number passed on', async () => {
  const numScreen = { text: 'Room', controls: [
    { ref: 7, role: 'button', name: 'Send', enabled: true },
    { ref: 8, role: 'textbox', name: 'Message', enabled: true, value: '' },
    { ref: 12, role: 'button', name: 'Reply · Kim: hi', enabled: true },
  ], dialogs: [], focusRoom: 'Room' };
  const run = async (action) => (await personaStep(args({ screen: numScreen }), { callModel: seq(J({ action, why: 'w', mood: 3 })) })).action;
  assert.deepEqual(await run({ type: 'click', ref: 7 }), { type: 'click', ref: 7 });
  assert.deepEqual(await run({ type: 'click', ref: '7' }), { type: 'click', ref: 7 });
  assert.deepEqual(await run({ type: 'fill', ref: '8', text: 'hi' }), { type: 'fill', ref: 8, text: 'hi' });
  assert.deepEqual(await run({ type: 'pick', messageRefs: ['12', 7] }), { type: 'pick', messageRefs: [12, 7] });
  assert.deepEqual(await run({ type: 'scroll', direction: 'up', ref: '8' }), { type: 'scroll', direction: 'up', ref: 8 });
  const miss = await personaStep(args({ screen: numScreen }), { callModel: seq(J({ action: { type: 'click', ref: 99 }, why: 'w', mood: 3 })) });
  assert.equal(miss.invalidRef, true);
  assert.deepEqual(miss.badRefs, [99]);
  const p = buildPersonaPrompt(args({ screen: numScreen }));
  assert.match(p, /ref=7 \[button\] "Send"/);
  // string refs keep working
  assert.deepEqual((await personaStep(args(), { callModel: seq(J({ action: { type: 'click', ref: 'c1' }, why: 'w', mood: 3 })) })).action, { type: 'click', ref: 'c1' });
  // a non-numeric, non-string ref is malformed
  const bad = seq(J({ action: { type: 'click', ref: { x: 1 } }, why: 'w', mood: 3 }), J({ action: { type: 'click', ref: 7 }, why: 'w', mood: 3 }));
  assert.deepEqual((await personaStep(args({ screen: numScreen }), { callModel: bad })).action, { type: 'click', ref: 7 });
});

test('offscreen controls are marked as scrolled out of view; visible ones are not; rules say to scroll first', () => {
  const sc = { ...screen, controls: [{ ref: 3, role: 'button', name: 'Show older', enabled: true, offscreen: true }, { ref: 4, role: 'button', name: 'Send', enabled: true }] };
  const p = buildPersonaPrompt(args({ screen: sc }));
  assert.match(p, /ref=3 \[button\] "Show older" \(scrolled out of view\)/);
  assert.match(p, /ref=4 \[button\] "Send"\n|ref=4 \[button\] "Send"$/m);
  assert.doesNotMatch(p, /ref=4 \[button\] "Send" \(scrolled out of view\)/);
  assert.match(p, /scrolled out of view.*scroll/i);
});

test('persona prompt names the AI assistant the person uses at work', async () => {
  const { AGENT_PLATFORMS } = await import('../electron/agentPlatforms.mjs');
  const line = (p) => buildPersonaPrompt(args({ person: { ...person, platform: p } })).split('\n').find((l) => l.startsWith('AI assistant you use at work:'));
  const codex = line('codex');
  assert.match(codex, /: Codex\b/);
  assert.match(codex, /connect that one/);
  for (const o of AGENT_PLATFORMS.filter((x) => x.id !== 'codex' && !x.label.includes('Codex'))) assert.ok(!codex.includes(o.label), `codex line must not name ${o.label}`);
  assert.match(line('claude'), /: Claude Code\b/);
  assert.match(line('cursor'), /: Cursor\b/);
  assert.match(line('some-unknown-id'), /: some-unknown-id\b/);
  for (const o of AGENT_PLATFORMS) assert.ok(line(o.id).includes(`work: ${o.label}.`) || line(o.id).includes(`work: ${o.label} `), o.id);
});

test('person with no platform gets no AI assistant line', () => {
  const { platform, ...rest } = person;
  assert.ok(!buildPersonaPrompt(args({ person: rest })).includes('AI assistant you use at work'));
});

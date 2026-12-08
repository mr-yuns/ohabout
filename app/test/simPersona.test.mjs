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
  assert.equal(r.action.type, 'send');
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

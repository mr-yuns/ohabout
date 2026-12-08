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

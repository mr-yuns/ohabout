import test from 'node:test';
import assert from 'node:assert/strict';
import { readMacOnce, MAC_WAIT_DELAY } from '../src/ui/macRead.js';
import { shownWhile } from '../../app/src/lib/loadPhase.js';
import { createI18n } from '../../app/core/i18n/index.mjs';

test('waiting readers share a call and a failed read can be retried on the selected Mac', async () => {
  const remote = { mac: { sid: 'one' }, macGen: 1 };
  let calls = 0, reject;
  const read = () => { calls++; return new Promise((ok, no) => { reject = no; }); };
  const a = readMacOnce(remote, 'info', read);
  const b = readMacOnce(remote, 'info', read);
  assert.equal(a, b);
  await Promise.resolve();
  assert.equal(calls, 1);
  reject(Error('timeout'));
  await assert.rejects(a, /timeout/);
  const ok = () => { calls++; return 'ready'; };
  assert.equal(await readMacOnce(remote, 'info', ok), 'ready');
  assert.equal(calls, 2);
  const stale = readMacOnce(remote, 'info', read);
  remote.macGen++;
  const fresh = readMacOnce(remote, 'info', ok);
  assert.notEqual(stale, fresh);
  assert.equal(await fresh, 'ready');
  reject(Error('offline'));
  await assert.rejects(stale, /offline/);
});

test('long waits name the Mac in either language and disappear on success or error', () => {
  const phase = (s, active, now) => shownWhile(s, {active, now, delay:MAC_WAIT_DELAY, min:0});
  const initial = phase(null, true, 0);
  assert.equal(phase(initial, true, 3999).shown, false);
  const slow = phase(initial, true, 4000);
  assert.equal(slow.shown, true);
  assert.equal(phase(slow, false, 4001).shown, false);
  for (const locale of ['ko','en']) {
    assert.match(createI18n(locale).t('mobile.bridge.waitingForMac', {name:'Studio Mac'}), /Studio Mac/);
  }
});

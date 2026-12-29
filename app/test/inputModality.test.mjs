import assert from 'node:assert/strict';
import test from 'node:test';
import { trackInputModality } from '../src/lib/inputModality.js';

test('repeated typing and composing only change root focus styles when switching input devices', () => {
  const target = new EventTarget(), writes = [];
  const dataset = new Proxy({}, { set(object, key, value) { writes.push(value); object[key] = value; return true; } });
  const stop = trackInputModality(target, { dataset });
  const key = value => target.dispatchEvent(Object.assign(new Event('keydown'), { key: value }));
  key('Meta');
  target.dispatchEvent(new Event('pointerdown'));
  target.dispatchEvent(new Event('pointerdown'));
  for (const value of ['Process', 'Process', 'Enter', 'a', 'b', 'Tab']) key(value);
  target.dispatchEvent(new Event('pointerdown'));
  stop();
  key('a');
  assert.deepEqual(writes, ['mouse', 'key', 'mouse']);
});

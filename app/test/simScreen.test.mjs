// Pure parts of the sim screen reader (app/scripts/sim/screen.mjs): the screen-change key and key-name parsing.
// The real-window checks live in test/sim/screen.test.mjs (run after npm run build).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { screenKey, parseKey } from '../scripts/sim/screen.mjs';

const screen = (over = {}) => ({
  readId: 'r1',
  text: 'Lunch allergens\nhello',
  controls: [{ ref: 1, role: 'textbox', name: 'Message', enabled: true, value: '' }, { ref: 2, role: 'button', name: 'Send', enabled: false }],
  dialogs: [],
  focusRoom: 'Lunch allergens',
  ...over,
});

test('screenKey: same screen gives the same key, even with new refs and a new read id', () => {
  const a = screen();
  const b = screen({ readId: 'r2', controls: a.controls.map((c) => ({ ...c, ref: c.ref + 10 })) });
  assert.equal(typeof screenKey(a), 'string');
  assert.equal(screenKey(a), screenKey(b));
});

test('screenKey: text, control state, dialogs or focused room changes change the key', () => {
  const base = screenKey(screen());
  assert.notEqual(screenKey(screen({ text: 'Lunch allergens\nhello\nnew line' })), base);
  assert.notEqual(screenKey(screen({ controls: [{ ref: 1, role: 'textbox', name: 'Message', enabled: true, value: 'draft' }, { ref: 2, role: 'button', name: 'Send', enabled: true }] })), base);
  assert.notEqual(screenKey(screen({ dialogs: [{ name: 'Search', text: '' }] })), base);
  assert.notEqual(screenKey(screen({ focusRoom: 'Other' })), base);
});

test('parseKey: named keys, single characters and modifier combos; unknown names are null', () => {
  assert.deepEqual(parseKey('Enter'), { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r', modifiers: 0 });
  assert.deepEqual(parseKey('Escape'), { key: 'Escape', code: 'Escape', keyCode: 27, text: undefined, modifiers: 0 });
  assert.deepEqual(parseKey('Meta+K'), { key: 'k', code: 'KeyK', keyCode: 75, text: undefined, modifiers: 4 });
  assert.deepEqual(parseKey('Shift+Tab'), { key: 'Tab', code: 'Tab', keyCode: 9, text: undefined, modifiers: 8 });
  assert.deepEqual(parseKey('a'), { key: 'a', code: 'KeyA', keyCode: 65, text: 'a', modifiers: 0 });
  assert.equal(parseKey('Hyper+Q'), null);
  assert.equal(parseKey('NoSuchKey'), null);
});

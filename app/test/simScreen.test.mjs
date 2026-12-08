// Pure parts of the sim screen reader (app/scripts/sim/screen.mjs): the screen-change key and key-name parsing.
// The real-window checks live in test/sim/screen.test.mjs (run after npm run build).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { screenKey, parseKey, withSession } from '../scripts/sim/screen.mjs';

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

test('screenKey ignores clock times and relative times (ko and en)', () => {
  const at = (text, name) => screen({ text, controls: [{ ref: 1, role: 'button', name, enabled: true }] });
  assert.equal(screenKey(at('Test Owner 오후 9:49\nhello\n3분 전', '답글 · Test Owner 오후 9:49 메시지: hello')),
    screenKey(at('Test Owner 오후 10:02\nhello\n방금', '답글 · Test Owner 오후 10:02 메시지: hello')));
  assert.equal(screenKey(at('Message at 9:49 PM\n5 min ago', 'Reply')), screenKey(at('Message at 11:03 AM\njust now', 'Reply')));
  assert.equal(screenKey(at('updated 2 hours ago', 'x')), screenKey(at('updated 1 hour ago', 'x')));
  assert.notEqual(screenKey(at('hello\n3분 전', 'x')), screenKey(at('hello there\n3분 전', 'x')), 'other text still counts');
  assert.notEqual(screenKey(at('3 tasks', 'x')), screenKey(at('4 tasks', 'x')), 'plain numbers still count');
});

test('screenKey counts the offscreen mark', () => {
  const a = screen();
  const b = screen({ controls: a.controls.map((c, i) => (i === 0 ? { ...c, offscreen: true } : c)) });
  assert.notEqual(screenKey(a), screenKey(b));
});

test('withSession: after the time limit nothing more runs against the window', async () => {
  const { createServer } = await import('node:http');
  // A CDP endpoint that answers the target list only after the limit.
  const server = createServer((req, res) => { setTimeout(() => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify([{ type: 'page', webSocketDebuggerUrl: 'ws://127.0.0.1:9/devtools/page/x' }])); }, 400); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  let ran = 0;
  try {
    await assert.rejects(withSession(server.address().port, async () => { ran++; }, 150), /timed out after 0.15 s/);
    await new Promise((r) => setTimeout(r, 700));
    assert.equal(ran, 0, 'the work did not run after the failure was reported');
  } finally { server.closeAllConnections?.(); server.close(); }
});

test('clipText keeps the pinned block when text > TEXT_MAX', async () => {
  const { clipText } = await import('../scripts/sim/screen.mjs');
  const pinned = 'Direction card\nBuild: add allergens';
  const body = `${pinned}\n${'x'.repeat(30000)}\nlast line`;
  const out = clipText(body, pinned);
  assert.ok(out.startsWith(pinned));
  assert.ok(out.length <= 20000 + pinned.length + 10);
  assert.ok(out.endsWith('last line'));
  assert.equal(out.split(pinned).length, 2, 'pinned text appears once');
  assert.equal(clipText('short', ''), 'short');
  assert.equal(clipText('short', undefined), 'short');
});

test('clipText caps a long pinned block and keeps the total within TEXT_MAX', async () => {
  const { clipText } = await import('../scripts/sim/screen.mjs');
  const pinned = `card\n${'p'.repeat(9000)}`;
  const out = clipText(`${pinned}\n${'x'.repeat(30000)}\nlast line`, pinned);
  assert.ok(out.length <= 20000, `length ${out.length}`);
  assert.ok(out.startsWith('card\n'));
  assert.ok(out.endsWith('last line'));
});

test('clipText shows several pins once each, in the order given', async () => {
  const { clipText } = await import('../scripts/sim/screen.mjs');
  const out = clipText('head\nPIN-A line\nmiddle\nPIN-B line\ntail', ['PIN-A line', 'PIN-B line']);
  assert.equal(out.split('PIN-A line').length, 2);
  assert.equal(out.split('PIN-B line').length, 2);
  assert.ok(out.indexOf('PIN-A line') < out.indexOf('PIN-B line') && out.indexOf('PIN-B line') < out.indexOf('head'));
  const odd = clipText('a b\nPIN-A line', ['PIN-A  line (rendered differently)']);
  assert.ok(odd.startsWith('PIN-A  line'));
});

test('pinnedTexts keeps only visible, non-aria-hidden pins', async () => {
  const { pinnedTexts } = await import('../scripts/sim/screen.mjs');
  const el = (text, { sized = true, hidden = false } = {}) => ({ innerText: text, sized, closest: (sel) => (hidden && sel === '[aria-hidden="true"]' ? {} : null) });
  const out = pinnedTexts([el('shown'), el('zero', { sized: false }), el('hid', { hidden: true })], (e) => e.sized);
  assert.deepEqual(out, ['shown']);
});

test('pinned review block survives TEXT_MAX', async () => {
  const { clipText } = await import('../scripts/sim/screen.mjs');
  const review = 'Re-checked just now\nChanged: Build — add an allergens field\nQuote: "list every dish"';
  const consult = 'Consult draft\nIssue: which export first';
  const out = clipText(`header\n${review}\n${'m'.repeat(30000)}\n${consult}\nlast line`, [review, consult]);
  assert.ok(out.startsWith(review), 'review card first');
  assert.ok(out.includes(consult));
  assert.equal(out.split(review).length, 2);
  assert.ok(out.length <= 20000);
  assert.ok(out.endsWith('last line'));
});

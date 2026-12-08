// Real-window checks for the sim screen reader (app/scripts/sim/screen.mjs).
// macOS, after `cd app && npm run build`: node --test test/sim/screen.test.mjs
// One Electron window on a temp server with the harness's fake AI (ROOM_FAKE_AI), so no real AI runs. Not in the default npm test glob.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHarness, until } from '../../scripts/electronHarness.mjs';
import { readScreen, act, screenKey } from '../../scripts/sim/screen.mjs';
import { createI18n } from '../../core/i18n/index.mjs';

const { t } = createI18n('ko');
const ROOM = 'Lunch allergens';
let h;
let ui;

before(async () => {
  h = await createHarness({ prefix: 'ohabout-sim-screen-' });
  await h.writeFakes();
  await h.startServer();
  ui = await h.openClient('p1', { fillMode: 'replace', firstLine: true, cdpTimeout: 15000 });
  await h.signup(ui, 'owner@example.invalid', 'Test Owner', 'Sim-' + Math.random().toString(36).slice(2) + '9a');
  await h.onboarding(ui);
  // A feature channel with two stages (flow switched off: nothing runs). Its progress row sits under the header.
  await ui.read(`window.room.api('POST', '/api/rooms', { kind: 'feature', title: ${JSON.stringify(ROOM)}, ai: 'claude', role: 'dev', stages: [{ label: 'Build', roles: ['dev'] }, { label: 'Review', roles: ['QA'] }], invite: [] }).then((r) => r.room.id)`);
}, { timeout: 120000 });

after(async () => { await h?.cleanup(); });

const named = (screen, role, name) => screen.controls.find((c) => c.role === role && c.name === name);
const nameHas = (screen, part) => screen.controls.find((c) => c.name.includes(part));

// Opens the channel the way a person would: read the screen, click the channel row by its name.
async function openChannel() {
  return until(async () => {
    const s = await readScreen(ui);
    if (s.focusRoom === ROOM && named(s, 'textbox', t('composer.message'))) return s;
    const row = s.controls.find((c) => c.name.includes(ROOM) && c.enabled);
    if (row) await act(ui, { type: 'click', ref: row.ref }, s);
    else {
      const rail = s.controls.find((c) => c.role === 'button' && c.name.startsWith('채널'));
      if (rail) await act(ui, { type: 'click', ref: rail.ref }, s);
    }
    return false;
  }, 'channel opened', 30000);
}

test('channel screen: text plus the message box and send button as controls; empty send is disabled', { timeout: 60000 }, async () => {
  const s = await openChannel();
  assert.equal(typeof s.text, 'string');
  assert.ok(s.text.includes(ROOM), 'channel title is in the screen text');
  const box = named(s, 'textbox', t('composer.message'));
  const send = named(s, 'button', t('composer.send'));
  assert.ok(box, 'message box listed');
  assert.ok(send, 'send button listed');
  assert.equal(send.enabled, false, 'send is disabled while the box is empty');
  assert.deepEqual(await act(ui, { type: 'click', ref: send.ref }, s), { ok: false, error: 'disabled' });
  for (const c of s.controls) assert.ok(Number.isInteger(c.ref) && typeof c.role === 'string' && typeof c.name === 'string' && typeof c.enabled === 'boolean', JSON.stringify(c));
  assert.equal(new Set(s.controls.map((c) => c.ref)).size, s.controls.length, 'refs are unique');
});

test('flow stage row is a clickable control', { timeout: 30000 }, async () => {
  const s = await openChannel();
  const row = s.controls.find((c) => c.role === 'button' && c.name.includes('Build') && c.enabled);
  assert.ok(row, `stage row listed: ${JSON.stringify(s.controls.map((c) => c.name))}`);
});

test('fill puts text in the box; send posts it and the text shows on screen', { timeout: 60000 }, async () => {
  let s = await openChannel();
  const box = named(s, 'textbox', t('composer.message'));
  assert.deepEqual(await act(ui, { type: 'fill', ref: box.ref, text: 'draft words' }, s), { ok: true });
  s = await readScreen(ui);
  assert.equal(named(s, 'textbox', t('composer.message')).value, 'draft words');
  assert.equal(named(s, 'button', t('composer.send')).enabled, true);
  const before = screenKey(s);
  const msg = 'hello from the sim ' + Date.now();
  assert.deepEqual(await act(ui, { type: 'send', text: msg }, s), { ok: true });
  s = await until(async () => { const x = await readScreen(ui); return x.text.includes(msg) && x; }, 'sent message shows');
  assert.notEqual(screenKey(s), before);
  assert.equal(named(s, 'textbox', t('composer.message')).value, '', 'box is empty after sending');
});

test('unknown or stale refs fail with no-such-control', { timeout: 30000 }, async () => {
  const old = await openChannel();
  assert.deepEqual(await act(ui, { type: 'click', ref: 99999 }, old), { ok: false, error: 'no-such-control' });
  const fresh = await readScreen(ui);
  const send = named(old, 'button', t('composer.send'));
  assert.deepEqual(await act(ui, { type: 'click', ref: send.ref }, old), { ok: false, error: 'no-such-control' }, 'a ref from an older read is not valid');
  assert.ok(named(fresh, 'button', t('composer.send')));
  assert.deepEqual(await act(ui, { type: 'pick', messageRefs: [99999] }, fresh), { ok: false, error: 'no-such-control' });
});

test('with a modal open only its controls are listed; Escape closes it', { timeout: 60000 }, async () => {
  let s = await openChannel();
  // The search field in the top bar opens a modal search palette.
  const search = named(s, 'button', t('nav.topBar.search'));
  assert.ok(search, `search control: ${JSON.stringify(s.controls.map((c) => c.name))}`);
  assert.deepEqual(await act(ui, { type: 'click', ref: search.ref }, s), { ok: true });
  s = await until(async () => { const x = await readScreen(ui); return x.dialogs.length > 0 && x; }, 'dialog open');
  assert.equal(s.dialogs.at(-1).name, t('nav.search.dialog.all'), 'the topmost dialog is last, with its name');
  assert.equal(named(s, 'button', t('composer.send')), undefined, 'send button behind the modal is not listed');
  assert.equal(named(s, 'textbox', t('composer.message')), undefined, 'message box behind the modal is not listed');
  assert.ok(s.controls.length > 0, 'the dialog has its own controls');
  assert.deepEqual(await act(ui, { type: 'key', key: 'Escape' }, s), { ok: true });
  s = await until(async () => { const x = await readScreen(ui); return x.dialogs.length === 0 && x; }, 'dialog closed');
  assert.ok(named(s, 'button', t('composer.send')), 'send button back after closing');
});

test('attach: no chooser gives no-such-control; the + menu file item opens a chooser that attach fills', { timeout: 60000 }, async () => {
  let s = await openChannel();
  const file = join(h.root, 'menu-notes.txt');
  await writeFile(file, 'monday: bibimbap\n');
  assert.deepEqual(await act(ui, { type: 'attach', file }, s), { ok: false, error: 'no-such-control' });
  const plus = named(s, 'button', t('composer.add'));
  assert.ok(plus, 'composer + button');
  assert.deepEqual(await act(ui, { type: 'click', ref: plus.ref }, s), { ok: true });
  s = await until(async () => { const x = await readScreen(ui); return x.controls.find((c) => c.name.includes(t('composer.menuAttach'))) && x; }, 'attach menu item');
  const item = s.controls.find((c) => c.name.includes(t('composer.menuAttach')));
  assert.deepEqual(await act(ui, { type: 'click', ref: item.ref }, s), { ok: true });
  s = await until(async () => { const x = await readScreen(ui); return x.dialogs.some((d) => d.kind === 'file-chooser') && x; }, 'file chooser waiting');
  assert.deepEqual(await act(ui, { type: 'attach', file }, s), { ok: true });
  s = await until(async () => { const x = await readScreen(ui); return x.text.includes('menu-notes.txt') && x; }, 'attached file shows');
  assert.ok(!s.dialogs.some((d) => d.kind === 'file-chooser'), 'chooser is gone after attaching');
});

test('attach sets files on a file input in the page', { timeout: 30000 }, async () => {
  const file = join(h.root, 'guide.md');
  await writeFile(file, '# guide\n');
  // A plain file input put in the page by the test (the app screens that have one are deep in settings).
  await ui.read(`(() => { const i = document.createElement('input'); i.type = 'file'; i.id = 'sim-test-file'; i.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0'; i.addEventListener('change', () => { window.__simTestPicked = [...i.files].map((f) => f.name); }); document.body.append(i); return true; })()`);
  try {
    const s = await readScreen(ui);
    assert.deepEqual(await act(ui, { type: 'attach', file }, s), { ok: true });
    assert.deepEqual(await until(() => ui.read('window.__simTestPicked || null'), 'change fired'), ['guide.md']);
  } finally {
    await ui.read(`document.getElementById('sim-test-file')?.remove(), true`);
  }
});

// Real-window checks for the sim screen reader (app/scripts/sim/screen.mjs).
// macOS, after `cd app && npm run build`: node --test test/sim/screen.test.mjs
// One Electron window on a temp server with the harness's fake AI (ROOM_FAKE_AI), so no real AI runs. Not in the default npm test glob.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHarness, until } from '../../scripts/electronHarness.mjs';
import { readScreen, act, screenKey } from '../../scripts/sim/screen.mjs';
import { createI18n } from '../../core/i18n/index.mjs';

const { t } = createI18n('ko');
const ROOM = 'Lunch allergens';
const LONG_A = 'Old notes A';
const LONG_B = 'Old notes B';
const OLD = 130; // more than one page of messages (the server sends 120 at a time)
let h;
let ui;
let files; // the folder attach may read from

before(async () => {
  h = await createHarness({ prefix: 'ohabout-sim-screen-', serverOptions: { rateLimit: false } });
  await h.writeFakes();
  await h.startServer();
  files = join(h.root, 'files');
  await mkdir(files, { recursive: true });
  ui = await h.openClient('p1', { fillMode: 'replace', firstLine: true, cdpTimeout: 30000 });
  await h.signup(ui, 'owner@example.invalid', 'Test Owner', 'Sim-' + Math.random().toString(36).slice(2) + '9a');
  await h.onboarding(ui);
  const room = (title) => `window.room.api('POST', '/api/rooms', { kind: 'feature', title: ${JSON.stringify(title)}, ai: 'claude', role: 'dev', stages: [{ label: 'Build', roles: ['dev'] }, { label: 'Review', roles: ['QA'] }], invite: [] }).then((r) => r.room.id)`;
  // A feature channel with two stages (flow switched off: nothing runs). Its progress row sits under the header.
  await ui.read(room(ROOM));
  // Two channels with more than one page of old messages, for scrolling and offscreen controls.
  for (const title of [LONG_A, LONG_B]) {
    await ui.read(`(async () => { const id = await ${room(title)}; for (let i = 0; i < ${OLD}; i++) await window.room.api('POST', '/api/rooms/' + id + '/messages', { body: 'old-' + String(i).padStart(3, '0') }); return id; })()`);
  }
}, { timeout: 180000 });

after(async () => { await h?.cleanup(); });

const named = (screen, role, name) => screen.controls.find((c) => c.role === role && c.name === name);
const prefix = (key) => t(key, { aria: '' }).trim();

// Opens a channel the way a person would: read the screen, click the channel row by its name.
async function openRoom(title = ROOM) {
  return until(async () => {
    const s = await readScreen(ui);
    if (s.focusRoom === title && named(s, 'textbox', t('composer.message'))) return s;
    const row = s.controls.find((c) => c.role === 'button' && !c.offscreen && c.enabled && (c.name === title || c.name.endsWith(` ${title}`)));
    if (row) await act(ui, { type: 'click', ref: row.ref }, s);
    else {
      const rail = s.controls.find((c) => c.role === 'button' && c.name.startsWith('채널'));
      if (rail) await act(ui, { type: 'click', ref: rail.ref }, s);
    }
    return false;
  }, `${title} opened`, 30000);
}

test('channel screen: text plus the message box and send button as controls; empty send is disabled', { timeout: 60000 }, async () => {
  const s = await openRoom();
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

test('flow stage row (not the header stage chip) is a clickable control that opens the stage view', { timeout: 30000 }, async () => {
  let s = await openRoom();
  const isRow = (c, key) => c.role === 'button' && c.name.startsWith(prefix(key)) && c.name.includes('Build');
  const row = s.controls.find((c) => isRow(c, 'flow.bar.ariaClosed'));
  assert.ok(row, `stage row listed: ${JSON.stringify(s.controls.map((c) => c.name))}`);
  assert.ok(row.enabled);
  assert.deepEqual(await act(ui, { type: 'click', ref: row.ref }, s), { ok: true });
  s = await until(async () => { const x = await readScreen(ui); return x.controls.find((c) => isRow(c, 'flow.bar.ariaOpen') && c.value === 'expanded') && x; }, 'stage view open');
  const open = s.controls.find((c) => isRow(c, 'flow.bar.ariaOpen'));
  assert.deepEqual(await act(ui, { type: 'click', ref: open.ref }, s), { ok: true });
  await until(async () => (await readScreen(ui)).controls.some((c) => isRow(c, 'flow.bar.ariaClosed')), 'stage view closed');
});

test('fill puts text in the box; send posts it and the text shows on screen', { timeout: 60000 }, async () => {
  let s = await openRoom();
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
  const old = await openRoom();
  assert.deepEqual(await act(ui, { type: 'click', ref: 99999 }, old), { ok: false, error: 'no-such-control' });
  const fresh = await readScreen(ui);
  const send = named(old, 'button', t('composer.send'));
  assert.deepEqual(await act(ui, { type: 'click', ref: send.ref }, old), { ok: false, error: 'no-such-control' }, 'a ref from an older read is not valid');
  assert.ok(named(fresh, 'button', t('composer.send')));
  assert.deepEqual(await act(ui, { type: 'pick', messageRefs: [99999] }, fresh), { ok: false, error: 'no-such-control' });
});

test('with a modal open only its controls are listed; Escape closes it', { timeout: 60000 }, async () => {
  let s = await openRoom();
  // The search field in the top bar opens a modal search palette.
  const search = named(s, 'button', t('nav.topBar.search'));
  assert.ok(search, `search control: ${JSON.stringify(s.controls.map((c) => c.name))}`);
  assert.deepEqual(await act(ui, { type: 'click', ref: search.ref }, s), { ok: true });
  s = await until(async () => { const x = await readScreen(ui); return x.dialogs.length > 0 && x; }, 'dialog open');
  assert.equal(s.dialogs.at(-1).name, t('nav.search.dialog.all'), 'the topmost dialog is last, with its name');
  assert.equal(s.dialogs.at(-1).modal, true);
  assert.equal(named(s, 'button', t('composer.send')), undefined, 'send button behind the modal is not listed');
  assert.equal(named(s, 'textbox', t('composer.message')), undefined, 'message box behind the modal is not listed');
  assert.ok(s.controls.length > 0, 'the dialog has its own controls');
  assert.deepEqual(await act(ui, { type: 'key', key: 'Escape' }, s), { ok: true });
  s = await until(async () => { const x = await readScreen(ui); return x.dialogs.length === 0 && x; }, 'dialog closed');
  assert.ok(named(s, 'button', t('composer.send')), 'send button back after closing');
});

test('a non-modal popover (alerts) shows in dialogs but hides nothing behind it', { timeout: 60000 }, async () => {
  let s = await openRoom();
  const bell = s.controls.find((c) => c.role === 'button' && c.name.startsWith(t('alerts.bell.title')));
  assert.ok(bell, 'alerts bell listed');
  assert.deepEqual(await act(ui, { type: 'click', ref: bell.ref }, s), { ok: true });
  try {
    s = await until(async () => { const x = await readScreen(ui); return x.dialogs.some((d) => d.name === t('alerts.bell.title')) && x; }, 'alerts popover open');
    assert.equal(s.dialogs.find((d) => d.name === t('alerts.bell.title')).modal, false);
    assert.ok(named(s, 'textbox', t('composer.message')), 'message box behind the popover is still listed');
    assert.ok(named(s, 'button', t('composer.send')), 'send button behind the popover is still listed');
    assert.ok(s.controls.find((c) => c.role === 'button' && c.name.startsWith(prefix('flow.bar.ariaClosed'))), 'stage row still listed');
    assert.ok(s.controls.find((c) => c.name === t('alerts.bell.unreadOnly')), 'the popover lists its own controls');
  } finally {
    await act(ui, { type: 'key', key: 'Escape' }, s);
    await until(async () => !(await readScreen(ui)).dialogs.some((d) => d.name === t('alerts.bell.title')), 'alerts popover closed');
  }
});

test('hover-only message tools are listed for visible messages and reached by hovering the row', { timeout: 60000 }, async () => {
  let s = await openRoom();
  const tools = s.controls.filter((c) => / · .*: hello from the sim/.test(c.name));
  assert.ok(tools.length >= 3, `message tools listed: ${JSON.stringify(tools.map((c) => c.name))}`);
  for (const c of tools) {
    assert.match(c.name, /^[^·]+ · .*Test Owner.*: hello from the sim/);
    assert.doesNotMatch(c.name, /\d{1,2}:\d{2}|오전|오후/, 'no clock time in the tool name');
  }
  const quote = tools.find((c) => c.name.split(' · ')[0].endsWith(t('misc.msg.quote', {})));
  assert.ok(quote, `quote reply tool: ${JSON.stringify(tools.map((c) => c.name))}`);
  assert.deepEqual(await act(ui, { type: 'click', ref: quote.ref }, s), { ok: true });
  s = await until(async () => { const x = await readScreen(ui); return named(x, 'button', t('composer.cancelReply')) && x; }, 'reply strip open');
  assert.deepEqual(await act(ui, { type: 'click', ref: named(s, 'button', t('composer.cancelReply')).ref }, s), { ok: true });
  await until(async () => !named(await readScreen(ui), 'button', t('composer.cancelReply')), 'reply strip closed');
});

test('attach fills only a chooser a click opened, from inside filesRoot', { timeout: 60000 }, async () => {
  let s = await openRoom();
  const file = join(files, 'menu-notes.txt');
  await writeFile(file, 'monday: bibimbap\n');
  await writeFile(join(h.root, 'outside.txt'), 'x\n');
  assert.deepEqual(await act(ui, { type: 'attach', file }, s, { filesRoot: files }), { ok: false, error: 'no-such-control' }, 'no chooser open');
  // A file input sitting in the page is not filled without a click.
  await ui.read(`(() => { const i = document.createElement('input'); i.type = 'file'; i.id = 'sim-hidden-file'; i.hidden = true; document.body.append(i); return true; })()`);
  try {
    assert.deepEqual(await act(ui, { type: 'attach', file }, await readScreen(ui), { filesRoot: files }), { ok: false, error: 'no-such-control' });
  } finally { await ui.read(`(document.getElementById('sim-hidden-file')?.remove(), true)`); }
  s = await readScreen(ui);
  const plus = named(s, 'button', t('composer.add'));
  assert.deepEqual(await act(ui, { type: 'click', ref: plus.ref }, s), { ok: true });
  s = await until(async () => { const x = await readScreen(ui); return x.controls.find((c) => c.name.includes(t('composer.menuAttach'))) && x; }, 'attach menu item');
  assert.deepEqual(await act(ui, { type: 'click', ref: s.controls.find((c) => c.name.includes(t('composer.menuAttach'))).ref }, s), { ok: true });
  s = await until(async () => { const x = await readScreen(ui); return x.dialogs.some((d) => d.kind === 'file-chooser') && x; }, 'file chooser waiting');
  assert.deepEqual(await act(ui, { type: 'attach', file: join(h.root, 'outside.txt') }, s, { filesRoot: files }), { ok: false, error: 'no-such-file' }, 'outside filesRoot');
  assert.deepEqual(await act(ui, { type: 'attach', file: join(files, '..', 'outside.txt') }, s, { filesRoot: files }), { ok: false, error: 'no-such-file' }, 'climbing out of filesRoot');
  assert.deepEqual(await act(ui, { type: 'attach', file }, s), { ok: false, error: 'no-such-file' }, 'no filesRoot given');
  assert.deepEqual(await act(ui, { type: 'attach', file }, s, { filesRoot: files }), { ok: true });
  s = await until(async () => { const x = await readScreen(ui); return x.text.includes('menu-notes.txt') && x; }, 'attached file shows');
  assert.ok(!s.dialogs.some((d) => d.kind === 'file-chooser'), 'chooser is gone after attaching');
});

test('Escape cancels a held chooser (cancel event); a new click then attach fills it', { timeout: 30000 }, async () => {
  const file = join(files, 'guide.md');
  await writeFile(file, '# guide\n');
  // A visible file input put in the page by the test.
  await ui.read(`(() => { const i = document.createElement('input'); i.type = 'file'; i.id = 'sim-test-file'; i.setAttribute('aria-label', 'Sim test file'); i.style.cssText = 'position:fixed;left:200px;top:8px;width:120px;height:24px;z-index:99999';
    window.__simTest = { cancelled: 0, picked: null };
    i.addEventListener('cancel', () => { window.__simTest.cancelled++; }); i.addEventListener('change', () => { window.__simTest.picked = [...i.files].map((f) => f.name); });
    document.body.append(i); return true; })()`);
  try {
    let s = await readScreen(ui);
    const input = s.controls.find((c) => c.name === 'Sim test file');
    assert.ok(input, 'file input listed');
    assert.deepEqual(await act(ui, { type: 'click', ref: input.ref }, s), { ok: true });
    s = await until(async () => { const x = await readScreen(ui); return x.dialogs.some((d) => d.kind === 'file-chooser') && x; }, 'chooser held');
    assert.deepEqual(await act(ui, { type: 'key', key: 'Escape' }, s), { ok: true });
    s = await readScreen(ui);
    assert.ok(!s.dialogs.some((d) => d.kind === 'file-chooser'), 'chooser gone');
    assert.equal(await ui.read('window.__simTest.cancelled'), 1, 'cancel event fired');
    assert.deepEqual(await act(ui, { type: 'attach', file }, s, { filesRoot: files }), { ok: false, error: 'no-such-control' }, 'nothing to fill after cancel');
    assert.deepEqual(await act(ui, { type: 'click', ref: s.controls.find((c) => c.name === 'Sim test file').ref }, s), { ok: true });
    assert.deepEqual(await act(ui, { type: 'attach', file }, await readScreen(ui), { filesRoot: files }), { ok: true });
    assert.deepEqual(await until(() => ui.read('window.__simTest.picked'), 'change fired'), ['guide.md']);
  } finally {
    await ui.read(`(document.getElementById('sim-test-file')?.remove(), true)`);
  }
});

test('scroll up over the message list loads older messages; bad direction is refused', { timeout: 90000 }, async () => {
  let s = await openRoom(LONG_A);
  assert.ok(!s.text.includes('old-000'), 'the oldest message is not loaded at first');
  assert.deepEqual(await act(ui, { type: 'scroll', direction: 'sideways' }, s), { ok: false, error: 'bad-direction' });
  const start = screenKey(s);
  let n = 0;
  s = await until(async () => {
    n++;
    const x = await readScreen(ui);
    if (x.text.includes('old-000')) return x;
    assert.deepEqual(await act(ui, { type: 'scroll', direction: 'up' }, x), { ok: true });
    return false;
  }, 'oldest message after scrolling up', 60000);
  assert.ok(n > 1, 'took scrolling');
  assert.notEqual(screenKey(s), start);
  assert.deepEqual(await act(ui, { type: 'scroll', direction: 'down' }, s), { ok: true });
});

test('controls scrolled out of view are listed as offscreen and clicked after scrolling them into view', { timeout: 60000 }, async () => {
  let s = await openRoom(LONG_B);
  const older = s.controls.find((c) => c.name === t('chat.room.showOlder'));
  assert.ok(older, `show-older control listed: ${JSON.stringify(s.controls.filter((c) => c.offscreen).map((c) => c.name).slice(0, 20))}`);
  assert.equal(older.offscreen, true);
  assert.ok(!s.text.includes('old-000'));
  assert.deepEqual(await act(ui, { type: 'click', ref: older.ref }, s), { ok: true });
  s = await until(async () => { const x = await readScreen(ui); return x.text.includes('old-000') && x; }, 'older messages loaded');
  assert.ok(s.controls.every((c) => c.offscreen === undefined || c.offscreen === true));
});

test('send with two message boxes and none focused is ambiguous', { timeout: 60000 }, async () => {
  let s = await openRoom();
  const thread = s.controls.find((c) => c.name.split(' · ')[0] === t('misc.msg.thread') && /: hello from the sim/.test(c.name));
  assert.ok(thread, 'thread tool listed');
  assert.deepEqual(await act(ui, { type: 'click', ref: thread.ref }, s), { ok: true });
  s = await until(async () => { const x = await readScreen(ui); return x.controls.filter((c) => c.role === 'textbox' && !c.offscreen && c.name === t('composer.message')).length >= 2 && x; }, 'thread box open');
  await ui.read('(document.activeElement?.blur(), true)');
  assert.deepEqual(await act(ui, { type: 'send', text: 'which box?' }, await readScreen(ui)), { ok: false, error: 'ambiguous' });
});

test('offscreen controls are capped at 40, nearest first, with a scroll hint in the text', { timeout: 30000 }, async () => {
  await openRoom();
  // A scroll box with 100 buttons put in the page by the test: about 4 fit, the rest are below.
  await ui.read(`(() => { const box = document.createElement('div'); box.id = 'sim-cap-box'; box.style.cssText = 'position:fixed;left:420px;top:120px;width:220px;height:120px;overflow:auto;z-index:99999;background:#fff';
    window.__simCap = [];
    for (let i = 0; i < 100; i++) { const b = document.createElement('button'); b.textContent = 'Cap ' + String(i).padStart(3, '0'); b.style.cssText = 'display:block;height:30px;width:200px'; b.onclick = () => window.__simCap.push(i); box.append(b); }
    document.body.append(box); return true; })()`);
  try {
    const s = await readScreen(ui);
    const off = s.controls.filter((c) => c.offscreen);
    assert.ok(off.length <= 40, `offscreen ${off.length}`);
    const cap = (i) => s.controls.find((c) => c.name === `Cap ${String(i).padStart(3, '0')}`);
    assert.ok(cap(0) && !cap(0).offscreen, 'first button is on screen');
    assert.ok(cap(5)?.offscreen, 'a near offscreen button is listed');
    assert.equal(cap(99), undefined, 'the farthest one is left out');
    assert.match(s.text, /\(more controls below — scroll to see them\)$/);
    assert.deepEqual(await act(ui, { type: 'click', ref: cap(20).ref }, s), { ok: true });
    assert.deepEqual(await ui.read('window.__simCap'), [20]);
  } finally {
    await ui.read(`(document.getElementById('sim-cap-box')?.remove(), true)`);
  }
});

// Flow simulator: read a real app window as text plus the controls a person could use right now, and act on those controls.
// A persona AI sees only what readScreen returns (never app internals) and picks one action for act.
//
//   readScreen(win) -> { readId, text, controls: [{ ref, role, name, enabled, value? }], dialogs: [{ kind, name, text }], focusRoom }
//   act(win, action, screen) -> { ok: true } | { ok: false, error }
//   screenKey(screen) -> string   short hash to tell whether the screen changed
//
// `win` is a window object from electronHarness.mjs openClient (uses win.read, win.call and win.port).
// The reader is a DOM summary taken with Runtime.evaluate (not the accessibility tree):
// - A control is a button, link, input, textarea, select, contenteditable, or an element with an interactive role
//   (button, link, tab, menuitem*, option, checkbox, radio, switch, combobox, textbox, slider, treeitem). Click listeners are not chased.
// - It is listed only when it is visible now: non-zero box, its center inside the viewport (controls scrolled out of view are not listed;
//   the persona can scroll with keys), and document.elementFromPoint at that center hits it or something inside it (or its label).
//   Controls under aria-hidden="true" are skipped.
// - When a dialog is open (role dialog/alertdialog or <dialog open>), only controls inside the topmost dialog are listed, plus popup
//   menus/listboxes that are not inside any dialog (menus are portaled to the page body) and still pass the hit test.
// - name is the accessible name: aria-label, aria-labelledby, label, text, placeholder, title (whitespace collapsed, 160 chars max).
// - ref numbers are valid for this read only: each read stamps data-sim-ref="<readId>:<ref>" on the listed elements and removes older stamps,
//   so a ref from an older read (or a control that went away) fails with no-such-control.
// File choosers: the reader installs a page guard so a file input click never opens the native file dialog on screen. The click is held
// instead and shows as a dialog { kind: 'file-chooser' } until an attach action fills it.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const TEXT_MAX = 20000; // screen text cap: the start (sidebar, header) and the end (latest messages, composer) are kept
const TEXT_HEAD = 4000;

// ── page side (serialized into Runtime.evaluate; must not close over anything)
function pageLib() {
  const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
  const lines = (s) => String(s ?? '').split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
  const ROLES = ['button', 'link', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'checkbox', 'radio', 'switch', 'combobox', 'textbox', 'searchbox', 'slider', 'spinbutton', 'treeitem'];
  const SEL = ['button', 'a[href]', 'input:not([type=hidden])', 'textarea', 'select', 'summary', '[contenteditable=""]', '[contenteditable=true]', '[contenteditable=plaintext-only]', ...ROLES.map((r) => `[role=${r}]`)].join(',');
  const DIALOG_SEL = '[role=dialog], [role=alertdialog], dialog[open]';
  const POPUP_SEL = '[role=menu], [role=listbox]';
  const sized = (el) => { const r = el.getBoundingClientRect(); return r.width >= 1 && r.height >= 1; };
  // The box a person would click: the element, or the first sized label of a zero-size input (custom checkboxes).
  const target = (el) => { if (sized(el)) return el; for (const l of el.labels || []) if (sized(l)) return l; return null; };
  const point = (el) => {
    const t = target(el);
    if (!t) return null;
    const r = t.getBoundingClientRect();
    const x = r.left + r.width / 2; const y = r.top + r.height / 2;
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return null;
    const hit = document.elementFromPoint(x, y);
    if (!hit) return null;
    if (hit === el || el.contains(hit) || t.contains(hit) || [...(el.labels || [])].some((l) => l.contains(hit))) return { x, y };
    return null;
  };
  const dialogs = () => {
    const list = [...document.querySelectorAll(DIALOG_SEL)].filter((d) => sized(d) && getComputedStyle(d).visibility !== 'hidden');
    const onTop = list.filter((d) => { const r = d.getBoundingClientRect(); const h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return h && d.contains(h); });
    const top = (onTop.length ? onTop : list).at(-1) || null;
    return { list: top ? [...list.filter((d) => d !== top), top] : list, top };
  };
  const inScope = (el, top) => {
    if (!top || top.contains(el)) return true;
    const pop = el.closest(POPUP_SEL);
    return !!pop && !pop.closest(DIALOG_SEL);
  };
  const disabled = (el) => !!(el.disabled || el.closest('fieldset:disabled') || el.closest('[aria-disabled="true"]'));
  const isField = (el) => el.tagName === 'TEXTAREA' || el.isContentEditable
    || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'file', 'range', 'color'].includes(el.type));
  const roleOf = (el) => {
    const r = clean(el.getAttribute('role')).split(' ')[0];
    // Text entry with autocomplete (role=combobox on a textarea, like the message box) reads as a textbox: it is filled, not picked from.
    if (r && r !== 'presentation' && r !== 'none' && !(r === 'combobox' && isField(el))) return r;
    const tag = el.tagName.toLowerCase();
    if (tag === 'a') return 'link';
    if (tag === 'button' || tag === 'summary') return 'button';
    if (tag === 'select') return el.multiple ? 'listbox' : 'combobox';
    if (tag === 'input') return ({ checkbox: 'checkbox', radio: 'radio', range: 'slider', button: 'button', submit: 'button', reset: 'button', image: 'button', file: 'button', search: 'searchbox', number: 'spinbutton' })[el.type] || 'textbox';
    return 'textbox'; // textarea, contenteditable
  };
  const nameOf = (el) => {
    let n = clean(el.getAttribute('aria-label'));
    if (!n && el.getAttribute('aria-labelledby')) n = clean(el.getAttribute('aria-labelledby').split(/\s+/).map((id) => document.getElementById(id)?.innerText || '').join(' '));
    if (!n && el.labels?.length) n = clean([...el.labels].map((l) => l.innerText).join(' '));
    if (!n && !isField(el) && el.tagName !== 'SELECT') n = clean(el.innerText);
    if (!n) n = clean(el.getAttribute('placeholder') || el.getAttribute('aria-placeholder'));
    if (!n) n = clean(el.getAttribute('title'));
    if (!n && el.tagName === 'INPUT' && ['button', 'submit', 'reset'].includes(el.type)) n = clean(el.value);
    if (!n) n = clean([...el.querySelectorAll('img[alt], [aria-label]')].map((x) => x.getAttribute('alt') || x.getAttribute('aria-label')).join(' '));
    return n.slice(0, 160);
  };
  const valueOf = (el) => {
    const tag = el.tagName;
    let v;
    if (tag === 'INPUT') {
      if (el.type === 'checkbox' || el.type === 'radio') return el.checked ? 'checked' : 'unchecked';
      if (el.type === 'password') return el.value ? '(hidden)' : '';
      if (['button', 'submit', 'reset', 'image', 'file'].includes(el.type)) return undefined;
      v = el.value;
    } else if (tag === 'TEXTAREA') v = el.value;
    else if (tag === 'SELECT') v = [...el.selectedOptions].map((o) => clean(o.text)).join(', ');
    else if (el.isContentEditable) v = clean(el.innerText);
    else {
      const checked = el.getAttribute('aria-checked');
      if (checked != null) return checked === 'true' ? 'checked' : checked === 'mixed' ? 'mixed' : 'unchecked';
      if (el.getAttribute('aria-selected') === 'true') return 'selected';
      if (el.getAttribute('aria-pressed') === 'true') return 'pressed';
      if (el.getAttribute('aria-expanded') === 'true') return 'expanded';
      return undefined;
    }
    return String(v ?? '').slice(0, 500);
  };
  // Hold file chooser clicks (in the page or on a detached input, like the composer's attach) instead of opening the native dialog.
  const guard = () => {
    if (window.__simGuard) return;
    window.__simGuard = true;
    const hold = (input) => { window.__simChooser = input; };
    const click = HTMLInputElement.prototype.click;
    HTMLInputElement.prototype.click = function simClick() { if (this.type === 'file') { hold(this); return undefined; } return click.call(this); };
    const pick = HTMLInputElement.prototype.showPicker;
    if (pick) HTMLInputElement.prototype.showPicker = function simShowPicker() { if (this.type === 'file') { hold(this); return undefined; } return pick.call(this); };
    window.addEventListener('click', (e) => { const t = e.target; if (t instanceof HTMLInputElement && t.type === 'file') { e.preventDefault(); hold(t); } }, true);
  };
  return { clean, lines, SEL, sized, point, dialogs, inScope, disabled, isField, roleOf, nameOf, valueOf, guard };
}

function pageRead(readId, lib) {
  const L = lib();
  L.guard();
  for (const el of document.querySelectorAll('[data-sim-ref]')) el.removeAttribute('data-sim-ref');
  const { list, top } = L.dialogs();
  const controls = [];
  for (const el of document.querySelectorAll(L.SEL)) {
    if (el.closest('[aria-hidden="true"]') || !L.inScope(el, top) || !L.point(el)) continue;
    const ref = controls.length + 1;
    el.setAttribute('data-sim-ref', `${readId}:${ref}`);
    const c = { ref, role: L.roleOf(el), name: L.nameOf(el), enabled: !L.disabled(el) };
    const v = L.valueOf(el);
    if (v !== undefined) c.value = v;
    controls.push(c);
  }
  const ds = list.map((d) => ({ kind: 'dialog', name: L.clean(d.getAttribute('aria-label') || d.querySelector('h1, h2, h3')?.innerText || '').slice(0, 160), text: L.lines(d.innerText).slice(0, 2000) }));
  const chooser = window.__simChooser;
  if (chooser) ds.push({ kind: 'file-chooser', name: 'file chooser', text: [chooser.multiple ? 'multiple files' : 'one file', chooser.accept ? `accepts ${chooser.accept}` : ''].filter(Boolean).join(', ') });
  const head = document.querySelector('.room-header h1');
  return { readId, text: L.lines(document.body.innerText), controls, dialogs: ds, focusRoom: head && L.sized(head) ? L.clean(head.innerText) || null : null };
}

// Where to click a stamped element now; errors as act reports them.
function pageLocate(selector, lib) {
  const L = lib();
  L.guard();
  const el = document.querySelector(selector);
  if (!el || !el.isConnected) return { error: 'no-such-control' };
  if (L.disabled(el)) return { error: 'disabled' };
  const p = L.point(el);
  if (!p) return { error: 'no-such-control' };
  return { ...p, field: L.isField(el) };
}

function pageFocused(selector) {
  const el = document.querySelector(selector);
  if (!el) return false;
  if (!(document.activeElement === el || el.contains(document.activeElement))) el.focus();
  return document.activeElement === el || el.contains(document.activeElement);
}

function pageFieldValue(selector) {
  const el = document.querySelector(selector);
  if (!el) return null;
  return el.isContentEditable ? String(el.innerText).replace(/\n$/, '') : el.value;
}

// The message box to send with: the focused visible composer, else the first visible one in scope. Stamps it and its send button.
function pageComposer(token, lib) {
  const L = lib();
  const { top } = L.dialogs();
  const list = [...document.querySelectorAll('.composer-input')].filter((el) => L.inScope(el, top) && L.point(el));
  const box = list.find((el) => el === document.activeElement) || list[0];
  if (!box) return false;
  const send = box.closest('.composer')?.querySelector('button.send');
  if (!send) return false;
  for (const el of document.querySelectorAll('[data-sim-send]')) el.removeAttribute('data-sim-send');
  box.setAttribute('data-sim-send', `${token}:box`);
  send.setAttribute('data-sim-send', `${token}:send`);
  return true;
}

// The file input to fill: a held chooser first, else a file input in the current scope. Returns the element (for an objectId) or a string error.
function pageFileTarget(lib) {
  const L = lib();
  const held = window.__simChooser;
  if (held) return held;
  const { top } = L.dialogs();
  const input = [...document.querySelectorAll('input[type=file]')].find((el) => L.inScope(el, top) && !el.closest('[aria-hidden="true"]'));
  if (!input) return 'no-such-control';
  if (L.disabled(input)) return 'disabled';
  return input;
}

const call = (fn, ...args) => `(${fn})(${args.map((a) => (typeof a === 'function' ? `(${a})` : JSON.stringify(a))).join(', ')})`;

// Page results come back wrapped ({ v } or { e }) so a string result is never mistaken for the exception text cdp.mjs returns.
async function evaluate(win, fn, ...args) {
  const r = await win.read(`(() => { try { return { v: ${call(fn, ...args)} }; } catch (e) { return { e: String(e?.stack || e) }; } })()`);
  if (!r || typeof r !== 'object') throw new Error(`screen script failed: ${r}`);
  if (r.e) throw new Error(`screen script failed: ${r.e}`);
  return r.v;
}

// ── node side
/** Reads the window: screen text, visible controls (refs valid for this read only), open dialogs, the channel in view. */
export async function readScreen(win) {
  const readId = randomUUID().slice(0, 8);
  const s = await evaluate(win, pageRead, readId, pageLib);
  if (!s || s.readId !== readId) throw new Error('screen read failed');
  if (s.text.length > TEXT_MAX) s.text = `${s.text.slice(0, TEXT_HEAD)}\n…\n${s.text.slice(-(TEXT_MAX - TEXT_HEAD))}`;
  return s;
}

/** Short hash of what a person would notice (text, controls and their state, dialogs, channel), ignoring refs and the read id. */
export function screenKey(screen) {
  const s = screen || {};
  const body = JSON.stringify({
    text: s.text || '',
    controls: (s.controls || []).map((c) => [c.role, c.name, !!c.enabled, c.value ?? null]),
    dialogs: (s.dialogs || []).map((d) => [d.kind || '', d.name || '', d.text || '']),
    focusRoom: s.focusRoom ?? null,
  });
  return createHash('sha1').update(body).digest('hex').slice(0, 16);
}

const MODIFIERS = { alt: 1, option: 1, ctrl: 2, control: 2, meta: 4, cmd: 4, command: 4, shift: 8 };
const NAMED = {
  enter: ['Enter', 'Enter', 13, '\r'], return: ['Enter', 'Enter', 13, '\r'], escape: ['Escape', 'Escape', 27], esc: ['Escape', 'Escape', 27],
  tab: ['Tab', 'Tab', 9], backspace: ['Backspace', 'Backspace', 8], delete: ['Delete', 'Delete', 46], space: [' ', 'Space', 32, ' '],
  arrowup: ['ArrowUp', 'ArrowUp', 38], arrowdown: ['ArrowDown', 'ArrowDown', 40], arrowleft: ['ArrowLeft', 'ArrowLeft', 37], arrowright: ['ArrowRight', 'ArrowRight', 39],
  home: ['Home', 'Home', 36], end: ['End', 'End', 35], pageup: ['PageUp', 'PageUp', 33], pagedown: ['PageDown', 'PageDown', 34],
};
/** 'Enter', 'Escape', 'Meta+K', 'Shift+Tab', 'a' … -> CDP key event fields, or null when a part is unknown. */
export function parseKey(spec) {
  const parts = String(spec || '').split('+').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return null;
  const name = parts.pop();
  let modifiers = 0;
  for (const m of parts) { const bit = MODIFIERS[m.toLowerCase()]; if (!bit) return null; modifiers |= bit; }
  const typing = !(modifiers & (1 | 2 | 4)); // Alt, Ctrl and Meta combos are shortcuts and type nothing
  const named = NAMED[name.toLowerCase()];
  if (named) {
    const [key, code, keyCode, text] = named;
    return { key, code, keyCode, text: text && (typing || key === 'Enter') && !(modifiers & (2 | 4)) ? text : undefined, modifiers };
  }
  if (name.length !== 1) return null;
  const upper = name.toUpperCase();
  let code; let keyCode;
  if (/[A-Z]/.test(upper)) { code = `Key${upper}`; keyCode = upper.charCodeAt(0); } else if (/[0-9]/.test(name)) { code = `Digit${name}`; keyCode = name.charCodeAt(0); } else { code = ''; keyCode = 0; }
  const key = /[A-Z]/.test(upper) ? (modifiers & 8 ? upper : name.toLowerCase()) : name;
  return { key, code, keyCode, text: typing ? key : undefined, modifiers };
}

async function mouseClick(win, { x, y }) {
  await win.call('Page.bringToFront');
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await win.call('Input.dispatchMouseEvent', { type, x, y, ...(type === 'mouseMoved' ? {} : { button: 'left', clickCount: 1 }) });
  }
}

async function pressKey(win, k) {
  const base = { key: k.key, code: k.code, windowsVirtualKeyCode: k.keyCode, nativeVirtualKeyCode: k.keyCode, modifiers: k.modifiers };
  await win.call('Input.dispatchKeyEvent', { type: k.text ? 'keyDown' : 'rawKeyDown', ...base, ...(k.text ? { text: k.text, unmodifiedText: k.text } : {}) });
  await win.call('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}

async function clickSelector(win, selector) {
  const at = await evaluate(win, pageLocate, selector, pageLib);
  if (at.error) return { ok: false, error: at.error };
  await mouseClick(win, at);
  return { ok: true };
}

async function fillSelector(win, selector, text) {
  const at = await evaluate(win, pageLocate, selector, pageLib);
  if (at.error) return { ok: false, error: at.error };
  if (!at.field) return { ok: false, error: 'not-editable' };
  await mouseClick(win, at);
  if (!(await evaluate(win, pageFocused, selector))) return { ok: false, error: 'not-editable' };
  await win.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', modifiers: 4, commands: ['selectAll'] });
  await win.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', modifiers: 4 });
  if (text) await win.call('Input.insertText', { text });
  else await pressKey(win, parseKey('Backspace'));
  const value = await evaluate(win, pageFieldValue, selector);
  return value === text ? { ok: true } : { ok: false, error: 'fill-failed' };
}

const refSelector = (screen, ref) => `[data-sim-ref="${screen.readId}:${Number(ref)}"]`;
const knownRef = (screen, ref) => !!screen?.readId && Number.isInteger(Number(ref)) && (screen.controls || []).some((c) => c.ref === Number(ref));

// One CDP session for the steps that need a live object handle (file inputs that may be detached from the page).
async function withSession(port, fn) {
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const page = targets.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (e) => { const msg = JSON.parse(e.data); if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); } });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const i = ++id;
    pending.set(i, (msg) => (msg.error ? reject(new Error(`${method}: ${msg.error.message}`)) : resolve(msg.result)));
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  try { return await fn(send); } finally { ws.close(); }
}

async function attach(win, file) {
  const path = resolvePath(String(file || ''));
  if (!file || !existsSync(path)) return { ok: false, error: 'no-such-file' };
  return withSession(win.port, async (send) => {
    const r = await send('Runtime.evaluate', { expression: call(pageFileTarget, pageLib), returnByValue: false });
    if (r.exceptionDetails) throw new Error(`screen script failed: ${r.exceptionDetails.text}`);
    if (r.result.type === 'string') return { ok: false, error: r.result.value };
    if (!r.result.objectId) return { ok: false, error: 'no-such-control' };
    await send('DOM.setFileInputFiles', { files: [path], objectId: r.result.objectId });
    await send('Runtime.evaluate', { expression: 'window.__simChooser = null, true', returnByValue: true });
    return { ok: true };
  });
}

/**
 * Acts on the window. action:
 *   { type: 'click', ref }            press a listed control
 *   { type: 'fill', ref, text }       replace the text of a listed text field
 *   { type: 'pick', messageRefs: [] } select chat messages; no app feature yet, so it clicks each ref in order (first failure returned)
 *   { type: 'send', text }            type into the visible message box and press its send button
 *   { type: 'attach', file }          fill the held file chooser (or the file input in scope) with a local file
 *   { type: 'key', key }              press a key on the focused element ('Enter', 'Escape', 'Meta+K' …)
 * Errors: no-such-control (unknown/stale ref, or the control is gone or covered), disabled, not-editable, fill-failed, no-such-file,
 * unknown-key, unknown-action.
 */
export async function act(win, action, screen) {
  const a = action || {};
  switch (a.type) {
    case 'click':
      if (!knownRef(screen, a.ref)) return { ok: false, error: 'no-such-control' };
      return clickSelector(win, refSelector(screen, a.ref));
    case 'fill':
      if (!knownRef(screen, a.ref)) return { ok: false, error: 'no-such-control' };
      return fillSelector(win, refSelector(screen, a.ref), String(a.text ?? ''));
    case 'pick': {
      const refs = Array.isArray(a.messageRefs) ? a.messageRefs : [];
      if (!refs.length) return { ok: false, error: 'no-such-control' };
      for (const ref of refs) {
        const r = await act(win, { type: 'click', ref }, screen);
        if (!r.ok) return r;
      }
      return { ok: true };
    }
    case 'send': {
      const token = randomUUID().slice(0, 8);
      if (!(await evaluate(win, pageComposer, token, pageLib))) return { ok: false, error: 'no-such-control' };
      const filled = await fillSelector(win, `[data-sim-send="${token}:box"]`, String(a.text ?? ''));
      if (!filled.ok) return filled;
      // The send button turns on after the app sees the text.
      let r;
      for (let i = 0; i < 30; i++) {
        r = await clickSelector(win, `[data-sim-send="${token}:send"]`);
        if (r.ok || r.error !== 'disabled') return r;
        await delay(100);
      }
      return r;
    }
    case 'attach':
      return attach(win, a.file);
    case 'key': {
      const k = parseKey(a.key);
      if (!k) return { ok: false, error: 'unknown-key' };
      await win.call('Page.bringToFront');
      await pressKey(win, k);
      return { ok: true };
    }
    default:
      return { ok: false, error: 'unknown-action' };
  }
}

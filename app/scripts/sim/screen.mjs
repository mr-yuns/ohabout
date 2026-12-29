// Flow simulator: read a real app window as text plus the controls a person could use right now, and act on those controls.
// A persona AI sees only what readScreen returns (never app internals) and picks one action for act.
//
//   readScreen(win) -> { readId, text, controls: [{ ref, role, name, enabled, value?, secret?, offscreen? }], dialogs: [{ kind, name, modal, text }], focusRoom }
//   act(win, action, screen, { filesRoot }) -> { ok: true } | { ok: false, error }
//   screenKey(screen) -> string   short hash to tell whether the screen changed (clock and relative times ignored)
//
// `win` is a window object from electronHarness.mjs openClient (uses win.read, win.call and win.port).
// The reader is a DOM summary taken with Runtime.evaluate (not the accessibility tree):
// - A control is a button, link, input, textarea, select, contenteditable, or an element with an interactive role
//   (button, link, tab, menuitem*, option, checkbox, radio, switch, combobox, textbox, slider, treeitem). Click listeners are not chased.
// - It is listed when it is visible now: non-zero box, its center inside the viewport, and document.elementFromPoint at that center hits it
//   or something inside it (or its label). Controls under aria-hidden="true" are skipped.
// - Controls scrolled out of view inside a scrollable area are listed too, with offscreen: true: at most OFFSCREEN_MAX (40), nearest to the
//   visible area first; when more exist, text ends with "(more controls above/below — scroll to see them)". Acting on one scrolls it to
//   the middle of its area first (scrollIntoView) and hit-tests it again.
// - Hover-only message tools: for each visible chat message row (.msg[data-mid]) that passes the hit test, its .msg-actions buttons are
//   listed without a hit test, named "<action> · <author>: <first 30 chars>" (clock and relative times dropped, as in screenKey).
//   Clicking one first moves the mouse over the row.
// - The direction card is pinned at the top of the panel text: text in [data-sim-pin] is read first and kept outside the TEXT_MAX cut (clipText).
//   The re-review card and the consult drafts are pinned under the direction card (same [data-sim-pin] mark), so a long channel never cuts them.
// - The pick path (re-review of chosen messages) uses the existing select mode: the hover-only message tool (more) -> its menu item (select) ->
//   a click on each message row -> the pick bar, whose buttons (including the re-review action) are listed as ordinary controls.
// - Only a modal ([aria-modal="true"] or a <dialog> opened as modal) narrows the list: then only controls inside the topmost modal are
//   listed, plus popup menus/listboxes that are not inside any dialog (menus are portaled to the page body) and pass the hit test.
//   Non-modal dialogs and popovers (role dialog/alertdialog without aria-modal) only show in dialogs[].
// - name is the accessible name: aria-label, aria-labelledby, label, text, placeholder, title (whitespace collapsed, 160 chars max).
// - ref numbers are valid for this read only: each read stamps data-sim-ref="<readId>:<ref>" on the listed elements and removes older stamps,
//   so a ref from an older read (or a control that went away) fails with no-such-control.
// File choosers: the reader installs a page guard so a file input click never opens the native file dialog on screen. The click is held
// instead and shows as a dialog { kind: 'file-chooser' }. attach fills only such a held chooser (one a person's click opened);
// Escape cancels it (the input gets a cancel event, as when a person closes the native dialog).
import { createHash, randomUUID } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import { resolve as resolvePath, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const TEXT_MAX = 20000; // screen text cap: the start (sidebar, header) and the end (latest messages, composer) are kept
const TEXT_HEAD = 4000;
const SESSION_MS = 15000;
export const OFFSCREEN_MAX = 40; // offscreen controls listed per read, nearest to the visible area first

// ── page side (serialized into Runtime.evaluate; must not close over anything)
function pageLib(times = []) {
  const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
  // Clock and relative-time tokens (the same patterns screenKey ignores) are dropped from message tool names.
  const TIME_RES = times.map(([src, flags]) => new RegExp(src, flags));
  const timeless = (s) => clean(TIME_RES.reduce((t, re) => t.replace(re, ' '), String(s ?? '')));
  const lines = (s) => String(s ?? '').split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
  const ROLES = ['button', 'link', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'checkbox', 'radio', 'switch', 'combobox', 'textbox', 'searchbox', 'slider', 'spinbutton', 'treeitem'];
  const SEL = ['button', 'a[href]', 'input:not([type=hidden])', 'textarea', 'select', 'summary', '[contenteditable=""]', '[contenteditable=true]', '[contenteditable=plaintext-only]', ...ROLES.map((r) => `[role=${r}]`)].join(',');
  const DIALOG_SEL = '[role=dialog], [role=alertdialog], dialog[open], [aria-modal="true"]';
  const MODAL_SEL = '[aria-modal="true"], dialog:modal';
  const POPUP_SEL = '[role=menu], [role=listbox]';
  const ROW_SEL = '.msg[data-mid]';
  const TOOLS_SEL = '.msg-actions';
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
  const onTop = (d) => { const r = d.getBoundingClientRect(); const h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!h && d.contains(h); };
  const topOf = (list) => (list.filter(onTop).at(-1) || list.at(-1) || null);
  // Visible dialogs (topmost last) and the topmost modal, which alone narrows the control list.
  const dialogs = () => {
    const list = [...document.querySelectorAll(DIALOG_SEL)].filter((d) => sized(d) && getComputedStyle(d).visibility !== 'hidden');
    const top = topOf(list);
    const modal = topOf(list.filter((d) => d.matches(MODAL_SEL)));
    return { list: top ? [...list.filter((d) => d !== top), top] : list, modal };
  };
  const isModal = (d) => d.matches(MODAL_SEL);
  const inScope = (el, modal) => {
    if (!modal || modal.contains(el)) return true;
    const pop = el.closest(POPUP_SEL);
    return !!pop && !pop.closest(DIALOG_SEL);
  };
  const disabled = (el) => !!(el.disabled || el.closest('fieldset:disabled') || el.closest('[aria-disabled="true"]'));
  const isField = (el) => el.tagName === 'TEXTAREA' || el.isContentEditable
    || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'file', 'range', 'color'].includes(el.type));
  // Nearest ancestor that scrolls (has overflow to show).
  const scrollerOf = (el) => {
    for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const s = getComputedStyle(p);
      const y = /(auto|scroll|overlay)/.test(s.overflowY) && p.scrollHeight > p.clientHeight + 1;
      const x = /(auto|scroll|overlay)/.test(s.overflowX) && p.scrollWidth > p.clientWidth + 1;
      if (x || y) return p;
    }
    return null;
  };
  // Scrolled out of view inside a scrollable area that is itself on screen (not hidden, not faded out, not click-through):
  // { dist, dir } with how far (px) its center is past the visible edge and on which side (above/below), else null.
  const offscreen = (el) => {
    if (!sized(el)) return null;
    const st = getComputedStyle(el);
    if (st.visibility === 'hidden' || st.pointerEvents === 'none' || Number(st.opacity) === 0) return null;
    const sc = scrollerOf(el);
    if (!sc || !sized(sc)) return null;
    const a = sc.getBoundingClientRect();
    const view = { left: Math.max(a.left, 0), top: Math.max(a.top, 0), right: Math.min(a.right, innerWidth), bottom: Math.min(a.bottom, innerHeight) };
    if (view.right <= view.left || view.bottom <= view.top) return null;
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2; const y = r.top + r.height / 2;
    const dist = Math.max(view.top - y, y - view.bottom, view.left - x, x - view.right);
    if (!(x < view.left || x >= view.right || y < view.top || y >= view.bottom)) return null;
    return { dist, dir: y < view.top || (y < view.bottom && x < view.left) ? 'above' : 'below' };
  };
  const toolRow = (el) => (el.closest(TOOLS_SEL) ? el.closest(ROW_SEL) : null);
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
  // Message tool names: every tool label in a row repeats the same "which message" words (before or after the action, by language).
  // The words all labels share are cut off; what is left is the action.
  const rowInfo = (row) => {
    const labels = [...row.querySelectorAll(`${TOOLS_SEL} button`)].map((b) => nameOf(b));
    let pre = ''; let suf = '';
    if (labels.length > 1) {
      pre = labels.reduce((a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return a.slice(0, i); });
      suf = labels.reduce((a, b) => { let i = 0; while (i < a.length && a[a.length - 1 - i] === b[b.length - 1 - i]) i++; return a.slice(a.length - i); });
      pre = pre.slice(0, pre.lastIndexOf(' ') + 1); // whole words only
      suf = suf.slice(suf.indexOf(' ') < 0 ? suf.length : suf.indexOf(' '));
    }
    let author = '';
    if (!row.classList.contains('mine')) {
      const rows = [...document.querySelectorAll(ROW_SEL)];
      for (let i = rows.indexOf(row); i >= 0 && !author; i--) {
        const n = rows[i].querySelector('.msg-name');
        if (n) author = clean(n.innerText);
        else if (!rows[i].classList.contains('grouped') || rows[i].classList.contains('mine')) break;
      }
    }
    if (!author) author = clean(`${pre} ${suf}`).replace(/^[\s:·,.-]+|[\s:·,.-]+$/g, '');
    author = timeless(author);
    const body = timeless(row.querySelector('.msg-body')?.innerText || '');
    return { pre, suf, author, snippet: body.length > 30 ? `${body.slice(0, 30)}…` : body };
  };
  const toolName = (el, info) => {
    let n = nameOf(el);
    if (info.pre && n.startsWith(info.pre)) n = n.slice(info.pre.length);
    if (info.suf && n.endsWith(info.suf)) n = n.slice(0, n.length - info.suf.length);
    n = n.replace(/^[\s:·,.-]+|[\s:·,.-]+$/g, '') || nameOf(el);
    return `${n} · ${info.author}: ${info.snippet}`.slice(0, 160);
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
  // The pane (room view) an element sits in: the nearest ancestor that also holds a message box.
  const paneOf = (el) => { let p = el; while (p && !p.querySelector?.('.composer-input')) p = p.parentElement; return p; };
  const focusedIn = (el) => !!el && !!document.activeElement && el.contains(document.activeElement);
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
  return { clean, lines, SEL, sized, point, dialogs, isModal, inScope, disabled, isField, offscreen, scrollerOf, toolRow, rowInfo, toolName, roleOf, nameOf, valueOf, paneOf, focusedIn, guard };
}

function pageRead(readId, lib, times, offMax, pinnedTexts) {
  const L = lib(times);
  L.guard();
  for (const el of document.querySelectorAll('[data-sim-ref]')) el.removeAttribute('data-sim-ref');
  const { list, modal } = L.dialogs();
  const rows = new Map(); // message row -> { visible, info }
  const found = [];
  for (const el of document.querySelectorAll(L.SEL)) {
    if (el.closest('[aria-hidden="true"]') || !L.inScope(el, modal)) continue;
    let name; let off = null;
    const row = L.toolRow(el);
    if (row) {
      if (!rows.has(row)) rows.set(row, { visible: !!L.point(row) });
      const r = rows.get(row);
      if (!r.visible) continue;
      r.info ||= L.rowInfo(row);
      name = L.toolName(el, r.info);
    } else if (!L.point(el)) {
      off = L.offscreen(el);
      if (!off) continue;
    }
    found.push({ el, name, off });
  }
  // At most offMax offscreen controls, the nearest to the visible area first; the rest are only hinted at in the text.
  const offs = found.filter((f) => f.off).sort((a, b) => a.off.dist - b.off.dist);
  const dropped = offs.slice(offMax);
  const drop = new Set(dropped);
  const controls = [];
  for (const f of found) {
    if (drop.has(f)) continue;
    const { el, name, off } = f;
    const ref = controls.length + 1;
    el.setAttribute('data-sim-ref', `${readId}:${ref}`);
    const c = { ref, role: L.roleOf(el), name: name ?? L.nameOf(el), enabled: !L.disabled(el) };
    const v = L.valueOf(el);
    if (v !== undefined) c.value = v;
    if (el.tagName === 'INPUT' && el.type === 'password') c.secret = true; // what is typed here is a secret: the runner keeps it off disk
    if (off) c.offscreen = true;
    controls.push(c);
  }
  const ds = list.map((d) => ({ kind: 'dialog', name: L.clean(d.getAttribute('aria-label') || d.querySelector('h1, h2, h3')?.innerText || '').slice(0, 160), modal: L.isModal(d), text: L.lines(d.innerText).slice(0, 2000) }));
  const chooser = window.__simChooser;
  if (chooser) ds.push({ kind: 'file-chooser', name: 'file chooser', modal: true, text: [chooser.multiple ? 'multiple files' : 'one file', chooser.accept ? `accepts ${chooser.accept}` : ''].filter(Boolean).join(', ') });
  // The channel in view: the header of the pane that has the focus, else the first visible header.
  const heads = [...document.querySelectorAll('.room-header h1')].filter(L.sized);
  const head = heads.find((h) => L.focusedIn(L.paneOf(h))) || heads[0];
  const dirs = ['above', 'below'].filter((d) => dropped.some((f) => f.off.dir === d));
  const more = dirs.length ? `\n(more controls ${dirs.join(' and ')} — scroll to see them)` : '';
  return { readId, pinned: pinnedTexts([...document.querySelectorAll('[data-sim-pin]')], L.sized), text: L.lines(document.body.innerText) + more, controls, dialogs: ds, focusRoom: head ? L.clean(head.innerText) || null : null };
}

// Where to click a stamped element now; errors as act reports them. A hover-only message tool returns { hover } (the row center) until
// the mouse is over its row; an element scrolled out of view is scrolled to the middle of its area first.
function pageLocate(selector, lib) {
  const L = lib();
  L.guard();
  const el = document.querySelector(selector);
  if (!el || !el.isConnected) return { error: 'no-such-control' };
  if (L.disabled(el)) return { error: 'disabled' };
  let p = L.point(el);
  if (p) return { ...p, field: L.isField(el) };
  const row = L.toolRow(el);
  if (row) { const rp = L.point(row); return rp ? { hover: rp } : { error: 'no-such-control' }; }
  // Scroll only when it is out of its area's view; a control in view but covered by something else stays an error.
  if (L.offscreen(el)) {
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    p = L.point(el);
    if (p) return { ...p, field: L.isField(el) };
  }
  return { error: 'no-such-control' };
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

// The message box to send with: the only visible one, or the focused one when there are several. Stamps it and its send button.
function pageComposer(token, lib) {
  const L = lib();
  const { modal } = L.dialogs();
  const list = [...document.querySelectorAll('.composer-input')].filter((el) => L.inScope(el, modal) && L.point(el));
  if (!list.length) return 'no-such-control';
  const box = list.length === 1 ? list[0] : list.find((el) => el === document.activeElement);
  if (!box) return 'ambiguous';
  const send = box.closest('.composer')?.querySelector('button.send');
  if (!send) return 'no-such-control';
  for (const el of document.querySelectorAll('[data-sim-send]')) el.removeAttribute('data-sim-send');
  box.setAttribute('data-sim-send', `${token}:box`);
  send.setAttribute('data-sim-send', `${token}:send`);
  return 'ok';
}

// Where to turn the mouse wheel: the given element (a scroll area or a control inside one), else the main message list
// (.thread) of the focused pane, else the first visible one. delta is about one screenful of that area.
function pageScrollPoint(selector, lib) {
  const L = lib();
  const { modal } = L.dialogs();
  let el;
  if (selector) {
    el = document.querySelector(selector);
    if (!el || !el.isConnected) return { error: 'no-such-control' };
  } else {
    const list = [...document.querySelectorAll('.thread')].filter((t) => L.sized(t) && L.inScope(t, modal));
    el = list.find((t) => L.focusedIn(L.paneOf(t))) || list[0];
    if (!el) return { error: 'no-such-control' };
  }
  const area = (el.scrollHeight > el.clientHeight + 1 ? el : L.scrollerOf(el)) || el;
  const r = el.getBoundingClientRect();
  const left = Math.max(r.left, 0); const right = Math.min(r.right, innerWidth); const top = Math.max(r.top, 0); const bottom = Math.min(r.bottom, innerHeight);
  if (right <= left || bottom <= top) return { error: 'no-such-control' };
  const x = (left + right) / 2; const y = (top + bottom) / 2;
  const hit = document.elementFromPoint(x, y);
  if (!hit || !(el.contains(hit) || hit.contains(el))) return { error: 'no-such-control' };
  return { x, y, delta: Math.max(200, Math.round(area.clientHeight * 0.8)) };
}

// Escape on a held file chooser: close it the way the native dialog does (a cancel event on the input).
function pageCancelChooser() {
  const input = window.__simChooser;
  if (!input) return false;
  window.__simChooser = null;
  input.dispatchEvent(new Event('cancel', { bubbles: true }));
  return true;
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
/** Pinned text of the visible pins: skips pins with no box and pins inside aria-hidden. Self-contained (it is serialized into the page). */
export function pinnedTexts(els, sized) {
  return els.filter((e) => sized(e) && !e.closest('[aria-hidden="true"]')).map((e) => String(e.innerText || '').split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n')).filter(Boolean);
}

/**
 * Caps screen text at TEXT_MAX (start and end kept). The pinned block (the direction card; a string or a list of pin texts) goes first,
 * itself capped at TEXT_HEAD, and each pin's own text is taken out of the body once so it shows once. Total length stays within TEXT_MAX.
 */
export function clipText(text, pinned) {
  let t = String(text ?? '');
  const pins = (Array.isArray(pinned) ? pinned : [pinned]).map((x) => String(x ?? '')).filter(Boolean);
  for (const p of pins) if (t.includes(p)) t = t.replace(p, '');
  t = t.replace(/\n{2,}/g, '\n').replace(/^\n+/, '');
  const block = pins.join('\n').slice(0, TEXT_HEAD);
  const room = block ? TEXT_MAX - block.length - 1 : TEXT_MAX;
  if (t.length > room) { const head = Math.min(TEXT_HEAD, Math.floor(room / 4)); t = `${t.slice(0, head)}\n…\n${t.slice(-(room - head - 3))}`; }
  return block ? `${block}\n${t}` : t;
}

/** Reads the window: screen text, visible controls (refs valid for this read only), open dialogs, the channel in view. */
export async function readScreen(win) {
  const readId = randomUUID().slice(0, 8);
  const s = await evaluate(win, pageRead, readId, pageLib, TIME_SOURCES, OFFSCREEN_MAX, pinnedTexts);
  if (!s || s.readId !== readId) throw new Error('screen read failed');
  s.text = clipText(s.text, s.pinned);
  delete s.pinned;
  return s;
}

// Clock times and relative times change on their own; they must not make a still screen look new.
// Also passed into the page (as [source, flags]) to drop them from message tool names.
const TIMES = [
  /(오전|오후)\s*\d{1,2}:\d{2}/g,
  /\b\d{1,2}:\d{2}(:\d{2})?(\s*[AaPp]\.?\s?[Mm]\.?)?/g,
  /\d+\s*(초|분|시간|일|주)\s*전/g,
  /\b\d+\s*(s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?|d|days?|w|wks?|weeks?)\s+ago\b/gi,
  /방금(\s*전)?/g,
  /\bjust now\b/gi,
];
const TIME_SOURCES = TIMES.map((re) => [re.source, re.flags]);
export const steadyText = (s) => TIMES.reduce((t, re) => t.replace(re, '<time>'), String(s ?? ''));

/** Short hash of what a person would notice (text, controls and their state, dialogs, channel), ignoring refs, the read id and times. */
export function screenKey(screen) {
  const s = screen || {};
  const body = JSON.stringify({
    text: steadyText(s.text || ''),
    controls: (s.controls || []).map((c) => [c.role, steadyText(c.name), !!c.enabled, c.value ?? null, !!c.offscreen]),
    dialogs: (s.dialogs || []).map((d) => [d.kind || '', d.name || '', steadyText(d.text || '')]),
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

// Locates a control; for a hover-only message tool, moves the mouse over its row, waits a frame and locates it again.
async function locate(win, selector) {
  let at = await evaluate(win, pageLocate, selector, pageLib);
  for (let i = 0; i < 5 && at.hover; i++) {
    await win.call('Page.bringToFront');
    await win.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.hover.x, y: at.hover.y });
    await delay(50);
    at = await evaluate(win, pageLocate, selector, pageLib);
  }
  return at.hover ? { error: 'no-such-control' } : at;
}

async function clickSelector(win, selector) {
  const at = await locate(win, selector);
  if (at.error) return { ok: false, error: at.error };
  await mouseClick(win, at);
  return { ok: true };
}

async function fillSelector(win, selector, text) {
  const at = await locate(win, selector);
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

// One CDP session for the steps that need a live object handle (a held file input may be detached from the page).
// After the time limit the session is aborted: a socket that opens later is closed at once and no further command is sent.
export async function withSession(port, fn, ms = SESSION_MS) {
  let ws;
  let timer;
  let aborted = false;
  const stop = () => { if (aborted) throw new Error('CDP session aborted'); };
  const work = (async () => {
    const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    stop();
    const page = targets.find((t) => t.type === 'page');
    if (!page?.webSocketDebuggerUrl) throw new Error(`no page to talk to in the window (CDP port ${port})`);
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', () => reject(new Error(`CDP connection failed (port ${port})`)), { once: true }); });
    if (aborted) { ws.close(); stop(); }
    let id = 0;
    const pending = new Map();
    ws.addEventListener('message', (e) => { const msg = JSON.parse(e.data); if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); } });
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      if (aborted) { reject(new Error(`CDP session aborted before ${method}`)); return; }
      const i = ++id;
      pending.set(i, (msg) => (msg.error ? reject(new Error(`${method}: ${msg.error.message}`)) : resolve(msg.result)));
      ws.send(JSON.stringify({ id: i, method, params }));
    });
    return fn(send);
  })();
  work.catch(() => {}); // a late failure after the time limit is already reported as the timeout
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => { aborted = true; ws?.close(); reject(new Error(`CDP session timed out after ${ms / 1000} s (port ${port})`)); }, ms); });
  try { return await Promise.race([work, timeout]); } finally { clearTimeout(timer); ws?.close(); }
}

// The file must be a regular file inside filesRoot (after resolving links); otherwise no-such-file.
function fileInside(file, filesRoot) {
  if (!file || !filesRoot) return null;
  try {
    const root = realpathSync(resolvePath(String(filesRoot)));
    const path = realpathSync(resolvePath(root, String(file)));
    if (!path.startsWith(root + sep) || !statSync(path).isFile()) return null;
    return path;
  } catch { return null; }
}

async function attach(win, file, filesRoot) {
  const path = fileInside(file, filesRoot);
  if (!path) return { ok: false, error: 'no-such-file' };
  return withSession(win.port, async (send) => {
    const r = await send('Runtime.evaluate', { expression: 'window.__simChooser || null', returnByValue: false });
    if (r.exceptionDetails) throw new Error(`screen script failed: ${r.exceptionDetails.text}`);
    if (!r.result.objectId) return { ok: false, error: 'no-such-control' };
    await send('DOM.setFileInputFiles', { files: [path], objectId: r.result.objectId });
    await send('Runtime.evaluate', { expression: 'window.__simChooser = null, true', returnByValue: true });
    return { ok: true };
  });
}

async function scroll(win, a, screen) {
  if (a.direction !== 'up' && a.direction !== 'down') return { ok: false, error: 'bad-direction' };
  let selector = null;
  if (a.ref !== undefined && a.ref !== null) {
    if (!knownRef(screen, a.ref)) return { ok: false, error: 'no-such-control' };
    selector = refSelector(screen, a.ref);
  }
  const at = await evaluate(win, pageScrollPoint, selector, pageLib);
  if (at.error) return { ok: false, error: at.error };
  await win.call('Page.bringToFront');
  await win.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
  await win.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: at.x, y: at.y, deltaX: 0, deltaY: a.direction === 'up' ? -at.delta : at.delta });
  await delay(150); // let the scroll land before the next read
  return { ok: true };
}

/**
 * Acts on the window. action:
 *   { type: 'click', ref }            press a listed control (offscreen ones are scrolled into view, message tools hovered first)
 *   { type: 'fill', ref, text }       replace the text of a listed text field
 *   { type: 'pick', messageRefs: [] } select chat messages; no app feature yet, so it clicks each ref in order (first failure returned)
 *   { type: 'send', text }            type into the visible message box (the focused one if there are several) and press its send button
 *   { type: 'attach', file }          fill the file chooser a click opened with a file inside options.filesRoot
 *   { type: 'key', key }              press a key on the focused element ('Enter', 'Escape', 'Meta+K' …); Escape closes a held chooser
 *   { type: 'scroll', direction, ref? } turn the mouse wheel up or down over a control/scroll area, or over the message list
 * options: { filesRoot } the folder attach may read from (required for attach).
 * Errors: no-such-control (unknown/stale ref, or the control is gone or covered), disabled, not-editable, fill-failed, ambiguous
 * (several message boxes and none focused), no-such-file, bad-direction, unknown-key, unknown-action.
 */
export async function act(win, action, screen, { filesRoot } = {}) {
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
      const found = await evaluate(win, pageComposer, token, pageLib);
      if (found !== 'ok') return { ok: false, error: found };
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
      return attach(win, a.file, filesRoot);
    case 'scroll':
      return scroll(win, a, screen);
    case 'key': {
      const k = parseKey(a.key);
      if (!k) return { ok: false, error: 'unknown-key' };
      if (k.key === 'Escape' && !k.modifiers && await evaluate(win, pageCancelChooser)) return { ok: true };
      await win.call('Page.bringToFront');
      await pressKey(win, k);
      return { ok: true };
    }
    default:
      return { ok: false, error: 'unknown-action' };
  }
}

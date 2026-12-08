// "My way of working" model (per person, one sealed doc under the key style:mine, see sealed.mjs). Mac and phone share it. Pure module: no files, no network, no Node/Electron APIs.
// It stores only the SHAPE of how this person works (who produces what, who decides, what counts as done), never channel content.
//   doc   { v:1, items:[item], muted:[{fp, at, deleted?}], learn:{on, at}, clearedAt }
//   item  { id, v:1, when:{stageRole, position:'first'|'middle'|'last'|'any'}, produceKind, deciderRole, doneKind, seen, by:'learned'|'edited', createdAt, updatedAt, deleted? }
// Merge (two devices meet on the server, mergeStyle): per id the later updatedAt wins; muted entries per fp by the later at; learn by the later at;
//   clearedAt takes the max and anything at or before it is dropped (an offline device cannot bring back "clear all"); tombstones live 30 days; at most 30 live items.
// Safety: styleSafe is the only gate a learned item passes before it is stored (see spec section 8).
import { randomBytes, sha256Hex, toBase64url } from './e2ee.mjs';

export const STYLE_KEY = 'style:mine';
export const STYLE_VERSION = 1;
export const STYLE_ITEMS_MAX = 30;
export const STYLE_KIND_MAX = 24;
export const STYLE_TOMBSTONE_DAYS = 30;
export const STYLE_WINDOW_DAYS = 90; // learning looks at channels active in this window
export const STYLE_CHANNELS_NEEDED = 2; // a pattern needs to show up in this many channels

const ID_RE = /^[A-Za-z0-9_-]{6,40}$/;
const FP_RE = /^[0-9a-f]{16}$/;
const POSITIONS = ['first', 'middle', 'last', 'any'];
const BY = ['learned', 'edited'];
const SEEN_MAX = 9999;
const DAY = 24 * 3600e3;
const MIN_OVERLAP = 8;

export const newStyleId = () => toBase64url(randomBytes(9));

const nfkc = (s) => String(s ?? '').normalize('NFKC');
const isoOrNull = (v) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? new Date(Date.parse(v)).toISOString() : null);
// now may be a number (ms) or an ISO string
const nowMs = (now) => {
  const n = typeof now === 'string' ? Date.parse(now) : now;
  return Number.isFinite(n) ? n : Date.now();
};
const nowIso = (now) => new Date(nowMs(now)).toISOString();

/** Short generic label: NFKC, control characters removed, spaces collapsed, at most 4 words and STYLE_KIND_MAX characters. */
export function cleanKind(text) {
  const t = nfkc(text).replace(/\p{Cc}+/gu, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  return [...t.split(' ').slice(0, 4).join(' ')].slice(0, STYLE_KIND_MAX).join('').trim();
}

// ---- safety filter ----
const URL_RE = /(?:https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|net|org|io|co|kr|dev|app|ai)\b)/i;
const EMAIL_RE = /[^\s@]+@[^\s@]+/;
// Korean street address ("<name>ro/gil <number>") and a simple English one; \d{3,} below catches long numbers
const ADDRESS_RE = /[\uAC00-\uD7A3]+(?:\uB85C|\uAE38)\s?\d|\b\d+\s+\w+\s+(?:street|st|ave|avenue|road|rd)\b/i;
const squash = (s) => nfkc(s).toLowerCase().replace(/\s+/g, '');
const latinRuns = (s) => nfkc(s).toLowerCase().match(/[a-z0-9]+/g) || [];

const memberTerms = (members) => {
  const out = [];
  for (const m of Array.isArray(members) ? members : []) {
    const list = typeof m === 'string' ? [m] : [m?.name, m?.alias, m?.displayName, ...(Array.isArray(m?.aliases) ? m.aliases : [])];
    for (const x of list) {
      const t = nfkc(x).toLowerCase().replace(/\s+/g, ' ').trim();
      if ([...t].length >= 2) out.push(t);
    }
  }
  return out;
};

/**
 * Safety filter for one item (fails closed). Returns a cleaned item or null.
 * A field is dropped when it holds a member name/alias, a URL, email or address, 3+ digits, an 8+ character overlap (spaces removed) with the guide, links or sourceTexts,
 * or a Latin/digit token that also appears in those sources. A role must be one of `roles` (null skips that check) and, being a stored name, skips the source checks.
 * A failed when.stageRole becomes ''; a failed produceKind or deciderRole returns null.
 */
export function styleSafe(item, { members = [], guide = '', links = [], sourceTexts = [], roles = null } = {}) {
  try {
    if (!item || typeof item !== 'object') return null;
    const names = memberTerms(members);
    const sources = [guide, ...(Array.isArray(links) ? links : [links]), ...(Array.isArray(sourceTexts) ? sourceTexts : [sourceTexts])].map((x) => nfkc(x)).filter(Boolean);
    const squashed = sources.map(squash);
    const runs = new Set(sources.flatMap(latinRuns));
    const roleSet = Array.isArray(roles) ? new Set(roles.map((r) => cleanKind(typeof r === 'string' ? r : r?.name).toLowerCase()).filter(Boolean)) : null;
    const plain = (text) => {
      const t = nfkc(text).toLowerCase();
      if (names.some((n) => t.includes(n))) return false;
      if (URL_RE.test(t) || EMAIL_RE.test(t) || ADDRESS_RE.test(t) || /\d{3,}/.test(t)) return false;
      return true;
    };
    const fromSources = (text) => {
      const chars = [...squash(text)];
      for (let i = 0; i + MIN_OVERLAP <= chars.length; i++) {
        const w = chars.slice(i, i + MIN_OVERLAP).join('');
        if (squashed.some((s) => s.includes(w))) return true;
      }
      return latinRuns(text).some((r) => runs.has(r));
    };
    const kind = (text) => {
      const t = cleanKind(text);
      return t && plain(t) && !fromSources(t) ? t : '';
    };
    const role = (text) => {
      const t = cleanKind(text);
      if (!t || !plain(t)) return '';
      if (roleSet) return roleSet.has(t.toLowerCase()) ? t : '';
      return fromSources(t) ? '' : t;
    };
    const produceKind = kind(item.produceKind);
    const deciderRole = role(item.deciderRole);
    if (!produceKind || !deciderRole) return null;
    // done kind is optional: empty stays empty, but a text that fails the checks fails the item
    const doneRaw = cleanKind(item.doneKind);
    const doneKind = doneRaw ? kind(doneRaw) : '';
    if (doneRaw && !doneKind) return null;
    const when = { stageRole: role(item.when?.stageRole), position: POSITIONS.includes(item.when?.position) ? item.when.position : 'any' };
    return { ...shapeOf(item), when, produceKind, deciderRole, doneKind };
  } catch {
    return null;
  }
}

// keep only the known item keys (never extra fields) from a raw object
function shapeOf(x) {
  const out = {};
  if (typeof x.id === 'string') out.id = x.id;
  if (x.v !== undefined) out.v = STYLE_VERSION;
  if (Number.isSafeInteger(x.seen)) out.seen = x.seen;
  if (BY.includes(x.by)) out.by = x.by;
  if (typeof x.createdAt === 'string') out.createdAt = x.createdAt;
  if (typeof x.updatedAt === 'string') out.updatedAt = x.updatedAt;
  if (x.deleted === true) out.deleted = true;
  return out;
}

const norm = (s) => nfkc(s).replace(/\s+/g, ' ').trim().toLowerCase();
/** 16 hex characters from the normalized tuple [stageRole || 'pos:'+position, produceKind, deciderRole, doneKind]. No synonym folding. */
export function styleFingerprint({ when, produceKind, deciderRole, doneKind } = {}) {
  const stage = when?.stageRole ? when.stageRole : `pos:${when?.position || 'any'}`;
  return sha256Hex(JSON.stringify([stage, produceKind, deciderRole, doneKind].map(norm))).slice(0, 16);
}

// ---- shape ----
export const emptyStyle = () => ({ v: STYLE_VERSION, items: [], muted: [], learn: { on: true, at: '' }, clearedAt: '' });

function cleanItem(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !ID_RE.test(raw.id)) return null;
  const updatedAt = isoOrNull(raw.updatedAt);
  if (!updatedAt) return null;
  const createdAt = isoOrNull(raw.createdAt) || updatedAt;
  if (raw.deleted === true) return { id: raw.id, v: STYLE_VERSION, createdAt, updatedAt, deleted: true };
  const produceKind = cleanKind(raw.produceKind);
  const deciderRole = cleanKind(raw.deciderRole);
  if (!produceKind || !deciderRole) return null;
  const seen = Number.isSafeInteger(raw.seen) && raw.seen > 0 ? Math.min(raw.seen, SEEN_MAX) : 1;
  return {
    id: raw.id,
    v: STYLE_VERSION,
    when: { stageRole: cleanKind(raw.when?.stageRole), position: POSITIONS.includes(raw.when?.position) ? raw.when.position : 'any' },
    produceKind,
    deciderRole,
    doneKind: cleanKind(raw.doneKind),
    seen,
    by: BY.includes(raw.by) ? raw.by : 'learned',
    createdAt,
    updatedAt,
  };
}

const cleanMuted = (raw) => {
  if (!raw || typeof raw.fp !== 'string' || !FP_RE.test(raw.fp)) return null;
  const at = isoOrNull(raw.at);
  return at ? { fp: raw.fp, at, ...(raw.deleted === true ? { deleted: true } : {}) } : null;
};

const later = (a, b, at) => {
  if (a[at] !== b[at]) return a[at] > b[at] ? a : b;
  // same time: a tombstone wins, then the text decides (same result on every device)
  if (!!a.deleted !== !!b.deleted) return a.deleted ? a : b;
  return JSON.stringify(a) >= JSON.stringify(b) ? a : b;
};

/** Normalize a doc: drops unknown fields and broken entries; the same id twice keeps the later one. */
export function cleanStyle(doc) {
  const d = doc && typeof doc === 'object' && !Array.isArray(doc) ? doc : {};
  const items = new Map();
  for (const raw of Array.isArray(d.items) ? d.items : []) {
    const it = cleanItem(raw);
    if (it) items.set(it.id, items.has(it.id) ? later(items.get(it.id), it, 'updatedAt') : it);
  }
  const muted = new Map();
  for (const raw of Array.isArray(d.muted) ? d.muted : []) {
    const m = cleanMuted(raw);
    if (m) muted.set(m.fp, muted.has(m.fp) ? later(muted.get(m.fp), m, 'at') : m);
  }
  const learnAt = isoOrNull(d.learn?.at) || '';
  return {
    v: STYLE_VERSION,
    items: [...items.values()].sort((a, b) => (a.id < b.id ? -1 : 1)),
    muted: [...muted.values()].sort((a, b) => (a.fp < b.fp ? -1 : 1)),
    learn: { on: d.learn?.on !== false, at: learnAt },
    clearedAt: isoOrNull(d.clearedAt) || '',
  };
}

/** Live (not deleted) items, newest change first. */
export const liveItems = (doc) => (doc?.items || []).filter((x) => !x.deleted).sort((a, b) => (a.updatedAt === b.updatedAt ? (a.id < b.id ? -1 : 1) : a.updatedAt < b.updatedAt ? 1 : -1));

export const isMuted = (doc, fp) => (doc?.muted || []).some((m) => m.fp === fp && !m.deleted);
/** Fingerprints of the live items (Set). */
export const savedFps = (doc) => new Set(liveItems(doc).map(styleFingerprint));

// Two devices may learn the same pattern under different ids: keep the later one per fingerprint (seen = the larger), the other becomes a tombstone at its own updatedAt.
function dedupeByFp(items) {
  const win = new Map();
  const lost = new Set();
  for (const x of items.filter((y) => !y.deleted).sort((a, b) => (a.updatedAt === b.updatedAt ? (a.id < b.id ? -1 : 1) : a.updatedAt < b.updatedAt ? -1 : 1))) {
    const fp = styleFingerprint(x);
    const prev = win.get(fp);
    if (prev) lost.add(prev.id);
    win.set(fp, prev ? { ...x, seen: Math.max(x.seen, prev.seen) } : x);
  }
  const keep = new Map([...win.values()].map((x) => [x.id, x]));
  return items.map((x) => (x.deleted ? x : lost.has(x.id) ? { id: x.id, v: STYLE_VERSION, createdAt: x.createdAt, updatedAt: x.updatedAt, deleted: true } : keep.get(x.id)));
}

// Keep at most STYLE_ITEMS_MAX live items: the oldest updatedAt becomes a tombstone (stamped now).
function enforceCap(items, iso) {
  const live = items.filter((x) => !x.deleted).sort((a, b) => (a.updatedAt === b.updatedAt ? (a.id < b.id ? -1 : 1) : a.updatedAt < b.updatedAt ? -1 : 1));
  const evicted = live.slice(0, Math.max(0, live.length - STYLE_ITEMS_MAX));
  const gone = new Set(evicted.map((x) => x.id));
  return { items: items.map((x) => (gone.has(x.id) ? { id: x.id, v: STYLE_VERSION, createdAt: x.createdAt, updatedAt: iso, deleted: true } : x)), evicted };
}

/** Merge the server doc with this device's doc (see the header). server may be null. */
export function mergeStyle(server, local, { now = Date.now() } = {}) {
  const a = cleanStyle(server);
  const b = cleanStyle(local);
  const iso = nowIso(now);
  const clearedAt = a.clearedAt > b.clearedAt ? a.clearedAt : b.clearedAt;
  const cutoff = new Date(nowMs(now) - STYLE_TOMBSTONE_DAYS * DAY).toISOString();
  const items = new Map();
  for (const it of [...a.items, ...b.items]) items.set(it.id, items.has(it.id) ? later(items.get(it.id), it, 'updatedAt') : it);
  const muted = new Map();
  for (const m of [...a.muted, ...b.muted]) muted.set(m.fp, muted.has(m.fp) ? later(muted.get(m.fp), m, 'at') : m);
  const keepItem = (x) => x.updatedAt > clearedAt && !(x.deleted && x.updatedAt < cutoff);
  const keepMuted = (x) => x.at > clearedAt && !(x.deleted && x.at < cutoff);
  const capped = enforceCap(dedupeByFp([...items.values()].filter(keepItem)), iso);
  const learn = a.learn.at === b.learn.at ? (JSON.stringify(a.learn) >= JSON.stringify(b.learn) ? a.learn : b.learn) : a.learn.at > b.learn.at ? a.learn : b.learn;
  return cleanStyle({ v: STYLE_VERSION, items: capped.items, muted: [...muted.values()].filter(keepMuted), learn, clearedAt });
}

// ---- edits (return a new doc) ----
const rowFields = (r) => ({
  when: { stageRole: cleanKind(r?.when?.stageRole), position: POSITIONS.includes(r?.when?.position) ? r.when.position : 'any' },
  produceKind: cleanKind(r?.produceKind),
  deciderRole: cleanKind(r?.deciderRole),
  doneKind: cleanKind(r?.doneKind),
});

/**
 * Add rows (already passed through styleSafe). A row whose fingerprint equals a live item's only bumps seen.
 * Above STYLE_ITEMS_MAX live items the oldest updatedAt is evicted.
 * @returns {{doc:object, added:object[], evicted:object[]}}
 */
export function addItems(doc, rows, { by = 'learned', now = Date.now() } = {}) {
  const iso = nowIso(now);
  const d = cleanStyle(doc);
  let items = d.items.slice();
  const added = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const f = rowFields(row);
    if (!f.produceKind || !f.deciderRole) continue;
    const fp = styleFingerprint(f);
    const at = items.findIndex((x) => !x.deleted && styleFingerprint(x) === fp);
    if (at >= 0) {
      items[at] = { ...items[at], seen: Math.min(items[at].seen + 1, SEEN_MAX), updatedAt: iso };
      continue;
    }
    const it = { id: newStyleId(), v: STYLE_VERSION, ...f, seen: 1, by: BY.includes(by) ? by : 'learned', createdAt: iso, updatedAt: iso };
    items.push(it);
    added.push(it);
  }
  const capped = enforceCap(items, iso);
  items = capped.items;
  const gone = new Set(capped.evicted.map((x) => x.id));
  return { doc: cleanStyle({ ...d, items }), added: added.filter((x) => !gone.has(x.id)), evicted: capped.evicted };
}

/** Change fields of a live item (by becomes 'edited'). */
export function editItem(doc, id, fields, { now = Date.now() } = {}) {
  const d = cleanStyle(doc);
  const items = d.items.map((x) => {
    if (x.id !== id || x.deleted) return x;
    const f = rowFields({ ...x, ...(fields || {}), when: { ...x.when, ...(fields?.when || {}) } });
    return f.produceKind && f.deciderRole ? { ...x, ...f, by: 'edited', updatedAt: nowIso(now) } : x;
  });
  return cleanStyle({ ...d, items });
}

export function deleteItem(doc, id, { now = Date.now() } = {}) {
  const d = cleanStyle(doc);
  const iso = nowIso(now);
  return cleanStyle({ ...d, items: d.items.map((x) => (x.id === id ? { id: x.id, v: STYLE_VERSION, createdAt: x.createdAt, updatedAt: iso, deleted: true } : x)) });
}

/** Clear everything: clearedAt = now and every item and muted entry becomes a tombstone. */
export function clearAll(doc, { now = Date.now() } = {}) {
  const d = cleanStyle(doc);
  const iso = nowIso(now);
  return cleanStyle({
    ...d,
    clearedAt: iso,
    items: d.items.map((x) => ({ id: x.id, v: STYLE_VERSION, createdAt: x.createdAt, updatedAt: iso, deleted: true })),
    muted: d.muted.map((m) => ({ fp: m.fp, at: iso, deleted: true })),
  });
}

/** Remember fingerprints the person declined so they are not offered again. */
export function muteFps(doc, fps, { now = Date.now() } = {}) {
  const d = cleanStyle(doc);
  const iso = nowIso(now);
  const add = new Set((Array.isArray(fps) ? fps : []).filter((f) => FP_RE.test(String(f))));
  return cleanStyle({ ...d, muted: [...d.muted.filter((m) => !add.has(m.fp)), ...[...add].map((fp) => ({ fp, at: iso }))] });
}

export function unmuteAll(doc, { now = Date.now() } = {}) {
  const d = cleanStyle(doc);
  const iso = nowIso(now);
  return cleanStyle({ ...d, muted: d.muted.map((m) => (m.deleted ? m : { fp: m.fp, at: iso, deleted: true })) });
}

export function setLearn(doc, on, { now = Date.now() } = {}) {
  const d = cleanStyle(doc);
  return cleanStyle({ ...d, learn: { on: !!on, at: nowIso(now) } });
}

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
  const t = nfkc(text).replace(/\p{Cf}+/gu, '').replace(/\p{Cc}+/gu, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  return [...t.split(' ').slice(0, 4).join(' ')].slice(0, STYLE_KIND_MAX).join('').trim();
}

// ---- safety filter ----
const URL_RE = /(?:https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|net|org|io|co|kr|dev|app|ai)\b)/i;
const EMAIL_RE = /[^\s@]+@[^\s@]+/;
// Korean street address ("<name>ro/gil <number>") and a simple English one; \d{3,} below catches long numbers
const ADDRESS_RE = /[\uAC00-\uD7A3]+(?:\uB85C|\uAE38)\s?\d|\b\d+\s+\w+\s+(?:street|st|ave|avenue|road|rd)\b/i;
// Compare on letters and digits only (spaces, punctuation, emoji and invisible characters never hide a match).
const squash = (s) => nfkc(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const latinRuns = (s) => nfkc(s).toLowerCase().match(/[a-z0-9]+/g) || [];
// Hangul words of 3+ letters, with a trailing particle removed, so a code name still matches inside "<name>of", "<name>to" and similar.
// hangul-ok-start: particles and generic kind words are data for matching Korean text
const PARTICLES = ['에서', '에게', '으로', '부터', '까지', '은', '는', '이', '가', '을', '를', '의', '에', '로', '와', '과', '도', '만'];
// generic work nouns (kinds and the default role names) are the whole point of a style item, not names: allowed even when the channel text uses them. Plain data list.
const GENERIC = new Set(['\uAE30\uD68D\uC548', '\uC0B0\uCD9C\uBB3C', '\uBCF4\uACE0\uC11C', '\uBA85\uC138\uC11C', '\uACB0\uACFC\uBB3C', '\uC640\uC774\uC5B4\uD504\uB808\uC784', '\uB514\uC790\uC778', '\uD14C\uC2A4\uD2B8', '\uC694\uAD6C\uC0AC\uD56D', '\uD68C\uC758\uB85D', '\uC124\uACC4\uC11C', '\uAC80\uD1A0', '\uC2DC\uC548', '\uACB0\uACFC', '\uC815\uB9AC', '\uBCF4\uACE0', '\uD655\uC778', '\uBB38\uC11C', '\uCD08\uC548', '\uACC4\uD68D', '\uC77C\uC815', '\uAC1C\uBC1C', '\uBC30\uD3EC', '\uAE30\uD68D', '\uB9AC\uBDF0', '\uBD84\uC11D', '\uD68C\uC758', '\uACF5\uC720', '\uC2B9\uC778', '\uD53C\uB4DC\uBC31', '\uB9C8\uCF00\uD305', '\uC601\uC5C5', '\uC6B4\uC601', '\uAD50\uC721', '\uCC44\uC6A9', '\uC608\uC0B0', '\uACC4\uC57D', '\uACAC\uC801', '\uCF58\uD150\uCE20', '\uD654\uBA74', '\uB370\uC774\uD130', '\uD37C\uBE14\uB9AC\uC2F1', '\uD504\uB860\uD2B8', '\uBC31\uC5D4\uB4DC', '\uD504\uB860\uD2B8\uC5D4\uB4DC']);
// the app's own default role names (stageRoles.mjs): QA, planning, design, publishing, frontend, backend, other (+ common aliases). Channel-defined roles are free text and are NOT in this list.
// Frozen (read-only for every caller) and lower-case; a test keeps it equal to the stageRoles ROLE_BY_ALIAS key set (core cannot import electron/).
export const BUILTIN_ROLES = Object.freeze(['기획', '디자인', '퍼블리싱', '프론트', '백엔드', 'qa', '기타', '프론트엔드', 'fe', 'be', 'markup', 'planning', 'design', 'publishing', 'frontend', 'front-end', 'backend', 'back-end', 'other']);
// Korean number words for amounts and dates followed by a unit (thirty-million won, December): the numeral run needs a big numeral (ten/hundred/thousand/ten-thousand/hundred-million) or 2+ numeral syllables, so ordinary words like 'division' or 'staff' pass
const NUMWORD_RE = /[\uC77C\uC774\uC0BC\uC0AC\uC624\uC721\uCE60\uD314\uAD6C\uC2ED\uBC31\uCC9C\uB9CC\uC5B5]*[\uC2ED\uBC31\uCC9C\uB9CC\uC5B5][\uC77C\uC774\uC0BC\uC0AC\uC624\uC721\uCE60\uD314\uAD6C\uC2ED\uBC31\uCC9C\uB9CC\uC5B5]*(?:\uC6D0|\uC6D4|\uC77C|\uB144|\uC8FC|\uC2DC|\uBD84|\uCD08|\uD37C\uC13C\uD2B8)|[\uC77C\uC774\uC0BC\uC0AC\uC624\uC721\uCE60\uD314\uAD6C]{2,}(?:\uC6D0|\uC6D4|\uC77C|\uB144|\uC8FC|\uC2DC|\uBD84|\uCD08|\uD37C\uC13C\uD2B8)/;
// hangul-ok-end
const hangulStems = (s) => {
  const out = new Set();
  for (const tok of nfkc(s).toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (!/[\uAC00-\uD7A3]/.test(tok)) continue;
    const cands = [tok, ...PARTICLES.filter((p) => tok.endsWith(p)).map((p) => tok.slice(0, -p.length))];
    for (const c of cands) if ([...c].filter((ch) => /[\uAC00-\uD7A3]/.test(ch)).length >= 3 && !GENERIC.has(c)) out.add(c);
  }
  return out;
};

const memberTerms = (members) => {
  const out = [];
  for (const m of Array.isArray(members) ? members : []) {
    const list = typeof m === 'string' ? [m] : [m?.name, m?.alias, m?.displayName, ...(Array.isArray(m?.aliases) ? m.aliases : [])];
    for (const x of list) {
      const t = squash(x);
      if ([...t].length >= 2) out.push(t);
    }
  }
  return out;
};

/**
 * Safety filter for one item (fails closed). Returns a cleaned item or null.
 * A field is dropped when it holds a member name/alias, a URL, email or address, any digit or Korean number word for an amount or date,
 * an 8+ character overlap (letters and digits only) with the guide, links or sourceTexts, a Latin/digit token or a Hangul word of 3+ letters that also appears in those sources.
 * A role must be one of `roles` (null skips that check). Only the app's own default role names skip the source checks; channel-defined roles go through them.
 * A failed when.stageRole becomes ''; a failed produceKind or deciderRole returns null.
 */
export function styleSafe(item, { members = [], guide = '', links = [], sourceTexts = [], roles = null } = {}) {
  try {
    if (!item || typeof item !== 'object') return null;
    const names = memberTerms(members);
    const sources = [guide, ...(Array.isArray(links) ? links : [links]), ...(Array.isArray(sourceTexts) ? sourceTexts : [sourceTexts])].map((x) => nfkc(x)).filter(Boolean);
    const squashed = sources.map(squash);
    const runs = new Set(sources.flatMap(latinRuns));
    const stems = new Set(sources.flatMap((x) => [...hangulStems(x)]));
    const roleSet = Array.isArray(roles) ? new Set(roles.map((r) => cleanKind(typeof r === 'string' ? r : r?.name).toLowerCase()).filter(Boolean)) : null;
    const plain = (text) => {
      const t = nfkc(text).toLowerCase();
      const sq = squash(t);
      if (names.some((n) => sq.includes(n))) return false;
      if (URL_RE.test(t) || EMAIL_RE.test(t) || ADDRESS_RE.test(t)) return false;
      if (/\p{N}/u.test(t) || /[〇一二三四五六七八九十百千万億]/.test(t) || NUMWORD_RE.test(t)) return false;
      return true;
    };
    const fromSources = (text) => {
      const chars = [...squash(text)];
      for (let i = 0; i + MIN_OVERLAP <= chars.length; i++) {
        const w = chars.slice(i, i + MIN_OVERLAP).join('');
        if (squashed.some((s) => s.includes(w))) return true;
      }
      if (latinRuns(text).some((r) => runs.has(r))) return true;
      return [...hangulStems(text)].some((c) => stems.has(c));
    };
    const kind = (text) => {
      const t = cleanKind(text);
      return t && plain(t) && !fromSources(t) ? t : '';
    };
    const role = (text) => {
      const t = cleanKind(text);
      if (!t || !plain(t)) return '';
      if (roleSet && !roleSet.has(t.toLowerCase())) return '';
      return BUILTIN_ROLES.includes(t.toLowerCase()) || !fromSources(t) ? t : '';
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
// A tombstone remembers the fingerprint of what it removed, so the same pattern learned under another id on another device cannot bring it back.
const tomb = (x, updatedAt, withFp = true) => ({ id: x.id, v: STYLE_VERSION, createdAt: x.createdAt, updatedAt, deleted: true, ...(!withFp ? {} : x.deleted ? (x.fp ? { fp: x.fp } : {}) : { fp: styleFingerprint(x) }) });
export const emptyStyle = () => ({ v: STYLE_VERSION, items: [], muted: [], learn: { on: true, at: '' }, clearedAt: '' });

function cleanItem(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !ID_RE.test(raw.id)) return null;
  const updatedAt = isoOrNull(raw.updatedAt);
  if (!updatedAt) return null;
  const createdAt = isoOrNull(raw.createdAt) || updatedAt;
  if (raw.deleted === true) return { id: raw.id, v: STYLE_VERSION, createdAt, updatedAt, deleted: true, ...(typeof raw.fp === 'string' && FP_RE.test(raw.fp) ? { fp: raw.fp } : {}) };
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
  const dead = new Map(); // fp -> latest tombstone time
  for (const x of items) if (x.deleted && x.fp && (dead.get(x.fp) || '') < x.updatedAt) dead.set(x.fp, x.updatedAt);
  for (const x of items.filter((y) => !y.deleted && !((dead.get(styleFingerprint(y)) || '') >= y.updatedAt)).sort((a, b) => (a.updatedAt === b.updatedAt ? (a.id < b.id ? -1 : 1) : a.updatedAt < b.updatedAt ? -1 : 1))) {
    const fp = styleFingerprint(x);
    const prev = win.get(fp);
    if (prev) lost.add(prev.id);
    win.set(fp, prev ? { ...x, seen: Math.max(x.seen, prev.seen) } : x);
  }
  const keep = new Map([...win.values()].map((x) => [x.id, x]));
  return items.map((x) => (x.deleted ? x : keep.has(x.id) && !lost.has(x.id) ? keep.get(x.id) : tomb(x, x.updatedAt, false))); // dedupe losers carry no fp: the winner is live, so no deletion must stick
}

// Keep at most STYLE_ITEMS_MAX live items: the oldest updatedAt becomes a tombstone (stamped now).
function enforceCap(items, iso) {
  const live = items.filter((x) => !x.deleted).sort((a, b) => (a.updatedAt === b.updatedAt ? (a.id < b.id ? -1 : 1) : a.updatedAt < b.updatedAt ? -1 : 1));
  const evicted = live.slice(0, Math.max(0, live.length - STYLE_ITEMS_MAX));
  const gone = new Set(evicted.map((x) => x.id));
  return { items: items.map((x) => (gone.has(x.id) ? tomb(x, iso) : x)), evicted };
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
  return cleanStyle({ ...d, items: d.items.map((x) => (x.id === id ? tomb(x, iso) : x)) });
}

/** Put a deleted item back as it was (the undo of deleteItem). Its time moves past the tombstone, so other devices keep it too. */
export function restoreItem(doc, item, { now = Date.now() } = {}) {
  const d = cleanStyle(doc);
  if (!item || d.items.some((x) => x.id === item.id && !x.deleted)) return d;
  const fp = styleFingerprint(item);
  const last = Math.max(nowMs(now), ...d.items.filter((x) => x.deleted && (x.id === item.id || x.fp === fp)).map((x) => Date.parse(x.updatedAt) + 1));
  return cleanStyle({ ...d, items: [...d.items.filter((x) => x.id !== item.id), { ...item, updatedAt: new Date(last).toISOString() }] });
}

/** Clear everything: clearedAt = now and every item and muted entry becomes a tombstone. */
export function clearAll(doc, { now = Date.now() } = {}) {
  const d = cleanStyle(doc);
  const iso = nowIso(now);
  return cleanStyle({
    ...d,
    clearedAt: iso,
    items: d.items.map((x) => (tomb(x, iso))),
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

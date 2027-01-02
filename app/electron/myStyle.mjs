// "My style" on this Mac (piece 4, docs: design/flow-collab piece4): the store from core/myStyleStore.mjs plus where its device copy lives,
// repeat counting (myStyleCandidates.mjs), the one "save this for next time?" ask per agreement, and the edits of the settings screen.
//   device copy  <app data>/botmem/<sha256(server) 16>/<userId>/style-mine.json (0600, sealed with my key; tmp then rename), same folder as botMemory.mjs
//   counts       <private log folder>/style-candidates.bin (sealed with the device key, see myStyleCandidates.mjs)
// The ask keeps its safety context (guide, links, member names ...) in memory only; it never reaches the screen or a file.
// Electron is not used directly. Tests: test/myStyleMac.test.mjs
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { MyStyleStore, positionOk } from '../core/myStyleStore.mjs';
import { addItems, BUILTIN_ROLES, isMuted, liveItems, muteFps, savedFps, STYLE_ITEMS_MAX, styleSafe } from '../core/myStyle.mjs';
import { accountCopyDir, copyIo } from './accountCopy.mjs';
import { StyleCandidates } from './myStyleCandidates.mjs';

const CHOICES = ['save', 'editSave', 'never', 'later'];
const ASKED_MAX = 200;

export class MyStyle extends MyStyleStore {
  /**
   * @param {object} o
   * @param {Function} o.api @param {Function} o.me @param {(doc:object) => void} [o.onChange] @param {() => void} [o.onRestored] @param {() => number} [o.now]
   * @param {() => string} o.root `<app data>/botmem`; '' keeps the copy in memory only
   * @param {() => string} o.server current server address
   * @param {() => string} o.candidatesDir folder of style-candidates.bin ('' without a device key: counts stay in memory)
   * @param {Function} o.seal sealLocal @param {Function} o.open openLocal
   * @param {(roomId:number) => void} [o.onAsk] an ask appeared or was answered: main re-sends that room's flow state
   */
  constructor({ api, me, root, server, candidatesDir, seal, open, onChange, onRestored, onAsk = () => {}, now = Date.now }) {
    const dir = accountCopyDir({ me, root, server });
    const io = copyIo();
    const file = () => { const d = dir(); return d ? join(d, 'style-mine.json') : ''; };
    super({
      api, me, onChange, onRestored, now,
      storage: {
        read: () => { const f = file(); return f ? io.read(f) : null; },
        write: (data) => { const f = file(); if (f) io.write(f, data); },
      },
    });
    this.dir = dir;
    this.candidates = new StyleCandidates({ dir: candidatesDir, seal, open, now });
    this.onAsk = onAsk;
    this.asks = new Map(); // roomId -> {ask, ctx}
    this.seen = new Set(); // `${roomId}:${rev}` already looked at
  }

  learnOn() {
    return this.cached().learn?.on !== false;
  }

  /** My saved items for a draft; none while learning is off. */
  activeItems() {
    return this.learnOn() ? liveItems(this.cached()) : [];
  }

  /**
   * An agreement was reached in this channel: count every row, and if some shape now repeats in 2+ channels (and is neither saved nor muted)
   * make one ask for this (room, rev). ctx = the safety context styleRowsOf used (kept in memory for editSave).
   * @returns {{id:string, roomId:number, rev:number, rows:{fp:string,item:object}[], evict?:string}|null}
   */
  observe(roomId, rev, styleRows, ctx = {}) {
    this.cached(); // reads the device copy once
    if (!this.known) { this.load().catch(() => {}); return null; } // learning on/off is not known yet for this account: do not count or ask
    if (!this.learnOn()) return null;
    const key = `${roomId}:${rev}`;
    if (this.seen.has(key)) return null;
    this.seen.add(key);
    if (this.seen.size > ASKED_MAX) this.seen.delete(this.seen.values().next().value);
    const rows = (Array.isArray(styleRows) ? styleRows : []).filter((r) => r && typeof r.fp === 'string' && r.item);
    if (!rows.length) return null;
    const ready = new Set(this.candidates.note(roomId, rows.map((r) => r.fp)));
    const doc = this.cached();
    const saved = savedFps(doc);
    const seenFp = new Set();
    const fresh = rows.filter((r) => ready.has(r.fp) && !saved.has(r.fp) && !isMuted(doc, r.fp) && !seenFp.has(r.fp) && seenFp.add(r.fp));
    if (!fresh.length) return null;
    const live = liveItems(doc);
    const oldest = live.length + fresh.length > STYLE_ITEMS_MAX ? [...live].sort((a, b) => (a.updatedAt < b.updatedAt ? -1 : 1))[0] : null;
    const ask = { id: randomBytes(9).toString('base64url'), roomId, rev, rows: fresh.map((r) => ({ fp: r.fp, item: r.item })), ...(oldest ? { evict: oldest.produceKind } : {}) };
    this.asks.set(roomId, { ask, ctx: ctx && typeof ctx === 'object' ? ctx : {} });
    queueMicrotask(() => { try { this.onAsk(roomId); } catch { /* the next state build shows it */ } });
    return ask;
  }

  /** The open ask of this channel (without its safety context), or null. */
  askFor(roomId) {
    return this.asks.get(roomId)?.ask || null;
  }

  /**
   * The person answered the ask. save and editSave keep the picked rows (editSave re-checks edited fields with the ask's own context),
   * never mutes them, later stores nothing. Every choice clears the ask, except an editSave that failed styleSafe (the card stays to be fixed).
   * @returns {Promise<{ok:boolean, unsafe?:string[]}>}
   */
  async answer({ roomId, askId, choice, rows } = {}) {
    const held = this.asks.get(roomId);
    if (!held || held.ask.id !== askId || !CHOICES.includes(choice)) return { ok: false };
    const byFp = new Map(held.ask.rows.map((r) => [r.fp, r.item]));
    const picked = [...new Map((Array.isArray(rows) ? rows : []).filter((r) => r && byFp.has(r.fp)).map((r) => [r.fp, r])).values()];
    let change = null; // everything up to here is synchronous, so a second answer for the same ask cannot also pass the check above
    if (choice === 'save') {
      if (picked.length) change = (doc) => addItems(doc, picked.map((r) => byFp.get(r.fp)), { by: 'learned', now: this.now() }).doc;
    } else if (choice === 'editSave') {
      const roles = [...BUILTIN_ROLES, ...(held.ctx?.roles || []), ...liveItems(this.cached()).map((x) => x.deciderRole)];
      const out = [];
      const bad = [];
      for (const r of picked) {
        const base = byFp.get(r.fp);
        const f = r.fields && typeof r.fields === 'object' ? r.fields : {};
        const safe = positionOk(f) ? styleSafe({ ...base, ...f, when: { ...base.when, ...(f.when || {}) } }, { members: [], ...held.ctx, roles }) : null;
        if (safe) out.push(safe); else bad.push(r.fp);
      }
      if (bad.length) return { ok: false, unsafe: bad };
      if (out.length) change = (doc) => addItems(doc, out, { by: 'edited', now: this.now() }).doc;
    } else if (choice === 'never') {
      if (picked.length) change = (doc) => muteFps(doc, picked.map((r) => r.fp), { now: this.now() });
    }
    this.asks.delete(roomId);
    const gen = this.gen;
    try { this.onAsk(roomId); } catch { /* the next state build drops it */ }
    if (change) {
      const r = await this.update(change);
      if (r?.stale || gen !== this.gen) return { ok: false };
    }
    return { ok: true };
  }

  /** Settings-screen edits (core MyStyleStore.edit), plus what only this Mac keeps: counts and open asks go with "delete all" and with learning off. */
  async edit(req = {}) {
    const out = await super.edit(req);
    if (out?.ok === false) return out;
    if (req.op === 'removeAll') { this.candidates.clear(); this.asks.clear(); }
    if (req.op === 'learn' && req.on !== true) this.asks.clear();
    return out;
  }

  /** Account switch or sign-out: forget everything held in memory. The sealed copies on disk open only with that account's keys. */
  reset() {
    super.reset();
    this.candidates.reset();
    this.asks.clear();
    this.seen.clear();
  }
}

/** sealed.changed from the server: style:* goes to my style, everything else to the room memory. */
export function routeSealed(raw, { myStyle, botMemory }) {
  if (String(raw?.key || '').startsWith('style:')) myStyle.changed(raw);
  else botMemory.changed(raw);
}

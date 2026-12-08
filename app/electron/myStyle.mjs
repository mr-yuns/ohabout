// "My style" on this Mac (piece 4, docs: design/flow-collab piece4): the store from core/myStyleStore.mjs plus where its device copy lives,
// repeat counting (myStyleCandidates.mjs), the one "save this for next time?" ask per agreement, and the edits of the settings screen.
//   device copy  <app data>/botmem/<sha256(server) 16>/<userId>/style-mine.json (0600, sealed with my key; tmp then rename), same folder as botMemory.mjs
//   counts       <private log folder>/style-candidates.bin (sealed with the device key, see myStyleCandidates.mjs)
// The ask keeps its safety context (guide, links, member names ...) in memory only; it never reaches the screen or a file.
// Electron is not used directly. Tests: test/myStyleMac.test.mjs
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MyStyleStore } from '../core/myStyleStore.mjs';
import { addItems, clearAll, cleanKind, deleteItem, isMuted, liveItems, muteFps, savedFps, setLearn, STYLE_ITEMS_MAX, styleSafe, unmuteAll } from '../core/myStyle.mjs';
import { defaultStageRoles } from './stageRoles.mjs';
import { StyleCandidates } from './myStyleCandidates.mjs';

const DEFAULT_ROLE_NAMES = ['기획', '디자인', '퍼블리싱', 'be 작업', 'fe 작업', '검증'].flatMap((l) => defaultStageRoles(l)); // hangul-ok: the app's own default stage names
const CHOICES = ['save', 'editSave', 'never', 'later'];
const ASKED_MAX = 200;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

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
    const dir = () => {
      const who = me();
      const base = root?.();
      if (!who || !base) return '';
      return join(base, createHash('sha256').update(String(server?.() || '')).digest('hex').slice(0, 16), String(who.userId));
    };
    const file = () => { const d = dir(); return d ? join(d, 'style-mine.json') : ''; };
    super({
      api, me, onChange, onRestored, now,
      storage: {
        read: () => { const f = file(); return f ? JSON.parse(readFileSync(f, 'utf8')) : null; },
        write: (data) => {
          const f = file();
          if (!f) return;
          mkdirSync(dir(), { recursive: true, mode: 0o700 });
          const tmp = `${f}.tmp`;
          writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
          chmodSync(tmp, 0o600);
          renameSync(tmp, f);
        },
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
    if (choice === 'save') {
      if (picked.length) await this.update((doc) => addItems(doc, picked.map((r) => byFp.get(r.fp)), { by: 'learned', now: this.now() }).doc);
    } else if (choice === 'editSave') {
      const roles = [...DEFAULT_ROLE_NAMES, ...(held.ctx?.roles || []), ...liveItems(this.cached()).map((x) => x.deciderRole)];
      const out = [];
      const bad = [];
      for (const r of picked) {
        const base = byFp.get(r.fp);
        const f = r.fields && typeof r.fields === 'object' ? r.fields : {};
        const safe = styleSafe({ ...base, ...f, when: { ...base.when, ...(f.when || {}) } }, { members: [], ...held.ctx, roles });
        if (safe) out.push(safe); else bad.push(r.fp);
      }
      if (bad.length) return { ok: false, unsafe: bad };
      if (out.length) await this.update((doc) => addItems(doc, out, { by: 'edited', now: this.now() }).doc);
    } else if (choice === 'never') {
      if (picked.length) await this.update((doc) => muteFps(doc, picked.map((r) => r.fp), { now: this.now() }));
    }
    this.asks.delete(roomId);
    try { this.onAsk(roomId); } catch { /* the next state build drops it */ }
    return { ok: true };
  }

  /** What the settings screen shows. */
  #viewOf(doc, offline) {
    return { items: liveItems(doc), mutedCount: (doc.muted || []).filter((m) => !m.deleted).length, learn: doc.learn?.on !== false, ...(offline ? { offline: true } : {}) };
  }

  view(doc) {
    return this.#viewOf(doc || this.cached(), false);
  }

  /** Read (server first, copy when offline) for the settings screen. */
  async get() {
    const r = await this.load();
    return this.#viewOf(r.doc, !!r.offline);
  }

  /**
   * Settings-screen edits. edit re-checks the fields with styleSafe (no channel context; roles = default role names plus the roles in my items).
   * @returns {Promise<{items:object[], mutedCount:number, learn:boolean, offline?:boolean}|{ok:false, unsafe?:string[]}>}
   */
  async edit({ op, id, fields, on } = {}) {
    if (op === 'edit') {
      await this.load().catch(() => null);
      const cur = liveItems(this.cached()).find((x) => x.id === id);
      if (!cur) return { ok: false };
      const f = fields && typeof fields === 'object' ? fields : {};
      const roles = [...DEFAULT_ROLE_NAMES, ...liveItems(this.cached()).map((x) => x.deciderRole)];
      const safe = styleSafe({ ...cur, ...f, when: { ...cur.when, ...(f.when || {}) } }, { roles });
      if (!safe) return { ok: false, unsafe: [id] };
      const next = { when: safe.when, produceKind: safe.produceKind, deciderRole: safe.deciderRole, doneKind: safe.doneKind };
      const r = await this.update((doc) => {
        const it = liveItems(doc).find((x) => x.id === id);
        if (!it) return doc;
        return { ...doc, items: doc.items.map((x) => (x.id === id ? { ...x, ...next, by: 'edited', updatedAt: new Date(this.now()).toISOString() } : x)) };
      });
      return this.#viewOf(r.doc, !!r.offline);
    }
    let fn = null;
    if (op === 'remove') fn = (doc) => deleteItem(doc, cleanKindId(id), { now: this.now() });
    else if (op === 'removeAll') fn = (doc) => clearAll(doc, { now: this.now() });
    else if (op === 'unmuteAll') fn = (doc) => unmuteAll(doc, { now: this.now() });
    else if (op === 'learn') fn = (doc) => setLearn(doc, on === true, { now: this.now() });
    if (!fn) throw new Error('unknown op');
    const r = await this.update(fn);
    if (op === 'removeAll') { this.candidates.clear(); this.asks.clear(); }
    if (op === 'learn' && on !== true) this.asks.clear();
    return this.#viewOf(r.doc, !!r.offline);
  }

  /** Account switch or sign-out: forget everything held in memory. The sealed copies on disk open only with that account's keys. */
  reset() {
    super.reset();
    this.candidates.reset();
    this.asks.clear();
    this.seen.clear();
  }
}

const cleanKindId = (id) => String(id ?? '');

/** sealed.changed from the server: style:* goes to my style, everything else to the room memory. */
export function routeSealed(raw, { myStyle, botMemory }) {
  if (String(raw?.key || '').startsWith('style:')) myStyle.changed(raw);
  else botMemory.changed(raw);
}

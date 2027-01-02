// Reads and writes "my way of working" (core/myStyle.mjs) on this device. Mac (electron) and phone share it. One doc per person, single key style:mine.
// Same frame as BotMemoryStore (botMemoryStore.mjs), minus the per-room parts:
//   source of truth  the sealed value on the server (user_sealed, key style:mine), sealed to my own key so the server cannot read it (sealed.mjs).
//   local copy       storage {read(), write(data)} keeps the server value and my unsent edits, both sealed; offline reads the copy and edits stay there until the next load.
//                    The largest rev ever seen (maxRev) is kept too so a rollback is refused.
//   merge on 409     another device wrote first: saveSealed merges by id (mergeStyle) and sends again; clearedAt keeps "clear all" from coming back.
//   rollback         a server rev lower than this device saw (restored backup): merge this device's doc onto the server's current rev and tell onRestored.
// No Electron or Node APIs (core rule). Tests: app/test/myStyleStore.test.mjs
import { BUILTIN_ROLES, clearAll, cleanStyle, deleteItem, editItem, emptyStyle, liveItems, mergeStyle, restoreItem, setLearn, STYLE_KEY, styleSafe, unmuteAll } from './myStyle.mjs';
import { openAtRest, revAcceptable, saveSealed, sealAtRest } from './sealed.mjs';

/** Positions an item may have; anything else is refused like an unknown op or choice. */
export const STYLE_POSITIONS = ['first', 'middle', 'last', 'any'];
export const positionOk = (f) => f.when?.position === undefined || STYLE_POSITIONS.includes(f.when.position);
/** Ops of the settings screen (Settings › Bot › My style, on the Mac and the phone). */
export const STYLE_SETTING_OPS = ['edit', 'remove', 'restore', 'removeAll', 'unmuteAll', 'learn'];

// What a call returns when the account changed under it: an empty doc, nothing written or announced.
const STALE = () => ({ doc: emptyStyle(), rev: 0, offline: true, stale: true });

export class MyStyleStore {
  /**
   * @param {object} o
   * @param {(method:string, path:string, body?:any) => Promise<any>} o.api
   * @param {() => ({userId:number, publicKey:string, privateKey:Uint8Array}|null)} o.me my key (while unlocked)
   * @param {{ read: () => object|null, write: (data:object) => void }|null} o.storage device copy (memory only when null)
   * @param {(doc:object) => void} [o.onChange] the doc changed (this device or another)
   * @param {() => void} [o.onRestored] the server went back to an older rev and this device's doc was re-applied
   * @param {() => number} [o.now]
   */
  constructor({ api, me, storage = null, onChange = () => {}, onRestored = () => {}, now = Date.now }) {
    this.api = api;
    this.me = me;
    this.storage = storage;
    this.onChange = onChange;
    this.onRestored = onRestored;
    this.now = now;
    this.state = null; // { baseRev, maxRev, doc, dirty, serverDoc }
    this.tail = Promise.resolve(); // one save at a time
    this.gen = 0; // bumped by reset(): work that started under an older generation (another account) drops its result
    this.known = false; // the doc was read for this account (local copy or server), so learn.on is real and not the empty default
    this.gone = new Map(); // items removed on the settings screen, for the undo of that remove (memory only)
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
   * Settings-screen edits (op: STYLE_SETTING_OPS). edit re-checks the fields with styleSafe (no channel context; roles = default role names plus the roles in my items).
   * @returns {Promise<{items:object[], mutedCount:number, learn:boolean, offline?:boolean}|{ok:false, unsafe?:string[]}>}
   */
  async edit({ op, id, fields, on } = {}) {
    const gen = this.gen;
    const done = (r) => (r?.stale || gen !== this.gen ? { ok: false } : this.#viewOf(r.doc, !!r.offline));
    if (op === 'edit') {
      await this.load().catch(() => null);
      if (gen !== this.gen) return { ok: false };
      const cur = liveItems(this.cached()).find((x) => x.id === id);
      if (!cur) return { ok: false };
      const f = fields && typeof fields === 'object' ? fields : {};
      const roles = [...BUILTIN_ROLES, ...liveItems(this.cached()).map((x) => x.deciderRole)];
      const safe = positionOk(f) ? styleSafe({ ...cur, ...f, when: { ...cur.when, ...(f.when || {}) } }, { roles }) : null;
      if (!safe) return { ok: false, unsafe: [id] };
      const next = { when: safe.when, produceKind: safe.produceKind, deciderRole: safe.deciderRole, doneKind: safe.doneKind };
      return done(await this.update((doc) => editItem(doc, id, next, { now: this.now() })));
    }
    let fn = null;
    if (op === 'remove') {
      const was = liveItems(this.cached()).find((x) => x.id === id);
      if (was) this.gone.set(id, was);
      fn = (doc) => deleteItem(doc, String(id ?? ''), { now: this.now() });
    } else if (op === 'restore') {
      const was = this.gone.get(id);
      if (!was) return { ok: false };
      this.gone.delete(id);
      fn = (doc) => restoreItem(doc, was, { now: this.now() });
    }
    else if (op === 'removeAll') fn = (doc) => clearAll(doc, { now: this.now() });
    else if (op === 'unmuteAll') fn = (doc) => unmuteAll(doc, { now: this.now() });
    else if (op === 'learn') fn = (doc) => setLearn(doc, on === true, { now: this.now() });
    if (!fn) throw new Error('unknown op');
    const r = await this.update(fn);
    if (op === 'removeAll' && !(r?.stale || gen !== this.gen)) this.gone.clear();
    return done(r);
  }

  #readLocal() {
    if (this.state) return this.state;
    const me = this.me();
    let out = { baseRev: 0, maxRev: 0, doc: emptyStyle(), dirty: false, serverDoc: null };
    if (me && this.storage) {
      try {
        const raw = this.storage.read();
        if (!raw) throw new Error('none');
        const base = raw.base && raw.baseRev > 0 ? openAtRest(raw.base, me, { key: STYLE_KEY, rev: raw.baseRev }) : null;
        const mine = raw.mine && raw.mineRev > 0 ? openAtRest(raw.mine, me, { key: STYLE_KEY, rev: raw.mineRev }) : null;
        this.known = true;
        out = { baseRev: raw.baseRev || 0, maxRev: Math.max(raw.maxRev || 0, raw.baseRev || 0), doc: cleanStyle(mine || base || emptyStyle()), dirty: !!mine, serverDoc: base ? cleanStyle(base) : null };
      } catch { /* first run, or a file of another account */ }
    }
    if (me) this.state = out; // read before the key is unlocked: do not keep the empty value, or edits left on this device would be overwritten
    return out;
  }

  #writeLocal(st) {
    this.state = st;
    this.known = true;
    const me = this.me();
    if (!me || !this.storage) return;
    try {
      this.storage.write({
        baseRev: st.baseRev,
        maxRev: st.maxRev,
        ...(st.serverDoc && st.baseRev > 0 ? { base: sealAtRest(st.serverDoc, me, { key: STYLE_KEY, rev: st.baseRev }) } : {}),
        ...(st.dirty ? { mineRev: st.baseRev + 1, mine: sealAtRest(st.doc, me, { key: STYLE_KEY, rev: st.baseRev + 1 }) } : {}),
      });
    } catch { /* the server value still stands if the copy cannot be written */ }
  }

  #serial(fn) {
    const next = this.tail.catch(() => {}).then(fn);
    this.tail = next;
    return next;
  }

  /**
   * Read my style: take the server value and merge this device's unsent edits into it (and try to send them).
   * Offline returns the local copy (offline: true).
   * @returns {Promise<{ doc: object, rev: number, offline?: boolean, pending?: boolean }>}
   */
  load() {
    const gen = this.gen;
    return this.#serial(async () => {
      if (gen !== this.gen) return STALE();
      const st = this.#readLocal();
      const me = this.me();
      if (!me) return { doc: st.doc, rev: st.baseRev, offline: true };
      let r;
      try { r = await this.api('GET', `/api/me/sealed/${STYLE_KEY}`); } catch { return gen !== this.gen ? STALE() : { doc: st.doc, rev: st.baseRev, offline: true, pending: st.dirty }; }
      if (gen !== this.gen) return STALE();
      const rev = Number(r?.rev) || 0;
      if (!revAcceptable(rev, st.maxRev)) return this.#restore(st, r, gen);
      const server = rev && r.body ? cleanStyle(openAtRest(r.body, me, { key: STYLE_KEY, rev })) : emptyStyle();
      if (st.dirty) return this.#push({ ...st, serverDoc: server, baseRev: rev, maxRev: Math.max(st.maxRev, rev) }, mergeStyle(server, st.doc, { now: this.now() }), { gen });
      const next = { baseRev: rev, maxRev: Math.max(st.maxRev, rev), doc: server, dirty: false, serverDoc: server };
      const changed = JSON.stringify(st.doc) !== JSON.stringify(server);
      this.#writeLocal(next);
      if (changed) this.onChange(server);
      return { doc: server, rev };
    });
  }

  // The server holds an older rev than this device saw (r: { rev, body }): merge this device's doc onto the server's current rev and send it again.
  async #restore(st, r, gen) {
    const me = this.me();
    const rev = Number(r?.rev) || 0;
    let server = emptyStyle();
    try { if (rev && r.body) server = cleanStyle(openAtRest(r.body, me, { key: STYLE_KEY, rev })); } catch { /* an unreadable value is replaced by this device's doc */ }
    if (gen !== this.gen) return STALE();
    this.onRestored();
    const out = await this.#push({ ...st, serverDoc: server, baseRev: rev, maxRev: rev }, mergeStyle(server, st.doc, { now: this.now() }), { restoring: true, gen });
    return { ...out, restored: true };
  }

  // Send the doc (merge and retry on 409). If the server cannot be reached the doc stays in the local copy as pending.
  async #push(st, doc, { restoring = false, gen = this.gen } = {}) {
    const me = this.me();
    const local = { ...st, doc, dirty: true };
    this.#writeLocal(local);
    this.onChange(doc);
    if (!me) return { doc, rev: st.baseRev, pending: true, offline: true };
    try {
      const out = await saveSealed({ api: this.api, me, key: STYLE_KEY, value: doc, baseRev: st.baseRev, seenMax: st.maxRev, merge: (server, mine) => mergeStyle(server, mine, { now: this.now() }), alive: () => gen === this.gen });
      if (gen !== this.gen) return STALE(); // the account changed while sending: this device copy and screen are not this account's any more
      const saved = cleanStyle(out.value);
      this.#writeLocal({ baseRev: out.rev, maxRev: Math.max(st.maxRev, out.rev), doc: saved, dirty: false, serverDoc: saved });
      if (out.merged) this.onChange(saved);
      return { doc: saved, rev: out.rev, merged: out.merged };
    } catch (e) {
      if (gen !== this.gen) return STALE();
      // The server went back to an older rev while sending: take its current value and re-apply once.
      if (e?.code === 'rollback' && !restoring) {
        const r = await this.api('GET', `/api/me/sealed/${STYLE_KEY}`).catch(() => null);
        if (gen !== this.gen) return STALE();
        if (r) return this.#restore({ ...local, doc }, r, gen);
      }
      return { doc, rev: st.baseRev, pending: true, offline: true };
    }
  }

  /** Edit my style. fn(doc) -> new doc. Reads the server value first (when reachable) and edits on top of it. */
  update(fn) {
    const gen = this.gen;
    return this.load().catch(() => null).then(() => this.#serial(async () => {
      if (gen !== this.gen) return STALE();
      const st = { ...this.#readLocal() };
      const next = cleanStyle(fn(cleanStyle(st.doc)));
      return this.#push(st, next, { gen });
    }));
  }

  /** Another device changed it (sealed.changed): read again unless it is the rev this device just wrote. */
  changed(msg) {
    if (String(msg?.key || '') !== STYLE_KEY) return;
    const st = this.state;
    if (st && st.baseRev >= Number(msg.rev) && !st.dirty) return;
    this.load().catch(() => {});
  }

  /** The doc from the local copy (does not ask the server). */
  cached() {
    return this.#readLocal().doc;
  }

  /** Send edits that are still only on this device (before a password reset: afterwards the device copy can no longer be opened). */
  async flush() {
    if (this.#readLocal().dirty) await this.load();
  }

  /** Account switch or sign-out: drop the in-memory copy (the sealed device copy opens only with that account's key). */
  reset() {
    this.gen += 1;
    this.known = false;
    this.state = null;
    this.tail = Promise.resolve();
    this.gone.clear();
  }
}

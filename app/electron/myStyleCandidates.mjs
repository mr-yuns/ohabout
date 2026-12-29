// Repeat counting for "my style" (piece 4): which row shapes (fingerprints) I agreed to in at least two different channels.
// What is kept: per fingerprint, a set of channel marks = HMAC-SHA256(secret, roomId).slice(0, 16) with the last time seen. Room ids are never written,
// and the secret never leaves this file. The file is sealed with the device key (sealLocal) so the fingerprints are not readable on disk.
//   <dir>/style-candidates.bin  = sealLocal(1, 'style-candidates', JSON {secret, fps: {fp: {marks: {mark: lastAtIso}}}})
// Without a key (no keychain) or without a folder nothing is written: the counts stay in memory for this run only.
// Electron is not used directly (folder and seal functions are handed in). Tests: test/myStyleMac.test.mjs
import { createHmac, randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { writeAtomic0600 } from './accountCopy.mjs';
import { readKept } from './readKept.mjs';
import { STYLE_CHANNELS_NEEDED, STYLE_WINDOW_DAYS } from '../core/myStyle.mjs';

const FILE = 'style-candidates.bin';
const KIND = 'style-candidates';
const DAY = 24 * 3600e3;
const FP_RE = /^[0-9a-f]{16}$/;
const fresh = () => ({ secret: randomBytes(32).toString('base64'), fps: {} });

export class StyleCandidates {
  /** @param {{dir: () => string, seal: Function, open: Function, now?: () => number}} o */
  constructor({ dir, seal, open, now = Date.now }) {
    this.dir = dir;
    this.seal = seal;
    this.open = open;
    this.now = now;
    this.data = null; // {secret, fps}
    this.loaded = false; // the file was looked at with a key available
    this.unread = false; // the file is there but could not be read just now: count in memory, do not write over it, look again next time
  }

  #file() {
    const d = this.dir?.();
    return d ? join(d, FILE) : '';
  }

  #load() {
    if (this.loaded) return;
    const f = this.#file();
    if (!f) { this.data ||= fresh(); return; }
    let bytes = null;
    try { bytes = readKept(f); this.unread = false; } catch { this.unread = true; this.data ||= fresh(); return; }
    if (!bytes) { this.data ||= fresh(); this.loaded = true; return; } // no file yet
    let plain;
    try { plain = this.open(1, KIND, bytes); } catch { plain = undefined; } // unreadable: start over
    if (plain === null) { this.data ||= fresh(); return; } // no key yet: memory only, look again later
    try {
      const j = JSON.parse(Buffer.from(plain).toString('utf8'));
      if (typeof j?.secret === 'string' && j.fps && typeof j.fps === 'object') { this.data = { secret: j.secret, fps: j.fps }; this.loaded = true; return; }
    } catch { /* start over */ }
    this.data = fresh();
    this.loaded = true;
  }

  #save() {
    const f = this.#file();
    if (!f || !this.data || this.unread) return;
    let blob = null;
    try { blob = this.seal(1, KIND, Buffer.from(JSON.stringify(this.data))); } catch { blob = null; }
    if (!blob) return; // no key: nothing on disk
    try {
      writeAtomic0600(f, blob);
      this.loaded = true;
    } catch { /* the counts stay in memory */ }
  }

  /**
   * Record that this channel agreed to these fingerprints and return the ones seen in at least two different channels (within 90 days).
   * @returns {string[]}
   */
  note(roomId, fps) {
    this.#load();
    const at = new Date(this.now()).toISOString();
    const cutoff = new Date(this.now() - STYLE_WINDOW_DAYS * DAY).toISOString();
    const { secret, fps: all } = this.data;
    for (const [fp, e] of Object.entries(all)) {
      for (const [m, t] of Object.entries(e?.marks || {})) if (!(t > cutoff)) delete e.marks[m];
      if (!Object.keys(e?.marks || {}).length) delete all[fp];
    }
    const mark = createHmac('sha256', Buffer.from(secret, 'base64')).update(String(roomId)).digest('hex').slice(0, 16);
    const list = [...new Set((Array.isArray(fps) ? fps : []).filter((x) => FP_RE.test(String(x))))];
    for (const fp of list) {
      const e = all[fp] || (all[fp] = { marks: {} });
      e.marks[mark] = at;
    }
    this.#save();
    return list.filter((fp) => Object.keys(all[fp].marks).length >= STYLE_CHANNELS_NEEDED);
  }

  /** Forget every count and delete the file. */
  clear() {
    this.data = fresh();
    const f = this.#file();
    if (f) for (const p of [f, `${f}.tmp`]) try { rmSync(p, { force: true }); } catch { /* nothing to remove */ }
  }

  /** Account switch: drop the memory copy (the sealed file opens only with that account's key). */
  reset() {
    this.data = null;
    this.loaded = false;
    this.unread = false;
  }
}

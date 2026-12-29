// 여러 Mac 이 같은 설정을 고치는 흉내: 앱의 설정 맞추기(src/lib/sharedPrefs.js)와 창 정하기(leadWindow.js)를 그대로 흉내 서버에 붙여요(settingsTwoMacs·settingsManyMacs 가 함께 씀).
// 실제 앱의 차례를 지켜요(Electron 에서 잼): prefs:set 은 답보다 먼저 prefs:changed 를 고친 창까지 모든 창에 보내고(electron/main.mjs), 화면은 다시 그려야 새것이고, 다른 창이 적은 localStorage 는 조금 뒤 storage 사건과 함께 보여요.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as settings from '../../core/settings.mjs';
import * as sync from '../../core/settingsSync.mjs';
import { leadWindow } from '../../src/lib/leadWindow.js';
import { createSharedPrefs, isEditNote } from '../../src/lib/sharedPrefs.js';
import { fakeLocks } from './fakeLocks.mjs';

const src = readFileSync(new URL('../../src/App.jsx', import.meta.url), 'utf8');
const cut = (from, to) => { const a = src.indexOf(from); const b = src.indexOf(to, a); assert.ok(a > 0 && b > a, from); return src.slice(a, b); };
const savePrefsCode = `${cut('  const savePrefs = useCallback(', '  // ---- 처음 설정(docs')}\n  return savePrefs;`;
const err = (status, code) => Object.assign(new Error(code), { status, code });
export const settle = (ms = 25) => new Promise((r) => { if (ms !== Infinity) setTimeout(r, ms); }); // Infinity: 답이 영영 오지 않음

/**
 * 흉내 서버 하나와 그 서버에 붙은 Mac 들. mac(이름)으로 더 붙일 수 있어요. popout: Mac 마다 별도 창(d.pop)도 하나 엶 · ipc: 메인까지 한 번 가는 데 걸리는 ms · wire: 창끼리 말할 수 있는지(거짓이면 맡은 창이 답하지 않음)
 * s.now: 서버 시계(기기와 다르게 할 때 바꿈) · s.agoOnly: 고른 때를 서버 시계로 받지도 올린 답에 시각을 싣지도 않던 앞 서버 · s.old: 목록을 합치지도 않던 더 옛 서버
 */
export function world({ popout = false, ipc = 1, wire = true } = {}) {
  const s = { db: {}, puts: [], macs: [], refuse: null, last: 0, now: () => Date.now(), agoOnly: false, old: false };
  const mac = (name) => {
    const disk = new Map(); // localStorage
    // slowGet·slowPut: 읽은 답이 늦게 옴·올린 것이 늦게 닿음(ms) · loseReply: 저장은 됐는데 답을 잃음(한 번. 함수면 잃을 때 부름: 그때 인터넷이 끊김) · slowReply: 저장한 답이 늦게 옴(ms) · slowPrefs: 메인에서 사본을 읽은 답이 늦게 옴(ms) · reads·gets: 사본·서버를 읽은 수 · old97: 1.0.97 앱(값과 바탕만 보냄)
    // cut: 서버에 닿지 못함(닿았는지 모르는 실패) · deaf: 실시간 알림을 못 받음 · late: 요청이 서버에 늦게 닿음(읽기, ms) · render: 화면을 다시 그릴 때까지(ms) · full: localStorage 가 가득 참 · broken: 메인이 저장하지 못함 · as: 이 기기에서 돌릴 일을 감쌈(기기마다 시계·인터넷이 다를 때)
    const d = { name, down: false, noPut: false, cut: false, deaf: false, late: 0, slowGet: 0, slowPut: 0, loseReply: false, slowReply: 0, slowPrefs: 0, reads: 0, gets: 0, old97: false, render: 2, prefs: {}, told: [], wins: [], disk, full: false, broken: false, as: (f) => f() };
    // 앱을 끄면(다시 켜면) 앞 실행이 기다리던 답은 영영 오지 않고, 사본·표시도 더 고치지 않아요
    let run = 0;
    const call = async (method, path, full) => {
      const b = d.old97 && full ? { value: full.value, baseUpdatedAt: full.baseUpdatedAt } : full;
      if (d.down) throw err(503, 'busy');
      if (d.cut) throw err(0, 'offline');
      if (method !== 'PUT') { d.gets += 1; if (d.late) await settle(d.late); const r = { settings: structuredClone(s.db), now: new Date(s.now()).toISOString() }; for (const x of Object.values(r.settings)) delete x.sure; if (d.slowGet) await settle(d.slowGet); return r; }
      if (d.slowPut) await settle(d.slowPut);
      if (d.noPut) throw err(503, 'busy');
      const key = path.split('/').at(-1);
      const c = settings.cleanSetting(key, b.value); const at = s.now(); const clock = s.agoOnly || s.old ? {} : { now: new Date(at).toISOString() };
      s.puts.push(`${name}:${key}`);
      if (!c.ok || s.refuse?.(key, c.value)) throw err(400, 'bad_setting');
      const now = s.db[key]; // 실제 서버와 같은 규칙(readPick·pickedLater 는 서버가 쓰는 것 그대로): 늦게 올라온 것이 지금 값보다 먼저 고른 것이면 쓰지 않고 지금 값을 돌려줌
      const pick = settings.readPick(s.agoOnly ? { chosenAgo: b.chosenAgo } : b, s.now());
      if (now && b.baseUpdatedAt !== now.updatedAt && settings.pickedLater({ at: now.chosenAt || now.updatedAt, sure: now.sure }, pick, s.now())) return { key, value: structuredClone(now.value), updatedAt: now.updatedAt, stale: true, ...(s.agoOnly ? {} : { kept: true }), ...clock };
      if (now && !s.old && Array.isArray(b.was)) { // 목록: 이 기기가 더하고 뺀 것만 지금 값에 얹음
        const merged = settings.mergeLists(key, b.was, now.value, c.value);
        if (merged === null) throw err(400, 'bad_setting');
        if (sync.sameSetting(merged, now.value)) return { key, value: merged, updatedAt: now.updatedAt, ...clock };
        c.value = merged;
      }
      s.last = Math.max(at, s.last + 1);
      s.db[key] = { value: c.value, updatedAt: new Date(s.last).toISOString(), ...(pick.ago > 0 || pick.trip !== null ? { chosenAt: new Date((settings.isAhead(s.last, at) ? at : s.last) - pick.ago - (pick.trip || 0)).toISOString() } : {}), ...(pick.trip !== null ? { sure: true } : {}) };
      const { sure, ...told } = s.db[key];
      for (const o of s.macs) if (!o.down && !o.deaf) queueMicrotask(() => o.as(() => o.app.hear({ type: 'settings.changed', key, ...told })));
      const reply = { key, value: structuredClone(c.value), updatedAt: s.db[key].updatedAt, ...clock };
      if (d.loseReply) { const lost = d.loseReply; d.loseReply = false; await settle(5); if (typeof lost === 'function') lost(); throw err(0, 'offline'); }
      if (d.slowReply) await settle(d.slowReply);
      return reply;
    };
    /** 창 하나 */
    const open = (mine, locks, main) => {
      const w = { saw: [] }; const on = () => mine === run && d.wins.includes(w);
      const gone = new Promise(() => {});
      // 멈춘 창(stop)은 온 것을 줄 세웠다가 깨어나면(wake) 온 차례대로, 브라우저처럼 하나씩 따로 받아요
      let waits = null; const gate = (f) => { if (waits) waits.push(f); else f(); };
      const awake = () => new Promise((r) => { gate(r); });
      const later = async (work) => { try { const r = await work; await awake(); return on() ? r : gone; } catch (e) { await awake(); if (on()) throw e; return gone; } };
      const prefsRef = { current: structuredClone(d.prefs) }; let screen = prefsRef.current;
      const setPrefs = (x) => { screen = typeof x === 'function' ? x(screen) : x; setTimeout(() => { prefsRef.current = screen; }, d.render); };
      const view = new Map(disk); // 이 창이 보는 localStorage
      const wrote = (k) => { for (const o of d.wins) if (o !== w) setTimeout(() => o.see(k), 1); };
      const storage = { get length() { return view.size; }, key: (i) => [...view.keys()][i] ?? null, getItem: (k) => view.get(k) ?? null, setItem: (k, v) => { if (d.full) throw new Error('QuotaExceededError'); if (!on()) return; view.set(k, v); disk.set(k, v); wrote(k); }, removeItem: (k) => { if (!on()) return; view.delete(k); disk.delete(k); wrote(k); } };
      const room = {
        getPrefs: () => later((async () => { d.reads += 1; await settle(ipc); const r = structuredClone(d.prefs); await settle(ipc + d.slowPrefs); return r; })()),
        setPrefs: (patch) => { if (!on()) return gone; if (d.broken) return Promise.reject(new Error('broken')); const p = structuredClone(patch); return later((async () => {
          await settle(ipc); if (mine !== run) return gone; Object.assign(d.prefs, p); const next = structuredClone(d.prefs);
          for (const o of d.wins) setTimeout(() => mine === run && o.changed(structuredClone(next)), ipc);
          await settle(ipc); return structuredClone(next);
        })()); },
      };
      const talk = wire ? { postMessage: (m) => { for (const o of d.wins) if (o !== w) setTimeout(() => o.told(structuredClone(m)), 1); }, addEventListener: (_, f) => { w.told = (data) => gate(() => { if (on()) f({ data }); }); } } : null; // BroadcastChannel
      const user = { current: 1 };
      const shared = createSharedPrefs({ api: (...a) => later(call(...a)), room, server: () => 'http://t', user: () => user.current, prefs: () => prefsRef.current, show: setPrefs, lead: () => lead(), tell: (e) => { d.told.push(e.key || e.message); w.saw.push(e.key || e.message); }, storage, wire: talk });
      const lead = leadWindow({ main, locks: locks.of(w), onLead: () => on() && void shared.load() });
      const env = { useCallback: (fn) => fn, shared, setPrefs, notify: (text) => { d.told.push(text); w.saw.push(text); }, tNow: (key) => key, window: { room } };
      return Object.assign(w, shared, { gate, stop: () => { waits ||= []; }, wake: () => { const all = waits || []; waits = []; for (const f of all) setTimeout(f, 0); setTimeout(() => { const more = waits; waits = null; more.forEach((f) => f()); }, 0); }, savePrefs: new Function(...Object.keys(env), savePrefsCode)(...Object.values(env)), hear: (m) => gate(() => shared.hear(structuredClone(m))), changed: (x) => gate(() => setPrefs(x)), screen: () => prefsRef.current, lead,
        user: (id) => { user.current = id; }, see: (k, v = disk.get(k)) => gate(() => { if (!on()) return; if (v !== undefined) view.set(k, v); else view.delete(k); if (isEditNote(k)) shared.work(); }), close: () => { d.wins = d.wins.filter((o) => o !== w); locks.release(w); } });
    };
    // boot: 앞 실행을 끈 뒤 켜질 때까지(ms)
    d.start = async (boot = 0) => {
      const mine = run += 1; d.wins = [];
      if (boot) { await settle(boot); if (mine !== run) return; }
      const locks = d.locks = fakeLocks();
      d.wins.push(open(mine, locks, true));
      if (popout) d.wins.push(d.pop = open(mine, locks, false));
      d.main = d.wins[0];
      await d.main.load(); await settle();
    };
    d.more = () => { const w = open(run, d.locks, false); d.wins.push(w); return w; }; // 별도 창 하나 더
    d.reopen = async () => { const w = open(run, d.locks, true); d.wins.unshift(w); d.main = w; await w.load(); };
    // 앱: 알림은 모든 창에 와요. 고치기(d.set)는 w 창에서(없으면 주 창)
    d.app = { hear: (m) => d.wins.forEach((w) => w.hear(m)), load: () => Promise.all(d.wins.map((w) => w.load())) };
    d.user = (id) => d.wins.forEach((w) => w.user(id));
    d.set = async (key, value, w = d.wins[0]) => { await w?.savePrefs({ [key]: value }); await settle(); };
    d.back = async () => { d.down = false; d.cut = false; await d.app.load(); await settle(); };
    d.dirty = () => [...new Set([...disk.keys()].filter((k) => k.startsWith('sharedDirty:') || isEditNote(k)).map((k) => k.replace(/^sharedEdit:(.*):[^:]*$/, '$1').split(':').at(-1)))];
    s.macs.push(d);
    return d;
  };
  return { s, mac, A: mac('A'), B: mac('B') };
}

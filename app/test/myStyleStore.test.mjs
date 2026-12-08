// MyStyleStore (app/core/myStyleStore.mjs): same frame as BotMemoryStore for the single key style:mine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as e2ee from '../core/e2ee.mjs';
import { addItems, clearAll, emptyStyle, liveItems, STYLE_KEY } from '../core/myStyle.mjs';
import { MyStyleStore } from '../core/myStyleStore.mjs';
import { openAtRest, sealAtRest } from '../core/sealed.mjs';

const pair = e2ee.generateKeyPair();
const me = { userId: 4, publicKey: pair.publicKey, privateKey: pair.privateKey };
const row = (kind) => ({ when: { stageRole: '기획', position: 'any' }, produceKind: kind, deciderRole: '디자인', doneKind: '한 안 선택' });

function fakeServer() {
  const rows = new Map();
  let online = true;
  const api = async (method, path, body) => {
    if (!online) throw Object.assign(new Error('offline'), { code: 'offline' });
    const key = path.split('/').pop();
    const row = rows.get(key) || { rev: 0, body: null };
    if (method === 'GET') return { key, ...row };
    if (body.baseRev !== row.rev) throw Object.assign(new Error('stale'), { code: 'stale', detail: { key, ...row } });
    rows.set(key, { rev: body.baseRev + 1, body: body.body });
    return { key, rev: body.baseRev + 1, updatedAt: 't' };
  };
  return { api, rows, setOnline: (v) => { online = v; } };
}
const memStorage = () => { let data = null; return { read: () => data, write: (d) => { data = d; }, peek: () => data }; };
const store = (srv, extra = {}) => new MyStyleStore({ api: srv.api, me: () => me, storage: memStorage(), ...extra });
const add = (kind) => (doc) => addItems(doc, [row(kind)], { by: 'learned', now: Date.now() }).doc;
const kinds = (doc) => liveItems(doc).map((x) => x.produceKind).sort();

test('store: saves sealed, 409 merges by id, a second device sees both', async () => {
  const srv = fakeServer();
  const a = store(srv);
  const b = store(srv);
  await a.update(add('시안 하나'));
  assert.ok(!srv.rows.get(STYLE_KEY).body.includes('시안'), 'sealed');
  await b.load();
  await Promise.all([a.update(add('시안 둘')), b.update(add('시안 셋'))]);
  const final = await store(srv).load();
  assert.deepEqual(kinds(final.doc), ['시안 둘', '시안 셋', '시안 하나']);
  assert.equal(final.rev, 3);
});

test('store: a rollback rev is refused, then this device doc is restored onto the server current rev', async () => {
  const srv = fakeServer();
  const restored = [];
  const s = store(srv, { onRestored: () => restored.push(1) });
  await s.update(add('시안 하나'));
  await s.update(add('시안 둘'));
  assert.equal(srv.rows.get(STYLE_KEY).rev, 2);
  // the server goes back to rev 1 (restored backup)
  const old = sealAtRest(add('시안 하나')(emptyStyle()), me, { key: STYLE_KEY, rev: 1 });
  srv.rows.set(STYLE_KEY, { rev: 1, body: old });
  const r = await s.load();
  assert.equal(r.restored, true);
  assert.equal(restored.length, 1);
  assert.deepEqual(kinds(r.doc), ['시안 둘', '시안 하나']);
  assert.equal(srv.rows.get(STYLE_KEY).rev, 2);
  assert.deepEqual(kinds(openAtRest(srv.rows.get(STYLE_KEY).body, me, { key: STYLE_KEY, rev: 2 })), ['시안 둘', '시안 하나']);
});

test('store: offline keeps pending and the next load sends it', async () => {
  const srv = fakeServer();
  const storage = memStorage();
  const s = new MyStyleStore({ api: srv.api, me: () => me, storage });
  await s.update(add('시안 하나'));
  srv.setOnline(false);
  const off = await s.update(add('시안 둘'));
  assert.equal(off.pending, true);
  assert.deepEqual(kinds(s.cached()), ['시안 둘', '시안 하나']);
  assert.ok(!JSON.stringify(storage.peek()).includes('시안'), 'local copy sealed');
  srv.setOnline(true);
  const again = new MyStyleStore({ api: srv.api, me: () => me, storage });
  const r = await again.load();
  assert.deepEqual(kinds(r.doc), ['시안 둘', '시안 하나']);
  assert.equal(r.pending, undefined);
  assert.equal(srv.rows.get(STYLE_KEY).rev, 2);
});

test('store: clearAll on one device is not undone by an offline device with older items', async () => {
  const srv = fakeServer();
  const a = store(srv);
  const b = store(srv);
  await a.update(add('시안 하나'));
  await b.load();
  srv.setOnline(false);
  await b.update(add('오프라인 시안'));
  srv.setOnline(true);
  await new Promise((r) => setTimeout(r, 5));
  await a.update((doc) => clearAll(doc, { now: Date.now() }));
  const r = await b.load();
  assert.equal(liveItems(r.doc).length, 0);
  assert.equal(liveItems((await store(srv).load()).doc).length, 0);
});

test('store: changed() acts only for style:mine, reset() clears memory', async () => {
  const srv = fakeServer();
  const seen = [];
  const a = store(srv);
  const b = store(srv, { onChange: (d) => seen.push(liveItems(d).length) });
  await b.load();
  await a.update(add('시안 하나'));
  b.changed({ key: 'botmem:1', rev: 5 });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(liveItems(b.cached()).length, 0);
  b.changed({ key: STYLE_KEY, rev: 1 });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(liveItems(b.cached()).length, 1);
  assert.ok(seen.includes(1));
  const bare = new MyStyleStore({ api: srv.api, me: () => me, storage: null });
  await bare.load();
  assert.equal(liveItems(bare.cached()).length, 1);
  bare.reset();
  assert.equal(liveItems(bare.cached()).length, 0, 'no device copy: reset empties it');
});

test('store: reset() while a save is in flight drops that result (no copy write, no onChange, no state) and the next account starts clean', async () => {
  const pairB = e2ee.generateKeyPair();
  const B = { userId: 9, publicKey: pairB.publicKey, privateKey: pairB.privateKey };
  let who = me;
  let release;
  const changes = [];
  const writes = [];
  const rows = new Map();
  const api = async (method, path, body) => {
    const key = path.split('/').pop();
    const row = rows.get(`${who?.userId}:${key}`) || { rev: 0, body: null };
    if (method === 'GET') return { key, ...row };
    await new Promise((r) => { release = r; });
    rows.set(`${me.userId}:${key}`, { rev: body.baseRev + 1, body: body.body });
    return { key, rev: body.baseRev + 1, updatedAt: 't' };
  };
  const storage = { read: () => null, write: (d) => writes.push(d) };
  const s = new MyStyleStore({ api, me: () => who, storage, onChange: (d) => changes.push(d) });
  const p = s.update(add('시안 하나'));
  await new Promise((r) => setTimeout(r, 20));
  const w = writes.length;
  const c = changes.length;
  s.reset();
  who = B;
  release();
  const r = await p;
  assert.equal(r.stale, true);
  assert.equal(writes.length, w, 'nothing written for the new account');
  assert.equal(changes.length, c);
  assert.deepEqual(liveItems(s.cached()), []);
});

test('store: a 409 that comes back after reset() and an account switch is not merged and re-sent under the next account', async () => {
  const pairB = e2ee.generateKeyPair();
  const B = { userId: 9, publicKey: pairB.publicKey, privateKey: pairB.privateKey };
  let who = me;
  let release;
  const rows = new Map(); // `${user}:${key}` → { rev, body }: the session decides whose row a request touches
  const calls = [];
  rows.set(`${B.userId}:${STYLE_KEY}`, { rev: 1, body: sealAtRest(add('B only')(emptyStyle()), B, { key: STYLE_KEY, rev: 1 }) });
  const api = async (method, path, body) => {
    const user = who.userId;
    const key = path.split('/').pop();
    calls.push(`${user} ${method}`);
    if (method === 'GET') return { key, ...(rows.get(`${user}:${key}`) || { rev: 0, body: null }) };
    if (user === me.userId) await new Promise((r) => { release = r; });
    const row = rows.get(`${user}:${key}`) || { rev: 0, body: null };
    if (body.baseRev !== row.rev) throw Object.assign(new Error('stale'), { code: 'stale', detail: { key, ...row } });
    rows.set(`${user}:${key}`, { rev: body.baseRev + 1, body: body.body });
    return { key, rev: body.baseRev + 1, updatedAt: 't' };
  };
  const s = new MyStyleStore({ api, me: () => who, storage: null });
  const p = s.update(add('A only'));
  await new Promise((r) => setTimeout(r, 20));
  // another device of A wrote meanwhile, so A's PUT comes back 409
  rows.set(`${me.userId}:${STYLE_KEY}`, { rev: 1, body: sealAtRest(add('A other')(emptyStyle()), me, { key: STYLE_KEY, rev: 1 }) });
  s.reset();
  who = B;
  release();
  const r = await p;
  assert.equal(r.stale, true);
  assert.deepEqual(calls.filter((c) => c.startsWith(`${B.userId} `)), [], 'nothing was fetched or sent under the next account');
  assert.deepEqual(kinds(openAtRest(rows.get(`${B.userId}:${STYLE_KEY}`).body, B, { key: STYLE_KEY, rev: 1 })), ['B only']);
});

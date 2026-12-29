// "My style" on this Mac (electron/myStyle.mjs, electron/myStyleCandidates.mjs): repeat counting, the ask, the answer, edits, sealed.changed routing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import * as e2ee from '../core/e2ee.mjs';
import { liveItems, STYLE_KEY, styleFingerprint } from '../core/myStyle.mjs';
import { openAtRest } from '../core/sealed.mjs';
import { MyStyle, routeSealed } from '../electron/myStyle.mjs';
import { StyleCandidates } from '../electron/myStyleCandidates.mjs';

const pair = e2ee.generateKeyPair();
const me = { userId: 4, publicKey: pair.publicKey, privateKey: pair.privateKey };
const DAY = 24 * 3600e3;

// a stand-in for sealLocal/openLocal (same contract: bytes in, bytes out; null when there is no key)
const lockKey = randomBytes(32);
const seal = (_room, kind, bytes) => { const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', lockKey, iv); c.setAAD(Buffer.from(kind)); const ct = Buffer.concat([c.update(Buffer.from(bytes)), c.final()]); return Buffer.concat([iv, c.getAuthTag(), ct]); };
const open = (_room, kind, blob) => { const b = Buffer.from(blob); const d = createDecipheriv('aes-256-gcm', lockKey, b.subarray(0, 12)); d.setAAD(Buffer.from(kind)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]); };

function fakeServer() {
  const rows = new Map();
  let puts = 0;
  const api = async (method, path, body) => {
    const key = path.split('/').pop();
    const row = rows.get(key) || { rev: 0, body: null };
    if (method === 'GET') return { key, ...row };
    puts += 1;
    if (body.baseRev !== row.rev) throw Object.assign(new Error('stale'), { code: 'stale', detail: { key, ...row } });
    rows.set(key, { rev: body.baseRev + 1, body: body.body });
    return { key, rev: body.baseRev + 1, updatedAt: 't' };
  };
  return { api, rows, puts: () => puts };
}
const tmp = () => mkdtempSync(join(tmpdir(), 'ohabout-mystyle-'));
const item = (kind, extra = {}) => ({ when: { stageRole: '기획', position: 'any' }, produceKind: kind, deciderRole: '디자인', doneKind: '한 안 선택', ...extra });
const srow = (kind) => { const it = item(kind); return { stageId: 's1', fp: styleFingerprint(it), item: it }; };

async function make(o = {}) {
  const srv = o.srv || fakeServer();
  const root = o.root || tmp();
  const cdir = o.cdir ?? tmp();
  const clock = o.clock || { t: Date.parse('2026-12-01T00:00:00Z') };
  const asked = [];
  const changed = [];
  const s = new MyStyle({ api: srv.api, me: () => me, root: () => root, server: () => 'ohabout-server:test', candidatesDir: () => cdir, seal: o.seal || seal, open: o.open || open, now: () => clock.t, onAsk: (r) => asked.push(r), onChange: (d) => changed.push(d) });
  if (!o.cold) await s.load(); // observe waits until learning on/off is known for this account
  return { s, srv, root, cdir, clock, asked, changed };
}
// two rooms agree to the same row, then ask is ready
const twice = (s, kind = '시안', rev = 1) => { s.observe(1, rev, [srow(kind)], {}); return s.observe(2, rev, [srow(kind)], {}); };

test('candidates: same room twice = 1 mark; two rooms = ready; 91 days old mark pruned; file has no room id or kind text in the clear', async () => {
  const dir = tmp();
  const clock = { t: Date.parse('2026-12-01T00:00:00Z') };
  const c = new StyleCandidates({ dir: () => dir, seal, open, now: () => clock.t });
  assert.deepEqual(c.note(4242, ['aaaaaaaaaaaaaaaa']), []);
  assert.deepEqual(c.note(4242, ['aaaaaaaaaaaaaaaa']), [], 'same room again is still one mark');
  assert.deepEqual(c.note(777, ['aaaaaaaaaaaaaaaa']), ['aaaaaaaaaaaaaaaa'], 'two rooms');
  const raw = readFileSync(join(dir, 'style-candidates.bin')).toString('latin1');
  for (const bad of ['4242', '777', 'style-candidates', 'marks', 'fps', 'aaaaaaaaaaaaaaaa']) assert.ok(!raw.includes(bad), `no plaintext ${bad}`);
  assert.equal(statSync(join(dir, 'style-candidates.bin')).mode & 0o777, 0o600);
  assert.ok(!readdirSync(dir).some((f) => f.endsWith('.tmp')));
  // a new instance reads it back
  const again = new StyleCandidates({ dir: () => dir, seal, open, now: () => clock.t });
  assert.deepEqual(again.note(5, ['aaaaaaaaaaaaaaaa']), ['aaaaaaaaaaaaaaaa']);
  // old marks fall away
  const d2 = tmp();
  const old = new StyleCandidates({ dir: () => d2, seal, open, now: () => clock.t });
  old.note(1, ['bbbbbbbbbbbbbbbb']);
  clock.t += 91 * DAY;
  assert.deepEqual(old.note(2, ['bbbbbbbbbbbbbbbb']), [], '91 day old mark is pruned');
  clock.t += 10 * DAY;
  assert.deepEqual(old.note(3, ['bbbbbbbbbbbbbbbb']), ['bbbbbbbbbbbbbbbb'], 'the fresh marks count');
});

test('candidates: no keychain key → nothing written', async () => {
  const dir = tmp();
  const c = new StyleCandidates({ dir: () => dir, seal: () => null, open: () => null, now: Date.now });
  assert.deepEqual(c.note(1, ['cccccccccccccccc']), []);
  assert.deepEqual(c.note(2, ['cccccccccccccccc']), ['cccccccccccccccc'], 'memory only still counts');
  assert.deepEqual(readdirSync(dir), []);
  const none = new StyleCandidates({ dir: () => '', seal, open, now: Date.now });
  assert.deepEqual(none.note(1, ['cccccccccccccccc']), []);
});

test('observe: learn off → no count, null; muted fp → null; saved fp → null; second observe same (room,rev) → null', async () => {
  const off = await make();
  await off.s.edit({ op: 'learn', on: false });
  assert.equal(off.s.observe(1, 1, [srow('시안')], {}), null);
  assert.equal(off.s.observe(2, 1, [srow('시안')], {}), null);
  await off.s.edit({ op: 'learn', on: true });
  assert.equal(off.s.observe(3, 1, [srow('시안')], {}), null, 'the off-time rows were not counted: only one mark so far');

  const muted = await make();
  await muted.s.edit({ op: 'learn', on: true });
  muted.s.observe(1, 1, [srow('시안')], {});
  const first = muted.s.observe(2, 1, [srow('시안')], {});
  assert.ok(first, 'ready on the second room');
  await muted.s.answer({ roomId: 2, askId: first.id, choice: 'never', rows: [{ fp: first.rows[0].fp }] });
  assert.equal(muted.s.observe(3, 1, [srow('시안')], {}), null, 'muted');

  const saved = await make();
  saved.s.observe(1, 1, [srow('시안')], {});
  const ask = saved.s.observe(2, 1, [srow('시안')], {});
  await saved.s.answer({ roomId: 2, askId: ask.id, choice: 'save', rows: [{ fp: ask.rows[0].fp }] });
  assert.equal(saved.s.observe(3, 1, [srow('시안')], {}), null, 'saved');

  const once = await make();
  once.s.observe(1, 1, [srow('시안')], {});
  assert.ok(once.s.observe(2, 5, [srow('시안')], {}));
  assert.equal(once.s.observe(2, 5, [srow('시안')], {}), null, 'one ask per (room, rev)');
});

test('ask shape: rows, evict name when the cap would push the oldest out, askFor, onAsk', async () => {
  const t = await make();
  t.s.observe(1, 1, [srow('시안')], {});
  const ask = t.s.observe(2, 3, [srow('시안')], {});
  assert.equal(ask.roomId, 2);
  assert.equal(ask.rev, 3);
  assert.equal(ask.rows.length, 1);
  assert.equal(ask.rows[0].item.produceKind, '시안');
  assert.equal(ask.evict, undefined);
  assert.equal(t.s.askFor(2).id, ask.id);
  assert.equal(t.s.askFor(1), null);
  assert.equal(JSON.stringify(ask).includes('ctx'), false, 'the safety context never leaves');
});

test('answer: save → one PUT style:mine with rev+1; later → zero PUT; never → muted fp synced; editSave with a member name → unsafe, zero PUT', async () => {
  const t = await make();
  const ask = twice(t.s);
  const before = t.srv.puts();
  const later = await t.s.answer({ roomId: 2, askId: ask.id, choice: 'later', rows: [] });
  assert.equal(later.ok, true);
  assert.equal(t.srv.puts(), before, 'later → zero PUT');
  assert.equal(t.s.askFor(2), null, 'every choice clears the ask');

  const t2 = await make();
  const a2 = twice(t2.s);
  const r = await t2.s.answer({ roomId: 2, askId: a2.id, choice: 'save', rows: [{ fp: a2.rows[0].fp }] });
  assert.equal(r.ok, true);
  assert.equal(t2.srv.puts(), 1);
  assert.equal(t2.srv.rows.get(STYLE_KEY).rev, 1);
  const doc = openAtRest(t2.srv.rows.get(STYLE_KEY).body, me, { key: STYLE_KEY, rev: 1 });
  assert.equal(liveItems(doc)[0].produceKind, '시안');
  assert.equal(liveItems(doc)[0].by, 'learned');
  assert.equal(t2.asked.at(-1), 2, 'onAsk lets main re-send the room state');

  const t3 = await make();
  const a3 = twice(t3.s);
  await t3.s.answer({ roomId: 2, askId: a3.id, choice: 'never', rows: [{ fp: a3.rows[0].fp }] });
  const d3 = openAtRest(t3.srv.rows.get(STYLE_KEY).body, me, { key: STYLE_KEY, rev: 1 });
  assert.deepEqual(d3.muted.map((m) => m.fp), [a3.rows[0].fp]);
  assert.equal(liveItems(d3).length, 0);

  const t4 = await make();
  const a4 = t4.s.observe(1, 1, [srow('시안')], { members: ['하늘'] }) || (t4.s.observe(2, 1, [srow('시안')], { members: ['하늘'] }));
  const bad = await t4.s.answer({ roomId: 2, askId: a4.id, choice: 'editSave', rows: [{ fp: a4.rows[0].fp, fields: { when: { stageRole: '기획', position: 'any' }, produceKind: '하늘 시안', deciderRole: '디자인', doneKind: '한 안 선택' } }] });
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.unsafe, [a4.rows[0].fp]);
  assert.equal(t4.srv.puts(), 0, 'nothing saved');
  assert.ok(t4.s.askFor(2), 'the card stays so the person can fix it');
  const good = await t4.s.answer({ roomId: 2, askId: a4.id, choice: 'editSave', rows: [{ fp: a4.rows[0].fp, fields: { when: { stageRole: '기획', position: 'any' }, produceKind: '시안 모음', deciderRole: '디자인', doneKind: '한 안 선택' } }] });
  assert.equal(good.ok, true);
  const d4 = openAtRest(t4.srv.rows.get(STYLE_KEY).body, me, { key: STYLE_KEY, rev: 1 });
  assert.equal(liveItems(d4)[0].produceKind, '시안 모음');
  assert.equal(liveItems(d4)[0].by, 'edited');
});

test('answer: an unknown or stale ask id is refused and changes nothing', async () => {
  const t = await make();
  const ask = twice(t.s);
  assert.equal((await t.s.answer({ roomId: 2, askId: 'nope', choice: 'save', rows: [{ fp: ask.rows[0].fp }] })).ok, false);
  assert.equal((await t.s.answer({ roomId: 9, askId: ask.id, choice: 'save', rows: [{ fp: ask.rows[0].fp }] })).ok, false);
  assert.equal((await t.s.answer({ roomId: 2, askId: ask.id, choice: 'save', rows: [{ fp: 'ffffffffffffffff' }] })).ok, true, 'a row not in the ask is ignored');
  assert.equal(t.srv.puts(), 0);
});

test('edit: edit runs styleSafe with channel-free roles; remove; removeAll clears and deletes the candidates file; unmuteAll; learn', async () => {
  const t = await make();
  const ask = twice(t.s);
  await t.s.answer({ roomId: 2, askId: ask.id, choice: 'save', rows: [{ fp: ask.rows[0].fp }] });
  assert.ok(existsSync(join(t.cdir, 'style-candidates.bin')));
  let v = await t.s.view();
  assert.equal(v.items.length, 1);
  assert.equal(v.learn, true);
  const id = v.items[0].id;
  const bad = await t.s.edit({ op: 'edit', id, fields: { when: { stageRole: '', position: 'any' }, produceKind: '하나 2', deciderRole: '디자인', doneKind: '' } });
  assert.equal(bad.ok, false, 'a digit fails styleSafe');
  const unknownRole = await t.s.edit({ op: 'edit', id, fields: { when: { stageRole: '', position: 'any' }, produceKind: '시안', deciderRole: '외계인', doneKind: '' } });
  assert.equal(unknownRole.ok, false, 'a role must be a default one or one already in my items');
  const okEdit = await t.s.edit({ op: 'edit', id, fields: { when: { stageRole: '기획', position: 'any' }, produceKind: '시안 모음', deciderRole: '백엔드', doneKind: '' } });
  assert.equal(okEdit.items[0].produceKind, '시안 모음');
  assert.equal(okEdit.items[0].by, 'edited');
  const off = await t.s.edit({ op: 'learn', on: false });
  assert.equal(off.learn, false);
  assert.deepEqual(t.s.activeItems(), []);
  await t.s.edit({ op: 'learn', on: true });
  assert.equal(t.s.activeItems().length, 1);
  const gone = await t.s.edit({ op: 'remove', id });
  assert.equal(gone.items.length, 0);
  // the undo of that remove brings the same item back, once, and only what this screen removed
  const back = await t.s.edit({ op: 'restore', id });
  assert.equal(back.items[0].produceKind, '시안 모음');
  assert.equal(back.items[0].id, id);
  assert.equal((await t.s.edit({ op: 'restore', id })).ok, false);
  await t.s.edit({ op: 'remove', id });
  const a2 = twice(t.s, '다른 시안', 2);
  await t.s.answer({ roomId: 2, askId: a2.id, choice: 'never', rows: [{ fp: a2.rows[0].fp }] });
  assert.equal((await t.s.view()).mutedCount, 1);
  assert.equal((await t.s.edit({ op: 'unmuteAll' })).mutedCount, 0);
  await t.s.edit({ op: 'removeAll' });
  const doc = t.s.cached();
  assert.ok(doc.clearedAt, 'clearedAt set');
  assert.ok(!existsSync(join(t.cdir, 'style-candidates.bin')), 'candidates file gone');
  assert.deepEqual((await t.s.view()).items, []);
  await assert.rejects(() => t.s.edit({ op: 'bogus' }));
});

test('store files: style-mine.json is sealed, mode 0600, under botmem/<sha256 base 16>/<userId>, and reset forgets the memory copy', async () => {
  const t = await make();
  const ask = twice(t.s);
  await t.s.answer({ roomId: 2, askId: ask.id, choice: 'save', rows: [{ fp: ask.rows[0].fp }] });
  const dirs = readdirSync(t.root);
  assert.equal(dirs.length, 1);
  assert.match(dirs[0], /^[0-9a-f]{16}$/);
  const file = join(t.root, dirs[0], '4', 'style-mine.json');
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.ok(!readFileSync(file, 'utf8').includes('시안'), 'sealed');
  assert.ok(!readdirSync(join(t.root, dirs[0], '4')).some((f) => f.endsWith('.tmp')));
  t.s.reset();
  assert.equal(t.s.state, null);
  assert.equal(t.s.askFor(2), null, 'asks do not survive an account switch');
});

test('sealed.changed style:mine → myStyle reloads, botMemory untouched; botmem:3 → the reverse', async () => {
  const calls = [];
  const myStyle = { changed: (m) => calls.push(['style', m.key]) };
  const botMemory = { changed: (m) => calls.push(['mem', m.key]) };
  routeSealed({ type: 'sealed.changed', key: 'style:mine', rev: 2 }, { myStyle, botMemory });
  routeSealed({ type: 'sealed.changed', key: 'botmem:3', rev: 2 }, { myStyle, botMemory });
  assert.deepEqual(calls, [['style', 'style:mine'], ['mem', 'botmem:3']]);
  // real store: another device wrote a newer rev → this one reads it again
  const t = await make();
  const other = await make({ srv: t.srv });
  const a = twice(other.s);
  await other.s.answer({ roomId: 2, askId: a.id, choice: 'save', rows: [{ fp: a.rows[0].fp }] });
  routeSealed({ type: 'sealed.changed', key: STYLE_KEY, rev: 1 }, { myStyle: t.s, botMemory });
  await t.s.tail;
  assert.equal(liveItems(t.s.cached()).length, 1);
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /routeSealed\(raw, \{ myStyle, botMemory \}\)/);
  assert.match(main, /myStyle\.reset\(\)/);
  assert.match(main, /orchestrator\.myStyle = myStyle;/);
});

test('ipc: handlers validate like their neighbours and the preload names match the UI', async () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const pre = readFileSync(new URL('../electron/preload.cjs', import.meta.url), 'utf8');
  for (const ch of ['myStyle:get', 'myStyle:edit', 'myStyle:answer']) assert.ok(main.includes(`handle('${ch}'`), ch);
  const block = main.slice(main.indexOf("handle('myStyle:get'"), main.indexOf("handle('myStyle:answer'") + 900);
  assert.match(block, /needUser\(\)/);
  assert.match(block, /roomNo\(/);
  assert.match(block, /cleanText\(/);
  assert.match(block, /MY_STYLE_OPS/);
  assert.match(block, /MY_STYLE_CHOICES/);
  assert.match(main, /send\('myStyle:changed'/);
  assert.match(pre, /myStyle: \(\) => call\('myStyle:get'\)/);
  assert.match(pre, /myStyleEdit: \(req\) => call\('myStyle:edit', req\)/);
  assert.match(pre, /myStyleAnswer: \(req\) => call\('myStyle:answer', req\)/);
  assert.match(pre, /onMyStyle: fn => on\('myStyle:changed', fn\)/);
});

test('F1: an account switch while a save is in flight leaves the next account with nothing and sends no PUT for it', async () => {
  const A = { userId: 4, ...pair };
  const pairB = e2ee.generateKeyPair();
  const B = { userId: 5, publicKey: pairB.publicKey, privateKey: pairB.privateKey };
  let who = A;
  let release;
  const rows = new Map();
  const puts = [];
  const api = async (method, path, body) => {
    const key = path.split('/').pop();
    const row = rows.get(`${who?.userId}:${key}`) || { rev: 0, body: null };
    if (method === 'GET') return { key, ...row };
    const u = who.userId;
    puts.push(u);
    await new Promise((r) => { release = r; });
    rows.set(`${u}:${key}`, { rev: body.baseRev + 1, body: body.body });
    return { key, rev: body.baseRev + 1, updatedAt: 't' };
  };
  const changed = [];
  const s = new MyStyle({ api, me: () => who, root: () => tmp(), server: () => 'x', candidatesDir: () => '', seal: () => null, open: () => null, onChange: (d) => changed.push(d) });
  await s.load();
  s.observe(1, 1, [srow('시안')], {});
  const ask = s.observe(2, 1, [srow('시안')], {});
  const p = s.answer({ roomId: 2, askId: ask.id, choice: 'save', rows: [{ fp: ask.rows[0].fp }] });
  await new Promise((r) => setTimeout(r, 20));
  const seenBefore = changed.length;
  s.reset();
  who = null;
  release();
  const out = await p;
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(out.ok, false, 'the old account answer reports nothing saved here');
  who = B;
  assert.deepEqual(liveItems(s.cached()), [], 'B sees nothing of A');
  assert.equal(s.activeItems().length, 0);
  assert.equal(changed.length, seenBefore, 'no screen update for the old account after reset');
  const v = await s.get();
  assert.deepEqual(v.items, []);
  assert.deepEqual(puts, [4], 'no PUT for B');
});

test('F2: default role names in both languages pass the settings edit; a channel-custom role still goes through the source checks', async () => {
  const t = await make();
  const ask = twice(t.s);
  await t.s.answer({ roomId: 2, askId: ask.id, choice: 'save', rows: [{ fp: ask.rows[0].fp }] });
  const id = (await t.s.get()).items[0].id;
  for (const role of ['Design', 'design', 'Frontend', 'fe', 'backend', 'Backend', 'QA', '기타', 'Other', 'Planning', '프론트', '백엔드', '퍼블리싱']) {
    const r = await t.s.edit({ op: 'edit', id, fields: { when: { stageRole: '', position: 'any' }, produceKind: 'mockup', deciderRole: role, doneKind: '' } });
    assert.ok(r.items, `role ${role}`);
    assert.equal(r.items[0].deciderRole, role);
  }
  // a role that is not a default one is refused unless one of my items already uses it
  assert.equal((await t.s.edit({ op: 'edit', id, fields: { when: { stageRole: '', position: 'any' }, produceKind: 'mockup', deciderRole: 'Wizard', doneKind: '' } })).ok, false);
  assert.equal((await t.s.edit({ op: 'edit', id, fields: { when: { stageRole: '', position: 'sideways' }, produceKind: 'mockup', deciderRole: 'Design', doneKind: '' } })).ok, false, 'an unknown position is refused');
  // editSave: a channel role that appears in the channel's own guide text fails the source check, a default one does not
  const t2 = await make();
  const a2 = t2.s.observe(1, 1, [srow('시안')], {}) || t2.s.observe(2, 1, [srow('시안')], { guide: 'The Wizard approves everything we draft together', roles: ['Wizard'] });
  const bad = await t2.s.answer({ roomId: 2, askId: a2.id, choice: 'editSave', rows: [{ fp: a2.rows[0].fp, fields: { when: { stageRole: '기획', position: 'any' }, produceKind: '시안', deciderRole: 'Wizard', doneKind: '' } }] });
  assert.deepEqual(bad.unsafe, [a2.rows[0].fp]);
  const good = await t2.s.answer({ roomId: 2, askId: a2.id, choice: 'editSave', rows: [{ fp: a2.rows[0].fp, fields: { when: { stageRole: '기획', position: 'any' }, produceKind: '시안', deciderRole: 'Design', doneKind: '' } }] });
  assert.equal(good.ok, true);
});

test('F4: two answers for the same ask apply once', async () => {
  const t = await make();
  const ask = twice(t.s);
  const rows = [{ fp: ask.rows[0].fp }];
  const [a, b] = await Promise.all([
    t.s.answer({ roomId: 2, askId: ask.id, choice: 'save', rows }),
    t.s.answer({ roomId: 2, askId: ask.id, choice: 'never', rows }),
  ]);
  assert.deepEqual([a.ok, b.ok], [true, false]);
  assert.equal(t.srv.puts(), 1);
  const doc = openAtRest(t.srv.rows.get(STYLE_KEY).body, me, { key: STYLE_KEY, rev: 1 });
  assert.equal(liveItems(doc).length, 1);
  assert.equal(doc.muted.length, 0);
});

test('F5: before the doc is read for this account nothing is counted or asked, even if learning is off on the server', async () => {
  const srv = fakeServer();
  const other = await make({ srv });
  await other.s.edit({ op: 'learn', on: false }); // another device turned learning off
  const cdir = tmp();
  const fresh = await make({ srv, cold: true, cdir, root: tmp() });
  assert.equal(fresh.s.observe(1, 1, [srow('시안')], {}), null);
  assert.equal(fresh.s.observe(2, 1, [srow('시안')], {}), null);
  assert.ok(!existsSync(join(cdir, 'style-candidates.bin')), 'nothing counted');
  await fresh.s.tail;
  assert.equal(fresh.s.observe(3, 1, [srow('시안')], {}), null, 'after the load the off setting stands');
  assert.ok(!existsSync(join(cdir, 'style-candidates.bin')));
  // a new Mac whose account has learning on starts counting once it has read the doc
  const on = await make({ srv: fakeServer(), cold: true });
  assert.equal(on.s.observe(1, 1, [srow('시안')], {}), null);
  await on.s.tail;
  on.s.observe(1, 2, [srow('시안')], {});
  assert.ok(on.s.observe(2, 2, [srow('시안')], {}));
});

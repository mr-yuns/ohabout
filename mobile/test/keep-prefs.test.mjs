// 이 폰에만 있는 값(북마크·못 올린 설정·방이 있던 곳)이 저장소가 한 번 또는 내내 실패해도 사라지지 않고, 다른 사람에게 보이지 않는지(session.js #keepPrefs·#backPrefs·#claim).
// 저장 자리마다 실패를 하나씩 넣어 봐요. 평소 길은 login-expiry-keep.test.mjs 가 봐요.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { MobileRoom } from '../src/bridge/session.js';
import { keepDisk } from '../src/bridge/fileKeep.js';
import { DRAFT_KEEP_MS } from '../src/bridge/draftStore.js';
import { roomDraft } from '../src/ui/roomDraft.js';
import { N, fakeServer, fakeSockets } from './support/fakes.mjs';
import { diskFs } from './support/diskFs.mjs';

const PW = 'correct-horse-1';
const [A, B, C] = ['a@example.com', 'b@example.com', 'c@example.com'];
const [A_ID, B_ID, C_ID] = [1, 2, 3];
const HOST = 'https://www.ohabout.com';
const rooms = [];
after(() => { for (const room of rooms) room.conn.disconnect(); });
const settle = (ms = 4) => new Promise((r) => { setTimeout(r, ms); });
async function newServer(...emails) { const s = fakeServer(); for (const e of emails) await s.addUser(e, PW); return s; }

const MARKS = [{ roomId: 7, messageId: 11, threadId: null }, { roomId: 8, messageId: 12, threadId: 3 }];
const G = { id: 'g', name: '비밀 그룹', roomIds: [7] };
const GROUPS = { values: { chatGroups: [G] }, dirty: { chatGroups: '2026-12-01T00:00:00.000Z' }, picked: {}, sent: { chatGroups: [{ value: [G], by: 5 }] }, was: { chatGroups: [] } };
const PLACES = { 7: 4 };
const names = (id) => [`bookmarks:${HOST}#${id}`, `shared.${id}`, `roomPlaces:${HOST}#${id}`];

/** state(secure·prefs·dbs)를 이어받는 폰. hook(무엇, 어디, 이름)이 던지면 그 일 하나가 실패해요. 설정 저장의 실패는 실제 앱(platform.js)처럼 삼켜져요 */
function phone(server, state = {}) {
  const secure = new Map(state.secure), prefs = new Map(state.prefs), dbs = new Map((state.dbs || []).map(([n, rows]) => [n, new Map(rows)]));
  const disk = diskFs(), sockets = fakeSockets(), mine = [];
  const p = { hook: null, secure, prefs, dbs };
  const at = (...x) => p.hook?.(...x);
  const store = {
    native: true, get: async (k) => { const wait = at('get', 'secure', k); if (wait) await wait; return secure.get(k) ?? null; },
    set: async (k, v) => { at('set', 'secure', k); secure.set(k, v); }, remove: async (k) => { at('remove', 'secure', k); secure.delete(k); },
  };
  const settings = { get: (k) => prefs.get(k) ?? null, set: (k, v) => { try { at('set', 'prefs', k, v); if (v) prefs.set(k, v); else prefs.delete(k); } catch { /* 삼킴 */ } } };
  const openBackend = (n) => {
    const kind = n.split('-')[1], rows = () => dbs.get(n) || dbs.set(n, new Map()).get(n);
    return {
      entries: async () => { at('entries', kind, n); return [...rows()]; }, set: async (k, v) => { const wait = at('set', kind, k); if (wait) await wait; rows().set(k, v); },
      delete: async (k) => { at('delete', kind, k); rows().delete(k); }, clear: async () => { at('clear', kind, n); rows().clear(); }, close() {},
    };
  };
  p.start = () => {
    const room = new MobileRoom({ secure: store, prefs: settings, push: { start: async () => {}, stop: async () => {} }, openBackend, dropBackend: async (n) => { at('drop', n.split('-')[1], n); dbs.delete(n); },
      disk: keepDisk(disk), deviceName: () => '시험 iPhone', fetch: server.fetch, WebSocket: sockets.FakeSocket, kdf: { N, minN: N } });
    rooms.push(room); mine.push(room); return room;
  };
  p.login = async (room, email = A) => { await room.login(email, PW); await settle(); };
  /** 앱을 껐다 켬 */
  p.boot = async () => { for (const r of mine) r.conn.disconnect(); const room = p.start(); await room.restore(); await settle(); return room; };
  p.snap = () => ({ secure: [...secure], prefs: [...prefs], dbs: [...dbs].map(([n, rows]) => [n, [...rows]]) });
  p.put = (id, { marks = MARKS, shared = GROUPS, places = PLACES } = {}) => names(id).forEach((name, i) => { const v = [marks, shared, places][i]; if (v) prefs.set(name, JSON.stringify(v)); });
  /** 평소 자리에 있는 것: 북마크의 글 번호 · 못 올린 설정 · 방이 있던 곳 */
  p.seen = (id) => { const [marks, shared, places] = names(id).map((k) => JSON.parse(prefs.get(k) || 'null')); return [(marks || []).filter((x) => !x.off).map((x) => x.messageId).sort(), Object.keys(shared?.dirty || {}).sort(), Object.keys(places || {})]; };
  p.locked = (id) => [...dbs].some(([n, rows]) => n.startsWith(`ohabout-trust-${id}@`) && rows.has('own-prefs'));
  /** 서버에서 지금 로그인들이 끝남 */
  p.expired = (...tokens) => { for (const t of tokens) { server.sessions.delete(t); server.ended.set(t, 'expired'); } };
  return p;
}
const ALL = [[11, 12], ['chatGroups'], ['7']], NONE = [[], [], []];
const slot = (p, key) => JSON.parse(p.secure.get(key) || 'null');
/** n 번째 일부터 실패하게 함: 하나만, 또는 그 뒤로 같은 곳의 일 모두(always). → { what } 실패한 일 */
function failAt(p, n, always) {
  let i = -1; const got = { what: '', where: '' };
  p.hook = (op, where, name) => {
    i += 1;
    if (i === n) Object.assign(got, { what: `${op} ${where} ${name}`, where });
    if (i === n || (always && got.what && where === got.where)) throw new Error('실패');
  };
  return got;
}
/** 준비된 상태(state)에서 run 을 되풀이하며 저장 자리마다 하나씩 실패시켜요. check 가 끝난 뒤의 폰을 봐요 → 실패시킨 자리 수 */
async function everyFailure(server, state, always, run, check) {
  const live = new Map(server.sessions);
  for (let n = 0; ; n += 1) {
    server.sessions.clear(); for (const [t, id] of live) server.sessions.set(t, id);
    const p = phone(server, state), got = failAt(p, n, always);
    const out = await run(p).catch((e) => ({ thrown: e.message }));
    await settle(); p.hook = null;
    if (!got.what) return n;
    await check(p, out, `${got.what}${always ? ' (내내)' : ''}`);
  }
}
/** a 로 로그인해 북마크 등이 있는 폰의 상태. pair: 앞서 b 를 세워 둠(여러 계정을 쓰는 폰) */
async function ready(server, { pair = false } = {}) {
  const p = phone(server), room = p.start();
  if (pair) { await p.login(room, B); p.put(B_ID); await room.park(); }
  await p.login(room); p.put(A_ID); room.conn.disconnect();
  return p;
}
const tokenOf = (p) => slot(p, 'session').token;

test('만료를 치우는 도중 어느 저장이 한 번 또는 내내 실패해도 북마크·못 올린 설정·방이 있던 곳이 남고, 다음에 켜면 이어서 잠그고 평소 자리에서 지움', async () => {
  for (const pair of [false, true]) {
    const server = await newServer(A, B), was = await ready(server, { pair });
    for (const always of pair ? [false] : [false, true]) {
      const many = await everyFailure(server, was.snap(), always, async (p) => { p.expired(tokenOf(p)); await p.start().restore(); }, async (p, _, why) => {
        const room = await p.boot();
        assert.deepEqual([p.seen(A_ID), p.locked(A_ID), !!p.secure.get('session')], [NONE, true, false], `이어서 잠금: ${why}`);
        await p.login(room); assert.deepEqual([p.seen(A_ID), JSON.parse(p.prefs.get(`shared.${A_ID}`)), room.bookmarks.has(8, 12)], [ALL, GROUPS, true], why);
      });
      assert.ok(many > 10, `${many}`);
    }
  }
});

test('잠그지 못한 채 같은 사람이 바로 로그인하면 그대로 쓰고, 앞에 오면 이어서 잠금. 기한이 지나면 잠그지 못한 것도 지움', async () => {
  const server = await newServer(A);
  for (const [op, name] of [['entries', 'ohabout-trust'], ['set', 'own-prefs']]) for (const then of ['로그인', '앞에 옴', '30일']) {
    const p = await ready(server), stop = (o, where, key) => { if (o === op && where === 'trust' && key.startsWith(name)) throw new Error('실패'); };
    let room = await p.boot(); p.hook = stop; p.expired(room.conn.token); await room.expire(); await settle();
    assert.deepEqual([p.seen(A_ID), p.locked(A_ID), slot(p, 'held').length, p.secure.has('session')], [ALL, false, 1, false], `${op} 못 잠금`);
    if (then === '30일') {
      const row = slot(p, 'held'); row[0].at -= DRAFT_KEEP_MS + 1000; p.secure.set('held', JSON.stringify(row));
      await p.boot(); assert.deepEqual([p.seen(A_ID), p.secure.has('held'), p.prefs.has('prefOwners')], [NONE, false, false], then); continue;
    }
    p.hook = null;
    if (then === '앞에 옴') { room.background(); room.foreground(); await settle(20); assert.deepEqual([p.seen(A_ID), p.locked(A_ID)], [NONE, true], then); }
    await p.login(room); assert.deepEqual([p.seen(A_ID), p.locked(A_ID)], [ALL, false], then);
    room = await p.boot(); assert.deepEqual([room.user?.id, p.seen(A_ID)], [A_ID, ALL], then);
  }
});

test('다시 로그인하는 도중 어느 저장이 한 번 또는 내내 실패해도 다음에 켜면 모두 있고, 그 사이 뺀 북마크와 지운 그룹은 되살아나지 않음', async () => {
  const server = await newServer(A);
  for (const from of ['잠겨 있음', '못 잠금']) {
    const p0 = await ready(server); if (from === '못 잠금') p0.hook = (op, where, key) => { if (op === 'set' && key === 'own-prefs') throw new Error('실패'); };
    p0.expired(tokenOf(p0)); await p0.start().restore(); await settle(); p0.hook = null;
    assert.deepEqual([p0.seen(A_ID), p0.locked(A_ID)], from === '못 잠금' ? [ALL, false] : [NONE, true]);
    for (const always of [false, true]) await everyFailure(server, p0.snap(), always, async (p) => { const room = p.start(); await p.login(room); return { room }; }, async (p, { room }, why) => {
      const now = room?.user ? p.seen(A_ID) : NONE, left = structuredClone(ALL);
      if (now[0].includes(11)) { await room.bookmarks.set(7, 11, false); left[0] = [12]; } // 이번 실행에 보인 것을 고쳐요
      if (now[1].length) { p.prefs.set(`shared.${A_ID}`, JSON.stringify({ values: { chatGroups: [] }, dirty: {}, picked: {}, sent: {}, was: {} })); left[1] = []; }
      const next = await p.boot(); if (!next.user) await p.login(next);
      assert.deepEqual([p.seen(A_ID), p.locked(A_ID)], [left, false], `${from}: ${why}`);
    });
  }
});

test('돌려놓은 줄을 지우지 못한 채 모두 비우고 다시 만료돼도 되살아나지 않음', async () => {
  const server = await newServer(A), p = await ready(server); p.expired(tokenOf(p)); const room = p.start(); await room.restore(); await settle();
  p.hook = (op, where, key) => { if (op === 'delete' && key === 'own-prefs') throw new Error('실패'); }; await p.login(room); assert.deepEqual([p.seen(A_ID), p.locked(A_ID)], [ALL, true]); p.hook = null;
  names(A_ID).forEach((k) => p.prefs.delete(k)); roomDraft(room, A_ID, 5).edit({ text: '쓰던 글', files: [] }); await room.drafts.flush();
  p.expired(room.conn.token); await room.expire(); await settle(); await p.login(room);
  const draft = roomDraft(room, A_ID, 5); await draft.load(); assert.deepEqual([p.seen(A_ID), draft.snapshot().text], [NONE, '쓰던 글']);
});

test('다른 사람이 로그인하는 도중 어느 저장이 실패해도 앞사람 것이 보이지 않고, 다음에 켜면 평소 자리에 남지 않음', async () => {
  const server = await newServer(A, B);
  for (const from of ['잠겨 있음', '못 잠금', '만료를 모름']) {
    const p0 = await ready(server); if (from === '못 잠금') p0.hook = (op, where, key) => { if (op === 'set' && key === 'own-prefs') throw new Error('실패'); };
    p0.expired(tokenOf(p0)); if (from !== '만료를 모름') { await p0.start().restore(); await settle(); } p0.hook = null;
    await everyFailure(server, p0.snap(), false, async (p) => { const room = p.start(); let then; room.on('user', (u) => { if (u) then = [p.seen(u.id), room.bookmarks.refs()]; }); await p.login(room, B); return { then }; }, async (p, { then }, why) => {
      if (then) assert.deepEqual(then, [NONE, []], `보임: ${from}: ${why}`);
      const next = await p.boot(); if (next.user?.id !== B_ID) await p.login(next, B);
      assert.deepEqual([p.seen(A_ID), p.seen(B_ID)], [NONE, NONE], `${from}: ${why}`);
    });
  }
});

test('계정 목록에 있는 사람의 만료를 모른 채 새 사람이 로그인하는 도중 어느 저장이 한 번 실패해도 그 사람의 것이 남고 새 사람에게 보이지 않음. 내내 잠글 수 없어도 지우지 않고 다음에 이어서 잠금', async () => {
  const server = await newServer(A, B, C), was = await ready(server, { pair: true }); was.expired(tokenOf(was));
  await everyFailure(server, was.snap(), false, async (p) => { const room = p.start(); await p.login(room, C); return { room }; }, async (p, { room }, why) => {
    if (room?.user) assert.deepEqual([p.seen(C_ID), p.seen(B_ID)], [NONE, ALL], why);
    let next = await p.boot(); if (next.user) await next.park(); await p.login(next); assert.deepEqual([p.seen(A_ID), p.seen(B_ID)], [ALL, ALL], why);
  });
  for (const how of ['내내', '만료 때 못 잠그고 그때 또 한 번']) {
    const p = phone(server, was.snap()); let room = p.start(), once = false; const stop = (op, where, key) => { if (op === 'set' && key === 'own-prefs') throw new Error('실패'); };
    p.hook = stop; if (how !== '내내') { server.sessions.set(tokenOf(was), A_ID); await room.restore(); p.expired(room.conn.token); await room.expire(); await settle(); p.hook = (...x) => { if (!once) try { stop(...x); } catch (e) { once = true; throw e; } }; }
    await p.login(room, C); assert.deepEqual([p.seen(A_ID), p.locked(A_ID), p.seen(B_ID), p.seen(C_ID), room.remembered], [ALL, false, ALL, NONE, true], how); p.hook = null;
    room = await p.boot(); assert.deepEqual([p.seen(A_ID), p.locked(A_ID), p.seen(C_ID)], [NONE, true, NONE], how); await room.park(); await p.login(room); assert.deepEqual(p.seen(A_ID), ALL, how);
  }
});

test('저장하지 못한 로그인이 만료되면 본인에게는 남고, 다른 사람이 로그인하면 지움', async () => {
  const server = await newServer(A, B);
  for (const who of [A, B]) {
    const p = phone(server); p.hook = (op, where) => { if (where === 'secure' && op !== 'remove') throw new Error('잠김'); };
    const room = p.start(); await p.login(room); p.put(A_ID); p.expired(room.conn.token); await room.expire(); await settle(); p.hook = null; assert.deepEqual(p.seen(A_ID), ALL);
    const next = await p.boot(); assert.deepEqual(p.seen(A_ID), ALL, '켜기만 해서는 지우지 않음');
    await p.login(next, who); assert.deepEqual([p.seen(A_ID), p.seen(B_ID)], [who === A ? ALL : NONE, NONE], who);
    assert.doesNotMatch(p.prefs.get('prefOwners'), /@|example/, '이메일을 평문으로 적지 않음');
  }
});

test('백업으로 새 폰에 옮기면(기기 보관소는 비고 앱 설정은 따라옴) 누가 먼저 로그인하든 다른 계정의 북마크와 못 올린 설정이 남아 돌아옴', async () => {
  const server = await newServer(A, B, C), was = await ready(server, { pair: true });
  // 옛 폰에서 저장하지 못한 채 한 번 로그인했어도, 저장된 줄로 다시 켰으면 같음
  const again = phone(server, was.snap()); again.hook = (op, where) => { if (where === 'secure') throw new Error('잠김'); }; const one = again.start(); await again.login(one, B); one.conn.disconnect();
  again.hook = (op, where, key) => { if (op === 'set' && key === 'session') throw new Error('못 씀'); }; assert.equal((await again.boot()).user?.id, A_ID); again.hook = null; // 이어 가며 다시 적지 못해도 저장된 줄은 있음
  for (const from of [was, again]) for (const first of [A, C]) {
    const p = phone(server, { ...from.snap(), secure: [] }), room = await p.boot(); await p.login(room, first); assert.deepEqual([p.seen(A_ID), p.seen(B_ID), p.seen(C_ID)], [ALL, ALL, NONE], first);
    await room.park(); await p.login(room, B); assert.deepEqual([p.seen(B_ID), JSON.parse(p.prefs.get(`shared.${B_ID}`)), room.bookmarks.has(8, 12)], [ALL, GROUPS, true], first);
  }
});

test('저장하지 못한 로그인 뒤에 저장까지 됐으면, 그 계정을 새 폰에 옮겨도 남음', async () => {
  const server = await newServer(A, B), p = phone(server); p.hook = (op, where) => { if (where === 'secure') throw new Error('잠김'); };
  let room = p.start(); await p.login(room); p.put(A_ID); room.conn.disconnect(); p.hook = null; room = await p.boot(); await p.login(room); assert.equal(room.remembered, true);
  const q = phone(server, { ...p.snap(), secure: [] }); await q.login(await q.boot(), B); assert.deepEqual([q.seen(A_ID), q.seen(B_ID)], [ALL, NONE]);
});

test('두 로그인이 겹치면 나중 사람의 저장된 로그인이 남고, 계정 목록에 있던 사람이면 북마크도 남음', async () => {
  const server = await newServer(A, B, C);
  const gate = (p, when) => { let go, came; const wait = new Promise((r) => { go = r; }), at = new Promise((r) => { came = r; }); let armed = true; p.hook = (...x) => { if (armed && when(...x)) { armed = false; came(); return wait; } }; return { go, at }; };
  const quiet = (job) => job.catch(() => {});
  { // 앞사람을 치우는 사이(목록에 없던 사람이라 앞서 남긴 것은 지우는 것이 맞음)
    const p0 = await ready(server); p0.expired(tokenOf(p0)); await p0.start().restore(); await settle(); const p = phone(server, p0.snap()), room = p.start();
    const { go, at } = gate(p, (op, where, key) => op === 'get' && key === 'held' && slot(p, 'session')?.email === B);
    const one = quiet(p.login(room, B)); await at; const two = quiet(p.login(room)); await settle(200); go(); await one; await two; await settle(40);
    assert.deepEqual([room.user?.email, slot(p, 'session')?.email, p.prefs.get('loggedOut') ?? null], [A, A, null], '앞사람');
    p.put(A_ID); const next = await p.boot(); assert.deepEqual([next.user?.id, p.seen(A_ID)], [A_ID, ALL]);
  }
  { // 잠그지 못한 것을 다시 잠그는 사이
    const p0 = await ready(server, { pair: true }); p0.hook = (op, where, key) => { if (op === 'set' && key === 'own-prefs') throw new Error('실패'); };
    p0.expired(tokenOf(p0)); await p0.start().restore(); await settle(); p0.hook = null; const p = phone(server, p0.snap()), room = p.start(); assert.deepEqual(p.seen(A_ID), ALL);
    const { go, at } = gate(p, (op, where, key) => op === 'set' && key === 'own-prefs');
    const one = quiet(p.login(room, C)); await at; const two = quiet(p.login(room)); await settle(200); go(); await one; await two; await settle(40);
    assert.deepEqual([room.user?.email, slot(p, 'session')?.email, p.seen(A_ID)], [A, A, ALL], '다시 잠금');
  }
});

test('남긴 글이 없어 열쇠 없이 목록에만 있는 사람이, 저장하지 못한 로그인에서 넣은 북마크도 켜기만 해서는 사라지지 않음', async () => {
  const server = await newServer(A, B), p = phone(server); let room = p.start(); await p.login(room, B); await room.park(); await p.login(room); p.expired(room.conn.token); await room.expire(); await settle();
  assert.deepEqual([slot(p, 'held').length, slot(p, 'held')[0].storeKey], [1, undefined]);
  p.hook = (op, where) => { if (where === 'secure') throw new Error('잠김'); }; await p.login(room); p.put(A_ID); p.expired(room.conn.token); await room.expire(); await settle(); p.hook = null;
  room = await p.boot(); assert.deepEqual(p.seen(A_ID), ALL); await p.login(room); assert.deepEqual([room.remembered, p.seen(A_ID)], [true, ALL]);
});

test('보관소를 읽지 못해 누가 있었는지 모르면 지우지 않고, 다음에 다른 사람이 로그인할 때 지움', async () => {
  const server = await newServer(A, B), p = phone(server); p.hook = (op, where) => { if (where === 'secure' && op !== 'remove') throw new Error('잠김'); };
  const room = p.start(); await p.login(room); p.put(A_ID); p.expired(room.conn.token); await room.expire(); await settle();
  await p.login(room, B); assert.deepEqual([p.seen(A_ID), p.seen(B_ID), room.bookmarks.refs()], [ALL, NONE, []]);
  p.hook = null; await p.login(await p.boot(), B); assert.deepEqual(p.seen(A_ID), NONE);
});

test('번호가 같은 다른 사람에게는, 보관소를 못 읽는 실행에서 로그인해도 앞사람 것이 보이지 않음. 1.0.97 에서 올라와 한 번 켠 뒤에도 같음', async () => {
  const server = await newServer(A, B);
  for (const old of [false, true]) for (const at of ['지금 계정', '세워 둔 계정']) {
    const p0 = await ready(server, { pair: true }), id = at === '지금 계정' ? A_ID : B_ID;
    if (old) { p0.prefs.delete('prefOwners'); server.down = true; await p0.boot(); server.down = false; } // 닿지 못한 채 켜기만 했어도
    const other = await newServer(...(id === A_ID ? ['new@example.com'] : [C, 'new@example.com'])); // 서버를 되돌려 번호가 다시 쓰임
    await everyFailure(other, p0.snap(), false, async (p) => {
      const { hook } = p; p.hook = (...x) => { if (x[0] === 'get' && x[1] === 'secure') throw new Error('잠김'); hook(...x); };
      const room = p.start(); let then; room.on('user', (u) => { if (u) then = [u.id, p.seen(id), room.bookmarks.refs()]; }); await p.login(room, 'new@example.com'); return { then };
    }, async (p, { then }, why) => { if (then) assert.deepEqual(then, [id, NONE, []], `${old} ${at}: ${why}`); });
  }
});

test('번호만 같은 다른 사람의 북마크를, 앞사람이 잠가 둔 줄에 섞지 않음', async () => {
  const server = await newServer(A), p = await ready(server); p.expired(tokenOf(p)); await p.start().restore(); await settle(); assert.ok(p.locked(A_ID));
  const other = await newServer('new@example.com'), q = phone(other, p.snap()); q.hook = (op, where) => { if (op === 'get' && where === 'secure') throw new Error('잠김'); };
  const room = q.start(); await q.login(room, 'new@example.com'); q.put(A_ID, { marks: [{ roomId: 9, messageId: 99, threadId: null }], shared: null, places: null }); room.conn.disconnect(); q.hook = null;
  const back = phone(server, q.snap()), next = await back.boot(); await back.login(next); assert.deepEqual(back.seen(A_ID), ALL);
});

test('못 올린 설정은 설정마다 합침: 지금 못 올린 설정은 지금 것, 나머지는 잠가 둔 것', async () => {
  const server = await newServer(A), p = await ready(server);
  p.put(A_ID, { shared: { ...GROUPS, values: { ...GROUPS.values, theme: { mode: 'light' }, favoritePeople: [2] }, dirty: { ...GROUPS.dirty, favoritePeople: 'old' }, was: { chatGroups: [], favoritePeople: [] } } });
  p.expired(tokenOf(p)); await p.start().restore(); await settle();
  p.hook = (op, where) => { if (op === 'get' && where === 'secure') throw new Error('잠김'); }; const room = p.start(); await p.login(room); assert.deepEqual(p.seen(A_ID), NONE);
  p.prefs.set(`shared.${A_ID}`, JSON.stringify({ values: { chatGroups: [], theme: { mode: 'dark' }, favoritePeople: [3] }, dirty: { theme: '', favoritePeople: 'new' }, picked: { theme: 9 }, sent: {}, was: { favoritePeople: [] } })); room.conn.disconnect(); p.hook = null;
  const next = await p.boot(); await p.login(next);
  assert.deepEqual(JSON.parse(p.prefs.get(`shared.${A_ID}`)), {
    values: { chatGroups: [G], theme: { mode: 'dark' }, favoritePeople: [3] }, dirty: { theme: '', favoritePeople: 'new', chatGroups: GROUPS.dirty.chatGroups },
    picked: { theme: 9 }, sent: GROUPS.sent, was: { favoritePeople: [], chatGroups: [] },
  });
});

test('1.0.97 이 남긴 폰(주인 표시 없음, 못 올린 설정이 이름 목록)도 만료 도중 어느 저장이 실패하든 잃지 않음', async () => {
  const server = await newServer(A, B), was = await ready(server, { pair: true });
  was.prefs.delete('prefOwners'); was.prefs.delete(`roomPlaces:${HOST}#${A_ID}`);
  was.prefs.set(`shared.${A_ID}`, JSON.stringify({ values: GROUPS.values, dirty: ['chatGroups'] }));
  const live = phone(server, was.snap()), now = await live.boot(); assert.deepEqual([now.user?.id, live.seen(A_ID)[0], live.seen(B_ID)], [A_ID, [11, 12], ALL], '로그인이 살아 있으면 그대로'); now.conn.disconnect();
  await everyFailure(server, was.snap(), false, async (p) => { p.expired(tokenOf(p)); await p.start().restore(); }, async (p, _, why) => {
    const room = await p.boot(); await p.login(room); assert.deepEqual([p.seen(A_ID)[0], JSON.parse(p.prefs.get(`shared.${A_ID}`)).values, p.seen(B_ID)], [[11, 12], GROUPS.values, ALL], why);
  });
});

test('스스로 로그아웃하거나 내보내지면 주인 표시와 돌려놓은 번호까지 모두 지움', async () => {
  const server = await newServer(A);
  for (const how of ['logout', 'device_removed', 'disabled', 'account_deleted']) {
    const p = await ready(server), room = await p.boot(); assert.deepEqual(p.seen(A_ID), ALL);
    if (how === 'logout') await room.logout(); else await room.expire(how);
    await settle(); assert.deepEqual([p.seen(A_ID), p.locked(A_ID), [...p.prefs.keys()].filter((k) => !['lastEmail', `installTag:${HOST}`].includes(k))], [NONE, false, []], how);
  }
});

test('저장된 로그인이 있는 사람이 보관소를 못 읽는 실행에서 다시 로그인해도, 저장됐다는 주인 표시를 낮추지 않음', async () => {
  const server = await newServer(A, B), p = await ready(server), owner = (id) => JSON.parse(p.prefs.get('prefOwners'))[`${HOST}#${id}`];
  const saved = owner(A_ID); assert.doesNotMatch(saved, / unsaved$/);
  p.hook = (op, where) => { if (op === 'get' && where === 'secure') throw new Error('잠김'); };
  const room = p.start(); await p.login(room);
  assert.deepEqual([room.remembered, p.secure.has('session'), owner(A_ID)], [false, true, saved]);
  room.conn.disconnect(); await p.login(p.start(), B); p.hook = null;
  assert.match(owner(B_ID), /^[0-9a-f]+$/, '두 번째 실행에서는 저장해요');
});

test('저장소가 가득 차 적지 못한 북마크: 한 번 알리고 이번 실행 동안 보임. 만료되면 함께 잠갔다가 돌려놓고, 로그아웃하면 메모리에도 남지 않음', async () => {
  const server = await newServer(A), p = phone(server), room = p.start(), notices = [], marks = () => room.bookmarks.refs().map((r) => r.messageId);
  const full = (on) => { p.hook = on ? (op, where, name, v) => { if (op === 'set' && where === 'prefs' && name.startsWith('bookmarks:') && v) throw new Error('가득 참'); } : null; };
  room.on('notice', (...x) => notices.push(x));
  await p.login(room); full(true);
  await room.bookmarks.set(7, 11, true); await settle();
  assert.deepEqual([marks(), p.seen(A_ID)[0], notices], [[11], [], [['저장하지 못했어요.', 'bad']]]);
  p.expired(room.conn.token); await room.expire(); await settle(); full(false);
  await p.login(room);
  assert.deepEqual([marks(), p.seen(A_ID)[0], p.locked(A_ID)], [[11], [11], false], '저장소에 없던 것도 만료 때 잠가 두었다 돌려놓음');
  await room.logout(); await p.login(room); full(true);
  await room.bookmarks.set(7, 12, true); await settle();
  assert.deepEqual([marks(), p.seen(A_ID)[0], notices.length], [[12], [], 2]);
  await room.logout(); full(false); await p.login(room);
  assert.deepEqual(marks(), []);
});

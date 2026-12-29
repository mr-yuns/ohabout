// 열쇠 맞추기는 채널이 많아도 앱을 멈추지 않게 쉬어 가며 셈해요(core/keys.mjs #rest). 쉬는 사이에 무슨 일이 끼어들어도 결과는 한 번에 셈한 것과 같아야 해요.
// sliceMs 를 음수로 두면 계산 하나마다 쉬어서, 쉬는 자리마다 일을 하나씩 끼워 볼 수 있어요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as e2ee from '../core/e2ee.mjs';
import * as account from '../core/account.mjs';
import { KeyVault } from '../core/keys.mjs';
import { Content } from '../core/content.mjs';
import { N, OLD, memory, world } from './support/accountWorld.mjs';
import { mix, mixWorld } from './support/joinMix.mjs';

const EACH = -1, ONCE = Infinity; // 계산마다 쉼 · 한 번도 쉬지 않음(예전처럼)
const hex = (x) => Buffer.from(x).toString('hex');
// 쉴 때마다 부릅니다(1부터). 쉰 뒤 계정이 바뀌었는지 보기 바로 앞이에요
function onRest(vault, fn) {
  let at = 0, n = 0;
  Object.defineProperty(vault, 'restedAt', { configurable: true, get: () => at, set(x) { at = x; n += 1; fn?.(n); } });
  return () => n;
}

const newPerson = () => ({ ...e2ee.generateKeyPair(), ...e2ee.generateSignKeyPair() });

// 채널 50개. kept: 이 기기가 기억하는 사람 수(앱을 켠 뒤 첫 맞추기에서 그 열쇠의 모양을 다시 봐요)
for (const kept of [0, 200]) test(`채널이 많아도 맞추는 동안 앱이 이어서 멈추지 않는다${kept ? '(전에 쓰던 기기, 기억하는 사람 200명)' : ''}`, async () => {
  const me = { userId: 1, ...newPerson() }, giver = { userId: 2, ...newPerson() }, rooms = [];
  for (let roomId = 1; roomId <= 50; roomId += 1) {
    const wrapped = e2ee.sealKey(e2ee.newKey(), me.publicKey, e2ee.keyContext.room(roomId, 1));
    const text = e2ee.grantMessage.user({ kind: 'room', targetId: roomId, version: 1, userId: 1, publicKey: me.publicKey, by: 2, prev: 0, proof: '', wrapped });
    rooms.push({ roomId, version: 1, stale: false, spaceId: 1, joined: true, members: [1, 2], keys: [{ version: 1, wrapped, by: 2, sig: e2ee.sign(giver.signKey, text), prev: 0, proof: '' }] });
  }
  const bundle = { publicKey: giver.publicKey, signPublicKey: giver.signPublicKey };
  const answer = JSON.stringify({ spaces: [], rooms, requests: [], peopleNeeded: { 2: bundle }, trust: null, pins: null });
  const once = async () => {
    // 사람은 잴 때마다 새로: 한 번 본 열쇠는 앱이 켜져 있는 동안 다시 보지 않아요
    const keys = Object.fromEntries(Array.from({ length: kept }, (_, i) => { const p = newPerson(); return [100 + i, [p.publicKey, p.signPublicKey]]; }));
    const local = { load: async () => (kept ? { publicKey: me.publicKey, pins: { version: 0, fp: {}, keys } } : null), save: async () => {} };
    const vault = new KeyVault({ delayMs: 1e6, jitterMs: 0, lookMs: 1e6, api: async (method, path, body) => {
      await new Promise((r) => { setTimeout(r, 1); });
      return method === 'GET' ? (path.startsWith('/api/keys?') ? JSON.parse(answer) : {}) : { version: (body?.base ?? 0) + 1 };
    } });
    vault.open({ ...me, privateKey: me.privateKey.slice(), signKey: me.signKey.slice(), local });
    let on = true, last = performance.now(), longest = 0;
    const tick = () => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; if (on) setImmediate(tick); };
    setImmediate(tick);
    const from = performance.now();
    await vault.sync();
    const all = performance.now() - from;
    on = false;
    assert.equal([...vault.roomKeys.values()].filter((have) => have.has(1)).length, rooms.length);
    assert.ok(vault.pinKeys.size >= kept);
    vault.lock();
    return longest / all;
  };
  // 다른 일로 바쁜 컴퓨터에서도 맞도록 시간 그대로가 아니라 "전체 가운데 가장 긴 한 덩어리"를, 여러 번 가운데 가장 나은 것으로 봐요(예전에는 거의 전부가 한 덩어리였어요)
  let best = 1;
  for (let i = 0; i < 6 && best > 0.3; i += 1) best = Math.min(best, await once());
  assert.ok(best <= 0.3, `가장 긴 덩어리가 전체의 ${Math.round(best * 100)}%`);
});

test('미리 푸는 사이에 로그아웃하면 아직 받아들이지 않은 채널 열쇠도 메모리에서 지운다', async (t) => {
  const me = { userId: 1, ...newPerson() }, giver = { userId: 2, ...newPerson() }, rooms = [], made = new Set();
  for (let roomId = 1; roomId <= 20; roomId += 1) {
    const key = e2ee.newKey(); made.add(hex(key));
    const wrapped = e2ee.sealKey(key, me.publicKey, e2ee.keyContext.room(roomId, 1));
    const text = e2ee.grantMessage.user({ kind: 'room', targetId: roomId, version: 1, userId: 1, publicKey: me.publicKey, by: 2, prev: 0, proof: '', wrapped });
    rooms.push({ roomId, version: 1, stale: false, spaceId: 1, joined: true, members: [1, 2], keys: [{ version: 1, wrapped, by: 2, sig: e2ee.sign(giver.signKey, text), prev: 0, proof: '' }] });
  }
  const vault = new KeyVault({ delayMs: 1e6, jitterMs: 0, lookMs: 1e6, sliceMs: EACH, api: async () => ({ spaces: [], rooms, requests: [], peopleNeeded: { 2: { publicKey: giver.publicKey, signPublicKey: giver.signPublicKey } }, trust: null, pins: null }) });
  vault.open({ ...me, privateKey: me.privateKey.slice(), signKey: me.signKey.slice() });
  const wiped = new Set(), fill = Uint8Array.prototype.fill;
  onRest(vault, (n) => {
    if (n !== 30) return;
    assert.equal(vault.roomKeys.size, 0, '아직 받아들이기 전');
    t.mock.method(Uint8Array.prototype, 'fill', function (...x) { if (x[0] === 0 && made.has(hex(this))) wiped.add(hex(this)); return fill.apply(this, x); });
    vault.lock();
    t.mock.restoreAll();
  });
  await vault.sync();
  assert.ok(wiped.size >= 10, `지운 채널 열쇠 ${wiped.size}`);
  assert.equal(vault.roomKeys.size, 0);
});

// 네 사람의 채널들. 만든 사람(me)의 앱 하나가 받을 것·바꿀 것·건넬 것을 모두 가진 때를 적어 두고, 볼 때마다 그때로 되돌려요.
const TABLES = ['users', 'spaces', 'space_members', 'space_keys', 'rooms', 'members', 'room_keys', 'room_open_keys', 'key_requests', 'key_trust', 'key_pins'];
async function scene(t) {
  const w = await world(t, { publicEmailDomains: [] }), { db } = w, first = [];
  for (const name of ['owner', 'mate', 'third', 'fourth']) first.push(await w.signup(name));
  db.prepare('UPDATE users SET org_admin = 1 WHERE id = ?').run(first[0].user.id);
  const round = async (list, n = 3) => { for (let i = 0; i < n; i += 1) for (const c of list) await c.vault.sync(); };
  await round(first);
  const [a, , c] = first, invite = first.slice(1).map((x) => ({ userId: x.user.id }));
  const make = async (title, more = {}) => (await a.req('POST', '/api/rooms', { title, visibility: 'private', invite, ...more })).room.id;
  const spaceId = (await a.req('POST', '/api/spaces', { name: '팀' })).space.id;
  for (const x of invite) await a.req('POST', `/api/spaces/${spaceId}/members`, x);
  await round(first.slice(0, 3));
  const rooms = { plain: await make('그냥'), open: await make('공개', { visibility: 'public', spaceId, invite: [] }), turn: await make('바꿀 것'), give: await make('건넬 것') };
  for (let i = 0; i < 5; i += 1) await make(`더 ${i}`);
  await round(first.slice(0, 3)); // 넷째 사람은 그동안 꺼져 있어서, 켜면 모두 처음 받아요
  db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(rooms.give);
  await round(first.slice(0, 3));
  // 바꿀 것: 번호를 새로 만들 차례. 건넬 것: 셋째 사람의 2번 줄이 지워져 다시 달라고 함(1번 줄이 남아 있어 묻지 않고 건네요)
  db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(rooms.turn);
  db.prepare('DELETE FROM room_keys WHERE room_id = ? AND user_id = ? AND version = 2').run(rooms.give, c.user.id);
  const people = [];
  for (const x of first) {
    x.off();
    const r = await account.login(x.api, { email: x.email, password: OLD }, N), device = w.device(memory());
    device.token = r.token;
    const keys = { publicKey: r.publicKey, signPublicKey: r.signPublicKey, privateKey: hex(r.privateKey), signKey: hex(r.signKey) };
    people.push({ id: x.user.id, api: device.api, open: (vault) => vault.open({ userId: x.user.id, ...keys, privateKey: new Uint8Array(Buffer.from(keys.privateKey, 'hex')), signKey: new Uint8Array(Buffer.from(keys.signKey, 'hex')) }) });
  }
  const turnOn = (p, sliceMs = ONCE) => {
    const on = { p, calls: [], asks: [], problems: [], cutAt: Infinity }; // cutAt: 이만큼 보낸 뒤로 끊김
    on.vault = new KeyVault({ delayMs: 1e6, jitterMs: 0, lookMs: 0, sliceMs, api: async (...x) => { on.calls.push(`${x[0]} ${x[1]}`); if (on.calls.length > on.cutAt) throw new Error('offline'); return on.p.api(...x); } });
    on.vault.on('ask', (x) => { if (!x.isDefault) on.asks.push(x); }); // 전체 워크스페이스의 물음은 빼요: 이 시험은 가입을 DB 에서 바로 승인해 가입 증명이 없어요
    on.vault.on('problem', (e) => on.problems.push(e));
    p.open(on.vault);
    on.req = (...x) => new Content({ vault: on.vault, api: on.vault.api, resyncGapMs: 0 }).request(...x);
    return on;
  };
  { const on = turnOn(people[2]); await on.vault.sync(); on.vault.lock(); } // 셋째 사람의 앱이 달라고 함
  const tables = TABLES.filter((name) => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
  assert.ok(['rooms', 'members', 'room_keys', 'key_requests', 'key_trust'].every((x) => tables.includes(x)));
  const kept = tables.map((name) => [name, db.prepare(`SELECT * FROM ${name}`).all()]);
  assert.ok(kept.find(([name]) => name === 'key_requests')[1].some((r) => r.target_id === rooms.give && r.user_id === c.user.id));
  const restore = () => {
    db.exec('PRAGMA foreign_keys = OFF; BEGIN');
    for (const [name, rows] of kept) {
      db.exec(`DELETE FROM ${name}`);
      for (const r of rows) { const k = Object.keys(r); db.prepare(`INSERT INTO ${name} (${k.join(',')}) VALUES (${k.map(() => '?').join(',')})`).run(...k.map((x) => r[x])); }
    }
    db.exec('COMMIT; PRAGMA foreign_keys = ON');
  };
  const rowsOf = (room, id) => db.prepare('SELECT version FROM room_keys WHERE room_id = ? AND user_id = ? ORDER BY version').all(room, id).map((r) => r.version);
  const versionOf = (room) => db.prepare('SELECT key_version AS v FROM rooms WHERE id = ?').get(room).v;
  // 앱이 가진 열쇠와 서버에 남은 줄. 새로 만든 열쇠는 돌릴 때마다 다르므로, 동료의 앱이 받은 것과 같은지로 봐요
  const look = async (on, mate) => {
    await mate.vault.sync();
    const theirs = mate.vault.roomKeys;
    return {
      mine: Object.fromEntries([...on.vault.roomKeys].map(([id, have]) => [id, [...have].map(([v, key]) => [v, !theirs.get(id)?.has(v) || hex(theirs.get(id).get(v)) === hex(key)]).sort((x, y) => x[0] - y[0])]).filter(([, have]) => have.length)),
      spaces: Object.fromEntries([...on.vault.spaceKeys].map(([id, have]) => [id, [...have].map(([v, key]) => `${v}:${hex(key)}`).sort()])),
      holders: on.vault.trust?.holders, accepted: Object.fromEntries(Object.entries(on.vault.trust?.acc || {}).map(([tk, have]) => [tk, Object.keys(have).sort()])), left: on.vault.trust?.left,
      rows: Object.values(rooms).map((room) => people.map((p) => rowsOf(room, p.id))), versions: Object.values(rooms).map(versionOf),
      asked: db.prepare('SELECT COUNT(*) AS n FROM key_requests').get().n, asks: on.asks.map((x) => [x.kind, x.targetId, x.userId]), lost: [...on.vault.lost.keys()],
    };
  };
  return { w, db, rooms, people, turnOn, restore, look, rowsOf, versionOf, me: people[0], mate: people[1], third: people[2], fourth: people[3] };
}
// 쉬는 자리가 many 개일 때 볼 자리: 모두 보면 오래 걸려 고르게 count 개
const spots = (many, count) => [...new Set(Array.from({ length: count }, (_, i) => 1 + Math.floor((i * (many - 1)) / (count - 1))))];

test('쉬는 사이에 로그아웃·끊김·다른 계정이 끼어들어도 옛 맞추기는 거기서 멈추고, 다시 맞추면 한 번에 셈한 것과 같다', { timeout: 600e3 }, async (t) => {
  const s = await scene(t), other = s.third;
  const whole = async (sliceMs, p, cutAt = Infinity) => {
    s.restore();
    const on = s.turnOn(p, sliceMs), mate = s.turnOn(s.mate), rests = onRest(on.vault);
    on.cutAt = cutAt;
    await on.vault.sync().catch((e) => { if (cutAt === Infinity) throw e; });
    on.cutAt = Infinity;
    const many = rests();
    await on.vault.sync();
    if (cutAt < Infinity) await on.vault.sync();
    const out = await s.look(on, mate);
    if (cutAt === Infinity) assert.deepEqual(on.problems, []);
    on.vault.lock(); mate.vault.lock();
    return { many, out };
  };
  const theirs = (await whole(ONCE, other)).out;
  for (const who of [s.me, s.fourth]) {
    const want = (await whole(ONCE, who)).out, { many, out } = await whole(EACH, who);
    assert.deepEqual(out, want);
    assert.ok(many > 14, `쉰 횟수 ${many}`);
    // 자료가 비어 있지 않은지: 만든 사람은 새 번호를 만들고 셋째 사람에게 건넸고, 넷째 사람은 처음 받았어요
    if (who === s.me) assert.deepEqual([want.versions[2], want.mine[s.rooms.turn].length, want.rows[3][2]], [2, 2, [1, 2]]);
    else assert.ok(Object.keys(want.mine).length > 7);

    for (const n of spots(many, 14)) for (const how of ['out', 'switch', 'cut']) {
      s.restore();
      const on = s.turnOn(who, EACH), mate = s.turnOn(s.mate), old = on.vault, where = `${who.id} ${how} ${n}/${many}`;
      let stopped = null;
      onRest(old, (i) => {
        if (i !== n) return;
        stopped = on.calls.length;
        if (how === 'cut') on.cutAt = stopped;
        else { on.p = how === 'switch' ? other : who; old.lock(); if (how === 'switch') other.open(old); }
      });
      await old.sync().catch((e) => { if (how !== 'cut') throw e; });
      assert.notEqual(stopped, null, where);
      if (how === 'cut') on.cutAt = Infinity;
      else assert.deepEqual(on.calls.slice(stopped), [], `${where}: 옛 맞추기가 요청을 더 보내지 않음`);
      if (how === 'out') { assert.deepEqual([old.roomKeys.size, old.spaceKeys.size, old.trust], [0, 0, null], where); who.open(old); }
      if (how === 'switch') assert.deepEqual([old.roomKeys.size, old.spaceKeys.size, old.asks.size], [0, 0, 0], `${where}: 옛 계정의 열쇠가 새 계정에 남지 않음`);
      old.sliceMs = ONCE;
      await old.sync();
      await old.sync();
      const got = await s.look(on, mate), like = how === 'switch' ? theirs : how === 'cut' ? (await whole(ONCE, who, stopped)).out : want; // 끊김: 쉬지 않고 셈하다 같은 요청부터 끊긴 것과 같아야 해요
      // 나가기 전에 이미 끝낸 일(새 번호·건넨 줄)은 그대로 남으니, 다른 계정으로 바꿨을 때는 그 계정이 가진 열쇠만 견줘요
      if (how === 'switch') assert.deepEqual([Object.keys(got.mine), got.spaces, got.asks, Object.values(got.mine).flat().every((x) => x[1])], [Object.keys(like.mine), like.spaces, like.asks, true], where);
      else assert.deepEqual(got, like, where);
      old.lock(); mate.vault.lock();
    }
  }
});

test('쉬는 사이에 누가 나가거나 들어오거나 새 번호가 생겨도, 나간 사람에게는 열쇠가 가지 않고 남은 사람은 끊기지 않는다', { timeout: 600e3 }, async (t) => {
  const s = await scene(t), [me, friend, third, fourth] = s.people;
  const acts = {
    // 새 번호를 만들어 잠그는 사이에 그 채널에서 한 사람이 내보내짐
    kick: { out: fourth, run: () => me.api('DELETE', `/api/rooms/${s.rooms.turn}/members/${fourth.id}`), room: 'turn' },
    // 열쇠를 다시 건네는 사이에 받을 사람이 내보내짐
    kickAsker: { out: third, run: () => me.api('DELETE', `/api/rooms/${s.rooms.give}/members/${third.id}`), room: 'give' },
    // 내가 다른 기기에서 나감
    leave: { out: me, run: () => me.api('POST', `/api/rooms/${s.rooms.turn}/leave`), room: 'turn' },
    // 다른 구성원의 앱이 같은 번호를 먼저 만듦
    race: { out: null, run: (mate) => mate.vault.sync(), room: 'turn' },
    // 맞추는 앱으로 사람을 다시 넣음(쓰는 중인 앱과 맞추기가 겹침)
    invite: { out: null, before: () => me.api('DELETE', `/api/rooms/${s.rooms.plain}/members/${fourth.id}`), run: (mate, on) => on.req('POST', `/api/rooms/${s.rooms.plain}/members`, { userId: fourth.id }), room: 'plain' },
  };
  s.restore();
  const dry = s.turnOn(me, EACH), rests = onRest(dry.vault);
  await dry.vault.sync();
  const many = rests();
  dry.vault.lock();
  for (const [name, act] of Object.entries(acts)) for (const n of spots(many, 14)) {
    s.restore();
    await act.before?.();
    const on = s.turnOn(me, EACH), mate = s.turnOn(friend), room = s.rooms[act.room], where = `${name} ${n}/${many}`;
    let doing = null;
    onRest(on.vault, (i) => { if (i >= n && !doing) doing = Promise.resolve(act.run(mate, on)); });
    await on.vault.sync();
    assert.ok(doing, where);
    await doing;
    const left = act.out && s.rowsOf(room, act.out.id).length;
    assert.ok(!act.out || left === 0, `${where}: 나간 사람의 줄이 남지 않음`);
    const apps = [on, mate, ...[third, fourth].map((p) => s.turnOn(p, EACH))];
    for (let i = 0; i < 4; i += 1) for (const x of apps) await x.vault.sync();
    if (act.out) assert.deepEqual(s.rowsOf(room, act.out.id), [], `${where}: 나간 사람에게 새로 가지 않음`);
    const now = s.versionOf(room);
    for (const x of apps) {
      const have = x.vault.roomKeys.get(room);
      if (x.p === act.out) { assert.ok(!have?.size, `${where}: 나간 사람의 앱에 남지 않음`); continue; }
      assert.deepEqual([have?.has(now), hex(have.get(now)) === hex(mate.vault.roomKeys.get(room).get(now)), x.vault.roomState(room)], [true, true, 'ready'], `${where}: ${x.p.id}`);
      // 동료의 앱은 셋째 사람과 열쇠를 주고받은 적이 없어, 내 앱이 건네기 전에 먼저 맞추면 물을 수 있어요(쉬는 것과 상관없음). 건넨 뒤에는 물음이 사라져요
      if (x === on) assert.deepEqual(x.asks, [], `${where}: 묻지 않음`);
      assert.deepEqual(x.vault.pendingAsks().filter((ask) => !ask.isDefault), [], `${where}: 남은 물음 없음`);
    }
    for (const x of apps) x.vault.lock();
  }
});

test('쉬어 가며 여러 번호를 잠가도 가진 열쇠는 지워지지 않는다(Buffer 로 받은 열쇠도)', async (t) => {
  const s = await scene(t);
  s.restore();
  const on = s.turnOn(s.me, EACH);
  await on.vault.sync();
  for (const have of on.vault.roomKeys.values()) for (const [v, key] of have) have.set(v, Buffer.from(key));
  const before = [...on.vault.roomKeys].flatMap(([id, have]) => [...have].map(([v, key]) => [id, v, hex(key)]));
  await s.people[0].api('DELETE', `/api/rooms/${s.rooms.give}/members/${s.people[2].id}`);
  await on.req('POST', `/api/rooms/${s.rooms.give}/members`, { userId: s.people[2].id }); // 가진 번호를 잠가 실어요
  assert.ok(s.rowsOf(s.rooms.give, s.people[2].id).length);
  assert.deepEqual(before.map(([id, v]) => [id, v, hex(on.vault.roomKeys.get(id).get(v))]), before);
  on.vault.lock();
});

test('계산마다 쉬어도 무작위로 섞은 들어오기·나가기의 판정이 같다', { timeout: 600e3 }, async (t) => {
  const s = await mixWorld(t);
  for (const seed of [59, 294, 998, 3023, 7, 11, 19, 23]) {
    for (const p of s.list) p.c.vault.sliceMs = EACH;
    const { bad, log } = await mix(s, seed);
    assert.deepEqual(bad, [], `씨앗 ${seed}: ${log.join(' · ')}`);
  }
});

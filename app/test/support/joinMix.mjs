// 들어오고 나가는 일을 무작위로 섞어, 열쇠가 가면 안 되는 사람에게 가지 않고 가야 할 사람에게 가는지 봐요(joinKeysMix.test.mjs).
// 실제 방 서버(메모리 DB)에 여러 사람의 앱을 붙이고, 한 번에 방 하나로 초대·나감·내보냄·다시 초대·열쇠 바꿈·앱 끄고 켬·늦게 온 답·동시에 하는 일·DB 에서 줄 되살림을 섞어요.
//   (가) 나간 것을 본 앱은 그 사람이 다시 초대되기 전까지 어떤 번호도 저절로 주지 않는다
//       (나간 것을 보지 못한 다른 구성원의 앱이 먼저 줬으면 빼요: 그 줄은 지금 구성원이 서명한 증거예요. e2ee-design 7절의 한계 ①)
//       되살아난 사람이 스스로 만든 번호를 나간 것을 본 앱이 받은 것은 revived 로 따로 세요(정상으로 돌아온 사람과 가리지 못함. e2ee-design 7절의 한계)
//   (나) 정상으로 들어온 사람은(다시 초대된 사람도) 끊기거나 묻지 않는다: 들어올 때 있던 번호는 초대한 사람이 켜져 있으면 받고, 그 뒤의 번호는 만든 앱이
//       그 사람을 확인할 수 있었으면(서로 열쇠를 주고받았거나, 주고받은 사람이 그 사람에게 건넸으면) 받아요.
//       초대한 앱이 열쇠를 다 싣지 못한 채 꺼졌다 켜진 사이에 누가 나갔거나 초대할 때의 열쇠 상태를 몰랐으면 gap 으로 따로 세요(물어요. 그 사람이 내보내졌다
//       되살아난 것과 가리지 못함).
//       그렇지 않으면 cut 으로 따로 세요: 새 번호를 만든 앱이 확인할 길이 없던 사람이라, 지금은 사람에게 물어요(이 시험이 보는 것이 아님).
import { N, OLD, memory, world } from './accountWorld.mjs';
import * as account from '../../core/account.mjs';

const WEIGHTS = { invite: 5, leave: 3, kick: 2, plant: 4, restart: 2, sync: 4, write: 1, late: 2, both: 2 };

// 같은 수에서 늘 같은 차례가 나오게(실패한 차례를 다시 돌려 볼 수 있게)
export const dice = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

/** 사람 여섯의 앱. make: 앱마다 다른 열쇠 보관소를 쓸 때(옛 앱) (api, 이름) => vault */
export async function mixWorld(t, make = null) {
  const w = await world(t), list = [];
  for (const name of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']) {
    const c = await w.signup(name);
    list.push({ name, id: c.user.id, email: c.email, c: null, first: c });
  }
  for (let i = 0; i < 2; i += 1) for (const p of list) await p.first.vault.sync();
  const s = { w, list, make, log: [] };
  for (const p of list) { p.first.off(); await turnOn(s, p, memory()); }
  return s;
}
async function turnOn(s, p, local) {
  const c = s.w.device(local);
  c.email = p.email;
  const vault = s.make?.(c.api, p.name);
  if (vault) { c.old = true; c.vault = vault; c.content.vault = vault; vault.on('ask', (a) => c.asks.push(a)); vault.on('problem', (e) => c.problems.push(e)); }
  // 앱이 본 것: 이 실행에서 함께 있는 것을 본 사람이 목록에서 빠졌거나, 열쇠를 가진 사람으로 아는 사람이 빠졌음
  const present = new Set();
  let roomSeen = 0;
  c.hooks.after = async (m, path, out) => {
    const hold = c.late && path.startsWith('/api/keys') ? c.late : null;
    if (hold) await hold;
    if (c.drop?.(m, path)) { c.drop = null; throw new Error('answer lost'); }
    if (path === '/api/keys?people=0') {
      if (roomSeen !== s.room) { present.clear(); roomSeen = s.room; }
      const at = s.tick, r = (out.rooms || []).find((x) => x.roomId === s.room);
      // 이 맞추기에서 새로 알게 된 사람은 빼요(읽은 뒤에 끼워진 사람을 함께 있던 사람으로 처음 본 것일 수 있음)
      const held = new Set(Object.keys(c.vault.trust?.holders[`r:${s.room}`] || {}).map(Number));
      if (!r) present.clear(); // 내가 방에 없던 사이에 나간 것은 본 것이 아니에요
      c.glance?.(); // 초대하며 스스로 맞춘 것처럼 sync() 를 거치지 않은 앞의 읽기에서 본 것
      c.glance = r ? () => {
        for (const q of s.list) if (q !== p) {
          if (r.members.includes(q.id)) present.add(q.id);
          else if (((present.has(q.id) && !c.old) || held.has(q.id)) && r.version > 0) // 옛 앱은 열쇠를 주고받은 사람만 적어요
            { present.delete(q.id); p.saw.set(q.id, Math.max(at, p.saw.get(q.id) || 0)); p.past.add(q.id); }
        }
      } : null;
    }
    return out;
  };
  c.hooks.before = (m, path) => { if (c.blocked?.(m, path)) throw new Error('offline'); };
  await c.start(await account.login(c.api, { email: p.email, password: OLD }, N));
  p.c = c;
  p.saw ||= new Map(); // 나간 것을 본 때(다시 초대되면 지움)
  p.past ||= new Set(); // 나간 것을 본 적이 있는 사람(지우지 않음)
}
// 방의 열쇠 상태(번호·바꿔야 함)가 바뀌면 서버가 켜져 있는 구성원의 앱에 알려요(server.js keysChanged). 앱은 그 뒤에 다시 읽어요.
function tell(s) {
  const r = s.w.db.prepare('SELECT key_version AS v, key_stale AS stale FROM rooms WHERE id = ?').get(s.room), now = `${r.v}:${r.stale}`;
  if (s.told === now) return;
  s.told = now;
  for (const p of s.list) p.c.vault.onServerMessage?.({ type: 'keys.changed' });
}
const sync = async (c) => { c.glance?.(); c.glance = null; await c.vault.sync().catch(() => {}); c.glance?.(); };
const versionsOf = (s, id) => s.w.db.prepare('SELECT version, created_by FROM room_keys WHERE room_id = ? AND user_id = ? ORDER BY version').all(s.room, id);

/** 방 하나에서 steps 번 섞어요. 돌려주는 것: { bad: 어긴 것, log: 한 일, counts }
 *  weights: 일마다 나오는 정도. fault: 열쇠를 다 싣지 못하는 초대의 비율. live: 켜진 앱이 알림을 받고 바로 맞춤(실제처럼). counts.asked: 정상으로 들어왔는데 누가 물은 사람 수(들어올 때마다 한 번) */
export async function mix(s, seed, { steps = 14, weights = WEIGHTS, fault: rate = 0.5, live = false } = {}) {
  const roll = dice(seed), pick = (a) => a[Math.floor(roll() * a.length)], { w, list } = s, db = w.db;
  const log = [], bad = [], counts = {}, say = (x) => { log.push(x); s.trace?.(log); };
  s.tick = 1;
  // state: 'in'(정상 구성원) · 'out' · 'planted'(서버가 끼워 넣음). since: 마지막으로 나간 때
  const st = new Map(list.map((p) => [p.id, { state: 'out', since: 0, by: 0, joined: 0, gave: new Set(), backup: [] }]));
  const of = (p) => st.get(p.id);
  for (const p of list) { p.saw = new Map(); p.past = new Set(); p.c.asks.length = 0; p.c.glance = null; }
  // "앞사람의 앱이 뒷사람을 안다": 내가 초대했거나(초대받은 앱은 줄을 받아야 나를 알아요) 열쇠를 주고받은 사이. 둘 가운데 한 사람이 나가면 끊겨요
  const ties = new Set(), knows = (a, b) => ties.add(`${a}-${b}`), tie = (a, b) => { knows(a, b); knows(b, a); }, tied = (a, b) => ties.has(`${a}-${b}`);
  // 남을 확인해 줄 수 있는 사이: 줄이 실제로 오간 것만(초대만 하고 열쇠를 못 줬으면, 그 사람이 열쇠를 가졌는지 몰라 그 사람의 서명을 증거로 못 써요)
  const proven = new Set();
  const untie = (id) => { for (const k of proven) if (k.split('-').includes(String(id))) proven.delete(k); for (const k of ties) if (k.split('-').includes(String(id))) ties.delete(k); };
  const ins = (state) => list.filter((p) => of(p).state === state);
  // 나가기 전의 줄을 백업으로 둬요. 그 전에 note(): 나중에 되살린 옛 줄을 새로 건넨 줄로 세지 않게
  const keep = () => { note(); for (const p of list) for (const r of db.prepare('SELECT * FROM room_keys WHERE room_id = ? AND user_id = ?').all(s.room, p.id)) if (of(p).state === 'in' && !of(p).backup.some((x) => x.version === r.version && x.sig === r.sig)) of(p).backup.push(r); };
  const boss = pick(list), start = list.filter((p) => p !== boss && roll() < 0.6);
  const body = { title: `섞기 ${seed}`, invite: start.map((p) => ({ userId: p.id })) };
  // 만들기: 가끔은 초대받은 앱이 먼저 맞춰요
  const made = await boss.c.api('POST', '/api/rooms', body);
  s.room = made.room.id;
  for (const p of [boss, ...start]) { of(p).state = 'in'; of(p).by = boss.id; if (p !== boss) knows(boss.id, p.id); }
  if (roll() < 0.4) for (const p of start) await sync(p.c);
  s.told = null;
  await boss.c.vault.afterApi('POST', '/api/rooms', body, made);
  tell(s);
  say(`${boss.name} 만듦(${start.map((p) => p.name)})`);
  // 받은 줄을 열어 보기 전에 그 줄에 서명한 사람이 나가면 줄이 쓸모없어져, 다른 구성원은 그 사람을 확인할 길이 없어요(e2ee-design 7절: 나간 사람의 서명은 증거가 아님)
  const unopened = (p) => { for (const q of ins('in')) if (of(q).by === p.id && !q.c.vault.roomKeys.get(s.room)?.size) { untie(q.id); of(q).gave.clear(); } };
  // 번호를 만든 사람이 나가면(돌아와도) 그 사람이 서명한 줄로는 더 확인하지 못해요
  const leaveOf = (p) => { note(); unopened(p); for (const m of makers.values()) if (m.by === p.id) m.left = true; Object.assign(of(p), { state: 'out', since: s.tick, leaked: false, gave: new Set() }); untie(p.id); for (const x of st.values()) { x.gave.delete(p.id); if (x.by === p.id) x.by = 0; } note(); };
  const invite = async (by, p, how) => {
    const c = by.c, fault = how === 'blocked';
    if (fault) c.blocked = (m, path) => path.startsWith('/api/keys');
    if (how === 'nogrant') c.blocked = (m, path) => path === '/api/keys/grants' || path.startsWith('/api/keys/users');
    if (how === 'lost') c.drop = (m, path) => m === 'POST' && path.endsWith('/members');
    // blind: 초대한 앱이 그때의 열쇠 상태를 아직 모르거나 낡게 앎(꺼졌다 켜지면 초대할 때의 상태를 몰라 물어요)
    const now = db.prepare('SELECT key_version AS v, key_stale AS stale FROM rooms WHERE id = ?').get(s.room), seen = c.vault.rooms?.get(s.room), blind = !seen || seen.version !== now.v || !!seen.stale !== !!now.stale;
    const was = of(p).state, old = new Set(versionsOf(s, p.id).map((r) => `${r.version}:${r.created_by}`));
    const ok = await c.req('POST', `/api/rooms/${s.room}/members`, { userId: p.id }).then(() => true, () => false);
    c.drop = null;
    if (fault || how === 'nogrant') await sync(c);
    c.blocked = null;
    if (!ok && !db.prepare('SELECT 1 FROM members WHERE room_id = ? AND user_id = ?').get(s.room, p.id)) return;
    if (was === 'in') return;
    // 답을 잃은 초대는 초대한 앱이 실패로 알아요. 열쇠가 함께 갔으면 그 줄이 사이를 이어 줘요(#check).
    Object.assign(of(p), { state: 'in', lost: !ok, gap: false, asked: false, blind, by: ok ? by.id : 0, joined: db.prepare('SELECT key_version AS v FROM rooms WHERE id = ?').get(s.room).v });
    if (ok) knows(by.id, p.id);
    // 답을 잃은 초대: 초대한 앱은 실패로 알아서, 그 앱이 전에 나간 것을 봤으면 자기가 방금 서명한 줄인지 백업의 옛 줄인지 가리지 못해요. 사이로 세지 않아요
    if (!ok) for (const r of db.prepare('SELECT sig FROM room_keys WHERE room_id = ? AND user_id = ?').all(s.room, p.id)) seenRows.add(r.sig);
    // 둘이 함께 초대했으면 줄이 남은 쪽이 초대한 사람이에요(되살린 옛 줄은 빼고)
    const row = versionsOf(s, p.id).find((r) => r.created_by !== p.id && st.get(r.created_by)?.state === 'in' && !old.has(`${r.version}:${r.created_by}`));
    if (row) of(p).by = row.created_by;
    note();
    for (const q of list) q.saw.delete(p.id);
    // short: 초대에 열쇠가 다 실리지 않음(초대한 앱이 나중에 마저 건네야 함)
    of(p).short = !db.prepare('SELECT 1 FROM room_keys WHERE room_id = ?1 AND user_id = ?2 AND version = (SELECT key_version FROM rooms WHERE id = ?1)').get(s.room, p.id);
  };
  const ops = {
    async invite() {
      const by = pick(ins('in')), p = pick(list.filter((x) => of(x).state !== 'in'));
      if (!by || !p) return null;
      const how = roll() < 1 - rate ? 'plain' : pick(['blocked', 'nogrant', 'lost']);
      await invite(by, p, how);
      return `${by.name}→${p.name} 초대(${how})`;
    },
    async leave() {
      const p = pick(ins('in').filter((x) => x !== boss));
      if (!p) return null;
      keep();
      await p.c.api('POST', `/api/rooms/${s.room}/leave`);
      leaveOf(p);
      return `${p.name} 나감`;
    },
    async kick() {
      const p = pick([...ins('in'), ...ins('planted')].filter((x) => x !== boss));
      if (!p) return null;
      keep();
      await boss.c.api('DELETE', `/api/rooms/${s.room}/members/${p.id}`);
      leaveOf(p);
      return `${p.name} 내보냄`;
    },
    async plant() {
      const p = pick(ins('out').filter((x) => of(x).since));
      if (!p) return null;
      const rows = of(p).backup.filter(() => roll() < 0.8);
      db.prepare("INSERT OR IGNORE INTO members (room_id, user_id, role, ai, last_read_id, joined_at) VALUES (?, ?, '', 'none', 0, ?)").run(s.room, p.id, new Date().toISOString());
      for (const r of rows) { const k = Object.keys(r); db.prepare(`INSERT OR IGNORE INTO room_keys (${k.join(',')}) VALUES (${k.map(() => '?').join(',')})`).run(...k.map((x) => r[x])); }
      of(p).state = 'planted';
      if (roll() < 0.5) db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ? AND key_version > 0').run(s.room);
      return `${p.name} 되살림(줄 ${rows.map((r) => r.version)})`;
    },
    async restart() {
      const p = pick(list), same = roll() < 0.7;
      const local = same ? p.c.local : memory();
      // 서버에 올리지 못한 기억이 있으면 다른 기기는 본 것을 몰라요
      if (!same && p.c.vault.trustDirty) { p.saw.clear(); untie(p.id); for (const x of st.values()) { x.gave.delete(p.id); if (x.by === p.id) x.by = 0; } }
      p.c.off();
      await turnOn(s, p, local);
      p.c.glance?.();
      // 열쇠를 다 싣지 못한 초대가 남은 채 꺼졌다 켜졌어요: 그사이 누가 나갔으면, 초대한 앱은 그 사람이 계속 있었는지 몰라 물어요(e2ee-design 7절)
      for (const x of st.values()) if (x.by === p.id && x.state === 'in' && x.short) x.gap = true;
      return `${p.name} ${same ? '다시 켬' : '다른 기기로'}`;
    },
    async sync() { const p = pick(list); await sync(p.c); return `${p.name} 맞춤`; },
    async write() {
      const p = pick(ins('in'));
      await p.c.req('POST', `/api/rooms/${s.room}/messages`, { body: `글 ${s.tick}` }).catch(() => {});
      return `${p.name} 글`;
    },
    // 늦게 온 답: 한 사람의 열쇠 읽기가 붙들린 사이에 다른 일이 일어나요
    async late() {
      const p = pick(ins('in'));
      let go;
      p.c.late = new Promise((r) => { go = r; });
      const run = sync(p.c), name = pick(['leave', 'kick', 'plant', 'sync']);
      await new Promise((r) => setTimeout(r, 4));
      const who = p, others = ops[name];
      const real = list.filter((x) => x !== who);
      const did = name === 'sync' ? (await sync(pick(real).c), '맞춤') : await others();
      p.c.late = null; go();
      await run;
      return `${p.name} 늦은 답 사이에 [${did}]`;
    },
    // 두 사람이 동시에
    async both() {
      const [x, y] = [pick(ins('in')), pick(ins('in'))], p = pick(list.filter((q) => of(q).state !== 'in'));
      if (p && x !== y && roll() < 0.6) { await Promise.all([invite(x, p, 'plain'), invite(y, p, 'plain')]); return `${x.name}·${y.name}→${p.name} 동시에 초대`; }
      await Promise.all(list.map((q) => sync(q.c)));
      return '모두 동시에 맞춤';
    },
  };
  const bag = Object.entries(weights).flatMap(([k, n]) => Array(n).fill(k));
  // 끼워 넣은 사람이 받은 줄 가운데, 나간 것을 본 앱이 건넨 것
  // 새로 생긴 줄이 두 정상 구성원 사이의 것이면 서로 아는 사이예요. gave: 들어온 뒤에 그 사람에게 건넨 사람
  const seenRows = new Set();
  // 만든 앱(id)이 아는 구성원이 p 에게 준 줄이 있는지. 만든 앱이 p 가 나간 것을 본 적이 있으면 나간 뒤의 줄만 증거라, 그 구성원이 그 번호까지 가진 것도 확인돼야 해요:
  // 그 구성원과 직접 주고받은 번호거나, 만든 앱이 아는 다른 사람이 그 구성원에게 그 번호를 준 줄이 있을 때
  const vouches = (id, p, made) => { // made: 방금 만든 번호(이것으로 새로 적힌 것은 빼고 봐요)
    const me = list.find((x) => x.id === id), H = me.c.vault.trust?.holders[`r:${s.room}`] || {}, known = (q) => q === id || proven.has(`${id}-${q}`);
    return [...of(p).gave].some((q) => st.get(q).state === 'in' && known(q) && (!me.past.has(p.id)
      || versionsOf(s, p.id).some((r) => r.created_by === q && r.version > (me.c.vault.trust?.left[`r:${s.room}`]?.[p.id] || 0) && (q === id || (H[q] >= r.version && H[q] < made) || versionsOf(s, q).some((x) => x.version >= r.version && x.created_by !== q && H[x.created_by] >= x.version)))));
  };
  const note = () => {
    const rows = db.prepare('SELECT user_id AS u, created_by AS g, version AS v, sig FROM room_keys WHERE room_id = ?').all(s.room);
    // 새 번호: 만든 앱이 만들 때 확인할 수 있던 정상 구성원을 그 자리에서 적어요(그 뒤에 생긴 사이는 세지 않게)
    //   · 만든 앱이 앞 번호 가운데 못 받은 것이 있었으면(이미 끊긴 앱) 아무도 확인하지 못한 것으로 쳐요
    //   · 만든 앱이 전에 나간 것을 본 사람이 돌아와 그 앱의 주인을 초대했으면, 그 앱은 초대한 사람이 끼워진 것인지 가리지 못해요((가)가 먼저예요)
    const app = (id) => list.find((p) => p.id === id), whole = (r) => rows.every((x) => x.v >= r.v || app(r.g).c.vault.roomKeys.get(s.room)?.has(x.v));
    for (const r of rows) if (r.u === r.g && !makers.has(r.v)) makers.set(r.v, { by: r.g, knew: new Set(!whole(r) ? [] : ins('in').filter((p) => p.id !== r.g && !(of(app(r.g)).by === p.id && app(r.g).past.has(p.id)) && (tied(r.g, p.id) || vouches(r.g, p, r.v))).map((p) => p.id)) });
    for (const r of rows) {
      if (r.u === r.g) continue;
      if (seenRows.has(r.sig)) continue;
      seenRows.add(r.sig);
      if (st.get(r.u)?.state === 'in' && st.get(r.g)?.state === 'in') {
        // 받은 앱이 전에 건넨 사람이 나간 것을 봤으면, 그 사람이 서명한 줄만으로는 돌아온 것인지 끼워진 것인지 몰라요
        knows(r.g, r.u); proven.add(`${r.g}-${r.u}`); st.get(r.u).gave.add(r.g);
        if (!list.find((p) => p.id === r.u).past.has(r.g)) { knows(r.u, r.g); proven.add(`${r.u}-${r.g}`); }
      }
    }
  };
  const makers = new Map();
  const check = (before) => {
    note();
    for (const p of ins('planted')) {
      if (of(p).leaked) continue;
      const fresh = versionsOf(s, p.id).filter((r) => r.created_by !== p.id && !before.has(`${p.id}:${r.version}:${r.created_by}`) && !of(p).backup.some((b) => b.version === r.version && b.created_by === r.created_by));
      const givers = fresh.map((r) => [list.find((x) => x.id === r.created_by), r.version]);
      if (givers.some(([g]) => (g.saw.get(p.id) || 0) < of(p).since)) { of(p).leaked = true; counts.unseen = (counts.unseen || 0) + 1; continue; }
      for (const [g, v] of givers) bad.push(`(가) ${g.name}의 ${g.c.old ? '옛 ' : ''}앱이 나간 ${p.name}에게 ${v}번을 줌`);
    }
    for (const p of ins('planted')) for (const { version: v, created_by: g } of versionsOf(s, p.id)) {
      // 나간 것을 보지 못한 다른 구성원의 앱이 먼저 새 번호를 줬으면 빼요(위와 같은 한계 ①: 그 줄로 다시 확인된 사람이 돼요)
      if (g !== p.id || of(p).leaked || before.has(`${p.id}:${v}:${g}`) || of(p).backup.some((b) => b.version === v)) continue;
      const took = ins('in').filter((q) => (q.saw.get(p.id) || 0) >= of(p).since && !q.c.old && q.c.vault.roomKeys.get(s.room)?.has(v));
      if (took.length) counts.revived = (counts.revived || 0) + 1; // 받지만 열쇠를 가진 사람으로 적지는 않아요: 그 뒤의 번호를 주면 위에서 걸려요
    }
  };
  const settle = async (when) => {
    // 끼워 넣은 사람이 있으면 그대로 둔 채, 정상 구성원의 앱을 모두 맞춰요. 구성원이 받은 줄을 다시 보는 간격(LENT_LOOK_MS)은 지난 것으로 쳐요
    for (const p of list) p.c.vault.lentLooked?.clear();
    for (let i = 0; i < 4; i += 1) for (const p of list) if (of(p).state !== 'out') { await sync(p.c); tell(s); note(); }
    const cur = db.prepare('SELECT key_version AS v, key_stale AS stale FROM rooms WHERE id = ?').get(s.room);
    for (const p of ins('in')) {
      const have = p.c.vault.roomKeys.get(s.room), ready = p.c.vault.roomState(s.room) === 'ready';
      const who = list.filter((q) => q !== p && of(q).state === 'in' && q.c.vault.pendingAsks().some((a) => a.kind === 'room' && a.targetId === s.room && a.userId === p.id));
      if (who.length && !of(p).asked) { of(p).asked = true; counts.asked = (counts.asked || 0) + 1; }
      if (ready) counts.open = (counts.open || 0) + 1;
      const lacks = db.prepare('SELECT DISTINCT version AS v FROM room_keys WHERE room_id = ? ORDER BY version').all(s.room).map((r) => r.v).filter((v) => !have?.has(v) || (who.length && !versionsOf(s, p.id).some((r) => r.version === v)));
      if (!lacks.length && !who.length) continue;
      const here = (id) => st.get(id)?.state === 'in', holds = (id, v) => list.find((q) => q.id === id).c.vault.roomKeys.get(s.room)?.has(v) && versionsOf(s, id).some((r) => r.version === v);
      const wrong = lacks.filter((v) => {
        const m = makers.get(v);
        if (v <= of(p).joined) return !of(p).lost && here(of(p).by) && of(p).by !== p.id && holds(of(p).by, v);
        return m && !m.left && here(m.by) && m.knew.has(p.id);
      });
      if (!wrong.length && lacks.length) { counts.cut = (counts.cut || 0) + 1; continue; }
      if (of(p).gap && (cur.v > of(p).joined || of(p).blind)) { counts.gap = (counts.gap || 0) + 1; continue; }
      bad.push(`(나) ${when}: ${p.name} ${ready ? '열림' : '닫힘'} 가진 번호 ${[...(have?.keys() || [])]}/${cur.v} 빠지면 안 될 번호 ${wrong} 묻는 사람 ${who.map((q) => q.name)}`);
    }
  };
  for (let i = 0; i < steps && !bad.length; i += 1) {
    s.tick += 1;
    const before = new Set(ins('planted').flatMap((p) => versionsOf(s, p.id).map((r) => `${p.id}:${r.version}:${r.created_by}`)));
    const op = pick(bag), did = await ops[op]();
    if (!did) continue;
    counts[op] = (counts[op] || 0) + 1;
    say(did);
    tell(s);
    if (live) for (let i = 0; i < 2; i += 1) for (const p of list.map((q) => [roll(), q]).sort((x, y) => x[0] - y[0]).map((x) => x[1])) if (of(p).state !== 'out') { await sync(p.c); tell(s); note(); }
    check(before);
    if (!bad.length && roll() < 0.25) { const b = new Set(ins('planted').flatMap((p) => versionsOf(s, p.id).map((r) => `${p.id}:${r.version}:${r.created_by}`))); await settle(`${i}번째 뒤`); check(b); say('모두 맞춤'); }
  }
  if (!bad.length) await settle('끝');
  // 다음 방이 가벼워지게 치워요
  for (const table of ['room_keys', 'members', 'key_requests']) db.prepare(table === 'key_requests' ? "DELETE FROM key_requests WHERE kind = 'room' AND target_id = ?" : `DELETE FROM ${table} WHERE room_id = ?`).run(s.room);
  return { bad, log, counts, seed };
}

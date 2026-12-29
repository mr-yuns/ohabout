// 초대 링크를 다른 일과 무작위로 섞어요(inviteKeysMix.test.mjs): 링크 만들기·들어오기·회수, 나감·내보냄·다시 초대, 공개↔비공개, 이전 메시지 보이기, 워크스페이스에서 빠짐, 앱 끄고 켬, 글쓰기.
// 실제 방 서버(메모리 DB)에 다섯 사람의 앱을 붙여요. 보는 것:
//   (가) 구성원이 아닌 사람은 그때 쓴 글의 열쇠를 갖지 못하고, 끝난 링크의 잠근 열쇠는 서버에 남지 않는다
//   (나) 번호가 다 채워진 링크로 들어온 사람은 그 자리에서 읽고, 모두 켜져 맞춘 뒤에는 구성원 모두가 읽는다
//   (다) 링크로 들어온 사람을 아무에게도 묻지 않는다
// 빼는 것(링크와 상관없이 지금도 같은 한계, e2ee-design 7절): 초대한 사람이 다른 구성원의 앱이 확인하기 전에 나갔으면 묻고, 새 번호를 만든 사람이 다른 앱이 받기 전에 나갔으면 그 번호의 글은 읽지 못해요.
import { N, OLD, memory, world } from './accountWorld.mjs';
import { dice } from './joinMix.mjs';
import * as account from '../../core/account.mjs';
import * as e2ee from '../../core/e2ee.mjs';

const NAMES = ['p1', 'p2', 'p3', 'p4', 'p5'];

/** 다섯 사람의 앱. olds: { 이름: 옛 앱의 열쇠 보관소(KeyVault) } */
export async function mixWorld(t, olds = {}) {
  const w = await world(t, { publicEmailDomains: [] }), list = [];
  for (const name of NAMES) { const c = await w.signup(name); list.push({ name, id: c.user.id, email: c.email, old: olds[name], asks: [], problems: [], local: memory(), first: c }); }
  w.db.prepare('UPDATE users SET org_admin = 1 WHERE id = ?').run(list[0].id);
  for (let i = 0; i < 2; i += 1) for (const p of list) await p.first.vault.sync();
  const s = { w, list };
  for (const p of list) { p.first.off(); await turnOn(s, p); }
  return s;
}
async function turnOn(s, p) {
  const c = s.w.device(p.local);
  if (p.old) { const v = new p.old({ api: c.api, delayMs: 1e6, jitterMs: 0 }); c.vault = v; c.content.vault = v; }
  // 전체 워크스페이스의 물음은 빼요(가입을 DB 에서 바로 승인해 가입 증명이 없음)
  c.vault.on('ask', (a) => { if (!a.isDefault) p.asks.push(a); });
  c.vault.on('problem', (e) => p.problems.push(String(e?.code || e?.message || e)));
  await c.start(await account.login(c.api, { email: p.email, password: OLD }, N));
  p.c = c;
}

/** 워크스페이스와 채널 하나에서 steps 번 섞어요. 돌려주는 것: { bad: 어긴 것, log: 한 일, counts } */
export async function mix(s, seed, { steps = 30 } = {}) {
  const { w, list } = s, [boss] = list, roll = dice(seed), pick = (a) => a[Math.floor(roll() * a.length)];
  const all = (sql, ...a) => w.db.prepare(sql).all(...a), one = (sql, ...a) => w.db.prepare(sql).get(...a);
  const bad = [], log = [], counts = {}, count = (k) => { counts[k] = (counts[k] || 0) + 1; };
  for (const p of list) { if (!p.c) await turnOn(s, p); p.asks.length = 0; p.problems.length = 0; }
  const settle = async (n) => { for (let i = 0; i < n; i += 1) for (const p of list) if (p.c) { p.c.vault.lentLooked?.clear(); await p.c.vault.sync().catch(() => {}); } };
  const space = (await boss.c.req('POST', '/api/spaces', { name: `팀 ${seed}` })).space.id;
  for (const p of list.slice(1)) if (roll() < 0.6) await boss.c.req('POST', `/api/spaces/${space}/members`, { userId: p.id });
  await settle(2);
  const room = (await boss.c.req('POST', '/api/rooms', { title: `섞기 ${seed}`, visibility: roll() < 0.3 ? 'public' : 'private', spaceId: space })).room.id;
  const inRoom = (p) => !!one('SELECT 1 FROM members WHERE room_id = ? AND user_id = ?', room, p.id), inSpace = (p) => !!one('SELECT 1 FROM space_members WHERE space_id = ? AND user_id = ?', space, p.id);
  const state = () => one('SELECT key_version AS v, key_stale AS stale, visibility, history_visible AS history FROM rooms WHERE id = ?', room);
  const by = new Map(), makers = new Map(), links = [], known = new Map(list.map((p) => [p.id, new Set()])), said = [];
  // 그 번호를 만든 사람이 그 뒤로 계속 구성원인지(한 번 나갔으면 0 으로 적어 둠)
  const here = (kind, v) => { const p = list.find((q) => q.id === makers.get(`${kind}${v}`)); return !!p && (kind === 'room' ? inRoom : inSpace)(p); };
  // 한 번 나간 사람이 한 초대는 돌아와도 증거가 아니에요(다시 초대받아야 함). 그 전에 다른 구성원의 앱이 확인해 자기 서명으로 건넸으면, 그 사람이 있는 동안 계속 판정해요
  const vouched = (id) => list.find((q) => q.id === one('SELECT created_by AS g FROM room_keys WHERE room_id = ? AND user_id = ? AND created_by != user_id ORDER BY version DESC LIMIT 1', room, id)?.g);
  const remember = () => { for (const p of list) if (p !== boss && !inRoom(p)) for (const [id, l] of by) if (id === p.id || l.by === p) { const next = id !== p.id && vouched(id); if (next && next !== p && inRoom(next)) by.set(id, { ...l, by: next }); else by.delete(id); }
    for (const k of makers.keys()) if (!here(k.startsWith('room') ? 'room' : 'space', k.replace(/\D+/, ''))) makers.set(k, 0);
    for (const p of list) for (const v of p.c?.vault.roomKeys.get(room)?.keys() || []) known.get(p.id).add(v); for (const [kind, id] of [['room', room], ['space', space]]) for (const r of all(`SELECT version AS v, created_by AS g FROM ${kind}_keys WHERE ${kind}_id = ? AND user_id = created_by ORDER BY rowid`, id)) if (!makers.has(`${kind}${r.v}`)) makers.set(`${kind}${r.v}`, r.g); };
  const read = async (p) => (await p.c.req('GET', `/api/rooms/${room}`)).messages.filter((m) => m.kind === 'chat').map((m) => (m.locked ? '?' : m.body));
  const act = async (name, p, fn) => { try { const out = await fn(); log.push(`${name} ${p.name}`); count(name.split(' ')[0]); return out ?? true; } catch (e) { log.push(`${name} ${p.name} ✗${e.code || e.message}`); return null; } };
  const send = (p, method, path, body) => (p.old ? p.c.api(method, path, body) : p.c.req(method, path, body));
  const ops = {
    sync: (p) => act('sync', p, () => p.c.vault.sync()),
    off: (p) => { if (list.filter((x) => x.c).length > 1) { log.push(`off ${p.name}`); count('off'); p.c.off(); p.c = null; } },
    async link(p) {
      const to = pick(list.filter((q) => !inRoom(q)));
      if (!inRoom(p) || !to) return;
      const out = await act(`link →${to.name}`, p, () => send(p, 'POST', `/api/rooms/${room}/invite-links`, { email: to.email, role: '' }));
      if (out) links.push({ id: out.invite.id, token: out.token, by: p, to });
    },
    async enter(p) {
      const l = pick(links.filter((x) => x.to === p && !x.done));
      if (!l || inRoom(p)) return;
      // 묶음이 다 채워져 있는지: 채널의 줄이 줘야 할 번호까지 모두, 밖 사람이면 워크스페이스의 줄도
      const now = state(), pass = one("SELECT * FROM invite_passes WHERE link_id = ? AND kind = 'room'", l.id), from = pass && !now.history ? pass.version : 1;
      const rows = all("SELECT version, created_by AS g FROM invite_keys WHERE link_id = ? AND kind = 'room' AND version >= ?", l.id, from), full = pass && rows.length === now.v - from + 1;
      const makerHere = !!one('SELECT 1 FROM room_keys k JOIN members m ON m.room_id = k.room_id AND m.user_id = k.user_id WHERE k.room_id = ? AND k.version = ? AND k.created_by = k.user_id', room, now.v);
      if (!(await act('enter', p, () => send(p, 'POST', '/api/invite-links/accept', { token: l.token })))) return;
      l.done = true;
      by.set(p.id, l);
      remember();
      if (!full || p.old || (rows.some((r) => r.g !== l.by.id) && !makerHere)) return;
      count('opened');
      const got = await read(p);
      if (got.includes('?')) bad.push(`(나) 바로 열리지 않음 ${p.name}: ${got}`);
    },
    revoke: async (p) => { const l = pick(links.filter((x) => x.by === p && !x.done)); if (l && inRoom(p) && (await act('revoke', p, () => p.c.api('DELETE', `/api/rooms/${room}/invite-links/${l.id}`)))) l.done = true; },
    leave: (p) => inRoom(p) && p !== boss && act('leave', p, () => p.c.api('POST', `/api/rooms/${room}/leave`)),
    kick: (p) => { const q = pick(list); return boss.c && q !== boss && inRoom(q) && act(`kick ${q.name} by`, boss, () => boss.c.api('DELETE', `/api/rooms/${room}/members/${q.id}`)); },
    invite: async (p) => { const q = pick(list); if (inRoom(p) && !inRoom(q) && inSpace(q) && (await act(`invite ${q.name} by`, p, () => p.c.req('POST', `/api/rooms/${room}/members`, { userId: q.id })))) by.set(q.id, { by: p, direct: true }); },
    show: () => boss.c && act('show', boss, () => boss.c.req('PATCH', `/api/rooms/${room}`, { visibility: state().visibility === 'public' ? 'private' : 'public' })),
    history: () => boss.c && act('history', boss, () => boss.c.req('PATCH', `/api/rooms/${room}`, { historyVisible: !state().history })),
    fire: () => { const q = pick(list); return boss.c && q !== boss && inSpace(q) && act(`fire ${q.name} by`, boss, () => boss.c.api('DELETE', `/api/spaces/${space}/members/${q.id}`)); },
    async write(p) {
      if (!inRoom(p) || !(await act('write', p, () => p.c.req('POST', `/api/rooms/${room}/messages`, { body: `글 ${said.length}` })))) return;
      const v = one("SELECT key_version AS v FROM messages WHERE room_id = ? AND kind = 'chat' ORDER BY id DESC LIMIT 1", room).v;
      said.push(v);
      for (const q of list) if (!inRoom(q) && known.get(q.id).has(v)) bad.push(`(가) 구성원이 아닌 ${q.name} 이 ${v}번을 가짐`);
    },
  };
  const bag = Object.entries({ sync: 4, off: 2, link: 8, enter: 16, revoke: 1, leave: 6, kick: 4, invite: 2, show: 1, history: 1, fire: 3, write: 8 }).flatMap(([k, n]) => Array(n).fill(k));
  // steps: 실제로 일어난 일의 수(할 수 없는 일을 고르면 다시 골라요)
  for (let i = 0; log.length < steps && i < steps * 9 && !bad.length; i += 1) {
    const p = pick(list);
    if (!p.c) { if (roll() < 0.5) { await turnOn(s, p); log.push(`on ${p.name}`); } continue; }
    await ops[pick(bag)](p);
    remember();
    const left = all('SELECT p.link_id FROM invite_passes p JOIN room_invite_links l ON l.id = p.link_id WHERE l.room_id = ? AND (l.accepted_at IS NOT NULL OR l.revoked_at IS NOT NULL OR NOT EXISTS (SELECT 1 FROM members m WHERE m.room_id = l.room_id AND m.user_id = l.issued_by))', room);
    if (left.length) bad.push('(가) 끝난 링크의 잠근 열쇠가 남음');
  }
  for (const p of list) if (!p.c) await turnOn(s, p);
  if (!bad.length) await settle(5);
  const sure = (p) => { for (let q = p, n = 0; q !== boss; q = by.get(q.id)?.by, n += 1) if (!q || !inRoom(q) || !by.has(q.id) || n > 9) return false; return true; };
  // 받지 못한 번호 가운데, 다른 앱이 받기 전에 만든 사람이 나가 이제 아무 구성원도 갖지 않은 것이 있는지
  const holders = (kind, v) => all(`SELECT k.user_id AS id FROM ${kind}_keys k WHERE k.${kind}_id = ? AND k.version = ?`, kind === 'room' ? room : space, v).map((r) => r.id).filter((id) => { const p = list.find((q) => q.id === id); return !!p && (kind === 'room' ? inRoom : inSpace)(p); });
  // 씨앗 811 의 모양 하나: 워크스페이스 번호를 만든 사람이 곧 내보내져, 처음부터 있던 사람은 그 번호를 받아들이지 않고 링크로 들어온 사람만 가짐. 서명으로 확인되지 않은 번호라 그 앱이 한 번 물어요
  const onlyEntrants = (kind, ids) => kind === 'space' && !ids.includes(boss.id) && ids.every((id) => by.has(id) && !by.get(id).direct);
  const lost = (kind, userId) => { const has = new Set(all(`SELECT version AS v FROM ${kind}_keys WHERE ${kind}_id = ? AND user_id = ?`, kind === 'room' ? room : space, userId).map((r) => r.v)); return [...makers.keys()].some((k) => k.startsWith(kind) && !has.has(Number(k.slice(kind.length))) && !here(kind, k.slice(kind.length)) && ((ids) => !ids.length || onlyEntrants(kind, ids))(holders(kind, k.slice(kind.length)).filter((id) => id !== userId))); };
  for (const p of list) {
    // 초대한 사람(그 사람을 들인 사람도)이 아직 이 채널에 있는 동안만 판정해요
    if (!bad.length && inRoom(p) && sure(p)) { const got = await read(p); if (got.some((x, i) => x === '?' && here('room', said.at(i - got.length)))) bad.push(`(나) 끝에 ${p.name}${p.old ? '(옛 앱)' : ''} 이 읽지 못함: ${got}`); }
    for (const a of new Set(p.asks.filter((x) => x.targetId === (x.kind === 'room' ? room : space) && by.has(x.userId) && !by.get(x.userId).direct && !lost(x.kind, x.userId) && sure(list.find((q) => q.id === x.userId))).map((x) => `${x.kind} ${list.find((q) => q.id === x.userId)?.name}`))) bad.push(`(다) ${p.name}${p.old ? '(옛 앱)' : ''} 에게 ${a} 물음`);
    const odd = p.problems.find((m) => /is not|undefined|Cannot|null/.test(m));
    if (odd) bad.push(`오류 ${p.name}: ${odd}`);
  }
  if (all('SELECT 1 FROM room_invite_links WHERE token_hash2 IS NOT NULL').length !== links.filter((l) => e2ee.isInviteSecret(l.token)).length + (s.before || 0)) bad.push('링크의 비밀값 모양이 다름');
  s.before = all('SELECT 1 FROM room_invite_links WHERE token_hash2 IS NOT NULL').length;
  return { bad, log, counts };
}

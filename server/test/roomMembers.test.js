// 구성원이 많은 방(설계 H5·P7): 스냅숏 members=lite, GET /api/rooms/:id/members(쪽·fields=mention·ids=).
// - 매개변수가 없으면 스냅숏은 예전 그대로. members=lite 는 300명 이하·작업 흐름 방·1:1 대화면 members 를 줄이지 않고 membersTotal 만 더해요.
// - 5,000명 방: members 는 핵심 구성원(나·역할·봇·글쓴이 등, 최대 500명), 쪽을 끝까지 이으면 전체 members 와 같은 줄·같은 순서(같은 joined_at 도 번호순).
// - 멘션: 핵심 구성원 + 멘션 명단(fields=mention)을 합친 목록의 @ 후보·직접 친 이름·봇 호출이 전체 목록일 때와 같아요(앱 lib/roomRoster.js mergeById).
// - 구성원이 아닌 사람은 방이 없는 것과 같은 404, 커서는 그 방에서만, 형식이 틀리면 400.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDb, sessionKey } from '../src/db.js';
import { createRoomServer } from '../src/server.js';
import { sessionsFor } from '../scripts/scale-fixture.mjs';
import { mergeById } from '../../app/src/lib/roomRoster.js';
import { mentionCandidates, mentionNamesOf, resolveMentions } from '../../app/src/lib/mentionPick.js';
import { resolveAiMentions } from '../../app/electron/aiMentionText.mjs';

const N = 5000;
const T0 = Date.UTC(2026, 0, 1);
const iso = (ms) => new Date(ms).toISOString();
let srv;
let dir;
let get;
const ids = {};

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ohabout-room-members-'));
  const path = join(dir, 'rooms.db');
  const db = openDb(path);
  const t = iso(T0);
  db.exec('BEGIN');
  const insertUser = db.prepare(`INSERT INTO users (email, name, login_hash, kdf_salt, kdf_n, public_key, enc_private_key, sign_public_key, enc_sign_key, status, created_at, directory_hidden, org_only)
    VALUES (?, ?, 'x', 'x', 1, ?, 'x', ?, 'x', ?, ?, ?, 0)`);
  const family = ['김', '이', '박', '최', 'Kim', 'Lee', 'Alex'];
  const given = ['민준', '서연', '도윤', '하은', 'Chris', 'Jordan'];
  const users = [];
  for (let u = 1; u <= N + 1; u++) {
    const key = createHash('sha256').update(`k${u}`).digest('base64');
    // 같은 이름도 꽤 있게(u % 5 === 0 은 번호 없이), 사용 중지 일부, 숨긴 계정 일부(방 구성원이면 지금처럼 구성원 목록에 있어요)
    const name = `${family[u % family.length]}${given[u % given.length]}${u % 5 === 0 ? '' : u}`;
    users.push(Number(insertUser.run(`u${u}@example.invalid`, name, key, key, u % 211 === 0 ? 'disabled' : 'active', t, u % 97 === 0 ? 1 : 0).lastInsertRowid));
  }
  const home = db.prepare('SELECT id FROM spaces WHERE is_default = 1').get().id;
  const joinSpace = db.prepare('INSERT OR IGNORE INTO space_members (space_id, user_id, is_admin, joined_at) VALUES (?, ?, 0, ?)');
  for (const id of users) joinSpace.run(home, id, t);
  const insertRoom = db.prepare("INSERT INTO rooms (title, kind, visibility, archived, created_by, created_at, updated_at, space_id, dm_key, flow) VALUES (?, ?, 'public', 0, ?, ?, ?, ?, ?, ?)");
  // 같은 joined_at 이 여럿(7명씩), 넣는 차례는 번호와 뒤섞어 같은 시각 안의 순서가 번호순인지 봐요
  const insertMember = db.prepare('INSERT INTO members (room_id, user_id, role, ai, last_read_id, joined_at, from_id) VALUES (?, ?, ?, ?, 0, ?, 0)');
  const addRoom = (title, members, { kind = 'discussion', flow = 0, dmKey = null } = {}) => {
    const id = Number(insertRoom.run(title, kind, members[0], t, t, home, dmKey, flow).lastInsertRowid);
    const order = members.map((uid, i) => ({ uid, i })).sort((a, b) => ((a.uid * 7919) % 104729) - ((b.uid * 7919) % 104729));
    for (const { uid, i } of order) {
      insertMember.run(id, uid, uid % 53 === 0 ? 'dev' : '', uid % 41 === 0 ? 'claude' : 'none', iso(T0 + Math.floor(i / 7) * 60000));
    }
    return id;
  };
  const everyone = users.slice(0, N);
  ids.me = everyone[10];
  ids.outsider = users[N]; // 어느 방에도 없는 사람
  ids.big = addRoom('all-hands', everyone);
  ids.mid = addRoom('mid', everyone.slice(0, 300));
  ids.flow = addRoom('flow', everyone.slice(0, 400), { kind: 'feature', flow: 1 });
  ids.dm = addRoom('', [everyone[10], everyone[11]], { kind: 'dm', dmKey: `${everyone[10]}:${everyone[11]}` });
  // 역할 있는 사람이 핵심 구성원 상한(500)보다 많은 방: membersCut
  ids.roles = addRoom('roles', everyone.slice(0, 700));
  db.prepare("UPDATE members SET role = 'dev' WHERE room_id = ?").run(ids.roles);
  // 봇 별칭 몇(봇 호출 표기), 큰 방의 글: 여러 사람이 씀
  const alias = db.prepare('INSERT INTO personal_bots (user_id, alias, alias_key, updated_at) VALUES (?, ?, ?, ?)');
  for (const uid of [everyone[40], everyone[81]]) alias.run(uid, `봇${uid}`, `봇${uid}`, t);
  const msg = db.prepare("INSERT INTO messages (room_id, kind, author_id, target_user_id, body, meta, deleted, created_at, thread_id) VALUES (?, 'chat', ?, NULL, 'x', '{}', 0, ?, NULL)");
  ids.authors = [];
  for (let i = 0; i < 40; i++) {
    const author = everyone[(i * 397 + 1000) % N];
    ids.authors.push(author);
    msg.run(ids.big, author, iso(T0 + 86400e3 + i * 1000));
  }
  db.exec('COMMIT');
  const tokens = sessionsFor(db, [ids.me, ids.outsider], sessionKey);
  db.close();
  srv = createRoomServer({ dbPath: path, rateLimit: false, backupDir: '', purgeEmptyRooms: false, requestLog: 'off' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  get = async (p, user = ids.me) => {
    const res = await fetch(base + p, { headers: { 'X-Room-Proto': '3', Authorization: `Bearer ${tokens.get(user)}` } });
    return { status: res.status, body: await res.json() };
  };
});
after(async () => { await srv?.close(); if (dir) rmSync(dir, { recursive: true, force: true }); });

const walk = async (path) => {
  const rows = [];
  let cursor = null;
  let total = null;
  for (let i = 0; i < 100; i++) {
    const r = await get(`${path}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    rows.push(...r.body.members);
    total = r.body.total;
    if (!r.body.hasMore) { assert.equal(r.body.next, null); break; }
    cursor = r.body.next;
  }
  return { rows, total };
};

test('매개변수가 없으면 예전 그대로, members=lite 는 300명 이하·흐름 방·1:1 대화에서 members 를 줄이지 않고 membersTotal 만 더함', async () => {
  for (const [room, n] of [[ids.mid, 300], [ids.flow, 400], [ids.dm, 2]]) {
    const plain = await get(`/api/rooms/${room}`);
    const lite = await get(`/api/rooms/${room}?members=lite`);
    assert.equal(plain.status, 200);
    assert.ok(!('membersLite' in plain.body) && !('membersTotal' in plain.body), '예전 응답에는 새 칸이 없음');
    assert.equal(lite.body.membersTotal, n);
    assert.ok(!('membersLite' in lite.body));
    const { membersTotal, now: _a, ...restLite } = lite.body;
    const { now: _b, ...restPlain } = plain.body;
    assert.deepEqual(restLite, restPlain, '줄이지 않은 방은 members 를 포함해 모두 같음');
  }
  const big = await get(`/api/rooms/${ids.big}`);
  assert.equal(big.body.members.length, N, '매개변수가 없으면 큰 방도 전체');
  assert.ok(!('membersLite' in big.body));
});

test('5,000명 방: 핵심 구성원(나·역할·봇·글쓴이)만, 그 줄은 전체 줄과 같고, 쪽을 끝까지 이으면 전체 members 와 같은 순서', async () => {
  const full = (await get(`/api/rooms/${ids.big}`)).body.members;
  const lite = (await get(`/api/rooms/${ids.big}?members=lite`)).body;
  assert.equal(lite.membersLite, true);
  assert.equal(lite.membersTotal, N);
  assert.ok(lite.members.length <= 500);
  const byId = new Map(full.map((m) => [m.userId, m]));
  const got = new Set(lite.members.map((m) => m.userId));
  assert.ok(got.has(ids.me), '나');
  for (const a of ids.authors) assert.ok(got.has(a), `글쓴이 ${a}`);
  for (const m of full) if (m.role || m.ai !== 'none') assert.ok(got.has(m.userId), `역할·봇 ${m.userId}`);
  for (const m of lite.members) assert.deepEqual(m, byId.get(m.userId), '핵심 구성원 줄은 전체 줄과 같음');
  // 핵심 구성원의 순서도 전체 목록의 순서와 같아요(joined_at, 번호)
  const order = full.map((m) => m.userId).filter((id) => got.has(id));
  assert.deepEqual(lite.members.map((m) => m.userId), order);
  // 다른 칸은 예전 응답과 같아요
  const plain = (await get(`/api/rooms/${ids.big}`)).body;
  for (const k of Object.keys(plain)) if (!['members', 'now'].includes(k)) assert.deepEqual(lite[k], plain[k], k);

  const pages = await walk(`/api/rooms/${ids.big}/members?limit=200`);
  assert.equal(pages.total, N);
  assert.deepEqual(pages.rows.map(({ joinedAt, ...m }) => m), full, '쪽을 끝까지 이으면 전체 members 와 같음(같은 joined_at 도 번호순)');
  // 구성원 칸 줄에는 들어온 시각(쪽 순서의 기준)이 더 있어요: 앱이 다시 연결 뒤 첫 쪽부터 다시 받을 때 자리를 맞춰요
  const at = pages.rows.map((m) => [m.joinedAt, m.userId]);
  assert.ok(at.every(([t]) => typeof t === 'string'));
  assert.ok(at.every((x, i) => i === 0 || at[i - 1][0] < x[0] || (at[i - 1][0] === x[0] && at[i - 1][1] < x[1])), '들어온 시각, 같으면 번호 순');
  const light = await walk(`/api/rooms/${ids.big}/members?fields=mention`);
  assert.equal(light.rows.length, N);
  const pick = (m) => ({ userId: m.userId, name: m.name, title: m.title, tone: m.tone, photoV: m.photoV, faceV: m.faceV, role: m.role, disabled: m.disabled, ai: m.ai, ...(m.botAlias ? { botAlias: m.botAlias } : {}), aiMentionStatus: m.aiMentionStatus, botMention: m.botMention });
  assert.deepEqual(light.rows, full.map(pick), '멘션 명단은 전체 줄의 같은 칸');
});

test('5,000명 방 멘션: 핵심 구성원 + 멘션 명단을 합친 목록의 @ 후보·직접 친 이름·봇 호출이 전체 목록일 때와 같음', async () => {
  const full = (await get(`/api/rooms/${ids.big}`)).body.members;
  const lite = (await get(`/api/rooms/${ids.big}?members=lite`)).body.members;
  const light = (await walk(`/api/rooms/${ids.big}/members?fields=mention`)).rows;
  const merged = mergeById(lite, light);
  assert.deepEqual(merged.map((m) => m.userId), full.map((m) => m.userId), '합친 목록의 순서는 전체와 같음');
  const key = (c) => JSON.stringify([c.all ? 'ALL' : c.userId, c.name, c.mentionName || '', !!c.aiMention, c.disabled || false]);
  const cands = (members, query) => mentionCandidates({ query, members, others: members.filter((m) => m.userId !== ids.me), all: true, ai: true }).map(key);
  for (const q of ['', '김', '민준', 'Kim', 'Lee', 'dev', '하은5', 'Chris10', '봇', 'alex', '모두', 'zzz']) {
    assert.deepEqual(cands(merged, q), cands(full, q), `@${q}`);
  }
  assert.deepEqual(mentionNamesOf(merged), mentionNamesOf(full));
  const names = [...new Set(full.map((m) => m.name))];
  for (const body of [`@${names[3]} 안녕`, `@${names[100]} @${names[2000]} 같이 봐요`, `@${full.find((m) => m.userId % 5 === 0).name} 같은 이름`, `@${full.at(-1).name}`]) {
    const others = (list) => list.filter((m) => m.userId !== ids.me);
    assert.deepEqual(resolveMentions(body, [], others(merged)).sort(), resolveMentions(body, [], others(full)).sort(), body);
  }
  const bot = full.find((m) => m.botAlias);
  for (const body of [`@${bot.botAlias} 정리해 줘`, `@${full.find((m) => m.ai !== 'none' && !m.botAlias).name}님의 봇 도와줘`]) {
    const a = resolveAiMentions(body, merged, []);
    const b = resolveAiMentions(body, full, []);
    assert.deepEqual([a.ids, a.error, a.question], [b.ids, b.error, b.question], body);
  }
});

test('ids= 는 그 가운데 구성원만 받은 차례대로(겹치면 한 번), 형식·개수·함께 온 매개변수가 틀리면 400 bad_people', async () => {
  const full = (await get(`/api/rooms/${ids.big}`)).body.members;
  const someone = full[1234].userId;
  const r = await get(`/api/rooms/${ids.big}/members?ids=${someone},${ids.outsider},${ids.me},${someone}`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { members: [full[1234], full.find((m) => m.userId === ids.me)] });
  for (const q of [`ids=${Array.from({ length: 101 }, (_, i) => i + 1).join(',')}`, 'ids=1,x', 'ids=0', `ids=${someone}&limit=10`, `ids=${someone}&fields=mention`]) {
    const bad = await get(`/api/rooms/${ids.big}/members?${q}`);
    assert.equal(bad.status, 400, q);
    assert.equal(bad.body.error.code, 'bad_people', q);
  }
});

test('구성원이 아니면 방이 없는 것과 같은 404, 커서는 그 방에서만, 쪽 크기·fields 가 틀리면 400', async () => {
  for (const p of [`/api/rooms/${ids.big}/members?limit=10`, `/api/rooms/${ids.big}/members?fields=mention`, `/api/rooms/${ids.big}/members?ids=${ids.me}`, `/api/rooms/${ids.big}?members=lite`]) {
    const r = await get(p, ids.outsider);
    assert.equal(r.status, 404, p);
    assert.equal(r.body.error.code, 'no_room', p);
  }
  const mid = await get(`/api/rooms/${ids.mid}/members?limit=10`);
  assert.equal(mid.body.hasMore, true);
  const cross = await get(`/api/rooms/${ids.big}/members?limit=10&cursor=${encodeURIComponent(mid.body.next)}`);
  assert.equal(cross.status, 400);
  assert.equal(cross.body.error.code, 'bad_cursor');
  for (const q of ['limit=201', 'fields=mention&limit=1001', 'limit=0', 'fields=all']) {
    const r = await get(`/api/rooms/${ids.big}/members?${q}`);
    assert.equal(r.status, 400, q);
  }
  // 1:1 대화도 같은 경로(두 사람, 시작점 fromId 는 싣지 않음: 스냅숏과 같음)
  const dm = await get(`/api/rooms/${ids.dm}/members?limit=10`);
  assert.deepEqual(dm.body.members.map(({ joinedAt, ...m }) => m), (await get(`/api/rooms/${ids.dm}`)).body.members);
});

test('역할·봇을 쓰는 사람이 핵심 구성원 상한(500)보다 많으면 500명까지 싣고 membersCut, 아니면 싣지 않음', async () => {
  const cut = (await get(`/api/rooms/${ids.roles}?members=lite`)).body;
  assert.equal(cut.membersLite, true);
  assert.equal(cut.membersCut, true);
  assert.equal(cut.membersTotal, 700);
  assert.equal(cut.members.length, 500);
  assert.ok(cut.members.some((m) => m.userId === ids.me), '나는 늘 들어감');
  const big = (await get(`/api/rooms/${ids.big}?members=lite`)).body;
  assert.ok(!('membersCut' in big));
  assert.ok(!('membersCut' in (await get(`/api/rooms/${ids.roles}`)).body), '매개변수가 없으면 예전 그대로');
});

// 방 목록 쪽 받기(GET /api/rooms?limit=&cursor=&counts=1, ids=): 설계 H4a·6장·7장.
// - 매개변수가 없으면 예전 응답 그대로(옛 앱).
// - 첫 쪽은 맨 앞 limit 개 + 그 뒤의 방 가운데 즐겨찾기·안 읽은 방(알림 끈 방 뺌)·기다리는 요청 방을 묶음마다 목록 순서로 최대 30개.
// - 다음 쪽은 아무 방도 빼지 않고 최근 순으로 이어요: 다음 쪽끼리는 겹치지 않고, 첫 쪽에 함께 실은 방만 다시 올 수 있어요.
//   쪽을 끝까지 이으면 합집합이 전체 목록과 같고, 쪽 사이에 읽음·즐겨찾기가 바뀌어도 빠지는 방이 없어요.
// - counts 는 앱의 배지 계산(railCounts·spaceBadges)과 같고, 보관함에는 줄 수 없어요(400).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDb, sessionKey } from '../src/db.js';
import { createRoomServer } from '../src/server.js';
import { encodeCursor } from '../src/paging.mjs';
import { addBlocks, addLatestEdges, fillRooms } from '../scripts/rooms-fixture.mjs';
import { sessionsFor } from '../scripts/scale-fixture.mjs';
import { railCounts } from '../../app/src/lib/navLists.js';
import { spaceBadges } from '../../app/src/lib/spaces.js';
import koErrors from '../src/i18n/ko/errors.mjs';
import enErrors from '../src/i18n/en/errors.mjs';

// 가짜 자료 DB 를 만들고 서버를 띄워요. setup(db) 로 자료를 넣고 토큰을 만들 사람 번호를 돌려줘요.
async function boot(name, setup) {
  const dir = mkdtempSync(join(tmpdir(), `ohabout-${name}-`));
  const path = join(dir, 'rooms.db');
  const db = openDb(path);
  const users = setup(db);
  const tokens = sessionsFor(db, users, sessionKey);
  db.close();
  const srv = createRoomServer({ dbPath: path, rateLimit: false, backupDir: '', purgeEmptyRooms: false, requestLog: 'off' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const send = async (method, path, user, body, lang) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'X-Room-Proto': '3', Authorization: `Bearer ${tokens.get(user)}`, ...(body ? { 'Content-Type': 'application/json' } : {}), ...(lang ? { 'Content-Language': lang } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: await res.json() };
  };
  return { srv, send, get: (path, user, lang) => send('GET', path, user, null, lang), close: async () => { await srv.close(); rmSync(dir, { recursive: true, force: true }); } };
}

const USERS = 10;
// 1:1 대화(설계 H4c counts 의 dmUnread·dmWaiting): 2·3번과 다른 사람들. 상대가 팀 공간 구성원이면 그 공간에도 보여요(dm.spaceIds).
// 상대가 쓴 안 읽은 글, 일부는 2·3번을 기다리는 요청, 일부는 알림을 끈 대화예요.
function addDms(db) {
  const t = '2026-12-20T00:00:00.000Z';
  const home = db.prepare('SELECT id FROM spaces WHERE is_default = 1').get().id;
  const team = db.prepare('SELECT id FROM spaces WHERE is_default = 0 AND deleted_at IS NULL ORDER BY id LIMIT 1').get().id;
  const join = db.prepare('INSERT OR IGNORE INTO space_members (space_id, user_id, joined_at) VALUES (?, ?, ?)');
  for (const u of [2, 3, 4, 6, 8]) join.run(team, u, t);
  for (let u = 1; u <= USERS; u++) join.run(home, u, t);
  const room = db.prepare("INSERT INTO rooms (title, kind, visibility, archived, created_by, created_at, updated_at, space_id, dm_key) VALUES ('', 'dm', 'private', 0, ?, ?, ?, ?, ?)");
  const member = db.prepare('INSERT INTO members (room_id, user_id, joined_at) VALUES (?, ?, ?)');
  const msg = db.prepare("INSERT INTO messages (room_id, kind, author_id, target_user_id, body, meta, deleted, created_at, thread_id) VALUES (?, ?, ?, ?, 'x', '{}', 0, ?, NULL)");
  const mute = db.prepare('INSERT OR REPLACE INTO room_prefs (user_id, room_id, favorite, muted) VALUES (?, ?, 0, 1)');
  let n = 0;
  for (const a of [2, 3]) {
    for (let b = a + 1; b <= USERS; b++) {
      const id = Number(room.run(a, t, t, home, `${a}:${b}`).lastInsertRowid);
      member.run(id, a, t);
      member.run(id, b, t);
      for (let k = 0; k <= n % 3; k++) msg.run(id, 'chat', b, null, `2026-12-20T0${k}:${String(n).padStart(2, '0')}:00.000Z`);
      if (n % 4 === 0) msg.run(id, 'decision_request', b, a, '2026-12-20T05:00:00.000Z');
      if (n % 5 === 2) mute.run(a, id);
      n += 1;
    }
  }
}
let small;
let big;
before(async () => {
  small = await boot('rooms-paging', (db) => {
    fillRooms(db, { seed: 5, users: USERS, rooms: 70, messages: 4000, memberRate: 0.6, realistic: false });
    addBlocks(db, { seed: 5, users: USERS });
    addLatestEdges(db, { seed: 5 });
    // 1번은 거의 다 읽고 즐겨찾기가 없는 사람(함께 싣는 방이 적음), 나머지는 무작위(함께 싣는 방이 많음)
    db.exec(`UPDATE members SET last_read_id = 1000000000, thread_floor = 1000000000 WHERE user_id = 1; DELETE FROM room_prefs WHERE user_id = 1;
      INSERT OR REPLACE INTO room_prefs (user_id, room_id, favorite, muted) SELECT 1, room_id, 1, 0 FROM members WHERE user_id = 1 AND room_id % 9 = 0`);
    addDms(db);
    return Array.from({ length: USERS }, (_, i) => i + 1);
  });
  // 묶음마다 30개를 넘고 묶음끼리 겹치는 사람(1번): 방 약 250개, 즐겨찾기 = 번호 % 3, 알림 끔 = 번호 % 4, 기다리는 요청 = 번호 % 5(오래된 시각이라 목록 아래쪽)
  big = await boot('rooms-paging-big', (db) => {
    fillRooms(db, { seed: 11, users: 3, rooms: 320, messages: 9000, memberRate: 0.95, realistic: false });
    db.exec(`INSERT OR IGNORE INTO space_members (space_id, user_id, joined_at) SELECT id, 1, '2026-01-01T00:00:00.000Z' FROM spaces;
      DELETE FROM room_prefs WHERE user_id = 1;
      INSERT INTO room_prefs (user_id, room_id, favorite, muted) SELECT 1, room_id, room_id % 3 = 0, room_id % 4 = 0 FROM members WHERE user_id = 1;
      INSERT INTO messages (room_id, kind, author_id, target_user_id, body, meta, deleted, created_at, thread_id)
        SELECT room_id, 'decision_request', 2, 1, 'x', '{}', 0, '2025-06-01T00:00:00.000Z', NULL FROM members WHERE user_id = 1 AND room_id % 5 = 0 ORDER BY room_id`);
    return [1, 2];
  });
});
after(async () => { await small.close(); await big.close(); });

const GROUP_MAX = 30;
// 첫 쪽에 함께 싣는 묶음(server.js ROOM_GROUPS 와 같은 규칙을 응답 값으로 적음). 앱 줄의 unread 는 방 본문 + 스레드예요.
const GROUPS = { favorite: (r) => r.favorite, unread: (r) => !r.muted && r.unread > 0, waiting: (r) => r.openRequests > 0 };
const extra = (r) => Object.values(GROUPS).some((g) => g(r));
// 전체 목록(매개변수 없는 응답)에서 첫 쪽에 와야 할 방 번호
function firstPageIds(full, limit, archived) {
  const head = full.slice(0, limit);
  if (archived) return head.map((r) => r.id);
  const rest = full.slice(limit);
  const take = new Set(Object.values(GROUPS).flatMap((g) => rest.filter(g).slice(0, GROUP_MAX).map((r) => r.id)));
  return [...head, ...rest.filter((r) => take.has(r.id))].map((r) => r.id);
}

// 쪽을 끝까지 이으며 규칙을 확인해요. between(i) 는 i 번째 쪽을 받은 뒤 부르는 고침이에요(상태 바꾸기 시험).
async function walk(env, user, { archived, limit, counts = false, between = null }) {
  const pages = [];
  const q = `${limit ? `limit=${limit}` : ''}${archived ? '&archived=1' : ''}`;
  let path = `/api/rooms?${q}${counts ? '&counts=1' : ''}`;
  for (let guard = 0; guard < 400; guard++) {
    const { status, body } = await env.get(path, user);
    assert.equal(status, 200, JSON.stringify(body));
    pages.push(body);
    assert.equal(body.hasMore, body.next !== null);
    if (between) await between(pages.length - 1, body);
    if (!body.next) return pages;
    path = `/api/rooms?${q}&cursor=${encodeURIComponent(body.next)}`;
  }
  throw new Error('끝나지 않음');
}

// 쪽 모양 규칙: 다음 쪽끼리 겹치지 않음, 첫 쪽의 함께 실은 방만 다시 옴, 합집합 = want(방 번호), hasMore 가 참이면 다음 쪽이 비지 않음.
function checkPages(pages, { limit, want, label }) {
  const first = pages[0].rooms.map((r) => r.id);
  const head = new Set(first.slice(0, limit));
  const carried = new Set(first.slice(limit));
  const later = pages.slice(1).flatMap((p) => p.rooms.map((r) => r.id));
  assert.equal(new Set(first).size, first.length, `첫 쪽 안 겹침 없음: ${label}`);
  assert.equal(new Set(later).size, later.length, `다음 쪽끼리 겹침 없음: ${label}`);
  for (const id of later) assert.ok(!head.has(id), `맨 앞 limit 개는 다시 오지 않음: ${label} 방 ${id}`);
  const again = later.filter((id) => first.includes(id));
  for (const id of again) assert.ok(carried.has(id), `다시 온 방은 첫 쪽에 함께 실은 방: ${label} 방 ${id}`);
  assert.deepEqual([...new Set([...first, ...later])].sort((a, b) => a - b), [...want].sort((a, b) => a - b), `합집합 = 전체(빠진 방 없음): ${label}`);
  for (const p of pages.slice(1)) assert.ok(p.rooms.length >= 1 && p.rooms.length <= limit, `다음 쪽 크기 1..limit: ${label}`);
  assert.equal(pages.at(-1).hasMore, false);
  return { carried, again };
}

test('매개변수가 없으면 예전 모양(rooms 만), 쪽을 끝까지 이으면 전체와 같은 방·같은 값, 다음 쪽끼리 겹치지 않고 함께 실은 방만 다시 옴', async () => {
  let extrasSeen = 0;
  let againSeen = 0;
  let multiPage = 0;
  for (let user = 1; user <= USERS; user++) {
    for (const archived of [false, true]) {
      const { body: plain } = await small.get(`/api/rooms${archived ? '?archived=1' : ''}`, user);
      assert.deepEqual(Object.keys(plain), ['rooms'], '옛 앱 응답에 새 필드가 없음');
      const full = plain.rooms;
      const at = new Map(full.map((r, i) => [r.id, i]));
      // 쪽·ids= 줄은 1:1 대화에 dm.spaceIds 를 늘 실어요(dmSpaces=1 목록과 같은 값). 옛 응답(plain)은 그것만 빼고 같아요.
      const { body: withDm } = await small.get(`/api/rooms?${archived ? 'archived=1&' : ''}dmSpaces=1`, user);
      assert.deepEqual(withDm.rooms.map(({ dm, ...r }) => ({ ...r, ...(dm ? { dm: (({ spaceIds, ...d }) => d)(dm) } : {}) })), full, 'dm.spaceIds 만 다름');
      // 1·4·7 은 가벼운 값으로 고르는 길, 20 은 방이 쪽 크기의 3배 이하라 전체 줄로 고르는 길(사람마다 방 약 40개)
      for (const limit of [1, 4, 7, 20]) {
        const label = `사용자 ${user}, 보관 ${archived}, ${limit}`;
        const pages = await walk(small, user, { archived, limit });
        if (pages.length > 2) multiPage += 1;
        assert.deepEqual(pages[0].rooms.map((r) => r.id), firstPageIds(full, limit, archived), `첫 쪽: ${label}`);
        const { carried, again } = checkPages(pages, { limit, want: full.map((r) => r.id), label });
        if (archived) assert.equal(carried.size, 0, '보관함은 함께 싣는 방이 없음');
        for (const r of pages.flatMap((p) => p.rooms)) assert.deepEqual(r, withDm.rooms[at.get(r.id)], `방 ${r.id} 의 값`);
        for (const p of pages) {
          const idx = p.rooms.map((r) => at.get(r.id));
          assert.deepEqual(idx, [...idx].sort((x, y) => x - y), '쪽 안의 순서는 전체 순서 그대로');
        }
        extrasSeen += carried.size;
        againSeen += again.length;
      }
    }
  }
  assert.ok(extrasSeen > 50, `함께 싣는 방이 너무 적음: ${extrasSeen}`);
  assert.ok(againSeen > 20, `다음 쪽에 다시 온 방이 너무 적음: ${againSeen}`);
  assert.ok(multiPage > 10, `여러 쪽을 이은 경우가 너무 적음: ${multiPage}`);
});

// P2 재검토에서 남긴 시험(설계 7장): 맨 앞 limit 개 뒤의 방이 모두 함께 싣는 방이면 첫 쪽에 다 실리고 다음 쪽이 없어요(hasMore=false, next=null).
// 이 경우를 실제로 지나는지 세어 확인해요(무작위 자료라 조건이 맞는 쪽 크기를 찾아 물어요).
test('뒤쪽이 모두 함께 싣는 방이면 첫 쪽에 다 싣고 다음 쪽이 없음(그 경우를 실제로 지나는지 셈)', async () => {
  let cases = 0;
  let restRooms = 0;
  for (let user = 1; user <= USERS; user++) {
    const { body: plain } = await small.get('/api/rooms', user);
    const full = plain.rooms;
    for (let limit = 1; limit < full.length; limit++) {
      const rest = full.slice(limit);
      // 묶음마다 30개 상한 안에서 남은 방이 모두 함께 실리는지(firstPageIds 가 전체를 덮는지)
      if (firstPageIds(full, limit, false).length !== full.length) continue;
      const { status, body } = await small.get(`/api/rooms?limit=${limit}&counts=1`, user);
      assert.equal(status, 200);
      assert.equal(body.hasMore, false, `사용자 ${user}, ${limit}: 다음 쪽 없음`);
      assert.equal(body.next, null);
      assert.deepEqual(body.rooms.map((r) => r.id), firstPageIds(full, limit, false));
      assert.deepEqual(new Set(body.rooms.map((r) => r.id)), new Set(full.map((r) => r.id)), '전체가 첫 쪽에');
      assert.ok(rest.every(extra), '뒤쪽은 모두 함께 싣는 방');
      cases += 1;
      restRooms += rest.length;
    }
  }
  assert.ok(cases >= 5 && restRooms >= 10, `뒤쪽이 모두 함께 싣는 방인 경우가 너무 적음: ${cases}번, 방 ${restRooms}개`);
});

test('묶음마다 30개를 넘고 겹치는 자료: 첫 쪽은 묶음마다 목록 순서로 30개까지, 끝까지 받으면 빠지는 방 없음', async () => {
  const { body: plain } = await big.get('/api/rooms', 1);
  const full = plain.rooms;
  const at = new Map(full.map((r, i) => [r.id, i]));
  assert.ok(full.length > 200, `방이 너무 적음: ${full.length}`);
  for (const limit of [null, 7, 30, 100]) {
    const n = limit ?? 30; // limit 없이 counts=1 만 주면 기본 30
    const label = `limit ${limit}`;
    const rest = full.slice(n);
    for (const [name, g] of Object.entries(GROUPS)) assert.ok(rest.filter(g).length > GROUP_MAX, `${name} 묶음이 30개를 넘어야 해요(${label}): ${rest.filter(g).length}`);
    const picked = Object.values(GROUPS).map((g) => new Set(rest.filter(g).slice(0, GROUP_MAX).map((r) => r.id)));
    assert.ok([...picked[0]].some((id) => picked[1].has(id) || picked[2].has(id)), '묶음끼리 겹치는 방이 있어야 해요');
    const pages = await walk(big, 1, { archived: false, limit, counts: limit === null });
    const first = pages[0].rooms.map((r) => r.id);
    assert.deepEqual(first, firstPageIds(full, n, false), `첫 쪽: ${label}`);
    assert.ok(first.length < n + 3 * GROUP_MAX, '겹치는 방은 한 번만');
    // 묶음마다 30개를 넘는 방은 첫 쪽에 없음(목록 순서로 앞의 30개만)
    for (const [i, g] of Object.values(GROUPS).entries()) {
      const over = rest.filter(g).slice(GROUP_MAX).filter((r) => !picked.some((set, j) => j !== i && set.has(r.id)));
      assert.ok(over.length > 0 && over.every((r) => !first.includes(r.id)), `상한을 넘은 방은 다음 쪽에서 옴: ${label}`);
    }
    checkPages(pages, { limit: n, want: full.map((r) => r.id), label });
    for (const p of pages) for (const r of p.rooms) assert.deepEqual(r, full[at.get(r.id)], `방 ${r.id} 의 값`);
    if (limit === null) assert.ok(pages[0].counts, '첫 쪽 counts');
  }
});

test('알림 끈 방은 안 읽은 묶음에 없고, 기다리는 요청 묶음에는 알림을 꺼도 있음', async () => {
  const { body: plain } = await big.get('/api/rooms', 1);
  const full = plain.rooms;
  const { body } = await big.get('/api/rooms?limit=30', 1);
  const first = new Set(body.rooms.map((r) => r.id));
  const rest = full.slice(30);
  // 알림을 끄고 안 읽은 글만 있는 방(즐겨찾기·기다리는 요청 아님)은 첫 쪽에 없음
  const mutedUnread = rest.filter((r) => r.muted && r.unread > 0 && !r.favorite && !r.openRequests);
  assert.ok(mutedUnread.length > 5, `알림 끈 안 읽은 방이 너무 적음: ${mutedUnread.length}`);
  for (const r of mutedUnread) assert.ok(!first.has(r.id), `알림 끈 방 ${r.id} 는 안 읽은 묶음에 들지 않음`);
  // 안 읽은 묶음은 알림 끈 방을 건너뛰고 30개를 채움
  const unreadPicked = rest.filter(GROUPS.unread).slice(0, GROUP_MAX);
  assert.equal(unreadPicked.length, GROUP_MAX);
  for (const r of unreadPicked) assert.ok(first.has(r.id) && !r.muted);
  // 기다리는 요청 묶음(목록 순서로 앞의 30개)에 든 알림 끈 방은 첫 쪽에 있음
  const waitingMuted = rest.filter(GROUPS.waiting).slice(0, GROUP_MAX).filter((r) => r.muted && !r.favorite);
  assert.ok(waitingMuted.length > 0, '알림 끈 기다리는 요청 방이 있어야 해요');
  for (const r of waitingMuted) assert.ok(first.has(r.id), `알림 끈 방 ${r.id} 도 기다리는 요청 묶음에 듦`);
});

test('쪽 사이에 읽음·안 읽음·즐겨찾기 켜기·끄기를 바꿔도 끝까지 받으면 빠지는 방 없음', async () => {
  const user = 1;
  for (const limit of [10, 30]) {
    const { body: initial } = await big.get('/api/rooms', user);
    const ids = initial.rooms.map((r) => r.id);
    let carried = [];
    const flips = [];
    const between = async (i, page) => {
      if (i === 0) {
        carried = page.rooms.slice(limit);
        // 첫 쪽에 함께 실은 방: 읽음으로, 즐겨찾기 끄기
        for (const r of carried.filter((x) => x.unread > 0).slice(0, 12)) flips.push(await big.send('POST', `/api/rooms/${r.id}/read`, user, { all: true }));
        for (const r of carried.filter((x) => x.favorite).slice(0, 12)) flips.push(await big.send('PATCH', `/api/rooms/${r.id}/prefs`, user, { favorite: false }));
        // 아직 받지 않은 아래쪽 방: 즐겨찾기 켜기, 안 읽음으로
        const seen = new Set(page.rooms.map((x) => x.id));
        const below = initial.rooms.filter((x) => !seen.has(x.id));
        for (const r of below.slice(-15)) flips.push(await big.send('PATCH', `/api/rooms/${r.id}/prefs`, user, { favorite: true }));
        big.srv.db.prepare(`UPDATE members SET last_read_id = 0, thread_floor = 0 WHERE user_id = ? AND room_id IN (SELECT value FROM json_each(?))`)
          .run(user, JSON.stringify(below.slice(-40, -15).map((x) => x.id)));
      } else if (i === 1) {
        // 둘째 쪽 뒤: 함께 실은 방의 즐겨찾기를 다시 켜고, 읽은 방을 다시 안 읽음으로
        for (const r of carried.slice(0, 10)) flips.push(await big.send('PATCH', `/api/rooms/${r.id}/prefs`, user, { favorite: !r.favorite }));
        big.srv.db.prepare(`UPDATE members SET last_read_id = 0 WHERE user_id = ? AND room_id IN (SELECT value FROM json_each(?))`)
          .run(user, JSON.stringify(carried.slice(0, 20).map((x) => x.id)));
      }
    };
    const pages = await walk(big, user, { archived: false, limit, between });
    assert.ok(flips.length > 20 && flips.every((f) => f.status === 200), '상태를 바꿨어야 해요');
    assert.ok(pages.length > 3);
    const got = new Set(pages.flatMap((p) => p.rooms.map((r) => r.id)));
    const { body: now } = await big.get('/api/rooms', user);
    assert.deepEqual(now.rooms.map((r) => r.id), ids, '읽음·즐겨찾기는 목록 순서를 바꾸지 않음');
    assert.deepEqual(ids.filter((id) => !got.has(id)), [], `빠진 방 없음(limit ${limit})`);
    const later = pages.slice(1).flatMap((p) => p.rooms.map((r) => r.id));
    assert.equal(new Set(later).size, later.length, '다음 쪽끼리 겹침 없음');
  }
});

test('counts: 첫 쪽에만, 앱의 막대 배지(railCounts)·공간 배지(spaceBadges)와 같음, 함께 실은 방의 상한과 관계없이 모두 셈', async () => {
  const seen = { fav: 0, dmTeam: 0 };
  for (const [env, users] of [[small, Array.from({ length: USERS }, (_, i) => i + 1)], [big, [1, 2]]]) {
    for (const user of users) {
      const { body: plain } = await env.get('/api/rooms', user);
      const { body: spaces } = await env.get('/api/spaces', user);
      const pages = await walk(env, user, { archived: false, limit: 5, counts: true });
      const { bySpace, unread, mentions, home, ...rail } = pages[0].counts; // home: 1.0.0 앱의 홈 막대 수(새 홈은 쓰지 않음)
      assert.deepEqual(rail, railCounts(plain.rooms, {}));
      // 폰 아래 탭(mobile navLists.js tabCounts): 알림 끈 방을 뺀 안 읽은 글만, 종류별
      const tab = (kind) => plain.rooms.filter((r) => r.joined && !r.archived && !r.muted && (kind === 'dm' ? r.dm : !r.dm)).reduce((n, r) => n + (r.unread || 0), 0);
      assert.deepEqual(unread, { channel: tab('channel'), dm: tab('dm') });
      assert.equal(mentions, plain.rooms.filter((r) => r.joined && !r.archived && !r.dm).reduce((n, r) => n + (r.mentions || 0), 0), '채널 탭 빨간 숫자(알림 끈 방도 셈)');
      const want = spaceBadges(plain.rooms, spaces.spaces);
      assert.deepEqual(Object.fromEntries(Object.entries(bySpace).map(([id, v]) => [id, { unread: v.unread, waiting: v.waiting }])), JSON.parse(JSON.stringify(want)));
      // fav: 즐겨찾기 채널의 안 읽음(알림 끈 방 제외), dmUnread·dmWaiting: 그 공간에 보이는 1:1 대화(dm.spaceIds)의 배지 몫
      const { body: withDm } = await env.get('/api/rooms?dmSpaces=1', user);
      const live = withDm.rooms.filter((r) => r.joined && !r.archived);
      for (const sp of spaces.spaces) {
        const fav = live.filter((r) => !r.dm && r.favorite && !r.muted && r.spaceId === sp.id).reduce((n, r) => n + (r.unread || 0), 0);
        const dms = live.filter((r) => r.dm && (r.dm.spaceIds || []).includes(sp.id));
        assert.deepEqual([bySpace[sp.id].fav, bySpace[sp.id].dmUnread, bySpace[sp.id].dmWaiting],
          [fav, dms.reduce((n, r) => n + (r.muted ? 0 : r.unread || 0), 0), dms.reduce((n, r) => n + (r.openRequests || 0), 0)], `공간 ${sp.id}`);
        seen.fav += fav;
        if (!sp.isDefault) seen.dmTeam += bySpace[sp.id].dmUnread;
      }
      for (const p of pages.slice(1)) assert.equal(p.counts, undefined, '다음 쪽에는 counts 가 없음');
      // counts 만 주면 기본 30개 쪽이에요
      const { body: only } = await env.get('/api/rooms?counts=1', user);
      assert.deepEqual(only.counts, pages[0].counts);
      assert.equal(only.rooms.length >= Math.min(30, plain.rooms.length), true);
    }
  }
  assert.ok(seen.fav > 0 && seen.dmTeam > 0, `즐겨찾기 안 읽음·팀 공간에 보이는 1:1 대화를 실제로 셈(${JSON.stringify(seen)})`);
});

test('counts 와 보관함: archived=1 에 counts 를 달면 400 bad_page(방 목록 문구), 보관함 쪽에는 counts 가 없음', async () => {
  for (const path of ['/api/rooms?archived=1&counts=1', '/api/rooms?archived=1&limit=5&counts=1', '/api/rooms?archived=1&counts=0']) {
    const ko = await small.get(path, 2, 'ko');
    assert.equal(ko.status, 400, path);
    assert.equal(ko.body.error.code, 'bad_page');
    assert.equal(ko.body.error.message, koErrors.bad_page_5);
    assert.equal((await small.get(path, 2, 'en')).body.error.message, enErrors.bad_page_5);
  }
  const { status, body } = await small.get('/api/rooms?archived=1&limit=5', 2);
  assert.equal(status, 200);
  assert.equal(body.counts, undefined);
});

test('ids=: 내가 구성원인 방만(보관한 방 포함) 받은 번호 순서로, 값은 목록과 같음', async () => {
  const user = 2;
  const { body: open } = await small.get('/api/rooms?dmSpaces=1', user);
  const { body: shelved } = await small.get('/api/rooms?archived=1&dmSpaces=1', user);
  const mine = [...open.rooms, ...shelved.rooms];
  assert.ok(shelved.rooms.length > 0, '보관한 방이 있어야 해요');
  assert.ok(open.rooms.some((r) => r.dm), '1:1 대화도 있어야 해요(dm.spaceIds 까지 같은 값인지)');
  const pick = [shelved.rooms[0].id, open.rooms.at(-1).id, open.rooms[0].id, open.rooms.find((r) => r.dm).id].filter((id, i, a) => a.indexOf(id) === i);
  const stranger = Array.from({ length: 80 }, (_, i) => i + 1).find((id) => !mine.some((r) => r.id === id));
  const { status, body } = await small.get(`/api/rooms?ids=${[...pick, stranger, pick[1]].join(',')}`, user);
  assert.equal(status, 200);
  assert.deepEqual(Object.keys(body), ['rooms']);
  assert.deepEqual(body.rooms.map((r) => r.id), pick, '받은 순서, 구성원이 아닌 방·겹친 번호는 빠짐');
  for (const r of body.rooms) assert.deepEqual(r, mine.find((x) => x.id === r.id));
});

test('ids=: 지운 공간의 방은 구성원이어도 빠짐', async () => {
  const user = 1;
  // 1번은 모든 공간(지운 공간 포함)의 구성원이고, 지운 공간의 방에도 구성원 줄이 있어요
  const gone = big.srv.db.prepare(`SELECT m.room_id AS id FROM members m JOIN rooms r ON r.id = m.room_id JOIN spaces s ON s.id = r.space_id
    WHERE m.user_id = ? AND s.deleted_at IS NOT NULL ORDER BY m.room_id LIMIT 5`).all(user).map((r) => r.id);
  assert.ok(gone.length >= 3, '지운 공간의 방이 있어야 해요');
  const { body: open } = await big.get('/api/rooms', user);
  const live = open.rooms[0].id;
  const { status, body } = await big.get(`/api/rooms?ids=${[...gone, live].join(',')}`, user);
  assert.equal(status, 200);
  assert.deepEqual(body.rooms.map((r) => r.id), [live]);
  // 쓰는 공간을 지우면 그 공간의 방도 빠짐
  const spaceId = open.rooms[0].spaceId;
  const inSpace = open.rooms.filter((r) => r.spaceId === spaceId).slice(0, 3).map((r) => r.id);
  big.srv.db.prepare('UPDATE spaces SET deleted_at = ? WHERE id = ?').run('2026-12-21T00:00:00.000Z', spaceId);
  try {
    assert.deepEqual((await big.get(`/api/rooms?ids=${inSpace.join(',')}`, user)).body.rooms, []);
  } finally {
    big.srv.db.prepare('UPDATE spaces SET deleted_at = NULL WHERE id = ?').run(spaceId);
  }
});

test('잘못된 쪽 크기·커서·번호는 400, 예전 범위(rooms:0·rooms:1)의 커서도 400', async () => {
  const user = 3;
  const code = async (path) => { const { status, body } = await small.get(path, user); return [status, body.error?.code]; };
  assert.deepEqual(await code('/api/rooms?limit=0'), [400, 'bad_limit']);
  assert.deepEqual(await code('/api/rooms?limit=101'), [400, 'bad_limit']);
  assert.equal((await small.get('/api/rooms?limit=100', user)).status, 200);
  const shelvedNext = (await walk(small, user, { archived: true, limit: 1 }))[0].next;
  assert.ok(shelvedNext, '보관함 둘째 쪽이 있어야 해요');
  assert.deepEqual(await code(`/api/rooms?limit=5&cursor=${encodeURIComponent(shelvedNext)}`), [400, 'bad_cursor'], '보관함 커서를 보통 목록에');
  assert.deepEqual(await code('/api/rooms?cursor=c1.zzz'), [400, 'bad_cursor']);
  // 예전 커서(다음 쪽이 함께 실은 방을 빼던 때의 범위 이름)
  const old = encodeCursor('rooms:0', ['2026-01-01T00:00:00.000Z', 5]);
  const oldShelved = encodeCursor('rooms:1', ['2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', 5]);
  assert.deepEqual(await code(`/api/rooms?limit=5&cursor=${encodeURIComponent(old)}`), [400, 'bad_cursor']);
  assert.deepEqual(await code(`/api/rooms?limit=5&archived=1&cursor=${encodeURIComponent(oldShelved)}`), [400, 'bad_cursor']);
  assert.deepEqual(await code('/api/rooms?ids=abc'), [400, 'bad_rooms']);
  assert.deepEqual(await code('/api/rooms?ids=0'), [400, 'bad_rooms']);
  assert.deepEqual(await code(`/api/rooms?ids=${Array.from({ length: 101 }, (_, i) => i + 1).join(',')}`), [400, 'bad_rooms']);
  assert.equal((await small.get(`/api/rooms?ids=${Array.from({ length: 100 }, (_, i) => i + 1).join(',')}`, user)).status, 200);
  for (const path of ['/api/rooms?ids=1&limit=5', '/api/rooms?ids=1&counts=1', '/api/rooms?ids=1&cursor=x']) {
    const { status, body } = await small.get(path, user, 'en');
    assert.deepEqual([status, body.error.code, body.error.message], [400, 'bad_page', enErrors.bad_page_5], path);
  }
});

// P2 남은 일(설계 8.6): 커서 키가 잘리면 방이 빠지므로 exact 로 막고, 그래도 막혀 던지면 운영 로그에 어느 방의 어떤 키 길이였는지만 남겨요(값은 남기지 않음).
test('다음 쪽 커서를 만들지 못하면 500 과 운영 로그 room_page_cursor_failed(사람·방 번호·키 길이만, 키 값은 없음)', async () => {
  const user = 3;
  const db = small.srv.db;
  const long = `9${'z'.repeat(200)}`; // STR_MAX(120)보다 긴 정렬 키(보관함은 updated_at 이 첫 키)
  const shelved = db.prepare('SELECT r.id, r.updated_at FROM rooms r JOIN members m ON m.room_id = r.id AND m.user_id = ? WHERE r.archived = 1').all(user);
  assert.ok(shelved.length > 1, '보관한 방이 둘 넘게 있어야 해요');
  const put = db.prepare('UPDATE rooms SET updated_at = ? WHERE id = ?');
  const lines = [];
  const quiet = console.error;
  console.error = (line) => lines.push(String(line));
  try {
    for (const r of shelved) put.run(long, r.id);
    const { status } = await small.get('/api/rooms?archived=1&limit=1', user);
    assert.equal(status, 500);
  } finally {
    console.error = quiet;
    for (const r of shelved) put.run(r.updated_at, r.id);
  }
  const logged = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((l) => l?.msg === 'room_page_cursor_failed');
  assert.ok(logged, lines.join('\n'));
  assert.equal(logged.level, 'error');
  assert.equal(logged.userId, user);
  assert.equal(logged.archived, true);
  assert.ok(shelved.some((r) => r.id === logged.roomId));
  assert.equal(logged.keyLengths[0], long.length);
  assert.ok(!JSON.stringify(logged).includes('zzzz'), '키 값은 남기지 않음');
  // 되돌린 뒤에는 다시 200
  assert.equal((await small.get('/api/rooms?archived=1&limit=1', user)).status, 200);
});

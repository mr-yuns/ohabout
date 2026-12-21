// 방 목록 쪽 받기(GET /api/rooms?limit=&cursor=&counts=1, ids=): 설계 H4a·6장.
// - 매개변수가 없으면 예전 응답 그대로(옛 앱).
// - 쪽을 끝까지 이으면 전체 목록과 같은 방이고 겹치지 않으며, 줄마다 값이 전체 목록의 그 방과 같음.
// - 첫 쪽은 맨 앞 limit 개 + 그 뒤의 즐겨찾기·안 읽음·판정 대기 방, 다음 쪽부터는 그런 방을 뺌.
// - counts 는 앱의 배지 계산(railCounts·spaceBadges)과 같음.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDb, sessionKey } from '../src/db.js';
import { createRoomServer } from '../src/server.js';
import { addBlocks, addLatestEdges, fillRooms } from '../scripts/rooms-fixture.mjs';
import { sessionsFor } from '../scripts/scale-fixture.mjs';
import { railCounts } from '../../app/src/lib/navLists.js';
import { spaceBadges } from '../../app/src/lib/spaces.js';

const USERS = 10;
let dir, srv, base, tokens;
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ohabout-rooms-paging-'));
  const path = join(dir, 'rooms.db');
  const db = openDb(path);
  fillRooms(db, { seed: 5, users: USERS, rooms: 70, messages: 4000, memberRate: 0.6, realistic: false });
  addBlocks(db, { seed: 5, users: USERS });
  addLatestEdges(db, { seed: 5 });
  // 1번은 거의 다 읽고 즐겨찾기가 없는 사람(함께 싣는 방이 적음), 나머지는 무작위(함께 싣는 방이 많음)
  db.exec(`UPDATE members SET last_read_id = 1000000000, thread_floor = 1000000000 WHERE user_id = 1; DELETE FROM room_prefs WHERE user_id = 1;
    INSERT OR REPLACE INTO room_prefs (user_id, room_id, favorite, muted) SELECT 1, room_id, 1, 0 FROM members WHERE user_id = 1 AND room_id % 9 = 0`);
  tokens = sessionsFor(db, Array.from({ length: USERS }, (_, i) => i + 1), sessionKey);
  db.close();
  srv = createRoomServer({ dbPath: path, rateLimit: false, backupDir: '', purgeEmptyRooms: false, requestLog: 'off' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
});
after(() => { srv.close(); rmSync(dir, { recursive: true, force: true }); });

const get = async (path, user) => {
  const res = await fetch(base + path, { headers: { 'X-Room-Proto': '3', Authorization: `Bearer ${tokens.get(user)}` } });
  return { status: res.status, body: await res.json() };
};
const extra = (r) => r.favorite || r.unread > 0 || r.openRequests > 0;

async function walk(user, { archived, limit, counts = false }) {
  const pages = [];
  let path = `/api/rooms?limit=${limit}${archived ? '&archived=1' : ''}${counts ? '&counts=1' : ''}`;
  for (let guard = 0; guard < 200; guard++) {
    const { status, body } = await get(path, user);
    assert.equal(status, 200, JSON.stringify(body));
    pages.push(body);
    assert.equal(body.hasMore, body.next !== null);
    if (!body.next) return pages;
    path = `/api/rooms?limit=${limit}${archived ? '&archived=1' : ''}&cursor=${encodeURIComponent(body.next)}`;
  }
  throw new Error('끝나지 않음');
}

test('매개변수가 없으면 예전 모양(rooms 만), 쪽을 끝까지 이으면 전체와 같은 방·같은 값이고 겹치지 않음', async () => {
  let extrasSeen = 0;
  let multiPage = 0;
  for (let user = 1; user <= USERS; user++) {
    for (const archived of [false, true]) {
      const { body: plain } = await get(`/api/rooms${archived ? '?archived=1' : ''}`, user);
      assert.deepEqual(Object.keys(plain), ['rooms'], '옛 앱 응답에 새 필드가 없음');
      const full = plain.rooms;
      const at = new Map(full.map((r, i) => [r.id, i]));
      // 1·4·7 은 가벼운 값으로 고르는 길, 20 은 방이 쪽 크기의 3배 이하라 전체 줄로 고르는 길(사람마다 방 약 40개)
      for (const limit of [1, 4, 7, 20]) {
        const pages = await walk(user, { archived, limit });
        if (pages.length > 2) multiPage += 1;
        const all = pages.flatMap((p) => p.rooms);
        assert.equal(new Set(all.map((r) => r.id)).size, all.length, `겹침 없음: 사용자 ${user}, 보관 ${archived}, ${limit}`);
        assert.deepEqual(all.map((r) => r.id).sort((a, b) => a - b), full.map((r) => r.id).sort((a, b) => a - b), '전체와 같은 방');
        for (const r of all) assert.deepEqual(r, full[at.get(r.id)], `방 ${r.id} 의 값`);
        for (const p of pages) {
          const idx = p.rooms.map((r) => at.get(r.id));
          assert.deepEqual(idx, [...idx].sort((a, b) => a - b), '쪽 안의 순서는 전체 순서 그대로');
        }
        // 첫 쪽 = 맨 앞 limit 개 + 그 뒤의 함께 싣는 방(보관함은 없음), 다음 쪽에는 함께 싣는 방이 없음
        const head = full.slice(0, limit);
        const rest = full.slice(limit);
        const want = [...head, ...(archived ? [] : rest.filter(extra))].map((r) => r.id);
        assert.deepEqual(pages[0].rooms.map((r) => r.id), want);
        if (!archived) for (const p of pages.slice(1)) assert.ok(!p.rooms.some(extra), '다음 쪽은 함께 실은 방을 뺌');
        for (const p of pages.slice(1)) assert.ok(p.rooms.length <= limit);
        if (!archived) extrasSeen += rest.filter(extra).length;
      }
    }
  }
  assert.ok(extrasSeen > 50, `함께 싣는 방이 너무 적음: ${extrasSeen}`);
  assert.ok(multiPage > 10, `여러 쪽을 이은 경우가 너무 적음: ${multiPage}`);
});

test('counts: 첫 쪽에만, 앱의 막대 배지(railCounts)·공간 배지(spaceBadges)와 같음', async () => {
  for (let user = 1; user <= USERS; user++) {
    const { body: plain } = await get('/api/rooms', user);
    const { body: spaces } = await get('/api/spaces', user);
    const pages = await walk(user, { archived: false, limit: 5, counts: true });
    const { bySpace, ...rail } = pages[0].counts;
    assert.deepEqual(rail, railCounts(plain.rooms, {}));
    const want = spaceBadges(plain.rooms, spaces.spaces);
    assert.deepEqual(bySpace, JSON.parse(JSON.stringify(want)));
    for (const p of pages.slice(1)) assert.equal(p.counts, undefined, '다음 쪽에는 counts 가 없음');
    // counts 만 주면 기본 30개 쪽이에요
    const { body: only } = await get('/api/rooms?counts=1', user);
    assert.deepEqual(only.counts, pages[0].counts);
    assert.equal(only.rooms.length >= Math.min(30, plain.rooms.length), true);
  }
});

test('ids=: 내가 구성원인 방만(보관한 방 포함) 받은 번호 순서로, 값은 목록과 같음', async () => {
  const user = 2;
  const { body: open } = await get('/api/rooms', user);
  const { body: shelved } = await get('/api/rooms?archived=1', user);
  const mine = [...open.rooms, ...shelved.rooms];
  assert.ok(shelved.rooms.length > 0, '보관한 방이 있어야 해요');
  const pick = [shelved.rooms[0].id, open.rooms.at(-1).id, open.rooms[0].id];
  const stranger = Array.from({ length: 80 }, (_, i) => i + 1).find((id) => !mine.some((r) => r.id === id));
  const { status, body } = await get(`/api/rooms?ids=${[...pick, stranger, pick[1]].join(',')}`, user);
  assert.equal(status, 200);
  assert.deepEqual(Object.keys(body), ['rooms']);
  assert.deepEqual(body.rooms.map((r) => r.id), pick, '받은 순서, 구성원이 아닌 방·겹친 번호는 빠짐');
  for (const r of body.rooms) assert.deepEqual(r, mine.find((x) => x.id === r.id));
});

test('잘못된 쪽 크기·커서·번호는 400', async () => {
  const user = 3;
  const code = async (path) => { const { status, body } = await get(path, user); return [status, body.error?.code]; };
  assert.deepEqual(await code('/api/rooms?limit=0'), [400, 'bad_limit']);
  assert.deepEqual(await code('/api/rooms?limit=101'), [400, 'bad_limit']);
  assert.equal((await get('/api/rooms?limit=100', user)).status, 200);
  const shelvedNext = (await walk(user, { archived: true, limit: 1 }))[0].next;
  if (shelvedNext) assert.deepEqual(await code(`/api/rooms?limit=5&cursor=${encodeURIComponent(shelvedNext)}`), [400, 'bad_cursor'], '보관함 커서를 보통 목록에');
  assert.deepEqual(await code('/api/rooms?cursor=c1.zzz'), [400, 'bad_cursor']);
  assert.deepEqual(await code('/api/rooms?ids=abc'), [400, 'bad_rooms']);
  assert.deepEqual(await code('/api/rooms?ids=0'), [400, 'bad_rooms']);
  assert.deepEqual(await code(`/api/rooms?ids=${Array.from({ length: 101 }, (_, i) => i + 1).join(',')}`), [400, 'bad_rooms']);
  assert.equal((await get(`/api/rooms?ids=${Array.from({ length: 100 }, (_, i) => i + 1).join(',')}`, user)).status, 200);
  assert.deepEqual(await code('/api/rooms?ids=1&limit=5'), [400, 'bad_page']);
});

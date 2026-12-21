// 접속자 목록 쪽 받기(GET /api/online?members=1&limit=&cursor=&ids=)와 공간 목록 members=0, 1:1 대화 줄의 dm.spaceIds (설계 H1·H2, 6장).
//   · 매개변수가 없으면 예전 응답 그대로(옛 앱)
//   · 쪽을 끝까지 이으면 예전 앱이 그리던 순서(나 → 접속 중 → 접속 안 함, 묶음 안은 이름순)와 같은 사람·같은 줄, 수(online·total)도 같음
//   · 범위·숨김·메일 가림은 예전과 같고, 커서를 바꿔도 범위 밖 사람을 받을 수 없음
//   · 쪽 사이에 접속·이름이 바뀌어 이미 지난 자리로 옮겨 간 사람은 다음 쪽 late 로 옴(빠지는 사람 없음)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import WebSocket from 'ws';
import { openDb, sessionKey } from '../src/db.js';
import { createRoomServer } from '../src/server.js';
import { fillScale, sessionsFor } from '../scripts/scale-fixture.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const HIDDEN = [7, 11]; // 숨긴 계정(7번은 보는 사람으로도 씀)
let dir, srv, base, info, tokens, users, home;
const sockets = [];
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ohabout-online-paging-'));
  const path = join(dir, 'scale.db');
  const db = openDb(path);
  info = fillScale(db, { scale: 0.02 }); // 사용자 100명, 이름이 같은 사람도 있음
  db.prepare('UPDATE users SET directory_hidden = 1 WHERE id IN (SELECT value FROM json_each(?))').run(JSON.stringify(HIDDEN));
  users = db.prepare('SELECT id FROM users ORDER BY id').all().map((r) => r.id);
  tokens = sessionsFor(db, users, sessionKey);
  home = info.home;
  db.close();
  srv = createRoomServer({ dbPath: path, rateLimit: false, backupDir: '', presenceAwayMs: 0, presencePerMin: 1e9, purgeEmptyRooms: false, requestLog: 'off' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  // 셋에 한 명꼴로 앱을 켜 둠(접속 중), 숨긴 7번도
  for (const id of users.filter((u) => u % 3 === 0 || u === 7)) sockets.push(await open(id));
  await wait(100);
});
after(async () => {
  for (const s of sockets) s.terminate();
  await srv.close();
  rmSync(dir, { recursive: true, force: true });
});

function open(id) {
  return new Promise((resolve, reject) => {
    const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
    s.events = [];
    s.on('message', (m) => { const msg = JSON.parse(m); s.events.push(msg); if (msg.type === 'hello') resolve(s); });
    s.on('error', reject);
    s.on('open', () => s.send(JSON.stringify({ type: 'auth', token: tokens.get(id), proto: 3 })));
  });
}
async function get(path, uid) {
  const res = await fetch(base + path, { headers: { 'X-Room-Proto': '3', Authorization: `Bearer ${tokens.get(uid)}` } });
  return { status: res.status, text: await res.text() };
}
const json = async (path, uid) => {
  const r = await get(path, uid);
  return { status: r.status, ...JSON.parse(r.text) };
};
// 예전 앱이 전체 목록을 받아 그리던 순서(app/src/lib/onlineCount.js onlineRows): 나 → 접속 중 → 접속 안 함, 묶음 안은 이름순(안정 정렬)
const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ko');
function appOrder(list, me) {
  const mine = list.filter((u) => u.id === me);
  const rest = list.filter((u) => u.id !== me);
  return [...mine, ...rest.filter((u) => u.online).sort(byName), ...rest.filter((u) => !u.online).sort(byName)];
}
async function allPages(path, uid, limit) {
  const pages = [];
  let cursor = null;
  do {
    const r = await json(`${path}&limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, uid);
    assert.equal(r.status, 200, JSON.stringify(r));
    pages.push(r);
    cursor = r.next;
    assert.equal(r.hasMore, !!r.next);
    assert.ok(pages.length < 200);
  } while (cursor);
  return pages;
}
const scopes = () => [['all', '/api/online?members=1&all=1'], ['company', `/api/online?members=1&spaceId=${info.company}`], ['team', `/api/online?members=1&spaceId=${info.teams[0]}`]];

test('매개변수가 없으면 예전 응답 그대로(쪽 표시 없음, 이름순 전체)', async () => {
  const r = await json('/api/online?members=1&all=1', 1);
  assert.deepEqual(Object.keys(r), ['status', 'users', 'members', 'online', 'total']);
  assert.ok(!('paged' in r) && !('next' in r));
});

test('쪽을 끝까지 이으면 예전 앱이 그리던 순서·같은 줄, 수도 같음(범위 셋 × 보는 사람 여럿 × 쪽 크기 여럿)', async () => {
  const team = new Set((await json('/api/spaces', 1)).spaces.find((s) => s.id === info.teams[0])?.memberIds || []);
  let checked = 0;
  for (const viewer of [1, 2, 3, 7, 12, 30, 61, 99]) {
    for (const [name, path] of scopes()) {
      const old = await json(path, viewer);
      if (old.status !== 200) { // 속하지 않은 공간
        assert.ok(name !== 'all');
        assert.equal((await json(`${path}&limit=30`, viewer)).status, old.status, '쪽 모드도 같은 권한 검사');
        continue;
      }
      if (name === 'team') assert.ok(team.has(viewer) || viewer === 1);
      const want = appOrder(old.users, viewer);
      for (const limit of [1, 7, 30, 100]) {
        const pages = await allPages(path, viewer, limit);
        const got = pages.flatMap((p) => p.users);
        assert.deepEqual(got, want, `${name} 보는 사람 ${viewer} 쪽 ${limit}`);
        for (const p of pages) {
          assert.equal(p.members, true);
          assert.equal(p.paged, true);
          assert.equal(p.online, old.online);
          assert.equal(p.total, old.total);
          assert.ok(p.users.length <= limit);
        }
        assert.deepEqual(pages[0].onlineIds, want.filter((u) => u.online).map((u) => u.id), '첫 쪽의 접속 중 번호(나 포함)');
        assert.ok(pages.slice(1).every((p) => !('onlineIds' in p) && Array.isArray(p.late) && p.late.length === 0), '다음 쪽은 onlineIds 없음, 바뀐 사람 없음');
        assert.ok(!('late' in pages[0]));
        checked += 1;
      }
    }
  }
  assert.ok(checked >= 40);
  // 숨긴 본인(7번)은 맨 앞에 있고, 숨긴 다른 사람(11번)은 누구에게도 없음
  const hiddenView = (await allPages('/api/online?members=1&all=1', 7, 30)).flatMap((p) => p.users);
  assert.equal(hiddenView[0].id, 7);
  assert.ok(!hiddenView.some((u) => u.id === 11));
  assert.ok(!(await allPages('/api/online?members=1&all=1', 1, 30)).flatMap((p) => p.users).some((u) => HIDDEN.includes(u.id)));
});

test('잘못된 쪽 크기·커서·번호는 400, 다른 범위의 커서도 400, 커서로 범위 밖을 받을 수 없음', async () => {
  for (const limit of ['0', '101', 'abc', '-1', '1.5']) {
    const r = await json(`/api/online?members=1&all=1&limit=${limit}`, 1);
    assert.equal(r.status, 400);
    assert.equal(r.error.code, 'bad_limit');
  }
  const first = await json('/api/online?members=1&all=1&limit=5', 1);
  const teamFirst = await json(`/api/online?members=1&spaceId=${info.company}&limit=5`, 1);
  const bad = async (path) => {
    const r = await json(path, 1);
    assert.equal(r.status, 400, path);
    assert.equal(r.error.code, 'bad_cursor');
  };
  await bad('/api/online?members=1&all=1&cursor=nope');
  await bad(`/api/online?members=1&all=1&cursor=${encodeURIComponent(teamFirst.next)}`); // 공간 하나의 커서를 전체 보기에
  await bad(`/api/online?members=1&spaceId=${info.company}&cursor=${encodeURIComponent(first.next)}`); // 전체 보기의 커서를 공간 하나에
  const forge = (s, k) => `c1.${Buffer.from(JSON.stringify({ s, k })).toString('base64url')}`;
  await bad(`/api/online?members=1&all=1&cursor=${forge('online:all', [1, 5, 'a', 1])}`); // 없는 묶음
  await bad(`/api/online?members=1&all=1&cursor=${forge('online:all', [1, 1, 'a'])}`); // 키 개수
  await bad(`/api/online?members=1&all=1&cursor=${forge('online:all', [1, 1, 2, 3])}`); // 키 형
  // 속하지 않은 공간의 범위로 만든 커서: 커서는 권한을 주지 않음(공간 검사가 먼저)
  let outsider = 0;
  let notMine = 0;
  for (const u of users.filter((x) => x > 4 && !HIDDEN.includes(x))) {
    const space = (await json('/api/spaces', u)).spaces.map((s) => s.id);
    notMine = [info.company, ...info.teams].find((id) => !space.includes(id));
    if (notMine) { outsider = u; break; }
  }
  assert.ok(notMine, '속하지 않은 공간이 있는 사람');
  const r = await json(`/api/online?members=1&spaceId=${notMine}&cursor=${forge(`online:s:${notMine}`, [1, 1, '', 1])}`, outsider);
  assert.ok(r.status === 403 || r.status === 404, String(r.status));
  assert.ok(!r.users);
  // ids=: 100명까지, 형식이 틀리거나 limit·cursor 와 함께면 400
  for (const q of [`ids=${Array.from({ length: 101 }, (_, i) => i + 1).join(',')}`, 'ids=1,x', 'ids=', 'ids=0', 'ids=1&limit=5']) {
    const e = await json(`/api/online?members=1&all=1&${q}`, 1);
    assert.equal(e.status, 400, q);
    assert.equal(e.error.code, 'bad_people');
  }
});

test('ids=: 범위 안의 목록에 보이는 사람과 나만, 받은 번호 순서로, 줄은 목록과 같음', async () => {
  const viewer = 7; // 숨긴 사람: 본인에게는 보임
  const list = new Map((await json('/api/online?members=1&all=1', viewer)).users.map((u) => [u.id, u]));
  const companyIds = new Set((await json(`/api/online?members=1&spaceId=${info.company}`, 1)).users.map((u) => u.id));
  const want = [9, 7, 11, 3, 99999, 3, 2];
  const r = await json(`/api/online?members=1&all=1&ids=${want.join(',')}`, viewer);
  assert.equal(r.paged, true);
  assert.deepEqual(r.users, [9, 7, 3, 2].filter((id) => list.has(id)).map((id) => list.get(id)), '숨긴 11번·없는 번호는 빠지고 겹친 번호는 한 번');
  // 공간 하나: 그 공간 밖 사람은 빠짐
  const outside = users.filter((id) => !companyIds.has(id) && !HIDDEN.includes(id)).slice(0, 3);
  assert.equal(outside.length, 3);
  const inside = [...companyIds].slice(0, 3);
  const s = await json(`/api/online?members=1&spaceId=${info.company}&ids=${[...outside, ...inside].join(',')}`, 1);
  assert.deepEqual(s.users.map((u) => u.id), inside);
});

test('쪽 사이에 접속·이름이 바뀌어 지난 자리로 간 사람은 다음 쪽 late 로 옴(끝까지 받으면 빠지는 사람 없음)', async () => {
  const viewer = 2;
  const path = '/api/online?members=1&all=1';
  const old = await json(path, viewer);
  const order = appOrder(old.users, viewer);
  const onlineCount = order.filter((u) => u.online).length;
  // 첫 쪽이 접속 안 함 묶음 안쪽까지 오게
  const limit = onlineCount + 5;
  const first = await json(`${path}&limit=${limit}`, viewer);
  const seen = new Map(first.users.map((u) => [u.id, u]));
  const cursorName = first.users.at(-1).name;
  // (가) 아직 받지 않은 접속 안 함 사람이 접속(이미 지난 접속 중 묶음으로 감)
  const unseen = order.slice(limit).filter((u) => !u.online && u.id !== viewer && !HIDDEN.includes(u.id));
  const comer = unseen[0];
  sockets.push(await open(comer.id));
  // (나) 아직 받지 않은 사람의 이름을 받은 자리보다 앞으로 바꿈(접속 안 함 묶음의 지난 자리)
  const renamed = unseen.find((u) => u.id !== comer.id && byName(u, { name: cursorName }) > 0);
  const res = await fetch(`${base}/api/me`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', Authorization: `Bearer ${tokens.get(renamed.id)}` }, body: JSON.stringify({ name: '가가가' }) });
  assert.equal(res.status, 200);
  await wait(100);
  const rest = [];
  let cursor = first.next;
  const lates = [];
  while (cursor) {
    const p = await json(`${path}&limit=${limit}&cursor=${encodeURIComponent(cursor)}`, viewer);
    rest.push(...p.users);
    lates.push(...p.late);
    cursor = p.next;
  }
  assert.ok(!rest.some((u) => u.id === comer.id), '접속 중 묶음은 이미 지나서 쪽에는 없음');
  assert.ok(lates.some((u) => u.id === comer.id && u.online), '그래서 late 로 옴');
  assert.ok(lates.some((u) => u.id === renamed.id && u.name === '가가가'), '이름을 앞으로 바꾼 사람도 late 로 옴');
  for (const u of [...rest, ...lates]) seen.set(u.id, u);
  const now = await json(path, viewer);
  assert.deepEqual([...seen.keys()].sort((a, b) => a - b), now.users.map((u) => u.id).sort((a, b) => a - b), '끝까지 받으면 지금 목록의 사람이 모두 있음');
  // 바뀌지 않은 사람은 late 로 오지 않음
  assert.ok(lates.every((u) => u.id === comer.id || u.id === renamed.id));
});

test('GET /api/spaces?members=0: memberIds·hiddenIds 만 빠지고 나머지는 같음, 매개변수가 없으면 그대로', async () => {
  for (const uid of [1, 7, 40]) {
    const full = await json('/api/spaces', uid);
    const lite = await json('/api/spaces?members=0', uid);
    assert.ok(full.spaces.every((s) => Array.isArray(s.memberIds) && Array.isArray(s.hiddenIds)));
    assert.deepEqual(lite.spaces, full.spaces.map(({ memberIds, hiddenIds, ...rest }) => rest));
    assert.deepEqual(lite.spaces.map((s) => s.memberCount), full.spaces.map((s) => s.memberIds.length));
  }
});

test('1:1 대화 줄의 dm.spaceIds: 쪽 모드·ids·dmSpaces=1 에만, 값은 내 공간 가운데 상대가 구성원인 공간', async () => {
  const uid = 1;
  const spaces = (await json('/api/spaces', uid)).spaces;
  const plain = await json('/api/rooms', uid);
  const dms = plain.rooms.filter((r) => r.dm);
  assert.ok(dms.length > 0);
  assert.ok(dms.every((r) => !('spaceIds' in r.dm)), '예전 응답에는 없음');
  const expect = (r) => spaces.filter((s) => s.memberIds.includes(r.dm.userId)).map((s) => s.id);
  const withSpaces = await json('/api/rooms?dmSpaces=1', uid);
  assert.deepEqual(withSpaces.rooms.map(({ dm, ...rest }) => rest), plain.rooms.map(({ dm, ...rest }) => rest), '다른 칸은 같음');
  for (const r of withSpaces.rooms.filter((x) => x.dm)) assert.deepEqual(r.dm.spaceIds, expect(r));
  // 쪽 모드와 ids 에도
  const page = await json('/api/rooms?limit=100', uid);
  for (const r of page.rooms.filter((x) => x.dm)) assert.deepEqual(r.dm.spaceIds, expect(r));
  const byIds = await json(`/api/rooms?ids=${dms.slice(0, 5).map((r) => r.id).join(',')}`, uid);
  for (const r of byIds.rooms) assert.deepEqual(r.dm.spaceIds, expect(r));
});

// space.members 사건(설계 H2)과 presence 사건의 spaceIds·listed(설계 H1): 가입·승인으로 만든 작은 서버에서 봐요.
test('space.members: 공간 구성원이 바뀌면 바뀐 뒤의 구성원에게 joined·left·memberCount, presence 에 spaceIds·listed', async (t) => {
  const { appClient, openSocket, PROTO_HEADER } = await import('./support/client.js');
  const server = createRoomServer({ allowedDomain: 'example.invalid', rateLimit: false, backupDir: '', presenceAwayMs: 0 });
  t.after(() => server.close());
  await new Promise((resolve) => server.server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const response = await fetch(url + path, { method, headers: { ...PROTO_HEADER, 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, ...await response.json() };
  };
  const app = appClient(raw, { approve: 'grant' });
  const signup = async (email, name) => (await app('POST', '/api/signup', { email, name, password: 'fixture-password' })).user;
  const login = async (email) => (await app('POST', '/api/login', { email, password: 'fixture-password' })).token;
  const rootUser = await signup('root@example.invalid', '앱 관리자');
  const root = await login(rootUser.email);
  const bossUser = await signup('boss@example.invalid', '대표');
  await app('POST', `/api/admin/users/${bossUser.id}`, { status: 'active' }, root);
  const boss = await login(bossUser.email);
  const U = {};
  const T = {};
  for (const k of ['staff', 'ops', 'quiet']) {
    U[k] = await signup(`${k}@example.invalid`, k);
    assert.equal((await raw('PATCH', `/api/org/users/${U[k].id}`, { status: 'active' }, boss)).status, 200);
    T[k] = await login(`${k}@example.invalid`);
  }
  assert.equal((await raw('PUT', '/api/me/directory-hidden', { hidden: true }, T.quiet)).status, 200);
  const S = {};
  for (const k of ['staff', 'ops', 'quiet']) S[k] = await openSocket(WebSocket, url, T[k]);
  S.boss = await openSocket(WebSocket, url, boss);
  t.after(() => Object.values(S).forEach((s) => s.close()));
  const allSpace = (await raw('GET', '/api/spaces?members=0', undefined, boss)).spaces.find((s) => s.isDefault).id;
  const since = (s) => s.events.length;
  const membersEvents = (s, at) => s.events.slice(at).filter((e) => e.type === 'space.members');

  const team = (await app('POST', '/api/spaces', { name: '운영팀' }, boss)).space;
  let at = { staff: since(S.staff), ops: since(S.ops), boss: since(S.boss) };
  assert.equal((await app('POST', `/api/spaces/${team.id}/members`, { userId: U.staff.id }, boss)).status, 200);
  await wait(50);
  assert.deepEqual(membersEvents(S.boss, at.boss), [{ type: 'space.members', spaceId: team.id, memberCount: 2, joined: [U.staff.id] }]);
  assert.deepEqual(membersEvents(S.staff, at.staff), [{ type: 'space.members', spaceId: team.id, memberCount: 2, joined: [U.staff.id] }]);
  assert.deepEqual(membersEvents(S.ops, at.ops), [], '구성원이 아니면 받지 않음');
  at = { staff: since(S.staff), ops: since(S.ops) };
  assert.equal((await app('POST', `/api/spaces/${team.id}/members`, { userId: U.ops.id }, boss)).status, 200);
  await wait(50);
  assert.deepEqual(membersEvents(S.staff, at.staff), [{ type: 'space.members', spaceId: team.id, memberCount: 3, joined: [U.ops.id] }]);
  assert.deepEqual(membersEvents(S.ops, at.ops), [{ type: 'space.members', spaceId: team.id, memberCount: 3, joined: [U.ops.id] }]);
  at = { staff: since(S.staff), ops: since(S.ops) };
  assert.equal((await raw('DELETE', `/api/spaces/${team.id}/members/${U.ops.id}`, undefined, boss)).status, 200);
  await wait(50);
  assert.deepEqual(membersEvents(S.staff, at.staff), [{ type: 'space.members', spaceId: team.id, memberCount: 2, left: [U.ops.id] }]);
  assert.deepEqual(membersEvents(S.ops, at.ops), [], '빠진 사람은 받지 않음(spaces.changed 로 공간 목록을 다시 받음)');
  // 새 사람의 가입 승인(전체 워크스페이스 구성원이 늘어남): 예전에는 공간 알림이 없던 길
  at = { staff: since(S.staff) };
  const newbie = await signup('newbie@example.invalid', '새 사람');
  assert.equal((await raw('PATCH', `/api/org/users/${newbie.id}`, { status: 'active' }, boss)).status, 200);
  await wait(50);
  const joinedAll = membersEvents(S.staff, at.staff).filter((e) => e.spaceId === allSpace);
  assert.equal(joinedAll.length, 1);
  assert.deepEqual(joinedAll[0].joined, [newbie.id]);
  assert.equal(joinedAll[0].memberCount, (await raw('GET', '/api/spaces', undefined, boss)).spaces.find((s) => s.isDefault).memberIds.length);

  // presence: 숨긴 사람의 사건은 다른 사람에게 listed=false, 본인에게 listed=true. spaceIds 는 함께 쓰는 공간만
  at = { staff: since(S.staff), quiet: since(S.quiet) };
  S.quiet.send(JSON.stringify({ type: 'presence', away: true }));
  await wait(100);
  const quietSeen = S.staff.events.slice(at.staff).filter((e) => e.type === 'presence' && e.userId === U.quiet.id);
  assert.deepEqual(quietSeen.map((e) => [e.online, e.listed, e.spaceIds]), [[false, false, [allSpace]]]);
  const self = S.quiet.events.slice(at.quiet).filter((e) => e.type === 'presence' && e.userId === U.quiet.id);
  assert.deepEqual(self.map((e) => [e.online, e.listed]), [[false, true]]);
  at = { staff: since(S.staff) };
  S.boss.send(JSON.stringify({ type: 'presence', away: true }));
  await wait(100);
  const bossSeen = S.staff.events.slice(at.staff).filter((e) => e.type === 'presence' && e.userId === bossUser.id);
  assert.deepEqual(bossSeen.map((e) => [e.listed, [...e.spaceIds].sort((a, b) => a - b)]), [[true, [allSpace, team.id].sort((a, b) => a - b)]], '팀 공간도 함께 씀');
});

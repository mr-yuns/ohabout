// 접속자 목록 쪽 받기(GET /api/online?members=1&limit=&cursor=&ids=)와 공간 목록 members=0, 1:1 대화 줄의 dm.spaceIds (설계 H1·H2, 6장).
//   · 매개변수가 없으면 예전 응답 그대로(옛 앱)
//   · 쪽을 끝까지 이으면 예전 앱이 그리던 순서(나 → 접속 중 → 접속 안 함, 묶음 안은 이름순)와 같은 사람·같은 줄, 수(online·total)도 같음
//   · 범위·숨김·메일 가림은 예전과 같고, 커서를 바꿔도 범위 밖 사람을 받을 수 없음
//   · 쪽 사이에 접속·이름·숨김·공간 구성원이 바뀌어 이미 지난 자리로 옮겨 간 사람은 다음 쪽 late 로 옴(빠지는 사람 없음), 숨김을 켠 사람은 어디에도 없음
//   · 다시 켠 서버의 커서·너무 많은 late 는 reset(첫 쪽부터 다시), 바꾼 차례 번호는 400
//   · space.members 는 열쇠를 함께 올린 승인이 이어져도 joined 를 잃지 않고, 되돌린 트랜잭션은 사건·다시 읽기가 없음
import { test, before, after } from 'node:test';
import { DatabaseSync, StatementSync } from 'node:sqlite';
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
    s.uid = id;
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
const forge = (s, k) => `c1.${Buffer.from(JSON.stringify({ s, k })).toString('base64url')}`;
const unforge = (c) => JSON.parse(Buffer.from(c.slice(3), 'base64url').toString());
const call = (method, path, body, uid) => fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', Authorization: `Bearer ${tokens.get(uid)}` }, body: JSON.stringify(body) });
// 첫 쪽이 끝에서 두 번째 사람까지 오게(커서가 접속 안 함 묶음 끝 근처) 받아요.
async function firstNearEnd(path, uid) {
  const old = await json(path, uid);
  const order = appOrder(old.users, uid);
  const limit = order.length - 1;
  const first = await json(`${path}&limit=${limit}`, uid);
  assert.equal(first.users.length, limit);
  assert.ok(!order.at(-2).online, '커서는 접속 안 함 묶음에');
  return { first, limit, order, cursor: order.at(-2) };
}
async function restAfter(path, uid, limit, cursor) {
  const out = { users: [], late: [] };
  while (cursor) {
    const p = await json(`${path}&limit=${limit}&cursor=${encodeURIComponent(cursor)}`, uid);
    assert.equal(p.status, 200, JSON.stringify(p));
    assert.ok(!p.reset);
    out.users.push(...p.users);
    out.late.push(...p.late);
    cursor = p.next;
  }
  return out;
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

test('찾기(q=): 전체 목록을 이름·직함·보이는 이메일로 거른 것과 같은 사람·같은 줄·같은 순서, 최대 100명. 다른 쪽 매개변수와 함께면 400', async () => {
  let found = 0;
  for (const viewer of [1, 3, 7, 30]) {
    for (const [, path] of scopes()) {
      const old = await json(path, viewer);
      const some = old.status === 200 ? old.users.at(-1) : null;
      for (const text of [some?.name.slice(0, 2) || 'x', (some?.email || 'EXAMPLE').toUpperCase(), '없는이름zz']) {
        const r = await json(`${path}&q=${encodeURIComponent(text)}`, viewer);
        assert.equal(r.status, old.status, '같은 권한 검사');
        if (old.status !== 200) continue;
        const want = appOrder(old.users, viewer).filter((u) => [u.name, u.title, u.email].some((v) => String(v || '').toLowerCase().includes(text.toLowerCase())));
        assert.deepEqual(r.users, want.slice(0, 100));
        found += r.users.length;
      }
    }
  }
  assert.ok(found > 20, String(found));
  for (const extra of ['limit=5', 'cursor=x', 'ids=1']) assert.equal((await json(`/api/online?members=1&all=1&q=a&${extra}`, 1)).status, 400);
  assert.equal((await json('/api/online?members=1&all=1&q=%20&limit=5', 1)).paged, true, '빈 찾는 말은 없는 것과 같음');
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
  const [run, seq] = unforge(first.next).k;
  await bad(`/api/online?members=1&all=1&cursor=${forge('online:all', [run, seq, 5, 'a', 1])}`); // 없는 묶음
  await bad(`/api/online?members=1&all=1&cursor=${forge('online:all', [run, seq, 1, 'a'])}`); // 키 개수
  await bad(`/api/online?members=1&all=1&cursor=${forge('online:all', [run, seq, 1, 2, 3])}`); // 키 형
  await bad(`/api/online?members=1&all=1&cursor=${forge('online:all', [seq, 1, 'a', 1])}`); // 실행 번호가 없는 예전 모양
  // 차례 번호를 바꾼 커서: 지금보다 크거나 음수면 400, 서버 실행 번호가 다르면(다시 켠 서버) 첫 쪽부터 다시(reset)
  await bad(`/api/online?members=1&all=1&cursor=${forge('online:all', [run, seq + 1e9, 1, 'a', 1])}`);
  await bad(`/api/online?members=1&all=1&cursor=${forge('online:all', [run, -1, 1, 'a', 1])}`);
  const other = await json(`/api/online?members=1&all=1&cursor=${forge('online:all', ['other', seq, 1, 'a', 1])}`, 1);
  assert.deepEqual(other, { status: 200, members: true, paged: true, reset: true, users: [], next: null, hasMore: false });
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

test('쪽 사이에 공간에 들어온 사람·숨김을 끈 사람·접속을 끊은 사람도 지난 자리로 가면 late 로 옴', async () => {
  const viewer = 2;
  // (가) 공간에 들어옴: 팀 공간에서 뺐다가 첫 쪽을 받은 뒤 다시 넣음
  const team = info.teams[0];
  const tpath = `/api/online?members=1&spaceId=${team}`;
  const all = appOrder((await json(tpath, viewer)).users, viewer);
  const comer = all.find((u) => u.online && u.id !== viewer && u.id !== 1);
  assert.equal((await call('DELETE', `/api/spaces/${team}/members/${comer.id}`, undefined, 1)).status, 200);
  await wait(50);
  const t1 = await firstNearEnd(tpath, viewer);
  assert.ok(!t1.order.some((u) => u.id === comer.id));
  assert.equal((await call('POST', `/api/spaces/${team}/members`, { userId: comer.id }, 1)).status, 200);
  await wait(50);
  const t2 = await restAfter(tpath, viewer, t1.limit, t1.first.next);
  assert.deepEqual(t2.late.map((u) => u.id), [comer.id], '접속 중 묶음은 이미 지나서 late 로');
  assert.ok(!t2.users.some((u) => u.id === comer.id));

  // (나) 숨김을 끔: 스스로 숨었던 사람(접속 안 함, 이름이 커서보다 앞)이 첫 쪽을 받은 뒤 다시 보임
  const path = '/api/online?members=1&all=1';
  const now = appOrder((await json(path, viewer)).users, viewer);
  const shy = now.slice(0, -3).find((u) => !u.online && u.id !== viewer && byName(u, now.at(-2)) < 0);
  assert.equal((await call('PUT', '/api/me/directory-hidden', { hidden: true }, shy.id)).status, 200);
  await wait(50);
  const h1 = await firstNearEnd(path, viewer);
  assert.ok(!h1.order.some((u) => u.id === shy.id));
  assert.equal(h1.cursor.id, now.at(-2).id);
  assert.equal((await call('PUT', '/api/me/directory-hidden', { hidden: false }, shy.id)).status, 200);
  await wait(50);
  const h2 = await restAfter(path, viewer, h1.limit, h1.first.next);
  assert.deepEqual(h2.late.map((u) => u.id), [shy.id], '커서보다 앞자리라 late');
  assert.ok(!h2.users.some((u) => u.id === shy.id));

  // (다) 커서가 접속 안 함 묶음에 있을 때 접속 중이던 사람이 앱을 끔(접속 안 함 묶음의 지난 자리로 감)
  const o1 = await firstNearEnd(path, viewer);
  const leaver = o1.order.find((u) => u.online && u.id !== viewer && byName(u, o1.cursor) < 0 && sockets.some((s) => s.uid === u.id));
  const gone = sockets.filter((s) => s.uid === leaver.id);
  for (const s of gone) { s.terminate(); sockets.splice(sockets.indexOf(s), 1); }
  await wait(150);
  const o2 = await restAfter(path, viewer, o1.limit, o1.first.next);
  assert.deepEqual(o2.late.map((u) => [u.id, u.online]), [[leaver.id, false]]);
  sockets.push(await open(leaver.id));
  await wait(50);
});

test('쪽 사이에 숨김을 켠 사람은 다음 쪽·late·onlineIds 어디에도 없음', async () => {
  const viewer = 2;
  const path = '/api/online?members=1&all=1';
  const first = await json(`${path}&limit=5`, viewer);
  const order = appOrder((await json(path, viewer)).users, viewer);
  const hider = order.slice(10).find((u) => u.online && u.id !== viewer);
  assert.ok(first.onlineIds.includes(hider.id));
  assert.equal((await call('PUT', '/api/me/directory-hidden', { hidden: true }, hider.id)).status, 200);
  await wait(50);
  const rest = await restAfter(path, viewer, 5, first.next);
  assert.ok(![...rest.users, ...rest.late].some((u) => u.id === hider.id));
  const again = await json(`${path}&limit=5`, viewer);
  assert.ok(!again.onlineIds.includes(hider.id));
  assert.equal(again.total, first.total - 1);
  assert.equal(again.online, first.online - 1);
  assert.equal((await call('PUT', '/api/me/directory-hidden', { hidden: false }, hider.id)).status, 200);
});

test('late 가 쪽 크기의 3배를 넘으면 첫 쪽부터 다시 받으라고(reset) 답함', async () => {
  const viewer = 2;
  const path = '/api/online?members=1&all=1';
  const n1 = await firstNearEnd(path, viewer);
  // 접속 안 함이던 네 사람이 접속(이미 지난 접속 중 묶음으로 감)
  const comers = n1.order.slice(0, -2).filter((u) => !u.online && u.id !== viewer).slice(0, 4);
  assert.equal(comers.length, 4);
  const opened = [];
  for (const u of comers) opened.push(await open(u.id));
  await wait(100);
  const small = await json(`${path}&limit=1&cursor=${encodeURIComponent(n1.first.next)}`, viewer);
  assert.deepEqual(small, { status: 200, members: true, paged: true, reset: true, users: [], next: null, hasMore: false });
  const big = await json(`${path}&limit=2&cursor=${encodeURIComponent(n1.first.next)}`, viewer);
  assert.deepEqual(big.late.map((u) => u.id).sort((a, b) => a - b), comers.map((u) => u.id).sort((a, b) => a - b), '3배 이하면 그대로 late');
  for (const s of opened) s.terminate();
  await wait(100);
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

// 계정 승인이 상태를 쓴 뒤 열쇠를 저장하며 공간 구성원을 다시 읽어도(storeUserKeys → spaceIds) 바뀌기 전 값을 잃지 않아야 해요.
// 트랜잭션을 되돌리면(아무나 일으킬 수 있음: 없는 메모 고치기) 사건도, 견주려고 공간 구성원을 다시 읽는 일도 없어야 해요.
test('space.members: 열쇠를 함께 올린 승인이 이어져도 joined 를 잃지 않고, 되돌린 트랜잭션은 사건·다시 읽기가 없음', async (t) => {
  const { appClient, openSocket, PROTO_HEADER } = await import('./support/client.js');
  const tmp = mkdtempSync(join(tmpdir(), 'ohabout-space-members-'));
  const dbPath = join(tmp, 'room.db');
  const server = createRoomServer({ dbPath, rateLimit: false, backupDir: '', presenceAwayMs: 0 });
  const side = new DatabaseSync(dbPath); // 새 사람의 앱이 이미 열쇠를 요청해 둔 줄을 넣을 때만 씀
  t.after(async () => { side.close(); await server.close(); rmSync(tmp, { recursive: true, force: true }); });
  await new Promise((resolve) => server.server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.server.address().port}`;
  const bodies = [];
  let beforeApprove = null;
  const raw = async (method, path, body, token) => {
    bodies.push([method, path, body]);
    if (beforeApprove && method === 'POST' && path.startsWith('/api/admin/users/')) await beforeApprove();
    const response = await fetch(url + path, { method, headers: { ...PROTO_HEADER, 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, ...await response.json() };
  };
  const app = appClient(raw, { approve: 'grant' });
  const signup = async (email, name) => (await app('POST', '/api/signup', { email, name, password: 'fixture-password' })).user;
  const rootUser = await signup('root@example.invalid', '앱 관리자');
  const root = (await app('POST', '/api/login', { email: rootUser.email, password: 'fixture-password' })).token;
  const S = await openSocket(WebSocket, url, root);
  t.after(() => S.close());
  const allSpace = (await raw('GET', '/api/spaces?members=0', undefined, root)).spaces.find((s) => s.isDefault).id;
  // 앱이 열쇠를 준비한 뒤 요청이 닿기 전에 공간 구성원 캐시가 비는 경우(되돌린 트랜잭션이 비움). 새 사람의 열쇠 요청 줄이 있으면
  // 승인은 상태를 쓴 뒤 열쇠를 저장하며 요청을 채웠다고 알릴 구성원을 읽어요(storeUserKeys → spaceIds: 바뀐 뒤 값으로 캐시를 처음 채움).
  const memoMiss = () => fetch(`${url}/api/me/memos/AAAAAAAAAAAAAAAAAAAAAA`, { method: 'PATCH', headers: { ...PROTO_HEADER, 'content-type': 'application/json', authorization: `Bearer ${root}` }, body: '{"body":"x"}' }).then((r) => r.text());
  for (const n of [1, 2, 3]) {
    // 앱이 열쇠를 준비한(GET /api/keys 가 아직 구성원이 아닌 사람의 요청 줄을 지움) 뒤에 요청 줄이 생긴 것으로 흉내 내요.
    beforeApprove = n === 1 ? null : async () => {
      side.prepare("INSERT INTO key_requests (kind, target_id, user_id, review, created_at) VALUES ('space', ?, ?, 0, ?)").run(allSpace, who.id, new Date().toISOString());
      await memoMiss();
    };
    const who = await signup(`n${n}@d${n}.invalid`, `새 사람 ${n}`); // 회사마다 처음 가입한 사람이라 앱 관리자가 승인
    const at = S.events.length;
    const mark = bodies.length;
    assert.equal((await app('POST', `/api/admin/users/${who.id}`, { status: 'active' }, root)).status, 200);
    await wait(50);
    const sent = bodies.slice(mark).find(([m, p]) => m === 'POST' && p === `/api/admin/users/${who.id}`);
    assert.ok(sent[2].spaceKeys?.length, '승인하며 열쇠를 함께 올림');
    const seen = S.events.slice(at).filter((e) => e.type === 'space.members' && e.spaceId === allSpace);
    assert.deepEqual(seen, [{ type: 'space.members', spaceId: allSpace, memberCount: n + 1, joined: [who.id] }], `${n}번째 승인`);
  }
  beforeApprove = null;
  // 되돌린 트랜잭션: 공간 구성원을 읽는 질의(spaceMemberIds)를 세요
  const all = StatementSync.prototype.all;
  let reads = 0;
  StatementSync.prototype.all = function (...args) {
    if (this.sourceSQL.includes('SELECT sm.user_id FROM space_members')) reads += 1;
    return all.apply(this, args);
  };
  try {
    const at = S.events.length;
    for (let i = 0; i < 5; i++) assert.equal((await raw('PATCH', '/api/me/memos/AAAAAAAAAAAAAAAAAAAAAA', { body: 'x' }, root)).status, 404);
    await wait(50);
    assert.equal(reads, 0, '견주려고 다시 읽지 않음');
    assert.deepEqual(S.events.slice(at).filter((e) => e.type === 'space.members'), []);
  } finally {
    StatementSync.prototype.all = all;
  }
});

// 한 번 견줄 때 들어온 사람과 빠진 사람이 함께 있으면(같은 차례에 여러 사람이 바뀜) 들어온 사람에게는 left 를 빼고 보내요.
// 같은 차례의 두 바뀜은 HTTP 로는 만들기 어려워, 한 사람은 DB 에 바로 넣고(캐시가 모르는 바뀜) 다른 사람을 빼는 요청 하나로 한 번에 견주게 해요.
test('space.members: 한 번에 들어오고 빠지면 들어온 사람에게는 left 없이', async (t) => {
  const { appClient, openSocket, PROTO_HEADER } = await import('./support/client.js');
  const tmp = mkdtempSync(join(tmpdir(), 'ohabout-space-swap-'));
  const dbPath = join(tmp, 'room.db');
  const server = createRoomServer({ dbPath, allowedDomain: 'example.invalid', rateLimit: false, backupDir: '', presenceAwayMs: 0 });
  const side = new DatabaseSync(dbPath);
  t.after(async () => { side.close(); await server.close(); rmSync(tmp, { recursive: true, force: true }); });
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
  for (const k of ['stay', 'go', 'comer']) {
    U[k] = await signup(`${k}@example.invalid`, k);
    assert.equal((await raw('PATCH', `/api/org/users/${U[k].id}`, { status: 'active' }, boss)).status, 200);
    T[k] = await login(`${k}@example.invalid`);
  }
  const team = (await app('POST', '/api/spaces', { name: '운영팀' }, boss)).space;
  for (const k of ['stay', 'go']) assert.equal((await app('POST', `/api/spaces/${team.id}/members`, { userId: U[k].id }, boss)).status, 200);
  await wait(50);
  const S = {};
  for (const k of ['stay', 'comer']) S[k] = await openSocket(WebSocket, url, T[k]);
  t.after(() => Object.values(S).forEach((s) => s.close()));
  const at = { stay: S.stay.events.length, comer: S.comer.events.length };
  side.prepare('INSERT INTO space_members (space_id, user_id, is_admin, joined_at) VALUES (?, ?, 0, ?)').run(team.id, U.comer.id, new Date().toISOString());
  assert.equal((await raw('DELETE', `/api/spaces/${team.id}/members/${U.go.id}`, undefined, boss)).status, 200);
  await wait(50);
  const seen = (s, from) => s.events.slice(from).filter((e) => e.type === 'space.members' && e.spaceId === team.id);
  assert.deepEqual(seen(S.stay, at.stay), [{ type: 'space.members', spaceId: team.id, memberCount: 3, joined: [U.comer.id], left: [U.go.id] }]);
  assert.deepEqual(seen(S.comer, at.comer), [{ type: 'space.members', spaceId: team.id, memberCount: 3, joined: [U.comer.id] }], '들어온 사람에게는 left 없이');
});

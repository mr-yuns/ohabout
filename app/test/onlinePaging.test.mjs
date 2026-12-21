// 접속자 목록 쪽 받기(P5, 설계 H1·8장): Mac 막대 접속자 창과 폰 홈 접속자 시트가 함께 쓰는 lib/onlineCount.js createOnlineFeed + lib/pager.js 정렬 목록.
// - 첫 쪽(30명)만 받고, 화면이 끝 가까이 스크롤했을 때만 다음 쪽 하나. 끝(hasMore=false)이면 멈춤. 실패하면 스스로 다시 받지 않고 [다시 시도].
// - late 줄은 묶음·이름 자리에 끼움. 받기 전에 접속한 사람은 ids= 로 받아 받은 범위 안이면 바로 끼움.
// - reset·space.members·spaces.changed: 첫 쪽부터 다시 받되 숫자·받아 둔 줄은 그대로 두고 합침(0 이나 빈 목록으로 깜빡이지 않음).
// - 쪽을 모르는 옛 서버(paged 없음)는 예전처럼 한 번에 모두.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRoomServer } from '../../server/src/server.js';
import { appClient, PROTO_HEADER } from '../../server/test/support/client.js';
import { createPager } from '../src/lib/pager.js';
import { createOnlineFeed, onlineOrder, onlinePath, onlineRows, readOnline } from '../src/lib/onlineCount.js';

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const tick = async () => { for (let i = 0; i < 4; i += 1) await new Promise((r) => setImmediate(r)); };

// 손으로 끝내는 가짜 api: 부를 때마다 기다리는 요청 하나를 쌓아요.
function fakeApi() {
  const calls = [];
  const api = (method, path) => new Promise((resolve, reject) => calls.push({ method, path, resolve, reject }));
  return { api, calls };
}
const ME = 1;
const u = (id, name, online = false) => ({ id, name, online });
const names = (d) => d.people.map((x) => x.name);
const ALL = { id: 1, isDefault: true };
const TEAM = { id: 7, name: '운영팀' };

// 서버가 줄 첫 쪽·다음 쪽 응답
const first = (users, { next = 'c-1', online = 0, total = 0, onlineIds = [] } = {}) => ({ members: true, paged: true, users, online, total, onlineIds, next, hasMore: !!next });
const page = (users, { next = null, late = [], online = 0, total = 0 } = {}) => ({ members: true, paged: true, users, late, online, total, next, hasMore: !!next });

function startFeed(opts = {}) {
  const { api, calls } = fakeApi();
  const seen = [];
  const feed = createOnlineFeed({ api, onChange: (d) => seen.push(d), wait: 5, self: ME, limit: 3, ...opts });
  return { feed, calls, seen, last: () => seen.at(-1) };
}

test('정렬 목록 pager: 쪽은 (지난 끝, 이번 끝] 구간의 정답, late 는 받은 범위 안 정렬 자리, reset 은 첫 쪽 뒤 줄을 남김', async () => {
  const calls = [];
  const order = onlineOrder(ME);
  const p = createPager({ fetchPage: (cursor) => new Promise((resolve) => calls.push({ cursor, resolve })), cmp: order });
  const answer = (items, next = null, late = []) => calls.shift().resolve({ items, next, hasMore: !!next, late });
  let w = p.more(); answer([u(1, '나', true), u(2, '가', true), u(3, '다', false)], 'c1'); await w;
  w = p.more(); answer([u(4, '라', false), u(5, '마', false)], 'c2', [u(9, '나비', true)]); await w;
  assert.deepEqual(p.items.map((x) => x.id), [1, 2, 9, 3, 4, 5], 'late(지난 자리로 간 접속 중인 사람)는 이름 자리에');
  // 받은 범위 밖(끝 줄 '마' 뒤)은 넣지 않고, 범위 안이면 끼움
  p.upsert(u(10, '하', false));
  p.upsert(u(11, '바', true));
  assert.deepEqual(p.items.map((x) => x.id), [1, 2, 9, 11, 3, 4, 5]);
  // 첫 쪽부터 다시: 첫 쪽 구간(…'다'] 은 새 값으로, 그 뒤 줄('라'·'마')은 다음 쪽을 받을 때까지 남김. 구간 안에서 빠진 사람(9 나비)은 빠짐
  w = p.reset(); answer([u(1, '나', true), u(2, '가', true), u(11, '바', true), u(3, '다', false)], 'c1b'); await w;
  assert.deepEqual(p.items.map((x) => x.id), [1, 2, 11, 3, 4, 5], '첫 쪽 뒤 줄은 그대로(목록이 줄었다 다시 늘지 않음)');
  // 다음 쪽: ('다', '마'] 구간에서 4 가 빠지고 6 이 들어옴
  w = p.more(); answer([u(6, '라라', false), u(5, '마', false)], null); await w;
  assert.deepEqual(p.items.map((x) => x.id), [1, 2, 11, 3, 6, 5]);
  assert.equal(p.done, true);
  // 끝까지 받았으면 맨 뒤도 넣음
  p.upsert(u(10, '하', false));
  assert.deepEqual(p.items.map((x) => x.id), [1, 2, 11, 3, 6, 5, 10]);
});

test('쪽 이어 받기: 첫 쪽만 받고 more() 마다 다음 쪽 하나, 받는 중엔 더 부르지 않고, 끝이면 멈춤(스크롤하지 않으면 더 받지 않음)', async () => {
  const { feed, calls, last } = startFeed();
  feed.set({ space: ALL, spaces: [ALL], ready: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, '/api/online?all=1&members=1&limit=3');
  calls[0].resolve(first([u(1, '나', true), u(2, '가', true), u(3, '다', false)], { next: 'c 1', online: 2, total: 6, onlineIds: [1, 2] }));
  await tick();
  assert.deepEqual(names(last()), ['나', '가', '다']);
  assert.equal(last().paged, true);
  assert.equal(last().hasMore, true);
  assert.equal(last().total, 6);
  assert.equal(last().online, 2);
  await wait(30);
  assert.equal(calls.length, 1, '화면이 부르지 않으면(스크롤하지 않으면) 다음 쪽을 받지 않음');
  assert.equal(feed.more(), true);
  assert.equal(feed.more(), false, '받는 중이면 하나만');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].path, '/api/online?all=1&members=1&limit=3&cursor=c%201', '커서는 주소에 맞게 감쌈');
  assert.equal(last().loadingMore, true);
  calls[1].resolve(page([u(4, '라', false), u(5, '마', false), u(6, '바', false)], { next: 'c2', online: 2, total: 6 }));
  await tick();
  assert.deepEqual(names(last()), ['나', '가', '다', '라', '마', '바']);
  assert.equal(last().loadingMore, false);
  feed.more();
  calls[2].resolve(page([], { next: null, total: 6 }));
  await tick();
  assert.equal(last().hasMore, false);
  assert.equal(feed.more(), false, '끝까지 받았으면 더 부르지 않음');
  assert.equal(calls.length, 3);
  feed.stop();
});

test('실패하면 스스로 다시 받지 않고 moreFailed, [다시 시도](more)로 같은 커서부터 이어 받음. 첫 쪽 실패는 예전처럼 간격을 두고 다시', async () => {
  const { feed, calls, last } = startFeed({ retry: [10] });
  feed.set({ space: ALL, spaces: [ALL], ready: true });
  calls[0].resolve(first([u(1, '나', true), u(2, '가', true), u(3, '다', false)], { next: 'c1', online: 2, total: 5, onlineIds: [1, 2] }));
  await tick();
  feed.more();
  calls[1].reject(new Error('500'));
  await tick();
  assert.equal(last().moreFailed, true);
  assert.deepEqual(names(last()), ['나', '가', '다'], '받아 둔 줄 그대로');
  assert.equal(last().total, 5);
  await wait(40);
  assert.equal(calls.length, 2, '다음 쪽 실패는 스스로 다시 받지 않음');
  feed.more(); // [다시 시도]
  assert.equal(calls[2].path, '/api/online?all=1&members=1&limit=3&cursor=c1');
  assert.equal(last().moreFailed, false);
  calls[2].resolve(page([u(4, '라', false), u(5, '마', false)], { next: null, total: 5 }));
  await tick();
  assert.deepEqual(names(last()), ['나', '가', '다', '라', '마']);
  // 첫 쪽부터 다시 받기 실패: 숫자·줄 그대로, 간격을 두고 다시
  feed.refresh();
  await wait(20);
  assert.equal(calls.length, 4);
  calls[3].reject(new Error('500'));
  await tick();
  assert.equal(last().total, 5);
  assert.equal(last().people.length, 5);
  await wait(30);
  assert.equal(calls.length, 5, '첫 쪽은 다시 받음(retry 간격)');
  assert.equal(calls[4].path, '/api/online?all=1&members=1&limit=3');
  feed.stop();
});

test('late: 다음 쪽의 late 줄은 묶음·이름 자리에 끼우고, 받기 전에 접속한 사람은 ids= 로 받아 받은 범위 안이면 바로 끼움', async () => {
  const { feed, calls, last } = startFeed();
  feed.set({ space: TEAM, spaces: [ALL, TEAM], ready: true });
  calls[0].resolve(first([u(1, '나', true), u(2, '가', true), u(3, '마', true)], { next: 'c1', online: 3, total: 9, onlineIds: [1, 2, 3] }));
  await tick();
  // 받기 전에 접속: 지금 범위(팀 7) 사람, 목록에 보임 → 숫자는 바로, 줄은 ids= 로
  feed.presence(20, true, { spaceIds: [7], listed: true });
  assert.equal(last().online, 4);
  // 다른 팀만 함께 쓰는 사람·숨긴 사람은 무시
  feed.presence(21, true, { spaceIds: [8], listed: true });
  feed.presence(22, true, { spaceIds: [7], listed: false });
  assert.equal(last().online, 4);
  await wait(20);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].path, '/api/online?spaceId=7&members=1&ids=20');
  calls[1].resolve({ members: true, paged: true, users: [u(20, '다', true)] });
  await tick();
  assert.deepEqual(names(last()), ['나', '가', '다', '마'], "받은 범위 안('마' 앞)이라 바로 끼움");
  // 받은 범위 밖(끝 줄 '마' 뒤) 사람은 끼우지 않음: 다음 쪽에서 그 자리로 와요
  feed.presence(23, true, { spaceIds: [7], listed: true });
  await wait(20);
  calls[2].resolve({ members: true, paged: true, users: [u(23, '하', true)] });
  await tick();
  assert.deepEqual(names(last()), ['나', '가', '다', '마']);
  assert.equal(last().online, 5);
  // 받은 사람이 나감: 접속 안 함 묶음은 아직 받지 않은 범위라 빠짐(내려 받을 때 그 자리에)
  feed.presence(2, false, { spaceIds: [7], listed: true });
  assert.deepEqual(names(last()), ['나', '다', '마']);
  assert.equal(last().online, 4);
  // 다음 쪽: late(쪽 사이에 지난 자리로 간 사람)는 이름 자리에
  feed.more();
  calls[3].resolve(page([u(23, '하', true), u(2, '가', false), u(9, '나리', false)], { next: 'c2', late: [u(24, '라', true)], online: 5, total: 10 }));
  await tick();
  assert.deepEqual(names(last()), ['나', '다', '라', '마', '하', '가', '나리']);
  assert.equal(last().total, 10);
  feed.stop();
});

test('reset·space.members·spaces.changed: 첫 쪽부터 다시 받되 숫자·받아 둔 줄을 그대로 두고 합침, 받는 중이던 다음 쪽은 버림', async () => {
  const { feed, calls, seen, last } = startFeed();
  feed.set({ space: TEAM, spaces: [ALL, TEAM], ready: true });
  calls[0].resolve(first([u(1, '나', true), u(2, '가', true), u(3, '다', false)], { next: 'c1', online: 2, total: 7, onlineIds: [1, 2] }));
  await tick();
  feed.more();
  calls[1].resolve(page([u(4, '라', false), u(5, '마', false), u(6, '바', false)], { next: 'c2', total: 7 }));
  await tick();
  // 서버가 reset(다시 켬·쪽 사이 많이 바뀜): 첫 쪽부터 다시. 그동안 숫자·줄 그대로(0·빈 목록으로 깜빡이지 않음)
  feed.more();
  calls[2].resolve({ members: true, paged: true, reset: true, users: [], next: null, hasMore: false });
  await tick();
  assert.equal(calls.length, 4);
  assert.equal(calls[3].path, '/api/online?spaceId=7&members=1&limit=3');
  const during = seen.slice(-3);
  for (const d of during) {
    assert.equal(d.total, 7, '다시 받는 동안 전체 수 그대로');
    assert.equal(d.online, 2);
    assert.equal(d.people.length, 6, '다시 받는 동안 받아 둔 줄 그대로');
  }
  calls[3].resolve(first([u(1, '나', true), u(2, '가', true), u(8, '다라', false)], { next: 'c1b', online: 2, total: 8, onlineIds: [1, 2] }));
  await tick();
  // 첫 쪽 구간(…'다라'] 의 '다'(3)는 그사이 빠짐. 그 뒤 줄은 다음 쪽까지 그대로
  assert.deepEqual(names(last()), ['나', '가', '다라', '라', '마', '바']);
  assert.equal(last().total, 8);
  // space.members: 그 공간이면 빠진 사람은 바로 빼고 첫 쪽부터. 받는 중이던 다음 쪽은 버림
  feed.more();
  assert.equal(calls.length, 5);
  feed.spaceMembers({ type: 'space.members', spaceId: 7, memberCount: 7, left: [5] });
  assert.deepEqual(names(last()), ['나', '가', '다라', '라', '바']);
  await wait(20);
  assert.equal(calls.length, 6);
  assert.equal(calls[5].path, '/api/online?spaceId=7&members=1&limit=3');
  calls[4].resolve(page([u(99, '늦은 쪽', false)], { next: 'zz', total: 99 }));
  calls[5].resolve(first([u(1, '나', true), u(2, '가', true), u(8, '다라', false)], { next: 'c1c', online: 2, total: 7, onlineIds: [1, 2] }));
  await tick();
  assert.ok(!names(last()).includes('늦은 쪽'), '첫 쪽부터 다시 받으면 받는 중이던 다음 쪽은 버림');
  assert.equal(last().total, 7);
  // 다른 팀·전체 보기 밖 알림은 받지 않음
  feed.spaceMembers({ type: 'space.members', spaceId: 8, memberCount: 3, joined: [40] });
  feed.spacesChanged(8);
  await wait(20);
  assert.equal(calls.length, 6);
  feed.spacesChanged(7);
  await wait(20);
  assert.equal(calls.length, 7);
  feed.stop();
});

test('옛 서버 호환: 첫 응답에 paged 가 없으면 예전처럼 한 번에 모두(정렬·숫자는 받은 줄), more() 는 하지 않음', async () => {
  const { feed, calls, last } = startFeed();
  feed.set({ space: ALL, spaces: [{ ...ALL, memberIds: [1, 2, 3] }], ready: true });
  // members=1 은 알지만 쪽은 모르는 서버: limit 을 무시하고 모두
  calls[0].resolve({ members: true, users: [u(3, '다', false), u(1, '나', true), u(2, '가', true), u(4, '라', true)] });
  await tick();
  assert.equal(last().paged, false);
  assert.equal(last().legacy, false);
  assert.deepEqual(onlineRows(last().people, { id: ME }).map((x) => x.name), ['나', '가', '라', '다']);
  assert.equal(feed.more(), false);
  assert.equal(calls.length, 1);
  // 예전 규칙 그대로: 목록 안 사람 접속은 점만 고침
  feed.presence(3, true);
  assert.equal(last().people.find((x) => x.id === 3).online, true);
  feed.stop();
  // members=1 도 모르는 옛 서버: 접속 중인 사람만(legacy)
  const old = startFeed();
  old.feed.set({ space: ALL, spaces: [ALL], ready: true });
  old.calls[0].resolve({ users: [u(1, '나')], total: 4 });
  await tick();
  assert.equal(old.last().legacy, true);
  assert.equal(old.last().paged, false);
  assert.equal(old.feed.more(), false);
  old.feed.stop();
});

test('화면: Mac 막대 창·폰 시트는 끝 가까이 스크롤할 때만 다음 쪽, 받는 중 불러오는 중, 실패하면 끝에 [다시 시도], 숫자는 서버 값', () => {
  const rail = src('src/components/Rail.jsx');
  assert.match(rail, /<div className="online-list" onScroll=\{nearEnd\}>/);
  assert.match(rail, /if \(hasMore && !loadingMore && !moreFailed && el\.scrollHeight - el\.scrollTop - el\.clientHeight <= el\.clientHeight\) onMore\?\.\(\);/);
  assert.match(rail, /moreFailed && \(\n\s+<div className="menu-empty online-more" role="status">\n\s+\{t\('nav\.rail\.onlineMoreFailed'\)\} <button type="button" className="btn text sm" onClick=\{\(\) => onMore\?\.\(\)\}>\{t\('common\.retry'\)\}<\/button>/);
  assert.match(rail, /t\('nav\.rail\.onlineHeadAll', \{ n: count \?\? 0, total: total \?\? list\.length \}\)/);
  const app = src('src/App.jsx');
  assert.match(app, /onlineTotal=\{spaceOnline\.total\}/);
  assert.match(app, /onlineHasMore=\{spaceOnline\.hasMore\} onlineLoadingMore=\{spaceOnline\.loadingMore\} onlineMoreFailed=\{spaceOnline\.moreFailed\} onOnlineMore=\{spaceOnline\.more\}/);
  assert.match(app, /onlineFeed\.current\?\.presence\(msg\.userId, msg\.online, msg\);/);
  assert.match(app, /if \(msg\.type === 'space\.members'\) \{/);
  assert.match(app, /onlineFeed\.current\?\.spaceMembers\(msg\);/);
  const phone = src('../mobile/src/ui/OnlinePeople.jsx');
  assert.match(phone, /const box = listEl\?\.closest\('\.sheet-items'\);/);
  assert.match(phone, /<ul ref=\{setListEl\} className="rows sheet-people online-people">/, '시트가 내용을 늦게 그려도 목록이 붙을 때 칸을 찾음');
  assert.match(phone, /box\.addEventListener\('scroll', onScroll, \{ passive: true \}\);/);
  assert.match(phone, /if \(p\.hasMore && !p\.loading && !p\.failed && box\.scrollHeight - box\.scrollTop - box\.clientHeight <= box\.clientHeight\) p\.more\(\);/);
  assert.match(phone, /feed\.moreFailed \? \(/);
  assert.match(phone, /presence\(m\.userId, m\.online, m\)/);
  assert.match(phone, /else if \(m\?\.type === 'space\.members'\) spaceMembers\(m\);/);
});

// 실제 서버: 쪽으로 끝까지 이은 목록이 예전 한 번에 받은 목록(onlineRows)과 같은 줄·순서·숫자
test('실제 서버: 쪽으로 이은 목록 = 예전 전체 목록, 첫 쪽은 30명, 숫자는 첫 쪽부터 전체', async (t) => {
  // 사람마다 다른 메일 도메인(회사 승인 없이 앱 관리자가 바로 승인)
  const server = createRoomServer({ rateLimit: false, backupDir: '' });
  t.after(() => server.close());
  await new Promise((resolve) => server.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const response = await fetch(base + path, { method, headers: { ...PROTO_HEADER, 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, ...await response.json() };
  };
  const app = appClient(raw, { approve: 'grant' });
  const signup = async (email, name) => (await app('POST', '/api/signup', { email, name, password: 'fixture-password' })).user;
  const root = await signup('root@example.invalid', '관리자');
  const token = (await app('POST', '/api/login', { email: root.email, password: 'fixture-password' })).token;
  const names = ['하늘', 'Zed', '가온', 'apple', '나래', '123', '다온', '라온', '마루', '바다'];
  for (let i = 0; i < 75; i += 1) {
    const user = await signup(`p${i}@d${i}.invalid`, `${names[i % names.length]}${Math.floor(i / names.length) || ''}`);
    assert.equal((await app('POST', `/api/admin/users/${user.id}`, { status: 'active' }, token)).status, 200);
  }
  const api = async (method, path) => {
    const r = await raw(method, path, undefined, token);
    if (r.status !== 200) throw Object.assign(new Error(r.error || 'fail'), { status: r.status });
    return r;
  };
  const whole = await api('GET', onlinePath(ALL));
  const want = onlineRows(readOnline(whole).people, root).map((x) => x.id);
  assert.equal(want.length, 76);
  const seen = [];
  const feed = createOnlineFeed({ api, onChange: (d) => seen.push(d), wait: 5, self: root.id });
  feed.set({ space: ALL, spaces: [ALL], ready: true });
  for (let i = 0; i < 50 && !(seen.at(-1)?.paged && !seen.at(-1).loadingMore); i += 1) await wait(10);
  assert.equal(seen.at(-1).people.length, 30, '첫 쪽은 30명');
  assert.equal(seen.at(-1).total, 76, '숫자는 첫 쪽부터 전체');
  let guard = 0;
  while (seen.at(-1).hasMore && guard < 10) {
    guard += 1;
    assert.equal(feed.more(), true);
    for (let i = 0; i < 50 && (seen.at(-1).loadingMore || seen.at(-1).people.length < Math.min(76, 30 * (guard + 1))); i += 1) await wait(10);
  }
  assert.equal(guard, 2, '76명은 쪽 셋');
  assert.deepEqual(onlineRows(seen.at(-1).people, root).map((x) => x.id), want, '쪽으로 이은 줄 = 예전 전체 목록(순서까지)');
  feed.stop();
});

test('H2 앱: 1:1 대화는 dm.spaceIds 로 공간을 가리고(없으면 옛 서버 memberIds), space.members 는 그 자리에서 고침', async () => {
  const { dmInSpace, visibleInSpace, dmSpaceOf } = await import('../src/lib/spaceGroups.js');
  const { inSpaceRoom, knowsMember, membersTouchMe, roomsAfterMembers, spacesAfterMembers } = await import('../src/lib/spaces.js');
  const team = { id: 7, name: '운영팀', memberCount: 3 };
  const home = { id: 1, isDefault: true, memberCount: 9 };
  const dmNew = { id: 50, dm: { userId: 4, spaceIds: [1, 7] } };
  const dmOut = { id: 51, dm: { userId: 5, spaceIds: [1] } };
  const dmOld = { id: 52, dm: { userId: 6 } };
  assert.equal(dmInSpace(dmNew, team), true);
  assert.equal(dmInSpace(dmOut, team), false);
  assert.equal(dmInSpace(dmOld, team), false, '새 서버(memberIds 없음)에 dm.spaceIds 없는 줄');
  assert.equal(dmInSpace(dmOld, { ...team, memberIds: [6] }), true, '옛 서버: memberIds 로');
  assert.equal(visibleInSpace(dmNew, team), true);
  assert.equal(visibleInSpace(dmOut, team), false);
  assert.equal(inSpaceRoom(dmOut, home), true);
  assert.equal(inSpaceRoom(dmNew, team), true);
  assert.equal(dmSpaceOf(dmNew, [team]).id, 7, '전체 공간이 없는 계정: 상대가 구성원인 공간');
  // knowsMember: 공간 목록에 memberIds 가 없으면(새 서버) 늘 앎 → 접속 사건마다 공간 목록을 다시 받지 않음
  assert.equal(knowsMember([home, team], 99), true);
  assert.equal(knowsMember([{ ...home, memberIds: [1] }], 99), false, '옛 서버는 예전 그대로');
  assert.equal(knowsMember([], 99), false);
  // space.members: 구성원 수와 1:1 대화 줄의 dm.spaceIds
  const ev = { type: 'space.members', spaceId: 7, memberCount: 4, joined: [5], left: [4] };
  const spaces = spacesAfterMembers([home, team], ev);
  assert.equal(spaces[1].memberCount, 4);
  assert.equal(spaces[0], home, '다른 공간은 그대로(같은 객체)');
  assert.deepEqual(spacesAfterMembers([{ ...team, memberIds: [1, 4] }], ev)[0].memberIds, [1, 5], '옛 모양(memberIds)도 맞춤');
  const rooms = roomsAfterMembers([dmNew, dmOut, dmOld, { id: 60, spaceId: 7 }], ev);
  assert.deepEqual(rooms[0].dm.spaceIds, [1], '빠진 상대');
  assert.deepEqual(rooms[1].dm.spaceIds, [1, 7], '들어온 상대');
  assert.equal(rooms[2], dmOld);
  const same = [dmOut];
  assert.equal(roomsAfterMembers(same, { spaceId: 7, memberCount: 3 }), same, '바뀐 사람이 없으면 같은 배열');
  assert.equal(membersTouchMe(ev, 5), true);
  assert.equal(membersTouchMe(ev, 9), false);
  // 목록 주소·ETag: 공간은 memberIds 없이, 방은 dm.spaceIds 와 함께. 두 주소 모두 ETag 로 받음
  const conn = src('core/connection.mjs');
  assert.match(conn, /'\/api\/rooms\?dmSpaces=1'/);
  assert.match(conn, /'\/api\/spaces\?members=0'/);
  assert.match(src('src/App.jsx'), /api\('GET', '\/api\/spaces\?members=0'\)/);
  assert.match(src('src/App.jsx'), /api\('GET', '\/api\/rooms\?dmSpaces=1'\)/);
  assert.match(src('../mobile/src/ui/MobileApp.jsx'), /Promise\.all\(\[room\.api\('GET', '\/api\/spaces\?members=0'\), room\.api\('GET', '\/api\/rooms\?dmSpaces=1'\)\]\)/);
  assert.match(src('../mobile/src/ui/MobileApp.jsx'), /if \(m\?\.type === 'space\.members'\) \{/);
  assert.match(src('electron/main.mjs'), /path === '\/api\/rooms' \|\| path === '\/api\/rooms\?dmSpaces=1'\)\) roomStates\.replace/);
  assert.match(src('src/dialogs/SpaceDialogs.jsx'), /exclude=\{space\.memberIds \|\| \[\]\}/);
});

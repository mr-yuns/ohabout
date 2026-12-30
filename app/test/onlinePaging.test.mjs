// 접속자 목록 쪽 받기(P5, 설계 H1·8장): Mac 막대 접속자 창과 폰 홈 접속자 시트가 함께 쓰는 lib/onlineCount.js createOnlineFeed + lib/pager.js 정렬 목록.
// - 첫 쪽(30명)만 받고, 화면이 끝 가까이 스크롤했을 때만 다음 쪽 하나. 끝(hasMore=false)이면 멈춤. 실패하면 목록 끝에 한 줄(MoreRow).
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
  assert.ok(feed.more());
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

test('실패하면 스스로 다시 받지 않고 moreFailed, more() 로 같은 커서부터 이어 받음. 첫 쪽 실패는 예전처럼 간격을 두고 다시', async () => {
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
  feed.more();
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

test('화면: Mac 막대 창·폰 시트는 끝 가까이 스크롤할 때만 다음 쪽, 받는 중 불러오는 중, 실패하면 끝에 한 줄(누르면 그 쪽만 다시, MoreRow), 숫자는 서버 값', () => {
  const rail = src('src/components/Rail.jsx');
  assert.match(rail, /<div ref=\{listEl\} className="online-list" style=\{!offline && find\.text \? hold : undefined\} onScroll=\{nearEnd\}>/);
  assert.match(rail, /if \(!find\.text && hasMore && !loadingMore && !moreFailed && el\.scrollHeight - el\.scrollTop - el\.clientHeight <= el\.clientHeight\) onMore\?\.\(\);/);
  assert.match(rail, /: <MoreRow loading=\{loadingMore\} failed=\{moreFailed\} text=\{t\('nav\.rail\.onlineMoreFailed'\)\} onMore=\{onMore\} \/>\)\}/);
  assert.doesNotMatch(rail, /common\.retry|useScreenFail/);
  assert.match(rail, /t\('nav\.rail\.onlineHeadAll', \{ n: count \?\? 0, total: total \?\? people\.length \}\)/);
  // 찾기 칸은 사람 수와 상관없이 늘(소유자 결정 2026-12-31), Mac·폰 같은 훅
  assert.match(rail, /^ +<label className="menu-search">.*readOnly=\{offline \|\| !people\}/m);
  assert.match(rail, /useOnlineFind\(/);
  const app = src('src/App.jsx');
  assert.match(app, /onlineTotal=\{spaceOnline\.total\}/);
  assert.match(app, /onlineHasMore=\{spaceOnline\.hasMore\} onlineLoadingMore=\{spaceOnline\.loadingMore\} onlineMoreFailed=\{spaceOnline\.moreFailed\} onOnlineMore=\{spaceOnline\.more\}/);
  assert.match(app, /onlineFeed\.current\?\.presence\(msg\.userId, msg\.online, msg\);/);
  assert.match(app, /if \(msg\.type === 'space\.members'\) \{/);
  assert.match(app, /onlineFeed\.current\?\.spaceMembers\(msg\);/);
  const phone = src('../mobile/src/ui/OnlinePeople.jsx');
  assert.match(phone, /const box = listEl\?\.closest\('\.sheet-items'\);/);
  assert.match(phone, /<ul ref=\{setListEl\} className="rows sheet-people online-people" style=\{keep\}>/, '시트가 내용을 늦게 그려도 목록이 붙을 때 칸을 찾음');
  assert.match(phone, /box\.addEventListener\('scroll', onScroll, \{ passive: true \}\);/);
  assert.match(phone, /if \(p\.hasMore && !p\.loading && !p\.failed && box\.scrollHeight - box\.scrollTop - box\.clientHeight <= box\.clientHeight\) p\.more\(\);/);
  assert.match(phone, /<MoreRow as="li" loading=\{feed\.loadingMore\} failed=\{feed\.moreFailed\} text=\{t\('nav\.rail\.onlineMoreFailed'\)\} onMore=\{feed\.more\} \/>/);
  assert.doesNotMatch(phone, /common\.retry|useScreenFail/);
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
    assert.ok(feed.more());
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
  assert.equal(dmInSpace(dmOld, team), true, '둘 다 모르면(새 서버 공간 목록에 dm.spaceIds 없는 줄) 보이는 것으로: 모른다고 다른 공간으로 옮기지 않음');
  assert.equal(dmInSpace(dmOld, { ...team, memberIds: [9] }), false, '옛 서버: memberIds 에 없으면 안 보임');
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
  // 방 목록은 쪽으로(설계 H4c, lib/roomFeed.js): 첫 쪽·다음 쪽 모두 dmSpaces=1, ids= 는 서버가 늘 dm.spaceIds 를 실음
  assert.match(src('src/App.jsx'), /createRoomFeed\(\{\n\s+request: \(path\) => api\('GET', path\),/);
  assert.match(src('src/lib/roomFeed.js'), /`\/api\/rooms\?dmSpaces=1&limit=\$\{limit\}&counts=1`/);
  assert.match(conn, /'\/api\/rooms\?dmSpaces=1&limit=30&counts=1'/);
  assert.match(src('../mobile/src/ui/MobileApp.jsx'), /Promise\.all\(\[room\.api\('GET', '\/api\/spaces\?members=0'\), feed\.reset\(/);
  assert.match(src('../mobile/src/ui/MobileApp.jsx'), /createRoomFeed\(\{\n\s+request: \(path\) => room\.api\('GET', path\),/);
  assert.match(src('../mobile/src/ui/MobileApp.jsx'), /if \(m\?\.type === 'space\.members'\) \{/);
  assert.match(src('electron/main.mjs'), /path === '\/api\/rooms' \|\| path === '\/api\/rooms\?dmSpaces=1'\)\) roomStates\.replace/);
  assert.match(src('src/dialogs/SpaceDialogs.jsx'), /exclude=\{\[\.\.\.\(space\.memberIds \|\| \[\]\), /);
});

// ── P5 검토 뒤 고침 ──

test('연 방의 공간 맞춤(App 스냅숏 경로): 팀 워크스페이스에서 연 1:1 대화는 목록 줄의 dm.spaceIds 로 보고, 모르면 옮기지 않음', async () => {
  const { roomSpaceToShow } = await import('../src/lib/spaceGroups.js');
  const all = { id: 1, isDefault: true, memberCount: 9 };
  const team = { id: 7, name: '운영팀', memberCount: 3 }; // 새 서버(members=0): memberIds 없음
  const spaces = [all, team];
  // 방 내용(dmSpaces 없이 받은 예전 모양)에는 dm.spaceIds 가 없음
  const snapRoom = { id: 50, spaceId: 1, dm: { userId: 4 } };
  const row = { id: 50, spaceId: 1, dm: { userId: 4, spaceIds: [1, 7] } };
  assert.equal(roomSpaceToShow(snapRoom, row, spaces, 7), null, '목록 줄: 상대가 팀 구성원 → 그대로');
  assert.equal(roomSpaceToShow(snapRoom, null, spaces, 7), null, '목록 줄이 없고 방 내용도 모름 → 전체 워크스페이스로 튀지 않음');
  assert.equal(roomSpaceToShow({ ...snapRoom, dm: { userId: 4, spaceIds: [1, 7] } }, null, spaces, 7), null, '방 내용의 dm.spaceIds(dmSpaces=1)');
  assert.equal(roomSpaceToShow(snapRoom, { ...row, dm: { userId: 4, spaceIds: [1] } }, spaces, 7).id, 1, '상대가 팀 구성원이 아님 → 전체 워크스페이스');
  assert.equal(roomSpaceToShow({ id: 60, spaceId: 7 }, null, spaces, 1), null, '전체 워크스페이스는 모든 방');
  assert.equal(roomSpaceToShow({ id: 61, spaceId: 8 }, null, [...spaces, { id: 8 }], 7).id, 8, '채널은 그 공간');
  // 옛 서버(memberIds 있음)는 예전 그대로
  assert.equal(roomSpaceToShow(snapRoom, null, [all, { ...team, memberIds: [1, 4] }], 7), null);
  assert.equal(roomSpaceToShow(snapRoom, null, [all, { ...team, memberIds: [1] }], 7).id, 1);
  // App: 방 내용은 dmSpaces=1 로 받고(미리 받기 포함), 공간 맞춤은 목록 줄을 먼저
  const app = src('src/App.jsx');
  assert.match(app, /api\('GET', `\/api\/rooms\/\$\{id\}\$\{query\}\$\{query \? '&' : '\?'\}dmSpaces=1&members=lite`\)/);
  assert.match(app, /api\('GET', `\/api\/rooms\/\$\{id\}\$\{query\}&dmSpaces=1&members=lite`\)/);
  assert.match(app, /const target = roomSpaceToShow\(snap\.room, roomsRef\.current\.find\(\(r\) => r\.id === snap\.room\.id\), spaces, spaceId\);/);
  // 메인: 방을 처음 여는 읽기(?dmSpaces=1)도 예전처럼 그 방의 작업 흐름을 한 번 봄(앞뒤·최신 쪽 읽기는 건너뜀)
  const main = src('electron/main.mjs');
  const roomRead = new RegExp(/const roomRead = method === 'GET' \? \/(.+)\/\.exec\(path\) : null;/.exec(main)[1]);
  assert.equal(roomRead.exec('/api/rooms/5')?.[1], '5');
  assert.equal(roomRead.exec('/api/rooms/5?dmSpaces=1')?.[1], '5');
  assert.equal(roomRead.exec('/api/rooms/5?latest=1&dmSpaces=1'), null);
  assert.equal(roomRead.exec('/api/rooms/5?around=9&dmSpaces=1'), null);
});

test('실제 서버: 방 내용은 dmSpaces=1 일 때만 room.dm.spaceIds 를 싣고, 매개변수가 없으면 예전 그대로', async (t) => {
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
  const other = await signup('p1@d1.invalid', '가온');
  assert.equal((await app('POST', `/api/admin/users/${other.id}`, { status: 'active' }, token)).status, 200);
  const dm = await app('POST', '/api/dm', { userId: other.id }, token);
  const roomId = dm.room?.id ?? dm.id;
  assert.ok(Number.isSafeInteger(roomId), '1:1 대화를 만듦');
  const plain = await raw('GET', `/api/rooms/${roomId}?latest=1`, undefined, token);
  const withSpaces = await raw('GET', `/api/rooms/${roomId}?latest=1&dmSpaces=1`, undefined, token);
  assert.equal(plain.status, 200);
  assert.ok(!('spaceIds' in plain.room.dm), '매개변수가 없으면 예전 모양');
  const home = (await raw('GET', '/api/spaces?members=0', undefined, token)).spaces.find((s) => s.isDefault);
  assert.deepEqual(withSpaces.room.dm.spaceIds, [home.id], '방 목록 줄과 같은 값');
  const listed = (await raw('GET', '/api/rooms?dmSpaces=1', undefined, token)).rooms.find((r) => r.id === roomId);
  assert.deepEqual(withSpaces.room.dm.spaceIds, listed.dm.spaceIds);
});

test('첫 쪽을 받는 동안 온 접속 사건: 숨긴 사람·범위 밖 사람은 숫자에 더하지 않음(sim3)', async () => {
  const { feed, calls, last } = startFeed();
  feed.set({ space: TEAM, spaces: [ALL, TEAM], ready: true });
  feed.presence(50, true, { spaceIds: [7], listed: false }); // 숨긴 사람
  feed.presence(60, true, { spaceIds: [1], listed: true }); // 다른 공간 사람
  feed.presence(70, true, { spaceIds: [7], listed: true }); // 범위 안 사람: 받는 동안 접속
  calls[0].resolve(first([u(1, '나', true), u(2, '가', true)], { next: null, online: 2, total: 3, onlineIds: [1, 2] }));
  await tick();
  assert.equal(last().online, 3, '범위 안 사람만 더함');
  // 검토자 모의(sim3) 그대로: 범위 안 사람 없이
  const s2 = startFeed();
  s2.feed.set({ space: TEAM, spaces: [ALL, TEAM], ready: true });
  s2.feed.presence(50, true, { spaceIds: [7], listed: false });
  s2.feed.presence(60, true, { spaceIds: [1], listed: true });
  s2.calls[0].resolve(first([u(1, '나', true), u(2, '가', true)], { next: null, online: 2, total: 2, onlineIds: [1, 2] }));
  await tick();
  assert.deepEqual({ online: s2.last().online, total: s2.last().total }, { online: 2, total: 2 });
  feed.stop();
  s2.feed.stop();
});

test('ids= 부하: 범위 밖 이름은 묻지 않고, 준비되지 않았으면 묻지 않고, 자리 비움·돌아옴이 오가도 같은 사람에게 거듭 묻지 않음', async () => {
  const { feed, calls, last } = startFeed();
  feed.set({ space: TEAM, spaces: [ALL, TEAM], ready: true });
  calls[0].resolve(first([u(1, '나', true), u(2, '가', true), u(3, '마', true)], { next: 'c1', online: 3, total: 9, onlineIds: [1, 2, 3] }));
  await tick();
  // 받은 범위 밖(끝 줄 '마' 뒤) 이름: 숫자만 고치고 묻지 않음
  feed.presence(23, true, { spaceIds: [7], listed: true, name: '하' });
  assert.equal(last().online, 4);
  await wait(20);
  assert.equal(calls.length, 1, '범위 밖 사람은 ids= 로 묻지 않음');
  // 범위 안 이름: 한 번 물어 끼움
  feed.presence(20, true, { spaceIds: [7], listed: true, name: '다' });
  await wait(20);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].path, '/api/online?spaceId=7&members=1&ids=20');
  calls[1].resolve({ members: true, paged: true, users: [u(20, '다', true)] });
  await tick();
  assert.deepEqual(names(last()), ['나', '가', '다', '마']);
  // 자리 비움 → 돌아옴을 여러 번: 받은 범위 밖으로 밀려 빠졌다가도 기억한 줄로 다시 끼우고, 다시 묻지 않음
  for (let i = 0; i < 3; i += 1) {
    feed.presence(20, false, { spaceIds: [7], listed: true, name: '다' });
    assert.deepEqual(names(last()), ['나', '가', '마'], '접속 안 함 묶음은 아직 받지 않은 범위');
    feed.presence(20, true, { spaceIds: [7], listed: true, name: '다' });
    assert.deepEqual(names(last()), ['나', '가', '다', '마']);
  }
  // 물었는데 없던 사람(이 범위에 보이지 않음)도 다시 묻지 않음
  feed.presence(21, true, { spaceIds: [7], listed: true, name: '라' });
  await wait(20);
  assert.equal(calls.length, 3);
  calls[2].resolve({ members: true, paged: true, users: [] });
  await tick();
  feed.presence(21, false, { spaceIds: [7], listed: true, name: '라' });
  feed.presence(21, true, { spaceIds: [7], listed: true, name: '라' });
  await wait(20);
  assert.equal(calls.length, 3, '없던 사람에게 다시 묻지 않음');
  // 준비되지 않았으면(끊김·화면이 뒤) 모아 둔 물음을 보내지 않음
  feed.presence(22, true, { spaceIds: [7], listed: true, name: '나무' });
  feed.set({ space: TEAM, spaces: [ALL, TEAM], ready: false });
  await wait(20);
  assert.equal(calls.length, 3, '준비되지 않은 동안 ids= 를 보내지 않음');
  feed.stop();
});

test('정렬이 어긋나도 이번 차례에 쪽으로 받은 줄은 뒤 쪽 구간 정리에서 빠지지 않고, 리셋 뒤 남겨 둔 줄은 고쳐도 남음', async () => {
  const order = onlineOrder(ME);
  // sim2: 서버는 '라'를 첫 쪽 끝('나') 앞에 둠 → 앱 정렬로는 '나' 뒤. 다음 쪽 구간('나', '마']에 들어가도 빠지지 않음
  {
    const asks = [];
    const p = createPager({ fetchPage: () => new Promise((r) => asks.push(r)), cmp: order });
    let w = p.more(); asks.shift()({ items: [u(1, '나', true), u(5, '가'), u(9, '라'), u(6, '나')], next: 'c1', hasMore: true }); await w;
    w = p.more(); asks.shift()({ items: [u(7, '다'), u(8, '마')], next: null, hasMore: false }); await w;
    assert.deepEqual(p.items.map((x) => x.name), ['나', '가', '나', '다', '라', '마']);
    assert.equal(p.done, true);
    // 첫 쪽부터 다시 받으면 이번 차례의 받은 줄을 새로 셈: 첫 쪽에 없고 다음 쪽 구간에도 없으면 빠짐(그사이 빠진 사람)
    w = p.reset(); asks.shift()({ items: [u(1, '나', true), u(5, '가'), u(6, '나')], next: 'c2', hasMore: true }); await w;
    w = p.more(); asks.shift()({ items: [u(7, '다'), u(8, '마')], next: null, hasMore: false }); await w;
    assert.deepEqual(p.items.map((x) => x.name), ['나', '가', '나', '다', '마'], "'라'는 이번 차례에 받지 않아 정리됨");
  }
  // sim 2) 리셋 뒤 남겨 둔 줄(첫 쪽 뒤)을 고쳐도 사라지지 않음
  {
    const asks = [];
    const p = createPager({ fetchPage: () => new Promise((r) => asks.push(r)), cmp: order });
    let w = p.more(); asks.shift()({ items: [u(1, '나', true), u(2, '가', true), u(3, '다')], next: 'c1', hasMore: true }); await w;
    w = p.more(); asks.shift()({ items: [u(4, '라'), u(5, '마')], next: null, hasMore: false }); await w;
    w = p.reset(); asks.shift()({ items: [u(1, '나', true), u(2, '가', true), u(3, '다')], next: 'c1b', hasMore: true }); await w;
    assert.deepEqual(p.items.map((x) => x.name), ['나', '가', '다', '라', '마']);
    p.upsert({ ...u(5, '마'), title: 'x' });
    assert.deepEqual(p.items.map((x) => x.name), ['나', '가', '다', '라', '마'], '남겨 둔 줄을 고쳐도 남음');
    p.upsert({ ...u(2, '가'), online: false });
    assert.deepEqual(p.items.map((x) => x.name), ['나', '가', '다', '라', '마'], '접속 안 함 묶음 자리로');
    // 남겨 둔 줄의 끝보다 뒤로 가면 빠짐(내려 받을 때 나와요)
    p.upsert({ ...u(4, '라'), name: '힣' });
    assert.deepEqual(p.items.map((x) => x.name), ['나', '가', '다', '마']);
    assert.equal(p.inRange(u(9, '나나')), true, 'inRange: 받은 범위(끝 줄 다) 안');
    assert.equal(p.inRange(u(9, '하')), false);
  }
});

test('리셋 실패 뒤 늦게 온 다음 쪽 결과는 버림(끝의 실패 표시와 재시도 타이머가 함께 뜨지 않음), A→B→A 로 빨리 바꿔도 버린 pager 의 쪽은 숫자를 바꾸지 않음', async () => {
  {
    const { feed, calls, last } = startFeed({ retry: [10000] });
    feed.set({ space: TEAM, spaces: [ALL, TEAM], ready: true });
    calls[0].resolve(first([u(1, '나', true), u(2, '가', true), u(3, '다')], { next: 'c1', online: 2, total: 9, onlineIds: [1, 2] }));
    await tick();
    assert.ok(feed.more());
    feed.refresh(); // 다음 쪽을 받는 중에 첫 쪽부터 다시
    await wait(20);
    assert.equal(calls.length, 3);
    calls[2].reject(new Error('net')); // 첫 쪽 다시 받기 실패 → 재시도 타이머
    await tick();
    calls[1].resolve(page([u(4, '라')], { next: 'c2' })); // 늦게 온 다음 쪽
    await tick();
    assert.equal(last().moreFailed, false, '끝의 실패 표시는 뜨지 않음(재시도 타이머가 맡음)');
    feed.stop();
  }
  {
    const { feed, calls, last } = startFeed();
    const B = { id: 8, name: '개발팀' };
    const sp = [ALL, TEAM, B];
    feed.set({ space: TEAM, spaces: sp, ready: true });
    calls[0].resolve(first([u(1, '나', true), u(2, '가', true), u(3, '다')], { next: 'c1', online: 2, total: 9, onlineIds: [1, 2] }));
    await tick();
    assert.ok(feed.more()); // A 의 다음 쪽(calls[1])을 받는 중에
    feed.set({ space: B, spaces: sp, ready: true }); // B 로(calls[2])
    feed.set({ space: TEAM, spaces: sp, ready: true }); // 다시 A 로(B 를 받은 뒤 새 pager)
    calls[2].resolve(first([u(1, '나', true)], { next: null, online: 1, total: 1, onlineIds: [1] }));
    await tick();
    assert.equal(calls.length, 4);
    calls[3].resolve(first([u(1, '나', true), u(2, '가', true)], { next: null, online: 2, total: 2, onlineIds: [1, 2] }));
    await tick();
    // 버린 A pager 의 다음 쪽이 늦게 옴: 숫자를 바꾸지 않음
    calls[1].resolve(page([u(4, '라')], { next: null, online: 50, total: 50 }));
    await tick();
    feed.presence(2, false, { spaceIds: [7], listed: true, name: '가' }); // 다시 그리게
    assert.deepEqual({ online: last().online, total: last().total, people: names(last()) }, { online: 1, total: 2, people: ['나', '가'] });
    feed.stop();
  }
});

test('내가 범위에 없는데 연결돼 있으면 목록 맨 위에 넣고 전체 수에도 더함(접속 수가 전체 수를 넘지 않음)', async () => {
  const { feed, calls, last } = startFeed();
  feed.set({ space: TEAM, spaces: [ALL, TEAM], ready: true });
  calls[0].resolve(first([u(2, '가', true), u(3, '다')], { next: null, online: 1, total: 2, onlineIds: [2] }));
  await tick();
  assert.equal(last().selfListed, false);
  assert.equal(last().selfIn, false);
  // 훅의 셈(useSpaceOnline): 나는 연결돼 있으면 접속 중, 목록에 없으면 전체 수에도 더함
  const hook = src('src/lib/onlineCount.js');
  assert.match(hook, /online: got\.online \+ \(self && !got\.selfIn \? 1 : 0\), total: got\.total \+ \(self && !got\.selfListed \? 1 : 0\)/);
  const d = last();
  const counts = { online: d.online + (d.selfIn ? 0 : 1), total: d.total + (d.selfListed ? 0 : 1) };
  assert.deepEqual(counts, { online: 2, total: 3 });
  assert.equal(onlineRows(d.people, { id: ME, name: '나' }).length, counts.total, '목록 줄 수 = 전체 수');
  feed.stop();
});

test('실제 서버(팀 범위): 쪽을 받는 사이에 사람이 접속해도(late) 너무 많이 바뀌어도(reset) 끝까지 받으면 지금 전체 목록·숫자와 같음', async (t) => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { openDb, sessionKey } = await import('../../server/src/db.js');
  const { fillScale, sessionsFor } = await import('../../server/scripts/scale-fixture.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-app-online-team-'));
  const path = join(dir, 'scale.db');
  const db = openDb(path);
  const info = fillScale(db, { scale: 0.02 }); // 사용자 100명, 이름이 같은 사람도 있음
  const team = info.teams[0];
  const members = db.prepare('SELECT m.user_id AS id, u.directory_hidden AS hidden FROM space_members m JOIN users u ON u.id = m.user_id WHERE m.space_id = ? ORDER BY m.user_id').all(team);
  const users = db.prepare('SELECT id FROM users ORDER BY id').all().map((r) => r.id);
  const tokens = sessionsFor(db, users, sessionKey);
  db.close();
  const viewer = members.find((m) => !m.hidden).id;
  const server = createRoomServer({ dbPath: path, rateLimit: false, backupDir: '', presenceAwayMs: 0, presencePerMin: 1e9, purgeEmptyRooms: false, requestLog: 'off' });
  await new Promise((r) => server.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.server.address().port}`;
  const sockets = [];
  t.after(async () => { for (const s of sockets) s.close(); await server.close(); rmSync(dir, { recursive: true, force: true }); });
  const open = (id, onEvent = null) => new Promise((resolve, reject) => {
    const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
    s.onmessage = (m) => { const msg = JSON.parse(m.data); if (msg.type === 'hello') resolve(s); onEvent?.(msg); };
    s.onerror = reject;
    s.onopen = () => s.send(JSON.stringify({ type: 'auth', token: tokens.get(id), proto: 3 }));
    sockets.push(s);
  });
  // 보는 사람의 요청(받은 응답을 적어 late·reset 이 실제로 났는지 봄)
  const answers = [];
  let inflight = 0;
  const api = async (method, p) => {
    inflight += 1;
    try {
      const res = await fetch(base + p, { method, headers: { ...PROTO_HEADER, Authorization: `Bearer ${tokens.get(viewer)}` } });
      const body = await res.json();
      if (res.status !== 200) throw Object.assign(new Error(body.error || 'fail'), { status: res.status });
      answers.push({ path: p, body });
      return body;
    } finally { inflight -= 1; }
  };
  const settle = async () => { for (let i = 0; i < 3; i += 1) { do await wait(30); while (inflight > 0); } };
  // 셋에 한 명꼴로 앱을 켜 둠(접속 중)
  for (const m of members.filter((x) => x.id % 3 === 0 && x.id !== viewer)) await open(m.id);
  const seen = [];
  const LIMIT = 5;
  const feed = createOnlineFeed({ api, onChange: (d) => seen.push(d), wait: 5, self: viewer, limit: LIMIT });
  // 보는 사람의 앱: 접속 사건을 feed 로(App·폰과 같음)
  await open(viewer, (msg) => {
    if (msg.type === 'presence') feed.presence(msg.userId, msg.online, msg);
    if (msg.type === 'space.members') feed.spaceMembers(msg);
  });
  await settle();
  const TEAMSP = { id: team, name: 'Team 1' };
  feed.set({ space: TEAMSP, spaces: [{ id: info.home, isDefault: true }, TEAMSP], ready: true });
  await settle();
  assert.equal(seen.at(-1).people.length, LIMIT, '첫 쪽');
  const fullNow = async () => {
    const whole = await api('GET', onlinePath(TEAMSP));
    return readOnline(whole).people.slice().sort(onlineOrder(viewer));
  };
  const offlineLater = async () => {
    const have = new Set(seen.at(-1).people.map((x) => x.id));
    return (await fullNow()).filter((x) => !x.online && !have.has(x.id) && x.id !== viewer);
  };
  // 받은 끝이 접속 안 함 묶음에 들 때까지 내려 받기(그래야 접속한 사람이 이미 지난 자리로 감)
  for (let guard = 0; seen.at(-1).people.at(-1).online && guard < 40; guard += 1) {
    assert.ok(feed.more());
    await settle();
  }
  assert.equal(seen.at(-1).people.at(-1).online, false);
  assert.equal(seen.at(-1).hasMore, true, '아직 받지 않은 사람이 남음');
  // (가) late: 아직 받지 않은 접속 안 함 두 사람이 접속(이미 지난 접속 중 묶음으로 감)
  for (const x of (await offlineLater()).slice(0, 2)) await open(x.id);
  await settle();
  assert.ok(feed.more());
  await settle();
  assert.ok(answers.some((a) => a.path.includes('cursor=') && a.body.late?.length > 0), '다음 쪽에 late 가 옴');
  // (나) reset: 접속 안 함 사람이 쪽 크기의 3배보다 많이 접속 → 다음 쪽이 reset → 첫 쪽부터 다시
  for (const x of (await offlineLater()).slice(0, LIMIT * 3 + 1)) await open(x.id);
  await settle();
  const firsts = answers.filter((a) => !a.path.includes('cursor=') && a.path.includes('limit=')).length;
  assert.ok(feed.more());
  await settle();
  assert.ok(answers.some((a) => a.body.reset === true), '서버가 reset 을 줌');
  assert.ok(answers.filter((a) => !a.path.includes('cursor=') && a.path.includes('limit=')).length > firsts, '첫 쪽부터 다시 받음');
  // 끝까지 받기(화면이 끝까지 스크롤)
  for (let guard = 0; seen.at(-1).hasMore && guard < 40; guard += 1) {
    assert.ok(feed.more());
    await settle();
  }
  assert.equal(seen.at(-1).hasMore, false);
  const want = await fullNow();
  const got = seen.at(-1);
  assert.deepEqual(got.people.map((x) => [x.id, x.online]), want.map((x) => [x.id, x.online]), '끝까지 받은 줄 = 지금 전체 목록(순서·접속 여부까지)');
  assert.equal(got.total, want.length);
  assert.equal(got.online, want.filter((x) => x.online).length);
  feed.stop();
});

test('다시 받기를 사이에 두고 늦게 온 빈 ids= 결과는 새 차례에 \'없음\'으로 남지 않음(그 사람이 다시 접속하면 다시 물어 끼움, sim4)', async () => {
  const { feed, calls, last } = startFeed({ limit: 30 });
  feed.set({ space: TEAM, spaces: [ALL, TEAM], ready: true });
  calls[0].resolve(first([u(1, '나', true), u(2, '가')], { next: null, online: 1, total: 2, onlineIds: [1] }));
  await tick();
  feed.presence(9, true, { spaceIds: [7], listed: true, name: '나비' });
  await wait(20);
  const asked = calls.find((c) => c.path.includes('ids='));
  assert.ok(asked, 'ids= 로 물음');
  // 그사이 구성원 바뀜 → 첫 쪽부터 다시
  feed.spaceMembers({ spaceId: 7, memberCount: 3, joined: [9] });
  await wait(20);
  calls.filter((c) => c.path.includes('limit=')).at(-1).resolve(first([u(1, '나', true), u(2, '가')], { next: null, online: 1, total: 3, onlineIds: [1] }));
  await tick();
  asked.resolve({ members: true, paged: true, users: [] }); // 지난 차례의 빈 결과가 늦게 옴
  await tick();
  feed.presence(9, true, { spaceIds: [7], listed: true, name: '나비' });
  await wait(20);
  const again = calls.filter((c) => c.path.includes('ids='));
  assert.equal(again.length, 2, '새 차례에 다시 물음');
  again[1].resolve({ members: true, paged: true, users: [u(9, '나비', true)] });
  await tick();
  assert.deepEqual(names(last()), ['나', '나비', '가']);
  feed.stop();
});

test('찾기(search): q= 로 물어 받은 줄을 이름·직함·이메일로 걸러요. q 를 모르는 옛 서버가 전체를 줘도 같아요', async () => {
  const { feed, calls } = startFeed();
  feed.set({ space: TEAM, spaces: [TEAM], ready: true });
  await tick();
  calls.shift().resolve(first([u(1, '나', true)]));
  await tick();
  const asked = feed.search('김 하');
  assert.equal(calls.at(-1).path, `${onlinePath(TEAM)}&q=${encodeURIComponent('김 하')}`);
  calls.at(-1).resolve({ members: true, users: [u(3, '김 하늘', true), u(4, '박서준'), { ...u(5, '최유나'), title: '김 하늘 비서' }, { ...u(6, '이도윤'), email: '김 하@example.com' }] });
  assert.deepEqual((await asked).map((x) => [x.id, x.online]), [[3, true], [5, false], [6, false]]);
  const failed = feed.search('박');
  calls.at(-1).reject(new Error('끊김'));
  await assert.rejects(failed);
  feed.stop();
});

// 목록 쪽 받기 공용 도우미(lib/pager.js): Mac 과 폰이 함께 써요.
// - 같은 id 는 나중 것으로 바꿈, 받는 중에 온 실시간 고침은 받은 결과 위에 다시 얹음, 실패하면 지난 목록 그대로.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPager } from '../src/lib/pager.js';

// 손으로 끝내는 가짜 서버: 부를 때마다 기다리는 요청 하나를 쌓아요.
function fakeServer() {
  const calls = [];
  const fetchPage = (cursor) => new Promise((resolve, reject) => calls.push({ cursor, resolve, reject }));
  const answer = (items, next = null) => calls.shift().resolve({ items, next, hasMore: !!next });
  const fail = () => calls.shift().reject(new Error('net'));
  return { calls, fetchPage, answer, fail };
}
const ids = (p) => p.items.map((x) => x.id);
const row = (id, extra = {}) => ({ id, name: `n${id}`, ...extra });
const byName = (a, b) => a.name.localeCompare(b.name) || a.id - b.id;

test('쪽을 차례로 받고 끝나면 done, 끝난 뒤 more() 는 부르지 않음', async () => {
  const s = fakeServer();
  let seen = 0;
  const p = createPager({ fetchPage: s.fetchPage, onChange: () => { seen += 1; } });
  assert.deepEqual([p.items, p.started, p.done, p.loading], [[], false, false, false]);
  const first = p.more();
  assert.equal(p.loading, true);
  assert.equal(s.calls[0].cursor, null);
  s.answer([row(1), row(2)], 'c1.a');
  assert.equal(await first, true);
  assert.deepEqual([ids(p), p.next, p.done, p.loading, p.started], [[1, 2], 'c1.a', false, false, true]);
  const second = p.more();
  assert.equal(p.more(), second, '받는 중에 다시 부르면 같은 요청을 기다림');
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0].cursor, 'c1.a');
  s.answer([row(3)]);
  await second;
  assert.deepEqual([ids(p), p.next, p.done], [[1, 2, 3], null, true]);
  assert.equal(await p.more(), false);
  assert.equal(s.calls.length, 0);
  assert.ok(seen >= 4);
});

test('hasMore 가 거짓이면 next 가 있어도 끝으로 봄', async () => {
  const p = createPager({ fetchPage: async () => ({ items: [row(1)], next: 'c1.x', hasMore: false }) });
  await p.more();
  assert.deepEqual([p.done, p.next], [true, null]);
});

test('같은 id 는 나중 것으로 바꾸고 자리는 그대로(겹쳐 받아도 한 줄)', async () => {
  const s = fakeServer();
  const p = createPager({ fetchPage: s.fetchPage });
  const a = p.more(); s.answer([row(1), row(2)], 'c1.a'); await a;
  const b = p.more(); s.answer([row(2, { name: 'new' }), row(3)], 'c1.b'); await b;
  assert.deepEqual(ids(p), [1, 2, 3]);
  assert.equal(p.items[1].name, 'new');
});

test('newer: 같은 id 를 합칠 때 더 최신 값을 남기고(있던 줄이 더 최신이면 그대로), 받는 중 온 고침은 그래도 이김', async () => {
  // 방 목록처럼 첫 쪽에 함께 실은 줄이 다음 쪽에 다시 와요. 최신 여부는 (activeAt, 마지막 글 번호)로 봐요.
  const newer = (a, b) => a.activeAt > b.activeAt || (a.activeAt === b.activeAt && a.lastId > b.lastId);
  const s = fakeServer();
  const p = createPager({ fetchPage: s.fetchPage, newer });
  const a = p.more(); s.answer([row(1, { activeAt: '05', lastId: 50 }), row(9, { activeAt: '03', lastId: 30 })], 'c1.a'); await a;
  p.upsert(row(9, { activeAt: '07', lastId: 70 })); // 실시간으로 새 글: 받은 줄보다 최신
  const b = p.more(); s.answer([row(2, { activeAt: '04', lastId: 40 }), row(9, { activeAt: '03', lastId: 30 })], 'c1.b'); await b;
  assert.equal(p.items.find((x) => x.id === 9).lastId, 70, '다시 온 오래된 줄이 최신 값을 덮지 않음');
  const c = p.more(); s.answer([row(1, { activeAt: '06', lastId: 60, name: 'fresh' })]); await c;
  assert.equal(p.items.find((x) => x.id === 1).name, 'fresh', '새로 받은 줄이 더 최신이면 바꿈');
  assert.equal(new Set(ids(p)).size, ids(p).length, '겹쳐 받아도 한 줄');
  // 받는 중에 온 고침은 newer 와 관계없이 이김(그 뒤의 실시간 값이에요)
  const q = createPager({ fetchPage: s.fetchPage, newer });
  const d = q.more(); s.answer([row(5, { activeAt: '09', lastId: 90 })], 'c1.x'); await d;
  const e = q.more(); q.upsert(row(5, { activeAt: '01', lastId: 10, name: 'live' })); s.answer([row(5, { activeAt: '09', lastId: 90 })]); await e;
  assert.equal(q.items[0].name, 'live');
  // newer 가 없으면 예전처럼 나중 것으로 바꿈
  const r = createPager({ fetchPage: s.fetchPage });
  const f = r.more(); s.answer([row(9, { lastId: 70 })], 'c1.y'); await f;
  const g = r.more(); s.answer([row(9, { lastId: 30 })]); await g;
  assert.equal(r.items[0].lastId, 30);
});

test('받는 중에 온 고침은 받은 결과 위에 다시 얹음(고친 값이 이기고 지운 줄은 빠짐)', async () => {
  const s = fakeServer();
  const p = createPager({ fetchPage: s.fetchPage, idOf: (x) => x.id });
  const a = p.more(); s.answer([row(1), row(2)], 'c1.a'); await a;
  const b = p.more();
  p.upsert(row(4, { online: true }), byName); // 받은 범위 밖(맨 뒤, 아직 끝이 아님): 지금은 넣지 않음
  p.remove(5); // 아직 받지 않은 줄을 지움
  p.upsert(row(1, { online: true })); // 받은 줄 고침(자리 그대로)
  assert.deepEqual(ids(p), [1, 2]);
  assert.equal(p.items[0].online, true);
  s.answer([row(1, { online: false }), row(3), row(4, { online: false }), row(5)], 'c1.b');
  await b;
  assert.deepEqual(ids(p), [1, 2, 3, 4]);
  assert.equal(p.items[0].online, true, '받는 중에 온 고침이 늦게 온 결과보다 나중');
  assert.equal(p.items[3].online, true);
  // 받기가 끝난 뒤의 결과에는 얹지 않음(지난 고침이 남지 않음)
  const c = p.more(); s.answer([row(6), row(5)]); await c;
  assert.deepEqual(ids(p), [1, 2, 3, 4, 6, 5]);
});

test('실패하면 지난 목록·커서 그대로, error 를 남기고 다시 이어 받을 수 있음', async () => {
  const s = fakeServer();
  const p = createPager({ fetchPage: s.fetchPage });
  const a = p.more(); s.answer([row(1)], 'c1.a'); await a;
  const b = p.more(); s.fail();
  assert.equal(await b, false);
  assert.deepEqual([ids(p), p.next, p.done, p.loading], [[1], 'c1.a', false, false]);
  assert.ok(p.error);
  const c = p.more();
  assert.equal(s.calls[0].cursor, 'c1.a');
  s.answer([row(2)]); await c;
  assert.deepEqual([ids(p), p.done, p.error], [[1, 2], true, null]);
  // fetchPage 가 바로 던져도 같음
  const q = createPager({ fetchPage: () => { throw new Error('sync'); } });
  assert.equal(await q.more(), false);
  assert.deepEqual([q.items, q.started, q.loading], [[], false, false]);
});

test('reset: 새 첫 쪽이 올 때까지 지난 목록을 보여 주고, 오면 바꿈. 늦게 온 지난 응답은 버림', async () => {
  const s = fakeServer();
  const p = createPager({ fetchPage: s.fetchPage });
  const a = p.more(); s.answer([row(1), row(2)], 'c1.a'); await a;
  const stale = p.more(); // 받는 중에 다시 연결
  const fresh = p.reset();
  assert.deepEqual(ids(p), [1, 2]);
  assert.equal(s.calls[1].cursor, null);
  s.calls[1].resolve({ items: [row(9), row(1)], next: 'c1.z', hasMore: true });
  await fresh;
  s.calls[0].resolve({ items: [row(3)], next: null, hasMore: false }); // 지난 요청이 늦게 옴
  assert.equal(await stale, false);
  assert.deepEqual([ids(p), p.next, p.done, p.loading], [[9, 1], 'c1.z', false, false]);
});

test('reset 실패: 지난 목록·커서·끝 표시 그대로', async () => {
  const s = fakeServer();
  const p = createPager({ fetchPage: s.fetchPage });
  const a = p.more(); s.answer([row(1)]); await a;
  assert.equal(p.done, true);
  const r = p.reset(); s.fail();
  assert.equal(await r, false);
  assert.deepEqual([ids(p), p.done, p.started, p.loading], [[1], true, true, false]);
});

test('upsert(cmp): 정렬 자리에 넣고, 끝까지 받았으면 맨 뒤도 넣음. 받은 범위 밖으로 밀린 줄은 빠짐', async () => {
  const s = fakeServer();
  const p = createPager({ fetchPage: s.fetchPage });
  const a = p.more(); s.answer([row(1, { name: 'b' }), row(2, { name: 'd' })], 'c1.a'); await a;
  p.upsert(row(3, { name: 'c' }), byName);
  assert.deepEqual(ids(p), [1, 3, 2]);
  p.upsert(row(4, { name: 'z' }), byName); // 아직 끝이 아니라 맨 뒤는 넣지 않음
  assert.deepEqual(ids(p), [1, 3, 2]);
  p.upsert(row(1, { name: 'zz' }), byName); // 이름이 바뀌어 받은 범위 밖으로: 내려 받을 때 다시 나옴
  assert.deepEqual(ids(p), [3, 2]);
  p.upsert(row(2, { name: 'a' }), byName); // 자리 옮김
  assert.deepEqual(ids(p), [2, 3]);
  const b = p.more(); s.answer([row(1, { name: 'zz' })]); await b;
  assert.equal(p.done, true);
  p.upsert(row(5, { name: 'zzz' }), byName); // 끝까지 받았으면 맨 뒤도 넣음
  assert.deepEqual(ids(p), [2, 3, 1, 5]);
  // cmp 가 없으면 새 줄은 맨 앞, 있던 줄은 제자리
  p.upsert(row(6));
  p.upsert(row(3, { name: 'x' }));
  assert.deepEqual(ids(p), [6, 2, 3, 1, 5]);
  p.remove(2);
  p.remove(99);
  assert.deepEqual(ids(p), [6, 3, 1, 5]);
});

test('첫 쪽·reset 을 받는 중에 새로 생긴 upsert 줄은 결과에 없어도 남음(remove 된 것은 빼고)', async () => {
  const s = fakeServer();
  const p = createPager({ fetchPage: s.fetchPage });
  const f = p.more();
  p.upsert(row(9)); // 첫 쪽을 받는 중에 생긴 줄
  s.answer([row(1)]); await f;
  assert.deepEqual(ids(p), [9, 1]);
  const r = p.reset();
  p.upsert(row(3, { name: 'new' })); // 서버가 질의한 뒤에 생긴 줄
  p.upsert(row(4));
  p.remove(4); // 받는 사이에 다시 지워진 줄은 넣지 않음
  s.answer([row(1), row(9)]); await r;
  assert.deepEqual(ids(p), [3, 1, 9]);
  assert.equal(p.items[0].name, 'new');
});

test('받는 중 upsert(cmp): 받은 범위 안이면 정렬 자리에, 밖이면 넣지 않음', async () => {
  const s = fakeServer();
  const p = createPager({ fetchPage: s.fetchPage });
  const f = p.more();
  p.upsert(row(5, { name: 'c' }), byName); // 범위 안(b 와 d 사이)
  p.upsert(row(6, { name: 'z' }), byName); // 맨 뒤, 아직 끝이 아님: 내려 받을 때 나옴
  s.answer([row(1, { name: 'b' }), row(2, { name: 'd' })], 'c1.a'); await f;
  assert.deepEqual(ids(p), [1, 5, 2]);
  const r = p.reset();
  p.upsert(row(7, { name: 'zz' }), byName); // 마지막 쪽이면 맨 뒤도 넣음
  s.answer([row(1, { name: 'b' }), row(2, { name: 'd' })]); await r;
  assert.deepEqual(ids(p), [1, 2, 7]);
});

test('폰도 같은 파일을 쓰고(@app/lib/pager.js), Electron·React 를 부르지 않음', () => {
  const text = readFileSync(new URL('../src/lib/pager.js', import.meta.url), 'utf8');
  assert.doesNotMatch(text, /^\s*import\s/m);
  assert.throws(() => createPager({}), TypeError);
});

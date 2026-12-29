// 목록 쪽 받기(커서) 공용 도우미(src/paging.mjs): 쪽 크기 읽기, 커서 만들기·풀기, LIMIT n+1 쪽 만들기, 행 비교 조각, 정렬 배열 찾기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { CURSOR_MAX, PAGE_DEFAULT, STR_MAX, decodeCursor, encodeCursor, pageOf, readLimit, seekSorted, seekSql } from '../src/paging.mjs';

const throwsKeyed = (fn, key, code, params) => assert.throws(fn, (e) => {
  assert.equal(e.key, key);
  assert.equal(e.code, code);
  assert.equal(e.status, 400);
  if (params) assert.deepEqual(e.params, params);
  return true;
});

test('readLimit: 없으면 기본값, 1..max 정수만 받고 틀리면 bad_limit(자리값 page=max)', () => {
  assert.equal(PAGE_DEFAULT, 50);
  assert.equal(readLimit(new URLSearchParams(''), { max: 200 }), 50);
  assert.equal(readLimit(new URLSearchParams('limit='), { def: 7, max: 200 }), 7);
  assert.equal(readLimit(new URLSearchParams('limit=1'), { max: 200 }), 1);
  assert.equal(readLimit(new URLSearchParams('limit=200'), { max: 200 }), 200);
  assert.equal(readLimit({ limit: 30 }, { max: 200 }), 30);
  assert.equal(readLimit({}, { def: 500, max: 500 }), 500);
  for (const bad of ['0', '201', '-1', '1.5', 'abc', '1e2', ' 5', '0x10', '9007199254740993']) {
    throwsKeyed(() => readLimit(new URLSearchParams({ limit: bad }), { max: 200 }), 'errors.bad_limit', 'bad_limit', { page: 200 });
  }
  assert.throws(() => readLimit({}, {}), TypeError);
});

test('커서: c1. + base64url(JSON) 로 만들고 같은 범위·모양이면 그대로 풀림', () => {
  const key = [0, '가나다', 42];
  const c = encodeCursor('online:all', key);
  assert.match(c, /^c1\.[A-Za-z0-9_-]+$/);
  assert.deepEqual(JSON.parse(Buffer.from(c.slice(3), 'base64url').toString('utf8')), { s: 'online:all', k: key });
  assert.deepEqual(decodeCursor(c, 'online:all', ['int', 'str', 'int']), key);
  // 없으면 null(첫 쪽)
  for (const none of [null, undefined, '']) assert.equal(decodeCursor(none, 'online:all', ['int']), null);
  // 숫자(실수)·이모지·따옴표도 그대로
  const odd = ['"a"\\b 😀', 1.5, 9];
  assert.deepEqual(decodeCursor(encodeCursor('rooms:0', odd), 'rooms:0', ['str', 'num', 'int']), odd);
});

test('커서: 다른 목록·틀린 형식·개수·형·너무 긴 것은 bad_cursor', () => {
  const good = encodeCursor('rooms:0', ['2026-01-01T00:00:00.000Z', 5]);
  const shape = ['str', 'int'];
  const body = (v) => 'c1.' + Buffer.from(typeof v === 'string' ? v : JSON.stringify(v), 'utf8').toString('base64url');
  const bad = [
    encodeCursor('rooms:1', ['2026-01-01T00:00:00.000Z', 5]), // 다른 범위(보관함 목록의 커서)
    good.replace('c1.', 'c2.'), // 다른 판
    good.slice(3), // 머리 없음
    'c1.', // 몸 없음
    'c1.***', // base64url 이 아님
    body('not json'),
    body([1, 2]), // 객체가 아님
    body({ s: 'rooms:0' }), // k 없음
    body({ s: 'rooms:0', k: ['a'] }), // 개수 틀림
    body({ s: 'rooms:0', k: [5, 5] }), // 형 틀림(str 자리에 수)
    body({ s: 'rooms:0', k: ['a', 1.5] }), // int 자리에 실수
    body({ s: 'rooms:0', k: ['a', '5'] }), // int 자리에 문자열
    body({ s: 'rooms:0', k: ['x'.repeat(STR_MAX + 1), 5] }), // 정렬값 문자열이 너무 긺
    'c1.' + 'A'.repeat(CURSOR_MAX), // CURSOR_MAX 넘음
    42, // 문자열이 아님
  ];
  for (const raw of bad) throwsKeyed(() => decodeCursor(raw, 'rooms:0', shape), 'errors.bad_cursor', 'bad_cursor');
  assert.throws(() => encodeCursor('', [1]), TypeError);
  assert.throws(() => encodeCursor('x', []), TypeError);
});

test('커서: 실제 최대 길이 이름·제목(ZWJ 이모지·한글)은 그대로 왕복하고, 한도를 넘는 값도 늘 풀리는 커서가 됨', () => {
  const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}'; // ZWJ 이모지 하나(UTF-16 11)
  const fill = (unit, n) => { let s = ''; while (s.length + unit.length <= n) s += unit; return s; };
  const scope = 'online:s:9007199254740991';
  const big = Number.MAX_SAFE_INTEGER;
  // 이름 30·방 제목 80(UTF-16) 그대로: 잘리지 않음
  for (const v of [fill(family, 30), fill(family, 80), '가'.repeat(80), fill('\u{1F600}', 80), 'x'.repeat(STR_MAX), '가'.repeat(STR_MAX), fill(family, STR_MAX)]) {
    const c = encodeCursor(scope, [v, big]);
    assert.ok(c.length <= CURSOR_MAX, `${v.length} → ${c.length}`);
    assert.deepEqual(decodeCursor(c, scope, ['str', 'int']), [v, big]);
  }
  // 보관함 목록 키(시각 둘 + id)
  const room = ['2026-12-21T00:00:00.000Z', '2026-12-21T00:00:00.000Z', big];
  assert.deepEqual(decodeCursor(encodeCursor('rooms:1', room), 'rooms:1', ['str', 'str', 'int']), room);
  // 한도를 넘는 값(아주 긴 문자열·짝 없는 서로게이트처럼 JSON 이 \uXXXX 로 적는 글자): 앞부분만 담고 늘 풀림
  for (const v of ['x'.repeat(5000), fill(family, 500), '\uD800'.repeat(STR_MAX), '\u0001'.repeat(STR_MAX), `${'a'.repeat(STR_MAX - 1)}\u{1F600}`]) {
    const c = encodeCursor(scope, [v, 'y'.repeat(STR_MAX), big]);
    assert.ok(c.length <= CURSOR_MAX);
    const [a, b, id] = decodeCursor(c, scope, ['str', 'str', 'int']);
    assert.equal(id, big);
    assert.ok(v.startsWith(a) && 'y'.repeat(STR_MAX).startsWith(b), '앞부분만 남음');
    assert.ok(!/[\uD800-\uDBFF]$/.test(a) || !/^[\uDC00-\uDFFF]/.test(v.slice(a.length)), '서로게이트 쌍을 가르지 않음');
  }
  assert.throws(() => encodeCursor('s'.repeat(CURSOR_MAX), [1]), TypeError);
});

test('커서 exact: 내림차순 목록(방 목록)은 키를 자르지 않고, 잘라야 하면 TypeError', () => {
  // 방 목록 키(시각 ISO 24자): exact 로도 그대로 왕복
  const room = ['2026-12-21T00:00:00.000Z', '2026-12-21T00:00:00.000Z', Number.MAX_SAFE_INTEGER];
  assert.deepEqual(decodeCursor(encodeCursor('rooms2:1', room, { exact: true }), 'rooms2:1', ['str', 'str', 'int']), room);
  // 잘려야 하는 키는 받지 않음(잘린 앞부분은 내림차순에서 원래 값보다 뒤라 그 사이의 줄이 빠짐)
  assert.throws(() => encodeCursor('rooms2:0', ['x'.repeat(STR_MAX + 1), 1], { exact: true }), TypeError);
  assert.throws(() => encodeCursor('rooms2:1', ['\u0001'.repeat(STR_MAX), '\u0001'.repeat(STR_MAX), 1], { exact: true }), TypeError, '전체가 CURSOR_MAX 를 넘어도');
  assert.doesNotThrow(() => encodeCursor('rooms2:0', ['x'.repeat(STR_MAX), 1], { exact: true }));
});

test('bad_cursor 문구: ko·en 모두 한 문장으로 있음', async () => {
  const { createI18n } = await import('../src/i18n/index.mjs');
  assert.match(createI18n('ko').t('errors.bad_cursor'), /^목록을 불러오지 못했어요\.$/);
  assert.match(createI18n('en').t('errors.bad_cursor'), /^Couldn't load the list\.$/);
});

test('pageOf: LIMIT n+1 로 읽은 줄에서 n 개와 다음 커서, 남는 줄이 없으면 next null', () => {
  const rows = [{ id: 1, n: 'a' }, { id: 2, n: 'b' }, { id: 3, n: 'c' }];
  const keyOf = (r) => [r.n, r.id];
  const p = pageOf(rows, 2, keyOf, 's');
  assert.deepEqual(p.items, rows.slice(0, 2));
  assert.equal(p.hasMore, true);
  assert.deepEqual(decodeCursor(p.next, 's', ['str', 'int']), ['b', 2]);
  assert.deepEqual(pageOf(rows, 3, keyOf, 's'), { items: rows, next: null, hasMore: false });
  assert.deepEqual(pageOf([], 3, keyOf, 's'), { items: [], next: null, hasMore: false });
});

test('seekSql: 행 비교 조각(ASC >, DESC <)과 SQLite 에서 이어 받기가 빠짐·겹침 없이 전체와 같음', () => {
  assert.equal(seekSql(['r.updated_at', 'r.id'], 'desc'), '(r.updated_at, r.id) < (?, ?)');
  assert.equal(seekSql(['name', 'id']), '(name, id) > (?, ?)');
  assert.throws(() => seekSql(['id; DROP TABLE x'], 'asc'), TypeError);
  assert.throws(() => seekSql([], 'asc'), TypeError);
  assert.throws(() => seekSql(['id'], 'up'), TypeError);

  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, at TEXT NOT NULL, grp INTEGER NOT NULL)');
  const ins = db.prepare('INSERT INTO t (id, at, grp) VALUES (?, ?, ?)');
  // 정렬값이 겹치는 줄이 많게(같은 at·grp) 만들어 id 가 순서를 정하는지 봐요.
  for (let i = 1; i <= 237; i++) ins.run(i, `2026-01-0${1 + (i % 4)}`, i % 3);
  for (const dir of ['asc', 'desc']) {
    const order = dir === 'asc' ? 'ASC' : 'DESC';
    const all = db.prepare(`SELECT id FROM t ORDER BY grp ${order}, at ${order}, id ${order}`).all().map((r) => r.id);
    const first = db.prepare(`SELECT * FROM t ORDER BY grp ${order}, at ${order}, id ${order} LIMIT ?`);
    const after = db.prepare(`SELECT * FROM t WHERE ${seekSql(['grp', 'at', 'id'], dir)} ORDER BY grp ${order}, at ${order}, id ${order} LIMIT ?`);
    const seen = [];
    let cursor = null;
    for (let guard = 0; guard < 100; guard++) {
      const k = decodeCursor(cursor, 't', ['int', 'str', 'int']);
      const rows = k ? after.all(...k, 21) : first.all(21);
      const page = pageOf(rows, 20, (r) => [r.grp, r.at, r.id], 't');
      seen.push(...page.items.map((r) => r.id));
      if (!page.hasMore) break;
      cursor = page.next;
    }
    assert.deepEqual(seen, all, dir);
  }
  db.close();
});

test('seekSorted: 정렬된 배열에서 키 바로 다음 자리(같은 키는 건너뜀), 키가 사라져도 그 다음부터', () => {
  const coll = new Intl.Collator('ko').compare;
  const cmp = (a, b) => coll(a.name, b.name) || a.id - b.id;
  const sorted = [{ name: '가', id: 3 }, { name: '가', id: 9 }, { name: '나', id: 1 }, { name: 'ABC', id: 2 }, { name: '다', id: 5 }].sort(cmp);
  const at = (key) => seekSorted(sorted, key, cmp);
  sorted.forEach((item, i) => assert.equal(at(item), i + 1));
  assert.equal(at({ name: '', id: 0 }), 0); // 맨 앞보다 앞
  assert.equal(at({ ...sorted.at(-1), id: sorted.at(-1).id + 1 }), sorted.length); // 맨 뒤보다 뒤(한국어 정렬은 한글 다음에 라틴 글자)
  // 이미 본 사람이 명단에서 빠졌어도(이름을 바꿨거나 나감) 그 정렬값 다음부터 이어요(위치 번호를 쓰지 않음).
  const gone = { name: '가', id: 5 };
  assert.equal(sorted[at(gone)].id, 9);
  assert.equal(seekSorted([], { name: 'a', id: 1 }, cmp), 0);
});

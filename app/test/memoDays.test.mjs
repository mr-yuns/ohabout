// 달력의 날짜 셈(src/lib/memoDays.js): 윤년·달 끝·해 넘김, 글쇠가 옮겨 갈 날, 여섯 주, 시간대가 달라도 그날 그대로, 그날의 메모와 목록의 차례.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { calPage, calPick, addDays, addMonths, dayByKey, dayDate, dayKey, dayShort, dayTitle, memoLines, memoList, memosByDay, monthName, monthWeeks, sameMonth, weekNames } from '../src/lib/memoDays.js';
import { setLocale } from '../core/i18n/index.mjs';

test('날 옮기기: 윤년 2월·달 끝·해 넘김', () => {
  assert.equal(addDays('2028-02-28', 1), '2028-02-29', '2028년은 윤년');
  assert.equal(addDays('2026-02-28', 1), '2026-03-01');
  assert.equal(addDays('2100-02-28', 1), '2100-03-01', '100으로 나뉘는 해는 윤년이 아님');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2027-01-01', -1), '2026-12-31');
});

test('달 옮기기: 그 달에 없는 날이면 마지막 날로, 해도 넘어가요', () => {
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonths('2028-01-31', 1), '2028-02-29');
  assert.equal(addMonths('2026-12-31', 1), '2027-01-31');
  assert.equal(addMonths('2027-01-15', -1), '2026-12-15');
  assert.equal(addMonths('2026-10-31', -1), '2026-09-30');
  assert.ok(sameMonth('2026-12-01', '2026-12-31') && !sameMonth('2026-12-31', '2025-12-31'));
});

test('글쇠: 화살표는 하루·한 주, Home·End 는 그 주의 처음과 끝, PageUp·PageDown 은 한 달, 나머지 글쇠는 그대로 둬요', () => {
  const go = (key, day = '2026-12-30') => dayByKey(key, day); // 수요일
  assert.deepEqual(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].map((k) => go(k)), ['2026-12-29', '2026-12-31', '2026-12-23', '2027-01-06']);
  assert.deepEqual([go('Home'), go('End')], ['2026-12-27', '2027-01-02']);
  assert.deepEqual([go('PageUp', '2026-03-31'), go('PageDown', '2026-01-31')], ['2026-02-28', '2026-02-28']);
  assert.deepEqual(['Enter', ' ', 'Tab', 'a'].map((k) => go(k)), ['', '', '', '']);
});

test('한 달은 늘 여섯 주, 일요일부터 이어지는 42일이고 그 달의 날만 out 이 아니에요', () => {
  for (const [key, own] of [['2026-02-10', 28], ['2028-02-10', 29], ['2026-08-01', 31], ['2026-12-30', 31]]) {
    const weeks = monthWeeks(key);
    assert.deepEqual(weeks.map((w) => w.length), Array(6).fill(7));
    const days = weeks.flat();
    assert.equal(dayDate(days[0].key).getDay(), 0);
    for (let i = 1; i < 42; i += 1) assert.equal(days[i].key, addDays(days[i - 1].key, 1));
    assert.equal(days.filter((c) => !c.out).length, own, key);
  }
});

test('날은 이 기기의 시간대로 정하고, 서머타임에 자정이 없거나 하루가 23·25시간인 곳에서도 날이 밀리지 않아요', () => {
  const src = new URL('../src/lib/memoDays.js', import.meta.url).href;
  const code = `import(${JSON.stringify(src)}).then((m) => {
    const out = []; let k = '2026-01-01';
    for (let i = 0; i < 365; i += 1) { if (m.dayKey(m.dayDate(k)) !== k) out.push(k); const next = m.addDays(k, 1); if (next <= k || m.addDays(next, -1) !== k) out.push(k); k = next; }
    process.stdout.write(JSON.stringify([out, k, m.dayKey(new Date('2026-12-31T15:30:00Z'))]));
  });`;
  const now = { 'Asia/Seoul': '2027-01-01', 'America/New_York': '2026-12-31', 'America/Santiago': '2026-12-31', 'Pacific/Auckland': '2027-01-01', 'Pacific/Kiritimati': '2027-01-01' };
  for (const [TZ, day] of Object.entries(now)) {
    assert.deepEqual(JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, TZ }, encoding: 'utf8' })), [[], '2027-01-01', day], TZ);
  }
});

test('앱을 켠 채 다른 시간대로 옮겨도 달 이름·요일·날짜 글이 밀리지 않아요', () => {
  const src = (p) => JSON.stringify(new URL(p, import.meta.url).href);
  const code = `Promise.all([import(${src('../src/lib/memoDays.js')}), import(${src('../core/i18n/index.mjs')})]).then(([m, i]) => {
    const out = [];
    for (const l of ['ko', 'en']) for (const tz of ['America/New_York', 'Asia/Seoul', 'Pacific/Kiritimati']) { process.env.TZ = tz; i.setLocale(l); out.push([m.monthName('2026-12-01'), m.weekNames().join(''), m.dayShort('2026-12-15', '2026-12-30'), m.dayTitle('2026-12-15', new Date(2026, 11, 30))].join('|')); }
    process.stdout.write(JSON.stringify(out)); });`;
  const [a, b, c, d, e, f] = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' }));
  assert.equal(a, '12월|일월화수목금토|12월 15일|12월 15일 화요일');
  assert.deepEqual([b, c], [a, a]);
  assert.equal(d, 'December|SunMonTueWedThuFriSat|Dec 15|Tuesday, December 15');
  assert.deepEqual([e, f], [d, d]);
});

const memo = (id, over = {}) => ({ id, text: id, createdAt: '2026-12-01T01:00:00.000Z', pinned: false, rev: 1, ...over });
test('그날의 메모는 먼저 쓴 것부터, 날짜를 정하지 않은 메모는 달력에 없어요', () => {
  const days = memosByDay([memo('b', { day: '2026-12-30', createdAt: '2026-12-30T05:00:00.000Z' }), memo('a', { day: '2026-12-30', createdAt: '2026-12-29T05:00:00.000Z' }), memo('c'), memo('d', { day: '2026-12-31' })]);
  assert.deepEqual([...days].map(([k, rows]) => [k, rows.map((m) => m.id)]), [['2026-12-30', ['a', 'b']], ['2026-12-31', ['d']]]);
  assert.equal(memosByDay(null).size, 0);
});

test('목록은 고정한 것 먼저, 새 날짜부터. 날짜가 없으면 만든 날로 줄을 서요', () => {
  const list = [memo('old', { day: '2026-12-02' }), memo('loose', { createdAt: '2026-12-10T03:00:00.000Z' }), memo('new', { day: '2026-12-20' }), memo('pin', { day: '2026-01-01', pinned: true })];
  assert.deepEqual(memoList(list).map((m) => m.id), ['pin', 'new', 'loose', 'old']);
  assert.deepEqual(list.map((m) => m.id), ['old', 'loose', 'new', 'pin'], '받은 목록은 그대로');
});

test('메모 1,000개(긴 글 포함)도 한 번 그릴 때의 셈이 가벼워요: 제목은 앞부분만 보고, 견주기는 글자 그대로', () => {
  assert.deepEqual(memoLines('\n\n  첫 줄 \n\n둘째\n 셋째'), ['첫 줄', '둘째 셋째']);
  assert.deepEqual(memoLines(''), ['', '']);
  assert.ok(memoLines(`제목\n${'가'.repeat(10000)}`)[1].length < 500);
  const list = Array.from({ length: 1000 }, (_, i) => memo(`m${i}`, { day: addDays('2026-01-01', i % 400), createdAt: new Date(1.78e12 + i * 6e4).toISOString() }));
  assert.equal(memoList(list).length, 1000);
  assert.equal([...memosByDay(list).values()].flat().length, 1000);
});

test('이름: 한국어와 영어의 달·요일·날, 올해가 아니면 해도 보여요', (t) => {
  t.after(() => setLocale('ko'));
  const now = new Date(2026, 11, 30);
  setLocale('ko');
  assert.equal(monthName('2026-09-01'), '9월');
  assert.deepEqual(weekNames(), ['일', '월', '화', '수', '목', '금', '토']);
  assert.equal(dayTitle('2026-12-30', now), '12월 30일 수요일');
  assert.equal(dayTitle('2027-01-01', now), '2027년 1월 1일 금요일');
  assert.equal(dayShort('2026-12-30', '2026-12-30'), '오늘');
  assert.deepEqual([dayShort('2026-12-31', '2027-01-01'), dayShort('2027-01-01', '2026-12-31')], ['어제', '내일'], '해가 바뀌어도');
  setLocale('en');
  assert.deepEqual([monthName('2026-09-01'), monthName('2026-09-01', 'short')], ['September', 'Sep']);
  assert.deepEqual(weekNames(), ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
  assert.equal(dayTitle('2026-12-30', now), 'Wednesday, December 30');
  assert.equal(dayTitle('2027-01-01', now), 'Friday, January 1, 2027');
  assert.equal(dayShort('2025-12-30', '2026-12-30'), 'Dec 30, 2025');
  assert.equal(dayKey(now), '2026-12-30');
});

test('연도와 월 고르기: 달 열둘, 그 해가 든 열두 해. 한 쪽은 한 해 또는 열두 해이고 네 자리 연도를 벗어나지 않아요', () => {
  assert.deepEqual(calPick({ of: 'month', year: 2026 }), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  for (const year of [2016, 2026, 2027]) assert.deepEqual([calPick({ of: 'year', year })[0], calPick({ of: 'year', year }).at(-1)], [2016, 2027]);
  assert.equal(calPage({ of: 'month', year: 2026 }, 1).year, 2027);
  assert.equal(calPage({ of: 'year', year: 2026 }, -1).year, 2014);
  assert.equal(calPage({ of: 'year', year: 9995 }, 1).year, 9999);
});

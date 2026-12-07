import test from 'node:test';
import assert from 'node:assert/strict';
import { setLocale } from '../core/i18n/index.mjs';
import { clock, dayLabel, shortWhen, whenText, dateText, num, deletedLine, compareNames } from '../src/lib/format.js';

// 오늘을 2026-11-23(월) 오전 10시로 고정합니다.
const NOW = new Date(2026, 10, 23, 10, 0).getTime();
const sat = new Date(2026, 10, 21, 15, 20).toISOString(); // 이틀 전 토요일 오후 3:20
const yest = new Date(2026, 10, 22, 9, 5).toISOString();
const today = new Date(2026, 10, 23, 8, 30).toISOString();
const tomorrow = new Date(2026, 10, 24, 9, 5).toISOString();
const lastYear = new Date(2025, 10, 9, 15, 20).toISOString();

// 인자 없는 new Date()·Date.now() 만 고정 시각을 돌려주는 Date 로 바꿔요.
const RealDate = Date;
class FakeDate extends RealDate {
  constructor(...args) { super(...(args.length ? args : [NOW])); }
  static now() { return NOW; }
}
test.beforeEach(() => { globalThis.Date = FakeDate; });
test.afterEach(() => { globalThis.Date = RealDate; setLocale('ko'); });

test('ko: 기존 출력 그대로', () => {
  setLocale('ko');
  assert.equal(clock(sat), '오후 3:20');
  assert.equal(clock(new Date(2026, 10, 21, 0, 5).toISOString()), '오전 12:05');
  assert.equal(dayLabel(sat), '11월 21일 토요일');
  assert.equal(dayLabel(lastYear), '2025년 11월 9일 일요일');
  assert.equal(dayLabel(today), '오늘');
  assert.equal(dayLabel(yest), '어제');
  assert.equal(shortWhen(sat), '11월 21일');
  assert.equal(shortWhen(yest), '어제');
  assert.equal(shortWhen(today), '오전 8:30');
  assert.equal(whenText(yest), '어제 오전 9:05');
  assert.equal(whenText(today), '오늘 오전 8:30');
  assert.equal(whenText(tomorrow), '내일 오전 9:05');
  assert.equal(whenText(lastYear), '2025년 11월 9일 오후 3:20');
  assert.equal(dateText('2026-11-21'), '11월 21일');
  assert.equal(dateText('2026-11-21', { full: true, time: true }), '2026년 11월 21일 토요일 오전 12:00');
  assert.equal(dateText(sat, { full: true, time: true }), '2026년 11월 21일 토요일 오후 3:20');
  assert.equal(num(1234567), '1,234,567');
  assert.equal(deletedLine('민수', true), '내가 삭제한 메시지예요.');
  assert.equal(deletedLine('민수', false, '오후 3:20'), '민수 님이 삭제한 메시지예요. · 오후 3:20');
});

test('en: 영어 출력', () => {
  setLocale('en');
  assert.equal(clock(sat), '3:20 PM');
  assert.equal(clock(new Date(2026, 10, 21, 0, 5).toISOString()), '12:05 AM');
  assert.equal(clock(''), '');
  assert.equal(dayLabel(sat), 'Saturday, November 21');
  assert.equal(dayLabel(lastYear), 'Sunday, November 9, 2025');
  assert.equal(dayLabel(today), 'Today');
  assert.equal(dayLabel(yest), 'Yesterday');
  assert.equal(shortWhen(sat), 'Nov 21');
  assert.equal(shortWhen(yest), 'Yesterday');
  assert.equal(shortWhen(today), '8:30 AM');
  assert.equal(whenText(yest), 'Yesterday 9:05 AM');
  assert.equal(whenText(today), 'Today 8:30 AM');
  assert.equal(whenText(tomorrow), 'Tomorrow 9:05 AM');
  assert.equal(whenText(sat), 'Nov 21, 3:20 PM');
  assert.equal(whenText(lastYear), 'Nov 9, 2025, 3:20 PM');
  assert.equal(dateText('2026-11-21'), 'Nov 21');
  assert.equal(dateText(lastYear), 'Nov 9, 2025');
  assert.equal(dateText(sat, { full: true, time: true }), 'Saturday, November 21, 2026 3:20 PM');
  assert.equal(dateText('nope'), '');
  assert.equal(num(1234567), '1,234,567');
  assert.equal(deletedLine('Ann', false), 'Ann deleted this message.');
  assert.equal(deletedLine('Ann', true), 'You deleted this message.');
  assert.equal(deletedLine('Ann', false, '3:20 PM'), 'Ann deleted this message. · 3:20 PM');
});

test('en: 잘못된 날짜는 던지지 않고 빈 글자', () => {
  setLocale('en');
  assert.equal(dayLabel('garbage'), '');
  assert.equal(shortWhen('garbage'), '');
  assert.equal(whenText('garbage'), '');
});

test('로케일은 호출할 때마다 따라가요', () => {
  setLocale('en');
  assert.equal(clock(sat), '3:20 PM');
  setLocale('ko');
  assert.equal(clock(sat), '오후 3:20');
});

test('compareNames: 로케일별 정렬', () => {
  setLocale('ko');
  assert.deepEqual(['나', '가', 'b', 'a'].sort(compareNames), ['가', '나', 'a', 'b']);
  setLocale('en');
  assert.ok(compareNames('a', 'B') < 0);
  assert.ok(compareNames('item2', 'item10', { numeric: true }) < 0);
});

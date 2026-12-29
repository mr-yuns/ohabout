// 서비스 봇 예약 시각 계산(server/src/serviceBotSchedule.mjs, app/core 와 같은 사본): 쉬운 반복·cron·RRULE, 시간대, 여름시간(건너뛴 시각·두 번 오는 시각),
// 놓친 회차(lastRun), 너무 잦은 예약·돌 회차가 없는 예약 거절. 기대값은 달력에서 직접 셈(2026-12-04 는 금요일, 2027-03-14 은 미국 여름시간 시작, 2026-11-01 은 끝).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanSchedule, isTimeZone, lastRun, localParts, nextRun, ScheduleError } from '../src/serviceBotSchedule.mjs';

const iso = (t) => (t == null ? null : new Date(t).toISOString());
const NOW = Date.UTC(2026, 11, 4, 1, 0); // 2026-12-04(금) 10:00 서울
const seoul = (raw) => cleanSchedule({ tz: 'Asia/Seoul', ...raw }, NOW);
const fails = (raw, code, now = NOW) => assert.throws(() => cleanSchedule(raw, now), (e) => e instanceof ScheduleError && e.code === code, JSON.stringify(raw));

test('쉬운 반복: 평일 09:00(서울) 금요일 10시 다음은 월요일 09시, 매시간·매일·매주도 cron 으로 바뀌어 저장', () => {
  const s = seoul({ every: 'weekdays', time: '09:00' });
  assert.deepEqual(s, { cron: '0 9 * * 1-5', tz: 'Asia/Seoul' });
  assert.equal(iso(nextRun(s, NOW)), '2026-12-07T00:00:00.000Z'); // 12-07 월 09:00 KST
  assert.equal(iso(lastRun(s, NOW)), '2026-12-04T00:00:00.000Z'); // 오늘 09:00
  assert.deepEqual(seoul({ every: 'hour', minute: 15 }), { cron: '15 * * * *', tz: 'Asia/Seoul' });
  assert.equal(iso(nextRun(seoul({ every: 'hour', minute: 15 }), NOW)), '2026-12-04T01:15:00.000Z');
  assert.deepEqual(seoul({ every: 'day', time: '18:30' }), { cron: '30 18 * * *', tz: 'Asia/Seoul' });
  assert.deepEqual(seoul({ every: 'week', day: 1, time: '09:00' }), { cron: '0 9 * * 1', tz: 'Asia/Seoul' });
  fails({ tz: 'Asia/Seoul', every: 'day', time: '9:00' }, 'bad_schedule');
  fails({ tz: 'Asia/Seoul', every: 'week', day: 7, time: '09:00' }, 'bad_schedule');
  fails({ tz: 'Asia/Seoul', every: 'hour', minute: 60 }, 'bad_schedule');
  fails({ tz: 'Asia/Seoul', every: 'month' }, 'bad_schedule');
});

test('시간대: 같은 cron 이라도 시간대마다 다른 순간, 모르는 시간대는 거절', () => {
  const ny = cleanSchedule({ cron: '0 9 * * *', tz: 'America/New_York' }, NOW);
  assert.equal(iso(nextRun(ny, NOW)), '2026-12-04T14:00:00.000Z'); // 겨울 EST(-5)
  const utc = cleanSchedule({ cron: '0 9 * * *', tz: 'UTC' }, NOW);
  assert.equal(iso(nextRun(utc, NOW)), '2026-12-04T09:00:00.000Z');
  assert.equal(isTimeZone('Asia/Seoul'), true);
  assert.equal(isTimeZone('Mars/Base'), false);
  fails({ cron: '0 9 * * *', tz: 'Mars/Base' }, 'bad_schedule');
  fails({ cron: '0 9 * * *' }, 'bad_schedule');
});

test('여름시간: 건너뛴 02:30 은 03:30(EDT)에 한 번, 두 번 오는 01:30 은 처음(EDT) 한 번만', () => {
  const gap = cleanSchedule({ cron: '30 2 * * *', tz: 'America/New_York' }, Date.UTC(2027, 2, 13, 12));
  assert.equal(iso(nextRun(gap, Date.UTC(2027, 2, 13, 12))), '2027-03-14T07:30:00.000Z'); // 03:30 EDT
  assert.deepEqual(localParts(nextRun(gap, Date.UTC(2027, 2, 13, 12)), 'America/New_York'), { y: 2027, mo: 3, d: 14, h: 3, mi: 30, s: 0 });
  assert.equal(iso(nextRun(gap, Date.UTC(2027, 2, 14, 12))), '2027-03-15T06:30:00.000Z'); // 다음 날은 02:30 EDT
  const fold = cleanSchedule({ cron: '30 1 * * *', tz: 'America/New_York' }, Date.UTC(2026, 10, 1, 4));
  const first = nextRun(fold, Date.UTC(2026, 10, 1, 4));
  assert.equal(iso(first), '2026-11-01T05:30:00.000Z'); // 01:30 EDT
  assert.equal(iso(nextRun(fold, first)), '2026-11-02T06:30:00.000Z', '01:30 EST(두 번째)는 건너뜀');
  // 매시간: 여름시간 끝나는 날 01:00 EDT·01:00 EST 는 같은 칸이라 한 번
  const hourly = cleanSchedule({ cron: '0 * * * *', tz: 'America/New_York' }, Date.UTC(2026, 10, 1, 4));
  const runs = [];
  let t = Date.UTC(2026, 10, 1, 4, 30);
  for (let i = 0; i < 4; i++) runs.push(iso((t = nextRun(hourly, t))));
  assert.deepEqual(runs, ['2026-11-01T05:00:00.000Z', '2026-11-01T07:00:00.000Z', '2026-11-01T08:00:00.000Z', '2026-11-01T09:00:00.000Z']);
});

test('cron: 목록·범위·간격·이름·매크로, 일과 요일을 둘 다 정하면 둘 중 하나, 2월 29일, 틀린 cron 거절', () => {
  const both = cleanSchedule({ cron: '0 12 13 * FRI', tz: 'UTC' }, NOW);
  // 12-04(금)이 지났으니 다음은 12-11(금), 그다음 12-13(일, 13일)
  assert.equal(iso(nextRun(both, NOW)), '2026-12-04T12:00:00.000Z');
  assert.equal(iso(nextRun(both, Date.UTC(2026, 11, 4, 13))), '2026-12-11T12:00:00.000Z');
  assert.equal(iso(nextRun(both, Date.UTC(2026, 11, 11, 13))), '2026-12-13T12:00:00.000Z');
  assert.equal(iso(nextRun(cleanSchedule({ cron: '0 0 29 2 *', tz: 'UTC' }, NOW), NOW)), '2028-02-29T00:00:00.000Z');
  assert.equal(iso(nextRun(cleanSchedule({ cron: '@monthly', tz: 'UTC' }, NOW), NOW)), '2027-01-01T00:00:00.000Z');
  assert.equal(iso(nextRun(cleanSchedule({ cron: '0 9-17/4 * JAN-MAR MON', tz: 'UTC' }, NOW), NOW)), '2027-01-04T09:00:00.000Z');
  assert.equal(iso(nextRun(cleanSchedule({ cron: '0 0 * * 7', tz: 'UTC' }, NOW), NOW)), '2026-12-06T00:00:00.000Z', '7 도 일요일');
  for (const cron of ['0 9 * *', '61 * * * *', '0 25 * * *', '0 9 * * MON#2', '0 9 L * *', '5-1 * * * *', '*/0 * * * *']) fails({ cron, tz: 'UTC' }, 'bad_schedule');
});

test('너무 잦은 예약(5분보다 짧은 간격)과 돌 회차가 없는 예약은 거절', () => {
  assert.deepEqual(cleanSchedule({ cron: '*/5 * * * *', tz: 'UTC' }, NOW), { cron: '*/5 * * * *', tz: 'UTC' });
  fails({ cron: '* * * * *', tz: 'UTC' }, 'schedule_too_often');
  fails({ cron: '0,1 * * * *', tz: 'UTC' }, 'schedule_too_often');
  fails({ rrule: 'FREQ=HOURLY;BYMINUTE=0,3', tz: 'UTC' }, 'schedule_too_often');
  fails({ cron: '0 0 30 2 *', tz: 'UTC' }, 'schedule_never');
  fails({ rrule: 'FREQ=DAILY;UNTIL=20200101', tz: 'UTC', start: '2019-12-30T09:00' }, 'schedule_never');
});

test('RRULE: 매달 마지막 금요일 17시, 격주 월·수, 매달 마지막 날, 하루 걸러, COUNT·UNTIL, DTSTART 줄', () => {
  const lastFri = seoul({ rrule: 'FREQ=MONTHLY;BYDAY=-1FR;BYHOUR=17;BYMINUTE=0', start: '2026-12-01T00:00' });
  assert.equal(iso(nextRun(lastFri, NOW)), '2026-12-25T08:00:00.000Z');
  assert.equal(iso(nextRun(lastFri, Date.UTC(2026, 11, 26))), '2027-01-29T08:00:00.000Z');
  const biweekly = cleanSchedule({ rrule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;BYHOUR=10;BYMINUTE=0', tz: 'UTC', start: '2026-11-30T10:00' }, NOW);
  // 시작 주(11-30 월) · 2주 뒤(12-14) 주만
  const days = [];
  let t = Date.UTC(2026, 10, 29);
  for (let i = 0; i < 4; i++) days.push(iso((t = nextRun(biweekly, t))).slice(0, 10));
  assert.deepEqual(days, ['2026-11-30', '2026-12-02', '2026-12-14', '2026-12-16']);
  const monthEnd = cleanSchedule({ rrule: 'FREQ=MONTHLY;BYMONTHDAY=-1;BYHOUR=23;BYMINUTE=0', tz: 'UTC', start: '2027-01-01T00:00' }, NOW);
  assert.equal(iso(nextRun(monthEnd, Date.UTC(2027, 1, 1))), '2027-02-28T23:00:00.000Z');
  const everyOther = cleanSchedule({ rrule: 'FREQ=DAILY;INTERVAL=2', tz: 'UTC', start: '2026-12-01T08:00' }, NOW);
  assert.equal(iso(nextRun(everyOther, NOW)), '2026-12-05T08:00:00.000Z', '12-01·03·05');
  // DTSTART 줄 + COUNT=3: 12-01·02·03 세 번뿐
  const three = cleanSchedule({ rrule: 'DTSTART;TZID=Asia/Seoul:20261201T090000\nRRULE:FREQ=DAILY;COUNT=3', tz: 'Asia/Seoul' }, Date.UTC(2026, 10, 30));
  assert.deepEqual(three, { rrule: 'FREQ=DAILY;COUNT=3', tz: 'Asia/Seoul', start: '2026-12-01T09:00' });
  assert.equal(iso(nextRun(three, Date.UTC(2026, 11, 2, 1))), '2026-12-03T00:00:00.000Z');
  assert.equal(nextRun(three, Date.UTC(2026, 11, 3, 1)), null);
  assert.equal(iso(lastRun(three, Date.UTC(2026, 11, 20))), '2026-12-03T00:00:00.000Z');
  assert.equal(lastRun(three, Date.UTC(2026, 10, 30)), null, '시작 전');
  const until = cleanSchedule({ rrule: 'FREQ=DAILY;UNTIL=20261206T000000Z;BYHOUR=9;BYMINUTE=0', tz: 'UTC', start: '2026-12-01T09:00' }, NOW);
  assert.equal(iso(nextRun(until, NOW)), '2026-12-04T09:00:00.000Z');
  assert.equal(nextRun(until, Date.UTC(2026, 11, 5, 10)), null);
  // 시간대가 다른 DTSTART, 지원하지 않는 칸, 순번 요일을 WEEKLY 에
  fails({ rrule: 'DTSTART;TZID=UTC:20261201T090000\nRRULE:FREQ=DAILY', tz: 'Asia/Seoul' }, 'bad_schedule');
  fails({ rrule: 'FREQ=DAILY;BYSETPOS=1', tz: 'UTC' }, 'bad_schedule');
  fails({ rrule: 'FREQ=WEEKLY;BYDAY=1MO', tz: 'UTC' }, 'bad_schedule');
  fails({ rrule: 'FREQ=MINUTELY', tz: 'UTC' }, 'bad_schedule');
  fails({ rrule: 'FREQ=DAILY;COUNT=2;UNTIL=20270101', tz: 'UTC' }, 'bad_schedule');
});

test('놓친 회차: 서버가 사흘 꺼져 있었어도 lastRun 은 가장 최근 회차 하나', () => {
  const s = seoul({ every: 'day', time: '09:00' });
  const down = Date.UTC(2026, 11, 1, 1); // 12-01 10:00 KST 에 꺼짐
  const back = Date.UTC(2026, 11, 4, 3); // 12-04 12:00 KST 에 켜짐
  assert.equal(iso(nextRun(s, down)), '2026-12-02T00:00:00.000Z', '꺼진 뒤 첫 회차');
  assert.equal(iso(lastRun(s, back)), '2026-12-04T00:00:00.000Z', '따라잡을 회차는 오늘 09:00 하나');
  assert.equal(iso(nextRun(s, back)), '2026-12-05T00:00:00.000Z');
});

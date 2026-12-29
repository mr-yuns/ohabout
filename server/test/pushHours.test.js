// 폰 알림의 알림 받는 시간(PH-027): Mac 설정 › 알림의 알림 받는 시간(app/electron/notifyRules.mjs inNotifyHours)과 같은 판정인지,
// 옛 폰의 방해 금지 시간(quiet)과 서로 바꾸는 규칙이 맞는지 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DND_QUIET, hoursFromQuiet, hoursOf, inHours, isDndQuiet, quietOf, validHours } from '../src/pushHours.mjs';
import { inNotifyHours } from '../../app/electron/notifyRules.mjs';

// 2026-12-18 은 금요일. UTC 로 그 시각을 만들어 tz 'UTC' 로 봐요.
const at = (day, hm) => Date.parse(`2026-12-${day}T${hm}:00Z`);

test('항상(off)은 늘 받고, 매일·평일만은 [시작, 끝) 구간이에요', () => {
  assert.equal(inHours({ mode: 'off', start: '09:00', end: '18:00' }, 'UTC', at(19, '03:00')), true);
  const daily = { mode: 'daily', start: '09:00', end: '18:00' };
  assert.equal(inHours(daily, 'UTC', at(19, '09:00')), true, '시작 시각은 안');
  assert.equal(inHours(daily, 'UTC', at(19, '18:00')), false, '끝 시각부터 밖');
  assert.equal(inHours(daily, 'UTC', at(19, '08:59')), false);
  const weekdays = { mode: 'weekdays', start: '09:00', end: '18:00' };
  assert.equal(inHours(weekdays, 'UTC', at(18, '10:00')), true, '금요일');
  assert.equal(inHours(weekdays, 'UTC', at(19, '10:00')), false, '토요일');
  assert.equal(inHours({ mode: 'weekdays', start: '07:00', end: '07:00' }, 'UTC', at(21, '23:00')), true, '시작 = 끝이면 평일 하루 종일');
  assert.equal(inHours({ mode: 'weekdays', start: '07:00', end: '07:00' }, 'UTC', at(20, '23:00')), false, '일요일');
});

test('자정을 넘는 구간은 시작한 날의 구간이에요(평일만: 금요일 밤은 안, 일요일 밤은 밖)', () => {
  const night = { mode: 'weekdays', start: '22:00', end: '07:00' };
  assert.equal(inHours(night, 'UTC', at(18, '23:00')), true, '금요일 23시');
  assert.equal(inHours(night, 'UTC', at(19, '06:00')), true, '토요일 6시(금요일 밤 구간)');
  assert.equal(inHours(night, 'UTC', at(20, '23:00')), false, '일요일 23시');
  assert.equal(inHours(night, 'UTC', at(21, '06:00')), false, '월요일 6시(일요일 밤 구간)');
});

test('Mac 의 inNotifyHours 와 같은 답(같은 현지 시각이면)', () => {
  const prev = process.env.TZ;
  process.env.TZ = 'UTC';
  try {
    for (const mode of ['off', 'weekdays', 'daily']) {
      for (const [start, end] of [['09:00', '18:00'], ['22:00', '07:00'], ['07:00', '07:00']]) {
        for (let h = 0; h < 24 * 7; h += 5) {
          const when = Date.parse('2026-12-14T00:30:00Z') + h * 3600e3;
          assert.equal(inHours({ mode, start, end }, 'UTC', when), inNotifyHours({ notifyHours: { mode, start, end } }, new Date(when)), `${mode} ${start}-${end} +${h}h`);
        }
      }
    }
  } finally { if (prev === undefined) delete process.env.TZ; else process.env.TZ = prev; }
});

test('시간대를 따르고, 모르는 시간대면 막지 않아요', () => {
  const daily = { mode: 'daily', start: '09:00', end: '18:00' };
  assert.equal(inHours(daily, 'Asia/Seoul', at(18, '01:00')), true, '서울 10시');
  assert.equal(inHours(daily, 'UTC', at(18, '01:00')), false);
  assert.equal(inHours(daily, 'Mars/Olympus', at(18, '01:00')), true);
});

test('옛 방해 금지 시간과 바꾸기·값 검사', () => {
  assert.deepEqual(hoursFromQuiet({ from: '22:00', to: '08:00' }), { mode: 'daily', start: '08:00', end: '22:00' });
  assert.deepEqual(hoursFromQuiet(null), { mode: 'off', start: '09:00', end: '18:00' });
  assert.deepEqual(quietOf({ mode: 'daily', start: '08:00', end: '22:00' }), { from: '22:00', to: '08:00' });
  // 평일만은 옛 폰이 요일을 나타낼 수 없어 같은 시각의 매일 구간으로(주말 하루 종일 쉬는 것은 안 보임), 하루 종일(시작 = 끝)이면 null
  assert.deepEqual(quietOf({ mode: 'weekdays', start: '08:00', end: '22:00' }), { from: '22:00', to: '08:00' });
  assert.equal(quietOf({ mode: 'weekdays', start: '08:00', end: '08:00' }), null);
  assert.equal(quietOf({ mode: 'off', start: '08:00', end: '22:00' }), null);
  // 방해 금지가 켜져 있으면 하루 종일 막는 구간(옛 폰은 from = to 를 받지 않아 23:59 까지)
  assert.deepEqual(quietOf({ mode: 'off', start: '08:00', end: '22:00' }, { dnd: true }), DND_QUIET);
  assert.ok(isDndQuiet({ from: '00:00', to: '23:59' }) && !isDndQuiet({ from: '00:00', to: '23:00' }) && !isDndQuiet(null));
  // 옛 폰이 quiet 만 보내면 지금 모드(평일만)는 지키고 시각만 바꿈, 끄면 항상 받음으로 바꾸고 시각은 남겨 둠
  const prev = { mode: 'weekdays', start: '09:00', end: '18:00' };
  assert.deepEqual(hoursFromQuiet({ from: '21:00', to: '07:00' }, prev), { mode: 'weekdays', start: '07:00', end: '21:00' });
  assert.deepEqual(hoursFromQuiet({ from: '21:00', to: '07:00' }, { ...prev, mode: 'off' }), { mode: 'daily', start: '07:00', end: '21:00' });
  assert.deepEqual(hoursFromQuiet(null, prev), { mode: 'off', start: '09:00', end: '18:00' });
  assert.deepEqual(hoursOf({ mode: 'x', start: '25:00' }), { mode: 'off', start: '09:00', end: '18:00' });
  assert.equal(validHours({ mode: 'daily', start: '07:00', end: '07:00' }), true);
  for (const bad of [null, 'daily', [], { mode: 'daily', start: '7:00', end: '08:00' }, { mode: 'night', start: '07:00', end: '08:00' }]) assert.equal(validHours(bad), false, JSON.stringify(bad));
});

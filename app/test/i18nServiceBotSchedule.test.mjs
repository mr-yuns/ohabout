// core/serviceBotSchedule.mjs 의 검증 오류(Task 4.4a): message 는 늘 한국어, key·params 로 보는 사람의 언어로 풀어요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createI18n } from '../core/i18n/index.mjs';
import { ScheduleError, cleanSchedule, parseCron, parseRrule } from '../core/serviceBotSchedule.mjs';

const en = createI18n('en').t;
const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;
const fail = (f) => { try { f(); } catch (e) { return e; } assert.fail('오류가 나야 해요'); };

test('오류 글은 한국어 그대로이고 key·params 가 붙어요', () => {
  const e = fail(() => parseCron('99 * * * *'));
  assert.ok(e instanceof ScheduleError);
  assert.equal(e.code, 'bad_schedule');
  assert.equal(e.message, 'cron 의 분 칸은 0~59 예요: 99');
  assert.equal(e.key, 'errors.sched_cron_range');
  assert.deepEqual(e.params, { field: 'minute', min: 0, max: 59, text: '99' });
  assert.equal(fail(() => parseCron('1 2')).message, 'cron 은 "분 시 일 월 요일" 다섯 칸이에요(예: 0 9 * * 1-5).');
});

test('영어: 같은 key·params 로 영어 글이 나오고 한글이 없어요', () => {
  const e = fail(() => parseCron('99 * * * *'));
  assert.equal(en(e.key, e.params), 'The cron minute field must be 0-59: 99');
  const r = fail(() => parseRrule('FREQ=SOMETIMES', 'Asia/Seoul', { y: 2026, mo: 1, d: 1, h: 9, mi: 0 }));
  assert.equal(en(r.key, r.params), 'FREQ in the RRULE must be one of HOURLY, DAILY, WEEKLY, MONTHLY or YEARLY.');
  const never = fail(() => cleanSchedule({ every: 'week', day: 9, time: '09:00', tz: 'Asia/Seoul' }, 0));
  assert.equal(en(never.key, never.params), 'Select a day of the week.');
  for (const x of [e, r, never]) assert.ok(!HANGUL.test(en(x.key, x.params)));
});

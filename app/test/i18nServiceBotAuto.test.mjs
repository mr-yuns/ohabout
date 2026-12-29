// core/serviceBotAuto.mjs 의 화면 글을 보는 사람의 언어로(Task 4.4a): 영어는 한글이 섞이지 않고, 한국어는 옛 글 그대로.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createI18n } from '../core/i18n/index.mjs';
import { AUTO_LABEL, autoLabel, autoScheduleText, hourText, lookAroundSchedule, upkeepLine, upkeepSchedule } from '../core/serviceBotAuto.mjs';

const en = createI18n('en').t;
const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;

test('영어: 스스로 하는 일의 이름·예약 한 줄·기억 정리 결과', () => {
  assert.equal(autoLabel('lookaround', en), 'Find things to do');
  assert.equal(hourText(3, 0, en), '3:00 AM');
  assert.equal(hourText(20, 5, en), '8:05 PM');
  const look = autoScheduleText('lookaround', lookAroundSchedule({ every: 4, from: 8, to: 20, days: 'weekdays' }, 'Asia/Seoul'), en);
  assert.ok(!HANGUL.test(look), look);
  assert.equal(autoScheduleText('upkeep', upkeepSchedule({ time: '03:00' }, 'Asia/Seoul'), en), 'At 3:00 AM on days with new runs');
  assert.equal(autoScheduleText('upkeep', { cron: '5 4 1 * *' }, en), 'Custom repeat');
  const line = upkeepLine({ summary: { upkeep: { summary: 'Merged 4 duplicate lines', added: 2, removed: 6 } } }, en);
  assert.equal(line, 'Merged 4 duplicate lines · +2 −6');
  assert.ok(!HANGUL.test(upkeepLine({ state: 'failed' }, en)));
});

test('한국어: 기본 값은 옛 글 그대로', () => {
  assert.deepEqual({ ...AUTO_LABEL }, { lookaround: '할 일 찾기', upkeep: '기억 정리' });
  assert.equal(hourText(3), '오전 3:00');
  assert.equal(autoScheduleText('lookaround', lookAroundSchedule({ every: 4, from: 8, to: 20, days: 'weekdays' }, 'Asia/Seoul')), '평일 8~20시 · 4시간마다');
  assert.equal(autoScheduleText('upkeep', upkeepSchedule({ time: '03:00' }, 'Asia/Seoul')), '새 실행이 있던 날 밤 오전 3:00');
  assert.equal(upkeepLine({ summary: { upkeep: { skipped: 'empty' } } }), '정리할 기억이 없었어요');
});

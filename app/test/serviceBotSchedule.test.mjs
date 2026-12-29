// 서비스 봇 예약 시각 계산(core/serviceBotSchedule.mjs): 방 서버 사본이 글자 하나까지 같음. 계산 자체는 server/test/svcSchedule.test.js 가 자세히 봐요.
// 여기서는 Mac·폰이 "다음 실행"을 서버와 같게 보여 주는지(같은 입력에 같은 답)만 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as core from '../core/serviceBotSchedule.mjs';

test('사본: 방 서버가 쓰는 server/src/serviceBotSchedule.mjs 가 core 와 같음', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  assert.equal(read('../../server/src/serviceBotSchedule.mjs'), read('../core/serviceBotSchedule.mjs'), '다르면 app/core/serviceBotSchedule.mjs 를 server/src/ 로 복사해 주세요.');
});

test('같은 입력에 같은 답: 평일 09:00(서울), 매달 마지막 금요일(RRULE), 뉴욕 여름시간 건너뛴 시각', async () => {
  const server = await import('../../server/src/serviceBotSchedule.mjs');
  const now = Date.UTC(2026, 11, 4, 1, 0);
  for (const raw of [{ every: 'weekdays', time: '09:00', tz: 'Asia/Seoul' }, { rrule: 'FREQ=MONTHLY;BYDAY=-1FR;BYHOUR=17;BYMINUTE=0', tz: 'Asia/Seoul', start: '2026-12-01T00:00' }, { cron: '30 2 * * *', tz: 'America/New_York' }]) {
    const a = core.cleanSchedule(raw, now);
    assert.deepEqual(a, server.cleanSchedule(raw, now));
    let t = now;
    for (let i = 0; i < 5; i++) {
      const next = core.nextRun(a, t);
      assert.equal(next, server.nextRun(a, t));
      t = next;
    }
  }
  assert.equal(new Date(core.nextRun({ cron: '30 2 * * *', tz: 'America/New_York' }, Date.UTC(2027, 2, 13, 12))).toISOString(), '2027-03-14T07:30:00.000Z');
});

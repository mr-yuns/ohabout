// 기한 표시(내 차례 창·글 카드): 열어 둔 채 기한이 지나면 말과 색이 바뀌어요(2026-12-27). 폰은 mobile/test/phone-recheck-5.test.mjs
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { loadMac, mac } from './support/macScreen.mjs';

const mods = await loadMac({ DueChip: 'src/components/Message.jsx#DueChip' });

test('열어 둔 채 시간이 흐르면: 하루 안(주황) → 지남(빨강). 끝난 판정은 조용히, 창을 닫으면 시계도 멈춰요', async (t) => {
  const due = new Date(2026, 11, 28, 15, 0).getTime();
  mock.timers.enable({ apis: ['Date', 'setInterval'], now: due - 864e5 - 90e3 });
  t.after(() => mock.timers.reset());
  const s = await mac(t, mods);
  const h = s.h;
  await s.open(() => h('div', null, h(mods.DueChip, { dueAt: new Date(due).toISOString(), brief: true }), h(mods.DueChip, { dueAt: new Date(due).toISOString(), done: true })));
  const see = () => s.all('.due-chip').map((e) => [e.getAttribute('class'), e.textContent]);
  const pass = (ms) => s.run(() => mock.timers.tick(ms));
  assert.deepEqual(see()[0], ['due-chip', '내일 오후 3:00까지']);
  await pass(120e3);
  assert.deepEqual(see()[0], ['due-chip soon', '내일 오후 3:00까지'], '하루 안');
  await pass(12 * 36e5);
  assert.deepEqual(see()[0], ['due-chip soon', '오늘 오후 3:00까지'], '날이 바뀜');
  await pass(12 * 36e5);
  assert.deepEqual(see()[0], ['due-chip over', '오늘 오후 3:00 지남']);
  assert.equal(see()[1][0], 'due-chip', '끝난 판정');
});

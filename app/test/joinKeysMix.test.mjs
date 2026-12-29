// 초대·나감·내보냄·다시 초대·열쇠 바꿈·앱 끄고 켬·늦게 온 답·동시에 하는 일·DB 에서 줄 되살림을 무작위로 섞어요(차례와 판정은 support/joinMix.mjs).
// 씨앗이 같으면 차례도 같아요. 더 많이: JOIN_MIX_RUNS=2000 JOIN_MIX_FROM=1 node --test test/joinKeysMix.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mix, mixWorld } from './support/joinMix.mjs';

// 섞기가 찾았던 흠: 0번 방에서만 함께 있던 사람(59·144), 가진 번호도 건네지 않음(294), 못 실은 초대를 늦게 닫음(879), 서명자의 번호를 올리지 않음(414·998),
// 바꾸기 전에 다시 넣은 사람(3023), 번호를 만든 사람이 나감(1693·2308, 돌아와 있음 701475), 서버에 없는 번호를 실음(2354), 다시 요청한 줄(201100)
const FOUND = [59, 144, 294, 414, 879, 998, 1693, 2308, 2354, 3023, 201100, 701475];
const from = Number(process.env.JOIN_MIX_FROM || 1), runs = Number(process.env.JOIN_MIX_RUNS || 24);

test('무작위로 섞어도 나간 것을 본 앱은 다시 초대되기 전까지 열쇠를 주지 않고, 정상으로 들어온 사람은 끊기거나 묻지 않는다', async (t) => {
  const seeds = [...FOUND, ...Array.from({ length: runs }, (_, i) => from + i)], sum = {};
  let s = null;
  for (const [i, seed] of seeds.entries()) {
    if (i % 40 === 0) { for (const p of s?.list || []) p.c.off(); s = await mixWorld(t); }
    const { bad, log, counts } = await mix(s, seed);
    assert.deepEqual(bad, [], `씨앗 ${seed}: ${log.join(' · ')}`);
    for (const [k, v] of Object.entries(counts)) sum[k] = (sum[k] || 0) + v;
  }
  // 섞기가 비어 있지 않은지: 일마다 한 번은 일어났고, 열린 방도 있었어요.
  for (const k of ['invite', 'leave', 'kick', 'plant', 'restart', 'late', 'both', 'open']) assert.ok(sum[k] > 0, `${k} 가 한 번도 없었어요`);
});

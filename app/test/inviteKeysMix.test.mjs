// 초대 링크를 다른 일과 무작위로 섞어요(차례와 판정은 support/inviteMix.mjs). 씨앗이 같으면 차례도 같아요.
// 더 많이: FUZZ_RUNS=4000 FUZZ_FROM=1 node --test test/inviteKeysMix.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mix, mixWorld } from './support/inviteMix.mjs';

const from = Number(process.env.FUZZ_FROM || 1), runs = Number(process.env.FUZZ_RUNS || 24);

test('초대 링크를 무작위로 섞어도 바로 열리고 아무에게도 묻지 않으며, 구성원이 아닌 사람은 열쇠를 갖지 못한다', async (t) => {
  const sum = {};
  let s = null;
  for (let i = 0; i < runs; i += 1) {
    if (i % 40 === 0) { for (const p of s?.list || []) p.c.off(); s = await mixWorld(t); }
    const { bad, log, counts } = await mix(s, from + i);
    assert.deepEqual(bad, [], `씨앗 ${from + i}: ${log.join(' · ')}`);
    for (const [k, v] of Object.entries(counts)) sum[k] = (sum[k] || 0) + v;
  }
  assert.ok(sum.opened >= sum.enter * 0.9, `번호가 다 채워진 링크로 들어온 것이 ${sum.enter}번 가운데 ${sum.opened}번뿐이에요`); // 채우지 않으면 넷 가운데 셋쯤
  for (const k of ['link', 'enter', 'opened', 'leave', 'write']) assert.ok(sum[k] > 0, `${k} 가 한 번도 없었어요`);
});

test('전에 걸렸던 판: 지금 번호를 못 받은 사람이 만든 새 링크로 다시 들어옴(20155) · 나간 뒤에 만든 새 링크를 쓰기 전에 번호가 바뀜(20088) · 확인해 준 구성원이 곧 나감(20328) · 새 번호를 만든 사람이 곧 내보내짐(811)', async (t) => {
  for (const seed of [811, 20088, 20155, 20328]) {
    const s = await mixWorld(t), { bad, log } = await mix(s, seed);
    for (const p of s.list) p.c.off();
    assert.deepEqual(bad, [], `씨앗 ${seed}: ${log.join(' · ')}`);
  }
});

// 보낸 내 글은 한 번만 보임: 지난 글을 읽다 보내면 최신 쪽을 받는 답·보내기 답·새 글 알림이 아무 차례로 와요
import test from 'node:test';
import assert from 'node:assert/strict';
import { away, calm, heard, letOne, text } from './support/roomSteps.mjs';

for (const fresh of [false, true]) for (const threadId of [0, 5]) for (const order of ['알림,최신,답', '알림,답,최신', '답,알림,최신', '최신,알림,답', '최신,답,알림', '답,최신,알림']) test(`아래쪽을 덜어 낸 채 보낸 글은 늘 한 번만: ${order}${threadId ? '(스레드)' : ''}${fresh ? ', 최신 쪽에 그 글이 있음' : ''}`, async (t) => {
  const p = await away(t, { threadId, base: threadId ? 10 : 0 });
  p.server.fresh = fresh;
  const m = await p.send(text);
  let landed = false;
  for (const step of order.split(',')) {
    if (step === '알림') await heard(p, m); else await letOne(p, step);
    await p.rest();
    if (step === '최신') landed = true;
    assert.equal(p.count(text), landed && p.s.all('.history-latest').length === 0 ? 1 : 0, `${step} 뒤`);
  }
  await calm(p);
  assert.equal(p.count(text), 1);
  assert.equal(p.wrong(), '');
  assert.ok(p.fromEnd() < 1);
});

// 봇끼리 부르기의 화면·되풀이 규칙(app/core/botChain.mjs). hop 은 서버가 정하고 앱은 읽기만 해요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeChains, chainActive, heldBotCall, heldCalls, liveBotCall, nearDuplicate, similarity } from '../core/botChain.mjs';

test('"봇끼리 대화 중" 줄: 봇 글(hop ≥ 1)이 부른 호출이 아직 끝나지 않았거나 걸어 둔 호출이 있을 때만', () => {
  const human = { id: 1, meta: { aiMentions: [7], aiMentionStates: { 7: 'pending' } } };
  const live = { id: 2, meta: { botHop: 1, aiMentions: [8], aiMentionStates: { 8: 'working' } } };
  const done = { id: 3, meta: { botHop: 2, aiMentions: [8], aiMentionStates: { 8: 'answered' } } };
  const held = { id: 4, meta: { botHop: 4, botHeld: true, aiMentionStates: { 8: 'held' } } };
  const stopped = { id: 5, meta: { botHop: 2, aiMentionStates: { 8: 'stopped' } } };
  assert.equal(chainActive([human]), false, '사람이 부른 것은 봇끼리 대화가 아님');
  assert.equal(chainActive([human, live]), true);
  assert.equal(chainActive([done, stopped]), false);
  assert.equal(chainActive([held]), true);
  // [이어 하기]로 이은 글(hop 0, botContinued 1)도 봇끼리 대화예요(실제 확인에서 [멈추기] 줄이 안 보이던 것)
  assert.equal(chainActive([{ id: 6, meta: { botHop: 0, botContinued: 1, aiMentionStates: { 8: 'pending' } } }]), true);
  assert.equal(liveBotCall({ ...live, deleted: true }), false);
  assert.equal(heldBotCall(held), true);
  assert.deepEqual(heldCalls([held, live, { ...held, id: 9 }]).map((m) => m.id), [9, 4]);
});

test('[멈추기]는 줄기(서버가 적은 meta.botChain.root)마다: 지금 주고받는 줄기만 새 것부터, 줄기 번호가 없는 글은 빼요', () => {
  const a = { id: 10, meta: { botHop: 1, botChain: { root: 5 }, aiMentionStates: { 8: 'pending' } } };
  const b = { id: 20, meta: { botHop: 2, botChain: { root: 15 }, aiMentionStates: { 8: 'working' } } };
  const a2 = { id: 30, meta: { botHop: 4, botHeld: true, botChain: { root: 5 }, aiMentionStates: { 8: 'held' } } };
  const done = { id: 40, meta: { botHop: 1, botChain: { root: 35 }, aiMentionStates: { 8: 'answered' } } };
  const old = { id: 50, meta: { botHop: 1, aiMentionStates: { 8: 'pending' } } };
  assert.deepEqual(activeChains([a, b, a2, done, old]), [5, 15]);
  assert.deepEqual(activeChains([]), []);
});

test('되풀이 감지: 봇 호출 표기·꾸밈을 빼고 거의 같은 글(0.9 이상)이면 되풀이', () => {
  assert.equal(similarity('@도우미 점심 장소를 정해 주세요', '@다른봇 점심 장소를 정해 주세요!'), 1);
  assert.ok(similarity('김밥천국이 좋아요. 가격이 싸고 회사에서 가까워서 점심에 딱이에요', '김밥천국이 좋아요! 가격이 싸고 회사에서 가까워 점심에 딱이에요') >= 0.9);
  assert.ok(similarity('김밥천국이 좋아요', '국밥집은 어때요? 점심 시간이 짧아서요') < 0.5);
  assert.equal(similarity('', '무엇'), 0);
  assert.equal(nearDuplicate('A안으로 가요', ['B안으로 가요', 'A안으로 가요!!']), true);
  assert.equal(nearDuplicate('새로운 의견이에요', ['완전히 다른 글']), false);
});

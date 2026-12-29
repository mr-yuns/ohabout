import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hiddenIds, nextView, parseView, revealDecision, setDecisionView, useDecisionView } from '../src/lib/decisionView.js';

test('판정 카드 보기 상태: 접기·숨기기를 기억하고, 펼치면 기록에서 빠지며, 원래 값은 바꾸지 않음', () => {
  const start = { 12: 'folded' };
  const hidden = nextView(start, 30, 'hidden');
  assert.deepEqual(hidden, { 12: 'folded', 30: 'hidden' });
  assert.deepEqual(start, { 12: 'folded' });
  assert.deepEqual(hiddenIds(hidden), [30]);
  assert.deepEqual(nextView(hidden, 12, ''), { 30: 'hidden' }); // 펼치기
  assert.deepEqual(nextView(hidden, 30, 'folded'), { 12: 'folded', 30: 'folded' }); // 숨긴 것을 접힌 상태로
  assert.deepEqual(nextView(hidden, 99, 'deleted'), hidden); // 모르는 상태는 받지 않음
  assert.deepEqual(hiddenIds({}), []);
  assert.deepEqual(hiddenIds(undefined), []);
});

test('판정 카드 보기 상태: 저장된 값이 깨졌거나 모르는 값이면 버림', () => {
  assert.deepEqual(parseView('{"12":"folded","30":"hidden","x":"hidden","40":"gone","41":1}'), { 12: 'folded', 30: 'hidden' });
  assert.deepEqual(parseView('깨진 값'), {});
  assert.deepEqual(parseView('[1,2]'), {});
  assert.deepEqual(parseView(''), {});
  assert.deepEqual(parseView(null), {});
});

test('알림·찾기로 숨긴 카드에 갈 때: 숨긴 카드만 다시 보이고, 접어 둔 카드는 그대로', () => {
  setDecisionView(901, 5, 'hidden');
  setDecisionView(901, 6, 'folded');
  assert.equal(revealDecision(901, 5), true);
  assert.equal(revealDecision(901, 6), false);
  assert.equal(revealDecision(901, 7), false);
  assert.deepEqual(hiddenIds({ ...parseView(JSON.stringify({ 6: 'folded' })) }), []);
});

test('판정 사유는 쓴 사람이 나눈 줄 그대로 보임(여러 줄 입력칸에서 쓴 글)', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(css, /^\.decision-note \{[^}]*white-space: pre-line;/m);
});

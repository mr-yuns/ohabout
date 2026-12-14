// 기다리는 일 수 세기 하나(U-008, ACTION-MAP §8): 묶음 이름·수·내역 한 줄.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAgentQuestion, waitAgentTabCount, waitAgentTabLabel, waitAsksCount, waitAsksSub, waitBreakdown, waitCounts, waitTaskKey, waitTasksSub, waitTotalLabel } from '../src/lib/waitCounts.js';
import { createI18n, setLocale } from '../core/i18n/index.mjs';

const reqs = [
  { id: 1, roomId: 'solo:claude:a' },
  { id: 2, roomId: 'solo:claude:a', choice: true },
  { id: 3, roomId: 'solo:codex:b' },
  { id: 4, roomId: 12, form: true },
];

test('묶음: 작업은 열쇠마다 하나, 승인·질문은 건수, total 은 모두(서비스 봇 확인은 svc 로 따로)', () => {
  const c = waitCounts({ agentRequests: reqs, svcAsks: [{}, {}, {}, {}], decisions: 2, questions: [{}] });
  assert.deepEqual(c, { total: 2 + 2 + 4 + 2 + 1, agentTasks: 3, approvals: 2, agentQuestions: 2, svc: 4, decisions: 2, questions: 1 });
  assert.equal(waitCounts().total, 0);
});

test('지금 연 작업 빼기(excludeKey) · 터미널 · 이미 나눈 수', () => {
  const c = waitCounts({ agentRequests: reqs, excludeKey: 'solo:claude:a' });
  assert.deepEqual([c.agentTasks, c.approvals, c.agentQuestions], [2, 1, 1]);
  assert.equal(waitCounts({ agentRequests: reqs, excludeKey: 12 }).agentTasks, 2, '방 번호도 같은 열쇠');
  const t = waitCounts({ waitingTerminals: 2 });
  assert.deepEqual([t.agentTasks, t.agentQuestions, t.total], [2, 2, 2], '입력을 기다리는 터미널 = 작업이자 질문');
  const n = waitCounts({ agentApprovals: 3, agentQuestions: [{}], agentTaskKeys: ['x', 'y', 'x'] });
  assert.deepEqual([n.agentTasks, n.approvals, n.agentQuestions], [2, 3, 1]);
  assert.equal(waitCounts({ decisions: -1, questions: 'x' }).total, 0, '이상한 수는 0');
});

test('작업 열쇠·질문 판정: Mac 요청(roomId)과 폰 요청(scope·kind)', () => {
  assert.equal(waitTaskKey({ roomId: 7 }), '7');
  assert.equal(waitTaskKey({ scope: { kind: 'solo', key: 'k' } }), 'k');
  assert.equal(waitTaskKey({ scope: { kind: 'room', roomId: 3 } }), '3');
  assert.equal(waitTaskKey({ id: 9 }), 'req:9');
  assert.equal(isAgentQuestion({ kind: 'choice' }), true);
  assert.equal(isAgentQuestion({ form: true }), true);
  assert.equal(isAgentQuestion({ kind: 'plan' }), false);
});

test('이름: 내 차례 · 한 줄 내역(0 은 뺌) · 홈 카드 부제 · 폰 에이전트 탭', () => {
  const c = waitCounts({ agentRequests: reqs, svcAsks: 4, decisions: 2 });
  assert.equal(waitTotalLabel(c), '내 차례 10');
  assert.equal(waitBreakdown(c), '에이전트 승인 2 · 에이전트 질문 2 · 서비스 봇 확인 4 · 판정 2');
  assert.equal(waitBreakdown(waitCounts()), '');
  assert.equal(waitTasksSub(c), '승인 2 · 질문 2');
  assert.equal(waitAsksCount(c), 2);
  assert.equal(waitAsksSub(waitCounts({ decisions: 2, questions: 1 })), '판정 2 · 질문 1');
  assert.equal(waitAgentTabCount(c), 7);
  assert.equal(waitAgentTabLabel(c), '답을 기다리는 작업 3 · 서비스 봇 확인 4');
  setLocale('en');
  try {
    assert.equal(waitTotalLabel(c), 'Your turn 10');
    assert.equal(waitBreakdown(c), 'Agent approvals 2 · Agent questions 2 · Service bot checks 4 · Decisions 2');
  } finally { setLocale('ko'); }
});

test('사전: misc.turn.* 는 ko/en 같은 키', () => {
  const ko = createI18n('ko');
  const en = createI18n('en');
  for (const k of ['total', 'agentTasks', 'approvals', 'agentQuestions', 'svc', 'decisions', 'questions', 'subApprovals', 'subQuestions', 'subDecisions']) {
    assert.ok(ko.has(`misc.turn.${k}`) && en.has(`misc.turn.${k}`), k);
  }
});

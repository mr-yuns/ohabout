// 기다리는 일 수 세기 하나(U-008, ACTION-MAP §8): 묶음 이름·수·내역 한 줄.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAgentQuestion, waitAgentTabCount, waitAsksCount, waitAsksSub, waitCardSub, waitCounts, waitTaskKey, waitTasksSub } from '../src/lib/waitCounts.js';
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

test('이름: 홈 카드 부제(0 은 뺌) · 폰 에이전트 탭', () => {
  const c = waitCounts({ agentRequests: reqs, svcAsks: 4, decisions: 2 });
  // 작업 수(3)와 합(승인 2 + 질문 2)이 다르면 '작업 N' 하나로: 부제의 수를 더하면 늘 카드의 큰 수(2026-12-28 소유자 눈 2)
  assert.equal(waitTasksSub(c), '작업 3');
  assert.equal(waitCardSub(c), '작업 3 · 서비스 봇 확인 4');
  for (const x of [c, waitCounts({ agentRequests: reqs }), waitCounts({ agentRequests: reqs.slice(1), svcAsks: 2, waitingTerminals: 1 }), waitCounts({ svcAsks: 4 })]) {
    assert.equal([...waitCardSub(x).matchAll(/\d+/g)].reduce((n, [d]) => n + Number(d), 0), waitAgentTabCount(x), waitCardSub(x));
  }
  const even = waitCounts({ agentRequests: [reqs[0], reqs[2], reqs[3]] });
  assert.equal(waitTasksSub(even), '승인 2 · 질문 1', '작업마다 한 건씩이면 내역 그대로');
  assert.equal(waitTasksSub(waitCounts({ agentRequests: [reqs[0]] })), '승인 1', '0 인 것은 뺌');
  assert.equal(waitCardSub(waitCounts({ agentRequests: [reqs[0]], svcAsks: 1 })), '승인 1 · 서비스 봇 확인 1', '홈 카드는 서비스 봇의 확인도(S2B-25)');
  assert.equal(waitCardSub(even), waitTasksSub(even));
  assert.equal(waitCardSub(waitCounts()), '');
  assert.equal(waitAsksCount(c), 2);
  assert.equal(waitAsksSub(waitCounts({ decisions: 2, questions: 1 })), '판정 2 · 질문 1');
  assert.equal(waitAgentTabCount(c), 7);
  setLocale('en');
  try {
    assert.equal(waitTasksSub(even), 'Approvals 2 · Questions 1');
    assert.equal(waitTasksSub(c), 'Tasks 3');
  } finally { setLocale('ko'); }
});

test('사전: misc.turn.* 는 ko/en 같은 키', () => {
  const ko = createI18n('ko');
  const en = createI18n('en');
  for (const k of ['svc', 'subApprovals', 'subQuestions', 'subTasks', 'subDecisions']) {
    assert.ok(ko.has(`misc.turn.${k}`) && en.has(`misc.turn.${k}`), k);
  }
});

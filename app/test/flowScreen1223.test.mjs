// 두 사람이 함께 써 보며 찾은 것(2026-12-23): 알림에서 온 방향 카드는 펼쳐 보이고, 고치는 줄은 읽기 줄을 겹쳐 두지 않고, 먼저 넘어간 단계를 묻는 창은 스스로 닫혀요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');

test('방향 알림 줄의 [보기]로 오면 접혀 있던 방향 카드를 펼쳐요', () => {
  assert.match(src('components/InfoPanel.jsx'), /openAt=\{focus\?\.section === 'direction' \? focus\.nonce : 0\}/);
  assert.match(src('components/FlowDirection.jsx'), /useEffect\(\(\) => \{ if \(openAt\) setOpened\(true\); \}, \[openAt\]\);/);
});

test('고치는 줄은 읽기 줄을 감추고 입력만 보여요', () => {
  assert.match(src('components/FlowDirection.jsx'), /headOnly=\{fixing === row\.stageId\}/);
});

test('묻는 동안 다른 사람이 단계를 먼저 넘기면 창을 닫아요(진행 줄의 창도 지금 단계를 봐요)', () => {
  assert.match(src('components/AdvanceConfirm.jsx'), /room\.stage !== info\.stage\.id\) onClose\(\);/);
  assert.match(src('App.jsx'), /<AdvanceConfirm info=\{advanceCta\} room=\{snap\?\.room\?\.id === advanceCta\.roomId \? snap\.room : advanceCta\.room\}/);
});

test('좁은 머리줄에 단계 번호만 남으면 가운뎃점도 빠져요', () => {
  assert.match(src('styles.css'), /\.stage-chip\.n-only \.stage-count::before \{ content: none; \}/);
});

test('답을 그대로 결정으로 남긴 것은 "동의"가 아니라 "답변으로 정함"으로 보여요(반대하는 답도 있으므로)', async () => {
  const { outcomeLabel, outcomeTone } = await import('../src/lib/format.js');
  const { ticketFacts } = await import('../src/lib/ticket.js');
  const { questionStates } = await import('../src/lib/questionStates.js');
  assert.equal(outcomeLabel('review', 'approve', 'reply'), '답변으로 정함');
  assert.equal(outcomeLabel('review', 'approve'), '동의');
  assert.equal(outcomeTone('approve', 'reply'), undefined);
  assert.equal(outcomeTone('approve'), 'ok');
  const facts = ticketFacts({ request: { id: 5, meta: { questionId: 4 }, decision: { outcome: 'approve', choice: 'reply', decisionKind: 'review' } } });
  assert.deepEqual([facts.outcome, facts.ko.outcome], ['답변으로 정함', '답변으로 정함']);
  const q = { id: 4, kind: 'question', targetUserId: 2, targetName: '이동료', authorId: 1, createdAt: new Date().toISOString(), meta: { needsDecision: true, decisionKind: 'review' } };
  const states = questionStates([q, { id: 5, kind: 'decision_request', targetUserId: 2, authorId: 2, createdAt: q.createdAt, meta: { questionId: 4 }, decision: { outcome: 'approve', choice: 'reply' } }], [{ userId: 2, name: '이동료' }], {}, true);
  assert.equal(states.get(4)[0].choice, 'reply');
});

test('할 일 이름은 언어에 맞는 따옴표로 감싸요(영어 화면에 「」가 섞이지 않게)', () => {
  for (const f of ['WorkspacePanel', 'FlowPanel', 'HandoffCard']) assert.doesNotMatch(src(`components/${f}.jsx`), /「\$?\{/, f);
});

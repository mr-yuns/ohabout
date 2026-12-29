import test from 'node:test';
import assert from 'node:assert/strict';
import { decisionReviewInput, readQuestionForReply } from '../electron/workspaceDecision.mjs';

const question = { id: 10, roomId: 2, kind: 'question', authorId: 1, targetUserId: 3, bodyRev: 2, body: 'Should we keep the old policy?', meta: { needsDecision: true } };
const request = { id: 12, roomId: 2, kind: 'decision_request', meta: { askerId: 1, questionId: 10, questionRev: 2 }, decision: { outcome: 'conditional' } };
const source = (m, record = {}) => async path => path.includes('/export?') ? { decisions: [{ requestId: 12, question, answer: { body: 'Keep it.' }, outcome: 'conditional', note: 'Until June', ...record }] } : { message: m };

test('receiver reviews the verified current question; replies are revision-bound', async () => {
  const x = await decisionReviewInput(source(question), 2, 10, 3);
  assert.deepEqual(x.reply, { questionId: 10, questionRev: 2 });
  assert.match(x.context, /keep the old policy/);
  await assert.rejects(readQuestionForReply(source({...question, bodyRev: 3}), 2, 3, x.reply), { code: 'question_changed' });
  for (const m of [{...question, deleted:true}, {...question,locked:true}, {...question,roomId:7}, {...question, meta:{needsDecision:true, closed:true}}]) {
    await assert.rejects(decisionReviewInput(source(m),2,10,3));
  }
  await assert.rejects(decisionReviewInput(source(question),2,10,4));
});

test('originator resumes with chosen outcome, approved answer and note; never uses subsequently edited text', async () => {
  const {context, reply} = await decisionReviewInput(source(request,{answerChanged:true,approvedAnswerText:'Original answer',answer:{body:'Wrong new answer'}}),2,12,1);
  assert.equal(reply, undefined); assert.match(context,/Original answer/);assert.doesNotMatch(context,/Wrong new answer/);
  assert.match(context,/conditional/);assert.match(context,/Until June/);
  await assert.rejects(decisionReviewInput(source(request),2,12,3));
  await assert.rejects(decisionReviewInput(source({...request,decision:{outcome:'superseded'}}),2,12,1));
});

import { decisionReplyDraft, decisionRequestDraft } from '../core/decisionRequest.mjs';
test('decision drafts share only a real section, never the whole private answer', () => {
  assert.equal(decisionRequestDraft('A private investigation'), '');
  assert.equal(decisionRequestDraft('Private notes\n## 결정 요청\nShare this question.\n### 대안\nA or B?\n## 내 메모\nPrivate'), 'Share this question.\n### 대안\nA or B?');
  assert.equal(decisionRequestDraft('~~~md\n## Decision request\nexample\n~~~'), '');
  assert.equal(decisionRequestDraft('# Review\n## Decision request\nCan we approve?'), 'Can we approve?');
});

test('질문에 답할 때 채워 넣는 글은 에이전트가 답변 초안으로 쓴 부분만이에요(분석과 나에게 하는 말은 빠짐, S2A-18)', async () => {
  const analysis = '**현재 코드 동작**: `src/total.js`\n\n**선택지**\n- **A. 그대로**\n\n**추천: A.** 확정 전에 확인이 필요해요.\n\n';
  assert.equal(decisionReplyDraft(`${analysis}## 답변 초안\n네, 그렇게 해요.\n\n**조건**\n- 6월까지`), '네, 그렇게 해요.\n\n**조건**\n- 6월까지', '제목 아래의 굵은 줄은 초안의 일부');
  assert.equal(decisionReplyDraft(`${analysis}## 답변 초안\n네, 그렇게 해요.\n## 내 메모\n비밀`), '네, 그렇게 해요.');
  assert.equal(decisionReplyDraft(`${analysis}**답변 초안**\n네.\n\n## 내 메모\n비밀`), '네.');
  assert.equal(decisionReplyDraft(analysis), '', '초안이 없으면 분석을 대신 채우지 않음');
  assert.equal(decisionReplyDraft('~~~md\n## 답변 초안\n보기\n~~~'), '');
  // 에이전트에게 초안을 적을 자리를 말해요(사람이 보는 요청 글에는 넣지 않음)
  const asked = await decisionReviewInput(source(question), 2, 10, 3);
  assert.match(asked.context, /## 답변 초안/);
  assert.doesNotMatch(asked.text, /##/);
  assert.doesNotMatch((await decisionReviewInput(source(request), 2, 12, 1)).context, /답변 초안/);
});

test('답변 초안은 말없이 잘리지 않아요: 인용·코드·구분선·굵은 줄 뒤도 모두 남아요', () => {
  const kept = (answer, ...parts) => { const out = decisionReplyDraft(answer); for (const part of parts) assert.ok(out.includes(part), `${part} 이(가) 빠짐: ${out}`); };
  kept('검토\n\n## 답변 초안\n> 금요일 밤에 배포해도 될까요?\n\n네, 동의해요. 롤백 담당을 정해 주세요.', '금요일 밤에', '네, 동의해요. 롤백 담당을 정해 주세요.');
  kept('**답변 초안**\n\n조건부로 동의해요.\n\n**조건**\n- 롤백 담당을 정한다', '조건부로 동의해요.', '롤백 담당을 정한다');
  kept('## 답변 초안\n```yaml\nreplicas: 3\n```\n이 값으로 바꾸는 데 동의해요.', '```yaml\nreplicas: 3\n```', '이 값으로 바꾸는 데 동의해요.');
  for (const head of ['## 답변 초안', '**답변 초안**']) {
    kept(`${head}\n조건부로 동의해요.\n\n---\n\n조건: 롤백 담당`, '조건부로 동의해요.', '조건: 롤백 담당');
    kept(`${head}\n> 배포할까요?\n\n네, 해요.`, '배포할까요?', '네, 해요.');
    kept(`${head}\n\`\`\`\n네.\n\`\`\`\n월요일에 해요.\n\`\`\`\nnpm run deploy\n\`\`\``, '네.', '월요일에 해요.', 'npm run deploy');
  }
});

test('초안 전체를 인용이나 코드 칸으로 감쌌으면 감싼 표시만 벗겨요', () => {
  for (const head of ['## 답변 초안', '**답변 초안 (이도윤 님께)**']) {
    assert.equal(decisionReplyDraft(`${head}\n\n> 네, 그렇게 하겠습니다.\n>\n> 확인 부탁드려요.\n`), '네, 그렇게 하겠습니다.\n\n확인 부탁드려요.');
    assert.equal(decisionReplyDraft(`${head}\n\`\`\`\n네, 해요.\n\`\`\``), '네, 해요.');
  }
  assert.equal(decisionReplyDraft('## Draft reply\n```yaml\nreplicas: 3\n```'), '```yaml\nreplicas: 3\n```', '코드 자체가 답이면 그대로');
});

test('제목이 똑같은 칸을 먼저, 여럿이면 마지막 것을 써요. 뒤에 말이 붙은 제목은 초안이 아니에요', () => {
  assert.equal(decisionReplyDraft('### 답변 초안의 근거\n상대가 급해 보여요(내부 판단)\n\n## 답변 초안\n동의해요.'), '동의해요.');
  assert.equal(decisionReplyDraft('### 답변 초안의 근거\n상대가 급해 보여요(내부 판단)'), '');
  assert.equal(decisionReplyDraft('## 답변 초안\n처음 쓴 것\n\n## 다시 보니\n조건이 빠졌어요\n\n## 답변 초안\n조건부로 동의해요.'), '조건부로 동의해요.');
  assert.equal(decisionReplyDraft('## 답변 초안\n동의해요.\n\n### 이도윤 님께 보낼 답변 초안\n옛 글'), '동의해요.\n\n### 이도윤 님께 보낼 답변 초안\n옛 글', '똑같은 제목이 먼저');
  assert.equal(decisionReplyDraft('메모\n\n### 이도윤 님께 보낼 답변 초안:\n\n네, 그렇게 해요.'), '네, 그렇게 해요.', '똑같은 제목이 없으면 그 말로 끝나는 제목');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { decisionRecipients, postWorkspaceDecision, readDecisionQuestion } from '../src/ui/workspaceDecision.js';
import { slimEntry } from '../../app/electron/remoteAi.mjs';

const t = (k) => k;
const question = { id: 13, roomId: 7, kind: 'question', meta: { needsDecision: true }, targetUserId: 2, bodyRev: 2, body: 'Which policy should we publish?' };
const review = { questionId: 13, questionRev: 2 };
function context(memberMessage = question) {
  const sent = [];
  const room = { epoch: 5, api: async (method, path, value) => {
    if (method === 'GET' && path.endsWith('/messages/13')) return { message: memberMessage };
    if (method === 'GET') return { members: [{ userId: 2 }, { userId: 3 }, { userId: 9, disabled: true }] };
    sent.push(value); return { messages: [{ ...value, id: 14 }] };
  } };
  return { room, sent, meId: 2, roomId: 7, epoch: room.epoch, text: '  Edited before sending  ', clientId: 'abc', t };
}

test('send only the reviewed text to one active colleague, or reply to the original revision', async () => {
  const c = context();
  assert.deepEqual(decisionRecipients([{ userId: 2 }, { userId: 3 }, { userId: 9, disabled: true }], 2), [{ userId: 3 }]);
  await postWorkspaceDecision({ ...c, recipient: 3 });
  await postWorkspaceDecision({ ...c, review });
  assert.deepEqual(c.sent[0], { kind: 'question', body: 'Edited before sending', clientId: 'abc', targetUserId: 3, meta: { needsDecision: true, decisionKind: 'review', workspaceReview: true } });
  assert.deepEqual(c.sent[1], { kind: 'chat', threadId: 13, expectedQuestionRev: 2, questionBasis: question.body, body: 'Edited before sending', clientId: 'abc' });
});

test('explicitly recording a reviewed reply calls the atomic endpoint', async () => {
  const c = context();
  let recorded;
  const api = c.room.api;
  c.room.api = (method, path, value) => {
    if (method === 'GET') return api(method,path,value);
    recorded = { method, path, value };
    return { messages: [{id:40,kind:'chat'}, {id:41,kind:'decision_request'}, {id:42,kind:'decision'}] };
  };
  const result = await postWorkspaceDecision({ ...c, review, confirmDecision: true, outcome: 'reject' });
  assert.equal(result.id, 40);
  assert.equal(recorded.path, '/api/rooms/7/questions/13/decision-reply');
  assert.equal(recorded.value.expectedQuestionRev, 2);
  assert.equal(recorded.value.outcome, 'reject', '고른 판정을 함께 보냄(S2A-18)');
  assert.equal(recorded.value.body, 'Edited before sending');
});

test('inactive or different recipient, closed, stale, unreadable, and changed account cannot post', async () => {
  const c = context();
  for (const id of [2, 9, 999]) await assert.rejects(postWorkspaceDecision({ ...c, recipient: id }), /chooseRecipient/);
  await assert.rejects(postWorkspaceDecision({ ...c, epoch: 4, recipient: 3 }), { code: 'session_changed', quiet: true }, '계정이 바뀌면 조용히 끝냄');
  assert.equal(c.sent.length, 0);
  for (const m of [{ ...question, bodyRev: 3 }, { ...question, targetUserId: 9 }, { ...question, locked: true }, { ...question, locked: 'failed' }, { ...question, locked: 'gone' }, { ...question, deleted: true },
    { ...question, locked: 'waiting', bodyRev: 3 }, { ...question, locked: 'waiting', deleted: true }, { ...question, locked: 'waiting', meta: { closed: true } },
    { ...question, meta: { needsDecision: true, consult: { v: 1 } } }, { ...question, meta: { needsDecision: true, closed: true } }]) {
    const x = context(m);
    await assert.rejects(postWorkspaceDecision({ ...x, review }), (e) => e.code === 'question_changed');
    assert.equal(x.sent.length, 0);
  }
});

test('잠깐 기다리면 열릴 질문(열쇠를 기다리는 중)은 볼 수 없는 질문이 아님: 답은 보내지 않지만 다시 읽을 수 있는 실패로 남아 저절로 다시 읽음', async () => {
  const { settled } = await import('../../app/src/lib/failure.js');
  // 기다림의 뜻은 core 한 곳(waitingQuestion)에서만 정함(Mac 과 같음)
  assert.doesNotMatch(readFileSync(new URL('../src/ui/workspaceDecision.js', import.meta.url), 'utf8'), /locked/);
  for (const m of [{ ...question, body: '', locked: 'waiting' }, { ...question, body: '', meta: {}, targetUserId: null, locked: 'waiting' }]) {
    const c = context(m);
    await assert.rejects(readDecisionQuestion({ ...c, review }), (e) => e.message === 'mobile.wsScreen.questionFailed' && !e.denied && !settled(e), JSON.stringify(m));
    await assert.rejects(postWorkspaceDecision({ ...c, review }), /questionFailed/);
    assert.equal(c.sent.length, 0, '질문을 보기 전에는 보내지 않음');
  }
});

test('review records send only the question id and viewed revision to the same account phone', () => {
  const yes = slimEntry({ type: 'ai', text: 'draft', decisionReview: { ...review, privateExtra: 'no' } });
  assert.deepEqual(yes.decisionReview, review);
  assert.ok(!slimEntry({ type: 'ai', text: 'other', decisionReview: { questionId: -1, questionRev: 1 } }).decisionReview);
});

test('답장 시트(PA4-19): 원래 질문 전체를 위에 보이고, 읽지 못하면 다시 시도, 질문을 보기 전에는 결정으로 남길 수 없음', async () => {
  const c = context({ ...question, authorName: 'Kim' });
  assert.equal((await readDecisionQuestion({ ...c, review })).body, question.body);
  await assert.rejects(readDecisionQuestion({ ...context({ ...question, bodyRev: 3 }), review }), (e) => e.code === 'question_changed', '검토한 뒤 고친 질문');
  const fail = (status) => ({ ...c, room: { epoch: 5, api: async () => { throw Object.assign(new Error('x'), { status }); } }, review });
  await assert.rejects(readDecisionQuestion(fail(404)), (e) => e.code === 'question_changed', '지워진 질문은 다시 읽어도 없음');
  await assert.rejects(readDecisionQuestion(fail(0)), (e) => e.code === undefined, '읽지 못한 것은 바뀐 것이 아님(다시 읽기)');
  const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { DecisionQuestion, PersonStrip, WorkspaceDecisionAction } = await server.ssrLoadModule('/src/ui/WorkspaceDecisionAction.jsx');
    const html = (C, p) => renderToStaticMarkup(React.createElement(C, p));
    const long = `첫 줄\n${'가'.repeat(5000)}\n끝 줄`;
    const shown = html(DecisionQuestion, { question: { ...question, authorName: '김정책', body: long } });
    assert.ok(shown.startsWith('<blockquote') && shown.includes('끝 줄') && shown.includes('가'.repeat(5000)), '글은 모두 있고 네 줄까지 접어 보임(CSS)');
    const failed = html(DecisionQuestion, { question: null, issue: true, onRetry() {} });
    assert.match(failed, /class="fail-row-text">질문을 불러오지 못했어요<[\s\S]*다시 시도/, '줄 전체가 다시 읽는 단추');
    const gone = html(DecisionQuestion, { question: null, gone: true, onRetry() {}, onView() {} });
    assert.ok(gone.includes('질문이 바뀌었거나 이미 끝났어요') && gone.includes('>채널에서 보기<') && !gone.includes('다시 시도'), '바뀐 질문은 다시 읽어도 같아서 채널로 보냄');
    assert.match(html(DecisionQuestion, { question: null, onRetry() {} }), /^<p class="wd-note" role="status">/, '읽는 동안에도 질문 자리가 있음(글은 조금 늦게 나와 깜빡이지 않음)');
    // 답 아래 한 줄: 받은 질문이면 답하기, 그 밖에는 부탁하기(Mac 과 같은 말)
    const act = (entry) => html(WorkspaceDecisionAction, { room: { epoch: 1 }, roomId: 7, entry, me: { id: 2 } });
    assert.ok(act({ id: 'a', type: 'ai', text: '답', decisionReview: review }).includes('질문에 답하기'));
    assert.ok(act({ id: 'a', type: 'ai', text: '답' }).includes('결정 부탁하기'));
    // 누구에게: 얼굴 줄에서 한 사람. 여덟 명까지 그대로, 더 있으면 일곱 명과 [모두 보기]
    const crowd = (n) => Array.from({ length: n }, (_, i) => ({ userId: i + 10, name: `동료${i + 1}` }));
    const eight = html(PersonStrip, { people: crowd(8), value: '12', onPick() {} });
    assert.equal((eight.match(/aria-pressed=/g) || []).length, 8);
    assert.match(eight, /aria-pressed="true"[^>]*>(?:(?!<button)[\s\S])*동료3/);
    assert.ok(!eight.includes('모두 보기'));
    const twenty = html(PersonStrip, { people: crowd(20), value: '28', onPick() {} });
    assert.equal((twenty.match(/aria-pressed=/g) || []).length, 7);
    assert.ok(twenty.includes('모두 보기') && twenty.indexOf('동료19') >= 0 && twenty.indexOf('동료19') < twenty.indexOf('동료1<'), '목록에서 선택한 사람은 맨 앞에 보임');
  } finally { await server.close(); }
  const view = readFileSync(new URL('../src/ui/WorkspaceDecisionAction.jsx', import.meta.url), 'utf8');
  assert.match(view, /<AutoTextarea rows=\{review \? 3 : 4\} max=\{wholeText\}/, '답 칸은 글 길이만큼');
  assert.match(view, /const decide = canDecideReply && !!question && keep;/, '질문을 읽지 못했으면 결정으로 남기지 않음');
  assert.match(view, /failed === 'gone' \|\| \(canDecideReply && !question && !failed\)/, '질문이 바뀌었거나 아직 읽는 중이면 보내지 못함');
  // 작업 공간 정보가 늦게 와서 [질문에 답장] 줄이 나중에 붙어도 맨 아래를 지켜요(입력칸 뒤에 가리지 않게)
  const src = (n) => readFileSync(new URL(`../src/ui/${n}`, import.meta.url), 'utf8');
  assert.match(src('WorkspaceScreen.jsx'), /entryExtra=\{handoffExtra\} entryExtraReady=\{!!ws\?\.has\}/);
  assert.match(src('AiParts.jsx'), /\[s\.entries, s\.live, s\.activity, s\.notice, s\.problem, sideProblem, entryExtraReady, reading\]/);
});

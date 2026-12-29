// 질문 카드 아래의 상태 줄(lib/questionStates.js): 누가 어떻게 답하려는지. 특히 AI를 바로 쓰지 않는 질문이 "조사 중"으로 보이지 않는지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { consultNotes, directReplyBasis, failedQuestionsOf, pendingQuestionsOf, questionStates, questionStateText, readQuestionDecisions } from '../src/lib/questionStates.js';
import { t } from '../core/i18n/index.mjs';
import { readKoSource } from './koSource.mjs';

const now = new Date().toISOString();
const q = (id, targetUserId = 1, extra = {}) => ({ id, kind: 'question', authorId: 2, targetUserId, targetName: '윤답변', createdAt: now, meta: {}, ...extra });
const me = (extra = {}) => ({ userId: 1, name: '윤답변', ai: 'claude', aiStatus: 'online', aiFromId: 0, ...extra });
const stateOf = (states, id) => states.get(id)?.map((s) => s.state).join();

const reviewers = [
  me({ name: '서버담당', ai: 'none' }),
  me({ userId: 3, name: '화면담당', ai: 'none' }),
];
const sharedQuestion = id => q(id, 1, { meta: { needsDecision: true, targets: reviewers.map(({ userId, name }) => ({ userId, name })) } });
const request = (id, questionId, targetUserId, outcome) => ({
  id, kind: 'decision_request', targetUserId, meta: { questionId }, decision: outcome ? { outcome } : null,
});

test('직접 답글은 자신이 보고 있는 판정 필요 질문의 버전과 제한된 미리보기만 캡처한다', () => {
  const root = q(2, 1, { meta:{needsDecision:true}, body:'월요일'.repeat(250), bodyRev:0 });
  const basis = directReplyBasis(root,1);
  assert.equal(basis.expectedQuestionRev,0);
  assert.equal([...basis.questionBasis].length,500);
  assert.ok(basis.questionBasis.endsWith('…'));
  for (const changed of [{...root,locked:'waiting'},{...root,deleted:true},{...root,meta:{}},{...root,kind:'chat'}]) {
    assert.equal(directReplyBasis(changed,1),undefined);
  }
  assert.equal(directReplyBasis(root,9),undefined);
});

test('두 사람이 차례로 직접 답하고 판정하면 각 결과를 원 질문에 유지한다', () => {
  const question = sharedQuestion(10);
  const messages = [question, request(13, 10, 1, 'approve')];
  const read = () => questionStates(messages, reviewers, {}, true).get(10);
  const first = { userId: 1, name: '서버담당', state: 'decided', outcome: 'approve' };
  question.thread = { participants: [1] };
  assert.deepEqual(read(), [first, { userId: 3, name: '화면담당', state: 'human' }]);
  question.thread.participants.push(3);
  const second = request(15, 10, 3);
  messages.push(second);
  assert.deepEqual(read(), [first, { userId: 3, name: '화면담당', state: 'decision', requestId: 15 }]); // 판정 카드로 바로 가는 단추에 씀
  second.decision = { outcome: 'conditional' };
  assert.deepEqual(read(), [first, { userId: 3, name: '화면담당', state: 'decided', outcome: 'conditional' }]);
});

test('같은 담당자가 받은 다른 질문의 판정 결과는 섞이지 않고, 요청이 없는 옛 답은 판정 대기로 세지 않는다', () => {
  const question = sharedQuestion(20);
  question.thread = { participants: [1] };
  const messages = [question, sharedQuestion(21), request(23, 21, 1, 'approve')];
  const states = questionStates(messages, reviewers, {}, true);
  assert.equal(stateOf(states, 20), 'answered,human');
  assert.equal(stateOf(states, 21), 'decided,human');
});

test('다시 요청했으면 수신 순서와 관계없이 최신 요청만 사용하고 닫힌 요청은 업무 판정으로 표시하지 않는다', () => {
  const question = sharedQuestion(30);
  const superseded = request(32, 30, 1, 'superseded');
  const closed = request(34, 30, 3, 'closed');
  const messages = [question, closed, superseded];
  assert.equal(stateOf(questionStates(messages, reviewers, {}, true), 30), 'answered,decisionClosed');
  messages.unshift(request(33, 30, 1, 'reject'));
  assert.deepEqual(questionStates(messages, reviewers, {}, true).get(30), [
    { userId: 1, name: '서버담당', state: 'decided', outcome: 'reject' },
    { userId: 3, name: '화면담당', state: 'decisionClosed' },
  ]);
});

test('지난주 다중 판정 질문은 확정 결과와 남은 사람을 보여 주고 자동 조사 상태를 되살리지 않는다', () => {
  const question = sharedQuestion(35);
  question.createdAt = new Date(Date.now() - 8 * 864e5).toISOString();
  const messages = [question, request(36, 35, 1, 'approve')];
  assert.equal(stateOf(questionStates(messages, [me(), me({ userId: 3 })], {}, true), 35), 'decided,awaitingReply');
  messages.push(request(37, 35, 3));
  assert.equal(stateOf(questionStates(messages, reviewers, {}, true), 35), 'decided,decision');
  messages[2].decision = { outcome: 'conditional' };
  assert.equal(stateOf(questionStates(messages, reviewers, {}, true), 35), 'decided,decided');
  const ordinary = { ...question, meta: { ...question.meta, needsDecision: false } };
  assert.equal(questionStates([ordinary], reviewers, {}, true).size, 0);
});

test('과거 페이지에서는 원문에 붙은 수신자별 기록을 사용하고 옛 서버의 불완전한 창으로 상태를 추측하지 않는다', () => {
  const question = sharedQuestion(35);
  question.createdAt = new Date(Date.now() - 8 * 864e5).toISOString();
  const msgs = [question, request(36, 35, 1), request(37, 35, 3, 'reject')];
  assert.equal(questionStates(msgs, reviewers, {}, false).size, 0);
  question.questionDecisions = [
    { requestId: 36, targetUserId: 1, outcome: 'approve' },
    { requestId: 38, targetUserId: 3, outcome: null },
  ];
  const rows = questionStates(msgs, reviewers, {}, false).get(35);
  assert.deepEqual(rows.map(s => [s.state, s.outcome]), [['decided', 'approve'], ['decision', undefined]]);
  question.questionDecisions = [];
  assert.equal(stateOf(questionStates([question], reviewers, {}, false), 35), 'awaitingReply,awaitingReply');
});

test('판정 요약이 없는 서버에서 이 질문의 확정 기록을 읽고 수신자 전원이 확인되면 조회를 멈춘다', async () => {
  const question = { ...sharedQuestion(20), roomId: 4 };
  const result = (id, authorId, outcome, questionId = 20) => ({
    id, roomId: 4, kind: 'decision', authorId, meta: { questionId, outcome },
  });
  const pages = [
    { questions: [question], messages: [result(60, 1, 'approve'), result(71, 3, 'reject', 9)], hasMore: true },
    { questions: [question], messages: [result(45, 3, 'conditional'), result(46, 1, 'reject')], hasMore: true },
  ];
  const paths = [];
  const records = await readQuestionDecisions(question, (_method, path) => { paths.push(path); return pages.shift(); });
  assert.deepEqual(records.map(m => m.id), [60, 45]);
  assert.deepEqual(paths, ['/api/rooms/4/question-activity?ids=20', '/api/rooms/4/question-activity?ids=20&before=60']);
});

test('조회 실패나 원문을 읽을 수 없는 응답을 확정 기록이 없는 상태와 구별한다', async () => {
  const question = { ...sharedQuestion(20), roomId: 4 };
  await assert.rejects(readQuestionDecisions(question, () => Promise.reject(Error('연결 끊김'))), /연결 끊김/);
  await assert.rejects(readQuestionDecisions(question, async () => ({ questions: [], messages: [] })));
  assert.deepEqual(await readQuestionDecisions(question, async () => ({ questions: [question], messages: [], hasMore: false })), []);
});

test('수정 전 판정 요청은 현재 질문의 결과와 구분하고 이후 생성된 새 요청이 우선한다', () => {
  const question = q(10, 1, { meta:{needsDecision:true}, questionDecisions:[{requestId:15,targetUserId:1,questionRev:0,outcome:null,outdatedQuestion:true}] });
  const records = [question, request(15,10,1)];
  assert.equal(stateOf(questionStates(records,[me()],{},false),10), 'outdatedDecision');
  const multi = sharedQuestion(10);
  multi.questionDecisions = question.questionDecisions;
  records[0] = multi;
  assert.equal(stateOf(questionStates(records,reviewers,{},true),10), 'outdatedDecision,human');
  records.push(request(16,10,1,'approve'));
  assert.equal(stateOf(questionStates(records,reviewers,{},true),10), 'decided,human');
});

test('단일 담당자의 판정 질문도 답만 오고 판정이 없으면 판정이 남았다고 보이고, 판정하면 결과가 보인다', () => {
  const question = q(40, 1, { meta: { needsDecision: true } });
  const pending = request(42, 40, 1);
  const messages = [question, { id: 41, kind: 'ai_draft', parentId: 40, authorId: 1 }, pending];
  assert.deepEqual(questionStates(messages, [me()], {}, true).get(40), [{ userId: 1, name: '윤답변', state: 'decision', requestId: 42 }]);
  pending.decision = { outcome: 'reject' };
  assert.deepEqual(questionStates(messages, [me()], {}, true).get(40), [{ userId: 1, name: '윤답변', state: 'decided', outcome: 'reject' }]);
  // 판정이 필요 없는 질문은 예전처럼 답이 오면 줄을 지웁니다.
  const plain = q(43, 1, { thread: { participants: [1] } });
  assert.equal(questionStates([plain], [me()], {}, true).has(43), false);
});

test('협의(선택지로 묻기)는 받는 사람이 한 명이어도 고른 답과 닫힘을 따라간다', () => {
  const consult = (over = {}) => q(44, 1, { meta: { needsDecision: true, consult: { v: 1 }, ...over } });
  const read = (question, ...rest) => questionStates([question, ...rest], [me()], {}, true).get(44);
  // 고르기 전: 스레드에 말만 남겨도 답한 것이 아니에요(고르는 칸이 남아야 함)
  assert.notEqual(read(consult())[0].state, 'decided');
  assert.equal(['answered', 'decided', 'decisionClosed'].includes(read({ ...consult(), thread: { participants: [1] } })?.[0].state), false);
  // 고른 뒤: 어느 안인지 찾을 요청 번호까지
  assert.deepEqual(read(consult(), request(45, 44, 1, 'chosen')), [{ userId: 1, name: '윤답변', state: 'decided', outcome: 'chosen', requestId: 45 }]);
  // 물은 사람이 닫음: 'AI 답을 올리지 않기로 했다'가 아니라 닫힌 요청
  assert.equal(read(consult({ closed: true }), request(45, 44, 1, 'closed'))[0].state, 'decisionClosed');
  assert.equal(read(consult({ closed: true }))[0].state, 'decisionClosed'); // 닫은 요청 글이 아직 오지 않은 때
  // 일주일이 지나도 고른 답은 남아요
  const old = { ...consult(), createdAt: new Date(Date.now() - 8 * 864e5).toISOString() };
  assert.equal(read(old, request(45, 44, 1, 'chosen'))[0].state, 'decided');
  assert.equal(read(old)[0].state, 'awaitingReply');
});

test('오래된 질문도 서버가 준 사람별 판정 기록은 보여 주고 자동 조사 상태는 되살리지 않는다', () => {
  const old = new Date(Date.now() - 8 * 864e5).toISOString();
  const question = sharedQuestion(50);
  question.createdAt = old;
  question.questionDecisions = [
    { requestId: 51, targetUserId: 1, outcome: 'approve' },
    { requestId: 52, targetUserId: 3, outcome: null },
  ];
  const rows = questionStates([question], reviewers, {}, true).get(50);
  assert.deepEqual(rows, [
    { userId: 1, name: '서버담당', state: 'decided', outcome: 'approve' },
    { userId: 3, name: '화면담당', state: 'decision', requestId: 52 },
  ]);
  const ordinary = { ...question, meta: { needsDecision: false } };
  assert.equal(questionStates([ordinary], reviewers, {}, true).has(50), false);
});

test('기본: 답이 왔으면 줄이 없고, AI 상태에 따라 곧 조사·조사 중·준비 안 됨', () => {
  const msgs = [q(10), q(11), { id: 12, kind: 'ai_draft', parentId: 10, authorId: 1, createdAt: now }];
  const online = questionStates(msgs, [me()], {}, true);
  assert.equal(online.has(10), false);
  assert.equal(stateOf(online, 11), 'online');
  assert.equal(stateOf(questionStates(msgs, [me({ aiStatus: 'busy' })], {}, true), 11), 'busy');
  const off = questionStates(msgs, [me({ aiStatus: 'offline', aiWhy: 'folder' })], {}, true);
  assert.deepEqual(off.get(11), [{ userId: 1, name: '윤답변', state: 'offline', why: 'folder' }]);
  assert.equal(stateOf(questionStates(msgs, [me({ ai: 'none' })], {}, true), 11), 'human');
  // 연결한 모델(ai 'llm')의 구버전·동의 구분(aiWhy 'project_auto')은 그 모델을 없애며 뺐어요(서버도 'llm' 을 'none' 으로 바꿈).
  assert.equal(stateOf(questionStates(msgs, [me({ aiFromId: 11 })], {}, true), 11), 'early');
  assert.equal(stateOf(questionStates(msgs, [], {}, true), 11), 'left');
  assert.equal(questionStates(msgs, [me()], {}, false).size, 0); // 뒤쪽 글을 다 읽지 않았으면 정하지 않음
});

test('질문 수정으로 이전 조사가 중단되면 재조사를 안내하고 새 답을 받으면 안내가 사라진다', () => {
  const note = { kind: 'ai_note', authorId: 1, meta: { questionChanged: true, replyTo: 10 } };
  const msgs = [q(10), q(11), note];
  const shown = questionStates(msgs, [me()], {}, true);
  assert.equal(stateOf(shown, 10), 'questionChanged');
  assert.equal(stateOf(shown, 11), 'online');
  msgs.push({kind:'ai_draft', parentId:10, authorId:1});
  assert.equal(questionStates(msgs, [me()], {}, true).has(10), false);
});

test('바로 쓰지 않는 방: 누른 질문 하나를 조사하는 중에도 조사하지 않는 다른 질문은 조사 중이 아님', () => {
  const msgs = [q(10), q(11)];
  const manual = me({ aiWhy: 'manual' });
  assert.deepEqual([10, 11].map((id) => stateOf(questionStates(msgs, [manual], {}, true), id)), ['manual', 'manual']);
  // 10번을 눌러 조사하는 중: 10번만 조사 중, 11번은 그대로 "바로 쓰지 않음"(질문한 사람의 화면도 같음)
  const busy = me({ aiStatus: 'busy', aiWhy: 'manual' });
  const progress = { 1: { label: '질문을 조사하고 있어요', questionId: 10 } };
  assert.deepEqual([10, 11].map((id) => stateOf(questionStates(msgs, [busy], progress, true), id)), ['busy', 'manual']);
  // 어느 질문인지 모르면(옛 앱·진행 알림을 못 받음) 조사 중이라고 하지 않음
  assert.deepEqual([10, 11].map((id) => stateOf(questionStates(msgs, [busy], {}, true), id)), ['manual', 'manual']);
  // 바로 조사하는 사람(까닭 없음)은 지금처럼 모두 조사 중
  assert.deepEqual([10, 11].map((id) => stateOf(questionStates(msgs, [me({ aiStatus: 'busy' })], progress, true), id)), ['busy', 'busy']);
  // 답을 확인하는 중(review)은 그대로
  assert.equal(stateOf(questionStates(msgs, [busy], { 1: { review: true } }, true), 11), 'review');
});

test('재조사 중인 질문과 검토 대기인 질문은 이전 실패 기록보다 현재 상태가 먼저 보인다', () => {
  const notes = [10, 11, 12].map(id => ({kind:'ai_note', authorId:1, meta:{replyTo:id, error:true}}));
  const msgs = [q(10), q(11), q(12), ...notes];
  const busy = me({ aiStatus: 'busy' });
  const progress = {1: { questionId: 10 }};
  const mine = { userId: 1, pendingQuestions: new Set([11]) };
  const states = questionStates(msgs, [busy], progress, true, mine);
  assert.deepEqual([10, 11, 12].map(id => stateOf(states,id)), ['busy', 'review', 'failed']);
  const reviewed = questionStates(msgs, [me()], {1: {review:true, questionId:11}}, true);
  assert.deepEqual([10,11,12].map(id => stateOf(reviewed,id)), ['failed','review','failed']);
});

test('조사 실패: 안내 글이 없어도 질문에 적힌 실패나 이 Mac 의 기록으로 보이고, "곧 조사해요"가 남지 않음', () => {
  const failed = { ...q(10), meta: { ...q(10).meta, failedBy: [1] } };
  assert.equal(stateOf(questionStates([failed], [me()], {}, true), 10), 'failed');
  assert.equal(stateOf(questionStates([failed], [me({ aiStatus: 'busy' })], {}, true), 10), 'failed', '다른 일을 하는 중이어도');
  assert.equal(stateOf(questionStates([failed], [me({ aiStatus: 'busy' })], { 1: { questionId: 10 } }, true), 10), 'busy', '이 질문을 다시 조사하는 중');
  assert.equal(stateOf(questionStates([{ ...q(10), meta: { ...q(10).meta, failedBy: [2] } }], [me()], {}, true), 10), 'online', '다른 사람의 실패');
  const failedQuestions = failedQuestionsOf([{ type: 'error', questionId: 10 }, { type: 'error', questionId: 11, stopped: true }, { type: 'answer', questionId: 11 }, { type: 'error' }]);
  assert.deepEqual([...failedQuestions], [10]);
  assert.deepEqual([...pendingQuestionsOf([{ status: 'pending', type: 'answer', questionId: 1 }, { status: 'pending', type: 'aitask', dest: 'answer', origin: { id: 2 } }, { status: 'pending', type: 'aitask', dest: 'chat', origin: { id: 3 } }, { status: 'sent', type: 'answer', questionId: 4 }])], [1, 2]);
  assert.equal(stateOf(questionStates([q(10)], [me()], {}, true, { userId: 1, failedQuestions }), 10), 'failed');
  assert.equal(stateOf(questionStates([q(10)], [me()], {}, true, { userId: 3, failedQuestions }), 10), 'online', '남의 줄에는 이 Mac 의 기록을 쓰지 않음');
});

test('한도로 조사하지 않음: 봇이 꺼져 안내 글이 없는 방에서도 질문에 적힌 것으로 보임. 실패보다 먼저, 맡아서 조사하면 조사 중', () => {
  const limited = (id, more = {}) => ({ ...q(10), meta: { ...q(10).meta, limitedBy: [id], ...more } });
  assert.equal(stateOf(questionStates([limited(1)], [me()], {}, true), 10), 'limited');
  assert.equal(stateOf(questionStates([limited(1)], [me()], {}, true, { userId: 1, failedQuestions: new Set([10]) }), 10), 'limited', '내 화면(이 Mac 의 기록)도');
  assert.equal(stateOf(questionStates([limited(1)], [me({ aiStatus: 'busy' })], { 1: { questionId: 10 } }, true), 10), 'busy');
  assert.equal(stateOf(questionStates([limited(2)], [me()], {}, true), 10), 'online', '다른 사람의 한도');
});

test('조사할 차례를 기다리는 질문: 실패·한도 표시보다 먼저 보이고, 시작하면 조사 중. 남의 줄에는 쓰지 않음', () => {
  const failed = { ...q(10), meta: { ...q(10).meta, failedBy: [1] } };
  const queuedQuestions = new Set([10]);
  const mine = { userId: 1, failedQuestions: new Set([10]), queuedQuestions };
  assert.equal(stateOf(questionStates([failed], [me()], {}, true, mine), 10), 'queued');
  assert.equal(stateOf(questionStates([failed], [me({ aiStatus: 'busy' })], { 1: { questionId: 10 } }, true, mine), 10), 'busy');
  assert.equal(stateOf(questionStates([failed], [me()], {}, true, { userId: 3, queuedQuestions }), 10), 'failed');
  assert.equal(questionStateText({ state: 'queued' }, { toMe: true }), t('ai.task.status.queued'));
  const card = readFileSync(new URL('../src/components/Message.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(card.match(/const RESEARCHABLE = .*/)[0], /queued/, '기다리는 동안 [다시 조사]는 없음');
});

test('바로 쓰기를 켠 방: 켜기 전에 온 질문은 내 화면에서 [내 AI로 조사]가 보이는 상태로, 켠 뒤의 질문은 곧 조사', () => {
  const msgs = [q(10), q(11), q(20)];
  const mine = { userId: 1, autoFrom: 11 };
  assert.deepEqual([10, 11, 20].map((id) => stateOf(questionStates(msgs, [me()], {}, true, mine), id)), ['before', 'before', 'online']);
  // 켠 뒤의 질문을 조사하는 중에도 켜기 전 질문은 조사 중이 아님. 켜기 전 질문을 눌러 조사하면 그 질문만 조사 중
  const busy = me({ aiStatus: 'busy' });
  assert.deepEqual([10, 20].map((id) => stateOf(questionStates(msgs, [busy], { 1: { questionId: 20 } }, true, mine), id)), ['before', 'busy']);
  assert.deepEqual([10, 11].map((id) => stateOf(questionStates(msgs, [busy], { 1: { questionId: 10 } }, true, mine), id)), ['busy', 'before']);
  // 남의 줄에는 쓰지 않음(그 사람의 기준은 이 Mac 이 모름), 기준이 없으면(꺼 둔 방·예전부터 켜 둔 방) 그대로
  const other = { userId: 3, name: '박다른', ai: 'claude', aiStatus: 'online', aiFromId: 0 };
  assert.equal(stateOf(questionStates([q(10, 3)], [other], {}, true, mine), 10), 'online');
  assert.equal(stateOf(questionStates(msgs, [me()], {}, true, { userId: 1, autoFrom: 0 }), 10), 'online');
  assert.equal(stateOf(questionStates(msgs, [me()], {}, true), 10), 'online');
});

test('화면: 켜기 전 질문 카드에도 안내·[답하기]가 보이고(옛 [작업 맡기기]는 3b에 없앰), 방은 이 Mac 의 기준 번호를 넘김', () => {
  const read = (p) => readKoSource(new URL(`../src/${p}`, import.meta.url), 'utf8'); // 번역 키를 한국어 원문으로 풀어 읽음
  const message = read('components/Message.jsx');
  assert.equal(questionStateText({ state: 'before' }, { toMe: true }), '자동 조사를 켜기 전에 온 질문이에요.');
  assert.match(message, /questionStateText\(\{ state, why \}/);
  // 3b: 질문 카드의 [작업 맡기기] 단추는 없앴어요. 예전 [내 AI로 조사]·[다시 조사]도 없음
  assert.ok(!message.includes('TaskButton'));
  assert.ok(!message.includes("'내 AI로 조사'"));
  const room = read('components/Room.jsx');
  assert.match(room, /const autoFrom = local\?\.roomId === snap\.room\.id && local\.autoAnswerOn \? local\.autoAnswerFrom \|\| 0 : 0;/);
  assert.match(room, /questionStates\(messages, members, progress, !snap\.hasNewer, \{ userId: user\.id, autoFrom, pendingQuestions, failedQuestions, queuedQuestions \}\)/);
  assert.match(read('App.jsx'), /review: !!data\.review, \.\.\.\(data\.questionId \? \{ questionId: data\.questionId \} : \{\}\) \}/);
});

test('에이전트의 상태를 모르는 사람(큰 채널의 가벼운 명단 줄): 꺼졌다거나 직접 답한다고 짐작하지 않음. 글로 아는 상태는 그대로', () => {
  const light = { userId: 1, name: '윤답변', ai: 'none', disabled: false };
  assert.equal(stateOf(questionStates([q(10)], [light], {}, true), 10), '');
  assert.equal(stateOf(questionStates([q(10)], [{ ...light, ai: 'claude' }], {}, true), 10), '');
  assert.equal(questionStateText({ state: '' }, { who: '윤답변' }), undefined, '그릴 글이 없음');
  assert.equal(stateOf(questionStates([q(10)], [{ ...light, disabled: true }], {}, true), 10), 'disabled');
  assert.equal(stateOf(questionStates([q(10, 1, { meta: { failedBy: [1] } })], [light], {}, true), 10), 'failed');
  assert.equal(stateOf(questionStates([q(10)], [light], { 1: { review: true, questionId: 10 } }, true), 10), 'review');
  assert.equal(stateOf(questionStates([q(10)], [{ ...light, aiStatus: 'offline', ai: 'claude' }], {}, true), 10), 'offline', '알면 전과 같음');
});

test('협의 질문에 남기는 줄은 Mac 과 폰이 같은 것: 나감·사용 중지·질문 바뀜만', () => {
  const all = ['online', 'busy', 'review', 'answered', 'decided', 'decision', 'decisionClosed', 'left', 'disabled', 'outdatedDecision', ''].map((state) => ({ state }));
  assert.deepEqual(consultNotes(all).map((x) => x.state), ['left', 'disabled', 'outdatedDecision']);
  assert.equal(consultNotes(undefined), undefined);
  for (const p of ['../src/components/Message.jsx', '../../mobile/src/ui/Message.jsx']) assert.match(readFileSync(new URL(p, import.meta.url), 'utf8'), /consultNotes\(/, p);
});

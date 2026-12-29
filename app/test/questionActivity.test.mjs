import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readQuestionActivity } from '../electron/questionActivity.mjs';

test('오래된 채널 잡담 뒤의 질문 답도 질문별 페이지에서 찾는다', async () => {
  const question = { id: 1, kind: 'question', targetUserId: 2, body: '배포 기준을 정해 주세요.', meta: {} };
  const rows = Array.from({ length: 700 }, (_, i) => ({ id: i + 2, kind: 'chat', authorId: 3, body: '일반 잡담', meta: {} }));
  rows.push({ id: 702, kind: 'chat', authorId: 2, body: '수요일로 확정합니다.', meta: { replyTo: 1 } });
  const calls = [];
  const answers = await readQuestionActivity(async (method, path) => {
    calls.push(path);
    if (path.includes('question-activity')) return { questions: [question], messages: [{ ...rows.at(-1) }] };
    throw new Error(`unexpected ${method} ${path}`);
  }, 1, [1], 1);
  assert.equal(answers.count, 1);
  assert.equal(answers.answers[0].replies[0].body, '수요일로 확정합니다.');
  assert.equal(calls.length, 1);
});

test('질문 원문을 읽는 중 일시 장애는 삭제나 답 없음으로 바꾸지 않는다', async () => {
  await assert.rejects(readQuestionActivity(async () => {
    throw Object.assign(new Error('잠시 연결이 끊겼어요.'), { code: 'server_busy' });
  }, 1, [1], 1), { code: 'server_busy' });
});

test('구형 서버에서도 질문 이후 600건보다 늦은 직접 답장까지 찾고, 불러온 구간이 겹치지 않는다', async () => {
  const root = { id: 1, kind: 'question', targetUserId: 2, body: '배포일' };
  const noise = Array.from({length: 700}, (_, i) => ({ id: i + 2, authorId: 3, kind: 'chat', meta: {} }));
  const reply = { id: 702, kind: 'chat', authorId: 2, meta: {replyTo: 1}, body: '수요일' };
  const all = [...noise, reply];
  const cursors = [];
  const query = async (_, path) => {
    if (path.includes('question-activity')) throw Object.assign(Error(), {code:'not_found'});
    if (path.endsWith('/messages/1')) return { message: root };
    if (path.includes('latest=1')) return { messages: [reply] };
    const after = Number(new URL(path, 'https://example.invalid').searchParams.get('after'));
    cursors.push(after);
    const rows = all.filter(m => m.id > after);
    return { messages: rows.slice(0, 120), hasNewer: rows.length > 120 };
  };
  const found = await readQuestionActivity(query, 1, [1], 1);
  assert.deepEqual(found.answers[0].replies, [reply]);
  assert.deepEqual(cursors, [1, 121, 241, 361, 481, 601]);
});

test('두 질문의 여러 페이지에서 다른 사람의 댓글·지운 글을 빼고 수신자의 답만 순서대로 합친다', async () => {
  const questions = [{id:3,kind:'question',targetUserId:7}, {id:5,kind:'question',targetUserId:9}];
  const pages = [
    { messages: [{id:130,kind:'chat',authorId:9,threadId:5}, {id:144,kind:'ai_note',authorId:7,meta:{replyTo:3,error:true}}], hasMore:true },
    { messages: [{id:128,kind:'chat',authorId:7,meta:{replyTo:3}}, {id:129,kind:'chat',authorId:9,threadId:3}], hasMore:true },
    { messages: [{id:13,kind:'chat',authorId:7,threadId:3,deleted:true}], hasMore:false },
  ];
  const calls = [];
  const result = await readQuestionActivity(async (_, path) => {
    calls.push(path);
    return {questions, ...pages.shift()};
  }, 1, [3, 5], 1);
  assert.equal(calls.length, 3);
  assert.ok(calls[1].endsWith('before=130') && calls[2].endsWith('before=128'));
  assert.deepEqual(result.answers.map(a => a.replies.map(m=>m.id)), [[128],[130]]);
  assert.deepEqual([result.count,result.last,result.failedAt], [2,130,144]);
});

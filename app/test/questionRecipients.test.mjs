import test from 'node:test';
import assert from 'node:assert/strict';
import * as hints from '../src/lib/askHint.js';
import { postQuestion } from '../src/lib/postSent.js';

test('여러 사람에게 보낼 때 지금 자동으로 조사할 수 있는 사람만 그렇게 표시한다', () => {
  const members = [
    { ai: 'claude', aiStatus: 'online' },
    { ai: 'codex', aiStatus: 'busy' },
    { ai: 'none', aiStatus: 'offline' },
    { ai: 'claude', aiStatus: 'busy', aiWhy: 'manual' },
    { ai: 'codex', aiStatus: 'offline', aiWhy: 'folder' },
  ];
  assert.equal(hints.groupAnswerHint(members), '에이전트 자동 조사 2명 · 직접 답변 1명 · 담당자 확인 후 응답 1명 · 에이전트 준비 안 됨 1명');
  assert.equal(hints.groupAnswerHint([members[2], members[2]]), '직접 답변 2명');
});

test('상태를 알 수 없는 구성원도 자동 조사로 안내하지 않는다', () => {
  assert.equal(hints.groupAnswerHint([{ ai: 'claude' }, { ai: 'codex', aiStatus: 'offline' }]), '에이전트 준비 안 됨 2명');
});

const question = { kind: 'question', body: '검토 부탁드립니다', targetUserId: 3, clientId: 'test-question-42',
  files: ['f'], meta: { needsDecision: true, decisionKind: 'tech' } };
const posted = { ...question, id: 42, meta: { ...question.meta, files: [{ id: 'f' }] } };

test('질문 저장 직후 응답을 잃으면 원래 전송 번호로 결과를 읽는다', async () => {
  const calls = [];
  const api = async (method, path) => {
    calls.push([method, path]);
    if (method === 'POST') throw Object.assign(new Error('연결 끊김'), { code: 'offline' });
    return { messages: [posted] };
  };
  assert.deepEqual(await postQuestion(api, 8, question, false), [posted]);
  assert.deepEqual(calls, [['POST', '/api/rooms/8/messages'], ['GET', '/api/rooms/8/messages/sent/test-question-42']]);
});

test('이전 전송이 이미 저장됐으면 수정한 문구·수신자·판정·첨부를 새로 보냈다고 처리하지 않는다', async () => {
  const api = async method => {
    assert.equal(method, 'GET');
    return { messages: [posted] };
  };
  assert.deepEqual(await postQuestion(api, 8, question, true), [posted]);
  for (const change of [{ body: '수정된 일정' }, { targetUserId: 4 }, { meta: {} }, { files: [] }]) {
    await assert.rejects(postQuestion(api, 8, { ...question, ...change }, true), { code: 'previous_question' });
  }
});

test('아직 저장되지 않은 질문만 같은 번호로 다시 보낸다', async () => {
  const calls = [];
  const api = async (method, path, payload) => {
    calls.push(method);
    if (method === 'GET') return { messages: [] };
    assert.equal(payload.clientId, question.clientId);
    return { messages: [posted] };
  };
  assert.deepEqual(await postQuestion(api, 8, question, true), [posted]);
  assert.deepEqual(calls, ['GET', 'POST']);
});

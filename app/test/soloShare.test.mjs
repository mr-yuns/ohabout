import test from 'node:test';
import { shareAttempt } from '../src/lib/shareAttempt.js';
import assert from 'node:assert/strict';
import { replyFingerprint, shareDestinations, sendReviewedReply, sendReviewedQuestion, loadShareMembers } from '../src/lib/soloShare.js';

test('공유할 수 있는 대화·1:1만 남기고 같은 이름은 워크스페이스와 대화 번호로 구별한다', () => {
  const spaces = [{ id: 1, name: '기획' }, { id: 2, name: '개발' }];
  const room = { id: 10, joined: true, spaceId: 1, title: '주간 보고', memberCount: 2, visibility: 'private' };
  const rooms = [room, { ...room, id: 11, spaceId: 2 }, { ...room, id: 12, joined: false },
    { ...room, id: 13, archived: true }, { ...room, id: 14, dm: { userId: 2, name: '김동료' } }];
  const results = shareDestinations(rooms, spaces, '');
  assert.deepEqual(results.map(r => r.id).sort(), [10, 11, 14]);
  assert.deepEqual(shareDestinations(rooms, spaces, '개발 ㅈㄱ').map(r => r.id), [11]);
  assert.match(results.find(r => r.id === 10).label, /기획/);
  assert.match(results.find(r => r.id === 10).label, /2명/);
  assert.match(results.find(r => r.id === 14).label, /김동료.*다이렉트 메시지/);
  const twins = shareDestinations([room, { ...room, id: 18 }], spaces, '').map(r => r.label);
  assert.notEqual(twins[0], twins[1]);
});

test('재시작 후 같은 답의 전송 결과를 찾는 식별값에는 본문과 세션 원문이 드러나지 않는다', async () => {
  const a = await replyFingerprint('solo:claude:private', '비공개\r\n본문');
  assert.match(a, /^[a-f0-9]{64}$/);
  const live = await replyFingerprint('s', '실시간 답', 'provider-1');
  assert.equal(live, await replyFingerprint('s', '다시 읽은 같은 차례의 답', 'provider-1'));
  assert.notEqual(live, await replyFingerprint('s', '실시간 답', 'provider-2'));
  assert.equal(a, await replyFingerprint('solo:claude:private', '비공개\n본문 '));
  assert.notEqual(a, await replyFingerprint('solo:codex:other', '비공개\n본문'));
});

test('사람이 검토한 메시지와 멱등성 번호만 목적지에 보내고 AI·첨부·질문 정보는 싣지 않는다', async () => {
  const calls = [], api = async (...args) => { calls.push(args); return { messages: [{ id: 21 }] }; };
  const id = 'baccaace-8c7a-4e86-8c91-8b01e22b1fa4';
  const result = await sendReviewedReply(10, '  팀에 전달할 부분  ', { clientId: id, files: [81], questionTo: 7, source: 'private' }, api);
  assert.deepEqual(result, { messages: [{ id: 21 }] });
  assert.deepEqual(calls, [['POST', '/api/rooms/10/messages', { kind: 'chat', body: '팀에 전달할 부분', clientId: id }]]);
});

test('개인 답변을 고른 담당자에게 판정 없는 질문으로 한 번만 보낸다', async () => {
  const calls = [];
  const api = async (...args) => { calls.push(args); return { messages: [{ id: 22, kind: 'question', body: '검토해 주세요.', targetUserId: 7, meta: { needsDecision: false, decisionKind: 'tech' } }] }; };
  const result = await sendReviewedQuestion(10, '  검토해 주세요.  ', { clientId: 'question-client-22', questionTo: 7 }, api);
  assert.deepEqual(result.messages[0].id, 22);
  assert.deepEqual(calls, [
    ['POST', '/api/rooms/10/messages', { kind: 'question', body: '검토해 주세요.', clientId: 'question-client-22', targetUserId: 7, meta: { needsDecision: false } }],
  ]);
});

test('공유 목적지 구성원은 본인·비활성 계정을 빼고 최소 정보만 반환한다', async () => {
  const members = await loadShareMembers(10, 1, async (...args) => {
    assert.deepEqual(args, ['GET', '/api/rooms/10?limit=1']);
    return { members: [{ userId: 1, name: '나', email: 'secret@example.invalid' }, { userId: 7, name: '동료', role: '검토자', email: 'hidden@example.invalid' }, { userId: 8, name: '비활성', disabled: true }] };
  });
  assert.deepEqual(members, [{ userId: 7, name: '동료', role: '검토자' }]);
});

test('질문 대상과 본문이 없으면 전송하지 않는다', async () => {
  await assert.rejects(sendReviewedQuestion(10, '내용', { clientId: 'x' }, async () => { throw new Error('호출되면 안 됨'); }), /담당자/);
  await assert.rejects(sendReviewedQuestion(10, '   ', { clientId: 'x', questionTo: 7 }, async () => { throw new Error('호출되면 안 됨'); }), /내용/);
});

test('응답이 끊겨도 전송 영수증을 확인해 질문을 중복 게시하지 않는다', async () => {
  const calls = [];
  const api = async (...args) => {
    calls.push(args);
    if (args[0] === 'POST') throw Object.assign(new Error('연결이 끊겼어요.'), { code: 'offline' });
    return { messages: [{ id: 23, kind: 'question', body: '확인해 주세요.', targetUserId: 7, meta: { needsDecision: false, decisionKind: 'tech' } }] };
  };
  const attempt = shareAttempt(10, '', { api }, new Map());
  await assert.rejects(sendReviewedQuestion(10, '확인해 주세요.', { clientId: attempt.id, questionTo: 7 }, api), { code: 'offline' });
  assert.equal((await attempt.lookup()).id, 23);
  assert.deepEqual(calls.map(([method, path]) => [method, path]), [
    ['POST', '/api/rooms/10/messages'],
    ['GET', `/api/rooms/10/messages/sent/${attempt.id}`],
  ]);
});

test('응답을 잃은 개인 공유와 같은 전송 번호로 요청하면 실제 메시지를 확인할 수 있다', async () => {
  const existing = { repeated: true, messages: [{ id: 11, kind: 'chat', body: '기존 메시지' }] };
  const result = await sendReviewedQuestion(10, '판정해 주세요.', { clientId: 'previous', questionTo: 8, needsDecision: true }, async (_, __, body) => {
    assert.deepEqual(body.meta, { needsDecision: true });
    return existing;
  });
  assert.equal(result, existing);
});

test('여러 담당자에게 질문 하나를 보내고 중복·빈 목록·10명 초과는 보내기 전에 막는다', async () => {
  const calls = [];
  const api = async (...args) => { calls.push(args); return { messages: [] }; };
  const send = targetUserIds => sendReviewedQuestion(10, '검토 요청', { clientId: 'group', targetUserIds }, api);
  await send([7, 8]);
  for (const ids of [[], [7, 7], [7, 0], Array.from({ length: 11 }, (_, i) => i + 1)]) {
    await assert.rejects(send(ids), /담당자/);
  }
  assert.deepEqual(calls, [['POST', '/api/rooms/10/messages', {
    kind: 'question', body: '검토 요청', clientId: 'group', targetUserIds: [7, 8], meta: { needsDecision: false },
  }]]);
});

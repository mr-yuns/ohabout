// 어느 방에서든 내 AI·나를 부른 것이 보이게(묶음 3): 사이드바 표시 우선순위, 쓰던 글, 끝난 일, 홈 묶음, 답 알림
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aiDoneText, aiDoneToast, aiRoomStates, draftRooms, isChatReply, mentionCount, roomMarks } from '../src/lib/aiRooms.js';
import { shouldNotifyAiDone } from '../electron/notifyRules.mjs';

test('방마다 내 AI 상태: 승인 > 답 확인 > 제안·결과 > 일하는 중', () => {
  const st = aiRoomStates({
    activity: { 1: { label: '내 요청을 처리하고 있어요' }, 2: { label: 'x' }, 3: null, 4: { label: 'y' } },
    approvals: [{ id: 9, roomId: 2 }, { id: 10, roomId: 5, choice: true }],
    reviews: { 4: 1, 6: 0 },
    flowChecks: { 7: { plans: 1, results: 0 }, 8: { plans: 0, results: 0, assigned: 2 } },
  });
  assert.deepEqual(st[1], { state: 'busy' });
  assert.deepEqual(st[2], { state: 'wait', why: 'approval' });
  assert.equal(st[3], undefined);
  assert.deepEqual(st[4], { state: 'wait', why: 'review' }); // 일하는 중이어도 확인 대기가 먼저
  assert.deepEqual(st[5], { state: 'wait', why: 'choice' });
  assert.equal(st[6], undefined);
  assert.deepEqual(st[7], { state: 'wait', why: 'flow' });
  assert.equal(st[8], undefined); // 분담 요청 같은 것은 내 AI 확인 대기가 아님
});

test('방 줄 표시: 확인 대기 > 나를 부름 > AI 작업 중 > 쓰던 글, 둘까지만', () => {
  const kinds = (p) => roomMarks(p).map((m) => m.kind);
  assert.deepEqual(kinds({ ai: { state: 'wait', why: 'approval' }, mentions: 2, draft: true }), ['wait', 'mention']);
  assert.deepEqual(kinds({ ai: { state: 'busy' }, mentions: 1, draft: true }), ['mention', 'busy']);
  assert.deepEqual(kinds({ ai: { state: 'busy' }, draft: true }), ['busy', 'draft']);
  assert.deepEqual(kinds({ draft: true }), ['draft']);
  assert.deepEqual(kinds({ draft: true, active: true }), []); // 보고 있는 방은 쓰던 글 표시를 빼요
  assert.deepEqual(kinds({}), []);
  // 툴팁은 한 문장
  const [w] = roomMarks({ ai: { state: 'wait', why: 'review' } });
  // 말씨 기준(docs/glossary.md): 글을 짓는 '쓰다' → '작성'
  assert.equal(w.title, '에이전트가 작성한 답을 확인해 주세요.');
  const [m] = roomMarks({ mentions: 3 });
  assert.equal(m.n, 3);
  assert.equal(m.title, '나를 멘션한 메시지가 3개 있어요.');
});

test('쓰다 만 글이 있는 방: 방·스레드·별도 창 초안은 세고, 내 AI 입력칸·빈 글·다른 계정은 빼요', () => {
  const store = {
    'draft:http://s:1:10': '쓰던 글',
    'draft:http://s:1:11:t300': '스레드 댓글',
    'draft:http://s:1:12:popout': '별도 창',
    'draft:http://s:1:13:ai': '내 AI 에게',
    'draft:http://s:1:14': '   ',
    'draft:http://s:2:15': '다른 계정',
    'draft:guide:16': '지침',
    'draft:http://s:1:17:unsent': '[]',
    aiOpen: '1',
  };
  const got = draftRooms(Object.keys(store), 'http://s', 1, (k) => store[k]);
  assert.deepEqual([...got].sort(), [10, 11, 12]);
});

test('나를 부른 글 수: 참여 중인 방만, 예전 서버(값 없음)는 0', () => {
  assert.equal(mentionCount({ joined: true, mentions: 2 }), 2);
  assert.equal(mentionCount({ joined: false, mentions: 2 }), 0);
  assert.equal(mentionCount({ joined: true }), 0);
});

test('내 비공개 대화의 답만 "내 AI가 답했어요" 알림 대상', () => {
  assert.equal(isChatReply({ type: 'ai' }), true);
  assert.equal(isChatReply({ type: 'ai', flowWork: true }), false);
  assert.equal(isChatReply({ type: 'ai', summary: true }), false);
  assert.equal(isChatReply({ type: 'answer', status: 'shared' }), false);
  assert.equal(isChatReply(null), false);
});

test('내 AI 답 알림 줄: 그 방의 내 AI 창을 보고 있거나 알림을 껐으면 띄우지 않음', () => {
  const entry = { id: 1, type: 'ai' };
  assert.equal(aiDoneToast({ entry, roomId: 2, currentId: 1, aiShown: true }), true); // 다른 방
  assert.equal(aiDoneToast({ entry, roomId: 1, currentId: 1, aiShown: false }), true); // 같은 방, 창이 닫힘
  assert.equal(aiDoneToast({ entry, roomId: 1, currentId: 1, aiShown: true }), false);
  assert.equal(aiDoneToast({ entry, roomId: 2, currentId: 1, prefs: { dnd: true } }), false);
  assert.equal(aiDoneToast({ entry, roomId: 2, currentId: 1, prefs: { notifications: false } }), false);
  assert.equal(aiDoneToast({ entry: { type: 'answer', status: 'shared' }, roomId: 2, currentId: 1 }), false); // 질문 답은 방에 올라가 따로 알림
  assert.equal(aiDoneText('결제 오류', { kind: 'feature' }), '‘결제 오류’ 채널의 작업 공간에서 답했어요.');
  assert.equal(aiDoneText('이동료', { kind: 'dm', dm: { id: 2 } }), '이동료 님과의 다이렉트 메시지의 작업 공간에서 답했어요.');
  assert.equal(aiDoneText('결제 오류'), '‘결제 오류’의 작업 공간에서 답했어요.', '방 종류를 모르면 이름만');
  assert.equal(aiDoneText(''), '작업 공간에서 답했어요.');
});

test('내 AI 답 macOS 알림: 앱이 뒤에 있을 때만, 알림 끔·방해 금지면 띄우지 않음', () => {
  assert.equal(shouldNotifyAiDone({}, { appFocused: false }), true);
  assert.equal(shouldNotifyAiDone({}, { appFocused: true }), false);
  assert.equal(shouldNotifyAiDone({ dnd: true }, { appFocused: false }), false);
  assert.equal(shouldNotifyAiDone({ notifications: false }, { appFocused: false }), false);
});

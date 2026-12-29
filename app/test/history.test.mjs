// 이전 대화 보이기·지난 대화 받기의 화면 글(src/lib/historyText.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inviteHistoryNote, leaveRoomAsk } from '../src/lib/historyText.js';
import { splitConfirmTitle } from '../src/lib/confirmText.js';
import { viewAskText } from '../electron/dialogText.mjs';

test('초대 창의 한 줄 안내: 켜진 방은 이전 메시지도, 꺼진 방은 들어온 뒤부터, 예전 서버·1:1 대화에는 없음', () => {
  assert.equal(inviteHistoryNote({ historyVisible: true }), '초대한 사람도 이전 메시지를 볼 수 있어요.');
  assert.equal(inviteHistoryNote({ historyVisible: false }), '초대한 사람은 들어온 뒤의 메시지만 볼 수 있어요.');
  assert.equal(inviteHistoryNote({}), '');
  assert.equal(inviteHistoryNote({ historyVisible: false, dm: { name: '나래' } }), '');
  assert.equal(inviteHistoryNote(null), '');
});

test('화면 글 규칙: 완결 문장은 부호로 끝나고, 줄임표와 "열쇠"라는 낱말을 쓰지 않음', () => {
  for (const text of [inviteHistoryNote({ historyVisible: true }), inviteHistoryNote({ historyVisible: false }), leaveRoomAsk('방'), leaveRoomAsk('방', true), viewAskText({ name: '다솜', places: [{ id: '1', target: '배포', kind: 'room' }] })]) {
    assert.match(text.trim(), /[.?!]$/, text);
    assert.ok(!/…|\.\.\.|열쇠|지문/.test(text), text);
  }
});

test('방 나가기 확인 창: 질문 한 줄 + 보조 한 줄', () => {
  assert.deepEqual(splitConfirmTitle(leaveRoomAsk('주문 취소')), { q: '‘주문 취소’에서 나갈까요?', sub: '다시 초대받아야 들어올 수 있어요.' });
  assert.ok(leaveRoomAsk('방', true).endsWith('내 판정을 기다리는 요청은 닫혀요.'));
});


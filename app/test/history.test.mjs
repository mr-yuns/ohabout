// 이전 대화 보이기·지난 대화 받기의 화면 글(src/lib/historyText.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { historyFilling, inviteHistoryNote, leaveRoomAsk } from '../src/lib/historyText.js';
import { splitConfirmTitle } from '../src/lib/confirmText.js';
import { keyAskDetail } from '../electron/dialogText.mjs';

test('초대 창의 한 줄 안내: 켜진 방은 "이전 대화도 보여요", 꺼진 방은 "초대 뒤 대화부터 보여요", 예전 서버·1:1 대화에는 없음', () => {
  assert.equal(inviteHistoryNote({ historyVisible: true }), '이전 메시지도 보여요.');
  assert.equal(inviteHistoryNote({ historyVisible: false }), '초대 뒤 메시지부터 보여요.');
  assert.equal(inviteHistoryNote({}), '');
  assert.equal(inviteHistoryNote({ historyVisible: false, dm: { name: '나래' } }), '');
  assert.equal(inviteHistoryNote(null), '');
});

test('화면 글 규칙: 완결 문장은 부호로 끝나고, 줄임표와 "열쇠"라는 낱말을 쓰지 않음', () => {
  for (const text of [historyFilling(), inviteHistoryNote({ historyVisible: true }), inviteHistoryNote({ historyVisible: false }), leaveRoomAsk('방'), leaveRoomAsk('방', true), keyAskDetail({ email: 'a@example.com', fingerprint: '12345 67890' })]) {
    assert.match(text.trim(), /[.?!]$/, text);
    assert.ok(!/…|\.\.\.|열쇠|지문/.test(text), text);
  }
});

test('방 나가기 확인 창: 질문 한 줄 + 보조 한 줄', () => {
  assert.deepEqual(splitConfirmTitle(leaveRoomAsk('주문 취소')), { q: '‘주문 취소’에서 나갈까요?', sub: '다시 초대받아야 들어올 수 있어요.' });
  assert.ok(leaveRoomAsk('방', true).endsWith('내 판정을 기다리는 요청은 닫혀요.'));
});

test('확인 요청 목록은 안내용 메일만 보여 주고 키 지문은 노출하지 않는다', () => {
  assert.equal(keyAskDetail({ email: 'dasom@example.com', fingerprint: '64719 05750 57148 69338 74263 44249' }), 'dasom@example.com.');
  assert.equal(keyAskDetail({ email: '', fingerprint: '64719 05750 57148 69338 74263 44249' }), '');
  assert.equal(keyAskDetail({ email: 'a@example.com', fingerprint: '<b>x</b>' }), 'a@example.com.');
  assert.ok(!keyAskDetail({ email: 'a\u202e@example.com', fingerprint: '' }).includes('\u202e'));
});

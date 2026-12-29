import test from 'node:test';
import assert from 'node:assert/strict';
import { dmShown, withShownDms, leaveDmAsk, roomDraftKeys } from '../src/lib/dmList.js';
import { splitConfirmTitle } from '../src/lib/confirmText.js';

test('1:1 대화 목록: 보이는 글이 있을 때만, 지금 열어 둔 대화는 글이 없어도 보임', () => {
  const group = { id: 1, last: null };
  const empty = { id: 2, dm: { userId: 9, name: '나래' }, last: null, unread: 0 };
  const talked = { id: 3, dm: { userId: 8, name: '다솜' }, last: { body: '안녕' } };
  assert.equal(dmShown(group), true); // 1:1 대화가 아니면 그대로
  assert.equal(dmShown(empty), false);
  assert.equal(dmShown(empty, 2), true); // 막 연 대화
  assert.equal(dmShown(talked), true);
  assert.equal(dmShown({ ...empty, unread: 1 }), true); // 새 글이 와서 안 읽음이 생김(마지막 글 줄을 아직 못 받았을 때)
  assert.deepEqual(withShownDms([group, empty, talked], null).map((r) => r.id), [1, 3]);
  assert.deepEqual(withShownDms([group, empty, talked], 2).map((r) => r.id), [1, 2, 3]);
});

test('1:1 대화 나가기 확인 창: 질문 한 줄 + 설명 한 줄', () => {
  const { q, sub } = splitConfirmTitle(leaveDmAsk('나래'));
  assert.equal(q, '‘나래’ 님과의 다이렉트 메시지에서 나갈까요?');
  assert.equal(sub, '내 화면의 메시지가 모두 삭제돼요.');
});

test('나가기는 그 방의 초안만 지움(방·스레드·별도 창), 번호가 앞이 같은 다른 방은 그대로', () => {
  const s = 'https://rooms.example';
  const keys = [`draft:${s}:1:2`, `draft:${s}:1:2:t7`, `draft:${s}:1:2:popout`, `draft:${s}:1:23`, `draft:${s}:4:2`, `draft:${s}:1:guide:2`];
  assert.deepEqual(roomDraftKeys(keys, s, 1, 2), [`draft:${s}:1:2`, `draft:${s}:1:2:t7`, `draft:${s}:1:2:popout`]);
});

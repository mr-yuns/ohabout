// 큰 방에서 보내기를 누른 뒤 멘션 명단을 기다리는 동안(설계 H5·P7): 앞서 보낸 글의 outbox·보냄 표시가 바뀌어도 이 글은 그대로 보내요.
// 이 글의 값(글·파일·답장·질문 대상·고른 봇·매크로)이 바뀌었을 때만 보내지 않아요(RoomScreen post 의 sameDraft).
import test from 'node:test';
import assert from 'node:assert/strict';
import { roomDraft, sameDraft } from '../src/ui/roomDraft.js';

test('앞서 보낸 글의 outbox 가 바뀌어도 이 글은 같은 글, 글을 고치면 다른 글', async () => {
  const draft = roomDraft({ epoch: 1 }, 1, 9001);
  draft.edit({ text: '첫 글' });
  let finish;
  const first = draft.post((fields, cid) => ({ cid, text: fields.text, body: { body: fields.text } }), () => new Promise((resolve) => { finish = resolve; }));
  draft.edit({ text: '@김 둘째 글' });
  const before = draft.snapshot();
  assert.equal(before.outbox.length, 1);
  draft.markSent(before.outbox[0].cid, 77); // 실시간 이벤트로 첫 글이 먼저 옴
  finish();
  await first; // 첫 글 보내기 응답 → outbox 에서 빠짐
  const after = draft.snapshot();
  assert.notEqual(after, before, 'snapshot 객체는 바뀜');
  assert.equal(after.outbox.length, 0);
  assert.equal(sameDraft(before, after), true, '이 글은 그대로라 보내요');
  draft.edit({ text: '@김 둘째 글 고침' });
  assert.equal(sameDraft(before, draft.snapshot()), false, '글을 고쳤으면 보내지 않아요');
});

test('답장 대상은 보낼 때 쓰는 id 로 견줌: 같은 글의 새 객체면 그대로, 다른 글이나 답장 취소면 다른 글', () => {
  const draft = roomDraft({ epoch: 2 }, 1, 9002);
  draft.edit({ text: '@김 답장', replyTo: { id: 5, body: '원래 글' } });
  const before = draft.snapshot();
  draft.edit({ replyTo: { id: 5, body: '원래 글' } }); // 다른 창·저장 사건으로 같은 글의 새 객체
  assert.equal(sameDraft(before, draft.snapshot()), true);
  draft.edit({ replyTo: { id: 6, body: '다른 글' } });
  assert.equal(sameDraft(before, draft.snapshot()), false);
  draft.edit({ replyTo: null });
  assert.equal(sameDraft(before, draft.snapshot()), false);
});

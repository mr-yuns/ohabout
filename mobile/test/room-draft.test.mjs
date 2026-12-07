import test from 'node:test';
import assert from 'node:assert/strict';
import { roomDraft, forgetRoomDrafts } from '../src/ui/roomDraft.js';

test('방과 스레드, 로그인 세션은 각각 자기 초안과 읽던 위치를 갖습니다', () => {
  const room = { epoch: 1 };
  const draft = roomDraft(room, 1, 2);
  draft.edit({ text: '제안한 내용', replyTo: { id: 4 } });
  draft.position = { id: 3, offset: -8, top: 360 };
  assert.equal(roomDraft(room, 1, 2), draft);
  assert.equal(roomDraft(room, 1, 2, 4).snapshot().text, '');
  room.epoch++;
  assert.notEqual(roomDraft(room, 1, 2), draft);
  const next = roomDraft(room, 3, 2);
  assert.equal(next.position, null);
  forgetRoomDrafts(room);
  assert.notEqual(roomDraft(room, 3, 2), next);
});

test('실패 후 같은 글의 재시도는 전송 번호를 재사용하고 수정한 글에는 새 번호를 붙입니다', async () => {
  const room = { epoch: 1 };
  const draft = roomDraft(room, 1, 2);
  const ids = [];
  const fail = async ({ clientId }) => { ids.push(clientId); throw new Error('연결 끊김'); };
  draft.edit({ text: '확인할 내용' });
  await draft.send(fail);
  const reopened = roomDraft(room, 1, 2);
  assert.equal(reopened.snapshot().error, '연결 끊김');
  await reopened.send(fail);
  assert.equal(ids[0], ids[1]);
  reopened.edit({ text: '수정한 내용' });
  await reopened.send(async ({ clientId }) => ids.push(clientId));
  assert.notEqual(ids[1], ids[2]);
  assert.equal(reopened.snapshot().text, '');
});

test('전송 중 재진입해도 중복 요청하지 않고 이어서 작성한 초안을 지키며 보낸 첨부만 비웁니다', async () => {
  const room = { epoch: 1 };
  const draft = roomDraft(room, 1, 2);
  draft.edit({ text: '첫 글', files: [{ id: 4 }], replyTo: { id: 7 } });
  let finish;
  const sent = draft.send(() => new Promise((resolve) => { finish = resolve; }));
  const reopened = roomDraft(room, 1, 2);
  await reopened.send(() => assert.fail('중복 전송'));
  reopened.edit({ text: '다음 글', replyTo: { id: 8 } });
  finish();
  await sent;
  assert.equal(reopened.snapshot().text, '다음 글');
  assert.deepEqual(reopened.snapshot().replyTo, { id: 8 });
  assert.deepEqual(reopened.snapshot().files, []);
});

// 2026-11 낙관적 보내기(Mac 의 @app/lib/outbox.js 와 같은 줄 모양): 보내기를 누르면 입력칸이 바로 비고 글은 보낼 줄(outbox)에 '보내는 중'으로 들어가요.
const item = (fields, cid) => ({ cid, roomId: 2, threadId: null, state: 'sending', text: fields.text, body: { kind: 'chat', body: fields.text, clientId: cid }, files: [], tries: 0 });

test('낙관적 보내기: 입력칸을 바로 비우고 보내는 중 줄을 두었다가, 성공하면 줄을 뺍니다', async () => {
  const draft = roomDraft({ epoch: 1 }, 1, 2);
  draft.edit({ text: '• 첫 항목', replyTo: { id: 4 } });
  let finish;
  const seen = [];
  const done = draft.post(item, (x) => { seen.push(x); return new Promise((resolve) => { finish = resolve; }); });
  const { text, replyTo, outbox } = draft.snapshot();
  assert.equal(text, '');
  assert.equal(replyTo, null);
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].state, 'sending');
  assert.equal(outbox[0].text, '- 첫 항목', '글머리표는 마크다운으로');
  assert.equal(seen[0].body.clientId, outbox[0].cid, 'cid 가 서버 clientId(다시 보내도 한 번만 만듦)');
  finish();
  await done;
  assert.equal(draft.snapshot().outbox.length, 0);
});

test('낙관적 보내기: 실패하면 그 줄이 실패로 남고, 다시 보내기는 같은 cid, 삭제하면 사라짐', async () => {
  const draft = roomDraft({ epoch: 1 }, 1, 3);
  draft.edit({ text: '확인할 내용' });
  const ids = [];
  await draft.post(item, async (x) => { ids.push(x.cid); throw Object.assign(new Error('서버에 연결할 수 없어요.'), { code: 'offline' }); });
  let [row] = draft.snapshot().outbox;
  assert.equal(row.state, 'failed');
  assert.equal(row.error, '서버에 연결할 수 없어요.');
  assert.equal(draft.snapshot().error, '', '입력칸 위 오류 줄이 아니라 글 아래에 실패를 둠');
  // 보내는 중에 다시 눌러도 한 번만
  let finish;
  const retry = draft.retry(row.cid, (x) => { ids.push(x.cid); return new Promise((resolve, reject) => { finish = reject; }); });
  await draft.retry(row.cid, () => assert.fail('중복 다시 보내기'));
  assert.equal(draft.snapshot().outbox[0].state, 'sending');
  finish(new Error('또 실패'));
  await retry;
  assert.equal(ids[0], ids[1]);
  [row] = draft.snapshot().outbox;
  assert.equal(row.error, '또 실패');
  draft.discard(row.cid);
  assert.equal(draft.snapshot().outbox.length, 0);
});

test('낙관적 보내기: 실시간 이벤트로 진짜 글이 먼저 오면 줄을 숨기고, 그 뒤 요청이 실패로 끝나도 실패를 보이지 않음', async () => {
  const draft = roomDraft({ epoch: 1 }, 1, 4);
  draft.edit({ text: '먼저 온 글' });
  let fail;
  const done = draft.post(item, () => new Promise((resolve, reject) => { fail = reject; }));
  const { cid } = draft.snapshot().outbox[0];
  draft.markSent(cid, 99);
  assert.equal(draft.snapshot().outbox[0].state, 'sent');
  fail(Object.assign(new Error('서버가 바빠요'), { code: 'server_busy' }));
  await done;
  assert.equal(draft.snapshot().outbox.length, 0);
});

test('낙관적 보내기: 첨부를 올리는 중이거나 보낼 것이 없으면 보내지 않고, 이어 쓴 다음 글은 따로 보냄', async () => {
  const draft = roomDraft({ epoch: 1 }, 1, 5);
  draft.edit({ text: '사진', files: [{ key: 'a', pending: true }] });
  assert.equal(draft.post(item, () => assert.fail('올리는 중')), null);
  draft.edit({ text: '  ', files: [] });
  assert.equal(draft.post(item, () => assert.fail('빈 글')), null);
  draft.edit({ text: '하나' });
  const a = draft.post(item, () => new Promise(() => {}));
  draft.edit({ text: '둘' });
  draft.post(item, () => new Promise(() => {}));
  assert.deepEqual(draft.snapshot().outbox.map((x) => x.text), ['하나', '둘']);
  assert.notEqual(draft.snapshot().outbox[0].cid, draft.snapshot().outbox[1].cid);
  void a;
});

test('봇 1단계: @ 목록에서 고른 봇 자리(aiPicks)는 글을 고치면 옮겨지고, 겹쳐 고치면 버리며, 보내면 비웁니다', async () => {
  const room = { epoch: 1 };
  const draft = roomDraft(room, 1, 77);
  draft.edit({ text: '@도우미 정리해 줘', addAiPicks: [{ userId: 4, name: '도우미', start: 0, end: 4 }] });
  assert.deepEqual(draft.snapshot().aiPicks, [{ userId: 4, name: '도우미', start: 0, end: 4 }]);
  draft.edit({ text: '먼저 @도우미 정리해 줘' }); // 앞에 글을 더하면 자리가 옮겨짐
  assert.deepEqual(draft.snapshot().aiPicks, [{ userId: 4, name: '도우미', start: 3, end: 7 }]);
  draft.edit({ text: '먼저 @도움 정리해 줘' }); // 표기를 고치면 고른 것을 버림(같은 이름을 다시 쳐도 예전 선택을 가져오지 않음)
  assert.deepEqual(draft.snapshot().aiPicks, []);
  draft.edit({ text: '@도우미 요약', addAiPicks: [{ userId: 4, name: '도우미', start: 0, end: 4 }] });
  let sent = null;
  await draft.send(async (fields) => { sent = fields; });
  assert.deepEqual(sent.aiPicks, [{ userId: 4, name: '도우미', start: 0, end: 4 }]);
  assert.equal(sent.rawText, '@도우미 요약');
  assert.deepEqual(draft.snapshot().aiPicks, []);
});

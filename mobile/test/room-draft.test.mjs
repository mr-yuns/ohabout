import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FILE_MAX } from '@core/content.mjs';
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

test('낙관적 보내기: 서버가 거절하면 그 줄이 실패로 남고, 다시 보내기는 같은 cid, 삭제하면 사라짐. 닿지 못했으면 기다림', async () => {
  const draft = roomDraft({ epoch: 1 }, 1, 3);
  draft.edit({ text: '확인할 내용' });
  const ids = [];
  await draft.post(item, async (x) => { ids.push(x.cid); throw Object.assign(new Error('보관된 채널이에요.'), { code: 'archived' }); });
  let [row] = draft.snapshot().outbox;
  assert.equal(row.state, 'failed');
  assert.equal(row.error, '보관된 채널이에요.');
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
  draft.edit({ text: '끊긴 글' });
  await draft.post(item, async () => { throw Object.assign(new Error('서버에 연결할 수 없어요.'), { code: 'offline' }); });
  [row] = draft.snapshot().outbox;
  assert.deepEqual([row.state, row.error, row.tries], ['queued', '', 1], '까닭을 적지 않고 줄에서 기다림');
  draft.discard(row.cid);
});

test('낙관적 보내기: 실시간 이벤트로 진짜 글이 먼저 오면 줄을 숨기고, 그 뒤 요청이 실패로 끝나도 번호로 확인해 실패를 보이지 않음', async () => {
  const asked = [];
  const draft = roomDraft({ epoch: 1, connected: true, api: async (m, p) => { asked.push(`${m} ${p}`); return { messages: [{ id: 99 }] }; } }, 1, 4);
  draft.edit({ text: '먼저 온 글' });
  let fail;
  const done = draft.post(item, () => new Promise((resolve, reject) => { fail = reject; }));
  const { cid } = draft.snapshot().outbox[0];
  draft.markSent(cid, 99);
  assert.equal(draft.snapshot().outbox[0].state, 'sent');
  fail(Object.assign(new Error('서버가 바빠요'), { code: 'server_busy' }));
  await done;
  assert.notEqual(draft.snapshot().outbox[0]?.state, 'failed');
  await new Promise((r) => { setTimeout(r, 5); });
  assert.deepEqual([draft.snapshot().outbox.length, asked], [0, [`GET /api/rooms/4/messages/sent/${cid}`]]);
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

test('올리는 중에 보내기를 누르고 다른 대화로 옮겨도 다 오르면 한 번 가고, 돌아오면 그 입력칸이 이어받습니다', async () => {
  const room = { epoch: 1 };
  const up = { key: 'k1', name: '사진.jpg', pending: true };
  const done = { key: 'k1', id: 9, name: '사진.jpg' };
  const start = (id) => { const d = roomDraft(room, 1, id, null); d.edit({ text: '사진이에요', files: [up] }); const sent = []; return { d, sent, run: (ok) => () => { sent.push(d.snapshot().files.map((f) => f.id)); return ok; } }; };
  const a = start(501); a.d.carry(a.run());
  assert.equal(a.sent.length, 0);
  a.d.edit({ files: [done] }); a.d.edit({ files: [done, done] });
  assert.deepEqual(a.sent, [[9]], '한 번만');
  const b = start(502); b.d.carry(b.run()); b.d.edit({ files: [] });
  assert.deepEqual([b.sent.length, b.d.snapshot().text], [0, '사진이에요'], '올리지 못했으면 가지 않고 글이 남음');
  const c = start(503); c.d.carry(c.run());
  assert.ok(c.d.takeCarry()); assert.equal(c.d.takeCarry(), null);
  c.d.edit({ files: [done] }); assert.equal(c.sent.length, 0, '이어받은 뒤에는 입력칸이 보냄');
  const e = start(504); e.d.carry(e.run(false)); e.d.edit({ files: [done] }); await new Promise((r) => setImmediate(r));
  assert.ok(e.d.takeCarry(), '처음 부르는 봇: 돌아오면 그 자리에서 물어봄');
  // 큰 동영상: 채널 글은 보낼 줄이 이어서 줄이니 바로 가고, 질문(whole)은 다 줄인 뒤에
  const film = { key: 'v1', name: 'a.mov', blob: { size: FILE_MAX + 1 } };
  for (const [whole, now] of [[false, 1], [true, 0]]) {
    const f = start(505 + now); f.d.edit({ files: [film] }); f.d.carry(f.run(), { whole });
    assert.equal(f.sent.length, now, `whole ${whole}`);
    f.d.edit({ files: [done] }); assert.equal(f.sent.length, 1);
  }
  // 워크스페이스에서 빠지면 그만두고 글은 남김
  const g = start(507); g.d.carry(g.run()); g.d.pause(); g.d.edit({ files: [done] });
  assert.deepEqual([g.sent.length, g.d.snapshot().text, g.d.takeCarry()], [0, '사진이에요', null]);
  // 그 채널을 보고 있었으면 멈춘 바로 뒤에 입력칸이 내려가며 맡겨요(MobileApp.jsx pauseRooms → setStack): 받지 않음. 다시 열면 전처럼
  const i = start(508); i.d.pause(); i.d.carry(i.run()); i.d.edit({ files: [done] });
  assert.deepEqual([i.sent.length, i.d.takeCarry()], [0, null]);
  i.d.edit({ files: [up] }); i.d.carry(i.run()); i.d.edit({ files: [done] }); assert.equal(i.sent.length, 1);
});

test('봇을 부른 글은 떠난 뒤에도 누른 때부터 30분까지만 이어 보내고, 일반 글은 그대로 갑니다', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  for (const [bot, n] of [[true, 0], [false, 1]]) {
    const d = roomDraft({ epoch: 1 }, 1, 510 + n, null); const sent = [];
    d.edit({ text: '@하늘봇 봐 줘', files: [{ key: 'k', name: 'a.jpg', pending: true }] });
    d.carry(() => { sent.push(1); }, { bot, at: Date.now() });
    t.mock.timers.setTime(Date.now() + 30 * 60e3);
    d.edit({ files: [{ key: 'k', id: 9, name: 'a.jpg' }] }); await new Promise((r) => setImmediate(r));
    assert.deepEqual([sent.length, d.snapshot().text, d.takeCarry()], [n, '@하늘봇 봐 줘', null]);
  }
  const d = roomDraft({ epoch: 1 }, 1, 515, null);
  d.edit({ text: '글', files: [{ key: 'k', name: 'a.jpg', pending: true }] }); d.carry(() => {}, { bot: true, at: 77 });
  assert.deepEqual(d.takeCarry(), { at: 77 }, '돌아온 입력칸도 처음 누른 때부터 셈');
});

test('끊긴 채 떠난 화면의 봇을 부른 글은 이어지면 가고, 끊긴 지 5분이 지났으면 가지 않습니다. 일반 글은 기다리지 않음(2026-12-27)', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  const beat = () => new Promise((r) => setImmediate(r));
  for (const [i, [bot, minutes, before, after]] of [[true, 4, 0, 1], [true, 5, 0, 0], [false, 9, 1, 1]].entries()) {
    const room = { epoch: 1, connected: false }, sent = [];
    const d = roomDraft(room, 1, 520 + i, null);
    d.edit({ text: '@하늘봇 봐 줘' });
    d.carry(async () => { sent.push(1); }, { bot, at: Date.now() }); await beat();
    assert.equal(sent.length, before, '끊긴 동안');
    t.mock.timers.setTime(Date.now() + minutes * 60e3);
    room.connected = true; d.flush(); await beat();
    d.flush(); await beat();
    assert.deepEqual([sent.length, d.snapshot().text], [after, '@하늘봇 봐 줘'], `${bot} ${minutes}분`);
  }
  const d = roomDraft({ epoch: 1, connected: false }, 1, 530, null), at = Date.now();
  d.edit({ text: '@하늘봇 봐 줘' }); d.carry(() => {}, { bot: true, at: at - 7 });
  t.mock.timers.setTime(at + 60e3);
  assert.deepEqual(d.takeCarry(), { at: at - 7, since: at }, '돌아온 입력칸도 끊긴 것을 안 때부터 셈');
});

test('떠난 뒤 이어 보낼 때 처음 부르는 봇이면 묻는 창을 띄우지 않고, 5분이 지나면 이어받지 않습니다', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  const d = roomDraft({ epoch: 1 }, 1, 505, null);
  d.edit({ text: '@하늘봇 봐 줘' }); d.carry(async () => false); await new Promise((r) => setImmediate(r));
  t.mock.timers.setTime(Date.now() + 5 * 60e3);
  assert.equal(d.takeCarry(), null);
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  assert.match(read('../src/ui/aiConsent.js'), /if \(quiet\) return requireGrants\(api, grants, null, current\)/);
  assert.match(read('../src/ui/RoomScreen.jsx'), /await authorize\(requestBody\(before\)\.meta, away\);/);
  assert.match(read('../src/ui/Composer.jsx'), /const back = draft\.takeCarry\(\);\n\s+if \(back\) holdSend\(false, back\.since, back\.at\);\n\s+return \(\) => leaving\.current\?\.\(\);/);
});

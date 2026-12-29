// 스레드 답글을 채널에도 올린 사본의 사진·파일(lib/threadFiles.js): 답글이 지워지면 사본에서도 사라져요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { emptied, onlyFiles, threadFileBook, useThreadFiles } from '../src/lib/threadFiles.js';

const files = [{ id: 'f1', name: 'a.jpg', image: true }];
const copy = (id = 10, extra = {}) => ({ id, roomId: 7, authorId: 1, createdAt: 100 + id, kind: 'chat', body: '파일 1개', l10n: { key: 'notes.files.count' }, meta: { fromThread: 3, threadFiles: { reply: 9, files } }, ...extra });
const reply = (extra = {}) => ({ id: 9, roomId: 7, authorId: 1, threadId: 3, meta: { files }, ...extra });
/** 방 서버 연결. say: 실시간 소식 */
function wire(answer) {
  const asked = []; let hear;
  return { asked, say: (e) => hear(e), room: { api: async (_m, path) => { asked.push(path); return { message: await answer() }; }, onEvent: (fn) => { hear = fn; } } };
}
const tick = () => new Promise((r) => setImmediate(r));
const shown = (room, m) => { let out; const Row = () => { out = useThreadFiles(room, m); return null; }; renderToStaticMarkup(React.createElement(Row)); return out; };

test('사본은 처음부터 답글의 파일을 보이고, 답글은 한 번만 읽어 봄', async () => {
  const w = wire(() => reply());
  const book = threadFileBook(w.room);
  assert.deepEqual(shown(w.room, copy()), { files, owner: 9, gone: false });
  book.ask(copy()); book.ask(copy());
  await tick();
  assert.deepEqual(w.asked, ['/api/rooms/7/messages/9']);
  assert.equal(shown(w.room, copy()).gone, false);
  const plain = { id: 5, roomId: 7, meta: { files } };
  assert.deepEqual(shown(undefined, plain), { files, owner: 5, gone: false }, '보통 글은 제 파일을 그대로');
});

test('답글이 지워지면(지금 들은 소식 · 다시 켠 뒤 읽어 본 것) 사본의 파일도 사라지고, 파일뿐이던 사본은 지운 글로 보임', async () => {
  const w = wire(() => reply());
  const book = threadFileBook(w.room);
  let told = 0; book.subscribe(() => { told += 1; });
  book.ask(copy()); await tick();
  w.say({ type: 'event', roomId: 7, event: 'message.updated', data: { id: 8, deleted: true } });
  w.say({ type: 'event', roomId: 7, event: 'message.updated', data: { id: 9, body: '고침' } });
  assert.equal(told, 0);
  w.say({ type: 'event', roomId: 7, event: 'message.updated', data: { id: 9, deleted: true } });
  assert.equal(told, 1);
  // 답글을 볼 수 없어 사본만 보는 사람에게는 번호만 옴(thread.reply_deleted)
  const late = wire(() => { throw Object.assign(new Error(), { code: 'thread_only' }); });
  const m = copy(10, { meta: { ...copy().meta, fromThreadReply: 9 } });
  threadFileBook(late.room).ask(m); await tick();
  assert.equal(shown(late.room, m).gone, false);
  late.say({ type: 'event', roomId: 7, event: 'thread.reply_deleted', data: { id: 9 } });
  assert.equal(shown(late.room, m).gone, true);
  const now = shown(w.room, copy());
  assert.deepEqual([now.files, now.owner, now.gone, emptied(copy(), now)], [[], 10, true, true]);
  assert.equal(emptied(copy(10, { body: '확인해 주세요', l10n: undefined }), now), false, '글이 있으면 글은 남음');

  for (const answer of [() => reply({ deleted: true, meta: {} }), () => reply({ authorId: 2 }), () => reply({ threadId: 4 })]) {
    const again = wire(answer);
    threadFileBook(again.room).ask(copy()); await tick();
    assert.equal(shown(again.room, copy()).gone, true);
  }
});

test('원글보다 늦게 들어와 답글을 볼 수 없는 사람: 지운 글로 보이지 않고, 서버가 사본의 답글을 알면 파일도 그대로 보임', async () => {
  const no = (code) => () => { throw Object.assign(new Error(), { code }); };
  const known = copy(10, { meta: { ...copy().meta, fromThreadReply: 9 } });
  for (const [code, m, want] of [
    ['thread_only', known, { files, owner: 9, gone: false }],
    ['no_message', known, { files: [], owner: 10, gone: true }],
    ['no_message', copy(), { files: [], owner: 10, gone: false }], // 답글 번호를 모르는 옛 서버: 파일은 받을 수 없으니 "파일 1개"로만
  ]) {
    const w = wire(no(code));
    threadFileBook(w.room).ask(m); await tick();
    const now = shown(w.room, m);
    assert.deepEqual([now, emptied(m, now)], [want, want.gone], code);
  }
});

test('답글을 읽지 못했으면(끊김) 그대로 두고, 다시 연결되면 한 번 더 읽어 봄', async () => {
  let on = false;
  const w = wire(() => { if (!on) throw new Error('끊김'); return reply({ deleted: true }); });
  const book = threadFileBook(w.room);
  book.ask(copy()); await tick();
  assert.equal(shown(w.room, copy()).gone, false);
  on = true;
  const turn = book.turn;
  w.say({ type: 'hello' });
  assert.notEqual(book.turn, turn, '보이는 사본이 다시 물음');
  book.ask(copy()); await tick();
  assert.equal(shown(w.room, copy()).gone, true);
});

test('파일만 보낸 글: 본문이 파일 이름이거나 "파일 N개"', () => {
  assert.equal(onlyFiles({ body: 'a.jpg' }, files), true);
  assert.equal(onlyFiles({ body: '파일 2개' }, files), true);
  assert.equal(onlyFiles({ body: '2 files', l10n: { key: 'notes.files.count' } }, files), true);
  assert.equal(onlyFiles({ body: 'a.jpg' }, []), false);
  assert.equal(onlyFiles({ body: '봐 주세요' }, files), false);
});

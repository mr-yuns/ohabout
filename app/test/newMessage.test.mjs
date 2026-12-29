// 보고 있지 않은 방의 새 글 알림: 메인에 알릴지 정하는 규칙(src/lib/newMessage.js)과, 메인이 받는 값(ipcGuard 의 roomNo)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newMessageToast, shouldTellMain } from '../src/lib/newMessage.js';
import { shouldNotify, shouldBounce } from '../electron/notifyRules.mjs';

const me = { id: 1 };
const room = { id: 7, title: '배포 방', joined: true, muted: false };
const msg = (extra = {}) => ({ id: 10, roomId: 7, kind: 'chat', authorId: 2, authorName: '다라', body: '안녕하세요\n반가워요', meta: {}, ...extra });

test('일반 새 글은 메인에 알리고, 글은 한 줄로 줄임', () => {
  assert.deepEqual(shouldTellMain(msg(), room, me), { roomId: 7, from: '다라', roomTitle: '배포 방', body: '안녕하세요 반가워요', muted: false, mine: false });
  assert.equal(shouldTellMain(msg({ body: 'ㄱ'.repeat(300) }), room, me).body.length, 120);
  assert.equal(shouldTellMain(msg(), { ...room, muted: true }, me).muted, true); // 끈 방인지는 메인이 규칙대로 판단
});

test('아직 못 푼 글(locked)도 내용 없이 알림: 예전에는 통째로 빠졌음', () => {
  const tell = shouldTellMain(msg({ body: '', locked: 'waiting' }), room, me);
  assert.deepEqual([tell.from, tell.roomTitle, tell.body], ['다라', '배포 방', '']);
  assert.equal(shouldTellMain(msg({ body: '', locked: 'failed' }), room, me).body, '');
});

test('빈 값도 알림: 이름이 없는 글, 첨부만 있는 글, 제목이 없는 1:1 대화', () => {
  const tell = shouldTellMain(msg({ authorName: undefined, body: undefined }), { ...room, title: null, dm: { name: '다라' } }, me);
  assert.deepEqual([tell.from, tell.roomTitle, tell.body], ['', '', '']);
});

test('알리지 않는 글: 내 글, 참여하지 않은 방·모르는 방, 판정 결과·안내, 스레드 댓글', () => {
  assert.equal(shouldTellMain(msg({ authorId: 1 }), room, me), null);
  assert.equal(shouldTellMain(msg(), { ...room, joined: false }, me), null);
  assert.equal(shouldTellMain(msg(), undefined, me), null);
  assert.equal(shouldTellMain(msg({ kind: 'decision' }), room, me), null);
  assert.equal(shouldTellMain(msg({ kind: 'system' }), room, me), null);
  assert.equal(shouldTellMain(msg({ threadId: 3 }), room, me), null);
});

test('이중으로 알리지 않음: 이름으로 부른 글, 전체 언급 글, 나에게 온 질문은 서버 알림이 따로 옴', () => {
  assert.equal(shouldTellMain(msg({ meta: { mentions: [1] } }), room, me), null);
  assert.equal(shouldTellMain(msg({ meta: { mentionAll: true } }), room, me), null);
  assert.equal(shouldTellMain(msg({ kind: 'question', targetUserId: 1 }), room, me), null);
  // 다른 사람을 부른 글, 다른 사람에게 한 질문은 일반 새 글로 알림
  assert.notEqual(shouldTellMain(msg({ meta: { mentions: [3] } }), room, me), null);
  assert.notEqual(shouldTellMain(msg({ kind: 'question', targetUserId: 3 }), room, me), null);
});

test('시나리오: 방 X 를 보는 중에 방 Y 에 온 글은 알림과 Dock 규칙을 통과하고, X 에 온 글은 조용함', () => {
  const tell = shouldTellMain(msg({ roomId: 8 }), { ...room, id: 8, title: 'Y' }, me);
  assert.equal(shouldNotify({ kind: 'chat', ...tell }, {}, { focusedRoom: 7 }), true);
  assert.equal(shouldBounce({ kind: 'chat', ...tell }, {}, { focusedRoom: 7 }), true);
  const same = shouldTellMain(msg(), room, me);
  assert.equal(shouldNotify({ kind: 'chat', ...same }, {}, { focusedRoom: 7 }), false);
  assert.equal(shouldNotify({ kind: 'chat', ...same, muted: true }, {}, { focusedRoom: 9 }), false); // 끈 방
});

test('앱 안 알림 줄: 누가 어느 방에 썼는지, 이름이 없어도 문장이 됨', () => {
  assert.equal(newMessageToast({ from: '다라', roomTitle: '배포 방' }), '다라 님이 새 메시지를 보냈어요.\n배포 방');
  assert.equal(newMessageToast({ from: 'Dara', roomTitle: '' }), 'Dara 님이 새 메시지를 보냈어요.');
  assert.equal(newMessageToast({ from: '', roomTitle: '' }), '새 메시지가 왔어요.');
});

test('원글 작성자는 답장 전용 알림 한 번만 받고 다른 구성원은 채널 알림 설정을 따른다', () => {
  assert.equal(shouldTellMain(msg({ replyToMe: true, meta: {replyTo: 7} }), room, me), null);
  assert.ok(shouldTellMain(msg({ meta: {replyTo: 7} }), room, me));
  assert.equal(shouldNotify({kind:'reply',roomId:7,muted:true}, {}, {}), true);
  assert.equal(shouldNotify({kind:'reply',roomId:7,muted:true}, {dnd:true}, {}), false);
});

test('키워드 알림: 앱 안 알림 줄도 어느 키워드가 든 메시지인지 보임', () => {
  assert.equal(newMessageToast({ from: '다라', roomTitle: '운영', keyword: '배포' }), '다라님의 메시지에 ‘배포’ 키워드가 있어요.\n운영');
  assert.equal(newMessageToast({ from: '', keyword: '배포' }), '새 메시지에 ‘배포’ 키워드가 있어요.');
});

test('키워드 알림: 화면 경로도 메인 경로와 같은 함수에 설정의 키워드 목록을 넘김', async () => {
  const { readFileSync } = await import('node:fs');
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /const tellNewMessage = \(roomId, data, row\) => \{\n\s+const tell = shouldTellMain\(data, row, user, prefsRef\.current\.notifyKeywords\);/);
  assert.match(app, /const known = roomsRef\.current\.find\(\(x\) => x\.id === roomId\);\n\s+if \(known\) tellNewMessage\(roomId, data, known\);/);
  // 방 목록을 쪽으로 받는 중(설계 H4c) 아직 받지 않은 방의 새 글: ids= 로 그 방 줄을 받아 같은 함수로 판단해요(스레드 댓글은 알리지 않음)
  assert.match(app, /feed\.lookup\(\[roomId\]\)\.then\(\(got\) => \{\n\s+const row = got\.get\(roomId\);\n\s+if \(gen !== sessionGen\.current \|\| roomFeed\.current !== feed\) return;\n\s+if \(row && !shown\.threadId\) tellNewMessage\(roomId, shown, row\);/);
});

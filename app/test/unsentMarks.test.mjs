// 보내지 못한 글이 있는 대화를 목록에서 알리기(D-34 4번): Mac 목록의 느낌표, 접은 묶음, 스레드 줄. 세는 것은 lib/unsentMarks.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMac, mac } from './support/macScreen.mjs';
import { publishUnsent, unsentIn, unsentMarks } from '../src/lib/unsentMarks.js';
import { popoutFailed } from '../src/lib/draftKey.js';
import { outItem, pendingFor, unsentRecords } from '../src/lib/outbox.js';

// 시험보다 먼저 묶어요(시험 사이에서 기다리면 임시 폴더를 지운 뒤에 다시 만들어 남아요)
const mods = await loadMac({ Sidebar: 'src/components/Sidebar.jsx', Message: 'src/components/Message.jsx', publishUnsent: 'src/lib/unsentMarks.js#publishUnsent' });

const item = (roomId, text, more = {}) => ({ ...outItem({ roomId, threadId: more.threadId, body: { kind: 'chat', body: text }, text, me: { id: 1, name: '나' }, now: more.now || 1 }), ...more });
const failed = (roomId, text, more = {}) => item(roomId, text, { state: 'failed', ...more });

test('대화 안에서 ↻ | ✕ 로 보이는 글만 세고, 저절로 가는 글·보내는 중·갔는지 묻는 중인 글은 세지 않음', () => {
  const list = [
    failed(1, '처음', { now: 1 }), failed(1, '나중', { now: 5 }), failed(1, '가운데', { now: 3 }),
    item(2, '연결되면 가요', { state: 'queued' }), item(3, '보내는 중'), failed(4, '묻는 중', { checking: true, back: true }), failed(5, '파일 읽는 중', { filling: true }), item(6, '이미 옴', { state: 'sent' }),
  ];
  const marks = unsentMarks(list);
  assert.deepEqual([...marks.keys()], [1]);
  assert.deepEqual(marks.get(1), { n: 3, text: '나중', inThread: false, thread: 0, roots: {} }, '가장 나중 글을 미리보기로');
  for (const room of [1, 2, 3, 4, 5, 6]) assert.equal(!!marks.get(room), pendingFor(list, room).some((m) => m.pending === 'failed'), `대화 안의 모습과 같음: ${room}`);
});

test('답글만 보내지 못했으면 답글이라고 하고, 어느 스레드인지 앎', () => {
  const only = unsentMarks([failed(1, '답글', { threadId: 30 }), failed(1, '답글 둘', { threadId: 30, now: 2 }), failed(1, '다른 스레드', { threadId: 31, now: 3 })]).get(1);
  assert.deepEqual([only.inThread, only.thread, only.roots], [true, 31, { 30: 2, 31: 1 }], '가장 나중 답글의 스레드');
  for (const list of [[failed(1, '답글', { threadId: 30 }), failed(1, '본문', { now: 2 })], [failed(1, '본문'), failed(1, '답글', { threadId: 30, now: 2 })]]) {
    const both = unsentMarks(list).get(1);
    assert.deepEqual([both.inThread, both.thread], [false, 0]);
  }
});

test('다시 보내거나 지우면 바로 사라지고, 그대로인 방의 값은 같은 객체라 그 줄은 다시 그리지 않음', () => {
  const [a, b] = [failed(1, '하나'), failed(2, '둘')];
  publishUnsent([a, b]);
  const one = unsentIn(1);
  publishUnsent([{ ...a }, { ...b, state: 'sending' }]);
  assert.equal(unsentIn(1), one);
  assert.equal(unsentIn(2).n, 0, '↻ 를 누르면 바로');
  publishUnsent([]);
  assert.equal(unsentIn(1).n, 0);
});

test('별도 창에서 보내지 못한 글도 주 창 목록이 알고, 다른 계정·주 창의 것은 거듭 세지 않음', () => {
  const rec = (list, room, thread) => JSON.stringify(unsentRecords(list, room, thread));
  const store = {
    'draft:http://s:1:10:popout:unsent': rec([failed(10, '창에서'), item(10, '보내는 중')], 10),
    'draft:http://s:1:10:popout:t7:unsent': rec([failed(10, '답글', { threadId: 7 })], 10, 7),
    'draft:http://s:1:11:unsent': rec([failed(11, '주 창')], 11),
    'draft:http://s:2:12:popout:unsent': rec([failed(12, '다른 계정')], 12),
    'draft:http://s:1:13:popout:unsent': JSON.stringify([{ text: '옛 앱이 적은 것' }]),
    'draft:http://s:1:14:popout': '쓰던 글',
  };
  const got = unsentMarks(popoutFailed(Object.keys(store), (k) => store[k], 'http://s', 1));
  assert.deepEqual([...got].map(([id, v]) => [id, v.n, v.roots]), [[10, 2, { 7: 1 }]]);
  assert.deepEqual(popoutFailed(Object.keys(store), (k) => store[k], 'http://s', undefined), [], '로그아웃한 뒤');
});

const room = (id, title, more = {}) => ({ id, title, joined: true, unread: 0, spaceId: 1, ...more });

test('Mac 목록: 보내지 못한 방 줄에 느낌표, 묶음을 접으면 묶음 줄에, 보내지면 사라짐', async (t) => {
  const s = await mac(t, mods);
  t.after(() => mods.publishUnsent([]));
  const opened = [];
  await s.open(mods.Sidebar, { list: 'channel', user: { id: 1 }, space: { id: 1 }, spaces: [{ id: 1, name: '우리' }], rooms: [room(1, '배포 준비', { favorite: true, unread: 2 }), room(2, '점심방')], connected: true, onSelect: (...at) => opened.push(at) });
  const marks = () => s.all('.unsent-mark').length;
  assert.equal(marks(), 0);
  await s.run(() => mods.publishUnsent([failed(1, '답글', { threadId: 9 })]));
  await s.on(s.all('.room-row')[0], 'onClick', { metaKey: false, ctrlKey: false });
  assert.deepEqual(opened.pop(), [1, { pin: false, thread: 9 }], '보내지 못한 것이 답글뿐이면 그 스레드까지 엶');
  await s.run(() => mods.publishUnsent([failed(1, '확인했어요'), failed(1, '답글', { threadId: 9 })]));
  assert.equal(marks(), 1);
  await s.on(s.all('.room-row')[0], 'onClick', { metaKey: false, ctrlKey: false });
  assert.deepEqual(opened.pop(), [1, { pin: false, thread: 0 }], '채널에도 남았으면 채널만');
  assert.equal(s.all('.room-mark')[0].getAttribute('aria-label'), '보내지 못한 메시지가 2개 있어요.');
  assert.ok(s.all('.room-badges')[0].textContent.startsWith('!2'), '안 읽은 수 앞');
  await s.press(/^즐겨찾기/);
  const folded = () => s.all('.unsent-mark').filter((e) => e.getAttribute('aria-label') === '보내지 못한 메시지가 있어요.').length; // 접히는 동안 줄도 잠깐 남아 있어 묶음의 것만
  assert.equal(folded(), 1);
  await s.run(() => mods.publishUnsent([{ ...failed(1, '확인했어요'), state: 'sending' }]));
  assert.equal(folded(), 0);
});

test('Mac 대화: 원글 아래 스레드 줄에 보내지 못한 답글 수, 답글이 아직 없어도 줄이 생겨 열 수 있음', async (t) => {
  const s = await mac(t, mods);
  t.after(() => mods.publishUnsent([]));
  const opened = [];
  const ctx = { roomId: 1, user: { id: 1, name: '나' }, members: [{ userId: 1, name: '나' }, { userId: 2, name: '박서준' }], names: [], canPost: true, onThread: (m) => { opened.push(m.id); }, getMsg: () => null };
  await s.open(mods.Message, { m: { id: 30, roomId: 1, kind: 'chat', body: '결과 공유드려요', authorId: 2, authorName: '박서준', createdAt: '2026-12-24T01:00:00Z', reactions: [], meta: {} }, ctx });
  assert.equal(s.all('.thread-link').length, 0);
  await s.run(() => mods.publishUnsent([failed(1, '답글', { threadId: 30 }), failed(1, '다른 스레드', { threadId: 31 })]));
  await s.press(/보내지 못한 답글 1개$/);
  assert.deepEqual(opened, [30]);
  await s.run(() => mods.publishUnsent([]));
  assert.equal(s.all('.thread-link').length, 0);
});

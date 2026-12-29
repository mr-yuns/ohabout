// 보내지 못한 글이 있는 대화를 폰 목록과 스레드 줄에서 알리기(D-34 4번)
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { load, loadApp, phone } from './support/screen.mjs';
import { outItem } from '../../app/src/lib/outbox.js';

const { RoomRow } = await load('ui/Rooms.jsx');
const { default: Message } = await load('ui/Message.jsx');
const { backUnsent, forgetRoomDrafts, roomDraft } = await load('ui/roomDraft.js');
const { useRoomActions } = await load('ui/RowActions.jsx');
const { unsentIn } = await loadApp('src/lib/unsentMarks.js');
const { default: ThreadSub } = await loadApp('src/components/ThreadSub.jsx');

const me = { id: 1, name: '나' };
const make = (roomId, threadId = null) => (f, cid) => outItem({ roomId, threadId, body: { kind: 'chat', body: f.text, clientId: cid }, text: f.text, me, cid });
const fail = async () => { throw Object.assign(new Error('바쁨'), { code: 'server_busy' }); };
const send = async (room, roomId, threadId, text) => { const d = roomDraft(room, 1, roomId, threadId); d.edit({ text }); await d.post(make(roomId, threadId), fail); return d; };
const last = { id: 9, kind: 'chat', authorName: '이동료', body: '배포 체크리스트', createdAt: '2026-12-24T01:00:00Z' };

test('목록 줄: 미리보기 자리에 "보내지 못함: 글", 다시 보내는 동안과 보낸 뒤에는 원래 미리보기', async (t) => {
  const s = await phone(t);
  const room = { epoch: 1 };
  t.after(() => forgetRoomDrafts(room));
  const opened = [];
  await s.open(RoomRow, { r: { id: 5, title: '배포 준비', unread: 3, mentions: 1, last }, onOpen: (...at) => opened.push(at) });
  assert.match(s.text(), /이동료: 배포 체크리스트/);
  let d;
  await s.run(async () => { d = await send(room, 5, null, '**확인했어요.**\n이대로 진행할게요.'); });
  assert.match(s.text(), /!보내지 못함: 확인했어요\. 이대로 진행할게요\./, '다른 줄처럼 한 줄 글로');
  assert.doesNotMatch(s.text(), /체크리스트/);
  assert.equal(s.all('.count-badge').length, 1, '나를 부른 수는 그대로');
  await s.on(s.all('.room-row')[0], 'onClick');
  assert.deepEqual(opened.pop(), [5, undefined], '채널에 남은 글이면 채널');
  assert.match(s.all('.room-row')[0].getAttribute('aria-label'), /보내지 못한 글 1개, 확인했어요/);
  let done;
  await s.run(() => { void d.retry(d.snapshot().outbox[0].cid, () => new Promise((r) => { done = r; })); });
  assert.match(s.text(), /이동료: 배포 체크리스트/, '↻ 를 누르면 바로');
  await s.run(() => done());
  assert.equal(unsentIn(5).n, 0);
  await s.run(() => send(room, 5, 9, '답글이에요'));
  assert.match(s.text(), /답글 보내지 못함: 답글이에요/);
  await s.on(s.all('.room-row')[0], 'onClick');
  assert.deepEqual(opened.pop(), [5, { threadId: 9 }], '답글만 남았으면 그 스레드까지');
  await s.run(() => forgetRoomDrafts(room));
  assert.match(s.text(), /이동료: 배포 체크리스트/, '로그아웃하면 다음 사람에게 보이지 않음');
});

test('스레드 줄: 원글 아래에 보내지 못한 답글 수, 누르면 그 스레드', async (t) => {
  const s = await phone(t);
  const room = { epoch: 1 };
  t.after(() => forgetRoomDrafts(room));
  const opened = [];
  await s.open(Message, { m: { id: 9, kind: 'chat', authorId: 2, authorName: '박서준', body: '결과 공유드려요', createdAt: last.createdAt, reactions: [], meta: {} }, room, roomId: 5, me, names: [], onMenu() {}, onThread: (m) => opened.push(m.id) });
  assert.equal(s.all('.thread-link').length, 0);
  await s.run(() => send(room, 5, 9, '답글이에요'));
  await s.press(/보내지 못한 답글 1개$/);
  assert.deepEqual(opened, [9]);
});

test('[스레드] 목록의 줄: 보내지 못한 답글이 있으면 답글 수 자리에 같은 느낌표', async (t) => {
  const s = await phone(t);
  const room = { epoch: 1 };
  t.after(() => forgetRoomDrafts(room));
  const item = { roomId: 5, threadId: 9, root: { id: 9, kind: 'chat', authorName: '박서준', body: '결과 공유드려요' }, count: 3 };
  await s.open(ThreadSub, { item, place: '배포 준비' });
  assert.equal(s.text(), '박서준 · 배포 준비 · 답글 3개');
  await s.run(() => send(room, 5, 9, '답글이에요'));
  assert.equal(s.text(), '박서준 · 배포 준비!보내지 못한 답글 1개');
  await s.run(() => send(room, 5, 10, '다른 스레드'));
  assert.equal(s.text(), '박서준 · 배포 준비!보내지 못한 답글 1개');
});

for (const type of ['leaveDm', 'leave', 'deleteRoom']) test(`나간 대화(${type}): 되면 서버 알림을 기다리지 않고 그 방의 글을 지우고, 못 했으면 둬요`, async (t) => {
  const s = await phone(t);
  const dropped = [];
  let refuse;
  const c = { user: { id: 1 }, toast() {}, refreshAll: async () => {}, room: { drafts: { leaving: (id) => (left) => { if (left) dropped.push(id); } }, api: async (method) => { if (method !== 'GET' && refuse) throw Object.assign(new Error('바쁨'), { code: 'server_busy' }); return {}; } } };
  let acts;
  const Probe = () => { acts = useRoomActions({ c }); return React.createElement('div', null, acts.elements); };
  await s.open(Probe, {});
  for (refuse of [true, false]) {
    await s.run(() => acts.run({ id: 5, title: '이동료', dm: type === 'leaveDm' ? { userId: 2, name: '이동료' } : null }, type));
    await s.settle(); await s.settle();
    await s.press(type === 'deleteRoom' ? /^삭제/ : /^나가기/); await s.settle();
    assert.deepEqual(dropped, refuse ? [] : [5], type);
  }
});

test('앱을 다시 켜면 그 대화를 열지 않아도, 끊겨 있어도 표시함. 이미 갔을 수 있는 글은 확인하기 전까지 표시하지 않음', async () => {
  const row = (cid, extra) => ({ cid, roomId: 7, threadId: null, createdAt: 1, tries: 1, text: '못 보낸 글', authorId: 1, authorName: '나', body: { kind: 'chat', body: '못 보낸 글', clientId: cid }, ...extra });
  const kept = { 'unsent:7/0': [row('c1', {})], 'unsent:8/0': [{ ...row('c2', { maybe: 1 }), roomId: 8 }] };
  const room = { epoch: 1, drafts: { kept: (is) => Object.keys(kept).filter((k) => is(k, kept[k])), attach: (scope) => kept[scope] || null, touch() {} } };
  backUnsent(room, 1);
  await Promise.resolve();
  assert.deepEqual([unsentIn(7).n, unsentIn(7).text, unsentIn(8).n], [1, '못 보낸 글', 0]);
  forgetRoomDrafts(room);
  assert.equal(unsentIn(7).n, 0);
});

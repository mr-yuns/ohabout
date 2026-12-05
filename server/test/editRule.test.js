// 메시지 수정 규칙(src/editRule.mjs, 앱과 같은 사본):
//  A. AI 가 쓴 글("○○님의 AI": AI 일반 글·AI 노트)은 사람이 본문을 고칠 수 없습니다(지우기는 됨).
//  D. 사람 글도 보낸 뒤 5분까지만 고칠 수 있습니다. 서버 시각과 created_at 으로 판단하고, 지우기·투표 마감 같은 다른 동작은 그대로입니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoomServer } from '../src/server.js';
import { EDIT_WINDOW_MS, EDIT_WINDOW_TEXT, AI_EDIT_TEXT, editWindowOpen } from '../src/editRule.mjs';
import { appClient } from './support/client.js';

async function setup(t) {
  const srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com' });
  await new Promise(resolve => srv.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  async function raw(method, path, body, token) {
    const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, ...(await response.json()) };
  }
  const call = appClient(raw);
  t.after(() => srv.close());
  await call('POST', '/api/signup', { email: 'rule-owner@example.com', name: '방장', password: 'rule-owner-pass-1' });
  await call('POST', '/api/signup', { email: 'rule-other@example.com', name: '동료', password: 'rule-other-pass-1' });
  const owner = (await call('POST', '/api/login', { email: 'rule-owner@example.com', password: 'rule-owner-pass-1' })).token;
  for (const user of (await call('GET', '/api/admin/users', null, owner)).users.filter(u => u.status === 'pending')) await call('POST', `/api/admin/users/${user.id}`, { status: 'active', orgAdmin: false }, owner);
  const other = (await call('POST', '/api/login', { email: 'rule-other@example.com', password: 'rule-other-pass-1' })).token;
  const otherId = (await call('GET', '/api/users?q=', null, owner)).users.find(u => u.email === 'rule-other@example.com').id;
  const room = (await call('POST', '/api/rooms', { title: '수정 규칙', visibility: 'private', ai: 'claude', invite: [{ userId: otherId }] }, owner)).room;
  await call('POST', `/api/rooms/${room.id}/join`, { ai: 'none', role: '개발' }, other);
  const messages = `/api/rooms/${room.id}/messages`;
  // 보낸 시각을 과거로 돌립니다(서버 시각 기준 판단을 보려고 DB 의 created_at 을 바꿈).
  const age = (id, ms) => srv.db.prepare('UPDATE messages SET created_at = ? WHERE id = ?').run(new Date(Date.now() - ms).toISOString(), id);
  const stored = id => srv.db.prepare('SELECT body, body_rev, deleted FROM messages WHERE id = ?').get(id);
  return { srv, call, owner, other, otherId, room, messages, age, stored };
}

test('수정 규칙 파일: 5분·안내 문구와 시간 판단', () => {
  assert.equal(EDIT_WINDOW_MS, 5 * 60 * 1000);
  const at = '2026-11-29T00:00:00.000Z';
  const t0 = Date.parse(at);
  assert.equal(editWindowOpen(at, t0), true);
  assert.equal(editWindowOpen(at, t0 + EDIT_WINDOW_MS - 1), true);
  assert.equal(editWindowOpen(at, t0 + EDIT_WINDOW_MS), false);
  assert.equal(editWindowOpen('', t0), false);
  assert.ok(EDIT_WINDOW_TEXT.includes('5분'));
  assert.ok(AI_EDIT_TEXT.includes('봇'));
  // 앱(app/core/editRule.mjs)과 같은 사본인지는 app/test/editRule.test.mjs 가 봅니다.
  // CI 서버 시험은 server/ 만 컨테이너에 넣어 app/ 을 읽을 수 없어 여기서는 확인하지 않습니다.
});

test('AI 가 쓴 글(AI 일반 글·AI 노트)은 수정을 거절하고 지우기는 됨', async t => {
  const { call, owner, messages, stored } = await setup(t);
  const aiChat = (await call('POST', messages, { kind: 'chat', asAi: true, body: 'AI 가 쓴 글' }, owner)).messages[0];
  assert.equal(aiChat.authorIsAi, true);
  const refused = await call('PATCH', `${messages}/${aiChat.id}`, { body: '사람이 고침', expectedBodyRev: 0 }, owner);
  assert.equal(refused.status, 403);
  assert.equal(refused.error.code, 'ai_not_editable');
  assert.equal(refused.error.message, AI_EDIT_TEXT);
  assert.equal(stored(aiChat.id).body_rev, 0);

  const note = (await call('POST', messages, { kind: 'ai_note', asAi: true, body: '공유한 AI 노트', meta: { shared: true } }, owner)).messages[0];
  assert.equal(note.kind, 'ai_note');
  assert.equal((await call('PATCH', `${messages}/${note.id}`, { body: '노트 고침' }, owner)).error.code, 'ai_not_editable');

  // 지우기는 그대로 됩니다(AI 글도, 5분이 지나도).
  const removed = await call('DELETE', `${messages}/${aiChat.id}`, null, owner);
  assert.equal(removed.status, 200, removed.error?.message);
  assert.equal(stored(aiChat.id).deleted, 1);
  const removedNote = await call('DELETE', `${messages}/${note.id}`, null, owner);
  assert.equal(removedNote.status, 200, removedNote.error?.message);
});

test('보낸 지 5분 안의 사람 글은 고치고, 5분이 지나면 본문 수정만 거절(지우기·투표 마감은 됨)', async t => {
  const { call, owner, otherId, messages, age, stored, room } = await setup(t);
  const chat = (await call('POST', messages, { kind: 'chat', body: '처음 글' }, owner)).messages[0];
  // 4분 59초 전에 보낸 글은 고칠 수 있습니다.
  age(chat.id, EDIT_WINDOW_MS - 1000);
  const edited = await call('PATCH', `${messages}/${chat.id}`, { body: '5분 안에 고침', expectedBodyRev: 0 }, owner);
  assert.equal(edited.status, 200, edited.error?.message);
  assert.equal(edited.message.bodyRev, 1);
  assert.equal(edited.message.body, '5분 안에 고침');

  // 5분이 지나면 거절되고 본문·판 번호는 그대로입니다.
  age(chat.id, EDIT_WINDOW_MS + 1000);
  const late = await call('PATCH', `${messages}/${chat.id}`, { body: '늦게 고침', expectedBodyRev: 1 }, owner);
  assert.equal(late.status, 403);
  assert.equal(late.error.code, 'edit_window_passed');
  assert.equal(late.error.message, EDIT_WINDOW_TEXT);
  assert.equal(stored(chat.id).body_rev, 1);

  // 질문도 같은 규칙입니다(수정된 질문 다시 조사는 5분 안의 수정에서만 일어남).
  const question = (await call('POST', messages, { kind: 'question', body: '질문이에요', targetUserId: otherId }, owner)).messages[0];
  assert.equal((await call('PATCH', `${messages}/${question.id}`, { body: '질문 고침' }, owner)).status, 200);
  age(question.id, EDIT_WINDOW_MS * 3);
  assert.equal((await call('PATCH', `${messages}/${question.id}`, { body: '질문 또 고침' }, owner)).error.code, 'edit_window_passed');

  // 투표 마감은 5분과 상관없습니다.
  const poll = (await call('POST', messages, { kind: 'chat', body: '', poll: { question: '점심', options: ['국수', '밥'] } }, owner)).messages[0];
  age(poll.id, EDIT_WINDOW_MS * 2);
  const closed = await call('POST', `/api/rooms/${room.id}/messages/${poll.id}/poll/close`, {}, owner);
  assert.equal(closed.status, 200, closed.error?.message);

  // 지우기는 5분이 지나도 됩니다.
  const removed = await call('DELETE', `${messages}/${chat.id}`, null, owner);
  assert.equal(removed.status, 200, removed.error?.message);
  assert.equal(stored(chat.id).deleted, 1);
});

test('5분 판단은 서버 시계 기준: 서버 시계가 앞서 있으면 방금 보낸 글도 거절', async t => {
  // 서버의 시계(clock)가 6분 앞서 있다고 칩니다. created_at 은 실제 지금이라 서버 기준으로는 6분 전 글입니다.
  const srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com', clock: () => Date.now() + EDIT_WINDOW_MS + 60e3 });
  await new Promise(resolve => srv.server.listen(0, '127.0.0.1', resolve));
  t.after(() => srv.close());
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const call = appClient(async (method, path, body, token) => {
    const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, ...(await response.json()) };
  });
  await call('POST', '/api/signup', { email: 'clock-owner@example.com', name: '시계', password: 'clock-owner-pass-1' });
  const token = (await call('POST', '/api/login', { email: 'clock-owner@example.com', password: 'clock-owner-pass-1' })).token;
  const room = (await call('POST', '/api/rooms', { title: '시계', visibility: 'private', ai: 'none' }, token)).room;
  const sent = (await call('POST', `/api/rooms/${room.id}/messages`, { kind: 'chat', body: '방금 보냄' }, token)).messages[0];
  assert.equal((await call('PATCH', `/api/rooms/${room.id}/messages/${sent.id}`, { body: '고침' }, token)).error.code, 'edit_window_passed');
});

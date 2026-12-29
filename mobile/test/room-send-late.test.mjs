// 보낸 내 글의 답이나 알림이 늦게 오거나 같은 말이 겹쳐도 한 번만, 제자리에 보임(차례를 바꿔 보는 것은 room-send.test.mjs)
import test from 'node:test';
import assert from 'node:assert/strict';
import { openRoom } from './support/roomWorld.mjs';
import { REST, away, calm, heard, letOne, text } from './support/roomSteps.mjs';

// 보낸 글의 답이나 알림이 그 뒤 새 글들보다, 그리고 목록을 다시 받은 것보다 늦게 옴: 받아 둔 첫 글보다 앞의 것이라 끼우면 그 사이가 비어요
for (const [threadId, late] of [[0, '답'], [0, '알림'], [0, '알림,답'], [5, '답']]) test(`보낸 글의 ${late}이 새 글보다 늦게 와도 목록 가운데가 비지 않아요${threadId ? ': 스레드' : ''}`, async (t) => {
  const p = await openRoom(t, { total: 700, threadId, base: threadId ? 10 : 0 });
  p.server.hold = true;
  const m = await p.send(text), many = threadId ? 215 : 45;
  if (late === '알림') await letOne(p, '답');
  for (let i = 1; i <= many; i += 1) await p.come(m.id + i);
  await p.say({ type: 'keys' }); await p.rest(); // 최신 쪽을 다시 받음: 보낸 글은 그 앞이에요
  await letOne(p, '최신'); await p.rest(REST);
  for (const step of late.split(',')) { if (step === '알림') await heard(p, m); else await letOne(p, step); await p.rest(); }
  assert.equal(p.wrong(), '');
  assert.deepEqual([p.fromEnd() < 1, p.ids().at(-1), p.tail(1)[0][1]], [true, m.id + many, ''], '맨 아래 그대로, 보내는 중 줄이 남지 않음');
  await calm(p);
  for (let i = 0; i < 90 && p.ids().find((id) => id !== threadId) > m.id - 20; i += 1) await p.scroll(40);
  assert.equal(p.count(text), 1, '올라가면 제자리에 한 번');
  assert.equal(p.wrong(), '');
});
test('같은 말을 두 번 이어 보내도 두 번만 보이고, 하나가 다른 하나를 숨기지 않아요', async (t) => {
  const p = await away(t);
  const a = await p.send(text), b = await p.send(text);
  await letOne(p, '최신');
  assert.equal(p.count(text), 2, '최신을 받은 뒤');
  await letOne(p, '답'); assert.equal(p.count(text), 2, '첫 답');
  await heard(p, a); await p.rest(); assert.equal(p.count(text), 2, '첫 글의 늦은 알림');
  await heard(p, b); await p.rest(); assert.equal(p.count(text), 2, '둘째 알림');
  await calm(p);
  assert.equal(p.count(text), 2);
  assert.equal(p.wrong(), '');
});
test('맨 아래에서 같은 말을 이어 보낼 때, 첫 글의 답 뒤에 늦게 온 첫 알림이 둘째 줄을 숨기지 않아요', async (t) => {
  const p = await openRoom(t, { total: 60 });
  p.server.hold = true;
  const a = await p.send(text); await p.send(text);
  await p.let(0); assert.equal(p.count(text), 2);
  await heard(p, a); await p.rest(); assert.equal(p.count(text), 2);
  await calm(p); assert.equal(p.count(text), 2);
});
test('전에 보낸 같은 말이 목록에 있어도 보내는 중인 줄이 사라지지 않아요', async (t) => {
  const p = await openRoom(t, { total: 60, extra: (id) => (id === 55 ? { authorId: 1, authorName: '나', body: text } : null) });
  p.server.hold = true;
  const m = await p.send(text);
  p.server.list.splice(p.server.list.indexOf(m), 1); // 서버에는 아직 닿지 않음
  await p.say({ type: 'keys' }); await p.rest();
  await p.let(p.held.findIndex((x) => x.path !== 'POST')); await p.rest();
  assert.equal(p.count(text), 2, '전에 보낸 것과 보내는 중인 것');
  p.server.list.push(m);
  await calm(p); assert.equal(p.count(text), 2);
});
test('보내는 사이 다른 기기에서 보낸 같은 말이 먼저 와도, 답이 오면 둘 다 보여요', async (t) => {
  const p = await away(t);
  const mine = await p.send(text);
  const other = p.mine(mine.id + 1, { authorId: 1, authorName: '나', body: text, createdAt: new Date().toISOString(), meta: {} });
  p.server.list.push(other);
  await heard(p, other); await letOne(p, '최신');
  await letOne(p, '답'); await heard(p, mine);
  await calm(p); await p.say({ type: 'hello' }); await p.rest(REST);
  assert.equal(p.count(text), 2);
  assert.equal(p.wrong(), '');
});
test('보내지 못한 글은 다른 기기에서 보낸 같은 말이 목록에 와도 사라지지 않아요', async (t) => {
  const p = await openRoom(t, { total: 60 });
  p.server.hold = true;
  const m = await p.send(text);
  p.server.list.splice(p.server.list.indexOf(m), 1);
  await p.let(0, false); await p.rest();
  assert.equal(p.s.all('.pending-failed, .send-failed, .msg-failed').length > 0 || p.count(text) === 1, true);
  p.server.list.push(p.mine(61, { authorId: 1, authorName: '나', body: text, createdAt: new Date().toISOString(), meta: {} }));
  p.server.hold = false;
  await p.say({ type: 'keys' }); await p.rest(REST);
  assert.equal(p.count(text), 2, '다른 기기의 글과 보내지 못한 글');
});
for (const [what, opts] of [['채널', {}], ['1:1', { dm: true }], ['스레드', { threadId: 5, base: 10 }]]) test(`이어졌다가 최신 글을 받기 전에 다시 끊겨도 보낸 글이 보여요: ${what}`, async (t) => {
  const p = await openRoom(t, { total: 60, ...opts });
  p.server.fail = true;
  await p.say({ type: 'hello' }); await p.rest(REST);
  p.server.hold = true;
  await p.send(text);
  assert.equal(p.count(text), 1, '보내는 중');
  await p.say({ type: 'hello' }); await p.rest(REST);
  assert.equal(p.count(text), 1, '또 이어졌다 끊김');
  p.server.fail = false;
  await calm(p); await p.say({ type: 'hello' }); await calm(p);
  assert.equal(p.count(text), 1);
  assert.equal(p.wrong(), '');
});

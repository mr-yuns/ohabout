// 채널·스레드를 여는 답보다 새 글이 먼저 와도 가려던 자리로 열리고, 본 데까지만 읽음으로 보내고, 보일 글이 없으면 앞 글을 이어 받고, 보낸 글은 한 번만 보여요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openRoom } from './support/roomWorld.mjs';
import { REST, calm, toEnd } from './support/roomSteps.mjs';

for (const n of [0, 1, 45]) for (const [what, opts, want] of [
  ['검색·알림으로 연 글', { start: 300 }, 300],
  ['스레드에서 알림으로 연 답글', { start: 310, threadId: 5, base: 10 }, 310],
  ['읽다 나간 자리', { saved: { id: 621, offset: -40, top: 0 } }, 621],
  ['안 읽은 첫 글', { unread: 876 }, 876],
]) test(`여는 답이 오기 전에 새 글이 ${n}개 와도 가려던 자리로: ${what}`, async (t) => {
  const p = await openRoom(t, { total: 900, opening: true, ...opts });
  const last = p.server.list.at(-1).id;
  for (let i = 1; i <= n; i += 1) await p.come(last + i);
  assert.equal(p.n(), 0, '여는 답 앞에는 그리지 않음');
  assert.deepEqual(p.reads, []);
  await calm(p);
  assert.ok(p.seen().includes(want), `${want}이 보임: ${p.seen()}`);
  if (opts.saved) assert.equal(p.where(want), -40);
  assert.equal(p.wrong(), '');
  assert.equal(await toEnd(p), last + n);
  assert.equal(p.wrong(), '');
  assert.ok(p.fromEnd() < 1);
  assert.equal(p.reads.at(-1), last + n);
});

test('갈 곳 없이 여는 사이 새 글이 45개 와도 최신 글까지, 맨 아래로 열려요', async (t) => {
  const p = await openRoom(t, { total: 900, opening: true });
  for (let i = 1; i <= 45; i += 1) await p.come(900 + i);
  await calm(p);
  assert.equal(p.ids().at(-1), 945);
  assert.ok(p.fromEnd() < 1);
  assert.equal(p.wrong(), '');
});

test('여는 답이 끊겨 실패한 뒤 새 글이 와도, 다시 이어지면 가려던 글로', async (t) => {
  const p = await openRoom(t, { total: 900, opening: true, start: 300 });
  await p.let(0, false);
  await p.come(901);
  assert.equal(p.n(), 0);
  p.server.hold = false;
  await p.say({ type: 'hello' }); await p.rest(REST);
  assert.ok(p.seen().includes(300), String(p.seen()));
});

for (const n of [10, 60]) test(`1:1에서 새 글 ${n}개를 받은 뒤 다른 기기에서 나가도 상대의 새 글이 보여요`, async (t) => {
  const p = await openRoom(t, { total: 50, dm: true });
  for (let i = 1; i <= n; i += 1) await p.come(50 + i);
  p.server.floor = 50 + n;
  p.asked.length = 0;
  await p.say({ type: 'room.cleared', roomId: 7, fromId: 50 + n }); await p.rest(REST);
  assert.equal(p.asked.length, 1, '한 번만 다시 받음');
  await p.come(51 + n); await p.rest(REST);
  assert.deepEqual(p.ids(), [51 + n]);
  assert.equal(p.s.all('.history-latest').length, 0);
});

// ---------- 읽음은 맨 아래까지 봤을 때만
for (const threadId of [0, 5]) for (const type of ['keys', 'hello']) test(`올려 읽는 중 다시 받아도(${type}) 보지 않은 새 글을 읽음으로 보내지 않아요${threadId ? ': 스레드' : ''}`, async (t) => {
  const p = await openRoom(t, { total: 900, threadId, base: threadId ? 10 : 0 });
  const last = p.server.list.at(-1).id;
  assert.equal(p.reads.at(-1), last);
  await p.scroll(p.el.scrollTop - 1000); await p.rest(REST);
  await p.come(last + 1);
  if (type === 'hello') p.server.list.push(p.mine(last + 2)); // 끊긴 사이에 온 글
  await p.say({ type }); await p.rest(REST);
  assert.equal(p.reads.at(-1), last);
  assert.equal(await toEnd(p), last + (type === 'hello' ? 2 : 1));
  assert.equal(p.reads.at(-1), p.ids().at(-1), '내려가서 보면 읽음');
});
test('맨 아래를 보다 다시 받으면 끊긴 사이의 글까지 읽음', async (t) => {
  const p = await openRoom(t, { total: 900 });
  p.server.list.push(p.mine(901));
  await p.say({ type: 'hello' }); await p.rest(REST);
  assert.equal(p.reads.at(-1), 901);
});
test('안 읽은 첫 글부터 열면 끝까지 내려가야 읽음', async (t) => {
  const p = await openRoom(t, { total: 900, opening: true, unread: 876 });
  await calm(p);
  assert.deepEqual(p.reads, []);
  await toEnd(p);
  assert.equal(p.reads.at(-1), 900);
});

// ---------- 굴리지 않아도 끝이 다 보이게 되면 읽음(목록 칸이 커지거나 글이 줄어서). 보이지 않는 동안은 그대로 안 읽음, 자리는 움직이지 않아요
const unreadSeven = (t, opts) => openRoom(t, { total: 900, opening: true, unread: 894, watch: true, ...opts }); // 안 읽은 일곱(700)이 한 화면(600)보다 조금 길어요
test('안 읽은 첫 글로 연 뒤 목록 칸이 커져 끝이 다 보이면 굴리지 않아도 읽음', async (t) => {
  const p = await unreadSeven(t);
  await calm(p);
  assert.equal(p.fromEnd(), 100);
  assert.deepEqual(p.reads, [], '아직 다 보이지 않음');
  p.size.h = 640; await p.lay();
  assert.deepEqual(p.reads, [], '60이 남음: 마지막 글이 잘려 보임');
  const was = p.at();
  p.size.h = 700; await p.lay();
  assert.deepEqual(p.reads, [900]);
  assert.equal(p.at(), was, '읽던 자리가 그대로');
  assert.equal(p.bottomButton(), undefined);
  await p.come(901); await p.lay();
  assert.ok(p.fromEnd() < 1, '맨 아래를 보는 중이라 새 글을 따라감');
  assert.equal(p.reads.at(-1), 901);
});
test('아래 글이 줄어 끝이 다 보여도 굴리지 않아도 읽음, 다녀와도 맨 아래로', async (t) => {
  let last = 100;
  const p = await unreadSeven(t, { high: (id) => (id === 900 ? last : 100), unread: 895 });
  await calm(p);
  await p.scroll(p.el.scrollTop - 100); await p.rest(REST);
  p.reads.length = 0;
  p.server.list.push(p.mine(901)); await p.event('message.created', { ...p.mine(901) }); await p.rest(REST);
  assert.deepEqual(p.reads, []);
  last = 0; const was = p.at();
  p.size.h = 700; await p.lay();
  assert.deepEqual(p.reads, [901]);
  assert.equal(p.at(), was);
  assert.equal(p.draft().position, null, '돌아올 자리도 맨 아래');
});
test('앱이 뒤에 있는 동안에는 끝이 보여도 읽음이 아니고, 돌아오면 읽음', async (t) => {
  const p = await unreadSeven(t);
  await calm(p);
  p.back();
  p.size.h = 700; await p.lay();
  assert.deepEqual(p.reads, []);
  await p.fore();
  assert.deepEqual(p.reads, [900]);
});
test('더 새 글을 아직 받지 않았으면 받아 둔 끝이 다 보여도 그 너머는 읽음이 아니에요', async (t) => {
  const p = await openRoom(t, { total: 900, opening: true, unread: 500, watch: true });
  await p.let(); // 뒤쪽을 이어 받는 답은 아직
  p.size.h = 4000; await p.lay();
  assert.ok(p.ids().at(-1) < 900 && p.fromEnd() <= 0, '받아 둔 끝이 다 보임');
  assert.ok(p.reads.every((id) => id <= p.ids().at(-1)), String(p.reads));
});
test('스레드: 알림으로 연 답글 아래가 다 보이게 되면 굴리지 않아도 읽음', async (t) => {
  const p = await openRoom(t, { total: 12, base: 10, threadId: 5, start: 17, watch: true });
  await p.scroll(300); await p.rest(REST);
  p.reads.length = 0; p.server.list.push(p.mine(23)); await p.event('message.created', { ...p.mine(23) }); await p.rest(REST);
  assert.deepEqual(p.reads, []);
  p.size.h = 600 + p.fromEnd(); await p.lay();
  assert.deepEqual(p.reads, [23]);
});

// ---------- 화면에 그리지 않는 글(내용이 어디에도 없는 옛 글)과 지운 글
const gone = (from, to = 1e9) => (id) => (id >= from && id <= to ? { body: '', locked: 'gone' } : null);
test('마지막 45개가 그리지 않는 글이면 보일 글이 나올 때까지 저절로 이어 받아요', async (t) => {
  const p = await openRoom(t, { total: 300, opening: true, extra: gone(256) });
  await calm(p);
  assert.equal(p.ids().at(-1), 255);
  assert.ok(p.el.scrollHeight > 600, '넘길 수 있게 채움');
  assert.ok(p.fromEnd() < 1);
  assert.equal(p.asked.length, 2);
});
const flow = async (p, n = 20) => { p.server.hold = false; await p.letAll(); for (let i = 0; i < n; i += 1) await p.rest(20); };
for (const [n, most] of [[400, 5], [860, 9]]) test(`내용 없는 글이 ${n}개 이어지는 오래된 채널도 저절로, ${most}번 안에 열려요`, async (t) => {
  const p = await openRoom(t, { total: n + 40, opening: true, extra: gone(41) });
  await flow(p); await p.rest(REST);
  assert.equal(p.ids().at(-1), 40, '보일 글까지 이어 받음');
  assert.ok(p.el.scrollHeight > 600 && p.fromEnd() < 1, '맨 아래로 열림');
  assert.ok(p.asked.length <= most, `${p.asked.length}번`);
  assert.equal(p.reads.at(-1), n + 40, '마지막 번호까지 읽음');
});
test('보일 글이 없으면 열 번 이어 받고 멈추고, 손을 대면 더 받아요', async (t) => {
  const p = await openRoom(t, { total: 2000, opening: true, extra: gone(21) });
  await flow(p);
  assert.equal(p.asked.length, 11);
  await p.rest(REST);
  assert.equal(p.asked.length, 11, '멈춤');
  for (let i = 0; i < 3; i += 1) { await p.touch(1); await p.touch(0); await p.rest(REST); await flow(p, 12); }
  assert.equal(p.ids().at(-1), 20);
  assert.equal(p.ids()[0], 1);
});
test('새 글 셋 앞이 모두 내용 없는 글인 채널: 톡톡 눌러도 받은 쪽을 또 받지 않아요', async (t) => {
  const p = await openRoom(t, { total: 2400, opening: true, extra: gone(1, 2397) });
  await flow(p);
  for (let i = 0; i < 5; i += 1) { await p.touch(1); await p.touch(0); await p.rest(REST); await flow(p, 12); }
  assert.deepEqual(p.ids(), [2398, 2399, 2400]);
  assert.equal(new Set(p.asked).size, p.asked.length, '같은 쪽을 두 번 받지 않음');
  assert.ok(p.asked.length <= 21, `${p.asked.length}번`);
});
test('지난 글에서 내려가다 내용 없는 글만 이어지면 그 아래 보일 글까지 저절로, 빠짐없이', async (t) => {
  const p = await openRoom(t, { total: 1000, start: 100, extra: gone(151, 900) });
  await toEnd(p);
  assert.equal(p.wrong(), '');
  assert.equal(p.ids().at(-1), 1000);
  assert.ok(p.ids().includes(150) && p.ids().includes(901));
  assert.ok(p.asked.length <= 14, `${p.asked.length}번`);
  assert.equal(p.reads.at(-1), 1000);
});
test('위로 넘기다 그리지 않는 글만 이어지면 보일 글까지 저절로 받아요(읽던 자리는 그대로)', async (t) => {
  const p = await openRoom(t, { total: 900, extra: gone(700, 840) });
  for (let i = 0; i < 10 && p.ids()[0] > 841; i += 1) await p.scroll(40);
  await p.scroll(40);
  const was = p.where(841);
  for (let i = 0; i < 6; i += 1) await p.rest(REST);
  assert.ok(p.ids()[0] < 700, `앞 글이 옴: ${p.ids()[0]}`);
  assert.equal(p.where(841), was);
});
test('마지막 45개가 지운 글이면 "삭제된 메시지" 줄이 그대로 보이고 더 받지 않아요', async (t) => {
  const p = await openRoom(t, { total: 300, opening: true, extra: (id) => (id > 255 ? { body: '', deleted: true } : null) });
  await calm(p);
  assert.equal(p.n(), 40);
  assert.equal(p.asked.length, 1);
  for (let i = 0; i < 4 && p.ids()[0] > 255; i += 1) await p.scroll(20);
  assert.ok(p.ids().includes(255));
});

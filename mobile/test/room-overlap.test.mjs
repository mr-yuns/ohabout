// 글을 통째로 다시 받는 것(맨 아래로·다시 이어짐·열쇠·자리로 가기)과 한쪽에 이어 받는 것이 겹쳐도 글이 빠지거나 겹치거나 차례가 틀리지 않고, 읽던 자리가 튀지 않아요.
// 서버의 답을 붙들어 두고 차례를 바꿔 보내며, 서버의 진짜 목록과 견줘요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { VIEW, openRoom, up } from './support/roomWorld.mjs';

const REST = 260; // 넘기기가 멈춘 것으로 보는 시간(200ms)보다 조금 길게
const deep = async (t, opts) => { const p = await openRoom(t, opts); await up(p, 600); return p; };
/** 답을 모두 보내고, 저절로 이어 받는 것까지 끝나게 */
const calm = async (p) => { p.server.hold = false; for (let i = 0; i < 4; i += 1) { await p.letAll(); await p.rest(REST); } };

for (const last of [false, true]) test(`[맨 아래로]의 답을 기다리는 사이 아래로 더 넘겨도 최신 글이 차례대로, 맨 아래에(이어 받기의 답이 ${last ? '먼저' : '나중에'} 옴)`, async (t) => {
  const p = await deep(t);
  await p.scroll(p.el.scrollHeight - VIEW - 1500);
  p.server.hold = true;
  await p.s.on('.to-bottom', 'onClick'); await p.rest();
  await p.scroll(p.el.scrollTop + 1300);
  assert.equal(p.held.length, 2, '두 요청이 겹침');
  if (last) await p.let(1);
  await calm(p);
  assert.equal(p.wrong(), '');
  assert.equal(p.ids().at(-1), 1500);
  assert.ok(p.fromEnd() < 1);
});

for (const type of ['hello', 'keys']) test(`읽던 자리를 다시 받는 사이(${type}) 아래로 넘기면 넘긴 자리가 그대로이고, 끝 근처면 저절로 이어 받아요`, async (t) => {
  const p = await deep(t);
  await p.scroll(p.el.scrollHeight - VIEW - 3000);
  p.server.hold = true;
  await p.say({ type }); await p.rest();
  await p.scroll(p.el.scrollTop + 2700);
  const was = p.at();
  await calm(p);
  assert.equal(p.at(), was, type);
  assert.equal(p.wrong(), '');
  assert.ok(p.fromEnd() >= VIEW, '아래로 이어 받음');
});

test('다시 받기가 실패하거나 오래 걸려도 아래로 넘기기가 멈추지 않아요', async (t) => {
  const p = await deep(t);
  await p.scroll(p.el.scrollHeight - VIEW - 3000);
  p.server.hold = true;
  await p.say({ type: 'hello' }); await p.rest();
  await p.scroll(1e9);
  const end = p.ids().at(-1), was = p.at();
  assert.match(p.held.at(-1).path, /after=/);
  await p.let(1); // 이어 받기의 답만 옴(다시 받기는 아직)
  assert.ok(p.ids().at(-1) > end, '오래 걸리는 동안에도 이어 받음');
  assert.equal(p.at(), was);
  await p.scroll(1e9);
  const more = p.ids().at(-1);
  await p.let(0, false); // 다시 받기는 끊김
  await calm(p);
  assert.ok(p.ids().at(-1) > more);
  assert.equal(p.wrong(), '');
});

test('이어 받는 사이 다시 이어지면 앞의 답은 버리고, 그 끝에 있으면 다시 받아요', async (t) => {
  const p = await deep(t);
  p.server.hold = true;
  await p.scroll(1e9);
  const was = p.at();
  await p.say({ type: 'hello' }); await p.rest();
  await p.let(1); // 다시 받은 것이 먼저
  await calm(p);
  assert.equal(p.at(), was);
  assert.equal(p.wrong(), '');
  assert.ok(p.fromEnd() >= VIEW);
});

test('원문으로 가는 사이 끊겼다 이어지면, 끊기기 전의 답 뒤에 새 글을 바로 붙이지 않아요', async (t) => {
  const p = await openRoom(t, { extra: (id) => (id === 1490 ? { meta: { replyTo: 700, replyPreview: { id: 700, authorName: '김하나', body: '원문' } } } : null) });
  const to = 1500 - 15; // 덜어 낸 뒤 끝 가까이로 가는 답: 그때의 끝까지 담겨 있어요
  p.server.list.find((m) => m.id === 1490).meta.replyTo = to;
  await up(p, 600);
  await p.event('message.updated', { ...p.server.list.find((m) => m.id === p.seen()[2]), bodyRev: 1, meta: { replyTo: to, replyPreview: { id: to, authorName: '김하나', body: '원문' } } }); await p.rest();
  p.server.hold = true;
  const head = p.s.all('.reply-head')[0];
  assert.ok(head);
  await p.s.run(() => p.s.propsOf(head).onClick({ stopPropagation() {}, preventDefault() {}, currentTarget: head, target: head })); await p.rest();
  assert.match(p.held[0].path, new RegExp(`around=${to}`));
  for (let id = 1501; id <= 1505; id += 1) p.server.list.push(p.mine(id)); // 끊긴 사이
  await p.say({ type: 'hello' }); await p.rest();
  await p.let(0);
  await p.come(1506);
  assert.equal(p.wrong(), '');
  await calm(p);
  for (let i = 0; i < 4; i += 1) { await p.scroll(1e9); await p.rest(REST); }
  assert.equal(p.wrong(), '');
  assert.equal(p.ids().at(-1), 1506);
});

test('[맨 아래로]가 끊겨 실패하면 읽던 자리와 새 글 수가 그대로', async (t) => {
  const p = await deep(t);
  await p.scroll(p.el.scrollHeight - VIEW - 5000);
  await p.come(1501); await p.come(1502);
  const was = p.at();
  p.server.fail = true;
  await p.s.on('.to-bottom', 'onClick'); await p.rest();
  await p.event('message.reactions', { messageId: p.seen()[0], reactions: [{ emoji: '👍', n: 1, users: [5] }] }); await p.rest(REST);
  assert.equal(p.at(), was);
  assert.match(p.bottomButton().textContent, /2/);
  p.server.fail = false;
  await p.s.on('.to-bottom', 'onClick'); await p.rest(REST);
  assert.equal(p.ids().at(-1), 1502);
  assert.ok(p.fromEnd() < 1);
});

for (const where of ['맨 아래', '올려 읽는 중']) test(`다시 이어진 뒤 받기가 실패해도, 그 뒤의 새 글이 빠진 글을 건너뛰고 붙지 않아요: ${where}`, async (t) => {
  const p = await openRoom(t, { total: 700 });
  if (where !== '맨 아래') await p.scroll(p.el.scrollTop - 1500);
  await p.rest(REST);
  const was = p.at();
  for (let id = 701; id <= 705; id += 1) p.server.list.push(p.mine(id)); // 끊긴 사이
  p.server.fail = true;
  await p.say({ type: 'hello' }); await p.rest();
  p.server.fail = false;
  await p.come(706); await p.rest(REST);
  assert.equal(p.wrong(), '');
  if (where !== '맨 아래') assert.equal(p.at(), was);
  else { assert.equal(p.ids().at(-1), 706, '바로 다시 받음'); assert.ok(p.fromEnd() < 1); }
  for (let i = 0; i < 4; i += 1) { await p.scroll(1e9); await p.rest(REST); }
  assert.equal(p.ids().at(-1), 706);
  assert.equal(p.wrong(), '');
});

test('다시 이어진 뒤 받기가 실패해도, 넘겨서 닿으면 끊긴 사이에 고친 글까지 새로 받아요', async (t) => {
  const p = await openRoom(t, { total: 700 });
  await p.scroll(p.el.scrollTop - 1500); await p.rest(REST);
  Object.assign(p.server.list.find((m) => m.id === 690), { body: '고친 글.', bodyRev: 1 }); // 끊긴 사이
  p.server.fail = true;
  await p.say({ type: 'hello' }); await p.rest();
  p.server.fail = false;
  await p.scroll(1e9); await p.rest(REST); await p.rest(REST);
  assert.equal(p.count('고친 글.'), 1);
  assert.equal(p.wrong(), '');
});

for (const how of ['맨 아래로', '이어 받기', '맨 아래를 보다 다시 이어짐']) test(`받는 한 번 사이 새 글이 45개 와도 빠지지 않아요: ${how}`, async (t) => {
  const p = await openRoom(t, { total: 700 });
  if (how !== '맨 아래를 보다 다시 이어짐') await up(p, 200);
  if (how === '이어 받기') { for (let i = 0; i < 4 && p.ids().at(-1) < 660; i += 1) await p.scroll(1e9); await p.scroll(p.el.scrollTop - 2000); }
  p.server.hold = true;
  if (how === '맨 아래로') await p.s.on('.to-bottom', 'onClick');
  else if (how === '이어 받기') await p.scroll(1e9);
  else await p.say({ type: 'hello' });
  await p.rest();
  assert.ok(p.held.length, how);
  for (let i = 1; i <= 45; i += 1) await p.come(700 + i);
  await calm(p);
  for (let i = 0; i < 8 && p.ids().at(-1) !== 745; i += 1) { await p.scroll(1e9); await p.rest(REST); }
  assert.equal(p.wrong(), '', how);
  assert.equal(p.ids().at(-1), 745, how);
});

for (const tall of [100, 200]) test(`스레드: 원글(높이 ${tall})이 보이는 채 앞 답글을 더 받아도 읽던 답글이 제자리에`, async (t) => {
  const p = await openRoom(t, { threadId: 5, base: 10, total: 1300, high: (id) => (id === 5 ? tall : 100) });
  const n = p.n(), id = p.ids()[2];
  p.server.hold = true;
  await p.scroll(tall - 50);
  const was = p.where(id);
  await calm(p);
  assert.ok(p.n() > n);
  assert.equal(p.where(id), was, `원글 높이 ${tall}`);
});
test('스레드: 원글이 화면을 채우면 앞 답글을 더 받아도 원글이 그대로', async (t) => {
  const p = await openRoom(t, { threadId: 5, base: 10, total: 1300, high: (id) => (id === 5 ? 2000 : 100) });
  const n = p.n();
  await p.scroll(100);
  assert.ok(p.n() > n);
  assert.equal(p.at(), 'm-5@-100');
});

test('글 메뉴를 연 채로도 아래로 계속 이어 받아요(위쪽은 닫은 뒤에 덜어 냄)', async (t) => {
  const p = await openRoom(t);
  await up(p, 300);
  const id = p.seen()[2];
  await p.s.run(() => p.s.propsOf(p.rows().find((row) => row.id === `m-${id}`))?.onContextMenu?.({ preventDefault() {}, target: p.el, currentTarget: p.el }));
  await p.rest();
  assert.ok(p.s.all('.sheet').length || p.s.all('[role="dialog"]').length, '메뉴가 열림');
  for (let i = 0; i < 40 && p.ids().at(-1) < 1500; i += 1) { await p.scroll(1e9); await p.rest(20); }
  assert.equal(p.ids().at(-1), 1500);
  assert.equal(p.wrong(), '');
});

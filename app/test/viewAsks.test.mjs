// 메시지 보기 요청을 사람마다 한 번만 묻기(electron/viewAsks.mjs, core/viewAsks.mjs, 시안 35)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ViewAsks } from '../electron/viewAsks.mjs';
import { ConfirmGate } from '../electron/confirmGate.mjs';
import { askPlace, askPeople } from '../core/viewAsks.mjs';
import { viewAskText } from '../electron/dialogText.mjs';
import { setLocale } from '../core/i18n/index.mjs';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const ask = (id, userId = 7, more = {}) => ({ id, userId, name: '가온', email: 'gaon@example.com', kind: 'room', targetId: Number(id.replace(/\D/g, '')), targetName: `방${id}`, ...more });

function setup(list = [], { rooms = {} } = {}) {
  const pending = new Map(list.map((a) => [a.id, a])), said = [], windows = [], pushed = [];
  const asks = new ViewAsks({
    pending: () => [...pending.values()],
    answer: (id, decision) => { said.push([id, decision]); pending.delete(id); },
    confirm: (q) => new Promise((resolve) => {
      windows.push({ ...q, resolve });
      q.signal.addEventListener('abort', () => resolve({ ok: false, dismissed: true }), { once: true });
    }),
    update: (signal, person) => { const w = windows.find((x) => x.signal === signal); if (w) w.person = person; },
    promote: (signal) => { const w = windows.find((x) => x.signal === signal); if (w) w.front = true; return !!w; },
    push: (l) => pushed.push(l),
    roomOf: (id) => rooms[id] || null,
    waitMs: 15,
  });
  const arrive = (a) => { pending.set(a.id, a); asks.add(a); };
  return { asks, pending, said, windows, pushed, arrive };
}

test('한 사람의 요청이 여럿 오면 창은 하나만 떠요', async () => {
  const s = setup();
  for (const id of ['1', '2', '3']) { s.arrive(ask(id)); await tick(2); }
  assert.equal(s.windows.length, 0, '이어서 오는 것을 기다려요');
  await tick(40);
  assert.equal(s.windows.length, 1);
  assert.deepEqual(s.windows[0].person.places.map((p) => p.id), ['1', '2', '3']);
  s.windows[0].resolve({ ok: true, picked: ['1', '2', '3'] });
  await tick();
  assert.deepEqual(s.said, [['1', 'grant'], ['2', 'grant'], ['3', 'grant']]);
  await tick(40);
  assert.equal(s.windows.length, 1);
});

test('뺀 곳은 승인하지 않고 그대로 남겨 둬요. 거절은 보여 준 곳 모두를 거절해요', async () => {
  const s = setup();
  for (const id of ['1', '2', '3']) s.arrive(ask(id));
  await tick(40);
  s.windows[0].resolve({ ok: true, picked: ['1', '3'] });
  await tick(40);
  assert.deepEqual(s.said, [['1', 'grant'], ['3', 'grant']]);
  assert.deepEqual(s.asks.list().map((a) => a.id), ['2']);
  assert.equal(s.windows.length, 1, '뺀 곳을 바로 다시 묻지 않아요');
  const r = setup();
  for (const id of ['1', '2']) r.arrive(ask(id));
  await tick(40);
  r.windows[0].resolve({ ok: false });
  await tick();
  assert.deepEqual(r.said, [['1', 'deny'], ['2', 'deny']]);
});

test('창에 보이지 않은 요청은 승인되지 않아요: 화면이 다른 번호를 보내도, 창이 뜬 뒤 온 것도', async () => {
  const s = setup([ask('9', 8)]);
  s.arrive(ask('1'));
  await tick(40);
  s.arrive(ask('2'));
  s.windows[0].resolve({ ok: true, picked: ['1', '2', '9'] });
  await tick();
  assert.deepEqual(s.said, [['1', 'grant']]);
  await tick(40);
  assert.equal(s.windows.length, 2, '늦게 온 같은 사람의 요청은 이어서 물어요');
  assert.deepEqual(s.windows[1].person.places.map((p) => p.id), ['2']);
});

test('창이 떠 있는 동안 거둬진 요청은 줄에서 빠지고, 모두 거둬지면 창도 닫혀요', async () => {
  const s = setup();
  for (const id of ['1', '2']) s.arrive(ask(id));
  await tick(40);
  s.pending.delete('1');
  s.asks.settle();
  assert.deepEqual(s.windows[0].person.places.map((p) => p.id), ['2']);
  s.pending.delete('2');
  s.asks.settle();
  assert.equal(s.windows[0].signal.aborted, true);
  await tick();
  assert.deepEqual(s.said, []);
});

test('닫기만 하면 답하지 않은 채 남고, 다른 사람의 요청은 목록에서 기다려요', async () => {
  const s = setup();
  s.arrive(ask('1'));
  s.arrive(ask('5', 9, { name: '나래' }));
  await tick(40);
  s.windows[0].resolve({ ok: false, dismissed: true });
  await tick(40);
  assert.deepEqual(s.said, []);
  assert.equal(s.windows.length, 1);
  assert.deepEqual(s.asks.list().map((a) => a.userId), [7, 9]);
});

test('설정에서 [확인]을 누르면 그 사람의 창을 앞에 띄우고, 이미 떠 있으면 앞으로 가져와요', async () => {
  const s = setup([ask('1', 7, { kind: 'space', isDefault: true }), ask('5', 9)]);
  assert.equal(s.asks.show(7), true);
  assert.deepEqual([s.windows[0].person.userId, s.windows[0].force], [7, true]);
  assert.equal(s.asks.show(7), true);
  assert.equal(s.windows[0].front, true);
  assert.equal(s.asks.show(9), true, '다른 사람을 누르면 기다리던 창을 거두고 누른 사람부터');
  await tick();
  assert.deepEqual([s.windows[0].signal.aborted, s.windows.length, s.windows[1].person.userId], [true, 2, 9]);
  assert.deepEqual(s.asks.list().map((a) => a.id), ['1', '5'], '거둔 요청은 목록에 남아요');
  s.windows[1].resolve({ ok: true, picked: ['5'] });
  await tick();
  assert.deepEqual(s.said, [['5', 'grant']]);
  assert.equal(s.asks.show(77), false);
});

test('기본 워크스페이스 요청만 있으면 창을 띄우지 않고 목록에만 둬요. 로그아웃하면 창과 기다리던 것이 사라져요', async () => {
  const s = setup();
  s.arrive(ask('1', 7, { kind: 'space', isDefault: true }));
  await tick(40);
  assert.equal(s.windows.length, 0);
  assert.equal(s.asks.list().length, 1);
  s.arrive(ask('2'));
  s.asks.clear();
  await tick(40);
  assert.equal(s.windows.length, 0);
  assert.deepEqual(s.pushed.at(-1), []);
});

test('있는 곳의 이름: 다이렉트 메시지는 상대 이름, 서버가 보낸 이름은 다듬어요', () => {
  assert.deepEqual(askPlace({ kind: 'room', targetId: 1, targetName: '다이렉트 메시지' }, { dm: true, title: '가온' }), { target: '가온', kind: 'dm' });
  assert.deepEqual(askPlace({ kind: 'room', targetId: 1, targetName: '다이렉트 메시지' }, null), { target: '', kind: 'dm' });
  assert.deepEqual(askPlace({ kind: 'room', targetId: 1, targetName: '배포' }, null), { target: '배포', kind: 'room' });
  assert.deepEqual(askPlace({ kind: 'space', targetId: 1, targetName: '기획' }), { target: '기획', kind: 'space' });
  const s = setup([ask('1', 7, { name: '다\u202e솜', targetName: '배\u202e포'.padEnd(200, '가') })]);
  const [row] = s.asks.list();
  assert.ok(!JSON.stringify(row).includes('\u202e') && row.target.length <= 80);
  assert.ok(!('fingerprint' in row), '열쇠에 관한 값은 화면에 넘기지 않아요');
  assert.deepEqual(askPeople([ask('1'), ask('5', 9), ask('2')]).map((p) => [p.userId, p.places.length]), [[7, 2], [9, 1]]);
});

test('확인 창 문지기: 고른 곳은 물었던 곳 안에서만 받고, 하나도 고르지 않은 승인은 닫은 것으로 봐요', async () => {
  const main = { sent: [], isDestroyed: () => false, send(channel, payload) { this.sent.push({ channel, payload }); } };
  let n = 0;
  const gate = new ConfirmGate({ newId: () => `id-${n += 1}` });
  gate.bind(main);
  gate.markReady(main);
  const person = { userId: 7, name: '가온', email: '', places: [{ id: '1', name: '배포', kind: 'room' }, { id: '2', name: '기획', kind: 'room' }] };
  const { signal } = new AbortController();
  const one = gate.ask({ message: '?', dismissable: true, signal, person });
  assert.deepEqual(main.sent.at(-1).payload.person, person);
  gate.update(signal, { ...person, places: person.places.slice(1) });
  assert.deepEqual([main.sent.at(-1).channel, main.sent.at(-1).payload.person.places.length], ['ui:confirm', 1]);
  gate.answer(main, { id: 'id-1', ok: true, picked: ['1', '2', '3', 4, null] });
  assert.deepEqual((await one).picked, ['2']);
  const two = gate.ask({ message: '?', dismissable: true, person });
  gate.answer(main, { id: 'id-2', ok: true });
  assert.deepEqual(await two, { ok: false, checked: false, dismissed: true, picked: [] });
});

test('글: 질문 한 줄. 비밀번호나 기기를 바꿨다는 말과 사용법은 없어요(D-20·D-24)', () => {
  const person = (places, name = '가온') => ({ userId: 7, name, email: '', places });
  const rooms = (n) => Array.from({ length: n }, (_, i) => ({ id: String(i), target: `방${i}`, kind: 'room' }));
  const dm = [{ id: '1', target: '가온', kind: 'dm' }];
  setLocale('ko');
  assert.equal(viewAskText(person(rooms(8))), '가온 님이 함께 있는 8곳의 이전 메시지를 볼 수 있게 할까요?');
  assert.equal(viewAskText(person(rooms(1))), '가온 님이 ‘방0’의 이전 메시지를 볼 수 있게 할까요?');
  assert.equal(viewAskText(person(dm)), '가온 님이 이전 다이렉트 메시지를 볼 수 있게 할까요?');
  assert.equal(viewAskText(person([{ id: '1', target: '', kind: 'room' }], '')), '이름을 알 수 없는 사람이 이전 메시지를 볼 수 있게 할까요?');
  setLocale('en');
  assert.equal(viewAskText(person(rooms(8))), 'Let 가온 see earlier messages in 8 places you share?');
  assert.equal(viewAskText(person(dm)), 'Let 가온 see earlier direct messages?');
  setLocale('ko');
  for (const lang of ['ko', 'en']) {
    const src = readFileSync(new URL(`../core/i18n/${lang}/settings.mjs`, import.meta.url), 'utf8');
    const part = src.slice(src.indexOf('  keyAsks: {'), src.indexOf('  connections: {'));
    assert.doesNotMatch(part, /비밀번호|기기|password|device/i);
  }
});

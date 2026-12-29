// 설정 › 봇(PA7-09·17): 적던 별칭·기억이 말없이 사라지지 않고, 끊긴 채 고친 기억은 이어지면 저절로 올라가요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, phone, quietRoom } from './support/screen.mjs';

const { BotAliasPage, BotPage } = await load('ui/Me.jsx');
const { BotMemoryPage } = await load('ui/BotMemory.jsx');
const { leaveThen } = await load('ui/leaveThen.js'); // 앱에서는 뒤로 단추·끌기가 모두 이것을 거쳐요(Nav.jsx)
const user = { id: 1, name: '김하늘', features: { personalBot: true } };
const line = (id, text) => ({ id, text, by: 'bot', at: '2026-12-20T00:00:00Z' });
const memoryRoom = (lines) => {
  const on = {};
  const calls = [];
  return { ...quietRoom({ api: async () => ({}) }), calls, send: (x) => on.botMemory?.(x), on: (k, fn) => { on[k] = fn; }, off() {},
    botMemory: async () => ({ lines, offline: true, pending: true }), botMemoryEdit: async (r) => { calls.push(r); return { lines: r.op === 'remove' ? lines.filter((l) => l.id !== r.id) : lines, pending: true }; } };
};

test('PA7-09 별칭을 적다가 뒤로 가면 묻고, 닫지 않으면 적던 글이 그대로다', async (t) => {
  const page = await phone(t);
  let left = 0;
  await page.open(BotAliasPage, { room: { ...quietRoom({ api: async () => ({ bot: { alias: '', defaultName: '하늘봇' } }) }) }, user, toast() {}, onBack: () => leaveThen(() => { left += 1; }) });
  await page.settle();
  await page.type('input', '하늘');
  await page.press(/^뒤로$/);
  assert.equal(left, 0);
  assert.match(page.text(), /닫으면 입력한 내용이 사라져요/);
  await page.press(/^취소$/);
  assert.equal(page.all('input')[0].value, '하늘');
});

test('DP-103 바꿀 수 있는 별칭과 봇 기억이 첫 묶음이고, 설치하지 않은 에이전트는 한 줄로 접힌다', async (t) => {
  const page = await phone(t);
  const platforms = [{ id: 'claude', state: 'ok', version: '2.1' }, { id: 'codex', state: 'missing' }, { id: 'grok', state: 'missing' }];
  const api = async (method, path) => (path === '/api/me/settings' ? { settings: { botIsolation: { value: { platforms } } } } : path === '/api/me/bot' ? { bot: { alias: '하늘' } } : { days7: 0, days30: 0, people: [], rooms: [] });
  await page.open(BotPage, { room: quietRoom({ api }), user: { ...user, features: { personalBot: true, sealed: true } }, toast() {}, onBack() {}, onMemory() {}, onAlias() {} });
  await page.settle();
  assert.deepEqual(page.all('.section')[0].querySelectorAll('.nav-title').map((x) => x.textContent), ['별칭', '봇 기억']);
  assert.match(page.text(), /설치되지 않은 에이전트 2개/);
  assert.doesNotMatch(page.text(), /부르지 않았어요/, '0회와 같은 말을 되풀이하지 않아요');
});

const rows = (page) => page.all('.bot-memory-row');
const openLine = (page, n) => page.on(rows(page)[n], 'onClick');

test('DP-104 봇 기억: 줄에는 글만 있고, 누르면 시트에서 고치거나 삭제하며, 여러 줄로 적어도 한 줄로 저장한다', async (t) => {
  const page = await phone(t);
  const room = memoryRoom([line('a', '점심은 김밥'), line('b', '금요일 배포')]);
  await page.open(BotMemoryPage, { room, roomId: 3, title: '점심방', toast() {}, onBack() {} });
  await page.settle();
  assert.doesNotMatch(page.text(), /서버에 닿지|올려요/);
  assert.equal(rows(page).length, 2);
  assert.equal(rows(page)[0].querySelectorAll('button').length, 0);
  await openLine(page, 0);
  assert.equal(page.propsOf(page.all('textarea')[0]).value, '점심은 김밥');
  await page.type('textarea', '점심은\n분식');
  await page.press(/^저장$/);
  assert.deepEqual(room.calls[0], { roomId: 3, op: 'edit', id: 'a', text: '점심은 분식' });
  await page.settle();
  await openLine(page, 1);
  await page.on(page.all('.sheet-actions')[0].querySelectorAll('button')[0], 'onClick');
  assert.deepEqual([room.calls[1].op, room.calls[1].id], ['remove', 'b']);
});

test('PA7-09 고치던 줄이 다른 기기에서 지워지면 적던 글은 새 줄로 남는다', async (t) => {
  const page = await phone(t);
  const room = memoryRoom([line('a', '점심은 김밥')]);
  await page.open(BotMemoryPage, { room, roomId: 3, title: '점심방', toast() {}, onBack() {} });
  await page.settle();
  await openLine(page, 0);
  await page.type('textarea', '점심은 분식');
  await page.run(() => room.send({ roomId: 3, lines: [] }));
  assert.equal(page.propsOf(page.all('textarea')[0]).value, '점심은 분식');
  await page.press(/^저장$/);
  assert.deepEqual([room.calls[0].op, room.calls[0].text], ['add', '점심은 분식']);
});

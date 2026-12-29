// 새 글에 밀려 안 보이는 게임이 내 차례일 때 입력칸 바로 위에 뜨는 한 줄(components/GameTurnBar.jsx, lib/games.js myTurnGames). Mac·폰이 같이 써요.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React, { act, useRef } from 'react';
import { mountMini } from './support/miniDom.mjs';

const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const load = (p) => server.ssrLoadModule(p);
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const props = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps$'))];

const at = (sec) => new Date(Date.UTC(2026, 11, 24, 0, 0, sec)).toISOString();
const dice = (id, over = {}) => ({ id, roomId: 1, v: 3, type: 'dice', status: 'running', players: [{ userId: 1 }, { userId: 2 }], startPlayers: [1, 2], waiting: [1], deadline: at(id), state: { rolls: {} }, ...over });
const row = (messageId, over = {}) => ({ type: 'game', gameType: 'dice', roomId: 1, messageId, deadline: at(messageId), ...over });

test('내 차례인 게임: 이 대화의 것만, 급한 것부터. 받은 글과 화면의 새 상태가 서버 목록보다 먼저예요', async () => {
  const { myTurnGames, putGame, resetGames } = await load('/src/lib/games.js');
  resetGames();
  const ids = (sources) => myTurnGames(1, 1, sources).map((g) => g.id);
  assert.deepEqual(ids({ listed: [row(9), row(4), row(5, { roomId: 2 })] }), [4, 9], '불러오지 않은 옛 글의 게임도 서버 목록으로 알아요');
  const messages = [{ id: 4, game: dice(4, { waiting: [2] }) }, { id: 6, game: dice(6) }, { id: 7, deleted: true, game: dice(7) }];
  assert.deepEqual(ids({ listed: [row(9), row(4)], messages }), [6, 9], '이미 끝낸 차례는 빼고, 새로 온 차례는 더하고, 지운 글은 세지 않아요');
  putGame(dice(6, { v: 4, waiting: [2] }));
  assert.deepEqual(ids({ messages }), [], '화면이 받은 새 상태가 앞서요');
  putGame(dice(6, { v: 5, status: 'cancelled', waiting: [] }));
  assert.deepEqual(ids({ listed: [row(6)] }), [], '취소된 판');
  assert.deepEqual(ids({ listed: undefined, messages: undefined }), []);
  resetGames();
});

test('대화를 나가면(다른 기기에서 나간 것도) 그 방 게임의 기억을 비우고, 그 뒤의 게임은 그대로 알려요', async () => {
  const { forgetLeft, myTurnGames, peekGame, putGame, putPrivate, resetGames, turnCards } = await load('/src/lib/games.js');
  resetGames();
  const ids = (roomId, sources) => myTurnGames(roomId, 1, sources).map((g) => g.id);
  for (const g of [dice(4), dice(6), dice(8, { roomId: 2 })]) putGame(g);
  putPrivate(4, { v: 3, view: { word: '비밀' }, secrets: {} });
  turnCards.set(4, { title: '커피 살 사람', roomId: 1, spots: new Map() });
  assert.deepEqual(ids(1), [4, 6]);
  forgetLeft({ type: 'room.cleared', roomId: 1, fromId: 5 }, 1);
  assert.deepEqual(ids(1, { listed: [row(4)], messages: [{ id: 4, game: dice(4) }] }), [6], '나가기 전 글의 게임은 옛 목록이나 화면에 남아 있어도 치지 않아요');
  assert.deepEqual([peekGame(4), turnCards.has(4)], [null, false], '제목과 상태도 메모리에 남기지 않아요');
  assert.deepEqual(ids(2), [8], '다른 대화는 그대로');
  forgetLeft({ type: 'event', roomId: 2, event: 'member.changed', data: { left: 9 } }, 1);
  assert.deepEqual(ids(2), [8], '다른 사람이 나간 것은 내 일이 아니에요');
  for (const msg of [{ type: 'room.accessLost', roomId: 2 }, { type: 'event', roomId: 2, event: 'room.deleted', data: {} }, { type: 'event', roomId: 2, event: 'member.changed', data: { left: 1 } }]) {
    putGame(dice(8, { roomId: 2 }));
    forgetLeft(msg, 1);
    assert.deepEqual(ids(2), [], msg.event || msg.type);
  }
  resetGames();
});

test('끊긴 사이에 끝난 게임: 다시 받은 내 차례 목록에 없고 화면의 글에도 없으면 치지 않아요. 진짜 내 차례는 사라지지 않아요', async () => {
  const { myTurnGames, putGame, readTurn, resetGames } = await load('/src/lib/games.js');
  resetGames();
  const ids = (turn, messages) => myTurnGames(1, 1, { listed: turn?.games, listedAt: turn?.gamesAt, messages }).map((g) => g.id);
  putGame(dice(4));
  assert.deepEqual(ids(null), [4], '목록이 오기 전');
  await assert.rejects(readTurn(async () => { throw new Error('offline'); }), /offline/);
  assert.deepEqual(ids(null), [4], '목록을 받지 못했을 때');
  assert.deepEqual(ids(await readTurn(async () => ({ decisions: [] }))), [4], '게임을 모르는 서버');
  const before = await readTurn(async () => { putGame(dice(6)); return { games: [row(4)] }; });
  assert.deepEqual(ids(before), [4, 6], '목록을 묻는 사이에 온 새 차례는 목록에 없어도 내 차례');
  const after = await readTurn(async () => ({ games: [row(6)] }));
  assert.deepEqual(ids(after, [{ id: 50 }]), [6], '끊긴 사이에 끝난 게임');
  assert.deepEqual(ids(after, [{ id: 4, game: dice(4) }]), [4, 6], '화면의 글에 있으면 글의 상태를 따라요');
  putGame(dice(6, { v: 4, waiting: [2] }));
  assert.deepEqual(ids(after), [], '목록보다 나중에 온 상태가 앞서요');
  assert.deepEqual(ids(await readTurn(async () => ({ games: [row(6)] }))), [6], '끊긴 사이에 다시 내 차례가 된 게임');
  resetGames();
});

test('입력칸 위 한 줄: 카드가 보이면 없고, 밀려나면 가장 급한 하나와 나머지 수만. 누르면 그 카드로 가요', async (t) => {
  const { GameTurnBar, useTurnCard } = await load('/src/components/GameTurnBar.jsx');
  const { resetGames } = await load('/src/lib/games.js');
  resetGames();
  const watchers = new Map();
  const before = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class { constructor(fn) { this.fn = fn; } observe(el) { watchers.set(el, this.fn); } disconnect() {} };
  t.after(() => { globalThis.IntersectionObserver = before; resetGames(); });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const m = await mountMini(t, act);
  const went = [];
  function Card({ id, title }) { const ref = useRef(null); useTurnCard(ref, { id, title, on: true }); return React.createElement('i', { ref, 'data-card': id }); }
  const messages = [{ id: 4, game: dice(4) }, { id: 6, game: dice(6) }];
  const draw = (cards = [4, 6]) => m.render(React.createElement('div', null, cards.map((id) => React.createElement(Card, { key: id, id, title: id === 4 ? '커피 살 사람' : '' })),
    React.createElement(GameTurnBar, { roomId: 1, meId: 1, messages, onGo: (id) => went.push(id) })));
  await draw();
  await act(async () => t.mock.timers.tick(500));
  const bar = () => m.container.querySelector('.game-turn-bar');
  const see = (id, ratio, height = 100) => act(async () => watchers.get(m.container.querySelectorAll('i').find((el) => el.getAttribute('data-card') === String(id)))([{ isIntersecting: ratio > 0, intersectionRatio: ratio, intersectionRect: { height: height * ratio } }]));
  assert.equal(bar(), null, '카드가 보이는 동안에는 없어요');
  assert.equal(m.container.querySelectorAll('[role="status"]').length, 1, '화면 읽기가 알아채게 자리는 늘 있어요');
  await see(6, 0);
  assert.match(bar().textContent, /^주사위 · 내 차례예요보기$/);
  await see(4, 0.1);
  assert.match(bar().textContent, /^커피 살 사람 외 1개 · 내 차례예요/, '마감이 가장 가까운 것 하나와 나머지 수');
  await act(async () => props(bar()).onClick());
  assert.deepEqual(went, [4]);
  await see(4, 0.2, 1000);
  assert.match(bar().textContent, /^주사위 · /, '화면보다 긴 카드는 몫이 작아도 넉넉히 보이면 보이는 것');
  await see(6, 1);
  assert.equal(bar(), null);
  await draw([]); // 목록이 카드를 걷어 가도(멀리 올려 보는 중) 제목은 남아요
  assert.match(bar().textContent, /^커피 살 사람 외 1개/);
});

test('두 앱의 대화 화면: 글을 쓸 수 있고 고르는 중이 아닐 때만 입력칸 바로 위에 두고, 스레드에는 두지 않아요', () => {
  assert.match(read('src/components/Room.jsx'), /\{canPost && !pick && <GameTurnBar [^\n]*\n[^\n]*\n\s*\{canPost && <div [^\n]*<Composer /);
  assert.match(read('../mobile/src/ui/RoomScreen.jsx'), /\{!threadId && !pick && !messageChange \? <GameTurnBar [^\n]*\n[^\n]*\n\s*<Composer/);
  for (const p of ['src/components/ThreadPanel.jsx']) assert.doesNotMatch(read(p), /GameTurnBar/);
});

test('두 앱 모두 나간 대화를 잊고, 내 차례 목록을 물은 때를 함께 알려요', () => {
  for (const p of ['src/App.jsx', '../mobile/src/ui/MobileApp.jsx']) {
    const src = read(p);
    assert.match(src, /readsHeard\(ms?g?\);[^\n]*\n\s*forgetLeft\(ms?g?, /, p);
    assert.doesNotMatch(src, /(?<!readTurn\(\(\) => (?:room\.)?)api\('GET', '\/api\/my-turn'\)/, `${p}: 목록은 readTurn 으로만 받아요`);
  }
  assert.match(read('src/App.jsx'), /turnGames=\{turn\?\.games\} turnGamesAt=\{turn\?\.gamesAt\}/);
  assert.match(read('src/components/Room.jsx'), /<GameTurnBar [^\n]*listedAt=\{turnGamesAt\}/);
  assert.match(read('../mobile/src/ui/RoomScreen.jsx'), /<GameTurnBar [^\n]*listedAt=\{turn\?\.gamesAt\}/);
});

// 게임 규칙 모듈의 안내 문구(설정·행동 문제)와 게임 이름 오류도 요청의 언어(Content-Language)를 따르는지 봅니다.
// 헤더가 없으면 한국어(예전 앱·옛 글과 같음), en 이면 영어. code 는 그대로예요.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appClient, PROTO_HEADER } from './support/client.js';
import { createRoomServer } from '../src/server.js';
import { newSalt } from '../src/games/index.mjs';

let srv, base, lang;
const T = {};
const ID = {};
const raw = async (method, path, body, token) => {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...PROTO_HEADER, ...(lang === undefined ? {} : { 'Content-Language': lang }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body == null ? undefined : JSON.stringify(body),
  });
  return { status: res.status, ...(await res.json()) };
};
const call = appClient(raw);
// 앱(잠그기 계층)이 먼저 거르지 않게, 앱을 거치지 않은 요청으로 서버가 설정을 거절하게 합니다.
const sendGame = (token, game) => raw('POST', `/api/rooms/${T.room}/messages`, { kind: 'chat', body: `v1.${'A'.repeat(16)}.${'A'.repeat(32)}`, keyVersion: 1, meta: { game } }, token);
const withLang = async (header, fn) => { lang = header; try { return await fn(); } finally { lang = undefined; } };
const messageOf = async (header, fn) => (await withLang(header, fn)).error;

before(async () => {
  srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com', dbPath: join(mkdtempSync(join(tmpdir(), 'ohabout-gamesloc-')), 'room.db') });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  await call('POST', '/api/signup', { email: 'plan@example.com', name: '정기획', password: 'password-test-1' });
  await call('POST', '/api/signup', { email: 'back@example.com', name: '윤백엔드', password: 'password-test-2' });
  T.plan = (await call('POST', '/api/login', { email: 'plan@example.com', password: 'password-test-1' })).token;
  for (const u of (await call('GET', '/api/admin/users', null, T.plan)).users.filter((x) => x.status === 'pending')) {
    if (u.email === 'back@example.com') await call('POST', `/api/admin/users/${u.id}`, { status: 'active', orgAdmin: true }, T.plan);
  }
  T.back = (await call('POST', '/api/login', { email: 'back@example.com', password: 'password-test-2' })).token;
  for (const u of (await call('GET', '/api/users?q=', null, T.plan)).users) ID[u.email.split('@')[0]] = u.id;
  T.room = (await call('POST', '/api/rooms', { title: '게임 언어', visibility: 'private', invite: [{ userId: ID.back }] }, T.plan)).room.id;
});
after(async () => { await srv.close(); srv.db.close(); });

test('설정 문제(configProblem): 헤더가 없으면 한국어 그대로, en 이면 영어(code 는 그대로)', async () => {
  const bad = { type: 'dice', config: { count: 9 } };
  const ko = (await sendGame(T.plan, bad)).error;
  assert.deepEqual([ko.code, ko.message], ['bad_game', '주사위는 1~3개로 정해 주세요.']);
  const en = await messageOf('en', () => sendGame(T.plan, bad));
  assert.deepEqual([en.code, en.message], ['bad_game', 'Choose 1 to 3 dice.']);
  const fr = await messageOf('fr', () => sendGame(T.plan, bad));
  assert.equal(fr.message, '주사위는 1~3개로 정해 주세요.', '없는 언어는 한국어');
});

test('게임 이름이 든 오류: 한국어는 받침에 맞는 은/는(오목은·돌림판은), 영어는 영어 이름', async () => {
  const card = { type: 'omok', players: [ID.plan] };
  const ko = (await sendGame(T.plan, card)).error;
  assert.deepEqual([ko.code, ko.message], ['bad_game', '오목은 모집 카드로 올려 각자 [참가]한 뒤 시작해요.']);
  const en = await messageOf('en', () => sendGame(T.plan, card));
  assert.equal(en.message, 'Omok is posted as a sign-up card, and starts once everyone joins with [Join].');
  const many = { type: 'dice', players: Array.from({ length: 11 }, (_, i) => i + 1) };
  assert.equal((await sendGame(T.plan, many)).error.message, '주사위는 1~10명이 할 수 있어요.');
  assert.equal((await messageOf('en', () => sendGame(T.plan, many))).message, 'Dice can be played by 1 to 10 players.');
  const wheelOnly = { type: 'omok', referee: 7 };
  assert.equal((await sendGame(T.plan, wheelOnly)).error.message, '오목에는 심판이 없어요.');
  assert.equal((await messageOf('en', () => sendGame(T.plan, wheelOnly))).message, 'Omok has no referee.');
});

test('행동 문제(moveProblem): 같은 거절이 요청의 언어로', async () => {
  const card = (await call('POST', `/api/rooms/${T.room}/messages`, { kind: 'chat', body: '', game: { type: 'wheel', labels: ['a', 'b'], config: { count: 2, anyone: false }, salt: newSalt() } }, T.plan)).messages[0];
  const move = () => raw('POST', `/api/rooms/${T.room}/games/${card.id}/move`, { turnSeq: card.game.turnSeq, kind: 'spin' }, T.back);
  const ko = (await move()).error;
  assert.deepEqual([ko.code, ko.message], ['bad_move', '돌림판을 올린 사람만 다시 돌릴 수 있어요.']);
  const en = await messageOf('en', move);
  assert.deepEqual([en.code, en.message], ['bad_move', 'Only the person who posted the wheel can spin again.']);
  // 행동 모양이 틀리면 모듈 공통 안내
  const kind = () => raw('POST', `/api/rooms/${T.room}/games/${card.id}/move`, { turnSeq: card.game.turnSeq, kind: 'zz' }, T.plan);
  assert.equal((await kind()).error.message, '할 수 없는 행동이에요.');
  assert.equal((await messageOf('en', kind)).message, "You can't do that.");
});

// 대화방 게임 2단계 '바로 결정'(돌림판·제비뽑기·가위바위보·주사위)의 서버 흐름:
// 만들기 → (참가) → 진행 → 끝 → 공개된 씨앗으로 다시 계산(공정성 확인됨), 비밀(낸 손·내 제비)이 남에게·글 이벤트에 가지 않음, 1:1 허용.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { appClient } from './support/client.js';
import { createRoomServer } from '../src/server.js';
import { verifyFairness, seedHashOf, newSalt } from '../src/games/index.mjs';

let srv, base;
const T = {};
const ID = {};
const call = appClient(rawCall);
async function rawCall(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json()) };
}
const ws = (token) => new Promise((resolve) => {
  const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
  s.events = [];
  s.on('message', (raw) => {
    const m = JSON.parse(raw);
    s.events.push(m);
    if (m.type === 'hello') resolve(s);
  });
  s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: 3 })));
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com', dbPath: join(mkdtempSync(join(tmpdir(), 'ohabout-quick-')), 'room.db') });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  await call('POST', '/api/signup', { email: 'plan@example.com', name: '정기획', password: 'password-test-1' });
  for (const [email, name] of [['back@example.com', '윤백엔드'], ['pub@example.com', '한퍼블']]) await call('POST', '/api/signup', { email, name, password: 'password-test-2' });
  T.plan = (await call('POST', '/api/login', { email: 'plan@example.com', password: 'password-test-1' })).token;
  // 가입 승인은 games.test.js 와 같은 길(회사 관리자를 세우고 그 관리자가 승인)
  for (const u of (await call('GET', '/api/admin/users', null, T.plan)).users.filter((u) => u.status === 'pending')) {
    if (u.email === 'back@example.com') await call('POST', `/api/admin/users/${u.id}`, { status: 'active', orgAdmin: true }, T.plan);
  }
  for (const k of ['back', 'pub']) T[k] = (await call('POST', '/api/login', { email: `${k}@example.com`, password: 'password-test-2' })).token;
  const pub = (await call('GET', '/api/admin/users', null, T.plan)).users.find((u) => u.email === 'pub@example.com');
  await rawCall('PATCH', `/api/org/users/${pub.id}`, { status: 'active', spaceKeys: [] }, T.back);
  T.pub = (await call('POST', '/api/login', { email: 'pub@example.com', password: 'password-test-2' })).token;
  for (const u of (await call('GET', '/api/users?q=', null, T.plan)).users) ID[u.email.split('@')[0]] = u.id;
  T.room = (await call('POST', '/api/rooms', { title: '바로 결정', visibility: 'private', invite: [{ userId: ID.back }, { userId: ID.pub }] }, T.plan)).room.id;
});
after(() => srv.close?.());

const R = (room = T.room) => `/api/rooms/${room}`;
const open = (token, game, room) => call('POST', `${R(room)}/messages`, { kind: 'chat', body: '', game }, token);
const act = (token, gid, path, body = {}) => call('POST', `${R()}/games/${gid}/${path}`, body, token);
const look = (token, gid) => call('GET', `${R()}/games/${gid}`, null, token);

test('돌림판: 올리자마자 서버가 1회차를 뽑고(올린 사람이 돌린 사람), 다른 구성원이 다시 돌림, 항목 글자는 서버에 없음, 끝나면 확인됨', async () => {
  const made = await open(T.plan, { type: 'wheel', title: '점심', labels: ['김밥', '라멘', '샐러드'], config: { count: 3 }, salt: newSalt() });
  const m = made.messages[0];
  assert.deepEqual(m.meta.game, { type: 'wheel', title: '점심', labels: ['김밥', '라멘', '샐러드'] });
  assert.equal(m.body, '🎡 돌림판: 점심 / 김밥 · 라멘 · 샐러드');
  assert.equal(m.game.status, 'running');
  assert.deepEqual(m.game.players.map((p) => p.userId), [ID.plan]);
  assert.equal(m.game.state.rounds.length, 1);
  assert.equal(m.game.state.rounds[0].by, ID.plan);
  assert.deepEqual(m.game.waiting, []);
  assert.ok(!JSON.stringify(srv.db.prepare('SELECT * FROM games WHERE message_id = ?').get(m.id)).includes('김밥'));
  assert.ok(!srv.db.prepare('SELECT meta FROM messages WHERE id = ?').get(m.id).meta.includes('김밥'));
  // salt 가 없으면 서버가 막음(앱을 거치지 않은 요청)
  // 앱(잠그기 계층)은 이제 씨앗 약속을 받은 뒤 늘 salt 를 붙이므로, 잠근 요청에서 salt 를 빼고 서버로 바로 보내요
  const sealed = await call.content(T.plan).seal('POST', `${R()}/messages`, { kind: 'chat', body: '', game: { type: 'wheel', labels: ['a', 'b'], config: { count: 2 } } });
  assert.equal((await rawCall('POST', `${R()}/messages`, { ...sealed, meta: { ...sealed.meta, game: { ...sealed.meta.game, salt: undefined } } }, T.plan)).error.code, 'bad_salt');
  // 다른 구성원이 다시 돌리기(누구나 다시 돌리기 기본 켜짐). 돌릴 때마다 차례 번호가 올라 겹쳐 누른 두 번째는 409
  const g1 = m.game;
  const second = (await act(T.back, m.id, 'move', { turnSeq: g1.turnSeq, kind: 'spin' })).game;
  assert.equal(second.state.rounds.length, 2);
  assert.equal(second.state.rounds[1].by, ID.back);
  assert.equal((await act(T.pub, m.id, 'move', { turnSeq: g1.turnSeq, kind: 'spin' })).error.code, 'stale_turn');
  let g = second;
  for (const t of [T.pub, T.plan, T.back]) g = (await act(t, m.id, 'move', { turnSeq: g.turnSeq, kind: 'spin' })).game;
  assert.equal(g.status, 'ended', '5회차면 끝');
  assert.equal(g.result.rounds, 5);
  assert.equal(seedHashOf(g.seed), g.seedHash);
  assert.equal(verifyFairness(g).status, 'verified');
  // 마감(다시 돌리기 1분)이 지나면 마지막 회차로 끝
  const w2 = (await open(T.back, { type: 'wheel', labels: ['a', 'b'], config: { count: 2, anyone: false }, salt: newSalt() })).messages[0];
  assert.equal((await act(T.plan, w2.id, 'move', { turnSeq: w2.game.turnSeq, kind: 'spin' })).error.code, 'bad_move', '누구나 다시 돌리기를 끄면 올린 사람만');
  srv.db.prepare('UPDATE games SET deadline_at = ? WHERE message_id = ?').run(new Date(Date.now() + 80).toISOString(), w2.id);
  srv.restoreGameTimers();
  await wait(300);
  const done = (await look(T.pub, w2.id)).game;
  assert.equal(done.status, 'ended');
  assert.equal(done.result.rounds, 1);
  assert.equal(verifyFairness(done).status, 'verified');
});

test('가위바위보: 낸 손은 공개 전까지 서버만(본인 game.private 만), 모두 내면 한꺼번에 공개, 진 한 사람', async () => {
  const sPlan = await ws(T.plan);
  const sPub = await ws(T.pub);
  // 가위바위보는 동의 없이 바로 시작할 수 없게 바뀌었어요(안 낸 사람이 지므로): 참가자를 정한 요청은 막히고, 모집 → [참가] → [시작]으로 열어요.
  assert.equal((await open(T.plan, { type: 'rps', title: '설거지', config: { target: 'lose' }, players: [ID.plan, ID.back, ID.pub], salt: newSalt() })).error.code, 'bad_game');
  const card = (await open(T.plan, { type: 'rps', title: '설거지', config: { target: 'lose' } })).messages[0];
  await act(T.back, card.id, 'join');
  await act(T.pub, card.id, 'join');
  const m = { id: card.id, game: (await act(T.plan, card.id, 'start', { salt: newSalt() })).game };
  assert.equal(m.game.phase, 'throw-1');
  let g = m.game;
  const hands = { plan: 'rock', back: 'rock', pub: 'scissors' };
  g = (await act(T.plan, m.id, 'move', { turnSeq: g.turnSeq, kind: 'throw', data: { hand: hands.plan } })).game;
  const mine = await look(T.plan, m.id);
  assert.deepEqual(mine.mine.view, { hand: 'rock' });
  assert.deepEqual((await look(T.back, m.id)).mine, { view: null, secrets: {} }, '남의 손은 안 보임');
  assert.ok(!JSON.stringify(mine.game).includes('rock'), '공개 상태에 낸 값이 없음');
  assert.ok(!JSON.stringify((await call('GET', R(), null, T.pub)).messages).includes('rock'));
  await wait(60);
  for (const e of sPub.events) if (e.event === 'game.updated' || e.event === 'game.private' || e.event?.startsWith('message.')) assert.ok(!JSON.stringify(e).includes('rock'), e.event);
  assert.ok(sPlan.events.some((e) => e.event === 'game.private' && e.data.view?.hand === 'rock'));
  g = (await act(T.back, m.id, 'move', { turnSeq: g.turnSeq, kind: 'throw', data: { hand: hands.back } })).game;
  g = (await act(T.pub, m.id, 'move', { turnSeq: g.turnSeq, kind: 'throw', data: { hand: hands.pub } })).game;
  // 바위 둘·가위 하나 → 바위가 이김, 진 한 사람 = 가위를 낸 한퍼블
  assert.equal(g.status, 'ended');
  assert.deepEqual(g.result, { userId: ID.pub, target: 'lose', round: 1 });
  assert.deepEqual(g.state.rounds[0].hands, { [ID.plan]: 'rock', [ID.back]: 'rock', [ID.pub]: 'scissors' });
  assert.equal(verifyFairness(g).status, 'verified');
  sPlan.close();
  sPub.close();
});

test('제비뽑기: 모두 뽑은 뒤 공개면 뽑은 사람만 자기 제비, 섞은 순서(hidden)는 아무에게도 가지 않음, 마감 자동', async () => {
  const m = (await open(T.pub, { type: 'lots', title: '발표', prizes: ['발표'], config: { wins: 1, reveal: 'end' }, players: [ID.plan, ID.back, ID.pub], salt: newSalt() })).messages[0];
  assert.deepEqual(m.meta.game, { type: 'lots', title: '발표', prizes: ['발표'] });
  assert.ok(!JSON.stringify(m.game).includes('deck'));
  const g = (await act(T.back, m.id, 'move', { turnSeq: m.game.turnSeq, kind: 'draw' })).game;
  assert.equal(g.state.picks[String(ID.back)].ticket, undefined);
  const backMine = (await look(T.back, m.id)).mine;
  assert.equal(typeof backMine.view.ticket, 'number');
  assert.equal((await look(T.plan, m.id)).mine.view, null);
  srv.db.prepare('UPDATE games SET deadline_at = ? WHERE message_id = ?').run(new Date(Date.now() + 80).toISOString(), m.id);
  srv.restoreGameTimers();
  await wait(300);
  const done = (await look(T.plan, m.id)).game;
  assert.equal(done.status, 'ended');
  assert.equal(done.state.picks[String(ID.back)].ticket, backMine.view.ticket, '공개된 값이 미리 본 내 제비와 같음');
  assert.equal(done.result.winners.length, 1);
  assert.ok(Object.values(done.state.picks).filter((p) => p.auto).length === 2);
  assert.equal(verifyFairness(done).status, 'verified');
  // 1:1 대화에는 열 수 없음(두 사람 게임과 돌림판만)
  const dm = (await call('POST', '/api/dm', { userId: ID.back }, T.plan)).room.id;
  assert.equal((await open(T.plan, { type: 'lots', config: { wins: 1 } }, dm)).error.code, 'game_not_in_dm');
  // 가위바위보는 모집으로만 열어요(동의 없는 바로 시작을 막음): 1:1 대화에서도 모집 카드 → 상대 [참가] → [시작]
  const dmRps = (await open(T.plan, { type: 'rps', config: { target: 'win' } }, dm)).messages[0];
  await call('POST', `/api/rooms/${dm}/games/${dmRps.id}/join`, {}, T.back);
  assert.equal((await call('POST', `/api/rooms/${dm}/games/${dmRps.id}/start`, { salt: newSalt() }, T.plan)).game.status, 'running');
  assert.equal((await open(T.plan, { type: 'wheel', labels: ['짜장', '짬뽕'], config: { count: 2 }, salt: newSalt() }, dm)).messages[0].game.status, 'running');
});

test('주사위: 개수 2개(합)·모집 → 참가 → 시작 → 굴리기, 끝나면 확인됨', async () => {
  const m = (await open(T.back, { type: 'dice', config: { target: 'high', count: 2 } })).messages[0];
  assert.deepEqual(m.game.config, { target: 'high', count: 2, reroll: true });
  await act(T.plan, m.id, 'join');
  let g = (await act(T.back, m.id, 'start', { salt: newSalt() })).game;
  g = (await act(T.back, m.id, 'move', { turnSeq: g.turnSeq, kind: 'roll' })).game;
  const roll = g.state.rolls[String(ID.back)];
  assert.equal(roll.faces.length, 2);
  assert.equal(roll.value, roll.faces[0] + roll.faces[1]);
  g = (await act(T.plan, m.id, 'move', { turnSeq: g.turnSeq, kind: 'roll' })).game;
  // 동점이면 2라운드(단계가 바뀌어 차례 번호가 오름) — 끝날 때까지 남은 사람이 굴려요
  for (let i = 0; i < 5 && g.status === 'running'; i++) {
    for (const [k, id] of [['back', ID.back], ['plan', ID.plan]]) if (g.waiting.includes(id)) g = (await act(T[k], m.id, 'move', { turnSeq: g.turnSeq, kind: 'roll' })).game;
  }
  assert.equal(g.status, 'ended');
  assert.equal(verifyFairness(g).status, 'verified');
});

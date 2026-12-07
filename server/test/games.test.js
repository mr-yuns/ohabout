// 대화방 게임 틀(games.js): 만들기·참가·나가기·시작·수(turnSeq)·취소·끝내기, 권한, 씨앗 약속·공개와 다시 계산,
// 실시간 game.updated(방 전체)·game.private(본인만), 비밀이 글·글 이벤트에 섞이지 않음, 마감 타이머(서버를 다시 켜도 이어짐).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { appClient } from './support/client.js';
import { createRoomServer } from '../src/server.js';
import { registerGame, verifyFairness, seedHashOf, newSalt } from '../src/games/index.mjs';
import { registerGame as registerAppGame } from './support/games/index.mjs';

// 시험용 규칙 모듈: 사람마다 비밀(역할)을 주고, 차례대로 한 번씩 "pass" 하면 끝나요. 심판을 고를 수 있어요(optional).
// 서버(src/games)와 앱 흉내(support/games, 잠그기 계층이 씀) 양쪽에 꽂아요.
const secretTest = {
  type: 'secretTest', name: '비밀 시험', minPlayers: 2, maxPlayers: 4, dmOk: false, referee: 'optional', simultaneous: false,
  configProblem: () => null, cleanConfig: () => ({}),
  initial({ players, rand }) {
    const order = rand.shuffle('order', players);
    const spy = order[rand.int('spy', order.length)];
    return { phase: 'pass', state: { order, at: 0 }, deadlineMs: 60000, secrets: Object.fromEntries(players.map((id) => [id, { role: id === spy ? 'spy' : 'citizen' }])) };
  },
  waiting: (g) => (g.phase === 'pass' ? [g.state.order[g.state.at]] : []),
  moveProblem: (g, move, userId) => (move.kind !== 'pass' ? '할 수 없어요.' : g.state.order[g.state.at] !== userId ? '내 차례가 아니에요.' : null),
  apply(g) {
    const at = g.state.at + 1;
    return at >= g.state.order.length ? { phase: 'done', state: { ...g.state, at }, result: { passed: at } } : { state: { ...g.state, at }, deadlineMs: 60000 };
  },
  onDeadline: (g) => ({ phase: 'done', state: g.state, result: { timeout: true } }),
  onLeave: (g, userId) => ({ state: { ...g.state, order: g.state.order.filter((id) => id !== userId) }, keepDeadline: true }),
  publicView: (state) => state,
  privateView: (state, userId, secrets) => (secrets.role ? { role: secrets.role } : null),
  plainText: () => '비밀 시험',
};
registerGame(secretTest);
registerAppGame(secretTest);
// 시험용: 씨앗을 시작 때 공개하는 종류(구슬 경주처럼)와 서버만 아는 내용(hidden, 퀴즈 정답처럼)
// 참가자를 정해 바로 시작하는 것은 바로 결정 게임(directStart)만 받게 바뀌어(동의 없는 시작 막기), 바로 시작을 쓰는 이 시험 모듈에도 표시를 붙여요.
const startReveal = {
  type: 'startReveal', name: '출발 공개 시험', minPlayers: 1, maxPlayers: 4, dmOk: false, referee: 'none', simultaneous: true, revealSeed: 'start', directStart: true,
  configProblem: () => null, cleanConfig: () => ({}),
  initial: ({ rand }) => ({ phase: 'go', state: { round: 1 }, hidden: { answer: `정답-${rand.int('answer', 1000)}` } }),
  waiting: (g) => (g.phase === 'go' ? g.players : []),
  moveProblem: (g, move) => (move.kind === 'stop' ? null : '할 수 없어요.'),
  apply: (g) => ({ phase: 'done', state: { round: 1, shown: g.hidden.answer }, result: { shown: true } }),
  onDeadline: (g) => ({ phase: 'done', state: g.state, result: { timeout: true } }),
  onLeave: (g) => ({ state: g.state, keepDeadline: true }),
  publicView: (state) => state,
  privateView: () => null,
  plainText: () => '출발 공개 시험',
};
registerGame(startReveal);
registerAppGame(startReveal);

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
const of = (s, event) => s.events.filter((e) => e.event === event);

async function boot(opts = {}) {
  srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com', ...opts });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
}

const dbPath = join(mkdtempSync(join(tmpdir(), 'ohabout-games-')), 'room.db');
before(async () => {
  await boot({ dbPath });
  await call('POST', '/api/signup', { email: 'plan@example.com', name: '정기획', password: 'password-test-1' });
  for (const [email, name] of [['back@example.com', '윤백엔드'], ['pub@example.com', '한퍼블'], ['out@example.com', '외부인']]) await call('POST', '/api/signup', { email, name, password: 'password-test-2' });
  T.plan = (await call('POST', '/api/login', { email: 'plan@example.com', password: 'password-test-1' })).token;
  // 가입 승인은 투표 시험(poll.test.js)과 같은 길: 회사 관리자를 하나 세우고, 나머지는 그 관리자가 승인해요.
  for (const u of (await call('GET', '/api/admin/users', null, T.plan)).users.filter((u) => u.status === 'pending')) {
    if (u.email === 'back@example.com') await call('POST', `/api/admin/users/${u.id}`, { status: 'active', orgAdmin: true }, T.plan);
  }
  for (const k of ['back', 'pub', 'out']) T[k] = (await call('POST', '/api/login', { email: `${k}@example.com`, password: 'password-test-2' })).token;
  for (const k of ['pub', 'out']) {
    const user = (await call('GET', '/api/admin/users', null, T.plan)).users.find((u) => u.email === `${k}@example.com`);
    await rawCall('PATCH', `/api/org/users/${user.id}`, { status: 'active', spaceKeys: [] }, T.back);
    T[k] = (await call('POST', '/api/login', { email: `${k}@example.com`, password: 'password-test-2' })).token;
  }
  for (const u of (await call('GET', '/api/users?q=', null, T.plan)).users) ID[u.email.split('@')[0]] = u.id;
  T.room = (await call('POST', '/api/rooms', { title: '게임 시험', visibility: 'private', invite: [{ userId: ID.back }, { userId: ID.pub }] }, T.plan)).room.id;
});
after(() => srv.close?.());

const R = () => `/api/rooms/${T.room}`;
const open = (token, game, extra = {}) => call('POST', `${R()}/messages`, { kind: 'chat', body: '', game, ...extra }, token);
const act = (token, gid, path, body = {}) => call('POST', `${R()}/games/${gid}/${path}`, body, token);
const look = (token, gid) => call('GET', `${R()}/games/${gid}`, null, token);

test('주사위: 모집 → 참가·나가기 → 시작 → 굴리기(turnSeq) → 끝, 씨앗 공개와 다시 계산이 같음', async () => {
  const sPub = await ws(T.pub);
  // 2단계: 주사위는 동점이면 동점자끼리 다시 굴려요. 이 시험은 틀(세 번 굴리면 끝·수 기록 3개)을 보므로 다시 굴리기를 꺼요(gamesQuick.test.js 가 동점 흐름을 봐요).
  const made = await open(T.plan, { type: 'dice', title: '커피 내기', config: { target: 'low', reroll: false } });
  const m = made.messages[0];
  // 앱이 푼 글: 제목은 잠긴 본문에서, 공개 상태는 서버에서(글자 없음)
  assert.deepEqual(m.meta.game, { type: 'dice', title: '커피 내기' });
  // 새 앱은 카드로 그리므로 본문(대화 목록 미리보기·알림)에서 옛 앱용 안내 "(새 앱에서 할 수 있어요)"를 떼요. 잠긴 text 에는 남아 있어요(app/test/games.test.mjs).
  assert.equal(m.body, '🎲 주사위: 커피 내기');
  assert.equal(m.game.status, 'open');
  // 연 사람은 첫 참가자(따로 [참가]를 누르지 않아도 [시작]할 수 있게)
  assert.deepEqual(m.game.players.map((p) => p.userId), [ID.plan]);
  assert.equal(m.game.seed, undefined, '진행 중에는 씨앗을 공개하지 않아요');
  assert.match(m.game.seedHash, /^[0-9a-f]{64}$/);
  // 서버 DB 의 글에는 종류만, 제목 글자는 남지 않음
  const row = srv.db.prepare('SELECT meta FROM messages WHERE id = ?').get(m.id);
  assert.deepEqual(JSON.parse(row.meta).game, { type: 'dice' });
  assert.ok(!JSON.stringify(srv.db.prepare('SELECT * FROM games WHERE message_id = ?').get(m.id)).includes('커피'));

  const gid = m.id;
  for (const t of [T.plan, T.back, T.pub]) assert.equal((await act(t, gid, 'join')).game.status, 'open');
  assert.deepEqual((await look(T.plan, gid)).game.players.map((p) => p.userId), [ID.plan, ID.back, ID.pub]);
  await act(T.pub, gid, 'leave');
  assert.equal((await act(T.pub, gid, 'leave')).error.code, 'not_player');
  await act(T.pub, gid, 'join');
  // 구성원이 아니면 볼 수도 없음, 시작은 만든 사람만, salt 가 필요함
  assert.equal((await look(T.out, gid)).status, 404);
  assert.equal((await act(T.back, gid, 'start', { salt: newSalt() })).error.code, 'not_game_owner');
  assert.equal((await act(T.plan, gid, 'start', {})).error.code, 'bad_salt');
  assert.equal((await act(T.plan, gid, 'move', { turnSeq: 0, kind: 'roll' })).error.code, 'game_not_started');
  const started = (await act(T.plan, gid, 'start', { salt: newSalt() })).game;
  assert.equal(started.status, 'running');
  assert.deepEqual(started.waiting.sort(), [ID.plan, ID.back, ID.pub].sort());
  assert.ok(Date.parse(started.deadline) > Date.now());
  assert.equal((await act(T.plan, gid, 'join')).error.code, 'game_started');
  // 지난 차례 번호는 409
  const stale = await act(T.plan, gid, 'move', { turnSeq: started.turnSeq - 1, kind: 'roll' });
  assert.equal(stale.error.code, 'stale_turn');
  assert.equal(stale.error.detail.game.turnSeq, started.turnSeq);
  // 모두 한꺼번에 두는 게임은 남이 굴려도 차례 번호가 그대로(단계가 바뀔 때만 오름)
  const a = (await act(T.plan, gid, 'move', { turnSeq: started.turnSeq, kind: 'roll', clientId: 'roll-plan-0001' })).game;
  assert.equal(a.turnSeq, started.turnSeq);
  // 같은 clientId 로 다시 보내면 한 번만
  const again = await act(T.plan, gid, 'move', { turnSeq: started.turnSeq, kind: 'roll', clientId: 'roll-plan-0001' });
  assert.equal(again.repeated, true);
  assert.equal((await act(T.plan, gid, 'move', { turnSeq: started.turnSeq, kind: 'roll' })).error.code, 'bad_move');
  await act(T.back, gid, 'move', { turnSeq: started.turnSeq, kind: 'roll' });
  const done = (await act(T.pub, gid, 'move', { turnSeq: started.turnSeq, kind: 'roll' })).game;
  assert.equal(done.status, 'ended');
  assert.equal(done.deadline, null);
  // 끝나면 씨앗 공개 → 약속한 해시와 같고, 이 앱에서 다시 계산한 결과도 같음
  assert.equal(seedHashOf(done.seed), done.seedHash);
  const values = Object.values(done.state.rolls).map((r) => r.value);
  assert.equal(done.result.value, Math.min(...values));
  const fair = verifyFairness(done);
  assert.equal(fair.status, 'verified', fair.reason);
  assert.equal(fair.draws.length, 3);
  // 결과를 바꿔치기하면 다시 계산이 알아챔
  // 바꿔치기 값은 나올 수 없는 눈(7)으로: 우연히 진짜 결과와 같아 'verified' 가 되던 드문 경우를 없앴어요.
  assert.equal(verifyFairness({ ...done, result: { winners: [ID.back], value: 7 } }).status, 'mismatch');
  assert.equal(verifyFairness({ ...done, seed: '0'.repeat(64) }).status, 'mismatch');
  // 실시간: 방 구성원에게 game.updated(판 번호가 오름), 끝난 뒤 수 기록은 GET 으로
  await wait(60);
  const updates = of(sPub, 'game.updated').filter((e) => e.data.id === gid);
  assert.ok(updates.length >= 8);
  assert.ok(updates.every((e, i) => i === 0 || e.data.v > updates[i - 1].data.v));
  assert.equal((await look(T.back, gid)).game.moves.length, 3);
  // 시작하면 기다리게 된 사람에게 "내 차례" 알림 한 번(게임 이름만, 비밀 없음)
  const turns = sPub.events.filter((e) => e.type === 'notify' && e.kind === 'game_turn' && e.messageId === gid);
  assert.equal(turns.length, 1);
  assert.equal(turns[0].gameType, 'dice');
  // 끝난 게임에는 더 둘 수 없음, 고칠 수 없음
  assert.equal((await act(T.plan, gid, 'move', { turnSeq: done.turnSeq, kind: 'roll' })).error.code, 'game_over');
  assert.equal((await call('PATCH', `${R()}/messages/${gid}`, { body: '바꿈' }, T.plan)).error.code, 'not_editable');
  sPub.close();
});

test('바로 시작(참가자 지정)·마감 타이머(서버가 대신 굴림)·목록·내 차례', async () => {
  const salt = newSalt();
  // 2단계: 동점 다시 굴리기를 꺼요(마감 한 번에 끝나는지를 보는 시험이라, 동점이면 2라운드로 이어져 끝나지 않음).
  const m = (await open(T.back, { type: 'dice', title: '', config: { reroll: false }, players: [ID.back, ID.plan], salt })).messages[0];
  assert.equal(m.game.status, 'running');
  // 화면이 준 salt 는 쓰지 않아요: 잠그기 계층(content.mjs)이 씨앗 약속을 받은 뒤 시도마다 새 salt 를 만들어요(다시 보낼 때 이미 서버로 간 salt 를 새 약속과 함께 보내지 않게)
  assert.match(m.game.salt, /^[0-9a-f]{32}$/);
  assert.notEqual(m.game.salt, salt);
  assert.deepEqual((await call('GET', '/api/my-turn', null, T.pub)).games, []);
  assert.equal((await call('GET', '/api/me/games/turns', null, T.plan)).status, 404, '클라이언트가 쓰지 않아 지운 길(내 차례는 /api/my-turn 의 games)');
  // 내 차례 목록(/api/my-turn)에도 게임 줄
  const mine = (await call('GET', '/api/my-turn', null, T.plan)).games;
  assert.deepEqual(mine.map((g) => [g.type, g.messageId, g.gameType]), [['game', m.id, 'dice']]);
  // 마감을 당겨 타이머가 도는지 봅니다(실제로는 30초). 서버를 다시 켜도 DB 의 마감으로 다시 걸리는지는 아래 시험에서.
  srv.db.prepare('UPDATE games SET deadline_at = ? WHERE message_id = ?').run(new Date(Date.now() + 150).toISOString(), m.id);
  // 시험에서 DB 를 직접 고쳤으니 타이머를 다시 겁니다(서버를 켤 때와 같은 길).
  await act(T.back, m.id, 'move', { turnSeq: m.game.turnSeq, kind: 'roll' });
  srv.db.prepare('UPDATE games SET deadline_at = ? WHERE message_id = ?').run(new Date(Date.now() + 100).toISOString(), m.id);
  srv.restoreGameTimers();
  await wait(400);
  const g = (await look(T.plan, m.id)).game;
  assert.equal(g.status, 'ended');
  assert.equal(g.state.rolls[String(ID.plan)].auto, true);
  assert.deepEqual(g.moves.map((x) => x.kind), ['move', 'deadline']);
  assert.equal(verifyFairness(g).status, 'verified');
  // 모아 보기 목록(새것부터, 글자 없음)
  const list = (await call('GET', `${R()}/games`, null, T.pub)).games;
  assert.equal(list[0].id, m.id);
  assert.ok(list.length >= 2 && list.every((x, i) => x.seedHash && !('title' in x) && (i === 0 || x.id < list[i - 1].id)));
  assert.deepEqual((await call('GET', `${R()}/games?before=${m.id}&limit=1`, null, T.pub)).games.map((x) => x.id), [list[1].id]);
});

test('권한: 만들 때 확인(종류·1:1·인원·심판 스위치·동시 3개)·취소는 만든 사람이나 채널을 만든 사람만', async () => {
  assert.equal((await open(T.plan, { type: 'wordchain' })).error.code, 'bad_game');
  assert.equal((await open(T.plan, { type: 'dice', config: { target: 'middle' } })).error.code, 'bad_game');
  assert.equal((await open(T.plan, { type: 'dice', referee: ID.back })).error.code, 'bad_game');
  // 앱을 거치지 않은 요청도 서버가 막음(바로 시작인데 salt 없음, 없는 종류)
  const raw = (meta) => rawCall('POST', `${R()}/messages`, { kind: 'chat', body: 'v1.' + 'A'.repeat(16) + '.' + 'A'.repeat(32), keyVersion: 1, meta }, T.plan);
  assert.equal((await raw({ game: { type: 'dice', config: {}, players: [ID.plan] } })).error.code, 'bad_salt');
  assert.equal((await raw({ game: { type: 'nope' } })).error.code, 'bad_game');
  // 심판: AI 를 연결하지 않은 사람은 안 됨, 스위치를 끈 사람의 AI 는 남이 고를 수 없음(내 AI 는 됨)
  assert.equal((await open(T.plan, { type: 'secretTest', referee: ID.back })).error.code, 'referee_unavailable');
  await call('POST', `${R()}/join`, { role: '', ai: 'claude' }, T.back);
  await call('PUT', '/api/me/settings/gameReferee', { value: { allow: false } }, T.back);
  assert.equal((await open(T.plan, { type: 'secretTest', referee: ID.back })).error.code, 'referee_off');
  const own = (await open(T.back, { type: 'secretTest', referee: ID.back })).messages[0];
  assert.deepEqual(own.game.referee, { userId: ID.back, ai: 'claude' });
  await call('PUT', '/api/me/settings/gameReferee', { value: { allow: true } }, T.back);
  const theirs = (await open(T.plan, { type: 'secretTest', referee: ID.back })).messages[0];
  assert.equal(theirs.game.referee.userId, ID.back);
  // 동시에 모집·진행 중인 게임은 3개까지(앞 시험의 끝난 게임은 세지 않음)
  const third = (await open(T.pub, { type: 'dice' })).messages[0];
  assert.equal((await open(T.pub, { type: 'dice' })).error.code, 'too_many_games');
  // 취소: 만든 사람이 아니면 안 됨(채널을 만든 정기획은 됨) → 씨앗 공개, 시작 전이라 확인할 뽑기 없음
  assert.equal((await act(T.back, third.id, 'cancel')).error.code, 'not_game_owner');
  const cancelled = (await act(T.plan, third.id, 'cancel')).game;
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(seedHashOf(cancelled.seed), cancelled.seedHash);
  assert.equal(verifyFairness(cancelled).status, 'unavailable');
  // 카드를 지우면 게임도 취소
  await call('DELETE', `${R()}/messages/${own.id}`, null, T.back);
  assert.equal(srv.db.prepare('SELECT status FROM games WHERE message_id = ?').get(own.id).status, 'cancelled');
  await act(T.plan, theirs.id, 'cancel');
  // 1:1 대화: 두 사람 게임과 돌림판만
  const dm = (await call('POST', '/api/dm', { userId: ID.back }, T.plan)).room.id;
  const inDm = (game) => call('POST', `/api/rooms/${dm}/messages`, { kind: 'chat', body: '', game }, T.plan);
  assert.equal((await inDm({ type: 'secretTest' })).error.code, 'game_not_in_dm');
  assert.equal((await inDm({ type: 'dice' })).messages[0].game.status, 'open');
});

test('비밀: 본인에게만(game.private·GET mine), 글·글 이벤트·다른 사람에게는 가지 않음', async () => {
  const sPlan = await ws(T.plan);
  const sBack = await ws(T.back);
  const m = (await open(T.plan, { type: 'secretTest', title: '역할 나누기' })).messages[0];
  for (const t of [T.plan, T.back, T.pub]) await act(t, m.id, 'join');
  const started = (await act(T.plan, m.id, 'start', { salt: newSalt() })).game;
  await wait(80);
  const roles = {};
  for (const [k, t] of [['plan', T.plan], ['back', T.back], ['pub', T.pub]]) roles[k] = (await look(t, m.id)).mine.secrets.role;
  assert.equal(Object.values(roles).filter((r) => r === 'spy').length, 1);
  // 소켓: 공개 상태에는 역할이 없고, 내 몫은 나에게만
  const mine = of(sBack, 'game.private').filter((e) => e.data.gameId === m.id);
  assert.ok(mine.length >= 1);
  assert.equal(mine.at(-1).data.secrets.role, roles.back);
  assert.ok(of(sPlan, 'game.private').every((e) => e.data.secrets.role === roles.plan));
  for (const e of [...sPlan.events, ...sBack.events]) if (e.event === 'game.updated' || e.event?.startsWith('message.')) assert.ok(!JSON.stringify(e).includes('"role"'), e.event);
  // 글 표와 글 내보내기에는 비밀이 없음
  assert.ok(!srv.db.prepare('SELECT meta FROM messages WHERE id = ?').get(m.id).meta.includes('spy'));
  const fromRoom = (await call('GET', R(), null, T.pub)).messages.find((x) => x.id === m.id);
  assert.ok(!JSON.stringify(fromRoom).includes('spy'));
  // 차례가 있는 게임: 내 차례가 아니면 거절, 두면 차례 번호가 오름
  const first = started.state.order[0];
  const tokenOf = (id) => [T.plan, T.back, T.pub][[ID.plan, ID.back, ID.pub].indexOf(id)];
  const other = started.state.order[1];
  assert.equal((await act(tokenOf(other), m.id, 'move', { turnSeq: started.turnSeq, kind: 'pass' })).error.code, 'bad_move');
  const next = (await act(tokenOf(first), m.id, 'move', { turnSeq: started.turnSeq, kind: 'pass' })).game;
  assert.equal(next.turnSeq, started.turnSeq + 1);
  // 진행 중에 나가면 onLeave, 여기서 끝내기는 만든 사람만
  await act(tokenOf(other), m.id, 'leave');
  assert.equal((await act(T.pub === tokenOf(first) ? T.back : T.pub, m.id, 'end')).error.code, 'not_game_owner');
  const ended = (await act(T.plan, m.id, 'end')).game;
  assert.deepEqual(ended.result, { stopped: true });
  assert.equal(verifyFairness(ended).status, 'verified');
  sPlan.close();
  sBack.close();
});

test('마감 타이머는 서버를 다시 켜도 DB 에서 이어짐', async () => {
  // 2단계: 동점 다시 굴리기를 꺼요(마감 한 번에 끝나는지를 보는 시험).
  const m = (await open(T.plan, { type: 'dice', config: { reroll: false }, players: [ID.plan, ID.pub], salt: newSalt() })).messages[0];
  srv.db.prepare('UPDATE games SET deadline_at = ? WHERE message_id = ?').run(new Date(Date.now() + 300).toISOString(), m.id);
  await srv.close();
  await boot({ dbPath });
  await wait(600);
  const g = (await look(T.plan, m.id)).game;
  assert.equal(g.status, 'ended');
  assert.ok(Object.values(g.state.rolls).every((r) => r.auto));
  assert.equal(verifyFairness(g).status, 'verified');
});

test('씨앗 공개 시점은 종류별(출발 때 공개), 서버만 아는 내용은 규칙이 꺼낼 때까지 아무에게도 가지 않음', async () => {
  const sPlan = await ws(T.plan);
  const m = (await open(T.plan, { type: 'startReveal', players: [ID.plan], salt: newSalt() })).messages[0];
  assert.equal(m.game.status, 'running');
  assert.equal(seedHashOf(m.game.seed), m.game.seedHash, '출발 때 씨앗 공개');
  const running = await look(T.plan, m.id);
  assert.ok(!JSON.stringify(running).includes('정답-'), '진행 중에는 서버만 아는 내용이 나가지 않음');
  await wait(60);
  assert.ok(!JSON.stringify(sPlan.events).includes('정답-'));
  const done = (await act(T.plan, m.id, 'move', { turnSeq: running.game.turnSeq, kind: 'stop' })).game;
  assert.match(done.state.shown, /^정답-\d+$/, '규칙이 꺼낸 순간 모두에게 같이 공개');
  assert.equal(verifyFairness(done).status, 'verified');
  sPlan.close();
});

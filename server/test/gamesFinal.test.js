// 대화방 게임 마무리 단계(서버): 시작 권한(연 사람이 [나가기]로 빠지면 남은 첫 참가자, 참가하지 않은 심판 주인), 구슬 경주 준비 카드 30분 취소,
// 가위바위보 2명이 모인 뒤 15초 자동 시작(마지막 참가자의 salt), 심판 판정 상한(게임당 → 일을 보내지 않고 멈춤 'limit', 시간당 한도는 없음),
// 한 주인의 여러 Mac 가운데 한 대만 일 맡기(judge-claim).
import { gameConsent } from './support/gameConsent.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { appClient } from './support/client.js';
import { createRoomServer } from '../src/server.js';
import { newSalt, verifyFairness } from '../src/games/index.mjs';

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
// 소켓 하나 = 그 사람의 Mac 이 켜져 있음(서버 macOnline)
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
const shut = async (s) => { await new Promise((r) => { s.once('close', r); s.close(); }); await wait(150); };

before(async () => {
  srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com', dbPath: join(mkdtempSync(join(tmpdir(), 'ohabout-final-')), 'room.db') });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  await call('POST', '/api/signup', { email: 'plan@example.com', name: '정기획', password: 'password-test-1' });
  for (const [email, name] of [['back@example.com', '윤백엔드'], ['pub@example.com', '한퍼블']]) await call('POST', '/api/signup', { email, name, password: 'password-test-2' });
  T.plan = (await call('POST', '/api/login', { email: 'plan@example.com', password: 'password-test-1' })).token;
  for (const u of (await call('GET', '/api/admin/users', null, T.plan)).users.filter((u) => u.status === 'pending')) {
    if (u.email === 'back@example.com') await call('POST', `/api/admin/users/${u.id}`, { status: 'active', orgAdmin: true }, T.plan);
  }
  for (const k of ['back', 'pub']) T[k] = (await call('POST', '/api/login', { email: `${k}@example.com`, password: 'password-test-2' })).token;
  const pub = (await call('GET', '/api/admin/users', null, T.plan)).users.find((u) => u.email === 'pub@example.com');
  await rawCall('PATCH', `/api/org/users/${pub.id}`, { status: 'active', spaceKeys: [] }, T.back);
  T.pub = (await call('POST', '/api/login', { email: 'pub@example.com', password: 'password-test-2' })).token;
  for (const u of (await call('GET', '/api/users?q=', null, T.plan)).users) ID[u.email.split('@')[0]] = u.id;
  T.room = (await call('POST', '/api/rooms', { title: '마무리', visibility: 'private', invite: [{ userId: ID.back }, { userId: ID.pub }] }, T.plan)).room.id;
  await call('POST', `${R()}/join`, { role: '', ai: 'claude' }, T.plan);
  await call('POST', `${R()}/join`, { role: '', ai: 'codex' }, T.back);
  await gameConsent(call, T.room, [T.plan, T.back, T.pub], ['claude', 'codex']);
});
after(() => srv.close?.());

const R = (room = T.room) => `/api/rooms/${room}`;
const post = (token, game) => call('POST', `${R()}/messages`, { kind: 'chat', body: '', game }, token);
const act = (token, gid, path, body = {}) => call('POST', `${R()}/games/${gid}/${path}`, body, token);
const look = async (token, gid) => (await call('GET', `${R()}/games/${gid}`, null, token)).game;
const done = async (gid) => { const g = await look(T.plan, gid); if (['open', 'running', 'paused'].includes(g.status)) await act(T.plan, gid, g.status === 'open' ? 'cancel' : 'end'); };
const pullDeadline = async (gid) => {
  srv.db.prepare('UPDATE games SET deadline_at = ? WHERE message_id = ?').run(new Date(Date.now() + 60).toISOString(), gid);
  srv.restoreGameTimers();
  await wait(250);
};

test('시작 권한: 연 사람이 [나가기]로 빠지면 남은 첫 참가자가 시작, 빠진 연 사람·다른 참가자는 403, 참가하지 않은 심판 주인은 시작', async () => {
  const m = (await post(T.plan, { type: 'dice', title: '커피', config: {} })).messages[0];
  await act(T.pub, m.id, 'join');
  await act(T.back, m.id, 'join');
  await act(T.plan, m.id, 'leave');
  assert.equal((await act(T.plan, m.id, 'start', { salt: newSalt() })).error.code, 'not_game_owner', '빠진 연 사람');
  assert.equal((await act(T.back, m.id, 'start', { salt: newSalt() })).error.code, 'not_game_owner', '나중에 들어온 사람');
  const g = (await act(T.pub, m.id, 'start', { salt: newSalt() })).game;
  assert.equal(g.status, 'running');
  assert.deepEqual(g.players.map((p) => p.userId), [ID.pub, ID.back]);
  await done(m.id);
  // 말놀이: 심판 주인(백엔드)은 참가하지 않아도 [시작]
  const w = (await post(T.plan, { type: 'wordchain', title: '말', config: { lives: 1 }, referee: ID.back })).messages[0];
  await act(T.pub, w.id, 'join');
  const started = (await act(T.back, w.id, 'start', { salt: newSalt() })).game;
  assert.equal(started.status, 'running');
  assert.ok(!started.players.some((p) => p.userId === ID.back), "심판 주인은 참가자가 아님");
  await done(w.id);
});

test('구슬 경주 준비 카드: 30분 동안 출발하지 않으면 서버가 저절로 취소(씨앗 공개), 그 전에는 auto 로 알려요', async () => {
  const m = (await post(T.plan, { type: 'marble', title: '점심', labels: ['김밥', '라멘'], config: { count: 2, map: 'grove', rule: 'first', source: 'custom' } })).messages[0];
  let g = await look(T.plan, m.id);
  assert.equal(g.status, 'open');
  assert.equal(g.auto.kind, 'cancel');
  assert.equal(Date.parse(g.auto.at) - Date.parse(g.createdAt), 30 * 60e3);
  assert.equal(g.seed, undefined);
  // 만든 시각을 31분 전으로 당기고 타이머를 다시 걸면(서버를 켤 때와 같은 길) 바로 취소돼요
  srv.db.prepare('UPDATE games SET created_at = ? WHERE message_id = ?').run(new Date(Date.now() - 31 * 60e3).toISOString(), m.id);
  srv.restoreGameTimers();
  await wait(250);
  g = await look(T.plan, m.id);
  assert.equal(g.status, 'cancelled');
  assert.ok(g.seed, '취소되면 씨앗 공개');
  assert.equal(g.auto, undefined);
});

test('가위바위보 모집: 2명이 모인 뒤 15초면 저절로 시작(마지막 참가자의 salt), 사람이 빠지면 다시 모일 때까지 없음', async () => {
  const m = (await post(T.plan, { type: 'rps', title: '설거지', config: { target: 'lose' } })).messages[0];
  let g = await look(T.plan, m.id);
  assert.equal(g.auto, undefined, '혼자면 자동 시작 없음');
  const salt = newSalt();
  g = (await act(T.pub, m.id, 'join', { salt })).game;
  assert.equal(g.auto.kind, 'start');
  const joined = srv.db.prepare('SELECT joined_at FROM game_players WHERE game_id = ? AND user_id = ?').get(m.id, ID.pub).joined_at;
  assert.equal(Date.parse(g.auto.at) - Date.parse(joined), 15000);
  // 빠지면 사라지고, 다시 들어오면 다시 셈
  assert.equal((await act(T.pub, m.id, 'leave')).game.auto, undefined);
  g = (await act(T.pub, m.id, 'join', { salt })).game;
  assert.equal(g.auto.kind, 'start');
  // 들어온 시각을 20초 전으로 당기면 바로 시작
  srv.db.prepare('UPDATE game_players SET joined_at = ? WHERE game_id = ?').run(new Date(Date.now() - 20000).toISOString(), m.id);
  srv.restoreGameTimers();
  await wait(250);
  g = await look(T.plan, m.id);
  assert.equal(g.status, 'running');
  assert.equal(g.salt, salt, '마지막 참가자의 앱이 보탠 salt');
  assert.equal(g.phase, 'throw-1');
  // 끝까지: 둘 다 내면 공개, 다시 계산이 같아요
  for (const [tk, hand] of [[T.plan, 'rock'], [T.pub, 'scissors']]) g = (await act(tk, m.id, 'move', { turnSeq: g.turnSeq, kind: 'throw', data: { hand } })).game;
  assert.equal(g.status, 'ended');
  assert.equal(verifyFairness(g).status, 'verified');
});

test('판정 한도: 시간당 한도는 없어요(지난 1시간 판정이 많아도 일을 보내요). 게임당 200회는 그대로 game.judge 를 보내지 않고 …/job·jobs 에도 없이 곧 멈춤(limit)', async () => {
  const mac = await ws(T.back);
  // 옛 앱이 시간당 값을 보내도 받기는 하지만(옛 앱 호환) 서버는 세지 않아요
  await call('PUT', '/api/me/settings/gameReferee', { value: { allow: true, hourly: 60 } }, T.back);
  const w = (await post(T.plan, { type: 'wordchain', title: '한도', config: { lives: 2 }, referee: ID.back })).messages[0];
  await act(T.pub, w.id, 'join');
  let g = (await act(T.plan, w.id, 'start', { salt: newSalt() })).game;
  // 지난 1시간 백엔드의 판정 300번(다른 게임의 수 기록으로 흉내: 이 게임의 다시 계산에는 들어가지 않게)
  const other = (await post(T.plan, { type: 'dice', title: '기록용', config: {} })).messages[0];
  await act(T.plan, other.id, 'cancel');
  const ins = srv.db.prepare("INSERT INTO game_moves (game_id, seq, user_id, kind, data, created_at) VALUES (?, ?, ?, 'verdict', '{}', ?)");
  const recent = new Date(Date.now() - 10 * 60e3).toISOString();
  for (let i = 0; i < 300; i++) ins.run(other.id, 1000 + i, ID.back, recent);
  const tk = g.state.turn === ID.plan ? T.plan : T.pub;
  mac.events.length = 0;
  g = (await act(tk, w.id, 'move', { turnSeq: g.turnSeq, kind: 'word', data: { word: `${g.state.letter}차` } })).game;
  assert.equal(g.phase, 'judging');
  await wait(100);
  assert.ok(mac.events.some((e) => e.event === 'game.judge'), '시간당 한도가 없어 심판 Mac 에 일을 보냄');
  assert.equal((await call('GET', `${R()}/games/${w.id}/job`, null, T.back)).job?.id, g.state.job.id);
  assert.ok((await call('GET', '/api/me/games/jobs', null, T.back)).jobs.some((j) => j.gameId === w.id));
  assert.equal((await act(T.back, w.id, 'judge-claim', { job: g.state.job.id, device: 'mac-a' })).status, 200);
  await done(w.id);
  srv.db.prepare('DELETE FROM game_moves WHERE game_id = ?').run(other.id);
  // 게임당 200회: 이 게임의 판정만 200번(한 시간 넘게 지난 기록이어도 이 게임 안에서는 세요)
  const w2 = (await post(T.plan, { type: 'wordchain', title: '한도2', config: { lives: 2 }, referee: ID.back })).messages[0];
  await act(T.pub, w2.id, 'join');
  g = (await act(T.plan, w2.id, 'start', { salt: newSalt() })).game;
  const old = new Date(Date.now() - 2 * 3600e3).toISOString();
  for (let i = 0; i < 200; i++) ins.run(w2.id, 2000 + i, ID.back, old);
  mac.events.length = 0;
  g = (await act(g.state.turn === ID.plan ? T.plan : T.pub, w2.id, 'move', { turnSeq: g.turnSeq, kind: 'word', data: { word: `${g.state.letter}차` } })).game;
  await wait(100);
  assert.ok(!mac.events.some((e) => e.event === 'game.judge'), '게임당 상한을 넘으면 일을 보내지 않음');
  assert.equal((await call('GET', `${R()}/games/${w2.id}/job`, null, T.back)).job, null);
  assert.ok(!(await call('GET', '/api/me/games/jobs', null, T.back)).jobs.some((j) => j.gameId === w2.id));
  assert.equal((await act(T.back, w2.id, 'judge-claim', { job: g.state.job.id, device: 'mac-a' })).error.code, 'judge_limit');
  // Mac 이 켜져 있어도 45초를 다 기다리지 않고 곧(3초) 마감 → 멈춤 까닭 limit
  assert.ok(Date.parse(g.deadline) - Date.now() <= 3500);
  await pullDeadline(w2.id);
  g = await look(T.plan, w2.id);
  assert.deepEqual(g.state.pause, { reason: 'limit', task: 'judge_word', per: 'game', max: 200 });
  // 멈춘 판의 [사람끼리 판정]은 그대로 돼요
  assert.equal((await act(T.pub, w2.id, 'human')).game.phase, 'vote');
  srv.db.prepare("DELETE FROM game_moves WHERE seq >= 2000").run();
  await done(w2.id);
  await call('PUT', '/api/me/settings/gameReferee', { value: { allow: true, hourly: 120 } }, T.back);
  await shut(mac);
});

test('여러 Mac: 같은 주인의 Mac 두 대 가운데 먼저 맡은 한 대만 판정, 다른 Mac 의 맡기·판정은 409 job_claimed, 놓으면 다른 Mac 이 맡음', async () => {
  const macA = await ws(T.back);
  const macB = await ws(T.back);
  const w = (await post(T.plan, { type: 'wordchain', title: '두 대', config: { lives: 2 }, referee: ID.back })).messages[0];
  await act(T.pub, w.id, 'join');
  let g = (await act(T.plan, w.id, 'start', { salt: newSalt() })).game;
  const tk = () => (g.state.turn === ID.plan ? T.plan : T.pub);
  g = (await act(tk(), w.id, 'move', { turnSeq: g.turnSeq, kind: 'word', data: { word: `${g.state.letter}차` } })).game;
  await wait(100);
  // 두 Mac 모두 알림을 받아요(소켓마다). 맡기로 한 대를 정해요
  assert.ok(macA.events.some((e) => e.event === 'game.judge'), 'Mac A');
  assert.ok(macB.events.some((e) => e.event === 'game.judge'), 'Mac B');
  const job = g.state.job.id;
  assert.deepEqual(await act(T.back, w.id, 'judge-claim', { job, device: 'mac-a' }), { status: 200, ok: true });
  assert.equal((await act(T.back, w.id, 'judge-claim', { job, device: 'mac-b' })).error.code, 'job_claimed');
  assert.equal((await act(T.back, w.id, 'judge-claim', { job, device: 'mac-a' })).status, 200, '같은 Mac 이 다시 맡아도 돼요');
  assert.equal((await act(T.back, w.id, 'judge', { job, verdict: 'accept', device: 'mac-b' })).error.code, 'job_claimed');
  assert.equal((await act(T.pub, w.id, 'judge-claim', { job, device: 'x' })).error.code, 'not_referee');
  assert.equal((await act(T.back, w.id, 'judge-claim', { job })).error.code, 'bad_claim');
  g = (await act(T.back, w.id, 'judge', { job, verdict: 'accept', device: 'mac-a' })).game;
  assert.equal(g.phase, 'turn');
  // 다음 일: A 가 맡았다가 놓으면(실패) B 가 맡아요
  g = (await act(tk(), w.id, 'move', { turnSeq: g.turnSeq, kind: 'word', data: { word: `${g.state.letter}방` } })).game;
  const job2 = g.state.job.id;
  assert.equal((await act(T.back, w.id, 'judge-claim', { job: job2, device: 'mac-a' })).status, 200);
  assert.equal((await act(T.back, w.id, 'judge-claim', { job: job2, device: 'mac-a', release: true })).status, 200);
  assert.equal((await act(T.back, w.id, 'judge-claim', { job: job2, device: 'mac-b' })).status, 200);
  assert.equal((await act(T.back, w.id, 'judge', { job: job2, verdict: 'reject', device: 'mac-b' })).status, 200);
  // device 없이 보내는 옛 앱의 판정은 그대로 받아요
  await done(w.id);
  await shut(macA);
  await shut(macB);
});

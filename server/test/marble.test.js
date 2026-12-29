// 대화방 게임 3단계 핀볼 구슬 경주의 서버 흐름(marble.md 5.4):
// 준비 카드(항목 글자는 잠긴 본문만) → [출발](올린 사람만, salt) → 서버가 끝까지 계산해 순서를 hidden 에 두고 씨앗 공개 → 마감(endsAt)에 결과 공개
// → 공개된 씨앗으로 다시 계산(공정성 확인됨). 출발 뒤 취소·끝내기 막음, 1:1 불가, 시간 맞추기 경로.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { appClient } from './support/client.js';
import { until } from './support/until.mjs';
import { createRoomServer } from '../src/server.js';
import { verifyFairness, seedHashOf, newSalt } from '../src/games/index.mjs';
import { makeRand } from '../src/games/random.mjs';
import { simulate } from '../src/games/marble/engine.mjs';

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

before(async () => {
  srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com', dbPath: join(mkdtempSync(join(tmpdir(), 'ohabout-marble-')), 'room.db') });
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
  T.room = (await call('POST', '/api/rooms', { title: '핀볼', visibility: 'private', invite: [{ userId: ID.back }, { userId: ID.pub }] }, T.plan)).room.id;
});
after(() => srv.close?.());

const R = (room = T.room) => `/api/rooms/${room}`;
const open = (token, game, room) => call('POST', `${R(room)}/messages`, { kind: 'chat', body: '', game }, token);
const act = (token, gid, path, body = {}) => call('POST', `${R()}/games/${gid}/${path}`, body, token);
const look = (token, gid) => call('GET', `${R()}/games/${gid}`, null, token);
// 걸린 시간(ms): 벽시계와 이 프로세스가 쓴 CPU 시간 가운데 작은 쪽. 계산이 무거워지면 둘 다 길어지고,
// 컴퓨터가 바빠 차례를 기다린 시간은 벽시계에만 붙어 세지 않아요(app/test/linkPreview.test.mjs 와 같은 방법).
const cpuNow = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; };
const stopwatch = () => { const t0 = performance.now(); const c0 = cpuNow(); return () => Math.min(performance.now() - t0, cpuNow() - c0); };
const LABELS = ['김밥', '라멘', '샐러드', '쌀국수', '돈가스', '비빔밥', '짜장면', '칼국수', '우동', '냉면'];

test('핀볼 경주: 준비 카드 → 올린 사람만 출발 → 씨앗은 출발 때 공개·순서는 마감까지 서버만 → 마감에 결과, 다시 계산하면 같음', async () => {
  const sock = await ws(T.back);
  const made = await open(T.plan, { type: 'marble', title: '점심', labels: LABELS, config: { count: 10, map: 'doors', rule: 'first', source: 'custom' } });
  const m = made.messages[0];
  assert.deepEqual(m.meta.game, { type: 'marble', title: '점심', labels: LABELS });
  assert.equal(m.body, '🎱 핀볼 경주: 점심 / 김밥 · 라멘 · 샐러드 · 쌀국수 · 돈가스 · 비빔밥 외 4개');
  assert.equal(m.game.status, 'open');
  assert.deepEqual(m.game.config, { count: 10, map: 'doors', rule: 'first', source: 'custom', mapVersion: 1, simVersion: 1 });
  assert.equal(m.game.seed, undefined, '출발 전에는 씨앗 해시만');
  assert.ok(!JSON.stringify(srv.db.prepare('SELECT * FROM games WHERE message_id = ?').get(m.id)).includes('김밥'), '서버 표에 항목 글자 없음');
  // 출발은 올린 사람만, salt 필요
  assert.equal((await act(T.back, m.id, 'start', { salt: newSalt() })).error.code, 'not_game_owner');
  assert.equal((await act(T.plan, m.id, 'start', {})).error.code, 'bad_salt');
  // 다른 사람은 참가하지 않아요(구슬은 항목)
  assert.equal((await act(T.back, m.id, 'join')).error.code, 'game_full');
  const watch = stopwatch();
  const started = (await act(T.plan, m.id, 'start', { salt: newSalt() })).game;
  const took = watch();
  const answered = Date.now();
  assert.ok(took < 2000, `출발(끝까지 계산) ${took.toFixed(0)}ms`);
  assert.equal(started.status, 'running');
  assert.equal(started.phase, 'race');
  assert.equal(seedHashOf(started.seed), started.seedHash, '출발 때 씨앗 공개(revealSeed start)');
  assert.ok(started.salt);
  assert.equal(started.result, null);
  assert.equal(started.state.leadMs, 600);
  assert.ok(!JSON.stringify(started).includes('order'), '순서는 공개 상태에 없음');
  // 마감 = 시작 + 여유 + 재생 시간표 길이. 서버는 시작을 적은 바로 뒤에 마감을 정하니, 거꾸로 셈한 시각은 시작과 답을 받은 때 사이예요
  // (몇 ms 안이라고 못 박으면 그 사이에 컴퓨터가 바빠 멈춘 만큼 어긋나요).
  const counted = Date.parse(started.deadline) - started.state.leadMs - started.state.durationMs;
  assert.ok(counted >= Date.parse(started.startedAt) && counted <= answered, `시작 ${started.startedAt} · 마감 ${started.deadline}`);
  // 앱이 같은 씨앗으로 굴리면 서버가 정한 순서와 같음(마감 전에도 계산은 할 수 있으나 결과 카드는 마감에)
  const mine = simulate({ map: 'doors', n: 10, rule: 'first', rand: makeRand({ seed: started.seed, salt: started.salt, gameId: started.id, step: 0 }) });
  // 출발 뒤 취소·여기서 끝내기는 막음
  assert.equal((await act(T.plan, m.id, 'cancel')).error.code, 'game_started');
  assert.equal((await act(T.plan, m.id, 'end')).error.code, 'game_started');
  assert.equal((await act(T.plan, m.id, 'move', { turnSeq: started.turnSeq, kind: 'x' })).error.code, 'bad_move');
  // 실시간 이벤트에도 순서가 없음
  const updates = () => sock.events.filter((e) => e.event === 'game.updated' && e.data.id === m.id);
  await until(() => updates().some((e) => e.data.seed === started.seed), '출발 알림');
  assert.ok(updates().every((e) => !JSON.stringify(e.data).includes('"order"')));
  // 마감을 당겨 결과 공개
  srv.db.prepare('UPDATE games SET deadline_at = ? WHERE message_id = ?').run(new Date(Date.now() + 80).toISOString(), m.id);
  srv.restoreGameTimers();
  const done = await until(async () => { const { game } = await look(T.pub, m.id); return game.status === 'ended' && game; }, '마감에 결과 공개');
  assert.ok(Date.now() < Date.parse(started.deadline), '처음 마감(스무 초 남짓 뒤)이 아니라 당긴 마감에 끝남');
  assert.deepEqual(done.result.order, mine.order);
  assert.deepEqual(done.result.finishMs, mine.finishMs);
  assert.equal(done.result.order.length, 10);
  assert.equal(verifyFairness(done).status, 'verified');
  assert.equal(verifyFairness({ ...done, result: { ...done.result, order: [...done.result.order].reverse() } }).status, 'mismatch');
  sock.close();
});

test('핀볼 경주: 설정 검사(구슬 2~30, 맵), 1:1 대화 불가, 시간 맞추기 경로', async () => {
  assert.equal((await open(T.plan, { type: 'marble', labels: ['a'], config: { count: 1, map: 'grove' } })).error.code, 'bad_game');
  assert.equal((await open(T.plan, { type: 'marble', labels: ['a', 'b'], config: { count: 2, map: 'moon' } })).error.code, 'bad_game');
  const many = Array.from({ length: 31 }, (_, i) => `항목${i}`);
  assert.equal((await open(T.plan, { type: 'marble', labels: many, config: { count: 31, map: 'grove' } })).error.code, 'bad_game');
  const dm = (await call('POST', '/api/dm', { userId: ID.back }, T.plan)).room.id;
  assert.equal((await open(T.plan, { type: 'marble', labels: ['a', 'b'], config: { count: 2, map: 'grove' } }, dm)).error.code, 'game_not_in_dm');
  const before = Date.now();
  const clock = await call('GET', '/api/games/clock', null, T.pub);
  assert.ok(clock.now >= before - 5 && clock.now <= Date.now() + 5);
  assert.equal((await call('GET', '/api/games/clock')).error.code, 'unauthorized');
});

test('핀볼 경주: 30개 경주도 출발(서버가 끝까지 계산)이 한도 안', async () => {
  const labels = Array.from({ length: 30 }, (_, i) => `구슬${i + 1}`);
  for (const map of ['grove', 'stairs', 'hourglass']) {
    const m = (await open(T.back, { type: 'marble', labels, config: { count: 30, map, rule: 'last' } })).messages[0];
    const watch = stopwatch();
    const g = (await act(T.back, m.id, 'start', { salt: newSalt() })).game;
    const took = watch();
    assert.equal(g.status, 'running');
    assert.ok(took < 1500, `${map} ${took.toFixed(0)}ms`);
    // 정리: 글을 지우면 카드와 함께 취소(진행 중 게임 수 한도를 비움)
    srv.db.prepare("UPDATE games SET status = 'ended' WHERE message_id = ?").run(m.id);
  }
});

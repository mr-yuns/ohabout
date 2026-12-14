// 대화방 게임 검토 결함 고침(서버). 항목마다 고치기 전에는 실패하던 재현 시나리오예요.
// ① 심판 스위치를 끄면 이미 열린 판에서도 AI 를 쓰지 않고 멈춤('denied', 판을 연 사람이 자기 AI 를 고른 판은 예외)
// ② 바로 시작하는 게임도 서버가 salt 를 보기 전에 씨앗 약속을 줘요(모든 종류: 약속 → salt → 공개)
// ③ 채널에서 빠진 사람은 모집·진행 판에서 나감, 심판이면 멈춤('gone')
// ④ 멈춘 끝말잇기에서 판정 받던 사람이 나가면 진행 중으로 돌리고 마감을 다시 걸어요
// ⑤ 숨김 출제 게임은 참가자를 새 심판으로 고를 수 없음 · 라이어 config.referee 는 서버가 정함
// ⑥ 사람끼리 판정의 표끼리 차례 번호로 막히지 않음
// ⑦ 판정 상한(게임당): 맡을 때 세고, …/job·…/judge 에서도 보고, 서버를 다시 켜도 보류한 일이 나가지 않음. 시간당 한도는 없음
// ⑧ 메모리: 취소·방 삭제 때 맡기를 지우고, 행동 속도 기록도 오래된 것을 지움
// ⑨ 모집·멈춤 판은 30분 동안 아무 일이 없으면 저절로 취소(까닭 'idle')
// ⑩ 마피아 밤 행동은 공개 이벤트를 보내지 않음
// ⑪ 참가자를 정한 바로 시작은 바로 결정 게임만
// ⑫ 다시 보낼 때 앞 시도의 salt 를 새 약속과 함께 보내지 않음(약속마다 잠그기 계층이 새 salt)
// ⑬ 같은 clientId 로 다시 올려 서버가 repeated 로 돌려주면 처음 시도의 약속과 견줌(모르면 공개된 씨앗만 확인)
// ⑭ 약속 없음(옛 앱)과 약속 만료를 나눔: 만료면 앱이 새 약속·새 salt 로 한 번 저절로 다시
// ⑮ 계정을 지우면 그 사람이 속한 방의 게임에서 나감 처리, 심판 판정 기록(game_judge_runs)도 지움
import { gameConsent } from './support/gameConsent.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { appClient } from './support/client.js';
import { createRoomServer } from '../src/server.js';
import { newSalt, seedHashOf, verifyFairness } from '../src/games/index.mjs';

let srv, base;
const T = {};
const ID = {};
const NAMES = ['u1', 'u2', 'u3', 'u4', 'u5', 'u6'];
const dbPath = join(mkdtempSync(join(tmpdir(), 'ohabout-fixes-')), 'room.db');
// 오간 요청·응답을 순서대로 적어 둬요(②: 씨앗 약속 → salt 순서를 봄)
const traffic = [];
let tamperSeed = false; // ②: 서버가 약속과 다른 seedHash 로 게임을 만든 것처럼 응답을 바꿔요(앱이 알아채는지)
// ⑫~⑭: 요청 하나에 끼어들어요. hook(method, path, body) 가 { reply } 면 서버 대신 그 값으로 답하고, { body } 면 그 값을 보내고,
// { after } 면 받은 응답을 그 함수로 바꿔요(던지면 응답이 끊긴 것과 같음). null 이면 그대로 보내요.
let hook = null;
async function rawCall(method, path, body, token) {
  const h = hook?.(method, path, body) || {};
  if (h.reply) {
    traffic.push({ method, path, body, out: h.reply });
    return h.reply;
  }
  if (h.body) body = h.body;
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const out = { status: res.status, ...(await res.json()) };
  if (tamperSeed && method === 'POST' && path.endsWith('/messages') && out.messages?.[0]?.game) out.messages[0].game = { ...out.messages[0].game, seedHash: 'f'.repeat(64) };
  traffic.push({ method, path, body, out });
  return h.after ? h.after(out) : out;
}
const call = appClient(rawCall);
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
  srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com', dbPath });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  await call('POST', '/api/signup', { email: 'plan@example.com', name: '정기획', password: 'password-test-1' });
  T.plan = (await call('POST', '/api/login', { email: 'plan@example.com', password: 'password-test-1' })).token;
  for (const k of NAMES) await call('POST', '/api/signup', { email: `${k}@example.com`, name: `사람${k.slice(1)}`, password: 'password-test-2' });
  const pending = (await call('GET', '/api/admin/users', null, T.plan)).users.filter((u) => u.status === 'pending');
  await call('POST', `/api/admin/users/${pending.find((u) => u.email === 'u1@example.com').id}`, { status: 'active', orgAdmin: true }, T.plan);
  T.u1 = (await call('POST', '/api/login', { email: 'u1@example.com', password: 'password-test-2' })).token;
  for (const u of pending.filter((x) => x.email !== 'u1@example.com')) await rawCall('PATCH', `/api/org/users/${u.id}`, { status: 'active', spaceKeys: [] }, T.u1);
  for (const k of NAMES) T[k] = (await call('POST', '/api/login', { email: `${k}@example.com`, password: 'password-test-2' })).token;
  for (const u of (await call('GET', '/api/admin/users', null, T.plan)).users) ID[u.email.split('@')[0]] = u.id;
  T.room = await newRoom('고침', NAMES);
});
after(() => srv.close?.());

// AI: 기획·u1·u2 는 Claude, u5 는 Codex(심판이 될 수 있음), 나머지는 없음
const AI = { plan: 'claude', u1: 'claude', u2: 'claude', u5: 'codex' };
async function newRoom(title, names) {
  const room = (await call('POST', '/api/rooms', { title, visibility: 'private', invite: names.map((k) => ({ userId: ID[k] })) }, T.plan)).room.id;
  await call('POST', `/api/rooms/${room}/join`, { role: '', ai: AI.plan }, T.plan);
  for (const k of names) await call('POST', `/api/rooms/${room}/join`, { role: '', ai: AI[k] || 'none' }, T[k]);
  await gameConsent(call, room, [T.plan, ...names.map((k) => T[k])], ['claude', 'codex']);
  return room;
}
const R = (room = T.room) => `/api/rooms/${room}`;
const post = (token, game, room) => call('POST', `${R(room)}/messages`, { kind: 'chat', body: '', game }, token);
const act = (token, gid, path, body = {}, room) => call('POST', `${R(room)}/games/${gid}/${path}`, body, token);
const look = async (token, gid, room) => (await call('GET', `${R(room)}/games/${gid}`, null, token)).game;
const tokenOf = (id) => (id === ID.plan ? T.plan : T[Object.keys(ID).find((k) => ID[k] === id)]);
const setReferee = (token, value) => call('PUT', '/api/me/settings/gameReferee', { value: { allow: true, hourly: 120, ...value } }, token);
const pullDeadline = async (gid) => {
  srv.db.prepare('UPDATE games SET deadline_at = ? WHERE message_id = ?').run(new Date(Date.now() + 60).toISOString(), gid);
  srv.restoreGameTimers();
  await wait(250);
};
const finish = async (gid, room) => {
  const g = await look(T.plan, gid, room);
  if (g.status === 'open' || g.status === 'running' || g.status === 'paused') {
    // 진행 중이면 [여기서 끝내기](만든 사람·심판), 그럴 수 없으면 채널을 만든 사람(기획)이 취소해요
    let out = g.status === 'open' ? null : await act(T.plan, gid, 'end', {}, room);
    if (!out || out.error) out = await act(T.plan, gid, 'cancel', {}, room);
    assert.ok(!out.error, out.error?.message);
  }
};
/** 끝말잇기 하나를 열어 시작해요(players 는 기획 말고 더할 사람 이름) */
async function wordchain(referee, names, room) {
  const w = (await post(T.plan, { type: 'wordchain', title: '말', config: { lives: 2 }, referee }, room)).messages[0];
  for (const k of names) await act(T[k], w.id, 'join', {}, room);
  return (await act(T.plan, w.id, 'start', { salt: newSalt() }, room)).game;
}
const sayWord = async (g, word, room) => {
  const out = await act(tokenOf(g.state.turn), g.id, 'move', { turnSeq: g.turnSeq, kind: 'word', data: { word: `${g.state.letter}${word}` } }, room);
  assert.ok(!out.error, out.error?.message);
  return out.game;
};

test('① 심판 스위치: 진행 중에 끄면 일을 보내지 않고 맡기·판정도 막고 곧 멈춤(denied), 시작할 때도 같고, 판을 연 사람이 자기 AI 를 고른 판은 예외', async () => {
  const mac = await ws(T.u1);
  let g = await wordchain(ID.u1, ['u3', 'u4']);
  g = await sayWord(g, '차');
  assert.equal(g.phase, 'judging');
  await wait(80);
  assert.ok(mac.events.some((e) => e.event === 'game.judge' && e.data.gameId === g.id), '켜져 있을 때는 일을 받음');
  // 심판 주인이 스위치를 꺼요: 이미 받은 일도 서버가 다시 봐서 막아요
  await setReferee(T.u1, { allow: false });
  assert.equal((await call('GET', `${R()}/games/${g.id}/job`, null, T.u1)).job, null);
  assert.equal((await act(T.u1, g.id, 'judge-claim', { job: g.state.job.id, device: 'mac-a' })).error.code, 'referee_off');
  assert.equal((await act(T.u1, g.id, 'judge', { job: g.state.job.id, verdict: 'accept' })).error.code, 'referee_off');
  assert.ok(!(await call('GET', '/api/me/games/jobs', null, T.u1)).jobs.some((j) => j.gameId === g.id));
  await pullDeadline(g.id);
  g = await look(T.plan, g.id);
  assert.equal(g.status, 'paused');
  assert.deepEqual(g.state.pause, { reason: 'denied', task: 'judge_word' });
  // 멈춤 선택지는 그대로: 허용한 사람(u2)의 AI 로 바꾸면 이어 가요
  g = (await act(T.u3, g.id, 'referee', { userId: ID.u2 })).game;
  assert.equal(g.status, 'running');
  await finish(g.id);
  // 시작할 때도: 모집 중에 심판이 스위치를 끈 판을 시작하면 출제 일을 보내지 않고 곧 멈춰요(만들 때는 켜져 있었음)
  await setReferee(T.u1, {});
  const q = (await post(T.plan, { type: 'quiz', title: '퀴즈', config: { count: 5 }, referee: ID.u1 })).messages[0];
  await act(T.u3, q.id, 'join');
  await setReferee(T.u1, { allow: false });
  mac.events.length = 0;
  g = (await act(T.plan, q.id, 'start', { salt: newSalt() })).game;
  assert.ok(Date.parse(g.deadline) - Date.now() <= 3500, '45초를 기다리지 않고 곧 마감');
  await wait(80);
  assert.ok(!mac.events.some((e) => e.event === 'game.judge'));
  await pullDeadline(q.id);
  assert.equal((await look(T.plan, q.id)).state.pause.reason, 'denied');
  await finish(q.id);
  // 예외: 판을 연 사람이 자기 AI 를 심판으로 고른 판은 스위치를 꺼도 그대로(내 판에는 내 AI)
  const planMac = await ws(T.plan);
  await setReferee(T.plan, { allow: false });
  const own = (await post(T.plan, { type: 'quiz', title: '내 퀴즈', config: { count: 5 }, referee: ID.plan })).messages[0];
  await act(T.u3, own.id, 'join');
  g = (await act(T.plan, own.id, 'start', { salt: newSalt() })).game;
  await wait(80);
  assert.ok(planMac.events.some((e) => e.event === 'game.judge' && e.data.gameId === own.id));
  const job = await call('GET', `${R()}/games/${own.id}/job`, null, T.plan);
  assert.equal(job.job.task, 'make_quiz');
  assert.equal(job.selfAppointed, true, 'Mac 도 내 설정과 상관없이 돌려요');
  await finish(own.id);
  await setReferee(T.plan, {});
  await setReferee(T.u1, {});
  await shut(planMac);
  await shut(mac);
});

test('② 씨앗 약속: 모든 종류에서 서버의 seedHash 가 salt 보다 먼저 앱에 오고, 공개된 씨앗이 그 약속과 같음 · 약속 없이·남의 약속·두 번 쓰기는 막힘', async () => {
  // 종류마다 판을 열고 끝까지(또는 취소) 가요. 그동안 오간 것을 traffic 에서 봐요.
  const flows = {
    wheel: async () => (await post(T.plan, { type: 'wheel', labels: ['김밥', '라멘'], config: { count: 2 }, salt: newSalt() })).messages[0].id,
    dice: async () => (await post(T.plan, { type: 'dice', config: { reroll: false }, players: [ID.plan, ID.u3], salt: newSalt() })).messages[0].id,
    lots: async () => (await post(T.plan, { type: 'lots', config: { wins: 1 }, players: [ID.plan, ID.u3], salt: newSalt() })).messages[0].id,
    rps: async () => {
      const id = (await post(T.plan, { type: 'rps', config: { target: 'lose' } })).messages[0].id;
      await act(T.u3, id, 'join', { salt: newSalt() });
      await act(T.plan, id, 'start', { salt: newSalt() });
      return id;
    },
    marble: async () => {
      const id = (await post(T.plan, { type: 'marble', labels: ['a', 'b'], config: { count: 2, map: 'grove', rule: 'first', source: 'custom' } })).messages[0].id;
      await act(T.plan, id, 'start', { salt: newSalt() });
      return id;
    },
    omok: async () => {
      const id = (await post(T.plan, { type: 'omok', config: {} })).messages[0].id;
      await act(T.u3, id, 'join', { salt: newSalt() });
      return id;
    },
  };
  for (const type of ['wordchain', 'choseong', 'quiz', 'twenty']) {
    flows[type] = async () => {
      const id = (await post(T.plan, { type, config: {}, referee: ID.plan })).messages[0].id;
      await act(T.u3, id, 'join');
      await act(T.plan, id, 'start', { salt: newSalt() });
      return id;
    };
  }
  flows.liar = async () => {
    const id = (await post(T.plan, { type: 'liar', config: {} })).messages[0].id;
    for (const k of ['u3', 'u4']) await act(T[k], id, 'join');
    await act(T.plan, id, 'start', { salt: newSalt() });
    return id;
  };
  flows.mafia = async () => {
    const id = (await post(T.plan, { type: 'mafia', config: {} })).messages[0].id;
    for (const k of ['u3', 'u4', 'u5', 'u6']) await act(T[k], id, 'join');
    await act(T.plan, id, 'start', { salt: newSalt() });
    return id;
  };
  for (const [type, run] of Object.entries(flows)) {
    const from = traffic.length;
    const id = await run();
    const marble = type === 'marble';
    if (!marble) await finish(id);
    const g = await look(T.plan, id);
    assert.ok(g.seed, `${type}: 씨앗 공개`);
    assert.equal(seedHashOf(g.seed), g.seedHash, type);
    const log = traffic.slice(from);
    // salt 가 처음 서버로 간 요청과, 그보다 앞서 이 게임의 seedHash 를 앱이 받은 응답
    const saltAt = log.findIndex((t) => typeof t.body?.salt === 'string' || typeof t.body?.meta?.game?.salt === 'string');
    const hashAt = log.findIndex((t) => t.out?.seedHash === g.seedHash || t.out?.messages?.[0]?.game?.seedHash === g.seedHash);
    assert.ok(saltAt >= 0, `${type}: salt 를 보냄`);
    assert.ok(hashAt >= 0 && hashAt < saltAt, `${type}: 약속(${hashAt})이 salt(${saltAt})보다 먼저`);
    if (log[saltAt].path.endsWith('/messages')) {
      // 바로 시작: salt 를 실은 만들기 요청이 앞서 받은 약속 번호를 쓰고, 그 약속이 이 게임의 seedHash
      assert.equal(log[hashAt].path, `${R()}/games/commit`, type);
      assert.equal(log[saltAt].body.meta.game.commit, log[hashAt].out.commit, type);
    }
    if (g.status === 'ended') assert.equal(verifyFairness(await look(T.plan, id)).status, 'verified', type);
  }
  // 서버: 바로 시작 요청에 약속이 없거나, 남의 약속이거나, 이미 쓴 약속이면 막아요(앱을 거치지 않은 요청)
  const app = call.content(T.plan);
  const body = { kind: 'chat', body: '', game: { type: 'dice', config: {}, players: [ID.plan, ID.u3], salt: newSalt() } };
  const sealed = await app.seal('POST', `${R()}/messages`, body);
  const used = sealed.meta.game.commit;
  const bare = { ...sealed, meta: { ...sealed.meta, game: { ...sealed.meta.game, commit: undefined } } };
  assert.equal((await rawCall('POST', `${R()}/messages`, bare, T.plan)).error.code, 'bad_commit');
  // ⑭에서 오류 코드를 나눴어요: 약속 번호는 왔지만 쓸 수 없는 것(남의 약속·이미 쓴 약속·만료)은 commit_expired(앱이 새 약속으로 한 번 다시 해요)
  assert.equal((await rawCall('POST', `${R()}/messages`, sealed, T.u3)).error.code, 'commit_expired', '남의 약속');
  const ok = await rawCall('POST', `${R()}/messages`, sealed, T.plan);
  assert.ok(!ok.error, ok.error?.message);
  // ⑭와 같은 까닭으로 commit_expired(이미 쓴 약속)
  assert.equal((await rawCall('POST', `${R()}/messages`, sealed, T.plan)).error.code, 'commit_expired', '한 번만');
  assert.equal(used.length, 32);
  await finish(ok.messages[0].id);
  // 앱(잠그기 계층 content.mjs, Mac·폰 공용): 만든 게임의 seedHash 가 salt 를 보내기 전에 받은 약속과 다르면 알아채요
  tamperSeed = true;
  const from = traffic.length;
  const bad = await post(T.plan, { type: 'wheel', labels: ['a', 'b'], config: { count: 2 }, salt: newSalt() });
  tamperSeed = false;
  assert.equal(bad.error?.code, 'seed_mismatch');
  await finish(traffic.slice(from).find((t) => t.path.endsWith('/messages')).out.messages[0].id);
});

test('③ 채널에서 빠지면: 모집 판에서 빠지고 남은 첫 참가자가 맡고, 진행 판은 나감, 심판이면 기다리던 일이 멈춤(gone)', async () => {
  const room = await newRoom('빠짐', ['u1', 'u2', 'u3', 'u4']);
  // 모집 판: 연 사람(u3)이 채널을 나가면 참가자에서 빠지고 [시작]은 u4 에게
  const d = (await post(T.u3, { type: 'dice', config: {} }, room)).messages[0];
  await act(T.u4, d.id, 'join', {}, room);
  await act(T.u2, d.id, 'join', {}, room);
  assert.ok(!(await call('POST', `${R(room)}/leave`, {}, T.u3)).error);
  let g = await look(T.plan, d.id, room);
  assert.deepEqual(g.players.map((p) => p.userId), [ID.u4, ID.u2]);
  assert.equal((await act(T.u4, d.id, 'start', { salt: newSalt() }, room)).game.status, 'running');
  await finish(d.id, room);
  // 진행 판의 참가자가 나가면 규칙 모듈의 나감(끝말잇기: 살아 있는 사람에서 빠짐)
  let w = await wordchain(ID.plan, ['u2', 'u4'], room);
  assert.ok(!(await call('POST', `${R(room)}/leave`, {}, T.u2)).error);
  w = await look(T.plan, w.id, room);
  assert.ok(!w.players.some((p) => p.userId === ID.u2));
  assert.ok(!w.state.alive.includes(ID.u2));
  await finish(w.id, room);
  // 심판(u1)이 나가면 기다리던 판정 일이 바로 멈춤(gone), 심판 바꾸기로 이어 가요
  const mac = await ws(T.u1);
  w = await wordchain(ID.u1, ['u4'], room);
  w = await sayWord(w, '차', room);
  assert.equal(w.phase, 'judging');
  assert.ok(!(await call('POST', `${R(room)}/leave`, {}, T.u1)).error);
  w = await look(T.plan, w.id, room);
  assert.equal(w.status, 'paused');
  assert.equal(w.state.pause.reason, 'gone');
  assert.equal((await act(T.plan, w.id, 'referee', { userId: ID.plan }, room)).game.status, 'running');
  await finish(w.id, room);
  await shut(mac);
});

test('④ 멈춘 끝말잇기에서 판정 받던 사람이 나가면 진행 중으로 돌리고 차례 마감을 다시 걸어요', async () => {
  // 심판 Mac 꺼짐 → 곧 멈춤
  let g = await wordchain(ID.u1, ['u3', 'u4']);
  g = await sayWord(g, '차');
  const author = g.state.job.userId;
  await pullDeadline(g.id);
  g = await look(T.plan, g.id);
  assert.equal(g.status, 'paused');
  g = (await act(tokenOf(author), g.id, 'leave')).game;
  assert.equal(g.status, 'running', '멈춘 채 차례만 바뀌지 않음');
  assert.equal(g.phase, 'turn');
  assert.equal(g.state.pause, null);
  assert.ok(g.deadline && Date.parse(g.deadline) - Date.now() > 15000, '차례 20초를 다시 걸어요');
  assert.ok(g.waiting.length === 1 && g.waiting[0] !== author);
  await pullDeadline(g.id);
  assert.equal((await look(T.plan, g.id)).status, 'running', '마감이 돌아 다음 사람으로');
  await finish(g.id);
  // 스무고개: 질문한 사람이 나가도 그 질문 판정은 남아 멈춘 그대로(심판을 바꾸면 이어 가요)
  const t = (await post(T.plan, { type: 'twenty', config: {}, referee: ID.u1 })).messages[0];
  for (const k of ['u3', 'u4']) await act(T[k], t.id, 'join');
  g = (await act(T.plan, t.id, 'start', { salt: newSalt() })).game;
  assert.equal((await act(T.u1, t.id, 'hidden', { job: g.state.job.id, data: { answer: '사과' } })).status, 200);
  g = await look(T.plan, t.id);
  const asker = g.state.turn;
  g = (await act(tokenOf(asker), t.id, 'move', { turnSeq: g.turnSeq, kind: 'ask', data: { text: '먹는 건가요?' } })).game;
  await pullDeadline(t.id);
  g = (await act(tokenOf(asker), t.id, 'leave')).game;
  assert.equal(g.status, 'paused');
  assert.equal(g.state.job.task, 'answer_question');
  await finish(t.id);
});

test('⑤ 숨김 출제 게임의 심판 바꾸기는 참가자 AI 를 막고, 라이어 config.referee 는 서버가 정해요', async () => {
  const q = (await post(T.plan, { type: 'quiz', config: { count: 5 }, referee: ID.u1 })).messages[0];
  await act(T.u2, q.id, 'join');
  await act(T.plan, q.id, 'start', { salt: newSalt() });
  await pullDeadline(q.id);
  assert.equal((await look(T.plan, q.id)).status, 'paused');
  assert.equal((await act(T.plan, q.id, 'referee', { userId: ID.u2 })).error.code, 'referee_is_player');
  assert.equal((await act(T.plan, q.id, 'referee', { userId: ID.plan })).error.code, 'referee_is_player');
  assert.equal((await act(T.plan, q.id, 'referee', { userId: ID.u5 })).game.status, 'running', '참가하지 않는 사람의 AI 는 돼요');
  await finish(q.id);
  // 끝말잇기(숨김 출제가 아님)는 참가자의 AI 로도 바꿀 수 있어요
  let w = await wordchain(ID.u1, ['u2']);
  w = await sayWord(w, '차');
  await pullDeadline(w.id);
  assert.equal((await act(T.plan, w.id, 'referee', { userId: ID.u2 })).game.status, 'running');
  await finish(w.id);
  // 라이어: 앱이 보낸 config.referee 는 쓰지 않고 서버가 심판 주인 번호를 적어요
  const l = (await post(T.plan, { type: 'liar', config: { rounds: 1, category: 'food', referee: ID.u3 }, referee: ID.plan })).messages[0];
  assert.equal(l.game.config.referee, ID.plan);
  const none = (await post(T.plan, { type: 'liar', config: { referee: ID.u3 } })).messages[0];
  assert.equal(none.game.config.referee, undefined);
  await finish(l.id);
  await finish(none.id);
});

test('⑥ 사람끼리 판정: 차례가 있는 게임에서도 표끼리 차례 번호로 막히지 않아요', async () => {
  let g = await wordchain(ID.u1, ['u3', 'u4']);
  g = await sayWord(g, '차');
  g = (await act(T.u1, g.id, 'judge', { job: g.state.job.id, verdict: 'unsure' })).game;
  assert.equal(g.phase, 'vote');
  const voters = g.state.vote.voters.filter((id) => id !== g.state.vote.items[0].userId);
  assert.equal(voters.length, 2);
  const seq = g.turnSeq;
  const first = await act(tokenOf(voters[0]), g.id, 'move', { turnSeq: seq, kind: 'vote', data: { key: 'w', ok: true } });
  assert.ok(!first.error, first.error?.message);
  const second = await act(tokenOf(voters[1]), g.id, 'move', { turnSeq: seq, kind: 'vote', data: { key: 'w', ok: true } });
  assert.ok(!second.error, `같은 화면에서 낸 두 번째 표(${second.error?.code})`);
  assert.equal(second.game.phase, 'turn', '모두 던지면 바로 정해요');
  assert.equal(second.game.state.last.ok, true);
  await finish(g.id);
});

test('⑦ 판정 상한: 맡을 때 세고, …/job·…/judge 도 DB 로 다시 보고, 서버를 다시 켜도 보류한 일이 나가지 않아요(게임당 200회, 시간당 한도는 없음)', async () => {
  const mac = await ws(T.u1);
  await setReferee(T.u1, { hourly: 60 }); // 옛 앱이 보내는 시간당 값은 세지 않아요
  const ins = srv.db.prepare("INSERT INTO game_moves (game_id, seq, user_id, kind, data, created_at) VALUES (?, ?, ?, 'verdict', '{}', ?)");
  const old = new Date(Date.now() - 2 * 3600e3).toISOString();
  // 이 판에서 199번을 쓴 것으로 흉내 내요: 일은 나가고, 맡으면 200번째로 세요(판정을 보내지 않고 놓아도)
  let a = await wordchain(ID.u1, ['u3']);
  for (let i = 0; i < 199; i++) ins.run(a.id, 3000 + i, ID.u1, old);
  a = await sayWord(a, '차');
  assert.equal((await call('GET', `${R()}/games/${a.id}/job`, null, T.u1)).job.id, a.state.job.id);
  assert.equal((await act(T.u1, a.id, 'judge-claim', { job: a.state.job.id, device: 'mac-a' })).status, 200);
  assert.equal((await act(T.u1, a.id, 'judge-claim', { job: a.state.job.id, device: 'mac-a', release: true })).status, 200);
  // 이미 맡은 일은 자기 몫으로 셌으니 판정은 받아요
  assert.equal((await act(T.u1, a.id, 'judge', { job: a.state.job.id, verdict: 'accept', device: 'mac-a' })).status, 200);
  // 같은 판의 다음 일은 상한에 걸려 나가지 않아요
  mac.events.length = 0;
  a = await sayWord(await look(T.plan, a.id), '비');
  await wait(80);
  assert.ok(!mac.events.some((e) => e.event === 'game.judge' && e.data.gameId === a.id), '상한: 일을 보내지 않음');
  assert.equal((await call('GET', `${R()}/games/${a.id}/job`, null, T.u1)).job, null);
  // 맡지 않은 채(옛 앱) 상한이 찬 뒤 온 판정은 …/judge 에서 막아요
  assert.equal((await act(T.u1, a.id, 'judge', { job: a.state.job.id, verdict: 'accept' })).error.code, 'judge_limit');
  // 서버를 다시 켜도(보류 표시가 메모리에 없어도) DB 로 다시 봐서 일이 나가지 않고, 마감에서 limit 으로 멈춰요
  await new Promise((r) => mac.once('close', r).close());
  await srv.close();
  srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com', dbPath });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  assert.equal((await call('GET', `${R()}/games/${a.id}/job`, null, T.u1)).job, null, '다시 켠 뒤 …/job');
  assert.ok(!(await call('GET', '/api/me/games/jobs', null, T.u1)).jobs.some((j) => j.gameId === a.id), '다시 켠 뒤 밀린 일 목록');
  assert.equal((await act(T.u1, a.id, 'judge-claim', { job: a.state.job.id, device: 'mac-b' })).error.code, 'judge_limit');
  await pullDeadline(a.id);
  a = await look(T.plan, a.id);
  assert.equal(a.status, 'paused');
  assert.deepEqual(a.state.pause, { reason: 'limit', task: 'judge_word', per: 'game', max: 200 });
  srv.db.prepare('DELETE FROM game_moves WHERE game_id = ? AND seq >= 3000').run(a.id);
  await finish(a.id);
  await setReferee(T.u1, {});
});

test('⑧ 메모리: 취소·끝·방 삭제 때 맡기와 타이머를 지우고, 오래된 행동 속도 기록도 지워요', async () => {
  let g = await wordchain(ID.plan, ['u3']);
  g = await sayWord(g, '차');
  assert.equal((await act(T.plan, g.id, 'judge-claim', { job: g.state.job.id, device: 'mac-a' })).status, 200);
  assert.equal(srv.gameMemory().claims, 1);
  await act(T.plan, g.id, 'cancel');
  assert.equal(srv.gameMemory().claims, 0, '취소하면 맡기를 지움');
  // 방 삭제: 나 혼자인 방의 판에서 맡은 뒤 방을 지우면 맡기·타이머가 남지 않아요
  const solo = (await call('POST', '/api/rooms', { title: '혼자', visibility: 'private', invite: [] }, T.plan)).room.id;
  await call('POST', `${R(solo)}/join`, { role: '', ai: 'claude' }, T.plan);
  await gameConsent(call, solo, [T.plan], ['claude']);
  const q = (await post(T.plan, { type: 'quiz', config: { count: 5 }, referee: ID.plan }, solo)).messages[0];
  await call('POST', `${R(solo)}/games/${q.id}/join`, {}, T.plan).catch(() => {});
  srv.db.prepare("INSERT OR IGNORE INTO game_players (game_id, user_id, seat, joined_at) VALUES (?, ?, 1, ?)").run(q.id, ID.u3, new Date().toISOString());
  g = (await act(T.plan, q.id, 'start', { salt: newSalt() }, solo)).game;
  assert.equal((await act(T.plan, q.id, 'judge-claim', { job: g.state.job.id, device: 'mac-a' }, solo)).status, 200);
  const before = srv.gameMemory();
  assert.equal(before.claims, 1);
  assert.ok(!(await call('DELETE', R(solo), null, T.plan)).error);
  const after = srv.gameMemory();
  assert.equal(after.claims, 0, '방 삭제 때 맡기를 지움');
  assert.equal(after.timers, before.timers - 1, '방 삭제 때 타이머를 지움');
});

test('⑧ 행동 속도 기록: 10초 넘게 쉬는 사람 줄은 지워요', async () => {
  // 속도 제한을 켠 서버를 따로 띄워요(다른 시험은 끔). 시계는 Date.now 를 앞당겨 흉내 내요.
  const fast = createRoomServer({ rateLimit: true, allowedDomain: 'example.com', dbPath: join(mkdtempSync(join(tmpdir(), 'ohabout-rate-')), 'room.db') });
  await new Promise((r) => fast.server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${fast.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const res = await fetch(url + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  const c = appClient(raw);
  const realNow = Date.now;
  try {
    await c('POST', '/api/signup', { email: 'a@example.com', name: '가', password: 'password-test-1' });
    const ta = (await c('POST', '/api/login', { email: 'a@example.com', password: 'password-test-1' })).token;
    await c('POST', '/api/signup', { email: 'b@example.com', name: '나', password: 'password-test-2' });
    const bId = (await c('GET', '/api/admin/users', null, ta)).users.find((u) => u.email === 'b@example.com').id;
    await c('POST', `/api/admin/users/${bId}`, { status: 'active', orgAdmin: true }, ta);
    const tb = (await c('POST', '/api/login', { email: 'b@example.com', password: 'password-test-2' })).token;
    const room = (await c('POST', '/api/rooms', { title: '속도', visibility: 'private', invite: [{ userId: bId }] }, ta)).room.id;
    await c('POST', `/api/rooms/${room}/join`, { role: '', ai: 'none' }, tb);
    const d = (await c('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '', game: { type: 'dice', config: { reroll: false } } }, ta)).messages[0];
    await c('POST', `/api/rooms/${room}/games/${d.id}/join`, {}, tb);
    let g = (await c('POST', `/api/rooms/${room}/games/${d.id}/start`, { salt: newSalt() }, ta)).game;
    g = (await c('POST', `/api/rooms/${room}/games/${d.id}/move`, { turnSeq: g.turnSeq, kind: 'roll' }, ta)).game;
    assert.equal(fast.gameMemory().moveTimes, 1);
    Date.now = () => realNow() + 11000;
    await c('POST', `/api/rooms/${room}/games/${d.id}/move`, { turnSeq: g.turnSeq, kind: 'roll' }, tb);
    assert.equal(fast.gameMemory().moveTimes, 1, '쉬던 사람(가)의 줄은 지우고 방금 둔 사람(나)만');
  } finally {
    Date.now = realNow;
    await fast.close();
  }
});

test('⑨ 모집·멈춤 판은 30분 동안 아무 일이 없으면 저절로 취소(까닭 idle), 진행 중인 판은 게임 규칙의 마감대로', async () => {
  const back = new Date(Date.now() - 31 * 60e3).toISOString();
  const d = (await post(T.plan, { type: 'dice', config: {} })).messages[0];
  await act(T.u3, d.id, 'join');
  assert.equal((await look(T.plan, d.id)).auto, undefined, '모집 카드의 auto 는 그대로(가위바위보·구슬 경주만)');
  srv.db.prepare('UPDATE games SET created_at = ? WHERE message_id = ?').run(back, d.id);
  srv.db.prepare('UPDATE game_players SET joined_at = ? WHERE game_id = ?').run(back, d.id);
  srv.restoreGameTimers();
  await wait(250);
  let g = await look(T.plan, d.id);
  assert.equal(g.status, 'cancelled');
  assert.equal(g.cancelReason, 'idle');
  assert.ok(g.seed, '씨앗 공개');
  // 멈춘 판
  let w = await wordchain(ID.u1, ['u3']);
  w = await sayWord(w, '차');
  await pullDeadline(w.id);
  assert.equal((await look(T.plan, w.id)).status, 'paused');
  for (const sql of ['UPDATE games SET created_at = ?1, started_at = ?1 WHERE message_id = ?2', 'UPDATE game_players SET joined_at = ?1 WHERE game_id = ?2', 'UPDATE game_moves SET created_at = ?1 WHERE game_id = ?2']) srv.db.prepare(sql).run(back, w.id);
  srv.restoreGameTimers();
  await wait(250);
  g = await look(T.plan, w.id);
  assert.equal(g.status, 'cancelled');
  assert.equal(g.cancelReason, 'idle');
  assert.equal(verifyFairness(g).status, 'verified', '취소된 판도 다시 계산이 같음');
  // 사람이 취소한 판에는 까닭이 없어요
  const m = (await post(T.plan, { type: 'dice', config: {} })).messages[0];
  assert.equal((await act(T.plan, m.id, 'cancel')).game.cancelReason, undefined);
});

test('⑩ 마피아 밤 행동은 공개 상태가 그대로라 모두에게 game.updated 를 보내지 않아요(비밀 칸이 바뀐 사람에게만 game.private)', async () => {
  const players = [ID.plan, ID.u3, ID.u4, ID.u5, ID.u6];
  const socks = {};
  for (const id of players) socks[id] = await ws(tokenOf(id));
  const m = (await post(T.plan, { type: 'mafia', config: {} })).messages[0];
  for (const k of ['u3', 'u4', 'u5', 'u6']) await act(T[k], m.id, 'join');
  let g = (await act(T.plan, m.id, 'start', { salt: newSalt() })).game;
  const roles = {};
  for (const id of players) roles[id] = (await call('GET', `${R()}/games/${g.id}`, null, tokenOf(id))).mine.secrets.role.role;
  const mafia = players.find((id) => roles[id] === 'mafia');
  const target = players.find((id) => roles[id] === 'citizen');
  await wait(100);
  for (const s of Object.values(socks)) s.events.length = 0;
  const out = await act(tokenOf(mafia), g.id, 'move', { turnSeq: g.turnSeq, kind: 'night', data: { target } });
  assert.ok(!out.error, out.error?.message);
  assert.equal(out.game.phase, 'night-1', '아직 다른 역할이 남아 밤이 이어짐');
  await wait(150);
  for (const [id, s] of Object.entries(socks)) {
    assert.ok(!s.events.some((e) => e.event === 'game.updated' && e.data.id === g.id), `${id}: 밤 행동 공개 이벤트 없음`);
    if (Number(id) !== mafia) assert.ok(!s.events.some((e) => e.event === 'game.private' && e.data.gameId === g.id), `${id}: 다른 사람 행동으로 game.private 없음`);
  }
  await finish(g.id);
  for (const s of Object.values(socks)) await shut(s);
});

test('⑪ 참가자를 정해 바로 시작하는 것은 바로 결정 게임만(가위바위보·말놀이는 막고, 오목 지정 상대는 [수락]해야 시작)', async () => {
  // 앱 검사(잠그기 계층)
  assert.equal((await post(T.plan, { type: 'rps', config: {}, players: [ID.plan, ID.u3], salt: newSalt() })).error.code, 'bad_game');
  // 서버 검사: 앱을 거치지 않고 가위바위보에 참가자를 정한 요청
  const app = call.content(T.plan);
  const sealed = await app.seal('POST', `${R()}/messages`, { kind: 'chat', body: '', game: { type: 'dice', config: {}, players: [ID.plan, ID.u3], salt: newSalt() } });
  sealed.meta.game = { ...sealed.meta.game, type: 'rps', config: { target: 'lose' } };
  assert.equal((await rawCall('POST', `${R()}/messages`, sealed, T.plan)).error.code, 'bad_game');
  const omok = (await post(T.plan, { type: 'omok', config: { opponent: ID.u3 } })).messages[0];
  assert.equal(omok.game.status, 'open', '오목 지정 상대: 수락 전에는 모집');
  assert.equal((await act(T.u3, omok.id, 'join', { salt: newSalt() })).game.status, 'running');
  await finish(omok.id);
  const dice = (await post(T.plan, { type: 'dice', config: {}, players: [ID.plan, ID.u3], salt: newSalt() })).messages[0];
  assert.equal(dice.game.status, 'running', '주사위는 바로');
  await finish(dice.id);
});

// 바로 시작 게임을 올리는 요청(메시지 만들기)인지
const isPost = (method, path) => method === 'POST' && /\/messages$/.test(path);

test('⑫ 다시 보낼 때: 약속을 새로 받을 때마다 salt 도 새로 만들어요(key_stale 뒤 두 번째 시도의 salt 가 첫 시도와 달라요), 화면이 준 salt 는 보내지 않아요', async () => {
  const sent = [];
  let stale = true;
  hook = (method, path, body) => {
    if (!isPost(method, path) || !body?.meta?.game) return null;
    sent.push(body.meta.game);
    // 서버가 첫 요청에서 salt 를 읽고 "방 열쇠가 바뀌었어요"로 돌려보낸 것과 같아요
    if (stale) { stale = false; return { reply: { status: 409, error: { code: 'key_stale', message: '방 열쇠가 바뀌었어요.' } } }; }
    return null;
  };
  const mine = newSalt();
  const out = await post(T.plan, { type: 'wheel', labels: ['a', 'b'], config: { count: 2 }, salt: mine });
  hook = null;
  assert.ok(!out.error, out.error?.message);
  assert.equal(sent.length, 2);
  assert.notEqual(sent[1].commit, sent[0].commit, '두 번째 시도는 새 약속');
  assert.notEqual(sent[1].salt, sent[0].salt, '두 번째 시도는 새 salt(서버가 이미 본 salt 를 새 약속과 함께 보내지 않음)');
  assert.ok(!sent.some((g) => g.salt === mine), '화면이 만든 salt 는 쓰지 않음');
  assert.equal(out.messages[0].game.salt, sent[1].salt);
  await finish(out.messages[0].id);
});

test('⑬ 응답이 끊긴 뒤 같은 clientId 로 다시 올리면(repeated) 처음 시도의 약속과 견줘 경고 없이 보이고, 처음 약속을 모르는 앱은 공개된 씨앗만 확인해요', async () => {
  const clientId = 'game-retry-0001';
  // 화면이 salt 를 붙여 와도(옛 화면) 잠그기 계층이 시도마다 새로 만들어요
  const body = { kind: 'chat', body: '', game: { type: 'dice', config: { reroll: false }, players: [ID.plan, ID.u3], salt: newSalt() }, clientId };
  let made = null;
  hook = (method, path) => (isPost(method, path) ? { after: (out) => { made = out; throw new Error('응답이 끊겼어요'); } } : null);
  await assert.rejects(call('POST', `${R()}/messages`, body, T.plan), /응답이 끊겼어요/);
  hook = null;
  assert.ok(made?.messages?.[0]?.game, '서버는 글을 만들었음');
  const gid = made.messages[0].id;
  const again = await call('POST', `${R()}/messages`, body, T.plan);
  assert.ok(!again.error, again.error?.message);
  assert.equal(again.messages[0].id, gid, '서버가 처음 글을 돌려줌');
  assert.equal(again.messages[0].game.seedHash, made.messages[0].game.seedHash);
  // 돌려준 글의 salt 가 앞 시도들의 약속·salt 짝 어느 것과도 다르면 알아채요
  hook = (method, path) => (isPost(method, path) ? { after: (out) => ({ ...out, messages: [{ ...out.messages[0], game: { ...out.messages[0].game, salt: newSalt() } }] }) } : null);
  assert.equal((await call('POST', `${R()}/messages`, body, T.plan)).error?.code, 'seed_mismatch');
  hook = null;
  // 앱을 다시 켬(새 로그인 = 새 잠그기 계층, 처음 약속을 모름): 진행 중이라 씨앗이 공개되지 않았어도 거짓 경고가 없어요
  const relogin = async () => (await call('POST', '/api/login', { email: 'plan@example.com', password: 'password-test-1' })).token;
  const restarted = await call('POST', `${R()}/messages`, body, await relogin());
  assert.ok(!restarted.error, restarted.error?.message);
  assert.equal(restarted.messages[0].id, gid);
  await finish(gid);
  // 끝난 판(씨앗 공개)을 처음 약속을 모르는 앱이 다시 받으면: 공개된 씨앗과 seedHash 가 맞으면 그대로, 다르면 알아채요
  const ended = await call('POST', `${R()}/messages`, body, await relogin());
  assert.ok(!ended.error, ended.error?.message);
  assert.equal(seedHashOf(ended.messages[0].game.seed), ended.messages[0].game.seedHash);
  hook = (method, path) => (isPost(method, path) ? { after: (out) => ({ ...out, messages: [{ ...out.messages[0], game: { ...out.messages[0].game, seed: 'ab'.repeat(32) } }] }) } : null);
  assert.equal((await call('POST', `${R()}/messages`, body, await relogin())).error?.code, 'seed_mismatch');
  hook = null;
});

test('⑭ 씨앗 약속: 약속이 없는 옛 앱은 "새 버전" 안내, 만료·서버 재시작으로 사라진 약속은 앱이 새 약속·새 salt 로 한 번 저절로 다시 하고, 또 안 되면 "잠시 뒤" 안내', async () => {
  // 옛 앱(약속을 받지 않음)
  const app = call.content(T.plan);
  const sealed = await app.seal('POST', `${R()}/messages`, { kind: 'chat', body: '', game: { type: 'dice', config: {}, players: [ID.plan, ID.u3], salt: newSalt() } });
  const bare = { ...sealed, meta: { ...sealed.meta, game: { ...sealed.meta.game, commit: undefined } } };
  const old = await rawCall('POST', `${R()}/messages`, bare, T.plan);
  assert.equal(old.error.code, 'bad_commit');
  assert.match(old.error.message, /새 버전/);
  // 사라진 약속: 서버가 모르는 약속 번호로 바꿔 보내요(만료·서버 재시작과 같음)
  const sent = [];
  let lose = 1;
  hook = (method, path, body) => {
    if (!isPost(method, path) || !body?.meta?.game?.commit) return null;
    sent.push(body.meta.game);
    return lose-- > 0 ? { body: { ...body, meta: { ...body.meta, game: { ...body.meta.game, commit: 'e'.repeat(32) } } } } : null;
  };
  const wheel = { type: 'wheel', labels: ['a', 'b'], config: { count: 2 }, salt: newSalt() };
  const ok = await post(T.plan, wheel);
  assert.ok(!ok.error, ok.error?.message);
  assert.equal(sent.length, 2, '한 번 저절로 다시');
  assert.notEqual(sent[1].commit, sent[0].commit, '새 약속');
  assert.notEqual(sent[1].salt, sent[0].salt, '새 salt');
  assert.equal(ok.messages[0].game.salt, sent[1].salt);
  await finish(ok.messages[0].id);
  // 다시 해도 사라지면 한 번만 다시 하고 "잠시 뒤" 안내
  sent.length = 0;
  lose = 5;
  const failed = await post(T.plan, wheel);
  hook = null;
  assert.equal(failed.error?.code, 'commit_expired');
  assert.match(failed.error.message, /잠시 뒤/);
  assert.equal(sent.length, 2);
});

// 계정을 지우므로 맨 끝에 둬요(u2 와 u4·u6 가운데 한 사람을 지움)
test('⑮ 계정을 지우면: 그 사람이 속한 방의 진행 판에서 나감, 심판이면 기다리던 일이 멈춤(gone), 심판 판정 기록(game_judge_runs)도 지움', async () => {
  const room = await newRoom('탈퇴', ['u2', 'u4', 'u6']);
  const mac = await ws(T.u2);
  let w = await wordchain(ID.u2, ['u4', 'u6'], room);
  // 지울 참가자는 판정 받는 사람이 아닌 쪽이에요(판정 받던 사람이 나가면 판정 일이 없어져 심판이 빠져도 멈출 일이 없음, ④)
  const quitter = [ID.u4, ID.u6].find((id) => id !== w.state.turn);
  w = await sayWord(w, '차', room);
  assert.equal(w.phase, 'judging');
  assert.ok(!(await act(T.u2, w.id, 'judge-claim', { job: w.state.job.id, device: 'mac-a' }, room)).error);
  const runs = () => srv.db.prepare('SELECT COUNT(*) AS n FROM game_judge_runs WHERE user_id = ?').get(ID.u2).n;
  assert.equal(runs(), 1);
  // 참가자를 지우면 진행 판에서 나감(끝말잇기: 살아 있는 사람에서 빠짐)
  assert.equal(srv.eraseAccount(quitter), true);
  w = await look(T.plan, w.id, room);
  assert.ok(!w.players.some((p) => p.userId === quitter), '참가자에서 빠짐');
  assert.ok(!w.state.alive.includes(quitter), '살아 있는 사람에서 빠짐');
  assert.equal(w.phase, 'judging', '판정은 그대로 기다림');
  // 심판(u2)을 지우면 기다리던 판정 일이 바로 멈추고, 판정 기록도 지워요
  assert.equal(srv.eraseAccount(ID.u2), true);
  w = await look(T.plan, w.id, room);
  assert.equal(w.status, 'paused');
  assert.equal(w.state.pause.reason, 'gone');
  assert.equal(runs(), 0);
  await finish(w.id, room);
  if (mac.readyState === WebSocket.OPEN) await shut(mac);
});

// 대화방 게임 5단계(AI 심판 말놀이)의 서버 흐름: 심판 일(game.judge) → 심판 Mac 이 GET …/job 으로 입력을 받아 판정(POST …/judge)·출제(POST …/hidden)
// → 45초 안에 답이 없거나 심판 Mac 이 꺼져 있으면 멈춤 → [여기서 끝내기]·[심판 바꾸기]·[사람끼리 판정], unsure 는 사람끼리 판정.
// 숨김 출제: 심판 AI 주인이 참가해도 문제·정답이 주인에게 가는 이벤트·game.private·응답에 실리지 않고, 모두에게 같은 순간에 공개돼요.
import { gameConsent } from './support/gameConsent.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { appClient } from './support/client.js';
import { createRoomServer } from '../src/server.js';
import { verifyFairness, newSalt } from '../src/games/index.mjs';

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
// 소켓 하나 = 그 사람의 Mac 이 켜져 있음(서버 macOnline). mobile 이면 폰.
const ws = (token, client = '') => new Promise((resolve) => {
  const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
  s.events = [];
  s.on('message', (raw) => {
    const m = JSON.parse(raw);
    s.events.push(m);
    if (m.type === 'hello') resolve(s);
  });
  s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: 3, ...(client ? { client } : {}) })));
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// 소켓을 닫고 서버가 정리할 때까지 기다려요(다음 시험에서 그 사람의 Mac 이 꺼져 있게)
const shut = async (s) => { await new Promise((r) => { s.once('close', r); s.close(); }); await wait(150); };

before(async () => {
  srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com', dbPath: join(mkdtempSync(join(tmpdir(), 'ohabout-word-')), 'room.db') });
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
  T.room = (await call('POST', '/api/rooms', { title: '말놀이', visibility: 'private', invite: [{ userId: ID.back }, { userId: ID.pub }] }, T.plan)).room.id;
  // 기획·백엔드는 이 방에 AI 를 연결(심판이 될 수 있음)
  await call('POST', `${R()}/join`, { role: '', ai: 'claude' }, T.plan);
  await call('POST', `${R()}/join`, { role: '', ai: 'codex' }, T.back);
  await gameConsent(call, T.room, [T.plan, T.back, T.pub], ['claude', 'codex']);
});
after(() => srv.close?.());

const R = (room = T.room) => `/api/rooms/${room}`;
const open = (token, game) => call('POST', `${R()}/messages`, { kind: 'chat', body: '', game }, token);
const act = (token, gid, path, body = {}) => call('POST', `${R()}/games/${gid}/${path}`, body, token);
const look = (token, gid) => call('GET', `${R()}/games/${gid}`, null, token);
const tokenOf = (id) => T[Object.keys(ID).find((k) => ID[k] === id)];
const startGame = async (token, game, joiners) => {
  const m = (await open(token, game)).messages[0];
  for (const t of joiners) await act(t, m.id, 'join');
  return (await act(token, m.id, 'start', { salt: newSalt() })).game;
};
const pullDeadline = async (gid) => {
  srv.db.prepare('UPDATE games SET deadline_at = ? WHERE message_id = ?').run(new Date(Date.now() + 60).toISOString(), gid);
  srv.restoreGameTimers();
  await wait(250);
};

test('끝말잇기: 서버가 기본 규칙을 먼저 거름 → 심판 판정(game.judge·GET job·POST judge) → 시간 초과 멈춤과 세 가지 선택지 → unsure 는 사람끼리', async () => {
  const mac = await ws(T.back); // 심판(백엔드) Mac 켜짐
  let g = await startGame(T.plan, { type: 'wordchain', title: '점심 끝말', config: { lives: 2 }, referee: ID.back }, [T.pub, T.back]);
  assert.equal(g.status, 'running');
  assert.deepEqual(g.referee, { userId: ID.back, ai: 'codex' });
  assert.equal(g.phase, 'turn');
  const st = g.state;
  assert.ok(st.letter && st.order.length === 3);
  const who = st.turn;
  const tk = tokenOf(who);
  // 기본 규칙: 한 글자·다른 글자로 시작·한글 아님은 서버가 바로 409(목숨은 그대로, 다시 쓸 수 있음)
  for (const word of ['가', 'abc', '하하하하하하하하하하하하하하하하']) assert.equal((await act(tk, g.id, 'move', { turnSeq: g.turnSeq, kind: 'word', data: { word } })).error.code, 'bad_move');
  const wrong = st.letter === '가' ? '나무' : '가방';
  assert.match((await act(tk, g.id, 'move', { turnSeq: g.turnSeq, kind: 'word', data: { word: wrong } })).error.message, /시작해야/);
  // 첫 단어 한방 단어(한방 글자)는 금지
  assert.match((await act(tk, g.id, 'move', { turnSeq: g.turnSeq, kind: 'word', data: { word: `${st.letter}늄` } })).error.message, /한방/);
  // 차례가 아닌 사람
  const other = st.order.find((id) => id !== who);
  assert.equal((await act(tokenOf(other), g.id, 'move', { turnSeq: g.turnSeq, kind: 'word', data: { word: `${st.letter}방` } })).error.code, 'bad_move');
  // 통과 → 판정 중(심판 일), 심판에게 game.judge(번호·종류만)
  const word = `${st.letter}차`;
  g = (await act(tk, g.id, 'move', { turnSeq: g.turnSeq, kind: 'word', data: { word } })).game;
  assert.equal(g.phase, 'judging');
  assert.equal(g.state.job.task, 'judge_word');
  await wait(80);
  const judge = mac.events.find((e) => e.event === 'game.judge');
  assert.deepEqual(Object.keys(judge.data).sort(), ['gameId', 'jobId', 'roomId', 'task']);
  assert.equal(judge.data.jobId, g.state.job.id);
  // 심판만 입력을 받고 판정해요
  assert.equal((await call('GET', `${R()}/games/${g.id}/job`, null, T.plan)).error.code, 'not_referee');
  const job = (await call('GET', `${R()}/games/${g.id}/job`, null, T.back)).job;
  assert.equal(job.input.word, word);
  assert.equal(job.input.first, true);
  assert.equal((await act(T.plan, g.id, 'judge', { job: job.id, verdict: 'accept' })).error.code, 'not_referee');
  assert.equal((await act(T.back, g.id, 'judge', { job: job.id + 1, verdict: 'accept' })).error.code, 'stale_job');
  assert.equal((await act(T.back, g.id, 'judge', { job: job.id, verdict: 'maybe' })).error.code, 'bad_verdict');
  g = (await act(T.back, g.id, 'judge', { job: job.id, verdict: 'accept', data: { reason: '표준국어대사전 명사' } })).game;
  assert.equal(g.phase, 'turn');
  assert.deepEqual(g.state.chain, [{ w: word, by: who }]);
  assert.equal(g.state.letter, word.slice(-1));
  assert.equal(g.state.last.reason, '표준국어대사전 명사');
  // 중복은 서버가 막아요
  assert.match((await act(tokenOf(g.state.turn), g.id, 'move', { turnSeq: g.turnSeq, kind: 'word', data: { word } })).error.message, /시작해야|이미/);
  // 차례 시간 초과: 목숨 −1, 다음 사람
  const late = g.state.turn;
  await pullDeadline(g.id);
  g = (await look(T.plan, g.id)).game;
  assert.equal(g.state.lives[late], 1);
  assert.equal(g.state.last.by, 'timeout');
  assert.notEqual(g.state.turn, late);
  // 다음 말 → 판정 45초 안에 답 없음 → 멈춤(심판 Mac 은 켜져 있었음: timeout)
  const next = g.state.turn;
  const w2 = `${g.state.letter}리`;
  g = (await act(tokenOf(next), g.id, 'move', { turnSeq: g.turnSeq, kind: 'word', data: { word: w2 } })).game;
  const left = Date.parse(g.deadline) - Date.now();
  assert.ok(left > 40000 && left <= 45000, `판정 마감 ${left}`);
  await pullDeadline(g.id);
  g = (await look(T.plan, g.id)).game;
  assert.equal(g.status, 'paused');
  assert.deepEqual(g.state.pause, { reason: 'timeout', task: 'judge_word' });
  assert.equal(g.deadline, null);
  // 멈춘 판: 수는 둘 수 없고, 구경꾼은 선택지를 못 눌러요
  assert.equal((await act(tokenOf(next), g.id, 'move', { turnSeq: g.turnSeq, kind: 'word', data: { word: w2 } })).error.code, 'game_over');
  // [사람끼리 판정] → 투표(답을 낸 사람 빼고 15초), 과반 찬성이면 인정
  g = (await act(T.pub, g.id, 'human')).game;
  assert.equal(g.status, 'running');
  assert.equal(g.phase, 'vote');
  assert.deepEqual(g.state.vote.items.map((i) => i.text), [w2]);
  const voters = g.state.vote.voters.filter((id) => id !== next);
  assert.equal((await act(tokenOf(next), g.id, 'move', { turnSeq: g.turnSeq, kind: 'vote', data: { key: 'w', ok: true } })).error.code, 'bad_move');
  for (const v of voters) g = (await act(tokenOf(v), g.id, 'move', { turnSeq: g.turnSeq, kind: 'vote', data: { key: 'w', ok: true } })).game;
  assert.equal(g.phase, 'turn');
  assert.equal(g.state.chain.at(-1).w, w2);
  assert.equal(g.state.last.by, 'people');
  // 다음 말에 심판이 unsure → 사람끼리 판정
  const third = g.state.turn;
  g = (await act(tokenOf(third), g.id, 'move', { turnSeq: g.turnSeq, kind: 'word', data: { word: `${g.state.letter}수` } })).game;
  g = (await act(T.back, g.id, 'judge', { job: g.state.job.id, verdict: 'unsure' })).game;
  assert.equal(g.phase, 'vote');
  // 아무도 안 던지면(마감) 불인정 → 목숨 −1
  await pullDeadline(g.id);
  g = (await look(T.plan, g.id)).game;
  assert.equal(g.state.last.ok, false);
  assert.equal(g.state.last.by, 'people');
  // [여기서 끝내기]는 멈춘 판이면 참가자도: 판정을 기다리게 만든 뒤 멈춤 → 끝
  const fourth = g.state.turn;
  g = (await act(tokenOf(fourth), g.id, 'move', { turnSeq: g.turnSeq, kind: 'word', data: { word: `${g.state.letter}기` } })).game;
  await pullDeadline(g.id);
  assert.equal((await look(T.plan, g.id)).game.status, 'paused');
  const ended = (await act(T.pub, g.id, 'end')).game;
  assert.equal(ended.status, 'ended');
  assert.deepEqual(ended.result, { stopped: true });
  // 공정성: 수 기록(판정·멈춤·사람 판정 포함)으로 다시 계산이 같음
  assert.equal(verifyFairness(ended).status, 'verified');
  assert.ok(ended.moves.some((m) => m.kind === 'verdict') && ended.moves.some((m) => m.kind === 'human'));
  await shut(mac);
});

test('심판 Mac 이 꺼져 있으면 잠깐 뒤 멈춤(Mac 꺼짐) → [심판 바꾸기]로 같은 일을 새 심판에게, 스위치를 끈 사람은 고를 수 없음', async () => {
  // 백엔드 Mac 이 꺼져 있음(소켓 없음). 폰만 켠 것도 Mac 이 아니에요.
  const phone = await ws(T.back, 'mobile');
  let g = await startGame(T.plan, { type: 'wordchain', config: {}, referee: ID.back }, [T.pub]);
  const who = g.state.turn;
  g = (await act(tokenOf(who), g.id, 'move', { turnSeq: g.turnSeq, kind: 'word', data: { word: `${g.state.letter}방` } })).game;
  const left = Date.parse(g.deadline) - Date.now();
  assert.ok(left <= 3000, `Mac 이 꺼져 있으면 3초 뒤 멈춰요(${left})`);
  await wait(3300);
  g = (await look(T.plan, g.id)).game;
  assert.equal(g.status, 'paused');
  assert.equal(g.state.pause.reason, 'off');
  // [심판 바꾸기]: 구경꾼·끝난 판은 안 되고, AI 가 없는 사람·스위치를 끈 사람은 고를 수 없음
  assert.equal((await act(T.pub, g.id, 'referee', { userId: ID.pub })).error.code, 'referee_unavailable');
  await call('PUT', '/api/me/settings/gameReferee', { value: { allow: false } }, T.plan);
  // 방 구성원 줄에 꺼짐 표시(심판 고르기에서 까닭을 보임)
  const snap = await call('GET', R(), null, T.pub);
  assert.equal(snap.members.find((m) => m.userId === ID.plan).gameRefereeOff, true);
  assert.equal(snap.members.find((m) => m.userId === ID.back).gameRefereeOff, undefined);
  assert.equal((await act(T.pub, g.id, 'referee', { userId: ID.plan })).error.code, 'referee_off');
  // 새로 만들 때도 꺼진 사람의 AI 는 심판이 될 수 없어요(내 AI 는 됨)
  assert.equal((await open(T.pub, { type: 'quiz', config: {}, referee: ID.plan })).error.code, 'referee_off');
  await call('PUT', '/api/me/settings/gameReferee', { value: { allow: true } }, T.plan);
  const planMac = await ws(T.plan);
  g = (await act(T.pub, g.id, 'referee', { userId: ID.plan })).game;
  assert.equal(g.status, 'running');
  assert.deepEqual(g.referee, { userId: ID.plan, ai: 'claude' });
  assert.ok(Date.parse(g.deadline) - Date.now() > 40000, '새 심판 Mac 이 켜져 있으면 45초');
  await wait(80);
  assert.ok(planMac.events.some((e) => e.event === 'game.judge' && e.data.gameId === g.id), '새 심판에게 같은 일');
  const job = (await call('GET', `${R()}/games/${g.id}/job`, null, T.plan)).job;
  g = (await act(T.plan, g.id, 'judge', { job: job.id, verdict: 'reject', data: { reason: '사전에 없는 말이에요' } })).game;
  assert.equal(g.state.last.ok, false);
  // 내가 심판인 게임의 밀린 일(Mac 이 켜질 때 찾음)
  assert.deepEqual((await call('GET', '/api/me/games/jobs', null, T.plan)).jobs, []);
  await act(T.plan, g.id, 'end');
  await shut(phone);
  await shut(planMac);
});

test('숨김 출제(AI 퀴즈): 심판 AI 주인이 참가해도 문제·정답이 주인에게 가는 이벤트·game.private·응답에 없고, 문제는 모두에게 같은 순간에 공개', async () => {
  const owner = await ws(T.back); // 심판 = 백엔드(참가자)
  const pub = await ws(T.pub);
  let g = await startGame(T.back, { type: 'quiz', title: '상식', topic: '우주', config: { count: 5, format: 'short' }, referee: ID.back }, [T.plan, T.pub]);
  assert.equal(g.phase, 'prepare');
  assert.equal(g.state.job.task, 'make_quiz');
  assert.ok(g.players.some((p) => p.userId === ID.back), '심판 주인도 참가');
  // 출제 입력에는 비밀이 없고(주제는 심판 Mac 이 잠긴 카드 글에서 보탬), 출제는 심판만
  const job = (await call('GET', `${R()}/games/${g.id}/job`, null, T.back)).job;
  assert.deepEqual(job.input, { task: 'make_quiz', count: 5, format: 'short' });
  const SECRET = '목성대적점비밀';
  const items = Array.from({ length: 5 }, (_, i) => ({ q: `문제${i}-${SECRET}`, answer: `정답${i}${SECRET}`, explain: `해설${i}${SECRET}` }));
  assert.equal((await act(T.plan, g.id, 'hidden', { job: job.id, data: { items } })).error.code, 'not_referee');
  assert.equal((await act(T.back, g.id, 'hidden', { job: job.id, data: { items: items.slice(0, 2) } })).error.code, 'bad_hidden');
  const mark = owner.events.length;
  const res = await act(T.back, g.id, 'hidden', { job: job.id, data: { items } });
  // 응답: 첫 문제만 공개(모두와 같은 공개 상태), 정답·해설·다음 문제는 없음
  assert.equal(res.game.phase, 'q-1');
  assert.equal(res.game.state.current.q, `문제0-${SECRET}`);
  const text = JSON.stringify(res);
  for (const bad of ['정답0', '해설0', '문제1', '정답1']) assert.ok(!text.includes(bad), `응답에 ${bad}`);
  await wait(100);
  // 주인 Mac 이 받은 이벤트: 공개 상태와 같은 것만(첫 문제), 정답·다음 문제 없음. game.private 도 없음.
  const toOwner = owner.events.slice(mark);
  assert.ok(toOwner.some((e) => e.event === 'game.updated'));
  assert.ok(!toOwner.some((e) => e.event === 'game.private'));
  const seen = JSON.stringify(toOwner);
  for (const bad of ['정답0', '해설0', '문제1', '정답4']) assert.ok(!seen.includes(bad), `이벤트에 ${bad}`);
  // 다른 참가자도 같은 순간에 같은 공개 상태(첫 문제)를 받아요
  const pubSaw = pub.events.filter((e) => e.event === 'game.updated' && e.data.id === g.id).at(-1).data;
  assert.equal(pubSaw.v, res.game.v);
  assert.deepEqual(pubSaw.state.current, res.game.state.current);
  // GET 의 mine 에도 없음
  const mine = await look(T.back, g.id);
  assert.ok(!JSON.stringify(mine).includes('정답0'));
  // 모두 답함 → 닫음: 같은 말(띄어쓰기 무시)은 바로 인정, 다른 말만 심판에게(정답과 함께, 문제는 이미 닫힘)
  g = res.game;
  await act(T.back, g.id, 'move', { turnSeq: g.turnSeq, kind: 'answer', data: { text: `정답 0${SECRET}` } });
  await act(T.plan, g.id, 'move', { turnSeq: g.turnSeq, kind: 'answer', data: { text: '모르겠어요' } });
  // 답은 닫을 때까지 서버만 알아요(다른 사람에게 안 보임)
  const mid = (await look(T.pub, g.id)).game;
  assert.ok(!JSON.stringify(mid).includes('모르겠어요'));
  g = (await act(T.pub, g.id, 'move', { turnSeq: g.turnSeq, kind: 'answer', data: { text: '목성' } })).game;
  assert.equal(g.phase, 'judging-1');
  const j2 = (await call('GET', `${R()}/games/${g.id}/job`, null, T.back)).job;
  assert.equal(j2.task, 'judge_answers');
  assert.deepEqual(j2.input.answers.map((a) => a.key).sort(), [String(ID.plan), String(ID.pub)].sort());
  g = (await act(T.back, g.id, 'judge', { job: j2.id, verdict: 'accept', data: { results: [{ key: String(ID.plan), verdict: 'reject' }, { key: String(ID.pub), verdict: 'unsure' }] } })).game;
  assert.equal(g.phase, 'vote-1');
  assert.equal(g.state.vote.items[0].answer, `정답0${SECRET}`, '사람끼리 판정에는 닫힌 문제의 정답을 함께 보여요');
  for (const t of [T.back, T.plan]) g = (await act(t, g.id, 'move', { turnSeq: g.turnSeq, kind: 'vote', data: { key: String(ID.pub), ok: false } })).game;
  assert.equal(g.phase, 'a-1');
  assert.equal(g.state.past[0].results[ID.back].pts, 150);
  assert.equal(g.state.past[0].results[ID.pub].ok, false);
  assert.ok(!JSON.stringify(g).includes('문제1-'), '다음 문제는 아직 공개 전');
  // 다음 문제는 공개 시간이 끝나야 모두에게 동시에
  await pullDeadline(g.id);
  g = (await look(T.pub, g.id)).game;
  assert.equal(g.phase, 'q-2');
  assert.equal(g.state.current.q, `문제1-${SECRET}`);
  // 끝내면 출제 내용이 수 기록으로 공개되고 다시 계산이 같아요
  const done = (await act(T.back, g.id, 'end')).game;
  assert.equal(verifyFairness(done).status, 'verified');
  assert.ok(done.moves.some((m) => m.kind === 'hidden'));
  await shut(owner);
  await shut(pub);
});

test('초성 퀴즈·스무고개: 출제 전 멈춤은 사람끼리 판정을 할 수 없고, 스무고개 정답은 끝나야 공개', async () => {
  const mac = await ws(T.back);
  let g = await startGame(T.plan, { type: 'choseong', topic: '과일', config: { rounds: 5 }, referee: ID.back }, [T.pub]);
  await pullDeadline(g.id);
  g = (await look(T.plan, g.id)).game;
  assert.equal(g.status, 'paused');
  assert.equal((await act(T.plan, g.id, 'human')).error.code, 'no_human');
  // 심판 Mac 이 돌아와 출제하면 바로 이어가요(멈춤 풀림)
  const job = (await call('GET', `${R()}/games/${g.id}/job`, null, T.back)).job;
  const items = ['사과', '바나나', '포도', '복숭아', '딸기'].map((word) => ({ word, hint: `${word} 뜻풀이` }));
  g = (await act(T.back, g.id, 'hidden', { job: job.id, data: { items } })).game;
  assert.equal(g.status, 'running');
  assert.equal(g.state.cho, 'ㅅㄱ');
  assert.ok(!JSON.stringify(g).includes('사과'));
  g = (await act(T.pub, g.id, 'move', { turnSeq: g.turnSeq, kind: 'answer', data: { text: '사과' } })).game;
  assert.equal(g.state.solved[0].by, ID.pub);
  assert.equal(g.state.scores[ID.pub], 2);
  await act(T.plan, g.id, 'end');

  g = await startGame(T.plan, { type: 'twenty', topic: '동물', config: {}, referee: ID.back }, [T.pub]);
  const make = (await call('GET', `${R()}/games/${g.id}/job`, null, T.back)).job;
  g = (await act(T.back, g.id, 'hidden', { job: make.id, data: { answer: '고양이', aliases: ['야옹이'] } })).game;
  assert.equal(g.phase, 'ask');
  assert.ok(!JSON.stringify(g).includes('고양이'));
  const t1 = tokenOf(g.state.turn);
  g = (await act(t1, g.id, 'move', { turnSeq: g.turnSeq, kind: 'ask', data: { text: '털이 있나요?' } })).game;
  const ask = (await call('GET', `${R()}/games/${g.id}/job`, null, T.back)).job;
  assert.equal(ask.input.secret, '고양이');
  g = (await act(T.back, g.id, 'judge', { job: ask.id, verdict: 'accept', data: { answer: 'yes' } })).game;
  assert.equal(g.state.left, 19);
  assert.equal(g.state.log[0].answer, 'yes');
  // 질문 답을 기다리다 멈추면 사람끼리 판정할 수 없어요(정답을 심판만 앎)
  g = (await act(tokenOf(g.state.turn), g.id, 'move', { turnSeq: g.turnSeq, kind: 'ask', data: { text: '날 수 있나요?' } })).game;
  await pullDeadline(g.id);
  assert.equal((await act(T.plan, g.id, 'human')).error.code, 'no_human');
  const again = (await call('GET', `${R()}/games/${g.id}/job`, null, T.back)).job;
  g = (await act(T.back, g.id, 'judge', { job: again.id, verdict: 'reject', data: { answer: 'no' } })).game;
  assert.equal(g.status, 'running');
  // 같은 말(다른 이름)이면 서버가 바로 팀 승리, 정답 공개
  g = (await act(tokenOf(g.state.turn), g.id, 'move', { turnSeq: g.turnSeq, kind: 'guess', data: { text: '야옹 이' } })).game;
  assert.equal(g.status, 'ended');
  assert.equal(g.result.winner, 'team');
  assert.equal(g.state.answer, '고양이');
  assert.equal(verifyFairness(g).status, 'verified');
  await shut(mac);
});

test('말놀이는 1:1 대화에서 열 수 없고, 심판 없이도 열 수 없음', async () => {
  assert.equal((await open(T.plan, { type: 'wordchain', config: {} })).error.code, 'bad_game');
  const dm = (await call('POST', '/api/dm', { userId: ID.back }, T.plan)).room;
  const r = await call('POST', `/api/rooms/${dm.id}/messages`, { kind: 'chat', body: '', game: { type: 'wordchain', config: {}, referee: ID.plan } }, T.plan);
  assert.equal(r.error.code, 'game_not_in_dm');
});

test('game consent gates the topic, queue, legacy writes, live claims and retries after revocation', async (t) => {
  const mac = await ws(T.back);
  t.after(() => shut(mac));
  await gameConsent(call, T.room, [T.plan, T.back], ['codex'], false);
  const g = await startGame(T.plan, { type: 'twenty', topic: 'animals', config: {}, referee: ID.back }, [T.pub]);
  assert.equal(g.consentRequired, true);
  const read = () => call('GET', `${R()}/games/${g.id}/job`, null, T.back);
  const queued = async () => (await call('GET', '/api/me/games/jobs', null, T.back)).jobs.some((j) => j.gameId === g.id);
  const events = () => mac.events.filter((e) => e.event === 'game.judge' && e.data.gameId === g.id);
  const job = g.state.job.id;
  const claim = (args = {}) => act(T.back, g.id, 'judge-claim', { job, device: 'mac', ...args });
  const hidden = () => act(T.back, g.id, 'hidden', { job, data: { answer: 'cat' } });
  assert.equal(await queued(), false);
  assert.equal((await read()).job, null);
  assert.equal((await claim()).error.code, 'consent_required');
  assert.equal((await hidden()).error.code, 'consent_required');
  await gameConsent(call, T.room, [T.back], ['codex']);
  assert.equal((await read()).consentRequired, true);
  await pullDeadline(g.id);
  assert.equal((await look(T.plan, g.id)).game.status, 'paused');
  assert.equal(events().length, 0);
  await gameConsent(call, T.room, [T.plan], ['codex']);
  await wait(80);
  assert.equal(events().length, 1);
  assert.equal(await queued(), true);
  const updated = (await look(T.plan, g.id)).game;
  assert.ok(!updated.consentRequired && updated.v > g.v);
  assert.deepEqual(new Set((await read()).gameAuthors), new Set([ID.plan, ID.back]));
  assert.equal((await claim({ provider: 'claude' })).error.code, 'consent_required');
  assert.equal((await claim()).status, 200);
  await call('PUT', '/api/me/ai-consents', { clear: true }, T.back);
  assert.equal((await read()).job, null);
  assert.equal((await hidden()).error.code, 'consent_required');
  assert.equal((await claim()).error.code, 'consent_required');
  await gameConsent(call, T.room, [T.back], ['codex', 'claude']);
  assert.equal((await hidden()).game.status, 'running');
  await act(T.plan, g.id, 'end');
});

test('the previous question and current author both gate judging, but exact answers need no AI', async () => {
  let g = await startGame(T.plan, { type: 'twenty', topic: 'animals', config: {}, referee: ID.back }, [T.pub]);
  const read = () => call('GET', `${R()}/games/${g.id}/job`, null, T.back);
  const ask = (text) => act(tokenOf(g.state.turn), g.id, 'move', { turnSeq: g.turnSeq, kind: 'ask', data: { text } });
  const judge = () => act(T.back, g.id, 'judge', { job: g.state.job.id, verdict: 'accept' });
  g = (await act(T.back, g.id, 'hidden', { job: g.state.job.id, data: { answer: 'cat' } })).game;
  const first = tokenOf(g.state.turn);
  g = (await ask('First?')).game;
  g = (await judge()).game;
  const second = tokenOf(g.state.turn);
  assert.notEqual(first, second);
  await gameConsent(call, T.room, [first], ['codex'], false);
  g = (await ask('Second?')).game;
  assert.equal(g.consentRequired, true);
  assert.equal((await read()).job, null);
  assert.equal((await judge()).error.code, 'consent_required');
  await gameConsent(call, T.room, [second], ['codex'], false);
  await gameConsent(call, T.room, [first], ['codex']);
  assert.equal((await read()).job, null);
  await gameConsent(call, T.room, [second], ['codex']);
  assert.deepEqual(new Set((await read()).gameAuthors), new Set([ID.plan, ID.pub, ID.back]));
  g = (await judge()).game;
  await gameConsent(call, T.room, [first], ['codex'], false);
  g = (await act(first, g.id, 'move', { turnSeq: g.turnSeq, kind: 'guess', data: { text: 'cat' } })).game;
  assert.equal(g.result.winner, 'team');
  await gameConsent(call, T.room, [first], ['codex']);
});

test('a replacement referee must have permission for the hidden answer from the previous referee', async () => {
  await call('POST', `${R()}/join`, { role: '', ai: 'claude' }, T.pub);
  let g = await startGame(T.plan, { type: 'twenty', topic: 'animals', config: {}, referee: ID.plan }, [T.back]);
  // The original referee is also a player. Pick a guess from the other player.
  g = (await act(T.plan, g.id, 'hidden', { job: g.state.job.id, data: { answer: 'cat' } })).game;
  if (g.state.turn === ID.plan) {
    g = (await act(T.plan, g.id, 'move', { turnSeq: g.turnSeq, kind: 'guess', data: { text: 'dog' } })).game;
    g = (await act(T.plan, g.id, 'judge', { job: g.state.job.id, verdict: 'reject' })).game;
  }
  assert.equal(g.state.turn, ID.back);
  g = (await act(T.back, g.id, 'move', { turnSeq: g.turnSeq, kind: 'guess', data: { text: 'fox' } })).game;
  await pullDeadline(g.id);
  await gameConsent(call, T.room, [T.plan], ['claude'], false);
  const switched = (await act(T.back, g.id, 'referee', { userId: ID.pub })).game;
  assert.equal(switched.consentRequired, true);
  const read = () => call('GET', `${R()}/games/${g.id}/job`, null, T.pub);
  assert.equal((await read()).job, null);
  await gameConsent(call, T.room, [T.plan], ['claude']);
  assert.equal((await read()).job.input.secret, 'cat');
  await act(T.plan, g.id, 'end');
});

test('an activity card requires the original requester even if the bot owner and referee agree', async () => {
  const source = (await call('POST', `${R()}/messages`, { kind: 'chat', body: 'animals' }, T.pub)).messages[0];
  // Model the server-validated mention without starting a bot or connecting a real provider.
  srv.db.prepare('UPDATE messages SET meta = ? WHERE id = ?').run(JSON.stringify({ aiMentions: [ID.plan] }), source.id);
  const card = await call('POST', `${R()}/messages`, {
    kind: 'chat', asAi: true, body: '', clientId: `ai-activity-${source.id}-0-${ID.plan}`,
    game: { type: 'twenty', topic: 'animals', config: {}, referee: ID.back },
  }, T.plan);
  assert.equal(card.status, 200);
  const id = card.messages[0].id;
  await act(T.back, id, 'join');
  await gameConsent(call, T.room, [T.pub], ['codex'], false);
  const started = await act(T.plan, id, 'start', { salt: newSalt() });
  assert.equal(started.game.consentRequired, true);
  const read = () => call('GET', `${R()}/games/${id}/job`, null, T.back);
  assert.equal((await read()).job, null);
  await gameConsent(call, T.room, [T.pub], ['codex']);
  assert.deepEqual(new Set((await read()).gameAuthors), new Set([ID.plan, ID.pub, ID.back]));
  await act(T.plan, id, 'end');
});

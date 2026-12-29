// 대화방 게임 6단계(숨은 역할: 라이어·마피아)의 서버 흐름과 비밀 누출 확인.
// - 역할·제시어는 각자의 GET mine·game.private 로만 가고, 다른 사람·구경꾼의 이벤트(game.updated·game.private·notify)·카드 공개 상태에는 끝날 때까지 없어요.
// - 라이어 심판 AI 는 라이어가 지목돼 답을 낸 뒤에만 제시어를 받아요. 마피아 진행자 AI 는 공개 정보만 받고(GET job), 꺼져 있어도 게임은 서버 시간표대로.
// - 마피아 낮 토론은 카드 스레드: 살아 있는 참가자만, 밤에는 아무도 못 써요. 1:1 대화에서는 열 수 없어요.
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
const NAMES = ['u1', 'u2', 'u3', 'u4', 'u5', 'u6'];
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
const shut = async (s) => { await new Promise((r) => { s.once('close', r); s.close(); }); await wait(150); };

before(async () => {
  srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com', dbPath: join(mkdtempSync(join(tmpdir(), 'ohabout-secret-')), 'room.db') });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  await call('POST', '/api/signup', { email: 'plan@example.com', name: '정기획', password: 'password-test-1' });
  T.plan = (await call('POST', '/api/login', { email: 'plan@example.com', password: 'password-test-1' })).token;
  for (const k of NAMES) await call('POST', '/api/signup', { email: `${k}@example.com`, name: `사람${k.slice(1)}`, password: 'password-test-2' });
  // 첫 사람(u1)은 앱 관리자가 회사 관리자로 승인하고, 나머지는 회사 관리자(u1)가 승인해요(회사 사람의 가입 규칙).
  const pending = (await call('GET', '/api/admin/users', null, T.plan)).users.filter((u) => u.status === 'pending');
  await call('POST', `/api/admin/users/${pending.find((u) => u.email === 'u1@example.com').id}`, { status: 'active', orgAdmin: true }, T.plan);
  T.u1 = (await call('POST', '/api/login', { email: 'u1@example.com', password: 'password-test-2' })).token;
  for (const u of pending.filter((x) => x.email !== 'u1@example.com')) await rawCall('PATCH', `/api/org/users/${u.id}`, { status: 'active', spaceKeys: [] }, T.u1);
  for (const k of NAMES) T[k] = (await call('POST', '/api/login', { email: `${k}@example.com`, password: 'password-test-2' })).token;
  for (const u of (await call('GET', '/api/admin/users', null, T.plan)).users) ID[u.email.split('@')[0]] = u.id;
  T.room = (await call('POST', '/api/rooms', { title: '숨은 역할', visibility: 'private', invite: NAMES.map((k) => ({ userId: ID[k] })) }, T.plan)).room.id;
  // 기획은 이 방에 AI 를 연결(심판·진행자가 될 수 있음)
  await call('POST', `${R()}/join`, { role: '', ai: 'claude' }, T.plan);
  for (const k of NAMES) await call('POST', `${R()}/join`, { role: '', ai: 'none' }, T[k]);
  await gameConsent(call, T.room, [T.plan, ...NAMES.map((k) => T[k])], ['claude']);
});
after(() => srv.close?.());

const R = (room = T.room) => `/api/rooms/${room}`;
const open = (token, game) => call('POST', `${R()}/messages`, { kind: 'chat', body: '', game }, token);
const act = (token, gid, path, body = {}) => call('POST', `${R()}/games/${gid}/${path}`, body, token);
const look = (token, gid) => call('GET', `${R()}/games/${gid}`, null, token);
const tokenOf = (id) => (id === ID.plan ? T.plan : T[Object.keys(ID).find((k) => ID[k] === id)]);
const pullDeadline = async (gid) => {
  srv.db.prepare('UPDATE games SET deadline_at = ? WHERE message_id = ?').run(new Date(Date.now() + 60).toISOString(), gid);
  srv.restoreGameTimers();
  await wait(250);
};
const move = async (id, g, kind, data) => {
  const out = await act(tokenOf(id), g.id, 'move', { turnSeq: g.turnSeq, kind, ...(data !== undefined ? { data } : {}) });
  assert.ok(!out.error, `${kind}: ${out.error?.message}`);
  return out.game;
};

test('라이어: 제시어·라이어는 본인 몫으로만, 다른 사람·구경꾼 이벤트·카드·알림에 없고, 심판 AI 는 지목 뒤에만 제시어를 받음 → 끝나면 공개', async () => {
  const players = [ID.plan, ID.u1, ID.u2, ID.u3];
  const socks = {};
  for (const id of [...players, ID.u4]) socks[id] = await ws(tokenOf(id)); // u4 는 구경꾼
  const m = (await open(T.plan, { type: 'liar', title: '점심 라이어', config: { rounds: 1, category: 'food' }, referee: ID.plan })).messages[0];
  // 서버가 심판 AI 주인 번호(referee)도 설정에 적어요(지목된 라이어가 심판 주인이면 AI 판정을 부르지 않으려고)
  assert.deepEqual(m.game.config, { rounds: 1, category: 'food', ai: true, referee: ID.plan });
  for (const k of ['u1', 'u2', 'u3']) await act(T[k], m.id, 'join');
  let g = (await act(T.plan, m.id, 'start', { salt: newSalt() })).game;
  assert.equal(g.status, 'running');
  assert.equal(g.phase, 'describe-1');
  // 각자 자기 카드만: 라이어 한 명, 나머지는 같은 제시어
  const cards = {};
  for (const id of players) cards[id] = (await look(tokenOf(id), g.id)).mine.secrets.card;
  const liar = players.find((id) => cards[id].liar);
  const word = cards[players.find((id) => !cards[id].liar)].word;
  assert.equal(players.filter((id) => cards[id].liar).length, 1);
  assert.ok(players.filter((id) => !cards[id].liar).every((id) => cards[id].word === word && cards[id].category === 'food'));
  assert.deepEqual(cards[liar], { liar: true, category: 'food' });
  assert.deepEqual((await look(T.u4, g.id)).mine, { view: null, secrets: {} });
  // 심판(기획)도 맞히기 전에는 일이 없어요(제시어를 미리 받지 않음)
  assert.equal((await call('GET', `${R()}/games/${g.id}/job`, null, T.plan)).job, null);
  // 설명 한 바퀴(차례가 아닌 사람은 막힘)
  const notTurn = players.find((id) => id !== g.state.turn);
  assert.equal((await act(tokenOf(notTurn), g.id, 'move', { turnSeq: g.turnSeq, kind: 'describe', data: { text: '음' } })).error.code, 'bad_move');
  while (g.phase.startsWith('describe-')) g = await move(g.state.turn, g, 'describe', { text: `${g.state.lines.length + 1}번째 설명` });
  assert.equal(g.phase, 'vote-1');
  // 라이어를 지목 → 맞히기
  for (const id of players) g = await move(id, g, 'vote', { target: id === liar ? players.find((x) => x !== liar) : liar });
  assert.equal(g.phase, 'guess');
  assert.equal(g.state.liar, liar);
  assert.equal(g.state.reveal, undefined);
  // 글자가 다른 답 → 심판 AI 판정(이때 처음 제시어를 받음)
  g = await move(liar, g, 'guess', { text: '전혀 아닌 말' });
  let done;
  // 라이어는 씨앗으로 뽑혀 심판 주인(기획)일 수 있어요. 그때는 자기 판정을 하지 않게 AI 판정 없이 서버의 같은 말 비교로 끝나요(새 규칙).
  if (liar === ID.plan) {
    assert.equal(g.status, 'ended');
    assert.equal(g.result.by, 'server');
    assert.ok(!socks[ID.plan].events.some((e) => e.event === 'game.judge' && e.data.task === 'judge_liar'));
    done = g;
  } else {
    assert.equal(g.phase, 'judging');
    await wait(80);
    assert.ok(socks[ID.plan].events.some((e) => e.event === 'game.judge' && e.data.task === 'judge_liar'));
    assert.equal((await call('GET', `${R()}/games/${g.id}/job`, null, T.u1)).error.code, 'not_referee');
    const job = (await call('GET', `${R()}/games/${g.id}/job`, null, T.plan)).job;
    assert.equal(job.input.word, word);
    done = (await act(T.plan, g.id, 'judge', { job: job.id, verdict: 'reject' })).game;
  }
  assert.equal(done.status, 'ended');
  assert.equal(done.result.winner, 'citizens');
  assert.deepEqual(done.state.reveal, { liar, word });
  await wait(80);
  // 비밀 누출 확인: 끝나기 전 모든 사람의 game.updated·notify 에 제시어·라이어 표시가 없고, game.private 는 본인 카드뿐(구경꾼은 없음)
  for (const [id, s] of Object.entries(socks)) {
    const evs = s.events.filter((e) => (e.event === 'game.updated' && e.data.id === g.id && e.data.status !== 'ended') || e.type === 'notify');
    for (const e of evs) {
      const text = JSON.stringify(e);
      assert.ok(!text.includes(word), `${id} 에게 간 공개 이벤트에 제시어`);
      assert.ok(!text.includes('"reveal"'));
    }
    const privates = s.events.filter((e) => e.event === 'game.private' && e.data.gameId === g.id);
    if (Number(id) === ID.u4) assert.equal(privates.length, 0);
    else for (const e of privates) assert.deepEqual(e.data.secrets.card, cards[id]);
    // 라이어 소켓으로는 끝나기 전에 제시어가 한 글자도 가지 않아요
    if (Number(id) === liar) assert.ok(!JSON.stringify(s.events.filter((e) => !(e.event === 'game.updated' && e.data.status === 'ended'))).includes(word));
    assert.ok(s.events.filter((e) => e.type === 'notify' && e.kind === 'game_turn').every((e) => e.gameType === 'liar'));
  }
  // 공정성: 끝난 뒤 다시 계산
  const full = (await look(T.u4, g.id)).game;
  assert.equal(verifyFairness(full).status, 'verified');
  for (const s of Object.values(socks)) await shut(s);
});

test('마피아: 역할·밤 행동은 비밀, 밤에는 기다리는 사람이 비어 있음, 진행자 AI 는 공개 정보만·꺼져도 시간표대로, 토론 스레드는 살아 있는 참가자만', async () => {
  const players = [ID.plan, ID.u1, ID.u2, ID.u3, ID.u4, ID.u5];
  const socks = {};
  for (const id of [...players, ID.u6]) socks[id] = await ws(tokenOf(id)); // u6 은 구경꾼, 기획 소켓 = 진행자 Mac 켜짐
  const m = (await open(T.plan, { type: 'mafia', title: '점심 마피아', config: {}, referee: ID.plan })).messages[0];
  for (const k of ['u1', 'u2', 'u3', 'u4', 'u5']) await act(T[k], m.id, 'join');
  let g = (await act(T.plan, m.id, 'start', { salt: newSalt() })).game;
  assert.equal(g.phase, 'night-1');
  assert.deepEqual(g.waiting, []);
  const roles = {};
  const mates = {};
  for (const id of players) {
    const mine = (await look(tokenOf(id), g.id)).mine.secrets;
    roles[id] = mine.role.role;
    mates[id] = mine.role.mates;
  }
  const who = (r) => players.filter((id) => roles[id] === r);
  assert.deepEqual([who('mafia').length, who('police').length, who('doctor').length, who('citizen').length], [1, 1, 1, 3]);
  assert.ok(players.every((id) => (roles[id] === 'mafia' ? Array.isArray(mates[id]) : mates[id] === undefined)));
  const [mafia] = who('mafia');
  const police = who('police')[0];
  const doctor = who('doctor')[0];
  const citizens = who('citizen');
  // 진행자 AI: 단계마다 game.judge(host_line), 입력은 공개 정보만
  await wait(80);
  assert.ok(socks[ID.plan].events.some((e) => e.event === 'game.judge' && e.data.task === 'host_line'));
  let job = (await call('GET', `${R()}/games/${g.id}/job`, null, T.plan)).job;
  assert.equal(job.task, 'host_line');
  assert.deepEqual(Object.keys(job.input).sort(), ['alive', 'aliveCount', 'moment', 'n', 'task']);
  for (const w of ['police', 'doctor', 'citizen', '"role']) assert.ok(!JSON.stringify(job.input).includes(w));
  g = (await act(T.plan, g.id, 'judge', { job: job.id, verdict: 'accept', data: { say: '밤이 깊었어요. 모두 눈을 감아요.' } })).game;
  assert.deepEqual(g.state.host, { key: 'night-1', text: '밤이 깊었어요. 모두 눈을 감아요.' });
  const deadline1 = g.deadline;
  // 밤에는 토론 스레드에 아무도 못 써요
  assert.equal((await call('POST', `${R()}/messages`, { kind: 'chat', body: '밤에 쓰기', threadId: g.id }, tokenOf(citizens[0]))).error.code, 'game_thread_closed');
  // 진행자 Mac 을 꺼요: 진행 멘트 일이 생겨도 단계 마감을 당기지 않아요(soft)
  await shut(socks[ID.plan]);
  // 밤 행동(비밀 수): 시민은 할 일이 없고, 행동해도 공개 상태는 그대로
  const before = JSON.stringify(g.state);
  assert.equal((await act(tokenOf(citizens[0]), g.id, 'move', { turnSeq: g.turnSeq, kind: 'night', data: { target: mafia } })).error.code, 'bad_move');
  g = await move(mafia, g, 'night', { target: citizens[0] });
  assert.equal(JSON.stringify(g.state), before);
  assert.equal(g.deadline, deadline1);
  g = await move(police, g, 'night', { target: mafia });
  g = await move(doctor, g, 'night', { target: doctor });
  assert.equal(g.phase, 'day-1');
  assert.deepEqual(g.state.events, [{ n: 1, kind: 'night', died: citizens[0] }]);
  const left = Date.parse(g.deadline) - Date.now();
  assert.ok(left > 170000, `진행자가 꺼져 있어도 토론 3분(남은 ${left})`);
  assert.equal(g.state.job.task, 'host_line');
  // 경찰 결과는 경찰에게만
  assert.deepEqual((await look(tokenOf(police), g.id)).mine.secrets.checks, [{ n: 1, target: mafia, mafia: true }]);
  for (const id of players.filter((x) => x !== police)) assert.equal((await look(tokenOf(id), g.id)).mine.secrets.checks, undefined);
  // 토론 스레드: 살아 있는 참가자만 써요(쓰러진 사람·구경꾼은 막힘)
  const said = await call('POST', `${R()}/messages`, { kind: 'chat', body: '어젯밤 수상했어요', threadId: g.id }, tokenOf(police));
  assert.ok(!said.error, said.error?.message);
  assert.equal((await call('POST', `${R()}/messages`, { kind: 'chat', body: '나도', threadId: g.id }, tokenOf(citizens[0]))).error.code, 'game_thread_closed');
  assert.equal((await call('POST', `${R()}/messages`, { kind: 'chat', body: '구경', threadId: g.id }, T.u6)).error.code, 'game_thread_closed');
  // 쓰러진 사람은 행동할 수 없어요
  assert.equal((await act(tokenOf(citizens[0]), g.id, 'move', { turnSeq: g.turnSeq, kind: 'skip' })).error.code, 'bad_move');
  // 토론 마감 → 투표: 마피아 처형 → 시민 승, 모든 역할 공개
  await pullDeadline(g.id);
  g = (await look(T.u6, g.id)).game;
  assert.equal(g.phase, 'vote-1');
  for (const id of g.state.alive) g = await move(id, g, 'vote', { target: id === mafia ? police : mafia });
  assert.equal(g.status, 'ended');
  assert.equal(g.result.winner, 'citizens');
  assert.deepEqual(g.state.reveal.roles, Object.fromEntries(players.map((id) => [String(id), roles[id]])));
  assert.equal(g.result.nights[0].check, police === mafia ? null : mafia);
  // 끝나면 누구나 스레드에 쓸 수 있어요
  assert.ok(!(await call('POST', `${R()}/messages`, { kind: 'chat', body: '재밌었어요', threadId: g.id }, T.u6)).error);
  await wait(80);
  // 비밀 누출 확인: 끝나기 전 공개 이벤트·알림에 역할이 없고, 마피아 동료 고름은 마피아에게만, 구경꾼은 game.private 를 받지 않아요
  for (const [id, s] of Object.entries(socks)) {
    for (const e of s.events.filter((x) => (x.event === 'game.updated' && x.data.id === g.id && x.data.status !== 'ended') || x.type === 'notify')) {
      const text = JSON.stringify(e);
      for (const w of ['"police"', '"doctor"', '"citizen"', '"roles"', '"picks"', '"checks"']) assert.ok(!text.includes(w), `${id} 공개 이벤트에 ${w}`);
      if (e.event === 'game.updated' && String(e.data.phase).startsWith('night-')) assert.deepEqual(e.data.waiting, []);
    }
    const privates = s.events.filter((x) => x.event === 'game.private' && x.data.gameId === g.id);
    if (Number(id) === ID.u6) assert.equal(privates.length, 0);
    for (const e of privates) {
      assert.equal(e.data.secrets.role.role, roles[id]);
      if (roles[id] !== 'mafia') assert.equal(e.data.secrets.night?.picks, undefined);
      if (roles[id] !== 'police') assert.equal(e.data.secrets.checks, undefined);
    }
  }
  assert.equal(verifyFairness((await look(T.u6, g.id)).game).status, 'verified');
  for (const [id, s] of Object.entries(socks)) if (Number(id) !== ID.plan) await shut(s);
});

test('숨은 역할은 1:1 대화에서 열 수 없고, 인원이 모자라면 시작할 수 없음', async () => {
  const dm = (await call('POST', '/api/dm', { userId: ID.u1 }, T.plan)).room;
  for (const type of ['liar', 'mafia']) {
    const r = await call('POST', `/api/rooms/${dm.id}/messages`, { kind: 'chat', body: '', game: { type, config: {} } }, T.plan);
    assert.equal(r.error.code, 'game_not_in_dm');
  }
  const m = (await open(T.plan, { type: 'mafia', title: '', config: {} })).messages[0];
  assert.deepEqual(m.game.config, { ai: false });
  for (const k of ['u1', 'u2', 'u3']) await act(T[k], m.id, 'join');
  assert.equal((await act(T.plan, m.id, 'start', { salt: newSalt() })).error.code, 'not_enough_players');
  await act(T.plan, m.id, 'cancel');
});

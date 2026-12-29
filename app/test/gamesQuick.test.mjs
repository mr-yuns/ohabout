// 대화방 게임 2단계 '바로 결정' 묶음(돌림판·주사위·제비뽑기·가위바위보)의 규칙 모듈과 화면 공용 규칙.
// 서버 흉내(advance 로 사건을 차례로 반영)로 진행 → 끝 → 공개된 씨앗으로 다시 계산(공정성 확인됨)까지, 마감·나감·예외를 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { makeRand, seedHashOf } from '../core/games/random.mjs';
import { advance, canonical, gameContent, gameLine, gameModule, gamePill, gamePlainMeta, gameProblem, matchGame, verifyFairness } from '../core/games/index.mjs';
import { activityBlockText, activityMessage, parseActivityDraft } from '../core/activityRequest.mjs';
import { WHEEL_ROUNDS } from '../core/games/wheel.mjs';
import {
  diceRows, diceResultText, gameActions, gameFoot, gameRequest, gameResultText, lotsView, rpsRoundText, rpsView, splitItems, wheelRotation, wheelResultText,
} from '../src/lib/games.js';

// 서버 흉내: server/src/games.js 의 commit 과 같은 순서(시작은 단계 0, 그 뒤 수 번호가 단계)로 advance 를 불러요.
function sim(type, { config = {}, players = [11, 12, 13], gameId = 900 } = {}) {
  const mod = gameModule(type);
  const seed = randomBytes(32).toString('hex');
  const salt = 'salt-abcdef';
  const game = { id: gameId, type, seed, seedHash: seedHashOf(seed), salt, config: mod.cleanConfig(config), startPlayers: [...players], moves: [], startedAt: 'x' };
  let g = { config: game.config, players: [...players], phase: null, state: {}, hidden: null };
  let result = null;
  let seq = 0;
  let deadlineMs = null;
  const secrets = {};
  const step = (ev, s) => {
    const n = advance(mod, g, ev, makeRand({ seed, salt, gameId, step: s }));
    g = { config: g.config, players: n.players, phase: n.phase, state: n.state, hidden: n.hidden };
    if (n.result) result = n.result;
    deadlineMs = n.deadlineMs;
    for (const [uid, slots] of Object.entries(n.secrets || {})) secrets[uid] = { ...(secrets[uid] || {}), ...slots };
  };
  step({ kind: 'start' }, 0);
  return {
    mod, secrets,
    get g() { return g; },
    get result() { return result; },
    get deadlineMs() { return deadlineMs; },
    waiting: () => mod.waiting(g),
    move(userId, move) {
      const problem = mod.moveProblem(g, move, userId);
      if (problem) return problem;
      seq++;
      game.moves.push({ seq, userId, kind: 'move', data: move });
      step({ kind: 'move', move, userId }, seq);
      return null;
    },
    deadline() { seq++; game.moves.push({ seq, userId: null, kind: 'deadline', data: null }); step({ kind: 'deadline' }, seq); },
    leave(userId) { seq++; game.moves.push({ seq, userId, kind: 'leave', data: null }); step({ kind: 'leave', userId }, seq); },
    // 화면이 받는 공개 상태(gameOut 모양)
    out() {
      const status = result ? 'ended' : 'running';
      return {
        ...game, status, phase: g.phase, state: mod.publicView(g.state), result,
        waiting: status === 'running' ? mod.waiting(g) : [], players: g.players.map((userId, seat) => ({ userId, seat })),
        moves: [...game.moves],
      };
    },
  };
}

test('돌림판: 올리자마자 1회차, 다시 돌리기는 같은 카드에 5회차까지, 누구나/올린 사람만, 마감이면 끝, 다시 계산이 같음', () => {
  const w = sim('wheel', { config: { count: 4 }, players: [11] });
  assert.equal(w.g.phase, 'spun');
  assert.equal(w.g.state.rounds.length, 1);
  assert.ok(w.g.state.rounds[0].index >= 0 && w.g.state.rounds[0].index < 4);
  assert.equal(w.g.state.rounds[0].by, 11);
  assert.deepEqual(w.waiting(), [], '차례가 없어요(내 차례 알림 없음)');
  assert.equal(w.deadlineMs, 60000);
  // 방 구성원 누구나 다시 돌림(기본), 회차가 쌓임
  for (const by of [12, 13, 11, 12]) assert.equal(w.move(by, { kind: 'spin' }), null);
  assert.equal(w.g.state.rounds.length, WHEEL_ROUNDS);
  assert.deepEqual(w.result, { index: w.g.state.rounds[4].index, rounds: 5 });
  assert.equal(w.move(13, { kind: 'spin' }), '지금은 돌릴 수 없어요.');
  assert.equal(verifyFairness(w.out()).status, 'verified');
  // 결과를 바꿔치기하면 알아챔
  const bad = w.out();
  bad.state = { rounds: bad.state.rounds.map((r) => ({ ...r, index: (r.index + 1) % 4 })) };
  assert.equal(verifyFairness(bad).status, 'mismatch');
  // "누구나 다시 돌리기"를 끄면 올린 사람만, 마감(1분)이면 마지막 회차로 끝
  const only = sim('wheel', { config: { count: 3, anyone: false }, players: [11] });
  assert.equal(only.move(12, { kind: 'spin' }), '돌림판을 올린 사람만 다시 돌릴 수 있어요.');
  assert.equal(only.move(11, { kind: 'spin' }), null);
  only.deadline();
  assert.equal(only.result.rounds, 2);
  assert.equal(only.result.index, only.g.state.rounds[1].index);
  assert.equal(verifyFairness(only.out()).status, 'verified');
  // 뽑기는 고르게 퍼짐(서버 씨앗, 칸 수 n 의 거부 표본)
  const counts = Array(3).fill(0);
  for (let i = 0; i < 600; i++) counts[sim('wheel', { config: { count: 3 }, players: [1], gameId: i + 1 }).g.state.rounds[0].index]++;
  assert.ok(counts.every((c) => c > 150 && c < 250), counts.join(','));
});

test('돌림판 글자: 항목 2~12개(각 20자)는 잠긴 본문에만, 서버는 개수만, 옛 앱 한 줄', () => {
  const game = { type: 'wheel', title: '점심', labels: [' 김밥 ', '라멘', '샐러드'], config: { count: 3 }, salt: 'abcdefgh12' };
  assert.equal(gameProblem(game), null);
  assert.deepEqual(gameContent(game), { type: 'wheel', title: '점심', labels: ['김밥', '라멘', '샐러드'] });
  assert.deepEqual(gamePlainMeta(game), { type: 'wheel', config: { count: 3, anyone: true }, salt: 'abcdefgh12' });
  assert.ok(!JSON.stringify(gamePlainMeta(game)).includes('김밥'));
  assert.equal(gameLine(gameContent(game)), '🎡 돌림판: 점심 / 김밥 · 라멘 · 샐러드');
  assert.match(gameProblem({ ...game, labels: ['하나'], config: { count: 1 } }), /2~12개/);
  assert.match(gameProblem({ ...game, labels: ['가', '나', '다'], config: { count: 2 } }), /항목 수가 맞지 않아요/);
  assert.match(gameProblem({ ...game, labels: ['가', 'x'.repeat(21)], config: { count: 2 } }), /20자/);
  assert.match(gameProblem({ ...game, labels: Array(13).fill('가'), config: { count: 13 } }), /2~12개/);
  // 풀 때: 잠긴 본문의 항목이 틀렸으면 카드로 그리지 않음
  assert.deepEqual(matchGame({ type: 'wheel' }, { type: 'wheel', title: '', labels: ['a', 'b'] }), { type: 'wheel', title: '', labels: ['a', 'b'] });
  assert.equal(matchGame({ type: 'wheel' }, { type: 'wheel', title: '', labels: ['a'] }), null);
  assert.equal(gameModule('wheel').dmOk, true);
  assert.equal(gameModule('wheel').autoStart, true);
});

test('돌림판 화면: 모든 화면이 같은 칸에 멈추는 각도, 결과 글, [다시 돌리기]', () => {
  const norm = (deg) => ((deg % 360) + 360) % 360;
  for (const [index, count] of [[0, 2], [1, 2], [3, 5], [11, 12]]) {
    const stop = wheelRotation(index, count);
    // 위쪽 표시(0도)가 칸 가운데((i+0.5)·360/n)를 가리켜요.
    assert.ok(Math.abs(norm(stop + ((index + 0.5) * 360) / count)) < 1e-9 || Math.abs(norm(stop + ((index + 0.5) * 360) / count) - 360) < 1e-9);
    // 어디서 출발해도 앞으로 5바퀴 넘게 돌아 같은 자리에 멈춤
    for (const from of [0, 123.4, -800]) {
      const to = wheelRotation(index, count, from);
      assert.ok(to - from >= 1800 && to - from < 2160);
      assert.ok(Math.abs(norm(to) - norm(stop)) < 1e-6 || Math.abs(Math.abs(norm(to) - norm(stop)) - 360) < 1e-6);
    }
  }
  const game = { type: 'wheel', status: 'running', config: { count: 3, anyone: true }, state: { rounds: [{ index: 2, by: 1 }, { index: 0, by: 2 }] }, players: [{ userId: 1 }] };
  assert.equal(wheelResultText(game, ['김밥', '라멘', '샐러드']), '김밥 · 2회차');
  assert.equal(gamePill(game, 5).label, '2회차');
  assert.deepEqual(gameActions(game, 5).secondary, { label: '다시 돌리기', path: 'move', body: { kind: 'spin' } });
  assert.equal(gameActions({ ...game, config: { count: 3, anyone: false } }, 5).secondary, null);
  assert.ok(gameActions({ ...game, config: { count: 3, anyone: false } }, 1).secondary);
  assert.deepEqual(gameFoot(game), { ids: [], count: '' }, '진행 중에는 위 알약이 회차를, 본문이 돌린 사람을 말해 아래 줄을 두지 않음');
  assert.equal(gameFoot({ ...game, status: 'ended' }, 5).count, '2회차', '끝나면 알약이 "끝"이라 아래 줄이 말함');
  assert.equal(gameResultText({ ...game, status: 'ended' }, String, { labels: ['김밥', '라멘', '샐러드'] }), '김밥 · 2회차');
});

test('주사위: 개수(합)·목표, 동점이면 동점자끼리 다시, 마감 자동, 예전 판(개수·다시 굴리기 없음)도 다시 계산이 같음', () => {
  const d = sim('dice', { config: { target: 'high', count: 3 } });
  for (const id of [11, 12]) assert.equal(d.move(id, { kind: 'roll' }), null);
  const r11 = d.g.state.rolls['11'];
  assert.equal(r11.faces.length, 3);
  assert.equal(r11.value, r11.faces.reduce((a, b) => a + b, 0));
  assert.deepEqual(d.waiting(), [13]);
  d.deadline();
  // 마감: 안 굴린 사람은 서버가 대신(자동)
  const after = d.out();
  const auto = (after.state.past?.[0] || after.state.rolls)['13'];
  assert.equal(auto.auto, true);
  // 끝까지(동점이면 다음 라운드를 마감으로) 진행하고 다시 계산
  for (let i = 0; i < 5 && !d.result; i++) d.deadline();
  assert.ok(d.result);
  assert.equal(verifyFairness(d.out()).status, 'verified');

  // 동점: 두 사람이 같은 눈이 나오는 씨앗을 찾아 2라운드를 봐요(1/6 확률이라 여러 판을 돌려요).
  let tie = null;
  for (let i = 0; i < 300 && !tie; i++) {
    const t = sim('dice', { config: { target: 'low' }, players: [21, 22, 23], gameId: 2000 + i });
    t.move(21, { kind: 'roll' }); t.move(22, { kind: 'roll' }); t.move(23, { kind: 'roll' });
    if (t.g.state.round === 2) tie = t;
  }
  assert.ok(tie, '동점 판을 찾지 못했어요');
  assert.equal(tie.g.phase, 'roll-2', '라운드마다 단계 이름이 달라 차례 번호가 올라요');
  const tied = tie.g.state.tied;
  assert.ok(tied.length >= 2);
  assert.deepEqual(tie.waiting().sort(), [...tied].sort());
  const notTied = [21, 22, 23].find((id) => !tied.includes(id));
  if (notTied) assert.equal(tie.move(notTied, { kind: 'roll' }), '동점인 사람만 다시 굴려요.');
  assert.equal(tie.deadlineMs, 30000);
  const rows = diceRows({ ...tie.out(), status: 'running' });
  assert.ok(rows.filter((r) => r.again).every((r) => r.waiting && r.value == null), '동점자는 이번 라운드를 기다리는 중');
  if (notTied) assert.ok(rows.find((r) => r.userId === notTied).value, '나머지는 앞 라운드 값');
  for (let i = 0; i < 6 && !tie.result; i++) for (const id of tie.waiting()) tie.move(id, { kind: 'roll' });
  assert.ok(tie.result.winners.length >= 1);
  assert.equal(verifyFairness(tie.out()).status, 'verified');

  // 예전 판(1단계에서 만든 설정 { target })은 동점이어도 그대로 끝: 다시 계산이 바뀌지 않아요.
  const mod = gameModule('dice');
  const g = { config: { target: 'high' }, players: [1, 2], phase: 'roll', state: { rolls: { 1: { value: 4 } } }, hidden: null };
  const out = advance(mod, g, { kind: 'move', move: { kind: 'roll' }, userId: 2 }, { int: () => 3 });
  assert.equal(out.phase, 'done');
  assert.deepEqual(out.state, { rolls: { 1: { value: 4 }, 2: { value: 4 } } });
  assert.deepEqual(out.result, { winners: [1, 2], value: 4 });
  assert.match(gameProblem({ type: 'dice', config: { count: 4 } }), /1~3개/);
});

test('주사위 화면: 안 굴린 사람은 "기다리는 중"(굴리는 중이 아님), 결과 줄', () => {
  const game = { type: 'dice', status: 'running', config: { target: 'high', count: 2 }, startPlayers: [1, 2], players: [{ userId: 1 }, { userId: 2 }], state: { rolls: { 1: { value: 7, faces: [3, 4] } } } };
  const rows = diceRows(game);
  assert.deepEqual(rows.map((r) => [r.userId, r.value, r.waiting]), [[1, 7, false], [2, null, true]]);
  assert.deepEqual(rows[0].faces, [3, 4]);
  const ended = { ...game, status: 'ended', state: { round: 2, tied: [1, 2], rolls: { 1: { value: 9 }, 2: { value: 5 } }, past: [{ 1: { value: 6 }, 2: { value: 6 } }] }, result: { winners: [1], value: 9, round: 2 } };
  assert.equal(diceResultText(ended, (id) => `사람${id}`), '사람1 님이 뽑혔어요 · 가장 높은 눈 9 · 2라운드');
  assert.equal(diceRows(ended)[0].userId, 1, '끝나면 정해진 사람이 맨 위');
  // 값마다 굴린 라운드: 동점으로 2라운드가 되어도 앞서 굴린 사람(3)의 값은 1라운드 것 그대로라 주사위가 또 구르지 않음
  const again = { ...game, startPlayers: [1, 2, 3], players: [1, 2, 3].map((userId) => ({ userId })), state: { round: 2, tied: [1, 2], rolls: { 1: { value: 9 } }, past: [{ 1: { value: 6 }, 2: { value: 6 }, 3: { value: 2 } }] } };
  assert.deepEqual(diceRows(again).map((r) => [r.userId, r.value, r.round]), [[1, 9, 2], [2, null, 1], [3, 2, 1]]);
});

test('제비뽑기: 사람마다 한 장, 순서는 시작 때 서버가 섞음(서버만 앎), 뽑는 즉시 공개 / 모두 뽑은 뒤 공개, 마감 자동, 나감', () => {
  const players = [1, 2, 3, 4, 5];
  const l = sim('lots', { config: { wins: 2 }, players });
  assert.equal(l.g.hidden.deck.length, 5);
  assert.deepEqual([...l.g.hidden.deck].sort(), [-1, -1, -1, 0, 1]);
  assert.ok(!('deck' in l.mod.publicView(l.g.state)), '섞은 순서는 공개 상태에 없음');
  assert.equal(l.move(3, { kind: 'draw' }), null);
  assert.equal(l.g.state.picks['3'].ticket, l.g.hidden.deck[0], '먼저 뽑은 사람이 섞은 첫 장');
  assert.equal(l.move(3, { kind: 'draw' }), '이미 뽑았어요.');
  assert.equal(l.move(9, { kind: 'draw' }), '참가한 사람만 뽑을 수 있어요.');
  l.move(1, { kind: 'draw' });
  l.deadline();
  // 마감: 남은 사람은 자리 순서대로 남은 제비(자동)
  const st = l.g.state;
  assert.deepEqual([2, 4, 5].map((id) => [st.picks[String(id)].order, st.picks[String(id)].auto]), [[2, true], [3, true], [4, true]]);
  assert.equal(l.result.winners.length, 2);
  assert.equal(verifyFairness(l.out()).status, 'verified');
  // 섞은 순서를 바꿔치기하면 알아챔
  const bad = l.out();
  bad.result = { ...bad.result, winners: [...players].filter((id) => !bad.result.winners.includes(id)).slice(0, 2) };
  assert.equal(verifyFairness(bad).status, 'mismatch');

  // 모두 뽑은 뒤 한꺼번에: 뽑은 사람만 자기 제비를 봐요(비밀 칸), 공개 상태에는 없음
  const e = sim('lots', { config: { wins: 1, reveal: 'end' }, players: [1, 2, 3] });
  e.move(2, { kind: 'draw' });
  assert.equal(e.g.state.picks['2'].ticket, undefined);
  assert.equal(typeof e.secrets['2'].ticket, 'number');
  assert.deepEqual(e.mod.privateView(e.g.state, 2, e.secrets['2']), { ticket: e.secrets['2'].ticket });
  assert.equal(e.mod.privateView(e.g.state, 1, {}), null);
  const view = lotsView({ ...e.out(), status: 'running' }, { ticket: e.secrets['2'].ticket }, 2);
  assert.equal(view.cells[0].mine, true);
  assert.equal(view.cells[0].ticket, e.secrets['2'].ticket);
  assert.equal(view.left, 2);
  assert.equal(lotsView({ ...e.out(), status: 'running' }, null, 1).cells[0].ticket, null, '남의 제비는 가려요');
  // 진행 중 나감: 남은 사람이 모두 뽑았으면 끝(남은 당첨은 unclaimed)
  e.move(1, { kind: 'draw' });
  e.leave(3);
  assert.ok(e.result);
  assert.ok(Object.values(e.g.state.picks).every((p) => typeof p.ticket === 'number'), '끝나면 모두 공개');
  assert.equal(e.result.winners.length + (e.result.unclaimed || 0), 1);
  assert.equal(verifyFairness(e.out()).status, 'verified');
  // 당첨 수가 참가자 이상이면 한 장은 꽝으로 남김
  assert.equal(sim('lots', { config: { wins: 5 }, players: [1, 2] }).g.state.wins, 1);
  assert.match(gameProblem({ type: 'lots', config: { wins: 0 } }), /당첨은/);
  assert.match(gameProblem({ type: 'lots', config: { wins: 1 }, prizes: ['발표', '간식'] }), /당첨 수보다/);
  assert.deepEqual(gameContent({ type: 'lots', title: '', prizes: [' 발표 '] }), { type: 'lots', title: '', prizes: ['발표'] });
});

test('가위바위보: 낸 값은 공개 전까지 서버만(공개 상태에 없음, 본인 비밀 칸), 비기면 다시, 이긴/진 한 사람, 안 낸 사람은 짐', () => {
  const r = sim('rps', { config: { target: 'lose' }, players: [1, 2, 3, 4] });
  assert.equal(r.g.phase, 'throw-1');
  assert.equal(r.move(1, { kind: 'throw', data: { hand: 'lizard' } }), '가위·바위·보 가운데 하나를 선택해 주세요.');
  r.move(1, { kind: 'throw', data: { hand: 'rock' } });
  assert.ok(!JSON.stringify(r.mod.publicView(r.g.state)).includes('rock'), '공개 상태에 낸 값이 없음');
  assert.deepEqual(r.g.state.thrown, [1]);
  assert.deepEqual(r.secrets['1'], { hand: { round: 1, hand: 'rock' } });
  assert.deepEqual(r.mod.privateView(r.g.state, 1, r.secrets['1']), { hand: 'rock' });
  assert.equal(r.move(1, { kind: 'throw', data: { hand: 'paper' } }), '이미 냈어요.');
  // 모두 같은 손 → 비김: 같은 사람끼리 다시(단계 이름이 바뀌어 차례 번호가 오름)
  for (const id of [2, 3, 4]) r.move(id, { kind: 'throw', data: { hand: 'rock' } });
  assert.equal(r.g.phase, 'throw-2');
  assert.deepEqual(r.g.state.alive, [1, 2, 3, 4]);
  assert.equal(r.g.state.rounds[0].draw, true);
  assert.equal(r.mod.privateView(r.g.state, 1, r.secrets['1']), null, '새 라운드에는 지난 손을 보이지 않음');
  // 2라운드: 바위 둘·가위 둘 → 바위가 이김. 진 한 사람 찾기: 이긴 사람은 빠지고 가위끼리 다시
  r.move(1, { kind: 'throw', data: { hand: 'rock' } }); r.move(2, { kind: 'throw', data: { hand: 'rock' } });
  r.move(3, { kind: 'throw', data: { hand: 'scissors' } }); r.move(4, { kind: 'throw', data: { hand: 'scissors' } });
  assert.deepEqual(r.g.state.alive, [3, 4]);
  assert.deepEqual(r.g.state.rounds[1].out, [1, 2]);
  assert.equal(rpsRoundText(r.g.state.rounds[1], 'lose'), '바위가 이겼어요. 가위를 낸 2명이 다시 해요');
  assert.equal(r.move(1, { kind: 'throw', data: { hand: 'rock' } }), '이번 라운드에서 빠졌어요.');
  // 3라운드: 세 가지가 다 나올 수는 없으니(두 명) 한 명만 내고 마감 → 안 낸 사람이 짐 = 진 한 사람
  r.move(3, { kind: 'throw', data: { hand: 'paper' } });
  r.deadline();
  assert.deepEqual(r.result, { userId: 4, target: 'lose', round: 3 });
  assert.equal(verifyFairness(r.out()).status, 'verified');
  // 이긴 한 사람: 세 가지가 다 나오면 비김, 진 사람이 빠짐
  const w = sim('rps', { config: { target: 'win' }, players: [1, 2, 3] });
  w.move(1, { kind: 'throw', data: { hand: 'rock' } }); w.move(2, { kind: 'throw', data: { hand: 'paper' } }); w.move(3, { kind: 'throw', data: { hand: 'scissors' } });
  assert.equal(w.g.state.rounds[0].draw, true);
  w.move(1, { kind: 'throw', data: { hand: 'paper' } }); w.move(2, { kind: 'throw', data: { hand: 'rock' } }); w.move(3, { kind: 'throw', data: { hand: 'rock' } });
  assert.deepEqual(w.result, { userId: 1, target: 'win', round: 2 });
  assert.equal(verifyFairness(w.out()).status, 'verified');
  // 아무도 안 내면 정하지 못하고 끝
  const none = sim('rps', { players: [1, 2] });
  none.deadline();
  assert.equal(none.result.none, true);
  // 진행 중 나감: 한 사람 남으면 끝
  const left = sim('rps', { config: { target: 'win' }, players: [1, 2] });
  left.move(1, { kind: 'throw', data: { hand: 'rock' } });
  left.leave(2);
  assert.deepEqual(left.result, { userId: 1, target: 'win', round: 1 });
  assert.equal(verifyFairness(left.out()).status, 'verified');
  assert.equal(gameModule('rps').dmOk, true);
});

test('가위바위보 화면: 냈는지 칩(무엇은 가림), 남은 사람은 본문이 말하고 발에 되풀이하지 않음', () => {
  const game = { type: 'rps', status: 'running', config: { target: 'lose' }, players: [1, 2, 3].map((userId) => ({ userId })), waiting: [2, 3], state: { round: 2, alive: [1, 2, 3], thrown: [1], rounds: [] } };
  assert.deepEqual(rpsView(game).chips, [{ userId: 1, thrown: true }, { userId: 2, thrown: false }, { userId: 3, thrown: false }]);
  assert.deepEqual(gameFoot(game), { ids: [], count: '' });
  assert.equal(gamePill(game, 1).label, '2라운드');
  assert.equal(gameActions(game, 2).primary.label, '내기');
  assert.equal(gameResultText({ ...game, status: 'ended', result: { userId: 3, target: 'lose' } }, (id) => `사람${id}`), '사람3 님이 졌어요');
});

test('AI 블록: 돌림판 항목·제비 당첨 이름을 받고 결과(멈출 칸·당첨자)는 버림, 돌림판은 바로 돌림(salt)', () => {
  const text = '점심 메뉴 돌림판이에요.\n\n```ohabout-activity\n{"kind":"game","game":"wheel","title":"점심 메뉴","items":["김밥","라멘","샐러드","국밥"],"result":2,"index":1,"winner":"라멘","config":{"anyone":true,"pick":3}}\n```';
  const found = parseActivityDraft(text);
  assert.equal(found.kind, 'game');
  assert.equal(found.ready, undefined, 'AI 가 채운 항목은 미리보기로');
  assert.deepEqual(found.draft, { type: 'wheel', title: '점심 메뉴', config: { count: 4, anyone: true }, labels: ['김밥', '라멘', '샐러드', '국밥'] });
  assert.ok(!/result|winner|index|pick/.test(JSON.stringify(found.draft)));
  // 다시 쓴 블록도 같은 제안으로 읽힘
  assert.deepEqual(parseActivityDraft(activityBlockText(found)).draft, found.draft);
  const msg = activityMessage('game', found.draft, { referee: 3 });
  assert.equal(msg.game.type, 'wheel');
  assert.deepEqual(msg.game.labels, ['김밥', '라멘', '샐러드', '국밥']);
  assert.deepEqual(msg.game.config, { count: 4, anyone: true });
  // 혼자 바로 시작이어도 salt 는 AI 제안에서 만들지 않아요: 잠그기 계층이 씨앗 약속을 받은 뒤 시도마다 새로 만들어요(content.mjs)
  assert.equal(msg.game.salt, undefined, '혼자 바로 시작: salt 는 올릴 때 잠그기 계층이 보탬');
  assert.equal(msg.game.referee, undefined);
  assert.equal(msg.game.players, undefined, '돌리는 사람은 서버가 올린 사람으로 정함');
  // 항목이 없으면 읽지 못한 제안
  assert.equal(parseActivityDraft('```ohabout-activity\n{"kind":"game","game":"wheel","title":"점심"}\n```').kind, null);
  // 제비뽑기: 당첨 이름 수가 당첨 수(없으면 이름 수), 당첨자는 버림
  const lots = parseActivityDraft('```ohabout-activity\n{"kind":"game","game":"lots","title":"발표","prizes":["발표"],"winners":["민수"],"ready":true}\n```');
  assert.deepEqual(lots.draft, { type: 'lots', title: '발표', config: { wins: 1, reveal: 'each' }, prizes: ['발표'] });
  assert.deepEqual(activityMessage('game', lots.draft).game, { type: 'lots', title: '발표', config: { wins: 1, reveal: 'each' }, prizes: ['발표'] });
  // 가위바위보: 진 한 사람
  const rps = parseActivityDraft('```ohabout-activity\n{"kind":"game","game":"rps","title":"커피","config":{"target":"lose"},"hands":{"민수":"rock"},"ready":true}\n```');
  assert.deepEqual(rps.draft, { type: 'rps', title: '커피', config: { target: 'lose' } });
});

test('설정 창 규칙(Mac·폰 같음): 돌림판 항목·사람, 주사위 개수, 제비 당첨, 가위바위보 목표, 참가 방식', () => {
  assert.deepEqual(splitItems('김밥, 라멘\n샐러드,, '), ['김밥', '라멘', '샐러드']);
  const names = { 1: '나', 2: '지영', 3: '현우' };
  const wheel = gameRequest('wheel', { title: ' 점심 ', source: 'text', text: '김밥, 라멘', anyone: true }, { everyone: [1, 2, 3] });
  // salt 는 설정 창이 아니라 잠그기 계층이 씨앗 약속을 받은 뒤 만들어요(content.mjs, 다시 보낼 때마다 새 값)
  assert.deepEqual(wheel.game, { type: 'wheel', title: '점심', labels: ['김밥', '라멘'], config: { count: 2, anyone: true } });
  const people = gameRequest('wheel', { source: 'people', people: [2, 3], anyone: false }, { everyone: [1, 2, 3], nameOf: (id) => names[id] });
  assert.deepEqual(people.game.labels, ['지영', '현우']);
  assert.equal(people.game.config.anyone, false);
  assert.match(gameRequest('wheel', { source: 'text', text: '하나' }).error, /2개 이상/);
  const dice = gameRequest('dice', { mode: 'all', target: 'low', count: 2 }, { everyone: [1, 2] });
  assert.deepEqual(dice.game.config, { target: 'low', count: 2 });
  assert.deepEqual(dice.game.players, [1, 2]);
  assert.match(gameRequest('lots', { mode: 'all', wins: 2 }, { everyone: [1, 2] }).error, /참가자\(2명\)보다 적게/);
  assert.deepEqual(gameRequest('lots', { mode: 'open', wins: 1, prizes: '발표, 간식', reveal: 'end' }).game, { type: 'lots', title: '', config: { wins: 2, reveal: 'end' }, prizes: ['발표', '간식'] });
  // 가위바위보는 동의 없이 바로 시작할 수 없게 바뀌었어요(안 낸 사람이 짐): [방 사람 모두 바로]를 골라 두어도 모집 카드로 올려요
  assert.deepEqual(gameRequest('rps', { mode: 'all', target: 'lose' }, { everyone: [1] }).game, { type: 'rps', title: '', config: { target: 'lose' } });
  assert.deepEqual(gameRequest('rps', { mode: 'open', target: 'lose' }).game, { type: 'rps', title: '', config: { target: 'lose' } });
  assert.equal(canonical(gameRequest('rps', { mode: 'open', target: 'win' }).game.config), '{"target":"win"}');
});

// 2026-11: AI 가 돌림판을 올렸는데 안내가 '사다리 게임을 바로 올렸어요'로 보였음(실제 AI 로 확인). 게임은 종류 이름 + 목적격 조사.
test('AI 답 안내: 올린 게임 종류 이름으로("돌림판을", "가위바위보를")', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8');
  assert.match(src, /activityKind === 'game' \? gameName\(activityDraft\.draft\?\.type\) \|\| t\('ai\.chat\.gameFallback'\) : ''/);
  assert.match(src, /game: gameLabel, ko: gameLabel \+ josa\(gameLabel, '을', '를'\)/); // 한국어는 종류 이름 + 목적격 조사
  const { josa } = await import('../src/lib/format.js');
  assert.equal('돌림판' + josa('돌림판', '을', '를'), '돌림판을');
  assert.equal('가위바위보' + josa('가위바위보', '을', '를'), '가위바위보를');
});

// 대화방 게임 4단계 오목(core/games/omok.mjs): 승리 판정(가로·세로·대각·6목 이상), 차례·시간 초과·무르기·기권·나감,
// 공정성 다시 계산(흑 뽑기), 화면 규칙(lib/omok.js), AI 블록(상대 이름 → 방 구성원 번호).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { advance, canonical, gameModule, gamePill, replayGame, verifyFairness } from '../core/games/index.mjs';
import { makeRand, seedHashOf } from '../core/games/random.mjs';
import omok, { OMOK_SIZE, OMOK_TIMEOUTS, OMOK_TURN_MS, OMOK_UNDO_MS, boardOf, fiveAt } from '../core/games/omok.mjs';
import { activityMessage, memberByName, parseActivityDraft } from '../core/activityRequest.mjs';
import { omokResultText, omokSeats, omokStonesAt, omokCellName, omokMoveText } from '../src/lib/omok.js';
import { gameActions, gameRequest } from '../src/lib/games.js';

// 서버 흉내(server/src/games.js commit 과 같은 순서): 사건마다 수 번호(seq)를 올리고 그 번호의 뽑기 도구로 advance.
function table({ players = [11, 12], seed = randomBytes(32).toString('hex') } = {}) {
  const mod = gameModule('omok');
  const game = { id: 901, type: 'omok', seed, seedHash: seedHashOf(seed), salt: 'salt-omok-01', config: { opponent: null }, startPlayers: players, moves: [], startedAt: 'x' };
  let g = { config: game.config, players, phase: null, state: {} };
  let result = null;
  let seq = 0;
  let deadlineMs = null;
  const run = (ev, data = null) => {
    const step = ev.kind === 'start' ? 0 : ++seq;
    if (ev.kind !== 'start') game.moves.push({ seq: step, userId: ev.userId ?? null, kind: ev.kind, data });
    const n = advance(mod, g, ev, makeRand({ seed, salt: game.salt, gameId: game.id, step }));
    g = { config: g.config, players: n.players, phase: n.phase, state: n.state };
    deadlineMs = n.deadlineMs;
    if (n.result) result = n.result;
    return n;
  };
  run({ kind: 'start' });
  const who = (c) => (c === 'b' ? g.state.black : g.state.white);
  const t = {
    get g() { return g; }, get result() { return result; }, get deadlineMs() { return deadlineMs; }, who,
    problem: (userId, move) => mod.moveProblem(g, move, userId),
    move(userId, move) {
      const p = mod.moveProblem(g, move, userId);
      if (p) throw new Error(p);
      return run({ kind: 'move', move, userId }, move);
    },
    place(c, x, y) { return t.move(who(c), { kind: 'place', data: { x, y } }); },
    deadline: () => run({ kind: 'deadline' }),
    leave: (userId) => run({ kind: 'leave', userId }),
    done: () => ({ ...game, status: 'ended', phase: g.phase, state: mod.publicView(g.state), result }),
  };
  return t;
}

test('규칙 모듈 꼴: 두 사람·1:1 허용·심판 없음·차례 게임·도전 대기 알약·고르기 창 ready', () => {
  assert.equal(gameModule('omok'), omok);
  assert.equal(omok.minPlayers, 2);
  assert.equal(omok.maxPlayers, 2);
  assert.equal(omok.dmOk, true);
  assert.equal(omok.referee, 'none');
  assert.equal(omok.simultaneous, false);
  assert.equal(omok.startWhenFull, true);
  assert.equal(gamePill({ type: 'omok', status: 'open', players: [{ userId: 1 }] }, 1).label, '도전 대기');
  assert.equal(omok.configProblem({ opponent: 'x' }), '상대를 확인해 주세요.');
  assert.deepEqual(omok.cleanConfig({ opponent: 7, extra: 1 }), { opponent: 7 });
  assert.deepEqual(omok.cleanConfig(undefined), { opponent: null });
  assert.deepEqual(omok.invitees({ opponent: 7 }), [7]);
  assert.deepEqual(omok.invitees({ opponent: null }), []);
  assert.equal(omok.plainText({ title: '점심 내기' }), '⚫ 오목: 점심 내기');
});

test('흑은 서버 씨앗 뽑기: 같은 씨앗이면 같은 흑, 여러 씨앗이면 두 사람 모두 흑이 나와요', () => {
  const seed = randomBytes(32).toString('hex');
  assert.equal(table({ seed }).g.state.black, table({ seed }).g.state.black);
  const blacks = new Set(Array.from({ length: 24 }, () => table().g.state.black));
  assert.deepEqual([...blacks].sort(), [11, 12]);
  const t = table();
  assert.equal(t.g.phase, 'play');
  assert.equal(t.g.state.turn, 'b');
  assert.equal(t.deadlineMs, OMOK_TURN_MS);
  assert.deepEqual(omok.waiting({ ...t.g }), [t.g.state.black]);
});

test('승리 판정: 가로·세로·두 대각선 다섯 줄, 6목 이상도 이기고 줄 끝을 돌려줘요', () => {
  const cells = (stones) => boardOf(stones.map(([x, y]) => [x, y, 'b']));
  const row = [[3, 7], [4, 7], [5, 7], [6, 7], [7, 7]];
  assert.deepEqual(fiveAt(cells(row), 5, 7, 'b'), { length: 5, line: [[3, 7], [7, 7]] });
  const col = [[0, 0], [0, 1], [0, 2], [0, 3], [0, 4]];
  assert.deepEqual(fiveAt(cells(col), 0, 4, 'b').line, [[0, 0], [0, 4]]);
  const diag = [[10, 10], [11, 11], [12, 12], [13, 13], [14, 14]];
  assert.deepEqual(fiveAt(cells(diag), 12, 12, 'b').line, [[10, 10], [14, 14]]);
  const anti = [[4, 10], [5, 9], [6, 8], [7, 7], [8, 6]];
  assert.deepEqual(fiveAt(cells(anti), 4, 10, 'b').line, [[4, 10], [8, 6]]);
  // 6목(자유 규칙): 이기고 여섯 칸 전체를 줄로
  const six = [[2, 3], [3, 3], [4, 3], [6, 3], [7, 3], [5, 3]];
  assert.deepEqual(fiveAt(cells(six), 5, 3, 'b'), { length: 6, line: [[2, 3], [7, 3]] });
  // 넷은 아직, 다른 색이 끼면 끊김, 판 끝을 넘지 않음
  assert.equal(fiveAt(cells(row.slice(0, 4)), 5, 7, 'b'), null);
  const cut = boardOf([[0, 0, 'b'], [1, 0, 'b'], [2, 0, 'w'], [3, 0, 'b'], [4, 0, 'b'], [5, 0, 'b']]);
  assert.equal(fiveAt(cut, 3, 0, 'b'), null);
  assert.equal(fiveAt(cells([[11, 0], [12, 0], [13, 0], [14, 0]]), 14, 0, 'b'), null);
});

test('한 판: 번갈아 두기, 차례·빈 칸 검사, 다섯 줄로 끝, 공정성 다시 계산(같음·바꿔치기 감지)', () => {
  const t = table();
  const B = t.who('b');
  const W = t.who('w');
  assert.equal(t.problem(W, { kind: 'place', data: { x: 7, y: 7 } }), '상대 차례예요.');
  assert.equal(t.problem(99, { kind: 'place', data: { x: 7, y: 7 } }), '두는 사람만 할 수 있어요.');
  assert.equal(t.problem(B, { kind: 'place', data: { x: 15, y: 0 } }), '판 안의 칸을 선택해 주세요.');
  assert.equal(t.problem(B, { kind: 'place', data: { x: 1.5, y: 0 } }), '판 안의 칸을 선택해 주세요.');
  assert.equal(t.problem(B, { kind: 'jump' }), '할 수 없는 행동이에요.');
  t.place('b', 7, 7);
  assert.equal(t.problem(W, { kind: 'place', data: { x: 7, y: 7 } }), '이미 돌이 있는 칸이에요.');
  assert.deepEqual(omok.waiting(t.g), [W]);
  for (let i = 1; i < 5; i++) {
    t.place('w', i, 0);
    if (i < 4) t.place('b', 7 + i, 7);
  }
  assert.equal(t.result, null);
  t.place('b', 11, 7);
  assert.equal(t.result.winner, B);
  assert.equal(t.result.color, 'b');
  assert.equal(t.result.reason, 'five');
  assert.deepEqual(t.result.line, [[7, 7], [11, 7]]);
  assert.equal(t.result.count, 9);
  assert.equal(t.g.phase, 'done');
  assert.deepEqual(omok.waiting(t.g), []);
  const done = t.done();
  assert.equal(verifyFairness(done).status, 'verified');
  assert.equal(canonical(replayGame(done).state), canonical(done.state));
  assert.equal(verifyFairness({ ...done, result: { ...done.result, winner: W } }).status, 'mismatch');
  assert.equal(verifyFairness({ ...done, state: { ...done.state, black: W, white: B } }).status, 'mismatch');
});

test('시간 초과: 수 없이 차례가 넘어가고 사람마다 세며, 세 번째면 져요', () => {
  const t = table();
  const B = t.who('b');
  const W = t.who('w');
  t.deadline();
  assert.equal(t.g.state.turn, 'w');
  assert.deepEqual(t.g.state.timeouts, { b: 1, w: 0 });
  assert.deepEqual(t.g.state.note, { kind: 'timeout', c: 'b' });
  assert.equal(t.g.state.stones.length, 0);
  assert.equal(t.deadlineMs, OMOK_TURN_MS);
  t.place('w', 0, 0);
  assert.equal(t.g.state.note, null);
  t.deadline(); // 흑 2
  t.place('w', 0, 1);
  assert.equal(t.result, null);
  t.deadline(); // 흑 3 → 짐
  assert.equal(OMOK_TIMEOUTS, 3);
  assert.deepEqual(t.result, { winner: W, color: 'w', reason: 'timeout', count: 2 });
  assert.notEqual(B, W);
  assert.equal(verifyFairness(t.done()).status, 'verified');
});

test('무르기: 방금 둔 내 수만·한 번만, 상대가 받으면 거두고 내가 다시, 거절·답 없음이면 상대 차례', () => {
  const t = table();
  const B = t.who('b');
  const W = t.who('w');
  assert.equal(t.problem(B, { kind: 'undo' }), '방금 둔 내 수만 무를 수 있어요.');
  t.place('b', 7, 7);
  assert.equal(t.problem(W, { kind: 'undo' }), '방금 둔 내 수만 무를 수 있어요.');
  t.move(B, { kind: 'undo' });
  assert.equal(t.g.phase, 'undo');
  assert.equal(t.deadlineMs, OMOK_UNDO_MS);
  assert.equal(omok.turnMsOf({ phase: 'undo' }), OMOK_UNDO_MS);
  assert.deepEqual(omok.waiting(t.g), [W]);
  assert.equal(omok.phaseLabel({ status: 'running', phase: 'undo', state: t.g.state }), '무르기 요청');
  assert.equal(t.problem(W, { kind: 'place', data: { x: 0, y: 0 } }), '무르기 요청에 먼저 답해 주세요.');
  assert.equal(t.problem(B, { kind: 'undo-answer', data: { accept: true } }), '상대가 답할 차례예요.');
  assert.equal(t.problem(W, { kind: 'undo-answer', data: {} }), '받기·거절 가운데 선택해 주세요.');
  t.move(W, { kind: 'undo-answer', data: { accept: true } });
  assert.equal(t.g.phase, 'play');
  assert.equal(t.g.state.stones.length, 0);
  assert.equal(t.g.state.turn, 'b');
  assert.deepEqual(t.g.state.note, { kind: 'undo', c: 'b', accepted: true });
  // 한 번만(받았어도)
  t.place('b', 8, 8);
  assert.equal(t.problem(B, { kind: 'undo' }), '무르기는 한 번만 요청할 수 있어요.');
  // 백의 무르기: 거절이면 흑 차례 그대로, 돌은 남아요
  t.place('w', 9, 9);
  t.move(W, { kind: 'undo' });
  t.move(B, { kind: 'undo-answer', data: { accept: false } });
  assert.equal(t.g.state.turn, 'b');
  assert.equal(t.g.state.stones.length, 2);
  assert.deepEqual(t.g.state.note, { kind: 'undo', c: 'w', accepted: false });
});

test('무르기 답이 없으면(30초) 거절과 같고, 상대가 이미 둔 뒤나 시간 초과 뒤에는 무를 수 없어요', () => {
  const t = table();
  const B = t.who('b');
  t.place('b', 7, 7);
  t.move(B, { kind: 'undo' });
  t.deadline();
  assert.equal(t.g.phase, 'play');
  assert.equal(t.g.state.turn, 'w');
  assert.deepEqual(t.g.state.note, { kind: 'undo', c: 'b', accepted: false, auto: true });
  assert.deepEqual(t.g.state.timeouts, { b: 0, w: 0 }); // 답이 없는 건 시간 초과로 세지 않아요
  const u = table();
  u.place('b', 7, 7);
  u.place('w', 8, 8);
  assert.equal(u.problem(u.who('b'), { kind: 'undo' }), '방금 둔 내 수만 무를 수 있어요.');
  u.deadline(); // 흑 시간 초과
  assert.equal(u.problem(u.who('w'), { kind: 'undo' }), '방금 둔 내 수만 무를 수 있어요.');
});

test('기권(내 차례가 아니어도)·나감은 상대 승, 판이 다 차면 비김', () => {
  const t = table();
  t.place('b', 7, 7);
  const B = t.who('b');
  t.move(B, { kind: 'resign' });
  assert.deepEqual(t.result, { winner: t.who('w'), color: 'w', reason: 'resign', count: 1 });
  assert.equal(verifyFairness(t.done()).status, 'verified');
  const u = table();
  const W = u.who('w');
  u.leave(W);
  assert.equal(u.result.winner, u.who('b'));
  assert.equal(u.result.reason, 'leave');
  assert.equal(verifyFairness(u.done()).status, 'verified');
  // 비김: 다섯 줄이 생기지 않게 채운 판(열마다 두 칸씩 색이 바뀌고, 줄마다 두 칸 밀림)
  const v = table();
  const colorAt = (x, y) => (((Math.floor(x / 2) + y) % 2 === 0) ? 'b' : 'w');
  const bs = [];
  const ws = [];
  for (let y = 0; y < OMOK_SIZE; y++) for (let x = 0; x < OMOK_SIZE; x++) (colorAt(x, y) === 'b' ? bs : ws).push([x, y]);
  // 흑이 한 칸 많으면 흑부터 번갈아, 아니면 남는 수는 시간 초과로 맞춰요
  while (bs.length || ws.length) {
    const c = v.g.state.turn;
    const list = c === 'b' ? bs : ws;
    if (!list.length) { v.deadline(); continue; }
    const [x, y] = list.shift();
    v.place(c, x, y);
    if (v.result) break;
  }
  assert.equal(v.result?.reason, 'draw');
  assert.equal(v.result.winner, null);
  assert.equal(v.result.count, OMOK_SIZE * OMOK_SIZE);
});

test('화면 규칙: 두 사람 줄, 수 번호·칸 이름, 결과 글, 주 행동(도전·수락·두기·무르기 답)', () => {
  const t = table({ players: [11, 12] });
  t.place('b', 7, 7);
  t.place('w', 8, 7);
  const game = { id: 5, type: 'omok', status: 'running', phase: t.g.phase, state: t.g.state, players: [{ userId: 11 }, { userId: 12 }], waiting: omok.waiting(t.g), turnSeq: 3, createdBy: 11, config: { opponent: null } };
  const seats = omokSeats(game, t.who('b'));
  assert.deepEqual(seats.map((s) => s.color), ['b', 'w']);
  assert.equal(seats[0].on, true);
  assert.equal(seats[1].timeouts, 0);
  assert.equal(omokStonesAt(game.state.stones, 1).length, 1);
  assert.equal(omokCellName(7, 7), '8행 8열');
  assert.equal(omokMoveText(game.state.stones[1], 2), '2수 백 8행 9열');
  const nameOf = (id) => ({ 11: '지영', 12: '현우' })[id];
  const st = { ...game.state, black: 11, white: 12 };
  const five = { ...game, state: st, status: 'ended', result: { winner: 11, color: 'b', reason: 'five', length: 5, count: 23 } };
  assert.equal(omokResultText(five, nameOf), '지영 님이 이겼어요 · 흑 다섯 줄 · 23수');
  assert.equal(omokResultText(five, nameOf, 11), '내가 이겼어요 · 흑 다섯 줄 · 23수');
  assert.equal(omokResultText({ ...five, result: { winner: 11, color: 'b', reason: 'five', length: 6, count: 23 } }, nameOf), '지영 님이 이겼어요 · 흑 6목 · 23수');
  assert.equal(omokResultText({ ...five, result: { winner: 12, color: 'w', reason: 'timeout', count: 4 } }, nameOf, 11), '현우 님이 이겼어요 · 나 시간 초과 3번');
  assert.equal(omokResultText({ ...five, result: { winner: 12, color: 'w', reason: 'resign', count: 4 } }, nameOf), '현우 님이 이겼어요 · 지영 님 기권');
  assert.equal(omokResultText({ ...five, result: { winner: null, reason: 'draw', count: 225 } }, nameOf), '판이 다 차서 비겼어요');
  // 주 행동: 모집 중 다른 사람 [도전], 지정한 상대만 [수락], 연 사람은 [취소]
  const open = { id: 6, type: 'omok', status: 'open', players: [{ userId: 11 }], min: 2, max: 2, createdBy: 11, config: { opponent: null } };
  assert.equal(gameActions(open, 12).primary.label, '도전');
  assert.equal(gameActions(open, 11).secondary.label, '도전 취소');
  const named = { ...open, config: { opponent: 12 } };
  assert.equal(gameActions(named, 12).primary.label, '수락');
  assert.equal(gameActions(named, 13).primary, null);
  assert.equal(gameActions(named, 13).note, '', '누구에게 도전했는지는 카드 몸의 한 줄이 이미 말해요');
  // 무르기 답: 받기(주)·거절(보통)
  const asking = { ...game, phase: 'undo', state: { ...game.state, ask: 'w' }, waiting: [t.who('b')] };
  const acts = gameActions(asking, t.who('b'));
  assert.equal(acts.primary.label, '받기');
  assert.deepEqual(acts.primary.body, { kind: 'undo-answer', data: { accept: true } });
  assert.equal(acts.secondary.label, '거절');
  // 설정 창: 상대 지정이면 config.opponent, 누구나 도전이면 null(모집 카드)
  assert.deepEqual(gameRequest('omok', { title: '', opponent: 12 }).game.config, { opponent: 12 });
  assert.deepEqual(gameRequest('omok', { title: '', opponent: null }).game.config, { opponent: null });
  assert.equal(gameRequest('omok', { title: '', opponent: null }).game.players, undefined);
});

test('AI 블록: "지영이랑 오목 두자" → 상대 이름을 방 구성원 번호로, 못 찾으면 누구나 도전, 무작위 결과는 버림', () => {
  const text = '오목 판을 열게요.\n\n```ohabout-activity\n{"kind":"game","game":"omok","title":"점심 내기","opponent":"지영","config":{"black":"민수"},"winner":"민수","ready":true}\n```';
  const found = parseActivityDraft(text);
  assert.equal(found.kind, 'game');
  assert.equal(found.ready, true);
  assert.deepEqual(found.draft, { type: 'omok', title: '점심 내기', config: { opponent: null }, opponent: '지영' });
  const members = [{ userId: 1, name: '김민수' }, { userId: 2, name: '이지영' }, { userId: 3, name: '박지영', disabled: true }];
  assert.equal(memberByName('지영', members, 1), 2);
  assert.equal(memberByName('이지영님', members, 1), 2);
  assert.equal(memberByName('@이지영', members, 1), 2);
  assert.equal(memberByName('김민수', members, 1), null); // 나 자신은 상대가 아님
  assert.equal(memberByName('지영', [...members, { userId: 4, name: '최지영' }], 1), null); // 겹치면 정하지 않음
  assert.deepEqual(activityMessage('game', found.draft, { members, me: 1 }).game, { type: 'omok', title: '점심 내기', config: { opponent: 2 } });
  assert.deepEqual(activityMessage('game', found.draft).game.config, { opponent: null });
  // players 로 써도 첫 사람이 상대
  const viaPlayers = parseActivityDraft('```ohabout-activity\n{"kind":"game","game":"omok","players":["이지영"],"ready":true}\n```');
  assert.equal(viaPlayers.draft.opponent, '이지영');
  assert.equal(viaPlayers.draft.players, undefined);
});

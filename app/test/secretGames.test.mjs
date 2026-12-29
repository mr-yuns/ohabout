// 대화방 게임 6단계(숨은 역할: 라이어·마피아): 규칙 모듈(역할·제시어 배분이 공정하고 비밀인지, 투표 동점, 나가는 사람, 시간 초과, 승리 조건),
// 비밀 누출(공개 상태·진행자 AI 입력에 역할·제시어·밤 행동이 없음), 다시 계산(공정성), 화면 규칙, AI 블록, 심판 Mac 의 진행 멘트·라이어 판정.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { advance, gameModule, gamePill, seedHashOf, verifyFairness, catalogState, GAME_CATALOG } from '../core/games/index.mjs';
import { makeRand } from '../core/games/random.mjs';
import { LIAR_CATEGORIES, liarWordAt } from '../core/games/liarWords.mjs';
import { mafiaCount } from '../core/games/mafia.mjs';
import { activityMessage, parseActivityDraft } from '../core/activityRequest.mjs';
import { fillNames, hostLine, liarResultText, mafiaResultText, nightLogLine, secretPreviewLine, voteRows } from '../src/lib/secretGames.js';
import { gameActions, gameFoot, gameRequest } from '../src/lib/games.js';
import { parseRefereeBlock, refereePrompt, refereeSubmission } from '../electron/gameReferee.mjs';

/** 서버 흉내: advance 로 사건을 반영하고 수 기록·사람별 비밀 칸을 남겨요(server/src/games.js commit 과 같은 순서) */
function play(type, config, players, seed = randomBytes(32).toString('hex')) {
  const mod = gameModule(type);
  const game = { id: 902, type, seed, seedHash: seedHashOf(seed), salt: 'salt-abcdef', config: mod.cleanConfig(config), startPlayers: players, moves: [], startedAt: 'x' };
  const s = { g: { config: game.config, players, phase: null, state: {}, hidden: null }, result: null, deadlineMs: null, keep: false, seq: 0, secrets: {}, publics: [] };
  const step = (ev, data = null) => {
    const seq = ev.kind === 'start' ? 0 : ++s.seq;
    if (ev.kind !== 'start') game.moves.push({ seq, userId: ev.userId ?? null, kind: ev.kind, data });
    const n = advance(mod, s.g, ev, makeRand({ seed, salt: game.salt, gameId: game.id, step: seq }));
    s.g = { ...s.g, players: n.players, phase: n.phase, state: n.state, hidden: n.hidden };
    s.deadlineMs = n.deadlineMs;
    s.keep = n.keepDeadline;
    for (const [uid, slots] of Object.entries(n.secrets || {})) s.secrets[uid] = { ...(s.secrets[uid] || {}), ...slots };
    if (n.result) s.result = n.result;
    s.publics.push(JSON.stringify(mod.publicView(s.g.state)));
  };
  step({ kind: 'start' });
  return {
    mod, s, game,
    move(userId, move) { const p = mod.moveProblem(s.g, move, userId); if (p) return p; step({ kind: 'move', move, userId }, move); return null; },
    verdict(verdict, data = null) { const ev = { kind: 'verdict', job: s.g.state.job.id, verdict, data }; const p = mod.verdictProblem(s.g, ev); if (p) return p; step(ev, { job: ev.job, verdict, data }); return null; },
    deadline(data = null) { step({ kind: 'deadline', data }, data); },
    leave(userId) { step({ kind: 'leave', userId }); },
    out() { return { ...game, status: s.result ? 'ended' : 'running', phase: s.g.phase, state: mod.publicView(s.g.state), result: s.result }; },
  };
}
const P4 = [11, 12, 13, 14];
// 통계 시험(자리 고르기 카이제곱)이 매번 같은 결과가 되게 씨앗 앞부분을 고정해요. 뽑기 자체는 실제와 같은 makeRand(HMAC)라 확인 내용은 그대로예요.
const SEED_PREFIX = '5eed0f1a7c3b9d2e4f6a8b0c1d3e5f7a9b2c4d6e8f0a1b3c5d7e9f2a';
const seedOf = (i) => SEED_PREFIX + i.toString(16).padStart(8, '0');

test('라이어 배분: 라이어·주제·제시어는 서버 씨앗으로 고르게, 비밀 칸은 본인 것만(라이어는 제시어 없음)', () => {
  const liarSeat = new Map();
  const cats = new Map();
  for (let i = 0; i < 800; i++) {
    const p = play('liar', {}, P4, seedOf(i));
    const { liar, word } = p.s.g.hidden;
    liarSeat.set(liar, (liarSeat.get(liar) || 0) + 1);
    cats.set(p.s.g.state.category, (cats.get(p.s.g.state.category) || 0) + 1);
    // 비밀 칸: 라이어는 라이어라는 것과 주제만, 나머지는 제시어
    for (const id of P4) {
      const card = p.s.secrets[String(id)].card;
      if (id === liar) assert.deepEqual(card, { liar: true, category: p.s.g.state.category });
      else assert.deepEqual(card, { liar: false, category: p.s.g.state.category, word });
    }
    assert.ok(!JSON.stringify(p.s.secrets[String(liar)]).includes(word));
  }
  // 4자리 × 800판: 자리마다 기댓값 200. 카이제곱(자유도 3)이 아주 크면(16.3, p≈0.001) 치우침
  const chi = [...liarSeat.values()].reduce((a, n) => a + (n - 200) ** 2 / 200, 0);
  assert.equal(liarSeat.size, 4);
  assert.ok(chi < 16.3, `라이어 자리가 치우쳤어요(카이제곱 ${chi.toFixed(1)})`);
  assert.equal(cats.size, LIAR_CATEGORIES.length);
  // 설정에서 주제를 정하면 그 주제에서만
  for (let i = 0; i < 20; i++) assert.equal(play('liar', { category: 'fruit' }, P4, seedOf(i)).s.g.state.category, 'fruit');
  assert.deepEqual(liarWordAt(LIAR_CATEGORIES[0], 3), { word: '라면', aliases: ['라멘'] });
});

test('라이어 비밀 누출: 끝나기 전 공개 상태(이벤트·카드)에 라이어·제시어가 없고, 끝나면 모두 공개', () => {
  for (let i = 0; i < 30; i++) {
    const p = play('liar', { rounds: 2 }, P4, seedOf(i));
    const { liar, word } = p.s.g.hidden;
    let k = 0;
    while (String(p.s.g.phase).startsWith('describe-')) {
      const t = p.s.g.state.turn;
      if (k++ % 3 === 2) p.deadline(); else assert.equal(p.move(t, { kind: 'describe', data: { text: `설명 ${k}` } }), null);
    }
    // 시민 하나를 지목(라이어 아님)
    const wrong = P4.find((id) => id !== liar);
    for (const v of P4) p.move(v, { kind: 'vote', data: { target: v === wrong ? P4.find((x) => x !== v && x !== liar) : wrong } });
    assert.equal(p.s.result.winner, 'liar');
    assert.equal(p.s.result.reason, 'wrong');
    const before = p.s.publics.slice(0, -1);
    for (const pub of before) {
      assert.ok(!pub.includes(word), '공개 상태에 제시어가 있어요');
      assert.ok(!/"reveal"/.test(pub));
      assert.ok(!new RegExp(`"liar":${liar}\\b`).test(pub), '공개 상태에 라이어가 있어요');
    }
    assert.deepEqual(p.out().state.reveal, { liar, word });
    assert.equal(verifyFairness(p.out()).status, 'verified');
  }
});

test('라이어 흐름: 설명 시간 초과 "(설명 안 함)", 동점 → 동점자끼리 다시 → 또 동점이면 라이어 승, 지목되면 맞히기(다른 이름 인정), 못 맞히면 시민 승', () => {
  const p = play('liar', {}, P4);
  const { liar } = p.s.g.hidden;
  assert.equal(p.mod.waiting(p.s.g)[0], p.s.g.state.turn);
  const first = p.s.g.state.turn;
  assert.match(p.move(P4.find((x) => x !== first), { kind: 'describe', data: { text: 'x' } }), /내 차례가 아니에요/);
  p.deadline();
  assert.deepEqual(p.s.g.state.lines[0], { by: first, skip: true });
  assert.equal(gamePill({ ...p.out(), status: 'running', phase: p.s.g.phase }).label, '설명 2/4');
  for (let i = 0; i < 3; i++) p.move(p.s.g.state.turn, { kind: 'describe', data: { text: '빨갛고 길쭉해요' } });
  assert.equal(p.s.g.phase, 'vote-1');
  // 나는 못 고름, 2:2 동점 → 다시 투표(동점자만)
  assert.match(p.move(P4[0], { kind: 'vote', data: { target: P4[0] } }), /나는 지목/);
  const [a, b2, c, d] = P4;
  p.move(a, { kind: 'vote', data: { target: b2 } });
  p.move(b2, { kind: 'vote', data: { target: a } });
  p.move(c, { kind: 'vote', data: { target: a } });
  assert.deepEqual(p.mod.waiting(p.s.g), [d]);
  p.move(d, { kind: 'vote', data: { target: b2 } });
  assert.equal(p.s.g.phase, 'vote-2');
  assert.deepEqual(p.s.g.state.vote.candidates, [a, b2].sort((x, y) => x - y));
  assert.match(p.move(c, { kind: 'vote', data: { target: d } }), /동점인 사람/);
  // 시간 초과로 다시 투표를 세요: 표가 같으면 라이어 승
  p.move(c, { kind: 'vote', data: { target: a } });
  p.move(d, { kind: 'vote', data: { target: b2 } });
  p.deadline();
  assert.equal(p.s.result.winner, 'liar');
  assert.equal(p.s.result.reason, 'tie');
  assert.equal(p.s.result.liar, liar);

  // 라이어를 찾음 → 맞히기: 단어장의 다른 이름도 같은 말
  for (let i = 0; i < 200; i++) {
    const q = play('liar', { category: 'food' }, P4, seedOf(i));
    if (q.s.g.hidden.aliases.length === 0) continue;
    const L = q.s.g.hidden.liar;
    while (String(q.s.g.phase).startsWith('describe-')) q.move(q.s.g.state.turn, { kind: 'describe', data: { text: '음' } });
    for (const v of P4) q.move(v, { kind: 'vote', data: { target: v === L ? P4.find((x) => x !== L) : L } });
    assert.equal(q.s.g.phase, 'guess');
    assert.equal(q.s.g.state.liar, L);
    assert.deepEqual(q.mod.waiting(q.s.g), [L]);
    assert.match(q.move(P4.find((x) => x !== L), { kind: 'guess', data: { text: 'x' } }), /지목된 라이어만/);
    q.move(L, { kind: 'guess', data: { text: ` ${q.s.g.hidden.aliases[0]} ` } });
    assert.equal(q.s.result.winner, 'liar');
    assert.equal(q.s.result.reason, 'guessed');
    assert.equal(verifyFairness(q.out()).status, 'verified');
    break;
  }
  // 심판 없이 다른 글자 → 시민 승. 맞히기 시간 초과도 시민 승
  const r = play('liar', {}, P4);
  const R = r.s.g.hidden.liar;
  while (String(r.s.g.phase).startsWith('describe-')) r.deadline();
  for (const v of P4) r.move(v, { kind: 'vote', data: { target: v === R ? P4.find((x) => x !== R) : R } });
  r.move(R, { kind: 'guess', data: { text: '전혀 다른 말' } });
  assert.equal(r.s.result.winner, 'citizens');
  assert.match(liarResultText(r.out(), (id) => `p${id}`), /^시민이 이겼어요/);
});

test('라이어 심판 AI: 글자가 다른 답만 판정(제시어는 이때 처음 심판에게), 45초 안에 답이 없거나 애매하면 시민 승', () => {
  const run = (verdict) => {
    const p = play('liar', { ai: true }, P4);
    const L = p.s.g.hidden.liar;
    while (String(p.s.g.phase).startsWith('describe-')) p.deadline();
    for (const v of P4) p.move(v, { kind: 'vote', data: { target: v === L ? P4.find((x) => x !== L) : L } });
    // 맞히기 전에는 심판 일이 없어요(제시어를 심판에게 주지 않음)
    assert.equal(p.mod.jobInput(p.s.g), null);
    p.move(L, { kind: 'guess', data: { text: '비슷한 말' } });
    assert.equal(p.s.g.phase, 'judging');
    assert.deepEqual(p.mod.jobInput(p.s.g), { task: 'judge_liar', category: LIAR_CATEGORIES.find((c) => c.id === p.s.g.state.category).name, word: p.s.g.hidden.word, aliases: p.s.g.hidden.aliases, guess: '비슷한 말' });
    assert.equal(gamePill({ ...p.out(), status: 'running', phase: 'judging' }).key, 'judging');
    if (verdict === 'timeout') p.deadline({ refereeOff: true }); else p.verdict(verdict);
    return p;
  };
  assert.equal(run('accept').s.result.winner, 'liar');
  assert.equal(run('reject').s.result.winner, 'citizens');
  assert.equal(run('unsure').s.result.winner, 'citizens');
  const t = run('timeout');
  assert.equal(t.s.result.winner, 'citizens');
  assert.equal(t.s.result.by, 'timeout');
  assert.equal(verifyFairness(t.out()).status, 'verified');
});

test('라이어 나감: 라이어가 나가면 시민 승, 시민이 나가 3명 미만이면 무효, 투표 중 나간 사람의 표·받은 표는 지워요', () => {
  const p = play('liar', {}, P4);
  p.leave(p.s.g.hidden.liar);
  assert.equal(p.s.result.winner, 'citizens');
  assert.equal(p.s.result.reason, 'liar_left');
  const q = play('liar', {}, [1, 2, 3]);
  q.leave([1, 2, 3].find((id) => id !== q.s.g.hidden.liar));
  assert.equal(q.s.result.winner, null);
  assert.equal(q.s.result.reason, 'void');
  assert.match(liarResultText({ status: 'ended', result: q.s.result }, (id) => `p${id}`), /무효/);
  const r = play('liar', {}, [1, 2, 3, 4, 5]);
  while (String(r.s.g.phase).startsWith('describe-')) r.deadline();
  const L = r.s.g.hidden.liar;
  const others = [1, 2, 3, 4, 5].filter((id) => id !== L);
  r.move(others[0], { kind: 'vote', data: { target: others[1] } });
  r.move(others[2], { kind: 'vote', data: { target: others[0] } });
  r.leave(others[1]);
  assert.deepEqual(r.s.g.state.vote.ballots, { [String(others[2])]: others[0] });
  assert.ok(r.mod.waiting(r.s.g).includes(others[0]));
});

test('마피아 배분: 인원별 역할 수, 역할은 고르게, 마피아만 동료를 알고 나머지는 자기 역할만', () => {
  assert.deepEqual([5, 6, 7, 8, 9, 10].map(mafiaCount), [1, 1, 2, 2, 2, 3]);
  for (const n of [5, 6, 7, 8, 9, 10]) {
    const players = Array.from({ length: n }, (_, i) => 100 + i);
    const p = play('mafia', {}, players);
    const roles = Object.values(p.s.g.hidden.roles);
    assert.equal(roles.filter((r) => r === 'mafia').length, mafiaCount(n));
    assert.equal(roles.filter((r) => r === 'police').length, 1);
    assert.equal(roles.filter((r) => r === 'doctor').length, 1);
    const mafia = players.filter((id) => p.s.g.hidden.roles[String(id)] === 'mafia');
    for (const id of players) {
      const mine = p.s.secrets[String(id)].role;
      assert.equal(mine.role, p.s.g.hidden.roles[String(id)]);
      if (mine.role === 'mafia') assert.deepEqual(mine.mates.sort(), mafia.filter((x) => x !== id).sort());
      else assert.equal(mine.mates, undefined);
    }
  }
  // 자리마다 마피아가 될 확률이 같아요(5명 × 1000판, 기댓값 200)
  const seat = new Map();
  for (let i = 0; i < 1000; i++) {
    const p = play('mafia', {}, [1, 2, 3, 4, 5], seedOf(i));
    const m = Object.keys(p.s.g.hidden.roles).find((k) => p.s.g.hidden.roles[k] === 'mafia');
    seat.set(m, (seat.get(m) || 0) + 1);
  }
  const chi = [...seat.values()].reduce((a, n) => a + (n - 200) ** 2 / 200, 0);
  assert.ok(chi < 18.5, `마피아 자리가 치우쳤어요(카이제곱 ${chi.toFixed(1)})`);
});

/** 마피아 판 하나: 역할로 사람 찾기 */
function mafiaGame(n = 6, config = {}) {
  const players = Array.from({ length: n }, (_, i) => 200 + i);
  const p = play('mafia', config, players);
  const roles = p.s.g.hidden.roles;
  const who = (r) => players.filter((id) => roles[String(id)] === r);
  return { p, players, roles, mafia: who('mafia'), police: who('police')[0], doctor: who('doctor')[0], citizens: who('citizen') };
}

test('마피아 밤: 밤에는 기다리는 사람이 비어 있고(역할이 새지 않게), 의사가 지키면 아무도 안 쓰러지고, 경찰 결과는 경찰 비밀 칸에만', () => {
  const { p, mafia, police, doctor, citizens, players } = mafiaGame(6);
  assert.equal(p.s.g.phase, 'night-1');
  assert.deepEqual(p.mod.waiting(p.s.g), []);
  assert.equal(p.s.deadlineMs, 60000);
  // 시민은 밤 행동이 없고, 마피아는 마피아를 못 고르고, 경찰은 자기를 못 조사
  assert.match(p.move(citizens[0], { kind: 'night', data: { target: police } }), /기다려 주세요/);
  assert.match(p.move(police, { kind: 'night', data: { target: police } }), /나는 조사/);
  const before = JSON.stringify(p.mod.publicView(p.s.g.state));
  assert.equal(p.move(mafia[0], { kind: 'night', data: { target: citizens[0] } }), null);
  // 밤 행동 뒤에도 공개 상태는 그대로(누가 무엇을 골랐는지 없음), 마감도 그대로
  assert.equal(JSON.stringify(p.mod.publicView(p.s.g.state)), before);
  assert.equal(p.s.keep, true);
  p.move(police, { kind: 'night', data: { target: mafia[0] } });
  p.move(doctor, { kind: 'night', data: { target: citizens[0] } });
  // 행동할 사람이 모두 골라 바로 아침
  assert.equal(p.s.g.phase, 'day-1');
  assert.deepEqual(p.s.g.state.events, [{ n: 1, kind: 'night', died: null }]);
  assert.equal(p.s.g.state.alive.length, players.length);
  assert.deepEqual(p.s.secrets[String(police)].checks, [{ n: 1, target: mafia[0], mafia: true }]);
  for (const id of players) if (id !== police) assert.equal(p.s.secrets[String(id)].checks, undefined);
  assert.match(hostLine(p.out(), (id) => `p${id}`).text, /아무도 쓰러지지 않았어요/);
  // 다음 밤: 의사는 같은 사람을 이틀 연속 못 지켜요
  p.deadline(); // 토론 끝 → 투표
  assert.equal(p.s.g.phase, 'vote-1');
  p.deadline(); // 아무도 투표 안 함 → 처형 없음 → 밤 2
  assert.equal(p.s.g.phase, 'night-2');
  assert.match(p.move(doctor, { kind: 'night', data: { target: citizens[0] } }), /이틀 연속/);
  assert.deepEqual(p.s.secrets[String(doctor)].night, { n: 2, mine: null, last: citizens[0] });
  p.move(mafia[0], { kind: 'night', data: { target: citizens[1] } });
  p.deadline();
  assert.deepEqual(p.s.g.state.events.at(-1), { n: 2, kind: 'night', died: citizens[1] });
  assert.match(hostLine(p.out(), (id) => `p${id}`).text, new RegExp(`밤사이 p${citizens[1]} 님이 쓰러졌어요`));
  // 쓰러진 사람은 행동·투표할 수 없어요
  assert.match(p.move(citizens[1], { kind: 'skip' }), /쓰러진 사람/);
});

test('마피아 동료: 지금 고름을 동료끼리만 보고, 다수결(같으면 서버 무작위)', () => {
  const { p, mafia, citizens, police, doctor } = mafiaGame(7);
  assert.equal(mafia.length, 2);
  p.move(mafia[0], { kind: 'night', data: { target: citizens[0] } });
  assert.deepEqual(p.s.secrets[String(mafia[1])].night, { n: 1, picks: { [String(mafia[0])]: citizens[0] } });
  assert.equal(p.s.secrets[String(police)].night.picks, undefined);
  assert.equal(p.s.secrets[String(doctor)].night.picks, undefined);
  p.move(mafia[1], { kind: 'night', data: { target: citizens[1] } });
  p.deadline();
  const died = p.s.g.state.events.at(-1).died;
  assert.ok([citizens[0], citizens[1]].includes(died));
  assert.ok(p.game.moves.length && verifyFairness({ ...p.out(), status: 'ended' }).status !== 'promised');
});

test('마피아 낮·투표: 절반 넘게 [바로 투표]면 투표, 동점·기권 최다는 처형 없음, 승리 조건, 끝나면 역할·밤 기록 공개', () => {
  const { p, mafia, police, doctor, citizens, players } = mafiaGame(5);
  p.deadline(); // 밤 1: 아무도 안 고름 → 처형·쓰러짐 없음
  assert.equal(p.s.g.phase, 'day-1');
  assert.equal(gamePill({ ...p.out(), status: 'running', phase: p.s.g.phase }, players[0]).label, '낮 1 · 토론');
  p.move(players[0], { kind: 'skip' });
  p.move(players[1], { kind: 'skip' });
  assert.equal(p.s.g.phase, 'day-1');
  p.move(players[2], { kind: 'skip' });
  assert.equal(p.s.g.phase, 'vote-1');
  assert.deepEqual(p.mod.waiting(p.s.g).sort(), [...players].sort());
  // 2:2 동점 + 기권 1 → 처형 없음
  const [a, b, c, d, e] = players;
  p.move(a, { kind: 'vote', data: { target: b } });
  p.move(b, { kind: 'vote', data: { target: a } });
  p.move(c, { kind: 'vote', data: { target: a } });
  p.move(d, { kind: 'vote', data: { target: b } });
  p.move(e, { kind: 'vote', data: { target: 0 } });
  assert.deepEqual(p.s.g.state.events.at(-1), { n: 1, kind: 'vote', out: null, counts: { [String(a)]: 2, [String(b)]: 2 }, abstain: 1 });
  assert.equal(p.s.g.phase, 'night-2');
  // 처형된 사람 역할은 공개하지 않아요
  p.deadline();
  p.deadline();
  for (const v of players) p.move(v, { kind: 'vote', data: { target: v === citizens[0] ? police : citizens[0] } });
  assert.deepEqual(p.s.g.state.dead.at(-1), { id: citizens[0], n: 2, how: 'vote' });
  assert.ok(!JSON.stringify(p.mod.publicView(p.s.g.state)).includes('citizen'));
  // 마피아를 처형하면 시민 승
  p.deadline();
  p.deadline();
  for (const v of p.s.g.state.alive) p.move(v, { kind: 'vote', data: { target: v === mafia[0] ? doctor : mafia[0] } });
  assert.equal(p.s.result.winner, 'citizens');
  assert.deepEqual(p.out().state.reveal.roles, p.s.g.hidden.roles);
  assert.match(mafiaResultText(p.out()), /^시민이 이겼어요/);
  assert.equal(verifyFairness(p.out()).status, 'verified');
  assert.equal(verifyFairness({ ...p.out(), result: { ...p.out().result, winner: 'mafia' } }).status, 'mismatch');
  // 마피아 수 ≥ 나머지면 마피아 승(5명 1마피아: 밤마다 한 명씩)
  const m = mafiaGame(5);
  for (let night = 0; night < 4 && !m.p.s.result; night++) {
    const target = m.p.s.g.state.alive.find((id) => m.roles[String(id)] !== 'mafia');
    m.p.move(m.mafia[0], { kind: 'night', data: { target } });
    m.p.deadline();
    if (m.p.s.result) break;
    m.p.deadline();
    m.p.deadline();
  }
  assert.equal(m.p.s.result.winner, 'mafia');
  assert.ok(nightLogLine(m.p.s.result.nights[0], (id) => `p${id}`, m.roles).startsWith('밤 1 · 마피아 → p'));
});

test('마피아 나감 = 사망(역할 공개 없음), 마지막 마피아가 나가면 시민 승, 남은 표는 지워요', () => {
  const { p, mafia, citizens } = mafiaGame(6);
  p.leave(citizens[0]);
  assert.deepEqual(p.s.g.state.dead.at(-1), { id: citizens[0], n: 1, how: 'left' });
  assert.ok(!JSON.stringify(p.mod.publicView(p.s.g.state)).includes('citizen'));
  p.leave(mafia[0]);
  assert.equal(p.s.result.winner, 'citizens');
  assert.equal(p.s.result.reason, 'left');
});

test('마피아 진행자 AI: 단계마다 기다리지 않는 일(soft)을 내고, 입력은 공개 상태만(역할·밤 행동이 바뀌어도 같은 입력), 답은 진행 멘트로', () => {
  const { p, mafia, citizens, police, doctor } = mafiaGame(6, { ai: true });
  const job = p.s.g.state.job;
  assert.equal(job.task, 'host_line');
  assert.equal(job.soft, true);
  // 기다리지 않는 일은 "판정 중" 알약을 만들지 않아요
  assert.equal(gamePill({ ...p.out(), status: 'running', phase: p.s.g.phase }).label, '밤 1');
  p.move(mafia[0], { kind: 'night', data: { target: citizens[0] } });
  p.move(police, { kind: 'night', data: { target: mafia[0] } });
  p.move(doctor, { kind: 'night', data: { target: doctor } });
  assert.equal(p.s.g.phase, 'day-1');
  const input = p.mod.jobInput(p.s.g);
  assert.deepEqual(input, { task: 'host_line', moment: 'morning', n: 1, alive: p.s.g.state.alive.map((id) => `{u:${id}}`), aliveCount: 5, died: `{u:${citizens[0]}}` });
  // 역할·밤 행동(서버만 앎)을 바꿔도 진행자 입력은 같아요 = 공개 상태만 봐요
  const swapped = { ...p.s.g, hidden: { roles: {}, night: { 1: 2 }, protect: 99, checks: [{ n: 1, target: 1, mafia: true }], log: [] } };
  assert.deepEqual(p.mod.jobInput(swapped), input);
  for (const word of ['mafia', 'police', 'doctor', 'citizen', '마피아', '경찰', '의사']) assert.ok(!JSON.stringify(input).includes(word));
  // 답은 진행 멘트로(마감은 그대로), 자리표는 화면에서 이름으로
  assert.match(p.verdict('accept', {}), /비어 있어요/);
  assert.equal(p.verdict('accept', { say: '안개 낀 아침, {u:' + citizens[0] + '}님이 보이지 않아요.' }), null);
  assert.equal(p.s.keep, true);
  assert.equal(p.s.g.state.job, null);
  const line = hostLine(p.out(), (id) => `이름${id}`);
  assert.equal(line.ai, true);
  assert.equal(line.text, `안개 낀 아침, 이름${citizens[0]}님이 보이지 않아요.`);
  // 진행자가 답하지 않아도 단계는 서버 시간표대로(투표로)
  p.deadline();
  assert.equal(p.s.g.phase, 'vote-1');
  assert.equal(p.s.g.state.job.moment, 'vote');
  assert.equal(hostLine(p.out(), (id) => `${id}`).ai, false);
  assert.equal(fillNames('{u:7}님', (id) => `사람${id}`), '사람7님');
  // 진행자 없이 연 판은 일을 내지 않아요
  assert.equal(mafiaGame(5).p.s.g.state.job, null);
});

test('화면 규칙: 투표 줄, 결과 글, 미리보기, 설정 창 요청(진행자 없이·주제), 카드 행동은 몸에서', () => {
  assert.deepEqual(voteRows({ 1: 3, 2: 3, 4: 1 }, [1, 3], 2).map((r) => [r.userId, r.count, r.mine]), [[1, 1, false], [3, 2, true]]);
  assert.equal(secretPreviewLine({ type: 'liar', config: { category: 'food', rounds: 2 } }), '주제 음식 · 설명 2바퀴 · 3~8명');
  assert.deepEqual(gameRequest('liar', { title: '', referee: 'none', category: 'animal', liarRounds: 2 }), { game: { type: 'liar', title: '', config: { rounds: 2, category: 'animal' } } });
  assert.deepEqual(gameRequest('mafia', { title: '점심', referee: 7 }), { game: { type: 'mafia', title: '점심', config: {}, referee: 7 } });
  const running = { type: 'mafia', status: 'running', phase: 'vote-1', players: [{ userId: 1 }], state: { alive: [1, 2], ballots: {} }, waiting: [1] };
  assert.deepEqual(gameActions(running, 1).primary, null);
  assert.deepEqual(gameFoot(running), { ids: [], count: '' }, '살아 있는 사람은 본문이 보여 줘요');
  assert.equal(catalogState(GAME_CATALOG.find((e) => e.type === 'mafia'), { dm: true }).enabled, false);
  assert.equal(mafiaResultText({ result: { winner: 'mafia' }, state: { alive: [1, 2] } }), '마피아가 이겼어요 · 수가 시민과 같아졌어요');
});

test('AI 블록: "라이어 게임 하자"·"마피아 한 판" 제안(주제 이름 → 단어장 번호, 라이어·역할은 버림), 진행자 = 부름받은 AI 주인', () => {
  const liar = parseActivityDraft('```ohabout-activity\n{"kind":"game","game":"liar","title":"점심 라이어","config":{"category":"음식","rounds":2,"liar":"지영","word":"떡볶이"},"ready":true}\n```');
  assert.equal(liar.kind, 'game');
  assert.deepEqual(liar.draft.config, { rounds: 2, category: 'food', ai: false });
  assert.ok(!JSON.stringify(liar.draft).includes('떡볶이'));
  assert.deepEqual(activityMessage('game', liar.draft, { referee: 5 }).game, { type: 'liar', title: '점심 라이어', config: { rounds: 2, category: 'food', ai: false }, referee: 5 });
  const mafia = parseActivityDraft('```ohabout-activity\n{"kind":"game","game":"mafia","title":"","roles":{"지영":"mafia"},"ready":true}\n```');
  assert.equal(mafia.kind, 'game');
  assert.ok(!JSON.stringify(mafia.draft).includes('지영'));
  assert.deepEqual(activityMessage('game', mafia.draft, { referee: null }).game, { type: 'mafia', title: '', config: { ai: false } });
});

test('심판 Mac: 진행 멘트·라이어 판정 프롬프트와 제출 모양(공개 정보만, 참가자 글은 데이터로 감쌈)', () => {
  const fence = (text, tag) => `<${tag}>${text}</${tag}>`;
  const host = refereePrompt('host_line', { task: 'host_line', moment: 'morning', n: 1, alive: ['{u:1}', '{u:2}'], aliveCount: 2, died: '{u:3}' }, { fence });
  assert.match(host, /누가 마피아인지 모릅니다/);
  assert.match(host, /<game_public>/);
  assert.deepEqual(refereeSubmission('host_line', 4, parseRefereeBlock('```ohabout-game\n{"say":"  아침이에요.\\n {u:3}님이 쓰러졌어요 "}\n```')),
    { path: 'judge', body: { job: 4, verdict: 'accept', data: { say: '아침이에요. {u:3}님이 쓰러졌어요' } } });
  assert.equal(refereeSubmission('host_line', 4, { say: '' }), null);
  const judge = refereePrompt('judge_liar', { task: 'judge_liar', category: '음식', word: '떡볶이', aliases: [], guess: '떡뽀끼' }, { fence });
  assert.match(judge, /<game_guess>떡뽀끼<\/game_guess>/);
  assert.deepEqual(refereeSubmission('judge_liar', 2, { verdict: 'accept', reason: '같은 음식' }), { path: 'judge', body: { job: 2, verdict: 'accept', data: { reason: '같은 음식' } } });
});

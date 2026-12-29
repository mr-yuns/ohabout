// 대화방 게임 틀(공용 core/games): 사본 일치, SHA-256·HMAC·뽑기, 다시 계산(공정성 확인), 상태 알약, 고르기 창 목록,
// 게임 메시지 모양(잠글 글자·평문 meta·풀 때 맞춰 보기), AI 제안 블록(무작위 결과는 버림), 설정의 심판 스위치.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { sha256, hmacSha256, utf8, toHex, draw, makeRand, seedHashOf } from '../core/games/random.mjs';
import {
  GAME_CATALOG, GAME_GROUPS, GAMES_PER_ROOM, advance, seedRevealed, canonical, catalogState, gameContent, gameModule, gamePill, gamePlainMeta, gameProblem,
  gameLine, gameText, isMyGameTurn, matchGame, replayGame, verifyFairness,
} from '../core/games/index.mjs';
import { activityBlockText, activityLabel, activityMessage, activityPlainText, parseActivityDraft } from '../core/activityRequest.mjs';
import { isDefaultSetting, mergeSetting } from '../core/settingsSync.mjs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('사본: server/src/games·server/test/support/games 가 app/core/games 와 같음', () => {
  // 2단계: 바로 결정 네 게임(돌림판·제비뽑기·가위바위보)의 규칙 모듈도 같은 사본을 둬요.
  // 3단계: 구슬 경주 규칙 모듈과 결정론 엔진(marble/)도 같은 사본을 둬요.
  // 4단계: 오목 규칙 모듈(omok.mjs)도 같은 사본을 둬요.
  // 5단계: AI 심판 말놀이 규칙 모듈 넷과 공용 도우미(judge.mjs)도 같은 사본을 둬요.
  // 6단계: 숨은 역할 규칙 모듈 둘(liar.mjs·mafia.mjs)과 라이어 단어장(liarWords.mjs)도 같은 사본을 둬요.
  for (const name of ['index.mjs', 'random.mjs', 'dice.mjs', 'wheel.mjs', 'lots.mjs', 'rps.mjs', 'marble.mjs', 'marble/engine.mjs', 'marble/maps.mjs', 'marble/trig.mjs', 'omok.mjs', 'judge.mjs', 'wordchain.mjs', 'choseong.mjs', 'quiz.mjs', 'twenty.mjs', 'liar.mjs', 'liarWords.mjs', 'mafia.mjs']) {
    assert.equal(read(`../../server/src/games/${name}`), read(`../core/games/${name}`), `다르면 app/core/games/${name} 을 server/src/games/ 로 복사해 주세요.`);
    assert.equal(read(`../../server/test/support/games/${name}`), read(`../core/games/${name}`), `다르면 app/core/games/${name} 을 server/test/support/games/ 로 복사해 주세요.`);
  }
});

test('SHA-256·HMAC 은 node:crypto 와 같고, 뽑기는 같은 입력이면 같은 값·고르게 퍼짐', () => {
  for (const len of [0, 1, 55, 56, 63, 64, 65, 200]) {
    const bytes = randomBytes(len);
    assert.equal(toHex(sha256(bytes)), createHash('sha256').update(bytes).digest('hex'), `길이 ${len}`);
  }
  for (const key of [randomBytes(16), randomBytes(64), randomBytes(100)]) {
    assert.equal(toHex(hmacSha256(key, utf8('글'))), createHmac('sha256', key).update('글').digest('hex'));
  }
  const seed = randomBytes(32).toString('hex');
  assert.equal(seedHashOf(seed), createHash('sha256').update(Buffer.from(seed, 'hex')).digest('hex'));
  assert.equal(draw(seed, 'salt-0001', 7, 'x', 0, 6), draw(seed, 'salt-0001', 7, 'x', 0, 6));
  const counts = Array(6).fill(0);
  for (let i = 0; i < 6000; i++) counts[draw(seed, 'salt-0001', 7, 'x', i, 6)]++;
  assert.ok(counts.every((c) => c > 850 && c < 1150), counts.join(','));
  // 같은 단계에서 같은 이름은 i 가 오르고, 다른 단계는 따로 셈
  const a = makeRand({ seed, salt: 's', gameId: 1, step: 3 });
  a.int('roll', 6); a.int('roll', 6);
  assert.deepEqual(a.log.map((d) => [d.label, d.i]), [['3:roll', 0], ['3:roll', 1]]);
  assert.deepEqual(makeRand({ seed, salt: 's', gameId: 1, step: 3 }).shuffle('order', [1, 2, 3, 4]), makeRand({ seed, salt: 's', gameId: 1, step: 3 }).shuffle('order', [1, 2, 3, 4]));
});

// 서버 흉내: advance 로 사건을 차례로 반영해 끝난 게임의 공개 상태를 만듭니다(server/src/games.js 의 commit 과 같은 순서).
function playDice({ players = [11, 12, 13], target = 'high', rolls = players, deadline = false } = {}) {
  const mod = gameModule('dice');
  const seed = randomBytes(32).toString('hex');
  const game = { id: 501, type: 'dice', seed, seedHash: seedHashOf(seed), salt: 'salt-abcdef', config: { target }, startPlayers: players, moves: [], startedAt: 'x' };
  let g = { config: game.config, players, phase: null, state: {} };
  let result = null;
  const step = (ev, seq) => { const n = advance(mod, g, ev, makeRand({ seed, salt: game.salt, gameId: game.id, step: seq })); g = { ...g, players: n.players, phase: n.phase, state: n.state }; result = n.result || result; };
  step({ kind: 'start' }, 0);
  let seq = 0;
  for (const id of rolls) { seq++; game.moves.push({ seq, userId: id, kind: 'move', data: { kind: 'roll' } }); step({ kind: 'move', move: { kind: 'roll' }, userId: id }, seq); }
  if (deadline) { seq++; game.moves.push({ seq, userId: null, kind: 'deadline', data: null }); step({ kind: 'deadline' }, seq); }
  return { ...game, status: 'ended', state: mod.publicView(g.state), result };
}

test('주사위 규칙과 다시 계산: 같은 결과면 확인됨, 바꿔치기·다른 씨앗은 달라요, 진행 중은 약속됨', () => {
  const done = playDice();
  const values = Object.values(done.state.rolls).map((r) => r.value);
  assert.equal(done.result.value, Math.max(...values));
  assert.ok(values.every((v) => v >= 1 && v <= 6));
  const fair = verifyFairness(done);
  assert.equal(fair.status, 'verified');
  assert.equal(fair.draws.length, 3);
  assert.equal(verifyFairness({ ...done, state: { rolls: { 11: { value: 7 } } } }).status, 'mismatch');
  assert.equal(verifyFairness({ ...done, seedHash: '0'.repeat(64) }).status, 'mismatch');
  assert.equal(verifyFairness({ ...done, seed: undefined }).status, 'promised');
  assert.equal(verifyFairness({ ...done, startedAt: null }).status, 'unavailable');
  // 마감: 안 굴린 사람은 서버가 대신(자동), 낮은 사람이 이기는 판
  const late = playDice({ target: 'low', rolls: [11], deadline: true });
  assert.equal(late.state.rolls['12'].auto, true);
  assert.equal(late.result.value, Math.min(...Object.values(late.state.rolls).map((r) => r.value)));
  assert.equal(verifyFairness(late).status, 'verified');
  assert.equal(canonical(replayGame(late).state), canonical(late.state));
  // 행동 검사
  const mod = gameModule('dice');
  const g = { config: { target: 'high' }, players: [1, 2], phase: 'roll', state: { rolls: { 1: { value: 3 } } } };
  assert.equal(mod.moveProblem(g, { kind: 'roll' }, 1), '이미 굴렸어요.');
  assert.equal(mod.moveProblem(g, { kind: 'roll' }, 3), '참가한 사람만 굴릴 수 있어요.');
  assert.equal(mod.moveProblem(g, { kind: 'spin' }, 2), '할 수 없는 행동이에요.');
  assert.equal(mod.moveProblem(g, { kind: 'roll' }, 2), null);
  assert.deepEqual(mod.waiting(g), [2]);
});

test('상태 알약 일곱 가지와 내 차례', () => {
  const base = { type: 'dice', players: [{ userId: 1 }, { userId: 2 }], max: 10, waiting: [] };
  const key = (game, me = 1) => gamePill(game, me);
  assert.deepEqual(key({ ...base, status: 'open' }), { key: 'open', label: '모집 중 2/10' });
  assert.deepEqual(key({ ...base, status: 'running' }), { key: 'running', label: '진행 중' });
  assert.deepEqual(key({ ...base, status: 'running', waiting: [1] }), { key: 'turn', label: '내 차례' });
  assert.deepEqual(key({ ...base, status: 'running', phase: 'judging', waiting: [1] }), { key: 'judging', label: '판정 중' });
  assert.deepEqual(key({ ...base, status: 'paused' }), { key: 'paused', label: '멈춤' });
  assert.deepEqual(key({ ...base, status: 'ended' }), { key: 'ended', label: '끝' });
  assert.deepEqual(key({ ...base, status: 'cancelled' }), { key: 'cancelled', label: '취소됨' });
  assert.equal(isMyGameTurn({ ...base, status: 'running', waiting: [1] }, 1), true);
  assert.equal(isMyGameTurn({ ...base, status: 'ended', waiting: [1] }, 1), false);
});

test('고르기 창: 세 묶음 13칸, 바로 결정과 오목, 1:1 은 두 사람 게임과 돌림판만, 진행 중 3개면 막음', () => {
  assert.deepEqual(GAME_GROUPS.map((g) => g.id), ['quick', 'word', 'together']); // 한 칸뿐이던 '실력 대결'과 '숨은 역할'을 '함께 하는 게임'으로(DM-71·DP-93)
  assert.equal(GAME_CATALOG.length, 13);
  // 2단계: 돌림판·제비뽑기·가위바위보의 "곧 나와요"를 풀었어요. 3단계: 구슬 경주(핀볼 경주)도 풀었어요.
  // 4단계: 오목을 열었어요(고르기 창 '실력 대결' 칸).
  // 5단계: AI 심판 말놀이 네 게임(끝말잇기·초성 퀴즈·AI 퀴즈·스무고개)을 열었어요.
  // 6단계: 숨은 역할 두 게임(라이어·마피아)을 열어 13칸이 모두 열렸어요.
  assert.deepEqual(GAME_CATALOG.filter((e) => e.ready).map((e) => e.type), ['wheel', 'dice', 'lots', 'rps', 'ladder', 'marble', 'wordchain', 'choseong', 'quiz', 'twenty', 'omok', 'liar', 'mafia']);
  assert.deepEqual(GAME_CATALOG.filter((e) => e.dmOk).map((e) => e.type).sort(), ['dice', 'omok', 'rps', 'wheel']);
  const at = (type, o) => catalogState(GAME_CATALOG.find((e) => e.type === type), o);
  // 4단계: 오목이 열려 아직 없는 게임의 예를 끝말잇기로 바꿨어요. 오목은 1:1 에서도 열려요.
  // 5단계: 끝말잇기도 열려 아직 없는 게임의 예를 라이어로 바꿨어요. 말놀이는 1:1 에서 열 수 없어요.
  // 6단계: 라이어도 열려 모든 칸이 열렸어요. '곧 나와요'는 아직 열지 않은 칸(ready 없음)의 모양으로 확인해요. 라이어는 1:1 에서 열 수 없어요.
  assert.deepEqual(catalogState({ type: 'next', group: 'quick' }), { enabled: false, reason: '곧 나와요' });
  assert.deepEqual(at('liar', { dm: true }), { enabled: false, reason: '채널에서 할 수 있어요' });
  assert.deepEqual(at('wordchain', { dm: true }), { enabled: false, reason: '채널에서 할 수 있어요' });
  assert.equal(at('omok', { dm: true }).enabled, true);
  assert.equal(at('dice', { dm: true }).enabled, true);
  assert.deepEqual(at('ladder', { dm: true }), { enabled: false, reason: '채널에서 할 수 있어요' });
  assert.equal(at('dice', { live: GAMES_PER_ROOM }).enabled, false);
  // 사다리는 옛 틀이라 진행 중 게임 수와 상관없음
  assert.equal(at('ladder', { live: GAMES_PER_ROOM }).enabled, true);
  // 핀볼은 구슬 경주로 '바로 결정'에, '함께 하는 게임'은 오목·라이어·마피아
  assert.deepEqual(GAME_CATALOG.filter((e) => e.group === 'quick').map((e) => e.type), ['wheel', 'dice', 'lots', 'rps', 'ladder', 'marble']);
  assert.deepEqual(GAME_CATALOG.filter((e) => e.group === 'together').map((e) => e.type), ['omok', 'liar', 'mafia']);
  // 씨앗 공개 시점: 기본은 끝·취소 때, revealSeed:'start' 종류는 시작한 뒤부터
  assert.equal(seedRevealed({}, 'running', 'x'), false);
  assert.equal(seedRevealed({}, 'ended', 'x'), true);
  assert.equal(seedRevealed({ revealSeed: 'start' }, 'open', null), false);
  assert.equal(seedRevealed({ revealSeed: 'start' }, 'running', 'x'), true);
  // 규칙 모듈의 1:1 허용과 목록이 같음
  assert.equal(gameModule('dice').dmOk, true);
});

test('게임 메시지: 잠글 글자와 평문 meta 를 나누고, 풀 때 종류가 같을 때만 카드', () => {
  const game = { type: 'dice', title: ' 커피 내기 ', config: { target: 'low', extra: 'x' }, players: [3, 3, 4], salt: 'abcdefgh12' };
  assert.equal(gameProblem(game), null);
  assert.deepEqual(gameContent(game), { type: 'dice', title: '커피 내기' });
  // 2단계: 주사위 설정에 개수(count, 기본 1)와 동점 다시 굴리기(reroll)가 붙어요.
  assert.deepEqual(gamePlainMeta(game), { type: 'dice', config: { target: 'low', count: 1, reroll: true }, players: [3, 4], salt: 'abcdefgh12' });
  assert.ok(!JSON.stringify(gamePlainMeta(game)).includes('커피'));
  assert.equal(gameText(gameContent(game)), '🎲 주사위: 커피 내기');
  // 잠긴 text 와 글자로 보이는 한 줄(대화 목록 미리보기·알림)은 같아요(옛 앱용 안내 없음).
  assert.equal(gameLine(gameContent(game)), '🎲 주사위: 커피 내기');
  // 5단계: 끝말잇기를 열어 아직 없는 게임의 예를 라이어로 바꿨어요. 끝말잇기는 심판이 있어야 해요.
  // 6단계: 라이어도 열어 아직 없는 게임의 예를 모르는 종류(nope)로 바꿨어요. 라이어는 심판 없이도 열려요.
  assert.match(gameProblem({ type: 'nope' }), /아직 열 수 없는/);
  assert.equal(gameProblem({ type: 'liar' }), null);
  assert.match(gameProblem({ type: 'wordchain' }), /심판/);
  assert.match(gameProblem({ type: 'dice', title: 'x'.repeat(61) }), /60자/);
  assert.match(gameProblem({ type: 'dice', referee: 5 }), /심판이 없어요/);
  assert.match(gameProblem({ type: 'dice', players: Array.from({ length: 11 }, (_, i) => i + 1) }), /1~10명/);
  assert.deepEqual(matchGame({ type: 'dice' }, { type: 'dice', title: '커피' }), { type: 'dice', title: '커피' });
  assert.equal(matchGame({ type: 'dice' }, { type: 'rps', title: '커피' }), null);
  assert.equal(matchGame(null, { type: 'dice' }), null);
});

test('AI 제안 블록 kind:"game": 종류·제목·참가자 이름·설정만 받고 무작위 결과는 버림, 심판은 부른 쪽이 정함', () => {
  const text = '주사위로 정해요.\n\n```ohabout-activity\n{"kind":"game","game":"dice","title":"커피","players":["민수","지영"],"config":{"target":"low","dice":9},"winner":"민수","rolls":{"민수":6},"seed":"ab","ready":true}\n```';
  const found = parseActivityDraft(text);
  assert.equal(found.kind, 'game');
  assert.equal(found.ready, true);
  // 2단계: 주사위 설정은 개수(count)·동점 다시 굴리기(reroll)까지 규칙 모듈이 다시 써요(AI 가 쓴 dice:9 는 버림).
  assert.deepEqual(found.draft, { type: 'dice', title: '커피', config: { target: 'low', count: 1, reroll: true }, players: ['민수', '지영'] });
  assert.ok(!JSON.stringify(found).includes('winner') && !JSON.stringify(found).includes('rolls') && !JSON.stringify(found).includes('seed'));
  // 다시 쓴 블록에도 무작위 결과가 없음, 알림·복사에는 "[게임 제안]"
  assert.ok(!activityBlockText(found).includes('winner'));
  assert.equal(parseActivityDraft(activityBlockText(found)).draft.title, '커피');
  assert.equal(activityPlainText(text), '주사위로 정해요.\n\n[게임 제안]');
  assert.equal(activityLabel('game'), '게임 제안');
  // 올릴 내용: 모집 카드. 심판을 받지 않는 종류면 넘긴 심판은 빠짐
  // (2단계: 위와 같은 까닭으로 설정에 count·reroll 이 붙어요)
  assert.deepEqual(activityMessage('game', found.draft, { referee: 7 }), { game: { type: 'dice', title: '커피', config: { target: 'low', count: 1, reroll: true } } });
  // 모르는 종류·틀린 설정은 읽지 못한 제안
  // 6단계: 마피아가 열려 모르는 종류의 예를 nope 로 바꿨어요.
  assert.equal(parseActivityDraft('```ohabout-activity\n{"kind":"game","game":"nope"}\n```').kind, null);
  assert.equal(parseActivityDraft('```ohabout-activity\n{"kind":"game","game":"dice","config":{"target":"mid"}}\n```').kind, null);
});

test('설정 gameReferee: 기본은 켜짐, 합칠 때는 이 기기에서 고른 값', () => {
  assert.equal(isDefaultSetting('gameReferee', { allow: true }), true);
  assert.equal(isDefaultSetting('gameReferee', { allow: false }), false);
  // 마무리 단계: gameReferee 에 시간당 판정 한도(hourly, 기본 120)가 더해져 정리한 값에 늘 hourly 가 붙어요.
  assert.deepEqual(mergeSetting('gameReferee', { allow: true }, { allow: false }), { allow: false, hourly: 120 });
});

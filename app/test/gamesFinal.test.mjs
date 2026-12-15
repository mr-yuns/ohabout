// 대화방 게임 마무리 단계: 시작 권한(연 사람이 빠지면 남은 첫 참가자), 심판 판정 한도(멈춤 까닭 'limit'), 한 주인의 여러 Mac 가운데 한 대만 일 맡기(judge-claim),
// 구슬 경주 준비 카드 30분 취소·가위바위보 15초 자동 시작(모듈 값), 돌림판 칸 비중·혼자 주사위(/주사위)·/돌림판 명령, AI 미리보기 [수정] 값 채우기,
// 멘션 목록 "게임 심판 가능", 카드 ⋯ [기록 보기](오목·끝말잇기·마피아), 맡긴 일의 오목 상대 지정.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import ko from '../core/i18n/ko/index.mjs';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { GAME_CATALOG, advance, canStartGame, gameHost, gameModule, seedHashOf, verifyFairness } from '../core/games/index.mjs';
import { makeRand } from '../core/games/random.mjs';
import { JUDGE_GAME_MAX, pauseFor } from '../core/games/judge.mjs';
import { RPS_AUTO_START_MS } from '../core/games/rps.mjs';
import { GAME_REFEREE_HOURLY, cleanSetting } from '../core/settings.mjs';
import {
  gameActions, gameRecordKind, gameRequest, mafiaRecordRows, openAutoNote, setupDefaults, setupFromDraft, wheelRotation, wheelSlices, wordRecordRows,
} from '../src/lib/games.js';
import { pauseText, refereeMentionNote } from '../src/lib/wordGames.js';
import { CHANNEL_COMMANDS, SLASH_COMMANDS, gameSlash, leadingSlash, matchSlash } from '../src/lib/slash.js';
import { runRefereeJob } from '../electron/gameReferee.mjs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const open = (extra = {}) => ({ id: 5, roomId: 1, type: 'dice', status: 'open', createdBy: 1, referee: null, min: 1, max: 10, players: [{ userId: 1, seat: 0 }], ...extra });

// ── 1. 시작 권한: 서버와 화면이 같은 규칙(canStartGame)

test('시작 권한: 연 사람이 참가 중이면 연 사람, [나가기]로 빠지면 남은 참가자 가운데 가장 먼저 들어온 사람, 심판 주인은 늘', () => {
  const g = open({ players: [{ userId: 1, seat: 0 }, { userId: 2, seat: 1 }, { userId: 3, seat: 2 }] });
  assert.equal(gameHost(g), 1);
  assert.equal(canStartGame(g, 1), true);
  assert.equal(canStartGame(g, 2), false);
  // 연 사람이 빠짐 → 자리 순서로 가장 앞선 사람(2)이 맡아요. 빠진 연 사람은 [시작]할 수 없어요.
  const left = { ...g, players: [{ userId: 3, seat: 2 }, { userId: 2, seat: 1 }] };
  assert.equal(gameHost(left), 2);
  assert.equal(canStartGame(left, 1), false);
  assert.equal(canStartGame(left, 2), true);
  assert.equal(canStartGame(left, 3), false);
  // 연 사람이 다시 들어오면(자리 번호는 뒤) 다시 연 사람이 맡아요.
  assert.equal(gameHost({ ...left, players: [...left.players, { userId: 1, seat: 3 }] }), 1);
  // 아무도 없으면 맡은 사람이 없고, 참가하지 않은 심판 주인은 시작할 수 있어요.
  assert.equal(gameHost({ ...g, players: [] }), null);
  assert.equal(canStartGame({ ...g, players: [], referee: { userId: 9 } }, 9), true);
  assert.equal(canStartGame(g, null), false);
});

test('화면 [시작]: 모든 모집 종류에서 연 사람이 빠지면 남은 첫 참가자에게 [시작], 빠진 연 사람은 [참가], 참가하지 않은 심판 주인은 [시작] + [참가]', () => {
  // 구슬 경주(올린 사람만 [출발])·오목(정원이 차면 바로 시작)·돌림판(모집 없이 바로 시작)·사다리(옛 틀)는 [시작]이 없어 빼요.
  const types = GAME_CATALOG.filter((e) => !e.legacy && !['marble', 'omok'].includes(e.type) && !gameModule(e.type).autoStart).map((e) => e.type);
  assert.ok(types.length >= 9, types.join(','));
  for (const type of types) {
    const mod = gameModule(type);
    const players = [{ userId: 2, seat: 1 }, { userId: 3, seat: 2 }, { userId: 4, seat: 3 }, { userId: 5, seat: 4 }, { userId: 6, seat: 5 }].slice(0, Math.max(mod.minPlayers, 2));
    const g = open({ type, min: mod.minPlayers, max: mod.maxPlayers, players, referee: mod.referee === 'required' ? { userId: 9, ai: 'claude' } : null });
    assert.equal(gameActions(g, 2).primary?.label, '시작', `${type}: 남은 첫 참가자`);
    assert.equal(gameActions(g, 2).primary?.disabled, false, `${type}: 인원이 차면 누를 수 있음`);
    assert.equal(gameActions(g, 3).primary, null, `${type}: 다른 참가자`);
    assert.equal(gameActions(g, 1).primary?.label, '참가', `${type}: 빠진 연 사람`);
    if (g.referee) {
      const ref = gameActions(g, 9);
      assert.equal(ref.primary?.label, '시작', `${type}: 참가하지 않은 심판 주인`);
      assert.equal(ref.secondary?.label, '참가');
    }
  }
  // 바뀌지 않은 것: 연 사람이 참가 중이면 [시작]·[나가기], 인원이 모자라면 누를 수 없고 안내
  const mine = gameActions(open({ type: 'rps', min: 2, max: 10 }), 1, 0);
  assert.equal(mine.primary.label, '시작');
  assert.equal(mine.primary.disabled, true);
  assert.equal(mine.secondary.label, '나가기');
});

// ── 2. 심판 판정 한도

test('판정 상한: 옛 설정 값(시간당 60·120·300)은 받기만 하고, 게임당 200회. 넘으면 멈춤 까닭 limit 과 안내 글, 다시 계산도 같은 값(옛 기록의 시간당 까닭도 읽음)', () => {
  assert.deepEqual(GAME_REFEREE_HOURLY, [60, 120, 300]);
  assert.equal(JUDGE_GAME_MAX, 200);
  assert.deepEqual(cleanSetting('gameReferee', { allow: true, hourly: 300 }).value, { allow: true, hourly: 300 });
  assert.equal(cleanSetting('gameReferee', { hourly: 99999 }).value.hourly, 120, '고를 수 없는 값은 기본');
  const st = { job: { id: 3, task: 'judge_word' } };
  assert.deepEqual(pauseFor(st, { overLimit: { per: 'hour', max: 60 } }).state.pause, { reason: 'limit', task: 'judge_word', per: 'hour', max: 60 });
  assert.deepEqual(pauseFor(st, { overLimit: { per: 'game', max: 200 } }).state.pause.per, 'game');
  assert.equal(pauseFor(st, { refereeOff: true }).state.pause.reason, 'off');
  assert.equal(pauseFor(st, { overLimit: { per: 'nope', max: 1 } }).state.pause.reason, 'timeout', '모양이 틀리면 한도로 보지 않음');
  const nameOf = (id) => ({ 2: '민수' }[id] || '?');
  const g = (pause) => ({ referee: { userId: 2 }, state: { pause } });
  assert.equal(pauseText(g({ reason: 'limit', per: 'hour', max: 120 }), nameOf), '민수님의 봇 판정 한도(시간당 120회)를 넘었어요');
  assert.equal(pauseText(g({ reason: 'limit', per: 'game', max: 200 }), nameOf), '민수님의 봇 판정 한도(게임당 200회)를 넘었어요');
  assert.equal(pauseText(g({ reason: 'off' }), nameOf), '민수님의 봇이 자리를 비웠어요(Mac 꺼짐)');
  // 끝말잇기를 서버처럼 돌려 한도 멈춤 → 사람끼리 판정 → 끝까지, 다시 계산하면 같은 결과
  const mod = gameModule('wordchain');
  const seed = randomBytes(32).toString('hex');
  const game = { id: 77, type: 'wordchain', seed, seedHash: seedHashOf(seed), salt: 'salt-abcdef12', config: mod.cleanConfig({ lives: 1 }), startPlayers: [1, 2, 3], moves: [], startedAt: 'x' };
  let cur = { config: game.config, players: [1, 2, 3], phase: null, state: {}, hidden: null };
  let seq = 0;
  let result = null;
  const step = (ev, data) => {
    const s = ev.kind === 'start' ? 0 : ++seq;
    if (ev.kind !== 'start') game.moves.push({ seq: s, userId: ev.userId ?? null, kind: ev.kind, data });
    const n = advance(mod, cur, ev, makeRand({ seed, salt: game.salt, gameId: game.id, step: s }));
    cur = { ...cur, players: n.players, phase: n.phase, state: n.state, hidden: n.hidden };
    if (n.result) result = n.result;
    return n;
  };
  step({ kind: 'start' });
  const who = cur.state.turn;
  step({ kind: 'move', move: { kind: 'word', data: { word: `${cur.state.letter}차` } }, userId: who }, { kind: 'word', data: { word: `${cur.state.letter}차` } });
  assert.equal(cur.phase, 'judging');
  const paused = step({ kind: 'deadline', data: { overLimit: { per: 'hour', max: 120 } } }, { overLimit: { per: 'hour', max: 120 } });
  assert.equal(paused.pause, true);
  assert.equal(cur.state.pause.reason, 'limit');
  step({ kind: 'end' }, null);
  Object.assign(game, { state: mod.publicView(cur.state), result, status: 'ended' });
  assert.equal(verifyFairness(game).status, 'verified');
});

test('서버: 게임당 상한을 넘으면 심판 Mac 에 일을 보내지 않고(game.judge 없음, …/job·jobs 에 없음) 곧 멈춤, 판정 수는 판정·출제 수 기록으로 세요. 시간당 한도는 없음', () => {
  const src = read('../../server/src/games.js');
  // 보내지 않을 까닭이 한도 말고도 생겨(심판 허용 꺼짐·심판이 나감) 이름이 over → held(jobBlocked)로 바뀌었어요
  assert.match(src, /if \(jobIssued && refereeId && !held\) notifyJudge\(current, next\.state\.job\)/);
  assert.match(src, /function notifyJudge\(row, job\) \{\s*afterCommit\(\(\) => sendTo\(row\.referee_id, \{ type: 'event', roomId: row\.room_id, event: 'game\.judge'/);
  // 판정 수는 맡은 일(game_judge_runs) + 맡기 없이 온 판정·출제 수 기록으로 세요(맡을 때 세게 바뀜)
  assert.match(src, /FROM game_judge_runs WHERE game_id = \?1 AND user_id = \?2/);
  assert.match(src, /overLimit: b\.over/);
  // 시간당 판정 한도(gameReferee.hourly)는 없앴어요
  assert.doesNotMatch(src, /judgedHour|hourlyLimit|per: 'hour'/);
});

// ── 3. 한 주인의 여러 Mac: 한 대만 일을 맡아요

test('runRefereeJob: AI 를 돌리기 전에 judge-claim 으로 맡고, 다른 Mac 이 맡았으면 AI 를 돌리지 않음, 보내지 못하면 놓음, 판정에 device 를 붙임', async () => {
  const job = { id: 4, task: 'judge_word', input: { word: '기차', first: false, startsWith: ['기'], history: [], rules: '명사' } };
  const log = [];
  let runs = 0;
  const make = (claimError = null, judgeError = null) => async (m, p, body) => {
    log.push([m, p.split('/').slice(-1)[0], body]);
    if (p.endsWith('/job')) return { job, ai: 'claude', gameAuthors: [7] };
    if (p.endsWith('/ai-consents?provider=claude')) return { gameAuthors: [7] };
    if (p.endsWith('/judge-claim')) { if (claimError && !body.release) { const e = new Error('x'); e.code = claimError; e.status = 409; throw e; } return { ok: true }; }
    if (judgeError) { const e = new Error('x'); e.code = judgeError; throw e; }
    return { game: {} };
  };
  const run = async () => { runs++; return { text: '```ohabout-game\n{"verdict":"accept"}\n```' }; };
  // 다른 Mac 이 먼저 맡음 → AI 를 돌리지 않아요
  assert.equal(await runRefereeJob({ ownerId: 7, api: make('job_claimed'), run, fence: (t) => t, roomId: 1, gameId: 2, device: 'mac-b' }), 'claimed');
  assert.equal(runs, 0);
  // 한도를 넘었다는 답도 그만
  assert.equal(await runRefereeJob({ ownerId: 7, api: make('judge_limit'), run, fence: (t) => t, roomId: 1, gameId: 2, device: 'mac-b' }), 'claimed');
  // 맡고 판정 → device 를 붙여 보내고 놓지 않아요(서버가 일을 지움)
  log.length = 0;
  assert.equal(await runRefereeJob({ ownerId: 7, api: make(), run, fence: (t) => t, roomId: 1, gameId: 2, device: 'mac-a' }), 'sent');
  assert.equal(runs, 1);
  assert.deepEqual(log.map(([m, p]) => `${m} ${p}`), ['GET job', 'POST judge-claim', 'GET job', 'GET ai-consents?provider=claude', 'POST judge']);
  assert.deepEqual(log[1][2], { job: 4, device: 'mac-a', provider: 'claude' });
  assert.equal(log[4][2].device, 'mac-a');
  // 보내지 못하면(서버 오류) 놓아요: 같은 주인의 다른 Mac 이 이어 맡을 수 있게
  log.length = 0;
  await assert.rejects(runRefereeJob({ ownerId: 7, api: make(null, 'server_error'), run, fence: (t) => t, roomId: 1, gameId: 2, device: 'mac-a' }));
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(log.at(-1)[2], { job: 4, device: 'mac-a', release: true });
  // 옛 서버(맡기 경로 없음 404)는 실행하지 않음
  const old = async (m, p, body) => { if (p.endsWith('/judge-claim')) { const e = new Error('없음'); e.status = 404; e.code = 'not_found'; throw e; } return make()(m, p, body); };
  assert.equal(await runRefereeJob({ ownerId: 7, api: old, run, fence: (t) => t, roomId: 1, gameId: 2, device: 'mac-a' }), 'off');
  // 잠그기 계층이 맡기 경로를 평문으로 내보내요(번호·기기만)
  assert.match(read('../core/content.mjs'), /join\|leave\|start\|move\|cancel\|end\|judge\|hidden\|referee\|human\|judge-claim/);
  // 일을 받을 때마다 그 대화의 "다른 사람이 내 봇 부르기"를 보는 allowed 가 더해졌어요(꺼져 있으면 AI 를 돌리지 않음)
  assert.match(read('../electron/orchestrator.mjs'), /runRefereeJob\(\{ api: \(\.\.\.a\) => this\.conn\.api\(\.\.\.a\), run, fence, roomId, gameId, ownerId, signal: ac\.signal, device: this\.deviceId \|\| '', allowed: \(\) => this\.botOthersAllowedFresh\(roomId\) \}\)/);
});

// ── 4·5. 모집 자동 일, 돌림판 칸 비중, 혼자 주사위, 명령, 미리보기 [수정]

test('모집 자동 일: 구슬 경주 준비 카드 30분 → 취소, 가위바위보 2명이 모인 뒤 15초 → 시작(안내 글)', () => {
  assert.equal(gameModule('marble').openTtlMs, 30 * 60e3);
  assert.equal(gameModule('rps').openAutoStartMs, 15000);
  assert.equal(RPS_AUTO_START_MS, 15000);
  for (const type of ['dice', 'lots', 'wordchain', 'liar', 'mafia', 'omok']) {
    assert.equal(gameModule(type).openAutoStartMs, undefined, type);
    assert.equal(gameModule(type).openTtlMs, undefined, type);
  }
  const g = open({ type: 'rps', min: 2, max: 10 });
  assert.equal(openAutoNote(g, 0), '2명이 모이면 15초 뒤 저절로 시작해요');
  const at = Date.UTC(2026, 10, 30, 9, 0, 15);
  const two = { ...g, players: [...g.players, { userId: 2, seat: 1 }], auto: { kind: 'start', at: new Date(at).toISOString() } };
  assert.equal(openAutoNote(two, at - 12000), '12초 뒤 저절로 시작해요');
  assert.equal(gameActions(two, 2, at - 12000).note, '12초 뒤 저절로 시작해요');
  assert.equal(gameActions(two, 1, at - 3000).note, '3초 뒤 저절로 시작해요');
  assert.equal(openAutoNote(open({ type: 'dice' })), '', '다른 종류는 안내 없음');
});

test('돌림판 칸 비중: 1~5, 모두 1이면 예전 판과 같은 설정·같은 뽑기, 비중만큼 자주 뽑히고 원판 넓이도 같은 비율', () => {
  const wheel = gameModule('wheel');
  assert.equal(wheel.configProblem({ count: 3, weights: [1, 2, 6] }), '칸 비중은 칸마다 1~5로 정해 주세요.');
  assert.equal(wheel.configProblem({ count: 3, weights: [1, 2] }), '칸 비중은 칸마다 1~5로 정해 주세요.');
  assert.equal(wheel.configProblem({ count: 3, weights: [1, 2, 5] }), null);
  assert.deepEqual(wheel.cleanConfig({ count: 3, weights: [1, 1, 1] }), { count: 3, anyone: true });
  assert.deepEqual(wheel.cleanConfig({ count: 2, weights: [4, 1] }), { count: 2, anyone: true, weights: [4, 1] });
  // 비중이 없으면 예전과 같은 칸(같은 씨앗·같은 단계)
  const rand = () => makeRand({ seed: 'ab'.repeat(32), salt: 'salt-abcdef12', gameId: 3, step: 0 });
  assert.equal(wheel.initial({ config: { count: 5 }, players: [1], rand: rand() }).state.rounds[0].index, rand().int('spin', 5));
  // 5:1 이면 앞 칸이 훨씬 자주
  let first = 0;
  for (let i = 0; i < 600; i++) if (wheel.initial({ config: { count: 2, weights: [5, 1] }, players: [1], rand: makeRand({ seed: 'cd'.repeat(32), salt: 'salt-abcdef12', gameId: i, step: 0 }) }).state.rounds[0].index === 0) first++;
  assert.ok(first > 440 && first < 560, `5:1 → ${first}/600`);
  // 원판 넓이와 멈추는 각(칸 가운데)
  assert.deepEqual(wheelSlices(2, [3, 1]).map((s) => [s.from, s.to]), [[0, 0.75], [0.75, 1]]);
  assert.equal(wheelRotation(1, 2, null, 5, [3, 1]), -315);
  assert.equal(wheelRotation(1, 4), -135, '비중이 없으면 예전 각');
  // 설정 창 → 요청: 켰을 때만 비중을 실어요
  const f = { ...setupDefaults('wheel'), text: '김밥, 라멘, 샐러드' };
  assert.equal(gameRequest('wheel', f).game.config.weights, undefined);
  assert.deepEqual(gameRequest('wheel', { ...f, weighted: true, weights: [3, 9] }).game.config.weights, [3, 5, 1]);
});

test('혼자 주사위(/주사위): config.now 면 시작하자마자 굴려 끝나고, 다시 계산이 같음. 예전 판 설정은 그대로', () => {
  const dice = gameModule('dice');
  assert.deepEqual(dice.cleanConfig({ target: 'high' }), { target: 'high', count: 1, reroll: true }, 'now 가 없으면 예전 모양');
  assert.equal(dice.configProblem({ now: 'yes' }), '바로 굴리기 설정을 확인해 주세요.');
  const seed = randomBytes(32).toString('hex');
  const game = { id: 41, type: 'dice', seed, seedHash: seedHashOf(seed), salt: 'salt-abcdef12', config: dice.cleanConfig({ count: 2, now: true }), startPlayers: [7], moves: [], startedAt: 'x', status: 'ended' };
  const out = advance(dice, { config: game.config, players: [7], phase: null, state: {} }, { kind: 'start' }, makeRand({ seed, salt: game.salt, gameId: 41, step: 0 }));
  assert.ok(out.result, '시작하자마자 끝');
  assert.equal(out.result.winners[0], 7);
  assert.equal(out.state.rolls['7'].faces.length, 2);
  Object.assign(game, { state: out.state, result: out.result });
  assert.equal(verifyFairness(game).status, 'verified');
});

test('/돌림판·/주사위 명령: 채널 입력칸 목록에만, 뒤에 쓴 글을 받으므로 띄어 써도 바로 실행하지 않고 보낼 때 읽어요', () => {
  assert.deepEqual(SLASH_COMMANDS.map((c) => c.id), ['ask', 'decide', 'game'], 'AI 창 목록은 그대로');
  assert.deepEqual(matchSlash('돌', CHANNEL_COMMANDS).map((c) => c.id), ['game-wheel']);
  assert.deepEqual(matchSlash('주', CHANNEL_COMMANDS).map((c) => c.id), ['game-dice']);
  assert.equal(leadingSlash('/돌림판 ', CHANNEL_COMMANDS).command.args, true);
  assert.equal(leadingSlash('/돌림판 '), null, '기본 목록에는 없음');
  assert.deepEqual(gameSlash('/돌림판 김밥, 라멘, 샐러드'), { command: CHANNEL_COMMANDS.find((c) => c.id === 'game-wheel'), rest: '김밥, 라멘, 샐러드' });
  assert.equal(gameSlash('/주사위').rest, '');
  assert.equal(gameSlash('/주사위 커피 내기').rest, '커피 내기');
  assert.equal(gameSlash('/게임'), null);
  assert.equal(gameSlash('돌림판 김밥'), null);
  // 입력칸: 보낼 때 게임 명령을 먼저 보고, 띄어 쓴 게임 명령은 바로 실행하지 않아요
  const composer = read('../src/components/Composer.jsx');
  assert.match(composer, /const gameCmd = !threadMode && !asking && !scheduleAt && !reply \? gameSlash\(text\) : null;/);
  assert.match(composer, /if \(typed && !typed\.command\.args\) \{ runSlash\(typed\.command, typed\.rest\); return; \}/);
  // salt 는 화면이 아니라 잠그기 계층(content.mjs)이 씨앗 약속을 받은 뒤 시도마다 새로 만들어요(다시 보낼 때 이미 서버로 간 salt 를 새 약속과 함께 보내지 않게)
  assert.match(composer, /config: \{ target: 'high', count: 1, now: true \}, players: \[user\.id\] \};/);
});

test('AI 미리보기 [수정]: 제안을 설정 창 값으로 채워요(돌림판 항목·비중, 오목 상대 번호, 말놀이 심판·주제, 라이어 주제)', () => {
  assert.deepEqual(setupFromDraft({ type: 'wheel', title: '점심', labels: ['김밥', '라멘'], config: { count: 2, anyone: false, weights: [2, 1] } }),
    { title: '점심', source: 'text', text: '김밥, 라멘', anyone: false, weighted: true, weights: [2, 1] });
  assert.deepEqual(setupFromDraft({ type: 'omok', title: '', opponent: '직원', config: { opponent: null } }, { opponent: 12 }), { title: '', opponent: 12 });
  assert.deepEqual(setupFromDraft({ type: 'quiz', title: '', topic: '우주', config: { count: 10, format: 'short' } }, { referee: 3 }),
    { title: '', topic: '우주', quizCount: 10, format: 'short', referee: 3 });
  assert.deepEqual(setupFromDraft({ type: 'liar', title: '', config: { category: 'food', rounds: 2 } }, { referee: 3 }), { title: '', category: 'food', liarRounds: 2, referee: 3 });
  assert.deepEqual(setupFromDraft({ type: 'marble', title: '', labels: ['a', 'b'], config: { map: 'doors', rule: 'last' } }), { title: '', source: 'custom', text: 'a, b', map: 'doors', rule: 'last' });
  // 채운 값으로 다시 만든 요청이 올릴 수 있는 모양
  const f = { ...setupDefaults('wheel'), ...setupFromDraft({ type: 'wheel', title: '점심', labels: ['김밥', '라멘'], config: { count: 2, weights: [2, 1] } }) };
  assert.deepEqual(gameRequest('wheel', f).game.config, { count: 2, anyone: true, weights: [2, 1] });
  // 두 앱 미리보기에 [수정] 단추가 게임에도 있어요
  assert.doesNotMatch(read('../src/components/ActivityPreview.jsx'), /\{!game && <button type="button" className="btn sm"/);
  assert.match(read('../../mobile/src/ui/ActivityPreview.jsx'), /setEditing\(true\); \}\}>\{t\('common\.edit'\)\}<\/button>/);
});

// ── 6. 멘션 목록, 7. 기록 보기

test('멘션 목록 AI 줄: 심판 스위치를 켠 사람·내 AI 에만 "게임 심판 가능", 1:1 대화와 사람 줄에는 없음', () => {
  assert.equal(refereeMentionNote({ aiMention: true, userId: 2 }, { meId: 1 }), '게임 심판 가능');
  assert.equal(refereeMentionNote({ aiMention: true, userId: 2, gameRefereeOff: true }, { meId: 1 }), '');
  assert.equal(refereeMentionNote({ aiMention: true, userId: 1, gameRefereeOff: true }, { meId: 1 }), '게임 심판 가능', '내 AI 는 늘');
  assert.equal(refereeMentionNote({ aiMention: true, userId: 2 }, { meId: 1, dm: true }), '');
  assert.equal(refereeMentionNote({ userId: 2 }, { meId: 1 }), '');
  assert.match(read('../src/components/MentionList.jsx'), /refereeMentionNote\(m, \{ meId, dm \}\)/);
  assert.match(read('../src/components/Composer.jsx'), /<MentionRole m=\{m\} dupNames=\{dupNames\} meId=\{user\.id\} dm=\{dm\} \/>/);
});

test('기록 보기: 오목 수 순서·끝말잇기 단어·마피아 밤낮 기록(밤 행동은 끝난 뒤에만), 다른 종류·모집 중에는 없음', () => {
  const nameOf = (id) => ({ 1: '지영', 2: '현우', 3: '도윤' }[id] || '?');
  assert.equal(gameRecordKind({ type: 'omok', status: 'running', state: { stones: [] } }), null);
  assert.equal(gameRecordKind({ type: 'omok', status: 'ended', state: { stones: [[7, 7, 'b']] } }), 'omok');
  assert.equal(gameRecordKind({ type: 'wordchain', status: 'open', state: { chain: [{ w: '기차', by: 1 }] } }), null);
  assert.equal(gameRecordKind({ type: 'dice', status: 'ended', state: {} }), null);
  const wc = { type: 'wordchain', status: 'running', state: { chain: [{ w: '기차', by: 1 }, { w: '차표', by: 2 }] } };
  assert.equal(gameRecordKind(wc), 'wordchain');
  assert.deepEqual(wordRecordRows(wc, nameOf), [{ n: 1, word: '기차', by: '지영' }, { n: 2, word: '차표', by: '현우' }]);
  const events = [{ n: 1, kind: 'night', died: 2 }, { n: 1, kind: 'vote', out: 3, counts: { 3: 2 }, abstain: 1 }, { n: 2, kind: 'night', died: null }, { n: 2, kind: 'vote', out: null, counts: {}, abstain: 0 }];
  const running = { type: 'mafia', status: 'running', state: { events }, result: null };
  assert.equal(gameRecordKind(running), 'mafia');
  assert.deepEqual(mafiaRecordRows(running, nameOf), { days: ['밤 1 · 현우님이 쓰러졌어요', '낮 1 투표 · 도윤님 처형(2표) · 기권 1', '밤 2 · 아무도 쓰러지지 않았어요', '낮 2 투표 · 처형 없음'], nights: [] });
  const ended = { ...running, status: 'ended', result: { winner: 'citizens', roles: { 3: 'mafia' }, nights: [{ n: 1, kill: 2, protect: 1, check: 3 }] } };
  assert.deepEqual(mafiaRecordRows(ended, nameOf).nights, ['밤 1 · 마피아 → 현우 · 의사 → 지영 · 경찰 → 도윤(마피아)']);
  // 두 앱 카드 ⋯ 메뉴에 [기록 보기]
  assert.match(read('../src/components/Game.jsx'), /\{record && <MenuItem onClick=\{\(\) => \{ setMenu\(null\); setRecordOpen\(true\); \}\}>\{t\('games\.gameUi\.viewRecord'\)\}<\/MenuItem>\}/);
  assert.equal(ko.games.gameUi.viewRecord, '기록 보기');
  assert.match(read('../../mobile/src/ui/Game.jsx'), /setRecordOpen\(true\); \}\}>\{t\('games\.gameUi\.viewRecord'\)\}<\/SheetAction>/);
});

// ── 8. 맡긴 일: 오목 상대 지정

const made = [];
after(() => { for (const o of made) o.stop(); });

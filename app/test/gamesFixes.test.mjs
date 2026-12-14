// 대화방 게임 검토 결함 고침(앱·공용 규칙). 서버 흐름은 server/test/gamesFixes.test.js 가 봐요.
// ① Mac 심판: 내 설정의 심판 허용을 끄면 일을 받아도 AI 를 돌리지 않음(내가 직접 정한 판은 예외), 멈춤 까닭 denied·gone
// ⑤ 숨김 출제 게임의 [심판 바꾸기] 칸은 참가자를 흐리게 · 라이어: 지목된 라이어가 심판 주인이면 AI 판정 없이 서버 비교
// ⑨ 저절로 취소된 카드의 까닭 한 줄 · ⑪ 바로 시작은 바로 결정 게임만 · ⑫ Codex 요약(심판) 실행은 셸·파일 도구 끔
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { advance, gameModule, gameProblem, seedHashOf, startsAtCreate, verifyFairness } from '../core/games/index.mjs';
import { makeRand } from '../core/games/random.mjs';
import { HELD_PAUSES, pauseFor } from '../core/games/judge.mjs';
import { runRefereeJob } from '../electron/gameReferee.mjs';
import { codexThreadOptions, SUMMARY_TOOLS_OFF } from '../electron/ai/codex.mjs';
import { pausedRefereeChoices, pauseText } from '../src/lib/wordGames.js';
import { cancelLine, gameRequest } from '../src/lib/games.js';

const nameOf = (id) => ({ 1: '기획', 2: '민수', 3: '지영', 9: '구경' }[id] || '누구');

test('① Mac 심판: 심판 허용을 끄면 일을 받아도 AI 를 돌리지 않고 맡지도 않아요(내가 직접 정한 판은 예외)', async () => {
  const calls = [];
  let runs = 0;
  const api = (selfAppointed) => async (m, p, b) => {
    calls.push([m, p.split('/').pop(), b]);
    if (p.endsWith('/job')) return { gameAuthors: [7], job: { id: 3, task: 'judge_word', input: { word: '기차', first: false, startsWith: ['기'], history: [], rules: '명사' } }, ai: 'claude', selfAppointed };
    if (p.endsWith('/ai-consents?provider=claude')) return { gameAuthors: [7] };
    return { ok: true };
  };
  const run = async () => { runs++; return { text: '```ohabout-game\n{"verdict":"accept"}\n```' }; };
  assert.equal(await runRefereeJob({ ownerId: 7, api: api(false), run, fence: (t) => t, roomId: 1, gameId: 2, device: 'mac-a', allowed: () => false }), 'off');
  assert.equal(runs, 0, 'AI 를 돌리지 않음');
  assert.deepEqual(calls.map((c) => c[1]), ['job'], '맡기(judge-claim)도 하지 않음 → 판정 한도에도 세지 않음');
  calls.length = 0;
  assert.equal(await runRefereeJob({ ownerId: 7, api: api(true), run, fence: (t) => t, roomId: 1, gameId: 2, device: 'mac-a', allowed: () => false }), 'sent', '내가 직접 내 AI 를 정한 판');
  assert.equal(runs, 1);
  assert.deepEqual(calls.map((c) => c[1]), ['job', 'judge-claim', 'job', 'ai-consents?provider=claude', 'judge']);
  // 서버가 허용 꺼짐·심판 나감으로 맡기를 막으면 그만
  const refused = async (m, p) => {
    if (p.endsWith('/job')) return { gameAuthors: [7], job: { id: 3, task: 'judge_word', input: { word: '기차', startsWith: ['기'], history: [], rules: '' } }, ai: 'claude' };
    throw Object.assign(new Error('꺼짐'), { code: 'referee_off', status: 409 });
  };
  assert.equal(await runRefereeJob({ ownerId: 7, api: refused, run, fence: (t) => t, roomId: 1, gameId: 2, device: 'mac-a' }), 'claimed');
  assert.equal(runs, 1);
});

test('① 멈춤 까닭: 허용 꺼짐(denied)·심판이 나감(gone)은 수 기록 data 로 정해져 다시 계산도 같고, 안내 글이 있어요', () => {
  const st = { job: { id: 1, task: 'judge_word' } };
  assert.deepEqual(pauseFor(st, { refereeDenied: true }).state.pause, { reason: 'denied', task: 'judge_word' });
  assert.deepEqual(pauseFor(st, { refereeGone: true }).state.pause, { reason: 'gone', task: 'judge_word' });
  assert.deepEqual(pauseFor(st, { overLimit: { per: 'hour', max: 60 } }).state.pause, { reason: 'limit', task: 'judge_word', per: 'hour', max: 60 });
  assert.deepEqual(HELD_PAUSES, ['limit', 'denied', 'gone']);
  const game = { referee: { userId: 2, ai: 'claude' }, state: { pause: { reason: 'denied' } } };
  assert.equal(pauseText(game, nameOf), '심판이 허용을 껐어요(민수님의 봇)');
  assert.equal(pauseText({ ...game, state: { pause: { reason: 'gone' } } }, nameOf, false), '민수님이 채널에서 나가 심판을 볼 수 없어요');
  assert.equal(pauseText({ ...game, state: { pause: { reason: 'gone' } } }, nameOf, true), '민수님이 다이렉트 메시지에서 나가 심판을 볼 수 없어요');
});

test('⑤ [심판 바꾸기] 칸: 정답을 심판만 아는 게임은 참가자 AI 를 흐리게(까닭), 끝말잇기는 그대로', () => {
  const members = [
    { userId: 1, name: '기획', ai: 'claude' }, { userId: 2, name: '민수', ai: 'claude' }, { userId: 3, name: '지영', ai: 'codex' }, { userId: 9, name: '구경', ai: 'claude' },
  ];
  const game = (type) => ({ type, referee: { userId: 2 }, players: [{ userId: 1, seat: 0 }, { userId: 3, seat: 1 }] });
  for (const type of ['quiz', 'choseong', 'twenty']) {
    const rows = pausedRefereeChoices(game(type), members, 1);
    assert.ok(!rows.some((c) => c.id === 2), `${type}: 지금 심판은 빼요`);
    assert.deepEqual(rows.filter((c) => !c.ok).map((c) => c.id).sort(), [1, 3], type);
    assert.match(rows.find((c) => c.id === 3).reason, /참가 중/);
    assert.equal(rows.find((c) => c.id === 9).ok, true, `${type}: 참가하지 않는 사람은 돼요`);
    assert.equal(gameModule(type).hiddenByReferee, true);
  }
  assert.ok(pausedRefereeChoices(game('wordchain'), members, 1).every((c) => c.ok), '끝말잇기는 참가자도 돼요');
});

test('⑤ 라이어: 지목된 라이어가 심판 AI 주인이면 AI 판정 일을 내지 않고 서버 비교로 끝내요(다시 계산도 같음)', () => {
  const mod = gameModule('liar');
  // 라이어가 심판 주인(기획 1)이 될 때까지 씨앗을 바꿔 봐요
  let found = null;
  for (let i = 0; i < 200 && !found; i++) {
    const seed = randomBytes(32).toString('hex');
    const config = mod.cleanConfig({ rounds: 1, category: 'food', ai: true, referee: 1 });
    const start = advance(mod, { config, players: [1, 2, 3], phase: null, state: {}, hidden: null }, { kind: 'start' }, makeRand({ seed, salt: 's', gameId: 5, step: 0 }));
    if (start.hidden.liar === 1) found = { seed, config };
  }
  assert.ok(found);
  const game = { id: 5, type: 'liar', seed: found.seed, seedHash: seedHashOf(found.seed), salt: 's', config: found.config, startPlayers: [1, 2, 3], moves: [], startedAt: 'x' };
  let g = { config: found.config, players: [1, 2, 3], phase: null, state: {}, hidden: null };
  let seq = 0;
  const step = (ev, rec) => {
    const s = ev.kind === 'start' ? 0 : ++seq;
    if (rec) game.moves.push({ seq: s, ...rec });
    const n = advance(mod, g, ev, makeRand({ seed: game.seed, salt: 's', gameId: 5, step: s }));
    g = { ...g, phase: n.phase, state: n.state, hidden: n.hidden };
    return n;
  };
  step({ kind: 'start' });
  while (g.phase.startsWith('describe-')) step({ kind: 'move', userId: g.state.turn, move: { kind: 'describe', data: { text: '음' } } }, { userId: g.state.turn, kind: 'move', data: { kind: 'describe', data: { text: '음' } } });
  for (const id of [1, 2, 3]) {
    const mv = { kind: 'vote', data: { target: id === 1 ? 2 : 1 } };
    step({ kind: 'move', userId: id, move: mv }, { userId: id, kind: 'move', data: mv });
  }
  assert.equal(g.phase, 'guess');
  const guess = { kind: 'guess', data: { text: '전혀 다른 말' } };
  const out = step({ kind: 'move', userId: 1, move: guess }, { userId: 1, kind: 'move', data: guess });
  assert.equal(out.state.job, null, 'AI 판정 일을 내지 않음');
  assert.deepEqual([out.result.winner, out.result.reason, out.result.by], ['citizens', 'missed', 'server']);
  Object.assign(game, { state: mod.publicView(g.state), result: out.result, status: 'ended' });
  assert.equal(verifyFairness(game).status, 'verified');
  // 심판 주인이 아닌 라이어면 예전처럼 AI 판정 일
  assert.equal(mod.cleanConfig({ referee: 'x' }).referee, undefined, '번호가 아닌 값은 버려요');
});

test('⑨ 저절로 취소된 카드의 까닭 한 줄(모집·멈춤), 사람이 취소한 판은 예전 그대로', () => {
  assert.equal(cancelLine({ status: 'cancelled', cancelReason: 'idle', startedAt: null }), '30분 동안 시작하지 않아 저절로 취소됐어요');
  assert.equal(cancelLine({ status: 'cancelled', cancelReason: 'idle', startedAt: 'x' }), '멈춘 채 30분 동안 아무 일이 없어 저절로 취소됐어요');
  assert.equal(cancelLine({ status: 'cancelled', startedAt: null }), '시작하기 전에 취소됐어요');
  assert.equal(cancelLine({ status: 'cancelled', startedAt: 'x' }), null);
  assert.equal(cancelLine({ status: 'ended' }), null);
});

test('⑪ 참가자를 정해 바로 시작하는 것은 바로 결정 게임(주사위·제비뽑기·돌림판)만, 설정 창의 [방 사람 모두 바로]도 그 종류에만', () => {
  assert.deepEqual(['wheel', 'dice', 'lots'].filter((t) => gameModule(t).directStart), ['wheel', 'dice', 'lots']);
  for (const type of ['rps', 'omok', 'wordchain', 'quiz', 'liar', 'mafia']) {
    assert.ok(!gameModule(type).directStart, type);
    assert.match(gameProblem({ type, config: {}, players: [1, 2, 3, 4, 5], ...(gameModule(type).referee === 'required' ? { referee: 1 } : {}) }) || '', /모집 카드/, type);
  }
  assert.equal(gameProblem({ type: 'dice', config: {}, players: [1, 2] }), null);
  // 가위바위보 설정 창에서 [방 사람 모두 바로]를 골라 두어도(옛 값) 모집 카드로 올려요
  const rps = gameRequest('rps', { title: '', mode: 'all', target: 'lose' }, { everyone: [1, 2, 3] });
  assert.equal(rps.game.players, undefined);
  assert.deepEqual(gameRequest('dice', { title: '', mode: 'all', target: 'high', count: 1 }, { everyone: [1, 2] }).game.players, [1, 2]);
  // 올리자마자 시작해 씨앗 약속이 먼저 필요한 요청
  assert.equal(startsAtCreate({ type: 'wheel', config: {} }), true);
  assert.equal(startsAtCreate({ type: 'dice', config: {}, players: [1] }), true);
  assert.equal(startsAtCreate({ type: 'dice', config: {} }), false);
});

test('⑫ Codex 요약 실행(게임 심판·진행 멘트): 셸·명령 실행·파일 보기·브라우저 도구를 끄고, 읽기 전용·묻지 않음·빈 작업 폴더 그대로', () => {
  const s = codexThreadOptions({ mode: 'summary', cwd: '/empty', system: 's', extras: { mcpServers: ['jira'], plugins: [] } });
  for (const [k, v] of Object.entries(SUMMARY_TOOLS_OFF)) assert.equal(s.config.features[k], v, k);
  assert.equal(s.config.features.shell_tool, false);
  assert.equal(s.config.features.unified_exec, false);
  assert.equal(s.config.features.view_image, false);
  assert.equal(s.config.include_apply_patch_tool, false);
  assert.equal(s.config.features.plugins, false, '격리 설정(플러그인·훅 끔)과 합쳐요');
  assert.deepEqual(s.config.mcp_servers, { jira: { enabled: false } });
  assert.equal(s.config.sandbox_mode, 'read-only');
  assert.equal(s.approvalPolicy, 'never');
  assert.equal(s.cwd, '/empty');
  assert.equal(s.config.permissions.ohabout.filesystem['/tmp'], 'deny');
  // 질문 조사는 도구를 써야 해서 그대로
  assert.equal(codexThreadOptions({ mode: 'question', cwd: '/w', system: 's' }).config.features.shell_tool, undefined);
});

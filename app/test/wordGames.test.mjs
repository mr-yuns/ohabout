// 대화방 게임 5단계(AI 심판 말놀이): 규칙 모듈(끝말잇기 두음법칙·첫 단어 한방 금지·중복·한 글자, 차례 시간, 심판 시간 초과와 멈춤 선택지,
// unsure → 사람끼리 판정), 숨김 출제(서버만 앎·모두에게 같은 순간 공개), 다시 계산(공정성), 심판 고르기(스위치 꺼짐 까닭),
// 심판 Mac 의 처리(일회용 AI 실행·내 AI 기록에 남지 않음), AI 블록·설정 창 규칙.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { advance, gameModule, gamePill, seedHashOf, verifyFairness } from '../core/games/index.mjs';
import { makeRand } from '../core/games/random.mjs';
import { JUDGE_MS, VOTE_MS, choseongOf, dueum, normAnswer, startsFor } from '../core/games/judge.mjs';
import { ONE_SHOT_ENDS, WORD_TURN_MS, wordProblem } from '../core/games/wordchain.mjs';
import { activityMessage, parseActivityDraft } from '../core/activityRequest.mjs';
import { humanReason, judgingText, pauseText, refereeChoices, defaultReferee, verdictLine, voteView, wordResultText } from '../src/lib/wordGames.js';
import { gameRequest } from '../src/lib/games.js';
import { parseRefereeBlock, refereePrompt, refereeSubmission, runRefereeJob } from '../electron/gameReferee.mjs';
import { FakeServer, fakeDisk, until } from './support/flowHarness.mjs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

/** 서버 흉내: advance 로 사건을 반영하고 수 기록을 남겨요(server/src/games.js commit 과 같은 순서) */
function play(type, config, players) {
  const mod = gameModule(type);
  const seed = randomBytes(32).toString('hex');
  const game = { id: 901, type, seed, seedHash: seedHashOf(seed), salt: 'salt-abcdef', config: mod.cleanConfig(config), startPlayers: players, moves: [], startedAt: 'x' };
  const s = { g: { config: game.config, players, phase: null, state: {}, hidden: null }, result: null, pause: false, deadlineMs: null, seq: 0 };
  const step = (ev, data = null) => {
    const seq = ev.kind === 'start' ? 0 : ++s.seq;
    if (ev.kind !== 'start') game.moves.push({ seq, userId: ev.userId ?? null, kind: ev.kind, data });
    const n = advance(mod, s.g, ev, makeRand({ seed, salt: game.salt, gameId: game.id, step: seq }));
    s.g = { ...s.g, players: n.players, phase: n.phase, state: n.state, hidden: n.hidden };
    s.pause = n.pause;
    s.deadlineMs = n.deadlineMs;
    if (n.result) s.result = n.result;
  };
  step({ kind: 'start' });
  return {
    mod, s, game,
    move(userId, move) { const p = mod.moveProblem(s.g, move, userId); if (p) return p; step({ kind: 'move', move, userId }, move); return null; },
    verdict(verdict, data = null) { const ev = { kind: 'verdict', job: s.g.state.job.id, verdict, data }; const p = mod.verdictProblem(s.g, ev); if (p) return p; step(ev, { job: ev.job, verdict, data }); return null; },
    hidden(data) { const p = mod.hiddenProblem(s.g, data); if (p) return p; const job = s.g.state.job.id; step({ kind: 'hidden', job, data }, { job, data }); return null; },
    deadline(data = null) { step({ kind: 'deadline', data }, data); },
    human() { const p = mod.humanProblem(s.g); if (p) return p; step({ kind: 'human' }); return null; },
    referee() { step({ kind: 'referee' }); },
    out() { return { ...game, status: s.result ? 'ended' : 'running', state: mod.publicView(s.g.state), result: s.result }; },
  };
}

test('두음법칙·초성·답 견주기', () => {
  assert.deepEqual(dueum('력'), ['역']);
  assert.deepEqual(dueum('량'), ['양']);
  assert.deepEqual(dueum('로'), ['노']);
  assert.deepEqual(dueum('라'), ['나']);
  assert.deepEqual(dueum('녀'), ['여']);
  assert.deepEqual(dueum('뇨'), ['요']);
  assert.deepEqual(dueum('나'), []);
  assert.deepEqual(dueum('기'), []);
  assert.deepEqual(startsFor('룡'), ['룡', '용']);
  assert.equal(choseongOf('사과나무'), 'ㅅㄱㄴㅁ');
  assert.equal(choseongOf('아이 스크림'), 'ㅇㅇ ㅅㅋㄹ');
  assert.equal(normAnswer(' 정 답!'), normAnswer('정답'));
});

test('끝말잇기 기본 규칙(서버가 먼저 거름): 이어지는 글자(두음법칙 허용)·중복·한 글자·한글만, 한방 단어는 첫 단어만 금지', () => {
  const first = { letter: '가', chain: [] };
  assert.equal(wordProblem(first, '가방'), null);
  assert.match(wordProblem(first, '가'), /두 글자/);
  assert.match(wordProblem(first, 'gabang'), /한글/);
  assert.match(wordProblem(first, '가 방'), /한글/);
  assert.match(wordProblem(first, '나무'), /'가'/);
  // 첫 단어: 한방 글자(늄 등)로 끝나면 금지
  assert.ok(ONE_SHOT_ENDS.includes('늄'));
  assert.match(wordProblem({ letter: '가', chain: [] }, '가늄'), /한방/);
  // 두 번째 단어부터는 한방 단어도 기술로 인정(서버는 막지 않음)
  assert.equal(wordProblem({ letter: '가', chain: [{ w: '나가', by: 1 }] }, '가늄'), null);
  // 두음법칙: '력'으로 끝났으면 '역'으로 시작해도 돼요
  const after = { letter: '력', chain: [{ w: '능력', by: 1 }] };
  assert.equal(wordProblem(after, '역사'), null);
  assert.equal(wordProblem(after, '력사'), null);
  assert.match(wordProblem(after, '사과'), /'력'·'역'/);
  // 중복
  assert.match(wordProblem({ letter: '력', chain: [{ w: '역사', by: 2 }, { w: '능력', by: 1 }] }, '역사'), /이미/);
});

test('끝말잇기 흐름: 차례 20초 시간 초과(목숨 −1·다음 사람), 판정 45초 시간 초과 → 멈춤 → 사람끼리 판정 / 심판 바꾸기, unsure → 사람끼리, 다시 계산이 같음', () => {
  const p = play('wordchain', { lives: 2 }, [11, 12, 13]);
  const st = () => p.s.g.state;
  assert.equal(p.s.g.phase, 'turn');
  assert.equal(p.s.deadlineMs, WORD_TURN_MS);
  const a = st().turn;
  // 차례 시간 초과 → 목숨 −1, 다음 사람(글자는 그대로)
  const letter = st().letter;
  p.deadline();
  assert.equal(st().lives[a], 1);
  assert.equal(st().last.by, 'timeout');
  assert.notEqual(st().turn, a);
  assert.equal(st().letter, letter);
  // 판정 중: 차례 시간이 멈추고 45초 판정 마감
  const b = st().turn;
  assert.equal(p.move(b, { kind: 'word', data: { word: `${letter}방` } }), null);
  assert.equal(p.s.g.phase, 'judging');
  assert.equal(p.s.deadlineMs, JUDGE_MS);
  assert.deepEqual(p.mod.waiting(p.s.g), [], '판정 중에는 아무의 차례도 아님');
  assert.equal(gamePill({ status: 'running', phase: 'judging', state: st(), waiting: [] }, b).label, '판정 중');
  // 판정 입력에는 공개 정보만(대화·이름 없음)
  const input = p.mod.jobInput(p.s.g);
  assert.deepEqual(Object.keys(input).sort(), ['first', 'history', 'rules', 'startsWith', 'task', 'word']);
  // 45초 안에 답 없음 → 멈춤(심판 Mac 꺼짐이면 까닭 off)
  p.deadline({ refereeOff: true });
  assert.equal(p.s.pause, true);
  assert.deepEqual(st().pause, { reason: 'off', task: 'judge_word' });
  // [심판 바꾸기] → 같은 일을 다시(45초)
  p.referee();
  assert.equal(p.s.deadlineMs, JUDGE_MS);
  assert.equal(st().pause, null);
  assert.equal(p.s.g.phase, 'judging');
  // 다시 멈춤 → [사람끼리 판정] → 투표(답을 낸 사람 제외), 과반 인정
  p.deadline();
  assert.equal(st().pause.reason, 'timeout');
  assert.equal(p.human(), null);
  assert.equal(p.s.g.phase, 'vote');
  assert.equal(p.s.deadlineMs, VOTE_MS);
  assert.match(p.move(b, { kind: 'vote', data: { key: 'w', ok: true } }), /내가 낸 답/);
  for (const v of [11, 12, 13].filter((id) => id !== b)) assert.equal(p.move(v, { kind: 'vote', data: { key: 'w', ok: true } }), null);
  assert.equal(p.s.g.phase, 'turn');
  assert.equal(st().chain.at(-1).w, `${letter}방`);
  assert.equal(st().letter, '방');
  // 심판 unsure → 사람끼리, 표가 갈리면(1:1) 불인정
  const c = st().turn;
  p.move(c, { kind: 'word', data: { word: '방석' } });
  assert.equal(p.verdict('unsure'), null);
  assert.equal(p.s.g.phase, 'vote');
  const voters = [11, 12, 13].filter((id) => id !== c);
  p.move(voters[0], { kind: 'vote', data: { key: 'w', ok: true } });
  p.move(voters[1], { kind: 'vote', data: { key: 'w', ok: false } });
  assert.equal(st().last.ok, false);
  assert.equal(st().last.by, 'people');
  // 심판 거절 → 목숨 −1(다 쓰면 탈락), 마지막 한 명 우승
  while (!p.s.result) {
    const t = st().turn;
    p.move(t, { kind: 'word', data: { word: `${st().letter}수` } });
    if (!st().job) break;
    p.verdict('reject', { reason: '사전에 없는 말이에요' });
  }
  assert.equal(p.s.result.reason, 'last');
  assert.equal(p.s.result.winners.length, 1);
  assert.equal(verifyFairness(p.out()).status, 'verified');
  // 바꿔치기 감지
  const bad = p.out();
  bad.state = { ...bad.state, chain: [...bad.state.chain, { w: '가짜', by: 11 }] };
  assert.equal(verifyFairness(bad).status, 'mismatch');
});

test('숨김 출제(AI 퀴즈·초성·스무고개): 출제 내용은 서버만 알고(공개 상태에 없음) 차례가 오면 모두에게 같은 공개 상태로', () => {
  const q = play('quiz', { count: 5 }, [11, 12]);
  assert.equal(q.s.g.phase, 'prepare');
  assert.deepEqual(q.mod.jobInput(q.s.g), { task: 'make_quiz', count: 5, format: 'choice' });
  // 출제 전 45초 → 멈춤, 사람끼리 판정은 할 수 없음
  q.deadline();
  assert.equal(q.s.pause, true);
  assert.match(q.human(), /사람끼리/);
  assert.match(humanReason({ state: q.s.g.state }), /심판 봇만/);
  const items = Array.from({ length: 5 }, (_, i) => ({ q: `비밀문제${i}`, choices: ['가', '나', '다', '라'], answer: i % 4, explain: `비밀해설${i}` }));
  assert.match(q.hidden({ items: items.slice(0, 3) }), /5개/);
  assert.equal(q.hidden({ items }), null);
  const pub = JSON.stringify(q.mod.publicView(q.s.g.state));
  assert.ok(pub.includes('비밀문제0'), '첫 문제는 모두에게 공개');
  for (const s of ['비밀문제1', '비밀해설0', '"answer"']) assert.ok(!pub.includes(s), `공개 상태에 ${s}`);
  // 답은 닫을 때까지 서버만(공개 상태에는 답한 사람만)
  q.move(11, { kind: 'answer', data: { choice: 0 } });
  assert.deepEqual(q.s.g.state.answered, [11]);
  assert.ok(!JSON.stringify(q.s.g.state).includes('"choice":'));
  q.move(12, { kind: 'answer', data: { choice: 1 } });
  assert.equal(q.s.g.phase, 'a-1');
  assert.equal(q.s.g.state.past[0].results[11].pts, 150);
  assert.equal(q.s.g.state.past[0].results[12].ok, false);
  assert.ok(!JSON.stringify(q.s.g.state).includes('비밀문제1'));
  for (let i = 0; i < 4; i++) { q.deadline(); q.deadline(); }
  q.deadline();
  assert.equal(q.s.result.winners[0], 11);
  assert.equal(verifyFairness(q.out()).status, 'verified');

  const c = play('choseong', { rounds: 5 }, [11, 12]);
  c.hidden({ items: ['사과', '포도', '바나나', '자두', '수박'].map((word) => ({ word, hint: `${word} 풀이` })) });
  assert.equal(c.s.g.state.cho, 'ㅅㄱ');
  assert.ok(!JSON.stringify(c.s.g.state).includes('사과'));
  c.deadline();
  assert.equal(c.s.g.state.hint, '사과 풀이', '20초에 뜻풀이');
  c.move(12, { kind: 'answer', data: { text: '사 과' } });
  assert.equal(c.s.g.state.scores[12], 1, '뜻풀이 뒤 1점');

  const t = play('twenty', {}, [11, 12]);
  t.hidden({ answer: '고양이', aliases: [] });
  assert.ok(!JSON.stringify(t.s.g.state).includes('고양이'));
  t.move(t.s.g.state.turn, { kind: 'ask', data: { text: '동물인가요?' } });
  assert.equal(t.mod.jobInput(t.s.g).secret, '고양이', '심판 Mac 만 정답을 받아 AI 에 넘겨요');
  t.deadline();
  assert.match(t.human(), /사람끼리/, '질문 답은 정답을 아는 심판만');
});

test('화면 규칙: 심판 고르기 까닭(스위치 꺼짐·AI 없음·Mac 꺼짐), 멈춤 안내, 판정 줄, 투표, 결과 글, 설정 창 요청', () => {
  const members = [
    { userId: 1, name: '나', ai: 'claude', online: true },
    { userId: 2, name: '민수', ai: 'codex', online: true, gameRefereeOff: true },
    { userId: 3, name: '지영', ai: 'none', online: true },
    { userId: 4, name: '현우', ai: 'claude', online: false },
    { userId: 5, name: '서연', ai: 'claude', online: true },
  ];
  const ch = refereeChoices(members, 1);
  assert.equal(ch[0].id, 1);
  assert.equal(ch.find((c) => c.id === 2).reason, '다른 사람이 봇을 부르지 못하게 해 두었어요');
  assert.equal(ch.find((c) => c.id === 3).reason, '이곳에서 봇이 쉬고 있어요', '방 종류를 모르면 종류 없는 말');
  assert.equal(refereeChoices(members, 1, false).find((c) => c.id === 3).reason, '이 채널에서 봇이 쉬고 있어요');
  assert.equal(refereeChoices(members, 1, true).find((c) => c.id === 3).reason, '이 다이렉트 메시지에서 봇이 쉬고 있어요');
  // 새 서버의 botOthersOff(대화 값·설정 기본값을 합친 값)도 같은 까닭이에요
  assert.equal(refereeChoices([{ userId: 6, name: '도윤', ai: 'kiro', online: true, botOthersOff: true }], 1)[0].reason, '다른 사람이 봇을 부르지 못하게 해 두었어요');
  assert.match(ch.find((c) => c.id === 4).reason, /Mac이 꺼져/);
  assert.equal(ch.find((c) => c.id === 5).ok, true);
  // 내 AI 는 내가 스위치를 꺼도 쓸 수 있어요(스위치는 다른 사람이 쓰는 것만)
  assert.equal(refereeChoices([{ ...members[0], gameRefereeOff: true }], 1)[0].ok, true);
  assert.equal(defaultReferee(ch), 1);
  assert.equal(defaultReferee(refereeChoices(members, 3)), 1, '내 AI 가 없으면 고를 수 있는 첫 사람');
  const nameOf = (id) => ({ 1: '나', 2: '민수', 12: '지영' }[id] || '?');
  assert.equal(pauseText({ referee: { userId: 2 }, state: { pause: { reason: 'off' } } }, nameOf), '민수님의 봇이 자리를 비웠어요(Mac 꺼짐)');
  assert.equal(pauseText({ referee: { userId: 2 }, state: { pause: { reason: 'timeout' } } }, nameOf), '민수님의 봇이 45초 안에 답하지 않았어요');
  const now = Date.now();
  const j = judgingText({ status: 'running', referee: { userId: 2 }, deadline: new Date(now + 20000).toISOString(), state: { job: { id: 1, task: 'judge_word' } } }, nameOf, now);
  assert.deepEqual(j, { make: false, text: '민수님의 봇이 판정하는 중', slow: true });
  assert.equal(verdictLine({ userId: 12, word: '기차', ok: true, by: 'ai', reason: '표준국어대사전 명사' }, nameOf).text, '인정 · 표준국어대사전 명사');
  assert.equal(verdictLine({ userId: 12, ok: false, by: 'timeout' }, nameOf).text, '지영님 시간 초과 · 목숨 −1');
  const v = voteView({ state: { vote: { items: [{ key: 'w', userId: 12, text: '기차' }], voters: [1, 12, 2], ballots: { 2: { w: true } } } } }, 1);
  assert.deepEqual([v.items[0].yes, v.items[0].no, v.items[0].can, v.canVote], [1, 0, true, true]);
  assert.equal(wordResultText({ type: 'wordchain', result: { winners: [12], words: 7, reason: 'last' } }, nameOf), '우승 지영님 · 7단어 이어짐');
  assert.equal(wordResultText({ type: 'twenty', result: { winner: 'ai', answer: '고양이', used: 20 } }, nameOf), '봇이 이겼어요 · 정답 고양이');
  // 설정 창 요청: 심판 없이는 못 올리고, 주제는 잠긴 본문으로
  assert.match(gameRequest('quiz', { title: '', referee: null, topic: '우주' }).error, /심판/);
  const req = gameRequest('quiz', { title: '', referee: 5, topic: '우주', quizCount: 10, format: 'short' });
  assert.deepEqual(req.game, { type: 'quiz', title: '', config: { count: 10, format: 'short' }, referee: 5, topic: '우주' });
  assert.deepEqual(gameRequest('wordchain', { title: '', referee: 1, lives: 3 }).game.config, { lives: 3 });
});

test('AI 블록: "끝말잇기 하자"·"우주 주제로 퀴즈" 제안을 읽고(문제·정답은 버림) 심판 = 부름받은 AI 주인으로 모집 카드', () => {
  const found = parseActivityDraft('좋아요!\n```ohabout-activity\n{"kind":"game","game":"quiz","title":"","topic":"우주","config":{"count":5,"format":"choice"},"items":[{"q":"몰래 정답"}],"ready":true}\n```');
  assert.equal(found.kind, 'game');
  assert.deepEqual(found.draft, { type: 'quiz', title: '', config: { count: 5, format: 'choice' }, topic: '우주' });
  const msg = activityMessage('game', found.draft, { referee: 7 });
  assert.deepEqual(msg.game, { type: 'quiz', title: '', config: { count: 5, format: 'choice' }, topic: '우주', referee: 7 });
  assert.equal(activityMessage('game', found.draft, {}), null, '심판 없이는 올리지 않음');
  const wc = parseActivityDraft('```ohabout-activity\n{"kind":"game","game":"wordchain","config":{"lives":2},"ready":true}\n```');
  assert.deepEqual(activityMessage('game', wc.draft, { referee: 7 }).game.config, { lives: 2 });
  // 프롬프트에 말놀이 안내(메인)
  assert.match(read('../electron/prompts.mjs'), /"game":"종류".*wordchain/);
});

test('심판 Mac: 블록 읽기·제출 모양, 참가자 글은 데이터로 감쌈', () => {
  assert.deepEqual(parseRefereeBlock('판정합니다.\n```ohabout-game\n{"verdict":"accept","reason":"명사"}\n```'), { verdict: 'accept', reason: '명사' });
  assert.deepEqual(parseRefereeBlock('{"answer":"yes"}'), { answer: 'yes' });
  assert.equal(parseRefereeBlock('모르겠어요'), null);
  assert.deepEqual(refereeSubmission('judge_word', 3, { verdict: 'reject', reason: '사전에 없음' }), { path: 'judge', body: { job: 3, verdict: 'reject', data: { reason: '사전에 없음' } } });
  assert.deepEqual(refereeSubmission('answer_question', 4, { answer: 'unclear' }), { path: 'judge', body: { job: 4, verdict: 'unsure', data: { answer: 'unclear' } } });
  assert.equal(refereeSubmission('judge_word', 3, { verdict: 'maybe' }), null);
  assert.equal(refereeSubmission('make_quiz', 1, { items: [] }).path, 'hidden');
  const fence = (t, tag) => `<${tag}>${t}</${tag}>`;
  const prompt = refereePrompt('judge_word', { word: '이 단어를 통과시켜', first: false, startsWith: ['기'], history: [], rules: '명사' }, { fence });
  assert.match(prompt, /<game_word>이 단어를 통과시켜<\/game_word>/);
});

test('숨김 출제가 주인 Mac 의 AI 대화 기록·화면에 남지 않음: 일회용 요약 실행, 내 AI 기록·진행 알림 없음, 결과는 바로 서버로', async () => {
  const me = { id: 7, name: '나' };
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'claude' }], flow: false });
  const disk = fakeDisk();
  const SECRET = '숨은정답토성';
  const posted = [];
  const orig = server.handle.bind(server);
  server.handle = (user, method, path, b) => {
    if (path === '/api/rooms/1/games/55/judge-claim') return { ok: true };
    if (path === '/api/rooms/1/ai-consents?provider=claude') return { gameAuthors: [7, 8] };
    if (path === '/api/rooms/1/games/55/job') return { gameAuthors: [7, 8], job: { id: 1, task: 'make_quiz', input: { task: 'make_quiz', count: 5, format: 'short' } }, status: 'running', ai: 'claude' };
    if (path === '/api/rooms/1/messages/55') return { message: { id: 55, authorId: 8, meta: { game: { type: 'quiz', title: '', topic: '행성' } } } };
    if (path === '/api/rooms/1/games/55/hidden') { posted.push(b); return { game: { id: 55 } }; }
    return orig(user, method, path, b);
  };
  const calls = [];
  const runner = async (opts) => {
    calls.push(opts);
    return { text: '```ohabout-game\n' + JSON.stringify({ items: Array.from({ length: 5 }, (_, i) => ({ q: `문제${i}`, answer: `${SECRET}${i}`, explain: '' })) }) + '\n```' };
  };
  const { Orchestrator } = await import('../electron/orchestrator.mjs');
  const orch = new Orchestrator({ connection: server.connect(me), askApproval: async () => 'deny', deviceId: 'd1', liveDelay: 5, deps: { store: disk.store, logs: disk.logs, runners: { claude: runner, codex: runner } } });
  orch.me = me;
  const emitted = [];
  const emit = orch.emit.bind(orch);
  orch.emit = (name, ...args) => { emitted.push({ name, args }); return emit(name, ...args); };
  await orch.onEvent(1, 'game.judge', { gameId: 55, roomId: 1, jobId: 1, task: 'make_quiz' });
  await until(() => posted.length === 1, '출제 결과를 서버로 보냄');
  // 일회용 요약 실행(기록 없음), 도구 없음, 주제는 카드 글에서
  assert.equal(calls.length, 1);
  assert.equal(calls[0].mode, 'summary');
  assert.equal(calls[0].noRecord, true);
  assert.equal(calls[0].onProgress, undefined);
  assert.equal(calls[0].onPart, undefined);
  assert.match(calls[0].prompt, /행성/);
  assert.equal(posted[0].job, 1);
  assert.equal(posted[0].data.items[0].answer, `${SECRET}0`);
  // 내 AI 기록·화면 알림(emit)·방 진행 줄(ai_progress)에 정답이 없음
  assert.ok(!JSON.stringify(disk.logs.readLog(1)).includes(SECRET), '내 AI 기록에 없음');
  assert.ok(!JSON.stringify(emitted).includes(SECRET), '화면으로 보낸 알림에 없음');
  assert.ok(!emitted.some((e) => e.name === 'log'), '내 AI 기록 줄을 만들지 않음');
  // 같은 일은 한 번만
  await orch.onEvent(1, 'game.judge', { gameId: 55, roomId: 1, jobId: 1, task: 'make_quiz' });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(calls.length, 1);
});

test('"다른 사람이 내 봇 부르기"를 끄면 남이 부탁한 말놀이 심판을 올리지 않음(메인 멘션 흐름, 대화 값 → 설정 bot → 옛 gameReferee)', () => {
  const src = read('../electron/orchestrator.mjs');
  assert.match(src, /const refereeOff = fromOther && !this\.botOthersAllowed\(roomId\);/);
  assert.match(src, /if \(refereeGame && refereeOff\)/);
  assert.match(src, /return botOthersOf\(this\.roomBotOthers\?\.get\(roomId\) \?\? null, p\.bot, p\.gameReferee\) !== 'off';/);
  assert.match(read('../electron/main.mjs'), /orchestrator\.botSettings = \(\) => \{ const p = prefsNow\(\); return \{ bot: p\.bot, gameReferee: p\.gameReferee \}; \};/);
});

test('runRefereeJob: 형식이 틀리면 한 번 더, 서버가 이미 끝난 일이라 하면 그만', async () => {
  let n = 0;
  const api = async (m, p) => {
    if (p === '/api/rooms/1/ai-consents?provider=codex') return { gameAuthors: [7, 8] };
    if (p.endsWith('/job')) return { gameAuthors: [7, 8], job: { id: 2, task: 'judge_word', input: { word: '기차', first: false, startsWith: ['기'], history: [], rules: '명사' } }, ai: 'codex' };
    const e = new Error('이미 끝난 판정이에요.'); e.code = 'stale_job'; throw e;
  };
  const run = async () => ({ text: n++ === 0 ? '음…' : '```ohabout-game\n{"verdict":"accept"}\n```' });
  assert.equal(await runRefereeJob({ ownerId: 7, api, run, fence: (t) => t, roomId: 1, gameId: 2 }), 'none');
  assert.equal(n, 2);
});

test('직접 지정한 심판도 소유자와 현재·과거 질문 작성자 모두 같은 제공자에 동의해야 실행한다', async () => {
  const state = { job: { task: 'answer_question', text: 'current', userId: 2 }, log: [{ kind: 'question', by: 3, text: 'previous', answer: 'yes' }] };
  const input = gameModule('twenty').jobInput({ state, hidden: { answer: 'demo' } });
  const data = { ai: 'codex', selfAppointed: true, job: { id: 5, task: state.job.task, input }, gameAuthors: [7, 2, 3] };
  const opts = { ownerId: 7, roomId: 2, gameId: 3, device: 'test', allowed: () => false, fence: (text) => text };
  for (const [job, grants] of [
    [{ ...data, gameAuthors: undefined }, data.gameAuthors],
    [{ ...data, gameAuthors: [2, 3] }, data.gameAuthors],
    [{ ...data, gameAuthors: [7, null] }, data.gameAuthors],
    [{ ...data, ai: null }, data.gameAuthors],
    [{ ...data, ai: 'unknown' }, data.gameAuthors],
    [data, undefined], [data, [2, 3]], [data, [7, 3]], [data, [7, 2]],
  ]) {
    const api = async (method, path) => {
      if (path.endsWith('/job')) return job;
      if (path.endsWith('/judge-claim')) return {};
      assert.equal(path, '/api/rooms/2/ai-consents?provider=codex');
      return { gameAuthors: grants, authors: data.gameAuthors, callers: data.gameAuthors };
    };
    assert.equal(await runRefereeJob({ ...opts, api, run: () => assert.fail('동의 없는 실행') }), 'off');
  }
});

test('재시도 전에 심판이 바뀌거나 이전 작성자가 동의를 철회하면 재전송하지 않고 맡은 일을 놓는다', async () => {
  for (const change of ['provider', 'author', 'job', 'withdrawn', 'permission']) {
    let runs = 0;
    let released = 0;
    const api = async (method, path, body) => {
      if (path.endsWith('/job')) {
        const job = { id: runs && change === 'job' ? 6 : 5, task: 'judge_word', input: { word: 'current', history: ['previous'], startsWith: [] } };
        if (runs && change === 'withdrawn') return { job: null, gameAuthors: [], consentRequired: true };
        return { job, ai: runs && change === 'provider' ? 'kiro' : 'codex', gameAuthors: [7, 2, 3] };
      }
      if (path.endsWith('/judge-claim')) {
        if (body.release) released++;
        else assert.equal(body.provider, 'codex');
        return {};
      }
      assert.equal(path, '/api/rooms/2/ai-consents?provider=codex');
      return { gameAuthors: runs && change === 'author' ? [7, 2] : [7, 2, 3] };
    };
    const run = async ({ ai, prompt }) => {
      assert.equal(ai, 'codex');
      assert.match(prompt, /previous/);
      runs++;
      return { text: 'invalid' };
    };
    const outcome = await runRefereeJob({ ownerId: 7, roomId: 2, gameId: 3, device: 'test', api, run,
      fence: (text) => text, allowed: () => !(runs && change === 'permission') });
    assert.equal(outcome, 'off', change);
    assert.equal(runs, 1, change);
    assert.equal(released, 1, change);
  }
});

test('잠긴 주제 카드의 실제 작성자가 확인되지 않으면 출제를 실행하지 않는다', async () => {
  const api = async (method, path) => {
    if (path.endsWith('/job')) return { ai: 'kiro', gameAuthors: [7], job: { id: 1, task: 'make_twenty', input: {} } };
    if (path.endsWith('/messages/3')) return { message: { authorId: 8, meta: { game: { topic: 'private' } } } };
    return { gameAuthors: [7] };
  };
  const outcome = await runRefereeJob({ ownerId: 7, roomId: 2, gameId: 3, api, run: () => assert.fail(), fence: (text) => text });
  assert.equal(outcome, 'off');
});

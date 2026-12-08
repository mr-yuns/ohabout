// 게임 규칙 모듈이 돌려주는 글자(이름·안내 문구·알약·글 한 줄·맵·고르기 창)를 한꺼번에 모아요.
// 한국어 값은 사전으로 옮기기 전의 원문(app/test/fixtures/gamesKoText.json)과 같아야 하고, 영어 값에는 한글이 없어야 해요.
// collect(dir): dir = 규칙 모듈 폴더의 주소(끝에 '/'). 키는 '종류.함수.경우', 값은 글자.
const ok = (v) => v;

export async function collect(dir) {
  const load = (f) => import(`${dir}${f}`).then((m) => m);
  const index = await load('index.mjs');
  const judge = await load('judge.mjs');
  const words = await load('liarWords.mjs');
  const maps = await load('marble/maps.mjs');
  const mods = {};
  for (const t of ['dice', 'wheel', 'lots', 'rps', 'marble', 'omok', 'wordchain', 'choseong', 'quiz', 'twenty', 'liar', 'mafia']) mods[t] = (await load(`${t}.mjs`)).default;
  const marbleMod = await load('marble.mjs');
  const wc = await load('wordchain.mjs');
  const out = {};
  const put = (k, fn) => { try { out[k] = ok(fn()); } catch (e) { out[k] = `THROW ${e.message}`; } };

  // ── 이름·글 한 줄
  for (const [type, mod] of Object.entries(mods)) {
    put(`${type}.name`, () => mod.name);
    put(`${type}.plain`, () => mod.plainText({ title: 'Title' }));
    put(`${type}.plainNoTitle`, () => mod.plainText({}));
    if (mod.openLabel !== undefined) put(`${type}.openLabel`, () => mod.openLabel);
  }
  put('wheel.plain.labels', () => mods.wheel.plainText({ title: 'T', labels: ['a', 'b'] }));
  put('quiz.plain.topic', () => mods.quiz.plainText({ topic: 'Space' }));
  put('choseong.plain.topic', () => mods.choseong.plainText({ topic: 'Space' }));
  put('twenty.plain.topic', () => mods.twenty.plainText({ topic: 'Space' }));
  put('marble.plain.labels', () => mods.marble.plainText({ title: 'T', labels: ['a', 'b'] }));
  put('marble.plain.many', () => mods.marble.plainText({ title: 'T', labels: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] }));
  for (const [type, c] of [['dice', { title: 'x' }], ['wordchain', {}], ['mafia', {}]]) put(`line.${type}`, () => index.gameLine({ type, ...c }));
  put('line.unknown', () => index.gameLine({ type: 'nope' }));
  put('gameText', () => index.gameText({ type: 'dice', title: 'x' }));
  put('gameName.unknown', () => index.gameName('nope'));
  put('gameName.ladder', () => index.gameName('ladder'));

  // ── 알약 글자(phaseLabel)
  const run = (state, phase = 'x') => ({ status: 'running', phase, state });
  put('dice.phase', () => mods.dice.phaseLabel(run({ round: 3 })));
  put('rps.phase', () => mods.rps.phaseLabel(run({ round: 2 })));
  put('wheel.phase', () => mods.wheel.phaseLabel(run({ rounds: [1, 2] })));
  put('omok.phase.undo', () => mods.omok.phaseLabel(run({ turn: 'b' }, 'undo')));
  put('omok.phase.white', () => mods.omok.phaseLabel(run({ turn: 'w' }, 'play')));
  put('omok.phase.black', () => mods.omok.phaseLabel(run({ turn: 'b' }, 'play')));
  put('wordchain.phase.vote', () => mods.wordchain.phaseLabel({ phase: 'vote' }));
  put('wordchain.phase.turn', () => mods.wordchain.phaseLabel({ phase: 'turn', state: { chain: [1, 2] } }));
  put('choseong.phase.prepare', () => mods.choseong.phaseLabel({ phase: 'prepare' }));
  put('choseong.phase.round', () => mods.choseong.phaseLabel({ phase: 'round-2', state: { round: 2, rounds: 5 } }));
  put('quiz.phase.prepare', () => mods.quiz.phaseLabel({ phase: 'prepare' }));
  put('quiz.phase.vote', () => mods.quiz.phaseLabel({ phase: 'vote-1' }));
  put('quiz.phase.q', () => mods.quiz.phaseLabel({ phase: 'q-2', state: { n: 2, count: 10 } }));
  put('twenty.phase.prepare', () => mods.twenty.phaseLabel({ phase: 'prepare' }));
  put('twenty.phase.vote', () => mods.twenty.phaseLabel({ phase: 'vote' }));
  put('twenty.phase.ask', () => mods.twenty.phaseLabel({ phase: 'ask', state: { left: 7 } }));
  put('mafia.phase.night', () => mods.mafia.phaseLabel({ phase: 'night-2', state: { n: 2 } }));
  put('mafia.phase.day', () => mods.mafia.phaseLabel({ phase: 'day-2', state: { n: 2 } }));
  put('mafia.phase.vote', () => mods.mafia.phaseLabel({ phase: 'vote-2', state: { n: 2 } }));
  put('mafia.phase.other', () => mods.mafia.phaseLabel({ phase: 'done', state: {} }));
  put('liar.phase.describe', () => mods.liar.phaseLabel({ phase: 'describe-1', state: { lines: [1], order: [1, 2, 3], rounds: 2 } }));
  for (const p of ['vote-1', 'vote-2', 'guess', 'judging', 'other']) put(`liar.phase.${p}`, () => mods.liar.phaseLabel({ phase: p, state: {} }));

  // ── 설정·내용 문제(configProblem·contentProblem)
  const many = (n, v = 'a') => Array(n).fill(v);
  const cfg = (type, label, c) => put(`${type}.config.${label}`, () => mods[type].configProblem(c));
  for (const type of ['dice', 'rps', 'omok', 'wordchain', 'choseong', 'quiz', 'liar', 'twenty', 'mafia', 'lots', 'wheel', 'marble']) cfg(type, 'array', type === 'lots' || type === 'wheel' || type === 'marble' ? null : []);
  cfg('dice', 'array', []);
  cfg('dice', 'target', { target: 'x' }); cfg('dice', 'count', { count: 9 }); cfg('dice', 'reroll', { reroll: 1 }); cfg('dice', 'now', { now: 1 });
  cfg('rps', 'target', { target: 'x' });
  cfg('wheel', 'count', { count: 99 }); cfg('wheel', 'anyone', { count: 3, anyone: 1 }); cfg('wheel', 'weights', { count: 3, weights: [1, 2, 99] });
  cfg('lots', 'wins', { wins: 0 }); cfg('lots', 'reveal', { wins: 1, reveal: 'x' });
  cfg('marble', 'count', { count: 99, map: 'grove' }); cfg('marble', 'map', { count: 3, map: 'zz' }); cfg('marble', 'rule', { count: 3, map: 'grove', rule: 'x' });
  cfg('marble', 'source', { count: 3, map: 'grove', source: 'x' }); cfg('marble', 'simVersion', { count: 3, map: 'grove', simVersion: -1 }); cfg('marble', 'mapVersion', { count: 3, map: 'grove', mapVersion: -1 });
  cfg('omok', 'opponent', { opponent: -1 });
  cfg('wordchain', 'lives', { lives: 9 }); cfg('choseong', 'rounds', { rounds: 7 }); cfg('quiz', 'count', { count: 7 }); cfg('quiz', 'format', { format: 'x' });
  cfg('liar', 'rounds', { rounds: 5 }); cfg('liar', 'category', { category: 'zz' });
  const content = (type, label, c) => put(`${type}.content.${label}`, () => mods[type].contentProblem(c));
  const longTitle = 'x'.repeat(61);
  for (const type of ['dice', 'wheel', 'lots', 'rps', 'marble', 'omok']) content(type, 'title', { title: longTitle });
  for (const type of ['quiz', 'choseong', 'twenty']) content(type, 'topic', { topic: 'x'.repeat(41) });
  content('wheel', 'count', { labels: ['a'] }); content('wheel', 'len', { labels: ['a', 'x'.repeat(21)] }); content('wheel', 'mismatch', { labels: ['a', 'b', 'c'], config: { count: 2 } });
  content('lots', 'prizes', { prizes: 'x' }); content('lots', 'prizeLen', { prizes: ['x'.repeat(21)] }); content('lots', 'prizeMany', { prizes: ['a', 'b'], config: { wins: 1 } });
  content('marble', 'count', { labels: ['a'] }); content('marble', 'len', { labels: ['a', 'x'.repeat(21)] }); content('marble', 'people', { labels: ['a', 'b'], people: [1] }); content('marble', 'mismatch', { labels: ['a', 'b', 'c'], config: { count: 2 } });

  // ── 행동 문제(moveProblem)
  const mv = (type, label, g, move, uid) => put(`${type}.move.${label}`, () => mods[type].moveProblem(g, move, uid));
  mv('dice', 'notNow', { phase: 'done', players: [1], state: { rolls: {} } }, { kind: 'roll' }, 1);
  mv('dice', 'kind', { phase: 'roll', players: [1], state: { rolls: {} } }, { kind: 'x' }, 1);
  mv('dice', 'notPlayer', { phase: 'roll', players: [1], state: { rolls: {} } }, { kind: 'roll' }, 2);
  mv('dice', 'tied', { phase: 'roll', players: [1, 2], state: { rolls: {}, tied: [1] } }, { kind: 'roll' }, 2);
  mv('dice', 'already', { phase: 'roll', players: [1], state: { rolls: { 1: { value: 1 } } } }, { kind: 'roll' }, 1);
  mv('wheel', 'notNow', { phase: 'done', config: {}, players: [1], state: { rounds: [] } }, { kind: 'spin' }, 1);
  mv('wheel', 'kind', { phase: 'spun', config: {}, players: [1], state: { rounds: [] } }, { kind: 'x' }, 1);
  mv('wheel', 'max', { phase: 'spun', config: {}, players: [1], state: { rounds: many(5) } }, { kind: 'spin' }, 1);
  mv('wheel', 'owner', { phase: 'spun', config: { anyone: false }, players: [1], state: { rounds: [] } }, { kind: 'spin' }, 2);
  mv('lots', 'notNow', { phase: 'done', players: [1], state: { picks: {} } }, { kind: 'draw' }, 1);
  mv('lots', 'kind', { phase: 'draw', players: [1], state: { picks: {} } }, { kind: 'x' }, 1);
  mv('lots', 'notPlayer', { phase: 'draw', players: [1], state: { picks: {} } }, { kind: 'draw' }, 2);
  mv('lots', 'already', { phase: 'draw', players: [1], state: { picks: { 1: 1 } } }, { kind: 'draw' }, 1);
  const rg = (over = {}) => ({ phase: 'throw-1', players: [1, 2], state: { alive: [1, 2], thrown: [] }, ...over });
  mv('rps', 'notNow', rg({ phase: 'done' }), { kind: 'throw' }, 1);
  mv('rps', 'kind', rg(), { kind: 'x' }, 1);
  mv('rps', 'hand', rg(), { kind: 'throw', data: { hand: 'x' } }, 1);
  mv('rps', 'out', rg({ state: { alive: [2], thrown: [] } }), { kind: 'throw', data: { hand: 'rock' } }, 1);
  mv('rps', 'notPlayer', rg(), { kind: 'throw', data: { hand: 'rock' } }, 9);
  mv('rps', 'already', rg({ state: { alive: [1, 2], thrown: [1] } }), { kind: 'throw', data: { hand: 'rock' } }, 1);
  mv('marble', 'any', {}, {}, 1);
  const og = (over = {}) => ({ phase: 'play', players: [1, 2], state: { black: 1, white: 2, turn: 'b', stones: [], undoUsed: { b: false, w: false }, undoable: null, ask: null }, ...over });
  mv('omok', 'notPlayer', og(), { kind: 'place' }, 9);
  mv('omok', 'notNow', og({ phase: 'done' }), { kind: 'place' }, 1);
  mv('omok', 'answerUndo', og({ phase: 'undo' }), { kind: 'place', data: { x: 1, y: 1 } }, 1);
  mv('omok', 'opp', og(), { kind: 'place', data: { x: 1, y: 1 } }, 2);
  mv('omok', 'inside', og(), { kind: 'place', data: { x: 99, y: 1 } }, 1);
  mv('omok', 'occupied', og({ state: { black: 1, white: 2, turn: 'b', stones: [[1, 1, 'w']], undoUsed: {}, undoable: null, ask: null } }), { kind: 'place', data: { x: 1, y: 1 } }, 1);
  mv('omok', 'undoAsked', og({ phase: 'undo' }), { kind: 'undo' }, 1);
  mv('omok', 'undoOnce', og({ state: { black: 1, white: 2, turn: 'b', stones: [], undoUsed: { b: true }, undoable: 'b', ask: null } }), { kind: 'undo' }, 1);
  mv('omok', 'undoOwn', og(), { kind: 'undo' }, 1);
  mv('omok', 'noUndo', og(), { kind: 'undo-answer' }, 1);
  mv('omok', 'asker', og({ phase: 'undo', state: { black: 1, white: 2, turn: 'b', stones: [], undoUsed: {}, undoable: 'b', ask: 'b' } }), { kind: 'undo-answer', data: { accept: true } }, 1);
  mv('omok', 'accept', og({ phase: 'undo', state: { black: 1, white: 2, turn: 'b', stones: [], undoUsed: {}, undoable: 'b', ask: 'w' } }), { kind: 'undo-answer', data: {} }, 1);
  mv('omok', 'kind', og(), { kind: 'x' }, 1);
  const vote = { items: [{ key: 'w', userId: 1, text: 'a' }], voters: [1, 2], ballots: {} };
  const wg = (over = {}) => ({ phase: 'turn', players: [1, 2], state: { alive: [1, 2], turn: 1, letter: '가', chain: [], vote: null }, ...over });
  mv('wordchain', 'notAlive', wg(), { kind: 'word' }, 9);
  mv('wordchain', 'voteNone', wg(), { kind: 'vote' }, 1);
  mv('wordchain', 'voteNotVoter', wg({ phase: 'vote', state: { alive: [1, 2], turn: 1, letter: '가', chain: [], vote } }), { kind: 'vote', data: { key: 'w', ok: true } }, 1);
  mv('wordchain', 'kind', wg(), { kind: 'x' }, 1);
  mv('wordchain', 'judging', wg({ phase: 'judging' }), { kind: 'word', data: { word: '가방' } }, 1);
  mv('wordchain', 'turn', wg(), { kind: 'word', data: { word: '가방' } }, 2);
  const wp = (label, raw, st = {}) => put(`wordchain.word.${label}`, () => wc.wordProblem({ letter: '가', chain: [], ...st }, raw));
  wp('empty', ''); wp('hangul', 'abc'); wp('short', '가'); wp('long', '가'.repeat(16)); wp('starts', '나무'); wp('used', '가방', { chain: [{ w: '가방' }] }); wp('oneShot', '가늄'); wp('ok', '가방');
  wp('startsDueum', '여자', { letter: '려' });
  const cg = (over = {}) => ({ phase: 'round-1', players: [1, 2], state: { round: 1 }, ...over });
  mv('choseong', 'notPlayer', cg(), { kind: 'answer' }, 9); mv('choseong', 'kind', cg(), { kind: 'x' }, 1); mv('choseong', 'notNow', cg({ phase: 'prepare' }), { kind: 'answer' }, 1); mv('choseong', 'empty', cg(), { kind: 'answer', data: {} }, 1);
  const qg = (over = {}) => ({ phase: 'q-1', players: [1, 2], state: { answered: [], format: 'choice', vote: null }, ...over });
  mv('quiz', 'notPlayer', qg(), { kind: 'answer' }, 9); mv('quiz', 'voteNone', qg(), { kind: 'vote' }, 1); mv('quiz', 'kind', qg(), { kind: 'x' }, 1); mv('quiz', 'notNow', qg({ phase: 'prepare' }), { kind: 'answer' }, 1);
  mv('quiz', 'answered', qg({ state: { answered: [1], format: 'choice' } }), { kind: 'answer' }, 1); mv('quiz', 'choice', qg(), { kind: 'answer', data: { choice: 9 } }, 1);
  mv('quiz', 'text', qg({ state: { answered: [], format: 'text' } }), { kind: 'answer', data: {} }, 1);
  const tg = (over = {}) => ({ phase: 'ask', players: [1, 2], state: { turn: 1, vote: null }, ...over });
  mv('twenty', 'notPlayer', tg(), { kind: 'ask' }, 9); mv('twenty', 'voteNone', tg(), { kind: 'vote' }, 1); mv('twenty', 'kind', tg(), { kind: 'x' }, 1);
  mv('twenty', 'prepare', tg({ phase: 'prepare' }), { kind: 'ask' }, 1); mv('twenty', 'waiting', tg({ phase: 'judging' }), { kind: 'ask' }, 1); mv('twenty', 'turn', tg(), { kind: 'ask' }, 2);
  mv('twenty', 'askEmpty', tg(), { kind: 'ask', data: {} }, 1); mv('twenty', 'guessEmpty', tg(), { kind: 'guess', data: {} }, 1);
  const lg = (over = {}) => ({ phase: 'describe-1', players: [1, 2, 3], state: { turn: 1, liar: 2, vote: { candidates: [1] } }, ...over });
  mv('liar', 'notPlayer', lg(), { kind: 'describe' }, 9); mv('liar', 'notTimeDescribe', lg({ phase: 'vote-1' }), { kind: 'describe' }, 1); mv('liar', 'turn', lg(), { kind: 'describe' }, 2);
  mv('liar', 'enterLine', lg(), { kind: 'describe', data: {} }, 1); mv('liar', 'notTimeVote', lg(), { kind: 'vote' }, 1);
  mv('liar', 'pick', lg({ phase: 'vote-1' }), { kind: 'vote', data: { target: 9 } }, 1); mv('liar', 'self', lg({ phase: 'vote-1' }), { kind: 'vote', data: { target: 1 } }, 1);
  mv('liar', 'tied', lg({ phase: 'vote-1' }), { kind: 'vote', data: { target: 3 } }, 1);
  mv('liar', 'notTimeGuess', lg(), { kind: 'guess' }, 1); mv('liar', 'onlyLiar', lg({ phase: 'guess' }), { kind: 'guess' }, 1); mv('liar', 'enterWord', lg({ phase: 'guess' }), { kind: 'guess', data: {} }, 2); mv('liar', 'kind', lg(), { kind: 'x' }, 1);
  const mg = (phase, hidden, over = {}) => ({ phase, players: [1, 2, 3, 4, 5], state: { alive: [1, 2, 3, 4, 5], skip: [], ...over }, hidden: { roles: { 1: 'mafia', 2: 'mafia', 3: 'police', 4: 'doctor', 5: 'citizen' }, protect: 4, ...hidden } });
  mv('mafia', 'notPlayer', mg('night-1'), { kind: 'night' }, 9); mv('mafia', 'dead', mg('night-1', {}, { alive: [1, 2, 3, 4] }), { kind: 'night' }, 5);
  mv('mafia', 'notNight', mg('day-1'), { kind: 'night', data: { target: 1 } }, 1); mv('mafia', 'wait', mg('night-1'), { kind: 'night', data: { target: 1 } }, 5);
  mv('mafia', 'notAlive', mg('night-1'), { kind: 'night', data: { target: 9 } }, 1); mv('mafia', 'mates', mg('night-1'), { kind: 'night', data: { target: 2 } }, 1);
  mv('mafia', 'selfCheck', mg('night-1'), { kind: 'night', data: { target: 3 } }, 3); mv('mafia', 'protect', mg('night-1'), { kind: 'night', data: { target: 4 } }, 4);
  mv('mafia', 'skipDone', mg('day-1', {}, { skip: [1] }), { kind: 'skip' }, 1); mv('mafia', 'skipNotDay', mg('night-1'), { kind: 'skip' }, 1);
  mv('mafia', 'notTimeVote', mg('day-1'), { kind: 'vote', data: { target: 1 } }, 1); mv('mafia', 'voteAlive', mg('vote-1'), { kind: 'vote', data: { target: 9 } }, 1); mv('mafia', 'voteSelf', mg('vote-1'), { kind: 'vote', data: { target: 1 } }, 1);
  mv('mafia', 'kind', mg('night-1'), { kind: 'x' }, 1);

  // ── 심판 문제(verdictProblem·hiddenProblem·humanProblem·voteProblem)
  const job = (task, over = {}) => ({ id: 1, task, ...over });
  put('judge.verdict.done', () => judge.verdictProblem({ job: null }, { job: 1 }));
  put('judge.verdict.make', () => judge.verdictProblem({ job: job('make_quiz') }, { job: 1, verdict: 'accept' }));
  put('judge.verdict.bad', () => judge.verdictProblem({ job: job('judge_word') }, { job: 1, verdict: 'x' }));
  put('judge.vote.none', () => judge.voteProblem(null, 1, {}));
  put('judge.vote.voter', () => judge.voteProblem(vote, 9, {}));
  put('judge.vote.item', () => judge.voteProblem(vote, 2, { key: 'zz' }));
  put('judge.vote.own', () => judge.voteProblem(vote, 1, { key: 'w' }));
  put('judge.vote.ok', () => judge.voteProblem(vote, 2, { key: 'w' }));
  put('wordchain.verdict', () => mods.wordchain.verdictProblem({ state: { job: null } }, { job: 1 }));
  put('quiz.verdict', () => mods.quiz.verdictProblem({ state: { job: null } }, { job: 1 }));
  put('liar.verdict', () => mods.liar.verdictProblem({ state: { job: null } }, { job: 1 }));
  put('mafia.verdict.done', () => mods.mafia.verdictProblem({ state: { job: null } }, { job: 1 }));
  put('mafia.verdict.say', () => mods.mafia.verdictProblem({ state: { job: job('host_line') } }, { job: 1, verdict: 'accept', data: {} }));
  put('twenty.verdict.done', () => mods.twenty.verdictProblem({ state: { job: null } }, { job: 1 }));
  put('twenty.verdict.enum', () => mods.twenty.verdictProblem({ state: { job: job('answer_question') } }, { job: 1, verdict: 'accept', data: { answer: 'x' } }));
  const hp = (type, label, g, data) => put(`${type}.hidden.${label}`, () => mods[type].hiddenProblem(g, data));
  hp('choseong', 'notTime', { phase: 'x', state: {} }, {}); hp('choseong', 'needed', { phase: 'prepare', state: { job: {}, rounds: 5 } }, { items: [] });
  hp('choseong', 'big', { phase: 'prepare', state: { job: {}, rounds: 1 } }, { items: [{ word: 'x'.repeat(30000) }] });
  hp('choseong', 'hangul', { phase: 'prepare', state: { job: {}, rounds: 1 } }, { items: [{ word: 'abc' }] }); hp('choseong', 'dup', { phase: 'prepare', state: { job: {}, rounds: 2 } }, { items: [{ word: '가방' }, { word: '가방' }] });
  hp('quiz', 'notTime', { phase: 'x', state: {} }, {}); hp('quiz', 'needed', { phase: 'prepare', state: { job: {}, count: 5 } }, { items: [] });
  hp('quiz', 'big', { phase: 'prepare', state: { job: {}, count: 1 } }, { items: [{ q: 'x'.repeat(30000) }] }); hp('quiz', 'qEmpty', { phase: 'prepare', state: { job: {}, count: 1 } }, { items: [{ q: '' }] });
  hp('quiz', 'choices', { phase: 'prepare', state: { job: {}, count: 1, format: 'choice' } }, { items: [{ q: 'q', choices: ['a'] }] });
  hp('quiz', 'index', { phase: 'prepare', state: { job: {}, count: 1, format: 'choice' } }, { items: [{ q: 'q', choices: ['a', 'b', 'c', 'd'], answer: 9 }] });
  hp('quiz', 'ansEmpty', { phase: 'prepare', state: { job: {}, count: 1, format: 'text' } }, { items: [{ q: 'q', answer: '' }] });
  hp('twenty', 'notTime', { phase: 'x', state: {} }, {}); hp('twenty', 'big', { phase: 'prepare', state: { job: {} } }, { answer: 'x'.repeat(30000) });
  hp('twenty', 'ansEmpty', { phase: 'prepare', state: { job: {} } }, { answer: '' }); hp('twenty', 'aliases', { phase: 'prepare', state: { job: {} } }, { answer: 'a', aliases: many(9) });
  const hu = (type, label, g) => put(`${type}.human.${label}`, () => mods[type].humanProblem(g));
  hu('wordchain', 'no', { phase: 'turn', state: {} }); hu('choseong', 'no', {}); hu('quiz', 'prepare', { phase: 'prepare', state: {} }); hu('quiz', 'no', { phase: 'q-1', state: {} });
  hu('twenty', 'no', { phase: 'ask', state: {} }); hu('liar', 'no', {}); hu('mafia', 'no', {});

  // ── 틀(index): gameProblem·고르기 창·알약·공정성
  const gp = (label, g) => put(`index.problem.${label}`, () => index.gameProblem(g));
  gp('notObject', null); gp('unknown', { type: 'nope' }); gp('title', { type: 'dice', title: longTitle });
  gp('players', { type: 'omok', players: [1] }); gp('playersBad', { type: 'dice', players: ['x'] }); gp('range', { type: 'dice', players: many(11, 1).map((_, i) => i + 1) });
  gp('rangeLots', { type: 'lots', config: { wins: 1 }, players: [1] });
  gp('referee', { type: 'dice', referee: -1 }); gp('noReferee', { type: 'dice', referee: 5 }); gp('required', { type: 'wordchain' }); gp('ok', { type: 'dice' });
  put('index.catalog.soon', () => index.catalogState({ ready: false }).reason);
  put('index.catalog.dm', () => index.catalogState({ ready: true }, { dm: true }).reason);
  put('index.catalog.full', () => index.catalogState({ ready: true }, { live: 3 }).reason);
  for (const g of index.GAME_GROUPS) put(`index.group.${g.id}`, () => g.label);
  for (const e of index.GAME_CATALOG) { put(`index.entry.${e.type}.name`, () => e.name); put(`index.entry.${e.type}.people`, () => e.people); put(`index.entry.${e.type}.time`, () => e.time); }
  const pill = (label, game, me) => put(`index.pill.${label}`, () => index.gamePill(game, me).label);
  pill('none', null); pill('open', { type: 'dice', status: 'open', players: [1], max: 4 }); pill('openOmok', { type: 'omok', status: 'open' }); pill('openMarble', { type: 'marble', status: 'open' });
  pill('paused', { type: 'dice', status: 'paused' }); pill('ended', { type: 'dice', status: 'ended' }); pill('cancelled', { type: 'dice', status: 'cancelled' });
  pill('make', { type: 'quiz', status: 'running', state: { job: { task: 'make_quiz' } } }); pill('judge', { type: 'quiz', status: 'running', state: { job: { task: 'judge_word' } } });
  pill('judging', { type: 'quiz', status: 'running', phase: 'judging', state: {} }); pill('turn', { type: 'dice', status: 'running', waiting: [1], state: {} }, 1);
  pill('running', { type: 'unknown', status: 'running', state: {} }); pill('round', { type: 'dice', status: 'running', state: { round: 2 } });
  pill('own', { type: 'dice', status: 'running', phaseLabel: 'X', state: {} });
  const fair = (label, game) => put(`index.fair.${label}`, () => index.verifyFairness(game).reason);
  fair('promised', {}); fair('seed', { seed: 'a'.repeat(64), seedHash: 'b' }); fair('unavailable', { seed: 'a'.repeat(64), seedHash: index.seedHashOf('a'.repeat(64)) });
  fair('failed', { seed: 'a'.repeat(64), seedHash: index.seedHashOf('a'.repeat(64)), startedAt: 1, type: 'nope' });
  put('index.fair.verified', () => {
    const seed = 'a'.repeat(64);
    const game = { id: 1, type: 'wheel', seed, salt: '', seedHash: index.seedHashOf(seed), startedAt: 1, config: { count: 3, anyone: true }, startPlayers: [1], moves: [] };
    const re = index.replayGame(game);
    return index.verifyFairness({ ...game, state: re.state, result: re.result }).reason;
  });
  put('index.fair.mismatch', () => {
    const seed = 'a'.repeat(64);
    const game = { id: 1, type: 'wheel', seed, salt: '', seedHash: index.seedHashOf(seed), startedAt: 1, config: { count: 3, anyone: true }, startPlayers: [1], moves: [], state: {}, result: null };
    return index.verifyFairness(game).reason;
  });

  // ── 구슬 경주 맵·규칙, 라이어 주제
  for (const m of maps.MAPS) {
    put(`map.${m.id}.name`, () => m.name); put(`map.${m.id}.short`, () => m.short); put(`map.${m.id}.tagline`, () => m.tagline); put(`map.${m.id}.parts`, () => m.parts.join('|'));
    put(`map.${m.id}.labels`, () => maps.getMap(m.id).world.labels.map((l) => l.text).join('|'));
  }
  for (const r of ['first', 'last', 'all']) put(`rule.${r}`, () => marbleMod.MARBLE_RULE_NAMES[r]);
  for (const c of words.LIAR_CATEGORIES) put(`topic.${c.id}`, () => c.name);
  return out;
}

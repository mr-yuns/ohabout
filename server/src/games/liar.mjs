// 라이어 게임(숨은 역할 D 묶음) 규칙 모듈(design.md 5.1, arch.md 5절, 사용자 확정: 제시어는 서버 단어장).
// - 3~8명. [시작] 하면 서버가 씨앗으로 설명 순서·라이어 한 명·주제(설정이 '아무거나'면)·제시어를 뽑아요.
//   라이어에게는 "라이어예요"만, 나머지에게는 제시어를 각자의 비밀 칸(game_secrets 'card')으로만 보내요.
//   누가 라이어인지와 제시어는 서버만 아는 칸(hidden)에 두고, 공개 상태(publicView)·이벤트·알림·진행자 AI 입력에는 넣지 않아요. 끝나면 모두 공개해요.
// - 차례대로 한 줄 설명(30초) 1~2바퀴 → 지목 투표(60초, 최다 득표, 동점이면 동점자 가운데 한 번 더, 또 동점이면 라이어 승)
//   → 라이어가 지목되면 제시어 맞히기(30초) → 공개.
//   정답 맞히기: 서버가 먼저 같은 말인지 봐요(띄어쓰기·문장 부호 무시, 단어장의 다른 이름 포함). 다르면 심판 AI 가 있으면 같은 뜻인지 판정(45초),
//   없거나 답하지 않거나 애매하면 글자가 다른 답은 틀린 것으로 봐요(시민이 판정하면 이해가 걸려 사람끼리 판정은 하지 않아요).
//   지목된 라이어가 심판 AI 의 주인이면(config.referee, 서버가 적음) AI 판정을 부르지 않고 서버의 같은 말 비교만으로 정해요(자기 판정을 하지 않게).
// - 점수: 라이어 못 찾음 = 라이어 승 · 찾았는데 제시어 맞힘 = 라이어 승 · 찾고 못 맞힘 = 시민 승.
// - 예외: 설명 시간 초과 = "(설명 안 함)"으로 넘김. 라이어가 나가면 시민 승, 시민이 나가 3명 미만이면 무효로 끝.
// 공개 상태: { category, order, turn, round, rounds, lines: [{ by, text } | { by, skip: true }], vote: { round, candidates|null, ballots: { [voter]: target } } | null,
//            accused, liar(지목된 라이어: 맞히기 단계부터), guess, job, jobs, reveal(끝: { liar, word }) }
// 서버만 아는 내용(hidden): { liar, word, aliases }   본인 몫(secrets.card): { liar: true, category } | { liar: false, category, word }
// 결과: { winner: 'liar'|'citizens'|null, reason, liar, word, category, accused?, guess?, by?('server'|'ai') }
// 이 파일의 사본이 server/src/games/·server/test/support/games/ 에 있어요. 고치면 함께 맞춰요.
import { t } from '../i18n/index.mjs';
import { JUDGE_MS, newJob, oneLine, sameAnswer, verdictProblem as jobProblem } from './judge.mjs';
import { LIAR_CATEGORIES, liarCategory, liarCategoryKo, liarWordAt } from './liarWords.mjs';

export const LIAR_DESCRIBE_MS = 30000;
export const LIAR_VOTE_MS = 60000;
export const LIAR_GUESS_MS = 30000;
export const LIAR_LINE_MAX = 60;
export const LIAR_MIN = 3;

// 설명 차례마다 단계 이름이 바뀌어 차례 번호(turnSeq)가 올라요(지난 차례에 보낸 설명이 다음 차례에 들어가지 않게)
const describeStep = (st) => ({ phase: `describe-${st.lines.length + 1}`, state: { ...st, vote: null }, deadlineMs: LIAR_DESCRIBE_MS });
const voteStep = (st, round, candidates = null) => ({ phase: `vote-${round}`, state: { ...st, turn: null, vote: { round, candidates, ballots: {} } }, deadlineMs: LIAR_VOTE_MS });

function finish(g, st, winner, reason, extra = {}) {
  const h = g.hidden || {};
  const reveal = { liar: h.liar ?? null, word: h.word ?? '' };
  return {
    phase: 'done', state: { ...st, turn: null, vote: null, job: null, reveal },
    result: { winner, reason, liar: reveal.liar, word: reveal.word, category: st.category, ...extra },
  };
}
/** 다음 설명 차례: order 를 이어 돌다가 끝에 닿으면 바퀴가 바뀌어요. 다 돌았으면 null */
function nextTurn(st, players, from) {
  const order = st.order;
  let round = st.round;
  let i = order.indexOf(from);
  for (let k = 0; k < order.length * 2; k++) {
    i++;
    if (i >= order.length) { i = 0; round++; if (round > st.rounds) return null; }
    if (players.includes(order[i])) return { turn: order[i], round };
  }
  return null;
}
function afterLine(g, st, line) {
  const next = { ...st, lines: [...st.lines, line] };
  const t = nextTurn(next, g.players, line.by);
  return t ? describeStep({ ...next, turn: t.turn, round: t.round }) : voteStep(next, 1);
}
/** 표를 세요: 득표가 가장 많은 사람 하나면 지목, 동점이면 첫 투표는 동점자끼리 다시, 두 번째는 라이어 승 */
function tally(g, st) {
  const counts = new Map();
  for (const target of Object.values(st.vote.ballots)) if (g.players.includes(target)) counts.set(target, (counts.get(target) || 0) + 1);
  if (!counts.size) return finish(g, st, 'liar', 'novote');
  const max = Math.max(...counts.values());
  const top = [...counts.keys()].filter((id) => counts.get(id) === max).sort((a, b) => a - b);
  const votes = { round: st.vote.round, counts: Object.fromEntries([...counts].map(([k, v]) => [String(k), v])) };
  const next = { ...st, votes: [...(st.votes || []), votes] };
  if (top.length > 1) return st.vote.round === 1 ? voteStep(next, 2, top) : finish(g, { ...next, vote: null }, 'liar', 'tie');
  const accused = top[0];
  if (accused !== g.hidden?.liar) return finish(g, { ...next, accused }, 'liar', 'wrong', { accused });
  return { phase: 'guess', state: { ...next, vote: null, accused, liar: accused }, deadlineMs: LIAR_GUESS_MS };
}
const allVoted = (g, vote) => g.players.every((id) => vote.ballots[String(id)] != null);
const matches = (h, text) => !!h && [h.word, ...(h.aliases || [])].some((w) => sameAnswer(w, text));

export default {
  type: 'liar',
  get name() { return t('games.names.liar'); },
  emoji: '🕵️',
  minPlayers: LIAR_MIN,
  maxPlayers: 8,
  dmOk: false,
  referee: 'optional', // 심판 AI(고르기): 라이어의 답이 단어장과 글자가 다를 때 같은 뜻인지만 판정해요. 없으면 같은 말만 인정
  simultaneous: true, // 투표는 모두 한꺼번에(설명 차례는 단계 이름이 차례마다 바뀌어 차례 번호가 올라요)
  turnMs: LIAR_DESCRIBE_MS,
  turnMsOf: (game) => {
    const p = String(game?.phase || '');
    return p.startsWith('vote-') ? LIAR_VOTE_MS : p === 'guess' ? LIAR_GUESS_MS : p === 'judging' ? JUDGE_MS : LIAR_DESCRIBE_MS;
  },
  phaseLabel: (game) => {
    const p = String(game?.phase || '');
    const st = game?.state || {};
    if (p.startsWith('describe-')) return t('games.pill.describe', { a: (st.lines?.length || 0) + 1, b: (st.order?.length || 0) * (st.rounds || 1) });
    if (p === 'vote-1') return t('games.pill.voteOne');
    if (p === 'vote-2') return t('games.pill.voteTwo');
    if (p === 'guess') return t('games.pill.guess');
    if (p === 'judging') return t('games.pill.judging');
    return t('games.pill.running');
  },

  configProblem(config, tr = t) {
    if (config == null) return null;
    if (typeof config !== 'object' || Array.isArray(config)) return tr('games.problem.common.settings', { name: tr('games.names.liar') });
    if (config.rounds !== undefined && ![1, 2].includes(config.rounds)) return tr('games.problem.liar.rounds');
    if (config.category !== undefined && config.category !== 'any' && !liarCategory(config.category)) return tr('games.problem.liar.topic');
    return null;
  },
  // ai: 심판 AI 가 있는지, referee: 심판 AI 주인의 번호(둘 다 서버가 심판을 보고 정해요, games.js checkCreate. 라이어 판은 멈추지 않아 심판이 바뀌지 않아요)
  cleanConfig: (config) => ({
    rounds: config?.rounds === 2 ? 2 : 1, category: liarCategory(config?.category) ? config.category : 'any', ai: config?.ai === true,
    ...(Number.isSafeInteger(config?.referee) && config.referee > 0 ? { referee: config.referee } : {}),
  }),

  initial({ config, players, rand }) {
    const order = rand.shuffle('order', players);
    const liar = players[rand.int('liar', players.length)];
    const cat = config.category === 'any' ? LIAR_CATEGORIES[rand.int('category', LIAR_CATEGORIES.length)] : liarCategory(config.category);
    const { word, aliases } = liarWordAt(cat, rand.int('word', cat.words.length));
    const secrets = Object.fromEntries(players.map((id) => [String(id), { card: id === liar ? { liar: true, category: cat.id } : { liar: false, category: cat.id, word } }]));
    const st = { category: cat.id, order, turn: order[0], round: 1, rounds: config.rounds || 1, lines: [], vote: null, votes: [], accused: null, liar: null, guess: null, job: null };
    return { ...describeStep(st), hidden: { liar, word, aliases }, secrets };
  },
  waiting(g) {
    const p = String(g.phase || '');
    const st = g.state;
    if (p.startsWith('describe-')) return [st.turn].filter((id) => g.players.includes(id));
    if (p.startsWith('vote-')) return g.players.filter((id) => st.vote?.ballots[String(id)] == null);
    if (p === 'guess') return [st.liar].filter((id) => g.players.includes(id));
    return [];
  },
  moveProblem(g, move, userId, tr = t) {
    const st = g.state;
    const p = String(g.phase || '');
    if (!g.players.includes(userId)) return tr('games.problem.common.playersOnly');
    if (move?.kind === 'describe') {
      if (!p.startsWith('describe-')) return tr('games.problem.liar.notTimeDescribe');
      if (st.turn !== userId) return tr('games.problem.common.notYourTurn');
      if (!oneLine(move.data?.text, LIAR_LINE_MAX)) return tr('games.problem.liar.enterLine');
      return null;
    }
    if (move?.kind === 'vote') {
      if (!p.startsWith('vote-')) return tr('games.problem.common.notTimeVote');
      const target = move.data?.target;
      if (!Number.isSafeInteger(target) || !g.players.includes(target)) return tr('games.problem.liar.pickPerson');
      if (target === userId) return tr('games.problem.common.dontPickSelf');
      if (st.vote.candidates && !st.vote.candidates.includes(target)) return tr('games.problem.liar.tiedOnly');
      return null;
    }
    if (move?.kind === 'guess') {
      if (p !== 'guess') return tr('games.problem.liar.notTimeGuess');
      if (st.liar !== userId) return tr('games.problem.liar.onlyLiar');
      if (!oneLine(move.data?.text, 30)) return tr('games.problem.liar.enterWord');
      return null;
    }
    return tr('games.problem.common.badAction');
  },
  apply(g, move, userId) {
    const st = g.state;
    if (move.kind === 'describe') return afterLine(g, st, { by: userId, text: oneLine(move.data.text, LIAR_LINE_MAX) });
    if (move.kind === 'vote') {
      const vote = { ...st.vote, ballots: { ...st.vote.ballots, [String(userId)]: move.data.target } };
      const next = { ...st, vote };
      return allVoted(g, vote) ? tally(g, next) : { state: next, keepDeadline: true };
    }
    const guess = oneLine(move.data.text, 30);
    const next = { ...st, guess };
    if (matches(g.hidden, guess)) return finish(g, next, 'liar', 'guessed', { accused: st.liar, guess, by: 'server' });
    // 지목된 라이어가 심판 AI 주인이면 자기 답을 자기 AI 가 판정하게 되므로 부르지 않아요(서버의 같은 말 비교만).
    if (g.config.ai && g.config.referee !== userId) {
      const job = newJob(st, 'judge_liar', { userId, text: guess });
      return { phase: 'judging', state: { ...next, ...job }, deadlineMs: JUDGE_MS };
    }
    return finish(g, next, 'citizens', 'missed', { accused: st.liar, guess, ...(g.config.ai ? { by: 'server' } : {}) });
  },
  onDeadline(g) {
    const st = g.state;
    const p = String(g.phase || '');
    if (p.startsWith('describe-')) return afterLine(g, st, { by: st.turn, skip: true });
    if (p.startsWith('vote-')) return tally(g, st);
    if (p === 'guess') return finish(g, st, 'citizens', 'noguess', { accused: st.liar });
    // 심판 AI 가 45초 안에 답하지 않음(또는 Mac 꺼짐): 글자가 다른 답은 틀린 것으로 봐요
    if (p === 'judging') return finish(g, { ...st, job: null }, 'citizens', 'missed', { accused: st.liar, guess: st.guess, by: 'timeout' });
    return {};
  },
  onLeave(g, userId) {
    const st = g.state;
    const players = g.players.filter((id) => id !== userId);
    if (userId === g.hidden?.liar) return finish({ ...g, players }, st, 'citizens', 'liar_left');
    if (players.length < LIAR_MIN) return finish({ ...g, players }, st, null, 'void');
    const p = String(g.phase || '');
    const gg = { ...g, players };
    if (p.startsWith('describe-') && st.turn === userId) {
      const t = nextTurn(st, players, userId);
      return t ? describeStep({ ...st, turn: t.turn, round: t.round }) : voteStep(st, 1);
    }
    if (p.startsWith('vote-')) {
      // 나간 사람의 표와 나간 사람에게 던진 표를 지워요(그 표를 던진 사람은 다시 골라요)
      const ballots = Object.fromEntries(Object.entries(st.vote.ballots).filter(([voter, target]) => Number(voter) !== userId && target !== userId));
      const candidates = st.vote.candidates ? st.vote.candidates.filter((id) => id !== userId) : null;
      const vote = { ...st.vote, ballots, candidates: candidates && candidates.length > 1 ? candidates : null };
      const next = { ...st, vote };
      return allVoted(gg, vote) ? tally(gg, next) : { state: next, keepDeadline: true };
    }
    return { state: st, keepDeadline: true };
  },
  // 심판 AI: 라이어의 답이 제시어와 같은 뜻인지(이때는 이미 공개 직전이라 제시어를 넘겨요). 사람 이름·대화는 넣지 않아요.
  jobInput(g) {
    const st = g.state;
    if (st.job?.task !== 'judge_liar') return null;
    return { task: 'judge_liar', category: liarCategoryKo(st.category), word: g.hidden?.word || '', aliases: g.hidden?.aliases || [], guess: st.job.text };
  },
  verdictProblem: (g, ev, tr = t) => jobProblem(g.state, ev, tr),
  onVerdict(g, ev) {
    const st = { ...g.state, job: null };
    if (ev.verdict === 'accept') return finish(g, st, 'liar', 'guessed', { accused: st.liar, guess: st.guess, by: 'ai' });
    return finish(g, st, 'citizens', 'missed', { accused: st.liar, guess: st.guess, by: ev.verdict === 'unsure' ? 'unsure' : 'ai' });
  },
  humanProblem: (g, tr = t) => tr('games.problem.liar.noHuman'),
  onHuman: () => ({}),
  publicView: (state) => state,
  privateView: () => null,
  plainText: (content, tr = t) => `🕵️ ${tr('games.names.liar')}${content.title ? `: ${content.title}` : ''}`,
};

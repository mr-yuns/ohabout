// 끝말잇기(AI 심판 말놀이 B 묶음) 규칙 모듈(design.md 3.1, arch.md 4.3·4.5).
// - 2~8명. 모집 카드 → [시작]: 서버가 순서와 첫 글자를 씨앗으로 뽑아요. 차례 20초, 목숨 1(설정 1~3).
// - 기본 규칙은 서버가 먼저 걸러요(틀리면 409 로 바로 알려 다시 쓰게 함, 목숨은 그대로):
//   한글 두 글자 이상·15자까지, 앞 말 끝 글자(두음법칙 허용: 력→역, 로→노)로 시작, 이미 나온 말 금지, 첫 단어는 한방 단어 금지.
// - 통과한 말은 심판 AI 가 "사전에 있는 명사인지"만 판정해요(state.job, 45초). 판정 동안 차례 시간이 멈춰요.
//   accept → 이어짐(점수 +1, 다음 사람) · reject → 목숨 −1, 다음 사람(글자는 그대로) · unsure → 사람끼리 판정(15초).
//   45초 안에 답이 없거나 심판 Mac 이 꺼져 있으면 멈춤 → [여기서 끝내기]·[심판 바꾸기]·[사람끼리 판정].
// - 시간 초과 = 목숨 −1, 다음 사람. 목숨을 다 쓰면 탈락, 마지막 한 명이 우승. 50단어가 이어지면 점수(이은 단어 수)가 높은 사람이 우승.
// - 단어는 게임 상태(서버 평문)예요. 서버가 기본 규칙을 걸러야 해서 잠긴 스레드 글이 아니라 수로 보내요(STAGE5.md).
// 공개 상태: { order, alive, lives, turn, letter, chain: [{ w, by }], scores, job, vote, pause, last, jobs }
// 결과: { winners, scores, words, reason: 'last'|'max' }
// 이 파일의 사본이 server/src/games/·server/test/support/games/ 에 있어요. 고치면 함께 맞춰요.
import { t } from '../i18n/index.mjs';
import {
  JUDGE_MS, VOTE_MS, castVote, hangulWord, newJob, nextOf, oneLine, openVote, pauseFor, reasonOf, startsFor, topScorers, verdictProblem, voteDone,
  voteProblem, voteTally, voteWaiting,
} from './judge.mjs';

export const WORD_TURN_MS = 20000;
export const WORD_MAX = 15;
export const WORD_CHAIN_MAX = 50;
// 첫 글자 후보: 이어 가기 쉬운 글자
export const WORD_STARTS = ['가', '나', '다', '마', '바', '사', '아', '자', '하', '고', '도', '모', '보', '소', '오', '조', '구', '부', '수', '우', '주', '기', '미', '시', '지', '비']; // hangul-ok: Korean syllables, game content
// 첫 단어로 낼 수 없는 한방 글자(이 글자로 시작하는 낱말이 없음, 두음법칙을 써도). 목록에 없는 한방 단어는 심판 AI 가 걸러요.
export const ONE_SHOT_ENDS = ['늄', '륨', '듐', '튬', '슭']; // hangul-ok: Korean syllables, game content

const turnStep = (state) => ({ phase: 'turn', state: { ...state, job: null, vote: null, pause: null }, deadlineMs: WORD_TURN_MS });

/** 판정이 난 말(또는 시간 초과)을 반영해요. ok: 인정, by: 'ai'|'people'|'timeout' */
function resolve(g, { userId, word = '', ok, by, reason = '' }) {
  const st = g.state;
  const alive = st.alive.filter((id) => g.players.includes(id));
  const last = { userId, word, ok, by, ...(reason ? { reason } : {}) };
  if (ok) {
    const chain = [...st.chain, { w: word, by: userId }];
    const scores = { ...st.scores, [userId]: (st.scores[userId] || 0) + 1 };
    const state = { ...st, chain, scores, letter: word.slice(-1), last, turn: nextOf(st.order, alive, userId) };
    if (chain.length >= WORD_CHAIN_MAX) return end({ ...state, alive }, 'max');
    return turnStep({ ...state, alive });
  }
  const lives = { ...st.lives, [userId]: Math.max(0, (st.lives[userId] ?? 1) - 1) };
  const left = lives[userId] > 0 ? alive : alive.filter((id) => id !== userId);
  const state = { ...st, lives, alive: left, last, turn: nextOf(st.order, left, userId) };
  if (left.length <= 1) return end(state, 'last');
  return turnStep(state);
}
function end(state, reason) {
  const winners = reason === 'last' ? state.alive.slice(0, 1) : topScorers(state.scores);
  return { phase: 'done', state: { ...state, job: null, vote: null, pause: null, turn: null }, result: { winners, scores: state.scores, words: state.chain.length, reason } };
}
// 판정 기다리는 말: 심판 일 또는 투표의 한 항목
const pendingOf = (st) => (st.job ? { userId: st.job.userId, word: st.job.word } : st.vote ? { userId: st.vote.items[0].userId, word: st.vote.items[0].text } : null);

export default {
  type: 'wordchain',
  get name() { return t('games.names.wordchain'); },
  emoji: '🔗',
  minPlayers: 2,
  maxPlayers: 8,
  dmOk: false,
  referee: 'required',
  simultaneous: false,
  turnMs: WORD_TURN_MS,
  turnMsOf: (game) => (game?.phase === 'judging' ? JUDGE_MS : game?.phase === 'vote' ? VOTE_MS : WORD_TURN_MS),
  phaseLabel: (game) => (game?.phase === 'vote' ? t('games.pill.peopleJudge') : t('games.pill.nthWord', { n: (game?.state?.chain?.length || 0) + 1 })),

  configProblem(config, tr = t) {
    if (config == null) return null;
    if (typeof config !== 'object' || Array.isArray(config)) return tr('games.problem.common.settings', { name: tr('games.names.wordchain') });
    if (config.lives !== undefined && ![1, 2, 3].includes(config.lives)) return tr('games.problem.wordchain.lives');
    return null;
  },
  cleanConfig: (config) => ({ lives: [1, 2, 3].includes(config?.lives) ? config.lives : 1 }),

  initial({ config, players, rand }) {
    const order = rand.shuffle('order', players);
    const letter = WORD_STARTS[rand.int('first', WORD_STARTS.length)];
    const lives = Object.fromEntries(order.map((id) => [id, config.lives || 1]));
    return turnStep({ order, alive: order, lives, turn: order[0], letter, chain: [], scores: {}, job: null, vote: null, pause: null, last: null, jobs: 0 });
  },
  waiting(g) {
    if (g.phase === 'turn') return [g.state.turn].filter((id) => g.players.includes(id));
    if (g.phase === 'vote') return voteWaiting(g.state.vote).filter((id) => g.players.includes(id));
    return [];
  },
  /** 기본 규칙 검사(서버가 판정 전에 걸러요). 틀리면 차례는 그대로이고 다시 쓸 수 있어요. */
  moveProblem(g, move, userId, tr = t) {
    const st = g.state;
    if (!g.players.includes(userId) || !st.alive.includes(userId)) return tr('games.problem.common.playersOnly');
    if (move?.kind === 'vote') return g.phase === 'vote' ? voteProblem(st.vote, userId, move.data, tr) : tr('games.problem.common.noJudgeNow');
    if (move?.kind !== 'word') return tr('games.problem.common.badAction');
    if (g.phase !== 'turn') return tr('games.problem.wordchain.waitingJudge');
    if (st.turn !== userId) return tr('games.problem.common.notYourTurn');
    return wordProblem(st, move.data?.word, tr);
  },
  apply(g, move, userId) {
    const st = g.state;
    if (move.kind === 'vote') {
      const vote = castVote(st.vote, userId, move.data);
      if (!voteDone(vote)) return { state: { ...st, vote }, keepDeadline: true };
      return byVote(g, { ...st, vote });
    }
    const word = oneLine(move.data.word, WORD_MAX);
    const job = newJob(st, 'judge_word', { userId, word, first: st.chain.length === 0 });
    return { phase: 'judging', state: { ...st, ...job, pause: null }, deadlineMs: JUDGE_MS };
  },
  onVerdict(g, ev) {
    const st = g.state;
    const p = pendingOf(st);
    if (ev.verdict === 'unsure') return toVote(g, p);
    return resolve(g, { ...p, ok: ev.verdict === 'accept', by: 'ai', reason: reasonOf(ev.data) });
  },
  verdictProblem: (g, ev, tr = t) => verdictProblem(g.state, ev, tr),
  /** 심판 AI 에 넘길 것: 판정할 말과 게임의 공개 정보만(대화 내용·사람 이름 없음) */
  jobInput(g) {
    const st = g.state;
    if (!st.job) return null;
    return {
      task: 'judge_word', word: st.job.word, first: !!st.job.first, startsWith: startsFor(st.letter), history: st.chain.slice(-20).map((c) => c.w),
      rules: '표준국어대사전에 있는 명사(두 글자 이상, 고유명사·사람 이름 제외). 두음법칙 허용. 첫 단어면 끝 글자로 시작하는 낱말이 없는 한방 단어 금지.', // hangul-ok: phase 3 (text sent to the referee AI)
    };
  },
  onDeadline(g, rand, data) {
    const st = g.state;
    if (g.phase === 'turn') return resolve(g, { userId: st.turn, ok: false, by: 'timeout' });
    if (g.phase === 'judging') return pauseFor(st, data);
    if (g.phase === 'vote') return byVote(g, st);
    return {};
  },
  humanProblem: (g, tr = t) => (g.phase === 'judging' && g.state.job ? null : tr('games.problem.wordchain.noHuman')),
  onHuman: (g) => toVote(g, pendingOf(g.state)),
  onReferee: (g) => (g.phase === 'judging' ? { state: { ...g.state, pause: null }, deadlineMs: JUDGE_MS } : {}),
  onLeave(g, userId) {
    const st = g.state;
    const players = g.players.filter((id) => id !== userId);
    const alive = st.alive.filter((id) => id !== userId);
    const p = pendingOf(st);
    const mine = p?.userId === userId;
    const state = { ...st, alive, ...(mine ? { job: null, vote: null, pause: null } : {}) };
    if (alive.length <= 1) return end(state, 'last');
    const g2 = { ...g, players, state };
    if (mine || st.turn === userId) return turnStep({ ...state, turn: st.turn === userId || mine ? nextOf(st.order, alive, userId) : st.turn });
    if (g.phase === 'vote') {
      const vote = { ...st.vote, voters: st.vote.voters.filter((id) => id !== userId) };
      return voteDone(vote) ? byVote(g2, { ...state, vote }) : { state: { ...state, vote }, keepDeadline: true };
    }
    return { state, keepDeadline: true };
  },
  publicView: (state) => state,
  privateView: () => null,
  plainText: (content, tr = t) => `🔗 ${tr('games.names.wordchain')}${content.title ? `: ${content.title}` : ''}`,
};

/** 기본 규칙에 걸리는 까닭(없으면 null). 화면도 보내기 전에 같은 검사를 해요. */
export function wordProblem(state, raw, tr = t) {
  const word = oneLine(raw, 40);
  if (!word) return tr('games.problem.wordchain.enter');
  if (!hangulWord(word)) return tr('games.problem.wordchain.hangulOnly');
  if (word.length < 2) return tr('games.problem.wordchain.minLen');
  if (word.length > WORD_MAX) return tr('games.problem.wordchain.maxLen', { max: WORD_MAX });
  const starts = startsFor(state.letter);
  if (!starts.includes(word[0])) return tr('games.problem.wordchain.starts', { list: starts.join("'·'") });
  if ((state.chain || []).some((c) => c.w === word)) return tr('games.problem.wordchain.used');
  if (!(state.chain || []).length && ONE_SHOT_ENDS.includes(word.slice(-1))) return tr('games.problem.wordchain.oneShot');
  return null;
}
function toVote(g, p) {
  const voters = g.state.alive.filter((id) => g.players.includes(id));
  const vote = openVote([{ key: 'w', userId: p.userId, text: p.word }], voters);
  return { phase: 'vote', state: { ...g.state, job: null, pause: null, vote }, deadlineMs: VOTE_MS };
}
function byVote(g, st) {
  const item = st.vote.items[0];
  const ok = voteTally(st.vote)[item.key];
  return resolve({ ...g, state: { ...st, vote: null } }, { userId: item.userId, word: item.text, ok, by: 'people' });
}

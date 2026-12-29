// 스무고개(AI 심판 말놀이 B 묶음) 규칙 모듈(design.md 3.4, 사용자 확정 2026-11-29).
// - 2~10명이 한 팀. [시작] 하면 심판 AI 가 주제(잠긴 본문 topic) 안에서 정답 하나를 정해요(state.job make_twenty, 45초).
//   심판 Mac 은 정답을 주인 화면·내 AI 기록에 남기지 않고 바로 서버로 보내요(POST …/hidden). 서버만 알고, 끝나면 모두에게 같은 순간에 공개해요.
//   그래서 정답을 정한 심판 AI 의 주인도 참가할 수 있어요(질문에 답할 때마다 심판 Mac 이 정답을 받아 AI 에 넘기지만 화면·기록에는 남기지 않음).
// - 차례대로 질문 또는 정답 말하기(차례 60초). 둘 다 질문 1번을 써요(팀이 20번 공유).
//   질문: 심판 AI 가 예/아니요/애매해요로만 답해요. 정답 말하기: 서버가 정답과 같으면 바로 팀 승리, 다르면 심판 AI 가 같은 것인지 판정.
//   같은지 애매하면(unsure) 사람끼리 판정해요: 정답을 공개하고 나머지 사람이 15초 안에 "같은 것"인지 정해요(이 판에서 끝).
// - 20번을 다 쓰면 AI 승리. 차례 시간 초과는 질문을 쓰지 않고 다음 사람으로.
// 공개 상태: { order, turn, left, log: [{ by, kind: 'ask'|'guess', text, answer: 'yes'|'no'|'unclear'|'right'|'wrong' }], answer(끝난 뒤), job, vote, pause, jobs }
// 서버만 아는 내용(hidden): { answer, aliases: [] }
// 결과: { winner: 'team'|'ai', by?, answer, used }
// 이 파일의 사본이 server/src/games/·server/test/support/games/ 에 있어요. 고치면 함께 맞춰요.
import { t } from '../i18n/index.mjs';
import {
  HIDDEN_MAX, JUDGE_MS, VOTE_MS, castVote, newJob, nextOf, oneLine, openVote, pauseFor, sameAnswer, verdictProblem as jobProblem, voteDone, voteProblem,
  voteTally, voteWaiting,
} from './judge.mjs';

export const TWENTY_TURN_MS = 60000;
export const TWENTY_QUESTIONS = 20;
export const TOPIC_MAX = 40;
export const TWENTY_ANSWERS = ['yes', 'no', 'unclear'];

const turnStep = (state) => ({ phase: 'ask', state: { ...state, job: null, vote: null, pause: null }, deadlineMs: TWENTY_TURN_MS });
function finish(g, st, winner, by = null) {
  const answer = g.hidden?.answer || '';
  return { phase: 'done', state: { ...st, answer, turn: null, job: null, vote: null, pause: null }, result: { winner, ...(by != null ? { by } : {}), answer, used: TWENTY_QUESTIONS - st.left } };
}
/** 질문 하나를 쓰고 다음 사람으로(다 쓰면 AI 승리) */
function spend(g, st, entry) {
  const players = g.players;
  const next = { ...st, left: st.left - 1, log: [...st.log, entry], turn: nextOf(st.order, players, entry.by) };
  return next.left <= 0 ? finish(g, next, 'ai') : turnStep(next);
}
const matches = (hidden, text) => !!hidden && [hidden.answer, ...(hidden.aliases || [])].some((a) => sameAnswer(a, text));

export default {
  type: 'twenty',
  get name() { return t('games.names.twenty'); },
  emoji: '🎯',
  minPlayers: 2,
  maxPlayers: 10,
  dmOk: false,
  referee: 'required',
  // 숨김 출제: 정답은 심판 AI 만 알아요. 멈춘 판의 [심판 바꾸기]로 참가자를 새 심판으로 고를 수 없어요(정답이 그 사람 Mac 에 가요).
  hiddenByReferee: true,
  simultaneous: false,
  turnMs: TWENTY_TURN_MS,
  turnMsOf: (game) => (game?.phase === 'prepare' || game?.phase === 'judging' ? JUDGE_MS : game?.phase === 'vote' ? VOTE_MS : TWENTY_TURN_MS),
  phaseLabel: (game) => (game?.phase === 'prepare' ? t('games.pill.prepare') : game?.phase === 'vote' ? t('games.pill.peopleJudge') : t('games.wordUi.questionsLeft', { n: game?.state?.left ?? TWENTY_QUESTIONS })),

  configProblem: (config, tr = t) => (config == null || (typeof config === 'object' && !Array.isArray(config)) ? null : tr('games.problem.common.settings', { name: tr('games.names.twenty') })),
  cleanConfig: () => ({}),
  contentProblem: (content, tr = t) => (typeof content?.topic === 'string' && content.topic.trim().length > TOPIC_MAX ? tr('games.problem.common.topicMax', { max: TOPIC_MAX }) : null),
  cleanContent: (content) => ({ title: String(content?.title ?? '').trim(), topic: oneLine(content?.topic, TOPIC_MAX) }),

  initial({ players, rand }) {
    const order = rand.shuffle('order', players);
    const job = newJob({}, 'make_twenty');
    return { phase: 'prepare', state: { order, turn: order[0], left: TWENTY_QUESTIONS, log: [], answer: null, vote: null, pause: null, ...job }, deadlineMs: JUDGE_MS };
  },
  waiting(g) {
    if (g.phase === 'ask') return [g.state.turn].filter((id) => g.players.includes(id));
    if (g.phase === 'vote') return voteWaiting(g.state.vote).filter((id) => g.players.includes(id));
    return [];
  },
  moveProblem(g, move, userId, tr = t) {
    const st = g.state;
    if (!g.players.includes(userId)) return tr('games.problem.common.playersOnly');
    if (move?.kind === 'vote') return g.phase === 'vote' ? voteProblem(st.vote, userId, move.data, tr) : tr('games.problem.common.noJudgeNow');
    if (move?.kind !== 'ask' && move?.kind !== 'guess') return tr('games.problem.common.badAction');
    if (g.phase !== 'ask') return g.phase === 'prepare' ? tr('games.problem.twenty.preparing') : tr('games.problem.twenty.waitingAnswer');
    if (st.turn !== userId) return tr('games.problem.common.notYourTurn');
    if (!oneLine(move.data?.text, 80)) return move.kind === 'ask' ? tr('games.problem.twenty.enterQuestion') : tr('games.problem.twenty.enterAnswer');
    return null;
  },
  apply(g, move, userId) {
    const st = g.state;
    if (move.kind === 'vote') {
      const vote = castVote(st.vote, userId, move.data);
      return voteDone(vote) ? byVote(g, { ...st, vote }) : { state: { ...st, vote }, keepDeadline: true };
    }
    const text = oneLine(move.data.text, 80);
    if (move.kind === 'guess' && matches(g.hidden, text)) return finish(g, { ...st, left: st.left - 1, log: [...st.log, { by: userId, kind: 'guess', text, answer: 'right' }] }, 'team', userId);
    const job = newJob(st, move.kind === 'ask' ? 'answer_question' : 'judge_guess', { userId, text });
    return { phase: 'judging', state: { ...st, ...job, pause: null }, deadlineMs: JUDGE_MS };
  },
  hiddenProblem(g, data, tr = t) {
    if (g.phase !== 'prepare' || !g.state.job) return tr('games.problem.common.notTimeQuestion');
    if (JSON.stringify(data ?? null).length > HIDDEN_MAX) return tr('games.problem.common.tooBig');
    if (!oneLine(data?.answer, 30)) return tr('games.problem.common.ansEmpty');
    if (data.aliases !== undefined && (!Array.isArray(data.aliases) || data.aliases.length > 8)) return tr('games.problem.twenty.aliases');
    return null;
  },
  onHidden(g, data) {
    const hidden = { answer: oneLine(data.answer, 30), aliases: (data.aliases || []).map((a) => oneLine(a, 30)).filter(Boolean) };
    return { ...turnStep(g.state), hidden };
  },
  onVerdict(g, ev) {
    const st = g.state;
    const job = st.job;
    if (job.task === 'answer_question') {
      const said = TWENTY_ANSWERS.includes(ev.data?.answer) ? ev.data.answer : ev.verdict === 'accept' ? 'yes' : ev.verdict === 'reject' ? 'no' : 'unclear';
      return spend(g, st, { by: job.userId, kind: 'ask', text: job.text, answer: said });
    }
    if (ev.verdict === 'accept') return finish(g, { ...st, left: st.left - 1, log: [...st.log, { by: job.userId, kind: 'guess', text: job.text, answer: 'right' }] }, 'team', job.userId);
    if (ev.verdict === 'reject') return spend(g, st, { by: job.userId, kind: 'guess', text: job.text, answer: 'wrong' });
    return toVote(g);
  },
  /** 심판 AI 에 넘길 것: 정답(서버만 앎)과 이번 질문·정답 시도, 지난 질문 기록(사람 이름 없음) */
  jobInput(g) {
    const st = g.state;
    if (!st.job) return null;
    if (st.job.task === 'make_twenty') return { task: 'make_twenty' };
    const secret = g.hidden?.answer || '';
    if (st.job.task === 'answer_question') return { task: 'answer_question', secret, question: st.job.text, history: st.log.slice(-10).map((l) => ({ kind: l.kind, text: l.text, answer: l.answer })) };
    return { task: 'judge_guess', secret, aliases: g.hidden?.aliases || [], guess: st.job.text };
  },
  /** 질문 답(answer_question)은 data.answer 가 예/아니요/애매해요 가운데 하나여야 해요 */
  verdictProblem(g, ev, tr = t) {
    const p = jobProblem(g.state, ev, tr);
    if (p) return p;
    if (g.state.job.task === 'answer_question' && ev.data?.answer !== undefined && !TWENTY_ANSWERS.includes(ev.data.answer)) return tr('games.problem.twenty.answerEnum');
    return null;
  },
  onDeadline(g, rand, data) {
    const st = g.state;
    if (g.phase === 'prepare' || g.phase === 'judging') return pauseFor(st, data);
    if (g.phase === 'ask') return turnStep({ ...st, turn: nextOf(st.order, g.players, st.turn), last: { timeout: st.turn } });
    if (g.phase === 'vote') return byVote(g, st);
    return {};
  },
  humanProblem(g, tr = t) {
    if (g.phase === 'judging' && g.state.job?.task === 'judge_guess') return null;
    return tr('games.problem.twenty.refereeOnly');
  },
  onHuman: (g) => toVote(g),
  onReferee: (g) => (g.state.job ? { state: { ...g.state, pause: null }, deadlineMs: JUDGE_MS } : {}),
  onLeave(g, userId) {
    const st = g.state;
    const players = g.players.filter((id) => id !== userId);
    if (!players.length) return finish({ ...g, players }, st, 'ai');
    if (st.turn === userId && g.phase === 'ask') return turnStep({ ...st, turn: nextOf(st.order, players, userId) });
    return { state: { ...st, turn: st.turn === userId ? nextOf(st.order, players, userId) : st.turn }, keepDeadline: true };
  },
  publicView: (state) => state,
  privateView: () => null,
  plainText: (content, tr = t) => `🎯 ${tr('games.names.twenty')}${content.title ? `: ${content.title}` : content.topic ? `: ${content.topic}` : ''}`,
};

/** 정답 말하기가 애매하면: 정답을 공개하고 나머지 사람이 같은 것인지 정해요(이 판에서 끝) */
function toVote(g) {
  const st = g.state;
  const job = st.job;
  const vote = openVote([{ key: 'g', userId: job.userId, text: job.text, answer: g.hidden?.answer || '' }], g.players);
  return { phase: 'vote', state: { ...st, job: null, pause: null, answer: g.hidden?.answer || '', vote }, deadlineMs: VOTE_MS };
}
function byVote(g, st) {
  const item = st.vote.items[0];
  const ok = voteTally(st.vote)[item.key];
  const log = [...st.log, { by: item.userId, kind: 'guess', text: item.text, answer: ok ? 'right' : 'wrong' }];
  return finish(g, { ...st, left: st.left - 1, log, vote: null }, ok ? 'team' : 'ai', ok ? item.userId : null);
}

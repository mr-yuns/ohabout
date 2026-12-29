// AI 퀴즈(AI 심판 말놀이 B 묶음) 규칙 모듈(design.md 3.3, 사용자 확정 2026-11-29).
// - 2~20명. [시작] 하면 심판 AI 가 주제(잠긴 본문 topic)로 문제·보기·정답·해설을 내요(state.job make_quiz, 45초).
//   심판 Mac 은 문제를 주인 화면·내 AI 기록에 남기지 않고 바로 서버로 보내요(POST …/hidden). 서버만 알고(hidden),
//   문제는 차례가 오면 모두에게 같은 순간에 공개하고 정답·해설은 그 문제를 닫을 때 공개해요. 그래서 심판 AI 의 주인도 참가할 수 있어요.
// - 문제당 20초, 모두 동시에 한 번 답해요(답은 닫을 때까지 서버만 알아요). 모두 답하면 바로 닫아요.
// - 채점: 보기형(기본)은 서버가 바로. 주관식은 서버가 정답과 같으면(띄어쓰기·문장 부호 무시) 바로 인정, 다르면 심판 AI 가 "같은 뜻인지" 판정
//   (judge_answers, 45초, 판정 동안 공개를 미룸). unsure 는 사람끼리 판정(정답을 함께 보여 줌, 15초).
// - 점수: 맞히면 100점 + 빠르기(맞힌 사람 가운데 먼저 낸 차례: 50·40·30·20·10·0).
// 공개 상태: { n, count, format, current: { q, choices? } | null, answered: [userId], scores, past: [{ n, q, choices?, answer, explain, results }], job, vote, pause, jobs }
// 서버만 아는 내용(hidden): { items: [{ q, choices?, answer(보기 번호 | 글자), explain }], answers: { [userId]: { choice? | text?, order } } }
// 이 파일의 사본이 server/src/games/·server/test/support/games/ 에 있어요. 고치면 함께 맞춰요.
import { t } from '../i18n/index.mjs';
import {
  HIDDEN_MAX, JUDGE_MS, VOTE_MS, castVote, newJob, oneLine, openVote, pauseFor, sameAnswer, topScorers, verdictProblem as jobProblem, voteDone, voteProblem,
  voteTally, voteWaiting,
} from './judge.mjs';

export const QUIZ_Q_MS = 20000;
export const QUIZ_REVEAL_MS = 6000;
export const TOPIC_MAX = 40;
const COUNTS = [5, 10];
const FORMATS = ['choice', 'short'];

const askStep = (st, hidden, n) => {
  const it = hidden.items[n - 1];
  return {
    phase: `q-${n}`, hidden: { ...hidden, answers: {} },
    state: { ...st, n, current: { q: it.q, ...(it.choices ? { choices: it.choices } : {}) }, answered: [], job: null, vote: null, pause: null }, deadlineMs: QUIZ_Q_MS,
  };
};
/** 문제를 닫아요: 보기형은 바로 채점, 주관식은 같은 말이 아닌 답만 심판에게 */
function close(g) {
  const st = g.state;
  const it = g.hidden.items[st.n - 1];
  const answers = g.hidden.answers || {};
  const marks = {};
  const unclear = [];
  for (const [id, a] of Object.entries(answers)) {
    if (st.format === 'choice') marks[id] = a.choice === it.answer;
    else if (sameAnswer(a.text, it.answer)) marks[id] = true;
    else unclear.push(id);
  }
  if (!unclear.length) return reveal(g, marks);
  const job = newJob(st, 'judge_answers', { n: st.n, keys: unclear });
  return { phase: `judging-${st.n}`, hidden: { ...g.hidden, marks }, state: { ...st, ...job, pause: null }, deadlineMs: JUDGE_MS };
}
/** 정답·해설·사람마다 결과를 공개하고 점수를 더해요 */
function reveal(g, marks) {
  const st = g.state;
  const it = g.hidden.items[st.n - 1];
  const answers = g.hidden.answers || {};
  const right = Object.keys(answers).filter((id) => marks[id]).sort((a, b) => answers[a].order - answers[b].order);
  const results = {};
  const scores = { ...st.scores };
  for (const [id, a] of Object.entries(answers)) {
    const rank = right.indexOf(id);
    const pts = marks[id] ? 100 + Math.max(0, 50 - 10 * rank) : 0;
    results[id] = { ok: !!marks[id], pts, ...(st.format === 'choice' ? { choice: a.choice } : { text: a.text }) };
    if (pts) scores[id] = (scores[id] || 0) + pts;
  }
  const past = [...st.past, { n: st.n, q: it.q, ...(it.choices ? { choices: it.choices } : {}), answer: it.answer, explain: it.explain || '', results }];
  return { phase: `a-${st.n}`, hidden: { ...g.hidden, answers: {}, marks: null }, state: { ...st, current: null, answered: [], scores, past, job: null, vote: null, pause: null }, deadlineMs: QUIZ_REVEAL_MS };
}
function toVote(g, keys) {
  const st = g.state;
  const it = g.hidden.items[st.n - 1];
  const answers = g.hidden.answers || {};
  const items = keys.map((id) => ({ key: id, userId: Number(id), text: answers[id]?.text || '', answer: String(it.answer) }));
  const voters = g.players;
  return { phase: `vote-${st.n}`, state: { ...st, job: null, pause: null, vote: { ...openVote(items, voters), q: it.q } }, deadlineMs: VOTE_MS };
}
function byVote(g, vote) {
  const tally = voteTally(vote);
  return reveal({ ...g, state: { ...g.state, vote: null } }, { ...(g.hidden.marks || {}), ...tally });
}

export default {
  type: 'quiz',
  get name() { return t('games.names.quiz'); },
  emoji: '❓',
  minPlayers: 2,
  maxPlayers: 20,
  dmOk: false,
  referee: 'required',
  // 숨김 출제: 정답은 심판 AI 만 알아요. 멈춘 판의 [심판 바꾸기]로 참가자를 새 심판으로 고를 수 없어요(정답이 그 사람 Mac 에 가요).
  hiddenByReferee: true,
  simultaneous: true,
  turnMs: QUIZ_Q_MS,
  turnMsOf: (game) => {
    const p = String(game?.phase || '');
    return p === 'prepare' || p.startsWith('judging') ? JUDGE_MS : p.startsWith('vote') ? VOTE_MS : p.startsWith('a-') ? QUIZ_REVEAL_MS : QUIZ_Q_MS;
  },
  phaseLabel: (game) => (game?.phase === 'prepare' ? t('games.pill.prepare') : String(game?.phase).startsWith('vote') ? t('games.pill.peopleJudge') : t('games.pill.progress', { a: game?.state?.n || 1, b: game?.state?.count || 5 })),

  configProblem(config, tr = t) {
    if (config == null) return null;
    if (typeof config !== 'object' || Array.isArray(config)) return tr('games.problem.common.settings', { name: tr('games.names.quiz') });
    if (config.count !== undefined && !COUNTS.includes(config.count)) return tr('games.problem.common.countFiveTen');
    if (config.format !== undefined && !FORMATS.includes(config.format)) return tr('games.problem.quiz.format');
    return null;
  },
  cleanConfig: (config) => ({ count: COUNTS.includes(config?.count) ? config.count : 5, format: FORMATS.includes(config?.format) ? config.format : 'choice' }),
  contentProblem: (content, tr = t) => (typeof content?.topic === 'string' && content.topic.trim().length > TOPIC_MAX ? tr('games.problem.common.topicMax', { max: TOPIC_MAX }) : null),
  cleanContent: (content) => ({ title: String(content?.title ?? '').trim(), topic: oneLine(content?.topic, TOPIC_MAX) }),

  initial({ config }) {
    const job = newJob({}, 'make_quiz', { count: config.count, format: config.format });
    return { phase: 'prepare', state: { n: 0, count: config.count, format: config.format, current: null, answered: [], scores: {}, past: [], vote: null, pause: null, ...job }, deadlineMs: JUDGE_MS };
  },
  waiting(g) {
    if (String(g.phase).startsWith('q-')) return g.players.filter((id) => !g.state.answered.includes(id));
    if (String(g.phase).startsWith('vote-')) return voteWaiting(g.state.vote).filter((id) => g.players.includes(id));
    return [];
  },
  moveProblem(g, move, userId, tr = t) {
    const st = g.state;
    if (!g.players.includes(userId)) return tr('games.problem.common.playersOnly');
    if (move?.kind === 'vote') return String(g.phase).startsWith('vote-') ? voteProblem(st.vote, userId, move.data, tr) : tr('games.problem.common.noJudgeNow');
    if (move?.kind !== 'answer') return tr('games.problem.common.badAction');
    if (!String(g.phase).startsWith('q-')) return tr('games.problem.common.notNowAnswer');
    if (st.answered.includes(userId)) return tr('games.problem.quiz.answered');
    if (st.format === 'choice') return Number.isSafeInteger(move.data?.choice) && move.data.choice >= 0 && move.data.choice < 4 ? null : tr('games.problem.quiz.pickChoice');
    return oneLine(move.data?.text, 40) ? null : tr('games.problem.common.enterAnswer');
  },
  apply(g, move, userId) {
    const st = g.state;
    if (move.kind === 'vote') {
      const vote = castVote(st.vote, userId, move.data);
      return voteDone(vote) ? byVote(g, vote) : { state: { ...st, vote }, keepDeadline: true };
    }
    const a = st.format === 'choice' ? { choice: move.data.choice } : { text: oneLine(move.data.text, 40) };
    const hidden = { ...g.hidden, answers: { ...(g.hidden.answers || {}), [userId]: { ...a, order: st.answered.length } } };
    const answered = [...st.answered, userId];
    const g2 = { ...g, hidden, state: { ...st, answered } };
    if (g.players.every((id) => answered.includes(id))) return close(g2);
    return { state: g2.state, hidden, keepDeadline: true };
  },
  /** 출제 결과 확인: 문제(120자)·보기 4개(40자, 보기형)·정답·해설(120자)이 문제 수만큼 */
  hiddenProblem(g, data, tr = t) {
    const st = g.state;
    if (g.phase !== 'prepare' || !st.job) return tr('games.problem.common.notTimeQuestion');
    const items = Array.isArray(data?.items) ? data.items : null;
    if (!items || items.length < st.count) return tr('games.problem.quiz.needed', { n: st.count });
    if (JSON.stringify(items).length > HIDDEN_MAX) return tr('games.problem.common.tooBig');
    for (const it of items.slice(0, st.count)) {
      if (!oneLine(it?.q, 120)) return tr('games.problem.quiz.qEmpty');
      if (st.format === 'choice') {
        if (!Array.isArray(it.choices) || it.choices.length !== 4 || it.choices.some((c) => !oneLine(c, 40))) return tr('games.problem.quiz.choices4');
        if (!Number.isSafeInteger(it.answer) || it.answer < 0 || it.answer > 3) return tr('games.problem.quiz.answerIndex');
      } else if (!oneLine(it.answer, 40)) return tr('games.problem.common.ansEmpty');
    }
    return null;
  },
  onHidden(g, data) {
    const st = g.state;
    const items = data.items.slice(0, st.count).map((it) => ({
      q: oneLine(it.q, 120), ...(st.format === 'choice' ? { choices: it.choices.map((c) => oneLine(c, 40)), answer: it.answer } : { answer: oneLine(it.answer, 40) }),
      explain: oneLine(it.explain, 120),
    }));
    return askStep(st, { items, answers: {} }, 1);
  },
  onVerdict(g, ev) {
    const st = g.state;
    const marks = { ...(g.hidden.marks || {}) };
    const results = Array.isArray(ev.data?.results) ? ev.data.results : [];
    const unsure = [];
    for (const key of st.job.keys) {
      const r = results.find((x) => String(x?.key) === key);
      const v = r?.verdict || (st.job.keys.length === 1 ? ev.verdict : 'unsure');
      if (v === 'accept') marks[key] = true;
      else if (v === 'reject') marks[key] = false;
      else unsure.push(key);
    }
    const g2 = { ...g, hidden: { ...g.hidden, marks } };
    return unsure.length ? { ...toVote(g2, unsure), hidden: g2.hidden } : reveal(g2, marks);
  },
  verdictProblem: (g, ev, tr = t) => jobProblem(g.state, ev, tr),
  /** 심판 AI 에 넘길 것: 출제(주제는 심판 Mac 이 카드 글에서 보태요) 또는 닫힌 문제의 정답과 견줄 답들(사람 이름 없음) */
  jobInput(g) {
    const st = g.state;
    if (!st.job) return null;
    if (st.job.task === 'make_quiz') return { task: 'make_quiz', count: st.count, format: st.format };
    const it = g.hidden.items[st.n - 1];
    return { task: 'judge_answers', question: it.q, answer: String(it.answer), answers: st.job.keys.map((key) => ({ key, text: g.hidden.answers?.[key]?.text || '' })) };
  },
  onDeadline(g, rand, data) {
    const p = String(g.phase);
    if (p === 'prepare' || p.startsWith('judging')) return pauseFor(g.state, data);
    if (p.startsWith('q-')) return close(g);
    if (p.startsWith('vote-')) return byVote(g, g.state.vote);
    if (p.startsWith('a-')) {
      const st = g.state;
      if (st.n >= st.count) return { phase: 'done', state: st, result: { winners: topScorers(st.scores), scores: st.scores } };
      return askStep(st, g.hidden, st.n + 1);
    }
    return {};
  },
  humanProblem: (g, tr = t) => (String(g.phase).startsWith('judging') && g.state.job ? null : g.phase === 'prepare' ? tr('games.problem.common.refereeOnly') : tr('games.problem.quiz.noHuman')),
  onHuman: (g) => toVote(g, g.state.job.keys),
  onReferee: (g) => (g.state.job ? { state: { ...g.state, pause: null }, deadlineMs: JUDGE_MS } : {}),
  onLeave(g, userId) {
    const players = g.players.filter((id) => id !== userId);
    const st = g.state;
    if (!players.length) return { phase: 'done', state: st, result: { winners: topScorers(st.scores), scores: st.scores } };
    // 남은 사람이 모두 답했으면 바로 닫아요
    if (String(g.phase).startsWith('q-') && players.every((id) => st.answered.includes(id))) return close({ ...g, players });
    return { state: st, keepDeadline: true };
  },
  publicView: (state) => state,
  privateView: () => null,
  plainText: (content, tr = t) => `❓ ${tr('games.names.quiz')}${content.title ? `: ${content.title}` : content.topic ? `: ${content.topic}` : ''}`,
};

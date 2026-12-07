// 초성 퀴즈(AI 심판 말놀이 B 묶음) 규칙 모듈(design.md 3.2, 사용자 확정 2026-11-29).
// - 2~20명. [시작] 하면 심판 AI 가 주제(잠긴 본문 topic)에 맞는 낱말과 뜻풀이를 내요(state.job make_choseong, 45초).
//   심판 Mac 은 만든 문제를 주인 화면·내 AI 기록에 남기지 않고 바로 서버로 보내요(POST …/hidden). 서버만 알고(hidden), 라운드마다 모두에게 같은 순간에 공개해요.
//   그래서 문제를 낸 심판 AI 의 주인도 참가할 수 있어요.
// - 라운드 45초: 초성(앱이 아니라 서버가 계산해 공개) → 20초에 뜻풀이(힌트) 공개 → 먼저 맞힌 사람 2점(힌트 뒤 1점). 답은 몇 번이든 낼 수 있어요.
// - 채점은 서버가 정답과 같은지(띄어쓰기·문장 부호 무시) 바로 봐요(설계서: AI 판정 없음, "비슷하지만 다른 말"은 불인정).
// - 출제 전 심판이 45초 안에 답하지 않거나 심판 Mac 이 꺼져 있으면 멈춤(사람끼리 판정은 할 수 없어요, [심판 바꾸기]·[여기서 끝내기]).
// 공개 상태: { round, rounds, cho, hint, scores, solved: [{ n, word, by, points }], job, pause, jobs }
// 서버만 아는 내용(hidden): { items: [{ word, hint }] }  ← 라운드가 끝날 때 그 낱말만 solved 로 공개, 끝나면 통째로 공개(다시 계산)
// 이 파일의 사본이 server/src/games/·server/test/support/games/ 에 있어요. 고치면 함께 맞춰요.
import { HIDDEN_MAX, JUDGE_MS, choseongOf, newJob, oneLine, pauseFor, sameAnswer, topScorers } from './judge.mjs';

export const CHO_ROUND_MS = 45000;
export const CHO_HINT_MS = 20000;
export const CHO_REVEAL_MS = 4000;
export const TOPIC_MAX = 40;
const ROUNDS = [5, 10];

const roundStep = (st, hidden, n) => ({
  phase: `round-${n}`, state: { ...st, round: n, cho: choseongOf(hidden.items[n - 1].word), hint: null, job: null, pause: null }, deadlineMs: CHO_HINT_MS,
});
function after(g) {
  const st = g.state;
  if (st.round >= st.rounds) {
    return { phase: 'done', state: { ...st, cho: null, hint: null }, result: { winners: topScorers(st.scores), scores: st.scores } };
  }
  return roundStep(st, g.hidden, st.round + 1);
}

export default {
  type: 'choseong',
  name: '초성 퀴즈',
  emoji: '🔤',
  minPlayers: 2,
  maxPlayers: 20,
  dmOk: false,
  referee: 'required',
  // 숨김 출제: 정답은 심판 AI 만 알아요. 멈춘 판의 [심판 바꾸기]로 참가자를 새 심판으로 고를 수 없어요(정답이 그 사람 Mac 에 가요).
  hiddenByReferee: true,
  simultaneous: true, // 라운드 안에서는 차례 번호가 그대로예요(힌트가 나와도). 라운드가 바뀌면 오름
  turnMs: CHO_ROUND_MS,
  turnMsOf: (game) => (game?.phase === 'prepare' ? JUDGE_MS : String(game?.phase).startsWith('reveal') ? CHO_REVEAL_MS : game?.state?.hint ? CHO_ROUND_MS - CHO_HINT_MS : CHO_HINT_MS),
  phaseLabel: (game) => (game?.phase === 'prepare' ? '문제 준비 중' : `${game?.state?.round || 1}/${game?.state?.rounds || 10}`),

  configProblem(config) {
    if (config == null) return null;
    if (typeof config !== 'object' || Array.isArray(config)) return '초성 퀴즈 설정을 확인해 주세요.';
    if (config.rounds !== undefined && !ROUNDS.includes(config.rounds)) return '문제는 5개나 10개예요.';
    return null;
  },
  cleanConfig: (config) => ({ rounds: ROUNDS.includes(config?.rounds) ? config.rounds : 10 }),
  contentProblem: (content) => (typeof content?.topic === 'string' && content.topic.trim().length > TOPIC_MAX ? `주제는 ${TOPIC_MAX}자까지예요.` : null),
  cleanContent: (content) => ({ title: String(content?.title ?? '').trim(), topic: oneLine(content?.topic, TOPIC_MAX) }),

  initial({ config }) {
    const job = newJob({}, 'make_choseong', { count: config.rounds });
    return { phase: 'prepare', state: { round: 0, rounds: config.rounds, cho: null, hint: null, scores: {}, solved: [], pause: null, ...job }, deadlineMs: JUDGE_MS };
  },
  waiting: () => [],
  moveProblem(g, move, userId) {
    if (!g.players.includes(userId)) return '참가 중인 사람만 할 수 있어요.';
    if (move?.kind !== 'answer') return '할 수 없는 행동이에요.';
    if (!String(g.phase).startsWith('round-')) return '지금은 답할 수 없어요.';
    if (!oneLine(move.data?.text, 30)) return '답을 입력해 주세요.';
    return null;
  },
  apply(g, move, userId) {
    const st = g.state;
    const word = g.hidden.items[st.round - 1].word;
    if (!sameAnswer(move.data.text, word)) return { state: st, keepDeadline: true };
    const points = st.hint ? 1 : 2;
    const scores = { ...st.scores, [userId]: (st.scores[userId] || 0) + points };
    const solved = [...st.solved, { n: st.round, word, by: userId, points }];
    return { phase: `reveal-${st.round}`, state: { ...st, scores, solved }, deadlineMs: CHO_REVEAL_MS };
  },
  /** 출제 결과 확인: 낱말(한글 2~12자, 띄어쓰기 허용)과 뜻풀이(80자까지)가 라운드 수만큼 */
  hiddenProblem(g, data) {
    if (g.phase !== 'prepare' || !g.state.job) return '지금은 문제를 받을 때가 아니에요.';
    const items = Array.isArray(data?.items) ? data.items : null;
    if (!items || items.length < g.state.rounds) return `낱말이 ${g.state.rounds}개 필요해요.`;
    if (JSON.stringify(items).length > HIDDEN_MAX) return '문제가 너무 커요.';
    const words = items.slice(0, g.state.rounds).map((it) => oneLine(it?.word, 12));
    if (words.some((w) => !/^[가-힣]{2,}(?: [가-힣]+)*$/u.test(w))) return '낱말은 한글 두 글자 이상이어야 해요.';
    if (new Set(words).size !== words.length) return '같은 낱말이 있어요.';
    return null;
  },
  onHidden(g, data) {
    const items = data.items.slice(0, g.state.rounds).map((it) => ({ word: oneLine(it.word, 12), hint: oneLine(it.hint, 80) }));
    const hidden = { items };
    return { ...roundStep(g.state, hidden, 1), hidden };
  },
  onDeadline(g, rand, data) {
    const st = g.state;
    if (g.phase === 'prepare') return pauseFor(st, data);
    if (String(g.phase).startsWith('round-')) {
      if (!st.hint) return { state: { ...st, hint: g.hidden.items[st.round - 1].hint || '(뜻풀이 없음)' }, deadlineMs: CHO_ROUND_MS - CHO_HINT_MS };
      const solved = [...st.solved, { n: st.round, word: g.hidden.items[st.round - 1].word, by: null, points: 0 }];
      return { phase: `reveal-${st.round}`, state: { ...st, solved }, deadlineMs: CHO_REVEAL_MS };
    }
    if (String(g.phase).startsWith('reveal-')) return after(g);
    return {};
  },
  jobInput: (g) => (g.state.job ? { task: 'make_choseong', count: g.state.rounds } : null),
  humanProblem: () => '문제를 심판 봇만 알아 사람끼리 판정할 수 없어요.',
  onHuman: () => ({}),
  onReferee: (g) => (g.phase === 'prepare' ? { state: { ...g.state, pause: null }, deadlineMs: JUDGE_MS } : {}),
  onLeave(g, userId) {
    const left = g.players.filter((id) => id !== userId);
    if (left.length >= 1) return { state: g.state, keepDeadline: true };
    return { phase: 'done', state: g.state, result: { winners: topScorers(g.state.scores), scores: g.state.scores } };
  },
  publicView: (state) => state,
  privateView: () => null,
  plainText: (content) => `🔤 초성 퀴즈${content.title ? `: ${content.title}` : content.topic ? `: ${content.topic}` : ''}`,
};

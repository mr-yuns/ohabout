// 가위바위보(바로 결정 A 묶음) 규칙 모듈(design.md 2.4).
// - 목표: '이긴 한 사람'(target 'win') 또는 '진 한 사람'(target 'lose', 커피 살 사람 같은 결정용).
// - 라운드마다 남은 사람이 동시에 내요(20초). 낸 값은 공개 전까지 서버만 알아요: 공개 상태에는 "냈어요"만,
//   낸 값은 서버만 아는 칸(hidden)과 낸 사람 본인의 비밀 칸(game_secrets)에만 둬요. 모두 내거나 마감이 되면 한꺼번에 공개해요.
// - 세 가지가 다 나오거나 모두 같으면 비김: 같은 사람끼리 다시 해요. 두 가지만 나오면 이긴 손이 정해져요.
//   이긴 한 사람: 진 사람이 빠지고 이긴 사람끼리 다시. 진 한 사람: 이긴 사람이 빠지고 진 사람끼리 다시. 한 사람이 남으면 끝.
// - 마감까지 안 낸 사람은 그 라운드에서 져요(낸 사람끼리의 손은 보지 않아요). 아무도 안 내면 정하지 못하고 끝나요.
// - 모집 카드는 2명 이상 모인 때부터 15초 뒤 서버가 저절로 시작해요(openAutoStartMs). 그 전에 [시작]을 눌러도 돼요.
// 이 파일의 사본이 server/src/games/rps.mjs·server/test/support/games/rps.mjs 에 있어요. 고치면 함께 맞춰요.

import { t } from '../i18n/index.mjs';

export const RPS_TURN_MS = 20000;
export const RPS_AUTO_START_MS = 15000;
export const RPS_HANDS = ['scissors', 'rock', 'paper']; // 화면 순서·키보드 1·2·3
export const RPS_ROUNDS = 30; // 비김이 끝없이 이어지지 않게(30라운드면 정하지 못하고 끝)
const TARGETS = ['win', 'lose'];
const BEATS = { rock: 'scissors', scissors: 'paper', paper: 'rock' };

const phaseOf = (round) => `throw-${round}`;
const isThrow = (phase) => String(phase || '').startsWith('throw-');

// 한 라운드를 공개해요: 남을 사람(stay)과 빠질 사람(out)
function judge(alive, hands, target) {
  const thrown = alive.filter((id) => hands[String(id)]);
  if (!thrown.length) return { stay: [], out: alive, none: true };
  // 안 낸 사람은 그 라운드에서 짐: 이긴 쪽 = 낸 사람, 진 쪽 = 안 낸 사람
  let winners;
  let losers;
  if (thrown.length < alive.length) {
    winners = thrown;
    losers = alive.filter((id) => !hands[String(id)]);
  } else {
    const kinds = [...new Set(thrown.map((id) => hands[String(id)]))];
    if (kinds.length !== 2) return { stay: alive, out: [], draw: true };
    const win = BEATS[kinds[0]] === kinds[1] ? kinds[0] : kinds[1];
    winners = alive.filter((id) => hands[String(id)] === win);
    losers = alive.filter((id) => hands[String(id)] !== win);
  }
  return target === 'lose' ? { stay: losers, out: winners } : { stay: winners, out: losers };
}

function reveal(g, hands) {
  const alive = g.state.alive;
  const round = g.state.round;
  const j = judge(alive, hands, g.config.target);
  const shown = Object.fromEntries(alive.map((id) => [String(id), hands[String(id)] || null]));
  const rounds = [...g.state.rounds, { round, hands: shown, out: j.out, ...(j.draw ? { draw: true } : {}) }];
  if (j.none) return { phase: 'done', state: { round, alive, thrown: [], rounds }, hidden: { hands: {} }, result: { userId: null, target: g.config.target, none: true } };
  if (j.stay.length === 1) return { phase: 'done', state: { round, alive: j.stay, thrown: [], rounds }, hidden: { hands: {} }, result: { userId: j.stay[0], target: g.config.target, round } };
  if (round >= RPS_ROUNDS) return { phase: 'done', state: { round, alive: j.stay, thrown: [], rounds }, hidden: { hands: {} }, result: { userId: null, target: g.config.target, round, tied: j.stay } };
  return { phase: phaseOf(round + 1), state: { round: round + 1, alive: j.stay, thrown: [], rounds }, hidden: { hands: {} }, deadlineMs: RPS_TURN_MS };
}

export default {
  type: 'rps',
  get name() { return t('games.names.rps'); },
  emoji: '✊',
  minPlayers: 2,
  maxPlayers: 10,
  dmOk: true,
  referee: 'none',
  simultaneous: true, // 라운드마다 단계 이름(throw-n)이 바뀌어 차례 번호가 올라요(지난 라운드에 보낸 손이 새 라운드에 들어가지 않게)
  turnMs: RPS_TURN_MS,
  // 모집: 2명 이상 모인 때부터 15초가 지나면 서버가 저절로 시작해요(design.md 2.4 "15초 자동 시작 또는 [시작]").
  openAutoStartMs: RPS_AUTO_START_MS,

  configProblem(config, tr = t) {
    if (config == null) return null;
    if (typeof config !== 'object' || Array.isArray(config)) return tr('games.problem.common.settings', { name: tr('games.names.rps') });
    if (config.target !== undefined && !TARGETS.includes(config.target)) return tr('games.problem.rps.target');
    return null;
  },
  cleanConfig: (config) => ({ target: config?.target === 'lose' ? 'lose' : 'win' }),

  initial({ players }) {
    return { phase: phaseOf(1), state: { round: 1, alive: [...players], thrown: [], rounds: [] }, hidden: { hands: {} }, deadlineMs: RPS_TURN_MS };
  },
  waiting: (g) => (isThrow(g.phase) ? g.state.alive.filter((id) => g.players.includes(id) && !g.state.thrown.includes(id)) : []),
  moveProblem(g, move, userId, tr = t) {
    if (!isThrow(g.phase)) return tr('games.problem.rps.notNow');
    if (move?.kind !== 'throw') return tr('games.problem.common.badAction');
    if (!RPS_HANDS.includes(move.data?.hand)) return tr('games.problem.rps.hand');
    if (!g.state.alive.includes(userId)) return g.players.includes(userId) ? tr('games.problem.rps.out') : tr('games.problem.rps.notPlayer');
    if (g.state.thrown.includes(userId)) return tr('games.problem.rps.already');
    return null;
  },
  apply(g, move, userId) {
    const hands = { ...(g.hidden?.hands || {}), [String(userId)]: move.data.hand };
    const thrown = [...g.state.thrown, userId];
    const secrets = { [userId]: { hand: { round: g.state.round, hand: move.data.hand } } };
    if (g.state.alive.every((id) => thrown.includes(id))) return { ...reveal(g, hands), secrets };
    return { state: { ...g.state, thrown }, hidden: { hands }, keepDeadline: true, secrets };
  },
  onDeadline: (g) => reveal(g, g.hidden?.hands || {}),
  onLeave(g, userId) {
    const alive = g.state.alive.filter((id) => id !== userId);
    const thrown = g.state.thrown.filter((id) => id !== userId);
    const hands = { ...(g.hidden?.hands || {}) };
    delete hands[String(userId)];
    if (!alive.length) return { phase: 'done', state: { ...g.state, alive, thrown }, hidden: { hands: {} }, result: { userId: null, target: g.config.target, none: true } };
    if (alive.length === 1) return { phase: 'done', state: { ...g.state, alive, thrown }, hidden: { hands: {} }, result: { userId: alive[0], target: g.config.target, round: g.state.round } };
    const next = { ...g, state: { ...g.state, alive, thrown }, hidden: { hands } };
    if (alive.every((id) => thrown.includes(id))) return reveal(next, hands);
    return { state: next.state, hidden: next.hidden, keepDeadline: true };
  },
  publicView: (state) => state,
  // 본인이 이번 라운드에 낸 손(공개 전에는 나만 봐요)
  privateView: (state, userId, secrets) => (secrets?.hand && secrets.hand.round === state.round && state.thrown?.includes(userId) ? { hand: secrets.hand.hand } : null),
  phaseLabel: (game) => (game.status === 'running' && game.state?.round > 1 ? t('games.rounds.round', { n: game.state.round }) : ''),

  contentProblem(content, tr = t) {
    const title = String(content?.title ?? '').trim();
    if (title.length > 60) return tr('games.problem.common.titleMax', { max: 60 });
    return null;
  },
  cleanContent: (content) => ({ title: String(content?.title ?? '').trim() }),
  plainText: (content, tr = t) => `✊ ${tr('games.names.rps')}${content.title ? `: ${content.title}` : ''}`,
};

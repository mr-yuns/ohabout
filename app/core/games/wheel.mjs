// 돌림판(바로 결정 A 묶음) 규칙 모듈. 항목 2~12개 가운데 서버가 씨앗으로 한 칸을 뽑아요(design.md 2.1).
// - 올리자마자 1회차를 뽑아요(바로 시작, 돌리는 사람 = 올린 사람). 모든 화면은 이 칸 번호에 멈추도록 그려요.
// - [다시 돌리기]는 같은 카드에 회차를 더해요(5회까지). 설정 "누구나 다시 돌리기"(기본 켜짐)면 방 구성원 누구나, 끄면 올린 사람만.
// - 다시 돌릴 수 있는 동안은 진행 중이에요(씨앗을 감춰야 다음 회차를 미리 알 수 없어요). 마지막으로 돌린 뒤 1분이 지나거나 5회차가 되면 끝나고 씨앗을 공개해요.
// - 항목 글자(사람 이름·직접 쓴 글)는 잠긴 본문(labels)에만 있고, 서버는 개수(config.count)와 칸 비중(config.weights, 선택)만 알아요.
// 이 파일의 사본이 server/src/games/wheel.mjs·server/test/support/games/wheel.mjs 에 있어요. 고치면 함께 맞춰요.

import { t } from '../i18n/index.mjs';

export const WHEEL_MIN = 2;
export const WHEEL_MAX = 12;
export const WHEEL_LABEL_MAX = 20;
export const WHEEL_ROUNDS = 5;
export const WHEEL_RESPIN_MS = 60000;
export const WHEEL_WEIGHT_MAX = 5;

const last = (state) => state.rounds[state.rounds.length - 1];
/**
 * 칸 비중(design.md 2.1 "가중치(선택, 1~5)"): 칸마다 1~5, 비중만큼 원판의 넓이와 뽑힐 몫이 커져요.
 * 비중이 없거나 모두 1이면 예전과 같이 rand.int('spin', count) 하나로 뽑아요(예전 판 다시 계산이 같게).
 */
export const wheelWeights = (config) => (Array.isArray(config?.weights) && config.weights.length === config.count ? config.weights : null);
function spin(rand, config) {
  const weights = wheelWeights(config);
  if (!weights) return rand.int('spin', config.count);
  let k = rand.int('spin', weights.reduce((a, b) => a + b, 0));
  for (let i = 0; i < weights.length; i++) {
    if (k < weights[i]) return i;
    k -= weights[i];
  }
  return weights.length - 1;
}
const finish = (state) => ({ index: last(state).index, rounds: state.rounds.length });

export default {
  type: 'wheel',
  get name() { return t('games.names.wheel'); },
  emoji: '🎡',
  minPlayers: 1,
  maxPlayers: 1,
  dmOk: true,
  // 참가자를 정해 바로 시작할 수 있는 바로 결정 게임(동의 없이 시작해도 결과만 내요). 그 밖의 종류는 모집 카드로만 열어요.
  directStart: true,
  referee: 'none',
  // 바로 시작: 참가자를 따로 정하지 않으면 올린 사람이 돌리는 사람이에요(서버 checkCreate).
  autoStart: true,
  // 다시 돌리기가 겹치지 않게 돌릴 때마다 차례 번호를 올려요(동시에 누르면 하나만 돌아요).
  simultaneous: false,
  turnMs: WHEEL_RESPIN_MS,
  // 다시 돌릴 수 있는 1분은 차례 시간이 아니라 남은 시간 막대를 그리지 않아요(시안과 같음).
  hideTimer: true,

  configProblem(config, tr = t) {
    if (config == null || typeof config !== 'object' || Array.isArray(config)) return tr('games.problem.wheel.config');
    if (!Number.isSafeInteger(config.count) || config.count < WHEEL_MIN || config.count > WHEEL_MAX) return tr('games.problem.common.itemsRange', { min: WHEEL_MIN, max: WHEEL_MAX });
    if (config.anyone !== undefined && typeof config.anyone !== 'boolean') return tr('games.problem.wheel.anyone');
    if (config.weights !== undefined && (!Array.isArray(config.weights) || config.weights.length !== config.count
      || !config.weights.every((w) => Number.isSafeInteger(w) && w >= 1 && w <= WHEEL_WEIGHT_MAX))) return tr('games.problem.wheel.weights', { max: WHEEL_WEIGHT_MAX });
    return null;
  },
  // 비중은 하나라도 1이 아닐 때만 둬요(모두 1이면 예전 판과 같은 설정).
  cleanConfig: (config) => ({ count: config.count, anyone: config.anyone !== false, ...(Array.isArray(config.weights) && config.weights.some((w) => w !== 1) ? { weights: [...config.weights] } : {}) }),

  initial({ config, players, rand }) {
    return { phase: 'spun', state: { rounds: [{ index: spin(rand, config), by: players[0] ?? null }] }, deadlineMs: WHEEL_RESPIN_MS };
  },
  waiting: () => [],
  moveProblem(g, move, userId, tr = t) {
    if (g.phase !== 'spun') return tr('games.problem.wheel.notNow');
    if (move?.kind !== 'spin') return tr('games.problem.common.badAction');
    if (g.state.rounds.length >= WHEEL_ROUNDS) return tr('games.problem.wheel.roundsMax', { n: WHEEL_ROUNDS });
    if (!g.config.anyone && !g.players.includes(userId)) return tr('games.problem.wheel.ownerOnly');
    return null;
  },
  apply(g, move, userId, rand) {
    const state = { rounds: [...g.state.rounds, { index: spin(rand, g.config), by: userId }] };
    if (state.rounds.length >= WHEEL_ROUNDS) return { phase: 'done', state, result: finish(state) };
    return { state, deadlineMs: WHEEL_RESPIN_MS };
  },
  onDeadline: (g) => ({ phase: 'done', state: g.state, result: finish(g.state) }),
  onLeave: (g) => ({ phase: 'done', state: g.state, result: finish(g.state) }),
  publicView: (state) => state,
  privateView: () => null,
  phaseLabel: (game) => (game.status === 'running' && game.state?.rounds?.length ? t('games.rounds.session', { n: game.state.rounds.length }) : ''),

  // 잠긴 본문: 제목 + 항목 글자. 만들 때(game 요청)는 config.count 와 개수가 같아야 해요.
  contentProblem(content, tr = t) {
    const title = String(content?.title ?? '').trim();
    if (title.length > 60) return tr('games.problem.common.titleMax', { max: 60 });
    const labels = content?.labels;
    if (!Array.isArray(labels) || labels.length < WHEEL_MIN || labels.length > WHEEL_MAX) return tr('games.problem.common.itemsRange', { min: WHEEL_MIN, max: WHEEL_MAX });
    if (!labels.every((l) => typeof l === 'string' && l.trim() && l.trim().length <= WHEEL_LABEL_MAX)) return tr('games.problem.common.itemLen', { max: WHEEL_LABEL_MAX });
    if (content.config && content.config.count !== labels.length) return tr('games.problem.common.itemMismatch');
    return null;
  },
  cleanContent: (content) => ({ title: String(content?.title ?? '').trim(), labels: content.labels.map((l) => l.trim()) }),
  plainText: (content, tr = t) => `🎡 ${tr('games.names.wheel')}${content.title ? `: ${content.title}` : ''}${content.labels?.length ? ` / ${content.labels.join(' · ')}` : ''}`,
};

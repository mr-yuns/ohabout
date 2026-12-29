// 주사위(바로 결정 A 묶음) 규칙 모듈(design.md 2.2).
// - 주사위 1~3개(기본 1), 목표: 가장 높은 사람 / 가장 낮은 사람(합으로 견줘요).
// - 각자 [굴리기](30초). 30초 안에 굴리지 않은 사람은 마감 때 서버가 대신 굴려요("자동").
// - 동점이면 동점자끼리 다시 굴려요(2라운드부터, 5라운드까지. 그래도 같으면 동점으로 끝).
// - 바로 굴리기(config.now, 혼자 주사위 `/주사위`): 시작하자마자 서버가 굴려 결과를 내요(동점이면 위와 같이 다음 라운드).
// 1단계(틀 기초)에서 만든 판과 다시 계산이 같게: 설정에 count·reroll 이 없는 예전 판은 주사위 1개·동점 그대로 끝이고,
// 주사위 1개의 굴림 값은 예전과 같은 모양({ value })이에요.
// 이 파일의 사본이 server/src/games/dice.mjs·server/test/support/games/dice.mjs 에 있어요. 고치면 함께 맞춰요.

import { t } from '../i18n/index.mjs';

export const DICE_TURN_MS = 30000;
export const DICE_MAX = 3;
export const DICE_ROUNDS = 5;
const TARGETS = ['high', 'low'];

const roundOf = (state) => state.round || 1;
// 지금 라운드에서 굴릴 사람: 1라운드는 모두, 그 뒤는 동점자
const rollersOf = (g) => (g.state.tied ? g.players.filter((id) => g.state.tied.includes(id)) : g.players);
function rollValue(rand, label, count) {
  if (count <= 1) return { value: rand.int(label, 6) + 1 };
  const faces = Array.from({ length: count }, () => rand.int(label, 6) + 1);
  return { value: faces.reduce((a, b) => a + b, 0), faces };
}

function best(state, rollers, config) {
  const rolled = rollers.filter((id) => state.rolls[String(id)]);
  if (!rolled.length) return { winners: [], value: null };
  const values = rolled.map((id) => state.rolls[String(id)].value);
  const top = config.target === 'low' ? Math.min(...values) : Math.max(...values);
  return { winners: rolled.filter((id) => state.rolls[String(id)].value === top), value: top };
}
// 라운드가 끝났을 때: 동점이면(다시 굴리기 켜짐) 동점자끼리 다음 라운드, 아니면 끝
function settle(state, rollers, config) {
  const out = best(state, rollers, config);
  const round = roundOf(state);
  if (config.reroll && out.winners.length > 1 && round < DICE_ROUNDS) {
    const next = { rolls: {}, round: round + 1, tied: out.winners, past: [...(state.past || []), state.rolls] };
    return { phase: `roll-${round + 1}`, state: next, deadlineMs: DICE_TURN_MS };
  }
  return { phase: 'done', state, result: round > 1 ? { ...out, round } : out };
}

export default {
  type: 'dice',
  get name() { return t('games.names.dice'); },
  emoji: '🎲',
  minPlayers: 1,
  maxPlayers: 10,
  dmOk: true,
  // 참가자를 정해 바로 시작할 수 있는 바로 결정 게임(동의 없이 시작해도 결과만 내요). 그 밖의 종류는 모집 카드로만 열어요.
  directStart: true,
  referee: 'none', // 'none' | 'optional' | 'required'
  simultaneous: true, // 모두 한꺼번에 둠(차례 번호 turnSeq 는 단계가 바뀔 때만 올라감 → 라운드마다 단계 이름이 달라요)
  turnMs: DICE_TURN_MS, // 남은 시간 막대의 전체 길이

  configProblem(config, tr = t) {
    if (config == null) return null;
    if (typeof config !== 'object' || Array.isArray(config)) return tr('games.problem.common.settings', { name: tr('games.names.dice') });
    if (config.target !== undefined && !TARGETS.includes(config.target)) return tr('games.problem.dice.target');
    if (config.count !== undefined && (!Number.isSafeInteger(config.count) || config.count < 1 || config.count > DICE_MAX)) return tr('games.problem.dice.count', { max: DICE_MAX });
    if (config.reroll !== undefined && typeof config.reroll !== 'boolean') return tr('games.problem.dice.reroll');
    if (config.now !== undefined && typeof config.now !== 'boolean') return tr('games.problem.dice.now');
    return null;
  },
  // reroll: 동점 다시 굴리기(기본 켜짐). 화면은 늘 켜서 올리고, 끄면 동점 그대로 끝나요(예전 판과 같은 규칙).
  // now: 바로 굴리기(혼자 주사위 `/주사위`, design.md 2.2 "혼자 굴리기는 /주사위로 바로 결과"). 시작하자마자 서버가 모두를 굴려 결과를 내요.
  //      예전 판과 설정 모양이 같게 켰을 때만 칸을 둬요.
  cleanConfig: (config) => ({ target: config?.target === 'low' ? 'low' : 'high', count: config?.count || 1, reroll: config?.reroll !== false, ...(config?.now === true ? { now: true } : {}) }),

  initial({ config, players, rand }) {
    if (config?.now) {
      const rolls = Object.fromEntries(players.map((id) => [String(id), rollValue(rand, `roll:${id}`, config.count || 1)]));
      return settle({ rolls }, players, config);
    }
    return { phase: 'roll', state: { rolls: {} }, deadlineMs: DICE_TURN_MS };
  },
  // 지금 행동을 기다리는 사람(카드의 "내 차례", 알림)
  waiting: (g) => (String(g.phase || '').startsWith('roll') ? rollersOf(g).filter((id) => !g.state.rolls[String(id)]) : []),

  moveProblem(g, move, userId, tr = t) {
    if (!String(g.phase || '').startsWith('roll')) return tr('games.problem.dice.notNow');
    if (move?.kind !== 'roll') return tr('games.problem.common.badAction');
    if (!g.players.includes(userId)) return tr('games.problem.dice.notPlayer');
    if (!rollersOf(g).includes(userId)) return tr('games.problem.dice.tiedOnly');
    if (g.state.rolls[String(userId)]) return tr('games.problem.dice.already');
    return null;
  },
  apply(g, move, userId, rand) {
    const state = { ...g.state, rolls: { ...g.state.rolls, [String(userId)]: rollValue(rand, 'roll', g.config.count || 1) } };
    const rollers = rollersOf({ ...g, state });
    if (rollers.every((id) => state.rolls[String(id)])) return settle(state, rollers, g.config);
    return { state, keepDeadline: true };
  },
  onDeadline(g, rand) {
    const rolls = { ...g.state.rolls };
    const rollers = rollersOf(g);
    for (const id of rollers) if (!rolls[String(id)]) rolls[String(id)] = { ...rollValue(rand, `auto:${id}`, g.config.count || 1), auto: true };
    return settle({ ...g.state, rolls }, rollers, g.config);
  },
  onLeave(g, userId) {
    const rolls = { ...g.state.rolls };
    delete rolls[String(userId)];
    const players = g.players.filter((id) => id !== userId);
    const state = { ...g.state, rolls, ...(g.state.tied ? { tied: g.state.tied.filter((id) => id !== userId) } : {}) };
    const rollers = rollersOf({ ...g, players, state });
    if (!rollers.length || rollers.every((id) => rolls[String(id)])) return settle(state, rollers, g.config);
    return { state, keepDeadline: true };
  },
  publicView: (state) => state,
  privateView: () => null,
  phaseLabel: (game) => (game.status === 'running' && game.state?.round > 1 ? t('games.rounds.round', { n: game.state.round }) : ''),

  // 잠긴 본문(사람이 읽는 글자): 제목만
  contentProblem(content, tr = t) {
    const title = String(content?.title ?? '').trim();
    if (title.length > 60) return tr('games.problem.common.titleMax', { max: 60 });
    return null;
  },
  cleanContent: (content) => ({ title: String(content?.title ?? '').trim() }),
  plainText: (content, tr = t) => `🎲 ${tr('games.names.dice')}${content.title ? `: ${content.title}` : ''}`,
};

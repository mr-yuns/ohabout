// 제비뽑기(바로 결정 A 묶음) 규칙 모듈(design.md 2.3).
// - 제비 = 참가자 수만큼(사람마다 한 장). 당첨 N장(이름을 붙일 수 있어요: "발표", "간식") + 나머지 꽝.
// - 제비 순서는 시작할 때 서버가 씨앗으로 섞어 정해요(먼저 뽑아도 유불리 없음). 섞은 순서는 서버만 알고(hidden), 끝나면 다시 계산으로 확인해요.
// - [뽑기]를 누른 차례대로 섞은 제비의 다음 장을 받아요. 1분 안에 뽑지 않은 사람은 마감 때 남은 제비를 자리 순서대로 받아요("자동").
// - 공개: 기본은 뽑는 즉시 모두에게(reveal 'each'). "모두 뽑은 뒤 한꺼번에"(reveal 'end')면 뽑은 사람만 자기 제비를 보고(game_secrets),
//   모두 뽑으면 모두에게 같이 공개해요.
// - 당첨 이름(prizes)은 사람이 쓴 글자라 잠긴 본문에만 있어요. 서버는 당첨 수(config.wins)만 알아요.
// 이 파일의 사본이 server/src/games/lots.mjs·server/test/support/games/lots.mjs 에 있어요. 고치면 함께 맞춰요.

import { t } from '../i18n/index.mjs';

export const LOTS_TURN_MS = 60000;
export const LOTS_MAX = 20;
export const LOTS_PRIZE_MAX = 20;
const REVEALS = ['each', 'end'];

// 제비 번호: 0..wins-1 은 당첨(이름 칸 번호), -1 은 꽝
function deckOf(players, wins, rand) {
  const tickets = players.map((_, i) => (i < wins ? i : -1));
  return rand.shuffle('deck', tickets);
}
const ticketOf = (hidden, order) => (hidden?.deck?.[order] ?? -1);

// 모두 뽑았으면 끝: 숨겨 둔 제비를 모두 공개하고 당첨자를 정해요.
function finish(g, picks) {
  const shown = Object.fromEntries(Object.entries(picks).map(([id, p]) => [id, { ...p, ticket: ticketOf(g.hidden, p.order) }]));
  const winners = Object.entries(shown).filter(([, p]) => p.ticket >= 0).sort((a, b) => a[1].ticket - b[1].ticket).map(([id]) => Number(id));
  const drawn = Object.keys(shown).length;
  const total = g.hidden?.deck?.length || 0;
  const unclaimed = (g.hidden?.deck || []).slice(drawn).filter((t) => t >= 0).length;
  return { phase: 'done', state: { ...g.state, picks: shown, drawn }, result: { winners, ...(unclaimed ? { unclaimed } : {}), total } };
}
function take(g, picks, userId, auto) {
  const order = Object.keys(picks).length;
  const pick = { order, ...(auto ? { auto: true } : {}) };
  if (g.config.reveal !== 'end') pick.ticket = ticketOf(g.hidden, order);
  return { ...picks, [String(userId)]: pick };
}

export default {
  type: 'lots',
  get name() { return t('games.names.lots'); },
  emoji: '🎟️',
  minPlayers: 2,
  maxPlayers: LOTS_MAX,
  dmOk: false,
  // 참가자를 정해 바로 시작할 수 있는 바로 결정 게임(동의 없이 시작해도 결과만 내요). 그 밖의 종류는 모집 카드로만 열어요.
  directStart: true,
  referee: 'none',
  simultaneous: true,
  turnMs: LOTS_TURN_MS,

  configProblem(config, tr = t) {
    if (config == null || typeof config !== 'object' || Array.isArray(config)) return tr('games.problem.lots.config');
    if (!Number.isSafeInteger(config.wins) || config.wins < 1 || config.wins >= LOTS_MAX) return tr('games.problem.lots.wins', { max: LOTS_MAX - 1 });
    if (config.reveal !== undefined && !REVEALS.includes(config.reveal)) return tr('games.problem.lots.reveal');
    return null;
  },
  cleanConfig: (config) => ({ wins: config.wins, reveal: config.reveal === 'end' ? 'end' : 'each' }),

  initial({ config, players, rand }) {
    // 당첨 수가 참가자 수 이상이면 모두 당첨이 되지 않게 한 장은 꽝으로 남겨요.
    const wins = Math.min(config.wins, Math.max(players.length - 1, 1));
    return { phase: 'draw', state: { picks: {}, drawn: 0, total: players.length, wins }, hidden: { deck: deckOf(players, wins, rand) }, deadlineMs: LOTS_TURN_MS };
  },
  waiting: (g) => (g.phase === 'draw' ? g.players.filter((id) => !g.state.picks[String(id)]) : []),
  moveProblem(g, move, userId, tr = t) {
    if (g.phase !== 'draw') return tr('games.problem.lots.notNow');
    if (move?.kind !== 'draw') return tr('games.problem.common.badAction');
    if (!g.players.includes(userId)) return tr('games.problem.lots.notPlayer');
    if (g.state.picks[String(userId)]) return tr('games.problem.lots.already');
    return null;
  },
  apply(g, move, userId) {
    const picks = take(g, g.state.picks, userId, false);
    const order = picks[String(userId)].order;
    const secrets = g.config.reveal === 'end' ? { [userId]: { ticket: ticketOf(g.hidden, order) } } : undefined;
    if (g.players.every((id) => picks[String(id)])) return { ...finish(g, picks), secrets };
    return { state: { ...g.state, picks, drawn: Object.keys(picks).length }, keepDeadline: true, secrets };
  },
  onDeadline(g) {
    let picks = g.state.picks;
    for (const id of g.players) if (!picks[String(id)]) picks = take(g, picks, id, true);
    return finish(g, picks);
  },
  onLeave(g, userId) {
    const players = g.players.filter((id) => id !== userId);
    if (!players.length || players.every((id) => g.state.picks[String(id)])) return finish({ ...g, players }, g.state.picks);
    return { state: g.state, keepDeadline: true };
  },
  publicView: (state) => state,
  // 한꺼번에 공개하는 판: 뽑은 사람은 자기 제비만 먼저 봐요.
  privateView: (state, userId, secrets) => (secrets && typeof secrets.ticket === 'number' ? { ticket: secrets.ticket } : null),

  contentProblem(content, tr = t) {
    const title = String(content?.title ?? '').trim();
    if (title.length > 60) return tr('games.problem.common.titleMax', { max: 60 });
    const prizes = content?.prizes;
    if (prizes !== undefined) {
      if (!Array.isArray(prizes) || prizes.length > LOTS_MAX) return tr('games.problem.lots.prizes');
      if (!prizes.every((p) => typeof p === 'string' && p.trim().length <= LOTS_PRIZE_MAX)) return tr('games.problem.lots.prizeLen', { max: LOTS_PRIZE_MAX });
      if (content.config && prizes.length > content.config.wins) return tr('games.problem.lots.prizeMany');
    }
    return null;
  },
  cleanContent: (content) => ({
    title: String(content?.title ?? '').trim(),
    ...(Array.isArray(content?.prizes) && content.prizes.some((p) => p.trim()) ? { prizes: content.prizes.map((p) => p.trim()) } : {}),
  }),
  plainText: (content, tr = t) => `🎟️ ${tr('games.names.lots')}${content.title ? `: ${content.title}` : ''}`,
};

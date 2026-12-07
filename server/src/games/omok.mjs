// 오목(실력 대결 C 묶음) 규칙 모듈(design.md 4.2, arch.md 6.2).
// - 15×15, 자유 규칙: 같은 색 다섯 줄 이상(6목 이상도)이면 이겨요. 금수(33·44·장목 금지)는 없어요. 판이 다 차면 비겨요.
// - 두 사람. 모집 카드(도전 대기)로 올리고, 상대가 [도전](지정한 상대면 [수락])을 누르면 바로 시작해요(startWhenFull).
//   지정한 상대(config.opponent)가 있으면 그 사람만 받을 수 있어요(1:1 대화·"지영이랑 오목 두자").
// - 흑(먼저 둠)은 시작할 때 서버가 씨앗으로 뽑아요(공정성 확인).
// - 수당 60초. 마감까지 두지 않으면 수를 두지 않고 차례만 넘어가요(시간 초과). 시간 초과 3번이면 져요.
// - 무르기: 사람마다 한 번 요청할 수 있어요(받든 거절하든 한 번). 내가 방금 둔 수만, 상대가 아직 두기 전에 요청해요.
//   상대가 [받기]면 내 수를 거두고 내가 다시 둬요. [거절]하거나 30초 안에 답하지 않으면 상대 차례가 그대로 이어져요.
// - [기권]은 두 사람 누구나 언제든(진행 중) 할 수 있어요. 진행 중 나가면 상대가 이겨요.
// - 서버가 차례(turnSeq)·빈 칸·승리를 판정해요. 같은 차례 번호로 겹쳐 보낸 두 번째 수는 서버가 409 로 막아요(동시 두기 막기).
// 공개 상태: { black, white, turn: 'b'|'w', stones: [[x, y, 'b'|'w'], …](둔 순서 = 기보), timeouts: { b, w }, undoUsed: { b, w },
//            undoable: 'b'|'w'|null(방금 둔 사람, 무르기를 요청할 수 있음), ask: 'b'|'w'|null(무르기를 요청한 사람), note: 마지막 일 }
// 결과: { winner: 사용자 번호|null, color: 'b'|'w'|null, reason: 'five'|'resign'|'timeout'|'leave'|'draw', line?: [[x,y],[x,y]], count: 수 }
// 이 파일의 사본이 server/src/games/omok.mjs·server/test/support/games/omok.mjs 에 있어요. 고치면 함께 맞춰요.

import { t } from '../i18n/index.mjs';

export const OMOK_SIZE = 15;
export const OMOK_TURN_MS = 60000;
export const OMOK_UNDO_MS = 30000;
export const OMOK_TIMEOUTS = 3; // 시간 초과 이만큼이면 져요
const COLORS = ['b', 'w'];
const other = (c) => (c === 'b' ? 'w' : 'b');
const DIRS = [[1, 0], [0, 1], [1, 1], [1, -1]];

/** 둔 돌 목록 → 칸 배열(길이 225, 값 'b'|'w'|'') */
export function boardOf(stones = []) {
  const cells = Array(OMOK_SIZE * OMOK_SIZE).fill('');
  for (const [x, y, c] of stones) cells[y * OMOK_SIZE + x] = c;
  return cells;
}
const inside = (x, y) => x >= 0 && y >= 0 && x < OMOK_SIZE && y < OMOK_SIZE;

/**
 * (x, y)에 c 를 둔 판에서 이어진 가장 긴 줄(다섯 이상이면 이김). 6목 이상도 이 줄 그대로 이겨요(자유 규칙).
 * @returns {{ length: number, line: [[x,y],[x,y]] } | null}  다섯 줄이 없으면 null
 */
export function fiveAt(cells, x, y, c) {
  let best = null;
  for (const [dx, dy] of DIRS) {
    let a = 0;
    while (inside(x - (a + 1) * dx, y - (a + 1) * dy) && cells[(y - (a + 1) * dy) * OMOK_SIZE + (x - (a + 1) * dx)] === c) a++;
    let b = 0;
    while (inside(x + (b + 1) * dx, y + (b + 1) * dy) && cells[(y + (b + 1) * dy) * OMOK_SIZE + (x + (b + 1) * dx)] === c) b++;
    const length = a + b + 1;
    if (length >= 5 && (!best || length > best.length)) best = { length, line: [[x - a * dx, y - a * dy], [x + b * dx, y + b * dy]] };
  }
  return best;
}

const idOf = (state, c) => (c === 'b' ? state.black : state.white);
const colorOf = (state, userId) => (state.black === userId ? 'b' : state.white === userId ? 'w' : null);
const play = (state) => ({ phase: 'play', state, deadlineMs: OMOK_TURN_MS });
const win = (state, c, reason, extra = {}) => ({ phase: 'done', state: { ...state, ask: null, undoable: null }, result: { winner: idOf(state, c), color: c, reason, ...extra, count: state.stones.length } });

export default {
  type: 'omok',
  get name() { return t('games.names.omok'); },
  emoji: '⚫',
  minPlayers: 2,
  maxPlayers: 2,
  dmOk: true,
  referee: 'none',
  simultaneous: false, // 수마다 차례 번호가 올라요
  turnMs: OMOK_TURN_MS,
  turnMsOf: (game) => (game?.phase === 'undo' ? OMOK_UNDO_MS : OMOK_TURN_MS), // 남은 시간 막대 전체 길이(무르기 답은 30초)
  startWhenFull: true, // 두 번째 사람이 [도전]·[수락]하면 그 사람의 앱이 보탠 salt 로 바로 시작
  get openLabel() { return t('games.pill.omokOpen'); },

  configProblem(config, tr = t) {
    if (config == null) return null;
    if (typeof config !== 'object' || Array.isArray(config)) return tr('games.problem.common.settings', { name: tr('games.names.omok') });
    if (config.opponent != null && (!Number.isSafeInteger(config.opponent) || config.opponent <= 0)) return tr('games.problem.omok.opponent');
    return null;
  },
  cleanConfig: (config) => ({ opponent: Number.isSafeInteger(config?.opponent) && config.opponent > 0 ? config.opponent : null }),
  /** 지정한 상대(서버가 방 구성원인지 보고, 그 사람만 참가할 수 있어요) */
  invitees: (config) => (config?.opponent ? [config.opponent] : []),

  initial({ players, rand }) {
    const first = rand.int('black', 2);
    const state = {
      black: players[first], white: players[1 - first], turn: 'b', stones: [],
      timeouts: { b: 0, w: 0 }, undoUsed: { b: false, w: false }, undoable: null, ask: null, note: null,
    };
    return play(state);
  },
  waiting(g) {
    const st = g.state;
    if (g.phase === 'play') return [idOf(st, st.turn)].filter((id) => g.players.includes(id));
    if (g.phase === 'undo') return [idOf(st, other(st.ask))].filter((id) => g.players.includes(id));
    return [];
  },
  moveProblem(g, move, userId, tr = t) {
    const st = g.state;
    const me = colorOf(st, userId);
    if (!me || !g.players.includes(userId)) return tr('games.problem.omok.playersOnly');
    if (g.phase !== 'play' && g.phase !== 'undo') return tr('games.problem.omok.notNow');
    const kind = move?.kind;
    if (kind === 'resign') return null;
    if (kind === 'place') {
      if (g.phase === 'undo') return tr('games.problem.omok.answerUndo');
      if (st.turn !== me) return tr('games.problem.omok.oppTurn');
      const { x, y } = move.data || {};
      if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y) || !inside(x, y)) return tr('games.problem.omok.inside');
      if (boardOf(st.stones)[y * OMOK_SIZE + x]) return tr('games.problem.omok.occupied');
      return null;
    }
    if (kind === 'undo') {
      if (g.phase !== 'play') return tr('games.problem.omok.undoAsked');
      if (st.undoUsed[me]) return tr('games.problem.omok.undoOnce');
      if (st.undoable !== me) return tr('games.problem.omok.undoOwn');
      return null;
    }
    if (kind === 'undo-answer') {
      if (g.phase !== 'undo') return tr('games.problem.omok.noUndo');
      if (st.ask === me) return tr('games.problem.omok.askerTurn');
      if (typeof move.data?.accept !== 'boolean') return tr('games.problem.omok.acceptReject');
      return null;
    }
    return tr('games.problem.common.badAction');
  },
  apply(g, move, userId) {
    const st = g.state;
    const me = colorOf(st, userId);
    if (move.kind === 'resign') return win(st, other(me), 'resign');
    if (move.kind === 'place') {
      const { x, y } = move.data;
      const stones = [...st.stones, [x, y, me]];
      const next = { ...st, stones, turn: other(me), undoable: me, note: null };
      const five = fiveAt(boardOf(stones), x, y, me);
      if (five) return win(next, me, 'five', { line: five.line, length: five.length });
      if (stones.length >= OMOK_SIZE * OMOK_SIZE) return { phase: 'done', state: { ...next, undoable: null }, result: { winner: null, color: null, reason: 'draw', count: stones.length } };
      return play(next);
    }
    if (move.kind === 'undo') return { phase: 'undo', state: { ...st, ask: me, undoUsed: { ...st.undoUsed, [me]: true }, note: null }, deadlineMs: OMOK_UNDO_MS };
    // 무르기 답: 받으면 요청한 사람의 마지막 돌을 거두고 그 사람이 다시 둬요. 거절이면 답한 사람 차례가 이어져요.
    const asker = st.ask;
    if (move.data.accept) return play({ ...st, stones: st.stones.slice(0, -1), turn: asker, ask: null, undoable: null, note: { kind: 'undo', c: asker, accepted: true } });
    return play({ ...st, ask: null, undoable: null, note: { kind: 'undo', c: asker, accepted: false } });
  },
  onDeadline(g) {
    const st = g.state;
    // 무르기 요청에 답하지 않음: 거절과 같아요(답할 사람 차례가 새 60초로 이어져요).
    if (g.phase === 'undo') return play({ ...st, ask: null, undoable: null, note: { kind: 'undo', c: st.ask, accepted: false, auto: true } });
    // 시간 초과: 수를 두지 않고 차례만 넘겨요. 세 번째면 져요.
    const c = st.turn;
    const timeouts = { ...st.timeouts, [c]: (st.timeouts[c] || 0) + 1 };
    const next = { ...st, timeouts, turn: other(c), undoable: null, note: { kind: 'timeout', c } };
    if (timeouts[c] >= OMOK_TIMEOUTS) return win(next, other(c), 'timeout');
    return play(next);
  },
  onLeave(g, userId) {
    const c = colorOf(g.state, userId);
    return win(g.state, c ? other(c) : 'b', 'leave');
  },
  publicView: (state) => state,
  privateView: () => null,
  phaseLabel: (game) => (game.status !== 'running' ? '' : game.phase === 'undo' ? t('games.pill.undo') : game.state?.turn === 'w' ? t('games.pill.white') : t('games.pill.black')),

  contentProblem(content, tr = t) {
    const title = String(content?.title ?? '').trim();
    if (title.length > 60) return tr('games.problem.common.titleMax', { max: 60 });
    return null;
  },
  cleanContent: (content) => ({ title: String(content?.title ?? '').trim() }),
  plainText: (content, tr = t) => `⚫ ${tr('games.names.omok')}${content.title ? `: ${content.title}` : ''}`,
};

export { COLORS as OMOK_COLORS };

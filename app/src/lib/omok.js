// 오목 카드의 화면 공용 규칙(Mac components/Omok.jsx·폰 mobile/src/ui/OmokFull.jsx 가 같이 씀). 규칙 판정은 서버(core/games/omok.mjs)가 해요.
import { OMOK_SIZE, OMOK_TIMEOUTS } from '../../core/games/omok.mjs';
import { t } from '../../core/i18n/index.mjs';
import { tTable } from './tTable.js';

export { OMOK_SIZE, OMOK_TIMEOUTS };
export const OMOK_COLOR_NAMES = tTable('games.omok.color', ['b', 'w']);

/** 칸 이름(읽기·안내): 위에서 y+1 번째 줄, 왼쪽에서 x+1 번째 칸 → "8행 12열" */
export const omokCellName = (x, y) => t('games.omok.cell', { row: y + 1, col: x + 1 });
/** 기보 한 줄: "23수 흑 8행 12열" */
export const omokMoveText = (stone, n) => (stone ? t('games.omok.move', { n, color: OMOK_COLOR_NAMES[stone[2]], cell: omokCellName(stone[0], stone[1]) }) : '');
/** n 수까지의 돌(다시 보기) */
export const omokStonesAt = (stones = [], n = stones.length) => stones.slice(0, Math.max(0, Math.min(n, stones.length)));
/** 칸 → 'b'|'w'|'' 찾기 표 */
export function omokCells(stones = []) {
  const map = new Map();
  for (const [x, y, c] of stones) map.set(y * OMOK_SIZE + x, c);
  return map;
}

/**
 * 머리 아래 두 사람 줄(흑 먼저): { userId, color, on(지금 차례), timeouts, me }
 * 모집 중이면 흑백이 아직 없어 참가자 순서대로 color null 로 보여요.
 */
export function omokSeats(game, meId = null) {
  const st = game?.state || {};
  if (!st.black) return (game?.players || []).map((p) => ({ userId: p.userId, color: null, on: false, timeouts: 0, me: p.userId === meId }));
  const running = game.status === 'running';
  const turn = running ? (game.phase === 'undo' ? (st.ask === 'b' ? 'w' : 'b') : st.turn) : null;
  return ['b', 'w'].map((c) => {
    const userId = c === 'b' ? st.black : st.white;
    return { userId, color: c, on: turn === c, timeouts: st.timeouts?.[c] || 0, me: userId === meId };
  });
}
/** 내 돌 색('b'|'w'|null) */
export const omokColorOf = (game, meId) => (game?.state?.black === meId ? 'b' : game?.state?.white === meId ? 'w' : null);
/** 내가 지금 돌을 둘 수 있는지 */
export const omokCanPlace = (game, meId) => game?.status === 'running' && game.phase === 'play' && omokColorOf(game, meId) === game.state?.turn && (game.waiting || []).includes(meId);

/** 카드 안내 한 줄(시간 초과·무르기 결과·무르기 요청 중) */
export function omokNote(game, nameOf, meId = null) {
  const st = game?.state || {};
  const idOf = (c) => (c === 'b' ? st.black : st.white);
  const mine = (c) => idOf(c) === meId;
  if (game?.status === 'running' && game.phase === 'undo') {
    const asker = st.ask === 'b' ? st.black : st.white;
    return asker === meId ? t('games.omok.note.undoMine') : t('games.omok.note.undoOther', { name: nameOf(asker) });
  }
  const n = st.note;
  if (!n) return '';
  if (n.kind === 'timeout') return t(mine(n.c) ? 'games.omok.note.timeoutMine' : 'games.omok.note.timeoutOther', { name: nameOf(idOf(n.c)) });
  if (n.kind === 'undo') return n.accepted ? t(mine(n.c) ? 'games.omok.note.undoneMine' : 'games.omok.note.undoneOther', { name: nameOf(idOf(n.c)) }) : n.auto ? t('games.omok.note.undoAuto')
    : mine(n.c === 'b' ? 'w' : 'b') ? t('games.omok.note.undoDeclined') : t('games.omok.note.undoDeclinedBy', { name: nameOf(idOf(n.c === 'b' ? 'w' : 'b')) }); // 거절한 사람은 부탁한 사람의 상대(PA3c-10)
  return '';
}

/**
 * 결과 한 줄: 이긴 사람 먼저, 그 뒤에 까닭("회사 직원님이 이겼어요 · 흑 다섯 줄 · 10수", "내가 이겼어요 · 지영님 기권").
 * meId 가 있으면 나는 '내가'·'나'로 써요(카드 제목 "지영 vs 나"와 맞춤).
 */
export function omokResultText(game, nameOf, meId = null) {
  const r = game?.result;
  if (!r) return '';
  if (r.stopped) return t('games.result.stopped');
  if (r.reason === 'draw') return t('games.omok.result.draw');
  const st = game.state || {};
  const loser = r.winner === st.black ? st.white : st.black;
  const who = { winnerMe: r.winner === meId, winner: nameOf(r.winner), loserMe: loser === meId, loser: nameOf(loser) };
  if (r.reason === 'five') return t('games.omok.result.five', { ...who, color: OMOK_COLOR_NAMES[r.color], length: r.length, count: r.count });
  if (r.reason === 'timeout') return t('games.omok.result.timeout', { ...who, max: OMOK_TIMEOUTS });
  if (r.reason === 'resign') return t('games.omok.result.resign', who);
  if (r.reason === 'leave') return t('games.omok.result.leave', who);
  return t('games.omok.result.won', who);
}

/** 제목이 없을 때의 카드 제목("지영 vs 나", 흑 먼저). 흑백이 정해지기 전이면 '' */
export function omokTitle(game, nameOf, meId = null) {
  const st = game?.state || {};
  if (!st.black) return '';
  const n = (id) => (id === meId ? t('games.omok.me') : nameOf(id));
  return `${n(st.black)} vs ${n(st.white)}`;
}

/** 경과 시간("12분") */
export function omokDuration(game) {
  if (!game?.startedAt || !game?.endedAt) return '';
  const sec = Math.max(1, Math.round((Date.parse(game.endedAt) - Date.parse(game.startedAt)) / 1000));
  return sec >= 60 ? t('games.omok.minutes', { n: Math.round(sec / 60) }) : t('games.omok.seconds', { n: sec });
}

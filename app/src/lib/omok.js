// 오목 카드의 화면 공용 규칙(Mac components/Omok.jsx·폰 mobile/src/ui/OmokFull.jsx 가 같이 씀). 규칙 판정은 서버(core/games/omok.mjs)가 해요.
import { OMOK_SIZE, OMOK_TIMEOUTS } from '../../core/games/omok.mjs';

export { OMOK_SIZE, OMOK_TIMEOUTS };
export const OMOK_COLOR_NAMES = { b: '흑', w: '백' };

/** 칸 이름(읽기·안내): 위에서 y+1 번째 줄, 왼쪽에서 x+1 번째 칸 → "8행 12열" */
export const omokCellName = (x, y) => `${y + 1}행 ${x + 1}열`;
/** 기보 한 줄: "23수 흑 8행 12열" */
export const omokMoveText = (stone, n) => (stone ? `${n}수 ${OMOK_COLOR_NAMES[stone[2]]} ${omokCellName(stone[0], stone[1])}` : '');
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
  const who = (c) => {
    const id = c === 'b' ? st.black : st.white;
    return id === meId ? '내' : `${nameOf(id)}님`;
  };
  if (game?.status === 'running' && game.phase === 'undo') {
    const asker = st.ask === 'b' ? st.black : st.white;
    return asker === meId ? '무르기를 요청했어요. 상대의 답을 기다리는 중' : `${nameOf(asker)}님이 방금 둔 수를 무르자고 해요`;
  }
  const n = st.note;
  if (!n) return '';
  if (n.kind === 'timeout') return `${who(n.c) === '내' ? '내가' : `${who(n.c)}이`} 시간을 넘겨 차례가 넘어갔어요(초과 ${st.timeouts?.[n.c] || 0}/${OMOK_TIMEOUTS})`;
  if (n.kind === 'undo') return n.accepted ? `무르기를 받아 ${who(n.c)} 수를 거뒀어요` : n.auto ? '무르기에 답이 없어 그대로 이어가요' : '무르기를 거절했어요';
  return '';
}

/**
 * 결과 한 줄: 이긴 사람 먼저, 그 뒤에 까닭("회사 직원님이 이겼어요 · 흑 다섯 줄 · 10수", "내가 이겼어요 · 지영님 기권").
 * meId 가 있으면 나는 '내가'·'나'로 써요(카드 제목 "지영 vs 나"와 맞춤).
 */
export function omokResultText(game, nameOf, meId = null) {
  const r = game?.result;
  if (!r) return '';
  if (r.stopped) return '여기서 끝냈어요';
  if (r.reason === 'draw') return '판이 다 차서 비겼어요';
  const st = game.state || {};
  const loser = r.winner === st.black ? st.white : st.black;
  const won = r.winner === meId ? '내가 이겼어요' : `${nameOf(r.winner)}님이 이겼어요`;
  const lost = loser === meId ? '나' : `${nameOf(loser)}님`;
  if (r.reason === 'five') return `${won} · ${OMOK_COLOR_NAMES[r.color]} ${r.length > 5 ? `${r.length}목` : '다섯 줄'} · ${r.count}수`;
  if (r.reason === 'timeout') return `${won} · ${lost} 시간 초과 ${OMOK_TIMEOUTS}번`;
  if (r.reason === 'resign') return `${won} · ${lost} 기권`;
  if (r.reason === 'leave') return `${won} · ${lost} 나감`;
  return won;
}

/** 제목이 없을 때의 카드 제목("지영 vs 나", 흑 먼저). 흑백이 정해지기 전이면 '' */
export function omokTitle(game, nameOf, meId = null) {
  const st = game?.state || {};
  if (!st.black) return '';
  const n = (id) => (id === meId ? '나' : nameOf(id));
  return `${n(st.black)} vs ${n(st.white)}`;
}

/** 경과 시간("12분") */
export function omokDuration(game) {
  if (!game?.startedAt || !game?.endedAt) return '';
  const sec = Math.max(1, Math.round((Date.parse(game.endedAt) - Date.parse(game.startedAt)) / 1000));
  return sec >= 60 ? `${Math.round(sec / 60)}분` : `${sec}초`;
}

// 사다리 게임(#12)의 모양 확인·만들기·길 따라가기와 옛 앱용 본문. 잠그기 계층(content.mjs)과 화면(Ladder.jsx)이 같이 씁니다(암호 계산 없음).
// 사다리(참가자·결과·가로줄)는 만든 사람의 앱이 정해 글과 함께 잠가 올립니다. 서버는 사다리인지도 모릅니다.
// 이 파일의 사본이 server/test/support/ 에 있습니다. 고치면 사본도 같게 맞춥니다.
//
// 모양: { title?, players: [이름], results: [결과], rows, rungs: [[줄, 칸], …] }
//   rows  가로줄을 놓을 수 있는 줄 수. rungs 의 [r, c] 는 r 번째 줄에서 c 번째와 c+1 번째 세로줄을 잇는 가로줄입니다.
//   같은 줄에서 이웃한 가로줄(c 와 c+1)은 놓지 않습니다(한 세로줄에서 양쪽으로 갈라지지 않게).

import { koT } from './i18n/index.mjs';

export const LADDER_MIN = 2;
export const LADDER_MAX = 10;
export const LADDER_LABEL_MAX = 30; // 참가자·결과 하나의 글자 수
export const LADDER_TITLE_MAX = 60;
export const LADDER_ROWS = 10; // 새로 만드는 사다리의 줄 수
const ROWS_MIN = 3;
const ROWS_MAX = 30;

const labels = (list) => (Array.isArray(list) ? list.map((v) => String(v ?? '').trim()) : []);

/**
 * 사다리 모양을 확인합니다. 문제가 있으면 안내 문구, 없으면 null.
 * needRungs: false 면(만들기 전) 참가자·결과만 봅니다. fresh: 새로 만드는 사다리면 결과가 모두 같지 않아야 합니다
 * (모두 "꽝"이면 아무도 걸리지 않음. 이미 올라온 옛 사다리는 그대로 엽니다).
 */
export function ladderIssue(ladder, { needRungs = true, fresh = false } = {}) {
  const shape = { key: 'core.ladder.shape' };
  if (!ladder || typeof ladder !== 'object' || Array.isArray(ladder)) return { key: 'core.ladder.invalid' };
  if (String(ladder.title ?? '').trim().length > LADDER_TITLE_MAX) return { key: 'core.ladder.titleMax', params: { max: LADDER_TITLE_MAX } };
  const players = labels(ladder.players);
  const results = labels(ladder.results);
  if (players.length < LADDER_MIN || players.some((p) => !p)) return { key: 'core.ladder.playersMin', params: { min: LADDER_MIN } };
  if (players.length > LADDER_MAX) return { key: 'core.ladder.playersMax', params: { max: LADDER_MAX } };
  if (results.length !== players.length || results.some((r) => !r)) return { key: 'core.ladder.resultsFill' };
  if ([...players, ...results].some((v) => v.length > LADDER_LABEL_MAX)) return { key: 'core.ladder.labelMax', params: { max: LADDER_LABEL_MAX } };
  if (new Set(players).size !== players.length) return { key: 'core.ladder.dupPlayer' };
  if (fresh && new Set(results).size < 2) return { key: 'core.ladder.allSame' };
  if (!needRungs) return null;
  const { rows, rungs } = ladder;
  if (!Number.isSafeInteger(rows) || rows < ROWS_MIN || rows > ROWS_MAX || !Array.isArray(rungs)) return shape;
  const seen = new Set();
  for (const r of rungs) {
    if (!Array.isArray(r) || r.length !== 2 || !Number.isSafeInteger(r[0]) || !Number.isSafeInteger(r[1])) return shape;
    const [row, col] = r;
    if (row < 0 || row >= rows || col < 0 || col >= players.length - 1) return shape;
    const key = `${row}:${col}`;
    if (seen.has(key) || seen.has(`${row}:${col - 1}`) || seen.has(`${row}:${col + 1}`)) return shape;
    seen.add(key);
  }
  return null;
}

/** 안내 문구(t 로 그림, 기본은 한국어). 문제가 없으면 null. 던지는 쪽은 ladderIssue 의 key·params 를 오류에 싣습니다. */
export function ladderProblem(ladder, opts, t = koT) {
  const issue = ladderIssue(ladder, opts);
  return issue ? t(issue.key, issue.params) : null;
}

/** 확인을 거친 사다리를 잠글 모양으로 다듬습니다(가로줄은 줄·칸 순서로). */
export function cleanLadder(ladder) {
  const title = String(ladder.title ?? '').trim();
  return {
    ...(title ? { title } : {}),
    players: labels(ladder.players),
    results: labels(ladder.results),
    rows: ladder.rows,
    rungs: ladder.rungs.map(([r, c]) => [r, c]).sort((a, b) => a[0] - b[0] || a[1] - b[1]),
  };
}

/**
 * 가로줄을 무작위로 놓습니다. rand 는 [0, 1) 난수(시험에서는 정해진 값을 넣음).
 * 먼저 칸마다 빈 줄 하나에 가로줄을 하나씩 놓고(모든 칸이 섞이게. 왼쪽 칸이 앞서 쓴 줄은 하나뿐이라 늘 빈 줄이 있음),
 * 그다음 남은 자리마다 열에 넷쯤의 확률로 더 놓습니다. 같은 줄에서 이웃한 자리는 비웁니다.
 */
export function makeRungs(n, rand = Math.random, rows = LADDER_ROWS) {
  const has = new Set();
  const free = (row, col) => !has.has(`${row}:${col - 1}`) && !has.has(`${row}:${col}`) && !has.has(`${row}:${col + 1}`);
  const pick = (list) => list[Math.min(list.length - 1, Math.floor(rand() * list.length))];
  for (let col = 0; col < n - 1; col++) {
    const spots = [...Array(rows).keys()].filter((row) => free(row, col));
    if (spots.length) has.add(`${pick(spots)}:${col}`);
  }
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < n - 1; col++) if (free(row, col) && rand() < 0.4) has.add(`${row}:${col}`);
  }
  return { rows, rungs: [...has].map((k) => k.split(':').map(Number)).sort((a, b) => a[0] - b[0] || a[1] - b[1]) };
}

/**
 * start 번째 참가자의 길. points 는 [세로줄 번호, 높이] 꼭짓점(높이 0 이 맨 위, rows + 1 이 맨 아래). end 는 도착한 결과 번호.
 */
export function tracePath(ladder, start) {
  const has = new Set(ladder.rungs.map(([r, c]) => `${r}:${c}`));
  let pos = start;
  const points = [[pos, 0]];
  for (let row = 0; row < ladder.rows; row++) {
    const y = row + 1;
    if (has.has(`${row}:${pos}`)) { points.push([pos, y], [pos + 1, y]); pos += 1; }
    else if (has.has(`${row}:${pos - 1}`)) { points.push([pos, y], [pos - 1, y]); pos -= 1; }
  }
  points.push([pos, ladder.rows + 1]);
  return { end: pos, points };
}

/** 참가자마다 도착한 결과 번호. 사다리는 늘 한 사람에 한 결과로 맞물립니다. */
export const ladderOutcome = (ladder) => ladder.players.map((_, i) => tracePath(ladder, i).end);

/** 결과를 무작위 순서로 섞습니다(Fisher–Yates). 적은 순서대로 두면 첫 참가자(만든 사람) 아래에 "당첨"이 놓여 보이므로 올리기 전에 섞습니다. */
export function shuffled(list, rand = Math.random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(rand() * (i + 1)));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** 결과 요약: 같은 결과는 묶어 개수로("당첨 · 꽝 2개"). 참가자와 나란히 적으면 누가 무엇에 걸렸는지처럼 읽히므로 순서를 드러내지 않습니다. */
export function resultSummary(results) {
  const counts = new Map();
  for (const r of results) counts.set(r, (counts.get(r) || 0) + 1);
  return [...counts].map(([r, n]) => (n > 1 ? `${r} ${n}개` : r)).join(' · '); // hangul-ok: 옛 앱이 읽는 본문 조각(wire)
}

/** 사다리를 모르는 앱(옛 Mac 앱·폰)과 찾기에 보이는 본문(누가 무엇에 걸렸는지는 적지 않음) */
// hangul-ok-start: 옛 앱·찾기가 읽는 본문(기기를 떠나는 글이라 한국어를 지킴)
export const ladderText = (ladder) => [
  `🪜 사다리 게임${ladder.title ? `: ${ladder.title}` : ''}`,
  `참가: ${ladder.players.join(', ')}`,
  `결과: ${resultSummary(ladder.results)}`,
  '(새 Mac 앱에서 사다리를 탈 수 있어요)',
].join('\n');
// hangul-ok-end

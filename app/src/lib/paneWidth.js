// 대화 오른쪽 칸(보조 에이전트·파일·작업 정보)의 너비. 이 Mac 에 기억하고, 보조 에이전트와 파일 칸은 같은 자리에서 바뀌어 한 값을 함께 써요.
// 변경 사항 칸은 자기 값을 따로 가져요(review.js REVIEW_W). 시험: test/paneWidth.test.mjs
import { INFO_PANE_W, SOLO_MIN } from './sessionInfo.js';

export const PANE_W = { detail: { min: 360, def: 404, max: 960 }, info: { min: INFO_PANE_W, def: INFO_PANE_W, max: 560 } };
const keyOf = (kind) => `solo.paneWidth.${kind}`;

export function readPaneWidth(storage, kind) {
  const { min, def, max } = PANE_W[kind];
  let n = 0;
  try { n = Number(storage?.getItem?.(keyOf(kind))); } catch {}
  return n >= min && n <= max ? n : def;
}
export function writePaneWidth(storage, kind, w) {
  try { storage?.setItem?.(keyOf(kind), String(Math.round(w))); } catch {}
}
/** 끌 때 지킬 너비: 나란히 놓이면 대화 최소 너비를 남기고, 겹쳐 뜨면 뒤의 대화가 조금 보이게(스타일의 max-width·92% 와 같음). room: 칸이 놓인 자리의 너비 */
export function fitPaneWidth(kind, w, room = 0, mode = 'dock') {
  const { min, max } = PANE_W[kind];
  const most = room > 0 ? Math.min(max, mode === 'dock' ? room - SOLO_MIN : Math.floor(room * 0.92)) : max;
  return Math.round(Math.max(min, Math.min(most, w)));
}

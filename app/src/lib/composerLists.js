// 에이전트 입력칸의 / · @ 목록 계산(순수 함수, components/AiChat.jsx)

export const LIST_MAX = 252; // styles.css .mention-list 의 max-height
export const SLASH_MAX = 320; // .ai-slash(명령·스킬·MCP)
const LIST_MIN = 96;
const EDGE = 14; // 목록과 칸 끝 사이

/** 목록을 열 쪽과 높이. 보통은 위로, 위가 모자라면(새 작업 화면은 입력칸이 위쪽에 있음) 넓은 쪽으로. box: 입력칸 · area: 대화 칸({ top, bottom }) · windowHeight: 창 높이 · max: 가장 높을 때 */
export function listFit(box, area, windowHeight, max = LIST_MAX) {
  const up = box.top - area.top - EDGE;
  const down = Math.min(area.bottom, windowHeight) - box.bottom - EDGE;
  const below = up < max && down > up;
  return { below, maxHeight: Math.max(LIST_MIN, Math.min(max, below ? down : up)) };
}

/** @파일 찾기: 지금 친 글(query)의 결과가 왔는지(fresh)와 보일 것. 아직이면 앞서 찾은 것 가운데 지금 글과 맞는 것만 보여요(다른 글자로 찾은 것이 들어가지 않게). */
export function fileMatches(found, query) {
  if (!found) return { fresh: false, items: [] };
  if (found.query === query) return { fresh: true, items: found.items };
  const want = String(query || '').toLowerCase();
  return { fresh: false, items: want ? found.items.filter((m) => m.path.toLowerCase().includes(want)) : [] };
}

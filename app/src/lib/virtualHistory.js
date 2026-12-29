// 긴 대화 기록(AiChat 의 History)을 보이는 줄만 그리는 순수 계산. 줄 높이를 재고 위치를 세는 일은 lib/virtualList.js 를 그대로 씁니다.
// 줄이 이어진 흐름(flex 열 + 줄 사이 간격 gap)이라, 그리지 않는 줄 묶음은 높이만 가진 빈 칸(spacer)으로 두고 그 높이는 (그 묶음의 줄 높이 합 − gap) 입니다:
// 줄 높이(unit)는 "그 줄이 차지하는 높이 + 뒤의 gap" 으로 잡아서, 빈 칸 앞뒤의 gap 두 개와 맞물려 전체 길이가 전부 그렸을 때와 같습니다. 시험: test/virtualHistory.test.mjs
import { entryMatches } from './chatFind.js';
import { layout, sliceRows, visibleRange } from './virtualList.js';

/** 기록 줄이 이보다 많으면 보이는 줄만 그립니다(그 이하는 예전처럼 전부). */
export const VIRTUAL_MIN = 120;
/** 줄 사이 간격 어림값(.ai-log-inner 의 --turn-gap). 실제 값은 그린 뒤 잽니다. */
export const UNIT_GAP = 22;
/** 접힌 대화 요약 줄의 높이 어림값(agentPane.css 의 .agent-rule min-height) */
export const COMPACT_LINE = 24;
/** 보이는 높이 위아래로 더 그릴 높이(px) */
export const OVERSCAN = 900;

/** 줄 높이 어림값(재기 전): 내 글·AI 답 길이에 따라. unit 이라 간격을 더해 둡니다. */
export function estimateEntry(e) {
  const len = String(e?.text || '').length;
  if (e?.type === 'me' && e.compact) return COMPACT_LINE + UNIT_GAP; // 대화 요약본: 접힌 구분 줄 한 줄(펼치면 그린 뒤 잼)
  if (e?.type === 'me') return 48 + Math.min(12, Math.ceil(len / 70)) * 26 + UNIT_GAP;
  if (e?.type === 'ai') return 96 + Math.min(40, Math.ceil(len / 80)) * 26 + UNIT_GAP;
  return 56 + UNIT_GAP;
}

/** 찾는 말이 든 줄(접힌 칸 포함)의 이름 집합. 이 줄들은 화면 밖이어도 늘 그려서 찾기(강조·이동)가 그대로 맞습니다. */
export function matchIds(entries, query) {
  const out = new Set();
  if (!String(query || '').trim()) return out;
  for (const e of entries || []) if (e && entryMatches([e], query) > 0) out.add(e.id);
  return out;
}

/**
 * 그릴 줄과 그 사이 빈 칸. offsets: layout() 결과 · view: { top, height }(기록 맨 위 기준) · keep: 그려 둘 줄 이름 집합 · gap: 줄 사이 간격(px)
 * @returns {{ start: number, end: number, parts: ({ gap: number } | { i: number })[] }} parts 는 순서대로: 빈 칸({ gap: 높이 }) 또는 줄({ i: 번호 })
 */
export function virtualParts(entries, offsets, view, keep = new Set(), gap = UNIT_GAP, overscan = OVERSCAN) {
  const n = entries.length;
  const range = visibleRange(offsets, { top: view.top, height: view.height, overscan });
  const keepIdx = [];
  if (keep.size) entries.forEach((e, i) => { if (keep.has(e.id) || keep.has(String(e.id))) keepIdx.push(i); });
  const { rows } = sliceRows(offsets, range, keepIdx);
  const parts = [];
  let prev = -1; // 마지막으로 그린 줄 번호
  const space = (from, to) => { // from..to-1 줄을 대신하는 빈 칸
    const h = offsets[to] - offsets[from] - gap;
    if (to > from && h > 0) parts.push({ gap: h });
  };
  for (const { i } of rows) {
    space(prev + 1, i);
    parts.push({ i });
    prev = i;
  }
  space(prev + 1, n);
  return { start: range.start, end: range.end, parts };
}

/** 줄 높이 목록으로 위치를 셉니다(heights: Heights 인스턴스). */
export const entryLayout = (entries, heights) => layout(entries, (e, i) => heights.get(e, i));

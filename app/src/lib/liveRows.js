// 쓰는 중인 답(진행 말풍선)의 줄을 보이는 것만 그리는 순수 계산(PERF-w7 순위 2). 화면은 components/LiveRows.jsx, 시험은 test/liveRows.test.mjs.
// - 줄 하나 = 진행 목록(PartList)의 항목 하나(글 조각·이어진 일·도구 묶음·생각 …). 줄 높이(unit)는 "그 줄 상자 높이 + 뒤의 gap".
//   아무것도 그리지 않는 줄(빈 글)은 상자가 숨어(display: none) 0 이고 gap 도 없어요.
// - 그리지 않는 줄 묶음은 높이만 가진 빈 칸(virtualHistory.virtualParts 와 같은 규칙: 묶음 unit 합 − gap)이라, 전부 그렸을 때와 전체 길이·자리가 같아요.
// - 맨 아래를 따라가는 중이면 보이는 자리를 화면에서 읽지 않고 잰 높이로 셉니다(맨 아래 = 답의 끝). 위로 올려 읽는 중일 때만 스크롤에서 자리를 읽어요.
// Orca(MIT)의 "진행 중 답도 창 안의 행"·"자라는 행은 ResizeObserver borderBoxSize 로 재기" 생각을 참고했지만 코드는 우리 것이에요.
import { layout } from './virtualList.js';
import { virtualParts } from './virtualHistory.js';

/** 보이는 높이 위아래로 더 그릴 높이(px). 따라가는 중에 새 줄이 붙는 자리(맨 아래)는 늘 이 안이에요. */
export const LIVE_OVERSCAN = 900;
/** 위로 올려 읽는 중 보이는 자리를 이만큼 단위로만 바꿔 다시 그리는 횟수를 줄여요. */
export const LIVE_STEP = 40;

/** 아직 재지 않은 줄의 높이 어림값(unit, gap 포함). 재고 나면 잰 값을 써요. */
export function estimatePart(p, gap = 8) {
  if (!p) return 0;
  if (p.kind === 'text') return String(p.text || '').trim() ? 26 * Math.max(1, Math.ceil(String(p.text).length / 80)) + gap : 0;
  if (p.kind === 'approval') return 120 + gap;
  if (p.kind === 'question') return 90 + gap;
  if (p.kind === 'todo') return 30 + 24 * Math.min(12, (p.items || []).length) + gap;
  return 30 + gap;
}

/** 잰 상자 높이로 줄 높이(unit). 상자가 숨었거나(빈 줄) 내용이 없으면 0. */
export const rowUnit = (blockSize, hasContent, gap) => (hasContent && blockSize > 0 ? blockSize + gap : 0);

/**
 * 그릴 줄과 빈 칸. items: 진행 목록 항목(id 있음) · unit(p, i): 잰 높이 또는 어림값 · follow: 맨 아래를 따라가는 중인지
 * clientH: 스크롤 칸의 보이는 높이 · view: 위로 올렸을 때 읽은 자리({ top, height }, 답의 맨 위 기준, 없으면 null) · keep: 늘 그릴 줄 id 집합
 * → { parts: ({ gap } | { i })[], offsets, total, range: { start, end } } (range 는 그려지는 흐름 범위, 모두 그리면 0..n-1)
 */
export function liveWindow({ items, unit, follow, clientH, view = null, keep = new Set(), gap = 8, overscan = LIVE_OVERSCAN }) {
  const { offsets, total } = layout(items, unit);
  const n = items.length;
  // 따라가는 중: 답의 끝이 화면 아래 끝(아래에 붙은 조종 줄 몇십 px 는 overscan 이 덮음). 읽은 자리가 없으면(처음) 모두 그려요.
  const v = follow ? { top: Math.max(0, total - Math.max(0, clientH)), height: Math.max(0, clientH) } : view;
  if (!v || !(v.height > 0) || n === 0) return { parts: items.map((_, i) => ({ i })), offsets, total, range: { start: 0, end: n - 1 } };
  const { start, end, parts } = virtualParts(items, offsets, v, keep, gap, overscan);
  return { parts, offsets, total, range: { start, end } };
}

/** 위로 올려 읽는 중 스크롤 자리(scrollTop 에서 답 맨 위까지 뺀 값)를 STEP 단위로. */
export const quantTop = (top) => Math.max(0, Math.floor(top / LIVE_STEP) * LIVE_STEP);

/**
 * 잰 높이가 바뀐 줄들로, 보던 자리를 지키려면 스크롤을 얼마나 옮길지. 따라가는 중이면 0(맨 아래는 따로 지킴).
 * changes: [{ i, d, fresh }] — d: 높이 차이, fresh: 처음 잰 값(어림값이었거나, 화면 밖에 있다가 다시 그려져 잰 값)
 * 보이는 자리보다 통째로 위에 있는 줄의 fresh 변화만 옮겨요. 보이는 줄 위에서 내용이 실제로 자란 것(펼침 등)은 예전처럼 그대로 둬요.
 */
export function anchorShift(changes, offsets, viewTop, follow) {
  if (follow || viewTop == null) return 0;
  let shift = 0;
  for (const c of changes) if (c.fresh && offsets[c.i + 1] <= viewTop) shift += c.d;
  return shift;
}

/**
 * 스크롤 칸 위 끝이 답 안에서 어디인지(px, 답 맨 위 = 0). reply: 답 상자(.ai-reply.live, 여백 없음).
 * 첫 줄이 그려지지 않아도(빈 글 줄은 display: none 이라 자리가 0) 답 상자의 위 끝이 답의 맨 위예요.
 */
export const viewTopIn = (listEl, replyEl) => listEl.getBoundingClientRect().top - replyEl.getBoundingClientRect().top;

/** 고른 범위의 끝이 답보다 앞(BEFORE)·뒤(AFTER)에 있음 */
export const BEFORE = Symbol('before');
export const AFTER = Symbol('after');
/** 고른 범위가 걸친 줄 id: 시작 줄 ~ 끝 줄(사이 줄 포함). start·end: 줄 id 또는 BEFORE·AFTER. 모르는 id 면 빈 집합. */
export function spannedRows(items, start, end) {
  const at = (x) => (x === BEFORE ? 0 : x === AFTER ? items.length - 1 : items.findIndex((p) => String(p.id) === String(x))); // 줄 id 는 data-row 에서 글자로 와요
  let a = at(start);
  let b = at(end);
  if (a < 0 || b < 0 || !items.length) return new Set();
  if (a > b) [a, b] = [b, a];
  return new Set(items.slice(a, b + 1).map((p) => p.id));
}

/** 폭이 바뀌면 지금 그려져 있지 않은 줄의 잰 높이는 버려요(글 줄바꿈이 달라져 틀린 값). 그려진 줄은 ResizeObserver 가 다시 재요. */
export function forgetUnrendered(units, mounted) {
  for (const id of [...units.keys()]) if (!mounted.has(id)) units.delete(id);
}

/**
 * 쓰는 중인 답이 기록으로 넘어갈 때 읽던 자리를 지킬 기준: 글 마디들([{ text, top, bottom }], 스크롤 칸 위 끝 기준 px, 위에서부터)
 * 중 화면 위 끝(0)에 걸치거나 그 아래인 첫 마디. 짧은 마디(8자 미만)는 건너뛰어요. → { text(앞 60자), top } 또는 null
 */
export function pickAnchor(nodes) {
  for (const n of nodes) {
    const text = String(n.text || '').trim();
    if (n.bottom > 0 && text.length >= 8) return { text: text.slice(0, 60), top: n.top };
  }
  return null;
}

/** 기록에서 같은 글을 찾은 자리들(tops, 스크롤 칸 위 끝 기준) 중 예전 자리(oldTop)에 가장 가까운 것까지의 거리. 없으면 null. */
export function anchorDelta(tops, oldTop) {
  let best = null;
  for (const t of tops) if (best === null || Math.abs(t - oldTop) < Math.abs(best)) best = t - oldTop;
  return best;
}

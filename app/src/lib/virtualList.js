// 가상 목록(보이는 줄만 그리기)의 순수 계산: 줄마다 잰 높이를 기억하고, 아직 재지 않은 줄은 어림값으로 두어
// 줄의 위치(누적 높이)·전체 높이·지금 보이는 범위·어떤 줄을 보이게 할 스크롤 위치를 셉니다. 시험: test/virtualList.test.mjs
// 줄 높이가 제각각(이름 두 줄, 꼬리표 줄)이라 처음에는 어림값으로 그리고, 그린 뒤 잰 값(ResizeObserver)으로 바꿉니다.
// 화면은 보이는 범위의 줄을 절대 위치가 아니라 문서 흐름(앞 줄 높이 누적)으로 쌓고, 범위의 첫 줄만 offsets[start] 에 둡니다(sliceStyle).
// 그래서 잰 값이 늦거나 어림값이 틀려도 그려진 줄끼리는 겹치지 않고, 틀린 값은 위아래 여백(스크롤 길이)에만 남습니다.

/** 줄 위치: offsets[i] 는 i 번째 줄의 위쪽 끝, total 은 전체 높이. height(item, i) 는 잰 값이 있으면 그것, 없으면 어림값. */
export function layout(items, height) {
  const offsets = new Array(items.length + 1);
  let y = 0;
  for (let i = 0; i < items.length; i += 1) {
    offsets[i] = y;
    y += Math.max(0, Number(height(items[i], i)) || 0);
  }
  offsets[items.length] = y;
  return { offsets, total: y };
}

/** y 가 걸친 줄의 번호(이분 탐색). 목록이 비면 -1. */
export function indexAt(offsets, y) {
  const n = offsets.length - 1;
  if (n <= 0) return -1;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offsets[mid] <= y) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** 보이는 범위 [start, end](둘 다 포함): 스크롤 위치와 보이는 높이에, 위아래로 overscan 픽셀만큼 더 그립니다. */
export function visibleRange(offsets, { top, height, overscan = 400 }) {
  const n = offsets.length - 1;
  if (n <= 0) return { start: 0, end: -1 };
  const start = Math.max(0, indexAt(offsets, Math.max(0, top - overscan)));
  const end = Math.min(n - 1, indexAt(offsets, top + height + overscan));
  return { start, end };
}

/**
 * 그릴 줄과 놓는 방식. range 의 줄은 흐름(앞 줄 높이 누적)으로 쌓고, 범위 밖이지만 그려 둘 줄(keep: 포커스·메뉴·이름 고치기)은
 * 제자리(offsets[i])에 절대 위치로 둡니다. 순서는 줄 번호 순(화면에서 자리를 옮기지 않게). → { pad: 범위 첫 줄의 위치, rows: [{ i, flow }] }
 */
export function sliceRows(offsets, range, keep = []) {
  const set = new Set();
  for (let i = range.start; i <= range.end; i += 1) set.add(i);
  for (const i of keep) if (i >= 0 && i < offsets.length - 1) set.add(i);
  const rows = [...set].sort((a, b) => a - b).map((i) => ({ i, flow: i >= range.start && i <= range.end }));
  return { pad: range.end >= range.start ? offsets[range.start] || 0 : 0, rows };
}

/**
 * i 번째 줄이 보이게 할 스크롤 위치. 이미 다 보이면 지금 위치 그대로(nearest), 위로 벗어나면 그 줄이 맨 위,
 * 아래로 벗어나면 그 줄이 맨 아래에 오게. align: 'center' 면 가운데. pad: 위아래 여유.
 */
export function scrollFor(offsets, i, { top, height, align = 'nearest', pad = 4 }) {
  const n = offsets.length - 1;
  if (i < 0 || i >= n) return top;
  const a = offsets[i];
  const b = offsets[i + 1];
  const max = Math.max(0, offsets[n] - height);
  if (align === 'center') return Math.max(0, Math.min(max, Math.round((a + b) / 2 - height / 2)));
  if (a - pad < top) return Math.max(0, a - pad);
  if (b + pad > top + height) return Math.min(max, b + pad - height);
  return top;
}

/**
 * 잰 높이를 기억하는 곳. 줄 이름(id)으로 기억해, 접기·검색으로 줄 목록이 바뀌어도 이미 잰 줄은 다시 어림하지 않습니다.
 * - 잰 값은 반올림하지 않고 그대로 둡니다(Retina 에서 48.39px 같은 줄을 48 로 두면 줄마다 0.4px 씩 겹침).
 * - 모양(mode)마다 따로 기억합니다: 선택 모드는 체크 상자 때문에 이름 칸이 좁아 줄 수가 달라지므로, 보통·선택을 오가도 서로의 값을 쓰지 않습니다.
 * - 폭이 바뀌면(width) 모든 기억을 비웁니다. 그 순간 그려져 있는 줄은 화면이 곧바로 다시 재어 넣습니다(remeasure).
 *   (예전에는 비우기만 해서, 줄 크기가 그대로인 줄은 ResizeObserver 가 다시 알리지 않아 어림값이 그대로 남아 줄이 겹쳤습니다.)
 */
export class Heights {
  constructor(estimate) {
    this.estimate = estimate;
    this.maps = new Map();
    this.key = '';
    this.map = this.mapFor('');
    this.width = 0;
  }
  mapFor(key) {
    if (!this.maps.has(key)) this.maps.set(key, new Map());
    return this.maps.get(key);
  }
  /** 모양을 바꿉니다(보통 '' · 선택 'pick'). 바뀌었으면 참. */
  mode(key = '') {
    if (key === this.key) return false;
    this.key = key;
    this.map = this.mapFor(key);
    return true;
  }
  has(item) {
    return this.map.has(item.id);
  }
  get(item, i) {
    const h = this.map.get(item.id);
    return h === undefined ? this.estimate(item, i, this.key) : h;
  }
  /** 잰 값을 넣고, 바뀌었으면 그 차이(어림값이나 전에 잰 값과)를 돌려줍니다. 0.01px 아래 차이는 0. */
  set(item, h, i) {
    const before = this.get(item, i);
    this.map.set(item.id, h);
    const d = h - before;
    return Math.abs(d) < 0.01 ? 0 : d;
  }
  setWidth(w) {
    if (Math.abs(w - this.width) < 1) return false;
    this.width = w;
    this.maps.clear();
    this.map = this.mapFor(this.key);
    return true;
  }
  /** 그려져 있는 줄을 다시 잰 값으로 채웁니다. found: [[item, i, 잰 높이]] → 바뀐 줄 수 */
  remeasure(found) {
    let n = 0;
    for (const [item, i, h] of found) if (item && h > 0 && this.set(item, h, i)) n += 1;
    return n;
  }
}

// 줄 사이 간격(.vrow 의 위아래 1px): 강조 배경(선택·고른 줄)이 서로 붙지 않게 줄마다 2px 를 더합니다.
const GAP = 2;

/**
 * 세션 목록 줄의 어림 높이(재기 전). 종류별 한 줄 높이에, 이름이 길면 한 줄, 꼬리표 줄이 있으면 한 줄을 더합니다.
 * 꼬리표 줄은 세션마다 다른 사실(채널·다른 앱에서 열림·쓸 수 없는 폴더)과, 한 줄로 줄인 폴더(compact)의 폴더 꼬리표뿐입니다(홈 폴더는 묶음 머리).
 * mode 'pick' 이면 체크 상자만큼 이름 칸이 좁아 긴 이름의 기준을 낮춥니다.
 */
export function estimateRow(item, i, mode = '') {
  if (item.type === 'day') return 31 + GAP;
  if (item.type === 'ai') return 36 + GAP;
  if (item.type === 'arch') return 48 + GAP;
  if (item.type === 'group' || item.type === 'more') return 32 + GAP;
  const r = item.row || {};
  const long = [...String(r.name || '')].length > (mode === 'pick' ? 16 : 20) ? 20 : 0;
  const tags = r.channel || r.elsewhere || r.locked || item.compact ? 21 : 0;
  return 32 + long + tags + GAP;
}

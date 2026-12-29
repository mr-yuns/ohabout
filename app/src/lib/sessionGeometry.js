// 탭 화면과 드래그 미리보기, 키보드 이동에서 같은 사각형을 사용합니다.
import { deskTree, isBranch, splitRatio } from './sessionTree.js';

// 칸 사이는 1px 선 하나(VS Code·Orca·Claude 와 같음). 끄는 손잡이는 이 선 위에 투명하게 겹쳐 넓혀요(home.css .desk-divider::before).
// 예전 6px 회색 틈은 칸마다의 테두리·포커스 테두리와 겹쳐 선이 어긋나 보였어요.
export const GAP = 1;
const minimum = { width: 250 };
// 칸의 최소 높이: 탭 줄 45 + 머리 56 + 상태 줄·입력칸 128 을 빼고 글이 몇 줄 보이는 320. 책상이 낮아 모두 320 을 둘 수 없으면 272 까지 낮추고(두 줄쯤),
// 320 보다 낮은 칸은 머리·입력칸 둘레 여백을 줄여요(data-low, shell.css). 272 도 안 되면 캔버스가 길어져 굴려요(더 나누는 것은 막아요, splitThatFits).
// 탭 줄이 칸 안에 있는 채팅 칸의 값이고(chatGeometry), 탭 줄 하나를 칸들 위에 두는 에이전트 칸은 그 45 를 뺀 275·227 이에요.
export const PANE_LOW = 320;
export const PANE_LOW_MIN = 272;
export const TAB_ROW = 45;
export const DESK_PANE_LOW = PANE_LOW - TAB_ROW;

// 세션 칸이 좁은지(좌우 분할을 막고 위아래로 보임): 메뉴와 ⌘D 가 같은 기준을 씁니다.
export const DESK_COMPACT_WIDTH = 540;
export const deskCompact = width => width < DESK_COMPACT_WIDTH;

// 책상 칸(.desk-content, overflow:auto, 안쪽 여백 없음) 안 캔버스를 채울 크기: 스크롤 막대를 뺀 안쪽 크기를 정수 px 로 내려요.
// clientWidth·clientHeight 는 반올림이라, 두 책상을 나란히 둔 비율 때문에 칸이 700.6px 이면 701 을 줘요. 캔버스를 701 로 그리면 0.4px 넘쳐
// 스크롤 막대(6px)가 생기고, 다시 재면 695 라 캔버스가 줄어 막대가 사라지고, 또 701 … 매 화면 되풀이돼 두 책상이 떨렸어요.
// ResizeObserver 의 contentBoxSize 는 소수 그대로(막대 제외)라 내림하면 넘치지 않아요. 알림이 없는 첫 측정은 보이는 너비를 넘지 않게만 해요.
export function deskBox(el, entry) {
  const box = Array.isArray(entry?.contentBoxSize) ? entry.contentBoxSize[0] : entry?.contentBoxSize;
  if (box && Number.isFinite(box.inlineSize) && Number.isFinite(box.blockSize)) return { width: Math.floor(box.inlineSize), height: Math.floor(box.blockSize) };
  const rect = el.getBoundingClientRect();
  return { width: Math.min(el.clientWidth, Math.floor(rect.width)), height: Math.min(el.clientHeight, Math.floor(rect.height)) };
}
// 칸마다 최소 너비를 달리 줄 수 있어요(minWidths: 잎 차례대로, 본문 최소 + 지금 보이는 옆 칸 최소 + 칸 테두리).
// 책상에 모두 들어가지 않으면 baseWidths(옆 칸 없이 본문만)로 물러나요: 먼저 prefer 칸(포커스 칸)만 제 최소를 지키고, 그래도 안 되면 모두 본문만.
// 본문 최소도 들어가지 않으면 예전처럼 캔버스가 넓어져 옆으로 굴려요(칸이 본문 최소보다 눌리지 않게).
// 돌려주는 minWidth: 고른 단계의 최소 너비(나눔선이 이보다 좁히지 않음), fullWidth: 모든 칸이 제 최소를 지킬 너비,
// keptWidth: prefer 칸만 제 최소를 지킬 너비, baseWidth: 본문만의 최소 너비.
// roomy·snug·bare·tall: 좁아서 위아래로 접지 않은(compact 아님) 나눈 모습 그대로의 최소 너비(옆 칸까지·포커스 칸의 옆 칸만·본문만)와 높이. 창의 최소 크기를 셈할 때 써요(lib/windowNeed.js).
export function deskGeometry(state, width, height, { compact = deskCompact(width), resize, minWidths = null, baseWidths = null, prefer = -1, low = DESK_PANE_LOW, lowMin = PANE_LOW_MIN - TAB_ROW } = {}) {
  const panes = [];
  const dividers = [];
  let leafMin;

  function measure(node, stacked) {
    if (!isBranch(node)) return leafMin();
    const first = measure(node.first, stacked);
    const second = measure(node.second, stacked);
    const columns = node.direction === 'columns' && !stacked;
    return {
      first, second, columns, ratio: node.ratio,
      width: columns ? first.width + GAP + second.width : Math.max(first.width, second.width),
      height: columns ? Math.max(first.height, second.height) : first.height + GAP + second.height,
    };
  }
  // 잎은 measure 와 place 에서 같은 차례로 돌아요(treeLeaves 와 같음). 모든 칸을 넉넉한 높이(low)로 두면 넘칠 때만 가장 낮은 높이(lowMin)로 다시 재요.
  const measureAt = (widths, least, stacked = compact) => {
    let i = 0;
    leafMin = () => { const w = widths?.[i++]; return { width: Number.isFinite(w) && w > 0 ? w : minimum.width, height: least }; };
    return measure(deskTree(state), stacked);
  };
  const measureWith = (widths) => { const tall = measureAt(widths, low); return tall.height <= height ? tall : measureAt(widths, lowMin); };

  function place(node, bounds, path) {
    if (!node.first) {
      panes.push({ ...bounds, path });
      return;
    }
    const size = node.columns ? 'width' : 'height';
    const axis = node.columns ? 'x' : 'y';
    const available = bounds[size] - GAP;
    const ratio = splitRatio(resize?.path === path ? resize.ratio : node.ratio);
    const extent = fraction => Math.min(available - node.second[size], Math.max(node.first[size], available * fraction));
    const first = Math.round(extent(ratio)); // 정수 px: 1px 나눔선이 반 픽셀에 걸려 흐려지지 않게
    const end = bounds[axis] + first;
    dividers.push({ ...bounds, [axis]: end, [size]: GAP, path, bounds, direction: node.columns ? 'columns' : 'rows',
      ratio: first / available, minRatio: extent(0.23) / available, maxRatio: extent(0.77) / available });
    place(node.first, { ...bounds, [size]: first }, path + '0');
    place(node.second, { ...bounds, [axis]: end + GAP, [size]: available - first }, path + '1');
  }

  const base = baseWidths || minWidths;
  const full = measureWith(minWidths);
  const keptWidths = minWidths?.map((w, i) => (i === prefer ? w : base?.[i]));
  const kept = measureWith(keptWidths);
  const bare = measureWith(base);
  const root = [full, kept, bare].find(r => r.width <= width) || bare;
  const bounds = { x: 0, y: 0, width: Math.max(root.width, width), height: Math.max(root.height, height) };
  place(root, bounds, '');
  const spread = measureAt(base, lowMin, false);
  return { roomy: measureAt(minWidths, lowMin, false).width, snug: measureAt(keptWidths, lowMin, false).width, bare: spread.width, tall: spread.height, panes, dividers, width: bounds.width, height: bounds.height, minWidth: root.width, fullWidth: full.width, keptWidth: kept.width, baseWidth: bare.width };
}

/** 캔버스 크기(style). 책상에 들어가면 책상을 그대로 채우고(100%), 넘칠 때만 px 로 키워 굴려요. 늘 px 로 두면 책상이 좁아지는 동안 앞 장면의
    캔버스가 잠깐 넘쳐 스크롤 막대가 생겼다 사라지고, 그때마다 칸이 막대만큼 줄었다 돌아왔어요(창 가장자리·목록 경계를 끌 때의 떨림). */
export const canvasStyle = (geometry, { width, height }) => ({ width: geometry.width > width ? geometry.width : '100%', height: geometry.height > height ? geometry.height : '100%' });
/** 칸이 모두 책상 안에 들어가는 배치인지(deskGeometry 결과). 아니면 캔버스가 책상보다 커져 굴려야 보여요. */
export const deskFits = (geometry, width, height) => geometry.width <= width && geometry.height <= height;
/**
 * 끌어 놓기 미리 보기의 자리. 지금 책상에 들어가면 그 칸 그대로, 창을 넓히거나 목록을 접어야 들어가면(most: 책상이 가질 수 있는 가장 큰 크기 { width, height })
 * 놓은 뒤의 배치를 지금 보이는 책상 안에 비율대로 줄여서 돌려줘요. 그래도 들어가지 않으면 tight: true(끌기가 그 칸의 가운데로 바꿈).
 * see(너비, 높이): 놓은 뒤의 배치, at: 그 배치에서 놓일 칸의 차례
 */
export function dropRect(see, at, width, height, most = null) {
  const now = see(width, height), rect = now.panes[at];
  if (!rect || deskFits(now, width, height)) return rect || null;
  for (const need of [now.roomy, now.snug, now.bare]) {
    const w = Math.max(width, Math.ceil(need)), h = Math.max(height, now.tall);
    if (w > (most?.width || 0) || h > (most?.height || 0)) continue;
    const grown = see(w, h);
    if (!deskFits(grown, w, h)) continue;
    const p = grown.panes[at], x = Math.round((p.x * width) / w), y = Math.round((p.y * height) / h);
    return { ...p, x, y, width: Math.round(((p.x + p.width) * width) / w) - x, height: Math.round(((p.y + p.height) * height) / h) - y };
  }
  return { ...rect, tight: true };
}
/** 나눌 방향: 들어가면 그대로, 좌우가 모자라면 위아래로, 둘 다 안 되면 null(나누지 않고 까닭을 알림). fits(방향)은 그 방향으로 나눈 배치가 들어가는지 */
export const splitThatFits = (direction, fits) => (fits(direction) ? direction : direction === 'columns' && fits('rows') ? 'rows' : null);

/** 자리를 바꿀 옆 칸(분할 메뉴의 [옆 칸과 자리 바꾸기]): 오른쪽 → 왼쪽 → 아래 → 위 차례로 맞닿은 칸과 그 방향. 없으면 null */
export function neighborPane(panes, active) {
  for (const direction of ['right', 'left', 'down', 'up']) {
    const pane = adjacentPane(panes, active, direction);
    if (pane !== active) return { pane, direction };
  }
  return null;
}
export const ARROW = { right: '→', left: '←', down: '↓', up: '↑' };

// 활성 칸과 마주 보는 변이 겹치는 후보 중 가장 가까운 칸, 다음으로 중앙이 가까운 칸을 고릅니다.
export function adjacentPane(panes, active, direction) {
  const source = panes[active];
  if (!source) return active;
  const horizontal = direction === 'left' || direction === 'right';
  const forward = direction === 'right' || direction === 'down';
  const [axis, size, cross, span] = horizontal ? ['x','width','y','height'] : ['y','height','x','width'];
  let best = active;
  let shortest = Infinity;
  let offset = Infinity;
  panes.forEach((pane, index) => {
    const distance = forward ? pane[axis] - source[axis] - source[size] : source[axis] - pane[axis] - pane[size];
    const overlap = Math.min(source[cross] + source[span], pane[cross] + pane[span]) - Math.max(source[cross], pane[cross]);
    if (distance < -0.01 || overlap <= 0) return;
    const center = Math.abs(pane[cross] + pane[span] / 2 - source[cross] - source[span] / 2);
    if (distance < shortest - 0.01 || (Math.abs(distance - shortest) <= 0.01 && center < offset)) {
      best = index;
      shortest = distance;
      offset = center;
    }
  });
  return best;
}

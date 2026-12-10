// 탭 화면과 드래그 미리보기, 키보드 이동에서 같은 사각형을 사용합니다.
import { deskTree, isBranch, splitRatio } from './sessionTree.js';

// 칸 사이는 1px 선 하나(VS Code·Orca·Claude 와 같음). 끄는 손잡이는 이 선 위에 투명하게 겹쳐 넓혀요(home.css .desk-divider::before).
// 예전 6px 회색 틈은 칸마다의 테두리·포커스 테두리와 겹쳐 선이 어긋나 보였어요.
export const GAP = 1;
const minimum = { width: 250, height: 220 };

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
export function deskGeometry(state, width, height, { compact = deskCompact(width), resize, minWidths = null, baseWidths = null, prefer = -1 } = {}) {
  const panes = [];
  const dividers = [];
  let leafMin = () => minimum;

  function measure(node) {
    if (!isBranch(node)) return leafMin();
    const first = measure(node.first);
    const second = measure(node.second);
    const columns = node.direction === 'columns' && !compact;
    return {
      first, second, columns, ratio: node.ratio,
      width: columns ? first.width + GAP + second.width : Math.max(first.width, second.width),
      height: columns ? Math.max(first.height, second.height) : first.height + GAP + second.height,
    };
  }
  // 잎은 measure 와 place 에서 같은 차례로 돌아요(treeLeaves 와 같음).
  const measureWith = (widths) => {
    let i = 0;
    leafMin = () => { const w = widths?.[i++]; return Number.isFinite(w) && w > 0 ? { ...minimum, width: w } : minimum; };
    return measure(deskTree(state));
  };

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
  const kept = measureWith(minWidths?.map((w, i) => (i === prefer ? w : base?.[i])));
  const bare = measureWith(base);
  const root = [full, kept, bare].find(r => r.width <= width) || bare;
  const bounds = { x: 0, y: 0, width: Math.max(root.width, width), height: Math.max(root.height, height) };
  place(root, bounds, '');
  return { panes, dividers, width: bounds.width, height: bounds.height, minWidth: root.width, fullWidth: full.width, keptWidth: kept.width, baseWidth: bare.width };
}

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

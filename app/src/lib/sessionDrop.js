// 한 칸 안에서 포인터에 가장 가까운 변을 찾습니다. 좁은 칸에도 가운데에 놓을 자리를 남깁니다.
export function sessionDropZone(width, height, x, y, compact = false) {
  if (![width, height, x, y].every(Number.isFinite) || x < 0 || y < 0 || x >= width || y >= height) return null;
  const edge = Math.min(128, Math.min(width, height) * 0.24);
  const distances = { left: x, right: width - x, top: y, bottom: height - y };
  const allowed = compact ? ['top', 'bottom'] : ['left','right','top','bottom'];
  const nearest = allowed.reduce((best, side) => distances[side] < distances[best] ? side : best);
  return distances[nearest] <= edge ? nearest : 'center';
}

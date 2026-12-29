// 세션 작업 공간의 트리 모양을 순수하게 다루는 작은 모듈입니다.
// leaf는 세션 ID 또는 빈 칸(null)이고, branch는 두 자식과 방향·비율을 가집니다.

export const splitRatio = value => Number.isFinite(value) ? Math.max(0.23, Math.min(0.77, value)) : 0.5;

export const isBranch = value => !!value && typeof value === 'object' && value.first !== undefined && value.second !== undefined;
export const branch = (direction, ratio, first, second) => ({
  direction: direction === 'rows' ? 'rows' : 'columns',
  ratio: splitRatio(ratio),
  first: first ?? null,
  second: second ?? null,
});

export function treeLeaves(tree, out = []) {
  if (!isBranch(tree)) {
    out.push(tree ?? null);
    return out;
  }
  treeLeaves(tree.first, out);
  treeLeaves(tree.second, out);
  return out;
}

export function treePaths(tree, path = '', out = []) {
  if (!isBranch(tree)) {
    out.push(path);
    return out;
  }
  treePaths(tree.first, `${path}0`, out);
  treePaths(tree.second, `${path}1`, out);
  return out;
}

export function treeAt(tree, path = '') {
  let current = tree;
  for (const bit of String(path)) {
    if (!isBranch(current) || (bit !== '0' && bit !== '1')) return null;
    current = bit === '0' ? current.first : current.second;
  }
  return current;
}

export function replaceTreeAt(tree, path, replacement) {
  if (!path) return replacement;
  if (!isBranch(tree) || !/^[01]+$/.test(path)) return tree;
  const bit = path[0];
  const child = bit === '0' ? tree.first : tree.second;
  const next = replaceTreeAt(child, path.slice(1), replacement);
  return bit === '0' ? { ...tree, first: next } : { ...tree, second: next };
}

export function deskTree(state) {
  if (isBranch(state?.layout)) return state.layout;
  const panes = Array.isArray(state?.panes) && state.panes.length ? state.panes : [null];
  if (panes.length >= 2) return branch(state.direction, state.ratio, panes[0], panes[1]);
  return panes[0] ?? null;
}

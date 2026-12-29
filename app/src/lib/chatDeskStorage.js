// 대화 화면의 탭·분할 배치를 이 Mac 의 계정마다 저장합니다(대화 번호와 칸 배치만. 글은 저장하지 않음).
// 손상된 값·없는 칸·같은 대화가 두 칸에 있는 값은 읽을 때 바로잡습니다. 볼 수 없게 된 대화는 목록을 받은 뒤 화면이 닫습니다(chatDesk prune).
import { initialChatDesk, validRoomId } from './chatDesk.js';
import { branch, isBranch, treeLeaves } from './sessionTree.js';

const PREFIX = 'chatDesk:v1:';
const paneName = /^p[1-9]\d{0,8}$/;

export const chatDeskStorageKey = (server, userId) => (server && userId ? `${PREFIX}${encodeURIComponent(server)}:${userId}` : '');
export const isChatDeskStorageKey = key => key.startsWith(PREFIX);

function savedTree(input, panes) {
  const seen = new Set();
  let malformed = false;
  function visit(node, depth) {
    if (malformed) return null;
    if (isBranch(node)) {
      if (depth > 64) { malformed = true; return null; }
      const first = visit(node.first, depth + 1);
      const second = visit(node.second, depth + 1);
      if (first === null) return second;
      if (second === null) return first;
      return branch(node.direction, node.ratio, first, second);
    }
    // 없는 칸·같은 칸이 두 번 나오면 그 잎을 빼고 형제가 자리를 차지합니다.
    if (typeof node !== 'string' || !paneName.test(node) || !panes[node] || seen.has(node)) {
      if (node !== null && typeof node === 'object') malformed = true;
      return null;
    }
    seen.add(node);
    return node;
  }
  const tree = visit(input, 0);
  return malformed ? null : tree;
}

export function savedChatDesk(input) {
  const panes = {};
  const rooms = new Set();
  const raw = input && typeof input.panes === 'object' && !Array.isArray(input.panes) ? input.panes : {};
  for (const [pid, pane] of Object.entries(raw)) {
    if (!paneName.test(pid) || !Array.isArray(pane?.tabs)) continue;
    const tabs = pane.tabs.filter(id => validRoomId(id) && !rooms.has(id)).slice(0, 200);
    tabs.forEach(id => rooms.add(id));
    panes[pid] = { tabs, active: tabs.includes(pane.active) ? pane.active : tabs[0] ?? null };
  }
  const layout = savedTree(input?.layout, panes);
  if (!layout) return initialChatDesk();
  const leaves = treeLeaves(layout);
  const kept = {};
  for (const pid of leaves) kept[pid] = panes[pid];
  const seq = Math.max(...leaves.map(pid => Number(pid.slice(1))), Number.isSafeInteger(input?.seq) ? input.seq : 0);
  return { layout, panes: kept, focus: leaves.includes(input?.focus) ? input.focus : leaves[0], seq };
}

export function readChatDesk(key, storage) {
  try {
    if (key) {
      const raw = (storage || window.localStorage).getItem(key);
      if (raw) return savedChatDesk(JSON.parse(raw));
    }
  } catch { /* 쓸 수 없는 저장소나 잘린 값이면 빈 배치로 엽니다. */ }
  return initialChatDesk();
}

export function writeChatDesk(key, state, storage) {
  if (!key) return;
  try {
    const target = storage || window.localStorage;
    const leaves = treeLeaves(state.layout);
    if (leaves.length === 1 && !state.panes[leaves[0]].tabs.length) target.removeItem(key);
    else target.setItem(key, JSON.stringify({ layout: state.layout, panes: state.panes, focus: state.focus, seq: state.seq }));
  } catch { /* 공간이 모자라도 열린 채팅은 그대로 씁니다. */ }
}

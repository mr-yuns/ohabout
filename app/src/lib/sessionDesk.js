import { parseSolo } from '../../electron/soloScope.mjs';
import { isChatPlatform } from '../../electron/agentPlatforms.mjs';
import { branch, deskTree, isBranch, replaceTreeAt, splitRatio, treeAt, treeLeaves, treePaths } from './sessionTree.js';

export { splitRatio } from './sessionTree.js';
export const initialDesk = () => ({ tabs: [], panes: [null], activePane: 0, direction: 'columns', ratio: 0.5 });

// 모든 연산은 같은 트리를 바꾸고, 화면에 보이는 탭 순서는 그 트리에서 도출합니다.
function placed(state, tree, activePane) {
  const panes = treeLeaves(tree);
  return {
    tabs: state.tabs, panes, activePane: Math.max(0, Math.min(activePane, panes.length - 1)),
    direction: tree?.direction ?? state.direction, ratio: tree?.ratio ?? state.ratio,
    ...(panes.length > 2 ? { layout: tree } : {}),
  };
}

function removePane(tree, path) {
  if (!path) return null;
  const parent = path.slice(0, -1);
  const sibling = path.endsWith('0') ? '1' : '0';
  return replaceTreeAt(tree, parent, treeAt(tree, parent + sibling));
}

// 미리보기 탭(U-060, 대화 화면 U-039 와 같은 규칙): 목록에서 그냥 누른 작업은 미리보기 탭(state.preview, 기울임 제목)으로 열리고,
// 다음에 그냥 누른 작업이 그 탭 자리를 바꿔 써요. 두 번 누르기·⌘클릭·가운데 클릭·글 보내기·이름 바꾸기·끌어 옮기기는 고정 탭('pin')으로 만들어요.
// 다른 길(새 작업·이어 열기·알림 등)로 연 탭은 지금처럼 고정 탭이에요. 미리보기는 대화 탭(kind 'chat')만이고, 저장하지 않아요(되살린 탭은 고정).
export function sessionDesk(state, action) {
  const preview = state.preview ?? null;
  const keep = (next, id = preview) => {
    const live = id != null && next.tabs.some(t => t.id === id && t.kind === 'chat') ? id : null;
    if ((next.preview ?? null) === live) return next;
    if (live == null) { const { preview: _drop, ...rest } = next; return rest; }
    return { ...next, preview: live };
  };
  const pinOf = id => (id != null && id === preview ? null : preview);
  switch (action.type) {
    case 'pin': return keep(state, pinOf(action.id));
    case 'open': {
      const tab = action.tab;
      const opened = tab?.id && state.tabs.some(t => t.id === tab.id);
      if (!action.preview || action.pin || tab?.kind !== 'chat' || opened) return keep(deskStep(state, action), action.pin ? pinOf(tab?.id) : preview);
      const pane = state.panes[action.pane] === undefined ? state.activePane : action.pane;
      const blank = state.tabs.some(t => t.id === state.panes[pane] && t.kind === 'new');
      if (preview != null && !blank) {
        const swapped = deskStep(state, { type: 'replace', id: preview, tab });
        return keep(deskStep(swapped, { type: 'select', id: tab.id, pane }), tab.id);
      }
      return keep(deskStep(state, action), tab.id);
    }
    case 'renameChat': case 'reorder': case 'drop': return keep(deskStep(state, action), pinOf(action.id));
    default: return keep(deskStep(state, action));
  }
}

// 끌어 놓을 자리의 뜻(미리 보기 글): 다른 칸에 보이던 탭을 가운데에 놓으면 서로 자리를 바꿔요('swap', 놓기는 'center' 와 같음).
export function deskDropZone(state, pane, zone, id) {
  const from = state.panes.indexOf(id);
  return zone === 'center' && from >= 0 && from !== pane && state.panes[pane] ? 'swap' : zone;
}

/** 놓은 뒤에도 칸 배치와 칸마다 보이는 탭이 그대로인지(초점만 바뀜): 놓아도 아무 일 없는 자리라 미리 보기를 띄우지 않아요. */
export const sameDeskLook = (a, b) => a === b || JSON.stringify(deskTree(a)) === JSON.stringify(deskTree(b));

export function deskCloseTarget({ tabs, panes, activePane }) {
  if (!tabs.length) return 'window';
  return panes[activePane] ? 'tab' : 'pane';
}

function closePane(state, tree, index) {
  const path = treePaths(tree)[index];
  if (path === undefined) return state;
  const focus = state.activePane - (state.activePane > index || (state.activePane === index && path.endsWith('1')) ? 1 : 0);
  return placed(state, removePane(tree, path), focus);
}

function showTab(state, tree, id, pane) {
  const existing = state.panes.indexOf(id);
  if (existing >= 0) return existing === state.activePane ? state : { ...state, activePane: existing };
  const path = treePaths(tree)[pane];
  return placed(state, replaceTreeAt(tree, path, id), pane);
}

const validDirection = value => value === 'rows' || value === 'columns';
const hiddenTab = state => [...state.tabs].reverse().find(tab => !state.panes.includes(tab.id))?.id ?? null;

function dropSession(state, tree, { id, source, target }) {
  if (!target || state.panes[target.pane] === undefined) return state;
  const tab = state.tabs.find(t => t.id === id);
  if (source === 'tab' ? !tab : source !== 'list' || !parseSolo(id)) return state;
  const next = tab ? state : { ...state, tabs: [...state.tabs, { id, kind: 'chat' }] };
  const { pane, zone } = target;
  const from = state.panes.indexOf(id);
  const paths = treePaths(tree);
  const path = paths[pane];
  // 대상 칸이 현재 분할 트리에 없으면 드롭을 무시합니다.
  if (path === undefined) return state;
  const current = state.panes[pane];
  if (zone === 'center' || zone === 'swap') {
    if (from === pane) return showTab(next, tree, id, pane);
    const swapped = from < 0 ? tree : replaceTreeAt(tree, paths[from], current);
    return placed(next, replaceTreeAt(swapped, path, id), pane);
  }
  // 옆 칸에 탭으로 넣기(분할 메뉴): 그 칸에 이 탭을 보이고 원래 칸은 닫아요. 두 칸에 보이던 것이 모두 탭으로 남아요.
  if (zone === 'join') {
    if (from < 0 || from === pane) return showTab(next, tree, id, pane);
    const shown = removePane(replaceTreeAt(tree, path, id), paths[from]);
    return placed(next, shown, treeLeaves(shown).indexOf(id));
  }
  if (!['left','right','top','bottom'].includes(zone)) return state;
  const direction = zone === 'left' || zone === 'right' ? 'columns' : 'rows';
  const first = zone === 'left' || zone === 'top';
  // 이미 보이는 탭을 자기 가장자리에 놓으면 바로 이웃과 위치·방향을 바꿀 수 있습니다.
  const parent = path.slice(0, -1);
  const sibling = treeAt(tree, parent + (path.endsWith('0') ? '1' : '0'));
  const pair = from === pane && path && !isBranch(sibling);
  // 칸이 하나뿐이거나 옆이 여러 칸으로 나뉜 칸에서 제 탭을 가장자리에 놓으면 바꿀 짝이 없어요: 뒤에 있던 탭이 없으면 빈 칸을 만들지 않고 그대로 둡니다(MSP-09, 채팅 책상과 같게).
  if (from === pane && !pair && !hiddenTab(state)) return state;
  const other = pair ? sibling : from === pane ? hiddenTab(state) : current;
  const ratio = pair ? treeAt(tree, parent).ratio : path ? 0.5 : state.ratio;
  const added = branch(direction, ratio, first ? id : other, first ? other : id);
  let result = replaceTreeAt(tree, pair ? parent : path, added);
  if (from >= 0 && from !== pane) result = removePane(result, paths[from]);
  return placed(next, result, treeLeaves(result).indexOf(id));
}

function deskStep(state, action) {
  const tree = deskTree(state);
  const pane = state.panes[action.pane] === undefined ? state.activePane : action.pane;
  switch (action.type) {
    case 'reorder': {
      const from = state.tabs.findIndex(tab => tab.id === action.id);
      const to = Number.isInteger(action.to) ? Math.max(0, Math.min(action.to, state.tabs.length - 1)) : from;
      if (from < 0 || to < 0 || from === to) return state;
      const tabs = [...state.tabs];
      const [tab] = tabs.splice(from, 1);
      tabs.splice(to, 0, tab);
      return { ...state, tabs };
    }
    case 'drop': return dropSession(state, tree, action);
    case 'open': {
      const { tab } = action;
      if (!tab?.id) return state;
      const blank = action.replaceBlank === undefined ? state.panes[pane] : action.replaceBlank;
      if (tab.kind !== 'new' && state.tabs.some(t => t.id === blank && t.kind === 'new')) {
        return deskStep(state, { type: 'replace', id: blank, tab });
      }
      const next = state.tabs.some(t => t.id === tab.id) ? state : { ...state, tabs: [...state.tabs, tab] };
      return showTab(next, tree, tab.id, pane);
    }
    case 'select':
      return state.tabs.some(t => t.id === action.id) ? showTab(state, tree, action.id, pane) : state;
    // nameChat: 목록에서 읽은 이름을 적어 두기만 함(직접 바꾼 renameChat 과 달리 미리보기 탭을 고정하지 않아요)
    case 'nameChat': case 'renameChat': {
      const tab = state.tabs.find(t => t.id === action.id && t.kind === 'chat');
      const name = typeof action.name === 'string' ? action.name.trim().slice(0, 200) : '';
      if (!tab || !name || tab.name === name) return state;
      return { ...state, tabs: state.tabs.map(t => t === tab ? { ...t, name } : t) };
    }
    case 'platformStart': {
      if (!isChatPlatform(action.ai)) return state; // 대화로 쓰는 플랫폼(Claude·Codex·ACP)만 새 대화 탭을 엶
      const active = state.tabs.find(t => t.id === state.panes[pane]);
      if (active?.kind === 'new') {
        if (active.ai === action.ai) return state;
        return { ...state, tabs: state.tabs.map(t => t === active ? { ...t, ai: action.ai } : t) };
      }
      const hidden = state.tabs.find(t => t.kind === 'new' && t.ai === action.ai && !state.panes.includes(t.id));
      if (hidden) return showTab(state, tree, hidden.id, pane);
      return deskStep(state, { type: 'open', pane, tab: { id: action.id, kind: 'new', ai: action.ai } });
    }
    case 'focus':
      return pane === state.activePane ? state : { ...state, activePane: pane };
    case 'split': {
      if (!validDirection(action.direction)) return state;
      const path = treePaths(tree)[pane];
      const pair = branch(action.direction, path ? 0.5 : state.ratio, state.panes[pane], hiddenTab(state));
      return placed(state, replaceTreeAt(tree, path, pair), pane + 1);
    }
    case 'orient':
    case 'resize': {
      const focusPath = treePaths(tree)[pane];
      const path = action.path ?? focusPath.slice(0, -1);
      const node = treeAt(tree, path);
      if (!isBranch(node)) return state;
      const change = action.type === 'resize' ? { ratio: splitRatio(action.ratio) } : { direction: action.direction };
      if (action.type === 'orient' && !validDirection(change.direction)) return state;
      return placed(state, replaceTreeAt(tree, path, { ...node, ...change }), state.activePane);
    }
    case 'unsplit': {
      // 빈 칸(⌘D 바로 뒤)에서 풀면 보던 작업을 남겨요(채팅 책상과 같음): 이 칸을 닫을 때 포커스가 갈 칸의 작업, 없으면 보이는 작업 하나.
      const after = state.panes[pane] || state.panes.length < 2 ? null : closePane({ ...state, activePane: pane }, tree, pane);
      return placed(state, state.panes[pane] ?? after?.panes[after.activePane] ?? state.panes.find(Boolean) ?? null, 0);
    }
    case 'closePane': return closePane(state, tree, pane);
    case 'replace': {
      if (!action.tab?.id || action.id === action.tab.id || !state.tabs.some(t => t.id === action.id)) return state;
      if (state.tabs.some(t => t.id === action.tab.id)) {
        return deskStep(deskStep(state, { type: 'close', id: action.id }), { type: 'select', id: action.tab.id });
      }
      const next = { ...state, tabs: state.tabs.map(t => t.id === action.id ? action.tab : t) };
      const index = state.panes.indexOf(action.id);
      return index < 0 ? next : placed(next, replaceTreeAt(tree, treePaths(tree)[index], action.tab.id), state.activePane);
    }
    case 'close': {
      const at = state.tabs.findIndex(t => t.id === action.id);
      if (at < 0) return state;
      const tabs = state.tabs.filter(t => t.id !== action.id);
      if (!tabs.length) return initialDesk();
      const index = state.panes.indexOf(action.id);
      const next = { ...state, tabs };
      if (index < 0) return next;
      const free = t => !state.panes.includes(t.id);
      const replacement = tabs.slice(at).find(free) || tabs.slice(0, at).reverse().find(free);
      return replacement ? placed(next, replaceTreeAt(tree, treePaths(tree)[index], replacement.id), state.activePane) : closePane(next, tree, index);
    }
    case 'end': {
      // 메인이 닫은 터미널(채널에 접근할 수 없음 등): 탭을 지우지 않고 그 자리에 끝난 탭으로 남깁니다(note: 끝난 까닭).
      const tab = state.tabs.find(t => t.id === action.id && t.kind === 'terminal');
      if (!tab) return state;
      const ended = { id: tab.id, kind: 'ended', mode: tab.mode, label: tab.label, scope: tab.scope,
        ...(tab.resumeKey ? { resumeKey: tab.resumeKey } : {}), ...(tab.agent ? { agent: tab.agent } : {}), ...(typeof action.note === 'string' && action.note ? { note: action.note } : {}) };
      return { ...state, tabs: state.tabs.map(t => t === tab ? ended : t) };
    }
    case 'reset': return initialDesk();
    default: return state;
  }
}
